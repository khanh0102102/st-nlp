from __future__ import annotations

import hashlib
import stat
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

import app.api.attachments as attachments_module
from app.api.dependencies import get_current_user, get_db
from app.core.sessions import SESSION_COOKIE_NAME, create_session_token
from app.db.models import Report, ReportAttachment, User
from app.infrastructure.database import SessionLocal, engine
from app.main import app

PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"valid-test-payload"
UPLOAD_URL = "/api/v1/citizen/reports/{report_id}/attachments"


@pytest.fixture
def db_session():
    """Keep normal endpoint commits inside a rollbackable PostgreSQL transaction."""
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
        email=f"attachment-{uuid4().hex}@example.test",
        display_name="Attachment test citizen",
        role_codes=["CITIZEN"],
    )
    session.add(user)
    session.flush()
    return user


def _report(session: Session, user: User) -> Report:
    report = Report(
        user_id=user.id,
        raw_content="Ảnh minh chứng cho phản ánh.",
        status="SUBMITTED",
    )
    session.add(report)
    session.flush()
    return report


def _attachment(
    session: Session,
    report: Report,
    *,
    content: bytes = PNG_BYTES,
    exists: bool = True,
    status_value: str = "READY",
) -> tuple[ReportAttachment, object | None]:
    storage_key = uuid4().hex
    row = ReportAttachment(
        report_id=report.id,
        uploaded_by=report.user_id,
        storage_key=storage_key,
        original_filename="proof.png",
        verified_mime_type="image/png",
        file_size_bytes=len(content),
        checksum_sha256=hashlib.sha256(content).hexdigest(),
        upload_status=status_value,
    )
    session.add(row)
    session.flush()
    return row, content if exists else None


def _runtime(monkeypatch: pytest.MonkeyPatch, tmp_path):
    storage = tmp_path / "private-uploads"
    audit_actions: list[str] = []

    def fake_audit(*args, **kwargs):
        audit_actions.append(kwargs["action"])
        return True

    monkeypatch.setattr(
        attachments_module,
        "get_settings",
        lambda: SimpleNamespace(uploads_dir=storage),
    )
    monkeypatch.setattr(attachments_module, "_audit", fake_audit)
    return storage, audit_actions


def _override_dependencies(session: Session, user: User):
    previous = app.dependency_overrides.copy()

    def override_db():
        yield session

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = lambda: user
    return previous


def _restore_dependencies(previous: dict) -> None:
    app.dependency_overrides.clear()
    app.dependency_overrides.update(previous)


def _upload(client: TestClient, report_id: UUID, *, filename="proof.png", content=PNG_BYTES):
    return client.post(
        UPLOAD_URL.format(report_id=report_id),
        files={"file": (filename, content, "image/png")},
    )


def test_upload_valid_image_persists_private_file_and_checksum(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    storage, audit = _runtime(monkeypatch, tmp_path)
    user = _citizen(db_session)
    report = _report(db_session, user)
    previous = _override_dependencies(db_session, user)
    try:
        with TestClient(app) as client:
            response = _upload(client, report.id, filename="../../nested/road photo.png")
    finally:
        _restore_dependencies(previous)

    assert response.status_code == 201
    body = response.json()
    assert body["data"]["filename"] == "road_photo.png"
    assert body["data"]["mime_type"] == "image/png"
    assert body["data"]["size_bytes"] == len(PNG_BYTES)
    assert "storage_key" not in response.text
    assert str(storage) not in response.text
    assert body["meta"]["audit_event_recorded"] is True
    row = db_session.scalar(
        select(ReportAttachment).where(ReportAttachment.report_id == report.id)
    )
    assert row is not None
    assert row.checksum_sha256 == hashlib.sha256(PNG_BYTES).hexdigest()
    saved = storage / row.storage_key
    assert saved.read_bytes() == PNG_BYTES
    assert stat.S_IMODE(saved.stat().st_mode) == 0o600
    assert stat.S_IMODE(storage.stat().st_mode) == 0o700
    assert audit == ["report.attachment.uploaded"]


def test_upload_rejects_fake_extension_and_mismatched_extension(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    _runtime(monkeypatch, tmp_path)
    user = _citizen(db_session)
    report = _report(db_session, user)
    previous = _override_dependencies(db_session, user)
    try:
        with TestClient(app) as client:
            fake = _upload(client, report.id, filename="not-an-image.jpg", content=b"plain text")
            mismatch = _upload(client, report.id, filename="png-renamed.jpg")
    finally:
        _restore_dependencies(previous)

    assert fake.status_code == 415
    assert mismatch.status_code == 415
    assert db_session.scalar(
        select(ReportAttachment.id).where(ReportAttachment.report_id == report.id)
    ) is None


def test_upload_rejects_file_over_10_mib(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    _runtime(monkeypatch, tmp_path)
    user = _citizen(db_session)
    report = _report(db_session, user)
    previous = _override_dependencies(db_session, user)
    oversized = PNG_BYTES + (b"x" * (10 * 1024 * 1024 + 1))
    try:
        with TestClient(app) as client:
            response = _upload(client, report.id, content=oversized)
    finally:
        _restore_dependencies(previous)

    assert response.status_code == 413


def test_upload_rejects_empty_and_unsupported_files(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    _runtime(monkeypatch, tmp_path)
    user = _citizen(db_session)
    report = _report(db_session, user)
    previous = _override_dependencies(db_session, user)
    try:
        with TestClient(app) as client:
            empty = _upload(client, report.id, content=b"")
            unsupported = _upload(
                client, report.id, filename="document.txt", content=b"ordinary text"
            )
    finally:
        _restore_dependencies(previous)

    assert empty.status_code == 422
    assert unsupported.status_code == 415


def test_upload_rejects_sixth_attachment(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    _runtime(monkeypatch, tmp_path)
    user = _citizen(db_session)
    report = _report(db_session, user)
    for _ in range(5):
        _attachment(db_session, report, status_value="READY")
    previous = _override_dependencies(db_session, user)
    try:
        with TestClient(app) as client:
            response = _upload(client, report.id)
    finally:
        _restore_dependencies(previous)

    assert response.status_code == 422
    assert "Maximum 5" in response.json()["detail"]


def test_citizen_cannot_download_another_citizens_attachment(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    storage, _ = _runtime(monkeypatch, tmp_path)
    owner = _citizen(db_session)
    stranger = _citizen(db_session)
    report = _report(db_session, owner)
    row, content = _attachment(db_session, report)
    storage.mkdir(parents=True, exist_ok=True)
    (storage / row.storage_key).write_bytes(content)
    previous = _override_dependencies(db_session, stranger)
    try:
        with TestClient(app) as client:
            response = client.get(
                f"/api/v1/citizen/reports/{report.id}/attachments/{row.id}"
            )
    finally:
        _restore_dependencies(previous)

    assert response.status_code == 404
    assert (storage / row.storage_key).read_bytes() == PNG_BYTES


def test_citizen_cannot_delete_another_citizens_attachment(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    storage, _ = _runtime(monkeypatch, tmp_path)
    owner = _citizen(db_session)
    stranger = _citizen(db_session)
    report = _report(db_session, owner)
    row, content = _attachment(db_session, report)
    storage.mkdir(parents=True, exist_ok=True)
    (storage / row.storage_key).write_bytes(content)
    previous = _override_dependencies(db_session, stranger)
    try:
        with TestClient(app) as client:
            response = client.delete(
                f"/api/v1/citizen/reports/{report.id}/attachments/{row.id}"
            )
    finally:
        _restore_dependencies(previous)

    assert response.status_code == 404
    assert db_session.get(ReportAttachment, row.id) is not None
    assert (storage / row.storage_key).read_bytes() == PNG_BYTES


def test_owner_can_download_and_download_is_audited(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    storage, audit = _runtime(monkeypatch, tmp_path)
    user = _citizen(db_session)
    report = _report(db_session, user)
    row, content = _attachment(db_session, report)
    storage.mkdir(parents=True, exist_ok=True)
    (storage / row.storage_key).write_bytes(content)
    previous = _override_dependencies(db_session, user)
    try:
        with TestClient(app) as client:
            response = client.get(
                f"/api/v1/citizen/reports/{report.id}/attachments/{row.id}"
            )
    finally:
        _restore_dependencies(previous)

    assert response.status_code == 200
    assert response.content == PNG_BYTES
    assert response.headers["cache-control"] == "private, no-store, max-age=0"
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["x-audit-event-recorded"] == "true"
    assert audit == ["report.attachment.downloaded"]


def test_owner_can_delete_file_and_metadata_with_audit(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    storage, audit = _runtime(monkeypatch, tmp_path)
    user = _citizen(db_session)
    report = _report(db_session, user)
    row, content = _attachment(db_session, report)
    storage.mkdir(parents=True, exist_ok=True)
    target = storage / row.storage_key
    target.write_bytes(content)
    previous = _override_dependencies(db_session, user)
    try:
        with TestClient(app) as client:
            response = client.delete(
                f"/api/v1/citizen/reports/{report.id}/attachments/{row.id}"
            )
    finally:
        _restore_dependencies(previous)

    assert response.status_code == 200
    assert response.json()["data"]["deleted"] is True
    assert response.json()["meta"]["storage_cleanup"] == "SUCCEEDED"
    assert db_session.get(ReportAttachment, row.id) is None
    assert not target.exists()
    assert audit == ["report.attachment.deleted"]


def test_database_delete_commit_failure_restores_file_and_metadata(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    storage, _ = _runtime(monkeypatch, tmp_path)
    user = _citizen(db_session)
    report = _report(db_session, user)
    row, content = _attachment(db_session, report)
    storage.mkdir(parents=True, exist_ok=True)
    target = storage / row.storage_key
    target.write_bytes(content)
    # Persist fixture rows into the outer rollbackable transaction before
    # simulating a failed request transaction; rollback must not erase fixtures.
    db_session.commit()
    previous = _override_dependencies(db_session, user)
    real_commit = Session.commit

    def fail_attachment_delete(session: Session) -> None:
        if any(isinstance(item, ReportAttachment) for item in session.deleted):
            raise RuntimeError("simulated PostgreSQL delete commit failure")
        real_commit(session)

    monkeypatch.setattr(Session, "commit", fail_attachment_delete)
    try:
        with TestClient(app) as client:
            response = client.delete(
                f"/api/v1/citizen/reports/{report.id}/attachments/{row.id}"
            )
    finally:
        _restore_dependencies(previous)

    assert response.status_code == 503
    assert db_session.get(ReportAttachment, row.id) is not None
    assert target.read_bytes() == PNG_BYTES
    assert not list(storage.glob(".delete-*.pending"))



def test_download_missing_storage_file_cleans_stale_metadata(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    _runtime(monkeypatch, tmp_path)
    user = _citizen(db_session)
    report = _report(db_session, user)
    row, _ = _attachment(db_session, report, exists=False)
    previous = _override_dependencies(db_session, user)
    try:
        with TestClient(app) as client:
            response = client.get(
                f"/api/v1/citizen/reports/{report.id}/attachments/{row.id}"
            )
    finally:
        _restore_dependencies(previous)

    assert response.status_code == 404
    assert db_session.get(ReportAttachment, row.id) is None


def test_database_commit_failure_removes_written_file(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    storage, _ = _runtime(monkeypatch, tmp_path)
    user = _citizen(db_session)
    report = _report(db_session, user)
    previous = _override_dependencies(db_session, user)
    real_commit = Session.commit

    def fail_attachment_commit(session: Session) -> None:
        if any(isinstance(item, ReportAttachment) for item in session.new):
            raise RuntimeError("simulated PostgreSQL commit failure")
        real_commit(session)

    monkeypatch.setattr(Session, "commit", fail_attachment_commit)
    try:
        with TestClient(app) as client:
            response = _upload(client, report.id)
    finally:
        _restore_dependencies(previous)

    assert response.status_code == 503
    assert list(storage.iterdir()) == []
    assert db_session.scalar(
        select(ReportAttachment.id).where(ReportAttachment.report_id == report.id)
    ) is None


def test_only_staff_with_attachment_permission_can_download(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    storage, audit = _runtime(monkeypatch, tmp_path)
    owner = _citizen(db_session)
    staff = User(
        email=f"attachment-staff-{uuid4().hex}@example.test",
        display_name="Attachment receiver",
        role_codes=["RECEIVER"],
    )
    denied = _citizen(db_session)
    db_session.add(staff)
    db_session.flush()
    report = _report(db_session, owner)
    row, content = _attachment(db_session, report)
    storage.mkdir(parents=True, exist_ok=True)
    (storage / row.storage_key).write_bytes(content)

    previous = _override_dependencies(db_session, denied)
    try:
        with TestClient(app) as client:
            forbidden = client.get(
                f"/api/v1/admin/reports/{report.id}/attachments/{row.id}"
            )
    finally:
        _restore_dependencies(previous)

    assert forbidden.status_code == 403

    previous = _override_dependencies(db_session, staff)
    original_permission = attachments_module.has_permission
    monkeypatch.setattr(attachments_module, "has_permission", lambda *_: False)
    try:
        with TestClient(app) as client:
            denied_by_policy = client.get(
                f"/api/v1/admin/reports/{report.id}/attachments/{row.id}"
            )
    finally:
        _restore_dependencies(previous)
    assert denied_by_policy.status_code == 403

    monkeypatch.setattr(attachments_module, "has_permission", original_permission)
    previous = _override_dependencies(db_session, staff)
    try:
        with TestClient(app) as client:
            allowed = client.get(
                f"/api/v1/admin/reports/{report.id}/attachments/{row.id}"
            )
    finally:
        _restore_dependencies(previous)

    assert allowed.status_code == 200
    assert allowed.content == PNG_BYTES
    assert audit == ["report.attachment.downloaded"]


def test_concurrent_uploads_cannot_race_past_five_file_limit(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    """Use independent PostgreSQL sessions to exercise the real row lock."""
    storage, _ = _runtime(monkeypatch, tmp_path)
    barrier = Barrier(2)
    original_owned_report = attachments_module._owned_report

    def synchronize_before_report_lock(session, report_id, user_id, *, lock=False):
        barrier.wait(timeout=10)
        return original_owned_report(session, report_id, user_id, lock=lock)

    monkeypatch.setattr(attachments_module, "_owned_report", synchronize_before_report_lock)

    with SessionLocal() as setup:
        user = User(
            email=f"attachment-race-{uuid4().hex}@example.test",
            display_name="Concurrent uploader",
            role_codes=["CITIZEN"],
        )
        setup.add(user)
        setup.flush()
        report = _report(setup, user)
        for _ in range(4):
            _attachment(setup, report, status_value="READY")
        setup.commit()
        user_id, report_id = user.id, report.id

    principal = User(
        id=user_id,
        role_codes=["CITIZEN"],
        account_status="ACTIVE",
    )
    previous = app.dependency_overrides.copy()

    def independent_db():
        db = SessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = independent_db
    app.dependency_overrides[get_current_user] = lambda: principal

    def make_request():
        with TestClient(app) as client:
            return _upload(client, report_id)

    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            first, second = list(pool.map(lambda _: make_request(), range(2)))
    finally:
        _restore_dependencies(previous)

    assert sorted([first.status_code, second.status_code]) == [201, 422]
    with SessionLocal() as verify:
        rows = verify.scalars(
            select(ReportAttachment).where(ReportAttachment.report_id == report_id)
        ).all()
        assert len(rows) == 5
        uploaded = next(
            (row for row in rows if (storage / row.storage_key).is_file()),
            None,
        )
        if uploaded is not None:
            (storage / uploaded.storage_key).unlink(missing_ok=True)
        for row in rows:
            verify.delete(row)
        # ReportAttachment has no ORM relationship collection; flush child
        # deletes explicitly before deleting the referenced report.
        verify.flush()
        verify.delete(verify.get(Report, report_id))
        verify.flush()
        verify.delete(verify.get(User, user_id))
        verify.commit()


def test_citizen_cannot_upload_to_another_citizens_report(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    _runtime(monkeypatch, tmp_path)
    owner = _citizen(db_session)
    stranger = _citizen(db_session)
    report = _report(db_session, owner)
    previous = _override_dependencies(db_session, stranger)
    try:
        with TestClient(app) as client:
            response = _upload(client, report.id)
    finally:
        _restore_dependencies(previous)

    assert response.status_code == 404
    assert db_session.scalar(
        select(ReportAttachment.id).where(ReportAttachment.report_id == report.id)
    ) is None


def test_download_checksum_mismatch_disables_attachment(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    storage, _ = _runtime(monkeypatch, tmp_path)
    user = _citizen(db_session)
    report = _report(db_session, user)
    row, _ = _attachment(db_session, report)
    storage.mkdir(parents=True, exist_ok=True)
    tampered = PNG_BYTES.replace(b"valid", b"xxxxx")
    assert len(tampered) == row.file_size_bytes
    (storage / row.storage_key).write_bytes(tampered)
    previous = _override_dependencies(db_session, user)
    try:
        with TestClient(app) as client:
            response = client.get(
                f"/api/v1/citizen/reports/{report.id}/attachments/{row.id}"
            )
    finally:
        _restore_dependencies(previous)

    assert response.status_code == 409
    db_session.refresh(row)
    assert row.upload_status == "FAILED"


def test_invalid_storage_key_cannot_escape_private_root(tmp_path) -> None:
    from fastapi import HTTPException

    root = tmp_path / "private"
    root.mkdir()
    with pytest.raises(HTTPException) as exc:
        attachments_module._storage_target(root, "../../outside")
    assert exc.value.status_code == 404


def test_citizen_cannot_use_attachment_id_from_another_report_even_when_both_reports_are_owned(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    storage, audit = _runtime(monkeypatch, tmp_path)
    user = _citizen(db_session)
    requested_report = _report(db_session, user)
    attachment_report = _report(db_session, user)
    row, content = _attachment(db_session, attachment_report)
    storage.mkdir(parents=True, exist_ok=True)
    target = storage / row.storage_key
    target.write_bytes(content)
    previous = _override_dependencies(db_session, user)
    try:
        with TestClient(app) as client:
            response = client.get(
                f"/api/v1/citizen/reports/{requested_report.id}/attachments/{row.id}"
            )
    finally:
        _restore_dependencies(previous)

    assert response.status_code == 404
    assert target.read_bytes() == PNG_BYTES
    assert audit == []


def test_citizen_attachment_download_returns_404_for_unknown_attachment(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    _runtime(monkeypatch, tmp_path)
    user = _citizen(db_session)
    report = _report(db_session, user)
    previous = _override_dependencies(db_session, user)
    try:
        with TestClient(app) as client:
            response = client.get(
                f"/api/v1/citizen/reports/{report.id}/attachments/{uuid4()}"
            )
    finally:
        _restore_dependencies(previous)

    assert response.status_code == 404


def test_citizen_attachment_download_requires_active_citizen_session(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    _runtime(monkeypatch, tmp_path)
    user = _citizen(db_session)
    report = _report(db_session, user)
    previous = app.dependency_overrides.copy()
    # Do not override get_current_user: the request has no authenticated session cookie.
    app.dependency_overrides[get_db] = lambda: db_session
    try:
        with TestClient(app) as client:
            response = client.get(
                f"/api/v1/citizen/reports/{report.id}/attachments/{uuid4()}"
            )
    finally:
        _restore_dependencies(previous)

    assert response.status_code == 401


def test_non_citizen_role_cannot_download_citizen_attachment(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    _runtime(monkeypatch, tmp_path)
    owner = _citizen(db_session)
    receiver = User(
        email=f"attachment-non-citizen-{uuid4().hex}@example.test",
        display_name="Receiver",
        role_codes=["RECEIVER"],
    )
    db_session.add(receiver)
    db_session.flush()
    report = _report(db_session, owner)
    previous = _override_dependencies(db_session, receiver)
    try:
        with TestClient(app) as client:
            response = client.get(
                f"/api/v1/citizen/reports/{report.id}/attachments/{uuid4()}"
            )
    finally:
        _restore_dependencies(previous)

    assert response.status_code == 403


def test_attachment_download_rejects_revoked_citizen_session(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    _runtime(monkeypatch, tmp_path)
    user = _citizen(db_session)
    report = _report(db_session, user)
    stale_token = create_session_token(user.id, user.session_version)

    # Session rotation/revocation increments the persisted version. The old
    # signed cookie remains cryptographically valid but must no longer authorize
    # access to this private attachment endpoint.
    user.session_version += 1
    db_session.flush()

    previous = app.dependency_overrides.copy()

    def override_db():
        yield db_session

    app.dependency_overrides[get_db] = override_db
    try:
        with TestClient(app, base_url="https://testserver") as client:
            response = client.get(
                f"/api/v1/citizen/reports/{report.id}/attachments/{uuid4()}",
                cookies={SESSION_COOKIE_NAME: stale_token},
            )
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(previous)

    assert response.status_code == 401



def test_staff_attachment_download_rejects_attachment_from_different_report(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    storage, audit = _runtime(monkeypatch, tmp_path)
    owner = _citizen(db_session)
    staff = User(
        email=f"attachment-staff-idor-{uuid4().hex}@example.test",
        display_name="Attachment receiver",
        role_codes=["RECEIVER"],
    )
    db_session.add(staff)
    db_session.flush()
    report_with_attachment = _report(db_session, owner)
    different_report = _report(db_session, owner)
    row, content = _attachment(db_session, report_with_attachment)
    storage.mkdir(parents=True, exist_ok=True)
    target = storage / row.storage_key
    target.write_bytes(content)

    previous = _override_dependencies(db_session, staff)
    try:
        with TestClient(app) as client:
            response = client.get(
                f"/api/v1/admin/reports/{different_report.id}/attachments/{row.id}"
            )
    finally:
        _restore_dependencies(previous)

    assert response.status_code == 404
    assert target.read_bytes() == PNG_BYTES
    assert audit == []
