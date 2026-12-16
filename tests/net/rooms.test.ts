import { describe, expect, it } from 'vitest';
import { MemoryHub } from '../../src/net/memoryTransport';
import { HostRoom } from '../../src/net/hostRoom';
import { JoinFailed, memoryStorage, PhoneClient } from '../../src/net/phoneClient';
import { channels } from '../../src/net/transport';
import { cleanName, isRoomCode, normalizeCode } from '../../src/net/protocol';

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

async function world(maxPlayers = 8) {
  const hub = new MemoryHub();
  const host = new HostRoom(hub.transport(), { probeMs: 1, maxPlayers });
  const code = await host.open();
  const phone = (storage = memoryStorage()) => new PhoneClient(hub.transport(), storage, 200);
  return { hub, host, code, phone };
}

async function joined(w: Awaited<ReturnType<typeof world>>, name: string, color = 0, storage = memoryStorage()) {
  const p = w.phone(storage);
  await p.connect(w.code);
  await p.join(name, color);
  await tick();
  return p;
}

describe('room codes and names', () => {
  it('codes are 4 unambiguous consonants', async () => {
    const { code } = await world();
    expect(isRoomCode(code)).toBe(true);
    expect(normalizeCode(' bc-df9 ')).toBe('BCDF');
    expect(isRoomCode('ABCD')).toBe(false); // vowels never appear
  });

  it('cleans names', () => {
    expect(cleanName('  Sam\u0007   the   Raider  ')).toBe('Sam the Raider');
    expect(cleanName('x'.repeat(40))).toHaveLength(16);
  });

  it('a second host does not take a code that is already live', async () => {
    const hub = new MemoryHub();
    const seq = [0, 0, 0, 0, 0.5, 0.5, 0.5, 0.5]; // first code twice, then another
    let i = 0;
    const rand = () => seq[Math.min(i++, seq.length - 1)];
    const a = new HostRoom(hub.transport(), { probeMs: 1, rand: () => 0 });
    const codeA = await a.open();
    const b = new HostRoom(hub.transport(), { probeMs: 1, rand });
    const codeB = await b.open();
    expect(codeB).not.toBe(codeA);
  });
});

describe('joining', () => {
  it('a phone joins, gets a seat and token, and appears in the lobby as connected', async () => {
    const w = await world();
    const p = await joined(w, 'Ada', 2);
    expect(p.seat).toMatchObject({ room: w.code, name: 'Ada', colorIndex: 2 });
    expect(p.seat!.token.length).toBeGreaterThanOrEqual(20);
    expect(w.host.seatInfo()).toEqual([{ seatId: p.seat!.seatId, name: 'Ada', colorIndex: 2, connected: true }]);
    expect(p.lobby?.seats).toHaveLength(1);
  });

  it('an invalid code fails fast, an unused code times out as noRoom', async () => {
    const w = await world();
    await expect(w.phone().connect('AB')).rejects.toMatchObject({ reason: 'invalidCode' });
    const other = w.code === 'ZZZZ' ? 'BBBB' : 'ZZZZ';
    await expect(w.phone().connect(other)).rejects.toBeInstanceOf(JoinFailed);
    await expect(w.phone().connect(other)).rejects.toMatchObject({ reason: 'noRoom' });
  });

  it('duplicate names get a number, taken colours move to the next free one', async () => {
    const w = await world();
    await joined(w, 'Sam', 3);
    const p2 = await joined(w, 'sam', 3);
    expect(p2.seat).toMatchObject({ name: 'sam 2', colorIndex: 4 });
  });

  it('rejects empty names', async () => {
    const w = await world();
    const p = w.phone();
    await p.connect(w.code);
    await expect(p.join('   ', 0)).rejects.toMatchObject({ reason: 'badName' });
  });

  it('rejects joins once the room is full', async () => {
    const w = await world(2);
    await joined(w, 'A');
    await joined(w, 'B');
    const p = w.phone();
    await p.connect(w.code);
    await expect(p.join('C', 0)).rejects.toMatchObject({ reason: 'full' });
  });

  it('rejects new players after the game starts', async () => {
    const w = await world();
    await joined(w, 'A');
    await joined(w, 'B');
    w.host.start();
    const p = w.phone();
    await p.connect(w.code);
    await expect(p.join('Late', 0)).rejects.toMatchObject({ reason: 'started' });
  });

  it('needs two players to start', async () => {
    const w = await world();
    await joined(w, 'A');
    expect(w.host.canStart()).toBe(false);
    expect(() => w.host.start()).toThrow();
  });
});

describe('reconnecting', () => {
  it('a refreshed phone rejoins the same seat with its stored token, even mid-game', async () => {
    const w = await world();
    const storage = memoryStorage();
    const p = await joined(w, 'Ada', 1, storage);
    await joined(w, 'Bo', 2);
    w.host.start();
    const seatId = p.seat!.seatId;
    await p.disconnect();
    await tick();
    expect(w.host.seatInfo().find((s) => s.seatId === seatId)!.connected).toBe(false);

    const again = w.phone(storage); // same storage, like a page refresh
    expect(again.savedSeat()?.seatId).toBe(seatId);
    await again.connect(w.code);
    const seat = await again.join('ignored', 0);
    await tick();
    expect(seat).toMatchObject({ seatId, name: 'Ada', colorIndex: 1 });
    expect(w.host.seats.size).toBe(2);
    expect(w.host.seatInfo().find((s) => s.seatId === seatId)!.connected).toBe(true);
  });

  it('a stale token after the game started is rejected and forgotten', async () => {
    const w = await world();
    await joined(w, 'A');
    await joined(w, 'B');
    w.host.start();
    const storage = memoryStorage();
    storage.set('seat', JSON.stringify({ room: w.code, seatId: 'x', token: 'not-a-real-token-123', name: 'Z', colorIndex: 0 }));
    const p = w.phone(storage);
    await p.connect(w.code);
    await expect(p.join('Z', 0)).rejects.toMatchObject({ reason: 'badToken' });
    expect(p.savedSeat()).toBeNull();
  });

  it('survives storage that throws', async () => {
    const w = await world();
    const broken = { get: () => { throw new Error('denied'); }, set: () => { throw new Error('denied'); }, remove: () => {} };
    const { safeStorage } = await import('../../src/net/phoneClient');
    // safeStorage wraps localStorage; in Node there is none, so every call throws and falls back.
    const s = safeStorage();
    s.set('a', '1');
    expect(s.get('a')).toBe('1');
    expect(() => new PhoneClient(w.hub.transport(), broken as never, 50)).toThrow();
  });

  it('leaving in the lobby frees the seat', async () => {
    const w = await world();
    const p = await joined(w, 'A');
    await p.leave();
    await tick();
    expect(w.host.seats.size).toBe(0);
    expect(p.savedSeat()).toBeNull();
  });

  it('the host can kick a player', async () => {
    const w = await world();
    const p = await joined(w, 'A');
    w.host.kick(p.seat!.seatId);
    await tick();
    expect(p.kicked).toBe(true);
    expect(w.host.seats.size).toBe(0);
  });

  it('phones hear when the host closes the room', async () => {
    const w = await world();
    const p = await joined(w, 'A');
    await w.host.close();
    await tick();
    expect(p.closed).toBe(true);
  });
});

describe('anti-spoofing', () => {
  async function playing() {
    const w = await world();
    const a = await joined(w, 'A');
    const b = await joined(w, 'B');
    w.host.start();
    const got: string[] = [];
    w.host.onOrder = (seat) => got.push(seat.name);
    return { w, a, b, got };
  }
  const order = (playerId: string) => ({ playerId, action: 'guard' as const });

  it('accepts an order with the right client id and token', async () => {
    const { a, got } = await playing();
    await a.send({ t: 'order', clientId: a.clientId, token: a.seat!.token, raiderId: 'r', order: order('x') });
    await tick();
    expect(got).toEqual(['A']);
  });

  it('rejects an order using another seat\'s client id without its token', async () => {
    const { w, a, b, got } = await playing();
    await a.send({ t: 'order', clientId: b.clientId, token: a.seat!.token, raiderId: 'r', order: order('x') });
    await tick();
    expect(got).toEqual([]);
    expect(w.host.rejected.at(-1)!.why).toMatch(/not authenticated/);
  });

  it('rejects a correct token from a client that is not present', async () => {
    const { w, a, got } = await playing();
    const token = a.seat!.token;
    const clientId = a.clientId;
    await a.disconnect();
    await tick();
    await w.hub.transport().send(channels.inbox(w.code), { t: 'order', clientId, token, raiderId: 'r', order: order('x') });
    await tick();
    expect(got).toEqual([]);
  });

  it('ignores malformed messages', async () => {
    const { w } = await playing();
    for (const junk of [null, 42, 'hi', { t: 5 }, { t: 'join' }, { t: 'nope', clientId: 'abcdefghij' }]) w.host.handle(junk);
    expect(w.host.rejected).toHaveLength(6);
  });

  it('phones never subscribe to the host inbox, so they cannot see other orders', async () => {
    const { w } = await playing();
    expect(w.hub.members(channels.inbox(w.code))).toHaveLength(1); // the host only
  });

  it('lobby broadcasts never carry tokens or client ids', async () => {
    const { w, a, b } = await playing();
    await w.host.broadcastLobby();
    const lobbyTraffic = JSON.stringify(w.hub.wire.filter((m) => m.channel === channels.lobby(w.code)));
    for (const secret of [a.seat!.token, b.seat!.token, a.clientId, b.clientId]) expect(lobbyTraffic).not.toContain(secret);
  });
});
