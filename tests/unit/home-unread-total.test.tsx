// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";

const stableRouter = { push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() };
const stableSession = { data: { user: { id: "u1" } }, status: "authenticated" as const };

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${JSON.stringify(values)}` : key,
}));
vi.mock("next-auth/react", () => ({ useSession: () => stableSession }));
vi.mock("next/navigation", () => ({ useRouter: () => stableRouter }));
vi.mock("@/components/UserMenu", () => ({ UserMenu: () => null }));
vi.mock("@/components/FilterTabs", () => ({ FilterTabs: () => null }));
vi.mock("@/components/SearchBox", () => ({ SearchBox: () => null }));
vi.mock("@/components/SortToggle", () => ({ SortToggle: () => null }));
vi.mock("@/components/DailySummary", () => ({ DailySummary: () => null }));
vi.mock("@/components/WorkerStatusBanner", () => ({ WorkerStatusBanner: () => null }));

const listProps = vi.hoisted(() => ({
  onMarkAsRead: undefined as undefined | ((itemId: string, source: "open" | "dismiss") => void),
}));

vi.mock("@/components/ItemList", () => ({
  ItemList: (props: {
    onMarkAsRead?: (itemId: string, source: "open" | "dismiss") => void;
  }) => {
    listProps.onMarkAsRead = props.onMarkAsRead;
    return null;
  },
}));

const sidebarProps = vi.hoisted(() => ({
  selectFeed: undefined as undefined | ((feedId: string | null) => void),
  selectTag: undefined as undefined | ((tag: string | null) => void),
  reportCounts: undefined as
    | undefined
    | ((counts: {
        total: number;
        byFeed: Record<string, number>;
        byTag: Record<string, number>;
      }) => void),
  refreshSignal: 0,
}));

vi.mock("@/components/Sidebar", () => ({
  Sidebar: (props: {
    onFeedSelect?: (feedId: string | null) => void;
    onTagSelect?: (tag: string | null) => void;
    onUnreadCountsChange?: (counts: {
      total: number;
      byFeed: Record<string, number>;
      byTag: Record<string, number>;
    }) => void;
    refreshSignal?: number;
  }) => {
    sidebarProps.selectFeed = props.onFeedSelect;
    sidebarProps.selectTag = props.onTagSelect;
    sidebarProps.reportCounts = props.onUnreadCountsChange;
    sidebarProps.refreshSignal = props.refreshSignal ?? 0;
    return null;
  },
}));

import { HomePage } from "@/components/HomePage";

const counts = {
  total: 9,
  byFeed: { f1: 5, f2: 4 },
  byTag: { tech: 6, news: 3 },
};

function stubFetch() {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      calls.push(url);
      if (url.startsWith("/api/items?")) {
        return new Response(JSON.stringify({ items: [], hasMore: false }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }),
  );
  return calls;
}

beforeEach(() => {
  sessionStorage.clear();
  listProps.onMarkAsRead = undefined;
  sidebarProps.refreshSignal = 0;
  sidebarProps.reportCounts = undefined;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("HomePage unread total", () => {
  it("shows the total unread count reported by the sidebar", async () => {
    stubFetch();
    render(<HomePage />);
    await waitFor(() => expect(sidebarProps.reportCounts).toBeDefined());

    await act(async () => {
      sidebarProps.reportCounts?.(counts);
    });

    expect(screen.getByText(/items\.unreadTotal/)).toHaveTextContent("9");
  });

  it("shows the selected feed's unread count and the selected tag's count", async () => {
    stubFetch();
    render(<HomePage />);
    await waitFor(() => expect(sidebarProps.reportCounts).toBeDefined());
    await act(async () => {
      sidebarProps.reportCounts?.(counts);
    });

    await act(async () => sidebarProps.selectFeed?.("f1"));
    expect(screen.getByText(/items\.unreadTotal/)).toHaveTextContent("5");

    await act(async () => sidebarProps.selectTag?.("tech"));
    expect(screen.getByText(/items\.unreadTotal/)).toHaveTextContent("6");
  });

  it("hides the total when the current filter has nothing unread", async () => {
    stubFetch();
    render(<HomePage />);
    await waitFor(() => expect(sidebarProps.reportCounts).toBeDefined());

    await act(async () => {
      sidebarProps.reportCounts?.({ total: 0, byFeed: {}, byTag: {} });
    });

    expect(screen.queryByText(/items\.unreadTotal/)).toBeNull();
  });

  it("bumps the sidebar refresh signal after an item is marked read", async () => {
    stubFetch();
    render(<HomePage />);
    await waitFor(() => expect(listProps.onMarkAsRead).toBeDefined());
    expect(sidebarProps.refreshSignal).toBe(0);

    await act(async () => {
      listProps.onMarkAsRead?.("i0", "open");
    });

    await waitFor(() => expect(sidebarProps.refreshSignal).toBe(1));
  });
});
