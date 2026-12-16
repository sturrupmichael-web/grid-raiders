import { describe, expect, it } from 'vitest';
import { resolveTurn } from '../../src/core/resolveTurn';
import { key } from '../../src/core/grid';
import {
  attack,
  carried,
  field,
  findSeed,
  game,
  guard,
  move,
  ofType,
  orders,
  place,
  pos,
  rid,
  trap,
} from './helpers';

/** No dice: strength is 1, or 1 + guardBonus. Equal raiders always tie. */
const NO_ROLL = { clashRollMax: 0 };

describe('purity and determinism', () => {
  it('does not mutate the input state', () => {
    const s = place(game(field(2, ['..3....']), 2), 'a', 1, 0);
    const before = structuredClone(s);
    resolveTurn(s, orders({ a: move('a', 2, 0), b: guard('b') }), 1);
    expect(s).toEqual(before);
  });

  it('gives identical results for the same seed', () => {
    const s = place(place(game(field(2), 2), 'a', 1, 1, 2), 'b', 3, 1, 2);
    const o = orders({ a: move('a', 2, 1), b: move('b', 2, 1) });
    expect(resolveTurn(s, o, 42)).toEqual(resolveTurn(s, o, 42));
  });

  it('different seeds can produce different clash winners', () => {
    const s = place(place(game(field(2), 2), 'a', 1, 1), 'b', 3, 1);
    const o = orders({ a: move('a', 2, 1), b: move('b', 2, 1) });
    const winner = (seed: number) => ofType(resolveTurn(s, o, seed).events, 'clash')[0].winnerId;
    const seen = new Set(Array.from({ length: 50 }, (_, i) => winner(i + 1)));
    expect(seen).toEqual(new Set([rid('a'), rid('b'), null]));
  });

  it('does nothing once the game is finished', () => {
    const s = game(field(2), 2);
    s.finished = true;
    const { newState, events } = resolveTurn(s, orders({ a: move('a', 0, 5) }), 1);
    expect(events).toEqual([]);
    expect(newState).toEqual(s);
  });
});

describe('order validation and auto-GUARD', () => {
  const s = () => place(game(field(2, ['.#.....']), 2), 'a', 0, 0);

  it('a raider with no order guards', () => {
    const { events } = resolveTurn(s(), {}, 1);
    expect(ofType(events, 'autoGuard')).toEqual([
      { phase: 'intent', type: 'autoGuard', raiderId: rid('a'), reason: 'noOrder' },
      { phase: 'intent', type: 'autoGuard', raiderId: rid('b'), reason: 'noOrder' },
    ]);
    expect(ofType(events, 'intent').every((e) => e.action === 'guard')).toBe(true);
  });

  it('an order submitted for someone else\'s raider is rejected (spoofing)', () => {
    const { newState, events } = resolveTurn(s(), { [rid('a')]: move('b', 0, 1) }, 1);
    expect(pos(newState, 'a')).toEqual({ x: 0, y: 0 });
    expect(ofType(events, 'autoGuard')[0]).toMatchObject({ raiderId: rid('a'), reason: 'spoofed' });
  });

  it.each([
    ['diagonal', 1, 1],
    ['two tiles away', 0, 2],
    ['into a wall', 1, 0],
    ['off the map', -1, 0],
    ['its own tile', 0, 0],
  ])('rejects a move %s', (_label, x, y) => {
    const { newState, events } = resolveTurn(s(), orders({ a: move('a', x, y) }), 1);
    expect(pos(newState, 'a')).toEqual({ x: 0, y: 0 });
    expect(ofType(events, 'autoGuard')[0]).toMatchObject({ raiderId: rid('a'), reason: 'badTarget' });
  });

  it('rejects a move with no target', () => {
    const { events } = resolveTurn(s(), orders({ a: { playerId: 'a', action: 'move' } }), 1);
    expect(ofType(events, 'autoGuard')[0].reason).toBe('badTarget');
  });

  it('rejects an attack off the map but allows attacking a wall tile', () => {
    const off = resolveTurn(s(), orders({ a: attack('a', 0, -1) }), 1);
    expect(ofType(off.events, 'autoGuard')[0].reason).toBe('badTarget');
    const wall = resolveTurn(s(), orders({ a: attack('a', 1, 0) }), 1);
    expect(ofType(wall.events, 'attack')[0].result).toBe('miss');
  });

  it('rejects an unknown action', () => {
    const { events } = resolveTurn(s(), orders({ a: { playerId: 'a', action: 'dance' as never } }), 1);
    expect(ofType(events, 'autoGuard')[0].reason).toBe('badTarget');
  });

  it('an auto-guarding raider gets the guard bonus in a clash', () => {
    const st = place(place(game(field(2), 2, NO_ROLL), 'a', 2, 2), 'b', 3, 2);
    const { events } = resolveTurn(st, orders({ b: move('b', 2, 2) }), 1);
    const clash = ofType(events, 'clash')[0];
    expect(clash.kind).toBe('defend');
    expect(clash.winnerId).toBe(rid('a'));
    expect(clash.participants.find((p) => p.raiderId === rid('a'))!.guarding).toBe(true);
  });
});

describe('movement', () => {
  it('moves a raider to an adjacent open tile', () => {
    const s = place(game(field(2), 2), 'a', 2, 2);
    const { newState, events } = resolveTurn(s, orders({ a: move('a', 3, 2) }), 1);
    expect(pos(newState, 'a')).toEqual({ x: 3, y: 2 });
    expect(ofType(events, 'move')).toEqual([
      { phase: 'move', type: 'move', raiderId: rid('a'), from: { x: 2, y: 2 }, to: { x: 3, y: 2 } },
    ]);
  });

  it('a raider can step into a tile that its occupant is leaving (follow the leader)', () => {
    const s = place(place(game(field(2), 2), 'a', 1, 1), 'b', 2, 1);
    const { newState, events } = resolveTurn(s, orders({ a: move('a', 2, 1), b: move('b', 3, 1) }), 1);
    expect(pos(newState, 'a')).toEqual({ x: 2, y: 1 });
    expect(pos(newState, 'b')).toEqual({ x: 3, y: 1 });
    expect(ofType(events, 'clash')).toHaveLength(0);
  });

  it('a three-raider rotation succeeds without any clash', () => {
    // a(1,1) -> (2,1) [b's], b(2,1) -> (2,2) [c's], c(2,2) -> (1,2), and
    // d sits out of the way. No two raiders swap, so nobody meets.
    const s = game(field(4), 4);
    place(s, 'a', 1, 1);
    place(s, 'b', 2, 1);
    place(s, 'c', 2, 2);
    const { newState, events } = resolveTurn(
      s,
      orders({ a: move('a', 2, 1), b: move('b', 2, 2), c: move('c', 1, 2) }),
      1,
    );
    expect(pos(newState, 'a')).toEqual({ x: 2, y: 1 });
    expect(pos(newState, 'b')).toEqual({ x: 2, y: 2 });
    expect(pos(newState, 'c')).toEqual({ x: 1, y: 2 });
    expect(ofType(events, 'clash')).toHaveLength(0);
  });

  it('a full four-raider cycle succeeds', () => {
    const s = game(field(4), 4);
    place(s, 'a', 1, 1);
    place(s, 'b', 2, 1);
    place(s, 'c', 2, 2);
    place(s, 'd', 1, 2);
    const { newState } = resolveTurn(
      s,
      orders({ a: move('a', 2, 1), b: move('b', 2, 2), c: move('c', 1, 2), d: move('d', 1, 1) }),
      1,
    );
    expect(pos(newState, 'a')).toEqual({ x: 2, y: 1 });
    expect(pos(newState, 'd')).toEqual({ x: 1, y: 1 });
  });
});

describe('clashes on a shared destination', () => {
  const setup = (rules = {}) =>
    place(place(game(field(2, ['...2...']), 2, rules), 'a', 2, 0, 3), 'b', 4, 0, 3);
  const both = orders({ a: move('a', 3, 0), b: move('b', 3, 0) });

  it('a tie bounces both raiders, nobody drops gold, and loot on the tile stays', () => {
    const { newState, events } = resolveTurn(setup(NO_ROLL), both, 1);
    expect(pos(newState, 'a')).toEqual({ x: 2, y: 0 });
    expect(pos(newState, 'b')).toEqual({ x: 4, y: 0 });
    expect(carried(newState, 'a')).toBe(3);
    expect(carried(newState, 'b')).toBe(3);
    expect(newState.loot[key({ x: 3, y: 0 })]).toBe(2);
    const clash = ofType(events, 'clash')[0];
    expect(clash).toMatchObject({ kind: 'tile', at: { x: 3, y: 0 }, winnerId: null });
    expect(ofType(events, 'bounce').map((b) => b.raiderId).sort()).toEqual([rid('a'), rid('b')]);
    expect(ofType(events, 'lootDrop')).toHaveLength(0);
    expect(ofType(events, 'pickup')).toHaveLength(0);
  });

  it('the winner takes the tile, the loser bounces and drops 1 gold that the winner scoops up', () => {
    const s = setup();
    const seed = findSeed(s, both, (r) => ofType(r.events, 'clash')[0].winnerId === rid('a'));
    const { newState, events } = resolveTurn(s, both, seed);
    expect(pos(newState, 'a')).toEqual({ x: 3, y: 0 });
    expect(pos(newState, 'b')).toEqual({ x: 4, y: 0 });
    expect(carried(newState, 'b')).toBe(2);
    // 3 carried + 2 cache + 1 stolen
    expect(carried(newState, 'a')).toBe(6);
    expect(newState.loot[key({ x: 3, y: 0 })]).toBeUndefined();
    expect(ofType(events, 'lootDrop')).toEqual([
      { phase: 'move', type: 'lootDrop', raiderId: rid('b'), at: { x: 3, y: 0 }, amount: 1 },
    ]);
    expect(ofType(events, 'bounce')).toEqual([
      { phase: 'move', type: 'bounce', raiderId: rid('b'), from: { x: 3, y: 0 }, to: { x: 4, y: 0 }, cause: 'clash' },
    ]);
    expect(newState.players.a.stats).toMatchObject({ clashes: 1, clashWins: 1, goldStolen: 1 });
    expect(newState.players.b.stats).toMatchObject({ clashes: 1, clashWins: 0, goldLost: 1 });
  });

  it('a loser carrying nothing drops nothing', () => {
    const s = setup();
    s.raiders[rid('b')].carried = 0;
    const seed = findSeed(s, both, (r) => ofType(r.events, 'clash')[0].winnerId === rid('a'));
    expect(ofType(resolveTurn(s, both, seed).events, 'lootDrop')).toHaveLength(0);
  });

  it('strength is 1 + roll and the roll is reported for the animation', () => {
    const { events } = resolveTurn(setup(), both, 7);
    for (const p of ofType(events, 'clash')[0].participants) {
      expect(p.roll).toBeGreaterThanOrEqual(0);
      expect(p.roll).toBeLessThanOrEqual(2);
      expect(p.strength).toBe(1 + p.roll);
      expect(p.guarding).toBe(false);
    }
  });

  it('three raiders entering one tile: one winner, two losers bounce', () => {
    const s = game(field(3), 3);
    place(s, 'a', 2, 2, 1);
    place(s, 'b', 4, 2, 1);
    place(s, 'c', 3, 1, 1);
    const o = orders({ a: move('a', 3, 2), b: move('b', 3, 2), c: move('c', 3, 2) });
    const seed = findSeed(s, o, (r) => ofType(r.events, 'clash')[0].winnerId === rid('c'));
    const { newState, events } = resolveTurn(s, o, seed);
    expect(ofType(events, 'clash')[0].participants).toHaveLength(3);
    expect(pos(newState, 'c')).toEqual({ x: 3, y: 2 });
    expect(pos(newState, 'a')).toEqual({ x: 2, y: 2 });
    expect(pos(newState, 'b')).toEqual({ x: 4, y: 2 });
    expect(carried(newState, 'c')).toBe(3);
  });

  it('a three-way tie at the top bounces everyone', () => {
    const s = game(field(3, [], ), 3, NO_ROLL);
    place(s, 'a', 2, 2);
    place(s, 'b', 4, 2);
    place(s, 'c', 3, 1);
    const { newState } = resolveTurn(s, orders({ a: move('a', 3, 2), b: move('b', 3, 2), c: move('c', 3, 2) }), 1);
    expect([pos(newState, 'a'), pos(newState, 'b'), pos(newState, 'c')]).toEqual([
      { x: 2, y: 2 },
      { x: 4, y: 2 },
      { x: 3, y: 1 },
    ]);
  });
});

describe('swaps', () => {
  const setup = (rules = {}) => place(place(game(field(2), 2, rules), 'a', 2, 2, 2), 'b', 3, 2, 2);
  const swap = orders({ a: move('a', 3, 2), b: move('b', 2, 2) });

  it('raiders trying to swap meet in the middle; a tie sends both home with their gold', () => {
    const { newState, events } = resolveTurn(setup(NO_ROLL), swap, 1);
    expect(pos(newState, 'a')).toEqual({ x: 2, y: 2 });
    expect(pos(newState, 'b')).toEqual({ x: 3, y: 2 });
    expect(carried(newState, 'a')).toBe(2);
    expect(carried(newState, 'b')).toBe(2);
    const clash = ofType(events, 'clash')[0];
    expect(clash.kind).toBe('swap');
    expect(clash.between).toEqual([
      { x: 2, y: 2 },
      { x: 3, y: 2 },
    ]);
    expect(ofType(events, 'move')).toHaveLength(0);
  });

  it('with a winner, nobody passes but the loser\'s gold flies to the winner', () => {
    const s = setup();
    const seed = findSeed(s, swap, (r) => ofType(r.events, 'clash')[0].winnerId === rid('b'));
    const { newState, events } = resolveTurn(s, swap, seed);
    expect(pos(newState, 'a')).toEqual({ x: 2, y: 2 });
    expect(pos(newState, 'b')).toEqual({ x: 3, y: 2 });
    expect(carried(newState, 'a')).toBe(1);
    expect(carried(newState, 'b')).toBe(3);
    expect(ofType(events, 'lootDrop')[0]).toMatchObject({ raiderId: rid('a'), at: { x: 3, y: 2 }, amount: 1 });
  });

  it('a third raider heading into a swap tile is blocked', () => {
    const s = game(field(3), 3, NO_ROLL);
    place(s, 'a', 2, 2);
    place(s, 'b', 3, 2);
    place(s, 'c', 3, 1);
    const { newState, events } = resolveTurn(
      s,
      orders({ a: move('a', 3, 2), b: move('b', 2, 2), c: move('c', 3, 2) }),
      1,
    );
    expect(pos(newState, 'c')).toEqual({ x: 3, y: 1 });
    expect(ofType(events, 'bounce').find((b) => b.raiderId === rid('c'))!.cause).toBe('blocked');
  });
});

describe('defending a held tile', () => {
  it('a guard beats a lone mover, the mover bounces and its dropped gold goes to the guard', () => {
    const s = place(place(game(field(2), 2, NO_ROLL), 'a', 2, 2, 0), 'b', 3, 2, 2);
    const { newState, events } = resolveTurn(s, orders({ a: guard('a'), b: move('b', 2, 2) }), 1);
    const clash = ofType(events, 'clash')[0];
    expect(clash).toMatchObject({ kind: 'defend', at: { x: 2, y: 2 }, winnerId: rid('a') });
    expect(clash.participants.find((p) => p.raiderId === rid('a'))!.strength).toBe(2);
    expect(pos(newState, 'b')).toEqual({ x: 3, y: 2 });
    expect(carried(newState, 'b')).toBe(1);
    expect(carried(newState, 'a')).toBe(1);
  });

  it('a holder is never pushed off its tile, even when it loses', () => {
    // a attacks elsewhere (not guarding), so b can win; a stays and is robbed.
    const s = place(place(game(field(2), 2), 'a', 2, 2, 2), 'b', 3, 2, 0);
    const o = orders({ a: attack('a', 2, 1), b: move('b', 2, 2) });
    const seed = findSeed(s, o, (r) => ofType(r.events, 'clash')[0].winnerId === rid('b'));
    const { newState, events } = resolveTurn(s, o, seed);
    expect(pos(newState, 'a')).toEqual({ x: 2, y: 2 });
    expect(pos(newState, 'b')).toEqual({ x: 3, y: 2 });
    expect(ofType(events, 'bounce')[0]).toMatchObject({ raiderId: rid('b'), cause: 'clash' });
    expect(carried(newState, 'a')).toBe(1);
    expect(carried(newState, 'b')).toBe(1);
    expect(ofType(events, 'lootDrop')[0]).toMatchObject({ raiderId: rid('a'), at: { x: 3, y: 2 } });
  });

  it('GUARD protects carried gold even when the guard loses the clash', () => {
    const s = place(place(game(field(2), 2), 'a', 2, 2, 3), 'b', 3, 2, 0);
    const o = orders({ a: guard('a'), b: move('b', 2, 2) });
    const seed = findSeed(s, o, (r) => ofType(r.events, 'clash')[0].winnerId === rid('b'));
    const { newState, events } = resolveTurn(s, o, seed);
    expect(carried(newState, 'a')).toBe(3);
    expect(ofType(events, 'lootDrop')).toHaveLength(0);
  });

  it('two raiders attacking a guarded tile: all three clash, both attackers bounce', () => {
    const s = game(field(3), 3, NO_ROLL);
    place(s, 'a', 2, 2);
    place(s, 'b', 3, 2);
    place(s, 'c', 1, 2);
    const { newState, events } = resolveTurn(s, orders({ a: guard('a'), b: move('b', 2, 2), c: move('c', 2, 2) }), 1);
    expect(ofType(events, 'clash')[0].participants).toHaveLength(3);
    expect(ofType(events, 'clash')[0].winnerId).toBe(rid('a'));
    expect(pos(newState, 'b')).toEqual({ x: 3, y: 2 });
    expect(pos(newState, 'c')).toEqual({ x: 1, y: 2 });
  });
});

describe('bounce cascades', () => {
  it('a raider whose tile gets reclaimed by a bounced owner is blocked', () => {
    // b tries to leave (2,2) into c's guarded tile and is bounced home.
    // a was following b into (2,2) and is therefore blocked.
    const s = game(field(3), 3, NO_ROLL);
    place(s, 'a', 1, 2);
    place(s, 'b', 2, 2);
    place(s, 'c', 3, 2);
    const { newState, events } = resolveTurn(s, orders({ a: move('a', 2, 2), b: move('b', 3, 2), c: guard('c') }), 1);
    expect(pos(newState, 'a')).toEqual({ x: 1, y: 2 });
    expect(pos(newState, 'b')).toEqual({ x: 2, y: 2 });
    const bounces = ofType(events, 'bounce');
    expect(bounces.find((b) => b.raiderId === rid('a'))).toMatchObject({ cause: 'blocked', from: { x: 2, y: 2 } });
    expect(bounces.find((b) => b.raiderId === rid('b'))).toMatchObject({ cause: 'clash' });
    // A blocked bounce is not a clash: no stats, no gold moves.
    expect(newState.players.a.stats.clashes).toBe(0);
  });

  it('blocks cascade down a whole conga line', () => {
    const s = game(field(4), 4, NO_ROLL);
    place(s, 'a', 0, 2);
    place(s, 'b', 1, 2);
    place(s, 'c', 2, 2);
    place(s, 'd', 3, 2);
    const { newState } = resolveTurn(
      s,
      orders({ a: move('a', 1, 2), b: move('b', 2, 2), c: move('c', 3, 2), d: guard('d') }),
      1,
    );
    expect(pos(newState, 'a')).toEqual({ x: 0, y: 2 });
    expect(pos(newState, 'b')).toEqual({ x: 1, y: 2 });
    expect(pos(newState, 'c')).toEqual({ x: 2, y: 2 });
  });

  it('a clash winner whose tile is reclaimed is blocked, and the stolen gold follows it home', () => {
    // b and c both enter (2,1). The tile's owner a tries to leave into d's
    // guarded tile and bounces back, so the winner can't stay.
    const s = game(field(4), 4);
    place(s, 'a', 2, 1);
    place(s, 'b', 1, 1, 0);
    place(s, 'c', 3, 1, 2);
    place(s, 'd', 2, 0);
    s.rules.guardBonus = 10; // d always wins
    const o = orders({ a: move('a', 2, 0), b: move('b', 2, 1), c: move('c', 2, 1), d: guard('d') });
    const seed = findSeed(s, o, (r) => ofType(r.events, 'clash').some((c) => c.kind === 'tile' && c.winnerId === rid('b')));
    const { newState, events } = resolveTurn(s, o, seed);
    expect(pos(newState, 'b')).toEqual({ x: 1, y: 1 });
    expect(ofType(events, 'bounce').find((b) => b.raiderId === rid('b'))!.cause).toBe('blocked');
    expect(carried(newState, 'b')).toBe(1);
    expect(carried(newState, 'c')).toBe(1);
  });
});

describe('attacks', () => {
  it('a hit cancels the victim\'s move and its dropped gold lands on the attacker', () => {
    const s = place(place(game(field(2), 2), 'a', 2, 2, 0), 'b', 3, 2, 2);
    const { newState, events } = resolveTurn(s, orders({ a: attack('a', 3, 2), b: move('b', 4, 2) }), 1);
    expect(pos(newState, 'b')).toEqual({ x: 3, y: 2 });
    expect(carried(newState, 'b')).toBe(1);
    expect(carried(newState, 'a')).toBe(1);
    expect(ofType(events, 'attack')).toEqual([
      { phase: 'attack', type: 'attack', raiderId: rid('a'), target: { x: 3, y: 2 }, victimId: rid('b'), result: 'hit', lootDropped: 1 },
    ]);
    expect(ofType(events, 'lootDrop')[0]).toMatchObject({ phase: 'attack', at: { x: 2, y: 2 } });
    expect(newState.players.a.stats.attacksLanded).toBe(1);
  });

  it('GUARD blocks an attack completely', () => {
    const s = place(place(game(field(2), 2), 'a', 2, 2), 'b', 3, 2, 2);
    const { newState, events } = resolveTurn(s, orders({ a: attack('a', 3, 2), b: guard('b') }), 1);
    expect(ofType(events, 'attack')[0].result).toBe('blocked');
    expect(carried(newState, 'b')).toBe(2);
  });

  it('attacking an empty tile misses', () => {
    const s = place(game(field(2), 2), 'a', 2, 2);
    const { events } = resolveTurn(s, orders({ a: attack('a', 2, 1) }), 1);
    expect(ofType(events, 'attack')[0]).toMatchObject({ result: 'miss', victimId: null });
  });

  it('attacks only hit whoever stood on the tile before movement', () => {
    // b walks into the attacked tile: not hit. c was standing there: hit.
    const s = game(field(3), 3);
    place(s, 'a', 2, 2);
    place(s, 'b', 3, 1, 2);
    place(s, 'c', 3, 2, 2);
    const { events } = resolveTurn(
      s,
      orders({ a: attack('a', 3, 2), b: move('b', 4, 1), c: move('c', 4, 2) }),
      1,
    );
    expect(ofType(events, 'attack')[0].victimId).toBe(rid('c'));
  });

  it('two raiders attacking each other both land', () => {
    const s = place(place(game(field(2), 2), 'a', 2, 2, 1), 'b', 3, 2, 1);
    const { newState, events } = resolveTurn(s, orders({ a: attack('a', 3, 2), b: attack('b', 2, 2) }), 1);
    expect(ofType(events, 'attack').map((e) => e.result)).toEqual(['hit', 'hit']);
    // Each drops 1 on the other's tile, then each picks up what landed under them.
    expect(carried(newState, 'a')).toBe(1);
    expect(carried(newState, 'b')).toBe(1);
  });

  it('a staggered raider becomes a holder and can be clashed into', () => {
    const s = game(field(3), 3, NO_ROLL);
    place(s, 'a', 2, 2);
    place(s, 'b', 3, 2);
    place(s, 'c', 4, 2);
    // a hits b, cancelling b's move. c walks into b's tile and meets b.
    const { newState, events } = resolveTurn(
      s,
      orders({ a: attack('a', 3, 2), b: move('b', 3, 1), c: move('c', 3, 2) }),
      1,
    );
    expect(pos(newState, 'b')).toEqual({ x: 3, y: 2 });
    expect(pos(newState, 'c')).toEqual({ x: 4, y: 2 });
    expect(ofType(events, 'clash')[0].kind).toBe('defend');
  });
});

describe('traps', () => {
  it('a hidden trap takes all carried gold and stuns next turn, then is used up', () => {
    const s = place(game(field(2, ['..^....']), 2), 'a', 1, 0, 3);
    const r1 = resolveTurn(s, orders({ a: move('a', 2, 0) }), 1);
    expect(pos(r1.newState, 'a')).toEqual({ x: 2, y: 0 });
    expect(carried(r1.newState, 'a')).toBe(0);
    expect(r1.newState.raiders[rid('a')].stunned).toBe(1);
    expect(r1.newState.traps).toHaveLength(0);
    expect(ofType(r1.events, 'trapTriggered')).toEqual([
      { phase: 'trap', type: 'trapTriggered', raiderId: rid('a'), at: { x: 2, y: 0 }, trapOwnerId: null, lootLost: 3 },
    ]);
    expect(r1.newState.loot).toEqual({});
    expect(r1.newState.players.a.stats.trapsTriggered).toBe(1);

    // Stunned: the order is ignored and the raider stays put.
    const r2 = resolveTurn(r1.newState, orders({ a: move('a', 3, 0) }), 2);
    expect(pos(r2.newState, 'a')).toEqual({ x: 2, y: 0 });
    expect(ofType(r2.events, 'stunned')).toHaveLength(1);
    expect(ofType(r2.events, 'intent').find((e) => e.raiderId === rid('a'))!.action).toBe('stunned');
    expect(r2.newState.raiders[rid('a')].stunned).toBe(0);

    // Recovered.
    const r3 = resolveTurn(r2.newState, orders({ a: move('a', 3, 0) }), 3);
    expect(pos(r3.newState, 'a')).toEqual({ x: 3, y: 0 });
  });

  it('a stunned raider gets no guard bonus and can be hit', () => {
    const s = place(place(game(field(2), 2), 'a', 2, 2, 2), 'b', 3, 2);
    s.raiders[rid('a')].stunned = 1;
    const { newState, events } = resolveTurn(s, orders({ a: guard('a'), b: attack('b', 2, 2) }), 1);
    expect(ofType(events, 'attack')[0].result).toBe('hit');
    expect(carried(newState, 'a')).toBe(1);
  });

  it('a stunned raider still banks if it is standing on its base', () => {
    const s = place(game(field(2), 2), 'a', 0, 6, 4);
    s.raiders[rid('a')].stunned = 1;
    const { newState } = resolveTurn(s, {}, 1);
    expect(newState.players.a.score).toBe(4);
  });

  it('SET TRAP arms a secret trap after triggers, spends a charge, and catches the next visitor', () => {
    const s = place(place(game(field(2), 2), 'a', 2, 2), 'b', 4, 2, 2);
    const r1 = resolveTurn(s, orders({ a: trap('a'), b: guard('b') }), 1);
    expect(r1.newState.traps).toEqual([{ pos: { x: 2, y: 2 }, ownerId: 'a' }]);
    expect(r1.newState.players.a.trapCharges).toBe(1);
    expect(r1.newState.raiders[rid('a')].stunned).toBe(0);
    expect(ofType(r1.events, 'trapSet')).toEqual([
      { phase: 'trap', type: 'trapSet', raiderId: rid('a'), at: { x: 2, y: 2 }, secret: true },
    ]);
    expect(ofType(r1.events, 'intent').find((e) => e.raiderId === rid('a'))!.secret).toBe(true);

    // a walks away (owner is immune anyway), b walks in twice.
    const r2 = resolveTurn(r1.newState, orders({ a: move('a', 1, 2), b: move('b', 3, 2) }), 2);
    const r3 = resolveTurn(r2.newState, orders({ a: guard('a'), b: move('b', 2, 2) }), 3);
    expect(ofType(r3.events, 'trapTriggered')[0]).toMatchObject({ raiderId: rid('b'), trapOwnerId: 'a', lootLost: 2 });
    expect(r3.newState.players.a.stats.trapVictims).toBe(1);
  });

  it('the owner of a trap is immune to it', () => {
    const s = place(game(field(2), 2), 'a', 2, 2, 2);
    s.traps.push({ pos: { x: 2, y: 2 }, ownerId: 'a' });
    const { newState, events } = resolveTurn(s, orders({ a: guard('a') }), 1);
    expect(ofType(events, 'trapTriggered')).toHaveLength(0);
    expect(carried(newState, 'a')).toBe(2);
    expect(newState.traps).toHaveLength(1);
  });

  it('owner immunity can be switched off in the rules', () => {
    const s = place(game(field(2), 2, { trapOwnerImmune: false }), 'a', 1, 2, 2);
    s.traps.push({ pos: { x: 2, y: 2 }, ownerId: 'a' });
    const { events } = resolveTurn(s, orders({ a: move('a', 2, 2) }), 1);
    expect(ofType(events, 'trapTriggered')).toHaveLength(1);
  });

  it('rejects SET TRAP with no charges, on a base, or on an existing trap', () => {
    const noCharges = place(game(field(2), 2), 'a', 2, 2);
    noCharges.players.a.trapCharges = 0;
    expect(ofType(resolveTurn(noCharges, orders({ a: trap('a') }), 1).events, 'autoGuard')[0].reason).toBe('noTrapCharges');

    const onBase = game(field(2), 2); // a starts on its base
    expect(ofType(resolveTurn(onBase, orders({ a: trap('a') }), 1).events, 'autoGuard')[0].reason).toBe('cannotTrapHere');

    const stacked = place(game(field(2), 2), 'a', 2, 2);
    stacked.traps.push({ pos: { x: 2, y: 2 }, ownerId: 'a' });
    const r = resolveTurn(stacked, orders({ a: trap('a') }), 1);
    expect(ofType(r.events, 'autoGuard')[0].reason).toBe('cannotTrapHere');
    expect(r.newState.players.a.trapCharges).toBe(2);
  });

  it('a raider bounced back onto its own start tile does not re-trigger anything', () => {
    // Traps only exist where nobody (but the immune owner) is standing, so a
    // bounce home is always safe. Sanity check with a trap under a guard.
    const s = place(place(game(field(2), 2, NO_ROLL), 'a', 2, 2, 1), 'b', 3, 2);
    s.traps.push({ pos: { x: 2, y: 2 }, ownerId: 'a' });
    const { events } = resolveTurn(s, orders({ a: guard('a'), b: move('b', 2, 2) }), 1);
    expect(ofType(events, 'trapTriggered')).toHaveLength(0);
  });

  it('only the clash winner reaches a trapped tile', () => {
    const s = place(place(game(field(2, ['...^...']), 2), 'a', 2, 0, 2), 'b', 4, 0, 2);
    const o = orders({ a: move('a', 3, 0), b: move('b', 3, 0) });
    const seed = findSeed(s, o, (r) => ofType(r.events, 'clash')[0].winnerId === rid('a'));
    const { newState, events } = resolveTurn(s, o, seed);
    expect(ofType(events, 'trapTriggered').map((e) => e.raiderId)).toEqual([rid('a')]);
    // a lost the 2 it carried; then scooped b's dropped coin in the loot step.
    expect(carried(newState, 'a')).toBe(1);
  });
});

describe('loot', () => {
  it('stepping onto a cache picks it all up', () => {
    const s = place(game(field(2, ['..3....']), 2), 'a', 1, 0, 1);
    const { newState, events } = resolveTurn(s, orders({ a: move('a', 2, 0) }), 1);
    expect(carried(newState, 'a')).toBe(4);
    expect(newState.loot).toEqual({});
    expect(ofType(events, 'pickup')).toEqual([
      { phase: 'loot', type: 'pickup', raiderId: rid('a'), at: { x: 2, y: 0 }, amount: 3 },
    ]);
  });

  it('a raider bounced back onto loot picks it up', () => {
    // Gold was dropped under a (e.g. by a leaver) and a tries to walk off it.
    const s = place(place(game(field(2), 2, NO_ROLL), 'a', 1, 0), 'b', 3, 0);
    s.loot[key({ x: 1, y: 0 })] = 2;
    const { newState, events } = resolveTurn(s, orders({ a: move('a', 2, 0), b: move('b', 2, 0) }), 1);
    expect(ofType(events, 'bounce').map((b) => b.raiderId)).toContain(rid('a'));
    expect(pos(newState, 'a')).toEqual({ x: 1, y: 0 });
    expect(carried(newState, 'a')).toBe(2);
  });

  it('gold on a tied, contested tile stays where it is', () => {
    const s = place(place(game(field(2, ['..3....']), 2, NO_ROLL), 'a', 1, 0), 'b', 3, 0);
    const { newState } = resolveTurn(s, orders({ a: move('a', 2, 0), b: move('b', 2, 0) }), 1);
    expect(newState.loot[key({ x: 2, y: 0 })]).toBe(3);
  });
});

describe('banking', () => {
  it('returning to your own base banks everything you carry', () => {
    const s = place(game(field(2), 2), 'a', 0, 5, 5);
    const { newState, events } = resolveTurn(s, orders({ a: move('a', 0, 6) }), 1);
    expect(newState.players.a.score).toBe(5);
    expect(carried(newState, 'a')).toBe(0);
    expect(ofType(events, 'bank')).toEqual([
      { phase: 'bank', type: 'bank', raiderId: rid('a'), playerId: 'a', amount: 5, newScore: 5 },
    ]);
  });

  it('standing on an opponent\'s base banks nothing', () => {
    const s = place(game(field(2), 2), 'a', 1, 5, 5);
    place(s, 'b', 3, 3);
    const { newState } = resolveTurn(s, orders({ a: move('a', 1, 6) }), 1);
    expect(newState.players.a.score).toBe(0);
    expect(carried(newState, 'a')).toBe(5);
  });

  it('gold picked up on your base this turn banks this turn', () => {
    const s = place(game(field(2), 2), 'a', 0, 5, 1);
    s.loot[key({ x: 0, y: 6 })] = 2;
    const { newState } = resolveTurn(s, orders({ a: move('a', 0, 6) }), 1);
    expect(newState.players.a.score).toBe(3);
  });

  it('a clash at your base door keeps you out and you bank nothing', () => {
    const s = place(place(game(field(2), 2, NO_ROLL), 'a', 0, 5, 3), 'b', 1, 6);
    const { newState } = resolveTurn(s, orders({ a: move('a', 0, 6), b: move('b', 0, 6) }), 1);
    expect(newState.players.a.score).toBe(0);
  });
});

describe('rounds and game over', () => {
  it('reports the round and advances it', () => {
    const s = game(field(2), 2);
    const { newState, events } = resolveTurn(s, {}, 1);
    expect(ofType(events, 'roundEnd')).toEqual([{ phase: 'end', type: 'roundEnd', round: 1, scores: { a: 0, b: 0 } }]);
    expect(newState.round).toBe(2);
    expect(newState.finished).toBe(false);
  });

  it('ends after the last round with the top scorer winning', () => {
    const s = game(field(2), 2, { maxRounds: 3 });
    s.round = 3;
    s.players.b.score = 4;
    const { newState, events } = resolveTurn(s, {}, 1);
    expect(newState.finished).toBe(true);
    expect(newState.winnerIds).toEqual(['b']);
    expect(ofType(events, 'gameOver')[0]).toMatchObject({ reason: 'rounds', winnerIds: ['b'] });
  });

  it('a tie on the final round shares the win', () => {
    const s = game(field(2), 2, { maxRounds: 1 });
    expect(resolveTurn(s, {}, 1).newState.winnerIds).toEqual(['a', 'b']);
  });

  it('reaching the gold target ends the game early', () => {
    const s = place(game(field(2), 2, { goldTarget: 5 }), 'a', 0, 5, 5);
    const { newState, events } = resolveTurn(s, orders({ a: move('a', 0, 6) }), 1);
    expect(newState.finished).toBe(true);
    expect(ofType(events, 'gameOver')[0]).toMatchObject({ reason: 'goldTarget', winnerIds: ['a'] });
  });

  it('events come out in reveal-phase order', () => {
    const s = place(place(game(field(2, ['..2....']), 2), 'a', 1, 0, 1), 'b', 3, 0);
    const { events } = resolveTurn(s, orders({ a: move('a', 2, 0), b: attack('b', 2, 0) }), 1);
    const order = ['intent', 'attack', 'move', 'trap', 'loot', 'bank', 'end'];
    const idx = events.map((e) => order.indexOf(e.phase));
    expect(idx).toEqual([...idx].sort((x, y) => x - y));
  });
});

describe('inactive raiders', () => {
  it('ignores raiders of players who left', () => {
    const s = place(place(game(field(2), 2), 'a', 2, 2), 'b', 3, 2);
    s.raiders[rid('b')].active = false;
    const { newState, events } = resolveTurn(s, orders({ a: move('a', 3, 2) }), 1);
    expect(pos(newState, 'a')).toEqual({ x: 3, y: 2 });
    expect(events.some((e) => 'raiderId' in e && e.raiderId === rid('b'))).toBe(false);
  });
});
