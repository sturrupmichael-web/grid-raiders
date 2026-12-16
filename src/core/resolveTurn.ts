import { inBounds, isAdjacent, isPassable, key, samePos, terrainAt } from './grid';
import { createRng, rollInt } from './rng';
import type {
  Action,
  AutoGuardReason,
  BounceEvent,
  ClashEvent,
  ClashParticipant,
  GameEvent,
  GameState,
  LootDropEvent,
  MoveEvent,
  Orders,
  PlayerId,
  Pos,
  Raider,
  RaiderId,
  TurnResult,
} from './types';

/** What a raider actually does this turn, after validation. */
interface Plan {
  action: Action | 'stunned';
  target?: Pos;
  origin: Pos;
  guarding: boolean;
  /** Where it is trying to end up. Equal to origin for anything but a live move. */
  dest: Pos;
}

/** A loot drop whose landing tile depends on where the winner finally stands. */
interface PendingDrop {
  loserId: RaiderId;
  winnerId: RaiderId;
  amount: number;
}

interface PendingClash {
  event: ClashEvent;
  bounces: BounceEvent[];
  drops: PendingDrop[];
}

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Resolve one round. Pure: never mutates `state`, and the same
 * (state, orders, rngSeed) always gives the same result.
 *
 * Order of resolution:
 *   0. Validate orders. Missing, spoofed or illegal orders become GUARD.
 *      Stunned raiders skip the turn.
 *   a. Attacks hit whoever stands on the target tile before anyone moves.
 *   b. Simultaneous movement. Swaps and shared destinations clash.
 *   c. Clash losers bounce back and drop gold onto the winner's tile.
 *   d. Traps trigger on raiders that end on them, then new traps are armed.
 *   e. A raider standing on gold picks it all up.
 *   f. Raiders on their own base bank everything they carry.
 */
export function resolveTurn(state: GameState, orders: Orders, rngSeed: number): TurnResult {
  const s: GameState = structuredClone(state);
  const events: GameEvent[] = [];
  if (s.finished) return { newState: s, events };

  const rng = createRng(rngSeed);
  const rules = s.rules;
  const raiders = Object.values(s.raiders)
    .filter((r) => r.active)
    .sort(byId);

  // ---- 0. Plans -----------------------------------------------------------
  const plans = new Map<RaiderId, Plan>();
  const trapTilesAtStart = new Set(s.traps.map((t) => key(t.pos)));

  for (const r of raiders) {
    const origin = { ...r.pos };
    if (r.stunned > 0) {
      r.stunned -= 1;
      plans.set(r.id, { action: 'stunned', origin, guarding: false, dest: origin });
      events.push({ phase: 'intent', type: 'intent', raiderId: r.id, action: 'stunned', from: origin });
      events.push({ phase: 'intent', type: 'stunned', raiderId: r.id });
      continue;
    }

    const order = orders[r.id];
    let reason: AutoGuardReason | null = null;
    if (!order) reason = 'noOrder';
    else if (order.playerId !== r.ownerId) reason = 'spoofed';
    else if (order.action === 'move') {
      if (!order.target || !isAdjacent(origin, order.target) || !isPassable(s, order.target)) reason = 'badTarget';
    } else if (order.action === 'attack') {
      if (!order.target || !isAdjacent(origin, order.target) || !inBounds(s, order.target)) reason = 'badTarget';
    } else if (order.action === 'trap') {
      if (s.players[r.ownerId].trapCharges <= 0) reason = 'noTrapCharges';
      else if (terrainAt(s, origin) === 'base' || trapTilesAtStart.has(key(origin))) reason = 'cannotTrapHere';
    } else if (order.action !== 'guard') reason = 'badTarget';

    const action: Action = reason ? 'guard' : order!.action;
    const target = action === 'move' || action === 'attack' ? { ...order!.target! } : undefined;
    plans.set(r.id, {
      action,
      target,
      origin,
      guarding: action === 'guard',
      dest: action === 'move' ? target! : origin,
    });
    events.push({
      phase: 'intent',
      type: 'intent',
      raiderId: r.id,
      action,
      from: origin,
      ...(target ? { target } : {}),
      ...(action === 'trap' ? { secret: true as const } : {}),
    });
    if (reason) events.push({ phase: 'intent', type: 'autoGuard', raiderId: r.id, reason });
  }

  const plan = (id: RaiderId) => plans.get(id)!;
  const stats = (r: Raider) => s.players[r.ownerId].stats;
  const dropLoot = (at: Pos, amount: number) => {
    if (amount > 0) s.loot[key(at)] = (s.loot[key(at)] ?? 0) + amount;
  };

  // ---- a. Attacks ---------------------------------------------------------
  const occupantAtStart = new Map<string, Raider>();
  for (const r of raiders) occupantAtStart.set(key(r.pos), r);

  for (const attacker of raiders) {
    const p = plan(attacker.id);
    if (p.action !== 'attack') continue;
    const victim = occupantAtStart.get(key(p.target!));
    if (!victim) {
      events.push({ phase: 'attack', type: 'attack', raiderId: attacker.id, target: p.target!, victimId: null, result: 'miss', lootDropped: 0 });
      continue;
    }
    const vp = plan(victim.id);
    if (vp.guarding) {
      events.push({ phase: 'attack', type: 'attack', raiderId: attacker.id, target: p.target!, victimId: victim.id, result: 'blocked', lootDropped: 0 });
      continue;
    }
    const dropped = Math.min(rules.dropOnLoss, victim.carried);
    victim.carried -= dropped;
    vp.dest = vp.origin; // a hit raider is staggered and its move is cancelled
    stats(attacker).attacksLanded += 1;
    stats(attacker).goldStolen += dropped;
    stats(victim).goldLost += dropped;
    events.push({ phase: 'attack', type: 'attack', raiderId: attacker.id, target: p.target!, victimId: victim.id, result: 'hit', lootDropped: dropped });
    if (dropped > 0) {
      // Attackers never move, so the gold lands where the attacker stands.
      dropLoot(attacker.pos, dropped);
      events.push({ phase: 'attack', type: 'lootDrop', raiderId: victim.id, at: { ...attacker.pos }, amount: dropped });
    }
  }

  // ---- b/c. Movement and clashes -----------------------------------------
  const isMover = (r: Raider) => !samePos(plan(r.id).dest, plan(r.id).origin);
  const movers = raiders.filter(isMover);
  const holders = new Map<string, Raider>(); // tiles held by raiders that chose not to move
  for (const r of raiders) if (!isMover(r)) holders.set(key(r.pos), r);

  /** Final position of every raider that is settled. */
  const settled = new Map<RaiderId, Pos>();
  /** Settled raiders that were trying to move and got sent back. */
  const bouncedBack = new Set<RaiderId>();
  for (const r of raiders) if (!isMover(r)) settled.set(r.id, plan(r.id).origin);

  const clashes: PendingClash[] = [];
  const blocked: BounceEvent[] = [];

  const participant = (r: Raider): ClashParticipant => {
    const p = plan(r.id);
    const roll = rollInt(rng, rules.clashRollMax);
    return {
      raiderId: r.id,
      from: p.origin,
      roll,
      guarding: p.guarding,
      strength: 1 + (p.guarding ? rules.guardBonus : 0) + roll,
    };
  };
  const pickWinner = (ps: ClashParticipant[]): RaiderId | null => {
    const top = Math.max(...ps.map((p) => p.strength));
    const best = ps.filter((p) => p.strength === top);
    return best.length === 1 ? best[0].raiderId : null;
  };
  const bounce = (r: Raider, cause: 'clash' | 'blocked'): BounceEvent => {
    const p = plan(r.id);
    settled.set(r.id, p.origin);
    bouncedBack.add(r.id);
    return { phase: 'move', type: 'bounce', raiderId: r.id, from: p.dest, to: p.origin, cause };
  };
  const dropsFrom = (losers: Raider[], winnerId: RaiderId | null): PendingDrop[] =>
    winnerId === null
      ? []
      : losers
          .filter((l) => !plan(l.id).guarding) // GUARD protects carried gold
          .map((l) => ({ loserId: l.id, winnerId, amount: Math.min(rules.dropOnLoss, l.carried) }))
          .filter((d) => d.amount > 0);

  // Swaps: two raiders trading places meet in the middle. Both end up back
  // where they started; the loser drops gold onto the winner's tile.
  const swapped = new Set<RaiderId>();
  for (let i = 0; i < movers.length; i++) {
    for (let j = i + 1; j < movers.length; j++) {
      const a = movers[i];
      const b = movers[j];
      if (swapped.has(a.id) || swapped.has(b.id)) continue;
      const pa = plan(a.id);
      const pb = plan(b.id);
      if (!samePos(pa.dest, pb.origin) || !samePos(pb.dest, pa.origin)) continue;
      swapped.add(a.id).add(b.id);
      const ps = [participant(a), participant(b)];
      const winnerId = pickWinner(ps);
      const losers = winnerId === null ? [] : [a, b].filter((r) => r.id !== winnerId);
      clashes.push({
        event: { phase: 'move', type: 'clash', kind: 'swap', at: pa.dest, between: [pa.origin, pb.origin], participants: ps, winnerId },
        bounces: [bounce(a, 'clash'), bounce(b, 'clash')],
        drops: dropsFrom(losers, winnerId),
      });
    }
  }

  // Tile contests, in reading order so the RNG is consumed deterministically.
  const contests = new Map<string, Raider[]>();
  for (const r of movers) {
    if (swapped.has(r.id)) continue;
    const k = key(plan(r.id).dest);
    contests.set(k, [...(contests.get(k) ?? []), r]);
  }
  const tileIndex = (k: string) => {
    const [x, y] = k.split(',').map(Number);
    return y * s.width + x;
  };
  const tentative = new Map<RaiderId, Pos>();

  for (const k of [...contests.keys()].sort((a, b) => tileIndex(a) - tileIndex(b))) {
    const entrants = contests.get(k)!;
    const holder = holders.get(k);
    const at = plan(entrants[0].id).dest;

    if (holder) {
      // Defending a held tile. The holder is never pushed off it; it can only
      // be robbed. Every entrant goes back, win or lose.
      const all = [holder, ...entrants];
      const ps = all.map(participant);
      const winnerId = pickWinner(ps);
      const losers = winnerId === null ? [] : all.filter((r) => r.id !== winnerId);
      clashes.push({
        event: { phase: 'move', type: 'clash', kind: 'defend', at, participants: ps, winnerId },
        bounces: entrants.map((r) => bounce(r, 'clash')),
        drops: dropsFrom(losers, winnerId),
      });
    } else if (entrants.length === 1) {
      tentative.set(entrants[0].id, at);
    } else {
      const ps = entrants.map(participant);
      const winnerId = pickWinner(ps);
      const losers = entrants.filter((r) => r.id !== winnerId);
      if (winnerId) tentative.set(winnerId, at);
      clashes.push({
        event: { phase: 'move', type: 'clash', kind: 'tile', at, participants: ps, winnerId },
        bounces: losers.map((r) => bounce(r, 'clash')),
        drops: dropsFrom(winnerId === null ? [] : losers, winnerId),
      });
    }
  }

  // Cascade: anyone who was sent back reclaims their starting tile, which
  // blocks whoever was about to step onto it. Repeat until stable.
  for (let changed = true; changed; ) {
    changed = false;
    const settledTiles = new Set([...settled.values()].map(key));
    for (const r of movers) {
      const t = tentative.get(r.id);
      if (t && settledTiles.has(key(t))) {
        tentative.delete(r.id);
        blocked.push(bounce(r, 'blocked'));
        changed = true;
        break; // settledTiles changed; rebuild it
      }
    }
  }
  for (const [id, pos] of tentative) settled.set(id, pos);

  // Apply final positions.
  const moveEvents: MoveEvent[] = [];
  for (const r of raiders) {
    const to = settled.get(r.id)!;
    if (!samePos(to, r.pos)) {
      moveEvents.push({ phase: 'move', type: 'move', raiderId: r.id, from: { ...r.pos }, to: { ...to } });
      r.pos = { ...to };
    }
  }
  events.push(...moveEvents);

  for (const c of clashes) {
    events.push(c.event);
    for (const p of c.event.participants) {
      const r = s.raiders[p.raiderId];
      stats(r).clashes += 1;
      if (p.raiderId === c.event.winnerId) stats(r).clashWins += 1;
    }
    events.push(...c.bounces);
    for (const d of c.drops) {
      const loser = s.raiders[d.loserId];
      const winner = s.raiders[d.winnerId];
      loser.carried -= d.amount;
      stats(loser).goldLost += d.amount;
      stats(winner).goldStolen += d.amount;
      dropLoot(winner.pos, d.amount);
      const ev: LootDropEvent = { phase: 'move', type: 'lootDrop', raiderId: loser.id, at: { ...winner.pos }, amount: d.amount };
      events.push(ev);
    }
  }
  events.push(...blocked);

  // ---- d. Traps -----------------------------------------------------------
  for (const r of raiders) {
    const idx = s.traps.findIndex(
      (t) => samePos(t.pos, r.pos) && !(rules.trapOwnerImmune && t.ownerId === r.ownerId),
    );
    if (idx < 0) continue;
    const [trap] = s.traps.splice(idx, 1);
    const lost = r.carried;
    r.carried = 0;
    r.stunned = rules.trapStunTurns;
    stats(r).trapsTriggered += 1;
    stats(r).goldLost += lost;
    if (trap.ownerId && s.players[trap.ownerId]) s.players[trap.ownerId].stats.trapVictims += 1;
    events.push({ phase: 'trap', type: 'trapTriggered', raiderId: r.id, at: { ...r.pos }, trapOwnerId: trap.ownerId, lootLost: lost });
  }
  // New traps arm after triggers, so the setter is never caught the same turn.
  for (const r of raiders) {
    if (plan(r.id).action !== 'trap') continue;
    s.traps.push({ pos: { ...r.pos }, ownerId: r.ownerId });
    s.players[r.ownerId].trapCharges -= 1;
    events.push({ phase: 'trap', type: 'trapSet', raiderId: r.id, at: { ...r.pos }, secret: true });
  }

  // ---- e. Loot pickup -----------------------------------------------------
  // Movement guarantees at most one raider per tile, so whoever stands on gold
  // is alone there. Gold on a tile left empty by a tied clash stays put.
  for (const r of raiders) {
    const k = key(r.pos);
    const amount = s.loot[k] ?? 0;
    if (amount <= 0) continue;
    delete s.loot[k];
    r.carried += amount;
    events.push({ phase: 'loot', type: 'pickup', raiderId: r.id, at: { ...r.pos }, amount });
  }

  // ---- f. Banking ---------------------------------------------------------
  for (const r of raiders) {
    if (r.carried <= 0 || s.bases[key(r.pos)] !== r.ownerId) continue;
    const player = s.players[r.ownerId];
    const amount = r.carried;
    player.score += amount;
    r.carried = 0;
    events.push({ phase: 'bank', type: 'bank', raiderId: r.id, playerId: player.id, amount, newScore: player.score });
  }

  // ---- End of round -------------------------------------------------------
  const scores: Record<PlayerId, number> = {};
  for (const p of Object.values(s.players)) scores[p.id] = p.score;
  events.push({ phase: 'end', type: 'roundEnd', round: s.round, scores });

  const contenders = Object.values(s.players);
  const leaders = (pool: typeof contenders) => {
    const top = Math.max(...pool.map((p) => p.score));
    return pool.filter((p) => p.score === top).map((p) => p.id).sort();
  };
  const reachedTarget = rules.goldTarget !== null ? contenders.filter((p) => p.score >= rules.goldTarget!) : [];

  if (reachedTarget.length > 0) {
    s.finished = true;
    s.winnerIds = leaders(reachedTarget);
    events.push({ phase: 'end', type: 'gameOver', winnerIds: s.winnerIds, reason: 'goldTarget' });
  } else if (s.round >= rules.maxRounds) {
    s.finished = true;
    s.winnerIds = leaders(contenders);
    events.push({ phase: 'end', type: 'gameOver', winnerIds: s.winnerIds, reason: 'rounds' });
  } else {
    s.round += 1;
  }

  return { newState: s, events };
}
