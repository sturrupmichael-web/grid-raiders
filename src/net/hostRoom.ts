import { network } from '../config/network';
import { theme } from '../config/theme';
import {
  channels,
  type Subscription,
  type Transport,
} from './transport';
import {
  cleanName,
  randomId,
  ROOM_ALPHABET,
  secureRandom,
  type Public,
  type RoomPhase,
  type RoomSettings,
  type SeatInfo,
  type ToHost,
  type ToPhone,
} from './protocol';

export interface Seat {
  seatId: string;
  clientId: string;
  token: string;
  name: string;
  colorIndex: number;
}

export interface HostRoomOptions {
  rand?: () => number;
  maxPlayers?: number;
  /** How long to listen for an existing host before claiming a code. */
  probeMs?: number;
}

/**
 * The authoritative room. Owns seats and tokens, validates every phone
 * message, and broadcasts only public lobby data.
 */
export class HostRoom {
  code = '';
  phase: RoomPhase = 'lobby';
  settings: RoomSettings = { rounds: 12, timerSec: 40 };
  readonly seats = new Map<string, Seat>();
  /** Presence keys (client ids) currently connected to the lobby channel. */
  private online = new Set<string>();
  private inbox?: Subscription;
  private lobby?: Subscription;
  private listeners: (() => void)[] = [];
  private heartbeat?: ReturnType<typeof setInterval>;
  private rand: () => number;
  readonly maxPlayers: number;
  private probeMs: number;
  /** Messages that failed validation, for the host's debug view and tests. */
  readonly rejected: { msg: unknown; why: string }[] = [];
  /** Valid orders received, keyed by seat. Consumed by the game loop (step 4). */
  onOrder?: (seat: Seat, msg: Extract<ToHost, { t: 'order' }>) => void;

  constructor(private transport: Transport, opts: HostRoomOptions = {}) {
    this.rand = opts.rand ?? secureRandom;
    this.maxPlayers = opts.maxPlayers ?? network.maxPlayers;
    this.probeMs = opts.probeMs ?? 800;
  }

  onChange(cb: () => void) {
    this.listeners.push(cb);
  }

  private changed() {
    this.listeners.forEach((cb) => cb());
    void this.broadcastLobby();
  }

  /** Pick a free room code and start listening. */
  async open(): Promise<string> {
    for (let attempt = 0; attempt < 10; attempt++) {
      const code = Array.from({ length: 4 }, () => ROOM_ALPHABET[Math.floor(this.rand() * ROOM_ALPHABET.length)]).join('');
      const lobby = await this.transport.subscribe(channels.lobby(code), (m) => this.onPublicEcho(m), 'host');
      await new Promise((r) => setTimeout(r, this.probeMs));
      if (lobby.presence().host?.length) {
        await lobby.close();
        continue; // someone is already hosting this code
      }
      this.code = code;
      this.lobby = lobby;
      lobby.onPresence((p) => {
        const before = [...this.online].sort().join();
        this.online = new Set(Object.keys(p).filter((k) => k !== 'host'));
        if ([...this.online].sort().join() !== before) this.changed();
      });
      await lobby.track({ role: 'host' });
      this.inbox = await this.transport.subscribe(channels.inbox(code), (m) => this.handle(m));
      this.heartbeat = setInterval(() => void this.broadcastLobby(), 5000);
      this.changed();
      return code;
    }
    throw new Error('Could not find a free room code');
  }

  // Another tab claiming our code would show up as a second 'host' presence;
  // nothing to do with echoes of our own lobby broadcasts.
  private onPublicEcho(_m: unknown) {}

  async close() {
    clearInterval(this.heartbeat);
    await this.lobby?.broadcast({ t: 'closed' } satisfies Public);
    await this.inbox?.close();
    await this.lobby?.close();
  }

  seatInfo(): SeatInfo[] {
    return [...this.seats.values()].map((s) => ({
      seatId: s.seatId,
      name: s.name,
      colorIndex: s.colorIndex,
      connected: this.online.has(s.clientId),
    }));
  }

  isConnected(seat: Seat) {
    return this.online.has(seat.clientId);
  }

  async broadcastLobby() {
    if (!this.lobby) return;
    const msg: Public = {
      t: 'lobby',
      room: this.code,
      phase: this.phase,
      seats: this.seatInfo(),
      settings: this.settings,
      maxPlayers: this.maxPlayers,
    };
    await this.lobby.broadcast(msg);
  }

  private toPhone(clientId: string, msg: ToPhone) {
    return this.transport.send(channels.phone(this.code, clientId), msg);
  }

  setSettings(s: Partial<RoomSettings>) {
    this.settings = { ...this.settings, ...s };
    this.changed();
  }

  canStart() {
    return this.phase === 'lobby' && this.seats.size >= network.minPlayers;
  }

  start() {
    if (!this.canStart()) throw new Error('Need at least 2 players to start');
    this.phase = 'playing';
    this.changed();
    return [...this.seats.values()];
  }

  kick(seatId: string) {
    const seat = this.seats.get(seatId);
    if (!seat) return;
    this.seats.delete(seatId);
    void this.toPhone(seat.clientId, { t: 'kicked' });
    this.changed();
  }

  /** Validate that a message really comes from the seat it claims. */
  private authenticate(msg: { clientId: string; token: string }): Seat | null {
    const seat = [...this.seats.values()].find((s) => s.token === msg.token);
    if (!seat) return null;
    if (seat.clientId !== msg.clientId) return null;
    if (!this.online.has(msg.clientId)) return null;
    return seat;
  }

  private reject(msg: unknown, why: string) {
    this.rejected.push({ msg, why });
  }

  handle(raw: unknown) {
    if (!raw || typeof raw !== 'object' || typeof (raw as { t?: unknown }).t !== 'string') return this.reject(raw, 'malformed');
    const msg = raw as ToHost;
    if (typeof msg.clientId !== 'string' || msg.clientId.length < 8 || msg.clientId.length > 64) return this.reject(raw, 'bad clientId');

    switch (msg.t) {
      case 'hello':
        void this.broadcastLobby();
        return;
      case 'join':
        return this.join(msg);
      case 'leave': {
        const seat = this.authenticate(msg);
        if (!seat) return this.reject(raw, 'leave not authenticated');
        if (this.phase === 'lobby') this.seats.delete(seat.seatId);
        // Mid-game leavers keep their seat record so the game can make the
        // raider inert; handled by the game loop.
        this.changed();
        return;
      }
      case 'order': {
        const seat = this.authenticate(msg);
        if (!seat) return this.reject(raw, 'order not authenticated');
        if (this.phase !== 'playing') return this.reject(raw, 'not playing');
        this.onOrder?.(seat, msg);
        return;
      }
      default:
        return this.reject(raw, 'unknown type');
    }
  }

  private join(msg: Extract<ToHost, { t: 'join' }>) {
    // Rejoin with a seat token: same seat, possibly from a new connection.
    if (msg.token) {
      const seat = [...this.seats.values()].find((s) => s.token === msg.token);
      if (seat) {
        seat.clientId = msg.clientId;
        void this.toPhone(msg.clientId, { t: 'welcome', seatId: seat.seatId, token: seat.token, name: seat.name, colorIndex: seat.colorIndex, rejoined: true });
        this.changed();
        return;
      }
      if (this.phase !== 'lobby') {
        void this.toPhone(msg.clientId, { t: 'rejected', reason: 'badToken' });
        return;
      }
    }
    if (this.phase !== 'lobby') {
      void this.toPhone(msg.clientId, { t: 'rejected', reason: 'started' });
      return;
    }
    // Same device joining twice without a token (e.g. storage blocked): reuse.
    const existing = [...this.seats.values()].find((s) => s.clientId === msg.clientId);
    if (existing) {
      void this.toPhone(msg.clientId, { t: 'welcome', seatId: existing.seatId, token: existing.token, name: existing.name, colorIndex: existing.colorIndex, rejoined: true });
      return;
    }
    if (this.seats.size >= this.maxPlayers) {
      void this.toPhone(msg.clientId, { t: 'rejected', reason: 'full' });
      return;
    }
    let name = cleanName(typeof msg.name === 'string' ? msg.name : '');
    if (!name) {
      void this.toPhone(msg.clientId, { t: 'rejected', reason: 'badName' });
      return;
    }
    name = this.uniqueName(name);
    const colorIndex = this.freeColor(Number(msg.colorIndex));
    const seat: Seat = { seatId: `s${randomId(6, this.rand)}`, clientId: msg.clientId, token: randomId(24, this.rand), name, colorIndex };
    this.seats.set(seat.seatId, seat);
    void this.toPhone(msg.clientId, { t: 'welcome', seatId: seat.seatId, token: seat.token, name, colorIndex, rejoined: false });
    this.changed();
  }

  private uniqueName(name: string): string {
    const taken = new Set([...this.seats.values()].map((s) => s.name.toLowerCase()));
    if (!taken.has(name.toLowerCase())) return name;
    for (let n = 2; ; n++) {
      const candidate = `${name.slice(0, 13)} ${n}`;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
  }

  private freeColor(wanted: number): number {
    const count = theme.players.length;
    const taken = new Set([...this.seats.values()].map((s) => s.colorIndex));
    const start = Number.isInteger(wanted) && wanted >= 0 && wanted < count ? wanted : 0;
    for (let i = 0; i < count; i++) {
      const c = (start + i) % count;
      if (!taken.has(c)) return c;
    }
    return start;
  }
}
