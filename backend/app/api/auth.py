from __future__ import annotations

import logging
import ipaddress
from functools import lru_cache
import secrets
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import parse_qs, urlsplit
from uuid import UUID

from authlib.integrations.starlette_client import OAuth
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, EmailStr, Field, TypeAdapter, ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user, get_db, require_csrf
from app.core.config import get_settings
from app.core.passwords import hash_password, verify_password
from app.core.rate_limit import login_rate_limiter
from app.core.sessions import (
    CSRF_COOKIE_NAME,
    CSRF_MAX_AGE_SECONDS,
    SESSION_COOKIE_NAME,
    SESSION_MAX_AGE_SECONDS,
    create_csrf_token,
    create_session_token,
)
from app.db.models import User
from app.infrastructure.audit import append_audit_event
from app.schemas.profile import normalize_avatar_url, normalize_display_name

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/auth", tags=["authentication"])
GOOGLE_NONCE_SESSION_KEY = "stnlp_google_nonces"
GOOGLE_ISSUERS = {"https://accounts.google.com", "accounts.google.com"}
STAFF_LOGIN_IP_LIMIT = 20
GOOGLE_LOGIN_IP_LIMIT = 30
LOGIN_WINDOW_SECONDS = 15 * 60
ACCOUNT_FAILURE_LIMIT = 5
ACCOUNT_LOCK_SECONDS = 15 * 60


def _audit_auth_event(
    request: Request,
    *,
    actor_id: UUID | None,
    action: str,
    resource_type: str,
    resource_id: UUID | str,
    outcome: str,
    details: dict[str, object] | None = None,
) -> bool:
    request_id = getattr(request.state, "request_id", None)
    try:
        append_audit_event(
            actor_id=actor_id,
            action=action,
            resource_type=resource_type,
            resource_id=resource_id,
            outcome=outcome,
            request_id=request_id,
            details=details,
        )
        return True
    except Exception:
        logger.exception(
            "Authentication audit write failed action=%s request_id=%s",
            action,
            request_id,
        )
        return False


@lru_cache(maxsize=1)
def _dummy_staff_password_hash() -> str:
    # Equalize the expensive Argon2 verification path for unknown/non-staff users.
    return hash_password("stnlp-dummy-password-never-valid")


def _client_ip(request: Request) -> str:
    # docker/nginx.conf overwrites X-Real-IP with $remote_addr, and the API
    # container has no published host port. Never trust client X-Forwarded-For.
    forwarded = request.headers.get("x-real-ip")
    if forwarded:
        try:
            return str(ipaddress.ip_address(forwarded))
        except ValueError:
            pass
    return request.client.host if request.client else "unknown"


def _raise_rate_limited(request: Request, *, retry_after: int, action: str) -> None:
    audit_recorded = _audit_auth_event(
        request,
        actor_id=None,
        action=action,
        resource_type="authentication",
        resource_id="login-rate-limit",
        outcome="FAILED",
        details={"reason_code": "RATE_LIMITED"},
    )
    raise HTTPException(
        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
        detail="Too many authentication attempts. Please try again later.",
        headers={
            "Retry-After": str(max(1, retry_after)),
            "X-Audit-Event-Recorded": "true" if audit_recorded else "false",
        },
    )


def _check_ip_rate_limit(request: Request, *, provider: str) -> None:
    if provider == "STAFF":
        limit = STAFF_LOGIN_IP_LIMIT
    else:
        limit = GOOGLE_LOGIN_IP_LIMIT
    retry_after = login_rate_limiter.check_and_record(
        f"{provider.casefold()}:{_client_ip(request)}",
        limit=limit,
        window_seconds=LOGIN_WINDOW_SECONDS,
    )
    if retry_after is not None:
        _raise_rate_limited(
            request,
            retry_after=retry_after,
            action=f"auth.{provider.casefold()}.login",
        )


def _cookie_secure() -> bool:
    # Secure is enabled in every shared/test/prod environment. Plain HTTP is
    # allowed only for local development on localhost.
    return get_settings().app_env.lower() != "development"


def _set_auth_cookie(response: Response, user: User) -> None:
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=create_session_token(user.id, user.session_version),
        max_age=SESSION_MAX_AGE_SECONDS,
        httponly=True,
        secure=_cookie_secure(),
        samesite="lax",
        path="/",
    )
    response.delete_cookie(
        key=CSRF_COOKIE_NAME,
        path="/",
        secure=_cookie_secure(),
        httponly=False,
        samesite="strict",
    )


def _check_login_origin(request: Request) -> None:
    origin = request.headers.get("origin")
    if not origin or origin not in set(get_settings().cors_origins):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="A trusted Origin header is required.",
        )


def _google_client():
    settings = get_settings()
    if not settings.google_oauth_enabled:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google OAuth is not configured. Set the Google OAuth environment variables.",
        )

    oauth = OAuth()
    oauth.register(
        name="google",
        client_id=settings.google_client_id,
        client_secret=settings.google_client_secret.get_secret_value(),
        server_metadata_url=(
            "https://accounts.google.com/.well-known/openid-configuration"
        ),
        client_kwargs={
            "scope": "openid email profile",
            "code_challenge_method": "S256",
        },
    )
    return oauth.create_client("google")


def _validate_google_identity(
    token: dict[str, Any],
    *,
    client_id: str,
    expected_nonce: str,
) -> tuple[str, str]:
    """Validate application-specific Google claims after Authlib verifies the ID token."""
    if not isinstance(token, dict) or not isinstance(token.get("id_token"), str):
        raise ValueError("Google response is missing a signed ID token.")
    userinfo = token.get("userinfo")
    if not isinstance(userinfo, dict) and not hasattr(userinfo, "get"):
        raise ValueError("Google ID token claims are missing.")

    issuer = userinfo.get("iss")
    if issuer not in GOOGLE_ISSUERS:
        raise ValueError("Google ID token issuer is invalid.")

    audience = userinfo.get("aud")
    audiences = [audience] if isinstance(audience, str) else audience
    if (
        not isinstance(audiences, list)
        or not audiences
        or not all(isinstance(item, str) for item in audiences)
        or client_id not in audiences
    ):
        raise ValueError("Google ID token audience is invalid.")
    authorized_party = userinfo.get("azp")
    if (len(audiences) > 1 or authorized_party is not None) and authorized_party != client_id:
        raise ValueError("Google ID token authorized party is invalid.")

    subject = userinfo.get("sub")
    if (
        not isinstance(subject, str)
        or not subject
        or len(subject) > 255
        or not subject.isascii()
    ):
        raise ValueError("Google subject is invalid.")

    email = userinfo.get("email")
    if (
        not isinstance(email, str)
        or not email.strip()
        or len(email) > 320
        or userinfo.get("email_verified") is not True
    ):
        raise ValueError("Google email is missing or not verified.")
    try:
        email = TypeAdapter(EmailStr).validate_python(email.strip())
    except ValidationError:
        raise ValueError("Google email does not match the application email schema.") from None

    nonce = userinfo.get("nonce")
    if not isinstance(nonce, str) or not secrets.compare_digest(nonce, expected_nonce):
        raise ValueError("Google ID token nonce does not match the authorization request.")

    now = datetime.now(UTC).timestamp()
    issued_at = userinfo.get("iat")
    expires_at = userinfo.get("exp")
    if (
        isinstance(issued_at, bool)
        or not isinstance(issued_at, (int, float))
        or isinstance(expires_at, bool)
        or not isinstance(expires_at, (int, float))
        or expires_at <= now
        or issued_at > now + 120
    ):
        raise ValueError("Google ID token time claims are invalid.")
    # Authlib has already verified the JWT signature and standard OIDC claims
    # against discovery metadata; the checks above are an application-level
    # allow-list and defense-in-depth, not a replacement JWT implementation.
    return subject, email.strip().casefold()


class StaffLoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=320)
    password: str = Field(min_length=1, max_length=128)


@router.post("/staff/login")
def staff_login(
    payload: StaffLoginRequest,
    request: Request,
    response: Response,
    session: Session = Depends(get_db),
) -> dict[str, object]:
    try:
        _check_login_origin(request)
    except HTTPException as exc:
        audit_recorded = _audit_auth_event(
            request,
            actor_id=None,
            action="auth.staff.login",
            resource_type="authentication",
            resource_id="staff-login",
            outcome="FAILED",
            details={"auth_provider": "STAFF", "reason_code": "INVALID_ORIGIN"},
        )
        exc.headers = exc.headers or {}
        exc.headers["X-Audit-Event-Recorded"] = "true" if audit_recorded else "false"
        raise

    ip_key = f"staff:{_client_ip(request)}"
    retry_after = login_rate_limiter.check_and_record(
        ip_key,
        limit=STAFF_LOGIN_IP_LIMIT,
        window_seconds=LOGIN_WINDOW_SECONDS,
    )
    if retry_after is not None:
        _raise_rate_limited(
            request,
            retry_after=retry_after,
            action="auth.staff.login",
        )

    normalized_email = payload.email.strip().casefold()
    user = session.scalar(
        select(User)
        .where(func.lower(User.email) == normalized_email)
        .with_for_update()
    )
    now = datetime.now(UTC)

    if (
        user is not None
        and user.login_locked_until is not None
        and user.login_locked_until > now
    ):
        audit_recorded = _audit_auth_event(
            request,
            actor_id=user.id,
            action="auth.staff.login",
            resource_type="user",
            resource_id=user.id,
            outcome="FAILED",
            details={"reason_code": "ACCOUNT_RATE_LIMITED"},
        )
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many authentication attempts. Please try again later.",
            headers={
                "Retry-After": str(max(1, int((user.login_locked_until - now).total_seconds()))),
                "X-Audit-Event-Recorded": "true" if audit_recorded else "false",
            },
        )

    if user is not None and user.login_locked_until is not None:
        user.login_locked_until = None
        user.failed_login_attempts = 0

    is_staff = bool(
        user is not None
        and user.account_status == "ACTIVE"
        and set(user.role_codes or []).intersection({"ADMIN", "RECEIVER"})
    )
    candidate_hash = (
        user.password_hash
        if user is not None and user.password_hash
        else _dummy_staff_password_hash()
    )
    password_ok = verify_password(payload.password, candidate_hash)
    if not is_staff or not password_ok:
        account_locked = False
        if user is not None and is_staff:
            user.failed_login_attempts += 1
            if user.failed_login_attempts >= ACCOUNT_FAILURE_LIMIT:
                user.login_locked_until = now + timedelta(seconds=ACCOUNT_LOCK_SECONDS)
                account_locked = True
            session.commit()

        audit_recorded = _audit_auth_event(
            request,
            actor_id=None,
            action="auth.staff.login",
            resource_type="user" if user is not None else "authentication",
            resource_id=user.id if user is not None else "staff-login",
            outcome="FAILED",
            details={
                "auth_provider": "STAFF",
                "reason_code": "ACCOUNT_RATE_LIMITED" if account_locked else "INVALID_CREDENTIALS",
            },
        )
        raise HTTPException(
            status_code=(
                status.HTTP_429_TOO_MANY_REQUESTS
                if account_locked else status.HTTP_401_UNAUTHORIZED
            ),
            detail=(
                "Too many authentication attempts. Please try again later."
                if account_locked else "Invalid email or password."
            ),
            headers={
                **({"Retry-After": str(ACCOUNT_LOCK_SECONDS)} if account_locked else {}),
                "X-Audit-Event-Recorded": "true" if audit_recorded else "false",
            },
        )

    user.failed_login_attempts = 0
    user.login_locked_until = None
    user.last_login_at = now
    # Rotating this version invalidates all previously issued cookies for this
    # account. The project intentionally has one active login session per user.
    user.session_version += 1
    session.commit()
    session.refresh(user)
    request.session.clear()
    _set_auth_cookie(response, user)
    audit_recorded = _audit_auth_event(
        request,
        actor_id=user.id,
        action="auth.staff.login",
        resource_type="user",
        resource_id=user.id,
        outcome="SUCCEEDED",
        details={"auth_provider": "STAFF", "account_status": user.account_status},
    )
    response.headers["X-Audit-Event-Recorded"] = "true" if audit_recorded else "false"
    login_rate_limiter.reset(ip_key)
    return {
        "id": str(user.id),
        "email": user.email,
        "display_name": user.display_name,
        "role_codes": user.role_codes,
    }


@router.get("/me")
def get_me(user: User = Depends(get_current_user)) -> dict[str, object]:
    return {
        "id": str(user.id),
        "email": user.email,
        "display_name": user.display_name,
        "role_codes": user.role_codes,
        "auth_provider": user.auth_provider,
    }


@router.get("/csrf")
def issue_csrf_token(
    response: Response,
    user: User = Depends(get_current_user),
) -> dict[str, str]:
    token = create_csrf_token(user.id, user.session_version)
    response.set_cookie(
        key=CSRF_COOKIE_NAME,
        value=token,
        max_age=CSRF_MAX_AGE_SECONDS,
        httponly=False,
        secure=_cookie_secure(),
        samesite="strict",
        path="/",
    )
    return {"csrf_token": token}


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(
    request: Request,
    response: Response,
    session: Session = Depends(get_db),
    user: User = Depends(require_csrf),
) -> Response:
    # A version bump revokes this and every other session cookie already issued
    # for the account. Database role/status changes use the same version policy.
    user.session_version += 1
    session.commit()
    request.session.clear()

    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        path="/",
        secure=_cookie_secure(),
        httponly=True,
        samesite="lax",
    )
    response.delete_cookie(
        key=CSRF_COOKIE_NAME,
        path="/",
        secure=_cookie_secure(),
        httponly=False,
        samesite="strict",
    )
    provider = "GOOGLE" if user.auth_provider == "GOOGLE" else "STAFF"
    audit_recorded = _audit_auth_event(
        request,
        actor_id=user.id,
        action="auth.google.logout" if provider == "GOOGLE" else "auth.staff.logout",
        resource_type="user",
        resource_id=user.id,
        outcome="SUCCEEDED",
        details={"auth_provider": provider, "session_revoked": True},
    )
    response.headers["X-Audit-Event-Recorded"] = "true" if audit_recorded else "false"
    response.status_code = status.HTTP_204_NO_CONTENT
    return response


@router.get("/google")
async def google_login(request: Request):
    _check_ip_rate_limit(request, provider="GOOGLE")
    try:
        google = _google_client()
        nonce = secrets.token_urlsafe(32)
        response = await google.authorize_redirect(
            request,
            get_settings().google_redirect_uri,
            nonce=nonce,
        )
        location = response.headers.get("location", "")
        state_values = parse_qs(urlsplit(location).query).get("state", [])
        state_value = state_values[0] if state_values else None
        if not state_value:
            raise ValueError("OIDC provider authorization response did not contain state.")
        nonce_map = request.session.get(GOOGLE_NONCE_SESSION_KEY, {})
        if not isinstance(nonce_map, dict):
            nonce_map = {}
        nonce_map[state_value] = nonce
        # Keep only a small number of concurrent login attempts per browser.
        request.session[GOOGLE_NONCE_SESSION_KEY] = dict(list(nonce_map.items())[-5:])
    except HTTPException:
        audit_recorded = _audit_auth_event(
            request,
            actor_id=None,
            action="auth.google.login.started",
            resource_type="authentication",
            resource_id="google-oauth",
            outcome="FAILED",
            details={"auth_provider": "GOOGLE", "reason_code": "OAUTH_UNAVAILABLE"},
        )
        response = RedirectResponse(
            url="/login?auth_error=google_unavailable",
            status_code=status.HTTP_303_SEE_OTHER,
        )
        response.headers["X-Audit-Event-Recorded"] = "true" if audit_recorded else "false"
        return response
    except Exception as exc:
        logger.error(
            "Google OAuth redirect failed exception_type=%s request_id=%s",
            type(exc).__name__,
            getattr(request.state, "request_id", None),
        )
        audit_recorded = _audit_auth_event(
            request,
            actor_id=None,
            action="auth.google.login.started",
            resource_type="authentication",
            resource_id="google-oauth",
            outcome="FAILED",
            details={"auth_provider": "GOOGLE", "reason_code": "OAUTH_REDIRECT_FAILED"},
        )
        response = RedirectResponse(
            url="/login?auth_error=google_unavailable",
            status_code=status.HTTP_303_SEE_OTHER,
        )
        response.headers["X-Audit-Event-Recorded"] = "true" if audit_recorded else "false"
        return response

    audit_recorded = _audit_auth_event(
        request,
        actor_id=None,
        action="auth.google.login.started",
        resource_type="authentication",
        resource_id="google-oauth",
        outcome="SUCCEEDED",
        details={"auth_provider": "GOOGLE"},
    )
    response.headers["X-Audit-Event-Recorded"] = "true" if audit_recorded else "false"
    return response


@router.get("/google/callback", name="google_callback")
async def google_callback(
    request: Request,
    session: Session = Depends(get_db),
):
    _check_ip_rate_limit(request, provider="GOOGLE")
    state_value = request.query_params.get("state")
    nonce_map = request.session.get(GOOGLE_NONCE_SESSION_KEY, {})
    expected_nonce = nonce_map.get(state_value) if isinstance(nonce_map, dict) and state_value else None
    if not state_value or not isinstance(expected_nonce, str) or not expected_nonce:
        request.session.clear()
        audit_recorded = _audit_auth_event(
            request,
            actor_id=None,
            action="auth.google.login",
            resource_type="authentication",
            resource_id="google-oauth",
            outcome="FAILED",
            details={"auth_provider": "GOOGLE", "reason_code": "INVALID_STATE"},
        )
        response = RedirectResponse(
            url="/login?auth_error=google_signin_failed",
            status_code=status.HTTP_303_SEE_OTHER,
        )
        response.headers["X-Audit-Event-Recorded"] = "true" if audit_recorded else "false"
        return response

    try:
        google = _google_client()
        # Authlib validates the state stored by authorize_redirect, performs the
        # code exchange, verifies the ID token signature and validates its nonce.
        token = await google.authorize_access_token(request)
        client_id = get_settings().google_client_id or ""
        subject, email = _validate_google_identity(
            token,
            client_id=client_id,
            expected_nonce=expected_nonce,
        )
    except HTTPException as exc:
        request.session.clear()
        audit_recorded = _audit_auth_event(
            request,
            actor_id=None,
            action="auth.google.login",
            resource_type="authentication",
            resource_id="google-oauth",
            outcome="FAILED",
            details={"auth_provider": "GOOGLE", "reason_code": "OAUTH_UNAVAILABLE"},
        )
        error_code = (
            "google_unavailable"
            if exc.status_code in {502, 503, 504}
            else "google_signin_failed"
        )
        response = RedirectResponse(
            url=f"/login?auth_error={error_code}",
            status_code=status.HTTP_303_SEE_OTHER,
        )
        response.headers["X-Audit-Event-Recorded"] = "true" if audit_recorded else "false"
        return response
    except Exception as exc:
        request.session.clear()
        logger.error(
            "Google OIDC callback rejected exception_type=%s request_id=%s",
            type(exc).__name__,
            getattr(request.state, "request_id", None),
        )
        audit_recorded = _audit_auth_event(
            request,
            actor_id=None,
            action="auth.google.login",
            resource_type="authentication",
            resource_id="google-oauth",
            outcome="FAILED",
            details={"auth_provider": "GOOGLE", "reason_code": "OIDC_VALIDATION_FAILED"},
        )
        response = RedirectResponse(
            url="/login?auth_error=google_signin_failed",
            status_code=status.HTTP_303_SEE_OTHER,
        )
        response.headers["X-Audit-Event-Recorded"] = "true" if audit_recorded else "false"
        return response

    user = session.scalar(
        select(User).where(
            User.auth_provider == "GOOGLE",
            User.provider_subject == subject,
        )
    )
    account_audit_recorded = True
    if user is None:
        # Never link by email and never derive staff authority from Google claims.
        userinfo = token["userinfo"]
        raw_name = userinfo.get("name")
        try:
            display_name = normalize_display_name(
                raw_name if isinstance(raw_name, str) else email
            )
        except ValueError:
            display_name = email[:150]

        raw_avatar = userinfo.get("picture")
        try:
            avatar_url = normalize_avatar_url(
                raw_avatar if isinstance(raw_avatar, str) else None
            )
        except ValueError:
            # An invalid optional image URL must not prevent a verified user
            # from signing in or be persisted as an unsafe external URL.
            avatar_url = None

        user = User(
            auth_provider="GOOGLE",
            provider_subject=subject,
            email=str(email),
            display_name=display_name,
            avatar_url=avatar_url,
            role_codes=["CITIZEN"],
            account_status="ACTIVE",
        )
        session.add(user)
        session.commit()
        session.refresh(user)
        account_audit_recorded = _audit_auth_event(
            request,
            actor_id=None,
            action="account.google.created",
            resource_type="user",
            resource_id=user.id,
            outcome="SUCCEEDED",
            details={
                "auth_provider": "GOOGLE",
                "role_codes": ["CITIZEN"],
                "account_status": "ACTIVE",
            },
        )

    if user.account_status != "ACTIVE":
        audit_recorded = _audit_auth_event(
            request,
            actor_id=None,
            action="auth.google.login",
            resource_type="user",
            resource_id=user.id,
            outcome="FAILED",
            details={"auth_provider": "GOOGLE", "reason_code": "ACCOUNT_INACTIVE"},
        )
        request.session.clear()
        response = RedirectResponse(
            url="/login?auth_error=account_inactive",
            status_code=status.HTTP_303_SEE_OTHER,
        )
        response.headers["X-Audit-Event-Recorded"] = "true" if audit_recorded else "false"
        return response

    user.last_login_at = datetime.now(UTC)
    user.failed_login_attempts = 0
    user.login_locked_until = None
    user.session_version += 1
    session.commit()
    session.refresh(user)

    response = RedirectResponse(
        url="/citizen",
        status_code=status.HTTP_303_SEE_OTHER,
    )
    _set_auth_cookie(response, user)
    request.session.clear()
    login_audit_recorded = _audit_auth_event(
        request,
        actor_id=user.id,
        action="auth.google.login",
        resource_type="user",
        resource_id=user.id,
        outcome="SUCCEEDED",
        details={"auth_provider": "GOOGLE", "account_status": user.account_status},
    )
    response.headers["X-Audit-Event-Recorded"] = (
        "true" if account_audit_recorded and login_audit_recorded else "false"
    )
    login_rate_limiter.reset(f"google:{_client_ip(request)}")
    return response
