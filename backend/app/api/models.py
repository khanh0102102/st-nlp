from __future__ import annotations

import logging
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import desc, func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.dependencies import get_db, require_permissions
from app.core.permissions import MODEL_MANAGE
from app.core.config import get_settings
from app.db.models import (
    Dataset,
    IncidentCategory,
    ModelVersion,
    TrainingMetric,
    TrainingRun,
    User,
)
from app.infrastructure.audit import append_audit_event, read_resource_audit_events
from app.services.model_artifacts import (
    ArtifactStorageError,
    resolve_artifact_path,
    sha256_file,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v1/admin/models", tags=["model registry"])
MODEL_FAMILIES = {"NB", "SVM", "CNN_1D", "LSTM"}
_MODEL_ACTIVATION_LOCK_NAMESPACE = 1937006963


def _lock_model_activation(session: Session) -> None:
    """Serialize every registry activation/rollback, including the empty-active-set case."""
    session.execute(
        text("SELECT pg_advisory_xact_lock(:namespace, :lock_key)"),
        {"namespace": _MODEL_ACTIVATION_LOCK_NAMESPACE, "lock_key": 1},
    )


class ModelRegister(BaseModel):
    model_family: Literal["NB", "SVM", "CNN_1D", "LSTM"]
    algorithm_name: str = Field(min_length=1, max_length=100)
    version_label: str = Field(min_length=1, max_length=80)
    text_representation: str = Field(min_length=1, max_length=80)
    preprocessing_version: str = Field(min_length=1, max_length=80)
    label_schema_version: str = Field(min_length=1, max_length=40)
    artifact_uri: str = Field(min_length=1, max_length=2000)
    artifact_checksum: str = Field(pattern=r"^[0-9a-fA-F]{64}$")
    training_run_id: UUID | None = None
    hyperparameters_json: dict[str, object] | None = None
    metrics_summary_json: dict[str, object] | None = None


class ModelLifecycleRequest(BaseModel):
    # Omission preserves existing callers. The UI sends this field, including
    # explicit null when it observed an empty active set, for stale-write checks.
    expected_active_model_id: UUID | None = None


def _artifact_path(uri: str) -> Path:
    try:
        return resolve_artifact_path(uri, get_settings().model_artifacts_dir)
    except ArtifactStorageError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None


def _sha256(path: Path) -> str:
    return sha256_file(path)


def _payload(
    model: ModelVersion,
    run: TrainingRun | None = None,
    dataset: Dataset | None = None,
) -> dict[str, object]:
    return {
        "id": str(model.id),
        "model_family": model.model_family,
        "algorithm_name": model.algorithm_name,
        "version_label": model.version_label,
        "text_representation": model.text_representation,
        "preprocessing_version": model.preprocessing_version,
        "label_schema_version": model.label_schema_version,
        "training_run_id": str(model.training_run_id) if model.training_run_id else None,
        "training_run_status": run.run_status if run else None,
        "training_run_created_at": run.created_at.isoformat() if run else None,
        "training_run_finished_at": run.finished_at.isoformat() if run and run.finished_at else None,
        "dataset": ({
            "id": str(dataset.id),
            "name": dataset.dataset_name,
            "version_label": dataset.version_label,
            "status": dataset.dataset_status,
            "label_schema_version": dataset.label_schema_version,
        } if dataset else None),
        "dataset_snapshot_sha256": run.dataset_snapshot_sha256 if run else None,
        "artifact_uri": model.artifact_uri,
        "artifact_checksum": model.artifact_checksum,
        "hyperparameters": model.hyperparameters_json,
        "metrics_summary": model.metrics_summary_json,
        "status": model.model_status,
        "is_active": model.model_status == "ACTIVE",
        "registered_by": str(model.registered_by) if model.registered_by else None,
        "approved_by": str(model.approved_by) if model.approved_by else None,
        "approved_at": model.approved_at.isoformat() if model.approved_at else None,
        "activated_at": model.activated_at.isoformat() if model.activated_at else None,
        "retired_at": model.retired_at.isoformat() if model.retired_at else None,
        "created_at": model.created_at.isoformat(),
        "score_type": (
            "RAW_DECISION_SCORE" if model.model_family == "SVM"
            else "MODEL_PROBABILITY_UNCALIBRATED"
        ),
        "calibration_status": "UNCALIBRATED",
    }


def _approval_blockers(session: Session, model: ModelVersion) -> list[str]:
    """Require complete recorded evaluation metadata without inventing thresholds."""
    blockers: list[str] = []
    if model.model_status != "EVALUATED":
        blockers.append("Model must be EVALUATED.")
    if not model.training_run_id:
        blockers.append("A completed Training Run is required.")
        return blockers

    run = session.get(TrainingRun, model.training_run_id)
    if run is None or run.run_status != "SUCCEEDED":
        blockers.append("The linked Training Run must be SUCCEEDED.")
        return blockers
    if not run.dataset_snapshot_sha256:
        blockers.append("The Training Run has no Dataset snapshot fingerprint.")

    dataset = session.get(Dataset, run.dataset_id)
    if dataset is None or dataset.dataset_status not in {"FROZEN", "ARCHIVED"}:
        blockers.append("The source Dataset must be FROZEN or archived from a frozen version.")
    elif dataset.label_schema_version != model.label_schema_version:
        blockers.append("The model label taxonomy does not match the source Dataset.")

    summary = model.metrics_summary_json
    required_summary_fields = {
        "accuracy", "precision_macro", "recall_macro", "f1_macro", "f1_weighted", "support"
    }
    if not isinstance(summary, dict):
        blockers.append("Saved evaluation summary is missing.")
    else:
        for split in ("VALIDATION", "TEST"):
            values = summary.get(split)
            if not isinstance(values, dict) or not required_summary_fields.issubset(values):
                blockers.append(f"Saved {split} summary is incomplete.")

    categories = session.scalars(
        select(IncidentCategory).order_by(IncidentCategory.sort_order)
    ).all()
    if len(categories) != 11:
        blockers.append("The canonical 11-category catalog is unavailable.")
    else:
        category_ids = {str(item.id) for item in categories}
        metric_rows = session.scalars(
            select(TrainingMetric).where(
                TrainingMetric.training_run_id == run.id,
                TrainingMetric.data_split.in_(["VALIDATION", "TEST"]),
                TrainingMetric.category_id.is_not(None),
            )
        ).all()
        observed = {
            (row.data_split, str(row.category_id), row.metric_name)
            for row in metric_rows
        }
        expected = {
            (split, category_id, metric_name)
            for split in ("VALIDATION", "TEST")
            for category_id in category_ids
            for metric_name in ("precision", "recall", "f1")
        }
        if not expected.issubset(observed):
            blockers.append("Per-category VALIDATION and TEST metrics are incomplete for the 11 categories.")

    try:
        artifact = _artifact_path(model.artifact_uri)
        if _sha256(artifact).casefold() != model.artifact_checksum.casefold():
            blockers.append("Artifact checksum validation failed.")
    except (HTTPException, OSError):
        blockers.append("Artifact is missing or outside the allowed registry storage.")
    return blockers


def _active_model_id(session: Session) -> UUID | None:
    return session.scalar(select(ModelVersion.id).where(ModelVersion.model_status == "ACTIVE"))


def _check_expected_active(
    session: Session,
    request_body: ModelLifecycleRequest | None,
) -> None:
    if request_body is None or "expected_active_model_id" not in request_body.model_fields_set:
        return
    if _active_model_id(session) != request_body.expected_active_model_id:
        raise HTTPException(
            status_code=409,
            detail="The active model changed. Refresh the registry and review the target again.",
        )


def _model_with_context(session: Session, model: ModelVersion) -> tuple[TrainingRun | None, Dataset | None]:
    run = session.get(TrainingRun, model.training_run_id) if model.training_run_id else None
    dataset = session.get(Dataset, run.dataset_id) if run else None
    return run, dataset


def _audit(
    request: Request,
    actor: User,
    action: str,
    model: ModelVersion,
    details: dict[str, object] | None = None,
) -> bool:
    try:
        append_audit_event(
            actor_id=actor.id,
            action=action,
            resource_type="model_version",
            resource_id=model.id,
            outcome="SUCCEEDED",
            request_id=getattr(request.state, "request_id", None),
            details=details,
        )
        return True
    except Exception:
        logger.exception(
            "Model registry audit write failed action=%s request_id=%s",
            action,
            getattr(request.state, "request_id", None),
        )
        return False


@router.get("")
def list_models(
    model_family: str | None = Query(default=None),
    model_status: str | None = Query(default=None, alias="status"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    session: Session = Depends(get_db),
    staff: User = Depends(require_permissions(MODEL_MANAGE)),
):
    query = select(ModelVersion, TrainingRun, Dataset).outerjoin(
        TrainingRun, TrainingRun.id == ModelVersion.training_run_id
    ).outerjoin(Dataset, Dataset.id == TrainingRun.dataset_id)
    count_query = select(func.count()).select_from(ModelVersion)
    if model_family:
        family = model_family.upper()
        if family not in MODEL_FAMILIES:
            raise HTTPException(status_code=422, detail="Unsupported model family.")
        query = query.where(ModelVersion.model_family == family)
        count_query = count_query.where(ModelVersion.model_family == family)
    if model_status:
        normalized_status = model_status.upper()
        if normalized_status not in {"REGISTERED", "EVALUATED", "APPROVED", "ACTIVE", "RETIRED", "REJECTED"}:
            raise HTTPException(status_code=422, detail="Unsupported model status.")
        query = query.where(ModelVersion.model_status == normalized_status)
        count_query = count_query.where(ModelVersion.model_status == normalized_status)

    total = session.scalar(count_query) or 0
    rows = session.execute(
        query.order_by(desc(ModelVersion.created_at), ModelVersion.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return {
        "data": [_payload(model, run, dataset) for model, run, dataset in rows],
        "meta": {"page": page, "page_size": page_size, "total": total},
    }


@router.post("", status_code=status.HTTP_201_CREATED)
def register_model(
    payload: ModelRegister,
    request: Request,
    session: Session = Depends(get_db),
    staff: User = Depends(require_permissions(MODEL_MANAGE)),
):
    artifact = _artifact_path(payload.artifact_uri)
    checksum = _sha256(artifact)
    if checksum.casefold() != payload.artifact_checksum.casefold():
        raise HTTPException(status_code=422, detail="Artifact checksum does not match the stored file.")

    model = ModelVersion(
        model_family=payload.model_family,
        algorithm_name=payload.algorithm_name.strip(),
        version_label=payload.version_label.strip(),
        text_representation=payload.text_representation.strip(),
        preprocessing_version=payload.preprocessing_version.strip(),
        label_schema_version=payload.label_schema_version.strip(),
        training_run_id=payload.training_run_id,
        artifact_uri=payload.artifact_uri,
        artifact_checksum=checksum,
        hyperparameters_json=payload.hyperparameters_json,
        metrics_summary_json=payload.metrics_summary_json,
        model_status="REGISTERED",
        registered_by=staff.id,
    )
    session.add(model)
    try:
        session.commit()
    except Exception:
        session.rollback()
        raise
    session.refresh(model)
    recorded = _audit(
        request,
        staff,
        "model.registered",
        model,
        {"model_family": model.model_family},
    )
    run, dataset = _model_with_context(session, model)
    return {"data": _payload(model, run, dataset), "meta": {"audit_event_recorded": recorded}}


@router.get("/{model_id}")
def get_model(
    model_id: UUID,
    session: Session = Depends(get_db),
    staff: User = Depends(require_permissions(MODEL_MANAGE)),
):
    model = session.get(ModelVersion, model_id)
    if model is None:
        raise HTTPException(status_code=404, detail="Model version not found.")
    run, dataset = _model_with_context(session, model)
    metrics = session.scalars(
        select(TrainingMetric)
        .where(TrainingMetric.training_run_id == model.training_run_id)
        .order_by(TrainingMetric.data_split, TrainingMetric.metric_name, TrainingMetric.category_id)
    ).all() if model.training_run_id else []
    blockers = _approval_blockers(session, model)
    return {
        "data": _payload(model, run, dataset),
        "metrics": [{
            "metric_name": row.metric_name,
            "metric_value": float(row.metric_value),
            "data_split": row.data_split,
            "averaging": row.averaging,
            "category_id": str(row.category_id) if row.category_id else None,
            "support_count": row.support_count,
            "details": row.metric_details_json,
        } for row in metrics],
        "approval": {"eligible": not blockers, "blockers": blockers, "thresholds_configured": False},
    }


@router.get("/{model_id}/history")
def get_model_history(
    model_id: UUID,
    session: Session = Depends(get_db),
    staff: User = Depends(require_permissions(MODEL_MANAGE)),
):
    if session.get(ModelVersion, model_id) is None:
        raise HTTPException(status_code=404, detail="Model version not found.")
    try:
        events = read_resource_audit_events(
            resource_type="model_version", resource_id=model_id, limit=100
        )
    except OSError as exc:
        raise HTTPException(status_code=503, detail="Model lifecycle audit history is unavailable.") from exc
    return {"data": events}


@router.post("/{model_id}/approve")
def approve_model(
    model_id: UUID,
    request: Request,
    session: Session = Depends(get_db),
    staff: User = Depends(require_permissions(MODEL_MANAGE)),
):
    model = session.scalar(
        select(ModelVersion).where(ModelVersion.id == model_id).with_for_update()
    )
    if model is None:
        raise HTTPException(status_code=404, detail="Model version not found.")
    blockers = _approval_blockers(session, model)
    if blockers:
        raise HTTPException(
            status_code=409,
            detail={"message": "Model is not ready for approval.", "blockers": blockers},
        )

    previous_status = model.model_status
    model.model_status = "APPROVED"
    model.approved_by = staff.id
    model.approved_at = datetime.now(UTC)
    session.commit()
    session.refresh(model)
    recorded = _audit(
        request,
        staff,
        "model.approved",
        model,
        {"from_status": previous_status, "to_status": model.model_status},
    )
    run, dataset = _model_with_context(session, model)
    return {"data": _payload(model, run, dataset), "meta": {"audit_event_recorded": recorded}}


@router.post("/{model_id}/activate")
def activate_model(
    model_id: UUID,
    request: Request,
    session: Session = Depends(get_db),
    staff: User = Depends(require_permissions(MODEL_MANAGE)),
    body: ModelLifecycleRequest | None = None,
):
    _lock_model_activation(session)
    _check_expected_active(session, body)
    model = session.scalar(
        select(ModelVersion).where(ModelVersion.id == model_id).with_for_update()
    )
    if model is None:
        raise HTTPException(status_code=404, detail="Model version not found.")
    if model.model_status != "APPROVED":
        raise HTTPException(status_code=409, detail="Only an APPROVED model can be activated.")
    artifact = _artifact_path(model.artifact_uri)
    if _sha256(artifact) != model.artifact_checksum:
        raise HTTPException(status_code=409, detail="Model artifact checksum validation failed.")

    now = datetime.now(UTC)
    active_models = session.scalars(
        select(ModelVersion)
        .where(ModelVersion.model_status == "ACTIVE")
        .with_for_update()
    ).all()
    for active in active_models:
        active.model_status = "RETIRED"
        active.retired_at = now
    # Flush retirements before setting the new ACTIVE row; the partial
    # unique index is immediate and must not see two ACTIVE rows mid-flush.
    if active_models:
        session.flush()
    previous_status = model.model_status
    model.model_status = "ACTIVE"
    model.activated_at = now
    model.retired_at = None
    try:
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(
            status_code=409,
            detail="Another model activation won the registry concurrency race.",
        ) from exc
    session.refresh(model)
    audit_ok = True
    for active in active_models:
        audit_ok = _audit(
            request, staff, "model.retired", active,
            {"replaced_by_model_id": str(model.id)},
        ) and audit_ok
    recorded = _audit(
        request,
        staff,
        "model.activated",
        model,
        {
            "from_status": previous_status,
            "to_status": model.model_status,
            "retired_model_ids": [str(item.id) for item in active_models],
        },
    )
    run, dataset = _model_with_context(session, model)
    return {"data": _payload(model, run, dataset), "meta": {"audit_event_recorded": recorded and audit_ok}}


@router.post("/{model_id}/rollback")
def rollback_model(
    model_id: UUID,
    request: Request,
    session: Session = Depends(get_db),
    staff: User = Depends(require_permissions(MODEL_MANAGE)),
    body: ModelLifecycleRequest | None = None,
):
    _lock_model_activation(session)
    _check_expected_active(session, body)
    target = session.scalar(
        select(ModelVersion).where(ModelVersion.id == model_id).with_for_update()
    )
    if target is None:
        raise HTTPException(status_code=404, detail="Model version not found.")
    if target.model_status != "RETIRED" or target.approved_at is None:
        raise HTTPException(status_code=409, detail="Rollback target must be a previously approved RETIRED model.")
    if _sha256(_artifact_path(target.artifact_uri)) != target.artifact_checksum:
        raise HTTPException(status_code=409, detail="Rollback artifact checksum validation failed.")

    now = datetime.now(UTC)
    active_models = session.scalars(
        select(ModelVersion)
        .where(ModelVersion.model_status == "ACTIVE")
        .with_for_update()
    ).all()
    for active in active_models:
        active.model_status = "RETIRED"
        active.retired_at = now
    # Preserve one-ACTIVE invariant with an immediate partial unique index.
    if active_models:
        session.flush()
    previous_status = target.model_status
    target.model_status = "ACTIVE"
    target.activated_at = now
    target.retired_at = None
    try:
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(
            status_code=409,
            detail="Another model activation won the registry concurrency race.",
        ) from exc
    session.refresh(target)
    audit_ok = True
    for active in active_models:
        audit_ok = _audit(
            request, staff, "model.retired", active,
            {"replaced_by_model_id": str(target.id)},
        ) and audit_ok
    recorded = _audit(
        request,
        staff,
        "model.rolled_back",
        target,
        {
            "from_status": previous_status,
            "to_status": target.model_status,
            "retired_model_ids": [str(item.id) for item in active_models],
        },
    )
    run, dataset = _model_with_context(session, target)
    return {"data": _payload(target, run, dataset), "meta": {"audit_event_recorded": recorded and audit_ok}}
