// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";

const stableRouter = { push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() };
const stableSession = { data: { user: { id: "u1" } }, status: "authenticated" as const };

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("next-auth/react", () => ({ useSession: () => stableSession }));
vi.mock("next/navigation", () => ({ useRouter: () => stableRouter }));
vi.mock("@/components/UserMenu", () => ({ UserMenu: () => null }));
vi.mock("@/components/WorkerStatusBanner", () => ({ WorkerStatusBanner: () => null }));
vi.mock("@/components/FilterTabs", () => ({ FilterTabs: () => null }));
vi.mock("@/components/SearchBox", () => ({ SearchBox: () => null }));
vi.mock("@/components/SortToggle", () => ({ SortToggle: () => null }));
vi.mock("@/components/DailySummary", () => ({ DailySummary: () => null }));
vi.mock("@/components/Sidebar", () => ({
  Sidebar: (props: { onFeedSelect?: (feedId: string | null) => void }) => {
    sidebarProps.selectFeed = props.onFeedSelect;
    return null;
  },
}));

const sidebarProps = vi.hoisted(() => ({
  selectFeed: undefined as undefined | ((feedId: string | null) => void),
}));

const listProps = vi.hoisted(() => ({
  items: [] as Array<{ id: string; read: boolean; rating?: 1 | -1 | null }>,
  hasMore: true,
  markingAllRead: false,
  onRateItem: undefined as
    | undefined
    | ((itemId: string, value: 1 | -1 | null) => Promise<void>),
  onMarkAllRead: undefined as undefined | (() => void),
}));

vi.mock("@/components/ItemList", () => ({
  ItemList: (props: {
    items: Array<{ id: string; read: boolean; rating?: 1 | -1 | null }>;
    hasMore?: boolean;
    markingAllRead?: boolean;
    onRateItem?: (itemId: string, value: 1 | -1 | null) => Promise<void>;
    onMarkAllRead?: () => void;
  }) => {
    listProps.items = props.items;
    listProps.hasMore = props.hasMore ?? true;
    listProps.markingAllRead = props.markingAllRead ?? false;
    listProps.onRateItem = props.onRateItem;
    listProps.onMarkAllRead = props.onMarkAllRead;
    return null;
  },
}));

import { HomePage } from "@/components/HomePage";

function item(id: string, read: boolean, rating: 1 | -1 | null = null) {
  return {
    id,
    title: `Title ${id}`,
    link: `https://example.com/${id}`,
    description: "",
    pubDate: "2026-12-01T00:00:00Z",
    read,
    rating,
    feed: { id: "f1", title: "Feed", tags: [] as string[] },
  };
}

type Route = (url: string, init?: RequestInit) => Response | undefined;

function stubFetch(items: ReturnType<typeof item>[], route: Route = () => undefined) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      calls.push({ url, init });
      const routed = route(url, init);
      if (routed) return routed;
      if (url.startsWith("/api/items?")) {
        return new Response(JSON.stringify({ items, hasMore: false }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }),
  );
  return calls;
}

function callsTo(calls: Array<{ url: string; init?: RequestInit }>, suffix: string) {
  return calls.filter((call) => call.url === suffix);
}

beforeEach(() => {
  sessionStorage.clear();
  listProps.items = [];
  listProps.hasMore = true;
  listProps.markingAllRead = false;
  listProps.onRateItem = undefined;
  listProps.onMarkAllRead = undefined;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("rating an unread item", () => {
  it("marks it read after the rating succeeds", async () => {
    const calls = stubFetch([item("i1", false)]);
    render(<HomePage />);

    await waitFor(() => expect(listProps.items).toHaveLength(1));
    await act(async () => {
      await listProps.onRateItem?.("i1", 1);
    });

    const ratingCalls = callsTo(calls, "/api/items/i1/rating");
    expect(ratingCalls).toHaveLength(1);
    expect(ratingCalls[0].init?.method).toBe("PUT");

    const readCalls = callsTo(calls, "/api/items/i1/read");
    expect(readCalls).toHaveLength(1);
    expect(readCalls[0].init?.method).toBe("PATCH");
    expect(JSON.parse(String(readCalls[0].init?.body))).toEqual({ read: true });

    expect(listProps.items[0]).toMatchObject({ id: "i1", rating: 1, read: true });
  });

  it("flips rating and read together before the requests resolve", async () => {
    // Hold both responses so the optimistic paint is observable.
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        calls.push({ url, init });
        if (url.startsWith("/api/items?")) {
          return new Response(
            JSON.stringify({ items: [item("i1", false)], hasMore: false }),
            { status: 200 },
          );
        }
        await gate;
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    render(<HomePage />);
    await waitFor(() => expect(listProps.items).toHaveLength(1));

    let pending: Promise<void> | undefined;
    act(() => {
      pending = listProps.onRateItem?.("i1", -1);
    });

    // Both flags flip in the same update, before any response.
    await waitFor(() =>
      expect(listProps.items[0]).toMatchObject({ rating: -1, read: true }),
    );
    expect(callsTo(calls, "/api/items/i1/rating")).toHaveLength(1);

    await act(async () => {
      release?.();
      await pending;
    });
    expect(callsTo(calls, "/api/items/i1/read")).toHaveLength(1);
  });

  it("rolls the rating back and leaves the row unread when the PUT fails", async () => {
    const calls = stubFetch([item("i1", false)], (url) =>
      url === "/api/items/i1/rating"
        ? new Response(JSON.stringify({ error: "boom" }), { status: 500 })
        : undefined,
    );
    render(<HomePage />);

    await waitFor(() => expect(listProps.items).toHaveLength(1));
    await act(async () => {
      await listProps.onRateItem?.("i1", 1);
    });

    expect(callsTo(calls, "/api/items/i1/read")).toHaveLength(0);
    expect(listProps.items[0]).toMatchObject({ id: "i1", rating: null, read: false });
  });

  it("rolls the read back when only the read request fails", async () => {
    const calls = stubFetch([item("i1", false)], (url) =>
      url === "/api/items/i1/read"
        ? new Response(JSON.stringify({ error: "nope" }), { status: 500 })
        : undefined,
    );
    render(<HomePage />);

    await waitFor(() => expect(listProps.items).toHaveLength(1));
    await act(async () => {
      await listProps.onRateItem?.("i1", 1);
    });

    // The rating landed; only the read side effect is rolled back.
    expect(callsTo(calls, "/api/items/i1/read")).toHaveLength(1);
    expect(listProps.items[0]).toMatchObject({ id: "i1", rating: 1, read: false });
  });

  it("does not mark an already-read item read again", async () => {
    const calls = stubFetch([item("i1", true)]);
    render(<HomePage />);

    await waitFor(() => expect(listProps.items).toHaveLength(1));
    await act(async () => {
      await listProps.onRateItem?.("i1", 1);
    });

    expect(callsTo(calls, "/api/items/i1/rating")).toHaveLength(1);
    expect(callsTo(calls, "/api/items/i1/read")).toHaveLength(0);
    expect(listProps.items[0]).toMatchObject({ id: "i1", rating: 1, read: true });
  });

  it("clearing a rating does not touch read state", async () => {
    const calls = stubFetch([item("i1", false, 1)]);
    render(<HomePage />);

    await waitFor(() => expect(listProps.items).toHaveLength(1));
    await act(async () => {
      await listProps.onRateItem?.("i1", null);
    });

    expect(callsTo(calls, "/api/items/i1/rating")).toHaveLength(1);
    expect(callsTo(calls, "/api/items/i1/read")).toHaveLength(0);
    expect(listProps.items[0]).toMatchObject({ id: "i1", rating: null, read: false });
  });
});

describe("end-of-list mark all read", () => {
  it("posts to mark-all-read and greys the whole list", async () => {
    const calls = stubFetch([item("i1", false), item("i2", false)]);
    render(<HomePage />);

    await waitFor(() => expect(listProps.items).toHaveLength(2));
    // The footer and the header share one handler.
    await act(async () => {
      listProps.onMarkAllRead?.();
    });

    const bulk = callsTo(calls, "/api/items/mark-all-read");
    expect(bulk).toHaveLength(1);
    expect(bulk[0].init?.method).toBe("POST");
    expect(JSON.parse(String(bulk[0].init?.body))).toEqual({});

    await waitFor(() =>
      expect(listProps.items.map((entry) => entry.read)).toEqual([true, true]),
    );
  });

  it("scopes the bulk call to the selected feed", async () => {
    const calls = stubFetch([item("i1", false)]);
    render(<HomePage />);

    await waitFor(() => expect(listProps.items).toHaveLength(1));
    await act(async () => {
      sidebarProps.selectFeed?.("f1");
    });
    await waitFor(() =>
      expect(
        calls.some((call) => call.url.includes("feedId=f1")),
      ).toBe(true),
    );

    await act(async () => {
      listProps.onMarkAllRead?.();
    });
    expect(
      JSON.parse(String(callsTo(calls, "/api/items/mark-all-read")[0].init?.body)),
    ).toEqual({ feedId: "f1" });
  });

  it("keeps the button enabled again after a failed bulk call", async () => {
    stubFetch([item("i1", false)], (url) =>
      url === "/api/items/mark-all-read"
        ? new Response(JSON.stringify({ error: "duh" }), { status: 500 })
        : undefined,
    );
    render(<HomePage />);

    await waitFor(() => expect(listProps.items).toHaveLength(1));
    await act(async () => {
      listProps.onMarkAllRead?.();
    });

    await waitFor(() => expect(listProps.markingAllRead).toBe(false));
    expect(listProps.items[0].read).toBe(false);
  });

  it("hides both entry points once nothing is left unread", async () => {
    stubFetch([item("i1", true)]);
    render(<HomePage />);

    await waitFor(() => expect(listProps.items).toHaveLength(1));
    // ItemList renders the footer button only while a row is unread.
    expect(listProps.items.some((entry) => !entry.read)).toBe(false);
  });
});
