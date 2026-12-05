import { parseHTML } from "linkedom";

/**
 * Article HTML sanitizer for the reader view.
 *
 * Feed and scraped article bodies are attacker-controlled: any feed author can
 * ship `<script>` payloads, `onerror` handlers or `javascript:` links. This
 * module parses the body with linkedom and rebuilds it from an explicit
 * whitelist, so an unknown construct degrades to text instead of executing.
 *
 * Deliberate choices:
 * - Inline `style` and `class` are dropped, not filtered: the reader's own
 *   typography settings live on the container and must win.
 * - Markup that is not whitelisted is *unwrapped* (its children are kept) so
 *   `<div><p>text</p></div>` still renders. Media/active elements that can run
 *   code or load third-party documents are removed with their subtree.
 * - `href`/`src` accept `http:`, `https:`, relative paths and in-page
 *   fragments; `src` additionally accepts `data:image/…` for inline images.
 *   Everything else (`javascript:`, `mailto:`, `file:`, `data:text/html`) is
 *   dropped. The scheme test runs on a copy with whitespace and control
 *   characters stripped, because browsers treat `java\nscript:` as a scheme.
 */

/** Tags kept as-is. Anything outside this set is unwrapped or removed. */
const ALLOWED_TAGS = new Set([
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "li",
  "blockquote",
  "pre",
  "code",
  "a",
  "img",
  "figure",
  "figcaption",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "strong",
  "em",
  "b",
  "i",
  "br",
  "hr",
]);

/**
 * Tags removed together with their subtree. These either execute code, load a
 * third-party document, or collect input; keeping their children would leave
 * script text visible and form controls looking interactive.
 */
const DROPPED_TAGS = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "form",
  "input",
  "textarea",
  "select",
  "option",
  "button",
  "link",
  "meta",
  "base",
  "title",
  "noscript",
  "template",
  "frame",
  "frameset",
  "applet",
  "svg",
  "math",
  "audio",
  "video",
  "source",
  "track",
  "canvas",
]);

/** Attributes copied, per tag. `title` is allowed everywhere it makes sense. */
const ALLOWED_ATTRIBUTES: Record<string, ReadonlySet<string>> = {
  a: new Set(["href", "title"]),
  img: new Set(["src", "alt", "title"]),
  th: new Set(["colspan", "rowspan", "title"]),
  td: new Set(["colspan", "rowspan", "title"]),
};

/** Elements that also accept `title` without other attributes. */
const TITLE_TAGS = new Set(
  [...ALLOWED_TAGS].filter((tag) => !["a", "img", "th", "td"].includes(tag)),
);

export interface SanitizeArticleHtmlOptions {
  /** Page URL used to turn relative `href`/`src` values into absolute ones. */
  baseUrl?: string | null;
}

const URL_SCHEME = /^([a-z][a-z0-9+.-]*):/i;

/**
 * Returns true when a URL can be emitted as-is. Relative values without a
 * scheme are allowed: they either point into the same site or will be resolved
 * against `baseUrl` by {@link absolutize}.
 */
function isSafeUrl(raw: string, allowDataImage: boolean): boolean {
  const compact = raw.replace(/[\u0000- \u007f]/g, "").toLowerCase();

  if (compact === "") {
    return false;
  }
  if (
    compact.startsWith("#") ||
    compact.startsWith("?") ||
    compact.startsWith("/") ||
    compact.startsWith("./") ||
    compact.startsWith("../")
  ) {
    return true;
  }

  const scheme = URL_SCHEME.exec(compact);
  if (!scheme) {
    // A bare relative path such as `images/a.png` has no scheme.
    return true;
  }

  if (scheme[1] === "http" || scheme[1] === "https") {
    return true;
  }

  return allowDataImage && compact.startsWith("data:image/");
}

/**
 * Resolves a relative URL against the article's base. Absolute URLs, fragments
 * and `data:` values are returned untouched; a value `new URL` cannot parse is
 * kept verbatim so a malformed link never breaks the whole sanitize pass.
 */
function absolutize(raw: string, baseUrl: string | null | undefined): string {
  if (!baseUrl) {
    return raw;
  }

  const compact = raw.replace(/[\u0000- \u007f]/g, "").toLowerCase();
  if (
    compact.startsWith("#") ||
    compact.startsWith("?") ||
    compact.startsWith("data:") ||
    URL_SCHEME.test(compact)
  ) {
    return raw;
  }

  try {
    return new URL(raw, baseUrl).toString();
  } catch {
    return raw;
  }
}

/** Copies only whitelisted attributes, validating URLs and rewriting them. */
function sanitizeAttributes(
  element: Element,
  tag: string,
  baseUrl: string | null | undefined,
): void {
  const allowed = ALLOWED_ATTRIBUTES[tag] ?? (TITLE_TAGS.has(tag) ? new Set(["title"]) : undefined);

  for (const attribute of [...element.attributes]) {
    const name = attribute.name.toLowerCase();
    if (!allowed?.has(name)) {
      element.removeAttribute(attribute.name);
      continue;
    }

    if (name === "href" || name === "src") {
      const value = attribute.value;
      if (!isSafeUrl(value, name === "src")) {
        element.removeAttribute(attribute.name);
        continue;
      }
      const absolute = absolutize(value, baseUrl);
      if (absolute !== value) {
        element.setAttribute(attribute.name, absolute);
      }
    }
  }
}

/** Replaces `element` with its children, keeping its subtree but not its tag. */
function unwrap(element: Element): void {
  const parent = element.parentNode;
  if (!parent) {
    element.remove();
    return;
  }

  while (element.firstChild) {
    parent.insertBefore(element.firstChild, element);
  }
  element.remove();
}

function sanitizeChildren(node: Element, baseUrl: string | null | undefined): void {
  for (const child of [...node.childNodes]) {
    if (child.nodeType === 3) {
      // Text is safe: serialization escapes `<` and `&`.
      continue;
    }
    if (child.nodeType !== 1) {
      // Comments, CDATA and processing instructions carry no article content.
      child.remove();
      continue;
    }

    const element = child as Element;
    const tag = element.tagName.toLowerCase();

    if (DROPPED_TAGS.has(tag)) {
      element.remove();
      continue;
    }

    if (!ALLOWED_TAGS.has(tag)) {
      // Descend first so nested dangerous tags are cleaned before the wrapper
      // disappears, then lift the children into the parent.
      sanitizeChildren(element, baseUrl);
      unwrap(element);
      continue;
    }

    sanitizeAttributes(element, tag, baseUrl);
    sanitizeChildren(element, baseUrl);
  }
}

/**
 * Rebuilds article HTML from the whitelisted tags and attributes above.
 *
 * Unknown wrappers are unwrapped, active/embedded elements are dropped with
 * their subtree, all `on*` handlers and inline styles disappear, and relative
 * URLs become absolute when `baseUrl` is given. Empty input yields "".
 */
export function sanitizeArticleHtml(
  html: string,
  options: SanitizeArticleHtmlOptions = {},
): string {
  if (!html || html.trim() === "") {
    return "";
  }

  const { document } = parseHTML("<!DOCTYPE html><html><body></body></html>");
  const body = document.body;
  body.innerHTML = html;

  sanitizeChildren(body, options.baseUrl);

  return body.innerHTML;
}
