// Issue #275: the microphone on the framework, "Where would you start?", the brainstorm and the recommendation, played through the
// real engine and request handler (the in-memory twin of the live-case function), so what the clock and the stored case do is the
// engine's own answer, not a stand-in's.
//
// The clock is a fake one throughout (every timer and Date), so a 3-minute stage is played in a moment. The recogniser is `fakeSpeech`:
// jsdom has none, which is why the owner checks the real thing in a browser before this merges (criterion 17).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PLANNED_MS, stageEndsAt, WRITING_GRACE_MS, type LiveMode } from '../../../supabase/functions/_shared/liveCase';
import type { SpeechApi } from '../../data/speech';
import { SAMPLE_LIBRARY, SAMPLE_LIBRARY_SOLUTIONS } from '../../test/fakeBackend';
import { fakeSpeech, type FakeSpeech } from '../../test/fakeSpeech';
import { createMemoryLive } from '../../test/memoryLive';
import { LiveSessionScreen } from './LiveSession';
import { WORKING_SAVE_MS } from './liveParts';
import { useLiveSession } from './useLiveSession';

const NOON = Date.parse('2026-12-23T12:00:00Z');
const CASE = SAMPLE_LIBRARY[0];
const USER = 'member-1';

beforeEach(() => {
  vi.useFakeTimers({ now: NOON, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** The running case on screen, as the live-case page draws it, with the recogniser the test drives. */
function Harness({ repo, speech }: { repo: ReturnType<typeof createMemoryLive>; speech: SpeechApi | null }) {
  const s = useLiveSession(repo);
  return s.view ? <LiveSessionScreen s={s} view={s.view} speech={speech} /> : null;
}

/** Moves the clock on and lets every request it sets off come back. */
const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

function setUp(mode: LiveMode = 'practice') {
  const live = createMemoryLive({
    userId: USER,
    cases: { [CASE.id]: { info: { name: CASE.name, book: CASE.book, caseType: CASE.caseType, industry: CASE.industry }, solution: SAMPLE_LIBRARY_SOLUTIONS[CASE.id] } },
    now: () => Date.now(),
  });
  live.control.reply = (kind) =>
    kind === 'feedback' || kind === 'delivery'
      ? undefined
      : { message: 'Good.', assessment: 'progress', beat_complete: kind === 'exhibit', direction_clear: kind === 'direction' };
  const stored = () => [...live.db.values()][0].state;
  let speech: FakeSpeech = fakeSpeech({ availability: 'available' });
  const open = async () => {
    speech = fakeSpeech({ availability: 'available' });
    render(<Harness repo={live} speech={speech} />);
    await advance(0);
  };
  /** A page refresh: everything on screen is forgotten, the case is not. */
  const refresh = async () => {
    cleanup();
    await advance(0);
    await open();
  };
  return {
    live,
    stored,
    get speech() {
      return speech;
    },
    open,
    refresh,
    start: async () => {
      await live.start(CASE.id, mode);
      await open();
    },
    click: async (name: string | RegExp) => {
      fireEvent.click(screen.getByRole('button', { name }));
      await advance(0);
    },
    pressMic: async () => {
      fireEvent.click(screen.getByRole('button', { name: /turn the microphone on/ }));
      await advance(0);
    },
    /** Hand in or Send while the microphone is on: it stops, its last words arrive, then the piece goes. */
    handInListening: async (name: string | RegExp) => {
      fireEvent.click(screen.getByRole('button', { name }));
      await advance(0);
      act(() => speech.end());
      await advance(0);
    },
  };
}

const box = (label: string) => screen.getByLabelText(label) as HTMLTextAreaElement;

describe('speaking through the end of a timed writing stage', () => {
  it('runs into the 30 seconds of grace a typist gets, with nothing committed, and the clock takes what was said', async () => {
    const c = setUp();
    await c.start();
    await c.click('Ready for framework');
    await c.click('Ready to write');
    expect(c.stored().stage).toBe('framework_write');
    const soft = c.stored().stageStartedAt + PLANNED_MS.framework_write;
    const hard = soft + WRITING_GRACE_MS;
    expect(stageEndsAt(c.stored())).toBe(soft);

    await c.pressMic();
    await advance(soft - 25_000 - Date.now());
    // One long sentence through the last 25 seconds and on to the hard end. The recogniser commits nothing: every result is a guess.
    const words = Array.from({ length: 70 }, (_, i) => `w${i + 1}`);
    const heardAt: number[] = [];
    let i = 0;
    while (Date.now() < hard + 3000) {
      if (c.stored().stage !== 'framework_write') break;
      heardAt[i] = Date.now();
      act(() => c.speech.hear(words.slice(0, i + 1).join(' ')));
      i += 1;
      await advance(1000);
      if (Date.now() > soft + 2000 && Date.now() < hard - 2000) {
        // past the planned end, and still writing: the stage runs on into its grace, and never past `hard`
        expect(c.stored().stage).toBe('framework_write');
        expect(stageEndsAt(c.stored())).toBe(hard);
        expect(c.stored().draftVoice?.framework).toBe(true);
        expect(box('Your framework')).toHaveValue(''); // the words being heard are never put in the box
      }
    }
    // the clock took the framework at the hard end, as the draft it held: what was said, marked spoken
    const framework = c.stored().submissions.find((s) => s.kind === 'framework');
    expect(framework).toMatchObject({ timedOut: true, voice: true });
    const kept = framework!.text.split(' ');
    expect(kept).toEqual(words.slice(0, kept.length)); // in order, nothing invented
    const lastKept = heardAt[kept.length - 1];
    const lost = hard - lastKept;
    // Criterion 12, measured: what is lost is what was said after the last save, which is at most WORKING_SAVE_MS before the end.
    expect(lost).toBeLessThanOrEqual(WORKING_SAVE_MS);
    expect(lastKept).toBeLessThan(hard); // and nothing said after the end counts
  });

  it('gives a member typing without a pause through the end the same 30 seconds of grace, and the clock takes all but the last seconds', async () => {
    // The owner's case of 2026-12-28: typing flat out through the last forty seconds saved nothing, because a typed draft was saved only
    // once typing stopped for a second. No save reached the case in the last 20 seconds, so there was no grace, and the hand-in the
    // clock took was missing those forty seconds.
    for (const stage of ['framework', 'recommendation'] as const) {
      cleanup();
      vi.setSystemTime(NOON);
      const c = setUp();
      await c.start();
      await c.click('Ready for framework');
      await c.click('Ready to write');
      if (stage === 'recommendation') {
        await c.click(/^Hand in framework$/).catch(() => undefined);
      }
      const stageName = stage === 'framework' ? 'framework_write' : 'recommend_write';
      if (stage === 'recommendation') {
        // the quickest way to the recommendation from here: end the discussion and take the thinking stage straight away
        while (c.stored().stage !== 'recommend_think' && c.stored().stage !== 'recommend_write' && c.stored().stage !== 'done') await advance(5000);
        if (c.stored().stage === 'recommend_think') await c.click('Ready to write');
      }
      expect(c.stored().stage).toBe(stageName);
      const label = stage === 'framework' ? 'Your framework' : 'Your recommendation';
      const soft = c.stored().stageStartedAt + PLANNED_MS[stageName];
      const hard = soft + WRITING_GRACE_MS;
      await advance(soft - 40_000 - Date.now());
      // a keystroke every 300 ms from forty seconds before the planned end until the stage is gone: never a one-second pause
      let typed = '';
      const typedAt: number[] = [];
      while (c.stored().stage === stageName && Date.now() < hard + 3000) {
        typed += String.fromCharCode(97 + (typed.length % 26));
        typedAt.push(Date.now());
        fireEvent.change(box(label), { target: { value: typed } });
        await advance(300);
        if (Date.now() > soft + 2000 && Date.now() < hard - 2000) {
          expect(c.stored().stage, stage).toBe(stageName); // still writing past the planned end: into the grace
          expect(stageEndsAt(c.stored()), stage).toBe(hard);
        }
      }
      const piece = c.stored().submissions.find((s) => s.kind === stage);
      expect(piece, stage).toMatchObject({ timedOut: true });
      expect(typed.startsWith(piece!.text), stage).toBe(true); // what was typed, in order, nothing invented
      const lastKept = typedAt[piece!.text.length - 1];
      expect(hard - lastKept, stage).toBeLessThanOrEqual(WORKING_SAVE_MS + 1000); // at most the last few seconds are lost
      expect(lastKept, stage).toBeLessThan(hard); // and nothing typed after the end counts
    }
  });

  it('gives no grace to a member who never presses the microphone and leaves the stage idle, as before', async () => {
    const c = setUp();
    await c.start();
    await c.click('Ready for framework');
    await c.click('Ready to write');
    const saves = vi.spyOn(c.live, 'saveDraft');
    const soft = c.stored().stageStartedAt + PLANNED_MS.framework_write;
    fireEvent.change(box('Your framework'), { target: { value: 'Revenue and cost' } });
    await advance(1000);
    expect(saves).toHaveBeenCalledTimes(1);
    expect(saves).toHaveBeenLastCalledWith(expect.any(String), 'framework', 'Revenue and cost', false);
    await advance(soft - Date.now() + 1000);
    // idle for the last minute and more: the stage ends at its planned time, and no request went out meanwhile
    expect(saves).toHaveBeenCalledTimes(1);
    expect(c.stored().submissions.find((s) => s.kind === 'framework')).toMatchObject({ text: 'Revenue and cost', timedOut: true });
    expect(c.stored().submissions.find((s) => s.kind === 'framework')?.voice).toBeUndefined();
  });
});

describe('a spoken draft after a refresh', () => {
  it('is still handed in or sent as spoken, box by box, and a typed piece stays typed', async () => {
    const c = setUp();
    await c.start();

    // The clarifying question (a #273 box): spoken, saved, the page refreshed, a typed word added, sent.
    await c.pressMic();
    act(() => c.speech.say('who pays for the rooms'));
    await advance(1000);
    await c.refresh();
    expect(box('Ask a clarifying question')).toHaveValue('who pays for the rooms');
    fireEvent.change(box('Ask a clarifying question'), { target: { value: 'who pays for the rooms, and how' } });
    await c.click(/^Send$/);
    expect(c.stored().messages.filter((m) => m.from === 'user').at(-1)).toMatchObject({ text: 'who pays for the rooms, and how', voice: true });

    // A typed question stays typed.
    fireEvent.change(box('Ask a clarifying question'), { target: { value: 'who are the competitors' } });
    await c.click(/^Send$/);
    expect(c.stored().messages.filter((m) => m.from === 'user').at(-1)?.voice).toBeUndefined();

    await c.click('Ready for framework');
    await c.click('Ready to write');

    // The framework.
    await c.pressMic();
    act(() => c.speech.say('demand and supply'));
    await advance(1000);
    await c.refresh();
    expect(box('Your framework')).toHaveValue('demand and supply');
    fireEvent.change(box('Your framework'), { target: { value: 'demand and supply, then cost' } });
    await c.click('Hand in framework');
    expect(c.stored().submissions.find((s) => s.kind === 'framework')).toMatchObject({ text: 'demand and supply, then cost', voice: true, timedOut: false });

    // Where would you start?
    await c.pressMic();
    act(() => c.speech.say('demand first'));
    await advance(1000);
    await c.refresh();
    expect(box('Where would you start?')).toHaveValue('demand first');
    fireEvent.change(box('Where would you start?'), { target: { value: 'demand first, by season' } });
    await c.click(/^Send$/);
    expect(c.stored().submissions.find((s) => s.kind === 'direction')).toMatchObject({ text: 'demand first, by season', voice: true });

    // The exhibit discussion (a #273 box), then the two parts that are talked through, typed.
    await c.pressMic();
    act(() => c.speech.say('off-peak is forty percent'));
    await advance(1000);
    await c.refresh();
    fireEvent.change(box('Your thinking'), { target: { value: 'off-peak is forty percent, below break-even' } });
    await c.click(/^Send$/);
    expect(c.stored().messages.filter((m) => m.from === 'user').at(-1)).toMatchObject({ text: 'off-peak is forty percent, below break-even', voice: true });
    for (const typed of ['Peak runs four months', 'Break-even needs 55 percent']) {
      fireEvent.change(box('Your thinking'), { target: { value: typed } });
      await c.click(/^Send$/);
      expect(c.stored().messages.filter((m) => m.from === 'user').at(-1)).toMatchObject({ text: typed });
      expect(c.stored().messages.filter((m) => m.from === 'user').at(-1)?.voice).toBeUndefined();
    }

    // The recommendation.
    await c.click('Ready to write');
    expect(c.stored().stage).toBe('recommend_write');
    await c.pressMic();
    act(() => c.speech.say('do not open yet'));
    await advance(1000);
    await c.refresh();
    expect(box('Your recommendation')).toHaveValue('do not open yet');
    fireEvent.change(box('Your recommendation'), { target: { value: 'do not open yet; test off-peak demand' } });
    await c.click('Hand in recommendation');
    expect(c.stored().submissions.find((s) => s.kind === 'recommendation')).toMatchObject({ text: 'do not open yet; test off-peak demand', voice: true });
  });

  it('restores the words that were still being heard at the last save as words in the box', async () => {
    const c = setUp();
    await c.start();
    await c.click('Ready for framework');
    await c.click('Ready to write');
    fireEvent.change(box('Your framework'), { target: { value: 'Profit:' } });
    await c.pressMic();
    act(() => c.speech.hear('revenue and'));
    await advance(WORKING_SAVE_MS);
    expect(box('Your framework')).toHaveValue('Profit:');
    await c.refresh();
    // the recogniser went with the page, so the last guess it had saved is what comes back, as text the member can edit
    expect(box('Your framework')).toHaveValue('Profit: revenue and');
    await c.click('Hand in framework');
    expect(c.stored().submissions.find((s) => s.kind === 'framework')).toMatchObject({ text: 'Profit: revenue and', voice: true });
  });
});

describe('Hand in pressed while speaking, through the engine', () => {
  it('hands in the whole sentence once, and nothing of it reaches the next box', async () => {
    const c = setUp();
    await c.start();
    await c.click('Ready for framework');
    await c.click('Ready to write');
    await c.pressMic();
    act(() => c.speech.say('revenue'));
    act(() => c.speech.hear('and cost'));
    fireEvent.click(screen.getByRole('button', { name: 'Hand in framework' }));
    await advance(0);
    expect(c.stored().submissions).toEqual([]); // waiting for the last words
    act(() => c.speech.say('and cost'));
    act(() => c.speech.end());
    await advance(0);
    expect(c.stored().submissions).toEqual([expect.objectContaining({ kind: 'framework', text: 'revenue and cost', voice: true, timedOut: false })]);
    expect(box('Where would you start?')).toHaveValue('');
    expect(c.stored().drafts.direction).toBeUndefined();
  });
});

describe('a learning case, which has no clock', () => {
  it('takes spoken words in every hand-in box and changes nothing about when anything ends', async () => {
    const c = setUp('learning');
    await c.start();
    await c.click('Ready for framework');
    await c.click('Ready to write');
    expect(c.stored().stage).toBe('framework_write');
    const before = c.stored();
    await c.pressMic();
    for (let i = 1; i <= 40; i++) {
      act(() => c.speech.hear(`point ${i}`));
      await advance(1000);
    }
    act(() => c.speech.say('revenue and cost'));
    await advance(10 * 60_000); // a long think: a learning case never runs out
    const after = c.stored();
    expect(after.stage).toBe('framework_write');
    expect(after.drafts.framework).toBe('revenue and cost');
    expect(after.draftVoice?.framework).toBe(true);
    // The spoken saves moved nothing but the draft: with the draft put back as it was, the clock reads exactly as before.
    const unspoken = { ...after, drafts: before.drafts, draftVoice: before.draftVoice, lastDraftAt: before.lastDraftAt };
    expect(stageEndsAt(after)).toBe(stageEndsAt(unspoken));
    expect(after.stageStartedAt).toBe(before.stageStartedAt);
    await c.handInListening('Hand in framework');
    expect(c.stored().submissions.find((s) => s.kind === 'framework')).toMatchObject({ text: 'revenue and cost', voice: true });
  });
});
