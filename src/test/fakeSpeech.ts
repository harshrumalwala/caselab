// For tests: on-device speech recognition the test drives by hand. jsdom has no `SpeechRecognition` at all, so every test of the
// microphone runs against this (issue #272) — which is why the feature is also used in a real browser before it ships.
import type { SpeechApi, SpeechAvailability, SpeechHandlers, SpeechProblem } from '../data/speech';

export interface FakeSpeech extends SpeechApi {
  /** What `available()` answers. */
  availability: SpeechAvailability;
  /** What `install()` does: resolves true, resolves false, rejects, or waits for `finishInstall`. */
  installs: true | false | 'rejects' | 'waits';
  readonly started: number;
  readonly stopped: number;
  readonly aborted: number;
  readonly installed: number;
  /** Whether a recogniser is running right now. */
  readonly running: boolean;
  /** Words the recogniser commits to. */
  say(text: string): void;
  /** What it thinks it is hearing right now. */
  hear(text: string): void;
  /** Something went wrong (the browser follows an error with an end, and so does this). */
  fail(problem: SpeechProblem): void;
  /** It stopped on its own. */
  end(): void;
  /** Settles a download that was left waiting. */
  finishInstall(ok: boolean): void;
}

export function fakeSpeech(over: Partial<Pick<FakeSpeech, 'availability' | 'installs'>> = {}): FakeSpeech {
  let handlers: SpeechHandlers | null = null;
  let waiting: ((ok: boolean) => void) | null = null;
  const counts = { started: 0, stopped: 0, aborted: 0, installed: 0 };
  return {
    availability: over.availability ?? 'downloadable',
    installs: over.installs ?? true,
    get started() {
      return counts.started;
    },
    get stopped() {
      return counts.stopped;
    },
    get aborted() {
      return counts.aborted;
    },
    get installed() {
      return counts.installed;
    },
    get running() {
      return handlers !== null;
    },
    available() {
      return Promise.resolve(this.availability);
    },
    install() {
      counts.installed += 1;
      if (this.installs === 'rejects') return Promise.reject(new Error('no'));
      if (this.installs === 'waits') return new Promise<boolean>((resolve) => (waiting = resolve));
      return Promise.resolve(this.installs);
    },
    start(_lang, h) {
      counts.started += 1;
      handlers = h;
      return {
        stop: () => {
          counts.stopped += 1;
        },
        abort: () => {
          counts.aborted += 1;
        },
      };
    },
    say(text) {
      handlers?.onFinal(text);
    },
    hear(text) {
      handlers?.onInterim(text);
    },
    fail(problem) {
      handlers?.onProblem(problem);
      this.end();
    },
    end() {
      const h = handlers;
      handlers = null;
      h?.onEnd();
    },
    finishInstall(ok) {
      const settle = waiting;
      waiting = null;
      settle?.(ok);
    },
  };
}
