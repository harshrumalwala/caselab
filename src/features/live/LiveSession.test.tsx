import { act, cleanup, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { LiveView, Message } from '../../data/liveCase';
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
 * The microphone belongs to the two parts of a case that are a conversation (issue #272). The framework, the brainstorm and the
 * recommendation are written hand-ins, and so is "Where would you start?", which sits inside the framework writing stage where the
 * draft drives the 30-second grace.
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

  it('puts none on "Where would you start?", the framework, the brainstorm or the recommendation', async () => {
    const boxes: [Partial<LiveView>, string][] = [
      [{ stage: 'framework_write', frameworkPhase: 'direction' }, 'Where would you start?'],
      [{ stage: 'framework_write', frameworkPhase: 'framework' }, 'Your framework'],
      [{ stage: 'brainstorm_write' }, 'Your ideas'],
      [{ stage: 'recommend_write' }, 'Your recommendation'],
    ];
    for (const [over, label] of boxes) {
      screenWith(over);
      await act(async () => undefined); // let any availability answer land
      expect(screen.getByLabelText(label)).toBeInTheDocument();
      expect(mic()).not.toBeInTheDocument();
      cleanup();
    }
  });
});
