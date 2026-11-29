interface LoadingStateProps {
  label?: string;
}

export function LoadingState({
  label = "Đang tải dữ liệu..."
}: LoadingStateProps) {
  return (
    <div className="state-panel" role="status" aria-live="polite">
      <span className="loading-spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}
