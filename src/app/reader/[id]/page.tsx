"use client";

import { useCallback, useEffect, useRef, useState, use } from "react";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ReaderContent, type ReaderNavigation } from "@/components/ReaderContent";
import { ReaderSettings } from "@/components/ReaderSettings";
import { RatingButtons } from "@/components/RatingButtons";
import { BookmarkButton } from "@/components/BookmarkButton";
import { useThemeSettings } from "@/components/ThemeProvider";
import { reportItemEvent } from "@/lib/client/item-events";
import {
  loadListContext,
  siblingsUrl,
  type StoredListContext,
} from "@/lib/client/list-context";

interface Item {
  id: string;
  title: string;
  link: string;
  description: string;
  /** Sanitized reader HTML, prepared by GET /api/items/[id]. */
  contentHtml?: string | null;
  /** Sanitized teaser, prepared by the list endpoints for the cached paint. */
  teaserHtml?: string | null;
  pubDate: string;
  rating?: 1 | -1 | null;
  bookmarked?: boolean;
  bookmarkedAt?: string | null;
  feed: {
    title: string;
  };
}

export default function ReaderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: session, status } = useSession();
  const router = useRouter();
  const t = useTranslations();
  const tNav = useTranslations('nav');
  const tCommon = useTranslations('common');
  const tReader = useTranslations('reader');
  const { settings } = useThemeSettings();
  const [item, setItem] = useState<Item | null>(null);
  const [loading, setLoading] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [error, setError] = useState("");
  // Guards the one-shot open signals against React StrictMode double effects.
  const openRecordedRef = useRef(false);
  // The list this article was opened from. Read once: it is written by the
  // list page right before navigating, so it cannot change mid-article.
  const [listContext, setListContext] = useState<StoredListContext | null>(null);
  const [neighbours, setNeighbours] = useState<{
    prevId: string | null;
    nextId: string | null;
  } | null>(null);
  const [neighboursLoading, setNeighboursLoading] = useState(true);

  useEffect(() => {
    if (status === "unauthenticated") {
      router.push("/auth/signin");
    }
  }, [status, router]);

  useEffect(() => {
    setListContext(loadListContext());
  }, []);

  // Resolve the neighbours once the list context is known: this is what turns
  // "the list I came from" into concrete prev/next ids.
  useEffect(() => {
    if (!listContext || !id) {
      // Without a stored list there is no sequence to walk; enable nothing.
      setNeighboursLoading(false);
      return;
    }

    if (listContext.source !== "items") {
      // `/api/items/recommended` has its own ordering and window, so there is
      // no sibling sequence to resolve. Disable the controls instead of
      // pretending the recommendation list is the main one.
      setNeighbours({ prevId: null, nextId: null });
      setNeighboursLoading(false);
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    setNeighboursLoading(true);

    fetch(siblingsUrl(id, listContext), { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`Siblings request failed: ${res.status}`);
        }
        const data = (await res.json()) as { prevId: string | null; nextId: string | null };
        if (!cancelled) {
          setNeighbours({ prevId: data.prevId ?? null, nextId: data.nextId ?? null });
        }
      })
      .catch((error: unknown) => {
        if (cancelled || (error as { name?: string })?.name === "AbortError") {
          return;
        }
        // Neighbour resolution is an enhancement: failing it must leave the
        // article readable, just without the ‹ / › controls.
        console.error("Failed to resolve neighbouring items:", error);
        setNeighbours({ prevId: null, nextId: null });
      })
      .finally(() => {
        if (!cancelled) {
          setNeighboursLoading(false);
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [id, listContext]);

  // Walking with j/k pushes a new `[id]` onto the same mounted page, so the
  // per-article state has to be cleared before the new article loads —
  // otherwise the previous body stays on screen and the one-shot open signals
  // below never fire again for the new item.
  useEffect(() => {
    openRecordedRef.current = false;
    setItem(null);
    setError("");
    setLoading(true);
    setNeighbours(null);
    setNeighboursLoading(true);
  }, [id]);

  useEffect(() => {
    // `j` can outrun the previous response; a superseded request must not
    // paint the article the user already navigated away from.
    let cancelled = false;

    const fetchItem = async () => {
      // Paint the list's cached copy first so the reader opens instantly. That
      // copy comes from a list endpoint which omits `content`, so the detail
      // request below is still needed to fill in the fetched article body.
      const cachedItem = sessionStorage.getItem(`feedwise_item_${id}`);
      let paintedFromCache = false;

      if (cachedItem) {
        try {
          const parsed = JSON.parse(cachedItem) as Item;
          // The list cache carries a server-sanitized teaser, not the full
          // body; use it for the fast paint and let the detail request below
          // replace it with the complete article.
          if (!cancelled) {
            setItem({ ...parsed, contentHtml: parsed.teaserHtml ?? "" });
            setLoading(false);
            paintedFromCache = true;
          }
        } catch {
          // Corrupt cache entry: fall through to the network path.
        }
        // Drop the cache entry: the detail request below replaces it with the
        // full article, and a stale teaser must not survive a later visit.
        sessionStorage.removeItem(`feedwise_item_${id}`);
      }

      try {
        const res = await fetch(`/api/items/${id}`);

        if (cancelled) {
          return;
        }

        if (!res.ok) {
          if (paintedFromCache) {
            // The cached teaser is already on screen; a failed refresh should
            // not replace it with an error page.
            return;
          }
          if (res.status === 404) {
            setError(t('reader.errorNotFound') || "Article not found");
          } else {
            setError(t('reader.errorLoading') || "Failed to load article");
          }
          return;
        }

        const data = await res.json();
        if (!cancelled) {
          setItem(data.item);
        }
      } catch (error) {
        console.error("Failed to fetch item:", error);
        if (!cancelled && !paintedFromCache) {
          setError(t('reader.errorLoading') || "Failed to load article");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    if (session?.user) {
      fetchItem();
    }

    return () => {
      cancelled = true;
    };
  }, [id, session, t]);

  // Once the item is available, record that the reader was opened and mark the
  // item read. Both are fire-and-forget so rendering is never blocked.
  useEffect(() => {
    if (!item || openRecordedRef.current) return;
    openRecordedRef.current = true;

    fetch(`/api/items/${item.id}/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "OPEN_READER" }),
      keepalive: true,
    }).catch(() => {
      // Telemetry is best-effort.
    });

    fetch(`/api/items/${item.id}/read`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ read: true }),
      keepalive: true,
    }).catch(() => {
      // Marking read is best-effort; the reader still displays the item.
    });
  }, [item]);

  const handleRate = useCallback(async (value: 1 | -1 | null) => {
    if (!item) return;

    const previousRating = item.rating ?? null;
    setItem(prev => (prev ? { ...prev, rating: value } : prev));

    try {
      const res = await fetch(`/api/items/${item.id}/rating`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value }),
      });

      if (!res.ok) {
        throw new Error(`Rating request failed: ${res.status}`);
      }
    } catch (error) {
      console.error("Failed to update item rating:", error);
      setItem(prev => (prev ? { ...prev, rating: previousRating } : prev));
    }
  }, [item]);

  const handleBookmark = useCallback(async (bookmarked: boolean) => {
    if (!item) return;

    const previous = item.bookmarked ?? false;
    setItem(prev => (prev ? { ...prev, bookmarked } : prev));

    try {
      const res = await fetch(`/api/items/${item.id}/bookmark`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookmarked }),
      });

      if (!res.ok) {
        throw new Error(`Bookmark request failed: ${res.status}`);
      }
    } catch (error) {
      console.error("Failed to update item bookmark:", error);
      setItem(prev => (prev ? { ...prev, bookmarked: previous } : prev));
    }
  }, [item]);

  /**
   * Walks to the neighbour in the list the article was opened from. The new
   * id is a route segment, so pushing it re-renders this page for the new
   * article; the list context stays in `sessionStorage`, which keeps the walk
   * anchored to the same sequence.
   */
  const openSibling = useCallback((siblingId: string | null) => {
    if (!siblingId) return;
    // Cache pruning and scroll restoration are not needed here: the reader is
    // scrolled to the top anyway, and an id missing from the cache simply
    // falls back to the detail request.
    router.push(`/reader/${siblingId}`);
  }, [router]);

  const handlePrevious = useCallback(() => {
    openSibling(neighbours?.prevId ?? null);
  }, [openSibling, neighbours]);

  const handleNext = useCallback(() => {
    openSibling(neighbours?.nextId ?? null);
  }, [openSibling, neighbours]);

  // The keydown listener reads the handlers through a ref instead of listing
  // them as effect dependencies. Both handlers are rebuilt whenever the item
  // or its neighbours change, and tearing the listener down and setting it up
  // again leaves a gap in which a keypress is silently dropped — the nav
  // buttons are already enabled while `neighbours` is still the empty first
  // render, so a `j` pressed in that window goes nowhere. Keeping one listener
  // for the page's lifetime removes the gap.
  const shortcutsRef = useRef({ handleNext, handlePrevious, handleBookmark, item, router });
  shortcutsRef.current = { handleNext, handlePrevious, handleBookmark, item, router };

  /**
   * Reader shortcuts: `j` next, `k` previous, `b` bookmark, `Escape` back to
   * the list.
   *
   * Keys are ignored while any text field has focus — otherwise typing a `j`
   * into the search box (or a contenteditable) would navigate away — and while
   * a modifier is held so browser shortcuts keep working. `b` is omitted when
   * the page has no item to bookmark.
   */
  useEffect(() => {
    const isTextEntry = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) {
        return false;
      }
      const tag = target.tagName.toLowerCase();
      return (
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        target.isContentEditable
      );
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      if (isTextEntry(event.target)) {
        return;
      }

      switch (event.key) {
        case "j":
          event.preventDefault();
          shortcutsRef.current.handleNext();
          break;
        case "k":
          event.preventDefault();
          shortcutsRef.current.handlePrevious();
          break;
        case "Escape":
          event.preventDefault();
          shortcutsRef.current.router.push("/");
          break;
        case "b": {
          const current = shortcutsRef.current.item;
          if (!current) return;
          event.preventDefault();
          void shortcutsRef.current.handleBookmark(!(current.bookmarked ?? false));
          break;
        }
        default:
          break;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const navigation: ReaderNavigation = {
    prevId: neighbours?.prevId ?? null,
    nextId: neighbours?.nextId ?? null,
    loading: neighboursLoading,
    onPrevious: handlePrevious,
    onNext: handleNext,
  };

  if (status === "loading" || loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-theme-background">
        <div className="text-theme-secondary">{tCommon('loading')}</div>
      </div>
    );
  }

  if (!session) {
    return null;
  }

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-theme-background">
        <div className="text-center">
          <div className="text-danger text-lg mb-4">{error}</div>
          <button
            onClick={() => router.push("/")}
            className="px-4 py-2 text-on-accent bg-accent hover:bg-accent-hover rounded-md"
          >
            {tNav('home')}
          </button>
        </div>
      </div>
    );
  }

  if (!item) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-theme-background">
        <div className="text-center">
          <div className="text-theme-secondary text-lg mb-4">{t('reader.errorNotFound') || "Article not found"}</div>
          <button
            onClick={() => router.push("/")}
            className="px-4 py-2 text-on-accent bg-accent hover:bg-accent-hover rounded-md"
          >
            {tNav('home')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      <nav
        className="fixed top-0 left-0 right-0 z-40 bg-theme-surface-transparent backdrop-blur-sm border-b border-theme px-4 sm:px-6 pb-4"
        // In a home-screen (standalone) launch the bar is painted under the
        // status bar / notch, so it reserves that strip itself. On desktop and
        // every non-notched device `env()` is 0, leaving the old 16px.
        style={{ paddingTop: "calc(1rem + env(safe-area-inset-top))" }}
      >
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 sm:gap-4 min-w-0">
            <button
              onClick={() => router.push("/")}
              aria-keyshortcuts="Escape"
              title={`${tReader('backToList')} (Esc)`}
              className="tap-target text-theme-secondary hover:text-theme-primary flex items-center gap-2 rounded-md focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
              </svg>
              {tReader('backToList')}
            </button>
            <span className="text-theme-primary font-medium hidden sm:inline">{tNav('title')}</span>
          </div>
          <div className="flex items-center gap-1 sm:gap-4 shrink-0">
            <BookmarkButton bookmarked={item.bookmarked} onToggle={handleBookmark} />
            <RatingButtons rating={item.rating ?? null} onRate={handleRate} />
            <button
              onClick={() => setSettingsOpen(true)}
              className="tap-target px-2 sm:px-4 text-sm text-accent hover:bg-accent/10 rounded-md transition-colors flex items-center gap-2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 001.066 2.573c-.94-1.543.826-3.31 2.37-2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-1.066 2.573c.94-1.543-.826-3.31-2.37-2.37a1.724 1.724 0 00-1.065 2.573c.426-1.756-2.924-1.756-3.35 0a1.724 1.724 0 00-1.066 2.573c.94-1.543-.826-3.31-2.37-2.37a1.724 1.724 0 00-1.065 2.572c-.426 1.756 2.924 1.756 3.35 0a1.724 1.724 0 00-1.066-2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 001.065-2.572c1.756-.426 1.756-2.924 0-3.35a1.724 1.724 0 00-1.066 2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
              </svg>
              <span className="hidden sm:inline">{t('reader.settings')}</span>
            </button>
            <span className="text-theme-primary hidden lg:inline">
              {session.user.email}
            </span>
          </div>
        </div>
      </nav>

      <div
        // The bar grows by the safe-area inset, so the article must start
        // below it rather than at a fixed `pt-20`.
        style={{ paddingTop: "calc(5rem + env(safe-area-inset-top))" }}
        onClickCapture={(event) => {
          // ReaderContent owns the "view original" anchor. Rather than reaching
          // into that component, report the click here through event
          // delegation so the OPEN_EXTERNAL signal still fires.
          const target = event.target as Element | null;
          const anchor = target?.closest('a[target="_blank"]');
          if (anchor?.getAttribute("href") === item.link) {
            reportItemEvent(item.id, "OPEN_EXTERNAL");
          }
        }}
      >
        <ReaderContent
          title={item.title}
          html={item.contentHtml ?? ""}
          link={item.link}
          feedTitle={item.feed.title}
          pubDate={item.pubDate}
          settings={settings}
          navigation={navigation}
        />
      </div>

      <ReaderSettings
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
      />
    </>
  );
}
