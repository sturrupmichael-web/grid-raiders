// Step 2: local hot-seat prototype. One browser, everyone takes turns entering
// orders, then the host-style reveal plays the events from resolveTurn.

import {
  createGame,
  inBounds,
  isAdjacent,
  isPassable,
  key,
  publicEvents,
  resolveTurn,
  terrainAt,
  type Action,
  type GameEvent,
  type GameState,
  type Orders,
  type PlayerId,
  type Pos,
  type RaiderId,
} from '../core';
import { theme, type PlayerLook } from '../config/theme';
import { MAP_9, mapFor } from '../config/maps';

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const S = theme.strings;

interface Fx {
  draw(ctx: CanvasRenderingContext2D, t: number, tile: number): void;
}

const app = {
  state: null as unknown as GameState,
  playerCount: 2,
  rounds: 12,
  mode: 'plan' as 'plan' | 'reveal' | 'over',
  turnIndex: 0,
  orders: {} as Orders,
  locked: new Set<PlayerId>(),
  draft: { action: null as Action | null, target: null as Pos | null },
  privacy: false,
  showTraps: false,
  // Reveal-time overrides
  pos: null as Record<RaiderId, Pos> | null,
  loot: null as Record<string, number> | null,
  fx: [] as Fx[],
  fxT: 0,
  intents: [] as GameEvent[],
  intentAlpha: 0,
  log: [] as string[],
};

const look = (pid: PlayerId): PlayerLook => theme.players[app.state.players[pid].colorIndex % theme.players.length];
const playerIds = () => Object.keys(app.state.players);
const raiderOf = (pid: PlayerId) => Object.values(app.state.raiders).find((r) => r.ownerId === pid && r.active)!;
const current = () => playerIds()[app.turnIndex];
const nameOf = (rid: RaiderId) => app.state.players[app.state.raiders[rid].ownerId].name;

// ---------------------------------------------------------------- canvas ----
const canvas = $<HTMLCanvasElement>('#board');
const ctx = canvas.getContext('2d')!;
let tile = 60;

function resize() {
  const w = canvas.parentElement!.clientWidth;
  const s = app.state;
  tile = w / s.width;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(tile * s.height * dpr);
  canvas.style.height = `${tile * s.height}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  draw();
}

const cx = (p: Pos) => (p.x + 0.5) * tile;
const cy = (p: Pos) => (p.y + 0.5) * tile;

function roundRect(x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function drawShape(c: CanvasRenderingContext2D, shape: PlayerLook['shape'], x: number, y: number, r: number) {
  c.beginPath();
  const poly = (n: number, rot: number, rr = r) => {
    for (let i = 0; i < n; i++) {
      const a = rot + (i * 2 * Math.PI) / n;
      c[i ? 'lineTo' : 'moveTo'](x + rr * Math.cos(a), y + rr * Math.sin(a));
    }
    c.closePath();
  };
  switch (shape) {
    case 'circle': c.arc(x, y, r * 0.85, 0, Math.PI * 2); break;
    case 'square': c.rect(x - r * 0.75, y - r * 0.75, r * 1.5, r * 1.5); break;
    case 'triangle': poly(3, -Math.PI / 2, r * 1.05); break;
    case 'diamond': poly(4, 0, r); break;
    case 'hexagon': poly(6, 0, r * 0.9); break;
    case 'star':
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const rr = i % 2 ? r * 0.45 : r;
        c[i ? 'lineTo' : 'moveTo'](x + rr * Math.cos(a), y + rr * Math.sin(a));
      }
      c.closePath();
      break;
    case 'cross': {
      const a = r * 0.32;
      c.rect(x - r * 0.9, y - a, r * 1.8, a * 2);
      c.rect(x - a, y - r * 0.9, a * 2, r * 1.8);
      break;
    }
    case 'ring':
      c.arc(x, y, r * 0.85, 0, Math.PI * 2);
      c.moveTo(x + r * 0.45, y);
      c.arc(x, y, r * 0.45, 0, Math.PI * 2, true);
      break;
  }
  c.fill('evenodd');
}

function drawCoin(x: number, y: number, r: number, label?: string) {
  ctx.fillStyle = '#8a5a00';
  ctx.beginPath();
  ctx.arc(x, y + r * 0.18, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffc93c';
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#ffe9a3';
  ctx.lineWidth = Math.max(1, r * 0.12);
  ctx.beginPath();
  ctx.arc(x, y, r * 0.68, 0, Math.PI * 2);
  ctx.stroke();
  if (label) {
    ctx.fillStyle = '#4a2f00';
    ctx.font = `${Math.round(r * 1.1)}px 'Lilita One', sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x, y + r * 0.06);
  }
}

function arrow(from: Pos, to: Pos, color: string, alpha: number, dashed = false) {
  const x1 = cx(from), y1 = cy(from), x2 = cx(to), y2 = cy(to);
  const ang = Math.atan2(y2 - y1, x2 - x1);
  const sx = x1 + Math.cos(ang) * tile * 0.32, sy = y1 + Math.sin(ang) * tile * 0.32;
  const ex = x2 - Math.cos(ang) * tile * 0.22, ey = y2 - Math.sin(ang) * tile * 0.22;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = tile * 0.12;
  ctx.lineCap = 'round';
  if (dashed) ctx.setLineDash([tile * 0.1, tile * 0.12]);
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.lineTo(ex - Math.cos(ang) * tile * 0.12, ey - Math.sin(ang) * tile * 0.12);
  ctx.stroke();
  ctx.setLineDash([]);
  const h = tile * 0.24;
  ctx.beginPath();
  ctx.moveTo(ex, ey);
  ctx.lineTo(ex - h * Math.cos(ang - 0.5), ey - h * Math.sin(ang - 0.5));
  ctx.lineTo(ex - h * Math.cos(ang + 0.5), ey - h * Math.sin(ang + 0.5));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function intentGlyph(e: Extract<GameEvent, { type: 'intent' }>, alpha: number) {
  const r = app.state.raiders[e.raiderId];
  const color = look(r.ownerId).color;
  if (e.action === 'move' && e.target) arrow(e.from, e.target, color, alpha);
  else if (e.action === 'attack' && e.target) {
    arrow(e.from, e.target, '#ff5a4e', alpha, true);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = '#ff5a4e';
    ctx.lineWidth = tile * 0.08;
    const x = cx(e.target), y = cy(e.target), k = tile * 0.18;
    ctx.beginPath();
    ctx.moveTo(x - k, y - k); ctx.lineTo(x + k, y + k);
    ctx.moveTo(x + k, y - k); ctx.lineTo(x - k, y + k);
    ctx.stroke();
    ctx.restore();
  } else if (e.action === 'hold' || e.action === 'guard' || e.action === 'trap') {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = tile * 0.07;
    ctx.setLineDash([tile * 0.08, tile * 0.08]);
    ctx.beginPath();
    ctx.arc(cx(e.from), cy(e.from), tile * 0.46, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}

function draw() {
  const s = app.state;
  if (!s) return;
  const W = s.width * tile, H = s.height * tile;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#0b161d';
  roundRect(0, 0, W, H, 18);
  ctx.fill();

  // Tiles
  for (let y = 0; y < s.height; y++) {
    for (let x = 0; x < s.width; x++) {
      const p = { x, y };
      const t = terrainAt(s, p);
      const px = x * tile, py = y * tile, g = tile * 0.05;
      if (t === 'wall') {
        ctx.fillStyle = '#3b4a52';
        roundRect(px + g, py + g * 2, tile - g * 2, tile - g * 3, tile * 0.18);
        ctx.fill();
        ctx.fillStyle = '#56666e';
        roundRect(px + g, py + g, tile - g * 2, tile - g * 4, tile * 0.18);
        ctx.fill();
        continue;
      }
      ctx.fillStyle = (x + y) % 2 ? '#1f3a45' : '#22404c';
      roundRect(px + g, py + g, tile - g * 2, tile - g * 2, tile * 0.14);
      ctx.fill();
      const owner = s.bases[key(p)];
      if (owner) {
        const c = look(owner).color;
        ctx.save();
        ctx.globalAlpha = 0.28;
        ctx.fillStyle = c;
        roundRect(px + g, py + g, tile - g * 2, tile - g * 2, tile * 0.14);
        ctx.fill();
        ctx.restore();
        ctx.strokeStyle = c;
        ctx.lineWidth = tile * 0.06;
        roundRect(px + g * 2, py + g * 2, tile - g * 4, tile - g * 4, tile * 0.12);
        ctx.stroke();
      }
    }
  }

  // Loot
  const loot = app.loot ?? s.loot;
  for (const [k, amt] of Object.entries(loot)) {
    if (amt <= 0) continue;
    const [x, y] = k.split(',').map(Number);
    drawCoin((x + 0.5) * tile, (y + 0.5) * tile, tile * 0.26, String(amt));
  }

  // Traps: only for the debug toggle, never on the real TV.
  if (app.showTraps) {
    for (const t of s.traps) {
      ctx.save();
      ctx.globalAlpha = 0.8;
      ctx.strokeStyle = '#ff5a4e';
      ctx.lineWidth = tile * 0.05;
      const x = cx(t.pos), y = cy(t.pos), k = tile * 0.3;
      ctx.beginPath();
      for (let i = 0; i <= 6; i++) ctx.lineTo(x - k + (i * 2 * k) / 6, y + (i % 2 ? -k * 0.4 : k * 0.4));
      ctx.stroke();
      ctx.restore();
    }
  }

  // Planning highlights
  if (app.mode === 'plan' && !overlayOpen()) {
    const r = raiderOf(current());
    for (const d of [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }]) {
      const p = { x: r.pos.x + d.x, y: r.pos.y + d.y };
      if (!inBounds(s, p)) continue;
      const sel = app.draft.target && key(app.draft.target) === key(p);
      ctx.strokeStyle = sel ? '#ffc93c' : '#ffffff55';
      ctx.lineWidth = sel ? tile * 0.08 : tile * 0.035;
      roundRect(p.x * tile + tile * 0.08, p.y * tile + tile * 0.08, tile * 0.84, tile * 0.84, tile * 0.14);
      ctx.stroke();
    }
    const o = app.orders[r.id];
    const pending = app.draft.action
      ? { action: app.draft.action, target: app.draft.target ?? undefined }
      : o;
    if (pending) {
      intentGlyph({ phase: 'intent', type: 'intent', raiderId: r.id, action: pending.action, from: r.pos, target: pending.target }, 0.9);
    }
  }

  // Intents during reveal
  for (const e of app.intents) if (e.type === 'intent') intentGlyph(e, app.intentAlpha);

  // Raiders
  for (const r of Object.values(s.raiders)) {
    if (!r.active) continue;
    const p = app.pos?.[r.id] ?? r.pos;
    const lk = look(r.ownerId);
    const x = cx(p), y = cy(p), rad = tile * 0.34;
    const isCurrent = app.mode === 'plan' && r.ownerId === current() && !overlayOpen();
    if (isCurrent) {
      ctx.save();
      ctx.globalAlpha = 0.35 + 0.25 * Math.sin(performance.now() / 250);
      ctx.fillStyle = '#ffc93c';
      ctx.beginPath();
      ctx.arc(x, y, rad * 1.35, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = '#0006';
    ctx.beginPath();
    ctx.ellipse(x, y + rad * 0.9, rad * 0.9, rad * 0.3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = lk.color;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#0b161d';
    ctx.lineWidth = tile * 0.05;
    ctx.stroke();
    ctx.fillStyle = '#0b161d';
    drawShape(ctx, lk.shape, x, y, rad * 0.55);
    if (r.carried > 0) drawCoin(x + rad * 0.8, y - rad * 0.8, tile * 0.15, String(r.carried));
    if (r.stunned > 0) {
      ctx.fillStyle = '#fff';
      ctx.font = `${Math.round(tile * 0.22)}px 'Lilita One', sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('✶ ✶', x, y - rad * 1.15);
    }
  }

  for (const f of app.fx) f.draw(ctx, app.fxT, tile);
}

function loop() {
  if (app.mode === 'plan') draw();
  requestAnimationFrame(loop);
}

// --------------------------------------------------------------- effects ----
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerpPos = (a: Pos, b: Pos, t: number): Pos => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) });

function floatText(at: Pos, text: string, color: string, delay = 0): Fx {
  return {
    draw(c, t, tl) {
      const k = Math.min(1, Math.max(0, (t - delay) / (1 - delay)));
      if (k <= 0) return;
      c.save();
      c.globalAlpha = k < 0.8 ? 1 : (1 - k) / 0.2;
      c.font = `${Math.round(tl * 0.42)}px 'Lilita One', sans-serif`;
      c.textAlign = 'center';
      c.lineWidth = tl * 0.08;
      c.strokeStyle = '#000c';
      const x = (at.x + 0.5) * tl, y = (at.y + 0.5) * tl - k * tl * 0.7;
      c.strokeText(text, x, y);
      c.fillStyle = color;
      c.fillText(text, x, y);
      c.restore();
    },
  };
}

function burst(at: Pos, color: string, start = 0, size = 1): Fx {
  return {
    draw(c, t, tl) {
      const k = (t - start) / (1 - start);
      if (k <= 0 || k >= 1) return;
      const x = (at.x + 0.5) * tl, y = (at.y + 0.5) * tl;
      c.save();
      c.globalAlpha = 1 - k;
      c.strokeStyle = color;
      c.lineWidth = tl * 0.07;
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2 + 0.3;
        const r1 = tl * size * (0.15 + k * 0.4), r2 = tl * size * (0.3 + k * 0.6);
        c.beginPath();
        c.moveTo(x + Math.cos(a) * r1, y + Math.sin(a) * r1);
        c.lineTo(x + Math.cos(a) * r2, y + Math.sin(a) * r2);
        c.stroke();
      }
      c.restore();
    },
  };
}

function flyingCoin(from: Pos, to: Pos, start: number, amount: number): Fx {
  return {
    draw(_c, t, tl) {
      const k = (t - start) / (1 - start);
      if (k <= 0 || k >= 1) return;
      const p = lerpPos(from, to, ease(k));
      const hop = Math.sin(k * Math.PI) * tl * 0.6;
      drawCoin((p.x + 0.5) * tl, (p.y + 0.5) * tl - hop, tl * 0.18, String(amount));
    },
  };
}

function jaws(at: Pos): Fx {
  return {
    draw(c, t, tl) {
      const x = (at.x + 0.5) * tl, y = (at.y + 0.5) * tl, w = tl * 0.42;
      const close = Math.min(1, t * 3);
      c.save();
      c.globalAlpha = t > 0.8 ? (1 - t) / 0.2 : 1;
      c.fillStyle = '#ff5a4e';
      for (const dir of [-1, 1]) {
        c.beginPath();
        const yy = y + dir * w * (1 - close) * 0.9;
        for (let i = 0; i <= 6; i++) {
          c.lineTo(x - w + (i * 2 * w) / 6, yy + (i % 2 ? -dir * w * 0.35 : 0));
        }
        c.lineTo(x + w, yy + dir * w * 0.25);
        c.lineTo(x - w, yy + dir * w * 0.25);
        c.closePath();
        c.fill();
      }
      c.restore();
    },
  };
}

function animate(ms: number, frame?: (t: number) => void): Promise<void> {
  const dur = reduceMotion ? Math.min(ms, 250) : ms;
  return new Promise((res) => {
    const t0 = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / dur);
      app.fxT = t;
      frame?.(t);
      draw();
      if (t < 1) requestAnimationFrame(step);
      else res();
    };
    requestAnimationFrame(step);
  });
}

async function banner(text: string, ms = 900) {
  const b = $('#banner');
  b.textContent = text;
  b.classList.add('show');
  await sleep(reduceMotion ? 300 : ms);
  b.classList.remove('show');
}

// ---------------------------------------------------------------- reveal ----
async function reveal() {
  if (app.mode !== 'plan') return;
  app.mode = 'reveal';
  app.draft = { action: null, target: null };
  renderPanel();

  const prev = app.state;
  const seed = Math.floor(Math.random() * 2 ** 31);
  const { newState, events: raw } = resolveTurn(prev, app.orders, seed);
  const events = publicEvents(raw);
  const of = <T extends GameEvent['type']>(t: T) => events.filter((e): e is Extract<GameEvent, { type: T }> => e.type === t);

  app.pos = Object.fromEntries(Object.values(prev.raiders).map((r) => [r.id, { ...r.pos }]));
  await banner(S.events.reveal, 700);

  // Intent arrows, all at once
  app.intents = of('intent');
  await animate(450, (t) => (app.intentAlpha = ease(t)));
  await sleep(reduceMotion ? 200 : 900);

  // Attacks
  const attacks = of('attack');
  if (attacks.length) {
    app.fx = [];
    for (const a of attacks) {
      const color = a.result === 'hit' ? '#ff5a4e' : a.result === 'blocked' ? '#9fd8ff' : '#cccccc';
      const label = a.result === 'hit' ? S.events.attackHit : a.result === 'blocked' ? S.events.attackBlocked : S.events.attackMiss;
      app.fx.push(burst(a.target, color, 0.2), floatText(a.target, label, color, 0.25));
    }
    for (const d of of('lootDrop').filter((d) => d.phase === 'attack')) {
      app.fx.push(flyingCoin(prev.raiders[d.raiderId].pos, d.at, 0.4, d.amount));
    }
    await animate(1100);
  }

  // Movement, clashes and bounces
  const moves = of('move');
  const bounces = of('bounce');
  const clashes = of('clash');
  app.fx = [];
  for (const c of clashes) {
    const at = c.kind === 'swap' && c.between
      ? { x: (c.between[0].x + c.between[1].x) / 2, y: (c.between[0].y + c.between[1].y) / 2 }
      : c.at;
    app.fx.push(burst(at, '#ffffff', 0.4, 1.3), floatText(at, S.events.clash, '#ffc93c', 0.42));
    for (const p of c.participants) {
      const fp = prev.raiders[p.raiderId].pos;
      const tag = `${p.strength}${p.raiderId === c.winnerId ? '★' : ''}`;
      app.fx.push(floatText({ x: lerp(fp.x, at.x, 0.3), y: lerp(fp.y, at.y, 0.3) - 0.3 }, tag, look(prev.raiders[p.raiderId].ownerId).color, 0.5));
    }
  }
  for (const d of of('lootDrop').filter((d) => d.phase === 'move')) {
    app.fx.push(flyingCoin(prev.raiders[d.raiderId].pos, d.at, 0.55, d.amount));
  }
  for (const b of bounces.filter((b) => b.cause === 'blocked')) app.fx.push(floatText(b.to, S.events.blocked, '#cfd8dc', 0.5));
  if (moves.length || bounces.length) {
    await animate(1300, (t) => {
      app.intentAlpha = 1 - t;
      for (const m of moves) app.pos![m.raiderId] = lerpPos(m.from, m.to, ease(Math.min(1, t * 1.6)));
      for (const b of bounces) {
        const reach = b.cause === 'blocked' ? 0.3 : 0.48;
        const k = Math.sin(Math.min(1, t * 1.25) * Math.PI) * reach;
        app.pos![b.raiderId] = lerpPos(b.to, b.from, k);
      }
    });
  }
  app.intents = [];
  app.pos = Object.fromEntries(Object.values(newState.raiders).map((r) => [r.id, { ...r.pos }]));
  // Show the gold on the ground as it lies before pickups.
  const ground: Record<string, number> = { ...newState.loot };
  for (const p of of('pickup')) ground[key(p.at)] = (ground[key(p.at)] ?? 0) + p.amount;
  app.loot = ground;
  draw();

  // Traps
  const traps = of('trapTriggered');
  if (traps.length) {
    app.fx = traps.flatMap((t) => [jaws(t.at), floatText(t.at, `${S.events.trapTriggered}${t.lootLost ? ` -${t.lootLost}` : ''}`, '#ff5a4e', 0.3)]);
    await animate(1200);
  }

  // Loot
  const pickups = of('pickup');
  if (pickups.length) {
    app.loot = newState.loot;
    app.fx = pickups.map((p) => floatText(p.at, S.events.pickup.replace('{amount}', String(p.amount)), '#ffc93c'));
    await animate(900);
  }

  // Banking
  const banks = of('bank');
  if (banks.length) {
    app.fx = banks.flatMap((b) => [burst(newState.raiders[b.raiderId].pos, '#ffc93c', 0, 1.2), floatText(newState.raiders[b.raiderId].pos, S.events.bank.replace('{amount}', String(b.amount)), '#ffc93c', 0.1)]);
    await animate(1100);
  }

  app.fx = [];
  app.pos = null;
  app.loot = null;
  app.state = newState;
  logRound(prev, raw, seed);
  app.orders = {};
  app.locked.clear();
  app.turnIndex = 0;
  draw();

  if (newState.finished) {
    app.mode = 'over';
    renderPanel();
    showGameOver();
    return;
  }
  await banner(`Round ${newState.round}`, 700);
  app.mode = 'plan';
  renderPanel();
  if (app.privacy) showPass();
}

// ------------------------------------------------------------------- log ----
function logRound(prev: GameState, events: GameEvent[], seed: number) {
  const lines: string[] = [`<p class="r">Round ${prev.round} <span class="dim">(seed ${seed})</span></p>`];
  const n = (rid: RaiderId) => esc(nameOf(rid));
  for (const e of events) {
    switch (e.type) {
      case 'intent': {
        const verb = e.action === 'move' || e.action === 'attack' ? `${S.actions[e.action].toLowerCase()} → ${e.target!.x},${e.target!.y}` : S.actions[e.action].toLowerCase();
        lines.push(`<p class="dim">${n(e.raiderId)}: ${verb}</p>`);
        break;
      }
      case 'autoGuard': lines.push(`<p>${n(e.raiderId)} auto-guarded (${e.reason})</p>`); break;
      case 'attack': lines.push(`<p>${n(e.raiderId)} attacks ${e.victimId ? n(e.victimId) : 'nothing'}: ${e.result}${e.lootDropped ? `, knocks ${e.lootDropped} gold loose` : ''}</p>`); break;
      case 'clash': {
        const ps = e.participants.map((p) => `${n(p.raiderId)} ${p.strength}${p.guarding ? ' (guard)' : ''}`).join(' vs ');
        lines.push(`<p><b>Clash</b> (${e.kind}): ${ps}. ${e.winnerId ? `${n(e.winnerId)} wins` : 'Tie, everyone bounces'}</p>`);
        break;
      }
      case 'bounce': if (e.cause === 'blocked') lines.push(`<p>${n(e.raiderId)} is blocked</p>`); break;
      case 'lootDrop': lines.push(`<p>${n(e.raiderId)} drops ${e.amount} gold</p>`); break;
      case 'trapTriggered': lines.push(`<p><b>Trap!</b> ${n(e.raiderId)} loses ${e.lootLost} gold and is stunned</p>`); break;
      case 'trapSet': lines.push(`<p class="dim">${n(e.raiderId)} set a hidden trap</p>`); break;
      case 'pickup': lines.push(`<p>${n(e.raiderId)} picks up ${e.amount} gold</p>`); break;
      case 'bank': lines.push(`<p><b>${esc(app.state.players[e.playerId].name)} banks ${e.amount}</b> (score ${e.newScore})</p>`); break;
      case 'stunned': lines.push(`<p>${n(e.raiderId)} is stunned and skips</p>`); break;
    }
  }
  app.log = [...lines, ...app.log].slice(0, 400);
}

// ----------------------------------------------------------------- panel ----
function tokenCanvas(pid: PlayerId) {
  const c = document.createElement('canvas');
  const dpr = window.devicePixelRatio || 1;
  c.width = c.height = 40 * dpr;
  const g = c.getContext('2d')!;
  g.scale(dpr, dpr);
  const lk = look(pid);
  g.fillStyle = lk.color;
  g.beginPath();
  g.arc(20, 20, 18, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#0b161d';
  drawShape(g, lk.shape, 20, 20, 10);
  return c;
}

function validTargets() {
  const r = raiderOf(current());
  const t = app.draft.target;
  const s = app.state;
  const onBase = terrainAt(s, r.pos) === 'base';
  const hasTrap = s.traps.some((tr) => key(tr.pos) === key(r.pos));
  return {
    move: !!t && isAdjacent(r.pos, t) && isPassable(s, t),
    attack: !!t && isAdjacent(r.pos, t) && inBounds(s, t),
    guard: true,
    trap: s.players[current()].trapCharges > 0 && !onBase && !hasTrap,
  };
}

function renderPanel() {
  const s = app.state;
  $('#round').innerHTML = `Round <b>${Math.min(s.round, s.rules.maxRounds)}</b> of ${s.rules.maxRounds}`;

  const list = $('#players');
  list.innerHTML = '';
  playerIds().forEach((pid, i) => {
    const p = s.players[pid];
    const r = raiderOf(pid);
    const b = document.createElement('button');
    b.className = `player${app.mode === 'plan' && i === app.turnIndex ? ' active' : ''}`;
    b.disabled = app.mode !== 'plan';
    const badge = app.locked.has(pid) ? `<span class="badge">locked</span>` : app.mode === 'plan' ? `<span class="badge wait">planning</span>` : '';
    b.innerHTML = `<span></span><span><span class="name">${esc(p.name)}</span>${badge}<br><span class="sub">carrying ${r.carried} · traps ${p.trapCharges}${r.stunned ? ' · stunned' : ''}</span></span><span class="score">${p.score}</span>`;
    b.firstElementChild!.replaceWith(tokenCanvas(pid));
    b.onclick = () => selectPlayer(i);
    list.append(b);
  });

  const plan = $('#plan');
  if (app.mode !== 'plan') {
    plan.innerHTML = `<h2>${app.mode === 'over' ? 'Game over' : S.watchScreen}</h2><p class="hint">${app.mode === 'over' ? 'Start a new game from the top bar.' : 'Resolving every order at once…'}</p>`;
  } else {
    const pid = current();
    const p = s.players[pid];
    const r = raiderOf(pid);
    const v = validTargets();
    const chosen = app.draft.action ?? app.orders[r.id]?.action ?? null;
    const actions: Action[] = ['move', 'attack', 'guard', 'trap'];
    plan.innerHTML = `
      <h2 style="color:${look(pid).color}">${esc(p.name)}'s orders</h2>
      <p class="hint">${r.stunned ? 'Stunned: this raider skips the turn whatever you pick.' : 'Tap a tile next to your raider, then pick an action.'}</p>
      <div class="actions">${actions
        .map((a) => `<button class="action" data-a="${a}" aria-pressed="${chosen === a}" ${v[a] ? '' : 'disabled'}>${S.actions[a]}${a === 'trap' ? ` (${p.trapCharges})` : ''}</button>`)
        .join('')}</div>
      <div class="row">
        <button class="btn primary" id="lock" ${app.draft.action ? '' : 'disabled'}>${S.lockIn}</button>
      </div>
      <p class="hint" style="margin-top:10px">${app.locked.size} of ${playerIds().length} locked. Anyone not locked will GUARD.</p>
      <div class="row" style="margin-top:10px">
        <button class="btn" id="bots">Random orders for the rest</button>
        <button class="btn primary" id="reveal">Reveal</button>
      </div>`;
    plan.querySelectorAll<HTMLButtonElement>('.action').forEach((b) => {
      b.onclick = () => {
        app.draft.action = b.dataset.a as Action;
        renderPanel();
      };
    });
    $('#lock').onclick = lockIn;
    $('#bots').onclick = randomRest;
    $('#reveal').onclick = reveal;
  }
  $('#log').innerHTML = app.log.join('') || '<p class="dim">The round-by-round breakdown appears here.</p>';
}

function selectPlayer(i: number) {
  if (app.mode !== 'plan') return;
  app.turnIndex = i;
  app.draft = { action: null, target: null };
  renderPanel();
  if (app.privacy) showPass();
}

function lockIn() {
  const pid = current();
  const r = raiderOf(pid);
  const a = app.draft.action;
  if (!a) return;
  app.orders[r.id] = { playerId: pid, action: a, ...(a === 'move' || a === 'attack' ? { target: app.draft.target! } : {}) };
  app.locked.add(pid);
  app.draft = { action: null, target: null };
  const ids = playerIds();
  const next = ids.findIndex((id, i) => i > app.turnIndex && !app.locked.has(id));
  const wrap = ids.findIndex((id) => !app.locked.has(id));
  const n = next >= 0 ? next : wrap;
  if (n >= 0) {
    app.turnIndex = n;
    renderPanel();
    if (app.privacy) showPass();
  } else {
    renderPanel();
    reveal();
  }
}

function randomRest() {
  const s = app.state;
  for (const pid of playerIds()) {
    if (app.locked.has(pid)) continue;
    const r = raiderOf(pid);
    const opts: { action: Action; target?: Pos }[] = [{ action: 'guard' }];
    for (const d of [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }]) {
      const t = { x: r.pos.x + d.x, y: r.pos.y + d.y };
      if (isPassable(s, t)) opts.push({ action: 'move', target: t }, { action: 'move', target: t });
      if (inBounds(s, t) && Object.values(s.raiders).some((o) => o.active && key(o.pos) === key(t))) opts.push({ action: 'attack', target: t });
    }
    if (s.players[pid].trapCharges > 0 && terrainAt(s, r.pos) !== 'base' && Math.random() < 0.3) opts.push({ action: 'trap' });
    const pick = opts[Math.floor(Math.random() * opts.length)];
    app.orders[r.id] = { playerId: pid, ...pick };
    app.locked.add(pid);
  }
  renderPanel();
}

canvas.addEventListener('click', (ev) => {
  if (app.mode !== 'plan') return;
  const rect = canvas.getBoundingClientRect();
  const p = { x: Math.floor((ev.clientX - rect.left) / tile), y: Math.floor((ev.clientY - rect.top) / tile) };
  const r = raiderOf(current());
  if (key(p) === key(r.pos)) {
    app.draft = { action: 'guard', target: null };
  } else if (isAdjacent(r.pos, p) && inBounds(app.state, p)) {
    const occupied = Object.values(app.state.raiders).some((o) => o.active && o.id !== r.id && key(o.pos) === key(p));
    const keep = app.draft.action === 'move' || app.draft.action === 'attack' ? app.draft.action : null;
    let action: Action = keep ?? (occupied ? 'attack' : 'move');
    if (action === 'move' && !isPassable(app.state, p)) action = 'attack';
    app.draft = { action, target: p };
  } else return;
  renderPanel();
});

// -------------------------------------------------------------- overlays ----
const overlay = $('#overlay');
const overlayOpen = () => !overlay.hidden;

function showOverlay(html: string, onOk: () => void, ok = 'Continue') {
  overlay.innerHTML = `<div class="card">${html}<div class="row" style="margin-top:14px"><button class="btn primary" id="ok">${ok}</button></div></div>`;
  overlay.hidden = false;
  const btn = $<HTMLButtonElement>('#ok');
  btn.focus();
  btn.onclick = () => {
    overlay.hidden = true;
    onOk();
  };
}

function showPass() {
  const p = app.state.players[current()];
  showOverlay(`<h2 style="color:${look(p.id).color}">Pass to ${esc(p.name)}</h2><p class="hint">Everyone else look away.</p>`, renderPanel, `I'm ${esc(p.name)}`);
}

function showGameOver() {
  const s = app.state;
  const ps = Object.values(s.players).sort((a, b) => b.score - a.score);
  const best = (f: (p: (typeof ps)[number]) => number, label: string) => {
    const top = Math.max(...ps.map(f));
    if (top <= 0) return '';
    return `<p><b>${label}:</b> ${ps.filter((p) => f(p) === top).map((p) => esc(p.name)).join(', ')} (${top})</p>`;
  };
  showOverlay(
    `<h2>${s.winnerIds.map((id) => esc(s.players[id].name)).join(' & ')} win${s.winnerIds.length > 1 ? '' : 's'}!</h2>
     <ol>${ps.map((p) => `<li><b>${esc(p.name)}</b>: ${p.score} gold</li>`).join('')}</ol>
     ${best((p) => p.stats.clashes, S.stats.mostClashes)}
     ${best((p) => p.stats.goldStolen, S.stats.biggestThief)}
     ${best((p) => p.stats.trapsTriggered, S.stats.mostTrapped)}
     ${best((p) => p.stats.trapVictims, S.stats.bestTrapper)}`,
    newGame,
    'Play again',
  );
}

// ------------------------------------------------------------------ boot ----
function newGame() {
  const n = app.playerCount;
  const players = Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, name: theme.players[i].label, colorIndex: i }));
  app.state = createGame(mapFor(MAP_9, n), players, { maxRounds: app.rounds });
  app.mode = 'plan';
  app.orders = {};
  app.locked.clear();
  app.turnIndex = 0;
  app.draft = { action: null, target: null };
  app.log = [];
  resize();
  renderPanel();
  if (app.privacy) showPass();
}

export function startHotseat() {
  const pc = $<HTMLSelectElement>('#playerCount');
  const rc = $<HTMLSelectElement>('#roundCount');
  pc.onchange = () => { app.playerCount = Number(pc.value); newGame(); };
  rc.onchange = () => { app.rounds = Number(rc.value); newGame(); };
  $('#newGame').onclick = newGame;
  const priv = $<HTMLInputElement>('#privacy');
  priv.onchange = () => { app.privacy = priv.checked; };
  const traps = $<HTMLInputElement>('#showTraps');
  traps.onchange = () => { app.showTraps = traps.checked; draw(); };
  new ResizeObserver(resize).observe(canvas.parentElement!);
  newGame();
  document.fonts?.ready.then(draw);
  requestAnimationFrame(loop);
  showOverlay(
    `<h2>${S.title}</h2><p>${S.tagline}</p>
     <ol>
       <li>Each player taps a tile next to their raider, picks an action and locks in.</li>
       <li>Or lock in one player and hit <b>Random orders for the rest</b> to play solo.</li>
       <li>Grab gold, carry it home to your glowing base to bank it, and watch out for hidden traps.</li>
     </ol>`,
    () => {},
    'Start',
  );
}
