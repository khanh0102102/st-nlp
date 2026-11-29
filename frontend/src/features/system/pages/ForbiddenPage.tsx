import { Link } from "react-router";
import { ROUTE_PATHS } from "../../../app/routePaths";

export function ForbiddenPage() {
  return (
    <main className="public-page">
      <section className="portal-placeholder">
        <p className="eyebrow">403 · ACCESS DENIED</p>
        <h1>Bạn không có quyền truy cập</h1>
        <p>Vai trò hiện tại không được phép mở khu vực này.</p>
        <Link className="text-link" to={ROUTE_PATHS.home}>Quay về trang chủ</Link>
      </section>
    </main>
  );
}
