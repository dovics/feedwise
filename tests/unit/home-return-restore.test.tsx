// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";

const stableRouter = { push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() };
const stableSession = { data: { user: { id: "u1" } }, status: "authenticated" as const };

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock("next-auth/react", () => ({ useSession: () => stableSession }));
vi.mock("next/navigation", () => ({ useRouter: () => stableRouter }));
vi.mock("@/components/UserMenu", () => ({ UserMenu: () => null }));
vi.mock("@/components/Sidebar", () => ({ Sidebar: () => null }));
vi.mock("@/components/FilterTabs", () => ({ FilterTabs: () => null }));
vi.mock("@/components/SearchBox", () => ({ SearchBox: () => null }));
vi.mock("@/components/SortToggle", () => ({ SortToggle: () => null }));
vi.mock("@/components/DailySummary", () => ({ DailySummary: () => null }));

const listProps = vi.hoisted(() => ({
  items: [] as Array<{ id: string; read: boolean }>,
}));

vi.mock("@/components/ItemList", () => ({
  ItemList: (props: { items: Array<{ id: string; read: boolean }> }) => {
    listProps.items = props.items;
    return null;
  },
}));

import { HomePage } from "@/components/HomePage";
import {
  LIST_CONTEXT_KEY,
  DEFAULT_LIST_CONTEXT,
  type StoredListContext,
} from "@/lib/client/list-context";

const HOME_STATE_KEY = "feedwise_home_state";

function item(id: string, read: boolean) {
  return {
    id,
    title: `Title ${id}`,
    link: `https://example.com/${id}`,
    description: "",
    pubDate: "2026-12-01T00:00:00Z",
    read,
    rating: null,
    feed: { id: "f1", title: "Feed", tags: [] },
  };
}

function stubFetch(read: boolean) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      calls.push(url);
      if (url.startsWith("/api/items?")) {
        return new Response(
          JSON.stringify({ items: [item("i1", read), item("i2", false)], hasMore: false }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }),
  );
  return calls;
}

function seedReturningState(context: Partial<StoredListContext>) {
  // The snapshot still holds the pre-read copy — this is exactly the stale
  // data the bug rendered.
  sessionStorage.setItem(
    HOME_STATE_KEY,
    JSON.stringify({ scrollPosition: 0, items: [item("i1", false), item("i2", false)] }),
  );
  sessionStorage.setItem(
    LIST_CONTEXT_KEY,
    JSON.stringify({ ...DEFAULT_LIST_CONTEXT, source: "items", ...context }),
  );
}

beforeEach(() => {
  sessionStorage.clear();
  listProps.items = [];
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("HomePage return from the reader", () => {
  it("re-queries page 1 and replaces the stale snapshot with server rows", async () => {
    const calls = stubFetch(true);
    seedReturningState({});

    render(<HomePage />);

    await waitFor(() => expect(listProps.items).toHaveLength(2));
    // The server result wins: the article read in the reader is now read.
    expect(listProps.items.find((row) => row.id === "i1")?.read).toBe(true);

    const listCalls = calls.filter((url) => url.startsWith("/api/items?"));
    expect(listCalls).toHaveLength(1);
    expect(listCalls[0]).toContain("page=1");
  });

  it("carries the filters saved in the list context into the refetch", async () => {
    const calls = stubFetch(false);
    seedReturningState({
      feedId: "f1",
      readStatus: "all",
      bookmarkedOnly: true,
      searchQuery: "rust",
      searchScope: "title",
      sort: "time",
    });

    render(<HomePage />);

    await waitFor(() => expect(calls.some((url) => url.startsWith("/api/items?"))).toBe(true));
    const listUrl = calls.find((url) => url.startsWith("/api/items?")) as string;
    expect(listUrl).toContain("feedId=f1");
    expect(listUrl).toContain("bookmarked=true");
    expect(listUrl).toContain("q=rust");
    expect(listUrl).toContain("scope=title");
    expect(listUrl).toContain("sort=time");
    expect(listUrl).not.toContain("read=");
  });

  it("keeps rendering the snapshot when the refetch fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.startsWith("/api/items?")) {
          throw new Error("offline");
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );
    seedReturningState({});

    render(<HomePage />);

    await waitFor(() => expect(listProps.items).toHaveLength(2));
    expect(listProps.items.map((row) => row.id)).toEqual(["i1", "i2"]);
  });

  it("consumes the snapshot so a later mount starts from the server", async () => {
    stubFetch(false);
    seedReturningState({});

    const first = render(<HomePage />);
    await waitFor(() => expect(listProps.items).toHaveLength(2));
    expect(sessionStorage.getItem(HOME_STATE_KEY)).toBeNull();
    first.unmount();

    listProps.items = [];
    stubFetch(false);
    render(<HomePage />);
    await waitFor(() => expect(listProps.items).toHaveLength(2));
    expect(listProps.items.map((row) => row.id)).toEqual(["i1", "i2"]);
  });
});
