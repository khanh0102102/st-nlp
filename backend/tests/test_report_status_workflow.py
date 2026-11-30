from __future__ import annotations

from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user, get_db
from app.db.models import Report, User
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
        email=f"status-workflow-{role.lower()}-{uuid4().hex}@example.test",
        display_name=f"{role.title()} workflow tester",
        role_codes=[role],
        account_status="ACTIVE",
    )
    session.add(user)
    session.flush()
    return user


def _report(session: Session, owner: User, status_value: str) -> Report:
    report = Report(
        user_id=owner.id,
        raw_content=f"Workflow scenario {status_value} {uuid4().hex}",
        status=status_value,
    )
    session.add(report)
    session.flush()
    return report


def _override(session: Session, principal: User):
    previous = app.dependency_overrides.copy()

    def override_db():
        yield session

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = lambda: principal
    return previous


def _restore(previous: dict) -> None:
    app.dependency_overrides.clear()
    app.dependency_overrides.update(previous)


def test_backend_workflow_matrix_and_optimistic_status_conflict(
    db_session: Session,
) -> None:
    citizen = _user(db_session, "CITIZEN")
    receiver = _user(db_session, "RECEIVER")
    admin = _user(db_session, "ADMIN")

    submitted = _report(db_session, citizen, "SUBMITTED")
    under_review = _report(db_session, citizen, "UNDER_REVIEW")
    in_progress = _report(db_session, citizen, "IN_PROGRESS")
    resolved_for_receiver = _report(db_session, citizen, "RESOLVED")
    resolved_for_admin = _report(db_session, citizen, "RESOLVED")
    rejected = _report(db_session, citizen, "REJECTED")
    closed = _report(db_session, citizen, "CLOSED")

    previous = _override(db_session, receiver)
    try:
        with TestClient(app) as client:
            first = client.patch(
                f"/api/v1/admin/reports/{submitted.id}/status",
                json={"status": "UNDER_REVIEW", "expected_status": "SUBMITTED"},
            )
            stale = client.patch(
                f"/api/v1/admin/reports/{submitted.id}/status",
                json={"status": "REJECTED", "expected_status": "SUBMITTED"},
            )
            second = client.patch(
                f"/api/v1/admin/reports/{under_review.id}/status",
                json={"status": "IN_PROGRESS", "expected_status": "UNDER_REVIEW"},
            )
            third = client.patch(
                f"/api/v1/admin/reports/{in_progress.id}/status",
                json={"status": "RESOLVED", "expected_status": "IN_PROGRESS"},
            )
            receiver_reopen = client.patch(
                f"/api/v1/admin/reports/{resolved_for_receiver.id}/status",
                json={"status": "IN_PROGRESS", "expected_status": "RESOLVED"},
            )
            reject_to_closed = client.patch(
                f"/api/v1/admin/reports/{rejected.id}/status",
                json={"status": "CLOSED", "expected_status": "REJECTED"},
            )
            closed_transition = client.patch(
                f"/api/v1/admin/reports/{closed.id}/status",
                json={"status": "RESOLVED", "expected_status": "CLOSED"},
            )
            illegal_transition = client.patch(
                f"/api/v1/admin/reports/{under_review.id}/status",
                json={"status": "CLOSED", "expected_status": "IN_PROGRESS"},
            )
            missing_precondition = client.patch(
                f"/api/v1/admin/reports/{closed.id}/status",
                json={"status": "CLOSED"},
            )
    finally:
        _restore(previous)

    assert first.status_code == 200
    assert first.json()["data"]["from_status"] == "SUBMITTED"
    assert first.json()["data"]["status"] == "UNDER_REVIEW"
    assert stale.status_code == 409
    assert second.status_code == 200
    assert third.status_code == 200
    assert receiver_reopen.status_code == 403
    assert reject_to_closed.status_code == 200
    assert closed_transition.status_code == 409
    assert illegal_transition.status_code == 409
    assert missing_precondition.status_code == 422

    db_session.refresh(submitted)
    db_session.refresh(resolved_for_receiver)
    assert submitted.status == "UNDER_REVIEW"
    assert resolved_for_receiver.status == "RESOLVED"

    previous = _override(db_session, admin)
    try:
        with TestClient(app) as client:
            admin_reopen = client.patch(
                f"/api/v1/admin/reports/{resolved_for_admin.id}/status",
                json={"status": "IN_PROGRESS", "expected_status": "RESOLVED"},
            )
    finally:
        _restore(previous)

    assert admin_reopen.status_code == 200
    db_session.refresh(resolved_for_admin)
    assert resolved_for_admin.status == "IN_PROGRESS"

    previous = _override(db_session, citizen)
    try:
        with TestClient(app) as client:
            citizen_attempt = client.patch(
                f"/api/v1/admin/reports/{submitted.id}/status",
                json={"status": "REJECTED", "expected_status": "UNDER_REVIEW"},
            )
    finally:
        _restore(previous)

    assert citizen_attempt.status_code == 403
    db_session.refresh(submitted)
    assert submitted.status == "UNDER_REVIEW"


def test_status_transaction_failure_rolls_back_the_transition(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    setup = Session(engine, autoflush=False, expire_on_commit=False)
    receiver = _user(setup, "RECEIVER")
    report = _report(setup, receiver, "SUBMITTED")
    setup.commit()
    receiver_id = receiver.id
    report_id = report.id
    setup.close()

    request_session = Session(engine, autoflush=False, expire_on_commit=False)

    def fail_commit() -> None:
        raise RuntimeError("simulated status transaction failure")

    monkeypatch.setattr(request_session, "commit", fail_commit)
    previous = _override(request_session, receiver)
    try:
        with TestClient(app, raise_server_exceptions=False) as client:
            response = client.patch(
                f"/api/v1/admin/reports/{report_id}/status",
                json={"status": "UNDER_REVIEW", "expected_status": "SUBMITTED"},
            )
    finally:
        _restore(previous)
        request_session.close()

    try:
        assert response.status_code == 500
        with Session(engine) as verify:
            stored = verify.get(Report, report_id)
            assert stored is not None
            assert stored.status == "SUBMITTED"
    finally:
        with Session(engine) as cleanup:
            cleanup.execute(delete(Report).where(Report.id == report_id))
            cleanup.execute(delete(User).where(User.id == receiver_id))
            cleanup.commit()
