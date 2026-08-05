"""media_schedules.analyst_id

Revision ID: 0010
Revises: 0009
Create Date: 2026-08-03
"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision: str = "0010"
down_revision: str | None = "0009"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("media_schedules", sa.Column("analyst_id", UUID(as_uuid=True), sa.ForeignKey("analysts.id", ondelete="SET NULL")))


def downgrade() -> None:
    op.drop_column("media_schedules", "analyst_id")
