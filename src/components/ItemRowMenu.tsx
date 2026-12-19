"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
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
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // The panel is portalled to <body> and fixed-positioned against the trigger:
  // the row clips its children (`overflow-hidden` bounds the swipe rail) and
  // every sliding surface is its own stacking context, so an absolutely
  // positioned panel would be cut off by its row and overlapped by the next.
  useLayoutEffect(() => {
    if (!open) return;
    const panel = menuRef.current;
    const trigger = containerRef.current;
    if (!panel || !trigger) return;

    const place = () => {
      const box = trigger.getBoundingClientRect();
      const width = panel.offsetWidth;
      const height = panel.offsetHeight;
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;
      const margin = 8;
      const gap = 4;

      let top = box.bottom + gap;
      if (top + height > viewportHeight - margin) {
        top = Math.max(margin, box.top - height - gap);
      }
      const left = Math.min(
        Math.max(margin, box.right - width),
        Math.max(margin, viewportWidth - width - margin),
      );

      panel.style.top = `${top}px`;
      panel.style.left = `${left}px`;
    };

    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);

  // Close on outside tap and on Escape, the same two exits every other
  // transient menu in the app uses (UserMenu). The panel is in <body>, so the
  // check has to look at both the trigger wrapper and the panel itself.
  useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        !containerRef.current?.contains(target) &&
        !menuRef.current?.contains(target)
      ) {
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

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={t("moreActions")}
            // First paint before the layout effect above writes the real
            // coordinates; immediately overwritten.
            style={{ top: 0, left: 0 }}
            className="fixed z-50 min-w-40 overflow-hidden rounded-md border border-theme bg-theme-surface py-1 shadow-theme"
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
          </div>,
          document.body,
        )}
    </div>
  );
}
