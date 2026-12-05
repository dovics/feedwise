import { describe, expect, it } from "vitest";
import { parseHTML } from "linkedom";
import { sanitizeArticleHtml } from "@/lib/sanitize-html";

/** Parses the sanitized fragment so assertions see the DOM, not string quirks. */
function parseFragment(html: string) {
  const { document } = parseHTML(`<!DOCTYPE html><html><body>${html}</body></html>`);
  return document;
}

describe("sanitizeArticleHtml", () => {
  it("removes script nodes and their content", () => {
    const out = sanitizeArticleHtml("<p>before</p><script>alert(1)</script><p>after</p>");

    expect(out).not.toMatch(/script/i);
    expect(out).not.toContain("alert(1)");
    expect(out).toContain("before");
    expect(out).toContain("after");
  });

  it("strips event handler attributes but keeps the image", () => {
    const out = sanitizeArticleHtml('<img src="https://cdn.example.com/a.png" onerror="alert(1)" alt="pic">');
    const document = parseFragment(out);
    const img = document.querySelector("img");

    expect(img).not.toBeNull();
    expect(img?.getAttribute("onerror")).toBeNull();
    expect(img?.getAttribute("src")).toBe("https://cdn.example.com/a.png");
    expect(img?.getAttribute("alt")).toBe("pic");
  });

  it("removes javascript: hrefs", () => {
    const out = sanitizeArticleHtml('<a href="javascript:alert(1)">click</a>');
    const link = parseFragment(out).querySelector("a");

    expect(link).not.toBeNull();
    expect(link?.getAttribute("href")).toBeNull();
    expect(link?.textContent).toBe("click");
  });

  it("removes obfuscated javascript: hrefs", () => {
    const out = sanitizeArticleHtml('<a href="java&#115;cript:alert(1)">x</a><a href="java\nscript:alert(2)">y</a>');

    expect(out).not.toMatch(/javascript:/i);
  });

  it("removes iframe nodes entirely", () => {
    const out = sanitizeArticleHtml('<p>keep</p><iframe src="https://evil.example/embed"></iframe>');

    expect(out).not.toMatch(/iframe/i);
    expect(out).not.toContain("evil.example");
    expect(out).toContain("keep");
  });

  it("removes inline styles so the reader settings win", () => {
    const out = sanitizeArticleHtml('<p style="position:fixed;top:0;color:red">text</p>');
    const paragraph = parseFragment(out).querySelector("p");

    expect(paragraph?.getAttribute("style")).toBeNull();
    expect(paragraph?.textContent).toBe("text");
  });

  it("keeps the whitelisted article structure intact", () => {
    const input =
      "<p>intro <strong>bold</strong> <em>em</em><br></p>" +
      "<h2>Heading</h2><blockquote>quote</blockquote>" +
      "<ul><li>one</li><li>two</li></ul><ol><li>1</li></ol>" +
      "<pre><code>const x = 1;</code></pre>" +
      '<table><thead><tr><th colspan="2">h</th></tr></thead><tbody><tr><td rowspan="2">a</td><td>b</td></tr></tbody></table>' +
      "<figure><img src=\"https://cdn.example.com/i.png\"><figcaption>cap</figcaption></figure><hr>";

    const out = sanitizeArticleHtml(input);
    const document = parseFragment(out);

    for (const tag of ["p", "strong", "em", "br", "h2", "blockquote", "ul", "li", "ol", "pre", "code", "table", "thead", "tbody", "tr", "th", "td", "figure", "img", "figcaption", "hr"]) {
      expect(document.querySelector(tag), tag).not.toBeNull();
    }
    expect(document.querySelector("th")?.getAttribute("colspan")).toBe("2");
    expect(document.querySelector("td")?.getAttribute("rowspan")).toBe("2");
  });

  it("unwraps unknown containers instead of dropping their text", () => {
    const out = sanitizeArticleHtml('<div class="page"><section><span>hello</span> world</section></div>');

    expect(out).not.toMatch(/div|section|span/i);
    expect(out).toContain("hello");
    expect(out).toContain("world");
  });

  it("makes relative image and link URLs absolute using the base URL", () => {
    const out = sanitizeArticleHtml('<p><img src="/img/a.png"></p><p><a href="posts/1">next</a></p>', {
      baseUrl: "https://blog.example.com/articles/hello",
    });
    const document = parseFragment(out);

    expect(document.querySelector("img")?.getAttribute("src")).toBe("https://blog.example.com/img/a.png");
    expect(document.querySelector("a")?.getAttribute("href")).toBe("https://blog.example.com/articles/posts/1");
  });

  it("allows data: image sources but not data:text/html", () => {
    const out = sanitizeArticleHtml(
      '<img src="data:image/png;base64,AAAA"><img src="data:text/html;base64,PHNjcmlwdD4=">',
    );
    const images = parseFragment(out).querySelectorAll("img");

    expect(images[0].getAttribute("src")).toBe("data:image/png;base64,AAAA");
    expect(images[1].getAttribute("src")).toBeNull();
  });

  it("drops non-http schemes such as mailto and file", () => {
    const out = sanitizeArticleHtml('<a href="mailto:x@example.com">m</a><a href="file:///etc/passwd">f</a>');

    expect(out).not.toContain("mailto");
    expect(out).not.toContain("file:");
  });

  it("keeps in-page fragment links", () => {
    const out = sanitizeArticleHtml('<a href="#section-2">jump</a>');

    expect(parseFragment(out).querySelector("a")?.getAttribute("href")).toBe("#section-2");
  });

  it("removes comments and non-element noise", () => {
    const out = sanitizeArticleHtml("<p>a</p><!-- secret --><style>.x{display:none}</style><p>b</p>");

    expect(out).not.toContain("secret");
    expect(out).not.toMatch(/style/i);
    expect(out).toContain("a");
    expect(out).toContain("b");
  });

  it("does not double-unwrap or drop text through nested unknown wrappers", () => {
    const out = sanitizeArticleHtml(
      '<div class="a"><div class="b"><span>deep</span></div><p>para</p></div>',
    );

    expect(out).not.toMatch(/div|span/i);
    expect(out).toContain("<p>para</p>");
    expect(out).toContain("deep");
  });

  it("removes nested dangerous tags inside an unknown wrapper", () => {
    const out = sanitizeArticleHtml(
      '<div><script>alert(1)</script><p>ok</p><iframe src="x"></iframe></div>',
    );

    expect(out).not.toMatch(/script|iframe/i);
    expect(out).not.toContain("alert");
    expect(out).toContain("ok");
  });

  it("removes uppercase and mixed-case dangerous tags", () => {
    const out = sanitizeArticleHtml("<P>ok</P><SCRIPT>alert(1)</SCRIPT><ScRiPt>alert(2)</ScRiPt>");

    expect(out).not.toMatch(/script/i);
    expect(out).not.toContain("alert");
    expect(out).toContain("ok");
  });

  it("removes inline handlers regardless of case and leading whitespace", () => {
    const out = sanitizeArticleHtml('<img src="https://x.example/a.png" ONERROR=alert(1) onLoad="x()">');

    expect(out).not.toMatch(/onerror|onload/i);
  });

  it("returns an empty string for empty input", () => {
    expect(sanitizeArticleHtml("")).toBe("");
  });
});
