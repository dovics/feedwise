import { sanitizeArticleHtml } from "@/lib/sanitize-html";

/**
 * True when the sanitized body carries no visible text and no media. Markup
 * like `<p>   </p>` or `<p><br></p>` is what an empty fetched article looks
 * like; it must not shadow a usable description.
 */
function isEffectivelyEmpty(html: string): boolean {
  if (html.trim() === "") {
    return true;
  }
  return (
    !html.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim() &&
    !/<(img|hr)\b/i.test(html)
  );
}

/**
 * Builds the reader HTML for one item.
 *
 * Lives on the server (the reader is a client component) so the HTML parser
 * stays out of the browser bundle. The fetched `content` wins over the feed's
 * `description`; a body that is empty once sanitized falls back to the
 * description, which is the path every pre-R7 row takes.
 *
 * Sanitization runs even on stored `content`: the queue already cleans it on
 * write, so this is a cheap second pass that also covers rows written before
 * the queue existed and any future write path that forgets to sanitize.
 */
export function buildReaderHtml(item: {
  content?: string | null;
  description?: string | null;
  link?: string | null;
}): string {
  const baseUrl = item.link ?? null;
  const content = sanitizeArticleHtml(item.content ?? "", { baseUrl });
  if (!isEffectivelyEmpty(content)) {
    return content;
  }
  return sanitizeArticleHtml(item.description ?? "", { baseUrl });
}

/**
 * Sanitized `description` for list responses. The reader paints this from the
 * list cache before the detail request lands, so it must already be safe —
 * the client has no sanitizer to run. Items with a fetched body still get the
 * full article from `buildReaderHtml` once the detail request completes.
 */
export function buildTeaserHtml(item: {
  description?: string | null;
  link?: string | null;
}): string {
  return sanitizeArticleHtml(item.description ?? "", {
    baseUrl: item.link ?? null,
  });
}
