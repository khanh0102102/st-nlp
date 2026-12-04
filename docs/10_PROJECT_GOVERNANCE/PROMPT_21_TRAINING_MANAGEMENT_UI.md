# Prompt 21 — Training Management UI

| Thuộc tính | Giá trị |
|---|---|
| Trạng thái | Proposed implementation; acceptance blocked by API permission/data contract gaps and Docker verification pending |
| Ngày cập nhật | 2026-12-04 |
| Branch | `feature/prompt21-training-management-ui` |
| Phụ thuộc | [Prompt 20 Training Run Orchestration](PROMPT_20_TRAINING_RUN_ORCHESTRATION.md) |

## Phạm vi triển khai

- Thêm `/admin/training`, mục Huấn luyện vào Admin navigation, role guard RECEIVER/ADMIN và Training API client methods cho list/create/detail/cancel.
- List dùng Backend pagination/status/Dataset filters, loading/empty/error/403 states và freshness indicator. API không có model-family/time filters nên UI không mô phỏng các filter đó.
- Create dùng FROZEN Dataset trả về từ Dataset API, model families `NB`, `SVM`, `CNN_1D`, `LSTM`, random seed và epochs trong giới hạn API; POST truyền CSRF token và `Idempotency-Key`. Backend là nơi xác thực permission, Dataset validation/snapshot và cấu hình cuối cùng.
- Detail hiển thị trạng thái, progress stage, attempt, timestamps, duration, snapshot hash, failure summary và metrics nhận từ Backend. Không hiển thị artifact path, raw stack trace, container logs, PII hoặc progress do UI tính.
- Cancel control chỉ có cho QUEUED/RUNNING và hiển thị response/error thực tế từ Backend.
- Polling list/detail tuần tự, backoff 3–15 giây, dừng khi terminal, unmount hoặc đạt tối đa 10 lần; cho phép refresh thủ công và đánh dấu stale.

## Contract gaps — cần quyết định trước nghiệm thu

1. `GET /api/v1/admin/training-runs/{run_id}` không trả `created_by`, hyperparameters/config đã lưu hoặc log summary. UI ghi rõ dữ liệu không được Training API cung cấp và không suy diễn từ actor session, request config hay container output.
2. Dataset listing đòi `dataset.manage`, còn Training API đòi `training.manage`. Người có quyền `training.manage` nhưng không có `dataset.manage` vẫn xem/giám sát run nhưng không tải được Dataset selector để tạo run.
3. List API chỉ filter status/Dataset; không hỗ trợ model family hoặc thời gian.

Không thay đổi API, database, migration, permission policy hoặc schema trong Prompt 21 này. Các contract gaps cần được quyết định riêng; UI không được coi như thay thế việc cấp quyền ở Backend.

## Test coverage và verification

- Frontend tests cover list/filter, create/idempotency/settings, Backend validation error, permission denial, FROZEN dataset selection, detail metrics, missing progress, terminal polling, cancel success/failure.
- `docker compose config --quiet`: PASS (exit 0).
- `git diff --check`: PASS.
- `docker compose --profile test run --rm frontend-test`: BLOCKED — Docker Desktop Linux Engine pipe `//./pipe/dockerDesktopLinuxEngine` không tồn tại/daemon không chạy; frontend typecheck, lint và unit tests chưa thực thi.
- Compose image build, service startup, API authorization verification và CI chưa được xác minh. Không coi test code hiện hữu là test pass.
- Migration: none. API contract: no change; client consumes Prompt 20 API and existing Dataset listing API.

## Traceability

Xem [Requirements Traceability Matrix](REQUIREMENTS_TRACEABILITY_MATRIX.md), FR-ML-01..03 và [UI/UX Specification](../05_UI_UX/UI_UX_SPECIFICATION.md#21-training-management-ui--prompt-21).
