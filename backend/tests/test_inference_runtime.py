from __future__ import annotations

import hashlib
from datetime import UTC, datetime
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy.orm import Session

from app.db.models import ModelVersion, Report, User
from app.db.seed import CATEGORIES
from app.infrastructure.database import engine
from app.ml import inference_runtime, inference_service
from app.ml.classical import fit_classical, save_classical_artifact
from app.ml.contracts import LABEL_SCHEMA_VERSION
from app.ml.inference_runtime import (
    ActiveModelRuntime,
    InferenceFailure,
    infer_report,
    load_verified_model,
)
from app.ml.preprocessing import PREPROCESSING_VERSION, preprocess_text


@pytest.fixture
def db_session():
    with engine.connect() as connection:
        transaction = connection.begin()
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
            if transaction.is_active:
                transaction.rollback()


def _artifact(path, family: str = "NB"):
    codes = [item[0] for item in CATEGORIES]
    texts = [
        f"synthetic report mentions {code.lower()} unique marker" for code in codes
    ]
    model, metadata = fit_classical(family, texts, codes, random_seed=17)
    save_classical_artifact(model, metadata, path)
    return model, metadata


def _registry(path, family: str = "NB", *, status: str = "ACTIVE") -> ModelVersion:
    return ModelVersion(
        id=uuid4(),
        model_family=family,
        algorithm_name={"NB": "MultinomialNB", "SVM": "LinearSVC"}[family],
        version_label=f"runtime-test-{uuid4().hex[:12]}",
        text_representation="TFIDF_WORD_NGRAM_1_2",
        preprocessing_version=PREPROCESSING_VERSION,
        label_schema_version=LABEL_SCHEMA_VERSION,
        artifact_uri=path.name,
        artifact_checksum=hashlib.sha256(path.read_bytes()).hexdigest(),
        hyperparameters_json={},
        metrics_summary_json={},
        model_status=status,
        registered_by=None,
        approved_by=None,
        approved_at=datetime.now(UTC),
        activated_at=datetime.now(UTC) if status == "ACTIVE" else None,
    )


def test_load_active_classical_model_verifies_registry_and_canonical_labels(
    tmp_path,
) -> None:
    artifact = tmp_path / "nb.joblib"
    _artifact(artifact)
    model = _registry(artifact)
    loaded = load_verified_model(model, artifacts_root=tmp_path)
    assert loaded.model_id == model.id
    assert loaded.model_family == "NB"
    assert loaded.confidence_type == "MODEL_PROBABILITY_UNCALIBRATED"
    assert set(loaded.metadata["class_codes"]) == {item[0] for item in CATEGORIES}


def test_inactive_model_is_rejected(tmp_path) -> None:
    artifact = tmp_path / "nb.joblib"
    _artifact(artifact)
    with pytest.raises(InferenceFailure, match="MODEL_NOT_ACTIVE"):
        load_verified_model(
            _registry(artifact, status="EVALUATED"), artifacts_root=tmp_path
        )


def test_checksum_mismatch_and_path_traversal_are_rejected(tmp_path) -> None:
    artifact = tmp_path / "nb.joblib"
    _artifact(artifact)
    checksum_mismatch = _registry(artifact)
    checksum_mismatch.artifact_checksum = "0" * 64
    with pytest.raises(InferenceFailure, match="ARTIFACT_CHECKSUM_MISMATCH"):
        load_verified_model(checksum_mismatch, artifacts_root=tmp_path)

    traversal = _registry(artifact)
    traversal.artifact_uri = "../nb.joblib"
    with pytest.raises(InferenceFailure, match="ARTIFACT_PATH_INVALID"):
        load_verified_model(traversal, artifacts_root=tmp_path)


def test_model_metadata_and_preprocessing_mismatches_are_rejected(tmp_path) -> None:
    artifact = tmp_path / "nb.joblib"
    _artifact(artifact)
    registry = _registry(artifact)
    registry.preprocessing_version = "unrecognized-preprocessor"
    with pytest.raises(InferenceFailure, match="PREPROCESSING_VERSION_MISMATCH"):
        load_verified_model(registry, artifacts_root=tmp_path)


def test_unknown_artifact_label_map_is_rejected_even_with_matching_checksum(
    tmp_path,
) -> None:
    artifact = tmp_path / "nb.joblib"
    model, metadata = _artifact(artifact)
    metadata["class_codes"] = ["NOT_A_CANONICAL_CATEGORY"]
    save_classical_artifact(model, metadata, artifact)
    registry = _registry(artifact)
    with pytest.raises(InferenceFailure, match="MODEL_ARTIFACT_INVALID"):
        load_verified_model(registry, artifacts_root=tmp_path)


@pytest.mark.parametrize(
    ("family", "score_type"),
    [("NB", "MODEL_PROBABILITY_UNCALIBRATED"), ("SVM", "RAW_DECISION_SCORE")],
)
def test_report_inference_uses_training_preprocessing_and_score_semantics(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
    family: str,
    score_type: str,
) -> None:
    artifact = tmp_path / f"{family.lower()}.joblib"
    _artifact(artifact, family)
    registry = _registry(artifact, family)
    db_session.add(registry)
    user = User(
        email=f"inference-runtime-{uuid4().hex}@example.test",
        role_codes=["CITIZEN"],
    )
    db_session.add(user)
    db_session.flush()
    report = Report(
        user_id=user.id,
        raw_content="Đèn tín hiệu giao thông không hoạt động.",
        status="SUBMITTED",
    )
    db_session.add(report)
    db_session.flush()
    monkeypatch.setattr(
        "app.ml.inference_runtime.get_settings",
        lambda: type("Settings", (), {"model_artifacts_dir": tmp_path})(),
    )

    response = infer_report(db_session, ActiveModelRuntime(), report.id)
    assert response["inference_status"] == "SUCCEEDED"
    assert response["confidence_type"] == score_type
    assert response["predicted_category"]["category_code"] in {
        item[0] for item in CATEGORIES
    }
    preprocessing = response["preprocessing_run"]
    assert preprocessing["processed_text"] == preprocess_text(report.raw_content)
    assert preprocessing["preprocessing_version"] == PREPROCESSING_VERSION
    assert preprocessing["input_fingerprint"]


def test_inference_timeout_returns_failure_instead_of_prediction(
    db_session: Session, monkeypatch: pytest.MonkeyPatch, tmp_path
) -> None:
    artifact = tmp_path / "nb.joblib"
    _artifact(artifact)
    registry = _registry(artifact)
    db_session.add(registry)
    user = User(
        email=f"inference-timeout-{uuid4().hex}@example.test", role_codes=["CITIZEN"]
    )
    db_session.add(user)
    db_session.flush()
    report = Report(
        user_id=user.id, raw_content="Một phản ánh kiểm thử.", status="SUBMITTED"
    )
    db_session.add(report)
    db_session.flush()
    monkeypatch.setattr(
        "app.ml.inference_runtime.get_settings",
        lambda: type("Settings", (), {"model_artifacts_dir": tmp_path})(),
    )
    monkeypatch.setattr(inference_runtime, "INFERENCE_TIMEOUT_SECONDS", -1)
    with pytest.raises(InferenceFailure, match="INFERENCE_TIMEOUT"):
        infer_report(db_session, ActiveModelRuntime(), report.id)


def test_registry_runtime_refuses_to_fallback_when_no_model_is_active(
    db_session: Session,
) -> None:
    with pytest.raises(InferenceFailure, match="NO_ACTIVE_MODEL"):
        ActiveModelRuntime().resolve(db_session)


def test_internal_endpoint_authenticates_before_parsing_payload(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class NoActiveSession:
        def scalar(self, _query):
            return None

        def close(self):
            return None

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            self.close()

    monkeypatch.setattr(inference_service, "SessionLocal", lambda: NoActiveSession())
    monkeypatch.setattr(
        inference_service,
        "get_settings",
        lambda: type(
            "Settings", (), {"ml_internal_token": SecretStr("test-internal-token")}
        )(),
    )
    with TestClient(inference_service.app) as client:
        missing = client.post("/internal/v1/predict", json={"not_report_id": True})
        invalid = client.post(
            "/internal/v1/predict", headers={"Authorization": "Bearer wrong"}, json={}
        )
        malformed = client.post(
            "/internal/v1/predict",
            headers={"Authorization": "Bearer test-internal-token"},
            json={"report_id": "not-a-uuid"},
        )
        oversized = client.post(
            "/internal/v1/predict",
            headers={"Authorization": "Bearer test-internal-token"},
            content=b"{" + b" " * 4096 + b"}",
        )
        live = client.get("/health/live")
        ready = client.get("/health/ready")

    assert missing.status_code == 401
    assert invalid.status_code == 401
    assert malformed.status_code == 422
    assert malformed.json() == {"code": "MALFORMED_REQUEST"}
    assert oversized.status_code == 413
    assert live.status_code == 200
    assert ready.status_code == 503


def test_internal_endpoint_accepts_uuid_from_json_and_returns_prediction(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class NoActiveSession:
        def scalar(self, _query):
            return None

        def close(self):
            return None

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            self.close()

    expected = {
        "inference_status": "SUCCEEDED",
        "confidence_type": "RAW_DECISION_SCORE",
    }
    monkeypatch.setattr(inference_service, "SessionLocal", lambda: NoActiveSession())
    monkeypatch.setattr(
        inference_service,
        "get_settings",
        lambda: type(
            "Settings", (), {"ml_internal_token": SecretStr("test-internal-token")}
        )(),
    )
    monkeypatch.setattr(inference_service, "infer_report", lambda *_args: expected)
    report_id = uuid4()
    with TestClient(inference_service.app) as client:
        response = client.post(
            "/internal/v1/predict",
            headers={"Authorization": "Bearer test-internal-token"},
            json={"report_id": str(report_id)},
        )
    assert response.status_code == 200
    assert response.json() == {"data": expected}
