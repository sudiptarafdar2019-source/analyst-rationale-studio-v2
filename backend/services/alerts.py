"""Schedule alert engine (spec C1-C4).

evaluate() decides whether an occurrence is a pending task right now:
  C1  end_time + 3h passed and the rationale was never started  -> "not started"
  C2  started but stuck/incomplete                              -> names the exact step
  C4  cancelled, or the job reached completed/saved/signed      -> resolved (None)
C3 (click-through) is carried by each task's `link`.

reconcile_occurrence() makes the Notification feed match evaluate(): it creates a
pending notification for the oversight users (admins + reviewers) and the job
owner when one is due, replaces it when the state changes, and deletes it when
the task resolves — so alerts auto-clear (C4).
"""
from __future__ import annotations

import datetime as dt

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from db.enums import UserRole
from db.models import MediaSchedule, MediaScheduleOccurrence, Notification, User
from services.schedule import ExpandedOccurrence, expand_range, get_or_create_row

ALERT_GRACE = dt.timedelta(hours=3)
LOOKBACK_DAYS = 10

STEP_LABELS = {
    1: "Transcribe", 2: "Translate", 3: "Detect speakers", 4: "Extract analysis",
    5: "Convert to CSV", 6: "Polish analysis", 7: "Map master file", 8: "Fetch CMP",
    9: "Generate charts", 10: "Generate PDF",
}
_DONE = {"completed", "saved", "signed"}
PENDING_KINDS = ("schedule_pending", "schedule_not_started", "step_stuck")


def fmt_time(t: dt.time) -> str:
    h = t.hour % 12 or 12
    ampm = "AM" if t.hour < 12 else "PM"
    return f"{h}:{t.minute:02d} {ampm}"


def _occ_token(occ: ExpandedOccurrence) -> str:
    return f"{occ.schedule.id}_{occ.date.isoformat()}"


def evaluate(occ: ExpandedOccurrence, now: dt.datetime) -> dict | None:
    """Pending-task dict for this occurrence, or None if nothing is due/resolved."""
    if occ.status == "cancelled":
        return None
    if now < occ.end_dt + ALERT_GRACE:
        return None  # still within the grace window

    token = _occ_token(occ)
    window = f"{fmt_time(occ.schedule.start_time)}–{fmt_time(occ.schedule.end_time)}"
    sched_link = f"/media-schedule?date={occ.date.isoformat()}&schedule={occ.schedule.id}&_occ={token}"
    job = occ.job

    if job is None:
        return {
            "reason": "not_added", "kind": "schedule_pending",
            "message": f"The Rationale process for the {window} show has not been started. Please process it.",
            "link": sched_link, "job_id": None,
        }
    st = str(job.status.value if hasattr(job.status, "value") else job.status)
    if st in _DONE:
        return None  # C4 — resolved
    if st == "pending":
        return {
            "reason": "not_started", "kind": "schedule_not_started",
            "message": f"The Rationale process for the {window} show has not been started. Please process it.",
            "link": f"/ai-rationale/{job.id}?_occ={token}", "job_id": job.id,
        }
    if st == "failed":
        # Only a genuine error is a pending task; name the step it failed at (C2).
        step = int(job.current_step or 1) or 1
        label = STEP_LABELS.get(step, f"step {step}")
        return {
            "reason": "stuck", "kind": "step_stuck",
            "message": f"The Rationale process for the {window} show failed at {label}. Please fix this step to continue.",
            "link": f"/ai-rationale/{job.id}?step={step}&_occ={token}", "job_id": job.id,
        }
    # running / paused_review -> the process is under way (or paused for review,
    # which has its own review reminder) -> not a pending task.
    return None


def oversight_user_ids(db: Session) -> list:
    return list(db.scalars(
        select(User.id).where(User.role.in_([UserRole.admin, UserRole.reviewer]), User.is_active.is_(True))
    ).all())


def reconcile_occurrence(db: Session, occ: ExpandedOccurrence, recipients: list, now: dt.datetime) -> None:
    token = _occ_token(occ)
    like = f"%_occ={token}%"
    existing = list(db.scalars(
        select(Notification).where(Notification.kind.in_(PENDING_KINDS), Notification.link.like(like))
    ).all())

    desired = evaluate(occ, now)
    if desired is None:
        if existing:
            db.execute(delete(Notification).where(Notification.kind.in_(PENDING_KINDS), Notification.link.like(like)))
            if occ.row is not None:
                occ.row.alerted = False
        return

    # Recipients = oversight users + the job's owner (employees see their own).
    targets = set(recipients)
    if occ.job is not None and occ.job.created_by is not None:
        targets.add(occ.job.created_by)

    already = {n.user_id for n in existing if n.link == desired["link"]}
    stale = [n for n in existing if n.link != desired["link"]]
    if stale:
        for n in stale:
            db.delete(n)
    title = "Show pending" if desired["reason"] != "stuck" else "Rationale stuck"
    for uid in targets:
        if uid in already:
            continue
        db.add(Notification(
            user_id=uid, job_id=desired["job_id"], kind=desired["kind"],
            title=title, body=desired["message"], link=desired["link"],
        ))
    row = get_or_create_row(db, occ.schedule.id, occ.date)
    row.alerted = True


def reconcile_job(db: Session, job, now: dt.datetime | None = None) -> None:
    """Immediately refresh the schedule alert for one job's occurrence — call this
    when a job's status changes (start clears it; failure raises it) so the alert
    updates without waiting for the 5-minute sweep. Best-effort."""
    try:
        if not getattr(job, "schedule_id", None) or not getattr(job, "occurrence_date", None):
            return
        sched = db.get(MediaSchedule, job.schedule_id)
        if sched is None:
            return
        row = db.scalar(select(MediaScheduleOccurrence).where(
            MediaScheduleOccurrence.schedule_id == job.schedule_id,
            MediaScheduleOccurrence.occ_date == job.occurrence_date,
        ))
        occ = ExpandedOccurrence(sched, job.occurrence_date, row, job)
        reconcile_occurrence(db, occ, oversight_user_ids(db), now or dt.datetime.now())
        db.commit()
    except Exception:  # noqa: BLE001
        db.rollback()


def sweep(db: Session, now: dt.datetime | None = None) -> int:
    """Reconcile every recent occurrence. Returns the count of pending tasks."""
    now = now or dt.datetime.now()
    start = now.date() - dt.timedelta(days=LOOKBACK_DAYS)
    end = now.date()
    recipients = oversight_user_ids(db)
    pending = 0
    for occ in expand_range(db, start, end):
        reconcile_occurrence(db, occ, recipients, now)
        if evaluate(occ, now) is not None:
            pending += 1
    db.commit()
    return pending
