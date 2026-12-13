// How you said it, across cases: the small trend the live case's delivery rating adds up to (issue #257).
//
// Only a live case ever carries a delivery rating, and a member can start four of them in a day and twelve in a week, so this is a
// handful of numbers and is read as a handful of numbers. Cases with no delivery rating are not part of it at all.
import { sortDesc } from './stats';
import { DELIVERY_SKILL_KEY, type CaseRecord } from './types';

/** How many of the most recent ratings the screen shows. */
export const DELIVERY_RECENT = 5;

/** Below this many rated cases there is no trend to speak of, and nothing is shown. */
export const DELIVERY_MIN_CASES = 3;

export interface DeliveryTrend {
  /** The last few ratings, newest first. */
  recent: number[];
  /** The mean of every rated case, to one decimal place; null when none is rated. */
  average: number | null;
  /** How many cases carry a delivery rating. */
  count: number;
}

/** The member's delivery ratings: the newest few, the average of all of them, and how many there are. */
export function deliveryTrend(cases: readonly CaseRecord[]): DeliveryTrend {
  const rated = sortDesc([...cases])
    .map((c) => c.skills[DELIVERY_SKILL_KEY]?.rating)
    .filter((r): r is NonNullable<typeof r> => r !== null && r !== undefined);
  const average = rated.length === 0 ? null : Math.round((rated.reduce((a, b) => a + b, 0) / rated.length) * 10) / 10;
  return { recent: rated.slice(0, DELIVERY_RECENT), average, count: rated.length };
}
