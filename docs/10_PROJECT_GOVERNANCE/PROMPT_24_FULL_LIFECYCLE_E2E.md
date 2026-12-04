# PROMPT24 — Full Lifecycle E2E

| Thuộc tính | Giá trị |
|---|---|
| Trạng thái | Implemented; Docker verification completed locally |
| Cập nhật | 2026-12-04 |
| Phạm vi | Automated integration mechanics; không chứng nhận chất lượng model |

## Phạm vi triển khai

- `backend/tests/test_inference_e2e.py` dùng PostgreSQL, API, inference container cô lập và PostgreSQL-backed training worker thật. Test tạo test session có chữ ký và CSRF cho citizen/staff; kiểm tra CSRF middleware, role/permission route, không gọi Google OAuth bên ngoài.
- Luồng đi qua Dataset API create/sample/validate/freeze; API enqueue; worker đến `SUCCEEDED`; model `EVALUATED` → approve → activate; citizen report → inference; staff xem/review; reviewed sample có report/review provenance vào Dataset version mới; worker huấn luyện lần hai; model kế tiếp được approve/activate; report tiếp theo được inference bằng model mới.
- Test gửi một burst giới hạn bốn report đồng thời để smoke-test persistence/enqueue/inference. Đây không phải load acceptance và không đặt SLA/NFR.
- Dữ liệu, tên, email, nội dung report, review note, Dataset provenance và model training đều tổng hợp, gắn `synthetic/test-only`; không dùng dữ liệu đời thực và không biểu thị metric như kết quả chất lượng.
- E2E không ghi đè các API, schema, bảng, queue hay contract hiện hữu. Không migration và không hạ tầng/broker mới.

## Failure/security coverage

| Nhóm | Test evidence |
|---|---|
| Inference | `test_inference_runtime.py`: missing/invalid token, malformed/oversized request, no active model, invalid artifact path/checksum, metadata/preprocessing/label mismatch, timeout và không fallback. `test_report_submission.py`: inference unavailable/timeout/invalid payload vẫn giữ report và ghi failure đúng contract. |
| Dataset | `test_dataset_management_api.py`: dataset rỗng/canonical catalog/split/fingerprint validation, freeze revalidate/rollback, mutation sau freeze và concurrent sample write. `test_dataset_authorization.py`: anonymous/unauthorized/allowlist route matrix. |
| Training | `test_ml_training_integration.py`: PostgreSQL idempotency replay/concurrent enqueue, exclusive worker claim, queued/running cancel, lease recovery/retry exhaustion, snapshot mismatch, timeout và permissions. |
| Model registry | `test_model_registry_authorization.py` và `test_model_registry_concurrency.py`: deny-by-default, one-ACTIVE invariant, concurrent activation và rollback history. Artifact approval/inference checksum được xác minh qua integration suite. |
| Session/ownership/upload | `test_auth_session_security.py`, `test_auth_middleware.py`, `test_report_submission.py`, `test_citizen_report_history.py`, `test_attachments.py`: session revocation, CSRF/Origin, role boundary, object ownership, attachment ownership và file integrity. |
| Internal service | Compose không publish port inference; `inference_internal` là network private. Endpoint token/input behavior được kiểm thử bởi `test_inference_runtime.py`. |
| Restart/recovery | CI restart PostgreSQL, API, inference và worker; polling readiness có deadline rồi chạy lại lifecycle trên DB/artifact volume còn tồn tại. Lease-expiry test xác minh job recovery logic trong PostgreSQL. |

Lease tests dùng PostgreSQL và thời điểm/worker state có điều khiển để xác minh recovery logic; CI restart DB/API/worker sau một lifecycle hoàn tất, nhưng chưa kill worker process giữa lúc fit (SIGKILL) hoặc restart khi còn job RUNNING. E2E dùng hai request đồng thời để kiểm tra approve và rollback conflict; suite hiện không phải stress test dài hạn.

## Báo cáo test và cleanup

- `api-test` ghi `test-reports/backend.xml`, bật `pytest -ra` để in lý do skip.
- `inference-e2e-test` ghi `test-reports/prompt24-e2e.xml`; CI upload XML ngay cả khi suite fail.
- CI đặt `COMPOSE_PROJECT_NAME` riêng dựa trên run ID/attempt. Cleanup `if: always()` dùng `docker compose down --volumes --remove-orphans`, xóa container, PostgreSQL, upload, audit và model-artifact volume của run.
- E2E không upload attachment; do đó không tạo binary upload cần dọn. Dữ liệu append-only không xóa từng row trong test; disposable project/volume là boundary cleanup bắt buộc.
- Artifact test không phải trusted/production artifact. Không dùng fixtures để đánh giá độ chính xác, chọn model, calibration hay model promotion threshold.

## Kiểm chứng local

Clean Compose project `prompt24clean`, dùng `--env-file .env.example`:

| Lệnh / suite | Kết quả |
|---|---|
| `docker compose --profile test run --rm api-test` | 258 passed, 2 skipped (neural CPU suite chạy riêng; E2E chạy qua service chuyên biệt), 10 warnings |
| `docker compose --profile test run --rm --no-deps frontend-test` | typecheck + lint; 26 files / 187 tests passed |
| `docker compose --profile test run --rm --no-deps ml-test` | 8 passed trên CPU |
| `docker compose --profile test run --rm api-test python -m pytest -q -ra -p no:cacheprovider tests/test_ml_training_integration.py` | 16 passed, gồm queued/running cancellation, lease/retry và PostgreSQL concurrent enqueue/claim |
| `docker compose --profile test run --rm inference-e2e-test` | 1 passed trên clean startup và 1 passed sau PostgreSQL/API/worker/inference/web restart; mỗi lần gồm concurrent approve/rollback và bốn report inference đồng thời |
| Compose startup + restart readiness | Compose config/build/start thành công; health endpoint trả 200, PostgreSQL/API/inference healthy và worker running sau restart |
| Ruff và diff | `ruff check --select E4,E7,E9,F,I` trên hai test file pass; `git diff --check` pass |

Kết quả trên xác minh cơ chế tích hợp bằng synthetic/test-only fixtures. Local web container dùng port `18080` do host port `8080` đã bận bởi container ngoài project; CI dùng project riêng trên runner sạch và mặc định `8080`. GitHub Actions chưa chạy trên branch này; không tuyên bố CI remote đã pass. Model quality, dữ liệu thật, Google OAuth provider flow trong E2E và worker process kill/restart giữa training vẫn ngoài bằng chứng hiện tại.

## Cách reviewer xác minh

Trong môi trường Docker sạch:

```sh
docker compose --env-file .env.example -p prompt24-review --profile test build
docker compose --env-file .env.example -p prompt24-review --profile test run --rm api-test
docker compose --env-file .env.example -p prompt24-review --profile training up -d --build
docker compose --env-file .env.example -p prompt24-review --profile test run --rm inference-e2e-test
docker compose --env-file .env.example -p prompt24-review restart db api training-worker ml-inference
docker compose --env-file .env.example -p prompt24-review --profile test run --rm inference-e2e-test
docker compose --env-file .env.example -p prompt24-review down --volumes --remove-orphans
```

Lệnh `down --volumes` xóa dữ liệu test của Compose project đó.
