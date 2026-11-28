// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SortToggle } from "@/components/SortToggle";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));

afterEach(cleanup);

describe("SortToggle", () => {
  it("emits the selected sort", () => {
    const onChange = vi.fn();
    render(<SortToggle value="priority" onChange={onChange} />);

    fireEvent.click(screen.getByText("sort.time"));

    expect(onChange).toHaveBeenCalledWith("time");
  });

  it("pressed state follows the value", () => {
    const { rerender } = render(
      <SortToggle value="priority" onChange={() => {}} />,
    );

    expect(screen.getByText("sort.priority")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByText("sort.time")).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    rerender(<SortToggle value="time" onChange={() => {}} />);

    expect(screen.getByText("sort.priority")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByText("sort.time")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });
});
