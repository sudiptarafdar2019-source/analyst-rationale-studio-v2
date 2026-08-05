"""Media-schedule domain logic: recurrence expansion + occurrence state.

Occurrences are expanded on the fly for a date range from the active schedule
templates (a 'weekly' slot repeats on its weekday every week from anchor_date;
a 'once' slot appears only on anchor_date). Per-date state (cancelled / entry
linked) lives in media_schedule_occurrences and is overlaid on the expansion.

Shared by api/schedules.py (calendar, day lookup, pending tasks) and
services/alerts.py (the C1-C4 alert sweep) so both agree on what's due.
"""
from __future__ import annotations

import datetime as dt

from sqlalchemy import select
from sqlalchemy.orm import Session

from db.models import Job, MediaSchedule, MediaScheduleOccurrence


def weekday_sun0(d: dt.date) -> int:
    """0=Sunday .. 6=Saturday (matches the calendar's column order)."""
    return d.isoweekday() % 7


def occurs_on(sched: MediaSchedule, d: dt.date) -> bool:
    if d < sched.anchor_date:
        return False
    if sched.recurrence == "once":
        return d == sched.anchor_date
    return weekday_sun0(d) == sched.weekday  # weekly


class ExpandedOccurrence:
    """One schedule slot on a concrete date, with its overlaid state + job."""

    __slots__ = ("schedule", "date", "row", "job")

    def __init__(self, schedule: MediaSchedule, date: dt.date,
                 row: MediaScheduleOccurrence | None, job: Job | None):
        self.schedule = schedule
        self.date = date
        self.row = row
        self.job = job

    @property
    def status(self) -> str:
        if self.row is not None:
            return self.row.status
        return "scheduled"

    @property
    def end_dt(self) -> dt.datetime:
        return dt.datetime.combine(self.date, self.schedule.end_time)

    @property
    def start_dt(self) -> dt.datetime:
        return dt.datetime.combine(self.date, self.schedule.start_time)


def _active_schedules(db: Session) -> list[MediaSchedule]:
    return list(db.scalars(select(MediaSchedule).where(MediaSchedule.is_active.is_(True))).all())


def _rows_for(db: Session, start: dt.date, end: dt.date) -> dict[tuple, MediaScheduleOccurrence]:
    rows = db.scalars(
        select(MediaScheduleOccurrence).where(
            MediaScheduleOccurrence.occ_date >= start,
            MediaScheduleOccurrence.occ_date <= end,
        )
    ).all()
    return {(r.schedule_id, r.occ_date): r for r in rows}


def expand_range(db: Session, start: dt.date, end: dt.date,
                 schedules: list[MediaSchedule] | None = None) -> list[ExpandedOccurrence]:
    """All occurrences between start and end (inclusive), sorted by date+start time."""
    scheds = schedules if schedules is not None else _active_schedules(db)
    rows = _rows_for(db, start, end)
    out: list[ExpandedOccurrence] = []
    for s in scheds:
        d = start
        while d <= end:
            if occurs_on(s, d):
                row = rows.get((s.id, d))
                job = db.get(Job, row.job_id) if (row and row.job_id) else None
                out.append(ExpandedOccurrence(s, d, row, job))
            d += dt.timedelta(days=1)
    out.sort(key=lambda o: (o.date, o.schedule.start_time))
    return out


def occurrences_on(db: Session, d: dt.date) -> list[ExpandedOccurrence]:
    return expand_range(db, d, d)


def get_or_create_row(db: Session, schedule_id, occ_date: dt.date) -> MediaScheduleOccurrence:
    row = db.scalar(
        select(MediaScheduleOccurrence).where(
            MediaScheduleOccurrence.schedule_id == schedule_id,
            MediaScheduleOccurrence.occ_date == occ_date,
        )
    )
    if row is None:
        row = MediaScheduleOccurrence(schedule_id=schedule_id, occ_date=occ_date, status="scheduled")
        db.add(row)
        db.flush()
    return row
