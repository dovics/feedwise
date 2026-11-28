import { describe, expect, it } from "vitest";
import {
  EVENT_BASE_WEIGHTS,
  aggregateEventSignals,
  aggregateTagSignals,
} from "@/lib/scoring/events";

const NOW = new Date("2026-01-10T12:00:00.000Z");
const DAY = 86_400_000;
const NO_DECAY = 1_000_000_000;

function at(iso: string): Date {
  return new Date(iso);
}

describe("EVENT_BASE_WEIGHTS", () => {
  it("uses the specified base weights", () => {
    expect(EVENT_BASE_WEIGHTS.OPEN_READER).toBe(0.3);
    expect(EVENT_BASE_WEIGHTS.OPEN_EXTERNAL).toBe(0.6);
    expect(EVENT_BASE_WEIGHTS.DISMISS).toBe(-0.5);
  });
});

describe("aggregateEventSignals", () => {
  it("returns 0 with no events", () => {
    expect(aggregateEventSignals([], NOW, 30)).toBe(0);
  });

  it("applies each base weight", () => {
    expect(
      aggregateEventSignals([{ type: "OPEN_READER", createdAt: NOW }], NOW, 30),
    ).toBeCloseTo(0.3, 10);
    expect(
      aggregateEventSignals(
        [{ type: "OPEN_EXTERNAL", createdAt: NOW }],
        NOW,
        30,
      ),
    ).toBeCloseTo(0.6, 10);
    expect(
      aggregateEventSignals([{ type: "DISMISS", createdAt: NOW }], NOW, 30),
    ).toBeCloseTo(-0.5, 10);
  });

  it("discounts same-day repeats as 1/0.5/0.25 and ignores the 4th", () => {
    const repeats = Array.from({ length: 4 }, () => ({
      type: "OPEN_READER",
      createdAt: NOW,
    }));
    expect(aggregateEventSignals(repeats, NOW, NO_DECAY)).toBeCloseTo(
      0.3 + 0.15 + 0.075,
      10,
    );
  });

  it("counts first occurrences on separate days independently", () => {
    const events = [
      { type: "OPEN_READER", createdAt: at("2026-01-10T01:00:00.000Z") },
      { type: "OPEN_READER", createdAt: at("2026-01-09T01:00:00.000Z") },
    ];
    expect(aggregateEventSignals(events, NOW, NO_DECAY)).toBeCloseTo(0.6, 6);
  });

  it("applies time decay to every event", () => {
    const ninetyDaysAgo = new Date(NOW.getTime() - 90 * DAY);
    expect(
      aggregateEventSignals(
        [{ type: "OPEN_EXTERNAL", createdAt: ninetyDaysAgo }],
        NOW,
        90,
      ),
    ).toBeCloseTo(0.3, 6);
  });

  it("accumulates DISMISS signals", () => {
    const events = [
      { type: "DISMISS", createdAt: at("2026-01-10T01:00:00.000Z") },
      { type: "DISMISS", createdAt: at("2026-01-09T01:00:00.000Z") },
    ];
    expect(aggregateEventSignals(events, NOW, NO_DECAY)).toBeCloseTo(-1, 6);
  });

  it("ignores unknown event types and invalid dates", () => {
    const events = [
      { type: "CLICK", createdAt: NOW },
      { type: "OPEN_READER", createdAt: new Date("not a date") },
      { type: "OPEN_READER", createdAt: NOW },
    ];
    expect(aggregateEventSignals(events, NOW, NO_DECAY)).toBeCloseTo(0.3, 10);
  });
});

describe("aggregateTagSignals", () => {
  it("smooths signed weights with sum(w)/(sum|w|+2)", () => {
    const result = aggregateTagSignals([
      { tags: ["ai"], weight: 1 },
      { tags: ["ai"], weight: 1 },
      { tags: ["ai"], weight: -1 },
    ]);

    expect(result.get("ai")?.score).toBeCloseTo(0.2, 10);
    expect(result.get("ai")?.sampleCount).toBe(3);
  });

  it("is symmetric for a single negative signal", () => {
    const result = aggregateTagSignals([{ tags: ["ai"], weight: -1 }]);
    expect(result.get("ai")?.score).toBeCloseTo(-1 / 3, 10);
    expect(result.get("ai")?.sampleCount).toBe(1);
  });

  it("credits every tag of a signal", () => {
    const result = aggregateTagSignals([
      { tags: ["ai", "rust"], weight: 2 },
    ]);
    expect(result.get("ai")?.score).toBeCloseTo(2 / 4, 10);
    expect(result.get("rust")?.score).toBeCloseTo(2 / 4, 10);
  });

  it("counts a repeated tag once per signal", () => {
    const result = aggregateTagSignals([
      { tags: ["ai", "ai"], weight: 1 },
    ]);
    expect(result.get("ai")?.sampleCount).toBe(1);
    expect(result.get("ai")?.score).toBeCloseTo(1 / 3, 10);
  });

  it("returns an empty map for no signals", () => {
    expect(aggregateTagSignals([]).size).toBe(0);
  });
});
