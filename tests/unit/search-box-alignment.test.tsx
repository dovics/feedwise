// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));

import { SearchBox } from "@/components/SearchBox";

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/**
 * The search row's misalignment had one root cause: the input had no explicit
 * height (it relied on a `min-height` that only existed below `sm`, and on
 * `leading-5` locking its line box), while the scope `<select>` sized itself
 * from its content. Both now take the same `.control` step, which is also what
 * centres the placeholder — the box height, not the UA's line box.
 */
describe("search row alignment", () => {
  it("gives the input and the scope selector the same height token", () => {
    render(<SearchBox onSearch={() => {}} />);

    const input = screen.getByLabelText("搜索文章");
    const scope = screen.getByLabelText("搜索范围");

    expect(input.className).toContain("control");
    expect(scope.className).toContain("control");
    // The old class only set a `min-height` below `sm`; on desktop the box
    // collapsed to its line height. Neither may come back.
    expect(input.className).not.toContain("tap-target");
    expect(input.className).not.toContain("leading-5");
    expect(scope.className).not.toContain("tap-target");
    // No vertical padding: with a fixed height it would fight the centring.
    expect(input.className).not.toMatch(/\bpy-\d/);
  });

  it("keeps the spinner inside the input, not over the scope selector", () => {
    vi.useFakeTimers();
    render(<SearchBox onSearch={() => {}} />);

    const input = screen.getByLabelText("搜索文章");
    fireEvent.change(input, { target: { value: "rust" } });

    const spinner = document.querySelector("[data-search-spinner]");
    expect(spinner).not.toBeNull();
    // Same positioning context as the input's icon and clear button.
    expect(spinner?.parentElement?.contains(input)).toBe(true);
  });

  it("steps the spinner left of the clear button when the box has text", async () => {
    vi.useFakeTimers();
    const onSearch = vi.fn();
    render(<SearchBox onSearch={onSearch} />);

    const input = screen.getByLabelText("搜索文章");
    fireEvent.change(input, { target: { value: "rust" } });
    const spinner = document.querySelector("[data-search-spinner]");
    expect(spinner?.className).toContain("right-10");

    vi.useRealTimers();
    fireEvent.click(screen.getByLabelText("清除搜索"));
    await waitFor(() => expect(screen.queryByLabelText("清除搜索")).toBeNull());
  });
});
