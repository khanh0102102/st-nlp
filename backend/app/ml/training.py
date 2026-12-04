from __future__ import annotations

import contextlib
import hashlib
import logging
import os
import platform
import time
from datetime import UTC, datetime
from pathlib import Path
from uuid import UUID, uuid4

import joblib
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.db.models import (
    Dataset,
    DatasetSample,
    IncidentCategory,
    ModelVersion,
    TrainingMetric,
    TrainingRun,
)
from app.infrastructure.audit import append_audit_event
from app.infrastructure.request_id import current_request_id
from app.ml.classical import fit_classical
from app.ml.contracts import LABEL_SCHEMA_VERSION
from app.ml.metrics import evaluate_predictions, flatten_metrics
from app.ml.preprocessing import PREPROCESSING_VERSION, text_fingerprint

logger = logging.getLogger(__name__)


def _audit_training_event(
    *,
    actor_id: UUID,
    action: str,
    resource_type: str,
    resource_id: UUID,
    outcome: str,
    details: dict[str, object] | None = None,
) -> bool:
    request_id = current_request_id()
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
        logger.exception(
            "Training audit write failed action=%s request_id=%s",
            action,
            request_id,
        )
        return False


SUPPORTED_FAMILIES = {"NB", "SVM", "CNN_1D", "LSTM"}


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _load_training_data(session: Session, dataset_id: UUID):
    dataset = session.get(Dataset, dataset_id)
    if dataset is None:
        raise ValueError("Dataset does not exist.")
    if dataset.dataset_status != "FROZEN":
        raise ValueError("Training requires a FROZEN dataset version.")

    rows = session.scalars(
        select(DatasetSample)
        .where(
            DatasetSample.dataset_id == dataset_id,
            DatasetSample.labeling_status == "LABELED",
        )
        .order_by(DatasetSample.created_at, DatasetSample.id)
    ).all()
    if not rows:
        raise ValueError("Frozen dataset contains no labeled samples.")

    category_rows = session.scalars(
        select(IncidentCategory).where(IncidentCategory.is_active.is_(True))
    ).all()
    id_to_code = {row.id: row.category_code for row in category_rows}
    class_codes = sorted(id_to_code.values())
    if len(class_codes) != 11:
        raise ValueError("Exactly 11 active categories must exist before training.")

    by_split: dict[str, list[DatasetSample]] = {
        "TRAIN": [],
        "VALIDATION": [],
        "TEST": [],
    }
    fingerprints: dict[str, str] = {}
    for row in rows:
        if row.category_id is None or row.category_id not in id_to_code:
            raise ValueError(f"Labeled sample {row.id} has an invalid category.")
        if row.split not in by_split:
            raise ValueError(f"Sample {row.id} has no valid TRAIN/VALIDATION/TEST split.")
        # Recompute from immutable text; stored fingerprints may use an older policy.
        fingerprint = text_fingerprint(row.text_content)
        previous_split = fingerprints.get(fingerprint)
        if previous_split is not None:
            if previous_split != row.split:
                raise ValueError(
                    "Identical normalized text appears in multiple dataset splits."
                )
            raise ValueError(
                "Duplicate normalized text appears more than once in the same dataset split."
            )
        fingerprints[fingerprint] = row.split
        by_split[row.split].append(row)

    for split, split_rows in by_split.items():
        if not split_rows:
            raise ValueError(f"Dataset split {split} is empty.")

    train_codes = {id_to_code[row.category_id] for row in by_split["TRAIN"]}
    missing_train = set(class_codes) - train_codes
    if missing_train:
        raise ValueError(
            "TRAIN split must contain all 11 categories; missing: "
            + ", ".join(sorted(missing_train))
        )

    payload = {}
    for split, split_rows in by_split.items():
        payload[split] = {
            "texts": [row.text_content for row in split_rows],
            "labels": [id_to_code[row.category_id] for row in split_rows],
        }
    return dataset, payload, class_codes, category_rows


def train_registered_model(
    *,
    session: Session,
    dataset_id: UUID,
    model_family: str,
    created_by: UUID,
    random_seed: int = 42,
    epochs: int = 15,
    training_run_id: UUID | None = None,
    expected_snapshot: str | None = None,
) -> ModelVersion:
    family = model_family.upper()
    if family not in SUPPORTED_FAMILIES:
        _audit_training_event(
            actor_id=created_by,
            action="training.execution",
            resource_type="dataset",
            resource_id=dataset_id,
            outcome="FAILED",
            details={
                "status": "REJECTED",
                "reason_code": "UNSUPPORTED_MODEL_FAMILY",
            },
        )
        raise ValueError("model_family must be NB, SVM, CNN_1D or LSTM.")

    try:
        dataset, splits, class_codes, categories = _load_training_data(
            session, dataset_id
        )
    except Exception as exc:
        _audit_training_event(
            actor_id=created_by,
            action="training.execution",
            resource_type="dataset",
            resource_id=dataset_id,
            outcome="FAILED",
            details={
                "model_family": family,
                "status": "REJECTED",
                "reason_code": type(exc).__name__,
            },
        )
        raise
    started = datetime.now(UTC)
    run = session.get(TrainingRun, training_run_id) if training_run_id else None
    if training_run_id and (run is None or run.run_status != "RUNNING"):
        raise ValueError("Training run is not owned in RUNNING state.")
    if expected_snapshot is not None:
        from app.ml.training_jobs import dataset_snapshot
        if dataset_snapshot(session, dataset_id) != expected_snapshot:
            raise ValueError("DATASET_SNAPSHOT_MISMATCH")
    if run is None:
        run = TrainingRun(
            dataset_id=dataset_id,
            model_family=family,
            algorithm_name={
                "NB": "MultinomialNB",
                "SVM": "LinearSVC",
                "CNN_1D": "TextCNN1D",
                "LSTM": "BidirectionalLSTM",
            }[family],
            text_representation=(
                "TFIDF_WORD_NGRAM_1_2" if family in {"NB", "SVM"} else "TOKEN_IDS_VOCAB"
            ),
            hyperparameters_json={
                "random_seed": random_seed,
                "epochs": epochs if family in {"CNN_1D", "LSTM"} else None,
                "class_count": len(class_codes),
                "splits": {key: len(value["labels"]) for key, value in splits.items()},
            },
            preprocessing_version=PREPROCESSING_VERSION,
            random_seed=random_seed,
            code_version=os.getenv("GIT_COMMIT_SHA"),
            environment_version=f"python-{platform.python_version()}",
            run_status="RUNNING",
            started_at=started,
            created_by=created_by,
        )
        try:
            session.add(run)
            session.commit()
            session.refresh(run)
        except Exception as exc:
            session.rollback()
            _audit_training_event(
                actor_id=created_by,
                action="training.execution",
                resource_type="dataset",
                resource_id=dataset_id,
                outcome="FAILED",
                details={"model_family": family, "status": "FAILED", "phase": "training_run_persist", "reason_code": type(exc).__name__},
            )
            raise
    else:
        run.progress_json = {"stage": "FITTING", "attempt": run.attempt_count}
        session.commit()

    started_clock = time.monotonic()
    try:
        settings = get_settings()
        version_label = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ") + "-" + uuid4().hex[:6]
        suffix = ".joblib" if family in {"NB", "SVM"} else ".pt"
        relative_path = Path("models") / family.lower() / version_label / ("model" + suffix)
        artifact_path = settings.model_artifacts_dir / relative_path
        temporary_artifact_path = artifact_path.with_name(
            artifact_path.name + ".tmp-" + uuid4().hex
        )
        artifact_path.parent.mkdir(parents=True, exist_ok=True)

        if family in {"NB", "SVM"}:
            model, metadata = fit_classical(
                family,
                splits["TRAIN"]["texts"],
                splits["TRAIN"]["labels"],
                random_seed,
            )
            metrics = {
                split: evaluate_predictions(
                    values["labels"],
                    model.predict(values["texts"]).tolist(),
                    class_codes,
                )
                for split, values in splits.items()
            }
            joblib.dump(
                {"pipeline": model, "metadata": metadata},
                temporary_artifact_path,
                compress=3,
            )
            hyperparameters = {
                "tfidf": metadata["vectorizer"],
                "classifier": metadata["hyperparameters"],
                "confidence_type": metadata["confidence_type"],
            }
        else:
            try:
                from app.ml.neural import train_neural
            except ImportError as exc:
                raise RuntimeError(
                    "CNN_1D/LSTM training requires the optional neural dependencies "
                    "listed in backend/requirements-neural.txt."
                ) from exc

            metadata, metrics = train_neural(
                model_family=family,
                train_texts=splits["TRAIN"]["texts"],
                train_labels=splits["TRAIN"]["labels"],
                validation_texts=splits["VALIDATION"]["texts"],
                validation_labels=splits["VALIDATION"]["labels"],
                test_texts=splits["TEST"]["texts"],
                test_labels=splits["TEST"]["labels"],
                class_codes=class_codes,
                output_path=temporary_artifact_path,
                random_seed=random_seed,
                epochs=epochs,
            )
            hyperparameters = {
                "max_epochs": epochs,
                "best_epoch": metadata["best_epoch"],
                "seed": random_seed,
                "confidence_type": metadata["confidence_type"],
            }

        os.replace(temporary_artifact_path, artifact_path)
        checksum = _sha256_file(artifact_path)
        elapsed_ms = int((time.monotonic() - started_clock) * 1000)
        if training_run_id:
            session.refresh(run)
            timeout_seconds = int(os.getenv("TRAINING_RUN_TIMEOUT_SECONDS", "3600"))
            if run.started_at and (datetime.now(UTC) - run.started_at).total_seconds() > timeout_seconds:
                raise TimeoutError("TRAINING_RUN_TIMEOUT")
            if run.cancel_requested_at is not None:
                raise RuntimeError("TRAINING_CANCEL_REQUESTED")
        metric_rows = flatten_metrics(metrics)
        code_to_id = {row.category_code: row.id for row in categories}
        for item in metric_rows:
            category_id = (
                code_to_id[item["category_code"]]
                if item["category_code"]
                else None
            )
            session.add(
                TrainingMetric(
                    training_run_id=run.id,
                    metric_name=item["metric_name"],
                    metric_value=item["metric_value"],
                    data_split=item["data_split"],
                    averaging=item["averaging"],
                    category_id=category_id,
                    support_count=item["support_count"],
                    metric_details_json=item.get("metric_details_json"),
                )
            )

        run.run_status = "SUCCEEDED"
        run.progress_json = {"stage": "SUCCEEDED"}
        run.worker_id = None
        run.lease_expires_at = None
        run.finished_at = datetime.now(UTC)
        run.duration_ms = elapsed_ms
        run.output_artifact_uri = relative_path.as_posix()
        run.hyperparameters_json = {
            **(run.hyperparameters_json or {}),
            **hyperparameters,
        }
        summary = {
            split: {
                "accuracy": values["accuracy"],
                "precision_macro": values["precision_macro"],
                "recall_macro": values["recall_macro"],
                "f1_macro": values["f1_macro"],
                "f1_weighted": values["f1_weighted"],
                "support": values["support"],
            }
            for split, values in metrics.items()
        }
        model_version = ModelVersion(
            model_family=family,
            algorithm_name=run.algorithm_name,
            version_label=version_label,
            text_representation=run.text_representation,
            preprocessing_version=PREPROCESSING_VERSION,
            label_schema_version=LABEL_SCHEMA_VERSION,
            training_run_id=run.id,
            artifact_uri=relative_path.as_posix(),
            artifact_checksum=checksum,
            hyperparameters_json=run.hyperparameters_json,
            metrics_summary_json=summary,
            model_status="EVALUATED",
            registered_by=created_by,
        )
        session.add(model_version)
        session.commit()
        session.refresh(model_version)
    except Exception as exc:
        with contextlib.suppress(UnboundLocalError, OSError):
            temporary_artifact_path.unlink(missing_ok=True)
        with contextlib.suppress(UnboundLocalError, OSError):
            artifact_path.unlink(missing_ok=True)
        session.rollback()
        failed_run = session.get(TrainingRun, run.id)
        if failed_run is not None:
            failed_run.run_status = "FAILED"
            failed_run.finished_at = datetime.now(UTC)
            failed_run.duration_ms = int((time.monotonic() - started_clock) * 1000)
            failed_run.failure_summary = type(exc).__name__[:2000]
            failed_run.failure_code = type(exc).__name__.upper()[:80]
            failed_run.worker_id = None
            failed_run.lease_expires_at = None
            session.commit()
        _audit_training_event(
            actor_id=created_by,
            action="training.execution",
            resource_type="training_run",
            resource_id=run.id,
            outcome="FAILED",
            details={
                "model_family": family,
                "status": "FAILED",
                "reason_code": type(exc).__name__,
            },
        )
        raise

    audit_recorded = _audit_training_event(
        actor_id=created_by,
        action="training.execution",
        resource_type="training_run",
        resource_id=run.id,
        outcome="SUCCEEDED",
        details={
            "model_family": family,
            "status": "SUCCEEDED",
            "dataset_status": dataset.dataset_status,
            "output_model_version_id": str(model_version.id),
            "duration_ms": run.duration_ms,
        },
    )
    if not audit_recorded:
        raise RuntimeError(
            "Training committed successfully, but its audit event could not be written. "
            f"TrainingRun={run.id}; ModelVersion={model_version.id}. Check the local audit sink."
        )
    return model_version
