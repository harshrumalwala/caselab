import { useCallback, useEffect, useRef, useState } from 'react';
import type { SpeechApi, SpeechHandlers, SpeechRun } from '../../data/speech';

/** The language the live case is run in. */
export const DICTATION_LANG = 'en-US';
/** How long the last words have to arrive after the box has gone before the recogniser is cut off. */
export const TAIL_WAIT_MS = 1500;
/** Nothing heard for this long and the microphone turns itself off. Longer than a thinking pause in a case. */
export const SILENCE_MS = 60_000;

export const DICTATION_COPY = {
  blocked: "The microphone is blocked for this site. Your browser's address bar can let it through.",
  noMicrophone: 'No microphone found.',
  stopped: 'The microphone stopped.',
  pack: 'A one-time language pack keeps your voice on this device.',
  downloading: 'Downloading the one-time language pack.',
};

/** Off, listening, or waiting on the one-time language pack. */
export type DictationStatus = 'off' | 'listening' | 'needs-pack' | 'installing';

export interface Dictation {
  /** Whether a microphone button belongs on this box at all. */
  shown: boolean;
  status: DictationStatus;
  /** The one line to show, or null. */
  problem: string | null;
  /** What the recogniser thinks it is hearing right now. */
  interim: string;
  press(): void;
  clearProblem(): void;
}

/**
 * The microphone on one box: on-device recognition, started and stopped by the member, whose words are handed to the box as they are
 * committed. The browser decides nothing on its own here — the pack is fetched only from a press, and where recognition cannot be had
 * the button is not shown at all.
 *
 * `onText` takes the words while the box is on screen. `onTail` takes a last result that arrives in the moment after it has gone, so
 * the end of a sentence the member was still speaking when the stage changed reaches their draft.
 */
export function useDictation({ speech, onText, onTail }: { speech?: SpeechApi | null; onText: (spoken: string) => void; onTail: (spoken: string) => void }): Dictation {
  const [shown, setShown] = useState(false);
  const [status, setStatus] = useState<DictationStatus>('off');
  const [problem, setProblem] = useState<string | null>(null);
  const [interim, setInterim] = useState('');

  const run = useRef<SpeechRun | null>(null);
  const gone = useRef(false);
  const silenceTimer = useRef(0);
  const cutOffTimer = useRef(0);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;
  const onTailRef = useRef(onTail);
  onTailRef.current = onTail;
  const speechRef = useRef(speech);
  speechRef.current = speech;

  const clearTimers = useCallback(() => {
    window.clearTimeout(silenceTimer.current);
    window.clearTimeout(cutOffTimer.current);
    silenceTimer.current = 0;
    cutOffTimer.current = 0;
  }, []);

  const heard = useCallback(() => {
    window.clearTimeout(silenceTimer.current);
    silenceTimer.current = window.setTimeout(() => run.current?.stop(), SILENCE_MS);
  }, []);

  const begin = useCallback(() => {
    const api = speechRef.current;
    if (!api || run.current) return;
    const handlers: SpeechHandlers = {
      onFinal: (text) => {
        heard();
        if (gone.current) onTailRef.current(text);
        else onTextRef.current(text);
      },
      onInterim: (text) => {
        heard();
        if (!gone.current) setInterim(text);
      },
      onEnd: () => {
        clearTimers();
        run.current = null;
        if (gone.current) return;
        setInterim('');
        setStatus((s) => (s === 'listening' ? 'off' : s));
      },
      onProblem: (p) => {
        if (gone.current) return;
        setInterim('');
        if (p === 'no-pack') {
          // Never shown as an error: on-device recognition needs its language pack, which is the member's to fetch.
          setStatus('needs-pack');
          setProblem(null);
          return;
        }
        if (p === 'quiet') {
          setProblem(null);
          return;
        }
        setProblem(p === 'blocked' ? DICTATION_COPY.blocked : p === 'no-microphone' ? DICTATION_COPY.noMicrophone : DICTATION_COPY.stopped);
      },
    };
    setProblem(null);
    setStatus('listening');
    run.current = api.start(DICTATION_LANG, handlers);
    heard();
  }, [clearTimers, heard]);

  const press = useCallback(() => {
    const api = speechRef.current;
    if (!api || status === 'installing') return;
    if (status === 'listening') {
      run.current?.stop();
      return;
    }
    if (status === 'needs-pack') {
      // The download hangs off this press: `install()` rejects without transient activation.
      setStatus('installing');
      api
        .install(DICTATION_LANG)
        .then((ok) => {
          if (gone.current) return;
          if (ok) {
            begin();
            return;
          }
          // The pack will not install, so there is no microphone here and nothing to say about it.
          setStatus('off');
          setShown(false);
        })
        .catch(() => {
          if (gone.current) return;
          setStatus('off');
          setShown(false);
        });
      return;
    }
    begin();
  }, [status, begin]);

  // Whether this browser can recognise speech on the device at all. `available()` is not read as a report of whether the pack is
  // installed — it says `downloadable` for an installed pack too — only as whether the path exists here.
  useEffect(() => {
    if (!speech) {
      setShown(false);
      return;
    }
    let live = true;
    speech
      .available(DICTATION_LANG)
      .then((a) => {
        if (live) setShown(a !== 'unavailable');
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [speech]);

  // A tab nobody is looking at is not being spoken into.
  useEffect(() => {
    const check = () => {
      if (document.visibilityState === 'hidden') run.current?.stop();
    };
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, []);

  // The box is going (the stage changed, the case was paused or ended): stop, and give the last words a moment to arrive.
  useEffect(
    () => () => {
      gone.current = true;
      clearTimers();
      const current = run.current;
      if (!current) return;
      current.stop();
      cutOffTimer.current = window.setTimeout(() => {
        run.current?.abort();
        run.current = null;
      }, TAIL_WAIT_MS);
    },
    [clearTimers],
  );

  return { shown, status, problem, interim, press, clearProblem: () => setProblem(null) };
}
