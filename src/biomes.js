import { WORLD } from './config.js';

/**
 * Five rich, cohesive, distinct daylight/sunset/polar/dusk coastal biomes
 * with zero-allocation smooth interpolation between transitions.
 */
export const BIOMES = [
  {
    id: 'golden_coast',
    name: 'AMALFI COAST',
    accent: '#f59e42',

    // Sky & atmosphere (golden Mediterranean late afternoon matching concept render)
    skyZenith: 0x1b66ad,
    skyMid: 0x67a7db,
    skyHorizon: 0xfce7c8,
    fogColor: 0xd8dde0,
    fogNear: 215,
    fogFar: 940,
    cloudColor: 0xfff6e8,
    cloudShadow: 0x9eb2c7,

    // Sun & lighting (sun tucked high upper-right casting diagonal golden god-rays!)
    sunDir: [0.64, 0.36, -0.68],
    sunColor: 0xffe4b0,
    sunGlow: 0xffc074,
    sunIntensity: 3.1,
    sunDiscSize: 0.025,
    hemiSky: 0xadd8ff,
    hemiGround: 0xb59568,
    hemiIntensity: 1.32,
    rimColor: 0x8cc8ff,
    rimIntensity: 0.82,
    ambientIntensity: 0.34,
    exposure: 1.05,

    // Ocean water (jewel turquoise coves & deep teal-sapphire strait)
    waterDeep: 0x06415c,
    waterShallow: 0x16a2a8,
    waterHighlight: 0x62dfd2,
    waterFoam: 0xfaffff,
    waterGlint: 0xfff0c2,
    waveHeight: 1.12,
    waveSpeed: 1.18,
    waterRoughness: 0.13,
    fresnelPower: 3.2,

    // Cliffs, strata & flora (golden-ochre stratified limestone + olive pines + hazy blue peaks)
    wallBase: 0xd9b98c,
    wallMid: 0xa47d56,
    wallDark: 0x5c4636,
    wallRidge: 0xebd0a8,
    wallRim: 0xf6e6c9,
    outerRidge: 0x768fa0,
    foliageMain: 0x3f6132,
    foliageAlt: 0x5f7c3c,
    structureBase: 0xf2eadb,
    structureAccent: 0xb84c35,
    emissiveColor: 0xffe3b3,
    emissiveStrength: 0.1,

    // Atmospheric feature flags
    auroraStrength: 0.0,
    starStrength: 0.0,
    particleColor: 0xfff0d4,
    particleSpeed: 1.0
  },
  {
    id: 'emerald_fjord',
    name: 'EMERALD FJORD',
    accent: '#28c79e',

    // Sky & atmosphere (crisp bright jade daylight)
    skyZenith: 0x136a8a,
    skyMid: 0x4ca9b8,
    skyHorizon: 0xd7f1eb,
    fogColor: 0xc4e5df,
    fogNear: 205,
    fogFar: 890,
    cloudColor: 0xf1fcf9,
    cloudShadow: 0x8db2b5,

    // Sun & lighting
    sunDir: [-0.42, 0.56, -0.71],
    sunColor: 0xf8fff0,
    sunGlow: 0x9ef2dc,
    sunIntensity: 2.95,
    sunDiscSize: 0.019,
    hemiSky: 0xa2ece6,
    hemiGround: 0x2c5646,
    hemiIntensity: 1.15,
    rimColor: 0x69e2c8,
    rimIntensity: 0.85,
    ambientIntensity: 0.3,
    exposure: 1.05,

    // Ocean water (crystal turquoise-teal lagoon)
    waterDeep: 0x05404a,
    waterShallow: 0x0d9d92,
    waterHighlight: 0x4ce0b9,
    waterFoam: 0xf2fffc,
    waterGlint: 0xe6fff6,
    waveHeight: 0.9,
    waveSpeed: 1.0,
    waterRoughness: 0.12,
    fresnelPower: 3.1,

    // Cliffs, strata & flora (dark wet volcanic basalt + lush emerald canopies)
    wallBase: 0x4f5b5d,
    wallMid: 0x353f43,
    wallDark: 0x1e2629,
    wallRidge: 0x5c735f,
    wallRim: 0xa8d4b7,
    outerRidge: 0x334747,
    foliageMain: 0x1f6e43,
    foliageAlt: 0x3da05c,
    structureBase: 0x465254,
    structureAccent: 0x92f0dc,
    emissiveColor: 0xc2fff0,
    emissiveStrength: 0.12,

    // Atmospheric feature flags
    auroraStrength: 0.0,
    starStrength: 0.0,
    particleColor: 0xe4fff8,
    particleSpeed: 1.08
  },
  {
    id: 'crimson_canyon',
    name: 'CRIMSON GORGE',
    accent: '#ef6b3a',

    // Sky & atmosphere (dramatic blazing amber-rose sunset)
    skyZenith: 0x4a2f59,
    skyMid: 0xc95b45,
    skyHorizon: 0xffc680,
    fogColor: 0xe89e6f,
    fogNear: 200,
    fogFar: 880,
    cloudColor: 0xffd7a3,
    cloudShadow: 0x994a42,

    // Sun & lighting
    sunDir: [0.22, 0.19, -0.95],
    sunColor: 0xffb36b,
    sunGlow: 0xff6e3a,
    sunIntensity: 3.35,
    sunDiscSize: 0.032,
    hemiSky: 0xffb88c,
    hemiGround: 0x6e311d,
    hemiIntensity: 0.92,
    rimColor: 0xff914d,
    rimIntensity: 0.9,
    ambientIntensity: 0.25,
    exposure: 1.08,

    // Ocean water (molten golden copper river)
    waterDeep: 0x3e1e1c,
    waterShallow: 0x8f4628,
    waterHighlight: 0xe6954c,
    waterFoam: 0xffecd6,
    waterGlint: 0xffd98a,
    waveHeight: 0.95,
    waveSpeed: 1.25,
    waterRoughness: 0.15,
    fresnelPower: 3.2,

    // Cliffs, strata & flora (terracotta/vermilion/ochre stratified sandstone)
    wallBase: 0xc45d36,
    wallMid: 0x933924,
    wallDark: 0x541f18,
    wallRidge: 0xe4924c,
    wallRim: 0xffcb8c,
    outerRidge: 0x733229,
    foliageMain: 0x7a6d33,
    foliageAlt: 0xa6893e,
    structureBase: 0xa85535,
    structureAccent: 0xffb454,
    emissiveColor: 0xff9a52,
    emissiveStrength: 0.1,

    // Atmospheric feature flags
    auroraStrength: 0.0,
    starStrength: 0.08,
    particleColor: 0xffd2a1,
    particleSpeed: 1.2
  },
  {
    id: 'arctic_glacier',
    name: 'ARCTIC TRENCH',
    accent: '#4cd4f0',

    // Sky & atmosphere (crisp polar sky with teal-cyan aurora)
    skyZenith: 0x0c2e54,
    skyMid: 0x2a6d9c,
    skyHorizon: 0xbde9f7,
    fogColor: 0xb0dceb,
    fogNear: 215,
    fogFar: 900,
    cloudColor: 0xe8f9ff,
    cloudShadow: 0x7da4bf,

    // Sun & lighting
    sunDir: [-0.62, 0.25, -0.74],
    sunColor: 0xe8f8ff,
    sunGlow: 0x7eeeff,
    sunIntensity: 2.65,
    sunDiscSize: 0.02,
    hemiSky: 0x9de6ff,
    hemiGround: 0x416885,
    hemiIntensity: 1.25,
    rimColor: 0x58f2df,
    rimIntensity: 0.95,
    ambientIntensity: 0.34,
    exposure: 1.07,

    // Ocean water (dark mirror polar fjord)
    waterDeep: 0x062036,
    waterShallow: 0x13597a,
    waterHighlight: 0x7adbf2,
    waterFoam: 0xf4fcff,
    waterGlint: 0xdffbff,
    waveHeight: 0.85,
    waveSpeed: 0.95,
    waterRoughness: 0.09,
    fresnelPower: 2.8,

    // Cliffs, strata & flora (glowing translucent glacial blue-white ice walls)
    wallBase: 0xcfeff9,
    wallMid: 0x7bc1db,
    wallDark: 0x336d8d,
    wallRidge: 0xf0fbff,
    wallRim: 0xffffff,
    outerRidge: 0x95cbe0,
    foliageMain: 0x2d5b66,
    foliageAlt: 0x468491,
    structureBase: 0xdff6ff,
    structureAccent: 0x3de4f7,
    emissiveColor: 0x7ceeff,
    emissiveStrength: 0.2,

    // Atmospheric feature flags
    auroraStrength: 0.95,
    starStrength: 0.35,
    particleColor: 0xffffff,
    particleSpeed: 1.15
  },
  {
    id: 'dusk_skyline',
    name: 'NEON STRAIT',
    accent: '#2de2e6',

    // Sky & atmosphere (coral-amber horizon to crisp slate-indigo coastal dusk)
    skyZenith: 0x0b1630,
    skyMid: 0x213a63,
    skyHorizon: 0xf08c5c,
    fogColor: 0x293b5c,
    fogNear: 195,
    fogFar: 880,
    cloudColor: 0xffb38a,
    cloudShadow: 0x1d2b45,

    // Sun & lighting
    sunDir: [-0.18, 0.09, -0.98],
    sunColor: 0xffaa6e,
    sunGlow: 0xff6e4a,
    sunIntensity: 2.2,
    sunDiscSize: 0.028,
    hemiSky: 0x4978ad,
    hemiGround: 0x1b2638,
    hemiIntensity: 0.85,
    rimColor: 0x2de2e6,
    rimIntensity: 1.25,
    ambientIntensity: 0.32,
    exposure: 1.14,

    // Ocean water (obsidian mirror ocean reflecting horizon amber & cyan lights)
    waterDeep: 0x040b18,
    waterShallow: 0x0e2a42,
    waterHighlight: 0x29b5c9,
    waterFoam: 0xc2f2fa,
    waterGlint: 0xffb578,
    waveHeight: 0.92,
    waveSpeed: 1.1,
    waterRoughness: 0.07,
    fresnelPower: 2.5,

    // Cliffs, strata & skyline (cool architectural slate concrete + warm/cyan glow)
    wallBase: 0x2b394b,
    wallMid: 0x1e2938,
    wallDark: 0x121923,
    wallRidge: 0x40546e,
    wallRim: 0x47d7e0,
    outerRidge: 0x172336,
    foliageMain: 0x1e3847,
    foliageAlt: 0x2b5063,
    structureBase: 0x233142,
    structureAccent: 0x2de2e6,
    emissiveColor: 0x4ce8f0,
    emissiveStrength: 0.85,

    // Atmospheric feature flags
    auroraStrength: 0.0,
    starStrength: 0.85,
    particleColor: 0xffd08f,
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
  'waterShallow',
  'waterHighlight',
  'waterFoam',
  'waterGlint',
  'wallBase',
  'wallMid',
  'wallDark',
  'wallRidge',
  'wallRim',
  'outerRidge',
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
 * Returns the active biome index, upcoming biome index, and smooth blend factor [0..1]
 * centered across each biome boundary (distance = k * BIOME_LENGTH).
 */
export function getBiomeBlendState(distance, out = null) {
  const target = out || {
    index: 0,
    nextIndex: 1,
    blend: 0,
    biomeProgress: 0,
    portalProximity: 0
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
    // Second half of entering the current biome from previous biome
    aIndex = prevIdx;
    bIndex = idx;
    blend = smoothstep01(0.5 + local / trans);
  } else if (local > len - halfTrans) {
    // First half of blending into the next biome
    aIndex = idx;
    bIndex = nextIdx;
    blend = smoothstep01((local - (len - halfTrans)) / trans);
  }

  // Portal proximity peaks at 1.0 right at each transition landmark (s = k * BIOME_LENGTH, k >= 1)
  const distToNext = len - local;
  const distToPrev = seg > 0 ? local : len;
  const nearest = distToNext < distToPrev ? distToNext : distToPrev;
  const portalWindow = 140;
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

  // Normalize interpolated sun direction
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
