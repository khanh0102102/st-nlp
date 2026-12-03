# PROMPT 19 — DATASET MANAGEMENT UI

**Repository:** khanh0102102/st-nlp  
**Branch:** feature/prompt-19-dataset-management-ui  
**Base commit:** c335bac11611338c194e796631863734505047e0 (Prompt 18 merge)  
**Status:** IMPLEMENTED + TESTED on feature branch `feature/prompt-19-dataset-management-ui`; PR [#24](https://github.com/khanh0102102/st-nlp/pull/24) targets `main`. Current code/test head: `85586f41e6dca25c0825bacf8a24066d7cb962e9`. Docker CI push run [#635 — SUCCESS](https://github.com/khanh0102102/st-nlp/actions/runs/47122389334) and pull_request run [#636 — SUCCESS](https://github.com/khanh0102102/st-nlp/actions/runs/47122401851). At this document revision the PR is open and `main` is unchanged.

## 1. Audit and reuse

- Reused Admin Portal layout, authentication route guards, AuthContext, CSRF-aware apiClient, DataTable, Pagination, FilterControls, SearchInput, Notification, ConfirmationDialog, LoadingState, ErrorState and EmptyState.
- No new database table, column, migration, Dataset API family, training API or Training UI.
- PR #21 remains open and is not modified.
- Dataset APIs are protected by Backend require_permissions(DATASET_MANAGE). Frontend role guards are not treated as a security boundary. No UUID allow-list is shipped to the browser.

## 2. Current API contract and honest limits

- Dataset list supports status/page/page_size; it does not support Dataset-name search or a creator display name. UI shows the created_by UUID returned by the API.
- Sample list previously supported split/labeling_status/pagination. Prompt 19 adds category_code and bounded q text search to this existing collection endpoint. Category must be active; unknown category returns 422. Search and filters execute server-side before pagination.
- Sample payload provides text_fingerprint; validation response provides dataset_fingerprint. UI labels these separately.
- Freeze and version are combined in the existing POST versions endpoint: parent must be READY; Backend revalidates, freezes it and creates a child DRAFT with sample copies atomically.
- No Dataset delete endpoint exists, therefore the UI does not offer Dataset deletion. No independent archive action exists.
- Sample PATCH does not support updating source_report_id/source_review_id; existing source provenance is read-only in the edit form.
- CSV import remains explicit preview then confirm. Unsafe multipart requests include the session-bound CSRF token; successful receipt offers a link to reload Dataset detail/samples/statistics.

## 3. Implemented UI areas

### Dataset register
- Server pagination and status filter, Dataset create, metadata table and honest absence-of-search note.
- Name/version/parent version/status/sample count/class distribution (when returned)/created time/creator UUID/validation/freeze fields.
- Hides Create/Import actions until a successful Dataset list response confirms Backend access; 403 clears list data and hides these actions.

### Dataset detail
- Metadata, parent/created/frozen fields, label schema, split config and provenance summary.
- Server-paginated sample table with category/split/labeling-status/text filters. Text search is bounded to 100 characters in UI/API and executed server-side.
- Rows show text, category, split, labeling status, source type, sample ID, created/updated times, source report/review IDs when returned and sample fingerprint.
- Add/edit sample form and confirmed delete. Active category catalog is loaded from Backend.
- Source report/review pair validation in create form; provenance is read-only on edit.
- Mutation refresh of Dataset statistics and sample list; 409 refreshes instead of replay.

### Validation and version
- Backend validation issues, sample counts, split counts, class distribution and snapshot fingerprint are rendered directly.
- Distinguishes per-sample fingerprint from Dataset snapshot fingerprint.
- Freeze confirmation is available only for READY status; response provides frozen parent and new child version.
- FROZEN/ARCHIVED views remain read-only.

### CSV import
- Existing page retained at /admin/datasets/import.
- File selection is not upload; preview and confirm are explicit actions.
- CSRF token is supplied to preview and confirm. Receipt shows import ID, filename, actor/time, Dataset/version, file hash, total rows, imported sample count, validation result and commit result. Receipt links to Dataset detail so updated samples/statistics are fetched again.

## 4. Authorization and errors

- RECEIVER/ADMIN route guard is navigation only; every protected Dataset API remains subject to Backend dataset.manage.
- 401 session expiration propagates through shared apiClient/AuthContext. A Backend 403 on Dataset list/detail/sample/CSV operations clears/hides Dataset data, previews, receipts and mutation controls; the page exposes only access-denied state and explicit retry. 404/409 are surfaced; 409 clears stale validation, reloads current data and is never retried automatically.
- No ADMIN/RECEIVER UUID, hard-coded manager allow-list or capability inference is present in UI.

## 5. Tests / CI

Test inventory is recorded in docs/07_TESTING/TEST_CASES.md under Prompt 19. On exact code/test head `85586f41e6dca25c0825bacf8a24066d7cb962e9`, Docker CI #636 (pull_request) and #635 (push) both completed SUCCESS: Frontend type-check/lint, 24 test files / 164 tests passed; Backend/PostgreSQL migration/seed, 234 passed, 1 skipped, 10 warnings; Neural CPU 8 passed. Docker Compose validation, application/test image builds, ML trainer CLI smoke, stack startup, frontend/API health/liveness/readiness and cleanup all PASS. PostgreSQL Prompt19 filter coverage includes combined category/text/split filters, pagination total, literal `%`, `_`, backslash, invalid category and q length limit. CI uses synthetic fixtures and does not prove production deployment, real-data approval, licensing/consent/PII clearance or model quality.
