import {
  VOXEL, TILE, MAX_Y, SEA, MAT, PALETTE, MAT_NAMES, BIOME, BIOME_DEFS, BIOME_BY_ID, CLIMATE_RULES, classifyBiome,
} from './biomes.js';

export { VOXEL, TILE, MAX_Y, SEA, MAT, PALETTE, MAT_NAMES, BIOME, BIOME_DEFS, BIOME_BY_ID, CLIMATE_RULES, classifyBiome };

/** cells per side and voxels per cell, nearest first */
export const LEVELS = [{ cells: 32, s: 1 }, { cells: 64, s: 2 }, { cells: 64, s: 4 }, { cells: 64, s: 8 }];
export const RUIN = { x0: 1220, x1: 1340, z0: 1190, z1: 1280, base: 94 };

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const lerp = (a, b, t) => a + (b - a) * t;

const GX = [1, -1, 1, -1, 1, -1, 0, 0];
const GY = [1, 1, -1, -1, 0, 0, 1, -1];
const GN = [0.70710678, 0.70710678, 0.70710678, 0.70710678, 1, 1, 1, 1];

function hashInt(x, z, s) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263) ^ Math.imul(s | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}
function hash(x, z, s) { return hashInt(x, z, s) / 4294967296; }

function gnoise(x, z, s) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const fx = x - xi, fz = z - zi;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fz * fz * fz * (fz * (fz * 6 - 15) + 10);

  const h00 = hashInt(xi, zi, s) & 7;
  const h10 = hashInt(xi + 1, zi, s) & 7;
  const h01 = hashInt(xi, zi + 1, s) & 7;
  const h11 = hashInt(xi + 1, zi + 1, s) & 7;

  const d00 = (GX[h00] * fx + GY[h00] * fz) * GN[h00];
  const d10 = (GX[h10] * (fx - 1) + GY[h10] * fz) * GN[h10];
  const d01 = (GX[h01] * fx + GY[h01] * (fz - 1)) * GN[h01];
  const d11 = (GX[h11] * (fx - 1) + GY[h11] * (fz - 1)) * GN[h11];

  return lerp(lerp(d00, d10, u), lerp(d01, d11, u), v) * 1.35;
}

function noise01(x, z, s) { return clamp(gnoise(x, z, s) * 0.5 + 0.5, 0, 1); }

function fbm(x, z, s, octaves) {
  let sum = 0, amp = 0.5, norm = 0, freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += gnoise(x * freq, z * freq, s + i * 31) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

function ridged(x, z, s, octaves) {
  let sum = 0, amp = 0.55, weight = 1, norm = 0, freq = 1;
  for (let i = 0; i < octaves; i++) {
    let n = 1 - Math.abs(gnoise(x * freq, z * freq, s + i * 43));
    n = n * n * weight;
    weight = clamp(n * 1.65, 0.2, 1);
    sum += n * amp;
    norm += amp;
    amp *= 0.48;
    freq *= 2.07;
  }
  return clamp(sum / norm, 0, 1);
}

function terrace(val, steps, strength) {
  const scaled = val * steps;
  const f = Math.floor(scaled);
  const t = scaled - f;
  const shaped = t < 0.28 ? smooth(0, 0.28, t) * 0.86 : 0.86 + smooth(0.28, 1, t) * 0.14;
  return lerp(val, (f + shaped) / steps, strength);
}

function distSeg2D(px, pz, ax, az, bx, bz) {
  const abx = bx - ax, abz = bz - az;
  const len2 = abx * abx + abz * abz;
  const t = len2 > 0 ? clamp(((px - ax) * abx + (pz - az) * abz) / len2, 0, 1) : 0;
  return Math.hypot(px - (ax + abx * t), pz - (az + abz * t));
}

function distSeg3D(px, py, pz, ax, ay, az, bx, by, bz) {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const len2 = abx * abx + aby * aby + abz * abz;
  const t = len2 > 0 ? clamp(((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / len2, 0, 1) : 0;
  const dx = px - (ax + abx * t), dy = py - (ay + aby * t), dz = pz - (az + abz * t);
  return { d: Math.sqrt(dx * dx + dy * dy + dz * dz), t };
}

const BLOCK = 64, MAX_BLOCKS = 900;
const chunk = v => v >> 5;
const local = (x, y, z) => (x & 31) + 32 * (z & 31) + 1024 * y;

const TREE_CELL = 58;     // 5.8 m spacing for genuinely lush multi-age forest/taiga canopy
const BOULDER_CELL = 58;  // 5.8 m spacing for boulders, fallen logs, driftwood
const SHRUB_CELL = 24;    // 2.4 m spacing for lush ferns, shrubs, heather & marsh reeds
const TREE_MAX_H = 88;

export class World {
  constructor(seed) {
    this.seed = seed | 0;
    this.edits = new Map();
    this.blocks = new Map(); // cached height integers (fast for physics / water / shadow raymarch)
  }

  /**
   * Gently meandering post-apocalyptic highway Z coordinate for a given X.
   * Pinned cleanly south of RUIN.z1 across the starting sector so the road NEVER runs through the building!
   */
  roadCenterZ(x) {
    const s = this.seed;
    const base = RUIN.z1 + 58;
    const ruinX = RUIN.x0 + 60;
    const away = smooth(200, 920, Math.abs(x - ruinX));
    return base + away * (gnoise(x / 1950, 0.37, s + 91) * 230 + gnoise(x / 680, 1.13, s + 97) * 48);
  }

  /** True perpendicular distance to the highway + local slope-corrected arc approximation + spur distance. */
  roadInfo(x, z) {
    const cz = this.roadCenterZ(x);
    const czL = this.roadCenterZ(x - 16), czR = this.roadCenterZ(x + 16);
    const dzdx = (czR - czL) / 32;
    const slopeFactor = Math.hypot(1, dzdx);
    const dMain = Math.abs(z - cz) / slopeFactor;
    const doorX = RUIN.x0 + 60;
    const spurZ0 = RUIN.z1 - 2, spurZ1 = this.roadCenterZ(doorX);
    let dSpur = 1e9;
    if (z >= spurZ0 && z <= spurZ1 + 12) {
      dSpur = distSeg2D(x, z, doorX, spurZ0, doorX, spurZ1);
    }
    const arc = x;
    return { dist: Math.min(dMain, dSpur), onSpur: dMain > 24 && dSpur < dMain, dMain, centerZ: cz, arc, side: z >= cz ? 1 : -1 };
  }

  fields(x, z) {
    const s = this.seed;
    const wx = gnoise(x / 1650, z / 1650, s + 17) * 520 + gnoise(x / 580, z / 580, s + 19) * 120;
    const wz = gnoise(x / 1650 + 4.3, z / 1650 - 2.1, s + 23) * 520 + gnoise(x / 580 - 1.7, z / 580 + 3.1, s + 29) * 120;
    const px = x + wx, pz = z + wz;

    const cont = clamp(0.05 + fbm(px / 4800, pz / 4800, s + 31, 4) * 1.24 + gnoise(px / 1500, pz / 1500, s + 37) * 0.12, -1, 1);
    const erosion = clamp(0.50 + fbm(px / 3600, pz / 3600, s + 41, 3) * 0.68, 0, 1);

    const ridgeMacro = ridged(px / 1900, pz / 1900, s + 47, 4);
    const ridgeFine = ridged(px / 580, pz / 580, s + 53, 3);
    const ridges = clamp(ridgeMacro * 0.78 + ridgeFine * 0.22, 0, 1);

    // Keep the highway corridor near spawn gently grounded on continental land so it bridges rivers, not open bays
    const ruinX = RUIN.x0 + 60, roadBaseZ = RUIN.z1 + 58;
    const roadCorr = (1 - smooth(120, 620, Math.abs(z - roadBaseZ))) * (1 - smooth(700, 3400, Math.abs(x - ruinX)));
    const contAdj = clamp(cont + roadCorr * 0.22, -1, 1);

    // Separate WIDE outer river valley apron (valleyMask) from narrow wet river channel (river) -> ZERO knife-cut gorges!
    const rWarpX = gnoise(x / 1750, z / 1750, s + 59) * 520;
    const rWarpZ = gnoise(x / 1750 + 7.1, z / 1750 - 4.7, s + 61) * 520;
    const r1 = 1 - Math.abs(gnoise((x + rWarpX) / 5600, (z + rWarpZ) / 5600, s + 67));
    const r2 = 1 - Math.abs(gnoise((x - rWarpZ * 0.6) / 4200, (z + rWarpX * 0.6) / 4200, s + 71));
    const riverGate = smooth(-0.18, 0.04, contAdj) * (1 - smooth(0.40, 0.80, ridges * erosion));
    const valleyRaw = Math.max(smooth(0.84, 0.996, r1), smooth(0.88, 0.998, r2) * 0.72);
    const valleyMask = clamp(valleyRaw * riverGate, 0, 1);
    const riverRaw = Math.max(smooth(0.952, 0.996, r1), smooth(0.976, 0.998, r2) * 0.68);
    const river = clamp(riverRaw * riverGate, 0, 1);

    const coastCurve = contAdj < -0.16
      ? lerp(22, SEA - 3, smooth(-0.82, -0.16, contAdj))
      : contAdj < 0.16
        ? lerp(SEA - 3, 128, smooth(-0.16, 0.16, contAdj))
        : lerp(128, 255, smooth(0.16, 0.88, contAdj));

    const hillAmp = lerp(12, 52, erosion) * smooth(-0.18, 0.20, contAdj);
    const hills = fbm(px / 760, pz / 760, s + 73, 3) * hillAmp
      + gnoise(x / 195, z / 195, s + 79) * lerp(2.2, 8.2, erosion)
      + gnoise(x / 48, z / 48, s + 83) * 1.4;

    const mtnMask = smooth(-0.04, 0.44, contAdj) * smooth(0.24, 0.78, erosion + ridges * 0.28);
    const mtnHeight = Math.pow(ridges, 1.35) * mtnMask * 320;
    let h = coastCurve + hills + mtnHeight;

    let tempBase = clamp(0.36 + noise01(x / 10200, z / 10200, s + 103) * 0.50 + gnoise(x / 3200, z / 3200, s + 107) * 0.08, 0.34, 0.94);
    let moist = clamp(0.48 + fbm(x / 8600, z / 8600, s + 109, 3) * 0.72 + gnoise(x / 2600, z / 2600, s + 113) * 0.14, 0, 1);
    moist = clamp(moist + smooth(-0.06, -0.32, contAdj) * 0.16 + river * 0.24, 0, 1);

    // Keep the starting ruin & nearby highway clearly inside an Overgrown Meadow
    const dRuin = Math.hypot(Math.max(RUIN.x0 - x, 0, x - RUIN.x1), Math.max(RUIN.z0 - z, 0, z - RUIN.z1));
    const ruinClimate = 1 - smooth(320, 1280, dRuin);
    if (ruinClimate > 0.01) {
      tempBase = lerp(tempBase, 0.56, ruinClimate);
      moist = lerp(moist, 0.48, ruinClimate);
    }

    // Dramatic flat-topped Badlands mesas + steep canyon walls (real caprock steps, not rounded bumps!)
    const badlandsWeight = smooth(0.44, 0.58, tempBase) * (1 - smooth(0.32, 0.48, moist)) * smooth(0.38, 0.62, erosion) * smooth(SEA + 2, SEA + 22, h) * (1 - smooth(SEA + 115, SEA + 165, h));
    if (badlandsWeight > 0.01) {
      const gully = ridged(px / 440, pz / 440, s + 149, 2);
      const mesa = Math.max(0, 1 - gully * 1.45);
      h += (26 + mesa * 46) * badlandsWeight;
      const rel = clamp((h - SEA) / 160, 0, 1);
      h = lerp(h, SEA + terrace(rel, 5, 0.95) * 160, badlandsWeight * 0.96);
    }

    // Subtle wind-carved ash hollows and dunes in Ash Barrens
    const ashW = smooth(0.44, 0.54, tempBase) * (1 - smooth(0.32, 0.46, moist)) * (1 - smooth(0.42, 0.52, erosion)) * smooth(SEA + 4, SEA + 18, h);
    if (ashW > 0.01) {
      h += (gnoise(px / 220, pz / 220, s + 151) * 14 + ridged(px / 340, pz / 340, s + 157, 2) * 10 - 6) * ashW;
    }

    // Broad, genuinely gentle U-shaped river valleys using valleyMask, then subtle channel incision
    if (valleyMask > 0.005 && h > SEA - 12) {
      const wideEase = smooth(0.0, 0.92, valleyMask);
      const wideFloor = Math.min(h, SEA + lerp(92, 6, smooth(0.06, 0.88, valleyMask)));
      const ridgeSoft = 1.0 - smooth(210, 380, h) * 0.48;
      h = lerp(h, wideFloor, wideEase * 0.82 * ridgeSoft);
      if (river > 0.34) {
        const channelBed = SEA - 4 - smooth(0.56, 0.96, river) * 12;
        h = lerp(h, channelBed, smooth(0.34, 0.84, river) * 0.90 * smooth(0.24, 0.62, riverGate));
      }
    }

    // Blend smoothly into the dry, flat plot around the starting ruin (keeps meadow, avoids coastal sand pit!)
    h = lerp(RUIN.base, h, smooth(48, 520, dRuin));

    // Soft-weighted standing water pools inside saturated low marsh basins (zero vertical 2 m spikes!)
    const marshW = smooth(SEA - 3, SEA + 1, h) * (1 - smooth(SEA + 6, SEA + 13, h))
      * smooth(0.58, 0.68, moist) * (1 - smooth(0.46, 0.56, erosion)) * smooth(380, 520, dRuin);
    if (marshW > 0.01) {
      const pool = noise01(x / 135, z / 135, s + 161);
      if (pool > 0.44) h = lerp(h, SEA - 4.0, smooth(0.44, 0.66, pool) * marshW);
    }

    // Smooth road embankment ONLY on solid dry land (avoids thin sand dike causeways across shallow estuaries!)
    const road = this.roadInfo(x, z);
    if (road.dMain < 86 && h >= SEA + 4 && contAdj > 0.02) {
      const roadBlend = (1 - smooth(26, 86, road.dMain)) * (1 - smooth(0.30, 0.62, river));
      if (roadBlend > 0.01) {
        const target = Math.max(SEA + 10, lerp(RUIN.base, h, smooth(120, 900, Math.abs(x - ruinX))));
        h = lerp(h, target, roadBlend * 0.88);
      }
    }
    if (!road.onSpur && road.dMain < 28 && river > 0.36) {
      h = Math.min(h, SEA + 3);
    }

    // Asymptotic soft-cap keeps highest alpine peaks naturally pointed & ridged instead of shaved flat at y=500!
    const softMax = MAX_Y - 16;
    if (h > 385) h = 385 + (softMax - 385) * Math.tanh((h - 385) / (softMax - 385));
    h = clamp(Math.round(h), 4, MAX_Y - 12);

    const lapse = Math.max(0, (h - SEA - 18) / 260) * 0.58;
    const effTemp = clamp(tempBase - lapse, 0, 1);
    const effCont = dRuin < 580 ? Math.max(contAdj, 0.14) : contAdj;

    const biome = classifyBiome({ h, effTemp, moist, erosion, river, cont: effCont });
    return { h, cont: effCont, erosion, ridges, river, temp: tempBase, effTemp, moist, biome };
  }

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

  biomeAt(x, z) { return this.fields(x, z).biome; }
  noiseHeight(x, z) { return this.fields(x, z).h; }

  /** Smooth macro slope over a 16-voxel (1.6 m) baseline — eliminates stair-step checkerboard dots! */
  fastSlope(x, z) {
    const hx = this.height(x + 8, z) - this.height(x - 8, z);
    const hz = this.height(x, z + 8) - this.height(x, z - 8);
    return Math.hypot(hx, hz) / 16;
  }

  sample(x, z) {
    const f = this.fields(x, z);
    const road = this.roadInfo(x, z);
    return { ...f, slope: this.fastSlope(x, z), roadDist: road.dist, roadCenterZ: road.centerZ };
  }

  /** null = not part of the ruin */
  ruin(x, y, z) {
    const R = RUIN;
    if (x < R.x0 - 28 || x >= R.x1 + 28 || z < R.z0 - 28 || z >= R.z1 + 28) return null;
    const s = this.seed, dy = y - R.base;
    if (dy < -3 || dy >= 74) return null;
    const inX = x >= R.x0 && x < R.x1, inZ = z >= R.z0 && z < R.z1;
    if (inX && inZ) {
      if (dy < 0) {
        return noise01(x / 18, z / 18, s + 201) > 0.68 && dy === -1 ? MAT.moss : MAT.concrete;
      }
      const sideZ = z < R.z0 + 3 || z >= R.z1 - 3, sideX = x < R.x0 + 3 || x >= R.x1 - 3;
      if (sideX || sideZ) {
        const along = sideZ ? x - R.x0 : z - R.z0;
        const pilaster = (along % 30 < 3 || along < 4 || along >= (sideZ ? 116 : 86)) && dy < 54;
        // Sample decay height smoothly at wall bay center to guarantee structural continuity
        let top = 26 + noise01(x / 22, z / 22, s + 9) * 42 + noise01(x / 9, z / 9, s + 211) * 9 + (pilaster ? 5 : 0);
        const modAlong = along % 30;
        const inWinX = modAlong >= 10 && modAlong < 22;
        // Snap decay height cleanly below any window whose lintel isn't fully intact -> ZERO floating hooks!
        for (const fBase of [0, 30]) {
          if (inWinX && top > fBase + 10 && top < fBase + 29) top = fBase + 10;
        }
        if (dy < top) {
          const f = dy % 30;
          const door = z >= R.z1 - 3 && along >= 54 && along < 66 && dy < 22;
          const window = inWinX && f >= 10 && f < 22;
          if (door || window) return 0;
          // Recessed stone sills below windows & concrete lintel headers above windows
          if (inWinX && (f === 9 || f === 22)) return MAT.concrete;
          const mossH = 2 + noise01(x / 14, z / 14, s + 207) * 10;
          if (dy < mossH && noise01(x / 6, z / 6 + dy * 0.25, s + 203) > 0.36) return MAT.moss;
          // Natural tapered rain-streak soot below parapet tops & window sills + subtle brick patina
          const streak = noise01(x / 6, z / 6, s + 205);
          const underTop = dy >= top - 12 && streak > 0.62 && (dy - (top - 12)) / 12 > (1 - streak) * 1.6;
          const underSill = inWinX && f >= 5 && f <= 8 && streak > 0.56;
          if (underTop || underSill) return MAT.char;
          if (noise01(x / 10, z / 10 + dy * 0.4, s + 219) > 0.74) return MAT.rubble;
          if (dy >= top - 3 && noise01(x / 4, z / 4 + dy * 0.2, s + 221) > 0.45) return MAT.rubble;
          return MAT.brick;
        }
      }
      if (dy >= 28 && dy < 30 && x < R.x0 + 84 && ((z - R.z0) % 10 < 2 || noise01(x / 16, z / 16, s + 11) < 0.56)) {
        const fn = noise01(x / 8, z / 8, s + 229);
        if (fn > 0.76) return MAT.rubble;
        if (fn < 0.16) return MAT.moss;
        return noise01(x / 14, z / 14, s + 231) > 0.70 ? MAT.dead_wood : MAT.wood;
      }
    }
    const near = inX && inZ ? 1 : 0.62;
    const pile = (noise01(x / 14, z / 14, s + 13) - 0.55) * 20 * near;
    if (dy >= 0 && dy < pile) {
      const r = noise01(x / 4, z / 4 + dy * 0.8, s + 227);
      if (r < 0.54) return MAT.rubble;
      if (r < 0.72) return MAT.brick;
      return r < 0.88 ? MAT.stone : MAT.moss;
    }
    return null;
  }

  /** Sturdy weathered concrete girder bridge + visible wooden highway utility poles with crossarms. */
  bridgeAt(x, y, z, f, road) {
    if (road.onSpur) return 0;

    // Roadside wooden utility poles every ~240 voxels (24 m) along one side of clean dry highway stretches
    if (f.h >= SEA + 12 && f.river < 0.28 && road.side > 0 && road.dMain >= 27 && road.dMain <= 41) {
      const arcMod = Math.abs(Math.round(road.arc + 95)) % 240;
      const dy = y - f.h;
      if (arcMod < 3 && dy >= 0 && dy < 58 && Math.abs(road.dMain - 34) <= 1.6) {
        return MAT.dead_wood;
      }
      if (arcMod < 2 && dy >= 48 && dy <= 49 && Math.abs(road.dMain - 34) <= 7.0) {
        return MAT.dead_wood;
      }
      if (arcMod < 2 && dy === 50 && (Math.abs(road.dMain - 28.0) <= 0.8 || Math.abs(road.dMain - 40.0) <= 0.8)) {
        return MAT.stone;
      }
    }

    // Only span genuine river crossings or narrow shallow inlets — never infinite open-ocean viaducts!
    if (road.dMain > 27 || f.h >= SEA + 10) return 0;
    if (f.river <= 0.20 && f.cont <= -0.06) return 0;
    const deckY = SEA + 10;
    // Thick 4-voxel reinforced concrete girder deck keeps spans sturdy & prevents dirt/LOD bleed-through
    if (y >= deckY - 3 && y <= deckY) {
      if (Math.abs(road.dMain) > 24) return MAT.concrete;
      if (y === deckY) {
        if (Math.abs(road.dMain) < 1.25 && ((Math.floor(road.arc / 24) & 1) === 0) && noise01(x / 14, z / 14, this.seed + 251) > 0.22) {
          return MAT.road_line;
        }
        return MAT.asphalt;
      }
      return MAT.concrete;
    }
    // Solid continuous concrete curb guardrails across entire bridge deck (zero notched gaps!)
    if (f.h < deckY && y >= deckY + 1 && y <= deckY + 4 && road.dMain >= 23.5) {
      return MAT.concrete;
    }
    // Sturdy twin support piers every 80 voxels (8 m) reaching cleanly down into the riverbed
    if (y >= f.h - 2 && y < deckY - 3 && (Math.abs(Math.round(road.arc)) % 80) < 9 && road.dMain > 5 && road.dMain < 24) {
      return y < SEA + 2 ? MAT.moss : MAT.concrete;
    }
    return 0;
  }

  makeTreeProp(cx, cz) {
    const th = hashInt(cx, cz, this.seed + 307);
    const ox = cx * TREE_CELL + 14 + (((th >>> 10) & 255) / 255) * (TREE_CELL - 28) | 0;
    const oz = cz * TREE_CELL + 14 + (((th >>> 18) & 255) / 255) * (TREE_CELL - 28) | 0;
    if (ox >= RUIN.x0 - 48 && ox <= RUIN.x1 + 48 && oz >= RUIN.z0 - 48 && oz <= RUIN.z1 + 48) return null;
    const tp = (th & 1023) / 1024;
    const of = this.fields(ox, oz);
    if (of.h < SEA + 3 || of.river > 0.45 || of.biome === BIOME.RIVER_CHANNEL) return null;
    const b = of.biome;
    const ok = (b === BIOME.BOREAL_TAIGA && tp < 0.82) ||
      (b === BIOME.TEMPERATE_FOREST && tp < 0.78) ||
      (b === BIOME.MEADOW_PLAINS && tp < 0.14) ||
      (b === BIOME.ASH_BARRENS && tp < 0.20) ||
      (b === BIOME.MARSH_WETLAND && tp < 0.24) ||
      (b === BIOME.HIGHLAND_MOOR && tp < 0.08);
    if (!ok) return null;
    if (this.fastSlope(ox, oz) >= 0.72 || this.roadInfo(ox, oz).dist <= 46) return null;

    const r1 = ((th >>> 4) & 63) / 63;
    const r2 = ((th >>> 26) & 63) / 63;
    const angle = r1 * Math.PI * 2;
    const leanX = Math.cos(angle) * (0.06 + r2 * 0.10);
    const leanZ = Math.sin(angle) * (0.06 + r2 * 0.10);
    const isRusset = ((th >>> 2) & 3) === 0 || noise01(ox / 135, oz / 135, this.seed + 317) > 0.68;

    if (b === BIOME.BOREAL_TAIGA) {
      const h = Math.round(38 + r2 * 44);
      return { kind: 'spruce', ox, oz, oh: of.h, ob: b, h, rad: 24, leanX: leanX * 0.35, leanZ: leanZ * 0.35, angle, seed: th, maxY: of.h + h + 4, snow: of.effTemp < 0.25 };
    }
    if (b === BIOME.TEMPERATE_FOREST || b === BIOME.MEADOW_PLAINS) {
      const h = Math.round((b === BIOME.TEMPERATE_FOREST ? 36 : 38) + r2 * (b === BIOME.TEMPERATE_FOREST ? 34 : 22));
      const lobes = [];
      let maxReach = 0;
      for (let k = 0; k < 5; k++) {
        const la = angle + k * 1.28 + (hash(ox + k, oz, this.seed + 331) - 0.5) * 0.5;
        const reach = k === 4 ? 2 : 7 + hash(ox, oz + k, this.seed + 337) * 8;
        const ly = h - (k === 4 ? 2 : 10 + (k % 3) * 4);
        const rx = k === 4 ? 10 : 8 + hash(ox + k, oz + k, this.seed + 341) * 4;
        const ry = k === 4 ? 7 : 6 + hash(ox - k, oz, this.seed + 347) * 3;
        if (reach + rx + 4 > maxReach) maxReach = reach + rx + 4;
        lobes.push({
          cx: Math.cos(la) * reach + leanX * ly,
          cy: ly,
          cz: Math.sin(la) * reach + leanZ * ly,
          rx, ry,
        });
      }
      // Generous bounding radius guarantees ZERO flat vertical clipping across tile boundaries!
      return { kind: 'oak', ox, oz, oh: of.h, ob: b, h, rad: Math.ceil(maxReach + Math.abs(leanX) * h + Math.abs(leanZ) * h) + 2, leanX, leanZ, lobes, isRusset, seed: th, maxY: of.h + h + 11 };
    }
    if (b === BIOME.ASH_BARRENS || b === BIOME.HIGHLAND_MOOR) {
      const h = Math.round(22 + r2 * 22);
      const forks = [];
      for (let k = 0; k < 3; k++) {
        const fa = angle + k * 2.1 + 0.4;
        const startY = Math.round(h * (0.40 + k * 0.19));
        const len = 7 + Math.round(hash(ox + k, oz, this.seed + 353) * 9);
        forks.push({
          ax: leanX * startY, ay: startY, az: leanZ * startY,
          bx: leanX * startY + Math.cos(fa) * len,
          by: startY + len * 0.68,
          bz: leanZ * startY + Math.sin(fa) * len,
        });
      }
      return { kind: 'snag', ox, oz, oh: of.h, ob: b, h, rad: 22, leanX: leanX * 1.4, leanZ: leanZ * 1.4, forks, mat: b === BIOME.ASH_BARRENS ? MAT.dead_wood : MAT.bark, maxY: of.h + h + 9 };
    }
    const h = 3 + ((th >>> 26) & 3);
    const widthR = 2.8 + ((th >>> 14) & 3) * 0.6;
    return { kind: 'stump', ox, oz, oh: of.h, ob: b, h, widthR, angle, seed: th, rad: 8, maxY: of.h + h + 3 };
  }

  makeGroundProp(cx, cz) {
    const bh = hashInt(cx, cz, this.seed + 401);
    const bp = (bh & 1023) / 1024;
    if (bp >= 0.64) return null;
    const ox = cx * BOULDER_CELL + 10 + (((bh >>> 10) & 255) / 255) * (BOULDER_CELL - 20) | 0;
    const oz = cz * BOULDER_CELL + 10 + (((bh >>> 18) & 255) / 255) * (BOULDER_CELL - 20) | 0;
    if (ox >= RUIN.x0 - 46 && ox <= RUIN.x1 + 46 && oz >= RUIN.z0 - 46 && oz <= RUIN.z1 + 46) return null;
    const of = this.fields(ox, oz);
    if (of.h < SEA - 1 || this.roadInfo(ox, oz).dist <= 34 || this.fastSlope(ox, oz) >= 0.62) return null;
    const b = of.biome;
    // Cluster fBM leaves wide clean meadows while enriching rocky scree/ash/badlands biomes!
    const cl = noise01(ox / 420, oz / 420, this.seed + 419);
    const rockyBiome = b === BIOME.ASH_BARRENS || b === BIOME.ALPINE_SCREE || b === BIOME.BADLANDS_SCRUB;
    if (rockyBiome ? (cl < 0.24 || bp >= 0.36 + (cl - 0.24) * 0.52) : (cl < 0.40 || bp >= 0.24 + (cl - 0.40) * 0.58)) return null;
    const angle = (((bh >>> 4) & 63) / 63) * Math.PI * 2;
    // Reject boulders and fallen logs overlapping any nearby tree trunk footprint!
    const tcx0 = Math.floor(ox / TREE_CELL), tcz0 = Math.floor(oz / TREE_CELL);
    for (let ta = -1; ta <= 1; ta++) for (let tb = -1; tb <= 1; tb++) {
      const tp = this.makeTreeProp(tcx0 + ta, tcz0 + tb);
      if (tp && Math.hypot(ox - tp.ox, oz - tp.oz) < 18) return null;
    }
    if ((b === BIOME.COASTAL_BEACH && bp < 0.26) ||
        ((b === BIOME.TEMPERATE_FOREST || b === BIOME.BOREAL_TAIGA || b === BIOME.MARSH_WETLAND) && bp < 0.18)) {
      const len = 14 + ((bh >>> 26) & 7) * 2;
      const hx = Math.cos(angle) * (len * 0.5), hz = Math.sin(angle) * (len * 0.5);
      const hA = this.height(Math.round(ox - hx), Math.round(oz - hz));
      const hB = this.height(Math.round(ox + hx), Math.round(oz + hz));
      const hMid = this.height(ox, oz);
      // Reject logs over dips, stumps, or steep drops so none ever float mid-span!
      if (Math.abs(hA - hB) > 8 || Math.abs(hMid - (hA + hB) * 0.5) > 2) return null;
      return {
        kind: 'log', ox, oz, oh: Math.min(hA, hB, hMid), hA, hB, ob: b, rad: Math.ceil(len * 0.5) + 5,
        ax: -hx, az: -hz, bx: hx, bz: hz,
        r: 2.1 + ((bh >>> 2) & 1) * 0.7,
        mat: b === BIOME.COASTAL_BEACH ? MAT.dead_wood : MAT.bark,
        mossy: b !== BIOME.COASTAL_BEACH,
        bury: b === BIOME.COASTAL_BEACH ? -0.6 : 0.2,
        maxY: Math.max(hA, hB, hMid) + 5,
      };
    }
    const rad = 5 + ((bh >>> 26) & 7);
    const sx = 0.72 + ((bh >>> 1) & 15) / 15 * 0.65;
    const sz = 0.72 + ((bh >>> 5) & 15) / 15 * 0.65;
    const sy = 0.58 + ((bh >>> 9) & 15) / 15 * 0.55;
    return {
      kind: 'boulder', ox, oz, oh: of.h, ob: b, rad: Math.ceil(rad * Math.max(sx, sz)) + 4,
      r: rad, sx, sy, sz, cosA: Math.cos(angle), sinA: Math.sin(angle), seed: bh, bp, maxY: of.h + Math.ceil(rad * sy) + 3,
    };
  }

  makeShrubProp(cx, cz) {
    const sh = hashInt(cx, cz, this.seed + 457);
    const sp = (sh & 1023) / 1024;
    if (sp >= 0.56) return null;
    const ox = cx * SHRUB_CELL + 5 + (((sh >>> 10) & 255) / 255) * (SHRUB_CELL - 10) | 0;
    const oz = cz * SHRUB_CELL + 5 + (((sh >>> 18) & 255) / 255) * (SHRUB_CELL - 10) | 0;
    if (ox >= RUIN.x0 - 44 && ox <= RUIN.x1 + 44 && oz >= RUIN.z0 - 44 && oz <= RUIN.z1 + 44) return null;
    const of = this.fields(ox, oz);
    if (of.h < SEA || this.fastSlope(ox, oz) > 0.78 || this.roadInfo(ox, oz).dist < 34) return null;
    const b = of.biome;
    if ((b === BIOME.MARSH_WETLAND || b === BIOME.RIVER_CHANNEL) && of.h >= SEA + 1 && of.h <= SEA + 9) {
      const h = 6 + ((sh >>> 26) & 5);
      return { kind: 'reeds', ox, oz, oh: of.h, ob: b, rad: 6, h, maxY: of.h + h + 1 };
    }
    // Cluster fBM creates organic brush thickets & open grassy clearings (no flat coaster grid!)
    const cl = noise01(ox / 280, oz / 280, this.seed + 463);
    if (cl < 0.44) return null;
    if (b === BIOME.TEMPERATE_FOREST || b === BIOME.MEADOW_PLAINS || b === BIOME.BOREAL_TAIGA) {
      if (b === BIOME.MEADOW_PLAINS && sp > 0.20) return null;
      if (b === BIOME.BOREAL_TAIGA && sp > 0.30) return null;
      const r = 2.6 + ((sh >>> 26) & 3) * 0.85;
      const mat = b === BIOME.BOREAL_TAIGA
        ? (sp < 0.14 ? MAT.pine_duff : (sp < 0.22 ? MAT.moss : MAT.dark_foliage))
        : (sp < 0.10 ? MAT.dry_grass : (sp < 0.28 ? MAT.moss : MAT.foliage));
      return { kind: 'shrub', ox, oz, oh: of.h, ob: b, rad: Math.ceil(r) + 3, r, mat, seed: sh, maxY: of.h + Math.ceil(r * 1.4) + 2 };
    }
    if (b === BIOME.HIGHLAND_MOOR && sp < 0.30) {
      return { kind: 'shrub', ox, oz, oh: of.h, ob: b, rad: 5, r: 2.9, mat: sp < 0.18 ? MAT.heather : MAT.moss, seed: sh, maxY: of.h + 5 };
    }
    if (b === BIOME.BADLANDS_SCRUB && sp < 0.14) {
      return { kind: 'shrub', ox, oz, oh: of.h, ob: b, rad: 5, r: 2.6, mat: MAT.dry_grass, seed: sh, maxY: of.h + 5 };
    }
    return null;
  }

  evalProp(p, x, y, z) {
    const dx = x - p.ox, dz = z - p.oz, dy = y - p.oh;
    if (dy < -2 || y >= p.maxY) return 0;

    if (p.kind === 'oak') {
      const rootR = dy < 6 ? 3.2 - dy * 0.28 : Math.max(1.2, 2.0 - (dy / p.h) * 0.9);
      const tx = dx - p.leanX * dy, tz = dz - p.leanZ * dy;
      if (dy < p.h - 4 && tx * tx + tz * tz <= rootR * rootR) return MAT.bark;
      for (const l of p.lobes) {
        if (dy >= p.h * 0.48 && dy <= l.cy - 1) {
          const br = distSeg3D(dx, dy, dz, p.leanX * (p.h * 0.48), p.h * 0.48, p.leanZ * (p.h * 0.48), l.cx, l.cy, l.cz);
          if (br.t < 0.88 && br.d <= 1.35 - br.t * 0.55) return MAT.bark;
        }
        const lx = (dx - l.cx) / l.rx, ly = (dy - l.cy) / l.ry, lz = (dz - l.cz) / l.rx;
        const d2 = lx * lx + ly * ly + lz * lz;
        const s = this.seed;
        const leafGap = gnoise(x / 3.8, z / 3.8 + y * 0.18, s + 357);
        const wave = (gnoise(x / 7.5, z / 7.5, s + 359) + gnoise(x / 7.5, y / 7.5, s + 361)) * 0.26;
        if (d2 <= 1.0 + wave) {
          // Carve natural outer upper sky gaps without exposing detached branch stubs underneath
          if (d2 > 0.78 && dy > l.cy - 2 && leafGap < -0.24) continue;
          // Subtle whole-canopy autumn bronze-olive shift (never chunky orange polka-dot blotches!)
          if (p.isRusset) {
            const n3 = (gnoise(x / 6, z / 6, s + 367) + gnoise(x / 6, y / 6, s + 369)) * 0.5;
            if (d2 > 0.60 && n3 > 0.08) return MAT.autumn_leaf;
          }
          return MAT.foliage;
        }
      }
      return 0;
    }

    if (p.kind === 'spruce') {
      if (dy < 0 || dy >= p.h) return 0;
      const tx = dx - p.leanX * dy, tz = dz - p.leanZ * dy;
      const tr = dy < 5 ? 2.4 - dy * 0.18 : Math.max(0.8, 1.5 - (dy / p.h) * 0.9);
      if (dy < p.h - 2 && tx * tx + tz * tz <= tr * tr) return MAT.bark;
      if (dy >= 9) {
        const frac = (dy - 9) / (p.h - 9);
        const tierIdx = Math.floor((dy - 9) / 8);
        const whorl = ((dy - 9) % 8) / 8;
        const ang = Math.atan2(tz, tx);
        const lobes = 0.74 + 0.36 * Math.sin(ang * 5 + tierIdx * 2.1 + p.angle);
        const jitter = 0.88 + 0.22 * gnoise(tierIdx * 1.7 + p.ox * 0.01, p.oz * 0.01, this.seed + 373);
        // Smoothly damp whorl jump near the apex so conifer tips NEVER detach or float above the trunk!
        const whorlScale = lerp(1.0, 0.64 + (1 - whorl) * 0.46, 1 - smooth(0.70, 0.96, frac));
        const rad = Math.max(frac < 0.96 ? 1.4 : 0.8, (1 - Math.pow(frac, 0.84)) * 18.5 * whorlScale * lobes * jitter);
        const d2 = tx * tx + tz * tz;
        if (d2 <= rad * rad) {
          // Subtle snow caps restricted to high sub-alpine timberline (clean evergreen spruces in lower taiga!)
          if (p.snow && p.oh > SEA + 145 && frac > 0.30 && whorl <= 0.22 && d2 > rad * rad * 0.42) {
            if (gnoise(x / 6, z / 6 + y * 0.08, this.seed + 379) > 0.05) return MAT.snow;
          }
          return MAT.dark_foliage;
        }
      }
      return 0;
    }

    if (p.kind === 'snag') {
      if (dy < 0 || dy >= p.h + 9) return 0;
      const tx = dx - p.leanX * dy, tz = dz - p.leanZ * dy;
      const r = Math.max(0.8, 2.3 - (dy / p.h) * 1.6);
      if (dy < p.h && tx * tx + tz * tz <= r * r) return p.mat;
      for (const f of p.forks) {
        const br = distSeg3D(dx, dy, dz, f.ax, f.ay, f.az, f.bx, f.by, f.bz);
        if (br.d <= 1.25 - br.t * 0.55) return p.mat;
      }
      return 0;
    }

    if (p.kind === 'stump') {
      if (dy < 0 || dy >= p.h + 2) return 0;
      const d = Math.hypot(dx, dz);
      const baseR = p.widthR ?? 2.8;
      const maxR = dy < 3 ? baseR + 1.1 : baseR - dy * 0.06;
      const ang = Math.atan2(dz, dx) + (p.angle ?? 0);
      if (d <= maxR && d >= (dy > p.h - 2 ? 0.9 : 0)) {
        const jag = Math.round((Math.sin(ang * 2 + 0.7) * 1.4 + Math.cos(ang * 5 - 0.3) * 0.9));
        return dy < p.h + jag ? MAT.bark : 0;
      }
      return 0;
    }

    if (p.kind === 'log') {
      if (dy < -1 || y > p.maxY) return 0;
      // 3D segment sloped cleanly from endpoint ground height hA to hB + bury -> always grounded!
      const bury = p.bury ?? 0;
      const ay = (p.hA ?? p.oh) + 1.0 + bury, by = (p.hB ?? p.oh) + 1.0 + bury;
      const seg = distSeg3D(dx, y, dz, p.ax, ay, p.az, p.bx, by, p.bz);
      const taperR = p.r * (0.70 + 0.42 * (1 - seg.t));
      if (seg.d <= taperR) {
        const logTop = lerp(ay, by, seg.t);
        return p.mossy && y > logTop + 1.0 && seg.t > 0.18 && seg.t < 0.82 ? MAT.moss : p.mat;
      }
      return 0;
    }

    if (p.kind === 'boulder') {
      const rx = (dx * p.cosA - dz * p.sinA) / (p.sx || 1);
      const rz = (dx * p.sinA + dz * p.cosA) / (p.sz || 1);
      const ry = (dy + 0.6) / (p.sy || 0.85);
      const d = Math.sqrt(rx * rx + rz * rz + ry * ry);
      const warp = gnoise(x / 5.5, z / 5.5 + y * 0.35, this.seed + 409) * 1.75;
      if (d <= p.r * 0.72 + warp) {
        const bb = p.ob;
        if (bb === BIOME.COASTAL_BEACH) return MAT.gravel;
        if (bb === BIOME.BADLANDS_SCRUB) {
          const wBand = Math.floor((y + warp * 2.2) / 7);
          return ((wBand % 3) + 3) % 3 === 0 ? MAT.clay : MAT.sandstone;
        }
        if (bb === BIOME.ASH_BARRENS) return p.bp < 0.08 ? MAT.char : (p.bp < 0.24 ? MAT.shale : MAT.basalt);
        if (bb === BIOME.SNOW_PEAKS) return dy > p.r * (p.sy || 0.8) * 0.36 ? MAT.snow : MAT.granite;
        if (bb === BIOME.ALPINE_SCREE) return MAT.granite;
        return dy > p.r * (p.sy || 0.8) * 0.32 ? MAT.lichen_stone : MAT.stone;
      }
      return 0;
    }

    if (p.kind === 'shrub') {
      // Irregular multi-tuft ragged fern/bramble cluster (no uniform pancake chocolate-chip domes!)
      const maxH = p.r * 1.25 + 1;
      if (dy < 0 || dy >= maxH) return 0;
      const d2 = dx * dx + dz * dz;
      const rr = p.r * 1.25;
      if (d2 > rr * rr) return 0;
      const hsh = hashInt(dx + p.ox, dz + p.oz, this.seed + 467);
      const edgeFade = 1 - Math.sqrt(d2) / rr;
      if ((hsh & 3) === 0 && edgeFade < 0.55) return 0;
      const tuftH = Math.round(maxH * (0.28 + edgeFade * 0.58) * (0.55 + ((hsh >>> 4) & 7) / 14));
      if (dy >= tuftH) return 0;
      return dy === tuftH - 1 && (hsh & 16) && p.ob === BIOME.MEADOW_PLAINS ? MAT.dry_grass : p.mat;
    }

    if (p.kind === 'reeds') {
      if (dy < 0 || dy >= p.h) return 0;
      // Sparse slender single-voxel sedge stalks with seedhead tips (never chunky celery bars!)
      if (dx * dx + dz * dz > 22) return 0;
      const sh = hashInt(dx + p.ox, dz + p.oz, this.seed + 461);
      if ((sh & 15) !== 0) return 0;
      const bladeH = Math.max(3, Math.round(p.h * (0.50 + ((sh >>> 4) & 7) / 14)));
      if (dy >= bladeH) return 0;
      return dy >= bladeH - 2 && (sh & 32) ? MAT.dry_grass : MAT.reed_grass;
    }

    return 0;
  }

  /** Scan 3x3 cell neighborhood so physics & raycasts match rendered canopies, logs & boulders! */
  propAt(x, y, z) {
    const tcx = Math.floor(x / TREE_CELL), tcz = Math.floor(z / TREE_CELL);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const t = this.makeTreeProp(tcx + a, tcz + b);
      if (t) { const v = this.evalProp(t, x, y, z); if (v) return v; }
    }
    const bcx = Math.floor(x / BOULDER_CELL), bcz = Math.floor(z / BOULDER_CELL);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const g = this.makeGroundProp(bcx + a, bcz + b);
      if (g) { const v = this.evalProp(g, x, y, z); if (v) return v; }
    }
    const scx = Math.floor(x / SHRUB_CELL), scz = Math.floor(z / SHRUB_CELL);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const s = this.makeShrubProp(scx + a, scz + b);
      if (s) { const v = this.evalProp(s, x, y, z); if (v) return v; }
    }
    return 0;
  }

  /** Undulating tilted geological rock strata for alpine cliffs, thinner 10-voxel sedimentary bands in Badlands. */
  strataMat(x, y, z, biome) {
    const s = this.seed;
    const dip = x * 0.042 - z * 0.028;
    const warp = dip + gnoise(x / 320, z / 320, s + 503) * 66 + gnoise(x / 120, z / 120, s + 509) * 18 + gnoise(x / 46, y / 46, s + 513) * 8;
    const baseThick = biome === BIOME.BADLANDS_SCRUB ? 10 : 30;
    const thickVar = baseThick + gnoise(x / 260 + 2.1, z / 260 - 1.3, s + 517) * (biome === BIOME.BADLANDS_SCRUB ? 2.5 : 6);
    const band = Math.floor((y + warp) / thickVar);
    const mod = ((band % 6) + 6) % 6;

    if (biome === BIOME.BADLANDS_SCRUB) {
      if (mod === 0 || mod === 3) return MAT.sandstone;
      if (mod === 1) return MAT.clay;
      if (mod === 2) return MAT.limestone;
      if (mod === 4) return MAT.rust;
      return MAT.sandstone;
    }
    if (biome === BIOME.SNOW_PEAKS || biome === BIOME.ALPINE_SCREE) {
      if (mod === 0 || mod === 4) return MAT.shale;
      if (mod === 2) return MAT.stone;
      return MAT.granite;
    }
    if (biome === BIOME.ASH_BARRENS) {
      if (mod === 0) return MAT.shale;
      if (mod === 2) return MAT.lichen_stone;
      return mod % 2 ? MAT.stone : MAT.granite;
    }
    if (y < 32) return MAT.basalt;
    if (mod === 0) return MAT.shale;
    if (mod === 3) return MAT.limestone;
    if (mod === 4 && y > 140) return MAT.granite;
    return MAT.stone;
  }

  /** Biome surface material with multi-scale feathered transitions and uniform dark submerged silt. */
  surfaceMat(x, y, z, f, slope, patch, subPatch, biome = f.biome) {
    const slopeJitter = slope > 0.62 ? (subPatch - 0.5) * 0.14 : 0;
    if (slope + slopeJitter > 0.94) return this.strataMat(x, y, z, biome);
    if (slope + slopeJitter > 0.74) {
      if (biome === BIOME.BADLANDS_SCRUB) return this.strataMat(x, y, z, biome);
      if (biome === BIOME.SNOW_PEAKS) return patch > 0.45 ? MAT.snow : MAT.granite;
      if (biome === BIOME.ALPINE_SCREE) return patch > 0.50 ? MAT.gravel : MAT.shale;
      if (biome === BIOME.ASH_BARRENS) return patch > 0.52 ? MAT.gravel : MAT.ash;
      return patch > 0.55 ? MAT.lichen_stone : MAT.gravel;
    }
    if (y <= SEA - 1) return MAT.silt;
    if (y <= SEA + 1) {
      if (biome === BIOME.MARSH_WETLAND) return patch > 0.54 ? MAT.reed_grass : MAT.mud;
      if (biome === BIOME.RIVER_CHANNEL) return MAT.mud;
      return MAT.sand;
    }
    // Fine grit breakup prevents sharp kidney-bean solid blobs across meadows, ash & moor
    const grit = noise01(x / 22, z / 22, this.seed + 683);
    const softP = clamp(patch + (subPatch - 0.5) * 0.28 + (grit - 0.5) * 0.26, 0, 1);

    switch (biome) {
      case BIOME.COASTAL_BEACH:
        return softP > 0.80 ? MAT.gravel : MAT.sand;
      case BIOME.MARSH_WETLAND:
        return softP > 0.50 ? MAT.reed_grass : (subPatch > 0.46 ? MAT.moss : MAT.mud);
      case BIOME.RIVER_CHANNEL:
        return y <= SEA + 5 ? MAT.mud : (softP > 0.46 ? MAT.moss : MAT.reed_grass);
      case BIOME.TEMPERATE_FOREST:
        return softP > 0.56 ? MAT.moss : (subPatch > 0.72 ? MAT.pine_duff : MAT.grass);
      case BIOME.ASH_BARRENS:
        // Subtle charred ash drifts & basalt gravel (only faint dry grass at moist outer edge!)
        if (f.moist > 0.41 && softP > 0.62) return MAT.dry_grass;
        if (softP > 0.78) return MAT.char;
        if (softP < 0.36) return MAT.gravel;
        if (subPatch > 0.88 && grit > 0.78) return MAT.shale;
        return MAT.ash;
      case BIOME.BADLANDS_SCRUB:
        // Weathered sandstone/dust caprock regolith on flat mesa tops — expose zebra strata ONLY on steep walls!
        if (slope < 0.44) {
          if (softP > 0.82) return MAT.dry_grass;
          if (grit > 0.66) return MAT.gravel;
          return softP > 0.46 ? MAT.sandstone : MAT.limestone;
        }
        return this.strataMat(x, y, z, biome);
      case BIOME.HIGHLAND_MOOR:
        return softP > 0.48 ? MAT.heather : (grit > 0.66 ? MAT.lichen_stone : MAT.moss);
      case BIOME.BOREAL_TAIGA:
        if (f.effTemp < 0.26 && softP > 0.62) return MAT.snow;
        return softP > 0.44 ? MAT.pine_duff : MAT.moss;
      case BIOME.ALPINE_SCREE:
        if (f.effTemp < 0.22 && slope < 0.40 && softP > 0.58) return MAT.snow;
        if (slope < 0.32 && f.moist > 0.46 && softP < 0.26 && grit > 0.55) return MAT.lichen_stone;
        return softP > 0.52 ? MAT.granite : (grit > 0.46 ? MAT.gravel : MAT.shale);
      case BIOME.SNOW_PEAKS:
        return slope < 0.64 ? MAT.snow : MAT.ice;
      case BIOME.MEADOW_PLAINS:
      default:
        if (softP > 0.64 && f.moist < 0.56) return MAT.dry_grass;
        return f.moist > 0.50 && softP < 0.36 ? MAT.moss : MAT.grass;
    }
  }

  groundFrom(x, y, z, f, slope, roadDist, onSpur, roadArc = x) {
    const h = f.h;
    if (y >= h) return 0;

    const s = this.seed;
    const depth = h - 1 - y;
    const patch = noise01(x / 195, z / 195, s + 607);
    const subPatch = noise01(x / 72, z / 72, s + 601);

    // 1. Overgrown weathered highway & ruin connector spur
    const halfW = onSpur ? 12 : 24;
    if (roadDist < halfW + 9 && h >= SEA + 4 && f.river < 0.54) {
      if (roadDist < halfW) {
        if (depth === 0 && !onSpur && roadDist < 1.25 && ((Math.floor(roadArc / 24) & 1) === 0) && subPatch > 0.20) return MAT.road_line;
        if (depth <= 2) {
          const edge = smooth(halfW - 8, halfW, roadDist);
          const crack = noise01(x / 18, z / 18, s + 653);
          if (subPatch < edge * 0.62) return f.moist > 0.5 ? MAT.moss : MAT.dry_grass;
          if (crack < 0.08) return f.moist > 0.52 ? MAT.moss : MAT.gravel;
          return MAT.asphalt;
        }
        return MAT.gravel;
      }
      if (depth <= 2) return subPatch > 0.38 ? MAT.gravel : (f.moist > 0.5 ? MAT.moss : MAT.dry_grass);
    }

    // Isotropic 2D warp dithering propagated consistently to both subsurface and surface layers
    let biome = f.biome;
    if (depth < 12 && y > SEA + 1) {
      const jx = Math.round(gnoise(x / 68, z / 68, s + 641) * 58 + gnoise(x / 19, z / 19, s + 643) * 16);
      const jz = Math.round(gnoise(x / 68 + 3.1, z / 68 - 2.3, s + 647) * 58 + gnoise(x / 19 - 1.7, z / 19 + 4.1, s + 649) * 16);
      if (jx * jx + jz * jz > 400) {
        const jf = this.fields(x + jx, z + jz);
        if (jf.biome !== BIOME.DEEP_WATER && jf.biome !== BIOME.RIVER_CHANNEL && Math.abs(jf.h - f.h) < 36) {
          biome = jf.biome;
        }
      }
    }

    // 2. Deep subsurface bedrock driven by broad regional geology (ZERO vertical sandstone chimneys!)
    if (depth >= 12) {
      const geo = gnoise(x / 3600, z / 3600, s + 521);
      const geoBiome = geo > 0.32 ? BIOME.BADLANDS_SCRUB : (geo < -0.18 ? BIOME.ALPINE_SCREE : BIOME.MEADOW_PLAINS);
      return this.strataMat(x, y, z, geoBiome);
    }
    if (depth >= 4) {
      if (biome === BIOME.BADLANDS_SCRUB && slope >= 0.44) return this.strataMat(x, y, z, biome);
      if (biome === BIOME.COASTAL_BEACH || biome === BIOME.DEEP_WATER) return depth < 7 ? MAT.wet_sand : this.strataMat(x, y, z, BIOME.MEADOW_PLAINS);
      if (slope > 0.74) return this.strataMat(x, y, z, biome);
      return patch > 0.62 ? MAT.stone : (biome === BIOME.ASH_BARRENS ? MAT.gravel : MAT.dirt);
    }

    return this.surfaceMat(x, y, z, f, slope, patch, subPatch, biome);
  }

  ground(y, z, h, x) {
    const f = this.fields(x, z);
    const road = this.roadInfo(x, z);
    const slope = this.fastSlope(x, z);
    return this.groundFrom(x, y, z, { ...f, h }, slope, road.dist, road.onSpur, road.arc);
  }

  natural(x, y, z) {
    if (y < 0) return MAT.basalt;
    if (y >= MAX_Y) return 0;
    const r = this.ruin(x, y, z);
    if (r !== null) return r;
    const f = this.fields(x, z);
    const road = this.roadInfo(x, z);
    if (y >= f.h) {
      const br = this.bridgeAt(x, y, z, f, road);
      if (br) return br;
      return this.propAt(x, y, z);
    }
    const slope = this.fastSlope(x, z);
    return this.groundFrom(x, y, z, f, slope, road.dist, road.onSpur, road.arc);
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

/** Voxel data for one column tile, with full 1-cell context border (NO cutouts -> clean AO seams & zero sliced props!). */
export function fillTile(world, L, tx, tz) {
  const { cells, s } = LEVELS[L], sx = cells + 2, sz = cells + 2, half = s >> 1, span = cells * s;
  const fs = new Array(sx * sz);
  const hs = new Int16Array(sx * sz);
  const slopes = new Float32Array(sx * sz);
  const roadInfos = new Array(sx * sz);

  let lo = MAX_Y, hi = 0, hasBridge = false, hasPole = false, poleHi = 0;
  for (let i = 0; i < sx; i++) for (let k = 0; k < sz; k++) {
    const x = tx * span + (i - 1) * s + half, z = tz * span + (k - 1) * s + half;
    const f = world.fields(x, z);
    const idx = i + sx * k;
    fs[idx] = f;
    hs[idx] = f.h;
    if (f.h < lo) lo = f.h;
    if (f.h > hi) hi = f.h;
    const r = world.roadInfo(x, z);
    roadInfos[idx] = r;
    if (!r.onSpur && r.dMain <= 28 && f.h < SEA + 10 && (f.river > 0.20 || f.cont > -0.06)) hasBridge = true;
    if (!r.onSpur && r.side > 0 && r.dMain >= 26 && r.dMain <= 42 && f.h >= SEA + 12 && f.river < 0.28) {
      hasPole = true;
      if (f.h + 60 > poleHi) poleHi = f.h + 60;
    }
  }
  if (hasBridge) hi = Math.max(hi, SEA + 16);
  if (hasPole) hi = Math.max(hi, poleHi);

  // Smooth macro slope over +/-4 cells (minimum 8 voxels) prevents stair-step stippling on hillsides!
  const stepR = Math.max(1, Math.min(4, Math.round(6 / s)));
  for (let i = 0; i < sx; i++) for (let k = 0; k < sz; k++) {
    const il = Math.max(0, i - stepR), ir = Math.min(sx - 1, i + stepR);
    const kl = Math.max(0, k - stepR), kr = Math.min(sz - 1, k + stepR);
    const dxSpan = Math.max(1, (ir - il) * s);
    const dzSpan = Math.max(1, (kr - kl) * s);
    slopes[i + sx * k] = Math.hypot((hs[ir + sx * k] - hs[il + sx * k]) / dxSpan, (hs[i + sx * kr] - hs[i + sx * kl]) / dzSpan);
  }

  const x0 = tx * span, z0 = tz * span;
  const atRuin = x0 < RUIN.x1 + 28 && x0 + span > RUIN.x0 - 28 && z0 < RUIN.z1 + 28 && z0 + span > RUIN.z0 - 28;
  if (atRuin) hi = Math.max(hi, RUIN.base + 74);

  // Always check padded neighborhood for overhanging props (so crowns over water are never sliced!)
  const props = [];
  const pad = 34;
  const tx0 = x0 - s - pad, tx1 = x0 + span + s + pad;
  const tz0 = z0 - s - pad, tz1 = z0 + span + s + pad;
  let propHi = hi;

  if (s <= 4) {
    for (let cx = Math.floor(tx0 / TREE_CELL); cx <= Math.floor(tx1 / TREE_CELL); cx++) {
      for (let cz = Math.floor(tz0 / TREE_CELL); cz <= Math.floor(tz1 / TREE_CELL); cz++) {
        const p = world.makeTreeProp(cx, cz);
        if (!p) continue;
        // Skip thin stick-like snags & small stumps at coarse LODs to prevent floating horizon specks
        if (s >= 4 && (p.kind === 'snag' || p.kind === 'stump')) continue;
        if (p.ox + p.rad < x0 - s || p.ox - p.rad > x0 + span + s || p.oz + p.rad < z0 - s || p.oz - p.rad > z0 + span + s) continue;
        props.push(p);
        if (p.maxY > propHi) propHi = p.maxY;
      }
    }
  }
  if (s <= 2) {
    for (let cx = Math.floor(tx0 / BOULDER_CELL); cx <= Math.floor(tx1 / BOULDER_CELL); cx++) {
      for (let cz = Math.floor(tz0 / BOULDER_CELL); cz <= Math.floor(tz1 / BOULDER_CELL); cz++) {
        const p = world.makeGroundProp(cx, cz);
        if (!p) continue;
        if (p.ox + p.rad < x0 - s || p.ox - p.rad > x0 + span + s || p.oz + p.rad < z0 - s || p.oz - p.rad > z0 + span + s) continue;
        props.push(p);
        if (p.maxY > propHi) propHi = p.maxY;
      }
    }
  }
  if (s === 1) {
    for (let cx = Math.floor(tx0 / SHRUB_CELL); cx <= Math.floor(tx1 / SHRUB_CELL); cx++) {
      for (let cz = Math.floor(tz0 / SHRUB_CELL); cz <= Math.floor(tz1 / SHRUB_CELL); cz++) {
        const p = world.makeShrubProp(cx, cz);
        if (!p) continue;
        if (p.ox + p.rad < x0 - s || p.ox - p.rad > x0 + span + s || p.oz + p.rad < z0 - s || p.oz - p.rad > z0 + span + s) continue;
        props.push(p);
        if (p.maxY > propHi) propHi = p.maxY;
      }
    }
  }
  hi = Math.min(MAX_Y - 1, propHi);

  for (const [, m] of world.editsFor(L, tx, tz)) for (const [idx] of m) {
    const y = idx >> 10;
    if (y < lo) lo = y;
    if (y > hi) hi = y;
  }

  const y0 = Math.max(0, Math.floor(lo / s) - 6);
  const sy = Math.min(Math.ceil(MAX_Y / s), Math.ceil((hi + 1) / s) + 2) - y0;
  const data = new Uint8Array(sx * sz * sy);
  const probes = [0, half, s - 1];

  for (let k = 0; k < sz; k++) for (let i = 0; i < sx; i++) {
    const colIdx = i + sx * k;
    const f = fs[colIdx], h = hs[colIdx], slope = slopes[colIdx];
    const road = roadInfos[colIdx];
    const vx = tx * span + (i - 1) * s, vz = tz * span + (k - 1) * s;
    const x = vx + half, z = vz + half;
    const inRuinCol = atRuin && x >= RUIN.x0 - 28 && x < RUIN.x1 + 28 && z >= RUIN.z0 - 28 && z < RUIN.z1 + 28;

    let colProps = null, colPropMax = 0;
    if (props.length) {
      for (const p of props) {
        const dx = x - p.ox, dz = z - p.oz;
        if (dx * dx + dz * dz <= p.rad * p.rad) {
          (colProps ||= []).push(p);
          if (p.maxY > colPropMax) colPropMax = p.maxY;
        }
      }
    }

    for (let j = 0; j < sy; j++) {
      const y = (j + y0) * s + half;
      let v = world.edited(x, y, z);
      if (v === undefined) {
        v = inRuinCol ? world.ruin(x, y, z) : null;
        if (v === null) {
          if (y < h) {
            v = world.groundFrom(x, y, z, f, slope, road.dist, road.onSpur, road.arc);
          } else {
            v = (hasBridge || hasPole) ? world.bridgeAt(x, y, z, f, road) : 0;
            // Keep coarse LOD bridge decks dark tarmac without stippling into white concrete parapets!
            if (s >= 2 && v === MAT.concrete && !road.onSpur && road.dMain < 22.8 && y <= SEA + 10 && Math.abs(y - (SEA + 10)) <= s) {
              v = MAT.asphalt;
            }
            if (!v && colProps && y < colPropMax) {
              for (const p of colProps) {
                v = world.evalProp(p, x, y, z);
                if (v) break;
              }
            }
          }
        }
        if (!v && s > 1 && inRuinCol) {
          for (const a of probes) for (const b of probes) for (const c of probes)
            if (!v) v = world.ruin(vx + a, y - half + b, vz + c) || 0;
        }
      }
      data[i + sx * (k + sz * j)] = v;
    }
  }
  return { data, sx, sy, sz, y0 };
}
