"use client";

import { useFormatter, useTranslations } from "next-intl";
import { ThemeSettings } from "@/types/reader";
import { ChevronLeft, ChevronRight, ExternalLink } from "@/components/icons";

/** Where the reader currently sits in the list it was opened from. */
export interface ReaderNavigation {
  /** Ids of the neighbours, or null at the list boundary. */
  prevId: string | null;
  nextId: string | null;
  /** True while the first sibling lookup is in flight. */
  loading: boolean;
  onPrevious: () => void;
  onNext: () => void;
}

interface ReaderContentProps {
  title: string;
  /**
   * Sanitized article HTML, built server-side by `buildReaderHtml` (the API
   * already resolved `content` vs `description` and the base URL).
   */
  html: string;
  link: string | null;
  feedTitle: string;
  pubDate: string;
  settings: ThemeSettings;
  navigation?: ReaderNavigation;
}

/**
 * Article shell: header (feed, date, title, source link), the sanitized body,
 * and the surrounding list navigation. Rendered in two slots — above and below
 * the body — so a long article can be walked without scrolling back up.
 */
export function ReaderContent({
  title,
  html,
  link,
  feedTitle,
  pubDate,
  settings,
  navigation
}: ReaderContentProps) {
  const t = useTranslations("reader");
  // Dates follow the active locale instead of a hard-coded `zh-CN`.
  const format = useFormatter();

  const date = new Date(pubDate);
  const longDate = format.dateTime(date, {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });

  // `currentColor` resolves against the nearest declared colour. The article
  // shell paints its own text colour inline, and the app theme's accent can be
  // a different hue from the reading palette, so icons in the header are
  // pinned to `settings.textColor` just like the text beside them.
  const iconColor = { color: settings.textColor } as const;

  return (
    <article
      className="max-w-full sm:max-w-2xl lg:max-w-4xl mx-auto py-8 px-4 sm:px-6 min-h-screen transition-colors duration-200"
      style={{
        backgroundColor: settings.backgroundColor,
        color: settings.textColor,
        // The iPhone home indicator overlays the last ~34px of the viewport in
        // standalone mode. `env()` resolves because layout.tsx exports
        // `viewportFit: "cover"`; on other devices it is 0.
        paddingBottom: "calc(2rem + env(safe-area-inset-bottom))",
      }}
    >
      {navigation && (
        <ReaderNav
          navigation={navigation}
          settings={settings}
          labels={{
            navigation: t("articleNav"),
            previous: t("previous"),
            next: t("next"),
            boundaryFirst: t("boundary", { edge: t("edgeFirst") }),
            boundaryLast: t("boundary", { edge: t("edgeLast") }),
          }}
          position="top"
        />
      )}

      <header className="mb-8">
        <div className="text-sm opacity-70 mb-2" style={{ fontFamily: settings.fontFamily }}>
          {feedTitle}
        </div>
        <time
          className="text-sm opacity-70 mb-4 block"
          style={{ fontFamily: settings.fontFamily }}
          dateTime={pubDate}
        >
          {longDate}
        </time>
        <h1
          className="font-bold mb-4"
          style={{
            fontSize: `${settings.fontSize * 1.5}px`,
            lineHeight: settings.lineHeight,
            fontFamily: settings.fontFamily
          }}
        >
          {title}
        </h1>
        {link && (
          <a
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            className="tap-target inline-flex items-center gap-1.5 text-sm opacity-70 hover:opacity-100 transition-opacity underline"
            style={{ fontFamily: settings.fontFamily, ...iconColor }}
          >
            {t("viewOriginal")}
            <ExternalLink className="h-3.5 w-3.5 shrink-0" />
          </a>
        )}
      </header>

      <div
        className="reader-body prose max-w-none"
        style={{
          fontSize: `${settings.fontSize}px`,
          lineHeight: settings.lineHeight,
          fontFamily: settings.fontFamily
        }}
        // dangerouslySetInnerHTML is safe here: `html` was rebuilt from a
        // whitelist by `buildReaderHtml` → `sanitizeArticleHtml` on the server.
        dangerouslySetInnerHTML={{ __html: html }}
      />

      <footer className="mt-12 pt-6 border-t border-theme opacity-50">
        <div className="text-sm" style={{ fontFamily: settings.fontFamily }}>
          {t("from", { feed: feedTitle })}
        </div>
        <div className="text-sm" style={{ fontFamily: settings.fontFamily }}>
          {t("publishedAt", { date: format.dateTime(date) })}
        </div>
      </footer>

      {navigation && (
        <ReaderNav
          navigation={navigation}
          settings={settings}
          labels={{
            navigation: t("articleNav"),
            previous: t("previous"),
            next: t("next"),
            boundaryFirst: t("boundary", { edge: t("edgeFirst") }),
            boundaryLast: t("boundary", { edge: t("edgeLast") }),
          }}
          position="bottom"
        />
      )}
    </article>
  );
}

interface ReaderNavProps {
  navigation: ReaderNavigation;
  settings: ThemeSettings;
  labels: {
    navigation: string;
    previous: string;
    next: string;
    boundaryFirst: string;
    boundaryLast: string;
  };
  position: "top" | "bottom";
}

/**
 * ‹ previous / next › controls. The buttons are disabled at either end of the
 * list, and a disabled button explains *why* through its `title`, so reaching
 * the boundary reads as "nothing more here", not as a broken control.
 *
 * Keyboard shortcuts (j / k / Escape) live on the reader page itself; these
 * buttons carry their hints in `aria-keyshortcuts` and `title`.
 */
function ReaderNav({ navigation, settings, labels, position }: ReaderNavProps) {
  const { prevId, nextId, loading, onPrevious, onNext } = navigation;
  const previousDisabled = loading || prevId === null;
  const nextDisabled = loading || nextId === null;

  // The article shell paints its own background, so the buttons have to
  // inherit its text color rather than the app theme's — otherwise a light
  // reading palette would render white-on-white controls.
  const buttonStyle = {
    color: settings.textColor,
    borderColor: settings.textColor,
    outlineColor: settings.textColor,
  } as const;

  return (
    <nav
      className={`flex items-center justify-between gap-3 ${position === "top" ? "mb-6" : "mt-6"}`}
      aria-label={labels.navigation}
      style={{ fontFamily: settings.fontFamily }}
    >
      <button
        type="button"
        onClick={onPrevious}
        disabled={previousDisabled}
        title={prevId === null ? labels.boundaryFirst : `${labels.previous} (k)`}
        aria-keyshortcuts="k"
        data-reader-nav="previous"
        style={buttonStyle}
        className="flex items-center gap-1.5 rounded-md border px-3 py-2 text-sm opacity-80 transition-opacity hover:opacity-100 disabled:cursor-not-allowed disabled:opacity-35 focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        <ChevronLeft className="h-4 w-4 shrink-0" />
        {labels.previous}
      </button>
      <button
        type="button"
        onClick={onNext}
        disabled={nextDisabled}
        title={nextId === null ? labels.boundaryLast : `${labels.next} (j)`}
        aria-keyshortcuts="j"
        data-reader-nav="next"
        style={buttonStyle}
        className="flex items-center gap-1.5 rounded-md border px-3 py-2 text-sm opacity-80 transition-opacity hover:opacity-100 disabled:cursor-not-allowed disabled:opacity-35 focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        {labels.next}
        <ChevronRight className="h-4 w-4 shrink-0" />
      </button>
    </nav>
  );
}
