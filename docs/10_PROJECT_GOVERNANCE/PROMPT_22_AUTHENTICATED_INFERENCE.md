# Prompt 22 — Authenticated Inference Service

Status: **IMPLEMENTED — local Docker verification passed; GitHub Actions pending**  
Updated: 2026-12-04

## Scope

- Keep the internal `POST /internal/v1/predict` request (`report_id`), Bearer authentication and `{data: ...}` response envelope used by report submission.
- Run inference in an isolated `ml-inference` image based on the ML training dependency stage. The API runtime stays lightweight. Compose does not publish the inference port and mounts the artifact volume read-only.
- Resolve only the ACTIVE `model_versions` row. Verify artifact path containment, SHA-256, model family/algorithm, preprocessing version, label schema and the canonical 11-category mapping before loading. Reject unavailable or incompatible artifacts without a fallback prediction.
- Preserve training preprocessing and report persistence semantics. The report is committed before inference; a service/model error creates the existing `INFERENCE_FAILED` prediction with null category and score.
- Preserve score semantics through the existing `confidence_type`: NB and neural families return `MODEL_PROBABILITY_UNCALIBRATED`; SVM returns `RAW_DECISION_SCORE`.

## Changed components

- `backend/app/ml/inference_service.py`: internal auth, request validation/size guard and liveness/readiness.
- `backend/app/ml/inference_runtime.py`: registry resolution, verified atomic runtime load/swap, preprocessing and inference result validation.
- `backend/app/services/model_artifacts.py`: shared contained-path and checksum helpers for model registration and inference.
- `backend/Dockerfile`, `docker-compose.yml`, `.env.example`: isolated inference runtime, internal network, health/resource controls and local token configuration.
- Report error mapping retains existing API behavior and maps known inference error codes into the existing persisted failure field.

No migration, business table, public endpoint, or report request/response field was added. The inference response uses the existing `confidence_type` field to communicate score semantics.

## Verification

- Unit/PostgreSQL tests cover internal authentication, malformed/oversized input, active-model state, artifact checksum/path, metadata and label mapping, preprocessing parity, NB/SVM score semantics and timeout failure.
- Compose E2E creates a synthetic frozen dataset, trains and registers an NB model, exercises approval/activation, then submits a report through the API to the inference container.
- E2E synthetic data verifies integration mechanics only and is not model quality evidence.
- Verification on 2026-12-04: `docker compose --profile test build` passed; full API/PostgreSQL suite passed (256 passed, 2 skipped); focused inference runtime tests passed (11 passed); isolated API-to-inference E2E passed (1 passed); training queue PostgreSQL tests passed (15 passed); neural CPU tests passed (8 passed); frontend typecheck/lint/unit tests passed (24 files / 164 tests); trainer CLI help smoke passed; targeted Ruff E/F/I checks and `git diff --check` passed. Compose config and API/inference readiness were healthy.
- E2E uses synthetic CI fixtures and a disposable Compose project because prediction rows are append-only. GitHub Actions has not run from this branch. No migration is expected.
