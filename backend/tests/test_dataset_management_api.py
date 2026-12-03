from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

import app.core.permissions as permission_policy
from app.api.dependencies import get_current_user, get_db
from app.db.models import Dataset, DatasetSample, IncidentCategory, User
from app.db.seed import CATEGORIES
from app.infrastructure.database import SessionLocal, engine
from app.main import app
from app.ml.preprocessing import text_fingerprint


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
        email=f"dataset-{role.lower()}-{uuid4().hex}@example.test",
        display_name=f"{role.title()} dataset test",
        role_codes=[role],
        account_status="ACTIVE",
    )
    session.add(user)
    session.flush()
    return user


def _dataset(
    session: Session,
    owner: User,
    *,
    name: str | None = None,
    version: str = "v1",
) -> Dataset:
    dataset = Dataset(
        dataset_name=name or f"Dataset {uuid4().hex}",
        version_label=version,
        dataset_status="DRAFT",
        label_schema_version="stnlp-11-categories-v1",
        sample_count=0,
        class_distribution_json={},
        created_by=owner.id,
    )
    session.add(dataset)
    session.flush()
    return dataset


def _categories(session: Session) -> list[IncidentCategory]:
    categories = session.scalars(
        select(IncidentCategory)
        .where(IncidentCategory.is_active.is_(True))
        .order_by(IncidentCategory.sort_order)
    ).all()
    assert [item.category_code for item in categories] == [
        item[0] for item in CATEGORIES
    ]
    return categories


def _sample(
    session: Session,
    dataset: Dataset,
    text: str,
    *,
    category: IncidentCategory | None,
    split: str | None,
    labeling_status: str | None = None,
) -> DatasetSample:
    row = DatasetSample(
        dataset_id=dataset.id,
        text_content=text,
        category_id=category.id if category else None,
        labeling_status=labeling_status or ("LABELED" if category else "UNLABELED"),
        split=split,
        source_type="MANUAL",
        text_fingerprint=text_fingerprint(text),
    )
    session.add(row)
    session.flush()
    return row


def _populate_valid_dataset(
    session: Session,
    dataset: Dataset,
    *,
    include_validation: bool = True,
    include_test: bool = True,
    missing_train_category: str | None = None,
) -> list[DatasetSample]:
    categories = _categories(session)
    samples: list[DatasetSample] = []
    for index, category in enumerate(categories):
        if category.category_code == missing_train_category:
            continue
        samples.append(
            _sample(
                session,
                dataset,
                f"Training sample {index} for {category.category_code}",
                category=category,
                split="TRAIN",
            )
        )
    if include_validation:
        samples.append(
            _sample(
                session,
                dataset,
                "Unique validation sample",
                category=categories[0],
                split="VALIDATION",
            )
        )
    if include_test:
        samples.append(
            _sample(
                session,
                dataset,
                "Unique held-out test sample",
                category=categories[0],
                split="TEST",
            )
        )
    return samples


def _override(session: Session, principal: User | None = None, *, dataset_manager_ids: set[UUID] | None = None) -> tuple[dict, object]:
    previous = app.dependency_overrides.copy()
    previous_settings = permission_policy.get_settings
    if dataset_manager_ids is None:
        dataset_manager_ids = {principal.id} if principal is not None and principal.account_status == "ACTIVE" and set(principal.role_codes or []).intersection({"RECEIVER", "ADMIN"}) else set()
    permission_policy.get_settings = lambda: SimpleNamespace(dataset_manager_user_ids=frozenset(dataset_manager_ids))
    def override_db():
        yield session
    app.dependency_overrides[get_db] = override_db
    if principal is not None:
        app.dependency_overrides[get_current_user] = lambda: principal
    return previous, previous_settings


def _restore(previous: tuple[dict, object]) -> None:
    overrides, previous_settings = previous
    app.dependency_overrides.clear()
    app.dependency_overrides.update(overrides)
    permission_policy.get_settings = previous_settings


def _validate(client: TestClient, dataset_id) -> dict:
    response = client.post(f"/api/v1/admin/datasets/{dataset_id}/validate")
    assert response.status_code == 200, response.text
    return response.json()


def test_dataset_create_get_patch_and_filtered_list_contract(
    db_session: Session,
) -> None:
    admin = _user(db_session)
    previous = _override(db_session, admin)
    payload = {
        "dataset_name": f"API CRUD {uuid4().hex}",
        "version_label": "v1",
    }
    try:
        with TestClient(app) as client:
            blank = client.post(
                "/api/v1/admin/datasets",
                json={"dataset_name": "   ", "version_label": "v1"},
            )
            created = client.post("/api/v1/admin/datasets", json=payload)
            duplicate = client.post("/api/v1/admin/datasets", json=payload)
            dataset_id = created.json()["data"]["id"]
            detail = client.get(f"/api/v1/admin/datasets/{dataset_id}")
            patched = client.patch(
                f"/api/v1/admin/datasets/{dataset_id}",
                json={"dataset_name": payload["dataset_name"] + " revised"},
            )
            listed = client.get(
                "/api/v1/admin/datasets?status=draft&page=1&page_size=5"
            )
            invalid_filter = client.get(
                "/api/v1/admin/datasets?status=UNKNOWN"
            )
    finally:
        _restore(previous)

    assert blank.status_code == 422
    assert created.status_code == 201, created.text
    assert created.json()["data"]["dataset_status"] == "DRAFT"
    assert duplicate.status_code == 409
    assert detail.status_code == 200
    assert detail.json()["data"]["id"] == dataset_id
    assert patched.status_code == 200
    assert patched.json()["data"]["dataset_name"].endswith(" revised")
    assert listed.status_code == 200
    assert any(row["id"] == dataset_id for row in listed.json()["data"])
    assert invalid_filter.status_code == 422
    created_row = db_session.get(Dataset, UUID(dataset_id))
    assert created_row is not None and created_row.created_by == admin.id
    assert db_session.get(User, admin.id) is not None


def test_sample_list_filters_and_paginates_in_postgresql(
    db_session: Session,
) -> None:
    admin = _user(db_session)
    dataset = _dataset(db_session, admin)
    _populate_valid_dataset(db_session, dataset)
    previous = _override(db_session, admin)
    try:
        with TestClient(app) as client:
            response = client.get(
                f"/api/v1/admin/datasets/{dataset.id}/samples"
                "?split=train&page=1&page_size=2"
            )
    finally:
        _restore(previous)

    assert response.status_code == 200
    body = response.json()
    assert body["meta"] == {"page": 1, "page_size": 2, "total": 11}
    assert len(body["data"]) == 2
    assert all(row["split"] == "TRAIN" for row in body["data"])
    assert all(row["category"]["category_code"] for row in body["data"])


def test_sample_list_supports_server_side_category_and_text_search(
    db_session: Session,
) -> None:
    admin = _user(db_session)
    dataset = _dataset(db_session, admin)
    categories = _categories(db_session)
    _populate_valid_dataset(db_session, dataset)
    previous = _override(db_session, admin)
    endpoint = f"/api/v1/admin/datasets/{dataset.id}/samples"

    try:
        with TestClient(app) as client:
            combined = client.get(
                endpoint,
                params={
                    "category_code": categories[0].category_code,
                    "q": "Training sample 0",
                    "split": "TRAIN",
                    "page": 1,
                    "page_size": 1,
                },
            )
            literal_wildcard = client.get(endpoint, params={"q": "%"})
            invalid_category = client.get(
                endpoint, params={"category_code": "NOT_A_CATEGORY"}
            )
            overlong_search = client.get(endpoint, params={"q": "x" * 101})
    finally:
        _restore(previous)

    assert combined.status_code == 200, combined.text
    body = combined.json()
    assert body["meta"] == {"page": 1, "page_size": 1, "total": 1}
    assert len(body["data"]) == 1
    assert body["data"][0]["category"]["category_code"] == categories[0].category_code
    assert "Training sample 0" in body["data"][0]["text_content"]
    assert literal_wildcard.status_code == 200
    assert literal_wildcard.json()["meta"]["total"] == 0
    assert literal_wildcard.json()["data"] == []
    assert invalid_category.status_code == 422
    assert overlong_search.status_code == 422


def test_valid_dataset_validation_is_deterministic_and_version_bound(
    db_session: Session,
) -> None:
    admin = _user(db_session)
    dataset = _dataset(db_session, admin)
    _populate_valid_dataset(db_session, dataset)
    previous = _override(db_session, admin)

    try:
        with TestClient(app) as client:
            first = _validate(client, dataset.id)["data"]
            second = _validate(client, dataset.id)["data"]
    finally:
        _restore(previous)

    assert first["valid"] is True
    assert first["dataset_id"] == str(dataset.id)
    assert first["version_label"] == "v1"
    assert len(first["dataset_fingerprint"]) == 64
    assert first["dataset_fingerprint"] == second["dataset_fingerprint"]
    assert first["issues"] == []
    assert first["split_counts"] == {"TEST": 1, "TRAIN": 11, "VALIDATION": 1}
    assert first["class_distribution"] == {
        category[0]: (3 if category[3] == 1 else 1)
        for category in CATEGORIES
    }
    db_session.refresh(dataset)
    assert dataset.dataset_status == "READY"
    assert dataset.sample_count == 13


def test_empty_dataset_is_rejected(db_session: Session) -> None:
    admin = _user(db_session)
    dataset = _dataset(db_session, admin)
    previous = _override(db_session, admin)
    try:
        with TestClient(app) as client:
            result = _validate(client, dataset.id)["data"]
    finally:
        _restore(previous)

    assert result["valid"] is False
    assert "Dataset has no samples." in result["issues"]
    assert "Split TRAIN has no labeled samples." in result["issues"]
    assert "TRAIN split is missing categories:" in " ".join(result["issues"])


def test_validation_requires_exact_official_active_category_catalog(
    db_session: Session,
) -> None:
    admin = _user(db_session)
    dataset = _dataset(db_session, admin)
    _populate_valid_dataset(db_session, dataset)
    category = db_session.scalar(
        select(IncidentCategory).where(
            IncidentCategory.category_code == "OTHER"
        )
    )
    assert category is not None
    # Keep the active catalog count at 11 while substituting a non-canonical
    # code; count-only validation would incorrectly accept this catalog.
    category.category_code = "UNEXPECTED_CATEGORY"
    db_session.flush()
    previous = _override(db_session, admin)
    try:
        with TestClient(app) as client:
            result = _validate(client, dataset.id)["data"]
    finally:
        _restore(previous)

    assert result["valid"] is False
    assert any(
        "exactly match the 11 official category codes" in issue
        and "OTHER" in issue
        for issue in result["issues"]
    )


def test_validation_rejects_train_missing_one_official_category(
    db_session: Session,
) -> None:
    admin = _user(db_session)
    dataset = _dataset(db_session, admin)
    _populate_valid_dataset(
        db_session,
        dataset,
        missing_train_category="TRAFFIC_LIGHTS",
    )
    previous = _override(db_session, admin)
    try:
        with TestClient(app) as client:
            result = _validate(client, dataset.id)["data"]
    finally:
        _restore(previous)

    assert result["valid"] is False
    assert any(
        "TRAIN split is missing categories: TRAFFIC_LIGHTS" == issue
        for issue in result["issues"]
    )


def test_validation_requires_all_three_nonempty_labeled_splits(
    db_session: Session,
) -> None:
    admin = _user(db_session)
    dataset = _dataset(db_session, admin)
    _populate_valid_dataset(db_session, dataset, include_validation=False)
    previous = _override(db_session, admin)
    try:
        with TestClient(app) as client:
            result = _validate(client, dataset.id)["data"]
    finally:
        _restore(previous)

    assert result["valid"] is False
    assert "Split VALIDATION has no labeled samples." in result["issues"]


def test_validation_rejects_a_stale_persisted_sample_fingerprint(
    db_session: Session,
) -> None:
    admin = _user(db_session)
    dataset = _dataset(db_session, admin)
    samples = _populate_valid_dataset(db_session, dataset)
    samples[0].text_content = "content changed without updating its fingerprint"
    db_session.flush()
    previous = _override(db_session, admin)
    try:
        with TestClient(app) as client:
            result = _validate(client, dataset.id)["data"]
    finally:
        _restore(previous)

    assert result["valid"] is False
    assert any(
        f"Sample {samples[0].id} fingerprint does not match normalized text." == issue
        for issue in result["issues"]
    )


def test_validation_detects_duplicate_normalized_fingerprints_across_splits(
    db_session: Session,
) -> None:
    admin = _user(db_session)
    dataset = _dataset(db_session, admin)
    categories = _categories(db_session)
    _populate_valid_dataset(db_session, dataset)
    _sample(
        db_session,
        dataset,
        "  DUPLICATE   across split  ",
        category=categories[0],
        split="TRAIN",
    )
    _sample(
        db_session,
        dataset,
        "duplicate across split",
        category=categories[0],
        split="VALIDATION",
    )
    previous = _override(db_session, admin)
    try:
        with TestClient(app) as client:
            result = _validate(client, dataset.id)["data"]
    finally:
        _restore(previous)

    assert result["valid"] is False
    assert "Duplicate text appears in more than one data split." in result["issues"]


def test_sample_create_duplicate_and_derived_stats_are_atomic(
    db_session: Session,
) -> None:
    admin = _user(db_session)
    dataset = _dataset(db_session, admin)
    category = _categories(db_session)[0]
    previous = _override(db_session, admin)
    payload = {
        "text_content": "  Một sample   duy nhất  ",
        "category_code": category.category_code,
        "split": "TRAIN",
    }
    try:
        with TestClient(app) as client:
            first = client.post(
                f"/api/v1/admin/datasets/{dataset.id}/samples",
                json=payload,
            )
            second = client.post(
                f"/api/v1/admin/datasets/{dataset.id}/samples",
                json={**payload, "text_content": "một sample duy nhất"},
            )
    finally:
        _restore(previous)

    assert first.status_code == 201, first.text
    assert second.status_code == 409, second.text
    db_session.refresh(dataset)
    assert dataset.sample_count == 1
    assert dataset.class_distribution_json == {category.category_code: 1}
    sample = db_session.scalar(
        select(DatasetSample).where(DatasetSample.dataset_id == dataset.id)
    )
    assert sample is not None
    assert sample.text_fingerprint == text_fingerprint(sample.text_content)


def test_sample_patch_can_clear_category_and_delete_refreshes_statistics(
    db_session: Session,
) -> None:
    admin = _user(db_session)
    dataset = _dataset(db_session, admin)
    category = _categories(db_session)[0]
    sample = _sample(
        db_session,
        dataset,
        "Labeled sample for patch",
        category=category,
        split="TRAIN",
    )
    dataset.dataset_status = "READY"
    db_session.flush()
    previous = _override(db_session, admin)
    try:
        with TestClient(app) as client:
            patched = client.patch(
                f"/api/v1/admin/datasets/samples/{sample.id}",
                json={
                    "category_code": None,
                    "labeling_status": "UNLABELED",
                    "split": None,
                },
            )
            dataset_after_patch = client.get(
                f"/api/v1/admin/datasets/{dataset.id}"
            ).json()["data"]
            deleted = client.delete(
                f"/api/v1/admin/datasets/samples/{sample.id}"
            )
    finally:
        _restore(previous)

    assert patched.status_code == 200, patched.text
    assert patched.json()["data"]["category"] is None
    assert patched.json()["data"]["labeling_status"] == "UNLABELED"
    assert dataset_after_patch["dataset_status"] == "DRAFT"
    assert deleted.status_code == 200, deleted.text
    db_session.refresh(dataset)
    assert dataset.sample_count == 0
    assert dataset.class_distribution_json == {}


def test_freeze_creates_next_version_and_parent_is_read_only(
    db_session: Session,
) -> None:
    admin = _user(db_session)
    dataset = _dataset(db_session, admin)
    samples = _populate_valid_dataset(db_session, dataset)
    previous = _override(db_session, admin)
    try:
        with TestClient(app) as client:
            validated = _validate(client, dataset.id)["data"]
            assert validated["valid"] is True
            frozen = client.post(
                f"/api/v1/admin/datasets/{dataset.id}/versions",
                json={"version_label": "v2"},
            )
            assert frozen.status_code == 201, frozen.text
            body = frozen.json()["data"]
            parent_id = body["frozen_parent"]["id"]
            child_id = body["new_version"]["id"]
            child_validation = _validate(client, UUID(child_id))["data"]
            assert child_validation["valid"] is True
            assert child_validation["dataset_fingerprint"] != validated["dataset_fingerprint"]
            assert child_validation["dataset_id"] == child_id

            create_sample = client.post(
                f"/api/v1/admin/datasets/{parent_id}/samples",
                json={
                    "text_content": "Cannot append to frozen parent",
                    "category_code": CATEGORIES[0][0],
                    "split": "TRAIN",
                },
            )
            patch_sample = client.patch(
                f"/api/v1/admin/datasets/samples/{samples[0].id}",
                json={"text_content": "Cannot edit frozen parent sample"},
            )
            delete_sample = client.delete(
                f"/api/v1/admin/datasets/samples/{samples[0].id}"
            )
            patch_dataset = client.patch(
                f"/api/v1/admin/datasets/{parent_id}",
                json={"dataset_name": "Mutated frozen dataset"},
            )
    finally:
        _restore(previous)

    assert body["frozen_parent"]["dataset_status"] == "FROZEN"
    assert body["new_version"]["dataset_status"] == "DRAFT"
    assert body["new_version"]["sample_count"] == len(samples)
    assert create_sample.status_code == 409
    assert patch_sample.status_code == 409
    assert delete_sample.status_code == 409
    assert patch_dataset.status_code == 409
    cloned_count = db_session.scalar(
        select(func.count()).select_from(DatasetSample).where(
            DatasetSample.dataset_id == child_id
        )
    )
    assert cloned_count == len(samples)
    db_session.refresh(dataset)
    assert dataset.dataset_status == "FROZEN"


def test_freeze_revalidates_snapshot_and_invalidates_stale_ready(
    db_session: Session,
) -> None:
    admin = _user(db_session)
    dataset = _dataset(db_session, admin)
    samples = _populate_valid_dataset(db_session, dataset)
    previous = _override(db_session, admin)
    try:
        with TestClient(app) as client:
            validated = _validate(client, dataset.id)["data"]
            assert validated["valid"] is True

            # Simulate a legacy/direct database writer that changed content
            # without participating in the API's READY invalidation protocol.
            samples[0].text_content = "out-of-band edit after validation"
            db_session.flush()

            response = client.post(
                f"/api/v1/admin/datasets/{dataset.id}/versions",
                json={"version_label": "v2"},
            )
    finally:
        _restore(previous)

    assert response.status_code == 409
    assert "Dataset validation failed." in response.json()["detail"]["message"]
    db_session.refresh(dataset)
    assert dataset.dataset_status == "DRAFT"
    children = db_session.scalar(
        select(func.count()).select_from(Dataset).where(
            Dataset.parent_dataset_id == dataset.id
        )
    )
    assert children == 0


def test_failed_version_commit_rolls_back_parent_freeze_and_child_insert(
    db_session: Session,
) -> None:
    admin = _user(db_session)
    dataset_name = f"Collision {uuid4().hex}"
    parent = _dataset(db_session, admin, name=dataset_name, version="v1")
    _populate_valid_dataset(db_session, parent)
    _dataset(db_session, admin, name=dataset_name, version="v2")
    previous = _override(db_session, admin)

    try:
        with TestClient(app) as client:
            result = _validate(client, parent.id)["data"]
            assert result["valid"] is True
            response = client.post(
                f"/api/v1/admin/datasets/{parent.id}/versions",
                json={"version_label": "v2"},
            )
    finally:
        _restore(previous)

    assert response.status_code == 409, response.text
    db_session.refresh(parent)
    assert parent.dataset_status == "READY"
    children = db_session.scalar(
        select(func.count()).select_from(Dataset).where(
            Dataset.parent_dataset_id == parent.id
        )
    )
    assert children == 0


@pytest.mark.parametrize("role", ["CITIZEN", "RECEIVER"])
def test_every_dataset_operation_is_denied_to_non_admin_roles(
    db_session: Session,
    role: str,
) -> None:
    actor = _user(db_session, role)
    admin = _user(db_session, "ADMIN")
    dataset = _dataset(db_session, admin)
    sample = _sample(
        db_session,
        dataset,
        "Authorization sample",
        category=_categories(db_session)[0],
        split=None,
    )
    previous = _override(db_session, actor, dataset_manager_ids=set())
    base = "/api/v1/admin/datasets"
    actions = [
        ("GET", base, None),
        ("POST", base, {
            "dataset_name": "Denied create",
            "version_label": "v1",
        }),
        ("GET", f"{base}/{dataset.id}", None),
        ("PATCH", f"{base}/{dataset.id}", {"dataset_name": "Denied update"}),
        ("GET", f"{base}/{dataset.id}/samples", None),
        ("POST", f"{base}/{dataset.id}/samples", {
            "text_content": "Denied sample",
            "category_code": CATEGORIES[0][0],
        }),
        ("PATCH", f"{base}/samples/{sample.id}", {"text_content": "Denied patch"}),
        ("DELETE", f"{base}/samples/{sample.id}", None),
        ("POST", f"{base}/{dataset.id}/validate", None),
        ("POST", f"{base}/{dataset.id}/versions", {"version_label": "v2"}),
    ]
    try:
        with TestClient(app) as client:
            for method, path, body in actions:
                response = client.request(method, path, json=body)
                assert response.status_code == 403, (method, path, response.text)
    finally:
        _restore(previous)


def test_dataset_api_requires_authentication_for_read_and_write(
    db_session: Session,
) -> None:
    admin = _user(db_session)
    dataset = _dataset(db_session, admin)
    previous = _override(db_session)
    try:
        with TestClient(app) as client:
            read = client.get("/api/v1/admin/datasets")
            create = client.post(
                "/api/v1/admin/datasets",
                json={"dataset_name": "Anonymous", "version_label": "v1"},
            )
            validate = client.post(
                f"/api/v1/admin/datasets/{dataset.id}/validate"
            )
    finally:
        _restore(previous)

    assert read.status_code == 401
    assert create.status_code == 401
    assert validate.status_code == 401


def _committed_valid_dataset() -> tuple[User, Dataset, list[UUID]]:
    session = SessionLocal()
    try:
        admin = _user(session)
        dataset = _dataset(session, admin)
        samples = _populate_valid_dataset(session, dataset)
        session.commit()
        session.refresh(dataset)
        sample_ids = [row.id for row in samples]
        return admin, dataset, sample_ids
    finally:
        session.close()


def _cleanup_committed_dataset(admin_id, dataset_id) -> None:
    session = SessionLocal()
    try:
        session.execute(delete(DatasetSample).where(DatasetSample.dataset_id == dataset_id))
        session.execute(delete(Dataset).where(Dataset.id == dataset_id))
        session.execute(delete(User).where(User.id == admin_id))
        session.commit()
    finally:
        session.close()


def _concurrent_dependencies(admin: User, barrier: Barrier):
    previous = app.dependency_overrides.copy()
    previous_settings = permission_policy.get_settings
    permission_policy.get_settings = lambda: SimpleNamespace(dataset_manager_user_ids=frozenset({admin.id}))
    def override_db():
        session = SessionLocal()
        try:
            barrier.wait(timeout=20)
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = lambda: admin
    return previous, previous_settings


def test_concurrent_duplicate_sample_insert_is_serialized_by_dataset_lock() -> None:
    admin, dataset, _ = _committed_valid_dataset()
    dataset_id = dataset.id
    admin_id = admin.id
    barrier = Barrier(2)
    previous = _concurrent_dependencies(admin, barrier)
    payload = {
        "text_content": "Concurrent duplicate request sample",
        "category_code": CATEGORIES[0][0],
        "split": "TRAIN",
    }

    def insert_sample() -> int:
        with TestClient(app) as client:
            return client.post(
                f"/api/v1/admin/datasets/{dataset_id}/samples",
                json=payload,
            ).status_code

    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            statuses = list(pool.map(lambda _: insert_sample(), range(2)))
    finally:
        _restore(previous)
    try:
        assert sorted(statuses) == [201, 409]
        session = SessionLocal()
        try:
            count = session.scalar(
                select(func.count()).select_from(DatasetSample).where(
                    DatasetSample.dataset_id == dataset_id,
                    DatasetSample.text_fingerprint == text_fingerprint(payload["text_content"]),
                )
            )
            refreshed = session.get(Dataset, dataset_id)
            assert count == 1
            assert refreshed is not None
            assert refreshed.sample_count == 14
        finally:
            session.close()
    finally:
        _cleanup_committed_dataset(admin_id, dataset_id)


def test_validation_and_sample_edit_cannot_leave_a_stale_ready_dataset() -> None:
    admin, dataset, sample_ids = _committed_valid_dataset()
    dataset_id = dataset.id
    admin_id = admin.id
    sample_id = sample_ids[0]
    barrier = Barrier(2)
    previous = _concurrent_dependencies(admin, barrier)

    def validate() -> int:
        with TestClient(app) as client:
            return client.post(
                f"/api/v1/admin/datasets/{dataset_id}/validate"
            ).status_code

    def edit() -> int:
        with TestClient(app) as client:
            return client.patch(
                f"/api/v1/admin/datasets/samples/{sample_id}",
                json={
                    "category_code": None,
                    "labeling_status": "UNLABELED",
                    "split": None,
                },
            ).status_code

    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda fn: fn(), [validate, edit]))
    finally:
        _restore(previous)
    try:
        assert results == [200, 200]
        session = SessionLocal()
        try:
            refreshed = session.get(Dataset, dataset_id)
            assert refreshed is not None
            assert refreshed.dataset_status == "DRAFT"
            assert refreshed.sample_count == 13
        finally:
            session.close()
    finally:
        _cleanup_committed_dataset(admin_id, dataset_id)



def test_sample_list_supports_server_side_category_and_text_search(
    db_session: Session,
) -> None:
    admin = _user(db_session)
    dataset = _dataset(db_session, admin)
    categories = _categories(db_session)
    _populate_valid_dataset(db_session, dataset)
    previous = _override(db_session, admin)
    category_code = categories[0].category_code
    try:
        with TestClient(app) as client:
            filtered = client.get(
                f"/api/v1/admin/datasets/{dataset.id}/samples"
                f"?category_code={category_code}&q=Training%20sample%200&page=1&page_size=10"
            )
            invalid_category = client.get(
                f"/api/v1/admin/datasets/{dataset.id}/samples?category_code=UNKNOWN_CATEGORY"
            )
    finally:
        _restore(previous)

    assert filtered.status_code == 200, filtered.text
    body = filtered.json()
    assert body["meta"]["total"] == 1
    assert len(body["data"]) == 1
    assert body["data"][0]["category"]["category_code"] == category_code
    assert "Training sample 0" in body["data"][0]["text_content"]
    assert invalid_category.status_code == 422
