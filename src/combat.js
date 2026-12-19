import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const MAX_SHIPS = 5;
const MAX_FIGHTERS = 5;
const MAX_MISSILES = 16;
const MAX_BOLTS = 28;
const MAX_BURSTS = 24;
const CONTRAIL_POINTS = 18;
const MISSILE_TRAIL_POINTS = 32;
const MISSILE_TRAIL_FADE_SEC = 0.58;

const DEFAULT_MAX_HP = 100;
const LOCK_RADIUS_NDC = 0.34;
const AUTO_FIRE_COOLDOWN = 0.55;
const MANUAL_SALVO_COOLDOWN = 0.38;
const KILL_HEAL = 5;
const HIT_INVULN_DURATION = 0.34;

function clampVal(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function randomRange(lo, hi) {
  return lo + Math.random() * (hi - lo);
}

/**
 * Closest squared distance from point P to segment AB (zero allocation).
 */
function distSqPointToSegment(px, py, pz, ax, ay, az, bx, by, bz) {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const abLenSq = abx * abx + aby * aby + abz * abz;
  if (abLenSq < 1e-6) {
    const dx = px - ax;
    const dy = py - ay;
    const dz = pz - az;
    return dx * dx + dy * dy + dz * dz;
  }
  const t = clampVal(((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / abLenSq, 0, 1);
  const cx = ax + abx * t - px;
  const cy = ay + aby * t - py;
  const cz = az + abz * t - pz;
  return cx * cx + cy * cy + cz * cz;
}

/**
 * Ensures any BufferGeometry has valid position, normal, and uv attributes.
 */
function ensureNormalsAndUv(THREE, geo) {
  if (!geo.getAttribute('normal')) {
    geo.computeVertexNormals();
  }
  if (!geo.getAttribute('uv')) {
    const count = geo.getAttribute('position').count;
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  return geo;
}

/**
 * Normalizes a geometry into a non-indexed part with strictly [position, normal, uv] (+ optional vertex color)
 * transformed by an optional matrix, ready for safe mergeGeometries().
 */
function prepareMergePart(THREE, sourceGeo, opts = {}) {
  const g = sourceGeo.index ? sourceGeo.toNonIndexed() : sourceGeo.clone();

  if (opts.matrix) {
    g.applyMatrix4(opts.matrix);
  } else if (opts.pos || opts.rot || opts.scale) {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler(
      opts.rot ? opts.rot[0] : 0,
      opts.rot ? opts.rot[1] : 0,
      opts.rot ? opts.rot[2] : 0,
      'XYZ'
    );
    q.setFromEuler(e);
    const p = new THREE.Vector3(
      opts.pos ? opts.pos[0] : 0,
      opts.pos ? opts.pos[1] : 0,
      opts.pos ? opts.pos[2] : 0
    );
    const s = new THREE.Vector3(
      opts.scale ? opts.scale[0] : 1,
      opts.scale ? opts.scale[1] : 1,
      opts.scale ? opts.scale[2] : 1
    );
    m.compose(p, q, s);
    g.applyMatrix4(m);
  }

  ensureNormalsAndUv(THREE, g);

  if (opts.pinUvY !== undefined) {
    const uvAttr = g.getAttribute('uv');
    for (let i = 0; i < uvAttr.count; i++) {
      uvAttr.setY(i, opts.pinUvY);
    }
  }

  const hasExistingColor = Boolean(g.getAttribute('color'));
  const withColor = opts.color !== undefined;
  const keepColor = withColor || (Boolean(opts.preserveColor) && hasExistingColor);
  for (const attrName of Object.keys(g.attributes)) {
    if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
      if (!(keepColor && attrName === 'color')) {
        g.deleteAttribute(attrName);
      }
    }
  }

  if (withColor) {
    const count = g.getAttribute('position').count;
    const c = new THREE.Color(opts.color);
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      colors[i * 3 + 0] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }

  return g;
}

/**
 * Merges prepared parts and disposes all temporary clones immediately.
 */
function mergeAndDisposeParts(parts) {
  const merged = mergeGeometries(parts, false);
  for (let i = 0; i < parts.length; i++) {
    parts[i].dispose();
  }
  if (!merged) {
    throw new Error('combat.js: mergeGeometries failed to merge part list.');
  }
  return merged;
}

/**
 * Generates crisp fallback radial glow texture when textures.softParticle is absent.
 */
function makeFallbackSoftTex(THREE) {
  if (typeof document === 'undefined') return null;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.32, 'rgba(255,244,210,0.9)');
  g.addColorStop(0.7, 'rgba(255,160,60,0.35)');
  g.addColorStop(1, 'rgba(255,90,10,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Sculpted flared naval destroyer hull geometry oriented with bow at -Z, stern at +Z, waterline y = 0.
 * Length ~71m (-36.5 to +34.5), beam ~14.4m, forecastle rising dramatically to y = 7.6m at prow.
 */
function buildDestroyerHullGeometry(THREE) {
  // Stations: [z, halfWidthWaterline, halfWidthDeck, deckY, bottomY]
  const stations = [
    [-36.5, 0.15, 0.45, 7.6, -4.0],
    [-32.0, 1.4, 2.8, 7.1, -4.6],
    [-25.0, 3.6, 5.1, 6.4, -4.8],
    [-16.0, 5.5, 6.6, 5.5, -4.8],
    [-6.0, 6.6, 7.2, 4.9, -4.8],
    [8.0, 6.8, 7.2, 4.6, -4.8],
    [22.0, 6.3, 6.7, 4.3, -4.6],
    [34.5, 5.4, 5.9, 4.1, -4.0]
  ];

  const positions = [];
  const uvs = [];
  const indices = [];

  const n = stations.length;
  const ringPts = 6;
  const zMin = stations[0][0];
  const zSpan = stations[n - 1][0] - zMin;

  for (let i = 0; i < n; i++) {
    const [z, hwW, hwD, yD, yB] = stations[i];
    const u = (z - zMin) / zSpan;
    const pts = [
      [-hwD, yD, z, 1.0],
      [-hwW, 0.35, z, 0.55],
      [-hwW * 0.72, yB, z, 0.1],
      [hwW * 0.72, yB, z, 0.1],
      [hwW, 0.35, z, 0.55],
      [hwD, yD, z, 1.0]
    ];
    for (let j = 0; j < ringPts; j++) {
      positions.push(pts[j][0], pts[j][1], pts[j][2]);
      uvs.push(u, pts[j][3]);
    }
  }

  for (let i = 0; i < n - 1; i++) {
    const a = i * ringPts;
    const b = (i + 1) * ringPts;
    for (let j = 0; j < ringPts; j++) {
      const jNext = (j + 1) % ringPts;
      const a0 = a + j;
      const a1 = a + jNext;
      const b0 = b + j;
      const b1 = b + jNext;
      if (j === 5) continue;
      indices.push(a0, a1, b0);
      indices.push(a1, b1, b0);
    }
  }

  const deckBase = positions.length / 3;
  for (let i = 0; i < n; i++) {
    const [z, , hwD, yD] = stations[i];
    const u = (z - zMin) / zSpan;
    positions.push(-hwD, yD, z);
    uvs.push(u, 0);
    positions.push(hwD, yD, z);
    uvs.push(u, 1);
  }
  for (let i = 0; i < n - 1; i++) {
    const p0 = deckBase + i * 2;
    const s0 = p0 + 1;
    const p1 = p0 + 2;
    const s1 = p0 + 3;
    indices.push(p0, p1, s0);
    indices.push(s0, p1, s1);
  }

  const sternIdx = positions.length / 3;
  const st = stations[n - 1];
  const stZ = st[0];
  positions.push(
    -st[2], st[3], stZ,
    st[2], st[3], stZ,
    st[1], 0.35, stZ,
    -st[1], 0.35, stZ,
    -st[1] * 0.72, st[4], stZ,
    st[1] * 0.72, st[4], stZ
  );
  uvs.push(1, 1, 0, 1, 0, 0.5, 1, 0.5, 0.85, 0, 0.15, 0);
  indices.push(sternIdx, sternIdx + 2, sternIdx + 1);
  indices.push(sternIdx, sternIdx + 3, sternIdx + 2);
  indices.push(sternIdx + 3, sternIdx + 5, sternIdx + 2);
  indices.push(sternIdx + 3, sternIdx + 4, sternIdx + 5);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Diagonal crimson bow/aft stripe mesh clinging proud (+0.24m) along the flared hull flank.
 */
function buildHullStripeGeometry(THREE, side, pTopFore, pTopAft, pBotFore, pBotAft) {
  const s = side;
  const pts = [
    s * pTopFore[0], pTopFore[1], pTopFore[2],
    s * pTopAft[0], pTopAft[1], pTopAft[2],
    s * pBotAft[0], pBotAft[1], pBotAft[2],
    s * pBotFore[0], pBotFore[1], pBotFore[2]
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 1, 0, 0, 0], 2));
  if (side > 0) {
    geo.setIndex([0, 1, 2, 0, 2, 3]);
  } else {
    geo.setIndex([0, 2, 1, 0, 3, 2]);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Curved dynamic bow spray wing peeling outward and upward from the destroyer's prow.
 */
function buildBowSprayWingGeometry(THREE, side) {
  const segsU = 10;
  const segsV = 5;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i <= segsU; i++) {
    const u = i / segsU;
    const z = -38.0 + u * 34.0;
    const hullX = 0.35 + Math.pow(u, 0.72) * 6.4;
    const flareOut = u * 13.5 + u * u * 4.8;
    const archPeak = Math.sin(u * Math.PI) * 6.6 + (1 - u) * 2.2;

    for (let j = 0; j <= segsV; j++) {
      const v = j / segsV;
      const x = side * (hullX + v * flareOut);
      const y = 0.85 + v * archPeak - v * v * (1.1 + u * 1.5);
      const zCurl = z + v * (3.8 + u * 4.2);
      positions.push(x, y, zCurl);
      uvs.push(u, v);
    }
  }

  for (let i = 0; i < segsU; i++) {
    for (let j = 0; j < segsV; j++) {
      const a = i * (segsV + 1) + j;
      const b = a + 1;
      const c = a + (segsV + 1);
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Wide curved V-wake foam plane sitting cleanly above ocean wave crests.
 */
function buildVWakeGeometry(THREE) {
  const segsZ = 16;
  const segsX = 12;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i <= segsZ; i++) {
    const v = i / segsZ;
    const z = -39.0 + v * 195.0;
    const halfWidth = 6.5 + v * 68.0;
    for (let j = 0; j <= segsX; j++) {
      const u = j / segsX;
      const x = (u - 0.5) * 2.0 * halfWidth;
      const y = 1.15 + (1 - v) * 0.42;
      positions.push(x, y, z);
      uvs.push(u, v);
    }
  }

  for (let i = 0; i < segsZ; i++) {
    for (let j = 0; j < segsX; j++) {
      const a = i * (segsX + 1) + j;
      const b = a + 1;
      const c = a + (segsX + 1);
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Sculpted swept wing ExtrudeGeometry for stylized enemy fighter jets.
 */
function buildSweptWingGeometry(THREE, side, rootChord, tipChord, span, sweepBack, thickness) {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(side * span, -sweepBack);
  shape.lineTo(side * span, -sweepBack - tipChord);
  shape.lineTo(0, -rootChord);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: thickness * 0.35,
    bevelSize: 0.08,
    bevelSegments: 1
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, -thickness * 0.5, 0);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds the merged rotating twin gun turret geometry (housing + twin elevated barrels).
 */
function buildMergedTurretGeometry(THREE) {
  const housing = new THREE.BoxGeometry(4.4, 2.4, 4.8);
  const barrel = new THREE.CylinderGeometry(0.24, 0.34, 8.8, 8);

  const barrelPivot = new THREE.Matrix4().compose(
    new THREE.Vector3(0, 0.55, -1.6),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0.24, 0, 0, 'XYZ')),
    new THREE.Vector3(1, 1, 1)
  );
  const bLeftLocal = new THREE.Matrix4().compose(
    new THREE.Vector3(-0.72, 0, -4.4),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0, 'XYZ')),
    new THREE.Vector3(1, 1, 1)
  );
  const bRightLocal = new THREE.Matrix4().compose(
    new THREE.Vector3(0.72, 0, -4.4),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0, 'XYZ')),
    new THREE.Vector3(1, 1, 1)
  );

  const parts = [
    prepareMergePart(THREE, housing, { color: 0xaabbc9 }),
    prepareMergePart(THREE, barrel, { color: 0x2b343e, matrix: new THREE.Matrix4().multiplyMatrices(barrelPivot, bLeftLocal) }),
    prepareMergePart(THREE, barrel, { color: 0x2b343e, matrix: new THREE.Matrix4().multiplyMatrices(barrelPivot, bRightLocal) })
  ];
  housing.dispose();
  barrel.dispose();
  return mergeAndDisposeParts(parts);
}

/**
 * Builds the merged static destroyer superstructure/deck/waterline/crimson bow stripes/mast/funnel/radome/aft-turret.
 * Peak world Y strictly <= 15.5m (with bodyTilt worldY max ~ -1.09m -> max local Y <= 16.53m).
 */
function buildMergedDestroyerSuperstructureGeometry(THREE, turretMergedGeo) {
  const hullStations = [
    [-36.5, 0.15, 0.45, 7.6],
    [-32.0, 1.4, 2.8, 7.1],
    [-25.0, 3.6, 5.1, 6.4],
    [-16.0, 5.5, 6.6, 5.5],
    [-6.0, 6.6, 7.2, 4.9],
    [8.0, 6.8, 7.2, 4.6],
    [22.0, 6.3, 6.7, 4.3],
    [34.5, 5.4, 5.9, 4.1]
  ];

  function hullFlankPt(z, y, proud = 0.24) {
    let i = 0;
    while (i < hullStations.length - 2 && hullStations[i + 1][0] < z) i++;
    const a = hullStations[i];
    const b = hullStations[i + 1];
    const t = clampVal((z - a[0]) / (b[0] - a[0]), 0, 1);
    const hwW = lerp(a[1], b[1], t);
    const hwD = lerp(a[2], b[2], t);
    const yD = lerp(a[3], b[3], t);
    const v = clampVal((y - 0.35) / Math.max(0.1, yD - 0.35), 0, 1);
    return [lerp(hwW, hwD, v) + proud, y, z];
  }

  function buildWaterlineBand(side) {
    const pts = [];
    const uvs = [];
    const idx = [];
    const n = hullStations.length;
    for (let i = 0; i < n; i++) {
      const [z, hwW, hwD, yD] = hullStations[i];
      const vTop = clampVal((1.35 - 0.35) / Math.max(0.1, yD - 0.35), 0, 1);
      const xTop = side * (lerp(hwW, hwD, vTop) + 0.14);
      const xBot = side * (hwW + 0.14);
      pts.push(xTop, 1.35, z, xBot, -0.35, z);
      const u = i / (n - 1);
      uvs.push(u, 1, u, 0);
      if (i < n - 1) {
        const k = i * 2;
        if (side > 0) idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
        else idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  }

  const COL_UPPER = 0xaabbc9;
  const COL_DECK = 0x455362;
  const COL_WATERLINE = 0x1d2938;
  const COL_RED_STRIPE = 0xee2f2a;
  const COL_WINDOW = 0x0b1c30;
  const COL_GUNMETAL = 0x2b343e;
  const COL_WHITE = 0xf1f6fa;
  const COL_NAV_RED = 0xff3b2f;
  const COL_NAV_GREEN = 0x36e66d;

  const tempGeos = [];
  const trackTmp = (g) => {
    tempGeos.push(g);
    return g;
  };
  const parts = [];

  // Waterline boot-top trim
  parts.push(prepareMergePart(THREE, trackTmp(buildWaterlineBand(-1)), { color: COL_WATERLINE }));
  parts.push(prepareMergePart(THREE, trackTmp(buildWaterlineBand(1)), { color: COL_WATERLINE }));

  // Bold crimson diagonal bow & aft stripes hugging the flared warship prow
  const bowStripes = [
    [-1, hullFlankPt(-25.8, 5.95, 0.24), hullFlankPt(-20.6, 5.55, 0.24), hullFlankPt(-31.2, 0.55, 0.24), hullFlankPt(-26.2, 0.55, 0.24)],
    [1, hullFlankPt(-25.8, 5.95, 0.24), hullFlankPt(-20.6, 5.55, 0.24), hullFlankPt(-31.2, 0.55, 0.24), hullFlankPt(-26.2, 0.55, 0.24)],
    [-1, hullFlankPt(10.5, 4.35, 0.24), hullFlankPt(15.2, 4.25, 0.24), hullFlankPt(7.2, 0.55, 0.24), hullFlankPt(11.8, 0.55, 0.24)],
    [1, hullFlankPt(10.5, 4.35, 0.24), hullFlankPt(15.2, 4.25, 0.24), hullFlankPt(7.2, 0.55, 0.24), hullFlankPt(11.8, 0.55, 0.24)]
  ];
  for (let i = 0; i < bowStripes.length; i++) {
    const [side, pf, pa, bf, ba] = bowStripes[i];
    parts.push(prepareMergePart(THREE, trackTmp(buildHullStripeGeometry(THREE, side, pf, pa, bf, ba)), { color: COL_RED_STRIPE }));
  }

  // Dark slate deck plates + raised forecastle deck step
  parts.push(prepareMergePart(THREE, trackTmp(new THREE.BoxGeometry(9.6, 0.5, 22.0)), { color: COL_DECK, pos: [0, 5.55, -18.5], rot: [0.085, 0, 0] }));
  parts.push(prepareMergePart(THREE, trackTmp(new THREE.BoxGeometry(12.2, 0.5, 44.0)), { color: COL_DECK, pos: [0, 4.65, 11.0] }));

  // Stern helipad ring
  parts.push(prepareMergePart(THREE, trackTmp(new THREE.RingGeometry(3.4, 4.4, 24)), { color: COL_WHITE, pos: [0, 4.78, 25.5], rot: [-Math.PI / 2, 0, 0] }));

  // Multi-tier bridge superstructure & hangar
  parts.push(prepareMergePart(THREE, trackTmp(new THREE.BoxGeometry(9.6, 3.8, 22.0)), { color: COL_UPPER, pos: [0, 6.75, 1.0] }));
  parts.push(prepareMergePart(THREE, trackTmp(new THREE.BoxGeometry(8.8, 3.6, 8.6)), { color: COL_UPPER, pos: [0, 6.5, 12.2] }));
  parts.push(prepareMergePart(THREE, trackTmp(new THREE.BoxGeometry(5.2, 2.7, 0.4)), { color: COL_WATERLINE, pos: [0, 6.1, 16.32] }));
  parts.push(prepareMergePart(THREE, trackTmp(new THREE.BoxGeometry(8.2, 3.4, 9.2)), { color: COL_UPPER, pos: [0, 9.75, -6.5] }));
  parts.push(prepareMergePart(THREE, trackTmp(new THREE.BoxGeometry(9.4, 2.3, 6.8)), { color: COL_UPPER, pos: [0, 12.35, -7.2] }));

  // Bridge wraparound dark sapphire glass windows
  const winSideGeo = trackTmp(new THREE.BoxGeometry(0.35, 1.05, 4.8));
  parts.push(prepareMergePart(THREE, trackTmp(new THREE.BoxGeometry(7.9, 1.05, 0.35)), { color: COL_WINDOW, pos: [0, 12.45, -10.55] }));
  parts.push(prepareMergePart(THREE, winSideGeo, { color: COL_WINDOW, pos: [-4.35, 12.45, -7.4] }));
  parts.push(prepareMergePart(THREE, winSideGeo, { color: COL_WINDOW, pos: [4.35, 12.45, -7.4] }));

  // Nav lights (port red / stbd green)
  const navGeo = trackTmp(new THREE.SphereGeometry(0.45, 8, 8));
  parts.push(prepareMergePart(THREE, navGeo, { color: COL_NAV_RED, pos: [-5.6, 13.0, -7.2] }));
  parts.push(prepareMergePart(THREE, navGeo, { color: COL_NAV_GREEN, pos: [5.6, 13.0, -7.2] }));

  // Angled naval smokestack funnel + charcoal exhaust cap
  parts.push(prepareMergePart(THREE, trackTmp(new THREE.BoxGeometry(4.4, 5.4, 6.4)), { color: COL_UPPER, pos: [0, 11.4, 3.8], rot: [0.14, 0, 0] }));
  parts.push(prepareMergePart(THREE, trackTmp(new THREE.BoxGeometry(4.7, 1.1, 6.7)), { color: COL_GUNMETAL, pos: [0, 14.3, 4.2], rot: [0.14, 0, 0] }));

  // Compact naval lattice radar mast (base at [0, 12.05, -4.5], peak strictly <= 15.5m world Y!)
  const mastY = 12.05;
  const mastZ = -4.5;
  parts.push(prepareMergePart(THREE, trackTmp(new THREE.CylinderGeometry(0.38, 0.85, 10.8, 8)), {
    color: COL_GUNMETAL,
    pos: [0, mastY + 1.95, mastZ],
    scale: [1.0, 0.36, 1.0]
  }));

  const mastLegGeo = trackTmp(new THREE.CylinderGeometry(0.18, 0.24, 9.2, 6));
  const strutOffsets = [
    [-1.4, -1.2],
    [1.4, -1.2],
    [-1.4, 1.2],
    [1.4, 1.2]
  ];
  for (let i = 0; i < 4; i++) {
    const [sx, sz] = strutOffsets[i];
    parts.push(prepareMergePart(THREE, mastLegGeo, {
      color: COL_GUNMETAL,
      pos: [sx * 0.52, mastY + 1.55, mastZ + sz * 0.52],
      rot: [sz > 0 ? -0.15 : 0.15, 0, sx > 0 ? 0.18 : -0.18],
      scale: [1.0, 0.36, 1.0]
    }));
  }

  parts.push(prepareMergePart(THREE, trackTmp(new THREE.BoxGeometry(8.2, 0.35, 0.45)), { color: COL_UPPER, pos: [0, mastY + 2.05, mastZ] }));
  parts.push(prepareMergePart(THREE, trackTmp(new THREE.BoxGeometry(5.4, 0.32, 0.4)), { color: COL_UPPER, pos: [0, mastY + 3.05, mastZ] }));
  parts.push(prepareMergePart(THREE, trackTmp(new THREE.BoxGeometry(5.2, 0.55, 0.85)), { color: COL_WHITE, pos: [0, mastY + 3.55, mastZ], rot: [0, 0.38, 0] }));
  parts.push(prepareMergePart(THREE, trackTmp(new THREE.SphereGeometry(1.5, 12, 10)), { color: COL_WHITE, pos: [0, mastY + 1.15, mastZ + 3.2] }));
  // Mast tip beacon at local Y = 15.97 (+ 0.52 radius = 16.49 -> max world Y <= 15.4m!)
  parts.push(prepareMergePart(THREE, navGeo, { color: COL_NAV_RED, pos: [0, mastY + 3.92, mastZ], scale: [1.15, 1.15, 1.15] }));

  // Aft twin gun turret baked cleanly into static superstructure (reduces per-ship draw calls)
  parts.push(prepareMergePart(THREE, turretMergedGeo, { pos: [0, 5.2, 19.0], rot: [0, Math.PI, 0], preserveColor: true }));

  const merged = mergeAndDisposeParts(parts);
  for (let i = 0; i < tempGeos.length; i++) {
    tempGeos[i].dispose();
  }
  return merged;
}

/**
 * Builds the merged stylized grey-white & crimson enemy fighter airframe in 1 single geometry.
 */
function buildMergedFighterAirframeGeometry(THREE) {
  const tempGeos = [];
  const trackTmp = (g) => {
    tempGeos.push(g);
    return g;
  };
  const COL_BODY = 0xe1e8ef;
  const COL_TRIM = 0x333f4d;
  const COL_RED = 0xe5302a;
  const COL_CANOPY = 0x0b1c30;

  const tipGeo = trackTmp(new THREE.BoxGeometry(1.2, 0.32, 2.2));
  const finGeo = trackTmp(new THREE.BoxGeometry(0.26, 2.65, 2.4));
  const intakeGeo = trackTmp(new THREE.BoxGeometry(0.85, 0.92, 4.2));

  const parts = [
    prepareMergePart(THREE, trackTmp(new THREE.CylinderGeometry(0.75, 1.18, 12.2, 12)), { color: COL_BODY, rot: [Math.PI / 2, 0, 0] }),
    prepareMergePart(THREE, trackTmp(new THREE.ConeGeometry(0.76, 3.6, 12)), { color: COL_RED, pos: [0, 0, -6.7], rot: [-Math.PI / 2, 0, 0] }),
    prepareMergePart(THREE, trackTmp(new THREE.BoxGeometry(1.25, 0.72, 7.6)), { color: COL_TRIM, pos: [0, 0.72, 0.2] }),
    prepareMergePart(THREE, trackTmp(new THREE.SphereGeometry(0.88, 14, 10)), { color: COL_CANOPY, pos: [0, 0.92, -2.5], scale: [0.85, 0.72, 2.25] }),
    prepareMergePart(THREE, trackTmp(buildSweptWingGeometry(THREE, -1, 4.8, 1.7, 6.1, 3.1, 0.26)), { color: COL_BODY, pos: [-0.9, -0.05, 0.9] }),
    prepareMergePart(THREE, trackTmp(buildSweptWingGeometry(THREE, 1, 4.8, 1.7, 6.1, 3.1, 0.26)), { color: COL_BODY, pos: [0.9, -0.05, 0.9] }),
    prepareMergePart(THREE, tipGeo, { color: COL_RED, pos: [-6.4, -0.02, 4.1], rot: [0, 0.42, 0] }),
    prepareMergePart(THREE, tipGeo, { color: COL_RED, pos: [6.4, -0.02, 4.1], rot: [0, -0.42, 0] }),
    prepareMergePart(THREE, trackTmp(buildSweptWingGeometry(THREE, -1, 2.4, 0.9, 2.9, 1.35, 0.18)), { color: COL_BODY, pos: [-1.1, -0.05, 5.2] }),
    prepareMergePart(THREE, trackTmp(buildSweptWingGeometry(THREE, 1, 2.4, 0.9, 2.9, 1.35, 0.18)), { color: COL_BODY, pos: [1.1, -0.05, 5.2] }),
    prepareMergePart(THREE, finGeo, { color: COL_RED, pos: [-1.55, 1.35, 5.0], rot: [0, 0, 0.34] }),
    prepareMergePart(THREE, finGeo, { color: COL_RED, pos: [1.55, 1.35, 5.0], rot: [0, 0, -0.34] }),
    prepareMergePart(THREE, intakeGeo, { color: COL_TRIM, pos: [-1.32, -0.25, -1.6] }),
    prepareMergePart(THREE, intakeGeo, { color: COL_TRIM, pos: [1.32, -0.25, -1.6] })
  ];

  const merged = mergeAndDisposeParts(parts);
  for (let i = 0; i < tempGeos.length; i++) {
    tempGeos[i].dispose();
  }
  return merged;
}

/**
 * Merged twin enemy fighter afterburner cones + hot nozzle throat glow bulbs (1 single draw call!).
 */
function buildMergedFighterAfterburnersGeometry(THREE) {
  const coneGeo = new THREE.ConeGeometry(0.68, 5.8, 10);
  const bulbGeo = new THREE.SphereGeometry(0.95, 8, 6);
  const parts = [
    prepareMergePart(THREE, coneGeo, { pos: [-0.62, 0.0, 9.2], rot: [Math.PI / 2, 0, 0] }),
    prepareMergePart(THREE, coneGeo, { pos: [0.62, 0.0, 9.2], rot: [Math.PI / 2, 0, 0] }),
    prepareMergePart(THREE, bulbGeo, { pos: [-0.62, 0.0, 6.45], scale: [0.95, 0.95, 1.2], pinUvY: 0.05 }),
    prepareMergePart(THREE, bulbGeo, { pos: [0.62, 0.0, 6.45], scale: [0.95, 0.95, 1.2], pinUvY: 0.05 })
  ];
  coneGeo.dispose();
  bulbGeo.dispose();
  return mergeAndDisposeParts(parts);
}

/**
 * Merged homing missile airframe (body + crimson nose + gold seeker collar + cruciform tail fins).
 */
function buildMergedMissileBodyGeometry(THREE) {
  const body = new THREE.CylinderGeometry(0.32, 0.38, 4.0, 10);
  const nose = new THREE.ConeGeometry(0.33, 1.25, 10);
  const collar = new THREE.CylinderGeometry(0.39, 0.39, 0.42, 10);
  const fin = new THREE.BoxGeometry(1.45, 0.08, 0.85);
  const parts = [
    prepareMergePart(THREE, body, { color: 0xf4f7fb, rot: [Math.PI / 2, 0, 0] }),
    prepareMergePart(THREE, nose, { color: 0xf02b24, pos: [0, 0, -2.55], rot: [-Math.PI / 2, 0, 0] }),
    prepareMergePart(THREE, collar, { color: 0xffc82e, pos: [0, 0, -1.2], rot: [Math.PI / 2, 0, 0] }),
    prepareMergePart(THREE, fin, { color: 0xf02b24, pos: [0, 0, 1.5] }),
    prepareMergePart(THREE, fin, { color: 0xf02b24, pos: [0, 0, 1.5], rot: [0, 0, Math.PI / 2] })
  ];
  body.dispose();
  nose.dispose();
  collar.dispose();
  fin.dispose();
  return mergeAndDisposeParts(parts);
}

/**
 * Merged missile exhaust plume cone + hot white-gold nozzle flare core (1 draw call, zero extra sprite!).
 */
function buildMergedMissileFlameGeometry(THREE) {
  const cone = new THREE.ConeGeometry(0.55, 6.4, 8);
  const throat = new THREE.SphereGeometry(0.88, 8, 6);
  const parts = [
    prepareMergePart(THREE, cone, { pos: [0, 0, 5.1], rot: [Math.PI / 2, 0, 0] }),
    prepareMergePart(THREE, throat, { pos: [0, 0, 2.05], scale: [1.0, 1.0, 1.35], pinUvY: 0.03 })
  ];
  cone.dispose();
  throat.dispose();
  return mergeAndDisposeParts(parts);
}

/**
 * Lean GLSL Kelvin V-wake + crisp dark hull contact shadow silhouette material (zero extra draw calls).
 */
function createVWakeShaderMaterial(THREE, timeUniform) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: timeUniform
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        float xCentered = abs(vUv.x - 0.5) * 2.0;
        float v = vUv.y;

        // Crisp outer Kelvin V-wake crest line riding cleanly above sapphire waves
        float waveWobble = sin(v * 22.0 - uTime * 6.2 + xCentered * 5.0) * 0.05;
        float armTarget = 0.64 + v * 0.18 + waveWobble;
        float outerArm = 1.0 - smoothstep(0.05, 0.28, abs(xCentered - armTarget));

        // Secondary inner frothy chevron wake + crisp hull waterline foam collar
        float innerTarget = 0.30 + v * 0.14 - waveWobble * 0.7;
        float innerArm = (1.0 - smoothstep(0.04, 0.28, abs(xCentered - innerTarget))) * 0.75;
        float hullCollar = (1.0 - smoothstep(0.18, 0.72, xCentered))
          * (1.0 - smoothstep(0.30, 0.52, v)) * 0.95;

        // Center propeller whitewash churn behind stern
        float propWash = (1.0 - smoothstep(0.08, 0.48, xCentered))
          * smoothstep(0.28, 0.44, v) * 0.88;

        // Animated lacy ripple breakup
        float rippleA = sin(v * 38.0 - uTime * 8.8 + xCentered * 14.0) * 0.5 + 0.5;
        float rippleB = cos(v * 26.0 - uTime * 5.4 - xCentered * 18.0) * 0.5 + 0.5;
        float froth = mix(0.72, 1.0, rippleA * 0.6 + rippleB * 0.4);

        float bowFade = smoothstep(0.0, 0.05, v);
        float tailFade = 1.0 - smoothstep(0.52, 0.99, v);
        float edgeClip = 1.0 - smoothstep(0.88, 1.0, xCentered);

        float foamMask = clamp(outerArm + innerArm + hullCollar + propWash, 0.0, 1.0);
        float foamAlpha = foamMask * froth * bowFade * tailFade * edgeClip * 0.96;

        // Crisp dark navy contact silhouette under & immediately flanking hull (zero shadow-map cost!)
        float shadowBand = (1.0 - smoothstep(0.16, 0.52, xCentered))
          * smoothstep(0.01, 0.07, v)
          * (1.0 - smoothstep(0.34, 0.46, v)) * 0.58;

        vec3 aquaTint = vec3(0.745, 0.965, 1.0);
        vec3 whiteCrest = vec3(1.0, 1.0, 1.0);
        vec3 foamCol = mix(aquaTint, whiteCrest, smoothstep(0.12, 0.62, outerArm + hullCollar + propWash));
        vec3 shadowCol = vec3(0.025, 0.095, 0.185);

        float totalAlpha = clamp(max(foamAlpha, shadowBand), 0.0, 1.0);
        float foamWeight = foamAlpha / max(totalAlpha, 0.001);
        vec3 finalCol = mix(shadowCol, foamCol, clamp(foamWeight * 1.15, 0.0, 1.0));

        if (totalAlpha < 0.01) discard;
        gl_FragColor = vec4(finalCol, totalAlpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  });
}

/**
 * Lean GLSL dynamic surging white bow-spray plume material.
 */
function createBowSprayShaderMaterial(THREE, timeUniform) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: timeUniform
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        float u = vUv.x;
        float v = vUv.y;

        float burstA = sin(u * 18.0 - uTime * 9.5 + v * 8.0) * 0.5 + 0.5;
        float burstB = cos(u * 28.0 - uTime * 12.0 - v * 11.0) * 0.5 + 0.5;
        float foam = burstA * 0.55 + burstB * 0.45;

        float edgeU = smoothstep(0.0, 0.10, u) * (1.0 - smoothstep(0.68, 1.0, u));
        float edgeV = smoothstep(0.0, 0.12, v) * (1.0 - smoothstep(0.66, 0.99, v));
        float alpha = clamp(edgeU * edgeV * (foam * 0.85 + 0.52), 0.0, 1.0);

        vec3 col = mix(vec3(0.894, 0.984, 1.0), vec3(1.0, 1.0, 1.0), smoothstep(0.16, 0.62, v));
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  });
}

/**
 * Lean GLSL additive glowing flame plume material (afterburners + missile exhaust).
 */
function createFlameShaderMaterial(THREE, timeUniform, innerHex, outerHex) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: timeUniform,
      uInnerColor: { value: new THREE.Color(innerHex) },
      uOuterColor: { value: new THREE.Color(outerHex) }
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uInnerColor;
      uniform vec3 uOuterColor;
      varying vec2 vUv;
      void main() {
        float flicker = sin(uTime * 38.0 + vUv.y * 16.0) * 0.14 + 0.86;
        float core = pow(1.0 - clamp(vUv.y, 0.0, 1.0), 1.45);
        vec3 col = mix(uOuterColor, uInnerColor, clamp(core * 1.35, 0.0, 1.0));
        float alpha = clamp(core * flicker * 1.15, 0.0, 1.0);
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col * alpha, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide
  });
}

/**
 * Lean GLSL white curved wingtip contrail ribbon material (all 5 fighters share 1 single draw call!).
 */
function createContrailShaderMaterial(THREE) {
  return new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        float crossFade = 1.0 - abs(vUv.x - 0.5) * 2.0;
        float softEdge = pow(clamp(crossFade, 0.0, 1.0), 1.75);
        float lengthFade = (1.0 - smoothstep(0.08, 0.96, vUv.y)) * smoothstep(0.0, 0.08, vUv.y);
        vec3 col = mix(vec3(0.847, 0.937, 1.0), vec3(1.0, 1.0, 1.0), smoothstep(0.2, 0.88, softEdge));
        float alpha = softEdge * lengthFade * 0.62;
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  });
}

/**
 * Smooth continuous billowing white cotton missile smoke ribbon ShaderMaterial.
 * Uses world-space distance UV scrolling + organic scalloped edges so trails NEVER look polka-dotted!
 */
function createMissileSmokeShaderMaterial(THREE, smokeTex) {
  const hasTex = Boolean(smokeTex);
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: smokeTex || null },
      uHasMap: { value: hasTex ? 1.0 : 0.0 },
      uFade: { value: 1.0 }
    },
    vertexShader: /* glsl */ `
      attribute float aProgress;
      attribute float aWorldDist;
      varying vec2 vUv;
      varying float vProgress;
      varying float vWorldDist;
      void main() {
        vUv = uv;
        vProgress = aProgress;
        vWorldDist = aWorldDist;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uHasMap;
      uniform float uFade;
      varying vec2 vUv;
      varying float vProgress;
      varying float vWorldDist;
      void main() {
        float t = clamp(vProgress, 0.0, 1.0);
        float xNorm = abs(vUv.x - 0.5) * 2.0;

        // Organic billowing cumulus edge modulation locked to world distance (zero swimming, zero polka dots!)
        float billowA = sin(vWorldDist * 0.145) * 0.11 + cos(vWorldDist * 0.27 + 1.4) * 0.06;
        float billowB = sin(vWorldDist * 0.39 - 0.7) * 0.05;
        float edgeMod = clamp(xNorm - (billowA + billowB) * (0.28 + t * 0.72), 0.0, 1.25);

        // Continuous volumetric cylinder core with soft feathery billowing outer contour
        float coreAlpha = 1.0 - smoothstep(0.24, 0.98, edgeMod);

        // Optional dual-phase cotton texture enrichment (safe with ClampToEdgeWrapping!)
        float cottonBoost = 1.0;
        if (uHasMap > 0.5) {
          vec2 uvA = vec2(clamp(vUv.x, 0.04, 0.96), fract(vWorldDist * 0.022));
          vec2 uvB = vec2(clamp(vUv.x, 0.04, 0.96), fract(vWorldDist * 0.022 + 0.5));
          float tA = texture2D(uMap, uvA).a;
          float tB = texture2D(uMap, uvB).a;
          float cotton = mix(tA, tB, abs(uvA.y - 0.5) * 2.0);
          // Blend subtly so alpha never pinches to zero between puffs
          cottonBoost = mix(0.76, 1.18, clamp(cotton * 1.15, 0.0, 1.0));
        }

        // Smooth head-to-tail opacity envelope
        float headFade = smoothstep(0.0, 0.03, t);
        float tailFade = 1.0 - smoothstep(0.38, 1.0, t);
        float alpha = clamp(coreAlpha * cottonBoost, 0.0, 1.0) * headFade * tailFade * uFade * 0.92;
        if (alpha < 0.01) discard;

        // Warm white-gold glow behind missile exhaust nozzle -> sunlit pure white -> soft cloud-blue rim
        float heatGlow = smoothstep(0.16, 0.0, t);
        vec3 goldHot = vec3(1.0, 0.87, 0.54);
        vec3 pureWhite = vec3(0.995, 0.995, 1.0);
        vec3 coolRim = vec3(0.77, 0.85, 0.94);

        vec3 cloudCol = mix(pureWhite, coolRim, smoothstep(0.28, 0.95, xNorm) * (0.35 + t * 0.55));
        vec3 finalCol = mix(cloudCol, goldHot, heatGlow * 0.85);

        gl_FragColor = vec4(finalCol, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  });
}

/**
 * Shared single-draw-call contrail geometry manager for ALL 5 enemy fighters (10 wingtip strips -> 1 Mesh!).
 */
function createSharedContrailSystem(THREE, scene, mat) {
  const numStrips = MAX_FIGHTERS * 2;
  const n = CONTRAIL_POINTS;
  const vertsPerStrip = n * 2;
  const trisPerStrip = (n - 1) * 2;

  const positions = new Float32Array(numStrips * vertsPerStrip * 3);
  const normals = new Float32Array(numStrips * vertsPerStrip * 3);
  const uvs = new Float32Array(numStrips * vertsPerStrip * 2);
  const indices = [];

  for (let s = 0; s < numStrips; s++) {
    const vBase = s * vertsPerStrip;
    for (let i = 0; i < n; i++) {
      const v = i / (n - 1);
      const uOff = (vBase + i * 2) * 2;
      uvs[uOff + 0] = 0;
      uvs[uOff + 1] = v;
      uvs[uOff + 2] = 1;
      uvs[uOff + 3] = v;

      const nOff = (vBase + i * 2) * 3;
      normals[nOff + 1] = 1;
      normals[nOff + 4] = 1;

      if (i < n - 1) {
        const a = vBase + i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, c, b, b, c, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'enemy_contrails_merged';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  scene.add(mesh);

  const histories = [];
  const initialized = new Uint8Array(numStrips);
  for (let s = 0; s < numStrips; s++) {
    const arr = [];
    for (let i = 0; i < n; i++) arr.push({ x: 0, y: 0, z: 0 });
    histories.push(arr);
  }

  let dirty = false;

  function resetStrip(stripIdx, x, y, z, backX, backY, backZ) {
    const hist = histories[stripIdx];
    for (let i = 0; i < n; i++) {
      hist[i].x = x + backX * i * 5.5;
      hist[i].y = y + backY * i * 5.5;
      hist[i].z = z + backZ * i * 5.5;
    }
    initialized[stripIdx] = 1;
    dirty = true;
  }

  function pushStrip(stripIdx, x, y, z, rightX, rightY, rightZ, halfWidth = 0.34) {
    if (!initialized[stripIdx]) {
      resetStrip(stripIdx, x, y, z, 0, 0, 1);
    }
    const hist = histories[stripIdx];
    for (let i = n - 1; i > 0; i--) {
      hist[i].x = hist[i - 1].x;
      hist[i].y = hist[i - 1].y;
      hist[i].z = hist[i - 1].z;
    }
    hist[0].x = x;
    hist[0].y = y;
    hist[0].z = z;

    const pBase = stripIdx * vertsPerStrip * 3;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const w = halfWidth * (0.55 + t * 1.45);
      const px = hist[i].x;
      const py = hist[i].y;
      const pz = hist[i].z;
      const idx = pBase + i * 6;
      positions[idx + 0] = px - rightX * w;
      positions[idx + 1] = py - rightY * w;
      positions[idx + 2] = pz - rightZ * w;
      positions[idx + 3] = px + rightX * w;
      positions[idx + 4] = py + rightY * w;
      positions[idx + 5] = pz + rightZ * w;
    }
    dirty = true;
  }

  function hideStrip(stripIdx) {
    initialized[stripIdx] = 0;
    const pBase = stripIdx * vertsPerStrip * 3;
    for (let i = 0; i < vertsPerStrip; i++) {
      const idx = pBase + i * 3;
      positions[idx + 0] = 0;
      positions[idx + 1] = -9999;
      positions[idx + 2] = 0;
    }
    dirty = true;
  }

  function flush() {
    if (dirty) {
      posAttr.needsUpdate = true;
      dirty = false;
    }
  }

  function dispose() {
    scene.remove(mesh);
    geo.dispose();
  }

  // Initialize hidden
  for (let s = 0; s < numStrips; s++) hideStrip(s);
  flush();

  return { mesh, resetStrip, pushStrip, hideStrip, flush, dispose };
}

/**
 * Dynamic camera-facing billowing white cotton smoke ribbon attached to a homing missile (1 draw call!).
 */
function createMissileSmokeRibbon(THREE, parentGroup, smokeTex) {
  const n = MISSILE_TRAIL_POINTS;
  const positions = new Float32Array(n * 2 * 3);
  const normals = new Float32Array(n * 2 * 3);
  const uvs = new Float32Array(n * 2 * 2);
  const progress = new Float32Array(n * 2);
  const worldDist = new Float32Array(n * 2);
  const indices = [];

  for (let i = 0; i < n; i++) {
    uvs[i * 4 + 0] = 0;
    uvs[i * 4 + 1] = 0;
    uvs[i * 4 + 2] = 1;
    uvs[i * 4 + 3] = 0;
    normals[i * 6 + 1] = 1;
    normals[i * 6 + 4] = 1;
    if (i < n - 1) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  const progAttr = new THREE.BufferAttribute(progress, 1);
  const distAttr = new THREE.BufferAttribute(worldDist, 1);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  progAttr.setUsage(THREE.DynamicDrawUsage);
  distAttr.setUsage(THREE.DynamicDrawUsage);

  geo.setAttribute('position', posAttr);
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('aProgress', progAttr);
  geo.setAttribute('aWorldDist', distAttr);
  geo.setIndex(indices);

  const mat = createMissileSmokeShaderMaterial(THREE, smokeTex);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.renderOrder = 5;
  parentGroup.add(mesh);

  const history = [];
  for (let i = 0; i < n; i++) {
    history.push({ x: 0, y: 0, z: 0, dist: 0 });
  }
  let count = 0;
  let totalDist = 0;

  function resetAt(x, y, z) {
    totalDist = 0;
    count = 2;
    for (let i = 0; i < n; i++) {
      history[i].x = x;
      history[i].y = y;
      history[i].z = z;
      history[i].dist = 0;
    }
    mat.uniforms.uFade.value = 1.0;
    mesh.visible = true;
  }

  function pushPoint(x, y, z) {
    const dx = x - history[0].x;
    const dy = y - history[0].y;
    const dz = z - history[0].z;
    const segLen = Math.hypot(dx, dy, dz);
    totalDist += segLen;

    // Sample a new spine node when the missile advances, keeping head glued directly to nozzle
    if (count < n) count++;
    if (segLen >= 7.0) {
      for (let i = n - 1; i > 0; i--) {
        history[i].x = history[i - 1].x;
        history[i].y = history[i - 1].y;
        history[i].z = history[i - 1].z;
        history[i].dist = history[i - 1].dist;
      }
      history[0].x = x;
      history[0].y = y;
      history[0].z = z;
      history[0].dist = totalDist;
    } else {
      history[0].x = x;
      history[0].y = y;
      history[0].z = z;
      history[0].dist = totalDist;
    }
  }

  function rebuildMesh(camX, camY, camZ, fade = 1.0) {
    if (count < 2) return;
    mat.uniforms.uFade.value = fade;

    const denom = Math.max(1, count - 1);
    for (let i = 0; i < n; i++) {
      const idxNode = Math.min(i, count - 1);
      const p = history[idxNode];
      const pPrev = history[Math.max(0, idxNode - 1)];
      const pNext = history[Math.min(count - 1, idxNode + 1)];

      let tx = pPrev.x - pNext.x;
      let ty = pPrev.y - pNext.y;
      let tz = pPrev.z - pNext.z;
      const tLen = Math.hypot(tx, ty, tz);
      if (tLen > 1e-4) {
        tx /= tLen;
        ty /= tLen;
        tz /= tLen;
      } else {
        tx = 0;
        ty = 0;
        tz = -1;
      }

      let vx = camX - p.x;
      let vy = camY - p.y;
      let vz = camZ - p.z;
      const vLen = Math.hypot(vx, vy, vz) || 1;
      vx /= vLen;
      vy /= vLen;
      vz /= vLen;

      // Cross(tangent, viewDir) for camera-facing billowing ribbon
      let sx = ty * vz - tz * vy;
      let sy = tz * vx - tx * vz;
      let sz = tx * vy - ty * vx;
      const sLen = Math.hypot(sx, sy, sz);
      if (sLen > 1e-4) {
        sx /= sLen;
        sy /= sLen;
        sz /= sLen;
      } else {
        sx = 1;
        sy = 0;
        sz = 0;
      }

      const t = i / denom;
      const clampedT = clampVal(t, 0, 1);
      // Lush tapered profile: crisp 0.9m throat behind nozzle -> billows to ~4.6m-6.4m white cotton arc!
      const halfWidth = 0.92 + Math.pow(clampedT, 0.52) * 3.85 + clampedT * clampedT * 1.65;

      const vIdx = i * 6;
      positions[vIdx + 0] = p.x - sx * halfWidth;
      positions[vIdx + 1] = p.y - sy * halfWidth;
      positions[vIdx + 2] = p.z - sz * halfWidth;
      positions[vIdx + 3] = p.x + sx * halfWidth;
      positions[vIdx + 4] = p.y + sy * halfWidth;
      positions[vIdx + 5] = p.z + sz * halfWidth;

      progress[i * 2 + 0] = clampedT;
      progress[i * 2 + 1] = clampedT;

      const wd = p.dist;
      worldDist[i * 2 + 0] = wd;
      worldDist[i * 2 + 1] = wd;
    }

    posAttr.needsUpdate = true;
    progAttr.needsUpdate = true;
    distAttr.needsUpdate = true;
    mesh.visible = true;
  }

  function hide() {
    mesh.visible = false;
    count = 0;
  }

  function dispose() {
    parentGroup.remove(mesh);
    geo.dispose();
    mat.dispose();
  }

  return { mesh, resetAt, pushPoint, rebuildMesh, hide, dispose };
}

/**
 * Builds a lean merged stylized battleship-grey naval destroyer (5 draw calls total!):
 *  1. Sculpted hull (warshipHullMap)
 *  2. Merged superstructure/decks/waterline/crimson bow stripes/bridge/funnel/mast/radome/helipad/aft-turret
 *  3. Rotating merged twin forward gun turret
 *  4. Merged port+stbd dynamic white bow spray wings
 *  5. Kelvin V-wake foam ribbon w/ crisp dark hull contact silhouette
 */
function buildDestroyerRig(THREE, mats, sharedGeos, id) {
  const root = new THREE.Group();
  root.name = `enemy_destroyer_${id}`;

  const bodyTilt = new THREE.Group();
  root.add(bodyTilt);

  const hull = new THREE.Mesh(sharedGeos.shipHull, mats.hull);
  hull.castShadow = false;
  hull.receiveShadow = false;
  bodyTilt.add(hull);

  const superstructure = new THREE.Mesh(sharedGeos.shipSuper, mats.shipSuper);
  superstructure.castShadow = false;
  superstructure.receiveShadow = false;
  bodyTilt.add(superstructure);

  // Rotating twin forward gun turret (aims toward approaching player jet!)
  const foreTurretMesh = new THREE.Mesh(sharedGeos.shipTurret, mats.shipSuper);
  foreTurretMesh.position.set(0, 6.2, -19.5);
  foreTurretMesh.castShadow = false;
  foreTurretMesh.receiveShadow = false;
  bodyTilt.add(foreTurretMesh);

  const muzzleTip = new THREE.Object3D();
  muzzleTip.position.set(0, 0.55 + 8.8 * Math.sin(0.24), -1.6 - 8.8 * Math.cos(0.24));
  foreTurretMesh.add(muzzleTip);

  // Merged dynamic white bow spray wings (1 draw call!)
  const bowSpray = new THREE.Mesh(sharedGeos.shipBowSpray, mats.bowSpray);
  bowSpray.castShadow = false;
  bowSpray.receiveShadow = false;
  bowSpray.renderOrder = 4;
  root.add(bowSpray);

  // Wide trailing Kelvin V-wake foam + dark water contact shadow (1 draw call!)
  const vWake = new THREE.Mesh(sharedGeos.vWake, mats.vWake);
  vWake.castShadow = false;
  vWake.receiveShadow = false;
  vWake.renderOrder = 3;
  root.add(vWake);

  // Persistent fiery deck-hit flame (hidden until ship takes damage -> 0 dc when undamaged!)
  const deckFire = new THREE.Sprite(mats.fireSprite);
  deckFire.position.set(0, 8.8, -14.5);
  deckFire.scale.set(16, 16, 1);
  deckFire.visible = false;
  bodyTilt.add(deckFire);

  return {
    root,
    bodyTilt,
    foreTurret: { tGroup: foreTurretMesh, muzzleTip },
    bowSpray,
    vWake,
    deckFire
  };
}

/**
 * Builds a sleek merged stylized grey-white & crimson enemy fighter jet (2 draw calls + shared contrail!).
 */
function buildEnemyFighterRig(THREE, mats, sharedGeos, id) {
  const root = new THREE.Group();
  root.name = `enemy_fighter_${id}`;

  const airframe = new THREE.Mesh(sharedGeos.fighterAirframe, mats.fighterAirframe);
  airframe.castShadow = false;
  airframe.receiveShadow = false;
  root.add(airframe);

  const afterburners = new THREE.Mesh(sharedGeos.fighterAfterburners, mats.enemyFlame);
  afterburners.castShadow = false;
  afterburners.receiveShadow = false;
  root.add(afterburners);

  return { root, airframe, afterburners };
}

/**
 * Builds the combat subsystem: pure native Three.js + mergeGeometries pooled naval destroyers,
 * banking enemy fighters w/ shared single-draw-call contrails, auto-lock crosshair targeting,
 * curving homing missiles w/ continuous white cotton smoke ribbons, and instanced enemy flak!
 */
export function createCombat(THREE, scene, textures = {}, track, config = {}) {
  const worldCfg = config.WORLD || config;
  const baseSpeed = worldCfg.BASE_SPEED || 900;
  const baseHalfWidth = worldCfg.BASE_HALF_WIDTH || 195;

  const combatGroup = new THREE.Group();
  combatGroup.name = 'combat_system';
  scene.add(combatGroup);

  const softTex = textures.softParticle || makeFallbackSoftTex(THREE);
  const smokeCottonTex = textures.smokeCottonTex || textures.softParticle || softTex;
  const ownedTextures = [];
  if (!textures.softParticle && softTex) ownedTextures.push(softTex);

  // Single shared time uniform powering all wakes, bow spray, and exhaust flames
  const timeUniform = { value: 0 };

  // Pure native Three.js materials
  const mats = {
    hull: new THREE.MeshStandardMaterial({
      color: textures.warshipHullMap ? 0xb4c2ce : 0x8295a6,
      map: textures.warshipHullMap || null,
      roughness: 0.50,
      metalness: 0.30
    }),
    shipSuper: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.48,
      metalness: 0.28,
      side: THREE.DoubleSide
    }),
    fighterAirframe: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.36,
      metalness: 0.40
    }),
    missileBody: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      emissive: 0x1a1d22,
      roughness: 0.30,
      metalness: 0.34
    }),
    vWake: createVWakeShaderMaterial(THREE, timeUniform),
    bowSpray: createBowSprayShaderMaterial(THREE, timeUniform),
    enemyFlame: createFlameShaderMaterial(THREE, timeUniform, 0xfff5c0, 0xff6208),
    missileFlame: createFlameShaderMaterial(THREE, timeUniform, 0xffffff, 0xff7a12),
    boltCore: new THREE.MeshBasicMaterial({
      color: 0xfff7bf,
      transparent: true,
      opacity: 0.98
    }),
    boltGlow: new THREE.MeshBasicMaterial({
      color: 0xff7a18,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    }),
    contrail: createContrailShaderMaterial(THREE),
    fireSprite: new THREE.SpriteMaterial({
      map: softTex,
      color: 0xff9426,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    })
  };

  // Shared merged geometries
  const turretMerged = buildMergedTurretGeometry(THREE);
  const bowSprayPortTmp = buildBowSprayWingGeometry(THREE, -1);
  const bowSprayStbdTmp = buildBowSprayWingGeometry(THREE, 1);
  const mergedBowSpray = mergeAndDisposeParts([
    prepareMergePart(THREE, bowSprayPortTmp),
    prepareMergePart(THREE, bowSprayStbdTmp)
  ]);
  bowSprayPortTmp.dispose();
  bowSprayStbdTmp.dispose();

  const boltCoreGeo = ensureNormalsAndUv(THREE, new THREE.CylinderGeometry(0.45, 0.45, 12.0, 8));
  boltCoreGeo.rotateX(Math.PI / 2);
  const boltGlowGeo = ensureNormalsAndUv(THREE, new THREE.CylinderGeometry(1.55, 1.55, 16.5, 8));
  boltGlowGeo.rotateX(Math.PI / 2);

  const sharedGeos = {
    shipHull: buildDestroyerHullGeometry(THREE),
    shipTurret: turretMerged,
    shipSuper: buildMergedDestroyerSuperstructureGeometry(THREE, turretMerged),
    shipBowSpray: mergedBowSpray,
    vWake: buildVWakeGeometry(THREE),
    fighterAirframe: buildMergedFighterAirframeGeometry(THREE),
    fighterAfterburners: buildMergedFighterAfterburnersGeometry(THREE),
    missileBody: buildMergedMissileBodyGeometry(THREE),
    missileFlame: buildMergedMissileFlameGeometry(THREE),
    boltCore: boltCoreGeo,
    boltGlow: boltGlowGeo
  };

  // Build Destroyer Pool (5 ships)
  let nextEnemyId = 1;
  const ships = [];
  for (let i = 0; i < MAX_SHIPS; i++) {
    const rig = buildDestroyerRig(THREE, mats, sharedGeos, i);
    combatGroup.add(rig.root);
    ships.push({
      id: nextEnemyId++,
      kind: 'ship',
      rig,
      active: false,
      sinking: false,
      sinkTimer: 0,
      s: 0,
      lat: 0,
      yawOffset: Math.PI + 0.42,
      bobPhase: i * 1.47,
      speedRatio: 0.50,
      hp: 3,
      maxHp: 3,
      hitFlash: 0,
      fireCooldown: 2.0 + i * 0.65,
      worldX: 0,
      worldY: 0,
      worldZ: 0,
      aimX: 0,
      aimY: 10,
      aimZ: 0,
      targetableRadius: 36,
      hitRadius: 38,
      projected: { id: 0, kind: 'ship', x: 0, y: 0, w: 0, h: 0, hpRatio: 1, locked: false, dist: 0 }
    });
  }

  // Shared 1-draw-call contrail system for all 5 enemy fighters
  const contrails = createSharedContrailSystem(THREE, combatGroup, mats.contrail);

  // Build Enemy Fighter Pool (5 fighters)
  const fighters = [];
  for (let i = 0; i < MAX_FIGHTERS; i++) {
    const rig = buildEnemyFighterRig(THREE, mats, sharedGeos, i);
    combatGroup.add(rig.root);
    fighters.push({
      id: nextEnemyId++,
      kind: 'fighter',
      rig,
      stripL: i * 2,
      stripR: i * 2 + 1,
      active: false,
      s: 0,
      latBase: 0,
      latAmp: 42,
      latFreq: 0.55,
      latPhase: i * 1.31,
      lat: 0,
      altBase: 44,
      altAmp: 8,
      altFreq: 0.68,
      altPhase: i * 2.1,
      y: 44,
      bank: 0,
      speedRatio: 0.80,
      hp: 1,
      maxHp: 1,
      hitFlash: 0,
      fireCooldown: 2.4 + i * 0.72,
      worldX: 0,
      worldY: 44,
      worldZ: 0,
      aimX: 0,
      aimY: 44,
      aimZ: 0,
      targetableRadius: 11.5,
      hitRadius: 17.0,
      projected: { id: 0, kind: 'fighter', x: 0, y: 0, w: 0, h: 0, hpRatio: 1, locked: false, dist: 0 }
    });
  }

  // Build Player Homing Missile Pool (merged body + exhaust cone + continuous cotton smoke ribbon!)
  const missiles = [];
  for (let i = 0; i < MAX_MISSILES; i++) {
    const grp = new THREE.Group();
    grp.visible = false;

    const body = new THREE.Mesh(sharedGeos.missileBody, mats.missileBody);
    body.castShadow = false;
    body.receiveShadow = false;
    grp.add(body);

    const flame = new THREE.Mesh(sharedGeos.missileFlame, mats.missileFlame);
    flame.castShadow = false;
    flame.receiveShadow = false;
    grp.add(flame);

    combatGroup.add(grp);

    const ribbon = createMissileSmokeRibbon(THREE, combatGroup, smokeCottonTex);

    missiles.push({
      mesh: grp,
      ribbon,
      active: false,
      fading: false,
      fadeTimer: 0,
      age: 0,
      maxAge: 2.8,
      x: 0,
      y: 0,
      z: 0,
      prevX: 0,
      prevY: 0,
      prevZ: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      speed: baseSpeed + 1150,
      target: null,
      launchSide: 1
    });
  }

  // Instanced Enemy Flak / Tracer Bolts (ALL 28 bolts in just 2 draw calls total!)
  const boltCoreInst = new THREE.InstancedMesh(sharedGeos.boltCore, mats.boltCore, MAX_BOLTS);
  const boltGlowInst = new THREE.InstancedMesh(sharedGeos.boltGlow, mats.boltGlow, MAX_BOLTS);
  boltCoreInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  boltGlowInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  boltCoreInst.castShadow = false;
  boltGlowInst.castShadow = false;
  boltCoreInst.receiveShadow = false;
  boltGlowInst.receiveShadow = false;
  boltCoreInst.frustumCulled = false;
  boltGlowInst.frustumCulled = false;
  boltCoreInst.count = 0;
  boltGlowInst.count = 0;
  boltCoreInst.visible = false;
  boltGlowInst.visible = false;
  combatGroup.add(boltGlowInst, boltCoreInst);

  const bolts = [];
  for (let i = 0; i < MAX_BOLTS; i++) {
    bolts.push({
      active: false,
      age: 0,
      maxAge: 2.2,
      damage: 12,
      x: 0,
      y: 0,
      z: 0,
      prevX: 0,
      prevY: 0,
      prevZ: 0,
      vx: 0,
      vy: 0,
      vz: 0
    });
  }

  // Lightweight Built-In Impact/Muzzle Burst Pool (0 dc when idle!)
  const bursts = [];
  for (let i = 0; i < MAX_BURSTS; i++) {
    const sprite = new THREE.Sprite(mats.fireSprite.clone());
    sprite.visible = false;
    combatGroup.add(sprite);
    bursts.push({
      sprite,
      active: false,
      age: 0,
      life: 0.35,
      startScale: 4,
      endScale: 24
    });
  }

  // Scratch objects (zero GC in update loop)
  const sampleScratch = {};
  const tmpVec = new THREE.Vector3();
  const tmpVecB = new THREE.Vector3();
  const tmpRight = new THREE.Vector3();
  const tmpCamDir = new THREE.Vector3();
  const tmpHardpoint = new THREE.Vector3();
  const tmpLookTarget = new THREE.Vector3();
  const tmpWingL = new THREE.Vector3();
  const tmpWingR = new THREE.Vector3();
  const tmpBoltPos = new THREE.Vector3();
  const tmpBoltDir = new THREE.Vector3();
  const tmpBoltQuat = new THREE.Quaternion();
  const tmpBoltScale = new THREE.Vector3(1, 1, 1);
  const tmpBoltMat = new THREE.Matrix4();
  const AXIS_Z = new THREE.Vector3(0, 0, 1);

  // State
  let hp = DEFAULT_MAX_HP;
  let maxHp = DEFAULT_MAX_HP;
  let kills = 0;
  let playTime = 0;
  let lockedTarget = null;
  let prevLockedId = null;
  let autoFireTimer = 0.25;
  let manualCooldown = 0;
  let invulnTimer = 0;
  let nextSide = 1;
  let lastPlayerS = 0;
  let lastJetWorldX = 0;
  let lastJetWorldY = worldCfg.ALTITUDE || 18;
  let lastJetWorldZ = 0;
  let lastCamX = 0;
  let lastCamY = (worldCfg.ALTITUDE || 18) + 6;
  let lastCamZ = 16;
  let lastJetSpeed = baseSpeed;
  let projectedList = [];
  const candidates = [];
  const events = [];

  // Visual pylon cycle tracking for jet.setMissileCount
  let pylonLeft = 3;
  let pylonRight = 3;
  let pylonRefillTimer = 0;

  function emitBurst(x, y, z, startScale, endScale, life) {
    for (let i = 0; i < bursts.length; i++) {
      const b = bursts[i];
      if (!b.active) {
        b.active = true;
        b.age = 0;
        b.life = life;
        b.startScale = startScale;
        b.endScale = endScale;
        b.sprite.position.set(x, y, z);
        b.sprite.scale.set(startScale, startScale, 1);
        b.sprite.material.opacity = 1;
        b.sprite.visible = true;
        return;
      }
    }
  }

  function placeShipAt(ship, sPos, latOffset, yawOffset, maxHpVal = 3) {
    ship.active = true;
    ship.sinking = false;
    ship.sinkTimer = 0;
    ship.s = sPos;
    ship.lat = latOffset;
    ship.yawOffset = yawOffset;
    ship.hp = maxHpVal;
    ship.maxHp = maxHpVal;
    ship.hitFlash = 0;
    ship.fireCooldown = randomRange(1.6, 3.2);
    ship.rig.deckFire.visible = false;
    ship.rig.bodyTilt.rotation.set(0, 0, 0);
    ship.rig.bodyTilt.position.y = 0;
    ship.rig.root.visible = true;

    track.sample(Math.max(0, ship.s), sampleScratch);
    ship.worldX = sampleScratch.x + sampleScratch.rx * ship.lat;
    ship.worldY = 0;
    ship.worldZ = sampleScratch.z + sampleScratch.rz * ship.lat;
    ship.aimX = ship.worldX;
    ship.aimY = 10.5;
    ship.aimZ = ship.worldZ;
    ship.rig.root.position.set(ship.worldX, 0, ship.worldZ);
    ship.rig.root.rotation.set(0, sampleScratch.yaw + ship.yawOffset, 0);
  }

  function placeFighterAt(f, sPos, latBase, altBase, latAmp = 44, maxHpVal = 1) {
    f.active = true;
    f.s = sPos;
    f.latBase = latBase;
    f.lat = latBase;
    f.latAmp = latAmp;
    f.altBase = altBase;
    f.y = altBase;
    f.bank = 0;
    f.hp = maxHpVal;
    f.maxHp = maxHpVal;
    f.hitFlash = 0;
    f.fireCooldown = randomRange(2.0, 3.6);
    f.rig.root.visible = true;

    track.sample(Math.max(0, f.s), sampleScratch);
    f.worldX = sampleScratch.x + sampleScratch.rx * f.lat;
    f.worldY = f.y;
    f.worldZ = sampleScratch.z + sampleScratch.rz * f.lat;
    f.aimX = f.worldX;
    f.aimY = f.worldY;
    f.aimZ = f.worldZ;
    f.rig.root.position.set(f.worldX, f.worldY, f.worldZ);
    f.rig.root.rotation.set(0, sampleScratch.yaw, 0);

    const bx = -sampleScratch.tx;
    const bz = -sampleScratch.tz;
    contrails.resetStrip(
      f.stripL,
      f.worldX - sampleScratch.rx * 6.4,
      f.worldY,
      f.worldZ - sampleScratch.rz * 6.4,
      bx,
      0.015,
      bz
    );
    contrails.resetStrip(
      f.stripR,
      f.worldX + sampleScratch.rx * 6.4,
      f.worldY,
      f.worldZ + sampleScratch.rz * 6.4,
      bx,
      0.015,
      bz
    );
  }

  /**
   * Iconic hero formation framed cleanly on Title screen and opening seconds:
   * bow-on destroyer at s+430, lat=-32; right broadside destroyer at s+540, lat=+135; two high banking fighters.
   */
  function spawnHeroFormation(startS = 0) {
    const s = Math.max(0, startS);
    placeShipAt(ships[0], s + 430, -32, Math.PI + 0.36, 3);
    placeShipAt(ships[1], s + 540, 135, Math.PI - 0.68, 3);
    placeShipAt(ships[2], s + 980, -134, Math.PI + 0.52, 2);
    placeShipAt(ships[3], s + 1520, 68, Math.PI - 0.44, 3);
    placeShipAt(ships[4], s + 2080, -62, Math.PI + 0.46, 2);

    placeFighterAt(fighters[0], s + 430, -72, 54, 30, 1);
    fighters[0].bank = -0.36;
    placeFighterAt(fighters[1], s + 560, 128, 52, 32, 1);
    fighters[1].bank = 0.34;
    placeFighterAt(fighters[2], s + 1020, -28, 38, 46, 2);
    placeFighterAt(fighters[3], s + 1480, 84, 58, 42, 1);
    placeFighterAt(fighters[4], s + 1960, -88, 44, 48, 1);
    contrails.flush();
  }

  function respawnShipAhead(ship, playerS) {
    const aheadS = playerS + randomRange(1580, 2280);
    track.sample(aheadS, sampleScratch);
    const hw = Math.min(sampleScratch.halfWidth || baseHalfWidth, baseHalfWidth) * 0.68;
    const side = Math.random() > 0.5 ? 1 : -1;
    const lat = side * randomRange(hw * 0.14, hw * 0.92);
    const yawOffset = Math.PI - side * randomRange(0.32, 0.72);
    placeShipAt(ship, aheadS, lat, yawOffset, Math.random() > 0.42 ? 3 : 2);
  }

  function respawnFighterAhead(f, playerS) {
    const aheadS = playerS + randomRange(1320, 2180);
    track.sample(aheadS, sampleScratch);
    const hw = Math.min(sampleScratch.halfWidth || baseHalfWidth, baseHalfWidth) * 0.66;
    const latBase = randomRange(-hw * 0.85, hw * 0.85);
    const altBase = randomRange(28, 66);
    placeFighterAt(f, aheadS, latBase, altBase, randomRange(32, 56), Math.random() > 0.65 ? 2 : 1);
  }

  function reset() {
    hp = DEFAULT_MAX_HP;
    kills = 0;
    playTime = 0;
    lockedTarget = null;
    prevLockedId = null;
    autoFireTimer = 0.28;
    manualCooldown = 0;
    invulnTimer = 0;
    nextSide = 1;
    pylonLeft = 3;
    pylonRight = 3;
    pylonRefillTimer = 0;
    events.length = 0;
    projectedList = [];

    for (let i = 0; i < missiles.length; i++) {
      missiles[i].active = false;
      missiles[i].fading = false;
      missiles[i].fadeTimer = 0;
      missiles[i].mesh.visible = false;
      missiles[i].ribbon.hide();
    }
    for (let i = 0; i < bolts.length; i++) {
      bolts[i].active = false;
    }
    boltCoreInst.count = 0;
    boltGlowInst.count = 0;
    boltCoreInst.visible = false;
    boltGlowInst.visible = false;
    for (let i = 0; i < bursts.length; i++) {
      bursts[i].active = false;
      bursts[i].sprite.visible = false;
    }

    spawnHeroFormation(0);
  }

  function getJetLaunchPoint(jet, side, out) {
    if (jet && typeof jet.getMissileHardpoint === 'function') {
      const ok = jet.getMissileHardpoint(side > 0 ? 'right' : 'left', out);
      if (ok && Number.isFinite(ok.x)) return out.copy(ok);
      if (Number.isFinite(out.x)) return out;
    }
    if (jet && jet.group) {
      out.set(side * 3.8, -0.55, 1.0);
      jet.group.localToWorld(out);
      return out;
    }
    return out.set(lastJetWorldX + side * 3.8, lastJetWorldY - 0.55, lastJetWorldZ);
  }

  function acquireMissileSlot() {
    for (let i = 0; i < missiles.length; i++) {
      if (!missiles[i].active && !missiles[i].fading) return missiles[i];
    }
    // Recycle the oldest fading ribbon if all slots are busy
    let oldest = null;
    for (let i = 0; i < missiles.length; i++) {
      if (missiles[i].fading && (!oldest || missiles[i].fadeTimer > oldest.fadeTimer)) {
        oldest = missiles[i];
      }
    }
    return oldest;
  }

  function launchMissile(jet, target, side) {
    const m = acquireMissileSlot();
    if (!m) return false;

    getJetLaunchPoint(jet, side, tmpHardpoint);

    track.sample(lastPlayerS, sampleScratch);
    const fx = sampleScratch.tx;
    const fz = sampleScratch.tz;
    const rx = sampleScratch.rx;
    const rz = sampleScratch.rz;

    m.active = true;
    m.fading = false;
    m.fadeTimer = 0;
    m.age = 0;
    m.maxAge = 2.8;
    m.x = tmpHardpoint.x;
    m.y = tmpHardpoint.y;
    m.z = tmpHardpoint.z;
    m.prevX = m.x;
    m.prevY = m.y;
    m.prevZ = m.z;
    m.target = target;
    m.launchSide = side;
    m.speed = lastJetSpeed + 1080;

    // Dramatic wide outward-and-down swoop before homing curves tightly into the target
    const lateralKick = side * randomRange(155, 225);
    m.vx = fx * (lastJetSpeed + 260) + rx * lateralKick;
    m.vy = randomRange(-55, -25);
    m.vz = fz * (lastJetSpeed + 260) + rz * lateralKick;

    m.mesh.position.set(m.x, m.y, m.z);
    tmpLookTarget.set(m.x - m.vx, m.y - m.vy, m.z - m.vz);
    m.mesh.lookAt(tmpLookTarget);
    m.mesh.visible = true;

    const invSpd = 1 / (Math.hypot(m.vx, m.vy, m.vz) || 1);
    m.ribbon.resetAt(
      m.x - m.vx * invSpd * 2.2,
      m.y - m.vy * invSpd * 2.2,
      m.z - m.vz * invSpd * 2.2
    );

    if (jet && typeof jet.setMissileCount === 'function') {
      if (side < 0) pylonLeft = Math.max(0, pylonLeft - 1);
      else pylonRight = Math.max(0, pylonRight - 1);
      jet.setMissileCount(pylonLeft, pylonRight);
    }

    emitBurst(m.x, m.y, m.z, 3.8, 11.5, 0.22);
    events.push({ type: 'missile_launch', x: m.x, y: m.y, z: m.z });
    return true;
  }

  function fireManualSalvo(jet) {
    if (manualCooldown > 0) return false;
    const target = lockedTarget || findClosestAheadTarget();
    if (!target) return false;
    manualCooldown = MANUAL_SALVO_COOLDOWN;
    const firedL = launchMissile(jet, target, -1);
    const firedR = launchMissile(jet, target, 1);
    return firedL || firedR;
  }

  function findClosestAheadTarget() {
    let best = null;
    let bestDist = Infinity;
    for (let i = 0; i < ships.length; i++) {
      const sh = ships[i];
      if (!sh.active || sh.sinking) continue;
      const ds = sh.s - lastPlayerS;
      if (ds > 80 && ds < 2300 && ds < bestDist) {
        bestDist = ds;
        best = sh;
      }
    }
    for (let i = 0; i < fighters.length; i++) {
      const f = fighters[i];
      if (!f.active) continue;
      const ds = f.s - lastPlayerS;
      if (ds > 80 && ds < 2200 && ds < bestDist) {
        bestDist = ds;
        best = f;
      }
    }
    return best;
  }

  function spawnEnemyBolt(ox, oy, oz, tx, ty, tz, damage, speedMag) {
    for (let i = 0; i < bolts.length; i++) {
      const b = bolts[i];
      if (!b.active) {
        const dx = tx - ox;
        const dy = ty - oy;
        const dz = tz - oz;
        const d = Math.hypot(dx, dy, dz) || 1;
        b.active = true;
        b.age = 0;
        b.maxAge = 2.4;
        b.damage = damage;
        b.x = ox;
        b.y = oy;
        b.z = oz;
        b.prevX = ox;
        b.prevY = oy;
        b.prevZ = oz;
        b.vx = (dx / d) * speedMag;
        b.vy = (dy / d) * speedMag;
        b.vz = (dz / d) * speedMag;
        emitBurst(ox, oy, oz, 3.2, 12.5, 0.22);
        return true;
      }
    }
    return false;
  }

  function damageEnemy(target, hitX, hitY, hitZ) {
    if (!target.active || target.sinking) return;
    target.hp = Math.max(0, target.hp - 1);
    target.hitFlash = 0.22;

    if (target.hp > 0) {
      if (target.kind === 'ship') {
        target.rig.deckFire.visible = true;
        emitBurst(hitX, hitY, hitZ, 8.5, 36.0, 0.45);
      } else {
        emitBurst(hitX, hitY, hitZ, 5.5, 22.0, 0.34);
      }
      events.push({ type: 'enemy_hit', x: hitX, y: hitY, z: hitZ, kind: target.kind });
    } else {
      kills += 1;
      hp = Math.min(maxHp, hp + KILL_HEAL);
      if (target.kind === 'ship') {
        target.sinking = true;
        target.sinkTimer = 0;
        target.rig.deckFire.visible = true;
        emitBurst(hitX, hitY + 6, hitZ, 18.0, 74.0, 0.72);
      } else {
        target.active = false;
        target.rig.root.visible = false;
        contrails.hideStrip(target.stripL);
        contrails.hideStrip(target.stripR);
        emitBurst(hitX, hitY, hitZ, 10.0, 44.0, 0.48);
      }
      events.push({ type: 'enemy_destroyed', x: hitX, y: hitY, z: hitZ, kind: target.kind });
      if (lockedTarget && lockedTarget.id === target.id) {
        lockedTarget = null;
      }
    }
  }

  function evaluateTargeting(camera) {
    projectedList.length = 0;
    candidates.length = 0;
    if (!camera) return;

    lastCamX = camera.position.x;
    lastCamY = camera.position.y;
    lastCamZ = camera.position.z;

    camera.getWorldDirection(tmpCamDir);
    const fovRad = ((camera.fov || 64) * Math.PI) / 180;
    const tanHalfFov = Math.tan(fovRad * 0.5);
    const aspect = camera.aspect || 16 / 9;

    let bestTarget = null;
    let bestNdcDist = Infinity;

    const consider = (e) => {
      if (!e.active || e.sinking) return;
      const dx = e.aimX - lastCamX;
      const dy = e.aimY - lastCamY;
      const dz = e.aimZ - lastCamZ;
      const fwdDot = dx * tmpCamDir.x + dy * tmpCamDir.y + dz * tmpCamDir.z;
      if (fwdDot <= 24 || fwdDot > 1380) return;

      tmpVec.set(e.aimX, e.aimY, e.aimZ);
      tmpVec.project(camera);
      if (tmpVec.z < -1 || tmpVec.z > 1) return;

      const sx = tmpVec.x * 0.5 + 0.5;
      const sy = -tmpVec.y * 0.5 + 0.5;
      if (sx < 0.05 || sx > 0.95 || sy < 0.08 || sy > 0.90) return;

      const halfScreenHAtDist = fwdDot * tanHalfFov;
      const halfScreenWAtDist = halfScreenHAtDist * aspect;
      const wNorm = clampVal(
        (e.kind === 'ship' ? 34 : 10.2) / Math.max(halfScreenWAtDist, 1),
        0.048,
        0.22
      );
      const hNorm = clampVal(
        (e.kind === 'ship' ? 15.5 : 6.0) / Math.max(halfScreenHAtDist, 1),
        0.048,
        0.22
      );

      const ndcDist = Math.hypot(tmpVec.x, tmpVec.y);
      const p = e.projected;
      p.id = e.id;
      p.kind = e.kind;
      p.x = sx;
      p.y = sy;
      p.w = wNorm;
      p.h = hNorm;
      p.hpRatio = e.maxHp > 0 ? clampVal(e.hp / e.maxHp, 0, 1) : 0;
      p.locked = false;
      p.dist = fwdDot;
      candidates.push(p);

      if (ndcDist < bestNdcDist) {
        bestNdcDist = ndcDist;
        bestTarget = e;
      }
    };

    for (let i = 0; i < ships.length; i++) consider(ships[i]);
    for (let i = 0; i < fighters.length; i++) consider(fighters[i]);

    if (bestTarget && bestNdcDist < LOCK_RADIUS_NDC) {
      lockedTarget = bestTarget;
      bestTarget.projected.locked = true;
      if (prevLockedId !== bestTarget.id) {
        prevLockedId = bestTarget.id;
        events.push({ type: 'lock', targetId: bestTarget.id });
      }
    } else {
      lockedTarget = null;
      prevLockedId = null;
    }

    candidates.sort((a, b) => {
      if (a.locked !== b.locked) return a.locked ? -1 : 1;
      return a.dist - b.dist;
    });

    const MAX_OVERLAY_TARGETS = 5;
    for (let i = 0; i < candidates.length && projectedList.length < MAX_OVERLAY_TARGETS; i++) {
      const c = candidates[i];
      let overlaps = false;
      if (!c.locked) {
        for (let j = 0; j < projectedList.length; j++) {
          const kept = projectedList[j];
          const minDx = Math.max(0.085, (c.w + kept.w) * 0.56);
          const minDy = Math.max(0.085, (c.h + kept.h) * 0.68);
          if (Math.abs(c.x - kept.x) < minDx && Math.abs(c.y - kept.y) < minDy) {
            overlaps = true;
            break;
          }
        }
      }
      if (!overlaps) {
        projectedList.push(c);
      }
    }
  }

  function update(dt, s, jet, camera, time, isPlaying) {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);
    const deltaS = Math.max(0, s - lastPlayerS);
    lastPlayerS = s;

    timeUniform.value = Number.isFinite(time) ? time : timeUniform.value + safeDt;

    if (camera && camera.position) {
      lastCamX = camera.position.x;
      lastCamY = camera.position.y;
      lastCamZ = camera.position.z;
    }

    if (deltaS > 0.01 && safeDt > 0.001) {
      lastJetSpeed = clampVal(deltaS / safeDt, 400, 1400);
    } else {
      lastJetSpeed = baseSpeed;
    }

    if (jet && typeof jet.getWorldPosition === 'function') {
      jet.getWorldPosition(tmpVec);
      lastJetWorldX = tmpVec.x;
      lastJetWorldY = tmpVec.y;
      lastJetWorldZ = tmpVec.z;
    } else if (jet && jet.group) {
      jet.group.getWorldPosition(tmpVec);
      lastJetWorldX = tmpVec.x;
      lastJetWorldY = tmpVec.y;
      lastJetWorldZ = tmpVec.z;
    } else {
      track.sample(s, sampleScratch);
      lastJetWorldX = sampleScratch.x;
      lastJetWorldY = worldCfg.ALTITUDE || 18;
      lastJetWorldZ = sampleScratch.z;
    }

    if (manualCooldown > 0) manualCooldown -= safeDt;
    if (invulnTimer > 0) invulnTimer -= safeDt;

    if (isPlaying) {
      playTime += safeDt;
      pylonRefillTimer += safeDt;
      if (pylonRefillTimer > 0.9 && (pylonLeft < 3 || pylonRight < 3)) {
        pylonRefillTimer = 0;
        if (pylonLeft < 3) pylonLeft++;
        if (pylonRight < 3) pylonRight++;
        if (jet && typeof jet.setMissileCount === 'function') {
          jet.setMissileCount(pylonLeft, pylonRight);
        }
      }
    }

    const animTime = timeUniform.value;

    // 1. Update Naval Destroyers
    const shipHeroOffsets = [430, 540, 980, 1520, 2080];
    for (let i = 0; i < ships.length; i++) {
      const sh = ships[i];
      if (!sh.active) {
        if (isPlaying) respawnShipAhead(sh, s);
        continue;
      }

      if (sh.sinking) {
        sh.sinkTimer += safeDt;
        sh.rig.bodyTilt.rotation.z = Math.min(0.45, sh.sinkTimer * 0.42) * (i % 2 === 0 ? 1 : -1);
        sh.rig.bodyTilt.rotation.x = Math.min(0.24, sh.sinkTimer * 0.22);
        sh.rig.bodyTilt.position.y = -sh.sinkTimer * 10.5;
        const flick = 1 + Math.sin(animTime * 28 + i) * 0.3;
        sh.rig.deckFire.scale.set(22 * flick, 22 * flick, 1);
        sh.rig.vWake.visible = sh.sinkTimer < 1.1;
        sh.rig.bowSpray.visible = sh.sinkTimer < 0.7;
        if (sh.sinkTimer > 1.35 || sh.s < s - 160) {
          sh.active = false;
          sh.sinking = false;
          sh.rig.root.visible = false;
          sh.rig.vWake.visible = true;
          sh.rig.bowSpray.visible = true;
          if (isPlaying) respawnShipAhead(sh, s);
        }
        continue;
      }

      if (isPlaying) {
        sh.s += lastJetSpeed * sh.speedRatio * safeDt;
        if (sh.s < s - 150) {
          respawnShipAhead(sh, s);
          continue;
        }
      } else {
        sh.s = s + shipHeroOffsets[i];
      }

      track.sample(Math.max(0, sh.s), sampleScratch);
      sh.worldX = sampleScratch.x + sampleScratch.rx * sh.lat;
      sh.worldZ = sampleScratch.z + sampleScratch.rz * sh.lat;
      sh.worldY = -1.35 + Math.sin(animTime * 1.65 + sh.bobPhase) * 0.26;
      sh.aimX = sh.worldX;
      sh.aimY = 10.5 + sh.worldY;
      sh.aimZ = sh.worldZ;

      sh.rig.root.position.set(sh.worldX, 0, sh.worldZ);
      sh.rig.root.rotation.y = sampleScratch.yaw + sh.yawOffset;
      sh.rig.bodyTilt.position.y = sh.worldY;
      sh.rig.bodyTilt.rotation.z = Math.sin(animTime * 1.3 + sh.bobPhase) * 0.022;
      sh.rig.bodyTilt.rotation.x = Math.cos(animTime * 1.55 + sh.bobPhase) * 0.015;

      if (sh.hp < sh.maxHp) {
        const flick = 1.0 + Math.sin(animTime * 24 + i * 3) * 0.25;
        sh.rig.deckFire.scale.set(16 * flick, 16 * flick, 1);
      }

      // Aim forward twin turret toward player jet
      sh.rig.foreTurret.tGroup.getWorldPosition(tmpVec);
      const dxP = lastJetWorldX - tmpVec.x;
      const dzP = lastJetWorldZ - tmpVec.z;
      const desiredWorldYaw = Math.atan2(-dxP, -dzP);
      const shipWorldYaw = sampleScratch.yaw + sh.yawOffset;
      let relYaw = desiredWorldYaw - shipWorldYaw;
      while (relYaw > Math.PI) relYaw -= Math.PI * 2;
      while (relYaw < -Math.PI) relYaw += Math.PI * 2;
      sh.rig.foreTurret.tGroup.rotation.y = clampVal(relYaw, -1.25, 1.25);

      if (isPlaying && playTime > 1.5) {
        const ds = sh.s - s;
        if (ds > 380 && ds < 1850) {
          sh.fireCooldown -= safeDt;
          if (sh.fireCooldown <= 0) {
            sh.fireCooldown = randomRange(2.4, 4.1);
            sh.rig.foreTurret.muzzleTip.getWorldPosition(tmpVecB);
            const aimJitter = randomRange(-24, 24);
            track.sample(s + 95, sampleScratch);
            const aimX = lastJetWorldX + sampleScratch.rx * aimJitter;
            const aimY = lastJetWorldY + randomRange(-2, 4);
            const aimZ = lastJetWorldZ + sampleScratch.rz * aimJitter;
            spawnEnemyBolt(tmpVecB.x, tmpVecB.y, tmpVecB.z, aimX, aimY, aimZ, 14, 1180);
          }
        }
      }
    }

    // 2. Update Enemy Fighter Jets + Shared Single-Draw-Call Contrails
    const fighterHeroOffsets = [430, 560, 1020, 1480, 1960];
    for (let i = 0; i < fighters.length; i++) {
      const f = fighters[i];
      if (!f.active) {
        if (isPlaying) respawnFighterAhead(f, s);
        continue;
      }

      if (isPlaying) {
        f.s += lastJetSpeed * f.speedRatio * safeDt;
        if (f.s < s - 120) {
          respawnFighterAhead(f, s);
          continue;
        }
      } else {
        f.s = s + fighterHeroOffsets[i];
      }

      const prevLat = f.lat;
      if (isPlaying) {
        f.lat = f.latBase + Math.sin(animTime * f.latFreq + f.latPhase) * f.latAmp;
        f.y = f.altBase + Math.cos(animTime * f.altFreq + f.altPhase) * f.altAmp;
      } else {
        f.lat = f.latBase + Math.sin(animTime * 0.52 + f.latPhase) * 14;
        f.y = f.altBase + Math.cos(animTime * 0.65 + f.altPhase) * 2.8;
      }

      const latVel = (f.lat - prevLat) / safeDt;
      const targetBank = isPlaying
        ? clampVal(-latVel * 0.025, -0.78, 0.78)
        : (i === 0 ? -0.44 : i === 1 ? 0.38 : Math.sin(animTime + i) * 0.32);
      f.bank = lerp(f.bank, targetBank, Math.min(1, safeDt * 4.5));

      track.sample(Math.max(0, f.s), sampleScratch);
      f.worldX = sampleScratch.x + sampleScratch.rx * f.lat;
      f.worldY = f.y;
      f.worldZ = sampleScratch.z + sampleScratch.rz * f.lat;
      f.aimX = f.worldX;
      f.aimY = f.worldY;
      f.aimZ = f.worldZ;

      f.rig.root.position.set(f.worldX, f.worldY, f.worldZ);
      f.rig.root.rotation.set(Math.sin(animTime * 1.1 + i) * 0.04, sampleScratch.yaw + f.bank * 0.14, f.bank);

      f.rig.root.updateMatrixWorld();
      tmpWingL.set(-6.4, 0, 4.4).applyMatrix4(f.rig.root.matrixWorld);
      tmpWingR.set(6.4, 0, 4.4).applyMatrix4(f.rig.root.matrixWorld);
      tmpRight.set(sampleScratch.rx, 0.12, sampleScratch.rz);
      contrails.pushStrip(f.stripL, tmpWingL.x, tmpWingL.y, tmpWingL.z, tmpRight.x, tmpRight.y, tmpRight.z, 0.34);
      contrails.pushStrip(f.stripR, tmpWingR.x, tmpWingR.y, tmpWingR.z, tmpRight.x, tmpRight.y, tmpRight.z, 0.34);

      if (isPlaying && playTime > 1.8) {
        const ds = f.s - s;
        if (ds > 320 && ds < 1650) {
          f.fireCooldown -= safeDt;
          if (f.fireCooldown <= 0) {
            f.fireCooldown = randomRange(2.8, 4.6);
            const aimJitter = randomRange(-26, 26);
            track.sample(s + 95, sampleScratch);
            spawnEnemyBolt(
              f.worldX,
              f.worldY - 0.5,
              f.worldZ,
              lastJetWorldX + sampleScratch.rx * aimJitter,
              lastJetWorldY + randomRange(-2, 4),
              lastJetWorldZ + sampleScratch.rz * aimJitter,
              10,
              1320
            );
          }
        }
      }
    }
    contrails.flush();

    // 3. Evaluate Auto-Lock Reticle Target Projection
    evaluateTargeting(camera);

    // 4. Auto-Fire Homing Missiles while Locked
    if (isPlaying && lockedTarget) {
      autoFireTimer -= safeDt;
      if (autoFireTimer <= 0) {
        autoFireTimer = AUTO_FIRE_COOLDOWN;
        launchMissile(jet, lockedTarget, nextSide);
        nextSide = -nextSide;
      }
    } else if (isPlaying) {
      autoFireTimer = Math.min(autoFireTimer, 0.18);
    }

    // 5. Update Homing Missiles + Continuous Curved White Cotton Smoke Ribbons
    for (let i = 0; i < missiles.length; i++) {
      const m = missiles[i];
      if (m.fading) {
        m.fadeTimer += safeDt;
        const fade = 1 - m.fadeTimer / MISSILE_TRAIL_FADE_SEC;
        if (fade <= 0) {
          m.fading = false;
          m.ribbon.hide();
        } else {
          m.ribbon.rebuildMesh(lastCamX, lastCamY, lastCamZ, fade * fade);
        }
        continue;
      }
      if (!m.active) continue;

      m.age += safeDt;
      if (m.age > m.maxAge) {
        m.active = false;
        m.fading = true;
        m.fadeTimer = 0;
        m.mesh.visible = false;
        continue;
      }

      m.prevX = m.x;
      m.prevY = m.y;
      m.prevZ = m.z;

      if (!m.target || !m.target.active || m.target.sinking) {
        m.target = lockedTarget && lockedTarget.active && !lockedTarget.sinking ? lockedTarget : null;
      }

      if (m.target) {
        const dx = m.target.aimX - m.x;
        const dy = m.target.aimY - m.y;
        const dz = m.target.aimZ - m.z;
        const dist = Math.hypot(dx, dy, dz) || 1;

        const dirX = dx / dist;
        const dirY = dy / dist;
        const dirZ = dz / dist;

        const turnRate = m.age < 0.12 ? 1.8 : lerp(3.4, 14.5, clampVal((m.age - 0.12) / 0.35, 0, 1));
        const curSpd = Math.hypot(m.vx, m.vy, m.vz) || m.speed;
        const targetSpd = Math.min(m.speed + 240, curSpd + 1650 * safeDt);
        const desVx = dirX * targetSpd;
        const desVy = dirY * targetSpd;
        const desVz = dirZ * targetSpd;

        const blend = clampVal(turnRate * safeDt, 0, 1);
        m.vx = lerp(m.vx, desVx, blend);
        m.vy = lerp(m.vy, desVy, blend);
        m.vz = lerp(m.vz, desVz, blend);
      }

      m.x += m.vx * safeDt;
      m.y += m.vy * safeDt;
      m.z += m.vz * safeDt;
      m.mesh.position.set(m.x, m.y, m.z);
      tmpLookTarget.set(m.x - m.vx, m.y - m.vy, m.z - m.vz);
      m.mesh.lookAt(tmpLookTarget);

      // Update continuous camera-facing cotton smoke ribbon (1 draw call, zero polka-dots!)
      const invSpd = 1 / (Math.hypot(m.vx, m.vy, m.vz) || 1);
      m.ribbon.pushPoint(
        m.x - m.vx * invSpd * 2.4,
        m.y - m.vy * invSpd * 2.4,
        m.z - m.vz * invSpd * 2.4
      );
      m.ribbon.rebuildMesh(lastCamX, lastCamY, lastCamZ, 1.0);

      // Segment-based collision against target
      let hit = false;
      if (m.target && m.target.active && !m.target.sinking) {
        const r = m.target.hitRadius;
        const dSq = distSqPointToSegment(
          m.target.aimX,
          m.target.aimY,
          m.target.aimZ,
          m.prevX,
          m.prevY,
          m.prevZ,
          m.x,
          m.y,
          m.z
        );
        if (dSq <= r * r) {
          damageEnemy(m.target, m.target.aimX, m.target.aimY, m.target.aimZ);
          hit = true;
        }
      }
      if (!hit && m.y < 0.2) {
        emitBurst(m.x, 2.0, m.z, 5.0, 22.0, 0.34);
        hit = true;
      }

      if (hit) {
        m.active = false;
        m.fading = true;
        m.fadeTimer = 0;
        m.mesh.visible = false;
      }
    }

    // 6. Update Instanced Enemy Flak / Tracer Bolts (all 28 bolts in 2 draw calls!)
    let activeBoltCount = 0;
    for (let i = 0; i < bolts.length; i++) {
      const b = bolts[i];
      if (!b.active) continue;
      b.age += safeDt;
      if (b.age > b.maxAge) {
        b.active = false;
        continue;
      }

      b.prevX = b.x;
      b.prevY = b.y;
      b.prevZ = b.z;
      b.x += b.vx * safeDt;
      b.y += b.vy * safeDt;
      b.z += b.vz * safeDt;

      if (isPlaying && invulnTimer <= 0) {
        const dSq = distSqPointToSegment(
          lastJetWorldX,
          lastJetWorldY,
          lastJetWorldZ,
          b.prevX,
          b.prevY,
          b.prevZ,
          b.x,
          b.y,
          b.z
        );
        if (dSq <= 9.8 * 9.8) {
          hp = Math.max(0, hp - b.damage);
          invulnTimer = HIT_INVULN_DURATION;
          emitBurst(lastJetWorldX, lastJetWorldY, lastJetWorldZ, 4.5, 19.0, 0.28);
          events.push({
            type: 'player_hit',
            damage: b.damage,
            x: lastJetWorldX,
            y: lastJetWorldY,
            z: lastJetWorldZ
          });
          b.active = false;
          continue;
        }
      }

      tmpBoltPos.set(b.x, b.y, b.z);
      tmpBoltDir.set(b.vx, b.vy, b.vz).normalize();
      tmpBoltQuat.setFromUnitVectors(AXIS_Z, tmpBoltDir);
      tmpBoltMat.compose(tmpBoltPos, tmpBoltQuat, tmpBoltScale);
      boltCoreInst.setMatrixAt(activeBoltCount, tmpBoltMat);
      boltGlowInst.setMatrixAt(activeBoltCount, tmpBoltMat);
      activeBoltCount++;
    }

    boltCoreInst.count = activeBoltCount;
    boltGlowInst.count = activeBoltCount;
    boltCoreInst.visible = activeBoltCount > 0;
    boltGlowInst.visible = activeBoltCount > 0;
    if (activeBoltCount > 0) {
      boltCoreInst.instanceMatrix.needsUpdate = true;
      boltGlowInst.instanceMatrix.needsUpdate = true;
    }

    // 7. Update Built-in Fireball/Muzzle Burst Sprites
    for (let i = 0; i < bursts.length; i++) {
      const br = bursts[i];
      if (!br.active) continue;
      br.age += safeDt;
      if (br.age >= br.life) {
        br.active = false;
        br.sprite.visible = false;
        continue;
      }
      const t = br.age / br.life;
      const sc = lerp(br.startScale, br.endScale, Math.pow(t, 0.55));
      br.sprite.scale.set(sc, sc, 1);
      br.sprite.material.opacity = (1 - t) * (1 - t);
    }
  }

  function getHudState(camera) {
    if (camera) evaluateTargeting(camera);
    return {
      locked: lockedTarget !== null,
      lockedTargetId: lockedTarget ? lockedTarget.id : null,
      projectedTargets: projectedList,
      hp,
      maxHp,
      kills
    };
  }

  function drainEvents() {
    if (events.length === 0) return [];
    const copy = events.slice();
    events.length = 0;
    return copy;
  }

  function dispose() {
    contrails.dispose();
    for (let i = 0; i < missiles.length; i++) {
      missiles[i].ribbon.dispose();
    }
    for (let i = 0; i < bursts.length; i++) {
      bursts[i].sprite.material.dispose();
    }
    scene.remove(combatGroup);
    Object.values(sharedGeos).forEach((g) => {
      if (g && typeof g.dispose === 'function') g.dispose();
    });
    Object.values(mats).forEach((m) => {
      if (m && typeof m.dispose === 'function') m.dispose();
    });
    for (let i = 0; i < ownedTextures.length; i++) {
      ownedTextures[i].dispose();
    }
  }

  // Initialize hero armada right away so first frame of Title looks awesome!
  reset();

  return {
    update,
    reset,
    getHudState,
    getHp: () => hp,
    getMaxHp: () => maxHp,
    getKills: () => kills,
    isLocked: () => lockedTarget !== null,
    fireManualSalvo,
    drainEvents,
    dispose
  };
}
