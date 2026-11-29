interface PaginationProps {
  currentPage: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
  pageSizeOptions?: readonly number[];
}

export function Pagination({
  currentPage,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 20, 50]
}: PaginationProps) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), pageCount);
  const start = total === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const end = Math.min(safePage * pageSize, total);

  return (
    <nav className="admin-pagination" aria-label="Phân trang">
      <p className="admin-pagination-summary">
        Hiển thị {start}–{end} trên {total} mục
      </p>
      <div className="admin-pagination-controls">
        {onPageSizeChange ? (
          <label className="admin-page-size">
            <span>Số dòng</span>
            <select
              aria-label="Số dòng mỗi trang"
              value={pageSize}
              onChange={(event) => onPageSizeChange(Number(event.currentTarget.value))}
            >
              {pageSizeOptions.map((option) => (
                <option key={option} value={option}>{option}</option>
              ))}
            </select>
          </label>
        ) : null}
        <button
          className="button button-secondary"
          type="button"
          aria-label="Trang trước"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
        >
          Trước
        </button>
        <span className="admin-pagination-page" aria-live="polite">
          Trang {safePage} / {pageCount}
        </span>
        <button
          className="button button-secondary"
          type="button"
          aria-label="Trang sau"
          disabled={safePage >= pageCount}
          onClick={() => onPageChange(safePage + 1)}
        >
          Sau
        </button>
      </div>
    </nav>
  );
}
