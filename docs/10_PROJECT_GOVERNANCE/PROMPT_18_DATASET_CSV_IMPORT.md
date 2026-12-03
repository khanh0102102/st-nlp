# PROMPT 18 — DATASET CSV IMPORT & PROVENANCE

| Attribute | Value |
|---|---|
| Repository | khanh0102102/st-nlp |
| Base branch | main |
| Base commit | 243d860eca50b6598c582ca21389241190b51c42 |
| Working branch | feature/prompt-18-dataset-csv-import |
| Scope | CSV preview/import and provenance metadata only |
| Status | IMPLEMENTED + TESTED on code/test head; PR #23 OPEN pending owner review |

## 1. Audit and decisions

Prompt 17 is complete and PR #22 is merged. Prompt 18 reuses the existing Dataset/DatasetSample model, Dataset API authorization, row lock protocol, label/source validation, Dataset statistics and the preprocessing fingerprint function.

DatasetSample already contains text_content, category_id, labeling_status, split, source_type, source_report_id, source_review_id, text_fingerprint and label_guideline_version. The CSV contract maps category_code to an active incident_categories row; it does not add category_code to the physical sample schema.

The existing preprocessing fingerprint is app.ml.preprocessing.text_fingerprint, which calls normalize_text (Unicode NFC, line ending normalization, control cleanup, whitespace collapse and lowercase) and SHA-256. CSV import invokes Prompt 17 _fingerprint; no parallel normalizer is introduced.

The Dataset model already has JSONB provenance_summary. There is no per-import table or import_id column on DatasetSample. Prompt 18 stores successful import receipts in datasets.provenance_summary.csv_imports (last 100 receipts) and sends preview/import audit events through the existing local JSONL audit sink. No schema migration or new business table is added.

## 2. CSV contract

Required header:
- text_content

Optional headers:
- category_code
- split
- labeling_status
- source_type
- source_report_id
- source_review_id
- label_guideline_version

Only the exact allow-listed names are accepted; there are at most 8 columns. Unknown, duplicate, empty or missing required headers are rejected. Encoding is strict UTF-8 or UTF-8 BOM; delimiter is comma; quoting follows Python's strict CSV reader. Null for optional fields is an empty cell, whitespace-only cell, or exact literal \N. Nonblank category/status/split/source values are not silently trimmed. text_content follows the existing DatasetSample API edge-trim semantics.

Label defaults reuse _resolve_label: an active category with omitted status defaults to LABELED; no category defaults to UNLABELED. LABELED requires an active category and TRAIN/VALIDATION/TEST split. Non-LABELED statuses cannot carry a category or split. Category inference, relabeling and split assignment are not performed.

If source_report_id and source_review_id are supplied, both must be valid UUIDs and refer to existing records with the review belonging to the report. The selected review category must equal the sample category, and text_content must exactly match immutable reports.raw_content.

## 3. Upload, preview and confirmation

Default limits:
- File size: 5 MiB.
- Data records: 10,000.
- text_content: 20,000 characters.
- Preview: 20 records.
- Preview token TTL: 30 minutes.

Environment variables:
DATASET_CSV_MAX_FILE_BYTES, DATASET_CSV_MAX_ROWS, DATASET_CSV_PREVIEW_ROWS, DATASET_CSV_MAX_FIELD_CHARS, DATASET_CSV_PREVIEW_TOKEN_TTL_SECONDS.

Two endpoints:
- POST /api/v1/admin/datasets/{dataset_id}/imports/csv/preview — multipart file.
- POST /api/v1/admin/datasets/{dataset_id}/imports/csv — multipart file plus preview_token.

Both are protected by require_permissions(DATASET_MANAGE). Multipart parsing is performed inside the endpoint after permission dependencies resolve; exactly one upload and only the permitted form fields are accepted. A Content-Length is required and checked before multipart parsing; the full multipart body is limited to max_file_bytes + 64 KiB. Requests without Content-Length (including unbounded chunked uploads) receive HTTP 411. The UploadFile read is additionally bounded to max_file_bytes + 1. The payload must be UTF-8 CSV with valid headers/rows; client MIME is not trusted. The CSV is parsed as text and no formula/macro is evaluated. The file is not written to public or permanent storage.

Preview is read-only for DatasetSample rows and returns file SHA-256, encoding, counts, bounded preview, row/column errors, idempotency key and a signed preview token. Confirm requires the same bytes. The HMAC token binds the actor, Dataset id/version, label schema version, file SHA-256, record count and issue time. Token expiry or changed actor/Dataset/file is rejected.

Confirm acquires the Dataset parent row lock before revalidation and preserves Prompt 17 lock order Dataset → DatasetSample. It checks frozen/archived state, duplicate normalized fingerprints and source references again, inserts every sample, updates statistics, invalidates READY to DRAFT and records the receipt in one transaction. Any rejected row or DB error rolls back the entire batch.

Idempotency key = SHA-256(Dataset UUID + file SHA-256 under a versioned namespace). A successful receipt is returned on a repeated preview/confirm rather than inserting duplicates. Concurrent requests serialize through the Dataset row lock.

## 4. Provenance and known limitations

Successful receipt contains import id, idempotency key, actor UUID, timestamp, Dataset/version, safe filename, encoding, raw file SHA-256, total/valid/rejected counts, inserted sample count, source_type counts, explicit validation_result=PASSED and commit outcome. Only the most recent 100 receipts are retained in the existing JSONB summary.

Schema limitations:
- DatasetSample has no import_id; a sample cannot be queried back to a unique import receipt.
- CSV source bytes are not retained, so SHA-256 verifies identity but cannot restore the original file.
- Rejected preview attempts are only written to the existing local JSONL audit sink; they have no durable Database history.
- Existing JSONL audit is development/local, not a production-grade durable/tamper-evident sink.
- Arbitrary direct SQL/ETL writers are not covered by application Dataset row locking; they must follow Prompt 17 Dataset → DatasetSample protocol.
- No malware scanning service exists in the baseline; no scanning claim is made.
- License, consent, PII/anonymization, source rights and adjudication are not verified by CSV syntax/provenance fields. TBD-010 remains a gate before real-data use/training; TBD-012 remains a production audit durability gate.

Per-row import linkage, durable rejected-import history, retained source files, database-enforced idempotency or very large-file worker orchestration require separate approval and schema/architecture review. No thirteenth business table or Prompt 19 implementation is included.

## 5. Tests added; execution status

Backend parser tests: UTF-8/BOM, exact byte SHA, empty/binary/encoding/control-character rejection, header validation, row/size limits, missing Content-Length rejection before multipart parsing, malformed columns, safe filename, opaque formula cell, null mapping and HMAC/idempotency token expiry.

PostgreSQL integration tests: preview with no writes; successful import and receipt; fingerprint reuse; duplicate inside file and against existing DatasetSample; invalid category/source pair; frozen-state revalidation; transaction rollback; retry by original token and preview receipt recovery; concurrent identical import; permission denial.

Frontend tests: file selection does not upload; explicit preview; validation errors shown by line/column; confirm is unavailable on invalid preview; successful receipt display.

PR #23: https://github.com/khanh0102102/st-nlp/pull/23. Docker CI pull_request run [#597 — SUCCESS](https://github.com/khanh0102102/st-nlp/actions/runs/47086717520) and push run [#596 — SUCCESS](https://github.com/khanh0102102/st-nlp/actions/runs/47086710331), both on exact code/test head `0fd610dbb59cc8814ad1b0cc001650eab4f49885`. Results: Frontend 22 test files / 147 tests passed; Backend/PostgreSQL 233 passed, 1 skipped, 10 warnings; Neural CPU 8 passed. Compose validation/build, PostgreSQL migrations/seed exact 11 categories, ML trainer CLI smoke, Docker stack startup, frontend/API health/liveness/readiness and cleanup all PASS. Final review run includes the HTTP 411 missing-Content-Length test and stable idempotent replay response fields. PR #23 remains OPEN pending merge.
