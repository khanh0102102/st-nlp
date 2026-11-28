from __future__ import annotations

from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

import app.api.reports as reports_module
from app.api.dependencies import get_db
from app.core.sessions import (
    CSRF_COOKIE_NAME,
    SESSION_COOKIE_NAME,
    create_csrf_token,
    create_session_token,
)
from app.db.models import User
from app.infrastructure.database import engine
from app.main import app

TRUSTED_ORIGIN = "http://localhost:8080"


@pytest.fixture
def db_session():
    """Keep API commits inside a rollbackable PostgreSQL outer transaction."""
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


def _user(
    session: Session,
    *,
    email: str | None = None,
    display_name: str | None = "Citizen Profile Test",
    avatar_url: str | None = None,
    roles: list[str] | None = None,
) -> User:
    user = User(
        email=email or f"profile-{uuid4().hex}@example.com",
        display_name=display_name,
        avatar_url=avatar_url,
        role_codes=roles or ["CITIZEN"],
    )
    session.add(user)
    session.flush()
    return user


def _client_for(
    session: Session,
    user: User | None = None,
) -> tuple[TestClient, dict, str | None]:
    previous = app.dependency_overrides.copy()

    def override_db():
        yield session

    app.dependency_overrides[get_db] = override_db
    client = TestClient(app)
    csrf_token = None
    if user is not None:
        client.cookies.set(
            SESSION_COOKIE_NAME,
            create_session_token(user.id, user.session_version),
        )
        csrf_token = create_csrf_token(user.id, user.session_version)
        client.cookies.set(CSRF_COOKIE_NAME, csrf_token)
    return client, previous, csrf_token


def _restore(previous: dict) -> None:
    app.dependency_overrides.clear()
    app.dependency_overrides.update(previous)


def _patch_headers(csrf_token: str) -> dict[str, str]:
    return {
        "Origin": TRUSTED_ORIGIN,
        "X-CSRF-Token": csrf_token,
    }


def test_get_profile_returns_only_authenticated_citizens_own_profile(
    db_session: Session,
) -> None:
    user = _user(
        db_session,
        email="profile-owner@example.com",
        display_name="Profile Owner",
        avatar_url="https://cdn.example.com/avatars/owner.png",
    )
    client, previous, _ = _client_for(db_session, user)
    try:
        response = client.get("/api/v1/citizen/profile")
    finally:
        client.close()
        _restore(previous)

    assert response.status_code == 200
    assert response.json() == {
        "data": {
            "id": str(user.id),
            "email": "profile-owner@example.com",
            "display_name": "Profile Owner",
            "avatar_url": "https://cdn.example.com/avatars/owner.png",
        },
        "meta": {},
    }


def test_profile_endpoints_reject_unauthenticated_requests(
    db_session: Session,
) -> None:
    client, previous, _ = _client_for(db_session)
    try:
        get_response = client.get("/api/v1/citizen/profile")
        patch_response = client.patch(
            "/api/v1/citizen/profile",
            json={"display_name": "Unauthenticated Change"},
        )
    finally:
        client.close()
        _restore(previous)

    assert get_response.status_code == 401
    assert patch_response.status_code == 401


def test_patch_profile_updates_only_allowlisted_fields_and_audits(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    user = _user(db_session, email="profile-update@example.com")
    audit_events: list[dict] = []

    def record_audit(*args, **kwargs) -> bool:
        audit_events.append({"args": args, "kwargs": kwargs})
        return True

    monkeypatch.setattr(reports_module, "_audit", record_audit)
    client, previous, csrf_token = _client_for(db_session, user)
    assert csrf_token is not None
    try:
        response = client.patch(
            "/api/v1/citizen/profile",
            headers=_patch_headers(csrf_token),
            json={
                "display_name": "  Updated Citizen  ",
                "avatar_url": "https://images.example.com/citizen/new.png",
            },
        )
    finally:
        client.close()
        _restore(previous)

    assert response.status_code == 200
    assert response.json() == {
        "data": {
            "id": str(user.id),
            "email": "profile-update@example.com",
            "display_name": "Updated Citizen",
            "avatar_url": "https://images.example.com/citizen/new.png",
        },
        "meta": {"audit_event_recorded": True},
    }

    db_session.refresh(user)
    assert user.display_name == "Updated Citizen"
    assert user.avatar_url == "https://images.example.com/citizen/new.png"
    assert user.email == "profile-update@example.com"
    assert user.role_codes == ["CITIZEN"]
    assert len(audit_events) == 1
    event = audit_events[0]["kwargs"]
    assert event["actor_id"] == user.id
    assert event["action"] == "citizen.profile.updated"
    assert event["resource_type"] == "user"
    assert event["resource_id"] == user.id
    assert event["details"] == {"changed_fields": ["avatar_url", "display_name"]}


def test_patch_profile_rejects_read_only_email_field(
    db_session: Session,
) -> None:
    user = _user(db_session, email="profile-email@example.com")
    client, previous, csrf_token = _client_for(db_session, user)
    assert csrf_token is not None
    try:
        response = client.patch(
            "/api/v1/citizen/profile",
            headers=_patch_headers(csrf_token),
            json={"email": "new-address@example.com"},
        )
    finally:
        client.close()
        _restore(previous)

    assert response.status_code == 422
    db_session.refresh(user)
    assert user.email == "profile-email@example.com"


def test_patch_profile_rejects_mass_assignment_of_identity_and_authority_fields(
    db_session: Session,
) -> None:
    user = _user(db_session, email="profile-mass-assignment@example.com")
    other = _user(db_session, email="profile-other@example.com", roles=["CITIZEN"])
    original_version = user.session_version
    client, previous, csrf_token = _client_for(db_session, user)
    assert csrf_token is not None
    try:
        response = client.patch(
            "/api/v1/citizen/profile",
            headers=_patch_headers(csrf_token),
            json={
                "display_name": "Attacker Attempt",
                "user_id": str(other.id),
                "auth_provider": "GOOGLE",
                "provider_subject": "attacker-subject",
                "role_codes": ["ADMIN"],
                "account_status": "DISABLED",
            },
        )
    finally:
        client.close()
        _restore(previous)

    assert response.status_code == 422
    db_session.refresh(user)
    db_session.refresh(other)
    assert user.display_name == "Citizen Profile Test"
    assert user.auth_provider is None
    assert user.provider_subject is None
    assert user.role_codes == ["CITIZEN"]
    assert user.account_status == "ACTIVE"
    assert user.session_version == original_version
    assert other.display_name == "Citizen Profile Test"
    assert other.role_codes == ["CITIZEN"]


def test_citizen_cannot_target_another_users_profile(
    db_session: Session,
) -> None:
    actor = _user(db_session, email="profile-actor@example.com")
    other = _user(db_session, email="profile-target@example.com")
    client, previous, csrf_token = _client_for(db_session, actor)
    assert csrf_token is not None
    try:
        response = client.patch(
            f"/api/v1/citizen/profile/{other.id}",
            headers=_patch_headers(csrf_token),
            json={"display_name": "Should Not Update"},
        )
    finally:
        client.close()
        _restore(previous)

    assert response.status_code == 404
    db_session.refresh(actor)
    db_session.refresh(other)
    assert actor.display_name == "Citizen Profile Test"
    assert other.display_name == "Citizen Profile Test"


@pytest.mark.parametrize(
    ("payload", "expected_status"),
    [
        ({"display_name": "   "}, 422),
        ({"display_name": "x" * 151}, 422),
        ({"avatar_url": "http://images.example.com/avatar.png"}, 422),
        ({"avatar_url": "javascript:alert(1)"}, 422),
        ({"avatar_url": "https://user:secret@images.example.com/avatar.png"}, 422),
        ({"avatar_url": "https://images.example.com:bad/avatar.png"}, 422),
        ({"avatar_url": "https://images.example.com/avatar.png#fragment"}, 422),
        ({"avatar_url": ""}, 422),
    ],
)
def test_patch_profile_rejects_invalid_name_and_avatar_values(
    db_session: Session,
    payload: dict,
    expected_status: int,
) -> None:
    user = _user(db_session, email=f"profile-invalid-{uuid4().hex}@example.com")
    client, previous, csrf_token = _client_for(db_session, user)
    assert csrf_token is not None
    try:
        response = client.patch(
            "/api/v1/citizen/profile",
            headers=_patch_headers(csrf_token),
            json=payload,
        )
    finally:
        client.close()
        _restore(previous)

    assert response.status_code == expected_status
    db_session.refresh(user)
    assert user.display_name == "Citizen Profile Test"
    assert user.avatar_url is None


def test_patch_profile_null_clears_nullable_name_and_avatar(
    db_session: Session,
) -> None:
    user = _user(
        db_session,
        email="profile-clear@example.com",
        display_name="Will Be Cleared",
        avatar_url="https://images.example.com/avatar.png",
    )
    client, previous, csrf_token = _client_for(db_session, user)
    assert csrf_token is not None
    try:
        response = client.patch(
            "/api/v1/citizen/profile",
            headers=_patch_headers(csrf_token),
            json={"display_name": None, "avatar_url": None},
        )
    finally:
        client.close()
        _restore(previous)

    assert response.status_code == 200
    assert response.json()["data"]["display_name"] is None
    assert response.json()["data"]["avatar_url"] is None
    db_session.refresh(user)
    assert user.display_name is None
    assert user.avatar_url is None


def test_patch_profile_rejects_empty_patch(
    db_session: Session,
) -> None:
    user = _user(db_session, email="profile-empty@example.com")
    client, previous, csrf_token = _client_for(db_session, user)
    assert csrf_token is not None
    try:
        response = client.patch(
            "/api/v1/citizen/profile",
            headers=_patch_headers(csrf_token),
            json={},
        )
    finally:
        client.close()
        _restore(previous)

    assert response.status_code == 422
    db_session.refresh(user)
    assert user.display_name == "Citizen Profile Test"



def test_non_citizen_cannot_access_citizen_profile(
    db_session: Session,
) -> None:
    receiver = _user(
        db_session,
        email="profile-receiver@example.com",
        roles=["RECEIVER"],
    )
    client, previous, _ = _client_for(db_session, receiver)
    try:
        response = client.get("/api/v1/citizen/profile")
    finally:
        client.close()
        _restore(previous)

    assert response.status_code == 403


def test_patch_profile_requires_csrf_proof(
    db_session: Session,
) -> None:
    user = _user(db_session, email="profile-csrf@example.com")
    client, previous, _ = _client_for(db_session, user)
    try:
        response = client.patch(
            "/api/v1/citizen/profile",
            headers={"Origin": TRUSTED_ORIGIN},
            json={"display_name": "Should Not Persist"},
        )
    finally:
        client.close()
        _restore(previous)

    assert response.status_code == 403
    db_session.refresh(user)
    assert user.display_name == "Citizen Profile Test"
