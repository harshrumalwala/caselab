// @vitest-environment node
//
// What the app sends to the live-case function and what the function reads off it (issue #274): the optional `voice` flag on `draft`
// and `submit`, beside the one #272 put on `say`, and every request without it read exactly as before.
import { describe, expect, it } from 'vitest';
import { readAction } from '../../supabase/functions/_shared/liveCaseRequest';
import type { LiveAction, LiveResponse } from '../../supabase/functions/_shared/liveCaseCoach';
import { LiveClient } from './liveCase';

const ID = '0b6f6c1e-8a2b-4c4e-9f00-3a1d2c3b4e5f';

describe('reading a request', () => {
  it('reads voice on a draft, a hand-in and a message', () => {
    expect(readAction({ type: 'draft', sessionId: ID, key: 'brainstorm', text: 'so um price', voice: true })).toEqual({ type: 'draft', sessionId: ID, key: 'brainstorm', text: 'so um price', voice: true });
    expect(readAction({ type: 'submit', sessionId: ID, text: 'so um open it', voice: true })).toEqual({ type: 'submit', sessionId: ID, text: 'so um open it', voice: true });
    expect(readAction({ type: 'say', sessionId: ID, text: 'so um who pays', voice: true })).toEqual({ type: 'say', sessionId: ID, text: 'so um who pays', voice: true });
  });

  it('reads a request without the flag, as every request was before, as typed', () => {
    expect(readAction({ type: 'draft', sessionId: ID, key: 'framework', text: 'Demand' })).toMatchObject({ type: 'draft', voice: false });
    expect(readAction({ type: 'submit', sessionId: ID, text: 'Demand' })).toMatchObject({ type: 'submit', voice: false });
    expect(readAction({ type: 'say', sessionId: ID, text: 'Who pays?' })).toMatchObject({ type: 'say', voice: false });
  });

  it('counts only true as spoken', () => {
    for (const voice of ['true', 1, 'yes', null, {}, false]) {
      expect(readAction({ type: 'draft', sessionId: ID, key: 'framework', text: 'Demand', voice })).toMatchObject({ voice: false });
      expect(readAction({ type: 'submit', sessionId: ID, text: 'Demand', voice })).toMatchObject({ voice: false });
    }
  });

  it('refuses the same bad requests it always has, flag or no flag', () => {
    expect(readAction({ type: 'draft', sessionId: ID, key: 'scratchpad', text: 'x', voice: true })).toBeNull();
    expect(readAction({ type: 'draft', sessionId: 'not-an-id', key: 'framework', text: 'x', voice: true })).toBeNull();
    expect(readAction({ type: 'submit', sessionId: ID, text: 'x'.repeat(20_001), voice: true })).toBeNull();
    expect(readAction({ type: 'submit', sessionId: ID, voice: true })).toBeNull();
    expect(readAction({ type: 'speaking', sessionId: ID })).toBeNull(); // there is no activity signal: speaking is saved as a draft
  });

  it('reads the scratchpad and the rest unchanged, with no flag on them', () => {
    expect(readAction({ type: 'scratch', sessionId: ID, text: 'notes', voice: true })).toEqual({ type: 'scratch', sessionId: ID, text: 'notes' });
    expect(readAction({ type: 'ready', sessionId: ID })).toEqual({ type: 'ready', sessionId: ID });
    expect(readAction({ type: 'start', libraryId: null, mode: 'learning' })).toEqual({ type: 'start', libraryId: null, mode: 'learning' });
    expect(readAction({ type: 'logged', sessionId: ID, caseId: ID })).toEqual({ type: 'logged', sessionId: ID, caseId: ID });
  });
});

describe('what the app sends', () => {
  const client = () => {
    const sent: LiveAction[] = [];
    const send = async (action: LiveAction): Promise<LiveResponse> => {
      sent.push(action);
      return action.type === 'draft' ? { status: 'saved', serverNow: 0 } : { status: 'ok', view: {} as never };
    };
    return { repo: new LiveClient(send, async () => []), sent };
  };

  it('sends the flag on a spoken draft and hand-in, and the function reads it back', async () => {
    const { repo, sent } = client();
    await repo.saveDraft(ID, 'recommendation', 'so um open it', true);
    await repo.submit(ID, 'so um open it', true);
    expect(sent).toEqual([
      { type: 'draft', sessionId: ID, key: 'recommendation', text: 'so um open it', voice: true },
      { type: 'submit', sessionId: ID, text: 'so um open it', voice: true },
    ]);
    for (const a of sent) expect(readAction(JSON.parse(JSON.stringify(a)))).toMatchObject({ voice: true });
  });

  it('sends a typed draft and hand-in exactly as it did before', async () => {
    const { repo, sent } = client();
    await repo.saveDraft(ID, 'framework', 'Demand');
    await repo.saveDraft(ID, 'framework', 'Demand', false);
    await repo.submit(ID, 'Demand');
    await repo.submit(ID, 'Demand', false);
    expect(sent).toEqual([
      { type: 'draft', sessionId: ID, key: 'framework', text: 'Demand' },
      { type: 'draft', sessionId: ID, key: 'framework', text: 'Demand' },
      { type: 'submit', sessionId: ID, text: 'Demand' },
      { type: 'submit', sessionId: ID, text: 'Demand' },
    ]);
  });
});
