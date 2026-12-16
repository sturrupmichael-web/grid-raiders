# Grid Raiders

A party game for 2–8 players. Everyone plans moves in secret on their phones, and the host screen reveals them all at once.

## Develop

```sh
npm install
npm test          # Vitest
npm run dev       # host at /, phone controller at /play.html
npm run build     # static files in dist/, all paths relative
```

`dist/` can be copied as is into `michaelsturrup.com/grid-raiders/`: `vite.config.ts` sets `base: './'`.

## Layout

```
index.html, play.html   host screen and phone controller entry points
src/core/               pure game logic (no DOM, no network)
  resolveTurn.ts        resolveTurn(state, orders, rngSeed) -> { newState, events }
  types.ts              GameState, Order, GameEvent
  publicView.ts         strips hidden traps before anything is broadcast
src/config/theme.ts     every string, color, shape and art key (reskin here)
tests/core/             Vitest
```

## Turn rules (as implemented)

Tunable values live in `state.rules` (`src/core/rules.ts`).

0. Missing, spoofed (wrong `playerId`) or illegal orders become GUARD. Stunned raiders skip the turn.
1. **Attacks** hit whoever stands on the adjacent target tile before anyone moves. A hit cancels the victim's move and knocks 1 gold onto the attacker's tile. GUARD blocks it.
2. **Movement** is simultaneous, one tile, no diagonals. Rotations and follow-the-leader chains work.
3. **Clashes**: strength = 1 + guard bonus (1) + seeded roll (0–2). The unique top strength wins; a tie bounces everyone.
   - Shared destination: the winner takes the tile, the losers bounce back.
   - Swap: both stay home; only gold changes hands.
   - Entering a tile someone is holding: the holder is never pushed off, and every entrant goes back.
   - Losers drop 1 gold onto the winner's final tile (GUARD protects carried gold), so winning a clash steals.
   - A bounced raider reclaims its start tile, which blocks anyone who was about to step onto it.
4. **Traps** destroy all carried gold and stun for one turn, then are used up. Owners are immune. New traps arm after triggers. They can't go on bases.
5. **Loot**: a raider standing on gold picks all of it up. Gold on a tile left empty by a tie stays.
6. **Banking**: a raider on its own base banks everything it carries.
7. The game ends after `maxRounds` or when someone reaches `goldTarget`. Ties share the win.

Each event carries a `phase` (`intent`, `attack`, `move`, `trap`, `loot`, `bank`, `end`) for staging the reveal. Run events through `publicEvents()` before showing them on the TV.
