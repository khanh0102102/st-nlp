# REQUIREMENTS TRACEABILITY MATRIX — ST-NLP

| Thuộc tính | Giá trị |
|---|---|
| Phiên bản | 0.2 |
| Cập nhật | 2026-12-04 |
| Baseline | main commit `7047175560ce44145e667068086c03c155a9d301`; Prompt 25 governance documentation is tracked in the current working branch |
| Nguồn yêu cầu | BRD.md, SRS.md, CLASSIFICATION_SPECIFICATION.md |
| Trạng thái | RTM cập nhật theo source và Docker CI evidence; nhiều yêu cầu lớn còn PARTIAL/NOT_STARTED |

## 1. Quy ước

- Mỗi dòng ánh xạ một Requirement ID trong SRS; BRD được ánh xạ tổng hợp ở mục 3.
- API column là endpoint/route theo hợp đồng; trạng thái triển khai xem cùng Implementation Status và source code.
- Database là baseline 12 business tables; PostgreSQL/SQLAlchemy/Alembic implementation có trên feature branch.
- Test IDs là mapping tới inventory; execution evidence được ghi theo CI run/commit trong Implementation Status và TEST_CASES.
- NOT_STARTED nghĩa là chưa có code. BLOCKED nghĩa là phải có quyết định/phụ thuộc trước khi triển khai đầy đủ.
- Không đồng nhất test pass của một invariant với việc hoàn tất toàn bộ requirement lớn; dùng PARTIAL khi chỉ có coverage một phần.

## 2. Ma trận chi tiết SRS

| Requirement ID | Yêu cầu | Module owner | Tài liệu/code scope | API dự kiến | DB tables | Test cases | Status | Blocker/gap |
|---|---|---|---|---|---|---|---|---|
| FR-AUTH-01 | Hệ thống phải cho phép người dân bắt đầu đăng nhập bằng Google OAuth | Identity & Authorization | SECURITY_DESIGN, API_SPECIFICATION | /api/v1/auth/*; admin route guards | users | TC-AUTH-001..008 | NOT_STARTED | — |
| FR-AUTH-02 | Backend phải xác minh callback/token từ Google; không tin dữ liệu nhận trực tiếp từ client | Identity & Authorization | SECURITY_DESIGN, API_SPECIFICATION | /api/v1/auth/*; admin route guards | users | TC-AUTH-001..008 | NOT_STARTED | — |
| FR-AUTH-03 | Hệ thống phải tạo hoặc liên kết tài khoản người dân theo định danh nhà cung cấp an toàn | Identity & Authorization | SECURITY_DESIGN, API_SPECIFICATION | /api/v1/auth/*; admin route guards | users | TC-AUTH-001..008 | NOT_STARTED | — |
| FR-AUTH-04 | Người dùng phải có thể đăng xuất và kết thúc phiên | Identity & Authorization | SECURITY_DESIGN, API_SPECIFICATION | /api/v1/auth/*; admin route guards | users | TC-AUTH-001..008 | NOT_STARTED | — |
| FR-AUTH-05 | Hệ thống phải cung cấp cổng quản trị riêng về URL/route và kiểm tra role trước khi truy cập | Identity & Authorization | SECURITY_DESIGN, API_SPECIFICATION | /api/v1/auth/*; admin route guards | users | TC-AUTH-001..008 | DONE | Admin routes/layout và role guard theo RECEIVER/ADMIN; staff login qua API sẵn có; không có self-registration. |
| FR-AUTH-06 | Backend phải thực thi quyền trên từng API/tài nguyên; không chỉ dựa vào route guard của Frontend | Identity & Authorization | SECURITY_DESIGN, API_SPECIFICATION | /api/v1/auth/*; admin route guards | users | TC-AUTH-001..008 | DONE | Backend require_roles/permission policy được kiểm thử ma trận CITIZEN/RECEIVER/ADMIN, anonymous 401 và revoked-session 401. |
| FR-AUTH-07 | Cơ chế cấp tài khoản và đăng nhập cán bộ phải được cấu hình an toàn; phương thức cụ thể TBD | Identity & Authorization | SECURITY_DESIGN, API_SPECIFICATION | /api/v1/auth/*; admin route guards | users | TC-AUTH-001..008 | PARTIAL | Staff login/password policy và provisioning CLI đã có; chưa có UI quản trị tài khoản/MFA hoặc live operator acceptance. |
| FR-CIT-01 | Người dân có thể xem thông tin hồ sơ của chính mình | Citizen Profile | SRS, SECURITY_DESIGN, API_SPECIFICATION | GET/PATCH /api/v1/citizen/profile | users | TC-CIT-001..002 | NOT_STARTED | Bổ sung test hồ sơ Citizen; chốt field hồ sơ được phép sửa. |
| FR-CIT-02 | Người dân chỉ được sửa các trường hồ sơ được cho phép | Citizen Profile | SRS, SECURITY_DESIGN, API_SPECIFICATION | GET/PATCH /api/v1/citizen/profile | users | TC-CIT-001..002 | NOT_STARTED | Bổ sung test hồ sơ Citizen; chốt field hồ sơ được phép sửa. |
| FR-CIT-03 | Hệ thống phải lưu định danh Google ổn định và tránh dùng email làm định danh duy nhất nếu provider hỗ trợ subject ID | Citizen Profile | SRS, SECURITY_DESIGN, API_SPECIFICATION | GET/PATCH /api/v1/citizen/profile | users | TC-CIT-001..002 | NOT_STARTED | Bổ sung test hồ sơ Citizen; chốt field hồ sơ được phép sửa. |
| FR-INC-01 | Người dân đã đăng nhập có thể tạo phản ánh mới | Incident | SRS, DATABASE_DESIGN, API_SPECIFICATION, UI_UX_SPECIFICATION | POST/GET /api/v1/citizen/reports; upload API TBD | reports | TC-INC-001..003, TC-REPORT-001/005 | PARTIAL | Endpoint and regression tests PASS; Google OAuth/Citizen Portal and user journey remain incomplete. |
| FR-INC-02 | Phản ánh phải có nội dung văn bản hợp lệ theo giới hạn cấu hình | Incident | SRS, DATABASE_DESIGN, API_SPECIFICATION, UI_UX_SPECIFICATION | POST/GET /api/v1/citizen/reports; upload API TBD | reports | TC-INC-001..003, TC-REPORT-002/008 | PARTIAL | Empty/whitespace validation and raw text tests exist; full portal/limit contract QA remains. |
| FR-INC-03 | Người dân có thể tải lên ảnh theo định dạng, số lượng và dung lượng được cấu hình | Attachment + Citizen UI | SRS, DATABASE_DESIGN, API_SPECIFICATION, UI_UX_SPECIFICATION | POST/GET /api/v1/citizen/reports; upload API TBD | report_attachments | TC-INC-004..009, TC-SEC-003 | NOT_STARTED | Chốt storage, MIME/count/size/retention. |
| FR-INC-04 | Giao diện phải hiển thị preview ảnh ngay sau khi chọn file, trước khi gửi | Attachment + Citizen UI | SRS, DATABASE_DESIGN, API_SPECIFICATION, UI_UX_SPECIFICATION | POST/GET /api/v1/citizen/reports; upload API TBD | report_attachments | TC-INC-004..009, TC-SEC-003 | NOT_STARTED | Chốt storage, MIME/count/size/retention. |
| FR-INC-05 | Người dân có thể bỏ ảnh đã chọn hoặc thay bằng ảnh khác trước khi submit | Attachment + Citizen UI | SRS, DATABASE_DESIGN, API_SPECIFICATION, UI_UX_SPECIFICATION | POST/GET /api/v1/citizen/reports; upload API TBD | report_attachments | TC-INC-004..009, TC-SEC-003 | NOT_STARTED | Chốt storage, MIME/count/size/retention. |
| FR-INC-06 | Hệ thống phải kiểm tra file ở cả client và server; server là nơi quyết định cuối cùng | Attachment + Citizen UI | SRS, DATABASE_DESIGN, API_SPECIFICATION, UI_UX_SPECIFICATION | POST/GET /api/v1/citizen/reports; upload API TBD | report_attachments | TC-INC-004..009, TC-SEC-003 | NOT_STARTED | Chốt storage, MIME/count/size/retention. |
| FR-INC-07 | Người dân có thể chọn/chỉnh marker vị trí và xác nhận tọa độ trước khi gửi | Location + Incident | SRS, DATABASE_DESIGN, API_SPECIFICATION, UI_UX_SPECIFICATION | POST/GET /api/v1/citizen/reports | reports | TC-LOC-001..010, TC-DB-001 | PARTIAL | Leaflet picker, WGS84 validation, one-shot geolocation and GET detail read-back implemented; live browser/device and public tile-provider verification remain. |
| FR-INC-08 | Hệ thống phải lưu người tạo, thời điểm, nội dung, vị trí và tham chiếu file liên quan | Location + Incident | SRS, DATABASE_DESIGN, API_SPECIFICATION, UI_UX_SPECIFICATION | POST/GET /api/v1/citizen/reports; upload API TBD | reports | TC-INC-010..012, TC-DB-001 | NOT_STARTED | — |
| FR-INC-09 | Người dân có thể xem danh sách và chi tiết phản ánh của chính mình | Citizen Portal | SRS, DATABASE_DESIGN, API_SPECIFICATION, UI_UX_SPECIFICATION | GET /api/v1/citizen/reports; GET /{report_id} | reports, report_attachments | TC-CIT-HIST-001..003, TC-CIT-HIST-008, TC-CIT-HIST-013, TC-CIT-HIST-015..018, TC-CIT-HIST-020, TC-CIT-HIST-023 | DONE | PR #15; Docker CI runs #295/#296 SUCCESS on final commit `3d744a2`; 13 frontend files / 90 tests passed. Server pagination/page size/refresh, location, private preview/lightbox/retry and raw_content read-only regression tests passed. |
| FR-INC-10 | Người dân có thể xem kết quả AI và trạng thái được phép công bố của phản ánh mình gửi | Citizen Portal | SRS, API_SPECIFICATION, UI_UX_SPECIFICATION | GET /{report_id}/prediction; GET /{report_id}/history | predictions, preprocessing_runs, model_versions, incident_categories | TC-CIT-HIST-004..007, TC-CIT-HIST-014, TC-CIT-HIST-019, TC-CIT-HIST-024 | DONE | Latest persisted AI status in list; detail model version/time and AI-vs-human separation verified by Docker CI runs #295/#296 SUCCESS; frontend suite 90/90. |
| FR-INC-11 | Người dân không được đọc/sửa phản ánh của tài khoản khác | Citizen Authorization | SRS, SECURITY_DESIGN, API_SPECIFICATION | All citizen report read APIs and owner-scoped attachment download | reports, report_attachments | TC-CIT-HIST-008..011, TC-CIT-HIST-017..018, TC-CIT-HIST-021, TC-REPORT-004, TC-UPLOAD-005 | DONE | Owner + attachment/report ID scoping, unauthenticated 401, wrong-role 403, stale/revoked session 401, Admin API isolation and private download tests passed in backend PostgreSQL suite: 157 passed, 1 skipped (runs #295/#296). |
| FR-AI-01 | Hệ thống phải tiền xử lý văn bản trước khi đưa vào model theo pipeline có version | NLP Preprocessing | PREPROCESSING, MODEL_DESIGN, DATABASE_DESIGN | Internal NLP pipeline; GET /citizen/reports/{id}/prediction | preprocessing_runs | TC-AI-003..004, TC-DB-002 | IMPLEMENTED | Inference enforces the supported versioned preprocessing path; existing no-model failure behavior remains. |
| FR-AI-02 | Hệ thống phải dự đoán một nhãn thuộc danh mục 11 nhóm hoặc trả trạng thái không thể dự đoán khi lỗi/đầu vào không hợp lệ | Prediction + Model Registry | PREPROCESSING, MODEL_DESIGN, DATABASE_DESIGN | Internal NLP pipeline; GET /citizen/reports/{id}/prediction | preprocessing_runs, predictions, model_versions, incident_categories | TC-AI-001..009, TC-DB-003..004 | IMPLEMENTED | Active model and report-to-inference E2E mechanics are implemented; synthetic data does not prove model quality. |
| FR-AI-03 | Kết quả cần lưu nhãn, confidence/score, thời điểm và model version | Prediction + Model Registry | PREPROCESSING, MODEL_DESIGN, DATABASE_DESIGN | Internal NLP pipeline; GET /citizen/reports/{id}/prediction | preprocessing_runs, predictions, model_versions, incident_categories | TC-AI-001..009, TC-DB-003..004 | IMPLEMENTED | Prediction persists model, category and score semantics; synthetic test data is not quality evidence. |
| FR-AI-04 | Kết quả AI phải được phân biệt với nhãn đã được cán bộ kiểm duyệt | Prediction + Model Registry | PREPROCESSING, MODEL_DESIGN, DATABASE_DESIGN | Internal NLP pipeline; GET /citizen/reports/{id}/prediction | preprocessing_runs, predictions, model_versions, incident_categories | TC-AI-001..009, TC-DB-003..004 | PARTIAL | Prediction/review remain separate; successful inference E2E uses synthetic mechanics only. |
| FR-AI-05 | Lỗi inference không được làm mất phản ánh đã tiếp nhận | Prediction + Model Registry | PREPROCESSING, MODEL_DESIGN, DATABASE_DESIGN | Internal NLP pipeline; GET /citizen/reports/{id}/prediction | preprocessing_runs, predictions, model_versions, incident_categories | TC-AI-001..009, TC-DB-003..004, TC-CAT-007..009 | DONE | Report persists when service is missing, returns HTTP error or malformed body; failure has no label/score. |
| FR-AI-06 | Có thể cấu hình ngưỡng hỗ trợ chuyển kiểm duyệt; ngưỡng cụ thể TBD | Prediction + Model Registry | PREPROCESSING, MODEL_DESIGN, DATABASE_DESIGN | Internal NLP pipeline; GET /citizen/reports/{id}/prediction | preprocessing_runs, predictions, model_versions, incident_categories | TC-AI-001..009, TC-DB-003..004, TC-CAT-007..009 | NOT_STARTED | Chốt confidence semantics/threshold. |
| FR-AI-07 | Hệ thống phải hỗ trợ các mô hình Naive Bayes, SVM, CNN 1D và LSTM trong phạm vi nghiên cứu | Prediction + Model Registry | PREPROCESSING, MODEL_DESIGN, DATABASE_DESIGN | Internal NLP pipeline; GET /citizen/reports/{id}/prediction | preprocessing_runs, predictions, model_versions, incident_categories | TC-AI-001..009, TC-DB-003..004, TC-CAT-007..009 | PARTIAL | NB/SVM and neural family loaders are implemented; approved production Dataset/model availability remains pending. |
| FR-AI-08 | Dự đoán phải ghi nhận pipeline/model version để tái lập và truy vết | Prediction + Model Registry | PREPROCESSING, MODEL_DESIGN, DATABASE_DESIGN | Internal NLP pipeline; GET /citizen/reports/{id}/prediction | preprocessing_runs, predictions, model_versions, incident_categories | TC-AI-001..009, TC-DB-003..004, TC-CAT-007..009 | IMPLEMENTED | Registry model and preprocessing versions persist through existing prediction/preprocessing references. |
| FR-ADM-01 | Cán bộ có quyền có thể xem danh sách phản ánh theo bộ lọc được phép | Admin Incident | SRS, API_SPECIFICATION, SECURITY_DESIGN, DATABASE_DESIGN | GET /api/v1/admin/reports; POST/GET /admin/reports/{id}/reviews; PATCH status | users, reports, predictions, prediction_reviews, incident_categories | TC-ADM-REPORT-001..009, TC-ADM-REPORT-012..013 | DONE | Server-side query theo ID/content, category/status/UTC date/latest prediction status; meta pagination và role tests. |
| FR-ADM-02 | Cán bộ có thể xem nội dung, ảnh, vị trí, dự đoán và lịch sử liên quan | Admin Incident | SRS, API_SPECIFICATION, SECURITY_DESIGN, DATABASE_DESIGN | GET /api/v1/admin/reports; POST/GET /admin/reports/{id}/reviews; PATCH status | users, reports, predictions, prediction_reviews, incident_categories | TC-ADM-REPORT-010..017, TC-ADM-REPORT-023 | DONE | Detail UI/API, private attachment preview, location, prediction/review/timeline và sanitized sender data; IDOR test. |
| FR-ADM-03 | Cán bộ có thể xác nhận nhãn AI đề xuất | Review + Incident Workflow | SRS, API_SPECIFICATION, SECURITY_DESIGN, DATABASE_DESIGN | GET /api/v1/admin/reports; POST/GET /admin/reports/{id}/reviews; PATCH status | users, reports, predictions, prediction_reviews, incident_categories | TC-ADM-WF-001..009 | PARTIAL | Optimistic review token, append-only history, role/category/prediction checks and concurrent lock/rollback tests; live successful-AI data acceptance remains deployment-level. |
| FR-ADM-04 | Cán bộ có thể chọn nhãn khác trong danh mục được duyệt | Review + Incident Workflow | SRS, API_SPECIFICATION, SECURITY_DESIGN, DATABASE_DESIGN | GET /api/v1/admin/reports; POST/GET /admin/reports/{id}/reviews; PATCH status | users, reports, predictions, prediction_reviews, incident_categories | TC-REV-001..007, TC-DB-005..007 | DONE | RECEIVER/ADMIN can choose active categories in the 11-category catalog; endpoint and DB consistency tests PASS. |
| FR-ADM-05 | Mỗi review phải lưu người thực hiện, thời điểm, nhãn trước/sau và ghi chú/lý do theo chính sách | Review + Incident Workflow | SRS, API_SPECIFICATION, SECURITY_DESIGN, DATABASE_DESIGN | GET /api/v1/admin/reports; POST/GET /admin/reports/{id}/reviews; PATCH status | users, reports, predictions, prediction_reviews, incident_categories | TC-ADM-WF-001, TC-ADM-WF-009 | DONE | Review API/UI returns reviewer, timestamp, previous/selected category, action and note; verified by API history test. |
| FR-ADM-06 | Hệ thống phải giữ lại prediction ban đầu, không ghi đè bằng nhãn review | Review + Incident Workflow | SRS, API_SPECIFICATION, SECURITY_DESIGN, DATABASE_DESIGN | GET /api/v1/admin/reports; POST/GET /admin/reports/{id}/reviews; PATCH status | users, reports, predictions, prediction_reviews, incident_categories | TC-ADM-WF-008, TC-ADM-WF-010..011 | DONE | Review integration asserts original prediction row unchanged; PostgreSQL review/prediction append-only guards remain authoritative. |
| FR-ADM-07 | Cán bộ chỉ được chuyển trạng thái theo quyền và transition hợp lệ | Review + Incident Workflow | SRS, API_SPECIFICATION, SECURITY_DESIGN, DATABASE_DESIGN | GET /api/v1/admin/reports; POST/GET /admin/reports/{id}/reviews; PATCH status | users, reports, predictions, prediction_reviews, incident_categories | TC-ADM-WF-012..020 | DONE | Full existing workflow matrix, ADMIN-only reopen, optimistic expected_status 409, and commit rollback covered by PostgreSQL API tests. |
| FR-ADM-08 | Hệ thống phải cung cấp lịch sử kiểm duyệt có thể tra cứu | Review + Incident Workflow | SRS, API_SPECIFICATION, SECURITY_DESIGN, DATABASE_DESIGN | GET /api/v1/admin/reports; POST/GET /admin/reports/{id}/reviews; PATCH status | users, reports, predictions, prediction_reviews, incident_categories | TC-ADM-WF-001, TC-ADM-WF-009 | DONE | Review history exposes reviewer, time, action, previous/selected category and note; API/UI refresh after review. |
| FR-DASH-01 | Dashboard hiển thị tổng số phản ánh theo quyền truy cập | Dashboard | UI_UX_SPECIFICATION, API_SPECIFICATION, DATABASE_DESIGN, PROMPT_15_ADMIN_DASHBOARD | GET /api/v1/admin/dashboard/summary | reports, incident_categories, predictions, prediction_reviews | TC-DASH-001..016 | DONE | Summary và latest-prediction pending-review aggregation được PostgreSQL integration tests xác minh; Docker CI #379 PASS (backend 177 passed, 1 skipped). |
| FR-DASH-02 | Dashboard thống kê theo 11 danh mục | Dashboard | UI_UX_SPECIFICATION, API_SPECIFICATION, DATABASE_DESIGN, PROMPT_15_ADMIN_DASHBOARD | GET /api/v1/admin/dashboard/categories | reports, incident_categories | TC-DASH-001..016 | DONE | Active catalog outer join giữ đủ 11 category và count 0; chart/table dùng dữ liệu Backend; PostgreSQL test và Docker CI #379 PASS. |
| FR-DASH-03 | Hỗ trợ lọc theo thời gian/trạng thái/danh mục khi có dữ liệu tương ứng | Dashboard | UI_UX_SPECIFICATION, API_SPECIFICATION, DATABASE_DESIGN, PROMPT_15_ADMIN_DASHBOARD | GET /api/v1/admin/dashboard/summary; GET /api/v1/admin/dashboard/categories | reports, incident_categories | TC-DASH-004..016 | DONE | Shared filter semantics, UTC boundaries, invalid filter 422, combined filters, frontend apply/reset và loading states đã được test; Docker CI #379 PASS. |
| FR-DASH-04 | Hiển thị vị trí phản ánh trên bản đồ | Map + Location | UI_UX_SPECIFICATION, API_SPECIFICATION, DATABASE_DESIGN | GET /api/v1/admin/map/reports | reports, incident_categories | TC-ADM-MAP-001..003, TC-ADM-MAP-007 | DONE | Leaflet dùng chung, marker từ tọa độ WGS84 đã lưu; thiếu tọa độ không được hiển thị. |
| FR-DASH-05 | Marker/cluster phải tuân theo bộ lọc và quyền truy cập | Map + Location | UI_UX_SPECIFICATION, API_SPECIFICATION, DATABASE_DESIGN | GET /api/v1/admin/map/reports | reports, incident_categories | TC-ADM-MAP-004..006, TC-ADM-MAP-009..013 | DONE | Filter server-side status/category/UTC date; pagination 50 mặc định, tối đa 100; role kiểm tra Backend. Không có clustering/viewport loading trong baseline bounded-page. |
| FR-DASH-06 | Khi chọn marker, người dùng quản trị có quyền có thể mở chi tiết phản ánh | Map + Location | UI_UX_SPECIFICATION, API_SPECIFICATION, DATABASE_DESIGN | GET /api/v1/admin/map/reports; GET /api/v1/admin/reports/{report_id} | reports, incident_categories | TC-ADM-MAP-007..008 | DONE | Popup/panel dùng DOM textContent và link detail; không trả PII/địa chỉ. |
| FR-DATA-01 | Người có quyền có thể tạo, xem, cập nhật và lưu trữ Dataset | Dataset | DATASET_SPECIFICATION, DATABASE_DESIGN, API_SPECIFICATION, UI_UX_SPECIFICATION | /api/v1/admin/datasets/* | datasets, dataset_samples, incident_categories, reports, prediction_reviews | TC-DATA-001..002; Prompt 19 UI tests | PARTIAL | Dataset create/read/metadata update UI; API không có Dataset delete/archive mutation. Freeze thực hiện qua tạo child version. |
| FR-DATA-02 | Dataset Sample phải thuộc Dataset hoặc version được xác định | Dataset | DATASET_SPECIFICATION, DATABASE_DESIGN, API_SPECIFICATION, UI_UX_SPECIFICATION | /api/v1/admin/datasets/{id}/samples; /api/v1/admin/datasets/samples/{sample_id} | datasets, dataset_samples | TC-DATA-001..002; Prompt 19 detail/pagination tests | PARTIAL | Sample list/create/update/delete UI dùng Dataset ID theo API; child version được Backend tạo và clone samples. |
| FR-DATA-03 | Có thể thêm/import, sửa nhãn, loại bỏ hoặc đánh dấu sample theo quyền | Dataset Sample + Validation | DATASET_SPECIFICATION, DATABASE_DESIGN, API_SPECIFICATION, UI_UX_SPECIFICATION, PROMPT_25_DATASET_GOVERNANCE | POST/PATCH/DELETE sample; CSV preview/import API | datasets, dataset_samples, reports, prediction_reviews | TC-DATA-003..006; TC-DATA-CSV-011..018; Prompt 19 sample/CSV UI tests | PARTIAL | CRUD/import mechanics có; source rights, consent/notice, PII approval và per-row batch trace không được API kiểm tra. Governance test cases là Proposed, chưa automated; xem PROMPT_25. |
| FR-DATA-04 | Hệ thống phải validate schema, nhãn, dữ liệu rỗng và trùng lặp theo quy tắc | Dataset Sample + Validation | DATASET_SPECIFICATION, DATABASE_DESIGN, API_SPECIFICATION, UI_UX_SPECIFICATION | POST /api/v1/admin/datasets/{id}/validate; CSV preview/import API | datasets, dataset_samples, incident_categories | TC-DATA-003..006; TC-DATA-CSV-001..010; Prompt 19 validation tests | PARTIAL | UI chỉ hiển thị validation response chính thức của Backend; không tự tính lại issues/fingerprint. |
| FR-DATA-05 | Hệ thống cần lưu nguồn gốc và trạng thái kiểm duyệt của dữ liệu | Dataset Sample + Validation | DATASET_SPECIFICATION, DATABASE_DESIGN, API_SPECIFICATION, UI_UX_SPECIFICATION, PROMPT_25_DATASET_GOVERNANCE | Dataset detail; sample source fields; CSV preview/import | datasets.provenance_summary, dataset_samples | TC-DATA-003..006; Prompt 19 provenance UI tests; Prompt 25 approval tests proposed | PARTIAL | Provenance summary/source references không xác nhận rights/consent/PII/legal approval; receipt không truy lineage từng CSV sample. Machine gate BLOCKED chờ owner chốt policy, quyền approver, retention/audit và schema/API option. |
| FR-DATA-06 | Chia train/validation/test phải tránh rò rỉ dữ liệu giữa các tập | Dataset Sample + Validation | DATASET_SPECIFICATION, DATABASE_DESIGN, API_SPECIFICATION, UI_UX_SPECIFICATION, DATA_SPLIT_LEAKAGE_POLICY | Sample split filter; validate; freeze/version API | datasets, dataset_samples | TC-DATA-003..006; Prompt 19 split/version tests; leakage tests proposed | PARTIAL | Exact fingerprint validation có, nhưng near-duplicate/group/time/cross-version leakage, independent test steward và access policy chưa được chứng minh/phê duyệt. Tỷ lệ/method còn TBD. |
| FR-ML-01 | Người có quyền có thể tạo Training Run với dataset version và cấu hình rõ ràng | Training | MODEL_DESIGN, DATASET_SPECIFICATION, DATABASE_DESIGN, API_SPECIFICATION, UI_UX_SPECIFICATION, PROMPT_25_DATASET_GOVERNANCE | POST/GET /api/v1/admin/training-runs; `/admin/training` | datasets, training_runs, training_metrics, model_versions, incident_categories | TC-TRAIN-001,003, TC-DB-010; Prompt 21 UI tests; Prompt 25 gate tests proposed | PARTIAL | Training API hiện nhận FROZEN + validation hợp lệ nhưng không xác minh source rights/privacy approval. Chặn enqueue theo purpose phụ thuộc quyết định owner và thay đổi contract/schema chưa được phê duyệt. |
| FR-ML-02 | Training Run phải có trạng thái và thời điểm bắt đầu/kết thúc | Training | MODEL_DESIGN, DATASET_SPECIFICATION, DATABASE_DESIGN, API_SPECIFICATION, UI_UX_SPECIFICATION | GET /api/v1/admin/training-runs; `/admin/training` | datasets, training_runs | TC-TRAIN-001,003, TC-DB-010; Prompt 21 polling/detail tests | PARTIAL | UI phản ánh trạng thái/time/progress/attempt thực từ API; creator và log summary chưa được API cung cấp. Docker verification còn pending. |
| FR-ML-03 | Lưu metrics tổng thể và theo lớp khi khả dụng | Evaluation/Metrics | MODEL_DESIGN, DATASET_SPECIFICATION, DATABASE_DESIGN, API_SPECIFICATION, UI_UX_SPECIFICATION | GET /api/v1/admin/training-runs/{run_id}; `/admin/training` | training_runs, training_metrics, incident_categories | TC-TRAIN-002..004, TC-DB-011; Prompt 21 metrics UI test | PARTIAL | UI chỉ render metrics Backend trả và không tính số liệu; Docker verification còn pending. |
| FR-ML-04 | Lưu tham chiếu artifact, code/config và model version | Evaluation/Metrics | MODEL_DESIGN, DATASET_SPECIFICATION, DATABASE_DESIGN | POST/GET /api/v1/admin/training-runs; /models/* | datasets, training_runs, training_metrics, model_versions, incident_categories | TC-TRAIN-002..004, TC-DB-011 | NOT_STARTED | Cần Dataset hợp lệ và runtime ML. |
| FR-ML-05 | Có thể so sánh các training run | Evaluation/Metrics | MODEL_DESIGN, DATASET_SPECIFICATION, DATABASE_DESIGN | POST/GET /api/v1/admin/training-runs; /models/* | datasets, training_runs, training_metrics, model_versions, incident_categories | TC-TRAIN-002..004, TC-DB-011 | NOT_STARTED | Cần Dataset hợp lệ và runtime ML. |
| FR-ML-06 | Model Version phải có trạng thái rõ ràng; chỉ model được phê duyệt mới được kích hoạt | Model Registry | MODEL_DESIGN, DATASET_SPECIFICATION, DATABASE_DESIGN | POST/GET /api/v1/admin/training-runs; /models/* | datasets, training_runs, training_metrics, model_versions, incident_categories | TC-MODEL-001..005 | DONE | Approved gate, partial unique ACTIVE index and concurrent activation/advisory lock verified. |
| FR-ML-07 | Hỗ trợ rollback về model version trước nếu triển khai lỗi hoặc chất lượng suy giảm | Model Registry | MODEL_DESIGN, DATASET_SPECIFICATION, DATABASE_DESIGN | POST/GET /api/v1/admin/training-runs; /models/* | datasets, training_runs, training_metrics, model_versions, incident_categories | TC-MODEL-001..003, TC-MODEL-006 | DONE | Rollback reactivates previous approved version, retires current, preserves approval metadata and emits audit. |
| FR-AUD-01 | Lưu audit cho đăng nhập quan trọng, review, thay nhãn, thay trạng thái, thay quyền và kích hoạt model | Audit + Security | SECURITY_DESIGN, DATABASE_DESIGN, Decision Log | Audit sink adapter/read API TBD | users, reports, prediction_reviews, model_versions; sink ngoài 12 bảng | TC-AUD-001..005, TC-SEC-004 | BLOCKED | Chọn audit sink bền vững, read permission, delivery/retry, retention và tamper detection. |
| FR-AUD-02 | Audit ghi actor, action, resource, timestamp và kết quả; tránh lưu secret/dữ liệu nhạy cảm không cần thiết | Audit + Security | SECURITY_DESIGN, DATABASE_DESIGN, Decision Log | Audit sink adapter/read API TBD | users, reports, prediction_reviews, model_versions; sink ngoài 12 bảng | TC-AUD-001..005, TC-SEC-004 | BLOCKED | Chọn audit sink bền vững, read permission, delivery/retry, retention và tamper detection. |
| FR-AUD-03 | Quyền xem audit phải được giới hạn | Audit + Security | SECURITY_DESIGN, DATABASE_DESIGN, Decision Log | Audit sink adapter/read API TBD | users, reports, prediction_reviews, model_versions; sink ngoài 12 bảng | TC-AUD-001..005, TC-SEC-004 | BLOCKED | Chọn audit sink bền vững, read permission, delivery/retry, retention và tamper detection. |
| FR-CAT-01 | Hệ thống phải duy trì chính xác 11 danh mục theo CLASSIFICATION_SPECIFICATION, có category_code ổn định và thứ tự hiển thị 1–11 | Classification Catalog | CLASSIFICATION_SPECIFICATION, DATABASE_DESIGN, API_SPECIFICATION | GET /api/v1/categories; review/dataset category fields | incident_categories và mọi FK category | TC-CAT-001..009, TC-DB-012, TC-DB-015 | DONE | PostgreSQL seed verifies exactly 11 categories in CI run #26. |
| FR-CAT-02 | API, Database, Dashboard, Dataset và NLP/ML phải dùng chung category_code/label_schema_version; không dùng tên hiển thị làm khóa | Classification Catalog | CLASSIFICATION_SPECIFICATION, DATABASE_DESIGN, API_SPECIFICATION | GET /api/v1/categories; review/dataset category fields | incident_categories và mọi FK category | TC-CAT-001..009, TC-DB-012 | NOT_STARTED | Cần DB engine để seed/migration/API code; ranh giới lớp giao nhau cần guideline. |
| FR-CAT-03 | Citizen không bắt buộc chọn danh mục khi tạo phản ánh; hệ thống thực hiện phân loại văn bản bằng AI | Classification Catalog | CLASSIFICATION_SPECIFICATION, DATABASE_DESIGN, API_SPECIFICATION | GET /api/v1/categories; review/dataset category fields | incident_categories và mọi FK category | TC-CAT-001..009, TC-DB-012 | NOT_STARTED | Cần DB engine để seed/migration/API code; ranh giới lớp giao nhau cần guideline. |
| FR-CAT-04 | Prediction thành công phải trả một category thuộc catalog; input không hợp lệ, thiếu thông tin và inference failure phải có trạng thái riêng, không tự động gán OTHER | Classification Catalog | CLASSIFICATION_SPECIFICATION, DATABASE_DESIGN, API_SPECIFICATION | GET /api/v1/categories; review/dataset category fields | incident_categories và mọi FK category | TC-CAT-001..009, TC-DB-012 | NOT_STARTED | Cần DB engine để seed/migration/API code; ranh giới lớp giao nhau cần guideline. |
| FR-CAT-05 | Cán bộ có quyền được xác nhận nhãn AI hoặc chọn một trong 11 danh mục; mọi lần review được lưu lịch sử và không ghi đè prediction | Classification Catalog | CLASSIFICATION_SPECIFICATION, DATABASE_DESIGN, API_SPECIFICATION | GET /api/v1/categories; review/dataset category fields | incident_categories và mọi FK category | TC-CAT-001..009, TC-DB-012 | NOT_STARTED | Cần DB engine để seed/migration/API code; ranh giới lớp giao nhau cần guideline. |
| FR-CAT-06 | Dashboard phải thống kê và hiển thị đủ 11 danh mục, kể cả danh mục có số lượng bằng 0 | Classification Catalog + Dashboard | CLASSIFICATION_SPECIFICATION, DATABASE_DESIGN, API_SPECIFICATION, PROMPT_15_ADMIN_DASHBOARD | GET /api/v1/admin/dashboard/categories | incident_categories và mọi FK category | TC-DASH-012, TC-DASH-016 | DONE | PostgreSQL integration tests xác nhận 11 active catalog rows, count 0 vẫn có mặt; Docker CI #379 PASS. |
| NFR-SEC-01 |  | Security | SECURITY_DESIGN, AGENTS.md | Tất cả API bảo vệ; upload | users, reports, report_attachments và các bảng có dữ liệu bảo vệ | TC-AUTH-005..007, TC-INC-007..009, TC-SEC-001..005 | NOT_STARTED | Cần stack/auth/storage policy để triển khai. |
| NFR-SEC-02 |  | Security | SECURITY_DESIGN, AGENTS.md | Tất cả API bảo vệ; upload | users, reports, report_attachments và các bảng có dữ liệu bảo vệ | TC-AUTH-005..007, TC-INC-007..009, TC-SEC-001..005 | NOT_STARTED | Cần stack/auth/storage policy để triển khai. |
| NFR-SEC-03 |  | Security | SECURITY_DESIGN, AGENTS.md | Tất cả API bảo vệ; upload | users, reports, report_attachments và các bảng có dữ liệu bảo vệ | TC-AUTH-005..007, TC-INC-007..009, TC-SEC-001..005 | NOT_STARTED | Cần stack/auth/storage policy để triển khai. |
| NFR-SEC-04 |  | Security | SECURITY_DESIGN, AGENTS.md | Tất cả API bảo vệ; upload | users, reports, report_attachments và các bảng có dữ liệu bảo vệ | TC-AUTH-005..007, TC-INC-007..009, TC-SEC-001..005 | NOT_STARTED | Cần stack/auth/storage policy để triển khai. |
| NFR-REL-01 |  | Reliability / Incident + Prediction | SYSTEM_DESIGN, BUSINESS_PROCESS | Create report + inference | reports, preprocessing_runs, predictions | TC-AI-005..006, TC-REL-001, TC-DB-004 | NOT_STARTED | Cần source code/worker strategy. |
| NFR-DATA-01 |  | Database Integrity | DATABASE_DESIGN, DATA_DICTIONARY | Tất cả write APIs | Cả 12 bảng | TC-DB-001..015, TC-REPORT-008..009, TC-REV-008..011, TC-MODEL-004..006 | PARTIAL | PostgreSQL schema exists; M1 critical invariants verified, but not every write path across all 12 tables has been exhaustively tested. |
| NFR-AUD-01 |  | Traceability | DATABASE_DESIGN, MODEL_DESIGN | Prediction/review/model endpoints | predictions, prediction_reviews, model_versions | TC-DB-003..007 | NOT_STARTED | Cần models/API và invariant tests. |
| NFR-PERF-01 |  | Performance | SRS, TEST_PLAN, SYSTEM_DESIGN | List, dashboard, map, inference | reports, incident_categories, coordinate indexes | TC-PERF-001 | BLOCKED | Chưa có workload/latency target được duyệt. |
| NFR-PERF-02 |  | Performance | SRS, TEST_PLAN, SYSTEM_DESIGN | List, dashboard, map, inference | reports, incident_categories, coordinate indexes | TC-PERF-001 | BLOCKED | Chưa có workload/latency target được duyệt. |
| NFR-USE-01 |  | Frontend UX | UI_UX_SPECIFICATION, FOLDER_STRUCTURE | Shared portal shells/routes | N/A | TC-FE-007..009; responsive E2E còn bổ sung | PARTIAL | Shared layouts, navigation and responsive foundation exist; Citizen/Admin business screens and viewport E2E are not implemented. |
| NFR-USE-02 |  | Frontend UX | UI_UX_SPECIFICATION, FOLDER_STRUCTURE | Shared portal shells/routes | N/A | TC-FE-007..009; keyboard/focus/accessibility E2E còn bổ sung | PARTIAL | Skip-link, focus-visible, semantic status/error states and labelled portal navigation are present; full portal accessibility review remains. |
| NFR-MNT-01 |  | Engineering Quality | CODING_STANDARDS, AGENTS.md | Frontend typed API boundary and Backend schemas | Frontend TS source / Backend ORM models | TC-FE-001..009; Docker CI #46232603585 PASS | PARTIAL | TypeScript strict, ESLint and 25 Vitest checks pass; cross-portal API contract and E2E coverage remain. |
| NFR-PORT-01 |  | DevOps/Configuration | DEPLOYMENT_GUIDE, TECHNOLOGY_STACK | N/A | N/A | TC-DEP-001, TC-SEC-004 | NOT_STARTED | Cần stack/env config schema. |
| NFR-BACKUP-01 |  | Backup & Recovery | DEPLOYMENT_GUIDE, SECURITY_DESIGN | Operational | DB + file storage | Backup/restore test (bổ sung) | BLOCKED | Chốt RPO/RTO, retention, DB/storage provider. |
| NFR-OBS-01 |  | Observability | SYSTEM_DESIGN, SECURITY_DESIGN | health/readiness/metrics TBD | Logs/metrics external | Health/log redaction tests (bổ sung) | NOT_STARTED | Cần chọn runtime/observability stack. |

## 3. Ánh xạ yêu cầu nghiệp vụ BRD

| BRD ID | Phạm vi | SRS liên quan | Module chính | Status |
|---|---|---|---|---|
| BR-01 | Kênh gửi phản ánh | FR-INC-01..02, FR-AUTH-01..03 | Citizen + Identity | NOT_STARTED |
| BR-02 | Nội dung, người gửi, thời gian, vị trí | FR-INC-02, FR-INC-07..08 | Incident + Location | NOT_STARTED |
| BR-03 | Ảnh minh chứng | FR-INC-03..06 | Attachment | BLOCKED: storage policy |
| BR-04 | NLP phân loại 11 nhóm | FR-AI-01..08, FR-CAT-01..04 | NLP + Classification | BLOCKED: code/data |
| BR-05 | Prediction là đề xuất có confidence/model | FR-AI-02..05, FR-AI-08 | Prediction | NOT_STARTED |
| BR-06 | Cán bộ xác nhận/chỉnh nhãn | FR-ADM-03..06, FR-CAT-05 | Review | BLOCKED: staff auth |
| BR-07 | Lịch sử kiểm duyệt | FR-ADM-05..08, FR-AUD-01..03 | Review + Audit | BLOCKED: audit sink |
| BR-08 | Người dân chỉ xem dữ liệu của mình | FR-INC-09..11, FR-AUTH-06 | Authorization | NOT_STARTED |
| BR-09 | Dashboard và bản đồ | FR-DASH-01..06 | Dashboard + Map | BLOCKED: map provider |
| BR-10 | Dataset/Samples | FR-DATA-01..06 | Dataset | BLOCKED: source/privacy |
| BR-11 | Training Runs/Metrics | FR-ML-01..05, FR-AI-07 | Training + Metrics | BLOCKED: dataset |
| BR-12 | Model Version lifecycle | FR-ML-04..07 | Model Registry | BLOCKED: artifact/deploy policy |
| BR-13 | Dữ liệu review làm training source | FR-DATA-05, FR-ML-01 | Dataset provenance | BLOCKED: source/privacy approval |
| BR-14 | Audit thao tác nhạy cảm | FR-AUD-01..03 | Audit + Security | BLOCKED: audit sink |

## 4. Coverage và lỗ hổng test

### Test IDs hiện có
- Authentication/authorization: TC-AUTH-001..008.
- Frontend foundation: TC-FE-001..009 (Docker CI #46232603585: 5 files, 25 tests PASS).
- Citizen report/upload/location: TC-INC-001..012.
- NLP/prediction: TC-AI-001..009.
- Admin/review: TC-ADM-001..002, TC-REV-001..007.
- Dashboard/map: TC-DASH-001..003, TC-MAP-001..003.
- Dataset/training/model: TC-DATA-001..006, TC-TRAIN-001..004, TC-MODEL-001..003.
- Security/performance/reliability/deployment: TC-SEC-001..005, TC-PERF-001, TC-REL-001, TC-DEP-001.
- Category/database: TC-CAT-001..009, TC-DB-001..013.

### Test đã bổ sung trong nhánh audit này
- TC-CIT-001..002: xem/cập nhật hồ sơ Citizen và field allow-list.
- TC-AUD-001..005: audit login, review, report status, role change, model activation/rollback và chặn đọc audit trái quyền.

### Test vẫn cần bổ sung khi có quyết định/implementation
- TC-AI-010: confidence semantics/threshold, chỉ tạo sau khi threshold policy được duyệt.
- Backup/restore, accessibility/responsive, healthcheck/observability, API contract và clean Docker environment tests.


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

Kết quả thực thi các test trên phải được ghi bằng Docker CI run/commit trong Implementation Status; việc tạo test file chưa được xem là PASS.

## 5. Quy tắc cập nhật ma trận

1. Mỗi FR/NFR phải có module owner và ít nhất một test case.
2. Khi API được triển khai, thay endpoint dự kiến bằng method/path và link OpenAPI operation.
3. Khi Database migration có thật, đối chiếu table/column/constraint thực tế.
4. Sau mỗi module PR, cập nhật source files, commit/PR, test result và blocker.
5. Không đổi trạng thái sang IMPLEMENTED/TESTED/VERIFIED chỉ vì đã viết code hoặc có test file.
6. Một requirement chỉ TESTED khi test đã thực thi thành công; VERIFIED khi acceptance criteria được review và có evidence.

## 6. Baseline execution status

- SRS requirement rows được ánh xạ: 80.
- BRD requirements mapped: 14.
- Application modules implemented: 0.
- Automated tests executed: 0.
- VERIFIED requirements: 0.


## Milestone 1 execution evidence

- Code commit tested: `e89f9287ac07e83094eda0aa3f7cc65b9ec15963`.
- GitHub Actions [run #26](https://github.com/khanh0102102/st-nlp/actions/runs/46146303002): SUCCESS.
- Docker backend/PostgreSQL: 61 passed, 1 skipped; CPU neural: 8 passed.
- Fresh/upgrade/downgrade/re-upgrade migrations, seed 11 categories, exact 12 business tables, model rollback, trainer CLI, startup and health checks: PASS.
- Evidence scope is M1 critical report/review/database/model-registry invariants, not all SRS requirements.


## 17. Dataset API & Validation — Prompt 17

| Requirement scope | Implementation mapping | Database tables | PostgreSQL tests |
|---|---|---|---|
| Dataset CRUD/version | `backend/app/api/datasets.py`; row per version; unique dataset_name/version_label | datasets | TC-DATA-007, TC-DATA-018, TC-DATA-021 |
| Sample CRUD/provenance | Same API module; category/source pair checks and normalized fingerprint | dataset_samples, incident_categories, reports, prediction_reviews | TC-DATA-012, TC-DATA-016, TC-DATA-017 |
| Validation | Exact canonical 11-code set, nonempty data, 3 splits, no duplicate normalized fingerprint, TRAIN coverage | datasets, dataset_samples, incident_categories | TC-DATA-007..015 |
| Authorization | Centralized `dataset.manage`: ACTIVE + RECEIVER/ADMIN + UUID allow-list; all 10 routes use `require_permissions(DATASET_MANAGE)` | users/config | TC-DATA-022, TC-DATA-025..028 |
| Freeze/concurrency/rollback | Dataset-first row lock, validation invalidation, transaction-safe parent freeze + child clone | datasets, dataset_samples | TC-DATA-013, TC-DATA-018..023 |

Schema remains the approved 12 business tables; no Dataset validation-history table or dataset_versions table is introduced. Existing database uniqueness and frozen triggers remain unchanged. API-level concurrency is covered; direct SQL writer protection remains a proposed migration and is explicitly not marked verified.

Execution evidence: PR #22 head `2f9f2b32c87f20b3192090954493f8ef5572f61c`, GitHub Actions pull_request run [#471 — SUCCESS](https://github.com/khanh0102102/st-nlp/actions/runs/46453421252). Frontend 21 files/145 tests PASS; PostgreSQL/backend 210 passed, 1 skipped; neural 8 passed; trainer CLI, Docker startup and frontend/API health checks PASS. This verifies the mapped Prompt 17 API test scope on this head; arbitrary direct SQL writer protection remains unverified/approval-gated.


Authorization acceptance: dataset.manage is deny-by-default and does not imply training/model approval/activation/rollback. Empty allow-list denies all. Account state and role are checked by Backend permission policy.


Prompt 17 account-state interpretation: the users table permits ACTIVE, SUSPENDED and DISABLED (not INACTIVE). Non-ACTIVE account returns 403; ACTIVE with revoked session version returns 401.


## 18. Prompt 18 — Dataset CSV Import traceability

| Requirement | Code/API mapping | DB mapping | Test mapping | Status tại branch review |
|---|---|---|---|---|
| FR-DATA-03: thêm/import samples theo quyền | backend/app/api/datasets.py; POST /api/v1/admin/datasets/{id}/imports/csv/preview và /imports/csv; central dataset.manage | dataset_samples, datasets | TC-DATA-CSV-011..018 | IMPLEMENTED + TESTED — PR #23 run #571 SUCCESS |
| FR-DATA-04: validate schema/nhãn/rỗng/duplicate | backend/app/services/dataset_csv.py + Prompt17 _resolve_label, _validate_sample_source, _fingerprint, _refresh_dataset_stats | dataset_samples, incident_categories, reports, prediction_reviews | TC-DATA-CSV-001..010 | IMPLEMENTATION IN PROGRESS; Docker CI pending |
| FR-DATA-05: source/provenance | Receipt trong datasets.provenance_summary.csv_imports, audit event dataset.csv_imported | datasets.provenance_summary JSONB; local audit JSONL | TC-DATA-CSV-012..015 | PARTIAL — per-row import_id/durable rejected history/audit retention absent; TBD-010/TBD-012 open |

No database migration or business table was added; the 12-table baseline and 11-category catalog remain. CI success on synthetic fixtures would verify API mechanics only, not real-data license/consent/PII approval or model quality. dataset_samples has no import_id, so row-to-receipt attribution is not available in this schema.


Prompt 18 execution evidence (2026-12-03): PR #23 code/test head `0fd610dbb59cc8814ad1b0cc001650eab4f49885`, pull_request run [#597 — SUCCESS](https://github.com/khanh0102102/st-nlp/actions/runs/47086717520). Frontend 22 files / 147 tests passed; Backend/PostgreSQL 233 passed, 1 skipped, 10 warnings; Neural CPU 8 passed; Compose/Docker build, ML trainer CLI, stack startup, frontend/API health/liveness/readiness and cleanup PASS. Includes Content-Length/411 multipart guard and idempotent replay response regression test. Provenance remains PARTIAL for per-sample import linkage, durable rejected-import history and production audit retention; TBD-010/TBD-012 are still open.


## Prompt 19 — Dataset Management UI (IMPLEMENTED + TESTED; PR #24)

- Admin routes: /admin/datasets, /admin/datasets/:datasetId, /admin/datasets/import.
- List uses Backend status filter and page/page_size; no client-side Dataset search because the list API does not expose name search.
- Detail uses server-side sample pagination and filters. Prompt 19 extends the existing sample collection query with category_code and q; invalid/inactive category filters return 422. No new database table/column or endpoint family is introduced.
- Dataset validation/fingerprint, class distribution, sample counts and provenance are read from Backend. UI labels text_fingerprint as sample fingerprint and validation.dataset_fingerprint as Dataset snapshot fingerprint.
- Freeze/version uses existing POST versions: only READY parent; Backend revalidates, freezes parent and creates child DRAFT with cloned samples atomically.
- Dataset delete is not exposed because no delete API exists. FROZEN/ARCHIVED data is read-only in the UI; Backend remains authoritative.
- All unsafe requests carry the current CSRF token. No ADMIN/RECEIVER UUID allow-list or permission policy is embedded in Frontend; a Backend 403 clears/hides Dataset data and mutation controls, with explicit retry only.
- No training/model UI is included. No migration, table/column, category code or database model change was introduced.
- Docker CI push run [#635 — SUCCESS](https://github.com/khanh0102102/st-nlp/actions/runs/47122389334) and pull_request run [#636 — SUCCESS](https://github.com/khanh0102102/st-nlp/actions/runs/47122401851) on code/test head `85586f41e6dca25c0825bacf8a24066d7cb962e9`: Frontend 24 files / 164 tests passed; Backend/PostgreSQL 234 passed, 1 skipped, 10 warnings; Neural CPU 8 passed; trainer CLI, Docker build, stack startup, frontend/API health/liveness/readiness and cleanup PASS. Synthetic CI evidence does not establish production deployment or acceptance of real training data.
- PR [#24](https://github.com/khanh0102102/st-nlp/pull/24) targets `main`; no direct commit was made to `main`. PR #21 remains open and unchanged.

## 20. Prompt 20 — Training Run Orchestration

| Requirement | Code/API mapping | DB mapping | Test mapping | Status |
|---|---|---|---|---|
| API enqueue/list/detail/cancel; HTTP does not fit | `backend/app/api/training.py`; `/api/v1/admin/training-runs` | `training_runs` | `test_training_api_enqueue_does_not_fit_in_request` | IMPLEMENTED; Docker execution pending |
| Dedicated deny-by-default permission | `backend/app/core/permissions.py`; `TRAINING_MANAGER_USER_IDS_CSV`; API/CLI shared policy | `users` + config, no RBAC tables | `test_training_permission_is_deny_by_default` | IMPLEMENTED; Docker execution pending |
| Dataset snapshot/idempotency | `backend/app/ml/training_jobs.py` | `training_runs.dataset_snapshot_sha256`, partial unique `(created_by,idempotency_key)` | enqueue replay/snapshot mismatch + concurrent idempotency tests | IMPLEMENTED; Docker execution pending |
| PostgreSQL worker claim/lease | `backend/app/ml/training_jobs.py`; `training-worker` Compose profile | `training_runs` attempt/lease/available fields | concurrent claim, stale lease and bounded retry tests | IMPLEMENTED; Docker execution pending |
| Artifact/metrics/model registration | `backend/app/ml/training.py` atomic promote + checksum; ModelVersion `EVALUATED` | existing `training_metrics`, `model_versions` | existing direct NB/SVM lifecycle tests | PARTIAL; worker lifecycle and retry duplicate tests pending |

Migration `0005_training_run_queue` preserves the 12-table baseline. Compose config check and diff check returned exit 0. Docker backend image build/test was blocked because Docker Desktop Linux Engine was not running; see [Prompt 20 status](PROMPT_20_TRAINING_RUN_ORCHESTRATION.md). No acceptance row is marked TESTED/VERIFIED without Docker evidence.

## 21. Prompt 22 — Authenticated Inference Service

| Requirement | Code/API mapping | DB mapping | Test mapping | Status |
|---|---|---|---|---|
| Internal token, input validation, liveness/readiness | `backend/app/ml/inference_service.py`; existing `POST /internal/v1/predict` | none | `test_internal_endpoint_authenticates_before_parsing_payload` | PASS — local Docker |
| Resolve ACTIVE registry model; validate contained path, checksum, family, preprocessing and canonical label map | `backend/app/ml/inference_runtime.py`; shared `backend/app/services/model_artifacts.py` | `model_versions`, `incident_categories` | `test_load_active_classical_model_verifies_registry_and_canonical_labels`; checksum/path/metadata rejection tests | PASS — local Docker |
| Training-compatible preprocessing and score semantics | existing `backend/app/ml/classical.py` / `neural.py`; inference adapter | `preprocessing_runs`, `predictions` | preprocessing parity and NB/SVM score type tests | PASS — local Docker |
| Report failure persistence and successful end-to-end activation/prediction | existing report submission flow; isolated `ml-inference` Compose service | `reports`, `predictions`, `preprocessing_runs`, `model_versions`, existing dataset/training tables | report endpoint to inference-container PostgreSQL E2E test with synthetic fixture | PASS — local Docker |

No migration or new business table was added. The report API and `/internal/v1/predict` request/envelope remain compatible; score semantics use the existing `confidence_type` field. Local Docker verification is recorded in [Prompt 22 status](PROMPT_22_AUTHENTICATED_INFERENCE.md); GitHub Actions has not been run from this branch.

## Prompt 23 — Model Registry traceability addendum

| Requirement | Implementation | Contract/data | Verification | Status |
|---|---|---|---|---|
| FR-ML-06: model registry list/detail/register and lifecycle gated by evaluation | `/admin/models/*`; `backend/app/api/models.py`; centralized `model.manage` | `GET/POST /api/v1/admin/models`, detail/history, approve/activate/rollback; existing model_versions/training_metrics | `AdminModelRegistryPage` tests; model authorization/API/PostgreSQL registry tests; concurrency suite | Implemented; Docker frontend 187 passed; isolated PostgreSQL API 257 passed, 2 skipped |
| FR-ML-07: activate only approved and rollback to previously approved model; preserve one ACTIVE | API state guards, advisory transaction lock, partial unique index, UI confirmation + expected active ID | `POST .../{id}/activate|rollback`; optional `expected_active_model_id` for backward-compatible optimistic conflict checks | model registry integration/concurrency tests | Verified by existing E2E and PostgreSQL concurrency suite; stale conflict covered |
| FR-AUD-01/02: lifecycle audit with actor/resource/time/action, bounded view | Existing audit sink + model history endpoint; UI hides sensitive keys/path/logs | `GET .../{id}/history`, existing sink; no audit table or schema change | audit sink and model history tests | Local only; production sink remains blocked |
| NFR-SEC model authorization | `require_permissions(MODEL_MANAGE)` on every registry endpoint, independent allow-list | `MODEL_MANAGER_USER_IDS_CSV`, empty deny-all; ADR-0007 Proposed | role/account/allow-list API tests | Implemented locally; owner approval required before shared/production assignment |

## Prompt 24 — Full lifecycle E2E

| Requirement | Implementation / contract | Test mapping | Status |
|---|---|---|---|
| Citizen report → inference → staff review | Existing report, session, inference and review APIs; no API/schema changes | `test_inference_e2e.py`; auth/session, report ownership, inference failure and review integrity suites | Docker E2E PASS locally; identities use signed synthetic sessions; Google provider is not called |
| Dataset lifecycle and provenance | Existing dataset API creates samples, validates, freezes/version; report/review provenance uses existing columns | `test_dataset_management_api.py`, `test_dataset_authorization.py`, full lifecycle E2E | Docker PostgreSQL PASS; exactly 11 canonical categories |
| Queue worker → EVALUATED → approval/activation → re-inference | Existing training_runs queue, worker, model registry and internal inference network | `test_ml_training_integration.py`, model registry tests, full lifecycle E2E | Worker/container E2E PASS locally before and after DB/service restart |
| Failure, security, concurrency and restart | Existing token/session/CSRF/ownership/checksum/lease/idempotency/one-active controls | Inference, auth, attachment, dataset, training, registry integration suites; concurrent approve/rollback and four-request E2E smoke | Covered by tests listed in [PROMPT_24_FULL_LIFECYCLE_E2E](PROMPT_24_FULL_LIFECYCLE_E2E.md); worker SIGKILL while RUNNING and long-duration stress are not covered |
| Test result/fixture reporting and cleanup | Dedicated Compose project per CI run; JUnit XML; `down --volumes` in `always()` cleanup | `.github/workflows/ci.yml`, Compose test services | Local clean-project verification PASS; remote GitHub Actions pending |

Evidence uses `synthetic/test-only` data only. It verifies mechanics; it is not model quality evidence or authorization to use real training data. No migration, API compatibility change, business table, broker or new infrastructure service was added.

## Prompt 25A — Dataset Governance decision traceability

This overlay records the governance documentation and runtime gaps with the status vocabulary requested for Prompt 25A. `Implemented` means the stated technical/documentation behavior exists; it does not mean a real source or Dataset has legal/privacy approval. Owner decisions and the proposed contract are tracked in [PROMPT_25_OWNER_DECISIONS](PROMPT_25_OWNER_DECISIONS.md). Supporting drafts are [Prompt 25 governance](PROMPT_25_DATASET_GOVERNANCE.md), [register](../09_AI_ML/DATA_SOURCE_REGISTER_TEMPLATE.md), [approval checklist](../09_AI_ML/DATASET_APPROVAL_CHECKLIST.md), [labeling guideline](../09_AI_ML/LABELING_ADJUDICATION_GUIDELINE.md), and [split policy](../09_AI_ML/DATA_SPLIT_LEAKAGE_POLICY.md).

| Requirement ID | Governance requirement / evidence | Current implementation evidence | Status | Gap / decision dependency |
|---|---|---|---|---|
| P25-GOV-01 | Register fields and approval checklist are documented | Draft register and checklist templates | Proposed | Owner must identify authoritative approvers and approve the checklist before it becomes policy. |
| P25-GOV-02 | Source rights and permitted purposes are evidenced | `datasets.provenance_summary` can hold a CSV import receipt; it does not establish rights | Pending Owner Decision | Source owner/provider, rights, permitted research/training/evaluation/deployment purposes and evidence system remain unspecified. |
| P25-GOV-03 | Notice/consent or other processing basis is reviewed | No runtime legal-basis/notice/consent approval gate | Pending Owner Decision | Project Owner/privacy/legal must decide applicable basis and evidence handling; no basis is inferred. |
| P25-GOV-04 | PII/sensitive-data review, anonymization and retention are approved | No governance gate for PII review, anonymization or retention | Pending Owner Decision | Reviewer, review scope/method, removal/anonymization procedure, retention/deletion and downstream propagation are undecided. |
| P25-GOV-05 | Source, batch and row lineage are traceable | CSV receipt is stored at Dataset provenance level; `dataset_samples` has no CSV `import_id` | Not Implemented | Per-row linkage to import/batch receipt and durable rejected-import history are absent. A receipt is not row-level lineage. |
| P25-GOV-06 | Labeling, adjudication and split/leakage controls are specified | Proposed documents describe a workflow and checks | Proposed | Annotator qualification, adjudication rubric, independent test steward, split method/seed and test access need approval. |
| P25-GOV-07 | Dataset approval state, scope and evidence references have an API/schema contract | Owner Decisions defines a proposed contract only | Proposed | No approval record/API/schema exists. Data model and legacy frozen Dataset handling await owner choice and, if needed, ADR. |
| P25-GOV-08 | Approve/reject/revoke permissions and audit system-of-record are configured | Existing `dataset.manage`, `training.manage`, and `model.manage` are separate; local JSONL is development-only | Pending Owner Decision | Approver identity/authority, separation-of-duties/MFA, permission assignment, production audit provider and retention need Owner decisions. |
| P25-GOV-09 | Training enqueue and worker recheck require valid purpose approval | Enqueue checks FROZEN/validation/snapshot; worker has no governance approval gate | Not Implemented | Enqueue and pre-execution checks do not require an approved rights/privacy scope; revocation effects need Owner decision before implementation. |
| P25-GOV-10 | Revocation/expiry blocks or governs queued/running work and existing models | No governance revocation lifecycle | Pending Owner Decision | Owner must decide run cancellation/checkpoint behavior and impact on artifacts, model versions, active serving, deletion and audit preservation. |
| P25-GOV-11 | Approval binds to exact Dataset version/fingerprint and purpose | Dataset has a snapshot fingerprint and frozen-version mechanics; no governance approval is bound to it | Pending Owner Decision | Owner must choose approval scope, exact digest inputs, expiry, child-version inheritance and reapproval rules. |
| P25-GOV-12 | Historical Dataset rows have an explicit approval/backfill path | No governance approval backfill or schema/API support | Pending Owner Decision | Owner must choose the contract/schema path and whether existing frozen versions are denied until individually reviewed. |

The current CSV receipt and Dataset fingerprint are implemented technical metadata only. Neither is evidence of data rights, consent/legal basis, privacy review, retention approval, or real-data acceptance. No real Dataset is recorded as approved.
