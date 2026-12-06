# Prompt 20 — Training Run Orchestration

| Thuộc tính | Giá trị |
|---|---|
| Trạng thái | Implemented; Docker verification completed locally; remote CI not confirmed |
| Ngày cập nhật | 2026-12-06 |
| Architecture decision | [ADR-0006](ADR/ADR-0006-POSTGRES-TRAINING-QUEUE.md) |

## Phạm vi triển khai

- API `POST/GET /api/v1/admin/training-runs` và detail/cancel; POST chỉ enqueue và yêu cầu `Idempotency-Key`.
- Permission `training.manage` ACTIVE + RECEIVER/ADMIN + `TRAINING_MANAGER_USER_IDS_CSV`, allow-list rỗng deny-all; API/CLI dùng chung policy.
- PostgreSQL queue trên `training_runs`, snapshot SHA-256, unique idempotency index, `SKIP LOCKED`, attempts/backoff, lease/heartbeat và cancel request.
- Worker riêng trong Compose profile `training`, cùng `ml-training` image; không cài neural dependencies trong API runtime.
- Artifact temporary-write/promote, checksum và ModelVersion EVALUATED.

## Schema/API impact

Migration `0005_training_run_queue` thêm cột/index/check constraint vào `training_runs`; không thêm business table, broker hoặc category. API contract được mô tả tại [API Specification](../04_API/API_SPECIFICATION.md). Snapshot dùng metadata Dataset version/schema/split cùng sample ID, normalized fingerprint, category và split theo thứ tự ID.

## Test coverage và recovery

`backend/tests/test_ml_training_integration.py` cover idempotency, claim exclusivity, snapshot mismatch, queued/running cancellation, permission matrix, API enqueue không gọi fit, lease expiry/reclaim, retry/timeout và recovery cho RUNNING legacy quá hạn nhưng thiếu worker lease/snapshot.

E2E riêng `backend/tests/test_inference_e2e.py` đi qua Dataset API, enqueue, worker NB, artifact/Model Registry và inference bằng dữ liệu synthetic/test-only. CNN/LSTM có unit/CPU coverage riêng; E2E end-to-end neural-family chưa có.

## Verification

- Isolated Compose project, `api-test`: 259 passed, 2 skipped (neural CPU và E2E suite chạy riêng), 10 warnings; migration upgrade/downgrade/re-upgrade thành công.
- Isolated Compose project, `inference-e2e-test`: 1 passed in 146.31s, gồm một Training Run hoàn tất qua PostgreSQL worker, tạo artifact/ModelVersion rồi inference.
- `docker compose --profile test run --rm --no-deps ml-test`: 8 passed (CNN/LSTM CPU tests).
- Frontend rebuild: typecheck, lint và Vite build thành công; web healthcheck healthy.
- Isolated Compose resources/volumes được dọn sau xác minh. GitHub Actions/remote CI chưa được chạy; không khẳng định kết quả chất lượng trên dữ liệu thật.
