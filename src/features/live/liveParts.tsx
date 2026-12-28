import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Check, Download, Ellipsis, LoaderCircle, Mic, MicOff, Send } from 'lucide-react';
import type { DraftKey, LiveView, Message, PublicExhibit } from '../../data/liveCase';
import type { SpeechApi } from '../../data/speech';
import { LIVE_EXHIBIT_LIMITS, parseSolutionExhibit } from '../../domain/bookSolution';
import { appendSpoken, caseSteps, formatClock, MAX_BOX_CHARS, stageHeading, STEP_STATE_WORD, type CaseStep } from '../../domain/liveCase';
import { tableRepeatsChart } from '../../domain/liveExhibit';
import { Button } from '../../components/ui/Button';
import { ExhibitChart } from '../caselog/ExhibitChart';
import { ExhibitNotWhole } from '../caselog/ExhibitNotWhole';
import { BucketAvatar } from '../improvement/BucketAvatar';
import { DICTATION_COPY, useDictation, type Dictation, type DictationStatus } from './useDictation';

/**
 * Saves what is typed a moment after typing stops, and once more when the box goes away, so a refresh or a timeout never loses a draft.
 *
 * Given `maxWaitMs`, a value that never stops changing is still saved at least that often. The answer boxes pass it always: someone
 * typing flat out against the clock never stops for a second, and the words still being recognised change many times a second, so
 * waiting for either to stop would save nothing while the member is working.
 */
export function useAutosave(value: string, save: (text: string) => void, delayMs = 1000, maxWaitMs?: number): void {
  const latest = useRef(value);
  const saved = useRef(value);
  const saver = useRef(save);
  const maxTimer = useRef(0);
  saver.current = save;
  latest.current = value;
  const flush = useCallback(() => {
    window.clearTimeout(maxTimer.current);
    maxTimer.current = 0;
    if (latest.current === saved.current) return;
    saved.current = latest.current;
    saver.current(latest.current);
  }, []);
  useEffect(() => {
    if (value === saved.current) return;
    const timer = window.setTimeout(flush, delayMs);
    if (maxWaitMs !== undefined && !maxTimer.current) maxTimer.current = window.setTimeout(flush, maxWaitMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs, maxWaitMs, flush]);
  useEffect(() => {
    if (maxWaitMs !== undefined) return;
    window.clearTimeout(maxTimer.current);
    maxTimer.current = 0;
  }, [maxWaitMs]);
  useEffect(
    () => () => {
      window.clearTimeout(maxTimer.current);
      if (latest.current !== saved.current) saver.current(latest.current);
    },
    [],
  );
}

/**
 * While the member keeps working, what the box holds (plus, while the microphone listens, the words still being recognised) is saved at
 * least this often. The save moves the case's "last worked on" time, so someone typing or talking at the buzzer gets the 30 seconds of
 * grace, and the draft the clock takes holds all but the last few seconds of it. Speaking had this from issue #275; typing had only the
 * save a second after it stopped, so a member typing without a pause through the last minute reached the end with nothing saved since
 * they started that stretch, no grace, and a hand-in missing it (found in the owner's case of 2026-12-28).
 */
export const WORKING_SAVE_MS = 3000;

type DraftSaver = (key: DraftKey, text: string, voice?: boolean) => void | Promise<unknown>;

/**
 * A box the member types into and, given a `speech`, speaks into: the text, its saving, and whether any of it was spoken.
 *
 * - Spoken words are added to the end of what is there (`appendSpoken`); the textarea only ever shows what is committed, so typing wins.
 * - While listening, the draft saved is the box plus the words still being recognised, at least every `WORKING_SAVE_MS`, marked spoken.
 *   Typing is saved the same way, at least every `WORKING_SAVE_MS` while it keeps going; the microphone being on or off changes that not at all.
 * - Every save from a box with a spoken word in it says so, and so does the hand-in. The case remembers the mark across a refresh
 *   (issue #274), so a box opened again with a spoken draft in it is still handed in as spoken, even though this screen has forgotten.
 * - `takeAll()` is for Hand in and Send: it stops the microphone, waits for the last words, and gives back the whole text.
 */
function useSpokenBox({ draftKey, initial, onDraft, speech }: { draftKey: DraftKey; initial: string; onDraft: DraftSaver; speech?: SpeechApi | null }) {
  const [text, setText] = useState(initial);
  const latest = useRef(text);
  latest.current = text;
  /** Whether any of what is in the box (or in the draft saved from it) was spoken. */
  const spoken = useRef(false);
  const draft = useRef(onDraft);
  draft.current = onDraft;
  // Draft saves go out one after another, so a last spoken word saved as the box goes away cannot be overtaken by the save before it.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const save = useCallback(
    (t: string) => {
      // The case forgets the mark when the draft is saved empty, and so does the box.
      if (!t) spoken.current = false;
      const voice = spoken.current;
      queue.current = queue.current.then(() => draft.current(draftKey, t, voice || undefined)).catch(() => undefined);
    },
    [draftKey],
  );

  const dictation = useDictation({
    speech,
    onHeard: () => {
      spoken.current = true;
    },
    onText: (words) => {
      spoken.current = true;
      setText((prev) => appendSpoken(prev, words));
    },
    onTail: (words) => {
      spoken.current = true;
      save(appendSpoken(latest.current, words));
    },
  });
  const listening = dictation.status === 'listening';
  // The textarea never shows the words still being heard, but the draft holds them: that is what keeps a speaker "working".
  const draftValue = listening && dictation.interim ? appendSpoken(text, dictation.interim) : text;
  useAutosave(draftValue, save, 1000, WORKING_SAVE_MS);

  const type = (value: string) => {
    dictation.clearProblem();
    setText(value);
  };

  /** Everything the member has said and typed, once the microphone has let go of it; null if the box went away meanwhile. */
  const takeAll = async (): Promise<{ text: string; voice: boolean } | null> => {
    const rest = await dictation.finish();
    if (rest === null) return null;
    const whole = appendSpoken(latest.current, rest);
    if (rest) {
      spoken.current = true;
      latest.current = whole;
      setText(whole);
    }
    return { text: whole.trim(), voice: spoken.current };
  };

  /** The piece has gone in: what comes next in this box starts typed. */
  const handedIn = () => {
    spoken.current = false;
  };

  return { text, type, setText, dictation, takeAll, handedIn, spokenNow: () => spoken.current };
}

/** The lines under a box that has a microphone: what is being heard, the announcement, and the one line about the pack or a problem. */
function DictationLines({ dictation }: { dictation: Dictation }) {
  return (
    <>
      {dictation.interim && (
        <p className="text-xs italic text-muted" aria-hidden>
          {dictation.interim}
        </p>
      )}
      <p role="status" className="sr-only">
        {dictation.status === 'listening' ? 'Microphone on.' : ''}
      </p>
      {dictation.status === 'needs-pack' && <p className="text-xs text-muted">{DICTATION_COPY.pack}</p>}
      {dictation.status === 'installing' && <p className="text-xs text-muted">{DICTATION_COPY.downloading}</p>}
      {dictation.problem && <p className="text-xs font-medium text-bad-text">{dictation.problem}</p>}
    </>
  );
}

/**
 * An exhibit as the member sees it: the chart the book drew, and its table. When a chart is drawn and the table only repeats the figures the
 * chart already prints, the table is left out: it is our own transcription of the chart (the book prints the chart alone), and a real
 * candidate would not have it. A table with anything the chart does not print stays (see `tableRepeatsChart`).
 * The "values read off a chart, approximate" note describes that table's figures, so it is shown only while the table is.
 * If a cap did cut something out of this exhibit, the member is told: working an exhibit that is quietly missing a column or a panel is
 * worse than knowing it is (see `ExhibitNotWhole`).
 */
export function ExhibitView({ exhibit }: { exhibit: PublicExhibit }) {
  const normalised = useMemo(() => parseSolutionExhibit(exhibit, LIVE_EXHIBIT_LIMITS), [exhibit]);
  const showTable = exhibit.columns.length > 0 && !tableRepeatsChart(normalised);
  return (
    <figure className="space-y-2 rounded-xl border border-line bg-surface p-3.5">
      <figcaption className="text-sm font-semibold text-ink">
        {exhibit.title}
        {exhibit.approx && showTable && <span className="ml-2 text-xs font-normal text-muted">(values read off a chart, approximate)</span>}
      </figcaption>
      {exhibit.caption && <p className="text-xs text-muted">{exhibit.caption}</p>}
      <ExhibitNotWhole cut={normalised.cut} />
      {normalised.chart && <ExhibitChart exhibit={normalised} chart={normalised.chart} />}
      {showTable && (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full text-left text-xs">
            <thead className="bg-surface-2 text-muted">
              <tr>
                {exhibit.columns.map((c, i) => (
                  <th key={`${i}-${c}`} scope="col" className="px-3 py-2 font-semibold">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {exhibit.rows.map((r, ri) => (
                <tr key={ri}>
                  {exhibit.columns.map((_, ci) => (
                    <td key={ci} className="px-3 py-1.5 text-ink">
                      {r[ci] ?? ''}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </figure>
  );
}

/**
 * How each state of a pill is drawn. Fill is what the strip uses to say where a part stands, so the three states that are not still to
 * come each have one of their own: the part at hand is solid in the accent colour, a part that stands open is a tint of it, and a part
 * behind the member is a flat grey that reads against the page. Still to come is the only one with no fill, and it is dashed, so the two
 * states furthest apart in meaning - finished and still to come - are the furthest apart on screen.
 */
const PILL_LOOK: Record<CaseStep['state'], string> = {
  current: 'border-accent bg-accent text-accent-ink',
  open: 'border-accent-soft bg-accent-soft text-accent-text',
  done: 'border-line bg-line text-ink-2',
  ahead: 'border-dashed border-line-strong text-muted',
};

/** The mark each state carries, so the four are told apart by shape as well as by colour: a tick for a part that is finished, a continuation for one standing open. */
function PillMark({ state }: { state: CaseStep['state'] }) {
  if (state === 'current') return <BucketAvatar className="mr-1 inline size-4 -translate-y-px" />;
  if (state === 'done') return <Check data-mark="finished" className="mr-1 inline size-3.5 -translate-y-px" aria-hidden strokeWidth={3} />;
  if (state === 'open') return <Ellipsis data-mark="open" className="mr-1 inline size-3.5 -translate-y-px" aria-hidden strokeWidth={3} />;
  return null;
}

/** The two clocks, the stage, and the steps of the case (`caseSteps` decides which of them the member is in). */
export function ClockBar({ view, now }: { view: LiveView; now: number }) {
  const overall = view.endsAt - now;
  const stage = view.stageEndsAt - now;
  const untimed = view.mode === 'learning';
  const closing = !untimed && overall <= 120_000;
  const steps = caseSteps(view);
  return (
    <div className="sticky top-0 z-30 -mx-4 border-b border-line bg-bg/90 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <p className="eyebrow">{stageHeading(view)}</p>
          <ol className="mt-1.5 flex flex-wrap gap-1.5" aria-label="Steps of the case">
            {steps.map((s) => (
              <li
                key={s.id}
                data-state={s.state}
                aria-current={s.state === 'current' ? 'step' : undefined}
                aria-label={STEP_STATE_WORD[s.state] ? `${s.label}, ${STEP_STATE_WORD[s.state]}` : undefined}
                className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${PILL_LOOK[s.state]}`}
              >
                <PillMark state={s.state} />
                {s.label}
              </li>
            ))}
          </ol>
        </div>
        {untimed ? (
          <p className="text-right text-xs font-semibold text-muted">Learning mode: no clock, take your time.</p>
        ) : (
          <div className="flex items-end gap-5 text-right">
            <div>
              <p className="eyebrow">This part</p>
              <p className={`num text-xl font-extrabold tabular-nums ${stage <= 30_000 ? 'text-bad-text' : 'text-ink'}`} role="timer" aria-label="Time left in this part">
                {formatClock(stage)}
              </p>
            </div>
            <div>
              <p className="eyebrow">Time left</p>
              <p className={`num text-3xl font-extrabold tabular-nums ${closing ? 'text-bad-text' : 'text-ink'}`} role="timer" aria-label="Time left in the case">
                {formatClock(overall)}
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** What was said, in order. The case prompt, exhibits and notices stand apart from the conversation. */
export function Thread({ messages, pending, typing }: { messages: Message[]; pending: string | null; typing: boolean }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'nearest' });
  }, [messages.length, pending, typing]);
  return (
    <div className="space-y-3" aria-live="polite" aria-label="Conversation">
      <ThreadLines messages={messages} />
      {pending && <Bubble mine>{pending}</Bubble>}
      {typing && (
        <p className="flex items-center gap-2 text-xs font-medium text-muted" role="status">
          <BucketAvatar mood="thinking" className="size-9 animate-bob" />
          <span>Bucket is replying</span>
          <span className="flex gap-1" aria-hidden>
            {[0, 1, 2].map((i) => (
              <span key={i} className="size-1.5 animate-bump rounded-full bg-muted" style={{ animationDelay: `${i * 0.15}s` }} />
            ))}
          </span>
        </p>
      )}
      <div ref={end} />
    </div>
  );
}

/** The messages themselves, each drawn as the conversation draws it: the case prompt (the first message) in its own style. */
export function ThreadLines({ messages }: { messages: Message[] }) {
  return messages.map((m) =>
    m.kind === 'notice' || m.kind === 'exhibit' ? (
      <p key={m.id} className={`whitespace-pre-line rounded-xl px-4 py-3 text-sm leading-relaxed ${m.id === 1 ? 'border-2 border-ink/80 bg-sun-soft font-medium text-ink' : 'bg-surface-2 text-ink-2'}`}>
        {m.text}
      </p>
    ) : (
      <Bubble key={m.id} mine={m.from === 'user'} hint={m.kind === 'hint'}>
        {m.text}
      </Bubble>
    ),
  );
}

function Bubble({ mine, hint = false, children }: { mine: boolean; hint?: boolean; children: string }) {
  return (
    <div className={`flex items-end gap-2 ${mine ? 'justify-end' : 'justify-start'}`}>
      {!mine && <BucketAvatar mood={hint ? 'hint' : 'happy'} className="size-9 shrink-0" />}
      <p
        className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
          mine ? 'rounded-br-md bg-accent text-accent-ink' : 'rounded-bl-md border-2 border-ink/80 bg-surface text-ink'
        }`}
      >
        {!mine && <span className="mb-0.5 block text-xs font-bold text-accent-text">{hint ? 'Bucket (a hint)' : 'Bucket'}</span>}
        {children}
      </p>
    </div>
  );
}

/**
 * One line to say something to Bucket. Enter sends; Shift+Enter starts a new line.
 *
 * Given a `speech` of its own, the box also takes spoken words: they are added to the end of whatever is in it, and the member sends
 * them exactly as they send what they type. A message with any spoken words in it is sent as one, which is what keeps the delivery
 * strand on typed writing only (issues #272, #275). Sending while the microphone is on sends the whole sentence (see `useSpokenBox`).
 */
export function ChatInput({
  draftKey,
  initial,
  label,
  placeholder,
  busy,
  onSend,
  onDraft,
  extra,
  speech,
}: {
  draftKey: DraftKey;
  initial: string;
  label: string;
  placeholder: string;
  busy: boolean;
  onSend: (text: string, voice?: boolean) => void;
  onDraft: DraftSaver;
  extra?: React.ReactNode;
  /** On-device speech recognition for this box. Without it the box is a typing box and says nothing about speech. */
  speech?: SpeechApi | null;
}) {
  const box = useSpokenBox({ draftKey, initial, onDraft, speech });
  const { text, dictation } = box;
  const waiting = dictation.finishing;

  const send = async () => {
    if (busy || waiting) return;
    if (dictation.status !== 'listening') {
      const t = text.trim();
      if (!t) return;
      const voice = box.spokenNow();
      box.handedIn();
      box.setText('');
      onSend(t, voice);
      return;
    }
    const all = await box.takeAll();
    if (!all || !all.text) return;
    box.handedIn();
    box.setText('');
    onSend(all.text, all.voice);
  };
  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void send();
      }}
      className="space-y-2"
    >
      <label htmlFor={`live-${draftKey}`} className="label">
        {label}
      </label>
      <textarea
        id={`live-${draftKey}`}
        className="field min-h-24 resize-y"
        value={text}
        placeholder={placeholder}
        maxLength={MAX_BOX_CHARS}
        onChange={(e) => box.type(e.target.value)}
        onKeyDown={(e: KeyboardEvent<HTMLTextAreaElement>) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            void send();
          }
        }}
      />
      <DictationLines dictation={dictation} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">{extra}</div>
        <div className="flex flex-wrap items-center gap-2">
          {dictation.shown && <MicButton dictation={dictation} />}
          <Button type="submit" variant="primary" disabled={busy || waiting || !hasWords(box)} aria-busy={waiting || undefined}>
            {waiting ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" />} Send
          </Button>
        </div>
      </div>
    </form>
  );
}

/** Whether there is anything to hand in: words in the box, or words the microphone is hearing right now. */
const hasWords = (box: { text: string; dictation: Dictation }) => Boolean(box.text.trim() || (box.dictation.status === 'listening' && box.dictation.interim.trim()));

/** The microphone beside Send: what pressing it does now, said in the button and in its accessible name. */
function MicButton({ dictation }: { dictation: Dictation }) {
  const look: Record<DictationStatus, { label: string; name: string; icon: typeof Mic; disabled?: boolean }> = {
    off: { label: 'Speak', name: 'Speak: turn the microphone on', icon: Mic },
    listening: { label: 'Stop', name: 'Stop: the microphone is on', icon: MicOff },
    'needs-pack': { label: 'Download it', name: 'Download it: the one-time language pack', icon: Download },
    installing: { label: 'Downloading', name: 'Downloading the language pack', icon: Download, disabled: true },
  };
  const { label, name, icon: Icon, disabled } = look[dictation.status];
  return (
    <Button variant={dictation.status === 'listening' ? 'primary' : 'secondary'} aria-label={name} disabled={disabled || dictation.finishing} onClick={dictation.press}>
      <Icon className="size-4" aria-hidden /> {label}
    </Button>
  );
}

/**
 * A box for a written response of its own (framework, brainstorm, recommendation), handed in with a button. Given a `speech`, it takes
 * spoken words as `ChatInput` does, and Hand in pressed while the microphone is on hands in the whole sentence (see `useSpokenBox`).
 */
export function WriteBox({
  draftKey,
  initial,
  label,
  placeholder,
  submitLabel,
  busy,
  onSubmit,
  onDraft,
  speech,
}: {
  draftKey: DraftKey;
  initial: string;
  label: string;
  placeholder: string;
  submitLabel: string;
  busy: boolean;
  onSubmit: (text: string, voice?: boolean) => void;
  onDraft: DraftSaver;
  /** On-device speech recognition for this box. Without it the box is a typing box and says nothing about speech. */
  speech?: SpeechApi | null;
}) {
  const box = useSpokenBox({ draftKey, initial, onDraft, speech });
  const { text, dictation } = box;
  const waiting = dictation.finishing;

  const handIn = async () => {
    if (busy || waiting) return;
    if (dictation.status !== 'listening') {
      const t = text.trim();
      // The box goes when the hand-in is taken, and stays with its mark if it is not.
      if (t) onSubmit(t, box.spokenNow());
      return;
    }
    const all = await box.takeAll();
    if (all?.text) onSubmit(all.text, all.voice);
  };
  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void handIn();
      }}
      className="space-y-2"
    >
      <label htmlFor={`live-${draftKey}`} className="label">
        {label}
      </label>
      <textarea id={`live-${draftKey}`} className="field min-h-48 resize-y" value={text} placeholder={placeholder} maxLength={MAX_BOX_CHARS} onChange={(e) => box.type(e.target.value)} />
      <DictationLines dictation={dictation} />
      {/* With the microphone there are two buttons, so on a narrow screen the line goes above them; without it the row is as it always was. */}
      <div className={dictation.shown ? 'flex flex-wrap items-center justify-between gap-x-3 gap-y-2' : 'flex items-center justify-between gap-3'}>
        <p className={dictation.shown ? 'min-w-0 flex-1 basis-60 text-xs text-muted' : 'text-xs text-muted'}>
          Saved as you type. If time runs out, what is here is kept as an unfinished draft.
        </p>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {dictation.shown && <MicButton dictation={dictation} />}
          <Button type="submit" variant="primary" disabled={busy || waiting || !hasWords(box)} aria-busy={waiting || undefined}>
            {waiting && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
            {submitLabel}
          </Button>
        </div>
      </div>
    </form>
  );
}

/** A private place to jot things down while thinking. It is kept apart from the framework you hand in. */
export function Scratchpad({ initial, onSave }: { initial: string; onSave: (text: string) => void }) {
  const [text, setText] = useState(initial);
  useAutosave(text, onSave);
  return (
    <div className="space-y-2">
      <label htmlFor="live-scratchpad" className="label">
        Scratchpad <span className="font-normal text-muted">(private notes, not handed in)</span>
      </label>
      <textarea id="live-scratchpad" className="field min-h-40 resize-y" value={text} maxLength={4000} onChange={(e) => setText(e.target.value)} placeholder="Jot down anything that helps you think." />
    </div>
  );
}
