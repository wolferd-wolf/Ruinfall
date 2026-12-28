// Shape and climate of the land. Units are 10 cm voxels.
import { noise, eroded, smooth } from './noise.js';

export const WATER = 70, MAX_Y = 1024, SNOW = 520;
export const RUIN = { x0: 1220, x1: 1340, z0: 1190, z1: 1280, base: 90 };

export function terrainHeight(x, z, s) {
  const continent = noise(x / 6000, z / 6000, s + 1);
  let h = 66 + continent * 70 + (noise(x / 900, z / 900, s + 2) - 0.5) * 44
    + (noise(x / 260, z / 260, s + 3) - 0.5) * 12 + (noise(x / 70, z / 70, s + 4) - 0.5) * 2.5;
  // mountain country: whole ranges hundreds of metres wide, not single cones
  const range = smooth(0.46, 0.76, noise(x / 5200, z / 5200, s + 5));
  if (range > 0) {
    const e = eroded(x / 3000, z / 3000, s + 20, 5);
    h += range * (60 + Math.pow(e, 1.5) * 1050);
  }
  // rivers wander through the lowlands and fade out in the mountains
  const bend = (noise(x / 500, z / 500, s + 6) - 0.5) * 260;
  const river = Math.abs(noise((x + bend) / 2600, (z - bend) / 2600, s + 7) - 0.5);
  const valley = (1 - smooth(0.006, 0.075, river)) * (1 - smooth(0, 0.35, range));
  h += (WATER - 9 - h) * valley;
  // blend into a flat plot around the starting ruin
  const d = Math.hypot(Math.max(RUIN.x0 - x, 0, x - RUIN.x1), Math.max(RUIN.z0 - z, 0, z - RUIN.z1));
  h = RUIN.base + (h - RUIN.base) * smooth(30, 700, d);
  return Math.max(4, Math.min(MAX_Y - 128, Math.round(h)));
}

export const temperature = (x, z, h, s) => noise(x / 7000, z / 7000, s + 8) - Math.max(0, h - 150) / 900;
export const moisture = (x, z, h, s) => noise(x / 3400, z / 3400, s + 9) * 0.8 + noise(x / 800, z / 800, s + 10) * 0.2 + (h < WATER + 14 ? 0.15 : 0);
