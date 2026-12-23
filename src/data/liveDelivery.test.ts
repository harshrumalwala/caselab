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
  groundedSpan,
  indexWriting,
  measureSurface,
  hasWritingToJudge,
  memberWriting,
  parseDelivery,
  writingBySurface,
  writingPieces,
  type Delivery,
  type SurfaceFacts,
} from '../../supabase/functions/_shared/liveDelivery';
import { endFrameworkStage, moveOn, newSession, norm, ready, saveDraft, settle, submit, userSays, type ActionResult, type LiveMode, type SessionState } from '../../supabase/functions/_shared/liveCase';

type Said = { stage: string; text: string; from?: 'user' | 'coach'; voice?: true };
type Handed = { kind: string; text: string };

function stateOf(opts: { says?: Said[]; handed?: Handed[]; scratchpad?: string; mode?: LiveMode; exhibits?: number } = {}): SessionState {
  const beats = Array.from({ length: opts.exhibits ?? 2 }, () => ({ kind: 'exhibit' }));
  return {
    mode: opts.mode ?? 'practice',
    messages: (opts.says ?? []).map((m, id) => ({ id, at: 0, from: m.from ?? 'user', stage: m.stage, kind: 'text', text: m.text, ...(m.voice ? { voice: true } : {}) })),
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

// ---------------------------------------------------------------------------------------------------------------------------
// The quote the member reads is their own words (issue #259)
// ---------------------------------------------------------------------------------------------------------------------------
// The fixture is the real failure: the first run of this strand against the deployed function came back with a stray `}` on the end
// of all four dimension quotes and on none of the three note quotes. The writing below is the candidate's own prose, written by hand
// for that run; nothing of the case itself is here.

const PILOT_WRITING = {
  prompt:
    "I'd like to check three things before I structure this. First, on the profit measure: when you say profit has barely moved, is that absolute gross profit dollars, or margin as a percentage of sales? Second, on scope: is the client's goal purely to restore profitability, or is there a target return on invested capital they need to hit? Third, on the store base: of the 400 stores, how many were opened in the last five years, and are the new ones company-owned or franchised?",
  discussion:
    'This isolates the problem entirely to the suburban stores. The 100 new urban stores earn 50 million on 200 million of revenue, a 25 percent margin, identical to the original 200. So urban expansion worked. The 100 new suburban stores take 100 million of revenue and lose 50 million, so they are running at minus 50 percent margin. They are half the revenue per store of urban and they are loss-making outright. Without them the chain would be earning 150 million instead of 100. The suburban stores are not diluting the average, they are destroying 50 million of profit a year.',
  brainstorm:
    "So there are a lot of different ways you could think about slicing the new shops and I think it probably depends a bit on what data is available but one thing that comes to mind is that you could look at them geographically, so like urban versus suburban versus rural, and obviously within urban there might be differences between a dense downtown location and somewhere more residential, and then there's also the question of what kind of site it is physically, like is it a standalone store with its own building or is it inside something else like a mall or an airport or a university campus, which also probably affects the rent quite a lot and the foot traffic too, and then separately from all of that you could think about when they opened because the ones opened in 2022 have had more time to mature than the ones opened in 2025 and stores usually take a while to build up a customer base, and I suppose also you could segment by what the competitive situation looks like nearby, whether there's another coffee chain on the same street, and format matters too, like whether it has a drive-through, which I think might actually be the biggest one because drive-through changes the whole economics.",
  recommendation:
    'When we started I thought the issue might be cost inflation or pricing, and we looked at the overall numbers first. Revenue had grown from 400 million to 700 million while profit stayed at 100 million, which told us something was wrong with the newer stores rather than the business as a whole. Then we broke the store base apart and found that the 100 new urban stores were performing at a 25 percent margin, exactly in line with the original 200, so the urban expansion was not the problem at all. The suburban stores were a different story: 100 million of revenue and a 50 million loss. We also talked about how you would want to test those stores individually against the 20 percent ROIC target rather than as a block, and separate the costs that genuinely disappear when you close a site from the ones that follow you anyway. Taking all of that together, and bearing in mind the capital tied up in those sites is dragging the denominator of ROIC down as well, my recommendation is that Boothbucks should exit the loss-making suburban stores and redirect that capital into urban openings.',
};

const pilotState = (): SessionState =>
  stateOf({
    says: [
      { stage: 'prompt', text: PILOT_WRITING.prompt },
      { stage: 'exhibits', text: PILOT_WRITING.discussion },
    ],
    handed: [
      { kind: 'brainstorm', text: PILOT_WRITING.brainstorm },
      { kind: 'recommendation', text: PILOT_WRITING.recommendation },
    ],
  });

/** What the deployed function's second call actually sent back, brace for brace. */
const PILOT_REPLY = {
  summary:
    'You sounded structured early on, with numbered clarifying questions and a clear framework, and your discussion work was crisp and tied to the client. Your brainstorm was one unbroken sentence, and your recommendation buried the answer in a recap of the case.',
  dimensions: [
    {
      key: 'answer_first',
      rating: 2,
      evidence: 'When we started I thought the issue might be cost inflation or pricing, and we looked at the overall numbers first.}',
    },
    { key: 'tight', rating: 3, evidence: 'This isolates the problem entirely to the suburban stores.}' },
    { key: 'signposted', rating: 3, evidence: "I'd like to check three things before I structure this. First, on the profit measure:}" },
    { key: 'so_what', rating: 4, evidence: 'The suburban stores are not diluting the average, they are destroying 50 million of profit a year.}' },
  ],
  notes: [
    {
      surface: 'recommendation',
      dimension: 'answer_first',
      note: 'Your answer comes in the last sentence, after a recap of the whole case. Open with the recommendation, then give the two or three reasons behind it.',
      evidence: 'my recommendation is that Boothbucks should exit the loss-making suburban stores and redirect that capital into urban openings.',
    },
    {
      surface: 'brainstorm',
      dimension: 'signposted',
      note: 'This is one 215-word sentence with no count and no order. Say how many ways you will slice the stores, then number them.',
      evidence:
        'So there are a lot of different ways you could think about slicing the new shops and I think it probably depends a bit on what data is available',
    },
    {
      surface: 'discussion',
      dimension: 'so_what',
      note: 'You turn the numbers into a client consequence each time. Keep doing that. Here the stakes are stated in dollars.',
      evidence: 'Without them the chain would be earning 150 million instead of 100.',
    },
  ],
};

const quotesOf = (d: Delivery): string[] =>
  [...DELIVERY_DIMENSIONS.map((k) => d.dimensions[k].evidence), ...d.notes.map((n) => n.evidence)].filter(Boolean);

const onlyDimension = (key: string, rate: number, evidence: string, state: SessionState): Delivery =>
  parseDelivery(JSON.stringify({ summary: 'You came across clearly.', dimensions: [{ key, rating: rate, evidence }], notes: [] }), state)!;

describe('the quote a member reads is cut out of their own writing', () => {
  it('keeps the rating the real run gave, and hands back the sentence without the brace the model added', () => {
    const state = pilotState();
    const d = parseDelivery(JSON.stringify(PILOT_REPLY), state)!;
    expect(d.dimensions.answer_first).toEqual({
      rating: 2,
      evidence: 'When we started I thought the issue might be cost inflation or pricing, and we looked at the overall numbers first.',
    });
    expect(d.dimensions.tight).toEqual({ rating: 3, evidence: 'This isolates the problem entirely to the suburban stores.' });
    expect(d.dimensions.signposted.rating).toBe(3);
    expect(d.dimensions.so_what.rating).toBe(4);
    expect(d.rating).toBe(3);
    expect(quotesOf(d).join(' ')).not.toContain('}');
  });

  it('stores, on every dimension and every note, an exact substring of what the member wrote', () => {
    const state = pilotState();
    const d = parseDelivery(JSON.stringify(PILOT_REPLY), state)!;
    const theirs = memberWriting(state);
    expect(quotesOf(d)).toHaveLength(7);
    for (const quote of quotesOf(d)) expect(theirs, quote).toContain(quote);
    expect(d.notes).toHaveLength(3);
  });

  const mangled: Array<[string, string, string]> = [
    [
      'a brace the model appended',
      'This isolates the problem entirely to the suburban stores.}',
      'This isolates the problem entirely to the suburban stores.',
    ],
    [
      'a curly quote where the member typed a straight one',
      'I’d like to check three things before I structure this',
      "I'd like to check three things before I structure this",
    ],
    [
      'an ellipsis the model trailed off with',
      'The suburban stores are not diluting the average…',
      'The suburban stores are not diluting the average',
    ],
    ['a difference of case', 'WITHOUT THEM THE CHAIN WOULD BE EARNING 150 MILLION', 'Without them the chain would be earning 150 million'],
    ['a re-punctuation of their sentence', 'So, urban expansion worked!', 'So urban expansion worked'],
  ];

  it.each(mangled)("keeps the rating and stores the member's own span through %s", (_what, sent, stored) => {
    const state = pilotState();
    const d = onlyDimension('tight', 4, sent, state);
    expect(d.dimensions.tight).toEqual({ rating: 4, evidence: stored });
    expect(memberWriting(state)).toContain(stored);
    expect(d.rating).toBe(4);
  });

  it('still drops a quote the member never wrote, rating and all', () => {
    const state = pilotState();
    const d = parseDelivery(
      JSON.stringify({
        summary: 'You came across clearly.',
        dimensions: [{ key: 'tight', rating: 5, evidence: 'the suburban stores were the best thing about the chain' }],
        notes: [{ surface: 'brainstorm', dimension: 'tight', note: 'Number your ideas.', evidence: 'you listed them one by one and numbered each' }],
      }),
      state,
    )!;
    expect(d.dimensions.tight).toEqual({ rating: null, evidence: '' });
    expect(d.notes).toEqual([]);
    expect(d.rating).toBeNull();
  });

  it('refuses a span that runs out of one thing the member wrote and into the next', () => {
    const state = stateOf({
      handed: [
        { kind: 'brainstorm', text: 'Weddings, conferences and away-days' },
        { kind: 'recommendation', text: 'Close the suburban shops now' },
      ],
    });
    const straddling = 'away-days Close the suburban';
    // The pieces are joined with a newline, which `norm` turns into a space, so a check over the whole text would have allowed this.
    expect(norm(memberWriting(state))).toContain(norm(straddling));
    expect(groundedSpan(straddling, writingPieces(state))).toBeNull();
    expect(onlyDimension('tight', 5, straddling, state).dimensions.tight).toEqual({ rating: null, evidence: '' });
  });

  it('cuts the span to 160 characters, leaves no whitespace on either end, and is still exactly their text', () => {
    const spaced = Array.from({ length: 40 }, (_, i) => 'word' + i).join('   ');
    const state = stateOf({ handed: [{ kind: 'recommendation', text: spaced }] });
    const stored = groundedSpan(spaced, writingPieces(state))!;
    expect(stored.length).toBeLessThanOrEqual(160);
    expect(stored.length).toBeGreaterThan(140);
    expect(stored).toBe(stored.trim());
    expect(spaced).toContain(stored);
    expect(stored).toContain('   '); // their spacing, not the model's tidied copy of it
  });

  it('keeps the floor: a quote under six characters is not evidence, however real it is', () => {
    const state = pilotState();
    expect(groundedSpan('urban', writingPieces(state))).toBeNull(); // five characters, and in their writing
    expect(groundedSpan('urban ', writingPieces(state))).toBe('urban');
  });

  it('changes nothing about a response whose quotes are already verbatim', () => {
    const state = pilotState();
    const verbatim = {
      ...PILOT_REPLY,
      dimensions: PILOT_REPLY.dimensions.map((d) => ({ ...d, evidence: d.evidence.replace(/\}$/, '') })),
    };
    const clean = parseDelivery(JSON.stringify(verbatim), state)!;
    const braced = parseDelivery(JSON.stringify(PILOT_REPLY), state)!;
    expect(DELIVERY_DIMENSIONS.map((k) => clean.dimensions[k].rating)).toEqual([2, 3, 3, 4]);
    expect(clean.rating).toBe(3);
    expect(clean).toEqual(braced); // the brace changed nothing but the words the member reads
    // Every quote still says the same thing, word for word, whichever way the model punctuated its copy.
    for (const d of verbatim.dimensions) {
      const stored = clean.dimensions[d.key as (typeof DELIVERY_DIMENSIONS)[number]].evidence;
      expect(memberWriting(state)).toContain(stored);
      expect(norm(stored)).toBe(norm(d.evidence));
    }
  });

  it('ends a span on the last word of the quote, not on the punctuation the model wrapped it in', () => {
    const state = pilotState();
    const d = onlyDimension('signposted', 3, "I'd like to check three things before I structure this. First, on the profit measure:", state);
    expect(d.dimensions.signposted.evidence).toBe("I'd like to check three things before I structure this. First, on the profit measure");
    expect(memberWriting(state)).toContain(d.dimensions.signposted.evidence);
  });

  it('gives a clarifying question back with its question mark, whether or not the model quoted one', () => {
    const state = pilotState();
    const asked = 'is that absolute gross profit dollars, or margin as a percentage of sales';
    expect(onlyDimension('signposted', 3, asked, state).dimensions.signposted.evidence).toBe(asked + '?');
    expect(onlyDimension('signposted', 3, asked + '?', state).dimensions.signposted.evidence).toBe(asked + '?');
    expect(memberWriting(state)).toContain(asked + '?');
  });

  it('carries a question mark and an exclamation mark off the end of a span, and nothing else', () => {
    expect(groundedSpan('are we sure about that', ['Are we sure about that?! Here is why.'])).toBe('Are we sure about that?!');
    expect(groundedSpan('of the 400 stores', ['of the 400 stores, how many are new?'])).toBe('of the 400 stores');
    expect(groundedSpan('the suburban ones', ['(the suburban ones) lose money'])).toBe('the suburban ones');
  });

  it('indexes the writing exactly as `norm` reads it, so the map and the gate cannot drift apart', () => {
    const samples = [
      '',
      '   ',
      'plain words',
      "I'd like to check three things — first, on the profit measure: 25% of $1.5m.",
      'CAPS and MiXeD CaSe',
      'smart “quotes”, an ellipsis… and an em-dash—here',
      'accents: café, naïve, Æthel, ß, İstanbul',
      'line\nbreaks\tand\ttabs',
      'emoji 🙂 and surrogates',
      '...leading dots and trailing dots...',
      '%%% $$$ ... 123',
      PILOT_WRITING.prompt,
      PILOT_WRITING.brainstorm,
    ];
    for (const s of samples) expect(indexWriting(s).text, s).toBe(norm(s));
  });

  it('matches on the normalised text and renders the raw text, never the other way round', () => {
    const pieces = ['Close the suburban shops: they lose 50 million a year.'];
    expect(groundedSpan('close   the SUBURBAN shops', pieces)).toBe('Close the suburban shops');
    expect(groundedSpan('close the urban shops', pieces)).toBeNull();
  });
});

// `norm` keeps `.`, `%` and `$`, so a quote the model rounded off with one of them carried a character the member's writing did
// not: the match failed and the dimension rating went with it, and through `deliveryRating` the rating for the whole case could go
// too (issue #264). A trailing comma or question mark always matched, so which mark the model reached for decided whether the
// member kept a rating. The quote is now trimmed at its ends and tried again. The member's writing is never touched.
describe('a mark the model puts on the end of a quote no longer costs the rating', () => {
  /** A fragment of the member's discussion. They carried on ' and they are loss-making outright', so they wrote no full stop here. */
  const FRAGMENT = 'They are half the revenue per store of urban';
  const note = (evidence: string) => ({ surface: 'discussion', dimension: 'tight', note: 'Say what it means for the client.', evidence });

  it('keeps the dimension rating when the model ends the fragment with a full stop, and stores the fragment', () => {
    const state = pilotState();
    const d = onlyDimension('tight', 4, FRAGMENT + '.', state);
    expect(d.dimensions.tight).toEqual({ rating: 4, evidence: FRAGMENT });
    expect(memberWriting(state)).toContain(d.dimensions.tight.evidence); // their own span, not the model's copy of it
    expect(d.rating).toBe(4); // the rating for the whole case stands on that one, and used to go down with it
  });

  it('keeps a note on the same quote, so both halves of the strand get it', () => {
    const state = pilotState();
    const sent = (evidence: string) =>
      parseDelivery(JSON.stringify({ summary: 'You came across clearly.', dimensions: [], notes: [note(evidence)] }), state)!;
    expect(sent(FRAGMENT + '.').notes).toEqual([note(FRAGMENT)]);
    expect(sent('They are half the revenue per shop of urban.').notes).toEqual([]); // one word changed, and it is gone again
  });

  it("refuses a quote whose words are not the member's, full stop or no full stop, and keeps one that is", () => {
    const state = pilotState();
    expect(onlyDimension('tight', 4, FRAGMENT + '.', state).dimensions.tight.rating).toBe(4); // the control: here the trim bites
    const notTheirs: Array<[string, string]> = [
      ['a changed word', 'They are half the revenue per shop of urban.'],
      ['a dropped word', 'They are half the revenue per of urban.'],
      ['a changed word order', 'They are half the revenue of urban per store.'],
      ['words they never wrote at all', 'The suburban stores were the best thing about the chain.'],
    ];
    for (const [what, evidence] of notTheirs) {
      const d = onlyDimension('tight', 4, evidence, state);
      expect(d.dimensions.tight, what).toEqual({ rating: null, evidence: '' });
      expect(d.rating, what).toBeNull();
    }
    // The same four without the full stop, so it is the words doing the refusing and not the punctuation.
    for (const [what, evidence] of notTheirs) expect(onlyDimension('tight', 4, evidence.slice(0, -1), state).dimensions.tight.rating, what).toBeNull();
    // And a quote that is nothing but the characters the trim takes off: there is no word or figure left to stand on.
    expect(onlyDimension('tight', 4, '......', state).dimensions.tight).toEqual({ rating: null, evidence: '' });
  });

  it('takes the mark off the ends of a quote and never out of the middle', () => {
    const pieces = ['Off-peak is 40% of the week and we lose $5m a year at a margin of 3.5 points'];
    expect(groundedSpan('Off-peak is 40%.', pieces)).toBe('Off-peak is 40%'); // the model's full stop goes, the member's % stays
    expect(groundedSpan('$5m a year.', pieces)).toBe('$5m a year');
    expect(groundedSpan('.we lose $5m a year', pieces)).toBe('we lose $5m a year');
    expect(groundedSpan('a margin of 3.5 points...', pieces)).toBe('a margin of 3.5 points');
    expect(groundedSpan('a margin of 35 points', pieces)).toBeNull(); // 3.5 is not 35
    expect(groundedSpan('of the week and we lose 5m', pieces)).toBeNull(); // the `$` is in the middle, and it is theirs
  });
});

/**
 * A message the member spoke is not writing (issue #272). This strand measures punctuation and sentence length and quotes the member
 * word for word, and a transcript is neither their punctuation nor their words: spoken pieces are left out of the request, which is
 * what makes a quote on one impossible rather than something to catch afterwards.
 */
describe('a case the member spoke part of', () => {
  const SPOKEN = 'so um the off peak occupancy is the thing that decides this case and it is well below what the owners need here';
  const spokenCase = () =>
    stateOf({
      says: [
        { stage: 'prompt', text: 'Who pays for the rooms?' },
        { stage: 'exhibits', text: SPOKEN, voice: true },
        { stage: 'exhibits', text: `Typed afterwards: ${LONG}` },
      ],
      handed: [{ kind: 'recommendation', text: `Do not build it yet. ${LONG}` }],
    });

  it('leaves what was spoken out of the writing, and keeps everything typed', () => {
    const w = writingBySurface(spokenCase());
    expect(w.prompt).toEqual(['Who pays for the rooms?']);
    expect(w.discussion).toEqual([`Typed afterwards: ${LONG}`]);
    expect(w.recommendation).toEqual([`Do not build it yet. ${LONG}`]);
    expect(writingPieces(spokenCase()).join(' ')).not.toContain('so um');
    expect(memberWriting(spokenCase())).not.toContain(SPOKEN);
  });

  it('treats a session saved before any of this as typed', () => {
    const old = stateOf({ says: [{ stage: 'exhibits', text: 'Off-peak is 31 percent' }] });
    expect(old.messages[0].voice).toBeUndefined();
    expect(writingBySurface(old).discussion).toEqual(['Off-peak is 31 percent']);
    expect(hasWritingToJudge(old)).toBe(true);
  });

  it('never sends a spoken word to the judge, and measures nothing off one', () => {
    const state = stateOf({ says: [{ stage: 'exhibits', text: SPOKEN, voice: true }, { stage: 'prompt', text: `Who pays? ${LONG}` }] });
    const request = JSON.stringify(deliveryRequest(FULL_SOLUTION, state));
    expect(request).not.toContain('so um');
    expect(request).not.toContain('off peak occupancy is the thing');
    expect(request).toContain('Who pays?');
    const facts = new Map(deliveryFacts(state).map((f) => [f.surface, f]));
    expect(facts.get('discussion')).toMatchObject({ words: 0, sentences: 0, longestSentence: 0, runUpOpener: false, longEnough: false });
  });

  it('keeps no rating, note or quote that stands on something the member spoke', () => {
    const state = stateOf({
      says: [
        { stage: 'exhibits', text: SPOKEN, voice: true },
        { stage: 'prompt', text: `Who pays for the rooms? ${LONG}` },
      ],
    });
    const answer = JSON.stringify({
      summary: 'You rambled.',
      dimensions: [
        { key: 'tight', rating: 2, evidence: 'so um the off peak occupancy' },
        { key: 'answer_first', rating: 2, evidence: 'it is well below what the owners need' },
      ],
      notes: [
        { surface: 'discussion', dimension: 'tight', note: 'Shorter sentences.', evidence: 'so um the off peak occupancy' },
        { surface: 'prompt', dimension: 'so_what', note: 'Good question.', evidence: 'Who pays for the rooms?' },
      ],
    });
    const delivery = parseDelivery(answer, state)!;
    expect(JSON.stringify(delivery)).not.toContain('so um');
    expect(JSON.stringify(delivery)).not.toContain('off peak occupancy');
    expect(delivery.dimensions.tight).toEqual({ rating: null, evidence: '' });
    expect(delivery.dimensions.answer_first).toEqual({ rating: null, evidence: '' });
    expect(delivery.rating).toBeNull(); // nothing the model claimed held up, so there is no mark
    expect(delivery.notes.map((n) => n.surface)).toEqual(['prompt']); // only the part they typed
  });

  it('has nothing to judge when every judged word was spoken', () => {
    const allSpoken = stateOf({ says: [{ stage: 'prompt', text: 'Who pays for the rooms?', voice: true }, { stage: 'exhibits', text: SPOKEN, voice: true }] });
    expect(hasWritingToJudge(allSpoken)).toBe(false);
    expect(writingPieces(allSpoken)).toEqual([]);
    expect(hasWritingToJudge(stateOf({ says: [{ stage: 'exhibits', text: SPOKEN, voice: true }], handed: [{ kind: 'framework', text: 'Demand, supply, cost' }] }))).toBe(true);
  });
});

/**
 * A hand-in the member spoke is not writing either (issue #274): the framework, the direction, the brainstorm and the recommendation,
 * however they reached the case. These states are made by the engine itself, not by hand, so the direction comes in the way it really
 * does — a message that is also added to the one `direction` submission — and the brainstorm is taken by the clock.
 */
describe('a case whose hand-ins the member spoke', () => {
  const T0 = Date.parse('2026-11-12T15:00:00Z');
  const at = (s: number) => T0 + s * 1000;
  const ok = (r: ActionResult): SessionState => {
    if (!r.ok) throw new Error(r.reason);
    return r.state;
  };
  const FRAMEWORK = 'so um demand and then supply and then the cost side of it all';
  const DIRECTION = 'so um I guess I would start with demand because that is the big one';
  const BRAINSTORM = 'so um price and volume and maybe the mix of rooms and new channels';
  const RECOMMENDATION = 'so um I think they should not build it yet because off peak is too low';
  const TYPED_RECOMMENDATION = `Do not build it yet. ${LONG}`;

  /**
   * Every piece spoken, each by a different road: the framework saved as a spoken draft and handed in without the flag (a refresh in
   * between), the direction sent as a spoken message, the brainstorm a spoken draft the clock took, and the recommendation handed in
   * with the flag. `typedRecommendation` types the last one instead.
   */
  const play = (typedRecommendation = false) => {
    let s = newSession({ beats: [{ kind: 'exhibit', index: 0 }], hasBrainstorm: true, brainstormTopic: 'ways to grow' }, T0, 'Prompt text');
    s = ok(ready(s, at(10)));
    s = ok(ready(s, at(20)));
    s = saveDraft(s, 'framework', FRAMEWORK, at(30), true);
    s = ok(submit(s, FRAMEWORK, at(40)));
    s = ok(userSays(s, DIRECTION, at(50), true));
    s = endFrameworkStage(s, at(60));
    s = ok(userSays(s, 'so um the off peak number is low', at(70), true));
    s = ok(moveOn(s, at(80)));
    s = ok(ready(s, at(90))); // brainstorm_write from 90s: planned to 180s, 210s at the latest
    s = saveDraft(s, 'brainstorm', BRAINSTORM, at(170), true);
    s = settle(s, at(215)); // taken by the clock at 210s; recommend_think to 240s
    s = settle(s, at(245)); // recommend_write
    s = typedRecommendation ? ok(submit(s, TYPED_RECOMMENDATION, at(260))) : ok(submit(s, RECOMMENDATION, at(260), true));
    expect(s.stage).toBe('done');
    expect(s.submissions.map((x) => x.kind)).toEqual(['framework', 'direction', 'brainstorm', 'recommendation']);
    return s;
  };

  it('leaves every spoken hand-in out of the writing, the direction included', () => {
    const s = play();
    expect(s.submissions.every((x) => x.voice)).toBe(true);
    expect(writingBySurface(s)).toEqual({ prompt: [], framework: [], discussion: [], brainstorm: [], recommendation: [] });
    expect(memberWriting(s)).toBe('');
  });

  it('has nothing to judge, so the second call is not made', () => {
    expect(hasWritingToJudge(play())).toBe(false);
    expect(hasWritingToJudge(play(true))).toBe(true); // one typed hand-in is enough to be read
  });

  it('sends no spoken word to the judge and measures nothing off one', () => {
    const s = play(true);
    const request = JSON.stringify(deliveryRequest(FULL_SOLUTION, s));
    expect(request).not.toContain('so um');
    for (const spoken of [FRAMEWORK, DIRECTION, BRAINSTORM]) expect(request).not.toContain(spoken.slice(6, 30));
    expect(request).toContain('Do not build it yet.');
    const facts = new Map(deliveryFacts(s).map((f) => [f.surface, f]));
    for (const surface of ['framework', 'brainstorm'] as const) expect(facts.get(surface)).toMatchObject({ words: 0, sentences: 0, longestSentence: 0, runUpOpener: false, longEnough: false });
    expect(facts.get('recommendation')!.words).toBeGreaterThan(0);
  });

  it('keeps no quote, note or rating that stands on a spoken hand-in, and keeps the ones on the typed one', () => {
    const s = play(true);
    const answer = JSON.stringify({
      summary: 'You buried the answer.',
      dimensions: [
        { key: 'answer_first', rating: 2, evidence: 'so um I guess I would start with demand' },
        { key: 'signposted', rating: 2, evidence: 'so um demand and then supply' },
        { key: 'tight', rating: 2, evidence: 'so um price and volume' },
        { key: 'so_what', rating: 4, evidence: 'Do not build it yet.' },
      ],
      notes: [
        { surface: 'framework', dimension: 'signposted', note: 'Number the buckets.', evidence: 'so um demand and then supply' },
        { surface: 'brainstorm', dimension: 'tight', note: 'Group the ideas.', evidence: 'so um price and volume' },
        { surface: 'recommendation', dimension: 'so_what', note: 'Good: the answer came first.', evidence: 'Do not build it yet.' },
      ],
    });
    const delivery = parseDelivery(answer, s)!;
    expect(JSON.stringify(delivery)).not.toContain('so um');
    expect(delivery.dimensions.answer_first).toEqual({ rating: null, evidence: '' });
    expect(delivery.dimensions.signposted).toEqual({ rating: null, evidence: '' });
    expect(delivery.dimensions.tight).toEqual({ rating: null, evidence: '' });
    expect(delivery.dimensions.so_what).toEqual({ rating: 4, evidence: 'Do not build it yet.' });
    expect(delivery.notes.map((n) => n.surface)).toEqual(['recommendation']);
  });

  it('reads a hand-in saved before any of this as typed', () => {
    const old = stateOf({ handed: [{ kind: 'framework', text: 'Demand, supply, cost' }, { kind: 'direction', text: 'Start with demand' }] });
    expect(old.submissions[0]).not.toHaveProperty('voice');
    expect(writingBySurface(old).framework).toEqual(['Demand, supply, cost', 'Start with demand']);
  });
});
