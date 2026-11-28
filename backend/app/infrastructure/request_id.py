from __future__ import annotations

import logging
from contextvars import ContextVar
from uuid import uuid4

from starlette.types import ASGIApp, Message, Receive, Scope, Send

REQUEST_ID_HEADER = b"x-request-id"
_request_id_context: ContextVar[str | None] = ContextVar(
    "stnlp_request_id",
    default=None,
)


def current_request_id() -> str | None:
    return _request_id_context.get()


def install_request_id_log_record_factory() -> None:
    """Attach the active request ID to every log record and rendered log message."""
    current_factory = logging.getLogRecordFactory()
    if getattr(current_factory, "_stnlp_request_id_factory", False):
        return

    def record_factory(*args, **kwargs):
        record = current_factory(*args, **kwargs)
        request_id = _request_id_context.get()
        record.request_id = request_id or "-"
        if request_id:
            try:
                message = record.getMessage()
                if "request_id=" not in message:
                    record.msg = f"{message} request_id={request_id}"
                    record.args = ()
            except Exception:
                # Logging must never break the request path.
                pass
        return record

    record_factory._stnlp_request_id_factory = True
    logging.setLogRecordFactory(record_factory)


class RequestIDMiddleware:
    """Generate a server-owned UUID for each HTTP request and propagate it."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app
        install_request_id_log_record_factory()
        self.logger = logging.getLogger(__name__)

    async def __call__(
        self,
        scope: Scope,
        receive: Receive,
        send: Send,
    ) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        # Never reuse X-Request-ID supplied by a client. A server-generated UUID
        # guarantees uniqueness within this application instance and prevents
        # malformed or attacker-controlled values entering logs/audit records.
        request_id = str(uuid4())
        scope.setdefault("state", {})["request_id"] = request_id
        context_token = _request_id_context.set(request_id)

        async def send_with_request_id(message: Message) -> None:
            if message["type"] == "http.response.start":
                response_message = dict(message)
                headers = [
                    (key, value)
                    for key, value in message.get("headers", [])
                    if key.lower() != REQUEST_ID_HEADER
                ]
                headers.append((REQUEST_ID_HEADER, request_id.encode("ascii")))
                response_message["headers"] = headers
                await send(response_message)
                return
            await send(message)

        try:
            await self.app(scope, receive, send_with_request_id)
        except Exception as exc:
            # Avoid logging exception text: database/client exceptions can contain
            # bound parameters or user-submitted data. The type and request ID are
            # sufficient for correlation while preserving the sensitive-data rule.
            self.logger.error(
                "Unhandled ASGI request failure exception_type=%s method=%s path=%s",
                type(exc).__name__,
                scope.get("method"),
                scope.get("path"),
            )
            raise
        finally:
            _request_id_context.reset(context_token)
