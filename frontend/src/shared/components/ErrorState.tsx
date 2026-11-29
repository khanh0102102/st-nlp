interface ErrorStateProps {
  title?: string;
  message: string;
  detail?: string;
  onRetry?: () => void;
}

export function ErrorState({
  title = "Đã xảy ra lỗi",
  message,
  detail,
  onRetry
}: ErrorStateProps) {
  return (
    <section className="state-panel state-panel-error" role="alert">
      <div>
        <h2>{title}</h2>
        <p>{message}</p>
        {detail ? <p className="state-detail">{detail}</p> : null}
      </div>
      {onRetry ? (
        <button className="button button-secondary" type="button" onClick={onRetry}>
          Thử lại
        </button>
      ) : null}
    </section>
  );
}
