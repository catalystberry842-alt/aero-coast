import { WORLD } from './config.js';
import { getBiomeBlendState } from './biomes.js';

/**
 * Arc-length parameterized continuous winding canyon/coast track.
 *
 * Sign convention (right-handed Three.js Y-up, forward = -Z at s = 0):
 *   - Tangent  T = normalize(dx/ds, 0, dz/ds)  -> (0, 0, -1) at s = 0
 *   - Right    R = (-tz, 0, tx)                -> (1, 0, 0) at s = 0
 *   - Yaw      yaw = atan2(-tx, -tz)           -> rotates local (0,0,-1) to T
 *   - Curvature kappa = dot(dT/ds, R)
 *       > 0 when bending RIGHT (+R / +X) -> centrifugal force pulls LEFT (-R)
 *       < 0 when bending LEFT  (-R / -X) -> centrifugal force pulls RIGHT (+R)
 */

const STEP = 4.0; // Arc-length sample resolution (meters)
const MAX_SLOPE = 0.62; // |dx/ds| bound guaranteeing steady forward -Z flow
const INITIAL_CAPACITY = 8192; // Pre-allocated ~32.7 km, grows lazily if surpassed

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
 * Soft-clamps a value smoothly within (-limit, +limit) using tanh so derivatives remain C-infinity.
 */
function softLimit(x, limit) {
  return limit * Math.tanh(x / limit);
}

function buildCurveParams(seed) {
  const rand = mulberry32(seed ^ 0x51f2d9b3);
  const p = (idx) => rand() * Math.PI * 2 + idx * 0.7;

  return {
    // Layered non-repeating frequencies for sweeping coastal arcs + dramatic S-bends
    f1: 0.00145 + rand() * 0.00025,
    p1: p(1),
    f2: 0.0029 + rand() * 0.00045,
    p2: p(2),
    f3: 0.0052 + rand() * 0.0008,
    p3: p(3),
    f4: 0.0086 + rand() * 0.0011,
    p4: p(4),
    f5: 0.0132 + rand() * 0.0015,
    p5: p(5),
    fW1: 0.0021 + rand() * 0.0004,
    pW1: p(6),
    fW2: 0.0063 + rand() * 0.0009,
    pW2: p(7),
    // Slight directional sign flip so each seed opens into a fresh memorable first bend
    sign: rand() > 0.5 ? 1 : -1
  };
}

/**
 * Target lateral heading slope dx/ds (before unit-length tangent renormalization).
 * Guarantees a smooth, exciting sweeping opener around s = 0..400m that visibly bends ahead!
 */
function evalRawHeadingSlope(s, params) {
  // Smooth gentle ramp from 0 at launch so the jet starts straight down the sunlit channel
  const intro = smoothstep(55, 420, s);
  // Progressive difficulty scaling over the first ~10 km
  const ramp = 0.62 + 0.38 * smoothstep(250, 9500, s);

  // Subtle opener sweep so curves are unmistakably visible on the title flyover too
  const openerSweep = Math.sin(s * 0.0044) * smoothstep(90, 260, s) * 0.24;

  // Non-repeating sum of sweeping canyon curves & dramatic S-bends
  const c1 = Math.sin(s * params.f1 + params.p1) * 0.30;
  const c2 = Math.sin(s * params.f2 + params.p2) * 0.25;
  const c3 = Math.sin(s * params.f3 + params.p3) * 0.20;
  const c4 = Math.sin(s * params.f4 + params.p4) * 0.13;
  // Occasional sharper switchback pulses modulated by a slow envelope
  const env = 0.5 + 0.5 * Math.sin(s * 0.00085 + params.p5);
  const c5 = Math.sin(s * params.f5 + params.p5) * 0.11 * env;

  const combined = (openerSweep + (c1 + c2 + c3 + c4 + c5) * intro) * ramp * params.sign;

  // Keep slightly straighter straightaway right through each biome portal (for monumental framing)
  const mod = s % WORLD.BIOME_LENGTH;
  const dPortal = Math.min(mod, WORLD.BIOME_LENGTH - mod);
  const portalEase = s < 200 ? 1.0 : 0.42 + 0.58 * smoothstep(15, 175, dPortal);

  return softLimit(combined * portalEase, MAX_SLOPE);
}

/**
 * Returns the navigable corridor half-width at arc length s.
 * Wide forgiving opener (38m), gradually sculpting into thrilling narrow canyon bends (22..36m).
 */
function evalHalfWidth(s, params) {
  const base = WORLD.BASE_HALF_WIDTH;
  const minW = WORLD.MIN_HALF_WIDTH;

  if (s <= 0) return base + 2;

  // Wide sunlit opener that smoothly narrows after 400m
  const introBlend = smoothstep(260, 1400, s);
  const progressTighten = smoothstep(600, 18000, s) * 7.5;

  // Organic canyon breathing (wide scenic bays alternating with tighter gorges)
  const breathe =
    Math.sin(s * params.fW1 + params.pW1) * 4.2 +
    Math.sin(s * params.fW2 + params.pW2) * 2.4;

  // Slightly widen around each biome transition portal for epic visual vistas
  const mod = s % WORLD.BIOME_LENGTH;
  const dPortal = Math.min(mod, WORLD.BIOME_LENGTH - mod);
  const portalWiden = s > 400 ? (1 - smoothstep(0, 130, dPortal)) * 5.5 : 0;

  const raw = base + 2 * (1 - introBlend) - progressTighten * introBlend + breathe * introBlend + portalWiden;
  return clamp(raw, minW, 40);
}

export function createTrack(seed = 2026) {
  let currentSeed = seed >>> 0;
  let params = buildCurveParams(currentSeed);

  let capacity = INITIAL_CAPACITY;
  let count = 0; // Number of valid computed samples [0..count-1]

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

      // RK2 midpoint integration at exact unit-speed tangent keeps ds = STEP accurate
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

      // Exact discrete signed curvature kappa = dot(dT/ds, R_mid)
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
      // Advance seed deterministically on restart if caller doesn't pass one
      currentSeed = (currentSeed + 0x9e3779b9) >>> 0;
    }
    params = buildCurveParams(currentSeed);
    initOrigin();
    // Pre-warm first ~4 km for zero frame hitch on launch
    ensureUpTo(4000);
  }

  function getPortalDistance(s) {
    if (s < 0) return WORLD.BIOME_LENGTH - s;
    const len = WORLD.BIOME_LENGTH;
    const mod = s % len;
    // Ignore s = 0 launch origin as a biome portal
    if (s < len * 0.5) return len - mod;
    return Math.min(mod, len - mod);
  }

  function isNearPortal(s, range = 90) {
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
   * Samples track position, frame, curvature, width, and biome blend state at arc length `s`.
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
      // Straight backward runway extension behind launch origin (for chase camera / trailing segments)
      target.s = s;
      target.x = 0;
      target.y = WORLD.ALTITUDE;
      target.z = -s; // Negative s gives positive Z (behind origin)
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

    // Subtle visual landmark hints along the canyon
    const archWave = Math.max(0, Math.sin(s * 0.0082 + params.p3));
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
  ensureUpTo(4000);

  return {
    reset,
    sample,
    getPortalDistance,
    isNearPortal,
    getWallHalfWidth,
    getSeed: () => currentSeed
  };
}
