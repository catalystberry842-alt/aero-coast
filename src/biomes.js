import { WORLD } from './config.js';

/**
 * Four vibrant stylized ocean biomes centered on the signature tropical archipelago.
 * Zero-allocation smooth interpolation via getBiomeBlendState() and lerpBiome().
 */
export const BIOMES = [
  {
    id: 'tropical_archipelago',
    name: 'TROPICAL ARCHIPELAGO',
    accent: '#08c9d6',

    // Vivid rich royal-azure sky & crisp sunlit cumulus clouds (matches reference art)
    skyZenith: 0x064ec2,
    skyMid: 0x2588eb,
    skyHorizon: 0xaee3fc,
    fogColor: 0x7ec8f2,
    fogNear: 1050,
    fogFar: 2850,
    cloudColor: 0xffffff,
    cloudShadow: 0x78aee6,

    // Bright top-right sun & crisp daylight fill
    sunDir: [0.68, 0.56, -0.47],
    sunColor: 0xfff8df,
    sunGlow: 0xffe49e,
    sunIntensity: 3.15,
    sunDiscSize: 0.028,
    hemiSky: 0x9ed8ff,
    hemiGround: 0x216a9e,
    hemiIntensity: 1.42,
    rimColor: 0x7fd6ff,
    rimIntensity: 0.90,
    ambientIntensity: 0.36,
    exposure: 1.07,

    // Deep jewel sapphire -> rich vibrant cobalt -> glowing tropical turquoise shallows
    waterDeep: 0x013470,
    waterMid: 0x035ea8,
    waterShallow: 0x07c4d6,
    waterHighlight: 0x16dce8,
    waterFoam: 0xffffff,
    waterGlint: 0xfff2c7,
    waveHeight: 1.65,
    waveSpeed: 1.35,
    waterRoughness: 0.12,
    fresnelPower: 3.1,

    // Stylized chiseled rock cliffs, golden beaches & lush golden-lime/emerald foliage
    wallBase: 0x9c8f81,
    wallMid: 0x6b676e,
    wallDark: 0x464e64,
    wallRidge: 0xd4be9a,
    wallRim: 0xead8b8,
    sandColor: 0xe8cf97,
    outerRidge: 0x5c96cb,
    mountainFar: 0x5b94c8,
    foliageMain: 0x2f8a3e,
    foliageAlt: 0x6ea828,
    structureBase: 0x6e7f8e,
    structureAccent: 0xdf2f2b,
    emissiveColor: 0xfff0c8,
    emissiveStrength: 0.08,

    // Atmospheric feature flags
    auroraStrength: 0.0,
    starStrength: 0.0,
    particleColor: 0xffffff,
    particleSpeed: 1.2
  },
  {
    id: 'coral_golden_atoll',
    name: 'CORAL GOLDEN ATOLL',
    accent: '#ffb347',

    // Sun-drenched late-afternoon cobalt sky fading to warm golden aqua haze
    skyZenith: 0x1054a8,
    skyMid: 0x4798dc,
    skyHorizon: 0xfde2b8,
    fogColor: 0xb9dff0,
    fogNear: 940,
    fogFar: 2650,
    cloudColor: 0xfff7e8,
    cloudShadow: 0x8fb0d8,

    // Golden high-angle coastal sun
    sunDir: [0.64, 0.42, -0.64],
    sunColor: 0xffe4ad,
    sunGlow: 0xffc06b,
    sunIntensity: 3.25,
    sunDiscSize: 0.032,
    hemiSky: 0xffe5c2,
    hemiGround: 0x1d7c94,
    hemiIntensity: 1.38,
    rimColor: 0x7be8ff,
    rimIntensity: 0.92,
    ambientIntensity: 0.36,
    exposure: 1.07,

    // Glowing emerald-turquoise coral lagoon meeting deep royal azure
    waterDeep: 0x044b7a,
    waterMid: 0x0688b5,
    waterShallow: 0x18d8c9,
    waterHighlight: 0x5ff2de,
    waterFoam: 0xffffff,
    waterGlint: 0xffe8a8,
    waveHeight: 1.55,
    waveSpeed: 1.28,
    waterRoughness: 0.11,
    fresnelPower: 3.0,

    // Sun-warmed limestone sea stacks & bright golden-olive palms
    wallBase: 0xc2ab8d,
    wallMid: 0x8a7564,
    wallDark: 0x505264,
    wallRidge: 0xead5b0,
    wallRim: 0xfce7c2,
    sandColor: 0xf2dbb0,
    outerRidge: 0x7099bd,
    mountainFar: 0x6f98ba,
    foliageMain: 0x3b8f38,
    foliageAlt: 0x82b82a,
    structureBase: 0x758594,
    structureAccent: 0xe63b2b,
    emissiveColor: 0xffe0a8,
    emissiveStrength: 0.1,

    auroraStrength: 0.0,
    starStrength: 0.0,
    particleColor: 0xfff5de,
    particleSpeed: 1.25
  },
  {
    id: 'azure_glacier_strait',
    name: 'AZURE GLACIER STRAIT',
    accent: '#4be3ff',

    // Crisp ultra-clear polar cerulean daylight sky
    skyZenith: 0x0c4fa3,
    skyMid: 0x3895df,
    skyHorizon: 0xd0f4ff,
    fogColor: 0xaadff5,
    fogNear: 980,
    fogFar: 2720,
    cloudColor: 0xffffff,
    cloudShadow: 0x7caad9,

    // Crisp diamond-bright Arctic sunlight
    sunDir: [-0.60, 0.48, -0.64],
    sunColor: 0xf2fbff,
    sunGlow: 0xa8f0ff,
    sunIntensity: 3.05,
    sunDiscSize: 0.025,
    hemiSky: 0xbceeff,
    hemiGround: 0x2f6c96,
    hemiIntensity: 1.44,
    rimColor: 0x6bf0ff,
    rimIntensity: 0.98,
    ambientIntensity: 0.40,
    exposure: 1.06,

    // Vivid electric sapphire-cobalt ocean with glacial cyan ice shallows
    waterDeep: 0x033875,
    waterMid: 0x0668b0,
    waterShallow: 0x22d2ea,
    waterHighlight: 0x7cf0ff,
    waterFoam: 0xffffff,
    waterGlint: 0xeafaff,
    waveHeight: 1.5,
    waveSpeed: 1.2,
    waterRoughness: 0.09,
    fresnelPower: 2.8,

    // Crisp faceted polar basalt & sunlit glacier blue-white ice cliffs
    wallBase: 0xb8dce9,
    wallMid: 0x6a9eb8,
    wallDark: 0x3d5c7c,
    wallRidge: 0xeefbff,
    wallRim: 0xffffff,
    sandColor: 0xd9edf2,
    outerRidge: 0x72b0d8,
    mountainFar: 0x74a8d0,
    foliageMain: 0x257a62,
    foliageAlt: 0x4ca878,
    structureBase: 0x6d8091,
    structureAccent: 0xe3302c,
    emissiveColor: 0x9ef0ff,
    emissiveStrength: 0.14,

    auroraStrength: 0.28,
    starStrength: 0.05,
    particleColor: 0xf4fcff,
    particleSpeed: 1.2
  },
  {
    id: 'sunset_fleet_bay',
    name: 'SUNSET FLEET BAY',
    accent: '#ff6f48',

    // Vivid stylized arcade sunset: deep royal cobalt zenith -> warm coral-peach horizon
    skyZenith: 0x1e4a9e,
    skyMid: 0x6e78c8,
    skyHorizon: 0xffba85,
    fogColor: 0xd9a89d,
    fogNear: 920,
    fogFar: 2620,
    cloudColor: 0xffe4c7,
    cloudShadow: 0x7d80b8,

    // Dramatic low golden-coral battle sun on the right flank
    sunDir: [0.72, 0.26, -0.64],
    sunColor: 0xffc682,
    sunGlow: 0xff7e42,
    sunIntensity: 3.30,
    sunDiscSize: 0.036,
    hemiSky: 0xffcca6,
    hemiGround: 0x2b4d82,
    hemiIntensity: 1.20,
    rimColor: 0x68c6ff,
    rimIntensity: 1.05,
    ambientIntensity: 0.34,
    exposure: 1.09,

    // Vibrant deep indigo-sapphire waves catching fiery golden glitter & turquoise coves
    waterDeep: 0x052d6e,
    waterMid: 0x0c5c9e,
    waterShallow: 0x0caeb8,
    waterHighlight: 0x3ad1d4,
    waterFoam: 0xfff5e8,
    waterGlint: 0xffcf7a,
    waveHeight: 1.75,
    waveSpeed: 1.42,
    waterRoughness: 0.11,
    fresnelPower: 3.0,

    // Warm rose-grey faceted volcanic stone & emerald-gold cliff tops
    wallBase: 0x9f817e,
    wallMid: 0x6c596a,
    wallDark: 0x3f405c,
    wallRidge: 0xe3b896,
    wallRim: 0xffd2a3,
    sandColor: 0xebc294,
    outerRidge: 0x6a6e9e,
    mountainFar: 0x666c9c,
    foliageMain: 0x2d7d40,
    foliageAlt: 0x73a82c,
    structureBase: 0x697888,
    structureAccent: 0xe8332c,
    emissiveColor: 0xffba75,
    emissiveStrength: 0.2,

    auroraStrength: 0.0,
    starStrength: 0.22,
    particleColor: 0xffe0b8,
    particleSpeed: 1.35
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
