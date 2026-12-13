"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { UserMenu } from "@/components/UserMenu";
import { ArrowLeft, ChevronLeft, ChevronRight } from "@/components/icons";
import { SummaryContent } from "@/components/DailySummary";
import { useThemeSettings } from "@/components/ThemeProvider";
import { formatSummaryDateLabel } from "@/lib/summary-date";
import type {
  SummaryListItem,
  SummaryListResponse,
  SummaryRecord,
} from "@/types/summary";

const PAGE_SIZE = 20;

/** The `?date=` a previous visit (or a shared link) put in the URL. */
function initialDateFromUrl(): string | null {
  if (typeof window === "undefined") {
    return null;
  }
  return new URLSearchParams(window.location.search).get("date");
}

/**
 * `/summaries` — browse past daily summaries.
 *
 * The list and the selected day are fetched separately: the list omits
 * `content`, and only the day the user opens carries the (potentially large)
 * Markdown and its article map.
 */
export function SummariesPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const t = useTranslations("summaries");
  const tCommon = useTranslations("common");
  const tSummary = useTranslations("summary");
  const locale = useLocale();
  const { settings } = useThemeSettings();

  const [days, setDays] = useState<SummaryListItem[]>([]);
  const [selectedDate, setSelectedDate] = useState<string | null>(initialDateFromUrl);
  const [detail, setDetail] = useState<SummaryRecord | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [listLoadingMore, setListLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [page, setPage] = useState(1);
  const [listError, setListError] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const fetchPage = useCallback(
    async (pageNum: number, append: boolean) => {
      if (append) {
        setListLoadingMore(true);
      } else {
        setListLoading(true);
      }
      try {
        const res = await fetch(`/api/summaries?page=${pageNum}&limit=${PAGE_SIZE}`);
        const data = (await res.json()) as Partial<SummaryListResponse> & {
          error?: string;
        };
        if (!res.ok) {
          setListError(data.error || t("loadError"));
          return;
        }

        const summaries = data.summaries ?? [];
        setDays((previous) => {
          if (!append) {
            return summaries;
          }
          const seen = new Set(previous.map((day) => day.date));
          return [...previous, ...summaries.filter((day) => !seen.has(day.date))];
        });
        setHasMore(Boolean(data.hasMore));
        setListError(null);

        // Selecting the newest day avoids an empty pane on first load.
        if (!append && summaries.length > 0) {
          setSelectedDate((current) => current ?? summaries[0].date);
        }
      } catch (error) {
        console.error("Failed to fetch summaries:", error);
        setListError(t("networkError"));
      } finally {
        setListLoading(false);
        setListLoadingMore(false);
      }
    },
    [t],
  );

  useEffect(() => {
    if (status === "unauthenticated") {
      router.push("/auth/signin");
    } else if (status === "authenticated") {
      void fetchPage(1, false);
    }
  }, [status, router, fetchPage]);

  useEffect(() => {
    if (!selectedDate) {
      return;
    }

    const day = selectedDate;

    // Keep the selection in the URL so a refresh or a shared link reopens the
    // same day. `replaceState` avoids a history entry per click.
    window.history.replaceState(null, "", `/summaries?date=${day}`);

    let active = true;
    setDetailLoading(true);
    setDetailError(null);

    (async () => {
      try {
        const res = await fetch(`/api/summaries/${day}`);
        const data = (await res.json()) as {
          summary?: SummaryRecord;
          error?: string;
        };
        if (!active) {
          return;
        }
        if (res.status === 404) {
          setDetail(null);
          setDetailError(t("notFound"));
        } else if (!res.ok || !data.summary) {
          setDetail(null);
          setDetailError(data.error || t("loadError"));
        } else {
          setDetail(data.summary);
        }
      } catch (error) {
        if (active) {
          console.error("Failed to fetch summary day:", error);
          setDetail(null);
          setDetailError(t("networkError"));
        }
      } finally {
        if (active) {
          setDetailLoading(false);
        }
      }
    })();

    // A slower response for a day the user already left must not overwrite the
    // newer selection.
    return () => {
      active = false;
    };
  }, [selectedDate, t]);

  if (status === "loading" || (status === "authenticated" && listLoading && days.length === 0)) {
    return (
      <div
        className="min-h-screen flex items-center justify-center"
        role="status"
        aria-live="polite"
      >
        <div className="text-theme-secondary">{t("loading")}</div>
      </div>
    );
  }

  if (!session) {
    return null;
  }

  const selectedIndex = selectedDate
    ? days.findIndex((day) => day.date === selectedDate)
    : -1;
  // Days are newest-first, so the newer neighbour is the row above.
  const newerDate = selectedIndex > 0 ? days[selectedIndex - 1].date : null;
  const olderDate =
    selectedIndex >= 0 && selectedIndex < days.length - 1
      ? days[selectedIndex + 1].date
      : null;

  return (
    <div className="min-h-screen flex flex-col bg-theme-background">
      <a href="#main-content" className="skip-link focus-ring">
        {t("skipToContent")}
      </a>

      <nav
        className="sticky top-0 z-50 bg-theme-surface-transparent backdrop-blur-sm border-b border-theme px-6 py-4"
        role="navigation"
        aria-label="Main navigation"
      >
        <div className="max-w-full flex items-center justify-between">
          <div className="flex items-center gap-4">
            <h1 className="text-2xl font-bold text-theme-primary text-wrap-balance">
              {t("title")}
            </h1>
            <Link
              href="/"
              className="control inline-flex items-center gap-1.5 text-sm font-medium text-accent hover:bg-accent/10 rounded-md px-3 transition-colors focus-ring"
            >
              <ArrowLeft className="h-4 w-4" />
              {t("backToHome")}
            </Link>
          </div>
          <UserMenu />
        </div>
      </nav>

      <main id="main-content" className="flex-1 min-w-0">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
          {listError && days.length === 0 ? (
            <div
              className="px-4 py-3 rounded-md border border-danger bg-danger-bg text-sm text-danger"
              role="alert"
            >
              {listError}
            </div>
          ) : days.length === 0 ? (
            <div className="bg-theme-surface rounded-lg border border-theme px-6 py-12 text-center">
              <p className="text-theme-secondary">{t("empty")}</p>
              <Link
                href="/"
                className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-accent hover:underline"
              >
                <ArrowLeft className="h-4 w-4" />
                {t("backToHome")}
              </Link>
            </div>
          ) : (
            <div className="grid gap-6 lg:grid-cols-[18rem_minmax(0,1fr)]">
              <section
                aria-label={t("listLabel")}
                className="bg-theme-surface rounded-lg border border-theme overflow-hidden h-fit lg:sticky lg:top-[89px]"
              >
                <ul className="divide-y divide-theme-subtle max-h-[70vh] overflow-y-auto">
                  {days.map((day) => {
                    const selected = day.date === selectedDate;
                    return (
                      <li key={day.id}>
                        <button
                          type="button"
                          onClick={() => setSelectedDate(day.date)}
                          aria-current={selected ? "date" : undefined}
                          className={`w-full text-left px-4 py-3 transition-colors focus-ring ${
                            selected
                              ? "bg-accent/10"
                              : "hover:bg-theme-surface/50"
                          }`}
                        >
                          <span className="block text-sm font-medium text-theme-primary">
                            {formatSummaryDateLabel(day.date, locale)}
                          </span>
                          <span className="block text-xs text-theme-muted mt-0.5">
                            {tSummary("itemCount", { count: day.itemCount })}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {hasMore && (
                  <button
                    type="button"
                    onClick={() => {
                      const next = page + 1;
                      setPage(next);
                      void fetchPage(next, true);
                    }}
                    disabled={listLoadingMore}
                    className="w-full px-4 py-3 text-sm font-medium text-accent hover:bg-accent/10 transition-colors disabled:opacity-50 disabled:cursor-not-allowed border-t border-theme-subtle"
                  >
                    {listLoadingMore ? t("loadingMore") : t("loadMore")}
                  </button>
                )}
              </section>

              <section aria-live="polite" className="min-w-0">
                {detailLoading ? (
                  <div
                    className="bg-theme-surface rounded-lg border border-theme px-6 py-12 text-center text-theme-secondary"
                    role="status"
                  >
                    {tCommon("loading")}
                  </div>
                ) : detailError ? (
                  <div
                    className="bg-theme-surface rounded-lg border border-theme px-6 py-12 text-center text-theme-secondary"
                    role="alert"
                  >
                    {detailError}
                  </div>
                ) : detail ? (
                  <article className="bg-theme-surface rounded-lg shadow-theme border border-theme overflow-hidden">
                    <header className="px-6 py-4 border-b border-theme-subtle">
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <h2 className="text-xl font-bold text-theme-primary">
                            {formatSummaryDateLabel(detail.date, locale)}
                          </h2>
                          <p className="text-sm text-theme-secondary mt-1">
                            {tSummary("itemCount", { count: detail.itemCount })}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => newerDate && setSelectedDate(newerDate)}
                            disabled={!newerDate}
                            title={t("next")}
                            aria-label={t("next")}
                            className="control-sm inline-flex items-center justify-center rounded-md text-theme-secondary hover:bg-theme-surface/50 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                          >
                            <ChevronLeft className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => olderDate && setSelectedDate(olderDate)}
                            disabled={!olderDate}
                            title={t("previous")}
                            aria-label={t("previous")}
                            className="control-sm inline-flex items-center justify-center rounded-md text-theme-secondary hover:bg-theme-surface/50 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                          >
                            <ChevronRight className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    </header>
                    <div className="px-6 py-4">
                      <SummaryContent
                        content={detail.content}
                        articleMap={detail.articleMap}
                        fontFamily={settings.fontFamily}
                      />
                    </div>
                  </article>
                ) : (
                  <div className="bg-theme-surface rounded-lg border border-theme px-6 py-12 text-center text-theme-secondary">
                    {t("selectPrompt")}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
