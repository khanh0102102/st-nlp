# PROMPT 16 — ADMIN REPORT MAP

| Thuộc tính | Giá trị |
|---|---|
| Trạng thái | Implemented — Docker CI PASS; PR open |
| Branch | \`feature/prompt-16-admin-report-map\` |
| Base | \`e29d54bbbbfbda4f363ec71a818737e60acb264a\` |
| Cập nhật | 2026-11-30 |

## 1. Audit hiện trạng

- Map UI của Citizen đã dùng Leaflet 1.9.4; \`coordinates.ts\` đã kiểm tra WGS84 và chuẩn hóa 6 chữ số thập phân; \`locationMapConfig.ts\` chứa cấu hình tile URL, attribution và max zoom.
- Docker Compose đã chuyển \`VITE_MAP_TILE_URL\`, \`VITE_MAP_TILE_ATTRIBUTION\`, \`VITE_MAP_MAX_ZOOM\` qua build/dev; không thêm provider key hoặc library.
- Admin report list API có status/category/UTC date filters, page_size 1..100 và sort \`created_at DESC, id DESC\`.
- \`reports.latitude/longitude\` là \`NUMERIC(9,6)\`, paired-null check và range constraints; WGS84/EPSG:4326. Không có PostGIS/spatial index.
- API map đã tồn tại nhưng trước đây mặc định 1.000, tối đa 5.000 bản ghi và chưa phân trang/ngày filter. Route được nâng cấp tại chỗ.

## 2. API contract

\`GET /api/v1/admin/map/reports\`, RECEIVER/ADMIN.

| Parameter | Default / giới hạn |
|---|---|
| status | Một trong sáu workflow statuses |
| category_code | Category active trong catalog |
| created_from / created_to | UTC calendar day inclusive |
| page | 1 |
| page_size | 50 mặc định, 1..100 |

Payload marker: \`id\`, \`summary\` (180 chars), \`category\`, \`status\`, \`submitted_at\`, \`latitude\`, \`longitude\`. Payload không có \`user_id\`, \`address\`, full \`raw_content\`, PII hoặc attachment metadata. Query loại bỏ tọa độ null/ngoài miền; database constraints tiếp tục là lớp bảo vệ cuối.

## 3. Frontend

- Route/sidebar \`/admin/map\` dưới RECEIVER/ADMIN route tree.
- Leaflet/provider config và WGS84 validator được chuyển về \`frontend/src/shared/maps\`; Citizen import paths re-export shared modules.
- Status/category/date filters gọi API server-side; page size cố định 50. Request cũ được hủy với AbortController.
- Marker theo trạng thái; popup dùng DOM \`textContent\`; panel chọn marker hiển thị summary/category/time/status và link detail.
- Provider error, loading, empty, API error/retry đều có trạng thái.
- Pan/zoom không gọi API. Không real-time, clustering hoặc viewport loading.

## 4. Performance, privacy và provider

- UI render tối đa 50 điểm/trang; API hard cap 100. Pagination truy xuất thêm các tập có vị trí phù hợp.
- Không thêm clustering: chưa có bằng chứng marker density cần thiết; đánh giá lại khi có workload đo được.
- Không dùng viewport loading vì chưa có PostGIS/spatial index; không tạo API request trên map movement.
- Tile attribution giữ từ shared provider config; custom provider cần HTTPS và attribution.
- Production provider, quota và terms vẫn là TBD-017. Không đưa secret vào Vite environment vì giá trị VITE được bundle vào client.
- NFR-PERF-01/02 tiếp tục BLOCKED đến khi workload/latency target được duyệt và đo. Không tuyên bố đã benchmark.

## 5. Verification

- Docker CI [run #393](https://github.com/khanh0102102/st-nlp/actions/runs/46421441534) completed SUCCESS on PR head `ad3b8c86eac43f277461ab6fe1c2ddc05b23f1a0`.
- Frontend: 21 test files / 145 tests passed; strict type-check and ESLint passed.
- Backend PostgreSQL/API: 182 passed, 1 skipped, 10 warnings; migration/seed tests passed.
- Neural tests: 8 passed; ML trainer CLI smoke test passed.
- Docker Compose validation/build/startup, frontend/API health, liveness/readiness and volume cleanup passed.
- PR #20 is open and not merged. Manual real-browser/device tile-provider verification and production provider/quota review remain; no performance benchmark or production deployment is claimed.
- No database migration, business table, new role/status, new dependency or Prompt 15 dashboard/KPI change.
