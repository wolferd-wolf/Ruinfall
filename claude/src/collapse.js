// Anything built or grown that loses its connection to the ground falls.
import { MAT, isSolid } from './materials.js';
const DIRS = [[0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]];
const key = (x, y, z) => x + ',' + y + ',' + z;
const LEAF_REACH = 30; // how far a falling tree drags its foliage, in voxels

/** the game world as the collapse check sees it */
export const scenery = world => ({
  get: (x, y, z) => { const m = world.get(x, y, z); return m === MAT.water ? 0 : m; },
  anchored: (x, y, z) => (world.grain === 2 ? (y & ~1) < world.height(x & ~1, z & ~1) : y < world.height(x, z)),
  soft: m => !isSolid(m)
});

/**
 * scene: { get(x,y,z) -> material, anchored(x,y,z) -> true if that voxel is earth, soft(m) -> carries no weight }.
 * seeds: voxels next to the damage. Returns a list of loose pieces, each a list of [x,y,z,material].
 */
export function findUnsupported(scene, seeds, limit = 80000) {
  const pieces = [], held = new Set(), seen = new Set(), soft = scene.soft ?? (() => false);
  for (const seed of seeds) {
    if (seen.has(key(...seed))) continue;
    const first = scene.get(...seed);
    if (!first || soft(first) || scene.anchored(...seed)) continue;
    const piece = [], stack = [[...seed, first]], mine = new Set([key(...seed)]);
    let supported = false;
    while (stack.length && !supported) {
      const v = stack.pop(), [x, y, z] = v;
      piece.push(v);
      if (piece.length > limit) { supported = true; break; }
      // pushing "down" last means it is explored first, which reaches the ground quickly
      for (let d = DIRS.length - 1; d >= 0; d--) {
        const nx = x + DIRS[d][0], ny = y + DIRS[d][1], nz = z + DIRS[d][2], k = key(nx, ny, nz);
        if (mine.has(k)) continue;
        const m = scene.get(nx, ny, nz);
        if (!m || soft(m)) continue;
        if (scene.anchored(nx, ny, nz) || held.has(k)) { supported = true; break; }
        mine.add(k); stack.push([nx, ny, nz, m]);
      }
    }
    for (const k of mine) { seen.add(k); if (supported) held.add(k); }
    if (!supported) { addFoliage(scene, soft, piece, mine); pieces.push(piece); }
  }
  return pieces;
}

// leaves go down with the wood they hang on, but never hold it up
function addFoliage(scene, soft, piece, mine) {
  let edge = piece.slice();
  for (let step = 0; step < LEAF_REACH && edge.length; step++) {
    const next = [];
    for (const [x, y, z] of edge) for (const [a, b, c] of DIRS) {
      const nx = x + a, ny = y + b, nz = z + c, k = key(nx, ny, nz);
      if (mine.has(k)) continue;
      const m = scene.get(nx, ny, nz);
      if (!m || !soft(m)) continue;
      mine.add(k); next.push([nx, ny, nz, m]);
    }
    for (const v of next) piece.push(v);
    edge = next;
  }
}

/** voxels the piece can drop before something stops it */
export function fallDistance(scene, piece, max = 600) {
  const own = new Set(piece.map(([x, y, z]) => key(x, y, z)));
  const bottom = piece.filter(([x, y, z]) => !own.has(key(x, y - 1, z)));
  let d = 0;
  while (d < max && bottom.every(([x, y, z]) => own.has(key(x, y - d - 1, z)) || !scene.get(x, y - d - 1, z))) d++;
  return d;
}
