import type { Order, RaiderId } from '../core/types';

export interface SeatInfo {
  seatId: string;
  name: string;
  colorIndex: number;
  connected: boolean;
}

export interface RoomSettings {
  rounds: number;
  timerSec: number;
}

export type RoomPhase = 'lobby' | 'playing' | 'over';

/** Phone -> host, on the host inbox channel. */
export type ToHost =
  | { t: 'hello'; clientId: string }
  | { t: 'join'; clientId: string; name: string; colorIndex: number; token?: string }
  | { t: 'leave'; clientId: string; token: string }
  | { t: 'order'; clientId: string; token: string; raiderId: RaiderId; order: Order };

export type RejectReason = 'full' | 'started' | 'badName' | 'badToken';

/** Host -> one phone, on that phone's private channel. */
export type ToPhone =
  | { t: 'welcome'; seatId: string; token: string; name: string; colorIndex: number; rejoined: boolean }
  | { t: 'rejected'; reason: RejectReason }
  | { t: 'kicked' };

/** Host -> everyone, on the lobby channel. Never contains orders or tokens. */
export type Public =
  | { t: 'lobby'; room: string; phase: RoomPhase; seats: SeatInfo[]; settings: RoomSettings; maxPlayers: number }
  | { t: 'closed' };

export const ROOM_ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ';
export const isRoomCode = (s: string) => new RegExp(`^[${ROOM_ALPHABET}]{4}$`).test(s);
export const normalizeCode = (s: string) => s.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);

/** Trim, collapse whitespace, drop control characters, max 16 chars. */
export function cleanName(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16);
}

export function randomId(len = 20, rand: () => number = secureRandom): string {
  const abc = 'abcdefghijkmnopqrstuvwxyz23456789';
  let s = '';
  for (let i = 0; i < len; i++) s += abc[Math.floor(rand() * abc.length)];
  return s;
}

export function secureRandom(): number {
  const a = new Uint32Array(1);
  globalThis.crypto.getRandomValues(a);
  return a[0] / 2 ** 32;
}
