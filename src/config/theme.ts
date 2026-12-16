// Everything a reskin touches lives here: names, copy, colors, shapes and art
// keys. Game logic in src/core never imports this file.

export interface PlayerLook {
  /** Okabe-Ito based, distinguishable for common colour-vision deficiencies. */
  color: string;
  /** Shape drawn on the raider token so colour is never the only cue. */
  shape: 'circle' | 'square' | 'triangle' | 'diamond' | 'star' | 'hexagon' | 'cross' | 'ring';
  label: string;
}

export interface Theme {
  id: string;
  strings: {
    title: string;
    tagline: string;
    raider: string;
    gold: string;
    base: string;
    trap: string;
    actions: Record<'move' | 'attack' | 'guard' | 'trap' | 'hold' | 'stunned', string>;
    lockIn: string;
    waiting: string;
    watchScreen: string;
    autoGuard: string;
    events: {
      reveal: string;
      clash: string;
      bounce: string;
      blocked: string;
      attackHit: string;
      attackBlocked: string;
      attackMiss: string;
      trapTriggered: string;
      pickup: string;
      bank: string;
      stunned: string;
    };
    stats: { mostClashes: string; biggestThief: string; mostTrapped: string; bestTrapper: string };
  };
  players: PlayerLook[];
  tiles: { open: string; wall: string; base: string; loot: string; trap: string };
  /** Art keys for sprites, resolved by the host renderer later. */
  art: { raider: string; loot: string; trap: string; wall: string; spark: string };
}

export const treasureTheme: Theme = {
  id: 'treasure',
  strings: {
    title: 'Grid Raiders',
    tagline: 'Plan in secret. Strike at once.',
    raider: 'raider',
    gold: 'gold',
    base: 'camp',
    trap: 'snare',
    actions: { move: 'Move', attack: 'Attack', guard: 'Guard', trap: 'Set trap', hold: 'Hold', stunned: 'Stunned' },
    lockIn: 'LOCK IN',
    waiting: 'Waiting for others…',
    watchScreen: 'Watch the big screen!',
    autoGuard: 'Too slow! You guarded by default.',
    events: {
      reveal: 'Reveal!',
      clash: 'CLASH!',
      bounce: 'Knocked back!',
      blocked: 'Blocked!',
      attackHit: 'Hit!',
      attackBlocked: 'Blocked!',
      attackMiss: 'Whiff!',
      trapTriggered: 'SNAP! A trap!',
      pickup: '+{amount} gold',
      bank: 'Banked {amount}!',
      stunned: 'Dazed',
    },
    stats: {
      mostClashes: 'Most clashes',
      biggestThief: 'Biggest betrayal',
      mostTrapped: 'Fell for the most traps',
      bestTrapper: 'Sneakiest trapper',
    },
  },
  players: [
    { color: '#E69F00', shape: 'circle', label: 'Orange' },
    { color: '#56B4E9', shape: 'square', label: 'Sky' },
    { color: '#009E73', shape: 'triangle', label: 'Green' },
    { color: '#F0E442', shape: 'diamond', label: 'Yellow' },
    { color: '#0072B2', shape: 'star', label: 'Blue' },
    { color: '#D55E00', shape: 'hexagon', label: 'Vermilion' },
    { color: '#CC79A7', shape: 'cross', label: 'Pink' },
    { color: '#FFFFFF', shape: 'ring', label: 'White' },
  ],
  tiles: { open: '#2b2f3a', wall: '#11131a', base: '#3d4456', loot: '#ffd34d', trap: '#b33' },
  art: { raider: 'raider', loot: 'coin', trap: 'snare', wall: 'rock', spark: 'spark' },
};

export const theme: Theme = treasureTheme;
