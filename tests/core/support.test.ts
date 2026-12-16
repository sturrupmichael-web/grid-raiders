import { describe, expect, it } from 'vitest';
import { isAdjacent, parseMap } from '../../src/core/grid';
import { createRng, rollInt } from '../../src/core/rng';
import { createGame } from '../../src/core/setup';
import { deactivatePlayer } from '../../src/core/players';
import { publicEvents, publicState } from '../../src/core/publicView';
import { resolveTurn } from '../../src/core/resolveTurn';
import { field, game, guard, ofType, orders, place, rid, trap } from './helpers';

describe('parseMap', () => {
  it('reads terrain, bases, loot and neutral traps', () => {
    const m = parseMap(['A . 3', '# ^ B'], ['p1', 'p2']);
    expect(m.width).toBe(3);
    expect(m.height).toBe(2);
    expect(m.terrain).toEqual(['base', 'open', 'open', 'wall', 'open', 'base']);
    expect(m.bases).toEqual({ '0,0': 'p1', '2,1': 'p2' });
    expect(m.loot).toEqual({ '2,0': 3 });
    expect(m.traps).toEqual([{ pos: { x: 1, y: 1 }, ownerId: null }]);
  });

  it('rejects ragged rows, unknown cells and bases without a player', () => {
    expect(() => parseMap(['..', '.'])).toThrow(/row 1/);
    expect(() => parseMap(['.x'])).toThrow(/Unknown/);
    expect(() => parseMap(['A'], [])).toThrow(/no player/);
  });

  it('adjacency is orthogonal only', () => {
    expect(isAdjacent({ x: 1, y: 1 }, { x: 1, y: 2 })).toBe(true);
    expect(isAdjacent({ x: 1, y: 1 }, { x: 2, y: 2 })).toBe(false);
  });
});

describe('rng', () => {
  it('is deterministic per seed and rolls within range', () => {
    const a = createRng(99);
    const b = createRng(99);
    const rolls = Array.from({ length: 200 }, () => rollInt(a, 2));
    expect(rolls).toEqual(Array.from({ length: 200 }, () => rollInt(b, 2)));
    expect(new Set(rolls)).toEqual(new Set([0, 1, 2]));
  });
});

describe('createGame', () => {
  it('puts one raider per player on their first base tile with default rules', () => {
    const s = createGame(['.A', 'AB'], [{ id: 'x', name: 'X' }, { id: 'y', name: 'Y' }], { maxRounds: 5 });
    expect(s.raiders['x-r1'].pos).toEqual({ x: 1, y: 0 });
    expect(s.raiders['y-r1'].pos).toEqual({ x: 1, y: 1 });
    expect(s.rules.maxRounds).toBe(5);
    expect(s.rules.guardBonus).toBe(1);
    expect(s.players.x.trapCharges).toBe(2);
    expect(s.round).toBe(1);
  });

  it('throws if a player has no base', () => {
    expect(() => createGame(['A.'], [{ id: 'x', name: 'X' }, { id: 'y', name: 'Y' }])).toThrow(/no base/);
  });
});

describe('deactivatePlayer', () => {
  it('makes the raider inert and drops its gold where it stood', () => {
    const s = place(game(field(2), 2), 'b', 3, 3, 4);
    const out = deactivatePlayer(s, 'b');
    expect(out.players.b.active).toBe(false);
    expect(out.raiders[rid('b')].active).toBe(false);
    expect(out.raiders[rid('b')].carried).toBe(0);
    expect(out.loot['3,3']).toBe(4);
    expect(s.raiders[rid('b')].carried).toBe(4); // input untouched
  });
});

describe('public views', () => {
  it('hides traps from the TV and shows each player only their own', () => {
    const s = game(field(2), 2);
    s.traps = [
      { pos: { x: 1, y: 1 }, ownerId: 'a' },
      { pos: { x: 2, y: 2 }, ownerId: null },
    ];
    expect(publicState(s).traps).toEqual([]);
    expect(publicState(s, 'a').traps).toEqual([{ pos: { x: 1, y: 1 }, ownerId: 'a' }]);
    expect(publicState(s, 'b').traps).toEqual([]);
  });

  it('removes trapSet and shows GUARD and SET TRAP identically as hold', () => {
    const s = place(place(game(field(2), 2), 'a', 2, 2), 'b', 4, 2);
    const { events } = resolveTurn(s, orders({ a: trap('a'), b: guard('b') }), 1);
    const pub = publicEvents(events);
    expect(ofType(pub, 'trapSet')).toHaveLength(0);
    const intents = ofType(pub, 'intent');
    expect(intents.map((e) => e.action)).toEqual(['hold', 'hold']);
    expect(intents.some((e) => 'secret' in e)).toBe(false);
  });
});
