"""Add durable queue, lease, snapshot and idempotency metadata to training runs."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0005_training_run_queue"
down_revision = "0004_attachment_storage"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # The initial baseline migration uses current ORM metadata.create_all(); on
    # a clean database that already creates these additions. Existing databases
    # at 0004 do not have them, so make this migration safe for both paths.
    inspector = sa.inspect(op.get_bind())
    existing_columns = {item["name"] for item in inspector.get_columns("training_runs")}
    columns = (
        sa.Column("idempotency_key", sa.String(128)),
        sa.Column("dataset_snapshot_sha256", sa.String(64)),
        sa.Column("progress_json", postgresql.JSONB()),
        sa.Column("attempt_count", sa.Integer(), server_default="0", nullable=False),
        sa.Column("max_attempts", sa.Integer(), server_default="3", nullable=False),
        sa.Column("available_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("lease_expires_at", sa.DateTime(timezone=True)),
        sa.Column("worker_id", sa.String(100)),
        sa.Column("cancel_requested_at", sa.DateTime(timezone=True)),
        sa.Column("failure_code", sa.String(80)),
    )
    for column in columns:
        if column.name not in existing_columns:
            op.add_column("training_runs", column)

    existing_indexes = {item["name"] for item in inspector.get_indexes("training_runs")}
    if "uq_training_runs_created_idempotency" not in existing_indexes:
        op.create_index(
            "uq_training_runs_created_idempotency", "training_runs",
            ["created_by", "idempotency_key"], unique=True,
            postgresql_where=sa.text("idempotency_key IS NOT NULL"),
        )
    if "ix_training_runs_claim" not in existing_indexes:
        op.create_index(
            "ix_training_runs_claim", "training_runs",
            ["run_status", "available_at", "created_at"],
        )
    existing_checks = {item["name"] for item in inspector.get_check_constraints("training_runs")}
    if not {
        "attempt_counts_nonnegative",
        "ck_training_runs_attempt_counts_nonnegative",
    }.intersection(existing_checks):
        op.create_check_constraint(
            "attempt_counts_nonnegative", "training_runs",
            "attempt_count >= 0 AND max_attempts >= 1",
        )


def downgrade() -> None:
    op.drop_constraint("attempt_counts_nonnegative", "training_runs", type_="check")
    op.drop_index("ix_training_runs_claim", table_name="training_runs")
    op.drop_index("uq_training_runs_created_idempotency", table_name="training_runs")
    for name in (
        "failure_code", "cancel_requested_at", "worker_id", "lease_expires_at",
        "available_at", "max_attempts", "attempt_count", "progress_json",
        "dataset_snapshot_sha256", "idempotency_key",
    ):
        op.drop_column("training_runs", name)
