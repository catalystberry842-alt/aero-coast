import { WORLD } from './config.js';
import { getBiomeBlendState } from './biomes.js';

/**
 * Arc-length parameterized wide open ocean archipelago track scaled for 900 m/s.
 *
 * Sign convention (right-handed Three.js Y-up, forward = -Z at s = 0):
 *   - Tangent   T = normalize(dx/ds, 0, dz/ds)  -> (0, 0, -1) at s = 0
 *   - Right     R = (-tz, 0, tx)                -> (1, 0, 0) at s = 0
 *   - Yaw       yaw = atan2(-tx, -tz)           -> rotates local (0,0,-1) to T
 *   - Curvature kappa = dot(dT/ds, R)
 *       > 0 when bending RIGHT (+R / +X) -> centrifugal force pulls LEFT (-R)
 *       < 0 when bending LEFT  (-R / -X) -> centrifugal force pulls RIGHT (+R)
 */

const STEP = 16.0; // Arc-length sample resolution (meters) — 131 km initial buffer
const MAX_SLOPE = 0.45; // |dx/ds| <= 0.45 for sweeping open-ocean sightlines
const MAX_HALF_WIDTH = 215;
const INITIAL_CAPACITY = 8192; // Pre-allocated ~131 km, grows cleanly if surpassed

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

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Smooth C-infinity soft clamp keeping derivatives bounded inside (-limit, +limit).
 */
function softLimit(x, limit) {
  return limit * Math.tanh(x / limit);
}

function buildCurveParams(seed) {
  const rand = mulberry32(seed ^ 0x51f2d9b3);
  const p = (idx) => rand() * Math.PI * 2 + idx * 0.7;

  return {
    // Long sweeping ocean arcs scaled for 900 m/s so |k| stays comfortably <= 0.0011
    f1: 0.00032 + rand() * 0.00008,
    p1: p(1),
    f2: 0.00064 + rand() * 0.00014,
    p2: p(2),
    f3: 0.00108 + rand() * 0.00022,
    p3: p(3),
    f4: 0.00168 + rand() * 0.00028,
    p4: p(4),
    f5: 0.00225 + rand() * 0.00035,
    p5: p(5),
    fW1: 0.00048 + rand() * 0.00012,
    pW1: p(6),
    fW2: 0.00115 + rand() * 0.00024,
    pW2: p(7),
    sign: rand() > 0.5 ? 1 : -1
  };
}

/**
 * Target lateral heading slope dx/ds (bounded within [-0.45, 0.45], gentle |k| <= 0.0011).
 * Opens straight ahead with a subtle graceful curve in the far distance so warships,
 * fighters, and sunlit tropical islands fill the center vista immediately.
 */
function evalRawHeadingSlope(s, params) {
  const intro = smoothstep(380, 2200, s);
  const ramp = 0.68 + 0.32 * smoothstep(1500, 38000, s);

  // Subtle distant opener curve visible along the horizon
  const openerSweep = Math.sin(s * 0.00072) * smoothstep(500, 1800, s) * 0.14;

  // Non-repeating sum of gentle sweeping archipelago arcs
  const c1 = Math.sin(s * params.f1 + params.p1) * 0.24;
  const c2 = Math.sin(s * params.f2 + params.p2) * 0.18;
  const c3 = Math.sin(s * params.f3 + params.p3) * 0.12;
  const c4 = Math.sin(s * params.f4 + params.p4) * 0.065;
  const env = 0.5 + 0.5 * Math.sin(s * 0.00021 + params.p5);
  const c5 = Math.sin(s * params.f5 + params.p5) * 0.045 * env;

  const combined = (openerSweep + (c1 + c2 + c3 + c4 + c5) * intro) * ramp * params.sign;

  // Keep clean sweeping sightlines approaching each biome boundary
  const mod = s % WORLD.BIOME_LENGTH;
  const dPortal = Math.min(mod, WORLD.BIOME_LENGTH - mod);
  const portalEase = s < 900 ? 1.0 : 0.45 + 0.55 * smoothstep(80, 680, dPortal);

  return softLimit(combined * portalEase, MAX_SLOPE);
}

/**
 * Navigable open-ocean channel half-width at arc length `s`.
 * Wide scenic archipelago bays (195..215m), gently breathing between 135..215m.
 */
function evalHalfWidth(s, params) {
  const base = WORLD.BASE_HALF_WIDTH;
  const minW = WORLD.MIN_HALF_WIDTH;

  if (s <= 0) return clamp(base + 12, minW, MAX_HALF_WIDTH);

  const introBlend = smoothstep(1400, 6500, s);
  const progressTighten = smoothstep(4500, 85000, s) * 32;

  const breathe =
    Math.sin(s * params.fW1 + params.pW1) * 16 +
    Math.sin(s * params.fW2 + params.pW2) * 9;

  const mod = s % WORLD.BIOME_LENGTH;
  const dPortal = Math.min(mod, WORLD.BIOME_LENGTH - mod);
  const portalWiden = s > 1800 ? (1 - smoothstep(0, 560, dPortal)) * 18 : 0;

  const raw =
    base +
    12 * (1 - introBlend) -
    progressTighten * introBlend +
    breathe * introBlend +
    portalWiden;
  return clamp(raw, minW, MAX_HALF_WIDTH);
}

export function createTrack(seed = 2026) {
  let currentSeed = seed >>> 0;
  let params = buildCurveParams(currentSeed);

  let capacity = INITIAL_CAPACITY;
  let count = 0;

  // Structure-of-arrays cache for zero-GC arc-length lookup
  let xs = new Float64Array(capacity);
  let zs = new Float64Array(capacity);
  let txs = new Float32Array(capacity);
  let tzs = new Float32Array(capacity);
  let curvatures = new Float32Array(capacity);
  let halfWidths = new Float32Array(capacity);

  const biomeStateScratch = {
    index: 0,
    nextIndex: 1,
    blend: 0,
    biomeProgress: 0,
    portalProximity: 0,
    activeIndex: 0
  };

  function growBuffers(minIndex) {
    let newCap = capacity;
    while (newCap <= minIndex + 4) {
      newCap *= 2;
    }

    const nextXs = new Float64Array(newCap);
    const nextZs = new Float64Array(newCap);
    const nextTxs = new Float32Array(newCap);
    const nextTzs = new Float32Array(newCap);
    const nextCurv = new Float32Array(newCap);
    const nextHW = new Float32Array(newCap);

    nextXs.set(xs);
    nextZs.set(zs);
    nextTxs.set(txs);
    nextTzs.set(tzs);
    nextCurv.set(curvatures);
    nextHW.set(halfWidths);

    xs = nextXs;
    zs = nextZs;
    txs = nextTxs;
    tzs = nextTzs;
    curvatures = nextCurv;
    halfWidths = nextHW;
    capacity = newCap;
  }

  function initOrigin() {
    xs[0] = 0;
    zs[0] = 0;
    txs[0] = 0;
    tzs[0] = -1;
    curvatures[0] = 0;
    halfWidths[0] = evalHalfWidth(0, params);
    count = 1;
  }

  function ensureUpTo(targetS) {
    const needed = Math.ceil(Math.max(0, targetS) / STEP) + 4;
    if (needed >= capacity) {
      growBuffers(needed);
    }

    while (count <= needed) {
      const i = count - 1;
      const sPrev = i * STEP;
      const sMid = sPrev + STEP * 0.5;
      const sNext = sPrev + STEP;

      // RK2 midpoint integration with exact unit-speed tangent
      const slopeMid = evalRawHeadingSlope(sMid, params);
      const txMid = slopeMid;
      const tzMid = -Math.sqrt(Math.max(0.01, 1 - slopeMid * slopeMid));

      const xNext = xs[i] + txMid * STEP;
      const zNext = zs[i] + tzMid * STEP;

      const slopeNext = evalRawHeadingSlope(sNext, params);
      const txNext = slopeNext;
      const tzNext = -Math.sqrt(Math.max(0.01, 1 - slopeNext * slopeNext));

      xs[count] = xNext;
      zs[count] = zNext;
      txs[count] = txNext;
      tzs[count] = tzNext;
      halfWidths[count] = evalHalfWidth(sNext, params);

      const dtx = (txNext - txs[i]) / STEP;
      const dtz = (tzNext - tzs[i]) / STEP;
      const rMidX = -tzMid;
      const rMidZ = txMid;
      curvatures[count] = dtx * rMidX + dtz * rMidZ;

      count++;
    }
  }

  function reset(newSeed) {
    if (newSeed !== undefined && newSeed !== null) {
      currentSeed = newSeed >>> 0;
    } else {
      currentSeed = (currentSeed + 0x9e3779b9) >>> 0;
    }
    params = buildCurveParams(currentSeed);
    initOrigin();
    // Pre-warm first ~18 km for zero frame hitch at 900 m/s
    ensureUpTo(18000);
  }

  function getPortalDistance(s) {
    if (s < 0) return WORLD.BIOME_LENGTH - s;
    const len = WORLD.BIOME_LENGTH;
    const mod = s % len;
    if (s < len * 0.5) return len - mod;
    return Math.min(mod, len - mod);
  }

  function isNearPortal(s, range = 360) {
    return getPortalDistance(s) <= range;
  }

  function getWallHalfWidth(s) {
    if (s <= 0) return halfWidths[0];
    ensureUpTo(s);
    const fIdx = s / STEP;
    const i0 = Math.floor(fIdx);
    const t = fIdx - i0;
    return halfWidths[i0] + (halfWidths[i0 + 1] - halfWidths[i0]) * t;
  }

  /**
   * Samples track position, frame, curvature, half-width, and biome blend state at arc length `s`.
   * Writes directly into `out` (zero GC allocation).
   */
  function sample(s, out = null) {
    const target = out || {
      s: 0,
      x: 0,
      y: 0,
      z: 0,
      tx: 0,
      ty: 0,
      tz: -1,
      rx: 1,
      ry: 0,
      rz: 0,
      yaw: 0,
      curvature: 0,
      halfWidth: WORLD.BASE_HALF_WIDTH,
      biomeIndex: 0,
      nextBiomeIndex: 1,
      biomeBlend: 0,
      portalProximity: 0,
      speedBoost: 0,
      archWeight: 0
    };

    if (s <= 0) {
      target.s = s;
      target.x = 0;
      target.y = WORLD.ALTITUDE;
      target.z = -s;
      target.tx = 0;
      target.ty = 0;
      target.tz = -1;
      target.rx = 1;
      target.ry = 0;
      target.rz = 0;
      target.yaw = 0;
      target.curvature = 0;
      target.halfWidth = halfWidths[0];
      target.biomeIndex = 0;
      target.nextBiomeIndex = 1;
      target.biomeBlend = 0;
      target.portalProximity = 0;
      target.speedBoost = 0;
      target.archWeight = 0;
      return target;
    }

    ensureUpTo(s);

    const fIdx = s / STEP;
    const i0 = Math.floor(fIdx);
    const i1 = i0 + 1;
    const t = fIdx - i0;

    const x = xs[i0] + (xs[i1] - xs[i0]) * t;
    const z = zs[i0] + (zs[i1] - zs[i0]) * t;

    let tx = txs[i0] + (txs[i1] - txs[i0]) * t;
    let tz = tzs[i0] + (tzs[i1] - tzs[i0]) * t;
    const invLen = 1 / (Math.hypot(tx, tz) || 1);
    tx *= invLen;
    tz *= invLen;

    const rx = -tz;
    const rz = tx;
    const yaw = Math.atan2(-tx, -tz);
    const curvature = curvatures[i0] + (curvatures[i1] - curvatures[i0]) * t;
    const halfWidth = halfWidths[i0] + (halfWidths[i1] - halfWidths[i0]) * t;

    getBiomeBlendState(s, biomeStateScratch);

    const archWave = Math.max(0, Math.sin(s * 0.0021 + params.p3));
    const speedBoost = biomeStateScratch.portalProximity * 0.5;

    target.s = s;
    target.x = x;
    target.y = WORLD.ALTITUDE;
    target.z = z;
    target.tx = tx;
    target.ty = 0;
    target.tz = tz;
    target.rx = rx;
    target.ry = 0;
    target.rz = rz;
    target.yaw = yaw;
    target.curvature = curvature;
    target.halfWidth = halfWidth;
    target.biomeIndex = biomeStateScratch.index;
    target.nextBiomeIndex = biomeStateScratch.nextIndex;
    target.biomeBlend = biomeStateScratch.blend;
    target.portalProximity = biomeStateScratch.portalProximity;
    target.speedBoost = speedBoost;
    target.archWeight = archWave;
    return target;
  }

  initOrigin();
  ensureUpTo(18000);

  return {
    reset,
    sample,
    getPortalDistance,
    isNearPortal,
    getWallHalfWidth,
    getSeed: () => currentSeed
  };
}
