import {
  uniform,
  uv,
  positionViewDirection,
  normalView,
  sin,
  mix,
  pow,
  max,
  clamp,
  smoothstep,
  normalize,
  dot,
  abs,
  exp,
  vec3,
  float,
  attribute
} from 'three/tsl';
import { WORLD, JET, COLORS } from './config.js';

// Fallback palette aligned with AERO COAST v3 stylized arcade fighter
const DEFAULT_COLORS = {
  JET_PRIMARY: 0xeef2f6,
  JET_SECONDARY: 0xcbd5df,
  JET_SPINE: 0x354252,
  JET_DARK: 0x1c2633,
  JET_ACCENT: 0xe02f2b,
  JET_ACCENT_DARK: 0xa81d1a,
  JET_GOLD: 0xf5bd1f,
  JET_CANOPY_TINT: 0x163864,
  JET_NOZZLE: 0x2b333d,
  JET_EXHAUST_CORE: 0xfff7d1,
  JET_EXHAUST_OUTER: 0xff7b1f,
  NAV_LEFT: 0xff3b30,
  NAV_RIGHT: 0x34c759,
  NAV_TAIL: 0xffffff
};

// Calibrated for v3 900..980 m/s wide archipelago curves (|k| <= 0.0011, centrifugalScale = 0.42):
// Peak curve pull ≈ 0.0011 * 900^2 * 0.34 * 0.42 ≈ 127 m/s^2 — noticeable hands-off drift
// toward outer islands while active steering (320 m/s^2) easily slices through every bend.
const CENTRIFUGAL_FACTOR = 0.34;

/**
 * Ensures every BufferGeometry carries a valid normal attribute (zero TSL.NormalNode warnings).
 */
function ensureNormals(geometry) {
  if (!geometry.attributes.normal) {
    geometry.computeVertexNormals();
  }
  return geometry;
}

/**
 * Remaps ExtrudeGeometry planar UVs into a clean interior region of playerJetMap/aircraftMap.
 */
function remapPlanarUVs(geometry, uMin, uMax, vMin, vMax) {
  geometry.computeBoundingBox();
  const bb = geometry.boundingBox;
  const pos = geometry.attributes.position;
  const uvAttr = geometry.attributes.uv;
  if (!pos || !uvAttr || !bb) return;

  const sizeX = Math.max(0.001, bb.max.x - bb.min.x);
  const sizeY = Math.max(0.001, bb.max.y - bb.min.y);
  const uSpan = uMax - uMin;
  const vSpan = vMax - vMin;

  for (let i = 0; i < pos.count; i++) {
    const nx = (pos.getX(i) - bb.min.x) / sizeX;
    const ny = (pos.getY(i) - bb.min.y) / sizeY;
    uvAttr.setXY(i, uMin + nx * uSpan, vMin + ny * vSpan);
  }
  uvAttr.needsUpdate = true;
}

/**
 * Chunky-sleek stylized lofted fuselage oriented along -Z (nose) to +Z (single central turbine shroud).
 * Transitions cleanly from a sporty tapered nose through broad mid-shoulders into a round aft engine body.
 */
function createLoftedFuselage(THREE) {
  const stations = [
    { z: -5.78, w: 0.02, hTop: 0.02, hBot: 0.02, yOff: -0.05, shoulder: 0.0, flattenBot: 0.0, roundness: 1.0 },
    { z: -5.25, w: 0.24, hTop: 0.21, hBot: 0.20, yOff: -0.04, shoulder: 0.04, flattenBot: 0.04, roundness: 1.0 },
    { z: -4.45, w: 0.48, hTop: 0.39, hBot: 0.35, yOff: -0.02, shoulder: 0.10, flattenBot: 0.10, roundness: 1.0 },
    { z: -3.55, w: 0.68, hTop: 0.54, hBot: 0.47, yOff: 0.0, shoulder: 0.16, flattenBot: 0.18, roundness: 0.96 },
    { z: -2.55, w: 0.88, hTop: 0.64, hBot: 0.58, yOff: 0.0, shoulder: 0.24, flattenBot: 0.26, roundness: 0.92 },
    { z: -1.45, w: 1.08, hTop: 0.76, hBot: 0.68, yOff: 0.01, shoulder: 0.28, flattenBot: 0.30, roundness: 0.88 },
    { z: -0.25, w: 1.24, hTop: 0.88, hBot: 0.74, yOff: 0.02, shoulder: 0.26, flattenBot: 0.30, roundness: 0.86 },
    { z: 0.95,  w: 1.32, hTop: 0.92, hBot: 0.76, yOff: 0.02, shoulder: 0.20, flattenBot: 0.24, roundness: 0.88 },
    { z: 2.15,  w: 1.24, hTop: 0.88, hBot: 0.78, yOff: 0.02, shoulder: 0.12, flattenBot: 0.16, roundness: 0.94 },
    { z: 3.18,  w: 1.12, hTop: 0.92, hBot: 0.86, yOff: 0.02, shoulder: 0.05, flattenBot: 0.06, roundness: 0.99 },
    { z: 3.98,  w: 1.02, hTop: 0.96, hBot: 0.94, yOff: 0.02, shoulder: 0.0, flattenBot: 0.0, roundness: 1.0 },
    { z: 4.38,  w: 0.96, hTop: 0.94, hBot: 0.94, yOff: 0.02, shoulder: 0.0, flattenBot: 0.0, roundness: 1.0 }
  ];

  const radialSegs = 36;
  const ringVerts = radialSegs + 1;
  const numStations = stations.length;
  const zMin = stations[0].z;
  const zMax = stations[numStations - 1].z;
  const zSpan = zMax - zMin;

  const positions = new Float32Array(numStations * ringVerts * 3);
  const uvs = new Float32Array(numStations * ringVerts * 2);
  const indices = [];

  for (let s = 0; s < numStations; s++) {
    const st = stations[s];
    // Map strictly inside the clean pearl-white paneled region of playerJetMap (y=220..404 -> v=0.23..0.55)
    // so baked texture livery bands never bleed across the sculpted fuselage.
    const v = 0.55 - ((st.z - zMin) / zSpan) * 0.32;

    for (let r = 0; r <= radialSegs; r++) {
      const uFrac = r / radialSegs;
      const theta = uFrac * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      let x = cosT * st.w;
      const isTop = sinT >= 0;
      let yBase = sinT * (isTop ? st.hTop : st.hBot);

      // Subtle sporty intake-shoulder flare blending cleanly into the round aft engine barrel
      const shoulderBand = Math.exp(-Math.pow((sinT + 0.04) * 3.0, 2));
      x += Math.sign(cosT) * Math.pow(Math.abs(cosT), 1.3) * st.shoulder * shoulderBand;

      // Smoothly flatten underside beneath wings/belly
      if (!isTop && st.flattenBot > 0) {
        yBase *= 1.0 - st.flattenBot * 0.32 * Math.pow(-sinT, 2.5);
      }

      const idx = (s * ringVerts + r) * 3;
      positions[idx] = x;
      positions[idx + 1] = yBase + st.yOff;
      positions[idx + 2] = st.z;

      const uvIdx = (s * ringVerts + r) * 2;
      uvs[uvIdx] = 0.18 + uFrac * 0.64;
      uvs[uvIdx + 1] = v;
    }
  }

  for (let s = 0; s < numStations - 1; s++) {
    for (let r = 0; r < radialSegs; r++) {
      const a = s * ringVerts + r;
      const b = a + 1;
      const c = (s + 1) * ringVerts + r;
      const d = c + 1;
      indices.push(a, b, d);
      indices.push(a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return ensureNormals(geo);
}

/**
 * Shared airfoil vertical shaping for main wings and proudly raised chordwise accent bands
 * so golden-yellow stripes and crimson-red wingtips hug the wing seamlessly with zero z-fighting.
 */
function applyMainWingAirfoil(geo, baseDepth, proudExtra = 0) {
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i) - baseDepth * 0.5;
    const spanT = Math.min(1, Math.max(0, (Math.abs(x) - 0.9) / 4.7));
    const chordApprox = Math.max(0.32, 1.0 - spanT * 0.42);
    const taperY = Math.max(0.36, 1.0 - spanT * 0.54) * chordApprox;
    const camberLift = (1.0 - Math.min(1, Math.abs(y + 0.1) / 2.2)) * 0.048 * (1.0 - spanT * 0.6);
    const signZ = z >= 0 ? 1 : -1;
    const shaped = z * (0.48 + 0.78 * taperY) + camberLift;
    pos.setZ(i, shaped + signZ * proudExtra);
  }
  pos.needsUpdate = true;
}

/**
 * Swept leading edge Z coordinate (in shape Y = -Z space) along span |x| in [0.9..5.6].
 */
function wingLeadShapeY(absX) {
  const t = Math.min(1, Math.max(0, (absX - 0.90) / 4.70));
  return 2.05 * (1 - t) + (-0.58) * t;
}

/**
 * Trailing edge Z coordinate (in shape Y = -Z space) along span |x| in [0.9..5.6].
 */
function wingTrailShapeY(absX) {
  const t = Math.min(1, Math.max(0, (absX - 0.90) / 4.70));
  return -1.86 * (1 - t) + (-1.78) * t;
}

/**
 * Broad chunky-sleek swept main wing geometry (wingspan = 11.2m).
 * Shape coords (x, y) -> after rotateX(-PI/2): local (x, 0, -y), so shapeY = -z.
 */
function createMainWingGeometry(THREE, side) {
  const s = side;
  const shape = new THREE.Shape();
  shape.moveTo(s * 0.85, 2.38);                     // forward root LERX strake
  shape.quadraticCurveTo(s * 1.25, 1.98, s * 1.55, wingLeadShapeY(1.55));
  shape.lineTo(s * 5.56, wingLeadShapeY(5.56));     // crisp swept leading edge
  shape.quadraticCurveTo(s * 5.66, -0.78, s * 5.62, -1.58); // sporty rounded tip cap
  shape.lineTo(s * 5.52, wingTrailShapeY(5.52));    // trailing tip corner
  shape.lineTo(s * 0.85, wingTrailShapeY(0.90));    // trailing root
  shape.closePath();

  const depth = 0.24;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.055,
    bevelSegments: 3,
    curveSegments: 12
  });

  applyMainWingAirfoil(geo, depth, 0.0);
  remapPlanarUVs(geo, 0.08, 0.92, 0.24, 0.54);
  geo.rotateX(-Math.PI / 2);
  return ensureNormals(geo);
}

/**
 * Proud chordwise overlay band for either the golden-yellow mid-outer wing stripe
 * or the vibrant crimson-red wingtip cap. Cleanly +0.052m proud above/below parent wing.
 */
function createWingBandGeometry(THREE, side, absXInner, absXOuter, isTip = false) {
  const s = side;
  const shape = new THREE.Shape();
  const leadIn = wingLeadShapeY(absXInner);
  const trailIn = wingTrailShapeY(absXInner);
  const leadOut = wingLeadShapeY(absXOuter);
  const trailOut = wingTrailShapeY(absXOuter);

  shape.moveTo(s * absXInner, leadIn + 0.04);
  if (isTip) {
    shape.lineTo(s * 5.56, leadOut + 0.04);
    shape.quadraticCurveTo(s * 5.72, -0.82, s * 5.68, -1.58);
    shape.lineTo(s * 5.54, trailOut - 0.04);
  } else {
    shape.lineTo(s * absXOuter, leadOut + 0.04);
    shape.lineTo(s * absXOuter, trailOut - 0.04);
  }
  shape.lineTo(s * absXInner, trailIn - 0.04);
  shape.closePath();

  const depth = 0.24;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.084,
    bevelSize: 0.032,
    bevelSegments: 2,
    curveSegments: 10
  });

  // +0.052 proud on BOTH upper and lower wing surfaces -> guaranteed zero z-fighting!
  applyMainWingAirfoil(geo, depth, 0.052);
  geo.rotateX(-Math.PI / 2);
  return ensureNormals(geo);
}

/**
 * Crisp proud inner-wing thin golden-red accent pin-stripe right inboard of the yellow band.
 */
function createAileronGeometry(THREE, side) {
  const s = side;
  const shape = new THREE.Shape();
  shape.moveTo(s * -0.92, 0.0);
  shape.lineTo(s * 0.92, 0.0);
  shape.lineTo(s * 0.88, -0.36);
  shape.lineTo(s * -0.88, -0.38);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.11,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.02,
    bevelSegments: 2
  });
  geo.translate(0, 0, -0.055);
  geo.rotateX(-Math.PI / 2);
  return ensureNormals(geo);
}

/**
 * Broad chunky horizontal tailplane (stabilator) with crimson-red trailing/tip band.
 */
function createStabilatorGeometry(THREE, side) {
  const s = side;
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.86);
  shape.lineTo(s * 2.15, -0.26);
  shape.quadraticCurveTo(s * 2.26, -0.42, s * 2.18, -1.04);
  shape.lineTo(s * 0.15, -1.16);
  shape.lineTo(0, -0.88);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.13,
    bevelEnabled: true,
    bevelThickness: 0.045,
    bevelSize: 0.038,
    bevelSegments: 2
  });
  geo.translate(0, 0, -0.065);

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = Math.abs(pos.getX(i));
    const t = Math.min(1, x / 2.22);
    pos.setZ(i, pos.getZ(i) * (1.0 - t * 0.42));
  }
  pos.needsUpdate = true;

  remapPlanarUVs(geo, 0.14, 0.86, 0.24, 0.54);
  geo.rotateX(-Math.PI / 2);
  return ensureNormals(geo);
}

/**
 * Proud crimson-red trailing edge & outer tip flash on horizontal tailplanes (+0.046 proud).
 */
function createStabilatorTipGeometry(THREE, side) {
  const s = side;
  const shape = new THREE.Shape();
  shape.moveTo(s * 1.15, -0.68);
  shape.lineTo(s * 2.16, -0.26);
  shape.quadraticCurveTo(s * 2.28, -0.42, s * 2.20, -1.06);
  shape.lineTo(s * 0.90, -1.14);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.145,
    bevelEnabled: true,
    bevelThickness: 0.056,
    bevelSize: 0.025,
    bevelSegments: 2
  });
  geo.translate(0, 0, -0.0725);

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = Math.abs(pos.getX(i));
    const t = Math.min(1, x / 2.22);
    const signZ = pos.getZ(i) >= 0 ? 1 : -1;
    pos.setZ(i, pos.getZ(i) * (1.0 - t * 0.42) + signZ * 0.046);
  }
  pos.needsUpdate = true;

  geo.rotateX(-Math.PI / 2);
  return ensureNormals(geo);
}

/**
 * Single tall dorsal vertical stabilizer fin (crimson-red centerpiece matching reference!).
 * Stands upright in YZ plane after rotateY(-PI/2): shape x = +Z aft, shape y = +Y up.
 */
function createDorsalFinGeometry(THREE) {
  const shape = new THREE.Shape();
  shape.moveTo(-2.15, 0.0);                         // sleek forward dorsal strake root
  shape.quadraticCurveTo(-1.10, 0.58, -0.35, 1.35);
  shape.lineTo(0.28, 2.38);                         // swept leading edge to tall crest
  shape.quadraticCurveTo(0.62, 2.60, 1.05, 2.48);   // rounded iconic arcade fin tip
  shape.lineTo(1.52, 0.35);                         // slightly angled aft trailing edge
  shape.lineTo(1.42, 0.0);
  shape.closePath();

  const depth = 0.24;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.068,
    bevelSize: 0.042,
    bevelSegments: 3,
    curveSegments: 14
  });
  geo.translate(0, 0, -depth * 0.5);

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const h = Math.min(1, Math.max(0, pos.getY(i) / 2.55));
    pos.setZ(i, pos.getZ(i) * (1.0 - h * 0.42));
  }
  pos.needsUpdate = true;

  geo.rotateY(-Math.PI / 2);
  return ensureNormals(geo);
}

/**
 * Proud crisp pearl-white side panel accent inlaid cleanly onto the tall red dorsal fin (+0.048 proud).
 */
function createDorsalFinPanelGeometry(THREE) {
  const shape = new THREE.Shape();
  shape.moveTo(-0.55, 0.24);
  shape.lineTo(0.32, 1.36);
  shape.lineTo(0.88, 1.36);
  shape.lineTo(1.10, 0.24);
  shape.closePath();

  const depth = 0.26;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.072,
    bevelSize: 0.025,
    bevelSegments: 2
  });
  geo.translate(0, 0, -depth * 0.5);

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const h = Math.min(1, Math.max(0, pos.getY(i) / 2.55));
    const signZ = pos.getZ(i) >= 0 ? 1 : -1;
    pos.setZ(i, pos.getZ(i) * (1.0 - h * 0.42) + signZ * 0.048);
  }
  pos.needsUpdate = true;

  geo.rotateY(-Math.PI / 2);
  return ensureNormals(geo);
}

/**
 * Animated rudder blade mounted on the aft edge of the single central dorsal stabilizer.
 */
function createRudderGeometry(THREE) {
  const shape = new THREE.Shape();
  shape.moveTo(0.0, 0.0);
  shape.lineTo(0.0, 1.68);
  shape.lineTo(0.42, 1.60);
  shape.lineTo(0.48, 0.06);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.12,
    bevelEnabled: true,
    bevelThickness: 0.032,
    bevelSize: 0.02,
    bevelSegments: 2
  });
  geo.translate(0, 0, -0.06);
  geo.rotateY(-Math.PI / 2);
  return ensureNormals(geo);
}

/**
 * Sculpted plump glossy teardrop bubble cockpit canopy (dark sapphire glass in reference).
 */
function createCanopyGeometry(THREE) {
  const geo = new THREE.SphereGeometry(1, 36, 22, 0, Math.PI * 2, 0, Math.PI * 0.58);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const lengthScale = z < 0 ? 1.56 : 1.72;
    const widthScale = z < 0
      ? 0.72 * (1.0 - 0.16 * Math.abs(z))
      : 0.72 * (1.0 - 0.30 * z * z);

    const heightProfile = z < 0
      ? 0.90 * (1.0 - 0.08 * z * z)
      : 0.90 * (1.0 - 0.34 * z * z);

    x *= widthScale;
    y = Math.max(-0.06, y * heightProfile);
    z *= lengthScale;

    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  return ensureNormals(geo);
}

/**
 * Sculpted chunky side air intake cowl housing flanking the cockpit.
 */
function createIntakeCowlGeometry(THREE) {
  const shape = new THREE.Shape();
  shape.moveTo(-0.38, -0.34);
  shape.lineTo(0.36, -0.34);
  shape.quadraticCurveTo(0.46, -0.28, 0.44, 0.02);
  shape.lineTo(0.32, 0.32);
  shape.quadraticCurveTo(0.18, 0.40, -0.22, 0.36);
  shape.lineTo(-0.38, 0.22);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 3.10,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.07,
    bevelSegments: 3
  });

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    const t = Math.min(1, Math.max(0, z / 3.10));
    const taper = 1.0 - t * 0.28;
    pos.setX(i, pos.getX(i) * (0.94 + 0.10 * Math.sin(t * Math.PI)) * taper);
    pos.setY(i, pos.getY(i) * (1.0 - t * 0.26));
  }
  pos.needsUpdate = true;

  remapPlanarUVs(geo, 0.14, 0.86, 0.24, 0.54);
  return ensureNormals(geo);
}

/**
 * Pure TSL NodeMaterial roaring orange-gold-white turbine afterburner plume with flickering tongues.
 * ZERO raw GLSL — compiles cleanly to WGSL (WebGPU) and GLSL (WebGL2 fallback).
 */
function createExhaustNodeMaterial(THREE, innerColorHex, outerColorHex, maxAlpha = 0.94) {
  const uTime = uniform(0.0);
  const uIntensity = uniform(0.95);
  const uInnerColor = uniform(new THREE.Color(innerColorHex));
  const uOuterColor = uniform(new THREE.Color(outerColorHex));

  const uvNode = uv();
  // CylinderGeometry.rotateX(PI/2) puts v=0 at nozzle exit (-Z) and v=1 at flame tip (+Z)
  const axial = float(1.0).sub(uvNode.y); // 1.0 at nozzle exit -> 0.0 at flame tip
  const rim = abs(dot(normalize(normalView), normalize(positionViewDirection)));
  const coreFalloff = pow(clamp(rim, 0.0, 1.0), 0.72).mul(0.82).add(0.18);

  const wave = sin(axial.mul(20.0).add(uTime.mul(52.0))).mul(0.5).add(0.5);
  const streak = sin(uvNode.x.mul(37.699).add(uTime.mul(30.0))).mul(0.5).add(0.5);
  const diamondWave = max(0.0, sin(float(1.0).sub(axial).mul(16.0).sub(uTime.mul(18.0))));
  const diamonds = pow(diamondWave, 3.2).mul(smoothstep(0.08, 0.88, axial));
  const flicker = float(0.86).add(sin(uTime.mul(62.0).add(uvNode.x.mul(12.566))).mul(0.14));

  const alphaBase = smoothstep(0.0, 0.54, axial)
    .mul(coreFalloff)
    .mul(uIntensity)
    .mul(flicker)
    .mul(float(0.78).add(wave.mul(0.14)).add(streak.mul(0.08)));

  const colorMix = clamp(
    smoothstep(0.16, 0.82, axial.mul(float(0.72).add(coreFalloff.mul(0.50)))).add(diamonds.mul(0.45)),
    0.0,
    1.0
  );
  const finalCol = mix(uOuterColor, uInnerColor, colorMix).mul(float(1.48).add(diamonds.mul(0.82)));

  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide
  });
  mat.colorNode = finalCol;
  mat.opacityNode = clamp(alphaBase, 0.0, maxAlpha);
  mat.userData.uniforms = { uTime, uIntensity, uInnerColor, uOuterColor };
  return mat;
}

/**
 * Pure TSL NodeMaterial glowing molten radial turbine core disc (white-hot -> amber -> molten orange).
 */
function createTurbineGlowNodeMaterial(THREE) {
  const uTime = uniform(0.0);
  const uvNode = uv();
  const dx = uvNode.x.sub(0.5).mul(2.0);
  const dy = uvNode.y.sub(0.5).mul(2.0);
  const r = clamp(dx.mul(dx).add(dy.mul(dy)).sqrt(), 0.0, 1.0);

  const pulse = float(0.92).add(sin(uTime.mul(36.0)).mul(0.08));
  const whiteHot = vec3(1.0, 0.99, 0.88);
  const moltenGold = vec3(1.0, 0.70, 0.16);
  const moltenOrange = vec3(0.98, 0.30, 0.06);

  const innerMix = mix(whiteHot, moltenGold, smoothstep(0.10, 0.58, r));
  const fullCol = mix(innerMix, moltenOrange, smoothstep(0.54, 0.96, r)).mul(pulse.mul(1.55));

  const mat = new THREE.MeshBasicNodeMaterial({
    side: THREE.DoubleSide
  });
  mat.colorNode = fullCol;
  mat.userData.uniforms = { uTime };
  return mat;
}

/**
 * Pure TSL NodeMaterial subtle high-speed transonic vapor ring shimmering lightly at 900 m/s.
 */
function createMachConeNodeMaterial(THREE) {
  const uTime = uniform(0.0);
  const uStrength = uniform(0.0);

  const uvNode = uv();
  // Narrow front shock ring at v=0 (-Z), flared dissipating skirt at v=1 (+Z)
  const axial = uvNode.y;
  const frontEdge = smoothstep(0.0, 0.18, axial);
  const backFade = smoothstep(1.0, 0.35, axial);
  const streak = sin(uvNode.x.mul(37.699).add(uTime.mul(26.0))).mul(0.18)
    .add(sin(uvNode.x.mul(18.849).sub(uTime.mul(18.0))).mul(0.14))
    .add(0.68);
  const rim = abs(dot(normalize(normalView), normalize(positionViewDirection)));
  const grazing = pow(clamp(float(1.0).sub(rim), 0.0, 1.0), 0.72).mul(0.65).add(0.35);

  const alpha = frontEdge.mul(backFade).mul(streak).mul(grazing).mul(uStrength);

  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide
  });
  mat.colorNode = vec3(0.95, 0.98, 1.0);
  mat.opacityNode = clamp(alpha, 0.0, 0.36);
  mat.userData.uniforms = { uTime, uStrength };
  return mat;
}

/**
 * Pure TSL NodeMaterial crisp white Gaussian-edged ribbon material for world-space wingtip contrails.
 */
function createTrailNodeMaterial(THREE) {
  const aAlpha = attribute('aAlpha', 'float');
  const aEdge = attribute('aEdge', 'float');
  const uColor = uniform(new THREE.Color(0xf9fcff));

  // Soft wispy feathered white ribbon edges so trails read atmospheric, never harsh lasers
  const centered = aEdge.mul(2.0).sub(1.0).mul(1.75);
  const edgeFade = exp(centered.mul(centered).negate());

  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  mat.colorNode = uColor;
  mat.opacityNode = clamp(aAlpha.mul(edgeFade), 0.0, 0.42);
  mat.userData.uniforms = { uColor };
  return mat;
}

/**
 * Pre-allocated world-space ring-buffer wingtip contrail ribbon (zero per-frame allocations).
 */
function createWingTrail(THREE, segmentCount, material) {
  const maxVerts = segmentCount * 2;
  const positions = new Float32Array(maxVerts * 3);
  const normals = new Float32Array(maxVerts * 3);
  const alphas = new Float32Array(maxVerts);
  const edges = new Float32Array(maxVerts);
  const indices = new Uint16Array((segmentCount - 1) * 6);

  for (let i = 0; i < segmentCount; i++) {
    edges[i * 2] = 0.0;
    edges[i * 2 + 1] = 1.0;
    normals[i * 6 + 1] = 1.0;
    normals[i * 6 + 4] = 1.0;
    if (i < segmentCount - 1) {
      const base = i * 6;
      const v0 = i * 2;
      indices[base] = v0;
      indices[base + 1] = v0 + 1;
      indices[base + 2] = v0 + 2;
      indices[base + 3] = v0 + 1;
      indices[base + 4] = v0 + 3;
      indices[base + 5] = v0 + 2;
    }
  }

  const geometry = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  const alphaAttr = new THREE.BufferAttribute(alphas, 1);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  alphaAttr.setUsage(THREE.DynamicDrawUsage);

  geometry.setAttribute('position', posAttr);
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('aAlpha', alphaAttr);
  geometry.setAttribute('aEdge', new THREE.BufferAttribute(edges, 1));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.setDrawRange(0, 0);

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;

  const wx = new Float32Array(segmentCount);
  const wy = new Float32Array(segmentCount);
  const wz = new Float32Array(segmentCount);
  const wWidth = new Float32Array(segmentCount);
  const wIntensity = new Float32Array(segmentCount);
  const wUx = new Float32Array(segmentCount);
  const wUy = new Float32Array(segmentCount);
  const wUz = new Float32Array(segmentCount);

  return {
    mesh,
    geometry,
    positions,
    alphas,
    posAttr,
    alphaAttr,
    segmentCount,
    wx,
    wy,
    wz,
    wWidth,
    wIntensity,
    wUx,
    wUy,
    wUz,
    head: 0,
    filled: 0,
    sampleTimer: 0,
    lastX: 0,
    lastY: 0,
    lastZ: 0,
    reset() {
      this.head = 0;
      this.filled = 0;
      this.sampleTimer = 0;
      this.geometry.setDrawRange(0, 0);
    },
    push(x, y, z, ux, uy, uz, width, intensity) {
      // Guard against huge teleports (restart jump) while safely allowing 980 m/s frames (50m+ delta)
      if (this.filled > 0) {
        const dx = x - this.lastX;
        const dy = y - this.lastY;
        const dz = z - this.lastZ;
        if (dx * dx + dy * dy + dz * dz > 160 * 160) {
          this.reset();
        }
      }
      this.lastX = x;
      this.lastY = y;
      this.lastZ = z;

      const idx = this.head;
      this.wx[idx] = x;
      this.wy[idx] = y;
      this.wz[idx] = z;
      this.wUx[idx] = ux;
      this.wUy[idx] = uy;
      this.wUz[idx] = uz;
      this.wWidth[idx] = width;
      this.wIntensity[idx] = intensity;
      this.head = (idx + 1) % this.segmentCount;
      if (this.filled < this.segmentCount) {
        this.filled++;
      }
    },
    syncGeometry() {
      const n = this.filled;
      if (n < 2) {
        this.geometry.setDrawRange(0, 0);
        return;
      }

      const maxSeg = this.segmentCount;
      for (let i = 0; i < n; i++) {
        const bufIdx = (this.head - 1 - i + maxSeg) % maxSeg;
        const lifeT = i / (maxSeg - 1);
        const fade = Math.pow(Math.max(0, 1.0 - lifeT), 1.95);

        const cx = this.wx[bufIdx];
        const cy = this.wy[bufIdx];
        const cz = this.wz[bufIdx];

        const halfW = this.wWidth[bufIdx] * (1.0 + lifeT * 2.85) * 0.5;
        const ox = this.wUx[bufIdx] * halfW;
        const oy = this.wUy[bufIdx] * halfW;
        const oz = this.wUz[bufIdx] * halfW;

        const vBase = i * 6;
        this.positions[vBase] = cx - ox;
        this.positions[vBase + 1] = cy - oy;
        this.positions[vBase + 2] = cz - oz;
        this.positions[vBase + 3] = cx + ox;
        this.positions[vBase + 4] = cy + oy;
        this.positions[vBase + 5] = cz + oz;

        const attachFade = i === 0 ? 0.30 : (i === 1 ? 0.72 : 1.0);
        const a = this.wIntensity[bufIdx] * fade * attachFade;
        this.alphas[i * 2] = a;
        this.alphas[i * 2 + 1] = a;
      }

      this.posAttr.needsUpdate = true;
      this.alphaAttr.needsUpdate = true;
      this.geometry.setDrawRange(0, (n - 1) * 6);
    },
    dispose() {
      this.geometry.dispose();
    }
  };
}

/**
 * Builds the iconic stylized arcade player jet controller for AERO COAST v3 (900 m/s).
 *
 * Track-space convention:
 *   Forward tangent T = (tx, 0, tz)    (at s=0: (0, 0, -1))
 *   Right vector    R = (-tz, 0, tx)   (at s=0: (1, 0, 0))
 *   yaw = atan2(-tx, -tz)
 *   left  button -> lateralOffset decreases (-R), bank LEFT  (airframe.rotation.z > 0)
 *   right button -> lateralOffset increases (+R), bank RIGHT (airframe.rotation.z < 0)
 *   curvature > 0 (track bends RIGHT) -> centrifugal drifts LEFT (-R)
 */
export function createJet(THREE, textures = {}, config = null) {
  const worldCfg = (config && config.WORLD) || WORLD;
  const jetCfg = (config && config.JET) || JET;
  const rawColors = (config && config.COLORS) || COLORS || {};
  const colorCfg = { ...DEFAULT_COLORS, ...rawColors };

  const baseSpeed = worldCfg.BASE_SPEED ?? 900;
  const maxSpeed = worldCfg.MAX_SPEED ?? 980;
  const baseHalfWidth = worldCfg.BASE_HALF_WIDTH ?? 195;
  const maxLatSpeed = jetCfg.MAX_LATERAL_SPEED ?? 145;
  const latAccel = jetCfg.LATERAL_ACCEL ?? 320;
  const latDrag = jetCfg.LATERAL_DRAG ?? 3.4;
  const maxBank = jetCfg.MAX_BANK ?? 0.90;
  const bankResponse = jetCfg.BANK_RESPONSE ?? 12.5;
  const centrifugalScale = jetCfg.CENTRIFUGAL_SCALE ?? 0.42;
  const yawFromBank = jetCfg.YAW_FROM_BANK ?? 0.16;
  const pitchGLoad = jetCfg.PITCH_G_LOAD ?? 0.032;
  const pitchLevel = jetCfg.PITCH_LEVEL ?? 0.015;
  const rollDeadzone = jetCfg.ROLL_DEADZONE ?? 0.015;

  const skinMap = textures && (textures.playerJetMap || textures.aircraftMap)
    ? (textures.playerJetMap || textures.aircraftMap)
    : null;
  const aircraftBump = textures && textures.aircraftBump ? textures.aircraftBump : null;
  const aircraftRoughness = textures && textures.aircraftRoughness ? textures.aircraftRoughness : null;
  const softParticle = textures && textures.softParticle ? textures.softParticle : null;

  // Root group positioned at track center + lateralOffset * right, rotated by sample.yaw
  const group = new THREE.Group();
  group.name = 'CoastalJetRoot';

  // Inner airframe group rotates for bank, yawSlip, pitchG & micro-vibration
  const airframe = new THREE.Group();
  airframe.name = 'CoastalJetAirframe';
  airframe.rotation.order = 'YXZ';
  group.add(airframe);

  // Separate world-space group for crisp white curving wingtip contrails
  const trailGroup = new THREE.Group();
  trailGroup.name = 'CoastalJetWingtipTrails';

  // Sub-groups for clean wreckage cloning (5 iconic chunks)
  const noseCockpitGroup = new THREE.Group();
  noseCockpitGroup.name = 'JetNoseCockpit';
  const engineCoreGroup = new THREE.Group();
  engineCoreGroup.name = 'JetEngineCore';
  const dorsalFinGroup = new THREE.Group();
  dorsalFinGroup.name = 'JetTailFin';
  airframe.add(noseCockpitGroup);
  airframe.add(engineCoreGroup);
  airframe.add(dorsalFinGroup);

  const disposableGeos = [];
  const disposableMats = [];
  const trackGeo = (g) => {
    disposableGeos.push(g);
    return g;
  };
  const trackMat = (m) => {
    disposableMats.push(m);
    return m;
  };

  // --- Pure WebGPU/TSL NodeMaterials (ZERO raw GLSL ShaderMaterial) ---
  const skinOpts = {
    color: skinMap ? 0xffffff : (colorCfg.JET_PRIMARY ?? 0xeef2f6),
    roughness: aircraftRoughness ? 0.72 : 0.28,
    metalness: 0.22,
    envMapIntensity: 1.15
  };
  if (skinMap) skinOpts.map = skinMap;
  if (aircraftBump) {
    skinOpts.bumpMap = aircraftBump;
    skinOpts.bumpScale = 0.018;
  }
  if (aircraftRoughness) skinOpts.roughnessMap = aircraftRoughness;
  const skinMat = trackMat(new THREE.MeshStandardNodeMaterial(skinOpts));

  // Crisp un-textured pearl white for clean accent panels (dorsal fin inset, missile bodies)
  const whiteCleanMat = trackMat(new THREE.MeshStandardNodeMaterial({
    color: 0xf4f7fb,
    roughness: 0.26,
    metalness: 0.18,
    envMapIntensity: 1.15
  }));

  const silverTrimMat = trackMat(new THREE.MeshStandardNodeMaterial({
    color: 0xc8d3e0,
    roughness: 0.30,
    metalness: 0.42,
    envMapIntensity: 1.25
  }));

  const slatePanelMat = trackMat(new THREE.MeshStandardNodeMaterial({
    color: 0x3b4858,
    roughness: 0.42,
    metalness: 0.38,
    envMapIntensity: 0.95
  }));

  const darkMat = trackMat(new THREE.MeshStandardNodeMaterial({
    color: colorCfg.JET_DARK ?? 0x1c2633,
    roughness: 0.50,
    metalness: 0.32,
    envMapIntensity: 0.85
  }));

  const intakeThroatMat = trackMat(new THREE.MeshStandardNodeMaterial({
    color: 0x0a0f16,
    roughness: 0.95,
    metalness: 0.08
  }));

  // Bold golden-yellow wing stripes, cockpit collar trim, and missile collars
  const goldMat = trackMat(new THREE.MeshStandardNodeMaterial({
    color: colorCfg.JET_GOLD ?? 0xf5bd1f,
    roughness: 0.22,
    metalness: 0.24,
    envMapIntensity: 1.25
  }));

  // Vibrant crimson-red wingtips, tailplane trailing edges, tall dorsal fin, missile tips & fins
  const crimsonMat = trackMat(new THREE.MeshStandardNodeMaterial({
    color: colorCfg.JET_ACCENT ?? 0xe02f2b,
    roughness: 0.22,
    metalness: 0.20,
    envMapIntensity: 1.20
  }));

  const nozzleOuterMat = trackMat(new THREE.MeshStandardNodeMaterial({
    color: colorCfg.JET_NOZZLE ?? 0x2b333d,
    roughness: 0.28,
    metalness: 0.86,
    envMapIntensity: 1.45
  }));

  const nozzlePetalAltMat = trackMat(new THREE.MeshStandardNodeMaterial({
    color: 0x5c6878,
    roughness: 0.24,
    metalness: 0.90,
    envMapIntensity: 1.55
  }));

  const titaniumEdgeMat = trackMat(new THREE.MeshStandardNodeMaterial({
    color: 0xaab6c4,
    roughness: 0.20,
    metalness: 0.84,
    envMapIntensity: 1.55
  }));

  // Glossy dark sapphire-blue teardrop bubble cockpit canopy (matching reference hero shot!)
  const canopyMat = trackMat(new THREE.MeshPhysicalNodeMaterial({
    color: 0x0f326b,
    metalness: 0.34,
    roughness: 0.025,
    clearcoat: 1.0,
    clearcoatRoughness: 0.012,
    iridescence: 0.56,
    iridescenceIOR: 1.48,
    iridescenceThicknessRange: [180, 440],
    transparent: true,
    opacity: 0.94,
    envMapIntensity: 3.1
  }));

  const afterburnerCoreMat = trackMat(new THREE.MeshBasicNodeMaterial({
    color: 0xfff8d6,
    transparent: true,
    opacity: 0.96,
    blending: THREE.AdditiveBlending
  }));

  const afterburnerRimMat = trackMat(new THREE.MeshBasicNodeMaterial({
    color: 0xff9d24,
    transparent: true,
    opacity: 0.90,
    blending: THREE.AdditiveBlending
  }));

  const navLeftMat = trackMat(new THREE.MeshBasicNodeMaterial({ color: colorCfg.NAV_LEFT }));
  const navRightMat = trackMat(new THREE.MeshBasicNodeMaterial({ color: colorCfg.NAV_RIGHT }));
  const navTailMat = trackMat(new THREE.MeshBasicNodeMaterial({ color: colorCfg.NAV_TAIL }));

  const enableShadow = (mesh, cast = true, receive = true) => {
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    return mesh;
  };

  // --- 1. Sculpted Chunky-Sleek Lofted Fuselage (engineCoreGroup) ---
  const fuselageGeo = trackGeo(createLoftedFuselage(THREE));
  const fuselage = enableShadow(new THREE.Mesh(fuselageGeo, skinMat));
  engineCoreGroup.add(fuselage);

  // Subtle sculpted upper deck shoulders connecting cockpit cleanly to rear fin
  const spineShape = new THREE.Shape();
  spineShape.moveTo(0, 0.56);
  spineShape.lineTo(0.46, 0.36);
  spineShape.lineTo(0.70, 0.0);
  spineShape.lineTo(-0.70, 0.0);
  spineShape.lineTo(-0.46, 0.36);
  spineShape.closePath();

  const spineGeo = trackGeo(new THREE.ExtrudeGeometry(spineShape, {
    depth: 3.85,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.05,
    bevelSegments: 2
  }));
  {
    const pos = spineGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i);
      const t = Math.min(1, Math.max(0, z / 3.85));
      pos.setX(i, pos.getX(i) * (1.0 - t * 0.24));
      pos.setY(i, pos.getY(i) * (1.0 - t * 0.42));
    }
    pos.needsUpdate = true;
    ensureNormals(spineGeo);
  }
  const spine = enableShadow(new THREE.Mesh(spineGeo, whiteCleanMat));
  spine.position.set(0, 0.58, -0.02);
  engineCoreGroup.add(spine);

  // Subtle dark panel seams along the rear fuselage flanking the dorsal fin
  const deckSeamGeo = trackGeo(new THREE.BoxGeometry(0.045, 0.04, 2.55));
  for (const s of [-1, 1]) {
    const seam = new THREE.Mesh(deckSeamGeo, slatePanelMat);
    seam.position.set(s * 0.58, 0.86, 1.85);
    seam.rotation.y = s * -0.08;
    seam.rotation.x = 0.045;
    engineCoreGroup.add(seam);
  }

  // --- 2. Nose Cone, Warm Golden-Yellow Cockpit Collar & Glossy Sapphire Bubble Canopy ---
  const radomeGeo = trackGeo(new THREE.ConeGeometry(0.46, 1.88, 24));
  radomeGeo.rotateX(-Math.PI / 2);
  const radome = enableShadow(new THREE.Mesh(radomeGeo, whiteCleanMat));
  radome.position.set(0, -0.04, -4.88);
  radome.scale.set(1.04, 0.90, 1.0);
  noseCockpitGroup.add(radome);

  // Crisp small slate-dark tip cap & silver pitot needle
  const tipCapGeo = trackGeo(new THREE.ConeGeometry(0.18, 0.62, 16));
  tipCapGeo.rotateX(-Math.PI / 2);
  const tipCap = new THREE.Mesh(tipCapGeo, darkMat);
  tipCap.position.set(0, -0.04, -5.66);
  noseCockpitGroup.add(tipCap);

  const pitotGeo = trackGeo(new THREE.CylinderGeometry(0.012, 0.026, 0.48, 8));
  pitotGeo.rotateX(-Math.PI / 2);
  const pitot = new THREE.Mesh(pitotGeo, titaniumEdgeMat);
  pitot.position.set(0, -0.04, -6.08);
  noseCockpitGroup.add(pitot);

  // Solid forward fuselage collar so detached nose wreckage reads heroically
  const noseCollarGeo = trackGeo(new THREE.CylinderGeometry(0.68, 0.94, 1.65, 20));
  noseCollarGeo.rotateX(Math.PI / 2);
  const noseCollar = enableShadow(new THREE.Mesh(noseCollarGeo, whiteCleanMat), false, true);
  noseCollar.position.set(0, 0.0, -3.12);
  noseCollar.scale.set(1.0, 0.72, 1.0);
  noseCockpitGroup.add(noseCollar);

  // Recessed cockpit tub & pilot silhouette
  const tubGeo = trackGeo(new THREE.BoxGeometry(0.98, 0.36, 2.35));
  const cockpitTub = new THREE.Mesh(tubGeo, intakeThroatMat);
  cockpitTub.position.set(0, 0.56, -1.35);
  noseCockpitGroup.add(cockpitTub);

  const seatBackGeo = trackGeo(new THREE.BoxGeometry(0.42, 0.48, 0.16));
  const seatBack = new THREE.Mesh(seatBackGeo, darkMat);
  seatBack.position.set(0, 0.84, -1.04);
  seatBack.rotation.x = -0.22;
  noseCockpitGroup.add(seatBack);

  const helmetGeo = trackGeo(new THREE.SphereGeometry(0.18, 14, 12));
  const helmet = new THREE.Mesh(helmetGeo, silverTrimMat);
  helmet.position.set(0, 1.06, -1.36);
  noseCockpitGroup.add(helmet);

  // Iconic warm golden-yellow cockpit collar wrapping cleanly around the sapphire bubble base!
  const collarRingGeo = trackGeo(new THREE.TorusGeometry(1.0, 0.125, 12, 32));
  collarRingGeo.rotateX(Math.PI / 2);
  const collarRing = enableShadow(new THREE.Mesh(collarRingGeo, goldMat), false, true);
  collarRing.position.set(0, 0.64, -1.25);
  collarRing.scale.set(0.76, 1.15, 1.66);
  noseCockpitGroup.add(collarRing);

  // Extra golden-yellow cockpit cheek fairings visible unmistakably from the rear chase cam
  const cheekGeo = trackGeo(new THREE.BoxGeometry(0.28, 0.25, 2.02));
  for (const s of [-1, 1]) {
    const cheek = enableShadow(new THREE.Mesh(cheekGeo, goldMat), false, true);
    cheek.position.set(s * 0.74, 0.69, -0.96);
    cheek.rotation.y = s * -0.10;
    cheek.rotation.z = s * -0.30;
    noseCockpitGroup.add(cheek);
  }

  // Glossy dark sapphire-blue teardrop bubble canopy
  const canopyGeo = trackGeo(createCanopyGeometry(THREE));
  const canopy = enableShadow(new THREE.Mesh(canopyGeo, canopyMat), false, true);
  canopy.position.set(0, 0.62, -1.26);
  canopy.renderOrder = 2;
  noseCockpitGroup.add(canopy);

  // Clean crisp canopy arch frame dividing windscreen & rear bubble
  const addCanopyFrame = (zPos, radiusX, radiusY, tube, tiltX, mat = whiteCleanMat) => {
    const bowGeo = trackGeo(new THREE.TorusGeometry(1.0, tube, 8, 28, Math.PI));
    const bow = enableShadow(new THREE.Mesh(bowGeo, mat), false, true);
    bow.position.set(0, 0.63, zPos);
    bow.scale.set(radiusX, radiusY, 1.0);
    bow.rotation.x = tiltX;
    noseCockpitGroup.add(bow);
  };
  addCanopyFrame(-1.92, 0.64, 0.80, 0.056, -0.34, whiteCleanMat);
  addCanopyFrame(-0.98, 0.72, 0.88, 0.048, 0.02, darkMat);

  // --- 3. Sculpted Side Air Intakes with Warm Gold Trim Lips ---
  const intakeCowlGeo = trackGeo(createIntakeCowlGeometry(THREE));
  const throatGeo = trackGeo(new THREE.BoxGeometry(0.62, 0.56, 0.28));
  const intakeGoldLipGeo = trackGeo(new THREE.BoxGeometry(0.76, 0.14, 0.34));

  for (const s of [-1, 1]) {
    const intakeGroup = new THREE.Group();
    intakeGroup.position.set(s * 1.18, -0.06, -1.42);
    intakeGroup.rotation.y = s * -0.06;

    intakeGroup.add(enableShadow(new THREE.Mesh(intakeCowlGeo, whiteCleanMat)));

    const throat = new THREE.Mesh(throatGeo, intakeThroatMat);
    throat.position.set(s * 0.02, -0.02, -0.10);
    intakeGroup.add(throat);

    const lipGold = enableShadow(new THREE.Mesh(intakeGoldLipGeo, goldMat), false, true);
    lipGold.position.set(s * 0.02, 0.34, -0.04);
    lipGold.rotation.z = s * -0.12;
    intakeGroup.add(lipGold);

    engineCoreGroup.add(intakeGroup);
  }

  // --- 4. Broad Swept Wings + Proud Golden Stripes + Crimson Tips + 6 Wing Missiles! ---
  const leftWingGeo = trackGeo(createMainWingGeometry(THREE, -1));
  const rightWingGeo = trackGeo(createMainWingGeometry(THREE, 1));
  const leftYellowGeo = trackGeo(createWingBandGeometry(THREE, -1, 3.00, 4.18, false));
  const rightYellowGeo = trackGeo(createWingBandGeometry(THREE, 1, 3.00, 4.18, false));
  const leftRedTipGeo = trackGeo(createWingBandGeometry(THREE, -1, 4.18, 5.62, true));
  const rightRedTipGeo = trackGeo(createWingBandGeometry(THREE, 1, 4.18, 5.62, true));
  const leftAileronGeo = trackGeo(createAileronGeometry(THREE, -1));
  const rightAileronGeo = trackGeo(createAileronGeometry(THREE, 1));

  const flapSeamGeo = trackGeo(new THREE.BoxGeometry(2.15, 0.036, 0.045));
  const panelLineGeo = trackGeo(new THREE.BoxGeometry(0.04, 0.036, 1.55));
  const navBulbGeo = trackGeo(new THREE.SphereGeometry(0.075, 10, 8));

  // Shared missile geometries (6 total: 3 under LEFT wing, 3 under RIGHT wing!)
  const pylonGeo = trackGeo(new THREE.BoxGeometry(0.11, 0.32, 1.12));
  const missileBodyGeo = trackGeo(new THREE.CylinderGeometry(0.135, 0.135, 1.48, 12));
  missileBodyGeo.rotateX(Math.PI / 2);
  const missileNoseGeo = trackGeo(new THREE.ConeGeometry(0.135, 0.44, 12));
  missileNoseGeo.rotateX(-Math.PI / 2);
  const missileGoldBandGeo = trackGeo(new THREE.CylinderGeometry(0.145, 0.145, 0.22, 12));
  missileGoldBandGeo.rotateX(Math.PI / 2);
  const missileGoldAftGeo = trackGeo(new THREE.CylinderGeometry(0.143, 0.143, 0.14, 12));
  missileGoldAftGeo.rotateX(Math.PI / 2);
  const missileFinGeo = trackGeo(new THREE.BoxGeometry(0.032, 0.26, 0.34));
  const missileNozzleGeo = trackGeo(new THREE.CircleGeometry(0.095, 10));

  function buildMissileVisual() {
    const mGroup = new THREE.Group();
    const body = enableShadow(new THREE.Mesh(missileBodyGeo, whiteCleanMat), true, true);
    mGroup.add(body);

    const nose = enableShadow(new THREE.Mesh(missileNoseGeo, crimsonMat), false, true);
    nose.position.z = -0.96;
    mGroup.add(nose);

    const bandFront = new THREE.Mesh(missileGoldBandGeo, goldMat);
    bandFront.position.z = -0.46;
    mGroup.add(bandFront);

    const bandAft = new THREE.Mesh(missileGoldAftGeo, goldMat);
    bandAft.position.z = 0.26;
    mGroup.add(bandAft);

    // 4 crisp crimson-red tail fins clearly visible from chase camera
    for (let f = 0; f < 4; f++) {
      const ang = (f * Math.PI) / 2 + Math.PI / 4;
      const fin = new THREE.Mesh(missileFinGeo, crimsonMat);
      fin.position.set(Math.sin(ang) * 0.17, Math.cos(ang) * 0.17, 0.56);
      fin.rotation.z = -ang;
      mGroup.add(fin);
    }

    const exhaustFace = new THREE.Mesh(missileNozzleGeo, afterburnerRimMat);
    exhaustFace.position.z = 0.746;
    mGroup.add(exhaustFace);

    return mGroup;
  }

  const makeGlowSpriteMat = (hex, opacity) => softParticle
    ? trackMat(new THREE.SpriteNodeMaterial({
        map: softParticle,
        color: hex,
        transparent: true,
        opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      }))
    : null;

  const glowSpriteMatLeft = makeGlowSpriteMat(colorCfg.NAV_LEFT, 0.72);
  const glowSpriteMatRight = makeGlowSpriteMat(colorCfg.NAV_RIGHT, 0.72);
  const glowSpriteMatTail = makeGlowSpriteMat(colorCfg.NAV_TAIL, 0.85);

  const wingPivots = [];
  const wingTipMarkers = [];
  const ailerons = [];

  // 3 missile slots per wing: index 0 = inner, 1 = mid, 2 = outer
  const leftMissiles = [];
  const rightMissiles = [];
  const missileReloadTimers = [[0, 0, 0], [0, 0, 0]];
  let explicitMissileCountMode = false;
  let nextLeftHardpoint = 2;
  let nextRightHardpoint = 2;

  for (const s of [-1, 1]) {
    const sideIdx = s === -1 ? 0 : 1;
    const wingPivot = new THREE.Group();
    wingPivot.name = s === -1 ? 'JetLeftWing' : 'JetRightWing';
    wingPivot.position.set(0, -0.02, 0);
    wingPivot.rotation.z = s * -0.022;

    // Main pearl-white wing
    const wingMesh = enableShadow(
      new THREE.Mesh(s === -1 ? leftWingGeo : rightWingGeo, skinMat)
    );
    wingPivot.add(wingMesh);

    // Proud golden-yellow chordwise wing stripe band (+0.052m proud top & bottom)
    const yellowBand = enableShadow(
      new THREE.Mesh(s === -1 ? leftYellowGeo : rightYellowGeo, goldMat),
      false,
      true
    );
    wingPivot.add(yellowBand);

    // Proud vibrant crimson-red wingtip cap (+0.052m proud top & bottom)
    const redTip = enableShadow(
      new THREE.Mesh(s === -1 ? leftRedTipGeo : rightRedTipGeo, crimsonMat),
      false,
      true
    );
    wingPivot.add(redTip);

    // Crisp subtle panel seam & flap groove accents cleanly proud on white inner wing
    const seamTop = new THREE.Mesh(flapSeamGeo, slatePanelMat);
    seamTop.position.set(s * 2.10, 0.195, 1.48);
    wingPivot.add(seamTop);

    const chordSeam = new THREE.Mesh(panelLineGeo, slatePanelMat);
    chordSeam.position.set(s * 2.18, 0.198, 0.52);
    wingPivot.add(chordSeam);

    // Animated outboard trailing-edge aileron
    const aileronPivot = new THREE.Group();
    aileronPivot.position.set(s * 3.16, -0.01, 1.80);
    const aileronMesh = enableShadow(
      new THREE.Mesh(s === -1 ? leftAileronGeo : rightAileronGeo, whiteCleanMat),
      false,
      true
    );
    aileronPivot.add(aileronMesh);
    wingPivot.add(aileronPivot);
    ailerons.push({ pivot: aileronPivot, side: s });

    // Wingtip nav lens & trail emitter
    const navBulb = new THREE.Mesh(navBulbGeo, s === -1 ? navLeftMat : navRightMat);
    navBulb.position.set(s * 5.66, 0.02, 1.05);
    wingPivot.add(navBulb);

    const navSpriteMat = s === -1 ? glowSpriteMatLeft : glowSpriteMatRight;
    if (navSpriteMat) {
      const halo = new THREE.Sprite(navSpriteMat);
      halo.position.copy(navBulb.position);
      halo.scale.set(0.62, 0.62, 1);
      wingPivot.add(halo);
    }

    const trailAnchor = new THREE.Object3D();
    trailAnchor.position.set(s * 5.62, 0.02, 1.56);
    wingPivot.add(trailAnchor);
    wingTipMarkers.push(trailAnchor);

    // 3 underwing pylons + chunky red-white-gold missiles clearly visible under yellow & red bands!
    const pylonDefs = [
      { x: 2.18, y: -0.66, z: 0.90 },
      { x: 3.16, y: -0.60, z: 1.08 },
      { x: 4.14, y: -0.54, z: 1.24 }
    ];
    const sideArr = sideIdx === 0 ? leftMissiles : rightMissiles;

    for (let m = 0; m < pylonDefs.length; m++) {
      const pd = pylonDefs[m];
      const pylon = enableShadow(new THREE.Mesh(pylonGeo, slatePanelMat), true, true);
      pylon.position.set(s * pd.x, pd.y + 0.30, pd.z + 0.04);
      pylon.scale.set(1.0, 1.25, 1.0);
      wingPivot.add(pylon);

      const missileMesh = buildMissileVisual();
      missileMesh.position.set(s * pd.x, pd.y, pd.z);
      missileMesh.scale.setScalar(1.22);
      wingPivot.add(missileMesh);

      const launchAnchor = new THREE.Object3D();
      launchAnchor.position.set(s * pd.x, pd.y, pd.z - 0.55);
      wingPivot.add(launchAnchor);

      sideArr.push({ mesh: missileMesh, anchor: launchAnchor });
    }

    airframe.add(wingPivot);
    wingPivots.push(wingPivot);
  }

  // --- 5. Swept Horizontal Tailplanes with Proud Crimson-Red Trailing/Tip Flashes ---
  const leftStabGeo = trackGeo(createStabilatorGeometry(THREE, -1));
  const rightStabGeo = trackGeo(createStabilatorGeometry(THREE, 1));
  const leftStabTipGeo = trackGeo(createStabilatorTipGeometry(THREE, -1));
  const rightStabTipGeo = trackGeo(createStabilatorTipGeometry(THREE, 1));
  const stabilators = [];

  for (const s of [-1, 1]) {
    const stabPivot = new THREE.Group();
    stabPivot.position.set(s * 0.96, -0.08, 3.18);
    stabPivot.rotation.z = s * -0.06;

    stabPivot.add(enableShadow(new THREE.Mesh(s === -1 ? leftStabGeo : rightStabGeo, whiteCleanMat)));
    stabPivot.add(enableShadow(new THREE.Mesh(s === -1 ? leftStabTipGeo : rightStabTipGeo, crimsonMat), false, true));

    engineCoreGroup.add(stabPivot);
    stabilators.push({ pivot: stabPivot, side: s });
  }

  // --- 6. Single Tall Dorsal Vertical Stabilizer Fin (Crimson-Red w/ Crisp White Panel Accent!) ---
  dorsalFinGroup.position.set(0, 0.72, 2.52);

  const dorsalFinGeo = trackGeo(createDorsalFinGeometry(THREE));
  const dorsalFinMesh = enableShadow(new THREE.Mesh(dorsalFinGeo, crimsonMat), true, true);
  dorsalFinGroup.add(dorsalFinMesh);

  // Crisp proud white side panel inset cleanly on both sides (+0.048 proud, zero z-fighting!)
  const dorsalPanelGeo = trackGeo(createDorsalFinPanelGeometry(THREE));
  const dorsalPanelMesh = enableShadow(new THREE.Mesh(dorsalPanelGeo, whiteCleanMat), false, true);
  dorsalFinGroup.add(dorsalPanelMesh);

  // Sleek dark-slate dorsal base fillet fairing + small golden root stripe
  const finRootGeo = trackGeo(new THREE.BoxGeometry(0.46, 0.14, 3.10));
  const finRoot = new THREE.Mesh(finRootGeo, whiteCleanMat);
  finRoot.position.set(0, 0.04, -0.25);
  dorsalFinGroup.add(finRoot);

  const finGoldAccentGeo = trackGeo(new THREE.BoxGeometry(0.36, 0.16, 0.85));
  const finGoldAccent = new THREE.Mesh(finGoldAccentGeo, goldMat);
  finGoldAccent.position.set(0, 0.22, -1.40);
  finGoldAccent.rotation.x = -0.35;
  dorsalFinGroup.add(finGoldAccent);

  // Animated central rudder kicking cleanly into turns
  const rudderGeo = trackGeo(createRudderGeometry(THREE));
  const rudderPivot = new THREE.Group();
  rudderPivot.position.set(0, 0.28, 1.32);
  rudderPivot.rotation.x = -0.09;
  rudderPivot.add(enableShadow(new THREE.Mesh(rudderGeo, crimsonMat), false, true));
  dorsalFinGroup.add(rudderPivot);

  // Crisp tail tip navigation beacon
  const tailBeaconGeo = trackGeo(new THREE.SphereGeometry(0.08, 10, 8));
  const tailStrobeMesh = new THREE.Mesh(tailBeaconGeo, navTailMat);
  tailStrobeMesh.position.set(0, 2.54, 0.82);
  dorsalFinGroup.add(tailStrobeMesh);

  let tailStrobeSprite = null;
  if (glowSpriteMatTail) {
    tailStrobeSprite = new THREE.Sprite(glowSpriteMatTail);
    tailStrobeSprite.position.set(0, 2.54, 0.82);
    tailStrobeSprite.scale.set(0.85, 0.85, 1);
    dorsalFinGroup.add(tailStrobeSprite);
  }

  // --- 7. Single HUGE Central Sculpted Turbine Nozzle + Roaring Orange-Gold-White Flame Plume ---
  const engineGroup = new THREE.Group();
  engineGroup.name = 'JetCentralEngine';
  engineGroup.position.set(0, 0.02, 4.30);

  const heatRingGeo = trackGeo(new THREE.CylinderGeometry(0.98, 0.94, 0.42, 32));
  heatRingGeo.rotateX(Math.PI / 2);
  const heatRing = enableShadow(new THREE.Mesh(heatRingGeo, nozzlePetalAltMat));
  heatRing.position.z = -0.08;
  engineGroup.add(heatRing);

  const nozzleShroudGeo = trackGeo(new THREE.CylinderGeometry(0.92, 0.78, 0.56, 32, 1, false));
  nozzleShroudGeo.rotateX(Math.PI / 2);
  const shroud = enableShadow(new THREE.Mesh(nozzleShroudGeo, nozzleOuterMat));
  shroud.position.z = 0.28;
  engineGroup.add(shroud);

  // 14 overlapping metallic gunmetal/titanium segmented petals
  const petalGeo = trackGeo(new THREE.BoxGeometry(0.32, 0.068, 0.66));
  const petalCount = 14;
  for (let p = 0; p < petalCount; p++) {
    const angle = (p / petalCount) * Math.PI * 2;
    const petal = enableShadow(
      new THREE.Mesh(petalGeo, p % 2 === 0 ? nozzleOuterMat : nozzlePetalAltMat),
      false,
      true
    );
    const r = 0.77;
    petal.position.set(Math.cos(angle) * r, Math.sin(angle) * r, 0.52);
    petal.rotation.z = angle + Math.PI / 2;
    petal.rotation.x = -0.18;
    engineGroup.add(petal);
  }

  // Brushed steel exhaust lip bezel ring
  const bezelGeo = trackGeo(new THREE.TorusGeometry(0.68, 0.056, 10, 32));
  const bezel = new THREE.Mesh(bezelGeo, titaniumEdgeMat);
  bezel.position.z = 0.68;
  engineGroup.add(bezel);

  // Recessed dark cavity + glowing white-hot -> molten amber-orange turbine disc
  const innerCavityGeo = trackGeo(new THREE.CylinderGeometry(0.65, 0.54, 0.75, 24, 1, true));
  innerCavityGeo.rotateX(Math.PI / 2);
  const cavity = new THREE.Mesh(innerCavityGeo, intakeThroatMat);
  cavity.position.z = 0.42;
  engineGroup.add(cavity);

  const turbineGlowMat = trackMat(createTurbineGlowNodeMaterial(THREE));
  const coreDiscGeo = trackGeo(new THREE.CircleGeometry(0.61, 28));
  const coreDisc = new THREE.Mesh(coreDiscGeo, turbineGlowMat);
  coreDisc.position.z = 0.46;
  engineGroup.add(coreDisc);

  const coreRingGeo = trackGeo(new THREE.TorusGeometry(0.50, 0.055, 8, 28));
  const coreRing = new THREE.Mesh(coreRingGeo, afterburnerCoreMat);
  coreRing.position.z = 0.60;
  engineGroup.add(coreRing);

  const rimRingGeo = trackGeo(new THREE.TorusGeometry(0.60, 0.045, 8, 28));
  const rimRing = new THREE.Mesh(rimRingGeo, afterburnerRimMat);
  rimRing.position.z = 0.67;
  engineGroup.add(rimRing);

  // Nozzle exhaust world marker
  const nozzleMarker = new THREE.Object3D();
  nozzleMarker.position.set(0, 0, 0.74);
  engineGroup.add(nozzleMarker);

  // Layered roaring orange-gold-white TSL exhaust plumes (stripped automatically on wreckage!)
  const outerPlumeGeo = trackGeo(new THREE.CylinderGeometry(0.10, 0.78, 6.20, 20, 12, true));
  outerPlumeGeo.rotateX(Math.PI / 2);
  outerPlumeGeo.translate(0, 0, 3.10);

  const midPlumeGeo = trackGeo(new THREE.CylinderGeometry(0.06, 0.56, 4.65, 16, 10, true));
  midPlumeGeo.rotateX(Math.PI / 2);
  midPlumeGeo.translate(0, 0, 2.325);

  const innerPlumeGeo = trackGeo(new THREE.CylinderGeometry(0.03, 0.36, 2.85, 14, 8, true));
  innerPlumeGeo.rotateX(Math.PI / 2);
  innerPlumeGeo.translate(0, 0, 1.425);

  const outerPlumeMat = trackMat(createExhaustNodeMaterial(THREE, 0xffaa22, 0xe83b0f, 0.94));
  const midPlumeMat = trackMat(createExhaustNodeMaterial(THREE, 0xffe866, 0xff7718, 0.96));
  const innerPlumeMat = trackMat(createExhaustNodeMaterial(THREE, 0xffffff, 0xffee88, 0.99));

  const outerPlume = new THREE.Mesh(outerPlumeGeo, outerPlumeMat);
  outerPlume.position.z = 0.56;
  outerPlume.renderOrder = 3;
  outerPlume.userData.isPlume = true;
  engineGroup.add(outerPlume);

  const midPlume = new THREE.Mesh(midPlumeGeo, midPlumeMat);
  midPlume.position.z = 0.54;
  midPlume.renderOrder = 4;
  midPlume.userData.isPlume = true;
  engineGroup.add(midPlume);

  const innerPlume = new THREE.Mesh(innerPlumeGeo, innerPlumeMat);
  innerPlume.position.z = 0.52;
  innerPlume.renderOrder = 5;
  innerPlume.userData.isPlume = true;
  engineGroup.add(innerPlume);

  // Additive molten orange-gold afterburner flare sprite so flame roars even straight-on from chase cam
  let burnerGlowSprite = null;
  if (softParticle) {
    const burnerSpriteMat = trackMat(new THREE.SpriteNodeMaterial({
      map: softParticle,
      color: 0xff881c,
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    }));
    burnerGlowSprite = new THREE.Sprite(burnerSpriteMat);
    burnerGlowSprite.position.set(0, 0, 1.35);
    burnerGlowSprite.scale.set(2.55, 2.35, 1);
    burnerGlowSprite.renderOrder = 6;
    burnerGlowSprite.userData.isPlume = true;
    engineGroup.add(burnerGlowSprite);
  }

  engineCoreGroup.add(engineGroup);

  // Warm orange-amber PointLight illuminating tailplanes & sunlit fuselage belly
  const burnerLight = new THREE.PointLight(0xff9630, 26, 46, 1.45);
  burnerLight.position.set(0, -0.1, 6.4);
  burnerLight.castShadow = false;
  airframe.add(burnerLight);

  // --- 8. Subtle High-Speed Transonic Vapor Ring (shimmering lightly at 900 m/s!) ---
  // After rotateX(PI/2): radiusBottom=0.60 sits at -Z (narrow front ring), radiusTop=4.10 flares aft to +Z
  const machConeGeo = trackGeo(new THREE.CylinderGeometry(4.10, 0.60, 2.55, 32, 1, true));
  machConeGeo.rotateX(Math.PI / 2);
  const machConeMat = trackMat(createMachConeNodeMaterial(THREE));
  const machCone = new THREE.Mesh(machConeGeo, machConeMat);
  machCone.position.set(0, 0.14, 1.15);
  machCone.renderOrder = 5;
  machCone.visible = false;
  airframe.add(machCone);

  // --- 9. World-Space Crisp White Curving Wingtip Contrails ---
  const trailMat = trackMat(createTrailNodeMaterial(THREE));
  const leftTrail = createWingTrail(THREE, 42, trailMat);
  const rightTrail = createWingTrail(THREE, 42, trailMat);
  trailGroup.add(leftTrail.mesh);
  trailGroup.add(rightTrail.mesh);

  // --- 10. Physics & Track-Local State (zero per-frame allocations) ---
  let lateralOffset = 0;
  let lateralVel = 0;
  let bank = 0;
  let yawSlip = 0;
  let pitchG = pitchLevel;
  let speedRatio = 0.0;
  let currentSpeed = baseSpeed;
  let currentCurvature = 0;
  let currentHalfWidth = baseHalfWidth;
  let surfaceDeflect = 0;
  let isActive = false;

  let inputLeft = false;
  let inputRight = false;

  // Pre-allocated scratch vectors
  const tmpTipWorld = new THREE.Vector3();
  const tmpWingUp = new THREE.Vector3();
  const tmpWingRight = new THREE.Vector3();
  const tmpVec = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpScale = new THREE.Vector3();
  const burnerColWarm = new THREE.Color(0xff9224);
  const burnerColHot = new THREE.Color(0xffd066);
  const burnerColTmp = new THREE.Color();

  function updateMissileReloads(dt) {
    if (explicitMissileCountMode || dt <= 0) return;
    for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
      const arr = sideIdx === 0 ? leftMissiles : rightMissiles;
      for (let i = 0; i < 3; i++) {
        if (missileReloadTimers[sideIdx][i] > 0) {
          missileReloadTimers[sideIdx][i] -= dt;
          if (missileReloadTimers[sideIdx][i] <= 0) {
            missileReloadTimers[sideIdx][i] = 0;
            arr[i].mesh.visible = true;
          }
        }
      }
    }
  }

  function updateVisuals(time, dt, emitTrails) {
    const bankNorm = Math.max(-1, Math.min(1, bank / Math.max(0.01, maxBank)));
    const bankAbs = Math.abs(bankNorm);

    // Organic supersonic airborne bob + crisp micro-vibration
    const vibAmp = 0.016 + speedRatio * 0.032 + bankAbs * 0.024;
    const bobY = Math.sin(time * 2.2) * 0.14 + Math.sin(time * 4.8) * 0.05 + Math.sin(time * 44.0) * vibAmp * 0.32;
    const microRoll = Math.sin(time * 1.7) * 0.008 + Math.sin(time * 32.0) * vibAmp * 0.10;
    const microPitch = Math.sin(time * 1.9 + 0.8) * 0.006;

    airframe.position.set(0, bobY, 0);
    airframe.rotation.set(pitchG + microPitch, yawSlip, bank + microRoll);

    // Smooth animated control surfaces responding to steering input + bank load
    const inputDir = (inputRight ? 1 : 0) - (inputLeft ? 1 : 0);
    const targetDeflect = inputDir !== 0 ? inputDir : bankNorm * 0.65;
    const defBlend = dt > 0 ? (1.0 - Math.exp(-16.0 * dt)) : 1.0;
    surfaceDeflect += (targetDeflect - surfaceDeflect) * defBlend;

    // Differential ailerons
    for (let i = 0; i < ailerons.length; i++) {
      const a = ailerons[i];
      a.pivot.rotation.x = a.side * surfaceDeflect * -0.34;
    }
    // Horizontal stabilators
    for (let i = 0; i < stabilators.length; i++) {
      const st = stabilators[i];
      st.pivot.rotation.x = Math.abs(surfaceDeflect) * 0.07 + st.side * surfaceDeflect * 0.14;
    }
    // Single dorsal rudder kicks into turns
    rudderPivot.rotation.y = -surfaceDeflect * 0.28;

    // Tail strobe
    const strobeCycle = time % 1.15;
    const strobeOn = strobeCycle < 0.06 || (strobeCycle > 0.14 && strobeCycle < 0.20);
    tailStrobeMesh.visible = strobeOn;
    if (tailStrobeSprite) tailStrobeSprite.visible = strobeOn;

    // Dynamic roaring TSL afterburner flames (white-hot -> amber -> molten orange)
    const power = 0.88 + speedRatio * 0.45 + bankAbs * 0.24;
    const plumeScaleZ = 0.96 + speedRatio * 0.48 + bankAbs * 0.26 + Math.sin(time * 40.0) * 0.08;
    const plumeScaleXY = 1.00 + speedRatio * 0.14 + bankAbs * 0.10 + Math.sin(time * 46.0) * 0.05;

    turbineGlowMat.userData.uniforms.uTime.value = time;
    outerPlumeMat.userData.uniforms.uTime.value = time;
    outerPlumeMat.userData.uniforms.uIntensity.value = 0.78 + power * 0.32;
    midPlumeMat.userData.uniforms.uTime.value = time;
    midPlumeMat.userData.uniforms.uIntensity.value = 0.84 + power * 0.30;
    innerPlumeMat.userData.uniforms.uTime.value = time;
    innerPlumeMat.userData.uniforms.uIntensity.value = 0.92 + power * 0.24;

    outerPlume.scale.set(plumeScaleXY, plumeScaleXY, plumeScaleZ);
    midPlume.scale.set(plumeScaleXY * 0.97, plumeScaleXY * 0.97, plumeScaleZ * 0.94);
    innerPlume.scale.set(plumeScaleXY * 0.94, plumeScaleXY * 0.94, plumeScaleZ * 0.88);
    if (burnerGlowSprite) {
      const flare = 0.94 + Math.sin(time * 44.0) * 0.08 + bankAbs * 0.12 + speedRatio * 0.14;
      burnerGlowSprite.scale.set(2.55 * flare, 2.35 * flare, 1);
    }

    // Dynamic warm orange-gold afterburner PointLight
    const flickerLight = 0.88 + Math.sin(time * 48.0) * 0.12;
    burnerLight.intensity = (22 + speedRatio * 16 + bankAbs * 10) * flickerLight;
    burnerColTmp.copy(burnerColWarm).lerp(burnerColHot, 0.28 + (Math.sin(time * 34.0) * 0.5 + 0.5) * 0.22);
    burnerLight.color.copy(burnerColTmp);

    // Subtle high-speed transonic vapor ring shimmering lightly at 900 m/s!
    const machStrength = isActive
      ? Math.max(0.08, Math.min(1.0, 0.14 + speedRatio * 0.42 + bankAbs * 0.44))
      : 0.0;
    if (machStrength > 0.04) {
      machCone.visible = true;
      machConeMat.userData.uniforms.uTime.value = time;
      machConeMat.userData.uniforms.uStrength.value = machStrength * 0.24;
      const coneScale = 0.96 + Math.sin(time * 26.0) * 0.04 + bankAbs * 0.10;
      machCone.scale.set(coneScale, coneScale, 0.88 + machStrength * 0.30);
    } else {
      machCone.visible = false;
    }

    updateMissileReloads(dt);

    if (emitTrails && dt > 0 && group.visible) {
      leftTrail.sampleTimer += dt;
      rightTrail.sampleTimer += dt;
    }
  }

  function reset() {
    lateralOffset = 0;
    lateralVel = 0;
    bank = 0;
    yawSlip = 0;
    pitchG = pitchLevel;
    speedRatio = 0.0;
    currentSpeed = baseSpeed;
    currentCurvature = 0;
    currentHalfWidth = baseHalfWidth;
    surfaceDeflect = 0;
    isActive = false;
    inputLeft = false;
    inputRight = false;

    explicitMissileCountMode = false;
    nextLeftHardpoint = 2;
    nextRightHardpoint = 2;
    for (let i = 0; i < 3; i++) {
      leftMissiles[i].mesh.visible = true;
      rightMissiles[i].mesh.visible = true;
      missileReloadTimers[0][i] = 0;
      missileReloadTimers[1][i] = 0;
    }

    group.position.set(0, worldCfg.ALTITUDE ?? 18, 0);
    group.rotation.set(0, 0, 0);
    group.visible = true;
    trailGroup.visible = true;

    leftTrail.reset();
    rightTrail.reset();
    updateVisuals(0, 0, false);
  }

  function setInput(left, right) {
    inputLeft = Boolean(left);
    inputRight = Boolean(right);
  }

  function setMissileCount(leftCount, rightCount) {
    explicitMissileCountMode = true;
    const lc = Math.max(0, Math.min(3, Math.round(leftCount ?? 3)));
    const rc = Math.max(0, Math.min(3, Math.round(rightCount ?? 3)));
    for (let i = 0; i < 3; i++) {
      leftMissiles[i].mesh.visible = i < lc;
      rightMissiles[i].mesh.visible = i < rc;
      missileReloadTimers[0][i] = 0;
      missileReloadTimers[1][i] = 0;
    }
  }

  function resolveSideIndex(side) {
    if (side === -1 || side === 'left' || side === 'L') return 0;
    if (side === 1 || side === 'right' || side === 'R') return 1;
    return 0;
  }

  function getMissileHardpoint(side = 'left', out = null) {
    group.updateMatrixWorld(true);
    const sideIdx = resolveSideIndex(side);
    const arr = sideIdx === 0 ? leftMissiles : rightMissiles;

    // Pick next visible missile pylon, cycling cleanly if all hidden
    let chosenIdx = sideIdx === 0 ? nextLeftHardpoint : nextRightHardpoint;
    for (let k = 0; k < 3; k++) {
      const idx = (chosenIdx - k + 3) % 3;
      if (arr[idx].mesh.visible) {
        chosenIdx = idx;
        break;
      }
    }
    if (sideIdx === 0) nextLeftHardpoint = (chosenIdx + 2) % 3;
    else nextRightHardpoint = (chosenIdx + 2) % 3;

    const target = out || new THREE.Vector3();
    if (typeof target.set === 'function') {
      arr[chosenIdx].anchor.getWorldPosition(target);
    } else {
      arr[chosenIdx].anchor.getWorldPosition(tmpVec);
      target.x = tmpVec.x;
      target.y = tmpVec.y;
      target.z = tmpVec.z;
    }
    return target;
  }

  function fireMissileVisual(side = 'left') {
    group.updateMatrixWorld(true);
    const sideIdx = resolveSideIndex(side);
    const arr = sideIdx === 0 ? leftMissiles : rightMissiles;

    // Outer-to-inner visual firing order
    let chosenIdx = -1;
    for (let i = 2; i >= 0; i--) {
      if (arr[i].mesh.visible) {
        chosenIdx = i;
        break;
      }
    }
    if (chosenIdx === -1) {
      chosenIdx = sideIdx === 0 ? nextLeftHardpoint : nextRightHardpoint;
      if (sideIdx === 0) nextLeftHardpoint = (chosenIdx + 2) % 3;
      else nextRightHardpoint = (chosenIdx + 2) % 3;
    } else if (!explicitMissileCountMode) {
      arr[chosenIdx].mesh.visible = false;
      missileReloadTimers[sideIdx][chosenIdx] = 1.35;
    }

    const pos = new THREE.Vector3();
    arr[chosenIdx].anchor.getWorldPosition(pos);
    return pos;
  }

  /**
   * Advances track-local lateral steering, curvature centrifugal force, banking, and control surfaces.
   */
  function update(
    dt,
    curvature = 0,
    speed = baseSpeed,
    isPlaying = false,
    isAutopilot = false,
    time = 0,
    targetLatOffset = 0
  ) {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    currentCurvature = Number.isFinite(curvature) ? curvature : 0;
    currentSpeed = Number.isFinite(speed) ? speed : baseSpeed;
    isActive = Boolean(isPlaying || isAutopilot);

    if (isActive) {
      const denom = Math.max(1, maxSpeed - baseSpeed);
      speedRatio = Math.max(0, Math.min(1, (currentSpeed - baseSpeed) / denom));

      // Centrifugal force: track curving RIGHT (curvature > 0) pushes jet LEFT (-R)
      const centrifugalAcc = -currentCurvature * currentSpeed * currentSpeed * CENTRIFUGAL_FACTOR * centrifugalScale;

      let acc = 0;
      if (isAutopilot) {
        const safeTarget = Math.max(-currentHalfWidth * 0.55, Math.min(currentHalfWidth * 0.55, targetLatOffset));
        const err = safeTarget - lateralOffset;
        const desiredVel = Math.max(-maxLatSpeed * 0.45, Math.min(maxLatSpeed * 0.45, err * 1.8));
        acc = (desiredVel - lateralVel) * 4.8;
      } else {
        const dir = (inputRight ? 1 : 0) - (inputLeft ? 1 : 0);
        const speedScale = Math.max(0.85, currentSpeed / Math.max(1, baseSpeed));
        const controlAccel = latAccel * speedScale * speedScale;
        acc = dir * controlAccel + centrifugalAcc;
      }

      lateralVel += (acc - lateralVel * latDrag) * safeDt;
      if (lateralVel > maxLatSpeed) lateralVel = maxLatSpeed;
      else if (lateralVel < -maxLatSpeed) lateralVel = -maxLatSpeed;

      lateralOffset += lateralVel * safeDt;

      // Natural banking roll: RIGHT (+vel) -> -rot.z; LEFT (-vel) -> +rot.z
      const velNorm = Math.max(-1, Math.min(1, lateralVel / Math.max(1, maxLatSpeed * 0.65)));
      const inputBias = (!isAutopilot) ? (((inputRight ? 1 : 0) - (inputLeft ? 1 : 0)) * 0.22) : 0;
      let targetBank = -(velNorm * 0.86 + inputBias) * maxBank;
      targetBank = Math.max(-maxBank, Math.min(maxBank, targetBank));
      if (Math.abs(targetBank) < rollDeadzone * 0.5) targetBank = 0;

      const bankBlend = 1.0 - Math.exp(-bankResponse * safeDt);
      bank += (targetBank - bank) * bankBlend;

      const targetYaw = -velNorm * yawFromBank;
      yawSlip += (targetYaw - yawSlip) * bankBlend;

      const targetPitch = pitchLevel + Math.abs(bank / Math.max(0.01, maxBank)) * pitchGLoad * 1.55;
      pitchG += (targetPitch - pitchG) * (1.0 - Math.exp(-7.5 * safeDt));
    }

    updateVisuals(time, safeDt, isActive);
  }

  /**
   * Positions root `group` on the curving track spline and syncs world-space white contrails.
   */
  function applyTrackPose(sample, time = 0) {
    if (!sample) return;
    const alt = (sample.y !== undefined && sample.y !== 0) ? sample.y : (worldCfg.ALTITUDE ?? 18);
    if (Number.isFinite(sample.halfWidth)) {
      currentHalfWidth = sample.halfWidth;
    }

    group.position.set(
      sample.x + sample.rx * lateralOffset,
      alt,
      sample.z + sample.rz * lateralOffset
    );
    group.rotation.order = 'YXZ';
    group.rotation.set(0, sample.yaw, 0);

    group.updateMatrixWorld(true);

    if (isActive && group.visible) {
      airframe.getWorldQuaternion(tmpQuat);
      tmpWingUp.set(0, 1, 0).applyQuaternion(tmpQuat);
      tmpWingRight.set(1, 0, 0).applyQuaternion(tmpQuat);
      const bankAbs = Math.min(1, Math.abs(bank) / Math.max(0.01, maxBank));
      const trailIntensity = 0.26 + speedRatio * 0.06 + Math.pow(bankAbs, 1.2) * 0.18;
      const trailWidth = 0.68 + speedRatio * 0.18 + bankAbs * 0.62;

      // High-frequency sampling for silky curved contrails at 900+ m/s
      const sampleInterval = 0.008;
      const lUx = tmpWingRight.x * 0.88 + tmpWingUp.x * 0.42;
      const lUy = tmpWingRight.y * 0.88 + tmpWingUp.y * 0.42;
      const lUz = tmpWingRight.z * 0.88 + tmpWingUp.z * 0.42;
      const lLen = Math.hypot(lUx, lUy, lUz) || 1;
      const rUx = tmpWingRight.x * 0.88 - tmpWingUp.x * 0.42;
      const rUy = tmpWingRight.y * 0.88 - tmpWingUp.y * 0.42;
      const rUz = tmpWingRight.z * 0.88 - tmpWingUp.z * 0.42;
      const rLen = Math.hypot(rUx, rUy, rUz) || 1;

      if (leftTrail.sampleTimer >= sampleInterval || leftTrail.filled === 0) {
        leftTrail.sampleTimer = 0;
        wingTipMarkers[0].getWorldPosition(tmpTipWorld);
        leftTrail.push(
          tmpTipWorld.x, tmpTipWorld.y, tmpTipWorld.z,
          lUx / lLen, lUy / lLen, lUz / lLen,
          trailWidth, trailIntensity
        );
      }
      if (rightTrail.sampleTimer >= sampleInterval || rightTrail.filled === 0) {
        rightTrail.sampleTimer = 0;
        wingTipMarkers[1].getWorldPosition(tmpTipWorld);
        rightTrail.push(
          tmpTipWorld.x, tmpTipWorld.y, tmpTipWorld.z,
          rUx / rLen, rUy / rLen, rUz / rLen,
          trailWidth, trailIntensity
        );
      }
      leftTrail.syncGeometry();
      rightTrail.syncGeometry();
    }

    turbineGlowMat.userData.uniforms.uTime.value = time;
    outerPlumeMat.userData.uniforms.uTime.value = time;
    midPlumeMat.userData.uniforms.uTime.value = time;
    innerPlumeMat.userData.uniforms.uTime.value = time;
    if (machCone.visible) {
      machConeMat.userData.uniforms.uTime.value = time;
    }
  }

  function applyTrackFrame(sample, time = 0, isCrashing = false) {
    if (isCrashing) {
      group.updateMatrixWorld(true);
      return;
    }
    applyTrackPose(sample, time);
  }

  function getLateralOffset() {
    return lateralOffset;
  }

  function getLateralVel() {
    return lateralVel;
  }

  function getBank() {
    return bank;
  }

  function getSpeedRatio() {
    return speedRatio;
  }

  function getWorldPosition(out) {
    if (out && typeof out.set === 'function') {
      return group.getWorldPosition(out);
    }
    const target = out || tmpVec;
    group.getWorldPosition(tmpVec);
    target.x = tmpVec.x;
    target.y = tmpVec.y;
    target.z = tmpVec.z;
    return target;
  }

  function getNozzleWorldPositions(outLeft, outRight) {
    group.updateMatrixWorld(true);
    if (outLeft) nozzleMarker.getWorldPosition(outLeft);
    if (outRight) nozzleMarker.getWorldPosition(outRight);
    return { left: outLeft, right: outRight };
  }

  function getTrailWorldPoints(outLeft, outRight) {
    group.updateMatrixWorld(true);
    if (outLeft) wingTipMarkers[0].getWorldPosition(outLeft);
    if (outRight) wingTipMarkers[1].getWorldPosition(outRight);
    return { left: outLeft, right: outRight };
  }

  function setVisible(visible) {
    const v = Boolean(visible);
    group.visible = v;
    trailGroup.visible = v;
  }

  /**
   * Produces 5 real, detailed 3D wreckage chunks cloned from the jet's exact current world pose
   * (`nose_cockpit`, `left_wing`, `right_wing`, `tail_fin`, `engine_core`) with live plumes stripped.
   */
  function detachWreckageParts() {
    group.updateMatrixWorld(true);

    const defs = [
      {
        name: 'wreck_nose_cockpit',
        kind: 'nose_cockpit',
        source: noseCockpitGroup,
        radius: 1.65,
        mass: 1.2,
        outward: new THREE.Vector3(0.0, 0.36, -1.0).normalize(),
        spinBias: new THREE.Vector3(2.8, 1.5, 1.1)
      },
      {
        name: 'wreck_left_wing',
        kind: 'left_wing',
        source: wingPivots[0],
        radius: 2.55,
        mass: 1.05,
        outward: new THREE.Vector3(-0.95, 0.30, 0.14).normalize(),
        spinBias: new THREE.Vector3(1.5, -2.6, 4.1)
      },
      {
        name: 'wreck_right_wing',
        kind: 'right_wing',
        source: wingPivots[1],
        radius: 2.55,
        mass: 1.05,
        outward: new THREE.Vector3(0.95, 0.30, 0.14).normalize(),
        spinBias: new THREE.Vector3(-1.7, 2.5, -3.9)
      },
      {
        name: 'wreck_tail_fin',
        kind: 'tail_fin',
        source: dorsalFinGroup,
        radius: 1.35,
        mass: 0.65,
        outward: new THREE.Vector3(0.18, 0.96, 0.25).normalize(),
        spinBias: new THREE.Vector3(3.6, 2.8, 4.4)
      },
      {
        name: 'wreck_engine_core',
        kind: 'engine_core',
        source: engineCoreGroup,
        radius: 2.25,
        mass: 2.45,
        outward: new THREE.Vector3(0.0, 0.18, 0.96).normalize(),
        spinBias: new THREE.Vector3(1.9, 1.1, 2.1)
      }
    ];

    const airframeQuat = airframe.getWorldQuaternion(new THREE.Quaternion());
    const parts = [];

    for (let i = 0; i < defs.length; i++) {
      const def = defs[i];
      const clone = def.source.clone(true);
      clone.name = def.name;
      clone.visible = true;

      // Strip live exhaust plumes from detached dead wreckage
      const toRemove = [];
      clone.traverse((node) => {
        if (node.userData && node.userData.isPlume) {
          toRemove.push(node);
        }
      });
      for (let j = 0; j < toRemove.length; j++) {
        if (toRemove[j].parent) toRemove[j].parent.remove(toRemove[j]);
      }

      const worldPos = new THREE.Vector3();
      const worldQuat = new THREE.Quaternion();
      def.source.getWorldPosition(worldPos);
      def.source.getWorldQuaternion(worldQuat);
      def.source.getWorldScale(tmpScale);

      const wrapper = new THREE.Group();
      wrapper.name = def.name;
      wrapper.position.copy(worldPos);
      wrapper.quaternion.copy(worldQuat);
      wrapper.scale.copy(tmpScale);
      clone.position.set(0, 0, 0);
      clone.quaternion.identity();
      clone.scale.set(1, 1, 1);
      wrapper.add(clone);
      wrapper.updateMatrixWorld(true);

      const outwardDir = def.outward.clone().applyQuaternion(airframeQuat).normalize();

      parts.push({
        name: def.name,
        kind: def.kind,
        object: wrapper,
        mesh: wrapper,
        group: wrapper,
        position: worldPos,
        quaternion: worldQuat,
        radius: def.radius,
        mass: def.mass,
        spinBias: def.spinBias.clone(),
        outwardDir
      });
    }

    return parts;
  }

  function dispose() {
    leftTrail.dispose();
    rightTrail.dispose();
    for (let i = 0; i < disposableGeos.length; i++) {
      disposableGeos[i].dispose();
    }
    for (let i = 0; i < disposableMats.length; i++) {
      disposableMats[i].dispose();
    }
  }

  reset();

  return {
    group,
    trailGroup,
    reset,
    setInput,
    update,
    applyTrackPose,
    applyTrackFrame,
    getLateralOffset,
    getLateralVel,
    getBank,
    getSpeedRatio,
    getWorldPosition,
    getNozzleWorldPositions,
    getTrailWorldPoints,
    getMissileHardpoint,
    setMissileCount,
    fireMissileVisual,
    setVisible,
    detachWreckageParts,
    dispose
  };
}
