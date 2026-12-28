import { writeFileSync, mkdirSync } from 'node:fs';
import {
  World, VOXEL, SEA, RUIN, MAT, PALETTE, MAT_NAMES, BIOME_DEFS, BIOME_BY_ID, CLIMATE_RULES, classifyBiome,
} from '../src/world.js';

const SEED = Number(process.argv[2]) || 42;
const OUT = 'atlas';
mkdirSync(OUT, { recursive: true });

const world = new World(SEED);

// Macro atlas covers ~2.0 km x 2.0 km centered near the ruin (shows sweeping continents, rivers & mountain ranges)
const MAP_N = 320;
const STEP = 62; // 6.2 m per pixel -> ~1984 m x 1984 m
const cx = RUIN.x0 + 60;
const cz = RUIN.z0 + 45;
const xStart = cx - (MAP_N / 2) * STEP;
const zStart = cz - (MAP_N / 2) * STEP;

const heights = new Int16Array(MAP_N * MAP_N);
const biomes = new Uint8Array(MAP_N * MAP_N);
const conts = new Float32Array(MAP_N * MAP_N);
const moists = new Float32Array(MAP_N * MAP_N);
const temps = new Float32Array(MAP_N * MAP_N);
const effTemps = new Float32Array(MAP_N * MAP_N);
const erosions = new Float32Array(MAP_N * MAP_N);
const ridges = new Float32Array(MAP_N * MAP_N);
const rivers = new Float32Array(MAP_N * MAP_N);
const roadMask = new Uint8Array(MAP_N * MAP_N);

const biomeCounts = new Int32Array(BIOME_DEFS.length);
const biomeAnchors = {};
const biomeAnchorScores = {};
let hMin = 9999, hMax = -9999, hSum = 0, waterCount = 0, riverCount = 0, roadCount = 0;

const t0 = performance.now();
for (let j = 0; j < MAP_N; j++) {
  const z = Math.round(zStart + j * STEP);
  for (let i = 0; i < MAP_N; i++) {
    const x = Math.round(xStart + i * STEP);
    const idx = j * MAP_N + i;
    const f = world.fields(x, z);
    const r = world.roadInfo(x, z);
    heights[idx] = f.h;
    biomes[idx] = f.biome;
    conts[idx] = f.cont;
    moists[idx] = f.moist;
    temps[idx] = f.temp;
    effTemps[idx] = f.effTemp;
    erosions[idx] = f.erosion;
    ridges[idx] = f.ridges;
    rivers[idx] = f.river;
    if (r.dist < 36) { roadMask[idx] = 1; roadCount++; }
    biomeCounts[f.biome]++;
    if (f.h < hMin) hMin = f.h;
    if (f.h > hMax) hMax = f.h;
    hSum += f.h;
    if (f.h < SEA) waterCount++;
    if (f.river > CLIMATE_RULES.riverMin) riverCount++;
  }
}

const slopes = new Float32Array(MAP_N * MAP_N);
const slopeList = [];
for (let j = 1; j < MAP_N - 1; j++) {
  const z = Math.round(zStart + j * STEP);
  for (let i = 1; i < MAP_N - 1; i++) {
    const x = Math.round(xStart + i * STEP);
    const idx = j * MAP_N + i;
    const dhx = (heights[idx + 1] - heights[idx - 1]) / (2 * STEP);
    const dhz = (heights[idx + MAP_N] - heights[idx - MAP_N]) / (2 * STEP);
    const sl = Math.hypot(dhx, dhz);
    slopes[idx] = sl;
    if ((i + j) % 2 === 0) slopeList.push(sl);

    if (i < 16 || j < 16 || i > MAP_N - 17 || j > MAP_N - 17) continue;
    const b = biomes[idx];
    let same = 0;
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      if (biomes[(j + dy) * MAP_N + (i + dx)] === b) same++;
    }
    const reliefBonus = Math.min(1, sl * 2.8) * 6;
    const distFromCenter = Math.hypot(i - MAP_N / 2, j - MAP_N / 2);
    let score = same + reliefBonus - distFromCenter * 0.01;
    // Hard-enforce road-free 48 m x 48 m sample patches for all non-meadow natural biomes
    const roadDistHere = world.roadInfo(x, z).dist;
    if (roadDistHere < 520 && b !== 4) continue;
    if (b === 11) score += (heights[idx] - SEA) * 0.08; // prefer true high alpine peaks
    if (b === 7) score += Math.min(18, Math.max(0, heights[idx] - SEA) * 0.16) + sl * 14; // prefer terraced canyon vistas
    if (b === 10) score += sl * 18; // prefer jagged dramatic scree ridges over flat hills
    if (b === 0) {
      // Prefer scenic deep water within sight of coastline/headlands instead of empty middle-of-nowhere sea
      const depthBonus = Math.min(4, (SEA - heights[idx]) * 0.14);
      const nearCoast = conts[idx] > -0.45 ? 10 : -8;
      score += depthBonus + nearCoast;
    }
    if (b === 3) {
      const nearLand = heights[idx] >= SEA - 4 && heights[idx] <= SEA + 4;
      if (nearLand) score += 12;
      else score -= 10;
    }
    if (!biomeAnchorScores[b] || score > biomeAnchorScores[b]) {
      biomeAnchorScores[b] = score;
      let lookYaw = null;
      if (b === 0) {
        // Point camera from deep water toward nearest coastal land/headland!
        let bestD = 1e9;
        for (let ty = Math.max(0, j - 36); ty < Math.min(MAP_N, j + 37); ty += 2) {
          for (let tx = Math.max(0, i - 36); tx < Math.min(MAP_N, i + 37); tx += 2) {
            if (heights[ty * MAP_N + tx] > SEA + 6) {
              const d = Math.hypot(tx - i, ty - j);
              if (d < bestD && d > 2) { bestD = d; lookYaw = Math.atan2(-(tx - i), -(ty - j)); }
            }
          }
        }
      } else if (b === 3) {
        // Point camera straight along the river channel tangent (never staring into a perpendicular bank!)
        let bestScore = -1e9;
        for (let a = 0; a < 16; a++) {
          const ang = (a / 16) * Math.PI * 2;
          const dx = -Math.sin(ang), dz = -Math.cos(ang);
          const s1 = rivers[Math.max(0, Math.min(MAP_N - 1, Math.round(j + dz * 4))) * MAP_N + Math.max(0, Math.min(MAP_N - 1, Math.round(i + dx * 4)))];
          const s2 = rivers[Math.max(0, Math.min(MAP_N - 1, Math.round(j + dz * 9))) * MAP_N + Math.max(0, Math.min(MAP_N - 1, Math.round(i + dx * 9)))];
          const sc = s1 + s2;
          if (sc > bestScore) { bestScore = sc; lookYaw = ang; }
        }
      }
      biomeAnchors[BIOME_BY_ID[b].key] = {
        biomeId: b,
        name: BIOME_BY_ID[b].name,
        vx: x,
        vz: z,
        xM: +(x * VOXEL).toFixed(1),
        zM: +(z * VOXEL).toFixed(1),
        h: heights[idx],
        elevM: +((heights[idx] - SEA) * VOXEL).toFixed(1),
        effTemp: +effTemps[idx].toFixed(2),
        moist: +moists[idx].toFixed(2),
        erosion: +erosions[idx].toFixed(2),
        ...(lookYaw !== null ? { lookYaw: +lookYaw.toFixed(3) } : {}),
      };
    }
  }
}

// Auto-locate the best submerged concrete highway river bridge crossing along the main road
let bridgeAnchor = null, bestBridgeScore = -1e9;
for (let x = Math.round(xStart + 300); x < Math.round(xStart + MAP_N * STEP - 300); x += 30) {
  const z = Math.round(world.roadCenterZ(x));
  const f = world.fields(x, z);
  if (f.h < SEA + 2 && f.river > 0.30) {
    const d = Math.abs(x - (RUIN.x0 + 60));
    const subBonus = f.h < SEA - 2 ? 2500 : (f.h < SEA ? 1200 : 0);
    const sc = subBonus + f.river * 800 - d * 0.25;
    if (sc > bestBridgeScore) {
      bestBridgeScore = sc;
      bridgeAnchor = { vx: x, vz: z, xM: +(x * VOXEL).toFixed(1), zM: +(z * VOXEL).toFixed(1), pxX: Math.round((x - xStart) / STEP), pxZ: Math.round((z - zStart) / STEP), h: f.h, elevM: +((f.h - SEA) * VOXEL).toFixed(1) };
    }
  }
}
const sampleMs = performance.now() - t0;

// Cross-section vertical strata slice along the row with highest elevation range
let bestRow = Math.floor(MAP_N / 2), bestRange = -1;
for (let j = 20; j < MAP_N - 20; j += 4) {
  let lo = 999, hi = -1;
  for (let i = 0; i < MAP_N; i++) {
    const h = heights[j * MAP_N + i];
    if (h < lo) lo = h;
    if (h > hi) hi = h;
  }
  if (hi - lo > bestRange) { bestRange = hi - lo; bestRow = j; }
}
const sliceZ = Math.round(zStart + bestRow * STEP);
const SLICE_W = 320, SLICE_H = 140;
const sliceMat = new Uint8Array(SLICE_W * SLICE_H);
const sliceBiome = new Uint8Array(SLICE_W);
for (let i = 0; i < SLICE_W; i++) {
  const x = Math.round(xStart + (i / SLICE_W) * MAP_N * STEP);
  const f = world.fields(x, sliceZ);
  const sl = world.fastSlope(x, sliceZ);
  const r = world.roadInfo(x, sliceZ);
  sliceBiome[i] = f.biome;
  for (let py = 0; py < SLICE_H; py++) {
    const vy = Math.round((SLICE_H - 1 - py) * (500 / SLICE_H));
    if (vy < f.h) {
      sliceMat[py * SLICE_W + i] = world.groundFrom(x, vy, sliceZ, f, sl, r.dist, r.onSpur);
    } else if (vy < SEA) {
      sliceMat[py * SLICE_W + i] = 255;
    }
  }
}

// Multi-seed diversity previews (4 seeds, crisp 144x144!)
const seeds = [1, 42, 1337, 9001];
const SEED_N = 144, SEED_STEP = 120;
const multiBiomes = [];
const multiStats = {};
for (const sd of seeds) {
  const w = new World(sd);
  const arr = new Uint8Array(SEED_N * SEED_N);
  const counts = new Set();
  for (let j = 0; j < SEED_N; j++) {
    const z = Math.round((j - SEED_N / 2) * SEED_STEP);
    for (let i = 0; i < SEED_N; i++) {
      const x = Math.round((i - SEED_N / 2) * SEED_STEP);
      const b = w.fields(x, z).biome;
      arr[j * SEED_N + i] = b;
      counts.add(b);
    }
  }
  multiBiomes.push(arr);
  multiStats[sd] = { biomesPresent: counts.size, totalBiomes: BIOME_DEFS.length };
}

// Whittaker climate diagrams (Lowland & Rugged Upland)
const W_N = 128;
const whittaker = new Uint8Array(W_N * W_N);
const whittakerRugged = new Uint8Array(W_N * W_N);
for (let j = 0; j < W_N; j++) {
  const moist = 1 - j / (W_N - 1);
  for (let i = 0; i < W_N; i++) {
    const temp = i / (W_N - 1);
    whittaker[j * W_N + i] = classifyBiome({ h: 120, effTemp: temp, moist, erosion: 0.34, river: 0, cont: 0.35 });
    whittakerRugged[j * W_N + i] = classifyBiome({ h: 195, effTemp: temp, moist, erosion: 0.68, river: 0, cont: 0.55 });
  }
}

// Ruin brick count & biome transition metrics
let brickCount = 0;
for (let x = RUIN.x0; x < RUIN.x1; x += 2)
  for (let z = RUIN.z0; z < RUIN.z1; z += 2)
    for (let y = RUIN.base + 5; y < RUIN.base + 25; y += 2)
      if (world.get(x, y, z) === MAT.brick) brickCount++;

let transitions = 0;
const pairs = new Set();
for (let j = 0; j < MAP_N; j++) for (let i = 0; i < MAP_N - 1; i++) {
  const a = biomes[j * MAP_N + i], b = biomes[j * MAP_N + i + 1];
  if (a !== b) { transitions++; pairs.add(a < b ? `${a}-${b}` : `${b}-${a}`); }
}

slopeList.sort((a, b) => a - b);
const total = MAP_N * MAP_N;
const coverage = BIOME_DEFS.map(d => ({
  id: d.id,
  key: d.key,
  name: d.name,
  mapColor: d.mapColor,
  pct: +((biomeCounts[d.id] / total) * 100).toFixed(2),
  count: biomeCounts[d.id],
  rule: d.rule,
  surface: d.surface,
}));

// Sample close-up 80x80 surface patches for ALL 12 biomes!
const patches = [];
const P_N = 80, P_STEP = 6; // 48 m x 48 m close-ups
for (const d of BIOME_DEFS) {
  const a = biomeAnchors[d.key];
  if (!a) continue;
  const pH = new Int16Array(P_N * P_N);
  const pM = new Uint8Array(P_N * P_N);
  const pB = new Uint8Array(P_N * P_N);
  for (let j = 0; j < P_N; j++) {
    const z = Math.round(a.vz + (j - P_N / 2) * P_STEP);
    for (let i = 0; i < P_N; i++) {
      const x = Math.round(a.vx + (i - P_N / 2) * P_STEP);
      const f = world.fields(x, z);
      const sl = world.fastSlope(x, z);
      const r = world.roadInfo(x, z);
      const idx = j * P_N + i;
      pH[idx] = f.h;
      pB[idx] = f.biome;
      pM[idx] = f.h < SEA ? 255 : world.groundFrom(x, f.h - 1, z, f, sl, r.dist, r.onSpur);
    }
  }
  patches.push({ key: d.key, name: d.name, anchor: a, h: Array.from(pH), m: Array.from(pM), b: Array.from(pB) });
}

const spawnFields = world.fields(RUIN.x0 + 60, RUIN.z1 + 80);
const stats = {
  seed: SEED,
  mapSizeM: Math.round(MAP_N * STEP * VOXEL),
  stepM: +(STEP * VOXEL).toFixed(2),
  sampleMs: +sampleMs.toFixed(1),
  ruinPos: {
    x: RUIN.x0 + 60,
    z: RUIN.z0 + 45,
    pxX: Math.round(((RUIN.x0 + 60) - xStart) / STEP),
    pxZ: Math.round(((RUIN.z0 + 45) - zStart) / STEP),
    spawnBiome: BIOME_BY_ID[spawnFields.biome].name,
  },
  seaLevelVox: SEA,
  elevation: {
    minVox: hMin,
    maxVox: hMax,
    meanVox: +(hSum / total).toFixed(1),
    minM: +((hMin - SEA) * VOXEL).toFixed(1),
    maxM: +((hMax - SEA) * VOXEL).toFixed(1),
  },
  slope: {
    p50: +slopeList[Math.floor(slopeList.length * 0.5)].toFixed(3),
    p90: +slopeList[Math.floor(slopeList.length * 0.9)].toFixed(3),
    p99: +slopeList[Math.floor(slopeList.length * 0.99)].toFixed(3),
  },
  waterPct: +((waterCount / total) * 100).toFixed(2),
  riverPct: +((riverCount / total) * 100).toFixed(2),
  roadPct: +((roadCount / total) * 100).toFixed(2),
  biomesPresent: coverage.filter(c => c.count > 0).length,
  totalBiomes: BIOME_DEFS.length,
  uniqueTransitions: pairs.size,
  transitionDensity: +((transitions / total) * 100).toFixed(2),
  ruinBrickEstimate8x: brickCount * 8,
  sliceZ,
  sliceRow: bestRow,
  rules: CLIMATE_RULES,
  coverage,
  biomeAnchors,
  bridgeAnchor,
  multiStats,
  palette: PALETTE.map((rgb, id) => ({ id, name: id === 0 ? 'air' : (MAT_NAMES[id] || `mat_${id}`), rgb })),
};

writeFileSync(`${OUT}/atlas_stats.json`, JSON.stringify(stats, null, 2));
writeFileSync(`${OUT}/heights.bin`, Buffer.from(heights.buffer));
writeFileSync(`${OUT}/biomes.bin`, Buffer.from(biomes.buffer));
writeFileSync(`${OUT}/conts.bin`, Buffer.from(conts.buffer));
writeFileSync(`${OUT}/moists.bin`, Buffer.from(moists.buffer));
writeFileSync(`${OUT}/temps.bin`, Buffer.from(effTemps.buffer));
writeFileSync(`${OUT}/erosions.bin`, Buffer.from(erosions.buffer));
writeFileSync(`${OUT}/ridges.bin`, Buffer.from(ridges.buffer));
writeFileSync(`${OUT}/rivers.bin`, Buffer.from(rivers.buffer));
writeFileSync(`${OUT}/slopes.bin`, Buffer.from(slopes.buffer));
writeFileSync(`${OUT}/road.bin`, Buffer.from(roadMask.buffer));
writeFileSync(`${OUT}/slice_mat.bin`, Buffer.from(sliceMat.buffer));
writeFileSync(`${OUT}/slice_biome.bin`, Buffer.from(sliceBiome.buffer));
writeFileSync(`${OUT}/whittaker.bin`, Buffer.from(whittaker.buffer));
writeFileSync(`${OUT}/whittaker_rugged.bin`, Buffer.from(whittakerRugged.buffer));
writeFileSync(`${OUT}/multi_biomes.bin`, Buffer.concat(multiBiomes.map(a => Buffer.from(a.buffer))));
writeFileSync(`${OUT}/patches.json`, JSON.stringify({ n: P_N, stepM: +(P_STEP * VOXEL).toFixed(2), patches }));

console.log(`Atlas data generated in ${sampleMs.toFixed(0)} ms for seed ${SEED}:`);
console.log(`  Spawn biome: ${stats.ruinPos.spawnBiome}`);
console.log(`  Biomes present: ${stats.biomesPresent}/${stats.totalBiomes}, transitions: ${stats.uniqueTransitions} unique pairs`);
console.log(`  Elevation: ${stats.elevation.minM} m to +${stats.elevation.maxM} m ASL (mean ${((stats.elevation.meanVox - SEA) * VOXEL).toFixed(1)} m)`);
console.log(`  Water: ${stats.waterPct}%, River: ${stats.riverPct}%, Road: ${stats.roadPct}%`);
for (const c of coverage) console.log(`    ${c.name.padEnd(24)} ${String(c.pct.toFixed(2)).padStart(6)}%`);
