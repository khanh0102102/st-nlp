# PROMPT 13 — ADMIN REPORT MANAGEMENT

**Date:** 2026-11-29  
**Branch:** \`feature/admin-report-management\`  
**Base:** main after Prompt 12 merge \`bf84b26cb125aff133511aeff5d241e192620bc6\`.

## 1. API contract audit and extensions

Existing APIs reused:
- \`GET /api/v1/admin/reports/{report_id}\` — detail, attachment metadata and prediction history.
- \`GET /api/v1/admin/reports/{report_id}/predictions\` — prediction history.
- \`GET /api/v1/admin/reports/{report_id}/reviews\` — persisted human review rows.
- \`POST /api/v1/admin/reports/{report_id}/reviews\` — review submission.
- \`PATCH /api/v1/admin/reports/{report_id}/status\` — workflow transition.
- \`GET /api/v1/admin/reports/{report_id}/attachments/{attachment_id}\` — private staff binary download.

Extensions:
- List route \`GET /api/v1/admin/reports\` supports ID/content search, category, status, UTC created-date range, latest prediction status, page/page_size/total. Filtering remains SQL server-side.
- New staff timeline \`GET /api/v1/admin/reports/{report_id}/history\` returns only allowlisted submission/status/review summaries.
- Detail attachment metadata adds creation timestamp; does not expose storage key/path/URL.

## 2. Actual authorization and privacy

- Staff report/list/detail/review/history/status requires RECEIVER or ADMIN.
- Private attachment API additionally verifies centralized \`report.attachment.download\` permission and exact report_id/attachment_id pairing. Attachment must be READY and pass size/SHA-256 validation.
- Current API exposes sender \`user_id\` only. Email, phone and display name are not included in this Admin contract; UI does not infer them or query unrelated profile APIs.
- Timeline exposes only action, timestamp, public workflow/inference/review/category summaries. No note, actor ID, model/prediction/preprocessing ID, error code, storage key/path or raw audit payload.
- Original \`reports.raw_content\` is read-only. No PATCH/PUT route is added; DB immutability triggers remain intact.

## 3. Frontend implementation

- Report register: real data, abbreviated sender UUID, summary, final category, timestamps, address/WGS84, workflow status, latest persisted AI status and persisted review status.
- Server filters: report UUID/content, category, workflow, created date (UTC), latest prediction status. Pagination page sizes 10/20/50 retains applied filters and uses Backend total metadata.
- Detail screen: immutable original content, sender ID, timestamps/location, attachment list, complete prediction history, separate human review history, sanitized audit timeline.
- Review and status actions submit using existing authenticated apiClient + CSRF. Client offers only currently legal workflow transitions as UX guidance; Backend still validates roles and state transitions.
- Attachment preview is authenticated Blob API only; no browser/local filesystem path or public storage URL. Only READY metadata triggers a binary download; MIME check, lightbox and cleanup are implemented.

## 4. Verification scope

Backend tests exercise list filters/pagination, unknown values/date order, detail, sanitized timeline, role denial and raw content. Attachment integration test covers cross-report attachment IDOR for staff (404, no file change and no audit). Frontend tests cover query construction, pagination/filter retention, empty/error/retry, detail, review/status actions, private image preview and Receiver/Admin transition differences.

## 5. Schema and scope

No database schema/migration/table, role, permission, dependency or storage policy change. Citizen report routes and Citizen Portal UI are not modified. The current list endpoint intentionally does not expose sender email/phone because the existing API contract does not supply them.

**CI status at this documentation revision:** pending final push/PR Docker workflows.
