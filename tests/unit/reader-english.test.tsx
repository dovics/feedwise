// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { DEFAULT_LIST_CONTEXT, saveListContext } from "@/lib/client/list-context";
import en from "../../messages/en.json";
import zh from "../../messages/zh.json";

/**
 * This file deliberately does not mock `next-intl`: it renders the reader
 * against the real English catalog, which is the only way to catch a
 * hard-coded string. A key-echoing `useTranslations` mock would happily show
 * `reader.from` and never notice Chinese text left in the component.
 */

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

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

const CJK = /[一-鿿]/;

function stubApi(neighbours: { prevId: string | null; nextId: string | null }) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === `/api/items/${item.id}`) {
        return new Response(JSON.stringify({ item }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/siblings")) {
        return new Response(JSON.stringify(neighbours), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("{}", { status: 200 });
    }),
  );
}

function renderInLocale(locale: "en" | "zh") {
  const messages = locale === "en" ? en : zh;
  return render(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Shanghai">
      <ReaderPage params={{ id: item.id } as never} />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  sessionStorage.clear();
  saveListContext({ ...DEFAULT_LIST_CONTEXT, source: "items" });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("reader translations", () => {
  it("renders the English article chrome with no Chinese left", async () => {
    stubApi({ prevId: "prev-1", nextId: "next-1" });
    const { container } = renderInLocale("en");

    await waitFor(() => expect(container.textContent).toContain("View original"));

    const text = container.textContent ?? "";
    expect(text).toContain("From: Example Feed");
    expect(text).toContain("Published: ");
    expect(text).toContain("Previous");
    expect(text).toContain("Next");
    expect(text).toContain("Back to list");
    expect(text).not.toMatch(CJK);
  });

  it("formats the date for the active locale, not a hard-coded zh-CN", async () => {
    stubApi({ prevId: null, nextId: null });

    const english = renderInLocale("en");
    await waitFor(() => expect(english.container.textContent).toContain("December"));
    const englishText = english.container.textContent ?? "";
    // zh-CN would render "2026年12月1日"; Month names prove the locale is used.
    expect(englishText).toContain("December");
    cleanup();

    const chinese = renderInLocale("zh");
    await waitFor(() => expect(chinese.container.textContent).toContain("2026"));
    expect(chinese.container.textContent).toContain("12月");
  });

  it("keeps the Chinese catalog in sync for the reader namespace", () => {
    // A key added to one catalog and not the other shows up as its dotted name
    // in the other locale.
    expect(Object.keys(zh.reader).sort()).toEqual(Object.keys(en.reader).sort());
    for (const [key, value] of Object.entries(en.reader)) {
      expect(value.trim()).not.toBe("");
      expect(zh.reader[key as keyof typeof zh.reader].trim()).not.toBe("");
    }
  });
});
