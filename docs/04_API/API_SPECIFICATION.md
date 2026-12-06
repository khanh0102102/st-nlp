# API SPECIFICATION — ĐẶC TẢ API

| Thuộc tính | Giá trị |
|---|---|
| Phiên bản | 1.3 |
| Trạng thái | Baseline mixed contract — Prompt 20 Training Run endpoints được đặc tả và implementation đang chờ Docker CI verification |
| API prefix đề xuất | /api/v1 |
| Data format | JSON; multipart/form-data hoặc signed upload cho file |

## 1. Mục tiêu và nguyên tắc

Tài liệu định nghĩa hợp đồng giao tiếp giữa Citizen Portal, Admin Portal và Backend. Một phần route dưới đây đang có trong feature branch; đây không phải tuyên bố mọi route/workflow SRS đã hoàn tất. Schema/OpenAPI và authorization tiếp tục đồng bộ theo milestone.

- API dùng version prefix.
- HTTPS ngoài local.
- JSON UTF-8 cho dữ liệu thông thường.
- Date/time dùng ISO 8601 và timezone rõ ràng; Backend lưu UTC.
- Danh sách dữ liệu lớn phải phân trang.
- Backend kiểm tra authentication, role, permission và resource ownership.
- File upload có giới hạn, xác minh nội dung file.
- Không trả internal stack trace hoặc secret.

## 2. Quy ước response đề xuất

Thành công:
    {
      "data": {},
      "meta": {},
      "request_id": "..."
    }

Lỗi:
    {
      "error": {
        "code": "VALIDATION_ERROR",
        "message": "Dữ liệu không hợp lệ",
        "details": []
      },
      "request_id": "..."
    }

Đây là envelope đề xuất; chỉ chốt sau khi thống nhất với code và OpenAPI. Không trả thông tin nhạy cảm trong message/details.

## 3. HTTP status

| Code | Ý nghĩa |
|---|---|
| 200 | Thành công |
| 201 | Tạo tài nguyên thành công |
| 202 | Đã tiếp nhận tác vụ bất đồng bộ |
| 204 | Thành công, không có response body |
| 400 | Request sai định dạng/logic |
| 401 | Chưa xác thực |
| 403 | Không đủ quyền |
| 404 | Không tìm thấy hoặc không được phép tiết lộ tài nguyên |
| 409 | Conflict/concurrency/idempotency conflict |
| 413 | Payload quá lớn |
| 415 | Media type không hỗ trợ |
| 422 | Validation error theo convention đã chọn |
| 429 | Rate limit |
| 500 | Lỗi nội bộ |
| 502/503/504 | External provider hoặc service tạm thời không khả dụng |

Cần chọn thống nhất 400/422 cho validation; không dùng hai kiểu tùy tiện.

## 4. Authentication API hiện tại

| Method | Endpoint | Mục đích | Quyền |
|---|---|---|---|
| POST | /api/v1/auth/staff/login | Staff local login | Public + trusted Origin + rate limit |
| GET | /api/v1/auth/google | Bắt đầu Google OIDC | Public + rate limit |
| GET | /api/v1/auth/google/callback | OIDC callback | Authlib state/nonce + verified ID token |
| GET | /api/v1/auth/me | Lấy identity/session hiện tại | Session ACTIVE, version còn hiệu lực |
| GET | /api/v1/auth/csrf | Cấp signed CSRF token | Session ACTIVE |
| POST | /api/v1/auth/logout | Đăng xuất và revoke các session cũ của tài khoản | Session + CSRF + trusted Origin |

Backend là nguồn xác thực và phân quyền. Google account mới chỉ được cấp CITIZEN; không liên kết tài khoản theo email và không tự cấp ADMIN/RECEIVER. Staff account chỉ được provisioning qua quy trình nội bộ.

Các endpoint Google được dùng theo browser-navigation flow: /auth/google chuyển hướng tới Google; khi cấu hình/provider không khả dụng, Backend trả 303 về /login?auth_error=google_unavailable. Callback thành công trả 303 về /citizen và thiết lập session cookie. Callback thất bại trả 303 về /login với một mã auth_error cố định thuộc allow-list (google_signin_failed, google_unavailable, account_inactive). Không đưa thông tin lỗi thô, authorization code, token, state hoặc nonce của provider vào URL hay nội dung UI.

Cookie session có tuổi thọ 8 giờ và gắn session_version; CSRF token gắn với cùng version. Login rotate version; logout và thay đổi role/account invalidate version. Chính sách hiện tại là một session hiệu lực trên mỗi tài khoản, không tạo bảng session/permission. Rate-limit chi tiết, cookie flags, state/nonce, issuer/audience và phạm vi kiểm thử được mô tả tại [AUTHENTICATION_SESSION_SECURITY](../10_PROJECT_GOVERNANCE/AUTHENTICATION_SESSION_SECURITY.md).

APP_ENV=development chỉ cho phép cookie session không Secure trên localhost. Môi trường dùng chung phải bật HTTPS/Secure cookie và cấu hình CORS allow-list phù hợp.

## 5. Citizen API dự kiến

| Method | Endpoint | Mục đích |
|---|---|---|
| GET | /api/v1/citizen/profile | Xem hồ sơ của mình |
| PATCH | /api/v1/citizen/profile | Cập nhật trường được phép |
| POST | /api/v1/citizen/reports | Tạo phản ánh |
| GET | /api/v1/citizen/reports | Danh sách phản ánh của mình |
| GET | /api/v1/citizen/reports/{report_id} | Chi tiết phản ánh của mình |
| GET | /api/v1/citizen/reports/{report_id}/prediction | Kết quả AI được phép hiển thị |
| GET | /api/v1/citizen/reports/{report_id}/history | Trạng thái/lịch sử được phép hiển thị |

Không nhận owner_id từ client để quyết định chủ sở hữu. Backend lấy owner từ principal đã xác thực.

### Citizen report history and detail contract

Các endpoint đọc phản ánh yêu cầu session ACTIVE với role `CITIZEN`. Backend lấy owner từ principal đã xác thực và áp dụng điều kiện `reports.user_id = principal.id` cho mọi truy vấn tài nguyên. Người không có role CITIZEN nhận 403; report không tồn tại hoặc không thuộc owner hiện tại trả 404 để tránh IDOR/resource enumeration.

| Method | Endpoint | Access | Response |
|---|---|---|---|
| GET | `/api/v1/citizen/reports?page=1&page_size=20` | CITIZEN | `data[]` gồm report summary, `final_category` đã được cán bộ xác nhận (hoặc null) và `latest_prediction_status` (status của prediction mới nhất hoặc null); `meta.page/page_size/total` |
| GET | `/api/v1/citizen/reports/{report_id}` | CITIZEN + owner | `data` gồm nội dung nguyên bản, địa chỉ, WGS84 coordinates, workflow status, final category và timestamps; `attachments[]` chỉ gồm metadata READY |
| GET | `/api/v1/citizen/reports/{report_id}/prediction` | CITIZEN + owner | `data` là prediction mới nhất, bao gồm inference status, nhãn AI (nếu thành công), confidence value/type và model/preprocessing version |
| GET | `/api/v1/citizen/reports/{report_id}/history` | CITIZEN + owner | `data[]` là timeline công khai đã lọc từ audit sink |

Danh sách dùng `page >= 1`, `1 <= page_size <= 100`, mặc định 20; sort ổn định theo `created_at DESC, id DESC`. `final_category` biểu diễn nhãn cuối cùng đã được review, không được thay bằng nhãn AI. Khi chưa có review, field này là null.

`latest_prediction_status` được lấy từ prediction đã persist mới nhất của từng report trong trang hiện tại; field null nghĩa là chưa có prediction row. Field này chỉ là trạng thái inference, không phải category. List API của Citizen hiện chỉ hỗ trợ `page` và `page_size`; chưa có search/status filter, vì vậy frontend không hiển thị bộ lọc hoặc tìm kiếm giả.

Prediction và review là hai khái niệm khác nhau. UI phải hiển thị riêng nhãn AI đề xuất và nhãn cuối cùng đã được cán bộ xác nhận. `INFERENCE_FAILED`, `INSUFFICIENT_INFORMATION`, `INVALID_INPUT` và `PENDING` là trạng thái, không phải category. Chỉ hiển thị confidence cùng đúng semantics của `confidence_type`; `RAW_DECISION_SCORE` và `MODEL_PROBABILITY_UNCALIBRATED` không được gọi là xác suất đã hiệu chỉnh.

Citizen timeline chỉ công bố ba action: `report.submitted`, `report.status.changed`, `report.reviewed`, với các field `action`, `timestamp`, `status`, `inference_status`, `review_action`, `category_code`. Không trả reviewer note, actor ID, prediction/model/preprocessing internal ID, error code hoặc storage metadata. API đọc tối đa 100 event gần nhất; nếu audit sink không thể đọc, trả 503 thay vì tạo timeline giả.

Attachment metadata trong detail không chứa storage key, filesystem path hay public URL. Ảnh được tải riêng qua binary endpoint `GET /api/v1/citizen/reports/{report_id}/attachments/{attachment_id}`, với role CITIZEN, ownership, checksum verification, private/no-store headers và audit như mục 6. Frontend dùng chính endpoint này qua authenticated API client để nhận Blob preview/lightbox/download; URL `blob:` chỉ tồn tại trong memory của trang và bị revoke khi component unmount.


### Report location and coordinate contract

- `POST /api/v1/citizen/reports` tiếp tục nhận các field số `latitude` và `longitude`; client không gửi GeoJSON, `lat/lng` đảo thứ tự hoặc provider-specific coordinate object.
- CRS là WGS84 / EPSG:4326, đơn vị độ; `latitude` nằm trong [-90, 90], `longitude` nằm trong [-180, 180]. Backend yêu cầu cả hai cùng có hoặc cùng null.
- PostgreSQL model hiện lưu hai trường trong `reports` bằng `NUMERIC(9, 6)`; frontend chuẩn hóa lựa chọn từ map/geolocation đến 6 chữ số thập phân và không cho nhập tay precision lớn hơn khả năng lưu của DB.
- `GET /api/v1/citizen/reports/{report_id}` trả lại `data.latitude` và `data.longitude` từ bản ghi đã lưu. Client có thể dùng response này để xác minh giá trị sau khi tạo; không cần endpoint hoặc migration riêng cho location.
- Địa chỉ là field `address` độc lập; không có reverse-geocoding service trong baseline. Không suy ra hay ghi đè địa chỉ từ tọa độ.

### Citizen profile contract

- `GET /api/v1/citizen/profile` yêu cầu session ACTIVE có role `CITIZEN`; response gồm `data.id/email/display_name/avatar_url` và `meta`.
- `PATCH /api/v1/citizen/profile` chỉ nhận `display_name` và `avatar_url`. Bỏ field khỏi payload nghĩa là không thay đổi; gửi `null` để xóa giá trị nullable; chuỗi rỗng/whitespace bị từ chối.
- `email` là read-only vì gắn với định danh xác thực; muốn đổi email cần quy trình xác minh riêng. `user_id`, `auth_provider`, `provider_subject`, `role_codes` và `account_status` là server-managed, mọi field ngoài allow-list nhận HTTP 422.
- `display_name` được trim, bắt buộc còn ký tự nếu không null, tối đa 150 ký tự. `avatar_url` tối đa 2048 ký tự và phải là HTTPS URL hợp lệ, không có user-info/fragment.
- PATCH yêu cầu session, trusted Origin và CSRF token. Audit event `citizen.profile.updated` ghi actor/resource và danh sách field đã đổi, không ghi nội dung PII mới.

## 6. Attachment API — private local storage

Baseline sử dụng multipart upload qua Backend và private local filesystem volume. Không có signed-upload endpoint, object-storage provider hay public file route. Upload chỉ nhận field multipart `file`; `report_id` nằm trên URL để ownership luôn được kiểm tra ở server.

| Method | Endpoint | Access | Request / response |
|---|---|---|---|
| POST | `/api/v1/citizen/reports/{report_id}/attachments` | CITIZEN + owner | Multipart `file`; 201 trả `data.id/filename/mime_type/size_bytes` và `meta.audit_event_recorded` |
| GET | `/api/v1/citizen/reports/{report_id}/attachments/{attachment_id}` | CITIZEN + owner | Binary stream; `Content-Disposition: attachment`; audit state ở `X-Audit-Event-Recorded` |
| DELETE | `/api/v1/citizen/reports/{report_id}/attachments/{attachment_id}` | CITIZEN + owner + CSRF | 200 trả `data.deleted` và `meta.audit_event_recorded/storage_cleanup` |
| GET | `/api/v1/admin/reports/{report_id}/attachments/{attachment_id}` | RECEIVER/ADMIN + `report.attachment.download` permission | Binary stream; audit state ở `X-Audit-Event-Recorded` |

Upload giới hạn JPEG, PNG, WebP; signature magic bytes và extension phải khớp; file rỗng bị từ chối; tối đa 10 MiB/file và 5 attachment/report. Tên file được chuẩn hóa chỉ để hiển thị, không bao giờ làm storage path. Storage key là 32 ký tự hex do server sinh; SHA-256 được lưu trong PostgreSQL và xác minh lại trước download. PostgreSQL còn áp constraint độ dài/charset key, checksum và file size.

Mỗi upload lock row report bằng `SELECT FOR UPDATE` trong giao dịch đếm và insert; các upload đồng thời trên cùng report được tuần tự hóa để không vượt giới hạn 5. File lưu trong named volume `uploads_data`, chỉ mount vào API container; volume không được mount vào web container và không được expose bằng `StaticFiles`. Directory/file mode lần lượt là 0700/0600. API không trả `storage_key`, filesystem path hay URL công khai.

Citizen chỉ thao tác trên report của principal hiện tại; report/attachment sai owner trả 404. Staff chỉ có thể download qua permission policy tập trung; baseline ánh xạ permission trên cho RECEIVER và ADMIN, không có quyền upload/delete bằng staff route. POST/DELETE vẫn chịu trusted-Origin và CSRF middleware. Upload/download/delete ghi audit event tối thiểu, không ghi nội dung ảnh, filename gốc hay đường dẫn storage.

Delete rename file sang tombstone trước khi commit xóa metadata; khi commit rollback, file được restore. Tombstone còn sót sau crash được đối chiếu với metadata ở request attachment kế tiếp: row còn thì khôi phục, row đã xóa thì dọn file. Nếu file không còn trên storage, download trả 404 và dọn metadata stale. Nếu cleanup sau commit chưa hoàn tất, response báo `storage_cleanup=PENDING` hoặc `MISSING` thay vì giả vờ hoàn tất.

Không có malware-scanning provider hoặc production object storage được chọn trong baseline. Kiểm tra magic bytes/extension/checksum không thay thế malware scanning hay kiểm định mọi dạng polyglot; quyết định scanner/retention production vẫn là ADR riêng.

## 7. Admin API dự kiến

| Method | Endpoint | Mục đích |
|---|---|---|
| GET | /api/v1/admin/reports | Danh sách và bộ lọc |
| GET | /api/v1/admin/reports/{report_id} | Chi tiết report |
| GET | /api/v1/admin/reports/{report_id}/predictions | Lịch sử prediction |
| POST | /api/v1/admin/reports/{report_id}/reviews | Tạo review |
| GET | /api/v1/admin/reports/{report_id}/reviews | Lịch sử review |
| PATCH | /api/v1/admin/reports/{report_id}/status | Chuyển trạng thái hợp lệ |
| GET | /api/v1/admin/dashboard/summary | Số liệu tổng quan |
| GET | /api/v1/admin/dashboard/categories | Thống kê theo 11 danh mục |
| GET | /api/v1/admin/map/reports | Dữ liệu marker/cluster theo filter |
| GET | /api/v1/admin/categories | Danh mục phân loại |

Mọi filter phải được whitelist; response map không được trả dữ liệu cá nhân không cần thiết.

#### Admin report map — bounded marker API

`GET /api/v1/admin/map/reports` yêu cầu session ACTIVE với role `RECEIVER` hoặc `ADMIN`. API chỉ trả report có cả latitude và longitude, đồng thời kiểm tra phòng vệ miền WGS84 (`latitude` [-90, 90], `longitude` [-180, 180]); dữ liệu thiếu vị trí không được đưa lên map và không có tọa độ mặc định.

Query parameters:
| Parameter | Quy tắc |
|---|---|
| `status` | Một trong sáu workflow statuses hiện hành. |
| `category_code` | Category đang active trong catalog chuẩn 11 nhóm; lọc theo `reports.final_category_id`. |
| `created_from`, `created_to` | Ngày UTC; từ đầu ngày bắt đầu (inclusive) đến hết ngày kết thúc (exclusive upper bound ở 00:00 ngày kế tiếp). |
| `page` | Số trang, bắt đầu từ 1; mặc định 1. |
| `page_size` | Mặc định 50; tối thiểu 1, tối đa 100. Không tăng giới hạn để thuận tiện cho UI. |

Response `data[]` chỉ gồm `id`, `summary` (nội dung đã gộp whitespace, giới hạn 180 ký tự), `category` (payload catalog hoặc null), `status`, `submitted_at`, `latitude`, `longitude`. Response không chứa `raw_content` đầy đủ, địa chỉ, user_id, email, số điện thoại hay metadata file. `meta` gồm `page`, `page_size`, `total`; tổng số đếm trên toàn bộ tập có tọa độ phù hợp với bộ lọc, không phải chỉ trang hiện tại.

Tọa độ giữ thứ tự latitude trước, longitude sau, hệ WGS84/EPSG:4326; Frontend kiểm tra lại miền hợp lệ trước khi tạo marker. Không có viewport query, auto-refresh, websocket hay yêu cầu API phát sinh khi pan/zoom; người dùng dùng pagination để xem các trang tiếp theo. 401 là chưa xác thực, 403 là sai role, 422 là filter không hợp lệ.

### Admin dashboard aggregation and filter contract

Hai endpoint dashboard hiện hữu được giữ nguyên và cùng nhận bốn query parameters tùy chọn:

| Parameter | Quy tắc |
|---|---|
| `status` | Chỉ nhận một trong sáu workflow status đang được khai báo tại `VALID_WORKFLOW`: `SUBMITTED`, `UNDER_REVIEW`, `IN_PROGRESS`, `RESOLVED`, `REJECTED`, `CLOSED`. |
| `category_code` | Phải khớp một `incident_categories.category_code` đang active. |
| `created_from` | Ngày ISO `YYYY-MM-DD`; inclusive từ 00:00:00 UTC của ngày chọn. |
| `created_to` | Ngày ISO `YYYY-MM-DD`; inclusive hết ngày UTC đã chọn, triển khai bằng exclusive upper bound tại 00:00:00 UTC ngày kế tiếp. |

Hai endpoint phải xây dựng cùng một report scope và áp dụng đồng thời mọi filter. Ngày được hiểu theo lịch UTC, không theo timezone trình duyệt. Khoảng ngày có `created_from > created_to`, ngày sai định dạng, status không thuộc allow-list hoặc category không tồn tại/không active đều trả HTTP 422; filter không hợp lệ không được bỏ qua âm thầm. Query date dùng khoảng nửa mở `[start_utc, end_exclusive_utc)`, không dùng timestamp cuối ngày.

- `GET /api/v1/admin/dashboard/summary`: `total_reports` là số report trong report scope; `status_counts` trả đủ sáu workflow status và count 0 cho status không có kết quả. Tổng sáu status counts phải bằng `total_reports`.
- `pending_reviews` đếm tối đa một prediction cho mỗi report: prediction mới nhất theo `created_at DESC, id DESC`, có `needs_review = true`, và chưa tồn tại `prediction_reviews` gắn với đúng cặp `prediction_id + report_id`. Review của prediction cũ không hoàn tất review của prediction mới. Prediction và review lịch sử là append-only và không bị thay đổi bởi aggregate.
- `GET /api/v1/admin/dashboard/categories`: trả toàn bộ category active trong catalog, kể cả count 0. `report_count` đếm report thuộc cùng report scope có `reports.final_category_id` trỏ tới category đó; nhãn AI trong `predictions` không thay cho nhãn cuối cùng đã được cán bộ xác nhận. Khi lọc theo category, API vẫn trả đầy đủ catalog; những category không khớp có count 0.
- Cả hai endpoint yêu cầu session hợp lệ và role `RECEIVER` hoặc `ADMIN`; anonymous trả 401, CITIZEN trả 403.

Frontend phải gửi cùng một bộ filter đến cả hai endpoint, không gửi parameter rỗng. Khi tải bộ lọc mới, không hiển thị kết quả của bộ lọc trước như thể đó là kết quả mới.

## 8. AI & Data Management API dự kiến

| Method | Endpoint | Mục đích |
|---|---|---|
| GET/POST | /api/v1/admin/datasets | Danh sách/tạo Dataset |
| GET/PATCH | /api/v1/admin/datasets/{dataset_id} | Chi tiết/cập nhật metadata |
| GET/POST | /api/v1/admin/datasets/{dataset_id}/samples | Danh sách/thêm samples |
| PATCH/DELETE | /api/v1/admin/datasets/samples/{sample_id} | Sửa/loại sample theo policy |
| POST | /api/v1/admin/datasets/{dataset_id}/validate | Validate dataset |
| POST | /api/v1/admin/datasets/{dataset_id}/versions | Đóng băng/tạo version |
| GET/POST | /api/v1/admin/training-runs | Danh sách/tạo training run |
| GET | /api/v1/admin/training-runs/{run_id} | Chi tiết trạng thái run |
| GET | /api/v1/admin/training-runs/{run_id}/metrics | Metrics của run |
| GET | /api/v1/admin/models | Danh sách model versions |
| POST | /api/v1/admin/models | Đăng ký model version |
| POST | /api/v1/admin/models/{model_id}/activate | Kích hoạt model có quyền |
| POST | /api/v1/admin/models/{model_id}/rollback | Rollback theo policy |

### Model Registry API — contract triển khai cho Prompt 23

Các route `/api/v1/admin/models` yêu cầu permission tập trung `model.manage`: session/account ACTIVE, role RECEIVER hoặc ADMIN và UUID trong `MODEL_MANAGER_USER_IDS_CSV`. Allow-list rỗng deny-all. Quyền độc lập với `dataset.manage` và `training.manage`; mọi mutation được kiểm tra server-side. Policy đang Proposed và cần owner approval trước khi cấp allow-list production.

- `GET /api/v1/admin/models`: pagination `page`/`page_size`, filter `status` và `model_family`; trả dataset/training provenance khi registry có liên kết.
- `GET /{model_id}`: artifact URI/checksum, preprocessing/taxonomy version, saved summary, persisted TrainingMetric rows, score semantics/calibration metadata và approval blockers. `GET /{model_id}/history` đọc tối đa 100 lifecycle event từ audit sink hiện có; không đọc container logs.
- `POST /`: dùng ModelRegister contract hiện có; backend kiểm tra artifact nằm trong registry storage và checksum.
- `POST /{model_id}/approve`: chỉ nhận EVALUATED model có Training Run SUCCEEDED, frozen Dataset snapshot/taxonomy phù hợp, cấu trúc metrics tổng thể + per-class đủ 11 category và artifact checksum hợp lệ. Numeric promotion thresholds chưa được chốt nên không được UI/backend tự suy ra.
- `POST /{model_id}/activate` và `/rollback`: nhận optional `expected_active_model_id`; UI gửi observed ID hoặc null để trả 409 nếu active version đã đổi. Omission giữ tương thích caller cũ. Advisory lock và unique index tiếp tục giữ global single-ACTIVE invariant. Rollback chỉ target model RETIRED đã được approve.
- Score semantics trả `RAW_DECISION_SCORE` cho SVM; family khác là `MODEL_PROBABILITY_UNCALIBRATED`. Không được trình bày như calibrated confidence.

Lifecycle audit dùng sink hiện có và trả `meta.audit_event_recorded`; audit write failure sau commit được thể hiện ở metadata, không rollback trạng thái model đã commit. Local JSONL sink chưa phải production tamper-proof sink.

Training nên được điều phối bất đồng bộ; API trả 202 và run ID khi phù hợp.

### Dataset API — contract triển khai và vòng đời (Prompt 17)

Tất cả route Dataset dưới đây yêu cầu session hợp lệ và permission tập trung `dataset.manage`, được kiểm tra ở Backend. Permission chỉ được cấp cho user `ACTIVE`, có role `RECEIVER` hoặc `ADMIN`, đồng thời UUID nằm trong `DATASET_MANAGER_USER_IDS_CSV`. Allow-list rỗng mặc định deny-all; CITIZEN và staff không nằm trong allow-list nhận 403. Account có trạng thái `SUSPENDED` hoặc `DISABLED` nhận 403; session của account ACTIVE nhưng đã revoke/không khớp session_version nhận 401; anonymous nhận 401. Frontend không thể tự khai báo quyền. Permission này không bao hàm training, model approval, activation hoặc rollback.

| Method | Endpoint | Quy tắc chính |
|---|---|---|
| GET | `/api/v1/admin/datasets` | `page` từ 1, `page_size` 1–100; `status` phải thuộc DRAFT/VALIDATING/READY/FROZEN/ARCHIVED nếu được gửi |
| POST | `/api/v1/admin/datasets` | Tạo DRAFT; `dataset_name` + `version_label` không được blank; cặp tên/version là duy nhất |
| GET/PATCH | `/api/v1/admin/datasets/{dataset_id}` | Metadata chỉ sửa khi Dataset chưa FROZEN/ARCHIVED; sửa metadata làm kết quả READY cũ mất hiệu lực |
| GET/POST | `/api/v1/admin/datasets/{dataset_id}/samples` | Phân trang mẫu; POST tuần tự hóa bằng row lock trên Dataset và từ chối normalized fingerprint đã tồn tại trong cùng Dataset |
| PATCH/DELETE | `/api/v1/admin/datasets/samples/{sample_id}` | Khóa Dataset trước, sau đó mới khóa Sample; chỉ sửa/xóa khi parent chưa FROZEN/ARCHIVED |
| POST | `/api/v1/admin/datasets/{dataset_id}/validate` | Khóa Dataset, validate snapshot thuộc đúng hàng Dataset/version và trả kết quả cùng SHA-256 fingerprint |
| POST | `/api/v1/admin/datasets/{dataset_id}/versions` | Chỉ nhận parent READY; validate lại dưới row lock, đóng băng parent và tạo child DRAFT + clone samples trong cùng transaction |

Validation cần thỏa mãn tất cả điều kiện sau:

- Active category code set phải bằng chính xác 11 mã chuẩn trong `CLASSIFICATION_SPECIFICATION.md`, không chỉ có số lượng bằng 11.
- Dataset có samples và có labeled samples; mỗi split TRAIN, VALIDATION, TEST có ít nhất một sample LABELED.
- Không có normalized text fingerprint trùng trong Dataset (cùng split hoặc khác split); fingerprint lưu trên sample phải khớp nội dung sau normalize.
- Mọi sample LABELED phải tham chiếu category active; TRAIN phải có đủ cả 11 category code.
- Sample chưa gán nhãn không được gán vào split.

Response validate có `data.dataset_id`, `version_label`, `label_schema_version`, `dataset_fingerprint`, `valid`, `issues`, `sample_count`, `labeled_sample_count`, `split_counts`, `class_distribution`; `meta.dataset_status` trả READY nếu hợp lệ, DRAFT nếu không. Fingerprint là SHA-256 trên canonical JSON đã sắp xếp, gồm Dataset ID/version metadata, split/provenance, catalog active và snapshot các sample (normalized text fingerprint, category, label status, split và provenance fields). Cùng một snapshot trên cùng Dataset ID tạo cùng fingerprint; đổi sample hoặc metadata validation sẽ đổi fingerprint.

Fingerprint là giá trị xác định được tính lại khi validate, không phải một bản ghi validation history được lưu riêng. Baseline không có bảng validation-run; không tạo bảng thứ 13. Freeze luôn chạy validation lại dưới khóa Dataset trước khi commit để tránh tin vào trạng thái READY cũ.

Các endpoint mutation thống nhất lock order Dataset → DatasetSample. Sau khi sample hoặc validation-input metadata thay đổi, Dataset trở về DRAFT và không thể freeze cho tới khi validate lại. Sample statistics được flush trong transaction trước khi đếm để phù hợp với cấu hình SQLAlchemy `autoflush=False`. Các lỗi duplicate/unique constraint và trạng thái frozen trả 409; payload/enum không hợp lệ trả 422; tài nguyên không tồn tại trả 404.

Database hiện có unique constraint `(dataset_name, version_label)`, frozen-row/sample triggers và các index theo dataset/split, dataset/category, source report, fingerprint. API-level locking bảo vệ các writer đi qua Dataset API; rủi ro với SQL writer ngoài API và đề xuất database backstop được ghi tại [DATABASE_DESIGN](../03_DATABASE/DATABASE_DESIGN.md) và [PROMPT 17](../10_PROJECT_GOVERNANCE/PROMPT_17_DATASET_API_VALIDATION.md).

## 9. Query và pagination

- Hỗ trợ page/limit hoặc cursor theo quyết định chung.
- Có giới hạn max page size.
- Sort field phải nằm trong whitelist.
- Filter date dùng ISO 8601; timezone được xác định.
- Dashboard và map dùng cùng semantics bộ lọc.
- Tổng số bản ghi chỉ trả khi cần và không gây query quá tốn kém.

## 10. Request validation

- Validate kiểu, độ dài, required/optional, enum và nested object.
- Normalize input theo policy; không âm thầm sửa nội dung gốc.
- Tọa độ có miền hợp lệ và hệ tọa độ rõ.
- Upload giới hạn số file, size, extension và MIME đã xác minh.
- Review chỉ nhận category code active.
- Không cho client gửi field server-managed như owner, role, status override hoặc model active.

## 11. Idempotency và concurrency

POST tạo report/review/trigger training có thể cần idempotency key. Update cần version/If-Match hoặc cơ chế optimistic locking khi nhiều người thao tác. Endpoint activate model phải atomic và audit.

## 12. OpenAPI và contract testing

- OpenAPI là tài liệu kỹ thuật máy đọc được sau khi framework được chọn.
- Mỗi endpoint cần request schema, response schema, auth requirement, permission, error code và ví dụ.
- Frontend và Backend dùng contract test.
- Breaking changes phải tăng API version hoặc có migration period.
- Không cập nhật bảng endpoint mà bỏ quên code/tests.


## 13. Contract danh mục và nhãn phân loại

Nguồn chuẩn: [CLASSIFICATION_SPECIFICATION](../01_REQUIREMENTS/CLASSIFICATION_SPECIFICATION.md). API phải dùng category_code ổn định và trả category object có tối thiểu id, category_code, category_name, sort_order. Không dùng category_name làm khóa.

Endpoint catalog read-only dùng chung cho hai portal:

| Method | Endpoint | Mục đích | Quyền |
|---|---|---|---|
| GET | /api/v1/categories | Lấy đủ 11 danh mục theo sort_order | Public hoặc authenticated theo policy triển khai; không trả dữ liệu nhạy cảm |

GET /api/v1/admin/categories hiện có trong danh sách admin có thể giữ làm route tương thích nếu cần, nhưng không tạo catalog khác. Seed Database phải có đúng 11 bản ghi.

POST /api/v1/citizen/reports không nhận category_id/category_code do Citizen cung cấp ở baseline; Backend tạo report và gọi NLP. Response prediction tối thiểu gồm predicted_category (id/code/name nếu có), confidence_value, confidence_type, model_version, preprocessing_version, inference_status và needs_review. Không trả phần trăm confidence nếu score là raw decision score chưa calibration.

POST /api/v1/admin/reports/{report_id}/reviews nhận category_code hoặc category ID thuộc catalog hiện hành, action CONFIRMED/CORRECTED và note nếu policy yêu cầu. Backend tự lấy reviewer từ principal, xác minh report/prediction thuộc nhau, ghi prediction_reviews và cập nhật reports.final_category_id trong một transaction. Client không được gửi reviewer_id hoặc ép final_category_id trực tiếp.

Dataset sample API chỉ chấp nhận category_code thuộc 11 danh mục hoặc labeling_status được phép nếu chưa gán nhãn. OTHER là class hợp lệ; INSUFFICIENT_INFORMATION/NEEDS_REVIEW/UNLABELED là trạng thái sample, không phải category.

## 14. Database persistence contract

Database baseline đúng 12 bảng theo [DATABASE_DESIGN](../03_DATABASE/DATABASE_DESIGN.md). predictions phải truy được report, preprocessing run và model version; prediction_reviews là lịch sử append-only; mỗi row datasets là một version; training_metrics hỗ trợ metric tổng thể/per-class/per-split. API contract không được yêu cầu bảng phụ không có trong baseline.

Audit event nhạy cảm được gửi qua audit sink append-only ngoài 12 bảng. Việc gửi audit cần xử lý lỗi/retry theo chính sách; không ghi secret, token hoặc raw report vào audit.


---

## Implementation mapping — Foundation API (2026-11-27)

Các route dưới đây đã được tạo trên feature branch; đây là hiện trạng mã nguồn, không đồng nghĩa đã vượt Docker CI.

| Method | Endpoint | Access | Chức năng |
|---|---|---|---|
| GET | `/api/v1/categories` | Public | Danh mục active, đúng 11 codes |
| POST | `/api/v1/auth/staff/login` | Public | Staff local login |
| GET | `/api/v1/auth/google` | Public/config required | Bắt đầu Google OIDC |
| GET | `/api/v1/auth/google/callback` | Provider callback | Google OIDC callback |
| GET | `/api/v1/auth/me` | Authenticated | Principal hiện tại |
| GET | `/api/v1/auth/csrf` | Authenticated | Cấp signed CSRF token |
| POST | `/api/v1/auth/logout` | Authenticated + CSRF | Logout |
| GET/PATCH | `/api/v1/citizen/profile` | Citizen | Xem/cập nhật profile |
| POST/GET | `/api/v1/citizen/reports` | Citizen | Tạo phản ánh / lịch sử phản ánh |
| GET | `/api/v1/citizen/reports/{report_id}` | Owner | Chi tiết phản ánh |
| GET | `/api/v1/citizen/reports/{report_id}/prediction` | Owner | Kết quả prediction gần nhất |
| GET | `/api/v1/citizen/reports/{report_id}/history` | Owner | Timeline từ local audit sink |
| POST | `/api/v1/citizen/reports/{report_id}/attachments` | Citizen + owner + CSRF | Multipart upload field `file`; `report_id` nằm trên path |
| GET | `/api/v1/admin/reports/{report_id}/attachments/{attachment_id}` | RECEIVER/ADMIN + `report.attachment.download` | Download minh chứng private theo permission và audit |
| GET | `/api/v1/citizen/reports/{report_id}/attachments/{attachment_id}` | Citizen + owner | Download binary stream, checksum verified, audit header |
| DELETE | `/api/v1/citizen/reports/{report_id}/attachments/{attachment_id}` | Citizen + owner + CSRF | Xóa metadata/file có rollback compensation và tombstone recovery |
| GET | `/api/v1/admin/categories` | RECEIVER/ADMIN | Catalog cho khu quản trị |
| GET | `/api/v1/admin/reports` | RECEIVER/ADMIN | Tìm kiếm/lọc/phân trang |
| GET | `/api/v1/admin/reports/{report_id}` | RECEIVER/ADMIN | Chi tiết phản ánh và prediction history |
| GET | `/api/v1/admin/reports/{report_id}/predictions` | RECEIVER/ADMIN | Lịch sử dự đoán |
| POST/GET | `/api/v1/admin/reports/{report_id}/reviews` | RECEIVER/ADMIN | Tạo/xem lịch sử kiểm duyệt |
| PATCH | `/api/v1/admin/reports/{report_id}/status` | RECEIVER/ADMIN | Chuyển trạng thái theo workflow |
| GET | `/api/v1/admin/dashboard/summary` | RECEIVER/ADMIN | Thống kê tổng và trạng thái |
| GET | `/api/v1/admin/dashboard/categories` | RECEIVER/ADMIN | Thống kê theo 11 category |
| GET | `/api/v1/admin/map/reports` | RECEIVER/ADMIN | Tọa độ phản ánh để render map |

### Semantics đang áp dụng ở bản foundation

- Report được commit bền vững trước khi gọi ML service. Timeout được giới hạn 8 giây; timeout, service unavailable, HTTP error, không có model hoặc response sai hợp đồng không làm mất report.
- `reports.raw_content` không bị sửa bởi preprocessing.
- Review insert/flush, transaction-local marker và update `reports.final_category_id` dùng cùng SQLAlchemy transaction; lỗi rollback. PostgreSQL trigger kiểm tra staff ACTIVE RECEIVER/ADMIN và consistency.
- Sau inference, API append đúng một preprocessing run và một prediction trong transaction riêng. Không tạo prediction placeholder trước inference và không UPDATE prediction cũ; lỗi inference được ghi bằng một prediction `INFERENCE_FAILED` với category/confidence NULL và error_code tương ứng.
- Khi inference thành công, API xác thực model/category/preprocessing metadata và persist `predicted_category_id`, `model_version_id`, `preprocessing_run_id`, confidence, status và needs_review. POST response được dựng lại từ bản ghi đã commit; GET prediction và admin prediction history dùng cùng payload từ Database.
- Prediction/review rows được DB trigger bảo vệ append-only; `reports.raw_content` không cho UPDATE. Model registry chỉ có một ACTIVE nhờ partial unique index/advisory lock.
- Nếu ML_SERVICE_URL rỗng, service lỗi hoặc body sai hợp đồng, POST report vẫn trả 201 khi report đã lưu; prediction INFERENCE_FAILED và category/confidence NULL (không phải inference success).
- PostgreSQL từ chối review do citizen/inactive user và update final_category_id thiếu review marker cùng transaction.
- Activate/rollback giữ đúng một ACTIVE model và không xóa model version lịch sử.
- `POST /internal/v1/predict` giữ contract `{report_id}` và Bearer token hiện tại. Request chỉ được xử lý khi token hợp lệ; service chỉ phân giải model ACTIVE từ registry, xác minh path nằm trong artifact root, SHA-256, preprocessing version, label schema và mapping đúng 11 category canonical trước khi nạp.
- Inference chạy ở container `ml-inference` riêng, không publish port host; API gọi qua mạng Compose nội bộ. Readiness cần Database và model ACTIVE hợp lệ; liveness không gọi dịch vụ ngoài. Artifact được mount read-only vào inference process.
- Kết quả giữ response envelope `data` tương thích report caller hiện tại. `confidence_type` phải theo family: NB/CNN_1D/LSTM là `MODEL_PROBABILITY_UNCALIBRATED`; SVM là `RAW_DECISION_SCORE`. Score SVM không được diễn giải thành calibrated probability. Lỗi service trả mã lỗi ổn định; report đã commit vẫn được lưu với prediction `INFERENCE_FAILED`, category/score NULL.
- Dashboard đếm dữ liệu PostgreSQL, không dùng số mẫu cố định.
- Upload kiểm tra magic bytes, JPEG/PNG/WebP, tối đa 10 MiB/file và tối đa 5 file/report; binary lưu ở private local volume.

Những route này chưa thay thế các endpoint còn lại trong API Specification; tiếp tục mở rộng theo RTM và Use Case.

## 15. Request tracing và audit event (local baseline)

### Request ID

- Mỗi HTTP request được Backend cấp một UUIDv4 mới; giá trị X-Request-ID do client gửi lên luôn bị bỏ qua, kể cả khi hợp lệ về hình thức.
- Middleware đặt UUID server-side vào request.state.request_id và trả X-Request-ID trong response header. Error handler cũng giữ header cho lỗi 500.
- Log record trong request context có trường request_id; message log được nối mã request để vẫn đọc được với formatter hiện tại.
- Client chỉ được dùng ID phản hồi để tra cứu/hỗ trợ; không thể chọn ID audit bằng request header.
- Request chạy qua CLI không có HTTP context nên request_id = null.

### Audit sink và event contract

- Local development ghi một JSON object mỗi dòng vào JSONL tại cấu hình AUDIT_LOG_PATH (named volume riêng); không tạo bảng audit_logs và không thay đổi 12 bảng nghiệp vụ.
- Mọi event có actor_id, action, resource_type, resource_id, timestamp (UTC ISO 8601), outcome, request_id và details đã lọc.
- Bộ lọc loại bỏ field/key nhạy cảm như raw/content/text, password, token, secret, cookie, authorization, email, phone, address, note, payload và thông tin file; các metadata không hỗ trợ JSON bị loại.
- Các endpoint có trả meta audit cung cấp audit_event_recorded; một số luồng authentication dùng response header X-Audit-Event-Recorded. Giá trị false nghĩa là thao tác nghiệp vụ đã hoàn thành nhưng local audit sink không ghi được; cần xử lý như lỗi vận hành, không được coi là audit thành công.
- Khi xóa attachment, storage_cleanup = PENDING biểu thị DB đã xóa metadata nhưng file tombstone chưa dọn được; event outcome là PARTIAL.
- Lịch sử report chỉ đọc được bởi chủ sở hữu report đã xác thực; lỗi đọc audit sink trả 503 thay vì giả vờ không có lịch sử.
- Event hiện có gồm authentication/account creation, report/profile, attachment upload/download/delete, review/status, dataset sample import/freeze/version, training execution và model register/approve/activate/rollback.
- Dataset sample API hiện nhập từng sample theo request; chưa có bulk-import endpoint. Hiện chưa có API thay đổi role/account hiện hữu; khi bổ sung phải thêm event cho before/after tối thiểu đã lọc.

### Giới hạn bảo đảm

JSONL là sink dành cho local development, append-only theo cách triển khai hiện tại, có quyền file hạn chế và xử lý write failure rõ ràng. Nó KHÔNG phải tamper-proof, không đảm bảo durability/retention/backup hay access control đủ cho production. Production audit sink và tamper-evidence tiếp tục là quyết định riêng theo ADR-0004.

## 16. Authentication and session security

- Every protected request re-reads the account from PostgreSQL and rejects invalid signature, expired token, inactive account or mismatched session version.
- The database trigger increments session version when roles or account status change. Role authorization uses current database roles, not frontend state or stale role claims.
- Cookie-authenticated unsafe methods require an Origin in the configured allow-list and a signed CSRF token in both cookie and header.
- Login success rotates the session version; logout increments it to revoke previously issued sessions for the account.
- New Google users receive CITIZEN only. Google identity uses the stable provider subject sub, not email.
- Staff provisioning is internal. There is no public staff registration route.
- Staff failures are persistently locked after five consecutive bad passwords for 15 minutes; source-IP throttling is a process-local additional control.
- See [AUTHENTICATION_SESSION_SECURITY](../10_PROJECT_GOVERNANCE/AUTHENTICATION_SESSION_SECURITY.md) for OIDC validation, session policy, rate-limit boundaries and live-Google verification caveats.



## 17. Admin Report Management — Prompt 13

### 17.1. Danh sách và bộ lọc server-side

\`GET /api/v1/admin/reports\` yêu cầu role \`RECEIVER\` hoặc \`ADMIN\`.

Query parameters:
| Parameter | Ý nghĩa | Validation |
|---|---|---|
| \`q\` | Tìm theo nội dung hoặc một phần UUID report ID | Trim, tối đa 120 ký tự |
| \`status\` | Workflow status | Chỉ nhận status thuộc \`VALID_WORKFLOW\` |
| \`category_code\` | Danh mục cuối cùng được cán bộ xác nhận | Category active trong catalog |
| \`created_from\` | Ngày bắt đầu UTC (inclusive) | ISO date \`YYYY-MM-DD\` |
| \`created_to\` | Ngày kết thúc UTC (inclusive theo ngày) | ISO date \`YYYY-MM-DD\`, không nhỏ hơn from |
| \`prediction_status\` | Trạng thái inference của prediction mới nhất | \`PENDING\`, \`SUCCEEDED\`, \`INSUFFICIENT_INFORMATION\`, \`INVALID_INPUT\`, \`INFERENCE_FAILED\` |
| \`page\` | Trang bắt đầu từ 1 | Integer ≥ 1 |
| \`page_size\` | Số dòng mỗi trang | 1–100, mặc định 20 |

Date range áp dụng UTC calendar day: \`created_from\` dùng 00:00 UTC inclusive; \`created_to\` dùng ngày kế tiếp 00:00 UTC exclusive. Filter, total count và pagination được áp dụng ở Backend/SQL; không tải toàn bộ danh sách về browser để lọc.

Response \`data[]\` bổ sung:
- \`latest_prediction_status\`: status của Prediction có \`created_at DESC, id DESC\` mới nhất; null nếu chưa có row.
- \`review_status\`: \`REVIEWED\` khi có persisted PredictionReview; ngược lại \`PENDING_REVIEW\`.
- \`user_id\`: UUID người tạo theo staff contract hiện tại. Không trả email/phone hoặc thông tin hồ sơ người gửi khác.

Response \`meta\` gồm \`page\`, \`page_size\`, \`total\`. Thứ tự ổn định \`created_at DESC, id DESC\`.

### 17.2. Chi tiết và timeline cán bộ

| Method | Endpoint | Access | Response / semantics |
|---|---|---|---|
| GET | \`/api/v1/admin/reports/{report_id}\` | RECEIVER/ADMIN | Nội dung gốc, sender user_id, location, final_category, attachment metadata và toàn bộ persisted prediction history |
| GET | \`/api/v1/admin/reports/{report_id}/reviews\` | RECEIVER/ADMIN | Review rows append-only: reviewer display name, category đã chọn, action, note, timestamp |
| GET | \`/api/v1/admin/reports/{report_id}/history\` | RECEIVER/ADMIN | Sanitized audit timeline; chỉ ba public action submit/status/review |
| GET | \`/api/v1/admin/reports/{report_id}/predictions\` | RECEIVER/ADMIN | Persisted prediction history |
| GET | \`/api/v1/admin/reports/{report_id}/attachments/{attachment_id}\` | RECEIVER/ADMIN + \`report.attachment.download\` | Binary private stream, READY only, SHA-256 verified, audited |

Admin timeline chỉ trả action/timestamp/status/inference_status/review_action/category_code. Không trả raw audit event, reviewer ID, internal prediction/model/preprocessing ID, note, error code, storage key/path hoặc attachment metadata. Detail API không trả private storage key, filesystem path hay public URL.

Attachment metadata chứa id, filename, MIME, size, READY/PENDING/FAILED/QUARANTINED status và created_at. Binary chỉ được tải bằng staff attachment endpoint; Backend kiểm tra permission, report/attachment pair, READY state, size và checksum. Không truy cập volume/local file trực tiếp từ frontend.

### 17.3. Review và status actions

- Review tạo qua \`POST /api/v1/admin/reports/{report_id}/reviews\`, gửi \`category_code\`, persisted \`prediction_id\`, optional \`note\`; Backend xác nhận prediction thuộc đúng report và category còn active.
- Status đổi qua \`PATCH /api/v1/admin/reports/{report_id}/status\`; Backend là nơi quyết định workflow transition. Chỉ ADMIN được reopen \`RESOLVED -> IN_PROGRESS\`.
- Các unsafe requests dùng session cookie hiện có và CSRF token; không tạo API bypass hoặc client-controlled reviewer identity.
- Không có route PATCH/PUT raw_content. PostgreSQL trigger tiếp tục bảo vệ bất biến raw_content và review/prediction history.


## 18. Admin Review and Report Workflow — Prompt 14

### 18.1. Workflow state machine hiện hành

Không có enum/status mới được bổ sung. Backend source of truth là \`VALID_WORKFLOW\` trong \`backend/app/api/reports.py\` và các check constraint trên \`reports.status\`.

| Trạng thái hiện tại | Transition hợp lệ | Quyền |
|---|---|---|
| SUBMITTED | UNDER_REVIEW, REJECTED | RECEIVER, ADMIN |
| UNDER_REVIEW | IN_PROGRESS, REJECTED | RECEIVER, ADMIN |
| IN_PROGRESS | RESOLVED, REJECTED | RECEIVER, ADMIN |
| RESOLVED | CLOSED | RECEIVER, ADMIN |
| RESOLVED | IN_PROGRESS (reopen) | ADMIN only |
| REJECTED | CLOSED | RECEIVER, ADMIN |
| CLOSED | Không có | Không ai |

Backend lock report bằng \`SELECT ... FOR UPDATE\`, sau đó kiểm tra \`expected_status\` trước khi commit. Snapshot cũ trả 409. Transition không hợp lệ trả 409; RECEIVER thử reopen RESOLVED trả 403.

### 18.2. Optimistic preconditions cho review

\`ReviewCreate\` yêu cầu:
- \`prediction_id\`: prediction đã persist thuộc đúng report (hoặc null để giữ fallback latest prediction contract hiện hữu).
- \`expected_latest_review_id\`: ID review cuối cùng đang hiển thị, hoặc null nếu chưa có review.
- \`expected_final_category_id\`: nhãn cuối cùng đang hiển thị, hoặc null.

Sau khi lock report, Backend query latest persisted review và so sánh cả hai giá trị với snapshot. Nếu khác, trả 409 trước khi ghi. Hai request đồng thời dùng cùng snapshot sẽ chỉ có một request commit; request còn lại đọc lại state sau khi lấy row lock và nhận 409.

### 18.3. Transaction và invariants

- Insert PredictionReview, set transaction-local review marker và update reports.final_category_id vẫn nằm trong một SQLAlchemy transaction. Failure rollback cả review row và final category.
- PostgreSQL triggers giữ reviewer ACTIVE RECEIVER/ADMIN, bắt buộc review row tương ứng và final category commit cùng transaction, và chặn UPDATE/DELETE review history.
- Prediction history là append-only. Human review chỉ ghi PredictionReview; không UPDATE/DELETE prediction cũ.
- Status transition commit có explicit rollback handling; không ghi audit success trước khi commit nghiệp vụ.
- Sau khi operation thành công, frontend re-fetch report detail, prediction/review history và timeline. Khi 409, frontend hiển thị conflict và refresh; không tự gửi lại với token cũ.
- Mọi request thay đổi dữ liệu tiếp tục dùng session cookie và CSRF proof hiện hữu.


Dataset authorization: mọi endpoint trong bảng sử dụng duy nhất dependency require_permissions(DATASET_MANAGE). Danh sách route được bảo vệ gồm list/create/detail/patch Dataset, list/create DatasetSample, patch/delete sample, validate và create version/freeze. Cấu hình được truyền vào API container qua DATASET_MANAGER_USER_IDS_CSV; không commit UUID tài khoản thật.

Lock limitation: Dataset API khóa parent Dataset trước các sample operations và tuân thủ lock order Dataset → DatasetSample. Quy tắc này chỉ bảo vệ writer đi qua API. Direct SQL/ETL writer phải tự tuân thủ cùng protocol; DB hiện chưa có unique fingerprint constraint/trigger parent-locking để bảo đảm mọi writer. Đề xuất DB-level hardening cần phê duyệt và migration riêng.


Prompt 17 Docker CI evidence: PR #22 head `2f9f2b32c87f20b3192090954493f8ef5572f61c`, pull_request run [#471 — SUCCESS](https://github.com/khanh0102102/st-nlp/actions/runs/46453421252). Frontend 145 passed; Backend/PostgreSQL 210 passed / 1 skipped; Neural 8 passed; trainer CLI, Docker startup and frontend/API health checks passed.


## Prompt 18 — Dataset CSV preview/import API

Hai endpoint mới dùng permission trung tâm dataset.manage giống toàn bộ Dataset API Prompt 17: session hợp lệ, account ACTIVE, role RECEIVER hoặc ADMIN và UUID trong DATASET_MANAGER_USER_IDS_CSV. Allow-list rỗng vẫn deny-all. Permission ở Backend là nguồn quyết định.

### CSV contract

- Multipart field file chứa .csv.
- Header bắt buộc duy nhất: text_content.
- Header tùy chọn: category_code, split, labeling_status, source_type, source_report_id, source_review_id, label_guideline_version.
- UTF-8 hoặc UTF-8 BOM, comma delimiter, CSV quoting chuẩn. Header phải đúng chính tả, không trùng, không rỗng, không có header ngoài allow-list và tối đa 8 cột.
- Optional value null nếu ô trống hoặc literal \N; whitespace-only cũng null. Không tự trim/đoán category, status hoặc split.
- Upload phải có Content-Length; tổng multipart body bị giới hạn ở file max + 64 KiB trước khi parser chạy. Request thiếu header bị 411. Giới hạn mặc định: 5 MiB, 10.000 dòng, text 20.000 ký tự, preview 20 dòng, token TTL 30 phút; cấu hình qua DATASET_CSV_MAX_FILE_BYTES, DATASET_CSV_MAX_ROWS, DATASET_CSV_PREVIEW_ROWS, DATASET_CSV_MAX_FIELD_CHARS, DATASET_CSV_PREVIEW_TOKEN_TTL_SECONDS.
- Category/status/split/source pair/fingerprint đều dùng cùng logic Prompt 17. Source report+review phải tồn tại, liên kết đúng nhau, nhãn khớp review và text đúng reports.raw_content.

### Endpoint

| Method | Endpoint | Mục đích |
|---|---|---|
| POST | /api/v1/admin/datasets/{dataset_id}/imports/csv/preview | Multipart file; parse/validate, trả preview tối đa 20 records, lỗi theo dòng/cột, SHA-256, row counts, idempotency key và signed preview token. Không ghi dataset_samples. |
| POST | /api/v1/admin/datasets/{dataset_id}/imports/csv | Multipart file + preview_token; khóa Dataset, xác minh token, kiểm tra idempotency/frozen state, revalidate và commit atomically. |

Preview response fields: dataset_id, dataset_version, filename, encoding, file_sha256, total_rows, valid_rows, rejected_rows, can_import, already_imported, existing_import, preview_rows, errors, error_count, errors_truncated, preview_token, idempotency_key. Lỗi tối đa 500 phần tử; tổng số lỗi vẫn được trả.

Confirm response chứa data.import receipt (bao gồm result=COMMITTED và validation_result=PASSED), dataset_status, sample_count, class_distribution và meta.idempotent_replay. Import thành công làm Dataset về DRAFT. Preview lại cùng Dataset + SHA sau khi đã import sẽ trả receipt cũ thay vì tạo sample; confirm retry với token cũ cũng trả receipt idempotent.

| HTTP | Trường hợp |
|---|---|
| 401/403 | Chưa xác thực hoặc thiếu dataset.manage |
| 404 | Dataset không tồn tại |
| 409 | Frozen/archived Dataset, token không hợp lệ/hết hạn/không khớp hoặc conflict |
| 411 | Upload không có Content-Length (từ chối chunked request không giới hạn) |\n| 413 | File hoặc số dòng vượt giới hạn |
| 415 | Extension/content/encoding không hỗ trợ |
| 422 | Header, row, label, split, provenance, duplicate hoặc field validation thất bại |

Tất cả sample inserts, Dataset statistics, READY invalidation và receipt được commit trong một transaction; lỗi rollback toàn bộ. Không có file permanent storage, migration hoặc bảng import history. Receipt nằm trong datasets.provenance_summary.csv_imports (tối đa 100 mục); rejected preview event chỉ tới local audit JSONL. Schema không có import_id trên từng sample, do đó chưa truy xuất được từng sample về receipt riêng. Local JSONL không phải production durable audit sink. Import thành công không xác nhận license/consent/PII approval; TBD-010 vẫn gate việc dùng dữ liệu thật.


## 19. Dataset sample query filters — Prompt 19

The Dataset APIs and routes from Prompt 17–18 remain the source of truth. The existing GET sample collection endpoint now exposes these bounded server-side filters; no new endpoint family or database schema is added:

| Parameter | Rule |
|---|---|
| page | Starts at 1; default 1. |
| page_size | API default 50; bounded by the existing API. |
| split | Optional TRAIN, VALIDATION or TEST; invalid values return 422. |
| labeling_status | Optional allowed sample status; invalid values return 422. |
| category_code | Optional exact active category code from the official 11-category catalog; unknown/inactive codes return 422. |
| q | Optional text search against sample text, maximum 100 characters; SQL LIKE metacharacters are escaped and filtering is performed by PostgreSQL, not by downloading all samples. |

The response retains data[] sample payloads and meta.page/page_size/total. Category, split, labeling status and text search are applied together before count and pagination. Dataset list currently supports only status + pagination; it does not expose Dataset-name search or sorting. Creator is returned as the created_by UUID, not a display name.

All Dataset routes continue to require dataset.manage via the centralized Backend dependency. Unsafe requests from Frontend carry the session-bound CSRF token. 401 means no active session; 403 means the authenticated account is not authorized; 409 means a version/state/duplicate/concurrency conflict. The UI refreshes after a 409 and must not automatically replay a mutation.

Freeze/version is intentionally the existing combined POST /api/v1/admin/datasets/{dataset_id}/versions operation. It accepts only a READY parent, revalidates the locked parent, freezes it and creates a DRAFT child with cloned samples in one transaction. There is no independent Dataset-delete endpoint; clients must not present Dataset deletion as an available action.
# Training Run orchestration — Prompt 20

Các endpoint dưới đây thuộc Admin API và yêu cầu session ACTIVE cùng permission riêng `training.manage`. Permission deny-by-default chỉ cấp cho RECEIVER/ADMIN có UUID trong `TRAINING_MANAGER_USER_IDS_CSV`; allow-list rỗng từ chối tất cả. `dataset.manage` không cấp quyền training.

| Method | Path | Nội dung |
|---|---|---|
| POST | `/api/v1/admin/training-runs` | Tạo run `QUEUED`; bắt buộc header `Idempotency-Key` (1–128 ký tự). Body: `dataset_id`, `model_family` (`NB`, `SVM`, `CNN_1D`, `LSTM`), `random_seed`, `epochs`. Trả `202` ngay sau persist; key lặp cùng principal trả cùng run. Dataset phải FROZEN và toàn validation phải qua. |
| GET | `/api/v1/admin/training-runs?page=1&page_size=20&status=QUEUED&dataset_id=...` | Danh sách phân trang, filter trạng thái/Dataset. |
| GET | `/api/v1/admin/training-runs/{run_id}` | Trạng thái, stage/progress thực tế, metrics và failure summary đã sanitize. |
| GET | `/api/v1/admin/training-runs/{run_id}/metrics` | Metrics của run theo schema TrainingMetric. |
| POST | `/api/v1/admin/training-runs/{run_id}/cancel` | QUEUED chuyển ngay `CANCELLED`; RUNNING đánh dấu yêu cầu hủy để worker xử lý tại checkpoint. Trả 404 nếu run không tồn tại. |

Run payload gồm `id`, `dataset_id`, `model_family`, `run_status`, `progress`, attempt counters, timestamps, duration, failure code/summary, relative artifact URI và snapshot SHA-256. Không trả đường dẫn filesystem tuyệt đối, stack trace hay secret. Metrics trả metric name/value/split/averaging/category/support/details. Cancel một run đã terminal là idempotent và giữ nguyên trạng thái.

### 7.7. Training Management UI integration — Prompt 21

Frontend chỉ dùng các query đã có: list hỗ trợ phân trang, `status` và `dataset_id`; model-family và khoảng thời gian chưa được hỗ trợ làm filter server-side. Model families và cấu hình nhận được từ POST là `NB`, `SVM`, `CNN_1D`, `LSTM`, `random_seed` (0–2^31−1) và `epochs` (1–500). Dataset selector đọc `GET /api/v1/admin/datasets?status=FROZEN`; status FROZEN chỉ được tạo từ READY sau khi Backend revalidate toàn bộ Dataset. POST training vẫn revalidate và kiểm tra snapshot trước khi persist.

Contract hiện tại chưa trả `created_by`, `hyperparameters_json` hoặc log summary của worker trong Training Run response. Detail response có `failure_code`, `failure_summary` đã sanitize, `progress`, attempt/timestamps, snapshot hash và metrics; UI không suy ra creator/config/log từ các giá trị này. Dataset API yêu cầu `dataset.manage`, khác với `training.manage`; do đó Training Manager không có cả hai permission có thể theo dõi run nhưng không tải được Dataset selector. Đây là contract/permission gap cần quyết định riêng trước khi nghiệm thu đầy đủ Training Management UI. Không thêm fields, permission hoặc endpoint trong Prompt 21 nếu chưa có quyết định tương ứng.

POST chỉ ghi vào PostgreSQL queue và không gọi `train_registered_model()` trong request. Worker riêng claim bằng `FOR UPDATE SKIP LOCKED`. Training API response chỉ phản ánh progress stage được ghi thực tế; một lần fit scikit-learn không thể bị ngắt giữa chừng nên cancel RUNNING có hiệu lực tại ranh giới fit tiếp theo.

## Prompt 25 — Dataset governance contract (Proposed; không phải API hiện hành)

Các endpoint validate/freeze/import hiện tại chỉ chứng minh validation kỹ thuật, trạng thái version, receipt và quyền `dataset.manage`; training enqueue kiểm tra Dataset FROZEN + snapshot validation, không kiểm tra data rights/notice/legal basis/PII approval. `datasets.provenance_summary` là JSON metadata, không phải approval authority. Không gửi giấy consent, nội dung phản ánh, PII hoặc legal document raw qua audit/provenance.

Trước khi mở rộng API, Project Owner cần phê duyệt data contract bind approval theo Dataset version/fingerprint, source/batch manifest checksum, label/guideline và split manifest; tách decision theo research/training/evaluation/deployment; cấp quyền approver/reviewer riêng hoặc xác nhận policy tái sử dụng quyền hiện có; quy định expiry/revocation, fail-closed cho legacy Dataset và audit sink. Backend contract Proposed, owner decisions, enqueue/worker recheck và audit event candidates được ghi trong [PROMPT 25 — Owner Decisions](../10_PROJECT_GOVERNANCE/PROMPT_25_OWNER_DECISIONS.md). Chưa thêm route/field, chưa đổi tương thích ngược và chưa tuyên bố gate được thực thi.
