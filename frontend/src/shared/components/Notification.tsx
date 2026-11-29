interface NotificationProps {
  tone: "success" | "error" | "info";
  title: string;
  message: string;
  onDismiss?: () => void;
}

export function Notification({
  tone,
  title,
  message,
  onDismiss
}: NotificationProps) {
  const role = tone === "error" ? "alert" : "status";

  return (
    <section className={"admin-notification admin-notification-" + tone} role={role}>
      <div>
        <h2>{title}</h2>
        <p>{message}</p>
      </div>
      {onDismiss ? (
        <button
          className="admin-notification-dismiss"
          type="button"
          aria-label="Đóng thông báo"
          onClick={onDismiss}
        >
          ×
        </button>
      ) : null}
    </section>
  );
}
