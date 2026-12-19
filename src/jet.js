import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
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
 * Ensures every BufferGeometry carries a valid normal attribute.
 */
function ensureNormals(geometry) {
  if (!geometry.attributes.normal) {
    geometry.computeVertexNormals();
  }
  return geometry;
}

/**
 * Builds a tiny NearestFilter RGBA DataTexture PBR palette (albedo, roughness, metalness, emissive)
 * so untextured opaque sub-group parts merge into single draw calls with exact per-swatch properties.
 */
function createJetPalette(THREE, swatches, trackTexture) {
  // Power-of-2 width for universal WebGL2 compatibility
  let width = 1;
  while (width < swatches.length) width *= 2;

  const albedoData = new Uint8Array(width * 4);
  const roughData = new Uint8Array(width * 4);
  const metalData = new Uint8Array(width * 4);
  const emissiveData = new Uint8Array(width * 4);
  const rgb = { r: 0, g: 0, b: 0 };
  const tmpColor = new THREE.Color();
  const uMap = Object.create(null);

  const toByte = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));

  for (let i = 0; i < width; i++) {
    const sw = swatches[Math.min(i, swatches.length - 1)];
    const off = i * 4;

    tmpColor.set(sw.color ?? 0xffffff);
    if (sw.colorScale !== undefined) tmpColor.multiplyScalar(sw.colorScale);
    tmpColor.getRGB(rgb, THREE.SRGBColorSpace);
    albedoData[off] = toByte(rgb.r);
    albedoData[off + 1] = toByte(rgb.g);
    albedoData[off + 2] = toByte(rgb.b);
    albedoData[off + 3] = 255;

    const roughByte = toByte(sw.roughness ?? 0.5);
    roughData[off] = roughByte;
    roughData[off + 1] = roughByte;
    roughData[off + 2] = roughByte;
    roughData[off + 3] = 255;

    const metalByte = toByte(sw.metalness ?? 0.0);
    metalData[off] = metalByte;
    metalData[off + 1] = metalByte;
    metalData[off + 2] = metalByte;
    metalData[off + 3] = 255;

    if (sw.emissive !== undefined && sw.emissive !== null) {
      tmpColor.set(sw.emissive);
      if (sw.emissiveScale !== undefined) tmpColor.multiplyScalar(sw.emissiveScale);
      tmpColor.getRGB(rgb, THREE.SRGBColorSpace);
      emissiveData[off] = toByte(rgb.r);
      emissiveData[off + 1] = toByte(rgb.g);
      emissiveData[off + 2] = toByte(rgb.b);
    } else {
      emissiveData[off] = 0;
      emissiveData[off + 1] = 0;
      emissiveData[off + 2] = 0;
    }
    emissiveData[off + 3] = 255;

    if (i < swatches.length) {
      uMap[sw.key] = (i + 0.5) / width;
    }
  }

  const makeTex = (data, colorSpace) => {
    const tex = new THREE.DataTexture(data, width, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.colorSpace = colorSpace;
    tex.needsUpdate = true;
    return trackTexture(tex);
  };

  return {
    u: uMap,
    albedoMap: makeTex(albedoData, THREE.SRGBColorSpace),
    roughnessMap: makeTex(roughData, THREE.NoColorSpace),
    metalnessMap: makeTex(metalData, THREE.NoColorSpace),
    emissiveMap: makeTex(emissiveData, THREE.SRGBColorSpace)
  };
}

/**
 * Composes a Matrix4 from optional position [x,y,z], XYZ euler rotation [rx,ry,rz],
 * scale (number or [sx,sy,sz]), and optional parent Matrix4.
 */
function makeTransformMatrix(THREE, pos = null, rot = null, scale = null, parentMatrix = null) {
  const m = new THREE.Matrix4();
  const p = pos ? new THREE.Vector3(pos[0], pos[1], pos[2]) : new THREE.Vector3(0, 0, 0);
  const q = rot
    ? new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2], 'XYZ'))
    : new THREE.Quaternion();
  const s = scale === null || scale === undefined
    ? new THREE.Vector3(1, 1, 1)
    : (typeof scale === 'number'
      ? new THREE.Vector3(scale, scale, scale)
      : new THREE.Vector3(scale[0], scale[1], scale[2]));
  m.compose(p, q, s);
  if (parentMatrix) m.premultiply(parentMatrix);
  return m;
}

/**
 * Clones/unindexes a geometry, bakes an optional transform, strips mismatched attributes,
 * and optionally stamps constant palette UVs or linear vertex colors before merging.
 */
function prepareGeometryPart(THREE, sourceGeo, matrix = null, swatchU = null, linearColor = null) {
  const g = sourceGeo.index ? sourceGeo.toNonIndexed() : sourceGeo.clone();
  ensureNormals(g);
  if (matrix) g.applyMatrix4(matrix);

  const count = g.attributes.position.count;
  const keepUv = true;
  const keepColor = linearColor !== null;

  for (const attrName of Object.keys(g.attributes)) {
    if (attrName === 'position' || attrName === 'normal') continue;
    if (attrName === 'uv' && keepUv) continue;
    if (attrName === 'color' && keepColor) continue;
    g.deleteAttribute(attrName);
  }

  if (swatchU !== null) {
    const uvs = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      uvs[i * 2] = swatchU;
      uvs[i * 2 + 1] = 0.5;
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  } else if (!g.attributes.uv) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }

  if (linearColor !== null) {
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = linearColor.r;
      colors[i * 3 + 1] = linearColor.g;
      colors[i * 3 + 2] = linearColor.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }

  return g;
}

/**
 * Merges prepared non-indexed BufferGeometries, disposes intermediates, and tracks result.
 */
function mergeGeometryParts(parts, trackGeo) {
  const merged = mergeGeometries(parts, false);
  for (let i = 0; i < parts.length; i++) {
    parts[i].dispose();
  }
  if (!merged) {
    throw new Error('mergeGeometries failed: incompatible BufferGeometry attributes');
  }
  return trackGeo(merged);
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
 * Lean GLSL ShaderMaterial roaring orange-gold-white turbine afterburner plume with flickering tongues.
 */
function createExhaustShaderMaterial(THREE, innerColorHex, outerColorHex, maxAlpha = 0.94) {
  const uniforms = {
    uTime: { value: 0.0 },
    uIntensity: { value: 0.95 },
    uInnerColor: { value: new THREE.Color(innerColorHex) },
    uOuterColor: { value: new THREE.Color(outerColorHex) },
    uMaxAlpha: { value: maxAlpha }
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vUv = uv;
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPosition.xyz);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      uniform vec3 uInnerColor;
      uniform vec3 uOuterColor;
      uniform float uMaxAlpha;

      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        // CylinderGeometry.rotateX(PI/2) puts v=0 at nozzle exit (-Z) and v=1 at flame tip (+Z)
        float axial = 1.0 - vUv.y;
        float rim = abs(dot(normalize(vNormalView), normalize(vViewDir)));
        float coreFalloff = pow(clamp(rim, 0.0, 1.0), 0.72) * 0.82 + 0.18;

        float wave = sin(axial * 20.0 + uTime * 52.0) * 0.5 + 0.5;
        float streak = sin(vUv.x * 37.699 + uTime * 30.0) * 0.5 + 0.5;
        float diamondWave = max(0.0, sin((1.0 - axial) * 16.0 - uTime * 18.0));
        float diamonds = pow(diamondWave, 3.2) * smoothstep(0.08, 0.88, axial);
        float flicker = 0.86 + sin(uTime * 62.0 + vUv.x * 12.566) * 0.14;

        float alphaBase = smoothstep(0.0, 0.54, axial)
          * coreFalloff
          * uIntensity
          * flicker
          * (0.78 + wave * 0.14 + streak * 0.08);

        float colorMix = clamp(
          smoothstep(0.16, 0.82, axial * (0.72 + coreFalloff * 0.50)) + diamonds * 0.45,
          0.0,
          1.0
        );
        vec3 finalCol = mix(uOuterColor, uInnerColor, colorMix) * (1.48 + diamonds * 0.82);

        gl_FragColor = vec4(finalCol, clamp(alphaBase, 0.0, uMaxAlpha));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide
  });
  mat.userData.uniforms = uniforms;
  return mat;
}

/**
 * Lean GLSL ShaderMaterial glowing molten radial turbine core disc (white-hot -> amber -> molten orange).
 */
function createTurbineGlowShaderMaterial(THREE) {
  const uniforms = {
    uTime: { value: 0.0 }
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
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
        vec2 centered = (vUv - 0.5) * 2.0;
        float r = clamp(length(centered), 0.0, 1.0);

        float pulse = 0.92 + sin(uTime * 36.0) * 0.08;
        vec3 whiteHot = vec3(1.0, 0.99, 0.88);
        vec3 moltenGold = vec3(1.0, 0.70, 0.16);
        vec3 moltenOrange = vec3(0.98, 0.30, 0.06);

        vec3 innerMix = mix(whiteHot, moltenGold, smoothstep(0.10, 0.58, r));
        vec3 fullCol = mix(innerMix, moltenOrange, smoothstep(0.54, 0.96, r)) * (pulse * 1.55);

        gl_FragColor = vec4(fullCol, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    side: THREE.DoubleSide
  });
  mat.userData.uniforms = uniforms;
  return mat;
}

/**
 * Lean GLSL ShaderMaterial subtle high-speed transonic vapor ring shimmering lightly at 900 m/s.
 */
function createMachConeShaderMaterial(THREE) {
  const uniforms = {
    uTime: { value: 0.0 },
    uStrength: { value: 0.0 }
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vUv = uv;
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPosition.xyz);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uStrength;

      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        // Narrow front shock ring at v=0 (-Z), flared dissipating skirt at v=1 (+Z)
        float axial = vUv.y;
        float frontEdge = smoothstep(0.0, 0.18, axial);
        float backFade = smoothstep(1.0, 0.35, axial);
        float streak = sin(vUv.x * 37.699 + uTime * 26.0) * 0.18
          + sin(vUv.x * 18.849 - uTime * 18.0) * 0.14
          + 0.68;
        float rim = abs(dot(normalize(vNormalView), normalize(vViewDir)));
        float grazing = pow(clamp(1.0 - rim, 0.0, 1.0), 0.72) * 0.65 + 0.35;

        float alpha = clamp(frontEdge * backFade * streak * grazing * uStrength, 0.0, 0.34);
        gl_FragColor = vec4(vec3(0.92, 0.97, 1.0), alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide
  });
  mat.userData.uniforms = uniforms;
  return mat;
}

/**
 * Lean GLSL ShaderMaterial delicate, feathered wispy ribbon material for world-space wingtip contrails.
 */
function createTrailShaderMaterial(THREE) {
  const uniforms = {
    uColor: { value: new THREE.Color(0xf2f8ff) }
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      attribute float aAlpha;
      attribute float aEdge;
      varying float vAlpha;
      varying float vEdge;

      void main() {
        vAlpha = aAlpha;
        vEdge = aEdge;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying float vAlpha;
      varying float vEdge;

      void main() {
        // Soft Gaussian core feathered smoothly to exact 0.0 at ribbon edges — wispy mist, never laser lines
        float c = vEdge * 2.0 - 1.0;
        float gauss = exp(-(c * c) * 3.8);
        float borderZero = clamp(1.0 - abs(c), 0.0, 1.0);
        float edgeFade = gauss * pow(borderZero, 0.65);

        float alpha = clamp(vAlpha * edgeFade, 0.0, 0.42);
        gl_FragColor = vec4(uColor, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  mat.userData.uniforms = uniforms;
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
  mesh.castShadow = false;
  mesh.receiveShadow = false;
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
        const fade = Math.pow(Math.max(0, 1.0 - lifeT), 2.35);

        const cx = this.wx[bufIdx];
        const cy = this.wy[bufIdx];
        const cz = this.wz[bufIdx];

        const halfW = this.wWidth[bufIdx] * (1.0 + lifeT * 3.80) * 0.5;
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

        const attachFade = i === 0 ? 0.25 : (i === 1 ? 0.72 : 1.0);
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
  const disposableTextures = [];
  const trackGeo = (g) => {
    disposableGeos.push(g);
    return g;
  };
  const trackMat = (m) => {
    disposableMats.push(m);
    return m;
  };
  const trackTexture = (t) => {
    disposableTextures.push(t);
    return t;
  };

  // --- Pure Native Three.js Materials (WebGL2 60 FPS) ---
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
  const skinMat = trackMat(new THREE.MeshStandardMaterial(skinOpts));

  // Shared PBR palette DataTexture preserving exact per-swatch color, roughness, metalness & emissive
  const palette = createJetPalette(THREE, [
    { key: 'whiteClean',     color: 0xf4f7fb,                        roughness: 0.26, metalness: 0.18 },
    { key: 'silverTrim',     color: 0xc8d3e0,                        roughness: 0.30, metalness: 0.42 },
    { key: 'slatePanel',     color: 0x3b4858,                        roughness: 0.42, metalness: 0.38 },
    { key: 'dark',           color: colorCfg.JET_DARK ?? 0x1c2633,   roughness: 0.50, metalness: 0.32 },
    { key: 'intakeThroat',   color: 0x0a0f16,                        roughness: 0.95, metalness: 0.08 },
    { key: 'gold',           color: colorCfg.JET_GOLD ?? 0xf5bd1f,   roughness: 0.22, metalness: 0.24 },
    { key: 'crimson',        color: colorCfg.JET_ACCENT ?? 0xe02f2b, roughness: 0.22, metalness: 0.20 },
    { key: 'nozzleOuter',    color: colorCfg.JET_NOZZLE ?? 0x2b333d, roughness: 0.28, metalness: 0.86 },
    { key: 'nozzlePetalAlt', color: 0x5c6878,                        roughness: 0.24, metalness: 0.90 },
    { key: 'titaniumEdge',   color: 0xaab6c4,                        roughness: 0.20, metalness: 0.84 },
    { key: 'missileExhaust', color: 0x000000, roughness: 1.0, metalness: 0.0, emissive: 0xff9d24, emissiveScale: 0.90 },
    { key: 'navLeft',        color: 0x000000, roughness: 1.0, metalness: 0.0, emissive: colorCfg.NAV_LEFT },
    { key: 'navRight',       color: 0x000000, roughness: 1.0, metalness: 0.0, emissive: colorCfg.NAV_RIGHT }
  ], trackTexture);
  const swU = palette.u;

  const paletteMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: palette.albedoMap,
    roughness: 1.0,
    roughnessMap: palette.roughnessMap,
    metalness: 1.0,
    metalnessMap: palette.metalnessMap,
    emissive: 0xffffff,
    emissiveIntensity: 1.0,
    emissiveMap: palette.emissiveMap,
    envMapIntensity: 1.20
  }));

  // Shares the exact same 4 tiny palette textures, tuned with higher envMapIntensity for the metallic nozzle
  const nozzlePaletteMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: palette.albedoMap,
    roughness: 1.0,
    roughnessMap: palette.roughnessMap,
    metalness: 1.0,
    metalnessMap: palette.metalnessMap,
    emissive: 0xffffff,
    emissiveIntensity: 1.0,
    emissiveMap: palette.emissiveMap,
    envMapIntensity: 1.52
  }));

  // Glossy dark sapphire-blue teardrop bubble cockpit canopy (matching reference hero shot!)
  const canopyMat = trackMat(new THREE.MeshPhysicalMaterial({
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
    envMapIntensity: 2.6
  }));

  // Single additive vertex-colored material for merged core + rim afterburner rings
  // (vertex colors are premultiplied by original opacities 0.96 / 0.90 in linear space)
  const afterburnerRingsMat = trackMat(new THREE.MeshBasicMaterial({
    color: 0xffffff,
    vertexColors: true,
    transparent: true,
    opacity: 1.0,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  }));

  const navTailMat = trackMat(new THREE.MeshBasicMaterial({ color: colorCfg.NAV_TAIL }));

  const enableShadow = (mesh, cast = true, receive = true) => {
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    return mesh;
  };

  // --- 1. Sculpted Chunky-Sleek Lofted Fuselage (engineCoreGroup) ---
  const fuselageGeo = trackGeo(createLoftedFuselage(THREE));
  const fuselage = enableShadow(new THREE.Mesh(fuselageGeo, skinMat));
  engineCoreGroup.add(fuselage);

  const engineAirframeParts = [];

  // Subtle sculpted upper deck shoulders connecting cockpit cleanly to rear fin
  const spineShape = new THREE.Shape();
  spineShape.moveTo(0, 0.56);
  spineShape.lineTo(0.46, 0.36);
  spineShape.lineTo(0.70, 0.0);
  spineShape.lineTo(-0.70, 0.0);
  spineShape.lineTo(-0.46, 0.36);
  spineShape.closePath();

  const spineGeo = new THREE.ExtrudeGeometry(spineShape, {
    depth: 3.85,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.05,
    bevelSegments: 2
  });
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
  engineAirframeParts.push(
    prepareGeometryPart(THREE, spineGeo, makeTransformMatrix(THREE, [0, 0.58, -0.02]), swU.whiteClean)
  );
  spineGeo.dispose();

  // Subtle dark panel seams along the rear fuselage flanking the dorsal fin
  const deckSeamGeo = new THREE.BoxGeometry(0.045, 0.04, 2.55);
  for (const s of [-1, 1]) {
    engineAirframeParts.push(
      prepareGeometryPart(
        THREE,
        deckSeamGeo,
        makeTransformMatrix(THREE, [s * 0.58, 0.86, 1.85], [0.045, s * -0.08, 0]),
        swU.slatePanel
      )
    );
  }
  deckSeamGeo.dispose();

  // --- 2. Nose Cone, Warm Golden-Yellow Cockpit Collar & Glossy Sapphire Bubble Canopy ---
  const noseStaticParts = [];

  const radomeGeo = new THREE.ConeGeometry(0.46, 1.88, 24);
  radomeGeo.rotateX(-Math.PI / 2);
  noseStaticParts.push(
    prepareGeometryPart(
      THREE,
      radomeGeo,
      makeTransformMatrix(THREE, [0, -0.04, -4.88], null, [1.04, 0.90, 1.0]),
      swU.whiteClean
    )
  );
  radomeGeo.dispose();

  // Crisp small slate-dark tip cap & silver pitot needle
  const tipCapGeo = new THREE.ConeGeometry(0.18, 0.62, 16);
  tipCapGeo.rotateX(-Math.PI / 2);
  noseStaticParts.push(
    prepareGeometryPart(THREE, tipCapGeo, makeTransformMatrix(THREE, [0, -0.04, -5.66]), swU.dark)
  );
  tipCapGeo.dispose();

  const pitotGeo = new THREE.CylinderGeometry(0.012, 0.026, 0.48, 8);
  pitotGeo.rotateX(-Math.PI / 2);
  noseStaticParts.push(
    prepareGeometryPart(THREE, pitotGeo, makeTransformMatrix(THREE, [0, -0.04, -6.08]), swU.titaniumEdge)
  );
  pitotGeo.dispose();

  // Solid forward fuselage collar so detached nose wreckage reads heroically
  const noseCollarGeo = new THREE.CylinderGeometry(0.68, 0.94, 1.65, 20);
  noseCollarGeo.rotateX(Math.PI / 2);
  noseStaticParts.push(
    prepareGeometryPart(
      THREE,
      noseCollarGeo,
      makeTransformMatrix(THREE, [0, 0.0, -3.12], null, [1.0, 0.72, 1.0]),
      swU.whiteClean
    )
  );
  noseCollarGeo.dispose();

  // Recessed cockpit tub & pilot silhouette
  const tubGeo = new THREE.BoxGeometry(0.98, 0.36, 2.35);
  noseStaticParts.push(
    prepareGeometryPart(THREE, tubGeo, makeTransformMatrix(THREE, [0, 0.56, -1.35]), swU.intakeThroat)
  );
  tubGeo.dispose();

  const seatBackGeo = new THREE.BoxGeometry(0.42, 0.48, 0.16);
  noseStaticParts.push(
    prepareGeometryPart(THREE, seatBackGeo, makeTransformMatrix(THREE, [0, 0.84, -1.04], [-0.22, 0, 0]), swU.dark)
  );
  seatBackGeo.dispose();

  const helmetGeo = new THREE.SphereGeometry(0.18, 14, 12);
  noseStaticParts.push(
    prepareGeometryPart(THREE, helmetGeo, makeTransformMatrix(THREE, [0, 1.06, -1.36]), swU.silverTrim)
  );
  helmetGeo.dispose();

  // Iconic warm golden-yellow cockpit collar wrapping cleanly around the sapphire bubble base!
  const collarRingGeo = new THREE.TorusGeometry(1.0, 0.125, 12, 32);
  collarRingGeo.rotateX(Math.PI / 2);
  noseStaticParts.push(
    prepareGeometryPart(
      THREE,
      collarRingGeo,
      makeTransformMatrix(THREE, [0, 0.64, -1.25], null, [0.76, 1.15, 1.66]),
      swU.gold
    )
  );
  collarRingGeo.dispose();

  // Extra golden-yellow cockpit cheek fairings visible unmistakably from the rear chase cam
  const cheekGeo = new THREE.BoxGeometry(0.28, 0.25, 2.02);
  for (const s of [-1, 1]) {
    noseStaticParts.push(
      prepareGeometryPart(
        THREE,
        cheekGeo,
        makeTransformMatrix(THREE, [s * 0.74, 0.69, -0.96], [0, s * -0.10, s * -0.30]),
        swU.gold
      )
    );
  }
  cheekGeo.dispose();

  // Clean crisp canopy arch frame dividing windscreen & rear bubble
  const addCanopyFrame = (zPos, radiusX, radiusY, tube, tiltX, swatchKey) => {
    const bowGeo = new THREE.TorusGeometry(1.0, tube, 8, 28, Math.PI);
    noseStaticParts.push(
      prepareGeometryPart(
        THREE,
        bowGeo,
        makeTransformMatrix(THREE, [0, 0.63, zPos], [tiltX, 0, 0], [radiusX, radiusY, 1.0]),
        swU[swatchKey]
      )
    );
    bowGeo.dispose();
  };
  addCanopyFrame(-1.92, 0.64, 0.80, 0.056, -0.34, 'whiteClean');
  addCanopyFrame(-0.98, 0.72, 0.88, 0.048, 0.02, 'dark');

  const noseStaticGeo = mergeGeometryParts(noseStaticParts, trackGeo);
  const noseStaticMesh = enableShadow(new THREE.Mesh(noseStaticGeo, paletteMat), true, true);
  noseCockpitGroup.add(noseStaticMesh);

  // Glossy dark sapphire-blue teardrop bubble canopy (separate MeshPhysicalMaterial for clearcoat/iridescence)
  const canopyGeo = trackGeo(createCanopyGeometry(THREE));
  const canopy = enableShadow(new THREE.Mesh(canopyGeo, canopyMat), false, true);
  canopy.position.set(0, 0.62, -1.26);
  canopy.renderOrder = 2;
  noseCockpitGroup.add(canopy);

  // --- 3. Sculpted Side Air Intakes with Warm Gold Trim Lips (merged into engineAirframeStatic) ---
  const intakeCowlGeo = createIntakeCowlGeometry(THREE);
  const throatGeo = new THREE.BoxGeometry(0.62, 0.56, 0.28);
  const intakeGoldLipGeo = new THREE.BoxGeometry(0.76, 0.14, 0.34);

  for (const s of [-1, 1]) {
    const intakeMatrix = makeTransformMatrix(THREE, [s * 1.18, -0.06, -1.42], [0, s * -0.06, 0]);

    engineAirframeParts.push(
      prepareGeometryPart(THREE, intakeCowlGeo, intakeMatrix, swU.whiteClean)
    );
    engineAirframeParts.push(
      prepareGeometryPart(
        THREE,
        throatGeo,
        makeTransformMatrix(THREE, [s * 0.02, -0.02, -0.10], null, null, intakeMatrix),
        swU.intakeThroat
      )
    );
    engineAirframeParts.push(
      prepareGeometryPart(
        THREE,
        intakeGoldLipGeo,
        makeTransformMatrix(THREE, [s * 0.02, 0.34, -0.04], [0, 0, s * -0.12], null, intakeMatrix),
        swU.gold
      )
    );
  }
  intakeCowlGeo.dispose();
  throatGeo.dispose();
  intakeGoldLipGeo.dispose();

  const engineAirframeStaticGeo = mergeGeometryParts(engineAirframeParts, trackGeo);
  const engineAirframeStatic = enableShadow(new THREE.Mesh(engineAirframeStaticGeo, paletteMat), true, true);
  engineCoreGroup.add(engineAirframeStatic);

  // --- 4. Broad Swept Wings + Proud Golden Stripes + Crimson Tips + 6 Wing Missiles! ---
  const leftWingGeo = trackGeo(createMainWingGeometry(THREE, -1));
  const rightWingGeo = trackGeo(createMainWingGeometry(THREE, 1));
  const leftYellowGeo = createWingBandGeometry(THREE, -1, 3.00, 4.18, false);
  const rightYellowGeo = createWingBandGeometry(THREE, 1, 3.00, 4.18, false);
  const leftRedTipGeo = createWingBandGeometry(THREE, -1, 4.18, 5.62, true);
  const rightRedTipGeo = createWingBandGeometry(THREE, 1, 4.18, 5.62, true);
  const leftAileronGeo = createAileronGeometry(THREE, -1);
  const rightAileronGeo = createAileronGeometry(THREE, 1);

  const leftAileronMergedGeo = mergeGeometryParts(
    [prepareGeometryPart(THREE, leftAileronGeo, null, swU.whiteClean)],
    trackGeo
  );
  const rightAileronMergedGeo = mergeGeometryParts(
    [prepareGeometryPart(THREE, rightAileronGeo, null, swU.whiteClean)],
    trackGeo
  );
  leftAileronGeo.dispose();
  rightAileronGeo.dispose();

  const flapSeamGeo = new THREE.BoxGeometry(2.15, 0.036, 0.045);
  const panelLineGeo = new THREE.BoxGeometry(0.04, 0.036, 1.55);
  const navBulbGeo = new THREE.SphereGeometry(0.075, 10, 8);
  const pylonGeo = new THREE.BoxGeometry(0.11, 0.32, 1.12);

  // Shared merged missile geometry (6 individually toggleable wing-mounted missiles reuse 1 geometry!)
  const missileParts = [];
  const missileBodyGeo = new THREE.CylinderGeometry(0.135, 0.135, 1.48, 12);
  missileBodyGeo.rotateX(Math.PI / 2);
  missileParts.push(prepareGeometryPart(THREE, missileBodyGeo, null, swU.whiteClean));
  missileBodyGeo.dispose();

  const missileNoseGeo = new THREE.ConeGeometry(0.135, 0.44, 12);
  missileNoseGeo.rotateX(-Math.PI / 2);
  missileParts.push(prepareGeometryPart(THREE, missileNoseGeo, makeTransformMatrix(THREE, [0, 0, -0.96]), swU.crimson));
  missileNoseGeo.dispose();

  const missileGoldBandGeo = new THREE.CylinderGeometry(0.145, 0.145, 0.22, 12);
  missileGoldBandGeo.rotateX(Math.PI / 2);
  missileParts.push(prepareGeometryPart(THREE, missileGoldBandGeo, makeTransformMatrix(THREE, [0, 0, -0.46]), swU.gold));
  missileGoldBandGeo.dispose();

  const missileGoldAftGeo = new THREE.CylinderGeometry(0.143, 0.143, 0.14, 12);
  missileGoldAftGeo.rotateX(Math.PI / 2);
  missileParts.push(prepareGeometryPart(THREE, missileGoldAftGeo, makeTransformMatrix(THREE, [0, 0, 0.26]), swU.gold));
  missileGoldAftGeo.dispose();

  // 4 crisp crimson-red tail fins clearly visible from chase camera
  const missileFinGeo = new THREE.BoxGeometry(0.032, 0.26, 0.34);
  for (let f = 0; f < 4; f++) {
    const ang = (f * Math.PI) / 2 + Math.PI / 4;
    missileParts.push(
      prepareGeometryPart(
        THREE,
        missileFinGeo,
        makeTransformMatrix(THREE, [Math.sin(ang) * 0.17, Math.cos(ang) * 0.17, 0.56], [0, 0, -ang]),
        swU.crimson
      )
    );
  }
  missileFinGeo.dispose();

  const missileNozzleGeo = new THREE.CircleGeometry(0.095, 10);
  missileParts.push(
    prepareGeometryPart(THREE, missileNozzleGeo, makeTransformMatrix(THREE, [0, 0, 0.746]), swU.missileExhaust)
  );
  missileNozzleGeo.dispose();

  const missileMergedGeo = mergeGeometryParts(missileParts, trackGeo);

  const makeGlowSpriteMat = (hex, opacity) => softParticle
    ? trackMat(new THREE.SpriteMaterial({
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

  const pylonDefs = [
    { x: 2.18, y: -0.66, z: 0.90 },
    { x: 3.16, y: -0.60, z: 1.08 },
    { x: 4.14, y: -0.54, z: 1.24 }
  ];

  for (const s of [-1, 1]) {
    const sideIdx = s === -1 ? 0 : 1;
    const wingPivot = new THREE.Group();
    wingPivot.name = s === -1 ? 'JetLeftWing' : 'JetRightWing';
    wingPivot.position.set(0, -0.02, 0);
    wingPivot.rotation.z = s * -0.022;

    // Main pearl-white wing (textured skinMat preserved separately with exact UVs)
    const wingMesh = enableShadow(
      new THREE.Mesh(s === -1 ? leftWingGeo : rightWingGeo, skinMat)
    );
    wingPivot.add(wingMesh);

    // Merged static wing overlays: gold stripe, crimson tip, panel seams, nav lens bulb, and 3 pylons
    const wingStaticParts = [
      prepareGeometryPart(THREE, s === -1 ? leftYellowGeo : rightYellowGeo, null, swU.gold),
      prepareGeometryPart(THREE, s === -1 ? leftRedTipGeo : rightRedTipGeo, null, swU.crimson),
      prepareGeometryPart(THREE, flapSeamGeo, makeTransformMatrix(THREE, [s * 2.10, 0.195, 1.48]), swU.slatePanel),
      prepareGeometryPart(THREE, panelLineGeo, makeTransformMatrix(THREE, [s * 2.18, 0.198, 0.52]), swU.slatePanel),
      prepareGeometryPart(
        THREE,
        navBulbGeo,
        makeTransformMatrix(THREE, [s * 5.66, 0.02, 1.05]),
        s === -1 ? swU.navLeft : swU.navRight
      )
    ];

    const sideArr = sideIdx === 0 ? leftMissiles : rightMissiles;
    for (let m = 0; m < pylonDefs.length; m++) {
      const pd = pylonDefs[m];
      wingStaticParts.push(
        prepareGeometryPart(
          THREE,
          pylonGeo,
          makeTransformMatrix(THREE, [s * pd.x, pd.y + 0.30, pd.z + 0.04], null, [1.0, 1.25, 1.0]),
          swU.slatePanel
        )
      );

      // Individually toggleable chunky red-white-gold missile (1 draw call each!)
      const missileMesh = enableShadow(new THREE.Mesh(missileMergedGeo, paletteMat), false, true);
      missileMesh.position.set(s * pd.x, pd.y, pd.z);
      missileMesh.scale.setScalar(1.22);
      wingPivot.add(missileMesh);

      const launchAnchor = new THREE.Object3D();
      launchAnchor.position.set(s * pd.x, pd.y, pd.z - 0.55);
      wingPivot.add(launchAnchor);

      sideArr.push({ mesh: missileMesh, anchor: launchAnchor });
    }

    const wingStaticGeo = mergeGeometryParts(wingStaticParts, trackGeo);
    const wingStaticMesh = enableShadow(new THREE.Mesh(wingStaticGeo, paletteMat), false, true);
    wingPivot.add(wingStaticMesh);

    // Animated outboard trailing-edge aileron
    const aileronPivot = new THREE.Group();
    aileronPivot.position.set(s * 3.16, -0.01, 1.80);
    const aileronMesh = enableShadow(
      new THREE.Mesh(s === -1 ? leftAileronMergedGeo : rightAileronMergedGeo, paletteMat),
      false,
      true
    );
    aileronPivot.add(aileronMesh);
    wingPivot.add(aileronPivot);
    ailerons.push({ pivot: aileronPivot, side: s });

    // Wingtip nav glow halo & trail emitter
    const navSpriteMat = s === -1 ? glowSpriteMatLeft : glowSpriteMatRight;
    if (navSpriteMat) {
      const halo = new THREE.Sprite(navSpriteMat);
      halo.position.set(s * 5.66, 0.02, 1.05);
      halo.scale.set(0.62, 0.62, 1);
      wingPivot.add(halo);
    }

    const trailAnchor = new THREE.Object3D();
    trailAnchor.position.set(s * 5.62, 0.02, 1.56);
    wingPivot.add(trailAnchor);
    wingTipMarkers.push(trailAnchor);

    airframe.add(wingPivot);
    wingPivots.push(wingPivot);
  }

  leftYellowGeo.dispose();
  rightYellowGeo.dispose();
  leftRedTipGeo.dispose();
  rightRedTipGeo.dispose();
  flapSeamGeo.dispose();
  panelLineGeo.dispose();
  navBulbGeo.dispose();
  pylonGeo.dispose();

  // --- 5. Swept Horizontal Tailplanes with Proud Crimson-Red Trailing/Tip Flashes ---
  const leftStabGeo = createStabilatorGeometry(THREE, -1);
  const rightStabGeo = createStabilatorGeometry(THREE, 1);
  const leftStabTipGeo = createStabilatorTipGeometry(THREE, -1);
  const rightStabTipGeo = createStabilatorTipGeometry(THREE, 1);

  const leftStabMergedGeo = mergeGeometryParts([
    prepareGeometryPart(THREE, leftStabGeo, null, swU.whiteClean),
    prepareGeometryPart(THREE, leftStabTipGeo, null, swU.crimson)
  ], trackGeo);
  const rightStabMergedGeo = mergeGeometryParts([
    prepareGeometryPart(THREE, rightStabGeo, null, swU.whiteClean),
    prepareGeometryPart(THREE, rightStabTipGeo, null, swU.crimson)
  ], trackGeo);
  leftStabGeo.dispose();
  rightStabGeo.dispose();
  leftStabTipGeo.dispose();
  rightStabTipGeo.dispose();

  const stabilators = [];
  for (const s of [-1, 1]) {
    const stabPivot = new THREE.Group();
    stabPivot.position.set(s * 0.96, -0.08, 3.18);
    stabPivot.rotation.z = s * -0.06;

    stabPivot.add(
      enableShadow(new THREE.Mesh(s === -1 ? leftStabMergedGeo : rightStabMergedGeo, paletteMat), true, true)
    );

    engineCoreGroup.add(stabPivot);
    stabilators.push({ pivot: stabPivot, side: s });
  }

  // --- 6. Single Tall Dorsal Vertical Stabilizer Fin (Crimson-Red w/ Crisp White Panel Accent!) ---
  dorsalFinGroup.position.set(0, 0.72, 2.52);

  const dorsalFinGeo = createDorsalFinGeometry(THREE);
  const dorsalPanelGeo = createDorsalFinPanelGeometry(THREE);
  const finRootGeo = new THREE.BoxGeometry(0.46, 0.14, 3.10);
  const finGoldAccentGeo = new THREE.BoxGeometry(0.36, 0.16, 0.85);

  const tailStaticGeo = mergeGeometryParts([
    prepareGeometryPart(THREE, dorsalFinGeo, null, swU.crimson),
    prepareGeometryPart(THREE, dorsalPanelGeo, null, swU.whiteClean),
    prepareGeometryPart(THREE, finRootGeo, makeTransformMatrix(THREE, [0, 0.04, -0.25]), swU.whiteClean),
    prepareGeometryPart(THREE, finGoldAccentGeo, makeTransformMatrix(THREE, [0, 0.22, -1.40], [-0.35, 0, 0]), swU.gold)
  ], trackGeo);
  dorsalFinGeo.dispose();
  dorsalPanelGeo.dispose();
  finRootGeo.dispose();
  finGoldAccentGeo.dispose();

  const tailStaticMesh = enableShadow(new THREE.Mesh(tailStaticGeo, paletteMat), true, true);
  dorsalFinGroup.add(tailStaticMesh);

  // Animated central rudder kicking cleanly into turns
  const rudderSrcGeo = createRudderGeometry(THREE);
  const rudderGeo = mergeGeometryParts([prepareGeometryPart(THREE, rudderSrcGeo, null, swU.crimson)], trackGeo);
  rudderSrcGeo.dispose();

  const rudderPivot = new THREE.Group();
  rudderPivot.position.set(0, 0.28, 1.32);
  rudderPivot.rotation.x = -0.09;
  rudderPivot.add(enableShadow(new THREE.Mesh(rudderGeo, paletteMat), false, true));
  dorsalFinGroup.add(rudderPivot);

  // Crisp tail tip navigation beacon (toggled dynamically in updateVisuals)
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

  const nozzleParts = [];

  const heatRingGeo = new THREE.CylinderGeometry(0.98, 0.94, 0.42, 32);
  heatRingGeo.rotateX(Math.PI / 2);
  nozzleParts.push(
    prepareGeometryPart(THREE, heatRingGeo, makeTransformMatrix(THREE, [0, 0, -0.08]), swU.nozzlePetalAlt)
  );
  heatRingGeo.dispose();

  const nozzleShroudGeo = new THREE.CylinderGeometry(0.92, 0.78, 0.56, 32, 1, false);
  nozzleShroudGeo.rotateX(Math.PI / 2);
  nozzleParts.push(
    prepareGeometryPart(THREE, nozzleShroudGeo, makeTransformMatrix(THREE, [0, 0, 0.28]), swU.nozzleOuter)
  );
  nozzleShroudGeo.dispose();

  // 14 overlapping metallic gunmetal/titanium segmented petals
  const petalGeo = new THREE.BoxGeometry(0.32, 0.068, 0.66);
  const petalCount = 14;
  for (let p = 0; p < petalCount; p++) {
    const angle = (p / petalCount) * Math.PI * 2;
    const r = 0.77;
    nozzleParts.push(
      prepareGeometryPart(
        THREE,
        petalGeo,
        makeTransformMatrix(
          THREE,
          [Math.cos(angle) * r, Math.sin(angle) * r, 0.52],
          [-0.18, 0, angle + Math.PI / 2]
        ),
        p % 2 === 0 ? swU.nozzleOuter : swU.nozzlePetalAlt
      )
    );
  }
  petalGeo.dispose();

  // Brushed steel exhaust lip bezel ring
  const bezelGeo = new THREE.TorusGeometry(0.68, 0.056, 10, 32);
  nozzleParts.push(
    prepareGeometryPart(THREE, bezelGeo, makeTransformMatrix(THREE, [0, 0, 0.68]), swU.titaniumEdge)
  );
  bezelGeo.dispose();

  // Recessed dark cavity
  const innerCavityGeo = new THREE.CylinderGeometry(0.65, 0.54, 0.75, 24, 1, true);
  innerCavityGeo.rotateX(Math.PI / 2);
  nozzleParts.push(
    prepareGeometryPart(THREE, innerCavityGeo, makeTransformMatrix(THREE, [0, 0, 0.42]), swU.intakeThroat)
  );
  innerCavityGeo.dispose();

  const engineNozzleStaticGeo = mergeGeometryParts(nozzleParts, trackGeo);
  const engineNozzleStatic = enableShadow(new THREE.Mesh(engineNozzleStaticGeo, nozzlePaletteMat), true, true);
  engineGroup.add(engineNozzleStatic);

  // Glowing white-hot -> molten amber-orange turbine disc (animated GLSL shader)
  const turbineGlowMat = trackMat(createTurbineGlowShaderMaterial(THREE));
  const coreDiscGeo = trackGeo(new THREE.CircleGeometry(0.61, 28));
  const coreDisc = new THREE.Mesh(coreDiscGeo, turbineGlowMat);
  coreDisc.position.z = 0.46;
  engineGroup.add(coreDisc);

  // Merged additive afterburner core + rim rings (premultiplied linear vertex colors)
  const coreRingCol = new THREE.Color(0xfff8d6).multiplyScalar(0.96);
  const rimRingCol = new THREE.Color(0xff9d24).multiplyScalar(0.90);
  const coreRingGeo = new THREE.TorusGeometry(0.50, 0.055, 8, 28);
  const rimRingGeo = new THREE.TorusGeometry(0.60, 0.045, 8, 28);
  const afterburnerRingsGeo = mergeGeometryParts([
    prepareGeometryPart(THREE, coreRingGeo, makeTransformMatrix(THREE, [0, 0, 0.60]), null, coreRingCol),
    prepareGeometryPart(THREE, rimRingGeo, makeTransformMatrix(THREE, [0, 0, 0.67]), null, rimRingCol)
  ], trackGeo);
  coreRingGeo.dispose();
  rimRingGeo.dispose();
  const afterburnerRings = new THREE.Mesh(afterburnerRingsGeo, afterburnerRingsMat);
  engineGroup.add(afterburnerRings);

  // Nozzle exhaust world marker
  const nozzleMarker = new THREE.Object3D();
  nozzleMarker.position.set(0, 0, 0.74);
  engineGroup.add(nozzleMarker);

  // Layered roaring orange-gold-white GLSL exhaust plumes (stripped automatically on wreckage!)
  const outerPlumeGeo = trackGeo(new THREE.CylinderGeometry(0.10, 0.78, 6.20, 20, 12, true));
  outerPlumeGeo.rotateX(Math.PI / 2);
  outerPlumeGeo.translate(0, 0, 3.10);

  const midPlumeGeo = trackGeo(new THREE.CylinderGeometry(0.06, 0.56, 4.65, 16, 10, true));
  midPlumeGeo.rotateX(Math.PI / 2);
  midPlumeGeo.translate(0, 0, 2.325);

  const innerPlumeGeo = trackGeo(new THREE.CylinderGeometry(0.03, 0.36, 2.85, 14, 8, true));
  innerPlumeGeo.rotateX(Math.PI / 2);
  innerPlumeGeo.translate(0, 0, 1.425);

  const outerPlumeMat = trackMat(createExhaustShaderMaterial(THREE, 0xffaa22, 0xe83b0f, 0.94));
  const midPlumeMat = trackMat(createExhaustShaderMaterial(THREE, 0xffe866, 0xff7718, 0.96));
  const innerPlumeMat = trackMat(createExhaustShaderMaterial(THREE, 0xffffff, 0xffee88, 0.99));

  const outerPlume = new THREE.Mesh(outerPlumeGeo, outerPlumeMat);
  outerPlume.position.z = 0.56;
  outerPlume.castShadow = false;
  outerPlume.receiveShadow = false;
  outerPlume.renderOrder = 3;
  outerPlume.userData.isPlume = true;
  engineGroup.add(outerPlume);

  const midPlume = new THREE.Mesh(midPlumeGeo, midPlumeMat);
  midPlume.position.z = 0.54;
  midPlume.castShadow = false;
  midPlume.receiveShadow = false;
  midPlume.renderOrder = 4;
  midPlume.userData.isPlume = true;
  engineGroup.add(midPlume);

  const innerPlume = new THREE.Mesh(innerPlumeGeo, innerPlumeMat);
  innerPlume.position.z = 0.52;
  innerPlume.castShadow = false;
  innerPlume.receiveShadow = false;
  innerPlume.renderOrder = 5;
  innerPlume.userData.isPlume = true;
  engineGroup.add(innerPlume);

  // Additive molten orange-gold afterburner flare sprite so flame roars even straight-on from chase cam
  let burnerGlowSprite = null;
  if (softParticle) {
    const burnerSpriteMat = trackMat(new THREE.SpriteMaterial({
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
    burnerGlowSprite.castShadow = false;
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
  const machConeMat = trackMat(createMachConeShaderMaterial(THREE));
  const machCone = new THREE.Mesh(machConeGeo, machConeMat);
  machCone.position.set(0, 0.14, 1.15);
  machCone.castShadow = false;
  machCone.receiveShadow = false;
  machCone.renderOrder = 5;
  machCone.visible = false;
  airframe.add(machCone);

  // --- 9. World-Space Soft Tapered Atmospheric Wingtip Contrails ---
  const trailMat = trackMat(createTrailShaderMaterial(THREE));
  const leftTrail = createWingTrail(THREE, 34, trailMat);
  const rightTrail = createWingTrail(THREE, 34, trailMat);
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

    // Dynamic roaring GLSL afterburner flames (white-hot -> amber -> molten orange)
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
      const trailIntensity = 0.18 + speedRatio * 0.015 + Math.pow(bankAbs, 1.15) * 0.245;
      const trailWidth = 0.42 + speedRatio * 0.12 + bankAbs * 0.48;

      // High-frequency sampling for delicate curving contrails at 900+ m/s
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
    for (let i = 0; i < disposableTextures.length; i++) {
      disposableTextures[i].dispose();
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
