/**
 * Inline SVG icon set.
 *
 * Every glyph in the UI comes from here instead of an emoji or a font symbol:
 * a font glyph takes its colour from the system emoji font (never from
 * `currentColor`), renders differently on iOS / Android / Windows, and cannot
 * follow the theme. These use `stroke="currentColor"` so they inherit
 * `text-accent` / `text-danger` / `aria-pressed` styles like any other text.
 *
 * Rules (see `docs/design-language.md` §8):
 * - `viewBox="0 0 24 24"`, `fill="none"`, `stroke="currentColor"`, 2px stroke.
 * - `aria-hidden="true"`: the surrounding button always carries the label.
 * - Size comes from the caller's `className` (`h-3.5 w-3.5` / `h-4 w-4` /
 *   `h-5 w-5`). The default is `h-4 w-4`, matching a `.control-sm` icon.
 *
 * Paths follow the public Lucide / Feather (MIT) shapes.
 */

import type { ReactNode } from "react";

export interface IconProps {
  className?: string;
}

interface GlyphProps extends IconProps {
  children: ReactNode;
  /** `Star` is the one icon whose "on" state is a filled shape. */
  filled?: boolean;
}

/** Shared wrapper: one place that owns the stroke conventions. */
function Glyph({ className = "h-4 w-4", children, filled = false }: GlyphProps) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

export function ThumbUp({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3z" />
      <path d="M7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3" />
    </Glyph>
  );
}

export function ThumbDown({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3z" />
      <path d="M17 2h2.67A2.31 2.31 0 0 1 22 4v7a2.31 2.31 0 0 1-2.33 2H17" />
    </Glyph>
  );
}

/** Bookmark / favourite. `filled` is the saved state. */
export function Star({ className, filled = false }: IconProps & { filled?: boolean }) {
  return (
    <Glyph className={className} filled={filled}>
      <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
    </Glyph>
  );
}

/** Refresh / in-flight sync; add `animate-spin` while `aria-busy`. */
export function Refresh({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
      <path d="M21 3v5h-5" />
    </Glyph>
  );
}

export function Trash({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <path d="M3 6h18" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </Glyph>
  );
}

export function Pencil({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
    </Glyph>
  );
}

/** Title-filter indicator. */
export function Funnel({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <path d="M22 3H2l8 9.46V19l4 2v-8.54L22 3z" />
    </Glyph>
  );
}

export function Plus({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <path d="M12 5v14M5 12h14" />
    </Glyph>
  );
}

export function Close({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <path d="M18 6 6 18M6 6l12 12" />
    </Glyph>
  );
}

export function Check({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <path d="M20 6 9 17l-5-5" />
    </Glyph>
  );
}

/** OPML "skipped (already exists)". */
export function Slash({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <circle cx="12" cy="12" r="10" />
      <path d="m4.93 4.93 14.14 14.14" />
    </Glyph>
  );
}

/** OPML "failed". */
export function XCircle({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <circle cx="12" cy="12" r="10" />
      <path d="m15 9-6 6M9 9l6 6" />
    </Glyph>
  );
}

export function ChevronRight({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <path d="m9 18 6-6-6-6" />
    </Glyph>
  );
}

export function ChevronLeft({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <path d="m15 18-6-6 6-6" />
    </Glyph>
  );
}

/** "Mark everything above read". */
export function ArrowUp({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <path d="M12 19V5m-7 7 7-7 7 7" />
    </Glyph>
  );
}

/** "Back to home". */
export function ArrowLeft({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <path d="M19 12H5m7 7-7-7 7-7" />
    </Glyph>
  );
}

/** External link: "read on the original site". */
export function ExternalLink({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      <path d="M15 3h6v6" />
      <path d="M10 14 21 3" />
    </Glyph>
  );
}
