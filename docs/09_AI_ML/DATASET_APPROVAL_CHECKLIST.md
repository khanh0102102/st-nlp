# DATASET APPROVAL CHECKLIST

| Thuộc tính | Giá trị |
|---|---|
| Trạng thái | Proposed — cần Project Owner/privacy và data owner phê duyệt |
| Phiên bản | 0.1 |
| Cập nhật | 2026-12-04 |

> Checklist là Proposed, chưa phải policy thực thi. Các quyết định chưa chốt được liệt kê tại [PROMPT 25 Owner Decisions](../10_PROJECT_GOVERNANCE/PROMPT_25_OWNER_DECISIONS.md). Không đánh dấu đạt nếu thiếu quyết định/ bằng chứng do Owner chỉ định.

Checklist này định nghĩa quyết định cần có trước khi một Dataset version được xem là được phép cho **một mục đích cụ thể**. `READY`/`FROZEN` là trạng thái kỹ thuật hiện có, không phải trạng thái legal/privacy approval. Dataset không hoàn tất checklist vẫn là `NOT APPROVED`; không dùng để train/evaluate/deploy theo quy trình đề xuất.

## A. Hồ sơ nguồn và quyền

- [ ] Có Data Source Register riêng cho từng nguồn và batch; chủ sở hữu, đơn vị cung cấp, người phê duyệt và người review được xác định.
- [ ] Có URL/hồ sơ tham chiếu, thời điểm/phương thức thu thập, khoảng thời gian, phạm vi và tiêu chí bao gồm/loại trừ.
- [ ] Người có thẩm quyền xác nhận quyền/giấy phép còn hiệu lực cho từng mục đích: nghiên cứu, training, evaluation, deployment.
- [ ] Hạn chế sử dụng, chia sẻ, công bố, vùng pháp lý, thời hạn và điều kiện chấm dứt đã được ghi nhận.
- [ ] Không suy diễn quyền từ “publicly available”, từ quyền truy cập report trong ST-NLP, từ CSV import receipt hoặc từ model license.

## B. Privacy, notice và bảo vệ dữ liệu

- [ ] Project Owner/privacy reviewer xác nhận notice/consent hoặc căn cứ xử lý phù hợp với deployment context và mục đích cụ thể.
- [ ] PII/sensitive-data review có người review, phạm vi, thời điểm và kết quả; `PENDING`/không rõ là blocker.
- [ ] Có quy trình loại bỏ/ẩn danh/giả danh; kiểm tra text, ảnh, vị trí và metadata theo đúng modality được xin phép.
- [ ] Đánh giá rủi ro tái nhận diện và xác nhận residual risk; không lưu raw content trong register/audit để chứng minh đã review.
- [ ] Có retention, deletion, access, backup, withdrawal và propagation plan tới Dataset, artifact, backup và model cần rà soát.

## C. Integrity, lineage và nhãn

- [ ] Schema/version, batch key, record count, checksum, transform/version và nguồn lưu được ghi nhận.
- [ ] Có per-row source reference giả danh/opaque đủ để truy về hồ sơ nguồn theo quyền; checksum batch không thay thế per-row mapping.
- [ ] Mọi report source có cặp report/review hợp lệ theo workflow; `reports.raw_content` bất biến và review là nhãn con người, không dùng nhãn AI như ground truth.
- [ ] Annotation guideline version đã được phê duyệt; người gán nhãn/adjudicator và xử lý nhãn mâu thuẫn có thể truy vết.
- [ ] Label dùng đúng 11 `category_code` canonical từ [CLASSIFICATION_SPECIFICATION](../01_REQUIREMENTS/CLASSIFICATION_SPECIFICATION.md); không thêm nhãn.
- [ ] Duplicate, near-duplicate, source/group/time leakage và split manifest đã được kiểm tra.
- [ ] Test set có người quản lý/phê duyệt độc lập, không tham gia tuning; hạn chế truy cập test set được thực hiện theo policy đã duyệt.

## D. Dataset snapshot và quyết định

- [ ] Dataset version đã validate và freeze; `dataset_fingerprint` gắn với đúng ID/version/samples/labels/splits/provenance.
- [ ] Approval xác nhận chính xác source manifest, Dataset fingerprint, label schema/guideline, split manifest và các mục đích được cấp.
- [ ] Người phê duyệt có thẩm quyền; ngày, expiry/review date, điều kiện, lý do và hồ sơ quyết định được ghi nhận.
- [ ] Mục đích được chọn rõ: `RESEARCH`, `TRAINING`, `EVALUATION`, `DEPLOYMENT`; không suy rộng từ mục đích này sang mục đích khác.
- [ ] Dataset/source thay đổi, fingerprint đổi, rights hết hạn/thu hồi, PII finding mới hoặc retention đạt hạn sẽ làm quyết định cần review lại.
- [ ] Owner chấp nhận cảnh báo, hạn chế và blocker; mọi blocker phải được xử lý hoặc được miễn trừ có chủ thể/thời hạn trước khi chấp nhận.

## Outcome

- **APPROVED for purpose(s):** chỉ khi toàn bộ mục bắt buộc được chứng minh và quyết định được lưu trong kênh có thẩm quyền.
- **REJECTED:** có quyền không phù hợp, PII risk không xử lý được, lineage/label không đáng tin hoặc test isolation bị vi phạm.
- **PENDING / NOT APPROVED:** thiếu câu trả lời, bằng chứng, approver, quyền, privacy review hoặc cơ chế lưu quyết định. Không được coi là được duyệt.
- **REVOKED / EXPIRED:** quyền bị thu hồi/hết hạn hoặc điều kiện bị vi phạm; dừng sử dụng cho mục đích liên quan và kích hoạt deletion/impact review.

Các trạng thái trên là từ vựng governance đề xuất, chưa phải enum trong API/Database. Xem [PROMPT 25](../10_PROJECT_GOVERNANCE/PROMPT_25_DATASET_GOVERNANCE.md) trước khi dùng trong hệ thống.
