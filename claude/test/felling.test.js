import test from 'node:test';
import assert from 'node:assert/strict';
import { World, MAT } from '../src/world.js';
import { findUnsupported, scenery } from '../src/collapse.js';

test('a tree in the thickest forest falls when its trunk is cut through', () => {
  const w = new World(11);
  let best = [];
  for (let a = -6; a < 6; a++) for (let b = -6; b < 6; b++) {
    const t = w.plantsIn(a * 640, b * 640, 640).filter(p => p.tree && p.kind !== 'dead');
    if (t.length > best.length) best = t;
  }
  for (const tree of best.slice(0, 8)) {
    const y = tree.base + 8, seeds = [];
    for (let x = tree.x - 5; x <= tree.x + 5; x++) for (let z = tree.z - 5; z <= tree.z + 5; z++) {
      for (let d = -2; d <= 2; d++) w.set(x, y + d, z, 0);
      seeds.push([x, y + 3, z], [x, y - 3, z]);
    }
    const pieces = findUnsupported(scenery(w), seeds);
    const trunk = pieces.flat().filter(v => v[3] === MAT.trunk).length;
    assert.ok(trunk > 100, `${tree.kind} at ${tree.x},${tree.z}: trunk voxels loose ${trunk}`);
  }
});
