import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { LiveView, Message } from '../../data/liveCase';
import { speechFrom } from '../../data/speech';
import { fakeSpeech } from '../../test/fakeSpeech';
import { LiveSessionScreen } from './LiveSession';
import type { LiveSession } from './useLiveSession';

const NOW = Date.parse('2026-11-18T10:00:00Z');

const msg = (stage: Message['stage'], kind: Message['kind'], text: string, id = 1): Message => ({ id, at: NOW, from: 'coach', stage, kind, text });

const liveView = (over: Partial<LiveView> = {}): LiveView => ({
  sessionId: 'live-1',
  serverNow: NOW,
  startedAt: NOW - 10 * 60_000,
  endsAt: NOW + 5 * 60_000,
  stage: 'recommend_think',
  stageStartedAt: NOW,
  stageEndsAt: NOW + 30_000,
  plannedEndsAt: NOW + 30_000,
  frameworkPhase: 'framework',
  messages: [],
  exhibits: [],
  drafts: {},
  scratchpad: '',
  submissions: [],
  clarifyCount: 0,
  beatsTotal: 3,
  beatsShown: 3,
  exhibitsTotal: 3,
  hasBrainstorm: true,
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

/** Enough of the running case for the screen to draw itself; nothing in these tests presses anything. */
const session = () => ({ now: NOW, busy: false, pending: null, error: null }) as unknown as LiveSession;

/**
 * A thinking stage is a card and shows none of the conversation, so the thanks for the work just handed in is read back out of what
 * Bucket said as the stage opened and put in front of the stage's own line (issue #195).
 */
describe('the thanks for work handed in, on a thinking stage', () => {
  it('is said in front of the stage\'s own line when the member handed their ideas in', () => {
    const view = liveView({
      messages: [msg('brainstorm_write', 'notice', 'Write your ideas now. You have a minute and a half.'), msg('recommend_think', 'text', 'Thanks, I have your ideas.', 2)],
    });
    render(<LiveSessionScreen s={session()} view={view} />);
    expect(screen.getByText(/^Thanks, I have your ideas\./)).toBeInTheDocument();
    expect(screen.getByText(/Thanks, I have your ideas\..+/)).toBeInTheDocument(); // one thing Bucket says, with the stage's own line after it
    expect(screen.getByText('Think about your recommendation')).toBeInTheDocument();
  });

  it('is not there when the clock took the box away', () => {
    const view = liveView({ messages: [msg('brainstorm_write', 'notice', 'Write your ideas now. You have a minute and a half.')] });
    render(<LiveSessionScreen s={session()} view={view} />);
    expect(screen.queryByText(/Thanks, I have your/)).not.toBeInTheDocument();
    expect(screen.getByText('Think about your recommendation')).toBeInTheDocument();
  });
});

/**
 * Issue #281: once the prompt stage is over, the case prompt and the clarifying questions with Bucket's answers can be opened again on
 * every later stage. It is built from the prompt stage's messages alone, opening it asks nothing of the case, and it stays open from one
 * stage to the next. The case below is invented.
 */
describe('looking back at the case and the clarifying questions (issue #281)', () => {
  const PROMPT = 'A ferry company on a cold lake wants to know whether to add a night crossing.';
  const Q1 = 'How many crossings run today?';
  const A1 = 'Six a day, all in daylight.';
  const Q2 = 'Is there a budget for new crew?';
  const A2 = 'Enough for one extra shift.';
  const member = (stage: Message['stage'], text: string, id: number): Message => ({ id, at: NOW, from: 'user', stage, kind: 'text', text });
  const promptStage: Message[] = [msg('prompt', 'notice', PROMPT, 1), member('prompt', Q1, 2), msg('prompt', 'text', A1, 3), member('prompt', Q2, 4), msg('prompt', 'text', A2, 5)];
  // Everything after the prompt stage, a hint and notices among it, none of which belongs in the section.
  const LATER = ['Framework time. Take a minute to think.', 'Here is the first exhibit.', 'A hint: look at who travels after dark.', 'Thanks, I have your ideas.', 'Write your recommendation now.'];
  const later: Message[] = [
    msg('framework_think', 'notice', LATER[0], 6),
    msg('exhibits', 'notice', LATER[1], 7),
    member('exhibits', 'Night trips would be mostly freight.', 8),
    msg('exhibits', 'hint', LATER[2], 9),
    msg('recommend_think', 'text', LATER[3], 10),
    msg('recommend_write', 'notice', LATER[4], 11),
  ];
  const exhibit = { beat: 0, title: 'Crossings by hour', caption: '', columns: ['Hour', 'Cars'], rows: [['06:00', '40']], approx: false, chart: null };
  const AFTER: [string, Partial<LiveView>][] = [
    ['framework thinking', { stage: 'framework_think' }],
    ['framework writing', { stage: 'framework_write', frameworkPhase: 'framework' }],
    ['where you would start', { stage: 'framework_write', frameworkPhase: 'direction' }],
    ['an exhibit on the table', { stage: 'exhibits', beatsShown: 1, exhibits: [exhibit] }],
    ['a part talked through', { stage: 'exhibits', beatsShown: 2, exhibits: [exhibit] }],
    ['brainstorm thinking', { stage: 'brainstorm_think' }],
    ['brainstorm writing', { stage: 'brainstorm_write' }],
    ['recommendation thinking', { stage: 'recommend_think' }],
    ['recommendation writing', { stage: 'recommend_write' }],
  ];
  const section = () => screen.getByText('The case and your questions').closest('details') as HTMLDetailsElement;

  /** A running case whose every action is a spy, so a test can show that none was used. */
  const spied = () => {
    const names = ['start', 'ready', 'submit', 'say', 'next', 'pause', 'unpause', 'end', 'retryFeedback', 'saveDraft', 'saveScratchpad', 'markLogged', 'clearError'] as const;
    const calls = Object.fromEntries(names.map((n) => [n, vi.fn(() => Promise.resolve())])) as Record<(typeof names)[number], ReturnType<typeof vi.fn>>;
    return { s: { now: NOW, busy: false, pending: null, error: null, ...calls } as unknown as LiveSession, calls };
  };

  it('is on every stage after the prompt, in every mode, closed, and opens to the prompt and each question with its answer in order', async () => {
    for (const mode of ['practice', 'interview', 'learning'] as const) {
      for (const [name, over] of AFTER) {
        render(<LiveSessionScreen s={session()} view={liveView({ ...over, mode, messages: [...promptStage, ...later] })} speech={null} />);
        const details = section();
        expect(details.open, `${name} in ${mode}`).toBe(false);
        expect(within(details).getByText(PROMPT)).not.toBeVisible();
        await userEvent.click(screen.getByText('The case and your questions'));
        expect(details.open, `${name} in ${mode}`).toBe(true);
        expect(within(details).getByText(PROMPT)).toBeVisible();
        const text = details.textContent ?? '';
        const at = [PROMPT, Q1, A1, Q2, A2].map((t) => text.indexOf(t));
        expect(at.every((i) => i >= 0), `${name} in ${mode}`).toBe(true);
        expect(at).toEqual([...at].sort((a, b) => a - b));
        for (const t of [...LATER, 'Night trips would be mostly freight.', exhibit.title]) expect(within(details).queryByText(t, { exact: false })).not.toBeInTheDocument();
        expect(within(details).queryByRole('textbox')).not.toBeInTheDocument();
        expect(within(details).queryByRole('button')).not.toBeInTheDocument();
        cleanup();
      }
    }
  });

  it('is a native disclosure, read in order, and sits under Bucket\'s line', () => {
    render(<LiveSessionScreen s={session()} view={liveView({ stage: 'framework_think', messages: [...promptStage, ...later] })} speech={null} />);
    const details = section();
    expect(details.tagName).toBe('DETAILS');
    expect(details.querySelector('summary')).toHaveTextContent('The case and your questions');
    const think = screen.getByText('Think about your structure');
    expect(details.compareDocumentPosition(think) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    cleanup();
    // on the exhibit discussion it is in the conversation's column, not in the exhibit's sticky panel
    render(<LiveSessionScreen s={session()} view={liveView({ stage: 'exhibits', beatsShown: 1, exhibits: [exhibit], messages: [...promptStage, ...later] })} speech={null} />);
    expect(screen.getByRole('region', { name: 'The exhibit on the table' })).not.toContainElement(section());
    expect(section().compareDocumentPosition(screen.getByLabelText('Conversation')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('is not drawn on the prompt stage, on the paused screen, or once the case is done', () => {
    for (const over of [{ stage: 'prompt' }, { stage: 'recommend_write', pausedAt: NOW }, { stage: 'exhibits', beatsShown: 1, exhibits: [exhibit], pausedAt: NOW }, { stage: 'done' }] as Partial<LiveView>[]) {
      render(<LiveSessionScreen s={session()} view={liveView({ ...over, messages: [...promptStage, ...later] })} speech={null} />);
      expect(screen.queryByText('The case and your questions')).not.toBeInTheDocument();
      expect(screen.queryByText('The case')).not.toBeInTheDocument();
      cleanup();
    }
    // the prompt stage shows the conversation itself, the prompt once
    render(<LiveSessionScreen s={session()} view={liveView({ stage: 'prompt', messages: promptStage })} speech={null} />);
    expect(screen.getAllByText(PROMPT)).toHaveLength(1);
  });

  it('is the prompt alone when no questions were asked, under a label that does not mention them', async () => {
    render(<LiveSessionScreen s={session()} view={liveView({ stage: 'brainstorm_write', messages: [promptStage[0], ...later] })} speech={null} />);
    expect(screen.queryByText(/question/i)).not.toBeInTheDocument();
    await userEvent.click(screen.getByText('The case'));
    const details = screen.getByText('The case').closest('details') as HTMLDetailsElement;
    expect(within(details).getByText(PROMPT)).toBeVisible();
    expect(within(details).getAllByText(/./, { selector: 'p' })).toHaveLength(1);
  });

  it('shows a question whose answer never came on its own', async () => {
    render(<LiveSessionScreen s={session()} view={liveView({ stage: 'framework_think', messages: [...promptStage.slice(0, 4), ...later] })} speech={null} />);
    await userEvent.click(screen.getByText('The case and your questions'));
    const details = section();
    expect(within(details).getByText(Q2)).toBeVisible();
    expect(within(details).queryByText(A2)).not.toBeInTheDocument();
    expect(details.textContent?.trim().endsWith(Q2)).toBe(true);
  });

  it('asks nothing of the case when it is opened or closed', async () => {
    for (const [, over] of AFTER) {
      const { s, calls } = spied();
      render(<LiveSessionScreen s={s} view={liveView({ ...over, messages: [...promptStage, ...later] })} speech={null} />);
      await userEvent.click(screen.getByText('The case and your questions'));
      await userEvent.click(screen.getByText('The case and your questions'));
      expect(section().open).toBe(false);
      for (const [name, fn] of Object.entries(calls)) expect(fn, name).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it('stays open as the case moves from stage to stage, until the member closes it', async () => {
    const { s } = spied();
    const at = (i: number) => liveView({ ...AFTER[i][1], messages: [...promptStage, ...later] });
    const { rerender } = render(<LiveSessionScreen s={s} view={at(0)} speech={null} />);
    await userEvent.click(screen.getByText('The case and your questions'));
    for (let i = 1; i < AFTER.length; i++) {
      rerender(<LiveSessionScreen s={s} view={at(i)} speech={null} />);
      await act(async () => undefined); // let any toggle event land
      expect(section().open, AFTER[i][0]).toBe(true);
      expect(within(section()).getByText(PROMPT)).toBeVisible();
    }
    // closed, it stays closed on the next stage
    rerender(<LiveSessionScreen s={s} view={at(3)} speech={null} />);
    await act(async () => undefined);
    await userEvent.click(screen.getByText('The case and your questions'));
    expect(section().open).toBe(false);
    rerender(<LiveSessionScreen s={s} view={at(5)} speech={null} />);
    await act(async () => undefined);
    expect(section().open).toBe(false);
  });

  it('is not repeated inside "Your work so far" on the recommendation stages', async () => {
    for (const stage of ['recommend_think', 'recommend_write'] as const) {
      render(<LiveSessionScreen s={session()} view={liveView({ stage, messages: [...promptStage, ...later] })} speech={null} />);
      const work = screen.getByText('Your work so far').closest('details') as HTMLDetailsElement;
      expect(within(work).queryByText(PROMPT)).not.toBeInTheDocument();
      expect(within(work).queryByText(A1)).not.toBeInTheDocument();
      expect(screen.getAllByText(PROMPT)).toHaveLength(1);
      cleanup();
    }
  });
});

/**
 * The microphone was on the two parts of a case that are a conversation (issue #272). Since #274 marks a spoken hand-in spoken and #275
 * makes speaking count as working, it is on every box the member answers in: the two chat boxes, "Where would you start?", the
 * framework, the brainstorm and the recommendation. The scratchpad is private notes, and has none.
 */
describe('which boxes take a spoken answer', () => {
  const screenWith = (over: Partial<LiveView>) => {
    const speech = fakeSpeech({ availability: 'available' });
    render(<LiveSessionScreen s={session()} view={liveView(over)} speech={speech} />);
  };
  const mic = () => screen.queryByRole('button', { name: /microphone/i });

  it('puts one on the clarifying questions', async () => {
    screenWith({ stage: 'prompt' });
    expect(await screen.findByRole('button', { name: /turn the microphone on/ })).toBeInTheDocument();
    expect(screen.getByLabelText('Ask a clarifying question')).toBeInTheDocument();
  });

  it('puts one on the exhibit discussion', async () => {
    screenWith({ stage: 'exhibits', beatsShown: 1, beatsTotal: 3 });
    expect(await screen.findByRole('button', { name: /turn the microphone on/ })).toBeInTheDocument();
    expect(screen.getByLabelText('Your thinking')).toBeInTheDocument();
  });

  // Issue #275 criterion 1: this was #273's "puts none on ..." test. It now holds the opposite, box by box, and the scratchpad apart.
  it('puts one on all six boxes the member answers in, in every mode, and none on the scratchpad', async () => {
    const boxes: [Partial<LiveView>, string][] = [
      [{ stage: 'prompt' }, 'Ask a clarifying question'],
      [{ stage: 'exhibits', beatsShown: 1, beatsTotal: 3 }, 'Your thinking'],
      [{ stage: 'framework_write', frameworkPhase: 'direction' }, 'Where would you start?'],
      [{ stage: 'framework_write', frameworkPhase: 'framework' }, 'Your framework'],
      [{ stage: 'brainstorm_write' }, 'Your ideas'],
      [{ stage: 'recommend_write' }, 'Your recommendation'],
    ];
    for (const mode of ['practice', 'interview', 'learning'] as const) {
      for (const [over, label] of boxes) {
        screenWith({ ...over, mode });
        expect(await screen.findByRole('button', { name: /turn the microphone on/ }), `${label} in ${mode}`).toBeInTheDocument();
        expect(screen.getByLabelText(label)).toBeInTheDocument();
        expect(screen.getAllByRole('button', { name: /microphone/i })).toHaveLength(1);
        cleanup();
      }
    }
    // The scratchpad of the framework thinking stage is private notes: no microphone there, and none anywhere on that stage.
    screenWith({ stage: 'framework_think' });
    await act(async () => undefined); // let any availability answer land
    expect(screen.getByLabelText(/Scratchpad/)).toBeInTheDocument();
    expect(mic()).not.toBeInTheDocument();
  });

  it('puts none on any box where the browser cannot recognise speech on the device, and says nothing about it', async () => {
    for (const [over, label] of [
      [{ stage: 'framework_write', frameworkPhase: 'framework' }, 'Your framework'],
      [{ stage: 'framework_write', frameworkPhase: 'direction' }, 'Where would you start?'],
      [{ stage: 'recommend_write' }, 'Your recommendation'],
    ] as [Partial<LiveView>, string][]) {
      for (const speech of [null, fakeSpeech({ availability: 'unavailable' })]) {
        render(<LiveSessionScreen s={session()} view={liveView(over)} speech={speech} />);
        await act(async () => undefined);
        expect(screen.getByLabelText(label)).toBeInTheDocument();
        expect(mic()).not.toBeInTheDocument();
        expect(screen.queryByText(/language pack/i)).not.toBeInTheDocument();
        cleanup();
      }
    }
  });
});

/** The six boxes, the stage that shows each, and the button that hands in or sends what is in it. */
const SIX: { over: Partial<LiveView>; label: string; key: string; button: string; via: 'say' | 'submit' }[] = [
  { over: { stage: 'prompt' }, label: 'Ask a clarifying question', key: 'clarify', button: 'Send', via: 'say' },
  { over: { stage: 'exhibits', beatsShown: 1, beatsTotal: 3 }, label: 'Your thinking', key: 'exhibit', button: 'Send', via: 'say' },
  { over: { stage: 'framework_write', frameworkPhase: 'direction' }, label: 'Where would you start?', key: 'direction', button: 'Send', via: 'say' },
  { over: { stage: 'framework_write', frameworkPhase: 'framework' }, label: 'Your framework', key: 'framework', button: 'Hand in framework', via: 'submit' },
  { over: { stage: 'brainstorm_write' }, label: 'Your ideas', key: 'brainstorm', button: 'Hand in ideas', via: 'submit' },
  { over: { stage: 'recommend_write' }, label: 'Your recommendation', key: 'recommendation', button: 'Hand in recommendation', via: 'submit' },
];

/** A running case that records what the screen asks of it. */
const recording = () => {
  const calls = { saveDraft: vi.fn(() => Promise.resolve()), submit: vi.fn(() => Promise.resolve()), say: vi.fn(() => Promise.resolve()) };
  return { s: { now: NOW, busy: false, pending: null, error: null, ...calls } as unknown as LiveSession, calls };
};

describe('what each box tells the case about how it was written (issue #275)', () => {
  it('saves and hands in a spoken piece as spoken, and a typed one as typed, on all six boxes', async () => {
    for (const b of SIX) {
      // spoken
      const spoken = recording();
      const speech = fakeSpeech({ availability: 'available' });
      render(<LiveSessionScreen s={spoken.s} view={liveView(b.over)} speech={speech} />);
      await userEvent.click(await screen.findByRole('button', { name: /turn the microphone on/ }));
      act(() => speech.say('margins are thin'));
      await waitFor(() => expect(spoken.calls.saveDraft).toHaveBeenCalledWith(b.key, 'margins are thin', true), { timeout: 2000 });
      await userEvent.click(screen.getByRole('button', { name: b.button }));
      act(() => speech.end());
      await waitFor(() => expect(spoken.calls[b.via]).toHaveBeenCalledWith('margins are thin', true));
      cleanup();

      // typed, with the microphone there and never pressed
      const typed = recording();
      render(<LiveSessionScreen s={typed.s} view={liveView(b.over)} speech={fakeSpeech({ availability: 'available' })} />);
      await screen.findByRole('button', { name: /turn the microphone on/ });
      await userEvent.type(screen.getByLabelText(b.label), 'margins are thin');
      await waitFor(() => expect(typed.calls.saveDraft).toHaveBeenCalled(), { timeout: 2000 });
      expect(typed.calls.saveDraft.mock.calls.every((c: unknown[]) => c[2] === undefined)).toBe(true);
      await userEvent.click(screen.getByRole('button', { name: b.button }));
      expect(typed.calls[b.via]).toHaveBeenCalledWith('margins are thin', false);
      cleanup();
    }
  });
});

/** A stand-in for the browser's recogniser, to show what the four new boxes ask of the real adapter (`speechFrom`). */
class StandInRecognition {
  static asked: { langs: string[]; processLocally: boolean }[] = [];
  static made: StandInRecognition[] = [];
  static available(o: { langs: string[]; processLocally: boolean }) {
    StandInRecognition.asked.push(o);
    return Promise.resolve('downloadable');
  }
  static install(o: { langs: string[]; processLocally: boolean }) {
    StandInRecognition.asked.push(o);
    return Promise.resolve(true);
  }
  lang = '';
  continuous = false;
  interimResults = false;
  processLocally = false;
  locallyAtStart: boolean | null = null;
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  constructor() {
    StandInRecognition.made.push(this);
  }
  start() {
    this.locallyAtStart = this.processLocally;
  }
  stop() {}
  abort() {}
}

describe('the four hand-in boxes, on the real adapter', () => {
  it('recognise on the device only: processLocally on every start, and a missing pack asks for it and falls back to nothing', async () => {
    for (const b of SIX.slice(2)) {
      StandInRecognition.asked = [];
      StandInRecognition.made = [];
      render(<LiveSessionScreen s={recording().s} view={liveView(b.over)} speech={speechFrom(StandInRecognition)} />);
      await userEvent.click(await screen.findByRole('button', { name: /turn the microphone on/ }));
      expect(StandInRecognition.made).toHaveLength(1);
      expect(StandInRecognition.made[0].locallyAtStart).toBe(true);
      // no pack: the browser refuses rather than sending the audio anywhere, and the box asks for the pack from the member's own press
      act(() => {
        StandInRecognition.made[0].onerror?.({ error: 'service-not-allowed' });
        StandInRecognition.made[0].onend?.();
      });
      expect(await screen.findByText(/one-time language pack keeps your voice on this device/)).toBeInTheDocument();
      expect(StandInRecognition.made).toHaveLength(1); // nothing started again on its own
      await userEvent.click(screen.getByRole('button', { name: /Download it/ }));
      await waitFor(() => expect(StandInRecognition.made).toHaveLength(2));
      expect(StandInRecognition.made[1].locallyAtStart).toBe(true);
      expect(StandInRecognition.asked.every((o) => o.processLocally === true)).toBe(true);
      cleanup();
    }
  });
});

/** The brainstorm's question is said in a line neither brainstorm screen shows, so both put it at the top. */
describe('the brainstorm question on screen', () => {
  const opened = msg('brainstorm_think', 'notice', 'Brainstorm: ways to grow revenue. You have 30 seconds to think before you write.');

  it('heads the thinking card', () => {
    render(<LiveSessionScreen s={session()} view={liveView({ stage: 'brainstorm_think', messages: [opened] })} />);
    expect(screen.getByRole('heading', { name: 'Brainstorm: ways to grow revenue' })).toBeInTheDocument();
  });

  it('stands above the box the ideas are written in', () => {
    const write = msg('brainstorm_write', 'notice', 'Write your ideas now. You have a minute and a half.', 2);
    render(<LiveSessionScreen s={session()} view={liveView({ stage: 'brainstorm_write', stageEndsAt: NOW + 90_000, messages: [opened, write] })} />);
    expect(screen.getByRole('heading', { name: 'Brainstorm: ways to grow revenue' })).toBeInTheDocument();
    expect(screen.getByLabelText('Your ideas')).toBeInTheDocument();
  });

  it('leaves the card its own title when the brainstorm names no topic', () => {
    render(<LiveSessionScreen s={session()} view={liveView({ stage: 'brainstorm_think', messages: [] })} />);
    expect(screen.getByRole('heading', { name: 'Think about the brainstorm' })).toBeInTheDocument();
  });
});
