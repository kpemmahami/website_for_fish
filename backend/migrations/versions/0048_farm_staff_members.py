"""Add owner-provisioned farm staff accounts."""

from alembic import op
import sqlalchemy as sa

revision = '0048_farm_staff_members'
down_revision = '0047_sms_deliveries'
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        'farm_staff_members',
        sa.Column('user_id', sa.Integer(), sa.ForeignKey('users.id'), primary_key=True),
        sa.Column('farm_id', sa.Integer(), sa.ForeignKey('farms.id'), nullable=False),
        sa.Column('permissions', sa.JSON(), nullable=False),
        sa.Column('is_active', sa.Boolean(), nullable=False),
    )
    op.create_index('ix_farm_staff_members_farm_id', 'farm_staff_members', ['farm_id'])


def downgrade():
    op.drop_index('ix_farm_staff_members_farm_id', table_name='farm_staff_members')
    op.drop_table('farm_staff_members')
