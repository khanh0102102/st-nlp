interface PortalFoundationPageProps {
  portal: "citizen" | "admin";
}

const PORTAL_COPY = {
  citizen: {
    eyebrow: "CITIZEN PORTAL",
    title: "Nền tảng cổng người dân đã sẵn sàng",
    message:
      "Các màn hình hồ sơ, gửi phản ánh và theo dõi phản ánh sẽ được triển khai trong những prompt tiếp theo."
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
    </section>
  );
}
