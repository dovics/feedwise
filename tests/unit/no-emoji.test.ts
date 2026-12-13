import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * No emoji, no font symbols in the UI.
 *
 * Emoji are painted by the system font: the colour ignores `currentColor` (a
 * 👍 is orange no matter what the theme says), the glyph differs on iOS,
 * Android and Windows, and none of it can join the `--theme-*` palette. The
 * same goes for typographic stand-ins like ★ ✕ ✓ → ‹ › — they *look* like
 * icons but do not scale, align, or inherit colour the way an SVG does.
 *
 * Every visible glyph must come from `src/components/icons.tsx`. See
 * `docs/design-language.md` §8.
 *
 * The scan reads source text, so it first strips comments: the code base uses
 * `→` and `›` in prose comments to describe data flow, and those are not UI.
 */

const ROOT = path.resolve(__dirname, "../..");

/** Files the rule applies to: application source plus the i18n bundles. */
function sourceFiles(): string[] {
  const roots = [path.join(ROOT, "src"), path.join(ROOT, "messages")];
  const files: string[] = [];
  const skip = new Set(["node_modules", ".next", "generated"]);

  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!skip.has(entry.name)) walk(full);
      } else if (/\.(ts|tsx|json)$/.test(entry.name)) {
        files.push(full);
      }
    }
  };

  for (const root of roots) walk(root);
  return files;
}

/**
 * The forbidden ranges. Deliberately a list of what an *icon* would be, not
 * every non-ASCII character: `…` and `·` are punctuation and stay legal.
 */
const FORBIDDEN: Array<{ name: string; ranges: Array<[number, number]> }> = [
  { name: "emoji (pictographs, flags, emoticons)", ranges: [[0x1f000, 0x1faff]] },
  { name: "dingbats / misc symbols (★ ✕ ✓ ☀)", ranges: [[0x2600, 0x27bf]] },
  { name: "misc symbols and arrows (⬀–⯿)", ranges: [[0x2b00, 0x2bff]] },
  { name: "arrows (← → ↻ ↑ ↓)", ranges: [[0x2190, 0x21ff]] },
  { name: "geometric shapes (▸ ■ ◼)", ranges: [[0x25a0, 0x25ff]] },
  { name: "block elements (▌ ▄ █)", ranges: [[0x2580, 0x259f]] },
  { name: "single angle quotes (‹ ›)", ranges: [[0x2039, 0x203a]] },
  { name: "circled slash / circled equals (⊘ ⊜)", ranges: [[0x2298, 0x2299]] },
  { name: "variation selector (emoji presentation)", ranges: [[0xfe0f, 0xfe0f]] },
];

function isForbidden(codePoint: number): boolean {
  return FORBIDDEN.some(({ ranges }) => ranges.some(([lo, hi]) => codePoint >= lo && codePoint <= hi));
}

function forbiddenChars(line: string): string[] {
  return Array.from(line).filter((char) => isForbidden(char.codePointAt(0) ?? 0));
}

/**
 * Remove comments while leaving string literals intact. `//`, `/* *\/` and JSX
 * `{/* *\/}` all start with the same two characters, so one scanner handles
 * both TS and TSX; the only thing it must not do is treat `//` inside a string
 * or a URL as a comment.
 */
export function stripComments(source: string): string {
  let out = "";
  let index = 0;
  let quote: string | null = null;

  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];

    if (quote) {
      out += char;
      if (char === "\\") {
        out += next ?? "";
        index += 2;
        continue;
      }
      if (char === quote) quote = null;
      index += 1;
      continue;
    }

    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      out += char;
      index += 1;
      continue;
    }

    if (char === "/" && next === "/") {
      while (index < source.length && source[index] !== "\n") index += 1;
      continue;
    }

    if (char === "/" && next === "*") {
      index += 2;
      while (index < source.length && !(source[index] === "*" && source[index + 1] === "/")) {
        // Keep newlines so reported line numbers still match the file.
        if (source[index] === "\n") out += "\n";
        index += 1;
      }
      index += 2;
      continue;
    }

    out += char;
    index += 1;
  }

  return out;
}

/**
 * Findings carry the path relative to the repo root and a 1-based line number,
 * so a failure names exactly where the offending character sits.
 */
function scan(relativePath: string): Array<{ line: number; chars: string[] }> {
  const raw = fs.readFileSync(path.join(ROOT, relativePath), "utf8");
  const source = relativePath.endsWith(".json") ? raw : stripComments(raw);
  const findings: Array<{ line: number; chars: string[] }> = [];

  source.split("\n").forEach((line, index) => {
    const chars = forbiddenChars(line);
    if (chars.length > 0) findings.push({ line: index + 1, chars });
  });

  return findings;
}

describe("no emoji or font symbols in the UI", () => {
  it("keeps src/ and messages/ free of pictographs and typed icon symbols", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles()) {
      const relative = path.relative(ROOT, file).split(path.sep).join("/");
      for (const { line, chars } of scan(relative)) {
        offenders.push(`${relative}:${line} ${chars.join(" ")}`);
      }
    }

    expect(
      offenders,
      `Use a component from src/components/icons.tsx instead of an emoji or font symbol:\n${offenders.join("\n")}`,
    ).toEqual([]);
  });

  it("strips comments before scanning, so prose arrows stay legal", () => {
    const source = [
      "// data flows fetch → sanitize → store",
      "const label = 'next';",
      "/* a block with › inside */",
      "const outside = '→';",
    ].join("\n");

    const lines = stripComments(source).split("\n");
    expect(lines[0].trim()).toBe("");
    expect(lines[2].trim()).toBe("");
    expect(forbiddenChars(lines[3])).toContain("→");
    expect(forbiddenChars(lines[1])).toEqual([]);
  });

  it("flags an emoji planted in a string literal", () => {
    expect(forbiddenChars(`const t = "👍";`)).toContain("👍");
  });

  it("does not mistake a URL inside a string for a comment", () => {
    expect(stripComments("const u = 'https://example.com';")).toContain("https://example.com");
  });
});
