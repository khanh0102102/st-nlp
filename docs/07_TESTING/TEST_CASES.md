# TEST CASES — DANH SÁCH CA KIỂM THỬ BAN ĐẦU

| Thuộc tính | Giá trị |
|---|---|
| Phiên bản | 1.3 |
| Trạng thái | Test inventory with Frontend Foundation execution evidence from Docker CI run #46232603585 |
| Quy ước | Expected results are test specifications; actual execution evidence is recorded in section 15 |

## 1. Authentication và Authorization

| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| TC-AUTH-001 | Người dân đăng nhập Google hợp lệ | Tạo phiên và vào Citizen Portal |
| TC-AUTH-002 | Người dùng từ chối OAuth | Không tạo phiên; hiển thị thông báo |
| TC-AUTH-003 | OAuth state/nonce không hợp lệ | Callback bị từ chối |
| TC-AUTH-004 | Token hết hạn/chữ ký sai | Backend từ chối xác thực |
| TC-AUTH-005 | Citizen truy cập Admin API | 403 hoặc phản hồi an toàn tương đương |
| TC-AUTH-006 | Citizen đọc report của người khác | Không tiết lộ tài nguyên |
| TC-AUTH-007 | Staff thiếu permission review | Không thể sửa nhãn |
| TC-AUTH-008 | Đăng xuất | Phiên bị vô hiệu hóa theo cơ chế đã chọn |

## 2. Citizen Report

| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| TC-INC-001 | Tạo report với nội dung hợp lệ | Lưu report và trả mã định danh |
| TC-INC-002 | Gửi nội dung rỗng | Validation error |
| TC-INC-003 | Nội dung vượt giới hạn | Validation error rõ trường |
| TC-INC-004 | Chọn ảnh hợp lệ | Preview xuất hiện ngay |
| TC-INC-005 | Bỏ ảnh sau preview | Ảnh không được upload/đính kèm |
| TC-INC-006 | Thay ảnh đã chọn | Preview mới hiển thị đúng |
| TC-INC-007 | File sai MIME/extension | Server từ chối |
| TC-INC-008 | File vượt giới hạn | Server trả lỗi kích thước |
| TC-INC-009 | Upload thất bại sau khi lưu metadata | Không để trạng thái mồ côi không xử lý |
| TC-INC-010 | Tọa độ ngoài miền | Validation error |
| TC-INC-011 | Người dùng nhấn submit nhiều lần | Không tạo report duplicate ngoài policy |
| TC-INC-012 | Xem lịch sử | Chỉ report thuộc user hiện tại |

## 3. NLP và Prediction

| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| TC-AI-001 | Văn bản tiếng Việt hợp lệ | Pipeline trả output có label thuộc 11 nhóm |
| TC-AI-002 | Văn bản rỗng/không hợp lệ | Không gọi model hoặc trả trạng thái phù hợp |
| TC-AI-003 | Unicode tiếng Việt có dấu | Không lỗi encoding |
| TC-AI-004 | Nội dung nhiều khoảng trắng/ký tự lạ | Preprocess xử lý theo policy |
| TC-AI-005 | Model không load được | Report vẫn được lưu; prediction báo failed |
| TC-AI-006 | Inference timeout | Có trạng thái lỗi và retry policy |
| TC-AI-007 | Prediction thành công | Lưu label, score, model và pipeline version |
| TC-AI-008 | Score không đúng miền/NaN | Output bị validate/từ chối |
| TC-AI-009 | Dùng model version cũ cho prediction lịch sử | Có thể truy vết version đã dùng |

## 4. Admin và Review

| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| TC-ADM-001 | Moderator mở danh sách report | Chỉ thấy dữ liệu trong scope quyền |
| TC-ADM-002 | Filter theo status/category/time | Kết quả đúng filter |
| TC-REV-001 | Xác nhận nhãn AI | Lưu review action và audit |
| TC-REV-002 | Chọn nhãn khác | Lưu nhãn reviewed; giữ prediction gốc |
| TC-REV-003 | Chọn category không active | Backend từ chối |
| TC-REV-004 | Review thiếu permission | 403 |
| TC-REV-005 | Hai cán bộ sửa cùng lúc | Conflict được phát hiện, không ghi đè âm thầm |
| TC-REV-006 | Mở review history | Hiển thị actor/time/previous/new label theo quyền |
| TC-REV-007 | Cập nhật status không hợp lệ | Backend từ chối transition |
| TC-REV-008 | Đổi final_category_id không có marker review hợp lệ | PostgreSQL từ chối UPDATE |
| TC-REV-009 | Chỉ INSERT review nhưng không đổi final_category_id cùng transaction | Deferred trigger từ chối COMMIT |
| TC-REV-010 | Citizen/inactive user INSERT prediction_review trực tiếp | PostgreSQL từ chối |
| TC-REV-011 | UPDATE/DELETE prediction_review history | PostgreSQL từ chối; history row giữ nguyên |

## 5. Dashboard và Map

| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| TC-DASH-001 | Dashboard không có dữ liệu | Empty state, số liệu bằng 0 hoặc biểu diễn rõ |
| TC-DASH-002 | Thống kê 11 category | Tổng và phân bố khớp dữ liệu nguồn theo định nghĩa |
| TC-DASH-003 | Thay đổi date filter | Chart/list/map đồng bộ filter |
| TC-DASH-004 | Pending review theo prediction mới nhất | Chỉ đếm latest prediction có needs_review và chưa có review đúng prediction/report; prediction cũ đã review không làm giảm pending của prediction mới |
| TC-DASH-005 | Latest prediction không cần review | Prediction cũ needs_review nhưng latest prediction không cần review thì report không được tính pending |
| TC-DASH-006 | Một prediction có nhiều review | Report chỉ được đếm một lần và không còn pending khi latest prediction có ít nhất một review |
| TC-DASH-007 | Hai endpoint dùng filter đồng nhất | Summary và categories nhận cùng status/category/date; total/status/category counts phản ánh cùng report scope |
| TC-DASH-008 | Filter cùng ngày UTC | created_from = created_to vẫn bao trọn ngày UTC đã chọn |
| TC-DASH-009 | Ranh giới UTC | 00:00 đầu ngày được tính; 00:00 ngày sau không được tính; timestamp cuối ngày có microsecond vẫn được tính |
| TC-DASH-010 | Filter status/category/date đồng thời | Kết quả thỏa tất cả điều kiện, không phải một trong các điều kiện |
| TC-DASH-011 | Filter không hợp lệ | Status sai, category không active/không tồn tại, date sai định dạng hoặc range đảo ngược đều trả 422 |
| TC-DASH-012 | Zero category | Categories trả đủ active catalog rows, count 0 vẫn tồn tại sau khi lọc |
| TC-DASH-013 | Authorization dashboard | Anonymous 401; CITIZEN 403; RECEIVER và ADMIN 200 trên cả hai endpoint |
| TC-DASH-014 | Append-only regression | Dashboard read không update/delete Prediction hoặc PredictionReview |
| TC-DASH-015 | Frontend filter state | Apply/reset gửi query đồng nhất; loading/error không hiển thị stale data; retry/refresh hoạt động |
| TC-DASH-016 | Dashboard charts | Hiển thị đủ categories/statuses từ API, tooltip/count/zero/empty states đúng và không dùng mock data |
| TC-MAP-001 | Report có tọa độ hợp lệ | Marker xuất hiện đúng vị trí |
| TC-MAP-002 | Report không có tọa độ | Không tạo marker giả |
| TC-MAP-003 | Người không có quyền xem chi tiết marker | Không lộ PII |

## 6. Dataset và Training

| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| TC-DATA-001 | Tạo Dataset | Dataset được lưu |
| TC-DATA-002 | Import sample có label hợp lệ | Sample được ghi nhận |
| TC-DATA-003 | Sample có label không tồn tại | Validation fail |
| TC-DATA-004 | Sample rỗng/duplicate | Được cảnh báo hoặc loại theo policy |
| TC-DATA-005 | Freeze dataset version | Version không bị sửa âm thầm |
| TC-DATA-006 | Sample trùng giữa train/test | Validation cảnh báo leakage |
| TC-TRAIN-001 | Tạo training run với dataset ready | Run được tạo và có trạng thái |
| TC-TRAIN-002 | Huấn luyện thành công | Metrics và artifact reference được lưu |
| TC-TRAIN-003 | Worker thất bại | Run chuyển failed, có error metadata |
| TC-TRAIN-004 | Lấy metrics | Trả metric tổng và per-class theo schema |
| TC-MODEL-001 | Đăng ký model version | Liên kết training run/artifact |
| TC-MODEL-002 | Kích hoạt model chưa được duyệt | Bị từ chối |
| TC-MODEL-003 | Rollback về version trước | Active model đổi và audit được ghi |
| TC-MODEL-004 | Tạo hai model ACTIVE trực tiếp PostgreSQL | Partial unique index từ chối |
| TC-MODEL-005 | Hai request activate đồng thời | Advisory lock + unique index giữ đúng một ACTIVE; model còn lại RETIRED |
| TC-MODEL-006 | Rollback model đã approved | Model trước ACTIVE, model hiện tại RETIRED; approval metadata và audit action giữ nguyên |

## 7. Non-functional và Security

| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| TC-SEC-001 | Thử SQL injection qua filter | Không thực thi SQL ngoài ý muốn |
| TC-SEC-002 | Thử XSS qua report text | Nội dung được escape/sanitize phù hợp |
| TC-SEC-003 | Upload path traversal | File bị từ chối |
| TC-SEC-004 | Kiểm tra log sau auth/upload | Không có secret/token |
| TC-SEC-005 | Truy cập file không có quyền | Bị từ chối |
| TC-PERF-001 | Đo API phổ biến dưới tải mục tiêu | Đạt ngưỡng NFR được duyệt |
| TC-REL-001 | DB hoặc inference tạm thời lỗi | Lỗi được xử lý, không mất dữ liệu đã commit |
| TC-DEP-001 | Cài mới từ hướng dẫn | Tạo được môi trường đúng theo guide |

## 8. Cột ghi kết quả khi chạy

Khi thực thi, bổ sung: Actual Result, Pass/Fail/Blocked, Build/Commit, Tester, Executed At, Evidence Link, Defect ID. Không thay Expected Result để hợp thức hóa lỗi thực tế.


## 9. Classification Catalog — 11 danh mục

| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| TC-CAT-001 | Seed catalog trên DB rỗng | Có chính xác 11 bản ghi |
| TC-CAT-002 | Chạy seed lần thứ hai | Không sinh duplicate, dữ liệu không đổi |
| TC-CAT-003 | Đọc catalog từ API | Trả đúng 11 mã/tên/thứ tự theo Classification Specification |
| TC-CAT-004 | Hiển thị Dashboard không có dữ liệu | Vẫn hiển thị đủ 11 nhóm với count 0 |
| TC-CAT-005 | Gửi review với category_code không tồn tại | Backend từ chối validation |
| TC-CAT-006 | Đổi category_name nhưng giữ code trong migration có kiểm soát | FK/API/model mapping vẫn ổn định |
| TC-CAT-007 | Model trả mã ngoài 11 category_code | Prediction mapping báo lỗi, không lưu nhãn sai |
| TC-CAT-008 | Phản ánh hợp lệ ngoài 10 nhóm đầu | Có thể gán OTHER sau đánh giá/kiểm duyệt |
| TC-CAT-009 | Nội dung thiếu thông tin | Không ép thành OTHER; lưu trạng thái phù hợp |

## 10. Database 12 bảng và tính nhất quán

| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| TC-DB-001 | Tạo Citizen, report và attachments | FK owner/report đúng; file chỉ lưu storage reference trong DB |
| TC-DB-002 | Preprocess report | Tạo preprocessing_runs; reports.raw_content không đổi |
| TC-DB-003 | Tạo prediction thành công | Gắn đúng report, preprocessing run, model version và category |
| TC-DB-004 | Inference thất bại | Report vẫn còn; prediction có trạng thái lỗi và category nullable |
| TC-DB-005 | Review xác nhận nhãn AI | Thêm prediction_reviews và cập nhật reports.final_category_id atomically |
| TC-DB-006 | Review sửa nhãn | Giữ prediction cũ; ghi nhãn trước/sau và actor/time |
| TC-DB-007 | Review lần hai | Thêm hàng history mới; không update/xóa review trước |
| TC-DB-008 | Dataset version đóng băng | Sample/config không thể bị sửa; tạo version mới cho thay đổi |
| TC-DB-009 | Sample chưa gán nhãn | category_id NULL chỉ khi labeling_status cho phép |
| TC-DB-010 | Training run tham chiếu dataset version | Run lưu đúng dataset/version, cấu hình và status |
| TC-DB-011 | Training metrics per-class | Có category_id, split, averaging và support đúng |
| TC-DB-012 | Schema migration | Có đúng 12 bảng baseline; không tự thêm bảng thứ 13 |
| TC-DB-013 | Review/audit sink tạm thời lỗi | Không làm mất dữ liệu review đã commit; audit event retry/được cảnh báo theo policy |
| TC-DB-014 | Đếm business tables PostgreSQL | Chính xác 12 bảng; loại alembic_version kỹ thuật |
| TC-DB-015 | Seed category catalog | Chính xác 11 category active theo sort_order 1..11 |


## 11. Citizen Profile

| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| TC-CIT-001 | Citizen xem hồ sơ sau khi đăng nhập | Chỉ trả hồ sơ gắn với principal hiện tại; không nhận user_id tùy ý từ client |
| TC-CIT-002 | Citizen cập nhật field hồ sơ được phép và thử field bị cấm | Field allow-list được chấp nhận; role/provider subject/account status bị từ chối sửa |

## 12. Audit Event Coverage

| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| TC-AUD-001 | Đăng nhập quan trọng/thất bại xác thực | Audit event có actor/context, action, time và outcome; không chứa secret/token |
| TC-AUD-002 | Review hoặc sửa nhãn phản ánh | Audit event liên kết report/prediction/review và ghi actor/time/outcome; không ghi toàn bộ raw_content |
| TC-AUD-003 | Cán bộ thay đổi trạng thái report hoặc role | Event ghi before/after tối thiểu, actor và request ID |
| TC-AUD-004 | Kích hoạt hoặc rollback model version | Event ghi model version cũ/mới, actor, timestamp và outcome |
| TC-AUD-005 | Người không có quyền đọc audit | Backend từ chối; không lộ thông tin audit |


## 13A. Citizen Report History & Detail

| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| TC-CIT-HIST-001 | Citizen mở lịch sử phản ánh | Chỉ trả report thuộc principal hiện tại; danh sách phân trang và metadata page/page_size/total nhất quán |
| TC-CIT-HIST-002 | Report đã có review được hiển thị trong danh sách | Trả final_category từ human review; report chưa review có final_category null, không thay bằng AI prediction |
| TC-CIT-HIST-003 | Citizen mở chi tiết report của mình | Hiển thị raw_content, status, location, timestamps và metadata attachment READY; không trả storage key/path |
| TC-CIT-HIST-004 | Đọc prediction mới nhất | Hiển thị nhãn AI khi inference thành công hoặc trạng thái PENDING/INSUFFICIENT_INFORMATION/INVALID_INPUT/INFERENCE_FAILED; không tự gán category khi thất bại |
| TC-CIT-HIST-005 | Hiển thị confidence | Mô tả đúng confidence_type; RAW_DECISION_SCORE và MODEL_PROBABILITY_UNCALIBRATED không được gắn nhãn xác suất đã hiệu chỉnh |
| TC-CIT-HIST-006 | Hiển thị report timeline | Chỉ hiển thị report.submitted/status.changed/reviewed và các trường công khai; không lộ note, actor ID, prediction/model/preprocessing ID hay storage metadata |
| TC-CIT-HIST-007 | Audit sink không đọc được | API trả 503 và UI báo timeline tạm thời không khả dụng; không dựng lịch sử giả |
| TC-CIT-HIST-008 | Citizen A đọc report/prediction/history của Citizen B | Trả 404 cho resource-scoped reads; không lộ nội dung hay xác nhận report tồn tại |
| TC-CIT-HIST-009 | Tài khoản không có role CITIZEN gọi citizen read API | Trả 403 cho list/detail/prediction/history |
| TC-CIT-HIST-010 | Owner tải ảnh minh chứng | Binary được trả từ private attachment API, checksum và private/no-store policy được giữ nguyên |
| TC-CIT-HIST-011 | Người khác tải ảnh minh chứng | Trả 404; không đọc, thay đổi hoặc xóa metadata/file của owner |
| TC-CIT-HIST-012 | Frontend list/detail | Loading, empty, error/retry, pagination, AI/final-label separation và private attachment download hoạt động đúng theo API contract |
| TC-CIT-HIST-013 | Citizen đổi page size/refresh lịch sử | Frontend gửi page/page_size mới lên API, refresh tải lại đúng trang; không tự pagination/search/filter phía client |
| TC-CIT-HIST-014 | Citizen xem trạng thái AI trong report list | `latest_prediction_status` phản ánh prediction row mới nhất; null khi không có row; không suy luận category |
| TC-CIT-HIST-015 | Citizen xem ảnh | Preview/lightbox/download đều lấy Blob qua private attachment endpoint; không có public storage URL |
| TC-CIT-HIST-016 | Attachment preview endpoint lỗi hoặc ảnh không giải mã được | Hiển thị lỗi; retry fetch được; metadata và file gốc không bị thay đổi |
| TC-CIT-HIST-017 | Citizen dùng attachment ID của report khác với report_id hiện tại | Trả 404 kể cả khi cả hai report thuộc cùng citizen; không đọc file và không ghi audit download |
| TC-CIT-HIST-018 | Attachment endpoint không có session / sai role | Không session trả 401; role không phải CITIZEN trả 403 |
| TC-CIT-HIST-019 | Report chưa có prediction row | Prediction API trả 404; UI hiển thị chưa có prediction được lưu, không tạo dữ liệu giả |
| TC-CIT-HIST-020 | Citizen gọi PATCH report detail để sửa raw_content | Method không được hỗ trợ; GET detail và DB vẫn giữ nguyên nội dung gốc |
| TC-CIT-HIST-021 | Citizen gọi Admin report API | Trả 403; không lộ dữ liệu quản trị |
| TC-CIT-HIST-022 | Citizen dùng cookie session đã bị thu hồi/đổi session_version để tải attachment | Attachment API trả 401; không phục vụ file private |
| TC-CIT-HIST-023 | Report có nhiều ảnh READY | Mỗi attachment có preview riêng; tải qua endpoint private đúng report_id/attachment_id |
| TC-CIT-HIST-024 | Prediction đã persist với INFERENCE_FAILED | UI hiển thị trạng thái failed, không tự tạo category hoặc confidence |



## 14. Report, attachment, review and dashboard API

| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| TC-REPORT-001 | Citizen gửi nội dung hợp lệ | Report được lưu raw_content nguyên bản; tạo preprocessing status SKIPPED và prediction INFERENCE_FAILED nếu chưa có active model |
| TC-REPORT-002 | Citizen gửi nội dung trắng | API từ chối 422; không tạo report |
| TC-REPORT-003 | Chỉ cung cấp latitude hoặc longitude | API từ chối 422 |
| TC-REPORT-005 | Gửi phản ánh khi ML_SERVICE_URL không cấu hình | API trả 201, lưu nội dung gốc nguyên văn, prediction INFERENCE_FAILED không category/score giả và audit event |
| TC-REPORT-006 | ML service cấu hình nhưng trả HTTP 503 | Report vẫn trả 201; prediction failure, không category/confidence |
| TC-REPORT-007 | ML service trả HTTP 200 nhưng JSON sai schema | Report vẫn lưu; không tạo successful prediction giả |
| TC-REPORT-008 | Raw text whitespace, newline, tiếng Việt NFC/NFD | Response và DB giữ nguyên chuỗi người gửi |
| TC-REPORT-009 | UPDATE reports.raw_content trực tiếp bằng SQL | PostgreSQL trigger từ chối; nội dung gốc giữ nguyên |
| TC-REPORT-004 | Citizen đọc report người khác | Trả 404, không tiết lộ report tồn tại |
| TC-UPLOAD-001 | Upload JPEG/PNG/WebP hợp lệ | Xác minh signature, lưu private volume và metadata |
| TC-UPLOAD-002 | File giả ảnh/đổi MIME header | Từ chối 415 |
| TC-UPLOAD-003 | File lớn hơn 10 MiB | Từ chối 413 |
| TC-UPLOAD-004 | Upload quá 5 file/report | Từ chối 422 |
| TC-UPLOAD-005 | User khác tải attachment | Từ chối 404 |
| TC-REVIEW-001 | RECEIVER xác nhận category trùng predicted category | Thêm review CONFIRMED và cập nhật final_category_id atomically |
| TC-REVIEW-002 | RECEIVER chọn category khác | Thêm review CORRECTED và cập nhật final_category_id atomically |
| TC-REVIEW-003 | Prediction thuộc report khác | Từ chối; không đổi final_category_id |
| TC-REVIEW-004 | Cán bộ xem review history | Các review cũ còn nguyên; không update/delete history |
| TC-WORKFLOW-001 | Chuyển SUBMITTED -> UNDER_REVIEW | Cho phép |
| TC-WORKFLOW-002 | Chuyển CLOSED -> trạng thái khác | Từ chối 409 |
| TC-WORKFLOW-003 | RECEIVER reopen RESOLVED -> IN_PROGRESS | Từ chối 403 |
| TC-WORKFLOW-004 | ADMIN reopen RESOLVED -> IN_PROGRESS | Cho phép |
| TC-DASH-001 | Dashboard summary/category distribution | Giá trị truy vấn PostgreSQL; trả đủ 11 danh mục kể cả danh mục 0 report |
| TC-MAP-001 | Map report filtering | Chỉ trả report có đủ latitude/longitude và áp dụng filter hợp lệ |


## 16. Frontend Foundation

| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| TC-FE-001 | API client gọi GET và đọc JSON typed response | Gửi cookie credentials, URL theo API base config và parse response đúng |
| TC-FE-002 | API trả HTTP 4xx/5xx hoặc 401 | Tạo ApiError có status/code/request ID; thông báo session observer khi 401 |
| TC-FE-003 | Request unsafe thiếu CSRF hoặc quá timeout | Chặn request thiếu token trước network; timeout trả code ổn định |
| TC-FE-004 | Auth Context bootstrap với session hợp lệ/không hợp lệ | Lấy /auth/me rồi /auth/csrf; session 401 chuyển anonymous; lỗi mạng giữ error state |
| TC-FE-005 | Citizen logout | Gửi CSRF token hiện tại; khi Backend trả 204 thì xóa session state trong memory |
| TC-FE-006 | Protected route theo role | Loading được biểu diễn; anonymous chuyển login; role sai chuyển forbidden; đúng role được vào |
| TC-FE-007 | Shared UI state components | Loading/empty/success/error có semantic role và hỗ trợ keyboard/focus cơ bản |

## Prompt 20 — Training queue

| Test ID | Kịch bản | Kết quả mong đợi | Trạng thái |
|---|---|---|---|
| TC-TRAIN-QUEUE-001 | Enqueue frozen+valid Dataset với key lặp | Một QUEUED run duy nhất, cùng principal/key trả lại cùng ID | Test code added; Docker pending |
| TC-TRAIN-QUEUE-002 | API POST tạo run | Trả 202 sau persist và không gọi hàm fit | Test code added; Docker pending |
| TC-TRAIN-QUEUE-003 | Role/status/allow-list matrix | Chỉ ACTIVE allow-listed RECEIVER/ADMIN có training.manage | Test code added; Docker pending |
| TC-TRAIN-QUEUE-004 | Hai claim trên cùng queue | Một worker sở hữu run; worker khác không lấy run đó | Sequential test added; concurrent race pending |
| TC-TRAIN-QUEUE-005 | Snapshot thay đổi sau enqueue | Worker fail an toàn, không fit trên snapshot khác | Test code added; Docker pending |
| TC-TRAIN-QUEUE-006 | Hủy QUEUED run | Run chuyển CANCELLED ngay | Test code added; Docker pending |
| TC-TRAIN-QUEUE-007 | Worker lease hết hạn | Run được reclaim theo attempts/backoff; max attempts kết thúc FAILED | Test code added; Docker pending |

Integration/concurrency tests chỉ được đánh dấu PASS sau khi chạy trên PostgreSQL container.
| TC-FE-008 | Citizen/Admin portal shared shell navigation | Navigation có accessible name, link đúng portal root và `aria-current=page`; không có menu nghiệp vụ ngoài phạm vi |
| TC-FE-009 | CSRF proof hết hạn trong khi cookie session còn hiệu lực | Chỉ khi Backend trả detail `CSRF validation failed.`, lấy token mới qua `/auth/csrf` và retry request unsafe đúng một lần; lỗi 403 khác không retry |

Các test Frontend Foundation trên đã được thực thi trong Docker CI run [#46232603585](https://github.com/khanh0102102/st-nlp/actions/runs/46232603585): 5 test files, 25 tests passed. Đây là verification của nền tảng dùng chung, không phải E2E nghiệm thu Citizen Portal.

## 15. Milestone 1 — Docker CI execution evidence

| CI run | Code commit | Backend/PostgreSQL | Neural | Result |
|---|---|---:|---:|---|
| [#25](https://github.com/khanh0102102/st-nlp/actions/runs/46146018818) | `917c887745a7f02a49d7b403c1959b30d8c79a12` | 60 passed, 1 skipped | 8 passed | SUCCESS |
| [#26](https://github.com/khanh0102102/st-nlp/actions/runs/46146303002) | `e89f9287ac07e83094eda0aa3f7cc65b9ec15963` | **61 passed, 1 skipped** | **8 passed** | **SUCCESS** |

Run #26 also verified Compose config/build, PostgreSQL migration upgrade/downgrade/re-upgrade, exact 11-category seed and 12 business-table count, model rollback, trainer CLI smoke, app startup and frontend/API health. CI cleanup operates only on ephemeral GitHub runner volumes and does not affect developer local Docker volumes.

Implemented regression sources include `backend/tests/test_report_submission.py`, `backend/tests/test_report_review_integrity.py`, `backend/tests/test_model_registry_concurrency.py` and `backend/tests/test_postgres_schema_integrity.py`. Test IDs are inventory mappings; PASS claims above refer to actual GitHub Actions output.

## 17. Citizen Location Picker

| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| TC-LOC-001 | Người dân nhấn vào bản đồ | Marker được đặt và form nhận latitude/longitude theo đúng thứ tự WGS84 |
| TC-LOC-002 | Người dân kéo marker | Tọa độ form được cập nhật theo vị trí mới của marker |
| TC-LOC-003 | Nhấn nút dùng vị trí hiện tại | Chỉ gọi getCurrentPosition sau thao tác; không gọi watchPosition |
| TC-LOC-004 | Geolocation thành công | Tọa độ nằm trong WGS84 và chuẩn hóa 6 chữ số thập phân |
| TC-LOC-005 | Người dùng từ chối quyền geolocation | Hiển thị hướng dẫn; vẫn cho chọn marker/nhập tay |
| TC-LOC-006 | Geolocation timeout hoặc không hỗ trợ | Hiển thị lỗi tương ứng; không chặn form |
| TC-LOC-007 | Tile provider mất kết nối | Báo lỗi tile; tọa độ có thể nhập/chọn thủ công, không tạo vị trí giả |
| TC-LOC-008 | Nhập tọa độ sai miền hoặc thiếu một nửa | Frontend chặn; Backend trả 422 nếu request không hợp lệ |
| TC-LOC-009 | Gửi tọa độ hợp lệ | POST và GET detail trả lại cùng latitude/longitude theo WGS84 và precision NUMERIC(9,6) |
| TC-LOC-010 | Xem vị trí sau khi tạo phản ánh | Marker read-only hiển thị vị trí API detail đã lưu; mismatch/read-back failure được báo rõ |


### Prompt 10 execution evidence

GitHub Actions [run #276](https://github.com/khanh0102102/st-nlp/actions/runs/46238597844), commit `e6e4568b5d1f9cdbce2df6b6b018c7285ec84c08`, SUCCESS. Frontend: 11 test files / 72 tests passed. Backend: 141 passed, 1 skipped. Neural: 8 passed. Compose build/start and frontend/API health checks passed. Live physical-device permission testing and real public tile availability remain manual deployment verification.


## Prompt 12 — Admin Portal foundation

| ID | Scenario | Expected |
|---|---|---|
| TC-ADM-FOUND-001 | Active RECEIVER mở /admin/dashboard | Route mở, dashboard gọi summary/category APIs |
| TC-ADM-FOUND-002 | Active ADMIN mở Admin Portal | Route và ADMIN-only navigation được phép |
| TC-ADM-FOUND-003 | CITIZEN truy cập /admin/* | Frontend chuyển tới 403 page; Backend admin APIs trả 403 |
| TC-ADM-FOUND-004 | RECEIVER truy cập dataset/model APIs | Backend trả 403; ADMIN-only frontend routes bị chặn |
| TC-ADM-FOUND-005 | Anonymous gọi admin API | Backend trả 401 |
| TC-ADM-FOUND-006 | Session version bị revoke | Backend trả 401; AuthContext hết phiên |
| TC-ADM-FOUND-007 | API trả 403 cho session hợp lệ | Giữ phiên; hiển thị quyền truy cập bị từ chối |
| TC-ADM-FOUND-008 | Dashboard trả mảng dữ liệu rỗng | Empty state, không tạo dữ liệu minh họa |
| TC-ADM-FOUND-009 | Dashboard API lỗi | Error state và retry |
| TC-ADM-FOUND-010 | Sidebar ở viewport nhỏ | Mở/đóng qua control accessible |
| TC-ADM-FOUND-011 | ConfirmationDialog | Alertdialog, initial focus, confirm và Escape cancel |
| TC-ADM-FOUND-012 | Shared table/pagination/search/filter/notification | Label, semantics và callbacks hoạt động |
| TC-ADM-FOUND-013 | Staff login hợp lệ | Dùng staff-login API rồi restore /auth/me và CSRF |
| TC-ADM-FOUND-014 | Staff login sai thông tin | Không tạo phiên; hiển thị lỗi an toàn |
| TC-ADM-FOUND-015 | Citizen regression | Citizen route/layout và chức năng hiện hữu không thay đổi |



## Prompt 13 — Admin Report Management

| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| TC-ADM-REPORT-001 | RECEIVER mở danh sách phản ánh | Tải page từ API và hiển thị ID, summary, sender ID, category, time, location, workflow/AI/review status |
| TC-ADM-REPORT-002 | API trả danh sách rỗng | Empty state; không dựng hàng mẫu |
| TC-ADM-REPORT-003 | Search một phần UUID report | Backend trả các report khớp ID |
| TC-ADM-REPORT-004 | Search từ khóa nội dung | Backend áp dụng ILIKE trên raw_content |
| TC-ADM-REPORT-005 | Lọc category và workflow status | Backend trả đúng tập report |
| TC-ADM-REPORT-006 | Lọc created_from/created_to | Filter UTC inclusive day range; invalid range trả 422 |
| TC-ADM-REPORT-007 | Lọc prediction_status | Chỉ lọc theo prediction mới nhất đã persist |
| TC-ADM-REPORT-008 | Pagination/page size | Server trả meta total/page/page_size; filter được giữ khi đổi page/size |
| TC-ADM-REPORT-009 | API list timeout/5xx/403 | Error state, thông báo phù hợp và retry; không hiển thị stale rows như kết quả mới |
| TC-ADM-REPORT-010 | Mở chi tiết hợp lệ | Tải raw content, sender ID được phép xem, location, attachment metadata, predictions, reviews và history |
| TC-ADM-REPORT-011 | Detail report ID không tồn tại | Backend trả 404; frontend không dựng nội dung giả |
| TC-ADM-REPORT-012 | Citizen gọi Admin list/detail/history | Backend trả 403 |
| TC-ADM-REPORT-013 | Anonymous gọi Admin report API | Backend trả 401 |
| TC-ADM-REPORT-014 | Admin timeline có note, actor/internal IDs và attachment audit | Chỉ trả allowlisted action/time/status/review/category; private fields không xuất hiện |
| TC-ADM-REPORT-015 | Staff tải attachment READY | Dùng admin binary API, kiểm tra SHA-256, preview qua Blob URL |
| TC-ADM-REPORT-016 | Attachment PENDING/FAILED/QUARANTINED | Không gọi download API |
| TC-ADM-REPORT-017 | Attachment ID thuộc report khác nhưng thay report_id trên request | Backend trả 404; file và audit không bị thay đổi |
| TC-ADM-REPORT-018 | Review form gửi prediction của report khác | Backend từ chối; không thay đổi final category hoặc review history |
| TC-ADM-REPORT-019 | RECEIVER/ADMIN tạo review hợp lệ | Persisted prediction/category được kiểm tra; gửi CSRF; final category và PredictionReview atomically consistent |
| TC-ADM-REPORT-020 | Status transition hợp lệ/không hợp lệ | Backend cho phép transition theo workflow; invalid transition trả 409 |
| TC-ADM-REPORT-021 | RECEIVER reopen RESOLVED report | Backend trả 403; chỉ ADMIN có quyền reopen |
| TC-ADM-REPORT-022 | PATCH raw_content | Endpoint không tồn tại; trả 405 và raw_content trong DB không đổi |
| TC-ADM-REPORT-023 | Staff API trả metadata sender | Chỉ user_id được trả; email/phone không được lộ |
| TC-ADM-REPORT-024 | Citizen portal regression | Citizen route/layout/report history/detail/attachment workflow không bị thay đổi |

## Prompt 16 — Admin Report Map

| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| TC-ADM-MAP-001 | RECEIVER/ADMIN mở bản đồ với report có tọa độ hợp lệ | Marker lấy từ API thật, latitude/longitude đúng thứ tự WGS84 |
| TC-ADM-MAP-002 | Report thiếu cả hai tọa độ | Không trả khỏi Map API, không dựng marker thay thế |
| TC-ADM-MAP-003 | Tọa độ ngoài miền WGS84 hoặc chỉ có một vế | Database constraint từ chối; query API có điều kiện phòng vệ và frontend bỏ qua tọa độ sai |
| TC-ADM-MAP-004 | Lọc category và workflow status | Query parameters được gửi tới Backend; tập marker thay đổi theo response mới |
| TC-ADM-MAP-005 | Lọc từ ngày/đến ngày | Backend áp dụng UTC inclusive calendar dates; ngày đảo ngược trả 422 |
| TC-ADM-MAP-006 | Dữ liệu vượt quá một trang | API trả page/page_size/total; UI chỉ render 50 điểm/trang, page_size API không vượt 100 |
| TC-ADM-MAP-007 | Chọn marker | Popup và panel tóm tắt đúng mã, summary, category, submitted_at, status và link detail |
| TC-ADM-MAP-008 | Summary chứa HTML/script-like text | Hiển thị dưới dạng textContent, không thực thi HTML |
| TC-ADM-MAP-009 | Tile provider/configuration unavailable | Attribution vẫn theo cấu hình; hiển thị cảnh báo, marker/data không bị giả mạo |
| TC-ADM-MAP-010 | Map API lỗi hoặc trả rỗng | Error/retry hoặc empty state; không dựng marker mẫu |
| TC-ADM-MAP-011 | Anonymous/CITIZEN gọi Map API | Anonymous 401; CITIZEN 403 |
| TC-ADM-MAP-012 | Pan/zoom bản đồ | Không gửi request Map API mới; chỉ filter/pagination/refresh mới tải dữ liệu |
| TC-ADM-MAP-013 | Kiểm tra payload map | Không trả raw_content đầy đủ, address, user_id, email, phone hoặc attachment metadata |



## Prompt 14 — Admin Review & Report Workflow

| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| TC-ADM-WF-001 | RECEIVER review một prediction cùng report, category active và snapshot mới nhất | 201; lưu reviewer, note, action, previous/selected category; cập nhật final_category cùng transaction |
| TC-ADM-WF-002 | ADMIN review hợp lệ | Cho phép theo quyền RECEIVER/ADMIN |
| TC-ADM-WF-003 | CITIZEN gửi review | 403; không insert PredictionReview, không đổi final_category |
| TC-ADM-WF-004 | Category không tồn tại hoặc inactive | 422; dữ liệu không đổi |
| TC-ADM-WF-005 | Prediction ID thuộc report khác | 409; dữ liệu không đổi |
| TC-ADM-WF-006 | expected_latest_review_id/final_category không còn trùng snapshot | 409; không tạo review mới |
| TC-ADM-WF-007 | Hai review đồng thời cùng snapshot trên một report | Row lock tuần tự hóa; một request 201, request stale còn lại 409; chỉ một review commit |
| TC-ADM-WF-008 | Commit review transaction thất bại | Rollback cả PredictionReview và final_category; prediction cũ không đổi |
| TC-ADM-WF-009 | GET review history | Có reviewer, timestamp, CONFIRMED/CORRECTED, previous/selected category và note được phép xem |
| TC-ADM-WF-010 | Update/delete PredictionReview trực tiếp | PostgreSQL từ chối; history append-only |
| TC-ADM-WF-011 | Review thành công | Prediction cũ giữ nguyên ID, model, status, category và confidence; human review nằm ở PredictionReview |
| TC-ADM-WF-012 | SUBMITTED -> UNDER_REVIEW hoặc REJECTED | RECEIVER/ADMIN được phép |
| TC-ADM-WF-013 | UNDER_REVIEW -> IN_PROGRESS hoặc REJECTED | RECEIVER/ADMIN được phép |
| TC-ADM-WF-014 | IN_PROGRESS -> RESOLVED hoặc REJECTED | RECEIVER/ADMIN được phép |
| TC-ADM-WF-015 | RESOLVED -> CLOSED | RECEIVER/ADMIN được phép |
| TC-ADM-WF-016 | RESOLVED -> IN_PROGRESS | Chỉ ADMIN; RECEIVER nhận 403 |
| TC-ADM-WF-017 | REJECTED -> CLOSED | RECEIVER/ADMIN được phép |
| TC-ADM-WF-018 | Bất kỳ transition khác state machine hoặc rời CLOSED | 409; trạng thái DB không đổi |
| TC-ADM-WF-019 | expected_status cũ sau khi người khác cập nhật | 409; frontend refresh snapshot |
| TC-ADM-WF-020 | Commit status transaction thất bại | Rollback; report.status giữ nguyên |
| TC-ADM-WF-021 | Double submit trong lúc request đang chạy | Client in-flight guard + disabled controls chỉ gửi một request |
| TC-ADM-WF-022 | Review/status API trả 409 | Hiện conflict message và tải lại detail/history; không auto retry snapshot cũ |
| TC-ADM-WF-023 | Citizen Portal regression | Citizen report creation/history/detail và attachment flows không thay đổi |



## 17. Dataset API & validation — PostgreSQL integration (Prompt 17)

Các ca dưới đây phải chạy trên PostgreSQL trong Docker CI, sau migration và seed 11 danh mục. SQLite/mock database không thay thế concurrency/trigger acceptance.

| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| TC-DATA-007 | Dataset hợp lệ có đủ 11 category trong TRAIN và đủ 3 split | Validation thành công; sample_count, split_counts và class_distribution khớp DB |
| TC-DATA-008 | Dataset rỗng | Validation thất bại; không chuyển READY |
| TC-DATA-009 | Active catalog thiếu/thay một category code | Validation từ chối, đối chiếu đúng tập 11 mã chuẩn |
| TC-DATA-010 | TRAIN thiếu một category | Validation nêu chính xác category code còn thiếu |
| TC-DATA-011 | Thiếu TRAIN, VALIDATION hoặc TEST | Validation thất bại khi bất kỳ split nào không có labeled sample |
| TC-DATA-012 | Duplicate normalized fingerprint trong cùng/khác split | POST sample trả 409; validator cũng phát hiện duplicate đã tồn tại |
| TC-DATA-013 | Hai request POST sample đồng thời cùng Dataset/fingerprint | Chỉ một request tạo row; request còn lại 409; sample_count tăng đúng một |
| TC-DATA-014 | Validation lặp lại trên cùng snapshot/version | SHA-256 dataset_fingerprint và validation issues giống nhau |
| TC-DATA-015 | Fingerprint lưu khác normalized text | Validation thất bại và chỉ rõ sample sai fingerprint |
| TC-DATA-016 | Update/delete sample và tính lại statistics | sample_count/class_distribution phản ánh insert/update/delete trong cùng transaction |
| TC-DATA-017 | PATCH bỏ category của sample | category_id NULL và labeling_status chuyển UNLABELED theo request; không giữ category cũ |
| TC-DATA-018 | Freeze Dataset READY | Parent FROZEN; child version DRAFT clone đầy đủ sample; toàn bộ commit hoặc rollback |
| TC-DATA-019 | Sửa metadata/sample của FROZEN Dataset | API trả 409; DB trigger tiếp tục bảo vệ thao tác ngoài API |
| TC-DATA-020 | Validation đồng thời với sample update | Kết quả cuối không thể là READY dựa trên snapshot cũ; edit thành công phải invalidate về DRAFT |
| TC-DATA-021 | Trùng tên/version khi tạo child | PostgreSQL unique constraint gây rollback toàn transaction; parent không bị freeze dở dang |
| TC-DATA-022 | CITIZEN ACTIVE (kể cả allow-listed), RECEIVER/ADMIN ACTIVE không allow-listed và RECEIVER/ADMIN có account_status DISABLED/SUSPENDED dù allow-listed gọi mọi Dataset route | 403 trên toàn bộ read/mutation endpoints |
| TC-DATA-025 | RECEIVER/ADMIN ACTIVE được allow-list gọi mọi Dataset route | Read và mutation được phép; business validation/state errors vẫn được trả theo contract |
| TC-DATA-026 | Anonymous gọi Dataset read/write | 401; không phát sinh dữ liệu |
| TC-DATA-027 | DATASET_MANAGER_USER_IDS_CSV rỗng, sai UUID hoặc UUID trùng | Rỗng deny-all; config sai bị từ chối; UUID hợp lệ parse thành allow-list |
| TC-DATA-028 | Dataset POST thành công rồi GET/PATCH/list với test fixture | created_by tham chiếu user thật trong cùng PostgreSQL fixture/session; không có FK 500 hoặc GET 404 |
| TC-DATA-023 | Ghi dữ liệu rồi lỗi trước commit | Rollback không để lại row hoặc statistics dở dang |
| TC-DATA-024 | Dataset READY nhưng snapshot bị thay đổi ngoài API trước freeze | Freeze validation lại phát hiện fingerprint sai, trả 409, hạ trạng thái về DRAFT và không tạo child version |

Ghi chú: TC-DATA-013 và TC-DATA-020 dùng các Session/connection PostgreSQL riêng, barrier đồng bộ trong test, không chỉ gọi tuần tự hai lần trên một Session. API-level concurrency test không thay thế đề xuất khóa/unique constraint cho SQL writer trực tiếp được ghi trong Database Design.


Authorization test note: TC-DATA-022 và TC-DATA-025..028 phải chạy trong Docker PostgreSQL. Test phải tạo row users thật; không mock/bỏ FK. Permission test có thể override principal và Settings allow-list, nhưng Database dependency của route phải dùng cùng fixture Session để xác minh transaction/foreign-key semantics.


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

Additional auth semantics verified in the same backend suite: SUSPENDED/DISABLED account is rejected with 403; an ACTIVE account whose session_version was revoked remains 401. Database enum does not contain an INACTIVE literal.


## Prompt 18 — Dataset CSV Import test inventory

| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| TC-DATA-CSV-001 | CSV UTF-8 và UTF-8 BOM | Parse đúng, SHA-256 theo đúng byte file |
| TC-DATA-CSV-002 | File rỗng, NUL/binary, encoding sai/control character | Từ chối an toàn |
| TC-DATA-CSV-003 | Thiếu header, header trùng/blank/unknown/whitespace sai | Từ chối kèm lỗi file/header |
| TC-DATA-CSV-004 | Sai số cột hoặc sai quoting | Lỗi theo physical line, không import |
| TC-DATA-CSV-005 | File vượt byte limit hoặc row limit | 413, không ghi dữ liệu |
| TC-DATA-CSV-006 | Text rỗng/quá dài, header field sai giới hạn | Báo dòng/cột, không commit |
| TC-DATA-CSV-007 | Category sai/inactive hoặc labeling_status sai | Báo category/status; không đoán nhãn |
| TC-DATA-CSV-008 | Split sai, LABELED thiếu split, non-LABELED có split | Từ chối; không tự sửa split |
| TC-DATA-CSV-009 | Duplicate normalized fingerprint trong file hoặc đã tồn tại | Báo lỗi duplicate; không âm thầm bỏ sample |
| TC-DATA-CSV-010 | source_report/source_review sai, không tồn tại hoặc không khớp | Từ chối source provenance |
| TC-DATA-CSV-011 | Preview hợp lệ | Trả preview/errors/token; không insert DatasetSample |
| TC-DATA-CSV-012 | Confirm thành công | Tất cả sample + statistics + receipt commit trong transaction |
| TC-DATA-CSV-013 | Lỗi giữa transaction | Rollback toàn bộ sample và receipt |
| TC-DATA-CSV-014 | Retry cùng file/Dataset | Trả receipt hiện có, không insert duplicate |
| TC-DATA-CSV-015 | Hai request import cùng lúc | Parent Dataset lock tuần tự hóa; chỉ một commit/receipt |
| TC-DATA-CSV-016 | Dataset FROZEN/ARCHIVED | 409, không ghi sample |
| TC-DATA-CSV-017 | Anonymous/không có dataset.manage | 401/403; không xử lý import |
| TC-DATA-CSV-018 | READY Dataset nhận import | Commit làm READY invalidated về DRAFT |

Các test PostgreSQL phải xác minh foreign key thực tế, row lock, rollback, statistics, provenance JSONB và concurrent idempotency. Frontend tests phải xác minh chọn file không upload, preview phải do người dùng gọi rõ ràng và confirm không hiện nếu có row errors.


### Prompt 18 — final Docker CI evidence

- Exact code/test PR head: `0fd610dbb59cc8814ad1b0cc001650eab4f49885`.
- GitHub Actions pull_request run [#597 — SUCCESS](https://github.com/khanh0102102/st-nlp/actions/runs/47086717520); push run [#596 — SUCCESS](https://github.com/khanh0102102/st-nlp/actions/runs/47086710331).
- Frontend type-check/lint; 22 test files and 147 tests passed.
- PostgreSQL/backend integration + full backend suite: 233 passed, 1 skipped, 10 warnings.
- Neural CPU tests: 8 passed.
- Docker Compose validation and all application/test images built; migrations/seed verified exactly 11 category codes.
- ML trainer CLI smoke, stack startup, frontend/API health, API liveness/readiness and CI cleanup passed.
- This validates code against synthetic fixtures; it does not prove real-data licensing, consent, PII/privacy review, adjudication, or model quality.


| TC-DATA-CSV-019 | Multipart request không có Content-Length | 411 trước multipart parsing; body không được spool vào temporary upload file |


## Prompt 19 — Dataset Management UI test inventory

| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| TC-DATA-UI-001 | Dataset list tải dữ liệu thật, filter status và phân trang | Request gửi status/page/page_size; total và page hiển thị theo Backend |
| TC-DATA-UI-002 | Dataset list rỗng hoặc API lỗi | Empty/error state và retry; không dùng mock production data |
| TC-DATA-UI-003 | Tạo Dataset với tên/version hợp lệ | POST dùng CSRF; thành công điều hướng đến Dataset detail |
| TC-DATA-UI-004 | Tên/version chỉ có whitespace hoặc trùng cặp tên/version | Chặn blank ở UI; hiển thị lỗi validation/409 từ Backend |
| TC-DATA-UI-005 | Dataset detail và metadata update | Hiển thị response Backend; PATCH chỉ gửi field hỗ trợ; FROZEN/ARCHIVED read-only |
| TC-DATA-UI-006 | Sample pagination và filter split/labeling_status/category_code kết hợp | Mọi filter gửi server-side; page/page_size và total khớp response |
| TC-DATA-UI-007 | Search text, ký tự %, _, backslash và q vượt giới hạn | Tìm kiếm server-side; wildcard được coi là ký tự literal; q quá dài bị 422 |
| TC-DATA-UI-008 | Tạo LABELED sample thiếu category/split hoặc source IDs chỉ có một vế | UI chặn thiếu field; Backend vẫn validate; source report/review phải đi cùng |
| TC-DATA-UI-009 | Sửa sample và thay đổi labeling/category/split/text | Gọi PATCH đúng fields; refresh Dataset statistics và sample list |
| TC-DATA-UI-010 | Xóa sample | Có confirmation; DELETE chỉ chạy sau xác nhận; cập nhật count/distribution |
| TC-DATA-UI-011 | Duplicate sample, source report/review không khớp hoặc sample frozen | Hiển thị lỗi Backend/409; không tự retry mutation |
| TC-DATA-UI-012 | Validate Dataset hợp lệ/không hợp lệ | Render valid, issues, split counts, sample counts, class distribution và Dataset fingerprint từ API |
| TC-DATA-UI-013 | Phân biệt sample fingerprint và Dataset snapshot fingerprint | Hai giá trị có nhãn riêng; UI không tự tính lại |
| TC-DATA-UI-014 | Metadata/sample mutation làm READY mất hiệu lực | Hiển thị dataset_status do Backend trả về; xóa validation result cũ |
| TC-DATA-UI-015 | Freeze/version trên READY | Confirmation trước request; response phải có frozen parent và child DRAFT; hiển thị liên kết version |
| TC-DATA-UI-016 | Freeze khi dữ liệu đã thay đổi đồng thời | Backend 409; refresh detail/samples; không thông báo freeze thành công |
| TC-DATA-UI-017 | FROZEN/ARCHIVED Dataset | Ẩn mọi mutation controls; thao tác trực tiếp vẫn bị Backend từ chối |
| TC-DATA-UI-018 | Dataset API trả 401/403 ở list/detail/sample/mutation | 401 theo AuthContext; 403 xóa/ẩn Dataset data và mutation controls, chỉ retry sau đó |
| TC-DATA-UI-019 | CSV file selection, preview, validation lỗi, confirm | Chọn file không upload; preview/confirm rõ ràng; confirm chỉ khi can_import=true và dùng CSRF |
| TC-DATA-UI-020 | CSV import thành công/replay | Receipt hiển thị import ID, filename, file hash, total rows, sample count, validation/result, actor/time; replay không insert lần nữa |
| TC-DATA-UI-021 | CSV preview/import trả 403 | Ẩn Dataset, file preview và receipt; không gọi thêm confirm/mutation trước retry |
| TC-DATA-UI-022 | Permission không có dataset.manage dù role là RECEIVER/ADMIN | Không suy luận permission từ role; Backend 403 là nguồn quyết định |

Backend category/search/filter tests phải chạy với PostgreSQL trong Docker. Frontend tests xác minh request arguments, CSRF, trạng thái loading/error/empty, confirmation và hành vi 401/403; test dùng fixtures chỉ là test fixture, không được đưa mock data vào production UI.


### Prompt 19 — Docker CI evidence

- Exact implementation head: `5411ca0f5c5f72dd36fcc7545eedcfd25a9b6d4b`.
- GitHub Actions push run [#628 — SUCCESS](https://github.com/khanh0102102/st-nlp/actions/runs/47118474384).
- Frontend: type-check + lint passed; 24 test files / 164 tests passed.
- Backend/PostgreSQL: migration/seed and full API/database tests passed; 234 passed, 1 skipped, 10 warnings. Includes the Prompt 19 category + text-search + PostgreSQL pagination test.
- Neural CPU tests: 8 passed; ML trainer CLI smoke: PASS.
- Docker Compose validation, application/test image builds, application stack startup, frontend/API health, API liveness/readiness and cleanup: PASS.
- CI uses synthetic fixtures. It is not production deployment or evidence that real-data source rights, consent, PII/privacy or model quality are approved.
- PR [#24](https://github.com/khanh0102102/st-nlp/pull/24) targets `main`; the PR has not been merged at the time of this test inventory revision. PR #21 remains open and separate.


### Prompt 19 — final Docker CI verification after PostgreSQL filter-test correction

- Exact code/test head: `85586f41e6dca25c0825bacf8a24066d7cb962e9`.
- GitHub Actions push run [#635 — SUCCESS](https://github.com/khanh0102102/st-nlp/actions/runs/47122389334); pull_request run [#636 — SUCCESS](https://github.com/khanh0102102/st-nlp/actions/runs/47122401851).
- Frontend: TypeScript/type-check + lint passed; 24 test files / 164 tests passed.
- Backend/PostgreSQL: migration/seed and API/database suite passed; 234 passed, 1 skipped, 10 warnings. The consolidated sample query test verifies combined category/text/split filters, pagination total, literal `%`, `_`, backslash, invalid category and q length limit.
- Neural CPU tests: 8 passed; ML trainer CLI smoke: PASS.
- Docker Compose validation, application/test image builds, stack startup, frontend/API health, API liveness/readiness and cleanup: PASS.
- CI uses synthetic fixtures; no production deployment, real-data rights/consent/PII approval or model quality certification is implied.


## Prompt 22 — Authenticated inference

| Test | Scenario | Expected result |
|---|---|---|
| INFER-001 | Missing/invalid internal bearer token | 401 before request body parsing; no token is logged |
| INFER-002 | Malformed or oversized request | Deterministic 4xx response; no prediction is created |
| INFER-003 | No active model / inactive model | Readiness or inference fails explicitly; no fallback label/score |
| INFER-004 | Artifact missing, outside root, or checksum mismatch | Model load fails and readiness stays unavailable |
| INFER-005 | Preprocessing/label schema/map mismatch | Model load fails; only the canonical 11-category map is accepted |
| INFER-006 | NB/SVM prediction | Training preprocessing parity; NB uncalibrated probability and SVM raw decision score preserve distinct types |
| INFER-007 | Inference timeout or execution failure | Report remains persisted; prediction is `INFERENCE_FAILED` with null category/score |
| INFER-008 | Registry activation + report POST through Compose inference service | Prediction and preprocessing metadata persist and report response reflects the database rows |

`test_inference_e2e.py` is gated by `RUN_INFERENCE_E2E=1` and runs through the dedicated Compose service after API/DB startup. Local Docker run passed (1 test). Its synthetic fixture proves integration mechanics, not model quality; CI must discard its test database and artifact volumes.
