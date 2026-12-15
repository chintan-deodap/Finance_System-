"""billed_amount keeps the invoice's own precision (4 decimals) on reconciliation lines and disputes

Ekart bills every line to 4 decimals (e.g. 5.2156). Rounding each line to the paisa made the Ekart total
Rs 48.55 higher than the invoice. Totals and disputed amounts are still rounded to the paisa.

Revision ID: c5d1e8f3a274
Revises: b4e9f2a6c813
Create Date: 2026-12-15
"""
from alembic import op
import sqlalchemy as sa

revision = 'c5d1e8f3a274'
down_revision = 'b4e9f2a6c813'
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table('recon_rows') as b:
        b.alter_column('billed_amount', existing_type=sa.Numeric(12, 2), type_=sa.Numeric(14, 4), existing_nullable=False)
    with op.batch_alter_table('disputes') as b:
        b.alter_column('billed_amount', existing_type=sa.Numeric(12, 2), type_=sa.Numeric(14, 4), existing_nullable=True)


def downgrade() -> None:
    with op.batch_alter_table('disputes') as b:
        b.alter_column('billed_amount', existing_type=sa.Numeric(14, 4), type_=sa.Numeric(12, 2), existing_nullable=True)
    with op.batch_alter_table('recon_rows') as b:
        b.alter_column('billed_amount', existing_type=sa.Numeric(14, 4), type_=sa.Numeric(12, 2), existing_nullable=False)
