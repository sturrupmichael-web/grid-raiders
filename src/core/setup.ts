import { parseMap } from './grid';
import { DEFAULT_RULES } from './rules';
import type { GameState, Player, PlayerId, Raider, Rules } from './types';

export interface NewPlayer {
  id: PlayerId;
  name: string;
  colorIndex?: number;
}

export const emptyStats = () => ({
  clashes: 0,
  clashWins: 0,
  attacksLanded: 0,
  goldStolen: 0,
  goldLost: 0,
  trapsTriggered: 0,
  trapVictims: 0,
});

/**
 * Build a fresh game from an ASCII layout (see parseMap). Each player gets one
 * raider, standing on the first of their base tiles in reading order.
 * Raider ids are `${playerId}-r1`.
 */
export function createGame(map: string[], players: NewPlayer[], rules: Partial<Rules> = {}): GameState {
  const ids = players.map((p) => p.id);
  const parsed = parseMap(map, ids);
  const fullRules = { ...DEFAULT_RULES, ...rules };

  const playerRecord: Record<PlayerId, Player> = {};
  const raiders: Record<string, Raider> = {};
  players.forEach((p, i) => {
    playerRecord[p.id] = {
      id: p.id,
      name: p.name,
      colorIndex: p.colorIndex ?? i,
      score: 0,
      trapCharges: fullRules.startingTrapCharges,
      active: true,
      stats: emptyStats(),
    };
    const baseKey = Object.keys(parsed.bases)
      .filter((k) => parsed.bases[k] === p.id)
      .sort((a, b) => {
        const [ax, ay] = a.split(',').map(Number);
        const [bx, by] = b.split(',').map(Number);
        return ay - by || ax - bx;
      })[0];
    if (!baseKey) throw new Error(`Player ${p.id} has no base on this map`);
    const [x, y] = baseKey.split(',').map(Number);
    const rid = `${p.id}-r1`;
    raiders[rid] = { id: rid, ownerId: p.id, pos: { x, y }, carried: 0, stunned: 0, active: true };
  });

  return {
    round: 1,
    ...parsed,
    players: playerRecord,
    raiders,
    rules: fullRules,
    finished: false,
    winnerIds: [],
  };
}
