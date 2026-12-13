import { describe, expect, it } from 'vitest';
import { makeCase } from '../test/builders';
import { DELIVERY_MIN_CASES, deliveryTrend } from './delivery';
import type { Rating } from './constants';
import type { CaseRecord } from './types';

/** A case on a given day, with (or without) the delivery rating a live case leaves in `skills`. */
const rated = (date: string, rating: Rating | null): CaseRecord => {
  const c = makeCase({ date, title: `Live case ${date}` });
  if (rating !== null) c.skills.delivery = { rating, feedback: 'You led with the answer.' };
  return c;
};

describe('the delivery trend across cases', () => {
  it('has nothing to say when no case carries a rating', () => {
    expect(deliveryTrend([])).toEqual({ recent: [], average: null, count: 0 });
    expect(deliveryTrend([makeCase(), makeCase()])).toEqual({ recent: [], average: null, count: 0 });
  });

  it('reads one case, and two', () => {
    expect(deliveryTrend([rated('2026-10-01', 4)])).toEqual({ recent: [4], average: 4, count: 1 });
    expect(deliveryTrend([rated('2026-10-01', 4), rated('2026-10-02', 3)])).toEqual({ recent: [3, 4], average: 3.5, count: 2 });
  });

  it('counts the three it takes before anything is shown', () => {
    const three = deliveryTrend([rated('2026-10-01', 3), rated('2026-10-02', 4), rated('2026-10-03', 5)]);
    expect(three).toEqual({ recent: [5, 4, 3], average: 4, count: 3 });
    expect(three.count).toBeGreaterThanOrEqual(DELIVERY_MIN_CASES);
  });

  it('shows the last five, newest first, and averages every one of them', () => {
    const cases = [
      rated('2026-10-01', 2),
      rated('2026-10-02', 2),
      rated('2026-10-03', 3),
      rated('2026-10-04', 4),
      rated('2026-10-05', 4),
      rated('2026-10-06', 5),
      rated('2026-10-07', 5),
    ];
    const trend = deliveryTrend(cases);
    expect(trend.recent).toEqual([5, 5, 4, 4, 3]);
    expect(trend.count).toBe(7);
    expect(trend.average).toBe(3.6); // (2+2+3+4+4+5+5) / 7, to one place
  });

  it('passes over a case whose skills carry no delivery at all, and one whose delivery has no rating', () => {
    const noKey = makeCase({ date: '2026-10-04' });
    const noRating = rated('2026-10-05', null);
    noRating.skills.delivery = { rating: null, feedback: 'Notes from a learning case.' };
    const trend = deliveryTrend([rated('2026-10-01', 3), rated('2026-10-02', 5), noKey, noRating]);
    expect(trend).toEqual({ recent: [5, 3], average: 4, count: 2 });
  });

  it('does not mind being handed the cases in any order', () => {
    const cases = [rated('2026-10-03', 5), rated('2026-10-01', 3), rated('2026-10-02', 4)];
    expect(deliveryTrend(cases).recent).toEqual([5, 4, 3]);
  });
});
