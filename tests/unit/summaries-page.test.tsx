// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const stableRouter = { push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() };
const stableSession = { data: { user: { id: "u1" } }, status: "authenticated" as const };
// Stable identity: `fetchPage` is a `useCallback` over `t`, and a fresh `t`
// per render would re-run its effect forever. The mock is namespace-aware so
// assertions can name the key the page actually asks for, and it caches one
// function per namespace to keep the identity stable across renders.
const translators = new Map<string, (key: string, values?: Record<string, unknown>) => string>();

function translatorFor(namespace: string) {
  let translator = translators.get(namespace);
  if (!translator) {
    translator = (key, values) =>
      values ? `${namespace}.${key}:${JSON.stringify(values)}` : `${namespace}.${key}`;
    translators.set(namespace, translator);
  }
  return translator;
}

vi.mock("next-intl", () => ({
  useTranslations: (namespace: string) => translatorFor(namespace),
  useLocale: () => "zh",
}));
vi.mock("next-auth/react", () => ({ useSession: () => stableSession }));
vi.mock("next/navigation", () => ({ useRouter: () => stableRouter }));
vi.mock("@/components/UserMenu", () => ({ UserMenu: () => null }));
vi.mock("@/components/ThemeProvider", () => ({
  useThemeSettings: () => ({ settings: { fontFamily: "Georgia, serif" } }),
}));

import { SummariesPage } from "@/components/SummariesPage";

interface Routes {
  list: (page: number) => { status?: number; body: unknown };
  day: (date: string) => { status?: number; body: unknown };
}

function stubFetch(routes: Routes) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      calls.push(url);
      if (url.startsWith("/api/summaries/")) {
        const date = url.split("/api/summaries/")[1];
        const result = routes.day(date);
        return new Response(JSON.stringify(result.body), { status: result.status ?? 200 });
      }
      if (url.startsWith("/api/summaries")) {
        const page = Number(new URL(url, "http://localhost").searchParams.get("page") ?? "1");
        const result = routes.list(page);
        return new Response(JSON.stringify(result.body), { status: result.status ?? 200 });
      }
      return new Response("{}", { status: 200 });
    }),
  );
  return calls;
}

function daySummary(date: string, content: string) {
  return {
    summary: {
      id: `s-${date}`,
      date,
      content,
      language: "zh",
      itemCount: 2,
      articleMap: { 1: "https://example.com/a" },
    },
  };
}

beforeEach(() => {
  window.history.replaceState(null, "", "/summaries");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("SummariesPage", () => {
  it("shows an empty state instead of a blank page when there is no history", async () => {
    stubFetch({
      list: () => ({ body: { summaries: [], hasMore: false } }),
      day: () => ({ status: 404, body: { error: "not found" } }),
    });
    render(<SummariesPage />);

    expect(await screen.findByText("summaries.empty")).toBeInTheDocument();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("lists days newest-first and opens the newest on load", async () => {
    const calls = stubFetch({
      list: () => ({
        body: {
          summaries: [
            { id: "s3", date: "2026-12-03", itemCount: 5, language: "zh" },
            { id: "s2", date: "2026-12-02", itemCount: 4, language: "zh" },
          ],
          hasMore: false,
        },
      }),
      day: (date) => ({ body: daySummary(date, `内容-${date}`) }),
    });
    render(<SummariesPage />);

    expect(await screen.findByText(/内容-2026-12-03/)).toBeInTheDocument();
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    // The list is ordered newest-first, so the first row is the 3rd.
    expect(items[0]).toHaveTextContent("12月3日");
    expect(items[1]).toHaveTextContent("12月2日");
    expect(calls).toContain("/api/summaries/2026-12-03");
  });

  it("switches the rendered day when another date is clicked", async () => {
    stubFetch({
      list: () => ({
        body: {
          summaries: [
            { id: "s3", date: "2026-12-03", itemCount: 5, language: "zh" },
            { id: "s2", date: "2026-12-02", itemCount: 4, language: "zh" },
          ],
          hasMore: false,
        },
      }),
      day: (date) => ({ body: daySummary(date, `内容-${date}`) }),
    });
    render(<SummariesPage />);

    await screen.findByText(/内容-2026-12-03/);
    fireEvent.click(screen.getAllByRole("listitem")[1].querySelector("button")!);

    expect(await screen.findByText(/内容-2026-12-02/)).toBeInTheDocument();
    expect(screen.queryByText(/内容-2026-12-03/)).toBeNull();
    expect(window.location.search).toBe("?date=2026-12-02");
  });

  it("keeps [1] citations clickable in a past summary", async () => {
    stubFetch({
      list: () => ({
        body: {
          summaries: [{ id: "s1", date: "2026-12-01", itemCount: 2, language: "zh" }],
          hasMore: false,
        },
      }),
      day: () => ({ body: daySummary("2026-12-01", "要点见 [1]。") }),
    });
    render(<SummariesPage />);

    const article = await screen.findByRole("article");
    const link = within(article).getByRole("link", { name: "[1]" });
    expect(link).toHaveAttribute("href", "https://example.com/a");
  });

  it("appends the next page when loading more", async () => {
    stubFetch({
      list: (page) =>
        page === 1
          ? {
              body: {
                summaries: [{ id: "s3", date: "2026-12-03", itemCount: 5, language: "zh" }],
                hasMore: true,
              },
            }
          : {
              body: {
                summaries: [{ id: "s1", date: "2026-12-01", itemCount: 2, language: "zh" }],
                hasMore: false,
              },
            },
      day: (date) => ({ body: daySummary(date, `内容-${date}`) }),
    });
    render(<SummariesPage />);

    await screen.findByText(/内容-2026-12-03/);
    fireEvent.click(await screen.findByRole("button", { name: "summaries.loadMore" }));

    await waitFor(() => {
      expect(screen.getAllByRole("listitem")).toHaveLength(2);
    });
    expect(screen.queryByRole("button", { name: "summaries.loadMore" })).toBeNull();
  });

  it("surfaces a not-found day instead of an empty pane", async () => {
    stubFetch({
      list: () => ({
        body: {
          summaries: [{ id: "s1", date: "2026-12-01", itemCount: 2, language: "zh" }],
          hasMore: false,
        },
      }),
      day: () => ({ status: 404, body: { error: "Summary not found" } }),
    });
    render(<SummariesPage />);

    expect(await screen.findByText("summaries.notFound")).toBeInTheDocument();
  });
});
