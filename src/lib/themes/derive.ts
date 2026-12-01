import {
  clampUntilContrast,
  contrastRatio,
  mixOver,
  pickOnColor,
  relativeLuminance,
  shiftLightness,
} from "@/lib/themes/contrast";
import type { Palette } from "@/lib/themes/palettes";

export interface ThemeOverrides {
  backgroundColor?: string;
  textColor?: string;
}

const ON_DARK = "#1a1a1a";
const ON_LIGHT = "#f8f8f2";
const MIN_TEXT_CONTRAST = 4.5;
const MUTED_CONTRAST = 3.5;

type StatusRole = "danger" | "success" | "warning" | "info";

/** Expands `#rrggbb` into a CSS `rgba(R, G, B, a)` string. */
function toRgba(hex: string, alpha: number): string {
  const value = hex.replace(/^#/, "");
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Picks the solid fill for a status role. The raw ANSI hue is kept when its
 * label already clears 4.5:1; otherwise the hue is walked in HSL lightness
 * away from the label colour until a readable variant appears.
 */
function pickFill(hue: string): { fill: string; on: string } {
  const initialOn = pickOnColor(hue, ON_DARK, ON_LIGHT);
  if (contrastRatio(initialOn, hue) >= MIN_TEXT_CONTRAST) {
    return { fill: hue, on: initialOn };
  }

  const darken = initialOn === ON_LIGHT;
  for (let step = 1; step <= 100; step += 1) {
    const candidate = shiftLightness(hue, (darken ? -1 : 1) * (step / 200));
    const on = pickOnColor(candidate, ON_DARK, ON_LIGHT);
    if (contrastRatio(on, candidate) >= MIN_TEXT_CONTRAST) {
      return { fill: candidate, on };
    }
  }

  // Unreachable in practice: black or white always clears 4.5:1 eventually.
  const fill = shiftLightness(hue, darken ? -0.5 : 0.5);
  return { fill, on: pickOnColor(fill, ON_DARK, ON_LIGHT) };
}

export function deriveThemeVars(
  palette: Palette,
  overrides: ThemeOverrides = {},
): Record<string, string> {
  const isDark = palette.kind === "dark";

  const hasBackgroundOverride = overrides.backgroundColor !== undefined;
  const hasTextOverride = overrides.textColor !== undefined;

  const bg = overrides.backgroundColor ?? palette.background;
  const bgIsDark = relativeLuminance(bg) < 0.5;
  const surface = hasBackgroundOverride
    ? mixOver(bgIsDark ? "#000000" : "#ffffff", bg, 0.05)
    : palette.surface;
  const fg0 = overrides.textColor ?? palette.foreground;

  const direction = relativeLuminance(surface) < 0.5 ? "lighter" : "darker";

  const primary = clampUntilContrast(fg0, surface, MIN_TEXT_CONTRAST, direction);
  const secondary = clampUntilContrast(
    mixOver(primary, bg, 0.78),
    surface,
    MIN_TEXT_CONTRAST,
    direction,
  );
  const muted = clampUntilContrast(
    mixOver(primary, bg, 0.6),
    surface,
    MUTED_CONTRAST,
    direction,
  );

  const customChrome = hasBackgroundOverride || hasTextOverride;

  const vars: Record<string, string> = {
    "--theme-background": bg,
    "--theme-surface": surface,
    "--theme-surface-transparent": toRgba(surface, 0.9),
    "--theme-hover": mixOver(fg0, surface, isDark ? 0.08 : 0.06),
    "--theme-input": isDark ? mixOver("#ffffff", bg, 0.03) : "#ffffff",
    "--theme-border": customChrome ? mixOver(fg0, bg, 0.25) : palette.border,
    "--theme-border-subtle": customChrome
      ? mixOver(fg0, bg, 0.12)
      : palette.borderSubtle,
    "--theme-text-primary": primary,
    "--theme-text-secondary": secondary,
    "--theme-text-muted": muted,
    "--theme-accent": palette.accent,
    "--theme-accent-hover": palette.accentHover,
    "--theme-on-accent": pickOnColor(palette.accent, ON_DARK, ON_LIGHT),
    "--theme-selection": toRgba(palette.accent, 0.22),
    "--theme-shadow": "transparent",
    "--theme-color-scheme": palette.kind,
  };

  const roleHues: Record<StatusRole, string> = {
    danger: palette.red,
    success: palette.green,
    warning: palette.yellow,
    info: palette.blue,
  };

  for (const role of Object.keys(roleHues) as StatusRole[]) {
    const hue = roleHues[role];
    const roleBg = mixOver(hue, surface, 0.15);
    const { fill, on } = pickFill(hue);

    vars[`--theme-${role}-bg`] = roleBg;
    vars[`--theme-${role}`] = clampUntilContrast(
      hue,
      roleBg,
      MIN_TEXT_CONTRAST,
      direction,
    );
    vars[`--theme-${role}-border`] = mixOver(hue, surface, 0.45);
    vars[`--theme-${role}-fill`] = fill;
    vars[`--theme-on-${role}`] = on;
  }

  return vars;
}
