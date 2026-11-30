from __future__ import annotations

from datetime import UTC, datetime
from http.cookies import SimpleCookie
from types import SimpleNamespace
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import pytest
from fastapi import Depends, FastAPI
from fastapi.responses import RedirectResponse
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import select, update
from sqlalchemy.orm import Session

import app.api.auth as auth_module
from app.api.dependencies import get_current_user, get_db, require_roles
from app.core.passwords import hash_password
from app.core.rate_limit import login_rate_limiter
from app.core.sessions import (
    CSRF_COOKIE_NAME,
    SESSION_COOKIE_NAME,
    create_csrf_token,
    create_session_token,
    read_session_identity,
    validate_csrf_token,
)
from app.db.models import User
from app.infrastructure.database import engine
from app.main import app

TRUSTED_ORIGIN = "http://localhost:8080"


@pytest.fixture
def db_session():
    """Keep endpoint commits inside a rollbackable PostgreSQL outer transaction."""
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


@pytest.fixture(autouse=True)
def reset_login_limiter():
    login_rate_limiter.clear()
    yield
    login_rate_limiter.clear()


def _user(
    session: Session,
    *,
    roles: list[str] | None = None,
    provider: str | None = None,
    subject: str | None = None,
    password: str | None = None,
    status: str = "ACTIVE",
) -> User:
    user = User(
        auth_provider=provider,
        provider_subject=subject,
        email=f"auth-security-{uuid4().hex}@example.test",
        display_name="Authentication security test",
        password_hash=hash_password(password) if password else None,
        role_codes=roles or ["CITIZEN"],
        account_status=status,
    )
    session.add(user)
    session.flush()
    return user


def _override_db(app_instance: FastAPI, session: Session) -> dict:
    previous = app_instance.dependency_overrides.copy()

    def override():
        yield session

    app_instance.dependency_overrides[get_db] = override
    return previous


def _restore_overrides(app_instance: FastAPI, previous: dict) -> None:
    app_instance.dependency_overrides.clear()
    app_instance.dependency_overrides.update(previous)


def _auth_settings(monkeypatch: pytest.MonkeyPatch, *, app_env: str = "test") -> None:
    monkeypatch.setattr(
        auth_module,
        "get_settings",
        lambda: SimpleNamespace(
            app_env=app_env,
            cors_origins=[TRUSTED_ORIGIN],
            google_oauth_enabled=True,
            google_client_id="stnlp-test-client.apps.googleusercontent.com",
            google_client_secret=SecretStr("test-google-client-secret"),
            google_redirect_uri="https://testserver/api/v1/auth/google/callback",
        ),
    )


def _session_tokens(user: User) -> tuple[str, str]:
    return (
        create_session_token(user.id, user.session_version),
        create_csrf_token(user.id, user.session_version),
    )


def test_rate_limit_uses_trusted_nginx_x_real_ip_not_client_forwarded_for() -> None:
    request = SimpleNamespace(
        headers={
            "x-real-ip": "192.0.2.20",
            "x-forwarded-for": "203.0.113.99",
        },
        client=SimpleNamespace(host="172.20.0.5"),
    )
    assert auth_module._client_ip(request) == "192.0.2.20"


def test_session_token_expiration_and_version_claim() -> None:
    user_id = uuid4()
    token = create_session_token(user_id, session_version=4)

    assert read_session_identity(token) == (user_id, 4)
    assert read_session_identity(token, max_age_seconds=-1) is None
    assert read_session_identity(token + "tampered") is None
    assert read_session_identity(create_session_token(user_id)) == (user_id, 1)


def test_staff_login_rejects_missing_origin_and_audits_failure(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _auth_settings(monkeypatch)
    events: list[dict] = []
    monkeypatch.setattr(auth_module, "append_audit_event", lambda **event: events.append(event))
    previous = app.dependency_overrides.copy()

    class EmptySession:
        def scalar(self, *_args, **_kwargs):
            return None

    def override():
        yield EmptySession()

    app.dependency_overrides[get_db] = override
    try:
        with TestClient(app, base_url="https://testserver") as client:
            response = client.post(
                "/api/v1/auth/staff/login",
                json={"email": "no-origin@example.test", "password": "not-used"},
            )
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(previous)

    assert response.status_code == 403
    assert response.headers["X-Audit-Event-Recorded"] == "true"
    assert events[-1]["action"] == "auth.staff.login"
    assert events[-1]["outcome"] == "FAILED"
    assert events[-1]["details"]["reason_code"] == "INVALID_ORIGIN"


def test_staff_login_rotates_session_and_audits_success(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _auth_settings(monkeypatch)
    user = _user(
        db_session,
        roles=["ADMIN"],
        password="a-correct-staff-password",
    )
    old_token = create_session_token(user.id, user.session_version)
    events: list[dict] = []
    monkeypatch.setattr(auth_module, "append_audit_event", lambda **event: events.append(event))
    previous = _override_db(app, db_session)

    try:
        with TestClient(app, base_url="https://testserver") as client:
            response = client.post(
                "/api/v1/auth/staff/login",
                json={"email": user.email, "password": "a-correct-staff-password"},
                headers={"Origin": TRUSTED_ORIGIN},
            )
        # Use a fresh cookie jar so the browser's newly issued session cookie
        # cannot override the deliberately supplied stale token in this check.
        with TestClient(app, base_url="https://testserver") as stale_client:
            stale_session = stale_client.get(
                "/api/v1/auth/me",
                cookies={SESSION_COOKIE_NAME: old_token},
            )
    finally:
        _restore_overrides(app, previous)

    assert response.status_code == 200
    assert user.session_version == 2
    session_cookie = SimpleCookie()
    for header in response.headers.get_list("set-cookie"):
        session_cookie.load(header)
    new_token = session_cookie[SESSION_COOKIE_NAME].value
    assert read_session_identity(new_token) == (user.id, 2)
    assert read_session_identity(old_token) == (user.id, 1)
    assert stale_session.status_code == 401
    assert events[-1]["action"] == "auth.staff.login"
    assert events[-1]["outcome"] == "SUCCEEDED"


def test_staff_account_locks_after_repeated_failed_passwords(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _auth_settings(monkeypatch)
    user = _user(
        db_session,
        roles=["RECEIVER"],
        password="a-correct-staff-password",
    )
    previous = _override_db(app, db_session)
    try:
        with TestClient(app, base_url="https://testserver") as client:
            responses = [
                client.post(
                    "/api/v1/auth/staff/login",
                    json={"email": user.email, "password": "wrong-password"},
                    headers={"Origin": TRUSTED_ORIGIN},
                )
                for _ in range(auth_module.ACCOUNT_FAILURE_LIMIT)
            ]
            locked = client.post(
                "/api/v1/auth/staff/login",
                json={"email": user.email, "password": "a-correct-staff-password"},
                headers={"Origin": TRUSTED_ORIGIN},
            )
    finally:
        _restore_overrides(app, previous)

    assert [item.status_code for item in responses[:-1]] == [401] * (
        auth_module.ACCOUNT_FAILURE_LIMIT - 1
    )
    assert responses[-1].status_code == 429
    assert locked.status_code == 429
    assert user.failed_login_attempts == auth_module.ACCOUNT_FAILURE_LIMIT
    assert user.login_locked_until is not None
    assert locked.headers["Retry-After"]


def test_unknown_staff_login_attempts_are_rate_limited_by_ip(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _auth_settings(monkeypatch)
    events: list[dict] = []
    monkeypatch.setattr(auth_module, "append_audit_event", lambda **event: events.append(event))
    previous = app.dependency_overrides.copy()

    class EmptySession:
        def scalar(self, *_args, **_kwargs):
            return None

    def override():
        yield EmptySession()

    app.dependency_overrides[get_db] = override
    try:
        with TestClient(app, base_url="https://testserver") as client:
            attempts = [
                client.post(
                    "/api/v1/auth/staff/login",
                    json={
                        "email": "unknown-account@example.test",
                        "password": "does-not-exist",
                    },
                    headers={"Origin": TRUSTED_ORIGIN},
                )
                for _ in range(auth_module.STAFF_LOGIN_IP_LIMIT)
            ]
            limited = client.post(
                "/api/v1/auth/staff/login",
                json={
                    "email": "another-account@example.test",
                    "password": "does-not-exist",
                },
                headers={"Origin": TRUSTED_ORIGIN},
            )
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(previous)

    assert all(response.status_code == 401 for response in attempts)
    assert limited.status_code == 429
    assert int(limited.headers["Retry-After"]) > 0
    assert events[-1]["details"]["reason_code"] == "RATE_LIMITED"


def test_logout_revokes_old_session_and_audits_event(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _auth_settings(monkeypatch)
    user = _user(
        db_session,
        roles=["CITIZEN"],
        provider="GOOGLE",
        subject=f"google-logout-{uuid4().hex}",
    )
    old_token = create_session_token(user.id, user.session_version)
    old_csrf = create_csrf_token(user.id, user.session_version)
    events: list[dict] = []
    monkeypatch.setattr(auth_module, "append_audit_event", lambda **event: events.append(event))
    previous = _override_db(app, db_session)

    try:
        with TestClient(app, base_url="https://testserver") as client:
            client.cookies.set(SESSION_COOKIE_NAME, old_token)
            client.cookies.set(CSRF_COOKIE_NAME, old_csrf)
            logout = client.post(
                "/api/v1/auth/logout",
                headers={
                    "Origin": TRUSTED_ORIGIN,
                    "X-CSRF-Token": old_csrf,
                },
            )
            stale_session = client.get(
                "/api/v1/auth/me",
                cookies={SESSION_COOKIE_NAME: old_token},
            )
    finally:
        _restore_overrides(app, previous)

    assert logout.status_code == 204
    assert logout.headers["X-Audit-Event-Recorded"] == "true"
    assert user.session_version == 2
    assert stale_session.status_code == 401
    assert events[-1]["action"] == "auth.google.logout"
    assert events[-1]["details"]["session_revoked"] is True


def test_missing_or_untrusted_origin_and_invalid_csrf_are_rejected(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _auth_settings(monkeypatch)
    user = _user(db_session)
    session_token, csrf_token = _session_tokens(user)
    previous = _override_db(app, db_session)
    try:
        with TestClient(app, base_url="https://testserver") as client:
            missing_origin = client.post(
                "/api/v1/auth/logout",
                cookies={
                    SESSION_COOKIE_NAME: session_token,
                    CSRF_COOKIE_NAME: csrf_token,
                },
                headers={"X-CSRF-Token": csrf_token},
            )
            bad_origin = client.post(
                "/api/v1/auth/logout",
                cookies={
                    SESSION_COOKIE_NAME: session_token,
                    CSRF_COOKIE_NAME: csrf_token,
                },
                headers={
                    "Origin": "https://attacker.example",
                    "X-CSRF-Token": csrf_token,
                },
            )
            bad_csrf = client.post(
                "/api/v1/auth/logout",
                cookies={
                    SESSION_COOKIE_NAME: session_token,
                    CSRF_COOKIE_NAME: csrf_token,
                },
                headers={"Origin": TRUSTED_ORIGIN, "X-CSRF-Token": "invalid"},
            )
    finally:
        _restore_overrides(app, previous)

    assert missing_origin.status_code == 403
    assert bad_origin.status_code == 403
    assert bad_csrf.status_code == 403


def test_role_change_invalidates_old_session_and_uses_current_db_roles(
    db_session: Session,
) -> None:
    user = _user(db_session, roles=["CITIZEN"])
    old_token = create_session_token(user.id, user.session_version)

    probe = FastAPI()

    @probe.get("/admin-only")
    def admin_only(current: User = Depends(require_roles("ADMIN"))):
        return {"roles": current.role_codes}

    previous = _override_db(probe, db_session)
    try:
        with TestClient(probe, base_url="https://testserver") as client:
            denied_before_change = client.get(
                "/admin-only",
                cookies={SESSION_COOKIE_NAME: old_token},
            )
            db_session.execute(
                update(User)
                .where(User.id == user.id)
                .values(role_codes=["ADMIN"])
            )
            db_session.commit()
            db_session.refresh(user)

            stale_after_change = client.get(
                "/admin-only",
                cookies={SESSION_COOKIE_NAME: old_token},
            )
            rotated_token = create_session_token(user.id, user.session_version)
            allowed_after_change = client.get(
                "/admin-only",
                cookies={SESSION_COOKIE_NAME: rotated_token},
            )
    finally:
        _restore_overrides(probe, previous)

    assert denied_before_change.status_code == 403
    assert user.session_version == 2
    assert not validate_csrf_token(
        user.id, create_csrf_token(user.id, 1), session_version=user.session_version
    )
    assert stale_after_change.status_code == 401
    assert allowed_after_change.status_code == 200
    assert allowed_after_change.json()["roles"] == ["ADMIN"]


def test_disabled_account_is_rejected_and_revokes_session(
    db_session: Session,
) -> None:
    user = _user(db_session, roles=["RECEIVER"])
    old_token = create_session_token(user.id, user.session_version)
    previous = _override_db(app, db_session)
    try:
        with TestClient(app, base_url="https://testserver") as client:
            db_session.execute(
                update(User)
                .where(User.id == user.id)
                .values(account_status="DISABLED")
            )
            db_session.commit()
            db_session.refresh(user)
            response = client.get(
                "/api/v1/auth/me",
                cookies={SESSION_COOKIE_NAME: old_token},
            )
    finally:
        _restore_overrides(app, previous)

    assert user.session_version == 2
    assert response.status_code == 403


def test_session_and_csrf_cookie_flags(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    user = _user(db_session, roles=["ADMIN"])
    _auth_settings(monkeypatch, app_env="production")

    from starlette.responses import Response

    session_response = Response()
    auth_module._set_auth_cookie(session_response, user)
    session_header = next(
        value for value in session_response.headers.getlist("set-cookie")
        if value.startswith(f"{SESSION_COOKIE_NAME}=")
    )
    assert "HttpOnly" in session_header
    assert "Secure" in session_header
    assert "SameSite=lax" in session_header
    assert "Max-Age=28800" in session_header

    csrf_response = Response()
    auth_module.issue_csrf_token(csrf_response, user)
    csrf_header = next(
        value for value in csrf_response.headers.getlist("set-cookie")
        if value.startswith(f"{CSRF_COOKIE_NAME}=")
    )
    assert "Secure" in csrf_header
    assert "SameSite=strict" in csrf_header
    assert "HttpOnly" not in csrf_header


class FakeGoogleClient:
    def __init__(self, *, claim_overrides: dict | None = None):
        self.state = None
        self.nonce = None
        self.claim_overrides = claim_overrides or {}

    async def authorize_redirect(self, request, redirect_uri, *, nonce):
        self.state = f"state-{uuid4().hex}"
        self.nonce = nonce
        request.session["fake_google_state"] = self.state
        return RedirectResponse(
            f"https://accounts.google.com/o/oauth2/v2/auth?state={self.state}",
            status_code=302,
        )

    async def authorize_access_token(self, request):
        callback_state = request.query_params.get("state")
        expected_state = request.session.pop("fake_google_state", None)
        if callback_state != expected_state:
            raise ValueError("invalid OAuth state")

        now = datetime.now(UTC).timestamp()
        claims = {
            "iss": "https://accounts.google.com",
            "aud": "stnlp-test-client.apps.googleusercontent.com",
            "sub": "google-subject-stable-123",
            "email": "verified-citizen@example.com",
            "email_verified": True,
            "iat": now,
            "exp": now + 600,
            "nonce": self.nonce,
            "name": "Verified Google Citizen",
        }
        claims.update(self.claim_overrides)
        return {"id_token": "mock-id-token-verified-by-test-double", "userinfo": claims}


def _run_google_callback(
    *,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    claim_overrides: dict | None = None,
    callback_state: str | None = None,
) -> tuple:
    _auth_settings(monkeypatch)
    fake_google = FakeGoogleClient(claim_overrides=claim_overrides)
    events: list[dict] = []
    monkeypatch.setattr(auth_module, "_google_client", lambda: fake_google)
    monkeypatch.setattr(auth_module, "append_audit_event", lambda **event: events.append(event))
    previous = _override_db(app, db_session)
    try:
        with TestClient(app, base_url="https://testserver") as client:
            start = client.get("/api/v1/auth/google", follow_redirects=False)
            state = callback_state or fake_google.state
            callback = client.get(
                f"/api/v1/auth/google/callback?code=mock-code&state={state}",
                follow_redirects=False,
            )
    finally:
        _restore_overrides(app, previous)
    return start, callback, events, fake_google


def test_google_oidc_callback_success_creates_citizen_and_uses_sub(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    start, callback, events, fake_google = _run_google_callback(
        db_session=db_session,
        monkeypatch=monkeypatch,
    )

    assert start.status_code == 302
    assert callback.status_code == 303
    assert callback.headers["location"] == "/citizen"
    user = db_session.scalar(
        select(User).where(
            User.auth_provider == "GOOGLE",
            User.provider_subject == "google-subject-stable-123",
        )
    )
    assert user is not None
    assert user.role_codes == ["CITIZEN"]
    assert "ADMIN" not in user.role_codes and "RECEIVER" not in user.role_codes
    assert user.session_version == 2
    session_cookie = next(
        value for value in callback.headers.get_list("set-cookie")
        if value.startswith(f"{SESSION_COOKIE_NAME}=")
    )
    parsed = SimpleCookie()
    parsed.load(session_cookie)
    assert read_session_identity(parsed[SESSION_COOKIE_NAME].value) == (user.id, 2)
    assert events[-1]["action"] == "auth.google.login"
    assert events[-1]["outcome"] == "SUCCEEDED"
    assert fake_google.nonce


def test_google_oidc_rejects_invalid_state(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _start, callback, events, _fake = _run_google_callback(
        db_session=db_session,
        monkeypatch=monkeypatch,
        callback_state="attacker-controlled-state",
    )

    assert callback.status_code == 303
    assert callback.headers["location"] == "/login?auth_error=google_signin_failed"
    assert events[-1]["action"] == "auth.google.login"
    assert events[-1]["details"]["reason_code"] == "INVALID_STATE"


@pytest.mark.parametrize(
    "claim_overrides",
    [
        {"nonce": "wrong-nonce"},
        {"email_verified": False},
        {"iss": "https://attacker.example"},
        {"aud": "another-client-id"},
        {"sub": ""},
        {"exp": 1},
        {"email": "not-an-email"},
    ],
)
def test_google_oidc_rejects_invalid_nonce_identity_and_token_claims(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    claim_overrides: dict,
) -> None:
    _start, callback, events, _fake = _run_google_callback(
        db_session=db_session,
        monkeypatch=monkeypatch,
        claim_overrides=claim_overrides,
    )

    assert callback.status_code == 303
    assert callback.headers["location"] == "/login?auth_error=google_signin_failed"
    assert db_session.scalar(
        select(User).where(User.auth_provider == "GOOGLE")
    ) is None
    assert events[-1]["action"] == "auth.google.login"
    assert events[-1]["outcome"] == "FAILED"



def test_google_login_redirects_to_a_safe_frontend_error_when_provider_is_unavailable(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _auth_settings(monkeypatch)
    events: list[dict] = []

    def fail_to_create_provider():
        raise RuntimeError("private provider configuration detail")

    monkeypatch.setattr(auth_module, "_google_client", fail_to_create_provider)
    monkeypatch.setattr(
        auth_module,
        "append_audit_event",
        lambda **event: events.append(event),
    )

    with TestClient(app, base_url="https://testserver") as client:
        response = client.get("/api/v1/auth/google", follow_redirects=False)

    assert response.status_code == 303
    assert response.headers["location"] == "/login?auth_error=google_unavailable"
    assert "private provider configuration detail" not in response.headers["location"]
    assert events[-1]["action"] == "auth.google.login.started"
    assert events[-1]["outcome"] == "FAILED"


def test_disabled_account_with_current_session_is_forbidden_not_unauthenticated(
    db_session: Session,
) -> None:
    user = _user(db_session, roles=["ADMIN"])
    previous = _override_db(app, db_session)
    try:
        client = _client_for(user)
        user.account_status = "DISABLED"
        db_session.flush()
        try:
            response = client.get("/api/v1/admin/datasets")
        finally:
            client.close()
    finally:
        _restore_overrides(app, previous)
    assert response.status_code == 403
