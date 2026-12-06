"use client";

import { useCallback, type Dispatch, type SetStateAction } from "react";

interface Rateable {
  id: string;
  read: boolean;
  rating?: 1 | -1 | null;
}

interface UseRateItemOptions {
  /** Runs when the rating request fails (rejected or network error). */
  onRateError: (reason: "rejected" | "network") => void;
  /**
   * Marks the row read on the server. Called only for a still-unread row that
   * is being given a rating (never when clearing one). Resolving `false` rolls
   * the optimistic read back while keeping the rating.
   */
  markRead: (itemId: string) => Promise<boolean>;
}

/**
 * Rating shared by the home list and the recommended list.
 *
 * A like or dislike is evidence the article has been seen, so judging a
 * still-unread row also reads it. Both flags flip in one optimistic update and
 * roll back together: a failed rating restores both, and a failed read
 * restores only `read` (the rating did land). Clearing a rating never touches
 * read state.
 */
export function useRateItem<T extends Rateable>(
  items: T[],
  setItems: Dispatch<SetStateAction<T[]>>,
  { onRateError, markRead }: UseRateItemOptions,
) {
  return useCallback(
    async (itemId: string, value: 1 | -1 | null) => {
      const target = items.find((item) => item.id === itemId);
      const previousRating = target?.rating ?? null;
      const previousRead = target?.read ?? false;
      const shouldMarkRead = Boolean(target) && !previousRead && value !== null;

      setItems((prev) =>
        prev.map((item) =>
          item.id === itemId
            ? { ...item, rating: value, ...(shouldMarkRead ? { read: true } : {}) }
            : item,
        ),
      );

      try {
        const res = await fetch(`/api/items/${itemId}/rating`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ value }),
        });

        if (!res.ok) {
          setItems((prev) =>
            prev.map((item) =>
              item.id === itemId
                ? { ...item, rating: previousRating, read: previousRead }
                : item,
            ),
          );
          onRateError("rejected");
          return;
        }
      } catch (error) {
        console.error("Failed to rate item:", error);
        setItems((prev) =>
          prev.map((item) =>
            item.id === itemId
              ? { ...item, rating: previousRating, read: previousRead }
              : item,
          ),
        );
        onRateError("network");
        return;
      }

      if (!shouldMarkRead) {
        return;
      }

      const readMarked = await markRead(itemId);
      if (!readMarked) {
        setItems((prev) =>
          prev.map((item) =>
            item.id === itemId ? { ...item, read: previousRead } : item,
          ),
        );
      }
    },
    [items, setItems, onRateError, markRead],
  );
}
