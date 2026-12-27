export const VOXEL = 0.1, TILE = 32, MAX_Y = 512;
/** cells per side and voxels per cell, nearest first */
export const LEVELS = [{ cells: 32, s: 1 }, { cells: 64, s: 2 }, { cells: 64, s: 4 }, { cells: 64, s: 8 }];
export const MAT = { grass: 1, dirt: 2, stone: 3, concrete: 4, brick: 5, rubble: 6, wood: 7, asphalt: 8, sand: 9 };
export const RUIN = { x0: 1220, x1: 1340, z0: 1190, z1: 1280, base: 90 };

function hash(x, z, s) {
  let h = Math.imul(x, 374761393) ^ Math.imul(z, 668265263) ^ Math.imul(s, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise(x, z, s) {
  const xi = Math.floor(x), zi = Math.floor(z), fx = x - xi, fz = z - zi;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash(xi, zi, s), b = hash(xi + 1, zi, s), c = hash(xi, zi + 1, s), d = hash(xi + 1, zi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

const BLOCK = 64, MAX_BLOCKS = 600;
const chunk = v => v >> 5; // 32-voxel edit chunks, also correct for negative positions
const local = (x, y, z) => (x & 31) + 32 * (z & 31) + 1024 * y;

export class World {
  constructor(seed) { this.seed = seed | 0; this.edits = new Map(); this.blocks = new Map(); }

  /** cached, for physics and full-detail tiles */
  height(x, z) {
    const key = (x >> 6) + ',' + (z >> 6);
    let b = this.blocks.get(key);
    if (!b) {
      if (this.blocks.size >= MAX_BLOCKS) this.blocks.delete(this.blocks.keys().next().value);
      this.blocks.set(key, (b = new Int16Array(BLOCK * BLOCK)));
    }
    const i = (x & 63) + BLOCK * (z & 63);
    return b[i] || (b[i] = this.noiseHeight(x, z));
  }

  noiseHeight(x, z) {
    const s = this.seed;
    const ridge = 1 - Math.abs(noise(x / 420, z / 420, s + 3) * 2 - 1);
    const mask = Math.max(0, noise(x / 1800, z / 1800, s + 4) - 0.45) * 2;
    let h = 40 + noise(x / 2600, z / 2600, s + 6) * 120 + noise(x / 640, z / 640, s) * 70
      + noise(x / 190, z / 190, s + 1) * 22 + noise(x / 47, z / 47, s + 2) * 5 + noise(x / 11, z / 11, s + 5) * 1.4
      + ridge * ridge * mask * 230;
    // blend into a flat plot around the starting ruin
    const d = Math.hypot(Math.max(RUIN.x0 - x, 0, x - RUIN.x1), Math.max(RUIN.z0 - z, 0, z - RUIN.z1));
    const t = Math.max(0, Math.min(1, (d - 30) / 400));
    h = RUIN.base + (h - RUIN.base) * t * t * (3 - 2 * t);
    return Math.max(4, Math.min(MAX_Y - 4, Math.round(h)));
  }

  /** null = not part of the ruin */
  ruin(x, y, z) {
    const R = RUIN;
    if (x < R.x0 - 25 || x >= R.x1 + 25 || z < R.z0 - 25 || z >= R.z1 + 25) return null;
    const s = this.seed, dy = y - R.base;
    if (dy < -2 || dy >= 72) return null;
    const inX = x >= R.x0 && x < R.x1, inZ = z >= R.z0 && z < R.z1;
    if (inX && inZ) {
      if (dy < 0) return MAT.concrete;
      const sideZ = z < R.z0 + 3 || z >= R.z1 - 3, sideX = x < R.x0 + 3 || x >= R.x1 - 3;
      if (sideX || sideZ) {
        const top = 18 + noise(x / 23, z / 23, s + 9) * 58 + hash(x >> 2, z >> 1, s) * 4;
        if (dy < top) {
          const along = sideZ ? x - R.x0 : z - R.z0, f = dy % 30;
          const door = z >= R.z1 - 3 && along >= 54 && along < 66 && dy < 22;
          const window = along % 30 >= 10 && along % 30 < 22 && f >= 10 && f < 22;
          if (door || window) return 0;
          return (dy / 3 | 0) % 10 === 9 ? MAT.concrete : MAT.brick;
        }
      }
      if (dy >= 28 && dy < 30 && x < R.x0 + 80 && noise(x / 17, z / 17, s + 11) < 0.62) return MAT.wood;
    }
    const near = inX && inZ ? 1 : 0.6;
    const pile = (noise(x / 13, z / 13, s + 13) - 0.55) * 22 * near;
    if (dy >= 0 && dy < pile) return hash(x >> 1, (z >> 1) + dy * 131, s) < 0.5 ? MAT.rubble : MAT.brick;
    return null;
  }

  natural(x, y, z) {
    if (y < 0) return MAT.stone;
    if (y >= MAX_Y) return 0;
    const r = this.ruin(x, y, z);
    if (r !== null) return r;
    return this.ground(y, z, this.height(x, z), x);
  }

  ground(y, z, h, x) {
    if (y >= h) return 0;
    if (y < h - 14) return MAT.stone;
    if (y < h - 2) return MAT.dirt;
    if (Math.abs(z - RUIN.z1 - 50) < 28) return MAT.asphalt;
    if (h > 260) return MAT.stone;
    return noise(x / 90, z / 90, this.seed + 7) > 0.62 ? MAT.sand : MAT.grass;
  }

  edited(x, y, z) {
    return this.edits.size ? this.edits.get(chunk(x) + ',' + chunk(z))?.get(local(x, y, z)) : undefined;
  }
  get(x, y, z) { return this.edited(x, y, z) ?? this.natural(x, y, z); }

  set(x, y, z, mat) {
    if (y < 1 || y >= MAX_Y) return;
    const k = chunk(x) + ',' + chunk(z);
    if (!this.edits.has(k)) this.edits.set(k, new Map());
    this.edits.get(k).set(local(x, y, z), mat);
  }

  carve(cx, cy, cz, r) {
    const dirty = new Set();
    for (let x = cx - r; x <= cx + r; x++) for (let y = cy - r; y <= cy + r; y++) for (let z = cz - r; z <= cz + r; z++)
      if ((x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2 <= r * r && this.get(x, y, z)) this.set(x, y, z, 0);
    for (let tx = chunk(cx - r - 1); tx <= chunk(cx + r + 1); tx++)
      for (let tz = chunk(cz - r - 1); tz <= chunk(cz + r + 1); tz++) dirty.add(tx + ',' + tz);
    return [...dirty];
  }

  editsFor(L, tx, tz) {
    const out = [], n = (LEVELS[L].cells * LEVELS[L].s) / 32;
    if (!this.edits.size) return out;
    for (let x = tx * n - 1; x <= (tx + 1) * n; x++) for (let z = tz * n - 1; z <= (tz + 1) * n; z++) {
      const m = this.edits.get(x + ',' + z);
      if (m) out.push([x + ',' + z, [...m]]);
    }
    return out;
  }
  loadEdits(list) { this.edits = new Map(list.map(([k, v]) => [k, new Map(v)])); }
}

/** Voxel data for one column tile, with a one-cell border. y0 is in cells. */
export function fillTile(world, L, tx, tz) {
  const { cells, s } = LEVELS[L], sx = cells + 2, sz = cells + 2, half = s >> 1, span = cells * s;
  const hs = new Int16Array(sx * sz);
  let lo = MAX_Y, hi = 0;
  for (let i = 0; i < sx; i++) for (let k = 0; k < sz; k++) {
    const x = tx * span + (i - 1) * s + half, z = tz * span + (k - 1) * s + half;
    const h = s === 1 ? world.height(x, z) : world.noiseHeight(x, z);
    hs[i + sx * k] = h; lo = Math.min(lo, h); hi = Math.max(hi, h);
  }
  const x0 = tx * span, z0 = tz * span;
  const atRuin = x0 < RUIN.x1 + 25 && x0 + span > RUIN.x0 - 25 && z0 < RUIN.z1 + 25 && z0 + span > RUIN.z0 - 25;
  if (atRuin) hi = Math.max(hi, RUIN.base + 72);
  for (const [, m] of world.editsFor(L, tx, tz)) for (const [idx] of m) {
    const y = idx >> 10; lo = Math.min(lo, y); hi = Math.max(hi, y);
  }
  const y0 = Math.max(0, Math.floor(lo / s) - 6), sy = Math.ceil((hi + 1) / s) + 2 - y0;
  const data = new Uint8Array(sx * sz * sy);
  const probes = [0, half, s - 1];
  for (let k = 0; k < sz; k++) for (let i = 0; i < sx; i++) {
    const vx = tx * span + (i - 1) * s, vz = tz * span + (k - 1) * s, h = hs[i + sx * k];
    const border = i === 0 || k === 0 || i === sx - 1 || k === sz - 1;
    for (let j = 0; j < sy; j++) {
      const y = (j + y0) * s + half;
      // short walls on tile edges hide cracks between detail levels
      if (border && y >= h - 4 * s) continue;
      const x = vx + half, z = vz + half;
      let v = world.edited(x, y, z);
      if (v === undefined) {
        v = atRuin ? world.ruin(x, y, z) : null;
        v ??= world.ground(y, z, h, x);
        // thin walls must not vanish in distant tiles
        if (!v && s > 1 && atRuin)
          for (const a of probes) for (const b of probes) for (const c of probes) if (!v) v = world.ruin(vx + a, y - half + b, vz + c) || 0;
      }
      data[i + sx * (k + sz * j)] = v;
    }
  }
  return { data, sx, sy, sz, y0 };
}
