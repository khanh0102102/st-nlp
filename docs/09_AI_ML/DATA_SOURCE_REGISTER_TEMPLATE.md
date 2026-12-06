# DATA SOURCE REGISTER — TEMPLATE

| Thuộc tính | Giá trị |
|---|---|
| Trạng thái | Draft — biểu mẫu; không phải phê duyệt pháp lý |
| Phiên bản biểu mẫu | 0.1 |
| Cập nhật | 2026-12-04 |
| Chủ sở hữu biểu mẫu | TBD — Project Owner |

> Biểu mẫu đang ở trạng thái Draft. Các lựa chọn về rights, căn cứ xử lý, approver, retention, audit system-of-record và phạm vi approval phải theo [PROMPT 25 Owner Decisions](../10_PROJECT_GOVERNANCE/PROMPT_25_OWNER_DECISIONS.md); không xem việc điền biểu mẫu là phê duyệt.

## Hướng dẫn sử dụng

Tạo một bản ghi cho từng nguồn và từng mục đích sử dụng. Không nhập nội dung phản ánh, thông tin định danh, bản consent có PII, credential, token hoặc bản sao dữ liệu độc quyền vào repository. Dùng mã tham chiếu tới kho hồ sơ được kiểm soát. Trường chưa biết ghi `PENDING`; không suy đoán hoặc điền `APPROVED` để vượt cổng.

Bản ghi này chỉ là đầu vào review. Việc hoàn thành biểu mẫu hoặc có checksum **không** đồng nghĩa nguồn đã được duyệt. Người phê duyệt phải xác nhận bằng văn bản ở hệ thống lưu hồ sơ được Project Owner chỉ định.

## Biểu mẫu nguồn

| Trường | Giá trị cần điền |
|---|---|
| Source key ổn định | `[OWNER ASSIGNED — không chứa PII]` |
| Dataset logic/version dự kiến | `[dataset_name] / [version_label]` |
| Chủ sở hữu dữ liệu | `[đơn vị/người chịu trách nhiệm]` |
| Đơn vị cung cấp và đầu mối | `[đơn vị; chức năng/đầu mối, không ghi thông tin cá nhân thừa]` |
| Người có thẩm quyền phê duyệt nguồn | `[principal hoặc hồ sơ phê duyệt]` |
| Người review governance độc lập | `[principal; không tự duyệt nguồn do mình cung cấp nếu owner yêu cầu separation of duties]` |
| Nguồn/hồ sơ tham chiếu | `[URL hoặc ID hồ sơ trong kho có kiểm soát; không đưa file nguồn vào Git]` |
| Phương thức và thời điểm thu thập | `[phương thức; collected_at ISO-8601 UTC]` |
| Phạm vi và khoảng thời gian | `[địa bàn/phạm vi, từ–đến, tiêu chí bao gồm/loại trừ]` |
| Mục đích xin phép | `[nghiên cứu / training / evaluation / deployment; xét riêng từng mục đích]` |
| Giấy phép/quyền sử dụng | `[tên, phiên bản, URL/ID hồ sơ, chủ thể cấp, ngày hiệu lực/hết hạn, điều kiện]` |
| Ma trận mục đích được cấp | `research: [PENDING]; training: [PENDING]; evaluation: [PENDING]; deployment: [PENDING]` |
| Hạn chế/chuyển giao/công bố | `[điều kiện, lãnh thổ, bên nhận, cấm tái phân phối]` |
| Notice/consent/căn cứ xử lý | `[Project Owner/privacy reviewer xác nhận; ID tham chiếu hồ sơ; không sao chép form]` |
| PII/sensitive data review | `[PENDING / PASS / REJECTED; reviewer; thời điểm; phạm vi kiểm tra]` |
| Phương pháp giảm thiểu | `[loại bỏ/ẩn danh/giả danh; trường xử lý; kiểm tra tái nhận diện; version quy trình]` |
| Review nội dung còn sót/rủi ro | `[kết quả và người chịu trách nhiệm]` |
| Retention/deletion/access | `[thời hạn; trigger xóa; người được truy cập; xử lý bản sao/backup/model; chủ policy]` |
| Schema/format/version | `[schema ID/version, encoding, mapping sang fields]` |
| Batch | `[batch key; collected_at; record count; transform version]` |
| Checksum | `[SHA-256 của đúng artifact/batch đã nhận; vị trí lưu; không coi hash là quyền sử dụng]` |
| Per-record lineage | `[external record key giả danh/opaque; cách map tới batch; không đưa raw identifier/PII]` |
| Quy trình gán nhãn | `[guideline version; annotator qualification; số vòng review]` |
| Adjudication và mâu thuẫn | `[người giải quyết; quy tắc; hồ sơ tham chiếu; độ tin cậy/abstain]` |
| Label schema | `1.0 — đúng 11 category theo CLASSIFICATION_SPECIFICATION.md` |
| Split/leakage controls | `[group/time/source key; duplicate checks; split manifest/checksum]` |
| Người phê duyệt test set độc lập | `[principal/đơn vị; xác nhận không tham gia tuning]` |
| Quyết định và mục đích được duyệt | `[PENDING / APPROVED / REJECTED / REVOKED; purpose; ngày; expiry; hồ sơ]` |
| Snapshot được duyệt | `[dataset fingerprint + source manifest checksum; chỉ được điền sau khi có implementation/owner approval]` |

## Ví dụ cấu trúc metadata tổng hợp

Ví dụ sau chỉ minh họa hình dạng biểu mẫu, không đại diện nguồn thật, không có quyền sử dụng và không được import/train/evaluate.

```yaml
synthetic_test_only: true
source_key: SYNTHETIC_SOURCE_001
owner: "SYNTHETIC — no real provider"
reference: "https://example.invalid/synthetic-source-001"
collected_at: "2000-01-01T00:00:00Z"
scope: "SYNTHETIC EXAMPLE ONLY"
rights:
  research: PENDING
  training: PENDING
  evaluation: PENDING
  deployment: PENDING
pii_review: PENDING
retention_policy_ref: PENDING
batch:
  key: SYNTHETIC_BATCH_001
  sha256: "0000000000000000000000000000000000000000000000000000000000000000"
approval: PENDING
```

Checksum 0 ở ví dụ là placeholder tổng hợp, không phải checksum của file thật.

## Quyết định cần lưu

Lưu người quyết định, thẩm quyền, thời điểm UTC, mục đích cụ thể, phạm vi/checksum được xét, điều kiện/hạn sử dụng, lý do từ chối/thu hồi và tham chiếu hồ sơ. Không lưu nội dung dữ liệu hoặc consent/PII vào audit event. Xem [PROMPT 25 — Dataset Governance](../10_PROJECT_GOVERNANCE/PROMPT_25_DATASET_GOVERNANCE.md) để biết giới hạn enforcement hiện tại.
