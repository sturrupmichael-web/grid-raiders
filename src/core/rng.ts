// Small deterministic PRNG (mulberry32). Same seed => same sequence on every
// device, so a turn can be re-resolved and verified anywhere.

export type Rng = () => number;

export function createRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Integer in [0, max] inclusive. */
export function rollInt(rng: Rng, max: number): number {
  return Math.floor(rng() * (max + 1));
}
