export interface RssItemInput {
  title?: string;
  link?: string;
  guid?: string;
  description?: string;
  pubDate?: string;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function optionalTag(name: string, value: string | undefined): string {
  return value === undefined ? "" : `<${name}>${escapeXml(value)}</${name}>`;
}

/**
 * Builds a minimal but valid RSS 2.0 document. Items are emitted verbatim from
 * the given fields; omitted fields are absent from the XML.
 */
export function rssXml(
  items: RssItemInput[],
  channelTitle = "Test Feed",
): string {
  const itemXml = items
    .map((item) => {
      const parts = [
        optionalTag("title", item.title),
        optionalTag("link", item.link),
        optionalTag("guid", item.guid),
        optionalTag("description", item.description),
        optionalTag("pubDate", item.pubDate),
      ].join("");
      return `<item>${parts}</item>`;
    })
    .join("");

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>${escapeXml(channelTitle)}</title>
    <link>https://example.com</link>
    <description>A test feed</description>
    ${itemXml}
  </channel>
</rss>`;
}

/** A single-item feed used by the core happy-path test. */
export const SAMPLE_RSS_XML = rssXml([
  {
    title: "Hello Feedwise",
    link: "https://example.com/articles/1",
    guid: "guid-1",
    description: "First article body",
    pubDate: "Wed, 01 Jan 2026 00:00:00 GMT",
  },
]);
