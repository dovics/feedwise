"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { useTranslations, useLocale } from "next-intl";
import ReactMarkdown from "react-markdown";
import { useThemeSettings } from "@/components/ThemeProvider";
import { formatSummaryDateLabel } from "@/lib/summary-date";
import type { SummaryRecord } from "@/types/summary";

interface DailySummaryProps {
  summary: SummaryRecord | null;
  loading: boolean;
  error?: string | null;
  onRefresh: () => void;
  onRegenerate?: () => void;
  streamingContent?: string;
  isStreaming?: boolean;
  /**
   * Link to the history page. When set the card renders even before today's
   * summary exists, so the archive stays reachable.
   */
  historyHref?: string;
  /**
   * Whether the initial "is there a summary for today?" probe has finished.
   * Gates the empty-state copy so the card does not flash "not generated yet"
   * before the answer is known. Defaults to true for callers that always pass
   * a final `summary`.
   */
  checked?: boolean;
}

// Helper function to extract text content from ReactMarkdown children
function extractText(children: React.ReactNode): string {
  if (children === null || children === undefined) {
    return "";
  }
  if (typeof children === "string") {
    return children;
  }
  if (typeof children === "number") {
    return String(children);
  }
  if (Array.isArray(children)) {
    return children.map(extractText).join("");
  }
  if (typeof children === "object") {
    // React element - try to get props.children
    const element = children as { props?: { children?: React.ReactNode } };
    if (element.props && element.props.children !== undefined) {
      return extractText(element.props.children);
    }
  }
  return "";
}

// Helper function to render text with article references as links
function renderTextWithLinks(
  text: string,
  articleMap: { [key: number]: string } | null | undefined,
  tSummary: ReturnType<typeof useTranslations>,
): React.ReactNode {
  if (!articleMap || !text.match(/\[\d+\]/g)) {
    return text;
  }

  const parts = text.split(/(\[\d+\])/g);
  return parts.map((part, index) => {
    const match = part.match(/\[(\d+)\]/);
    if (match) {
      const refNumber = parseInt(match[1]);
      const link = articleMap[refNumber];
      if (link) {
        return (
          <sup key={index} className="ml-0.5">
            <a
              href={link}
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent hover:text-accent/80 hover:underline text-xs font-medium"
              title={tSummary("articleLinkTitle", { number: refNumber })}
            >
              [{refNumber}]
            </a>
          </sup>
        );
      }
    }
    return <span key={index}>{part}</span>;
  });
}

// react-markdown hands every component an AST `node`; spreading it onto a DOM
// element would leak a non-standard attribute. Drop it, keep the rest.
function withoutNode<T extends { node?: unknown }>(props: T): Omit<T, "node"> {
  const { node, ...rest } = props;
  void node;
  return rest;
}

/**
 * The Markdown body of a summary, with `[1]` citations resolved through
 * `articleMap`. Shared by the home-page card, the streaming view and the
 * history page so there is exactly one renderer.
 */
export function SummaryContent({
  content,
  articleMap,
  fontFamily,
}: {
  content: string;
  articleMap?: { [key: number]: string } | null;
  fontFamily?: string;
}) {
  const tSummary = useTranslations("summary");

  return (
    <div
      data-summary-body
      className="max-w-none"
      style={fontFamily ? { fontFamily } : undefined}
    >
      <ReactMarkdown
        components={{
          h2: (props) => (
            <h2
              className="text-lg font-bold text-theme-primary mt-4 mb-2 first:mt-0"
              {...withoutNode(props)}
            />
          ),
          h3: (props) => (
            <h3
              className="text-base font-semibold text-theme-primary mt-3 mb-2"
              {...withoutNode(props)}
            />
          ),
          p: ({ children, ...props }) => (
            <p className="text-theme-primary my-2 leading-relaxed" {...withoutNode(props)}>
              {renderTextWithLinks(extractText(children), articleMap, tSummary)}
            </p>
          ),
          ul: (props) => (
            <ul
              className="list-disc list-inside text-theme-primary my-2 space-y-1"
              {...withoutNode(props)}
            />
          ),
          li: ({ children, ...props }) => (
            <li className="text-theme-primary" {...withoutNode(props)}>
              {renderTextWithLinks(extractText(children), articleMap, tSummary)}
            </li>
          ),
          strong: ({ children, ...props }) => (
            <strong
              className="font-semibold text-theme-primary"
              {...withoutNode(props)}
            >
              {renderTextWithLinks(extractText(children), articleMap, tSummary)}
            </strong>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

/**
 * The home-page summary card. It owns generation state (refresh/regenerate,
 * streaming); the history page renders `SummaryContent` directly instead, as
 * a past day is read-only.
 */
export function DailySummary({ summary, loading, error, onRefresh, onRegenerate, streamingContent, isStreaming, historyHref, checked = true }: DailySummaryProps) {
  const tSummary = useTranslations("summary");
  const locale = useLocale();
  const { settings } = useThemeSettings();
  const [expanded, setExpanded] = useState(true);
  const contentRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to bottom when streaming
  useEffect(() => {
    if (isStreaming && contentRef.current && expanded) {
      contentRef.current.scrollTop = contentRef.current.scrollHeight;
    }
  }, [streamingContent, isStreaming, expanded]);

  // Show if there's a summary, loading, streaming, or there's an error
  if (!summary && !loading && !error && !streamingContent && !historyHref) {
    return null;
  }

  // A summary written before articleMap existed still cites articles; there is
  // nothing to link them to, so point the user at regeneration.
  const hasReferences = summary?.content && summary.content.match(/\[\d+\]/g);
  const needsRegeneration = Boolean(hasReferences && !summary?.articleMap);

  const formattedDate = summary
    ? formatSummaryDateLabel(summary.date, locale)
    : "";

  return (
    <div className="bg-theme-surface backdrop-blur-sm rounded-lg shadow-theme border border-theme mb-6 overflow-hidden">
      <div className="px-4 py-3 border-b border-theme-subtle">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 bg-accent/20 rounded-lg">
              <svg
                className="w-6 h-6 text-accent"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
                />
              </svg>
            </div>
            <div>
              <h2 className="text-xl font-bold text-theme-primary">
                {tSummary("title")}
              </h2>
              <p className="text-sm text-theme-secondary">
                {/* "Generating" outranks both the stale date and the empty
                    state: on regenerate the old summary must not be labelled
                    as missing, and the user needs to see the request is
                    running before the first stream chunk lands. */}
                {loading || isStreaming ? (
                  tSummary("generating")
                ) : summary ? (
                  <>
                    {formattedDate}
                    {` • ${tSummary("itemCount", { count: summary.itemCount })}`}
                  </>
                ) : checked ? (
                  tSummary("noSummary")
                ) : null}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {historyHref && (
              <Link
                href={historyHref}
                className="control inline-flex items-center justify-center px-3 text-sm font-medium text-theme-secondary hover:bg-theme-surface/50 rounded-md transition-colors focus-ring"
              >
                {tSummary("history")}
              </Link>
            )}
            <button
              onClick={summary ? onRegenerate : onRefresh}
              disabled={loading || isStreaming}
              className="control px-3 text-sm font-medium text-accent hover:bg-accent/10 rounded-md transition-colors disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-2"
              title={summary ? tSummary("regenerate") : tSummary("refresh")}
            >
              {(loading || isStreaming) ? (
                <>
                  <svg
                    className="animate-spin w-4 h-4"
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
                    ></circle>
                    <path
                      className="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                    ></path>
                  </svg>
                  {tSummary("generating")}
                </>
              ) : (
                <>
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                  </svg>
                  {summary ? tSummary("regenerate") : tSummary("refresh")}
                </>
              )}
            </button>
            <button
              onClick={() => setExpanded(!expanded)}
              className="control inline-flex items-center justify-center px-3 text-theme-secondary hover:bg-theme-surface/50 rounded-md transition-colors"
              title={expanded ? tSummary("collapse") : tSummary("expand")}
            >
              <svg
                className={`w-5 h-5 transition-transform ${expanded ? "rotate-180" : ""}`}
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                aria-hidden="true"
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </button>
          </div>
        </div>
      </div>

      {expanded && (
        <div className="px-6 py-4" ref={contentRef}>
          {needsRegeneration && (
            <div className="flex items-start gap-3 py-3 mb-4 bg-warning-bg border border-warning rounded-md">
              <svg
                className="w-6 h-6 text-warning flex-shrink-0 mt-0.5"
                fill="currentColor"
                viewBox="0 0 20 20"
                aria-hidden="true"
              >
                <path
                  fillRule="evenodd"
                  d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z"
                  clipRule="evenodd"
                />
              </svg>
              <div className="flex-1">
                <p className="text-warning font-medium mb-1">
                  {tSummary("referencesUpgraded")}
                </p>
                <p className="text-warning text-sm">
                  {tSummary("missingArticleMap")}
                </p>
              </div>
            </div>
          )}
          {error && (
            <div className="flex items-start gap-3 py-4 mb-4 bg-danger-bg border border-danger rounded-md">
              <svg
                className="w-6 h-6 text-danger flex-shrink-0 mt-0.5"
                fill="currentColor"
                viewBox="0 0 20 20"
                aria-hidden="true"
              >
                <path
                  fillRule="evenodd"
                  d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z"
                  clipRule="evenodd"
                />
              </svg>
              <div className="flex-1">
                <p className="text-danger font-medium mb-1">
                  {tSummary("generationError")}
                </p>
                <p className="text-danger text-sm">{error}</p>
              </div>
            </div>
          )}
          {!summary && !error && (loading || isStreaming) ? (
            <div className="flex items-center justify-center py-8">
              <div className="flex items-center gap-3 text-theme-secondary">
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
                  ></circle>
                  <path
                    className="opacity-75"
                    fill="currentColor"
                    d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                  ></path>
                </svg>
                <span>{tSummary("generating")}</span>
              </div>
            </div>
          ) : (streamingContent || summary?.content) ? (
            <>
              <SummaryContent
                content={streamingContent || summary?.content || ""}
                articleMap={summary?.articleMap}
                fontFamily={settings.fontFamily}
              />
              {isStreaming && (
                <span className="inline-block w-2 h-5 bg-accent ml-1 animate-pulse" />
              )}
            </>
          ) : (
            // The "not generated yet" hint is only truthful once no request
            // is in flight; during generation the spinner above owns the area.
            !loading &&
            !isStreaming &&
            historyHref &&
            checked && (
              <div className="flex flex-col items-start gap-2 py-4 text-sm text-theme-secondary">
                <p>{tSummary("noSummaryHint")}</p>
                <Link
                  href={historyHref}
                  className="tap-target inline-flex items-center text-accent hover:underline font-medium"
                >
                  {tSummary("browseHistory")}
                </Link>
              </div>
            )
          )}
        </div>
      )}
    </div>
  );
}
