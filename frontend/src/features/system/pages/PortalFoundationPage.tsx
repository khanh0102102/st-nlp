import { Link } from "react-router";
import { ROUTE_PATHS } from "../../../app/routePaths";

interface PortalFoundationPageProps {
  portal: "citizen" | "admin";
}

const PORTAL_COPY = {
  citizen: {
    eyebrow: "CITIZEN PORTAL",
    title: "Nền tảng cổng người dân đã sẵn sàng",
    message:
      "Bạn có thể gửi phản ánh mới kèm hình ảnh và thông tin địa điểm. Các chức năng theo dõi lịch sử và chi tiết sẽ được triển khai ở bước tiếp theo."
  },
  admin: {
    eyebrow: "ADMIN PORTAL",
    title: "Route quản trị đã được bảo vệ",
    message:
      "Các chức năng quản trị không thuộc phạm vi Frontend Foundation và chưa được triển khai."
  }
} as const;

export function PortalFoundationPage({ portal }: PortalFoundationPageProps) {
  const copy = PORTAL_COPY[portal];

  return (
    <section className="portal-placeholder" aria-labelledby="portal-foundation-title">
      <p className="eyebrow">{copy.eyebrow}</p>
      <h1 id="portal-foundation-title">{copy.title}</h1>
      <p>{copy.message}</p>
      {portal === "citizen" ? (
        <Link className="button button-primary" to={ROUTE_PATHS.citizenReportNew}>
          Gửi phản ánh mới
        </Link>
      ) : null}
    </section>
  );
}
