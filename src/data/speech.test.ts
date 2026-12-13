import { describe, expect, it, vi } from 'vitest';
import { browserSpeech, speechFrom, type SpeechHandlers, type SpeechProblem } from './speech';

/** A stand-in for the browser's own recogniser, close enough to the API to catch how we drive it. */
class FakeRecognition {
  static answer: unknown = 'available';
  static installs: unknown = true;
  static asked: unknown[] = [];
  static made: FakeRecognition[] = [];

  lang = '';
  continuous = false;
  interimResults = false;
  processLocally = false;
  /** What was set on the recogniser at the moment `start()` was called. */
  at: { processLocally: boolean; lang: string; continuous: boolean; interimResults: boolean } | null = null;
  stopped = 0;
  aborted = 0;
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;

  constructor() {
    FakeRecognition.made.push(this);
  }

  static available(options: unknown): Promise<unknown> {
    FakeRecognition.asked.push(options);
    return FakeRecognition.answer instanceof Error ? Promise.reject(FakeRecognition.answer) : Promise.resolve(FakeRecognition.answer);
  }

  static install(options: unknown): Promise<unknown> {
    FakeRecognition.asked.push(options);
    return FakeRecognition.installs instanceof Error ? Promise.reject(FakeRecognition.installs) : Promise.resolve(FakeRecognition.installs);
  }

  start() {
    this.at = { processLocally: this.processLocally, lang: this.lang, continuous: this.continuous, interimResults: this.interimResults };
  }
  stop() {
    this.stopped += 1;
  }
  abort() {
    this.aborted += 1;
  }
}

const handlers = (): SpeechHandlers & { final: string[]; interim: string[]; problems: SpeechProblem[]; ends: number } => {
  const h = {
    final: [] as string[],
    interim: [] as string[],
    problems: [] as SpeechProblem[],
    ends: 0,
    onFinal: (t: string) => h.final.push(t),
    onInterim: (t: string) => h.interim.push(t),
    onProblem: (p: SpeechProblem) => h.problems.push(p),
    onEnd: () => (h.ends += 1),
  };
  return h;
};

const fresh = () => {
  FakeRecognition.answer = 'available';
  FakeRecognition.installs = true;
  FakeRecognition.asked = [];
  FakeRecognition.made = [];
  return speechFrom(FakeRecognition)!;
};

/** An event like the browser's: the whole list of results so far, with `resultIndex` pointing at the new ones. */
const result = (resultIndex: number, parts: { text: string; isFinal: boolean }[]) => {
  const earlier = Array.from({ length: resultIndex }, () => ({ isFinal: true, 0: { transcript: 'already handed over' } }));
  return {
    resultIndex,
    results: [...earlier, ...parts.map((p) => ({ isFinal: p.isFinal, 0: { transcript: p.text } }))],
  };
};

describe('recognising speech on the device', () => {
  it('is not offered at all where the browser has no recogniser that can work on the device', () => {
    expect(browserSpeech()).toBeNull(); // jsdom has none, which is why every other test here drives a stand-in
    expect(speechFrom(undefined)).toBeNull();
    expect(speechFrom({})).toBeNull();
    expect(speechFrom(class WithoutTheOnDeviceBits {})).toBeNull(); // a recogniser with no available()/install() is the cloud one
  });

  it('sets processLocally before every start, so no server ever hears the member', () => {
    const speech = fresh();
    speech.start('en-US', handlers());
    speech.start('en-US', handlers());
    expect(FakeRecognition.made).toHaveLength(2);
    for (const rec of FakeRecognition.made) {
      expect(rec.at).toEqual({ processLocally: true, lang: 'en-US', continuous: true, interimResults: true });
    }
  });

  it('asks about the language pack, and asks for it, on the device only', async () => {
    const speech = fresh();
    expect(await speech.available('en-US')).toBe('available');
    expect(await speech.install('en-US')).toBe(true);
    expect(FakeRecognition.asked).toEqual([
      { langs: ['en-US'], processLocally: true },
      { langs: ['en-US'], processLocally: true },
    ]);
  });

  it('treats an answer it does not know, and a refusal, as no recognition here', async () => {
    const speech = fresh();
    FakeRecognition.answer = 'something new';
    expect(await speech.available('en-US')).toBe('unavailable');
    FakeRecognition.answer = new Error('the policy blocks it');
    expect(await speech.available('en-US')).toBe('unavailable');
  });

  it('passes on every availability the browser reports', async () => {
    const speech = fresh();
    for (const answer of ['available', 'downloading', 'downloadable', 'unavailable']) {
      FakeRecognition.answer = answer;
      expect(await speech.available('en-US')).toBe(answer);
    }
  });

  it('says the pack did not install when the download fails or is refused', async () => {
    const speech = fresh();
    FakeRecognition.installs = false;
    expect(await speech.install('en-US')).toBe(false);
    FakeRecognition.installs = new Error('NotAllowedError');
    expect(await speech.install('en-US')).toBe(false);
    FakeRecognition.installs = 'yes please';
    expect(await speech.install('en-US')).toBe(false); // only a true means installed
  });

  it('hands over the words it has committed to, and separately what it is still hearing', () => {
    const speech = fresh();
    const h = handlers();
    speech.start('en-US', h);
    const rec = FakeRecognition.made[0];
    rec.onresult?.(result(0, [{ text: 'revenue is down ', isFinal: true }, { text: 'because of', isFinal: false }]));
    expect(h.final).toEqual(['revenue is down ']);
    expect(h.interim).toEqual(['because of']);
    // the next event carries on from resultIndex, and a final-only event leaves nothing hanging
    rec.onresult?.(result(1, [{ text: 'because of churn', isFinal: true }]));
    expect(h.final).toEqual(['revenue is down ', 'because of churn']);
    expect(h.interim).toEqual(['because of', '']);
  });

  it('says nothing final for a result that is only whitespace', () => {
    const speech = fresh();
    const h = handlers();
    speech.start('en-US', h);
    FakeRecognition.made[0].onresult?.(result(0, [{ text: '  ', isFinal: true }]));
    expect(h.final).toEqual([]);
  });

  it('tells the screen which kind of problem it was, in its own terms', () => {
    const cases: [string, SpeechProblem][] = [
      ['not-allowed', 'blocked'],
      ['audio-capture', 'no-microphone'],
      ['service-not-allowed', 'no-pack'],
      ['language-not-supported', 'no-pack'],
      ['no-speech', 'quiet'],
      ['aborted', 'quiet'],
      ['network', 'other'],
      ['something-new', 'other'],
    ];
    for (const [error, problem] of cases) {
      const speech = fresh();
      const h = handlers();
      speech.start('en-US', h);
      FakeRecognition.made[0].onerror?.({ error });
      expect(h.problems).toEqual([problem]);
    }
  });

  it('stops and cuts off the recogniser it started, and says when it has ended', () => {
    const speech = fresh();
    const h = handlers();
    const run = speech.start('en-US', h);
    run.stop();
    expect(FakeRecognition.made[0].stopped).toBe(1);
    run.abort();
    expect(FakeRecognition.made[0].aborted).toBe(1);
    FakeRecognition.made[0].onend?.();
    expect(h.ends).toBe(1);
  });

  it('ends quietly when the browser throws on start, rather than leaving the screen listening', () => {
    const speech = fresh();
    const h = handlers();
    vi.spyOn(FakeRecognition.prototype, 'start').mockImplementation(() => {
      throw new Error('already started');
    });
    speech.start('en-US', h);
    expect(h.problems).toEqual(['other']);
    expect(h.ends).toBe(1);
  });
});
