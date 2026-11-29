import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { EmptyState } from "./EmptyState";
import { ErrorState } from "./ErrorState";
import { LoadingState } from "./LoadingState";
import { SuccessState } from "./SuccessState";

describe("shared state components", () => {
  it("exposes loading status to assistive technology", () => {
    render(<LoadingState label="Loading records" />);
    expect(screen.getByRole("status").textContent).toContain("Loading records");
  });

  it("exposes an error and retry action", () => {
    render(
      <ErrorState
        title="Request failed"
        message="Please try again."
        onRetry={() => undefined}
      />
    );
    expect(screen.getByRole("alert").textContent).toContain("Please try again.");
    expect(screen.getByRole("button", { name: "Thử lại" })).toBeTruthy();
  });

  it("renders the empty state with accessible status semantics", () => {
    render(<EmptyState title="No records" message="Nothing has been submitted." />);
    expect(screen.getByRole("status").textContent).toContain("No records");
  });

  it("renders a success state without relying on color alone", () => {
    render(<SuccessState title="Saved" message="Your changes were saved." />);
    expect(screen.getByRole("status").textContent).toContain("Saved");
  });
});
