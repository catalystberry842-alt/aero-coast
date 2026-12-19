import { WORLD } from './config.js';

/**
 * Four sunlit natural coastal biomes anchored on the tropical archipelago.
 * Zero-allocation smooth interpolation via getBiomeBlendState() and lerpBiome().
 */
export const BIOMES = [
  {
    id: 'tropical_archipelago',
    name: 'TROPICAL ARCHIPELAGO',
    accent: '#0cb8c4',

    // Deep cerulean-royal sky -> vivid azure mid -> sunlit aqua-cream horizon
    skyZenith: 0x0a56b8,
    skyMid: 0x3492e8,
    skyHorizon: 0xcbe8f8,
    fogColor: 0x96cef0,
    fogNear: 980,
    fogFar: 2900,
    cloudColor: 0xfffcf5,
    cloudShadow: 0x6f93bd,

    // Warm golden sunlit coastal light (unit vector)
    sunDir: [0.64, 0.48, -0.60],
    sunColor: 0xfff4d6,
    sunGlow: 0xffdca0,
    sunIntensity: 3.1,
    sunDiscSize: 0.026,
    hemiSky: 0xaad8fa,
    hemiGround: 0x1e5c78,
    hemiIntensity: 1.32,
    rimColor: 0x7fd2f2,
    rimIntensity: 0.85,
    ambientIntensity: 0.32,
    exposure: 1.05,

    // Deep sapphire ocean -> vibrant cobalt -> glowing emerald-turquoise shallows
    waterDeep: 0x033262,
    waterMid: 0x065fa0,
    waterShallow: 0x0cb8c4,
    waterHighlight: 0x26d8dc,
    waterFoam: 0xf4fafc,
    waterGlint: 0xfff1c8,
    waveHeight: 1.55,
    waveSpeed: 1.35,
    waterRoughness: 0.11,
    fresnelPower: 3.2,

    // Rugged warm grey-ochre limestone/basalt cliffs & natural lush tropical greens
    wallBase: 0xa6947c,
    wallMid: 0x6b625a,
    wallDark: 0x3b3d46,
    wallRidge: 0xcbb798,
    wallRim: 0xdccbb0,
    sandColor: 0xdfc488,
    outerRidge: 0x5c8ab5,
    mountainFar: 0x628fb8,
    foliageMain: 0x2a6d2e,
    foliageAlt: 0x4c8c30,
    structureBase: 0x6b7783,
    structureAccent: 0xdc2f29,
    emissiveColor: 0xfff0c8,
    emissiveStrength: 0.06,

    // Atmospheric feature flags
    auroraStrength: 0.0,
    starStrength: 0.0,
    particleColor: 0xf6fbff,
    particleSpeed: 1.2
  },
  {
    id: 'coral_golden_atoll',
    name: 'CORAL GOLDEN ATOLL',
    accent: '#e8a848',

    // Sun-drenched golden afternoon cobalt fading to warm sand-aqua haze
    skyZenith: 0x13529c,
    skyMid: 0x488fd0,
    skyHorizon: 0xf4d8b2,
    fogColor: 0xc0d9e6,
    fogNear: 960,
    fogFar: 2820,
    cloudColor: 0xfff2dc,
    cloudShadow: 0x7a95b6,

    // Warm golden late-afternoon coastal sun (normalized)
    sunDir: [0.679, 0.379, -0.629],
    sunColor: 0xffe0a6,
    sunGlow: 0xffbc68,
    sunIntensity: 3.2,
    sunDiscSize: 0.030,
    hemiSky: 0xf6dec0,
    hemiGround: 0x1b667a,
    hemiIntensity: 1.28,
    rimColor: 0x7ad6e8,
    rimIntensity: 0.86,
    ambientIntensity: 0.33,
    exposure: 1.06,

    // Translucent emerald-turquoise coral reefs meeting deep cerulean sea
    waterDeep: 0x043d6b,
    waterMid: 0x06729c,
    waterShallow: 0x14c4ba,
    waterHighlight: 0x48ded0,
    waterFoam: 0xf8f6ef,
    waterGlint: 0xffe49e,
    waveHeight: 1.48,
    waveSpeed: 1.28,
    waterRoughness: 0.10,
    fresnelPower: 3.1,

    // Warm amber limestone cliffs & sun-kissed olive palms
    wallBase: 0xb6946c,
    wallMid: 0x78604d,
    wallDark: 0x403b45,
    wallRidge: 0xdac098,
    wallRim: 0xebd3ad,
    sandColor: 0xe6ca96,
    outerRidge: 0x6f8faf,
    mountainFar: 0x7490ad,
    foliageMain: 0x31692c,
    foliageAlt: 0x5c8a30,
    structureBase: 0x717d8a,
    structureAccent: 0xdc3629,
    emissiveColor: 0xffdfb0,
    emissiveStrength: 0.08,

    auroraStrength: 0.0,
    starStrength: 0.0,
    particleColor: 0xfff3db,
    particleSpeed: 1.25
  },
  {
    id: 'azure_glacier_strait',
    name: 'AZURE GLACIER STRAIT',
    accent: '#42c8e8',

    // Crisp sunlit polar cerulean sky
    skyZenith: 0x0d4b94,
    skyMid: 0x3684cc,
    skyHorizon: 0xcbeaf5,
    fogColor: 0xaad6e8,
    fogNear: 980,
    fogFar: 2860,
    cloudColor: 0xf7fbff,
    cloudShadow: 0x7296bd,

    // Crisp bright Arctic sunlight (normalized)
    sunDir: [-0.58, 0.44, -0.686],
    sunColor: 0xf4faff,
    sunGlow: 0xb0ecff,
    sunIntensity: 3.0,
    sunDiscSize: 0.024,
    hemiSky: 0xbce8fc,
    hemiGround: 0x265c82,
    hemiIntensity: 1.38,
    rimColor: 0x6ee6fa,
    rimIntensity: 0.94,
    ambientIntensity: 0.36,
    exposure: 1.04,

    // Deep mirror fjord blues with clear glacial cyan shallows
    waterDeep: 0x032c5c,
    waterMid: 0x06548c,
    waterShallow: 0x1cb4cc,
    waterHighlight: 0x5ee0ef,
    waterFoam: 0xf5fbff,
    waterGlint: 0xebf8ff,
    waveHeight: 1.35,
    waveSpeed: 1.15,
    waterRoughness: 0.08,
    fresnelPower: 3.3,

    // Fractured polar basalt & sunlit glacier blue-white ice cliffs
    wallBase: 0xa6cadc,
    wallMid: 0x5d849c,
    wallDark: 0x2f465e,
    wallRidge: 0xdfeff7,
    wallRim: 0xf4fbff,
    sandColor: 0xd0e2ea,
    outerRidge: 0x689bc0,
    mountainFar: 0x6c99ba,
    foliageMain: 0x245a4a,
    foliageAlt: 0x3b7a62,
    structureBase: 0x687b8c,
    structureAccent: 0xdc302c,
    emissiveColor: 0x9deeff,
    emissiveStrength: 0.12,

    auroraStrength: 0.32,
    starStrength: 0.08,
    particleColor: 0xf0faff,
    particleSpeed: 1.18
  },
  {
    id: 'sunset_fleet_bay',
    name: 'GOLDEN SUNSET BAY',
    accent: '#ff7d52',

    // Dramatic coastal golden-coral sunset under deep cobalt-indigo zenith
    skyZenith: 0x1a3e8a,
    skyMid: 0x5d6ab0,
    skyHorizon: 0xf5a874,
    fogColor: 0xc99a92,
    fogNear: 940,
    fogFar: 2740,
    cloudColor: 0xffdfc2,
    cloudShadow: 0x6a6d9c,

    // Low dramatic golden-coral coastal sun (normalized)
    sunDir: [0.71, 0.25, -0.658],
    sunColor: 0xffc07a,
    sunGlow: 0xff783c,
    sunIntensity: 3.25,
    sunDiscSize: 0.034,
    hemiSky: 0xf2bfa0,
    hemiGround: 0x223e68,
    hemiIntensity: 1.15,
    rimColor: 0x64b4e8,
    rimIntensity: 0.96,
    ambientIntensity: 0.30,
    exposure: 1.07,

    // Deep sapphire-indigo ocean catching warm golden shimmer & turquoise coves
    waterDeep: 0x042354,
    waterMid: 0x094884,
    waterShallow: 0x0c96a4,
    waterHighlight: 0x2ebec4,
    waterFoam: 0xf8ebe0,
    waterGlint: 0xffc770,
    waveHeight: 1.68,
    waveSpeed: 1.38,
    waterRoughness: 0.10,
    fresnelPower: 3.1,

    // Warm silhouetted headlands with sunlit rose-amber ridges & deep coastal forest
    wallBase: 0x826766,
    wallMid: 0x524554,
    wallDark: 0x2d2d42,
    wallRidge: 0xc4957a,
    wallRim: 0xe6b692,
    sandColor: 0xd4aa82,
    outerRidge: 0x595e87,
    mountainFar: 0x585d85,
    foliageMain: 0x245532,
    foliageAlt: 0x4f782c,
    structureBase: 0x657280,
    structureAccent: 0xe0342c,
    emissiveColor: 0xffb874,
    emissiveStrength: 0.16,

    auroraStrength: 0.0,
    starStrength: 0.28,
    particleColor: 0xffdfb8,
    particleSpeed: 1.3
  }
];

const BIOME_COUNT = BIOMES.length;

function smoothstep01(t) {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

function lerpNum(a, b, t) {
  return a + (b - a) * t;
}

function lerpHexColor(a, b, t) {
  const ar = (a >> 16) & 255;
  const ag = (a >> 8) & 255;
  const ab = a & 255;
  const br = (b >> 16) & 255;
  const bg = (b >> 8) & 255;
  const bb = b & 255;
  const r = Math.round(ar + (br - ar) * t);
  const g = Math.round(ag + (bg - ag) * t);
  const bl = Math.round(ab + (bb - ab) * t);
  return (r << 16) | (g << 8) | bl;
}

const COLOR_KEYS = [
  'skyZenith',
  'skyMid',
  'skyHorizon',
  'fogColor',
  'cloudColor',
  'cloudShadow',
  'sunColor',
  'sunGlow',
  'hemiSky',
  'hemiGround',
  'rimColor',
  'waterDeep',
  'waterMid',
  'waterShallow',
  'waterHighlight',
  'waterFoam',
  'waterGlint',
  'wallBase',
  'wallMid',
  'wallDark',
  'wallRidge',
  'wallRim',
  'sandColor',
  'outerRidge',
  'mountainFar',
  'foliageMain',
  'foliageAlt',
  'structureBase',
  'structureAccent',
  'emissiveColor',
  'particleColor'
];

const NUMERIC_KEYS = [
  'fogNear',
  'fogFar',
  'sunIntensity',
  'sunDiscSize',
  'hemiIntensity',
  'rimIntensity',
  'ambientIntensity',
  'exposure',
  'waveHeight',
  'waveSpeed',
  'waterRoughness',
  'fresnelPower',
  'emissiveStrength',
  'auroraStrength',
  'starStrength',
  'particleSpeed'
];

/**
 * Returns active biome index, upcoming biome index, and smooth blend factor [0..1]
 * centered across each biome boundary (distance = k * BIOME_LENGTH).
 */
export function getBiomeBlendState(distance, out = null) {
  const target = out || {
    index: 0,
    nextIndex: 1,
    blend: 0,
    biomeProgress: 0,
    portalProximity: 0,
    activeIndex: 0
  };

  const s = distance > 0 ? distance : 0;
  const len = WORLD.BIOME_LENGTH;
  const trans = WORLD.TRANSITION_LENGTH;
  const halfTrans = trans * 0.5;

  const seg = Math.floor(s / len);
  const local = s - seg * len;
  const idx = ((seg % BIOME_COUNT) + BIOME_COUNT) % BIOME_COUNT;
  const nextIdx = (idx + 1) % BIOME_COUNT;
  const prevIdx = (idx - 1 + BIOME_COUNT) % BIOME_COUNT;

  let aIndex = idx;
  let bIndex = nextIdx;
  let blend = 0;

  if (seg > 0 && local < halfTrans) {
    aIndex = prevIdx;
    bIndex = idx;
    blend = smoothstep01(0.5 + local / trans);
  } else if (local > len - halfTrans) {
    aIndex = idx;
    bIndex = nextIdx;
    blend = smoothstep01((local - (len - halfTrans)) / trans);
  }

  // Portal proximity peaks at 1.0 right at each transition landmark (s = k * BIOME_LENGTH, k >= 1)
  const distToNext = len - local;
  const distToPrev = seg > 0 ? local : len;
  const nearest = distToNext < distToPrev ? distToNext : distToPrev;
  const portalWindow = 450;
  const portalProximity = nearest < portalWindow ? 1 - nearest / portalWindow : 0;

  target.index = aIndex;
  target.nextIndex = bIndex;
  target.blend = blend;
  target.biomeProgress = local / len;
  target.portalProximity = portalProximity;
  target.activeIndex = idx;
  return target;
}

/**
 * Linearly blends two biome presets into `out` (or a new object if omitted).
 * Keeps zero per-frame allocations when `out` is reused.
 */
export function lerpBiome(a, b, t, out = null) {
  const k = t < 0 ? 0 : t > 1 ? 1 : t;
  const res = out || { sunDir: [0, 0, -1] };

  if (!res.sunDir) {
    res.sunDir = [0, 0, -1];
  }

  for (let i = 0; i < COLOR_KEYS.length; i++) {
    const key = COLOR_KEYS[i];
    res[key] = lerpHexColor(a[key], b[key], k);
  }

  for (let i = 0; i < NUMERIC_KEYS.length; i++) {
    const key = NUMERIC_KEYS[i];
    res[key] = lerpNum(a[key], b[key], k);
  }

  const sx = lerpNum(a.sunDir[0], b.sunDir[0], k);
  const sy = lerpNum(a.sunDir[1], b.sunDir[1], k);
  const sz = lerpNum(a.sunDir[2], b.sunDir[2], k);
  const slen = Math.hypot(sx, sy, sz) || 1;
  res.sunDir[0] = sx / slen;
  res.sunDir[1] = sy / slen;
  res.sunDir[2] = sz / slen;

  const dom = k < 0.5 ? a : b;
  res.id = dom.id;
  res.name = dom.name;
  res.accent = dom.accent;

  return res;
}
