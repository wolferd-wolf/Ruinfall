import test from 'node:test';
import assert from 'node:assert/strict';
import { World, fillTile, MAT, WATER, RUIN, isSolid } from '../src/world.js';
import { moveBody } from '../src/physics.js';

const w = new World(11);
const samples = [];
for (let x = -20000; x < 20000; x += 173) for (let z = -20000; z < 20000; z += 211) samples.push([x, z, w.noiseHeight(x, z)]);

test('there are big mountains, over 50 m tall', () => assert.ok(samples.some(s => s[2] > WATER + 500)));

test('mountains are broad, not spiky', () => {
  let steep = 0;
  for (const [x, z, h] of samples) {
    const d = Math.abs(w.noiseHeight(x + 20, z) - h);
    assert.ok(d <= 36, `cliff of ${d} voxels in 2 m at ${x},${z}`);
    if (d > 20) steep++;
  }
  assert.ok(steep / samples.length < 0.02, `steep share ${steep / samples.length}`);
});

test('low ground holds water up to one level', () => {
  const [x, z] = samples.find(s => s[2] < WATER - 3);
  assert.equal(w.get(x, WATER - 1, z), MAT.water);
  assert.notEqual(w.get(x, WATER, z), MAT.water);
});

test('water and leaves do not block the player', () => {
  assert.equal(isSolid(MAT.water), false);
  assert.equal(isSolid(MAT.leaf), false);
  assert.equal(isSolid(MAT.pine), false);
  assert.equal(isSolid(MAT.trunk), true);
  const pool = { get: (x, y) => (y < 10 ? MAT.stone : y < 14 ? MAT.water : 0) };
  const b = { pos: [5, 2, 5], vy: 0, grounded: false };
  for (let i = 0; i < 200; i++) moveBody(pool, b, 0, 0, 1 / 60);
  assert.ok(Math.abs(b.pos[1] - 1) < 0.02);
});

test('trees cluster into forests, with open land between', () => {
  const per = [];
  for (let gx = -12; gx < 12; gx++) for (let gz = -12; gz < 12; gz++)
    per.push(w.plantsIn(gx * 640, gz * 640, 640).filter(p => p.tree).length);
  assert.ok(per.filter(n => n <= 2).length > per.length * 0.15, 'open land');
  assert.ok(per.some(n => n > 60), `densest ${Math.max(...per)}`);
});

test('no plant grows in water or inside the ruin', () => {
  for (let gx = -8; gx < 8; gx++) for (let gz = -8; gz < 8; gz++)
    for (const p of w.plantsIn(gx * 900, gz * 900, 300)) assert.ok(p.base > WATER, 'under water');
  assert.equal(w.plantsIn(RUIN.x0, RUIN.z0, RUIN.z1 - RUIN.z0).length, 0);
});

test('a tree is the same for physics and for drawing', () => {
  let tree;
  for (let g = 0; !tree; g++) tree = w.plantsIn(g * 640, 0, 640).find(p => p.tree);
  assert.equal(w.get(tree.x, tree.base + 4, tree.z), MAT.trunk);
  const tx = Math.floor(tree.x / 32), tz = Math.floor(tree.z / 32), t = fillTile(w, 0, tx, tz);
  assert.equal(t.data[(tree.x - tx * 32 + 1) + t.sx * ((tree.z - tz * 32 + 1) + t.sz * (tree.base + 4 - t.y0))], MAT.trunk);
});
