// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";

const stableRouter = { push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() };
const stableSession = { data: { user: { id: "u1" } }, status: "authenticated" as const };

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: { count?: number }) =>
    values?.count === undefined ? key : `${key}:${values.count}`,
}));
vi.mock("next-auth/react", () => ({ useSession: () => stableSession }));
vi.mock("next/navigation", () => ({ useRouter: () => stableRouter }));
vi.mock("@/components/UserMenu", () => ({ UserMenu: () => null }));
vi.mock("@/components/WorkerStatusBanner", () => ({ WorkerStatusBanner: () => null }));
vi.mock("@/components/FilterTabs", () => ({ FilterTabs: () => null }));
vi.mock("@/components/SearchBox", () => ({ SearchBox: () => null }));
vi.mock("@/components/SortToggle", () => ({ SortToggle: () => null }));
vi.mock("@/components/DailySummary", () => ({ DailySummary: () => null }));

const sidebarProps = vi.hoisted(() => ({
  selectFeed: undefined as undefined | ((feedId: string | null) => void),
  selectTag: undefined as undefined | ((tag: string | null) => void),
}));

vi.mock("@/components/Sidebar", () => ({
  Sidebar: (props: {
    onFeedSelect?: (feedId: string | null) => void;
    onTagSelect?: (tag: string | null) => void;
  }) => {
    sidebarProps.selectFeed = props.onFeedSelect;
    sidebarProps.selectTag = props.onTagSelect;
    return null;
  },
}));

const listProps = vi.hoisted(() => ({
  items: [] as Array<{ id: string; read: boolean }>,
  markingReadAboveId: null as string | null,
  onMarkReadAbove: undefined as undefined | ((itemId: string) => Promise<void>),
  onMarkAllRead: undefined as undefined | (() => void),
}));

vi.mock("@/components/ItemList", () => ({
  ItemList: (props: {
    items: Array<{ id: string; read: boolean }>;
    markingReadAboveId?: string | null;
    onMarkReadAbove?: (itemId: string) => Promise<void>;
    onMarkAllRead?: () => void;
  }) => {
    listProps.items = props.items;
    listProps.markingReadAboveId = props.markingReadAboveId ?? null;
    listProps.onMarkReadAbove = props.onMarkReadAbove;
    listProps.onMarkAllRead = props.onMarkAllRead;
    return null;
  },
}));

import { HomePage } from "@/components/HomePage";

function item(id: string, read: boolean) {
  return {
    id,
    title: `Title ${id}`,
    link: `https://example.com/${id}`,
    description: "",
    pubDate: "2026-12-01T00:00:00Z",
    read,
    rating: null,
    feed: { id: "f1", title: "Feed", tags: [] as string[] },
  };
}

type Call = { url: string; init?: RequestInit };

function stubFetch(items: ReturnType<typeof item>[], route: (call: Call) => Response | undefined = () => undefined) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const call = { url, init };
      calls.push(call);
      const routed = route(call);
      if (routed) return routed;
      if (url.startsWith("/api/items?")) {
        return new Response(JSON.stringify({ items, hasMore: false }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }),
  );
  return calls;
}

function callsTo(calls: Call[], url: string) {
  return calls.filter((call) => call.url === url);
}

beforeEach(() => {
  sessionStorage.clear();
  listProps.items = [];
  listProps.markingReadAboveId = null;
  listProps.onMarkReadAbove = undefined;
  listProps.onMarkAllRead = undefined;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function renderList(items: ReturnType<typeof item>[]) {
  render(<HomePage />);
  await waitFor(() => expect(listProps.items).toHaveLength(items.length));
}

describe("mark above read", () => {
  it("sends only the cursor and the current filters, never an id list", async () => {
    const calls = stubFetch([item("i1", false), item("i2", false), item("i3", false)]);
    await renderList([item("i1", false), item("i2", false), item("i3", false)]);

    await act(async () => {
      listProps.onMarkReadAbove?.("i2");
    });

    const posts = callsTo(calls, "/api/items/mark-read-above");
    expect(posts).toHaveLength(1);
    expect(posts[0].init?.method).toBe("POST");
    const body = JSON.parse(String(posts[0].init?.body)) as Record<string, unknown>;
    expect(body.beforeItemId).toBe("i2");
    expect(body.sort).toBe("priority");
    // The whole point of the endpoint: the client names a cursor, the server
    // derives the rows. Any id array here would re-introduce the ordering
    // drift the design avoids.
    expect(body).not.toHaveProperty("ids");
    expect(body).not.toHaveProperty("itemIds");
  });

  it("carries the tag scope and sort the list is showing", async () => {
    const calls = stubFetch([item("i1", false), item("i2", false)]);
    await renderList([item("i1", false), item("i2", false)]);

    await act(async () => {
      sidebarProps.selectTag?.("tech");
    });
    await waitFor(() => expect(calls.some((call) => call.url.includes("tag=tech"))).toBe(true));

    await act(async () => {
      listProps.onMarkReadAbove?.("i2");
    });

    expect(
      JSON.parse(String(callsTo(calls, "/api/items/mark-read-above")[0].init?.body)),
    ).toMatchObject({ beforeItemId: "i2", tag: "tech", sort: "priority" });
  });

  it("marks only the rows above the cursor read", async () => {
    const items = [item("i1", false), item("i2", false), item("i3", false)];
    stubFetch(items);
    await renderList(items);

    await act(async () => {
      listProps.onMarkReadAbove?.("i2");
    });

    await waitFor(() =>
      expect(listProps.items.map((entry) => entry.read)).toEqual([true, false, false]),
    );
  });

  it("leaves already-read rows above alone and does not touch rows below", async () => {
    const items = [item("i1", true), item("i2", false), item("i3", false)];
    stubFetch(items);
    await renderList(items);

    await act(async () => {
      listProps.onMarkReadAbove?.("i3");
    });

    await waitFor(() =>
      // i1 was read already; i2 flips; i3 (the cursor) stays.
      expect(listProps.items.map((entry) => entry.read)).toEqual([true, true, false]),
    );
  });

  it("rolls back only the rows it optimistically changed when the write fails", async () => {
    const items = [item("i1", false), item("i2", false), item("i3", false)];
    stubFetch(items, ({ url }) =>
      url === "/api/items/mark-read-above"
        ? new Response(JSON.stringify({ error: "nope" }), { status: 500 })
        : undefined,
    );
    await renderList(items);

    await act(async () => {
      listProps.onMarkReadAbove?.("i2");
    });

    await waitFor(() =>
      expect(listProps.items.map((entry) => entry.read)).toEqual([false, false, false]),
    );
    await waitFor(() => expect(listProps.markingReadAboveId).toBeNull());
  });

  it("ignores a second tap while its request is in flight", async () => {
    const items = [item("i1", false), item("i2", false), item("i3", false)];
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls: Call[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        calls.push({ url, init });
        if (url === "/api/items/mark-read-above") {
          await gate;
          return new Response(JSON.stringify({ count: 1 }), { status: 200 });
        }
        if (url.startsWith("/api/items?")) {
          return new Response(JSON.stringify({ items, hasMore: false }), { status: 200 });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );
    await renderList(items);

    // Start the first request and let its state updates flush; then a second
    // call on another row must be a no-op because the first is still pending.
    let first: Promise<void> = Promise.resolve();
    await act(async () => {
      first = listProps.onMarkReadAbove?.("i2") ?? Promise.resolve();
    });
    expect(listProps.markingReadAboveId).toBe("i2");
    expect(listProps.items.map((entry) => entry.read)).toEqual([true, false, false]);

    await act(async () => {
      await listProps.onMarkReadAbove?.("i3");
    });
    expect(callsTo(calls, "/api/items/mark-read-above")).toHaveLength(1);

    release?.();
    await act(async () => {
      await first;
    });
    await waitFor(() => expect(listProps.markingReadAboveId).toBeNull());
  });
});
