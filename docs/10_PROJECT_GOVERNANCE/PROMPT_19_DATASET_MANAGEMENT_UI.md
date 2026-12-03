# PROMPT 19 — DATASET MANAGEMENT UI

**Repository:** khanh0102102/st-nlp  
**Branch:** feature/prompt-19-dataset-management-ui  
**Base commit:** c335bac11611338c194e796631863734505047e0 (Prompt 18 merge)  
**Status:** Implementation in progress; Docker CI evidence and PR link pending.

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
- Name/version/status/sample count/created time/creator UUID/validation/freeze fields.

### Dataset detail
- Metadata, parent/created/frozen fields, label schema, split config and provenance summary.
- Server-paginated sample table with category/split/labeling-status/text filters.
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
- CSRF token is supplied to preview and confirm. Receipt links to Dataset detail so updated samples/statistics are fetched again.

## 4. Authorization and errors

- RECEIVER/ADMIN route guard is navigation only; every protected Dataset API remains subject to Backend dataset.manage.
- 401 session expiration propagates through shared apiClient/AuthContext. 403 shows permission denial. 404/409 are surfaced; 409 reloads current data and is never retried automatically.
- No ADMIN/RECEIVER UUID, hard-coded manager allow-list or capability inference is present in UI.

## 5. Tests / CI

Coverage planned: list pagination/status/error/empty/create; detail metadata/sample pagination/search/filter; sample create/edit/delete confirmation; validation result/fingerprints; freeze/version; frozen read-only; 401/403/409; CSV preview/import CSRF and explicit confirmation; PostgreSQL server-side category/search filter. Record actual test counts and workflow URLs here after Docker CI. No claim of production deployment or real dataset approval is made.
