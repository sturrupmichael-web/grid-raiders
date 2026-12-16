import type { Presence, Subscription, Transport } from './transport';

interface Member {
  id: number;
  onMessage: (msg: unknown) => void;
  presenceKey: string;
  state: Record<string, unknown> | null;
  presenceCbs: ((p: Presence) => void)[];
}

/**
 * A shared in-memory bus. Create one MemoryHub per simulated world and give
 * each participant `hub.transport()`. Delivery is async (microtask) like a
 * real network, and JSON round-trips messages so nothing shares references.
 */
export class MemoryHub {
  private channels = new Map<string, Member[]>();
  private nextId = 1;
  /** Every message sent, for tests that check who could see what. */
  readonly wire: { channel: string; msg: unknown }[] = [];

  transport(): Transport {
    return {
      subscribe: async (channel, onMessage, presenceKey) => this.join(channel, onMessage, presenceKey ?? ''),
      send: async (channel, msg) => this.deliver(channel, msg, -1),
    };
  }

  /** Drop every subscription of a transport-less member, like a closed tab. */
  members(channel: string) {
    return this.channels.get(channel) ?? [];
  }

  private presence(channel: string): Presence {
    const out: Presence = {};
    for (const m of this.members(channel)) {
      if (!m.state) continue;
      (out[m.presenceKey] ??= []).push(m.state);
    }
    return out;
  }

  private notifyPresence(channel: string) {
    const p = this.presence(channel);
    queueMicrotask(() => this.members(channel).forEach((m) => m.presenceCbs.forEach((cb) => cb(p))));
  }

  private deliver(channel: string, msg: unknown, fromId: number) {
    const copy = JSON.parse(JSON.stringify(msg));
    this.wire.push({ channel, msg: copy });
    for (const m of this.members(channel)) {
      if (m.id !== fromId) queueMicrotask(() => m.onMessage(JSON.parse(JSON.stringify(copy))));
    }
  }

  private join(channel: string, onMessage: (msg: unknown) => void, presenceKey: string): Subscription {
    const me: Member = { id: this.nextId++, onMessage, presenceKey, state: null, presenceCbs: [] };
    this.channels.set(channel, [...this.members(channel), me]);
    return {
      track: async (state) => {
        me.state = { ...state };
        this.notifyPresence(channel);
      },
      presence: () => this.presence(channel),
      onPresence: (cb) => {
        me.presenceCbs.push(cb);
      },
      broadcast: async (msg) => this.deliver(channel, msg, me.id),
      close: async () => {
        this.channels.set(channel, this.members(channel).filter((m) => m !== me));
        if (me.state) this.notifyPresence(channel);
      },
    };
  }
}
