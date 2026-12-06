# PROMPT 25 — DATASET GOVERNANCE

| Thuộc tính | Giá trị |
|---|---|
| Trạng thái | Proposed — policy và data contract chờ owner approval; chưa bật enforcement |
| Cập nhật | 2026-12-04 |
| Phạm vi | Register nguồn, rights/privacy review, label/split governance và Dataset approval gate |

Danh sách quyết định chính thức và backend contract đề xuất: [PROMPT_25_OWNER_DECISIONS.md](PROMPT_25_OWNER_DECISIONS.md). Mục đó là Proposed, không ghi nhận approval của Owner.

## 1. Kết luận hiện trạng

Dataset API/CSV import/freeze và training queue hiện có là cơ chế quản lý phiên bản, validation kỹ thuật và quyền endpoint. Chúng không phải cơ chế chấp thuận nguồn dữ liệu.

- `POST /api/v1/admin/datasets/{id}/validate` kiểm tra cấu trúc, samples/labels, split hiện có, 11 category canonical, fingerprint/duplicate và trả validation report/digest. Nó không kiểm tra license, consent/notice/căn cứ xử lý, PII review, retention hoặc test-set steward.
- `POST /api/v1/admin/datasets/{id}/versions` chỉ nhận Dataset `READY`, revalidate, chuyển version cha sang `FROZEN` và tạo child DRAFT. Freeze là bất biến kỹ thuật, không phải approval.
- CSV preview/import kiểm tra cú pháp, category/split/source report-review link, fingerprint, quyền `dataset.manage` và ghi receipt vào `datasets.provenance_summary.csv_imports`. Receipt hash/counts không chứng minh quyền sử dụng.
- `enqueue_training_run` yêu cầu Dataset `FROZEN`, validation hợp lệ và snapshot hash. Không yêu cầu rights/PII review hoặc approval manifest; vì vậy API hiện vẫn có thể queue Dataset frozen dù governance fields thiếu.
- Endpoint Dataset hiện dùng quyền `dataset.manage`; training dùng `training.manage`. Quyền này không phải thẩm quyền chấp thuận nguồn hay privacy/legal approval.

Vì vậy, theo policy này Dataset thiếu quyết định có thẩm quyền phải được ghi là **NOT APPROVED / PENDING**, dù trạng thái kỹ thuật là READY/FROZEN. Không được dùng biểu mẫu hoặc CI synthetic để khẳng định đã có nguồn/dữ liệu thật được duyệt.

## 2. Provenance hiện tại và trường thiếu

`datasets.provenance_summary` là JSONB tổng quan. Dataset create/patch nhận JSON metadata do người có `dataset.manage` gửi; khi PATCH, Backend giữ riêng key `csv_imports` do server quản lý và merge phần còn lại do client cung cấp. Đây không phải trường approval do server xác minh, không có schema/authority/signature cho legal rights.

`dataset_samples` hiện có: `source_type`, cặp `source_report_id` + `source_review_id`, `text_fingerprint`, `label_guideline_version`, text/category/status/split và timestamps. Cặp report/review được kiểm tra liên kết và label/text nhất quán khi dùng; không áp dụng cho nguồn file ngoài. CSV receipt giữ tối đa 100 receipt gần nhất trong JSONB, nhưng không có `import_id` per row.

Các trường/bằng chứng còn thiếu để owner quyết định được phép dùng:

1. Data owner/provider, người có thẩm quyền cấp quyền, người phê duyệt, người privacy/PII reviewer, vai trò/thẩm quyền và thời điểm quyết định.
2. Nguồn/hồ sơ có kiểm soát, URL/reference, phương thức thu thập, collected-at, phạm vi/thời gian/địa bàn, tiêu chí chọn/loại.
3. Giấy phép/quyền cho từng mục đích (nghiên cứu, training, evaluation, deployment), hạn chế, ngày hiệu lực/hết hạn/thu hồi và điều kiện chia sẻ.
4. Notice/consent/căn cứ xử lý được Project Owner xác nhận; môi trường/jurisdiction và purpose. Không có căn cứ nào được tự điền từ nguồn công khai.
5. PII/sensitive review result, reviewer/scope/date, redaction/de-identification procedure/version, residual risk và deletion/withdrawal propagation.
6. Retention/access/backup/deletion policy reference, owner, thời hạn và trigger xóa; xử lý ảnh/raw report, sample, export, artifact và model downstream.
7. Schema/version, source batch ID, transform version, checksum của batch/artifact và per-row source record key/checksum/mapping. `source_type` + report/review IDs hoặc file SHA receipt không truy được sample CSV riêng về batch.
8. Annotator/reviewer/adjudicator references, guideline approval/version, label conflict/outcome, confidence semantics và review sampling evidence. Chỉ có `label_guideline_version` hiện không chứng minh guideline/nhãn đã được duyệt.
9. Split method/seed/group-time leakage manifest, lineage across Dataset versions, người phê duyệt test set độc lập và test access/tuning record. `split_config_json` cùng exact fingerprint check không chứng minh các mục này.
10. Approval status riêng theo mục đích, actor/time/reason/expiry, approval evidence reference và digest ràng buộc với chính Dataset/source/split snapshot. Không có audit event nào thay thế được approval record có thẩm quyền.

Không đưa raw text, report IDs có thể nhận dạng, consent form, legal document chứa PII, token hoặc chi tiết sensitive vào `provenance_summary`, API error, audit event hay log. Chỉ lưu opaque reference và metadata tối thiểu trong kho được owner chỉ định.

## 3. Data contract và lựa chọn thay đổi đề xuất — chưa được phê duyệt

Approval phải tách khỏi `dataset_status`; không đổi enum DRAFT/VALIDATING/READY/FROZEN/ARCHIVED và không coi READY/FROZEN là APPROVED. Approval cần bind vào Dataset ID/version, dataset fingerprint, source manifest checksum, label/guideline version, split manifest checksum và purpose. Thay đổi snapshot hoặc rights/expiry/revocation làm approval không còn hiệu lực. Mỗi purpose được xét độc lập.

Manifest tối thiểu đề xuất: schema version; source entries (opaque source/batch keys, reference, owner/provider, collection scope/time, schema/transform/checksum, per-row mapping method); grant matrix theo purpose, license/terms reference và expiry; privacy/PII review references/status/method/version; retention/access/deletion refs; annotation/adjudication/guideline metadata; split/leakage manifest; approver decision references; approved snapshot digests. Không chứa raw consent, raw source text/PII hoặc license text nếu tài liệu hạn chế.

### Lựa chọn A — quy trình hồ sơ ngoài hệ thống, không enforcement kỹ thuật

Giữ schema/API 12 bảng hiện có. Owner chỉ cho phép operator import/train sau khi hoàn tất register/checklist và lưu quyết định trong kho kiểm soát được chỉ định. Ưu: không migration/API tương thích. Nhược: backend không chặn bypass; không phù hợp nếu cần bảo đảm máy móc. Không được mô tả là automated gate.

### Lựa chọn B — thêm cột vào `datasets` và trường lineage vào `dataset_samples`

Giữ số lượng bảng, thêm metadata/approval snapshot có schema chặt ở một row Dataset version, sample batch/opaque source record reference/checksum, API riêng cho submit/review/approve/revoke và training authorization check theo purpose. Cần quyết định ai có permission approve, separation of duties, purpose vocabulary, expiry/revocation, audit sink bền vững, immutable/copy semantics, retention/deletion, backfill rows cũ và hành vi legacy frozen Dataset. JSONB hiện client-writable không thể được coi là trusted approval payload nếu không đổi contract.

### Lựa chọn C — bảng source register/approval chuẩn hóa

Thêm một hoặc nhiều business tables cho nhiều source/batch/approval history và per-row links. Đây vượt baseline 12 bảng và cần owner phê duyệt thay đổi schema, thiết kế retention/audit, ADR, backfill/rollback và tương thích API. Không triển khai trong Prompt 25 nếu chưa có phê duyệt rõ.

**Khuyến nghị review:** trước khi quyết định B hay C, Project Owner cần chốt policy/legal/privacy và storage/audit provider. Lựa chọn A có thể dùng như interim manual control nhưng không đảm bảo được endpoint bypass. Chưa chạy migration hoặc thay đổi API trong PR này.

## 4. Test plan cho gate sau khi owner phê duyệt

Các test dưới đây là yêu cầu kiểm thử dự kiến, **chưa được tự động hóa/chạy** vì gate chưa có contract/API được duyệt:

| Trường hợp | Kết quả cần có sau khi gate được bật |
|---|---|
| rights/license thiếu, PENDING hoặc không cấp TRAINING | enqueue bị từ chối; không tạo TrainingRun |
| legal basis/consent/notice chưa được Project Owner xác nhận | không thể approve cho purpose liên quan |
| PII review thiếu/REJECTED hoặc de-identification chưa xong | import vào approved snapshot/freeze-for-use bị chặn |
| license chỉ cho research nhưng request TRAINING/DEPLOYMENT | từ chối purpose không được cấp |
| source/batch/per-row trace thiếu hoặc checksum khác | approval không thành công hoặc snapshot mismatch |
| label conflict chưa adjudicate / guideline stale | sample không đủ điều kiện vào approved training/eval snapshot |
| test steward/independent approval thiếu | evaluation use bị từ chối |
| Dataset/source/split fingerprint đổi sau approval | approval bị invalidated; enqueue bị chặn |
| approval expired/revoked hoặc retention/deletion trigger đến hạn | tác vụ mới bị chặn; deletion/impact workflow được khởi tạo theo policy |
| user chỉ có `dataset.manage`/`training.manage`, không phải approver | approval endpoint bị từ chối; kiểm tra cả role boundary và object-level authorization |
| JSON arbitrary do client gửi trong `provenance_summary` | không thể nâng quyền/phê duyệt hoặc ghi đè server-owned keys |
| legacy FROZEN Dataset thiếu governance record | fail-closed cho purpose được owner yêu cầu, không backfill approval ngầm |

Khi được duyệt, cần unit/API/PostgreSQL integration tests trên schema sạch, migration upgrade/backfill/rollback, concurrency approval/revoke/enqueue, audit sink failure behavior và Compose CI với metadata synthetic `synthetic/test-only`. Chỉ chạy test trên giả liệu mechanics; không tạo dữ liệu thật hay chứng nhận model quality.

## 5. Blockers cần chủ dự án cung cấp/quyết định

Chi tiết câu hỏi ký duyệt, contract cho Prompt25B và trạng thái từng mục xem [PROMPT_25_OWNER_DECISIONS.md](PROMPT_25_OWNER_DECISIONS.md). Danh sách dưới đây là bản tóm tắt.

1. Chủ sở hữu thực tế, data provider và danh sách nguồn nào được phép xem xét; repo hiện không có nguồn thật được cung cấp.
2. Project Owner/privacy/legal xác nhận notice/consent/căn cứ xử lý theo môi trường triển khai và mục đích; cần người chịu trách nhiệm chuyên môn, không thể suy đoán trong code.
3. Ma trận quyền theo research/training/evaluation/deployment, giấy phép, hạn chế chia sẻ, expiry/withdrawal và quyền tạo derivative/model.
4. Chính sách PII/sensitive data, tiêu chí review, anonymization/de-identification và phương thức xử lý ảnh/vị trí/raw report.
5. Retention/deletion/backup/withdrawal policy cho source files, rows, logs, model artifacts, trained models và downstream exports.
6. Kho hồ sơ/source artifacts được phép dùng, access control, checksum timing và production audit sink bền vững/retention. Local JSONL hiện tại không đủ làm approval system of record.
7. Approver/PII reviewer/test steward identity, quyền hạn, separation of duties, expiry/revocation và cách lưu evidence. Không có governance-approver permission hiện hành.
8. Per-row source identifier strategy, pseudonymization/key custody, batch lineage và CSV import ID persistence.
9. Labeling policy cuối cùng: annotator qualification, adjudication, confidence/agreement metric và ranh giới lớp còn giao nhau cần nghiệp vụ duyệt.
10. Split percentages/method, group/time leakage keys, independent test set custodian, access policy và test reuse policy.
11. Chọn data contract/schema path: manual process A, 12-table-compatible extension B, hay phê duyệt mở rộng business tables C; quyết định backfill/rollback cho Dataset legacy.

Cho tới khi các blocker tác động tới policy được giải quyết, đây là **BLOCKED cho enforcement và cho việc duyệt/import/train dữ liệu thật**. Tài liệu Proposed chỉ hỗ trợ owner ra quyết định; không phải legal advice hoặc approval.
