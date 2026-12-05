"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";

interface ItemRowMenuProps {
  rating?: 1 | -1 | null;
  bookmarked?: boolean;
  onRate?: (value: 1 | -1 | null) => void;
  onBookmark?: (bookmarked: boolean) => void;
}

/**
 * The "more" menu that replaces the inline rating and bookmark buttons below
 * the `sm` breakpoint. A 375px-wide row cannot fit an original link, a
 * bookmark toggle, two emoji ratings and a read tick without shrinking every
 * hit area below the 44px touch minimum, so the two less-used actions move
 * behind one 44px trigger.
 *
 * `sm` and wider never sees this component: the caller hides it and keeps the
 * inline controls, which is the desktop layout that already worked.
 */
export function ItemRowMenu({
  rating = null,
  bookmarked = false,
  onRate,
  onBookmark,
}: ItemRowMenuProps) {
  const t = useTranslations("home.items");
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // Close on outside tap and on Escape, the same two exits every other
  // transient menu in the app uses (UserMenu).
  useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!onRate && !onBookmark) {
    return null;
  }

  const itemClass = (isActive: boolean) =>
    `tap-target w-full justify-start gap-2 px-3 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset ${
      isActive
        ? "bg-accent/20 text-accent"
        : "text-theme-primary hover:bg-theme-surface/80"
    }`;

  return (
    <div className="relative sm:hidden" ref={containerRef}>
      <button
        type="button"
        data-row-actions-menu-trigger
        onClick={() => setOpen((value) => !value)}
        aria-label={t("moreActions")}
        aria-haspopup="menu"
        aria-expanded={open}
        title={t("moreActions")}
        className="tap-target sm:hidden inline-flex items-center justify-center rounded-md text-theme-secondary hover:bg-accent/10 hover:text-accent transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
      >
        <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </button>

      {open && (
        <div
          role="menu"
          aria-label={t("moreActions")}
          className="absolute right-0 top-full z-30 mt-1 min-w-40 overflow-hidden rounded-md border border-theme bg-theme-surface py-1 shadow-theme"
        >
          {onRate && (
            <>
              <button
                type="button"
                role="menuitem"
                aria-label={t("rateUp")}
                aria-pressed={rating === 1}
                onClick={() => {
                  onRate(rating === 1 ? null : 1);
                  setOpen(false);
                }}
                className={itemClass(rating === 1)}
              >
                <span aria-hidden="true">👍</span>
                <span>{t("rateUp")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                aria-label={t("rateDown")}
                aria-pressed={rating === -1}
                onClick={() => {
                  onRate(rating === -1 ? null : -1);
                  setOpen(false);
                }}
                className={itemClass(rating === -1)}
              >
                <span aria-hidden="true">👎</span>
                <span>{t("rateDown")}</span>
              </button>
            </>
          )}
          {onBookmark && (
            <button
              type="button"
              role="menuitem"
              aria-label={bookmarked ? t("bookmarkRemove") : t("bookmark")}
              aria-pressed={bookmarked}
              onClick={() => {
                onBookmark(!bookmarked);
                setOpen(false);
              }}
              className={itemClass(bookmarked)}
            >
              <span aria-hidden="true">{bookmarked ? "★" : "☆"}</span>
              <span>{bookmarked ? t("bookmarkRemove") : t("bookmark")}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
