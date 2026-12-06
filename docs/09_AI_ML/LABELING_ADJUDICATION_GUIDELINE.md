# LABELING & ADJUDICATION GUIDELINE

| Thuộc tính | Giá trị |
|---|---|
| Trạng thái | Proposed — chờ nghiệp vụ phê duyệt |
| Phiên bản guideline | 0.1 (draft) |
| Cập nhật | 2026-12-04 |

> Hướng dẫn gán nhãn đang Proposed. Tư cách annotator/adjudicator, rubric, ngưỡng tin cậy và quy trình xử lý bất đồng cần Owner/data steward phê duyệt; xem P25-OD-09 trong [PROMPT 25 Owner Decisions](../10_PROJECT_GOVERNANCE/PROMPT_25_OWNER_DECISIONS.md) trước khi dùng làm policy.
| Label schema | 1.0 — tham chiếu nguồn chuẩn 11 category |

## 1. Phạm vi và nguồn nhãn

Guideline này đề xuất quy trình cho Dataset supervised đơn nhãn ST-NLP. Tên, thứ tự, mã và định nghĩa 11 lớp chỉ lấy từ [CLASSIFICATION_SPECIFICATION](../01_REQUIREMENTS/CLASSIFICATION_SPECIFICATION.md). Tài liệu này không tạo category mới và không thay quyết định cuối cùng của Project Owner.

Với report ST-NLP, chỉ `prediction_reviews.selected_category_id` do cán bộ chọn/xác nhận mới có thể làm candidate label khi nguồn và quyền tái sử dụng đã được duyệt. `predictions.category_id` là output AI, không phải nhãn ground truth. Không đổi `reports.raw_content`; sample nếu được phép phải giữ source reference và review reference.

## 2. Quy trình gán nhãn đề xuất

1. **Sàng lọc eligibility:** kiểm tra nguồn, quyền/mục đích, PII review và phạm vi. Sample không qua bước này không được đưa vào labeling pool.
2. **Ẩn danh trước khi gán nhãn:** loại/che identifier không cần thiết theo privacy procedure đã được phê duyệt. Annotator chỉ thấy dữ liệu tối thiểu cần cho quyết định.
3. **Gán nhãn độc lập:** mỗi annotator áp dụng cùng phiên bản guideline, chọn một category canonical hoặc trạng thái hiện có `NEEDS_REVIEW`, `INSUFFICIENT_INFORMATION`, `UNLABELED` khi chưa đủ căn cứ. Không ép thành `OTHER`.
4. **Ghi lý do có cấu trúc:** lưu mã/rationale ngắn không chứa PII thừa; phân biệt nội dung report với inference/ý kiến cá nhân của annotator.
5. **Đối chiếu:** so nhãn độc lập. Mọi bất đồng về category, tình trạng đủ thông tin hoặc vấn đề chính phải được chuyển adjudication; không tự chọn theo đa số khi chưa được owner duyệt cách xử lý.
6. **Adjudication:** reviewer đủ thẩm quyền xem lại guideline và nguồn được phép, ghi kết quả, lý do, người/phiên bản guideline và thời gian. Nếu không thể quyết định đáng tin cậy, giữ trạng thái cần review/thiếu thông tin theo contract hiện có.
7. **Review mẫu:** kiểm tra ngẫu nhiên/stratified theo nguồn, lớp, annotator và thời gian theo sampling plan do owner phê duyệt. Không tự đặt quality threshold.
8. **Versioning:** sửa nhãn tạo sample/dataset version theo cơ chế đã duyệt; không sửa âm thầm sample thuộc Dataset FROZEN hoặc Training Run đã tham chiếu.

## 3. Xử lý ranh giới nhãn

- Dùng phạm vi và ví dụ trong Classification Specification; ưu tiên vấn đề chính được người báo cáo nêu rõ, không suy luận ý định.
- Các cặp/nhóm giao nhau được nêu trong nguồn chuẩn (hư hỏng hạ tầng/vỉa hè; cây/vật cản và đỗ xe; biển báo/tổ chức giao thông/đèn tín hiệu) phải escalated nếu thiếu quy tắc đã được nghiệp vụ duyệt.
- Phản ánh hợp lệ ngoài 10 nhóm mới dùng `OTHER`; input mơ hồ, invalid hoặc lỗi inference không phải `OTHER`.
- Nếu có nhiều vấn đề, quyết định chọn vấn đề chính/đồng hiện phải tuân theo adjudication policy đã được owner duyệt; guideline draft này không tuyên bố giải quyết thay nghiệp vụ các tình huống chưa rõ.

## 4. Độ tin cậy và mâu thuẫn

Độ tin cậy của nhãn là đánh giá quy trình của annotator/reviewer, không phải model confidence. Cách lưu mức tin cậy, thang đo, cách tính inter-annotator agreement và ngưỡng chấp nhận đều TBD và không được tự đặt số. Báo cáo bất đồng theo category/source/annotator khi dữ liệu được phép; không gộp thành số liệu xác nhận chất lượng nếu chưa có sampling/threshold approval.

Mỗi quyết định cần gắn sample reference giả danh, annotator/reviewer principal, guideline version, timestamp UTC, kết quả, conflict code và rationale tối thiểu. Không ghi text report, PII hoặc consent content vào audit log.

## 5. Approval gate và test plan đề xuất

Trước khi Dataset được xem là phù hợp để train/evaluate, annotation policy, reviewer qualification, xử lý bất đồng, confidence rubric, sampling plan và test-set stewardship cần được owner phê duyệt. Các case tự động cần có sau khi gate được duyệt: guideline thiếu/không hợp lệ; sample thiếu adjudication; AI label bị dùng thay human review; sample conflict unresolved; stale guideline version; một source bị rights review pending. Hiện chưa có các test approval này được triển khai hoặc chạy vì API/schema enforcement chưa được phê duyệt.
