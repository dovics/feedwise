import { describe, expect, it } from "vitest";
import { shouldPollFirstPage } from "@/lib/client/polling";

describe("shouldPollFirstPage", () => {
  it("allows polling only on the first page", () => {
    expect(shouldPollFirstPage(1)).toBe(true);
  });

  it("skips polling once more pages are loaded", () => {
    expect(shouldPollFirstPage(2)).toBe(false);
    expect(shouldPollFirstPage(7)).toBe(false);
  });
});
