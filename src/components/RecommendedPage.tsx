"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { UserMenu } from "@/components/UserMenu";
import { Sidebar } from "@/components/Sidebar";
import { ItemList } from "@/components/ItemList";
import { useBookmarkToggle } from "@/lib/client/bookmark";
import {
  DEFAULT_LIST_CONTEXT,
  saveListContext,
} from "@/lib/client/list-context";
import { Item } from "@/types/item";

interface RecommendedResponse {
  items: Item[];
  coldStart: boolean;
  hasMore: boolean;
}

export function RecommendedPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const t = useTranslations();
  const tHome = useTranslations("home");
  const tRecommended = useTranslations("recommended");

  const [items, setItems] = useState<Item[]>([]);
  const [coldStart, setColdStart] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const fetchRecommended = useCallback(async () => {
    try {
      setError(null);
      const res = await fetch("/api/items/recommended");
      const data = (await res.json()) as Partial<RecommendedResponse> & {
        error?: string;
      };

      if (!res.ok) {
        setError(data.error || "Failed to load recommendations");
        return;
      }

      setItems(data.items ?? []);
      setColdStart(Boolean(data.coldStart));
      // Recommended items are fetched a single page at a time; without this the
      // list would say "no more items" only because every page has fewer rows
      // than the server's limit.
      setHasMore(Boolean(data.hasMore));
    } catch (error) {
      console.error("Failed to fetch recommended items:", error);
      setError(tHome("items.networkError"));
    } finally {
      setLoading(false);
    }
  }, [tHome]);

  useEffect(() => {
    if (status === "unauthenticated") {
      router.push("/auth/signin");
    } else if (status === "authenticated") {
      void fetchRecommended();
    }
  }, [status, router, fetchRecommended]);

  const handleItemClick = useCallback((itemId: string) => {
    const item = items.find(i => i.id === itemId);
    if (item) {
      sessionStorage.setItem(`feedwise_item_${itemId}`, JSON.stringify(item));
    }

    // Recommendations are ordered by a scoring window, not by the list route's
    // query string, so the reader gets a context it knows not to walk. It
    // still overwrites any older main-list context, or the reader would follow
    // a sequence the user is no longer looking at.
    saveListContext({ ...DEFAULT_LIST_CONTEXT, source: "recommended" });
  }, [items]);

  const handleMarkAsRead = useCallback(async (
    itemId: string,
    source: "open" | "dismiss"
  ) => {
    try {
      const res = await fetch(`/api/items/${itemId}/read`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ read: true, source }),
      });

      if (!res.ok) {
        setError(tHome("items.markAsReadError"));
        return;
      }

      setItems(prevItems =>
        prevItems.map(item =>
          item.id === itemId ? { ...item, read: true } : item
        )
      );
    } catch (error) {
      console.error("Failed to mark item as read:", error);
      setError(tHome("items.networkError"));
    }
  }, [tHome]);

  const handleRateItem = useCallback(async (
    itemId: string,
    value: 1 | -1 | null
  ) => {
    const previousRating = items.find(item => item.id === itemId)?.rating ?? null;

    setItems(prevItems =>
      prevItems.map(item =>
        item.id === itemId ? { ...item, rating: value } : item
      )
    );

    try {
      const res = await fetch(`/api/items/${itemId}/rating`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value }),
      });

      if (!res.ok) {
        setItems(prevItems =>
          prevItems.map(item =>
            item.id === itemId ? { ...item, rating: previousRating } : item
          )
        );
        setError(tHome("items.ratingError"));
      }
    } catch (error) {
      console.error("Failed to rate item:", error);
      setItems(prevItems =>
        prevItems.map(item =>
          item.id === itemId ? { ...item, rating: previousRating } : item
        )
      );
      setError(tHome("items.networkError"));
    }
  }, [items, tHome]);

  const handleBookmarkItem = useBookmarkToggle(items, setItems, () =>
    setError(tHome("items.bookmarkError")),
  );

  if (status === "loading" || (status === "authenticated" && loading)) {
    return (
      <div
        className="min-h-screen flex items-center justify-center"
        role="status"
        aria-live="polite"
      >
        <div className="text-theme-secondary">{t("common.loading")}</div>
      </div>
    );
  }

  if (!session) {
    return null;
  }

  return (
    <div className="min-h-screen flex flex-col bg-theme-background">
      <a href="#main-content" className="skip-link focus-ring">
        跳转到主内容
      </a>

      <nav
        className="sticky top-0 z-50 bg-theme-surface-transparent backdrop-blur-sm border-b border-theme px-6 py-4"
        role="navigation"
        aria-label="Main navigation"
      >
        <div className="max-w-full flex items-center justify-between">
          <div className="flex items-center gap-4">
            <button
              onClick={() => setSidebarOpen(!sidebarOpen)}
              className="lg:hidden p-2 rounded-md hover:bg-theme-surface/50 text-theme-primary transition-colors focus-ring"
              aria-label={sidebarOpen ? "关闭侧边栏" : "打开侧边栏"}
              aria-expanded={sidebarOpen}
              aria-controls="sidebar"
            >
              <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
            <h1 className="text-2xl font-bold text-theme-primary text-wrap-balance">
              {tRecommended("title")}
            </h1>
            <Link
              href="/"
              className="text-sm font-medium text-accent hover:bg-accent/10 rounded-md px-3 py-1.5 transition-colors focus-ring"
            >
              ← {t("nav.home")}
            </Link>
          </div>
          <UserMenu />
        </div>
      </nav>

      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setSidebarOpen(false);
            }
          }}
          aria-hidden="true"
        />
      )}

      <div className="flex flex-1 relative">
        <aside
          id="sidebar"
          className={`fixed lg:fixed inset-y-0 left-0 z-40 w-80 max-w-[85vw] transform transition-transform duration-300 ease-in-out ${
            sidebarOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
          }`}
          role="complementary"
          aria-label="Sidebar"
        >
          <div className="h-full overflow-y-auto bg-theme-surface lg:bg-transparent p-4 pt-[calc(73px+16px)] lg:p-0 lg:pt-4">
            <div className="lg:sticky lg:top-[73px] lg:h-[calc(100vh-73px)] lg:overflow-y-auto lg:p-6 lg:border-r lg:border-theme lg:bg-theme-surface/50">
              <Sidebar
                onFeedSelect={() => {
                  setSidebarOpen(false);
                  router.push("/");
                }}
                onTagSelect={() => {
                  setSidebarOpen(false);
                  router.push("/");
                }}
                onItemsNeedRefresh={() => {
                  void fetchRecommended();
                }}
              />
            </div>
          </div>
        </aside>

        <main id="main-content" className="flex-1 lg:ml-80 min-w-0">
          <div className="max-w-5xl mx-auto px-6 py-8">
            {coldStart && (
              <div
                className="mb-4 px-4 py-3 rounded-md border border-theme bg-theme-surface text-sm text-theme-secondary"
                role="status"
              >
                {tRecommended("coldStart")}
              </div>
            )}

            {error && (
              <div
                className="mb-4 px-4 py-3 rounded-md border border-danger bg-danger-bg text-sm text-danger"
                role="alert"
              >
                {error}
              </div>
            )}

            <div className="bg-theme-surface rounded-lg shadow-theme border border-theme">
              <div className="px-6 py-4 border-b border-theme-subtle">
                <h2 className="text-xl font-semibold text-theme-primary text-wrap-balance">
                  {tRecommended("title")}
                </h2>
              </div>

              <ItemList
                items={items}
                selectedFeedId={null}
                feeds={[]}
                onItemClick={handleItemClick}
                onMarkAsRead={handleMarkAsRead}
                onRateItem={handleRateItem}
                onBookmarkItem={handleBookmarkItem}
                hasMore={hasMore}
              />
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
