import { describe, expect, it } from "vitest";
import { readSummaryError, finalizeStream } from "@/lib/client/summary-client";
import { formatStreamErrorMarker } from "@/lib/stream-marker";

describe("readSummaryError", () => {
  it("returns the backend error message from a JSON body", async () => {
    const response = new Response(JSON.stringify({ error: "上游 LLM 请求失败：401 Unauthorized" }), {
      status: 502,
      headers: { "content-type": "application/json" },
    });
    await expect(readSummaryError(response, "网络错误")).resolves.toBe(
      "上游 LLM 请求失败：401 Unauthorized",
    );
  });

  it("falls back to the given message when the body is not JSON", async () => {
    const response = new Response("<html>bad gateway</html>", { status: 502 });
    await expect(readSummaryError(response, "网络错误，请稍后重试")).resolves.toBe("网络错误，请稍后重试");
  });

  it("falls back when the JSON body has no error field", async () => {
    const response = new Response(JSON.stringify({ ok: false }), { status: 500 });
    await expect(readSummaryError(response, "网络错误，请稍后重试")).resolves.toBe("网络错误，请稍后重试");
  });

  it("falls back when the body is empty", async () => {
    const response = new Response("", { status: 504 });
    await expect(readSummaryError(response, "网络错误，请稍后重试")).resolves.toBe("网络错误，请稍后重试");
  });
});

describe("finalizeStream", () => {
  it("saves clean content as-is", () => {
    expect(finalizeStream("## hello")).toEqual({
      content: "## hello",
      error: null,
      shouldSave: true,
      empty: false,
    });
  });

  it("keeps partial content, reports the interruption and refuses to save", () => {
    const raw = `## hello\n\npartial${formatStreamErrorMarker("上游连接中断，摘要可能不完整")}`;
    const result = finalizeStream(raw);
    expect(result.content).toBe("## hello\n\npartial");
    expect(result.error).toBe("上游连接中断，摘要可能不完整");
    expect(result.shouldSave).toBe(false);
    expect(result.empty).toBe(false);
  });

  it("does not treat an empty stream as savable", () => {
    expect(finalizeStream("")).toEqual({
      content: "",
      error: null,
      shouldSave: false,
      empty: true,
    });
  });
});
