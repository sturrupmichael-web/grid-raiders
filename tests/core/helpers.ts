import { createGame } from '../../src/core/setup';
import { resolveTurn } from '../../src/core/resolveTurn';
import type { GameEvent, GameState, Order, Orders, Pos, Rules } from '../../src/core/types';

export const IDS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
export const rid = (p: string) => `${p}-r1`;

/** A game on an ASCII map with `n` players named a, b, c... */
export function game(map: string[], n = 2, rules: Partial<Rules> = {}): GameState {
  return createGame(
    map,
    IDS.slice(0, n).map((id) => ({ id, name: id.toUpperCase() })),
    rules,
  );
}

/** Move a player's raider (mutates, for test setup only). */
export function place(s: GameState, player: string, x: number, y: number, carried = 0): GameState {
  const r = s.raiders[rid(player)];
  r.pos = { x, y };
  r.carried = carried;
  return s;
}

export const move = (playerId: string, x: number, y: number): Order => ({ playerId, action: 'move', target: { x, y } });
export const attack = (playerId: string, x: number, y: number): Order => ({ playerId, action: 'attack', target: { x, y } });
export const guard = (playerId: string): Order => ({ playerId, action: 'guard' });
export const trap = (playerId: string): Order => ({ playerId, action: 'trap' });

/** Build an Orders record from player-keyed orders. */
export function orders(byPlayer: Record<string, Order>): Orders {
  const out: Orders = {};
  for (const [p, o] of Object.entries(byPlayer)) out[rid(p)] = o;
  return out;
}

export const pos = (s: GameState, player: string): Pos => s.raiders[rid(player)].pos;
export const carried = (s: GameState, player: string): number => s.raiders[rid(player)].carried;
export const ofType = <T extends GameEvent['type']>(events: GameEvent[], type: T) =>
  events.filter((e): e is Extract<GameEvent, { type: T }> => e.type === type);

/**
 * Find the first seed whose result satisfies `pred`. Lets tests pin a specific
 * clash outcome without hard-coding RNG internals.
 */
export function findSeed(
  s: GameState,
  o: Orders,
  pred: (r: ReturnType<typeof resolveTurn>) => boolean,
  limit = 500,
): number {
  for (let seed = 1; seed <= limit; seed++) if (pred(resolveTurn(s, o, seed))) return seed;
  throw new Error('No seed found for the requested outcome');
}

/**
 * 7x7 open field with up to 7 bases along the bottom row (A at 0,6, B at 1,6
 * ...). Extra rows are passed through so tests can draw walls/loot on top.
 */
export function field(n: number, top: string[] = []): string[] {
  const rows = [...top];
  while (rows.length < 6) rows.push('.......');
  rows.push(('ABCDEFG'.slice(0, n) + '.......').slice(0, 7));
  return rows;
}
