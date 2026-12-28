import { VOXEL } from './world.js';
import { isSolid, MAT } from './materials.js';
export const RADIUS = 0.3, HEIGHT = 1.7;
const E = 1e-6, cell = v => Math.floor(v / VOXEL);

export function collides(world, x, y, z) {
  for (let i = cell(x - RADIUS + E); i <= cell(x + RADIUS - E); i++)
    for (let k = cell(z - RADIUS + E); k <= cell(z + RADIUS - E); k++)
      for (let j = cell(y + E); j <= cell(y + HEIGHT - E); j++) if (isSolid(world.get(i, j, k))) return true;
  return false;
}

// the view lags a little behind steps, so climbing feels like a slope
export const smoothLift = (lift, step, dt) => Math.max(-0.5, Math.min(0.5, lift - step)) * Math.exp(-10 * dt);

export function moveBody(world, b, vx, vz, dt) {
  const p = b.pos, startY = p[1], walking = b.grounded && b.vy <= 0;
  for (const [axis, v] of [[0, vx], [2, vz]]) {
    if (!v) continue;
    const q = [...p]; q[axis] += v * dt;
    if (!collides(world, ...q)) { p[axis] = q[axis]; continue; }
    if (!b.grounded) continue;
    for (let s = 1; s <= 4; s++) {
      const y = (cell(p[1] + E) + s) * VOXEL;
      if (!collides(world, q[0], y, q[2]) && !collides(world, p[0], y, p[2])) { p[axis] = q[axis]; p[1] = y; break; }
    }
  }
  b.vy -= 14 * dt;
  const y = p[1] + b.vy * dt;
  b.grounded = false;
  if (!collides(world, p[0], y, p[2])) p[1] = y;
  else {
    if (b.vy < 0) { b.grounded = true; const snap = (cell(y) + 1) * VOXEL; if (snap <= p[1] + E) p[1] = snap; }
    b.vy = 0;
  }
  // walking off a small ledge puts the feet straight on the next step instead of falling to it
  if (walking && !b.grounded) {
    for (let j = cell(p[1] + E); j >= cell(startY + E) - 4; j--) {
      if (collides(world, p[0], j * VOXEL, p[2]) || !collides(world, p[0], (j - 1) * VOXEL, p[2])) continue;
      p[1] = j * VOXEL; b.vy = 0; b.grounded = true;
      break;
    }
  }
  b.step = walking && b.grounded ? p[1] - startY : 0;
}

export function raycast(world, origin, dir, max) {
  const p = origin.map(cell), step = dir.map(Math.sign);
  const delta = dir.map(d => (d ? Math.abs(VOXEL / d) : Infinity));
  const next = dir.map((d, i) => (d ? ((p[i] + (d > 0 ? 1 : 0)) * VOXEL - origin[i]) / d : Infinity));
  let t = 0;
  while (t <= max) {
    const m = world.get(...p);
    if (m && m !== MAT.water) return { voxel: [...p], dist: t };
    const a = next[0] < next[1] ? (next[0] < next[2] ? 0 : 2) : (next[1] < next[2] ? 1 : 2);
    t = next[a]; next[a] += delta[a]; p[a] += step[a];
  }
  return null;
}
