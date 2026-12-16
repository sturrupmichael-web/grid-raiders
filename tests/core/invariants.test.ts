import { describe, expect, it } from 'vitest';
import { resolveTurn } from '../../src/core/resolveTurn';
import { createRng, rollInt } from '../../src/core/rng';
import { createGame } from '../../src/core/setup';
import { isPassable, key } from '../../src/core/grid';
import type { Action, GameState, Orders } from '../../src/core/types';
import { ofType } from './helpers';

const MAP = [
  'A . . 2 . . B',
  '. # . . . # .',
  '. . 1 ^ 3 . .',
  '2 . . # . . 1',
  '. . 3 ^ 1 . .',
  '. # . . . # .',
  'D . . 2 . . C',
];
const DIRS = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
];
const ACTIONS: Action[] = ['move', 'move', 'move', 'attack', 'guard', 'trap'];

const totalGold = (s: GameState) =>
  Object.values(s.loot).reduce((a, b) => a + b, 0) +
  Object.values(s.raiders).reduce((a, r) => a + r.carried, 0) +
  Object.values(s.players).reduce((a, p) => a + p.score, 0);

describe('invariants over random games', () => {
  it('never stacks raiders, never enters walls, and only traps destroy gold', () => {
    for (let game = 0; game < 200; game++) {
      const rng = createRng(1000 + game);
      let s = createGame(
        MAP,
        ['a', 'b', 'c', 'd'].map((id) => ({ id, name: id })),
        { maxRounds: 30 },
      );
      for (let turn = 0; turn < 30 && !s.finished; turn++) {
        const o: Orders = {};
        for (const r of Object.values(s.raiders)) {
          if (rollInt(rng, 9) === 0) continue; // sometimes no order: auto-GUARD
          const d = DIRS[rollInt(rng, 3)];
          o[r.id] = {
            playerId: r.ownerId,
            action: ACTIONS[rollInt(rng, ACTIONS.length - 1)],
            target: { x: r.pos.x + d.x, y: r.pos.y + d.y },
          };
        }
        const before = totalGold(s);
        const { newState, events } = resolveTurn(s, o, rollInt(rng, 1e6));
        const destroyed = ofType(events, 'trapTriggered').reduce((a, e) => a + e.lootLost, 0);
        expect(totalGold(newState)).toBe(before - destroyed);

        const tiles = Object.values(newState.raiders).filter((r) => r.active).map((r) => key(r.pos));
        expect(new Set(tiles).size).toBe(tiles.length);
        for (const r of Object.values(newState.raiders)) {
          expect(isPassable(newState, r.pos)).toBe(true);
          expect(r.carried).toBeGreaterThanOrEqual(0);
        }
        // Moves are always to an adjacent tile.
        for (const m of ofType(events, 'move')) {
          expect(Math.abs(m.from.x - m.to.x) + Math.abs(m.from.y - m.to.y)).toBe(1);
        }
        s = newState;
      }
    }
  });
});
