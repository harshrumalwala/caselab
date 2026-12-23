// The shapes of request the live-case Edge Function accepts. Plain TypeScript, so the function (../live-case/index.ts) and the app's
// tests read a request body by the same rule; moved here from index.ts unchanged (issue #274) so that rule could be tested.
import type { LiveAction } from './liveCaseCoach.ts';

const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.length <= 20_000;
const DRAFTS = ['clarify', 'framework', 'direction', 'exhibit', 'brainstorm', 'recommendation'] as const;

/**
 * Accepts only the shapes of request the app sends; anything else is a bad request (null).
 *
 * `voice` on `say`, `draft` and `submit` says the member spoke some of it (issues #272 and #274). It is optional and only `true` counts,
 * so a request without it — every request the app sent before speech existed — reads exactly as it always has: typed.
 */
export function readAction(b: Record<string, unknown>): LiveAction | null {
  switch (b.type) {
    case 'start':
      return (b.libraryId === undefined || b.libraryId === null || isId(b.libraryId)) && (b.mode === undefined || b.mode === 'practice' || b.mode === 'interview' || b.mode === 'learning')
        ? { type: 'start', libraryId: (b.libraryId as string | null | undefined) ?? null, mode: (b.mode as 'practice' | 'interview' | 'learning' | undefined) ?? 'practice' }
        : null;
    case 'resume':
      return b.sessionId === undefined || isId(b.sessionId) ? { type: 'resume', sessionId: b.sessionId as string | undefined } : null;
    case 'ready':
    case 'next':
    case 'pause':
    case 'continue':
    case 'end':
    case 'finish':
      return isId(b.sessionId) ? { type: b.type, sessionId: b.sessionId } : null;
    case 'scratch':
      return isId(b.sessionId) && isText(b.text) ? { type: 'scratch', sessionId: b.sessionId, text: b.text } : null;
    case 'submit':
      return isId(b.sessionId) && isText(b.text) ? { type: 'submit', sessionId: b.sessionId, text: b.text, voice: b.voice === true } : null;
    case 'say':
      // The only thing `voice` changes is that the delivery strand leaves the message out (issue #272).
      return isId(b.sessionId) && isText(b.text) ? { type: 'say', sessionId: b.sessionId, text: b.text, voice: b.voice === true } : null;
    case 'draft':
      return isId(b.sessionId) && isText(b.text) && DRAFTS.some((k) => k === b.key)
        ? { type: 'draft', sessionId: b.sessionId, key: b.key as (typeof DRAFTS)[number], text: b.text, voice: b.voice === true }
        : null;
    case 'logged':
      return isId(b.sessionId) && isId(b.caseId) ? { type: 'logged', sessionId: b.sessionId, caseId: b.caseId } : null;
    default:
      return null;
  }
}
