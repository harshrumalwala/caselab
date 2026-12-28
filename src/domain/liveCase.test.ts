import { describe, expect, it } from 'vitest';
import type { Feedback } from '../data/liveCase';
import type { LiveCatalogCase } from '../data/liveCase';
import { appendSpoken, brainstormQuestion, bucketLine, caseSteps, COACH_PARTNER, formatClock, groupLanes, handInLine, liveCaseToInput, MAX_BOX_CHARS, searchCases, stageHeading, STEP_STATE_WORD } from './liveCase';

const SKILLS = ['behavioral1', 'behavioral2', 'prompt', 'framework', 'quant', 'exhibits', 'brainstorm', 'recommendation'] as const;
const blank = () => Object.fromEntries(SKILLS.map((k) => [k, { rating: null, feedback: '', evidence: '' }])) as Feedback['skills'];

const FEEDBACK: Feedback = {
  overall: { rating: 3, feedback: 'You found the main issue.' },
  skills: { ...blank(), framework: { rating: 4, feedback: 'Clear buckets.', evidence: 'Demand, supply and cost' }, quant: { rating: 9 as unknown as number, feedback: 'Slow.', evidence: '' } },
  wentWell: 'A clear structure.',
  struggled: 'Time.',
  concepts: 'Seasonality',
  nextFocus: 'Implications.',
  improvementArea: 'quant',
  debrief: [],
  unfinished: ['Brainstorm'],
};
const INFO = { name: 'Army Hotel', book: 'Booth MCG 2026-2027', caseType: 'Profitability', industry: 'Hospitality', libraryId: 'lib-1' };
const VIEW = { submissions: [{ kind: 'recommendation' as const, text: 'Open if', timedOut: true }, { kind: 'framework' as const, text: 'x', timedOut: false }], endReason: 'time_limit' as const, beatsShown: 2, beatsTotal: 3 };

describe('formatClock', () => {
  it('shows minutes and seconds, rounding up so the last second still shows, and never goes negative', () => {
    expect(formatClock(30 * 60_000)).toBe('30:00');
    expect(formatClock(90_500)).toBe('1:31');
    expect(formatClock(9_000)).toBe('0:09');
    expect(formatClock(-5_000)).toBe('0:00');
  });
});

describe('the case log entry for a finished live case', () => {
  const input = liveCaseToInput(VIEW, INFO, FEEDBACK, new Date('2026-11-12T20:00:00Z'));

  it('names the case, the book and the library case, with Bucket as the interviewer', () => {
    expect(input).toMatchObject({ title: 'Army Hotel', source: 'Booth MCG 2026-2027', caseType: 'Profitability', industry: 'Hospitality', libraryId: 'lib-1', partner: COACH_PARTNER, shareMode: 'profile' });
    expect(input.date).toBe('2026-11-12');
  });

  it('carries the ratings and the words, and ignores a rating that is not 1 to 5', () => {
    expect(input.overall).toBe(3);
    expect(input.skills.framework).toEqual({ rating: 4, feedback: 'Clear buckets.' });
    expect(input.skills.quant.rating).toBeNull();
    expect(input.skills.behavioral1.rating).toBeNull();
    expect(input).toMatchObject({ wentWell: 'A clear structure.', struggled: 'Time.', concepts: 'Seasonality', nextFocus: 'Implications.', improvementArea: 'quant' });
  });

  it('says in the notes that it is a draft, that time ran out, what was saved unfinished and what was not done', () => {
    expect(input.otherNotes).toContain('drafted by the AI');
    expect(input.otherNotes).toContain('The time ran out before the end.');
    expect(input.otherNotes).toContain('Saved as a draft when time ran out: recommendation.');
    expect(input.otherNotes).toContain('Not finished: Brainstorm.');
  });

  it('says when the member chose to end the case early', () => {
    const early = liveCaseToInput({ ...VIEW, endReason: 'ended_early' }, INFO, FEEDBACK);
    expect(early.otherNotes).toContain('Ended early, by choice.');
    expect(early.otherNotes).toContain('Saved as a draft when the case ended: recommendation.');
    expect(early.otherNotes).not.toContain('ran out');
  });

  it('says in the notes that a learning case had no clock and was not scored', () => {
    const learned = liveCaseToInput({ ...VIEW, mode: 'learning', endReason: 'completed' }, INFO, { ...FEEDBACK, overall: { rating: null, feedback: 'Notes.' }, skills: blank() });
    expect(learned.otherNotes).toContain('learning mode');
    expect(learned.otherNotes).toContain('Nothing was scored');
    expect(learned.otherNotes).not.toContain('timed case');
    expect(learned.overall).toBeNull();
  });

  it('keeps how it was said beside the eight, and writes it nowhere else (issue #257)', () => {
    const delivery = {
      rating: 4,
      summary: 'You led with the answer more often than not.',
      dimensions: { answer_first: { rating: 4, evidence: 'Demand, supply and cost' }, tight: { rating: null, evidence: '' }, signposted: { rating: null, evidence: '' }, so_what: { rating: null, evidence: '' } },
      notes: [{ surface: 'framework' as const, dimension: 'tight' as const, note: 'Two sentences would have done it.', evidence: 'Demand, supply and cost' }],
    };
    const said = liveCaseToInput(VIEW, INFO, { ...FEEDBACK, delivery });
    expect(said.skills.delivery).toEqual({ rating: 4, feedback: 'You led with the answer more often than not.' });
    // Not in the log's own fields, and not in the notes either: the eight are the eight.
    expect(said.skills.framework).toEqual({ rating: 4, feedback: 'Clear buckets.' });
    expect(said.otherNotes).not.toContain('led with the answer');
    expect(said.overallFeedback).not.toContain('led with the answer');
    expect(said.nextFocus).not.toContain('led with the answer');
  });

  it('leaves the delivery key off a case that has no delivery strand, and off one that earned no rating or summary', () => {
    expect(liveCaseToInput(VIEW, INFO, FEEDBACK).skills.delivery).toBeUndefined();
    const emptyStrand = { rating: null, summary: '', dimensions: { answer_first: { rating: null, evidence: '' }, tight: { rating: null, evidence: '' }, signposted: { rating: null, evidence: '' }, so_what: { rating: null, evidence: '' } }, notes: [] };
    expect(liveCaseToInput(VIEW, INFO, { ...FEEDBACK, delivery: emptyStrand }).skills.delivery).toBeUndefined();
  });

  it('keeps the words but no mark from a learning case', () => {
    const delivery = {
      rating: null,
      summary: 'Warmer and clearer by the end.',
      dimensions: { answer_first: { rating: null, evidence: '' }, tight: { rating: null, evidence: '' }, signposted: { rating: null, evidence: '' }, so_what: { rating: null, evidence: '' } },
      notes: [],
    };
    const learned = liveCaseToInput({ ...VIEW, mode: 'learning' }, INFO, { ...FEEDBACK, delivery });
    expect(learned.skills.delivery).toEqual({ rating: null, feedback: 'Warmer and clearer by the end.' });
  });

  it('keeps the notes short when nothing went wrong, and falls back to "Other" for a type it does not know', () => {
    const calm = liveCaseToInput({ ...VIEW, submissions: [], endReason: 'completed' }, { ...INFO, caseType: 'Something New' }, { ...FEEDBACK, unfinished: [] });
    expect(calm.caseType).toBe('Other');
    expect(calm.otherNotes).not.toContain('ran out');
    expect(calm.otherNotes).not.toContain('Not finished');
  });
});

const aCase = (over: Partial<LiveCatalogCase>): LiveCatalogCase => ({ id: 'x', name: 'Case', book: 'Booth MCG', school: 'Booth', year: 2026, caseType: 'Profitability', industry: 'Retail', cochairPick: false, done: false, ...over });

describe('the lanes of the case picker', () => {
  const cases = [
    aCase({ id: '1', name: 'A', caseType: 'Profitability', industry: 'Retail', done: true }),
    aCase({ id: '2', name: 'B', caseType: 'Profitability', industry: 'Healthcare' }),
    aCase({ id: '3', name: 'C', caseType: 'Market Entry', industry: 'Retail' }),
    aCase({ id: '4', name: 'D', caseType: 'Growth Strategy', industry: '  ' }),
  ];

  it('gathers cases by type or by industry, the biggest lane first, counting the ones already done', () => {
    const byType = groupLanes(cases, 'type');
    expect(byType.map((l) => [l.name, l.cases.length, l.done])).toEqual([['Profitability', 2, 1], ['Growth Strategy', 1, 0], ['Market Entry', 1, 0]]);
    expect(groupLanes(cases, 'industry').map((l) => [l.name, l.cases.length])).toEqual([['Retail', 2], ['Healthcare', 1], ['Other', 1]]); // no industry goes in Other
    expect(groupLanes([], 'type')).toEqual([]);
  });

  it('finds cases by every word typed, in the name, book, type or industry', () => {
    expect(searchCases(cases, 'retail profit').map((c) => c.id)).toEqual(['1']);
    expect(searchCases(cases, 'MARKET').map((c) => c.id)).toEqual(['3']);
    expect(searchCases(cases, '   ')).toEqual([]);
    expect(searchCases(cases, 'zzz')).toEqual([]);
  });
});

describe('what Bucket says, and how Bucket looks', () => {
  const base = { sessionId: 'abc', frameworkPhase: 'framework' as const, serverNow: 0, endsAt: 35 * 60_000 };
  const at = (stage: Parameters<typeof bucketLine>[0]['stage'], over = {}, now = 0, hint = false) => bucketLine({ ...base, stage, ...over }, now, hint);

  it('is quietly thinking while the member thinks, and speaks in the stage at hand', () => {
    expect(at('framework_think').mood).toBe('thinking');
    expect(at('recommend_think').mood).toBe('thinking');
    expect(at('prompt').text).toMatch(/Bucket|Welcome|Ask me/);
    expect(at('exhibits').mood).toBe('happy');
  });

  it('shows a light bulb after a hint, a worried face when the clock is low, and cheers at the end', () => {
    expect(at('exhibits', {}, 0, true).mood).toBe('hint');
    expect(at('exhibits', {}, 35 * 60_000 - 100_000).mood).toBe('worried');
    expect(at('done', {}, 35 * 60_000 - 100_000).mood).toBe('cheer'); // the end is a party, not a worry
    expect(at('exhibits', { mode: 'learning' }, 35 * 60_000 - 100_000).mood).toBe('happy'); // a learning case has no clock to worry about
    expect(at('framework_write', { frameworkPhase: 'direction' }).text).toContain('where would you begin');
  });

  it('says the same thing again for the same case (a refresh does not change it), and varies between cases', () => {
    expect(at('prompt').text).toBe(at('prompt').text);
    const texts = new Set(['a', 'b', 'c', 'd', 'e', 'f'].map((id) => at('prompt', { sessionId: id }).text));
    expect(texts.size).toBeGreaterThan(1);
  });
});

/**
 * The thanks for work just handed in, on the two screens that show none of the conversation: a thinking stage and the end of the case
 * (issue #195). The engine says it as the new stage opens, before that stage's own line, so it is the first thing said there.
 */
describe('the thanks for work handed in', () => {
  type Msg = Parameters<typeof handInLine>[0]['messages'][number];
  const msg = (stage: Msg['stage'], kind: Msg['kind'], text: string, from: Msg['from'] = 'coach'): Msg => ({ id: 1, at: 0, from, stage, kind, text });

  it('is the first thing Bucket said in this stage, when Bucket said one', () => {
    const ack = msg('recommend_think', 'text', 'Thanks, I have your ideas.');
    const own = msg('recommend_think', 'notice', 'Time to bring it together. You have 30 seconds to think about your recommendation, using what you have worked through.');
    expect(handInLine({ stage: 'recommend_think', messages: [msg('brainstorm_write', 'notice', 'Write your ideas now.'), ack, own] })).toBe('Thanks, I have your ideas.');
    expect(handInLine({ stage: 'done', messages: [msg('done', 'text', 'Thanks, I have your recommendation.')] })).toBe('Thanks, I have your recommendation.');
  });

  it('is nothing at all when the member handed nothing in', () => {
    const own = msg('recommend_think', 'notice', 'Time to bring it together.');
    expect(handInLine({ stage: 'recommend_think', messages: [msg('brainstorm_write', 'notice', 'Write your ideas now.'), own] })).toBeNull();
    expect(handInLine({ stage: 'done', messages: [msg('recommend_write', 'notice', 'You ended the case here.')] })).toBeNull();
    expect(handInLine({ stage: 'recommend_think', messages: [] })).toBeNull();
    // What the member themselves wrote is theirs, not Bucket thanking them for it.
    expect(handInLine({ stage: 'exhibits', messages: [msg('exhibits', 'text', 'Revenue is falling', 'user')] })).toBeNull();
  });
});

describe('the steps of the case, as the strip reads them', () => {
  type Steps = Parameters<typeof caseSteps>[0];
  const steps = (over: Partial<Steps> = {}) => caseSteps({ stage: 'exhibits', hasBrainstorm: false, exhibitsTotal: 3, submissions: [], ...over });
  const marked = (over: Partial<Steps> = {}) => steps(over).find((s) => s.state === 'current')?.id ?? null;

  it('reads the step the member is in out of the very list it draws, whatever shape the case has', () => {
    expect(steps().map((s) => s.id)).toEqual(['prompt', 'framework', 'exhibits', 'recommend']);
    expect(steps({ hasBrainstorm: true }).map((s) => s.id)).toEqual(['prompt', 'framework', 'exhibits', 'brainstorm', 'recommend']);
    expect(marked({ stage: 'recommend_think' })).toBe('recommend');
    expect(marked({ stage: 'recommend_write' })).toBe('recommend');
    expect(marked({ stage: 'recommend_write', hasBrainstorm: true })).toBe('recommend');
    expect(marked({ stage: 'prompt' })).toBe('prompt');
    expect(marked({ stage: 'framework_think' })).toBe('framework');
    expect(marked({ stage: 'brainstorm_write', hasBrainstorm: true })).toBe('brainstorm');
  });

  it('keeps a brainstorm the member has handed in behind them while the case goes back to the discussion', () => {
    const handedIn = [{ kind: 'brainstorm' as const, text: 'Four ideas', timedOut: false }];
    const before = steps({ hasBrainstorm: true, stage: 'exhibits' });
    expect(before.find((s) => s.id === 'brainstorm')?.state).toBe('ahead');
    const after = steps({ hasBrainstorm: true, stage: 'exhibits', submissions: handedIn });
    expect(after.find((s) => s.id === 'brainstorm')?.state).toBe('done');
    expect(after.find((s) => s.id === 'exhibits')?.state).toBe('current');
    expect(after.find((s) => s.id === 'recommend')?.state).toBe('ahead');
  });

  // Issue #166: a brainstorm the book puts in the middle of the case. "Earlier in the list" is not the same as "finished" any more,
  // so the discussion stands open while the brainstorm runs and the parts after it are still to be worked.
  it('leaves the discussion open while a brainstorm runs with parts of the case still to work', () => {
    const mid = steps({ hasBrainstorm: true, stage: 'brainstorm_think', beatsShown: 2, beatsTotal: 5 });
    expect(mid.map((s) => [s.id, s.state])).toEqual([
      ['prompt', 'done'],
      ['framework', 'done'],
      ['exhibits', 'open'],
      ['brainstorm', 'current'],
      ['recommend', 'ahead'],
    ]);
    // and the same while the ideas are being written
    expect(steps({ hasBrainstorm: true, stage: 'brainstorm_write', beatsShown: 2, beatsTotal: 5 }).find((s) => s.id === 'exhibits')?.state).toBe('open');
  });

  it('fills the discussion in for a brainstorm the case reaches with every part of it worked', () => {
    const closing = steps({ hasBrainstorm: true, stage: 'brainstorm_think', beatsShown: 5, beatsTotal: 5 });
    expect(closing.find((s) => s.id === 'exhibits')?.state).toBe('done');
    expect(closing.find((s) => s.id === 'brainstorm')?.state).toBe('current');
  });

  it('takes the careful reading, and calls no part finished, when the caller cannot say how much of the case is left', () => {
    expect(steps({ hasBrainstorm: true, stage: 'brainstorm_write' }).find((s) => s.id === 'exhibits')?.state).toBe('open');
  });

  // Issue #176: the state has to reach a member who is not reading the strip's fills, so every state a case can be in has a word.
  it('has a word for every state a part can stand in, except the one the marker is already on', () => {
    const everyState = new Set(
      [
        steps({ stage: 'prompt' }),
        steps({ hasBrainstorm: true, stage: 'brainstorm_think', beatsShown: 2, beatsTotal: 5 }),
        steps({ stage: 'done' }),
      ]
        .flat()
        .map((s) => s.state),
    );
    expect([...everyState].sort()).toEqual(['ahead', 'current', 'done', 'open']);
    for (const state of everyState) {
      if (state === 'current') expect(STEP_STATE_WORD[state]).toBeUndefined();
      else expect(STEP_STATE_WORD[state]).toBeTruthy();
    }
    // a part standing open is not called "underway": the view says how many parts the case has reached, not which, so a part the
    // member has not started yet is drawn and read the same as one they are part way through, and neither word may claim the other.
    expect(STEP_STATE_WORD.open).toBe('still open');
  });

  it('calls the middle of a case what that case has in it, and shows the whole of a finished case as behind', () => {
    expect(steps().map((s) => s.label)).toContain('Exhibits');
    expect(steps({ exhibitsTotal: 0 }).map((s) => s.label)).toEqual(['Prompt', 'Framework', 'Discussion', 'Recommendation']);
    expect(stageHeading({ stage: 'exhibits', exhibitsTotal: 0 })).toBe('Discussion');
    expect(stageHeading({ stage: 'exhibits', exhibitsTotal: 2 })).toBe('Exhibits and discussion');
    expect(stageHeading({ stage: 'recommend_write', exhibitsTotal: 0 })).toBe('Recommendation: write');
    expect(steps({ stage: 'done' }).map((s) => s.state)).toEqual(['done', 'done', 'done', 'done']);
  });
});

describe('words added to a box by speaking', () => {
  it('go on the end of what is there, with a space where one is needed', () => {
    expect(appendSpoken('', 'who pays for the rooms')).toBe('who pays for the rooms');
    expect(appendSpoken('Is the drop', 'across every region')).toBe('Is the drop across every region');
    expect(appendSpoken('Is the drop ', 'across every region')).toBe('Is the drop across every region');
    expect(appendSpoken('Is the drop\n', 'across every region')).toBe('Is the drop\nacross every region');
    expect(appendSpoken('Is the drop', '  across every region  ')).toBe('Is the drop across every region');
  });

  it('never take anything away from what is already there', () => {
    expect(appendSpoken('half a sentence', '')).toBe('half a sentence');
    expect(appendSpoken('half a sentence', '   ')).toBe('half a sentence');
    const typed = 'a'.repeat(MAX_BOX_CHARS);
    expect(appendSpoken(typed, 'and this will not fit')).toBe(typed); // the box is full, and what was typed stays whole
  });

  it('stop at the length the box holds', () => {
    const nearly = 'a'.repeat(MAX_BOX_CHARS - 5);
    expect(appendSpoken(nearly, 'spoken words')).toHaveLength(MAX_BOX_CHARS);
    expect(appendSpoken(nearly, 'spoken words').startsWith(nearly)).toBe(true);
  });
});

describe('brainstormQuestion', () => {
  type Msg = Parameters<typeof brainstormQuestion>[0]['messages'][number];
  const msg = (stage: Msg['stage'], kind: Msg['kind'], text: string, from: Msg['from'] = 'coach'): Msg => ({ id: 1, at: 0, from, stage, kind, text });

  it('is the question without the time to think, timed or not', () => {
    expect(brainstormQuestion({ messages: [msg('brainstorm_think', 'notice', 'Brainstorm: ways to grow. You have 30 seconds to think before you write.')] })).toBe('Brainstorm: ways to grow');
    expect(brainstormQuestion({ messages: [msg('brainstorm_think', 'notice', 'Brainstorm: ways to grow. Take a moment to think before you write, as long as you like.')] })).toBe('Brainstorm: ways to grow');
    expect(brainstormQuestion({ messages: [msg('brainstorm_think', 'notice', 'Brainstorm: Who buys?. You have 30 seconds to think before you write.')] })).toBe('Brainstorm: Who buys?');
  });

  it('is the last brainstorm that opened, read from the thinking stage only', () => {
    const messages = [
      msg('brainstorm_think', 'notice', 'Brainstorm: ways to grow. You have 30 seconds to think before you write.'),
      msg('brainstorm_write', 'notice', 'Write your ideas now. You have a minute and a half.'),
      msg('brainstorm_think', 'notice', 'Brainstorm: risks. You have 30 seconds to think before you write.'),
      msg('brainstorm_write', 'notice', 'Write your ideas now. You have a minute and a half.'),
    ];
    expect(brainstormQuestion({ messages })).toBe('Brainstorm: risks');
  });

  it('is nothing when no brainstorm has opened, when the line names no topic, or when the words are the member\'s', () => {
    expect(brainstormQuestion({ messages: [] })).toBeNull();
    expect(brainstormQuestion({ messages: [msg('brainstorm_think', 'notice', 'Brainstorm. You have 30 seconds to think before you write.')] })).toBeNull();
    expect(brainstormQuestion({ messages: [msg('brainstorm_think', 'text', 'Brainstorm: mine', 'user')] })).toBeNull();
  });
});
