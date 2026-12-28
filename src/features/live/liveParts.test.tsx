import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { LiveView, PublicExhibit } from '../../data/liveCase';
import { fakeSpeech, type FakeSpeech } from '../../test/fakeSpeech';
import { ChatInput, ClockBar, ExhibitView, WORKING_SAVE_MS, WriteBox } from './liveParts';
import { DICTATION_COPY, SILENCE_MS, TAIL_WAIT_MS } from './useDictation';

const exhibit = (over: Partial<PublicExhibit> = {}): PublicExhibit => ({
  beat: 1,
  title: 'Exhibit 1: Occupancy by season',
  caption: 'Share of rooms sold',
  columns: ['Season', 'Occupancy'],
  rows: [
    ['Summer', '85%'],
    ['Winter', '40%'],
  ],
  approx: false,
  chart: null,
  ...over,
});

const barChart = {
  kind: 'bar',
  axisTitle: 'Occupancy',
  unit: '%',
  categories: ['Summer', 'Winter'],
  series: [{ name: 'Occupancy', values: [85, 40], labels: ['85%', '40%'], type: 'bar', color: '' }],
};

describe('an exhibit in a live case', () => {
  it('draws the chart the book drew, and no table that only repeats the figures printed on it', () => {
    render(<ExhibitView exhibit={exhibit({ chart: barChart })} />);
    const chart = screen.getByRole('img', { name: /Exhibit 1: Occupancy by season/ });
    expect(chart).toBeInTheDocument();
    expect(chart.tagName.toLowerCase()).toBe('svg');
    // the figures the book prints on the chart are on it
    expect([...chart.querySelectorAll('text')].map((t) => t.textContent)).toEqual(expect.arrayContaining(['85%', '40%', 'Summer', 'Winter']));
    // and our transcription of them is not shown beneath it
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByText('Exhibit 1: Occupancy by season')).toBeInTheDocument();
    expect(screen.getByText('Share of rooms sold')).toBeInTheDocument();
  });

  it('shows only the chart for a chart read off the page, whose table is our own reading of it', () => {
    const rows = [
      ['1', '~45'],
      ['2', '~65'],
      ['Other ~ 460', '~250'],
    ];
    render(
      <ExhibitView
        exhibit={exhibit({
          title: 'Cumulative sales by customer',
          columns: ['Customer', 'Cumulative revenue (million USD)'],
          rows,
          approx: true,
          chart: {
            kind: 'bar',
            axisTitle: 'Revenue (million USD)',
            categories: ['1', '2', 'Other ~ 460'],
            series: [{ name: 'Cumulative revenue', values: [45, 65, 250], labels: ['', '', ''] }],
            valueLabels: false,
            footnote: 'Horizontal axis: Customers',
            referenceLines: [{ value: 205, label: '80%', color: 'orange' }],
          },
        })}
      />,
    );
    expect(screen.getByRole('img', { name: /Cumulative sales by customer/ })).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    // the table is hidden, so a note about how its figures were read would refer to figures the member cannot see
    expect(screen.queryByText(/approximate/)).not.toBeInTheDocument();
  });

  it('shows only the charts of a survey drawn as side-by-side panels, not the table of its answers', () => {
    const panel = (heading: string) => ({
      kind: 'stacked',
      heading,
      unit: '%',
      percent: true,
      categories: ['Do you need both?', 'Would you buy?'],
      series: [
        { name: 'Yes', values: [60, 75], labels: ['60%', '75%'] },
        { name: 'No', values: [40, 25], labels: ['40%', '25%'] },
      ],
      totals: ['25', '15'],
    });
    render(
      <ExhibitView
        exhibit={exhibit({
          title: 'Survey results of 25 customers',
          columns: ['Chart', 'Question and answer', 'Share'],
          rows: [
            ['Customer demand (25 customers)', 'Do you need both? - Yes', '60%'],
            ['Customer demand (15 customers)', 'Would you buy? - No', '25%'],
          ],
          chart: { kind: 'stacked', panels: [panel('Customer demand'), panel('Buyers')] },
        })}
      />,
    );
    expect(screen.getByRole('img', { name: /Survey results of 25 customers/ })).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('keeps a table the book prints beside its chart (a population row the chart does not carry)', () => {
    render(
      <ExhibitView
        exhibit={exhibit({
          title: 'Exhibit A: Market segments',
          caption: "A table beneath gives each segment's population.",
          columns: ['Segment', 'Books per year', 'Population'],
          rows: [
            ['Super readers', '15', '8M'],
            ['Occasional readers', '10', '20M'],
          ],
          chart: {
            kind: 'bar',
            categories: ['Super readers', 'Occasional readers'],
            series: [{ name: 'Books per year', type: 'bar', values: [15, 10], labels: ['15', '10'] }],
            belowRows: [{ label: 'Population', values: ['8M', '20M'] }],
          },
        })}
      />,
    );
    expect(screen.getByRole('img', { name: /Exhibit A: Market segments/ })).toBeInTheDocument();
    const table = screen.getByRole('table');
    expect(within(table).getByText('Population')).toBeInTheDocument();
    expect(within(table).getByText('20M')).toBeInTheDocument();
  });

  it('keeps the exact table when the chart plots figures it does not print, because the book gave that table', () => {
    render(
      <ExhibitView
        exhibit={exhibit({
          title: 'Exhibit 4: Cost and savings schedule',
          columns: ['Year', 'Savings'],
          rows: [
            ['2019', '1,500'],
            ['2020', '7,500'],
          ],
          chart: { kind: 'line', categories: ['2019', '2020'], series: [{ name: 'Savings', values: [1500, 7500], labels: [] }], valueLabels: false },
        })}
      />,
    );
    expect(screen.getByRole('img', { name: /Exhibit 4/ })).toBeInTheDocument();
    expect(within(screen.getByRole('table')).getByText('7,500')).toBeInTheDocument();
  });

  it('draws no chart for an exhibit that has none, and still shows the table', () => {
    const { container } = render(<ExhibitView exhibit={exhibit()} />);
    expect(container.querySelector('svg')).toBeNull();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Season', 'Occupancy']);
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(within(table).getByText('85%')).toBeInTheDocument();
  });

  it('draws no chart for a chart kind we do not draw, and leaves no empty frame', () => {
    const { container } = render(<ExhibitView exhibit={exhibit({ chart: { ...barChart, kind: 'waterfall' } })} />);
    expect(container.querySelector('svg')).toBeNull();
    expect(screen.getByRole('table')).toBeInTheDocument();
  });

  it('says the values were read off a chart only while the table of those values is shown', () => {
    // a table with a column the chart does not carry stays, and so does the note that explains its figures
    const withNotes = exhibit({
      approx: true,
      columns: ['Season', 'Occupancy', 'Sample size'],
      rows: [['Summer', '85%', '120 hotels'], ['Winter', '40%', '95 hotels']],
      chart: barChart,
    });
    const { rerender } = render(<ExhibitView exhibit={withNotes} />);
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByText('(values read off a chart, approximate)')).toBeInTheDocument();
    // a table that only repeats the chart is hidden, and the note goes with it
    rerender(<ExhibitView exhibit={exhibit({ approx: true, chart: barChart })} />);
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByText('(values read off a chart, approximate)')).not.toBeInTheDocument();
    // an exhibit that was not read off a chart never carries it
    rerender(<ExhibitView exhibit={exhibit()} />);
    expect(screen.queryByText('(values read off a chart, approximate)')).not.toBeInTheDocument();
  });

  it('shows the note with an exhibit that has no chart drawn but a table of approximate figures', () => {
    render(<ExhibitView exhibit={exhibit({ approx: true, chart: { ...barChart, kind: 'waterfall' } })} />);
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByText('(values read off a chart, approximate)')).toBeInTheDocument();
  });

  it('keeps a table bigger than the full-solution caps whole, and plots every row of it', () => {
    // a third column the chart does not plot keeps the table (a table that only repeated the chart would be left out)
    const rows = Array.from({ length: 90 }, (_, i) => [`M${i + 1}`, String(i + 1), `Reading ${i + 1}`]);
    render(
      <ExhibitView
        exhibit={exhibit({
          title: 'Exhibit 2: Units by month',
          columns: ['Month', 'Units', 'Note'],
          rows,
          // the earlier chart form: plot the exhibit's own columns
          chart: { kind: 'line', labelColumn: 0, seriesColumns: [1] },
        })}
      />,
    );
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('row')).toHaveLength(91);
    expect(within(table).getByText('M90')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /M90 90/ })).toBeInTheDocument();
  });

  // Issue #95: a member working an exhibit must never be handed a shortened one as if it were the book's whole exhibit. The live case
  // sends the exhibit whole (see src/data/liveExhibitCaps.test.ts), so this should never be seen; it is here for the day it is.
  it('says so when a cap cut part of the exhibit, and says nothing when the whole of it is drawn', () => {
    const { rerender } = render(<ExhibitView exhibit={exhibit({ chart: barChart })} />);
    expect(screen.queryByText(/Not the whole exhibit/)).not.toBeInTheDocument();
    // 500 chart points against the live cap of 400: the member sees part of the line and is told so.
    const months = Array.from({ length: 500 }, (_, i) => `M${i + 1}`);
    rerender(
      <ExhibitView
        exhibit={exhibit({
          title: 'Exhibit 5: Units by month',
          chart: { kind: 'line', categories: months, series: [{ name: 'Units', values: months.map((_, i) => i + 1), labels: [], type: 'bar', color: '' }] },
        })}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Not the whole exhibit');
  });

  it('says nothing for a chart kind we do not draw: the table beside it is the book\'s own exhibit', () => {
    render(<ExhibitView exhibit={exhibit({ chart: { ...barChart, kind: 'marimekko' } })} />);
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.queryByText(/Not the whole exhibit/)).not.toBeInTheDocument();
  });

  it('plots a chart with more points than a write-up may hold', () => {
    const months = Array.from({ length: 90 }, (_, i) => `M${i + 1}`);
    render(
      <ExhibitView
        exhibit={exhibit({
          title: 'Exhibit 3: Units by month',
          chart: { kind: 'line', categories: months, series: [{ name: 'Units', values: months.map((_, i) => i + 1), labels: [], type: 'bar', color: '' }] },
        })}
      />,
    );
    expect(screen.getByRole('img', { name: /M90 90/ })).toBeInTheDocument();
  });
});

const NOW = 1_700_000_000_000;

const liveView = (over: Partial<LiveView> = {}): LiveView => ({
  sessionId: 'session-1',
  serverNow: NOW,
  startedAt: NOW,
  endsAt: NOW + 20 * 60_000,
  stage: 'exhibits',
  stageStartedAt: NOW,
  stageEndsAt: NOW + 5 * 60_000,
  plannedEndsAt: NOW + 15 * 60_000,
  frameworkPhase: 'framework',
  messages: [],
  exhibits: [],
  drafts: {},
  scratchpad: '',
  submissions: [],
  clarifyCount: 0,
  beatsTotal: 3,
  beatsShown: 1,
  exhibitsTotal: 3,
  hasBrainstorm: false,
  status: 'active',
  endReason: null,
  mode: 'practice',
  pausedAt: null,
  feedback: null,
  feedbackAttempts: 0,
  caseInfo: null,
  loggedCaseId: null,
  ...over,
});

/** The strip as a member reads it: every pill in order, which one is marked, and which ones are behind. */
function strip(over: Partial<LiveView> = {}) {
  const { unmount } = render(<ClockBar view={liveView(over)} now={NOW} />);
  const pills = within(screen.getByRole('list', { name: 'Steps of the case' })).getAllByRole('listitem');
  const labels = pills.map((p) => p.textContent?.trim() ?? '');
  const result = {
    labels,
    current: pills.filter((p) => p.getAttribute('aria-current') === 'step').map((p) => p.textContent?.trim() ?? ''),
    done: pills.filter((p) => p.dataset.state === 'done').map((p) => p.textContent?.trim() ?? ''),
    ahead: pills.filter((p) => p.dataset.state === 'ahead').map((p) => p.textContent?.trim() ?? ''),
    unmount,
  };
  return result;
}

/** Each pill and the state it is drawn in, in order: which part of the case is finished, open, at hand or still to come. */
function pills(over: Partial<LiveView> = {}): [string, string][] {
  cleanup(); // one strip on screen at a time, so several readings can be taken in one test
  render(<ClockBar view={liveView(over)} now={NOW} />);
  return within(screen.getByRole('list', { name: 'Steps of the case' }))
    .getAllByRole('listitem')
    .map((p) => [p.textContent?.trim() ?? '', p.dataset.state ?? '']);
}

/** The pills on screen now, in order. */
const items = (): HTMLElement[] => within(screen.getByRole('list', { name: 'Steps of the case' })).getAllByRole('listitem');

/** Each pill as a screen reader meets it: the words on it, and the name it is given (the state word, or nothing for the part at hand). */
const named = (): [string, string | null][] => items().map((p) => [p.textContent?.trim() ?? '', p.getAttribute('aria-label')]);

/** The pills on screen now, by the state they are drawn in. */
const byState = (): Record<string, HTMLElement> => Object.fromEntries(items().map((p) => [p.dataset.state ?? '', p]));

describe('the progress strip of a live case', () => {
  it('marks the recommendation in a case whose book asks for no brainstorm', () => {
    const think = strip({ stage: 'recommend_think' });
    expect(think.labels).toEqual(['Prompt', 'Framework', 'Exhibits', 'Recommendation']);
    expect(think.current).toEqual(['Recommendation']);
    expect(think.done).toEqual(['Prompt', 'Framework', 'Exhibits']);
    think.unmount();

    const write = strip({ stage: 'recommend_write' });
    expect(write.current).toEqual(['Recommendation']);
    write.unmount();

    const exhibits = strip({ stage: 'exhibits' });
    expect(exhibits.current).toEqual(['Exhibits']);
    expect(exhibits.ahead).toEqual(['Recommendation']);
  });

  it('marks each step of a case that has a brainstorm', () => {
    const framework = strip({ hasBrainstorm: true, stage: 'framework_write' });
    expect(framework.labels).toEqual(['Prompt', 'Framework', 'Exhibits', 'Brainstorm', 'Recommendation']);
    expect(framework.current).toEqual(['Framework']);
    expect(framework.ahead).toEqual(['Exhibits', 'Brainstorm', 'Recommendation']);
    framework.unmount();

    const brainstorm = strip({ hasBrainstorm: true, stage: 'brainstorm_write' });
    expect(brainstorm.current).toEqual(['Brainstorm']);
    brainstorm.unmount();

    const recommend = strip({ hasBrainstorm: true, stage: 'recommend_write' });
    expect(recommend.current).toEqual(['Recommendation']);
    expect(recommend.done).toEqual(['Prompt', 'Framework', 'Exhibits', 'Brainstorm']);
  });

  it('comes back to the discussion with the case, and keeps a brainstorm already handed in behind the member', () => {
    const back = strip({
      hasBrainstorm: true,
      stage: 'exhibits',
      submissions: [
        { kind: 'framework', text: 'Revenue and cost', timedOut: false },
        { kind: 'brainstorm', text: 'Three ways to grow', timedOut: false },
      ],
    });
    expect(back.current).toEqual(['Exhibits']);
    expect(back.done).toEqual(['Prompt', 'Framework', 'Brainstorm']);
    expect(back.ahead).toEqual(['Recommendation']);
    back.unmount();

    // The second brainstorm of the same case: the marker is on it again.
    const second = strip({
      hasBrainstorm: true,
      stage: 'brainstorm_think',
      submissions: [{ kind: 'brainstorm', text: 'Three ways to grow', timedOut: false }],
    });
    expect(second.current).toEqual(['Brainstorm']);
  });

  it('calls the middle of a case that hands over no exhibit what it is, and still marks the recommendation', () => {
    const talking = strip({ exhibitsTotal: 0, stage: 'exhibits' });
    expect(talking.labels).toEqual(['Prompt', 'Framework', 'Discussion', 'Recommendation']);
    expect(talking.current).toEqual(['Discussion']);
    expect(screen.getByText('Discussion', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByText(/Exhibit/)).not.toBeInTheDocument();
    talking.unmount();

    const closing = strip({ exhibitsTotal: 0, stage: 'recommend_write' });
    expect(closing.current).toEqual(['Recommendation']);
    expect(closing.done).toEqual(['Prompt', 'Framework', 'Discussion']);
  });

  it('marks the step of a learning case, which has no clock to show', () => {
    const learning = strip({ mode: 'learning', stage: 'recommend_write' });
    expect(learning.current).toEqual(['Recommendation']);
    expect(screen.queryAllByRole('timer')).toHaveLength(0);
    expect(screen.getByText(/no clock/)).toBeInTheDocument();
    learning.unmount();

    const brainstorming = strip({ mode: 'learning', hasBrainstorm: true, stage: 'brainstorm_think' });
    expect(brainstorming.current).toEqual(['Brainstorm']);
    expect(brainstorming.ahead).toEqual(['Recommendation']);
  });

  // Issue #166: the shape the books ask for since #148 - a brainstorm in the middle of the plan, with more of the case after it.
  // The fixture is one plan throughout: exhibit, brainstorm, exhibit, step, exhibit.
  const MID_CASE_PLAN = { hasBrainstorm: true, exhibitsTotal: 3, beatsTotal: 5 } as const;
  const handedIn = [{ kind: 'brainstorm' as const, text: 'Four ways to group the shops', timedOut: false }];

  it('leaves the discussion open while a mid-case brainstorm runs, with parts of the case still to work', () => {
    const working = pills({ ...MID_CASE_PLAN, stage: 'exhibits', beatsShown: 1 });
    expect(working).toEqual([
      ['Prompt', 'done'],
      ['Framework', 'done'],
      ['Exhibits', 'current'],
      ['Brainstorm', 'ahead'],
      ['Recommendation', 'ahead'],
    ]);

    const brainstorming = pills({ ...MID_CASE_PLAN, stage: 'brainstorm_think', beatsShown: 2 });
    expect(brainstorming).toEqual([
      ['Prompt', 'done'],
      ['Framework', 'done'],
      ['Exhibits', 'open'],
      ['Brainstorm', 'current'],
      ['Recommendation', 'ahead'],
    ]);
    // the mini Bucket and the marker stay on the part at hand, and the exhibits the member has not worked are not called finished
    expect(screen.getAllByRole('listitem').filter((p) => p.getAttribute('aria-current') === 'step').map((p) => p.textContent?.trim())).toEqual(['Brainstorm']);

    const back = pills({ ...MID_CASE_PLAN, stage: 'exhibits', beatsShown: 3, submissions: handedIn });
    expect(back).toEqual([
      ['Prompt', 'done'],
      ['Framework', 'done'],
      ['Exhibits', 'current'],
      ['Brainstorm', 'done'],
      ['Recommendation', 'ahead'],
    ]);
  });

  it('fills the discussion in once the case reaches a brainstorm with every part of it worked', () => {
    const closing = pills({ ...MID_CASE_PLAN, stage: 'brainstorm_write', beatsShown: 5, submissions: [] });
    expect(closing).toEqual([
      ['Prompt', 'done'],
      ['Framework', 'done'],
      ['Exhibits', 'done'],
      ['Brainstorm', 'current'],
      ['Recommendation', 'ahead'],
    ]);
  });

  it('marks nothing finished while a brainstorm the book asks for first runs, before the member has worked a part', () => {
    // 20 of the 844 live-eligible cases put the brainstorm before any part of the discussion: plan brainstorm, exhibit, step.
    const first = pills({ hasBrainstorm: true, exhibitsTotal: 1, beatsTotal: 3, beatsShown: 1, stage: 'brainstorm_think' });
    expect(first).toEqual([
      ['Prompt', 'done'],
      ['Framework', 'done'],
      ['Exhibits', 'open'],
      ['Brainstorm', 'current'],
      ['Recommendation', 'ahead'],
    ]);
    expect(first.filter(([, state]) => state === 'done').map(([label]) => label)).toEqual(['Prompt', 'Framework']);
  });

  // The guarantee #152 stated: nothing the member has finished is ever un-done, and the strip only ever gains ground. A part goes
  // from still to come, to underway, to finished, and never back - which of the underway parts carries the marker is not ground.
  it('only ever gains ground, part by part, through a case whose brainstorm runs in the middle', () => {
    const ground = { ahead: 0, open: 1, current: 1, done: 2 } as const;
    // The plan exhibit, brainstorm, exhibit, step, exhibit, as the case works through it.
    const walk: Partial<LiveView>[] = [
      { stage: 'prompt', beatsShown: 0 },
      { stage: 'framework_think', beatsShown: 0 },
      { stage: 'framework_write', beatsShown: 0 },
      { stage: 'exhibits', beatsShown: 1 },
      { stage: 'brainstorm_think', beatsShown: 2 },
      { stage: 'brainstorm_write', beatsShown: 2 },
      { stage: 'exhibits', beatsShown: 3, submissions: handedIn },
      { stage: 'exhibits', beatsShown: 4, submissions: handedIn },
      { stage: 'exhibits', beatsShown: 5, submissions: handedIn },
      { stage: 'recommend_think', beatsShown: 5, submissions: handedIn },
      { stage: 'recommend_write', beatsShown: 5, submissions: handedIn },
      { stage: 'done', beatsShown: 5, submissions: handedIn, status: 'done', endReason: 'completed' },
    ];
    let before: Record<string, number> = {};
    for (const step of walk) {
      const now = Object.fromEntries(pills({ ...MID_CASE_PLAN, ...step }).map(([label, state]) => [label, ground[state as keyof typeof ground]]));
      for (const [label, reached] of Object.entries(before)) {
        expect(now[label], `${label} lost ground at ${step.stage}`).toBeGreaterThanOrEqual(reached);
      }
      before = now;
    }
    // and by the end every part of the case is behind the member
    expect(before).toEqual({ Prompt: 2, Framework: 2, Exhibits: 2, Brainstorm: 2, Recommendation: 2 });
  });

  // Issue #176: the strip was read in a browser for the first time, and what it says at a glance (and to a screen reader) is what
  // these three tests hold. The fixture is the mid-case brainstorm, which is the one shape that puts all four states on screen at once.
  const FOUR_STATES = { ...MID_CASE_PLAN, stage: 'brainstorm_think' as const, beatsShown: 2 };

  it('draws the four states four different ways, and marks three of them with a shape as well as a fill', () => {
    expect(pills(FOUR_STATES)).toEqual([
      ['Prompt', 'done'],
      ['Framework', 'done'],
      ['Exhibits', 'open'],
      ['Brainstorm', 'current'],
      ['Recommendation', 'ahead'],
    ]);
    const pill = byState();
    // no two states are drawn alike: whatever the four looks are, they are four
    expect(new Set(Object.values(pill).map((p) => p.className)).size).toBe(4);
    // and the difference is not only colour: a part behind the member is ticked, a part standing open carries a continuation,
    // the part at hand carries the mini Bucket, and a part still to come carries nothing at all
    expect(pill.done.querySelector('[data-mark="finished"]')).not.toBeNull();
    expect(pill.open.querySelector('[data-mark="open"]')).not.toBeNull();
    expect(pill.current.querySelector('svg')).not.toBeNull();
    expect(pill.ahead.querySelector('svg')).toBeNull();
  });

  it('says which state each part is in to a screen reader, in the words the strip already means', () => {
    pills(FOUR_STATES);
    expect(named()).toEqual([
      ['Prompt', 'Prompt, finished'],
      ['Framework', 'Framework, finished'],
      ['Exhibits', 'Exhibits, still open'],
      ['Brainstorm', null], // the part at hand is the one aria-current marks, so it needs no word of its own
      ['Recommendation', 'Recommendation, still to come'],
    ]);
    const current = byState().current;
    expect(current).toHaveAttribute('aria-current', 'step');
    expect(current.textContent?.trim()).toBe('Brainstorm');
  });

  it('still says which part is finished and which is still to come once the case is over and nothing is at hand', () => {
    pills({ ...MID_CASE_PLAN, stage: 'recommend_write', beatsShown: 5, submissions: handedIn });
    expect(named()).toEqual([
      ['Prompt', 'Prompt, finished'],
      ['Framework', 'Framework, finished'],
      ['Exhibits', 'Exhibits, finished'],
      ['Brainstorm', 'Brainstorm, finished'],
      ['Recommendation', null],
    ]);

    pills({ ...MID_CASE_PLAN, stage: 'done', beatsShown: 5, submissions: handedIn, status: 'done', endReason: 'completed' });
    expect(named().map(([, name]) => name)).toEqual([
      'Prompt, finished',
      'Framework, finished',
      'Exhibits, finished',
      'Brainstorm, finished',
      'Recommendation, finished',
    ]);
    expect(items().filter((p) => p.getAttribute('aria-current') === 'step')).toEqual([]);
  });

  it('shows the whole case behind the member once it is over', () => {
    const over = strip({ stage: 'done', status: 'done', endReason: 'completed' });
    expect(over.current).toEqual([]);
    expect(over.done).toEqual(['Prompt', 'Framework', 'Exhibits', 'Recommendation']);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// Speaking into a box (issues #272 and #275)
// ---------------------------------------------------------------------------------------------------------------------------
// jsdom has no recogniser of its own, so all of this runs against `fakeSpeech`. The real thing is used in a browser before release.
//
// #272 put the microphone on the two chat boxes; #275 put it on the hand-in boxes too. Every rule #272 settled is run here against
// both kinds of box: `ChatInput` (the clarifying questions, the exhibit discussion and "Where would you start?") and `WriteBox` (the
// framework, the brainstorm and the recommendation).

type BoxKind = 'chat' | 'write';

/** The box as the case renders it, with a recogniser the test drives. `sent` is what was sent or handed in, with its spoken mark. */
function renderBox(over: { kind?: BoxKind; speech?: FakeSpeech | null; initial?: string; busy?: boolean } = {}) {
  const sent: [string, boolean | undefined][] = [];
  const drafted: [string, string, boolean | undefined][] = [];
  const speech = over.speech === undefined ? fakeSpeech() : over.speech;
  const onDraft = (k: string, t: string, voice?: boolean) => {
    drafted.push([k, t, voice]);
    return Promise.resolve();
  };
  const view = render(
    over.kind === 'write' ? (
      <WriteBox
        draftKey="framework"
        initial={over.initial ?? ''}
        label="Your framework"
        placeholder="Write your framework."
        submitLabel="Hand in framework"
        busy={over.busy ?? false}
        onSubmit={(t, voice) => sent.push([t, voice])}
        onDraft={onDraft}
        speech={speech}
      />
    ) : (
      <ChatInput
        draftKey="clarify"
        initial={over.initial ?? ''}
        label="Ask a clarifying question"
        placeholder="What would you like to know?"
        busy={over.busy ?? false}
        onSend={(t, voice) => sent.push([t, voice])}
        onDraft={onDraft}
        speech={speech}
      />
    ),
  );
  return { ...view, sent, drafted, speech: speech as FakeSpeech, key: over.kind === 'write' ? 'framework' : 'clarify' };
}

const micOn = () => screen.findByRole('button', { name: /turn the microphone on/ });
const typing = () => screen.getByRole('textbox') as HTMLTextAreaElement;
/** Lets the availability answer and anything else already queued settle. */
const settle = () => act(async () => undefined);
/** The button that sends or hands in, on either kind of box. */
const handInButton = () => screen.getByRole('button', { name: /^(Send|Hand in framework)$/ });

describe.each<BoxKind>(['chat', 'write'])('speaking into a live case box (%s)', (kind) => {
  const box = (over: Parameters<typeof renderBox>[0] = {}) => renderBox({ kind, ...over });

  it('offers no microphone, and says nothing about one, where the browser has no on-device recognition', async () => {
    box({ speech: null });
    await settle();
    expect(screen.queryByRole('button', { name: /microphone/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/language pack/i)).not.toBeInTheDocument();
    expect(handInButton()).toBeInTheDocument();
  });

  it('offers no microphone where recognition is unavailable here', async () => {
    box({ speech: fakeSpeech({ availability: 'unavailable' }) });
    await settle();
    expect(screen.queryByRole('button', { name: /microphone/i })).not.toBeInTheDocument();
  });

  it('offers one where the pack is there, and where the browser only says it could be fetched', async () => {
    box({ speech: fakeSpeech({ availability: 'available' }) });
    expect(await micOn()).toBeInTheDocument();
    cleanup();
    box({ speech: fakeSpeech({ availability: 'downloadable' }) });
    expect(await micOn()).toBeInTheDocument();
  });

  it('downloads nothing until the member presses for it', async () => {
    const b = box();
    await micOn();
    expect(b.speech.installed).toBe(0);
    expect(b.speech.started).toBe(0);
    await userEvent.click(await micOn());
    expect(b.speech.started).toBe(1);
    expect(b.speech.installed).toBe(0); // a pack that is there needs no download, so nobody is asked to fetch one
  });

  it('puts the words in the box and never sends them', async () => {
    const b = box();
    await userEvent.click(await micOn());
    act(() => b.speech.say('what is driving the drop'));
    expect(typing()).toHaveValue('what is driving the drop');
    expect(b.sent).toEqual([]);
    await userEvent.click(handInButton());
    // Send (or Hand in) while it is listening stops it and waits for its last words (issue #275), then sends: only the member's press sends
    expect(b.speech.stopped).toBe(1);
    act(() => b.speech.end());
    await waitFor(() => expect(b.sent).toEqual([['what is driving the drop', true]]));
  });

  it('adds to what is in the box, and lets typing win over anything the recogniser says next', async () => {
    const b = box({ initial: 'Is the drop' });
    await userEvent.click(await micOn());
    act(() => b.speech.say('across every region'));
    expect(typing()).toHaveValue('Is the drop across every region');
    await userEvent.type(typing(), ' or just one');
    act(() => b.speech.say('and since when'));
    expect(typing()).toHaveValue('Is the drop across every region or just one and since when');
  });

  it('marks a message the member typed as typed, even with the microphone on', async () => {
    const b = box();
    await userEvent.click(await micOn());
    await userEvent.type(typing(), 'who are the competitors');
    await userEvent.click(handInButton());
    act(() => b.speech.end()); // the press stopped the microphone, which had heard nothing
    await waitFor(() => expect(b.sent).toEqual([['who are the competitors', false]]));
  });

  it('shows what it is hearing without putting it in the box, and does not announce it', async () => {
    const b = box();
    await userEvent.click(await micOn());
    act(() => b.speech.hear('what is driv'));
    expect(typing()).toHaveValue('');
    expect(screen.getByText('what is driv')).toHaveAttribute('aria-hidden');
  });

  it('says which state the button is in, and announces that it is listening', async () => {
    const b = box();
    await userEvent.click(await micOn());
    expect(screen.getByRole('status')).toHaveTextContent('Microphone on.');
    const stop = screen.getByRole('button', { name: /the microphone is on/ });
    await userEvent.click(stop);
    expect(b.speech.stopped).toBe(1);
    act(() => b.speech.end());
    expect(screen.getByRole('status')).toHaveTextContent('');
    expect(await micOn()).toBeInTheDocument();
  });

  it('keeps the last words when the member stops it', async () => {
    const b = box();
    await userEvent.click(await micOn());
    act(() => b.speech.say('margins are thin'));
    await userEvent.click(screen.getByRole('button', { name: /the microphone is on/ }));
    act(() => b.speech.say('and falling'));
    act(() => b.speech.end());
    expect(typing()).toHaveValue('margins are thin and falling');
  });

  it('stops when nobody is looking at the tab', async () => {
    const b = box();
    await userEvent.click(await micOn());
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(b.speech.stopped).toBe(1);
    hidden.mockRestore();
  });

  it('stops itself after a long unbroken silence, and not during a thinking pause', async () => {
    vi.useFakeTimers();
    try {
      const b = box();
      await act(async () => undefined);
      fireEvent.click(screen.getByRole('button', { name: /turn the microphone on/ }));
      act(() => {
        vi.advanceTimersByTime(SILENCE_MS - 1000);
      });
      expect(b.speech.stopped).toBe(0); // a long think is not a reason to stop listening
      act(() => b.speech.hear('so if we'));
      act(() => {
        vi.advanceTimersByTime(SILENCE_MS - 1000);
      });
      expect(b.speech.stopped).toBe(0); // the clock starts again at every word
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(b.speech.stopped).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the tail of what was being said when the stage takes the box away', async () => {
    const b = box();
    await userEvent.click(await micOn());
    act(() => b.speech.say('margins are thin'));
    b.unmount();
    expect(b.speech.stopped).toBe(1);
    act(() => b.speech.say('and falling'));
    await waitFor(() => expect(b.drafted.at(-1)).toEqual([b.key, 'margins are thin and falling', true]));
  });

  it('cuts the recogniser off if no last words arrive after the box has gone', async () => {
    vi.useFakeTimers();
    try {
      const b = box();
      await act(async () => undefined);
      fireEvent.click(screen.getByRole('button', { name: /turn the microphone on/ }));
      b.unmount();
      expect(b.speech.aborted).toBe(0);
      act(() => {
        vi.advanceTimersByTime(TAIL_WAIT_MS);
      });
      expect(b.speech.aborted).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says one line when the microphone is blocked, and drops it when the member types', async () => {
    const b = box();
    await userEvent.click(await micOn());
    act(() => b.speech.fail('blocked'));
    expect(screen.getByText(DICTATION_COPY.blocked)).toBeInTheDocument();
    expect(await micOn()).toBeInTheDocument();
    await userEvent.type(typing(), 'I will type it');
    expect(screen.queryByText(DICTATION_COPY.blocked)).not.toBeInTheDocument();
    expect(typing()).toHaveValue('I will type it');
  });

  it('says one line when there is no microphone on the machine', async () => {
    const b = box();
    await userEvent.click(await micOn());
    act(() => b.speech.fail('no-microphone'));
    expect(screen.getByText(DICTATION_COPY.noMicrophone)).toBeInTheDocument();
  });

  it('keeps every word, and Send, when the recogniser stops on an error', async () => {
    const b = box();
    await userEvent.click(await micOn());
    act(() => b.speech.say('the fixed costs are the issue'));
    act(() => b.speech.fail('other'));
    expect(screen.getByText(DICTATION_COPY.stopped)).toBeInTheDocument();
    expect(typing()).toHaveValue('the fixed costs are the issue');
    expect(handInButton()).toBeEnabled();
  });

  it('says nothing at all when it simply heard nothing', async () => {
    const b = box();
    await userEvent.click(await micOn());
    act(() => b.speech.fail('quiet'));
    expect(screen.queryByText(/microphone/i)).not.toBeInTheDocument();
    expect(await micOn()).toBeInTheDocument();
  });

  it('asks for the one-time language pack when recognition cannot run without it, and never shows a raw error', async () => {
    const b = box();
    await userEvent.click(await micOn());
    act(() => b.speech.fail('no-pack'));
    expect(screen.getByText(DICTATION_COPY.pack)).toBeInTheDocument();
    expect(screen.queryByText(DICTATION_COPY.stopped)).not.toBeInTheDocument();
    expect(b.speech.installed).toBe(0);
    await userEvent.click(screen.getByRole('button', { name: /Download it/ }));
    expect(b.speech.installed).toBe(1);
    expect(b.speech.started).toBe(2); // the pack is there, so it listens straight away
    expect(screen.queryByText(DICTATION_COPY.pack)).not.toBeInTheDocument();
  });

  it('says the pack is downloading while it downloads, and nothing more than that', async () => {
    const b = box({ speech: fakeSpeech({ installs: 'waits' }) });
    await userEvent.click(await micOn());
    act(() => b.speech.fail('no-pack'));
    await userEvent.click(screen.getByRole('button', { name: /Download it/ }));
    expect(screen.getByText(DICTATION_COPY.downloading)).toBeInTheDocument();
    expect(screen.queryByText(DICTATION_COPY.pack)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Downloading the language pack/ })).toBeDisabled();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument(); // the browser reports no progress, so none is invented
    await act(async () => b.speech.finishInstall(true));
    expect(screen.queryByText(DICTATION_COPY.downloading)).not.toBeInTheDocument();
    expect(b.speech.started).toBe(2); // the pack is there now, so it listens
  });

  it('leaves the box as it was, with no microphone and nothing said, when the pack will not install', async () => {
    for (const installs of [false, 'rejects'] as const) {
      const b = box({ speech: fakeSpeech({ installs }) });
      await userEvent.click(await micOn());
      await userEvent.type(typing(), 'half a question');
      act(() => b.speech.fail('no-pack'));
      await userEvent.click(screen.getByRole('button', { name: /Download it/ }));
      await waitFor(() => expect(screen.queryByRole('button', { name: /microphone|Download it/i })).not.toBeInTheDocument());
      expect(screen.queryByText(/language pack/i)).not.toBeInTheDocument();
      expect(screen.queryByText(DICTATION_COPY.downloading)).not.toBeInTheDocument(); // not left saying it is still downloading
      expect(typing()).toHaveValue('half a question');
      cleanup();
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// What #275 adds: spoken is remembered as spoken, speaking counts as working, and Hand in takes the whole sentence
// ---------------------------------------------------------------------------------------------------------------------------

/** Moves the fake clock on, and lets the saves it sets off reach the recorder. */
const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

describe.each<BoxKind>(['chat', 'write'])('a spoken answer in a live case box (%s)', (kind) => {
  const box = (over: Parameters<typeof renderBox>[0] = {}) => renderBox({ kind, ...over });
  const fake = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  /** Presses the microphone once its availability has been answered (works under fake timers, where `findBy` would wait forever). */
  const pressMic = async () => {
    await act(async () => undefined);
    fireEvent.click(screen.getByRole('button', { name: /turn the microphone on/ }));
  };

  it('marks every save and the hand-in spoken once a word was spoken, and keeps a typed box typed', async () => {
    fake();
    try {
      const typed = box();
      await act(async () => undefined);
      fireEvent.change(typing(), { target: { value: 'Revenue and cost' } });
      await advance(1000);
      expect(typed.drafted).toEqual([[typed.key, 'Revenue and cost', undefined]]);
      fireEvent.click(handInButton());
      expect(typed.sent).toEqual([['Revenue and cost', false]]);
      cleanup();

      const said = box();
      await pressMic();
      act(() => said.speech.say('revenue and cost'));
      await advance(1000);
      expect(said.drafted).toEqual([[said.key, 'revenue and cost', true]]);
      // a typed word afterwards does not unmark it: any spoken word marks the whole piece
      fireEvent.click(screen.getByRole('button', { name: /the microphone is on/ }));
      act(() => said.speech.end());
      fireEvent.change(typing(), { target: { value: 'revenue and cost, then demand' } });
      await advance(1000);
      expect(said.drafted.at(-1)).toEqual([said.key, 'revenue and cost, then demand', true]);
      fireEvent.click(handInButton());
      expect(said.sent).toEqual([['revenue and cost, then demand', true]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never hands in on its own, whatever the recogniser hears', async () => {
    const b = box();
    await userEvent.click(await micOn());
    act(() => b.speech.say('hand in'));
    act(() => b.speech.say('send\n'));
    act(() => b.speech.end());
    expect(typing().value).toMatch(/^hand in send/);
    await settle();
    expect(b.sent).toEqual([]);
  });

  it('saves the words still being heard as a spoken draft while listening, at least every few seconds, and never puts them in the box', async () => {
    fake();
    try {
      const b = box({ initial: 'Profit first.' });
      await pressMic();
      // one long sentence, nothing committed, a new guess every half second for ten seconds
      const words = 'so I would split it into revenue and cost and then look at price and volume on the revenue side'.split(' ');
      for (let i = 1; i <= 20; i++) {
        act(() => b.speech.hear(words.slice(0, i).join(' ')));
        await advance(500);
        expect(typing()).toHaveValue('Profit first.'); // what is being heard is never in the box
      }
      // saved at least every WORKING_SAVE_MS, not once a second: about three saves in ten seconds
      expect(b.drafted.length).toBeGreaterThanOrEqual(Math.floor(10_000 / WORKING_SAVE_MS));
      expect(b.drafted.length).toBeLessThanOrEqual(Math.ceil(10_000 / WORKING_SAVE_MS));
      for (const [key, text, voice] of b.drafted) {
        expect(key).toBe(b.key);
        expect(text.startsWith('Profit first. so I would')).toBe(true);
        expect(voice).toBe(true);
      }
      // typing while it listens wins: the box takes the keystrokes, and the next save is the box plus what is being heard
      fireEvent.change(typing(), { target: { value: 'Profit first. Then cost.' } });
      act(() => b.speech.hear('and the market'));
      expect(typing()).toHaveValue('Profit first. Then cost.');
      await advance(WORKING_SAVE_MS);
      expect(b.drafted.at(-1)).toEqual([b.key, 'Profit first. Then cost. and the market', true]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('saves and sends the same for a member who never presses the microphone as for one with no microphone at all', async () => {
    fake();
    try {
      const keystrokes = async () => {
        await act(async () => undefined);
        let value = '';
        for (const ch of 'Demand, supply and cost') {
          value += ch;
          fireEvent.change(typing(), { target: { value } });
          await advance(150);
        }
        await advance(60_000); // a minute of nothing
        fireEvent.click(handInButton());
      };
      const withMic = box();
      await keystrokes();
      expect(screen.getByRole('button', { name: /turn the microphone on/ })).toBeInTheDocument(); // it was there, unpressed
      const runs = { drafted: withMic.drafted, sent: withMic.sent, started: withMic.speech.started };
      cleanup();
      const without = box({ speech: null });
      await keystrokes();
      without.unmount(); // both boxes have gone, so both have made their last save
      await act(async () => undefined);
      expect(runs.started).toBe(0);
      expect(runs.drafted).toEqual(without.drafted);
      // typing for about three and a half seconds without a pause: saved once while it went on, and once with the whole of it after it stopped
      const texts = runs.drafted.map(([, text]) => text);
      expect(texts[0].length).toBeLessThan('Demand, supply and cost'.length); // saved before typing stopped,
      expect('Demand, supply and cost'.startsWith(texts[0])).toBe(true); // as what was there then,
      expect(texts).toContain('Demand, supply and cost'); // and the whole of it once it had
      expect(runs.drafted.every(([, , voice]) => voice === undefined)).toBe(true);
      expect(runs.sent).toEqual(without.sent);
      expect(runs.sent).toEqual([['Demand, supply and cost', false]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('hands in the whole sentence when pressed mid-sentence, and shows it is busy while the last words come', async () => {
    const b = box();
    await userEvent.click(await micOn());
    act(() => b.speech.say('we should not'));
    act(() => b.speech.hear('open the'));
    await userEvent.click(handInButton());
    expect(b.speech.stopped).toBe(1);
    expect(b.sent).toEqual([]);
    expect(handInButton()).toBeDisabled();
    expect(handInButton()).toHaveAttribute('aria-busy', 'true');
    // the recogniser commits the rest of the sentence after the press, then ends
    act(() => b.speech.say('open the hotel yet'));
    act(() => b.speech.end());
    await waitFor(() => expect(b.sent).toEqual([['we should not open the hotel yet', true]]));
    expect(handInButton()).not.toHaveAttribute('aria-busy');
    // nothing of that sentence is left over for the next piece of writing
    expect(typing()).toHaveValue(kind === 'chat' ? '' : 'we should not open the hotel yet');
    expect(screen.getByRole('button', { name: /turn the microphone on/ })).toBeInTheDocument();
  });

  it('hands in what was heard if the last words never come, after a bounded wait', async () => {
    fake();
    try {
      const b = box();
      await pressMic();
      act(() => b.speech.say('we should not'));
      act(() => b.speech.hear('open it'));
      fireEvent.click(handInButton());
      await advance(TAIL_WAIT_MS - 1);
      expect(b.sent).toEqual([]);
      expect(b.speech.aborted).toBe(0);
      await advance(1);
      expect(b.speech.aborted).toBe(1);
      expect(b.sent).toEqual([['we should not open it', true]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('hands in the words being heard in an empty box', async () => {
    const b = box();
    await userEvent.click(await micOn());
    expect(handInButton()).toBeDisabled();
    act(() => b.speech.hear('demand first'));
    expect(handInButton()).toBeEnabled();
    await userEvent.click(handInButton());
    act(() => b.speech.end()); // nothing more was committed
    await waitFor(() => expect(b.sent).toEqual([['demand first', true]]));
  });

  it('hands nothing in, and keeps the last words as the draft, when the stage takes the box away while it waits', async () => {
    const b = box();
    await userEvent.click(await micOn());
    act(() => b.speech.say('margins are thin'));
    await userEvent.click(handInButton());
    act(() => b.speech.say('and falling'));
    b.unmount();
    await waitFor(() => expect(b.drafted.at(-1)).toEqual([b.key, 'margins are thin and falling', true]));
    expect(b.sent).toEqual([]);
  });

  it.runIf(kind === 'chat')('starts typed again after a spoken message is sent', async () => {
    const b = box();
    await userEvent.click(await micOn());
    act(() => b.speech.say('who pays'));
    await userEvent.click(handInButton());
    act(() => b.speech.end());
    await waitFor(() => expect(b.sent).toEqual([['who pays', true]]));
    await userEvent.type(typing(), 'and how much{Enter}');
    expect(b.sent).toEqual([
      ['who pays', true],
      ['and how much', false],
    ]);
  });

  it.runIf(kind === 'write')('keeps the line that says it is saved as it goes, beside the microphone and the hand-in button', async () => {
    box();
    const mic = await micOn();
    expect(screen.getByText('Saved as you type. If time runs out, what is here is kept as an unfinished draft.')).toBeInTheDocument();
    // the microphone and Hand in sit together, so a narrow screen wraps the line above them rather than splitting the two buttons
    expect(mic.parentElement).toBe(handInButton().parentElement);
    expect(typing()).toHaveAttribute('maxLength', String(4000));
  });
});
