// The live case's second strand of feedback: how the member said it, judged apart from whether they were right (issue #257).
//
// liveCase.ts decides when things happen; liveCaseCoach.ts decides what the model sees about the case and whether the answer was right.
// This file holds the one judgement that must not know the answer: what the member wrote is grouped into the five parts of a case they
// write in, measured in plain code, and sent to the model with the case prompt and nothing else. The model writes words and rates four
// dimensions against a quote; the rating itself is worked out here, from the quotes that are really in the member's writing.
//
// Nothing Deno-specific lives here, so the app, the Edge Function and the tests all run the same code.

import { isUntimed, norm, overallIsEarned, timeInStages, type SessionState } from './liveCase.ts';
import type { TurnRequest } from './liveCaseCoach.ts'; // a type only: this file never calls back into the coach

// ---------------------------------------------------------------------------------------------------------------------------
// What is judged, and on what
// ---------------------------------------------------------------------------------------------------------------------------

/** The five parts of a case the member writes in. The framework and the starting direction are one surface: one stage, one moment. */
export const DELIVERY_SURFACES = ['prompt', 'framework', 'discussion', 'brainstorm', 'recommendation'] as const;
export type DeliverySurface = (typeof DELIVERY_SURFACES)[number];

/** The four things a candidate earns or loses delivery marks on. */
export const DELIVERY_DIMENSIONS = ['answer_first', 'tight', 'signposted', 'so_what'] as const;
export type DeliveryDimension = (typeof DELIVERY_DIMENSIONS)[number];

/** What the member reads, one line each. The screen uses the label; the line is the model's brief and the card's subtitle. */
export const DIMENSION_LABEL: Record<DeliveryDimension, string> = {
  answer_first: 'Answer first',
  tight: 'Tight',
  signposted: 'Signposted',
  so_what: 'So what',
};

export const DIMENSION_LINE: Record<DeliveryDimension, string> = {
  answer_first: 'Your opening line gives the answer, not the run-up to it.',
  tight: 'As many words as it takes, and no more.',
  signposted: 'The listener can hear your structure: how many points, and which one you are on.',
  so_what: 'Each point lands on what it means for the client.',
};

const SURFACE_LABEL: Record<DeliverySurface, string> = {
  prompt: 'Prompt and clarifying questions',
  framework: 'Framework and starting direction',
  discussion: 'Exhibits and discussion',
  brainstorm: 'Brainstorm',
  recommendation: 'Recommendation',
};

/** What a case that hands over no exhibit calls its middle part (the strip's own word). */
const DISCUSSION = 'Discussion';

export const surfaceLabel = (state: SessionState, surface: DeliverySurface): string =>
  surface === 'discussion' && state.plan.beats.filter((b) => b.kind === 'exhibit').length === 0 ? DISCUSSION : SURFACE_LABEL[surface];

export interface DeliveryNote {
  surface: DeliverySurface;
  dimension: DeliveryDimension;
  note: string;
  evidence: string;
}

export interface Delivery {
  /** The mean of the dimension ratings that quote the member, rounded. Null in learning mode, and whenever the quotes do not carry it. */
  rating: number | null;
  summary: string;
  dimensions: Record<DeliveryDimension, { rating: number | null; evidence: string }>;
  notes: DeliveryNote[];
}

/** No delivery strand on this case: the debrief stands on its own, with no card and no error. */
export function emptyDelivery(): Delivery {
  return { rating: null, summary: '', dimensions: blankDimensions(), notes: [] };
}

const blankDimensions = (): Delivery['dimensions'] =>
  Object.fromEntries(DELIVERY_DIMENSIONS.map((d) => [d, { rating: null, evidence: '' }])) as Delivery['dimensions'];

/** Too little writing to say how it was said. A stage the case never reached is already reported under "unfinished". */
export const MIN_WORDS = 15;

/** At most four notes, and never two on one surface: four dimensions must not turn into an eight-axis rubric nobody reads. */
export const MAX_NOTES = 4;

// ---------------------------------------------------------------------------------------------------------------------------
// What the member wrote, by surface
// ---------------------------------------------------------------------------------------------------------------------------

/**
 * The member's own writing, grouped into the five surfaces, read off the session state rather than off `writtenRecord` (whose hand-ins
 * are labelled by submission kind while its messages are labelled by stage). The private scratchpad is not their writing for this
 * purpose and is not here, exactly as it is not in the written record.
 *
 * The starting direction is a message *and* a submission; it is taken from the submission, so it is counted once.
 */
export function writingBySurface(state: SessionState): Record<DeliverySurface, string[]> {
  const says = (stage: string) => state.messages.filter((m) => m.from === 'user' && m.stage === stage).map((m) => m.text);
  const handed = (kind: string) => state.submissions.filter((s) => s.kind === kind).map((s) => s.text);
  return {
    prompt: says('prompt'),
    framework: [...handed('framework'), ...handed('direction')],
    discussion: says('exhibits'),
    brainstorm: handed('brainstorm'),
    recommendation: handed('recommendation'),
  };
}

/** Everything the member wrote, piece by piece, in the order of the case: one piece is one thing they wrote at one moment. */
export const writingPieces = (state: SessionState): string[] => Object.values(writingBySurface(state)).flat();

/** Everything the member wrote, as one text. A quote the member reads is always a span of this, exactly as they typed it. */
export const memberWriting = (state: SessionState): string => writingPieces(state).join('\n');

// ---------------------------------------------------------------------------------------------------------------------------
// The measured facts (code, never the model)
// ---------------------------------------------------------------------------------------------------------------------------

/**
 * An opening that is a run-up rather than a claim. One-way on purpose, like `madeAStep` in liveCase.ts: it can say that a part opened
 * with a run-up, and it can never say that a part opened with the answer — that one needs to know what the answer was, so it is the
 * model's to judge.
 */
const RUN_UP_OPENERS: RegExp[] = [
  /^(?:ok(?:ay)?|so|well|um+|erm+|hmm+|right)\b/i,
  /^let(?:'|’)?s\b/i,
  /^let me\b/i,
  /^i(?:'|’)?(?:d|ll)? ?(?:would )?(?:like to )?(?:start|begin) (?:by|with|off)\b/i,
  /^i (?:think|guess|suppose) i(?:'|’)?(?:d|ll| would| will)\b/i,
  /^i (?:would|will|want to|need to|am going to)\b/i,
  /^i(?:'|’)?m (?:not sure|going to)\b/i,
  /^first,? i (?:want|would|need|am going|will)\b/i,
  /^it depends\b/i,
  /^to (?:start|begin)(?: with)?\b/i,
  /^my (?:approach|plan|structure) (?:is|would be)\b/i,
  /^before i\b/i,
];

/** Writing that says how many points there are, or which one it is on. */
const SIGNPOST =
  /\b(?:two|three|four|five|2|3|4|5) (?:reasons|things|buckets|areas|drivers|points|factors|options|ways|questions|steps|parts|ideas)\b|\b(?:first|firstly|second|secondly|third|thirdly|fourth|fourthly|finally|lastly)\b/i;
/** A list the member laid out as a list: a dash, a bullet or a number at the start of a line. */
const LIST_LINE = /^[ \t]*(?:[-*•]|\(?\d+[.)])\s+\S/m;

const WORDS = (text: string): number => text.trim().split(/\s+/).filter((w) => /[a-z0-9]/i.test(w)).length;

/** Sentences as a listener would hear them: a full stop, a question mark, an exclamation mark, or a new line. */
const sentencesOf = (text: string): string[] =>
  text
    .split(/[.!?\n]+/)
    .map((s) => s.trim())
    .filter((s) => WORDS(s) > 0);

const median = (ns: number[]): number => {
  if (ns.length === 0) return 0;
  const sorted = [...ns].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
};

export interface SurfaceFacts {
  surface: DeliverySurface;
  words: number;
  sentences: number;
  /** The longest sentence, in words. */
  longestSentence: number;
  /** One-way: true says the part opened with a run-up, false says nothing. */
  runUpOpener: boolean;
  signposted: boolean;
  /** The discussion only: how many messages the member sent, and the middle one's length in words. */
  messages?: number;
  medianMessageWords?: number;
  /** Whether a note may be written on this part at all. */
  longEnough: boolean;
}

export function measureSurface(surface: DeliverySurface, pieces: readonly string[]): SurfaceFacts {
  const text = pieces.join('\n').trim();
  const sentences = sentencesOf(text);
  const words = WORDS(text);
  const facts: SurfaceFacts = {
    surface,
    words,
    sentences: sentences.length,
    longestSentence: sentences.reduce((n, s) => Math.max(n, WORDS(s)), 0),
    runUpOpener: sentences.length > 0 && RUN_UP_OPENERS.some((re) => re.test(sentences[0].replace(/^\W+/, ''))),
    signposted: SIGNPOST.test(text) || LIST_LINE.test(text),
    longEnough: words >= MIN_WORDS,
  };
  if (surface === 'discussion') {
    const lengths = pieces.map(WORDS).filter((n) => n > 0);
    facts.messages = lengths.length;
    facts.medianMessageWords = median(lengths);
  }
  return facts;
}

/** The facts about every surface the member wrote anything in, in the order of the case. */
export function deliveryFacts(state: SessionState): SurfaceFacts[] {
  const writing = writingBySurface(state);
  return DELIVERY_SURFACES.map((s) => measureSurface(s, writing[s]));
}

// ---------------------------------------------------------------------------------------------------------------------------
// What the model is asked
// ---------------------------------------------------------------------------------------------------------------------------

const DIMENSION_BRIEF = DELIVERY_DIMENSIONS.map((d) => `- "${d}" (${DIMENSION_LABEL[d]}): ${DIMENSION_LINE[d]}`).join('\n');

const SHARED_RULES = `Judge only how it was said, never whether it was right. You are not given the case's answer and must not guess at one: a wrong answer said well earns its good note, a right answer said badly earns its criticism, and no note ever states what the right answer was.
The four things you judge:
${DIMENSION_BRIEF}

Rules:
- Use the measured facts given with each part. Writing that is right to be short is not told to be shorter, and nobody is ever told to write more for the sake of writing more. The only "too thin" claim you may make is that what they wrote leaves the answer out.
- Every rating and every note carries "evidence": a short exact quote (at most 140 characters) copied from the student's own writing. No quote means no rating and no note.
- Write at most four notes, each on a different part, and only on the parts marked as long enough to judge. Not every part needs one.
- Write in the second person, plainly, in short sentences. No markdown.`;

const DELIVERY_RULES = `You are an experienced consulting case interview coach marking the delivery of one practice case a student just did in writing: how they said it, which in a real interview is marked separately from whether they were right.

${SHARED_RULES}
- Rate each of the four only if there is enough writing to judge it: 3 is a solid, acceptable delivery, 4 is strong, 5 is rare. Use 0 where you cannot judge it.
- One short summary of how they came across over the whole case, in two sentences at most.`;

const LEARNING_DELIVERY_RULES = `You are a patient consulting case coach writing teaching notes on how a student said what they said in one untimed practice case. This is for learning, not for grading.

${SHARED_RULES}
- Do not rate anything. Use 0 for every rating.
- Teach: for each note, show in a few words what a tighter, clearer version of their own line would sound like.
- One short, warm summary of how they came across over the whole case, in two sentences at most.`;

const DIMENSION_ITEM = {
  type: 'object',
  properties: {
    key: { type: 'string', enum: [...DELIVERY_DIMENSIONS] },
    rating: { type: 'integer', description: '1 to 5, or 0 when it cannot be judged' },
    evidence: { type: 'string' },
  },
  required: ['key', 'rating', 'evidence'],
  additionalProperties: false,
};

const NOTE_ITEM = {
  type: 'object',
  properties: {
    surface: { type: 'string', enum: [...DELIVERY_SURFACES] },
    dimension: { type: 'string', enum: [...DELIVERY_DIMENSIONS] },
    note: { type: 'string' },
    evidence: { type: 'string' },
  },
  required: ['surface', 'dimension', 'note', 'evidence'],
  additionalProperties: false,
};

/** No overall rating is asked for: the one the member sees is worked out here, from the quotes that hold up (issue #257). */
export const DELIVERY_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    dimensions: { type: 'array', items: DIMENSION_ITEM },
    notes: { type: 'array', items: NOTE_ITEM },
  },
  required: ['summary', 'dimensions', 'notes'],
  additionalProperties: false,
};

const factsLine = (f: SurfaceFacts): string => {
  const bits = [
    `${f.words} words`,
    `${f.sentences} sentence${f.sentences === 1 ? '' : 's'}`,
    `longest sentence ${f.longestSentence} words`,
    f.messages === undefined ? '' : `${f.messages} message${f.messages === 1 ? '' : 's'}, median ${f.medianMessageWords} words`,
    f.runUpOpener ? 'opened with a run-up' : '',
    f.signposted ? 'says how many points or which one it is on' : 'no count or order words found',
    f.longEnough ? 'long enough to judge: a note may be written on this part' : `under ${MIN_WORDS} words: write no note on this part`,
  ].filter(Boolean);
  return bits.join('; ');
};

/**
 * The second request at the end of a case. It holds the case prompt, the member's own writing grouped by surface, and the measured
 * facts — and nothing else. It is never given the reference solution, so it cannot reward a right answer with a good delivery note
 * nor punish a wrong one, and the book's content has no route through it.
 */
export function deliveryRequest(sol: { prompt: string }, state: SessionState): TurnRequest {
  const writing = writingBySurface(state);
  const parts = deliveryFacts(state)
    .filter((f) => f.words > 0)
    .map((f) => `[${surfaceLabel(state, f.surface)}] (key "${f.surface}"; ${factsLine(f)})\n${writing[f.surface].join('\n')}`)
    .join('\n\n');
  const learning = isUntimed(state);
  // A learning case has no clock, so how long each part took says nothing about the student.
  const pace = learning ? '' : `\n\nHow long each part took: ${timeInStages(state).map((t) => `${t.stage}: ${t.seconds}s`).join('; ')}.`;
  const content = `The case prompt: ${sol.prompt}${pace}

WHAT THE STUDENT WROTE, PART BY PART (their words only, with the facts measured about each part):
${parts || '(nothing was written)'}`;
  return {
    model: 'feedback',
    system: learning ? LEARNING_DELIVERY_RULES : DELIVERY_RULES,
    messages: [{ role: 'user', content }],
    schema: DELIVERY_SCHEMA,
    maxTokens: 2000,
    effort: 'medium',
  };
}

// ---------------------------------------------------------------------------------------------------------------------------
// What comes back
// ---------------------------------------------------------------------------------------------------------------------------

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const rating = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 5 ? v : null);

/** A quote under this many characters is not evidence of anything, and one over the cap is cut. Both unchanged since issue #257. */
const MIN_EVIDENCE = 6;
const MAX_EVIDENCE = 160;

// ---------------------------------------------------------------------------------------------------------------------------
// The member's own words behind a quote
// ---------------------------------------------------------------------------------------------------------------------------
// The model is asked for an exact quote and mostly gives one, but it is its own copy of the member's words: the first real run came
// back with a `}` on the end of all four dimension quotes (issue #259). Rather than trim a brace, the quote the member reads is cut
// out of their own writing, so the model's punctuation, capitals and smart quotes cannot reach the screen at all.

/** The characters `norm` keeps. Everything else is a gap between them. */
const KEPT = /[a-z0-9%$.]/;

/**
 * One piece of the member's writing, normalised, with the raw span behind every character of it. `norm` collapses each run of
 * characters it does not keep into one space, so a position in the normalised text is not a position in the raw text and no
 * arithmetic recovers one: the map has to be built in the same pass that builds the text.
 */
export interface Indexed {
  raw: string;
  text: string;
  /** For each character of `text`, where in `raw` it started, and where it ended. */
  from: number[];
  to: number[];
}

export function indexWriting(raw: string): Indexed {
  const text: string[] = [];
  const from: number[] = [];
  const to: number[] = [];
  let gap = false;
  for (let i = 0; i < raw.length; i++) {
    // Character by character, so the map stays aligned even where lowercasing one character gives more than one back.
    for (const c of raw[i].toLowerCase()) {
      if (!KEPT.test(c)) {
        gap = true;
        continue;
      }
      if (gap && text.length > 0) {
        text.push(' ');
        from.push(i);
        to.push(i);
      }
      gap = false;
      text.push(c);
      from.push(i);
      to.push(i + 1);
    }
  }
  return { raw, text: text.join(''), from, to };
}

function spanIn(evidence: string, pieces: readonly Indexed[]): string | null {
  if (evidence.length < MIN_EVIDENCE) return null;
  const needle = norm(evidence);
  if (!needle) return null;
  for (const piece of pieces) {
    const at = piece.text.indexOf(needle);
    if (at < 0) continue;
    let end = piece.to[at + needle.length - 1];
    // `norm` keeps neither mark, and one of the five surfaces is the member's own clarifying questions: a quote from it handed back
    // without its question mark is not the thing they wrote. Two characters and no others, so nothing else can follow the span in.
    while (end < piece.raw.length && (piece.raw[end] === '?' || piece.raw[end] === '!')) end++;
    const span = piece.raw.slice(piece.from[at], end);
    // Checked back against the real `norm` rather than trusted: if the map ever disagreed with it, the quote is dropped, never shown
    // wrong. A trailing `?` or `!` normalises away, so the check reads the same either way.
    if (norm(span) !== needle) continue;
    // The span begins and ends on a character the member typed, never on whitespace, so only the cut can leave any dangling.
    const cut = span.slice(0, MAX_EVIDENCE).trim();
    if (cut) return cut;
  }
  return null;
}

/**
 * The span of the member's own writing a quote stands on, or null when the quote is not theirs. The test is `norm`'s, unchanged:
 * spacing, punctuation and capitals need not match. What comes back is the raw text, so what is stored is what they typed.
 *
 * The span runs from the first character `norm` keeps to the last, and then over any `?` or `!` the member wrote straight after it,
 * so a quoted question keeps its question mark. A full stop is `norm`'s own, so a quoted sentence keeps that. Any other mark the
 * model's quote ended on — a colon, a comma, a bracket — is not carried: the span ends on the last word of the quote.
 *
 * One piece at a time, never the pieces joined: a span running out of the end of one and into the start of the next would hand back
 * as one quote two things written at different moments.
 */
export const groundedSpan = (evidence: string, pieces: readonly string[]): string | null => spanIn(evidence, pieces.map(indexWriting));

/**
 * The delivery rating, worked out here and never asked of the model: the rounded mean of the dimension ratings whose quote is really
 * in the member's writing. It is kept only when those grounded ratings are more than half of the ratings the model claimed —
 * `overallIsEarned`, the one definition of that rule, which the correctness strand's overall rating passes too — so one lucky quote
 * cannot carry a mark for the whole case. A rating that is earned always has something kept under it, so the mean is never empty.
 */
export function deliveryRating(kept: number[], claimed: number): number | null {
  if (!overallIsEarned(kept.length, claimed)) return null;
  return Math.round(kept.reduce((a, b) => a + b, 0) / kept.length);
}

/**
 * Accepts the model's delivery strand only where it quotes the member. A rating or a note whose quote is not in their writing is
 * dropped; a note on a part they barely wrote in is dropped; at most four notes, at most one per part, in the order they came.
 */
export function parseDelivery(text: string, state: SessionState): Delivery | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const o = obj(raw);
  const theirs = writingPieces(state).map(indexWriting);
  /** The member's own words behind a quote, or null when it is not theirs. Nothing of the model's copy is kept. */
  const grounded = (evidence: string) => spanIn(evidence, theirs);
  const facts = new Map(deliveryFacts(state).map((f) => [f.surface, f]));

  const dimensions = blankDimensions();
  const kept: number[] = [];
  let claimed = 0;
  const seenDimension = new Set<DeliveryDimension>();
  for (const entry of Array.isArray(o.dimensions) ? o.dimensions : []) {
    const e = obj(entry);
    const key = DELIVERY_DIMENSIONS.find((d) => d === e.key);
    if (!key || seenDimension.has(key)) continue;
    seenDimension.add(key);
    const quoted = grounded(str(e.evidence, MAX_EVIDENCE));
    const r = rating(e.rating);
    if (r !== null) claimed++;
    if (quoted && r !== null) kept.push(r);
    dimensions[key] = { rating: quoted ? r : null, evidence: quoted ?? '' };
  }

  const notes: DeliveryNote[] = [];
  const seenSurface = new Set<DeliverySurface>();
  for (const entry of Array.isArray(o.notes) ? o.notes : []) {
    if (notes.length >= MAX_NOTES) break;
    const n = obj(entry);
    const surface = DELIVERY_SURFACES.find((s) => s === n.surface);
    const dimension = DELIVERY_DIMENSIONS.find((d) => d === n.dimension);
    if (!surface || !dimension || seenSurface.has(surface)) continue;
    if (!facts.get(surface)?.longEnough) continue;
    const evidence = grounded(str(n.evidence, MAX_EVIDENCE));
    const note = str(n.note, 400);
    if (!note || !evidence) continue;
    seenSurface.add(surface);
    notes.push({ surface, dimension, note, evidence });
  }

  const delivery: Delivery = { rating: deliveryRating(kept, claimed), summary: str(o.summary, 400), dimensions, notes };
  if (!delivery.summary && delivery.notes.length === 0) return null;
  // A learning case is never rated, whatever the model sent.
  if (isUntimed(state)) {
    delivery.rating = null;
    for (const d of DELIVERY_DIMENSIONS) dimensions[d].rating = null;
  }
  return delivery;
}
