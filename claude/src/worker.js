import { World, fillTile } from './world.js';
import { mesh } from './mesher.js';
let world;
self.onmessage = ({ data: j }) => {
  if (!world || world.seed !== j.seed) world = new World(j.seed);
  world.loadEdits(j.edits);
  world.grain = j.grain;
  const t = fillTile(world, j.L, j.tx, j.tz);
  const m = mesh(t);
  self.postMessage({ id: j.id, y0: t.y0, ...m }, [m.positions.buffer, m.normals.buffer, m.colors.buffer, m.indices.buffer]);
};
