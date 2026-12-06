# DATA SPLIT & LEAKAGE PREVENTION POLICY

| Thuộc tính | Giá trị |
|---|---|
| Trạng thái | Proposed — cần owner/data steward phê duyệt |
| Phiên bản | 0.1 |
| Cập nhật | 2026-12-04 |

> Chính sách split đang Proposed; chưa có tỷ lệ/seed hay steward được chỉ định. Quyết định về stewardship, test access và reuse đang chờ Owner tại P25-OD-10 trong [PROMPT 25 Owner Decisions](../10_PROJECT_GOVERNANCE/PROMPT_25_OWNER_DECISIONS.md).

## 1. Nguyên tắc

- Mọi split thuộc một Dataset version và manifest bất biến; giữ nguyên ba split hiện có `TRAIN`, `VALIDATION`, `TEST`.
- Không thay đổi 11 category hoặc labeling status hiện có. Chỉ sample `LABELED` đủ điều kiện mới vào các split theo validation hiện tại.
- Split phải được tạo trước mọi bước fit vocabulary, vectorizer, normalizer có tham số học, feature selection, resampling hoặc tuning.
- Không chọn split theo cách làm lộ test set vào phát triển model; test set phải do steward độc lập quản lý.
- Không đặt tỷ lệ, seed hoặc threshold chất lượng mặc định cho production trước khi owner xem kích thước/phân bố dữ liệu và phê duyệt.

## 2. Quy trình split

1. Chốt Dataset/source manifest và eligibility trước khi tạo split.
2. Chuẩn hóa để phát hiện exact duplicate bằng cùng preprocessing/fingerprint logic của hệ thống; xem xét near-duplicate và paraphrase bằng công cụ/quy trình đã duyệt.
3. Gom thành leakage group trước khi tách: cùng report/thread/sự kiện, cùng nguồn/batch khi cần, cùng nội dung template/near-duplicate, hoặc group khác có thể tạo correlated samples. Dùng opaque group key, không lưu identifier nhạy cảm trong log.
4. Chọn method phù hợp phân bố và thời gian (ví dụ group-stratified hoặc chronological holdout) rồi ghi lý do. Không để một group xuất hiện ở nhiều split.
5. Nếu stratification làm rò rỉ group hoặc không khả thi, ưu tiên giữ group nguyên vẹn và báo cáo class absence/limitation; không copy/nhân bản sample để lấp split.
6. Gắn duy nhất một split cho từng sample được chọn. Lưu method, seed, phiên bản code/tool, source/group rules, thời gian cutoff, split counts/distribution và checksum manifest.
7. Chỉ fit preprocessing/model trên TRAIN. Dùng VALIDATION để chọn/tune theo protocol. Mở TEST một lần cho evaluation đã đăng ký; mọi lần xem lại cần được ghi lý do và quản lý bởi test-set steward.
8. Ghi rõ mọi loại trừ và chuyển split trước khi freeze; Dataset FROZEN không được chỉnh sửa. Thay đổi tạo version mới và cần split review lại.

## 3. Leakage checks bắt buộc đề xuất

- Exact normalized-text fingerprint qua cả ba split và toàn bộ lineage liên quan.
- Near-duplicate / template / repeated boilerplate review theo quy trình có thể tái lập.
- Group overlap theo source, report/thread, event, user pseudonym, location/time buckets hoặc bất kỳ thuộc tính có thể tạo shortcut; chỉ sử dụng thuộc tính đó nếu quyền cho phép.
- Temporal leakage: không dùng thông tin phát sinh sau cutoff trong feature/label; xác định cách xử lý report sửa đổi và review đến muộn.
- Preprocessing leakage: vectorizer, vocabulary, imputation, feature selection và resampling chỉ fit trên TRAIN.
- Test exposure: xác nhận ai có quyền xem/ghi test set, các lần truy cập, quyết định không tuning bằng test metric.
- Dataset/model lineage: không để cùng sample/group lọt qua phiên bản Dataset cha/con vào hai split khác nhau trong cùng một experiment.

Fingerprint exact hiện có là cơ chế phát hiện duplicate chuẩn hóa trong một Dataset; không chứng minh phát hiện semantic duplicate, source/event group overlap, temporal leakage hoặc lineage across datasets. Freeze hiện xác thực điều kiện kỹ thuật và không phải chứng nhận split đã được owner duyệt.

## 4. Manifest tối thiểu đề xuất

`manifest_version`, Dataset ID/version/fingerprint, label schema/guideline version, method, seed (nếu có), cutoff/temporal scope, group key algorithm/version, duplicate review procedure/version, counts/distribution từng split, exclusions, code/container version, checksum, test steward và approval reference. Chỉ lưu group key giả danh/opaque; không lưu raw PII.

Tỷ lệ split, thời hạn giữ test set, quy tắc mở lại test set, near-duplicate threshold/tool, group fields hợp pháp và ngưỡng class coverage còn chờ owner phê duyệt.
