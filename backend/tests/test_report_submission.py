from __future__ import annotations

import unicodedata
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import select, update
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

import app.api.reports as reports_module
from app.api.dependencies import get_current_user, get_db
from app.db.models import IncidentCategory, ModelVersion, Prediction, PreprocessingRun, Report, User
from app.infrastructure.database import engine
from app.main import app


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
        email=f"report-ci-{uuid4().hex}@example.test",
        display_name="Report endpoint test",
        role_codes=["CITIZEN"],
    )
    session.add(user)
    session.flush()
    return user


def _client_for(session: Session, user: User):
    previous_overrides = app.dependency_overrides.copy()

    def override_db():
        yield session

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = lambda: user
    return previous_overrides


def _restore_overrides(previous: dict) -> None:
    app.dependency_overrides.clear()
    app.dependency_overrides.update(previous)


def _patch_report_runtime(monkeypatch: pytest.MonkeyPatch, url: str = "") -> None:
    monkeypatch.setattr(
        reports_module,
        "get_settings",
        lambda: type(
            "TestSettings",
            (),
            {
                "ml_service_url": url,
                "ml_internal_token": SecretStr("test-only-token"),
            },
        )(),
    )
    monkeypatch.setattr(reports_module, "_audit", lambda *args, **kwargs: True)


@pytest.mark.parametrize(
    "submitted_text",
    [
        "  Đèn tín hiệu không hoạt động tại ngã tư.  \n",
        "\tĐường bị ngập nước.\r\n  ",
        unicodedata.normalize("NFC", "Cống thoát nước bị nghẹt ở đường Lê Lợi."),
        unicodedata.normalize("NFD", "Đèn đường không sáng vào ban đêm."),
        "  Người dân phản ánh: cây xanh ngã đổ chắn lối đi. \n\n",
    ],
)
def test_report_endpoint_without_ml_service_persists_original_text_and_failure(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    submitted_text: str,
) -> None:
    _patch_report_runtime(monkeypatch, url="")
    user = _citizen(db_session)
    previous = _client_for(db_session, user)

    detail_response = None
    try:
        with TestClient(app) as client:
            response = client.post(
                "/api/v1/citizen/reports",
                json={"raw_content": submitted_text},
            )
            if response.status_code == 201:
                report_id = response.json()["data"]["id"]
                detail_response = client.get(f"/api/v1/citizen/reports/{report_id}")
    finally:
        _restore_overrides(previous)

    assert response.status_code == 201
    body = response.json()
    assert detail_response is not None
    assert detail_response.status_code == 200
    assert detail_response.json()["data"] == body["data"]
    assert detail_response.json()["attachments"] == []
    assert set(body) == {"data", "meta"}
    assert body["data"]["raw_content"] == submitted_text
    assert set(body["meta"]) == {"prediction", "audit_event_recorded"}
    assert body["meta"]["audit_event_recorded"] is True

    prediction_payload = body["meta"]["prediction"]
    assert {
        "id",
        "inference_status",
        "needs_review",
        "predicted_category",
        "confidence_value",
        "confidence_type",
    } <= set(prediction_payload)
    assert prediction_payload["inference_status"] == "INFERENCE_FAILED"
    assert prediction_payload["predicted_category"] is None
    assert prediction_payload["confidence_value"] is None
    assert prediction_payload["confidence_type"] is None

    report_id = UUID(body["data"]["id"])
    report = db_session.get(Report, report_id)
    assert report is not None
    assert report.raw_content == submitted_text

    predictions = db_session.scalars(
        select(Prediction).where(Prediction.report_id == report_id)
    ).all()
    preprocessing_runs = db_session.scalars(
        select(PreprocessingRun).where(PreprocessingRun.report_id == report_id)
    ).all()
    assert len(predictions) == 1
    assert len(preprocessing_runs) == 1
    assert predictions[0].inference_status == "INFERENCE_FAILED"
    assert predictions[0].predicted_category_id is None
    assert predictions[0].confidence_value is None
    assert predictions[0].confidence_type is None
    assert preprocessing_runs[0].processing_status == "SKIPPED"
    assert preprocessing_runs[0].processed_text is None
    assert db_session.scalar(
        select(Report.id).where(Report.user_id == user.id)
    ) == report_id


def test_report_endpoint_rejects_whitespace_only_without_persisting(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_report_runtime(monkeypatch)
    user = _citizen(db_session)
    previous = _client_for(db_session, user)

    try:
        with TestClient(app) as client:
            response = client.post(
                "/api/v1/citizen/reports",
                json={"raw_content": " \n\t  "},
            )
    finally:
        _restore_overrides(previous)

    assert response.status_code == 422
    assert db_session.scalar(
        select(Report.id).where(Report.user_id == user.id)
    ) is None
    assert db_session.scalar(
        select(Prediction.id).join(Report).where(Report.user_id == user.id)
    ) is None


def test_configured_but_unavailable_ml_service_does_not_fail_report_creation(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_report_runtime(monkeypatch, url="http://ml-service.test")

    class UnavailableResponse:
        status_code = 503

    class UnavailableClient:
        def __init__(self, timeout: float):
            self.timeout = timeout

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, traceback):
            return False

        def post(self, *args, **kwargs):
            return UnavailableResponse()

    monkeypatch.setattr(reports_module.httpx, "Client", UnavailableClient)
    user = _citizen(db_session)
    previous = _client_for(db_session, user)

    try:
        with TestClient(app) as client:
            response = client.post(
                "/api/v1/citizen/reports",
                json={"raw_content": "Biển báo giao thông bị nghiêng."},
            )
    finally:
        _restore_overrides(previous)

    assert response.status_code == 201
    prediction = response.json()["meta"]["prediction"]
    assert prediction["inference_status"] == "INFERENCE_FAILED"
    assert prediction["predicted_category"] is None
    assert prediction["confidence_value"] is None
    report_id = UUID(response.json()["data"]["id"])
    assert db_session.scalar(
        select(Report.id).where(Report.id == report_id)
    ) == report_id
    assert len(
        db_session.scalars(
            select(Prediction).where(Prediction.report_id == report_id)
        ).all()
    ) == 1


def test_malformed_ml_success_response_falls_back_without_fake_prediction(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_report_runtime(monkeypatch, url="http://ml-service.test")

    class MalformedResponse:
        status_code = 200

        def json(self):
            return {"unexpected": "shape"}

    class MalformedClient:
        def __init__(self, timeout: float):
            self.timeout = timeout

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, traceback):
            return False

        def post(self, *args, **kwargs):
            return MalformedResponse()

    monkeypatch.setattr(reports_module.httpx, "Client", MalformedClient)
    user = _citizen(db_session)
    previous = _client_for(db_session, user)

    try:
        with TestClient(app) as client:
            response = client.post(
                "/api/v1/citizen/reports",
                json={"raw_content": "Nắp hố ga bị vỡ."},
            )
    finally:
        _restore_overrides(previous)

    assert response.status_code == 201
    prediction = response.json()["meta"]["prediction"]
    assert prediction["inference_status"] == "INFERENCE_FAILED"
    assert prediction["predicted_category"] is None
    assert prediction["confidence_value"] is None
    assert db_session.scalar(
        select(Report.id).where(Report.user_id == user.id)
    ) is not None



def test_database_rejects_mutation_of_original_report_content(
    db_session: Session,
) -> None:
    user = _citizen(db_session)
    original_text = "  Nội dung gốc có dấu tiếng Việt.\n"
    report = Report(user_id=user.id, raw_content=original_text)
    db_session.add(report)
    db_session.flush()

    with pytest.raises(DBAPIError):
        with db_session.begin_nested():
            db_session.execute(
                update(Report)
                .where(Report.id == report.id)
                .values(raw_content="Nội dung đã bị thay đổi.")
            )

    db_session.refresh(report)
    assert report.raw_content == original_text



def _active_model(session: Session) -> ModelVersion:
    model = ModelVersion(
        model_family="NB",
        algorithm_name="MultinomialNB",
        version_label=f"report-persistence-{uuid4().hex[:10]}",
        text_representation="TFIDF_WORD_NGRAM_1_2",
        preprocessing_version="vi-nfc-lower-underthesea-v1",
        label_schema_version="stnlp-11-categories-v1",
        artifact_uri="test-artifacts/report-persistence.joblib",
        artifact_checksum="a" * 64,
        model_status="ACTIVE",
    )
    session.add(model)
    session.flush()
    return model


def _patch_ml_response(
    monkeypatch: pytest.MonkeyPatch,
    *,
    db_session: Session,
    response_body: dict,
    status_code: int = 200,
) -> None:
    class FakeResponse:
        def __init__(self) -> None:
            self.status_code = status_code

        def json(self) -> dict:
            return response_body

    class FakeClient:
        def __init__(self, timeout) -> None:
            self.timeout = timeout

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, traceback):
            return False

        def post(self, url, *, headers, json):
            assert url == "http://ml-service.test/internal/v1/predict"
            assert headers["Authorization"] == "Bearer test-only-token"
            report_id = UUID(json["report_id"])
            # The independent inference call can already read the committed report.
            assert db_session.get(Report, report_id) is not None
            return FakeResponse()

    monkeypatch.setattr(reports_module.httpx, "Client", FakeClient)


def _successful_ml_body(
    model: ModelVersion,
    category: IncidentCategory,
    preprocessing_run_id: UUID,
) -> dict:
    return {
        "data": {
            "inference_status": "SUCCEEDED",
            "model_version_id": str(model.id),
            "preprocessing_run_id": str(preprocessing_run_id),
            "preprocessing_version": model.preprocessing_version,
            "pipeline_name": "test-nb-pipeline",
            "preprocessing": {
                "processing_status": "SUCCEEDED",
                "tokenizer_name": "underthesea.word_tokenize",
                "tokenizer_version": "test-version",
                "normalization_config_json": {
                    "unicode_normalization": "NFC",
                    "case_normalization": "lower",
                },
                "processed_text": "den tin hieu giao thong bi hong",
                "input_fingerprint": "b" * 64,
                "processing_time_ms": 9,
            },
            "predicted_category": {
                "id": str(category.id),
                "category_code": category.category_code,
            },
            "confidence_value": 0.9375,
            "confidence_type": "MODEL_PROBABILITY_UNCALIBRATED",
            "needs_review": False,
            "processing_time_ms": 17,
        }
    }


def test_ml_success_is_persisted_and_post_get_history_are_consistent(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_report_runtime(monkeypatch, url="http://ml-service.test")
    model = _active_model(db_session)
    category = db_session.scalar(
        select(IncidentCategory).where(
            IncidentCategory.category_code == "TRAFFIC_LIGHTS"
        )
    )
    assert category is not None
    preprocessing_run_id = uuid4()
    body = _successful_ml_body(model, category, preprocessing_run_id)
    _patch_ml_response(monkeypatch, db_session=db_session, response_body=body)

    user = _citizen(db_session)
    receiver = User(
        email=f"report-history-receiver-{uuid4().hex}@example.test",
        role_codes=["RECEIVER"],
    )
    db_session.add(receiver)
    db_session.flush()
    audit_events: list[dict] = []
    monkeypatch.setattr(
        reports_module,
        "_audit",
        lambda *args, **kwargs: audit_events.append(kwargs) or True,
    )
    monkeypatch.setattr(
        reports_module,
        "read_resource_audit_events",
        lambda **kwargs: [
            {
                "action": event["action"],
                "timestamp": "2026-11-28T00:00:00+00:00",
                "details": event["details"],
            }
            for event in audit_events
            if event["resource_id"] == kwargs["resource_id"]
        ],
    )
    previous = _client_for(db_session, user)

    try:
        with TestClient(app) as client:
            created = client.post(
                "/api/v1/citizen/reports",
                json={"raw_content": "Đèn tín hiệu giao thông không hoạt động."},
            )
            assert created.status_code == 201
            report_id = UUID(created.json()["data"]["id"])

            read_back = client.get(
                f"/api/v1/citizen/reports/{report_id}/prediction"
            )
            history = client.get(
                f"/api/v1/citizen/reports/{report_id}/history"
            )

            citizen_prediction = created.json()["meta"]["prediction"]
            assert read_back.status_code == 200
            assert read_back.json()["data"] == citizen_prediction

            # Verify the staff prediction-history endpoint reads the same row.
            app.dependency_overrides[get_current_user] = lambda: receiver
            admin_history = client.get(
                f"/api/v1/admin/reports/{report_id}/predictions"
            )
    finally:
        _restore_overrides(previous)

    assert admin_history.status_code == 200
    assert len(admin_history.json()["data"]) == 1
    assert admin_history.json()["data"][0] == citizen_prediction

    prediction = db_session.scalar(
        select(Prediction).where(Prediction.report_id == report_id)
    )
    preprocessing = db_session.get(PreprocessingRun, preprocessing_run_id)
    saved_report = db_session.get(Report, report_id)
    assert saved_report is not None
    assert prediction is not None
    assert preprocessing is not None
    assert prediction.inference_status == "SUCCEEDED"
    assert prediction.predicted_category_id == category.id
    assert prediction.model_version_id == model.id
    assert prediction.preprocessing_run_id == preprocessing.id
    assert prediction.confidence_value is not None
    assert float(prediction.confidence_value) == pytest.approx(0.9375)
    assert prediction.confidence_type == "MODEL_PROBABILITY_UNCALIBRATED"
    assert prediction.needs_review is False
    assert preprocessing.report_id == saved_report.id
    assert preprocessing.processing_status == "SUCCEEDED"
    assert preprocessing.preprocessing_version == model.preprocessing_version
    assert preprocessing.processed_text == "den tin hieu giao thong bi hong"
    assert preprocessing.input_fingerprint == "b" * 64

    report_event = next(
        event for event in audit_events if event["action"] == "report.submitted"
    )
    assert report_event["details"]["inference_status"] == "SUCCEEDED"
    assert report_event["details"]["prediction_id"] == str(prediction.id)
    assert history.status_code == 200
    public_event = history.json()["data"][0]
    assert public_event["action"] == "report.submitted"
    assert public_event["status"] == "SUBMITTED"
    assert public_event["inference_status"] == "SUCCEEDED"
    assert public_event["review_action"] is None
    assert public_event["category_code"] is None
    assert set(public_event) == {
        "action", "timestamp", "status", "inference_status",
        "review_action", "category_code",
    }
    assert "prediction_id" not in public_event
    assert "model_version_id" not in public_event
    assert "preprocessing_run_id" not in public_event

    assert len(
        db_session.scalars(
            select(Prediction).where(Prediction.report_id == report_id)
        ).all()
    ) == 1
    assert len(
        db_session.scalars(
            select(PreprocessingRun).where(PreprocessingRun.report_id == report_id)
        ).all()
    ) == 1


def test_ml_timeout_keeps_report_and_appends_one_failed_prediction(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_report_runtime(monkeypatch, url="http://ml-service.test")

    class TimeoutClient:
        def __init__(self, timeout) -> None:
            self.timeout = timeout

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, traceback):
            return False

        def post(self, *args, **kwargs):
            raise reports_module.httpx.ReadTimeout("simulated inference timeout")

    monkeypatch.setattr(reports_module.httpx, "Client", TimeoutClient)
    user = _citizen(db_session)
    previous = _client_for(db_session, user)
    try:
        with TestClient(app) as client:
            response = client.post(
                "/api/v1/citizen/reports",
                json={"raw_content": "Đường bị ngập nước."},
            )
    finally:
        _restore_overrides(previous)

    assert response.status_code == 201
    report_id = UUID(response.json()["data"]["id"])
    saved_report = db_session.get(Report, report_id)
    prediction = db_session.scalar(
        select(Prediction).where(Prediction.report_id == report_id)
    )
    preprocessing = db_session.scalar(
        select(PreprocessingRun).where(PreprocessingRun.report_id == report_id)
    )
    assert saved_report is not None
    assert prediction is not None
    assert preprocessing is not None
    assert prediction.inference_status == "INFERENCE_FAILED"
    assert prediction.error_code == "ML_SERVICE_TIMEOUT"
    assert prediction.predicted_category_id is None
    assert prediction.model_version_id is None
    assert prediction.confidence_value is None
    assert prediction.needs_review is True
    assert prediction.preprocessing_run_id == preprocessing.id
    assert preprocessing.processing_status == "SKIPPED"
    assert response.json()["meta"]["prediction"] == (
        reports_module._prediction_payload(db_session, prediction)
    )
    assert db_session.scalar(
        select(Report.id).where(Report.id == report_id)
    ) == report_id


def test_invalid_category_from_ml_is_persisted_as_failed_not_as_success(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_report_runtime(monkeypatch, url="http://ml-service.test")
    model = _active_model(db_session)
    category = db_session.scalar(select(IncidentCategory).limit(1))
    assert category is not None
    candidate = _successful_ml_body(model, category, uuid4())
    candidate["data"]["predicted_category"] = {
        "id": str(uuid4()),
        "category_code": "NOT_A_REAL_CATEGORY",
    }
    _patch_ml_response(monkeypatch, db_session=db_session, response_body=candidate)

    user = _citizen(db_session)
    previous = _client_for(db_session, user)
    try:
        with TestClient(app) as client:
            response = client.post(
                "/api/v1/citizen/reports",
                json={"raw_content": "Biển báo giao thông bị hư hỏng."},
            )
    finally:
        _restore_overrides(previous)

    assert response.status_code == 201
    report_id = UUID(response.json()["data"]["id"])
    prediction = db_session.scalar(
        select(Prediction).where(Prediction.report_id == report_id)
    )
    assert prediction is not None
    assert prediction.inference_status == "INFERENCE_FAILED"
    assert prediction.error_code == "INVALID_CATEGORY"
    assert prediction.model_version_id == model.id
    assert prediction.predicted_category_id is None
    assert response.json()["meta"]["prediction"]["inference_status"] == "INFERENCE_FAILED"
    assert response.json()["meta"]["prediction"]["model_version_id"] == str(model.id)


def test_model_not_found_from_ml_is_persisted_without_invalid_foreign_key(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_report_runtime(monkeypatch, url="http://ml-service.test")
    category = db_session.scalar(select(IncidentCategory).limit(1))
    assert category is not None
    missing_model_id = uuid4()
    candidate = {
        "data": {
            "inference_status": "SUCCEEDED",
            "model_version_id": str(missing_model_id),
            "preprocessing_run_id": str(uuid4()),
            "preprocessing_version": "vi-nfc-lower-underthesea-v1",
            "predicted_category": {"id": str(category.id)},
            "confidence_value": 0.8,
            "confidence_type": "MODEL_PROBABILITY_UNCALIBRATED",
            "needs_review": False,
        }
    }
    _patch_ml_response(monkeypatch, db_session=db_session, response_body=candidate)

    user = _citizen(db_session)
    previous = _client_for(db_session, user)
    try:
        with TestClient(app) as client:
            response = client.post(
                "/api/v1/citizen/reports",
                json={"raw_content": "Cống thoát nước bị nghẹt."},
            )
    finally:
        _restore_overrides(previous)

    assert response.status_code == 201
    report_id = UUID(response.json()["data"]["id"])
    prediction = db_session.scalar(
        select(Prediction).where(Prediction.report_id == report_id)
    )
    assert prediction is not None
    assert prediction.inference_status == "INFERENCE_FAILED"
    assert prediction.error_code == "MODEL_NOT_FOUND"
    assert prediction.model_version_id is None
    assert prediction.predicted_category_id is None
    assert prediction.confidence_value is None
    assert prediction.preprocessing_run_id is not None


def test_malformed_ml_payload_is_stored_as_failed_and_get_matches_post(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_report_runtime(monkeypatch, url="http://ml-service.test")
    _patch_ml_response(
        monkeypatch,
        db_session=db_session,
        response_body={"unexpected": "shape"},
    )
    user = _citizen(db_session)
    previous = _client_for(db_session, user)
    try:
        with TestClient(app) as client:
            created = client.post(
                "/api/v1/citizen/reports",
                json={"raw_content": "Nắp hố ga bị vỡ."},
            )
            report_id = UUID(created.json()["data"]["id"])
            latest = client.get(
                f"/api/v1/citizen/reports/{report_id}/prediction"
            )
    finally:
        _restore_overrides(previous)

    assert created.status_code == 201
    assert latest.status_code == 200
    assert latest.json()["data"] == created.json()["meta"]["prediction"]
    assert latest.json()["data"]["inference_status"] == "INFERENCE_FAILED"
    assert latest.json()["data"]["error_code"] == "ML_RESPONSE_MALFORMED"


def test_report_creation_requires_an_authenticated_citizen(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_report_runtime(monkeypatch)
    with TestClient(app) as client:
        response = client.post(
            "/api/v1/citizen/reports",
            json={"raw_content": "Đèn tín hiệu không hoạt động."},
        )
    assert response.status_code == 401


def test_non_citizen_cannot_create_a_report(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_report_runtime(monkeypatch)
    receiver = User(
        email=f"report-noncitizen-{uuid4().hex}@example.test",
        role_codes=["RECEIVER"],
    )
    db_session.add(receiver)
    db_session.flush()
    previous = _client_for(db_session, receiver)
    try:
        with TestClient(app) as client:
            response = client.post(
                "/api/v1/citizen/reports",
                json={"raw_content": "Đèn tín hiệu không hoạt động."},
            )
    finally:
        _restore_overrides(previous)

    assert response.status_code == 403
    assert db_session.scalar(
        select(Report.id).where(Report.user_id == receiver.id)
    ) is None


def test_report_owner_is_always_taken_from_authenticated_principal_not_request_body(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_report_runtime(monkeypatch)
    owner = _citizen(db_session)
    another_citizen = _citizen(db_session)
    previous = _client_for(db_session, owner)
    try:
        with TestClient(app) as client:
            response = client.post(
                "/api/v1/citizen/reports",
                json={
                    "raw_content": "Nội dung phản ánh.",
                    "user_id": str(another_citizen.id),
                    "owner_id": str(another_citizen.id),
                    "role_codes": ["ADMIN"],
                },
            )
    finally:
        _restore_overrides(previous)

    assert response.status_code == 201
    report_id = UUID(response.json()["data"]["id"])
    saved_report = db_session.get(Report, report_id)
    assert saved_report is not None
    assert saved_report.user_id == owner.id
    assert saved_report.user_id != another_citizen.id
    assert "user_id" not in response.json()["data"]

def test_report_location_is_persisted_and_returned_by_detail_api(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_report_runtime(monkeypatch)
    user = _citizen(db_session)
    previous = _client_for(db_session, user)

    try:
        with TestClient(app) as client:
            created = client.post(
                "/api/v1/citizen/reports",
                json={
                    "raw_content": "Ổ gà lớn tại đoạn đường này.",
                    "address": "Đường Trần Hưng Đạo",
                    "latitude": 15.123456,
                    "longitude": 108.234567,
                },
            )
            assert created.status_code == 201
            report_id = created.json()["data"]["id"]
            detail = client.get(f"/api/v1/citizen/reports/{report_id}")
    finally:
        _restore_overrides(previous)

    assert detail.status_code == 200
    created_data = created.json()["data"]
    detail_data = detail.json()["data"]
    assert created_data["latitude"] == 15.123456
    assert created_data["longitude"] == 108.234567
    assert detail_data["latitude"] == 15.123456
    assert detail_data["longitude"] == 108.234567
    assert detail_data["address"] == "Đường Trần Hưng Đạo"

    saved_report = db_session.get(Report, UUID(report_id))
    assert saved_report is not None
    assert str(saved_report.latitude) == "15.123456"
    assert str(saved_report.longitude) == "108.234567"


@pytest.mark.parametrize(
    "payload",
    [
        {"latitude": 15.123456},
        {"longitude": 108.234567},
        {"latitude": 91, "longitude": 108.234567},
        {"latitude": 15.123456, "longitude": 181},
    ],
)
def test_report_rejects_incomplete_or_out_of_range_wgs84_coordinates(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    payload: dict,
) -> None:
    _patch_report_runtime(monkeypatch)
    user = _citizen(db_session)
    previous = _client_for(db_session, user)

    try:
        with TestClient(app) as client:
            response = client.post(
                "/api/v1/citizen/reports",
                json={
                    "raw_content": "Biển báo hư hỏng.",
                    **payload,
                },
            )
    finally:
        _restore_overrides(previous)

    assert response.status_code == 422
    assert db_session.scalar(
        select(Report.id).where(Report.user_id == user.id)
    ) is None

