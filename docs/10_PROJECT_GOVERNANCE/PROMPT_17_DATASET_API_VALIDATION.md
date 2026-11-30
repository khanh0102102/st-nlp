# PROMPT 17 — DATASET API & VALIDATION

| Thuộc tính | Giá trị |
|---|---|
| Trạng thái | Implemented — Docker CI PASS; PR open |
| Branch | \`feature/prompt-17-dataset-api-validation\` |
| Base | \`a6734c8becf901107516cbdf69c02d9fed90c73a\` |
| Cập nhật | 2026-11-30 |

## 1. Audit

- Existing API module: \`backend/app/api/datasets.py\`.
- Existing entities: \`datasets\` (one row per version) and \`dataset_samples\`; exact 12-table baseline preserved.
- Existing routes already implement Dataset CRUD, Sample CRUD, category/source consistency, validation, and READY → FROZEN parent + DRAFT child version creation.
- All dataset APIs use Backend permission `dataset.manage`; only explicitly allow-listed ACTIVE RECEIVER/ADMIN accounts can access them. ADMIN alone is insufficient.
- Existing \`Dataset\` version unique constraint and status check; Sample status/category/split check constraints, source-review composite FK, and query indexes remain unchanged.
- Migration `0001_initial_schema.py` already installs PostgreSQL triggers `trg_datasets_frozen_immutable` and `trg_dataset_samples_frozen_immutable`; they reject UPDATE/DELETE of FROZEN Dataset rows and INSERT/UPDATE/DELETE of their samples. These existing guards remain unchanged. Backend operations also serialize on the parent Dataset row lock. No DB schema changes are made in this prompt.

## 2. Changes

### Statistics correctness

\`SessionLocal\` has \`autoflush=False\`. The previous statistics helper queried before pending insert/update/delete was flushed, which could persist stale sample_count/class_distribution. It now flushes first and performs deterministic aggregate queries in the same transaction.

### Validation semantics

- Exactly the canonical 11 active category codes and order, plus matching canonical label_schema_version.
- At least one sample and one labeled sample.
- Whitespace-only sample text is an explicit validation issue.
- All TRAIN, VALIDATION and TEST splits contain labeled samples.
- TRAIN covers every active category.
- Labels must reference an active category.
- Duplicate normalized fingerprints are checked across all samples, including unlabelled rows; fingerprints are recomputed through the shared preprocessing normalization.
- Sample/category/split iteration and issues are deterministically ordered.
- Result contains \`dataset_id\`, \`version_label\`, \`label_schema_version\` and a SHA-256 \`snapshot_fingerprint\` from canonical sorted data. Same version/state returns the same fingerprint; sibling versions have distinct identity.

### State and concurrency

- Sample insert/update/delete obtains `SELECT FOR UPDATE` on the parent Dataset before acquiring the sample row lock, using a consistent parent-first lock order.
- Any sample mutation recalculates statistics and returns READY to DRAFT. split_config changes also invalidate READY.
- Validation runs while holding the Dataset row lock and records READY only for that snapshot.
- Version creation locks the parent, requires READY, revalidates the same version, then freezes the parent and copies all samples into child DRAFT in one transaction.
- Concurrent identical inserts serialize; the first may commit, the second sees the committed normalized fingerprint and returns 409.
- Sample insert vs freeze is serialized: either insert wins and READY is invalidated (freeze 409), or freeze wins and insert 409.
- All dataset write commit failures use rollback-safe commit helper.

## 3. API/authorization contract retained

All current Dataset and Sample routes require an ACTIVE staff principal with explicit `dataset.manage` permission from `DATASET_MANAGER_USER_IDS_CSV`; an unlisted ADMIN is denied. Anonymous receives 401; other unauthorized accounts receive 403. Existing route paths are unchanged:
- \`GET/POST /api/v1/admin/datasets\`
- \`GET/PATCH /api/v1/admin/datasets/{dataset_id}\`
- \`GET/POST /api/v1/admin/datasets/{dataset_id}/samples\`
- \`PATCH/DELETE /api/v1/admin/datasets/samples/{sample_id}\`
- \`POST /api/v1/admin/datasets/{dataset_id}/validate\`
- \`POST /api/v1/admin/datasets/{dataset_id}/versions\`

## 4. Database/schema impact

None. No migration, new table, column, index, trigger, dependency, role, category or status was added. Existing frozen Dataset/Sample triggers from migration 0001 remain active, as does the non-unique fingerprint index. Normalized duplicates are guarded by a consistent parent-row lock across API writes. Future direct SQL/ETL writers must honor the same locking protocol and remain subject to the frozen triggers.

## 5. Tests

PostgreSQL integration tests added in \`backend/tests/test_dataset_api.py\`:
- Valid deterministic validation and version isolation.
- Empty/whitespace dataset, missing split, missing active category and missing TRAIN class.
- Duplicate normalized text within/across splits.
- Statistics after sample create/update/delete and READY invalidation.
- READY invalidation after split_config change.
- Freeze/version copy and all frozen sample mutation paths rejected.
- ADMIN-only read/write/validate/freeze; anonymous unauthorized.
- Commit failure rollback.
- Concurrent duplicate sample insertion (one success, one 409).
- Concurrent sample insertion vs freeze.
- Concurrent validation vs sample insertion.

CI commands/results: run #413 passed on the previous feature head; this follow-up adds explicit permission and canonical-code/lock-order tests, so CI on the updated PR head is required. Synthetic PostgreSQL fixtures test API mechanics, not model quality or real-data licensing.

## 6. Remaining limitations

- Direct SQL/ETL updates are outside this API lock boundary. Do not add another writer unless it implements the same lock protocol or an approved DB guard.
- Source license/consent, privacy/PII review, guideline adjudication and split policy for real datasets remain open under TBD-010.
- A frozen dataset is immutable through supported API routes and existing PostgreSQL triggers from migration 0001; this prompt adds no new trigger or constraint.
