from __future__ import annotations

from datetime import datetime, timezone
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
        email=f"admin-report-management-{role.lower()}-{uuid4().hex}@example.test",
        display_name=f"{role.title()} test",
        role_codes=[role],
        account_status="ACTIVE",
    )
    session.add(user)
    session.flush()
    return user


def _report(
    session: Session,
    owner: User,
    content: str,
    *,
    status_value: str = "SUBMITTED",
    created_at: datetime,
    category: IncidentCategory | None = None,
) -> Report:
    report = Report(
        user_id=owner.id,
        raw_content=content,
        status=status_value,
        address="Đường Nguyễn Huệ",
        latitude=15.123456,
        longitude=108.234567,
        final_category_id=category.id if category else None,
        created_at=created_at,
    )
    session.add(report)
    session.flush()
    return report


def _prediction(
    session: Session,
    report: Report,
    *,
    status_value: str,
    created_at: datetime,
) -> Prediction:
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
        inference_status=status_value,
        predicted_category_id=None,
        confidence_value=None,
        confidence_type=None,
        needs_review=True,
        error_code="TEST_ONLY" if status_value == "INFERENCE_FAILED" else None,
        created_at=created_at,
    )
    session.add(prediction)
    session.flush()
    return prediction




def _set_reviewed_category(
    session: Session,
    report: Report,
    prediction: Prediction,
    reviewer: User,
    category: IncidentCategory,
) -> None:
    review = PredictionReview(
        report_id=report.id,
        prediction_id=prediction.id,
        reviewer_id=reviewer.id,
        previous_category_id=report.final_category_id,
        selected_category_id=category.id,
        action_code="CORRECTED",
        note="Review test record",
    )
    session.add(review)
    session.flush()
    session.execute(
        text("SELECT set_config('stnlp.current_review_id', :review_id, true)"),
        {"review_id": str(review.id)},
    )
    report.final_category_id = category.id
    session.flush()

def _override(session: Session, principal: User) -> dict:
    previous = app.dependency_overrides.copy()

    def override_db():
        yield session

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = lambda: principal
    return previous


def _restore(previous: dict) -> None:
    app.dependency_overrides.clear()
    app.dependency_overrides.update(previous)


def test_admin_report_list_supports_server_side_filters_and_pagination(
    db_session: Session,
) -> None:
    receiver = _user(db_session, "RECEIVER")
    citizen = _user(db_session, "CITIZEN")
    categories = db_session.scalars(
        select(IncidentCategory).where(IncidentCategory.is_active.is_(True))
        .order_by(IncidentCategory.sort_order)
    ).all()
    assert len(categories) == 11

    older = _report(
        db_session,
        citizen,
        "Ổ gà lớn trên đường Nguyễn Huệ.",
        status_value="UNDER_REVIEW",
        created_at=datetime(2026, 11, 10, 8, 30, tzinfo=timezone.utc),
    )
    older_prediction = _prediction(
        db_session, older, status_value="INFERENCE_FAILED",
        created_at=datetime(2026, 11, 10, 8, 31, tzinfo=timezone.utc)
    )
    _set_reviewed_category(db_session, older, older_prediction, receiver, categories[0])
    newer = _report(
        db_session,
        citizen,
        "Đèn tín hiệu giao thông không hoạt động.",
        status_value="SUBMITTED",
        created_at=datetime(2026, 11, 14, 9, 0, tzinfo=timezone.utc),
        category=None,
    )
    _prediction(
        db_session, newer, status_value="PENDING",
        created_at=datetime(2026, 11, 14, 9, 1, tzinfo=timezone.utc)
    )
    third = _report(
        db_session,
        citizen,
        "Mặt đường nứt gần cổng trường.",
        status_value="SUBMITTED",
        created_at=datetime(2026, 11, 18, 10, 0, tzinfo=timezone.utc),
    )

    previous = _override(db_session, receiver)
    try:
        with TestClient(app) as client:
            all_rows = client.get("/api/v1/admin/reports?page=1&page_size=2")
            by_content = client.get("/api/v1/admin/reports?q=đèn%20tín%20hiệu")
            by_partial_id = client.get(f"/api/v1/admin/reports?q={str(older.id)[:8]}")
            by_status_and_category = client.get(
                f"/api/v1/admin/reports?status=UNDER_REVIEW&category_code={categories[0].category_code}"
            )
            by_date = client.get(
                "/api/v1/admin/reports?created_from=2026-11-10&created_to=2026-11-10"
            )
            by_prediction = client.get(
                "/api/v1/admin/reports?prediction_status=INFERENCE_FAILED"
            )
            page_two = client.get("/api/v1/admin/reports?page=2&page_size=2")
    finally:
        _restore(previous)

    assert all_rows.status_code == 200
    assert all_rows.json()["meta"] == {"page": 1, "page_size": 2, "total": 3}
    assert [row["id"] for row in all_rows.json()["data"]] == [str(third.id), str(newer.id)]
    assert all_rows.json()["data"][0]["review_status"] == "PENDING_REVIEW"
    assert all_rows.json()["data"][1]["latest_prediction_status"] == "PENDING"

    assert by_content.status_code == 200
    assert [row["id"] for row in by_content.json()["data"]] == [str(newer.id)]
    assert by_partial_id.status_code == 200
    assert [row["id"] for row in by_partial_id.json()["data"]] == [str(older.id)]
    assert by_status_and_category.status_code == 200
    assert [row["id"] for row in by_status_and_category.json()["data"]] == [str(older.id)]
    assert by_date.status_code == 200
    assert [row["id"] for row in by_date.json()["data"]] == [str(older.id)]
    assert by_prediction.status_code == 200
    assert [row["id"] for row in by_prediction.json()["data"]] == [str(older.id)]
    assert page_two.status_code == 200
    assert page_two.json()["meta"] == {"page": 2, "page_size": 2, "total": 3}
    assert [row["id"] for row in page_two.json()["data"]] == [str(older.id)]
    assert page_two.json()["data"][0]["review_status"] == "REVIEWED"
    assert all_rows.json()["data"][1]["review_status"] == "PENDING_REVIEW"


def test_admin_report_filters_validate_status_and_date_range(
    db_session: Session,
) -> None:
    receiver = _user(db_session, "RECEIVER")
    previous = _override(db_session, receiver)
    try:
        with TestClient(app) as client:
            invalid_status = client.get("/api/v1/admin/reports?status=UNKNOWN")
            invalid_prediction = client.get(
                "/api/v1/admin/reports?prediction_status=UNKNOWN"
            )
            invalid_dates = client.get(
                "/api/v1/admin/reports?created_from=2026-11-20&created_to=2026-11-01"
            )
    finally:
        _restore(previous)

    assert invalid_status.status_code == 422
    assert invalid_prediction.status_code == 422
    assert invalid_dates.status_code == 422


def test_admin_report_detail_and_timeline_are_staff_scoped_and_sanitized(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    receiver = _user(db_session, "RECEIVER")
    citizen = _user(db_session, "CITIZEN")
    category = db_session.scalar(
        select(IncidentCategory).where(IncidentCategory.is_active.is_(True))
    )
    assert category is not None
    report = _report(
        db_session,
        citizen,
        "Nội dung gốc cần được giữ nguyên.",
        status_value="UNDER_REVIEW",
        created_at=datetime(2026, 11, 29, 2, 0, tzinfo=timezone.utc),
    )
    prediction = _prediction(
        db_session,
        report,
        status_value="INFERENCE_FAILED",
        created_at=datetime(2026, 11, 29, 2, 1, tzinfo=timezone.utc),
    )
    _set_reviewed_category(db_session, report, prediction, receiver, category)
    monkeypatch.setattr(
        reports_module,
        "read_resource_audit_events",
        lambda **kwargs: [
            {
                "action": "report.submitted",
                "timestamp": "2026-11-29T02:00:00+00:00",
                "details": {
                    "status": "SUBMITTED",
                    "inference_status": "INFERENCE_FAILED",
                    "raw_content": "MUST_NOT_LEAK",
                    "reviewer_id": "MUST_NOT_LEAK",
                    "note": "MUST_NOT_LEAK",
                    "storage_key": "MUST_NOT_LEAK",
                },
            },
            {
                "action": "report.reviewed",
                "timestamp": "2026-11-29T03:00:00+00:00",
                "details": {
                    "action_code": "CORRECTED",
                    "selected_category_code": "ROAD_DAMAGE",
                    "note": "MUST_NOT_LEAK",
                    "reviewer_id": "MUST_NOT_LEAK",
                },
            },
            {
                "action": "report.attachment.downloaded",
                "timestamp": "2026-11-29T03:05:00+00:00",
                "details": {"storage_key": "MUST_NOT_LEAK"},
            },
        ],
    )

    previous = _override(db_session, receiver)
    try:
        with TestClient(app) as client:
            detail = client.get(f"/api/v1/admin/reports/{report.id}")
            reviews = client.get(f"/api/v1/admin/reports/{report.id}/reviews")
            timeline = client.get(f"/api/v1/admin/reports/{report.id}/history")
            unknown = client.get(f"/api/v1/admin/reports/{uuid4()}")
            unknown_history = client.get(
                f"/api/v1/admin/reports/{uuid4()}/history"
            )
    finally:
        _restore(previous)

    assert detail.status_code == 200
    detail_body = detail.json()
    assert detail_body["data"]["raw_content"] == "Nội dung gốc cần được giữ nguyên."
    assert detail_body["data"]["user_id"] == str(citizen.id)
    assert detail_body["predictions"][0]["id"] == str(prediction.id)
    assert reviews.status_code == 200
    assert len(reviews.json()["data"]) == 1
    assert reviews.json()["data"][0]["reviewer"] == receiver.display_name
    assert reviews.json()["data"][0]["note"] == "Review test record"
    assert "storage_key" not in detail.text
    assert "uploads_dir" not in detail.text

    assert timeline.status_code == 200
    events = timeline.json()["data"]
    assert len(events) == 2
    assert events[1]["review_action"] == "CORRECTED"
    for event in events:
        assert set(event) == {
            "action", "timestamp", "status", "inference_status",
            "review_action", "category_code",
        }
    assert "MUST_NOT_LEAK" not in timeline.text
    assert unknown.status_code == 404
    assert unknown_history.status_code == 404


def test_citizen_cannot_read_admin_report_list_detail_or_history(
    db_session: Session,
) -> None:
    citizen = _user(db_session, "CITIZEN")
    report = _report(
        db_session,
        citizen,
        "Citizen report.",
        created_at=datetime(2026, 11, 29, 2, 0, tzinfo=timezone.utc),
    )
    previous = _override(db_session, citizen)
    try:
        with TestClient(app) as client:
            listing = client.get("/api/v1/admin/reports")
            detail = client.get(f"/api/v1/admin/reports/{report.id}")
            history = client.get(f"/api/v1/admin/reports/{report.id}/history")
    finally:
        _restore(previous)

    assert listing.status_code == 403
    assert detail.status_code == 403
    assert history.status_code == 403



def test_staff_cannot_mutate_original_report_content(
    db_session: Session,
) -> None:
    receiver = _user(db_session, "RECEIVER")
    citizen = _user(db_session, "CITIZEN")
    original = "Nội dung gốc cần giữ nguyên."
    report = _report(
        db_session,
        citizen,
        original,
        created_at=datetime(2026, 11, 29, 2, 0, tzinfo=timezone.utc),
    )
    previous = _override(db_session, receiver)
    try:
        with TestClient(app) as client:
            attempted_change = client.patch(
                f"/api/v1/admin/reports/{report.id}",
                json={"raw_content": "Nội dung bị sửa."},
            )
            detail = client.get(f"/api/v1/admin/reports/{report.id}")
    finally:
        _restore(previous)

    assert attempted_change.status_code == 405
    assert detail.status_code == 200
    assert detail.json()["data"]["raw_content"] == original
    db_session.refresh(report)
    assert report.raw_content == original


def test_anonymous_cannot_read_admin_report_list() -> None:
    with TestClient(app) as client:
        response = client.get("/api/v1/admin/reports")

    assert response.status_code == 401
