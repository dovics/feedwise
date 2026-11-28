/**
 * Background polling may only replace the item list while the user is still on
 * the first page. Once infinite scroll has loaded more pages, refreshing page 1
 * into `items` would discard everything below it, so polling is skipped until
 * the user triggers a manual refresh.
 */
export function shouldPollFirstPage(page: number): boolean {
  return page === 1;
}
