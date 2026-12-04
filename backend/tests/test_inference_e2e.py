from __future__ import annotations

import os
from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

import app.api.models as model_api
import app.api.reports as reports_api
import app.ml.training as training_api
import app.ml.training_jobs as training_jobs
from app.api.dependencies import get_current_user, get_db
from app.db.models import (
    Dataset,
    DatasetSample,
    IncidentCategory,
    ModelVersion,
    User,
)
from app.db.seed import CATEGORIES
from app.infrastructure.database import SessionLocal
from app.main import app
from app.ml.contracts import LABEL_SCHEMA_VERSION

pytestmark = pytest.mark.skipif(
    os.getenv("RUN_INFERENCE_E2E") != "1",
    reason="requires the running PostgreSQL, API, and isolated inference containers",
)


def test_registry_lifecycle_and_report_prediction_through_internal_container(
    monkeypatch,
) -> None:
    """Synthetic data validates mechanics only; it is not model quality evidence."""
    monkeypatch.setattr(training_api, "_audit_training_event", lambda **_kwargs: True)
    monkeypatch.setattr(model_api, "_audit", lambda *_args, **_kwargs: True)
    monkeypatch.setattr(reports_api, "_audit", lambda *_args, **_kwargs: True)

    citizen_user = None
    dataset_id = uuid4()
    model_id = None
    previous_active_id = None

    with SessionLocal() as session:
        admin = User(
            email=f"inference-e2e-admin-{uuid4().hex}@example.test",
            display_name="Synthetic inference test admin",
            role_codes=["ADMIN"],
        )
        citizen = User(
            email=f"inference-e2e-citizen-{uuid4().hex}@example.test",
            display_name="Synthetic inference test citizen",
            role_codes=["CITIZEN"],
        )
        session.add_all([admin, citizen])
        session.flush()
        citizen_user = citizen

        categories = session.scalars(
            select(IncidentCategory)
            .where(IncidentCategory.is_active.is_(True))
            .order_by(IncidentCategory.sort_order)
        ).all()
        assert tuple(row.category_code for row in categories) == tuple(
            item[0] for item in CATEGORIES
        )
        previous_active_id = session.scalar(
            select(ModelVersion.id).where(ModelVersion.model_status == "ACTIVE")
        )

        dataset = Dataset(
            id=dataset_id,
            dataset_name=f"synthetic-inference-e2e-{uuid4().hex[:10]}",
            version_label="v1",
            dataset_status="DRAFT",
            label_schema_version=LABEL_SCHEMA_VERSION,
            split_config_json={"TRAIN": 0.5, "VALIDATION": 0.25, "TEST": 0.25},
            sample_count=0,
            class_distribution_json={},
            provenance_summary={
                "purpose": "synthetic integration mechanics; not quality data"
            },
            created_by=admin.id,
        )
        session.add(dataset)
        session.flush()
        samples = []
        for category in categories:
            for split in ("TRAIN", "VALIDATION", "TEST"):
                text = (
                    f"Synthetic {split} example for {category.category_code}; "
                    "no real report data."
                )
                samples.append(
                    DatasetSample(
                        dataset_id=dataset.id,
                        text_content=text,
                        category_id=category.id,
                        labeling_status="LABELED",
                        split=split,
                        source_type="SYNTHETIC_CI",
                        text_fingerprint=training_api.text_fingerprint(text),
                        label_guideline_version="synthetic-ci-v1",
                    )
                )
        session.add_all(samples)
        session.flush()
        dataset.sample_count = len(samples)
        dataset.class_distribution_json = {
            category.category_code: 3 for category in categories
        }
        dataset.dataset_status = "FROZEN"
        dataset.frozen_at = datetime.now(UTC)
        session.commit()
        admin_id = admin.id

    try:
        with SessionLocal() as session:
            run, created = training_jobs.enqueue_training_run(
                session,
                dataset_id=dataset_id,
                model_family="NB",
                created_by=admin_id,
                idempotency_key=f"inference-e2e-{uuid4().hex}",
                random_seed=22,
            )
            assert created
            snapshot = run.dataset_snapshot_sha256
            assert snapshot is not None
            run.run_status = "RUNNING"
            run.started_at = datetime.now(UTC)
            session.commit()

            evaluated = training_api.train_registered_model(
                session=session,
                dataset_id=dataset_id,
                model_family="NB",
                created_by=admin_id,
                random_seed=22,
                training_run_id=run.id,
                expected_snapshot=snapshot,
            )
            assert evaluated.model_status == "EVALUATED"
            model_id = evaluated.id

        model_request = SimpleNamespace(state=SimpleNamespace(request_id=None))
        with SessionLocal() as session:
            approved = model_api.approve_model(
                model_id=model_id,
                request=model_request,
                session=session,
                staff=session.get(User, admin_id),
            )
            assert approved["data"]["status"] == "APPROVED"
        with SessionLocal() as session:
            activated = model_api.activate_model(
                model_id=model_id,
                request=model_request,
                session=session,
                staff=session.get(User, admin_id),
            )
            assert activated["data"]["status"] == "ACTIVE"

        previous_overrides = app.dependency_overrides.copy()

        def db_override():
            with SessionLocal() as session:
                yield session

        app.dependency_overrides[get_db] = db_override
        app.dependency_overrides[get_current_user] = lambda: citizen_user
        try:
            with TestClient(app) as client:
                response = client.post(
                    "/api/v1/citizen/reports",
                    json={"raw_content": "Synthetic CI integration report text."},
                )
                assert response.status_code == 201, response.text
                prediction = response.json()["meta"]["prediction"]
                assert prediction["inference_status"] == "SUCCEEDED"
                assert prediction["predicted_category"]["category_code"] in {
                    item[0] for item in CATEGORIES
                }
                assert prediction["confidence_type"] == "MODEL_PROBABILITY_UNCALIBRATED"
                assert prediction["confidence_value"] is not None
                assert prediction["model_version_id"] == str(model_id)
                assert (
                    prediction["preprocessing_version"] == "vi-nfc-lower-underthesea-v1"
                )
        finally:
            app.dependency_overrides.clear()
            app.dependency_overrides.update(previous_overrides)
    finally:
        if previous_active_id and model_id:
            with SessionLocal() as session:
                previous = session.get(ModelVersion, previous_active_id)
                current = session.get(ModelVersion, model_id)
                admin = session.get(User, admin_id)
                if (
                    previous is not None
                    and previous.model_status == "RETIRED"
                    and current is not None
                    and current.model_status == "ACTIVE"
                    and admin is not None
                ):
                    model_api.rollback_model(
                        model_id=previous_active_id,
                        request=SimpleNamespace(state=SimpleNamespace(request_id=None)),
                        session=session,
                        staff=admin,
                    )
        # Predictions are append-only by database contract. This E2E suite must
        # run in a disposable Compose project whose database/artifact volumes
        # are discarded by the test workflow.
