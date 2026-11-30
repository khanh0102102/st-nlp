from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, func, select, text, update
from sqlalchemy.exc import DBAPIError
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


def _scenario(session: Session):
    citizen = User(
        email=f"review-citizen-{uuid4().hex}@example.test",
        role_codes=["CITIZEN"],
    )
    receiver = User(
        email=f"review-receiver-{uuid4().hex}@example.test",
        role_codes=["RECEIVER"],
    )
    session.add_all([citizen, receiver])
    session.flush()

    categories = session.scalars(
        select(IncidentCategory).order_by(IncidentCategory.sort_order)
    ).all()
    assert len(categories) == 11

    report = Report(user_id=citizen.id, raw_content="Đèn tín hiệu bị hỏng.")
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
    )
    session.add(prediction)
    session.flush()
    return citizen, receiver, report, prediction, categories


def _override_request(session: Session, principal: User) -> dict:
    previous = app.dependency_overrides.copy()

    def override_db():
        yield session

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = lambda: principal
    return previous


def _restore(previous: dict) -> None:
    app.dependency_overrides.clear()
    app.dependency_overrides.update(previous)


def test_receiver_review_updates_final_category_and_history_in_one_transaction(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _, receiver, report, prediction, categories = _scenario(db_session)
    monkeypatch.setattr(reports_module, "_audit", lambda *args, **kwargs: True)
    previous = _override_request(db_session, receiver)

    try:
        with TestClient(app) as client:
            response = client.post(
                f"/api/v1/admin/reports/{report.id}/reviews",
                json={
                    "prediction_id": str(prediction.id),
                    "category_code": categories[7].category_code,
                    "note": "Đã kiểm tra thực tế.",
                    "expected_latest_review_id": None,
                    "expected_final_category_id": None,
                },
            )
    finally:
        _restore(previous)

    assert response.status_code == 201
    review_id = response.json()["data"]["id"]
    db_session.refresh(report)
    assert report.final_category_id == categories[7].id

    review = db_session.scalar(
        select(PredictionReview).where(PredictionReview.id == review_id)
    )
    assert review is not None
    assert review.report_id == report.id
    assert review.prediction_id == prediction.id
    assert review.reviewer_id == receiver.id
    assert review.selected_category_id == report.final_category_id
    assert review.action_code == "CORRECTED"
    assert response.json()["data"]["previous_category"] is None
    assert response.json()["data"]["reviewed_at"]

    prediction_after = db_session.get(Prediction, prediction.id)
    assert prediction_after is not None
    assert prediction_after.predicted_category_id == prediction.predicted_category_id
    assert prediction_after.inference_status == prediction.inference_status
    assert prediction_after.confidence_value == prediction.confidence_value

    previous = _override_request(db_session, receiver)
    try:
        with TestClient(app) as client:
            history = client.get(f"/api/v1/admin/reports/{report.id}/reviews")
    finally:
        _restore(previous)
    assert history.status_code == 200
    assert history.json()["data"][0]["action_code"] == "CORRECTED"
    assert history.json()["data"][0]["reviewer"] is None
    assert history.json()["data"][0]["selected_category"]["id"] == str(categories[7].id)
    assert history.json()["data"][0]["note"] == "Đã kiểm tra thực tế."


def test_citizen_cannot_call_review_endpoint(
    db_session: Session,
) -> None:
    citizen, _, report, prediction, categories = _scenario(db_session)
    previous = _override_request(db_session, citizen)

    try:
        with TestClient(app) as client:
            response = client.post(
                f"/api/v1/admin/reports/{report.id}/reviews",
                json={
                    "prediction_id": str(prediction.id),
                    "category_code": categories[0].category_code,
                    "expected_latest_review_id": None,
                    "expected_final_category_id": None,
                },
            )
    finally:
        _restore(previous)

    assert response.status_code == 403
    assert db_session.scalar(
        select(PredictionReview.id).where(PredictionReview.report_id == report.id)
    ) is None
    db_session.refresh(report)
    assert report.final_category_id is None


def test_database_rejects_citizen_review_insert(
    db_session: Session,
) -> None:
    citizen, _, report, prediction, categories = _scenario(db_session)
    review = PredictionReview(
        report_id=report.id,
        prediction_id=prediction.id,
        reviewer_id=citizen.id,
        selected_category_id=categories[0].id,
        action_code="CORRECTED",
    )

    with pytest.raises(DBAPIError):
        with db_session.begin_nested():
            db_session.add(review)
            db_session.flush()


def test_database_rejects_final_category_change_without_same_transaction_review(
    db_session: Session,
) -> None:
    _, _, report, _, categories = _scenario(db_session)

    with pytest.raises(DBAPIError):
        with db_session.begin_nested():
            db_session.execute(
                update(Report)
                .where(Report.id == report.id)
                .values(final_category_id=categories[0].id)
            )


def test_database_requires_review_and_final_category_to_commit_together(
    db_session: Session,
) -> None:
    _, receiver, report, prediction, categories = _scenario(db_session)
    review = PredictionReview(
        report_id=report.id,
        prediction_id=prediction.id,
        reviewer_id=receiver.id,
        selected_category_id=categories[0].id,
        action_code="CORRECTED",
    )

    with pytest.raises(DBAPIError):
        with db_session.begin_nested():
            db_session.add(review)
            db_session.flush()
            db_session.execute(
                text(
                    "SET CONSTRAINTS "
                    "trg_prediction_review_requires_final_category IMMEDIATE"
                )
            )



def _insert_review_with_transaction_marker(
    session: Session,
    receiver: User,
    report: Report,
    prediction: Prediction,
    category: IncidentCategory,
) -> PredictionReview:
    review = PredictionReview(
        report_id=report.id,
        prediction_id=prediction.id,
        reviewer_id=receiver.id,
        selected_category_id=category.id,
        action_code="CORRECTED",
        note="Approved review row",
    )
    session.add(review)
    session.flush()
    session.execute(
        text("SELECT set_config('stnlp.current_review_id', :review_id, true)"),
        {"review_id": str(review.id)},
    )
    report.final_category_id = category.id
    session.flush()
    return review


def test_database_requires_matching_transaction_marker_even_with_review_row(
    db_session: Session,
) -> None:
    _, receiver, report, prediction, categories = _scenario(db_session)
    review = PredictionReview(
        report_id=report.id,
        prediction_id=prediction.id,
        reviewer_id=receiver.id,
        selected_category_id=categories[0].id,
        action_code="CORRECTED",
    )

    with pytest.raises(DBAPIError):
        with db_session.begin_nested():
            db_session.add(review)
            db_session.flush()
            db_session.execute(
                update(Report)
                .where(Report.id == report.id)
                .values(final_category_id=categories[0].id)
            )


def test_database_rejects_update_of_review_history(
    db_session: Session,
) -> None:
    _, receiver, report, prediction, categories = _scenario(db_session)
    review = _insert_review_with_transaction_marker(
        db_session, receiver, report, prediction, categories[0]
    )

    with pytest.raises(DBAPIError):
        with db_session.begin_nested():
            db_session.execute(
                update(PredictionReview)
                .where(PredictionReview.id == review.id)
                .values(note="attempted mutation")
            )


def test_database_rejects_delete_of_review_history(
    db_session: Session,
) -> None:
    _, receiver, report, prediction, categories = _scenario(db_session)
    review = _insert_review_with_transaction_marker(
        db_session, receiver, report, prediction, categories[0]
    )

    with pytest.raises(DBAPIError):
        with db_session.begin_nested():
            db_session.execute(
                delete(PredictionReview).where(PredictionReview.id == review.id)
            )

    assert db_session.scalar(
        select(PredictionReview.id).where(PredictionReview.id == review.id)
    ) == review.id


def test_review_rejects_inactive_or_unknown_category_and_cross_report_prediction(
    db_session: Session,
) -> None:
    _, receiver, report, prediction, categories = _scenario(db_session)
    inactive_category = categories[-1]
    inactive_category.is_active = False
    db_session.flush()
    another_citizen = User(
        email=f"review-other-citizen-{uuid4().hex}@example.test",
        role_codes=["CITIZEN"],
    )
    db_session.add(another_citizen)
    db_session.flush()
    another_report = Report(
        user_id=another_citizen.id,
        raw_content="Report used for a foreign prediction id.",
    )
    db_session.add(another_report)
    db_session.flush()
    other_preprocessing = PreprocessingRun(
        report_id=another_report.id,
        preprocessing_version="test-skip-v1",
        pipeline_name="test-not-run",
        processing_status="SKIPPED",
    )
    db_session.add(other_preprocessing)
    db_session.flush()
    foreign_prediction = Prediction(
        report_id=another_report.id,
        preprocessing_run_id=other_preprocessing.id,
        inference_status="INFERENCE_FAILED",
        predicted_category_id=None,
    )
    db_session.add(foreign_prediction)
    db_session.flush()

    previous = _override_request(db_session, receiver)
    try:
        with TestClient(app) as client:
            invalid_category = client.post(
                f"/api/v1/admin/reports/{report.id}/reviews",
                json={
                    "prediction_id": str(prediction.id),
                    "category_code": "NOT_A_CATEGORY",
                    "expected_latest_review_id": None,
                    "expected_final_category_id": None,
                },
            )
            inactive_category_response = client.post(
                f"/api/v1/admin/reports/{report.id}/reviews",
                json={
                    "prediction_id": str(prediction.id),
                    "category_code": inactive_category.category_code,
                    "expected_latest_review_id": None,
                    "expected_final_category_id": None,
                },
            )
            foreign_prediction_response = client.post(
                f"/api/v1/admin/reports/{report.id}/reviews",
                json={
                    "prediction_id": str(foreign_prediction.id),
                    "category_code": categories[0].category_code,
                    "expected_latest_review_id": None,
                    "expected_final_category_id": None,
                },
            )
    finally:
        _restore(previous)

    assert invalid_category.status_code == 422
    assert inactive_category_response.status_code == 422
    assert foreign_prediction_response.status_code == 409
    assert db_session.scalar(
        select(PredictionReview.id).where(PredictionReview.report_id == report.id)
    ) is None
    db_session.refresh(report)
    assert report.final_category_id is None


def test_review_returns_conflict_when_another_review_changed_the_loaded_state(
    db_session: Session,
) -> None:
    _, receiver, report, prediction, categories = _scenario(db_session)
    existing = _insert_review_with_transaction_marker(
        db_session, receiver, report, prediction, categories[2]
    )
    previous = _override_request(db_session, receiver)
    try:
        with TestClient(app) as client:
            response = client.post(
                f"/api/v1/admin/reports/{report.id}/reviews",
                json={
                    "prediction_id": str(prediction.id),
                    "category_code": categories[4].category_code,
                    "expected_latest_review_id": None,
                    "expected_final_category_id": None,
                },
            )
    finally:
        _restore(previous)

    assert response.status_code == 409
    db_session.refresh(report)
    assert report.final_category_id == categories[2].id
    rows = db_session.scalars(
        select(PredictionReview).where(PredictionReview.report_id == report.id)
    ).all()
    assert [row.id for row in rows] == [existing.id]


def test_review_transaction_failure_rolls_back_history_and_final_category(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    setup = Session(engine, autoflush=False, expire_on_commit=False)
    citizen, receiver, report, prediction, categories = _scenario(setup)
    setup.commit()
    report_id = report.id
    prediction_id = prediction.id
    citizen_id = citizen.id
    receiver_id = receiver.id
    setup.close()

    request_session = Session(engine, autoflush=False, expire_on_commit=False)

    def fail_commit() -> None:
        raise RuntimeError("simulated transaction commit failure")

    monkeypatch.setattr(request_session, "commit", fail_commit)
    previous = _override_request(request_session, receiver)
    try:
        with TestClient(app, raise_server_exceptions=False) as client:
            response = client.post(
                f"/api/v1/admin/reports/{report_id}/reviews",
                json={
                    "prediction_id": str(prediction_id),
                    "category_code": categories[3].category_code,
                    "expected_latest_review_id": None,
                    "expected_final_category_id": None,
                },
            )
    finally:
        _restore(previous)
        request_session.close()

    try:
        assert response.status_code == 500
        with Session(engine) as verify:
            assert verify.scalar(
                select(PredictionReview.id).where(PredictionReview.report_id == report_id)
            ) is None
            stored_report = verify.get(Report, report_id)
            stored_prediction = verify.get(Prediction, prediction_id)
            assert stored_report is not None and stored_report.final_category_id is None
            assert stored_prediction is not None
            assert stored_prediction.inference_status == "INFERENCE_FAILED"
            assert stored_prediction.predicted_category_id is None
    finally:
        with Session(engine) as cleanup:
            cleanup.execute(text("ALTER TABLE predictions DISABLE TRIGGER USER"))
            try:
                cleanup.execute(delete(Prediction).where(Prediction.id == prediction_id))
            finally:
                cleanup.execute(text("ALTER TABLE predictions ENABLE TRIGGER USER"))
            cleanup.execute(
                delete(PreprocessingRun).where(PreprocessingRun.report_id == report_id)
            )
            cleanup.execute(delete(Report).where(Report.id == report_id))
            cleanup.execute(delete(User).where(User.id.in_([citizen_id, receiver_id])))
            cleanup.commit()


def test_concurrent_review_requests_use_report_lock_and_optimistic_token() -> None:
    setup = Session(engine, autoflush=False, expire_on_commit=False)
    cleanup_ids: tuple[object, object, object, object] | None = None
    previous = app.dependency_overrides.copy()
    try:
        citizen, receiver, report, prediction, categories = _scenario(setup)
        cleanup_ids = (citizen.id, receiver.id, report.id, prediction.id)
        principal = receiver
        report_id = report.id
        prediction_id = prediction.id
        category_code = categories[6].category_code
        setup.commit()

        def override_db():
            with Session(engine, autoflush=False, expire_on_commit=False) as request_session:
                yield request_session

        app.dependency_overrides[get_db] = override_db
        app.dependency_overrides[get_current_user] = lambda: principal

        barrier = Barrier(2)

        def submit_review() -> int:
            barrier.wait(timeout=10)
            with TestClient(app, raise_server_exceptions=False) as client:
                response = client.post(
                    f"/api/v1/admin/reports/{report_id}/reviews",
                    json={
                        "prediction_id": str(prediction_id),
                        "category_code": category_code,
                        "expected_latest_review_id": None,
                        "expected_final_category_id": None,
                    },
                )
                return response.status_code

        with ThreadPoolExecutor(max_workers=2) as executor:
            results = list(executor.map(lambda _: submit_review(), range(2)))

        assert sorted(results) == [201, 409]
        with Session(engine) as verify:
            assert verify.scalar(
                select(func.count())
                .select_from(PredictionReview)
                .where(PredictionReview.report_id == report_id)
            ) == 1
            persisted = verify.get(Report, report_id)
            assert persisted is not None
            assert persisted.final_category_id == next(
                category.id for category in categories if category.category_code == category_code
            )
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(previous)
        setup.close()
        if cleanup_ids is not None:
            citizen_id, staff_id, report_id_to_delete, prediction_id_to_delete = cleanup_ids
            with Session(engine) as cleanup:
                report_row = cleanup.get(Report, report_id_to_delete)
                if report_row is not None:
                    # The application contract is append-only. This isolated
                    # test fixture temporarily disables user triggers only
                    # during teardown of its committed synthetic rows.
                    cleanup.execute(text(
                        "ALTER TABLE prediction_reviews DISABLE TRIGGER USER"
                    ))
                    cleanup.execute(text(
                        "ALTER TABLE predictions DISABLE TRIGGER USER"
                    ))
                    try:
                        cleanup.execute(
                            delete(PredictionReview).where(
                                PredictionReview.report_id == report_id_to_delete
                            )
                        )
                        cleanup.execute(
                            delete(Prediction).where(Prediction.id == prediction_id_to_delete)
                        )
                    finally:
                        cleanup.execute(text(
                            "ALTER TABLE predictions ENABLE TRIGGER USER"
                        ))
                        cleanup.execute(text(
                            "ALTER TABLE prediction_reviews ENABLE TRIGGER USER"
                        ))
                    preprocessing_ids = cleanup.scalars(
                        select(PreprocessingRun.id).where(
                            PreprocessingRun.report_id == report_id_to_delete
                        )
                    ).all()
                    cleanup.execute(
                        delete(PreprocessingRun).where(
                            PreprocessingRun.id.in_(preprocessing_ids)
                        )
                    )
                    cleanup.delete(report_row)
                cleanup.execute(delete(User).where(User.id.in_([staff_id, citizen_id])))
                cleanup.commit()
