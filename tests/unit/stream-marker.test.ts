import { describe, expect, it } from "vitest";
import { formatStreamErrorMarker, splitStreamError, STREAM_ERROR_PREFIX } from "@/lib/stream-marker";

describe("formatStreamErrorMarker", () => {
  it("wraps the reason in an HTML comment that Markdown hides", () => {
    const marker = formatStreamErrorMarker("上游连接中断");
    expect(marker.startsWith(prefix())).toBe(true);
    expect(marker.endsWith("-->")).toBe(true);
    expect(marker).toContain("上游连接中断");
  });

  it("strips characters that would close the comment early", () => {
    const marker = formatStreamErrorMarker("bad --> close");
    expect(marker.match(/-->/g)).toHaveLength(1);
  });
});

describe("splitStreamError", () => {
  it("returns the content untouched when there is no marker", () => {
    expect(splitStreamError("## hello\n\nworld")).toEqual({ content: "## hello\n\nworld", error: null });
  });

  it("separates the prose produced before the failure from the marker", () => {
    const content = `## hello\n\npartial${formatStreamErrorMarker("上游连接中断，摘要可能不完整")}`;
    const result = splitStreamError(content);
    expect(result.content).toBe("## hello\n\npartial");
    expect(result.error).toBe("上游连接中断，摘要可能不完整");
  });

  it("keeps only the last marker when several are present", () => {
    const content = `a${formatStreamErrorMarker("first")}b${formatStreamErrorMarker("second")}`;
    const result = splitStreamError(content);
    expect(result.content).toBe(`a${formatStreamErrorMarker("first")}b`);
    expect(result.error).toBe("second");
  });
});

function prefix() {
  return STREAM_ERROR_PREFIX;
}
