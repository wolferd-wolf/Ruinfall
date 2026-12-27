import { VOXEL } from './world.js';
export const RADIUS = 0.3, HEIGHT = 1.7;
const E = 1e-6, cell = v => Math.floor(v / VOXEL);

function collides(world, x, y, z) {
  for (let i = cell(x - RADIUS + E); i <= cell(x + RADIUS - E); i++)
    for (let k = cell(z - RADIUS + E); k <= cell(z + RADIUS - E); k++)
      for (let j = cell(y + E); j <= cell(y + HEIGHT - E); j++) if (world.get(i, j, k)) return true;
  return false;
}

export function moveBody(world, b, vx, vz, dt) {
  const p = b.pos;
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
}

export function raycast(world, origin, dir, max) {
  const p = origin.map(cell), step = dir.map(Math.sign);
  const delta = dir.map(d => (d ? Math.abs(VOXEL / d) : Infinity));
  const next = dir.map((d, i) => (d ? ((p[i] + (d > 0 ? 1 : 0)) * VOXEL - origin[i]) / d : Infinity));
  let t = 0;
  while (t <= max) {
    if (world.get(...p)) return { voxel: [...p], dist: t };
    const a = next[0] < next[1] ? (next[0] < next[2] ? 0 : 2) : (next[1] < next[2] ? 1 : 2);
    t = next[a]; next[a] += delta[a]; p[a] += step[a];
  }
  return null;
}
