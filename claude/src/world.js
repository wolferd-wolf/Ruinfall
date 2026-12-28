import { hash, noise } from './noise.js';
import { terrainHeight, temperature, moisture, WATER, MAX_Y, SNOW, RUIN } from './terrain.js';
import { plantAt, plantVoxel, CELL, REACH } from './plants.js';
import { MAT, isSolid } from './materials.js';
export { MAT, isSolid, WATER, MAX_Y, RUIN };

export const VOXEL = 0.1, TILE = 32;
/** cells per side and voxels per cell, nearest first */
export const LEVELS = [{ cells: 32, s: 1 }, { cells: 64, s: 2 }, { cells: 64, s: 4 }, { cells: 64, s: 8 }];

const BLOCK = 64, MAX_BLOCKS = 600;
const chunk = v => v >> 5; // 32-voxel edit chunks, also correct for negative positions
const local = (x, y, z) => (x & 31) + 32 * (z & 31) + 1024 * y;

export class World {
  constructor(seed) { this.seed = seed | 0; this.grain = 1; this.edits = new Map(); this.blocks = new Map(); this.plants = new Map(); this.far = new Map(); }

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
  noiseHeight(x, z) { return terrainHeight(x, z, this.seed); }

  /** plant placement samples scattered points, which would waste whole height blocks */
  plantHeight(x, z) {
    const k = x + ',' + z;
    let h = this.far.get(k);
    if (h === undefined) {
      if (this.far.size > 40000) this.far.clear();
      this.far.set(k, (h = this.noiseHeight(x, z)));
    }
    return h;
  }
  plant(gx, gz) {
    const k = gx + ',' + gz;
    let p = this.plants.get(k);
    if (p === undefined) {
      if (this.plants.size > 20000) this.plants.clear();
      this.plants.set(k, (p = plantAt(this, gx, gz)));
    }
    return p;
  }
  /** plants whose centre lies in the square */
  plantsIn(x0, z0, size) {
    const out = [];
    for (let gx = Math.floor(x0 / CELL); gx <= Math.floor((x0 + size - 1) / CELL); gx++)
      for (let gz = Math.floor(z0 / CELL); gz <= Math.floor((z0 + size - 1) / CELL); gz++) {
        const p = this.plant(gx, gz);
        if (p && p.x >= x0 && p.x < x0 + size && p.z >= z0 && p.z < z0 + size) out.push(p);
      }
    return out;
  }

  /** what covers the ground here; rise is the height change over 1.6 m */
  surface(x, z, h, rise, plain = false) {
    const s = this.seed, jitter = (plain ? 0 : (hash(x >> 2, z >> 2, s + 30) - 0.5) * 0.06) + (noise(x / 45, z / 45, s + 31) - 0.5) * 0.1;
    if (Math.abs(z - RUIN.z1 - 50) < 28 && Math.abs(x - RUIN.x0) < 1500 && h > WATER) return MAT.asphalt;
    if (h <= WATER + 3) return MAT.sand;
    if (h > SNOW + jitter * 500 && rise < 17) return MAT.snow;
    if (rise > 12 + jitter * 20) return MAT.stone;
    const wet = moisture(x, z, h, s) + jitter, warm = temperature(x, z, h, s) + jitter;
    if (h > 330 + jitter * 400) return rise > 8 ? MAT.stone : MAT.dryGrass;
    if (warm > 0.56 && wet < 0.34) return MAT.sand;
    if (wet < 0.45) return MAT.dryGrass;
    return wet > 0.6 ? MAT.forestFloor : MAT.grass;
  }
  rise(x, z) {
    return Math.max(Math.abs(this.height(x + 8, z) - this.height(x - 8, z)), Math.abs(this.height(x, z + 8) - this.height(x, z - 8)));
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

  ground(x, y, z, h, rise) {
    if (y >= h) return y < WATER ? MAT.water : 0;
    if (y < h - 14) return MAT.stone;
    const top = this.surface(x, z, h, rise);
    if (y >= h - 2) return top;
    return top === MAT.stone || top === MAT.snow ? MAT.stone : MAT.dirt;
  }

  tuft(x, y, z, h) {
    if (y < h || y > h + 1 || h <= WATER + 3 || hash(x, z, this.seed + 40) > 0.015) return 0;
    if (y - h > (hash(x, z, this.seed + 41) * 1.6 | 0)) return 0;
    const top = this.surface(x, z, h, this.rise(x, z));
    return top === MAT.grass || top === MAT.dryGrass || top === MAT.forestFloor ? MAT.tuft : 0;
  }

  natural(x, y, z) {
    if (y < 0) return MAT.stone;
    if (y >= MAX_Y) return 0;
    const r = this.ruin(x, y, z);
    if (r !== null) return r;
    const h = this.height(x, z);
    if (y < h) return this.ground(x, y, z, h, y < h - 14 ? 0 : this.rise(x, z));
    for (let gx = Math.floor((x - REACH) / CELL); gx <= Math.floor((x + REACH) / CELL); gx++)
      for (let gz = Math.floor((z - REACH) / CELL); gz <= Math.floor((z + REACH) / CELL); gz++) {
        const p = this.plant(gx, gz), m = p ? plantVoxel(p, x, y, z) : 0;
        if (m) return m;
      }
    return y < WATER ? MAT.water : this.tuft(x, y, z, h);
  }
  edited(x, y, z) {
    return this.edits.size ? this.edits.get(chunk(x) + ',' + chunk(z))?.get(local(x, y, z)) : undefined;
  }
  /** grain 2 makes every 2x2x2 block behave as one 20 cm voxel */
  get(x, y, z) {
    if (this.grain === 2) { x &= ~1; y &= ~1; z &= ~1; }
    return this.edited(x, y, z) ?? this.natural(x, y, z);
  }

  set(x, y, z, mat) {
    if (this.grain !== 2) return this.put(x, y, z, mat);
    for (let n = 0; n < 8; n++) this.put((x & ~1) + (n & 1), (y & ~1) + (n >> 1 & 1), (z & ~1) + (n >> 2), mat);
  }
  put(x, y, z, mat) {
    if (y < 1 || y >= MAX_Y) return;
    const k = chunk(x) + ',' + chunk(z);
    if (!this.edits.has(k)) this.edits.set(k, new Map());
    this.edits.get(k).set(local(x, y, z), mat);
  }

  dirtyAround(x0, z0, x1, z1) {
    const out = [];
    for (let tx = chunk(x0 - 1); tx <= chunk(x1 + 1); tx++) for (let tz = chunk(z0 - 1); tz <= chunk(z1 + 1); tz++) out.push(tx + ',' + tz);
    return out;
  }

  carve(cx, cy, cz, r) {
    const dirty = new Set();
    for (let x = cx - r; x <= cx + r; x++) for (let y = cy - r; y <= cy + r; y++) for (let z = cz - r; z <= cz + r; z++)
      {
        if ((x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2 > r * r) continue;
        const m = this.get(x, y, z);
        // digging below the water line floods the hole
        if (m && m !== MAT.water) this.set(x, y, z, y < WATER && this.height(x, z) <= WATER ? MAT.water : 0);
      }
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
  // in 20 cm mode the near tiles are sampled every second voxel, exactly where get() looks
  const coarse = L === 0 && world.grain === 2;
  const { cells, s } = coarse ? { cells: 16, s: 2 } : LEVELS[L];
  const sx = cells + 2, sz = cells + 2, half = coarse ? 0 : s >> 1, span = cells * s;
  const hs = new Int16Array(sx * sz);
  let lo = MAX_Y, hi = WATER;
  for (let i = 0; i < sx; i++) for (let k = 0; k < sz; k++) {
    const x = tx * span + (i - 1) * s + half, z = tz * span + (k - 1) * s + half;
    const h = s === 1 ? world.height(x, z) : world.noiseHeight(x, z);
    hs[i + sx * k] = h; lo = Math.min(lo, h); hi = Math.max(hi, h);
  }
  const x0 = tx * span, z0 = tz * span;
  const atRuin = x0 < RUIN.x1 + 25 && x0 + span > RUIN.x0 - 25 && z0 < RUIN.z1 + 25 && z0 + span > RUIN.z0 - 25;
  if (atRuin) hi = Math.max(hi, RUIN.base + 72);
  const reach = REACH + s, plants = [];
  for (let gx = Math.floor((x0 - reach) / CELL); gx <= Math.floor((x0 + span + reach) / CELL); gx++)
    for (let gz = Math.floor((z0 - reach) / CELL); gz <= Math.floor((z0 + span + reach) / CELL); gz++) {
      const p = world.plant(gx, gz);
      // the farthest level keeps only trees
      if (p && (s < 8 || p.tree)) { plants.push(p); hi = Math.max(hi, p.base + p.height + 8); }
    }
  for (const [, m] of world.editsFor(L, tx, tz)) for (const [idx] of m) {
    const y = idx >> 10; lo = Math.min(lo, y); hi = Math.max(hi, y);
  }
  const y0 = Math.max(0, Math.floor(lo / s) - 6), sy = Math.ceil((hi + 1) / s) + 2 - y0;
  const data = new Uint8Array(sx * sz * sy), layer = sx * sz;
  const probes = [0, half, s - 1];
  for (let k = 0; k < sz; k++) for (let i = 0; i < sx; i++) {
    const x = tx * span + (i - 1) * s + half, z = tz * span + (k - 1) * s + half, h = hs[i + sx * k];
    const border = i === 0 || k === 0 || i === sx - 1 || k === sz - 1;
    // slope from the tile's own grid, over about 1.6 m
    const n = Math.max(1, Math.round(8 / s));
    const iL = Math.max(0, i - n), iR = Math.min(sx - 1, i + n), kL = Math.max(0, k - n), kR = Math.min(sz - 1, k + n);
    const rise = s === 1 && (i < 9 || k < 9 || i > sx - 10 || k > sz - 10) ? world.rise(x, z)
      : Math.max(Math.abs(hs[iR + sx * k] - hs[iL + sx * k]) * 16 / ((iR - iL) * s), Math.abs(hs[i + sx * kR] - hs[i + sx * kL]) * 16 / ((kR - kL) * s));
    const surface = world.surface(x, z, h, rise, s > 1), under = surface === MAT.stone || surface === MAT.snow ? MAT.stone : MAT.dirt;
    for (let j = 0; j < sy; j++) {
      const y = (j + y0) * s + half;
      // short walls on tile edges hide cracks between detail levels
      if (border && y >= h - 4 * s && !(y >= h && y < WATER)) continue;
      let v = world.edited(x, y, z);
      if (v === undefined) {
        v = atRuin ? world.ruin(x, y, z) : null;
        v ??= y < h - 14 ? MAT.stone : y < h - 2 * s ? under : y < h ? surface : y < WATER ? MAT.water : 0;
        // thin walls must not vanish in distant tiles
        if (!v && s > 1 && !coarse && atRuin)
          for (const a of probes) for (const b of probes) for (const c of probes) if (!v) v = world.ruin(x - half + a, y - half + b, z - half + c) || 0;
      }
      data[i + sx * k + layer * j] = v;
    }
    if ((s === 1 || coarse) && !border) {
      for (let y = coarse ? (h + 1) & ~1 : h; y < h + 2; y += s) {
        const c = i + sx * k + layer * (y / s - y0);
        if (!data[c] && world.edited(x, y, z) === undefined && world.tuft(x, y, z, h)) data[c] = MAT.tuft;
      }
    }
  }
  for (const p of plants) {
    const r = p.radius + 4;
    const i0 = Math.max(1, Math.floor((p.x - r - x0) / s) + 1), i1 = Math.min(sx - 2, Math.floor((p.x + r - x0) / s) + 1);
    const k0 = Math.max(1, Math.floor((p.z - r - z0) / s) + 1), k1 = Math.min(sz - 2, Math.floor((p.z + r - z0) / s) + 1);
    const j0 = Math.max(0, Math.floor((p.base - 6) / s) - y0), j1 = Math.min(sy - 1, Math.floor((p.base + p.height + 6) / s) - y0);
    for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const c = i + sx * k + layer * j;
      if (data[c] && data[c] !== MAT.tuft && data[c] !== MAT.water) continue;
      const x = x0 + (i - 1) * s + half, y = (j + y0) * s + half, z = z0 + (k - 1) * s + half;
      const m = plantVoxel(p, x, y, z, s > 1);
      if (m && world.edited(x, y, z) === undefined) data[c] = m;
    }
  }
  // shading in corners is invisible far away and stops faces merging
  return coarse ? doubled(data, sx, sy, sz, y0) : { data, sx, sy, sz, y0, shade: s < 4 };
}

// back to 10 cm cells, so the mesher and tile placement stay the same
function doubled(data, sx, sy, sz, y0) {
  const n = 2 * (sx - 2) + 2, m = 2 * (sz - 2) + 2, out = new Uint8Array(n * m * sy * 2);
  const from = i => (i === 0 ? 0 : ((i - 1) >> 1) + 1);
  for (let j = 0; j < sy * 2; j++) for (let k = 0; k < m; k++) for (let i = 0; i < n; i++)
    out[i + n * (k + m * j)] = data[from(i) + sx * (from(k) + sz * (j >> 1))];
  return { data: out, sx: n, sy: sy * 2, sz: m, y0: y0 * 2, shade: true };
}
