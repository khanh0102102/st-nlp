from __future__ import annotations

from types import SimpleNamespace
from uuid import uuid4

import pytest

import app.core.permissions as permission_policy
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.api.dependencies import get_db
from app.core.sessions import SESSION_COOKIE_NAME, create_session_token
from app.db.models import User
from app.infrastructure.database import engine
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


def _user(session: Session, role: str) -> User:
    user = User(
        email="admin-authorization-" + role.lower() + "-" + uuid4().hex + "@example.test",
        display_name="Admin authorization test",
        role_codes=[role],
        account_status="ACTIVE",
    )
    session.add(user)
    session.flush()
    return user


def _client_for(user: User | None = None) -> TestClient:
    client = TestClient(app)
    if user is not None:
        client.cookies.set(
            SESSION_COOKIE_NAME,
            create_session_token(user.id, user.session_version),
        )
    return client


def _override_database(session: Session) -> dict:
    previous = app.dependency_overrides.copy()

    def override():
        yield session

    app.dependency_overrides[get_db] = override
    return previous


def _restore_overrides(previous: dict) -> None:
    app.dependency_overrides.clear()
    app.dependency_overrides.update(previous)


def test_admin_api_role_matrix_is_enforced_by_backend(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    citizen = _user(db_session, "CITIZEN")
    receiver = _user(db_session, "RECEIVER")
    admin = _user(db_session, "ADMIN")
    dataset_manager = _user(db_session, "RECEIVER")
    monkeypatch.setattr(
        permission_policy,
        "get_settings",
        lambda: SimpleNamespace(dataset_manager_user_ids=frozenset({dataset_manager.id})),
    )
    previous = _override_database(db_session)

    shared_staff_routes = [
        "/api/v1/admin/dashboard/summary",
        "/api/v1/admin/dashboard/categories",
        "/api/v1/admin/categories",
        "/api/v1/admin/reports?page=1&page_size=1",
        "/api/v1/admin/map/reports?page=1&page_size=1",
    ]
    dataset_routes = ["/api/v1/admin/datasets?page=1&page_size=1"]
    admin_only_routes = ["/api/v1/admin/models?page=1&page_size=1"]

    try:
        with _client_for(citizen) as client:
            for path in shared_staff_routes + admin_only_routes + dataset_routes:
                assert client.get(path).status_code == 403, path

        with _client_for(receiver) as client:
            for path in shared_staff_routes:
                assert client.get(path).status_code == 200, path
            for path in admin_only_routes + dataset_routes:
                assert client.get(path).status_code == 403, path

        with _client_for(admin) as client:
            for path in shared_staff_routes + admin_only_routes:
                assert client.get(path).status_code == 200, path
            for path in dataset_routes:
                assert client.get(path).status_code == 403, path

        with _client_for(dataset_manager) as client:
            for path in dataset_routes:
                assert client.get(path).status_code == 200, path
            for path in admin_only_routes:
                assert client.get(path).status_code == 403, path
    finally:
        _restore_overrides(previous)


def test_admin_api_requires_a_valid_active_session(db_session: Session) -> None:
    admin = _user(db_session, "ADMIN")
    previous = _override_database(db_session)

    try:
        with _client_for() as anonymous:
            assert anonymous.get("/api/v1/admin/dashboard/summary").status_code == 401
            assert anonymous.get("/api/v1/admin/dashboard/categories").status_code == 401
            assert anonymous.get("/api/v1/admin/map/reports").status_code == 401
            assert anonymous.get("/api/v1/admin/datasets").status_code == 401

        client = _client_for(admin)
        admin.session_version += 1
        db_session.flush()
        try:
            assert client.get("/api/v1/admin/dashboard/summary").status_code == 401
        finally:
            client.close()
    finally:
        _restore_overrides(previous)
