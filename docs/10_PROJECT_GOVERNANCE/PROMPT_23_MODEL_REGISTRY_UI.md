# PROMPT23 — Functional Model Registry UI

- **Status:** Implemented and locally verified on `feature/prompt23-model-registry-ui` (2026-12-04).
- **Updated:** 2026-12-04

## Scope

Replaces the `/admin/models/*` placeholder with a responsive registry list, server filters/pagination, detail/provenance/metrics/audit history, registration form and guarded approve/activate/rollback confirmations. Uses the existing Model Registry routes. API additions are detail/history metadata and optimistic active-version expectation; no schema or migration change.

## Authorization and lifecycle

All registry endpoints require dedicated `model.manage`; only ACTIVE RECEIVER/ADMIN principals explicitly present in `MODEL_MANAGER_USER_IDS_CSV` qualify. Empty is deny-all. This is independent of dataset/training permissions. See proposed ADR-0007; owner approval is required before assigning this allow-list outside the local environment. Frontend role guard does not grant access.

Approve is backend-gated on EVALUATED state, successful linked Training Run, frozen Dataset snapshot and matching taxonomy, complete persisted overall/per-category evaluation rows for the canonical 11 categories, and valid artifact checksum/path. Numeric acceptance thresholds remain TBD and are not invented. Activation accepts only APPROVED; rollback accepts only previously approved RETIRED model; the existing PostgreSQL unique invariant/advisory lock remains authoritative. UI sends expected active ID/null and displays 409 conflicts.

Detail shows backend-returned artifact checksum (not raw URI/path), preprocessing/taxonomy, provenance, metrics, score type/calibration status and sanitized lifecycle audit events. It does not display worker logs, stack traces or inferred progress. SVM is labeled raw decision score; other registered families are marked uncalibrated model probability.

## Verification

Verification: `docker compose --profile test build frontend-test`; `docker compose --profile test run --rm frontend-test` (typecheck, lint, 187 tests passed); isolated PostgreSQL run `docker compose -p prompt23verify --profile test run --rm api-test` (257 passed, 2 skipped). The isolated Compose project is used because an existing local database volume contained unrelated residue from earlier test runs; its temporary resources were removed after verification. No real training quality result is asserted by synthetic fixtures. Production audit sink and numeric model promotion thresholds remain open.
