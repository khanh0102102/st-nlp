# ADR-0007 — Model Registry access policy

- **Status:** Proposed — requires project owner approval before shared/production allow-list assignment
- **Date:** 2026-12-04
- **Context:** Model registration, approval, activation and rollback alter which artifact may serve predictions. `dataset.manage` and `training.manage` are independent, deny-by-default policies. The 12-table database baseline has no roles/permissions table.

## Decision proposed

Use a dedicated centralized Backend permission `model.manage`. A principal must have an ACTIVE account, role RECEIVER or ADMIN, and its UUID must appear in API configuration `MODEL_MANAGER_USER_IDS_CSV`. The allow-list defaults empty and denies all. Model permission is not inferred from role or either dataset/training permission. All Model Registry read and mutation endpoints enforce the permission; frontend route guards only improve navigation.

No database table, migration, broker, or service is introduced. The allow-list contains UUIDs only. It is passed to the API container through environment configuration and has no secret value in `.env.example`.

## Lifecycle safeguards

- Backend is authoritative for EVALUATED approval metadata, checksum/path validation, state transitions, and single-ACTIVE locking/invariant.
- Production numeric acceptance thresholds and owner assignment workflow are unresolved. The UI reports that thresholds are not configured and does not auto-approve/activate.
- Activation and rollback accept an optional observed active model ID for optimistic conflict detection; old callers may omit it.
- Existing audit sink records lifecycle events. Local JSONL durability/tamper evidence remains unsuitable as a production audit solution.

## Consequences and approval

The feature is locally fail-closed with an empty default allow-list. An owner must review this policy and approve named UUID assignment before shared or production use. Approval of this ADR does not establish quality thresholds, production audit retention, or model deployment policy.
