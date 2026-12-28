// Trees, bushes, boulders and grass. One shape function each, shared by drawing and physics.
import { hash, noise, smooth } from './noise.js';
import { WATER, SNOW, RUIN, temperature, moisture } from './terrain.js';
import { MAT } from './materials.js';

export const CELL = 48; // one possible large plant per 4.8 m square
export const REACH = 26; // widest crown radius

export function plantAt(world, gx, gz) {
  const s = world.seed, r = k => hash(gx, gz, s + 100 + k);
  const x = gx * CELL + Math.floor(r(1) * CELL), z = gz * CELL + Math.floor(r(2) * CELL);
  if (x > RUIN.x0 - 50 && x < RUIN.x1 + 50 && z > RUIN.z0 - 50 && z < RUIN.z1 + 90) return null;
  const base = world.plantHeight(x, z);
  if (base <= WATER + 2 || base > SNOW - 40) return null;
  if (Math.abs(world.plantHeight(x + 8, z) - base) > 7 || Math.abs(world.plantHeight(x, z + 8) - base) > 7) return null;
  const wet = moisture(x, z, base, s), warm = temperature(x, z, base, s);
  // forests grow in wet country, in patches with clearings between them
  const forest = smooth(0.42, 0.66, wet) * smooth(0.34, 0.56, noise(x / 620, z / 620, s + 11));
  const roll = r(3);
  if (roll < forest * 0.85 + 0.003) {
    const conifer = warm < 0.42 || (warm < 0.55 && r(4) < 0.5);
    const dead = r(5) < (wet < 0.45 ? 0.5 : 0.06);
    const height = Math.round((conifer ? 55 : 42) + r(6) * 38);
    return { tree: true, x, z, base, kind: dead ? 'dead' : conifer ? 'pine' : 'broad', height, radius: Math.round(height * (conifer ? 0.22 : 0.3)), seed: (r(7) * 1e6) | 0 };
  }
  if (roll > 0.93) return { x, z, base, kind: r(4) < (base > 240 ? 0.9 : 0.25) ? 'rock' : 'bush', radius: 4 + Math.floor(r(6) * 7), height: 10, seed: (r(7) * 1e6) | 0 };
  return null;
}

/** material of plant p at a voxel, or 0 */
/** plain = distant copy: smooth outline, so flat faces merge into few triangles */
export function plantVoxel(p, x, y, z, plain = false) {
  const dx = x - p.x, dz = z - p.z, dy = y - p.base;
  if (p.kind === 'bush' || p.kind === 'rock') {
    const flat = p.kind === 'rock' ? 1.6 : 1.3;
    const d = Math.hypot(dx, dy * flat, dz) + (hash((x >> 1) + (y >> 1) * 57, z >> 1, p.seed) - 0.5) * 2.5;
    return dy >= -2 && d < p.radius ? (p.kind === 'rock' ? MAT.stone : MAT.leaf) : 0;
  }
  if (dy < -3 || dy > p.height + 6) return 0;
  const d = Math.hypot(dx, dz), trunk = Math.max(1.2, (p.height / 24) * (1 - (dy / p.height) * 0.6));
  if (dy < p.height * (p.kind === 'dead' ? 1 : 0.85) && d <= trunk) return MAT.trunk;
  // leaf clumps are 40 cm so they stay cheap to draw
  const clump = plain ? 0.5 : hash((x >> 2) + (y >> 2) * 131, z >> 2, p.seed);
  if (p.kind === 'pine') {
    const t = (dy - p.height * 0.22) / (p.height * 0.83);
    if (t < 0 || t > 1) return 0;
    const tier = plain ? 0.8 : 1 - ((dy % 9) / 9) * 0.45;
    return d < p.radius * (1 - t) * tier + 1 + (clump - 0.5) * 3 ? MAT.pine : 0;
  }
  if (p.kind === 'broad') {
    const cy = dy - p.height * 0.72;
    return Math.hypot(dx, cy * 1.25, dz) < p.radius + (clump - 0.5) * 6 ? MAT.leaf : 0;
  }
  // bare branches
  for (let i = 0; i < 4; i++) {
    const at = p.height * (0.5 + i * 0.11), len = p.radius * (1 - i * 0.15), a = hash(i, 3, p.seed) * 6.283;
    const along = dx * Math.cos(a) + dz * Math.sin(a);
    if (along > 0 && along < len && Math.abs(dx * -Math.sin(a) + dz * Math.cos(a)) < 1.1 && Math.abs(dy - at - along * 0.6) < 1.1) return MAT.trunk;
  }
  return 0;
}
