"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import { useTranslations } from "next-intl";

type SearchScope = "all" | "title" | "description";

interface SearchBoxProps {
  onSearch: (query: string, scope: SearchScope) => void;
  placeholder?: string;
  className?: string;
  /**
   * The list's current query. Supplying it lets the box show what the home
   * page restored (e.g. after coming back from the reader); when omitted the
   * box keeps its own state.
   */
  value?: string;
  initialScope?: SearchScope;
}

/** Where the recent terms live. Server-side storage is deliberately absent. */
export const SEARCH_HISTORY_KEY = "feedwise.searchHistory";
/** Long enough to cover a session's re-searches, short enough to scan. */
export const SEARCH_HISTORY_LIMIT = 10;

/**
 * Reads the stored terms, tolerating a missing key and any corrupt value: a
 * bad entry must not take the search box down with it.
 */
export function readSearchHistory(storage: Pick<Storage, "getItem">): string[] {
  try {
    const raw = storage.getItem(SEARCH_HISTORY_KEY);
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed
      .filter((term): term is string => typeof term === "string")
      .map((term) => term.trim())
      .filter((term) => term.length > 0)
      .slice(0, SEARCH_HISTORY_LIMIT);
  } catch {
    return [];
  }
}

/**
 * Newest first, case-insensitively deduplicated, capped at the limit. Pure so
 * the ordering rule is testable without a DOM.
 */
export function withSearchHistory(
  history: string[],
  term: string,
  limit = SEARCH_HISTORY_LIMIT,
): string[] {
  const trimmed = term.trim();
  if (trimmed.length === 0) {
    return history;
  }
  const next = [trimmed, ...history.filter(
    (existing) => existing.toLowerCase() !== trimmed.toLowerCase(),
  )];
  return next.slice(0, limit);
}

export function SearchBox({
  onSearch,
  placeholder,
  className = "",
  value,
  initialScope = "all",
}: SearchBoxProps) {
  const t = useTranslations('home');
  const [query, setQuery] = useState(value ?? "");
  const [searchScope, setSearchScope] = useState<SearchScope>(initialScope);
  const [isSearching, setIsSearching] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const timeoutRef = useRef<NodeJS.Timeout | undefined>(undefined);

  // The list can restore a query the box did not type itself (home page
  // remounting after the reader). Adjusting state during render is the
  // sanctioned way to mirror a changed prop — an effect here would render the
  // old value once and cascade a second render. Typing stays synchronous
  // because the box only adopts `value` when it actually changes.
  const [syncedValue, setSyncedValue] = useState(value);
  if (value !== undefined && value !== syncedValue) {
    setSyncedValue(value);
    setQuery(value);
  }

  const persistHistory = useCallback((next: string[]) => {
    setHistory(next);
    try {
      window.localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(next));
    } catch {
      // Private mode / quota: the in-memory list still works this session.
    }
  }, []);

  /**
   * A term is remembered only when the user signals intent — Enter, picking a
   * past term, or leaving the box. The debounce fires on every keystroke pause
   * and would otherwise fill the list with prefixes ("ku", "kub", "kube").
   */
  const remember = useCallback((term: string) => {
    const next = withSearchHistory(readSearchHistory(window.localStorage), term);
    persistHistory(next);
  }, [persistHistory]);

  // Debounced search
  const debouncedSearch = useCallback((searchQuery: string, scope: SearchScope) => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }

    timeoutRef.current = setTimeout(() => {
      onSearch(searchQuery, scope);
      setIsSearching(false);
    }, 300);
  }, [onSearch]);

  /** Apply a term right away, bypassing the debounce. */
  const submitSearch = useCallback((searchQuery: string, scope: SearchScope) => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }
    setQuery(searchQuery);
    setIsSearching(false);
    setHistoryOpen(false);
    onSearch(searchQuery, scope);
    if (searchQuery.trim()) {
      remember(searchQuery);
    }
  }, [onSearch, remember]);

  const handleChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const newQuery = e.target.value;
    setQuery(newQuery);
    setIsSearching(true);
    debouncedSearch(newQuery, searchScope);
  }, [debouncedSearch, searchScope]);

  const handleScopeChange = useCallback((e: React.ChangeEvent<HTMLSelectElement>) => {
    const newScope = e.target.value as SearchScope;
    setSearchScope(newScope);
    if (query) {
      setIsSearching(true);
      debouncedSearch(query, newScope);
    }
  }, [query, debouncedSearch]);

  const handleClear = useCallback(() => {
    setQuery("");
    onSearch("", searchScope);
    inputRef.current?.focus();
  }, [onSearch, searchScope]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      // First Escape closes the history, a second one clears the box — the
      // list must not swallow the key the reader already expects.
      if (historyOpen) {
        setHistoryOpen(false);
        return;
      }
      handleClear();
    } else if (e.key === "Enter") {
      e.preventDefault();
      submitSearch(query, searchScope);
    }
  }, [handleClear, historyOpen, query, searchScope, submitSearch]);

  /**
   * Reading storage on focus (rather than on mount) keeps this component free
   * of a state-setting effect during render and refreshes the list if another
   * tab changed it. The focus event only exists in the browser, so there is no
   * server-render path to guard.
   */
  const handleFocus = useCallback(() => {
    setHistory(readSearchHistory(window.localStorage));
    setHistoryOpen(true);
  }, []);

  /**
   * Blur closes the dropdown; the click on a suggestion is handled on
   * `mousedown` (below), which fires before the blur, so the selection wins.
   */
  const handleBlur = useCallback(() => {
    setHistoryOpen(false);
    if (query.trim()) {
      remember(query);
    }
  }, [query, remember]);

  const handleSuggestionMouseDown = useCallback((
    e: React.MouseEvent<HTMLButtonElement>,
    term: string,
  ) => {
    e.preventDefault();
    submitSearch(term, searchScope);
  }, [searchScope, submitSearch]);

  const handleClearHistory = useCallback(() => {
    persistHistory([]);
    setHistoryOpen(false);
    inputRef.current?.focus();
  }, [persistHistory]);

  const showHistory = historyOpen && history.length > 0 && !query;

  useEffect(() => {
    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
    };
  }, []);

  return (
    <div className={`relative ${className}`}>
      <div className="flex gap-2">
        <div className="relative flex-1">
          <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
            <svg
              className="h-5 w-5 text-theme-secondary"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
              />
            </svg>
          </div>
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={handleChange}
            onKeyDown={handleKeyDown}
            onFocus={handleFocus}
            onBlur={handleBlur}
            placeholder={placeholder || t('search.placeholder') || "搜索..."}
            // `.control` is the shared 36px (44px on phones) height token: the
            // explicit height is what centres the text and the placeholder,
            // instead of `leading-5` locking the line box to 20px inside a
            // taller box. No `py`: padding would fight the fixed height.
            className="control block w-full pl-10 pr-10 border border-theme rounded-md bg-theme-background placeholder-theme-secondary text-theme-primary sm:text-sm focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent transition-colors"
            aria-label="搜索文章"
            aria-busy={isSearching}
          />
          {query && (
            <button
              onClick={handleClear}
              className="tap-target absolute inset-y-0 right-0 w-11 min-w-11 flex items-center justify-center text-theme-secondary hover:text-theme-primary transition-colors focus-ring rounded-md"
              aria-label="清除搜索"
              type="button"
            >
              <svg
                className="h-5 w-5"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M6 18L18 6M6 6l12 12"
                />
              </svg>
            </button>
          )}
          {isSearching && (
            // Anchored to the input, not to the whole row, so it centres on
            // the same line box as the text instead of drifting over the
            // scope selector. It steps left when the clear button is present.
            <div
              data-search-spinner
              className={`absolute inset-y-0 flex items-center pointer-events-none ${
                query ? "right-10 pr-1" : "right-0 pr-3"
              }`}
            >
              <svg
                className="animate-spin h-5 w-5 text-accent"
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <circle
                  className="opacity-25"
                  cx="12"
                  cy="12"
                  r="10"
                  stroke="currentColor"
                  strokeWidth="4"
                />
                <path
                  className="opacity-75"
                  fill="currentColor"
                  d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                />
              </svg>
            </div>
          )}
        </div>
        <select
          value={searchScope}
          onChange={handleScopeChange}
          // Same `.control` step as the input, so the two ends of the search
          // row share one height instead of each following its own content.
          className="control px-2 sm:px-3 border border-theme rounded-md bg-theme-background text-theme-primary text-sm focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent transition-colors"
          aria-label="搜索范围"
        >
          <option value="all">{t('search.scope.all') || '全部'}</option>
          <option value="title">{t('search.scope.title') || '标题'}</option>
          <option value="description">{t('search.scope.description') || '摘要'}</option>
        </select>
      </div>
      {showHistory && (
        // A plain group, not a `listbox`: the input is not a combobox (no
        // `aria-expanded` / `aria-activedescendant`), and the suggestions are
        // ordinary buttons that work with Tab as well as the mouse.
        <div
          className="absolute z-20 mt-1 w-full max-w-md rounded-md border border-theme bg-theme-background shadow-lg overflow-hidden"
          role="group"
          aria-label={t('search.history') || '最近搜索'}
          data-search-history
        >
          {history.map((term) => (
            <button
              key={term}
              type="button"
              onMouseDown={(e) => handleSuggestionMouseDown(e, term)}
              className="tap-target flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-theme-primary hover:bg-accent/10 transition-colors"
            >
              <svg
                className="h-4 w-4 shrink-0 text-theme-secondary"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                />
              </svg>
              <span className="truncate">{term}</span>
            </button>
          ))}
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              handleClearHistory();
            }}
            className="tap-target w-full border-t border-theme px-3 py-2 text-left text-xs text-theme-secondary hover:text-theme-primary transition-colors"
          >
            {t('search.clearHistory') || '清除搜索历史'}
          </button>
        </div>
      )}
    </div>
  );
}
