# ST-NLP

ST-NLP (Smart Traffic & Urban Incident Classifier) là ứng dụng web tiếp nhận phản ánh về giao thông và hạ tầng đô thị. Hệ thống dùng NLP/ML để đề xuất một trong 11 danh mục; cán bộ tiếp nhận xem xét và xác nhận hoặc điều chỉnh kết quả.

## Tính năng

- Cổng người dân: đăng nhập, gửi phản ánh bằng văn bản, đính kèm ảnh, chọn vị trí và xem trạng thái cùng kết quả AI.
- Cổng cán bộ: tra cứu, xem bản đồ, kiểm duyệt phản ánh và cập nhật trạng thái theo quyền được cấp.
- Quản lý dữ liệu AI: nhập CSV, quản lý Dataset/Samples, tạo Training Run, xem metrics và quản lý phiên bản model.
- Inference service riêng: nạp model `ACTIVE` đã đăng ký và trả nhãn đề xuất cùng confidence. Kết quả AI cần cán bộ xem xét.
- PostgreSQL lưu dữ liệu; named volumes lưu database, ảnh tải lên, model artifacts và audit events.

## Yêu cầu

Cần Git, Docker Desktop (Windows/macOS) hoặc Docker Engine cùng Docker Compose plugin (Linux), và trình duyệt. Không cần cài Python, Node.js, PostgreSQL hay thư viện NLP/ML trên máy host.

## Chạy local

Clone repository và vào thư mục dự án:

```bash
git clone https://github.com/khanh0102102/st-nlp.git
cd st-nlp
```

Các giá trị mặc định trong Compose dùng cho local. Nếu cần cấu hình riêng, sao chép `.env.example` thành `.env` rồi chỉnh các biến cần thiết. Không commit `.env`.

Build và khởi động toàn bộ dịch vụ mặc định:

```bash
docker compose up --build -d
docker compose ps
```

Mở ứng dụng tại <http://localhost:8080>. API tự chạy migration và seed danh mục khi khởi động. Stack mặc định gồm PostgreSQL, API, frontend/Nginx và `ml-inference`. Kiểm tra trạng thái bằng `docker compose ps`; các dịch vụ chính cần ở trạng thái healthy.

### Đăng nhập

- Người dân đăng nhập bằng Google. Cần cấu hình `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` và redirect URI trong `.env`; redirect URI local mặc định là `http://localhost:8080/api/v1/auth/google/callback`.
- Tài khoản cán bộ được tạo riêng bằng CLI. Lệnh sau hỏi mật khẩu an toàn trong terminal:

```bash
docker compose exec api python -m app.cli create-staff \
  --email "canbo@example.com" \
  --display-name "Cán bộ thử nghiệm" \
  --role ADMIN
```

`--role` nhận `ADMIN` hoặc `RECEIVER`. Quyền quản lý Dataset, Training và Model Registry còn cần UUID tài khoản nằm trong các allowlist tương ứng ở `.env`: `DATASET_MANAGER_USER_IDS_CSV`, `TRAINING_MANAGER_USER_IDS_CSV` và `MODEL_MANAGER_USER_IDS_CSV`. Ba quyền này độc lập; role không tự cấp các quyền đó. Sau khi đổi `.env`, tạo lại các service cần nhận cấu hình, ví dụ:

```bash
docker compose up -d --force-recreate api
docker compose --profile training up -d --force-recreate training-worker
```

## Huấn luyện và quản lý model

Training worker chỉ chạy khi bật profile `training`:

```bash
docker compose --profile training up --build -d training-worker
```

Trong cổng quản trị, vào `/admin/datasets` để nhập và chuẩn bị dữ liệu, rồi vào `/admin/training` để tạo Training Run. Dataset phải được đóng băng (`FROZEN`) và đáp ứng điều kiện chia tập/nhãn theo đặc tả. Xem hướng dẫn chi tiết ở [Deployment Guide](docs/08_DEPLOYMENT/DEPLOYMENT_GUIDE.md), [Dataset Specification](docs/09_AI_ML/DATASET_SPECIFICATION.md) và [API Specification](docs/04_API/API_SPECIFICATION.md).

Training artifact được lưu trong named volume `model_artifacts_data`, không nằm trong Git. Sau khi huấn luyện, cần đánh giá và thực hiện đúng quy trình quản lý trạng thái model trước khi model `ACTIVE` được inference service sử dụng.

## Lệnh vận hành thường dùng

```bash
docker compose ps
docker compose logs -f api
docker compose logs -f ml-inference
docker compose logs -f training-worker
docker compose down
```

`docker compose down` giữ lại dữ liệu trong named volumes. **Không chạy `docker compose down -v` nếu muốn giữ database, ảnh, model artifacts và audit events**; lệnh đó xóa các volume này.

## Kiểm tra và test

Kiểm tra cú pháp Compose:

```bash
docker compose config --quiet
```

Các test được chạy trong container, ví dụ:

```bash
docker compose --profile test run --build --rm frontend-test
docker compose --profile test run --build --rm --no-deps ml-test
docker compose --profile test run --build --rm api-test
```

`api-test` chạy chuỗi migration có bước downgrade/re-upgrade; chỉ chạy trên database test dùng riêng, không chạy với database local chứa dữ liệu cần giữ. Hướng dẫn kiểm thử và các giới hạn của từng test nằm trong [Deployment Guide](docs/08_DEPLOYMENT/DEPLOYMENT_GUIDE.md).

## Dữ liệu và file local

`Data/` chứa dữ liệu CSV local và được `.gitignore` loại khỏi Git. Không commit dữ liệu người dùng, `.env`, ảnh upload, audit log hoặc model artifacts. Dùng `.env.example` làm mẫu cấu hình an toàn.

## Cấu trúc repository

- `frontend/`: React, TypeScript và Vite.
- `backend/`: FastAPI, SQLAlchemy, Alembic và API/NLP/ML.
- `database/`: tài liệu và tài nguyên database.
- `docker/`: cấu hình Docker/Nginx.
- `docs/`: yêu cầu, kiến trúc, API, dữ liệu, AI/ML, kiểm thử và triển khai.
- `docker-compose.yml`: các dịch vụ local và profile `test`, `training`, `development`.

Compose hiện còn khai báo profile `data-collection`, nhưng checkout này chưa có `tools/data_collection/Dockerfile`; profile đó chưa build/chạy được. Phần thu thập dữ liệu chưa được tính là chức năng hoàn tất.

## Tài liệu

- [Tổng quan dự án](docs/00_OVERVIEW/PROJECT_OVERVIEW.md)
- [Phạm vi dự án](docs/00_OVERVIEW/PROJECT_SCOPE.md)
- [Đặc tả 11 danh mục](docs/01_REQUIREMENTS/CLASSIFICATION_SPECIFICATION.md)
- [Kiến trúc hệ thống](docs/02_ARCHITECTURE/SYSTEM_ARCHITECTURE.md)
- [Thiết kế database](docs/03_DATABASE/DATABASE_DESIGN.md)
- [Đặc tả API](docs/04_API/API_SPECIFICATION.md)
- [Hướng dẫn triển khai local](docs/08_DEPLOYMENT/DEPLOYMENT_GUIDE.md)
- [Đặc tả Dataset](docs/09_AI_ML/DATASET_SPECIFICATION.md)
- [Mục lục tài liệu](docs/README.md)

## Trạng thái triển khai

Đây là dự án đang phát triển và kiểm thử local. Việc chạy được bằng Docker Compose không đồng nghĩa đã sẵn sàng production. Trước khi triển khai dùng chung cần hoàn tất cấu hình secret, OAuth, bảo mật, nguồn và quyền sử dụng dữ liệu, lưu trữ/backup, giám sát và quy trình phê duyệt model theo tài liệu dự án.
