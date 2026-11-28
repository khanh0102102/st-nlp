"""Constrain private attachment metadata to safe local-storage values.

Revision ID: 0004_attachment_storage_constraints
Revises: 0003_user_session_security
"""
from alembic import op

revision = "0004_attachment_storage_constraints"
down_revision = "0003_user_session_security"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
    DO $$
    BEGIN
        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint
            WHERE conname = 'attachment_storage_key_hex'
              AND conrelid = 'report_attachments'::regclass
        ) THEN
            ALTER TABLE report_attachments
            ADD CONSTRAINT attachment_storage_key_hex
            CHECK (length(storage_key) = 32 AND storage_key !~ '[^0-9a-f]') NOT VALID;
            ALTER TABLE report_attachments
            VALIDATE CONSTRAINT attachment_storage_key_hex;
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint
            WHERE conname = 'attachment_checksum_sha256_hex'
              AND conrelid = 'report_attachments'::regclass
        ) THEN
            ALTER TABLE report_attachments
            ADD CONSTRAINT attachment_checksum_sha256_hex
            CHECK (
                checksum_sha256 IS NULL
                OR (
                    length(checksum_sha256) = 64
                    AND checksum_sha256 !~ '[^0-9a-f]'
                )
            ) NOT VALID;
            ALTER TABLE report_attachments
            VALIDATE CONSTRAINT attachment_checksum_sha256_hex;
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint
            WHERE conname = 'attachment_file_size_max_10_mib'
              AND conrelid = 'report_attachments'::regclass
        ) THEN
            ALTER TABLE report_attachments
            ADD CONSTRAINT attachment_file_size_max_10_mib
            CHECK (file_size_bytes BETWEEN 1 AND 10485760) NOT VALID;
            ALTER TABLE report_attachments
            VALIDATE CONSTRAINT attachment_file_size_max_10_mib;
        END IF;
    END;
    $$;
    """)


def downgrade() -> None:
    op.execute("""
    ALTER TABLE report_attachments
        DROP CONSTRAINT IF EXISTS attachment_file_size_max_10_mib,
        DROP CONSTRAINT IF EXISTS attachment_checksum_sha256_hex,
        DROP CONSTRAINT IF EXISTS attachment_storage_key_hex;
    """)
