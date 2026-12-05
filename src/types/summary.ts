/** A day's summary, as `/api/summaries/[date]` returns it. */
export interface SummaryRecord {
  id: string;
  /** Calendar date in `YYYY-MM-DD`. */
  date: string;
  content: string;
  language: string;
  itemCount: number;
  /** Maps the `[1]`-style citation number in `content` to the article link. */
  articleMap?: { [key: number]: string } | null;
}

/** One row in the history list — deliberately without `content`. */
export interface SummaryListItem {
  id: string;
  date: string;
  itemCount: number;
  language: string;
}

export interface SummaryListResponse {
  summaries: SummaryListItem[];
  hasMore: boolean;
}
