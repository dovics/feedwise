"use client";

import { useTranslations } from "next-intl";

interface TagFilterProps {
  tags: string[];
  selectedTag: string | null;
  onTagClick: (tag: string | null) => void;
  /** Unread items per tag; absent or zero hides that tag's badge. */
  unreadCounts?: Record<string, number>;
}

export function TagFilter({ tags, selectedTag, onTagClick, unreadCounts }: TagFilterProps) {
  const tHome = useTranslations('home');

  if (tags.length === 0) {
    return null;
  }

  return (
    <div className="bg-theme-surface rounded-lg shadow-theme border border-theme p-4 mb-4">
      <h2 className="text-lg font-semibold mb-4 text-theme-primary">
        {tHome('tags.title')}
      </h2>
      <div
        className="flex flex-wrap gap-2"
        role="list"
        aria-label="Filter by tag"
      >
        <button
          onClick={() => onTagClick(null)}
          className={`tap-target inline-flex items-center justify-center px-3 text-sm rounded-sm transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 ${
            selectedTag === null
              ? "bg-accent text-on-accent font-medium"
              : "bg-theme-surface text-theme-primary hover:bg-theme-surface/80"
          }`}
          role="listitem"
          aria-pressed={selectedTag === null}
        >
          {tHome('tags.all')}
        </button>
        {tags.map((tag) => {
          const unread = unreadCounts?.[tag] ?? 0;
          return (
            <button
              key={tag}
              onClick={() => onTagClick(tag)}
              className={`tap-target inline-flex items-center justify-center px-3 text-sm rounded-sm transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 ${
                selectedTag === tag
                  ? "bg-accent text-on-accent font-medium"
                  : "bg-theme-surface text-theme-primary hover:bg-theme-surface/80"
              }`}
              role="listitem"
              aria-pressed={selectedTag === tag}
              aria-label={
                unread > 0 ? tHome('tags.unreadCount', { tag, count: unread }) : undefined
              }
            >
              {tag}
              {unread > 0 && (
                <span
                  data-tag-unread
                  aria-hidden="true"
                  className={`ml-1.5 text-xs tabular-nums ${
                    selectedTag === tag ? "text-on-accent/80" : "text-theme-muted"
                  }`}
                >
                  {unread}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
