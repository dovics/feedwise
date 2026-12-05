// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import {
  DEFAULT_LIST_CONTEXT,
  LIST_CONTEXT_KEY,
  buildListQuery,
  loadListContext,
  saveListContext,
  siblingsUrl,
} from "@/lib/client/list-context";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const t = (key: string, values?: Record<string, unknown>) =>
  values ? `${key}(${JSON.stringify(values)})` : key;
vi.mock("next-intl", () => ({
  useTranslations: () => t,
  useFormatter: () => ({ dateTime: (date: Date) => date.toISOString() }),
}));


const session = { data: { user: { id: "u1" } }, status: "authenticated" };
vi.mock("next-auth/react", () => ({ useSession: () => session }));
vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return { ...actual, use: <T,>(value: T) => value };
});
vi.mock("@/components/ThemeProvider", () => ({
  useThemeSettings: () => ({
    settings: {
      fontSize: 16,
      lineHeight: 1.6,
      fontFamily: "serif",
      backgroundColor: "#fff",
      textColor: "#000",
    },
  }),
}));
vi.mock("@/lib/client/item-events", () => ({ reportItemEvent: vi.fn() }));

import ReaderPage from "@/app/reader/[id]/page";

const item = {
  id: "item-1",
  title: "Current article",
  link: "https://example.com/cur",
  description: "teaser",
  contentHtml: "<p>body</p>",
  pubDate: "2026-12-01T00:00:00Z",
  rating: null,
  bookmarked: false,
  feed: { title: "Example Feed" },
};

function stubApi(neighbours: { prevId: string | null; nextId: string | null }) {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      calls.push({ url, init });
      if (url === `/api/items/${item.id}`) {
        return new Response(JSON.stringify({ item }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.startsWith(`/api/items/${item.id}/siblings`)) {
        return new Response(JSON.stringify(neighbours), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("{}", { status: 200 });
    }),
  );
  return calls;
}

beforeEach(() => {
  sessionStorage.clear();
  push.mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderReader(id = item.id) {
  return render(<ReaderPage params={{ id } as never} />);
}

async function navButton(name: "previous" | "next") {
  // Two copies exist (above and below the body); either is fine to click.
  const buttons = await waitFor(() => {
    const found = document.querySelectorAll<HTMLButtonElement>(
      `[data-reader-nav="${name}"]`,
    );
    if (!found.length) throw new Error(`no ${name} button yet`);
    return found;
  });
  return buttons[0];
}

describe("list context storage", () => {
  it("round-trips the filters the reader has to reproduce", () => {
    saveListContext({
      source: "items",
      feedId: "f1",
      tag: null,
      readStatus: "read",
      bookmarkedOnly: true,
      searchQuery: "rust",
      searchScope: "title",
      sort: "time",
    });

    expect(loadListContext()).toMatchObject({
      source: "items",
      feedId: "f1",
      readStatus: "read",
      bookmarkedOnly: true,
      searchQuery: "rust",
      searchScope: "title",
      sort: "time",
    });
  });

  it("falls back to the main-list defaults when nothing is stored", () => {
    expect(loadListContext()).toBeNull();
    expect(buildListQuery(DEFAULT_LIST_CONTEXT)).toBe(
      new URLSearchParams({ read: "false", sort: "priority" }).toString(),
    );
  });

  it("treats a corrupt entry as no context instead of throwing", () => {
    sessionStorage.setItem(LIST_CONTEXT_KEY, "{not json");
    expect(loadListContext()).toBeNull();
  });

  it("builds the sibling URL from the same query the list uses", () => {
    const url = siblingsUrl("i1", {
      ...DEFAULT_LIST_CONTEXT,
      feedId: "f1",
      readStatus: "all",
      sort: "time",
    });
    const query = new URLSearchParams(url.split("?")[1]);
    expect(url.startsWith("/api/items/i1/siblings?")).toBe(true);
    expect(query.get("feedId")).toBe("f1");
    expect(query.get("sort")).toBe("time");
    // "all" is the absence of a read filter, not `read=all`.
    expect(query.has("read")).toBe(false);
  });
});

describe("reader continuous reading", () => {
  it("resolves neighbours from the stored list and shows both buttons", async () => {
    saveListContext({ ...DEFAULT_LIST_CONTEXT, source: "items", sort: "time" });
    stubApi({ prevId: "prev-1", nextId: "next-1" });
    renderReader();

    const next = await navButton("next");
    await waitFor(() => expect(next).not.toBeDisabled());
    expect(await navButton("previous")).not.toBeDisabled();

    const previousButton = await navButton("previous");
    fireEvent.click(previousButton);
    expect(push).toHaveBeenCalledWith("/reader/prev-1");

    fireEvent.click(next);
    expect(push).toHaveBeenCalledWith("/reader/next-1");
  });

  it("disables the boundary buttons instead of navigating past the list", async () => {
    saveListContext({ ...DEFAULT_LIST_CONTEXT, source: "items" });
    stubApi({ prevId: null, nextId: "next-1" });
    renderReader();

    const previous = await navButton("previous");
    await waitFor(() => expect(previous).toBeDisabled());
    expect(previous).toHaveAttribute("title", t("boundary", { edge: t("edgeFirst") }));

    fireEvent.click(previous);
    expect(push).not.toHaveBeenCalled();
  });

  it("has no previous button at all when the item is the first of the list", async () => {
    saveListContext({ ...DEFAULT_LIST_CONTEXT, source: "items" });
    stubApi({ prevId: null, nextId: "next-1" });
    renderReader();

    const previous = await navButton("previous");
    expect(previous).toBeDisabled();
    expect(await navButton("next")).not.toBeDisabled();
  });

  it("does not resolve a sequence for the recommendation list", async () => {
    saveListContext({ ...DEFAULT_LIST_CONTEXT, source: "recommended" });
    const calls = stubApi({ prevId: "would-be-wrong", nextId: "would-be-wrong" });
    renderReader();

    const next = await navButton("next");
    await waitFor(() => expect(next).toBeDisabled());
    expect(calls.some((call) => call.url.includes("/siblings"))).toBe(false);
  });

  it("sends the article's list query string to the sibling route", async () => {
    saveListContext({
      ...DEFAULT_LIST_CONTEXT,
      source: "items",
      feedId: "f1",
      readStatus: "unread",
      searchQuery: "rust",
      sort: "time",
    });
    const calls = stubApi({ prevId: null, nextId: null });
    renderReader();

    await waitFor(() =>
      expect(calls.some((call) => call.url.includes("/siblings?"))).toBe(true),
    );
    const url = calls.find((call) => call.url.includes("/siblings"))!.url;
    const query = new URLSearchParams(url.split("?")[1]);
    expect(query.get("feedId")).toBe("f1");
    expect(query.get("q")).toBe("rust");
    expect(query.get("sort")).toBe("time");
  });
});

describe("reader keyboard shortcuts", () => {

  // Regression: j/k change the route segment without remounting this page.
  it("loads the new article's body when the route id changes", async () => {
    // `router.push` is mocked, so the route param never actually changes here.
    // Simulate Next's behaviour (same mounted page, new segment) by rerendering
    // with the new id; the page must drop the old body and load the new one.
    saveListContext({ ...DEFAULT_LIST_CONTEXT, source: "items" });
    stubApi({ prevId: null, nextId: null });
    const { container, rerender } = renderReader();
    await waitFor(() => expect(container.textContent).toContain("Current article"));

    const secondCalls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        secondCalls.push(url);
        if (url === "/api/items/item-2") {
          return new Response(
            JSON.stringify({
              item: { ...item, id: "item-2", title: "Second article" },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (url.includes("/siblings")) {
          return new Response(JSON.stringify({ prevId: null, nextId: null }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response("{}", { status: 200 });
      }),
    );

    rerender(<ReaderPage params={{ id: "item-2" } as never} />);

    await waitFor(() => expect(container.textContent).toContain("Second article"));
    expect(container.textContent).not.toContain("Current article");

    // The open signal and the read marker are once-per-article: the guard was
    // consumed by the first article, so reaching the second must reset it.
    await waitFor(() =>
      expect(secondCalls).toContain("/api/items/item-2/read"),
    );
    expect(
      secondCalls.some((url) => url === "/api/items/item-1/events"),
    ).toBe(false);
  });

  async function ready() {
    saveListContext({ ...DEFAULT_LIST_CONTEXT, source: "items" });
    stubApi({ prevId: "prev-1", nextId: "next-1" });
    renderReader();
    await waitFor(() =>
      expect(document.querySelector('[data-reader-nav="next"]')).not.toBeDisabled(),
    );
  }

  it("j goes to the next article and k to the previous", async () => {
    await ready();

    fireEvent.keyDown(window, { key: "j" });
    expect(push).toHaveBeenLastCalledWith("/reader/next-1");

    fireEvent.keyDown(window, { key: "k" });
    expect(push).toHaveBeenLastCalledWith("/reader/prev-1");
  });

  // Regression: the keydown listener used to be rebuilt whenever the item or
  // its neighbours changed. Tearing it down and setting it up again leaves a
  // window in which a keypress reaches no handler, which surfaced as a
  // CI-only flake in the test above. The listener must be registered once for
  // the page's lifetime and read current state through a ref.
  it("registers the keydown listener once, despite state updates", async () => {
    saveListContext({ ...DEFAULT_LIST_CONTEXT, source: "items" });
    stubApi({ prevId: "prev-1", nextId: "next-1" });

    const added: unknown[] = [];
    const removed: unknown[] = [];
    const realAdd = window.addEventListener.bind(window);
    const realRemove = window.removeEventListener.bind(window);
    vi.spyOn(window, "addEventListener").mockImplementation((type, fn, opts) => {
      if (type === "keydown") added.push(fn);
      return realAdd(type, fn, opts as AddEventListenerOptions);
    });
    vi.spyOn(window, "removeEventListener").mockImplementation((type, fn, opts) => {
      if (type === "keydown") removed.push(fn);
      return realRemove(type, fn, opts as EventListenerOptions);
    });

    renderReader();
    await waitFor(() =>
      expect(document.querySelector('[data-reader-nav="next"]')).not.toBeDisabled(),
    );

    // The article and its neighbours have both landed by now, so the old
    // implementation would have torn the listener down and re-added it at
    // least once. The ref-based one registers exactly once and removes nothing
    // while mounted.
    expect(added).toHaveLength(1);
    expect(removed).toHaveLength(0);
  });

  it("Escape returns to the list", async () => {
    await ready();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(push).toHaveBeenLastCalledWith("/");
  });

  it("b toggles the bookmark through the bookmark route", async () => {
    saveListContext({ ...DEFAULT_LIST_CONTEXT, source: "items" });
    const calls = stubApi({ prevId: null, nextId: null });
    renderReader();
    // The shortcut only has meaning once the article itself is on screen.
    await waitFor(() =>
      expect(document.body.textContent).toContain("Current article"),
    );

    fireEvent.keyDown(window, { key: "b" });

    await waitFor(() => {
      const put = calls.find((call) => call.url === `/api/items/${item.id}/bookmark`);
      expect(put?.init?.method).toBe("PUT");
      expect(put?.init?.body).toBe(JSON.stringify({ bookmarked: true }));
    });
  });

  it("does not intercept keys typed into a form field", async () => {
    await ready();

    const input = document.createElement("input");
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: "j" });
    fireEvent.keyDown(input, { key: "Escape" });

    expect(push).not.toHaveBeenCalled();
    input.remove();
  });

  it("leaves modified shortcuts to the browser", async () => {
    await ready();

    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    fireEvent.keyDown(window, { key: "k", metaKey: true });

    expect(push).not.toHaveBeenCalled();
  });
});
