import { key } from './grid';
import type { GameState, PlayerId } from './types';

/**
 * A player left mid-game: their raiders go inert (removed from play) and drop
 * everything they carry on the tile where they stood. Banked score is kept.
 */
export function deactivatePlayer(state: GameState, playerId: PlayerId): GameState {
  const s: GameState = structuredClone(state);
  const player = s.players[playerId];
  if (!player) return s;
  player.active = false;
  for (const r of Object.values(s.raiders)) {
    if (r.ownerId !== playerId || !r.active) continue;
    r.active = false;
    if (r.carried > 0) {
      const k = key(r.pos);
      s.loot[k] = (s.loot[k] ?? 0) + r.carried;
      r.carried = 0;
    }
  }
  return s;
}
