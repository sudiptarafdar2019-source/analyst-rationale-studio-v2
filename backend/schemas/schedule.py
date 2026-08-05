"""Pydantic schemas for the media-schedule calendar API."""
from __future__ import annotations

import datetime as dt
import uuid

from pydantic import BaseModel, field_validator


def _parse_time(v) -> dt.time:
    if isinstance(v, dt.time):
        return v
    s = str(v).strip()
    for fmt in ("%H:%M:%S", "%H:%M"):
        try:
            return dt.datetime.strptime(s, fmt).time()
        except ValueError:
            continue
    raise ValueError("time must be HH:MM or HH:MM:SS")


class ScheduleCreateIn(BaseModel):
    platform_id: uuid.UUID
    analyst_id: uuid.UUID | None = None
    title: str | None = None
    date: dt.date                    # the slot's date (weekly: first/anchor date)
    start_time: dt.time
    end_time: dt.time
    recurrence: str = "once"         # once | weekly

    @field_validator("start_time", "end_time", mode="before")
    @classmethod
    def _t(cls, v):
        return _parse_time(v)

    @field_validator("recurrence")
    @classmethod
    def _r(cls, v):
        if v not in ("once", "weekly"):
            raise ValueError("recurrence must be 'once' or 'weekly'")
        return v


class ScheduleUpdateIn(BaseModel):
    platform_id: uuid.UUID | None = None
    analyst_id: uuid.UUID | None = None
    title: str | None = None
    date: dt.date | None = None
    start_time: dt.time | None = None
    end_time: dt.time | None = None
    recurrence: str | None = None
    is_active: bool | None = None

    @field_validator("start_time", "end_time", mode="before")
    @classmethod
    def _t(cls, v):
        return _parse_time(v) if v is not None else None

    @field_validator("recurrence")
    @classmethod
    def _r(cls, v):
        if v is not None and v not in ("once", "weekly"):
            raise ValueError("recurrence must be 'once' or 'weekly'")
        return v


class JobMini(BaseModel):
    id: uuid.UUID
    status: str
    title: str | None = None
    current_step: int | None = None


class OccurrenceOut(BaseModel):
    """One schedule slot on a concrete date (calendar cell)."""
    schedule_id: uuid.UUID
    date: dt.date
    weekday: int
    title: str | None = None
    start_time: str
    end_time: str
    recurrence: str
    platform_id: uuid.UUID | None = None
    platform_name: str | None = None
    platform_type: str | None = None
    platform_logo: str | None = None
    analyst_id: uuid.UUID | None = None
    analyst_name: str | None = None
    analyst_avatar: str | None = None
    status: str                      # scheduled | cancelled | entry_added
    job: JobMini | None = None
    overdue: bool = False            # past end+3h with no entry and not cancelled


class PendingTaskOut(BaseModel):
    schedule_id: uuid.UUID
    date: dt.date
    title: str | None = None
    platform_name: str | None = None
    start_time: str
    end_time: str
    reason: str                      # not_started | stuck | not_added
    message: str
    link: str
    job_id: uuid.UUID | None = None
