import { useCallback, useEffect, useRef, useState } from 'react';
import type { SpeechApi, SpeechHandlers, SpeechRun } from '../../data/speech';
import { appendSpoken } from '../../domain/liveCase';

/** The language the live case is run in. */
export const DICTATION_LANG = 'en-US';
/**
 * How long the last words have to arrive once the recogniser has been asked to stop, before it is cut off: after the box has gone, and
 * after Hand in or Send was pressed while it was listening.
 */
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
  /** Hand in or Send was pressed while it was listening, and the last words are on their way. */
  finishing: boolean;
  press(): void;
  clearProblem(): void;
  /**
   * Stops listening and waits (at most `TAIL_WAIT_MS`) for the last words, so a hand-in pressed mid-sentence holds the whole sentence.
   * Resolves with the words not yet in the box (empty when nothing was listening), or null when the box went away meanwhile, in which
   * case those words have gone to `onTail` like any other last words.
   */
  finish(): Promise<string | null>;
}

interface Finishing {
  words: string;
  done: (words: string | null) => void;
}

/**
 * The microphone on one box: on-device recognition, started and stopped by the member, whose words are handed to the box as they are
 * committed. The browser decides nothing on its own here — the pack is fetched only from a press, and where recognition cannot be had
 * the button is not shown at all.
 *
 * `onText` takes the words while the box is on screen. `onTail` takes a last result that arrives in the moment after it has gone, so
 * the end of a sentence the member was still speaking when the stage changed reaches their draft. `onHeard` is told each time the
 * recogniser hears something, committed or not.
 */
export function useDictation({
  speech,
  onText,
  onTail,
  onHeard,
}: {
  speech?: SpeechApi | null;
  onText: (spoken: string) => void;
  onTail: (spoken: string) => void;
  onHeard?: () => void;
}): Dictation {
  const [shown, setShown] = useState(false);
  const [status, setStatus] = useState<DictationStatus>('off');
  const [problem, setProblem] = useState<string | null>(null);
  const [interim, setInterim] = useState('');
  const [finishingNow, setFinishingNow] = useState(false);

  const run = useRef<SpeechRun | null>(null);
  const gone = useRef(false);
  const silenceTimer = useRef(0);
  const cutOffTimer = useRef(0);
  /** The words still being recognised, as last heard: what a hand-in pressed now would lose if the recogniser never committed them. */
  const pending = useRef('');
  const finishing = useRef<Finishing | null>(null);
  const finishTimer = useRef(0);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;
  const onTailRef = useRef(onTail);
  onTailRef.current = onTail;
  const onHeardRef = useRef(onHeard);
  onHeardRef.current = onHeard;
  const speechRef = useRef(speech);
  speechRef.current = speech;

  /** The wait after Hand in is over: the words committed since the press, and any still being heard that never were. */
  const settleFinish = useCallback(() => {
    const f = finishing.current;
    if (!f) return;
    finishing.current = null;
    window.clearTimeout(finishTimer.current);
    finishTimer.current = 0;
    const words = appendSpoken(f.words, pending.current);
    pending.current = '';
    setFinishingNow(false);
    setInterim('');
    f.done(words);
  }, []);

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
        onHeardRef.current?.();
        // Committed words replace the guess that came before them.
        pending.current = '';
        if (finishing.current) {
          finishing.current.words = appendSpoken(finishing.current.words, text);
          return;
        }
        if (gone.current) {
          onTailRef.current(text);
          return;
        }
        setInterim('');
        onTextRef.current(text);
      },
      onInterim: (text) => {
        heard();
        if (text) onHeardRef.current?.();
        pending.current = text;
        if (!gone.current) setInterim(text);
      },
      onEnd: () => {
        clearTimers();
        run.current = null;
        settleFinish();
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
    pending.current = '';
    run.current = api.start(DICTATION_LANG, handlers);
    heard();
  }, [clearTimers, heard, settleFinish]);

  const finish = useCallback((): Promise<string | null> => {
    const current = run.current;
    if (!current) return Promise.resolve('');
    if (finishing.current) return Promise.resolve(null); // a second press while the first is still waiting does nothing
    return new Promise<string | null>((done) => {
      finishing.current = { words: '', done };
      setFinishingNow(true);
      current.stop();
      finishTimer.current = window.setTimeout(() => {
        // No end in time: cut it off, and hand in what arrived.
        run.current?.abort();
        run.current = null;
        clearTimers();
        setStatus((s) => (s === 'listening' ? 'off' : s));
        settleFinish();
      }, TAIL_WAIT_MS);
    });
  }, [clearTimers, settleFinish]);

  const press = useCallback(() => {
    const api = speechRef.current;
    if (!api || status === 'installing' || finishing.current) return;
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
      // A hand-in still waiting on its last words will not happen now: those words go where any last words go.
      const f = finishing.current;
      if (f) {
        finishing.current = null;
        window.clearTimeout(finishTimer.current);
        // After the box's own last save, which runs as it goes too, so these words are saved last.
        const words = f.words;
        if (words) void Promise.resolve().then(() => onTailRef.current(words));
        f.done(null);
      }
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

  return { shown, status, problem, interim, finishing: finishingNow, press, clearProblem: () => setProblem(null), finish };
}
