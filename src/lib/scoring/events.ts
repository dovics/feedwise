import { decay } from "./math";

export type ItemEventType = "OPEN_READER" | "OPEN_EXTERNAL" | "DISMISS";

/**
 * Signed weight of each event type before decay and same-day repeat handling.
 * `DISMISS` is the negative signal recorded when the user manually marks an
 * item as read.
 */
export const EVENT_BASE_WEIGHTS: Record<ItemEventType, number> = Object.freeze(
  {
    OPEN_READER: 0.3,
    OPEN_EXTERNAL: 0.6,
    DISMISS: -0.5,
  },
);

/** Multipliers for repeated same-type events on the same calendar day. */
const REPEAT_MULTIPLIERS = [1, 0.5, 0.25] as const;

const MS_PER_DAY = 86_400_000;

export interface EventLike {
  type: string;
  createdAt: Date;
}

function isKnownEventType(type: string): type is ItemEventType {
  return Object.prototype.hasOwnProperty.call(EVENT_BASE_WEIGHTS, type);
}

/** UTC calendar day, so grouping is stable regardless of server timezone. */
function utcDayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Aggregates one item's event signals into a raw signed sum (before the
 * `tanh` squash applied by `computeItemScore`). The caller is responsible for
 * grouping events by item.
 *
 * Rules:
 * - Each known event gets its base weight.
 * - At most 3 events of the same type per UTC calendar day count; repeats are
 *   multiplied by [1, 0.5, 0.25] in chronological order.
 * - Every counted event is multiplied by `decay(ageDays, halfLifeDays)`.
 * - Unknown event types and invalid dates are ignored.
 */
export function aggregateEventSignals(
  events: EventLike[],
  now: Date,
  halfLifeDays: number,
): number {
  const ordered = [...events]
    .filter(
      (event) =>
        isKnownEventType(event.type) &&
        Number.isFinite(event.createdAt.getTime()),
    )
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

  const seenPerDayType = new Map<string, number>();
  let sum = 0;

  for (const event of ordered) {
    const key = `${utcDayKey(event.createdAt)}|${event.type}`;
    const occurrence = seenPerDayType.get(key) ?? 0;
    if (occurrence >= REPEAT_MULTIPLIERS.length) {
      continue;
    }
    seenPerDayType.set(key, occurrence + 1);

    const ageDays = (now.getTime() - event.createdAt.getTime()) / MS_PER_DAY;
    const baseWeight = EVENT_BASE_WEIGHTS[event.type as ItemEventType];

    sum +=
      baseWeight *
      REPEAT_MULTIPLIERS[occurrence] *
      decay(ageDays, halfLifeDays);
  }

  return sum;
}

export interface TagSignal {
  tags: string[];
  weight: number;
}

export interface TagPreferenceSignal {
  score: number;
  sampleCount: number;
}

/**
 * Aggregates signed signal weights per tag with small-sample shrinkage:
 * `score = sum(w) / (sum(|w|) + 2)`, which stays in [-1, 1].
 *
 * A signal contributes once per tag even if the tag is duplicated in its list.
 * Empty/whitespace-only tags are ignored. `sampleCount` counts the signals that
 * carried the tag.
 */
export function aggregateTagSignals(
  signals: TagSignal[],
): Map<string, TagPreferenceSignal> {
  const totals = new Map<
    string,
    { sum: number; absoluteSum: number; sampleCount: number }
  >();

  for (const signal of signals) {
    const seenTags = new Set<string>();
    for (const rawTag of signal.tags) {
      const tag = rawTag.trim();
      if (tag === "" || seenTags.has(tag)) {
        continue;
      }
      seenTags.add(tag);

      const total = totals.get(tag) ?? {
        sum: 0,
        absoluteSum: 0,
        sampleCount: 0,
      };
      total.sum += signal.weight;
      total.absoluteSum += Math.abs(signal.weight);
      total.sampleCount += 1;
      totals.set(tag, total);
    }
  }

  const result = new Map<string, TagPreferenceSignal>();
  for (const [tag, total] of totals) {
    result.set(tag, {
      score: total.sum / (total.absoluteSum + 2),
      sampleCount: total.sampleCount,
    });
  }

  return result;
}
