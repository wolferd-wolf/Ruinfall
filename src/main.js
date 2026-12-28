import * as THREE from 'three';
import { World, fillTile, VOXEL, LEVELS, RUIN, SEA, MAX_Y, BIOME_BY_ID } from './world.js';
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

const SUN_DIR = new THREE.Vector3(0.72, 0.44, 0.54).normalize();
const HORIZON_COL = new THREE.Color(0xa6adae);
const ZENITH_COL = new THREE.Color(0x4b5e72);
const FOG_COL = new THREE.Color(0x98a2a6);
scene.background = HORIZON_COL;

const camera = new THREE.PerspectiveCamera(68, 1, 0.05, 1100);
camera.rotation.order = 'YXZ';

// ---- real-time 1024x1024 orthographic directional shadow map (trees, boulders, ruin & bridges!) ----
const SHADOW_SIZE = 1024;
const SHADOW_HALF = 58; // crisp 116 m x 116 m shadow coverage centered on player
const shadowDepthTex = new THREE.DepthTexture(SHADOW_SIZE, SHADOW_SIZE);
shadowDepthTex.type = THREE.UnsignedIntType;
const shadowTarget = new THREE.WebGLRenderTarget(SHADOW_SIZE, SHADOW_SIZE, {
  minFilter: THREE.NearestFilter,
  magFilter: THREE.NearestFilter,
  format: THREE.RGBAFormat,
  depthTexture: shadowDepthTex,
});
const shadowMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.BasicDepthPacking });
const shadowCam = new THREE.OrthographicCamera(-SHADOW_HALF, SHADOW_HALF, SHADOW_HALF, -SHADOW_HALF, 5, 280);
const shadowMatrix = new THREE.Matrix4();
const shadowBiasMat = new THREE.Matrix4().set(
  0.5, 0, 0, 0.5,
  0, 0.5, 0, 0.5,
  0, 0, 0.5, 0.5,
  0, 0, 0, 1
);

function updateShadowMap(cx, cy, cz) {
  // Texel-snap shadow origin to eliminate swimming shimmer while moving
  const texM = (SHADOW_HALF * 2) / SHADOW_SIZE;
  const sx = Math.floor(cx / texM) * texM;
  const sz = Math.floor(cz / texM) * texM;
  const sy = Math.max(SEA * VOXEL + 6, cy);
  shadowCam.position.set(sx + SUN_DIR.x * 130, sy + SUN_DIR.y * 130, sz + SUN_DIR.z * 130);
  shadowCam.lookAt(sx, sy, sz);
  shadowCam.updateMatrixWorld(true);
  shadowCam.updateProjectionMatrix();
  shadowMatrix.multiplyMatrices(shadowBiasMat, shadowCam.projectionMatrix).multiply(shadowCam.matrixWorldInverse);

  const prevVis = waterPlane.visible;
  const prevSky = skyDome.visible;
  const prevOverride = scene.overrideMaterial;
  const prevTarget = renderer.getRenderTarget();

  waterPlane.visible = false;
  skyDome.visible = false;
  scene.overrideMaterial = shadowMat;
  renderer.setRenderTarget(shadowTarget);
  renderer.clear(true, true, false);
  renderer.render(scene, shadowCam);

  scene.overrideMaterial = prevOverride;
  renderer.setRenderTarget(prevTarget);
  waterPlane.visible = prevVis;
  skyDome.visible = prevSky;
}

// ---- portable 384x384 RGBA8 height + raymarched mountain shadow map (~0.9 m/texel!) ----
const MAP_N = 384;
const mapData = new Uint8Array(MAP_N * MAP_N * 4);
const envTex = new THREE.DataTexture(mapData, MAP_N, MAP_N, THREE.RGBAFormat, THREE.UnsignedByteType);
envTex.minFilter = THREE.NearestFilter;
envTex.magFilter = THREE.NearestFilter;
envTex.wrapS = THREE.ClampToEdgeWrapping;
envTex.wrapT = THREE.ClampToEdgeWrapping;
envTex.needsUpdate = true;

const bakedOrigin = new THREE.Vector2(1e9, 1e9);
let bakedSpanM = 360;

function bakeEnvMap(cx, cz, spanM) {
  bakedOrigin.set(cx, cz);
  bakedSpanM = spanM;

  const hs = new Float32Array(MAP_N * MAP_N);
  const stepM = spanM / MAP_N;
  for (let j = 0; j < MAP_N; j++) {
    const wz = cz + ((j + 0.5) / MAP_N - 0.5) * spanM;
    const vz = Math.round(wz / VOXEL);
    for (let i = 0; i < MAP_N; i++) {
      const wx = cx + ((i + 0.5) / MAP_N - 0.5) * spanM;
      const vx = Math.round(wx / VOXEL);
      hs[j * MAP_N + i] = world.height(vx, vz);
    }
  }

  const hLen = Math.max(0.01, Math.hypot(SUN_DIR.x, SUN_DIR.z));
  const rxStep = SUN_DIR.x / hLen, rzStep = SUN_DIR.z / hLen;
  const sunSlopePerM = SUN_DIR.y / hLen / VOXEL;

  for (let j = 0; j < MAP_N; j++) {
    for (let i = 0; i < MAP_N; i++) {
      const idx = j * MAP_N + i;
      const h0 = hs[idx];
      const hInt = Math.round(Math.max(0, Math.min(1, h0 / MAX_Y)) * 65535);

      let maxAngle = -99;
      const distSteps = [1.5, 3.2, 6, 10, 16, 24, 34, 46, 62, 80, 100, 120];
      for (let st = 0; st < distSteps.length; st++) {
        const distM = distSteps[st];
        const si = Math.round(i + rxStep * (distM / stepM));
        const sj = Math.round(j + rzStep * (distM / stepM));
        if (si < 0 || sj < 0 || si >= MAP_N || sj >= MAP_N) break;
        const ang = (hs[sj * MAP_N + si] - h0) / distM;
        if (ang > maxAngle) maxAngle = ang;
      }
      const shadowDiff = maxAngle - sunSlopePerM;
      const sunVis = shadowDiff <= -0.35 ? 1 : shadowDiff >= 0.45 ? 0 : 1 - (shadowDiff + 0.35) / 0.80;

      const il = Math.max(0, i - 2), ir = Math.min(MAP_N - 1, i + 2);
      const jl = Math.max(0, j - 2), jr = Math.min(MAP_N - 1, j + 2);
      const avg = (hs[j * MAP_N + il] + hs[j * MAP_N + ir] + hs[jl * MAP_N + i] + hs[jr * MAP_N + i]) * 0.25;
      const cavity = Math.max(0.60, Math.min(1.0, 1.0 - (avg - h0) / 38));

      const o = idx * 4;
      mapData[o] = (hInt >> 8) & 255;
      mapData[o + 1] = hInt & 255;
      mapData[o + 2] = Math.round(Math.max(0, Math.min(1, sunVis)) * 255);
      mapData[o + 3] = Math.round(cavity * 255);
    }
  }
  envTex.needsUpdate = true;

  material.uniforms.mapOrigin.value.copy(bakedOrigin);
  material.uniforms.mapSpan.value = bakedSpanM;
  waterMat.uniforms.mapOrigin.value.copy(bakedOrigin);
  waterMat.uniforms.mapSpan.value = bakedSpanM;
}

const COMMON_GLSL = `
  vec3 toLinear(vec3 srgb) { return pow(max(srgb, 0.0), vec3(2.2)); }
  vec3 toSRGB(vec3 lin) { return pow(max(lin, 0.0), vec3(1.0 / 2.2)); }
  vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
  vec3 fogTint(vec3 skyLin, vec3 viewDir, vec3 sunDir) {
    float s = pow(max(dot(viewDir, sunDir), 0.0), 4.5);
    return mix(skyLin, vec3(0.62, 0.52, 0.40), s * 0.28);
  }
  float envFogAmt(float vD, float far, float worldY, float seaY) {
    float valleyMist = exp(-max(0.0, worldY - seaY) * 0.065) * smoothstep(58.0, far * 1.05, vD) * 0.16;
    return clamp(smoothstep(far * 0.48, far * 1.15, vD) + valleyMist, 0.0, 1.0);
  }
  vec3 sampleEnv(sampler2D tex, vec2 uv) {
    float N = ${MAP_N.toFixed(1)};
    vec2 p = clamp(uv, 0.0, 1.0) * N - 0.5;
    vec2 i0 = floor(p);
    vec2 f = clamp(p - i0, 0.0, 1.0);
    vec2 c00 = (clamp(i0, 0.0, N - 1.0) + 0.5) / N;
    vec2 c10 = (clamp(i0 + vec2(1.0, 0.0), 0.0, N - 1.0) + 0.5) / N;
    vec2 c01 = (clamp(i0 + vec2(0.0, 1.0), 0.0, N - 1.0) + 0.5) / N;
    vec2 c11 = (clamp(i0 + vec2(1.0, 1.0), 0.0, N - 1.0) + 0.5) / N;
    vec4 t00 = texture2D(tex, c00), t10 = texture2D(tex, c10), t01 = texture2D(tex, c01), t11 = texture2D(tex, c11);
    float sScale = ${(MAX_Y * VOXEL).toFixed(2)} / 65535.0;
    float h00 = (t00.r * 255.0 * 256.0 + t00.g * 255.0) * sScale;
    float h10 = (t10.r * 255.0 * 256.0 + t10.g * 255.0) * sScale;
    float h01 = (t01.r * 255.0 * 256.0 + t01.g * 255.0) * sScale;
    float h11 = (t11.r * 255.0 * 256.0 + t11.g * 255.0) * sScale;
    float h = mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y);
    vec2 sa = mix(mix(t00.ba, t10.ba, f.x), mix(t01.ba, t11.ba, f.x), f.y);
    return vec3(h, sa.x, sa.y);
  }
  float sampleShadowPCF(sampler2D sMap, vec3 sc, float bias) {
    if (sc.x <= 0.005 || sc.x >= 0.995 || sc.y <= 0.005 || sc.y >= 0.995 || sc.z >= 0.999) return 1.0;
    float t = 1.0 / ${SHADOW_SIZE.toFixed(1)};
    float vis = 0.0;
    for (int dx = -1; dx <= 1; dx++) {
      for (int dy = -1; dy <= 1; dy++) {
        float d = texture2D(sMap, sc.xy + vec2(float(dx), float(dy)) * t).r;
        vis += (sc.z - bias <= d) ? 1.0 : 0.0;
      }
    }
    return vis / 9.0;
  }
`;

// ---- layered 4-octave fBM overcast sky dome with soft hazy sun veil ----
const skyGeo = new THREE.SphereGeometry(950, 32, 16);
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  uniforms: {
    sunDir: { value: SUN_DIR },
    fogCol: { value: FOG_COL },
    zenith: { value: ZENITH_COL },
  },
  vertexShader: `varying vec3 vDir;
    void main() {
      vDir = normalize(position);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: `precision highp float;
    uniform vec3 sunDir, fogCol, zenith;
    varying vec3 vDir;
    ${COMMON_GLSL}
    float hash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float vnoise(vec2 p) {
      vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
    }
    float fbmCloud(vec2 p) {
      float sum = 0.0, amp = 0.5;
      mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
      for (int i = 0; i < 4; i++) {
        sum += vnoise(p) * amp;
        p = rot * p * 2.08 + vec2(1.7, -2.3);
        amp *= 0.5;
      }
      return sum;
    }
    void main() {
      vec3 d = normalize(vDir);
      float h = clamp(d.y, 0.0, 1.0);
      vec3 horizonCol = fogTint(toLinear(fogCol), d, sunDir);
      vec3 col = mix(horizonCol, toLinear(zenith), pow(h, 0.52));
      float sunAmt = max(dot(d, sunDir), 0.0);
      // Layered stratus/cirrus clouds with delicate sunlit silver-gold rims
      vec2 uv = d.xz / (h + 0.14);
      float c = fbmCloud(uv * 1.45);
      float wisps = fbmCloud(uv * 3.8 + vec2(4.2, -1.9));
      float density = smoothstep(0.06, 0.34, h) * smoothstep(0.36, 0.84, c * 0.72 + wisps * 0.28);
      // Soft overcast sun veiled behind thick stratus clouds (no hard white circle)
      float sunGlow = pow(sunAmt, 6.0) * 0.18 + pow(sunAmt, 42.0) * 0.24;
      float sunDisc = smoothstep(0.9978, 0.9996, sunAmt) * (1.0 - density * 0.78) * 0.36;
      col += vec3(0.76, 0.62, 0.44) * sunGlow * (1.0 - h * 0.42);
      col += vec3(1.12, 0.98, 0.80) * sunDisc;
      vec3 cloudBase = mix(vec3(0.26, 0.29, 0.34), vec3(0.58, 0.54, 0.48), pow(sunAmt, 3.0) * 0.74 + (1.0 - c) * 0.22);
      // Lift cloud undersides gently into misty horizon haze
      cloudBase = mix(horizonCol, cloudBase, smoothstep(0.02, 0.32, h));
      col = mix(col, cloudBase, density * 0.64);
      col = mix(horizonCol, col, smoothstep(0.0, 0.24, h));
      gl_FragColor = vec4(toSRGB(aces(col)), 1.0);
    }`,
});
const skyDome = new THREE.Mesh(skyGeo, skyMat);
skyDome.frustumCulled = false;
scene.add(skyDome);

// ---- upgraded voxel terrain shader (real PCF shadows + soft rolling hill shading!) ----
const material = new THREE.ShaderMaterial({
  vertexColors: true,
  uniforms: {
    sky: { value: FOG_COL },
    sunDir: { value: SUN_DIR },
    far: { value: 400 },
    fade: { value: 1 },
    seaY: { value: SEA * VOXEL },
    envMap: { value: envTex },
    shadowMap: { value: shadowDepthTex },
    shadowMat: { value: shadowMatrix },
    mapOrigin: { value: new THREE.Vector2(0, 0) },
    mapSpan: { value: 360 },
  },
  vertexShader: `uniform mat4 shadowMat;
    attribute float aAO;
    varying vec3 vC, vN, vW; varying float vD, vAO; varying vec3 vSC;
    void main() {
      vC = color;
      vAO = aAO;
      vN = normal;
      vec4 w = modelMatrix * vec4(position, 1.0);
      vW = w.xyz;
      vec4 sc = shadowMat * w;
      vSC = sc.xyz / sc.w;
      vec4 v = viewMatrix * w;
      vD = length(v.xyz);
      gl_Position = projectionMatrix * v;
    }`,
  fragmentShader: `precision highp float;
    uniform vec3 sky, sunDir;
    uniform float far, fade, seaY, mapSpan;
    uniform vec2 mapOrigin;
    uniform sampler2D envMap, shadowMap;
    varying vec3 vC, vN, vW, vSC;
    varying float vD, vAO;
    ${COMMON_GLSL}
    float hash31(vec3 p) { return fract(sin(dot(mod(p, 289.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
    float hash21(vec2 p) { return fract(sin(dot(mod(p, 289.0), vec2(127.1, 311.7))) * 43758.5453); }
    // Smoothly interpolated 2D value noise (ZERO faint square floor() grid tiles!)
    float vnoise2(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
        mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
        f.y
      );
    }
    void main() {
      if (fade < 0.999) {
        float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        if (fade >= 0.0 ? dither >= fade : dither < -fade) discard;
      }
      vec3 n = normalize(vN);
      vec3 baseLin = toLinear(vC);

      vec2 envUV = (vW.xz - mapOrigin) / mapSpan + 0.5;
      vec3 env = sampleEnv(envMap, envUV);
      float farShadow = mix(0.46, 1.0, env.y);
      float valleyAO = mix(0.82, 1.0, env.z);

      // Smooth continuous macro terrain normal from 384x384 envMap finite differences
      float eUV = 1.5 / ${MAP_N.toFixed(1)};
      float hL = sampleEnv(envMap, envUV - vec2(eUV, 0.0)).x;
      float hR = sampleEnv(envMap, envUV + vec2(eUV, 0.0)).x;
      float hD = sampleEnv(envMap, envUV - vec2(0.0, eUV)).x;
      float hU = sampleEnv(envMap, envUV + vec2(0.0, eUV)).x;
      float stepM = eUV * mapSpan * 2.0;
      vec3 nMacro = normalize(vec3(hL - hR, stepM, hD - hU));
      float nearGround = 1.0 - smoothstep(0.45, 1.35, abs(vW.y - env.x));
      // Harmonize macro normal smoothing with 10 cm voxel color edges (chiseled rock, tactile hills)
      float slopeSmooth = mix(0.58, 0.82, smoothstep(0.32, 0.78, nMacro.y));
      float cliffSoft = mix(smoothstep(0.12, 0.45, nMacro.y), 1.0, smoothstep(6.0, 22.0, vD));
      vec3 baseN = normalize(mix(n, nMacro, nearGround * mix(slopeSmooth, 0.90, smoothstep(14.0, 38.0, vD)) * cliffSoft));

      // Split AO: deep grounded contact AO on ruins/windows/trees/boulders, whisper-soft AO on ground slopes!
      float aoGroundMask = nearGround * smoothstep(0.32, 0.75, nMacro.y);
      float aoEff = mix(vAO, mix(0.96, 1.0, vAO), aoGroundMask);

      // Triplanar blend weights (eliminates vertical curtain smearing on steep cliffs!)
      vec3 tw = pow(abs(nMacro), vec3(4.0));
      tw /= max(tw.x + tw.y + tw.z, 0.001);

      // Detect material characteristics cheaply from sRGB vertex color
      float lum = dot(vC, vec3(0.299, 0.587, 0.114));
      float isSnow = smoothstep(0.68, 0.80, lum);
      float isGreen = smoothstep(0.02, 0.08, vC.g - max(vC.r, vC.b) * 0.82) * (1.0 - isSnow);
      float isRock = smoothstep(0.15, 0.55, 1.0 - nMacro.y) * nearGround;
      float isLowChroma = 1.0 - smoothstep(0.04, 0.14, max(vC.r, max(vC.g, vC.b)) - min(vC.r, min(vC.g, vC.b)));
      float rockMask = clamp(isRock + isLowChroma * (1.0 - isSnow) * 0.65 * nearGround, 0.0, 1.0);
      // Smooth continuous shoreline dampness gradient (kills jagged wet_sand stair-step contour!)
      float wetNoise = (vnoise2(vW.xz * 0.85) - 0.5) * 0.22;
      float wet = 1.0 - smoothstep(seaY - 0.08, seaY + 0.62, vW.y + wetNoise);

      // Multi-scale triplanar procedural grain (zero vertical smearing on cliffs & rich tactile ground!)
      vec3 cell = floor(vW / ${VOXEL.toFixed(2)} - n * 0.5);
      float microProp = (hash31(cell) - 0.5) * 0.12;
      float nearFade = 1.0 - smoothstep(14.0, 80.0, vD);
      float nXZ_f = vnoise2(vW.xz * 7.2), nXY_f = vnoise2(vW.xy * 7.2), nZY_f = vnoise2(vW.zy * 7.2);
      float fineTri = nZY_f * tw.x + nXZ_f * tw.y + nXY_f * tw.z;
      float nXZ_m = vnoise2(vW.xz * 1.85 + vec2(3.7, -1.9));
      float nXY_m = vnoise2(vW.xy * 1.85 + vec2(-2.1, 4.3));
      float nZY_m = vnoise2(vW.zy * 1.85 + vec2(5.2, -0.8));
      float midTri = nZY_m * tw.x + nXZ_m * tw.y + nXY_m * tw.z;
      float macroVar = vnoise2(vW.xz * 0.11 + vec2(5.1, -2.7));
      // Subtle triplanar sedimentary/fracture rock contrast (zero stretched vertical streaks!)
      float rockFine = (fineTri - 0.5) * 0.24;
      float rockMed = (vnoise2(vec2(vW.x + vW.z, vW.y * 0.85) * 0.62) - 0.5) * 0.18;
      float rockTex = rockFine + rockMed;
      float grassTex = (fineTri * 0.58 + midTri * 0.42 - 0.5) * 0.28;
      float microGround = mix(grassTex, rockTex, rockMask) * nearFade + (midTri - 0.5) * 0.16 * (1.0 - smoothstep(45.0, 185.0, vD));
      float micro = mix(microProp * (1.0 - smoothstep(16.0, 58.0, vD)), microGround, nearGround);
      float macro = (macroVar - 0.5) * 0.15;
      float cloud = sin(vW.x * 0.011 + vW.z * 0.007) * cos(vW.z * 0.013 - vW.x * 0.005);
      float cloudShade = 1.0 - smoothstep(-0.15, 0.85, cloud) * 0.14;

      // Subtle warm/cool organic tint shift (suppressed on alpine rock so granite stays crisp cool slate!)
      vec3 orgTint = mix(vec3(0.94, 0.97, 1.02), vec3(1.04, 1.00, 0.93), midTri);
      baseLin *= mix(vec3(1.0), orgTint, nearGround * (1.0 - isSnow) * (1.0 - rockMask * 0.78) * 0.68);
      baseLin *= (1.0 + micro + macro) * mix(1.0, 0.78, wet) * mix(1.0, aoEff, 0.42);

      // True 3D triplanar bump perturbation (adds crisp rock chiseled relief on cliffs + soil grit on flats!)
      float bE = 0.22;
      float b0 = (vnoise2(vW.zy * 2.4) * tw.x + vnoise2(vW.xz * 2.4) * tw.y + vnoise2(vW.xy * 2.4) * tw.z);
      float bX = (vnoise2((vW.zy) * 2.4) * tw.x + vnoise2((vW.xz + vec2(bE, 0.0)) * 2.4) * tw.y + vnoise2((vW.xy + vec2(bE, 0.0)) * 2.4) * tw.z);
      float bY = (vnoise2((vW.zy + vec2(0.0, bE)) * 2.4) * tw.x + vnoise2(vW.xz * 2.4) * tw.y + vnoise2((vW.xy + vec2(0.0, bE)) * 2.4) * tw.z);
      float bZ = (vnoise2((vW.zy + vec2(bE, 0.0)) * 2.4) * tw.x + vnoise2((vW.xz + vec2(0.0, bE)) * 2.4) * tw.y + vnoise2(vW.xy * 2.4) * tw.z);
      float bumpAmt = mix(0.28, 0.48, rockMask) * (1.0 - isSnow * 0.48) * nearGround * (1.0 - smoothstep(20.0, 95.0, vD));
      vec3 shadeN = normalize(baseN + vec3(b0 - bX, b0 - bY, b0 - bZ) * bumpAmt);

      // Higher normal bias stops 10cm terrain risers from self-shadowing inside PCF
      float bias = max(0.0085, 0.012 * (1.0 - dot(shadeN, sunDir)));
      float nearPCF = sampleShadowPCF(shadowMap, vSC, bias);
      float nearBlend = 1.0 - smoothstep(42.0, 56.0, length(vW.xz - cameraPosition.xz));
      float sunVis = mix(farShadow, min(farShadow, mix(0.36, 1.0, nearPCF)), nearBlend);

      float sunDot = max(dot(shadeN, sunDir), 0.0);
      vec3 hemi = mix(vec3(0.20, 0.22, 0.25), vec3(0.38, 0.46, 0.56), shadeN.y * 0.45 + 0.55) * valleyAO * aoEff;
      vec3 key = vec3(1.16, 1.06, 0.90) * sunDot * sunVis * cloudShade;

      // Per-material micro-specular sheen (damp shorelines glossy, wind-packed snow subtle sparkle, rock/grass matte)
      vec3 V = normalize(cameraPosition - vW);
      vec3 H = normalize(sunDir + V);
      float specPow = mix(24.0, 64.0, wet);
      float specStr = wet * 0.34 + isSnow * (0.06 + 0.14 * smoothstep(0.84, 0.98, fineTri)) + rockMask * 0.03 * (1.0 - isGreen);
      vec3 specCol = vec3(1.0, 0.92, 0.80) * pow(max(dot(shadeN, H), 0.0), specPow) * specStr * sunVis;

      vec3 lit = aces(baseLin * (hemi + key) + specCol);

      // Cool pale alpine haze lifts high-elevation fog so snow ridges never hit a dark teal wall
      float altHaze = smoothstep(14.0, 30.0, vW.y - seaY);
      vec3 skyLin = mix(toLinear(sky), vec3(0.48, 0.54, 0.60), altHaze * 0.52);
      vec3 viewDir = normalize(vW - cameraPosition);
      float fogAmt = envFogAmt(vD, far, vW.y, seaY);
      vec3 col = mix(lit, aces(fogTint(skyLin, viewDir, sunDir)), fogAmt);
      gl_FragColor = vec4(toSRGB(col), 1.0);
    }`,
});

// ---- realistic water: rotated multi-octave waves, Beer-Lambert absorption, real shadows & surf foam ----
const waterMat = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  uniforms: {
    time: { value: 0 },
    sunDir: { value: SUN_DIR },
    sky: { value: FOG_COL },
    far: { value: 400 },
    seaY: { value: SEA * VOXEL },
    mapOrigin: { value: new THREE.Vector2(0, 0) },
    mapSpan: { value: 360 },
    envMap: { value: envTex },
    shadowMap: { value: shadowDepthTex },
    shadowMat: { value: shadowMatrix },
  },
  vertexShader: `uniform mat4 shadowMat;
    varying vec3 vW, vSC; varying float vD;
    void main() {
      vec4 w = modelMatrix * vec4(position, 1.0);
      vW = w.xyz;
      vec4 sc = shadowMat * w;
      vSC = sc.xyz / sc.w;
      vec4 v = viewMatrix * w;
      vD = length(v.xyz);
      gl_Position = projectionMatrix * v;
    }`,
  fragmentShader: `precision highp float;
    uniform float time, far, seaY, mapSpan;
    uniform vec3 sunDir, sky;
    uniform vec2 mapOrigin;
    uniform sampler2D envMap, shadowMap;
    varying vec3 vW, vSC; varying float vD;
    ${COMMON_GLSL}
    float whash(vec2 p) { return fract(sin(dot(mod(p, 289.0), vec2(127.1, 311.7))) * 43758.5453); }
    float wnoise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(whash(i), whash(i + vec2(1.0, 0.0)), f.x),
        mix(whash(i + vec2(0.0, 1.0)), whash(i + vec2(1.0, 1.0)), f.x),
        f.y
      );
    }
    float waveH(vec2 p, float t) {
      // Directional elongated rotated fBM swells + crisp capillary chop (ZERO camo blobs!)
      mat2 r1 = mat2(0.86, -0.50, 0.50, 0.86);
      mat2 r2 = mat2(0.32, -0.95, 0.95, 0.32);
      vec2 w1 = (p * vec2(0.18, 0.42)) + vec2(t * 0.14, -t * 0.06);
      vec2 w2 = r1 * p * vec2(0.45, 0.82) + vec2(-t * 0.18, t * 0.10);
      vec2 w3 = r2 * p * 1.45 + vec2(t * 0.24, t * 0.18);
      vec2 w4 = r1 * p * 3.20 + vec2(-t * 0.34, -t * 0.22);
      float h = (wnoise(w1) - 0.5) * 0.36;
      h += (wnoise(w2) - 0.5) * 0.22;
      h += (wnoise(w3) - 0.5) * 0.12;
      h += (wnoise(w4) - 0.5) * 0.06;
      return h;
    }
    void main() {
      vec2 uv = (vW.xz - mapOrigin) / mapSpan + 0.5;
      if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) discard;
      vec3 env = sampleEnv(envMap, uv);
      float depth = seaY - env.x;
      if (depth <= 0.04) discard;
      float edgeFeather = smoothstep(0.04, 0.30, depth);

      // Finite-difference normal from smooth directional fBM waves (crisper deep swells, calmer shallow creeks)
      vec2 p = vW.xz;
      float e = 0.22;
      float h0 = waveH(p, time);
      float hx = waveH(p + vec2(e, 0.0), time);
      float hz = waveH(p + vec2(0.0, e), time);
      float swellStr = mix(0.85, 2.55, smoothstep(0.25, 2.2, depth));
      vec3 n = normalize(vec3((h0 - hx) * swellStr, 1.0, (h0 - hz) * swellStr));

      vec3 V = normalize(cameraPosition - vW);
      vec3 R = reflect(-V, n);
      // Procedural moving overcast cloud reflection gives open sea rich depth instead of a flat gray sheet
      vec2 rUV = R.xz / (max(R.y, 0.02) + 0.20);
      float rc = wnoise(rUV * 1.45 + vec2(time * 0.012, -time * 0.008)) * 0.65 + wnoise(rUV * 3.1 - vec2(time * 0.018, 0.0)) * 0.35;
      float cloudBright = smoothstep(0.32, 0.78, rc);
      vec3 horizonRefl = fogTint(toLinear(sky), R, sunDir);
      vec3 skyRefl = mix(horizonRefl * 0.84, mix(vec3(0.07, 0.12, 0.19), vec3(0.32, 0.36, 0.40), cloudBright * 0.72), pow(clamp(R.y, 0.0, 1.0), 0.44));
      skyRefl += vec3(0.95, 0.72, 0.44) * pow(max(dot(R, sunDir), 0.0), 6.0) * (0.65 + cloudBright * 0.35);
      // Occlude bright sky reflection slightly beneath towering canyon walls
      skyRefl *= mix(0.64, 1.0, env.z);

      float fresnel = clamp(0.08 + 0.76 * pow(1.0 - max(dot(n, V), 0.0), 3.0), 0.0, 0.68);
      float pcf = sampleShadowPCF(shadowMap, vSC, 0.005);
      float sunVis = min(mix(0.48, 1.0, env.y), mix(0.48, 1.0, pcf));
      vec3 H = normalize(sunDir + V);

      // Rich deep Nordic teal-slate water + calm clear shallow creek tints (no mottled white-gray camo!)
      vec3 absorb = exp(-vec3(1.12, 0.50, 0.34) * depth);
      float waveShade = mix(1.0, 0.86 + clamp((h0 + 0.4) * 0.36, 0.0, 0.28), smoothstep(0.4, 2.0, depth));
      vec3 deepCol = vec3(0.008, 0.048, 0.086) * mix(0.70, 1.0, sunVis) * waveShade;
      vec3 shallowCol = vec3(0.020, 0.062, 0.066) * mix(0.72, 1.0, sunVis);
      vec3 bodyCol = mix(deepCol, shallowCol, absorb.g * 0.68);
      vec3 col = mix(bodyCol, skyRefl, fresnel * mix(0.42, 0.68, smoothstep(0.4, 2.4, depth)));
      float specFade = smoothstep(0.18, 0.90, depth);
      float specPath = (pow(max(dot(n, H), 0.0), 80.0) * 5.2 + pow(max(dot(n, H), 0.0), 20.0) * 0.48) * sunVis * specFade;
      col += vec3(1.4, 1.24, 0.96) * specPath;

      // Crisp lacy shoreline foam along sunlit coastal beaches (quiet inside stagnant shaded marsh mud)
      float fNoise = wnoise(p * 2.2 + vec2(time * 0.08, -time * 0.05));
      float fFine = wnoise(p * 5.4 - vec2(time * 0.14, time * 0.10));
      float foamBand = smoothstep(0.05, 0.16, depth) * (1.0 - smoothstep(0.20, 0.54, depth)) * smoothstep(0.18, 0.58, env.y);
      float foam = foamBand * smoothstep(0.46, 0.80, fNoise * 0.50 + fFine * 0.50) * 0.58;
      col = mix(col, vec3(0.84, 0.88, 0.90), clamp(foam, 0.0, 0.62));

      // Dedicated clean ocean horizon fade matching sky horizonCol
      vec3 skyLin = toLinear(sky);
      vec3 viewDir = normalize(vW - cameraPosition);
      float fogAmt = smoothstep(far * 0.58, far * 1.18, vD) * 0.88;
      vec3 finalLin = mix(aces(col), aces(fogTint(skyLin, viewDir, sunDir)), fogAmt);
      float alpha = clamp((1.0 - absorb.g * 0.44) + fresnel * 0.22 + foam * 0.28, 0.62, 0.97) * edgeFeather;
      gl_FragColor = vec4(toSRGB(finalLin), alpha);
    }`,
});
const waterPlane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 1, 1), waterMat);
waterPlane.rotation.x = -Math.PI / 2;
waterPlane.renderOrder = 2;
scene.add(waterPlane);

const wireMat = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  uniforms: { far: { value: 400 }, sky: { value: FOG_COL } },
  vertexShader: `varying float vD;
    void main() {
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vD = length(mv.xyz);
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: `precision mediump float;
    uniform float far;
    uniform vec3 sky;
    varying float vD;
    void main() {
      float fogT = smoothstep(32.0, min(125.0, far * 0.62), vD);
      float alpha = 0.56 * (1.0 - smoothstep(50.0, min(135.0, far * 0.70), vD));
      if (alpha < 0.02) discard;
      vec3 wireCol = mix(vec3(0.18, 0.19, 0.20), sky, fogT * 0.78);
      gl_FragColor = vec4(wireCol, alpha);
    }`,
});
let powerLines = null;
let lastWireX = 1e9, lastWireZ = 1e9;
function updatePowerLines(cx, cz) {
  wireMat.uniforms.far.value = view;
  if (Math.hypot(cx - lastWireX, cz - lastWireZ) < 35) return;
  lastWireX = cx; lastWireZ = cz;
  if (powerLines) { scene.remove(powerLines); powerLines.geometry.dispose(); powerLines = null; }
  const vx0 = Math.floor((cx - 170) / VOXEL);
  const vx1 = Math.ceil((cx + 170) / VOXEL);
  const poles = [];
  let prevBucket = null;
  for (let vx = vx0; vx <= vx1; vx += 1) {
    const rcz = world.roadCenterZ(vx);
    const czL = world.roadCenterZ(vx - 16), czR = world.roadCenterZ(vx + 16);
    const dzdx = (czR - czL) / 32;
    const arc = vx;
    const bucket = Math.floor((arc + 95) / 240);
    if (prevBucket === null) { prevBucket = bucket; continue; }
    if (bucket === prevBucket) continue;
    prevBucket = bucket;
    const nx = -dzdx / Math.hypot(1, dzdx), nz = 1 / Math.hypot(1, dzdx);
    const px = vx + nx * 34, pz = rcz + nz * 34;
    if (Math.hypot(px * VOXEL - cx, pz * VOXEL - cz) > 155) continue;
    const f = world.fields(Math.round(px), Math.round(pz));
    if (f.h < SEA + 12 || f.river >= 0.28) continue;
    poles.push({ x: px, y: f.h + 50, z: pz, nx, nz, arc });
  }
  const verts = [];
  for (let i = 0; i < poles.length - 1; i++) {
    const a = poles[i], b = poles[i + 1];
    if (Math.abs(b.arc - a.arc) > 290) continue;
    for (const off of [-6, 6]) {
      const ax = (a.x + a.nx * off) * VOXEL, az = (a.z + a.nz * off) * VOXEL, ay = a.y * VOXEL;
      const bx = (b.x + b.nx * off) * VOXEL, bz = (b.z + b.nz * off) * VOXEL, by = b.y * VOXEL;
      const segs = 10;
      for (let s = 0; s < segs; s++) {
        const t0 = s / segs, t1 = (s + 1) / segs;
        const sag0 = 4 * t0 * (1 - t0) * 0.85, sag1 = 4 * t1 * (1 - t1) * 0.85;
        verts.push(
          ax + (bx - ax) * t0, ay + (by - ay) * t0 - sag0, az + (bz - az) * t0,
          ax + (bx - ax) * t1, ay + (by - ay) * t1 - sag1, az + (bz - az) * t1
        );
      }
    }
  }
  if (!verts.length) return;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  powerLines = new THREE.LineSegments(geo, wireMat);
  powerLines.frustumCulled = false;
  scene.add(powerLines);
}

function updateWater(cx, cz) {
  const spanM = Math.max(320, Math.min(440, view * 1.9));
  waterPlane.scale.set(spanM, spanM, 1);
  waterPlane.position.set(cx, SEA * VOXEL, cz);
  waterMat.uniforms.far.value = view;
  if (Math.hypot(cx - bakedOrigin.x, cz - bakedOrigin.y) > spanM * 0.09 || Math.abs(spanM - bakedSpanM) > 16) {
    bakeEnvMap(cx, cz, spanM);
  }
  updatePowerLines(cx, cz);
}

// ---- tiles ----
const tiles = new Map(), pending = new Map();
let want = [], wantByKey = new Map(), meshBytes = 0, nextId = 0, view = 400, buildError = '', dirty = false;
const FADE = 0.45;
const noop = () => {};

function attachFade(tile) {
  tile.obj.onBeforeRender = () => {
    const now = performance.now() / 1000;
    const f = tile.dying
      ? -Math.min(0.999, (now - tile.dying) / FADE) - 0.0001
      : Math.min(1, (now - tile.born) / FADE + 0.0001);
    material.uniforms.fade.value = f;
    material.uniformsNeedUpdate = true;
    if (!tile.dying && f >= 1) tile.obj.onBeforeRender = noop;
  };
}

function place(t, m) {
  drop(t.key);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(m.normals, 3, true));
  g.setAttribute('color', new THREE.BufferAttribute(m.colors, 3, true));
  g.setAttribute('aAO', new THREE.BufferAttribute(m.ao, 1, true));
  g.setIndex(new THREE.BufferAttribute(m.indices, 1));
  g.computeBoundingSphere();
  const s = LEVELS[t.L].s * VOXEL, w = span(t.L) * VOXEL, obj = new THREE.Mesh(g, material);
  obj.scale.setScalar(s);
  obj.position.set(t.tx * w, m.y0 * s, t.tz * w);
  obj.matrixAutoUpdate = false; obj.updateMatrix();
  const bytes = m.positions.byteLength + m.normals.byteLength + m.colors.byteLength + m.ao.byteLength + m.indices.byteLength;
  meshBytes += bytes;
  const tile = { ...t, obj, bytes, shown: false, born: 0, dying: 0 };
  obj.visible = false;
  attachFade(tile);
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
    if (wantByKey.has(t.key)) {
      if (t.dying) { t.dying = 0; t.born = 0; t.obj.onBeforeRender = noop; }
      continue;
    }
    if (t.dying) continue;
    if (!t.shown) drop(t.key);
    else old.push(t);
  }
  const leaving = swappable(old, want, new Set(tiles.keys()));
  for (const t of old) if (leaving.has(t.key)) { t.dying = now; attachFade(t); }
  const staying = old.filter(t => !t.dying);
  for (const t of tiles.values()) {
    if (t.shown || !wantByKey.has(t.key) || staying.some(o => overlaps(o, t))) continue;
    t.shown = t.obj.visible = true;
    t.born = now;
    attachFade(t);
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
  if (before?.shown) {
    const n = tiles.get(t.key);
    n.shown = n.obj.visible = true;
    n.born = 0;
    n.obj.onBeforeRender = noop;
  }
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
  updateWater(body.pos[0], body.pos[2]);
  dirty = true; pump();
}

// ---- player ----
const spawnX = RUIN.x0 + 60, spawnZ = RUIN.z1 + 88;
const body = { pos: [spawnX * VOXEL, RUIN.base * VOXEL + 0.05, spawnZ * VOXEL], vy: 0, grounded: false };
let yaw = 0, pitch = 0.05, jumping = false, breaking = false, cool = 0, freezePhysics = false;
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
    pending.delete(key);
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

let last = performance.now(), acc = 0, frames = 0, worst = 0, since = 0, sinceRefresh = 0, carveMs = 0, shadowTick = 0;
renderer.setAnimationLoop(now => {
  const raw = Math.max(0, (now - last) / 1000); last = now;
  const dt = Math.min(raw, 0.1);
  waterMat.uniforms.time.value = now / 1000;
  const ready = tiles.get(`0:${Math.floor(body.pos[0] / 3.2)},${Math.floor(body.pos[2] / 3.2)}`)?.shown;
  if (ready) { $('load').hidden = true; if (!freezePhysics) acc += dt; }
  while (acc >= 1 / 60) { step(1 / 60); acc -= 1 / 60; }
  camera.position.set(...eye());
  camera.rotation.set(pitch, yaw, 0);
  skyDome.position.copy(camera.position);
  cool -= dt;
  if (breaking && cool <= 0) { const t = performance.now(); if (smash()) carveMs = performance.now() - t; cool = 0.25; }
  if ((sinceRefresh += dt) > 0.3) { sinceRefresh = 0; refresh(); } else if (!workers.length) pump();
  expire();
  if (dirty) sweep();
  if ((shadowTick++ & 1) === 0 || dirty) updateShadowMap(body.pos[0], body.pos[1], body.pos[2]);
  renderer.render(scene, camera);
  frames++; since += raw; worst = Math.max(worst, raw);
  if (since >= 0.5) {
    const heap = performance.memory ? ` · JS ${(performance.memory.usedJSHeapSize / 1048576).toFixed(0)} MB` : '';
    const loading = want.filter(t => !tiles.has(t.key)).length;
    const vx = Math.round(body.pos[0] / VOXEL), vz = Math.round(body.pos[2] / VOXEL);
    const info = world.fields(vx, vz);
    const bName = BIOME_BY_ID[info.biome]?.name || 'Unknown';
    const altM = ((body.pos[1] - SEA * VOXEL)).toFixed(1);
    $('hud').textContent = `${(frames / since).toFixed(0)} FPS · worst ${(worst * 1000).toFixed(0)} ms\n` +
      `${(renderer.info.render.triangles / 1000).toFixed(0)}k triangles · ${renderer.info.render.calls} draws\n` +
      `meshes ${(meshBytes / 1048576).toFixed(0)} MB${heap}\n` +
      `${bName} · ${altM >= 0 ? '+' : ''}${altM} m ASL · T ${(info.effTemp * 30 - 5).toFixed(0)}C M ${(info.moist * 100).toFixed(0)}%\n` +
      `loading ${loading} · last break ${carveMs.toFixed(0)} ms\n` +
      `at ${body.pos[0].toFixed(0)}, ${body.pos[2].toFixed(0)} · seed ${seed}` +
      (buildError ? `\n${buildError}` : '');
    frames = 0; since = 0; worst = 0;
  }
});
cv.addEventListener('webglcontextlost', () => { $('load').hidden = false; $('load').textContent = 'The phone ran out of graphics memory. Reload, then lower Detail.'; });
window.game = {
  body, world, tiles, smash,
  look: (y, p) => { yaw = y; pitch = p; },
  teleport: (xM, zM, yM, yw = 0, pt = 0, freeze = false) => {
    freezePhysics = freeze;
    const vx = Math.round(xM / VOXEL), vz = Math.round(zM / VOXEL);
    const gy = yM !== undefined ? yM : Math.max(SEA * VOXEL, world.height(vx, vz) * VOXEL) + 0.2;
    body.pos[0] = xM; body.pos[1] = gy; body.pos[2] = zM; body.vy = 0; body.grounded = false;
    yaw = yw; pitch = pt;
    refresh();
  },
  setView: v => { view = v; refresh(); },
  setCaptureMode: on => {
    for (const id of ['break', 'jump', 'view-distance', 'stick', 'cross', 'load', 'hud']) {
      const el = $(id);
      if (el) el.style.display = on ? 'none' : '';
    }
  },
  forceBuildAll: () => {
    pending.clear();
    want = selectTiles(body.pos[0], body.pos[2], view).sort((a, b) => a.dist - b.dist);
    wantByKey = new Map(want.map(t => [t.key, t]));
    for (const k of [...tiles.keys()]) if (!wantByKey.has(k)) drop(k);
    for (const t of want) if (!tiles.has(t.key)) buildNow(t);
    for (const t of tiles.values()) { t.shown = t.obj.visible = true; t.born = 0; t.dying = 0; t.obj.onBeforeRender = noop; }
    material.uniforms.fade.value = 1;
    material.uniformsNeedUpdate = true;
    dirty = false;
    bakedOrigin.set(1e9, 1e9);
    updateWater(body.pos[0], body.pos[2]);
    updateShadowMap(body.pos[0], body.pos[1], body.pos[2]);
  },
  stats: () => {
    const vx = Math.round(body.pos[0] / VOXEL), vz = Math.round(body.pos[2] / VOXEL);
    const info = world.fields(vx, vz);
    return {
      want: want.length,
      loaded: tiles.size,
      tris: renderer.info.render.triangles,
      calls: renderer.info.render.calls,
      meshMB: +(meshBytes / 1048576).toFixed(1),
      biome: BIOME_BY_ID[info.biome]?.name || 'Unknown',
      elevM: +((body.pos[1] - SEA * VOXEL)).toFixed(1),
      seed,
    };
  },
};
