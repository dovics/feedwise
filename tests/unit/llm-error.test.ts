import { describe, expect, it } from "vitest";
import { APICallError } from "ai";
import { describeLLMError, formatEndpoint, validateLLMBaseURL, baseURLPathWarning } from "@/lib/llm-error";

const config = {
  baseURL: "http://100.80.80.96:30001/v1",
  model: "deepseek-insightst",
  apiKey: "sk-super-secret-key",
};

function apiCallError(statusCode: number, responseBody?: string, message = "boom") {
  return new APICallError({
    message,
    url: "http://100.80.80.96:30001/v1/responses",
    requestBodyValues: {},
    statusCode,
    responseBody,
  });
}

describe("formatEndpoint", () => {
  it("keeps only scheme, host and port", () => {
    expect(formatEndpoint("http://100.80.80.96:30001/v1?foo=bar")).toBe("http://100.80.80.96:30001");
    expect(formatEndpoint("https://api.example.com/some/path/v1")).toBe("https://api.example.com");
  });

  it("falls back to the raw value when the URL cannot be parsed", () => {
    expect(formatEndpoint("http://host:30001i/v1")).toBe("http://host:30001i/v1");
  });
});

describe("describeLLMError", () => {
  it("explains 401 with status, upstream message, endpoint and model but never the key", () => {
    const error = apiCallError(
      401,
      JSON.stringify({ error: { message: "Incorrect API key provided" } }),
    );
    const message = describeLLMError(error, config);

    expect(message).toContain("401");
    expect(message).toContain("Unauthorized");
    expect(message).toContain("Incorrect API key provided");
    expect(message).toContain("http://100.80.80.96:30001");
    expect(message).toContain("deepseek-insightst");
    expect(message).toContain("OPENAI_API_KEY");
    expect(message).not.toContain("sk-super-secret-key");
    expect(message).not.toContain("/v1");
  });

  it("points 403 at the API key as well", () => {
    const message = describeLLMError(apiCallError(403), config);
    expect(message).toContain("403");
    expect(message).toContain("OPENAI_API_KEY");
  });

  it("points 404 at the base URL path and model name", () => {
    const message = describeLLMError(apiCallError(404, "Not Found"), config);
    expect(message).toContain("404");
    expect(message).toContain("OPENAI_BASE_URL");
    expect(message).toContain("deepseek-insightst");
  });

  it("points 429 at rate limiting", () => {
    const message = describeLLMError(apiCallError(429), config);
    expect(message).toContain("429");
    expect(message).toContain("限流");
  });

  it("points 5xx at an upstream outage", () => {
    const message = describeLLMError(apiCallError(503), config);
    expect(message).toContain("503");
    expect(message).toContain("上游");
  });

  it("redacts the API key even when the upstream echoes it", () => {
    const error = apiCallError(
      401,
      JSON.stringify({ error: { message: "bad key sk-super-secret-key" } }),
    );
    const message = describeLLMError(error, config);
    expect(message).not.toContain("sk-super-secret-key");
    expect(message).toContain("***");
  });

  it("falls back to a connection-failure message for non-API errors", () => {
    const message = describeLLMError(new TypeError("fetch failed"), config);
    expect(message).toContain("连接");
    expect(message).toContain("fetch failed");
    expect(message).toContain("http://100.80.80.96:30001");
    expect(message).toContain("deepseek-insightst");
    expect(message).not.toContain("sk-super-secret-key");
  });

  it("unwraps the last attempt of a retry error", () => {
    const retry = Object.assign(new Error("Failed after 3 attempts. Last error: boom"), {
      name: "AI_RetryError",
      lastError: apiCallError(503, JSON.stringify({ error: { message: "upstream busy" } })),
    });
    const message = describeLLMError(retry, config);
    expect(message).toContain("503");
    expect(message).toContain("upstream busy");
    expect(message).toContain("deepseek-insightst");
    expect(message).not.toContain("sk-super-secret-key");
  });

  it("unwraps the last attempt of a retry error whose cause was a connection failure", () => {
    const retry = Object.assign(new Error("Failed after 3 attempts."), {
      name: "AI_RetryError",
      lastError: new APICallError({
        message: "Cannot connect to API: bad port",
        url: "http://100.80.80.96:30001/v1/responses",
        requestBodyValues: {},
      }),
    });
    const message = describeLLMError(retry, config);
    expect(message).toContain("连接");
    expect(message).toContain("Cannot connect to API");
    expect(message).not.toContain("sk-super-secret-key");
  });
});

describe("validateLLMBaseURL", () => {
  it("rejects a URL with an invalid port and names the config key", () => {
    const result = validateLLMBaseURL("http://100.80.80.96:30001i/v1");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain("OPENAI_BASE_URL");
    expect(result.message).toContain("http://100.80.80.96:30001i/v1");
    expect(result.message).toContain("不是合法 URL");
  });

  it("accepts a valid URL", () => {
    expect(validateLLMBaseURL("http://100.80.80.96:30001/v1").ok).toBe(true);
  });
});

describe("baseURLPathWarning", () => {
  it("warns when the base URL does not end with /v1", () => {
    expect(baseURLPathWarning("http://host:30001/api")).toContain("/v1");
    expect(baseURLPathWarning("http://host:30001/v1/")).toBeNull();
    expect(baseURLPathWarning("http://host:30001/v1")).toBeNull();
  });
});
