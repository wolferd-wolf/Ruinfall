import { VOXEL, LEVELS } from './world.js';
// full detail to 20 m, then 20 cm to 60 m, 40 cm to 140 m, 80 cm beyond
export const BANDS = [20, 60, 140];
export const span = L => LEVELS[L].cells * LEVELS[L].s; // tile width in voxels
const TOP = LEVELS.length - 1;

/** Column tiles around (x, z) in metres, out to `view` metres. */
export function selectTiles(x, z, view) {
  const out = [];
  const distance = (L, tx, tz) => {
    const s = span(L) * VOXEL;
    return Math.hypot(Math.max(tx * s - x, 0, x - (tx + 1) * s), Math.max(tz * s - z, 0, z - (tz + 1) * s));
  };
  const visit = (L, tx, tz) => {
    const dist = distance(L, tx, tz);
    if (L > 0 && dist < BANDS[L - 1]) {
      const n = span(L) / span(L - 1);
      for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) visit(L - 1, tx * n + a, tz * n + b);
    } else out.push({ key: `${L}:${tx},${tz}`, L, tx, tz, dist });
  };
  const s = span(TOP) * VOXEL;
  for (let tx = Math.floor((x - view) / s); tx <= Math.floor((x + view) / s); tx++)
    for (let tz = Math.floor((z - view) / s); tz <= Math.floor((z + view) / s); tz++)
      if (distance(TOP, tx, tz) <= view) visit(TOP, tx, tz);
  return out;
}

export const overlaps = (a, b) => {
  const s = span(a.L), t = span(b.L);
  return a.tx * s < (b.tx + 1) * t && b.tx * t < (a.tx + 1) * s && a.tz * s < (b.tz + 1) * t && b.tz * t < (a.tz + 1) * s;
};

/** Keys of the old tiles that can be exchanged for new ones now, without leaving a hole or an overlap. */
export function swappable(old, want, loaded) {
  const links = old.map(o => want.filter(w => overlaps(o, w)));
  const ok = new Set(old.filter((o, i) => links[i].every(w => loaded.has(w.key))).map(o => o.key));
  // a new tile can only appear if every old tile under it leaves at the same moment
  for (let changed = true; changed;) {
    changed = false;
    const blocked = new Set();
    old.forEach((o, i) => { if (!ok.has(o.key)) for (const w of links[i]) blocked.add(w.key); });
    old.forEach((o, i) => { if (ok.has(o.key) && links[i].some(w => blocked.has(w.key))) { ok.delete(o.key); changed = true; } });
  }
  return ok;
}
