import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const css = fs.readFileSync(path.resolve(__dirname, "../../src/app/globals.css"), "utf8");

/**
 * The control-height scale (`docs/design-language.md`). The issue asked for one
 * shared token set instead of every component inventing its own padding, so
 * these tests guard the invariants an individual component cannot: the steps
 * exist, they are declared with an explicit `height` (which is what centres a
 * placeholder, unlike padding), and none of them shrinks a phone control below
 * the 44px touch minimum.
 */
/**
 * Walks the stylesheet tracking brace depth and returns each `.hover-reveal`
 * rule's body together with the at-rule stack it sits under. A plain regex on
 * the whole file cannot tell whether the rule is nested, and nesting is the
 * entire point of this check.
 */
function hoverRevealDeclarations(source: string): Array<{ body: string; media: string[] }> {
  const rules: Array<{ body: string; media: string[] }> = [];
  const stack: string[] = [];
  let buffer = "";
  for (const char of source) {
    if (char === "{") {
      stack.push(buffer.trim());
      buffer = "";
    } else if (char === "}") {
      const selector = stack.at(-1) ?? "";
      if (selector.includes(".hover-reveal")) {
        // The prelude before an at-block still carries the comment that
        // precedes it, so match on containment rather than a prefix.
        rules.push({ body: buffer, media: stack.filter((entry) => entry.includes("@media")) });
      }
      stack.pop();
      buffer = "";
    } else {
      buffer += char;
    }
  }
  return rules;
}

describe("control-height scale", () => {
  it("declares the three height steps", () => {
    expect(css).toMatch(/--control-h-sm:\s*32px/);
    expect(css).toMatch(/--control-h:\s*36px/);
    expect(css).toMatch(/--control-h-lg:\s*44px/);
  });

  it("maps each step to a utility using the token, not a literal", () => {
    expect(css).toMatch(/\.control-sm\s*\{[^}]*height:\s*var\(--control-h-sm\)/);
    expect(css).toMatch(/\.control\s*\{[^}]*height:\s*var\(--control-h\)/);
    expect(css).toMatch(/\.control-lg\s*\{[^}]*height:\s*var\(--control-h-lg\)/);
  });

  it("uses an explicit height so text is centred by the box, not the UA", () => {
    // `padding: …` would let the UA line box decide; the issue's placeholder
    // misalignment was exactly that.
    const control = css.slice(css.indexOf(".control-sm {"), css.indexOf(".control-group"));
    expect(control).not.toMatch(/padding-(top|bottom)|^\s*padding:\s*[^;]*\d+px 0/m);
  });

  it("collapses every step to the 44px touch minimum below sm", () => {
    const narrow = css.slice(css.indexOf("@media (width < 40rem)"));
    const block = narrow.slice(0, narrow.indexOf("}"));
    expect(block).toMatch(/\.control-sm[\s\S]*?\.control[\s\S]*?\.control-lg[\s\S]*?height:\s*var\(--control-h-lg\)/);
    expect(block).toMatch(/min-height:\s*var\(--control-h-lg\)/);
  });

  it("reveals hover-only actions only where hover exists", () => {
    // A tablet at `sm`+ cannot hover and has no mobile menu; hiding the action
    // outright there would make it unreachable.
    const declarations = hoverRevealDeclarations(css);
    const hiding = declarations.filter((entry) => /opacity:\s*0/.test(entry.body));
    expect(hiding.length).toBeGreaterThan(0);
    for (const entry of hiding) {
      expect(
        entry.media.join(" "),
        "`.hover-reveal { opacity: 0 }` must sit inside @media (hover: hover)",
      ).toContain("(hover: hover)");
    }
  });

  it("sizes the row icons from the same scale", () => {
    expect(css).toMatch(/\.row-action\s*\{[^}]*height:\s*var\(--control-h-sm\)/);
    expect(css).toMatch(/@media\s*\(width\s*<\s*40rem\)\s*\{[\s\S]*?\.row-action[\s\S]*?var\(--control-h-lg\)/);
  });
});
