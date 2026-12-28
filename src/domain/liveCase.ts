import type { BucketMood } from '../features/improvement/BucketAvatar';
import type { CaseInfo, DeliveryDimension, Feedback, LiveCatalogCase, LiveView, Stage } from '../data/liveCase';
import { CASE_TYPES, SKILLS, type CaseType, type Rating } from './constants';
import { emptySkills } from './factory';
import { todayISO } from './dates';
import { DELIVERY_SKILL_KEY, type CaseInput } from './types';

/** What each of the four parts of delivery is called on screen. The same four the second feedback call judges. */
export const DELIVERY_LABEL: Record<DeliveryDimension, string> = {
  answer_first: 'Answer first',
  tight: 'Tight',
  signposted: 'Signposted',
  so_what: 'So what',
};

/** The interviewer's name in the case log's "Interviewer / partner" column. */
export const COACH_PARTNER = 'Bucket (AI coach)';

/** "m:ss" for a countdown; never negative. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export const STAGE_LABEL: Record<Stage, string> = {
  prompt: 'Prompt and clarifying questions',
  framework_think: 'Framework: think',
  framework_write: 'Framework: write',
  exhibits: 'Exhibits and discussion',
  brainstorm_think: 'Brainstorm: think',
  brainstorm_write: 'Brainstorm: write',
  recommend_think: 'Recommendation: think',
  recommend_write: 'Recommendation: write',
  done: 'Finished',
};

/** The big steps, for the progress strip (thinking and writing are shown as one). */
export const STEPS: { id: string; label: string; stages: Stage[] }[] = [
  { id: 'prompt', label: 'Prompt', stages: ['prompt'] },
  { id: 'framework', label: 'Framework', stages: ['framework_think', 'framework_write'] },
  { id: 'exhibits', label: 'Exhibits', stages: ['exhibits'] },
  { id: 'brainstorm', label: 'Brainstorm', stages: ['brainstorm_think', 'brainstorm_write'] },
  { id: 'recommend', label: 'Recommendation', stages: ['recommend_think', 'recommend_write'] },
];

/** What the parts of a case that hands over no exhibit are called: the book's steps, put to the member in conversation. */
const DISCUSSION = 'Discussion';

/**
 * A step of the case as the strip draws it: the one the member is in (`current`), the ones they have finished (`done`), a part that
 * stands open while another part is at hand and the case will come back to it (`open`), and the ones still to come (`ahead`).
 */
export type CaseStep = { id: string; label: string; state: 'done' | 'current' | 'open' | 'ahead' };

/**
 * The word each state is read out as, so the strip says the same thing to someone who is not reading its fills and shapes: the pill
 * at hand is marked `aria-current="step"` and needs no word of its own, and the other three carry theirs. The words are the ones the
 * strip has always meant - a part is still to come, it stands open, or it is finished - so nothing new is asked of the member.
 */
export const STEP_STATE_WORD: Record<CaseStep['state'], string | undefined> = {
  done: 'finished',
  current: undefined,
  open: 'still open',
  ahead: 'still to come',
};

/** The stages a brainstorm is answered in. The discussion stands still while they run. */
const BRAINSTORM_STAGES: readonly Stage[] = ['brainstorm_think', 'brainstorm_write'];

/**
 * The steps of this case, in order, with the one the member is in marked.
 *
 * The list that is drawn and the list that is read are this one list, so the shape of a case cannot move the marker off the step it
 * belongs to: a case whose book asks for no brainstorm has four steps, and its recommendation is the fourth of the four.
 *
 * A case works through its parts in the order the book puts them, and a brainstorm in the middle is followed by more of the discussion.
 * A part is filled in once the member has finished it and not before: while a brainstorm runs with parts of the case still to work, the
 * discussion stands **open**, and is drawn as the part it is rather than as a part behind the member. A step the member has
 * handed in keeps its finished look while they are away from it, because handing it in is what finishes it. So a part only ever goes
 * from still to come, to underway, to finished, and the mini Bucket says which of the underway parts is at hand.
 *
 * The strip counts nothing and scores nothing: it says where the member is.
 *
 * `beatsShown` and `beatsTotal` are how it knows whether the case has parts left to work. A caller that cannot say takes the careful
 * reading, where a part is not finished unless the strip can see that it is.
 *
 * `open` says that a part is not closed, and not that the member has worked some of it: those two are the same here, because the view
 * says how many parts the case has reached and not which ones. Telling them apart needs a field the Edge Function does not send.
 */
export function caseSteps(
  view: Pick<LiveView, 'stage' | 'hasBrainstorm' | 'exhibitsTotal' | 'submissions'> & Partial<Pick<LiveView, 'beatsShown' | 'beatsTotal'>>,
): CaseStep[] {
  // The brainstorm is drawn for a case whose book asks for one, and for a case standing in one whatever its plan says.
  const steps = STEPS.filter((s) => s.id !== 'brainstorm' || view.hasBrainstorm || s.stages.includes(view.stage));
  const at = steps.findIndex((s) => s.stages.includes(view.stage));
  const brainstormed = view.submissions.some((s) => s.kind === 'brainstorm');
  // Parts of the plan the case has not reached yet: the discussion is picked up again for them when the brainstorm is handed in.
  const partsLeft = view.beatsShown === undefined || view.beatsTotal === undefined || view.beatsShown < view.beatsTotal;
  const standingInBrainstorm = BRAINSTORM_STAGES.includes(view.stage);
  return steps.map((s, i) => ({
    id: s.id,
    label: s.id === 'exhibits' && view.exhibitsTotal === 0 ? DISCUSSION : s.label,
    // Nothing is at hand once the case is over, and all of it is behind the member.
    state:
      at < 0
        ? 'done'
        : i === at
          ? 'current'
          : s.id === 'exhibits' && standingInBrainstorm && partsLeft
            ? 'open'
            : i < at || (s.id === 'brainstorm' && brainstormed)
              ? 'done'
              : 'ahead',
  }));
}

/** The stage above the strip, in the words this case's parts are in: a case that hands over no exhibit is talked through. */
export function stageHeading(view: Pick<LiveView, 'stage' | 'exhibitsTotal'>): string {
  return view.stage === 'exhibits' && view.exhibitsTotal === 0 ? DISCUSSION : STAGE_LABEL[view.stage];
}

export const isThinking = (stage: Stage): boolean => stage === 'framework_think' || stage === 'brainstorm_think' || stage === 'recommend_think';
export const isWriting = (stage: Stage): boolean => stage === 'brainstorm_write' || stage === 'recommend_write' || stage === 'framework_write';

const asRating = (n: number | null): Rating | null => (n !== null && Number.isInteger(n) && n >= 1 && n <= 5 ? (n as Rating) : null);

const SUBMISSION_LABEL: Record<string, string> = { framework: 'framework', direction: 'starting direction', brainstorm: 'brainstorm', recommendation: 'recommendation' };

/**
 * The case-log entry for a finished live case, filled in from the feedback. The ratings and the words are Bucket's draft from what the member
 * wrote: the notes say so, and the case opens in the usual editor for them to review.
 */
export function liveCaseToInput(view: Pick<LiveView, 'submissions' | 'endReason' | 'beatsShown' | 'beatsTotal'> & { mode?: LiveView['mode'] }, info: CaseInfo, feedback: Feedback, now: Date = new Date()): CaseInput {
  const skills = emptySkills();
  for (const { key } of SKILLS) {
    const f = feedback.skills[key];
    skills[key] = { rating: asRating(f.rating), feedback: f.feedback };
  }
  // How it was said, kept beside the eight rather than folded into them: not a skill of the log, so it bends none of its fields, and
  // the database publishes the eight by name, so it stays between the member and their own log (issue #257).
  const delivery = feedback.delivery;
  if (delivery && (delivery.summary || delivery.rating !== null)) {
    skills[DELIVERY_SKILL_KEY] = { rating: asRating(delivery.rating), feedback: delivery.summary };
  }
  const timedOut = view.submissions.filter((s) => s.timedOut).map((s) => SUBMISSION_LABEL[s.kind] ?? s.kind);
  const learning = view.mode === 'learning';
  const notes = [
    learning
      ? 'Practised live with Bucket in learning mode: typed, with no clock, and Bucket coaching along the way. Nothing was scored, so the ratings are blank. The notes were drafted by the AI from what you wrote, so change anything that does not match how it went.'
      : 'Practised live with Bucket: a typed, timed case. The ratings and notes were drafted by the AI from what you wrote, so please check them and change anything that does not match how it went.',
    view.mode === 'interview' ? 'Interview mode: the clock never stopped.' : '',
    view.endReason === 'time_limit' ? 'The time ran out before the end.' : view.endReason === 'ended_early' ? 'Ended early, by choice.' : '',
    timedOut.length ? `Saved as a draft when ${view.endReason === 'ended_early' ? 'the case ended' : 'time ran out'}: ${timedOut.join(', ')}.` : '',
    feedback.unfinished.length ? `Not finished: ${feedback.unfinished.join('; ')}.` : '',
  ].filter(Boolean);
  return {
    date: todayISO(now),
    title: info.name,
    source: info.book,
    caseType: ((CASE_TYPES as readonly string[]).includes(info.caseType) ? info.caseType : 'Other') as CaseType,
    industry: info.industry,
    partner: COACH_PARTNER,
    overall: asRating(feedback.overall.rating),
    overallFeedback: feedback.overall.feedback,
    skills,
    wentWell: feedback.wentWell,
    struggled: feedback.struggled,
    concepts: feedback.concepts,
    nextFocus: feedback.nextFocus,
    improvementArea: feedback.improvementArea,
    otherNotes: notes.join('\n\n'),
    shareMode: 'profile',
    libraryId: info.libraryId ?? null,
  };
}

export interface BucketLine {
  mood: BucketMood;
  text: string;
}

/** A few ways to say it, so the same stage does not always sound the same: the choice depends on the case, not on chance, so a refresh keeps it. */
const pick = <T,>(options: readonly T[], seed: string): T => options[[...seed].reduce((n, c) => n + c.charCodeAt(0), 0) % options.length];

const LINES: Record<Stage, readonly string[]> = {
  prompt: [
    "Hi, I'm Bucket, your interviewer today! Read the case, then ask me whatever you need. I only know what is in the case.",
    "Welcome in! Take a moment with the prompt, then fire away with your clarifying questions.",
    "Ready when you are! Ask me anything about the case. If I do not have it, I will say so.",
  ],
  framework_think: [
    "Shh, thinking time. I will sit very quietly. Scribble on your scratchpad, nobody is looking.",
    "Take your time with the structure. I will not peek, promise.",
  ],
  framework_write: [
    "Write your framework down, then tell me where you would start.",
    "Pen out! Put your structure on the page. Then it is your call where we begin.",
  ],
  exhibits: [
    "You are driving now. What do you notice? Show me your maths, and tell me what it means for the client.",
    "Over to you! Read it, work it, and tell me what you would do next.",
    "Your call where this goes. I will only nudge if you ask for it by getting stuck.",
  ],
  brainstorm_think: ["Brainstorm coming up. A moment to think first, I will keep quiet."],
  brainstorm_write: ["Ideas, ideas! Get them down, quantity first and sorting later."],
  recommend_think: [
    "Almost there! Pull it all together in your head. Answer first, then the why.",
    "Last stretch. Think about what you would tell the client, I am not going anywhere.",
  ],
  recommend_write: ["Write it up like you are talking to the client: answer, reasons, risks, next steps."],
  done: ["Nice work! You made it all the way through."],
};

/**
 * Bucket's thanks for the work the member has just handed in, when it is theirs to read here (issue #195). The engine says it as the
 * stage it opens begins, so a stage that shows the conversation has it in the thread already; a thinking stage and the end of the case
 * are a card and show none of the transcript, which is why those two read it from here and put it in front of their own line.
 */
export function handInLine(view: Pick<LiveView, 'stage' | 'messages'>): string | null {
  const first = view.messages.find((m) => m.stage === view.stage);
  return first && first.from === 'coach' && first.kind === 'text' ? first.text : null;
}

/** The engine's brainstorm line is the question followed by how long there is to think; these are those endings, in each mode. */
const BRAINSTORM_THINK_ENDINGS = [' You have 30 seconds to think before you write.', ' Take a moment to think before you write, as long as you like.'];

/**
 * What the brainstorm on the screen asks, as the engine put it when the brainstorm opened ("Brainstorm: ways to grow"). The engine says
 * it in the thinking stage, and neither the thinking card nor the writing box shows the conversation, so both read it from here. With
 * two brainstorms it is the one that opened last. Null when there is no brainstorm line, or when it names no topic.
 */
export function brainstormQuestion(view: Pick<LiveView, 'messages'>): string | null {
  const said = view.messages.findLast((m) => m.from === 'coach' && m.stage === 'brainstorm_think' && m.kind === 'notice' && /^Brainstorm\b/.test(m.text));
  if (!said) return null;
  const ending = BRAINSTORM_THINK_ENDINGS.find((e) => said.text.endsWith(e));
  const question = (ending ? said.text.slice(0, -ending.length) : said.text).trim().replace(/\.$/, '');
  return /^Brainstorm:\s*\S/.test(question) ? question : null;
}

/** What Bucket says (and how Bucket looks) right now, from the stage, the time left, and what just happened. */
export function bucketLine(view: Pick<LiveView, 'stage' | 'sessionId' | 'frameworkPhase' | 'serverNow' | 'endsAt'> & { mode?: LiveView['mode'] }, now: number, lastWasHint: boolean): BucketLine {
  const seed = view.sessionId;
  if (view.stage === 'done') return { mood: 'cheer', text: pick(LINES.done, seed) };
  if (view.mode !== 'learning' && view.endsAt - now <= 120_000) return { mood: 'worried', text: "Clock is getting low. Wrap up this thought and finish strong!" };
  if (view.stage === 'framework_write' && view.frameworkPhase === 'direction') return { mood: 'happy', text: 'Structure noted. Now, where would you begin?' };
  if (view.stage === 'exhibits' && lastWasHint) return { mood: 'hint', text: "A little nudge for you. Take it or leave it, you are still driving." };
  const thinking = view.stage === 'framework_think' || view.stage === 'brainstorm_think' || view.stage === 'recommend_think';
  return { mood: thinking ? 'thinking' : 'happy', text: pick(LINES[view.stage], seed) };
}

export interface Lane {
  name: string;
  cases: LiveCatalogCase[];
  /** How many of them the member has already logged. */
  done: number;
}

/** The cases gathered by case type or by industry, the biggest lane first. A case with no industry goes in "Other". */
export function groupLanes(cases: readonly LiveCatalogCase[], by: 'type' | 'industry'): Lane[] {
  const lanes = new Map<string, LiveCatalogCase[]>();
  for (const c of cases) {
    const name = (by === 'type' ? c.caseType : c.industry).trim() || 'Other';
    lanes.set(name, [...(lanes.get(name) ?? []), c]);
  }
  return [...lanes.entries()]
    .map(([name, list]) => ({ name, cases: list, done: list.filter((c) => c.done).length }))
    .sort((a, b) => b.cases.length - a.cases.length || a.name.localeCompare(b.name));
}

/** Cases whose name, book, type or industry contain every word typed. */
export function searchCases(cases: readonly LiveCatalogCase[], query: string): LiveCatalogCase[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return cases.filter((c) => words.every((w) => `${c.name} ${c.book} ${c.caseType} ${c.industry}`.toLowerCase().includes(w)));
}

/** As long as a box in the live case may hold (`MAX_RESPONSE_CHARS` in the Edge Function, and the textarea's own `maxLength`). */
export const MAX_BOX_CHARS = 4000;

/**
 * Recognised words joined onto whatever is already in the box. The words the member typed are never rewritten, reordered or removed:
 * speech only ever adds to the end, and stops at the length the box holds.
 */
export function appendSpoken(current: string, spoken: string): string {
  const words = spoken.trim();
  if (!words) return current;
  const join = !current || /\s$/.test(current) ? '' : ' ';
  return `${current}${join}${words}`.slice(0, MAX_BOX_CHARS);
}
