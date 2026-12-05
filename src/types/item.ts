export interface Item {
  id: string;
  title: string;
  link: string;
  description: string;
  /** Sanitized reader HTML. Present on the reader route only. */
  contentHtml?: string | null;
  /** Sanitized description teaser for instant reader paint from a list cache. */
  teaserHtml?: string | null;
  pubDate: string;
  read: boolean;
  /** Saved for later; independent of `rating`. */
  bookmarked?: boolean;
  /** When the item was saved; null when not bookmarked. */
  bookmarkedAt?: string | null;
  priorityScore?: number;
  rating?: 1 | -1 | null;
  feed: {
    id: string;
    title: string;
    tags?: string[];
  };
}
