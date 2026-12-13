// Speech to text, on the device and nowhere else (issue #272).
//
// The browser's recogniser is I/O, so it lives here behind a small interface with the rest of the app's I/O, and the screens take a
// fake. Every recogniser this file starts has `processLocally = true` set on it first, which the Web Speech API treats as a
// requirement rather than a preference: with no language pack installed the recogniser fails with `service-not-allowed` instead of
// sending the audio to a server. There is no other path in this file, and no fallback: no audio ever leaves the member's machine.
//
// `available()` and `install()` are static on the browser's constructor and are gated by the `on-device-speech-recognition`
// Permissions-Policy directive, whose default allowlist is `self` (CaseLab sends no policy of its own, so the page is allowed).

/** What the browser says about on-device recognition for a language. `downloadable` is also what an installed pack reports until this site has called `install()`, so it is never read as "the pack is missing". */
export type SpeechAvailability = 'available' | 'downloading' | 'downloadable' | 'unavailable';

/** Why the recogniser stopped, in the terms the screen cares about. */
export type SpeechProblem =
  /** The member refused or dismissed the microphone permission, or the site is blocked. */
  | 'blocked'
  /** There is no microphone to listen with. */
  | 'no-microphone'
  /** On-device recognition cannot run for this language yet: the pack has to be installed. */
  | 'no-pack'
  /** Nothing was heard, or the recogniser was stopped. Not worth saying anything about. */
  | 'quiet'
  /** Anything else. */
  | 'other';

export interface SpeechHandlers {
  /** Words the recogniser has committed to. They arrive in pieces, in order. */
  onFinal(text: string): void;
  /** What it thinks it is hearing right now. Each one replaces the last. */
  onInterim(text: string): void;
  /** It has stopped listening, for any reason. Always the last thing. */
  onEnd(): void;
  onProblem(problem: SpeechProblem): void;
}

export interface SpeechRun {
  /** Asks for the last words and stops. `onFinal` may still arrive once after this. */
  stop(): void;
  /** Stops now, with nothing more expected. */
  abort(): void;
}

/** On-device speech recognition, as the app uses it. */
export interface SpeechApi {
  available(lang: string): Promise<SpeechAvailability>;
  /** Fetches the language pack. Rejects without transient activation, so it is only ever called from the member's own press. */
  install(lang: string): Promise<boolean>;
  start(lang: string, handlers: SpeechHandlers): SpeechRun;
}

// ---------------------------------------------------------------------------------------------------------------------------
// The browser's own recogniser
// ---------------------------------------------------------------------------------------------------------------------------
// Declared here rather than globally: `processLocally`, `available()` and `install()` are newer than the TypeScript DOM library.

interface RecognitionAlternative {
  transcript: string;
}
interface RecognitionResult {
  isFinal: boolean;
  0: RecognitionAlternative;
}
interface RecognitionResultList {
  length: number;
  [index: number]: RecognitionResult;
}
interface RecognitionEvent {
  resultIndex: number;
  results: RecognitionResultList;
}
interface RecognitionErrorEvent {
  error: string;
}

interface BrowserRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: ((e: RecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
}

export interface BrowserRecognitionCtor {
  new (): BrowserRecognition;
  available(options: { langs: string[]; processLocally: boolean }): Promise<string>;
  install(options: { langs: string[]; processLocally: boolean }): Promise<boolean>;
}

const AVAILABILITY: SpeechAvailability[] = ['available', 'downloading', 'downloadable', 'unavailable'];

/** The browser's error names, in the terms the screen cares about. An unknown one is "other", which stops the microphone and says so. */
const PROBLEMS: Record<string, SpeechProblem> = {
  'not-allowed': 'blocked',
  'audio-capture': 'no-microphone',
  'service-not-allowed': 'no-pack',
  'language-not-supported': 'no-pack',
  'no-speech': 'quiet',
  aborted: 'quiet',
};

/** True when this object looks like a recogniser that can work on the device. */
function canRecogniseLocally(ctor: unknown): ctor is BrowserRecognitionCtor {
  if (typeof ctor !== 'function') return false;
  const c = ctor as unknown as Record<string, unknown>;
  return typeof c.available === 'function' && typeof c.install === 'function';
}

/** The given constructor as a `SpeechApi`, or null when it cannot recognise speech on the device. */
export function speechFrom(ctor: unknown): SpeechApi | null {
  if (!canRecogniseLocally(ctor)) return null;
  const Recognition = ctor;
  return {
    async available(lang) {
      try {
        const answer = await Recognition.available({ langs: [lang], processLocally: true });
        return AVAILABILITY.find((a) => a === answer) ?? 'unavailable';
      } catch {
        return 'unavailable';
      }
    },
    async install(lang) {
      try {
        return (await Recognition.install({ langs: [lang], processLocally: true })) === true;
      } catch {
        return false;
      }
    },
    start(lang, handlers) {
      const rec = new Recognition();
      rec.lang = lang;
      rec.continuous = true;
      rec.interimResults = true;
      // The requirement, set before every start: no server ever hears the member.
      rec.processLocally = true;
      rec.onresult = (e) => {
        let final = '';
        let interim = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const result = e.results[i];
          const text = result[0]?.transcript ?? '';
          if (result.isFinal) final += text;
          else interim += text;
        }
        if (final.trim()) handlers.onFinal(final);
        handlers.onInterim(interim.trim());
      };
      rec.onerror = (e) => handlers.onProblem(PROBLEMS[e.error] ?? 'other');
      rec.onend = () => handlers.onEnd();
      try {
        rec.start();
      } catch {
        // Starting twice throws; the handlers below say what happened and the run is already over.
        handlers.onProblem('other');
        handlers.onEnd();
      }
      return {
        stop: () => {
          try {
            rec.stop();
          } catch {
            handlers.onEnd();
          }
        },
        abort: () => {
          try {
            rec.abort();
          } catch {
            handlers.onEnd();
          }
        },
      };
    },
  };
}

/** On-device recognition in this browser, or null where there is none. */
export function browserSpeech(): SpeechApi | null {
  if (typeof globalThis === 'undefined') return null;
  const g = globalThis as Record<string, unknown>;
  return speechFrom(g.SpeechRecognition ?? g.webkitSpeechRecognition);
}
