export const MAT = { grass: 1, dirt: 2, stone: 3, concrete: 4, brick: 5, rubble: 6, wood: 7, asphalt: 8, sand: 9,
  water: 10, snow: 11, pine: 12, leaf: 13, trunk: 14, dryGrass: 15, forestFloor: 16, tuft: 17 };
export const COLORS = [[0,0,0],[98,112,58],[108,84,60],[118,116,112],[150,148,142],[146,76,56],[128,112,100],[120,88,54],[62,62,66],[176,158,118],
  [52,88,104],[226,232,236],[46,72,48],[78,104,46],[84,64,48],[148,132,76],[84,82,50],[122,134,62]];
const PASS = new Set([0, MAT.water, MAT.pine, MAT.leaf, MAT.tuft]);
export const isSolid = m => !PASS.has(m);
