import type { GameState, Pos, Terrain, Trap, PlayerId } from './types';

export const key = (p: Pos): string => `${p.x},${p.y}`;

export const samePos = (a: Pos, b: Pos): boolean => a.x === b.x && a.y === b.y;

export const inBounds = (s: Pick<GameState, 'width' | 'height'>, p: Pos): boolean =>
  Number.isInteger(p.x) && Number.isInteger(p.y) && p.x >= 0 && p.y >= 0 && p.x < s.width && p.y < s.height;

export const terrainAt = (s: Pick<GameState, 'width' | 'terrain'>, p: Pos): Terrain =>
  s.terrain[p.y * s.width + p.x];

export const isPassable = (s: GameState, p: Pos): boolean =>
  inBounds(s, p) && terrainAt(s, p) !== 'wall';

/** Orthogonal neighbours only: no diagonal moves, so paths can't cross. */
export const isAdjacent = (a: Pos, b: Pos): boolean =>
  Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1;

export interface ParsedMap {
  width: number;
  height: number;
  terrain: Terrain[];
  bases: Record<string, PlayerId>;
  loot: Record<string, number>;
  traps: Trap[];
}

/**
 * Parse an ASCII layout. Whitespace between cells is ignored.
 *   .  open ground        #  wall
 *   1-9  loot cache with that much gold
 *   ^  neutral hidden trap
 *   A-H  home base of playerIds[0..7]
 */
export function parseMap(rows: string[], playerIds: PlayerId[] = []): ParsedMap {
  const grid = rows.map((r) => r.replace(/\s+/g, '').split(''));
  const height = grid.length;
  const width = height ? grid[0].length : 0;
  const terrain: Terrain[] = [];
  const bases: Record<string, PlayerId> = {};
  const loot: Record<string, number> = {};
  const traps: Trap[] = [];

  grid.forEach((row, y) => {
    if (row.length !== width) throw new Error(`Map row ${y} has ${row.length} cells, expected ${width}`);
    row.forEach((c, x) => {
      const p = { x, y };
      if (c === '#') terrain.push('wall');
      else if (c === '.') terrain.push('open');
      else if (c === '^') {
        terrain.push('open');
        traps.push({ pos: p, ownerId: null });
      } else if (/[1-9]/.test(c)) {
        terrain.push('open');
        loot[key(p)] = Number(c);
      } else if (/[A-H]/.test(c)) {
        const owner = playerIds[c.charCodeAt(0) - 65];
        if (owner === undefined) throw new Error(`Base ${c} has no player`);
        terrain.push('base');
        bases[key(p)] = owner;
      } else throw new Error(`Unknown map cell "${c}" at ${x},${y}`);
    });
  });
  return { width, height, terrain, bases, loot, traps };
}
