import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const css = fs.readFileSync(path.resolve(__dirname, "../../src/app/globals.css"), "utf8");

/**
 * The issue's acceptance criterion is "every tap target ≥ 44px" at 375px.
 * Chasing individual buttons does not hold: any new compact icon button
 * silently regresses it. These rules encode the minimum for the whole control
 * set below `sm`, where a mouse pointer's precision is not available.
 */
describe("mobile tap-target stylesheet", () => {
  it("scopes the 44px minimum to narrow viewports only", () => {
    const narrow = css.slice(css.indexOf(".tap-target"));
    expect(narrow).toMatch(/@media\s*\(\s*width\s*<\s*40rem\s*\)|@media\s*\(\s*max-width:\s*39\.99/);
  });

  it("keeps compact density on desktop", () => {
    // `.tap-target` must reset its minimum at `sm`, or every dense desktop row
    // (feed list, item list) grows to touch size on a mouse screen.
    expect(css).toMatch(/@media\s*\(\s*width\s*>=\s*40rem\s*\)[\s\S]*?\.tap-target[\s\S]*?min-width:\s*0/);
  });

  it("gives buttons, selects and text inputs a 44px minimum height on phones", () => {
    const block = css.slice(css.indexOf("@media (width < 40rem)"));
    expect(block).toMatch(/button[^{]*\{[^}]*min-height:\s*44px/);
    expect(block).toMatch(/select[^{]*\{[^}]*min-height:\s*44px/);
    expect(block).toMatch(/input:not\(\[type="checkbox"\]\):not\(\[type="radio"\]\)[^{]*\{[^}]*min-height:\s*44px/);
  });

  it("gives checkboxes and radios a usable box on phones", () => {
    const block = css.slice(css.indexOf("@media (width < 40rem)"));
    expect(block).toMatch(/input\[type="checkbox"\][^{]*\{[^}]*width:/);
    expect(block).toMatch(/input\[type="checkbox"\][^{]*\{[^}]*height:/);
    // The 44px target belongs to the label around the box, not the glyph.
    expect(block).toMatch(/label:has\(> input\[type="checkbox"\]\)[^{]*\{[^}]*min-height:\s*44px/);
  });
});
