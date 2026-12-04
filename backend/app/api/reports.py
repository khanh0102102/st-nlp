from __future__ import annotations

import logging
import uuid
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal, InvalidOperation
from uuid import UUID

import httpx

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import String, cast, desc, func, or_, select, text
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user, get_db, require_roles
from app.core.config import get_settings
from app.db.models import (
    IncidentCategory, ModelVersion, Prediction, PredictionReview,
    PreprocessingRun, Report, ReportAttachment, User,
)
from app.infrastructure.audit import append_audit_event, read_resource_audit_events
from app.schemas.profile import CitizenProfilePatch, CitizenProfileResponse

citizen_router = APIRouter(prefix="/api/v1", tags=["citizen"])
admin_router = APIRouter(prefix="/api/v1/admin", tags=["admin"])
catalog_router = APIRouter(prefix="/api/v1", tags=["catalog"])

MAX_PAGE_SIZE = 100
VALID_WORKFLOW = {
    "SUBMITTED": {"UNDER_REVIEW", "REJECTED"},
    "UNDER_REVIEW": {"IN_PROGRESS", "REJECTED"},
    "IN_PROGRESS": {"RESOLVED", "REJECTED"},
    "RESOLVED": {"CLOSED"},
    "REJECTED": {"CLOSED"},
    "CLOSED": set(),
}


class ReportCreate(BaseModel):
    raw_content: str = Field(min_length=1, max_length=20000)
    address: str | None = Field(default=None, max_length=2000)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)


class ReviewCreate(BaseModel):
    category_code: str = Field(min_length=1, max_length=50)
    prediction_id: UUID | None = None
    expected_latest_review_id: UUID | None
    expected_final_category_id: UUID | None
    note: str | None = Field(default=None, max_length=2000)


class StatusPatch(BaseModel):
    status: str = Field(min_length=1, max_length=40)
    expected_status: str = Field(min_length=1, max_length=40)


def _category_payload(category: IncidentCategory | None):
    if category is None:
        return None
    return {
        "id": str(category.id),
        "category_code": category.category_code,
        "category_name": category.category_name,
        "sort_order": category.sort_order,
    }


def _report_payload(
    report: Report,
    category: IncidentCategory | None = None,
    *,
    include_owner: bool = False,
):
    data = {
        "id": str(report.id),
        "raw_content": report.raw_content,
        "address": report.address,
        "latitude": float(report.latitude) if report.latitude is not None else None,
        "longitude": float(report.longitude) if report.longitude is not None else None,
        "status": report.status,
        "final_category": _category_payload(category),
        "submitted_at": report.submitted_at.isoformat(),
        "created_at": report.created_at.isoformat(),
        "updated_at": report.updated_at.isoformat(),
    }
    if include_owner:
        data["user_id"] = str(report.user_id)
    return data


def _owned_report(session: Session, report_id: UUID, user_id: UUID) -> Report:
    report = session.scalar(
        select(Report).where(Report.id == report_id, Report.user_id == user_id)
    )
    if report is None:
        raise HTTPException(status_code=404, detail="Report not found.")
    return report


def _audit(
    request: Request,
    *,
    actor_id: UUID | None,
    action: str,
    resource_type: str,
    resource_id: UUID,
    details: dict | None = None,
    outcome: str = "SUCCEEDED",
) -> bool:
    request_id = getattr(request.state, "request_id", None)
    try:
        append_audit_event(
            actor_id=actor_id,
            action=action,
            resource_type=resource_type,
            resource_id=resource_id,
            outcome=outcome,
            request_id=request_id,
            details=details,
        )
        return True
    except Exception:
        logging.getLogger(__name__).exception(
            "Local audit sink write failed action=%s request_id=%s",
            action,
            request_id,
        )
        return False


INFERENCE_TIMEOUT_SECONDS = 8.0
ALLOWED_INFERENCE_STATUSES = {
    "PENDING",
    "SUCCEEDED",
    "INSUFFICIENT_INFORMATION",
    "INVALID_INPUT",
    "INFERENCE_FAILED",
}
ALLOWED_CONFIDENCE_TYPES = {
    "RAW_DECISION_SCORE",
    "MODEL_PROBABILITY_UNCALIBRATED",
    "CALIBRATED_PROBABILITY",
}
INTERNAL_INFERENCE_ERROR_CODES = {
    "NO_ACTIVE_MODEL",
    "MODEL_REGISTRY_UNAVAILABLE",
    "MODEL_FAMILY_UNSUPPORTED",
    "MODEL_METADATA_MISMATCH",
    "PREPROCESSING_VERSION_MISMATCH",
    "LABEL_SCHEMA_VERSION_MISMATCH",
    "CATEGORY_CATALOG_MISMATCH",
    "ARTIFACT_PATH_INVALID",
    "ARTIFACT_MISSING",
    "ARTIFACT_UNREADABLE",
    "ARTIFACT_CHECKSUM_MISMATCH",
    "MODEL_ARTIFACT_INVALID",
    "INVALID_INPUT",
    "PREPROCESSING_FAILED",
    "UNKNOWN_MODEL_LABEL",
    "SCORE_SEMANTICS_MISMATCH",
    "SCORE_INVALID",
    "SCORE_OUT_OF_RANGE",
    "INFERENCE_TIMEOUT",
    "INFERENCE_EXECUTION_FAILED",
    "INFERENCE_SERVICE_UNAVAILABLE",
    "ACTIVE_MODEL_CHANGED_DURING_LOAD",
}


def _request_ml_prediction(
    report_id: UUID,
    *,
    ml_service_url: str,
    ml_internal_token: str,
) -> tuple[dict | None, str | None]:
    """Call the inference service only after the report transaction has committed."""
    if not ml_service_url.strip():
        return None, "ML_SERVICE_NOT_CONFIGURED"

    try:
        with httpx.Client(
            timeout=httpx.Timeout(INFERENCE_TIMEOUT_SECONDS, connect=2.0)
        ) as client:
            response = client.post(
                ml_service_url.rstrip("/") + "/internal/v1/predict",
                headers={"Authorization": f"Bearer {ml_internal_token}"},
                json={"report_id": str(report_id)},
            )
    except httpx.TimeoutException:
        logging.getLogger(__name__).warning(
            "ML inference timed out report_id=%s", report_id
        )
        return None, "ML_SERVICE_TIMEOUT"
    except httpx.HTTPError as exc:
        logging.getLogger(__name__).warning(
            "ML inference request failed exception_type=%s report_id=%s",
            type(exc).__name__,
            report_id,
        )
        return None, "ML_SERVICE_UNAVAILABLE"

    if response.status_code != 200:
        code = None
        try:
            error_body = response.json()
            candidate_code = error_body.get("code") if isinstance(error_body, dict) else None
            if isinstance(candidate_code, str) and candidate_code in INTERNAL_INFERENCE_ERROR_CODES:
                code = candidate_code
        except (ValueError, TypeError, AttributeError):
            pass
        if response.status_code == 409:
            code = code or "NO_ACTIVE_MODEL"
        elif response.status_code == 504:
            code = code or "ML_SERVICE_TIMEOUT"
        elif response.status_code == 401:
            code = code or "ML_SERVICE_AUTH_FAILED"
        elif response.status_code >= 500:
            code = code or "ML_SERVICE_UNAVAILABLE"
        else:
            code = code or "ML_SERVICE_REJECTED"
        logging.getLogger(__name__).warning(
            "ML inference returned HTTP %s report_id=%s",
            response.status_code,
            report_id,
        )
        return None, code

    try:
        body = response.json()
    except (ValueError, TypeError):
        return None, "ML_RESPONSE_MALFORMED"

    candidate = body.get("data") if isinstance(body, dict) else None
    if not isinstance(candidate, dict):
        return None, "ML_RESPONSE_MALFORMED"
    return candidate, None


def _candidate_model(
    session: Session,
    candidate: dict,
    inference_status: str,
) -> tuple[ModelVersion | None, str | None]:
    model_value = candidate.get("model_version_id")
    if model_value is None and isinstance(candidate.get("model_version"), dict):
        model_value = candidate["model_version"].get("id")

    if model_value is None:
        return (
            (None, "MODEL_NOT_FOUND")
            if inference_status == "SUCCEEDED"
            else (None, None)
        )

    try:
        model_id = UUID(str(model_value))
    except (ValueError, TypeError, AttributeError):
        return None, "MODEL_NOT_FOUND"

    model = session.get(ModelVersion, model_id)
    if model is None:
        return None, "MODEL_NOT_FOUND"
    return model, None


def _candidate_category(
    session: Session,
    candidate: dict,
) -> tuple[IncidentCategory | None, str | None]:
    value = candidate.get("predicted_category")
    if value is None:
        value = candidate.get("predicted_category_id")

    category_id_value = None
    category_code_value = None
    if isinstance(value, dict):
        category_id_value = value.get("id") or value.get("category_id")
        category_code_value = value.get("category_code")
    elif isinstance(value, str):
        try:
            UUID(value)
            category_id_value = value
        except ValueError:
            category_code_value = value
    else:
        return None, "INVALID_CATEGORY"

    category_by_id = None
    if category_id_value is not None:
        try:
            category_by_id = session.get(IncidentCategory, UUID(str(category_id_value)))
        except (ValueError, TypeError, AttributeError):
            return None, "INVALID_CATEGORY"
        if category_by_id is None or not category_by_id.is_active:
            return None, "INVALID_CATEGORY"

    category_by_code = None
    if category_code_value is not None:
        if not isinstance(category_code_value, str) or not category_code_value.strip():
            return None, "INVALID_CATEGORY"
        category_by_code = session.scalar(
            select(IncidentCategory).where(
                IncidentCategory.category_code == category_code_value.strip(),
                IncidentCategory.is_active.is_(True),
            )
        )
        if category_by_code is None:
            return None, "INVALID_CATEGORY"

    if (
        category_by_id is not None
        and category_by_code is not None
        and category_by_id.id != category_by_code.id
    ):
        return None, "INVALID_CATEGORY"
    category = category_by_id or category_by_code
    return (category, None) if category is not None else (None, "INVALID_CATEGORY")


def _candidate_confidence(candidate: dict) -> tuple[Decimal | None, str | None, str | None]:
    raw_value = candidate.get("confidence_value")
    confidence_type = candidate.get("confidence_type")
    if confidence_type is not None and (
        not isinstance(confidence_type, str)
        or confidence_type not in ALLOWED_CONFIDENCE_TYPES
    ):
        return None, None, "ML_RESPONSE_MALFORMED"
    if raw_value is None:
        return None, confidence_type, None
    if isinstance(raw_value, bool):
        return None, None, "ML_RESPONSE_MALFORMED"

    try:
        value = Decimal(str(raw_value))
    except (InvalidOperation, ValueError, TypeError):
        return None, None, "ML_RESPONSE_MALFORMED"

    # predictions.confidence_value is NUMERIC(12, 10): retain only values
    # representable by that column instead of letting the DB silently overflow.
    if not value.is_finite() or abs(value) > Decimal("99.9999999999"):
        return None, None, "ML_RESPONSE_MALFORMED"
    if confidence_type is None:
        return None, None, "ML_RESPONSE_MALFORMED"
    if (
        confidence_type != "RAW_DECISION_SCORE"
        and not Decimal("0") <= value <= Decimal("1")
    ):
        return None, None, "ML_RESPONSE_MALFORMED"
    return value, confidence_type, None


def _candidate_preprocessing(
    session: Session,
    report_id: UUID,
    candidate: dict,
    model: ModelVersion | None,
    *,
    transport_error: str | None,
) -> tuple[PreprocessingRun, str | None]:
    metadata = candidate.get("preprocessing_run")
    if metadata is None:
        metadata = candidate.get("preprocessing")
    if metadata is None:
        metadata = {}
    if not isinstance(metadata, dict):
        metadata = {}
        metadata_error = "ML_RESPONSE_MALFORMED"
    else:
        metadata_error = None

    run_id_value = candidate.get("preprocessing_run_id") or metadata.get("id")
    if run_id_value is None:
        run_id = uuid.uuid4()
    else:
        try:
            run_id = UUID(str(run_id_value))
        except (ValueError, TypeError, AttributeError):
            run_id = uuid.uuid4()
            metadata_error = metadata_error or "ML_RESPONSE_MALFORMED"

    existing = session.get(PreprocessingRun, run_id)
    if existing is not None:
        existing_prediction_id = session.scalar(
            select(Prediction.id).where(
                Prediction.preprocessing_run_id == existing.id
            ).limit(1)
        )
        if existing.report_id != report_id or existing_prediction_id is not None:
            mismatch_code = (
                "PREPROCESSING_RUN_MISMATCH"
                if existing.report_id != report_id
                else "PREPROCESSING_RUN_ALREADY_USED"
            )
            return (
                PreprocessingRun(
                    id=uuid.uuid4(),
                    report_id=report_id,
                    preprocessing_version="nlp-not-configured",
                    pipeline_name="not-run",
                    normalization_config_json={"status": "not_run"},
                    processing_status="SKIPPED",
                    error_code=mismatch_code,
                ),
                mismatch_code,
            )
        if (
            model is not None
            and existing.preprocessing_version != model.preprocessing_version
        ):
            return existing, "PREPROCESSING_VERSION_MISMATCH"
        return existing, metadata_error

    preprocessing_version = (
        candidate.get("preprocessing_version")
        or metadata.get("preprocessing_version")
        or (model.preprocessing_version if model is not None else "nlp-not-configured")
    )
    pipeline_name = (
        metadata.get("pipeline_name")
        or candidate.get("pipeline_name")
        or (model.algorithm_name if model is not None else "not-run")
    )
    if (
        not isinstance(preprocessing_version, str)
        or not preprocessing_version.strip()
        or len(preprocessing_version) > 80
    ):
        preprocessing_version = (
            model.preprocessing_version if model is not None else "nlp-not-configured"
        )
        metadata_error = metadata_error or "ML_RESPONSE_MALFORMED"
    if (
        not isinstance(pipeline_name, str)
        or not pipeline_name.strip()
        or len(pipeline_name) > 100
    ):
        pipeline_name = "not-run"
        metadata_error = metadata_error or "ML_RESPONSE_MALFORMED"

    if (
        model is not None
        and preprocessing_version != model.preprocessing_version
    ):
        metadata_error = metadata_error or "PREPROCESSING_VERSION_MISMATCH"

    normalization = (
        metadata.get("normalization_config_json")
        or metadata.get("normalization_config")
        or candidate.get("normalization_config_json")
        or {}
    )
    stopwords = metadata.get("stopword_config_json") or metadata.get("stopword_config")
    if not isinstance(normalization, dict) or (
        stopwords is not None and not isinstance(stopwords, dict)
    ):
        normalization = {}
        stopwords = None
        metadata_error = metadata_error or "ML_RESPONSE_MALFORMED"

    processed_text = metadata.get("processed_text", candidate.get("processed_text"))
    if processed_text is not None and not isinstance(processed_text, str):
        processed_text = None
        metadata_error = metadata_error or "ML_RESPONSE_MALFORMED"

    input_fingerprint = metadata.get("input_fingerprint")
    if input_fingerprint is not None and (
        not isinstance(input_fingerprint, str)
        or len(input_fingerprint) != 64
        or any(character not in "0123456789abcdef" for character in input_fingerprint.lower())
    ):
        input_fingerprint = None
        metadata_error = metadata_error or "ML_RESPONSE_MALFORMED"

    run_status = (
        metadata.get("processing_status")
        or candidate.get("preprocessing_status")
    )
    if run_status is None:
        candidate_status = candidate.get("inference_status")
        if (
            transport_error
            or not isinstance(candidate_status, str)
            or candidate_status == "PENDING"
        ):
            run_status = "SKIPPED"
        elif candidate_status == "INFERENCE_FAILED":
            run_status = "FAILED"
        elif candidate_status in {"SUCCEEDED", "INSUFFICIENT_INFORMATION"}:
            run_status = "SUCCEEDED"
        else:
            run_status = "FAILED"
    if (
        not isinstance(run_status, str)
        or run_status not in {"SUCCEEDED", "FAILED", "SKIPPED"}
    ):
        run_status = "FAILED"
        metadata_error = metadata_error or "ML_RESPONSE_MALFORMED"

    processing_time_ms = metadata.get(
        "processing_time_ms", candidate.get("preprocessing_time_ms")
    )
    if processing_time_ms is not None and (
        isinstance(processing_time_ms, bool)
        or not isinstance(processing_time_ms, int)
        or processing_time_ms < 0
        or processing_time_ms > 9_223_372_036_854_775_807
    ):
        processing_time_ms = None
        metadata_error = metadata_error or "ML_RESPONSE_MALFORMED"

    tokenizer_name = metadata.get("tokenizer_name")
    tokenizer_version = metadata.get("tokenizer_version")
    if tokenizer_name is not None and not isinstance(tokenizer_name, str):
        tokenizer_name = None
        metadata_error = metadata_error or "ML_RESPONSE_MALFORMED"
    if tokenizer_version is not None and not isinstance(tokenizer_version, str):
        tokenizer_version = None
        metadata_error = metadata_error or "ML_RESPONSE_MALFORMED"

    run = PreprocessingRun(
        id=run_id,
        report_id=report_id,
        preprocessing_version=preprocessing_version[:80],
        pipeline_name=pipeline_name[:100],
        tokenizer_name=tokenizer_name[:100] if tokenizer_name else None,
        tokenizer_version=tokenizer_version[:80] if tokenizer_version else None,
        normalization_config_json=normalization,
        stopword_config_json=stopwords,
        processed_text=processed_text,
        input_fingerprint=input_fingerprint,
        processing_status=run_status,
        error_code=(
            metadata.get("error_code")[:80]
            if isinstance(metadata.get("error_code"), str)
            else (transport_error if run_status in {"FAILED", "SKIPPED"} else None)
        ),
        processing_time_ms=processing_time_ms,
    )
    return run, metadata_error


def _persist_prediction(
    session: Session,
    report: Report,
    candidate: dict | None,
    *,
    transport_error: str | None = None,
) -> Prediction:
    """Append exactly one prediction after inference; never mutate a prediction row."""
    candidate = candidate if isinstance(candidate, dict) else {}
    requested_status = candidate.get("inference_status")
    status_is_valid = (
        isinstance(requested_status, str)
        and requested_status in ALLOWED_INFERENCE_STATUSES
    )
    inference_status = requested_status if status_is_valid else "INFERENCE_FAILED"
    error_code = transport_error
    if not status_is_valid:
        error_code = error_code or "ML_RESPONSE_MALFORMED"

    model, model_error = _candidate_model(
        session, candidate, inference_status
    )
    error_code = error_code or model_error

    preprocessing, preprocessing_error = _candidate_preprocessing(
        session,
        report.id,
        candidate,
        model,
        transport_error=transport_error,
    )
    error_code = error_code or preprocessing_error

    category = None
    confidence_value = None
    confidence_type = None
    needs_review = True

    if error_code is None and inference_status == "SUCCEEDED":
        category, category_error = _candidate_category(session, candidate)
        error_code = error_code or category_error

        confidence_value, confidence_type, confidence_error = _candidate_confidence(
            candidate
        )
        error_code = error_code or confidence_error

        requested_review = candidate.get("needs_review", True)
        if not isinstance(requested_review, bool):
            error_code = error_code or "ML_RESPONSE_MALFORMED"
        else:
            needs_review = requested_review

        if preprocessing.processing_status != "SUCCEEDED":
            error_code = error_code or "PREPROCESSING_FAILED"

    elif inference_status != "SUCCEEDED":
        # The database contract forbids a category on any non-success row.
        if candidate.get("predicted_category") is not None or candidate.get(
            "predicted_category_id"
        ) is not None:
            error_code = error_code or "ML_RESPONSE_MALFORMED"

    if error_code is not None:
        inference_status = "INFERENCE_FAILED"
        category = None
        confidence_value = None
        confidence_type = None
        needs_review = True

    processing_time_ms = candidate.get("processing_time_ms")
    if processing_time_ms is not None and (
        isinstance(processing_time_ms, bool)
        or not isinstance(processing_time_ms, int)
        or processing_time_ms < 0
        or processing_time_ms > 9_223_372_036_854_775_807
    ):
        processing_time_ms = None
        inference_status = "INFERENCE_FAILED"
        category = None
        confidence_value = None
        confidence_type = None
        needs_review = True
        error_code = error_code or "ML_RESPONSE_MALFORMED"

    candidate_error_code = candidate.get("error_code")
    if candidate_error_code is not None and not isinstance(candidate_error_code, str):
        candidate_error_code = None
        inference_status = "INFERENCE_FAILED"
        category = None
        confidence_value = None
        confidence_type = None
        needs_review = True
        error_code = error_code or "ML_RESPONSE_MALFORMED"

    prediction = Prediction(
        report_id=report.id,
        preprocessing_run_id=preprocessing.id,
        model_version_id=model.id if model is not None else None,
        predicted_category_id=category.id if category is not None else None,
        confidence_value=confidence_value,
        confidence_type=confidence_type,
        needs_review=needs_review,
        inference_status=inference_status,
        error_code=(error_code or candidate_error_code)[:80]
        if (error_code or candidate_error_code) else None,
        processing_time_ms=processing_time_ms,
    )
    # The composite FK on predictions references (preprocessing_run_id,
    # report_id). There is no ORM relationship to express this dependency, so
    # force the preprocessing row into the transaction before adding Prediction.
    session.add(preprocessing)
    session.flush()
    session.add(prediction)
    session.commit()
    session.refresh(prediction)
    return prediction


def _prediction_payload(session: Session, prediction: Prediction) -> dict:
    category = (
        session.get(IncidentCategory, prediction.predicted_category_id)
        if prediction.predicted_category_id else None
    )
    model = (
        session.get(ModelVersion, prediction.model_version_id)
        if prediction.model_version_id else None
    )
    preprocessing = session.get(PreprocessingRun, prediction.preprocessing_run_id)
    return {
        "id": str(prediction.id),
        "predicted_category_id": (
            str(prediction.predicted_category_id)
            if prediction.predicted_category_id else None
        ),
        "predicted_category": _category_payload(category),
        "model_version_id": (
            str(prediction.model_version_id)
            if prediction.model_version_id else None
        ),
        "model_version": model.version_label if model else None,
        "preprocessing_run_id": str(prediction.preprocessing_run_id),
        "preprocessing_version": (
            preprocessing.preprocessing_version if preprocessing else None
        ),
        "confidence_value": (
            float(prediction.confidence_value)
            if prediction.confidence_value is not None else None
        ),
        "confidence_type": prediction.confidence_type,
        "inference_status": prediction.inference_status,
        "needs_review": prediction.needs_review,
        "error_code": prediction.error_code,
        "processing_time_ms": prediction.processing_time_ms,
        "created_at": prediction.created_at.isoformat(),
    }


@catalog_router.get("/categories")
def list_categories(session: Session = Depends(get_db)):
    rows = session.scalars(
        select(IncidentCategory)
        .where(IncidentCategory.is_active.is_(True))
        .order_by(IncidentCategory.sort_order)
    ).all()
    return {"data": [_category_payload(row) for row in rows]}


@citizen_router.get(
    "/citizen/profile",
    response_model=CitizenProfileResponse,
)
def get_profile(
    user: User = Depends(require_roles("CITIZEN")),
):
    # The principal is loaded from the signed, versioned session cookie. There
    # is intentionally no user_id/path parameter: a citizen can only read self.
    return {
        "data": {
            "id": user.id,
            "email": user.email,
            "display_name": user.display_name,
            "avatar_url": user.avatar_url,
        },
        "meta": {},
    }


@citizen_router.patch(
    "/citizen/profile",
    response_model=CitizenProfileResponse,
)
def update_profile(
    payload: CitizenProfilePatch,
    request: Request,
    session: Session = Depends(get_db),
    user: User = Depends(require_roles("CITIZEN")),
):
    # CitizenProfilePatch has extra="forbid"; only display_name/avatar_url can
    # reach this function. Email and all identity/authorization fields remain
    # immutable through this endpoint.
    changed_fields = sorted(payload.model_fields_set)
    if "display_name" in payload.model_fields_set:
        user.display_name = payload.display_name
    if "avatar_url" in payload.model_fields_set:
        user.avatar_url = payload.avatar_url

    session.commit()
    session.refresh(user)

    recorded = _audit(
        request,
        actor_id=user.id,
        action="citizen.profile.updated",
        resource_type="user",
        resource_id=user.id,
        details={"changed_fields": changed_fields},
    )
    return {
        "data": {
            "id": user.id,
            "email": user.email,
            "display_name": user.display_name,
            "avatar_url": user.avatar_url,
        },
        "meta": {"audit_event_recorded": recorded},
    }

@citizen_router.post("/citizen/reports", status_code=status.HTTP_201_CREATED)
def create_report(
    payload: ReportCreate,
    request: Request,
    session: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if "CITIZEN" not in set(user.role_codes or []):
        raise HTTPException(status_code=403, detail="Citizen access required.")
    if (payload.latitude is None) != (payload.longitude is None):
        raise HTTPException(
            status_code=422,
            detail="Latitude and longitude must be provided together.",
        )
    raw_content = payload.raw_content
    if not raw_content.strip():
        raise HTTPException(status_code=422, detail="Report content is required.")

    report = Report(
        user_id=user.id,
        raw_content=raw_content,
        address=payload.address.strip() if payload.address else None,
        latitude=payload.latitude,
        longitude=payload.longitude,
        status="SUBMITTED",
    )
    session.add(report)

    # Phase 1: commit the citizen's report before any network dependency. If ML
    # is slow or down, this transaction is already durable and is never rolled back.
    session.commit()
    session.refresh(report)

    settings = get_settings()
    candidate, transport_error = _request_ml_prediction(
        report.id,
        ml_service_url=settings.ml_service_url,
        ml_internal_token=settings.ml_internal_token.get_secret_value(),
    )

    # Phase 2: append the preprocessing run and exactly one final prediction in a
    # separate transaction. The predictions table is append-only: no placeholder
    # row is inserted and no existing prediction is updated.
    try:
        prediction = _persist_prediction(
            session,
            report,
            candidate,
            transport_error=transport_error,
        )
    except Exception:
        session.rollback()
        logging.getLogger(__name__).exception(
            "Prediction persistence failed after durable report creation report_id=%s",
            report.id,
        )
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Report was saved, but its prediction could not be persisted.",
        ) from None

    # Read the response from the committed row, not from the remote payload.
    prediction_payload = _prediction_payload(session, prediction)
    recorded = _audit(
        request,
        actor_id=user.id,
        action="report.submitted",
        resource_type="report",
        resource_id=report.id,
        details={
            "status": report.status,
            "inference_status": prediction.inference_status,
            "prediction_id": str(prediction.id),
            "model_version_id": (
                str(prediction.model_version_id)
                if prediction.model_version_id else None
            ),
            "preprocessing_run_id": str(prediction.preprocessing_run_id),
            "error_code": prediction.error_code,
            "attachment_count": 0,
        },
    )
    return {
        "data": _report_payload(report),
        "meta": {
            "prediction": prediction_payload,
            "audit_event_recorded": recorded,
        },
    }

@citizen_router.get("/citizen/reports")
def list_my_reports(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=MAX_PAGE_SIZE),
    session: Session = Depends(get_db),
    user: User = Depends(require_roles("CITIZEN")),
):
    # Always scope the query by the authenticated principal. Do not accept an
    # owner identifier from query parameters or the frontend.
    base = select(Report).where(Report.user_id == user.id)
    total = session.scalar(select(func.count()).select_from(base.subquery())) or 0
    # Fetch the latest persisted inference status in the same bounded page
    # query. A scalar subquery uses the report/created_at prediction index and
    # does not expose prediction internals or load the full prediction history.
    latest_prediction_status = (
        select(Prediction.inference_status)
        .where(Prediction.report_id == Report.id)
        .order_by(desc(Prediction.created_at), desc(Prediction.id))
        .limit(1)
        .scalar_subquery()
    )
    rows = session.execute(
        select(Report, latest_prediction_status.label("latest_prediction_status"))
        .where(Report.user_id == user.id)
        .order_by(desc(Report.created_at), desc(Report.id))
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    page_reports = [report for report, _ in rows]

    # Load human-reviewed final categories in one bounded query for this page.
    category_ids = {
        report.final_category_id
        for report in page_reports
        if report.final_category_id
    }
    categories = (
        {
            category.id: category
            for category in session.scalars(
                select(IncidentCategory).where(IncidentCategory.id.in_(category_ids))
            ).all()
        }
        if category_ids else {}
    )

    data = []
    for report, prediction_status in rows:
        payload = _report_payload(
            report,
            categories.get(report.final_category_id),
        )
        payload["latest_prediction_status"] = prediction_status
        data.append(payload)

    return {
        "data": data,
        "meta": {"page": page, "page_size": page_size, "total": total},
    }


@citizen_router.get("/citizen/reports/{report_id}")
def get_my_report(
    report_id: UUID,
    session: Session = Depends(get_db),
    user: User = Depends(require_roles("CITIZEN")),
):
    report = _owned_report(session, report_id, user.id)
    category = (
        session.get(IncidentCategory, report.final_category_id)
        if report.final_category_id else None
    )
    attachments = session.scalars(
        select(ReportAttachment).where(
            ReportAttachment.report_id == report.id,
            ReportAttachment.upload_status == "READY",
        ).order_by(ReportAttachment.created_at)
    ).all()
    return {
        "data": _report_payload(report, category),
        "attachments": [
            {
                "id": str(item.id), "filename": item.original_filename,
                "mime_type": item.verified_mime_type,
                "size_bytes": item.file_size_bytes,
                "created_at": item.created_at.isoformat(),
            } for item in attachments
        ],
    }


@citizen_router.get("/citizen/reports/{report_id}/prediction")
def get_my_prediction(
    report_id: UUID,
    session: Session = Depends(get_db),
    user: User = Depends(require_roles("CITIZEN")),
):
    _owned_report(session, report_id, user.id)
    prediction = session.scalar(
        select(Prediction).where(Prediction.report_id == report_id)
        .order_by(desc(Prediction.created_at), desc(Prediction.id))
        .limit(1)
    )
    if prediction is None:
        raise HTTPException(status_code=404, detail="Prediction not found.")
    return {"data": _prediction_payload(session, prediction)}


@citizen_router.get("/citizen/reports/{report_id}/history")
def get_my_report_history(
    report_id: UUID,
    session: Session = Depends(get_db),
    user: User = Depends(require_roles("CITIZEN")),
):
    _owned_report(session, report_id, user.id)
    try:
        events = read_resource_audit_events(resource_type="report", resource_id=report_id)
    except OSError:
        logging.getLogger(__name__).exception("Audit history read failed")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Audit history is temporarily unavailable.",
        ) from None

    # This is a citizen-facing timeline, not a raw audit-log export. Keep only
    # approved event types and public status/category summaries; never return
    # reviewer notes, actor identifiers, prediction IDs or storage metadata.
    public_actions = {
        "report.submitted", "report.status.changed", "report.reviewed",
    }
    data = []
    for event in events:
        action = event.get("action")
        if action not in public_actions:
            continue
        details = event.get("details")
        details = details if isinstance(details, dict) else {}
        data.append({
            "action": action,
            "timestamp": event.get("timestamp"),
            "status": details.get("to_status") or details.get("status"),
            "inference_status": (
                details.get("inference_status")
                if action == "report.submitted" else None
            ),
            "review_action": (
                details.get("action_code")
                if action == "report.reviewed" else None
            ),
            "category_code": (
                details.get("selected_category_code")
                if action == "report.reviewed" else None
            ),
        })
    return {"data": data}


@admin_router.get("/reports")
def admin_list_reports(
    status_filter: str | None = Query(default=None, alias="status"),
    category_code: str | None = None,
    q: str | None = Query(default=None, max_length=120),
    created_from: date | None = None,
    created_to: date | None = None,
    prediction_status: str | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=MAX_PAGE_SIZE),
    session: Session = Depends(get_db),
    staff: User = Depends(require_roles("RECEIVER", "ADMIN")),
):
    query = select(Report)

    if status_filter:
        if status_filter not in VALID_WORKFLOW:
            raise HTTPException(status_code=422, detail="Invalid report status filter.")
        query = query.where(Report.status == status_filter)

    if category_code:
        category = session.scalar(
            select(IncidentCategory).where(
                IncidentCategory.category_code == category_code,
                IncidentCategory.is_active.is_(True),
            )
        )
        if category is None:
            raise HTTPException(status_code=422, detail="Unknown category code.")
        query = query.where(Report.final_category_id == category.id)

    if q and q.strip():
        search = q.strip()
        query = query.where(or_(
            Report.raw_content.ilike(f"%{search}%"),
            cast(Report.id, String).ilike(f"%{search}%"),
        ))

    if created_from and created_to and created_from > created_to:
        raise HTTPException(
            status_code=422,
            detail="created_from must be on or before created_to.",
        )
    if created_from:
        start_utc = datetime.combine(created_from, time.min, tzinfo=timezone.utc)
        query = query.where(Report.created_at >= start_utc)
    if created_to:
        # Date-only filters represent UTC calendar days. Use an exclusive upper
        # bound so the entire selected end date is included.
        end_exclusive_utc = datetime.combine(
            created_to + timedelta(days=1), time.min, tzinfo=timezone.utc
        )
        query = query.where(Report.created_at < end_exclusive_utc)

    latest_prediction_status = (
        select(Prediction.inference_status)
        .where(Prediction.report_id == Report.id)
        .order_by(desc(Prediction.created_at), desc(Prediction.id))
        .limit(1)
        .scalar_subquery()
    )
    if prediction_status:
        if prediction_status not in ALLOWED_INFERENCE_STATUSES:
            raise HTTPException(
                status_code=422,
                detail="Invalid prediction status filter.",
            )
        query = query.where(latest_prediction_status == prediction_status)

    has_review = (
        select(PredictionReview.id)
        .where(PredictionReview.report_id == Report.id)
        .exists()
    )

    total = session.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = session.execute(
        query.add_columns(
            latest_prediction_status.label("latest_prediction_status"),
            has_review.label("has_review"),
        )
        .order_by(desc(Report.created_at), desc(Report.id))
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()

    reports = [row[0] for row in rows]
    category_ids = [row.final_category_id for row in reports if row.final_category_id]
    categories = {}
    if category_ids:
        categories = {
            item.id: item for item in session.scalars(
                select(IncidentCategory).where(IncidentCategory.id.in_(category_ids))
            ).all()
        }

    data = []
    for report, latest_status, reviewed in rows:
        item = _report_payload(
            report, categories.get(report.final_category_id), include_owner=True
        )
        item["latest_prediction_status"] = latest_status
        item["review_status"] = "REVIEWED" if reviewed else "PENDING_REVIEW"
        data.append(item)

    return {
        "data": data,
        "meta": {"page": page, "page_size": page_size, "total": total},
    }


@admin_router.get("/reports/{report_id}/predictions")
def admin_list_predictions(
    report_id: UUID,
    session: Session = Depends(get_db),
    staff: User = Depends(require_roles("RECEIVER", "ADMIN")),
):
    if session.get(Report, report_id) is None:
        raise HTTPException(status_code=404, detail="Report not found.")
    rows = session.scalars(
        select(Prediction).where(Prediction.report_id == report_id)
        .order_by(desc(Prediction.created_at), desc(Prediction.id))
    ).all()
    return {"data": [_prediction_payload(session, row) for row in rows]}


@admin_router.get("/reports/{report_id}")
def admin_get_report(
    report_id: UUID,
    session: Session = Depends(get_db),
    staff: User = Depends(require_roles("RECEIVER", "ADMIN")),
):
    report = session.get(Report, report_id)
    if report is None:
        raise HTTPException(status_code=404, detail="Report not found.")
    category = session.get(IncidentCategory, report.final_category_id) if report.final_category_id else None
    attachments = session.scalars(
        select(ReportAttachment).where(ReportAttachment.report_id == report.id)
    ).all()
    predictions = session.scalars(
        select(Prediction).where(Prediction.report_id == report.id)
        .order_by(desc(Prediction.created_at), desc(Prediction.id))
    ).all()
    return {
        "data": _report_payload(report, category, include_owner=True),
        "attachments": [
            {
                "id": str(item.id), "filename": item.original_filename,
                "mime_type": item.verified_mime_type,
                "size_bytes": item.file_size_bytes, "status": item.upload_status,
                "created_at": item.created_at.isoformat(),
            } for item in attachments
        ],
        "predictions": [
            _prediction_payload(session, item) for item in predictions
        ],
    }


@admin_router.get("/reports/{report_id}/history")
def admin_get_report_history(
    report_id: UUID,
    session: Session = Depends(get_db),
    staff: User = Depends(require_roles("RECEIVER", "ADMIN")),
):
    if session.get(Report, report_id) is None:
        raise HTTPException(status_code=404, detail="Report not found.")
    try:
        events = read_resource_audit_events(
            resource_type="report",
            resource_id=report_id,
        )
    except OSError:
        logging.getLogger(__name__).exception("Admin report audit history read failed")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Report history is temporarily unavailable.",
        ) from None

    allowed_actions = {
        "report.submitted",
        "report.status.changed",
        "report.reviewed",
    }
    data = []
    for event in events:
        action = event.get("action")
        if action not in allowed_actions:
            continue
        details = event.get("details")
        details = details if isinstance(details, dict) else {}
        data.append({
            "action": action,
            "timestamp": event.get("timestamp"),
            "status": details.get("to_status") or details.get("status"),
            "inference_status": (
                details.get("inference_status")
                if action == "report.submitted" else None
            ),
            "review_action": (
                details.get("action_code")
                if action == "report.reviewed" else None
            ),
            "category_code": (
                details.get("selected_category_code")
                if action == "report.reviewed" else None
            ),
        })
    return {"data": data}


@admin_router.post("/reports/{report_id}/reviews", status_code=status.HTTP_201_CREATED)
def create_review(
    report_id: UUID,
    payload: ReviewCreate,
    request: Request,
    session: Session = Depends(get_db),
    staff: User = Depends(require_roles("RECEIVER", "ADMIN")),
):
    report = session.scalar(
        select(Report).where(Report.id == report_id).with_for_update()
        .execution_options(populate_existing=True)
    )
    if report is None:
        raise HTTPException(status_code=404, detail="Report not found.")

    latest_review = session.scalar(
        select(PredictionReview)
        .where(PredictionReview.report_id == report.id)
        .order_by(desc(PredictionReview.reviewed_at), desc(PredictionReview.id))
        .limit(1)
    )
    latest_review_id = latest_review.id if latest_review else None
    if (
        latest_review_id != payload.expected_latest_review_id
        or report.final_category_id != payload.expected_final_category_id
    ):
        raise HTTPException(
            status_code=409,
            detail=(
                "Review state changed since it was loaded. "
                "Refresh the report and review history before submitting again."
            ),
        )

    category = session.scalar(
        select(IncidentCategory).where(
            IncidentCategory.category_code == payload.category_code,
            IncidentCategory.is_active.is_(True),
        )
    )
    if category is None:
        raise HTTPException(status_code=422, detail="Unknown or inactive category.")

    if payload.prediction_id:
        prediction = session.scalar(
            select(Prediction).where(
                Prediction.id == payload.prediction_id,
                Prediction.report_id == report.id,
            )
        )
    else:
        prediction = session.scalar(
            select(Prediction).where(Prediction.report_id == report.id)
            .order_by(desc(Prediction.created_at), desc(Prediction.id)).limit(1)
        )
    if prediction is None:
        raise HTTPException(
            status_code=409, detail="No prediction record exists for this report."
        )

    previous_category_id = report.final_category_id or prediction.predicted_category_id
    action_code = "CONFIRMED" if prediction.predicted_category_id == category.id else "CORRECTED"
    review = PredictionReview(
        report_id=report.id, prediction_id=prediction.id,
        reviewer_id=staff.id, previous_category_id=previous_category_id,
        selected_category_id=category.id, action_code=action_code,
        note=payload.note.strip() if payload.note else None,
    )
    try:
        # Flush the append-only history row first. PostgreSQL verifies that the
        # final-category change is paired with this reviewer in the same xact.
        session.add(review)
        session.flush()
        # Transaction-local marker identifies the exact appended review row.
        # The PostgreSQL trigger requires this row to match report/category.
        session.execute(
            text("SELECT set_config('stnlp.current_review_id', :review_id, true)"),
            {"review_id": str(review.id)},
        )
        report.final_category_id = category.id
        session.commit()
    except Exception:
        session.rollback()
        raise
    session.refresh(review)

    recorded = _audit(
        request, actor_id=staff.id, action="report.reviewed",
        resource_type="report", resource_id=report_id,
        details={
            "review_id": str(review.id), "prediction_id": str(prediction.id),
            "action_code": action_code,
            "selected_category_code": payload.category_code,
        },
    )
    return {
        "data": {
            "id": str(review.id), "action_code": action_code,
            "selected_category": _category_payload(category),
            "previous_category_id": str(previous_category_id) if previous_category_id else None,
            "previous_category": _category_payload(
                session.get(IncidentCategory, previous_category_id)
                if previous_category_id else None
            ),
            "reviewed_at": review.reviewed_at.isoformat(),
        },
        "meta": {"audit_event_recorded": recorded},
    }


@admin_router.get("/reports/{report_id}/reviews")
def list_reviews(
    report_id: UUID,
    session: Session = Depends(get_db),
    staff: User = Depends(require_roles("RECEIVER", "ADMIN")),
):
    if session.get(Report, report_id) is None:
        raise HTTPException(status_code=404, detail="Report not found.")
    rows = session.scalars(
        select(PredictionReview).where(PredictionReview.report_id == report_id)
        .order_by(PredictionReview.reviewed_at, PredictionReview.id)
    ).all()
    data = []
    for row in rows:
        category = session.get(IncidentCategory, row.selected_category_id)
        previous_category = (
            session.get(IncidentCategory, row.previous_category_id)
            if row.previous_category_id else None
        )
        reviewer = session.get(User, row.reviewer_id)
        data.append({
            "id": str(row.id), "prediction_id": str(row.prediction_id),
            "reviewer": reviewer.display_name if reviewer else None,
            "previous_category": _category_payload(previous_category),
            "selected_category": _category_payload(category),
            "action_code": row.action_code, "note": row.note,
            "reviewed_at": row.reviewed_at.isoformat(),
        })
    return {"data": data}


@admin_router.patch("/reports/{report_id}/status")
def change_report_status(
    report_id: UUID,
    payload: StatusPatch,
    request: Request,
    session: Session = Depends(get_db),
    staff: User = Depends(require_roles("RECEIVER", "ADMIN")),
):
    report = session.scalar(
        select(Report).where(Report.id == report_id).with_for_update()
            .execution_options(populate_existing=True)
    )
    if report is None:
        raise HTTPException(status_code=404, detail="Report not found.")
    if report.status != payload.expected_status:
        raise HTTPException(
            status_code=409,
            detail=(
                "Report status changed since it was loaded. "
                "Refresh the report before applying another transition."
            ),
        )
    allowed = set(VALID_WORKFLOW.get(report.status, set()))
    if report.status == "RESOLVED" and payload.status == "IN_PROGRESS":
        if "ADMIN" not in set(staff.role_codes or []):
            raise HTTPException(status_code=403, detail="Only ADMIN can reopen a resolved report.")
        allowed.add("IN_PROGRESS")
    if payload.status not in allowed:
        raise HTTPException(
            status_code=409,
            detail=f"Transition {report.status} -> {payload.status} is not allowed.",
        )
    previous = report.status
    report.status = payload.status
    try:
        session.commit()
    except Exception:
        session.rollback()
        raise

    recorded = _audit(
        request, actor_id=staff.id, action="report.status.changed",
        resource_type="report", resource_id=report_id,
        details={"from_status": previous, "to_status": payload.status},
    )
    return {
        "data": {"id": str(report_id), "from_status": previous, "status": payload.status},
        "meta": {"audit_event_recorded": recorded},
    }


@admin_router.get("/map/reports")
def admin_map_reports(
    status_filter: str | None = Query(default=None, alias="status"),
    category_code: str | None = None,
    created_from: date | None = None,
    created_to: date | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=MAX_PAGE_SIZE),
    session: Session = Depends(get_db),
    staff: User = Depends(require_roles("RECEIVER", "ADMIN")),
):
    """Return a bounded, privacy-minimized page of reports with valid WGS84 points."""
    query = select(Report).where(
        Report.latitude.is_not(None),
        Report.longitude.is_not(None),
        Report.latitude >= -90,
        Report.latitude <= 90,
        Report.longitude >= -180,
        Report.longitude <= 180,
    )

    if status_filter:
        if status_filter not in VALID_WORKFLOW:
            raise HTTPException(status_code=422, detail="Invalid report status filter.")
        query = query.where(Report.status == status_filter)

    if category_code:
        category = session.scalar(
            select(IncidentCategory).where(
                IncidentCategory.category_code == category_code,
                IncidentCategory.is_active.is_(True),
            )
        )
        if category is None:
            raise HTTPException(status_code=422, detail="Unknown category code.")
        query = query.where(Report.final_category_id == category.id)

    if created_from and created_to and created_from > created_to:
        raise HTTPException(
            status_code=422,
            detail="created_from must be on or before created_to.",
        )
    if created_from:
        start_utc = datetime.combine(created_from, time.min, tzinfo=timezone.utc)
        query = query.where(Report.created_at >= start_utc)
    if created_to:
        end_exclusive_utc = datetime.combine(
            created_to + timedelta(days=1), time.min, tzinfo=timezone.utc
        )
        query = query.where(Report.created_at < end_exclusive_utc)

    total = session.scalar(
        select(func.count()).select_from(query.subquery())
    ) or 0
    reports = session.scalars(
        query.order_by(desc(Report.created_at), desc(Report.id))
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()

    category_ids = [
        report.final_category_id for report in reports
        if report.final_category_id is not None
    ]
    categories = {}
    if category_ids:
        categories = {
            item.id: item
            for item in session.scalars(
                select(IncidentCategory).where(
                    IncidentCategory.id.in_(category_ids)
                )
            ).all()
        }

    data = []
    for report in reports:
        summary = " ".join(report.raw_content.split())
        if len(summary) > 180:
            summary = summary[:177].rstrip() + "…"
        data.append({
            "id": str(report.id),
            "summary": summary,
            "category": _category_payload(
                categories.get(report.final_category_id)
            ),
            "status": report.status,
            "submitted_at": report.submitted_at.isoformat(),
            "latitude": float(report.latitude),
            "longitude": float(report.longitude),
        })

    return {
        "data": data,
        "meta": {"page": page, "page_size": page_size, "total": total},
    }
