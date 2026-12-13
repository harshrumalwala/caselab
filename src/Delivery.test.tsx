import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from './App';
import { makeCase } from './test/builders';
import { createFakeEnv, TEST_USER, type FakeEnv } from './test/fakeBackend';
import type { Rating } from './domain/constants';
import type { CaseRecord } from './domain/types';

/** A live case that left a delivery rating behind (issue #257). */
function liveCase(date: string, rating: Rating | null): CaseRecord {
  const c = makeCase({ date, title: `Live case ${date}`, partner: 'Bucket (AI coach)' });
  c.skills.delivery = { rating, feedback: 'You led with the answer more often than not.' };
  return c;
}

async function improveWith(cases: CaseRecord[]): Promise<FakeEnv> {
  const env = createFakeEnv();
  for (const c of cases) await env.repo.insertCase(c);
  window.location.hash = '#/improve';
  render(<App backend={env.backend} />);
  await screen.findByRole('heading', { name: 'Improvement Areas' });
  return env;
}

beforeEach(() => {
  window.location.hash = '';
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.localStorage.setItem(`caselab:v1:tour:${TEST_USER.userId}`, '1');
});

describe('the delivery block on Improvement Areas', () => {
  it('shows nothing at all until three cases carry a rating', async () => {
    await improveWith([liveCase('2026-09-01', 4), liveCase('2026-09-02', 3), makeCase({ date: '2026-09-03' })]);
    expect(screen.queryByRole('region', { name: 'Delivery' })).not.toBeInTheDocument();
    // Nothing stands in for it either: no placeholder, no explanation of why it is empty.
    expect(screen.queryByText(/delivery/i)).not.toBeInTheDocument();
  });

  it('shows the last five, newest first, and the average of every rated case', async () => {
    await improveWith([
      liveCase('2026-09-01', 2),
      liveCase('2026-09-02', 2),
      liveCase('2026-09-03', 3),
      liveCase('2026-09-04', 4),
      liveCase('2026-09-05', 4),
      liveCase('2026-09-06', 5),
    ]);
    const card = within(await screen.findByRole('region', { name: 'Delivery' }));
    expect(card.getByRole('list', { name: /newest first/ }).textContent).toBe('54432');
    expect(card.getByText('Average of 6')).toBeInTheDocument();
    expect(card.getByText('3.3')).toBeInTheDocument(); // (2+2+3+4+4+5) / 6
  });

  it('draws no chart, no line and no curve over a handful of numbers', async () => {
    await improveWith([liveCase('2026-09-01', 3), liveCase('2026-09-02', 4), liveCase('2026-09-03', 5)]);
    const card = await screen.findByRole('region', { name: 'Delivery' });
    expect(card.querySelectorAll('canvas, polyline, [class*="recharts"]')).toHaveLength(0);
    expect(card.querySelectorAll('svg')).toHaveLength(1); // the heading's own icon, and nothing else is drawn
    expect(card.querySelector('svg')).toHaveAttribute('aria-hidden');
    expect(card.querySelectorAll('li').length).toBe(3); // the numbers are numbers
  });

  it('passes over a case with no delivery rating of its own', async () => {
    await improveWith([liveCase('2026-09-01', 3), liveCase('2026-09-02', 5), liveCase('2026-09-03', 4), liveCase('2026-09-04', null), makeCase({ date: '2026-09-05' })]);
    const card = within(await screen.findByRole('region', { name: 'Delivery' }));
    expect(card.getByRole('list', { name: /newest first/ }).textContent).toBe('453');
    expect(card.getByText('Average of 3')).toBeInTheDocument();
  });
});
