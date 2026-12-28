import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/world.js';
import { pack, unpack } from '../src/save.js';

test('a saved game brings back the seed, the damage and the player', () => {
  const a = new World(42), h = a.height(500, -500);
  a.carve(500, h - 1, -500, 4);
  const game = unpack(pack(a, { pos: [1, 2, 3], yaw: 0.5 }));
  const b = new World(game.seed);
  b.loadEdits(game.edits);
  assert.equal(b.get(500, h - 1, -500), a.get(500, h - 1, -500));
  assert.notEqual(b.get(500, h - 1, -500), new World(42).get(500, h - 1, -500));
  assert.deepEqual(game.player, { pos: [1, 2, 3], yaw: 0.5 });
});

test('a damaged or foreign save is ignored', () => {
  for (const bad of [null, '', '{', '{"v":99}', '[]']) assert.equal(unpack(bad), null);
});
