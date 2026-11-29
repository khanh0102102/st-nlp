import type { ReactNode } from "react";

interface FilterControlsProps {
  children: ReactNode;
  label?: string;
}

export function FilterControls({
  children,
  label = "Bộ lọc dữ liệu"
}: FilterControlsProps) {
  return (
    <div className="admin-filter-controls" role="group" aria-label={label}>
      {children}
    </div>
  );
}
