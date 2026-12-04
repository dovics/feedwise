import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

/**
 * Feed title filters are authored as JavaScript regexes (`new RegExp(p, "i")`,
 * see `compileTitleFilter` in `src/lib/sync/sync-feed.ts`). `/api/items` pushes
 * them into Postgres so pagination counts rows *after* filtering. ARE is close
 * to a JavaScript regex but disagrees on a few constructs, which are rewritten
 * here so both engines exclude the same titles:
 *
 * - `(?p)` gives `.` / `^` / `$` JavaScript's whole-string meaning (ARE's
 *   default makes `.` match newlines and treats them as line anchors). The
 *   remaining difference is `.` matching `\r`, which ARE's `(?p)` does not
 *   exclude; titles effectively never carry a bare `\r`.
 * - `\b` / `\B` outside a bracket expression: ARE uses `\y` / `\Y` and reads
 *   `\b` as backspace (which is also what it means *inside* brackets in both
 *   engines, so there it is left alone).
 * - `\w`, `\d` are ASCII-only in JavaScript but locale-aware in ARE (`'中' ~
 *   '\w'` is true there), so they are expanded to explicit ranges. Inside a
 *   bracket expression `\W` / `\D` cannot be expanded without nesting brackets
 *   and keep ARE's wider meaning.
 * - `(?<name> …)` named capture groups are rejected by ARE (it wants
 *   `(?'name' …)`). A filter only tests, so the name is dropped. Lookbehind
 *   `(?<= …)` / `(?<! …)` works as-is.
 *
 * Not translated: ARE-only escapes such as `\A` / `\Z` / `\Q … \E` do not mean
 * the same thing in JavaScript, so a filter using them was already matching
 * literally there; such patterns are reported unsupported instead of silently
 * changing behaviour. `\s` / `\S` also differ (ARE omits Unicode spaces), which
 * only makes the database filter slightly narrower and is accepted.
 */

export type TitleFilterTranslation =
  | { supported: true; pattern: string }
  | { supported: false; reason: string };

const UNSUPPORTED_ESCAPES = new Set(["A", "Z", "z", "G", "Q", "E", "y", "Y", "m", "M"]);

export function translateTitleFilterToPostgres(
  pattern: string,
): TitleFilterTranslation {
  let translated = "";
  let inCharacterClass = false;

  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i];

    if (char === "\\") {
      const next = pattern[i + 1];
      if (next === undefined) {
        // A trailing lone backslash is invalid in JavaScript, so validation
        // rejects the pattern before it reaches this function.
        translated += char;
        continue;
      }

      const escape = translateEscape(next, inCharacterClass);
      if (typeof escape !== "string") {
        return escape;
      }
      translated += escape;
      i += 1;
      continue;
    }

    // `(?<name> …)` is a named capture group; `(?<= …)` / `(?<! …)` start with
    // `(?<` too but have no `>` before their body.
    if (!inCharacterClass && pattern.startsWith("(?<", i)) {
      const nameEnd = pattern.indexOf(">", i + 3);
      const name = nameEnd === -1 ? null : pattern.slice(i + 3, nameEnd);
      if (name !== null && /^[A-Za-z_$][\w$]*$/.test(name)) {
        translated += "(?:";
        i = nameEnd;
        continue;
      }
    }

    if (!inCharacterClass && char === "[") {
      inCharacterClass = true;
    } else if (inCharacterClass && char === "]") {
      inCharacterClass = false;
    }

    translated += char;
  }

  return { supported: true, pattern: `(?p)${translated}` };
}

function translateEscape(
  next: string,
  inCharacterClass: boolean,
): string | TitleFilterTranslation {
  switch (next) {
    case "b":
      // JS word boundary; inside brackets it is the backspace character.
      return inCharacterClass ? "\\b" : "\\y";
    case "B":
      return inCharacterClass ? "\\B" : "\\Y";
    case "w":
      return inCharacterClass ? "A-Za-z0-9_" : "[A-Za-z0-9_]";
    case "d":
      return inCharacterClass ? "0-9" : "[0-9]";
    case "W":
      return inCharacterClass ? "\\W" : "[^A-Za-z0-9_]";
    case "D":
      return inCharacterClass ? "\\D" : "[^0-9]";
    default:
      if (UNSUPPORTED_ESCAPES.has(next)) {
        return {
          supported: false,
          reason: `\\${next} does not mean the same thing in Postgres`,
        };
      }
      return `\\${next}`;
  }
}

const PATTERN_CACHE_LIMIT = 200;

/**
 * Postgres compiles a regex the first time it is evaluated, so `'' ~* pattern`
 * is a cheap, data-free validity check. Results are cached per pattern: feeds
 * change rarely while page requests are frequent.
 */
const postgresPatternSupport = new Map<string, boolean>();

export function isInvalidRegularExpressionError(error: unknown): boolean {
  const err = error as { code?: unknown; meta?: { code?: unknown; message?: unknown } } | null;
  if (err?.code !== "P2010") {
    return false;
  }
  // P2010 carries the Postgres SQLSTATE in `meta.code`; `2201B` is
  // invalid_regular_expression.
  if (err.meta?.code === "2201B") {
    return true;
  }
  return typeof err.meta?.message === "string"
    && err.meta.message.includes("invalid regular expression");
}

/**
 * Returns whether Postgres can compile `pattern` (already translated). Errors
 * other than "invalid regular expression" are re-thrown: a broken connection
 * must not silently turn into "filter ignored".
 */
export async function isPostgresPatternSupported(pattern: string): Promise<boolean> {
  const cached = postgresPatternSupport.get(pattern);
  if (cached !== undefined) {
    return cached;
  }

  let supported = true;
  try {
    await prisma.$queryRaw(Prisma.sql`SELECT '' ~* ${pattern} AS supported`);
  } catch (error) {
    if (!isInvalidRegularExpressionError(error)) {
      throw error;
    }
    supported = false;
  }

  if (postgresPatternSupport.size >= PATTERN_CACHE_LIMIT) {
    postgresPatternSupport.clear();
  }
  postgresPatternSupport.set(pattern, supported);
  return supported;
}

/** Test-only reset for the validity cache. */
export function resetTitleFilterPatternCache(): void {
  postgresPatternSupport.clear();
}
