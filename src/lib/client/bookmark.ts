"use client";

import { useCallback, type Dispatch, type SetStateAction } from "react";

interface Bookmarkable {
  id: string;
  bookmarked?: boolean;
}

/**
 * Optimistic bookmark toggle shared by the list pages. The server is the
 * source of truth: a failed request rolls the row back to its previous state.
 *
 * Kept apart from the rating handler on purpose — bookmarking must never be
 * routed through `ItemRating` or the scoring pipeline.
 */
export function useBookmarkToggle<T extends Bookmarkable>(
  items: T[],
  setItems: Dispatch<SetStateAction<T[]>>,
  onError?: () => void,
) {
  return useCallback(
    async (itemId: string, bookmarked: boolean) => {
      const previous = items.find((item) => item.id === itemId)?.bookmarked ?? false;

      setItems((prev) =>
        prev.map((item) => (item.id === itemId ? { ...item, bookmarked } : item)),
      );

      try {
        const res = await fetch(`/api/items/${itemId}/bookmark`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ bookmarked }),
        });

        if (!res.ok) {
          throw new Error(`Bookmark request failed: ${res.status}`);
        }
        return true;
      } catch (error) {
        console.error("Failed to update bookmark:", error);
        setItems((prev) =>
          prev.map((item) =>
            item.id === itemId ? { ...item, bookmarked: previous } : item,
          ),
        );
        onError?.();
        return false;
      }
    },
    [items, setItems, onError],
  );
}
