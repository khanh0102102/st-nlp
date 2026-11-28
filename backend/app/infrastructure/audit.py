from __future__ import annotations

import json
import math
import os

try:
    import fcntl
except ImportError:  # pragma: no cover - local Docker baseline is POSIX
    fcntl = None
import re
from datetime import UTC, datetime
from pathlib import Path
from threading import Lock
from typing import Any
from uuid import UUID

from app.core.config import get_settings

_write_lock = Lock()
_REQUEST_ID_RE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$",
    re.IGNORECASE,
)
_SENSITIVE_KEY_PARTS = (
    "raw", "content", "text", "password", "passwd", "token", "secret",
    "cookie", "authorization", "credential", "session", "email", "phone",
    "address", "avatar", "image", "photo", "payload", "prompt", "response",
    "note", "query", "body", "url", "uri", "path", "filename", "storagekey",
    "filecontent", "filebytes", "binary", "blob", "privatekey", "apikey",
    "authcode", "oauthcode",
)
_EMAIL_RE = re.compile(r"[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}", re.IGNORECASE)
_BEARER_RE = re.compile(r"\bBearer\s+\S+", re.IGNORECASE)
_JWT_RE = re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b")


def _safe_request_id(value: str | None) -> str | None:
    if not isinstance(value, str) or not _REQUEST_ID_RE.fullmatch(value):
        return None
    try:
        return str(UUID(value))
    except ValueError:
        return None


def _sensitive_key(key: str) -> bool:
    normalized = re.sub(r"[^a-z0-9]", "", key.casefold())
    return any(part in normalized for part in _SENSITIVE_KEY_PARTS)


def _sanitize_value(value: Any, *, depth: int = 0) -> Any:
    """Keep bounded JSON metadata and discard untrusted or content-bearing values."""
    if depth > 4:
        return None
    if isinstance(value, dict):
        sanitized: dict[str, Any] = {}
        for key, item in value.items():
            if not isinstance(key, str) or _sensitive_key(key):
                continue
            cleaned = _sanitize_value(item, depth=depth + 1)
            if cleaned is not None:
                sanitized[key[:80]] = cleaned
        return sanitized
    if isinstance(value, (list, tuple)):
        cleaned_items = [
            item for item in (
                _sanitize_value(entry, depth=depth + 1) for entry in value[:100]
            ) if item is not None
        ]
        return cleaned_items
    if isinstance(value, str):
        text = value.strip()
        if len(text) > 160 or _EMAIL_RE.search(text) or _BEARER_RE.search(text) or _JWT_RE.search(text):
            return None
        return text
    if value is None or isinstance(value, (bool, int)):
        return value
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    return None


def append_audit_event(
    *,
    actor_id: UUID | None,
    action: str,
    resource_type: str,
    resource_id: UUID | str,
    outcome: str,
    request_id: str | None,
    details: dict[str, Any] | None = None,
) -> None:
    """Append one minimal local JSONL event. This is not a production tamper-proof sink."""
    if not action or not resource_type or not outcome:
        raise ValueError("Audit action, resource_type and outcome are required.")

    safe_resource_id = str(resource_id)
    if not safe_resource_id or len(safe_resource_id) > 128 or "\n" in safe_resource_id:
        raise ValueError("Invalid audit resource_id.")

    sanitized_details = _sanitize_value(details or {})
    payload = {
        "actor_id": str(actor_id) if actor_id else None,
        "action": action[:100],
        "resource_type": resource_type[:80],
        "resource_id": safe_resource_id,
        "timestamp": datetime.now(UTC).isoformat(),
        "outcome": outcome[:40],
        "request_id": _safe_request_id(request_id),
        "details": sanitized_details if isinstance(sanitized_details, dict) else {},
    }
    encoded = (
        json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n"
    ).encode("utf-8")
    path: Path = get_settings().audit_log_path
    path.parent.mkdir(parents=True, exist_ok=True)

    flags = os.O_WRONLY | os.O_CREAT | os.O_APPEND
    if hasattr(os, "O_NOFOLLOW"):
        flags |= os.O_NOFOLLOW
    with _write_lock:
        fd = os.open(path, flags, 0o600)
        locked = False
        try:
            # The named volume can be shared by API workers and the ML trainer.
            # flock prevents multiple processes from interleaving a JSONL line.
            if fcntl is not None:
                fcntl.flock(fd, fcntl.LOCK_EX)
                locked = True
            os.fchmod(fd, 0o600)
            remaining = memoryview(encoded)
            while remaining:
                written = os.write(fd, remaining)
                if written <= 0:
                    raise OSError("Audit sink write returned no progress.")
                remaining = remaining[written:]
        finally:
            try:
                if locked and fcntl is not None:
                    fcntl.flock(fd, fcntl.LOCK_UN)
            finally:
                os.close(fd)


def read_resource_audit_events(
    *,
    resource_type: str,
    resource_id: UUID,
    limit: int = 100,
) -> list[dict[str, Any]]:
    """Read a bounded resource history; authorization must be enforced by the caller."""
    path: Path = get_settings().audit_log_path
    safe_limit = max(1, min(int(limit), 500))
    events: list[dict[str, Any]] = []
    try:
        stream = path.open("r", encoding="utf-8")
    except FileNotFoundError:
        return []
    # Permission and I/O errors deliberately propagate to the API caller so it
    # can return an explicit audit-read failure instead of an empty fake history.
    with stream:
        locked = False
        try:
            if fcntl is not None:
                fcntl.flock(stream.fileno(), fcntl.LOCK_SH)
                locked = True
            for line in stream:
                try:
                    event = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if (
                    event.get("resource_type") == resource_type
                    and event.get("resource_id") == str(resource_id)
                ):
                    events.append(event)
        finally:
            if locked and fcntl is not None:
                fcntl.flock(stream.fileno(), fcntl.LOCK_UN)
    return events[-safe_limit:]
