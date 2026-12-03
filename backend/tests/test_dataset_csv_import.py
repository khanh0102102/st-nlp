from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException, Request
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

import app.api.datasets as dataset_api
import app.core.permissions as permission_policy
from app.api.dependencies import get_current_user, get_db
from app.core.sessions import (
    CSRF_COOKIE_NAME,
    SESSION_COOKIE_NAME,
    create_csrf_token,
    create_session_token,
)
from app.db.models import Dataset, DatasetSample, IncidentCategory, User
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


def _create_user(session: Session, role: str = "ADMIN") -> User:
    user = User(
        email=f"csv-import-{role.lower()}-{uuid4().hex}@example.test",
        display_name="Dataset CSV Import Test",
        role_codes=[role],
        account_status="ACTIVE",
    )
    session.add(user)
    session.flush()
    return user


def _create_dataset(session: Session, owner: User, *, status: str = "DRAFT") -> Dataset:
    dataset = Dataset(
        dataset_name=f"CSV import {uuid4().hex}",
        version_label="v1",
        dataset_status=status,
        label_schema_version="stnlp-11-categories-v1",
        sample_count=0,
        class_distribution_json={},
        provenance_summary={"origin": "synthetic-ci"},
        created_by=owner.id,
    )
    session.add(dataset)
    session.flush()
    return dataset


def _activate_test_dependencies(
    session: Session,
    actor: User,
    *,
    allowlisted: bool = True,
) -> tuple[dict, object, object]:
    previous_overrides = app.dependency_overrides.copy()
    previous_permissions_settings = permission_policy.get_settings
    previous_dataset_settings = dataset_api.get_settings
    permission_policy.get_settings = lambda: SimpleNamespace(
        dataset_manager_user_ids=frozenset({actor.id} if allowlisted else set())
    )
    dataset_api.get_settings = lambda: SimpleNamespace(
        secret_key=SecretStr("dataset-csv-integration-test-secret"),
        dataset_csv_max_file_bytes=1024 * 1024,
        dataset_csv_max_rows=100,
        dataset_csv_preview_rows=20,
        dataset_csv_max_field_chars=20_000,
        dataset_csv_preview_token_ttl_seconds=1_800,
    )

    def override_db():
        yield session

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = lambda: actor
    return previous_overrides, previous_permissions_settings, previous_dataset_settings


def _restore_dependencies(state: tuple[dict, object, object]) -> None:
    previous_overrides, previous_permissions_settings, previous_dataset_settings = state
    app.dependency_overrides.clear()
    app.dependency_overrides.update(previous_overrides)
    permission_policy.get_settings = previous_permissions_settings
    dataset_api.get_settings = previous_dataset_settings



def _authenticate_client(client: TestClient, user: User) -> None:
    session_token = create_session_token(user.id, user.session_version)
    csrf_token = create_csrf_token(user.id, user.session_version)
    client.cookies.set(SESSION_COOKIE_NAME, session_token)
    client.cookies.set(CSRF_COOKIE_NAME, csrf_token)
    client.headers.update(
        {
            "Origin": "http://localhost:8080",
            "X-CSRF-Token": csrf_token,
        }
    )


def _csv(text: str, category_code: str | None = None) -> bytes:
    if category_code is None:
        return ("text_content\n" + text + "\n").encode("utf-8")
    return (
        "text_content,category_code,split\n"
        + f"{text},{category_code},TRAIN\n"
    ).encode("utf-8")


def _preview(client: TestClient, dataset_id: UUID, content: bytes):
    return client.post(
        f"/api/v1/admin/datasets/{dataset_id}/imports/csv/preview",
        files={"file": ("training.csv", content, "text/csv")},
    )


def _import(
    client: TestClient,
    dataset_id: UUID,
    content: bytes,
    token: str,
):
    return client.post(
        f"/api/v1/admin/datasets/{dataset_id}/imports/csv",
        data={"preview_token": token},
        files={"file": ("training.csv", content, "text/csv")},
    )


def test_csv_preview_and_atomic_import_reuses_sample_fingerprint_and_stores_receipt(
    db_session: Session,
) -> None:
    actor = _create_user(db_session)
    dataset = _create_dataset(db_session, actor)
    category = db_session.scalar(
        select(IncidentCategory)
        .where(IncidentCategory.is_active.is_(True))
        .order_by(IncidentCategory.sort_order)
    )
    assert category is not None
    content = _csv(f"CSV imported sample {uuid4().hex}", category.category_code)
    previous = _activate_test_dependencies(db_session, actor)
    try:
        with TestClient(app) as client:
            _authenticate_client(client, actor)
            preview = _preview(client, dataset.id, content)
            assert preview.status_code == 200, preview.text
            preview_data = preview.json()["data"]
            assert preview_data["can_import"] is True
            assert preview_data["valid_rows"] == 1
            assert preview_data["rejected_rows"] == 0
            assert preview_data["encoding"] == "UTF-8"

            imported = _import(
                client, dataset.id, content, preview_data["preview_token"]
            )
            assert imported.status_code == 200, imported.text
            body = imported.json()
            assert body["data"]["import"]["result"] == "COMMITTED"
            assert body["data"]["import"]["validation_result"] == "PASSED"
            assert body["data"]["import"]["imported_sample_count"] == 1
            assert body["meta"]["idempotent_replay"] is False
            assert body["data"]["dataset_status"] == "DRAFT"
            assert body["data"]["sample_count"] == 1

            replay = _import(
                client, dataset.id, content, preview_data["preview_token"]
            )
            assert replay.status_code == 200, replay.text
            assert replay.json()["meta"]["idempotent_replay"] is True
            assert replay.json()["data"]["import"]["import_id"] == body["data"]["import"]["import_id"]
            assert replay.json()["data"]["dataset_status"] == "DRAFT"
            assert replay.json()["data"]["sample_count"] == 1
            assert replay.json()["data"]["class_distribution"] == {
                category.category_code: 1
            }

            replay_preview = _preview(client, dataset.id, content)
            assert replay_preview.status_code == 200, replay_preview.text
            assert replay_preview.json()["data"]["already_imported"] is True
            assert replay_preview.json()["data"]["can_import"] is False
            assert replay_preview.json()["data"]["existing_import"]["import_id"] == body["data"]["import"]["import_id"]
    finally:
        _restore_dependencies(previous)

    db_session.refresh(dataset)
    sample = db_session.scalar(
        select(DatasetSample).where(DatasetSample.dataset_id == dataset.id)
    )
    assert sample is not None
    assert sample.text_fingerprint == text_fingerprint(sample.text_content)
    assert sample.category_id == category.id
    assert sample.labeling_status == "LABELED"
    assert sample.split == "TRAIN"
    assert sample.source_type == "CSV_IMPORT"
    assert dataset.sample_count == 1
    assert dataset.class_distribution_json == {category.category_code: 1}
    assert dataset.provenance_summary["origin"] == "synthetic-ci"
    receipt = dataset.provenance_summary["csv_imports"][0]
    assert receipt["imported_by"] == str(actor.id)
    assert receipt["file_sha256"] == body["data"]["import"]["file_sha256"]
    assert receipt["rejected_rows"] == 0


def test_csv_preview_reports_invalid_category_duplicate_and_source_reference_by_row(
    db_session: Session,
) -> None:
    actor = _create_user(db_session)
    dataset = _create_dataset(db_session, actor)
    content = (
        "text_content,category_code,split,source_report_id,source_review_id\n"
        "Unique valid candidate,NOT_A_CATEGORY,TRAIN,,\n"
        "Duplicate text,ROAD_BRIDGE_INFRA_DAMAGE,TRAIN,,\n"
        "  duplicate   text ,ROAD_BRIDGE_INFRA_DAMAGE,VALIDATION,,\n"
        "Source mismatch,ROAD_BRIDGE_INFRA_DAMAGE,TRAIN,"
        f"{uuid4()},{uuid4()}\n"
        "Invalid split,ROAD_BRIDGE_INFRA_DAMAGE,NOT_A_SPLIT,,\n"
    ).encode("utf-8")
    previous = _activate_test_dependencies(db_session, actor)
    try:
        with TestClient(app) as client:
            response = _preview(client, dataset.id, content)
    finally:
        _restore_dependencies(previous)

    assert response.status_code == 200, response.text
    data = response.json()["data"]
    assert data["can_import"] is False
    errors = data["errors"]
    codes = {item["code"] for item in errors}
    assert "INVALID_OR_INACTIVE_CATEGORY" in codes
    assert "DUPLICATE_IN_FILE" in codes
    assert "SOURCE_PROVENANCE_MISMATCH" in codes
    assert "INVALID_SPLIT" in codes
    assert data["valid_rows"] == 0
    assert data["rejected_rows"] == 5

    assert db_session.scalar(
        select(func.count()).select_from(DatasetSample).where(
            DatasetSample.dataset_id == dataset.id
        )
    ) == 0


def test_csv_confirm_revalidates_and_rejects_frozen_dataset(
    db_session: Session,
) -> None:
    actor = _create_user(db_session)
    dataset = _create_dataset(db_session, actor)
    category = db_session.scalar(
        select(IncidentCategory).where(IncidentCategory.is_active.is_(True))
    )
    assert category is not None
    content = _csv(f"CSV to frozen dataset {uuid4().hex}", category.category_code)
    previous = _activate_test_dependencies(db_session, actor)
    try:
        with TestClient(app) as client:
            preview = _preview(client, dataset.id, content)
            assert preview.status_code == 200, preview.text
            dataset.dataset_status = "FROZEN"
            db_session.flush()
            rejected = _import(
                client,
                dataset.id,
                content,
                preview.json()["data"]["preview_token"],
            )
    finally:
        _restore_dependencies(previous)

    assert rejected.status_code == 409, rejected.text
    assert db_session.scalar(
        select(func.count()).select_from(DatasetSample).where(
            DatasetSample.dataset_id == dataset.id
        )
    ) == 0


def test_csv_confirm_rolls_back_all_samples_when_stats_refresh_fails(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    actor = _create_user(db_session)
    dataset = _create_dataset(db_session, actor)
    category = db_session.scalar(
        select(IncidentCategory).where(IncidentCategory.is_active.is_(True))
    )
    assert category is not None
    content = _csv(f"CSV rollback sample {uuid4().hex}", category.category_code)
    # Release the fixture savepoint so a failed request can be rolled back
    # without also removing the user/Dataset used for post-failure assertions.
    db_session.commit()
    previous = _activate_test_dependencies(db_session, actor)
    try:
        with TestClient(app, raise_server_exceptions=False) as client:
            preview = _preview(client, dataset.id, content)
            assert preview.status_code == 200, preview.text
            token = preview.json()["data"]["preview_token"]

            def fail_stats(*args, **kwargs):
                raise RuntimeError("synthetic stats refresh failure")

            monkeypatch.setattr(dataset_api, "_refresh_dataset_stats", fail_stats)
            response = _import(client, dataset.id, content, token)
    finally:
        _restore_dependencies(previous)

    assert response.status_code == 500
    db_session.rollback()
    assert db_session.scalar(
        select(func.count()).select_from(DatasetSample).where(
            DatasetSample.dataset_id == dataset.id
        )
    ) == 0
    db_session.refresh(dataset)
    assert dataset.provenance_summary.get("csv_imports") is None
    assert dataset.dataset_status == "DRAFT"


def test_csv_import_permission_denied_before_upload_processing(
    db_session: Session,
) -> None:
    actor = _create_user(db_session)
    dataset = _create_dataset(db_session, actor)
    previous = _activate_test_dependencies(db_session, actor, allowlisted=False)
    try:
        with TestClient(app) as client:
            response = _preview(client, dataset.id, _csv("Denied import"))
    finally:
        _restore_dependencies(previous)

    assert response.status_code == 403


def test_importing_existing_normalized_fingerprint_is_rejected_before_write(
    db_session: Session,
) -> None:
    actor = _create_user(db_session)
    dataset = _create_dataset(db_session, actor)
    existing_text = f"Existing normalized sample {uuid4().hex}"
    db_session.add(
        DatasetSample(
            dataset_id=dataset.id,
            text_content=existing_text,
            category_id=None,
            labeling_status="UNLABELED",
            split=None,
            source_type="SYNTHETIC_CI",
            text_fingerprint=text_fingerprint(existing_text),
        )
    )
    db_session.flush()
    content = _csv(existing_text.upper())
    previous = _activate_test_dependencies(db_session, actor)
    try:
        with TestClient(app) as client:
            response = _preview(client, dataset.id, content)
    finally:
        _restore_dependencies(previous)

    assert response.status_code == 200, response.text
    data = response.json()["data"]
    assert data["can_import"] is False
    assert data["valid_rows"] == 0
    assert data["rejected_rows"] == 1
    assert any(item["code"] == "DUPLICATE_EXISTING_SAMPLE" for item in data["errors"])
    assert db_session.scalar(
        select(func.count()).select_from(DatasetSample).where(
            DatasetSample.dataset_id == dataset.id
        )
    ) == 1


def test_concurrent_identical_imports_commit_once_and_replay_one_receipt() -> None:
    setup = SessionLocal()
    try:
        actor = _create_user(setup)
        dataset = _create_dataset(setup, actor)
        category = setup.scalar(
            select(IncidentCategory)
            .where(IncidentCategory.is_active.is_(True))
            .order_by(IncidentCategory.sort_order)
        )
        assert category is not None
        setup.commit()
        setup.refresh(actor)
        dataset_id = dataset.id
        actor_id = actor.id
        content = _csv(f"Concurrent CSV import {uuid4().hex}", category.category_code)
        actor_snapshot = actor
    finally:
        setup.close()

    barrier = Barrier(2)
    previous_overrides = app.dependency_overrides.copy()
    previous_permissions_settings = permission_policy.get_settings
    previous_dataset_settings = dataset_api.get_settings
    permission_policy.get_settings = lambda: SimpleNamespace(
        dataset_manager_user_ids=frozenset({actor_id})
    )
    dataset_api.get_settings = lambda: SimpleNamespace(
        secret_key=SecretStr("dataset-csv-concurrency-test-secret"),
        dataset_csv_max_file_bytes=1024 * 1024,
        dataset_csv_max_rows=100,
        dataset_csv_preview_rows=20,
        dataset_csv_max_field_chars=20_000,
        dataset_csv_preview_token_ttl_seconds=1_800,
    )

    def preview_db():
        session = SessionLocal()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_db] = preview_db
    app.dependency_overrides[get_current_user] = lambda: actor_snapshot
    try:
        with TestClient(app) as client:
            preview = _preview(client, dataset_id, content)
        assert preview.status_code == 200, preview.text
        token = preview.json()["data"]["preview_token"]

        def concurrent_db():
            session = SessionLocal()
            try:
                barrier.wait(timeout=20)
                yield session
            finally:
                session.close()

        app.dependency_overrides[get_db] = concurrent_db

        def send_import():
            with TestClient(app) as client:
                _authenticate_client(client, actor_snapshot)
                return _import(client, dataset_id, content, token)

        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(pool.map(lambda _: send_import(), range(2)))
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(previous_overrides)
        permission_policy.get_settings = previous_permissions_settings
        dataset_api.get_settings = previous_dataset_settings

    assert [response.status_code for response in responses] == [200, 200]
    bodies = [response.json() for response in responses]
    assert sorted(body["meta"]["idempotent_replay"] for body in bodies) == [False, True]
    assert len({body["data"]["import"]["import_id"] for body in bodies}) == 1

    verify = SessionLocal()
    try:
        count = verify.scalar(
            select(func.count()).select_from(DatasetSample).where(
                DatasetSample.dataset_id == dataset_id
            )
        )
        refreshed = verify.get(Dataset, dataset_id)
        assert count == 1
        assert refreshed is not None
        assert len(refreshed.provenance_summary["csv_imports"]) == 1
        assert refreshed.sample_count == 1
    finally:
        verify.execute(delete(DatasetSample).where(DatasetSample.dataset_id == dataset_id))
        verify.execute(delete(Dataset).where(Dataset.id == dataset_id))
        verify.execute(delete(User).where(User.id == actor_id))
        verify.commit()
        verify.close()



def test_csv_multipart_requires_content_length_before_form_parsing() -> None:
    async def unexpected_receive():
        raise AssertionError("Multipart body must not be consumed without Content-Length.")

    request = Request(
        {
            "type": "http",
            "asgi": {"version": "3.0", "spec_version": "2.3"},
            "http_version": "1.1",
            "method": "POST",
            "scheme": "http",
            "path": "/api/v1/admin/datasets/test/imports/csv/preview",
            "raw_path": b"/api/v1/admin/datasets/test/imports/csv/preview",
            "query_string": b"",
            "root_path": "",
            "headers": [],
            "client": ("testclient", 50000),
            "server": ("testserver", 80),
        },
        unexpected_receive,
    )

    with pytest.raises(HTTPException) as caught:
        asyncio.run(
            dataset_api._extract_dataset_csv_multipart(
                request,
                max_file_bytes=1024,
                require_preview_token=False,
            )
        )

    assert caught.value.status_code == 411

