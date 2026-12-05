import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { sanitizeArticleHtml } from "@/lib/sanitize-html";

/** Minimum sanitized text length for a body to count as a real article. */
export const MIN_ARTICLE_TEXT_LENGTH = 200;

/** Default request timeout for one article fetch. */
const FETCH_TIMEOUT_MS = 20_000;

const USER_AGENT =
  "Mozilla/5.0 (compatible; Feedwise/1.0; +https://github.com/dovics/feedwise)";

/** Payload types that can never hold an article body. */
const NON_HTML_CONTENT_TYPE =
  /^(image|audio|video|font)\/|^(application\/(pdf|zip|gzip|octet-stream|json|javascript|wasm))/;

export interface ExtractedArticle {
  /** Sanitized article HTML with absolute URLs. */
  html: string;
  /** Visible text length of the sanitized body; the queue's threshold check. */
  textLength: number;
}

export interface ExtractArticleOptions {
  fetchImpl?: typeof fetch;
  /** Per-request timeout. The queue also enforces its own overall budget. */
  timeoutMs?: number;
}

/**
 * Splits the comma-separated `CONTENT_FETCH_HOST_BLOCKLIST` config value into
 * lowercase host patterns. `*` is left in place for {@link isBlockedHost}.
 */
export function parseHostBlocklist(raw: string | null | undefined): string[] {
  if (!raw) {
    return [];
  }

  return raw
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry !== "");
}

function hostMatches(host: string, pattern: string): boolean {
  if (pattern.startsWith("*.")) {
    pattern = pattern.slice(2);
  }
  if (pattern.includes("*")) {
    // Only the suffix form is meaningful for hostnames; translate `*` into a
    // one-or-more label wildcard so `telegram.*` matches `telegram.org` and
    // `www.telegram.me` (via the bare host) without matching `not-telegram.io`.
    const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`(^|\\.)${escaped.replace(/\*/g, "[a-z0-9-]+")}$`);
    return regex.test(host);
  }

  return host === pattern || host.endsWith(`.${pattern}`);
}

/**
 * True when `url`'s host matches the blocklist. Blocked sources are feeds
 * (Telegram channels, Hacker News, Product Hunt, V2EX) whose items have no
 * fetchable article body, so the queue marks them `SKIPPED` without a request.
 */
export function isBlockedHost(
  url: string | null | undefined,
  blocklist: readonly string[],
): boolean {
  if (!url || blocklist.length === 0) {
    return false;
  }

  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }

  return blocklist.some((pattern) => hostMatches(host, pattern));
}

function textLengthOf(html: string): number {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim().length;
}

/**
 * Fetches a page and extracts its main article body.
 *
 * The pipeline is `fetch → linkedom.parseHTML → Readability → sanitize`. The
 * sanitizer runs on Readability's output so the stored HTML goes through the
 * same whitelist the reader uses on render (defense in depth against a page
 * that slips script tags past Readability's own cleaning).
 *
 * Returns `null` — never throws — for network errors, non-2xx responses,
 * unreadable pages and bodies below {@link MIN_ARTICLE_TEXT_LENGTH}. The queue
 * treats `null` as a failed attempt.
 */
export async function extractArticle(
  url: string,
  options: ExtractArticleOptions = {},
): Promise<ExtractedArticle | null> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? FETCH_TIMEOUT_MS;

  let response: Response;
  try {
    response = await fetchImpl(url, {
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return null;
  }

  if (!response.ok) {
    return null;
  }

  // Fail fast on binary payloads: Readability would return null anyway, but
  // downloading a 20 MB PDF first is wasteful. Text-ish types (including a
  // missing header) are attempted.
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (NON_HTML_CONTENT_TYPE.test(contentType)) {
    return null;
  }

  let pageHtml: string;
  try {
    pageHtml = await response.text();
  } catch {
    return null;
  }

  // The base for relative URLs is the URL that actually served the document,
  // not the one requested: short links and tracking redirects land elsewhere.
  // A stubbed fetch may leave `response.url` empty, hence the fallback.
  const baseUrl = response.url || url;

  let content: string | null | undefined;
  try {
    const { document } = parseHTML(pageHtml);
    // Readability mutates the document and needs a document URL for its own
    // relative-URL handling.
    const article = new Readability(document as unknown as Document, {
      charThreshold: 0,
    }).parse();
    content = article?.content;
  } catch {
    return null;
  }

  if (!content) {
    return null;
  }

  const html = sanitizeArticleHtml(content, { baseUrl });
  const textLength = textLengthOf(html);

  if (textLength < MIN_ARTICLE_TEXT_LENGTH) {
    return null;
  }

  return { html, textLength };
}
