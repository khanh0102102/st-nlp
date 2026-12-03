# Prompt 20 — Training Run Orchestration

| Thuộc tính | Giá trị |
|---|---|
| Trạng thái | Proposed implementation; Docker CI chưa xác minh |
| Ngày cập nhật | 2026-12-03 |
| Architecture decision | [ADR-0006](ADR/ADR-0006-POSTGRES-TRAINING-QUEUE.md) |

## Phạm vi triển khai

- API `POST/GET /api/v1/admin/training-runs` và detail/cancel; POST chỉ enqueue và yêu cầu `Idempotency-Key`.
- Permission `training.manage` ACTIVE + RECEIVER/ADMIN + `TRAINING_MANAGER_USER_IDS_CSV`, allow-list rỗng deny-all; API/CLI dùng chung policy.
- PostgreSQL queue trên `training_runs`, snapshot SHA-256, unique idempotency index, `SKIP LOCKED`, attempts/backoff, lease/heartbeat và cancel request.
- Worker riêng trong Compose profile `training`, cùng `ml-training` image; không cài neural dependencies trong API runtime.
- Artifact temporary-write/promote, checksum và ModelVersion EVALUATED.

## Schema/API impact

Migration `0005_training_run_queue` thêm cột/index/check constraint vào `training_runs`; không thêm business table, broker hoặc category. API contract được mô tả tại [API Specification](../04_API/API_SPECIFICATION.md). Snapshot dùng metadata Dataset version/schema/split cùng sample ID, normalized fingerprint, category và split theo thứ tự ID.

## Test coverage được thêm

`backend/tests/test_ml_training_integration.py` bổ sung test idempotency, claim exclusivity, snapshot mismatch, cancel QUEUED, permission matrix và API enqueue không gọi fit. CI build training-worker image và chạy module test PostgreSQL riêng sau backend migration/test.

Test code bổ sung còn cần Docker execution: concurrent duplicate enqueue/worker claim race trên PostgreSQL, lease expiry/reclaim, bounded retry, permanent failure, snapshot mismatch, timeout, cancel QUEUED và API no-fit. Còn thiếu lifecycle NB/SVM đi qua worker, RUNNING cancellation checkpoint, crash process thực tế, artifact atomic failure test và CNN/LSTM lifecycle test. Timeout hiện được quan sát tại checkpoint; fit sklearn nguyên khối không bị hard-kill. Local Docker daemon không khả dụng tại thời điểm cập nhật nên chưa có kết quả test execution.

## Verification

- `docker compose config --quiet`: exit 0; Docker CLI cảnh báo không đọc được host Docker config.
- `git diff --check`: PASS.
- `docker compose --profile test build api-test`: BLOCKED — không kết nối được Docker Desktop Linux Engine (named pipe không tồn tại).
- Không có test, migration runtime, worker startup hoặc CI pass nào được xác nhận trong môi trường hiện tại.
