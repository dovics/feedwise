"use client";

import { useTranslations } from "next-intl";

interface BookmarkButtonProps {
  bookmarked?: boolean;
  onToggle: (bookmarked: boolean) => void;
  disabled?: boolean;
  size?: "sm" | "md";
}

/**
 * "Save for later" toggle. Deliberately separate from `RatingButtons`: a
 * bookmark is a to-do, not a taste signal, and the two must never be wired to
 * the same handler.
 */
export function BookmarkButton({
  bookmarked = false,
  onToggle,
  disabled = false,
  size = "md",
}: BookmarkButtonProps) {
  const t = useTranslations("home.items");

  const sizeClass = size === "sm" ? "px-1.5 text-xs" : "px-2 text-sm";

  return (
    <button
      type="button"
      onClick={() => onToggle(!bookmarked)}
      disabled={disabled}
      aria-label={bookmarked ? t("bookmarkRemove") : t("bookmark")}
      aria-pressed={bookmarked}
      title={bookmarked ? t("bookmarkRemove") : t("bookmark")}
      className={`tap-target row-action inline-flex items-center justify-center ${sizeClass} rounded-md transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed ${
        bookmarked
          ? "text-accent bg-accent/20"
          : "text-theme-secondary hover:bg-accent/10 hover:text-accent"
      }`}
    >
      <svg
        className={size === "sm" ? "w-3.5 h-3.5" : "w-4 h-4"}
        fill={bookmarked ? "currentColor" : "none"}
        viewBox="0 0 24 24"
        stroke="currentColor"
        aria-hidden="true"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          d="M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-4-7 4V5z"
        />
      </svg>
    </button>
  );
}
