import { describe, expect, it, vi } from "vitest";
import {
  extractArticle,
  isBlockedHost,
  parseHostBlocklist,
} from "@/lib/sync/content-extract";

const ARTICLE_HTML = `<!doctype html>
<html><head><title>Test Post</title></head>
<body>
  <nav><a href="/">Home</a><a href="/about">About</a></nav>
  <div class="promo">Subscribe to our newsletter!</div>
  <article>
    <h1>The Real Title</h1>
    <p>This is the first paragraph of the article body. It is long enough that
    Readability picks it as the main content of the page instead of the
    navigation or the promotional widgets around it.</p>
    <p>Here is a second paragraph with a <a href="/relative/link">relative link</a>
    and an <img src="/images/photo.png" alt="photo"> illustration.</p>
    <ul><li>first point</li><li>second point</li></ul>
    <pre><code>const answer = 42;</code></pre>
  </article>
  <footer>Copyright notice</footer>
</body></html>`;

describe("parseHostBlocklist", () => {
  it("splits, trims, lowercases and drops empty entries", () => {
    expect(
      parseHostBlocklist(" t.me , Telegram.ORG,,news.ycombinator.com "),
    ).toEqual(["t.me", "telegram.org", "news.ycombinator.com"]);
  });

  it("returns an empty list for a blank value", () => {
    expect(parseHostBlocklist("")).toEqual([]);
    expect(parseHostBlocklist("  , ,")).toEqual([]);
  });
});

describe("isBlockedHost", () => {
  const blocklist = ["t.me", "telegram.*", "news.ycombinator.com", "producthunt.com", "v2ex.com"];

  it.each([
    "https://t.me/somechannel/123",
    "https://telegram.org/blog/post",
    "https://www.telegram.me/x",
    "https://news.ycombinator.com/item?id=1",
    "https://www.producthunt.com/posts/x",
    "https://v2ex.com/t/12345",
  ])("blocks %s", (url) => {
    expect(isBlockedHost(url, blocklist)).toBe(true);
  });

  it.each([
    "https://sspai.com/post/1",
    "https://www.ruanyifeng.com/blog/1.html",
    "https://t.me.example.com/not-telegram",
    "not a url",
  ])("allows %s", (url) => {
    expect(isBlockedHost(url, blocklist)).toBe(false);
  });

  it("treats a null or blank link as not blockable (the queue skips it separately)", () => {
    expect(isBlockedHost(null, blocklist)).toBe(false);
    expect(isBlockedHost("", blocklist)).toBe(false);
  });
});

describe("extractArticle", () => {
  it("extracts the article body and drops navigation and footers", async () => {
    const result = await extractArticle("https://blog.example.com/posts/test", {
      fetchImpl: vi.fn(async () => new Response(ARTICLE_HTML, { status: 200 })),
    });

    expect(result).not.toBeNull();
    expect(result?.html).toContain("first paragraph of the article");
    expect(result?.html).not.toContain("newsletter");
    expect(result?.html).not.toContain("Copyright");
    expect(result?.textLength).toBeGreaterThan(200);
  });

  it("returns sanitized HTML with absolute URLs resolved against the page URL", async () => {
    const result = await extractArticle("https://blog.example.com/posts/test", {
      fetchImpl: vi.fn(async () => new Response(ARTICLE_HTML, { status: 200 })),
    });

    expect(result?.html).toContain('href="https://blog.example.com/relative/link"');
    expect(result?.html).toContain('src="https://blog.example.com/images/photo.png"');
    expect(result?.html).toContain("<pre>");
    expect(result?.html).toContain("<li>");
  });

  it("resolves URLs against the final redirected URL", async () => {
    const page = `<!doctype html><html><body><article><p>${"long article words ".repeat(30)}</p><img src="a.png"></article></body></html>`;
    // `Response.url` is the settled URL after redirects; a short link lands
    // somewhere else, and relative assets must resolve against the landing
    // URL rather than the requested one.
    const fakeResponse = {
      ok: true,
      status: 200,
      url: "https://blog.example.com/final/article",
      headers: new Headers({ "content-type": "text/html" }),
      text: async () => page,
    } as unknown as Response;
    const result = await extractArticle("https://short.example/abc", {
      fetchImpl: vi.fn(async () => fakeResponse),
    });

    expect(result?.html).toContain('src="https://blog.example.com/final/a.png"');
  });

  it("returns null when the page has no readable article", async () => {
    const result = await extractArticle("https://example.com/", {
      fetchImpl: vi.fn(async () => new Response("<html><body><p>hi</p></body></html>", { status: 200 })),
    });

    expect(result).toBeNull();
  });

  it("returns null and does not throw on a non-2xx response", async () => {
    const result = await extractArticle("https://example.com/404", {
      fetchImpl: vi.fn(async () => new Response("not found", { status: 404 })),
    });

    expect(result).toBeNull();
  });

  it("returns null when the network request throws", async () => {
    const result = await extractArticle("https://example.com/down", {
      fetchImpl: vi.fn(async () => {
        throw new Error("ECONNREFUSED");
      }),
    });

    expect(result).toBeNull();
  });

  it("returns null when the sanitized body is under the text threshold", async () => {
    const thin =
      "<html><body><article><p>" + "short text. ".repeat(5) + "</p></article></body></html>";
    const result = await extractArticle("https://example.com/thin", {
      fetchImpl: vi.fn(async () => new Response(thin, { status: 200 })),
    });

    expect(result).toBeNull();
  });

  it("marks the extracted HTML as already sanitized-by-design (no script survives)", async () => {
    const evil = `<html><body><article>
      <p>${"long article text ".repeat(20)}</p>
      <script>steal()</script>
      <img src=x onerror="alert(1)">
    </article></body></html>`;
    const result = await extractArticle("https://example.com/evil", {
      fetchImpl: vi.fn(async () => new Response(evil, { status: 200 })),
    });

    expect(result?.html).not.toContain("<script");
    expect(result?.html).not.toContain("onerror");
  });
});
