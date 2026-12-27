import * as THREE from 'three';
import { World, fillTile, VOXEL, LEVELS, RUIN } from './world.js';
import { mesh } from './mesher.js';
import { moveBody, raycast, HEIGHT } from './physics.js';
import { selectTiles, swappable, overlaps, span } from './lod.js';

const $ = id => document.getElementById(id);
const seed = Number(new URLSearchParams(location.search).get('seed')) || 1 + Math.floor(Math.random() * 1e6);
const world = new World(seed);
let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true, powerPreference: 'high-performance' }); }
catch (e) { $('load').textContent = 'This browser could not start WebGL 2. Open the page in Chrome.'; throw e; }
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene();
const SKY = new THREE.Color(0x8e918c);
scene.background = SKY;
const camera = new THREE.PerspectiveCamera(72, 1, 0.05, 900);
camera.rotation.order = 'YXZ';

const material = new THREE.ShaderMaterial({
  vertexColors: true,
  uniforms: { sky: { value: SKY }, far: { value: 400 }, fade: { value: 1 } },
  vertexShader: `varying vec3 vC, vN, vW; varying float vD;
    void main(){ vC = color; vN = normal;
      vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz;
      vec4 v = viewMatrix * w; vD = length(v.xyz); gl_Position = projectionMatrix * v; }`,
  fragmentShader: `precision highp float; uniform vec3 sky; uniform float far, fade; varying vec3 vC, vN, vW; varying float vD;
    void main(){
      // cross-dissolve between detail levels: the new tile fills exactly the pixels the old one gives up
      float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      if (fade >= 0.0 ? dither >= fade : dither < -fade) discard;
      vec3 n = normalize(vN);
      vec3 cell = floor(vW / ${VOXEL.toFixed(2)} - n * 0.5);
      float h = fract(sin(dot(mod(cell, 289.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
      float tint = 1.0 + (h - 0.5) * 0.22 * (1.0 - smoothstep(14.0, 40.0, vD));
      float sun = max(dot(n, normalize(vec3(0.45, 0.8, 0.3))), 0.0);
      vec3 light = mix(vec3(0.34, 0.31, 0.29), vec3(0.55, 0.6, 0.66), n.y * 0.5 + 0.5) + vec3(1.0, 0.92, 0.78) * sun * 0.75;
      vec3 c = vC * tint * light;
      gl_FragColor = vec4(mix(c, sky, smoothstep(far * 0.55, far, vD)), 1.0);
    }`
});

// ---- tiles ----
const tiles = new Map(), pending = new Map();
let want = [], wantByKey = new Map(), meshBytes = 0, nextId = 0, view = 400, buildError = '', dirty = false;
const FADE = 0.45;

function place(t, m) {
  drop(t.key);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(m.normals, 3, true));
  g.setAttribute('color', new THREE.BufferAttribute(m.colors, 3, true));
  g.setIndex(new THREE.BufferAttribute(m.indices, 1));
  g.computeBoundingSphere();
  const s = LEVELS[t.L].s * VOXEL, w = span(t.L) * VOXEL, obj = new THREE.Mesh(g, material);
  obj.scale.setScalar(s);
  obj.position.set(t.tx * w, m.y0 * s, t.tz * w);
  obj.matrixAutoUpdate = false; obj.updateMatrix();
  const bytes = m.positions.byteLength + m.normals.byteLength + m.colors.byteLength + m.indices.byteLength;
  meshBytes += bytes;
  const tile = { ...t, obj, bytes, shown: false, born: 0, dying: 0 };
  obj.visible = false;
  obj.onBeforeRender = () => {
    const now = performance.now() / 1000;
    material.uniforms.fade.value = tile.dying ? -Math.min(0.999, (now - tile.dying) / FADE) - 0.0001
      : Math.min(1, (now - tile.born) / FADE + 0.0001);
    material.uniformsNeedUpdate = true;
  };
  scene.add(obj);
  tiles.set(t.key, tile);
}
function drop(key) {
  const t = tiles.get(key);
  if (!t) return;
  scene.remove(t.obj); t.obj.geometry.dispose(); meshBytes -= t.bytes; tiles.delete(key);
}
function sweep() {
  dirty = false;
  const now = performance.now() / 1000;
  const old = [];
  for (const t of [...tiles.values()]) {
    if (wantByKey.has(t.key)) { if (t.dying) { t.dying = 0; t.born = 0; } continue; }
    if (t.dying) continue;
    if (!t.shown) drop(t.key); // never appeared, so nothing to dissolve
    else old.push(t);
  }
  const leaving = swappable(old, want, new Set(tiles.keys()));
  for (const t of old) if (leaving.has(t.key)) t.dying = now;
  const staying = old.filter(t => !t.dying);
  for (const t of tiles.values()) {
    if (t.shown || !wantByKey.has(t.key) || staying.some(o => overlaps(o, t))) continue;
    t.shown = t.obj.visible = true;
    t.born = now;
  }
}
function expire() {
  const now = performance.now() / 1000;
  for (const t of [...tiles.values()]) if (t.dying && now - t.dying >= FADE) drop(t.key);
}
function buildNow(t) {
  const before = tiles.get(t.key);
  const d = fillTile(world, t.L, t.tx, t.tz);
  place(t, { ...mesh(d), y0: d.y0 });
  if (before?.shown) { const n = tiles.get(t.key); n.shown = n.obj.visible = true; } // a broken wall changes at once
  dirty = true;
}

const workers = [];
try {
  const url = URL.createObjectURL(new Blob([__WORKER__], { type: 'text/javascript' }));
  for (let i = 0; i < Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 2)); i++) {
    const w = new Worker(url);
    w.job = null;
    w.onmessage = ({ data }) => {
      const job = w.job; w.job = null;
      if (job && data.id === job.id && pending.get(job.t.key) === job.id) {
        pending.delete(job.t.key);
        if (wantByKey.has(job.t.key)) { place(job.t, data); dirty = true; }
      }
      pump();
    };
    w.onerror = e => { buildError = 'worker failed, building on main thread'; workers.splice(0).forEach(x => x.terminate()); pending.clear(); e.preventDefault(); };
    workers.push(w);
  }
} catch { buildError = 'no workers, building on main thread'; }

function pump() {
  const todo = want.filter(t => !tiles.has(t.key) && !pending.has(t.key));
  if (!workers.length) { if (todo.length) buildNow(todo[0]); return; }
  for (const w of workers) {
    if (w.job) continue;
    const t = todo.shift();
    if (!t) return;
    const id = ++nextId;
    pending.set(t.key, id);
    w.job = { id, t };
    w.postMessage({ id, seed, L: t.L, tx: t.tx, tz: t.tz, edits: world.editsFor(t.L, t.tx, t.tz) });
  }
}
function refresh() {
  want = selectTiles(body.pos[0], body.pos[2], view).sort((a, b) => a.dist - b.dist);
  wantByKey = new Map(want.map(t => [t.key, t]));
  material.uniforms.far.value = view;
  dirty = true; pump();
}

// ---- player ----
const spawnX = RUIN.x0 + 60, spawnZ = RUIN.z1 + 75;
const body = { pos: [spawnX * VOXEL, RUIN.base * VOXEL + 0.05, spawnZ * VOXEL], vy: 0, grounded: false };
let yaw = 0, pitch = 0.02, jumping = false, breaking = false, cool = 0;
const stick = { id: null, x0: 0, y0: 0, x: 0, y: 0 }, look = { id: null, x: 0, y: 0 }, keys = {};
const turn = (dx, dy) => { yaw -= dx * 0.005; pitch = Math.max(-1.5, Math.min(1.5, pitch - dy * 0.005)); };

const cv = $('view');
cv.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse') {
    if (document.pointerLockElement === cv) breaking = true; else cv.requestPointerLock?.()?.catch?.(() => {});
    look.id = e.pointerId; look.x = e.clientX; look.y = e.clientY;
    return;
  }
  cv.setPointerCapture(e.pointerId);
  if (e.clientX < innerWidth * 0.45 && stick.id === null) {
    Object.assign(stick, { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: 0, y: 0 });
    Object.assign($('stick').style, { display: 'block', left: e.clientX + 'px', top: e.clientY + 'px' });
  } else if (look.id === null) Object.assign(look, { id: e.pointerId, x: e.clientX, y: e.clientY });
});
cv.addEventListener('pointermove', e => {
  if (document.pointerLockElement === cv) return turn(e.movementX * 0.5, e.movementY * 0.5);
  if (e.pointerId === stick.id) {
    let x = (e.clientX - stick.x0) / 50, y = (e.clientY - stick.y0) / 50;
    const n = Math.max(1, Math.hypot(x, y));
    stick.x = x / n; stick.y = y / n;
    $('knob').style.transform = `translate(${stick.x * 40}px, ${stick.y * 40}px)`;
  } else if (e.pointerId === look.id) { turn(e.clientX - look.x, e.clientY - look.y); look.x = e.clientX; look.y = e.clientY; }
});
const release = e => {
  if (e.pointerType === 'mouse') breaking = false;
  if (e.pointerId === stick.id) { stick.id = null; stick.x = stick.y = 0; $('stick').style.display = 'none'; $('knob').style.transform = ''; }
  if (e.pointerId === look.id) look.id = null;
};
cv.addEventListener('pointerup', release);
cv.addEventListener('pointercancel', release);
const hold = (el, set) => {
  el.addEventListener('pointerdown', e => { e.preventDefault(); el.setPointerCapture(e.pointerId); set(true); });
  for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(n, () => set(false));
};
hold($('break'), v => (breaking = v));
hold($('jump'), v => (jumping = v));
$('view-distance').onclick = () => { view = view === 400 ? 600 : view === 600 ? 250 : 400; $('view-distance').textContent = `View ${view} m`; refresh(); };
addEventListener('keydown', e => (keys[e.code] = true));
addEventListener('keyup', e => (keys[e.code] = false));
addEventListener('blur', () => { for (const k in keys) keys[k] = false; breaking = jumping = false; });

const eye = () => [body.pos[0], body.pos[1] + HEIGHT - 0.1, body.pos[2]];
function smash() {
  const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).toArray();
  const hit = raycast(world, eye(), dir, 4);
  if (!hit) return false;
  const [x, y, z] = hit.voxel;
  for (const k of world.carve(x, y, z, 4)) {
    const key = '0:' + k, [tx, tz] = k.split(',').map(Number);
    pending.delete(key); // a result still in flight is now stale
    if (tiles.has(key) || wantByKey.has(key)) buildNow({ key, L: 0, tx, tz, dist: 0 });
  }
  return true;
}

function step(dt) {
  let f = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0) - stick.y, r = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0) + stick.x;
  const n = Math.max(1, Math.hypot(f, r)); f /= n; r /= n;
  const speed = keys.ShiftLeft ? 6 : 3.5, sin = Math.sin(yaw), cos = Math.cos(yaw);
  if ((jumping || keys.Space) && body.grounded) { body.vy = 4.6; body.grounded = false; }
  moveBody(world, body, (-sin * f + cos * r) * speed, (-cos * f - sin * r) * speed, dt);
}

function resize() { renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); }
addEventListener('resize', resize);
resize(); refresh();

let last = performance.now(), acc = 0, frames = 0, worst = 0, since = 0, sinceRefresh = 0, carveMs = 0;
renderer.setAnimationLoop(now => {
  const raw = Math.max(0, (now - last) / 1000); last = now;
  const dt = Math.min(raw, 0.1);
  const ready = tiles.get(`0:${Math.floor(body.pos[0] / 3.2)},${Math.floor(body.pos[2] / 3.2)}`)?.shown;
  if (ready) { $('load').hidden = true; acc += dt; }
  while (acc >= 1 / 60) { step(1 / 60); acc -= 1 / 60; }
  camera.position.set(...eye());
  camera.rotation.set(pitch, yaw, 0);
  cool -= dt;
  if (breaking && cool <= 0) { const t = performance.now(); if (smash()) carveMs = performance.now() - t; cool = 0.25; }
  if ((sinceRefresh += dt) > 0.3) { sinceRefresh = 0; refresh(); } else if (!workers.length) pump();
  expire();
  if (dirty) sweep();
  renderer.render(scene, camera);
  frames++; since += raw; worst = Math.max(worst, raw);
  if (since >= 0.5) {
    const heap = performance.memory ? ` · JS ${(performance.memory.usedJSHeapSize / 1048576).toFixed(0)} MB` : '';
    const loading = want.filter(t => !tiles.has(t.key)).length;
    $('hud').textContent = `${(frames / since).toFixed(0)} FPS · worst ${(worst * 1000).toFixed(0)} ms\n` +
      `${(renderer.info.render.triangles / 1000).toFixed(0)}k triangles · ${renderer.info.render.calls} draws\n` +
      `meshes ${(meshBytes / 1048576).toFixed(0)} MB${heap}\nloading ${loading} · last break ${carveMs.toFixed(0)} ms\n` +
      `at ${body.pos[0].toFixed(0)}, ${body.pos[2].toFixed(0)} · seed ${seed}` +
      (buildError ? `\n${buildError}` : '');
    frames = 0; since = 0; worst = 0;
  }
});
cv.addEventListener('webglcontextlost', () => { $('load').hidden = false; $('load').textContent = 'The phone ran out of graphics memory. Reload, then lower Detail.'; });
window.game = { body, world, tiles, smash, look: (y, p) => { yaw = y; pitch = p; } };
