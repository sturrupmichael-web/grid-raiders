import { network } from '../config/network';
import { channels, type Subscription, type Transport } from './transport';
import {
  normalizeCode,
  isRoomCode,
  randomId,
  type Public,
  type RejectReason,
  type ToHost,
  type ToPhone,
} from './protocol';

export interface KV {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

/** localStorage that never throws (iOS private mode, blocked storage...). */
export const safeStorage = (prefix = 'grid-raiders:'): KV => {
  const mem = new Map<string, string>();
  return {
    get(k) {
      try {
        return localStorage.getItem(prefix + k);
      } catch {
        return mem.get(k) ?? null;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem(prefix + k, v);
      } catch {
        mem.set(k, v);
      }
    },
    remove(k) {
      try {
        localStorage.removeItem(prefix + k);
      } catch {
        mem.delete(k);
      }
    },
  };
};

export const memoryStorage = (): KV => {
  const m = new Map<string, string>();
  return { get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v), remove: (k) => void m.delete(k) };
};

export interface SavedSeat {
  room: string;
  seatId: string;
  token: string;
  name: string;
  colorIndex: number;
}

export type JoinError = 'invalidCode' | 'noRoom' | 'timeout' | RejectReason;

export class JoinFailed extends Error {
  constructor(readonly reason: JoinError) {
    super(reason);
  }
}

/** A phone's connection to one room. */
export class PhoneClient {
  readonly clientId: string;
  room = '';
  seat: SavedSeat | null = null;
  lobby: Extract<Public, { t: 'lobby' }> | null = null;
  hostOnline = false;
  kicked = false;
  closed = false;
  private lobbySub?: Subscription;
  private privSub?: Subscription;
  private listeners: (() => void)[] = [];
  private pending?: (m: ToPhone) => void;

  constructor(
    private transport: Transport,
    private storage: KV,
    private timeoutMs = network.joinTimeoutMs,
  ) {
    let id = storage.get('clientId');
    if (!id) {
      id = randomId(20);
      storage.set('clientId', id);
    }
    this.clientId = id;
  }

  onChange(cb: () => void) {
    this.listeners.push(cb);
  }

  private changed() {
    this.listeners.forEach((cb) => cb());
  }

  savedSeat(): SavedSeat | null {
    try {
      const raw = this.storage.get('seat');
      return raw ? (JSON.parse(raw) as SavedSeat) : null;
    } catch {
      return null;
    }
  }

  /** Connect to a room and wait for its host to be seen. */
  async connect(rawCode: string) {
    const code = normalizeCode(rawCode);
    if (!isRoomCode(code)) throw new JoinFailed('invalidCode');
    await this.disconnect();
    this.room = code;
    this.privSub = await this.transport.subscribe(channels.phone(code, this.clientId), (m) => this.onPrivate(m as ToPhone));
    this.lobbySub = await this.transport.subscribe(channels.lobby(code), (m) => this.onPublic(m as Public), this.clientId);

    const hostSeen = new Promise<boolean>((resolve) => {
      const check = () => {
        const on = !!this.lobbySub!.presence().host?.length;
        if (on !== this.hostOnline) {
          this.hostOnline = on;
          this.changed();
        }
        if (on) resolve(true);
      };
      this.lobbySub!.onPresence(check);
      check();
      setTimeout(() => resolve(false), this.timeoutMs);
    });
    await this.lobbySub.track({ clientId: this.clientId });
    if (!(await hostSeen)) {
      await this.disconnect();
      throw new JoinFailed('noRoom');
    }
    await this.post({ t: 'hello', clientId: this.clientId });
  }

  private post(msg: ToHost) {
    return this.transport.send(channels.inbox(this.room), msg);
  }

  /** Join (or rejoin with the stored token) and wait for the host's answer. */
  async join(name: string, colorIndex: number): Promise<SavedSeat> {
    const saved = this.savedSeat();
    const token = saved && saved.room === this.room ? saved.token : undefined;
    const answer = new Promise<ToPhone>((resolve, reject) => {
      this.pending = resolve;
      setTimeout(() => reject(new JoinFailed('timeout')), this.timeoutMs);
    });
    await this.post({ t: 'join', clientId: this.clientId, name, colorIndex, ...(token ? { token } : {}) });
    const m = await answer;
    this.pending = undefined;
    if (m.t === 'rejected') {
      if (m.reason === 'badToken') this.storage.remove('seat');
      throw new JoinFailed(m.reason);
    }
    if (m.t !== 'welcome') throw new JoinFailed('timeout');
    this.seat = { room: this.room, seatId: m.seatId, token: m.token, name: m.name, colorIndex: m.colorIndex };
    this.storage.set('seat', JSON.stringify(this.seat));
    this.changed();
    return this.seat;
  }

  async leave() {
    if (this.seat) await this.post({ t: 'leave', clientId: this.clientId, token: this.seat.token });
    this.storage.remove('seat');
    this.seat = null;
    await this.disconnect();
    this.changed();
  }

  /** Send a raw message to the host (used by step 4 for orders). */
  send(msg: ToHost) {
    return this.post(msg);
  }

  async disconnect() {
    await this.lobbySub?.close();
    await this.privSub?.close();
    this.lobbySub = this.privSub = undefined;
    this.hostOnline = false;
  }

  private onPrivate(m: ToPhone) {
    if (m.t === 'kicked') {
      this.kicked = true;
      this.seat = null;
      this.storage.remove('seat');
      this.changed();
      return;
    }
    this.pending?.(m);
  }

  private onPublic(m: Public) {
    if (m.t === 'closed') {
      this.closed = true;
      this.changed();
      return;
    }
    if (m.t === 'lobby' && m.room === this.room) {
      this.lobby = m;
      this.changed();
    }
  }
}
