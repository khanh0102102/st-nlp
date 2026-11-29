import { Link } from "react-router";
import { ROUTE_PATHS } from "../../../app/routePaths";

export function NotFoundPage() {
  return (
    <main className="public-page">
      <section className="portal-placeholder">
        <p className="eyebrow">404 · NOT FOUND</p>
        <h1>Không tìm thấy trang</h1>
        <p>Địa chỉ bạn truy cập không tồn tại hoặc đã thay đổi.</p>
        <Link className="text-link" to={ROUTE_PATHS.home}>Quay về trang chủ</Link>
      </section>
    </main>
  );
}
