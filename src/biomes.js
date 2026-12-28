/**
 * Shared voxel material palette, climate thresholds, and biome definitions.
 * Single source of truth for world generation, meshing, HUD, and the biome atlas.
 */

export const VOXEL = 0.1;
export const TILE = 32;
export const MAX_Y = 512;
export const SEA = 76;

/** Shared classification thresholds so rules, docs, and atlas match classifyBiome() verbatim. */
export const CLIMATE_RULES = {
  waterDepthMax: 2,          // h < SEA - 2 (74) => DEEP_WATER (outside rivers)
  riverMin: 0.68,            // river > 0.68 => RIVER_CHANNEL
  riverElevMax: SEA + 165,   // upland streams supported up to h = 241 (+16.5 m ASL)
  snowMinElev: 190,          // snow requires h >= 190 (+11.4 m ASL)
  snowTempMax: 0.16,
  snowAltMin: 300,           // or h >= 300 (+22.4 m ASL) and effTemp < 0.28
  snowAltTempMax: 0.28,
  alpineMinElev: 150,        // alpine scree requires h >= 150 (+7.4 m ASL)
  alpineTempMax: 0.26,
  alpineAltMin: 245,         // or h >= 245 and moist < 0.52
  alpineAltMoistMax: 0.52,
  marshElevMax: SEA + 16,    // h <= 92 and moist >= 0.62 and erosion < 0.52
  marshMoistMin: 0.62,
  marshErosionMax: 0.52,
  beachElevMax: SEA + 9,     // h <= 85 and cont < 0.05 and erosion < 0.58
  beachContMax: 0.05,
  beachErosionMax: 0.58,
  coolTempMax: 0.42,         // effTemp < 0.42 => taiga / moor / alpine
  taigaMoistMin: 0.48,
  taigaElevMax: 245,
  moorMoistMin: 0.34,
  dryMoistMax: 0.46,         // moist < 0.46 and effTemp >= 0.46 => badlands / ash
  warmTempMin: 0.46,
  badlandsErosionMin: 0.46,
  veryDryMoistMax: 0.38,     // moist < 0.38 => ash_barrens (or badlands if rugged)
  forestMoistMin: 0.57,      // moist >= 0.57 => TEMPERATE_FOREST
  uplandMoorTempMax: 0.48,
  uplandMoorElevMin: 155,
};

/** Material IDs (1..9 preserved from v0.1 for backwards compatibility). */
export const MAT = {
  grass: 1,
  dirt: 2,
  stone: 3,
  concrete: 4,
  brick: 5,
  rubble: 6,
  wood: 7,
  asphalt: 8,
  sand: 9,
  dry_grass: 10,
  moss: 11,
  mud: 12,
  gravel: 13,
  silt: 14,
  wet_sand: 15,
  clay: 16,
  sandstone: 17,
  shale: 18,
  granite: 19,
  basalt: 20,
  ash: 21,
  char: 22,
  heather: 23,
  pine_duff: 24,
  snow: 25,
  ice: 26,
  lichen_stone: 27,
  road_line: 28,
  rust: 29,
  bark: 30,
  foliage: 31,
  dead_wood: 32,
  autumn_leaf: 33,
  dark_foliage: 34,
  limestone: 35,
  reed_grass: 36,
};

/**
 * Grounded, desaturated post-apocalyptic overcast sRGB palette (0 = air).
 * Ultra-coherent rock strata contrast (granite/stone/shale delta <= 18 sRGB), muted brick, earthy heather.
 */
export const PALETTE = [
  [0, 0, 0],         // 0  air
  [90, 102, 62],     // 1  grass (weathered sage-olive)
  [104, 84, 62],     // 2  dirt (damp loam)
  [120, 119, 115],   // 3  stone (neutral weathered grey)
  [136, 134, 128],   // 4  concrete (aged weathered concrete)
  [100, 74, 68],     // 5  brick (muted dusty post-apocalyptic masonry)
  [116, 108, 99],    // 6  rubble (crushed masonry mix)
  [110, 84, 56],     // 7  wood (aged timber)
  [66, 67, 71],      // 8  asphalt (faded weathered tarmac)
  [162, 146, 118],   // 9  sand (bleached coastal sand)
  [124, 112, 78],    // 10 dry_grass (muted straw)
  [66, 82, 50],      // 11 moss (deep damp forest moss)
  [66, 56, 46],      // 12 mud (dark wet peat/alluvial mud)
  [124, 119, 111],   // 13 gravel (river shingle & road shoulder)
  [82, 88, 82],      // 14 silt (dark natural submerged silt)
  [132, 118, 98],    // 15 wet_sand (damp coastal shoreline sand)
  [136, 108, 86],    // 16 clay (muted desert sienna claystone)
  [146, 126, 100],   // 17 sandstone (warm weathered Navajo ochre)
  [110, 113, 117],   // 18 shale (subtle cool slate — calm vs granite!)
  [128, 127, 123],   // 19 granite (weathered pale alpine rock)
  [92, 93, 98],      // 20 basalt (deep bedrock, never harsh black)
  [118, 114, 108],   // 21 ash (weathered fallout dust/silt, never chalk-white)
  [70, 66, 62],      // 22 char (weathered scorched earth, never oil-spill black)
  [92, 82, 74],      // 23 heather (earthy muted moor umber-plum)
  [80, 68, 52],      // 24 pine_duff (conifer needle litter)
  [208, 214, 220],   // 25 snow (overcast wind-packed snow)
  [168, 180, 192],   // 26 ice (packed glacial frost/blue ice)
  [108, 112, 98],    // 27 lichen_stone (olive-grey lichen rock)
  [162, 134, 72],    // 28 road_line (faded weathered amber stripe)
  [120, 88, 66],     // 29 rust (muted iron-stained sandstone)
  [78, 60, 44],      // 30 bark (dark weathered tree bark)
  [74, 92, 54],      // 31 foliage (muted olive broadleaf canopy)
  [98, 88, 76],      // 32 dead_wood (silvered weathered driftwood)
  [100, 84, 52],     // 33 autumn_leaf (subtle warm bronze-olive accent)
  [48, 66, 46],      // 34 dark_foliage (boreal spruce conifer needles)
  [136, 124, 108],   // 35 limestone (warm weathered buff cliff)
  [96, 104, 62],     // 36 reed_grass (damp wetland sedge)
];

export const MAT_NAMES = Object.fromEntries(Object.entries(MAT).map(([k, v]) => [v, k]));

export const BIOME = {
  DEEP_WATER: 0,
  COASTAL_BEACH: 1,
  MARSH_WETLAND: 2,
  RIVER_CHANNEL: 3,
  MEADOW_PLAINS: 4,
  TEMPERATE_FOREST: 5,
  ASH_BARRENS: 6,
  BADLANDS_SCRUB: 7,
  HIGHLAND_MOOR: 8,
  BOREAL_TAIGA: 9,
  ALPINE_SCREE: 10,
  SNOW_PEAKS: 11,
};

const R = CLIMATE_RULES;

export const BIOME_DEFS = [
  {
    id: BIOME.DEEP_WATER,
    key: 'deep_water',
    name: 'Submerged Basin',
    mapColor: [46, 76, 94],
    surface: 'silt, wet_sand',
    rule: `h < ${SEA - R.waterDepthMax} (outside rivers)`,
    desc: 'Lake and coastal ocean beds below sea level with uniform dark silt beds.',
  },
  {
    id: BIOME.COASTAL_BEACH,
    key: 'coastal_beach',
    name: 'Coastal Beach',
    mapColor: [182, 166, 126],
    surface: 'wet_sand, sand, gravel',
    rule: `h <= ${R.beachElevMax}, cont < ${R.beachContMax}, er < ${R.beachErosionMax}`,
    desc: 'Damp dark shoreline transitioning into bleached sand, shingle, and grounded driftwood.',
  },
  {
    id: BIOME.MARSH_WETLAND,
    key: 'marsh_wetland',
    name: 'Saltmarsh Wetland',
    mapColor: [78, 96, 68],
    surface: 'mud, reed_grass, moss',
    rule: `h <= ${R.marshElevMax}, M >= ${R.marshMoistMin}, er < ${R.marshErosionMax}`,
    desc: 'Saturated floodplain flats with peat mud, slender sedge tufts, pools, and stumps.',
  },
  {
    id: BIOME.RIVER_CHANNEL,
    key: 'river_channel',
    name: 'River & Riparian Bank',
    mapColor: [60, 118, 146],
    surface: 'silt, mud, moss, reed_grass',
    rule: `river > ${R.riverMin} & h <= ${R.riverElevMax}`,
    desc: 'Meandering river valleys with submerged silt beds, gentle muddy banks, and mossy margins.',
  },
  {
    id: BIOME.MEADOW_PLAINS,
    key: 'meadow_plains',
    name: 'Overgrown Meadow',
    mapColor: [120, 130, 82],
    surface: 'grass, dry_grass, moss',
    rule: `default temperate (T >= ${R.coolTempMax}, M < ${R.forestMoistMin})`,
    desc: 'Rolling post-apocalyptic grasslands with blended straw drifts, angular boulders, and sparse oaks.',
  },
  {
    id: BIOME.TEMPERATE_FOREST,
    key: 'temperate_forest',
    name: 'Temperate Forest',
    mapColor: [62, 92, 54],
    surface: 'moss, grass, pine_duff',
    rule: `T >= ${R.coolTempMax}, M >= ${R.forestMoistMin}`,
    desc: 'Damp woodland floor with airy multi-limb oaks, clustered russet crowns, fallen logs, and shrubs.',
  },
  {
    id: BIOME.ASH_BARRENS,
    key: 'ash_barrens',
    name: 'Ash Barrens',
    mapColor: [128, 120, 112],
    surface: 'ash, char, gravel, rust',
    rule: `(M < ${R.dryMoistMax}, T >= ${R.warmTempMin}, er < ${R.badlandsErosionMin}) | M < ${R.veryDryMoistMax}`,
    desc: 'Scorched dustbowl of pale fallout ash, muted char drifts, rust scree, and forked deadwood snags.',
  },
  {
    id: BIOME.BADLANDS_SCRUB,
    key: 'badlands_scrub',
    name: 'Badlands Canyonlands',
    mapColor: [162, 108, 78],
    surface: 'sandstone, clay, limestone, rust',
    rule: `M < ${R.dryMoistMax}, T >= ${R.warmTempMin}, er >= ${R.badlandsErosionMin}`,
    desc: 'Terraced arid mesas and canyons with dipped sedimentary strata of sandstone, sienna clay, and buff limestone.',
  },
  {
    id: BIOME.HIGHLAND_MOOR,
    key: 'highland_moor',
    name: 'Highland Moor',
    mapColor: [104, 92, 86],
    surface: 'heather, moss, lichen_stone',
    rule: `(T < ${R.coolTempMax}, M >= ${R.moorMoistMin}) | (T < ${R.uplandMoorTempMax}, h >= ${R.uplandMoorElevMin})`,
    desc: 'Windswept cool uplands draped in earthy umber heather, peat hollows, and lichen granite slabs.',
  },
  {
    id: BIOME.BOREAL_TAIGA,
    key: 'boreal_taiga',
    name: 'Boreal Taiga',
    mapColor: [52, 78, 66],
    surface: 'pine_duff, moss, shale',
    rule: `T < ${R.coolTempMax}, M >= ${R.taigaMoistMin}, h < ${R.taigaElevMax}`,
    desc: 'Sub-alpine evergreen belt with needle duff, slate outcrops, fallen logs, and rugged spruce conifers.',
  },
  {
    id: BIOME.ALPINE_SCREE,
    key: 'alpine_scree',
    name: 'Alpine Scree',
    mapColor: [130, 129, 126],
    surface: 'granite, shale, lichen_stone, gravel',
    rule: `(h >= ${R.alpineMinElev}, T < ${R.alpineTempMax}) | (h >= ${R.alpineAltMin}, M < ${R.alpineAltMoistMax})`,
    desc: 'Wind-scoured high ridges with exposed balanced granite/shale bands and loose talus aprons.',
  },
  {
    id: BIOME.SNOW_PEAKS,
    key: 'snow_peaks',
    name: 'Snow Peaks',
    mapColor: [212, 218, 226],
    surface: 'snow, ice, granite, shale',
    rule: `(h >= ${R.snowMinElev}, T < ${R.snowTempMax}) | (h >= ${R.snowAltMin}, T < ${R.snowAltTempMax})`,
    desc: 'High-altitude summit zone driven strictly by lapse rate; wind-packed snow drapes gentle peaks.',
  },
];

export const BIOME_BY_ID = Object.fromEntries(BIOME_DEFS.map(b => [b.id, b]));

export function classifyBiome({ h, effTemp, moist, erosion, river, cont }) {
  if (river > R.riverMin && h <= R.riverElevMax) return BIOME.RIVER_CHANNEL;
  if (h < SEA - R.waterDepthMax) return BIOME.DEEP_WATER;
  if ((h >= R.snowMinElev && effTemp < R.snowTempMax) || (h >= R.snowAltMin && effTemp < R.snowAltTempMax)) return BIOME.SNOW_PEAKS;
  if ((h >= R.alpineMinElev && effTemp < R.alpineTempMax) || (h >= R.alpineAltMin && moist < R.alpineAltMoistMax)) return BIOME.ALPINE_SCREE;
  if (h <= R.marshElevMax && moist >= R.marshMoistMin && erosion < R.marshErosionMax) return BIOME.MARSH_WETLAND;
  if (h <= R.beachElevMax && cont < R.beachContMax && erosion < R.beachErosionMax) return BIOME.COASTAL_BEACH;

  if (effTemp < R.coolTempMax) {
    if (moist >= R.taigaMoistMin && h < R.taigaElevMax) return BIOME.BOREAL_TAIGA;
    if (moist >= R.moorMoistMin) return BIOME.HIGHLAND_MOOR;
    return BIOME.ALPINE_SCREE;
  }

  if (moist < R.dryMoistMax && effTemp >= R.warmTempMin) {
    return erosion >= R.badlandsErosionMin ? BIOME.BADLANDS_SCRUB : BIOME.ASH_BARRENS;
  }
  if (moist < R.veryDryMoistMax) {
    return erosion >= R.badlandsErosionMin + 0.08 ? BIOME.BADLANDS_SCRUB : BIOME.ASH_BARRENS;
  }

  if (moist >= R.forestMoistMin) return BIOME.TEMPERATE_FOREST;
  if (effTemp < R.uplandMoorTempMax && h >= R.uplandMoorElevMin) return BIOME.HIGHLAND_MOOR;
  return BIOME.MEADOW_PLAINS;
}
