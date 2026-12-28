export function hash(x, z, s) {
  let h = Math.imul(x, 374761393) ^ Math.imul(z, 668265263) ^ Math.imul(s, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export function noise(x, z, s) {
  const xi = Math.floor(x), zi = Math.floor(z), fx = x - xi, fz = z - zi;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash(xi, zi, s), b = hash(xi + 1, zi, s), c = hash(xi, zi + 1, s), d = hash(xi + 1, zi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Layered noise that damps detail on slopes already steep, which reads like erosion. Returns about 0..1. */
export function eroded(x, z, s, octaves) {
  let sum = 0, amp = 0.55, dx = 0, dz = 0;
  for (let o = 0; o < octaves; o++) {
    const xi = Math.floor(x), zi = Math.floor(z), fx = x - xi, fz = z - zi;
    const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz), du = 6 * fx * (1 - fx), dv = 6 * fz * (1 - fz);
    const a = hash(xi, zi, s + o), b = hash(xi + 1, zi, s + o), c = hash(xi, zi + 1, s + o), d = hash(xi + 1, zi + 1, s + o);
    const k = a - b - c + d;
    dx += du * (b - a + k * v); dz += dv * (c - a + k * u);
    sum += amp * (a + (b - a) * u + (c - a) * v + k * u * v) / (1 + 0.35 * (dx * dx + dz * dz));
    amp *= 0.5;
    const nx = 1.6 * x - 1.2 * z; z = 1.2 * x + 1.6 * z; x = nx; // rotate to hide the grid
  }
  return sum;
}
