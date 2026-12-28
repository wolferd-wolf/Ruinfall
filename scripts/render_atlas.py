import json
import math
import struct
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

OUT = Path('atlas')
stats = json.loads((OUT / 'atlas_stats.json').read_text())
MAP_N = 320
W_N = 128
SLICE_W, SLICE_H = 320, 140
SEED_N = 144

def load_i16(name):
    raw = (OUT / name).read_bytes()
    return struct.unpack(f'<{len(raw)//2}h', raw)

def load_f32(name):
    raw = (OUT / name).read_bytes()
    return struct.unpack(f'<{len(raw)//4}f', raw)

def load_u8(name):
    return (OUT / name).read_bytes()

heights = load_i16('heights.bin')
biomes = load_u8('biomes.bin')
conts = load_f32('conts.bin')
moists = load_f32('moists.bin')
temps = load_f32('temps.bin')
erosions = load_f32('erosions.bin')
ridges = load_f32('ridges.bin')
rivers = load_f32('rivers.bin')
slopes = load_f32('slopes.bin')
road = load_u8('road.bin')
slice_mat = load_u8('slice_mat.bin')
slice_biome = load_u8('slice_biome.bin')
whittaker = load_u8('whittaker.bin')
whittaker_rug = load_u8('whittaker_rugged.bin')
multi_biomes = load_u8('multi_biomes.bin')
patches_data = json.loads((OUT / 'patches.json').read_text())

biome_col = {c['id']: tuple(c['mapColor']) for c in stats['coverage']}
pal_col = {p['id']: tuple(p['rgb']) for p in stats['palette']}
pal_col[255] = (46, 78, 96)

def load_font(size, bold=True):
    paths = [
        '/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf' if bold else '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf',
        '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf' if bold else '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    ]
    for fp in paths:
        if Path(fp).exists():
            return ImageFont.truetype(fp, size)
    return ImageFont.load_default()

F_TITLE = load_font(22, True)
F_HEAD = load_font(14, True)
F_SMALL = load_font(11, False)
F_MONO = load_font(10, False)

def hillshade(ix, iy, h_arr, w, h, step=62.0):
    il, ir = max(0, ix - 1), min(w - 1, ix + 1)
    jl, jr = max(0, iy - 1), min(h - 1, iy + 1)
    dzdx = (h_arr[iy * w + ir] - h_arr[iy * w + il]) / (step * 0.42)
    dzdy = (h_arr[jr * w + ix] - h_arr[jl * w + ix]) / (step * 0.42)
    nx, ny, nz = -dzdx, -dzdy, 1.0
    ln = math.sqrt(nx*nx + ny*ny + nz*nz)
    dot = (nx * -0.55 + ny * -0.55 + nz * 0.63) / ln
    return max(0.32, min(1.26, 0.56 + dot * 0.72))

def hypsometric(hv, sea):
    if hv < sea:
        t = max(0.0, min(1.0, (hv - 20) / max(1, sea - 20)))
        return (int(28 + 38*t), int(50 + 56*t), int(68 + 62*t))
    d = hv - sea
    if d < 12:
        t = d / 12.0
        return (int(156 - 46*t), int(146 - 24*t), int(116 - 38*t))
    if d < 75:
        t = (d - 12) / 63.0
        return (int(110 - 18*t), int(122 - 14*t), int(78 - 14*t))
    if d < 165:
        t = (d - 75) / 90.0
        return (int(92 + 40*t), int(108 - 8*t), int(64 + 16*t))
    if d < 265:
        t = (d - 165) / 100.0
        return (int(132 + 16*t), int(100 + 34*t), int(80 + 50*t))
    t = min(1.0, (d - 265) / 130.0)
    return (int(148 + 72*t), int(134 + 86*t), int(130 + 96*t))

def ramp_col(t, stops):
    t = max(0.0, min(1.0, t))
    for i in range(len(stops) - 1):
        p0, c0 = stops[i]
        p1, c1 = stops[i + 1]
        if t <= p1:
            f = (t - p0) / max(1e-6, p1 - p0)
            return tuple(int(c0[k] + (c1[k] - c0[k]) * f) for k in range(3))
    return stops[-1][1]

# ============================================================
# MAIN ATLAS: 2120 x 1490 (zero clipped text, crisp 1px contours, 6 noise fields!)
# ============================================================
BG = (20, 22, 24)
PANEL = (28, 31, 35)
BORDER = (62, 68, 76)
INK = (232, 228, 218)
MUTED = (166, 170, 174)

canvas = Image.new('RGB', (2120, 1490), BG)
draw = ImageDraw.Draw(canvas)

draw.text((28, 18), f"RUINFALL — TERRAIN & BIOME ATLAS  (Seed {stats['seed']})", fill=INK, font=F_TITLE)
draw.text((28, 46), (
    f"Area: {stats['mapSizeM']} m x {stats['mapSizeM']} m  |  Voxel: 10 cm  |  "
    f"Sea Level: {stats['seaLevelVox']*0.1:.1f} m  |  Relief: {stats['elevation']['minM']} m to +{stats['elevation']['maxM']} m ASL  |  "
    f"Spawn: {stats['ruinPos']['spawnBiome']}  |  Biomes: {stats['biomesPresent']}/{stats['totalBiomes']}  |  "
    f"Water: {stats['waterPct']}%  |  Rivers: {stats['riverPct']}%"
), fill=MUTED, font=F_SMALL)

def panel_box(x, y, w, h, title):
    draw.rectangle([x, y, x + w, y + h], fill=PANEL, outline=BORDER, width=1)
    draw.text((x + 12, y + 8), title, fill=INK, font=F_HEAD)

# --- Panel 1: Macro Biome Map ---
panel_box(24, 74, 560, 586, "1. Macro Biome Map (Hillshaded, Highway & Ruin)")
bm_img = Image.new('RGB', (MAP_N, MAP_N))
bm_px = bm_img.load()
sea = stats['seaLevelVox']
for j in range(MAP_N):
    for i in range(MAP_N):
        idx = j * MAP_N + i
        sh = hillshade(i, j, heights, MAP_N, MAP_N)
        r, g, b = biome_col[biomes[idx]]
        if road[idx]:
            r, g, b = 46, 46, 50
        bm_px[i, j] = (int(min(255, r * sh)), int(min(255, g * sh)), int(min(255, b * sh)))
canvas.paste(bm_img.resize((520, 520), Image.NEAREST), (44, 108))

# Cross-section marker with crisp backing pill so label never disappears
sy_px = 108 + int(stats['sliceRow'] / MAP_N * 520)
draw.line([(44, sy_px), (564, sy_px)], fill=(255, 198, 96), width=1)
draw.rectangle([48, sy_px - 17, 178, sy_px - 3], fill=(20, 22, 24))
draw.text((52, sy_px - 16), f"X-Section Z={stats['sliceZ']}", fill=(255, 206, 118), font=F_MONO)

# Ruin marker
rx = 44 + int(stats['ruinPos']['pxX'] / MAP_N * 520)
rz = 108 + int(stats['ruinPos']['pxZ'] / MAP_N * 520)
draw.ellipse([rx - 7, rz - 7, rx + 7, rz + 7], outline=(255, 92, 60), width=2)
draw.rectangle([rx + 9, rz - 8, rx + 44, rz + 6], fill=(20, 22, 24))
draw.text((rx + 12, rz - 7), "RUIN", fill=(255, 148, 108), font=F_MONO)

# Bridge marker
ba = stats.get('bridgeAnchor')
if ba and 0 <= ba['pxX'] < MAP_N and 0 <= ba['pxZ'] < MAP_N:
    bx = 44 + int(ba['pxX'] / MAP_N * 520)
    bz = 108 + int(ba['pxZ'] / MAP_N * 520)
    draw.rectangle([bx - 5, bz - 5, bx + 5, bz + 5], outline=(112, 212, 255), width=2)
    draw.rectangle([bx + 7, bz - 8, bx + 56, bz + 6], fill=(20, 22, 24))
    draw.text((bx + 10, bz - 7), "BRIDGE", fill=(142, 222, 255), font=F_MONO)

# Compass North arrow (top-right inside Panel 1)
draw.rectangle([528, 118, 554, 158], fill=(20, 22, 24), outline=BORDER)
draw.polygon([(541, 123), (534, 140), (541, 136), (548, 140)], fill=INK)
draw.text((538, 142), "N", fill=INK, font=F_MONO)

# Scale bar (400 m)
sb_px = int((400 / stats['mapSizeM']) * 520)
draw.rectangle([54, 608, 54 + sb_px, 614], fill=INK)
draw.text((54, 592), "400 m", fill=INK, font=F_MONO)
draw.text((44, 636), f"Unique biome transitions: {stats['uniqueTransitions']} pairs  |  Spawn biome: {stats['ruinPos']['spawnBiome']}", fill=MUTED, font=F_MONO)

# --- Panel 2: Hypsometric Relief + Crisp 1px Isoline Contours ---
panel_box(600, 74, 560, 586, "2. Elevation & Relief Hillshade (10 m Isolines + Shoreline)")
el_img = Image.new('RGB', (MAP_N, MAP_N))
el_px = el_img.load()
for j in range(MAP_N):
    for i in range(MAP_N):
        idx = j * MAP_N + i
        hv = heights[idx]
        sh = hillshade(i, j, heights, MAP_N, MAP_N)
        r, g, b = hypsometric(hv, sea)
        el_px[i, j] = (int(min(255, r * sh)), int(min(255, g * sh)), int(min(255, b * sh)))
el_big = el_img.resize((520, 520), Image.BILINEAR)
epx = el_big.load()
# Draw crisp 1-px shoreline & 10 m (100 vox) contour isolines on the upscaled canvas
for py in range(1, 519):
    j = int(py / 520 * MAP_N)
    jn = int((py - 1) / 520 * MAP_N)
    for px_i in range(1, 519):
        i = int(px_i / 520 * MAP_N)
        in_ = int((px_i - 1) / 520 * MAP_N)
        hv = heights[j * MAP_N + i]
        h_n = heights[jn * MAP_N + i]
        h_w = heights[j * MAP_N + in_]
        # Shoreline crossing (sea -> land)
        if (hv >= sea) != (h_n >= sea) or (hv >= sea) != (h_w >= sea):
            epx[px_i, py] = (176, 198, 210)
        elif hv >= sea:
            c0 = (hv - sea) // 100
            if c0 != (h_n - sea) // 100 or c0 != (h_w - sea) // 100:
                cr, cg, cb = epx[px_i, py]
                epx[px_i, py] = (int(cr * 0.72), int(cg * 0.72), int(cb * 0.72))
canvas.paste(el_big, (620, 108))
draw.text((620, 636), f"Mean elev: {((stats['elevation']['meanVox']-sea)*0.1):+.1f} m ASL  |  Slope p50={stats['slope']['p50']}  p90={stats['slope']['p90']}  p99={stats['slope']['p99']}", fill=MUTED, font=F_MONO)

# --- Panel 3: Whittaker Climate Diagrams + Unclipped Biome Legend ---
panel_box(1176, 74, 920, 586, "3. Climate Classification Matrix & Live Synced Rules (CLIMATE_RULES)")
w_img = Image.new('RGB', (W_N, W_N))
wp = w_img.load()
wr_img = Image.new('RGB', (W_N, W_N))
wrp = wr_img.load()
for j in range(W_N):
    for i in range(W_N):
        wp[i, j] = biome_col[whittaker[j * W_N + i]]
        wrp[i, j] = biome_col[whittaker_rug[j * W_N + i]]

canvas.paste(w_img.resize((220, 220), Image.NEAREST), (1200, 126))
draw.rectangle([1200, 126, 1420, 346], outline=BORDER)
draw.text((1200, 108), "Lowland (h=120, er=0.34)", fill=MUTED, font=F_MONO)
draw.text((1179, 124), "1.0", fill=MUTED, font=F_MONO)
draw.text((1179, 231), "0.5", fill=MUTED, font=F_MONO)
draw.text((1179, 336), "0.0", fill=MUTED, font=F_MONO)
draw.text((1198, 349), "0.0", fill=MUTED, font=F_MONO)
draw.text((1301, 349), "0.5", fill=MUTED, font=F_MONO)
draw.text((1402, 349), "1.0", fill=MUTED, font=F_MONO)
draw.text((1262, 362), "effTemp (0 -> 1)", fill=MUTED, font=F_MONO)

canvas.paste(wr_img.resize((220, 220), Image.NEAREST), (1446, 126))
draw.rectangle([1446, 126, 1666, 346], outline=BORDER)
draw.text((1446, 108), "Rugged Upland (h=195, er=0.68)", fill=MUTED, font=F_MONO)
draw.text((1444, 349), "0.0", fill=MUTED, font=F_MONO)
draw.text((1547, 349), "0.5", fill=MUTED, font=F_MONO)
draw.text((1648, 349), "1.0", fill=MUTED, font=F_MONO)
draw.text((1508, 362), "effTemp (0 -> 1)", fill=MUTED, font=F_MONO)

draw.text((1686, 126), (
    "Whittaker Climate Space:\n"
    "  X = effTemp (sea-level floor\n"
    "      0.34..0.94, lapse rate\n"
    "      -0.58 per 26m above 9.4m)\n"
    "  Y = moisture (top=wet,\n"
    "      bottom=dry)\n\n"
    "White dots = sampled world\n"
    "climate distribution split\n"
    "by lowland vs upland.\n"
    "Rules below come straight\n"
    "from CLIMATE_RULES."
), fill=MUTED, font=F_MONO)

for k in range(0, len(temps), 22):
    px = int(max(0, min(1, temps[k])) * 219)
    py = int((1 - max(0, min(1, moists[k]))) * 219)
    if heights[k] >= 155:
        canvas.putpixel((1446 + px, 126 + py), (255, 255, 255))
    else:
        canvas.putpixel((1200 + px, 126 + py), (255, 255, 255))

ly = 388
draw.text((1200, ly - 14), "BIOME", fill=MUTED, font=F_MONO)
draw.text((1376, ly - 14), "SHARE", fill=MUTED, font=F_MONO)
draw.text((1564, ly - 14), "EXACT CLASSIFICATION RULE", fill=MUTED, font=F_MONO)
for c in stats['coverage']:
    draw.rectangle([1200, ly + 2, 1216, ly + 14], fill=tuple(c['mapColor']), outline=(10, 10, 10))
    draw.text((1224, ly + 2), c['name'], fill=INK, font=F_MONO)
    draw.text((1366, ly + 2), f"{c['pct']:5.1f}%", fill=INK if c['pct'] > 0 else (255, 110, 90), font=F_MONO)
    bar_w = int(min(132, c['pct'] * 3.8))
    draw.rectangle([1418, ly + 4, 1550, ly + 12], fill=(42, 46, 52))
    if bar_w > 0:
        draw.rectangle([1418, ly + 4, 1418 + bar_w, ly + 12], fill=tuple(c['mapColor']))
    draw.text((1564, ly + 2), c['rule'], fill=MUTED, font=F_MONO)
    ly += 21

# --- Panel 4: All 6 Continuous Generator Fields + Slope ---
panel_box(24, 678, 1136, 360, "4. Continuous Generator Fields (Domain-Warped Gradient Noise Layers)")
fields = [
    ("Continentalness", "-1..+1", conts, lambda v: ramp_col((v + 1) * 0.5, [(0, (24, 48, 72)), (0.39, (74, 112, 128)), (0.48, (186, 170, 122)), (0.72, (98, 114, 72)), (1, (196, 186, 178))])),
    ("Erosion / Rugged", "0..1", erosions, lambda v: ramp_col(v, [(0, (68, 92, 72)), (0.5, (142, 134, 98)), (1, (188, 104, 68))])),
    ("Ridges / Peaks", "0..1", ridges, lambda v: ramp_col(v, [(0, (36, 40, 48)), (0.55, (116, 116, 120)), (1, (226, 228, 232))])),
    ("Moisture", "0..1", moists, lambda v: ramp_col(v, [(0, (168, 120, 74)), (0.4, (148, 142, 92)), (0.7, (68, 114, 78)), (1, (38, 76, 98))])),
    ("Eff. Temperature", "0..1", temps, lambda v: ramp_col(v, [(0, (160, 198, 228)), (0.35, (86, 124, 118)), (0.65, (172, 152, 88)), (1, (196, 92, 62))])),
    ("River Network", "0..1", rivers, lambda v: ramp_col(v, [(0, (38, 42, 46)), (0.35, (56, 86, 72)), (0.65, (66, 134, 162)), (1, (168, 218, 240))])),
]
fx = 40
for title, rng, arr, fn in fields:
    img = Image.new('RGB', (MAP_N, MAP_N))
    px = img.load()
    for j in range(MAP_N):
        for i in range(MAP_N):
            px[i, j] = fn(arr[j * MAP_N + i])
    canvas.paste(img.resize((172, 172), Image.NEAREST), (fx, 730))
    draw.rectangle([fx, 730, fx + 172, 902], outline=BORDER)
    draw.text((fx, 712), f"{title}", fill=INK, font=F_MONO)
    # Mini colorbar + min/max label
    for cb in range(172):
        draw.line([(fx + cb, 906), (fx + cb, 912)], fill=fn(cb / 171.0 if rng == "0..1" else cb / 171.0 * 2 - 1))
    draw.text((fx, 914), rng.split('..')[0], fill=MUTED, font=F_MONO)
    draw.text((fx + 148, 914), rng.split('..')[1], fill=MUTED, font=F_MONO)
    fx += 186

# Sorted slope steepness profile with explicit Y-axis ticks
draw.text((86, 934), "Slope Steepness Profile (sorted rise / run across 6.2 m — flat to sheer cliffs):", fill=MUTED, font=F_MONO)
sl_img = Image.new('RGB', (MAP_N, 48))
slpx = sl_img.load()
sl_sorted = sorted(slopes[::4])
for i in range(MAP_N):
    val = sl_sorted[int(i / MAP_N * (len(sl_sorted) - 1))]
    bar_h = min(46, int(val / 1.4 * 46))
    col = ramp_col(val / 1.4, [(0, (66, 92, 72)), (0.45, (148, 138, 86)), (0.75, (186, 108, 66)), (1, (236, 206, 172))])
    for y in range(47 - bar_h, 48):
        slpx[i, y] = col
canvas.paste(sl_img.resize((1050, 48), Image.NEAREST), (86, 952))
draw.rectangle([86, 952, 1136, 1000], outline=BORDER)
draw.text((40, 950), "1.4+", fill=MUTED, font=F_MONO)
draw.text((40, 970), "0.7", fill=MUTED, font=F_MONO)
draw.text((40, 990), "0.0", fill=MUTED, font=F_MONO)
draw.text((86, 1006), f"p50 = {stats['slope']['p50']}  |  p90 = {stats['slope']['p90']}  |  p99 = {stats['slope']['p99']}  |  Cliff strata expose cleanly above slope 0.72–0.92", fill=MUTED, font=F_MONO)

# --- Panel 5: Geological Cross-Section with Y-axis elevation ticks ---
panel_box(24, 1054, 1136, 412, f"5. Geological Cross-Section at Z={stats['sliceZ']} (True Voxel Strata & Sea Level)")
sl_img = Image.new('RGB', (SLICE_W, SLICE_H))
spx = sl_img.load()
for py in range(SLICE_H):
    for i in range(SLICE_W):
        m = slice_mat[py * SLICE_W + i]
        if m == 0:
            t = py / SLICE_H
            spx[i, py] = (int(88 + 48 * t), int(102 + 44 * t), int(116 + 34 * t))
        else:
            spx[i, py] = pal_col.get(m, (120, 120, 120))
gx0, gy0, gw, gh = 86, 1090, 1054, 326
canvas.paste(sl_img.resize((gw, gh), Image.NEAREST), (gx0, gy0))
draw.rectangle([gx0, gy0, gx0 + gw, gy0 + gh], outline=BORDER)
for elev_m in [0, 10, 20, 30, 40, 50]:
    yy = gy0 + int((1 - elev_m / 50.0) * gh)
    draw.line([(gx0 - 6, yy), (gx0, yy)], fill=MUTED, width=1)
    draw.text((34, yy - 6), f"{elev_m:2d} m", fill=MUTED, font=F_MONO)
for i in range(SLICE_W):
    x0 = gx0 + int(i / SLICE_W * gw)
    x1 = gx0 + int((i + 1) / SLICE_W * gw)
    draw.rectangle([x0, gy0 + gh + 4, x1, gy0 + gh + 18], fill=biome_col[slice_biome[i]])
sea_py = gy0 + int((1 - stats['seaLevelVox'] / 500.0) * gh)
draw.line([(gx0, sea_py), (gx0 + gw, sea_py)], fill=(128, 212, 242), width=1)
# High-contrast dark pill behind SEA LEVEL label so it reads cleanly over strata
draw.rectangle([gx0 + 6, sea_py - 18, gx0 + 132, sea_py - 2], fill=(18, 22, 28), outline=(128, 212, 242))
draw.text((gx0 + 12, sea_py - 15), f"SEA LEVEL ({stats['seaLevelVox']*0.1:.1f} m)", fill=(176, 232, 250), font=F_MONO)
exag = max(1, round((stats['mapSizeM'] / gw) / (50.0 / gh)))
draw.text((gx0, gy0 + gh + 24), f"Horizontal span: {stats['mapSizeM']} m  |  Vertical scale 0..50 m (exaggerated ~{exag}x)  |  Bottom bar = biome classification", fill=MUTED, font=F_MONO)

# --- Panel 6: Material Palette Swatches ---
panel_box(1176, 678, 920, 788, "6. Voxel Material Palette (36 Grounded Post-Apocalyptic sRGB Materials)")
px0, py0 = 1196, 718
cols = 3
cw, ch = 296, 56
for idx, p in enumerate(stats['palette'][1:]):
    c = idx % cols
    r = idx // cols
    bx = px0 + c * cw
    by = py0 + r * ch
    draw.rectangle([bx, by, bx + 48, by + 42], fill=tuple(p['rgb']), outline=(12, 12, 12))
    draw.text((bx + 56, by + 4), f"{p['id']:2d}. {p['name']}", fill=INK, font=F_SMALL)
    draw.text((bx + 56, by + 22), f"RGB({p['rgb'][0]}, {p['rgb'][1]}, {p['rgb'][2]})", fill=MUTED, font=F_MONO)

canvas.save(OUT / 'biome_atlas.png')
print('Wrote atlas/biome_atlas.png')

# ============================================================
# BIOME SAMPLES (ALL 12/12 BIOMES!) & MULTI-SEED DIVERSITY: 1680 x 1380
# ============================================================
s_canvas = Image.new('RGB', (1680, 1380), BG)
sd = ImageDraw.Draw(s_canvas)
sd.text((28, 20), f"RUINFALL — ALL 12 BIOME CLOSE-UPS & MULTI-SEED DIVERSITY", fill=INK, font=F_TITLE)
sd.text((28, 48), f"Top 3 rows: 48 m x 48 m hillshaded surface material patches + true center elevation profiles (Seed {stats['seed']})   |   Bottom row: 4 seeds", fill=MUTED, font=F_SMALL)

p_n = patches_data['n']
for idx, p in enumerate(patches_data['patches'][:12]):
    col = idx % 4
    row = idx // 4
    bx = 28 + col * 412
    by = 82 + row * 310
    sd.rectangle([bx, by, bx + 394, by + 292], fill=PANEL, outline=BORDER)
    a = p['anchor']
    sd.text((bx + 10, by + 8), f"{p['name']} ({a['elevM']:+.1f} m)", fill=INK, font=F_HEAD)
    sd.text((bx + 10, by + 26), f"T={a['effTemp']:.2f} M={a['moist']:.2f} E={a['erosion']:.2f} @ ({a['xM']}, {a['zM']})m", fill=MUTED, font=F_MONO)
    pi = Image.new('RGB', (p_n, p_n))
    ppx = pi.load()
    ph, pm = p['h'], p['m']
    for j in range(p_n):
        for i in range(p_n):
            sh = hillshade(i, j, ph, p_n, p_n, step=6.0)
            rgb = pal_col.get(pm[j * p_n + i], (120, 120, 120))
            ppx[i, j] = (int(min(255, rgb[0] * sh)), int(min(255, rgb[1] * sh)), int(min(255, rgb[2] * sh)))
    s_canvas.paste(pi.resize((220, 220), Image.NEAREST), (bx + 12, by + 48))

    # Elevation cross-section profile across center row with realistic subsurface strata (no vertical barcodes!)
    px_x, px_y, pw, pht = bx + 242, by + 48, 140, 122
    sd.rectangle([px_x, px_y, px_x + pw, px_y + pht], fill=(38, 44, 52), outline=BORDER)
    h_lo, h_hi = min(ph), max(ph)
    span_h = max(20, h_hi - h_lo + 10)
    mid_row = p_n // 2
    b_name = p['name']
    for i in range(p_n):
        hv = ph[mid_row * p_n + i]
        mat = pm[mid_row * p_n + i]
        x_i = px_x + int(i / p_n * pw)
        y_top = px_y + pht - int(((hv - h_lo + 5) / span_h) * (pht - 8))
        for yy in range(max(px_y + 1, y_top), px_y + pht - 1):
            depth_px = yy - y_top
            if depth_px < 4:
                col = pal_col.get(mat, (120, 120, 120))
            elif 'Badlands' in b_name:
                band = (int((px_y + pht - yy) * 0.14) % 4)
                col = [(148, 124, 96), (132, 98, 78), (140, 134, 122), (116, 74, 54)][band]
            elif 'Snow' in b_name or 'Alpine' in b_name:
                col = (128, 127, 123) if ((yy // 14) % 2 == 0) else (110, 113, 117)
            elif depth_px < 12:
                col = (114, 100, 82) if 'Beach' in b_name else (104, 84, 62)
            else:
                col = (120, 119, 115) if ((yy // 16) % 2 == 0) else (106, 108, 112)
            s_canvas.putpixel((x_i, yy), col)
            if x_i + 1 < px_x + pw - 1:
                s_canvas.putpixel((x_i + 1, yy), col)
    # Sea line if within range
    if h_lo - 5 <= sea <= h_hi + 5:
        sy = px_y + pht - int(((sea - h_lo + 5) / span_h) * (pht - 8))
        sd.line([(px_x, sy), (px_x + pw, sy)], fill=(128, 212, 242), width=1)
    # Mini biome strip bar underneath profile
    pb = p['b']
    for i in range(p_n):
        x0 = px_x + int(i / p_n * pw)
        x1 = px_x + int((i + 1) / p_n * pw)
        sd.rectangle([x0, px_y + pht + 4, x1, px_y + pht + 14], fill=biome_col[pb[mid_row * p_n + i]])
    sd.text((px_x, px_y + pht + 20), "Center E-W profile", fill=MUTED, font=F_MONO)
    sd.text((px_x, px_y + pht + 36), f"H: {h_lo*0.1:.1f}..{h_hi*0.1:.1f} m", fill=MUTED, font=F_MONO)
    sd.text((px_x, px_y + pht + 52), f"Rel: {(h_hi-h_lo)*0.1:.1f} m", fill=MUTED, font=F_MONO)

# Bottom row: 4 seeds diversity
seeds = [1, 42, 1337, 9001]
for s_idx, seed_id in enumerate(seeds):
    bx = 28 + s_idx * 412
    by = 1024
    sd.rectangle([bx, by, bx + 394, by + 328], fill=PANEL, outline=BORDER)
    st = stats['multiStats'][str(seed_id)]
    sd.text((bx + 12, by + 10), f"Seed {seed_id}  ({st['biomesPresent']}/{st['totalBiomes']} biomes)", fill=INK, font=F_HEAD)
    si = Image.new('RGB', (SEED_N, SEED_N))
    spx = si.load()
    off = s_idx * SEED_N * SEED_N
    for j in range(SEED_N):
        for i in range(SEED_N):
            spx[i, j] = biome_col[multi_biomes[off + j * SEED_N + i]]
    s_canvas.paste(si.resize((276, 276), Image.NEAREST), (bx + 58, by + 40))

s_canvas.save(OUT / 'biome_samples.png')
print('Wrote atlas/biome_samples.png')
