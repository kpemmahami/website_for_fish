"""Add institution authentication lifecycle metadata without backfilling verification."""
from alembic import op
import sqlalchemy as sa

revision = '0049_institution_auth'
down_revision = '0048_farm_staff_members'
branch_labels = None
depends_on = None

ACCOUNT_DATES = ('password_changed_at', 'temporary_password_expires_at', 'last_successful_login_at', 'activated_at')
INSTITUTION_CONTACTS = {'address': 255, 'official_phone': 16, 'official_email': 255}


def upgrade():
    op.add_column('users', sa.Column('institution_activation_required', sa.Boolean(),
                                        server_default=sa.false(), nullable=False))
    for column in ACCOUNT_DATES:
        op.add_column('users', sa.Column(column, sa.DateTime(timezone=True)))
    for column, length in INSTITUTION_CONTACTS.items():
        op.add_column('finance_institutions', sa.Column(column, sa.String(length)))
    op.add_column('finance_institutions', sa.Column('activated_at', sa.DateTime(timezone=True)))
    op.create_table(
        'institution_auth_attempts',
        sa.Column('key', sa.String(64), primary_key=True),
        sa.Column('window', sa.Integer(), nullable=False),
        sa.Column('attempts', sa.Integer(), nullable=False),
    )
    op.create_index('ix_institution_auth_attempts_window', 'institution_auth_attempts', ['window'])


def downgrade():
    op.drop_index('ix_institution_auth_attempts_window', table_name='institution_auth_attempts')
    op.drop_table('institution_auth_attempts')
    op.drop_column('users', 'institution_activation_required')
    op.drop_column('finance_institutions', 'activated_at')
    for column in reversed(INSTITUTION_CONTACTS):
        op.drop_column('finance_institutions', column)
    for column in reversed(ACCOUNT_DATES):
        op.drop_column('users', column)
