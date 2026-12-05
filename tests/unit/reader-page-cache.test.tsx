// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";

const item = {
  id: "item-1",
  title: "Cached article",
  link: "https://example.com/cached",
  description: "<p>feed teaser</p>",
  contentHtml: "<p>fetched <strong>body</strong></p>",
  teaserHtml: "<p>cached <em>teaser</em></p>",
  pubDate: "2026-12-01T00:00:00Z",
  rating: null,
  feed: { title: "Example Feed" },
};

// A stable function identity matters: the page's load effect depends on `t`,
// and a fresh closure per render would re-run the effect forever.
const t = (key: string) => key;
vi.mock("next-intl", () => ({
  useTranslations: () => t,
  useFormatter: () => ({
    dateTime: (date: Date) => date.toISOString(),
  }),
}));
// Stable identities for the same reason: the load effect depends on both.
const session = { data: { user: { id: "u1" } }, status: "authenticated" };
vi.mock("next-auth/react", () => ({ useSession: () => session }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
// `use(params)` in a client component needs React's server-component plumbing,
// which jsdom has no Suspense boundary for. The component only wants the
// resolved value, so hand it to `use` directly.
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

import ReaderPage from "@/app/reader/[id]/page";

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("reader page caching", () => {
  it("paints the cached teaser immediately, then fills the fetched body from the API", async () => {
    sessionStorage.setItem(
      `feedwise_item_${item.id}`,
      JSON.stringify({ ...item, contentHtml: undefined }),
    );
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ item }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { container } = render(
      <ReaderPage params={{ id: item.id } as never} />,
    );

    // The list cache carries only a sanitized teaser, so the detail route is
    // always consulted to get the article body.
    await waitFor(() => {
      expect(container.querySelector("strong")?.textContent).toBe("body");
    });
    expect(fetchMock).toHaveBeenCalledWith(`/api/items/${item.id}`);
    expect(sessionStorage.getItem(`feedwise_item_${item.id}`)).toBeNull();
  });

  it("shows the cached teaser while the detail request is in flight", async () => {
    sessionStorage.setItem(
      `feedwise_item_${item.id}`,
      JSON.stringify({ ...item, contentHtml: undefined, teaserHtml: "<p>cached <em>teaser</em></p>" }),
    );
    // A request that never settles proves the first paint came from the cache.
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));

    const { container } = render(
      <ReaderPage params={{ id: item.id } as never} />,
    );

    await waitFor(() => {
      expect(container.querySelector("em")?.textContent).toBe("teaser");
    });
  });

  it("falls back to the description teaser when the API item has no fetched body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({ item: { ...item, contentHtml: "<p>feed teaser</p>" } }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      ),
    );

    const { container } = render(
      <ReaderPage params={{ id: item.id } as never} />,
    );

    await waitFor(() => {
      expect(container.textContent).toContain("feed teaser");
    });
  });
});
