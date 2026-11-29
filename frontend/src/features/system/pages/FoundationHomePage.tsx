import { useEffect, useState } from "react";
import { Link } from "react-router";
import { ROUTE_PATHS } from "../../../app/routePaths";
import { API_PATHS } from "../../../shared/api/apiPaths";
import { apiClient } from "../../../shared/api/apiClient";
import { ApiError } from "../../../shared/api/apiError";
import { ErrorState } from "../../../shared/components/ErrorState";
import { LoadingState } from "../../../shared/components/LoadingState";
import { SuccessState } from "../../../shared/components/SuccessState";
import type { HealthResponse } from "../../../shared/api/apiTypes";

type HealthState =
  | { status: "loading" }
  | { status: "ready"; response: HealthResponse }
  | { status: "unavailable"; message: string };

export function FoundationHomePage() {
  const [health, setHealth] = useState<HealthState>({ status: "loading" });
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    void apiClient
      .get<HealthResponse>(API_PATHS.healthReady, { signal: controller.signal })
      .then((response) => {
        setHealth({ status: "ready", response });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          const message =
            error instanceof ApiError
              ? error.message
              : "Không thể kết nối Backend.";
          setHealth({ status: "unavailable", message });
        }
      });

    return () => controller.abort();
  }, [retryCount]);

  function retryHealthCheck(): void {
    setHealth({ status: "loading" });
    setRetryCount((current) => current + 1);
  }

  return (
    <div className="foundation-page">
      <a className="skip-link" href="#main-content">Bỏ qua nội dung</a>
      <header className="app-header public-header">
        <Link className="brand" to="/" aria-label="ST-NLP trang chủ">
          <span className="brand-mark" aria-hidden="true">ST</span>
          <span className="brand-name">ST-NLP</span>
        </Link>
        <nav aria-label="Điều hướng chính">
          <Link className="header-link" to={ROUTE_PATHS.login}>Đăng nhập</Link>
        </nav>
      </header>

      <main id="main-content" className="content-width foundation-content">
        <section className="foundation-hero">
          <p className="eyebrow">SMART TRAFFIC & URBAN INCIDENT CLASSIFIER</p>
          <h1>Nền tảng tiếp nhận và phân loại phản ánh đô thị</h1>
          <p className="hero-description">
            ST-NLP hỗ trợ tiếp nhận phản ánh về giao thông và hạ tầng đô thị,
            đồng thời cung cấp nền tảng để tích hợp các dịch vụ xử lý ngôn ngữ tự nhiên.
          </p>
          <div className="health-container">
            {health.status === "loading" ? (
              <LoadingState label="Đang kiểm tra kết nối Backend..." />
            ) : null}
            {health.status === "ready" ? (
              <SuccessState title="Backend đã phản hồi">
                <p className="supporting-copy">
                  Kết nối API đã sẵn sàng. Các chức năng nghiệp vụ sẽ được bổ sung
                  theo từng giai đoạn triển khai.
                </p>
              </SuccessState>
            ) : null}
            {health.status === "unavailable" ? (
              <ErrorState
                title="Backend hiện chưa khả dụng"
                message={health.message}
                onRetry={retryHealthCheck}
              />
            ) : null}
          </div>
        </section>

        <section className="foundation-cards" aria-label="Các cổng hệ thống">
          <article className="foundation-card">
            <p className="module-index">01 / CITIZEN</p>
            <h2>Cổng người dân</h2>
            <p>Nền tảng xác thực và giao diện dùng chung đã được khởi tạo.</p>
            <Link className="text-link" to={ROUTE_PATHS.citizen}>
              Mở không gian người dân
            </Link>
          </article>
          <article className="foundation-card">
            <p className="module-index">02 / ADMIN</p>
            <h2>Cổng quản trị</h2>
            <p>Route và kiểm tra quyền được chuẩn bị; chức năng quản trị nằm ngoài prompt này.</p>
            <Link className="text-link" to={ROUTE_PATHS.admin}>
              Mở không gian quản trị
            </Link>
          </article>
        </section>
        <footer className="app-footer">
          ST-NLP · Frontend foundation · Các màn hình nghiệp vụ chưa được triển khai
        </footer>
      </main>
    </div>
  );
}
