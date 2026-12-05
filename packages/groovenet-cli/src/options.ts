import { InvalidArgumentError } from "commander";
import { ALBUM_OWNERSHIPS, type AlbumOwnership } from "@groovenet/contracts";

/**
 * Parse a numeric option.
 *
 * Commander calls a coercion function as `(value, previous)`, so passing bare
 * `parseInt` alongside a default silently turns that default into the **radix**:
 *
 *     .option("--limit <n>", "…", parseInt, 20)   // parseInt("15", 20) === 25
 *     .option("--minutes <n>", "…", parseInt, 60) // radix out of range -> NaN
 *
 * Neither fails loudly. The first quietly returns the wrong number of results,
 * the second yields NaN and whatever that does downstream — `setTimeout(NaN)`
 * fires immediately, so a poll interval becomes a busy loop.
 *
 * This ignores `previous`, parses base 10, and rejects nonsense outright rather
 * than letting NaN travel.
 */
export function intOption(value: string): number {
  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed)) {
    throw new InvalidArgumentError("expected a number");
  }
  return parsed;
}

/** `intOption`, refusing anything below `min` (default 0). */
export function boundedIntOption(min = 0) {
  return (value: string): number => {
    const parsed = intOption(value);
    if (parsed < min) {
      throw new InvalidArgumentError(`must be ${min} or greater`);
    }
    return parsed;
  };
}

const SEARCH_MODES = ["lexical", "semantic", "hybrid"] as const;
export type SearchModeOption = (typeof SEARCH_MODES)[number];

/** `--mode` for track search: lexical (words), semantic (meaning) or hybrid. */
export function searchModeOption(value: string): SearchModeOption {
  const mode = value.toLowerCase();
  if (!(SEARCH_MODES as readonly string[]).includes(mode)) {
    throw new InvalidArgumentError(`expected one of: ${SEARCH_MODES.join(", ")}`);
  }
  return mode as SearchModeOption;
}

/** A repeatable option: `--genre a --genre b` collects `["a", "b"]`. */
export function collectOption(value: string, previous: string[] | undefined): string[] {
  return [...(previous ?? []), value];
}

/**
 * Parse `--ownership owned,wanted` (#1384): a comma list of album ownerships,
 * deduplicated, in the server's order. Anything else is refused by name.
 */
export function ownershipOption(value: string): AlbumOwnership[] {
  const parts = value
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  const unknown = parts.filter((part) => !(ALBUM_OWNERSHIPS as readonly string[]).includes(part));
  if (parts.length === 0 || unknown.length > 0) {
    throw new InvalidArgumentError(
      `expected a comma list of ${ALBUM_OWNERSHIPS.join(", ")}` +
        (unknown.length ? ` (got ${unknown.join(", ")})` : ""),
    );
  }
  return ALBUM_OWNERSHIPS.filter((ownership) => parts.includes(ownership));
}
