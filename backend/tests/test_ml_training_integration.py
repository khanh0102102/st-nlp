from __future__ import annotations

import hashlib
import unicodedata
from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import uuid4

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

import app.ml.training as training_module
from app.api.datasets import _validation_result
from app.db.models import (
    Dataset,
    DatasetSample,
    IncidentCategory,
    TrainingMetric,
    TrainingRun,
    User,
)
from app.infrastructure.database import engine
from app.ml.classical import load_classical_artifact, predict_classical
from app.ml.training_jobs import (
    TRAINING_RUN_TIMEOUT_SECONDS,
    claim_training_run,
    dataset_snapshot,
    enqueue_training_run,
    execute_claimed_run,
    request_cancel,
)


@pytest.fixture
def db_session():
    """Use a savepoint-backed session so service commits remain rollbackable."""
    with engine.connect() as connection:
        outer_transaction = connection.begin()
        session = Session(
            bind=connection,
            autoflush=False,
            expire_on_commit=False,
            join_transaction_mode="create_savepoint",
        )
        try:
            yield session
        finally:
            session.close()
            if outer_transaction.is_active:
                outer_transaction.rollback()


def _create_admin(session: Session) -> User:
    user = User(
        email=f"ml-ci-{uuid4().hex}@example.test",
        display_name="ML integration test",
        role_codes=["ADMIN"],
    )
    session.add(user)
    session.flush()
    return user


def _fingerprint(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _create_dataset(
    session: Session,
    *,
    user: User,
    include_all_splits: bool = True,
) -> tuple[Dataset, list[IncidentCategory]]:
    categories = session.scalars(
        select(IncidentCategory)
        .where(IncidentCategory.is_active.is_(True))
        .order_by(IncidentCategory.sort_order)
    ).all()
    assert len(categories) == 11

    dataset = Dataset(
        dataset_name=f"synthetic-ml-ci-{uuid4().hex[:10]}",
        version_label="v1",
        dataset_status="DRAFT",
        label_schema_version="stnlp-11-categories-v1",
        split_config_json={"TRAIN": 0.5, "VALIDATION": 0.25, "TEST": 0.25},
        sample_count=0,
        class_distribution_json={},
        provenance_summary={"purpose": "synthetic CI mechanics test; not model evaluation"},
        created_by=user.id,
    )
    session.add(dataset)
    session.flush()

    samples: list[DatasetSample] = []
    splits = ("TRAIN", "VALIDATION", "TEST") if include_all_splits else ("TRAIN",)
    for category in categories:
        for split in splits:
            sample_repeats = 2 if split == "TRAIN" else 1
            for repeat in range(sample_repeats):
                text = (
                    f"{category.category_name}. "
                    f"Danh mục {category.category_code}. "
                    f"Mẫu {split.lower()} số {repeat} cho kiểm thử cơ chế."
                )
                samples.append(
                    DatasetSample(
                        dataset_id=dataset.id,
                        text_content=text,
                        category_id=category.id,
                        labeling_status="LABELED",
                        split=split,
                        source_type="SYNTHETIC_CI",
                        text_fingerprint=training_module.text_fingerprint(text),
                        label_guideline_version="ci-test-v1",
                    )
                )

    session.add_all(samples)
    session.flush()

    distribution = {category.category_code: 0 for category in categories}
    for sample in samples:
        category = next(item for item in categories if item.id == sample.category_id)
        distribution[category.category_code] += 1

    dataset.sample_count = len(samples)
    dataset.class_distribution_json = distribution
    dataset.dataset_status = "FROZEN"
    dataset.frozen_at = datetime.now(UTC)
    session.flush()
    return dataset, categories


@pytest.mark.parametrize(
    ("model_family", "expected_confidence_type"),
    [
        ("NB", "MODEL_PROBABILITY_UNCALIBRATED"),
        ("SVM", "RAW_DECISION_SCORE"),
    ],
)
def test_frozen_dataset_training_persists_run_metrics_registry_and_artifact(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
    model_family: str,
    expected_confidence_type: str,
) -> None:
    user = _create_admin(db_session)
    dataset, categories = _create_dataset(db_session, user=user)
    artifacts_dir = tmp_path / "model-artifacts"
    monkeypatch.setattr(
        training_module,
        "get_settings",
        lambda: SimpleNamespace(model_artifacts_dir=artifacts_dir),
    )

    audit_events: list[dict[str, object]] = []
    monkeypatch.setattr(
        training_module,
        "append_audit_event",
        lambda **event: audit_events.append(event),
    )

    model_version = training_module.train_registered_model(
        session=db_session,
        dataset_id=dataset.id,
        model_family=model_family,
        created_by=user.id,
        random_seed=19,
    )

    assert model_version.model_family == model_family
    assert model_version.model_status == "EVALUATED"
    assert model_version.training_run_id is not None
    assert model_version.registered_by == user.id
    assert model_version.label_schema_version == "stnlp-11-categories-v1"

    run = db_session.get(TrainingRun, model_version.training_run_id)
    assert run is not None
    assert run.dataset_id == dataset.id
    assert run.run_status == "SUCCEEDED"
    assert run.finished_at is not None
    assert run.duration_ms is not None and run.duration_ms >= 0
    assert run.failure_summary is None
    assert run.output_artifact_uri == model_version.artifact_uri

    assert len(audit_events) == 1
    assert audit_events[0]["action"] == "training.execution"
    assert audit_events[0]["resource_type"] == "training_run"
    assert audit_events[0]["resource_id"] == run.id
    assert audit_events[0]["outcome"] == "SUCCEEDED"
    assert audit_events[0]["request_id"] is None
    assert audit_events[0]["details"]["output_model_version_id"] == str(model_version.id)

    artifact_path = artifacts_dir / model_version.artifact_uri
    assert artifact_path.is_file()
    artifact_sha = hashlib.sha256(artifact_path.read_bytes()).hexdigest()
    assert artifact_sha == model_version.artifact_checksum

    loaded_model, metadata = load_classical_artifact(artifact_path)
    assert metadata["model_family"] == model_family
    assert metadata["confidence_type"] == expected_confidence_type
    assert set(metadata["class_codes"]) == {category.category_code for category in categories}

    sample_text = (
        f"{categories[0].category_name}. Danh mục {categories[0].category_code}."
    )
    prediction = predict_classical(loaded_model, metadata, sample_text)
    assert prediction["category_code"] in metadata["class_codes"]
    assert prediction["confidence_type"] == expected_confidence_type
    assert prediction["preprocessing_version"] == model_version.preprocessing_version

    metrics = db_session.scalars(
        select(TrainingMetric).where(
            TrainingMetric.training_run_id == run.id
        )
    ).all()
    assert len(metrics) == 120
    assert {metric.data_split for metric in metrics} == {
        "TRAIN",
        "VALIDATION",
        "TEST",
    }
    assert all(metric.support_count is not None for metric in metrics)

    accuracy_by_split = {
        metric.data_split: metric
        for metric in metrics
        if metric.metric_name == "accuracy"
    }
    assert set(accuracy_by_split) == {"TRAIN", "VALIDATION", "TEST"}
    for accuracy_metric in accuracy_by_split.values():
        assert accuracy_metric.metric_details_json is not None
        matrix = accuracy_metric.metric_details_json["confusion_matrix"]
        assert len(matrix) == 11
        assert all(len(row) == 11 for row in matrix)

    assert set(model_version.metrics_summary_json) == {
        "TRAIN",
        "VALIDATION",
        "TEST",
    }
    assert all(
        "f1_macro" in split_summary
        for split_summary in model_version.metrics_summary_json.values()
    )


def test_training_rejects_dataset_before_freeze_without_creating_run(
    db_session: Session,
) -> None:
    user = _create_admin(db_session)
    dataset = Dataset(
        dataset_name=f"draft-dataset-{uuid4().hex[:10]}",
        version_label="v1",
        dataset_status="DRAFT",
        label_schema_version="stnlp-11-categories-v1",
        sample_count=0,
        created_by=user.id,
    )
    db_session.add(dataset)
    db_session.flush()

    with pytest.raises(ValueError, match="FROZEN"):
        training_module.train_registered_model(
            session=db_session,
            dataset_id=dataset.id,
            model_family="NB",
            created_by=user.id,
        )

    runs = db_session.scalars(
        select(TrainingRun).where(TrainingRun.dataset_id == dataset.id)
    ).all()
    assert runs == []


def test_training_rejects_identical_text_fingerprint_across_splits(
    db_session: Session,
) -> None:
    user = _create_admin(db_session)
    categories = db_session.scalars(
        select(IncidentCategory)
        .where(IncidentCategory.is_active.is_(True))
        .order_by(IncidentCategory.sort_order)
    ).all()
    dataset = Dataset(
        dataset_name=f"leakage-dataset-{uuid4().hex[:10]}",
        version_label="v1",
        dataset_status="DRAFT",
        label_schema_version="stnlp-11-categories-v1",
        sample_count=0,
        created_by=user.id,
    )
    db_session.add(dataset)
    db_session.flush()

    duplicate_text = "Cống thoát nước bị nghẹt tại tuyến đường kiểm thử."
    equivalent_text = unicodedata.normalize(
        "NFD",
        "  CỐNG   thoát nước bị nghẹt tại tuyến đường kiểm thử. ",
    )
    legacy_fingerprint = _fingerprint(duplicate_text)
    equivalent_legacy_fingerprint = _fingerprint(equivalent_text)
    assert legacy_fingerprint != equivalent_legacy_fingerprint

    db_session.add_all(
        [
            DatasetSample(
                dataset_id=dataset.id,
                text_content=duplicate_text,
                category_id=categories[0].id,
                labeling_status="LABELED",
                split="TRAIN",
                source_type="SYNTHETIC_CI",
                text_fingerprint=legacy_fingerprint,
            ),
            DatasetSample(
                dataset_id=dataset.id,
                text_content=equivalent_text,
                category_id=categories[0].id,
                labeling_status="LABELED",
                split="VALIDATION",
                source_type="SYNTHETIC_CI",
                text_fingerprint=equivalent_legacy_fingerprint,
            ),
        ]
    )
    db_session.flush()
    dataset.sample_count = 2

    # Dataset validation and training must ignore stale/raw-byte fingerprints.
    validation = _validation_result(db_session, dataset)
    assert any("more than one data split" in issue for issue in validation["issues"])

    dataset.dataset_status = "FROZEN"
    dataset.frozen_at = datetime.now(UTC)
    db_session.flush()

    with pytest.raises(ValueError, match="normalized text.*multiple dataset splits"):
        training_module._load_training_data(db_session, dataset.id)

    runs = db_session.scalars(
        select(TrainingRun).where(TrainingRun.dataset_id == dataset.id)
    ).all()
    assert runs == []


def test_training_enqueue_is_idempotent_and_claim_is_exclusive(db_session: Session) -> None:
    user = _create_admin(db_session)
    dataset, _ = _create_dataset(db_session, user=user)
    digest = dataset_snapshot(db_session, dataset.id)
    first, created = enqueue_training_run(
        db_session, dataset_id=dataset.id, model_family="NB", created_by=user.id,
        idempotency_key="integration-key-1", random_seed=5,
    )
    second, replayed = enqueue_training_run(
        db_session, dataset_id=dataset.id, model_family="NB", created_by=user.id,
        idempotency_key="integration-key-1", random_seed=5,
    )
    assert created and not replayed
    assert first.id == second.id
    assert first.run_status == "QUEUED"
    assert first.dataset_snapshot_sha256 == digest

    claimed = claim_training_run(db_session, "worker-one")
    assert claimed is not None and claimed.id == first.id
    assert claimed.run_status == "RUNNING"
    assert claimed.attempt_count == 1
    assert claim_training_run(db_session, "worker-two") is None


def test_training_cancel_queued_and_worker_fails_snapshot_mismatch(
    db_session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    user = _create_admin(db_session)
    dataset, _ = _create_dataset(db_session, user=user)
    queued, _ = enqueue_training_run(
        db_session, dataset_id=dataset.id, model_family="NB", created_by=user.id,
        idempotency_key="cancel-key",
    )
    cancelled = request_cancel(db_session, queued.id)
    assert cancelled is not None and cancelled.run_status == "CANCELLED"

    changed, _ = enqueue_training_run(
        db_session, dataset_id=dataset.id, model_family="SVM", created_by=user.id,
        idempotency_key="snapshot-key",
    )
    # Simulate an out-of-band snapshot change without violating the frozen guard.
    monkeypatch.setattr("app.ml.training_jobs.dataset_snapshot", lambda *_args: "0" * 64)
    claim = claim_training_run(db_session, "worker-snapshot")
    assert claim is not None and claim.id == changed.id
    execute_claimed_run(db_session, changed.id, "worker-snapshot")
    db_session.refresh(changed)
    assert changed.run_status == "FAILED"
    assert changed.failure_code == "DATASET_SNAPSHOT_MISMATCH"


def test_running_training_cancel_is_applied_before_worker_execution(
    db_session: Session,
) -> None:
    user = _create_admin(db_session)
    dataset, _ = _create_dataset(db_session, user=user)
    run, created = enqueue_training_run(
        db_session,
        dataset_id=dataset.id,
        model_family="NB",
        created_by=user.id,
        idempotency_key="cancel-running-key",
    )
    assert created
    claimed = claim_training_run(db_session, "worker-cancel-running")
    assert claimed is not None and claimed.id == run.id

    requested = request_cancel(db_session, run.id)
    assert requested is not None
    assert requested.run_status == "RUNNING"
    assert requested.cancel_requested_at is not None

    execute_claimed_run(db_session, run.id, "worker-cancel-running")
    db_session.refresh(run)
    assert run.run_status == "CANCELLED"
    assert run.finished_at is not None
    assert run.worker_id is None
    assert run.lease_expires_at is None


def test_training_expired_lease_is_reclaimed_and_bounded(db_session: Session) -> None:
    from datetime import timedelta

    user = _create_admin(db_session)
    dataset, _ = _create_dataset(db_session, user=user)
    run, _ = enqueue_training_run(
        db_session, dataset_id=dataset.id, model_family="NB", created_by=user.id,
        idempotency_key="lease-key",
    )
    first = claim_training_run(db_session, "worker-before-crash")
    assert first is not None and first.id == run.id
    first.lease_expires_at = datetime.now(UTC) - timedelta(seconds=1)
    db_session.commit()
    assert claim_training_run(db_session, "worker-recovery") is None
    db_session.refresh(first)
    assert first.run_status == "QUEUED"
    first.available_at = datetime.now(UTC) - timedelta(seconds=1)
    db_session.commit()
    recovered = claim_training_run(db_session, "worker-recovery")
    assert recovered is not None and recovered.id == run.id
    assert recovered.attempt_count == 2
    recovered.max_attempts = recovered.attempt_count
    recovered.lease_expires_at = datetime.now(UTC) - timedelta(seconds=1)
    db_session.commit()
    assert claim_training_run(db_session, "worker-final") is None
    db_session.refresh(recovered)
    assert recovered.run_status == "FAILED"
    assert recovered.failure_code == "LEASE_EXPIRED"


def test_timed_out_legacy_running_run_without_lease_fails_closed(
    db_session: Session,
) -> None:
    from datetime import timedelta

    user = _create_admin(db_session)
    dataset, _ = _create_dataset(db_session, user=user)
    run, _ = enqueue_training_run(
        db_session,
        dataset_id=dataset.id,
        model_family="NB",
        created_by=user.id,
        idempotency_key="legacy-running-no-lease-key",
    )
    run.run_status = "RUNNING"
    run.started_at = datetime.now(UTC) - timedelta(
        seconds=TRAINING_RUN_TIMEOUT_SECONDS + 1
    )
    run.dataset_snapshot_sha256 = None
    run.worker_id = None
    run.lease_expires_at = None
    run.progress_json = None
    db_session.commit()

    assert claim_training_run(db_session, "worker-legacy-recovery") is None
    db_session.refresh(run)
    assert run.run_status == "FAILED"
    assert run.failure_code == "MISSING_WORKER_LEASE"
    assert run.finished_at is not None
    assert run.worker_id is None
    assert run.lease_expires_at is None


def test_training_retry_is_bounded_and_timeout_is_terminal(
    db_session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    import app.ml.training as training_module

    user = _create_admin(db_session)
    dataset, _ = _create_dataset(db_session, user=user)
    run, _ = enqueue_training_run(
        db_session, dataset_id=dataset.id, model_family="NB", created_by=user.id,
        idempotency_key="retry-key",
    )
    run.max_attempts = 2
    db_session.commit()
    monkeypatch.setattr(training_module, "train_registered_model", lambda **_kwargs: (_ for _ in ()).throw(RuntimeError("transient")))

    for attempt in (1, 2):
        if attempt > 1:
            run.available_at = datetime.now(UTC)
            db_session.commit()
        claimed = claim_training_run(db_session, f"retry-worker-{attempt}")
        assert claimed is not None and claimed.id == run.id
        execute_claimed_run(db_session, run.id, f"retry-worker-{attempt}")
        db_session.refresh(run)
        if attempt == 1:
            assert run.run_status == "QUEUED"
            assert run.attempt_count == 1
        else:
            assert run.run_status == "FAILED"
            assert run.attempt_count == 2

    timeout_run, _ = enqueue_training_run(
        db_session, dataset_id=dataset.id, model_family="SVM", created_by=user.id,
        idempotency_key="timeout-key",
    )
    monkeypatch.setattr(training_module, "train_registered_model", lambda **_kwargs: (_ for _ in ()).throw(TimeoutError("timeout")))
    timeout_claim = claim_training_run(db_session, "timeout-worker")
    assert timeout_claim is not None and timeout_claim.id == timeout_run.id
    execute_claimed_run(db_session, timeout_run.id, "timeout-worker")
    db_session.refresh(timeout_run)
    assert timeout_run.run_status == "FAILED"
    assert timeout_run.failure_code == "TRAINING_TIMEOUT"


def test_postgres_concurrent_idempotency_and_worker_claim_races() -> None:
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    # Use committed rows and independent PostgreSQL connections so the locks and
    # partial unique index are exercised across real concurrent transactions.
    with Session(engine, expire_on_commit=False) as setup:
        user = _create_admin(setup)
        dataset, _ = _create_dataset(setup, user=user)
        user_id, dataset_id = user.id, dataset.id
        setup.commit()

    enqueue_barrier = Barrier(2)

    def enqueue_concurrently():
        with Session(engine, expire_on_commit=False) as session:
            enqueue_barrier.wait(timeout=10)
            run, created = enqueue_training_run(
                session, dataset_id=dataset_id, model_family="NB", created_by=user_id,
                idempotency_key="concurrent-test-key",
            )
            return run.id, created

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _index: enqueue_concurrently(), range(2)))
    assert results[0][0] == results[1][0]
    assert sorted(created for _run_id, created in results) == [False, True]

    claim_barrier = Barrier(2)

    def claim_concurrently(worker_name: str):
        with Session(engine, expire_on_commit=False) as session:
            claim_barrier.wait(timeout=10)
            run = claim_training_run(session, worker_name)
            return run.id if run else None

    with ThreadPoolExecutor(max_workers=2) as pool:
        claims = list(pool.map(claim_concurrently, ("race-worker-a", "race-worker-b")))
    assert claims.count(results[0][0]) == 1
    assert claims.count(None) == 1


def test_training_api_enqueue_does_not_fit_in_request(
    db_session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    from fastapi.testclient import TestClient

    import app.ml.training as training_module
    from app.api.dependencies import get_current_user, get_db
    from app.core import permissions as permissions_module
    from app.main import app

    user = _create_admin(db_session)
    dataset, _ = _create_dataset(db_session, user=user)
    monkeypatch.setattr(
        permissions_module, "get_settings",
        lambda: SimpleNamespace(training_manager_user_ids=frozenset({user.id})),
    )
    monkeypatch.setattr(training_module, "train_registered_model", lambda **_kwargs: pytest.fail("fit called in API request"))

    def override_db():
        yield db_session

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = lambda: user
    try:
        response = TestClient(app).post(
            "/api/v1/admin/training-runs",
            headers={"Idempotency-Key": "api-no-fit"},
            json={"dataset_id": str(dataset.id), "model_family": "NB"},
        )
    finally:
        app.dependency_overrides.clear()
    assert response.status_code == 202
    assert response.json()["data"]["run_status"] == "QUEUED"


@pytest.mark.parametrize(
    ("role", "account_status", "listed", "expected"),
    [
        ("ADMIN", "ACTIVE", True, True),
        ("RECEIVER", "ACTIVE", True, True),
        ("CITIZEN", "ACTIVE", True, False),
        ("ADMIN", "ACTIVE", False, False),
        ("RECEIVER", "SUSPENDED", True, False),
    ],
)
def test_training_permission_is_deny_by_default(
    monkeypatch: pytest.MonkeyPatch, role: str, account_status: str,
    listed: bool, expected: bool,
) -> None:
    from types import SimpleNamespace

    from app.core import permissions as permissions_module
    from app.core.permissions import TRAINING_MANAGE, has_permission

    user_id = uuid4()
    allowlist = frozenset({user_id}) if listed else frozenset()
    monkeypatch.setattr(
        permissions_module, "get_settings",
        lambda: SimpleNamespace(training_manager_user_ids=allowlist),
    )
    user = SimpleNamespace(id=user_id, account_status=account_status, role_codes=[role])
    assert has_permission(user, TRAINING_MANAGE) is expected
