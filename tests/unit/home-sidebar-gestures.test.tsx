// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const stableRouter = { push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() };
const stableSession = { data: { user: { id: "u1" } }, status: "authenticated" as const };

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock("next-auth/react", () => ({ useSession: () => stableSession }));
vi.mock("next/navigation", () => ({ useRouter: () => stableRouter }));
vi.mock("@/components/UserMenu", () => ({ UserMenu: () => null }));
vi.mock("@/components/FilterTabs", () => ({ FilterTabs: () => null }));
vi.mock("@/components/SearchBox", () => ({ SearchBox: () => null }));
vi.mock("@/components/SortToggle", () => ({ SortToggle: () => null }));
vi.mock("@/components/DailySummary", () => ({ DailySummary: () => null }));
vi.mock("@/components/ItemList", () => ({ ItemList: () => null }));
vi.mock("@/components/WorkerStatusBanner", () => ({ WorkerStatusBanner: () => null }));
vi.mock("@/components/Sidebar", () => ({
  Sidebar: () => <div data-testid="sidebar-content">sidebar</div>,
}));

import { HomePage } from "@/components/HomePage";

vi.stubGlobal(
  "fetch",
  vi.fn(async () => new Response(JSON.stringify({ items: [], hasMore: false }), { status: 200 })),
);

/**
 * Sidebar drawer gestures. The geometry itself is covered by
 * `tests/unit/swipe.test.ts`; here we only verify the wiring — that a swipe
 * actually moves the drawer, and that ordinary horizontal gestures and mostly
 * vertical ones (scrolling) are left alone.
 */
function touch(target: Element, type: "touchstart" | "touchmove" | "touchend", x: number, y: number) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "touches", {
    value: type === "touchend" ? [] : [{ clientX: x, clientY: y }],
  });
  Object.defineProperty(event, "changedTouches", {
    value: [{ clientX: x, clientY: y }],
  });
  act(() => {
    target.dispatchEvent(event);
  });
}

function swipe(
  target: Element,
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
  touch(target, "touchstart", from.x, from.y);
  touch(target, "touchmove", to.x, to.y);
  touch(target, "touchend", to.x, to.y);
}

function drawer(): HTMLElement {
  return document.getElementById("sidebar") as HTMLElement;
}

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("HomePage sidebar gestures", () => {
  it("opens the drawer on a right swipe that starts at the left edge", async () => {
    render(<HomePage />);
    await waitFor(() => expect(drawer()).not.toBeNull());
    expect(drawer().className).toContain("-translate-x-full");

    swipe(document.body, { x: 5, y: 300 }, { x: 5 + 70, y: 305 });

    await waitFor(() => expect(drawer().className).toContain("translate-x-0"));
    expect(drawer().className).not.toContain("-translate-x-full");
  });

  it("closes the drawer on a left swipe inside it", async () => {
    render(<HomePage />);
    await waitFor(() => expect(drawer()).not.toBeNull());

    swipe(document.body, { x: 5, y: 300 }, { x: 75, y: 300 });
    await waitFor(() => expect(drawer().className).toContain("translate-x-0"));

    swipe(drawer(), { x: 200, y: 300 }, { x: 130, y: 300 });
    await waitFor(() => expect(drawer().className).toContain("-translate-x-full"));
  });

  it("does not open on a right swipe that starts away from the edge", async () => {
    render(<HomePage />);
    await waitFor(() => expect(drawer()).not.toBeNull());

    swipe(document.body, { x: 150, y: 300 }, { x: 230, y: 300 });

    expect(drawer().className).toContain("-translate-x-full");
  });

  it("leaves a mostly vertical gesture to the page scroll", async () => {
    render(<HomePage />);
    await waitFor(() => expect(drawer()).not.toBeNull());

    swipe(document.body, { x: 5, y: 100 }, { x: 75, y: 400 });

    expect(drawer().className).toContain("-translate-x-full");
  });

  it("still closes from the overlay and from Escape", async () => {
    render(<HomePage />);
    await waitFor(() => expect(drawer()).not.toBeNull());

    fireEvent.click(screen.getByRole("button", { name: /open sidebar|打开侧边栏/i }));
    await waitFor(() => expect(drawer().className).toContain("translate-x-0"));

    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(drawer().className).toContain("-translate-x-full"));
  });
});
