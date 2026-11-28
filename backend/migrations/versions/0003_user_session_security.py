"""Add revocable sessions and persistent staff-login lockout metadata.

Revision ID: 0003_user_session_security
Revises: 0002_integrity_guards
"""
from alembic import op
import sqlalchemy as sa

revision = "0003_user_session_security"
down_revision = "0002_integrity_guards"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column(
            "session_version",
            sa.Integer(),
            nullable=False,
            server_default=sa.text("1"),
        ),
    )
    op.add_column(
        "users",
        sa.Column(
            "failed_login_attempts",
            sa.Integer(),
            nullable=False,
            server_default=sa.text("0"),
        ),
    )
    op.add_column(
        "users",
        sa.Column(
            "login_locked_until",
            sa.DateTime(timezone=True),
            nullable=True,
        ),
    )
    op.create_check_constraint(
        "session_version_positive",
        "users",
        "session_version >= 1",
    )
    op.create_check_constraint(
        "failed_login_attempts_nonnegative",
        "users",
        "failed_login_attempts >= 0",
    )

    # Invalidate all existing sessions whenever permissions or account status
    # changes. The user row remains the authoritative authorization source.
    op.execute("""
    CREATE FUNCTION stnlp_bump_user_session_version()
    RETURNS trigger AS $$
    BEGIN
        IF NEW.role_codes IS DISTINCT FROM OLD.role_codes
           OR NEW.account_status IS DISTINCT FROM OLD.account_status THEN
            NEW.session_version := OLD.session_version + 1;
        END IF;
        RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;
    """)
    op.execute("""
    CREATE TRIGGER trg_users_bump_session_version
    BEFORE UPDATE OF role_codes, account_status ON users
    FOR EACH ROW EXECUTE FUNCTION stnlp_bump_user_session_version();
    """)


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS trg_users_bump_session_version ON users")
    op.execute("DROP FUNCTION IF EXISTS stnlp_bump_user_session_version()")
    op.drop_constraint("failed_login_attempts_nonnegative", "users", type_="check")
    op.drop_constraint("session_version_positive", "users", type_="check")
    op.drop_column("users", "login_locked_until")
    op.drop_column("users", "failed_login_attempts")
    op.drop_column("users", "session_version")
