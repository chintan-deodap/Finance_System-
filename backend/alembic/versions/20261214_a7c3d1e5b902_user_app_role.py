"""user app_role: the role picked on the React Users page

Revision ID: a7c3d1e5b902
Revises: e885ec9e30c9
Create Date: 2026-12-14 15:10:00
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa


revision = 'a7c3d1e5b902'
down_revision = 'e885ec9e30c9'
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Empty for existing accounts: the page then shows the role that matches their access level.
    with op.batch_alter_table('users', schema=None) as batch_op:
        batch_op.add_column(sa.Column('app_role', sa.String(length=64), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table('users', schema=None) as batch_op:
        batch_op.drop_column('app_role')
