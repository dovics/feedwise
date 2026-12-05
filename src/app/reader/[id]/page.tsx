"use client";

import { useCallback, useEffect, useRef, useState, use } from "react";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ReaderContent } from "@/components/ReaderContent";
import { ReaderSettings } from "@/components/ReaderSettings";
import { RatingButtons } from "@/components/RatingButtons";
import { BookmarkButton } from "@/components/BookmarkButton";
import { useThemeSettings } from "@/components/ThemeProvider";
import { reportItemEvent } from "@/lib/client/item-events";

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
  const { settings } = useThemeSettings();
  const [item, setItem] = useState<Item | null>(null);
  const [loading, setLoading] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [error, setError] = useState("");
  // Guards the one-shot open signals against React StrictMode double effects.
  const openRecordedRef = useRef(false);

  useEffect(() => {
    if (status === "unauthenticated") {
      router.push("/auth/signin");
    }
  }, [status, router]);

  useEffect(() => {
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
          setItem({ ...parsed, contentHtml: parsed.teaserHtml ?? "" });
          setLoading(false);
          paintedFromCache = true;
        } catch {
          // Corrupt cache entry: fall through to the network path.
        }
        // 清除缓存，避免旧数据残留
        sessionStorage.removeItem(`feedwise_item_${id}`);
      }

      try {
        const res = await fetch(`/api/items/${id}`);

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
        setItem(data.item);
      } catch (error) {
        console.error("Failed to fetch item:", error);
        if (!paintedFromCache) {
          setError(t('reader.errorLoading') || "Failed to load article");
        }
      } finally {
        setLoading(false);
      }
    };

    if (session?.user) {
      fetchItem();
    }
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
      <nav className="fixed top-0 left-0 right-0 z-40 bg-theme-surface-transparent backdrop-blur-sm border-b border-theme px-6 py-4">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-4">
            <button
              onClick={() => router.push("/")}
              className="text-theme-secondary hover:text-theme-primary flex items-center gap-2"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
              </svg>
              {tCommon('back')}
            </button>
            <span className="text-theme-primary font-medium">{tNav('title')}</span>
          </div>
          <div className="flex items-center gap-4">
            <BookmarkButton bookmarked={item.bookmarked} onToggle={handleBookmark} />
            <RatingButtons rating={item.rating ?? null} onRate={handleRate} />
            <button
              onClick={() => setSettingsOpen(true)}
              className="px-4 py-2 text-sm text-accent hover:bg-accent/10 rounded-md transition-colors flex items-center gap-2"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 001.066 2.573c-.94-1.543.826-3.31 2.37-2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-1.066 2.573c.94-1.543-.826-3.31-2.37-2.37a1.724 1.724 0 00-1.065 2.573c.426-1.756-2.924-1.756-3.35 0a1.724 1.724 0 00-1.066 2.573c.94-1.543-.826-3.31-2.37-2.37a1.724 1.724 0 00-1.065 2.572c-.426 1.756 2.924 1.756 3.35 0a1.724 1.724 0 00-1.066-2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 001.065-2.572c1.756-.426 1.756-2.924 0-3.35a1.724 1.724 0 00-1.066 2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
              </svg>
              {t('reader.settings')}
            </button>
            <span className="text-theme-primary hidden sm:inline">
              {session.user.email}
            </span>
          </div>
        </div>
      </nav>

      <div
        className="pt-20"
        onClickCapture={(event) => {
          // ReaderContent owns the "在原网站查看" anchor. Rather than reaching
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
        />
      </div>

      <ReaderSettings
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
      />
    </>
  );
}
