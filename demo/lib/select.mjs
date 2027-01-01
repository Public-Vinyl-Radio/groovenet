// Deterministic selection for the seed (#1657): the same manifest always gives the same library.

/** A small seeded PRNG (mulberry32): returns a function giving floats in [0, 1). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A shuffled copy (Fisher-Yates). */
export function shuffled(items, rand) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Up to `n` items chosen at random, in a stable order. */
export function pick(items, n, rand) {
  return shuffled(items, rand).slice(0, n);
}

/** Vinyl positions for `count` tracks: the first half side A, the rest side B ("A1", "A2", ... "B1"). */
export function sides(count) {
  const half = Math.ceil(count / 2);
  return Array.from({ length: count }, (_, i) => (i < half ? `A${i + 1}` : `B${i - half + 1}`));
}
