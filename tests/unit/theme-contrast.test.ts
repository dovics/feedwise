import { describe, expect, it } from "vitest";
import {
  clampUntilContrast,
  contrastRatio,
  mixOver,
  pickOnColor,
  relativeLuminance,
} from "@/lib/themes/contrast";

describe("contrastRatio", () => {
  it("is 21 for black on white and 1 for identical colours", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 1);
    expect(contrastRatio("#3c3836", "#3c3836")).toBeCloseTo(1, 5);
  });
});

describe("mixOver", () => {
  it("returns the foreground at alpha 1 and the background at alpha 0", () => {
    expect(mixOver("#ff0000", "#000000", 1)).toBe("#ff0000");
    expect(mixOver("#ff0000", "#000000", 0)).toBe("#000000");
  });
  it("halves channels at alpha 0.5", () => {
    expect(mixOver("#ffffff", "#000000", 0.5)).toBe("#808080");
  });
});

describe("clampUntilContrast", () => {
  it("lifts a failing raw red until it clears the target on its tint", () => {
    const tint = mixOver("#bf616a", "#3b4252", 0.15); // nord
    expect(contrastRatio("#bf616a", tint)).toBeLessThan(4.5);
    const fixed = clampUntilContrast("#bf616a", tint, 4.5, "lighter");
    expect(contrastRatio(fixed, tint)).toBeGreaterThanOrEqual(4.5);
  });
  it("leaves an already-passing colour unchanged", () => {
    // #ebdbb2 on #3c3836 is 8.45:1, well past the 4.5 target. (The brief's
    // original #b8bb26 sample is only 4.21:1 on its own tint, so it is not an
    // "already-passing" input — see the plan-defect ruling in the ledger.)
    expect(contrastRatio("#ebdbb2", "#3c3836")).toBeGreaterThanOrEqual(4.5);
    expect(clampUntilContrast("#ebdbb2", "#3c3836", 4.5, "lighter")).toBe("#ebdbb2");
  });
});

describe("pickOnColor", () => {
  it("picks dark text on a light accent", () => {
    expect(pickOnColor("#83a598", "#1a1a1a", "#f8f8f2")).toBe("#1a1a1a");
  });
  it("picks light text on a dark accent", () => {
    expect(pickOnColor("#076678", "#1a1a1a", "#f8f8f2")).toBe("#f8f8f2");
  });
});

describe("relativeLuminance", () => {
  it("is 0 for black and 1 for white", () => {
    expect(relativeLuminance("#000000")).toBeCloseTo(0, 5);
    expect(relativeLuminance("#ffffff")).toBeCloseTo(1, 5);
  });
});
