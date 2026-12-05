// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const t = (key: string) => key;
vi.mock("next-intl", () => ({
  useTranslations: () => t,
  useFormatter: () => ({ dateTime: () => "date" }),
}));

const session = { data: { user: { id: "u1", email: "reader@example.com" } }, status: "authenticated" };vi.mock("next-auth/react", () => ({ useSession: () => session }));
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

beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === `/api/items/${item.id}`) {
        return new Response(JSON.stringify({ item }), { status: 200 });
      }
      return new Response("{}", { status: 200 });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/**
 * The reader's fixed top bar sits under the notch / status bar in a
 * home-screen (standalone) launch, so it has to reserve the safe area itself —
 * the article body's bottom inset does not cover the top edge.
 */
describe("Reader page top bar", () => {
  it("reserves the top safe-area inset", async () => {
    const { container } = render(<ReaderPage params={{ id: item.id } as never} />);
    await waitFor(() => expect(screen.getByText("Current article")).toBeInTheDocument());

    const nav = container.querySelector("nav") as HTMLElement;
    expect(nav.style.paddingTop).toContain("env(safe-area-inset-top)");
    expect(nav.style.paddingTop).toContain("1rem");
  });

  it("gives the reader's controls a 44px touch target on phones", async () => {
    const { container } = render(<ReaderPage params={{ id: item.id } as never} />);
    await waitFor(() => expect(screen.getByText("Current article")).toBeInTheDocument());

    const back = screen.getByRole("button", { name: /backToList/i });
    expect(back.className).toContain("tap-target");

    const settingsButton = screen.getByRole("button", { name: /reader.settings/i });
    expect(settingsButton.className).toContain("tap-target");
    void container;
  });
});
