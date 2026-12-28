// A save is the world seed, what the player changed, and where they were.
const VERSION = 2;
export const pack = (world, player) => JSON.stringify({ v: VERSION, seed: world.seed, player, edits: [...world.edits].map(([k, m]) => [k, [...m]]) });
export function unpack(text) {
  try {
    const g = JSON.parse(text);
    return g && g.v === VERSION && Array.isArray(g.edits) ? g : null;
  } catch { return null; }
}
