import { render, screen } from "@testing-library/react";
import { useState } from "react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ConfirmationDialog } from "./ConfirmationDialog";
import { DataTable } from "./DataTable";
import { FilterControls } from "./FilterControls";
import { Notification } from "./Notification";
import { Pagination } from "./Pagination";
import { SearchInput } from "./SearchInput";

function ControlledSearchProbe({ onChange }: { onChange: (value: string) => void }) {
  const [value, setValue] = useState("");

  return (
    <FilterControls label="Report filters">
      <SearchInput
        label="Tìm phản ánh"
        value={value}
        onChange={(nextValue) => {
          setValue(nextValue);
          onChange(nextValue);
        }}
      />
    </FilterControls>
  );
}

describe("Admin shared foundation components", () => {
  it("renders typed table data and an explicit empty state", () => {
    const columns = [
      { key: "name", header: "Tên", render: (row: { name: string }) => row.name }
    ];
    const { rerender } = render(
      <DataTable
        caption="Staff"
        columns={columns}
        rows={[{ name: "Receiver" }]}
        rowKey={(row) => row.name}
      />
    );
    expect(screen.getByRole("table", { name: "Staff" })).toBeTruthy();
    expect(screen.getByText("Receiver")).toBeTruthy();

    rerender(
      <DataTable caption="Staff" columns={columns} rows={[]} rowKey={(row) => row.name} />
    );
    expect(screen.getByRole("status").textContent).toContain("Không có dữ liệu");
  });

  it("changes page and page size through controlled pagination callbacks", async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn();
    const onPageSizeChange = vi.fn();
    render(
      <Pagination
        currentPage={2}
        pageSize={10}
        total={45}
        onPageChange={onPageChange}
        onPageSizeChange={onPageSizeChange}
      />
    );

    await user.click(screen.getByRole("button", { name: "Trang sau" }));
    await user.selectOptions(screen.getByRole("combobox", { name: "Số dòng mỗi trang" }), "20");
    expect(onPageChange).toHaveBeenCalledWith(3);
    expect(onPageSizeChange).toHaveBeenCalledWith(20);
  });

  it("provides labelled filter and search controls", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ControlledSearchProbe onChange={onChange} />);

    await user.type(screen.getByRole("searchbox", { name: "Tìm phản ánh" }), "RPT");
    expect(onChange).toHaveBeenLastCalledWith("RPT");
    expect(screen.getByRole("group", { name: "Report filters" })).toBeTruthy();
  });

  it("requires explicit confirmation and supports Escape cancellation", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmationDialog
        open
        title="Activate model?"
        message="This changes the active model."
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    expect(screen.getByRole("alertdialog")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Xác nhận" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalled();
  });

  it("announces notifications with semantic status and alert roles", () => {
    const { rerender } = render(
      <Notification tone="success" title="Saved" message="Changes persisted." />
    );
    expect(screen.getByRole("status").textContent).toContain("Saved");

    rerender(<Notification tone="error" title="Rejected" message="Access denied." />);
    expect(screen.getByRole("alert").textContent).toContain("Access denied.");
  });
});
