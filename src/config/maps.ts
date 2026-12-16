// Hand-designed layouts. See parseMap for the legend. Bases A-D are the
// players in join order; unused bases are turned into open ground.

export const MAP_9: string[] = [
  'A . . 1 . 2 . . C',
  '. # . . . . . # .',
  '. . 2 . # . 1 . .',
  '1 . . ^ . . . . .',
  '. . # . 3 . # . 2',
  '. . . . . ^ . . .',
  '. . 1 . # . 2 . .',
  '. # . . . . . # .',
  'D . . 2 . 1 . . B',
];

/** Replace bases of absent players with open ground. */
export function mapFor(layout: string[], players: number): string[] {
  const unused = 'ABCDEFGH'.slice(players);
  return layout.map((row) => row.replace(/[A-H]/g, (c) => (unused.includes(c) ? '.' : c)));
}
