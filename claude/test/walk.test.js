import test from 'node:test';
import assert from 'node:assert/strict';
import { moveBody, smoothLift, collides } from '../src/physics.js';
import { World, MAT, isSolid, fillTile } from '../src/world.js';

// stairs: one 10 cm step every 3 voxels, rising along +x
const stairs = { get: (x, y) => (y < Math.floor(x / 3) ? MAT.stone : 0) };
const walk = (vx, x0, y0, frames = 120) => {
  const b = { pos: [x0, y0, 0.55], vy: 0, grounded: true, step: 0 };
  let lift = 0, air = 0, maxEyeMove = 0, eye = y0;
  for (let i = 0; i < frames; i++) {
    moveBody(stairs, b, vx, 0, 1 / 60);
    lift = smoothLift(lift, b.step, 1 / 60);
    if (!b.grounded) air++;
    const e = b.pos[1] + lift;
    if (i > 10) maxEyeMove = Math.max(maxEyeMove, Math.abs(e - eye));
    eye = e;
  }
  return { b, air, maxEyeMove };
};

test('walking downhill stays on the ground', () => {
  const { b, air } = walk(-3.5, 15.05, 5.0);
  assert.equal(air, 0);
  assert.ok(b.pos[1] < 3.2, `height ${b.pos[1]}`);
});

test('the view glides over steps instead of jumping', () => {
  for (const [vx, x0, y0] of [[3.5, 3.05, 1.1], [-3.5, 15.05, 5.0]]) {
    const { maxEyeMove } = walk(vx, x0, y0);
    assert.ok(maxEyeMove < 0.05, `moving ${vx}: ${maxEyeMove}`);
  }
});

test('20 cm mode: every 2x2x2 block is one voxel', () => {
  const w = new World(1); w.grain = 2;
  for (let x = 60; x < 92; x += 2) {
    const h = w.height(x, 40);
    for (let y = (h - 4) & ~1; y < h + 4; y += 2) assert.equal(w.get(x + 1, y + 1, 41), w.get(x, y, 40));
  }
});

test('20 cm mode: breaking removes whole blocks, and stays broken in 10 cm mode', () => {
  const w = new World(1); w.grain = 2;
  const h = w.height(64, 64) & ~1;
  w.carve(64, h - 2, 64, 4);
  w.grain = 1;
  for (const [a, b, c] of [[0, 0, 0], [1, 1, 1], [1, 0, 1]]) assert.equal(isSolid(w.get(64 + a, h - 2 + b, 64 + c)), false);
});

test('20 cm mode: what is drawn is what you collide with', () => {
  for (const [tx, tz] of [[2, 2], [38, 37], [-3, 5]]) {
    const w = new World(1); w.grain = 2;
    const t = fillTile(w, 0, tx, tz);
    assert.equal(t.sx, 34);
    let wrong = 0;
    for (let i = 1; i < 33; i++) for (let k = 1; k < 33; k++) for (let j = 0; j < t.sy; j++) {
      const drawn = isSolid(t.data[i + t.sx * (k + t.sz * j)]);
      if (drawn !== isSolid(w.get(tx * 32 + i - 1, t.y0 + j, tz * 32 + k - 1))) wrong++;
    }
    assert.equal(wrong, 0, `tile ${tx},${tz}`);
  }
});

test('a body buried by a voxel size change can be detected', () => {
  const w = new World(1), h = w.height(100, 100);
  assert.equal(collides(w, 10, (h - 3) * 0.1, 10), true);
});
