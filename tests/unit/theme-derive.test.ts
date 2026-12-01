import { describe, expect, it } from "vitest";
import { contrastRatio } from "@/lib/themes/contrast";
import { deriveThemeVars } from "@/lib/themes/derive";
import { DEFAULT_PALETTE_ID, PALETTES, getPalette } from "@/lib/themes/palettes";

const REQUIRED_VARS = [
  "--theme-background", "--theme-surface", "--theme-surface-transparent",
  "--theme-hover", "--theme-input", "--theme-border", "--theme-border-subtle",
  "--theme-text-primary", "--theme-text-secondary", "--theme-text-muted",
  "--theme-accent", "--theme-accent-hover", "--theme-on-accent",
  "--theme-selection", "--theme-color-scheme",
  "--theme-danger", "--theme-danger-bg", "--theme-danger-border", "--theme-danger-fill", "--theme-on-danger",
  "--theme-success", "--theme-success-bg", "--theme-success-border", "--theme-success-fill", "--theme-on-success",
  "--theme-warning", "--theme-warning-bg", "--theme-warning-border", "--theme-warning-fill", "--theme-on-warning",
  "--theme-info", "--theme-info-bg", "--theme-info-border", "--theme-info-fill", "--theme-on-info",
];

describe("palettes", () => {
  it("ships 11 palettes with unique ids and both kinds", () => {
    expect(PALETTES).toHaveLength(11);
    expect(new Set(PALETTES.map((p) => p.id)).size).toBe(11);
    expect(new Set(PALETTES.map((p) => p.kind))).toEqual(new Set(["dark", "light"]));
    expect(DEFAULT_PALETTE_ID).toBe("gruvbox-dark");
  });

  it("falls back to Gruvbox Dark for unknown and undefined ids", () => {
    expect(getPalette(undefined).id).toBe("gruvbox-dark");
    expect(getPalette("nope").id).toBe("gruvbox-dark");
    expect(getPalette("nord").id).toBe("nord");
  });
});

describe("deriveThemeVars", () => {
  it("emits every required var for every palette", () => {
    for (const palette of PALETTES) {
      const vars = deriveThemeVars(palette);
      expect(Object.keys(vars).sort(), palette.id).toEqual(expect.arrayContaining(REQUIRED_VARS));
      expect(vars["--theme-color-scheme"]).toBe(palette.kind);
    }
  });

  it("meets every contrast target for every palette", () => {
    for (const palette of PALETTES) {
      const v = deriveThemeVars(palette);
      const bg = v["--theme-background"];
      const surface = v["--theme-surface"];
      const id = palette.id;
      expect(contrastRatio(v["--theme-text-primary"], bg), `${id} fg/bg`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(v["--theme-text-primary"], surface), `${id} fg/surface`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(v["--theme-text-secondary"], bg), `${id} secondary/bg`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(v["--theme-text-secondary"], surface), `${id} secondary/surface`).toBeGreaterThanOrEqual(3.5);
      expect(contrastRatio(v["--theme-text-muted"], bg), `${id} muted/bg`).toBeGreaterThanOrEqual(3.5);
      expect(contrastRatio(v["--theme-text-muted"], surface), `${id} muted/surface`).toBeGreaterThanOrEqual(3.5);
      expect(contrastRatio(v["--theme-accent"], bg), `${id} accent/bg`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(v["--theme-accent"], surface), `${id} accent/surface`).toBeGreaterThanOrEqual(3.5);
      expect(contrastRatio(v["--theme-on-accent"], v["--theme-accent"]), `${id} on-accent`).toBeGreaterThanOrEqual(4.5);
      for (const role of ["danger", "success", "warning", "info"] as const) {
        expect(
          contrastRatio(v[`--theme-${role}`], v[`--theme-${role}-bg`]),
          `${id} ${role}`,
        ).toBeGreaterThanOrEqual(4.5);
        // `--theme-<role>-fill` is the solid badge/button background; its label
        // is `--theme-on-<role>`. The raw ANSI hue is not always a valid fill.
        expect(
          contrastRatio(v[`--theme-on-${role}`], v[`--theme-${role}-fill`]),
          `${id} on-${role}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("keeps form-input text readable (input is a subtle shift, not near-white)", () => {
    for (const palette of PALETTES) {
      const v = deriveThemeVars(palette);
      expect(
        contrastRatio(v["--theme-text-primary"], v["--theme-input"]),
        `${palette.id} text/input`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("clamps text in the right direction for an opposite-luminance background override", () => {
    const onWhite = deriveThemeVars(getPalette("nord"), { backgroundColor: "#ffffff" });
    expect(contrastRatio(onWhite["--theme-text-primary"], "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(onWhite["--theme-danger"], onWhite["--theme-danger-bg"])).toBeGreaterThanOrEqual(4.5);
    const onDark = deriveThemeVars(getPalette("solarized-light"), { backgroundColor: "#202020" });
    expect(contrastRatio(onDark["--theme-text-primary"], onDark["--theme-surface"])).toBeGreaterThanOrEqual(3.5);
  });

  it("keeps palette ANSI roles when the user overrides background and text", () => {
    const palette = getPalette("nord");
    const vars = deriveThemeVars(palette, { backgroundColor: "#ffffff", textColor: "#111111" });
    expect(vars["--theme-background"]).toBe("#ffffff");
    expect(vars["--theme-text-primary"]).toBe("#111111");
    expect(vars["--theme-accent"]).toBe(palette.accent);
    expect(vars["--theme-danger"]).toMatch(/^#[0-9a-f]{6}$/);
  });
});
