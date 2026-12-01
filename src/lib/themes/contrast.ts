/**
 * Colour maths for theme derivation.
 *
 * Pure functions only: no React, no CSS. Inputs and outputs are
 * lower-case `#rrggbb` hex strings unless stated otherwise.
 */

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export interface Hsl {
  h: number; // 0..1
  s: number; // 0..1
  l: number; // 0..1
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function parseHex(hex: string): Rgb {
  const match = /^#?([a-f\d]{6})$/i.exec(hex.trim());
  if (!match) {
    throw new Error(`Invalid hex colour: ${hex}`);
  }
  const value = match[1];
  return {
    r: parseInt(value.slice(0, 2), 16),
    g: parseInt(value.slice(2, 4), 16),
    b: parseInt(value.slice(4, 6), 16),
  };
}

function channelToHex(channel: number): string {
  return Math.round(clamp(channel, 0, 255))
    .toString(16)
    .padStart(2, "0");
}

function rgbToHex(rgb: Rgb): string {
  return `#${channelToHex(rgb.r)}${channelToHex(rgb.g)}${channelToHex(rgb.b)}`;
}

function srgbToLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function rgbToHsl(rgb: Rgb): Hsl {
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;

  if (d === 0) {
    return { h: 0, s: 0, l };
  }

  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);

  let h: number;
  if (max === r) {
    h = (g - b) / d + (g < b ? 6 : 0);
  } else if (max === g) {
    h = (b - r) / d + 2;
  } else {
    h = (r - g) / d + 4;
  }

  return { h: h / 6, s, l };
}

function hueToChannel(p: number, q: number, t: number): number {
  let tt = t;
  if (tt < 0) tt += 1;
  if (tt > 1) tt -= 1;
  if (tt < 1 / 6) return p + (q - p) * 6 * tt;
  if (tt < 1 / 2) return q;
  if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
  return p;
}

function hslToRgb(hsl: Hsl): Rgb {
  const { h, s, l } = hsl;
  if (s === 0) {
    const value = Math.round(l * 255);
    return { r: value, g: value, b: value };
  }

  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;

  return {
    r: Math.round(hueToChannel(p, q, h + 1 / 3) * 255),
    g: Math.round(hueToChannel(p, q, h) * 255),
    b: Math.round(hueToChannel(p, q, h - 1 / 3) * 255),
  };
}

/** WCAG 2.1 relative luminance of a hex colour, in 0..1. */
export function relativeLuminance(hex: string): number {
  const { r, g, b } = parseHex(hex);
  return (
    0.2126 * srgbToLinear(r) +
    0.7152 * srgbToLinear(g) +
    0.0722 * srgbToLinear(b)
  );
}

/** WCAG 2.1 contrast ratio between two hex colours, in 1..21. */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Source-over compositing of `fg` at `alpha` onto `bg`.
 * Works on 8-bit channels, rounds half up, returns lower-case `#rrggbb`.
 */
export function mixOver(fg: string, bg: string, alpha: number): string {
  const f = parseHex(fg);
  const b = parseHex(bg);
  const a = clamp(alpha, 0, 1);

  return rgbToHex({
    r: Math.floor(f.r * a + b.r * (1 - a) + 0.5),
    g: Math.floor(f.g * a + b.g * (1 - a) + 0.5),
    b: Math.floor(f.b * a + b.b * (1 - a) + 0.5),
  });
}

/** Shifts HSL lightness by `delta` (−1..1), clamped to 0..1. */
export function shiftLightness(hex: string, delta: number): string {
  const hsl = rgbToHsl(parseHex(hex));
  return rgbToHex(hslToRgb({ ...hsl, l: clamp(hsl.l + delta, 0, 1) }));
}

/**
 * Walks lightness in 100 steps toward `direction`, keeping hue and
 * saturation, and returns the first colour that meets `target`.
 * If the input already passes, it is returned unchanged.
 */
export function clampUntilContrast(
  hex: string,
  against: string,
  target: number,
  direction: "lighter" | "darker",
): string {
  if (contrastRatio(hex, against) >= target) {
    return hex;
  }

  const hsl = rgbToHsl(parseHex(hex));
  const end = direction === "lighter" ? 1 : 0;

  let last = hex;
  for (let step = 1; step <= 100; step += 1) {
    const l = hsl.l + (end - hsl.l) * (step / 100);
    const candidate = rgbToHex(hslToRgb({ ...hsl, l: clamp(l, 0, 1) }));
    last = candidate;
    if (contrastRatio(candidate, against) >= target) {
      return candidate;
    }
  }

  return last;
}

/**
 * Picks whichever on-colour contrasts more against `fill`.
 * Ties go to `dark`.
 */
export function pickOnColor(fill: string, dark: string, light: string): string {
  return contrastRatio(fill, light) > contrastRatio(fill, dark) ? light : dark;
}
