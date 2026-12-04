from __future__ import annotations

import hmac
import logging
import math
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.db.models import IncidentCategory, ModelVersion, Report
from app.db.seed import CATEGORIES
from app.ml.classical import load_classical_artifact, predict_classical
from app.ml.contracts import LABEL_SCHEMA_VERSION
from app.ml.preprocessing import (
    PREPROCESSING_VERSION,
    preprocessing_metadata,
    text_fingerprint,
)
from app.services.model_artifacts import (
    ArtifactStorageError,
    resolve_artifact_path,
    sha256_file,
)

logger = logging.getLogger(__name__)

EXPECTED_FAMILIES = {"NB", "SVM", "CNN_1D", "LSTM"}
EXPECTED_TEXT_REPRESENTATIONS = {
    "NB": "TFIDF_WORD_NGRAM_1_2",
    "SVM": "TFIDF_WORD_NGRAM_1_2",
    "CNN_1D": "TOKEN_IDS_VOCAB",
    "LSTM": "TOKEN_IDS_VOCAB",
}
EXPECTED_ALGORITHMS = {
    "NB": "MultinomialNB",
    "SVM": "LinearSVC",
    "CNN_1D": "TextCNN1D",
    "LSTM": "BidirectionalLSTM",
}
EXPECTED_CONFIDENCE_TYPES = {
    "NB": "MODEL_PROBABILITY_UNCALIBRATED",
    "SVM": "RAW_DECISION_SCORE",
    "CNN_1D": "MODEL_PROBABILITY_UNCALIBRATED",
    "LSTM": "MODEL_PROBABILITY_UNCALIBRATED",
}
MAX_REPORT_TEXT_CHARS = 20_000
INFERENCE_TIMEOUT_SECONDS = 7.0


class InferenceFailure(Exception):
    def __init__(self, code: str, *, status_code: int = 503):
        super().__init__(code)
        self.code = code
        self.status_code = status_code


@dataclass(frozen=True)
class LoadedModel:
    model_id: UUID
    model_family: str
    algorithm_name: str
    version_label: str
    preprocessing_version: str
    label_schema_version: str
    confidence_type: str
    artifact: Any
    metadata: dict[str, Any]


def _expected_category_codes() -> tuple[str, ...]:
    return tuple(item[0] for item in CATEGORIES)


def _metadata_for_classical(
    model: Any, metadata: Any, registry: ModelVersion
) -> dict[str, Any]:
    if not isinstance(metadata, dict):
        raise TypeError("Invalid classical metadata.")
    family = metadata.get("model_family")
    codes = metadata.get("class_codes")
    if family != registry.model_family or not isinstance(codes, list):
        raise ValueError("Classical family or label mapping mismatch.")
    if any(not isinstance(code, str) for code in codes) or len(set(codes)) != len(
        codes
    ):
        raise ValueError("Invalid classical label mapping.")
    if set(codes) != set(_expected_category_codes()) or len(codes) != 11:
        raise ValueError(
            "Classical label mapping is not the canonical 11-category catalog."
        )
    if metadata.get("preprocessing_version") != registry.preprocessing_version:
        raise ValueError("Classical preprocessing version mismatch.")
    if metadata.get("text_representation") != registry.text_representation:
        raise ValueError("Classical text representation mismatch.")
    if metadata.get("algorithm_name") != registry.algorithm_name:
        raise ValueError("Classical algorithm metadata mismatch.")
    classifier = model.named_steps.get("classifier")
    if classifier is None or [str(code) for code in classifier.classes_] != codes:
        raise ValueError("Classifier classes do not match the stored label mapping.")
    if (
        metadata.get("confidence_type")
        != EXPECTED_CONFIDENCE_TYPES[registry.model_family]
    ):
        raise ValueError("Classical confidence semantics mismatch.")
    if registry.model_family == "NB" and not hasattr(model, "predict_proba"):
        raise ValueError("Naive Bayes probability output is unavailable.")
    if registry.model_family == "SVM" and not hasattr(model, "decision_function"):
        raise ValueError("SVM decision score output is unavailable.")
    return metadata


def _load_neural_artifact(
    path: Path, registry: ModelVersion
) -> tuple[Any, dict[str, Any]]:
    # Import optional ML dependencies only in the isolated inference process.
    from app.ml.neural import load_neural_artifact

    model, artifact = load_neural_artifact(path)
    if not isinstance(artifact, dict):
        raise TypeError("Invalid neural artifact metadata.")
    codes = artifact.get("class_codes")
    if artifact.get("model_family") != registry.model_family:
        raise ValueError("Neural model family mismatch.")
    if not isinstance(codes, list) or any(not isinstance(code, str) for code in codes):
        raise ValueError("Invalid neural label mapping.")
    if (
        len(codes) != 11
        or len(set(codes)) != 11
        or set(codes) != set(_expected_category_codes())
    ):
        raise ValueError(
            "Neural label mapping is not the canonical 11-category catalog."
        )
    if artifact.get("preprocessing_version") != registry.preprocessing_version:
        raise ValueError("Neural preprocessing version mismatch.")
    if (
        not isinstance(artifact.get("vocabulary"), dict)
        or not {"<PAD>", "<UNK>"} <= artifact["vocabulary"].keys()
    ):
        raise ValueError("Neural vocabulary is invalid.")
    if artifact.get("max_length") != 160:
        raise ValueError("Neural sequence metadata is incompatible.")
    return model, artifact


def load_verified_model(
    registry: ModelVersion, *, artifacts_root: Path | None = None
) -> LoadedModel:
    if registry.model_status != "ACTIVE":
        raise InferenceFailure("MODEL_NOT_ACTIVE", status_code=409)
    if registry.model_family not in EXPECTED_FAMILIES:
        raise InferenceFailure("MODEL_FAMILY_UNSUPPORTED")
    if registry.algorithm_name != EXPECTED_ALGORITHMS[registry.model_family]:
        raise InferenceFailure("MODEL_METADATA_MISMATCH")
    if (
        registry.text_representation
        != EXPECTED_TEXT_REPRESENTATIONS[registry.model_family]
    ):
        raise InferenceFailure("MODEL_METADATA_MISMATCH")
    if registry.preprocessing_version != PREPROCESSING_VERSION:
        raise InferenceFailure("PREPROCESSING_VERSION_MISMATCH")
    if registry.label_schema_version != LABEL_SCHEMA_VERSION:
        raise InferenceFailure("LABEL_SCHEMA_VERSION_MISMATCH")

    root = artifacts_root or get_settings().model_artifacts_dir
    try:
        path = resolve_artifact_path(registry.artifact_uri, root)
    except ArtifactStorageError as exc:
        code = (
            "ARTIFACT_PATH_INVALID"
            if "escapes" in str(exc) or "relative" in str(exc)
            else "ARTIFACT_MISSING"
        )
        raise InferenceFailure(code) from None
    try:
        checksum = sha256_file(path)
    except OSError:
        raise InferenceFailure("ARTIFACT_UNREADABLE") from None
    if not hmac.compare_digest(
        checksum.casefold(), registry.artifact_checksum.casefold()
    ):
        raise InferenceFailure("ARTIFACT_CHECKSUM_MISMATCH")

    try:
        if registry.model_family in {"NB", "SVM"}:
            artifact, metadata = load_classical_artifact(path)
            metadata = _metadata_for_classical(artifact, metadata, registry)
        else:
            artifact, metadata = _load_neural_artifact(path, registry)
    except InferenceFailure:
        raise
    except Exception:  # noqa: BLE001 - sanitize library-specific deserialization errors
        raise InferenceFailure("MODEL_ARTIFACT_INVALID") from None

    return LoadedModel(
        model_id=registry.id,
        model_family=registry.model_family,
        algorithm_name=registry.algorithm_name,
        version_label=registry.version_label,
        preprocessing_version=registry.preprocessing_version,
        label_schema_version=registry.label_schema_version,
        confidence_type=EXPECTED_CONFIDENCE_TYPES[registry.model_family],
        artifact=artifact,
        metadata=metadata,
    )


class ActiveModelRuntime:
    """Resolve registry state and atomically swap complete, verified model objects."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._active: LoadedModel | None = None

    def clear(self) -> None:
        with self._lock:
            self._active = None

    def resolve(self, session: Session) -> LoadedModel:
        try:
            registry_model = session.scalar(
                select(ModelVersion).where(ModelVersion.model_status == "ACTIVE")
            )
        except SQLAlchemyError:
            raise InferenceFailure("MODEL_REGISTRY_UNAVAILABLE") from None
        if registry_model is None:
            self.clear()
            raise InferenceFailure("NO_ACTIVE_MODEL", status_code=409)

        try:
            active_codes = tuple(
                session.scalars(
                    select(IncidentCategory.category_code)
                    .where(IncidentCategory.is_active.is_(True))
                    .order_by(IncidentCategory.sort_order)
                ).all()
            )
        except SQLAlchemyError:
            raise InferenceFailure("MODEL_REGISTRY_UNAVAILABLE") from None
        if len(active_codes) != 11 or set(active_codes) != set(
            _expected_category_codes()
        ):
            raise InferenceFailure("CATEGORY_CATALOG_MISMATCH")

        with self._lock:
            active = self._active
            if active is not None and active.model_id == registry_model.id:
                return active

        try:
            loaded = load_verified_model(registry_model)
        except InferenceFailure:
            with self._lock:
                if (
                    self._active is not None
                    and self._active.model_id != registry_model.id
                ):
                    self._active = None
            raise
        # Recheck after disk IO/deserialization so a model retired during reload
        # is never installed as the current generation.
        current_registry_id = session.scalar(
            select(ModelVersion.id).where(ModelVersion.model_status == "ACTIVE")
        )
        if current_registry_id != registry_model.id:
            raise InferenceFailure("ACTIVE_MODEL_CHANGED_DURING_LOAD", status_code=503)
        with self._lock:
            self._active = loaded
        return loaded


def infer_report(
    session: Session, runtime: ActiveModelRuntime, report_id: UUID
) -> dict[str, Any]:
    loaded = runtime.resolve(session)
    report = session.get(Report, report_id)
    if report is None:
        raise InferenceFailure("REPORT_NOT_FOUND", status_code=404)
    raw_content = report.raw_content
    if not isinstance(raw_content, str) or not raw_content.strip():
        raise InferenceFailure("INVALID_INPUT", status_code=422)
    if len(raw_content) > MAX_REPORT_TEXT_CHARS:
        raise InferenceFailure("INVALID_INPUT", status_code=422)
    # Release the DB transaction before CPU-bound preprocessing and inference.
    session.rollback()

    started = time.monotonic()
    try:
        if loaded.model_family in {"NB", "SVM"}:
            prediction = predict_classical(
                loaded.artifact, loaded.metadata, raw_content
            )
        else:
            from app.ml.neural import predict_neural

            prediction = predict_neural(loaded.artifact, loaded.metadata, raw_content)
    except (TypeError, ValueError):
        raise InferenceFailure("INVALID_INPUT", status_code=422) from None
    except Exception:  # noqa: BLE001 - inference failures must not expose internals
        logger.warning(
            "Inference failed model_id=%s family=%s",
            loaded.model_id,
            loaded.model_family,
        )
        raise InferenceFailure("INFERENCE_EXECUTION_FAILED") from None

    elapsed_ms = int((time.monotonic() - started) * 1000)
    if (time.monotonic() - started) > INFERENCE_TIMEOUT_SECONDS:
        raise InferenceFailure("INFERENCE_TIMEOUT", status_code=504)
    category_code = prediction.get("category_code")
    if (
        not isinstance(category_code, str)
        or category_code not in _expected_category_codes()
    ):
        raise InferenceFailure("UNKNOWN_MODEL_LABEL")
    if prediction.get("confidence_type") != loaded.confidence_type:
        raise InferenceFailure("SCORE_SEMANTICS_MISMATCH")
    try:
        score = float(prediction["confidence_value"])
    except (KeyError, TypeError, ValueError):
        raise InferenceFailure("SCORE_INVALID") from None
    if not math.isfinite(score):
        raise InferenceFailure("SCORE_INVALID")
    if loaded.confidence_type != "RAW_DECISION_SCORE" and not 0.0 <= score <= 1.0:
        raise InferenceFailure("SCORE_INVALID")
    if loaded.confidence_type == "RAW_DECISION_SCORE" and abs(score) > 99.9999999999:
        raise InferenceFailure("SCORE_OUT_OF_RANGE")
    if prediction.get("preprocessing_version") != loaded.preprocessing_version:
        raise InferenceFailure("PREPROCESSING_VERSION_MISMATCH")
    processed_text = prediction.get("processed_text")
    if not isinstance(processed_text, str) or not processed_text:
        raise InferenceFailure("PREPROCESSING_FAILED")

    prep = preprocessing_metadata()
    normalization = {
        "unicode_normalization": prep["unicode_normalization"],
        "case_normalization": prep["case_normalization"],
        "whitespace_normalization": prep["whitespace_normalization"],
        "stopword_policy": prep["stopword_policy"],
    }
    return {
        "inference_status": "SUCCEEDED",
        "model_version_id": str(loaded.model_id),
        "predicted_category": {"category_code": category_code},
        "confidence_value": score,
        "confidence_type": loaded.confidence_type,
        "needs_review": True,
        "processing_time_ms": elapsed_ms,
        "preprocessing_version": loaded.preprocessing_version,
        "preprocessing_run": {
            "id": str(uuid4()),
            "preprocessing_version": loaded.preprocessing_version,
            "pipeline_name": loaded.algorithm_name,
            "tokenizer_name": prep["tokenizer_name"],
            "tokenizer_version": prep["tokenizer_version"],
            "normalization_config_json": normalization,
            "stopword_config_json": {"policy": "none"},
            "processed_text": processed_text,
            "input_fingerprint": text_fingerprint(raw_content),
            "processing_status": "SUCCEEDED",
            "processing_time_ms": elapsed_ms,
        },
    }
