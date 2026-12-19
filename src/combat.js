import {
  abs,
  clamp,
  color,
  cos,
  float,
  mix,
  oneMinus,
  pow,
  sin,
  smoothstep,
  time as tslTime,
  uv
} from 'three/tsl';

const MAX_SHIPS = 5;
const MAX_FIGHTERS = 5;
const MAX_MISSILES = 16;
const MAX_BOLTS = 28;
const MAX_BURSTS = 24;
const CONTRAIL_POINTS = 18;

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
 * Creates a safe WebGPU/TSL Standard NodeMaterial (with graceful plain fallback for Node checks).
 */
function makeStdMat(THREE, opts) {
  const Ctor = THREE.MeshStandardNodeMaterial || THREE.MeshStandardMaterial;
  return new Ctor(opts);
}

function makeBasicMat(THREE, opts) {
  const Ctor = THREE.MeshBasicNodeMaterial || THREE.MeshBasicMaterial;
  return new Ctor(opts);
}

/**
 * Ensures any BufferGeometry has valid position, normal, and uv attributes (zero TSL.NormalNode warnings).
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
 * Length ~70m, beam ~14.4m, forecastle rising dramatically to y = 7.4m at prow.
 */
function buildDestroyerHullGeometry(THREE) {
  // Stations: [z, halfWidthWaterline, halfWidthDeck, deckY, bottomY]
  const stations = [
    [-36.5, 0.15, 0.45, 7.6, -4.0], // Knife prow tip with dramatic flared bow + deep draft
    [-32.0, 1.4, 2.8, 7.1, -4.6],
    [-25.0, 3.6, 5.1, 6.4, -4.8],
    [-16.0, 5.5, 6.6, 5.5, -4.8],
    [-6.0, 6.6, 7.2, 4.9, -4.8],
    [8.0, 6.8, 7.2, 4.6, -4.8],
    [22.0, 6.3, 6.7, 4.3, -4.6],
    [34.5, 5.4, 5.9, 4.1, -4.0] // Flat transom stern
  ];

  // Cross-section ring: 6 vertices per station going clockwise around port -> keel -> starboard -> deck
  // 0: port deck edge, 1: port waterline, 2: port keel, 3: stbd keel, 4: stbd waterline, 5: stbd deck edge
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
      // Skip deck face here; add flat cap quads separately for crisp normals
      if (j === 5) continue;
      indices.push(a0, a1, b0);
      indices.push(a1, b1, b0);
    }
  }

  // Flat deck cap (port deck edge -> stbd deck edge) with crisp upward normals via duplicated verts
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

  // Transom stern cap (outward +Z)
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
 * Diagonal crimson bow stripe mesh clinging tightly proud (+0.20m) along the flared hull flank.
 * Each corner has exact [xAbs, y, z] matching the interpolated hull flare station.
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
    // Outward starboard (+X)
    geo.setIndex([0, 1, 2, 0, 2, 3]);
  } else {
    // Outward port (-X)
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
    const u = i / segsU; // 0 at bow tip -> 1 sweeping back & out
    const z = -38.0 + u * 34.0;
    const hullX = 0.35 + Math.pow(u, 0.72) * 6.4;
    const flareOut = u * 13.5 + u * u * 4.8;
    const archPeak = Math.sin(u * Math.PI) * 6.6 + (1 - u) * 2.2;

    for (let j = 0; j <= segsV; j++) {
      const v = j / segsV; // 0 at waterline -> 1 outer curling crest lip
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
 * Wide curved V-wake foam plane sitting cleanly above the ocean wave crests (normals +Y upward).
 */
function buildVWakeGeometry(THREE) {
  const segsZ = 16;
  const segsX = 12;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i <= segsZ; i++) {
    const v = i / segsZ; // 0 = bow origin, 1 = far wake tail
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
 * Sculpted swept wing Extrude/Buffer geometry for stylized enemy fighter jets.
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
 * Pure TSL Kelvin V-wake foam material (crisp white outer V-arms + turbulent frothy center trail).
 */
function createVWakeNodeMaterial(THREE) {
  const mat = makeBasicMat(THREE, {
    color: 0xffffff,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  });

  if (THREE.MeshBasicNodeMaterial) {
    const p = uv();
    const xCentered = abs(p.x.sub(0.5)).mul(2.0); // 0 center -> 1 outer edge
    const v = p.y; // 0 bow -> 1 aft tail

    // Sharp outer Kelvin V-wake crest line riding clearly above deep sapphire waves
    const waveWobble = sin(v.mul(22.0).sub(tslTime.mul(6.2)).add(xCentered.mul(5.0))).mul(0.05);
    const armTarget = float(0.64).add(v.mul(0.18)).add(waveWobble);
    const armDist = abs(xCentered.sub(armTarget));
    const outerArm = oneMinus(smoothstep(0.05, 0.28, armDist));

    // Secondary inner frothy chevron wake + crisp hull waterline foam collar
    const innerTarget = float(0.30).add(v.mul(0.14)).sub(waveWobble.mul(0.7));
    const innerDist = abs(xCentered.sub(innerTarget));
    const innerArm = oneMinus(smoothstep(0.04, 0.28, innerDist)).mul(0.75);
    const hullCollar = oneMinus(smoothstep(0.18, 0.72, xCentered))
      .mul(oneMinus(smoothstep(0.30, 0.52, v)))
      .mul(0.95);

    // Center propeller whitewash churn behind stern
    const propWash = oneMinus(smoothstep(0.08, 0.48, xCentered))
      .mul(smoothstep(0.28, 0.44, v))
      .mul(0.88);

    // Animated lacy ripple breakup so foam feels alive over waves
    const rippleA = sin(v.mul(38.0).sub(tslTime.mul(8.8)).add(xCentered.mul(14.0))).mul(0.5).add(0.5);
    const rippleB = cos(v.mul(26.0).sub(tslTime.mul(5.4)).sub(xCentered.mul(18.0))).mul(0.5).add(0.5);
    const froth = mix(float(0.72), float(1.0), rippleA.mul(0.6).add(rippleB.mul(0.4)));

    // Crisp fade-in at bow tip, smooth fade-out aft & beyond outer edges
    const bowFade = smoothstep(0.0, 0.05, v);
    const tailFade = oneMinus(smoothstep(0.52, 0.99, v));
    const edgeClip = oneMinus(smoothstep(0.88, 1.0, xCentered));

    const alpha = clamp(outerArm.add(innerArm).add(hullCollar).add(propWash), 0.0, 1.0)
      .mul(froth)
      .mul(bowFade)
      .mul(tailFade)
      .mul(edgeClip)
      .mul(0.98);

    // Bright icy-aqua tint transitioning to pure sunlit white crests
    const aquaTint = color(0xbef6ff);
    const whiteCrest = color(0xffffff);
    mat.colorNode = mix(aquaTint, whiteCrest, smoothstep(0.12, 0.62, outerArm.add(hullCollar).add(propWash)));
    mat.opacityNode = alpha;
  }

  return mat;
}

/**
 * Pure TSL dynamic surging white bow-spray plume material.
 */
function createBowSprayNodeMaterial(THREE) {
  const mat = makeBasicMat(THREE, {
    color: 0xffffff,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  });

  if (THREE.MeshBasicNodeMaterial) {
    const p = uv();
    const u = p.x; // 0 bow tip -> 1 aft shoulder
    const v = p.y; // 0 waterline -> 1 spray crest

    const burstA = sin(u.mul(18.0).sub(tslTime.mul(9.5)).add(v.mul(8.0))).mul(0.5).add(0.5);
    const burstB = cos(u.mul(28.0).sub(tslTime.mul(12.0)).sub(v.mul(11.0))).mul(0.5).add(0.5);
    const foam = burstA.mul(0.55).add(burstB.mul(0.45));

    const edgeU = smoothstep(0.0, 0.10, u).mul(oneMinus(smoothstep(0.68, 1.0, u)));
    const edgeV = smoothstep(0.0, 0.12, v).mul(oneMinus(smoothstep(0.66, 0.99, v)));
    const alpha = clamp(edgeU.mul(edgeV).mul(foam.mul(0.85).add(0.52)), 0.0, 1.0);

    mat.colorNode = mix(color(0xe4fbff), color(0xffffff), smoothstep(0.16, 0.62, v));
    mat.opacityNode = alpha;
  }

  return mat;
}

/**
 * Pure TSL glowing flame plume material (enemy fighter afterburners + homing missile exhaust).
 */
function createFlameNodeMaterial(THREE, innerHex, outerHex) {
  const mat = makeBasicMat(THREE, {
    color: outerHex,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide
  });

  if (THREE.MeshBasicNodeMaterial) {
    const p = uv();
    const flicker = sin(tslTime.mul(38.0).add(p.y.mul(16.0))).mul(0.14).add(0.86);
    const core = pow(oneMinus(clamp(p.y, 0.0, 1.0)), float(1.45));
    mat.colorNode = mix(color(outerHex), color(innerHex), clamp(core.mul(1.35), 0.0, 1.0));
    mat.opacityNode = clamp(core.mul(flicker).mul(1.15), 0.0, 1.0);
  }

  return mat;
}

/**
 * Pure TSL white curved contrail ribbon material.
 */
function createContrailNodeMaterial(THREE) {
  const mat = makeBasicMat(THREE, {
    color: 0xffffff,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  });

  if (THREE.MeshBasicNodeMaterial) {
    const p = uv();
    const crossFade = oneMinus(abs(p.x.sub(0.5)).mul(2.0));
    const softEdge = pow(clamp(crossFade, 0.0, 1.0), float(1.75));
    const lengthFade = oneMinus(smoothstep(0.08, 0.96, p.y)).mul(smoothstep(0.0, 0.08, p.y));
    mat.colorNode = mix(color(0xd8efff), color(0xffffff), smoothstep(0.2, 0.88, softEdge));
    mat.opacityNode = softEdge.mul(lengthFade).mul(0.56);
  }

  return mat;
}

/**
 * Builds a complete stylized battleship-grey naval destroyer with red diagonal bow stripe,
 * twin rotating gun turrets, multi-tier bridge superstructure, tall lattice radar mast,
 * stern helipad, dynamic bow spray, and trailing white Kelvin V-wake!
 */
function buildDestroyerRig(THREE, mats, sharedGeos, id) {
  const root = new THREE.Group();
  root.name = `enemy_destroyer_${id}`;

  const bodyTilt = new THREE.Group();
  root.add(bodyTilt);

  // Main sculpted flared hull
  const hull = new THREE.Mesh(sharedGeos.shipHull, mats.hull);
  bodyTilt.add(hull);

  // Dark waterline boot-top trim flanking the hull
  const wlPort = new THREE.Mesh(sharedGeos.waterlinePort, mats.waterline);
  const wlStbd = new THREE.Mesh(sharedGeos.waterlineStbd, mats.waterline);
  bodyTilt.add(wlPort, wlStbd);

  // BOLD crimson-red diagonal bow stripes (iconic reference-image warship livery!)
  const bowStripeP = new THREE.Mesh(sharedGeos.bowStripePort, mats.stripeRed);
  const bowStripeS = new THREE.Mesh(sharedGeos.bowStripeStbd, mats.stripeRed);
  const aftStripeP = new THREE.Mesh(sharedGeos.aftStripePort, mats.stripeRed);
  const aftStripeS = new THREE.Mesh(sharedGeos.aftStripeStbd, mats.stripeRed);
  bodyTilt.add(bowStripeP, bowStripeS, aftStripeP, aftStripeS);

  // Main dark slate deck plates + raised forecastle deck step
  const deckFore = new THREE.Mesh(sharedGeos.deckFore, mats.deck);
  deckFore.position.set(0, 5.55, -18.5);
  deckFore.rotation.x = 0.085;
  bodyTilt.add(deckFore);

  const deckMid = new THREE.Mesh(sharedGeos.deckMid, mats.deck);
  deckMid.position.set(0, 4.65, 11.0);
  bodyTilt.add(deckMid);

  // Helipad markings on stern deck
  const heliRing = new THREE.Mesh(sharedGeos.heliRing, mats.helipadWhite);
  heliRing.position.set(0, 4.78, 25.5);
  heliRing.rotation.x = -Math.PI / 2;
  bodyTilt.add(heliRing);

  // Multi-tier bridge superstructure
  const deckhouse = new THREE.Mesh(sharedGeos.deckhouse, mats.hullUpper);
  deckhouse.position.set(0, 6.75, 1.0);
  bodyTilt.add(deckhouse);

  const hangar = new THREE.Mesh(sharedGeos.hangar, mats.hullUpper);
  hangar.position.set(0, 6.5, 12.2);
  bodyTilt.add(hangar);

  const hangarDoor = new THREE.Mesh(sharedGeos.hangarDoor, mats.waterline);
  hangarDoor.position.set(0, 6.1, 16.32);
  bodyTilt.add(hangarDoor);

  const bridgeBase = new THREE.Mesh(sharedGeos.bridgeBase, mats.hullUpper);
  bridgeBase.position.set(0, 9.75, -6.5);
  bodyTilt.add(bridgeBase);

  const pilotHouse = new THREE.Mesh(sharedGeos.pilotHouse, mats.hullUpper);
  pilotHouse.position.set(0, 12.35, -7.2);
  bodyTilt.add(pilotHouse);

  // Bridge wraparound dark sapphire glass windows
  const bridgeWinF = new THREE.Mesh(sharedGeos.bridgeWinFront, mats.window);
  bridgeWinF.position.set(0, 12.45, -10.55);
  bodyTilt.add(bridgeWinF);

  const bridgeWinP = new THREE.Mesh(sharedGeos.bridgeWinSide, mats.window);
  bridgeWinP.position.set(-4.35, 12.45, -7.4);
  bodyTilt.add(bridgeWinP);

  const bridgeWinS = new THREE.Mesh(sharedGeos.bridgeWinSide, mats.window);
  bridgeWinS.position.set(4.35, 12.45, -7.4);
  bodyTilt.add(bridgeWinS);

  // Bridge roof wing nav lights (port red / stbd green)
  const navPort = new THREE.Mesh(sharedGeos.navBulb, mats.beaconRed);
  navPort.position.set(-5.6, 13.0, -7.2);
  const navStbd = new THREE.Mesh(sharedGeos.navBulb, mats.beaconGreen);
  navStbd.position.set(5.6, 13.0, -7.2);
  bodyTilt.add(navPort, navStbd);

  // Angled naval smokestack funnel with charcoal exhaust cap
  const funnel = new THREE.Mesh(sharedGeos.funnel, mats.hullUpper);
  funnel.position.set(0, 11.4, 3.8);
  funnel.rotation.x = 0.14;
  bodyTilt.add(funnel);

  const funnelCap = new THREE.Mesh(sharedGeos.funnelCap, mats.gunMetal);
  funnelCap.position.set(0, 14.3, 4.2);
  funnelCap.rotation.x = 0.14;
  bodyTilt.add(funnelCap);

  // Compact naval lattice radar mast (strictly <= 15.7m world Y so jet sweeps cleanly overhead!)
  const mastGroup = new THREE.Group();
  mastGroup.position.set(0, 12.05, -4.5);
  bodyTilt.add(mastGroup);

  const mastSpine = new THREE.Mesh(sharedGeos.mastSpine, mats.gunMetal);
  mastSpine.scale.set(1.0, 0.36, 1.0);
  mastSpine.position.set(0, 1.95, 0);
  mastGroup.add(mastSpine);

  const strutOffsets = [
    [-1.4, -1.2],
    [1.4, -1.2],
    [-1.4, 1.2],
    [1.4, 1.2]
  ];
  for (let i = 0; i < 4; i++) {
    const [sx, sz] = strutOffsets[i];
    const leg = new THREE.Mesh(sharedGeos.mastLeg, mats.gunMetal);
    leg.scale.set(1.0, 0.36, 1.0);
    leg.position.set(sx * 0.52, 1.55, sz * 0.52);
    leg.rotation.z = sx > 0 ? 0.18 : -0.18;
    leg.rotation.x = sz > 0 ? -0.15 : 0.15;
    mastGroup.add(leg);
  }

  const yardLow = new THREE.Mesh(sharedGeos.yardarmLow, mats.hullUpper);
  yardLow.position.set(0, 2.05, 0);
  mastGroup.add(yardLow);

  const yardHigh = new THREE.Mesh(sharedGeos.yardarmHigh, mats.hullUpper);
  yardHigh.position.set(0, 3.05, 0);
  mastGroup.add(yardHigh);

  // Spinning radar scanner bar
  const radarSpinner = new THREE.Group();
  radarSpinner.position.set(0, 3.55, 0);
  const radarBar = new THREE.Mesh(sharedGeos.radarBar, mats.helipadWhite);
  radarSpinner.add(radarBar);
  mastGroup.add(radarSpinner);

  // White radome sphere & mast tip red beacon (spherical, max world Y <= 15.6m!)
  const radome = new THREE.Mesh(sharedGeos.radome, mats.helipadWhite);
  radome.position.set(0, 1.15, 3.2);
  mastGroup.add(radome);

  const mastBeacon = new THREE.Mesh(sharedGeos.navBulb, mats.beaconRed);
  mastBeacon.scale.setScalar(1.25);
  mastBeacon.position.set(0, 4.05, 0);
  mastGroup.add(mastBeacon);

  // Front twin gun turret (aims toward approaching jet!)
  function buildTurret(zPos, yPos) {
    const tGroup = new THREE.Group();
    tGroup.position.set(0, yPos, zPos);

    const housing = new THREE.Mesh(sharedGeos.turretHousing, mats.hullUpper);
    tGroup.add(housing);

    const barrelGroup = new THREE.Group();
    barrelGroup.position.set(0, 0.55, -1.6);
    barrelGroup.rotation.x = 0.24; // Elevated aggressively
    const bLeft = new THREE.Mesh(sharedGeos.gunBarrel, mats.gunMetal);
    bLeft.rotation.x = Math.PI / 2;
    bLeft.position.set(-0.72, 0, -4.4);
    const bRight = new THREE.Mesh(sharedGeos.gunBarrel, mats.gunMetal);
    bRight.rotation.x = Math.PI / 2;
    bRight.position.set(0.72, 0, -4.4);
    barrelGroup.add(bLeft, bRight);
    tGroup.add(barrelGroup);

    const muzzleTip = new THREE.Object3D();
    muzzleTip.position.set(0, 0, -8.8);
    barrelGroup.add(muzzleTip);

    bodyTilt.add(tGroup);
    return { tGroup, barrelGroup, muzzleTip };
  }

  const foreTurret = buildTurret(-19.5, 6.2);
  const aftTurret = buildTurret(19.0, 5.2);
  aftTurret.tGroup.rotation.y = Math.PI;

  // Dynamic white bow spray wings + wide trailing V-wake foam across waves!
  const bowSprayPort = new THREE.Mesh(sharedGeos.bowSprayPort, mats.bowSpray);
  const bowSprayStbd = new THREE.Mesh(sharedGeos.bowSprayStbd, mats.bowSpray);
  bowSprayPort.renderOrder = 4;
  bowSprayStbd.renderOrder = 4;
  root.add(bowSprayPort, bowSprayStbd);

  const vWake = new THREE.Mesh(sharedGeos.vWake, mats.vWake);
  vWake.renderOrder = 3;
  root.add(vWake);

  // Persistent fiery deck-hit flame (visible after taking damage, just like right destroyer in ref!)
  const deckFire = new THREE.Sprite(mats.fireSprite);
  deckFire.position.set(0, 8.8, -14.5);
  deckFire.scale.set(16, 16, 1);
  deckFire.visible = false;
  bodyTilt.add(deckFire);

  return {
    root,
    bodyTilt,
    radarSpinner,
    foreTurret,
    aftTurret,
    bowSprayPort,
    bowSprayStbd,
    vWake,
    deckFire
  };
}

/**
 * Builds a sleek stylized grey-white & crimson enemy fighter jet with twin glowing afterburners.
 */
function buildEnemyFighterRig(THREE, mats, sharedGeos, id) {
  const root = new THREE.Group();
  root.name = `enemy_fighter_${id}`;

  const fuselage = new THREE.Mesh(sharedGeos.fighterFuselage, mats.fighterBody);
  fuselage.rotation.x = Math.PI / 2;
  root.add(fuselage);

  const nose = new THREE.Mesh(sharedGeos.fighterNose, mats.fighterRed);
  nose.rotation.x = -Math.PI / 2;
  nose.position.set(0, 0, -6.7);
  root.add(nose);

  const spine = new THREE.Mesh(sharedGeos.fighterSpine, mats.fighterTrim);
  spine.position.set(0, 0.72, 0.2);
  root.add(spine);

  const canopy = new THREE.Mesh(sharedGeos.fighterCanopy, mats.window);
  canopy.scale.set(0.85, 0.72, 2.25);
  canopy.position.set(0, 0.92, -2.5);
  root.add(canopy);

  // Swept main wings with bold red wingtips
  const wingL = new THREE.Mesh(sharedGeos.fighterWingL, mats.fighterBody);
  wingL.position.set(-0.9, -0.05, 0.9);
  root.add(wingL);
  const wingR = new THREE.Mesh(sharedGeos.fighterWingR, mats.fighterBody);
  wingR.position.set(0.9, -0.05, 0.9);
  root.add(wingR);

  const tipL = new THREE.Mesh(sharedGeos.fighterWingTip, mats.fighterRed);
  tipL.position.set(-6.4, -0.02, 4.1);
  tipL.rotation.y = 0.42;
  root.add(tipL);
  const tipR = new THREE.Mesh(sharedGeos.fighterWingTip, mats.fighterRed);
  tipR.position.set(6.4, -0.02, 4.1);
  tipR.rotation.y = -0.42;
  root.add(tipR);

  // Horizontal stabilators
  const stabL = new THREE.Mesh(sharedGeos.fighterStabL, mats.fighterBody);
  stabL.position.set(-1.1, -0.05, 5.2);
  root.add(stabL);
  const stabR = new THREE.Mesh(sharedGeos.fighterStabR, mats.fighterBody);
  stabR.position.set(1.1, -0.05, 5.2);
  root.add(stabR);

  // Canted twin vertical stabilizer fins with crimson accents
  const finL = new THREE.Mesh(sharedGeos.fighterFin, mats.fighterRed);
  finL.position.set(-1.55, 1.35, 5.0);
  finL.rotation.z = 0.34;
  root.add(finL);
  const finR = new THREE.Mesh(sharedGeos.fighterFin, mats.fighterRed);
  finR.position.set(1.55, 1.35, 5.0);
  finR.rotation.z = -0.34;
  root.add(finR);

  // Twin side air intakes
  const intakeL = new THREE.Mesh(sharedGeos.fighterIntake, mats.fighterTrim);
  intakeL.position.set(-1.32, -0.25, -1.6);
  const intakeR = new THREE.Mesh(sharedGeos.fighterIntake, mats.fighterTrim);
  intakeR.position.set(1.32, -0.25, -1.6);
  root.add(intakeL, intakeR);

  // Twin glowing orange afterburner cones
  const abL = new THREE.Mesh(sharedGeos.fighterAfterburner, mats.enemyFlame);
  abL.rotation.x = Math.PI / 2;
  abL.position.set(-0.62, 0.0, 9.2);
  const abR = new THREE.Mesh(sharedGeos.fighterAfterburner, mats.enemyFlame);
  abR.rotation.x = Math.PI / 2;
  abR.position.set(0.62, 0.0, 9.2);
  root.add(abL, abR);

  const glowL = new THREE.Sprite(mats.fireSprite);
  glowL.scale.set(3.4, 3.4, 1);
  glowL.position.set(-0.62, 0, 6.9);
  const glowR = new THREE.Sprite(mats.fireSprite);
  glowR.scale.set(3.4, 3.4, 1);
  glowR.position.set(0.62, 0, 6.9);
  root.add(glowL, glowR);

  return { root, abL, abR, glowL, glowR };
}

/**
 * Dynamic world-space contrail ribbon updated every frame behind each enemy fighter wingtip.
 */
function createContrailRibbon(THREE, scene, mat) {
  const n = CONTRAIL_POINTS;
  const positions = new Float32Array(n * 2 * 3);
  const normals = new Float32Array(n * 2 * 3);
  const uvs = new Float32Array(n * 2 * 2);
  const indices = [];

  for (let i = 0; i < n; i++) {
    const v = i / (n - 1);
    uvs[i * 4 + 0] = 0;
    uvs[i * 4 + 1] = v;
    uvs[i * 4 + 2] = 1;
    uvs[i * 4 + 3] = v;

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
  posAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.visible = false;
  scene.add(mesh);

  const history = [];
  for (let i = 0; i < n; i++) {
    history.push({ x: 0, y: 0, z: 0 });
  }

  let initialized = false;

  function resetAt(x, y, z, backX, backY, backZ) {
    for (let i = 0; i < n; i++) {
      history[i].x = x + backX * i * 5.5;
      history[i].y = y + backY * i * 5.5;
      history[i].z = z + backZ * i * 5.5;
    }
    initialized = true;
    mesh.visible = true;
  }

  function push(x, y, z, rightX, rightY, rightZ, halfWidth = 0.34) {
    if (!initialized) {
      resetAt(x, y, z, 0, 0, 1);
    }
    for (let i = n - 1; i > 0; i--) {
      history[i].x = history[i - 1].x;
      history[i].y = history[i - 1].y;
      history[i].z = history[i - 1].z;
    }
    history[0].x = x;
    history[0].y = y;
    history[0].z = z;

    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const w = halfWidth * (0.55 + t * 1.45);
      const px = history[i].x;
      const py = history[i].y;
      const pz = history[i].z;

      const idx = i * 6;
      positions[idx + 0] = px - rightX * w;
      positions[idx + 1] = py - rightY * w;
      positions[idx + 2] = pz - rightZ * w;
      positions[idx + 3] = px + rightX * w;
      positions[idx + 4] = py + rightY * w;
      positions[idx + 5] = pz + rightZ * w;
    }
    posAttr.needsUpdate = true;
    mesh.visible = true;
  }

  function hide() {
    mesh.visible = false;
    initialized = false;
  }

  function dispose() {
    scene.remove(mesh);
    geo.dispose();
  }

  return { resetAt, push, hide, dispose };
}

/**
 * Builds the combat subsystem: pooled naval destroyers, banking enemy fighters,
 * auto-lock crosshair targeting, curving homing missiles w/ thick white smoke plumes,
 * and readable enemy flak/tracer counter-fire!
 */
export function createCombat(THREE, scene, textures = {}, track, config = {}) {
  const worldCfg = config.WORLD || config;
  const baseSpeed = worldCfg.BASE_SPEED || 900;
  const baseHalfWidth = worldCfg.BASE_HALF_WIDTH || 195;

  const combatGroup = new THREE.Group();
  combatGroup.name = 'combat_system';
  scene.add(combatGroup);

  const softTex = textures.softParticle || makeFallbackSoftTex(THREE);
  const ownedTextures = [];
  if (!textures.softParticle && softTex) ownedTextures.push(softTex);

  // Materials (pure Three.js WebGPU / TSL NodeMaterials!)
  const mats = {
    hull: makeStdMat(THREE, {
      color: textures.warshipHullMap ? 0xb4c2ce : 0x8295a6,
      map: textures.warshipHullMap || null,
      roughness: 0.50,
      metalness: 0.30
    }),
    hullUpper: makeStdMat(THREE, {
      color: 0xaabbc9,
      roughness: 0.46,
      metalness: 0.22
    }),
    deck: makeStdMat(THREE, {
      color: 0x455362,
      roughness: 0.72,
      metalness: 0.20
    }),
    waterline: makeStdMat(THREE, {
      color: 0x1d2938,
      roughness: 0.44,
      metalness: 0.38
    }),
    stripeRed: makeStdMat(THREE, {
      color: 0xe22c29,
      emissive: 0x330505,
      emissiveIntensity: 0.65,
      roughness: 0.42,
      metalness: 0.16,
      side: THREE.DoubleSide
    }),
    window: makeStdMat(THREE, {
      color: 0x0b1c30,
      roughness: 0.08,
      metalness: 0.88
    }),
    gunMetal: makeStdMat(THREE, {
      color: 0x2b343e,
      roughness: 0.38,
      metalness: 0.78
    }),
    helipadWhite: makeBasicMat(THREE, {
      color: 0xf1f6fa,
      side: THREE.DoubleSide
    }),
    beaconRed: makeBasicMat(THREE, { color: 0xff3b2f }),
    beaconGreen: makeBasicMat(THREE, { color: 0x36e66d }),
    vWake: createVWakeNodeMaterial(THREE),
    bowSpray: createBowSprayNodeMaterial(THREE),
    fighterBody: makeStdMat(THREE, {
      color: 0xe1e8ef,
      roughness: 0.34,
      metalness: 0.44
    }),
    fighterTrim: makeStdMat(THREE, {
      color: 0x333f4d,
      roughness: 0.48,
      metalness: 0.48
    }),
    fighterRed: makeStdMat(THREE, {
      color: 0xe5302a,
      emissive: 0x260505,
      emissiveIntensity: 0.5,
      roughness: 0.36,
      metalness: 0.22
    }),
    enemyFlame: createFlameNodeMaterial(THREE, 0xfff5c0, 0xff6208),
    missileBody: makeStdMat(THREE, {
      color: 0xf4f7fb,
      emissive: 0x22262c,
      roughness: 0.28,
      metalness: 0.35
    }),
    missileRed: makeStdMat(THREE, {
      color: 0xf02b24,
      emissive: 0x550806,
      roughness: 0.32,
      metalness: 0.22
    }),
    missileGold: makeStdMat(THREE, {
      color: 0xffc82e,
      emissive: 0x442a00,
      roughness: 0.28,
      metalness: 0.55
    }),
    missileFlame: createFlameNodeMaterial(THREE, 0xffffff, 0xff7a12),
    boltCore: makeBasicMat(THREE, {
      color: 0xfff7bf,
      transparent: true,
      opacity: 0.98
    }),
    boltGlow: makeBasicMat(THREE, {
      color: 0xff7a18,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    }),
    contrail: createContrailNodeMaterial(THREE),
    fireSprite: new (THREE.SpriteNodeMaterial || THREE.SpriteMaterial)({
      map: softTex,
      color: 0xff9426,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    }),
    flareSprite: new (THREE.SpriteNodeMaterial || THREE.SpriteMaterial)({
      map: softTex,
      color: 0xffc45e,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    })
  };

  // Exact hull surface interpolator matching buildDestroyerHullGeometry stations
  const hullStations = [
    [-36.5, 0.15, 0.45, 7.6, -1.6],
    [-32.0, 1.4, 2.8, 7.1, -2.0],
    [-25.0, 3.6, 5.1, 6.4, -2.2],
    [-16.0, 5.5, 6.6, 5.5, -2.2],
    [-6.0, 6.6, 7.2, 4.9, -2.2],
    [8.0, 6.8, 7.2, 4.6, -2.2],
    [22.0, 6.3, 6.7, 4.3, -2.0],
    [34.5, 5.4, 5.9, 4.1, -1.6]
  ];
  function hullFlankPt(z, y, proud = 0.22) {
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
  function buildWaterlineBandGeometry(side) {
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

  // Shared geometries (all strictly carry position, normal, uv!)
  const sharedGeos = {
    shipHull: buildDestroyerHullGeometry(THREE),
    waterlinePort: buildWaterlineBandGeometry(-1),
    waterlineStbd: buildWaterlineBandGeometry(1),
    // Bold crimson diagonal bow stripe hugging the flared warship prow!
    bowStripePort: buildHullStripeGeometry(
      THREE,
      -1,
      hullFlankPt(-25.8, 5.95, 0.24),
      hullFlankPt(-20.6, 5.55, 0.24),
      hullFlankPt(-31.2, 0.55, 0.24),
      hullFlankPt(-26.2, 0.55, 0.24)
    ),
    bowStripeStbd: buildHullStripeGeometry(
      THREE,
      1,
      hullFlankPt(-25.8, 5.95, 0.24),
      hullFlankPt(-20.6, 5.55, 0.24),
      hullFlankPt(-31.2, 0.55, 0.24),
      hullFlankPt(-26.2, 0.55, 0.24)
    ),
    aftStripePort: buildHullStripeGeometry(
      THREE,
      -1,
      hullFlankPt(10.5, 4.35, 0.24),
      hullFlankPt(15.2, 4.25, 0.24),
      hullFlankPt(7.2, 0.55, 0.24),
      hullFlankPt(11.8, 0.55, 0.24)
    ),
    aftStripeStbd: buildHullStripeGeometry(
      THREE,
      1,
      hullFlankPt(10.5, 4.35, 0.24),
      hullFlankPt(15.2, 4.25, 0.24),
      hullFlankPt(7.2, 0.55, 0.24),
      hullFlankPt(11.8, 0.55, 0.24)
    ),
    deckFore: ensureNormalsAndUv(THREE, new THREE.BoxGeometry(9.6, 0.5, 22.0)),
    deckMid: ensureNormalsAndUv(THREE, new THREE.BoxGeometry(12.2, 0.5, 44.0)),
    heliRing: ensureNormalsAndUv(THREE, new THREE.RingGeometry(3.4, 4.4, 24)),
    deckhouse: ensureNormalsAndUv(THREE, new THREE.BoxGeometry(9.6, 3.8, 22.0)),
    hangar: ensureNormalsAndUv(THREE, new THREE.BoxGeometry(8.8, 3.6, 8.6)),
    hangarDoor: ensureNormalsAndUv(THREE, new THREE.BoxGeometry(5.2, 2.7, 0.4)),
    bridgeBase: ensureNormalsAndUv(THREE, new THREE.BoxGeometry(8.2, 3.4, 9.2)),
    pilotHouse: ensureNormalsAndUv(THREE, new THREE.BoxGeometry(9.4, 2.3, 6.8)),
    bridgeWinFront: ensureNormalsAndUv(THREE, new THREE.BoxGeometry(7.9, 1.05, 0.35)),
    bridgeWinSide: ensureNormalsAndUv(THREE, new THREE.BoxGeometry(0.35, 1.05, 4.8)),
    navBulb: ensureNormalsAndUv(THREE, new THREE.SphereGeometry(0.45, 8, 8)),
    funnel: ensureNormalsAndUv(THREE, new THREE.BoxGeometry(4.4, 5.4, 6.4)),
    funnelCap: ensureNormalsAndUv(THREE, new THREE.BoxGeometry(4.7, 1.1, 6.7)),
    mastSpine: ensureNormalsAndUv(THREE, new THREE.CylinderGeometry(0.38, 0.85, 10.8, 8)),
    mastLeg: ensureNormalsAndUv(THREE, new THREE.CylinderGeometry(0.18, 0.24, 9.2, 6)),
    yardarmLow: ensureNormalsAndUv(THREE, new THREE.BoxGeometry(8.2, 0.35, 0.45)),
    yardarmHigh: ensureNormalsAndUv(THREE, new THREE.BoxGeometry(5.4, 0.32, 0.4)),
    radarBar: ensureNormalsAndUv(THREE, new THREE.BoxGeometry(5.2, 0.55, 0.85)),
    radome: ensureNormalsAndUv(THREE, new THREE.SphereGeometry(1.5, 12, 10)),
    turretHousing: ensureNormalsAndUv(THREE, new THREE.BoxGeometry(4.4, 2.4, 4.8)),
    gunBarrel: ensureNormalsAndUv(THREE, new THREE.CylinderGeometry(0.24, 0.34, 8.8, 8)),
    bowSprayPort: buildBowSprayWingGeometry(THREE, -1),
    bowSprayStbd: buildBowSprayWingGeometry(THREE, 1),
    vWake: buildVWakeGeometry(THREE),

    // Enemy fighter jet geometries
    fighterFuselage: ensureNormalsAndUv(THREE, new THREE.CylinderGeometry(0.75, 1.18, 12.2, 12)),
    fighterNose: ensureNormalsAndUv(THREE, new THREE.ConeGeometry(0.76, 3.6, 12)),
    fighterSpine: ensureNormalsAndUv(THREE, new THREE.BoxGeometry(1.25, 0.72, 7.6)),
    fighterCanopy: ensureNormalsAndUv(THREE, new THREE.SphereGeometry(0.88, 14, 10)),
    fighterWingL: buildSweptWingGeometry(THREE, -1, 4.8, 1.7, 6.1, 3.1, 0.26),
    fighterWingR: buildSweptWingGeometry(THREE, 1, 4.8, 1.7, 6.1, 3.1, 0.26),
    fighterWingTip: ensureNormalsAndUv(THREE, new THREE.BoxGeometry(1.2, 0.32, 2.2)),
    fighterStabL: buildSweptWingGeometry(THREE, -1, 2.4, 0.9, 2.9, 1.35, 0.18),
    fighterStabR: buildSweptWingGeometry(THREE, 1, 2.4, 0.9, 2.9, 1.35, 0.18),
    fighterFin: ensureNormalsAndUv(THREE, new THREE.BoxGeometry(0.26, 2.65, 2.4)),
    fighterIntake: ensureNormalsAndUv(THREE, new THREE.BoxGeometry(0.85, 0.92, 4.2)),
    fighterAfterburner: ensureNormalsAndUv(THREE, new THREE.ConeGeometry(0.68, 5.8, 10)),

    // Player homing missile geometry
    missileBody: ensureNormalsAndUv(THREE, new THREE.CylinderGeometry(0.32, 0.38, 4.0, 10)),
    missileNose: ensureNormalsAndUv(THREE, new THREE.ConeGeometry(0.33, 1.25, 10)),
    missileCollar: ensureNormalsAndUv(THREE, new THREE.CylinderGeometry(0.39, 0.39, 0.42, 10)),
    missileFin: ensureNormalsAndUv(THREE, new THREE.BoxGeometry(1.45, 0.08, 0.85)),
    missileFlame: ensureNormalsAndUv(THREE, new THREE.ConeGeometry(0.55, 6.4, 8)),

    // Enemy flak/tracer bolt geometry
    boltCore: ensureNormalsAndUv(THREE, new THREE.CylinderGeometry(0.45, 0.45, 12.0, 8)),
    boltGlow: ensureNormalsAndUv(THREE, new THREE.CylinderGeometry(1.55, 1.55, 16.5, 8))
  };

  // Build Destroyer Pool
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

  // Build Enemy Fighter Pool
  const fighters = [];
  for (let i = 0; i < MAX_FIGHTERS; i++) {
    const rig = buildEnemyFighterRig(THREE, mats, sharedGeos, i);
    combatGroup.add(rig.root);
    const trailL = createContrailRibbon(THREE, scene, mats.contrail);
    const trailR = createContrailRibbon(THREE, scene, mats.contrail);
    fighters.push({
      id: nextEnemyId++,
      kind: 'fighter',
      rig,
      trailL,
      trailR,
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

  // Build Player Homing Missile Pool
  const missiles = [];
  for (let i = 0; i < MAX_MISSILES; i++) {
    const grp = new THREE.Group();
    grp.visible = false;

    const body = new THREE.Mesh(sharedGeos.missileBody, mats.missileBody);
    body.rotation.x = Math.PI / 2;
    grp.add(body);

    const nose = new THREE.Mesh(sharedGeos.missileNose, mats.missileRed);
    nose.rotation.x = -Math.PI / 2;
    nose.position.set(0, 0, -2.55);
    grp.add(nose);

    const collar = new THREE.Mesh(sharedGeos.missileCollar, mats.missileGold);
    collar.rotation.x = Math.PI / 2;
    collar.position.set(0, 0, -1.2);
    grp.add(collar);

    const finH = new THREE.Mesh(sharedGeos.missileFin, mats.missileRed);
    finH.position.set(0, 0, 1.5);
    const finV = new THREE.Mesh(sharedGeos.missileFin, mats.missileRed);
    finV.rotation.z = Math.PI / 2;
    finV.position.set(0, 0, 1.5);
    grp.add(finH, finV);

    const flame = new THREE.Mesh(sharedGeos.missileFlame, mats.missileFlame);
    flame.rotation.x = Math.PI / 2;
    flame.position.set(0, 0, 5.1);
    grp.add(flame);

    const flare = new THREE.Sprite(mats.flareSprite);
    flare.scale.set(6.2, 6.2, 1);
    flare.position.set(0, 0, 2.3);
    grp.add(flare);

    combatGroup.add(grp);
    missiles.push({
      mesh: grp,
      active: false,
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
      launchSide: 1,
      smokeAccum: 0
    });
  }

  // Build Enemy Flak/Tracer Bolt Pool
  const bolts = [];
  for (let i = 0; i < MAX_BOLTS; i++) {
    const grp = new THREE.Group();
    grp.visible = false;
    const core = new THREE.Mesh(sharedGeos.boltCore, mats.boltCore);
    core.rotation.x = Math.PI / 2;
    const glow = new THREE.Mesh(sharedGeos.boltGlow, mats.boltGlow);
    glow.rotation.x = Math.PI / 2;
    grp.add(glow, core);
    combatGroup.add(grp);

    bolts.push({
      mesh: grp,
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

  // Lightweight Built-In Impact/Muzzle Burst Pool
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

  // Scratch vectors & track sample (zero GC in update loop!)
  const sampleScratch = {};
  const tmpVec = new THREE.Vector3();
  const tmpVecB = new THREE.Vector3();
  const tmpRight = new THREE.Vector3();
  const tmpFwd = new THREE.Vector3();
  const tmpCamDir = new THREE.Vector3();
  const tmpHardpoint = new THREE.Vector3();
  const tmpLookTarget = new THREE.Vector3();
  const tmpWingL = new THREE.Vector3();
  const tmpWingR = new THREE.Vector3();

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

    // Seed curving contrails trailing naturally behind both wings!
    const bx = -sampleScratch.tx;
    const bz = -sampleScratch.tz;
    f.trailL.resetAt(
      f.worldX - sampleScratch.rx * 6.4,
      f.worldY,
      f.worldZ - sampleScratch.rz * 6.4,
      bx,
      0.015,
      bz
    );
    f.trailR.resetAt(
      f.worldX + sampleScratch.rx * 6.4,
      f.worldY,
      f.worldZ + sampleScratch.rz * 6.4,
      bx,
      0.015,
      bz
    );
  }

  /**
   * Iconic hero formation matching the reference image right from frame 1 (both Title and Play!).
   */
  function spawnHeroFormation(startS = 0) {
    const s = Math.max(0, startS);
    // Destroyers: Center-left hero bow-on (-28m clear of centerline!) + right broadside 3/4 cleanly separated!
    placeShipAt(ships[0], s + 430, -28, Math.PI + 0.36, 3);
    placeShipAt(ships[1], s + 545, 148, Math.PI - 0.68, 3);
    placeShipAt(ships[2], s + 980, -134, Math.PI + 0.52, 2);
    placeShipAt(ships[3], s + 1520, 68, Math.PI - 0.44, 3);
    placeShipAt(ships[4], s + 2080, -62, Math.PI + 0.46, 2);

    // Fighters: High left-center & high right banking arcs well clear of top-left HP bar corner!
    placeFighterAt(fighters[0], s + 430, -72, 54, 30, 1);
    fighters[0].bank = -0.36;
    placeFighterAt(fighters[1], s + 560, 128, 52, 32, 1);
    fighters[1].bank = 0.34;
    placeFighterAt(fighters[2], s + 1020, -28, 38, 46, 2);
    placeFighterAt(fighters[3], s + 1480, 84, 58, 42, 1);
    placeFighterAt(fighters[4], s + 1960, -88, 44, 48, 1);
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
    autoFireTimer = 0.28; // Guarantees glorious first curving missile within 1s of pressing Play!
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
      missiles[i].mesh.visible = false;
    }
    for (let i = 0; i < bolts.length; i++) {
      bolts[i].active = false;
      bolts[i].mesh.visible = false;
    }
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

  function launchMissile(jet, target, side) {
    let m = null;
    for (let i = 0; i < missiles.length; i++) {
      if (!missiles[i].active) {
        m = missiles[i];
        break;
      }
    }
    if (!m) return false;

    getJetLaunchPoint(jet, side, tmpHardpoint);

    // Track forward direction at jet location
    track.sample(lastPlayerS, sampleScratch);
    const fx = sampleScratch.tx;
    const fz = sampleScratch.tz;
    const rx = sampleScratch.rx;
    const rz = sampleScratch.rz;

    m.active = true;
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
    m.smokeAccum = 0;
    m.speed = lastJetSpeed + 1080;

    // Dramatic wide outward-and-down swoop before homing curves tightly into the target!
    const lateralKick = side * randomRange(155, 225);
    m.vx = fx * (lastJetSpeed + 260) + rx * lateralKick;
    m.vy = randomRange(-55, -25);
    m.vz = fz * (lastJetSpeed + 260) + rz * lateralKick;

    m.mesh.position.set(m.x, m.y, m.z);
    tmpLookTarget.set(m.x - m.vx, m.y - m.vy, m.z - m.vz);
    m.mesh.lookAt(tmpLookTarget);
    m.mesh.visible = true;

    // Cycle wing-mounted visual missiles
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
        b.mesh.position.set(ox, oy, oz);
        tmpLookTarget.set(ox + b.vx, oy + b.vy, oz + b.vz);
        b.mesh.lookAt(tmpLookTarget);
        b.mesh.visible = true;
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
        // Show fiery orange deck explosion flame right on the damaged destroyer!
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
        target.trailL.hide();
        target.trailR.hide();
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

      // Normalized projected reticle box dimensions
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

    // Prioritize locked target first, then closest clearly visible targets, avoiding overlapping stacks!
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
      // Gradually rearm wing visual missiles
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

    // 1. Update Naval Destroyers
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
        const flick = 1 + Math.sin(time * 28 + i) * 0.3;
        sh.rig.deckFire.scale.set(22 * flick, 22 * flick, 1);
        sh.rig.vWake.visible = sh.sinkTimer < 1.1;
        if (sh.sinkTimer > 1.35 || sh.s < s - 160) {
          sh.active = false;
          sh.sinking = false;
          sh.rig.root.visible = false;
          sh.rig.vWake.visible = true;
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
        // Keep scenic reference-image formation pacing ahead during Title flyover!
        const heroOffsets = [430, 545, 980, 1520, 2080];
        sh.s = s + heroOffsets[i];
      }

      track.sample(Math.max(0, sh.s), sampleScratch);
      sh.worldX = sampleScratch.x + sampleScratch.rx * sh.lat;
      sh.worldZ = sampleScratch.z + sampleScratch.rz * sh.lat;
      sh.worldY = -1.35 + Math.sin(time * 1.65 + sh.bobPhase) * 0.26;
      sh.aimX = sh.worldX;
      sh.aimY = 10.5 + sh.worldY;
      sh.aimZ = sh.worldZ;

      sh.rig.root.position.set(sh.worldX, 0, sh.worldZ);
      sh.rig.root.rotation.y = sampleScratch.yaw + sh.yawOffset;
      sh.rig.bodyTilt.position.y = sh.worldY;
      sh.rig.bodyTilt.rotation.z = Math.sin(time * 1.3 + sh.bobPhase) * 0.022;
      sh.rig.bodyTilt.rotation.x = Math.cos(time * 1.55 + sh.bobPhase) * 0.015;
      sh.rig.radarSpinner.rotation.y = time * 2.8 + i;

      // Gently animate damaged deck fire if hit
      if (sh.hp < sh.maxHp) {
        const flick = 1.0 + Math.sin(time * 24 + i * 3) * 0.25;
        sh.rig.deckFire.scale.set(16 * flick, 16 * flick, 1);
      }

      // Gently aim forward twin turret toward player jet
      sh.rig.foreTurret.tGroup.getWorldPosition(tmpVec);
      const dxP = lastJetWorldX - tmpVec.x;
      const dzP = lastJetWorldZ - tmpVec.z;
      const desiredWorldYaw = Math.atan2(-dxP, -dzP);
      const shipWorldYaw = sampleScratch.yaw + sh.yawOffset;
      let relYaw = desiredWorldYaw - shipWorldYaw;
      while (relYaw > Math.PI) relYaw -= Math.PI * 2;
      while (relYaw < -Math.PI) relYaw += Math.PI * 2;
      sh.rig.foreTurret.tGroup.rotation.y = clampVal(relYaw, -1.25, 1.25);

      // Fair, readable flak fire (opening 1.5s completely gentle!)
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

    // 2. Update Enemy Fighter Jets + Sweeping White Contrails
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
        const heroOffsets = [430, 560, 1020, 1480, 1960];
        f.s = s + heroOffsets[i];
      }

      const prevLat = f.lat;
      if (isPlaying) {
        f.lat = f.latBase + Math.sin(time * f.latFreq + f.latPhase) * f.latAmp;
        f.y = f.altBase + Math.cos(time * f.altFreq + f.altPhase) * f.altAmp;
      } else {
        // Gentle scenic banking arcs during title screen matching reference silhouettes
        f.lat = f.latBase + Math.sin(time * 0.52 + f.latPhase) * 14;
        f.y = f.altBase + Math.cos(time * 0.65 + f.altPhase) * 2.8;
      }

      const latVel = (f.lat - prevLat) / safeDt;
      const targetBank = isPlaying
        ? clampVal(-latVel * 0.025, -0.78, 0.78)
        : (i === 0 ? -0.44 : i === 1 ? 0.38 : Math.sin(time + i) * 0.32);
      f.bank = lerp(f.bank, targetBank, Math.min(1, safeDt * 4.5));

      track.sample(Math.max(0, f.s), sampleScratch);
      f.worldX = sampleScratch.x + sampleScratch.rx * f.lat;
      f.worldY = f.y;
      f.worldZ = sampleScratch.z + sampleScratch.rz * f.lat;
      f.aimX = f.worldX;
      f.aimY = f.worldY;
      f.aimZ = f.worldZ;

      f.rig.root.position.set(f.worldX, f.worldY, f.worldZ);
      f.rig.root.rotation.set(Math.sin(time * 1.1 + i) * 0.04, sampleScratch.yaw + f.bank * 0.14, f.bank);

      // Update world-space sleek white wingtip vapor contrails
      f.rig.root.updateMatrixWorld();
      tmpWingL.set(-6.4, 0, 4.4).applyMatrix4(f.rig.root.matrixWorld);
      tmpWingR.set(6.4, 0, 4.4).applyMatrix4(f.rig.root.matrixWorld);
      tmpRight.set(sampleScratch.rx, 0, sampleScratch.rz);
      f.trailL.push(tmpWingL.x, tmpWingL.y, tmpWingL.z, tmpRight.x, 0.12, tmpRight.z, 0.30);
      f.trailR.push(tmpWingR.x, tmpWingR.y, tmpWingR.z, tmpRight.x, 0.12, tmpRight.z, 0.30);

      // Occasional glowing enemy fighter tracer bursts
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

    // 3. Evaluate Auto-Lock Reticle Target Projection
    evaluateTargeting(camera);

    // 4. Auto-Fire Homing Missiles while Locked!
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

    // 5. Update Homing Missiles + Continuous Billowing White Smoke Trail Puffs!
    for (let i = 0; i < missiles.length; i++) {
      const m = missiles[i];
      if (!m.active) continue;

      m.age += safeDt;
      if (m.age > m.maxAge) {
        m.active = false;
        m.mesh.visible = false;
        continue;
      }

      m.prevX = m.x;
      m.prevY = m.y;
      m.prevZ = m.z;

      // Validate target still alive; if dead, gently re-acquire locked or closest enemy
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

        // Ramp guidance smoothly after initial 0.14s outward swoop for that iconic curved missile arc!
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

      // Emit dense overlapping white cotton smoke ribbon along swept segment (~5m spacing, zero polka-dots!)
      const segDx = m.x - m.prevX;
      const segDy = m.y - m.prevY;
      const segDz = m.z - m.prevZ;
      const segLen = Math.hypot(segDx, segDy, segDz);
      const invSpd = 1 / (Math.hypot(m.vx, m.vy, m.vz) || 1);
      const tailOffX = -m.vx * invSpd * 4.8;
      const tailOffY = -m.vy * invSpd * 4.8;
      const tailOffZ = -m.vz * invSpd * 4.8;
      const puffSteps = Math.max(4, Math.min(8, Math.ceil(segLen / 4.8)));
      for (let k = 0; k < puffSteps; k++) {
        const frac = (k + 0.5) / puffSteps;
        const px = m.prevX + segDx * frac + tailOffX + randomRange(-0.35, 0.35);
        const py = m.prevY + segDy * frac + tailOffY + randomRange(-0.35, 0.35);
        const pz = m.prevZ + segDz * frac + tailOffZ + randomRange(-0.35, 0.35);
        const camDx = px - lastCamX;
        const camDy = py - lastCamY;
        const camDz = pz - lastCamZ;
        if (camDx * camDx + camDy * camDy + camDz * camDz < 28 * 28) continue;
        events.push({
          type: 'smoke_puff',
          x: px,
          y: py,
          z: pz,
          scale: clampVal(randomRange(0.76, 1.08) * (0.88 + Math.min(0.18, m.age * 0.25)), 0.68, 1.2)
        });
      }

      // Segment-based collision against target (prevents high-speed tunneling!)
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
      // Also splash into ocean if missile dips below water
      if (!hit && m.y < 0.2) {
        emitBurst(m.x, 2.0, m.z, 5.0, 22.0, 0.34);
        hit = true;
      }

      if (hit) {
        m.active = false;
        m.mesh.visible = false;
      }
    }

    // 6. Update Enemy Flak / Tracer Bolts
    for (let i = 0; i < bolts.length; i++) {
      const b = bolts[i];
      if (!b.active) continue;
      b.age += safeDt;
      if (b.age > b.maxAge) {
        b.active = false;
        b.mesh.visible = false;
        continue;
      }

      b.prevX = b.x;
      b.prevY = b.y;
      b.prevZ = b.z;
      b.x += b.vx * safeDt;
      b.y += b.vy * safeDt;
      b.z += b.vz * safeDt;
      b.mesh.position.set(b.x, b.y, b.z);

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
          b.mesh.visible = false;
        }
      }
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
    for (let i = 0; i < fighters.length; i++) {
      fighters[i].trailL.dispose();
      fighters[i].trailR.dispose();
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
