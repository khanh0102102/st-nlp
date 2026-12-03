# ADR-0006: PostgreSQL queue cho Training Run

| Thuộc tính | Giá trị |
|---|---|
| Trạng thái | Proposed — triển khai theo PROMPT20, chờ owner review |
| Ngày | 2026-12-03 |
| Phạm vi | Local/development orchestration của Training Run |

## Bối cảnh

Training hiện chạy đồng bộ qua CLI, trong khi `training_runs` đã có trạng thái `QUEUED` và database là PostgreSQL. API cần persist yêu cầu nhanh, worker tách process cần claim an toàn và có thể phục hồi sau crash. Baseline giữ đúng 12 bảng nghiệp vụ và ADR-0005 giữ ML dependencies khỏi API image.

## Quyết định đề xuất

- Dùng `training_runs` làm hàng đợi; claim trong transaction với `SELECT ... FOR UPDATE SKIP LOCKED`.
- Lưu idempotency key theo principal, snapshot SHA-256, attempt, thời điểm retry, worker/lease, progress và cancellation metadata trên cùng bảng; không tạo queue table hoặc broker.
- Chạy worker service riêng từ `ml-training` image trong Compose profile `training`. Worker heartbeat gia hạn lease; lease hết hạn được reclaim với retry giới hạn và backoff.
- API và CLI dùng cùng permission `training.manage`, enqueue, validation và execution service. API không fit model.
- Dataset snapshot được tạo từ metadata version/schema/split cùng sample ID, normalized text fingerprint, label và split theo thứ tự ID; worker tính lại trước fit.
- Artifacts được ghi tạm rồi promote atomically; ModelVersion chỉ được tạo ở `EVALUATED`.

## Hệ quả và giới hạn

- API runtime không cài PyTorch; worker dùng shared artifact volume hiện có.
- Cancellation của tác vụ đang fit được ghi nhận và áp dụng ở checkpoint an toàn; fit scikit-learn hiện là một stage không thể ngắt tức thời.
- Audit hiện dùng JSONL local như ADR-0004 đã ghi nhận; đây không phải audit sink production bền vững.
- Worker/retry/lease được kiểm chứng trên PostgreSQL Docker CI trước khi ADR chuyển Approved. Scale đa host, production retention, timeout hard-kill và audit provider vẫn cần quyết định vận hành riêng.
