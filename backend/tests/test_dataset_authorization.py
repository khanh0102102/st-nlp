from __future__ import annotations

from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

import app.core.permissions as permission_policy
import app.api.dependencies as api_dependencies
from app.api.dependencies import get_db
from app.core.sessions import (
    CSRF_COOKIE_NAME,
    SESSION_COOKIE_NAME,
    create_csrf_token,
    create_session_token,
)
from app.core.config import Settings
from app.db.models import Dataset, DatasetSample, IncidentCategory, User
from app.db.seed import CATEGORIES
from app.infrastructure.database import engine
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


def _user(session: Session, role: str, *, account_status: str = "ACTIVE") -> User:
    user = User(
        email=f"dataset-auth-{role.lower()}-{uuid4().hex}@example.test",
        display_name=f"{role} Dataset Authorization Test",
        role_codes=[role],
        account_status=account_status,
    )
    session.add(user)
    session.flush()
    return user


def _dataset(session: Session, owner: User, *, populate: bool = False) -> tuple[Dataset, DatasetSample]:
    dataset = Dataset(
        dataset_name=f"Dataset authorization {uuid4().hex}",
        version_label="v1",
        dataset_status="DRAFT",
        label_schema_version="stnlp-11-categories-v1",
        sample_count=0,
        class_distribution_json={},
        created_by=owner.id,
    )
    session.add(dataset)
    session.flush()

    categories = session.scalars(
        select(IncidentCategory)
        .where(IncidentCategory.is_active.is_(True))
        .order_by(IncidentCategory.sort_order)
    ).all()
    assert [item.category_code for item in categories] == [item[0] for item in CATEGORIES]

    if populate:
        for index, category in enumerate(categories):
            text = f"Unique TRAIN authorization sample {index} {category.category_code} {uuid4().hex}"
            session.add(DatasetSample(
                dataset_id=dataset.id,
                text_content=text,
                category_id=category.id,
                labeling_status="LABELED",
                split="TRAIN",
                source_type="SYNTHETIC_CI",
                text_fingerprint=text_fingerprint(text),
            ))
        for split in ("VALIDATION", "TEST"):
            text = f"Unique {split} authorization sample {uuid4().hex}"
            session.add(DatasetSample(
                dataset_id=dataset.id,
                text_content=text,
                category_id=categories[0].id,
                labeling_status="LABELED",
                split=split,
                source_type="SYNTHETIC_CI",
                text_fingerprint=text_fingerprint(text),
            ))
        session.flush()

    sample_text = f"Authorization target sample {uuid4().hex}"
    sample = DatasetSample(
        dataset_id=dataset.id,
        text_content=sample_text,
        category_id=None,
        labeling_status="UNLABELED",
        split=None,
        source_type="SYNTHETIC_CI",
        text_fingerprint=text_fingerprint(sample_text),
    )
    session.add(sample)
    session.flush()
    return dataset, sample


def _override(session: Session, allowlist: set[UUID]) -> tuple[dict, object]:
    previous_overrides = app.dependency_overrides.copy()
    previous_settings = permission_policy.get_settings
    permission_policy.get_settings = lambda: SimpleNamespace(dataset_manager_user_ids=frozenset(allowlist))
    def override_db():
        yield session
    app.dependency_overrides[get_db] = override_db
    return previous_overrides, previous_settings


def _restore(state: tuple[dict, object]) -> None:
    previous_overrides, previous_settings = state
    app.dependency_overrides.clear()
    app.dependency_overrides.update(previous_overrides)
    permission_policy.get_settings = previous_settings


def _requests(dataset_id: UUID, sample_id: UUID) -> list[tuple[str, str, dict | None]]:
    base = "/api/v1/admin/datasets"
    return [
        ("GET", base, None),
        ("POST", base, {"dataset_name": f"Denied create {uuid4().hex}", "version_label": "v1"}),
        ("GET", f"{base}/{dataset_id}", None),
        ("PATCH", f"{base}/{dataset_id}", {"dataset_name": f"Denied update {uuid4().hex}"}),
        ("GET", f"{base}/{dataset_id}/samples", None),
        ("POST", f"{base}/{dataset_id}/samples", {"text_content": f"Denied sample {uuid4().hex}", "labeling_status": "UNLABELED"}),
        ("PATCH", f"{base}/samples/{sample_id}", {"text_content": f"Denied patch {uuid4().hex}"}),
        ("DELETE", f"{base}/samples/{sample_id}", None),
        ("POST", f"{base}/{dataset_id}/validate", {}),
        ("POST", f"{base}/{dataset_id}/versions", {"version_label": "v2"}),
    ]


@pytest.mark.parametrize(
    ("role", "account_status", "is_allowlisted"),
    [
        ("CITIZEN", "ACTIVE", True),
        ("RECEIVER", "ACTIVE", False),
        ("ADMIN", "ACTIVE", False),
        ("RECEIVER", "DISABLED", True),
        ("ADMIN", "DISABLED", True),
    ],
)
def test_dataset_permission_denies_entire_route_matrix(
    db_session: Session,
    role: str,
    account_status: str,
    is_allowlisted: bool,
) -> None:
    actor = _user(db_session, role, account_status=account_status)
    dataset, sample = _dataset(db_session, actor)
    allowlist = {actor.id} if is_allowlisted else set()
    previous = _override(db_session, allowlist)
    try:
        with TestClient(app) as client:
            client.cookies.set(SESSION_COOKIE_NAME, create_session_token(actor.id, actor.session_version))
            for method, path, payload in _requests(dataset.id, sample.id):
                response = client.request(method, path, json=payload)
                assert response.status_code == 403, (
                    role, account_status, is_allowlisted, method, path, response.text
                )
    finally:
        _restore(previous)


@pytest.mark.parametrize("role", ["RECEIVER", "ADMIN"])
def test_allowlisted_active_staff_can_use_all_dataset_routes(
    db_session: Session,
    role: str,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    actor = _user(db_session, role)
    monkeypatch.setattr(
        api_dependencies,
        "get_settings",
        lambda: SimpleNamespace(cors_origins=["http://localhost:8080"]),
    )
    dataset, _ = _dataset(db_session, actor, populate=True)
    previous = _override(db_session, {actor.id})
    base = "/api/v1/admin/datasets"
    try:
        with TestClient(app) as client:
            session_token = create_session_token(actor.id, actor.session_version)
            csrf_token = create_csrf_token(actor.id, actor.session_version)
            client.cookies.set(SESSION_COOKIE_NAME, session_token)
            client.cookies.set(CSRF_COOKIE_NAME, csrf_token)
            client.headers.update({
                "Origin": "http://localhost:8080",
                "X-CSRF-Token": csrf_token,
            })
            assert client.get(base).status_code == 200

            created = client.post(base, json={
                "dataset_name": f"Authorized dataset {uuid4().hex}",
                "version_label": "v1",
            })
            assert created.status_code == 201, created.text
            created_id = UUID(created.json()["data"]["id"])

            assert client.get(f"{base}/{created_id}").status_code == 200
            patched = client.patch(
                f"{base}/{created_id}",
                json={"dataset_name": f"Authorized dataset renamed {uuid4().hex}"},
            )
            assert patched.status_code == 200, patched.text
            assert client.get(f"{base}/{created_id}/samples").status_code == 200

            added = client.post(
                f"{base}/{created_id}/samples",
                json={
                    "text_content": f"Authorized unlabeled sample {uuid4().hex}",
                    "labeling_status": "UNLABELED",
                    "split": None,
                },
            )
            assert added.status_code == 201, added.text
            sample_id = added.json()["data"]["id"]
            updated = client.patch(
                f"{base}/samples/{sample_id}",
                json={"text_content": f"Authorized updated sample {uuid4().hex}"},
            )
            assert updated.status_code == 200, updated.text
            deleted = client.delete(f"{base}/samples/{sample_id}")
            assert deleted.status_code == 200, deleted.text

            validation = client.post(f"{base}/{dataset.id}/validate")
            assert validation.status_code == 200, validation.text
            assert validation.json()["data"]["valid"] is True
            frozen = client.post(
                f"{base}/{dataset.id}/versions",
                json={"version_label": "v2"},
            )
            assert frozen.status_code == 201, frozen.text
            assert frozen.json()["data"]["frozen_parent"]["dataset_status"] == "FROZEN"
    finally:
        _restore(previous)


def test_anonymous_dataset_read_and_write_return_401(db_session: Session) -> None:
    actor = _user(db_session, "ADMIN")
    _dataset(db_session, actor)
    previous = _override(db_session, set())
    try:
        with TestClient(app) as client:
            read = client.get("/api/v1/admin/datasets")
            write = client.post(
                "/api/v1/admin/datasets",
                json={"dataset_name": "Anonymous attempt", "version_label": "v1"},
            )
    finally:
        _restore(previous)
    assert read.status_code == 401
    assert write.status_code == 401


def test_dataset_manager_allowlist_configuration_validates_uuid_and_duplicates(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    first, second = uuid4(), uuid4()
    parsed = Settings(dataset_manager_user_ids_csv=f" {first} , {second} ")
    assert parsed.dataset_manager_user_ids == frozenset({first, second})
    assert Settings().dataset_manager_user_ids == frozenset()

    with pytest.raises(ValidationError):
        Settings(dataset_manager_user_ids_csv="not-a-uuid")
    with pytest.raises(ValidationError):
        Settings(dataset_manager_user_ids_csv=f"{first},{first}")

    monkeypatch.setenv("DATASET_MANAGER_USER_IDS_CSV", str(first))
    from_env = Settings()
    assert from_env.dataset_manager_user_ids == frozenset({first})
