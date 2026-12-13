// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import * as icons from "@/components/icons";

afterEach(cleanup);

/**
 * Every icon must behave like text: `currentColor` for both stroke and fill so
 * `text-accent` / `text-danger` / `aria-pressed` reach it, `aria-hidden` so the
 * button's label is the only thing read out, and the 24px viewBox so callers
 * only choose a size.
 */
const exports = Object.entries(icons).filter(
  (entry): entry is [string, (props: { className?: string; filled?: boolean }) => React.ReactElement] =>
    typeof entry[1] === "function" && /^[A-Z]/.test(entry[0]),
);

describe("inline icon set", () => {
  it("exposes the glyphs the UI needs", () => {
    expect(exports.length).toBeGreaterThanOrEqual(15);
  });

  it("renders every icon as a hidden, currentColor SVG", () => {
    for (const [name, Icon] of exports) {
      const { container, unmount } = render(<Icon />);
      const svg = container.querySelector("svg");
      expect(svg, `${name} renders an <svg>`).not.toBeNull();
      expect(svg?.getAttribute("aria-hidden"), `${name} is hidden from AT`).toBe("true");
      expect(svg?.getAttribute("viewBox"), `${name} uses the 24px grid`).toBe("0 0 24 24");
      expect(svg?.getAttribute("stroke"), `${name} strokes with currentColor`).toBe("currentColor");
      expect(svg?.getAttribute("fill"), `${name} defaults to an outline`).toBe("none");
      unmount();
    }
  });

  it("fills `Star` from currentColor when marked", () => {
    const { container } = render(<icons.Star filled />);
    expect(container.querySelector("svg")?.getAttribute("fill")).toBe("currentColor");
  });

  it("lets the caller size an icon through className", () => {
    const { container } = render(<icons.Refresh className="h-3.5 w-3.5" />);
    expect(container.querySelector("svg")?.getAttribute("class")).toBe("h-3.5 w-3.5");
  });
});
