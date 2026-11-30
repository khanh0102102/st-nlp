from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

import app.api.datasets as datasets_api
import app.core.permissions as permission_policy
from app.api.dependencies import get_current_user, get_db
from app.db.models import Dataset, DatasetSample, IncidentCategory, User
from app.infrastructure.database import SessionLocal, engine
from app.main import app


@pytest.fixture
def db_session():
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


def _user(session: Session, role: str = "ADMIN") -> User:
    user = User(
        email=f"dataset-api-{role.lower()}-{uuid4().hex}@example.test",
        display_name=f"{role.title()} dataset test",
        role_codes=[role],
        account_status="ACTIVE",
    )
    session.add(user)
    session.flush()
    return user


def _categories(session: Session) -> list[IncidentCategory]:
    categories = session.scalars(
        select(IncidentCategory)
        .where(IncidentCategory.is_active.is_(True))
        .order_by(IncidentCategory.sort_order, IncidentCategory.category_code)
    ).all()
    assert len(categories) == 11
    return categories


def _dataset(
    session: Session,
    owner: User,
    *,
    name: str | None = None,
    status: str = "DRAFT",
    version: str = "v1",
) -> Dataset:
    dataset = Dataset(
        dataset_name=name or f"dataset-{uuid4().hex[:10]}",
        version_label=version,
        dataset_status=status,
        label_schema_version=datasets_api.LABEL_SCHEMA_VERSION,
        split_config_json={"TRAIN": 0.7, "VALIDATION": 0.15, "TEST": 0.15},
        sample_count=0,
        class_distribution_json={},
        provenance_summary={"purpose": "synthetic PostgreSQL integration test"},
        created_by=owner.id,
    )
    session.add(dataset)
    session.flush()
    return dataset


def _sample(
    session: Session,
    dataset: Dataset,
    category: IncidentCategory,
    *,
    text: str,
    split: str,
    status: str = "LABELED",
) -> DatasetSample:
    sample = DatasetSample(
        dataset_id=dataset.id,
        text_content=text,
        category_id=category.id if status == "LABELED" else None,
        labeling_status=status,
        split=split,
        source_type="SYNTHETIC_CI",
        text_fingerprint=datasets_api._fingerprint(text),
        label_guideline_version="ci-guideline-v1",
    )
    session.add(sample)
    return sample


def _populate_valid_dataset(
    session: Session,
    dataset: Dataset,
    categories: list[IncidentCategory] | None = None,
) -> list[DatasetSample]:
    categories = categories or _categories(session)
    rows: list[DatasetSample] = []
    for category in categories:
        for split in ("TRAIN", "VALIDATION", "TEST"):
            content = (
                f"Dataset {dataset.id} category {category.category_code} "
                f"split {split} unique sample."
            )
            rows.append(_sample(session, dataset, category, text=content, split=split))
    session.flush()
    dataset.sample_count = len(rows)
    dataset.class_distribution_json = {
        category.category_code: 3 for category in categories
    }
    session.flush()
    return rows


def _override(
    session: Session,
    principal: User,
    *,
    dataset_manager_ids: set[UUID] | None = None,
) -> tuple[dict, object]:
    previous = app.dependency_overrides.copy()
    previous_get_settings = permission_policy.get_settings
    granted_ids = dataset_manager_ids
    if granted_ids is None:
        granted_ids = {principal.id} if "ADMIN" in set(principal.role_codes or []) else set()
    permission_policy.get_settings = lambda: SimpleNamespace(
        dataset_manager_user_ids=frozenset(granted_ids)
    )

    def override_db():
        try:
            yield session
        except Exception:
            session.rollback()
            raise

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = lambda: principal
    return previous, previous_get_settings


def _restore(previous: tuple[dict, object]) -> None:
    overrides, previous_get_settings = previous
    app.dependency_overrides.clear()
    app.dependency_overrides.update(overrides)
    permission_policy.get_settings = previous_get_settings


def _request() -> SimpleNamespace:
    return SimpleNamespace(state=SimpleNamespace(request_id="dataset-integration-test"))


def _committed_dataset(*, make_valid: bool = False, status: str = "DRAFT"):
    """Create independently committed rows for real multi-connection tests."""
    with SessionLocal.begin() as session:
        owner = _user(session)
        categories = _categories(session)
        dataset = _dataset(session, owner, status=status)
        if make_valid:
            _populate_valid_dataset(session, dataset, categories)
        return owner.id, dataset.id, [item.id for item in categories]


def _cleanup_committed(dataset_id: UUID, owner_id: UUID) -> None:
    with SessionLocal.begin() as session:
        session.execute(delete(DatasetSample).where(DatasetSample.dataset_id == dataset_id))
        session.execute(delete(Dataset).where(Dataset.id == dataset_id))
        session.execute(delete(User).where(User.id == owner_id))


def _category_code(session: Session, category_id: UUID) -> str:
    category = session.get(IncidentCategory, category_id)
    assert category is not None
    return category.category_code


def test_valid_dataset_validation_is_repeatable_and_bound_to_one_version(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    admin = _user(db_session)
    categories = _categories(db_session)
    parent = _dataset(db_session, admin, name="versioned-validation")
    child = _dataset(db_session, admin, name=parent.dataset_name, version="v2")
    _populate_valid_dataset(db_session, parent, categories)
    _populate_valid_dataset(db_session, child, categories)
    monkeypatch.setattr(datasets_api, "_audit", lambda *args, **kwargs: True)
    previous = _override(db_session, admin)

    try:
        with TestClient(app) as client:
            first = client.post(f"/api/v1/admin/datasets/{parent.id}/validate")
            second = client.post(f"/api/v1/admin/datasets/{parent.id}/validate")
            other_version = client.post(f"/api/v1/admin/datasets/{child.id}/validate")
    finally:
        _restore(previous)

    assert first.status_code == second.status_code == other_version.status_code == 200
    result = first.json()["data"]
    assert result["valid"] is True
    assert result["dataset_id"] == str(parent.id)
    assert result["version_label"] == "v1"
    assert result["sample_count"] == 33
    assert result["labeled_sample_count"] == 33
    assert result["split_counts"] == {"TRAIN": 11, "VALIDATION": 11, "TEST": 11}
    assert len(result["class_distribution"]) == 11
    assert len(result["snapshot_fingerprint"]) == 64
    assert result["snapshot_fingerprint"] == second.json()["data"]["snapshot_fingerprint"]
    assert result["snapshot_fingerprint"] != other_version.json()["data"]["snapshot_fingerprint"]
    assert first.json()["meta"]["dataset_status"] == "READY"


def test_validation_rejects_empty_dataset_and_missing_splits(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    admin = _user(db_session)
    categories = _categories(db_session)
    empty = _dataset(db_session, admin)
    missing_splits = _dataset(db_session, admin)
    whitespace_only = _dataset(db_session, admin)
    for category in categories:
        _sample(
            db_session,
            missing_splits,
            category,
            text=f"Only TRAIN for {category.category_code} and unique data.",
            split="TRAIN",
        )
    db_session.add(
        DatasetSample(
            dataset_id=whitespace_only.id,
            text_content="   \t\n ",
            category_id=categories[0].id,
            labeling_status="LABELED",
            split="TRAIN",
            source_type="LEGACY_IMPORT",
            text_fingerprint=None,
        )
    )
    db_session.flush()

    monkeypatch.setattr(datasets_api, "_audit", lambda *args, **kwargs: True)
    previous = _override(db_session, admin)
    try:
        with TestClient(app) as client:
            empty_response = client.post(f"/api/v1/admin/datasets/{empty.id}/validate")
            whitespace_response = client.post(
                f"/api/v1/admin/datasets/{whitespace_only.id}/validate"
            )
            missing_response = client.post(
                f"/api/v1/admin/datasets/{missing_splits.id}/validate"
            )
    finally:
        _restore(previous)

    empty_issues = empty_response.json()["data"]["issues"]
    assert empty_response.status_code == 200
    assert "Dataset has no samples." in empty_issues
    assert "Dataset has no labeled samples." in empty_issues

    missing_issues = missing_response.json()["data"]["issues"]
    assert missing_response.status_code == 200
    assert "Split VALIDATION has no labeled samples." in missing_issues
    assert "Split TEST has no labeled samples." in missing_issues
    assert missing_response.json()["meta"]["dataset_status"] == "DRAFT"

    assert whitespace_response.status_code == 200
    assert any("has empty text" in issue for issue in whitespace_response.json()["data"]["issues"])
    assert whitespace_response.json()["meta"]["dataset_status"] == "DRAFT"


def test_validation_rejects_missing_active_category_and_split_leakage(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    admin = _user(db_session)
    categories = _categories(db_session)
    dataset = _dataset(db_session, admin)
    rows = _populate_valid_dataset(db_session, dataset, categories)
    _sample(
        db_session,
        dataset,
        categories[0],
        text="  NORMALIZED duplicate   sample for leak check. ",
        split="TRAIN",
    )
    _sample(
        db_session,
        dataset,
        categories[1],
        text="normalized duplicate sample for leak check.",
        split="TEST",
    )
    missing_train = next(
        sample for sample in rows
        if sample.category_id == categories[-1].id and sample.split == "TRAIN"
    )
    db_session.delete(missing_train)
    db_session.flush()

    monkeypatch.setattr(datasets_api, "_audit", lambda *args, **kwargs: True)
    previous = _override(db_session, admin)
    try:
        with TestClient(app) as client:
            response = client.post(f"/api/v1/admin/datasets/{dataset.id}/validate")
    finally:
        _restore(previous)

    issues = response.json()["data"]["issues"]
    assert response.status_code == 200
    assert any("more than one data split" in issue for issue in issues)
    assert any("TRAIN split is missing categories:" in issue for issue in issues)
    assert response.json()["meta"]["dataset_status"] == "DRAFT"


def test_validation_rejects_noncanonical_category_codes_and_label_schema(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    admin = _user(db_session)
    categories = _categories(db_session)
    dataset = _dataset(db_session, admin)
    _populate_valid_dataset(db_session, dataset, categories)
    categories[0].category_code = "UNEXPECTED_CATEGORY_CODE"
    dataset.label_schema_version = "legacy-unknown-schema"
    db_session.flush()

    monkeypatch.setattr(datasets_api, "_audit", lambda *args, **kwargs: True)
    previous = _override(db_session, admin)
    try:
        with TestClient(app) as client:
            response = client.post(f"/api/v1/admin/datasets/{dataset.id}/validate")
    finally:
        _restore(previous)

    assert response.status_code == 200
    issues = response.json()["data"]["issues"]
    assert "The active category codes and order must match the canonical 11-category catalog." in issues
    assert "Dataset label_schema_version does not match the canonical 11-category schema." in issues
    assert response.json()["meta"]["dataset_status"] == "DRAFT"


def test_validation_requires_exactly_eleven_active_categories(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    admin = _user(db_session)
    categories = _categories(db_session)
    dataset = _dataset(db_session, admin)
    _populate_valid_dataset(db_session, dataset, categories)
    categories[-1].is_active = False
    db_session.flush()

    monkeypatch.setattr(datasets_api, "_audit", lambda *args, **kwargs: True)
    previous = _override(db_session, admin)
    try:
        with TestClient(app) as client:
            response = client.post(f"/api/v1/admin/datasets/{dataset.id}/validate")
    finally:
        _restore(previous)

    assert response.status_code == 200
    assert "The active category catalog must contain exactly 11 categories." in response.json()["data"]["issues"]
    assert response.json()["meta"]["dataset_status"] == "DRAFT"


def test_sample_crud_refreshes_statistics_and_invalidates_ready_snapshot(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    admin = _user(db_session)
    categories = _categories(db_session)
    dataset = _dataset(db_session, admin)
    _populate_valid_dataset(db_session, dataset, categories)
    monkeypatch.setattr(datasets_api, "_audit", lambda *args, **kwargs: True)
    previous = _override(db_session, admin)

    try:
        with TestClient(app) as client:
            validated = client.post(f"/api/v1/admin/datasets/{dataset.id}/validate")
            assert validated.json()["meta"]["dataset_status"] == "READY"

            created = client.post(
                f"/api/v1/admin/datasets/{dataset.id}/samples",
                json={
                    "text_content": "A new unique road damage sample.",
                    "category_code": categories[0].category_code,
                    "split": "TRAIN",
                    "labeling_status": "LABELED",
                },
            )
            assert created.status_code == 201
            sample_id = created.json()["data"]["id"]
            after_create = client.get(f"/api/v1/admin/datasets/{dataset.id}").json()["data"]
            assert after_create["sample_count"] == 34
            assert after_create["class_distribution"][categories[0].category_code] == 4
            assert after_create["dataset_status"] == "DRAFT"

            duplicate = client.post(
                f"/api/v1/admin/datasets/{dataset.id}/samples",
                json={
                    "text_content": "  A NEW   unique road damage sample. ",
                    "category_code": categories[0].category_code,
                    "split": "TEST",
                    "labeling_status": "LABELED",
                },
            )
            assert duplicate.status_code == 409

            updated = client.patch(
                f"/api/v1/admin/datasets/samples/{sample_id}",
                json={
                    "text_content": "Changed to another unique sample.",
                    "category_code": categories[1].category_code,
                    "split": "VALIDATION",
                    "labeling_status": "LABELED",
                },
            )
            assert updated.status_code == 200
            after_update = client.get(f"/api/v1/admin/datasets/{dataset.id}").json()["data"]
            assert after_update["sample_count"] == 34
            assert after_update["class_distribution"][categories[0].category_code] == 3
            assert after_update["class_distribution"][categories[1].category_code] == 4

            deleted = client.delete(f"/api/v1/admin/datasets/samples/{sample_id}")
            assert deleted.status_code == 200
            after_delete = client.get(f"/api/v1/admin/datasets/{dataset.id}").json()["data"]
            assert after_delete["sample_count"] == 33
            assert after_delete["class_distribution"][categories[1].category_code] == 3
            assert after_delete["dataset_status"] == "DRAFT"
    finally:
        _restore(previous)


def test_split_policy_change_invalidates_ready_validation(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    admin = _user(db_session)
    dataset = _dataset(db_session, admin)
    _populate_valid_dataset(db_session, dataset)
    monkeypatch.setattr(datasets_api, "_audit", lambda *args, **kwargs: True)
    previous = _override(db_session, admin)

    try:
        with TestClient(app) as client:
            assert client.post(f"/api/v1/admin/datasets/{dataset.id}/validate").json()["meta"]["dataset_status"] == "READY"
            response = client.patch(
                f"/api/v1/admin/datasets/{dataset.id}",
                json={"split_config_json": {"TRAIN": 0.6, "VALIDATION": 0.2, "TEST": 0.2}},
            )
            assert response.status_code == 200
            assert response.json()["data"]["dataset_status"] == "DRAFT"
    finally:
        _restore(previous)


def test_version_freeze_is_atomic_and_frozen_samples_are_read_only(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    admin = _user(db_session)
    dataset = _dataset(db_session, admin)
    samples = _populate_valid_dataset(db_session, dataset)
    monkeypatch.setattr(datasets_api, "_audit", lambda *args, **kwargs: True)
    previous = _override(db_session, admin)

    try:
        with TestClient(app) as client:
            validation = client.post(f"/api/v1/admin/datasets/{dataset.id}/validate")
            assert validation.json()["meta"]["dataset_status"] == "READY"
            # Simulate a READY row whose denormalized statistics predate the fix.
            dataset.sample_count = 0
            dataset.class_distribution_json = {}
            db_session.flush()

            version = client.post(
                f"/api/v1/admin/datasets/{dataset.id}/versions",
                json={"version_label": "v2"},
            )
            assert version.status_code == 201
            frozen_parent = version.json()["data"]["frozen_parent"]
            child = version.json()["data"]["new_version"]
            assert frozen_parent["dataset_status"] == "FROZEN"
            assert frozen_parent["sample_count"] == 33
            assert len(frozen_parent["class_distribution"]) == 11
            assert child["sample_count"] == 33
            assert len(child["class_distribution"]) == 11
            assert child["dataset_status"] == "DRAFT"
            assert child["parent_dataset_id"] == str(dataset.id)

            blocked_dataset_update = client.patch(
                f"/api/v1/admin/datasets/{dataset.id}",
                json={"dataset_name": "forbidden-change"},
            )
            blocked_sample_create = client.post(
                f"/api/v1/admin/datasets/{dataset.id}/samples",
                json={"text_content": "Frozen dataset must reject writes."},
            )
            blocked_sample_update = client.patch(
                f"/api/v1/admin/datasets/samples/{samples[0].id}",
                json={"text_content": "Frozen sample changed."},
            )
            blocked_sample_delete = client.delete(
                f"/api/v1/admin/datasets/samples/{samples[0].id}"
            )
            assert blocked_dataset_update.status_code == 409
            assert blocked_sample_create.status_code == 409
            assert blocked_sample_update.status_code == 409
            assert blocked_sample_delete.status_code == 409

            frozen_samples = client.get(
                f"/api/v1/admin/datasets/{dataset.id}/samples?page=1&page_size=100"
            )
            child_samples = client.get(
                f"/api/v1/admin/datasets/{child['id']}/samples?page=1&page_size=100"
            )
            assert frozen_samples.json()["meta"]["total"] == 33
            assert child_samples.json()["meta"]["total"] == 33
    finally:
        _restore(previous)


def test_dataset_permission_is_explicit_and_backend_enforced(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    admin = _user(db_session)
    receiver = _user(db_session, "RECEIVER")
    dataset = _dataset(db_session, admin)
    sample = _sample(
        db_session,
        dataset,
        _categories(db_session)[0],
        text="Permission fixture sample.",
        split="TRAIN",
    )
    db_session.flush()
    monkeypatch.setattr(datasets_api, "_audit", lambda *args, **kwargs: True)

    previous = _override(db_session, receiver)
    try:
        with TestClient(app) as client:
            paths = [
                ("get", "/api/v1/admin/datasets"),
                ("get", f"/api/v1/admin/datasets/{dataset.id}"),
                ("post", "/api/v1/admin/datasets", {"dataset_name": "forbidden", "version_label": "v1"}),
                ("patch", f"/api/v1/admin/datasets/{dataset.id}", {"dataset_name": "forbidden"}),
                ("get", f"/api/v1/admin/datasets/{dataset.id}/samples"),
                ("post", f"/api/v1/admin/datasets/{dataset.id}/samples", {"text_content": "not allowed"}),
                ("patch", f"/api/v1/admin/datasets/samples/{sample.id}", {"text_content": "not allowed"}),
                ("delete", f"/api/v1/admin/datasets/samples/{sample.id}"),
                ("post", f"/api/v1/admin/datasets/{dataset.id}/validate", {}),
                ("post", f"/api/v1/admin/datasets/{dataset.id}/versions", {"version_label": "v2"}),
            ]
            for method, path, *payload in paths:
                response = (
                    getattr(client, method)(path, json=payload[0])
                    if payload else getattr(client, method)(path)
                )
                assert response.status_code == 403, (method, path, response.text)
    finally:
        _restore(previous)

    # ADMIN alone is not a blanket AI/Data permission.
    unlisted_admin = _user(db_session, "ADMIN")
    previous = _override(db_session, unlisted_admin, dataset_manager_ids=set())
    try:
        with TestClient(app) as client:
            denied_requests = [
                ("get", "/api/v1/admin/datasets", None),
                ("get", f"/api/v1/admin/datasets/{dataset.id}", None),
                ("post", "/api/v1/admin/datasets", {"dataset_name": "denied", "version_label": "v1"}),
                ("patch", f"/api/v1/admin/datasets/{dataset.id}", {"dataset_name": "denied"}),
                ("get", f"/api/v1/admin/datasets/{dataset.id}/samples", None),
                ("post", f"/api/v1/admin/datasets/{dataset.id}/samples", {"text_content": "denied"}),
                ("patch", f"/api/v1/admin/datasets/samples/{sample.id}", {"text_content": "denied"}),
                ("delete", f"/api/v1/admin/datasets/samples/{sample.id}", None),
                ("post", f"/api/v1/admin/datasets/{dataset.id}/validate", None),
                ("post", f"/api/v1/admin/datasets/{dataset.id}/versions", {"version_label": "v2"}),
            ]
            for method, path, payload in denied_requests:
                response = (
                    getattr(client, method)(path, json=payload)
                    if payload is not None
                    else getattr(client, method)(path)
                )
                assert response.status_code == 403, (method, path, response.text)
    finally:
        _restore(previous)

    # Only the explicitly configured principal receives dataset.manage.
    previous = _override(db_session, admin, dataset_manager_ids={admin.id})
    try:
        with TestClient(app) as client:
            assert client.get("/api/v1/admin/datasets").status_code == 200
            assert client.get(f"/api/v1/admin/datasets/{dataset.id}").status_code == 200
            assert client.get(f"/api/v1/admin/datasets/{dataset.id}/samples").status_code == 200

            created = client.post(
                "/api/v1/admin/datasets",
                json={"dataset_name": "authorized-manager-dataset", "version_label": "v1"},
            )
            assert created.status_code == 201
            created_id = created.json()["data"]["id"]

            patched = client.patch(
                f"/api/v1/admin/datasets/{created_id}",
                json={"dataset_name": "authorized-manager-dataset-renamed"},
            )
            assert patched.status_code == 200

            sample_created = client.post(
                f"/api/v1/admin/datasets/{created_id}/samples",
                json={"text_content": "Explicit manager sample.", "split": "TRAIN"},
            )
            assert sample_created.status_code == 201
            sample_id = sample_created.json()["data"]["id"]
            sample_updated = client.patch(
                f"/api/v1/admin/datasets/samples/{sample_id}",
                json={"text_content": "Explicit manager sample updated."},
            )
            assert sample_updated.status_code == 200
            sample_deleted = client.delete(
                f"/api/v1/admin/datasets/samples/{sample_id}"
            )
            assert sample_deleted.status_code == 200

            validated_invalid = client.post(
                f"/api/v1/admin/datasets/{created_id}/validate"
            )
            assert validated_invalid.status_code == 200
            assert validated_invalid.json()["meta"]["dataset_status"] == "DRAFT"

            ready_dataset = _dataset(db_session, admin, name="authorized-freeze")
            _populate_valid_dataset(db_session, ready_dataset)
            validated_ready = client.post(
                f"/api/v1/admin/datasets/{ready_dataset.id}/validate"
            )
            assert validated_ready.status_code == 200
            assert validated_ready.json()["meta"]["dataset_status"] == "READY"
            frozen = client.post(
                f"/api/v1/admin/datasets/{ready_dataset.id}/versions",
                json={"version_label": "v2"},
            )
            assert frozen.status_code == 201
    finally:
        _restore(previous)

    # RECEIVER is also eligible, but only when explicitly allow-listed.
    previous = _override(db_session, receiver, dataset_manager_ids={receiver.id})
    try:
        with TestClient(app) as client:
            assert client.get("/api/v1/admin/datasets").status_code == 200
    finally:
        _restore(previous)

    with TestClient(app) as anonymous:
        assert anonymous.get("/api/v1/admin/datasets").status_code == 401


def test_dataset_api_rejects_blank_required_fields_invalid_status_and_duplicate_version(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    admin = _user(db_session)
    monkeypatch.setattr(datasets_api, "_audit", lambda *args, **kwargs: True)
    previous = _override(db_session, admin)
    try:
        with TestClient(app) as client:
            assert client.post(
                "/api/v1/admin/datasets",
                json={"dataset_name": "   ", "version_label": "v1"},
            ).status_code == 422
            created = client.post(
                "/api/v1/admin/datasets",
                json={"dataset_name": "dataset-contract", "version_label": "v1"},
            )
            assert created.status_code == 201
            dataset_id = created.json()["data"]["id"]
            assert client.post(
                "/api/v1/admin/datasets",
                json={"dataset_name": "dataset-contract", "version_label": "v1"},
            ).status_code == 409
            assert client.patch(
                f"/api/v1/admin/datasets/{dataset_id}", json={"dataset_name": "   "}
            ).status_code == 422
            assert client.get("/api/v1/admin/datasets?status=UNKNOWN").status_code == 422
            assert client.post(
                f"/api/v1/admin/datasets/{dataset_id}/samples",
                json={"text_content": " \t ", "source_type": "MANUAL"},
            ).status_code == 422
            assert client.post(
                f"/api/v1/admin/datasets/{dataset_id}/samples",
                json={"text_content": "valid text", "category_code": "   "},
            ).status_code == 422
            sample = client.post(
                f"/api/v1/admin/datasets/{dataset_id}/samples",
                json={"text_content": "sample to protect category label"},
            )
            assert sample.status_code == 201
            assert client.patch(
                f"/api/v1/admin/datasets/samples/{sample.json()['data']['id']}",
                json={"category_code": "   "},
            ).status_code == 422
            assert client.post(
                f"/api/v1/admin/datasets/{dataset_id}/samples",
                json={"text_content": "nonblank source text", "source_type": "  "},
            ).status_code == 422
            assert client.post(
                f"/api/v1/admin/datasets/{dataset_id}/versions",
                json={"version_label": "  "},
            ).status_code == 422
    finally:
        _restore(previous)


def test_sample_write_rolls_back_when_database_commit_fails(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    owner_id, dataset_id, category_ids = _committed_dataset()
    monkeypatch.setattr(datasets_api, "_audit", lambda *args, **kwargs: True)

    with SessionLocal() as request_session:
        admin = request_session.get(User, owner_id)
        category_code = _category_code(request_session, category_ids[0])

        def fail_commit():
            raise RuntimeError("synthetic commit failure")

        monkeypatch.setattr(request_session, "commit", fail_commit)
        previous = _override(request_session, admin)
        try:
            with TestClient(app, raise_server_exceptions=False) as client:
                response = client.post(
                    f"/api/v1/admin/datasets/{dataset_id}/samples",
                    json={
                        "text_content": "Transaction rollback sample.",
                        "category_code": category_code,
                        "split": "TRAIN",
                    },
                )
        finally:
            _restore(previous)

    assert response.status_code == 500
    with SessionLocal() as verify_session:
        dataset = verify_session.get(Dataset, dataset_id)
        assert dataset is not None
        assert verify_session.scalar(
            select(func.count()).select_from(DatasetSample).where(
                DatasetSample.dataset_id == dataset_id
            )
        ) == 0
        assert dataset.sample_count == 0
        assert dataset.dataset_status == "DRAFT"

    _cleanup_committed(dataset_id, owner_id)


def test_concurrent_duplicate_sample_insert_has_one_winner(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    owner_id, dataset_id, category_ids = _committed_dataset()
    monkeypatch.setattr(datasets_api, "_audit", lambda *args, **kwargs: True)
    barrier = Barrier(2)
    texts = [
        "  ĐƯỜNG   giao thông cùng fingerprint. ",
        "đường giao thông cùng fingerprint.",
    ]

    def insert(text_content: str) -> int:
        with SessionLocal() as session:
            staff = session.get(User, owner_id)
            barrier.wait(timeout=10)
            try:
                datasets_api.create_dataset_sample(
                    dataset_id,
                    datasets_api.SampleCreate(
                        text_content=text_content,
                        category_code=_category_code(session, category_ids[0]),
                        split="TRAIN",
                    ),
                    _request(),
                    session,
                    staff,
                )
                return 201
            except HTTPException as error:
                return error.status_code

    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(insert, text_content) for text_content in texts]
            outcomes = sorted([future.result(timeout=30) for future in futures])
        assert outcomes == [201, 409]
        with SessionLocal() as session:
            rows = session.scalars(
                select(DatasetSample).where(DatasetSample.dataset_id == dataset_id)
            ).all()
            assert len(rows) == 1
            assert rows[0].text_fingerprint == datasets_api._fingerprint(texts[0].strip())
            dataset = session.get(Dataset, dataset_id)
            assert dataset.sample_count == 1
            assert dataset.dataset_status == "DRAFT"
    finally:
        _cleanup_committed(dataset_id, owner_id)


def test_concurrent_sample_insert_and_freeze_cannot_mix_versions(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    owner_id, dataset_id, category_ids = _committed_dataset(make_valid=True, status="READY")
    monkeypatch.setattr(datasets_api, "_audit", lambda *args, **kwargs: True)
    barrier = Barrier(2)

    def insert() -> tuple[str, int]:
        with SessionLocal() as session:
            staff = session.get(User, owner_id)
            category_code = _category_code(session, category_ids[0])
            barrier.wait(timeout=10)
            try:
                datasets_api.create_dataset_sample(
                    dataset_id,
                    datasets_api.SampleCreate(
                        text_content="Race insertion with dataset freeze.",
                        category_code=category_code,
                        split="TRAIN",
                    ),
                    _request(),
                    session,
                    staff,
                )
                return "insert", 201
            except HTTPException as error:
                return "insert", error.status_code

    def freeze() -> tuple[str, int]:
        with SessionLocal() as session:
            staff = session.get(User, owner_id)
            barrier.wait(timeout=10)
            try:
                datasets_api.create_dataset_version(
                    dataset_id,
                    datasets_api.NewDatasetVersion(version_label="v2"),
                    _request(),
                    session,
                    staff,
                )
                return "freeze", 201
            except HTTPException as error:
                return "freeze", error.status_code

    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(insert), pool.submit(freeze)]
            results = [future.result(timeout=40) for future in futures]
        outcome = dict(results)

        with SessionLocal() as session:
            parent = session.get(Dataset, dataset_id)
            samples = session.scalars(
                select(DatasetSample).where(DatasetSample.dataset_id == dataset_id)
            ).all()
            children = session.scalars(
                select(Dataset).where(Dataset.parent_dataset_id == dataset_id)
            ).all()
            if outcome["freeze"] == 201:
                assert outcome["insert"] == 409
                assert parent.dataset_status == "FROZEN"
                assert len(children) == 1
                assert len(samples) == 33
                child_samples = session.scalar(
                    select(func.count()).select_from(DatasetSample).where(
                        DatasetSample.dataset_id == children[0].id
                    )
                )
                assert child_samples == 33
            else:
                assert outcome == {"insert": 201, "freeze": 409}
                assert parent.dataset_status == "DRAFT"
                assert len(samples) == 34
                assert children == []
    finally:
        # Migration 0001 installs DB triggers making FROZEN datasets and their
        # samples immutable. Remove only the DRAFT child; keep a frozen parent
        # as an isolated synthetic CI row until the ephemeral DB volume is dropped.
        with SessionLocal.begin() as session:
            child_ids = session.scalars(
                select(Dataset.id).where(Dataset.parent_dataset_id == dataset_id)
            ).all()
            if child_ids:
                session.execute(
                    delete(DatasetSample).where(DatasetSample.dataset_id.in_(child_ids))
                )
                session.execute(delete(Dataset).where(Dataset.id.in_(child_ids)))
            parent = session.get(Dataset, dataset_id)
            if parent is not None and parent.dataset_status != "FROZEN":
                session.execute(
                    delete(DatasetSample).where(DatasetSample.dataset_id == dataset_id)
                )
                session.delete(parent)
                session.flush()
                session.delete(session.get(User, owner_id))


def test_concurrent_validation_and_sample_write_use_serialized_snapshot(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    owner_id, dataset_id, category_ids = _committed_dataset(make_valid=True)
    monkeypatch.setattr(datasets_api, "_audit", lambda *args, **kwargs: True)
    barrier = Barrier(2)

    def validate() -> dict[str, object]:
        with SessionLocal() as session:
            staff = session.get(User, owner_id)
            barrier.wait(timeout=10)
            return datasets_api.validate_dataset(
                dataset_id,
                _request(),
                session,
                staff,
            )

    def insert() -> int:
        with SessionLocal() as session:
            staff = session.get(User, owner_id)
            barrier.wait(timeout=10)
            try:
                datasets_api.create_dataset_sample(
                    dataset_id,
                    datasets_api.SampleCreate(
                        text_content="Concurrent sample changes validated snapshot.",
                        category_code=_category_code(session, category_ids[0]),
                        split="TRAIN",
                    ),
                    _request(),
                    session,
                    staff,
                )
                return 201
            except HTTPException as error:
                return error.status_code

    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            validation_future = pool.submit(validate)
            insert_future = pool.submit(insert)
            validation = validation_future.result(timeout=40)
            insert_result = insert_future.result(timeout=40)
        assert insert_result == 201
        result = validation["data"]
        assert result["valid"] is True
        assert result["sample_count"] in {33, 34}
        assert len(result["snapshot_fingerprint"]) == 64

        with SessionLocal() as session:
            dataset = session.get(Dataset, dataset_id)
            persisted_count = session.scalar(
                select(func.count()).select_from(DatasetSample).where(
                    DatasetSample.dataset_id == dataset_id
                )
            )
            assert persisted_count == 34
            if result["sample_count"] == 33:
                assert dataset.dataset_status == "DRAFT"
            else:
                assert dataset.dataset_status == "READY"
    finally:
        _cleanup_committed(dataset_id, owner_id)
