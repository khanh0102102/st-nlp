# PROMPT 12 — ADMIN PORTAL FOUNDATION

**Ngày audit/triển khai:** 2026-11-29  
**Branch:** feature/admin-portal-foundation  
**Base:** main sau khi merge Prompt 11 (d78ff13af18da7216ab1783df226fdd342501647)

## 1. Kết luận audit

Authentication authority là Backend session. GET /api/v1/auth/me trả role codes thực tế; session cookie có phiên bản và được kiểm tra với users row trên protected requests. Staff login dùng POST /api/v1/auth/staff/login, chỉ chấp nhận account ACTIVE có RECEIVER hoặc ADMIN, Argon2 password verify, rate limit và session rotation. Role/status change revoke session version.

Role codes thực tế từ users.role_codes và DB allow-list: CITIZEN, RECEIVER, ADMIN. Baseline không có roles/permissions table và không tạo role mới.

## 2. Permission matrix

| Resource/API | CITIZEN | RECEIVER | ADMIN |
|---|---:|---:|---:|
| /admin/dashboard/*, /admin/categories | 403 | Allow | Allow |
| /admin/reports/*, reviews, workflow, map | 403 | Allow | Allow |
| /admin/reports/{id}/attachments/* | 403 | report.attachment.download | report.attachment.download |
| /admin/datasets/* | 403 | 403 | Allow |
| /admin/models/* | 403 | 403 | Allow |
| /admin/training-runs/* | Not registered | Not registered | Not registered |
| /admin/users/* | Not registered | Not registered | Not registered |

Permission report.attachment.download is centrally mapped to RECEIVER and ADMIN. Dataset/model APIs explicitly require ADMIN. Do not infer separate training permission from ADMIN.

## 3. Frontend implementation

- Dedicated AdminLayout: sidebar, role-aware navigation, topbar, breadcrumb, account identity, logout, responsive mobile drawer.
- Route /admin/* requires authenticated RECEIVER or ADMIN. Routes /admin/datasets/* and /admin/models/* require an additional ADMIN guard. Citizen route tree/layout remains separate.
- Staff sign-in form calls existing Backend API; no role selector, public staff registration or self-privilege escalation.
- Dashboard reads existing summary/category APIs.
- Shared primitives: DataTable, Pagination, FilterControls, SearchInput, ConfirmationDialog and Notification. Reuse shared loading/error/empty state components.
- API 401 notifies AuthContext and sends the user to login; API 403 preserves an otherwise valid session and reports access denied.
- Reports/Datasets/Models routes are honest landing placeholders in this foundation. No invented datasets, model records or report rows.

## 4. Backend authorization

No production API/policy change: dashboard/report APIs already require RECEIVER/ADMIN; dataset and model APIs require ADMIN; staff attachment download checks central permission. PostgreSQL/TestClient integration tests exercise role matrix, anonymous 401 and revoked-session 401.

## 5. Schema and configuration

No new role, permission, role table, business table, migration, schema, report status, category or third-party dependency. No changes to Citizen Portal, cookie/session implementation or immutable prediction/review contracts.

## 6. Scope limitations

Prompt 12 does not implement report-review UI, report search/filter API integration, map UI, dataset/sample editor, training UI, model approve/activate/rollback UI, user administration, dynamic permission management, MFA or production provisioning UI. Live staff operator acceptance remains outside CI.
