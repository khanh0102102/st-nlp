import { Notification } from "../../../shared/components/Notification";

interface AdminSectionPageProps {
  title: string;
  eyebrow: string;
  description: string;
  apiDescription: string;
}

export function AdminSectionPage({
  title,
  eyebrow,
  description,
  apiDescription
}: AdminSectionPageProps) {
  return (
    <section className="admin-page">
      <header className="admin-page-heading">
        <div>
          <p className="eyebrow">{eyebrow}</p>
          <h1>{title}</h1>
          <p>{description}</p>
        </div>
      </header>
      <Notification
        tone="info"
        title="Nền tảng điều hướng đã sẵn sàng"
        message={apiDescription + " Giao diện nghiệp vụ chi tiết sẽ được triển khai ở các bước tiếp theo; trang này không hiển thị dữ liệu mẫu."}
      />
    </section>
  );
}
