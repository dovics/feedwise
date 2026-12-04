import { describe, expect, it, vi } from "vitest";
import { singleFlight } from "@/lib/single-flight";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("singleFlight", () => {
  it("runs the work once for concurrent callers sharing a key", async () => {
    const gate = deferred<string>();
    const work = vi.fn(() => gate.promise);

    const first = singleFlight("u1:2026-12-04", work);
    const second = singleFlight("u1:2026-12-04", work);

    expect(work).toHaveBeenCalledTimes(1);

    gate.resolve("summary");

    await expect(first).resolves.toBe("summary");
    await expect(second).resolves.toBe("summary");
  });

  it("starts fresh work once the previous call has settled", async () => {
    const work = vi.fn(async () => "value");

    await expect(singleFlight("key", work)).resolves.toBe("value");
    await expect(singleFlight("key", work)).resolves.toBe("value");

    expect(work).toHaveBeenCalledTimes(2);
  });

  it("keeps different keys independent", async () => {
    const gate = deferred<string>();
    const firstWork = vi.fn(() => gate.promise);
    const secondWork = vi.fn(async () => "other");

    const first = singleFlight("a", firstWork);
    const second = singleFlight("b", secondWork);

    expect(firstWork).toHaveBeenCalledTimes(1);
    expect(secondWork).toHaveBeenCalledTimes(1);

    gate.resolve("a");
    await expect(first).resolves.toBe("a");
    await expect(second).resolves.toBe("other");
  });

  it("delivers a rejection to every sharer and clears the entry", async () => {
    const gate = deferred<string>();
    const work = vi.fn(() => gate.promise);

    const first = singleFlight("k", work);
    const second = singleFlight("k", work);

    gate.reject(new Error("boom"));

    await expect(first).rejects.toThrow("boom");
    await expect(second).rejects.toThrow("boom");

    const retry = vi.fn(async () => "ok");
    await expect(singleFlight("k", retry)).resolves.toBe("ok");
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("does not leak an entry after a successful call", async () => {
    await singleFlight("leak-check", async () => 1);

    const work = vi.fn(async () => 2);
    await singleFlight("leak-check", work);

    expect(work).toHaveBeenCalledTimes(1);
  });
});
