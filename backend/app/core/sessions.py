from __future__ import annotations

import secrets
from uuid import UUID

from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer

from app.core.config import get_settings

SESSION_COOKIE_NAME = "stnlp_session"
CSRF_COOKIE_NAME = "stnlp_csrf"
SESSION_MAX_AGE_SECONDS = 8 * 60 * 60
CSRF_MAX_AGE_SECONDS = 60 * 60


def _serializer(salt: str) -> URLSafeTimedSerializer:
    return URLSafeTimedSerializer(
        get_settings().secret_key.get_secret_value(), salt=salt
    )


def create_session_token(user_id: UUID, session_version: int = 1) -> str:
    if session_version < 1:
        raise ValueError("session_version must be positive.")
    return _serializer("stnlp-auth-session").dumps(
        {
            "sub": str(user_id),
            "ver": session_version,
            "nonce": secrets.token_urlsafe(32),
        }
    )


def read_session_identity(
    token: str,
    *,
    max_age_seconds: int | None = None,
) -> tuple[UUID, int] | None:
    try:
        payload = _serializer("stnlp-auth-session").loads(
            token,
            max_age=(
                SESSION_MAX_AGE_SECONDS
                if max_age_seconds is None
                else max_age_seconds
            ),
        )
        user_id = UUID(payload["sub"])
        version = payload["ver"]
        if isinstance(version, bool) or not isinstance(version, int) or version < 1:
            return None
        return user_id, version
    except (BadSignature, SignatureExpired, KeyError, ValueError, TypeError):
        return None


def read_session_token(token: str) -> UUID | None:
    """Compatibility helper for middleware that only needs the signed subject."""
    identity = read_session_identity(token)
    return identity[0] if identity else None


def create_csrf_token(user_id: UUID, session_version: int = 1) -> str:
    if session_version < 1:
        raise ValueError("session_version must be positive.")
    return _serializer("stnlp-csrf").dumps(
        {
            "sub": str(user_id),
            "ver": session_version,
            "nonce": secrets.token_urlsafe(32),
        }
    )


def validate_csrf_token(
    user_id: UUID,
    token: str,
    session_version: int | None = None,
) -> bool:
    try:
        payload = _serializer("stnlp-csrf").loads(
            token, max_age=CSRF_MAX_AGE_SECONDS
        )
    except (BadSignature, SignatureExpired, KeyError, ValueError, TypeError):
        return False
    if payload.get("sub") != str(user_id):
        return False
    token_version = payload.get("ver")
    if isinstance(token_version, bool) or not isinstance(token_version, int):
        return False
    return session_version is None or token_version == session_version
