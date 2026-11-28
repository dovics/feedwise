/**
 * Reports a client-side item event. This is fire-and-forget: callers do not
 * await it and failures are intentionally ignored so navigation is never
 * blocked by telemetry.
 */
export function reportItemEvent(
  itemId: string,
  type: "OPEN_EXTERNAL",
): void {
  fetch(`/api/items/${itemId}/events`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type }),
    keepalive: true,
  }).catch(() => {
    // Fire-and-forget: ignore network or server errors.
  });
}
