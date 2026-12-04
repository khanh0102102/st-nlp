from __future__ import annotations

import hashlib
import json
import logging
from datetime import UTC, datetime
from typing import Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import desc, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from starlette.datastructures import UploadFile as StarletteUploadFile

from app.api.dependencies import get_db, require_permissions
from app.core.config import get_settings
from app.core.permissions import DATASET_MANAGE
from app.db.models import (
    Dataset,
    DatasetSample,
    IncidentCategory,
    PredictionReview,
    Report,
    User,
)
from app.db.seed import CATEGORIES
from app.infrastructure.audit import append_audit_event
from app.ml.preprocessing import text_fingerprint
from app.ml.contracts import LABEL_SCHEMA_VERSION
from app.services.dataset_csv import (
    DatasetCsvInputError,
    ParsedDatasetCsv,
    create_dataset_csv_preview_token,
    dataset_csv_idempotency_key,
    parse_dataset_csv,
    verify_dataset_csv_preview_token,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v1/admin/datasets", tags=["dataset management"])
LABEL_STATUSES = {"LABELED", "UNLABELED", "NEEDS_REVIEW", "INSUFFICIENT_INFORMATION"}
SPLITS = {"TRAIN", "VALIDATION", "TEST"}
DATASET_STATUSES = {"DRAFT", "VALIDATING", "READY", "FROZEN", "ARCHIVED"}
OFFICIAL_CATEGORY_CODES = frozenset(item[0] for item in CATEGORIES)


class DatasetCreate(BaseModel):
    dataset_name: str = Field(min_length=1, max_length=150)
    version_label: str = Field(min_length=1, max_length=60)
    label_schema_version: str = Field(default=LABEL_SCHEMA_VERSION, min_length=1, max_length=40)
    split_config_json: dict[str, object] | None = None
    provenance_summary: dict[str, object] | None = None

    @model_validator(mode="after")
    def validate_nonblank_identifiers(self):
        if (
            not self.dataset_name.strip()
            or not self.version_label.strip()
            or not self.label_schema_version.strip()
        ):
            raise ValueError(
                "dataset_name, version_label and label_schema_version must not be blank."
            )
        return self


class DatasetPatch(BaseModel):
    dataset_name: str | None = Field(default=None, min_length=1, max_length=150)
    split_config_json: dict[str, object] | None = None
    provenance_summary: dict[str, object] | None = None

    @model_validator(mode="after")
    def validate_nonblank_name(self):
        if self.dataset_name is not None and not self.dataset_name.strip():
            raise ValueError("dataset_name must not be blank.")
        return self


class SampleCreate(BaseModel):
    text_content: str = Field(min_length=1, max_length=20000)
    category_code: str | None = Field(default=None, max_length=50)
    labeling_status: Literal[
        "LABELED", "UNLABELED", "NEEDS_REVIEW", "INSUFFICIENT_INFORMATION"
    ] | None = None
    split: Literal["TRAIN", "VALIDATION", "TEST"] | None = None
    source_type: str = Field(default="MANUAL", min_length=1, max_length=40)
    source_report_id: UUID | None = None
    source_review_id: UUID | None = None
    label_guideline_version: str | None = Field(default=None, max_length=40)

    @model_validator(mode="after")
    def validate_source_pair(self):
        if not self.source_type.strip():
            raise ValueError("source_type must not be blank.")
        if (self.source_report_id is None) != (self.source_review_id is None):
            raise ValueError("source_report_id and source_review_id must be supplied together.")
        return self


class SamplePatch(BaseModel):
    text_content: str | None = Field(default=None, min_length=1, max_length=20000)
    category_code: str | None = Field(default=None, max_length=50)
    labeling_status: Literal[
        "LABELED", "UNLABELED", "NEEDS_REVIEW", "INSUFFICIENT_INFORMATION"
    ] | None = None
    split: Literal["TRAIN", "VALIDATION", "TEST"] | None = None
    label_guideline_version: str | None = Field(default=None, max_length=40)


class NewDatasetVersion(BaseModel):
    version_label: str = Field(min_length=1, max_length=60)

    @model_validator(mode="after")
    def validate_nonblank_version(self):
        if not self.version_label.strip():
            raise ValueError("version_label must not be blank.")
        return self


def _audit(
    request: Request,
    actor: User,
    action: str,
    resource_type: str,
    resource_id: UUID,
    *,
    details: dict[str, object] | None = None,
    outcome: str = "SUCCEEDED",
) -> bool:
    request_id = getattr(request.state, "request_id", None)
    try:
        append_audit_event(
            actor_id=actor.id,
            action=action,
            resource_type=resource_type,
            resource_id=resource_id,
            outcome=outcome,
            request_id=request_id,
            details=details,
        )
        return True
    except Exception:
        logger.exception(
            "Dataset audit write failed action=%s request_id=%s",
            action,
            request_id,
        )
        return False


def _dataset_payload(dataset: Dataset) -> dict[str, object]:
    return {
        "id": str(dataset.id),
        "dataset_name": dataset.dataset_name,
        "version_label": dataset.version_label,
        "parent_dataset_id": str(dataset.parent_dataset_id) if dataset.parent_dataset_id else None,
        "dataset_status": dataset.dataset_status,
        "label_schema_version": dataset.label_schema_version,
        "split_config": dataset.split_config_json,
        "sample_count": dataset.sample_count,
        "class_distribution": dataset.class_distribution_json,
        "validation_report_uri": dataset.validation_report_uri,
        "provenance_summary": dataset.provenance_summary,
        "created_by": str(dataset.created_by),
        "created_at": dataset.created_at.isoformat(),
        "frozen_at": dataset.frozen_at.isoformat() if dataset.frozen_at else None,
    }


def _sample_payload(sample: DatasetSample, category: IncidentCategory | None) -> dict[str, object]:
    return {
        "id": str(sample.id),
        "dataset_id": str(sample.dataset_id),
        "text_content": sample.text_content,
        "category": (
            {
                "id": str(category.id),
                "category_code": category.category_code,
                "category_name": category.category_name,
                "sort_order": category.sort_order,
            }
            if category else None
        ),
        "labeling_status": sample.labeling_status,
        "split": sample.split,
        "source_type": sample.source_type,
        "source_report_id": str(sample.source_report_id) if sample.source_report_id else None,
        "source_review_id": str(sample.source_review_id) if sample.source_review_id else None,
        "text_fingerprint": sample.text_fingerprint,
        "label_guideline_version": sample.label_guideline_version,
        "created_at": sample.created_at.isoformat(),
        "updated_at": sample.updated_at.isoformat(),
    }


def _dataset_for_update(session: Session, dataset_id: UUID) -> Dataset:
    dataset = session.scalar(
        select(Dataset)
        .where(Dataset.id == dataset_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if dataset is None:
        raise HTTPException(status_code=404, detail="Dataset not found.")
    if dataset.dataset_status in {"FROZEN", "ARCHIVED"}:
        raise HTTPException(status_code=409, detail="Frozen or archived datasets are read-only.")
    return dataset


def _sample_for_update(session: Session, sample_id: UUID) -> tuple[Dataset, DatasetSample]:
    """Lock in the global Dataset -> DatasetSample order used by every writer."""
    sample_ref = session.get(DatasetSample, sample_id)
    if sample_ref is None:
        raise HTTPException(status_code=404, detail="Dataset sample not found.")

    dataset = _dataset_for_update(session, sample_ref.dataset_id)
    sample = session.scalar(
        select(DatasetSample)
        .where(
            DatasetSample.id == sample_id,
            DatasetSample.dataset_id == dataset.id,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if sample is None:
        raise HTTPException(status_code=404, detail="Dataset sample not found.")
    return dataset, sample


def _invalidate_dataset_validation(dataset: Dataset) -> None:
    """A content or validation-input change invalidates the previous READY result."""
    dataset.dataset_status = "DRAFT"
    dataset.validation_report_uri = None


def _flush_or_conflict(session: Session, detail: str) -> None:
    """Flush pending rows within the transaction and keep DB conflicts atomic."""
    try:
        session.flush()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(status_code=409, detail=detail) from exc
    except Exception:
        session.rollback()
        raise


def _commit_or_conflict(session: Session, detail: str) -> None:
    """Commit atomically and map database uniqueness/FK conflicts to a safe 409."""
    try:
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(status_code=409, detail=detail) from exc
    except Exception:
        session.rollback()
        raise


def _resolve_label(
    session: Session,
    category_code: str | None,
    labeling_status: str | None,
) -> tuple[IncidentCategory | None, str]:
    category = None
    if category_code:
        category = session.scalar(
            select(IncidentCategory).where(
                IncidentCategory.category_code == category_code,
                IncidentCategory.is_active.is_(True),
            )
        )
        if category is None:
            raise HTTPException(status_code=422, detail="Unknown or inactive category code.")
    state = labeling_status or ("LABELED" if category else "UNLABELED")
    if (category is not None and state != "LABELED") or (
        category is None and state == "LABELED"
    ):
        raise HTTPException(
            status_code=422,
            detail="LABELED samples require a category; non-LABELED samples must not have one.",
        )
    return category, state


def _validate_sample_source(
    session: Session,
    *,
    source_report_id: UUID | None,
    source_review_id: UUID | None,
    category: IncidentCategory | None,
    text_content: str,
) -> None:
    if source_report_id is None and source_review_id is None:
        return
    report = session.get(Report, source_report_id)
    review = session.get(PredictionReview, source_review_id)
    if report is None or review is None or review.report_id != report.id:
        raise HTTPException(status_code=422, detail="Source report and review do not match.")
    if review.selected_category_id != (category.id if category else None):
        raise HTTPException(status_code=422, detail="Sample label must match the selected category in its source review.")
    if text_content != report.raw_content:
        raise HTTPException(status_code=422, detail="Reviewed-report sample text must match the immutable source report.")


def _fingerprint(text_content: str) -> str:
    """Use the exact same normalization fingerprint as ML preprocessing."""
    return text_fingerprint(text_content)


def _refresh_dataset_stats(session: Session, dataset: Dataset) -> None:
    # SessionLocal deliberately disables autoflush; persist pending inserts/deletes
    # inside this transaction before deriving counts and distributions.
    _flush_or_conflict(
        session,
        "Dataset sample conflicts with an existing record.",
    )
    samples = session.scalars(
        select(DatasetSample)
        .where(DatasetSample.dataset_id == dataset.id)
        .order_by(DatasetSample.id)
    ).all()
    dataset.sample_count = len(samples)
    distribution: dict[str, int] = {}
    if samples:
        ids = {item.category_id for item in samples if item.category_id}
        categories = session.scalars(
            select(IncidentCategory).where(IncidentCategory.id.in_(ids))
        ).all() if ids else []
        id_to_code = {item.id: item.category_code for item in categories}
        for sample in samples:
            if sample.category_id and sample.category_id in id_to_code:
                code = id_to_code[sample.category_id]
                distribution[code] = distribution.get(code, 0) + 1
    dataset.class_distribution_json = distribution


def _validation_result(session: Session, dataset: Dataset) -> dict[str, object]:
    """Validate one immutable-by-identity dataset version deterministically."""
    samples = session.scalars(
        select(DatasetSample)
        .where(DatasetSample.dataset_id == dataset.id)
        .order_by(DatasetSample.id)
    ).all()
    all_categories = session.scalars(select(IncidentCategory)).all()
    category_by_id = {item.id: item for item in all_categories}
    active_categories = sorted(
        (item for item in all_categories if item.is_active),
        key=lambda item: (item.sort_order, item.category_code),
    )
    active_codes = {item.category_code for item in active_categories}
    active_ids = {item.id for item in active_categories}

    issues: list[str] = []
    if active_codes != OFFICIAL_CATEGORY_CODES:
        missing = sorted(OFFICIAL_CATEGORY_CODES - active_codes)
        unexpected = sorted(active_codes - OFFICIAL_CATEGORY_CODES)
        details = []
        if missing:
            details.append("missing: " + ", ".join(missing))
        if unexpected:
            details.append("unexpected: " + ", ".join(unexpected))
        issues.append(
            "The active category catalog must exactly match the 11 official category codes"
            + (" (" + "; ".join(details) + ")" if details else "")
            + "."
        )
    if not samples:
        issues.append("Dataset has no samples.")

    labeled = [sample for sample in samples if sample.labeling_status == "LABELED"]
    if not labeled:
        issues.append("Dataset has no labeled samples.")

    by_split: dict[str, list[DatasetSample]] = {split: [] for split in sorted(SPLITS)}
    fingerprints: dict[str, list[tuple[DatasetSample, str]]] = {}
    sample_snapshot: list[dict[str, object]] = []

    for sample in samples:
        try:
            fingerprint = _fingerprint(sample.text_content)
        except ValueError:
            fingerprint = hashlib.sha256(sample.text_content.encode("utf-8")).hexdigest()
            issues.append(f"Sample {sample.id} text must not be blank.")
        fingerprints.setdefault(fingerprint, []).append((sample, sample.split or ""))
        category = category_by_id.get(sample.category_id) if sample.category_id else None
        category_code = category.category_code if category else None

        if sample.text_fingerprint != fingerprint:
            issues.append(f"Sample {sample.id} fingerprint does not match normalized text.")
        if sample.category_id is not None and (
            category is None or sample.category_id not in active_ids
        ):
            issues.append(f"Sample {sample.id} references a missing or inactive category.")

        if sample.labeling_status != "LABELED":
            if sample.split is not None:
                issues.append(f"Unlabeled sample {sample.id} must not be assigned to a split.")
        elif sample.split not in by_split:
            issues.append(f"Sample {sample.id} has no valid data split.")
        else:
            by_split[sample.split].append(sample)
            if category is None or sample.category_id not in active_ids:
                issues.append(f"Labeled sample {sample.id} must use an active category.")

        sample_snapshot.append({
            "fingerprint": fingerprint,
            "category_code": category_code,
            "labeling_status": sample.labeling_status,
            "split": sample.split,
            "source_type": sample.source_type,
            "source_report_id": str(sample.source_report_id) if sample.source_report_id else None,
            "source_review_id": str(sample.source_review_id) if sample.source_review_id else None,
            "label_guideline_version": sample.label_guideline_version,
        })

    for fingerprint in sorted(fingerprints):
        entries = fingerprints[fingerprint]
        if len(entries) > 1:
            split_values = sorted({split for _, split in entries})
            if len(split_values) > 1:
                issues.append("Duplicate text appears in more than one data split.")
            else:
                issues.append("Duplicate text appears more than once in the same data split.")

    for split in sorted(SPLITS):
        if not by_split[split]:
            issues.append(f"Split {split} has no labeled samples.")

    train_codes = {
        category_by_id[row.category_id].category_code
        for row in by_split["TRAIN"]
        if row.category_id in active_ids
    }
    missing_train = sorted(OFFICIAL_CATEGORY_CODES - train_codes)
    if missing_train:
        issues.append("TRAIN split is missing categories: " + ", ".join(missing_train))

    class_distribution: dict[str, int] = {}
    for sample in labeled:
        category = category_by_id.get(sample.category_id) if sample.category_id else None
        if category is not None and sample.category_id in active_ids:
            class_distribution[category.category_code] = (
                class_distribution.get(category.category_code, 0) + 1
            )

    # Canonical JSON and sorted sample records make the digest independent of query
    # order and timestamps, while dataset_id binds it to this exact version row.
    sample_snapshot.sort(
        key=lambda item: json.dumps(item, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    )
    snapshot = {
        "dataset_id": str(dataset.id),
        "dataset_name": dataset.dataset_name,
        "version_label": dataset.version_label,
        "label_schema_version": dataset.label_schema_version,
        "split_config": dataset.split_config_json,
        "provenance_summary": dataset.provenance_summary,
        "active_category_codes": sorted(active_codes),
        "samples": sample_snapshot,
    }
    canonical_snapshot = json.dumps(
        snapshot,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    dataset_fingerprint = hashlib.sha256(canonical_snapshot).hexdigest()

    return {
        "dataset_id": str(dataset.id),
        "dataset_name": dataset.dataset_name,
        "version_label": dataset.version_label,
        "label_schema_version": dataset.label_schema_version,
        "dataset_fingerprint": dataset_fingerprint,
        "valid": not issues,
        "issues": issues,
        "sample_count": len(samples),
        "labeled_sample_count": len(labeled),
        "split_counts": {split: len(by_split[split]) for split in sorted(SPLITS)},
        "class_distribution": dict(sorted(class_distribution.items())),
    }

def _class_distribution(
    session: Session,
    samples: list[DatasetSample],
) -> dict[str, int]:
    category_ids = {sample.category_id for sample in samples if sample.category_id}
    categories = session.scalars(
        select(IncidentCategory).where(IncidentCategory.id.in_(category_ids))
    ).all() if category_ids else []
    id_to_code = {item.id: item.category_code for item in categories}
    distribution: dict[str, int] = {}
    for sample in samples:
        if sample.category_id in id_to_code:
            code = id_to_code[sample.category_id]
            distribution[code] = distribution.get(code, 0) + 1
    return distribution


@router.get("")
def list_datasets(
    dataset_status: str | None = Query(default=None, alias="status"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    session: Session = Depends(get_db),
    staff: User = Depends(require_permissions(DATASET_MANAGE)),
):
    query = select(Dataset)
    if dataset_status:
        normalized_status = dataset_status.upper()
        if normalized_status not in DATASET_STATUSES:
            raise HTTPException(status_code=422, detail="Invalid dataset status filter.")
        query = query.where(Dataset.dataset_status == normalized_status)
    total = session.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = session.scalars(
        query.order_by(desc(Dataset.created_at))
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return {
        "data": [_dataset_payload(row) for row in rows],
        "meta": {"page": page, "page_size": page_size, "total": total},
    }


@router.post("", status_code=status.HTTP_201_CREATED)
def create_dataset(
    payload: DatasetCreate,
    request: Request,
    session: Session = Depends(get_db),
    staff: User = Depends(require_permissions(DATASET_MANAGE)),
):
    if payload.provenance_summary and "csv_imports" in payload.provenance_summary:
        raise HTTPException(
            status_code=422,
            detail="csv_imports is server-managed import provenance and cannot be supplied by clients.",
        )
    dataset = Dataset(
        dataset_name=payload.dataset_name.strip(),
        version_label=payload.version_label.strip(),
        dataset_status="DRAFT",
        label_schema_version=payload.label_schema_version,
        split_config_json=payload.split_config_json,
        provenance_summary=payload.provenance_summary,
        sample_count=0,
        class_distribution_json={},
        created_by=staff.id,
    )
    session.add(dataset)
    _commit_or_conflict(session, "A dataset with this name and version already exists.")
    session.refresh(dataset)
    recorded = _audit(request, staff, "dataset.created", "dataset", dataset.id)
    return {"data": _dataset_payload(dataset), "meta": {"audit_event_recorded": recorded}}


@router.get("/{dataset_id}")
def get_dataset(
    dataset_id: UUID,
    session: Session = Depends(get_db),
    staff: User = Depends(require_permissions(DATASET_MANAGE)),
):
    dataset = session.get(Dataset, dataset_id)
    if dataset is None:
        raise HTTPException(status_code=404, detail="Dataset not found.")
    return {"data": _dataset_payload(dataset)}


@router.patch("/{dataset_id}")
def update_dataset(
    dataset_id: UUID,
    payload: DatasetPatch,
    request: Request,
    session: Session = Depends(get_db),
    staff: User = Depends(require_permissions(DATASET_MANAGE)),
):
    dataset = _dataset_for_update(session, dataset_id)
    if "dataset_name" in payload.model_fields_set and payload.dataset_name is not None:
        dataset.dataset_name = payload.dataset_name.strip()
    if "split_config_json" in payload.model_fields_set:
        dataset.split_config_json = payload.split_config_json
    if "provenance_summary" in payload.model_fields_set:
        submitted_summary = payload.provenance_summary or {}
        if "csv_imports" in submitted_summary:
            raise HTTPException(
                status_code=422,
                detail="csv_imports is server-managed import provenance and cannot be overwritten.",
            )
        current_summary = dataset.provenance_summary or {}
        preserved_imports = (
            current_summary.get("csv_imports", [])
            if isinstance(current_summary, dict)
            else []
        )
        dataset.provenance_summary = {
            **submitted_summary,
            **({"csv_imports": preserved_imports} if preserved_imports else {}),
        }
    if payload.model_fields_set & {"dataset_name", "split_config_json", "provenance_summary"}:
        _invalidate_dataset_validation(dataset)
    _commit_or_conflict(session, "Dataset metadata conflicts with an existing version.")
    session.refresh(dataset)
    recorded = _audit(request, staff, "dataset.updated", "dataset", dataset.id)
    return {"data": _dataset_payload(dataset), "meta": {"audit_event_recorded": recorded}}


@router.get("/{dataset_id}/samples")
def list_dataset_samples(
    dataset_id: UUID,
    split: str | None = Query(default=None),
    labeling_status: str | None = None,
    category_code: str | None = Query(default=None, max_length=50),
    q: str | None = Query(default=None, max_length=100),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=200),
    session: Session = Depends(get_db),
    staff: User = Depends(require_permissions(DATASET_MANAGE)),
):
    if session.get(Dataset, dataset_id) is None:
        raise HTTPException(status_code=404, detail="Dataset not found.")
    query = select(DatasetSample).where(DatasetSample.dataset_id == dataset_id)
    if split:
        split = split.upper()
        if split not in SPLITS:
            raise HTTPException(status_code=422, detail="Invalid dataset split.")
        query = query.where(DatasetSample.split == split)
    if labeling_status:
        labeling_status = labeling_status.upper()
        if labeling_status not in LABEL_STATUSES:
            raise HTTPException(status_code=422, detail="Invalid labeling status.")
        query = query.where(DatasetSample.labeling_status == labeling_status)
    if category_code:
        category = session.scalar(
            select(IncidentCategory).where(
                IncidentCategory.category_code == category_code,
                IncidentCategory.is_active.is_(True),
            )
        )
        if category is None:
            raise HTTPException(status_code=422, detail="Unknown or inactive category code.")
        query = query.where(DatasetSample.category_id == category.id)
    if q and q.strip():
        search_term = q.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        query = query.where(DatasetSample.text_content.ilike(f"%{search_term}%", escape="\\"))
    
    total = session.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = session.scalars(
        query.order_by(DatasetSample.created_at, DatasetSample.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    categories = {
        item.id: item
        for item in session.scalars(
            select(IncidentCategory).where(
                IncidentCategory.id.in_({row.category_id for row in rows if row.category_id})
            )
        ).all()
    } if any(row.category_id for row in rows) else {}
    return {
        "data": [_sample_payload(row, categories.get(row.category_id)) for row in rows],
        "meta": {"page": page, "page_size": page_size, "total": total},
    }


@router.post("/{dataset_id}/samples", status_code=status.HTTP_201_CREATED)
def create_dataset_sample(
    dataset_id: UUID,
    payload: SampleCreate,
    request: Request,
    session: Session = Depends(get_db),
    staff: User = Depends(require_permissions(DATASET_MANAGE)),
):
    dataset = _dataset_for_update(session, dataset_id)
    text_content = payload.text_content.strip()
    if not text_content:
        raise HTTPException(status_code=422, detail="Sample text must not be blank.")
    category, label_state = _resolve_label(session, payload.category_code, payload.labeling_status)
    _validate_sample_source(
        session,
        source_report_id=payload.source_report_id,
        source_review_id=payload.source_review_id,
        category=category,
        text_content=text_content,
    )
    fingerprint = _fingerprint(text_content)
    existing_samples = session.scalars(
        select(DatasetSample).where(DatasetSample.dataset_id == dataset.id)
    ).all()
    if any(_fingerprint(item.text_content) == fingerprint for item in existing_samples):
        raise HTTPException(status_code=409, detail="This normalized text already exists in the dataset.")

    sample = DatasetSample(
        dataset_id=dataset.id,
        text_content=text_content,
        category_id=category.id if category else None,
        labeling_status=label_state,
        split=payload.split,
        source_type=payload.source_type.strip(),
        source_report_id=payload.source_report_id,
        source_review_id=payload.source_review_id,
        text_fingerprint=fingerprint,
        label_guideline_version=payload.label_guideline_version,
    )
    session.add(sample)
    _invalidate_dataset_validation(dataset)
    _refresh_dataset_stats(session, dataset)
    _commit_or_conflict(session, "Dataset sample conflicts with an existing record.")
    session.refresh(sample)
    recorded = _audit(
        request,
        staff,
        "dataset.sample.imported",
        "dataset",
        dataset.id,
        details={
            "split": sample.split,
            "labeling_status": sample.labeling_status,
            "category_code": category.category_code if category else None,
        },
    )
    return {
        "data": _sample_payload(sample, category),
        "meta": {"audit_event_recorded": recorded},
    }


@router.patch("/samples/{sample_id}")
def update_dataset_sample(
    sample_id: UUID,
    payload: SamplePatch,
    request: Request,
    session: Session = Depends(get_db),
    staff: User = Depends(require_permissions(DATASET_MANAGE)),
):
    dataset, sample = _sample_for_update(session, sample_id)

    text_content = payload.text_content.strip() if payload.text_content is not None else sample.text_content
    if not text_content:
        raise HTTPException(status_code=422, detail="Sample text must not be blank.")
    if "category_code" in payload.model_fields_set:
        category_code = payload.category_code
    else:
        current_category = session.get(IncidentCategory, sample.category_id) if sample.category_id else None
        category_code = current_category.category_code if current_category else None

    label_state_input = payload.labeling_status
    category, label_state = _resolve_label(session, category_code, label_state_input)
    if payload.text_content is not None:
        sample.text_content = text_content
        sample.text_fingerprint = _fingerprint(text_content)
    if "category_code" in payload.model_fields_set or "labeling_status" in payload.model_fields_set:
        sample.category_id = category.id if category else None
        sample.labeling_status = label_state
    if "split" in payload.model_fields_set:
        sample.split = payload.split
    if "label_guideline_version" in payload.model_fields_set:
        sample.label_guideline_version = payload.label_guideline_version

    existing_samples = session.scalars(
        select(DatasetSample).where(
            DatasetSample.dataset_id == dataset.id,
            DatasetSample.id != sample.id,
        )
    ).all()
    if any(
        _fingerprint(item.text_content) == _fingerprint(sample.text_content)
        for item in existing_samples
    ):
        raise HTTPException(status_code=409, detail="This normalized text already exists in the dataset.")
    _validate_sample_source(
        session,
        source_report_id=sample.source_report_id,
        source_review_id=sample.source_review_id,
        category=category,
        text_content=sample.text_content,
    )
    _invalidate_dataset_validation(dataset)
    _refresh_dataset_stats(session, dataset)
    _commit_or_conflict(session, "Dataset sample conflicts with an existing record.")
    session.refresh(sample)
    recorded = _audit(
        request,
        staff,
        "dataset.sample.updated",
        "dataset",
        dataset.id,
        details={"changed_fields": sorted(payload.model_fields_set)},
    )
    return {
        "data": _sample_payload(sample, category),
        "meta": {"audit_event_recorded": recorded},
    }


@router.delete("/samples/{sample_id}")
def delete_dataset_sample(
    sample_id: UUID,
    request: Request,
    session: Session = Depends(get_db),
    staff: User = Depends(require_permissions(DATASET_MANAGE)),
):
    dataset, sample = _sample_for_update(session, sample_id)
    deleted_sample_id = sample.id
    session.delete(sample)
    _invalidate_dataset_validation(dataset)
    _refresh_dataset_stats(session, dataset)
    _commit_or_conflict(session, "Dataset sample could not be deleted because of a data conflict.")
    recorded = _audit(
        request,
        staff,
        "dataset.sample.deleted",
        "dataset",
        dataset.id,
        details={"sample_id": str(deleted_sample_id)},
    )
    return {
        "data": {"deleted_sample_id": str(deleted_sample_id)},
        "meta": {"audit_event_recorded": recorded},
    }


@router.post("/{dataset_id}/validate")
def validate_dataset(
    dataset_id: UUID,
    request: Request,
    session: Session = Depends(get_db),
    staff: User = Depends(require_permissions(DATASET_MANAGE)),
):
    dataset = _dataset_for_update(session, dataset_id)
    result = _validation_result(session, dataset)
    dataset.sample_count = int(result["sample_count"])
    dataset.class_distribution_json = result["class_distribution"]
    dataset.dataset_status = "READY" if result["valid"] else "DRAFT"
    _commit_or_conflict(session, "Dataset validation could not be committed.")
    recorded = _audit(
        request,
        staff,
        "dataset.validated",
        "dataset",
        dataset.id,
        details={
            "valid": bool(result["valid"]),
            "dataset_fingerprint": result["dataset_fingerprint"],
            "sample_count": result["sample_count"],
        },
    )
    return {
        "data": result,
        "meta": {
            "dataset_status": dataset.dataset_status,
            "audit_event_recorded": recorded,
        },
    }


@router.post("/{dataset_id}/versions", status_code=status.HTTP_201_CREATED)
def create_dataset_version(
    dataset_id: UUID,
    payload: NewDatasetVersion,
    request: Request,
    session: Session = Depends(get_db),
    staff: User = Depends(require_permissions(DATASET_MANAGE)),
):
    parent = session.scalar(
        select(Dataset)
        .where(Dataset.id == dataset_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if parent is None:
        raise HTTPException(status_code=404, detail="Dataset not found.")
    if parent.dataset_status != "READY":
        raise HTTPException(status_code=409, detail="Only a validated READY dataset can be frozen and versioned.")

    result = _validation_result(session, parent)
    if not result["valid"]:
        # READY may have become stale after an out-of-band write. Persist the
        # invalidation before returning the conflict so READY never survives a
        # failed freeze revalidation.
        _invalidate_dataset_validation(parent)
        parent.sample_count = int(result["sample_count"])
        parent.class_distribution_json = result["class_distribution"]
        _commit_or_conflict(session, "Dataset revalidation failed; the dataset was returned to DRAFT.")
        raise HTTPException(
            status_code=409,
            detail={"message": "Dataset validation failed.", "issues": result["issues"]},
        )

    # Reconcile cached totals with the exact snapshot being frozen.
    parent.sample_count = int(result["sample_count"])
    parent.class_distribution_json = result["class_distribution"]
    parent.dataset_status = "FROZEN"
    parent.frozen_at = datetime.now(UTC)
    child = Dataset(
        dataset_name=parent.dataset_name,
        version_label=payload.version_label.strip(),
        parent_dataset_id=parent.id,
        dataset_status="DRAFT",
        label_schema_version=parent.label_schema_version,
        split_config_json=parent.split_config_json,
        sample_count=parent.sample_count,
        class_distribution_json=parent.class_distribution_json,
        provenance_summary={
            "derived_from_dataset_id": str(parent.id),
            "source_provenance": parent.provenance_summary or {},
        },
        created_by=staff.id,
    )
    session.add(child)
    _flush_or_conflict(session, "Dataset version could not be created.")

    parent_samples = session.scalars(
        select(DatasetSample).where(DatasetSample.dataset_id == parent.id)
    ).all()
    for sample in parent_samples:
        session.add(
            DatasetSample(
                dataset_id=child.id,
                text_content=sample.text_content,
                category_id=sample.category_id,
                labeling_status=sample.labeling_status,
                split=sample.split,
                source_type=sample.source_type,
                source_report_id=sample.source_report_id,
                source_review_id=sample.source_review_id,
                text_fingerprint=sample.text_fingerprint,
                label_guideline_version=sample.label_guideline_version,
            )
        )

    _refresh_dataset_stats(session, child)
    _commit_or_conflict(session, "A dataset with this name and version already exists.")
    session.refresh(parent)
    session.refresh(child)
    frozen_recorded = _audit(
        request,
        staff,
        "dataset.frozen",
        "dataset",
        parent.id,
        details={
            "from_status": "READY",
            "to_status": "FROZEN",
            "child_dataset_id": str(child.id),
            "dataset_fingerprint": result["dataset_fingerprint"],
        },
    )
    version_recorded = _audit(
        request,
        staff,
        "dataset.version.created",
        "dataset",
        child.id,
        details={
            "parent_dataset_id": str(parent.id),
            "dataset_status": child.dataset_status,
            "source_dataset_fingerprint": result["dataset_fingerprint"],
        },
    )
    return {
        "data": {"frozen_parent": _dataset_payload(parent), "new_version": _dataset_payload(child)},
        "meta": {
            "audit_event_recorded": frozen_recorded and version_recorded,
            "freeze_audit_event_recorded": frozen_recorded,
            "version_audit_event_recorded": version_recorded,
        },
    }


# CSV import contract: text_content is required; all other DatasetSample
# provenance columns are optional and remain mapped to the existing schema.
CSV_FIELD_MAX_LENGTHS = {
    "category_code": 50,
    "split": 20,
    "labeling_status": 40,
    "source_type": 40,
    "source_report_id": 36,
    "source_review_id": 36,
    "label_guideline_version": 40,
}


def _csv_optional_value(value: str | None) -> str | None:
    if value is None or value == "" or value == r"\N":
        return None
    if not value.strip():
        return None
    # Keep nonblank values exact so padded category/status/split values fail
    # validation instead of being silently corrected.
    return value


def _validate_dataset_csv_rows(
    session: Session,
    dataset: Dataset,
    parsed: ParsedDatasetCsv,
    *,
    max_field_chars: int,
) -> tuple[list[dict[str, object]], list[dict[str, object]], int]:
    """Validate CSV rows using the same Prompt 17 label/source/fingerprint rules."""
    errors: list[dict[str, object]] = [
        dict(item) for item in parsed.structural_errors
    ]
    errors_by_line: dict[int, list[dict[str, object]]] = {}
    for item in errors:
        line = item.get("line_number")
        if isinstance(line, int):
            errors_by_line.setdefault(line, []).append(item)

    existing_texts = session.scalars(
        select(DatasetSample.text_content).where(
            DatasetSample.dataset_id == dataset.id
        )
    ).all()
    existing_fingerprints: set[str] = set()
    for existing_text in existing_texts:
        try:
            existing_fingerprints.add(_fingerprint(existing_text))
        except ValueError:
            continue

    prepared: list[dict[str, object]] = []
    incoming_fingerprints: dict[str, list[int]] = {}

    def add_error(
        line_number: int,
        column: str | None,
        code: str,
        message: str,
    ) -> None:
        item: dict[str, object] = {
            "line_number": line_number,
            "column": column,
            "code": code,
            "message": message,
        }
        errors.append(item)
        errors_by_line.setdefault(line_number, []).append(item)

    for row in parsed.rows:
        line_number = row.line_number
        values = row.values
        row_has_error = False

        for field_name, field_limit in CSV_FIELD_MAX_LENGTHS.items():
            if len(values.get(field_name, "")) > field_limit:
                add_error(
                    line_number,
                    field_name,
                    "FIELD_TOO_LONG",
                    f"Trường {field_name} vượt giới hạn {field_limit} ký tự.",
                )
                row_has_error = True

        text_content = values.get("text_content", "").strip()
        if not text_content:
            add_error(
                line_number,
                "text_content",
                "TEXT_REQUIRED",
                "Nội dung text không được rỗng hoặc chỉ chứa khoảng trắng.",
            )
            row_has_error = True
        elif len(text_content) > max_field_chars:
            add_error(
                line_number,
                "text_content",
                "FIELD_TOO_LONG",
                f"text_content vượt giới hạn {max_field_chars} ký tự.",
            )
            row_has_error = True

        category_code = _csv_optional_value(values.get("category_code"))
        split = _csv_optional_value(values.get("split"))
        labeling_status = _csv_optional_value(values.get("labeling_status"))
        source_type = _csv_optional_value(values.get("source_type")) or "CSV_IMPORT"
        source_report_text = _csv_optional_value(values.get("source_report_id"))
        source_review_text = _csv_optional_value(values.get("source_review_id"))
        label_guideline_version = _csv_optional_value(
            values.get("label_guideline_version")
        )

        if labeling_status is not None and labeling_status not in LABEL_STATUSES:
            add_error(
                line_number,
                "labeling_status",
                "INVALID_LABELING_STATUS",
                "labeling_status không thuộc các giá trị được hỗ trợ.",
            )
            row_has_error = True
        if split is not None and split not in SPLITS:
            add_error(
                line_number,
                "split",
                "INVALID_SPLIT",
                "split chỉ nhận TRAIN, VALIDATION hoặc TEST.",
            )
            row_has_error = True

        category: IncidentCategory | None = None
        label_state = labeling_status or (
            "LABELED" if category_code is not None else "UNLABELED"
        )
        if not row_has_error:
            try:
                # This is the exact Prompt 17 label rule: a category with an
                # omitted labeling_status defaults to LABELED.
                category, label_state = _resolve_label(
                    session, category_code, labeling_status
                )
            except HTTPException:
                add_error(
                    line_number,
                    "category_code",
                    "INVALID_OR_INACTIVE_CATEGORY",
                    "category_code không tồn tại, không active hoặc không khớp labeling_status.",
                )
                row_has_error = True

        if not row_has_error:
            if label_state == "LABELED" and split is None:
                add_error(
                    line_number,
                    "split",
                    "LABELED_SPLIT_REQUIRED",
                    "Sample LABELED phải có split.",
                )
                row_has_error = True
            elif label_state != "LABELED" and split is not None:
                add_error(
                    line_number,
                    "split",
                    "UNLABELED_SPLIT_FORBIDDEN",
                    "Sample chưa được gán nhãn không được gán split.",
                )
                row_has_error = True

        source_report_id: UUID | None = None
        source_review_id: UUID | None = None
        if (source_report_text is None) != (source_review_text is None):
            add_error(
                line_number,
                "source_review_id",
                "SOURCE_PAIR_REQUIRED",
                "source_report_id và source_review_id phải được cung cấp cùng nhau.",
            )
            row_has_error = True

        if source_report_text is not None:
            try:
                source_report_id = UUID(source_report_text)
            except ValueError:
                add_error(
                    line_number,
                    "source_report_id",
                    "INVALID_UUID",
                    "source_report_id phải là UUID hợp lệ.",
                )
                row_has_error = True
        if source_review_text is not None:
            try:
                source_review_id = UUID(source_review_text)
            except ValueError:
                add_error(
                    line_number,
                    "source_review_id",
                    "INVALID_UUID",
                    "source_review_id phải là UUID hợp lệ.",
                )
                row_has_error = True

        fingerprint: str | None = None
        if text_content:
            try:
                fingerprint = _fingerprint(text_content)
            except ValueError:
                add_error(
                    line_number,
                    "text_content",
                    "INVALID_TEXT",
                    "Không thể tạo fingerprint cho text_content.",
                )
                row_has_error = True

        if fingerprint is not None:
            incoming_fingerprints.setdefault(fingerprint, []).append(line_number)
            if fingerprint in existing_fingerprints:
                add_error(
                    line_number,
                    "text_content",
                    "DUPLICATE_EXISTING_SAMPLE",
                    "Normalized fingerprint đã tồn tại trong Dataset.",
                )
                row_has_error = True

        if source_report_id is not None and source_review_id is not None:
            try:
                # Validate existence, report/review pairing, selected category
                # and exact immutable source report text even for unlabeled rows.
                _validate_sample_source(
                    session,
                    source_report_id=source_report_id,
                    source_review_id=source_review_id,
                    category=category,
                    text_content=text_content,
                )
            except HTTPException as exc:
                detail = (
                    exc.detail
                    if isinstance(exc.detail, str)
                    else "Nguồn report/review không hợp lệ."
                )
                add_error(
                    line_number,
                    "source_review_id",
                    "SOURCE_PROVENANCE_MISMATCH",
                    detail,
                )
                row_has_error = True

        if not row_has_error and fingerprint is not None:
            prepared.append(
                {
                    "line_number": line_number,
                    "text_content": text_content,
                    "category_id": category.id if category else None,
                    "category_code": category.category_code if category else None,
                    "labeling_status": label_state,
                    "split": split,
                    "source_type": source_type,
                    "source_report_id": source_report_id,
                    "source_review_id": source_review_id,
                    "text_fingerprint": fingerprint,
                    "label_guideline_version": label_guideline_version,
                }
            )

    for line_numbers in incoming_fingerprints.values():
        if len(line_numbers) > 1:
            for line_number in line_numbers:
                add_error(
                    line_number,
                    "text_content",
                    "DUPLICATE_IN_FILE",
                    "Normalized fingerprint xuất hiện nhiều lần trong cùng file CSV.",
                )

    if not parsed.rows and not parsed.structural_errors:
        errors.append(
            {
                "line_number": 2,
                "column": "text_content",
                "code": "NO_DATA_ROWS",
                "message": "CSV phải có ít nhất một dòng dữ liệu.",
            }
        )

    bad_lines = set(errors_by_line)
    valid_rows = sum(1 for row in parsed.rows if row.line_number not in bad_lines)
    prepared = [
        row for row in prepared if row["line_number"] not in bad_lines
    ]
    return prepared, errors, valid_rows


def _dataset_csv_history(dataset: Dataset) -> list[dict[str, object]]:
    summary = dataset.provenance_summary or {}
    if not isinstance(summary, dict):
        raise HTTPException(
            status_code=409,
            detail="Dataset provenance metadata is malformed; import is blocked.",
        )
    history = summary.get("csv_imports", [])
    if not isinstance(history, list) or any(not isinstance(item, dict) for item in history):
        raise HTTPException(
            status_code=409,
            detail="Dataset CSV import history is malformed; import is blocked.",
        )
    return history


async def _read_dataset_csv_upload_async(file: StarletteUploadFile, max_file_bytes: int) -> bytes:
    try:
        content = await file.read(max_file_bytes + 1)
    finally:
        await file.close()
    if len(content) > max_file_bytes:
        raise HTTPException(
            status_code=413,
            detail={"message": "CSV file exceeds the configured size limit.", "max_file_bytes": max_file_bytes},
        )
    return content


async def _extract_dataset_csv_multipart(
    request: Request,
    *,
    max_file_bytes: int,
    require_preview_token: bool,
) -> tuple[bytes, str | None, str | None]:
    # The permission dependency has already run before this endpoint body.
    # Parse multipart manually so unauthorised callers do not trigger file parsing.
    content_length = request.headers.get("content-length")
    if content_length is None:
        raise HTTPException(
            status_code=411,
            detail="Content-Length is required for bounded CSV uploads.",
        )
    try:
        request_size = int(content_length)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid Content-Length header.") from None
    if request_size > max_file_bytes + 64 * 1024:
        raise HTTPException(
            status_code=413,
            detail={"message": "CSV request exceeds the configured size limit.", "max_file_bytes": max_file_bytes},
        )

    form = await request.form(max_files=1, max_fields=1)
    expected_fields = {"file", "preview_token"} if require_preview_token else {"file"}
    items = form.multi_items()
    if len(items) != len(expected_fields) or {key for key, _ in items} != expected_fields:
        await form.close()
        raise HTTPException(
            status_code=422,
            detail="Multipart request must contain exactly one file and the required form fields.",
        )

    upload = form.get("file")
    preview_token_value = form.get("preview_token")
    if not isinstance(upload, StarletteUploadFile):
        await form.close()
        raise HTTPException(status_code=422, detail="Multipart field 'file' must be a CSV upload.")
    if require_preview_token and not isinstance(preview_token_value, str):
        await form.close()
        raise HTTPException(status_code=422, detail="Multipart field 'preview_token' is required.")

    filename = upload.filename
    try:
        content = await _read_dataset_csv_upload_async(upload, max_file_bytes)
        return (
            content,
            preview_token_value if isinstance(preview_token_value, str) else None,
            filename,
        )
    finally:
        await form.close()


@router.post(
    "/{dataset_id}/imports/csv/preview",
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "multipart/form-data": {
                    "schema": {
                        "type": "object",
                        "required": ["file"],
                        "properties": {"file": {"type": "string", "format": "binary"}},
                    }
                }
            },
        }
    },
)
async def preview_dataset_csv_import(
    dataset_id: UUID,
    request: Request,
    session: Session = Depends(get_db),
    staff: User = Depends(require_permissions(DATASET_MANAGE)),
):
    settings = get_settings()
    content, _, filename = await _extract_dataset_csv_multipart(
        request,
        max_file_bytes=settings.dataset_csv_max_file_bytes,
        require_preview_token=False,
    )
    try:
        parsed = parse_dataset_csv(
            content,
            filename,
            max_file_bytes=settings.dataset_csv_max_file_bytes,
            max_rows=settings.dataset_csv_max_rows,
        )
    except DatasetCsvInputError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"message": "CSV file validation failed.", "errors": exc.errors},
        ) from exc

    dataset = session.get(Dataset, dataset_id)
    if dataset is None:
        raise HTTPException(status_code=404, detail="Dataset not found.")

    idempotency_key = dataset_csv_idempotency_key(dataset.id, parsed.file_sha256)
    previous_receipt = next(
        (
            item
            for item in _dataset_csv_history(dataset)
            if item.get("idempotency_key") == idempotency_key
        ),
        None,
    )
    if previous_receipt is not None:
        replay_rows = int(previous_receipt.get("total_rows", 0))
        replay_token = create_dataset_csv_preview_token(
            settings.secret_key.get_secret_value(),
            dataset.id,
            staff.id,
            dataset.version_label,
            dataset.label_schema_version,
            parsed.file_sha256,
            replay_rows,
        )
        recorded = _audit(
            request,
            staff,
            "dataset.csv_import_replay_detected",
            "dataset",
            dataset.id,
            details={
                "file_sha256": parsed.file_sha256,
                "idempotency_key": idempotency_key,
                "import_id": previous_receipt.get("import_id"),
            },
        )
        preview_rows = [
            {"line_number": row.line_number, **row.values}
            for row in parsed.rows[: settings.dataset_csv_preview_rows]
        ]
        return {
            "data": {
                "dataset_id": str(dataset.id),
                "dataset_version": dataset.version_label,
                "filename": parsed.filename,
                "file_sha256": parsed.file_sha256,
                "encoding": parsed.encoding,
                "total_rows": replay_rows,
                "valid_rows": int(previous_receipt.get("valid_rows", 0)),
                "rejected_rows": int(previous_receipt.get("rejected_rows", 0)),
                "valid": True,
                "can_import": False,
                "already_imported": True,
                "existing_import": previous_receipt,
                "preview_rows": preview_rows,
                "errors": [],
                "error_count": 0,
                "errors_truncated": False,
                "preview_token": replay_token,
                "idempotency_key": idempotency_key,
            },
            "meta": {
                "max_file_bytes": settings.dataset_csv_max_file_bytes,
                "max_rows": settings.dataset_csv_max_rows,
                "preview_rows": settings.dataset_csv_preview_rows,
                "audit_event_recorded": recorded,
            },
        }

    if dataset.dataset_status in {"FROZEN", "ARCHIVED"}:
        raise HTTPException(status_code=409, detail="Frozen or archived datasets are read-only.")

    prepared, errors, valid_rows = _validate_dataset_csv_rows(
        session,
        dataset,
        parsed,
        max_field_chars=settings.dataset_csv_max_field_chars,
    )
    total_rows = len(parsed.rows) + len(parsed.structural_errors)
    rejected_rows = max(0, total_rows - valid_rows)
    idempotency_key = dataset_csv_idempotency_key(dataset.id, parsed.file_sha256)
    token = create_dataset_csv_preview_token(
        settings.secret_key.get_secret_value(),
        dataset.id,
        staff.id,
        dataset.version_label,
        dataset.label_schema_version,
        parsed.file_sha256,
        total_rows,
    )
    recorded = _audit(
        request,
        staff,
        "dataset.csv_import_previewed",
        "dataset",
        dataset.id,
        details={
            "file_sha256": parsed.file_sha256,
            "total_rows": total_rows,
            "valid_rows": valid_rows,
            "rejected_rows": rejected_rows,
            "idempotency_key": idempotency_key,
        },
        outcome="SUCCEEDED" if rejected_rows == 0 and valid_rows > 0 else "REJECTED",
    )
    preview_rows = [
        {"line_number": row.line_number, **row.values}
        for row in parsed.rows[: settings.dataset_csv_preview_rows]
    ]
    return {
        "data": {
            "dataset_id": str(dataset.id),
            "dataset_version": dataset.version_label,
            "filename": parsed.filename,
            "file_sha256": parsed.file_sha256,
            "encoding": parsed.encoding,
            "total_rows": total_rows,
            "valid_rows": valid_rows,
            "rejected_rows": rejected_rows,
            "valid": rejected_rows == 0 and valid_rows > 0,
            "can_import": rejected_rows == 0 and valid_rows > 0,
            "preview_rows": preview_rows,
            "errors": errors[:500],
            "error_count": len(errors),
            "errors_truncated": len(errors) > 500,
            "preview_token": token,
            "idempotency_key": idempotency_key,
        },
        "meta": {
            "max_file_bytes": settings.dataset_csv_max_file_bytes,
            "max_rows": settings.dataset_csv_max_rows,
            "preview_rows": settings.dataset_csv_preview_rows,
            "audit_event_recorded": recorded,
        },
    }


@router.post(
    "/{dataset_id}/imports/csv",
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "multipart/form-data": {
                    "schema": {
                        "type": "object",
                        "required": ["file", "preview_token"],
                        "properties": {
                            "file": {"type": "string", "format": "binary"},
                            "preview_token": {"type": "string"},
                        },
                    }
                }
            },
        }
    },
)
async def import_dataset_csv(
    dataset_id: UUID,
    request: Request,
    session: Session = Depends(get_db),
    staff: User = Depends(require_permissions(DATASET_MANAGE)),
):
    settings = get_settings()
    content, preview_token, filename = await _extract_dataset_csv_multipart(
        request,
        max_file_bytes=settings.dataset_csv_max_file_bytes,
        require_preview_token=True,
    )
    assert preview_token is not None
    try:
        parsed = parse_dataset_csv(
            content,
            filename,
            max_file_bytes=settings.dataset_csv_max_file_bytes,
            max_rows=settings.dataset_csv_max_rows,
        )
    except DatasetCsvInputError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"message": "CSV file validation failed.", "errors": exc.errors},
        ) from exc

    dataset = session.scalar(
        select(Dataset)
        .where(Dataset.id == dataset_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if dataset is None:
        raise HTTPException(status_code=404, detail="Dataset not found.")

    total_rows = len(parsed.rows) + len(parsed.structural_errors)
    token_valid = verify_dataset_csv_preview_token(
        preview_token,
        settings.secret_key.get_secret_value(),
        dataset.id,
        staff.id,
        dataset.version_label,
        dataset.label_schema_version,
        parsed.file_sha256,
        total_rows,
        ttl_seconds=settings.dataset_csv_preview_token_ttl_seconds,
    )
    if not token_valid:
        session.rollback()
        raise HTTPException(
            status_code=409,
            detail="CSV preview token is invalid, expired, or does not match this file, Dataset version, or user.",
        )

    idempotency_key = dataset_csv_idempotency_key(dataset.id, parsed.file_sha256)
    import_history = _dataset_csv_history(dataset)
    previous_receipt = next(
        (item for item in import_history if item.get("idempotency_key") == idempotency_key),
        None,
    )
    if previous_receipt is not None:
        replay_dataset_status = dataset.dataset_status
        replay_sample_count = dataset.sample_count
        replay_class_distribution = dataset.class_distribution_json or {}
        session.rollback()
        return {
            "data": {
                "import": previous_receipt,
                "dataset_status": replay_dataset_status,
                "sample_count": replay_sample_count,
                "class_distribution": replay_class_distribution,
            },
            "meta": {"idempotent_replay": True, "audit_event_recorded": False},
        }

    if dataset.dataset_status in {"FROZEN", "ARCHIVED"}:
        session.rollback()
        raise HTTPException(status_code=409, detail="Frozen or archived datasets are read-only.")

    prepared, errors, valid_rows = _validate_dataset_csv_rows(
        session,
        dataset,
        parsed,
        max_field_chars=settings.dataset_csv_max_field_chars,
    )
    rejected_rows = max(0, total_rows - valid_rows)
    if rejected_rows or not prepared:
        recorded = _audit(
            request,
            staff,
            "dataset.csv_import_rejected",
            "dataset",
            dataset.id,
            details={
                "file_sha256": parsed.file_sha256,
                "idempotency_key": idempotency_key,
                "total_rows": total_rows,
                "valid_rows": valid_rows,
                "rejected_rows": rejected_rows,
                "error_count": len(errors),
            },
            outcome="REJECTED",
        )
        session.rollback()
        raise HTTPException(
            status_code=422,
            detail={
                "message": "CSV changed or failed validation after preview; no samples were imported.",
                "total_rows": total_rows,
                "valid_rows": valid_rows,
                "rejected_rows": rejected_rows,
                "errors": errors[:500],
                "error_count": len(errors),
                "errors_truncated": len(errors) > 500,
                "audit_event_recorded": recorded,
            },
        )

    imported_at = datetime.now(UTC).isoformat()
    source_type_counts: dict[str, int] = {}
    samples: list[DatasetSample] = []
    for row in prepared:
        source_type = str(row["source_type"])
        source_type_counts[source_type] = source_type_counts.get(source_type, 0) + 1
        samples.append(
            DatasetSample(
                dataset_id=dataset.id,
                text_content=str(row["text_content"]),
                category_id=row["category_id"],
                labeling_status=str(row["labeling_status"]),
                split=row["split"],
                source_type=source_type,
                source_report_id=row["source_report_id"],
                source_review_id=row["source_review_id"],
                text_fingerprint=str(row["text_fingerprint"]),
                label_guideline_version=row["label_guideline_version"],
            )
        )
    session.add_all(samples)
    receipt: dict[str, object] = {
        "import_id": str(uuid4()),
        "idempotency_key": idempotency_key,
        "dataset_id": str(dataset.id),
        "dataset_version": dataset.version_label,
        "imported_by": str(staff.id),
        "imported_at": imported_at,
        "filename": parsed.filename,
        "file_sha256": parsed.file_sha256,
        "encoding": parsed.encoding,
        "total_rows": total_rows,
        "valid_rows": valid_rows,
        "rejected_rows": 0,
        "imported_sample_count": len(samples),
        "source_type_counts": source_type_counts,
        "result": "COMMITTED",
        "validation_result": "PASSED",
        "format_version": "stnlp-dataset-csv-v1",
    }
    updated_summary = dict(dataset.provenance_summary or {})
    updated_summary["csv_imports"] = [*import_history[-99:], receipt]
    dataset.provenance_summary = updated_summary
    _invalidate_dataset_validation(dataset)
    _refresh_dataset_stats(session, dataset)
    _commit_or_conflict(session, "CSV import conflicted with existing Dataset data; no samples were imported.")
    session.refresh(dataset)

    recorded = _audit(
        request,
        staff,
        "dataset.csv_imported",
        "dataset",
        dataset.id,
        details={
            "import_id": receipt["import_id"],
            "idempotency_key": idempotency_key,
            "file_sha256": parsed.file_sha256,
            "total_rows": total_rows,
            "valid_rows": valid_rows,
            "rejected_rows": 0,
            "imported_sample_count": len(samples),
            "dataset_version": dataset.version_label,
        },
    )
    return {
        "data": {
            "import": receipt,
            "dataset_status": dataset.dataset_status,
            "sample_count": dataset.sample_count,
            "class_distribution": dataset.class_distribution_json,
        },
        "meta": {"idempotent_replay": False, "audit_event_recorded": recorded},
    }
