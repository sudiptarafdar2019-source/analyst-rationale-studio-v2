"""Media-schedule calendar API: templates, weekly expansion, occurrence state,
day lookup (for the entry dropdown) and the pending-task list (dashboard)."""
from __future__ import annotations

import datetime as dt
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from core.deps import get_current_user
from core.permissions import has_perm, require_perm
from db.enums import UserRole
from db.models import Analyst, MediaSchedule, MediaScheduleOccurrence, Notification, Platform, User
from db.session import get_db
from schemas.schedule import OccurrenceOut, PendingTaskOut, ScheduleCreateIn, ScheduleUpdateIn, JobMini
from services import activity
from services.alerts import PENDING_KINDS, evaluate, fmt_time
from services.schedule import (
    ExpandedOccurrence, expand_range, get_or_create_row, occurrences_on, weekday_sun0,
)

router = APIRouter(prefix="/schedules", tags=["schedules"])

MANAGE = require_perm("media:add")


def _oversees(user: User) -> bool:
    return has_perm(user, "jobs:view_all") or user.role in (UserRole.admin, UserRole.reviewer)


def _jstatus(job) -> str:
    return str(job.status.value if hasattr(job.status, "value") else job.status)


def _occ_out(db: Session, occ: ExpandedOccurrence, now: dt.datetime) -> OccurrenceOut:
    p = db.get(Platform, occ.schedule.platform_id) if occ.schedule.platform_id else None
    a = db.get(Analyst, occ.schedule.analyst_id) if occ.schedule.analyst_id else None
    jm = None
    if occ.job is not None:
        jm = JobMini(id=occ.job.id, status=_jstatus(occ.job), title=occ.job.title,
                     current_step=occ.job.current_step)
    return OccurrenceOut(
        schedule_id=occ.schedule.id, date=occ.date, weekday=weekday_sun0(occ.date),
        title=occ.schedule.title,
        start_time=occ.schedule.start_time.strftime("%H:%M"),
        end_time=occ.schedule.end_time.strftime("%H:%M"),
        recurrence=occ.schedule.recurrence,
        platform_id=p.id if p else None,
        platform_name=p.channel_name if p else None,
        platform_type=p.platform_type.value if p else None,
        platform_logo=p.channel_logo_path if p else None,
        analyst_id=a.id if a else None,
        analyst_name=a.name if a else None,
        analyst_avatar=a.avatar_path if a else None,
        status=occ.status, job=jm, overdue=evaluate(occ, now) is not None,
    )


# --------------------------- calendar --------------------------------------- #
@router.get("/week", response_model=list[OccurrenceOut])
def week(week_start: dt.date = Query(...), db: Session = Depends(get_db),
         user: User = Depends(get_current_user)) -> list[OccurrenceOut]:
    now = dt.datetime.now()
    end = week_start + dt.timedelta(days=6)
    return [_occ_out(db, o, now) for o in expand_range(db, week_start, end)]


@router.get("/day", response_model=list[OccurrenceOut])
def day(date: dt.date = Query(...), db: Session = Depends(get_db),
        user: User = Depends(get_current_user)) -> list[OccurrenceOut]:
    """Schedules on a given date — used to link a media entry to its slot."""
    now = dt.datetime.now()
    return [_occ_out(db, o, now) for o in occurrences_on(db, date)]


# --------------------------- templates -------------------------------------- #
@router.post("", response_model=OccurrenceOut, status_code=status.HTTP_201_CREATED)
def create(body: ScheduleCreateIn, db: Session = Depends(get_db), user: User = Depends(MANAGE)) -> OccurrenceOut:
    if db.get(Platform, body.platform_id) is None:
        raise HTTPException(status_code=404, detail="Channel not found")
    if body.analyst_id is not None and db.get(Analyst, body.analyst_id) is None:
        raise HTTPException(status_code=404, detail="Analyst not found")
    if body.end_time <= body.start_time:
        raise HTTPException(status_code=422, detail="End time must be after start time.")
    sched = MediaSchedule(
        platform_id=body.platform_id, analyst_id=body.analyst_id, title=(body.title or None),
        start_time=body.start_time, end_time=body.end_time,
        recurrence=body.recurrence, weekday=weekday_sun0(body.date),
        anchor_date=body.date, created_by=user.id,
    )
    db.add(sched)
    db.commit()
    db.refresh(sched)
    activity.log(db, user, "schedule:add", f"Scheduled a {body.recurrence} show on {body.date}", entity_type="schedule", entity_id=sched.id)
    occ = ExpandedOccurrence(sched, body.date, None, None)
    return _occ_out(db, occ, dt.datetime.now())


@router.patch("/{schedule_id}", status_code=status.HTTP_204_NO_CONTENT)
def update(schedule_id: uuid.UUID, body: ScheduleUpdateIn, db: Session = Depends(get_db), user: User = Depends(MANAGE)) -> None:
    s = db.get(MediaSchedule, schedule_id)
    if s is None:
        raise HTTPException(status_code=404, detail="Schedule not found")
    if body.platform_id is not None:
        if db.get(Platform, body.platform_id) is None:
            raise HTTPException(status_code=404, detail="Channel not found")
        s.platform_id = body.platform_id
    if "analyst_id" in body.model_fields_set:
        if body.analyst_id is not None and db.get(Analyst, body.analyst_id) is None:
            raise HTTPException(status_code=404, detail="Analyst not found")
        s.analyst_id = body.analyst_id
    if body.title is not None:
        s.title = body.title or None
    if body.start_time is not None:
        s.start_time = body.start_time
    if body.end_time is not None:
        s.end_time = body.end_time
    if body.recurrence is not None:
        s.recurrence = body.recurrence
    if body.date is not None:
        s.anchor_date = body.date
        s.weekday = weekday_sun0(body.date)
    if body.is_active is not None:
        s.is_active = body.is_active
    if s.end_time <= s.start_time:
        raise HTTPException(status_code=422, detail="End time must be after start time.")
    db.commit()


@router.delete("/{schedule_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove(schedule_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(MANAGE)) -> None:
    s = db.get(MediaSchedule, schedule_id)
    if s is None:
        raise HTTPException(status_code=404, detail="Schedule not found")
    db.delete(s)  # cascades to occurrences
    db.commit()


# --------------------------- occurrence state ------------------------------- #
def _clear_occ_alerts(db: Session, schedule_id, occ_date: dt.date) -> None:
    like = f"%_occ={schedule_id}_{occ_date.isoformat()}%"
    db.execute(delete(Notification).where(Notification.kind.in_(PENDING_KINDS), Notification.link.like(like)))


@router.post("/{schedule_id}/occurrences/{occ_date}/cancel", status_code=status.HTTP_204_NO_CONTENT)
def cancel(schedule_id: uuid.UUID, occ_date: dt.date, db: Session = Depends(get_db), user: User = Depends(MANAGE)) -> None:
    s = db.get(MediaSchedule, schedule_id)
    if s is None:
        raise HTTPException(status_code=404, detail="Schedule not found")
    row = get_or_create_row(db, schedule_id, occ_date)
    row.status = "cancelled"
    row.cancelled_by = user.id
    row.alerted = False
    _clear_occ_alerts(db, schedule_id, occ_date)
    db.commit()
    activity.log(db, user, "schedule:cancel", f"Cancelled the show on {occ_date}", entity_type="schedule", entity_id=schedule_id)


@router.post("/{schedule_id}/occurrences/{occ_date}/reopen", status_code=status.HTTP_204_NO_CONTENT)
def reopen(schedule_id: uuid.UUID, occ_date: dt.date, db: Session = Depends(get_db), user: User = Depends(MANAGE)) -> None:
    row = db.scalar(select(MediaScheduleOccurrence).where(
        MediaScheduleOccurrence.schedule_id == schedule_id, MediaScheduleOccurrence.occ_date == occ_date))
    if row is None or row.status != "cancelled":
        return
    row.status = "entry_added" if row.job_id else "scheduled"
    row.cancelled_by = None
    db.commit()


# --------------------------- stats (dashboard) ------------------------------ #
@router.get("/stats")
def stats(
    frm: dt.date | None = Query(None, alias="from"),
    to: dt.date | None = Query(None, alias="to"),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict:
    """Schedule counts over a range: total slots, successful (entry added),
    cancelled and still-pending. 'success' = an entry was added and not cancelled."""
    now = dt.datetime.now()
    if frm is None:
        frm = db.scalar(select(func.min(MediaSchedule.anchor_date))) or now.date()
    if to is None:
        to = now.date()
    if to < frm:
        frm, to = to, frm
    occs = expand_range(db, frm, to)
    return {
        "schedules": len(occs),
        "success": sum(1 for o in occs if o.status == "entry_added"),
        "cancelled": sum(1 for o in occs if o.status == "cancelled"),
        "pending": sum(1 for o in occs if evaluate(o, now) is not None),
    }


# --------------------------- pending tasks (dashboard) ---------------------- #
@router.get("/pending-tasks", response_model=list[PendingTaskOut])
def pending_tasks(db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> list[PendingTaskOut]:
    now = dt.datetime.now()
    oversees = _oversees(user)
    start = now.date() - dt.timedelta(days=10)
    out: list[PendingTaskOut] = []
    for occ in expand_range(db, start, now.date()):
        d = evaluate(occ, now)
        if d is None:
            continue
        if not oversees and (occ.job is None or occ.job.created_by != user.id):
            continue
        p = db.get(Platform, occ.schedule.platform_id) if occ.schedule.platform_id else None
        out.append(PendingTaskOut(
            schedule_id=occ.schedule.id, date=occ.date, title=occ.schedule.title,
            platform_name=p.channel_name if p else None,
            start_time=fmt_time(occ.schedule.start_time), end_time=fmt_time(occ.schedule.end_time),
            reason=d["reason"], message=d["message"], link=d["link"], job_id=d["job_id"],
        ))
    out.sort(key=lambda t: (t.date, t.start_time), reverse=True)
    return out
