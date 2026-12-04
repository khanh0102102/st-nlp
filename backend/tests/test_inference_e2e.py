from __future__ import annotations

import os
import time
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

import app.api.models as model_api
import app.api.reports as reports_api
import app.core.permissions as permissions_api
from app.api.dependencies import get_db
from app.core.sessions import (
    CSRF_COOKIE_NAME,
    SESSION_COOKIE_NAME,
    create_csrf_token,
    create_session_token,
)
from app.db.models import (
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
    """Synthetic data validates integration mechanics, never model quality."""
    monkeypatch.setattr(model_api, "_audit", lambda *_args, **_kwargs: True)
    monkeypatch.setattr(reports_api, "_audit", lambda *_args, **_kwargs: True)

    citizen_user = None
    admin_id = None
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
        session.commit()
        admin_id = admin.id

    previous_overrides = app.dependency_overrides.copy()

    def db_override():
        with SessionLocal() as session:
            yield session

    # Manager allow-lists are deployment configuration. Give only this synthetic
    # test administrator the three explicit local permissions for this process.
    monkeypatch.setattr(
        permissions_api,
        "get_settings",
        lambda: SimpleNamespace(
            dataset_manager_user_ids=frozenset({admin_id}),
            training_manager_user_ids=frozenset({admin_id}),
            model_manager_user_ids=frozenset({admin_id}),
        ),
    )
    app.dependency_overrides[get_db] = db_override

    try:
        with TestClient(app, base_url="https://testserver") as client:
            login_as(client, session_user(admin_id))
            created_dataset = client.post(
                "/api/v1/admin/datasets",
                json={
                    "dataset_name": f"synthetic-inference-e2e-{uuid4().hex[:10]}",
                    "version_label": "v1",
                    "label_schema_version": LABEL_SCHEMA_VERSION,
                    "split_config_json": {
                        "TRAIN": 0.5,
                        "VALIDATION": 0.25,
                        "TEST": 0.25,
                    },
                    "provenance_summary": {
                        "purpose": (
                            "synthetic/test-only; mechanics only; "
                            "not quality evidence"
                        )
                    },
                },
            )
            assert created_dataset.status_code == 201, created_dataset.text
            draft_id = created_dataset.json()["data"]["id"]
            for category in CATEGORIES:
                category_code = category[0]
                for split in ("TRAIN", "VALIDATION", "TEST"):
                    sample_text = (
                        f"Synthetic/test-only {split} sample for {category_code}; "
                        "not a real report."
                    )
                    sample = client.post(
                        f"/api/v1/admin/datasets/{draft_id}/samples",
                        json={
                            "text_content": sample_text,
                            "category_code": category_code,
                            "labeling_status": "LABELED",
                            "split": split,
                            "source_type": "synthetic/test-only",
                            "label_guideline_version": "synthetic-ci-v1",
                        },
                    )
                    assert sample.status_code == 201, sample.text

            validation = client.post(f"/api/v1/admin/datasets/{draft_id}/validate")
            assert validation.status_code == 200, validation.text
            assert validation.json()["data"]["valid"] is True
            frozen = client.post(
                f"/api/v1/admin/datasets/{draft_id}/versions",
                json={"version_label": "v2"},
            )
            assert frozen.status_code == 201, frozen.text
            assert frozen.json()["data"]["frozen_parent"]["dataset_status"] == "FROZEN"
            dataset_id = frozen.json()["data"]["frozen_parent"]["id"]

            enqueue = client.post(
                "/api/v1/admin/training-runs",
                headers={"Idempotency-Key": f"inference-e2e-{uuid4().hex}"},
                json={
                    "dataset_id": str(dataset_id),
                    "model_family": "NB",
                    "random_seed": 22,
                },
            )
            assert enqueue.status_code == 202, enqueue.text
            run_id = enqueue.json()["data"]["id"]
            deadline = time.monotonic() + 240
            run_status = "QUEUED"
            while time.monotonic() < deadline:
                status_response = client.get(f"/api/v1/admin/training-runs/{run_id}")
                assert status_response.status_code == 200, status_response.text
                run_status = status_response.json()["data"]["run_status"]
                if run_status in {"SUCCEEDED", "FAILED", "CANCELLED"}:
                    break
                time.sleep(0.5)
            assert run_status == "SUCCEEDED", (
                f"Training worker did not succeed before deadline; status={run_status}"
            )

            with SessionLocal() as session:
                evaluated = session.scalar(
                    select(ModelVersion).where(ModelVersion.training_run_id == run_id)
                )
                assert evaluated is not None
                assert evaluated.model_status == "EVALUATED"
                model_id = evaluated.id

            login_as(client, session_user(admin_id))
            def approve_candidate():
                return client.post(f"/api/v1/admin/models/{model_id}/approve")

            with ThreadPoolExecutor(max_workers=2) as executor:
                approval_responses = list(executor.map(lambda _index: approve_candidate(), range(2)))
            assert sorted(response.status_code for response in approval_responses) == [200, 409]
            activated = client.post(
                f"/api/v1/admin/models/{model_id}/activate",
                json={
                    "expected_active_model_id": (
                        str(previous_active_id) if previous_active_id else None
                    )
                },
            )
            assert activated.status_code == 200, activated.text
            assert activated.json()["data"]["status"] == "ACTIVE"

            login_as(client, session_user(citizen_user.id))
            response = client.post(
                "/api/v1/citizen/reports",
                json={
                    "raw_content": "Synthetic/test-only CI report text; not real data."
                },
            )
            assert response.status_code == 201, response.text
            report_id = response.json()["data"]["id"]
            prediction = response.json()["meta"]["prediction"]
            assert prediction["inference_status"] == "SUCCEEDED"
            assert prediction["predicted_category"]["category_code"] in {
                item[0] for item in CATEGORIES
            }
            assert prediction["confidence_type"] == "MODEL_PROBABILITY_UNCALIBRATED"
            assert prediction["confidence_value"] is not None
            assert prediction["model_version_id"] == str(model_id)
            assert prediction["preprocessing_version"] == "vi-nfc-lower-underthesea-v1"

            login_as(client, session_user(admin_id))
            detail = client.get(f"/api/v1/admin/reports/{report_id}")
            assert detail.status_code == 200, detail.text
            assert detail.json()["data"]["raw_content"].startswith(
                "Synthetic/test-only"
            )
            review = client.post(
                f"/api/v1/admin/reports/{report_id}/reviews",
                json={
                    "category_code": CATEGORIES[0][0],
                    "expected_latest_review_id": None,
                    "expected_final_category_id": None,
                    "note": "synthetic/test-only lifecycle fixture",
                },
            )
            assert review.status_code == 201, review.text
            review_id = review.json()["data"]["id"]
            review_history = client.get(f"/api/v1/admin/reports/{report_id}/reviews")
            assert review_history.status_code == 200
            assert review_history.json()["data"][0]["id"] == review_id

            # Continue the citizen-reviewed sample through a new immutable
            # Dataset version, real queue worker, model promotion and inference.
            reviewed_dataset = client.post(
                "/api/v1/admin/datasets",
                json={
                    "dataset_name": f"synthetic-reviewed-e2e-{uuid4().hex[:10]}",
                    "version_label": "v1",
                    "label_schema_version": LABEL_SCHEMA_VERSION,
                    "split_config_json": {
                        "TRAIN": 0.5,
                        "VALIDATION": 0.25,
                        "TEST": 0.25,
                    },
                    "provenance_summary": {
                        "purpose": "synthetic/test-only; reviewed sample mechanics only"
                    },
                },
            )
            assert reviewed_dataset.status_code == 201, reviewed_dataset.text
            reviewed_draft_id = reviewed_dataset.json()["data"]["id"]
            for category in CATEGORIES:
                category_code = category[0]
                for split in ("TRAIN", "VALIDATION", "TEST"):
                    source_sample = (
                        category_code == CATEGORIES[0][0] and split == "TEST"
                    )
                    sample_text = (
                        "Synthetic/test-only CI report text; not real data."
                        if source_sample
                        else (
                            f"Synthetic/test-only {split} reviewed-cycle sample "
                            f"for {category_code}; not a real report."
                        )
                    )
                    sample_payload = {
                        "text_content": sample_text,
                        "category_code": category_code,
                        "labeling_status": "LABELED",
                        "split": split,
                        "source_type": "synthetic/test-only",
                        "label_guideline_version": "synthetic-ci-v1",
                    }
                    if source_sample:
                        sample_payload.update(
                            source_report_id=report_id,
                            source_review_id=review_id,
                        )
                    sample = client.post(
                        f"/api/v1/admin/datasets/{reviewed_draft_id}/samples",
                        json=sample_payload,
                    )
                    assert sample.status_code == 201, sample.text

            second_validation = client.post(
                f"/api/v1/admin/datasets/{reviewed_draft_id}/validate"
            )
            assert second_validation.status_code == 200, second_validation.text
            assert second_validation.json()["data"]["valid"] is True
            second_frozen = client.post(
                f"/api/v1/admin/datasets/{reviewed_draft_id}/versions",
                json={"version_label": "v2"},
            )
            assert second_frozen.status_code == 201, second_frozen.text
            second_dataset_id = second_frozen.json()["data"]["frozen_parent"]["id"]

            second_enqueue = client.post(
                "/api/v1/admin/training-runs",
                headers={"Idempotency-Key": f"reviewed-inference-e2e-{uuid4().hex}"},
                json={
                    "dataset_id": second_dataset_id,
                    "model_family": "NB",
                    "random_seed": 23,
                },
            )
            assert second_enqueue.status_code == 202, second_enqueue.text
            second_run_id = second_enqueue.json()["data"]["id"]
            second_deadline = time.monotonic() + 240
            second_status = "QUEUED"
            while time.monotonic() < second_deadline:
                status_response = client.get(
                    f"/api/v1/admin/training-runs/{second_run_id}"
                )
                assert status_response.status_code == 200, status_response.text
                second_status = status_response.json()["data"]["run_status"]
                if second_status in {"SUCCEEDED", "FAILED", "CANCELLED"}:
                    break
                time.sleep(0.5)
            assert second_status == "SUCCEEDED", (
                "Reviewed Dataset training did not succeed before deadline; "
                f"status={second_status}"
            )
            with SessionLocal() as session:
                second_model = session.scalar(
                    select(ModelVersion).where(
                        ModelVersion.training_run_id == second_run_id
                    )
                )
                assert second_model is not None
                assert second_model.model_status == "EVALUATED"
                second_model_id = second_model.id
            second_approval = client.post(
                f"/api/v1/admin/models/{second_model_id}/approve"
            )
            assert second_approval.status_code == 200, second_approval.text
            second_activation = client.post(
                f"/api/v1/admin/models/{second_model_id}/activate",
                json={"expected_active_model_id": str(model_id)},
            )
            assert second_activation.status_code == 200, second_activation.text

            def rollback_first_model():
                return client.post(
                    f"/api/v1/admin/models/{model_id}/rollback",
                    json={"expected_active_model_id": str(second_model_id)},
                )

            with ThreadPoolExecutor(max_workers=2) as executor:
                rollback_responses = list(
                    executor.map(lambda _index: rollback_first_model(), range(2))
                )
            assert sorted(response.status_code for response in rollback_responses) == [200, 409]
            restore_candidate = client.post(
                f"/api/v1/admin/models/{second_model_id}/rollback",
                json={"expected_active_model_id": str(model_id)},
            )
            assert restore_candidate.status_code == 200, restore_candidate.text

            login_as(client, session_user(citizen_user.id))
            next_report = client.post(
                "/api/v1/citizen/reports",
                json={
                    "raw_content": (
                        "Synthetic/test-only follow-up report after model activation."
                    )
                },
            )
            assert next_report.status_code == 201, next_report.text
            next_prediction = next_report.json()["meta"]["prediction"]
            assert next_prediction["inference_status"] == "SUCCEEDED"
            assert next_prediction["model_version_id"] == str(second_model_id)

            # Small bounded concurrency smoke for report enqueue/persistence
            # and inference. This is mechanics coverage, not a load target.
            def submit_concurrent_report(index: int):
                return client.post(
                    "/api/v1/citizen/reports",
                    json={
                        "raw_content": (
                            "Synthetic/test-only concurrent report "
                            f"{index}; not real data."
                        )
                    },
                )

            with ThreadPoolExecutor(max_workers=4) as executor:
                concurrent_responses = list(
                    executor.map(submit_concurrent_report, range(4))
                )
            assert all(response.status_code == 201 for response in concurrent_responses)
            assert all(
                response.json()["meta"]["prediction"]["inference_status"] == "SUCCEEDED"
                for response in concurrent_responses
            )
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(previous_overrides)
        # Prediction history is append-only. The Compose test project must be
        # disposable and removed with --volumes, even when this test fails.


def session_user(user_id):
    with SessionLocal() as session:
        user = session.get(User, user_id)
        assert user is not None
        session.expunge(user)
        return user


def login_as(client: TestClient, user: User) -> None:
    """Issue a synthetic test session and matching CSRF cookie for the actor."""
    client.cookies.set(
        SESSION_COOKIE_NAME,
        create_session_token(user.id, user.session_version),
    )
    csrf_token = create_csrf_token(user.id, user.session_version)
    client.cookies.set(CSRF_COOKIE_NAME, csrf_token)
    client.headers.update(
        {"Origin": "http://localhost:8080", "X-CSRF-Token": csrf_token}
    )
