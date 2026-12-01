import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import postcss from "postcss";
import type { PluginCreator } from "postcss";

const require_ = createRequire(import.meta.url);
const tailwindcss = require_("@tailwindcss/postcss") as PluginCreator<{
  base?: string;
  optimize?: boolean;
}>;

const root = path.resolve(__dirname, "../..");
const CSS_FILE = path.join(root, "src/app/globals.css");

async function compileGlobals(extra = "") {
  const base = fs.readFileSync(CSS_FILE, "utf8");
  const result = await postcss([tailwindcss({ base: root, optimize: false })]).process(
    base + extra,
    { from: CSS_FILE },
  );
  return result.css;
}

describe("theme token registration", () => {
  it("generates every legacy class name the codebase uses", async () => {
    const inline = [
      "text-theme-primary", "text-theme-secondary", "text-theme-muted",
      "text-theme-text", "text-theme-text-secondary", "bg-theme-background",
      "bg-theme-surface", "bg-theme-surface-transparent", "bg-theme-input",
      "bg-theme-hover", "bg-theme-subtle", "border-theme", "border-theme-subtle",
      "border-theme-button-primary", "bg-theme-button-primary",
      "bg-theme-button-primary-hover", "divide-theme-subtle",
      "placeholder-theme-secondary", "placeholder-theme-text-secondary",
      "text-accent", "bg-accent", "border-accent", "text-on-accent",
      "text-danger", "bg-danger-bg", "border-danger", "bg-danger-fill", "text-on-danger",
      "text-success", "text-warning", "text-info",
    ].join(" ");
    const css = await compileGlobals(`\n@source inline("${inline}");\n`);
    const missing = inline.split(" ").filter((c) => !css.includes(`.${c}`));
    expect(missing).toEqual([]);
  });

  it("generates variant and opacity forms that were dead before", async () => {
    const inline = "bg-theme-surface/50 hover:bg-accent/10 focus-visible:ring-accent bg-accent/20 hover:bg-theme-hover";
    const css = await compileGlobals(`\n@source inline("${inline}");\n`);
    for (const selector of [
      ".bg-theme-surface\\/50",
      ".hover\\:bg-accent\\/10",
      ".focus-visible\\:ring-accent",
      ".bg-accent\\/20",
      ".hover\\:bg-theme-hover",
    ]) {
      expect(css, selector).toContain(selector);
    }
  });
});

describe("terminal visual language", () => {
  it("squares the radius scale and removes theme shadows", async () => {
    const css = await compileGlobals();
    for (const token of ["sm", "md", "lg", "xl"]) {
      expect(css, token).toMatch(new RegExp(`--radius-${token}:\\s*2px`));
    }
    expect(css).toMatch(/\.shadow-theme\s*\{[^}]*box-shadow:\s*none/);
  });

  it("uses a system monospace stack for UI text", async () => {
    const css = await compileGlobals();
    expect(css).toMatch(/--font-ui:\s*[^;]*ui-monospace/);
    expect(css).toMatch(/body\s*\{[^}]*font-family:\s*var\(--font-ui\)/);
  });
});
