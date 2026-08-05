"""media schedules + occurrences, job/notification links

Revision ID: 0009
Revises: 0008
Create Date: 2026-08-03
"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision: str = "0009"
down_revision: str | None = "0008"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "media_schedules",
        sa.Column("id", UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("platform_id", UUID(as_uuid=True), sa.ForeignKey("platforms.id", ondelete="SET NULL")),
        sa.Column("title", sa.Text()),
        sa.Column("start_time", sa.Time(), nullable=False),
        sa.Column("end_time", sa.Time(), nullable=False),
        sa.Column("recurrence", sa.Text(), nullable=False, server_default="once"),
        sa.Column("weekday", sa.Integer(), nullable=False),
        sa.Column("anchor_date", sa.Date(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("created_by", UUID(as_uuid=True), sa.ForeignKey("users.id")),
        sa.Column("created_at", sa.TIMESTAMP(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.TIMESTAMP(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("recurrence in ('once','weekly')", name="ck_media_schedule_recurrence"),
        sa.CheckConstraint("weekday between 0 and 6", name="ck_media_schedule_weekday"),
    )

    op.create_table(
        "media_schedule_occurrences",
        sa.Column("id", UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("schedule_id", UUID(as_uuid=True), sa.ForeignKey("media_schedules.id", ondelete="CASCADE"), nullable=False),
        sa.Column("occ_date", sa.Date(), nullable=False),
        sa.Column("status", sa.Text(), nullable=False, server_default="scheduled"),
        sa.Column("job_id", UUID(as_uuid=True), sa.ForeignKey("jobs.id", ondelete="SET NULL")),
        sa.Column("alerted", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("cancelled_by", UUID(as_uuid=True), sa.ForeignKey("users.id")),
        sa.Column("created_at", sa.TIMESTAMP(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.TIMESTAMP(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("schedule_id", "occ_date", name="uq_schedule_occurrence"),
        sa.CheckConstraint("status in ('scheduled','cancelled','entry_added')", name="ck_occurrence_status"),
    )
    op.create_index("ix_schedule_occ_date", "media_schedule_occurrences", ["occ_date"])

    op.add_column("jobs", sa.Column("schedule_id", UUID(as_uuid=True), sa.ForeignKey("media_schedules.id", ondelete="SET NULL")))
    op.add_column("jobs", sa.Column("occurrence_date", sa.Date()))
    op.add_column("notifications", sa.Column("link", sa.Text()))


def downgrade() -> None:
    op.drop_column("notifications", "link")
    op.drop_column("jobs", "occurrence_date")
    op.drop_column("jobs", "schedule_id")
    op.drop_index("ix_schedule_occ_date", table_name="media_schedule_occurrences")
    op.drop_table("media_schedule_occurrences")
    op.drop_table("media_schedules")
