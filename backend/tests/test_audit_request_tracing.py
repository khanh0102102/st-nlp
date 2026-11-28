from __future__ import annotations

import json
import logging
import stat
from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy.orm import Session

import app.api.auth as auth_module
import app.api.attachments as attachments_module
import app.api.reports as reports_module
import app.infrastructure.audit as audit_module
from app.api.dependencies import get_current_user, get_db
from app.db.models import Report, ReportAttachment, User
from app.infrastructure.database import engine
from app.infrastructure.request_id import RequestIDMiddleware
from app.main import app, handle_unexpected_error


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


def _citizen(session: Session) -> User:
    user = User(
        email=f"audit-ci-{uuid4().hex}@example.test",
        display_name="Audit test citizen",
        role_codes=["CITIZEN"],
    )
    session.add(user)
    session.flush()
    return user


def _override_for_user(session: Session, user: User) -> dict:
    previous = app.dependency_overrides.copy()

    def override_db():
        yield session

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = lambda: user
    return previous


def _restore_overrides(previous: dict) -> None:
    app.dependency_overrides.clear()
    app.dependency_overrides.update(previous)


def _audit_settings(monkeypatch: pytest.MonkeyPatch, path) -> None:
    monkeypatch.setattr(
        audit_module,
        "get_settings",
        lambda: SimpleNamespace(audit_log_path=path),
    )


def _report_settings(monkeypatch: pytest.MonkeyPatch, uploads_dir=None) -> None:
    settings = lambda: SimpleNamespace(
        ml_service_url="",
        ml_internal_token=SecretStr("test-only-not-a-real-secret"),
        uploads_dir=uploads_dir,
    )
    monkeypatch.setattr(reports_module, "get_settings", settings)
    # Attachment lifecycle now owns its storage settings import independently.
    monkeypatch.setattr(attachments_module, "get_settings", settings)


def test_request_id_is_generated_propagated_and_client_value_is_ignored(
    caplog: pytest.LogCaptureFixture,
) -> None:
    probe = FastAPI()
    probe.add_middleware(RequestIDMiddleware)

    @probe.get("/probe")
    def inspect_request(request: Request):
        logging.getLogger("stnlp.test.request-id").info("request probe reached")
        return {"request_id": request.state.request_id}

    caplog.set_level(logging.INFO)
    with TestClient(probe) as client:
        first = client.get("/probe", headers={"X-Request-ID": "not-a-uuid"})
        first_id = first.headers["X-Request-ID"]
        second = client.get("/probe", headers={"X-Request-ID": first_id})

    assert UUID(first_id)
    assert first.json()["request_id"] == first_id
    assert UUID(second.headers["X-Request-ID"])
    assert second.json()["request_id"] == second.headers["X-Request-ID"]
    assert second.headers["X-Request-ID"] != first_id
    assert first_id in caplog.text
    assert second.headers["X-Request-ID"] in caplog.text


def test_request_id_is_preserved_on_unhandled_500_response() -> None:
    probe = FastAPI()
    probe.add_exception_handler(Exception, handle_unexpected_error)
    probe.add_middleware(RequestIDMiddleware)

    @probe.get("/explode")
    def explode():
        raise RuntimeError("private details must not enter the response")

    with TestClient(probe, raise_server_exceptions=False) as client:
        response = client.get("/explode", headers={"X-Request-ID": "attacker-value"})

    assert response.status_code == 500
    assert UUID(response.headers["X-Request-ID"])
    assert response.headers["X-Request-ID"] != "attacker-value"
    assert response.json() == {"detail": "Internal server error."}


def test_audit_append_has_required_fields_and_redacts_sensitive_values(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    audit_path = tmp_path / "audit" / "events.jsonl"
    _audit_settings(monkeypatch, audit_path)
    actor_id = uuid4()
    resource_id = uuid4()
    request_id = str(uuid4())

    audit_module.append_audit_event(
        actor_id=actor_id,
        action="report.submitted",
        resource_type="report",
        resource_id=resource_id,
        outcome="SUCCEEDED",
        request_id=request_id,
        details={
            "raw_content": "Citizens private report text",
            "password": "never-write-this",
            "access_token": "never-write-this-either",
            "client_secret": "secret-value",
            "category_code": "POTHOLE",
            "attachment_count": 2,
            "nested": {"api_secret": "nested-secret", "safe_flag": True},
        },
    )
    event = json.loads(audit_path.read_text(encoding="utf-8").splitlines()[0])

    assert stat.S_IMODE(audit_path.stat().st_mode) == 0o600
    assert set(event) == {
        "actor_id",
        "action",
        "resource_type",
        "resource_id",
        "timestamp",
        "outcome",
        "request_id",
        "details",
    }
    assert event["actor_id"] == str(actor_id)
    assert event["resource_id"] == str(resource_id)
    assert event["request_id"] == request_id
    assert datetime.fromisoformat(event["timestamp"]).utcoffset() == UTC.utcoffset(
        datetime.now(UTC)
    )
    assert event["details"]["category_code"] == "POTHOLE"
    assert event["details"]["attachment_count"] == 2
    assert event["details"]["nested"] == {"safe_flag": True}
    serialized = json.dumps(event)
    for secret in (
        "Citizens private report text",
        "never-write-this",
        "secret-value",
        "nested-secret",
    ):
        assert secret not in serialized


def test_audit_discards_invalid_client_request_id(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    audit_path = tmp_path / "events.jsonl"
    _audit_settings(monkeypatch, audit_path)

    audit_module.append_audit_event(
        actor_id=None,
        action="auth.failed",
        resource_type="authentication",
        resource_id="login",
        outcome="FAILED",
        request_id="client-controlled-invalid-value",
        details={"reason_code": "INVALID_CREDENTIALS"},
    )

    event = json.loads(audit_path.read_text(encoding="utf-8"))
    assert event["request_id"] is None


def test_audit_append_failure_is_visible_to_caller(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _audit_settings(monkeypatch, tmp_path / "events.jsonl")

    def fail_open(*args, **kwargs):
        raise PermissionError("audit sink is read-only")

    monkeypatch.setattr(audit_module.os, "open", fail_open)
    with pytest.raises(PermissionError, match="read-only"):
        audit_module.append_audit_event(
            actor_id=None,
            action="test.failure",
            resource_type="test",
            resource_id="resource-1",
            outcome="SUCCEEDED",
            request_id=str(uuid4()),
        )


def test_report_submission_audit_uses_response_request_id_and_hides_content(
    db_session: Session,
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    audit_path = tmp_path / "events.jsonl"
    _audit_settings(monkeypatch, audit_path)
    _report_settings(monkeypatch)
    citizen = _citizen(db_session)
    previous = _override_for_user(db_session, citizen)
    private_text = "Private description: broken street light at home."

    try:
        with TestClient(app) as client:
            response = client.post(
                "/api/v1/citizen/reports",
                json={"raw_content": private_text},
            )
    finally:
        _restore_overrides(previous)

    assert response.status_code == 201
    request_id = response.headers["X-Request-ID"]
    assert UUID(request_id)
    assert response.json()["meta"]["audit_event_recorded"] is True
    events = [json.loads(line) for line in audit_path.read_text(encoding="utf-8").splitlines()]
    report_event = next(event for event in events if event["action"] == "report.submitted")
    assert report_event["actor_id"] == str(citizen.id)
    assert report_event["request_id"] == request_id
    assert private_text not in json.dumps(report_event)


def test_report_endpoint_reports_audit_failure_without_losing_created_report(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    _report_settings(monkeypatch)
    monkeypatch.setattr(
        reports_module,
        "append_audit_event",
        lambda **kwargs: (_ for _ in ()).throw(OSError("disk unavailable")),
    )
    citizen = _citizen(db_session)
    previous = _override_for_user(db_session, citizen)

    try:
        with TestClient(app) as client:
            response = client.post(
                "/api/v1/citizen/reports",
                json={"raw_content": "A private pothole description."},
            )
    finally:
        _restore_overrides(previous)

    assert response.status_code == 201
    request_id = response.headers["X-Request-ID"]
    assert response.json()["meta"]["audit_event_recorded"] is False
    report_id = UUID(response.json()["data"]["id"])
    assert db_session.get(Report, report_id) is not None
    assert request_id in caplog.text


def test_report_history_is_only_readable_by_report_owner(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    owner = _citizen(db_session)
    stranger = _citizen(db_session)
    report = Report(user_id=owner.id, raw_content="Do not expose audit history.")
    db_session.add(report)
    db_session.flush()
    monkeypatch.setattr(
        reports_module,
        "read_resource_audit_events",
        lambda **kwargs: [
            {
                "action": "report.submitted",
                "timestamp": datetime.now(UTC).isoformat(),
                "details": {},
            }
        ],
    )

    previous = _override_for_user(db_session, owner)
    try:
        with TestClient(app) as client:
            allowed = client.get(f"/api/v1/citizen/reports/{report.id}/history")
        app.dependency_overrides[get_current_user] = lambda: stranger
        with TestClient(app) as client:
            denied = client.get(f"/api/v1/citizen/reports/{report.id}/history")
    finally:
        _restore_overrides(previous)

    assert allowed.status_code == 200
    assert allowed.json()["data"][0]["action"] == "report.submitted"
    assert denied.status_code == 404


def test_failed_staff_login_emits_failed_audit_event_with_request_id(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    audit_events: list[dict[str, object]] = []
    monkeypatch.setattr(
        auth_module,
        "append_audit_event",
        lambda **event: audit_events.append(event),
    )
    previous = app.dependency_overrides.copy()

    def empty_db():
        yield SimpleNamespace(scalar=lambda *args, **kwargs: None)

    app.dependency_overrides[get_db] = empty_db
    try:
        with TestClient(app) as client:
            response = client.post(
                "/api/v1/auth/staff/login",
                json={
                    "email": "not-a-real-account@example.test",
                    "password": "not-a-real-password",
                },
                headers={"Origin": "http://localhost:8080"},
            )
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(previous)

    assert response.status_code == 401
    assert len(audit_events) == 1
    event = audit_events[0]
    assert event["action"] == "auth.staff.login"
    assert event["outcome"] == "FAILED"
    assert event["request_id"] == response.headers["X-Request-ID"]
    assert "email" not in event["details"]
    assert "password" not in event["details"]


def test_attachment_delete_records_audit_after_storage_and_database_delete(
    db_session: Session,
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    audit_path = tmp_path / "audit" / "events.jsonl"
    _audit_settings(monkeypatch, audit_path)
    _report_settings(monkeypatch, uploads_dir=tmp_path / "uploads")
    uploads_dir = tmp_path / "uploads"
    uploads_dir.mkdir(parents=True)
    citizen = _citizen(db_session)
    report = Report(user_id=citizen.id, raw_content="Report with one attachment.")
    db_session.add(report)
    db_session.flush()

    storage_key = uuid4().hex
    target = uploads_dir / storage_key
    target.write_bytes(b"fake test image bytes")
    attachment = ReportAttachment(
        report_id=report.id,
        uploaded_by=citizen.id,
        storage_key=storage_key,
        original_filename="proof.png",
        verified_mime_type="image/png",
        file_size_bytes=21,
        checksum_sha256="0" * 64,
        upload_status="READY",
    )
    db_session.add(attachment)
    db_session.flush()
    attachment_id = attachment.id
    previous = _override_for_user(db_session, citizen)

    try:
        with TestClient(app) as client:
            response = client.delete(
                f"/api/v1/citizen/reports/{report.id}/attachments/{attachment_id}"
            )
    finally:
        _restore_overrides(previous)

    assert response.status_code == 200
    assert response.json()["meta"]["audit_event_recorded"] is True
    assert response.json()["meta"]["storage_cleanup"] == "SUCCEEDED"
    assert db_session.get(ReportAttachment, attachment_id) is None
    assert not target.exists()
    events = [json.loads(line) for line in audit_path.read_text(encoding="utf-8").splitlines()]
    delete_event = next(event for event in events if event["action"] == "report.attachment.deleted")
    assert delete_event["request_id"] == response.headers["X-Request-ID"]
    assert delete_event["details"]["attachment_id"] == str(attachment_id)
