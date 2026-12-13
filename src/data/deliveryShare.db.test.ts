// @vitest-environment node
//
// The live case writes how you said it into `cases.skills.delivery` (issue #257). That column is the one place a rating can be added
// without a migration, which is only safe because the two projection helpers publish the eight MCG skills BY NAME:
// `public._skill_scores` and `public._feedback` (current definitions in 20261021120000_public_directory.sql, which `create or replace`
// the ones in 20261020120000 — reading the older file and stopping there says delivery leaks).
//
// This is the guard that makes a later widening of either helper fail red instead of putting one member's delivery score in front of
// another. It is attacked from the three positions there are, against the real migrations in an in-process Postgres: another verified
// member, a visitor holding the member's link, and a caller with no account at all.
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ALICE, BOB, as, createDb, fails as failsOn, resetData } from '../test/pg';

let db: PGlite;
const fails = (sql: string, params: unknown[] = []) => failsOn(db, sql, params);

beforeAll(async () => {
  db = await createDb();
});
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await resetData(db);
});

type Row = Record<string, unknown>;

/** The eight of the log, and the ninth thing that is not one of them. */
const SKILLS = {
  framework: { rating: 4, feedback: 'Clear tree' },
  quant: { rating: 2, feedback: 'Slow on math' },
  delivery: { rating: 5, feedback: 'You led with the answer every time. DELIVERY-SECRET' },
};

/** The columns a member is granted on shared_cases. */
const MEMBER_SHARED = 'share_id, owner_id, case_date, title, source, case_type, industry, overall, skill_scores, feedback, improvement_area, notes';

async function member(uid: string, name: string) {
  await as(db, 'authenticated', uid);
  await db.query(
    `insert into public.profiles (user_id, display_name, listed, public_profile, public_link_only,
                                  share_cases, share_overall, share_skills, share_feedback, share_improvement, share_notes)
     values ($1, $2, true, true, true, true, true, true, true, true, true)`,
    [uid, name],
  );
}

async function addCase(uid: string, title: string) {
  await as(db, 'authenticated', uid);
  await db.query(
    `insert into public.cases (title, case_type, industry, overall, overall_feedback, skills, improvement_area)
     values ($1, 'Profitability', 'Technology / SaaS', 4, 'You found the main issue.', $2::jsonb, 'framework')`,
    [title, JSON.stringify(SKILLS)],
  );
}

const asMember = async (uid: string, sql: string, params: unknown[] = []): Promise<Row[]> => {
  await as(db, 'authenticated', uid);
  return (await db.query<Row>(sql, params)).rows;
};

const casesByLink = async (id: string): Promise<Row[]> => {
  await as(db, 'anon');
  return (await db.query<Row>('select * from public.public_person_cases($1)', [id])).rows;
};

describe('a delivery rating in a shared case', () => {
  beforeEach(async () => {
    await member(ALICE, 'Alice');
    await addCase(ALICE, 'Airline profitability');
  });

  it('is kept for the member who earned it', async () => {
    const rows = await asMember(ALICE, 'select skills from public.cases where user_id = $1', [ALICE]);
    expect((rows[0].skills as Record<string, unknown>).delivery).toEqual({ rating: 5, feedback: 'You led with the answer every time. DELIVERY-SECRET' });
  });

  it('never reaches another member: not in the scores, not in the feedback', async () => {
    const rows = await asMember(BOB, `select ${MEMBER_SHARED} from public.shared_cases where owner_id = $1`, [ALICE]);
    expect(rows).toHaveLength(1);
    expect(rows[0].skill_scores).toEqual({ framework: 4, quant: 2 });
    expect(rows[0].feedback).toEqual({ overall: 'You found the main issue.', skills: { framework: 'Clear tree', quant: 'Slow on math' } });
    expect(JSON.stringify(rows[0])).not.toContain('delivery');
    expect(JSON.stringify(rows[0])).not.toContain('DELIVERY-SECRET');
  });

  it('never reaches a visitor holding the link', async () => {
    const rows = await casesByLink(ALICE);
    expect(rows).toHaveLength(1);
    expect(rows[0].skill_scores).toEqual({ framework: 4, quant: 2 });
    expect(JSON.stringify(rows[0])).not.toContain('delivery');
    expect(JSON.stringify(rows[0])).not.toContain('DELIVERY-SECRET');
  });

  it('is not even in the rows a projection keeps, so no later grant can release it', async () => {
    await as(db, 'postgres');
    const shared = (await db.query<Row>('select skill_scores, feedback from public.shared_cases where owner_id = $1', [ALICE])).rows;
    const pub = (await db.query<Row>('select skill_scores from public.public_shared_cases where owner_id = $1', [ALICE])).rows;
    expect(JSON.stringify(shared)).not.toContain('delivery');
    expect(JSON.stringify(pub)).not.toContain('delivery');
  });

  it('is nothing a caller with no account can reach, by any of the ways in', async () => {
    await as(db, 'anon');
    expect(await fails('select skill_scores from public.shared_cases')).toMatch(/permission denied/);
    expect(await fails('select skill_scores from public.public_shared_cases')).toMatch(/permission denied/);
    expect(await fails('select skills from public.cases')).toMatch(/permission denied/);
    // The only way in is the member's own link, and it carries the eight.
    expect(JSON.stringify(await casesByLink(ALICE))).not.toContain('delivery');
  });

  it('follows the case out of sight when the member turns a switch off', async () => {
    await as(db, 'authenticated', ALICE);
    await db.query(`update public.cases set share_mode = 'private' where user_id = $1`, [ALICE]);
    expect(await asMember(BOB, 'select share_id from public.shared_cases where owner_id = $1', [ALICE])).toEqual([]);
    expect(await casesByLink(ALICE)).toEqual([]);
  });
});

describe('the two helpers that decide it', () => {
  const ANY = JSON.stringify({ ...SKILLS, behavioral1: { rating: 3, feedback: 'n/a' }, charisma: { rating: 5, feedback: 'Smooth' } });

  it('publishes the eight MCG skills by name and nothing else', async () => {
    await as(db, 'postgres');
    const scores = (await db.query<{ s: Record<string, number> }>('select public._skill_scores($1::jsonb) as s', [ANY])).rows[0].s;
    expect(Object.keys(scores).sort()).toEqual(['behavioral1', 'framework', 'quant']);
  });

  it('publishes written feedback on those eight and nothing else', async () => {
    await as(db, 'postgres');
    const fb = (await db.query<{ f: { skills: Record<string, string> } }>('select public._feedback($1, $2::jsonb) as f', ['Overall note', ANY])).rows[0].f;
    expect(Object.keys(fb.skills).sort()).toEqual(['behavioral1', 'framework', 'quant']);
    expect(JSON.stringify(fb)).not.toContain('DELIVERY-SECRET');
    expect(JSON.stringify(fb)).not.toContain('Smooth');
  });

  it('is callable by no API role at all', async () => {
    await as(db, 'authenticated', BOB);
    expect(await fails('select public._skill_scores($1::jsonb)', [ANY])).toMatch(/permission denied/);
    expect(await fails('select public._feedback($1, $2::jsonb)', ['x', ANY])).toMatch(/permission denied/);
    await as(db, 'anon');
    expect(await fails('select public._skill_scores($1::jsonb)', [ANY])).toMatch(/permission denied/);
  });
});
