// Core game types. Everything here is plain JSON-serialisable data so the host
// can broadcast it over Supabase Realtime and persist it later.

export type PlayerId = string;
export type RaiderId = string;

export interface Pos {
  x: number;
  y: number;
}

export type Terrain = 'open' | 'wall' | 'base';

export interface Trap {
  pos: Pos;
  /** null = placed by the map generator, hits everyone. */
  ownerId: PlayerId | null;
}

export interface PlayerStats {
  clashes: number;
  clashWins: number;
  attacksLanded: number;
  goldStolen: number;
  goldLost: number;
  trapsTriggered: number;
  trapVictims: number;
}

export interface Player {
  id: PlayerId;
  name: string;
  /** Index into theme.players (color + shape). */
  colorIndex: number;
  /** Banked gold. */
  score: number;
  trapCharges: number;
  /** false once the player has left; their raiders go inert. */
  active: boolean;
  stats: PlayerStats;
}

export interface Raider {
  id: RaiderId;
  ownerId: PlayerId;
  pos: Pos;
  carried: number;
  /** Turns remaining during which this raider's order is ignored. */
  stunned: number;
  active: boolean;
}

export interface Rules {
  /** Added to clash strength when the raider ordered GUARD. */
  guardBonus: number;
  /** Clash roll is an integer in [0, clashRollMax]. */
  clashRollMax: number;
  /** Gold dropped by the loser of a clash or the victim of an attack. */
  dropOnLoss: number;
  /** Turns of stun after stepping on a trap. */
  trapStunTurns: number;
  /** Trap charges each player starts with. */
  startingTrapCharges: number;
  /** A trap never triggers on the player who set it. */
  trapOwnerImmune: boolean;
  maxRounds: number;
  /** First player to bank this much wins immediately. null = rounds only. */
  goldTarget: number | null;
}

export interface GameState {
  /** The round about to be resolved, starting at 1. */
  round: number;
  width: number;
  height: number;
  /** Row-major, length width * height. */
  terrain: Terrain[];
  /** Owner of each base tile, keyed by tile key "x,y". */
  bases: Record<string, PlayerId>;
  /** Gold lying on the map, keyed by tile key "x,y". */
  loot: Record<string, number>;
  /** Hidden from everyone. Strip with publicView before broadcasting. */
  traps: Trap[];
  players: Record<PlayerId, Player>;
  raiders: Record<RaiderId, Raider>;
  rules: Rules;
  finished: boolean;
  winnerIds: PlayerId[];
}

export type Action = 'move' | 'attack' | 'guard' | 'trap';

export interface Order {
  /** The player who submitted it. Must own the raider. */
  playerId: PlayerId;
  action: Action;
  /** Required for move and attack. Ignored otherwise. */
  target?: Pos;
}

/** Orders keyed by raider id. Missing raiders auto-GUARD. */
export type Orders = Record<RaiderId, Order>;

// ---------------------------------------------------------------------------
// Events. The host replays these in order as the reveal animation. `phase`
// groups them into the staggered steps of the reveal.

export type Phase = 'intent' | 'attack' | 'move' | 'trap' | 'loot' | 'bank' | 'end';

export type AutoGuardReason =
  | 'noOrder'
  | 'spoofed'
  | 'badTarget'
  | 'noTrapCharges'
  | 'cannotTrapHere';

export interface IntentEvent {
  phase: 'intent';
  type: 'intent';
  raiderId: RaiderId;
  /**
   * The action actually taken (after auto-GUARD), or 'stunned'. publicEvents
   * turns guard and trap into 'hold' so the TV can't tell them apart.
   */
  action: Action | 'stunned' | 'hold';
  from: Pos;
  target?: Pos;
  /** Set on trap intents in the host-only event list. */
  secret?: true;
}

export interface AutoGuardEvent {
  phase: 'intent';
  type: 'autoGuard';
  raiderId: RaiderId;
  reason: AutoGuardReason;
}

export interface StunnedEvent {
  phase: 'intent';
  type: 'stunned';
  raiderId: RaiderId;
}

export interface AttackEvent {
  phase: 'attack';
  type: 'attack';
  raiderId: RaiderId;
  target: Pos;
  victimId: RaiderId | null;
  result: 'hit' | 'blocked' | 'miss';
  lootDropped: number;
}

export interface MoveEvent {
  phase: 'move';
  type: 'move';
  raiderId: RaiderId;
  from: Pos;
  to: Pos;
}

export interface ClashParticipant {
  raiderId: RaiderId;
  from: Pos;
  strength: number;
  roll: number;
  guarding: boolean;
}

export interface ClashEvent {
  phase: 'move';
  type: 'clash';
  /**
   * tile: two or more raiders entered the same empty tile.
   * defend: one or more raiders tried to enter a tile someone is holding.
   * swap: two raiders tried to trade places and met in the middle.
   */
  kind: 'tile' | 'defend' | 'swap';
  /** The contested tile. For swaps, the first participant's destination. */
  at: Pos;
  /** For swaps, the two tiles the clash happens between. */
  between?: [Pos, Pos];
  participants: ClashParticipant[];
  /** null on a tie. */
  winnerId: RaiderId | null;
}

export interface BounceEvent {
  phase: 'move';
  type: 'bounce';
  raiderId: RaiderId;
  /** Tile the raider tried to reach. */
  from: Pos;
  /** Tile it ends up on (its starting tile). */
  to: Pos;
  cause: 'clash' | 'blocked';
}

export interface LootDropEvent {
  phase: 'attack' | 'move';
  type: 'lootDrop';
  raiderId: RaiderId;
  /** Where the gold lands. */
  at: Pos;
  amount: number;
}

export interface TrapTriggeredEvent {
  phase: 'trap';
  type: 'trapTriggered';
  raiderId: RaiderId;
  at: Pos;
  trapOwnerId: PlayerId | null;
  lootLost: number;
}

export interface TrapSetEvent {
  phase: 'trap';
  type: 'trapSet';
  raiderId: RaiderId;
  at: Pos;
  /** Never shown on the TV or to other players. */
  secret: true;
}

export interface PickupEvent {
  phase: 'loot';
  type: 'pickup';
  raiderId: RaiderId;
  at: Pos;
  amount: number;
}

export interface BankEvent {
  phase: 'bank';
  type: 'bank';
  raiderId: RaiderId;
  playerId: PlayerId;
  amount: number;
  newScore: number;
}

export interface RoundEndEvent {
  phase: 'end';
  type: 'roundEnd';
  round: number;
  scores: Record<PlayerId, number>;
}

export interface GameOverEvent {
  phase: 'end';
  type: 'gameOver';
  winnerIds: PlayerId[];
  reason: 'rounds' | 'goldTarget';
}

export type GameEvent =
  | IntentEvent
  | AutoGuardEvent
  | StunnedEvent
  | AttackEvent
  | MoveEvent
  | ClashEvent
  | BounceEvent
  | LootDropEvent
  | TrapTriggeredEvent
  | TrapSetEvent
  | PickupEvent
  | BankEvent
  | RoundEndEvent
  | GameOverEvent;

export interface TurnResult {
  newState: GameState;
  events: GameEvent[];
}
