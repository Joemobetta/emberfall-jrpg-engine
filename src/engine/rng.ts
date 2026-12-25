/** Deterministic random helpers. Battle and map state keep their own seed. */

export function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Advance a state's RNG and return a number in [0, 1). */
export function nextRandom(holder: { rngState: number }): number {
  holder.rngState = (Math.imul(holder.rngState >>> 0, 1664525) + 1013904223) >>> 0;
  return holder.rngState / 4294967296;
}

export function makeRng(seed: number): () => number {
  const holder = { rngState: seed >>> 0 };
  return () => nextRandom(holder);
}

export function randInt(rng: () => number, min: number, maxInclusive: number): number {
  return min + Math.floor(rng() * (maxInclusive - min + 1));
}

export function pickOne<T>(rng: () => number, items: T[]): T {
  return items[Math.floor(rng() * items.length) % items.length];
}
