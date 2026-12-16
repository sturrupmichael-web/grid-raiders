import type { GameEvent, GameState, PlayerId } from './types';

/**
 * State safe to broadcast. Traps are hidden from everyone, except that a
 * player may see their own when `viewerId` is given (for their phone).
 */
export function publicState(state: GameState, viewerId?: PlayerId): GameState {
  return {
    ...structuredClone(state),
    traps: viewerId ? state.traps.filter((t) => t.ownerId === viewerId).map((t) => structuredClone(t)) : [],
  };
}

/**
 * Events safe to show on the shared TV. trapSet is removed, and both GUARD and
 * SET TRAP intents become a plain 'hold', so a trap can't be spotted from the
 * reveal arrows. A guard still shows itself when it blocks or wins a clash.
 */
export function publicEvents(events: GameEvent[]): GameEvent[] {
  const out: GameEvent[] = [];
  for (const e of events) {
    if (e.type === 'trapSet') continue;
    if (e.type === 'intent' && (e.action === 'guard' || e.action === 'trap')) {
      out.push({ phase: 'intent', type: 'intent', raiderId: e.raiderId, action: 'hold', from: e.from });
      continue;
    }
    out.push(e);
  }
  return out;
}
