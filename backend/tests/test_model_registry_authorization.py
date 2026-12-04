from __future__ import annotations

from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.api.dependencies import get_db
from app.core import permissions
from app.core.sessions import SESSION_COOKIE_NAME, create_session_token
from app.db.models import User
from app.infrastructure.database import engine
from app.main import app


@pytest.fixture
def db_session():
    with engine.connect() as connection:
        transaction = connection.begin()
        session = Session(bind=connection, autoflush=False, expire_on_commit=False, join_transaction_mode="create_savepoint")
        try:
            yield session
        finally:
            session.close()
            if transaction.is_active:
                transaction.rollback()


def _user(session: Session, role: str) -> User:
    user = User(email=f"model-auth-{uuid4().hex}@example.test", role_codes=[role], account_status="ACTIVE")
    session.add(user)
    session.flush()
    return user


def _client(user: User) -> TestClient:
    client = TestClient(app)
    client.cookies.set(SESSION_COOKIE_NAME, create_session_token(user.id, user.session_version))
    return client


def test_model_registry_requires_dedicated_allowlisted_permission(db_session: Session, monkeypatch: pytest.MonkeyPatch) -> None:
    admin = _user(db_session, "ADMIN")
    receiver = _user(db_session, "RECEIVER")
    citizen = _user(db_session, "CITIZEN")
    suspended = _user(db_session, "ADMIN")
    suspended.account_status = "SUSPENDED"
    unlisted_receiver = _user(db_session, "RECEIVER")
    previous = app.dependency_overrides.copy()

    def override_db():
        yield db_session

    app.dependency_overrides[get_db] = override_db
    monkeypatch.setattr(permissions, "get_settings", lambda: SimpleNamespace(model_manager_user_ids=frozenset({receiver.id})))
    model_id = uuid4()
    try:
        endpoints = [
            ("GET", "/api/v1/admin/models?page=1&page_size=1", None),
            ("GET", f"/api/v1/admin/models/{model_id}", None),
            ("GET", f"/api/v1/admin/models/{model_id}/history", None),
            ("POST", "/api/v1/admin/models", {"model_family": "NB", "algorithm_name": "test", "version_label": "v1", "text_representation": "tfidf", "preprocessing_version": "v1", "label_schema_version": "v1", "artifact_uri": "missing.bin", "artifact_checksum": "0" * 64}),
            ("POST", f"/api/v1/admin/models/{model_id}/approve", {}),
            ("POST", f"/api/v1/admin/models/{model_id}/activate", {"expected_active_model_id": None}),
            ("POST", f"/api/v1/admin/models/{model_id}/rollback", {"expected_active_model_id": None}),
        ]
        for principal in (admin, citizen, suspended, unlisted_receiver):
            with _client(principal) as client:
                for method, path, body in endpoints:
                    response = client.request(method, path, json=body) if body is not None else client.request(method, path)
                    assert response.status_code == 403, (method, path, response.text)
        with _client(receiver) as client:
            response = client.get("/api/v1/admin/models?page=1&page_size=1")
            assert response.status_code == 200
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(previous)
