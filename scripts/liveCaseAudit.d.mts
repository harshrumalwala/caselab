import type { buildPlan, exhibitLabels, isInterviewerSideExhibit, labelNumber } from '../supabase/functions/_shared/liveCase';
import type { givenOnRequest, hasTell, interviewerVoice, isFullSolution, planFor, readSolution } from '../supabase/functions/_shared/liveCaseCoach';
import type { ExhibitLimits, parseBookSolution, parseSolutionExhibit } from '../src/domain/bookSolution';
import type { ExhibitLoss, exhibitLoss } from '../src/domain/exhibitFidelity';

/** The real rules the report applies: the same functions the Edge Function and the screen use, never a copy of them. */
export interface AuditRules {
  isInterviewerSideExhibit: typeof isInterviewerSideExhibit;
  buildPlan: typeof buildPlan;
  exhibitLabels: typeof exhibitLabels;
  labelNumber: typeof labelNumber;
  readSolution: typeof readSolution;
  isFullSolution: typeof isFullSolution;
  givenOnRequest: typeof givenOnRequest;
  planFor: typeof planFor;
  interviewerVoice: typeof interviewerVoice;
  hasTell: typeof hasTell;
  parseBookSolution: typeof parseBookSolution;
  parseSolutionExhibit: typeof parseSolutionExhibit;
  exhibitLoss: typeof exhibitLoss;
  LIVE_EXHIBIT_LIMITS: ExhibitLimits;
}

/** How much of a write-up each parser cap keeps, measured from `parseBookSolution` rather than written down. */
export interface Caps {
  exhibits: number;
  columns: number;
  rows: number;
  points: number;
  series: number;
  panels: number;
  structure: number;
  clarifyingQuestions: number;
  takeaways: number;
}

export type AuditFlag =
  | 'not_live_eligible'
  | 'full_solution_refused'
  | 'fewer_than_2_beats'
  | 'candidate_exhibit_empty'
  | 'cut_by_parser_cap'
  | 'all_exhibits_hidden'
  | 'exhibit_not_whole'
  | 'exhibit_text_shortened'
  | 'prompt_names_the_book'
  | 'prompt_talks_about_the_case'
  | 'interviewer_names_the_book'
  | 'step_names_an_exhibit';

export interface ShownExhibit {
  /** Its place in the write-up's own list of exhibits, from 1. */
  index: number;
  title: string;
  /** The chart the member will see ('bar', 'line (3 panels)', ...), or '' when none is drawn. */
  chart: string;
  chartInWriteUp: boolean;
  empty: boolean;
}

export interface HiddenExhibit {
  index: number;
  title: string;
  /** Which parts of `isInterviewerSideExhibit` caught it: 'title', 'caption', 'column', 'cell'. */
  rules: string[];
  class: 'reference' | 'onRequest';
}

/** One exhibit's trip from the write-up to the screen, on both the screens that draw one. Only exhibits that lost something appear. */
export interface ExhibitFidelity {
  index: number;
  title: string;
  /** False when the live case keeps this exhibit back: only the Full solution screen draws it. */
  candidate: boolean;
  live: ExhibitLoss;
  full: ExhibitLoss;
}

export interface CaseAudit {
  name: string;
  book: string;
  eligible: boolean;
  /** Why not, when it is not eligible (descriptive; `isFullSolution` is what decides). */
  reasons: string[];
  beats: { total: number; exhibits: number; steps: number; hasBrainstorm: boolean; stepsWithoutTopic?: number };
  /** Steps that name an exhibit by number: the ones still planned as a part of their own, with why (issue #287). */
  namedSteps?: NamedSteps;
  exhibits: { inWriteUp: number; read: number; shown: number; hidden: number };
  shown: ShownExhibit[];
  hidden: HiddenExhibit[];
  /** The write-up against the render, for every exhibit that lost something on the way. */
  fidelity: ExhibitFidelity[];
  /** What a parser cap cuts, as counts only. */
  cuts: string[];
  /** Which `PROMPT_RULES` the prompt matches, by label. Never the sentence that matched. */
  asides: string[];
  /** What the interviewer holds that names the book, in labels and counts. Never the sentence that matched. */
  interviewer: InterviewerAsides;
  flags: AuditFlag[];
}

export interface AuditResult {
  cases: CaseAudit[];
  folded: { name: string; keptName: string }[];
  caps: Caps;
  read: number;
}

export interface AuditSummary {
  exhibitsCompared: number;
  notWholeLive: number;
  notWholeFull: number;
  notWhole: number;
  shortened: number;
  lostBy: Map<string, number>;
  shortenedBy: Map<string, number>;
  read: number;
  folded: number;
  audited: number;
  eligible: number;
  notEligible: number;
  reasons: Map<string, number>;
  exhibitsInWriteUps: number;
  exhibitsRead: number;
  exhibitsNotEligible: number;
  shown: number;
  hidden: number;
  hiddenReference: number;
  hiddenOnRequest: number;
  hiddenByRule: Map<string, number>;
  chartsDrawn: number;
  chartsNotDrawn: number;
  chartsLost: number;
  chartKinds: Map<string, number>;
  noCandidateExhibit: number;
  beats: Map<number, number>;
  beatsExhibit: number;
  beatsStep: number;
  bothKinds: number;
  flags: Map<AuditFlag, number>;
  flagged: number;
  promptsNamingTheBook: number;
  promptsAboutTheCase: number;
  promptRules: Map<string, number>;
  interviewerNamingTheBook: number;
  interviewerNamingTheBookLive: number;
  interviewerRules: Map<string, number>;
  interviewerSentences: number;
  interviewerAfterVoice: number;
  interviewerCasesAfterVoice: number;
  /** What the reply filter drops of the interviewer's own side, and how much of it is a whole fact or answer (issue #156). */
  interviewerDropped: number;
  interviewerDroppedWhole: number;
  interviewerCasesDropped: number;
  interviewerDropRules: Map<string, number>;
  /** Over every write-up (issue #287): steps naming an exhibit by number that are still a part of their own, and why. */
  namedStepParts: number;
  namedStepCases: number;
  namedStepReasons: Map<string, number>;
  /** Steps read by place (the Nth shown exhibit) although an interviewer's table carries the number. */
  namedStepsByPlaceHidden: number;
  /** Parts talked through with no topic, over every write-up. */
  stepsWithoutTopic: number;
  caps: Caps;
}

export const FLAGS: AuditFlag[];
/** The flag `npm run audit:live` exits non-zero on for an exhibit. */
export const BREACH: 'exhibit_not_whole';
/** The flag `npm run audit:live` exits non-zero on for a prompt. */
export const PROMPT_BREACH: 'prompt_names_the_book';
/** The flag `npm run audit:live` exits non-zero on for a step that names an exhibit and is a part of its own (issue #287). */
export const NAMED_STEP_BREACH: 'step_names_an_exhibit';

/** A step that names an exhibit by number and is a part of its own: its place among the steps from 1, and why (null: no reason). */
export interface NamedStepPart {
  step: number;
  reason: string | null;
}

export interface NamedSteps {
  own: NamedStepPart[];
  /** Steps read by place (the Nth shown exhibit) although an interviewer's table carries the number. */
  byPlaceHidden: number;
}

/** The reasons a step naming an exhibit by number may be a part of its own. Anything else fails `npm run audit:live`. */
export const OWN_PART_REASONS: { past: string; otherNumber: string; lettered: string };
export function ownPartReason(named: string[], shownLabels: string[][], labelNumber: (label: string) => number): string | null;
export function namedSteps(live: ReturnType<typeof readSolution>, plan: { beats: { kind: string; index: number; topic?: string }[] }, rules: Pick<AuditRules, 'isInterviewerSideExhibit' | 'exhibitLabels' | 'labelNumber'>): NamedSteps;
export const CAP_LABEL: Record<keyof Caps, string>;
export function lossKind(line: string): string;

/** One kind of sentence a prompt must not hold. `fails` marks the ones `npm run audit:live` exits non-zero on. */
export interface PromptRule {
  label: string;
  fails: boolean;
  test: RegExp;
}

export const PROMPT_RULES: PromptRule[];
export const NAMES_THE_BOOK: RegExp;

/** One kind of sentence the interviewer's own side must not hold. Reported, never failed: no `fails`. */
export interface InterviewerRule {
  label: string;
  test: RegExp;
}

export const INTERVIEWER_RULES: InterviewerRule[];

/** One kind of loss on the same path: a fact or a clarifying answer the reply filter drops whole. Reported, never failed. */
export const DROPPED_RULES: { label: string }[];

/** The interviewer's side of one write-up, in labels and counts: never the sentence that matched. */
export interface InterviewerAsides {
  labels: string[];
  /** How many facts, and how many clarifying answers, name the book. */
  facts: number;
  answers: number;
  /** Sentences of those that name it, and how many of them still do after `interviewerVoice` has had them. */
  sentences: number;
  afterVoice: number;
  /** Which `DROPPED_RULES` this write-up matches, by label. */
  dropLabels: string[];
  /** Sentences of the interviewer's side the reply filter drops, and how many facts or answers it drops whole. */
  dropped: number;
  droppedWhole: number;
}

export function interviewerAsides(live: ReturnType<typeof readSolution>, voice: typeof interviewerVoice, tell: typeof hasTell): InterviewerAsides;
/** Which rules this prompt matches, by label; never the words that matched. */
export function promptAsides(prompt: unknown): string[];
export function namesTheBook(labels: string[]): boolean;
export function talksAboutTheCase(labels: string[]): boolean;

export function loadRules(): Promise<AuditRules>;
export function measureCaps(rules: Pick<AuditRules, 'parseBookSolution'>): Caps;
export function auditCase(raw: unknown, rules: AuditRules, caps: Caps): CaseAudit;
export function audit(entries: unknown[], rules: AuditRules, caps?: Caps): AuditResult;
export function summarise(result: AuditResult): AuditSummary;
export function formatSummary(summary: AuditSummary): string;
export function describeCommit(ask?: (args: string[]) => string | null): string;
export function formatReport(result: AuditResult, meta: { dir: string; files: number; at: string; commit?: string }): string;
export function readSolutionFiles(dir: string): { files: string[]; entries: Record<string, unknown>[]; broken: string[] };
