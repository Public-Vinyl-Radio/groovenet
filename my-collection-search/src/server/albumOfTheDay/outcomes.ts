import type { SpinMedium } from "./candidates";

/**
 * What a day's picks led to (#1627), pure so the windows are tested without a
 * database.
 *
 * - **Pick hit:** a fingerprinted (`automatic`) vinyl spin of any track of a
 *   picked album, from the push until the listening day ends (03:00 the next
 *   morning by default, so evening listening counts).
 * - **Vinyl day:** any vinyl spin in the listening day, picked or not, manual
 *   or fingerprinted. Measures the "listen more" goal.
 *
 * Digital plays count for neither.
 */

export type OutcomeDay = {
  windowStart: Date;
  windowEnd: Date;
  /** When the push was queued; the hit window opens here. */
  notifiedAt: Date | null;
  /** When the picks were stored, for a day that was never pushed. */
  createdAt: Date;
};

export type OutcomePick = { slot: number; releaseId: string; friendId: number };

export type OutcomeSpin = {
  id: number;
  releaseId: string;
  friendId: number;
  playedAt: Date;
  medium: SpinMedium;
  provenance: "manual" | "automatic";
};

export type DayOutcome = {
  vinylSpins: number;
  fingerprintedSpins: number;
  hits: Array<{ slot: number; spinId: number; at: Date }>;
};

export function evaluateDay(
  day: OutcomeDay,
  picks: OutcomePick[],
  spins: OutcomeSpin[],
): DayOutcome {
  const start = day.windowStart.getTime();
  const end = day.windowEnd.getTime();
  const hitStart = (day.notifiedAt ?? day.createdAt).getTime();
  const vinyl = spins
    .filter((s) => s.medium === "vinyl")
    .filter((s) => s.playedAt.getTime() >= start && s.playedAt.getTime() < end)
    .sort((a, b) => a.playedAt.getTime() - b.playedAt.getTime() || a.id - b.id);
  const fingerprinted = vinyl.filter((s) => s.provenance === "automatic");
  const hits: DayOutcome["hits"] = [];
  for (const pick of picks) {
    const hit = fingerprinted.find(
      (s) =>
        s.releaseId === pick.releaseId &&
        s.friendId === pick.friendId &&
        s.playedAt.getTime() >= hitStart,
    );
    if (hit) hits.push({ slot: pick.slot, spinId: hit.id, at: hit.playedAt });
  }
  return { vinylSpins: vinyl.length, fingerprintedSpins: fingerprinted.length, hits };
}
