"""PostgreSQL-backed training queue services shared by API and CLI."""
from __future__ import annotations

import logging
import os
import socket
import threading
from datetime import UTC, datetime, timedelta
from importlib.metadata import PackageNotFoundError, version
from uuid import UUID

from sqlalchemy import and_, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db.models import Dataset, TrainingRun
from app.infrastructure.audit import append_audit_event
from app.ml.preprocessing import PREPROCESSING_VERSION

SUPPORTED_FAMILIES = frozenset({"NB", "SVM", "CNN_1D", "LSTM"})

ALGORITHM_NAMES = {
    "NB": "MultinomialNB", "SVM": "LinearSVC",
    "CNN_1D": "TextCNN1D", "LSTM": "BidirectionalLSTM",
}
LEASE_SECONDS = int(os.getenv("TRAINING_LEASE_SECONDS", "120"))
MAX_ATTEMPTS = int(os.getenv("TRAINING_MAX_ATTEMPTS", "3"))
TRAINING_RUN_TIMEOUT_SECONDS = int(os.getenv("TRAINING_RUN_TIMEOUT_SECONDS", "3600"))
logger = logging.getLogger(__name__)


def _runtime_versions() -> dict[str, str]:
    versions = {"python": f"{os.sys.version_info.major}.{os.sys.version_info.minor}.{os.sys.version_info.micro}"}
    for package in ("scikit-learn", "underthesea", "torch"):
        try:
            versions[package] = version(package)
        except PackageNotFoundError:
            continue
    return versions


def _audit_transition(run: TrainingRun, outcome: str, code: str | None = None) -> None:
    try:
        append_audit_event(
            actor_id=run.created_by, action="training.worker_transition",
            resource_type="training_run", resource_id=run.id, outcome=outcome,
            request_id=None, details={"failure_code": code, "attempt_count": run.attempt_count},
        )
    except Exception:
        # Training state remains authoritative in PostgreSQL; retain an error
        # signal if the separate audit sink is unavailable.
        logger.exception("Could not append training transition audit event")


def dataset_snapshot(session: Session, dataset_id: UUID) -> str:
    dataset = session.get(Dataset, dataset_id)
    if dataset is None or dataset.dataset_status != "FROZEN":
        raise ValueError("Training requires a FROZEN dataset version.")
    # Reuse the canonical full Dataset validator/digest used by Dataset APIs,
    # then apply training's stricter exact-category and split checks.
    from app.api.datasets import _validation_result
    validation = _validation_result(session, dataset)
    if not validation["valid"]:
        raise ValueError("Dataset validation failed; training cannot be queued.")
    return str(validation["dataset_fingerprint"])


def enqueue_training_run(
    session: Session, *, dataset_id: UUID, model_family: str, created_by: UUID,
    idempotency_key: str, random_seed: int = 42, epochs: int = 15,
) -> tuple[TrainingRun, bool]:
    family = model_family.upper()
    if family not in SUPPORTED_FAMILIES:
        raise ValueError("model_family must be NB, SVM, CNN_1D or LSTM.")
    if not idempotency_key.strip() or len(idempotency_key) > 128:
        raise ValueError("A non-empty idempotency key of at most 128 characters is required.")
    dataset = session.scalar(
        select(Dataset).where(Dataset.id == dataset_id).with_for_update()
    )
    if dataset is None:
        raise LookupError("Dataset not found.")
    if dataset.dataset_status != "FROZEN":
        raise ValueError("Training requires a FROZEN dataset version.")
    # Runs the same full validation/loading path used by model execution while the
    # Dataset parent lock prevents API mutations between validation and enqueue.
    snapshot = dataset_snapshot(session, dataset_id)
    existing = session.scalar(select(TrainingRun).where(
        TrainingRun.created_by == created_by,
        TrainingRun.idempotency_key == idempotency_key,
    ))
    if existing is not None:
        session.commit()
        return existing, False
    run = TrainingRun(
        dataset_id=dataset_id, model_family=family,
        algorithm_name=ALGORITHM_NAMES[family],
        text_representation="TFIDF_WORD_NGRAM_1_2" if family in {"NB", "SVM"} else "TOKEN_IDS_VOCAB",
        hyperparameters_json={
            "random_seed": random_seed,
            "epochs": epochs if family in {"CNN_1D", "LSTM"} else None,
            "runtime_versions": _runtime_versions(),
        },
        preprocessing_version=PREPROCESSING_VERSION, random_seed=random_seed,
        code_version=os.getenv("GIT_COMMIT_SHA"), environment_version=f"python-{os.sys.version_info.major}.{os.sys.version_info.minor}.{os.sys.version_info.micro}",
        run_status="QUEUED", created_by=created_by,
        idempotency_key=idempotency_key, dataset_snapshot_sha256=snapshot,
        progress_json={"stage": "QUEUED"}, attempt_count=0, max_attempts=MAX_ATTEMPTS,
    )
    session.add(run)
    try:
        session.commit()
        session.refresh(run)
        return run, True
    except IntegrityError:
        session.rollback()
        existing = session.scalar(select(TrainingRun).where(
            TrainingRun.created_by == created_by,
            TrainingRun.idempotency_key == idempotency_key,
        ))
        if existing is None:
            raise
        return existing, False


def request_cancel(session: Session, run_id: UUID) -> TrainingRun | None:
    run = session.scalar(select(TrainingRun).where(TrainingRun.id == run_id).with_for_update())
    if run is None:
        return None
    now = datetime.now(UTC)
    if run.run_status == "QUEUED":
        run.run_status = "CANCELLED"
        run.finished_at = now
        run.progress_json = {"stage": "CANCELLED"}
    elif run.run_status == "RUNNING":
        run.cancel_requested_at = now
        run.progress_json = {**(run.progress_json or {}), "cancel_requested": True}
    session.commit()
    session.refresh(run)
    return run


def claim_training_run(
    session: Session, worker_id: str, run_id: UUID | None = None
) -> TrainingRun | None:
    now = datetime.now(UTC)
    # Expired leases and timed-out pre-queue RUNNING records are handled in the
    # same locked transaction as claims. Older direct-training records can lack
    # both a lease and a snapshot; those are failed closed below, never retrained.
    legacy_running_cutoff = now - timedelta(seconds=TRAINING_RUN_TIMEOUT_SECONDS)
    stale = session.scalars(select(TrainingRun).where(
        TrainingRun.run_status == "RUNNING",
        or_(
            TrainingRun.lease_expires_at < now,
            and_(
                TrainingRun.lease_expires_at.is_(None),
                TrainingRun.worker_id.is_(None),
                TrainingRun.started_at.is_not(None),
                TrainingRun.started_at < legacy_running_cutoff,
            ),
        ),
    ).with_for_update(skip_locked=True)).all()
    for run in stale:
        missing_legacy_snapshot = (
            run.lease_expires_at is None and run.dataset_snapshot_sha256 is None
        )
        if run.cancel_requested_at is not None:
            run.run_status = "CANCELLED"
            run.failure_code = None
            run.failure_summary = None
            run.finished_at = now
            run.progress_json = {"stage": "CANCELLED"}
            _audit_transition(run, run.run_status)
        elif missing_legacy_snapshot:
            run.run_status = "FAILED"
            run.failure_code = "MISSING_WORKER_LEASE"
            run.failure_summary = (
                "Timed-out legacy training run has no worker lease or dataset snapshot."
            )
            run.finished_at = now
            run.progress_json = {"stage": "FAILED"}
            _audit_transition(run, run.run_status, run.failure_code)
        elif run.attempt_count >= run.max_attempts:
            run.run_status = "CANCELLED" if run.cancel_requested_at else "FAILED"
            run.failure_code = "LEASE_EXPIRED"
            run.failure_summary = "Worker lease expired after maximum attempts."
            run.finished_at = now
            run.progress_json = {"stage": run.run_status}
            _audit_transition(run, run.run_status, run.failure_code)
        else:
            run.run_status = "QUEUED"
            run.available_at = now + timedelta(seconds=min(300, 2 ** run.attempt_count))
            run.progress_json = {"stage": "RETRY_WAIT"}
        run.worker_id = None
        run.lease_expires_at = None
    claim_query = select(TrainingRun).where(
        TrainingRun.run_status == "QUEUED",
        TrainingRun.available_at <= now,
        TrainingRun.cancel_requested_at.is_(None),
    )
    if run_id is not None:
        claim_query = claim_query.where(TrainingRun.id == run_id)
    run = session.scalar(claim_query.order_by(TrainingRun.created_at, TrainingRun.id).with_for_update(skip_locked=True).limit(1))
    if run is None:
        session.commit()
        return None
    run.run_status = "RUNNING"
    run.started_at = run.started_at or now
    run.attempt_count += 1
    run.hyperparameters_json = {
        **(run.hyperparameters_json or {}),
        "runtime_versions": _runtime_versions(),
    }
    run.worker_id = worker_id
    run.lease_expires_at = now + timedelta(seconds=LEASE_SECONDS)
    run.progress_json = {"stage": "STARTING", "attempt": run.attempt_count}
    session.commit()
    session.refresh(run)
    return run


def execute_claimed_run(session: Session, run_id: UUID, worker_id: str) -> None:
    run = session.scalar(select(TrainingRun).where(TrainingRun.id == run_id).with_for_update())
    if run is None or run.run_status != "RUNNING" or run.worker_id != worker_id:
        return
    if run.cancel_requested_at is not None:
        run.run_status = "CANCELLED"
        run.finished_at = datetime.now(UTC)
        run.progress_json = {"stage": "CANCELLED"}
        run.worker_id = None
        run.lease_expires_at = None
        session.commit()
        _audit_transition(run, "CANCELLED")
        return
    try:
        current_snapshot = dataset_snapshot(session, run.dataset_id)
        if current_snapshot != run.dataset_snapshot_sha256:
            raise ValueError("DATASET_SNAPSHOT_MISMATCH")
        # Import the ML execution core only in the worker process/image. The
        # API runtime remains free of joblib/scikit-learn/PyTorch dependencies.
        from app.ml.training import train_registered_model
        train_registered_model(
            session=session, dataset_id=run.dataset_id, model_family=run.model_family,
            created_by=run.created_by, random_seed=run.random_seed or 42,
            epochs=int((run.hyperparameters_json or {}).get("epochs") or 15),
            training_run_id=run.id, expected_snapshot=run.dataset_snapshot_sha256,
        )
    except Exception as exc:  # noqa: BLE001 -- persist job failure and apply bounded retries.
        session.rollback()
        current = session.scalar(select(TrainingRun).where(TrainingRun.id == run_id).with_for_update())
        if current is None or current.run_status in {"SUCCEEDED", "CANCELLED"}:
            return
        now = datetime.now(UTC)
        current.worker_id = None
        current.lease_expires_at = None
        # ValueError is validation/configuration and permanent; operational
        # exceptions receive bounded retries with exponential backoff.
        permanent = isinstance(exc, (ValueError, TimeoutError))
        if current.cancel_requested_at is not None or "TRAINING_CANCEL_REQUESTED" in str(exc):
            current.run_status = "CANCELLED"
            current.finished_at = now
        elif not permanent and current.attempt_count < current.max_attempts:
            current.run_status = "QUEUED"
            current.available_at = now + timedelta(seconds=min(300, 2 ** current.attempt_count))
            current.progress_json = {"stage": "RETRY_WAIT", "attempt": current.attempt_count}
            current.finished_at = None
            current.failure_code = None
            current.failure_summary = None
        else:
            current.run_status = "FAILED"
            current.finished_at = now
            current.progress_json = {"stage": "FAILED"}
            current.failure_code = (
                "DATASET_SNAPSHOT_MISMATCH" if "DATASET_SNAPSHOT_MISMATCH" in str(exc)
                else "TRAINING_TIMEOUT" if isinstance(exc, TimeoutError)
                else type(exc).__name__.upper()[:80]
            )
            current.failure_summary = "Training exceeded the configured time limit." if isinstance(exc, TimeoutError) else "Training failed validation." if permanent else "Training failed after retry limit."
        session.commit()
        if current.run_status in {"FAILED", "CANCELLED"}:
            _audit_transition(current, current.run_status, current.failure_code)


def worker_loop(stop_event, *, poll_seconds: float = 2.0) -> None:
    worker_id = f"{socket.gethostname()}-{os.getpid()}"
    from app.infrastructure.database import SessionLocal
    while not stop_event.is_set():
        with SessionLocal() as session:
            run = claim_training_run(session, worker_id)
        if run is None:
            stop_event.wait(poll_seconds)
            continue
        heartbeat_stop = threading.Event()

        def heartbeat(run_id=run.id, stop_event=heartbeat_stop) -> None:
            interval = max(1, LEASE_SECONDS // 3)
            while not stop_event.wait(interval):
                with SessionLocal() as heartbeat_session:
                    current = heartbeat_session.scalar(select(TrainingRun).where(
                        TrainingRun.id == run_id,
                        TrainingRun.run_status == "RUNNING",
                        TrainingRun.worker_id == worker_id,
                    ).with_for_update())
                    if current is None:
                        return
                    current.lease_expires_at = datetime.now(UTC) + timedelta(seconds=LEASE_SECONDS)
                    heartbeat_session.commit()

        heartbeat_thread = threading.Thread(target=heartbeat, daemon=True)
        heartbeat_thread.start()
        try:
            with SessionLocal() as session:
                execute_claimed_run(session, run.id, worker_id)
        finally:
            heartbeat_stop.set()
            heartbeat_thread.join(timeout=5)
