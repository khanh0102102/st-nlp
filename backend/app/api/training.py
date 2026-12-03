# ruff: noqa: B008 -- FastAPI dependency injection uses call expressions in defaults.
# ruff: noqa: B008 -- FastAPI dependency injection uses call expressions in defaults.
from __future__ import annotations

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.dependencies import get_db, require_permissions
from app.core.permissions import TRAINING_MANAGE
from app.db.models import TrainingMetric, TrainingRun, User
from app.infrastructure.audit import append_audit_event
from app.ml.training_jobs import enqueue_training_run, request_cancel

router = APIRouter(prefix="/api/v1/admin/training-runs", tags=["Admin Training"])


class TrainingRunCreate(BaseModel):
    dataset_id: UUID
    model_family: Literal["NB", "SVM", "CNN_1D", "LSTM"]
    random_seed: int = Field(default=42, ge=0, le=2**31 - 1)
    epochs: int = Field(default=15, ge=1, le=500)


def _payload(run: TrainingRun) -> dict[str, object]:
    return {
        "id": str(run.id), "dataset_id": str(run.dataset_id),
        "model_family": run.model_family, "algorithm_name": run.algorithm_name,
        "run_status": run.run_status, "progress": run.progress_json,
        "attempt_count": run.attempt_count, "max_attempts": run.max_attempts,
        "created_at": run.created_at.isoformat(),
        "started_at": run.started_at.isoformat() if run.started_at else None,
        "finished_at": run.finished_at.isoformat() if run.finished_at else None,
        "duration_ms": run.duration_ms,
        "failure_code": run.failure_code,
        "failure_summary": run.failure_summary,
        "artifact_uri": run.output_artifact_uri,
        "dataset_snapshot_sha256": run.dataset_snapshot_sha256,
    }


def _authorized_run(session: Session, run_id: UUID) -> TrainingRun:
    run = session.get(TrainingRun, run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="Training run not found.")
    return run


@router.post("", status_code=status.HTTP_202_ACCEPTED)
def create_training_run(
    body: TrainingRunCreate,
    request: Request,
    idempotency_key: str = Header(alias="Idempotency-Key", min_length=1, max_length=128),
    session: Session = Depends(get_db),
    actor: User = Depends(require_permissions(TRAINING_MANAGE)),
):
    try:
        run, created = enqueue_training_run(
            session, dataset_id=body.dataset_id, model_family=body.model_family,
            created_by=actor.id, idempotency_key=idempotency_key,
            random_seed=body.random_seed, epochs=body.epochs,
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail="Dataset not found.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    append_audit_event(
        actor_id=actor.id, action="training.queued", resource_type="training_run",
        resource_id=run.id, outcome="SUCCEEDED",
        request_id=getattr(request.state, "request_id", None),
        details={"created": created, "model_family": run.model_family},
    )
    return {"data": _payload(run), "meta": {"idempotent_replay": not created}}


@router.get("")
def list_training_runs(
    status_filter: str | None = Query(default=None, alias="status"),
    dataset_id: UUID | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    session: Session = Depends(get_db),
    _actor: User = Depends(require_permissions(TRAINING_MANAGE)),
):
    query = select(TrainingRun)
    if status_filter:
        if status_filter not in {"QUEUED", "RUNNING", "SUCCEEDED", "FAILED", "CANCELLED"}:
            raise HTTPException(status_code=422, detail="Invalid training run status.")
        query = query.where(TrainingRun.run_status == status_filter)
    if dataset_id:
        query = query.where(TrainingRun.dataset_id == dataset_id)
    total = session.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = session.scalars(query.order_by(TrainingRun.created_at.desc(), TrainingRun.id).offset((page - 1) * page_size).limit(page_size)).all()
    return {"data": [_payload(row) for row in rows], "meta": {"page": page, "page_size": page_size, "total": total}}


@router.get("/{run_id}")
def get_training_run(
    run_id: UUID, session: Session = Depends(get_db),
    _actor: User = Depends(require_permissions(TRAINING_MANAGE)),
):
    run = _authorized_run(session, run_id)
    metrics = session.scalars(select(TrainingMetric).where(TrainingMetric.training_run_id == run.id).order_by(TrainingMetric.data_split, TrainingMetric.metric_name, TrainingMetric.category_id)).all()
    return {"data": _payload(run), "metrics": [{
        "metric_name": row.metric_name, "metric_value": float(row.metric_value),
        "data_split": row.data_split, "averaging": row.averaging,
        "category_id": str(row.category_id) if row.category_id else None,
        "support_count": row.support_count, "details": row.metric_details_json,
    } for row in metrics]}


@router.get("/{run_id}/metrics")
def get_training_run_metrics(
    run_id: UUID, session: Session = Depends(get_db),
    _actor: User = Depends(require_permissions(TRAINING_MANAGE)),
):
    run = _authorized_run(session, run_id)
    metrics = session.scalars(select(TrainingMetric).where(
        TrainingMetric.training_run_id == run.id
    ).order_by(TrainingMetric.data_split, TrainingMetric.metric_name, TrainingMetric.category_id)).all()
    return {"data": [{
        "metric_name": row.metric_name, "metric_value": float(row.metric_value),
        "data_split": row.data_split, "averaging": row.averaging,
        "category_id": str(row.category_id) if row.category_id else None,
        "support_count": row.support_count, "details": row.metric_details_json,
    } for row in metrics]}


@router.post("/{run_id}/cancel")
def cancel_training_run(
    run_id: UUID, request: Request, session: Session = Depends(get_db),
    actor: User = Depends(require_permissions(TRAINING_MANAGE)),
):
    run = request_cancel(session, run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="Training run not found.")
    append_audit_event(
        actor_id=actor.id, action="training.cancel_requested", resource_type="training_run",
        resource_id=run.id, outcome="SUCCEEDED",
        request_id=getattr(request.state, "request_id", None),
        details={"run_status": run.run_status},
    )
    return {"data": _payload(run)}
