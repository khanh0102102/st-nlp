"""Add revocable sessions and persistent staff-login lockout metadata.

Revision ID: 0003_user_session_security
Revises: 0002_integrity_guards
"""
from alembic import op

revision = "0003_user_session_security"
down_revision = "0002_integrity_guards"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # 0001 uses current SQLAlchemy metadata for fresh databases. IF NOT EXISTS
    # supports both databases created before this revision and fresh installs
    # where these mapped columns already exist through metadata.create_all().
    op.execute("""
    ALTER TABLE users
        ADD COLUMN IF NOT EXISTS session_version integer NOT NULL DEFAULT 1;
    """)
    op.execute("""
    ALTER TABLE users
        ADD COLUMN IF NOT EXISTS failed_login_attempts integer NOT NULL DEFAULT 0;
    """)
    op.execute("""
    ALTER TABLE users
        ADD COLUMN IF NOT EXISTS login_locked_until timestamptz;
    """)
    op.execute("""
    DO $$
    BEGIN
        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint
            WHERE conname = 'session_version_positive'
              AND conrelid = 'users'::regclass
        ) THEN
            ALTER TABLE users
                ADD CONSTRAINT session_version_positive CHECK (session_version >= 1);
        END IF;
        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint
            WHERE conname = 'failed_login_attempts_nonnegative'
              AND conrelid = 'users'::regclass
        ) THEN
            ALTER TABLE users
                ADD CONSTRAINT failed_login_attempts_nonnegative
                CHECK (failed_login_attempts >= 0);
        END IF;
    END;
    $$;
    """)

    # Invalidate all existing sessions whenever permissions or account status
    # changes. The user row remains the authoritative authorization source.
    op.execute("""
    CREATE OR REPLACE FUNCTION stnlp_bump_user_session_version()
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
    op.execute("DROP TRIGGER IF EXISTS trg_users_bump_session_version ON users")
    op.execute("""
    CREATE TRIGGER trg_users_bump_session_version
    BEFORE UPDATE OF role_codes, account_status ON users
    FOR EACH ROW EXECUTE FUNCTION stnlp_bump_user_session_version();
    """)


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS trg_users_bump_session_version ON users")
    op.execute("DROP FUNCTION IF EXISTS stnlp_bump_user_session_version()")
    # Dropping the columns also drops their dependent check constraints. The
    # names differ between legacy upgrades and fresh schemas built from ORM
    # metadata (which applies the ck_users_ naming convention).
    op.drop_column("users", "login_locked_until")
    op.drop_column("users", "failed_login_attempts")
    op.drop_column("users", "session_version")
