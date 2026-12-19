/**
 * High-craft photorealistic-leaning tropical archipelago environment for AERO COAST v4.
 * Pure native Three.js + custom GLSL ShaderMaterials + InstancedMesh.
 * Pure high-speed scenic coastal flight.
 *
 * Draw-call budget (29 total max, well within <= 32):
 *   1  Sky dome (Rayleigh/Mie sky + crisp sun disc + fBm cirrus veil + optional aurora/stars)
 *   4  Curved photographic fBm cumulus cloud banks (cloudBankTexA / cloudBankTexB)
 *   2  Distant volcanic island silhouette arcs (volcanoBackdropTex, strong aerial haze)
 *   1  Merged diagonal volumetric sunbeams (5 feathered planes, AdditiveBlending)
 *   1  World-XZ snapped 3800x3800 ocean grid (4-octave Gerstner swells + 4 waterNormal layers)
 *   1  Far horizon ocean skirt disk
 *   3  Heavily-sculpted craggy cliff archetypes (headland_a, headland_b, sea_stack_c)
 *   1  Grand natural coastal rock arches (cliff splat shader)
 *   1  Nearshore angular tide-pool & scree boulders (cliff splat shader)
 *   1  Curved golden sandy pocket beaches (wet amber edge + animated lacy swash)
 *   1  Glowing crystal turquoise shallow lagoons (causticsMap + pulsing white surf rings)
 *   1  Leaning curved tropical palm trunks (InstancedMesh, wind sway)
 *   1  Feathery arched palm frond crowns (palmFrondMap alphaTest, wind sway)
 *   1  Dense tropical hillside canopy/bush clusters (foliageClusterMap crossed sprigs)
 *   1  Animated cascading white waterfalls (waterfallMap + GLSL foam streaks)
 *   1  Billowing waterfall base mist clouds (softParticle + foamMap)
 *   1  Classic coastal lighthouse towers (merged plinth + lighthouseStripeMap tower)
 *   1  Lighthouse cast-iron galleries, mullions & cupola domes
 *   1  Lighthouse warm glowing lantern beacons + rotating volumetric light cones
 *   1  Charming wooden coastal piers/docks (merged pilings + planked jetty, woodDockMap)
 *   1  Peaceful white sailboat hulls (curved hull + navy stripe + teak cabin, wave-synced)
 *   1  Peaceful white sailboat billowing sunlit sails & masts (wave-synced)
 *   1  Subtle outer-flank 900 m/s wind-speed streaks (soft feathered shader)
 */
import { BIOMES, getBiomeBlendState, lerpBiome } from './biomes.js';

// ---------------------------------------------------------------------------
// Deterministic Noise & Math Helpers (pure JS, zero external deps)
// ---------------------------------------------------------------------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2i(a, b) {
  let h = Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263);
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function hash3i(a, b, c) {
  let h =
    Math.imul(a | 0, 374761393) +
    Math.imul(b | 0, 668265263) +
    Math.imul(c | 0, 2147483647);
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function clampNum(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smooth01(t) {
  const c = clampNum(t, 0, 1);
  return c * c * (3 - 2 * c);
}

function smoothNoise3D(x, y, z, seed = 0) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const s = seed | 0;
  const n000 = hash3i(ix + s, iy, iz);
  const n100 = hash3i(ix + 1 + s, iy, iz);
  const n010 = hash3i(ix + s, iy + 1, iz);
  const n110 = hash3i(ix + 1 + s, iy + 1, iz);
  const n001 = hash3i(ix + s, iy, iz + 1);
  const n101 = hash3i(ix + 1 + s, iy, iz + 1);
  const n011 = hash3i(ix + s, iy + 1, iz + 1);
  const n111 = hash3i(ix + 1 + s, iy + 1, iz + 1);

  const nx00 = n000 + (n100 - n000) * ux;
  const nx10 = n010 + (n110 - n010) * ux;
  const nx01 = n001 + (n101 - n001) * ux;
  const nx11 = n011 + (n111 - n011) * ux;
  const nxy0 = nx00 + (nx10 - nx00) * uy;
  const nxy1 = nx01 + (nx11 - nx01) * uy;
  return nxy0 + (nxy1 - nxy0) * uz;
}

function fbm3D(x, y, z, octaves = 4, seed = 0) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += smoothNoise3D(x * freq, y * freq, z * freq, seed + i * 31) * amp;
    norm += amp;
    freq *= 2.04;
    amp *= 0.5;
  }
  return sum / (norm || 1);
}

function ridged3D(x, y, z, octaves = 3, seed = 0) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = smoothNoise3D(x * freq, y * freq, z * freq, seed + i * 53);
    const r = 1.0 - Math.abs(n * 2.0 - 1.0);
    sum += r * r * amp;
    norm += amp;
    freq *= 2.12;
    amp *= 0.48;
  }
  return sum / (norm || 1);
}

function createFallbackTexture(THREE, r, g, b, a = 255, srgb = false) {
  const data = new Uint8Array([
    r, g, b, a, r, g, b, a,
    r, g, b, a, r, g, b, a
  ]);
  const tex = new THREE.DataTexture(data, 2, 2);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

// Procedural merged-geometry helper (avoids external jsm imports, preserves pos/normal/uv/color).
function mergeParts(THREE, parts) {
  let totalVerts = 0;
  let hasColor = false;
  for (let i = 0; i < parts.length; i++) {
    const g = parts[i].index ? parts[i].toNonIndexed() : parts[i];
    parts[i] = g;
    totalVerts += g.attributes.position.count;
    if (g.attributes.color) hasColor = true;
  }

  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  const col = hasColor ? new Float32Array(totalVerts * 3) : null;

  let vOff = 0;
  for (let i = 0; i < parts.length; i++) {
    const g = parts[i];
    const p = g.attributes.position;
    const n = g.attributes.normal;
    const u = g.attributes.uv;
    const c = g.attributes.color;
    const cnt = p.count;

    for (let k = 0; k < cnt; k++) {
      const i3 = (vOff + k) * 3;
      const i2 = (vOff + k) * 2;
      pos[i3] = p.getX(k);
      pos[i3 + 1] = p.getY(k);
      pos[i3 + 2] = p.getZ(k);
      if (n) {
        norm[i3] = n.getX(k);
        norm[i3 + 1] = n.getY(k);
        norm[i3 + 2] = n.getZ(k);
      } else {
        norm[i3 + 1] = 1;
      }
      if (u) {
        uv[i2] = u.getX(k);
        uv[i2 + 1] = u.getY(k);
      }
      if (col) {
        if (c) {
          col[i3] = c.getX(k);
          col[i3 + 1] = c.getY(k);
          col[i3 + 2] = c.getZ(k);
        } else {
          col[i3] = 1;
          col[i3 + 1] = 1;
          col[i3 + 2] = 1;
        }
      }
    }
    vOff += cnt;
    g.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (col) out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

function paintGeomColor(THREE, geom, hexR, hexG, hexB) {
  const cnt = geom.attributes.position.count;
  const arr = new Float32Array(cnt * 3);
  for (let i = 0; i < cnt; i++) {
    arr[i * 3] = hexR;
    arr[i * 3 + 1] = hexG;
    arr[i * 3 + 2] = hexB;
  }
  geom.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geom;
}

// ---------------------------------------------------------------------------
// Shared 4-Octave Gerstner Wave Math (identical in GLSL and JS!)
// ---------------------------------------------------------------------------
const WAVE_D1 = [0.84, 0.54];
const WAVE_D2 = [-0.56, 0.83];
const WAVE_D3 = [0.32, -0.95];
const WAVE_D4 = [-0.91, -0.41];

function evalWaveHeightJS(x, z, tScaled, waveH) {
  const p1 = (x * WAVE_D1[0] + z * WAVE_D1[1]) * 0.032 + tScaled * 1.24;
  const p2 = (x * WAVE_D2[0] + z * WAVE_D2[1]) * 0.058 + tScaled * 1.66;
  const p3 = (x * WAVE_D3[0] + z * WAVE_D3[1]) * 0.106 + tScaled * 2.18;
  const p4 = (x * WAVE_D4[0] + z * WAVE_D4[1]) * 0.168 + tScaled * 2.76;

  const w1 = Math.sin(p1) * 0.48 + Math.sin(p1 * 2.0 - 0.55) * 0.11;
  const w2 = Math.sin(p2) * 0.28 + Math.sin(p2 * 2.0 - 0.45) * 0.07;
  const w3 = Math.sin(p3) * 0.15;
  const w4 = Math.sin(p4) * 0.08;
  return (w1 + w2 + w3 + w4) * waveH;
}

function evalWaveSlopeJS(x, z, tScaled, waveH) {
  const p1 = (x * WAVE_D1[0] + z * WAVE_D1[1]) * 0.032 + tScaled * 1.24;
  const p2 = (x * WAVE_D2[0] + z * WAVE_D2[1]) * 0.058 + tScaled * 1.66;
  const p3 = (x * WAVE_D3[0] + z * WAVE_D3[1]) * 0.106 + tScaled * 2.18;
  const p4 = (x * WAVE_D4[0] + z * WAVE_D4[1]) * 0.168 + tScaled * 2.76;

  const c1 = Math.cos(p1) * 0.0154 + Math.cos(p1 * 2.0 - 0.55) * 0.0070;
  const c2 = Math.cos(p2) * 0.0162 + Math.cos(p2 * 2.0 - 0.45) * 0.0081;
  const c3 = Math.cos(p3) * 0.0159;
  const c4 = Math.cos(p4) * 0.0134;
  return [
    (WAVE_D1[0] * c1 + WAVE_D2[0] * c2 + WAVE_D3[0] * c3 + WAVE_D4[0] * c4) * waveH,
    (WAVE_D1[1] * c1 + WAVE_D2[1] * c2 + WAVE_D3[1] * c3 + WAVE_D4[1] * c4) * waveH
  ];
}

const SHARED_WAVE_GLSL = /* glsl */ `
const vec2 WAVE_D1 = vec2(0.84, 0.54);
const vec2 WAVE_D2 = vec2(-0.56, 0.83);
const vec2 WAVE_D3 = vec2(0.32, -0.95);
const vec2 WAVE_D4 = vec2(-0.91, -0.41);

float evalWaveHeight(vec2 xz, float tScaled, float waveH) {
  float p1 = dot(xz, WAVE_D1) * 0.032 + tScaled * 1.24;
  float p2 = dot(xz, WAVE_D2) * 0.058 + tScaled * 1.66;
  float p3 = dot(xz, WAVE_D3) * 0.106 + tScaled * 2.18;
  float p4 = dot(xz, WAVE_D4) * 0.168 + tScaled * 2.76;

  float w1 = sin(p1) * 0.48 + sin(p1 * 2.0 - 0.55) * 0.11;
  float w2 = sin(p2) * 0.28 + sin(p2 * 2.0 - 0.45) * 0.07;
  float w3 = sin(p3) * 0.15;
  float w4 = sin(p4) * 0.08;
  return (w1 + w2 + w3 + w4) * waveH;
}

vec2 evalWaveSlope(vec2 xz, float tScaled, float waveH) {
  float p1 = dot(xz, WAVE_D1) * 0.032 + tScaled * 1.24;
  float p2 = dot(xz, WAVE_D2) * 0.058 + tScaled * 1.66;
  float p3 = dot(xz, WAVE_D3) * 0.106 + tScaled * 2.18;
  float p4 = dot(xz, WAVE_D4) * 0.168 + tScaled * 2.76;

  float c1 = cos(p1) * 0.0154 + cos(p1 * 2.0 - 0.55) * 0.0070;
  float c2 = cos(p2) * 0.0162 + cos(p2 * 2.0 - 0.45) * 0.0081;
  float c3 = cos(p3) * 0.0159;
  float c4 = cos(p4) * 0.0134;

  return (WAVE_D1 * c1 + WAVE_D2 * c2 + WAVE_D3 * c3 + WAVE_D4 * c4) * waveH;
}
`;

const TRANSFORM_NORMAL_GLSL = /* glsl */ `
vec3 transformNormalSafe(mat3 m, vec3 n) {
  vec3 c0 = m[0];
  vec3 c1 = m[1];
  vec3 c2 = m[2];
  float l0 = max(dot(c0, c0), 1e-6);
  float l1 = max(dot(c1, c1), 1e-6);
  float l2 = max(dot(c2, c2), 1e-6);
  return normalize(c0 * (n.x / l0) + c1 * (n.y / l1) + c2 * (n.z / l2));
}
`;

// Compact fast GLSL 3D value noise + fBm for organic moss breakup & cirrus clouds.
const GLSL_NOISE_3D = /* glsl */ `
float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

float vnoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
  float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
  return mix(
    mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
    mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
    f.z
  );
}

float fbm3(vec3 p) {
  float v = 0.0;
  v += vnoise3(p) * 0.54;
  v += vnoise3(p * 2.08 + vec3(11.3, 5.7, 3.1)) * 0.29;
  v += vnoise3(p * 4.21 + vec3(2.9, 17.4, 8.2)) * 0.17;
  return v;
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
`;

// ---------------------------------------------------------------------------
// 1. Sky Dome Material (Rayleigh/Mie + Sun Disc + fBm Cirrus Veil)
// ---------------------------------------------------------------------------
function buildSkyMaterial(THREE) {
  const uniforms = {
    uTime: { value: 0 },
    uSkyZenith: { value: new THREE.Color(0x0a56b8) },
    uSkyMid: { value: new THREE.Color(0x3492e8) },
    uSkyHorizon: { value: new THREE.Color(0xcbe8f8) },
    uCloudColor: { value: new THREE.Color(0xffffff) },
    uSunDir: { value: new THREE.Vector3(0.64, 0.48, -0.60).normalize() },
    uSunColor: { value: new THREE.Color(0xfff4d6) },
    uSunGlow: { value: new THREE.Color(0xffe0a0) },
    uSunDiscSize: { value: 0.026 },
    uAuroraStrength: { value: 0.0 },
    uStarStrength: { value: 0.0 }
  };

  const material = new THREE.ShaderMaterial({
    name: 'sky_dome_mat',
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSkyZenith;
      uniform vec3 uSkyMid;
      uniform vec3 uSkyHorizon;
      uniform vec3 uCloudColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSunGlow;
      uniform float uSunDiscSize;
      uniform float uAuroraStrength;
      uniform float uStarStrength;

      varying vec3 vDir;

      ${GLSL_NOISE_3D}

      void main() {
        vec3 dir = normalize(vDir);
        vec3 L = normalize(uSunDir);
        float elev = clamp(dir.y, -0.22, 1.0);
        float posElev = max(elev, 0.0);

        // Smooth atmospheric Rayleigh gradient: zenith -> mid -> warm-aqua horizon haze
        float lowerMix = pow(max(clamp(posElev * 3.0, 0.0, 1.0), 0.0001), 0.56);
        float upperMix = pow(max(clamp((posElev - 0.12) * 1.24, 0.0, 1.0), 0.0001), 0.78);
        vec3 col = mix(uSkyHorizon, uSkyMid, lowerMix);
        col = mix(col, uSkyZenith, upperMix);

        // Luminous aerial perspective horizon band
        float horizonRim = exp(-abs(elev) * 9.5) * 0.24;
        col += mix(uSkyHorizon, uSunGlow, 0.18 * max(dot(dir, L), 0.0)) * horizonRim;

        // Forward Mie scattering + refined solar corona + crisp natural sun disc
        float sunDot = max(dot(dir, L), 0.0001);
        float mieBroad = pow(sunDot, 4.5) * 0.24;
        float mieHalo = pow(sunDot, 44.0) * 0.42;
        float corona = pow(sunDot, 220.0) * 0.68;
        float discInner = 1.0 - uSunDiscSize * 0.16;
        float discOuter = 1.0 - uSunDiscSize * 0.025;
        float sunDisc = smoothstep(discInner, discOuter, sunDot);
        col += uSunGlow * mieBroad + uSunColor * (mieHalo + corona) + uSunColor * sunDisc * 2.1;

        // Subtle organic fBm high-altitude cirrus veil (zero sine-grid bands!)
        float planeY = max(posElev + 0.22, 0.16);
        vec2 cUv = (dir.xz / planeY) * 1.18 + vec2(uTime * 0.0055, -uTime * 0.0032);
        vec2 warp = vec2(vnoise2(cUv * 0.9), vnoise2(cUv * 0.9 + vec2(5.2, 1.3))) * 0.65;
        float c1 = vnoise2((cUv + warp) * 1.65);
        float c2 = vnoise2((cUv + warp * 1.4) * 3.8 + vec2(uTime * 0.003, 2.1));
        float cMask = smoothstep(0.56, 0.88, c1 * 0.68 + c2 * 0.32)
          * smoothstep(0.08, 0.28, posElev)
          * (1.0 - smoothstep(0.68, 0.96, posElev));
        vec3 cirrusCol = mix(uCloudColor, uSunColor, pow(sunDot, 4.0) * 0.35);
        col = mix(col, cirrusCol, cMask * 0.24);

        // Optional stars for dusk / polar biomes
        if (uStarStrength > 0.005) {
          vec3 sGrid = dir * 136.0;
          vec3 cell = floor(sGrid);
          vec3 fLocal = fract(sGrid) - 0.5;
          float h1 = hash31(cell);
          float h2 = hash31(cell + vec3(19.1, 7.3, 41.9));
          float dStar = length(fLocal - (vec3(h1, h2, h1) - 0.5) * 0.44);
          float pin = 1.0 - smoothstep(0.02, 0.13, dStar);
          float keep = smoothstep(0.935, 0.96, h1);
          col += vec3(0.92, 0.96, 1.0) * pin * keep * uStarStrength * smoothstep(0.08, 0.34, posElev) * 1.7;
        }

        // Optional polar aurora ribbons for azure_glacier_strait
        if (uAuroraStrength > 0.005) {
          float auFade = uAuroraStrength
            * smoothstep(0.08, 0.26, posElev)
            * (1.0 - smoothstep(0.55, 0.92, posElev));
          float az = dir.x * 3.1 + dir.z * 1.2;
          float waveA = sin(az * 1.7 + uTime * 0.22) * 0.22;
          float bandA = exp(-abs(posElev - 0.34 - waveA * 0.15) * 16.0);
          float rays = sin(az * 18.0 + uTime * 0.52) * 0.30 + 0.70;
          col += vec3(0.18, 0.94, 0.85) * bandA * rays * auFade * 0.48;
        }

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });

  return { material, uniforms };
}

// ---------------------------------------------------------------------------
// 2. Curved Photographic fBm Cumulus Cloud Banks
// ---------------------------------------------------------------------------
function buildCurvedBackdropGeometry(THREE, width, height, arcDepth, segX = 16) {
  const geom = new THREE.PlaneGeometry(width, height, segX, 1);
  const p = geom.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const nx = x / Math.max(width * 0.5, 1e-4);
    p.setZ(i, nx * nx * arcDepth);
  }
  geom.computeVertexNormals();
  return geom;
}

function buildCloudBankMaterial(THREE, tex, flipX, sharedCloudUniforms, opacity = 0.95) {
  const uniforms = {
    uMap: { value: tex },
    uFlipX: { value: flipX ? 1.0 : 0.0 },
    uOpacity: { value: opacity },
    uCloudColor: sharedCloudUniforms.uCloudColor,
    uCloudShadow: sharedCloudUniforms.uCloudShadow,
    uSkyHorizon: sharedCloudUniforms.uSkyHorizon,
    uSunGlow: sharedCloudUniforms.uSunGlow,
    uSunDir: sharedCloudUniforms.uSunDir
  };

  return new THREE.ShaderMaterial({
    name: 'cloud_bank_mat',
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uFlipX;
      uniform float uOpacity;
      uniform vec3 uCloudColor;
      uniform vec3 uCloudShadow;
      uniform vec3 uSkyHorizon;
      uniform vec3 uSunGlow;
      uniform vec3 uSunDir;

      varying vec2 vUv;
      varying vec3 vWorldPos;

      void main() {
        vec2 sampleUv = vec2(mix(vUv.x, 1.0 - vUv.x, uFlipX), vUv.y);
        vec4 tex = texture2D(uMap, sampleUv);
        if (tex.a < 0.015) discard;

        // Soft boundary guards eliminate ANY chance of hard rectangular texture edges
        float edgeX = smoothstep(0.0, 0.09, vUv.x) * smoothstep(1.0, 0.91, vUv.x);
        float edgeTop = smoothstep(1.0, 0.90, vUv.y);
        float edgeBot = smoothstep(0.02, 0.22, vUv.y);

        // tex.rgb is linear (SRGBColorSpace decoded by WebGL); compute perceptual luminance
        // strictly for the linear biome blend factor to avoid double-darkening clouds!
        float lumLin = dot(tex.rgb, vec3(0.299, 0.587, 0.114));
        float lumPercep = pow(max(lumLin, 0.0001), 1.0 / 2.2);
        float lit = smoothstep(0.42, 0.90, lumPercep);
        vec3 biomeCloud = mix(uCloudShadow, uCloudColor, lit);
        vec3 liftedTex = mix(tex.rgb, uCloudColor, 0.35);
        vec3 col = mix(biomeCloud, liftedTex, 0.32);

        // Warm forward-scattered silver-lining rim toward sunDir
        vec3 viewDir = normalize(vWorldPos - cameraPosition);
        float sunForward = pow(max(dot(viewDir, normalize(uSunDir)), 0.0), 4.0);
        float thinRim = smoothstep(0.16, 0.68, tex.a) * (1.0 - smoothstep(0.74, 0.98, tex.a));
        float topCrown = smoothstep(0.40, 0.92, vUv.y) * smoothstep(0.58, 0.96, lumPercep);
        col += uSunGlow * (topCrown * 0.10 + thinRim * sunForward * 0.24);

        // Soft luminous horizon haze dissolving cloud underbellies seamlessly into sky
        float baseMist = 1.0 - smoothstep(0.04, 0.38, vUv.y);
        col = mix(col, mix(uSkyHorizon, uCloudColor, 0.38), baseMist * 0.56);

        float alpha = tex.a * uOpacity * edgeX * edgeTop * edgeBot;
        if (alpha < 0.008) discard;
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
}

// ---------------------------------------------------------------------------
// 3. Distant Volcanic Island Silhouette Arcs (strong aerial perspective haze)
// ---------------------------------------------------------------------------
function buildVolcanoBackdropMaterial(THREE, tex, flipX, hazeBoost, sharedUniforms) {
  const uniforms = {
    uMap: { value: tex },
    uFlipX: { value: flipX ? 1.0 : 0.0 },
    uHazeBoost: { value: hazeBoost },
    uMountainFar: sharedUniforms.uMountainFar,
    uSkyHorizon: sharedUniforms.uSkyHorizon,
    uFogColor: sharedUniforms.uFogColor
  };

  return new THREE.ShaderMaterial({
    name: 'volcano_backdrop_mat',
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uFlipX;
      uniform float uHazeBoost;
      uniform vec3 uMountainFar;
      uniform vec3 uSkyHorizon;
      uniform vec3 uFogColor;
      varying vec2 vUv;

      void main() {
        vec2 sampleUv = vec2(mix(vUv.x, 1.0 - vUv.x, uFlipX), vUv.y);
        vec4 tex = texture2D(uMap, sampleUv);
        if (tex.a < 0.015) discard;

        float edgeX = smoothstep(0.0, 0.08, vUv.x) * smoothstep(1.0, 0.92, vUv.x);
        float peakHeight = clamp(vUv.y, 0.0, 1.0);
        vec3 aerialTint = mix(uFogColor, uSkyHorizon, 0.42);
        vec3 farSilhouette = mix(uMountainFar, aerialTint, 0.36 + uHazeBoost * 0.40);
        vec3 col = mix(tex.rgb * 0.72 + farSilhouette * 0.28, farSilhouette, 0.44 + (1.0 - peakHeight) * 0.34);

        // Soft shoreline mist dissolve so peaks feel 10 miles away
        float bottomFade = smoothstep(0.02, 0.22, vUv.y);
        col = mix(aerialTint, col, 0.30 + 0.70 * bottomFade);
        float alpha = tex.a * edgeX * (1.0 - uHazeBoost * 0.32);

        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
}

// ---------------------------------------------------------------------------
// 4. Merged Diagonal Volumetric Sunbeams (5 feathered planes, AdditiveBlending)
// ---------------------------------------------------------------------------
function buildSunbeamGeometry(THREE) {
  const configs = [
    { x: -240, y: 110, z: 40, w: 460, h: 1850, rotZ: -0.58, phase: 0.2, gain: 0.72 },
    { x: 60, y: 180, z: -40, w: 620, h: 2050, rotZ: -0.52, phase: 1.7, gain: 1.0 },
    { x: 340, y: 230, z: -110, w: 540, h: 1960, rotZ: -0.46, phase: 3.1, gain: 0.85 },
    { x: 590, y: 210, z: -170, w: 430, h: 1800, rotZ: -0.40, phase: 4.5, gain: 0.65 },
    { x: 810, y: 165, z: -220, w: 340, h: 1620, rotZ: -0.35, phase: 5.4, gain: 0.50 }
  ];

  const pos = [];
  const uv = [];
  const beam = [];
  const idx = [];

  let vOffset = 0;
  for (let i = 0; i < configs.length; i++) {
    const c = configs[i];
    const hw = c.w * 0.5;
    const hh = c.h * 0.5;
    const cs = Math.cos(c.rotZ);
    const sn = Math.sin(c.rotZ);
    const corners = [
      [-hw, -hh, 0, 0],
      [hw, -hh, 1, 0],
      [-hw, hh, 0, 1],
      [hw, hh, 1, 1]
    ];
    for (let k = 0; k < 4; k++) {
      const lx = corners[k][0];
      const ly = corners[k][1];
      pos.push(c.x + lx * cs - ly * sn, c.y + lx * sn + ly * cs, c.z);
      uv.push(corners[k][2], corners[k][3]);
      beam.push(c.phase, c.gain);
    }
    idx.push(vOffset, vOffset + 1, vOffset + 2, vOffset + 1, vOffset + 3, vOffset + 2);
    vOffset += 4;
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geom.setAttribute('aBeam', new THREE.Float32BufferAttribute(beam, 2));
  geom.setIndex(idx);
  return geom;
}

function buildSunbeamMaterial(THREE) {
  const uniforms = {
    uTime: { value: 0 },
    uColor: { value: new THREE.Color(0xfff0c4) },
    uStrength: { value: 0.16 }
  };

  const material = new THREE.ShaderMaterial({
    name: 'sunbeam_mat',
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false,
    vertexShader: /* glsl */ `
      attribute vec2 aBeam;
      varying vec2 vUv;
      varying vec2 vBeam;
      void main() {
        vUv = uv;
        vBeam = aBeam;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uStrength;
      varying vec2 vUv;
      varying vec2 vBeam;

      void main() {
        float across = pow(max(sin(vUv.x * 3.14159265), 0.0), 2.75);
        float along = smoothstep(0.0, 0.28, vUv.y) * pow(max(1.0 - vUv.y, 0.0), 1.55);
        float subRays = 0.78
          + 0.14 * sin(vUv.x * 16.0 + uTime * 0.30 + vBeam.x)
          + 0.08 * cos(vUv.x * 29.0 - uTime * 0.22 + vBeam.x * 1.4);
        float alpha = clamp(across * along * subRays * vBeam.y * uStrength, 0.0, 0.45);
        gl_FragColor = vec4(uColor * alpha, alpha);
        #include <colorspace_fragment>
      }
    `
  });

  return { material, uniforms };
}

// ---------------------------------------------------------------------------
// 5. Photorealistic-Leaning Animated Ocean (4-octave Gerstner + 4 waterNormal layers)
// ---------------------------------------------------------------------------
function buildOceanMaterial(THREE, textures, fallbackNormal, fallbackFoam) {
  const uniforms = {
    uTime: { value: 0 },
    uWaveHeight: { value: 1.55 },
    uWaveSpeed: { value: 1.32 },
    uWaterDeep: { value: new THREE.Color(0x033262) },
    uWaterMid: { value: new THREE.Color(0x065fa0) },
    uWaterShallow: { value: new THREE.Color(0x0cb8c4) },
    uWaterHighlight: { value: new THREE.Color(0x28dce6) },
    uWaterFoam: { value: new THREE.Color(0xf6fbff) },
    uWaterGlint: { value: new THREE.Color(0xfff1c4) },
    uSkyHorizon: { value: new THREE.Color(0xcbe8f8) },
    uSkyZenith: { value: new THREE.Color(0x0a56b8) },
    uSunDir: { value: new THREE.Vector3(0.64, 0.48, -0.60).normalize() },
    uSunColor: { value: new THREE.Color(0xfff4d6) },
    uSunGlow: { value: new THREE.Color(0xffe0a0) },
    uFogColor: { value: new THREE.Color(0x9ed3f0) },
    uFogNear: { value: 980 },
    uFogFar: { value: 2900 },
    uFresnelPower: { value: 3.4 },
    uWaterRoughness: { value: 0.10 },
    uOceanOffset: { value: new THREE.Vector2(0, 0) },
    uWaterNormal: { value: textures.waterNormal || fallbackNormal },
    uFoamMap: { value: textures.foamMap || fallbackFoam }
  };

  const material = new THREE.ShaderMaterial({
    name: 'ocean_mat',
    uniforms,
    depthWrite: true,
    fog: false,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uWaveHeight;
      uniform float uWaveSpeed;
      uniform vec2 uOceanOffset;

      varying vec3 vWorldPos;
      varying float vCrest;

      ${SHARED_WAVE_GLSL}

      void main() {
        vec2 wxz = position.xz + uOceanOffset;
        float tScaled = uTime * uWaveSpeed;
        float distVert = length(wxz - cameraPosition.xz);
        float waveAtten = 1.0 - smoothstep(1050.0, 2650.0, distVert);

        float dispY = evalWaveHeight(wxz, tScaled, uWaveHeight) * waveAtten;
        float chopX = sin(dot(wxz, WAVE_D1) * 0.032 + tScaled * 1.24) * uWaveHeight * 0.24 * waveAtten;
        float chopZ = sin(dot(wxz, WAVE_D2) * 0.058 + tScaled * 1.66) * uWaveHeight * 0.18 * waveAtten;

        vec3 displaced = vec3(position.x + chopX, position.y + dispY, position.z + chopZ);
        vWorldPos = vec3(wxz.x + chopX, dispY, wxz.y + chopZ);
        vCrest = dispY;

        gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uWaveHeight;
      uniform float uWaveSpeed;
      uniform vec3 uWaterDeep;
      uniform vec3 uWaterMid;
      uniform vec3 uWaterShallow;
      uniform vec3 uWaterHighlight;
      uniform vec3 uWaterFoam;
      uniform vec3 uWaterGlint;
      uniform vec3 uSkyHorizon;
      uniform vec3 uSkyZenith;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSunGlow;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      uniform float uFresnelPower;
      uniform float uWaterRoughness;
      uniform sampler2D uWaterNormal;
      uniform sampler2D uFoamMap;

      varying vec3 vWorldPos;
      varying float vCrest;

      ${SHARED_WAVE_GLSL}

      void main() {
        vec2 wxz = vWorldPos.xz;
        float tScaled = uTime * uWaveSpeed;

        vec3 viewVec = cameraPosition - vWorldPos;
        float dist = length(viewVec);
        vec3 V = normalize(viewVec);
        vec3 L = normalize(uSunDir);

        float detailFade = 1.0 - smoothstep(560.0, 2300.0, dist);
        float microFade = 1.0 - smoothstep(140.0, 960.0, dist);
        float nearJetFade = 1.0 - smoothstep(60.0, 420.0, dist);

        // Evaluate wave height & slope per-pixel (eliminates coarse-grid angular crest polygons!)
        float waveAtten = 1.0 - smoothstep(1050.0, 2650.0, dist);
        float pixelCrest = evalWaveHeight(wxz, tScaled, uWaveHeight) * waveAtten;
        vec2 baseSlope = evalWaveSlope(wxz, tScaled, uWaveHeight) * 1.18 * waveAtten;

        // 4 counter-rotating sharp waterNormal layers for crisp moving ripples at 900 m/s
        vec2 uv1 = wxz * 0.0085 + vec2(tScaled * 0.018, tScaled * 0.011);
        vec2 uv2 = vec2(wxz.x * 0.80 - wxz.y * 0.60, wxz.x * 0.60 + wxz.y * 0.80) * 0.018
          + vec2(-tScaled * 0.023, tScaled * 0.018);
        vec2 uv3 = vec2(wxz.x * -0.62 - wxz.y * 0.78, wxz.x * 0.78 - wxz.y * 0.62) * 0.039
          + vec2(tScaled * 0.032, -tScaled * 0.026);
        vec2 uv4 = vec2(wxz.x * 0.34 + wxz.y * 0.94, -wxz.x * 0.94 + wxz.y * 0.34) * 0.088
          + vec2(-tScaled * 0.048, -tScaled * 0.041);

        vec2 n1 = texture2D(uWaterNormal, uv1).rg * 2.0 - 1.0;
        vec2 n2 = texture2D(uWaterNormal, uv2).rg * 2.0 - 1.0;
        vec2 n3 = texture2D(uWaterNormal, uv3).rg * 2.0 - 1.0;
        vec2 n4 = texture2D(uWaterNormal, uv4).rg * 2.0 - 1.0;

        vec2 rippleXY =
          n1 * 0.34 +
          n2 * 0.28 * detailFade +
          n3 * 0.22 * microFade +
          n4 * 0.16 * nearJetFade;

        float chopAmp = 0.30 + uWaterRoughness * 0.62;
        vec3 N = normalize(vec3(-baseSlope.x + rippleXY.x * chopAmp, 1.0, -baseSlope.y + rippleXY.y * chopAmp));

        // Schlick Fresnel sky dome reflection
        float NdotV = clamp(dot(N, V), 0.0, 1.0);
        float f0 = 0.028;
        float fresnel = f0 + (1.0 - f0) * pow(max(1.0 - NdotV, 0.0001), uFresnelPower);

        // Deep crystal sapphire troughs -> cobalt mid-slopes -> luminous emerald-turquoise sunlit crests
        float crestNorm = clamp((pixelCrest / max(uWaveHeight, 0.25)) * 0.50 + 0.46, 0.0, 1.0);
        float crestSafe = max(crestNorm, 0.0001);
        vec3 bodyBase = mix(uWaterDeep, uWaterMid, pow(crestSafe, 1.32) * 0.90);

        float backLight = pow(max(dot(V, -L), 0.0001), 2.3);
        float sunThrough = pow(crestSafe, 2.3)
          * (0.24 + backLight * 0.66)
          * max(dot(N, L) * 0.42 + 0.58, 0.0);
        vec3 subCol = mix(uWaterShallow, uWaterHighlight, 0.40);
        vec3 waterBody = bodyBase + subCol * sunThrough * 0.48;

        // Subtle crisp wave reflection tint
        vec3 R = normalize(reflect(-V, N));
        float reflElev = clamp(R.y, 0.0, 1.0);
        vec3 reflSky = mix(uSkyHorizon, uSkyZenith, pow(max(reflElev, 0.0001), 0.52));
        float reflSunDot = max(dot(R, L), 0.0001);
        vec3 reflColor = reflSky + uSunGlow * pow(reflSunDot, 9.5) * 0.36;

        // Crisp golden-white sun glitter path (broad sheen + refined micro-sparkles)
        float specBroad = pow(reflSunDot, 34.0) * 0.56;
        float specMid = pow(reflSunDot, 140.0) * 1.15;
        float specPin = pow(reflSunDot, 420.0) * 2.9;
        float sparkleGate = clamp(length(rippleXY) * 2.1, 0.20, 1.35);
        vec3 sunSpec =
          uWaterGlint * (specBroad * 0.66 + specMid * 0.52) +
          uSunColor * (specPin * sparkleGate);

        vec3 surfaceCol = mix(waterBody, reflColor, clamp(fresnel * 0.42 + 0.04, 0.0, 0.46))
          + sunSpec * (0.62 + 0.38 * detailFade);

        // Delicate organic lacy white curling crests (zero hard polygonal crescents!)
        vec4 fS1 = texture2D(uFoamMap, wxz * 0.0115 + vec2(tScaled * 0.022, -tScaled * 0.011));
        vec4 fS2 = texture2D(uFoamMap, wxz * 0.0275 + vec2(-tScaled * 0.019, tScaled * 0.021));
        float foam1 = min(fS1.r, fS1.a);
        float foam2 = min(fS2.r, fS2.a);
        float lacyFoam = foam1 * 0.58 + foam2 * 0.42;

        float crestField = crestNorm * 0.68 + lacyFoam * 0.52;
        float crestMask = smoothstep(0.76, 0.98, crestField) * smoothstep(0.18, 0.68, lacyFoam);
        float streakMask = smoothstep(0.78, 0.97, foam2) * smoothstep(0.56, 0.92, crestNorm) * 0.24;
        float whitecap = clamp(crestMask + streakMask, 0.0, 1.0) * (0.20 + 0.80 * detailFade);

        // Soft translucent turquoise sheen smoothly fading beneath lacy foam curls
        float fringe = smoothstep(0.58, 0.86, crestField) * (1.0 - crestMask) * 0.16 * detailFade;
        vec3 litCol = mix(surfaceCol, uWaterHighlight, fringe);
        litCol = mix(litCol, uWaterFoam, whitecap * 0.78);

        // Seamless directional horizon fog blend into sky dome & horizon skirt
        float fogFactor = smoothstep(uFogNear, uFogFar, dist);
        vec3 viewDir = -V;
        float viewSun = max(dot(viewDir, L), 0.0001);
        vec3 horizonFog = mix(
          uFogColor,
          mix(uSkyHorizon, uSunGlow, 0.28),
          pow(viewSun, 3.0) * 0.52
        );
        vec3 finalCol = mix(litCol, horizonFog, fogFactor);

        gl_FragColor = vec4(finalCol, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });

  return { material, uniforms };
}

function buildHorizonSkirtMaterial(THREE, waterUniforms) {
  return new THREE.ShaderMaterial({
    name: 'horizon_skirt_mat',
    uniforms: {
      uFogColor: waterUniforms.uFogColor,
      uSkyHorizon: waterUniforms.uSkyHorizon,
      uSunGlow: waterUniforms.uSunGlow,
      uSunDir: waterUniforms.uSunDir
    },
    depthWrite: true,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uFogColor;
      uniform vec3 uSkyHorizon;
      uniform vec3 uSunGlow;
      uniform vec3 uSunDir;
      varying vec3 vWorldPos;

      void main() {
        vec3 viewDir = normalize(vWorldPos - cameraPosition);
        float sunDot = max(dot(viewDir, normalize(uSunDir)), 0.0);
        vec3 col = mix(uFogColor, mix(uSkyHorizon, uSunGlow, 0.28), pow(sunDot, 3.0) * 0.52);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
}

// ---------------------------------------------------------------------------
// 6. Craggy Cliff Triplanar Filtered-Gradient Bump + Organic fBm Moss Shader
// ---------------------------------------------------------------------------
function buildCliffMaterial(THREE, textures, fallbackWhite, fallbackBump) {
  const uniforms = {
    uTime: { value: 0 },
    uCliffMap: { value: textures.stylizedCliffMap || fallbackWhite },
    uCliffBump: { value: textures.stylizedCliffBump || fallbackBump },
    uWallBase: { value: new THREE.Color(0xa6947c) },
    uWallMid: { value: new THREE.Color(0x6b625a) },
    uWallDark: { value: new THREE.Color(0x3b3d46) },
    uWallRidge: { value: new THREE.Color(0xcbb798) },
    uFoliageMain: { value: new THREE.Color(0x2a6d2e) },
    uFoliageAlt: { value: new THREE.Color(0x4c8c30) },
    uWaterShallow: { value: new THREE.Color(0x0cb8c4) },
    uSunDir: { value: new THREE.Vector3(0.64, 0.48, -0.60).normalize() },
    uSunColor: { value: new THREE.Color(0xfff4d6) },
    uSkyHorizon: { value: new THREE.Color(0xcbe8f8) },
    uFogColor: { value: new THREE.Color(0x9ed3f0) },
    uFogNear: { value: 980 },
    uFogFar: { value: 2900 }
  };

  const material = new THREE.ShaderMaterial({
    name: 'cliff_splat_mat',
    uniforms,
    fog: false,
    vertexShader: /* glsl */ `
      attribute float aAO;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vAO;

      ${TRANSFORM_NORMAL_GLSL}

      void main() {
        vec4 wp = vec4(position, 1.0);
        mat3 nMat = mat3(modelMatrix);
        #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
          nMat = nMat * mat3(instanceMatrix);
        #endif
        wp = modelMatrix * wp;
        vWorldPos = wp.xyz;
        vWorldNormal = transformNormalSafe(nMat, normal);
        vAO = aAO;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform sampler2D uCliffMap;
      uniform sampler2D uCliffBump;
      uniform vec3 uWallBase;
      uniform vec3 uWallMid;
      uniform vec3 uWallDark;
      uniform vec3 uWallRidge;
      uniform vec3 uFoliageMain;
      uniform vec3 uFoliageAlt;
      uniform vec3 uWaterShallow;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSkyHorizon;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vAO;

      ${GLSL_NOISE_3D}

      void main() {
        vec3 baseN = normalize(vWorldNormal);
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float wy = vWorldPos.y;
        float dist = length(cameraPosition - vWorldPos);

        // Two-scale world-space triplanar sampling eliminates vertical stretch AND tiling seams
        vec3 an = pow(max(abs(baseN), vec3(0.0001)), vec3(4.0));
        an /= max(an.x + an.y + an.z, 1e-4);

        vec2 uvX1 = vWorldPos.zy * 0.019;
        vec2 uvY1 = vWorldPos.xz * 0.021;
        vec2 uvZ1 = vWorldPos.xy * 0.019;
        vec2 uvX2 = vWorldPos.zy * 0.058 + vec2(0.37, 0.71);
        vec2 uvY2 = vWorldPos.xz * 0.062 + vec2(0.19, 0.53);
        vec2 uvZ2 = vWorldPos.xy * 0.058 + vec2(0.61, 0.29);

        vec3 texMacro = texture2D(uCliffMap, uvX1).rgb * an.x
          + texture2D(uCliffMap, uvY1).rgb * an.y
          + texture2D(uCliffMap, uvZ1).rgb * an.z;
        vec3 texMicro = texture2D(uCliffMap, uvX2).rgb * an.x
          + texture2D(uCliffMap, uvY2).rgb * an.y
          + texture2D(uCliffMap, uvZ2).rgb * an.z;
        vec3 rockTex = mix(texMacro, texMicro, 0.20);

        float bX0 = texture2D(uCliffBump, uvX1).r;
        float bY0 = texture2D(uCliffBump, uvY1).r;
        float bZ0 = texture2D(uCliffBump, uvZ1).r;
        float bumpMacro = bX0 * an.x + bY0 * an.y + bZ0 * an.z;
        float bumpMicro = texture2D(uCliffBump, uvX2).r * an.x
          + texture2D(uCliffBump, uvY2).r * an.y
          + texture2D(uCliffBump, uvZ2).r * an.z;
        float bumpH = bumpMacro * 0.78 + bumpMicro * 0.22;

        // Smooth mip-filtered triplanar forward-difference bump normal (zero 2x2-pixel quad blocks!)
        float bumpFade = 1.0 - smoothstep(460.0, 1850.0, dist);
        vec3 N = baseN;
        if (bumpFade > 0.02) {
          float eps = 0.011;
          vec3 gX = vec3(
            0.0,
            texture2D(uCliffBump, uvX1 + vec2(0.0, eps)).r - bX0,
            texture2D(uCliffBump, uvX1 + vec2(eps, 0.0)).r - bX0
          );
          vec3 gY = vec3(
            texture2D(uCliffBump, uvY1 + vec2(eps, 0.0)).r - bY0,
            0.0,
            texture2D(uCliffBump, uvY1 + vec2(0.0, eps)).r - bY0
          );
          vec3 gZ = vec3(
            texture2D(uCliffBump, uvZ1 + vec2(eps, 0.0)).r - bZ0,
            texture2D(uCliffBump, uvZ1 + vec2(0.0, eps)).r - bZ0,
            0.0
          );
          vec3 bumpGrad = gX * an.x + gY * an.y + gZ * an.z;
          bumpGrad -= baseN * dot(bumpGrad, baseN);
          float bStrength = 0.22 * bumpFade * 3.0; // scaled cleanly for [0..1] height delta over eps
          N = normalize(baseN - clamp(bumpGrad, vec3(-0.35), vec3(0.35)) * bStrength);
        }

        // Organic 3D fBm breakup kills any repetitive horizontal rock striping
        float macroNoise = fbm3(vWorldPos * 0.024);
        float microNoise = fbm3(vWorldPos * 0.082 + vec3(7.1, 3.3, 11.9));
        float mineralBand = sin(wy * 0.20 + macroNoise * 5.6 + rockTex.r * 2.0) * 0.5 + 0.5;
        vec3 rockTint = mix(uWallDark, uWallMid, smoothstep(0.16, 0.72, mineralBand * 0.58 + bumpMacro * 0.42));
        rockTint = mix(rockTint, uWallBase, smoothstep(0.32, 0.85, macroNoise * 0.65 + bumpH * 0.35));
        rockTint = mix(rockTint, uWallRidge, smoothstep(0.66, 0.96, bumpMacro * 0.58 + macroNoise * 0.42) * 0.72);

        vec3 rockAlbedo = mix(rockTint, rockTex * mix(uWallBase, uWallRidge, 0.46) * 1.40, 0.48);
        // Subtle crevice darkening directly from smoothed bump cavity + baked geometry AO
        float crevice = mix(0.76, 1.10, bumpH) * mix(0.64, 1.05, vAO);
        rockAlbedo *= crevice;

        // Direct sunlit rock key light + soft cool sky ambient + warm turquoise ocean under-bounce
        float rawNdl = dot(N, L);
        float directKey = smoothstep(-0.08, 0.92, rawNdl);
        float wrapKey = clamp(rawNdl * 0.5 + 0.5, 0.0, 1.0);
        vec3 keyLit = uSunColor * (0.30 + directKey * 0.96);
        vec3 skyBounce = uSkyHorizon * (0.22 + 0.28 * clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
        float seaBounceFac = (1.0 - smoothstep(0.0, 22.0, wy)) * clamp(0.72 - N.y, 0.0, 1.0);
        vec3 seaBounce = uWaterShallow * seaBounceFac * 0.30;
        vec3 litRock = rockAlbedo * (keyLit + skyBounce * 0.58) + seaBounce * rockAlbedo * 0.92;

        // Subtle dry stone highlight along angular ridges
        vec3 H = normalize(L + V);
        float ndh = max(dot(N, H), 0.0001);
        litRock += uSunColor * pow(ndh, 22.0) * 0.12 * (0.3 + 0.7 * directKey);

        // Rich wet glistening dark rock band at Y = 0..2.8m with dynamic wave-lap
        float waveLap = sin(uTime * 2.15 + vWorldPos.x * 0.09 + vWorldPos.z * 0.07) * 0.34
          + (macroNoise - 0.5) * 0.85;
        float wetMask = 1.0 - smoothstep(0.15, 2.85 + waveLap, wy);
        litRock = mix(litRock, litRock * 0.40, wetMask * 0.70);
        litRock += uSunColor * pow(ndh, 58.0) * wetMask * 0.52 * (0.25 + 0.75 * wrapKey);

        // Natural organic fBm moss strictly on flatter upward ledges & crowns (keeps vertical walls rock!)
        float vegBreak = fbm3(vWorldPos * 0.042 + vec3(2.4, 9.1, 4.7));
        float vegFine = microNoise;
        float slopeVal = N.y + (vegBreak - 0.5) * 0.28 + (bumpH - 0.5) * 0.12;
        float grassSlope = smoothstep(0.48, 0.72, slopeVal);
        float grassHeight = smoothstep(3.2 + vegBreak * 3.8, 8.2 + vegBreak * 4.5, wy);
        float creepMask = smoothstep(0.76, 0.92, vegBreak) * smoothstep(0.40, 0.64, baseN.y) * smoothstep(8.0, 16.0, wy) * 0.48;
        float vegMask = clamp(max(grassSlope * grassHeight, creepMask), 0.0, 1.0);

        vec3 mossCol = mix(uFoliageMain * 0.74, uFoliageAlt * 0.94, smoothstep(0.24, 0.82, vegFine * 0.62 + vegBreak * 0.38));
        mossCol *= mix(0.70, 1.06, vAO) * (0.52 + 0.70 * wrapKey);
        vec3 litMoss = mossCol * (0.78 + 0.28 * uSunColor) + uSkyHorizon * 0.05 * clamp(N.y, 0.0, 1.0);

        vec3 col = mix(litRock, litMoss, vegMask);

        // Smooth directional atmospheric horizon fog
        float fogFactor = smoothstep(uFogNear, uFogFar, dist);
        vec3 hazeCol = mix(uFogColor, uSkyHorizon, 0.30);
        col = mix(col, hazeCol, fogFactor);

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });

  return { material, uniforms };
}

// ---------------------------------------------------------------------------
// 7. Curved Golden Sandy Pocket Beach Shader
// ---------------------------------------------------------------------------
function buildBeachMaterial(THREE, textures, fallbackFoam, sharedUniforms) {
  const uniforms = {
    uTime: sharedUniforms.uTime,
    uFoamMap: { value: textures.foamMap || fallbackFoam },
    uSandColor: { value: new THREE.Color(0xdfc488) },
    uSandWet: { value: new THREE.Color(0xa6834c) },
    uSunDir: sharedUniforms.uSunDir,
    uSunColor: sharedUniforms.uSunColor,
    uWaterFoam: sharedUniforms.uWaterFoam,
    uSkyHorizon: sharedUniforms.uSkyHorizon,
    uFogColor: sharedUniforms.uFogColor,
    uFogNear: sharedUniforms.uFogNear,
    uFogFar: sharedUniforms.uFogFar
  };

  const material = new THREE.ShaderMaterial({
    name: 'golden_beach_mat',
    uniforms,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      ${TRANSFORM_NORMAL_GLSL}
      void main() {
        vec4 wp = vec4(position, 1.0);
        mat3 nMat = mat3(modelMatrix);
        #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
          nMat = nMat * mat3(instanceMatrix);
        #endif
        wp = modelMatrix * wp;
        vWorldPos = wp.xyz;
        vWorldNormal = transformNormalSafe(nMat, normal);
        vUv = uv;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform sampler2D uFoamMap;
      uniform vec3 uSandColor;
      uniform vec3 uSandWet;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uWaterFoam;
      uniform vec3 uSkyHorizon;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;

      ${GLSL_NOISE_3D}

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndl = clamp(dot(N, L) * 0.45 + 0.55, 0.0, 1.0);

        // Fine natural coral sand variation & subtle wind ripples
        float grain = vnoise2(vWorldPos.xz * 1.45) * 0.07 + 0.965;
        float ripple = sin(vWorldPos.x * 1.6 + vWorldPos.z * 0.7) * 0.018 + 1.0;
        float wet = 1.0 - smoothstep(0.10, 1.95, vWorldPos.y);
        vec3 col = mix(uSandColor * grain * ripple, uSandWet, wet * 0.70) * (0.80 + 0.28 * ndl);

        // Subtle wet-sand sun specular glint
        vec3 H = normalize(L + V);
        col += uSunColor * pow(max(dot(N, H), 0.0001), 46.0) * wet * 0.36;

        // Animated lapping lacy surf swash along the shoreline
        float swashWave = sin(uTime * 1.55 + vWorldPos.z * 0.065) * 0.16;
        float edgeBand = 1.0 - smoothstep(0.04, 0.46, abs(vWorldPos.y - (0.34 + swashWave)));
        vec4 fS = texture2D(uFoamMap, vWorldPos.xz * 0.048 + vec2(uTime * 0.022, -uTime * 0.014));
        float lacy = min(fS.r, fS.a);
        col = mix(col, uWaterFoam, edgeBand * (0.25 + lacy * 0.75) * 0.85);

        float dist = length(cameraPosition - vWorldPos);
        col = mix(col, mix(uFogColor, uSkyHorizon, 0.30), smoothstep(uFogNear, uFogFar, dist));

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });

  return { material, uniforms };
}

// ---------------------------------------------------------------------------
// 8. Glowing Crystal Turquoise Lagoon + Underwater Caustics + Pulsing Surf Rings
// ---------------------------------------------------------------------------
function buildShallowHaloMaterial(THREE, textures, fallbackFoam, fallbackCaustics, waterUniforms) {
  const uniforms = {
    uTime: waterUniforms.uTime,
    uWaveHeight: waterUniforms.uWaveHeight,
    uWaveSpeed: waterUniforms.uWaveSpeed,
    uWaterShallow: waterUniforms.uWaterShallow,
    uWaterHighlight: waterUniforms.uWaterHighlight,
    uWaterFoam: waterUniforms.uWaterFoam,
    uSunColor: waterUniforms.uSunColor,
    uFogColor: waterUniforms.uFogColor,
    uFogNear: waterUniforms.uFogNear,
    uFogFar: waterUniforms.uFogFar,
    uFoamMap: { value: textures.foamMap || fallbackFoam },
    uCausticsMap: { value: textures.causticsMap || fallbackCaustics }
  };

  return new THREE.ShaderMaterial({
    name: 'shallow_halo_mat',
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uWaveHeight;
      uniform float uWaveSpeed;
      varying vec2 vUv;
      varying vec2 vWxz;
      varying float vDist;
      ${SHARED_WAVE_GLSL}
      void main() {
        vec4 wp = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
        #endif
        wp = modelMatrix * wp;
        float tScaled = uTime * uWaveSpeed;
        float distVert = length(wp.xz - cameraPosition.xz);
        float waveAtten = 1.0 - smoothstep(1050.0, 2650.0, distVert);
        wp.y = evalWaveHeight(wp.xz, tScaled, uWaveHeight) * waveAtten + 0.27;
        vUv = uv;
        vWxz = wp.xz;
        vDist = distVert;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uWaveSpeed;
      uniform vec3 uWaterShallow;
      uniform vec3 uWaterHighlight;
      uniform vec3 uWaterFoam;
      uniform vec3 uSunColor;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      uniform sampler2D uFoamMap;
      uniform sampler2D uCausticsMap;
      varying vec2 vUv;
      varying vec2 vWxz;
      varying float vDist;

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0) discard;

        float tScaled = uTime * uWaveSpeed;
        vec4 s1 = texture2D(uFoamMap, vWxz * 0.020 + vec2(tScaled * 0.021, -tScaled * 0.015));
        vec4 s2 = texture2D(uFoamMap, vWxz * 0.044 + vec2(-tScaled * 0.026, tScaled * 0.020));
        float n1 = min(s1.r, s1.a);
        float n2 = min(s2.r, s2.a);
        float swirl = n1 * 0.58 + n2 * 0.42;

        // Dual counter-drifting shimmering underwater sunlight caustics web
        float c1 = texture2D(uCausticsMap, vWxz * 0.032 + vec2(tScaled * 0.032, tScaled * 0.019)).r;
        float c2 = texture2D(uCausticsMap, vWxz * 0.047 + vec2(-tScaled * 0.024, tScaled * 0.036)).r;
        float caustics = smoothstep(0.32, 0.92, c1 * 0.55 + c2 * 0.55);

        float innerGlow = 1.0 - smoothstep(0.18, 0.88, r);
        vec3 baseCol = mix(uWaterShallow, uWaterHighlight, innerGlow * 0.68 + swirl * 0.22);
        baseCol += mix(uWaterHighlight, uSunColor, 0.42) * caustics * innerGlow * 0.46;

        // Crisp pulsing white breaking surf rings hugging every island/arch/boulder
        float pulseA = fract(tScaled * 0.14);
        float ringA = exp(-abs(r - 0.34 - pulseA * 0.42) * 28.0) * (1.0 - pulseA) * 0.86;
        float ring1 = 1.0 - smoothstep(0.018, 0.070, abs(r - 0.46 + n1 * 0.095 - 0.04));
        float ring2 = 1.0 - smoothstep(0.016, 0.062, abs(r - 0.66 + n2 * 0.115 - 0.04));
        float surfMask = clamp(ring1 * 0.92 + ring2 * 0.56 + ringA * (swirl * 0.62 + 0.42), 0.0, 1.0);

        vec3 col = mix(baseCol, uWaterFoam, surfMask * 0.94);

        float outerFade = 1.0 - smoothstep(0.45, 0.98, r);
        float alpha = clamp(outerFade * 0.78 + ring1 * 0.52 + ring2 * 0.32, 0.0, 0.95);

        float fogFactor = smoothstep(uFogNear, uFogFar, vDist);
        col = mix(col, uFogColor, fogFactor);
        alpha *= (1.0 - fogFactor * 0.85);

        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
}

// ---------------------------------------------------------------------------
// 9. Tropical Palm Trunks, Feathery Fronds & Layered Hillside Bush Clusters
// ---------------------------------------------------------------------------
function buildPalmTrunkMaterial(THREE, sharedUniforms) {
  return new THREE.ShaderMaterial({
    name: 'palm_trunk_mat',
    uniforms: {
      uTime: sharedUniforms.uTime,
      uSunDir: sharedUniforms.uSunDir,
      uSunColor: sharedUniforms.uSunColor,
      uFogColor: sharedUniforms.uFogColor,
      uFogNear: sharedUniforms.uFogNear,
      uFogFar: sharedUniforms.uFogFar
    },
    fog: false,
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      ${TRANSFORM_NORMAL_GLSL}
      void main() {
        vec4 wp = vec4(position, 1.0);
        mat3 nMat = mat3(modelMatrix);
        float hFac = uv.y * uv.y;
        #ifdef USE_INSTANCING
          float instSeed = instanceMatrix[3].x * 0.04 + instanceMatrix[3].z * 0.03;
          float iSway = sin(uTime * 1.4 + instSeed) * 0.45 * hFac;
          wp.x += iSway;
          wp.z += iSway * 0.48;
          wp = instanceMatrix * wp;
          nMat = nMat * mat3(instanceMatrix);
        #endif
        wp = modelMatrix * wp;
        vWorldPos = wp.xyz;
        vWorldNormal = transformNormalSafe(nMat, normal);
        vUv = uv;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uSunDir);
        float ndl = clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
        float rings = sin(vUv.y * 62.0) * 0.11 + 0.94;
        vec3 darkBark = vec3(0.16, 0.11, 0.06);
        vec3 warmBark = vec3(0.42, 0.30, 0.18);
        vec3 col = mix(darkBark, warmBark, ndl) * rings * mix(vec3(1.0), uSunColor, 0.18);
        float dist = length(cameraPosition - vWorldPos);
        col = mix(col, uFogColor, smoothstep(uFogNear, uFogFar, dist));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
}

function buildPalmFrondMaterial(THREE, palmFrondTex, sharedUniforms) {
  return new THREE.ShaderMaterial({
    name: 'palm_frond_mat',
    uniforms: {
      uTime: sharedUniforms.uTime,
      uMap: { value: palmFrondTex },
      uSunDir: sharedUniforms.uSunDir,
      uSunColor: sharedUniforms.uSunColor,
      uFoliageMain: sharedUniforms.uFoliageMain,
      uFoliageAlt: sharedUniforms.uFoliageAlt,
      uFogColor: sharedUniforms.uFogColor,
      uFogNear: sharedUniforms.uFogNear,
      uFogFar: sharedUniforms.uFogFar
    },
    side: THREE.DoubleSide,
    fog: false,
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vTip;
      varying float vSeed;
      ${TRANSFORM_NORMAL_GLSL}
      void main() {
        float tip = uv.x;
        vec4 wp = vec4(position, 1.0);
        mat3 nMat = mat3(modelMatrix);
        float instSeed = 0.0;
        #ifdef USE_INSTANCING
          instSeed = instanceMatrix[3].x * 0.04 + instanceMatrix[3].z * 0.03;
          float crownSway = sin(uTime * 1.4 + instSeed) * 0.45;
          float flutter = sin(uTime * 2.75 + instSeed + tip * 3.4) * 0.30 * tip;
          wp.x += crownSway + flutter * 0.62;
          wp.y += flutter * 0.48;
          wp.z += crownSway * 0.48;
          wp = instanceMatrix * wp;
          nMat = nMat * mat3(instanceMatrix);
        #endif
        wp = modelMatrix * wp;
        vUv = uv;
        vTip = tip;
        vSeed = fract(sin(instSeed * 12.9898) * 43758.5453);
        vWorldPos = wp.xyz;
        vWorldNormal = transformNormalSafe(nMat, normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uFoliageMain;
      uniform vec3 uFoliageAlt;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vTip;
      varying float vSeed;
      void main() {
        vec4 tex = texture2D(uMap, vUv);
        if (tex.a < 0.42) discard;

        vec3 N = normalize(vWorldNormal) * (gl_FrontFacing ? 1.0 : -1.0);
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndl = abs(dot(N, L)) * 0.48 + 0.52;
        float translucency = pow(max(dot(V, -L), 0.0), 3.0) * 0.28 * vTip;

        vec3 biomeLeaf = mix(uFoliageMain * 0.85, uFoliageAlt * 1.05, smoothstep(0.18, 0.86, vTip * 0.72 + vSeed * 0.36));
        vec3 col = mix(tex.rgb * 1.05, biomeLeaf * 1.15, 0.42) * (0.68 + 0.48 * ndl);
        col += uSunColor * uFoliageAlt * translucency;

        float dist = length(cameraPosition - vWorldPos);
        col = mix(col, uFogColor, smoothstep(uFogNear, uFogFar, dist));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
}

function buildBushMaterial(THREE, foliageClusterTex, sharedUniforms) {
  return new THREE.ShaderMaterial({
    name: 'tropical_bush_mat',
    uniforms: {
      uTime: sharedUniforms.uTime,
      uMap: { value: foliageClusterTex },
      uSunDir: sharedUniforms.uSunDir,
      uSunColor: sharedUniforms.uSunColor,
      uFoliageMain: sharedUniforms.uFoliageMain,
      uFoliageAlt: sharedUniforms.uFoliageAlt,
      uSkyHorizon: sharedUniforms.uSkyHorizon,
      uFogColor: sharedUniforms.uFogColor,
      uFogNear: sharedUniforms.uFogNear,
      uFogFar: sharedUniforms.uFogFar
    },
    side: THREE.DoubleSide,
    fog: false,
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vSeed;
      varying float vH;
      ${TRANSFORM_NORMAL_GLSL}
      void main() {
        vec4 wp = vec4(position, 1.0);
        mat3 nMat = mat3(modelMatrix);
        float instSeed = 0.0;
        float topFac = clamp(uv.y, 0.0, 1.0);
        #ifdef USE_INSTANCING
          instSeed = instanceMatrix[3].x * 0.07 + instanceMatrix[3].z * 0.05;
          float sway = sin(uTime * 1.65 + instSeed + position.x * 0.4) * 0.18 * topFac;
          wp.x += sway;
          wp.z += sway * 0.6;
          wp = instanceMatrix * wp;
          nMat = nMat * mat3(instanceMatrix);
        #endif
        wp = modelMatrix * wp;
        vUv = uv;
        vH = topFac;
        vSeed = fract(sin(instSeed * 41.321) * 43758.5453);
        vWorldPos = wp.xyz;
        // Blend card normal strongly upward for lush rounded shrub-crown shading
        vec3 rawN = transformNormalSafe(nMat, normal);
        vWorldNormal = normalize(mix(rawN, normalize(vec3(rawN.x * 0.45, 0.92, rawN.z * 0.45)), 0.68));
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uFoliageMain;
      uniform vec3 uFoliageAlt;
      uniform vec3 uSkyHorizon;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vSeed;
      varying float vH;
      void main() {
        vec4 tex = texture2D(uMap, vUv);
        if (tex.a < 0.42) discard;

        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uSunDir);
        float ndl = clamp(dot(N, L) * 0.45 + 0.55, 0.0, 1.0);
        // Dark emerald underside -> warm sunlit olive crowns!
        vec3 bushTone = mix(uFoliageMain * 0.58, uFoliageAlt * 0.95, smoothstep(0.18, 0.92, vH * 0.68 + vSeed * 0.36));
        vec3 col = mix(tex.rgb * bushTone * 1.45, bushTone * (0.76 + 0.48 * ndl), 0.52);
        col = col * (0.48 + 0.62 * vH) * mix(vec3(0.92, 0.98, 1.02), uSunColor, ndl * 0.45);
        col += uSkyHorizon * 0.045 * clamp(N.y, 0.0, 1.0);

        float dist = length(cameraPosition - vWorldPos);
        col = mix(col, uFogColor, smoothstep(uFogNear, uFogFar, dist));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
}

// ---------------------------------------------------------------------------
// 10. Animated Cascading White Waterfalls + Base Mist Clouds
// ---------------------------------------------------------------------------
function buildWaterfallMaterial(THREE, waterfallTex, sharedUniforms) {
  return new THREE.ShaderMaterial({
    name: 'cliff_waterfall_mat',
    uniforms: {
      uTime: sharedUniforms.uTime,
      uMap: { value: waterfallTex },
      uWaterFoam: sharedUniforms.uWaterFoam,
      uWaterShallow: sharedUniforms.uWaterShallow,
      uSunColor: sharedUniforms.uSunColor,
      uFogColor: sharedUniforms.uFogColor,
      uFogNear: sharedUniforms.uFogNear,
      uFogFar: sharedUniforms.uFogFar
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
        #endif
        wp = modelMatrix * wp;
        vUv = uv;
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform sampler2D uMap;
      uniform vec3 uWaterFoam;
      uniform vec3 uWaterShallow;
      uniform vec3 uSunColor;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      varying vec2 vUv;
      varying vec3 vWorldPos;

      void main() {
        // Two downward scrolling foam streak layers
        vec2 uv1 = vec2(vUv.x, vUv.y * 1.4 + uTime * 1.15);
        vec2 uv2 = vec2(vUv.x * 1.6 + 0.25, vUv.y * 2.2 + uTime * 1.72);
        vec4 s1 = texture2D(uMap, uv1);
        vec4 s2 = texture2D(uMap, uv2);
        float streak = clamp((s1.r * 0.58 + s2.r * 0.42) * 1.18, 0.0, 1.0);

        // Soft feathered sides & top spill lip so water pours organically out of cliff ravine
        float edgeX = pow(max(sin(vUv.x * 3.14159265), 0.0), 0.72);
        float topFade = smoothstep(1.0, 0.88, vUv.y);
        float botSpray = 1.0 - smoothstep(0.0, 0.26, vUv.y);
        float alpha = clamp((streak * 0.74 + 0.28 + botSpray * 0.35) * edgeX * topFade, 0.0, 0.94);
        if (alpha < 0.02) discard;

        vec3 col = mix(uWaterShallow * 1.15, uWaterFoam, smoothstep(0.18, 0.76, streak + botSpray * 0.42));
        col += uSunColor * 0.14 * (1.0 - vUv.y * 0.5);

        float dist = length(cameraPosition - vWorldPos);
        float fogF = smoothstep(uFogNear, uFogFar, dist);
        col = mix(col, uFogColor, fogF);
        alpha *= (1.0 - fogF * 0.85);

        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
}

function buildWaterfallMistMaterial(THREE, softTex, sharedUniforms) {
  return new THREE.ShaderMaterial({
    name: 'waterfall_mist_mat',
    uniforms: {
      uTime: sharedUniforms.uTime,
      uMap: { value: softTex },
      uWaterFoam: sharedUniforms.uWaterFoam,
      uFogColor: sharedUniforms.uFogColor,
      uFogNear: sharedUniforms.uFogNear,
      uFogFar: sharedUniforms.uFogFar
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = vec4(position, 1.0);
        float seed = 0.0;
        #ifdef USE_INSTANCING
          seed = instanceMatrix[3].x * 0.07;
          wp.y += sin(uTime * 1.8 + seed) * 0.8;
          wp = instanceMatrix * wp;
        #endif
        wp = modelMatrix * wp;
        vUv = uv;
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform vec3 uWaterFoam;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vec4 tex = texture2D(uMap, vUv);
        float radial = 1.0 - smoothstep(0.08, 0.50, length(vUv - 0.5));
        float alpha = tex.a * radial * 0.62;
        if (alpha < 0.015) discard;
        float dist = length(cameraPosition - vWorldPos);
        float fogF = smoothstep(uFogNear, uFogFar, dist);
        vec3 col = mix(uWaterFoam, uFogColor, fogF);
        alpha *= (1.0 - fogF * 0.85);
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
}

// ---------------------------------------------------------------------------
// 11. Lighthouse Beacon, Sailboat Sails & Outer-Flank Speed Streaks
// ---------------------------------------------------------------------------
function buildBeaconMaterial(THREE) {
  return new THREE.ShaderMaterial({
    name: 'lighthouse_beacon_mat',
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(0xffe194) }
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying float vCore;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      ${TRANSFORM_NORMAL_GLSL}
      void main() {
        vUv = uv;
        vCore = position.x * position.x + position.z * position.z;
        vec4 wp = vec4(position, 1.0);
        mat3 nMat = mat3(modelMatrix);
        #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
          nMat = nMat * mat3(instanceMatrix);
        #endif
        wp = modelMatrix * wp;
        vWorldPos = wp.xyz;
        vWorldNormal = transformNormalSafe(nMat, normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      varying vec2 vUv;
      varying float vCore;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        float pulse = 0.88 + 0.12 * sin(uTime * 3.8);
        float isCore = 1.0 - smoothstep(1.8, 3.6, sqrt(vCore));
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        // Soft silhouette fade kills sharp cone triangle edges!
        float edgeFade = pow(clamp(abs(dot(N, V)), 0.0, 1.0), 1.9);
        float beamFade = pow(clamp(vUv.y, 0.0, 1.0), 2.8) * 0.16 * edgeFade;
        float alpha = clamp(mix(beamFade, 0.88, isCore) * pulse, 0.0, 0.90);
        vec3 col = mix(uColor, vec3(1.0, 0.97, 0.84), isCore) * (0.85 + 0.45 * isCore);
        gl_FragColor = vec4(col * alpha, alpha);
        #include <colorspace_fragment>
      }
    `
  });
}

function buildSailMaterial(THREE, sharedUniforms) {
  return new THREE.ShaderMaterial({
    name: 'sailboat_sail_mat',
    uniforms: {
      uTime: sharedUniforms.uTime,
      uSunDir: sharedUniforms.uSunDir,
      uSunColor: sharedUniforms.uSunColor,
      uFogColor: sharedUniforms.uFogColor,
      uFogNear: sharedUniforms.uFogNear,
      uFogFar: sharedUniforms.uFogFar
    },
    side: THREE.DoubleSide,
    fog: false,
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      ${TRANSFORM_NORMAL_GLSL}
      void main() {
        vec4 wp = vec4(position, 1.0);
        mat3 nMat = mat3(modelMatrix);
        #ifdef USE_INSTANCING
          float seed = instanceMatrix[3].x * 0.05;
          wp.x += sin(uTime * 2.4 + seed + wp.y * 0.4) * 0.12 * clamp(vUv.x, 0.0, 1.0);
          wp = instanceMatrix * wp;
          nMat = nMat * mat3(instanceMatrix);
        #endif
        wp = modelMatrix * wp;
        vWorldPos = wp.xyz;
        vWorldNormal = transformNormalSafe(nMat, normal);
        vUv = uv;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      void main() {
        vec3 N = normalize(vWorldNormal) * (gl_FrontFacing ? 1.0 : -1.0);
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndl = abs(dot(N, L)) * 0.42 + 0.58;
        float backlight = pow(max(dot(V, -L), 0.0), 2.5) * 0.32;
        vec3 canvas = vec3(0.97, 0.96, 0.92);
        vec3 col = canvas * (0.76 + 0.34 * ndl) * mix(vec3(1.0), uSunColor, 0.25) + uSunColor * backlight;
        float dist = length(cameraPosition - vWorldPos);
        col = mix(col, uFogColor, smoothstep(uFogNear, uFogFar, dist));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
}

function buildSpeedStreakMaterial(THREE) {
  return new THREE.ShaderMaterial({
    name: 'speed_streak_mat',
    uniforms: {
      uOpacity: { value: 0.20 },
      uColor: { value: new THREE.Color(0xeef8ff) }
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 wp = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
        #endif
        wp = modelMatrix * wp;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      uniform vec3 uColor;
      varying vec2 vUv;
      void main() {
        // Soft tapered wind-streak profile (zero blocky ends!)
        float across = sin(vUv.x * 3.14159265);
        float along = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.65, vUv.y);
        float alpha = across * along * uOpacity;
        if (alpha < 0.006) discard;
        gl_FragColor = vec4(uColor, alpha);
        #include <colorspace_fragment>
      }
    `
  });
}

// ---------------------------------------------------------------------------
// High-Detail Sculpted Cliff Archetypes + O(1) Surface Height/Normal Grids
// ---------------------------------------------------------------------------

/**
 * Bakes a fast local (lx, lz) -> { y, ny } surface lookup grid directly from geometry vertices
 * so palms, bushes, and lighthouses ground flush onto rock/sand with zero floating.
 */
function bakeSurfaceGrid(geom, radiusBound, gridRes = 24) {
  const pos = geom.attributes.position;
  const nrm = geom.attributes.normal;
  const maxY = new Float32Array(gridRes * gridRes);
  const topNY = new Float32Array(gridRes * gridRes);
  maxY.fill(-999);
  topNY.fill(0);

  const invSpan = gridRes / (radiusBound * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const gx = Math.floor((x + radiusBound) * invSpan);
    const gz = Math.floor((z + radiusBound) * invSpan);
    if (gx >= 0 && gx < gridRes && gz >= 0 && gz < gridRes) {
      const idx = gz * gridRes + gx;
      if (y > maxY[idx]) {
        maxY[idx] = y;
        topNY[idx] = nrm ? nrm.getY(i) : 1;
      }
    }
  }

  return {
    radiusBound,
    gridRes,
    maxY,
    topNY,
    sample(lx, lz) {
      const gx = clampNum(Math.floor((lx + radiusBound) * invSpan), 0, gridRes - 1);
      const gz = clampNum(Math.floor((lz + radiusBound) * invSpan), 0, gridRes - 1);
      const idx = gz * gridRes + gx;
      return { y: maxY[idx], ny: topNY[idx] };
    }
  };
}

/**
 * Archetype A: Grand craggy coastal promontory with eroded vertical strata gullies,
 * sea-level undercut notch, warped stepped ledges, and sloping cove shoulder (+X).
 */
function buildHeadlandAGeometry(THREE, seed = 1047) {
  const segR = 52;
  const segY = 24;
  const baseRadius = 62;
  const maxHeight = 76;
  const geom = new THREE.CylinderGeometry(1, 1, 1, segR, segY, false);
  const p = geom.attributes.position;
  const ao = new Float32Array(p.count);

  for (let i = 0; i < p.count; i++) {
    const ox = p.getX(i);
    const oy = p.getY(i); // -0.5 .. +0.5
    const oz = p.getZ(i);
    const ang = Math.atan2(oz, ox);
    const rOrig = Math.hypot(ox, oz);
    const hNorm = clampNum(oy + 0.5, 0, 1);

    // Sculpted asymmetric cape silhouette
    const lobe =
      1.0 +
      0.26 * Math.sin(ang * 2.0 + seed * 0.11) +
      0.17 * Math.cos(ang * 3.0 - seed * 0.19) +
      0.11 * Math.sin(ang * 5.0 + 0.7) +
      0.06 * Math.cos(ang * 9.0 - 1.2);

    // Deep angular vertical strata ridges & eroded gullies via 3D ridged noise
    const nx = Math.cos(ang) * 1.9;
    const nz = Math.sin(ang) * 1.9;
    const gully = ridged3D(nx * 1.4, hNorm * 1.1, nz * 1.4, 3, seed);
    const crag = fbm3D(nx * 2.8, hNorm * 3.4, nz * 2.8, 3, seed + 17) - 0.5;
    const verticalRib = Math.pow(Math.abs(Math.sin(ang * 7.0 + crag * 2.2)), 0.72);

    // Natural wave-cut sea-level undercut notch right at Y = 0..4m + irregular warped strata shelves
    const undercut = hNorm < 0.08
      ? lerp(1.18, 0.90, hNorm / 0.08)
      : hNorm < 0.15
        ? lerp(0.90, 1.04, (hNorm - 0.08) / 0.07)
        : 1.0;

    // Warp shelf heights organically by noise so ledges are NEVER flat birthday-cake rings!
    const hWarped = hNorm + crag * 0.14;
    const ledgeWave = Math.sin(hWarped * Math.PI * 6.5) * 0.065 + Math.cos(hWarped * Math.PI * 11.0) * 0.032;
    const taper =
      hNorm < 0.15
        ? undercut
        : hNorm > 0.85
          ? lerp(0.72, 0.44, (hNorm - 0.85) / 0.15)
          : lerp(1.04, 0.72, (hNorm - 0.15) / 0.70) + ledgeWave;

    const carve = 0.76 + 0.24 * gully + 0.12 * verticalRib + crag * 0.18;
    const rScale = rOrig * baseRadius * lobe * carve * taper;

    let y = lerp(-8.0, maxHeight, hNorm);
    // Natural undulating forested crown
    if (hNorm > 0.86) {
      const capNoise = fbm3D(ox * 2.2, 0.5, oz * 2.2, 3, seed + 91) - 0.5;
      y += capNoise * 16.0 * (1.0 - rOrig * 0.25) + 4.5 * Math.sin(ang * 2.0 + 0.8) * rOrig;
    } else {
      y += crag * 5.2 * (1.0 - Math.abs(hNorm - 0.5) * 1.4);
    }

    // Slope seaward (+X) flank gently down to cradle pocket beach coves
    const coveSlope = clampNum(Math.cos(ang) * 0.5 + 0.5, 0, 1);
    y -= coveSlope * coveSlope * 21.0 * hNorm;

    p.setXYZ(i, Math.cos(ang) * rScale, y, Math.sin(ang) * rScale);
    const gullyAO = lerp(0.56, 1.0, gully);
    const baseAO = lerp(0.62, 1.0, smooth01(hNorm * 2.4));
    const notchAO = hNorm > 0.04 && hNorm < 0.16 ? 0.76 : 1.0;
    ao[i] = clampNum(gullyAO * baseAO * notchAO, 0.45, 1.0);
  }

  geom.setAttribute('aAO', new THREE.BufferAttribute(ao, 1));
  geom.computeVertexNormals();
  return { geom, grid: bakeSurfaceGrid(geom, baseRadius * 1.55, 28) };
}

/**
 * Archetype B: Dramatic twin-spire steep sea ridge / bluff with carved central waterfall ravine.
 */
function buildHeadlandBGeometry(THREE, seed = 2137) {
  const segR = 48;
  const segY = 22;
  const baseRadius = 56;
  const maxHeight = 86;
  const geom = new THREE.CylinderGeometry(1, 1, 1, segR, segY, false);
  const p = geom.attributes.position;
  const ao = new Float32Array(p.count);

  for (let i = 0; i < p.count; i++) {
    const ox = p.getX(i);
    const oy = p.getY(i);
    const oz = p.getZ(i);
    const ang = Math.atan2(oz, ox);
    const rOrig = Math.hypot(ox, oz);
    const hNorm = clampNum(oy + 0.5, 0, 1);

    // Elongated ridge along Z with dramatic central ravine facing +X (ideal waterfall chute!)
    const ridgeStretch = 1.0 + 0.28 * Math.sin(ang) * Math.sin(ang);
    const ravineAng = Math.exp(-Math.pow(ang, 2.0) * 6.5); // deep gully right at ang = 0 (+X)!
    const nx = Math.cos(ang) * 2.2;
    const nz = Math.sin(ang) * 2.2;
    const crag = fbm3D(nx * 2.1, hNorm * 2.8, nz * 2.1, 3, seed) - 0.5;
    const ridge = ridged3D(nx * 1.8, hNorm * 1.6, nz * 1.8, 3, seed + 41);

    const undercut = hNorm < 0.09
      ? lerp(1.22, 0.88, hNorm / 0.09)
      : hNorm < 0.16
        ? lerp(0.88, 1.02, (hNorm - 0.09) / 0.07)
        : 1.0;

    const hWarp = hNorm + crag * 0.16;
    const ledge = Math.sin(hWarp * Math.PI * 5.2) * 0.055;
    const taper = hNorm < 0.16
      ? undercut
      : lerp(1.02, 0.54, (hNorm - 0.16) / 0.84) + ledge;

    // Carve concave ravine indentation cleanly into seaward face
    const ravineCarve = 1.0 - ravineAng * (0.28 + 0.14 * hNorm);
    const rScale = rOrig * baseRadius * ridgeStretch * (0.76 + 0.26 * ridge + crag * 0.18) * taper * ravineCarve;

    let y = lerp(-8.0, maxHeight, hNorm);
    // Twin jagged peaks at z = -/+ leaving a dramatic notched saddle at z = 0 for the waterfall lip!
    const twinShape = Math.sin(ang) * Math.sin(ang);
    const saddleDrop = Math.exp(-Math.pow(oz / Math.max(rOrig, 0.001), 2.0) * 4.2) * 26.0;
    if (hNorm > 0.72) {
      const kTop = (hNorm - 0.72) / 0.28;
      y += (twinShape * 14.0 - saddleDrop + (crag * 12.0)) * kTop;
    }
    // Lower the waterfall lip specifically along ang = 0 (+X)
    y -= ravineAng * 16.0 * hNorm;

    p.setXYZ(i, Math.cos(ang) * rScale, y, Math.sin(ang) * rScale);
    const ravAO = 1.0 - ravineAng * 0.34;
    ao[i] = clampNum(lerp(0.56, 1.0, ridge) * lerp(0.64, 1.0, smooth01(hNorm * 2.2)) * ravAO, 0.42, 1.0);
  }

  geom.setAttribute('aAO', new THREE.BufferAttribute(ao, 1));
  geom.computeVertexNormals();
  return { geom, grid: bakeSurfaceGrid(geom, baseRadius * 1.65, 28) };
}

/**
 * Archetype C: Tropical karst sea stack / islet — wave-carved overhang undercut at waterline,
 * angular strata fins, and lush domed rock crown.
 */
function buildSeaStackCGeometry(THREE, seed = 3191) {
  const segR = 38;
  const segY = 18;
  const baseRadius = 31;
  const maxHeight = 44;
  const geom = new THREE.CylinderGeometry(1, 1, 1, segR, segY, false);
  const p = geom.attributes.position;
  const ao = new Float32Array(p.count);

  for (let i = 0; i < p.count; i++) {
    const ox = p.getX(i);
    const oy = p.getY(i);
    const oz = p.getZ(i);
    const ang = Math.atan2(oz, ox);
    const rOrig = Math.hypot(ox, oz);
    const hNorm = clampNum(oy + 0.5, 0, 1);

    const lobe =
      1.0 +
      0.24 * Math.sin(ang * 2.0 + seed * 0.09) +
      0.16 * Math.cos(ang * 4.0 - 0.6) +
      0.10 * Math.sin(ang * 7.0 + 1.3);

    const nx = Math.cos(ang) * 2.0;
    const nz = Math.sin(ang) * 2.0;
    const crag = fbm3D(nx * 2.4, hNorm * 3.0, nz * 2.4, 3, seed) - 0.5;
    const ridge = ridged3D(nx * 1.7, hNorm * 1.9, nz * 1.7, 3, seed + 23);

    // Classic karst mushroom undercut right at tide level!
    let profile = 1.0;
    if (hNorm < 0.14) profile = lerp(1.16, 0.72, hNorm / 0.14);
    else if (hNorm < 0.42) profile = lerp(0.72, 1.10, smooth01((hNorm - 0.14) / 0.28));
    else profile = lerp(1.10, 0.64, (hNorm - 0.42) / 0.58) + Math.sin((hNorm + crag * 0.14) * Math.PI * 5.0) * 0.06;

    const rScale = rOrig * baseRadius * lobe * (0.78 + 0.26 * ridge + crag * 0.16) * profile;
    let y = lerp(-6.0, maxHeight, hNorm);
    if (hNorm > 0.85) {
      // Domed uneven karst cap
      y += (1.0 - rOrig * 0.6) * 7.5 + crag * 8.0;
    }

    p.setXYZ(i, Math.cos(ang) * rScale, y, Math.sin(ang) * rScale);
    const underAO = hNorm < 0.22 ? lerp(0.60, 0.96, hNorm / 0.22) : 1.0;
    ao[i] = clampNum(lerp(0.60, 1.0, ridge) * underAO, 0.44, 1.0);
  }

  geom.setAttribute('aAO', new THREE.BufferAttribute(ao, 1));
  geom.computeVertexNormals();
  return { geom, grid: bakeSurfaceGrid(geom, baseRadius * 1.55, 22) };
}

/**
 * Grand natural coastal rock arch spanning local Z = -46..+46m, soaring to Y = 58m.
 */
function buildRockArchGeometry(THREE, seed = 4409) {
  const segU = 34; // along arch curve
  const segV = 16; // around cross section
  const span = 46;
  const crownY = 56;
  const pos = [];
  const uv = [];
  const ao = [];
  const idx = [];

  for (let i = 0; i <= segU; i++) {
    const u = i / segU; // 0 -> 1 across arch
    const theta = u * Math.PI; // 0 .. PI
    const zCenter = -Math.cos(theta) * span;
    const yCenter = Math.sin(theta) * crownY - 6.0;
    // Slight organic S-curve twist along arch
    const xCenter = Math.sin(theta * 2.0) * 5.0;

    // Tangent in YZ plane
    const tz = Math.sin(theta) * span;
    const ty = Math.cos(theta) * crownY;
    const tLen = Math.hypot(tz, ty) || 1;
    const nz = -ty / tLen;
    const ny = tz / tLen;

    // Thick rock piers flaring strongly at base into the sea, slightly slimmer at crown
    const archThick = lerp(19.5, 11.2, Math.sin(theta));
    const widthX = lerp(24.0, 14.5, Math.sin(theta));

    for (let j = 0; j <= segV; j++) {
      const v = j / segV;
      const phi = v * Math.PI * 2;
      const cp = Math.cos(phi);
      const sp = Math.sin(phi);

      const nVal = ridged3D(cp * 1.4, u * 3.8, sp * 1.4, 3, seed);
      const crag = fbm3D(cp * 2.2, u * 5.0, sp * 2.2, 3, seed + 19) - 0.5;
      const rough = 0.78 + 0.30 * nVal + crag * 0.24;

      const lx = xCenter + cp * widthX * rough;
      const rad = sp * archThick * rough;
      const ly = yCenter + ny * rad;
      const lz = zCenter + nz * rad;

      pos.push(lx, ly, lz);
      uv.push(u * 4.0, v * 2.0);
      // Darken underside of vault slightly for awesome grounded contrast!
      const underVault = sp < -0.15 ? 0.62 : 1.0;
      ao.push(clampNum(lerp(0.60, 1.0, nVal) * underVault, 0.44, 1.0));
    }
  }

  for (let i = 0; i < segU; i++) {
    for (let j = 0; j < segV; j++) {
      const a = i * (segV + 1) + j;
      const b = a + segV + 1;
      const c = a + 1;
      const d = b + 1;
      idx.push(a, b, c, b, d, c);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geom.setAttribute('aAO', new THREE.Float32BufferAttribute(ao, 1));
  geom.setIndex(idx);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Curved golden sandy pocket beach sloping naturally into shallow turquoise water.
 */
function buildBeachGeometry(THREE) {
  const segX = 20;
  const segZ = 16;
  const geom = new THREE.PlaneGeometry(58, 92, segX, segZ);
  geom.rotateX(-Math.PI / 2);
  const p = geom.attributes.position;

  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i); // -29 inland .. +29 seaward
    const z = p.getZ(i); // -46 .. +46
    const u = (x + 29) / 58;
    const v = z / 46;
    const arcX = x - v * v * 14.0 + Math.sin(v * Math.PI) * 3.0;
    const endMask = Math.max(0, 1.0 - Math.pow(Math.abs(v), 2.15));
    const slopeY = lerp(5.6, -2.0, Math.pow(u, 0.85)) * (0.35 + 0.65 * endMask) - (1.0 - endMask) * 1.4;
    const dune = Math.sin(v * 4.5 + u * 2.1) * 0.55 * (1.0 - u) * endMask;
    p.setXYZ(i, arcX, slopeY + dune, z);
  }
  geom.computeVertexNormals();
  return { geom, grid: bakeSurfaceGrid(geom, 54, 22) };
}

/**
 * Rugged angular fractured boulder (3D ridged rock planes + flattened bottom).
 */
function buildBoulderGeometry(THREE) {
  const geom = new THREE.IcosahedronGeometry(1.0, 2);
  const p = geom.attributes.position;
  const ao = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i);
    let y = p.getY(i);
    let z = p.getZ(i);
    const facet = 0.72 + 0.34 * ridged3D(x * 1.6, y * 1.6, z * 1.6, 3, 773);
    x *= facet * 1.18;
    z *= facet * 1.04;
    y = y < 0 ? y * 0.55 : Math.min(y * 0.90, 0.80) * facet;
    p.setXYZ(i, x, y, z);
    ao[i] = clampNum(lerp(0.62, 1.0, clampNum(y + 0.45, 0, 1)), 0.52, 1.0);
  }
  geom.setAttribute('aAO', new THREE.BufferAttribute(ao, 1));
  geom.computeVertexNormals();
  return geom;
}

/**
 * Leaning curved tropical palm (14-blade multi-tier arched feathery crown).
 */
function buildPalmGeometry(THREE) {
  const segR = 8;
  const segH = 10;
  const height = 15.5;
  const leanX = 4.2;
  const leanZ = 1.5;

  const trunkGeom = new THREE.CylinderGeometry(0.26, 0.58, height, segR, segH, false);
  const tp = trunkGeom.attributes.position;
  for (let i = 0; i < tp.count; i++) {
    const x = tp.getX(i);
    const y = tp.getY(i) + height * 0.5;
    const z = tp.getZ(i);
    const t = clampNum(y / height, 0, 1);
    const curve = t * t * 0.82 + Math.sin(t * Math.PI * 0.72) * 0.18;
    tp.setXYZ(i, x + leanX * curve, y, z + leanZ * curve);
  }
  trunkGeom.computeVertexNormals();

  const fPos = [];
  const fUv = [];
  const fIdx = [];
  const crownX = leanX;
  const crownY = height - 0.35;
  const crownZ = leanZ;
  const segL = 5;

  const frondSpecs = [];
  for (let i = 0; i < 6; i++) {
    frondSpecs.push({
      yaw: (i / 6) * Math.PI * 2 + 0.2,
      len: 7.8,
      width: 2.5,
      rise: 2.9,
      droop: 2.4
    });
  }
  for (let i = 0; i < 8; i++) {
    frondSpecs.push({
      yaw: (i / 8) * Math.PI * 2 + 0.58,
      len: 9.2,
      width: 2.75,
      rise: 1.5,
      droop: 4.8
    });
  }

  let vBase = 0;
  for (let f = 0; f < frondSpecs.length; f++) {
    const sp = frondSpecs[f];
    const dirX = Math.cos(sp.yaw);
    const dirZ = Math.sin(sp.yaw);
    const sideX = -dirZ;
    const sideZ = dirX;
    for (let s = 0; s <= segL; s++) {
      const t = s / segL;
      const dist = t * sp.len;
      const archY = Math.sin(t * Math.PI * 0.78) * sp.rise - t * t * sp.droop;
      const cx = crownX + dirX * dist;
      const cy = crownY + archY;
      const cz = crownZ + dirZ * dist;
      const hw = sp.width * 0.5;
      const vFold = hw * 0.24 * Math.sin(t * Math.PI);

      fPos.push(cx + sideX * hw, cy - vFold, cz + sideZ * hw);
      fUv.push(t, 0.0);
      fPos.push(cx, cy + vFold * 0.35, cz);
      fUv.push(t, 0.5);
      fPos.push(cx - sideX * hw, cy - vFold, cz - sideZ * hw);
      fUv.push(t, 1.0);
    }
    for (let s = 0; s < segL; s++) {
      const r0 = vBase + s * 3;
      const r1 = r0 + 3;
      fIdx.push(r0, r1, r0 + 1, r1, r1 + 1, r0 + 1);
      fIdx.push(r0 + 1, r1 + 1, r0 + 2, r1 + 1, r1 + 2, r0 + 2);
    }
    vBase += (segL + 1) * 3;
  }

  const frondGeom = new THREE.BufferGeometry();
  frondGeom.setAttribute('position', new THREE.Float32BufferAttribute(fPos, 3));
  frondGeom.setAttribute('uv', new THREE.Float32BufferAttribute(fUv, 2));
  frondGeom.setIndex(fIdx);
  frondGeom.computeVertexNormals();

  return { trunkGeom, frondGeom };
}

/**
 * Lush rounded hillside tropical bush/canopy volume (3 crossed curved sprig planes).
 */
function buildBushClusterGeometry(THREE) {
  const parts = [];
  const angles = [0, Math.PI / 3, (Math.PI * 2) / 3];
  for (let i = 0; i < angles.length; i++) {
    const g = new THREE.PlaneGeometry(11.0, 8.2, 3, 2);
    const p = g.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k);
      const y = p.getY(k) + 3.4; // anchored nicely at Y = -0.7..+7.5
      // Subtle dome bow outward for volumetric shrub look
      const z = -Math.pow(x / 5.5, 2.0) * 1.4;
      p.setXYZ(k, x, y, z);
    }
    g.rotateY(angles[i]);
    g.computeVertexNormals();
    parts.push(g);
  }
  return mergeParts(THREE, parts);
}

/**
 * Cascading waterfall curtain slightly curved forward at the base.
 */
function buildWaterfallGeometry(THREE) {
  const geom = new THREE.PlaneGeometry(18, 52, 6, 12);
  const p = geom.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i); // -26..+26
    const t = (26 - y) / 52; // 0 top lip -> 1 water plunge
    const arcOut = t * t * 9.5;
    p.setXYZ(i, x, y + 24.5, arcOut); // sits Y = -1.5..50.5m
  }
  geom.computeVertexNormals();
  return geom;
}

/**
 * Crossed soft billowing waterfall mist cloud.
 */
function buildMistGeometry(THREE) {
  const parts = [];
  for (let i = 0; i < 2; i++) {
    const g = new THREE.PlaneGeometry(34, 18, 1, 1);
    g.translate(0, 6.5, 0);
    g.rotateY(i * (Math.PI * 0.48));
    parts.push(g);
  }
  return mergeParts(THREE, parts);
}

/**
 * Classic coastal lighthouse split cleanly into 3 instanced draw calls:
 * tower (striped masonry + buried plinth), ironwork (gallery/mullions/cupola), beacon (lantern + rotating cones).
 */
function buildLighthouseGeometries(THREE) {
  // 1. Tower body + deep stone foundation plinth (-6m embed so zero floating on cliffs!)
  const plinth = new THREE.CylinderGeometry(5.6, 6.8, 10.0, 14);
  plinth.translate(0, -1.0, 0);
  const tower = new THREE.CylinderGeometry(3.1, 4.9, 20.0, 16, 1);
  tower.translate(0, 14.0, 0);
  const collar = new THREE.CylinderGeometry(3.8, 3.3, 1.4, 16);
  collar.translate(0, 24.2, 0);
  const towerGeom = mergeParts(THREE, [plinth, tower, collar]);

  // 2. Iron gallery deck, railing ring, lantern mullions, cupola roof & finial
  const ironParts = [];
  const deck = new THREE.CylinderGeometry(4.4, 3.6, 1.0, 16);
  deck.translate(0, 25.1, 0);
  ironParts.push(deck);
  const rail = new THREE.TorusGeometry(4.2, 0.22, 6, 18);
  rail.rotateX(Math.PI / 2);
  rail.translate(0, 26.8, 0);
  ironParts.push(rail);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const post = new THREE.CylinderGeometry(0.14, 0.14, 1.8, 5);
    post.translate(Math.cos(a) * 4.2, 26.0, Math.sin(a) * 4.2);
    ironParts.push(post);
    const mullion = new THREE.CylinderGeometry(0.12, 0.12, 3.6, 5);
    mullion.translate(Math.cos(a) * 2.55, 27.3, Math.sin(a) * 2.55);
    ironParts.push(mullion);
  }
  const cupola = new THREE.ConeGeometry(3.15, 3.4, 16);
  cupola.translate(0, 30.8, 0);
  ironParts.push(cupola);
  const finial = new THREE.CylinderGeometry(0.08, 0.18, 2.2, 6);
  finial.translate(0, 33.4, 0);
  ironParts.push(finial);
  const ironGeom = mergeParts(THREE, ironParts);

  // 3. Glowing warm lantern glass core + twin horizontal rotating volumetric light cones
  const beaconParts = [];
  const core = new THREE.CylinderGeometry(2.35, 2.35, 3.2, 14);
  core.translate(0, 27.3, 0);
  beaconParts.push(core);
  for (const dir of [-1, 1]) {
    const beam = new THREE.ConeGeometry(8.5, 42.0, 12, 1, true);
    // Point apex (local +Y) into lantern core and flare wide base outward along +/-X
    beam.rotateZ(-dir * Math.PI * 0.5);
    beam.translate(dir * 22.0, 27.3, 0);
    beaconParts.push(beam);
  }
  const beaconGeom = mergeParts(THREE, beaconParts);

  return { towerGeom, ironGeom, beaconGeom };
}

/**
 * Charming wooden coastal pier extending from local X = 0 (beach edge) out to +28m (lagoon).
 */
function buildWoodenDockGeometry(THREE) {
  const parts = [];
  // Planked jetty deck
  const deck = new THREE.BoxGeometry(28.0, 0.65, 5.4);
  deck.translate(14.0, 2.5, 0);
  parts.push(deck);

  // T-head mooring platform at outer end
  const head = new THREE.BoxGeometry(6.8, 0.72, 11.5);
  head.translate(27.0, 2.52, 0);
  parts.push(head);

  // Pairs of timber pilings plunging deep into sandy lagoon floor (-5.5m)
  const xs = [2, 8, 14, 20, 25.5, 28.5];
  for (let i = 0; i < xs.length; i++) {
    const zSpread = xs[i] > 24 ? 4.8 : 2.35;
    for (const sz of [-1, 1]) {
      const piling = new THREE.CylinderGeometry(0.32, 0.36, 9.8, 7);
      piling.translate(xs[i], -0.9, sz * zSpread);
      parts.push(piling);
    }
  }
  // Low corner mooring bollards
  for (const sz of [-1, 1]) {
    const bollard = new THREE.CylinderGeometry(0.34, 0.38, 1.35, 7);
    bollard.translate(29.2, 3.45, sz * 4.8);
    parts.push(bollard);
  }
  return mergeParts(THREE, parts);
}

/**
 * Peaceful white coastal sailboat split into hull (vertex-colored) and billowing sunlit sails.
 */
function buildSailboatGeometries(THREE) {
  // Hull: sleek white sloop w/ navy waterline accent & teak cabin trunk
  const hullBody = paintGeomColor(THREE, new THREE.BoxGeometry(3.4, 1.65, 11.2, 2, 1, 5), 0.96, 0.96, 0.94);
  const hp = hullBody.attributes.position;
  for (let i = 0; i < hp.count; i++) {
    let x = hp.getX(i);
    let y = hp.getY(i);
    const z = hp.getZ(i); // -5.6 bow .. +5.6 stern
    const bowT = clampNum((-z + 0.5) / 6.1, 0, 1);
    const sternT = clampNum((z - 1.5) / 4.1, 0, 1);
    const widthScale = (1.0 - bowT * bowT * 0.92) * (1.0 - sternT * 0.24);
    const flare = y < 0 ? 0.68 : 1.04;
    x *= Math.max(0.06, widthScale) * flare;
    y += bowT * bowT * 0.55;
    hp.setXYZ(i, x, y + 0.55, z);
  }
  hullBody.computeVertexNormals();

  const stripe = paintGeomColor(THREE, new THREE.BoxGeometry(3.52, 0.34, 9.6), 0.08, 0.19, 0.42);
  stripe.translate(0, 0.42, 0.4);
  const cabin = paintGeomColor(THREE, new THREE.BoxGeometry(2.15, 0.85, 4.2), 0.72, 0.54, 0.34);
  cabin.translate(0, 1.62, 0.5);
  const hullGeom = mergeParts(THREE, [hullBody, stripe, cabin]);

  // Sails + aluminum mast + boom
  const mast = new THREE.CylinderGeometry(0.11, 0.14, 13.8, 6);
  mast.translate(0, 8.2, -0.4);
  const boom = new THREE.CylinderGeometry(0.09, 0.09, 5.2, 6);
  boom.rotateX(Math.PI / 2);
  boom.translate(0, 2.75, 2.2);

  // Billowing curved mainsail (triangular cambered mesh)
  const mainPos = [];
  const mainUv = [];
  const mainIdx = [];
  const mSeg = 6;
  for (let iy = 0; iy <= mSeg; iy++) {
    const v = iy / mSeg; // 0 bottom boom -> 1 top masthead
    const y = lerp(2.85, 14.8, v);
    const chord = lerp(5.1, 0.25, v);
    for (let ix = 0; ix <= 3; ix++) {
      const u = ix / 3;
      const z = -0.35 + u * chord;
      const camber = Math.sin(u * Math.PI) * (1.0 - v * 0.65) * 1.15;
      mainPos.push(camber, y, z);
      mainUv.push(u, v);
    }
  }
  for (let iy = 0; iy < mSeg; iy++) {
    for (let ix = 0; ix < 3; ix++) {
      const a = iy * 4 + ix;
      mainIdx.push(a, a + 1, a + 4, a + 1, a + 5, a + 4);
    }
  }
  const mainSail = new THREE.BufferGeometry();
  mainSail.setAttribute('position', new THREE.Float32BufferAttribute(mainPos, 3));
  mainSail.setAttribute('uv', new THREE.Float32BufferAttribute(mainUv, 2));
  mainSail.setIndex(mainIdx);
  mainSail.computeVertexNormals();

  // Billowing forward jib
  const jibPos = [];
  const jibUv = [];
  const jibIdx = [];
  for (let iy = 0; iy <= mSeg; iy++) {
    const v = iy / mSeg;
    const y = lerp(2.1, 13.8, v);
    const leadZ = lerp(-5.2, -0.55, v);
    const trailZ = lerp(-1.1, -0.55, v);
    for (let ix = 0; ix <= 2; ix++) {
      const u = ix / 2;
      const z = lerp(leadZ, trailZ, u);
      const camber = Math.sin(u * Math.PI) * (1.0 - v * 0.7) * 0.85;
      jibPos.push(camber, y, z);
      jibUv.push(u, v);
    }
  }
  for (let iy = 0; iy < mSeg; iy++) {
    for (let ix = 0; ix < 2; ix++) {
      const a = iy * 3 + ix;
      jibIdx.push(a, a + 1, a + 3, a + 1, a + 4, a + 3);
    }
  }
  const jibSail = new THREE.BufferGeometry();
  jibSail.setAttribute('position', new THREE.Float32BufferAttribute(jibPos, 3));
  jibSail.setAttribute('uv', new THREE.Float32BufferAttribute(jibUv, 2));
  jibSail.setIndex(jibIdx);
  jibSail.computeVertexNormals();

  const sailGeom = mergeParts(THREE, [mast, boom, mainSail, jibSail]);
  return { hullGeom, sailGeom };
}

// ---------------------------------------------------------------------------
// Main Exported Factory
// ---------------------------------------------------------------------------
export function createEnvironment(THREE, scene, textures = {}, track, config = {}) {
  const WORLD = {
    WATER_Y: 0,
    ALTITUDE: 17,
    BASE_SPEED: 900,
    MAX_SPEED: 980,
    BASE_HALF_WIDTH: 162,
    MIN_HALF_WIDTH: 118,
    VISIBLE_AHEAD: 2800,
    VISIBLE_BEHIND: 260,
    FOG_NEAR: 980,
    FOG_FAR: 2900,
    BIOME_LENGTH: 8500,
    TRANSITION_LENGTH: 1400,
    ...(config && config.WORLD ? config.WORLD : {})
  };

  const isMobile =
    typeof navigator !== 'undefined' && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
  const WATER_Y = WORLD.WATER_Y || 0;

  const rootGroup = new THREE.Group();
  rootGroup.name = 'tropical_archipelago_v4_env';
  scene.add(rootGroup);

  const disposables = [];
  const keep = (obj) => {
    if (obj) disposables.push(obj);
    return obj;
  };

  // Safe fallbacks if any texture key isn't provided (real textures from @core-v4 always take priority)
  const fallbackWhite = keep(createFallbackTexture(THREE, 230, 224, 214, 255, true));
  const fallbackBump = keep(createFallbackTexture(THREE, 128, 128, 128, 255, false));
  const fallbackNormal = keep(createFallbackTexture(THREE, 128, 128, 255, 255, false));
  const fallbackFoam = keep(createFallbackTexture(THREE, 225, 235, 240, 220, true));
  const fallbackCaustics = keep(createFallbackTexture(THREE, 110, 200, 210, 255, false));
  const fallbackCloud = keep(createFallbackTexture(THREE, 255, 255, 255, 0, true));
  const fallbackVolcano = keep(createFallbackTexture(THREE, 92, 138, 185, 0, true));
  const fallbackPalm = keep(createFallbackTexture(THREE, 48, 122, 48, 255, true));
  const fallbackBush = keep(createFallbackTexture(THREE, 38, 102, 42, 255, true));
  const fallbackWaterfall = keep(createFallbackTexture(THREE, 225, 245, 255, 210, true));
  const fallbackSoft = keep(createFallbackTexture(THREE, 255, 255, 255, 190, true));
  const fallbackLighthouse = keep(createFallbackTexture(THREE, 220, 72, 62, 255, true));
  const fallbackWood = keep(createFallbackTexture(THREE, 148, 116, 84, 255, true));

  scene.fog = new THREE.Fog(0x9ed3f0, WORLD.FOG_NEAR, WORLD.FOG_FAR);

  // Lighting: 1 tight ±90m shadow-casting sun tracking hero jet ONLY, 1 HemisphereLight, 1 cool ocean bounce fill
  const sunLight = new THREE.DirectionalLight(0xfff4d6, 3.2);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 25;
  sunLight.shadow.camera.far = 480;
  sunLight.shadow.camera.left = -90;
  sunLight.shadow.camera.right = 90;
  sunLight.shadow.camera.top = 90;
  sunLight.shadow.camera.bottom = -90;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.05;
  rootGroup.add(sunLight);
  rootGroup.add(sunLight.target);

  const hemiLight = new THREE.HemisphereLight(0xb2dcff, 0x1c6592, 1.45);
  rootGroup.add(hemiLight);

  const fillLight = new THREE.DirectionalLight(0x88dcff, 0.85);
  rootGroup.add(fillLight);

  // Shared biome uniforms updated zero-GC in applyBiomeVisuals()
  const sharedEnvUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.64, 0.48, -0.60).normalize() },
    uSunColor: { value: new THREE.Color(0xfff4d6) },
    uSunGlow: { value: new THREE.Color(0xffe0a0) },
    uCloudColor: { value: new THREE.Color(0xffffff) },
    uCloudShadow: { value: new THREE.Color(0x7aa4cf) },
    uSkyHorizon: { value: new THREE.Color(0xcbe8f8) },
    uMountainFar: { value: new THREE.Color(0x6496c2) },
    uFogColor: { value: new THREE.Color(0x9ed3f0) },
    uFogNear: { value: WORLD.FOG_NEAR },
    uFogFar: { value: WORLD.FOG_FAR },
    uWaterShallow: { value: new THREE.Color(0x0cb8c4) },
    uWaterFoam: { value: new THREE.Color(0xf6fbff) },
    uFoliageMain: { value: new THREE.Color(0x2a6d2e) },
    uFoliageAlt: { value: new THREE.Color(0x4c8c30) }
  };

  // --- 1. Sky Dome (1 draw call) ---
  const skyBundle = buildSkyMaterial(THREE);
  keep(skyBundle.material);
  const skyGeom = keep(new THREE.SphereGeometry(4800, 40, 24));
  const skyMesh = new THREE.Mesh(skyGeom, skyBundle.material);
  skyMesh.name = 'sky_dome';
  skyMesh.renderOrder = -3;
  skyMesh.frustumCulled = false;
  rootGroup.add(skyMesh);

  // --- 2. Curved Photographic fBm Cumulus Cloud Banks (4 draw calls) ---
  const cloudRingGroup = new THREE.Group();
  cloudRingGroup.name = 'cumulus_cloud_banks';
  rootGroup.add(cloudRingGroup);

  const cloudTexA = textures.cloudBankTexA || fallbackCloud;
  const cloudTexB = textures.cloudBankTexB || fallbackCloud;
  const cloudSpecs = [
    { tex: cloudTexA, flipX: false, az: -0.40, dist: 3480, w: 2320, h: 960, y: 465, op: 0.94, arc: 190 },
    { tex: cloudTexB, flipX: false, az: -0.94, dist: 3280, w: 1620, h: 610, y: 300, op: 0.86, arc: 135 },
    { tex: cloudTexA, flipX: true, az: 0.72, dist: 3460, w: 1960, h: 740, y: 405, op: 0.90, arc: 160 },
    { tex: cloudTexB, flipX: true, az: 0.24, dist: 3720, w: 1380, h: 430, y: 210, op: 0.78, arc: 105 }
  ];
  for (let i = 0; i < cloudSpecs.length; i++) {
    const cs = cloudSpecs[i];
    const g = keep(buildCurvedBackdropGeometry(THREE, cs.w, cs.h, cs.arc, 14));
    const mat = keep(buildCloudBankMaterial(THREE, cs.tex, cs.flipX, sharedEnvUniforms, cs.op));
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = `cloud_bank_${i}`;
    mesh.position.set(Math.sin(cs.az) * cs.dist, cs.y, -Math.cos(cs.az) * cs.dist);
    mesh.lookAt(0, cs.y, 0);
    mesh.renderOrder = -2;
    mesh.frustumCulled = false;
    cloudRingGroup.add(mesh);
  }

  // --- 3. Distant Volcanic Island Silhouette Arcs (2 draw calls) ---
  const volcanoRingGroup = new THREE.Group();
  volcanoRingGroup.name = 'distant_volcano_range';
  rootGroup.add(volcanoRingGroup);

  const volcanoTex = textures.volcanoBackdropTex || fallbackVolcano;
  const heroVolcanoGeom = keep(buildCurvedBackdropGeometry(THREE, 2500, 620, 170, 16));
  const heroVolcanoMat = keep(buildVolcanoBackdropMaterial(THREE, volcanoTex, false, 0.18, sharedEnvUniforms));
  const heroVolcanoMesh = new THREE.Mesh(heroVolcanoGeom, heroVolcanoMat);
  heroVolcanoMesh.name = 'volcano_hero_left';
  heroVolcanoMesh.position.set(Math.sin(-0.30) * 3050, 245, -Math.cos(-0.30) * 3050);
  heroVolcanoMesh.lookAt(0, 245, 0);
  heroVolcanoMesh.renderOrder = -1;
  heroVolcanoMesh.frustumCulled = false;
  volcanoRingGroup.add(heroVolcanoMesh);

  const rightVolcanoGeom = keep(buildCurvedBackdropGeometry(THREE, 1980, 310, 120, 12));
  const rightVolcanoMat = keep(buildVolcanoBackdropMaterial(THREE, volcanoTex, true, 0.42, sharedEnvUniforms));
  const rightVolcanoMesh = new THREE.Mesh(rightVolcanoGeom, rightVolcanoMat);
  rightVolcanoMesh.name = 'volcano_arc_right';
  rightVolcanoMesh.position.set(Math.sin(0.36) * 3240, 118, -Math.cos(0.36) * 3240);
  rightVolcanoMesh.lookAt(0, 118, 0);
  rightVolcanoMesh.renderOrder = -1;
  rightVolcanoMesh.frustumCulled = false;
  volcanoRingGroup.add(rightVolcanoMesh);

  // --- 4. Top-Right Diagonal GLSL Volumetric Sunbeams (1 draw call) ---
  const sunbeamGeom = keep(buildSunbeamGeometry(THREE));
  const sunbeamBundle = buildSunbeamMaterial(THREE);
  keep(sunbeamBundle.material);
  const sunbeamMesh = new THREE.Mesh(sunbeamGeom, sunbeamBundle.material);
  sunbeamMesh.name = 'volumetric_sunbeams';
  sunbeamMesh.renderOrder = 4;
  sunbeamMesh.frustumCulled = false;
  rootGroup.add(sunbeamMesh);

  // --- 5. World-XZ Snapped 3800x3800 Animated Ocean + Horizon Skirt (2 draw calls) ---
  const OCEAN_SIZE = 3800;
  const OCEAN_SEGS = isMobile ? 72 : 104;
  const OCEAN_SNAP = OCEAN_SIZE / OCEAN_SEGS;

  const oceanGeom = keep(new THREE.PlaneGeometry(OCEAN_SIZE, OCEAN_SIZE, OCEAN_SEGS, OCEAN_SEGS));
  oceanGeom.rotateX(-Math.PI / 2);
  const waterBundle = buildOceanMaterial(THREE, textures, fallbackNormal, fallbackFoam);
  keep(waterBundle.material);
  const oceanMesh = new THREE.Mesh(oceanGeom, waterBundle.material);
  oceanMesh.name = 'animated_ocean';
  oceanMesh.frustumCulled = false;
  rootGroup.add(oceanMesh);

  const skirtGeom = keep(new THREE.CircleGeometry(4700, 48));
  skirtGeom.rotateX(-Math.PI / 2);
  const skirtMat = keep(buildHorizonSkirtMaterial(THREE, waterBundle.uniforms));
  const skirtMesh = new THREE.Mesh(skirtGeom, skirtMat);
  skirtMesh.name = 'horizon_ocean_skirt';
  skirtMesh.frustumCulled = false;
  rootGroup.add(skirtMesh);

  // --- 6. Materials & Sculpted Geometries for Archipelago & Landmarks ---
  const cliffBundle = buildCliffMaterial(THREE, textures, fallbackWhite, fallbackBump);
  keep(cliffBundle.material);

  const beachBundle = buildBeachMaterial(THREE, textures, fallbackFoam, sharedEnvUniforms);
  keep(beachBundle.material);

  const haloMat = keep(
    buildShallowHaloMaterial(
      THREE,
      textures,
      fallbackFoam,
      fallbackCaustics,
      waterBundle.uniforms
    )
  );
  const palmTrunkMat = keep(buildPalmTrunkMaterial(THREE, sharedEnvUniforms));
  const palmFrondMat = keep(
    buildPalmFrondMaterial(THREE, textures.palmFrondMap || fallbackPalm, sharedEnvUniforms)
  );
  const bushMat = keep(
    buildBushMaterial(THREE, textures.foliageClusterMap || fallbackBush, sharedEnvUniforms)
  );
  const waterfallMat = keep(
    buildWaterfallMaterial(THREE, textures.waterfallMap || fallbackWaterfall, sharedEnvUniforms)
  );
  const mistMat = keep(
    buildWaterfallMistMaterial(THREE, textures.softParticle || fallbackSoft, sharedEnvUniforms)
  );
  const lighthouseTowerMat = keep(
    new THREE.MeshStandardMaterial({
      name: 'lighthouse_tower_mat',
      map: textures.lighthouseStripeMap || fallbackLighthouse,
      roughness: 0.78,
      metalness: 0.06
    })
  );
  const lighthouseIronMat = keep(
    new THREE.MeshStandardMaterial({
      name: 'lighthouse_iron_mat',
      color: 0x262f38,
      roughness: 0.56,
      metalness: 0.65
    })
  );
  const lighthouseBeaconMat = keep(buildBeaconMaterial(THREE));
  const dockMat = keep(
    new THREE.MeshStandardMaterial({
      name: 'wooden_dock_mat',
      map: textures.woodDockMap || fallbackWood,
      color: 0xdfcfb8,
      roughness: 0.88,
      metalness: 0.02
    })
  );
  const sailboatHullMat = keep(
    new THREE.MeshStandardMaterial({
      name: 'sailboat_hull_mat',
      vertexColors: true,
      roughness: 0.42,
      metalness: 0.08
    })
  );
  const sailboatSailMat = keep(buildSailMaterial(THREE, sharedEnvUniforms));
  const streakMat = keep(buildSpeedStreakMaterial(THREE));

  const archA = buildHeadlandAGeometry(THREE, 1047);
  const archB = buildHeadlandBGeometry(THREE, 2137);
  const archC = buildSeaStackCGeometry(THREE, 3191);
  const rockArchGeom = keep(buildRockArchGeometry(THREE, 4409));
  const boulderGeom = keep(buildBoulderGeometry(THREE));
  const beachData = buildBeachGeometry(THREE);
  const haloGeom = keep(new THREE.PlaneGeometry(1, 1, 8, 8));
  haloGeom.rotateX(-Math.PI / 2);
  const palmAssets = buildPalmGeometry(THREE);
  const bushGeom = keep(buildBushClusterGeometry(THREE));
  const waterfallGeom = keep(buildWaterfallGeometry(THREE));
  const mistGeom = keep(buildMistGeometry(THREE));
  const lhAssets = buildLighthouseGeometries(THREE);
  const dockGeom = keep(buildWoodenDockGeometry(THREE));
  const boatAssets = buildSailboatGeometries(THREE);
  const streakGeom = keep(new THREE.PlaneGeometry(0.45, 58));
  streakGeom.rotateX(-Math.PI / 2);

  keep(archA.geom);
  keep(archB.geom);
  keep(archC.geom);
  keep(beachData.geom);
  keep(palmAssets.trunkGeom);
  keep(palmAssets.frondGeom);
  keep(lhAssets.towerGeom);
  keep(lhAssets.ironGeom);
  keep(lhAssets.beaconGeom);
  keep(boatAssets.hullGeom);
  keep(boatAssets.sailGeom);

  function makeInstanced(geom, mat, maxCount, name, renderOrder = 0) {
    const im = new THREE.InstancedMesh(geom, mat, maxCount);
    im.name = name;
    im.castShadow = false;
    im.receiveShadow = false;
    im.frustumCulled = false;
    im.count = 0;
    im.renderOrder = renderOrder;
    rootGroup.add(im);
    return im;
  }

  // Exact 19 InstancedMesh pools + 10 sky/cloud/volcano/sunbeam/ocean/skirt meshes = 29 draw calls MAX!
  const MAX_HEAD_A = 28;
  const MAX_HEAD_B = 18;
  const MAX_STACK_C = 44;
  const MAX_ARCHES = 14;
  const MAX_BOULDERS = 150;
  const MAX_BEACHES = 22;
  const MAX_HALOS = 110;
  const MAX_PALMS = 200;
  const MAX_BUSHES = 280;
  const MAX_WATERFALLS = 14;
  const MAX_LIGHTHOUSES = 10;
  const MAX_DOCKS = 18;
  const MAX_BOATS = 18;
  const STREAK_COUNT = 22;

  const headlandAIM = makeInstanced(archA.geom, cliffBundle.material, MAX_HEAD_A, 'cliff_headland_a');
  const headlandBIM = makeInstanced(archB.geom, cliffBundle.material, MAX_HEAD_B, 'cliff_headland_b');
  const seaStackCIM = makeInstanced(archC.geom, cliffBundle.material, MAX_STACK_C, 'sea_stack_c');
  const rockArchIM = makeInstanced(rockArchGeom, cliffBundle.material, MAX_ARCHES, 'coastal_rock_arches');
  const boulderIM = makeInstanced(boulderGeom, cliffBundle.material, MAX_BOULDERS, 'nearshore_boulders');
  const beachIM = makeInstanced(beachData.geom, beachBundle.material, MAX_BEACHES, 'golden_beaches');
  const haloIM = makeInstanced(haloGeom, haloMat, MAX_HALOS, 'shallow_surf_halos', 1);
  const palmTrunkIM = makeInstanced(palmAssets.trunkGeom, palmTrunkMat, MAX_PALMS, 'palm_trunks');
  const palmFrondIM = makeInstanced(palmAssets.frondGeom, palmFrondMat, MAX_PALMS, 'palm_fronds');
  const bushIM = makeInstanced(bushGeom, bushMat, MAX_BUSHES, 'tropical_bushes');
  const waterfallIM = makeInstanced(waterfallGeom, waterfallMat, MAX_WATERFALLS, 'cliff_waterfalls', 2);
  const waterfallMistIM = makeInstanced(mistGeom, mistMat, MAX_WATERFALLS, 'waterfall_mist', 3);
  const lhTowerIM = makeInstanced(lhAssets.towerGeom, lighthouseTowerMat, MAX_LIGHTHOUSES, 'lighthouse_towers');
  const lhIronIM = makeInstanced(lhAssets.ironGeom, lighthouseIronMat, MAX_LIGHTHOUSES, 'lighthouse_iron');
  const lhBeaconIM = makeInstanced(lhAssets.beaconGeom, lighthouseBeaconMat, MAX_LIGHTHOUSES, 'lighthouse_beacons', 3);
  const dockIM = makeInstanced(dockGeom, dockMat, MAX_DOCKS, 'wooden_docks');
  const boatHullIM = makeInstanced(boatAssets.hullGeom, sailboatHullMat, MAX_BOATS, 'sailboat_hulls');
  const boatSailIM = makeInstanced(boatAssets.sailGeom, sailboatSailMat, MAX_BOATS, 'sailboat_sails');
  const streakIM = makeInstanced(streakGeom, streakMat, STREAK_COUNT, 'speed_streaks', 4);
  streakIM.count = STREAK_COUNT;

  const streakRand = mulberry32(4242);
  const streakData = [];
  for (let i = 0; i < STREAK_COUNT; i++) {
    const side = i % 2 === 0 ? 1 : -1;
    streakData.push({
      side,
      lat: side * (76 + streakRand() * 96), // strictly outer flanks — zero center obstruction!
      y: 8 + streakRand() * 48,
      offset: streakRand() * 940
    });
  }

  // Animated landmark states kept for smooth per-frame bobbing & rotating beacons (zero GC!)
  const boatAnchors = [];
  for (let i = 0; i < MAX_BOATS; i++) {
    boatAnchors.push({ x: 0, z: 0, yaw: 0, scale: 1, phase: 0 });
  }
  let activeBoatCount = 0;

  const lhAnchors = [];
  for (let i = 0; i < MAX_LIGHTHOUSES; i++) {
    lhAnchors.push({ x: 0, y: 0, z: 0, scale: 1, phase: 0 });
  }
  let activeLHCount = 0;

  // --- Slot-based infinite archipelago recycling ---
  const SLOT_LEN = 310;
  const SLOTS_BEHIND = 1;
  const SLOTS_AHEAD = 8;

  // Pre-allocated scratch math objects (zero GC per frame!)
  const _trackSample = { x: 0, y: WORLD.ALTITUDE, z: 0, tx: 0, tz: -1, rx: 1, rz: 0, yaw: 0, halfWidth: WORLD.BASE_HALF_WIDTH };
  const _slotSample = { x: 0, y: WORLD.ALTITUDE, z: 0, tx: 0, tz: -1, rx: 1, rz: 0, yaw: 0, halfWidth: WORLD.BASE_HALF_WIDTH };
  const _collSample = { x: 0, y: WORLD.ALTITUDE, z: 0, rx: 1, rz: 0, halfWidth: WORLD.BASE_HALF_WIDTH };
  const _proxSample = { x: 0, y: WORLD.ALTITUDE, z: 0, rx: 1, rz: 0, halfWidth: WORLD.BASE_HALF_WIDTH };
  const _biomeState = { index: 0, nextIndex: 1, blend: 0, biomeProgress: 0, portalProximity: 0, activeIndex: 0 };
  const _blendedBiome = { sunDir: [0.64, 0.48, -0.60] };
  const _sunDirVec = new THREE.Vector3(0.64, 0.48, -0.60).normalize();

  const _m = new THREE.Matrix4();
  const _pos = new THREE.Vector3();
  const _quat = new THREE.Quaternion();
  const _scale = new THREE.Vector3();
  const _euler = new THREE.Euler(0, 0, 0, 'YXZ');

  let lastCenterSlot = -999999;
  let initialized = false;
  let currentWaveHeight = 1.55;
  let currentWaveSpeed = 1.32;

  function slotToWorldXZ(slotX, slotZ, cosY, sinY, lx, lz) {
    return [slotX + lx * cosY + lz * sinY, slotZ - lx * sinY + lz * cosY];
  }

  function pushInstance(im, count, slotX, slotZ, cosY, sinY, lx, ly, lz, rotY, sx, sy, sz, tiltX = 0, tiltZ = 0) {
    if (count >= im.instanceMatrix.count) return count;
    const wx = slotX + lx * cosY + lz * sinY;
    const wz = slotZ - lx * sinY + lz * cosY;
    _pos.set(wx, WATER_Y + ly, wz);
    _euler.set(tiltX, Math.atan2(sinY, cosY) + rotY, tiltZ, 'YXZ');
    _quat.setFromEuler(_euler);
    _scale.set(sx, sy, sz);
    _m.compose(_pos, _quat, _scale);
    im.setMatrixAt(count, _m);
    return count + 1;
  }

  // Exact archetype-local surface query transformed into world space!
  function queryArchetypeWorld(grid, cx, cy, cz, rotY, sx, sy, sz, offX, offZ) {
    const c = Math.cos(rotY);
    const s = Math.sin(rotY);
    const wx = offX * c + offZ * s;
    const wz = -offX * s + offZ * c;
    const sample = grid.sample(offX, offZ);
    return {
      lx: cx + wx * sx,
      ly: cy + sample.y * sy,
      lz: cz + wz * sz,
      rawY: sample.y,
      ny: sample.ny
    };
  }

  function pushPalm(count, slotX, slotZ, cosY, sinY, lx, ly, lz, rotY, sc) {
    if (count >= MAX_PALMS) return count;
    pushInstance(palmTrunkIM, count, slotX, slotZ, cosY, sinY, lx, ly, lz, rotY, sc, sc, sc);
    pushInstance(palmFrondIM, count, slotX, slotZ, cosY, sinY, lx, ly, lz, rotY, sc, sc, sc);
    return count + 1;
  }

  function scatterFoliageOnArchetype(
    counts,
    grid,
    cx,
    cy,
    cz,
    rotY,
    sx,
    sy,
    sz,
    slotX,
    slotZ,
    cosY,
    sinY,
    slotSeed,
    palmTarget,
    bushTarget,
    minY = 6.0,
    spreadR = 46
  ) {
    const rng = mulberry32(slotSeed);
    let pPlaced = 0;
    let attempts = 0;
    while (pPlaced < palmTarget && attempts < palmTarget * 5 && counts.palm < MAX_PALMS) {
      attempts++;
      const a = rng() * Math.PI * 2;
      const r = (0.14 + Math.sqrt(rng()) * 0.68) * spreadR;
      const q = queryArchetypeWorld(grid, cx, cy, cz, rotY, sx, sy, sz, Math.cos(a) * r, Math.sin(a) * r);
      if (q.rawY > minY && q.ny > 0.34 && q.ly > minY + 1.5) {
        const sc = 0.92 + rng() * 0.42;
        counts.palm = pushPalm(counts.palm, slotX, slotZ, cosY, sinY, q.lx, q.ly - 0.75, q.lz, rng() * Math.PI * 2, sc);
        pPlaced++;
      }
    }

    let bPlaced = 0;
    attempts = 0;
    while (bPlaced < bushTarget && attempts < bushTarget * 5 && counts.bush < MAX_BUSHES) {
      attempts++;
      const a = rng() * Math.PI * 2;
      const r = (0.08 + Math.sqrt(rng()) * 0.78) * spreadR;
      const q = queryArchetypeWorld(grid, cx, cy, cz, rotY, sx, sy, sz, Math.cos(a) * r, Math.sin(a) * r);
      if (q.rawY > minY * 0.7 && q.ny > 0.32 && q.ly > 4.5) {
        const sc = 1.05 + rng() * 1.15;
        counts.bush = pushInstance(
          bushIM,
          counts.bush,
          slotX,
          slotZ,
          cosY,
          sinY,
          q.lx,
          q.ly - 0.95,
          q.lz,
          rng() * Math.PI * 2,
          sc,
          sc * (0.85 + rng() * 0.35),
          sc
        );
        bPlaced++;
      }
    }
  }

  function rebuildArchipelagoInstances(centerSlot) {
    const minSlot = Math.max(0, centerSlot - SLOTS_BEHIND);
    const maxSlot = centerSlot + SLOTS_AHEAD;

    const counts = {
      headA: 0,
      headB: 0,
      stackC: 0,
      arch: 0,
      bould: 0,
      beach: 0,
      halo: 0,
      palm: 0,
      bush: 0,
      wf: 0,
      lh: 0,
      dock: 0,
      boat: 0
    };

    for (let slotIdx = minSlot; slotIdx <= maxSlot; slotIdx++) {
      const sPos = Math.max(0, slotIdx * SLOT_LEN + 135);
      track.sample(sPos, _slotSample);
      const sx0 = _slotSample.x;
      const sz0 = _slotSample.z;
      const hw = _slotSample.halfWidth;
      const yaw = _slotSample.yaw;
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);

      const rL = hash2i(slotIdx, 17);
      const rR = hash2i(slotIdx, 53);
      const rO = hash2i(slotIdx, 97);

      // Postcard opening slots 0..3 showcase EVERY tropical landmark immediately!
      let leftKind = null;
      let rightKind = null;
      if (slotIdx === 0) {
        leftKind = 'hero_cove_dock';
        rightKind = 'sea_stack_reef';
      } else if (slotIdx === 1) {
        leftKind = 'waterfall_lighthouse';
        rightKind = 'rock_arch_bay';
      } else if (slotIdx === 2) {
        leftKind = 'hero_cove_dock';
        rightKind = 'sea_stack_reef';
      } else if (slotIdx === 3) {
        leftKind = 'rock_arch_bay';
        rightKind = 'waterfall_lighthouse';
      } else {
        if (rL < 0.36) leftKind = 'hero_cove_dock';
        else if (rL < 0.64) leftKind = 'waterfall_lighthouse';
        else if (rL < 0.82) leftKind = 'rock_arch_bay';
        else leftKind = 'sea_stack_reef';

        // Alternating dramatic right islets while leaving generous sunlit ocean glitter gaps!
        if (rR < 0.24) rightKind = 'rock_arch_bay';
        else if (rR < 0.50) rightKind = 'sea_stack_reef';
        else if (rR < 0.66) rightKind = 'hero_cove_dock';
        else if (rR < 0.78) rightKind = 'waterfall_lighthouse';
      }

      const buildSide = (side, kind, rSide, salt) => {
        const sgn = side; // -1 = left, +1 = right
        const facingYaw = sgn < 0 ? 0 : Math.PI; // local +X faces track channel!
        const lzBase = (hash2i(slotIdx, salt) - 0.5) * 44;

        if (kind === 'hero_cove_dock') {
          const baseDist = hw + 38 + rSide * 22;
          const cx = sgn * (baseDist + 48);
          const sc = 0.96 + hash2i(slotIdx, salt + 11) * 0.24;
          const hRot = facingYaw + (hash2i(slotIdx, salt + 7) - 0.5) * 0.35;

          counts.headA = pushInstance(headlandAIM, counts.headA, sx0, sz0, cosY, sinY, cx, 0, lzBase, hRot, sc * 1.15, sc * 1.18, sc * 1.18);
          counts.stackC = pushInstance(seaStackCIM, counts.stackC, sx0, sz0, cosY, sinY, cx - sgn * 18, -3, lzBase - 78, rSide * 5.0, sc * 0.86, sc * 0.92, sc * 0.88);

          // Curved golden pocket beach facing the channel
          const bx = sgn * (baseDist + 4);
          const bz = lzBase + 8;
          counts.beach = pushInstance(beachIM, counts.beach, sx0, sz0, cosY, sinY, bx, 0, bz, facingYaw, sc, sc, sc * 1.08);
          // Turquoise caustic lagoon halo + pulsing surf rings
          counts.halo = pushInstance(haloIM, counts.halo, sx0, sz0, cosY, sinY, bx - sgn * 10, 0, bz, 0, 210 * sc, 1, 225 * sc);

          // Wooden pier extending cleanly from sandy beach into turquoise lagoon (strictly outside hw + 14m!)
          if (counts.dock < MAX_DOCKS && rSide < 0.72) {
            const dockX = bx + sgn * 4 * sc;
            counts.dock = pushInstance(dockIM, counts.dock, sx0, sz0, cosY, sinY, dockX, 0, bz + 12 * sc, facingYaw, sc, 1, sc);
          }

          // Peaceful white sailboat anchored cleanly inside the turquoise lagoon (well clear of track!)
          if (counts.boat < MAX_BOATS && (slotIdx === 0 || slotIdx === 2 || rO > 0.38)) {
            const boatLX = sgn * (hw + 28 + 14 * sc);
            const boatLZ = bz - 36 * sc;
            const [wx, wz] = slotToWorldXZ(sx0, sz0, cosY, sinY, boatLX, boatLZ);
            const b = boatAnchors[counts.boat++];
            b.x = wx;
            b.z = wz;
            b.yaw = yaw + facingYaw + (sgn < 0 ? 0.65 : -0.65) + (rO - 0.5) * 0.4;
            b.scale = 1.05 + rO * 0.25;
            b.phase = slotIdx * 1.7 + salt;
          }

          // Scree & nearshore tide-pool boulders grounded cleanly around the cove
          counts.bould = pushInstance(boulderIM, counts.bould, sx0, sz0, cosY, sinY, sgn * (baseDist - 12), 1.4, lzBase + 46, rSide * 6, 11 * sc, 6.8 * sc, 9.6 * sc);
          counts.bould = pushInstance(boulderIM, counts.bould, sx0, sz0, cosY, sinY, sgn * (baseDist - 10), 1.1, lzBase - 38, rO * 5, 8.6 * sc, 5.2 * sc, 7.6 * sc);
          counts.bould = pushInstance(boulderIM, counts.bould, sx0, sz0, cosY, sinY, sgn * (baseDist + 8), 0.7, lzBase + 22, rSide * 3, 6.8 * sc, 4.2 * sc, 6.2 * sc);

          // Lush palms along sandy pocket beach edge
          const beachPalms = [
            { dx: 12, dz: -22, s: 1.08 },
            { dx: 10, dz: 2, s: 1.20 },
            { dx: 14, dz: 28, s: 0.98 },
            { dx: 20, dz: -8, s: 1.14 }
          ];
          for (let k = 0; k < beachPalms.length; k++) {
            const bp = beachPalms[k];
            const q = queryArchetypeWorld(beachData.grid, bx, 0, bz, facingYaw, sc, sc, sc * 1.08, -bp.dx, bp.dz);
            if (q.rawY > 1.2) {
              counts.palm = pushPalm(counts.palm, sx0, sz0, cosY, sinY, q.lx, q.ly - 0.55, q.lz, rSide * 6 + k * 1.4, bp.s);
            }
          }

          // Dense grounded palms & lush tropical bushes crowning headland A
          scatterFoliageOnArchetype(
            counts,
            archA.grid,
            cx,
            0,
            lzBase,
            hRot,
            sc * 1.15,
            sc * 1.18,
            sc * 1.18,
            sx0,
            sz0,
            cosY,
            sinY,
            slotIdx * 101 + salt,
            7,
            13,
            8.0,
            52
          );
          scatterFoliageOnArchetype(
            counts,
            archC.grid,
            cx - sgn * 18,
            -3,
            lzBase - 78,
            rSide * 5.0,
            sc * 0.86,
            sc * 0.92,
            sc * 0.88,
            sx0,
            sz0,
            cosY,
            sinY,
            slotIdx * 131 + salt,
            2,
            5,
            6.0,
            24
          );
        } else if (kind === 'waterfall_lighthouse') {
          const baseDist = hw + 38 + rSide * 18;
          const cx = sgn * (baseDist + 48);
          const sc = 0.98 + hash2i(slotIdx, salt + 13) * 0.22;
          const hRot = facingYaw; // Ravine faces strictly toward the channel!

          counts.headB = pushInstance(headlandBIM, counts.headB, sx0, sz0, cosY, sinY, cx, 0, lzBase, hRot, sc * 1.12, sc * 1.08, sc * 1.16);
          counts.halo = pushInstance(haloIM, counts.halo, sx0, sz0, cosY, sinY, cx - sgn * 32, 0, lzBase, 0, 200 * sc, 1, 215 * sc);

          // Cascading white waterfall + billowing base mist cloud tumbling from ravine mouth!
          if (counts.wf < MAX_WATERFALLS) {
            const wfX = cx - sgn * 28 * sc;
            counts.wf = pushInstance(waterfallIM, counts.wf, sx0, sz0, cosY, sinY, wfX, 0, lzBase, facingYaw + Math.PI * 0.5, sc * 1.05, sc * 1.05, sc);
            const mistX = cx - sgn * 39 * sc;
            pushInstance(waterfallMistIM, counts.wf - 1, sx0, sz0, cosY, sinY, mistX, 0, lzBase, facingYaw, sc * 1.15, sc, sc * 1.15);
          }

          // Classic red-and-white striped coastal lighthouse anchored solidly atop forward promontory peak!
          if (counts.lh < MAX_LIGHTHOUSES && (slotIdx === 1 || slotIdx === 3 || rO > 0.48)) {
            const qLH = queryArchetypeWorld(
              archB.grid,
              cx,
              0,
              lzBase,
              hRot,
              sc * 1.12,
              sc * 1.08,
              sc * 1.16,
              -8,
              sgn < 0 ? 32 : -32
            );
            const lhY = Math.max(38 * sc, qLH.ly - 1.5);
            const lhSc = 0.92 + rSide * 0.14;
            const lhIdx = counts.lh;
            counts.lh = pushInstance(lhTowerIM, lhIdx, sx0, sz0, cosY, sinY, qLH.lx, lhY, qLH.lz, rSide * 2, lhSc, lhSc, lhSc);
            pushInstance(lhIronIM, lhIdx, sx0, sz0, cosY, sinY, qLH.lx, lhY, qLH.lz, rSide * 2, lhSc, lhSc, lhSc);
            const [wx, wz] = slotToWorldXZ(sx0, sz0, cosY, sinY, qLH.lx, qLH.lz);
            const la = lhAnchors[lhIdx];
            la.x = wx;
            la.y = WATER_Y + lhY;
            la.z = wz;
            la.scale = lhSc;
            la.phase = slotIdx * 1.3 + salt;
          }

          counts.bould = pushInstance(boulderIM, counts.bould, sx0, sz0, cosY, sinY, cx - sgn * 56, 1.3, lzBase + 34, rSide * 6, 11 * sc, 6.2 * sc, 9.2 * sc);
          counts.bould = pushInstance(boulderIM, counts.bould, sx0, sz0, cosY, sinY, cx - sgn * 50, 0.9, lzBase - 30, rO * 5, 8.5 * sc, 4.8 * sc, 7.6 * sc);

          scatterFoliageOnArchetype(
            counts,
            archB.grid,
            cx,
            0,
            lzBase,
            hRot,
            sc * 1.12,
            sc * 1.08,
            sc * 1.16,
            sx0,
            sz0,
            cosY,
            sinY,
            slotIdx * 149 + salt,
            6,
            13,
            10.0,
            48
          );
        } else if (kind === 'rock_arch_bay') {
          const baseDist = hw + 58 + rSide * 20;
          const cx = sgn * baseDist;
          const sc = 0.96 + hash2i(slotIdx, salt + 19) * 0.22;
          const aRot = facingYaw + (sgn < 0 ? 0.36 : -0.36);

          counts.arch = pushInstance(rockArchIM, counts.arch, sx0, sz0, cosY, sinY, cx, 0, lzBase, aRot, sc, sc, sc);
          counts.halo = pushInstance(haloIM, counts.halo, sx0, sz0, cosY, sinY, cx, 0, lzBase, 0, 195 * sc, 1, 210 * sc);
          // Boulders & perched greenery on arch crown / piers
          counts.bould = pushInstance(boulderIM, counts.bould, sx0, sz0, cosY, sinY, cx - sgn * 26, 1.2, lzBase + 46, rSide * 4, 10 * sc, 6.0 * sc, 8.4 * sc);
          counts.bould = pushInstance(boulderIM, counts.bould, sx0, sz0, cosY, sinY, cx - sgn * 18, 1.1, lzBase - 44, rO * 6, 9.2 * sc, 5.4 * sc, 7.8 * sc);
          counts.palm = pushPalm(counts.palm, sx0, sz0, cosY, sinY, cx, 57.5 * sc, lzBase, rSide * 5, 0.95);
          counts.bush = pushInstance(bushIM, counts.bush, sx0, sz0, cosY, sinY, cx + 2, 56.5 * sc, lzBase - 9, 1.1, 1.45 * sc, 1.15 * sc, 1.45 * sc);
          counts.bush = pushInstance(bushIM, counts.bush, sx0, sz0, cosY, sinY, cx - 2, 56.0 * sc, lzBase + 10, 2.4, 1.35 * sc, 1.05 * sc, 1.35 * sc);

          // Tiny peaceful white sailboat framed near the rock arch bay
          if (counts.boat < MAX_BOATS) {
            const boatLX = sgn * (hw + 28 + 10 * sc);
            const boatLZ = lzBase + 26;
            const [wx, wz] = slotToWorldXZ(sx0, sz0, cosY, sinY, boatLX, boatLZ);
            const b = boatAnchors[counts.boat++];
            b.x = wx;
            b.z = wz;
            b.yaw = yaw + facingYaw - sgn * 0.45;
            b.scale = 1.0 + rSide * 0.2;
            b.phase = slotIdx * 2.1 + salt;
          }
        } else if (kind === 'sea_stack_reef') {
          const baseDist = hw + 28 + rSide * 26;
          const cx = sgn * baseDist;
          const sc = 0.90 + hash2i(slotIdx, salt + 23) * 0.28;

          counts.stackC = pushInstance(seaStackCIM, counts.stackC, sx0, sz0, cosY, sinY, cx, -2, lzBase, rSide * 6.28, sc, sc * 0.96, sc);
          counts.stackC = pushInstance(seaStackCIM, counts.stackC, sx0, sz0, cosY, sinY, cx + sgn * 32, -4, lzBase - 34, rO * 6.28, sc * 0.68, sc * 0.68, sc * 0.68);
          counts.halo = pushInstance(haloIM, counts.halo, sx0, sz0, cosY, sinY, cx + sgn * 8, 0, lzBase - 10, 0, 145 * sc, 1, 158 * sc);
          counts.bould = pushInstance(boulderIM, counts.bould, sx0, sz0, cosY, sinY, cx - sgn * 18, 1.4, lzBase + 22, rSide * 5, 9.6 * sc, 5.8 * sc, 8.2 * sc);

          scatterFoliageOnArchetype(
            counts,
            archC.grid,
            cx,
            -2,
            lzBase,
            rSide * 6.28,
            sc,
            sc * 0.96,
            sc,
            sx0,
            sz0,
            cosY,
            sinY,
            slotIdx * 173 + salt,
            3,
            7,
            8.0,
            26
          );
        }
      };

      if (leftKind) buildSide(-1, leftKind, rL, 19);
      if (rightKind) buildSide(1, rightKind, rR, 61);

      // Far-left outer archipelago silhouette islands for deep layered coastal vista
      if (rO > 0.35 && counts.headA < MAX_HEAD_A) {
        const ox = -(hw + 320 + hash2i(slotIdx, 101) * 280);
        const oz = (hash2i(slotIdx, 103) - 0.5) * 90;
        const osc = 1.25 + hash2i(slotIdx, 109) * 0.85;
        counts.headA = pushInstance(headlandAIM, counts.headA, sx0, sz0, cosY, sinY, ox, -4, oz, rO * 6.28, osc, osc * 0.82, osc);
      }
    }

    headlandAIM.count = counts.headA;
    headlandBIM.count = counts.headB;
    seaStackCIM.count = counts.stackC;
    rockArchIM.count = counts.arch;
    boulderIM.count = counts.bould;
    beachIM.count = counts.beach;
    haloIM.count = counts.halo;
    palmTrunkIM.count = counts.palm;
    palmFrondIM.count = counts.palm;
    bushIM.count = counts.bush;
    waterfallIM.count = counts.wf;
    waterfallMistIM.count = counts.wf;
    lhTowerIM.count = counts.lh;
    lhIronIM.count = counts.lh;
    lhBeaconIM.count = counts.lh;
    dockIM.count = counts.dock;
    boatHullIM.count = counts.boat;
    boatSailIM.count = counts.boat;
    activeBoatCount = counts.boat;
    activeLHCount = counts.lh;

    const staticIMs = [
      headlandAIM, headlandBIM, seaStackCIM, rockArchIM, boulderIM,
      beachIM, haloIM, palmTrunkIM, palmFrondIM, bushIM,
      waterfallIM, waterfallMistIM, lhTowerIM, lhIronIM, dockIM
    ];
    for (let i = 0; i < staticIMs.length; i++) {
      staticIMs[i].instanceMatrix.needsUpdate = true;
    }
  }

  function applyBiomeVisuals(b) {
    scene.fog.color.setHex(b.fogColor);
    scene.fog.near = b.fogNear || WORLD.FOG_NEAR;
    scene.fog.far = b.fogFar || WORLD.FOG_FAR;

    _sunDirVec.set(b.sunDir[0], b.sunDir[1], b.sunDir[2]).normalize();
    currentWaveHeight = b.waveHeight || 1.55;
    currentWaveSpeed = b.waveSpeed || 1.32;

    sunLight.color.setHex(b.sunColor);
    sunLight.intensity = b.sunIntensity;
    hemiLight.color.setHex(b.hemiSky);
    hemiLight.groundColor.setHex(b.hemiGround);
    hemiLight.intensity = b.hemiIntensity;
    fillLight.color.setHex(b.rimColor);
    fillLight.intensity = b.rimIntensity * 0.92;

    sharedEnvUniforms.uSunDir.value.copy(_sunDirVec);
    sharedEnvUniforms.uSunColor.value.setHex(b.sunColor);
    sharedEnvUniforms.uSunGlow.value.setHex(b.sunGlow);
    sharedEnvUniforms.uCloudColor.value.setHex(b.cloudColor);
    sharedEnvUniforms.uCloudShadow.value.setHex(b.cloudShadow);
    sharedEnvUniforms.uSkyHorizon.value.setHex(b.skyHorizon);
    sharedEnvUniforms.uMountainFar.value.setHex(b.mountainFar !== undefined ? b.mountainFar : b.outerRidge);
    sharedEnvUniforms.uFogColor.value.setHex(b.fogColor);
    sharedEnvUniforms.uFogNear.value = b.fogNear || WORLD.FOG_NEAR;
    sharedEnvUniforms.uFogFar.value = b.fogFar || WORLD.FOG_FAR;
    sharedEnvUniforms.uWaterShallow.value.setHex(b.waterShallow);
    sharedEnvUniforms.uWaterFoam.value.setHex(b.waterFoam);
    sharedEnvUniforms.uFoliageMain.value.setHex(b.foliageMain);
    sharedEnvUniforms.uFoliageAlt.value.setHex(b.foliageAlt);

    const su = skyBundle.uniforms;
    su.uSkyZenith.value.setHex(b.skyZenith);
    su.uSkyMid.value.setHex(b.skyMid);
    su.uSkyHorizon.value.setHex(b.skyHorizon);
    su.uCloudColor.value.setHex(b.cloudColor);
    su.uSunDir.value.copy(_sunDirVec);
    su.uSunColor.value.setHex(b.sunColor);
    su.uSunGlow.value.setHex(b.sunGlow);
    su.uSunDiscSize.value = b.sunDiscSize;
    su.uAuroraStrength.value = b.auroraStrength || 0;
    su.uStarStrength.value = b.starStrength || 0;

    const wu = waterBundle.uniforms;
    wu.uWaterDeep.value.setHex(b.waterDeep);
    wu.uWaterMid.value.setHex(b.waterMid !== undefined ? b.waterMid : b.waterDeep);
    wu.uWaterShallow.value.setHex(b.waterShallow);
    wu.uWaterHighlight.value.setHex(b.waterHighlight);
    wu.uWaterFoam.value.setHex(b.waterFoam);
    wu.uWaterGlint.value.setHex(b.waterGlint);
    wu.uSkyHorizon.value.setHex(b.skyHorizon);
    wu.uSkyZenith.value.setHex(b.skyZenith);
    wu.uSunDir.value.copy(_sunDirVec);
    wu.uSunColor.value.setHex(b.sunColor);
    wu.uSunGlow.value.setHex(b.sunGlow);
    wu.uFogColor.value.setHex(b.fogColor);
    wu.uFogNear.value = b.fogNear || WORLD.FOG_NEAR;
    wu.uFogFar.value = b.fogFar || WORLD.FOG_FAR;
    wu.uWaveHeight.value = currentWaveHeight;
    wu.uWaveSpeed.value = currentWaveSpeed;
    wu.uFresnelPower.value = b.fresnelPower;
    wu.uWaterRoughness.value = b.waterRoughness;

    const cu = cliffBundle.uniforms;
    cu.uWallBase.value.setHex(b.wallBase);
    cu.uWallMid.value.setHex(b.wallMid);
    cu.uWallDark.value.setHex(b.wallDark !== undefined ? b.wallDark : 0x3b3d46);
    cu.uWallRidge.value.setHex(b.wallRidge);
    cu.uFoliageMain.value.setHex(b.foliageMain);
    cu.uFoliageAlt.value.setHex(b.foliageAlt);
    cu.uWaterShallow.value.setHex(b.waterShallow);
    cu.uSunDir.value.copy(_sunDirVec);
    cu.uSunColor.value.setHex(b.sunColor);
    cu.uSkyHorizon.value.setHex(b.skyHorizon);
    cu.uFogColor.value.setHex(b.fogColor);
    cu.uFogNear.value = b.fogNear || WORLD.FOG_NEAR;
    cu.uFogFar.value = b.fogFar || WORLD.FOG_FAR;

    const sandHex = b.sandColor !== undefined ? b.sandColor : 0xdfc488;
    beachBundle.uniforms.uSandColor.value.setHex(sandHex);
    beachBundle.uniforms.uSandWet.value.setHex(sandHex).multiplyScalar(0.70);
  }

  function update(dt, s, jetWorldPos, lateralOffset, speed, elapsed) {
    const safeS = Math.max(0, s || 0);
    const t = typeof elapsed === 'number' && Number.isFinite(elapsed) ? elapsed : 0;
    const spd = typeof speed === 'number' && Number.isFinite(speed) ? speed : WORLD.BASE_SPEED;

    track.sample(safeS, _trackSample);
    getBiomeBlendState(safeS, _biomeState);
    lerpBiome(BIOMES[_biomeState.index], BIOMES[_biomeState.nextIndex], _biomeState.blend, _blendedBiome);
    applyBiomeVisuals(_blendedBiome);

    sharedEnvUniforms.uTime.value = t;
    waterBundle.uniforms.uTime.value = t;
    skyBundle.uniforms.uTime.value = t;
    sunbeamBundle.uniforms.uTime.value = t;
    cliffBundle.uniforms.uTime.value = t;
    lighthouseBeaconMat.uniforms.uTime.value = t;

    const jx = jetWorldPos && Number.isFinite(jetWorldPos.x) ? jetWorldPos.x : _trackSample.x;
    const jy = jetWorldPos && Number.isFinite(jetWorldPos.y) ? jetWorldPos.y : WORLD.ALTITUDE;
    const jz = jetWorldPos && Number.isFinite(jetWorldPos.z) ? jetWorldPos.z : _trackSample.z;

    // Sky, clouds, distant volcanoes & far ocean skirt follow jet smoothly
    skyMesh.position.set(jx, Math.max(0, jy * 0.22), jz);
    skirtMesh.position.set(jx, WATER_Y - 1.8, jz);

    cloudRingGroup.position.set(jx, WATER_Y, jz);
    cloudRingGroup.rotation.y = _trackSample.yaw * 0.26 + Math.sin(t * 0.014) * 0.015;

    volcanoRingGroup.position.set(jx, WATER_Y, jz);
    volcanoRingGroup.rotation.y = _trackSample.yaw * 0.42;

    // World-XZ snapped 3800x3800 ocean grid centered strongly ahead — zero wave swimming!
    const aheadX = jx + _trackSample.tx * 1180;
    const aheadZ = jz + _trackSample.tz * 1180;
    const snapX = Math.floor(aheadX / OCEAN_SNAP) * OCEAN_SNAP;
    const snapZ = Math.floor(aheadZ / OCEAN_SNAP) * OCEAN_SNAP;
    oceanMesh.position.set(snapX, WATER_Y, snapZ);
    waterBundle.uniforms.uOceanOffset.value.set(snapX, snapZ);

    // Tight ±90m shadow frustum tracking hero jet ONLY!
    sunLight.position.set(
      jx + _sunDirVec.x * 185,
      Math.max(70, jy + _sunDirVec.y * 185),
      jz + _sunDirVec.z * 185
    );
    sunLight.target.position.set(jx + _trackSample.tx * 18, jy * 0.4, jz + _trackSample.tz * 18);
    sunLight.target.updateMatrixWorld();
    fillLight.position.set(jx - _sunDirVec.x * 150, 68, jz - _sunDirVec.z * 150);

    // Soft diagonal sunbeams oriented automatically toward sunDir.x
    const beamFade = clampNum(
      1.0 - (_blendedBiome.starStrength || 0) * 1.4 - (_blendedBiome.auroraStrength || 0) * 1.0,
      0,
      1
    );
    sunbeamMesh.visible = beamFade > 0.04;
    if (sunbeamMesh.visible) {
      const sunSide = _sunDirVec.x >= 0 ? 1 : -1;
      sunbeamBundle.uniforms.uColor.value.setHex(_blendedBiome.sunGlow || 0xfff0c4);
      sunbeamBundle.uniforms.uStrength.value = (0.16 + 0.03 * Math.sin(t * 0.65)) * beamFade;
      const px = jx + _trackSample.tx * 1800 + _trackSample.rx * (680 * sunSide);
      const pz = jz + _trackSample.tz * 1800 + _trackSample.rz * (680 * sunSide);
      sunbeamMesh.position.set(px, 470, pz);
      sunbeamMesh.rotation.set(0, _trackSample.yaw, sunSide < 0 ? 0.55 : 0);
    }

    // Rebuild instanced archipelago pools ONLY on 310m slot crossings
    const centerSlot = Math.floor(safeS / SLOT_LEN);
    if (centerSlot !== lastCenterSlot) {
      lastCenterSlot = centerSlot;
      rebuildArchipelagoInstances(centerSlot);
    }

    // Animate gently bobbing white sailboats locked to exact Gerstner waves
    if (activeBoatCount > 0) {
      const tScaled = t * currentWaveSpeed;
      for (let i = 0; i < activeBoatCount; i++) {
        const b = boatAnchors[i];
        const wy = evalWaveHeightJS(b.x, b.z, tScaled, currentWaveHeight);
        const slope = evalWaveSlopeJS(b.x, b.z, tScaled, currentWaveHeight);
        const pitch = clampNum(slope[1] * 1.8 + Math.sin(t * 1.2 + b.phase) * 0.035, -0.22, 0.22);
        const roll = clampNum(-slope[0] * 1.8 + Math.cos(t * 0.95 + b.phase) * 0.045, -0.22, 0.22);
        _pos.set(b.x, WATER_Y + wy - 0.15, b.z);
        _euler.set(pitch, b.yaw + Math.sin(t * 0.35 + b.phase) * 0.05, roll, 'YXZ');
        _quat.setFromEuler(_euler);
        _scale.set(b.scale, b.scale, b.scale);
        _m.compose(_pos, _quat, _scale);
        boatHullIM.setMatrixAt(i, _m);
        boatSailIM.setMatrixAt(i, _m);
      }
      boatHullIM.instanceMatrix.needsUpdate = true;
      boatSailIM.instanceMatrix.needsUpdate = true;
    }

    // Animate slowly sweeping volumetric lighthouse beacons
    if (activeLHCount > 0) {
      for (let i = 0; i < activeLHCount; i++) {
        const la = lhAnchors[i];
        _pos.set(la.x, la.y, la.z);
        _euler.set(0, t * 0.72 + la.phase, 0, 'YXZ');
        _quat.setFromEuler(_euler);
        _scale.set(la.scale, la.scale, la.scale);
        _m.compose(_pos, _quat, _scale);
        lhBeaconIM.setMatrixAt(i, _m);
      }
      lhBeaconIM.instanceMatrix.needsUpdate = true;
    }

    // Animate subtle outer-flank 900 m/s wind-speed streaks
    const speedRatio = clampNum(spd / Math.max(1, WORLD.BASE_SPEED), 0, 1.35);
    streakMat.uniforms.uOpacity.value = clampNum((speedRatio - 0.35) * 0.22, 0, 0.20);
    streakIM.visible = streakMat.uniforms.uOpacity.value > 0.01;
    if (streakIM.visible) {
      const stretch = 0.72 + speedRatio * 1.15;
      _euler.set(0, _trackSample.yaw, 0, 'YXZ');
      _quat.setFromEuler(_euler);
      _scale.set(1, 1, stretch);
      for (let i = 0; i < STREAK_COUNT; i++) {
        const st = streakData[i];
        const cycle = (t * spd * 0.65 + st.offset) % 940;
        const aheadDist = 660 - cycle;
        _pos.set(
          _trackSample.x + _trackSample.tx * aheadDist + _trackSample.rx * st.lat,
          st.y,
          _trackSample.z + _trackSample.tz * aheadDist + _trackSample.rz * st.lat
        );
        _m.compose(_pos, _quat, _scale);
        streakIM.setMatrixAt(i, _m);
      }
      streakIM.instanceMatrix.needsUpdate = true;
    }

    initialized = true;
  }

  function reset() {
    lastCenterSlot = -999999;
    initialized = false;
    update(0, 0, { x: 0, y: WORLD.ALTITUDE, z: 0 }, 0, WORLD.BASE_SPEED, 0);
  }

  function checkCollision(s, lateralOffset, halfSpan) {
    const safeS = Math.max(0, s || 0);
    track.sample(safeS, _collSample);
    const span = typeof halfSpan === 'number' ? halfSpan : 6.2;
    const forgivingHalf = _collSample.halfWidth + 8.0;
    if (Math.abs(lateralOffset) + span > forgivingHalf) {
      const side = lateralOffset >= 0 ? 1 : -1;
      const hitLat = side * forgivingHalf;
      const nxRaw = -side * _collSample.rx;
      const nzRaw = -side * _collSample.rz;
      const nyRaw = 0.12;
      const inv = 1 / (Math.hypot(nxRaw, nyRaw, nzRaw) || 1);
      return {
        side,
        x: _collSample.x + _collSample.rx * hitLat,
        y: WORLD.ALTITUDE,
        z: _collSample.z + _collSample.rz * hitLat,
        nx: nxRaw * inv,
        ny: nyRaw * inv,
        nz: nzRaw * inv,
        kind: 'wall'
      };
    }
    return null;
  }

  function getWallProximity(s, lateralOffset, halfSpan) {
    const safeS = Math.max(0, s || 0);
    track.sample(safeS, _proxSample);
    const span = typeof halfSpan === 'number' ? halfSpan : 6.2;
    const gap = _proxSample.halfWidth + 8.0 - (Math.abs(lateralOffset) + span);
    const warnDist = 36.0;
    if (gap >= warnDist) return 0;
    if (gap <= 0) return 1;
    const t = 1 - gap / warnDist;
    return t * t * (3 - 2 * t);
  }

  function getCurrentBiome(s) {
    const st = getBiomeBlendState(Math.max(0, s || 0), _biomeState);
    const b = BIOMES[st.activeIndex];
    return {
      index: st.activeIndex,
      id: b.id,
      name: b.name,
      accent: b.accent,
      blend: st.blend,
      nextIndex: st.nextIndex,
      portalProximity: st.portalProximity,
      biomeProgress: st.biomeProgress
    };
  }

  function getSunDirection() {
    return _sunDirVec.clone();
  }

  function dispose() {
    scene.remove(rootGroup);
    const instanced = [
      headlandAIM, headlandBIM, seaStackCIM, rockArchIM, boulderIM,
      beachIM, haloIM, palmTrunkIM, palmFrondIM, bushIM,
      waterfallIM, waterfallMistIM, lhTowerIM, lhIronIM, lhBeaconIM,
      dockIM, boatHullIM, boatSailIM, streakIM
    ];
    for (let i = 0; i < instanced.length; i++) {
      if (instanced[i] && typeof instanced[i].dispose === 'function') {
        instanced[i].dispose();
      }
    }
    for (let i = 0; i < disposables.length; i++) {
      const item = disposables[i];
      if (item && typeof item.dispose === 'function') {
        item.dispose();
      }
    }
    disposables.length = 0;
  }

  if (!initialized) {
    reset();
  }

  return {
    update,
    reset,
    checkCollision,
    getWallProximity,
    getCurrentBiome,
    getSunDirection,
    dispose
  };
}
