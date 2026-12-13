// @vitest-environment node
//
// How you said it, not whether you were right (issue #257): the measurements, the request that never holds the book's answer, and
// what is kept of what the model sends back. All of it plain functions over one saved session, tested with no network.
import { describe, expect, it } from 'vitest';
import {
  DELIVERY_DIMENSIONS,
  DELIVERY_SURFACES,
  MIN_WORDS,
  deliveryFacts,
  deliveryRating,
  deliveryRequest,
  deliveryRequest as buildRequest,
  emptyDelivery,
  measureSurface,
  parseDelivery,
  writingBySurface,
  type SurfaceFacts,
} from '../../supabase/functions/_shared/liveDelivery';
import type { LiveMode, SessionState } from '../../supabase/functions/_shared/liveCase';

type Said = { stage: string; text: string; from?: 'user' | 'coach' };
type Handed = { kind: string; text: string };

function stateOf(opts: { says?: Said[]; handed?: Handed[]; scratchpad?: string; mode?: LiveMode; exhibits?: number } = {}): SessionState {
  const beats = Array.from({ length: opts.exhibits ?? 2 }, () => ({ kind: 'exhibit' }));
  return {
    mode: opts.mode ?? 'practice',
    messages: (opts.says ?? []).map((m, id) => ({ id, at: 0, from: m.from ?? 'user', stage: m.stage, kind: 'text', text: m.text })),
    submissions: (opts.handed ?? []).map((s) => ({ kind: s.kind, text: s.text, at: 0, timedOut: false })),
    scratchpad: opts.scratchpad ?? '',
    plan: { beats },
    stageLog: [],
  } as unknown as SessionState;
}

/** 20 words, so a surface built from it clears the floor. */
const LONG = 'Occupancy off peak is the number that decides this case, and it is running well below the level the owners need.';

const FULL_SOLUTION = {
  prompt: 'Should a hotel chain open a new property near a military base?',
  hypothesis: 'Build only if off-peak occupancy clears break-even SECRET-HYPOTHESIS',
  recommendation: 'Open the hotel only if off-peak clears break-even SECRET-REC',
  because: ['Off-peak is below break-even SECRET-BECAUSE'],
  commonMisses: ['Forgetting seasonality SECRET-MISS'],
  risks: ['Base closure SECRET-RISK'],
  nextSteps: ['Survey soldiers SECRET-NEXT'],
  delivery: 'I would not open it yet SECRET-DELIVERY',
  structure: [{ heading: 'Demand SECRET-STRUCTURE', points: ['Soldiers on leave'] }],
  exhibits: [{ title: 'Exhibit 1', takeaways: ['Off-peak decides it SECRET-TAKEAWAY'], howToRead: 'SECRET-HOWTO' }],
  steps: [{ title: 'Size demand', body: 'SECRET-STEP-BODY', whatToNotice: 'SECRET-NOTICE' }],
};

describe('what the member wrote, by surface', () => {
  it('puts each part of the case in its own surface, and the scratchpad in none of them', () => {
    const state = stateOf({
      says: [
        { stage: 'prompt', text: 'Who pays for the rooms?' },
        { stage: 'prompt', text: 'And how long do they stay?', from: 'user' },
        { stage: 'prompt', text: 'The army pays a per diem.', from: 'coach' },
        { stage: 'exhibits', text: 'Off-peak is 31 percent' },
      ],
      handed: [
        { kind: 'framework', text: 'Demand, supply, cost' },
        { kind: 'direction', text: 'I would start with demand' },
        { kind: 'brainstorm', text: 'Weddings, conferences' },
        { kind: 'recommendation', text: 'Do not build it yet' },
      ],
      scratchpad: 'MY PRIVATE JOTTINGS',
    });
    const w = writingBySurface(state);
    expect(w.prompt).toEqual(['Who pays for the rooms?', 'And how long do they stay?']); // the coach's lines are not theirs
    expect(w.framework).toEqual(['Demand, supply, cost', 'I would start with demand']);
    expect(w.discussion).toEqual(['Off-peak is 31 percent']);
    expect(w.brainstorm).toEqual(['Weddings, conferences']);
    expect(w.recommendation).toEqual(['Do not build it yet']);
    expect(JSON.stringify(w)).not.toContain('MY PRIVATE JOTTINGS');
  });

  it('counts the starting direction once, though it is both a message and a hand-in', () => {
    const state = stateOf({
      says: [{ stage: 'framework_write', text: 'I would start with demand' }],
      handed: [{ kind: 'direction', text: 'I would start with demand' }],
    });
    expect(writingBySurface(state).framework).toEqual(['I would start with demand']);
  });

  it('keeps both answers of a case that asks for two brainstorms', () => {
    const state = stateOf({ handed: [{ kind: 'brainstorm', text: 'Ideas one' }, { kind: 'brainstorm', text: 'Ideas two' }] });
    expect(writingBySurface(state).brainstorm).toEqual(['Ideas one', 'Ideas two']);
    expect(deliveryFacts(state).find((f) => f.surface === 'brainstorm')!.words).toBe(4);
  });
});

describe('the measured facts', () => {
  const facts = (text: string): SurfaceFacts => measureSurface('framework', [text]);

  it('says nothing about a surface the case never reached', () => {
    const f = measureSurface('recommendation', []);
    expect(f).toMatchObject({ words: 0, sentences: 0, longestSentence: 0, runUpOpener: false, signposted: false, longEnough: false });
  });

  it('measures a one-word surface as one word, and will not have it judged', () => {
    expect(facts('Costs')).toMatchObject({ words: 1, sentences: 1, longestSentence: 1, longEnough: false });
  });

  it('counts words, sentences and the longest sentence, treating a new line as a sentence end', () => {
    const f = facts('Revenue is falling. Cost is flat and that is the whole story here\nNext I would size the market');
    expect(f.words).toBe(19);
    expect(f.sentences).toBe(3);
    expect(f.longestSentence).toBe(10);
    expect(f.longEnough).toBe(true);
  });

  it('flags an opening that is a run-up, and never claims an opening carries the answer', () => {
    expect(facts('Let me start by looking at revenue and then at the cost side of this').runUpOpener).toBe(true);
    expect(facts('So, I think the first thing to do here is look at the revenue side').runUpOpener).toBe(true);
    expect(facts("I'm not sure where to begin with this one, so let us look at the data").runUpOpener).toBe(true);
    expect(facts('Close the suburban shops: they lose money every month and the lease is up').runUpOpener).toBe(false);
  });

  it('flags writing that says how many points there are, or which one it is on', () => {
    expect(facts('There are three reasons to close the shops, and the lease is only one of them').signposted).toBe(true);
    expect(facts('First, revenue. Second, cost. Finally the competitive answer, which matters most here').signposted).toBe(true);
    expect(facts('- Revenue\n- Cost\n- Competition, which is the one that decides this whole case').signposted).toBe(true);
    expect(facts('Revenue is falling and the cost side looks flat, so the problem is on the top line').signposted).toBe(false);
  });

  it('counts the discussion in messages too, with the middle one', () => {
    const state = stateOf({
      says: [
        { stage: 'exhibits', text: 'one two three' },
        { stage: 'exhibits', text: 'one two three four five six seven' },
        { stage: 'exhibits', text: 'one two three four five' },
      ],
    });
    const d = deliveryFacts(state).find((f) => f.surface === 'discussion')!;
    expect(d.messages).toBe(3);
    expect(d.medianMessageWords).toBe(5);
    expect(d.words).toBe(15);
    expect(d.longEnough).toBe(true);
  });

  it('measures every surface of the case, and only those five', () => {
    expect(deliveryFacts(stateOf()).map((f) => f.surface)).toEqual([...DELIVERY_SURFACES]);
  });
});

describe('the request the delivery judge is sent', () => {
  const state = stateOf({
    says: [{ stage: 'exhibits', text: LONG }],
    handed: [{ kind: 'framework', text: 'Demand, supply, cost' }],
    scratchpad: 'MY PRIVATE JOTTINGS',
  });

  it('holds the case prompt, their own writing and the measured facts', () => {
    const req = deliveryRequest(FULL_SOLUTION, state);
    const sent = JSON.stringify(req);
    expect(sent).toContain('Should a hotel chain open a new property near a military base?');
    expect(sent).toContain('Demand, supply, cost');
    expect(sent).toContain('Occupancy off peak is the number');
    expect(sent).toContain('words');
    expect(req).toMatchObject({ model: 'feedback', maxTokens: 2000, effort: 'medium' });
  });

  it('is never given the book’s answer, in any of the shapes the write-up keeps it', () => {
    const sent = JSON.stringify(buildRequest(FULL_SOLUTION, state));
    for (const secret of [
      'SECRET-REC',
      'SECRET-BECAUSE',
      'SECRET-MISS',
      'SECRET-RISK',
      'SECRET-NEXT',
      'SECRET-DELIVERY',
      'SECRET-HYPOTHESIS',
      'SECRET-STRUCTURE',
      'SECRET-TAKEAWAY',
      'SECRET-HOWTO',
      'SECRET-STEP-BODY',
      'SECRET-NOTICE',
      'MY PRIVATE JOTTINGS',
    ]) {
      expect(sent, secret).not.toContain(secret);
    }
  });

  it('asks for no rating of its own: the number the member sees is worked out in code', () => {
    const schema = JSON.stringify(deliveryRequest(FULL_SOLUTION, state).schema);
    expect(schema).not.toContain('overall');
    expect(JSON.parse(schema).required).toEqual(['summary', 'dimensions', 'notes']);
  });

  it('says plainly which parts are too short to judge', () => {
    const sent = JSON.stringify(deliveryRequest(FULL_SOLUTION, state));
    expect(sent).toContain(`under ${MIN_WORDS} words: write no note on this part`); // the three-word framework
    expect(sent).toContain('long enough to judge'); // the discussion
  });

  it('teaches rather than marks in learning mode, and leaves the clock out of it', () => {
    const learning = deliveryRequest(FULL_SOLUTION, stateOf({ says: [{ stage: 'exhibits', text: LONG }], mode: 'learning' }));
    expect(learning.system).toContain('not for grading');
    expect(JSON.stringify(learning)).not.toContain('How long each part took');
    expect(JSON.stringify(deliveryRequest(FULL_SOLUTION, state))).toContain('How long each part took');
  });

  it('tells the model, in both registers, what it is judging and what it may never do', () => {
    const graded = deliveryRequest(FULL_SOLUTION, state).system;
    const learning = deliveryRequest(FULL_SOLUTION, stateOf({ says: [{ stage: 'exhibits', text: LONG }], mode: 'learning' })).system;
    for (const system of [graded, learning]) {
      expect(system).toContain('never whether it was right');
      expect(system).toContain('a wrong answer said well earns its good note');
      expect(system).toContain('no note ever states what the right answer was');
      expect(system).toContain('told to write more for the sake of writing more');
      expect(system).toContain('not told to be shorter');
      for (const key of DELIVERY_DIMENSIONS) expect(system, key).toContain(key);
    }
    expect(graded).toContain('3 is a solid, acceptable delivery');
    expect(learning).toContain('Do not rate anything');
  });

  it('calls the middle part the discussion on a case that hands over no exhibit', () => {
    const talked = stateOf({ says: [{ stage: 'exhibits', text: LONG }], exhibits: 0 });
    const sent = JSON.stringify(deliveryRequest(FULL_SOLUTION, talked));
    expect(sent).toContain('[Discussion]');
    expect(sent).not.toContain('Exhibits and discussion');
  });

  it('leaves out a part the member never wrote in', () => {
    const sent = JSON.stringify(deliveryRequest(FULL_SOLUTION, stateOf({ handed: [{ kind: 'recommendation', text: LONG }] })));
    expect(sent).toContain('[Recommendation]');
    expect(sent).not.toContain('[Brainstorm]');
  });
});

describe('what is kept of what the model sends back', () => {
  const state = stateOf({
    says: [{ stage: 'exhibits', text: LONG }],
    handed: [
      { kind: 'framework', text: `Three buckets here. ${LONG}` },
      { kind: 'recommendation', text: `Do not build it. ${LONG}` },
      { kind: 'brainstorm', text: 'Weddings' },
    ],
  });
  const QUOTE = 'the number that decides this case';
  const dim = (key: string, rating: number, evidence = QUOTE) => ({ key, rating, evidence });
  const note = (surface: string, dimension: string, over: Record<string, unknown> = {}) => ({
    surface,
    dimension,
    note: 'Lead with the answer.',
    evidence: QUOTE,
    ...over,
  });
  const parse = (body: Record<string, unknown>, st: SessionState = state) =>
    parseDelivery(JSON.stringify({ summary: 'You came across clearly.', dimensions: [], notes: [], ...body }), st);

  it('keeps a rating whose quote is really theirs, whatever its spacing and capitals', () => {
    const d = parse({ dimensions: [dim('tight', 4, 'The Number  That DECIDES this case')] })!;
    expect(d.dimensions.tight).toMatchObject({ rating: 4 });
    expect(d.rating).toBe(4);
  });

  it('works the rating out itself, and ignores one the model sends anyway', () => {
    const d = parse({ rating: 1, dimensions: [dim('tight', 4), dim('so_what', 5)] })!;
    expect(d.rating).toBe(5); // (4 + 5) / 2, rounded
    expect(deliveryRating([4, 5], 2)).toBe(5);
    expect(deliveryRating([3, 4], 2)).toBe(4);
  });

  it('drops a rating whose quote the member never wrote, and the whole rating when most of them go', () => {
    const d = parse({
      dimensions: [dim('tight', 5, 'a quote the student never wrote'), dim('so_what', 5, 'another invention'), dim('answer_first', 4)],
    })!;
    expect(d.dimensions.tight).toEqual({ rating: null, evidence: '' });
    expect(d.dimensions.answer_first).toMatchObject({ rating: 4 });
    expect(d.rating).toBeNull(); // one grounded of three claimed is not a majority
  });

  it('gives no rating at all when the model claims none', () => {
    expect(parse({ dimensions: [dim('tight', 0), dim('so_what', 0)] })!.rating).toBeNull();
    expect(deliveryRating([], 0)).toBeNull();
  });

  it('drops a note whose quote is invented, and leaves everything else as it was', () => {
    const d = parse({
      notes: [note('discussion', 'tight', { evidence: 'words the student never typed' }), note('framework', 'signposted')],
    })!;
    expect(d.notes).toHaveLength(1);
    expect(d.notes[0]).toMatchObject({ surface: 'framework', dimension: 'signposted' });
    expect(d.summary).toBe('You came across clearly.');
  });

  it('keeps at most four notes, at most one per part, in the order they came', () => {
    const d = parse({
      notes: [
        note('framework', 'answer_first', { note: 'first' }),
        note('framework', 'tight', { note: 'second, same part' }),
        note('discussion', 'tight', { note: 'third' }),
        note('recommendation', 'so_what', { note: 'fourth' }),
        note('prompt', 'tight', { note: 'fifth' }),
        note('brainstorm', 'tight', { note: 'sixth' }),
      ],
    })!;
    expect(d.notes.map((n) => n.surface)).toEqual(['framework', 'discussion', 'recommendation']);
    expect(d.notes[0].note).toBe('first');
  });

  it('writes no note on a part the member barely wrote in', () => {
    const short = stateOf({ says: [{ stage: 'prompt', text: 'Who pays?' }, { stage: 'exhibits', text: LONG }] });
    const d = parse({ notes: [note('prompt', 'tight', { evidence: 'Who pays?' }), note('discussion', 'tight')] }, short)!;
    expect(d.notes.map((n) => n.surface)).toEqual(['discussion']);
  });

  it('drops a part or a dimension it does not know', () => {
    const d = parse({
      dimensions: [dim('charisma', 5), dim('tight', 4)],
      notes: [note('smalltalk', 'tight'), note('framework', 'charisma'), note('framework', 'tight')],
    })!;
    expect(Object.keys(d.dimensions)).toEqual([...DELIVERY_DIMENSIONS]);
    expect(d.notes.map((n) => n.surface)).toEqual(['framework']);
  });

  it('rates nothing in learning mode, whatever the model sends', () => {
    const learning = stateOf({ says: [{ stage: 'exhibits', text: LONG }], mode: 'learning' });
    const d = parse({ dimensions: [dim('tight', 4), dim('so_what', 5)], notes: [note('discussion', 'tight')] }, learning)!;
    expect(d.rating).toBeNull();
    for (const key of DELIVERY_DIMENSIONS) expect(d.dimensions[key].rating).toBeNull();
    expect(d.notes).toHaveLength(1); // the words still come through
    expect(d.summary).toBe('You came across clearly.');
  });

  it('refuses an answer that is not JSON, and one with nothing in it', () => {
    expect(parseDelivery('nope', state)).toBeNull();
    expect(parseDelivery('{}', state)).toBeNull();
    expect(parse({ summary: '', notes: [] })).toBeNull();
  });

  it('has an empty shape for a case with no delivery strand at all', () => {
    const empty = emptyDelivery();
    expect(empty).toMatchObject({ rating: null, summary: '', notes: [] });
    for (const key of DELIVERY_DIMENSIONS) expect(empty.dimensions[key]).toEqual({ rating: null, evidence: '' });
  });
});
