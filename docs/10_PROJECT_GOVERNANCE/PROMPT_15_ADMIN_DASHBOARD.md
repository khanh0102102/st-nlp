# PROMPT 15 — ADMIN DASHBOARD COMPLETION

| Thuộc tính | Giá trị |
|---|---|
| Module | Admin Dashboard |
| Branch triển khai | `feature/prompt-15-admin-dashboard` |
| Base | `main` tại `ecc5334ee48f34ab8e62085e63ad8255827eb8e5` |
| Trạng thái | Implementation verified — Docker CI PASS; chờ owner review/merge PR |
| Database migration | Không yêu cầu |
| Phạm vi | Dashboard summary, categories, filters, pending review aggregate và charts |
| Ngoài phạm vi | Admin map, marker, clustering (Prompt 16) |

## 1. Giữ lại API hiện có

Không tạo endpoint dashboard mới. Hai endpoint đang dùng được giữ nguyên:

- `GET /api/v1/admin/dashboard/summary`
- `GET /api/v1/admin/dashboard/categories`

Cả hai tiếp tục sử dụng `require_roles("RECEIVER", "ADMIN")`. Endpoint catalog `GET /api/v1/admin/categories` cũng được giữ lại.

## 2. Filter contract

Hai endpoint dashboard nhận cùng bốn query parameters tùy chọn:

- `status`
- `category_code`
- `created_from`
- `created_to`

Backend tạo một report scope theo tất cả filter được cung cấp; không tải toàn bộ report sang frontend. Status phải thuộc `VALID_WORKFLOW`; category code phải tồn tại trong active catalog. Giá trị được cung cấp nhưng không hợp lệ trả 422 thay vì bị bỏ qua.

Date-only filter sử dụng UTC calendar day:
- `created_from`: `created_at >= YYYY-MM-DD 00:00:00+00:00`.
- `created_to`: `created_at < (ngày kế tiếp) 00:00:00+00:00`.
- Range đảo ngược trả 422.
- Khoảng ngày được thể hiện bằng nửa mở `[start, end)`, không dựa vào timestamp cuối ngày.

Summary và category aggregates phải nhận cùng filter state. Status counts trả đủ sáu workflow statuses; tổng count của chúng phải bằng `total_reports`. Categories trả đủ category rows đang active kể cả count 0.

## 3. Pending review definition

Với mỗi report thuộc filtered report scope:
1. Chọn prediction mới nhất theo đúng ordering Admin Report API: `created_at DESC, id DESC`.
2. Chỉ giữ prediction có `needs_review = true`.
3. Kiểm tra không tồn tại `prediction_reviews` cho đúng cặp `prediction_id + report_id`.

Schema dùng composite foreign key:
`prediction_reviews(prediction_id, report_id) -> predictions(id, report_id)`.
Vì vậy review của prediction cũ hoặc report khác không thể làm hoàn tất review cho latest prediction. Query dùng PostgreSQL window function `row_number()` và `NOT EXISTS`; không sửa/xóa prediction hoặc review history.

## 4. Frontend

AdminDashboardPage hiện có được nâng cấp thay vì thay mới:
- Giữ KPI tổng report, pending review và active category count.
- Thêm date/status/category filters và reset.
- Truyền cùng filter object đến hai endpoint.
- Dùng AbortController và không render response của filter cũ.
- Thêm category distribution chart và report workflow status chart.
- Categories/status entries lấy từ response Backend, không hard-code catalog ở UI.
- Category chart đếm `final_category_id`; chưa được review/final-category thì không tự gán vào category.
- Workflow chart chỉ biểu diễn report status, không trộn với inference status.
- Mỗi chart hiển thị label, count, zero rows, tooltip và empty state.

Repository không có chart package đã cài. UI dùng thanh biểu đồ HTML/CSS native, không thêm dependency mới.

## 5. Authorization và integrity

Cả hai endpoint tiếp tục được bảo vệ bởi server-side role dependency:
- Anonymous: 401.
- CITIZEN: 403.
- RECEIVER: 200.
- ADMIN: 200.

Prediction và PredictionReview giữ append-only triggers hiện có. Dashboard là read-only aggregate; không cần schema/table/migration mới. Baseline 12 business tables, 11 category codes và sáu workflow statuses không thay đổi.

## 6. Test coverage được bổ sung

Backend PostgreSQL integration tests:
- No prediction; latest pending chưa review; latest đã review.
- Prediction cũ needs_review nhưng latest không cần review.
- Prediction cũ đã review trong khi latest mới cần review.
- Multiple predictions và multiple reviews cùng prediction.
- Composite FK ngăn review ghép prediction của report khác.
- Shared filter; kết hợp status/category/date; date range cùng ngày và ranh giới UTC.
- Invalid status/category/date range trả 422.
- Đủ active category rows kể cả zero count.

Frontend:
- Initial load, KPI và 11 category rows.
- Combined filter, reset, date-range validation.
- Cập nhật hai endpoint cùng parameters.
- Charts, zero/empty state.
- Loading khi filter đang tải; error, retry, refresh, 401 và 403.

Test file tồn tại không được xem là test pass. Chỉ cập nhật acceptance status sau khi Docker CI thực thi thành công trên branch này.

## 7. Performance observations / limits

- Backend thực hiện aggregate SQL, không tải toàn bộ report về browser.
- Latest prediction ordering tận dụng index hiện có `ix_predictions_report_created`; review lookup có index `ix_prediction_reviews_prediction_reviewed`.
- Chưa có workload production, execution plan benchmark hoặc SLA được duyệt; không tuyên bố latency/SLA.
- Không áp dụng cache aggregate để tránh số liệu stale sau khi report/review thay đổi.

## 8. Acceptance evidence

GitHub Actions [run #379](https://github.com/khanh0102102/st-nlp/actions/runs/46416148249) chạy trên commit `a9c291b9dacd44925705d5fb138f848733890ba2` của PR #19 và kết thúc `SUCCESS`.

| Check | Kết quả thực tế |
|---|---|
| Docker Compose config | PASS |
| Lockfile generation trong container | PASS |
| Build application/test images | PASS |
| Frontend typecheck + lint + Vitest | PASS — 19 test files, 136 tests |
| PostgreSQL migration/seed/backend tests | PASS — 177 passed, 1 skipped, 10 warnings |
| Neural model tests | PASS — 8 passed |
| ML trainer CLI smoke test | PASS |
| Compose stack startup | PASS |
| Frontend/API liveness/readiness health checks | PASS |
| Compose volume cleanup | PASS |

Không có migration mới. CI seed xác minh đúng 11 category trên baseline 12 bảng. Không có SLA/performance benchmark hoặc execution-plan benchmark; index hiện hữu được tái sử dụng và không có claim về latency.

Prompt 15 implementation và test acceptance đã được xác minh trên branch/PR này. PR vẫn ở trạng thái draft để chủ dự án review; chưa merge và `main` không bị thay đổi. Prompt 16 không thuộc branch/phạm vi này.
