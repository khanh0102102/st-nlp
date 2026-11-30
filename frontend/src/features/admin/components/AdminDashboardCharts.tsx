export interface DashboardChartEntry {
  key: string;
  label: string;
  value: number;
}

export function DashboardBarChart({
  title,
  description,
  entries,
  emptyMessage
}: {
  title: string;
  description: string;
  entries: DashboardChartEntry[];
  emptyMessage: string;
}) {
  if (entries.length === 0) {
    return (
      <section className="admin-panel admin-dashboard-chart" aria-label={title}>
        <div className="admin-panel-heading">
          <div>
            <p className="eyebrow">STATISTICS</p>
            <h2>{title}</h2>
            <p className="admin-dashboard-chart-description">{description}</p>
          </div>
        </div>
        <p className="admin-dashboard-chart-empty">{emptyMessage}</p>
      </section>
    );
  }

  const maximum = Math.max(1, ...entries.map((entry) => entry.value));
  const hasReports = entries.some((entry) => entry.value > 0);

  return (
    <section className="admin-panel admin-dashboard-chart" aria-label={title}>
      <div className="admin-panel-heading">
        <div>
          <p className="eyebrow">STATISTICS</p>
          <h2>{title}</h2>
          <p className="admin-dashboard-chart-description">{description}</p>
        </div>
      </div>
      {!hasReports && (
        <p className="admin-dashboard-chart-empty">
          Chưa có phản ánh phù hợp với bộ lọc hiện tại.
        </p>
      )}
      <ol className="admin-dashboard-chart-list">
        {entries.map((entry) => {
          const width = entry.value > 0 ? (entry.value / maximum) * 100 : 0;
          return (
            <li
              className="admin-dashboard-chart-row"
              key={entry.key}
              title={`${entry.label}: ${entry.value.toLocaleString("vi-VN")} phản ánh`}
              aria-label={`${entry.label}: ${entry.value.toLocaleString("vi-VN")} phản ánh`}
            >
              <span className="admin-dashboard-chart-label">{entry.label}</span>
              <span className="admin-dashboard-chart-track" aria-hidden="true">
                <span
                  className="admin-dashboard-chart-bar"
                  style={{ width: `${width}%` }}
                />
              </span>
              <strong className="admin-dashboard-chart-value">
                {entry.value.toLocaleString("vi-VN")}
              </strong>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
