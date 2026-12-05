// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { useBookmarkToggle } from "@/lib/client/bookmark";

afterEach(() => {
  vi.unstubAllGlobals();
});

const row = { id: "i1", bookmarked: false };

/** Minimal harness: the hook mutates the array it is handed. */
function setup() {
  return renderHook(() => {
    const [items, setItems] = useState<Array<{ id: string; bookmarked?: boolean }>>([{ ...row }]);
    const toggle = useBookmarkToggle(items, setItems);
    return { items, toggle };
  });
}

describe("useBookmarkToggle", () => {
  it("applies the change optimistically before the request resolves", async () => {
    let resolveResponse: (value: Response) => void = () => {};
    const fetchMock = vi.fn(
      () => new Promise<Response>((resolve) => { resolveResponse = resolve; }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { result } = setup();
    let pending: Promise<boolean> = Promise.resolve(false);
    act(() => {
      pending = result.current.toggle("i1", true);
    });

    expect(result.current.items[0].bookmarked).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/items/i1/bookmark",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ bookmarked: true }),
      }),
    );

    let outcome: boolean | undefined;
    await act(async () => {
      resolveResponse(new Response("{}", { status: 200 }));
      outcome = await pending;
    });
    expect(result.current.items[0].bookmarked).toBe(true);
    expect(outcome).toBe(true);
  });

  it("rolls back and reports an error when the request fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })));
    const onError = vi.fn();

    const { result } = renderHook(() => {
      const [items, setItems] = useState<Array<{ id: string; bookmarked?: boolean }>>([{ ...row }]);
      const toggle = useBookmarkToggle(items, setItems, onError);
      return { items, toggle };
    });

    let outcome: boolean | undefined;
    await act(async () => {
      outcome = await result.current.toggle("i1", true);
    });

    expect(result.current.items[0].bookmarked).toBe(false);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(outcome).toBe(false);
  });

  it("never calls the rating endpoint", async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) => new Response("{}", { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { result } = setup();
    await act(async () => {
      await result.current.toggle("i1", true);
    });

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/items/i1/bookmark"]);
  });
});
