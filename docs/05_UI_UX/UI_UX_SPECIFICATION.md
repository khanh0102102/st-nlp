# UI/UX SPECIFICATION — ĐẶC TẢ GIAO DIỆN

| Thuộc tính | Giá trị |
|---|---|
| Phiên bản | 1.0 |
| Trạng thái | Wireframe-level specification |
| Nền tảng | Web responsive |

## 1. Mục tiêu trải nghiệm

- Người dân gửi phản ánh nhanh, biết rõ thông tin nào bắt buộc và xem preview ảnh trước khi gửi.
- Cán bộ dễ tìm phản ánh, hiểu ngữ cảnh văn bản/ảnh/vị trí và kiểm duyệt AI.
- Người quản lý AI nhìn được chất lượng dữ liệu và model lifecycle.
- Hai cổng có nhận diện, route, navigation và quyền khác nhau.

## 2. Sitemap đề xuất

### Citizen Portal

    /citizen/login
    /citizen/
    /citizen/reports
    /citizen/reports/new
    /citizen/reports/{id}
    /citizen/profile

### Admin Portal

    /admin/login
    /admin/dashboard
    /admin/reports
    /admin/reports/{id}
    /admin/map
    /admin/reviews
    /admin/datasets
    /admin/datasets/{id}
    /admin/training-runs
    /admin/training-runs/{id}
    /admin/models
    /admin/users
    /admin/settings

Route trên là đề xuất ban đầu; có thể tách thành subdomain riêng. Dù chọn cách nào, Backend vẫn phải kiểm tra role/permission.

## 3. Citizen Portal — màn hình

### 3.1. Đăng nhập
- Logo/tên ST-NLP.
- Giải thích ngắn mục đích hệ thống.
- Nút đăng nhập Google.
- Thông báo lỗi OAuth thân thiện.
- Không hiển thị chức năng quản trị.

### 3.2. Trang chủ
- CTA tạo phản ánh.
- Tóm tắt số phản ánh của người dùng nếu có giá trị.
- Danh sách gần đây.
- Trạng thái phản ánh rõ ràng.
- Hướng dẫn nội dung phản ánh hữu ích.

### 3.3. Form tạo phản ánh
Các vùng:
1. Nội dung mô tả.
2. Chọn ảnh.
3. Preview ảnh.
4. Chọn vị trí.
5. Tóm tắt và xác nhận trước khi gửi.

Hành vi:
- Preview xuất hiện ngay sau khi file được chọn.
- Mỗi ảnh có nút xóa/thay thế.
- Hiển thị tiến độ upload và lỗi theo từng file.
- Không mất nội dung khi có lỗi validation nếu có thể.
- Nút gửi có trạng thái loading và chống double submit.
- Hiển thị lỗi dưới đúng trường.
- Vị trí phải cho người dùng xác nhận marker/tọa độ.
- Leaflet map hiển thị tile provider đã cấu hình; người dân nhấn bản đồ để đặt marker và kéo marker để điều chỉnh.
- Chỉ gọi browser geolocation sau thao tác nhấn nút rõ ràng; dùng one-shot `getCurrentPosition`, không theo dõi liên tục.
- Phân biệt lỗi bị từ chối quyền, không xác định được vị trí, timeout và tile provider không tải được. Lỗi tile không được khóa việc nhập tọa độ thủ công.
- Luôn hiển thị tọa độ WGS84 theo đúng thứ tự latitude rồi longitude; địa chỉ vẫn có thể nhập thủ công khi không có geocoding.
- Attribution của tile provider luôn hiển thị; map có responsive height trên thiết bị di động.
- Giới hạn ký tự/file hiển thị trước khi submit.

### 3.4. Lịch sử phản ánh
- Danh sách có mã, thời gian gửi, tóm tắt nội dung, địa chỉ/tọa độ, trạng thái workflow, trạng thái prediction mới nhất và nhãn cuối cùng nếu đã được cán bộ xác nhận.
- Có phân trang server-side; cho phép chọn page size trong giới hạn API, refresh bằng cách gọi lại đúng trang đang xem.
- Citizen list API hiện chưa hỗ trợ search/status filter; không hiển thị control giả hoặc tự lọc một trang dữ liệu.
- Có empty state khi chưa gửi phản ánh, loading skeleton/state và error/retry khi tải dữ liệu thất bại.
- Mở từng item để xem chi tiết; điều hướng lịch sử vẫn được đánh dấu active ở route chi tiết.
- Người dùng chỉ thấy dữ liệu của mình; không hiển thị dữ liệu do frontend tự dựng.

### 3.5. Chi tiết phản ánh
- Nội dung đã gửi được hiển thị nguyên văn, không render HTML từ người dùng và không có control chỉnh sửa raw_content.
- Ảnh minh chứng hiển thị metadata READY, thumbnail preview, thao tác xem ảnh lớn/lightbox và tải file; mọi binary đều lấy qua authenticated private attachment API. URL blob chỉ dùng trong memory; không tạo public URL/storage path.
- Khi tải/giải mã ảnh lỗi, hiển thị lỗi phù hợp và retry tải preview; metadata/file gốc không bị thay đổi.
- Vị trí dùng tọa độ đã lưu từ Backend và bản đồ read-only; nếu không có tọa độ phải nói rõ.
- Kết quả AI: trạng thái inference, nhãn đề xuất nếu có, model version và thời điểm prediction khi backend cung cấp, confidence kèm giải thích theo đúng confidence type.
- Khi prediction API trả 404, thể hiện chưa có prediction row đã lưu; không tạo kết quả thay thế.
- Nhãn cuối cùng do cán bộ xác nhận phải là khu vực riêng, không ghi đè hoặc đánh đồng với nhãn AI.
- Trạng thái workflow và timeline chỉ hiển thị event công khai từ audit sink; có retry khi history/detail read lỗi.
- Khi prediction hoặc timeline tạm lỗi, vẫn giữ nội dung report đã tải thành công và chỉ báo lỗi tại khu vực tương ứng.
- Không hiển thị reviewer note, actor ID, mã nội bộ prediction/model/preprocessing, error code hoặc audit metadata nhạy cảm.

## 4. Admin Portal — màn hình

### 4.1. Dashboard
- KPI tổng phản ánh, pending review và số danh mục active; KPI danh mục phải ghi rõ đây là số category, không phải số phản ánh.
- Biểu đồ phân bố theo đủ category active trong catalog và biểu đồ theo sáu workflow status; count 0 vẫn có nhãn và số đếm.
- Bộ lọc ngày bắt đầu, ngày kết thúc (UTC), workflow status và category; các filter được áp dụng đồng thời và có thao tác đặt lại.
- Cả summary và category aggregates phải nhận cùng một bộ query parameters; chart và KPI chỉ hiển thị dữ liệu thuộc cùng filter scope.
- Pending review là prediction mới nhất của mỗi report có needs_review và chưa có review cho đúng prediction đó; không suy ra từ workflow status.
- Category chart đếm nhãn cuối cùng đã được cán bộ xác nhận. Report chưa có final category không được gán ngầm vào một nhóm.
- Workflow chart chỉ biểu diễn trạng thái report; không trộn với inference status của AI.
- Chart phải có nhãn, số đếm, tooltip, loading/empty/error state; dữ liệu lấy từ Backend, không dùng mock.
- Trong khi filter mới đang tải hoặc lỗi, không trình bày kết quả cũ như kết quả của filter mới.

### 4.2. Danh sách phản ánh
- Search theo mã/nội dung nếu quyền cho phép.
- Filter theo category, status, time range.
- Sort và pagination.
- Phân biệt AI label và reviewed label.
- Hiển thị confidence có tooltip/giải thích.

### 4.3. Chi tiết/kiểm duyệt
- Khu vực nội dung, ảnh và map.
- Prediction card: nhãn, score/confidence, model version, thời điểm.
- Control xác nhận hoặc chọn nhãn thay thế.
- Ghi chú/lý do.
- Hiển thị trạng thái review và lịch sử.
- Xác nhận thao tác có ảnh hưởng dữ liệu.
- Khi dữ liệu bị thay đổi bởi cán bộ khác, hiển thị conflict và yêu cầu tải lại.

### 4.4. Bản đồ
- Route `/admin/map` sử dụng Leaflet và cấu hình tile provider tập trung đã dùng tại Citizen Portal; không cài thêm map library.
- Marker chỉ lấy từ `GET /api/v1/admin/map/reports`, dùng WGS84/EPSG:4326 theo thứ tự [latitude, longitude]; không dựng marker cho report thiếu hoặc có tọa độ ngoài miền.
- Marker được tô theo sáu workflow status và có chú giải kèm nhãn văn bản; hỗ trợ zoom, pan, popup và chọn marker.
- Popup/khung chọn marker chỉ hiển thị mã phản ánh, summary tối đa 180 ký tự, category cuối cùng, thời gian gửi, workflow status và link tới report detail; không hiển thị địa chỉ, user ID, email hoặc dữ liệu người gửi.
- Filter status/category/date gửi lên Backend; ngày áp dụng theo UTC inclusive calendar day semantics.
- API phân trang server-side: page size mặc định 50, tối đa 100. Không tải vô hạn; dùng pagination để xem các trang tiếp theo.
- Pan/zoom không gọi lại API. Chưa dùng viewport loading vì baseline không có PostGIS/spatial index; không tuyên bố real-time.
- Loading, empty, API error/retry và tile-provider/configuration error đều có trạng thái riêng. Attribution phải do tile layer hiển thị.
- Với tối đa 50 marker mỗi trang, marker clustering chưa được thêm để tránh dependency trùng; cần đánh giá lại khi workload/density thực tế có yêu cầu.

### 4.5. Quản lý AI và dữ liệu
- Dataset list/detail, version và validation.
- Sample table có filter, pagination và label.
- Training run list/detail với status, duration và metrics.
- Model versions với source run, metrics, status và action theo permission.
- Confirmation trước activate/rollback.
- Cảnh báo khi model chưa đủ điều kiện.

## 5. Design system đề xuất

- Typography dễ đọc, hỗ trợ tiếng Việt đầy đủ.
- Spacing và layout nhất quán.
- Màu trạng thái có ý nghĩa, không chỉ dựa vào màu; kèm text/icon.
- Button có hierarchy primary/secondary/danger.
- Form có label, hint, required marker và error message.
- Bảng có header, sorting indicator và pagination.
- Dialog xác nhận cho thao tác phá hủy hoặc activate model.
- Accessibility: focus-visible, keyboard navigation, contrast và label cho control.

Màu sắc, font, logo, brand guideline: TBD; không tự sử dụng style mặc định như quyết định thương hiệu.

## 6. Responsive và accessibility

- Desktop là môi trường ưu tiên cho Admin Portal.
- Citizen Portal phải usable trên mobile.
- Bản đồ và bảng cần layout thay thế trên màn hình nhỏ.
- Không dùng color-only status.
- Input có label và focus order hợp lý.
- Hỗ trợ phóng to trình duyệt.

## 7. Trạng thái UI bắt buộc

Mọi trang dữ liệu phải có:
- Loading/skeleton.
- Empty state.
- Error state với retry khi phù hợp.
- Success/confirmation.
- Access denied.
- Not found.
- Conflict/stale data.
- Validation errors.

## 8. Nội dung hiển thị AI

Phải ghi rõ đây là kết quả máy đề xuất, không phải kết luận. Confidence cần có giải thích về ý nghĩa và giới hạn. Không hiển thị phần trăm nếu output là raw margin/decision score chưa hiệu chỉnh xác suất.

## 9. Nội dung cần thiết kế chi tiết sau

- Wireframe từng màn hình.
- Design tokens, logo và brand colors.
- Quy tắc hiển thị 11 categories.
- Status labels và timeline.
- Bản đồ/provider.
- Mobile breakpoint và accessibility target.


## 10. Danh mục hiển thị và thao tác nhãn

UI dùng catalog read-only từ API, hiển thị đúng 11 danh mục theo sort_order và tên ở [CLASSIFICATION_SPECIFICATION](../01_REQUIREMENTS/CLASSIFICATION_SPECIFICATION.md). Không tự hard-code các danh mục khác nhau ở từng màn hình.

Citizen Portal: không yêu cầu người dân chọn danh mục khi gửi phản ánh trong baseline. Citizen nhập nội dung, chọn ảnh và vị trí; hệ thống tự chạy AI. Kết quả AI hiển thị rõ là gợi ý, không phải kết luận.

Admin Portal: bộ lọc report, Dashboard, biểu đồ và màn hình review phải dùng chung catalog. Khi kiểm duyệt, cán bộ có thể xác nhận nhãn AI hoặc chọn một trong 11 danh mục. Hiển thị nhãn AI khác biệt với nhãn cuối cùng đã được cán bộ xác nhận.

OTHER là nhãn hợp lệ cho phản ánh hợp lệ ngoài 10 nhóm. Không hiển thị/ghi các trạng thái thiếu thông tin, chưa gán nhãn hoặc lỗi inference như một category. Dashboard luôn hiển thị đủ 11 nhóm, cả khi số lượng bằng 0.

## 11. UI theo Database baseline

Chi tiết màn hình cần phân biệt report raw content, prediction history, review history và final category. Không cho chỉnh sửa trực tiếp raw_content hoặc prediction gốc từ control kiểm duyệt. Lịch sử review được hiển thị theo quyền; ghi chú nội bộ không được lộ trong Citizen Portal.

Dataset UI hiển thị Dataset name + version label; version FROZEN là read-only. Sample có nhãn category hoặc labeling status riêng. Metrics UI cần chỉ rõ split, averaging và category nếu là metric theo lớp.


## 12. Admin Portal foundation — Prompt 12

- Admin Portal có shell riêng gồm sidebar, topbar, breadcrumb, account context và vùng nội dung; không tái sử dụng Citizen navigation.
- RECEIVER và ADMIN được vào dashboard/phản ánh. Datasets và model registry chỉ dành cho ADMIN theo đúng API hiện có.
- Route /admin chuyển tới /admin/dashboard; mọi route quản trị đều đi qua authentication + role guard, các trang ADMIN-only có guard bổ sung.
- Menu mobile có control mở/đóng, hỗ trợ keyboard và responsive layout.
- DataTable, Pagination, FilterControls, SearchInput, ConfirmationDialog và Notification là shared components. LoadingState/ErrorState/EmptyState tái sử dụng từ foundation.
- Dashboard đọc summary và category metrics trực tiếp từ Backend. Không có số liệu hoặc danh mục giả.
- Hai dashboard API nhận chung status/category/date filters; ngày dùng UTC calendar day và khoảng nửa mở. Chỉ render khi cả hai response của cùng filter hoàn tất.
- Category chart dùng catalog từ Backend và thống kê final category; workflow chart dùng sáu report statuses từ summary. Prediction inference status không được hiển thị như report workflow.
- Pending review chỉ tính prediction mới nhất chưa có review tương ứng; KPI danh mục active đếm số danh mục, không phải số report.
- Reports, Dataset và Model screens trong Prompt 12 chỉ là route landing cho navigation; chưa phải giao diện review/editor/lifecycle. Training Runs và User Administration không hiển thị vì Backend chưa mount các API tương ứng.
- Staff login dùng endpoint hiện tại; session, role và CSRF tiếp tục do Backend xác minh. 401 làm AuthContext về anonymous; 403 không xóa phiên hợp lệ.


## 13. Admin Report Management — Prompt 13

### 13.1. Report register
- Route \`/admin/reports\` dùng API report thật; cột gồm report ID, summary, sender account ID được phép xem, final category, created time, address/WGS84, workflow state, latest AI prediction status và persisted human review status.
- Search hỗ trợ report UUID (kể cả một phần) và raw content thông qua SQL query; không dùng client-side filtering.
- Bộ lọc server-side gồm workflow status, final category, created date range (UTC calendar days) và latest persisted prediction status.
- Giữ filter khi đổi trang; page size 10/20/50; tổng số lấy từ response meta; có refresh, loading/error/retry và empty state.

### 13.2. Report detail
- Route \`/admin/reports/:reportId\` hiển thị nội dung nguyên bản read-only, sender UUID, thời điểm, address/coordinates, AI prediction history, persisted review history và sanitized processing timeline.
- AI suggestion, confidence semantics, human review và final category phải được trình bày tách biệt. Không hiển thị internal model/preprocessing/prediction IDs như thông tin người dùng.
- Người gửi được nhận diện bằng \`user_id\` vì staff detail/list API hiện tại không cấp email/phone/display name. UI không suy đoán hoặc tự tải hồ sơ người dùng qua API khác.
- Attachment metadata và private binary download tách biệt. Chỉ READY mới được gọi staff download API; preview/lightbox/download dùng in-memory Blob URL và revoke khi unmount.
- Review form chỉ xuất hiện khi tồn tại prediction đã persist; gửi selected category, prediction ID và optional staff note. Status actions chỉ gợi ý transitions hợp lệ theo role; Backend kiểm tra lại mọi transition/permission.
- Không có thao tác chỉnh sửa \`raw_content\`; detail hiển thị read-only.

### 13.3. Authorization / errors
- Admin route vẫn nằm dưới RECEIVER/ADMIN guards.
- Backend vẫn quyết định permission trên mọi API; 401 kết thúc session theo AuthContext, 403 báo access denied, 404 không tiết lộ ID/resource không có.
- Không sử dụng private local storage path hay public URL cho ảnh.


## 14. Admin Review & Report Workflow — Prompt 14

- Review form hiển thị nội dung gốc read-only, prediction được lưu, nhãn AI, confidence theo đúng confidence_type, danh mục cuối hiện tại và review history.
- Khi submit review, frontend gửi report ID, prediction ID, category code, note tùy chọn, latest review ID và final category ID của snapshot đang xem.
- Review history phân biệt CONFIRMED/CORRECTED; hiển thị reviewer, thời gian, danh mục trước/sau, prediction được đánh giá và note.
- Status action chỉ đưa ra các transition có trong workflow Backend. RECEIVER không thấy thao tác reopen; ADMIN được phép reopen RESOLVED -> IN_PROGRESS.
- Status submit gửi expected_status lấy từ report hiện tại. Backend là nguồn quyết định cuối cùng.
- Hai form có in-flight guard; confirmation dialog khóa confirm/cancel và Escape khi request đang xử lý.
- HTTP 409 được diễn giải là dữ liệu đã thay đổi/transition conflict; frontend tải lại report + reviews + timeline để người dùng kiểm tra trước khi thao tác lần nữa.
- Không thay đổi Prediction, không sửa raw_content, không tạo workflow status mới. Review và final category vẫn được commit atomically ở Backend.


## Prompt 18 — Admin Dataset CSV Import

Route /admin/datasets dùng trang import thật thay cho placeholder. Người dùng có role RECEIVER/ADMIN mới qua được route guard; Backend vẫn yêu cầu quyền dataset.manage theo ACTIVE + UUID allow-list.

Luồng giao diện:
1. Tải danh sách Dataset hiện có và chọn version đích. Chỉ các trạng thái DRAFT/READY/VALIDATING được chọn.
2. Chọn file .csv; chọn file chỉ lưu File trong browser, chưa upload.
3. Nhấn Xem trước và kiểm tra để gửi multipart file tới preview API.
4. Hiển thị SHA-256, encoding, Dataset/version, số dòng tổng/hợp lệ/từ chối, preview tối đa 20 dòng và lỗi theo line/column. Các lỗi cấu trúc file cũng hiển thị khi API trả 422.
5. Chỉ hiển thị nút Xác nhận import khi preview trả can_import=true. Confirm gửi lại đúng file và signed token.
6. Hiển thị receipt: import ID, filename, actor, timestamp, Dataset/version, file hash, total rows, imported sample count, validation result và result status. Preview lại file đã import sẽ hiển thị receipt hiện có, không tạo lần ghi mới.

Giao diện không tự gán nhãn/split, không cho rằng source đã có license và không hiển thị raw storage path. API vẫn là nguồn quyết định; 401/403, file lỗi, duplicate, frozen state, transaction conflict đều có trạng thái lỗi riêng. Dataset cần validate lại sau import do trạng thái trở về DRAFT.


## 19. Dataset Management UI — Prompt 19

### 19.1. Routes and Dataset register

- /admin/datasets là danh sách Dataset có phân trang, filter status, loading/error/retry và empty state. DataTable và Pagination dùng shared components.
- Mỗi dòng hiển thị name, version, parent version (liên kết tới Dataset cha nếu có), status, sample count, class distribution nếu API trả về, created time, creator UUID nếu API trả về, validation state và freeze state.
- Backend chưa cung cấp filter/search theo Dataset name nên không giả lập client-side search trên một trang dữ liệu.
- Create form chỉ nhận Dataset name + version label; Backend quyết định label schema mặc định, trạng thái DRAFT, actor và uniqueness.
- Không có nút xóa Dataset vì API hiện không có delete endpoint.

### 19.2. Dataset detail và sample list

- /admin/datasets/:datasetId hiển thị metadata, parent ID, label schema, created/frozen timestamps, split configuration, class distribution và provenance summary theo GET detail.
- Sample table dùng page/page_size ở Backend. Bộ lọc category, split, labeling status và search text được gửi cùng request tới sample collection API; không tải toàn bộ samples về lọc cục bộ.
- Mỗi sample hiển thị text, category, split, labeling status, source type, source report/review IDs khi API cung cấp, created/updated time và sample text_fingerprint SHA-256. Source report/review fields hiện có là read-only khi sửa vì PATCH API không hỗ trợ thay đổi chúng.
- Khi người có quyền thêm/sửa/xóa sample, UI refresh Dataset metadata/statistics và sample page; Backend invalidation READY về DRAFT theo API contract.
- Edit chỉ expose fields PATCH hỗ trợ. Source report/review provenance hiện có là read-only trong form sửa. Report ID và Review ID phải đi cùng nhau khi tạo sample sourced.

### 19.3. Validation and fingerprint semantics

- Validation chỉ hiển thị response POST validate: valid/invalid, issue list, sample_count, labeled_sample_count, split_counts, class_distribution và Dataset snapshot dataset_fingerprint.
- UI không tính lại validation, category distribution hoặc fingerprint tại browser.
- Sample fingerprint là dataset_samples.text_fingerprint của từng sample; Dataset snapshot fingerprint là SHA-256 của snapshot Dataset được validate. Hai giá trị có nhãn/địa điểm hiển thị khác nhau.
- Khi metadata hoặc sample mutation làm validation cũ mất hiệu lực, UI xóa kết quả validation đang hiển thị và yêu cầu validate lại.

### 19.4. Freeze and versioning

- Chỉ hiển thị thao tác khi Backend Dataset status là READY.
- Xác nhận trước khi gọi endpoint version hiện có. Endpoint thực hiện revalidation, chuyển parent sang FROZEN và tạo child DRAFT trong cùng transaction.
- UI chỉ thông báo thành công sau khi API trả cả frozen_parent và new_version. Hiển thị liên kết parent/child từ payload trả về.
- FROZEN/ARCHIVED là read-only; Backend vẫn kiểm tra invariant và có thể trả 409 nếu có thay đổi đồng thời.

### 19.5. Authorization and resilience

- Role guard RECEIVER/ADMIN chỉ là lớp bảo vệ route. Không suy diễn role thành permission dataset.manage và không hard-code UUID hoặc allow-list.
- Khi API Dataset, samples hoặc CSV trả 403, giao diện xóa/ẩn Dataset data, sample data, preview/receipt và mọi mutation controls; chỉ cung cấp thao tác retry để tải lại sau khi quyền được cấp. Không tiếp tục gửi mutation trước khi Backend xác nhận quyền trong request tương ứng.
- 401 theo AuthContext kết thúc session, 404 báo resource không còn, 409 báo conflict và trigger reload dữ liệu.
- POST/PATCH/DELETE/CSV multipart requests dùng CSRF token từ AuthContext. Nút được disable khi token chưa sẵn sàng nhưng Backend vẫn là nơi quyết định quyền.
- Loading, error/retry, empty, success, access denied, validation errors và conflict được thể hiện rõ. Không triển khai Training UI trong Prompt 19.

## 21. Training Management UI — Prompt 21

- Admin routes: `/admin/training`; hiển thị mục Huấn luyện cho role RECEIVER/ADMIN. Route guard chỉ cải thiện trải nghiệm; mọi request dùng `training.manage` do Backend kiểm tra.
- Danh sách dùng `GET /api/v1/admin/training-runs` phân trang và filter status/Dataset. Không hiển thị filter model family hoặc thời gian vì API chưa hỗ trợ các filter đó.
- Form dùng Dataset API để lấy các version `FROZEN`, model family `NB`, `SVM`, `CNN_1D`, `LSTM`, random seed 0–2^31−1 và epochs 1–500. POST dùng idempotency key và CSRF token. Backend tiếp tục xác nhận permission, snapshot, Dataset validation và cấu hình.
- Detail chỉ hiển thị status, stage/progress, attempt, timestamps, duration, snapshot hash, failure summary và metrics nhận từ API. Không tạo progress phần trăm, không hiển thị đường dẫn artifact/filesystem, stack trace, logs container hoặc PII.
- Cancel chỉ xuất hiện cho QUEUED/RUNNING; QUEUED được hủy ngay, RUNNING là yêu cầu hủy theo checkpoint. Backend response quyết định trạng thái cuối.
- List và detail dùng polling tuần tự, không chồng request, backoff 3–15 giây và dừng terminal/unmount/tối đa 10 lần; dữ liệu được gắn nhãn stale khi tự làm mới đã dừng hoặc request lỗi.
- Contract gaps đang hiển thị rõ trong detail: Training API chưa trả creator, config/hyperparameters hay log summary; Dataset API cần `dataset.manage` riêng với `training.manage`, nên một Training Manager chỉ có quyền training không thể tải selector. Các trường/filter này không được suy ra ở browser.

## 22. Model Registry UI — Prompt 23

- `/admin/models/*` là màn hình Model Registry thật, dùng list/detail/register/approve/activate/rollback API; trang tương thích mobile và dùng shared Admin table, state, pagination, confirmation components.
- Role RECEIVER/ADMIN chỉ qua navigation guard. API `model.manage` là nguồn authoritative và 403 phải xóa/ẩn dữ liệu registry.
- Approve chỉ enable khi detail API trả EVALUATED + approval eligible; activate chỉ cho APPROVED; rollback target phải RETIRED đã approved. Mọi lifecycle action có confirmation; activate/rollback gửi active version đã quan sát và yêu cầu reload khi 409.
- Metrics hiển thị score type/calibration status từ API. Không gọi SVM raw decision score là xác suất; không suy ra calibration hoặc tự tính metrics. Không render artifact URI/path hoặc container logs.
- Polling exponential backoff giới hạn lượt, dừng khi terminal hoặc unmount. UI chỉ render status/metrics/audit event do Backend cung cấp.
- Dedicated `model.manage` allow-list chính sách Proposed trong ADR-0007; empty list deny-all.
