import test from 'node:test';
import assert from 'node:assert/strict';
import { World, VOXEL, TILE, LEVELS, MAT, RUIN, fillTile } from '../src/world.js';
import { mesh } from '../src/mesher.js';
import { raycast, moveBody } from '../src/physics.js';
import { selectTiles, swappable, span } from '../src/lod.js';

const count = d => d.reduce((n, v) => n + (v ? 1 : 0), 0);

test('voxels are 10 cm', () => assert.equal(VOXEL, 0.1));

test('same seed gives same terrain, other seed differs', () => {
  const a = new World(7), b = new World(7), c = new World(8);
  const h = w => Array.from({ length: 40 }, (_, i) => w.height(i * 53, i * 31));
  assert.deepEqual(h(a), h(b));
  assert.notDeepEqual(h(a), h(c));
});

test('ground is solid below the surface and air above it', () => {
  const w = new World(1), h = w.height(100, 100);
  assert.ok(w.get(100, h - 1, 100) > 0);
  assert.equal(w.get(100, h, 100), 0);
});

test('a ruined building stands above ground at the ruin site', () => {
  const w = new World(1), r = RUIN;
  let n = 0;
  for (let x = r.x0; x < r.x1; x++) for (let z = r.z0; z < r.z1; z++)
    for (let y = r.base + 5; y < r.base + 25; y++) if (w.get(x, y, z) === MAT.brick) n++;
  assert.ok(n > 2000, `brick voxels ${n}`);
});

test('carving removes a sphere and reports the tiles to rebuild', () => {
  const w = new World(1), h = w.height(64, 64);
  const dirty = w.carve(64, h - 1, 64, 4);
  assert.equal(w.get(64, h - 1, 64), 0);
  assert.ok(w.get(64, h - 8, 64) > 0);
  for (const k of ['2,2', '1,2', '2,1']) assert.ok(dirty.includes(k), k);
});

test('tile data includes edits made to the world', () => {
  const w = new World(1), h = w.height(40, 40);
  const before = fillTile(w, 0, 1, 1);
  w.carve(48, h - 2, 48, 5);
  const after = fillTile(w, 0, 1, 1);
  const at = (t, x, y, z) => t.data[(x - TILE + 1) + t.sx * ((z - TILE + 1) + t.sz * (y - t.y0))];
  assert.ok(at(before, 48, h - 2, 48) > 0);
  assert.equal(at(after, 48, h - 2, 48), 0);
  // a deeper dig may extend the tile downward, so compare the same layers
  assert.ok(count(after.data.slice((before.y0 - after.y0) * after.sx * after.sz)) < count(before.data));
});

test('edits survive being sent to a worker', () => {
  const w = new World(3), h = w.height(10, 10);
  w.carve(10, h - 1, 10, 3);
  const w2 = new World(3);
  w2.loadEdits(w.editsFor(0, 0, 0));
  assert.equal(w2.get(10, h - 1, 10), 0);
});

test('mesher merges a flat slab into few quads', () => {
  const sx = 6, sy = 4, sz = 6, data = new Uint8Array(sx * sy * sz);
  for (let x = 1; x < 5; x++) for (let z = 1; z < 5; z++) data[x + sx * (z + sz * 1)] = 1;
  const m = mesh({ data, sx, sy, sz });
  assert.equal(m.indices.length / 6, 6);
});

test('mesher triangles face outward', () => {
  const data = new Uint8Array(27); data[13] = 1;
  const { positions: p, indices: ix, normals: n } = mesh({ data, sx: 3, sy: 3, sz: 3 });
  for (let i = 0; i < ix.length; i += 3) {
    const [a, b, c] = [ix[i], ix[i + 1], ix[i + 2]].map(k => [p[3*k], p[3*k+1], p[3*k+2]]);
    const u = b.map((v, j) => v - a[j]), v = c.map((q, j) => q - a[j]);
    const cr = [u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]];
    const k = ix[i];
    assert.ok(cr[0]*n[3*k] + cr[1]*n[3*k+1] + cr[2]*n[3*k+2] > 0);
  }
});

test('raycast hits the ground when looking down', () => {
  const w = new World(1), h = w.height(200, 200);
  const hit = raycast(w, [20.05, h * VOXEL + 1, 20.05], [0, -1, 0], 3);
  assert.deepEqual(hit.voxel, [200, h - 1, 200]);
});

const flat = { get: (x, y) => (y < 10 ? 1 : 0) };
test('body lands on the ground and does not sink', () => {
  const b = { pos: [5, 3, 5], vy: 0, grounded: false };
  for (let i = 0; i < 200; i++) moveBody(flat, b, 0, 0, 1 / 60);
  assert.ok(Math.abs(b.pos[1] - 1) < 0.02);
  assert.ok(b.grounded);
});
test('body steps up 30 cm but is stopped by a wall', () => {
  const step = h => ({ get: (x, y) => (y < 10 || (x >= 60 && y < 10 + h) ? 1 : 0) });
  for (const [h, passes] of [[3, true], [15, false]]) {
    const b = { pos: [5, 1, 5], vy: 0, grounded: true };
    for (let i = 0; i < 90; i++) moveBody(step(h), b, 2, 0, 1 / 60);
    assert.equal(b.pos[0] > 6.5, passes, `height ${h}`);
  }
});

test('the world has no edge: terrain and digging work far out and at negative positions', () => {
  const w = new World(5);
  for (const [x, z] of [[-90000, -12345], [400000, 7], [-1, -1]]) {
    const h = w.height(x, z);
    assert.ok(w.get(x, h - 1, z) > 0);
    assert.equal(w.get(x, h, z), 0);
    w.carve(x, h - 1, z, 3);
    assert.equal(w.get(x, h - 1, z), 0);
    assert.equal(w.get(x + 32, w.height(x + 32, z), z), 0);
  }
});

test('voxel size grows 10, 20, 40, 80 cm with distance', () => {
  assert.deepEqual(LEVELS.map(l => l.s), [1, 2, 4, 8]);
  const t = selectTiles(1.6, 1.6, 400);
  const at = (x, z) => t.filter(q => x >= q.tx * span(q.L) * VOXEL && x < (q.tx + 1) * span(q.L) * VOXEL && z >= q.tz * span(q.L) * VOXEL && z < (q.tz + 1) * span(q.L) * VOXEL);
  for (const [d, L] of [[0, 0], [19, 0], [45, 1], [110, 2], [300, 3]]) {
    for (const [x, z] of [[1.6 + d, 1.6], [1.6 - d, 1.6], [1.6, 1.6 - d]]) {
      assert.equal(at(x, z).length, 1, `one tile at ${x},${z}`);
      assert.equal(at(x, z)[0].L, L, `level at ${d} m`);
    }
  }
  assert.ok(t.length < 700, `tiles ${t.length}`);
});

const tile = (L, tx, tz) => ({ key: `${L}:${tx},${tz}`, L, tx, tz });
const quad = [0, 1, 2, 3].flatMap(x => [0, 1, 2, 3].map(z => tile(0, x, z)));
test('old tiles are swapped only when every replacement is loaded', () => {
  const old = tile(1, 0, 0);
  assert.equal(swappable([old], quad, new Set(['0:0,0'])).size, 0);
  assert.ok(swappable([old], quad, new Set(quad.map(q => q.key))).has(old.key));
});
test('tiles replaced by one big tile swap together', () => {
  const big = tile(1, 0, 0);
  assert.equal(swappable(quad, [big], new Set()).size, 0);
  assert.equal(swappable(quad, [big], new Set([big.key])).size, 16);
});

test('a coarse tile holds the terrain at its own voxel size', () => {
  const w = new World(1), t = fillTile(w, 2, -1, 3);
  assert.equal(t.sx, LEVELS[2].cells + 2);
  assert.ok(count(t.data) > 0);
});
