"""finance_records + attachments for the React finance pages; wrong-password lockout on users

Revision ID: d7a2b9c4e115
Revises: c5d1e8f3a274
Create Date: 2026-12-15
"""
from alembic import op
import sqlalchemy as sa

revision = 'd7a2b9c4e115'
down_revision = 'c5d1e8f3a274'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'finance_records',
        sa.Column('kind', sa.String(length=32), nullable=False),
        sa.Column('key', sa.String(length=160), nullable=False),
        sa.Column('data', sa.JSON(), nullable=False),
        sa.Column('courier', sa.String(length=32), nullable=True),
        sa.Column('company', sa.String(length=32), nullable=True),
        sa.Column('status', sa.String(length=32), nullable=True),
        sa.Column('month', sa.String(length=16), nullable=True),
        sa.Column('amount', sa.Numeric(14, 2), nullable=True),
        sa.Column('version', sa.Integer(), nullable=False),
        sa.Column('deleted', sa.Boolean(), nullable=False),
        sa.Column('created_by', sa.String(length=255), nullable=True),
        sa.Column('updated_by', sa.String(length=255), nullable=True),
        sa.Column('id', sa.Integer(), autoincrement=True, nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('(CURRENT_TIMESTAMP)'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('(CURRENT_TIMESTAMP)'), nullable=False),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_finance_records')),
        sa.UniqueConstraint('kind', 'key', name='uq_finance_records_kind_key'),
    )
    op.create_index('ix_finance_records_kind', 'finance_records', ['kind'])
    op.create_index('ix_finance_records_courier', 'finance_records', ['courier'])
    op.create_index('ix_finance_records_status', 'finance_records', ['status'])
    op.create_table(
        'attachments',
        sa.Column('uid', sa.String(length=40), nullable=False),
        sa.Column('name', sa.String(length=200), nullable=False),
        sa.Column('size', sa.Integer(), nullable=False),
        sa.Column('sha256', sa.String(length=64), nullable=False),
        sa.Column('path', sa.String(length=400), nullable=False),
        sa.Column('purpose', sa.String(length=32), nullable=False),
        sa.Column('ref', sa.String(length=160), nullable=True),
        sa.Column('uploaded_by_id', sa.Integer(), nullable=True),
        sa.Column('uploaded_by', sa.String(length=255), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('id', sa.Integer(), autoincrement=True, nullable=False),
        sa.ForeignKeyConstraint(['uploaded_by_id'], ['users.id'], name=op.f('fk_attachments_uploaded_by_id_users'), ondelete='SET NULL'),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_attachments')),
        sa.UniqueConstraint('uid', name=op.f('uq_attachments_uid')),
    )
    op.add_column('users', sa.Column('failed_logins', sa.Integer(), nullable=False, server_default='0'))
    op.add_column('users', sa.Column('locked_until', sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table('users') as b:
        b.drop_column('locked_until')
        b.drop_column('failed_logins')
    op.drop_table('attachments')
    op.drop_index('ix_finance_records_status', 'finance_records')
    op.drop_index('ix_finance_records_courier', 'finance_records')
    op.drop_index('ix_finance_records_kind', 'finance_records')
    op.drop_table('finance_records')
