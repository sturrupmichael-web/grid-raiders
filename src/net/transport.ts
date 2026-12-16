// Messaging abstraction so host and phone logic can run over Supabase
// Realtime in production, or an in-memory bus in tests and the simulator.

export type Presence = Record<string, Record<string, unknown>[]>;

export interface Subscription {
  /** Announce ourselves on this channel's presence under the given key. */
  track(state: Record<string, unknown>): Promise<void>;
  /** Current presence, keyed by presence key. */
  presence(): Presence;
  onPresence(cb: (p: Presence) => void): void;
  /** Broadcast to everyone else subscribed to this channel. */
  broadcast(msg: unknown): Promise<void>;
  close(): Promise<void>;
}

export interface Transport {
  subscribe(channel: string, onMessage: (msg: unknown) => void, presenceKey?: string): Promise<Subscription>;
  /** Fire-and-forget delivery to a channel without listening on it. */
  send(channel: string, msg: unknown): Promise<void>;
}

/** Channel names. Everything is scoped by room code. */
export const channels = {
  /** Phones post here; only the host listens. */
  inbox: (room: string) => `grid-raiders:${room}:host`,
  /** Host broadcasts lobby and public game state; everyone tracks presence. */
  lobby: (room: string) => `grid-raiders:${room}:lobby`,
  /** Host to one phone only (seat token, private info). */
  phone: (room: string, clientId: string) => `grid-raiders:${room}:to:${clientId}`,
};
