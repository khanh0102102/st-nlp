# PROMPT 17 — DATASET API & VALIDATION

| Thuộc tính | Giá trị |
|---|---|
| Repository | https://github.com/khanh0102102/st-nlp |
| Ngày audit/triển khai | 2026-11-30 |
| Branch | feature/prompt-17-dataset-validation-hardening |
| Trạng thái | IMPLEMENTED + TESTED on PR #22 head; PR remains OPEN and unmerged |

## 1. Audit hiện trạng

Dataset API đã tồn tại trước Prompt 17. Các route được bảo vệ bằng `require_roles("ADMIN")` ở Backend; Dataset và Sample CRUD, validation, freeze/version cùng các database constraints/indexes đã có. Audit phát hiện các gap sau:

1. Validation chỉ so sánh số lượng category active bằng 11, chưa so khớp tập category_code chuẩn.
2. Update/delete sample khóa Sample trước Dataset, trái thứ tự với create/validate/freeze; có thể tạo race và stale READY.
3. `SessionLocal` dùng `autoflush=False`, nhưng thống kê sample_count/class_distribution truy vấn trước flush nên có thể đếm sai insert/delete hiện tại.
4. Sửa sample/metadata không invalidate trạng thái READY.
5. Fingerprint duplicate đang được kiểm tra ở application layer; database index hiện tại không unique.
6. PATCH có thể không clear category khi request gửi `category_code: null` vì nhánh giữ category cũ được áp dụng trước.
7. Kết quả validation chưa có digest ràng buộc với đúng Dataset ID/version và snapshot nội dung.

## 2. Thay đổi trong Prompt 17

- So khớp active category_code set với `CATEGORIES` chuẩn trong seed; không tạo danh mục mới, không đổi mã/tên/ý nghĩa.
- Validation có thứ tự xác định, kiểm tra sample fingerprint đúng normalized text, duplicate trong/toàn bộ các split, ba split có labeled sample và TRAIN có đủ 11 mã.
- Sinh `dataset_fingerprint` SHA-256 từ canonical JSON của Dataset ID/version, schema metadata, split/provenance, active categories và sample fingerprint/label/split/provenance. Cùng một snapshot trên cùng Dataset ID cho kết quả tái lập.
- Thống nhất lock order Dataset → DatasetSample cho update/delete, tương thích với create/validate/freeze.
- Invalidate READY về DRAFT và xóa validation report URI khi nội dung hoặc metadata validation thay đổi.
- Flush trước khi tổng hợp sample_count/class_distribution; đồng bộ số liệu khi clone version.
- Catch IntegrityError, rollback và trả 409 an toàn; duplicate version không để parent ở trạng thái FROZEN dở dang.
- Sửa cách diễn giải `category_code: null` trong PATCH sample; kiểm tra status filter và blank identifier.
- Giữ nguyên API route hiện có; tài liệu được sửa để trùng path thực tế.

## 3. Validation acceptance

Dataset chỉ qua validate khi:
- Active codes khớp chính xác cả 11 mã chính thức.
- Có dữ liệu và labeled samples.
- TRAIN, VALIDATION, TEST đều có ít nhất một labeled sample.
- Không duplicate normalized text fingerprint trong một Dataset, kể cả duplicate qua split.
- Fingerprint persisted khớp text hiện tại.
- Mỗi labeled sample dùng category active.
- TRAIN có đại diện tất cả 11 category code.
- Unlabeled samples không gán vào split.

POST validate trả kết quả chi tiết và fingerprint. Không có bảng validation_runs/history mới; digest được tính lại thay vì giả lập một bảng lưu lịch sử.

## 4. Concurrency và transaction

API writer khóa hàng Dataset trước khi đọc/sửa Sample. Validate và freeze giữ lock Dataset trong khi đọc snapshot. Vì tất cả mutation API cùng tuân theo một lock order, một insert/update/delete cạnh tranh sẽ chờ hoặc trả conflict sau khi parent frozen; validation không thể commit READY trên nội dung cũ rồi để một API update đi sau mà không invalidate.

Freeze kiểm tra lại trạng thái READY và chạy validation lần nữa dưới parent lock. Nếu snapshot không còn hợp lệ, API commit trạng thái DRAFT trước khi trả 409 để không giữ READY cũ. Nếu hợp lệ, parent FROZEN, child DRAFT và toàn bộ clone sample được ghi trong một transaction. Database unique constraint trên (dataset_name, version_label) được xử lý bằng rollback toàn giao dịch nếu version bị trùng.

## 5. Database audit — giới hạn và đề xuất

Không thay đổi migration, model schema, constraints/indexes hoặc triggers. Vẫn chính xác 12 bảng nghiệp vụ.

API-level locking đảm bảo các writer đi qua Dataset API. Tuy nhiên, migration 0001 trigger kiểm tra FROZEN bằng SELECT thường, không khóa parent row; index `ix_dataset_samples_fingerprint` cũng không unique và không composite theo dataset_id. Vì vậy direct SQL/service bỏ qua API vẫn có thể bypass protocol lock hoặc ghi duplicate. Đề xuất migration riêng (cần phê duyệt): preflight/backfill fingerprint, partial unique index trên (dataset_id,text_fingerprint), và sửa trigger khóa parent Dataset FOR UPDATE với thứ tự khóa deterministic. Đây là gap được ghi nhận, không tuyên bố đã khắc phục ở database layer.

## 6. Test coverage được bổ sung

`backend/tests/test_dataset_management_api.py` bao gồm:
- Dataset hợp lệ/empty, catalog exact 11 categories, thiếu category TRAIN, thiếu split, duplicate fingerprint, deterministic version-bound digest.
- Sample create duplicate, category clear, thống kê sau insert/update/delete.
- Freeze/version clone, sửa frozen bị 409, rollback khi version collision.
- Authorization matrix for anonymous, active CITIZEN (including allow-listed), unlisted active RECEIVER/ADMIN, allow-listed active RECEIVER/ADMIN, and allow-listed SUSPENDED/DISABLED staff across all 10 Dataset endpoints.
- Hai request sample insert đồng thời trên các PostgreSQL Session riêng.
- Validation đồng thời với sample update trên các PostgreSQL Session riêng, kiểm tra không còn stale READY.

Các test transaction/locking phải chạy với PostgreSQL. Kết quả thực thi chỉ được ghi sau Docker CI.

## 7. Files chính

- `backend/app/api/datasets.py`
- `backend/tests/test_dataset_management_api.py`
- `docs/04_API/API_SPECIFICATION.md`
- `docs/03_DATABASE/DATABASE_DESIGN.md`
- `docs/07_TESTING/TEST_CASES.md`
- `docs/10_PROJECT_GOVERNANCE/REQUIREMENTS_TRACEABILITY_MATRIX.md`
- `docs/README.md`

## 8. Chưa bao gồm

- Không thêm bảng nghiệp vụ thứ 13.
- Không thực hiện migration/database trigger/index mới.
- Không thêm permission role/table mới. dataset.manage được cấp theo permission policy tập trung và UUID allow-list; không mặc định mọi ADMIN/RECEIVER có quyền.
- Không triển khai production/deploy.
- Final Docker CI on PR head is SUCCESS (evidence below); owner review/merge remains pending. No production deployment.


## 9. Final permission integration (implementation on PR #22; CI pending)

PR #22 remains the sole implementation branch. DATASET_MANAGE / dataset.manage is defined in backend/app/core/permissions.py; require_permissions in backend/app/api/dependencies.py enforces the shared policy. All 10 Dataset endpoints use require_permissions(DATASET_MANAGE). Settings parse and canonicalize comma-separated UUIDs, reject malformed/duplicate values, and default to an empty deny-all allow-list. Docker Compose passes DATASET_MANAGER_USER_IDS_CSV only to the API service; .env.example documents the empty default.

The PR #21 FK failures are addressed in the PR #22 test suite by keeping test-created users and API requests on the same PostgreSQL fixture Session/savepoint and asserting the Dataset creator FK remains present after create followed by detail/list reads. The additional authorization test module covers anonymous, CITIZEN, unlisted RECEIVER/ADMIN, allow-listed active RECEIVER/ADMIN and allow-listed inactive staff across all Dataset routes. These are test definitions until CI executes them.

No migration or database invariant change is included. Database-level protection from arbitrary direct SQL/ETL writers remains approval-gated; non-API writers must observe the parent Dataset lock protocol (Dataset → DatasetSample). No claim is made that current triggers/indexes enforce that protocol for every writer.

**Verification state:** IMPLEMENTED + TESTED on PR #22 head `2f9f2b32c87f20b3192090954493f8ef5572f61c`; pull_request Docker CI run [#471 — SUCCESS](https://github.com/khanh0102102/st-nlp/actions/runs/46453421252). Frontend 21 files/145 tests; Backend/PostgreSQL 210 passed, 1 skipped; Neural 8 passed; trainer CLI, stack startup, health checks and cleanup PASS. PR #22 is still OPEN/unmerged; PR #21 remains OPEN. Direct-SQL writer protection remains a documented limitation and approval-gated work.


### Prompt 17 — final Docker CI evidence (2026-11-30)

- Verified PR-head commit: `2f9f2b32c87f20b3192090954493f8ef5572f61c`.
- GitHub Actions pull_request run [#471 — SUCCESS](https://github.com/khanh0102102/st-nlp/actions/runs/46453421252).
- Frontend: TypeScript/type-check + lint; 21 test files, 145 tests passed.
- PostgreSQL/backend: migrations + seed exact 11 category codes; 210 passed, 1 skipped, 10 warnings.
- Neural CPU tests: 8 passed.
- ML trainer CLI smoke test: PASS.
- Docker application startup and frontend/API health, liveness and readiness: PASS.
- Ephemeral CI volume cleanup: PASS.
- This is automated Docker CI evidence on the stated PR head; it is not production deployment or acceptance of a real, approved Dataset.


No schema migration, new table, model/schema change, or category catalog change was part of the finalization. The existing 12 business tables and 11 category codes remain unchanged. No Prompt 18 work was started.
