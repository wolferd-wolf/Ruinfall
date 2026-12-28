import test from 'node:test';
import assert from 'node:assert/strict';
import { findUnsupported, fallDistance } from '../src/collapse.js';

// ground below y=10, a post from y=10 to 19 with a beam on top
function scene() {
  const set = new Set();
  for (let y = 10; y < 20; y++) set.add(`0,${y},0`);
  for (let x = 0; x < 5; x++) set.add(`${x},20,0`);
  return { set, get: (x, y, z) => (y < 10 || set.has(`${x},${y},${z}`) ? 1 : 0), anchored: (x, y) => y < 10 };
}

test('nothing falls while it still stands on the ground', () => {
  assert.equal(findUnsupported(scene(), [[1, 20, 0]]).length, 0);
});

test('cutting the post drops everything above the cut', () => {
  const s = scene();
  s.set.delete('0,14,0');
  const [piece] = findUnsupported(s, [[0, 15, 0], [0, 13, 0]]);
  assert.equal(piece.length, 10);
  assert.equal(fallDistance(s, piece), 1);
});

test('very large pieces are treated as held up', () => {
  const s = scene();
  s.set.delete('0,14,0');
  assert.equal(findUnsupported(s, [[0, 15, 0]], 5).length, 0);
});

test('leaves touching a neighbour do not hold up a cut tree', () => {
  const s = scene();
  // a second post far along the beam, joined to it only by leaves (material 2)
  const set = new Set(['0,11,0', '0,12,0', '1,12,0', '2,12,0', '3,12,0', '3,11,0', '3,10,0']);
  const leafy = { anchored: s.anchored, soft: m => m === 2, get: (x, y, z) => (y < 10 ? 1 : set.has(`${x},${y},${z}`) ? (x === 1 || x === 2 ? 2 : 1) : 0) };
  const [piece] = findUnsupported(leafy, [[0, 11, 0]]);
  assert.ok(piece, 'the cut post falls');
  assert.ok(piece.every(([x]) => x < 3), 'the other post stays');
});
