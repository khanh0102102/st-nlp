# PROMPT 25 — OWNER DECISIONS & BACKEND GOVERNANCE CONTRACT

| Thuộc tính | Giá trị |
|---|---|
| Trạng thái | Proposed — chờ Project Owner phê duyệt; không phải policy đã ký |
| Phiên bản | 0.1 |
| Cập nhật | 2026-12-04 |
| Phạm vi | Dataset/source approval trước import sử dụng, training, evaluation và deployment |

## 1. Cách đọc trạng thái

- **Baseline decided**: có nguồn quyết định hiện hữu trong `DECISION_LOG.md`, `AGENTS.md` hoặc hợp đồng chuyên ngành; chỉ có hiệu lực trong đúng phạm vi được ghi.
- **Proposed**: phương án kỹ thuật/chính sách để Owner xem xét, chưa được đưa vào runtime.
- **Pending Owner Decision**: cần Owner/đầu mối có chuyên môn trả lời trước khi triển khai phụ thuộc.
- Không có người ký, data source thật, license, consent/legal basis, PII approval, retention hoặc production audit sink nào được điền/giả định trong tài liệu này.

Tài liệu này bổ sung [PROMPT 25 Dataset Governance](PROMPT_25_DATASET_GOVERNANCE.md), cùng [Data Source Register template](../09_AI_ML/DATA_SOURCE_REGISTER_TEMPLATE.md), [Approval Checklist](../09_AI_ML/DATASET_APPROVAL_CHECKLIST.md), [Labeling Guideline](../09_AI_ML/LABELING_ADJUDICATION_GUIDELINE.md) và [Split Policy](../09_AI_ML/DATA_SPLIT_LEAKAGE_POLICY.md). Chỉ Owner mới được đổi trạng thái đề xuất thành Approved bằng quyết định có chủ thể và bằng chứng.

## 2. Quyết định/baseline đã có

| Chủ đề | Đã quyết định | Giới hạn |
|---|---|---|
| Category | Chính xác 11 category canonical theo `CLASSIFICATION_SPECIFICATION.md`; bài toán baseline single-label. | Không tạo/đổi label hoặc coi `NEEDS_REVIEW`/`INSUFFICIENT_INFORMATION` là category. |
| Database | Baseline có đúng 12 business tables; không tự thêm roles/permissions, dataset_versions hay audit_logs. | Mọi ngoại lệ cần Owner phê duyệt; mở rộng bảng cần ADR/migration review. |
| Dataset version | Mỗi row `datasets` là một version; `FROZEN` bất biến; thay đổi cần version mới. | Chưa quyết định approval có được kế thừa giữa các version (đề xuất: không). |
| Report/review | `reports.raw_content` bất biến; AI prediction và human review tách biệt; `prediction_reviews` append-only. | Có review hợp lệ không tự chứng minh quyền tái sử dụng cho ML. |
| Dataset permission | `dataset.manage` riêng, tập trung, ACTIVE + RECEIVER/ADMIN + UUID allow-list; allow-list rỗng deny-all. | Không phải quyền phê duyệt legal/privacy và không suy ra quyền training. |
| Training permission | `training.manage` riêng; allow-list rỗng deny-all. Enqueue hiện kiểm tra Dataset FROZEN + validation/snapshot. | Chưa có source approval gate; quyền hiện có không xác nhận Dataset được phép dùng. |
| Model permission | `model.manage` riêng với allow-list; approval hiện có kiểm tra EVALUATED, training/dataset/artifact/metrics theo registry. | Numeric threshold TBD; production permission policy còn Proposed. |
| Audit baseline | Audit tổng quát nằm ngoài 12 bảng; local JSONL chỉ là development sink. | Production provider, durability, access, retention và tamper evidence chưa chọn (TBD-012). |
| Synthetic test data | Có thể dùng fixture tổng hợp, đánh dấu `synthetic/test-only` để kiểm tra mechanics. | Không phải nguồn dữ liệu thật, rights approval hoặc bằng chứng model quality. |

Các baseline trên không phê duyệt nguồn dữ liệu thật, căn cứ xử lý, retention, người approve hoặc quyết định thu hồi.

### 2.1 Trường provenance hiện có và dữ liệu approval còn thiếu

Runtime hiện lưu CSV import receipt dưới `datasets.provenance_summary.csv_imports` với `import_id`, `idempotency_key`, `dataset_id`, `dataset_version`, `imported_by`, `imported_at`, `filename`, `file_sha256`, `encoding`, `total_rows`, `valid_rows`, `rejected_rows`, `imported_sample_count`, `source_type_counts`, `result`, `validation_result` và `format_version`; Dataset có snapshot fingerprint/validation riêng. Đây là import-operation metadata và technical integrity metadata, không phải approval record. Đặc biệt, receipt không bind tới từng `dataset_samples` row. Ngoài các trường kỹ thuật đó, schema/API hiện hành không có các trường sau để biểu diễn/kiểm chứng governance (đây là gap của runtime, không phải yêu cầu thêm toàn bộ cột vào schema):

| Nhóm | Trường/bằng chứng governance chưa được lưu hoặc ràng buộc trong runtime |
|---|---|
| Nguồn và quyền | source/provider key có thẩm quyền; data owner; source URL/hồ sơ kiểm soát; collection time/scope; license/rights identifier/version; allowed purpose cho research, training, evaluation, deployment; điều kiện derivative/weights/publication/external use |
| Notice/căn cứ xử lý | notice/consent/basis type và version; jurisdiction/purpose; opaque evidence reference; confirmation/withdrawal status và thời điểm hiệu lực |
| Privacy | PII/sensitive-data review status, reviewer principal, procedure/version, reviewed scope, finding/remediation status; anonymization/pseudonymization method/version và kết quả kiểm tra |
| Quyết định | approval state; submitter/reviewer/approver principal IDs và thẩm quyền; decision, timestamp, expiry; purpose; bounded reason code; separation-of-duties evidence |
| Approval scope/integrity | Dataset ID/version binding; source/batch manifest digest; exact sample/snapshot fingerprint; label schema/guideline version; split manifest digest; policy version; stale/reapproval status khi nội dung đổi |
| Lineage | per-sample source/batch/import receipt reference and checksum; current `dataset_samples` rows do not carry a CSV `import_id`, so `provenance_summary.csv_imports` cannot identify which receipt created a particular row |
| Retention/revocation | retention/deletion policy reference and dates; expiry/revocation event and actor; propagation decision for queued/running training, artifacts, registered/active models, backups and downstream copies |
| Audit | durable audit system-of-record reference and event delivery/retention evidence; local JSONL is development-only and is not a production record |

Không thêm các trường này vào API, JSON provenance hoặc DB bằng Prompt25A. Owner phải chốt data contract và data/schema path trước Prompt25B; hồ sơ chi tiết có PII/legal text nằm trong kho được kiểm soát, chỉ tham chiếu opaque từ hệ thống.

## 3. Quyết định còn chờ Project Owner

Mỗi mục cần câu trả lời và hồ sơ có thẩm quyền; `PENDING` là trạng thái an toàn trong khi chờ.

| ID | Cần Owner quyết định/cung cấp | Câu hỏi cần ký | Đề xuất để xem xét (không phải quyết định) | Trạng thái |
|---|---|---|---|---|
| P25-OD-01 | Nguồn, data owner/provider và quyền sử dụng | Nguồn/batch nào được phép xem xét? Ai có quyền cấp quyền? Quyền có bao gồm derivative, model weights, publication và external deployment không? | Ghi quyền riêng theo research, training, evaluation, deployment; không suy ra quyền từ nguồn công khai hoặc quyền truy cập report. | Pending Owner Decision |
| P25-OD-02 | Notice/consent/căn cứ xử lý | Ai thuộc Project Owner/privacy/legal xác nhận căn cứ phù hợp theo jurisdiction, mục đích và deployment context? Quyền rút lại được xử lý ra sao? | Chỉ lưu opaque hồ sơ tham chiếu; không sao chép consent/legal text có PII vào DB/log/Git. Không tự lựa chọn căn cứ. | Pending Owner Decision |
| P25-OD-03 | PII/sensitive data review | Phạm vi dữ liệu nào được review (text, ảnh, vị trí, metadata)? Ai review, phương pháp/tiêu chí nào? Khi nào phải loại bỏ/ẩn danh/giả danh? | Fail closed khi thiếu review; tối thiểu hóa dữ liệu và kiểm tra re-identification theo quy trình được duyệt. | Pending Owner Decision |
| P25-OD-04 | Retention, deletion và propagation | Thời hạn/trigger xóa cho source, row, upload, export, backup, artifact và model là gì? Xử lý legal hold/withdrawal ra sao? | Tạo retention schedule theo mục đích; không tự xóa hoặc giữ vô hạn trước khi owner chốt. | Pending Owner Decision |
| P25-OD-05 | Người có thẩm quyền approve/reject/revoke | Ai cấp/thu hồi quyền; ai review privacy; có cần separation of duties hoặc independent approver không? Cơ chế identity/MFA nào? | Tách người submit, privacy reviewer và final approver; không tự gán user/role. | Pending Owner Decision |
| P25-OD-06 | Audit system-of-record | Chọn kho nào làm append-only record có access control, durability, backup, retention, tamper evidence và delivery/retry? Ai được đọc? | Không dùng local JSONL làm production evidence; audit chỉ ghi IDs/digests/reason codes, không ghi raw content/PII/legal documents. | Pending Owner Decision |
| P25-OD-07 | Approval scope và version/fingerprint | Approval ràng buộc một source, batch hay toàn Dataset version? Chốt chính xác digest nào (sample, source manifest, label guideline, split manifest)? Child version có kế thừa không? | Bind theo Dataset ID/version + exact snapshot digests + mục đích; mọi content/provenance/split change tạo approval mới; child mặc định PENDING. | Pending Owner Decision |
| P25-OD-08 | Thu hồi/expiry/rejection | Khi quyền hết hạn/bị thu hồi hoặc PII finding xuất hiện, chặn request mới thế nào? Hủy queued/running run? Đình chỉ model đã train/active? Có phải xóa artifacts/models hay giữ forensic record? | Chặn enqueue/worker chưa chạy ngay; đánh giá run/artifact/model impact. Không tự động xóa model hoặc tiếp tục serving khi quyền không rõ; quyết định downstream cần Owner. | Pending Owner Decision |
| P25-OD-09 | Labeling/adjudication | Ai đủ tư cách annotator/adjudicator? Định nghĩa xử lý conflict, mức tin cậy, audit sampling và rubric nào? | Giữ unresolved sample ngoài approved snapshot; không ép `OTHER`, không dùng prediction AI như ground truth. | Pending Owner Decision |
| P25-OD-10 | Split/test set stewardship | Ai là test-set steward độc lập? Cho phép split method/ratio/seed, leakage group, test access và reuse ra sao? | Chọn method theo dữ liệu sau khi rights/privacy được chốt; không đặt tỷ lệ hay threshold số học trước. | Pending Owner Decision |
| P25-OD-11 | Schema/API path và legacy data | Chọn manual interim, extension trong 12 bảng hay chấp thuận bảng governance mới? Backfill/version cũ xử lý thế nào? | B: giữ 12 bảng nếu một manifest snapshot/version đủ; C: chuẩn hóa nếu cần nhiều source/approval history/per-row links. Cần ADR nếu thay baseline. | Pending Owner Decision |

### Phiếu quyết định của Owner

| Trường | Owner điền |
|---|---|
| Decision ID | `[P25-OD-xx]` |
| Quyết định và lựa chọn được duyệt | `[bắt buộc điền]` |
| Lý do, phạm vi, jurisdiction/mục đích | `[bắt buộc điền]` |
| Người quyết định và căn cứ thẩm quyền | `[Owner cung cấp; không điền tên giả]` |
| Privacy/legal/data owner reviewer (nếu áp dụng) | `[Owner cung cấp]` |
| Hồ sơ tham chiếu trong kho được kiểm soát | `[opaque reference; không đính kèm giấy tờ có PII]` |
| Ngày hiệu lực, review/expiry | `[Owner điền]` |
| Điều kiện/revocation/deletion | `[Owner điền]` |
| Approval signature/status | `PENDING` cho đến khi Owner xác nhận |

## 4. Backend Governance Contract — Proposed, chưa phải API/schema hiện hành

Contract dưới đây là nền tảng để thiết kế Prompt25B. Tên state/permission/fields và HTTP semantics chưa được thêm vào runtime. Cần đóng các quyết định P25-OD trước migration/API implementation.

### 4.1 Approval state và scope

- Governance approval là record riêng, không phải giá trị của `datasets.dataset_status`; không đổi DRAFT/VALIDATING/READY/FROZEN/ARCHIVED.
- State vocabulary đề xuất: `PENDING` (không có record cũng được diễn giải fail-closed như pending), `IN_REVIEW`, `APPROVED`, `REJECTED`, `REVOKED`, `EXPIRED`. Đây là từ vựng Proposed, chưa phải enum DB/API.
- Tách approval theo mục đích: `RESEARCH`, `TRAINING`, `EVALUATION`, `DEPLOYMENT`. Quyền cho một mục đích không cấp mục đích khác.
- Approval scope đề xuất gồm: `dataset_id`, `version_label`, exact `dataset_fingerprint`, source/batch manifest checksum, label schema + approved guideline version, split manifest checksum, purpose(s), thời điểm/expiry và policy version.
- Approval chỉ áp dụng đúng immutable version/digest. Thay đổi mẫu, nguồn, label, guideline, split hoặc manifest làm approval stale. Child version không tự kế thừa approval; phải review lại.
- `EVALUATION` phải chỉ rõ independent test split/snapshot và steward reference. Không được dùng train/validation làm test evidence.

### 4.2 Approval evidence references

Metadata tối thiểu đề xuất: opaque evidence reference, issuer/provider reference, license/rights code và allowed purpose, effective/expiry dates, reviewer/approver principal IDs, decision/time/reason code, PII-review procedure/version/status, retention policy reference và snapshot digests. Kho hồ sơ thật nằm ngoài Git/DB text field nếu chứa tài liệu hạn chế.

Không ghi raw consent, legal document, report text, attachment, location, PII, credential hoặc access token vào `provenance_summary`, API response/error hay audit. Hash/checksum chứng minh tính nhất quán byte, không chứng minh quyền hoặc consent.

### 4.3 Permission requirements

- `dataset.manage` tiếp tục giới hạn CRUD/validation/freeze theo policy hiện tại; không tự cấp quyền approve.
- `training.manage` tiếp tục cho enqueue/cancel/query theo policy hiện tại; không tự cấp quyền approve.
- Permission mới có tên dự kiến `dataset.governance.review` để submit/review/approve/reject/revoke chỉ được tạo sau khi Owner quyết định actor, allow-list/role, separation-of-duties và MFA. Không tạo role/permission table mặc định.
- Model approval/activation vẫn dùng `model.manage`; governance approval không thay thế registry approval hoặc ngưỡng chất lượng do Owner duyệt.

### 4.4 Training enqueue, worker và evaluation gate

1. **Enqueue:** ngoài quyền hiện hành, kiểm tra version đang FROZEN, validation/snapshot khớp, status `APPROVED` cho `TRAINING`, approval chưa hết hạn/thu hồi và manifest/fingerprint khớp. Không tạo run nếu gate fail. Không trả raw legal/privacy details trong lỗi.
2. **Worker claim/start:** kiểm tra lại approval và snapshot ngay trước execution; không tin quyết định chỉ kiểm tra lúc enqueue vì approval có thể bị thu hồi trong hàng đợi.
3. **Đang chạy:** nếu approval bị thu hồi trong lúc fit, xử lý theo P25-OD-08. Contract đề xuất yêu cầu worker dừng ở checkpoint hỗ trợ; scikit-learn fit không interruptible giữa chừng. Không thêm run state mới trước khi Owner duyệt.
4. **Evaluation:** chỉ dùng independent test snapshot có `EVALUATION` approval. Fit/tune/calibration chỉ dùng split riêng được policy duyệt; không mở test set để chọn threshold/calibrator.
5. **Model registry:** thiếu governance evaluation record thì giữ `EVALUATED`/pending owner decision; không approve/activate tự động. Khi policy/threshold chưa ký, không tự đặt numeric pass criteria.

### 4.5 Audit events

Event names đề xuất: `dataset.governance.submitted`, `dataset.governance.reviewed`, `dataset.governance.approved`, `dataset.governance.rejected`, `dataset.governance.revoked`, `dataset.governance.expired`, `training.dataset_gate_denied`, `training.dataset_gate_rechecked`. Event tối thiểu gồm actor, action, resource type/ID, timestamp, outcome, request ID, purpose, policy/version, snapshot digest, evidence reference ID và bounded reason code. Không lưu raw data/PII/legal content.

Production delivery chỉ được coi durable sau khi Owner chọn audit system-of-record, retention, read access, backup, tamper-evidence và failure/retry behavior. Local JSONL hiện tại không đáp ứng tiêu chí đó.

## 5. Thứ tự triển khai sau khi Owner quyết định

1. Owner điền/ký các P25-OD liên quan; trạng thái quyết định được đối chiếu với Decision Log.
2. Chọn data/schema path và ADR nếu vượt baseline; xác định legacy backfill, expiry/revocation và rollback.
3. Chốt API/OpenAPI contract, permission assignments, audit delivery, error semantics và migration.
4. Viết unit/API/PostgreSQL integration tests cho thiếu rights/PII review, stale digest, revoked/expired approval, authorization, enqueue/worker race, audit failure và legacy frozen rows.
5. Chỉ dùng fixture `synthetic/test-only` để kiểm tra mechanics; real-data evaluation/training cần nguồn thật được Owner phê duyệt riêng.

Cho tới bước 1 và bằng chứng có thẩm quyền, contract ở đây là Proposed; không được đánh dấu Dataset/model thật là Approved.
