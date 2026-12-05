// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));

import {
  SEARCH_HISTORY_KEY,
  SEARCH_HISTORY_LIMIT,
  SearchBox,
  readSearchHistory,
  withSearchHistory,
} from "@/components/SearchBox";

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("withSearchHistory", () => {
  it("puts the newest term first", () => {
    expect(withSearchHistory(["rust"], "postgres")).toEqual(["postgres", "rust"]);
  });

  it("moves a repeated term to the front instead of duplicating it", () => {
    expect(withSearchHistory(["rust", "postgres"], "Rust")).toEqual([
      "Rust",
      "postgres",
    ]);
  });

  it("caps the list at the limit, dropping the oldest", () => {
    const full = Array.from({ length: SEARCH_HISTORY_LIMIT }, (_, i) => `term${i}`);
    const next = withSearchHistory(full, "newest");

    expect(next).toHaveLength(SEARCH_HISTORY_LIMIT);
    expect(next[0]).toBe("newest");
    expect(next).not.toContain(`term${SEARCH_HISTORY_LIMIT - 1}`);
  });

  it("ignores blank terms", () => {
    expect(withSearchHistory(["rust"], "   ")).toEqual(["rust"]);
  });
});

describe("readSearchHistory", () => {
  it("survives a missing key, invalid JSON and a non-array value", () => {
    const storage = {
      getItem: () => null,
    };
    expect(readSearchHistory(storage)).toEqual([]);

    const corrupt = { getItem: () => "{not json" };
    expect(readSearchHistory(corrupt)).toEqual([]);

    const wrongShape = { getItem: () => '{"a":1}' };
    expect(readSearchHistory(wrongShape)).toEqual([]);
  });

  it("drops non-string and blank entries", () => {
    const storage = {
      getItem: () => '["rust", 42, null, "  ", "postgres"]',
    };
    expect(readSearchHistory(storage)).toEqual(["rust", "postgres"]);
  });
});

describe("SearchBox history", () => {
  function typeInto(value: string) {
    const input = screen.getByLabelText("搜索文章");
    fireEvent.change(input, { target: { value } });
    return input;
  }

  it("saves a term on Enter and offers it on the next focus", async () => {
    const onSearch = vi.fn();
    render(<SearchBox onSearch={onSearch} />);

    const input = typeInto("kubernetes");
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onSearch).toHaveBeenLastCalledWith("kubernetes", "all");
    expect(JSON.parse(window.localStorage.getItem(SEARCH_HISTORY_KEY) ?? "[]")).toEqual([
      "kubernetes",
    ]);

    // Clearing the box and focusing it again shows the suggestion.
    fireEvent.click(screen.getByLabelText("清除搜索"));
    fireEvent.focus(input);

    expect(await screen.findByText("kubernetes")).toBeInTheDocument();
  });

  it("does not record every debounced keystroke pause", () => {
    vi.useFakeTimers();
    const onSearch = vi.fn();
    render(<SearchBox onSearch={onSearch} />);

    typeInto("kub");
    vi.advanceTimersByTime(300);
    typeInto("kube");
    vi.advanceTimersByTime(300);

    expect(onSearch).toHaveBeenCalled();
    expect(window.localStorage.getItem(SEARCH_HISTORY_KEY)).toBeNull();
    vi.useRealTimers();
  });

  it("re-uses a past term without waiting for the debounce", async () => {
    const onSearch = vi.fn();
    window.localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(["postgres"]));
    render(<SearchBox onSearch={onSearch} />);

    const input = screen.getByLabelText("搜索文章");
    fireEvent.focus(input);

    const suggestion = await screen.findByRole("button", { name: /postgres/ });
    // `mousedown`, not click: it must beat the input's blur.
    fireEvent.mouseDown(suggestion);

    expect(onSearch).toHaveBeenLastCalledWith("postgres", "all");
    expect((input as HTMLInputElement).value).toBe("postgres");
  });

  it("clears the stored history on request", async () => {
    const onSearch = vi.fn();
    window.localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(["postgres"]));
    render(<SearchBox onSearch={onSearch} />);

    fireEvent.focus(screen.getByLabelText("搜索文章"));
    fireEvent.mouseDown(await screen.findByText("search.clearHistory"));

    await waitFor(() => {
      expect(JSON.parse(window.localStorage.getItem(SEARCH_HISTORY_KEY) ?? "[]")).toEqual([]);
    });
    expect(screen.queryByText("postgres")).toBeNull();
  });

  it("closes the history on Escape before clearing the query", async () => {
    window.localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(["postgres"]));
    render(<SearchBox onSearch={vi.fn()} />);

    const input = screen.getByLabelText("搜索文章");
    fireEvent.focus(input);
    expect(await screen.findByText("postgres")).toBeInTheDocument();

    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByText("postgres")).toBeNull();
  });
});
