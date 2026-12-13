"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowUp, Check, ExternalLink, Star, ThumbDown, ThumbUp } from "@/components/icons";

interface ItemRowMenuProps {
  rating?: 1 | -1 | null;
  bookmarked?: boolean;
  onRate?: (value: 1 | -1 | null) => void;
  onBookmark?: (bookmarked: boolean) => void;
  /**
   * How many rows above this one are unread. `0` hides the entry: there is
   * nothing for "mark above read" to do, and a disabled item would only make
   * the menu longer.
   */
  unreadAbove?: number;
  onMarkReadAbove?: () => void;
  /** The row's mark-above request is in flight: keep the menu entry disabled. */
  markingReadAbove?: boolean;
  /** The article's original URL. Rendered as a real link when present. */
  originalHref?: string | null;
  /** Click hook for that link, so the caller can report the event. */
  onOpenOriginal?: () => void;
  /**
   * The row is still unread, so the menu offers "mark as read". The inline
   * tick is desktop-only; on a phone this menu is the only place to reach it.
   */
  onMarkRead?: () => void;
  /** Where the article lives, for the menu entry's accessible name. */
  itemTitle?: string;
}

/**
 * The "more" menu that replaces the whole action cluster below the `sm`
 * breakpoint.
 *
 * A 375px row cannot host four 44px targets (open, read, bookmark/rating,
 * more) without leaving the title about two words of width. So the phone row
 * keeps a single 44px trigger and every action lives here: open original,
 * mark as read, bookmark, rating and "mark above read". The title then gets
 * the full row width, which is what the list is for.
 *
 * `sm` and wider never sees this component: the caller hides it and keeps the
 * inline controls, which is the desktop layout that already worked.
 */
export function ItemRowMenu({
  rating = null,
  bookmarked = false,
  onRate,
  onBookmark,
  unreadAbove = 0,
  onMarkReadAbove,
  markingReadAbove = false,
  originalHref,
  onOpenOriginal,
  onMarkRead,
  itemTitle,
}: ItemRowMenuProps) {
  const t = useTranslations("home.items");
  const [open, setOpen] = useState(false);
  /**
   * The menu has five 44px entries (~230px), so under a row in the bottom third
   * of the viewport it would run off screen. Decided on open from the trigger's
   * position — the panel's own height is not needed for that and measuring it
   * would mean a second render on every open.
   */
  const [flipUp, setFlipUp] = useState(false);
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

  const showMarkAbove = Boolean(onMarkReadAbove) && unreadAbove > 0;

  if (!onRate && !onBookmark && !showMarkAbove && !originalHref && !onMarkRead) {
    return null;
  }

  const itemClass = (isActive: boolean) =>
    `control inline-flex w-full justify-start gap-2 px-3 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset ${
      isActive
        ? "bg-accent/20 text-accent"
        : "text-theme-primary hover:bg-theme-surface/80"
    }`;

  return (
    <div className="relative sm:hidden" ref={containerRef}>
      <button
        type="button"
        data-row-actions-menu-trigger
        onClick={() => {
          if (!open) {
            const rect = containerRef.current?.getBoundingClientRect();
            setFlipUp(Boolean(rect && rect.top > window.innerHeight / 2));
          }
          setOpen((value) => !value);
        }}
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
          className={`absolute right-0 z-30 min-w-40 overflow-hidden rounded-md border border-theme bg-theme-surface py-1 shadow-theme ${
            flipUp ? "bottom-full mb-1" : "top-full mt-1"
          }`}
        >
          {originalHref && (
            // A real anchor, not a button: long-press / open-in-new-tab keep
            // working on a phone.
            <a
              role="menuitem"
              data-menu-open-original
              href={originalHref}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open original article: ${itemTitle ?? ""} (opens in new tab)`}
              onClick={() => {
                onOpenOriginal?.();
                setOpen(false);
              }}
              className={itemClass(false)}
            >
              <ExternalLink className="h-4 w-4 shrink-0" />
              <span>{t("openOriginal")}</span>
            </a>
          )}
          {onMarkRead && (
            <button
              type="button"
              role="menuitem"
              data-menu-mark-read
              aria-label={`Mark ${itemTitle ?? ""} as read`}
              onClick={() => {
                onMarkRead();
                setOpen(false);
              }}
              className={itemClass(false)}
            >
              <Check className="h-4 w-4 shrink-0" />
              <span>{t("markAsRead")}</span>
            </button>
          )}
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
                <ThumbUp className="h-4 w-4 shrink-0" />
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
                <ThumbDown className="h-4 w-4 shrink-0" />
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
              <Star className="h-4 w-4 shrink-0" filled={bookmarked} />
              <span>{bookmarked ? t("bookmarkRemove") : t("bookmark")}</span>
            </button>
          )}
          {showMarkAbove && onMarkReadAbove && (
            // The count is in the label, not a bare icon: on a phone this is
            // the only chance to show what the tap will cover before it runs.
            <button
              type="button"
              role="menuitem"
              data-mark-read-above-menu
                              aria-label={
                    markingReadAbove
                      ? t("readingAbove")
                      : t("markReadAbove", { count: unreadAbove })
                  }
              disabled={markingReadAbove}
              aria-busy={markingReadAbove}
              onClick={() => {
                onMarkReadAbove();
                setOpen(false);
              }}
              className={`${itemClass(false)} disabled:opacity-50 disabled:cursor-not-allowed`}
            >
              <ArrowUp className="h-4 w-4 shrink-0" />
              <span>
                {markingReadAbove
                  ? t("readingAbove")
                  : t("markReadAbove", { count: unreadAbove })}
              </span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
