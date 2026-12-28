import json
import math
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import sync_playwright

OUT = Path('atlas')
stats = json.loads((OUT / 'atlas_stats.json').read_text())
html_path = (Path('dist/ruinfall.html')).resolve()
seed = stats['seed']

# All 12 biomes + Spawn + Elevated Overview + Bridge = 15 balanced frames
shots = [
    ("spawn_ruin", "Spawn: Overgrown Meadow, Road & Ruin", None, None, None, 0.0, 0.05),
    ("overview", "Elevated Overview (Ruin, Road & Biomes)", 128.0, 148.0, 34.0, 0.28, -0.44),
]
biome_order = [
    ('temperate_forest', 'Temperate Forest'),
    ('boreal_taiga', 'Boreal Taiga'),
    ('meadow_plains', 'Overgrown Meadow'),
    ('highland_moor', 'Highland Moor'),
    ('badlands_scrub', 'Badlands Canyonlands'),
    ('ash_barrens', 'Ash Barrens & Snags'),
    ('alpine_scree', 'Alpine Scree'),
    ('snow_peaks', 'Snow Peaks'),
    ('river_channel', 'River & Riparian Bank'),
    ('coastal_beach', 'Coastal Beach & Water'),
    ('marsh_wetland', 'Saltmarsh Wetland'),
    ('deep_water', 'Submerged Basin & Sea'),
]
for key, label in biome_order:
    a = stats['biomeAnchors'].get(key)
    if a:
        eye_y = max(stats['seaLevelVox'] * 0.1 + 4.2, a['h'] * 0.1 + 4.8)
        if key in ('coastal_beach', 'river_channel', 'marsh_wetland'):
            eye_y = max(stats['seaLevelVox'] * 0.1 + 3.4, a['h'] * 0.1 + 2.6)
        pitch = -0.20
        yaw = 0.65
        if key == 'snow_peaks':
            eye_y = a['h'] * 0.1 + 3.2
            pitch = -0.04
        if key == 'meadow_plains':
            eye_y = a['h'] * 0.1 + 7.2
            pitch = -0.18
            yaw = 0.18
        if key == 'badlands_scrub':
            eye_y = a['h'] * 0.1 + 6.2
            pitch = -0.14
            yaw = 0.92
        if key == 'coastal_beach':
            eye_y = stats['seaLevelVox'] * 0.1 + 2.8
            pitch = -0.12
            yaw = 1.65
        if key == 'deep_water':
            eye_y = stats['seaLevelVox'] * 0.1 + 4.0
            pitch = -0.09
            yaw = a.get('lookYaw', -0.35)
        if key == 'river_channel':
            eye_y = max(stats['seaLevelVox'] * 0.1 + 3.2, a['h'] * 0.1 + 3.4)
            pitch = -0.12
            yaw = a.get('lookYaw', 0.65)
        shots.append((f"biome_{key}", f"{label} ({a['elevM']:+.1f} m)", a['xM'], a['zM'], eye_y, yaw, pitch))

ba = stats.get('bridgeAnchor')
if ba:
    shots.append(("highway_bridge", f"Highway Concrete River Bridge ({ba['xM']}, {ba['zM']} m)", ba['xM'] + 4.5, ba['zM'] + 15.5, stats['seaLevelVox'] * 0.1 + 6.2, 0.28, -0.22))

print(f"Capturing {len(shots)} WebGL 3D views from {html_path} ...", flush=True)
captured = []
errors = []

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, args=[
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--ignore-gpu-blocklist',
    ])
    page = browser.new_page(viewport={'width': 960, 'height': 540})
    page.on('console', lambda msg: errors.append(f"CONSOLE {msg.type}: {msg.text}") if msg.type == 'error' else None)
    page.on('pageerror', lambda err: errors.append(f"PAGEERROR: {err}"))
    page.goto(f"file://{html_path}?seed={seed}")
    page.wait_for_function("() => !!window.game", timeout=20000)

    # Clean unobstructed capture mode + brisk 200 m view distance for headless rendering
    page.evaluate("""() => {
      if (window.game.setCaptureMode) window.game.setCaptureMode(true);
      if (window.game.setView) window.game.setView(200);
    }""")

    for slug, title, xM, zM, yM, yaw, pitch in shots:
        if xM is None:
            page.evaluate(f"""() => {{
              window.game.teleport(128.0, 139.2, undefined, {yaw}, {pitch}, true);
              window.game.forceBuildAll();
            }}""")
        else:
            page.evaluate(f"""() => {{
              window.game.teleport({xM}, {zM}, {yM}, {yaw}, {pitch}, true);
              window.game.forceBuildAll();
            }}""")
        page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
        out_file = OUT / f"view_{slug}.png"
        page.screenshot(path=str(out_file), timeout=90000)
        st = page.evaluate("() => window.game.stats()")
        caption = f"{title}   |   {(st['tris']/1000):.0f}k tris · {st['meshMB']:.1f} MB · {st['calls']} draws"
        print(f"  {slug}: {st['loaded']} tiles, {st['meshMB']:.1f} MB, {(st['tris']/1000):.0f}k tris", flush=True)
        captured.append((out_file, caption))

    browser.close()

cols = 2
rows = math.ceil(len(captured) / cols)
tw, th = 560, 315
pad = 14
grid = Image.new('RGB', (cols * tw + (cols + 1) * pad, rows * (th + 26) + (rows + 1) * pad + 42), (20, 22, 24))
gd = ImageDraw.Draw(grid)
try:
    fh = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf', 17)
    ft = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf', 11)
except Exception:
    fh = ft = ImageFont.load_default()
gd.text((pad, 11), f"RUINFALL — IN-GAME 3D WEBGL BIOME VIEWS ({len(captured)} VIEWS, Seed {seed})", fill=(232, 228, 218), font=fh)

for i, (fp, caption) in enumerate(captured):
    c, r = i % cols, i // cols
    x = pad + c * (tw + pad)
    y = 44 + pad + r * (th + 26 + pad)
    im = Image.open(fp).convert('RGB').resize((tw, th), Image.LANCZOS)
    grid.paste(im, (x, y + 20))
    gd.rectangle([x, y + 20, x + tw, y + 20 + th], outline=(62, 68, 76))
    gd.text((x + 4, y + 3), caption, fill=(224, 220, 210), font=ft)

grid.save(OUT / 'views_grid.png', optimize=True)
print(f"Wrote atlas/views_grid.png ({len(captured)} views, {len(errors)} JS/WebGL errors)", flush=True)
for e in errors[:10]:
    print("  ERR:", e, flush=True)
