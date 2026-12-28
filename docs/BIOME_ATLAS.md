# Ruinfall Biome & Terrain Atlas

Single-source reference describing how Ruinfall generates realistic post-apocalyptic terrain, hydrology, geological strata, props, concrete river bridges, utility poles, real-time shadows, and 12 balanced biomes.

> Source of truth: [src/biomes.js](../src/biomes.js) (`CLIMATE_RULES`, `PALETTE`, `classifyBiome`) and [src/world.js](../src/world.js).  
> Regenerate visual atlas & stats: `npm run atlas`  
> Regenerate 3D WebGL views: `npm run build && npm run views`

## Scale & Coordinate System

| Constant | Value | Physical Equivalent |
| :--- | :--- | :--- |
| `VOXEL` | `0.1` | 10 cm per voxel |
| `TILE` | `32` | 3.2 m × 3.2 m full-detail column tile |
| `MAX_Y` | `512` | 51.2 m maximum vertical range |
| `SEA` | `76` | 7.6 m water plane elevation (0 m ASL) |
| `RUIN.base` | `94` | 9.4 m (+1.8 m ASL dry Overgrown Meadow plot) |

All continuous noise fields use **quintic-fade 2D gradient noise** (`gnoise`) with two-scale domain warping to eliminate axis-aligned artifacts and form curvilinear mountain belts and sweeping river valleys.

## Continuous Generator Fields

1. **Domain Warp (`wx, wz`)**: Two-scale gradient warp (`1650` and `580` voxel wavelengths) bends ridges, valleys, and biome edges organically.
2. **Continentalness (`cont`, `-1..1`)**: `4`-octave fBM (`4800` voxel wavelength, `+0.05` terrestrial bias + gentle highway corridor bias near spawn). Drives broad coastal ocean/lake basins (**16.0% Submerged Basin**, **22.8% total water** on seed 42).
3. **Erosion / Ruggedness (`erosion`, `0..1`)**: `3`-octave fBM (`3600` voxel wavelength). Separates smooth plains/wetlands/beaches from terraced badlands mesas and jagged alpine peaks.
4. **Peaks & Ridges (`ridges`, `0..1`)**: Two-scale weighted ridged multifractal (`1900` and `580` voxel wavelengths), uplifted into ranges asymptotically soft-capped below `+42.0 m ASL` (`y=496`, `MAX_Y - 16`).
5. **Hydrology / River Network (`river`, `0..1`)**: Sweeping mainstem + tributary abs-noise corridors (`5600` and `4200` voxel wavelengths) using a **wide outer `valleyMask`** (`smooth(0.84, 0.996)`) decoupled from the narrow wet channel (**3.1% coverage** on seed 42, ~5:1 basin-to-river ratio) to carve gentle U-shaped valleys without knife-cut plateau trenches.
6. **Temperature (`temp` → `effTemp`, `0..1`)**: Broad sea-level baseline (`10200` voxel wavelength, floored at `0.34..0.94`) coupled with an **altitude lapse rate** (`-0.58` across `260` voxels above `SEA + 18`) so **Snow Peaks** strictly cap high alpine elevations.
7. **Moisture (`moist`, `0..1`)**: Broad `8600` voxel weather field boosted gently along coastlines (`+0.16`) and river corridors (`+0.24`).

## Biome Classification Matrix (Verbatim from `CLIMATE_RULES`)

Evaluated in priority order inside [`classifyBiome()`](../src/biomes.js) (exact rule strings match `BIOME_DEFS` and `atlas_stats.json`):

| ID | Biome | Exact Rule | Key Surface Materials |
| :-: | :--- | :--- | :--- |
| 3 | **River & Riparian Bank** | `river > 0.68 & h <= 241` | `silt`, `mud`, `moss`, `reed_grass` |
| 0 | **Submerged Basin** | `h < 74` (outside rivers) | `silt`, `wet_sand` |
| 11 | **Snow Peaks** | (`h >= 190 & T < 0.16`) \| (`h >= 300 & T < 0.28`) | `snow`, `ice`, `granite`, `shale` |
| 10 | **Alpine Scree** | (`h >= 150 & T < 0.26`) \| (`h >= 245 & M < 0.52`) | `granite`, `shale`, `lichen_stone`, `gravel` |
| 2 | **Saltmarsh Wetland** | `h <= 92, M >= 0.62, er < 0.52` | `mud`, `reed_grass`, `moss` |
| 1 | **Coastal Beach** | `h <= 85, cont < 0.05, er < 0.58` | `wet_sand`, `sand`, `gravel` |
| 9 | **Boreal Taiga** | `T < 0.42, M >= 0.48, h < 245` | `pine_duff`, `moss`, `shale` |
| 8 | **Highland Moor** | (`T < 0.42, M >= 0.34`) \| (`T < 0.48, h >= 155`) | `heather`, `moss`, `lichen_stone` |
| 7 | **Badlands Canyonlands** | `M < 0.46, T >= 0.46, er >= 0.46` | `sandstone`, `clay`, `limestone`, `rust` |
| 6 | **Ash Barrens** | (`M < 0.46, T >= 0.46, er < 0.46`) \| `M < 0.38` | `ash`, `char`, `gravel`, `rust` |
| 5 | **Temperate Forest** | `T >= 0.42, M >= 0.57` | `moss`, `grass`, `pine_duff` |
| 4 | **Overgrown Meadow** | Default temperate (`T >= 0.42, M < 0.57`) | `grass`, `dry_grass`, `moss` |

## Landforms, Strata, Props, Lighting & Water

- **Split Per-Vertex AO & Harmonized Triplanar Shading**: [`mesh()`](../src/mesher.js) emits a dedicated 1-byte normalized `aAO` vertex buffer (`[150, 188, 224, 255]`). The terrain fragment shader applies **deep grounded contact AO** on ruins, window recesses, bridge undersides, tree crowns, and boulders while keeping rolling terrain slopes smooth (`[0.96..1.0]`). A `384×384` `envMap` (~0.9 m/texel) drives harmonized `nMacro` smoothing (`0.58` on steep rocky cliffs, `0.82` on gentle hills), paired with **XY/XZ/ZY triplanar noise & 3D bump perturbation**, cool slate-preserving `orgTint` masking on alpine rock, and gentle continuous shoreline dampness (`wet` linear darkening `0.78`).
- **Decoupled Regional Geology, Badlands Mesa Caps & Ash Barrens Dunes**: Deep bedrock (`depth >= 12`) derives from a smooth regional geology field (`gnoise / 3600`), eliminating vertical sandstone chimneys in cross-sections. Strata include regional bedding dip (`x * 0.042 - z * 0.028`) and multi-scale fold warp (`±66` + `±18` + `±8` voxels). Alpine rock keeps ≤18 sRGB luminance delta across `granite`/`stone`/`shale`; peaks above `y=385` soft-compress asymptotically below `MAX_Y - 16` (`+42.0 m ASL`). `Badlands Canyonlands` caps flat mesa tops (`slope < 0.44`) with weathered sandstone/limestone/gravel regolith and exposes sedimentary strata (`10 ± 2.5`-voxel bands) strictly on steep canyon walls. `Ash Barrens` carves subtle wind-blown hollows/dunes across muted basalt, ash, char, and gravel. `Saltmarsh Wetland` pools (`SEA - 4.0`) use smooth continuous `marshW` weighting.
- **Overgrown Highway, Catenary Power Lines, Ruin & Girder Bridges**: Highway pinned south of the brick ruin (`onSpur` bounded outside the main 24-voxel half-width), `arc = x` amber dashes, cracking/moss decay, **single-side wooden utility poles** every ~24 m along dry stretches (`f.h >= SEA + 12`, `river < 0.28`) connected by **fog-blended sagging catenary power lines**, and **4-voxel-thick concrete girder bridges** restricted to river crossings/shallow inlets (`f.river > 0.20 || f.cont > -0.06`). The brick ruin features muted weathered masonry (`[100,74,68]`), concrete window sills/lintels, lintel-snapped decay (`fBase + 29` guard), irregular ground-wicking moss, tapered rainwater soot staining, weathered wood/rubble interior flooring, and grounded rubble.
- **Dense Multi-Age Forest & Natural Voxel Props**: `TREE_CELL = 58` (5.8 m) drives dense layered `TEMPERATE_FOREST` (`0.78`) and `BOREAL_TAIGA` (`0.82`) stands with **river-channel exclusion** (`of.river > 0.45`) and 3×3 **tree-trunk clearance** for boulders/logs. Boreal spruce trunks run continuously to `p.h - 2` with apex whorl damping and **ground-matched snowline parity** (`of.effTemp < 0.25`); oak crowns carve airy upper outer sky gaps; ragged multi-tuft shrubs, short marsh stumps (`h = 3..5`), coastal driftwood, and sparse slender reeds with `dry_grass` seedhead tips stay grounded.
- **Balanced Overcast Sunlight, Misty Horizon & Directional Nordic Water**: Linear → ACES → sRGB pipeline driven by cool-warm overcast **SE raking sunlight** `(0.72, 0.44, 0.54)` casting `1024×1024` `DepthTexture` PCF shadows blended into **120 m adaptive-step raymarched mountain shadows**. Sky clouds blend seamlessly into atmospheric horizon fog (`horizonCol`) with softened sun-veil symmetry. Directional elongated fBM swells reflect procedural overcast clouds with canyon-wall reflection occlusion (`env.z`), crisp coastal foam (`0.58`), and calm glare-free shallow marsh creeks.

## Generated Atlas Outputs

- `atlas/biome_atlas.png` — 6-panel atlas (macro biome map with compass `N` + `RUIN` + `BRIDGE` markers, hillshaded relief with softened slate-blue shoreline & 10 m isolines, Whittaker diagrams with `0.0/0.5/1.0` X/Y ticks, sea-level `tempBase` floor note & live synced rules, 6 continuous fields with colorbars + sorted slope profile, `NEAREST`-upscaled geological cross-section with `SEA LEVEL (7.6 m)` pill, Y-axis ticks & dynamically computed vertical exaggeration `~12x`, 36-material palette).
- `atlas/biome_samples.png` — All **12/12** biome close-ups (`48 m × 48 m` road-free natural patches + center E-W elevation profiles with subsurface strata layers) + crisp `144×144` 4-seed diversity strip (`1, 42, 1337, 9001`).
- `atlas/views_grid.png` — **15** headless-Chrome WebGL 3D renders covering Spawn, Overview, all 12 biomes (with smart `lookYaw` orientation for `deep_water` and `river_channel`), and the submerged-pier concrete highway river bridge.
- `atlas/atlas_stats.json` — Quantitative coverage, slope, hydrology, transition, and anchor coordinates.
