// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";

const item = {
  id: "item-1",
  title: "Saved article",
  link: "https://example.com/saved",
  description: "feed teaser",
  contentHtml: "<p>body</p>",
  pubDate: "2026-12-01T00:00:00Z",
  rating: null,
  bookmarked: false,
  feed: { title: "Example Feed" },
};

const t = (key: string) => key;
vi.mock("next-intl", () => ({
  useTranslations: () => t,
  useFormatter: () => ({
    dateTime: (date: Date) => date.toISOString(),
  }),
}));
const session = { data: { user: { id: "u1" } }, status: "authenticated" };
vi.mock("next-auth/react", () => ({ useSession: () => session }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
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

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stubDetail(bookmarked: boolean) {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      calls.push({ url, init });
      if (url === `/api/items/${item.id}`) {
        return new Response(JSON.stringify({ item: { ...item, bookmarked } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("{}", { status: 200 });
    }),
  );
  return calls;
}

describe("reader bookmark toggle", () => {
  it("updates optimistically and PUTs the bookmark route", async () => {
    const calls = stubDetail(false);
    const { getByRole } = render(<ReaderPage params={{ id: item.id } as never} />);

    const button = await waitFor(() => getByRole("button", { name: "bookmark" }));
    expect(button).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(button);

    await waitFor(() => expect(button).toHaveAttribute("aria-pressed", "true"));
    const put = calls.find((call) => call.url === `/api/items/${item.id}/bookmark`);
    expect(put?.init?.method).toBe("PUT");
    expect(put?.init?.body).toBe(JSON.stringify({ bookmarked: true }));
    // Bookmarking must never be routed through the rating API.
    expect(calls.some((call) => call.url.includes("/rating"))).toBe(false);
  });

  it("rolls back the highlight when the request fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url === `/api/items/${item.id}`) {
          return new Response(JSON.stringify({ item }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (url === `/api/items/${item.id}/bookmark`) {
          expect(init?.method).toBe("PUT");
          return new Response("{}", { status: 500 });
        }
        return new Response("{}", { status: 200 });
      }),
    );

    const { getByRole } = render(<ReaderPage params={{ id: item.id } as never} />);
    const button = await waitFor(() => getByRole("button", { name: "bookmark" }));

    fireEvent.click(button);

    await waitFor(() => expect(button).toHaveAttribute("aria-pressed", "false"));
  });
});
