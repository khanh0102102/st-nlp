from __future__ import annotations

from datetime import datetime, timezone
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select, text, update
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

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
        email=f"dashboard-{role.lower()}-{uuid4().hex}@example.test",
        display_name=f"{role.title()} dashboard test",
        role_codes=[role],
        account_status="ACTIVE",
    )
    session.add(user)
    session.flush()
    return user


def _report(
    session: Session,
    owner: User,
    *,
    status: str = "SUBMITTED",
    created_at: datetime,
    category: IncidentCategory | None = None,
) -> Report:
    row = Report(
        user_id=owner.id,
        raw_content=f"Dashboard integration fixture {uuid4().hex}",
        status=status,
        final_category_id=category.id if category else None,
        created_at=created_at,
    )
    session.add(row)
    session.flush()
    return row


def _prediction(
    session: Session,
    report: Report,
    *,
    created_at: datetime,
    needs_review: bool = True,
) -> Prediction:
    preprocessing = PreprocessingRun(
        report_id=report.id,
        preprocessing_version="dashboard-test-v1",
        pipeline_name="dashboard-test-no-inference",
        processing_status="SKIPPED",
    )
    session.add(preprocessing)
    session.flush()
    row = Prediction(
        report_id=report.id,
        preprocessing_run_id=preprocessing.id,
        inference_status="INFERENCE_FAILED",
        predicted_category_id=None,
        confidence_value=None,
        confidence_type=None,
        needs_review=needs_review,
        error_code="TEST_ONLY",
        created_at=created_at,
    )
    session.add(row)
    session.flush()
    return row


def _append_review(
    session: Session,
    report: Report,
    prediction: Prediction,
    reviewer: User,
    category: IncidentCategory,
) -> PredictionReview:
    row = PredictionReview(
        report_id=report.id,
        prediction_id=prediction.id,
        reviewer_id=reviewer.id,
        previous_category_id=report.final_category_id,
        selected_category_id=category.id,
        action_code="CORRECTED",
        note="Dashboard integration review fixture",
    )
    session.add(row)
    session.flush()
    if report.final_category_id != category.id:
        session.execute(
            text("SELECT set_config('stnlp.current_review_id', :review_id, true)"),
            {"review_id": str(row.id)},
        )
        report.final_category_id = category.id
        session.flush()
    return row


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


def test_dashboard_pending_reviews_counts_latest_unreviewed_prediction_only(
    db_session: Session,
) -> None:
    citizen = _user(db_session, "CITIZEN")
    receiver = _user(db_session, "RECEIVER")
    categories = db_session.scalars(
        select(IncidentCategory)
        .where(IncidentCategory.is_active.is_(True))
        .order_by(IncidentCategory.sort_order)
    ).all()
    assert len(categories) == 11

    no_prediction = _report(
        db_session, citizen, created_at=datetime(2026, 11, 1, tzinfo=timezone.utc)
    )

    pending = _report(
        db_session, citizen, created_at=datetime(2026, 11, 2, tzinfo=timezone.utc)
    )
    pending_latest = _prediction(
        db_session, pending, created_at=datetime(2026, 11, 2, 1, tzinfo=timezone.utc)
    )

    reviewed = _report(
        db_session, citizen, created_at=datetime(2026, 11, 3, tzinfo=timezone.utc)
    )
    reviewed_latest = _prediction(
        db_session, reviewed, created_at=datetime(2026, 11, 3, 1, tzinfo=timezone.utc)
    )
    _append_review(db_session, reviewed, reviewed_latest, receiver, categories[0])

    no_longer_pending = _report(
        db_session, citizen, created_at=datetime(2026, 11, 4, tzinfo=timezone.utc)
    )
    _prediction(
        db_session,
        no_longer_pending,
        created_at=datetime(2026, 11, 4, 1, tzinfo=timezone.utc),
        needs_review=True,
    )
    _prediction(
        db_session,
        no_longer_pending,
        created_at=datetime(2026, 11, 4, 2, tzinfo=timezone.utc),
        needs_review=False,
    )

    reviewed_old_but_latest_pending = _report(
        db_session, citizen, created_at=datetime(2026, 11, 5, tzinfo=timezone.utc)
    )
    old_prediction = _prediction(
        db_session,
        reviewed_old_but_latest_pending,
        created_at=datetime(2026, 11, 5, 1, tzinfo=timezone.utc),
    )
    _append_review(
        db_session, reviewed_old_but_latest_pending, old_prediction, receiver, categories[1]
    )
    latest_pending = _prediction(
        db_session,
        reviewed_old_but_latest_pending,
        created_at=datetime(2026, 11, 5, 2, tzinfo=timezone.utc),
    )

    multiple_reviews = _report(
        db_session, citizen, created_at=datetime(2026, 11, 6, tzinfo=timezone.utc)
    )
    _prediction(
        db_session, multiple_reviews, created_at=datetime(2026, 11, 6, 1, tzinfo=timezone.utc)
    )
    multiple_reviews_latest = _prediction(
        db_session, multiple_reviews, created_at=datetime(2026, 11, 6, 2, tzinfo=timezone.utc)
    )
    _append_review(
        db_session, multiple_reviews, multiple_reviews_latest, receiver, categories[2]
    )
    _append_review(
        db_session, multiple_reviews, multiple_reviews_latest, receiver, categories[2]
    )

    assert no_prediction.id != pending.id
    assert pending_latest.needs_review is True
    assert latest_pending.needs_review is True
    report_ids = {
        no_prediction.id,
        pending.id,
        reviewed.id,
        no_longer_pending.id,
        reviewed_old_but_latest_pending.id,
        multiple_reviews.id,
    }
    before_prediction_ids = set(
        db_session.scalars(
            select(Prediction.id).where(Prediction.report_id.in_(report_ids))
        ).all()
    )
    before_review_ids = set(
        db_session.scalars(
            select(PredictionReview.id).where(PredictionReview.report_id.in_(report_ids))
        ).all()
    )

    previous = _override(db_session, receiver)
    try:
        with TestClient(app) as client:
            response = client.get("/api/v1/admin/dashboard/summary")
    finally:
        _restore(previous)

    assert response.status_code == 200
    assert response.json()["data"]["total_reports"] == 6
    assert response.json()["data"]["pending_reviews"] == 2

    after_prediction_ids = set(
        db_session.scalars(
            select(Prediction.id).where(Prediction.report_id.in_(report_ids))
        ).all()
    )
    after_review_ids = set(
        db_session.scalars(
            select(PredictionReview.id).where(PredictionReview.report_id.in_(report_ids))
        ).all()
    )
    assert after_prediction_ids == before_prediction_ids
    assert after_review_ids == before_review_ids


def test_dashboard_filters_are_shared_and_use_inclusive_utc_calendar_days(
    db_session: Session,
) -> None:
    receiver = _user(db_session, "RECEIVER")
    citizen = _user(db_session, "CITIZEN")
    categories = db_session.scalars(
        select(IncidentCategory)
        .where(IncidentCategory.is_active.is_(True))
        .order_by(IncidentCategory.sort_order)
    ).all()
    assert len(categories) == 11

    first_boundary = _report(
        db_session,
        citizen,
        status="SUBMITTED",
        created_at=datetime(2026, 11, 1, 0, 0, 0, tzinfo=timezone.utc),
        category=categories[0],
    )
    final_microsecond = _report(
        db_session,
        citizen,
        status="SUBMITTED",
        created_at=datetime(2026, 11, 2, 23, 59, 59, 999999, tzinfo=timezone.utc),
        category=categories[0],
    )
    exclusive_upper_boundary = _report(
        db_session,
        citizen,
        status="SUBMITTED",
        created_at=datetime(2026, 11, 3, 0, 0, 0, tzinfo=timezone.utc),
        category=categories[0],
    )
    other_status = _report(
        db_session,
        citizen,
        status="IN_PROGRESS",
        created_at=datetime(2026, 11, 2, 12, 0, tzinfo=timezone.utc),
        category=categories[0],
    )
    other_category = _report(
        db_session,
        citizen,
        status="SUBMITTED",
        created_at=datetime(2026, 11, 2, 12, 0, tzinfo=timezone.utc),
        category=categories[1],
    )

    previous = _override(db_session, receiver)
    try:
        with TestClient(app) as client:
            no_filters_summary = client.get("/api/v1/admin/dashboard/summary")
            no_filters_categories = client.get("/api/v1/admin/dashboard/categories")
            combined_summary = client.get(
                "/api/v1/admin/dashboard/summary",
                params={
                    "status": "SUBMITTED",
                    "category_code": categories[0].category_code,
                    "created_from": "2026-11-01",
                    "created_to": "2026-11-02",
                },
            )
            combined_categories = client.get(
                "/api/v1/admin/dashboard/categories",
                params={
                    "status": "SUBMITTED",
                    "category_code": categories[0].category_code,
                    "created_from": "2026-11-01",
                    "created_to": "2026-11-02",
                },
            )
            single_day = client.get(
                "/api/v1/admin/dashboard/summary",
                params={"created_from": "2026-11-01", "created_to": "2026-11-01"},
            )
    finally:
        _restore(previous)

    assert no_filters_summary.status_code == 200
    assert no_filters_summary.json()["data"]["total_reports"] == 5
    assert no_filters_categories.status_code == 200
    all_category_rows = no_filters_categories.json()["data"]
    assert len(all_category_rows) == 11
    assert all(
        row["report_count"] == 0
        for row in all_category_rows[2:]
    )

    assert combined_summary.status_code == 200
    assert combined_categories.status_code == 200
    summary_data = combined_summary.json()["data"]
    category_rows = combined_categories.json()["data"]
    assert summary_data["total_reports"] == 2
    assert summary_data["status_counts"]["SUBMITTED"] == 2
    assert sum(summary_data["status_counts"].values()) == 2
    assert len(category_rows) == 11
    assert category_rows[0]["report_count"] == 2
    assert sum(row["report_count"] for row in category_rows) == 2
    assert all(row["report_count"] == 0 for row in category_rows[1:])

    assert single_day.status_code == 200
    assert single_day.json()["data"]["total_reports"] == 1
    assert first_boundary.id != final_microsecond.id
    assert exclusive_upper_boundary.id != other_status.id != other_category.id


def test_dashboard_rejects_invalid_filters_instead_of_ignoring_them(
    db_session: Session,
) -> None:
    receiver = _user(db_session, "RECEIVER")
    previous = _override(db_session, receiver)
    try:
        with TestClient(app) as client:
            invalid_status = client.get(
                "/api/v1/admin/dashboard/summary", params={"status": "UNKNOWN"}
            )
            empty_status = client.get(
                "/api/v1/admin/dashboard/summary", params={"status": ""}
            )
            invalid_category = client.get(
                "/api/v1/admin/dashboard/categories",
                params={"category_code": "NOT_A_CATEGORY"},
            )
            empty_category = client.get(
                "/api/v1/admin/dashboard/categories", params={"category_code": ""}
            )
            invalid_date = client.get(
                "/api/v1/admin/dashboard/summary",
                params={"created_from": "not-a-date"},
            )
            reversed_dates = client.get(
                "/api/v1/admin/dashboard/summary",
                params={
                    "created_from": "2026-11-20",
                    "created_to": "2026-11-01",
                },
            )
    finally:
        _restore(previous)

    assert invalid_status.status_code == 422
    assert empty_status.status_code == 422
    assert invalid_category.status_code == 422
    assert empty_category.status_code == 422
    assert invalid_date.status_code == 422
    assert reversed_dates.status_code == 422


def test_prediction_review_composite_foreign_key_rejects_cross_report_pair(
    db_session: Session,
) -> None:
    citizen = _user(db_session, "CITIZEN")
    receiver = _user(db_session, "RECEIVER")
    categories = db_session.scalars(
        select(IncidentCategory).where(IncidentCategory.is_active.is_(True))
    ).all()
    first_report = _report(
        db_session, citizen, created_at=datetime(2026, 11, 10, tzinfo=timezone.utc)
    )
    second_report = _report(
        db_session, citizen, created_at=datetime(2026, 11, 11, tzinfo=timezone.utc)
    )
    first_prediction = _prediction(
        db_session, first_report, created_at=datetime(2026, 11, 10, 1, tzinfo=timezone.utc)
    )
    second_prediction = _prediction(
        db_session, second_report, created_at=datetime(2026, 11, 11, 1, tzinfo=timezone.utc)
    )

    mismatched_review = PredictionReview(
        report_id=first_report.id,
        prediction_id=second_prediction.id,
        reviewer_id=receiver.id,
        selected_category_id=categories[0].id,
        action_code="CORRECTED",
    )
    with pytest.raises(DBAPIError):
        with db_session.begin_nested():
            db_session.add(mismatched_review)
            db_session.flush()

    assert db_session.get(Prediction, first_prediction.id) is not None
    assert db_session.get(Prediction, second_prediction.id) is not None
    assert db_session.scalar(
        select(PredictionReview.id).where(
            PredictionReview.report_id == first_report.id
        )
    ) is None



def test_dashboard_keeps_prediction_and_review_history_append_only(
    db_session: Session,
) -> None:
    citizen = _user(db_session, "CITIZEN")
    receiver = _user(db_session, "RECEIVER")
    category = db_session.scalar(
        select(IncidentCategory).where(IncidentCategory.is_active.is_(True))
    )
    assert category is not None
    report = _report(
        db_session, citizen, created_at=datetime(2026, 11, 12, tzinfo=timezone.utc)
    )
    prediction = _prediction(
        db_session, report, created_at=datetime(2026, 11, 12, 1, tzinfo=timezone.utc)
    )
    review = _append_review(db_session, report, prediction, receiver, category)

    for statement in (
        update(Prediction)
        .where(Prediction.id == prediction.id)
        .values(needs_review=False),
        delete(Prediction).where(Prediction.id == prediction.id),
        update(PredictionReview)
        .where(PredictionReview.id == review.id)
        .values(note="attempted mutation"),
        delete(PredictionReview).where(PredictionReview.id == review.id),
    ):
        with pytest.raises(DBAPIError):
            with db_session.begin_nested():
                db_session.execute(statement)

    assert db_session.get(Prediction, prediction.id) is not None
    assert db_session.get(PredictionReview, review.id) is not None
