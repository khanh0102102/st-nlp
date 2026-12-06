# DATASET SPECIFICATION — ĐẶC TẢ DATASET

| Thuộc tính | Giá trị |
|---|---|
| Phiên bản | 1.0 |
| Trạng thái | Draft |
| Ngôn ngữ dữ liệu chính | Tiếng Việt |
| Bài toán | Phân loại văn bản thành 11 nhóm |

## 1. Mục tiêu

Quy định nguồn, cấu trúc, nhãn, chất lượng, version và cách chia dữ liệu để huấn luyện/đánh giá model có thể tái lập và không rò rỉ dữ liệu.

## 2. Phạm vi dữ liệu

Dữ liệu supervised chính là nội dung văn bản phản ánh và nhãn category được xác nhận theo guideline. Ảnh và tọa độ thuộc hệ thống phản ánh nhưng không tự động là feature của classifier văn bản trong baseline.

## 3. Nguồn dữ liệu

Nguồn có thể gồm:
- Dataset được chủ dự án cung cấp.
- Phản ánh đã được cán bộ kiểm duyệt và được phép tái sử dụng.
- Dữ liệu tạo thủ công/annotated phục vụ nghiên cứu.
- Nguồn công khai chỉ khi license/điều khoản cho phép.

Mỗi sample cần provenance: nguồn, thời điểm thu thập, phương thức, quyền sử dụng, trạng thái ẩn danh và người gán nhãn/duyệt nếu có. Không thu thập dữ liệu riêng tư vượt mục đích.

## 4. Danh mục 11 lớp

Nguồn chuẩn duy nhất của label schema là [CLASSIFICATION_SPECIFICATION](../01_REQUIREMENTS/CLASSIFICATION_SPECIFICATION.md). Bài toán baseline là single-label, đúng 11 lớp và dùng category_code ổn định:

| STT | category_code | Tên hiển thị |
|---:|---|---|
| 1 | ROAD_BRIDGE_INFRA_DAMAGE | Đường/Cầu/Hạ tầng hư hỏng |
| 2 | POWER_LIGHTING | Điện lực/Chiếu sáng |
| 3 | DRAINAGE_SEWER | Cống/Hố ga/Thoát nước |
| 4 | SIDEWALK_ROADWAY | Vỉa hè/Lòng đường |
| 5 | TREES_OBSTRUCTIONS | Cây xanh/Vật cản |
| 6 | TRAFFIC_SIGNS | Biển báo |
| 7 | TRAFFIC_ORGANIZATION | Tổ chức giao thông |
| 8 | TRAFFIC_LIGHTS | Đèn tín hiệu |
| 9 | WASTE_ENVIRONMENT | Rác thải/Vệ sinh môi trường |
| 10 | OBSTRUCTIVE_PARKING | Đỗ xe cản trở |
| 11 | OTHER | Khác |

Quy tắc:
- Không tự tạo, xóa hoặc đổi mã lớp. Mọi thay đổi label schema cần được duyệt và version hóa.
- OTHER là class hợp lệ cho phản ánh rõ nghĩa nhưng không thuộc 10 nhóm còn lại.
- UNLABELED, NEEDS_REVIEW và INSUFFICIENT_INFORMATION là labeling_status, không phải category. Sample chưa có nhãn có category_id NULL khi status cho phép.
- Ranh giới lớp dễ giao nhau phải theo guideline ở Classification Specification; trường hợp không thể xác định chắc chắn cần adjudication, không ép nhãn.
- Ảnh và tọa độ không mặc định là feature của text classifier baseline.

## 5. Cấu trúc sample logic

Một sample tối thiểu nên có:
- sample_id ổn định.
- text gốc hoặc reference an toàn đến text.
- category_id FK đến incident_categories hoặc labeling_status (UNLABELED/NEEDS_REVIEW/INSUFFICIENT_INFORMATION) nếu chưa có nhãn.
- dataset_id, trong đó mỗi hàng datasets đại diện một version cụ thể.
- source/provenance.
- labeling_status.
- created_at/updated_at.
- split (TRAIN/VALIDATION/TEST) nếu quản lý split ở sample.
- duplicate/fingerprint metadata nếu phù hợp.

Tên field vật lý phụ thuộc Data Dictionary đã duyệt.

## 6. Quy tắc gán nhãn

- Một sample phải gắn với một nhãn chính trong bài toán single-label, trừ khi SRS được đổi sang multi-label.
- Gán nhãn theo định nghĩa, không theo suy đoán về ý định người viết.
- Nếu thiếu thông tin/không thuộc 11 nhóm, cần trạng thái xử lý đã được định nghĩa; không ép nhãn.
- Trường hợp nhập nhằng cần adjudication.
- Lưu người gán nhãn, người duyệt và guideline version nếu quy trình hỗ trợ.
- Theo dõi label changes; không âm thầm ghi đè.

## 7. Chất lượng dữ liệu

Kiểm tra:
- Rỗng/null và text quá ngắn.
- Encoding/Unicode lỗi.
- Duplicate chính xác và duplicate gần đúng.
- Label không tồn tại hoặc không active.
- Mất cân bằng lớp.
- Text quá dài hoặc có nội dung không liên quan.
- PII/địa chỉ/số điện thoại cần xử lý theo policy.
- Nguồn và license không rõ.
- Train/test leakage.
- Label conflicts và sample chưa được kiểm duyệt.

## 8. Chia tập dữ liệu

- Tách train/validation/test trước các bước fit vectorizer/normalizer học tham số.
- Stratified split khi phù hợp với phân bố lớp.
- Cân nhắc group split theo nguồn/người gửi/thời gian để tránh nội dung gần giống rơi vào nhiều tập.
- Test set giữ độc lập, không dùng tune hyperparameters.
- Lưu seed, split ratio, split method và dataset version.
- Nếu có thời gian, tạo holdout theo thời gian để đo khả năng tổng quát hóa.

Tỷ lệ train/validation/test là TBD; cần dựa trên kích thước và phân bố dữ liệu.

## 9. Versioning

Dataset Version nên bất biến sau khi đóng băng. Mỗi version cần:
- ID/version label.
- số lượng sample tổng và theo lớp.
- label schema version.
- split config/seed.
- validation report.
- provenance summary.
- checksum/fingerprint nếu áp dụng.
- người tạo và thời điểm freeze.

Chỉnh sửa tạo version mới thay vì thay đổi âm thầm dữ liệu đã dùng trong training run.

## 10. Privacy và retention

- Ẩn danh hoặc loại bỏ thông tin định danh không cần cho bài toán.
- Giữ quyền truy cập giới hạn.
- Không export raw report sang nơi khác nếu chưa có phê duyệt.
- Có retention/deletion policy.
- Dữ liệu test mẫu không chứa PII.
- Có cách xử lý yêu cầu xóa dữ liệu nguồn và ảnh hưởng tới dataset/model cần được xác định.

## 11. Dataset acceptance criteria

Dataset chỉ được đánh dấu Ready khi:
- Có label schema version.
- Samples hợp lệ theo schema.
- Không còn label không xác định ngoài policy.
- Duplicate và leakage đã được kiểm tra.
- Có phân bố lớp và báo cáo chất lượng.
- Provenance/quyền sử dụng được xác nhận.
- Split đã được tạo và lưu.
- Các cảnh báo được chấp thuận hoặc xử lý.


## 12. Mapping với Database 12 bảng

Mỗi sample được lưu trong dataset_samples và liên kết datasets.id (một hàng là một version), incident_categories.id nếu đã có nhãn, source_report_id/source_review_id nếu lấy từ phản ánh đã được phép tái sử dụng. Nội dung text_content là snapshot có provenance và phải tuân thủ privacy/retention. Version FROZEN không được sửa; thay đổi tạo version datasets mới.

Training_runs phải tham chiếu đúng datasets.id của version đã validate/freeze theo policy. Lưu label_schema_version, split config, seed và class distribution để tái lập.


## 13. Quyền truy cập Dataset Management

Endpoint quản lý Dataset yêu cầu permission dataset.manage tại Backend. Chỉ principal ACTIVE có role RECEIVER hoặc ADMIN và UUID được khai báo trong DATASET_MANAGER_USER_IDS_CSV mới được phép thao tác. Allow-list rỗng là deny-all. Giá trị account_status không ACTIVE (SUSPENDED/DISABLED trong catalog hiện tại) bị từ chối; không có literal INACTIVE trong database enum. Không có quyền ngầm định cho mọi ADMIN hoặc RECEIVER. Quyền này chỉ bao phủ Dataset/DatasetSample CRUD, validation và freeze/version; training/model governance sử dụng permissions riêng.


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

Việc CI xanh xác minh API/validation mechanics trên PostgreSQL fixtures, không chứng minh đã có Dataset thật được chủ dự án duyệt, provenance/license đã được xác minh, hoặc mô hình đạt chất lượng nghiệp vụ.


## 14. CSV import contract và provenance (Prompt 18)

CSV import thêm dữ liệu vào một Dataset version hiện có; không tạo Dataset/version mới, không tự gán nhãn, không chuyển split và không thay thế Dataset CRUD/validation của Prompt 17.

### 14.1. Header và encoding

text_content là header bắt buộc. Các header tùy chọn, nếu có, phải dùng đúng tên và đúng chữ hoa/thường:

| Header CSV | Ánh xạ DatasetSample | Quy tắc |
|---|---|---|
| text_content | text_content | Bắt buộc; không rỗng/whitespace-only; tối đa theo cấu hình (mặc định 20.000 ký tự) |
| category_code | Tra incident_categories.category_code rồi lưu category_id | Chỉ category active; không nhận category_id từ CSV |
| split | split | Chỉ TRAIN, VALIDATION, TEST; không tự phân chia |
| labeling_status | labeling_status | LABELED, UNLABELED, NEEDS_REVIEW, INSUFFICIENT_INFORMATION |
| source_type | source_type | Tối đa 40 ký tự; mặc định CSV_IMPORT nếu thiếu/rỗng |
| source_report_id | source_report_id | UUID; phải đi cùng source_review_id |
| source_review_id | source_review_id | UUID; phải đi cùng source_report_id |
| label_guideline_version | label_guideline_version | Tối đa 40 ký tự; được lưu nguyên giá trị, không tự xác nhận guideline đã được phê duyệt |

Không hỗ trợ header khác, header trùng, header rỗng hoặc header thiếu trường bắt buộc; tổng số cột tối đa 8. CSV dùng dấu phẩy, tuân theo quoting của CSV reader; mỗi record phải có số cột khớp header. Hệ thống chỉ hỗ trợ UTF-8 và UTF-8 có BOM; không tự đoán encoding.

Giá trị null của trường tùy chọn: ô trống hoặc đúng chuỗi \N. Ô chỉ có whitespace được xem là null. Giá trị không rỗng của category/status/split/source identifiers không được trim hoặc sửa tự động; giá trị khác quy ước bị từ chối. text_content được xử lý theo semantics đã có của DatasetSample API (trim whitespace biên trước khi lưu/fingerprint). Dòng vật lý trống được bỏ qua; dòng record sai số cột bị báo lỗi theo dòng.

### 14.2. Quy tắc label, split và provenance nguồn

- Nếu labeling_status bị bỏ trống: dùng đúng quy tắc Prompt 17 — có category active thì LABELED; không có category thì UNLABELED.
- LABELED bắt buộc có category active và split. Các trạng thái không phải LABELED không được có category và không được gán split; không tự đổi split hoặc nhãn.
- Category code được tra chính xác trong catalog active gồm 11 mã chuẩn. Không đoán category.
- source_report_id và source_review_id phải cùng được cung cấp hoặc cùng null. Khi có cả hai, Backend tái sử dụng validation của Prompt 17: report/review phải tồn tại, review phải thuộc report, selected category của review phải khớp category sample, và text phải bằng reports.raw_content bất biến. Mọi sai lệch bị báo theo dòng/cột.
- Fingerprint dùng duy nhất app.ml.preprocessing.text_fingerprint / normalize_text hiện hữu. Duplicate giữa file hoặc với sample trong cùng Dataset bị từ chối, không xóa âm thầm.
- Các kiểm tra này không xác nhận license, consent, quyền tái sử dụng, PII/anonymization hoặc chất lượng adjudication. TBD-010 phải được giải quyết trước khi dùng dữ liệu thật hoặc huấn luyện.

### 14.3. Giới hạn và giao thức preview/import

Mặc định: file tối đa 5 MiB, tối đa 10.000 data records, text_content tối đa 20.000 ký tự, preview tối đa 20 dòng, preview token sống 30 phút. Các giới hạn được cấu hình qua DATASET_CSV_* và được kiểm tra tại Backend. File phải có extension .csv, payload phải là UTF-8 CSV hợp lệ và không chứa NUL/control character không hỗ trợ. MIME do client khai báo không được xem là bằng chứng nội dung. Ô CSV được xử lý như text; không thực thi công thức/macro.

1. Chọn Dataset DRAFT/READY/VALIDATING và file.
2. Preview chỉ parse/validate, không insert sample. Lỗi trả line_number, column, code, message; API trả tối đa 500 lỗi đầu và tổng số lỗi.
3. Chỉ confirm khi preview không có dòng bị từ chối. Confirm yêu cầu upload lại cùng byte file và signed token.
4. Token HMAC gắn với user, Dataset ID/version, label schema, SHA-256 file và row count; hết hạn hoặc file/version/user khác trả 409.
5. Confirm khóa hàng Dataset trước (cùng lock order Dataset → DatasetSample Prompt 17), kiểm tra frozen state, chạy lại toàn bộ validation và commit tất cả sample + statistics + invalidate READY + import receipt trong một transaction. Bất kỳ lỗi nào rollback toàn bộ.
6. Retry cùng file/Dataset dùng idempotency key từ Dataset ID + file SHA-256. Receipt đã tồn tại được trả lại; request đồng thời được tuần tự hóa bằng parent Dataset row lock.

Import vào Dataset READY làm Dataset quay về DRAFT; cần validate lại trước freeze. Dataset FROZEN/ARCHIVED không nhận import. HTTP request được giới hạn cho file nhỏ theo cấu hình; file lớn hơn cần quyết định worker/orchestration có durable queue riêng, không dùng BackgroundTasks và không nằm trong Prompt 18.

### 14.4. Receipt và giới hạn provenance hiện tại

Không có schema migration, import-history table hay cột mới. Receipt của import thành công được thêm vào datasets.provenance_summary.csv_imports (giữ tối đa 100 receipt gần nhất), gồm import ID, idempotency key, người import, thời gian, Dataset/version, filename, encoding, file SHA-256, tổng/hợp lệ/từ chối, số sample ghi nhận, phân bố source_type và kết quả commit. dataset_samples vẫn giữ các provenance field sẵn có.

Receipt không tạo liên kết import_id trên từng DatasetSample vì schema hiện tại không có cột này; không thể chứng minh một sample riêng thuộc receipt nào chỉ từ row sample. Preview/reject events đi qua audit JSONL local hiện hữu, không phải durable production audit; không có lịch sử từ chối bền vững sau khi log local bị mất. Không lưu file CSV trong public/permanent storage; chỉ lưu receipt metadata và SHA-256. Nếu cần truy xuất file gốc, per-row import_id, retention bền vững hay rejected-import history, cần quyết định/phê duyệt riêng và đánh giá schema/audit sink, không tự thêm bảng thứ 13.

CSV import không đánh dấu sample/Dataset là approved. Dataset acceptance vẫn cần provenance/quyền sử dụng được con người xác nhận theo Dataset Specification và TBD-010.

## 15. Governance gate — Proposed, chưa được triển khai

Dataset phải có bằng chứng quyền sử dụng và privacy review được người có thẩm quyền xác nhận riêng cho từng mục đích trước khi được xem là eligible cho research, training, evaluation hoặc deployment. Trạng thái kỹ thuật `READY`/`FROZEN` không phải approval. Dataset thiếu approval được xem là `NOT APPROVED/PENDING` theo quy trình đề xuất, kể cả khi validate/freeze thành công.

Register/checklist/guideline/split policy, quyết định chờ Owner và backend contract đề xuất được ghi tại [PROMPT 25 — Dataset Governance](../10_PROJECT_GOVERNANCE/PROMPT_25_DATASET_GOVERNANCE.md) và [PROMPT 25 — Owner Decisions](../10_PROJECT_GOVERNANCE/PROMPT_25_OWNER_DECISIONS.md). Các tài liệu đang Proposed/Draft; code hiện chưa chặn Training Run dựa trên quyền/consent/PII approval. Chưa có nguồn dữ liệu thật nào được phê duyệt hoặc dùng trong CI. Không nhập dữ liệu thật hay tuyên bố có approval cho đến khi Project Owner/privacy/data owner cung cấp và duyệt bằng chứng.

Gate machine-enforceable cần policy, approver authorization, approval snapshot/expiry/revocation, per-row lineage và audit retention được chốt trước. Không thay đổi enum Dataset, schema 12 bảng hay API trong tài liệu này; các lựa chọn và impact đang chờ quyết định owner.
