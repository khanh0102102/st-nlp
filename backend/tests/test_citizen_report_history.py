from __future__ import annotations

from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, text
from sqlalchemy.orm import Session

import app.api.reports as reports_module
from app.api.dependencies import get_current_user, get_db
from app.db.models import (
    IncidentCategory,
    Prediction,
    PredictionReview,
    PreprocessingRun,
    Report,
    User,
)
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
        email=f"citizen-history-{role.lower()}-{uuid4().hex}@example.test",
        display_name="Report history test",
        role_codes=[role],
    )
    session.add(user)
    session.flush()
    return user


def _report(session: Session, user: User, content: str = "Nội dung phản ánh kiểm thử.") -> Report:
    report = Report(user_id=user.id, raw_content=content, status="SUBMITTED")
    session.add(report)
    session.flush()

    preprocessing = PreprocessingRun(
        report_id=report.id,
        preprocessing_version="test-skip-v1",
        pipeline_name="test-not-run",
        processing_status="SKIPPED",
    )
    session.add(preprocessing)
    session.flush()

    prediction = Prediction(
        report_id=report.id,
        preprocessing_run_id=preprocessing.id,
        inference_status="INFERENCE_FAILED",
        predicted_category_id=None,
        confidence_value=None,
        confidence_type=None,
        needs_review=True,
        error_code="ML_SERVICE_NOT_CONFIGURED",
    )
    session.add(prediction)
    session.flush()
    return report


def _set_reviewed_category(
    session: Session,
    report: Report,
    prediction: Prediction,
    receiver: User,
    category: IncidentCategory,
) -> None:
    review = PredictionReview(
        report_id=report.id,
        prediction_id=prediction.id,
        reviewer_id=receiver.id,
        previous_category_id=None,
        selected_category_id=category.id,
        action_code="CORRECTED",
        note="Ghi chú nội bộ không được công khai.",
    )
    session.add(review)
    session.flush()
    session.execute(
        text("SELECT set_config('stnlp.current_review_id', :review_id, true)"),
        {"review_id": str(review.id)},
    )
    report.final_category_id = category.id
    session.flush()


def _override(session: Session, user: User) -> dict:
    previous = app.dependency_overrides.copy()

    def override_db():
        yield session

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = lambda: user
    return previous


def _restore(previous: dict) -> None:
    app.dependency_overrides.clear()
    app.dependency_overrides.update(previous)


def test_citizen_report_list_is_paginated_and_includes_only_reviewed_final_category(
    db_session: Session,
) -> None:
    citizen = _user(db_session, "CITIZEN")
    receiver = _user(db_session, "RECEIVER")
    category = db_session.scalar(
        select(IncidentCategory).where(IncidentCategory.is_active.is_(True))
        .order_by(IncidentCategory.sort_order)
    )
    assert category is not None

    reviewed_report = _report(db_session, citizen, "Phản ánh đã được kiểm duyệt.")
    prediction = db_session.scalar(
        select(Prediction).where(Prediction.report_id == reviewed_report.id)
    )
    assert prediction is not None
    _set_reviewed_category(db_session, reviewed_report, prediction, receiver, category)
    _report(db_session, citizen, "Phản ánh đang chờ kiểm duyệt.")

    previous = _override(db_session, citizen)
    try:
        with TestClient(app) as client:
            response = client.get("/api/v1/citizen/reports?page=1&page_size=20")
            second_page = client.get("/api/v1/citizen/reports?page=2&page_size=1")
    finally:
        _restore(previous)

    assert response.status_code == 200
    body = response.json()
    assert body["meta"] == {"page": 1, "page_size": 20, "total": 2}
    rows = {item["id"]: item for item in body["data"]}
    assert len(rows) == 2
    reviewed = rows[str(reviewed_report.id)]
    pending = next(item for item in body["data"] if item["id"] != str(reviewed_report.id))
    assert reviewed["final_category"]["category_code"] == category.category_code
    assert reviewed["latest_prediction_status"] == "INFERENCE_FAILED"
    assert pending["final_category"] is None
    assert pending["latest_prediction_status"] == "INFERENCE_FAILED"

    assert second_page.status_code == 200
    assert second_page.json()["meta"] == {"page": 2, "page_size": 1, "total": 2}
    assert len(second_page.json()["data"]) == 1


def test_citizen_cannot_read_another_citizens_report_prediction_or_history(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    owner = _user(db_session, "CITIZEN")
    stranger = _user(db_session, "CITIZEN")
    report = _report(db_session, owner)
    monkeypatch.setattr(
        reports_module,
        "read_resource_audit_events",
        lambda **kwargs: pytest.fail("History must not be read before ownership is checked."),
    )

    previous = _override(db_session, stranger)
    try:
        with TestClient(app) as client:
            listed = client.get("/api/v1/citizen/reports")
            detail = client.get(f"/api/v1/citizen/reports/{report.id}")
            prediction = client.get(f"/api/v1/citizen/reports/{report.id}/prediction")
            history = client.get(f"/api/v1/citizen/reports/{report.id}/history")
    finally:
        _restore(previous)

    assert listed.status_code == 200
    assert listed.json()["data"] == []
    assert detail.status_code == 404
    assert prediction.status_code == 404
    assert history.status_code == 404
    for response in (detail, prediction, history):
        assert "raw_content" not in response.text
        assert str(report.id) not in response.text


@pytest.mark.parametrize(
    "path_template",
    [
        "/api/v1/citizen/reports",
        "/api/v1/citizen/reports/{report_id}",
        "/api/v1/citizen/reports/{report_id}/prediction",
        "/api/v1/citizen/reports/{report_id}/history",
    ],
)
def test_non_citizen_role_cannot_use_citizen_report_read_apis(
    db_session: Session,
    path_template: str,
) -> None:
    receiver = _user(db_session, "RECEIVER")
    report = _report(db_session, receiver)
    path = path_template.format(report_id=report.id)
    previous = _override(db_session, receiver)
    try:
        with TestClient(app) as client:
            response = client.get(path)
    finally:
        _restore(previous)

    assert response.status_code == 403


def test_citizen_timeline_exposes_only_public_status_and_review_summaries(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    citizen = _user(db_session, "CITIZEN")
    report = _report(db_session, citizen)
    monkeypatch.setattr(
        reports_module,
        "read_resource_audit_events",
        lambda **kwargs: [
            {
                "action": "report.submitted",
                "timestamp": "2026-11-29T01:00:00+00:00",
                "details": {
                    "status": "SUBMITTED",
                    "inference_status": "INFERENCE_FAILED",
                    "prediction_id": "internal-prediction-id",
                    "model_version_id": "internal-model-id",
                    "preprocessing_run_id": "internal-preprocessing-id",
                    "error_code": "INTERNAL_ERROR",
                },
            },
            {
                "action": "report.status.changed",
                "timestamp": "2026-11-29T02:00:00+00:00",
                "details": {"from_status": "SUBMITTED", "to_status": "UNDER_REVIEW"},
            },
            {
                "action": "report.reviewed",
                "timestamp": "2026-11-29T03:00:00+00:00",
                "details": {
                    "action_code": "CORRECTED",
                    "selected_category_code": "TRAFFIC_LIGHTS",
                    "note": "Ghi chú nội bộ",
                    "reviewer_id": "internal-reviewer-id",
                },
            },
            {
                "action": "admin.secret.changed",
                "timestamp": "2026-11-29T04:00:00+00:00",
                "details": {"secret": "must-not-be-exposed"},
            },
        ],
    )

    previous = _override(db_session, citizen)
    try:
        with TestClient(app) as client:
            response = client.get(f"/api/v1/citizen/reports/{report.id}/history")
    finally:
        _restore(previous)

    assert response.status_code == 200
    events = response.json()["data"]
    assert len(events) == 3
    assert events[0]["status"] == "SUBMITTED"
    assert events[0]["inference_status"] == "INFERENCE_FAILED"
    assert events[1]["status"] == "UNDER_REVIEW"
    assert events[2]["review_action"] == "CORRECTED"
    assert events[2]["category_code"] == "TRAFFIC_LIGHTS"
    for event in events:
        assert set(event) == {
            "action", "timestamp", "status", "inference_status",
            "review_action", "category_code",
        }
        assert "prediction_id" not in event
        assert "reviewer_id" not in event
        assert "note" not in event
        assert "model_version_id" not in event


def test_citizen_list_rejects_page_size_above_backend_limit(
    db_session: Session,
) -> None:
    citizen = _user(db_session, "CITIZEN")
    previous = _override(db_session, citizen)
    try:
        with TestClient(app) as client:
            response = client.get("/api/v1/citizen/reports?page=1&page_size=101")
    finally:
        _restore(previous)

    assert response.status_code == 422


def test_citizen_report_detail_does_not_offer_raw_content_mutation(
    db_session: Session,
) -> None:
    citizen = _user(db_session, "CITIZEN")
    report = _report(db_session, citizen, "Nội dung gốc bất biến tiếng Việt.")
    original_content = report.raw_content
    previous = _override(db_session, citizen)
    try:
        with TestClient(app) as client:
            attempted_change = client.patch(
                f"/api/v1/citizen/reports/{report.id}",
                json={"raw_content": "Nội dung đã bị sửa trái phép."},
            )
            detail = client.get(f"/api/v1/citizen/reports/{report.id}")
    finally:
        _restore(previous)

    assert attempted_change.status_code == 405
    assert detail.status_code == 200
    assert detail.json()["data"]["raw_content"] == original_content
    db_session.refresh(report)
    assert report.raw_content == original_content


def test_citizen_gets_404_when_no_prediction_record_has_been_persisted(
    db_session: Session,
) -> None:
    citizen = _user(db_session, "CITIZEN")
    report = Report(
        user_id=citizen.id,
        raw_content="Phản ánh chưa có bản ghi prediction.",
        status="SUBMITTED",
    )
    db_session.add(report)
    db_session.flush()
    previous = _override(db_session, citizen)
    try:
        with TestClient(app) as client:
            response = client.get(f"/api/v1/citizen/reports/{report.id}/prediction")
    finally:
        _restore(previous)

    assert response.status_code == 404
    assert response.json()["detail"] == "Prediction not found."

    previous = _override(db_session, citizen)
    try:
        with TestClient(app) as client:
            listing = client.get("/api/v1/citizen/reports")
    finally:
        _restore(previous)
    assert listing.status_code == 200
    summary = next(item for item in listing.json()["data"] if item["id"] == str(report.id))
    assert summary["latest_prediction_status"] is None


def test_citizen_cannot_call_admin_report_api(
    db_session: Session,
) -> None:
    citizen = _user(db_session, "CITIZEN")
    previous = _override(db_session, citizen)
    try:
        with TestClient(app) as client:
            response = client.get("/api/v1/admin/reports")
    finally:
        _restore(previous)

    assert response.status_code == 403
