# IMPLEMENTATION STATUS — ST-NLP

Ngày cập nhật: 2026-11-30

## Repository và bằng chứng

- Repository: https://github.com/khanh0102102/st-nlp
- Base branch: main — chưa được thay đổi trong đợt triển khai này.
- Working branch: feature/frontend-foundation (created from the current main HEAD; not merged).
- Code snapshot cho Frontend Foundation đã được Docker CI xác minh: `c70e2716cb1c470619ab4e6f5920ea04c2eded2a` (CI run #46232603585, SUCCESS).
- Working branch `feature/frontend-foundation` được tạo từ main HEAD `2dc0783a43737349ff947edd9d1fd25c40949908`; `main` không thay đổi.
- Không tự tạo/merge PR; việc đưa feature vào main cần được chủ dự án duyệt.

### CI evidence

GitHub Actions run [#46232603585](https://github.com/khanh0102102/st-nlp/actions/runs/46232603585), conclusion SUCCESS, trên commit `c70e2716cb1c470619ab4e6f5920ea04c2eded2a`.

| Hạng mục | Kết quả | Ghi chú |
|---|---|---|
| Compose validation | PASS | Run #46231579149: `docker compose config --quiet` |
| Docker builds | PASS | Web, frontend-test, API, backend-test, CPU ML test và trainer images |
| Frontend | PASS | TypeScript strict + ESLint; **5 test files, 25 tests passed** |
| Fresh PostgreSQL migration | PASS | Alembic migration upgrade/seed/downgrade/re-upgrade |
| Backend pytest | PASS | **132 passed, 1 skipped** trong API test image |
| Neural component tests | PASS | **8 passed** trong CPU ML test image |
| ML trainer CLI smoke | PASS | `python -m app.ml.cli --help` qua Compose profile |
| Application startup | PASS | API và web khởi động trong Docker Compose |
| Health checks | PASS | frontend `/health`, API `/health/live` và `/health/ready` |

Test bị skip trong backend image là module phụ thuộc PyTorch; neural tests tương ứng chạy riêng trong CPU ML test image. Run #26 dùng GitHub Actions Docker runner; phiên môi trường này không có Docker CLI để chạy Docker local. DB-backed training integration dùng synthetic samples để xác minh mechanics, không đánh giá chất lượng mô hình trên dữ liệu thật. Google OAuth credentials thật chưa được xác minh.

## Trạng thái theo subsystem

| Subsystem | Trạng thái | Bằng chứng / giới hạn |
|---|---|---|
| Docker/local foundation | DONE cho local CI baseline | Compose validation/build/start và health checks pass trong run #17; production deployment chưa nghiệm thu |
| Database | DONE cho Milestone 1 scope | Đúng 12 business tables; migration 0001+0002; seed 11 categories; PostgreSQL guards cho raw_content/review và single ACTIVE model; upgrade/downgrade/re-upgrade CI PASS |
| Category catalog | DONE | Đúng 11 category code và order; seed verified trong CI |
| Backend core/auth | PARTIAL | Session/CSRF/role checks, staff login và Google OIDC flow có code; Google OAuth thật chưa xác minh |
| Citizen APIs | PARTIAL | Prompt 11 history/detail and owner-scoped attachment reads verified by Docker CI runs #299/#300; full auth-provider and end-to-end citizen→review→training lifecycle acceptance remains open |
| Admin APIs | PARTIAL | Report review/history và model registry có authorization/integrity tests; dashboard/map/dataset portal và full workflow chưa nghiệm thu |
| Dataset management | PARTIAL | Dataset/sample CRUD, validation và freeze protections có nền tảng; chưa có dataset thật được cung cấp và duyệt |
| Model registry | DONE cho local lifecycle baseline | DB single-ACTIVE index, advisory-lock concurrency, approve/activate/rollback tests; chưa có model được đánh giá trên dữ liệu thật |
| Vietnamese preprocessing | DONE ở mức module | NFC/lowercase/whitespace, Underthesea tokenizer, version metadata và fingerprint; tests pass |
| Metrics | DONE ở mức module | Accuracy, macro/weighted precision-recall-F1, per-class support và confusion matrix; tests pass |
| Classical NLP | DONE ở mức model component | TF-IDF word n-gram + MultinomialNB/LinearSVC, fit/predict parity và artifact save/load tests; chưa đánh giá chất lượng trên dataset thực |
| CNN 1D / BiLSTM | PARTIAL | Model components, CPU artifact load/predict, short-sequence tests; 8 tests pass; training lifecycle trên dataset/database chưa E2E verified |
| Training orchestration | PARTIAL | NB/SVM end-to-end trên synthetic frozen DB dataset đã test, gồm run/metrics/model/artifact; CNN/LSTM và real/approved dataset training vẫn chưa E2E verified |
| Inference integration | NOT_STARTED / BLOCKED | Chưa có authenticated inference service hoàn chỉnh và active model; không tạo prediction giả khi thiếu model |
| Frontend | PARTIAL (Prompts 07–11 implementation) | Foundation, citizen auth/profile, report submission/location, history list/detail, page-size/refresh, latest AI status, private image preview/lightbox/download, separate AI/final category and public timeline are implemented. Prompt 11 final Docker CI runs #299/#300: 13 test files / 92 tests PASS. Admin Portal remains incomplete. |
| Full integration / E2E | NOT_STARTED | Chưa chứng minh trọn luồng citizen report → review → frozen dataset → training → active inference |
| Production readiness | NOT_READY | OAuth, secrets, persistent storage, monitoring, backups, security review, NFR và deployment còn mở |

**Documentation snapshot:** `c703c4b55a37dbbefd67770ca713b60d20360888`, verified by [GitHub Actions run #28](https://github.com/khanh0102102/st-nlp/actions/runs/46147112115), SUCCESS. Run #28 on the final RTM/test-inventory correction reports 61 backend passed, 1 skipped, 8 neural passed; migration/seed, trainer CLI, stack startup and health checks PASS.

## Milestone 1 — acceptance evidence

Bằng chứng: GitHub Actions [run #26](https://github.com/khanh0102102/st-nlp/actions/runs/46146303002), code commit `e89f9287ac07e83094eda0aa3f7cc65b9ec15963`.

| ID | Tiêu chí | Trạng thái | Bằng chứng / giới hạn |
|---|---|---|---|
| M1-01 | recorded luôn được khởi tạo | DONE | Audit event tính cả khi ML_SERVICE_URL rỗng; endpoint regression test |
| M1-02 | Tạo report khi ML_SERVICE_URL rỗng | DONE | FastAPI TestClient + PostgreSQL trả 201 |
| M1-03 | Không tạo prediction giả | DONE | INFERENCE_FAILED; category/confidence NULL khi service thiếu, unavailable hoặc body sai schema |
| M1-04 | Regression report tests | DONE | Endpoint tests chạy trong backend Docker suite |
| M1-05 | Giữ nguyên raw_content | DONE | Không trim trước persist; DB trigger từ chối UPDATE |
| M1-06 | Test nguyên văn Unicode/raw text | DONE | Whitespace, newline, tiếng Việt NFC/NFD và DB immutability |
| M1-07 | Review + final category cùng transaction | DONE | Insert/flush review, transaction-local marker, update report, commit/rollback |
| M1-08 | Quyền review | DONE | API guard và PostgreSQL trigger chỉ chấp nhận ACTIVE RECEIVER/ADMIN |
| M1-09 | DB enforce invariant | DONE trong phạm vi M1 | Review/final-category pair, append-only review, raw_content immutable; chưa exhaustive 12 bảng |
| M1-10 | Activation concurrency/rollback | DONE | Partial unique index, advisory lock, concurrent activation và rollback tests |
| M1-11 | Migration + seed 11 categories | DONE | PostgreSQL fresh/upgrade/downgrade/re-upgrade và seed PASS |
| M1-12 | Giữ đúng 12 business tables | DONE | Schema test xác minh 12; alembic_version là bảng kỹ thuật |
| M1-13 | Docker suite + health | DONE | 61 passed, 1 skipped; neural 8 passed; build, CLI, startup và health PASS |
| M1-14 | Tài liệu theo bằng chứng | DONE | README, RTM, status, plan, decision log, DB/API/test/deployment docs được đồng bộ; Docker CI run #28 trên commit docs c703c4b SUCCESS |

Milestone 1: **DONE trong phạm vi 14 tiêu chí của milestone**, với bằng chứng Docker CI run #26 (code/regression) và run #28 (documentation snapshot). Kết luận này không đồng nghĩa toàn bộ sản phẩm đã hoàn thành: Citizen/Admin Portal, OAuth thật, authenticated inference service và đánh giá chất lượng trên dataset thật tiếp tục thuộc các milestone sau.
## Prompt 07 — Frontend Foundation (2026-11-29)

**Branch:** `feature/frontend-foundation`  
**Base:** `main` at `2dc0783a43737349ff947edd9d1fd25c40949908`  
**Code commit verified:** `c70e2716cb1c470619ab4e6f5920ea04c2eded2a`  
**CI:** [run #46232603585 — SUCCESS](https://github.com/khanh0102102/st-nlp/actions/runs/46232603585)  
**Merge state:** not merged

Source scope added:
- Application routing, public sign-in entry, protected Citizen/Admin route trees and role guards.
- Central API client with same-origin base URL, credentials, typed HTTP errors, request IDs, timeout, CSRF enforcement for unsafe methods, binary response helper, 401 session notification and single-flight CSRF refresh/retry once when Backend explicitly reports an expired CSRF proof.
- Auth Context that restores the Backend cookie session through `/api/v1/auth/me`, obtains the signed CSRF token from `/api/v1/auth/csrf`, keeps it in memory only and supplies the shared API client with the Backend token-refresh callback.
- Shared loading, error, empty and success states; responsive base shell and keyboard focus/skip-link styling.
- Frontend unit tests for API client, Auth Context, route guards, shared state components and portal navigation (5 files, 22 tests passed in Docker CI).
- Docker-only Vite development, frontend-test and tools profiles; Vite same-origin API proxy; CI runs type-check, lint, unit tests and uploads a generated npm lockfile artifact.

No Citizen business forms, profile editing, report history, attachment workflow or Admin business modules were added. No Backend, Database, migration or API contract was changed.

Known reproducibility gap: `frontend/package-lock.json` is generated in Node 26 Docker/CI and uploaded as artifact `frontend-package-lock`, but it is not yet tracked in Git. CI used the generated lockfile with `npm ci`; a fresh clone without the lockfile falls back to `npm install`. Commit the generated lockfile before claiming deterministic npm installs for all contributors. Python transitive dependencies also remain without a complete hash lock.

## ML implementation detail

- Preprocessing version hiện tại: vi-nfc-lower-underthesea-v1.
- Giữ dấu tiếng Việt, số và từ phủ định; không áp dụng stopword removal mặc định.
- Classical pipeline: preprocessing → TF-IDF unigram/bigram → NB hoặc LinearSVC.
- NB dùng MODEL_PROBABILITY_UNCALIBRATED; SVM dùng RAW_DECISION_SCORE.
- CNN/LSTM chạy trong training/test image riêng; API runtime không cài PyTorch.
- CPU neural dependency được cài từ PyTorch CPU wheel index.
- Artifacts được ghi dưới MODEL_ARTIFACTS_DIR và lưu checksum/metadata trong model registry khi training transaction hoàn tất.
- Không được xem test model component là bằng chứng model đạt chất lượng phân loại đô thị thực tế.

## Invariants bắt buộc

- Chính xác 11 category codes theo classification specification.
- Chính xác 12 bảng nghiệp vụ được phê duyệt.
- reports.raw_content bất biến.
- Predictions và prediction reviews append-only.
- reports.final_category_id chỉ được đặt sau authorized human review.
- Dataset FROZEN và samples của nó bất biến.
- Training chỉ dùng dataset FROZEN.
- Không tạo nhãn OTHER mặc định cho input lỗi/thiếu thông tin.
- Không bịa confidence; giữ riêng raw decision score, uncalibrated probability và calibrated probability.
- Ảnh là bằng chứng hỗ trợ, không tự biến thành input Computer Vision.

## Recent implementation commits

| Commit | Nội dung |
|---|---|
| 5b3ae936407d5bf3f1067e8f1c1cc207596d114b | Gỡ ML Compose service chưa có Dockerfile; tránh prediction giả khi không có ML service |
| a56f6acd2fa2c5f729313f76873c57f7571f37a2 | Sửa invocation pytest qua python -m pytest |
| 9c1abc7857b0fb73317407c963493db2fecc9051 | Ghi nhận baseline status và gap |
| dca5c53d38b381c8b6eff1896f560ff3b51f347d | Preprocessing, metrics, classical NB/SVM, training integration và ML Docker image |
| 0bec1c5c5b519b03064c83420c118292266f1a2e | Thêm neural CPU test stage và xử lý input ngắn |
| 590d1cbb2c6727a16edda5e8f885116d62d60d23 | Sửa newline trong CPU PyTorch requirements |
| cbc903252d82dfa256f828d019119feadc1d204d | Điều chỉnh tách install commands; CI run trung gian bị cancel |
| 5ead264e5411b6ec184e3ae3813f416ce235ba27 | Tách PyPI và PyTorch CPU index install đúng cách; CI #13 pass |
| 4af33cedd814c69784a47fe37cc4b8924668a02f | Thêm trainer CLI smoke test; CI #14 pass |
| 9042291a8309fc984c858309c791d3d80bca615f | Thêm ADR-0005 về ML training/runtime boundary |
| b2fb080a9c32724ae83d048269995d5b52605420 | Đồng bộ README, deployment, implementation status và AI/ML docs |
| 58b6acf5890c416b9d55812afdacf6739d74c560 | DB integration tests cho NB/SVM training lifecycle; CI #17 pass |
| c36d29a313b58e78314ff244071743d7af924f11 | Fix report audit/raw_content khi ML URL rỗng; CI #21 pass |
| 6f656025117325afd71ef42a8c80e5290b65f5ba | Review DB guard, single-active index, advisory lock và Docker migration test |
| 1a7859cb7dd49fe30ceb836c2cc417683b209a58 | Test report bằng TestClient/PostgreSQL, raw_content immutable và flush order |
| a5922470d497ca12958af397533d59810ac4674e | Bind final_category update với review row bằng transaction-local marker |
| 917c887745a7f02a49d7b403c1959b30d8c79a12 | Sửa PL/pgSQL delimiter; CI #25: 60 backend pass, 1 skip; 8 neural pass |
| e89f9287ac07e83094eda0aa3f7cc65b9ec15963 | Model rollback lifecycle test; CI #26: 61 backend pass, 1 skip; 8 neural pass |
| 0bf7849e3960f915bb63549ea28aaab75d8bb93a | Đồng bộ Implementation Status, RTM, kế hoạch, quyết định, DB/API/test/deployment docs và README |
| c703c4b55a37dbbefd67770ca713b60d20360888 | Sửa vị trí/cột mapping RTM và test inventory; CI #28 SUCCESS: 61 backend pass, 1 skip; 8 neural pass |

Một số commit trung gian có CI fail do cấu hình dependency; lỗi đã được sửa ở các commit sau. Không dùng các commit trung gian đó làm release baseline.

## PROMPT 11 — Citizen Report History & Detail (implementation record)

- Branch: `feature/citizen-report-history-detail`, created from main commit `6ffa3f1ad963597741818f0071bf08aff3fa7419`.
- Backend reuses the existing list/detail/latest-prediction/public-history endpoints. Citizen list/detail/prediction/history reads explicitly require role `CITIZEN`; report-scoped reads remain owner-filtered and return 404 for another citizen's report.
- Citizen list pagination now returns the human-reviewed `final_category` via one page-scoped category query and stable created_at/id ordering.
- Public timeline now returns only action, timestamp, public status/inference status, review action and category code for approved report events. It does not expose reviewer notes, actor IDs, prediction/model/preprocessing IDs, error codes or storage metadata. Audit read failures remain 503.
- Frontend adds citizen report history pagination and report detail with raw content, read-only saved location, READY attachment metadata/private download, latest AI state/score semantics, separate human final category and public timeline.
- New regression tests cover list pagination/final category, ownership/role access, timeline filtering, frontend API paths, history/detail states, separate AI/final labels and private attachment download.
- No database schema, migration, new table, category code, ML inference behavior or prediction/review write path was changed.
- Verification state: IMPLEMENTED + TESTED. Docker CI run [#46240696015](https://github.com/khanh0102102/st-nlp/actions/runs/46240696015), SUCCESS on code commit `9e2355131cb2b0954da343ca8d79f4c94c664d95`; frontend 13 test files / 84 tests passed, backend 148 passed / 1 skipped, neural 8 passed; migration upgrade/downgrade/re-upgrade, trainer CLI, Docker stack startup and frontend/API liveness/readiness all passed. PR #15 workflow run from pull_request event is separately tracked. No manual production/user acceptance has been recorded.

## PROMPT 11 — Docker CI evidence

- Pull request: [#15](https://github.com/khanh0102102/st-nlp/pull/15) — open, not merged.
- Code commit verified: `9e2355131cb2b0954da343ca8d79f4c94c664d95`.
- GitHub Actions [run #285](https://github.com/khanh0102102/st-nlp/actions/runs/46240696015), event `push`, conclusion SUCCESS.
- Frontend Docker test image: 13 test files / 84 tests passed; type-check and lint passed.
- Backend Docker/PostgreSQL suite: 148 passed, 1 skipped.
- CPU neural test image: 8 passed.
- Alembic fresh migration, downgrade and re-upgrade; seed checks; ML trainer CLI smoke; Compose application startup; frontend/API health, liveness and readiness checks: PASS.
- This is automated CI acceptance for Prompt 11 code. It is not production deployment or live manual user acceptance. Main has not been changed.

## PROMPT 11 — Extended acceptance coverage (current branch)

- Report history now selects backend `page_size` (10/20/50), refreshes by re-requesting the current server page, and displays actual address/WGS84 summary plus the most recent persisted `latest_prediction_status`.
- The Citizen list API remains limited to `page` and `page_size`; search/status filters are not exposed because the endpoint does not implement them.
- Detail now shows model version and prediction timestamp when supplied, distinguishes a missing persisted prediction (404) from a temporary service error, and offers retry for detail/prediction/timeline.
- Attachment preview, enlarged lightbox and download use the protected binary endpoint through the authenticated API client. Blob URLs exist only in page memory and are revoked on unmount. Load/decode failure is surfaced with retry where the fetch can be retried.
- Additional integration tests cover attachment ID belonging to another report ID (even for the same owner), unknown attachment (404), no session (401), wrong role (403), Citizen denial on Admin API, no prediction row (404), and read-only `raw_content`.
- This extension has not yet been run through Docker CI at this documentation snapshot. No database schema, migration or storage-policy change was made.

## PROMPT 11 — Final extended acceptance evidence

- Pull request: [#15](https://github.com/khanh0102102/st-nlp/pull/15), still open and not merged.
- Final verified code/test commit: `eba8330659ea180ab76bc384823bd3031f6a0b01`.
- GitHub Actions [run #300](https://github.com/khanh0102102/st-nlp/actions/runs/46243264482), event `pull_request`, SUCCESS; [run #299](https://github.com/khanh0102102/st-nlp/actions/runs/46243260672), event `push`, SUCCESS.
- Frontend Docker image: TypeScript strict, ESLint and **13 test files / 92 tests passed**. Added UI regressions verify multiple private image previews and persisted `INFERENCE_FAILED` state without invented category/confidence.
- Backend PostgreSQL/API suite: **157 passed, 1 skipped**. Covers list latest prediction status/page pagination, public timeline, role/owner isolation, private attachment report-ID/attachment-ID pairing, unknown attachment 404, unauthenticated 401, wrong-role 403, stale/revoked session 401, Admin API denial, no-persisted-prediction 404 and raw_content read-only behavior.
- CPU neural test image: **8 passed**.
- Alembic fresh upgrade, downgrade and re-upgrade; 11-category seed verification; ML trainer CLI smoke; Docker Compose application startup; frontend/API health, liveness and readiness: PASS.
- Prompt 11 did not create a schema migration/table or alter the 12-business-table/11-category baseline, raw_content immutability, prediction append-only or prediction-review append-only contracts.
- CI verifies Docker automated checks on the final code/test commit. Manual testing with real citizen accounts and live production deployment has not been performed. Search/status filtering remains unavailable because the Citizen list API only implements `page` and `page_size`; no fake frontend filters are presented.
- Verification state: IMPLEMENTED + TESTED by Docker CI; pending owner review/merge and manual product acceptance. Main branch remains unchanged.
## Next implementation work

1. Mở rộng DB integration tests cho CNN/LSTM training lifecycle và kiểm tra rollback/cleanup khi training thất bại; NB/SVM synthetic-data path đã có test end-to-end.
2. Chuẩn hóa fingerprint giữa Dataset API và preprocessing, bổ sung kiểm thử duplicate gần giống và đảm bảo không rò rỉ giữa data splits.
3. Hoàn thiện authenticated inference boundary: chỉ load model approved/active, verify checksum/schema/preprocessing, append prediction history; giữ no-active-model behavior rõ ràng.
4. Mở rộng API authorization/integration tests cho report submission, attachment ownership, review, dataset freeze và model lifecycle.
5. Xây dựng Citizen Portal và Admin Portal thật, kết nối API; thêm E2E workflow và map.
6. Xác minh Google OAuth bằng credentials do chủ dự án cấu hình.
7. Tạo lockfiles/transitive dependency review và bổ sung observability, security, backup/production deployment.

## Verification policy

- DONE chỉ khi code + test thích hợp + kết quả kiểm thử có bằng chứng.
- PARTIAL khi module có code nhưng chưa đủ workflow hoặc chưa có data-backed verification.
- NOT_STARTED khi chưa triển khai.
- BLOCKED khi thiếu dữ liệu, credentials hoặc quyết định cần chủ dự án.
- CI xanh cho foundation không đồng nghĩa toàn dự án hoàn tất.
- Không tự merge feature/project-foundation vào main.

## PROMPT 10 — Citizen Location Picker (implementation record)

- Branch: `feature/citizen-location-picker` (branched from main merge commit `e2add9180f0960e4e388dbe8e862c307855358a5`).
- Frontend: Leaflet 1.9.4 integrated through a React lifecycle component; configurable tile URL/attribution/max zoom; click-to-place and draggable marker; read-only map for the persisted location.
- Device location: one-shot `getCurrentPosition` only after a user click; explicit permission denied, unavailable, timeout and unsupported messages. No continuous tracking.
- Coordinate contract: WGS84 / EPSG:4326; field order `latitude`, `longitude`; frontend uses six decimal places to match PostgreSQL `NUMERIC(9,6)`; address remains manually editable and is not reverse-geocoded.
- Persistence verification: after POST with coordinates, Citizen UI reads GET detail and compares saved coordinates; mismatch or read-back failure is visible and never retries report POST.
- No backend schema, migration or endpoint change. Backend regression test covers POST → DB → GET detail round-trip and invalid coordinate pairs/ranges.
- Tile default is standard OpenStreetMap raster for local/demo usage with required attribution. No prefetch/offline/bulk tile download. Production map/geocoding provider, quota, terms and location privacy remain governed by TBD-017.
- Docker CI evidence: [GitHub Actions run #46238597844](https://github.com/khanh0102102/st-nlp/actions/runs/46238597844), SUCCESS on code commit `e6e4568b5d1f9cdbce2df6b6b018c7285ec84c08`.
- Execution results: frontend 11 test files / 72 tests passed; backend 141 passed, 1 skipped; neural 8 passed; Compose config/build, ML trainer CLI, app startup and frontend/API liveness/readiness passed.
- CI verifies component interactions and API/database coordinate round-trip. It does not prove location permission behavior on every physical device or guarantee the public OSM tile service is reachable from every deployment network.


## PROMPT 12 — Admin Portal Foundation (2026-11-29)

- Branch: feature/admin-portal-foundation, from merged Prompt 11 main SHA d78ff13af18da7216ab1783df226fdd342501647.
- Authentication audit: actual persisted roles are CITIZEN, RECEIVER, ADMIN; staff sign-in uses Backend /api/v1/auth/staff/login; authenticated identity and role codes come from /api/v1/auth/me.
- Authorization matrix: dashboard/categories/report APIs RECEIVER+ADMIN; datasets ADMIN-only; model registry ADMIN-only; staff attachment download permission is mapped to RECEIVER+ADMIN. Training-run and user-admin routes are not registered in the current Backend.
- Frontend: dedicated AdminLayout, role-aware sidebar, topbar/breadcrumb, responsive drawer, nested route guards and ADMIN-only dataset/model route gates. Citizen route/layout not changed.
- Shared primitives: DataTable, Pagination, FilterControls, SearchInput, ConfirmationDialog and Notification; existing LoadingState/ErrorState/EmptyState reused.
- Dashboard consumes actual summary/category APIs; no sample business records or fallback counts. Reports, Dataset and Model pages are route landing placeholders pending later workflow UI.
- Backend authorization remains authoritative. Integration tests cover 401 anonymous, 403 Citizen, RECEIVER/ADMIN route matrix for report/dashboard, ADMIN-only dataset/model APIs and revoked-session 401.
- No role/permission additions, business table, migration, schema, category or report status changes.
- Verification remains pending Docker CI; do not mark acceptance complete before checks finish.


## PROMPT 13 — Admin Report Management (2026-11-29)

- Branch: \`feature/admin-report-management\`, based on merged Prompt 12 main SHA \`bf84b26cb125aff133511aeff5d241e192620bc6\`.
- Backend \`GET /api/v1/admin/reports\` now supports server-side q (report ID/content), category_code, workflow status, created_from/created_to (UTC inclusive calendar dates) and prediction_status (latest persisted prediction only), plus page/page_size/total.
- List rows distinguish latest AI inference status from persisted review existence. Review status is not inferred from workflow status or category label.
- Detail adds attachment created_at metadata and a staff sanitized audit history route; review history remains available from the existing append-only endpoint.
- Frontend: real report register, server-side filters, stable filter state across pages, page sizes 10/20/50, total, loading/error/empty/retry, detailed read-only report view, AI/review/timeline sections and legal review/status actions with CSRF.
- Private staff attachment preview/download uses only the permission-checked binary API for READY files, verifies MIME and creates in-memory Blob URL (revoked on unmount); no storage path or public file URL.
- Sender privacy: current staff API exposes only \`user_id\`; no email/phone/name is fabricated or fetched without an approved API contract.
- Authorization remains RECEIVER/ADMIN; attachment permission remains \`report.attachment.download\`. Tests cover Citizen 403, anonymous 401, unknown IDs 404 and cross-report attachment-IDOR 404 with file unchanged/no audit.
- \`raw_content\` is read-only at UI/API; patch attempt returns 405 and DB value remains unchanged. No role/permission change, business table, migration or third-party dependency.
- Docker CI evidence is pending for current feature branch. Prompt 13 is not accepted until final push and pull-request workflows finish successfully.


## PROMPT 14 — Admin Review & Report Workflow (2026-11-30)

- Branch: \`feature/admin-review-workflow\`, based on merged Prompt 13 main SHA \`46e5298cd095b5fd084e5ea11e8d8b31650d8bae\`.
- Workflow audit confirmed no new status or role: SUBMITTED -> UNDER_REVIEW/REJECTED; UNDER_REVIEW -> IN_PROGRESS/REJECTED; IN_PROGRESS -> RESOLVED/REJECTED; RESOLVED -> CLOSED; ADMIN only may reopen RESOLVED -> IN_PROGRESS; REJECTED -> CLOSED; CLOSED terminal.
- Review transaction retains existing one-transaction contract: SELECT FOR UPDATE report, append PredictionReview, transaction-local review marker, update final_category_id, commit; PostgreSQL deferred constraint/trigger remains authoritative.
- Review request now carries expected_latest_review_id and expected_final_category_id. Under report row lock Backend checks current state; stale snapshot returns 409 before write.
- Status request now carries expected_status. Under report row lock Backend returns 409 when status differs from the value the staff member reviewed.
- GET review history now returns previous_category in addition to selected category, reviewer, action, note and reviewed_at; stable ordering breaks ties by review ID.
- Review/status commit failures explicitly rollback. Prediction rows are untouched and review history remains append-only.
- Frontend uses per-action in-flight refs, disables confirmation controls while busy, sends preconditions and refreshes detail/reviews/timeline after success or 409 conflict.
- Tests added for review category/prediction validation, stale review snapshot, concurrent review requests (one 201, one 409), review transaction rollback, review history fidelity, full workflow role/state matrix, stale status and status transaction rollback. Frontend tests cover request payloads and conflict refresh.
- No schema migration, new role/status/permission, new business table, dependency or storage change.
- Docker CI final evidence on commit `98822cea187695c18d890150193039794d10137c`: push [run #348](https://github.com/khanh0102102/st-nlp/actions/runs/46370758006) and pull_request [run #349](https://github.com/khanh0102102/st-nlp/actions/runs/46370765028) both SUCCESS.
- Frontend: strict type-check + ESLint PASS; 19 test files / 128 tests passed. Backend PostgreSQL/API: 172 passed, 1 skipped, 10 warnings. Neural tests: 8 passed.
- Alembic fresh upgrade, downgrade/re-upgrade, 11-category seed verification, ML trainer CLI smoke, Docker Compose startup, frontend/API health, liveness and readiness all PASS.
- Automated tests cover concurrent same-snapshot review (one 201, one 409), review/status transaction rollback, stale token conflicts, review history, invalid/inactive category, foreign prediction, full workflow role/state matrix, and append-only prediction/review invariants.
- Manual live-AI/production staff acceptance remains separate; FR-ADM-03 is correctly PARTIAL pending a review against a successful prediction generated by a deployed active model. Manual live-AI/production acceptance remains separate from automated DB/fixture tests.


## PROMPT 16 — Admin Report Map (2026-11-30)

- Branch: \`feature/prompt-16-admin-report-map\`, based on Prompt 15 main SHA \`e29d54bbbbfbda4f363ec71a818737e60acb264a\`.
- Audit found an existing \`GET /api/v1/admin/map/reports\` endpoint with a 1,000 default / 5,000 maximum unpaginated-style limit and only status/category filters. The endpoint was upgraded in place; no duplicate route was added.
- API returns only reports with paired, non-null in-range WGS84 coordinates, supports status/category/UTC date filters, stable sorting, page/page_size/total, default 50 and hard maximum 100.
- Map response is privacy-minimized: report ID, whitespace-normalized summary (180 chars max), category, workflow status, submitted_at and WGS84 latitude/longitude. No owner ID, address, full raw content or attachment metadata.
- Leaflet and the Citizen map provider configuration are shared through \`frontend/src/shared/maps\`; Citizen import paths remain compatible. No duplicate map library, API key, database migration or schema change.
- Admin route \`/admin/map\` is available to RECEIVER/ADMIN. Filters query the Backend; page navigation fetches bounded pages. Pan/zoom does not issue API calls. Marker popup uses DOM textContent and provides the report-detail link.
- Marker clustering and viewport loading were not added: the baseline has no PostGIS/spatial index and the UI requests at most 50 points per page (API hard cap 100). Revisit against an approved workload and measured marker density. NFR-PERF-01/02 remain BLOCKED pending approved latency/load targets; no performance benchmark is claimed.
- Production map provider, quota and tile terms remain open under DEC/TBD-017. Current map configuration is the existing local Leaflet/OSM setup; provider attribution is retained, and public Vite configuration must not contain secrets.
- Added backend PostgreSQL tests for valid points, missing coordinates, privacy-minimized fields, UTC filters, pagination cap, invalid filters and role/anonymous authorization; frontend tests cover map API query encoding, filter/pagination UI, marker coordinate ordering, safe popup selection and tile errors.
- Docker CI: [run #393](https://github.com/khanh0102102/st-nlp/actions/runs/46421441534), SUCCESS on PR head `ad3b8c86eac43f277461ab6fe1c2ddc05b23f1a0`.
- CI results: frontend 21 test files / 145 tests passed; backend PostgreSQL/API 182 passed, 1 skipped, 10 warnings; neural tests 8 passed. Docker Compose validation/build, ML trainer CLI smoke, stack startup, frontend/API health, liveness/readiness and ephemeral volume cleanup all passed.
- PR #20: https://github.com/khanh0102102/st-nlp/pull/20. PR is open and not merged; no production deployment performed.
- Remaining manual verification: browser/device interaction with the actual tile provider and tile quota/terms. Production provider remains TBD-017; no performance workload/latency benchmark was run, so NFR-PERF-01/02 remain BLOCKED. No production deployment or real-time update mechanism is claimed.


## PROMPT 17 — Dataset API, validation và authorization (IMPLEMENTED + TESTED; PR #22 MERGED)

- Final branch: feature/prompt-17-dataset-validation-hardening; PR #22 was merged into main with merge commit 243d860eca50b6598c582ca21389241190b51c42. PR #21 remains open and unmerged.
- Validation/CRUD/fingerprint/concurrency/freeze baseline tiếp tục lấy từ PR #22. Permission dataset.manage được tích hợp bằng policy tập trung: account ACTIVE + role RECEIVER/ADMIN + UUID trong DATASET_MANAGER_USER_IDS_CSV. Allow-list rỗng mặc định deny-all.
- Tất cả 10 Dataset routes dùng require_permissions(DATASET_MANAGE). Quyền này không mở rộng sang training/model operations.
- Verified PR #22 head: `2f9f2b32c87f20b3192090954493f8ef5572f61c`. GitHub Actions pull_request run [#471 — SUCCESS](https://github.com/khanh0102102/st-nlp/actions/runs/46453421252): Frontend 21 files/145 tests; Backend/PostgreSQL 210 passed, 1 skipped; Neural 8 passed; ML trainer CLI, Docker startup, health/liveness/readiness and cleanup PASS.
- Known limitation: API-level parent-row locking chỉ tuần tự hóa writer dùng Dataset API. Direct SQL/ETL phải tuân thủ Dataset → DatasetSample lock protocol; DB-level unique fingerprint index và parent-locking trigger chưa được phê duyệt/triển khai.
- Database schema/migration không đổi; 12 bảng nghiệp vụ và 11 category code được giữ nguyên.
- Prompt 17 API implementation/test acceptance: MET on the stated PR head; PR #22 is MERGED. This is not production deployment or real-Dataset acceptance.


Prompt 17 account-state mapping: database accepts ACTIVE/SUSPENDED/DISABLED, not INACTIVE. A non-ACTIVE persisted account is 403; ACTIVE with stale/revoked session_version is 401. Direct SQL/ETL writers are not universally database-serialized and remain subject to the documented parent lock protocol; the database-level migration proposal is approval-gated.


## PROMPT 18 — Dataset CSV Import & Provenance (IMPLEMENTED + TESTED; PR #23 OPEN)

- Working branch: `feature/prompt-18-dataset-csv-import`; PR #23 OPEN against `main`, based on Prompt 17 merge commit `243d860eca50b6598c582ca21389241190b51c42`. Final code/test head verified: `53716f9989be31fa8bbc1f54d52e528555021df1`.
- Đã triển khai trên branch: bounded UTF-8 CSV parser; preview/confirm API với dataset.manage; reuse Prompt17 label/source/fingerprint helper; signed preview token; Dataset row lock; all-or-nothing transaction; idempotent receipt replay; JSONB provenance receipt; Admin Portal workflow và tests.
- Config defaults: 5 MiB, 10.000 rows, 20 preview rows, 20.000 text chars, 30-minute preview TTL. Multipart requests require Content-Length and are rejected with 411 before parsing if the header is missing; request body is capped at file max + 64 KiB.
- Không có migration, business table mới, field/model change hoặc category change. datasets.provenance_summary lưu tối đa 100 successful receipt. Không có import_id trong dataset_samples, không có bền vững rejected-import history hoặc retained original CSV.
- TBD-010 source/license/consent/PII/privacy approval chưa được giải quyết; không import/training real data dựa trên kỹ thuật CSV thành công. TBD-012 production durable audit sink chưa được giải quyết. Không tuyên bố malware scanning.
- Docker CI pull_request run [#571 — SUCCESS](https://github.com/khanh0102102/st-nlp/actions/runs/47082513958) and push run [#570 — SUCCESS](https://github.com/khanh0102102/st-nlp/actions/runs/47082503267) on exact code/test head `53716f99...`. Frontend 22 test files / 147 tests passed; Backend/PostgreSQL 232 passed, 1 skipped, 10 warnings; Neural CPU 8 passed. Compose validation/build, migrations/seed exact 11 categories, ML trainer CLI smoke, app startup, frontend/API health/liveness/readiness and CI cleanup all PASS. Owner review/merge remains pending; PR #23 remains OPEN.
- Prompt 19 không nằm trong phạm vi.

### Prompt 17 — final merge state correction

Prompt 17 PR #22 was merged into main with merge commit 243d860eca50b6598c582ca21389241190b51c42. The final pre-merge PR head was fa961db31c09c7286174e0e2a73f3874cc7270da; PR #21 remains open and unmerged.
