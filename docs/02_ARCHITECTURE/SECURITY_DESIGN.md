# SECURITY DESIGN — THIẾT KẾ BẢO MẬT

| Thuộc tính | Giá trị |
|---|---|
| Phiên bản | 1.0 |
| Trạng thái | Baseline security design — cần rà soát trước production |

## 1. Mục tiêu bảo mật

Bảo vệ tài khoản, nội dung phản ánh, ảnh, vị trí, dữ liệu huấn luyện và model artifact. Đảm bảo đúng người, đúng vai trò, đúng mục đích được truy cập; mọi thao tác nhạy cảm có thể truy vết.

## 2. Tài sản cần bảo vệ

- Google identity subject, email và profile fields.
- Session/access/refresh token.
- Nội dung phản ánh, ảnh và tọa độ.
- Nhãn AI, confidence và lịch sử review.
- Dataset, sample, label và metadata nguồn.
- Training config, metrics, artifact và model version.
- Secret cấu hình, database credential, storage key và OAuth secret.
- Audit log và backup.

## 3. Phân loại dữ liệu

| Nhóm | Ví dụ | Chính sách cơ bản |
|---|---|---|
| Public | Nội dung tài liệu công khai, danh mục công khai | Có thể công bố theo phê duyệt |
| Internal | Metrics tổng hợp nội bộ, cấu hình không nhạy cảm | Chỉ người có quyền |
| Confidential | Phản ánh chưa công khai, ảnh, vị trí, thông tin tài khoản | Truy cập giới hạn, audit |
| Secret | Password, token, API key, private key | Secret manager/env, không log/Git |

Phân loại cuối cùng và thời hạn lưu trữ cần đối chiếu chính sách tổ chức/pháp luật liên quan.

## 4. Authentication

### Người dân
- Dùng Google OAuth/OIDC theo flow an toàn, ưu tiên Authorization Code Flow với PKCE khi phù hợp client.
- Backend xác minh issuer, audience, signature, expiry, state/nonce và redirect URI.
- Liên kết tài khoản bằng provider subject ổn định, không chỉ dựa vào email có thể thay đổi.
- Không nhận user ID từ client làm bằng chứng danh tính.
- Session cookie nếu chọn phải có HttpOnly, Secure và SameSite thích hợp; nếu dùng bearer token phải có chiến lược lưu trữ/refresh an toàn.

### Cán bộ/quản trị
- Phương thức xác thực và cấp tài khoản còn TBD.
- Không mặc định mọi tài khoản Google đều có quyền Admin.
- Tài khoản quản trị cần kiểm soát cấp quyền, thu hồi và có thể yêu cầu MFA theo môi trường.

## 5. Authorization và RBAC

Role gợi ý: Citizen, Moderator, Administrator, AI_Data_Manager. Role chỉ là nhóm quyền; policy cần kiểm tra action + resource + ownership + trạng thái.

Ví dụ:
- Citizen: xem/sửa hồ sơ cho phép; tạo report; đọc report thuộc chính mình.
- Moderator: xem report trong phạm vi được giao; review label; cập nhật trạng thái được phép.
- Administrator: quản trị account/role/config được phê duyệt.
- AI_Data_Manager: quản lý dataset/training/metrics/model.
- Quyền kích hoạt model production có thể là permission tách riêng.

Nguyên tắc:
- Deny by default.
- Least privilege.
- Kiểm tra tại mọi endpoint/service.
- Tránh IDOR bằng ownership/scope query.
- Không cho phép nâng quyền bằng field do client gửi.
- Thu hồi quyền có hiệu lực trong thời gian hợp lý.

## 6. Bảo vệ API và phiên

- HTTPS bắt buộc ngoài local.
- CORS allowlist theo origin được cấu hình.
- CSRF protection khi auth dùng cookie.
- Rate limit cho login, upload và endpoint có chi phí.
- Validate request bằng schema; giới hạn kích thước body.
- Không trả stack trace, SQL hoặc internal path.
- Dùng correlation ID nhưng không nhận giá trị tùy ý nguy hiểm từ client.
- Timeout và retry giới hạn cho external provider.
- Không lưu token trong localStorage nếu lựa chọn kiến trúc có thể tránh.

## 7. Upload và file storage

Attachment baseline dùng multipart proxy qua Backend và private local volume `uploads_data` chỉ được mount vào API container. Volume không public, không mount vào web container và không phục vụ qua StaticFiles. API storage directory/file permission là 0700/0600.

- Allowlist JPEG/PNG/WebP; xác minh magic bytes, extension khớp signature, file size 1 byte đến 10 MiB, tối đa 5 ảnh/report.
- Storage key random 32-char hex; PostgreSQL check constraint chặn key ngoài allow-list, checksum SHA-256 sai định dạng và file vượt 10 MiB. Client filename chỉ là display metadata, không tham gia tạo path.
- API mở file với no-follow, chỉ chấp nhận regular file, so sánh size và SHA-256 với metadata trước download; response là private/no-store và nosniff.
- Citizen phải có role CITIZEN và ownership của report cho upload/download/delete. Staff download yêu cầu permission `report.attachment.download` từ policy tập trung; baseline map permission này cho RECEIVER/ADMIN. Không có staff upload/delete route.
- Upload đồng thời được tuần tự hóa bằng row lock trên report trong PostgreSQL. Nếu metadata commit thất bại, backend rollback và xóa file vừa ghi.
- Delete staging dùng tombstone; DB rollback thì restore file. Tombstone được phục hồi hoặc dọn theo trạng thái metadata sau crash. Metadata có file bị mất được dọn khi download phát hiện trạng thái này.
- Không expose storage key, filesystem path hoặc public URL. File upload không được gắn StaticFiles hoặc public web route.
- Magic bytes, extension và checksum chỉ xác minh format/integrity cơ bản; không phải malware scan, không chứng minh nội dung an toàn và không chặn toàn bộ file polyglot.

Chưa chọn malware-scanning provider, production object storage hay signed-upload service. Các lựa chọn này cần ADR riêng và không được suy diễn từ local Docker baseline.

## 8. Bảo vệ vị trí và quyền riêng tư

- Không công khai tọa độ chi tiết cho người không có quyền.
- Trên dashboard công khai (nếu có trong tương lai), cân nhắc làm mờ/aggregate vị trí.
- Không yêu cầu location permission của thiết bị nếu người dùng có thể tự chọn vị trí.
- Chỉ thu thập trường profile/location cần thiết.
- Trình bày thông báo quyền riêng tư và mục đích sử dụng dữ liệu.

## 9. Database và secret

- Database không mở public internet trừ khi có kiểm soát tương đương.
- Dùng tài khoản DB có quyền tối thiểu.
- Mã hóa kết nối và backup theo môi trường.
- Mọi schema change qua migration review.
- Secret lưu trong environment/secret manager.
- .env không commit; .env.example chỉ chứa placeholder.
- Xoay vòng secret và revoke OAuth credentials khi nghi ngờ lộ.

## 10. Audit

Các sự kiện cần ghi:
- Đăng nhập/đăng xuất quan trọng và thất bại xác thực ở mức phù hợp.
- Tạo/sửa/xóa hoặc thay đổi trạng thái report.
- Xác nhận/chỉnh nhãn.
- Gán/thu hồi role và permission.
- Import/đóng băng dataset.
- Tạo training run.
- Đăng ký/kích hoạt/rollback model.
- Thay đổi cấu hình bảo mật.

Audit cần actor, action, resource ID, timestamp, outcome, request ID và before/after ở mức tối thiểu cần thiết. Không lưu secret hoặc toàn bộ nội dung nhạy cảm vào audit. Bảo vệ audit khỏi sửa/xóa trái quyền.

## 11. AI/ML Security

- Kiểm soát nguồn gốc và quyền sử dụng dataset.
- Phát hiện sample trùng, label noise và dữ liệu bất thường.
- Giới hạn quyền tạo/activate model.
- Quét/kiểm tra artifact trước khi nạp.
- Không tải pickle/model file không tin cậy trực tiếp.
- Ghi model checksum/version.
- Giới hạn tài nguyên training và inference.
- Có rollback khi model mới gây suy giảm.
- Không gửi nội dung phản ánh đến dịch vụ AI bên ngoài nếu chưa có phê duyệt quyền riêng tư.

## 12. Threats cần kiểm thử

- Account takeover/OAuth callback tampering.
- Broken access control/IDOR.
- Session fixation/theft và CSRF.
- Upload malware/path traversal/oversized file.
- SQL injection/XSS/HTML injection.
- Mass assignment và privilege escalation.
- Enumeration tài khoản/report.
- Data leakage qua log, API, dashboard hoặc map.
- Dataset poisoning và model artifact tampering.
- Abuse/rate exhaustion.

## 13. Incident response và production gate

Trước production phải có: contact/escalation, revoke token/secret, backup restore, log access, xử lý data breach, rollback app/model, vulnerability patching. Threat model và penetration test nên được thực hiện trước khi công khai cho người dùng thật.

## 14. TBD

- Phương thức auth của cán bộ và MFA.
- Token/session framework.
- Chính sách dữ liệu cá nhân, retention và deletion.
- Malware-scanning policy/provider and production file-retention policy (not selected in this baseline).
- Public/private map policy.
- Secret manager, backup encryption và incident SLA.


## 15. Phân quyền trong baseline 12 bảng

users là bảng tài khoản dùng chung cho Citizen và cán bộ. role_codes lưu danh sách mã role allow-listed: CITIZEN, RECEIVER và ADMIN. Backend phải validate role_codes, tạo principal từ identity đã xác minh và áp dụng deny-by-default policy cho từng API/resource. Không nhận role hoặc owner_id do client tự khai báo.

Baseline 12 bảng không có roles/permissions mapping table. Quyền nghiệp vụ AI/Data Manager được biểu diễn bằng permission policy tập trung và được cấp cho tài khoản được ủy quyền; không đồng nghĩa mọi ADMIN tự động được phép huấn luyện/kích hoạt model. Nếu cần role/permission động quản lý bằng giao diện/Database, phải đề xuất mở rộng schema trước khi triển khai.

Citizen phải được scope theo users.id của principal hiện tại ở mọi truy vấn reports và report_attachments. Permission `report.attachment.download` được policy tập trung ánh xạ cho RECEIVER/ADMIN trong baseline; staff download còn phải chỉ ra report và attachment khớp nhau. RECEIVER/ADMIN chỉ truy cập chức năng theo permission; vai trò ADMIN không bỏ qua audit hoặc các quy tắc dữ liệu.

Prompt 20 bổ sung permission riêng `training.manage`: chỉ principal ACTIVE thuộc RECEIVER/ADMIN và có UUID trong `TRAINING_MANAGER_USER_IDS_CSV` được enqueue, xem hoặc yêu cầu hủy Training Run. Allow-list rỗng deny-all; quyền này không suy ra từ `dataset.manage`. API và CLI gọi cùng policy tập trung.

## 16. Audit khi Database giới hạn 12 bảng

Không có bảng audit_logs trong baseline. Các business audit event phải được gửi đến audit sink append-only bên ngoài 12 bảng, có actor, action, resource_type/id, timestamp, outcome, request_id và before/after tối thiểu. Sink production phải bền vững, có access control, retention, backup và biện pháp phát hiện sửa/xóa. Provider còn TBD; không được thay bằng debug log dễ mất hoặc log chứa secret/raw_content.

prediction_reviews vẫn là lịch sử kiểm duyệt nghiệp vụ trong Database; không dùng nó để giả định đã bao phủ audit của login, quyền, status transitions, dataset freeze và model activation.


## 17. Permission quản lý Dataset (dataset.manage)

Baseline giữ nguyên 12 bảng và không tạo roles/permissions table. Quyền dataset.manage được thực thi qua permission policy tập trung ở Backend, không suy ra mặc định từ role. Một principal chỉ được cấp quyền khi đồng thời: (1) account_status = ACTIVE; (2) có ít nhất một role RECEIVER hoặc ADMIN; và (3) UUID nằm trong DATASET_MANAGER_USER_IDS_CSV được cấu hình cho Backend. Giá trị rỗng mặc định là deny-all. Configuration chỉ chứa UUID, không chứa thông tin tài khoản khác; UUID không hợp lệ hoặc trùng bị từ chối khi khởi tạo settings.

dataset.manage chỉ áp dụng cho Dataset và DatasetSample CRUD, validation, freeze/version. Không dùng permission này thay cho các quyền training, model registration/approval, activation hoặc rollback; các quyền đó phải được xác định riêng theo security review. Tất cả route Dataset gọi dependency require_permissions(DATASET_MANAGE); client không thể tự khai báo role hoặc allow-list.

## 18. Permission quản lý Model Registry (model.manage) — Proposed

Theo ADR-0007, Backend yêu cầu account ACTIVE, role RECEIVER hoặc ADMIN và UUID có trong `MODEL_MANAGER_USER_IDS_CSV`. Allow-list mặc định rỗng (deny-all); quyền này tách biệt khỏi `dataset.manage` và `training.manage`, không tạo bảng role/permission mới. Route guard RECEIVER/ADMIN chỉ hỗ trợ điều hướng; mọi GET và mutation Model Registry đều gọi policy `require_permissions(MODEL_MANAGE)`. ADR còn Proposed; owner phải duyệt trước khi cấp allow-list ở môi trường dùng chung/production.

Approve yêu cầu status EVALUATED và evaluation/provenance/artifact metadata đầy đủ. Training SUCCEEDED đơn lẻ không đủ. Ngưỡng chất lượng định lượng vẫn TBD, do đó API báo `thresholds_configured=false` và không tự động approve/activate. Activation/rollback bắt buộc qua lock giữ single-ACTIVE; UI gửi expected active model ID để phát hiện stale conflict. Audit event ghi actor/action/resource/time/outcome qua sink hiện có; local JSONL chưa đáp ứng durable production audit.


### Prompt 17 account-state response semantics

The physical users.account_status allow-list is ACTIVE, SUSPENDED and DISABLED; there is no literal INACTIVE value. get_current_user returns 401 for a missing/unknown principal or an ACTIVE principal with an invalid/revoked session version. A persisted SUSPENDED/DISABLED account returns 403 before session-version comparison. Dataset permission dataset.manage additionally requires ACTIVE, role RECEIVER or ADMIN, and UUID allow-list membership.

## 18. Bảo vệ Dataset CSV Import (Prompt 18)

- Chỉ Dataset manager được phép gọi preview/import; cả hai endpoint dùng cùng require_permissions(DATASET_MANAGE) như Prompt 17.
- Upload .csv được đọc với giới hạn cấu hình ở Backend: mặc định 5 MiB/10.000 dòng/20.000 ký tự mỗi text. Hệ thống không tin MIME header của client; kiểm tra extension, byte NUL/control, UTF-8, CSV parser strict, allow-list header, độ dài field và số cột.
- Upload phải cung cấp Content-Length; tổng multipart body được giới hạn trước khi multipart parser xử lý, request thiếu header trả 411. Upload không đi vào public storage hoặc named volume lưu file. File được parse trong request; không chạy macro, không evaluate công thức và không thực thi dữ liệu CSV. Hệ thống không tuyên bố có malware scanning vì baseline chưa có scanner được duyệt.
- Không log text_content/raw_content hoặc source IDs. Audit preview/import chỉ ghi metadata như hash, counts và resource ID. Audit JSONL local hiện tại không phải sink production bền vững.
- Preview token HMAC gắn user, Dataset/version/schema, file SHA-256 và row count, có TTL 30 phút mặc định. Confirm xác minh token rồi khóa Dataset row trước khi kiểm tra duplicate/ghi sample.
- Import theo all-or-nothing transaction. Lock order Dataset → DatasetSample; frozen/archived bị từ chối; sample mutation làm READY thành DRAFT. Duplicate normalized fingerprint bị từ chối, không bỏ qua âm thầm.
- CSV cells luôn là dữ liệu text. Không xuất nội dung ra spreadsheet trong scope này; nếu có export sau này cần thiết kế phòng spreadsheet formula injection riêng.
- Source report/review pair được đối chiếu với DB và immutable reports.raw_content, không cho client khai báo quyền license/consent. TBD-010 và PII/privacy review vẫn là approval gate trước real-data ingestion.
- Receipt committed nằm trong JSONB datasets.provenance_summary; không tạo bảng mới. Rejected attempts chỉ có local audit event; production durability/retention của audit sink vẫn TBD-012. CSV import không thiết lập virus scanning, source licensing hoặc provenance approval tự động.
