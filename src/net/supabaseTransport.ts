import { createClient, type RealtimeChannel } from '@supabase/supabase-js';
import type { Presence, Subscription, Transport } from './transport';

const EVENT = 'm';

/**
 * Supabase Realtime: broadcast for messages, presence for who is connected.
 * Uses only the public publishable key; no database tables are involved.
 */
export function supabaseTransport(url: string, publishableKey: string): Transport {
  const client = createClient(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { params: { eventsPerSecond: 20 } },
  });

  let restBroken = false;
  const senders = new Map<string, RealtimeChannel>();

  return {
    async subscribe(name, onMessage, presenceKey) {
      const ch: RealtimeChannel = client.channel(name, {
        config: { broadcast: { self: false, ack: false }, presence: { key: presenceKey ?? '', enabled: true } },
      });
      const presenceCbs: ((p: Presence) => void)[] = [];
      ch.on('broadcast', { event: EVENT }, ({ payload }) => onMessage(payload));
      ch.on('presence', { event: 'sync' }, () => {
        const p = ch.presenceState() as unknown as Presence;
        presenceCbs.forEach((cb) => cb(p));
      });
      await new Promise<void>((resolve, reject) => {
        ch.subscribe((status, err) => {
          if (status === 'SUBSCRIBED') resolve();
          else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') reject(err ?? new Error(status));
        });
      });
      const sub: Subscription = {
        track: async (state) => {
          await ch.track(state);
        },
        presence: () => ch.presenceState() as unknown as Presence,
        onPresence: (cb) => presenceCbs.push(cb),
        broadcast: async (msg) => {
          await ch.send({ type: 'broadcast', event: EVENT, payload: msg });
        },
        close: async () => {
          await client.removeChannel(ch);
        },
      };
      return sub;
    },

    // Prefer REST so the sender never listens on the target channel (phones
    // must not receive each other's orders). If REST broadcast is refused,
    // fall back to a websocket channel with no listeners attached.
    async send(name, msg) {
      if (!restBroken) {
        const ch = client.channel(name);
        try {
          const res = await ch.httpSend(EVENT, msg);
          if (res.success) return;
          restBroken = true;
        } catch {
          restBroken = true;
        } finally {
          await client.removeChannel(ch);
        }
      }
      let ch = senders.get(name);
      if (!ch) {
        const created = client.channel(name, { config: { broadcast: { self: false } } });
        await new Promise<void>((resolve, reject) =>
          created.subscribe((status, err) => {
            if (status === 'SUBSCRIBED') resolve();
            else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') reject(err ?? new Error(status));
          }),
        );
        senders.set(name, created);
        ch = created;
      }
      await ch.send({ type: 'broadcast', event: EVENT, payload: msg });
    },
  };
}
