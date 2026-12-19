import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { WORLD, JET, COLORS } from './config.js';

// Fallback livery palette aligned with AERO COAST v4 museum-grade supersonic hero jet
const DEFAULT_COLORS = {
  JET_PRIMARY: 0xf1f4f8,
  JET_SECONDARY: 0xc8d2de,
  JET_SPINE: 0x2d3846,
  JET_DARK: 0x18202c,
  JET_ACCENT: 0xdc2f29,
  JET_ACCENT_DARK: 0xa21b17,
  JET_GOLD: 0xf2b922,
  JET_CANOPY_TINT: 0x13325c,
  JET_NOZZLE: 0x262d36,
  JET_EXHAUST_CORE: 0xfff7d6,
  JET_EXHAUST_OUTER: 0xff7b1f,
  NAV_LEFT: 0xff3b30,
  NAV_RIGHT: 0x34c759,
  NAV_TAIL: 0xffffff
};

// Unscaled half-span reaching the outer edge of the sleek wingtip sensor rail.
// At default VISUAL_SCALE = 1.38 -> 5.78 * 2 * 1.38 ≈ 15.95m total hero wingspan.
const UNSCALED_HALF_SPAN = 5.78;

// Aligned with v4 config (LATERAL_ACCEL=420, LATERAL_DRAG=1.4, CENTRIFUGAL_SCALE=0.85) per @core-v4 #87:
// Smooth tanh saturation at 0.82 * controlAccel guarantees every bend through 114km+ stays carvable,
// while hands-off flight reliably drifts into a coastal cliff (~15.7s seed 0, ~21.1s seed 2026).
const CENTRIFUGAL_FACTOR = 1.0;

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
 * so metallic/hardware sub-group parts merge into single draw calls with exact per-swatch PBR properties.
 */
function createJetPalette(THREE, swatches, trackTexture) {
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
 * Clones/unindexes a geometry, bakes an optional transform, normalizes attributes,
 * and optionally stamps constant palette UVs or linear vertex colors before merging.
 */
function prepareGeometryPart(THREE, sourceGeo, matrix = null, swatchU = null, linearColor = null) {
  const g = sourceGeo.index ? sourceGeo.toNonIndexed() : sourceGeo.clone();
  ensureNormals(g);
  if (matrix) g.applyMatrix4(matrix);

  const count = g.attributes.position.count;
  const keepColor = linearColor !== null;

  for (const attrName of Object.keys(g.attributes)) {
    if (attrName === 'position' || attrName === 'normal' || attrName === 'uv') continue;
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
 * Remaps ExtrudeGeometry planar UVs into a clean interior region of playerJetMap/Bump/Roughness.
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
 * Projects XZ coordinates of a wing band/overlay into the exact same continuous UV field
 * as the parent wing so rivets, panel seams, and roughness breaks never break across livery stripes.
 */
function remapWingOverlayUVs(geometry, side) {
  const pos = geometry.attributes.position;
  const uvAttr = geometry.attributes.uv;
  if (!pos || !uvAttr) return;

  for (let i = 0; i < pos.count; i++) {
    const spanT = Math.min(1, Math.max(0, (Math.abs(pos.getX(i)) - 0.85) / 4.85));
    const chordT = Math.min(1, Math.max(0, (pos.getZ(i) + 2.40) / 4.30));
    const u = side < 0 ? (0.94 - spanT * 0.88) : (0.06 + spanT * 0.88);
    // Keep wings inside v=0.22..0.84 (leading edge -> trailing edge) to avoid top anti-glare & aft soot strips
    const v = 0.84 - chordT * 0.62;
    uvAttr.setXY(i, u, v);
  }
  uvAttr.needsUpdate = true;
}

/**
 * High-craft lofted supersonic fuselage oriented along -Z (nose) to +Z (single central turbine shroud).
 * Higher radial smoothness (40 segs, 14 stations) for razor-clean close-up specular highlights.
 */
function createLoftedFuselage(THREE) {
  const stations = [
    { z: -5.84, w: 0.02, hTop: 0.02, hBot: 0.02, yOff: -0.05, shoulder: 0.0, flattenBot: 0.0 },
    { z: -5.36, w: 0.22, hTop: 0.20, hBot: 0.19, yOff: -0.04, shoulder: 0.03, flattenBot: 0.03 },
    { z: -4.65, w: 0.44, hTop: 0.36, hBot: 0.32, yOff: -0.02, shoulder: 0.08, flattenBot: 0.08 },
    { z: -3.78, w: 0.65, hTop: 0.52, hBot: 0.45, yOff: -0.01, shoulder: 0.14, flattenBot: 0.16 },
    { z: -2.85, w: 0.84, hTop: 0.62, hBot: 0.56, yOff: 0.0,  shoulder: 0.22, flattenBot: 0.24 },
    { z: -1.85, w: 1.02, hTop: 0.72, hBot: 0.66, yOff: 0.01, shoulder: 0.28, flattenBot: 0.28 },
    { z: -0.82, w: 1.18, hTop: 0.84, hBot: 0.73, yOff: 0.02, shoulder: 0.28, flattenBot: 0.30 },
    { z: 0.28,  w: 1.29, hTop: 0.91, hBot: 0.76, yOff: 0.02, shoulder: 0.24, flattenBot: 0.28 },
    { z: 1.32,  w: 1.30, hTop: 0.91, hBot: 0.76, yOff: 0.02, shoulder: 0.17, flattenBot: 0.22 },
    { z: 2.24,  w: 1.22, hTop: 0.88, hBot: 0.79, yOff: 0.02, shoulder: 0.10, flattenBot: 0.14 },
    { z: 3.10,  w: 1.12, hTop: 0.91, hBot: 0.85, yOff: 0.02, shoulder: 0.04, flattenBot: 0.06 },
    { z: 3.82,  w: 1.04, hTop: 0.95, hBot: 0.92, yOff: 0.02, shoulder: 0.0,  flattenBot: 0.0 },
    { z: 4.24,  w: 0.98, hTop: 0.96, hBot: 0.95, yOff: 0.02, shoulder: 0.0,  flattenBot: 0.0 },
    { z: 4.46,  w: 0.95, hTop: 0.94, hBot: 0.94, yOff: 0.02, shoulder: 0.0,  flattenBot: 0.0 }
  ];

  const radialSegs = 40;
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
    // Span nose (v=0.90 below anti-glare strip) down into aft exhaust thermal soot (v=0.02..0.12)
    // so playerJetMap hatches, vents, rivets, composite plates, and heat tint all showcase cleanly.
    const v = 0.90 - ((st.z - zMin) / zSpan) * 0.88;

    for (let r = 0; r <= radialSegs; r++) {
      const uFrac = r / radialSegs;
      const theta = uFrac * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      let x = cosT * st.w;
      const isTop = sinT >= 0;
      let yBase = sinT * (isTop ? st.hTop : st.hBot);

      // Sleek intake shoulder flare blending seamlessly into the round aft turbine barrel
      const shoulderBand = Math.exp(-Math.pow((sinT + 0.04) * 3.0, 2));
      x += Math.sign(cosT) * Math.pow(Math.abs(cosT), 1.3) * st.shoulder * shoulderBand;

      if (!isTop && st.flattenBot > 0) {
        yBase *= 1.0 - st.flattenBot * 0.32 * Math.pow(-sinT, 2.5);
      }

      const idx = (s * ringVerts + r) * 3;
      positions[idx] = x;
      positions[idx + 1] = yBase + st.yOff;
      positions[idx + 2] = st.z;

      const uvIdx = (s * ringVerts + r) * 2;
      uvs[uvIdx] = 0.04 + uFrac * 0.92;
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
 * Shared airfoil vertical shaping for main wings and proud chordwise accent bands
 * so golden-yellow stripes, pinstripes, and crimson wingtips hug seamlessly with zero z-fighting.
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
  return 2.08 * (1 - t) + (-0.56) * t;
}

/**
 * Trailing edge Z coordinate (in shape Y = -Z space) along span |x| in [0.9..5.6].
 */
function wingTrailShapeY(absX) {
  const t = Math.min(1, Math.max(0, (absX - 0.90) / 4.70));
  return -1.86 * (1 - t) + (-1.78) * t;
}

/**
 * Returns local surface Y half-thickness offset for snug underside flap-track fairing placement.
 */
function wingUndersideY(absX) {
  const spanT = Math.min(1, Math.max(0, (absX - 0.9) / 4.7));
  const chordApprox = Math.max(0.32, 1.0 - spanT * 0.42);
  const taperY = Math.max(0.36, 1.0 - spanT * 0.54) * chordApprox;
  return -(0.20 * (0.48 + 0.78 * taperY));
}

/**
 * Broad swept main wing geometry with blended LERX forward root strake.
 * Shape coords (x, y) -> after rotateX(-PI/2): local (x, 0, -y), so shapeY = -z.
 */
function createMainWingGeometry(THREE, side) {
  const s = side;
  const shape = new THREE.Shape();
  shape.moveTo(s * 0.84, 2.48);
  shape.quadraticCurveTo(s * 1.24, 2.04, s * 1.54, wingLeadShapeY(1.54));
  shape.lineTo(s * 5.54, wingLeadShapeY(5.54));
  shape.quadraticCurveTo(s * 5.62, -0.78, s * 5.58, -1.58);
  shape.lineTo(s * 5.50, wingTrailShapeY(5.50));
  shape.lineTo(s * 0.84, wingTrailShapeY(0.90));
  shape.closePath();

  const depth = 0.24;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.055,
    bevelSegments: 3,
    curveSegments: 16
  });

  applyMainWingAirfoil(geo, depth, 0.0);
  geo.rotateX(-Math.PI / 2);
  remapWingOverlayUVs(geo, side);
  return ensureNormals(geo);
}

/**
 * Proud chordwise overlay band for golden-yellow wing stripes, dark pinstripes, or crimson wingtips.
 */
function createWingBandGeometry(THREE, side, absXInner, absXOuter, proudExtra = 0.046, isTip = false) {
  const s = side;
  const shape = new THREE.Shape();
  const leadIn = wingLeadShapeY(absXInner);
  const trailIn = wingTrailShapeY(absXInner);
  const leadOut = wingLeadShapeY(absXOuter);
  const trailOut = wingTrailShapeY(absXOuter);

  shape.moveTo(s * absXInner, leadIn + 0.036);
  if (isTip) {
    shape.lineTo(s * 5.54, leadOut + 0.036);
    shape.quadraticCurveTo(s * 5.64, -0.80, s * 5.60, -1.58);
    shape.lineTo(s * 5.50, trailOut - 0.036);
  } else {
    shape.lineTo(s * absXOuter, leadOut + 0.036);
    shape.lineTo(s * absXOuter, trailOut - 0.036);
  }
  shape.lineTo(s * absXInner, trailIn - 0.036);
  shape.closePath();

  const depth = 0.24;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.082,
    bevelSize: 0.028,
    bevelSegments: 2,
    curveSegments: 12
  });

  applyMainWingAirfoil(geo, depth, proudExtra);
  geo.rotateX(-Math.PI / 2);
  remapWingOverlayUVs(geo, side);
  return ensureNormals(geo);
}

/**
 * Sleek canted winglet sweeping up gracefully from the outer wingtip cap.
 */
function createWingletGeometry(THREE, side) {
  const shape = new THREE.Shape();
  shape.moveTo(0.0, 0.0);
  shape.lineTo(0.32, 0.56);
  shape.quadraticCurveTo(0.46, 0.64, 0.66, 0.60);
  shape.lineTo(0.96, 0.04);
  shape.lineTo(0.92, -0.02);
  shape.closePath();

  const depth = 0.065;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.018,
    bevelSize: 0.014,
    bevelSegments: 2,
    curveSegments: 10
  });
  geo.translate(-0.46, 0, -depth * 0.5);

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const h = Math.min(1, Math.max(0, pos.getY(i) / 0.64));
    pos.setZ(i, pos.getZ(i) * (1.0 - h * 0.44));
  }
  pos.needsUpdate = true;

  geo.rotateY(-Math.PI / 2);
  geo.rotateZ(side * -0.34);
  remapPlanarUVs(geo, 0.25, 0.75, 0.26, 0.52);
  return ensureNormals(geo);
}

/**
 * Smooth teardrop flap-track fairing blister hugging the wing underside.
 */
function createFlapFairingGeometry(THREE, length, width, height) {
  const geo = new THREE.SphereGeometry(0.5, 14, 10);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    // Elongate gently aft (-Z nose blunter, +Z tail tapered)
    const taper = z > 0 ? Math.max(0.18, 1.0 - z * 1.15) : Math.max(0.45, 1.0 + z * 0.62);
    x *= width * taper;
    y = y > 0 ? y * height * 0.22 : y * height * taper;
    z *= length;
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  remapPlanarUVs(geo, 0.22, 0.78, 0.26, 0.52);
  return ensureNormals(geo);
}

/**
 * Crisp beveled trailing-edge aileron geometry.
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
    bevelThickness: 0.028,
    bevelSize: 0.018,
    bevelSegments: 2
  });
  geo.translate(0, 0, -0.055);
  geo.rotateX(-Math.PI / 2);
  remapPlanarUVs(geo, 0.20, 0.80, 0.26, 0.50);
  return ensureNormals(geo);
}

/**
 * Broad swept horizontal tailplane (stabilator) mapped to playerJetMap/Bump/Roughness.
 */
function createStabilatorGeometry(THREE, side) {
  const s = side;
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.88);
  shape.lineTo(s * 2.16, -0.26);
  shape.quadraticCurveTo(s * 2.28, -0.44, s * 2.18, -1.04);
  shape.lineTo(s * 0.14, -1.16);
  shape.lineTo(0, -0.88);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.13,
    bevelEnabled: true,
    bevelThickness: 0.044,
    bevelSize: 0.036,
    bevelSegments: 2,
    curveSegments: 10
  });
  geo.translate(0, 0, -0.065);

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = Math.abs(pos.getX(i));
    const t = Math.min(1, x / 2.22);
    pos.setZ(i, pos.getZ(i) * (1.0 - t * 0.42));
  }
  pos.needsUpdate = true;

  remapPlanarUVs(geo, 0.08, 0.92, 0.22, 0.82);
  geo.rotateX(-Math.PI / 2);
  return ensureNormals(geo);
}

/**
 * Proud crimson-red trailing edge & outer tip flash on horizontal tailplanes (+0.046 proud).
 */
function createStabilatorTipGeometry(THREE, side) {
  const s = side;
  const shape = new THREE.Shape();
  shape.moveTo(s * 1.12, -0.66);
  shape.lineTo(s * 2.17, -0.25);
  shape.quadraticCurveTo(s * 2.29, -0.43, s * 2.20, -1.06);
  shape.lineTo(s * 0.88, -1.15);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.14,
    bevelEnabled: true,
    bevelThickness: 0.054,
    bevelSize: 0.024,
    bevelSegments: 2
  });
  geo.translate(0, 0, -0.07);

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = Math.abs(pos.getX(i));
    const t = Math.min(1, x / 2.22);
    const signZ = pos.getZ(i) >= 0 ? 1 : -1;
    pos.setZ(i, pos.getZ(i) * (1.0 - t * 0.42) + signZ * 0.046);
  }
  pos.needsUpdate = true;

  remapPlanarUVs(geo, 0.12, 0.88, 0.22, 0.82);
  geo.rotateX(-Math.PI / 2);
  return ensureNormals(geo);
}

/**
 * Tall sculpted dorsal vertical stabilizer fin standing in YZ plane after rotateY(-PI/2).
 */
function createDorsalFinGeometry(THREE) {
  const shape = new THREE.Shape();
  shape.moveTo(-2.22, 0.0);
  shape.quadraticCurveTo(-1.12, 0.58, -0.34, 1.38);
  shape.lineTo(0.28, 2.40);
  shape.quadraticCurveTo(0.62, 2.64, 1.06, 2.50);
  shape.lineTo(1.52, 0.35);
  shape.lineTo(1.42, 0.0);
  shape.closePath();

  const depth = 0.24;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.068,
    bevelSize: 0.042,
    bevelSegments: 3,
    curveSegments: 16
  });
  geo.translate(0, 0, -depth * 0.5);

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const h = Math.min(1, Math.max(0, pos.getY(i) / 2.58));
    pos.setZ(i, pos.getZ(i) * (1.0 - h * 0.42));
  }
  pos.needsUpdate = true;

  remapPlanarUVs(geo, 0.10, 0.90, 0.20, 0.84);
  geo.rotateY(-Math.PI / 2);
  return ensureNormals(geo);
}

/**
 * Proud crisp pearl-white inlaid side panel on the tall crimson dorsal fin (+0.048 proud).
 */
function createDorsalFinPanelGeometry(THREE) {
  const shape = new THREE.Shape();
  shape.moveTo(-0.56, 0.24);
  shape.lineTo(0.32, 1.40);
  shape.lineTo(0.88, 1.40);
  shape.lineTo(1.10, 0.24);
  shape.closePath();

  const depth = 0.258;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.070,
    bevelSize: 0.024,
    bevelSegments: 2
  });
  geo.translate(0, 0, -depth * 0.5);

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const h = Math.min(1, Math.max(0, pos.getY(i) / 2.58));
    const signZ = pos.getZ(i) >= 0 ? 1 : -1;
    pos.setZ(i, pos.getZ(i) * (1.0 - h * 0.42) + signZ * 0.048);
  }
  pos.needsUpdate = true;

  remapPlanarUVs(geo, 0.16, 0.84, 0.24, 0.78);
  geo.rotateY(-Math.PI / 2);
  return ensureNormals(geo);
}

/**
 * Animated rudder blade mounted on the aft edge of the central dorsal stabilizer.
 */
function createRudderGeometry(THREE) {
  const shape = new THREE.Shape();
  shape.moveTo(0.0, 0.0);
  shape.lineTo(0.0, 1.72);
  shape.lineTo(0.42, 1.62);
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
  remapPlanarUVs(geo, 0.26, 0.74, 0.22, 0.80);
  geo.rotateY(-Math.PI / 2);
  return ensureNormals(geo);
}

/**
 * Sculpted teardrop bubble cockpit canopy (clearcoat sapphire glass showing interior).
 */
function createCanopyGeometry(THREE) {
  const geo = new THREE.SphereGeometry(1, 44, 26, 0, Math.PI * 2, 0, Math.PI * 0.58);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const lengthScale = z < 0 ? 1.60 : 1.76;
    const widthScale = z < 0
      ? 0.72 * (1.0 - 0.16 * Math.abs(z))
      : 0.72 * (1.0 - 0.31 * z * z);

    const heightProfile = z < 0
      ? 0.90 * (1.0 - 0.09 * z * z)
      : 0.90 * (1.0 - 0.35 * z * z);

    x *= widthScale;
    y = Math.max(-0.06, y * heightProfile);
    z *= lengthScale;

    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  return ensureNormals(geo);
}

/**
 * Sculpted recessed twin side air intake cowl flanking the cockpit shoulders.
 */
function createIntakeCowlGeometry(THREE) {
  const shape = new THREE.Shape();
  shape.moveTo(-0.38, -0.34);
  shape.lineTo(0.36, -0.34);
  shape.quadraticCurveTo(0.47, -0.28, 0.45, 0.02);
  shape.lineTo(0.32, 0.34);
  shape.quadraticCurveTo(0.18, 0.41, -0.24, 0.36);
  shape.lineTo(-0.39, 0.22);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 3.16,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.07,
    bevelSegments: 3
  });

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    const t = Math.min(1, Math.max(0, z / 3.16));
    const taper = 1.0 - t * 0.28;
    pos.setX(i, pos.getX(i) * (0.94 + 0.10 * Math.sin(t * Math.PI)) * taper);
    pos.setY(i, pos.getY(i) * (1.0 - t * 0.26));
  }
  pos.needsUpdate = true;

  remapPlanarUVs(geo, 0.16, 0.84, 0.24, 0.54);
  return ensureNormals(geo);
}

/**
 * Sculpted tapered variable-geometry exhaust feather petal (convergent beveled plate).
 */
function createNozzlePetalGeometry(THREE) {
  const shape = new THREE.Shape();
  shape.moveTo(-0.185, 0.0);
  shape.lineTo(0.185, 0.0);
  shape.lineTo(0.138, 0.72);
  shape.lineTo(-0.138, 0.72);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.044,
    bevelEnabled: true,
    bevelThickness: 0.014,
    bevelSize: 0.012,
    bevelSegments: 2
  });
  geo.translate(0, -0.36, -0.022);
  geo.rotateX(Math.PI / 2);
  return ensureNormals(geo);
}

/**
 * Lean GLSL ShaderMaterial roaring orange-gold-white turbine afterburner plume with Mach shock diamonds.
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
        // CylinderGeometry.rotateX(PI/2) places uv.y=0 at nozzle exit (-Z) and uv.y=1 at tip (+Z)
        float axial = 1.0 - vUv.y;
        float rim = abs(dot(normalize(vNormalView), normalize(vViewDir)));
        float coreFalloff = pow(clamp(rim, 0.0, 1.0), 0.72) * 0.82 + 0.18;

        float wave = sin(axial * 22.0 + uTime * 54.0) * 0.5 + 0.5;
        float streak = sin(vUv.x * 37.699 + uTime * 32.0) * 0.5 + 0.5;
        float diamondWave = max(0.0, sin((1.0 - axial) * 18.0 - uTime * 20.0));
        float diamonds = pow(diamondWave, 3.6) * smoothstep(0.10, 0.90, axial);
        float flicker = 0.88 + sin(uTime * 64.0 + vUv.x * 12.566) * 0.12;

        float alphaBase = smoothstep(0.0, 0.52, axial)
          * coreFalloff
          * uIntensity
          * flicker
          * (0.76 + wave * 0.14 + streak * 0.10);

        float colorMix = clamp(
          smoothstep(0.16, 0.80, axial * (0.72 + coreFalloff * 0.50)) + diamonds * 0.48,
          0.0,
          1.0
        );
        vec3 finalCol = mix(uOuterColor, uInnerColor, colorMix) * (1.46 + diamonds * 0.88);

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
 * Lean GLSL ShaderMaterial pulsing white-hot -> molten amber -> orange turbine core disc
 * with subtle radial flameholder spoke shadows for convincing internal depth.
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
        float ang = atan(centered.y, centered.x);

        float pulse = 0.92 + sin(uTime * 38.0) * 0.08;
        float spokes = smoothstep(0.45, 0.92, abs(sin(ang * 6.0 + uTime * 0.6))) * 0.18 + 0.82;
        float ring = 0.90 + sin(r * 18.0 - uTime * 22.0) * 0.10;
        vec3 whiteHot = vec3(1.0, 0.99, 0.90);
        vec3 moltenAmber = vec3(1.0, 0.68, 0.14);
        vec3 moltenOrange = vec3(0.98, 0.28, 0.05);

        vec3 innerMix = mix(whiteHot, moltenAmber, smoothstep(0.12, 0.58, r));
        vec3 fullCol = mix(innerMix, moltenOrange, smoothstep(0.54, 0.96, r)) * (pulse * ring * spokes * 1.58);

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
 * Lean GLSL ShaderMaterial subtle high-speed transonic vapor collar fluttering around mid-fuselage.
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
        // Narrow front shock ring at uv.y=0 (-Z), flared dissipating skirt at uv.y=1 (+Z)
        float axial = vUv.y;
        float frontEdge = smoothstep(0.0, 0.16, axial);
        float backFade = smoothstep(1.0, 0.34, axial);
        float streak = sin(vUv.x * 37.699 + uTime * 28.0) * 0.16
          + sin(vUv.x * 18.849 - uTime * 19.0) * 0.14
          + 0.70;
        float rim = abs(dot(normalize(vNormalView), normalize(vViewDir)));
        float grazing = pow(clamp(1.0 - rim, 0.0, 1.0), 0.72) * 0.65 + 0.35;

        float alpha = clamp(frontEdge * backFade * streak * grazing * uStrength, 0.0, 0.30);
        gl_FragColor = vec4(vec3(0.93, 0.98, 1.0), alpha);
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
 * Lean GLSL ShaderMaterial delicate Gaussian-feathered wispy ribbon for world-space wingtip vortices.
 */
function createTrailShaderMaterial(THREE) {
  const uniforms = {
    uColor: { value: new THREE.Color(0xf4f9ff) }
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
        // Gaussian cross-section feathered cleanly to exact 0.0 at edges — soft vapor, never hard lines
        float c = vEdge * 2.0 - 1.0;
        float gauss = exp(-(c * c) * 3.8);
        float borderZero = clamp(1.0 - abs(c), 0.0, 1.0);
        float edgeFade = gauss * pow(borderZero, 0.72);

        float alpha = clamp(vAlpha * edgeFade, 0.0, 0.44);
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
      // Guard against teleports (restart jump) while safely allowing 980 m/s frames
      if (this.filled > 0) {
        const dx = x - this.lastX;
        const dy = y - this.lastY;
        const dz = z - this.lastZ;
        if (dx * dx + dy * dy + dz * dz > 180 * 180) {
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
        const fade = Math.pow(Math.max(0, 1.0 - lifeT), 2.15);

        const cx = this.wx[bufIdx];
        const cy = this.wy[bufIdx];
        const cz = this.wz[bufIdx];

        const halfW = this.wWidth[bufIdx] * (1.0 + lifeT * 3.60) * 0.5;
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

        const attachFade = i === 0 ? 0.22 : (i === 1 ? 0.68 : 1.0);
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
 * Builds the museum-grade pure-scenic supersonic player jet controller for AERO COAST v4.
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

  const visualScale = Number.isFinite(jetCfg.VISUAL_SCALE) && jetCfg.VISUAL_SCALE > 0
    ? jetCfg.VISUAL_SCALE
    : 1.38;

  const baseSpeed = worldCfg.BASE_SPEED ?? 900;
  const maxSpeed = worldCfg.MAX_SPEED ?? 980;
  const baseHalfWidth = worldCfg.BASE_HALF_WIDTH ?? 162;
  const maxLatSpeed = jetCfg.MAX_LATERAL_SPEED ?? 150;
  const latAccel = jetCfg.LATERAL_ACCEL ?? 340;
  const latDrag = jetCfg.LATERAL_DRAG ?? 3.5;
  const maxBank = jetCfg.MAX_BANK ?? 0.88;
  const bankResponse = jetCfg.BANK_RESPONSE ?? 12.0;
  const centrifugalScale = jetCfg.CENTRIFUGAL_SCALE ?? 0.45;
  const yawFromBank = jetCfg.YAW_FROM_BANK ?? 0.16;
  const pitchGLoad = jetCfg.PITCH_G_LOAD ?? 0.032;
  const pitchLevel = jetCfg.PITCH_LEVEL ?? 0.015;
  const rollDeadzone = jetCfg.ROLL_DEADZONE ?? 0.015;

  // Optional-guarded PBR maps: prefers playerJet* maps from core-v4, falls back cleanly to aircraft*
  const skinMap = textures && (textures.playerJetMap || textures.aircraftMap)
    ? (textures.playerJetMap || textures.aircraftMap)
    : null;
  const skinBump = textures && (textures.playerJetBump || textures.aircraftBump)
    ? (textures.playerJetBump || textures.aircraftBump)
    : null;
  const skinRoughness = textures && (textures.playerJetRoughness || textures.aircraftRoughness)
    ? (textures.playerJetRoughness || textures.aircraftRoughness)
    : null;
  const softParticle = textures && textures.softParticle ? textures.softParticle : null;

  // Root group sits on track spline + lateralOffset * right, yawed along track tangent
  const group = new THREE.Group();
  group.name = 'CoastalJetRoot';

  // Scaled inner airframe rotates for bank, yawSlip, pitchG, and supersonic vibration
  const airframe = new THREE.Group();
  airframe.name = 'CoastalJetAirframe';
  airframe.rotation.order = 'YXZ';
  airframe.scale.setScalar(visualScale);
  group.add(airframe);

  // Separate unscaled world-space group for delicate Gaussian-feathered wingtip vortex contrails
  const trailGroup = new THREE.Group();
  trailGroup.name = 'CoastalJetWingtipTrails';

  // Sub-groups for 5-part wreckage cloning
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

  // --- Pure Native Three.js Materials (ultra-low draw calls, WebGL2 crisp reflections) ---
  const skinOpts = {
    color: skinMap ? 0xffffff : (colorCfg.JET_PRIMARY ?? 0xf1f4f8),
    roughness: skinRoughness ? 0.88 : 0.26,
    metalness: 0.22,
    envMapIntensity: 1.32
  };
  if (skinMap) skinOpts.map = skinMap;
  if (skinBump) {
    skinOpts.bumpMap = skinBump;
    skinOpts.bumpScale = 0.032;
  }
  if (skinRoughness) skinOpts.roughnessMap = skinRoughness;
  const skinMat = trackMat(new THREE.MeshStandardMaterial(skinOpts));

  // Vertex-colored livery paint material carrying REAL rivet/seam bump & satin/matte roughness breaks
  // across bold golden-yellow bands, crimson wingtips/stabilator tips/dorsal fin, and pearl accents.
  const paintOpts = {
    color: 0xffffff,
    vertexColors: true,
    roughness: skinRoughness ? 0.84 : 0.24,
    metalness: 0.19,
    envMapIntensity: 1.36
  };
  if (skinBump) {
    paintOpts.bumpMap = skinBump;
    paintOpts.bumpScale = 0.032;
  }
  if (skinRoughness) paintOpts.roughnessMap = skinRoughness;
  const paintMat = trackMat(new THREE.MeshStandardMaterial(paintOpts));

  // Compact PBR palette DataTexture for metallic trim, dark gunmetal spine, interior cockpit & nav lenses
  const palette = createJetPalette(THREE, [
    { key: 'whiteClean',     color: colorCfg.JET_PRIMARY ?? 0xf1f4f8,   roughness: 0.26, metalness: 0.18 },
    { key: 'silverTrim',     color: colorCfg.JET_SECONDARY ?? 0xc8d2de, roughness: 0.28, metalness: 0.44 },
    { key: 'spineGunmetal',  color: colorCfg.JET_SPINE ?? 0x2d3846,     roughness: 0.38, metalness: 0.50 },
    { key: 'dark',           color: colorCfg.JET_DARK ?? 0x18202c,      roughness: 0.48, metalness: 0.34 },
    { key: 'intakeThroat',   color: 0x090e15,                           roughness: 0.96, metalness: 0.08 },
    { key: 'flightSuit',     color: 0x3b483d,                           roughness: 0.80, metalness: 0.05 },
    { key: 'helmetVisor',    color: 0x0b1628,                           roughness: 0.06, metalness: 0.88 },
    { key: 'gold',           color: colorCfg.JET_GOLD ?? 0xf2b922,      roughness: 0.22, metalness: 0.24 },
    { key: 'crimson',        color: colorCfg.JET_ACCENT ?? 0xdc2f29,    roughness: 0.22, metalness: 0.20 },
    { key: 'nozzleDarkTi',   color: colorCfg.JET_NOZZLE ?? 0x262d36,    roughness: 0.24, metalness: 0.90 },
    { key: 'nozzleBronze',   color: 0x6b5645,                           roughness: 0.24, metalness: 0.90 },
    { key: 'nozzleLiner',    color: 0x1b2028,                           roughness: 0.54, metalness: 0.65 },
    { key: 'titaniumEdge',   color: 0xb2becb,                           roughness: 0.20, metalness: 0.86 },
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
    envMapIntensity: 1.28
  }));

  // Higher envMapIntensity metallic material dedicated to the 16-petal variable-geometry exhaust nozzle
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
    envMapIntensity: 1.65
  }));

  // Hero sculpted teardrop sapphire cockpit canopy revealing interior tub, seat, grab loop & emerald HUD
  const canopyMat = trackMat(new THREE.MeshPhysicalMaterial({
    color: colorCfg.JET_CANOPY_TINT ?? 0x13325c,
    metalness: 0.28,
    roughness: 0.02,
    clearcoat: 1.0,
    clearcoatRoughness: 0.015,
    iridescence: 0.65,
    iridescenceIOR: 1.46,
    iridescenceThicknessRange: [180, 460],
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    envMapIntensity: 2.8
  }));

  const hudMat = trackMat(new THREE.MeshBasicMaterial({
    color: 0x38ffaa,
    transparent: true,
    opacity: 0.30,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide
  }));

  const afterburnerRingsMat = trackMat(new THREE.MeshBasicMaterial({
    color: 0xffffff,
    vertexColors: true,
    transparent: true,
    opacity: 1.0,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  }));

  const navTailMat = trackMat(new THREE.MeshBasicMaterial({ color: colorCfg.NAV_TAIL }));

  // Linear color swatches for vertex-colored bump+roughness paintMat meshes
  const cPearl = new THREE.Color(colorCfg.JET_PRIMARY ?? 0xf1f4f8);
  const cGold = new THREE.Color(colorCfg.JET_GOLD ?? 0xf2b922);
  const cCrimson = new THREE.Color(colorCfg.JET_ACCENT ?? 0xdc2f29);
  const cSlate = new THREE.Color(colorCfg.JET_SPINE ?? 0x2d3846);
  const cTitanium = new THREE.Color(0xa6b2c0);

  const enableShadow = (mesh, cast = true, receive = true) => {
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    return mesh;
  };

  // --- 1. Sculpted Supersonic Lofted Fuselage (engineCoreGroup, textured skinMat) ---
  const fuselageGeo = trackGeo(createLoftedFuselage(THREE));
  const fuselage = enableShadow(new THREE.Mesh(fuselageGeo, skinMat), true, true);
  engineCoreGroup.add(fuselage);

  const engineAirframeParts = [];

  // Dark gunmetal spine avionics ridge running from canopy fairing to dorsal fin root
  const spineShape = new THREE.Shape();
  spineShape.moveTo(0, 0.56);
  spineShape.lineTo(0.42, 0.38);
  spineShape.lineTo(0.68, 0.0);
  spineShape.lineTo(-0.68, 0.0);
  spineShape.lineTo(-0.42, 0.38);
  spineShape.closePath();

  const spineGeo = new THREE.ExtrudeGeometry(spineShape, {
    depth: 3.88,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.05,
    bevelSegments: 2
  });
  {
    const pos = spineGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i);
      const t = Math.min(1, Math.max(0, z / 3.88));
      pos.setX(i, pos.getX(i) * (1.0 - t * 0.24));
      pos.setY(i, pos.getY(i) * (1.0 - t * 0.40));
    }
    pos.needsUpdate = true;
    ensureNormals(spineGeo);
  }
  engineAirframeParts.push(
    prepareGeometryPart(THREE, spineGeo, makeTransformMatrix(THREE, [0, 0.58, -0.04]), swU.whiteClean)
  );
  spineGeo.dispose();

  // Dark gunmetal central spine avionics ridge cap
  const avionicsRidgeGeo = new THREE.BoxGeometry(0.46, 0.13, 3.10);
  engineAirframeParts.push(
    prepareGeometryPart(THREE, avionicsRidgeGeo, makeTransformMatrix(THREE, [0, 0.99, 1.48], [-0.045, 0, 0]), swU.spineGunmetal)
  );
  avionicsRidgeGeo.dispose();

  // Recessed cooling vent louvers flanking the gunmetal avionics spine (6 per side)
  const louverSlotGeo = new THREE.BoxGeometry(0.055, 0.032, 0.18);
  const louverFinGeo = new THREE.BoxGeometry(0.068, 0.018, 0.14);
  for (const s of [-1, 1]) {
    for (let k = 0; k < 6; k++) {
      const zPos = 0.24 + k * 0.34;
      const yPos = 0.98 - k * 0.018;
      engineAirframeParts.push(
        prepareGeometryPart(
          THREE,
          louverSlotGeo,
          makeTransformMatrix(THREE, [s * 0.25, yPos, zPos], [0, 0, s * -0.58]),
          swU.intakeThroat
        )
      );
      engineAirframeParts.push(
        prepareGeometryPart(
          THREE,
          louverFinGeo,
          makeTransformMatrix(THREE, [s * 0.265, yPos + 0.008, zPos], [0.22, 0, s * -0.58]),
          swU.titaniumEdge
        )
      );
    }
  }
  louverSlotGeo.dispose();
  louverFinGeo.dispose();

  // Subtle dorsal UHF blade antenna & GPS dome blister ahead of the tall dorsal fin
  const spineBladeGeo = new THREE.BoxGeometry(0.032, 0.24, 0.28);
  engineAirframeParts.push(
    prepareGeometryPart(THREE, spineBladeGeo, makeTransformMatrix(THREE, [0, 1.14, 0.36], [-0.34, 0, 0]), swU.dark)
  );
  spineBladeGeo.dispose();

  const gpsBlisterGeo = new THREE.SphereGeometry(0.09, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.55);
  engineAirframeParts.push(
    prepareGeometryPart(THREE, gpsBlisterGeo, makeTransformMatrix(THREE, [0, 1.03, 0.92], null, [1.0, 0.52, 1.45]), swU.silverTrim)
  );
  gpsBlisterGeo.dispose();

  // Crisp aft fuselage seam lines, ventral keel fairings & angled stability strakes
  const deckSeamGeo = new THREE.BoxGeometry(0.042, 0.036, 2.58);
  const strakeGeo = new THREE.BoxGeometry(0.06, 0.36, 1.95);
  for (const s of [-1, 1]) {
    engineAirframeParts.push(
      prepareGeometryPart(
        THREE,
        deckSeamGeo,
        makeTransformMatrix(THREE, [s * 0.58, 0.87, 1.88], [0.042, s * -0.08, 0]),
        swU.spineGunmetal
      )
    );
    engineAirframeParts.push(
      prepareGeometryPart(
        THREE,
        strakeGeo,
        makeTransformMatrix(THREE, [s * 0.52, -0.78, 3.12], [0.04, 0, s * 0.52]),
        swU.spineGunmetal
      )
    );
  }
  deckSeamGeo.dispose();
  strakeGeo.dispose();

  const ventralKeelGeo = new THREE.BoxGeometry(0.28, 0.16, 2.40);
  engineAirframeParts.push(
    prepareGeometryPart(THREE, ventralKeelGeo, makeTransformMatrix(THREE, [0, -0.82, 2.75]), swU.spineGunmetal)
  );
  ventralKeelGeo.dispose();

  // --- 2. Nose Cone, Probes, Detailed Cockpit Interior & Clearcoat Sapphire Canopy ---
  const noseStaticParts = [];

  const radomeGeo = new THREE.ConeGeometry(0.45, 1.92, 28);
  radomeGeo.rotateX(-Math.PI / 2);
  noseStaticParts.push(
    prepareGeometryPart(
      THREE,
      radomeGeo,
      makeTransformMatrix(THREE, [0, -0.04, -4.92], null, [1.04, 0.90, 1.0]),
      swU.whiteClean
    )
  );
  radomeGeo.dispose();

  // Matte charcoal radar tip cap & lightning diverter strips
  const tipCapGeo = new THREE.ConeGeometry(0.18, 0.64, 18);
  tipCapGeo.rotateX(-Math.PI / 2);
  noseStaticParts.push(
    prepareGeometryPart(THREE, tipCapGeo, makeTransformMatrix(THREE, [0, -0.04, -5.70]), swU.dark)
  );
  tipCapGeo.dispose();

  const diverterGeo = new THREE.BoxGeometry(0.016, 0.016, 1.18);
  for (let d = 0; d < 4; d++) {
    const a = (d * Math.PI) / 2 + Math.PI / 4;
    noseStaticParts.push(
      prepareGeometryPart(
        THREE,
        diverterGeo,
        makeTransformMatrix(
          THREE,
          [Math.cos(a) * 0.25, -0.04 + Math.sin(a) * 0.22, -4.96],
          [Math.sin(a) * 0.18, -Math.cos(a) * 0.19, a]
        ),
        swU.titaniumEdge
      )
    );
  }
  diverterGeo.dispose();

  // Multi-stage titanium pitot boom + twin flanking AOA probes
  const pitotBaseGeo = new THREE.CylinderGeometry(0.024, 0.036, 0.28, 10);
  pitotBaseGeo.rotateX(-Math.PI / 2);
  noseStaticParts.push(
    prepareGeometryPart(THREE, pitotBaseGeo, makeTransformMatrix(THREE, [0, -0.04, -6.02]), swU.spineGunmetal)
  );
  pitotBaseGeo.dispose();

  const pitotNeedleGeo = new THREE.CylinderGeometry(0.008, 0.018, 0.42, 8);
  pitotNeedleGeo.rotateX(-Math.PI / 2);
  noseStaticParts.push(
    prepareGeometryPart(THREE, pitotNeedleGeo, makeTransformMatrix(THREE, [0, -0.04, -6.30]), swU.titaniumEdge)
  );
  pitotNeedleGeo.dispose();

  const aoaGeo = new THREE.BoxGeometry(0.11, 0.018, 0.055);
  for (const s of [-1, 1]) {
    noseStaticParts.push(
      prepareGeometryPart(THREE, aoaGeo, makeTransformMatrix(THREE, [s * 0.62, -0.06, -3.55]), swU.titaniumEdge)
    );
  }
  aoaGeo.dispose();

  // Solid forward fuselage collar so detached nose wreckage reads heroically
  const noseCollarGeo = new THREE.CylinderGeometry(0.68, 0.94, 1.68, 24);
  noseCollarGeo.rotateX(Math.PI / 2);
  noseStaticParts.push(
    prepareGeometryPart(
      THREE,
      noseCollarGeo,
      makeTransformMatrix(THREE, [0, 0.0, -3.14], null, [1.0, 0.72, 1.0]),
      swU.whiteClean
    )
  );
  noseCollarGeo.dispose();

  // Dark matte anti-glare panel directly ahead of windscreen
  const antiGlareGeo = new THREE.BoxGeometry(0.76, 0.08, 1.12);
  noseStaticParts.push(
    prepareGeometryPart(THREE, antiGlareGeo, makeTransformMatrix(THREE, [0, 0.57, -3.02], [0.16, 0, 0]), swU.dark)
  );
  antiGlareGeo.dispose();

  // --- Detailed Interior Cockpit Tub, Ejection Seat, Grab Loop & Pilot Silhouette ---
  const tubGeo = new THREE.BoxGeometry(1.02, 0.38, 2.48);
  noseStaticParts.push(
    prepareGeometryPart(THREE, tubGeo, makeTransformMatrix(THREE, [0, 0.54, -1.32]), swU.intakeThroat)
  );
  tubGeo.dispose();

  // Port & starboard side avionics consoles + recessed glare shield hood
  const consoleGeo = new THREE.BoxGeometry(0.18, 0.16, 1.62);
  for (const s of [-1, 1]) {
    noseStaticParts.push(
      prepareGeometryPart(THREE, consoleGeo, makeTransformMatrix(THREE, [s * 0.40, 0.70, -1.38]), swU.spineGunmetal)
    );
  }
  consoleGeo.dispose();

  const glareShieldGeo = new THREE.BoxGeometry(0.66, 0.20, 0.44);
  noseStaticParts.push(
    prepareGeometryPart(THREE, glareShieldGeo, makeTransformMatrix(THREE, [0, 0.80, -2.06], [0.18, 0, 0]), swU.dark)
  );
  glareShieldGeo.dispose();

  // Ejection seat frame, vertical guide rails, ribbed cushion & angled headrest
  const seatBackGeo = new THREE.BoxGeometry(0.42, 0.56, 0.18);
  noseStaticParts.push(
    prepareGeometryPart(THREE, seatBackGeo, makeTransformMatrix(THREE, [0, 0.88, -0.96], [-0.22, 0, 0]), swU.dark)
  );
  seatBackGeo.dispose();

  const seatRailGeo = new THREE.BoxGeometry(0.045, 0.68, 0.055);
  for (const s of [-1, 1]) {
    noseStaticParts.push(
      prepareGeometryPart(THREE, seatRailGeo, makeTransformMatrix(THREE, [s * 0.21, 0.94, -0.90], [-0.22, 0, 0]), swU.titaniumEdge)
    );
  }
  seatRailGeo.dispose();

  const headrestGeo = new THREE.BoxGeometry(0.32, 0.24, 0.20);
  noseStaticParts.push(
    prepareGeometryPart(THREE, headrestGeo, makeTransformMatrix(THREE, [0, 1.24, -0.90], [-0.22, 0, 0]), swU.spineGunmetal)
  );
  headrestGeo.dispose();

  // Signature yellow-and-black ejection grab loop right atop the headrest & front seat edge!
  const grabLoopGeo = new THREE.TorusGeometry(0.075, 0.018, 8, 16);
  noseStaticParts.push(
    prepareGeometryPart(THREE, grabLoopGeo, makeTransformMatrix(THREE, [0, 1.38, -0.91], [-0.18, 0, 0]), swU.gold)
  );
  grabLoopGeo.dispose();

  const grabStripeGeo = new THREE.BoxGeometry(0.036, 0.052, 0.052);
  noseStaticParts.push(
    prepareGeometryPart(THREE, grabStripeGeo, makeTransformMatrix(THREE, [0, 1.44, -0.92]), swU.dark)
  );
  grabStripeGeo.dispose();

  // Pilot torso/shoulders, flight helmet & dark reflective visor
  const torsoGeo = new THREE.BoxGeometry(0.42, 0.34, 0.28);
  noseStaticParts.push(
    prepareGeometryPart(THREE, torsoGeo, makeTransformMatrix(THREE, [0, 0.84, -1.26], [-0.12, 0, 0]), swU.flightSuit)
  );
  torsoGeo.dispose();

  const helmetGeo = new THREE.SphereGeometry(0.185, 16, 14);
  noseStaticParts.push(
    prepareGeometryPart(THREE, helmetGeo, makeTransformMatrix(THREE, [0, 1.12, -1.26]), swU.silverTrim)
  );
  helmetGeo.dispose();

  const visorGeo = new THREE.SphereGeometry(0.165, 12, 10, 0, Math.PI, 0.35, 0.85);
  noseStaticParts.push(
    prepareGeometryPart(THREE, visorGeo, makeTransformMatrix(THREE, [0, 1.12, -1.32], [0.15, Math.PI, 0]), swU.helmetVisor)
  );
  visorGeo.dispose();

  // Iconic golden-yellow cockpit collar & cheek fairings framing the dark sapphire canopy
  const collarRingGeo = new THREE.TorusGeometry(1.0, 0.12, 12, 36);
  collarRingGeo.rotateX(Math.PI / 2);
  noseStaticParts.push(
    prepareGeometryPart(
      THREE,
      collarRingGeo,
      makeTransformMatrix(THREE, [0, 0.63, -1.24], null, [0.76, 1.12, 1.70]),
      swU.gold
    )
  );
  collarRingGeo.dispose();

  const cheekGeo = new THREE.BoxGeometry(0.26, 0.24, 2.08);
  for (const s of [-1, 1]) {
    noseStaticParts.push(
      prepareGeometryPart(
        THREE,
        cheekGeo,
        makeTransformMatrix(THREE, [s * 0.74, 0.68, -0.94], [0, s * -0.10, s * -0.30]),
        swU.gold
      )
    );
  }
  cheekGeo.dispose();

  // Crisp dark-titanium canopy arch frames & longitudinal base sill rails
  const addCanopyFrame = (zPos, radiusX, radiusY, tube, tiltX, swatchKey) => {
    const bowGeo = new THREE.TorusGeometry(1.0, tube, 10, 32, Math.PI);
    noseStaticParts.push(
      prepareGeometryPart(
        THREE,
        bowGeo,
        makeTransformMatrix(THREE, [0, 0.62, zPos], [tiltX, 0, 0], [radiusX, radiusY, 1.0]),
        swU[swatchKey]
      )
    );
    bowGeo.dispose();
  };
  addCanopyFrame(-2.00, 0.62, 0.79, 0.050, -0.36, 'spineGunmetal');
  addCanopyFrame(-1.02, 0.72, 0.89, 0.048, 0.02, 'spineGunmetal');
  addCanopyFrame(-0.10, 0.64, 0.74, 0.044, 0.22, 'spineGunmetal');

  const sillRailGeo = new THREE.BoxGeometry(0.055, 0.055, 2.95);
  for (const s of [-1, 1]) {
    noseStaticParts.push(
      prepareGeometryPart(
        THREE,
        sillRailGeo,
        makeTransformMatrix(THREE, [s * 0.68, 0.66, -1.24]),
        swU.spineGunmetal
      )
    );
  }
  sillRailGeo.dispose();

  const noseStaticGeo = mergeGeometryParts(noseStaticParts, trackGeo);
  const noseStaticMesh = enableShadow(new THREE.Mesh(noseStaticGeo, paletteMat), true, true);
  noseCockpitGroup.add(noseStaticMesh);

  // Faint emerald HUD combiner glass inside the forward windscreen
  const hudGeo = trackGeo(new THREE.PlaneGeometry(0.32, 0.24));
  const hudGlass = new THREE.Mesh(hudGeo, hudMat);
  hudGlass.position.set(0, 0.99, -1.94);
  hudGlass.rotation.x = -0.38;
  hudGlass.castShadow = false;
  hudGlass.receiveShadow = false;
  hudGlass.renderOrder = 1;
  noseCockpitGroup.add(hudGlass);

  // Hero sculpted clearcoat sapphire bubble canopy
  const canopyGeo = trackGeo(createCanopyGeometry(THREE));
  const canopy = enableShadow(new THREE.Mesh(canopyGeo, canopyMat), false, true);
  canopy.position.set(0, 0.62, -1.24);
  canopy.renderOrder = 2;
  noseCockpitGroup.add(canopy);

  // --- 3. Sculpted Recessed Twin Side Air Intakes with Splitter Plates & Compressor Fans ---
  const intakeCowlGeo = createIntakeCowlGeometry(THREE);
  const throatGeo = new THREE.BoxGeometry(0.64, 0.56, 0.42);
  const intakeGoldLipGeo = new THREE.BoxGeometry(0.76, 0.12, 0.30);
  const intakeLipTiGeo = new THREE.BoxGeometry(0.72, 0.055, 0.10);
  const splitterGeo = new THREE.BoxGeometry(0.052, 0.72, 1.05);
  const fanHubGeo = new THREE.ConeGeometry(0.08, 0.24, 12);
  fanHubGeo.rotateX(-Math.PI / 2);
  const fanBladeGeo = new THREE.BoxGeometry(0.24, 0.022, 0.06);

  for (const s of [-1, 1]) {
    const intakeMatrix = makeTransformMatrix(THREE, [s * 1.19, -0.06, -1.44], [0, s * -0.06, 0]);

    engineAirframeParts.push(
      prepareGeometryPart(THREE, intakeCowlGeo, intakeMatrix, swU.whiteClean)
    );
    // Deep recessed matte-black duct throat backing behind the visible compressor fan
    engineAirframeParts.push(
      prepareGeometryPart(
        THREE,
        throatGeo,
        makeTransformMatrix(THREE, [s * 0.02, -0.02, 0.26], null, null, intakeMatrix),
        swU.intakeThroat
      )
    );
    // Golden upper brow accent & crisp titanium leading intake lip
    engineAirframeParts.push(
      prepareGeometryPart(
        THREE,
        intakeGoldLipGeo,
        makeTransformMatrix(THREE, [s * 0.02, 0.35, -0.05], [0, 0, s * -0.12], null, intakeMatrix),
        swU.gold
      )
    );
    engineAirframeParts.push(
      prepareGeometryPart(
        THREE,
        intakeLipTiGeo,
        makeTransformMatrix(THREE, [s * 0.02, -0.31, -0.12], null, null, intakeMatrix),
        swU.titaniumEdge
      )
    );
    // Boundary-layer splitter plate standing proud of fuselage flank
    engineAirframeParts.push(
      prepareGeometryPart(
        THREE,
        splitterGeo,
        makeTransformMatrix(THREE, [s * -0.39, 0.02, 0.16], null, null, intakeMatrix),
        swU.spineGunmetal
      )
    );
    // Visible internal compressor fan spinner & 12 angled dark-titanium blades recessed inside mouth
    engineAirframeParts.push(
      prepareGeometryPart(
        THREE,
        fanHubGeo,
        makeTransformMatrix(THREE, [s * 0.02, -0.02, -0.10], null, null, intakeMatrix),
        swU.titaniumEdge
      )
    );
    for (let b = 0; b < 12; b++) {
      const ang = (b / 12) * Math.PI * 2;
      engineAirframeParts.push(
        prepareGeometryPart(
          THREE,
          fanBladeGeo,
          makeTransformMatrix(
            THREE,
            [s * 0.02 + Math.cos(ang) * 0.14, -0.02 + Math.sin(ang) * 0.14, -0.06],
            [0.36, 0, ang],
            null,
            intakeMatrix
          ),
          b % 2 === 0 ? swU.nozzleDarkTi : swU.silverTrim
        )
      );
    }
  }
  intakeCowlGeo.dispose();
  throatGeo.dispose();
  intakeGoldLipGeo.dispose();
  intakeLipTiGeo.dispose();
  splitterGeo.dispose();
  fanHubGeo.dispose();
  fanBladeGeo.dispose();

  const engineAirframeStaticGeo = mergeGeometryParts(engineAirframeParts, trackGeo);
  const engineAirframeStatic = enableShadow(new THREE.Mesh(engineAirframeStaticGeo, paletteMat), true, true);
  engineCoreGroup.add(engineAirframeStatic);

  // --- 4. Ultra-Clean Supersonic Wings (Flap Fairings, Leading-Edge Slats & Slim Winglets) ---
  const leftWingGeo = trackGeo(createMainWingGeometry(THREE, -1));
  const rightWingGeo = trackGeo(createMainWingGeometry(THREE, 1));
  const leftGoldGeo = createWingBandGeometry(THREE, -1, 2.86, 4.08, 0.048, false);
  const rightGoldGeo = createWingBandGeometry(THREE, 1, 2.86, 4.08, 0.048, false);
  const leftPinInGeo = createWingBandGeometry(THREE, -1, 2.75, 2.86, 0.046, false);
  const rightPinInGeo = createWingBandGeometry(THREE, 1, 2.75, 2.86, 0.046, false);
  const leftPinOutGeo = createWingBandGeometry(THREE, -1, 4.08, 4.18, 0.046, false);
  const rightPinOutGeo = createWingBandGeometry(THREE, 1, 4.08, 4.18, 0.046, false);
  const leftRedTipGeo = createWingBandGeometry(THREE, -1, 4.18, 5.58, 0.048, true);
  const rightRedTipGeo = createWingBandGeometry(THREE, 1, 4.18, 5.58, 0.048, true);
  const leftWingletGeo = createWingletGeometry(THREE, -1);
  const rightWingletGeo = createWingletGeometry(THREE, 1);

  const fairingInGeo = createFlapFairingGeometry(THREE, 1.54, 0.24, 0.19);
  const fairingMidGeo = createFlapFairingGeometry(THREE, 1.28, 0.20, 0.16);
  const fairingOutGeo = createFlapFairingGeometry(THREE, 1.04, 0.16, 0.13);

  const leftAileronSrc = createAileronGeometry(THREE, -1);
  const rightAileronSrc = createAileronGeometry(THREE, 1);
  const aileronTrimGeo = new THREE.BoxGeometry(1.74, 0.088, 0.09);

  const leftAileronGeo = mergeGeometryParts([
    prepareGeometryPart(THREE, leftAileronSrc, null, null, cPearl),
    prepareGeometryPart(THREE, aileronTrimGeo, makeTransformMatrix(THREE, [0, 0.0, 0.31]), null, cCrimson)
  ], trackGeo);
  const rightAileronGeo = mergeGeometryParts([
    prepareGeometryPart(THREE, rightAileronSrc, null, null, cPearl),
    prepareGeometryPart(THREE, aileronTrimGeo, makeTransformMatrix(THREE, [0, 0.0, 0.31]), null, cCrimson)
  ], trackGeo);
  leftAileronSrc.dispose();
  rightAileronSrc.dispose();
  aileronTrimGeo.dispose();

  const flapSeamGeo = new THREE.BoxGeometry(2.15, 0.032, 0.04);
  const panelLineGeo = new THREE.BoxGeometry(0.038, 0.032, 1.52);
  const hatchLineGeo = new THREE.BoxGeometry(0.46, 0.028, 0.38);
  const slatBarGeo = new THREE.BoxGeometry(4.588, 0.088, 0.22);
  const sensorRailBodyGeo = new THREE.CylinderGeometry(0.056, 0.068, 1.98, 12);
  sensorRailBodyGeo.rotateX(Math.PI / 2);
  const sensorRailNoseGeo = new THREE.ConeGeometry(0.056, 0.36, 12);
  sensorRailNoseGeo.rotateX(-Math.PI / 2);
  const staticWickGeo = new THREE.CylinderGeometry(0.008, 0.014, 0.32, 6);
  staticWickGeo.rotateX(Math.PI / 2);
  const navBulbGeo = new THREE.SphereGeometry(0.068, 10, 8);
  const fairingCapGeo = new THREE.ConeGeometry(0.055, 0.18, 10);
  fairingCapGeo.rotateX(Math.PI / 2);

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

  const glowSpriteMatLeft = makeGlowSpriteMat(colorCfg.NAV_LEFT, 0.62);
  const glowSpriteMatRight = makeGlowSpriteMat(colorCfg.NAV_RIGHT, 0.62);
  const glowSpriteMatTail = makeGlowSpriteMat(colorCfg.NAV_TAIL, 0.80);

  const wingPivots = [];
  const wingTipMarkers = [];
  const ailerons = [];

  for (const s of [-1, 1]) {
    const isLeft = s === -1;
    const wingPivot = new THREE.Group();
    wingPivot.name = isLeft ? 'JetLeftWing' : 'JetRightWing';
    wingPivot.position.set(0, -0.02, 0);
    wingPivot.rotation.z = s * -0.022;

    // Textured pearl-white main wing (playerJetMap + Bump + Roughness)
    wingPivot.add(enableShadow(new THREE.Mesh(isLeft ? leftWingGeo : rightWingGeo, skinMat), true, true));

    // Merged vertex-colored livery overlays & flap-track fairings sharing real rivet/seam bump & roughness
    const fairDefs = [
      { x: 1.98, z: 1.38, geo: fairingInGeo,  capZ: 2.12, capR: 0.95 },
      { x: 3.04, z: 1.48, geo: fairingMidGeo, capZ: 2.09, capR: 0.82 },
      { x: 4.06, z: 1.56, geo: fairingOutGeo, capZ: 2.06, capR: 0.68 }
    ];
    const wingPaintParts = [
      prepareGeometryPart(THREE, isLeft ? leftPinInGeo : rightPinInGeo, null, null, cSlate),
      prepareGeometryPart(THREE, isLeft ? leftGoldGeo : rightGoldGeo, null, null, cGold),
      prepareGeometryPart(THREE, isLeft ? leftPinOutGeo : rightPinOutGeo, null, null, cSlate),
      prepareGeometryPart(THREE, isLeft ? leftRedTipGeo : rightRedTipGeo, null, null, cCrimson),
      prepareGeometryPart(
        THREE,
        isLeft ? leftWingletGeo : rightWingletGeo,
        makeTransformMatrix(THREE, [s * 5.56, 0.04, 1.24]),
        null,
        cCrimson
      )
    ];

    const wingHwParts = [
      // Crisp panel seams & inspection hatch outlines
      prepareGeometryPart(THREE, flapSeamGeo, makeTransformMatrix(THREE, [s * 2.08, 0.195, 1.48]), swU.spineGunmetal),
      prepareGeometryPart(THREE, panelLineGeo, makeTransformMatrix(THREE, [s * 2.18, 0.198, 0.50]), swU.spineGunmetal),
      prepareGeometryPart(THREE, hatchLineGeo, makeTransformMatrix(THREE, [s * 1.66, 0.21, 0.44]), swU.silverTrim),
      // Sleek titanium leading-edge slat tracing the swept leading edge
      prepareGeometryPart(
        THREE,
        slatBarGeo,
        makeTransformMatrix(THREE, [s * 3.54, 0.025, -0.597], [0, s * -0.512, 0]),
        swU.titaniumEdge
      ),
      // Refined aerodynamic wingtip sensor rail
      prepareGeometryPart(
        THREE,
        sensorRailBodyGeo,
        makeTransformMatrix(THREE, [s * 5.665, 0.02, 1.12]),
        swU.whiteClean
      ),
      prepareGeometryPart(
        THREE,
        sensorRailNoseGeo,
        makeTransformMatrix(THREE, [s * 5.665, 0.02, -0.05]),
        swU.titaniumEdge
      ),
      // Micro navigation light bulb embedded cleanly on wingtip rail shoulder
      prepareGeometryPart(
        THREE,
        navBulbGeo,
        makeTransformMatrix(THREE, [s * 5.665, 0.055, 0.78]),
        isLeft ? swU.navLeft : swU.navRight
      )
    ];

    for (let f = 0; f < fairDefs.length; f++) {
      const fd = fairDefs[f];
      const baseY = wingUndersideY(fd.x) + 0.03;
      wingPaintParts.push(
        prepareGeometryPart(THREE, fd.geo, makeTransformMatrix(THREE, [s * fd.x, baseY, fd.z]), null, cPearl)
      );
      wingHwParts.push(
        prepareGeometryPart(
          THREE,
          fairingCapGeo,
          makeTransformMatrix(THREE, [s * fd.x, baseY - 0.04, fd.capZ], null, fd.capR),
          swU.titaniumEdge
        )
      );
    }

    // Subtle trailing-edge static discharger wicks
    const wickPositions = [
      [4.96, 1.94],
      [5.38, 1.92],
      [5.665, 2.26]
    ];
    for (let w = 0; w < wickPositions.length; w++) {
      wingHwParts.push(
        prepareGeometryPart(
          THREE,
          staticWickGeo,
          makeTransformMatrix(THREE, [s * wickPositions[w][0], 0.015, wickPositions[w][1]]),
          swU.dark
        )
      );
    }

    // Small pearl/titanium tip cap accent on slim winglet top
    const wingletCapGeo = new THREE.BoxGeometry(0.05, 0.05, 0.34);
    wingPaintParts.push(
      prepareGeometryPart(
        THREE,
        wingletCapGeo,
        makeTransformMatrix(THREE, [s * 5.753, 0.59, 1.27], [0, 0, s * -0.34]),
        null,
        cTitanium
      )
    );
    wingletCapGeo.dispose();

    const wingPaintGeo = mergeGeometryParts(wingPaintParts, trackGeo);
    wingPivot.add(enableShadow(new THREE.Mesh(wingPaintGeo, paintMat), false, true));

    const wingHwGeo = mergeGeometryParts(wingHwParts, trackGeo);
    wingPivot.add(enableShadow(new THREE.Mesh(wingHwGeo, paletteMat), false, true));

    // Animated outboard trailing-edge aileron
    const aileronPivot = new THREE.Group();
    aileronPivot.position.set(s * 3.16, -0.01, 1.80);
    aileronPivot.add(enableShadow(new THREE.Mesh(isLeft ? leftAileronGeo : rightAileronGeo, paintMat), false, true));
    wingPivot.add(aileronPivot);
    ailerons.push({ pivot: aileronPivot, side: s });

    // Subtle wingtip micro nav glow halo
    const navSpriteMat = isLeft ? glowSpriteMatLeft : glowSpriteMatRight;
    if (navSpriteMat) {
      const halo = new THREE.Sprite(navSpriteMat);
      halo.position.set(s * 5.665, 0.055, 0.78);
      halo.scale.set(0.56, 0.56, 1);
      wingPivot.add(halo);
    }

    // Wingtip vortex trail emitter positioned at outer rail trailing edge
    const trailAnchor = new THREE.Object3D();
    trailAnchor.position.set(s * 5.67, 0.03, 2.08);
    wingPivot.add(trailAnchor);
    wingTipMarkers.push(trailAnchor);

    airframe.add(wingPivot);
    wingPivots.push(wingPivot);
  }

  leftGoldGeo.dispose();
  rightGoldGeo.dispose();
  leftPinInGeo.dispose();
  rightPinInGeo.dispose();
  leftPinOutGeo.dispose();
  rightPinOutGeo.dispose();
  leftRedTipGeo.dispose();
  rightRedTipGeo.dispose();
  leftWingletGeo.dispose();
  rightWingletGeo.dispose();
  fairingInGeo.dispose();
  fairingMidGeo.dispose();
  fairingOutGeo.dispose();
  flapSeamGeo.dispose();
  panelLineGeo.dispose();
  hatchLineGeo.dispose();
  slatBarGeo.dispose();
  sensorRailBodyGeo.dispose();
  sensorRailNoseGeo.dispose();
  staticWickGeo.dispose();
  navBulbGeo.dispose();
  fairingCapGeo.dispose();

  // --- 5. Swept Horizontal Tailplanes (skinMat main + bump-mapped crimson tips!) ---
  const leftStabGeo = trackGeo(createStabilatorGeometry(THREE, -1));
  const rightStabGeo = trackGeo(createStabilatorGeometry(THREE, 1));
  const leftStabTipSrc = createStabilatorTipGeometry(THREE, -1);
  const rightStabTipSrc = createStabilatorTipGeometry(THREE, 1);
  const stabLeadGeo = new THREE.BoxGeometry(2.28, 0.045, 0.10);

  const leftStabTipGeo = mergeGeometryParts([
    prepareGeometryPart(THREE, leftStabTipSrc, null, null, cCrimson),
    prepareGeometryPart(THREE, stabLeadGeo, makeTransformMatrix(THREE, [-1.08, 0.01, -0.31], [0, 0.486, 0]), null, cTitanium)
  ], trackGeo);
  const rightStabTipGeo = mergeGeometryParts([
    prepareGeometryPart(THREE, rightStabTipSrc, null, null, cCrimson),
    prepareGeometryPart(THREE, stabLeadGeo, makeTransformMatrix(THREE, [1.08, 0.01, -0.31], [0, -0.486, 0]), null, cTitanium)
  ], trackGeo);
  leftStabTipSrc.dispose();
  rightStabTipSrc.dispose();
  stabLeadGeo.dispose();

  const stabilators = [];
  for (const s of [-1, 1]) {
    const isLeft = s === -1;
    const stabPivot = new THREE.Group();
    stabPivot.position.set(s * 0.96, -0.08, 3.18);
    stabPivot.rotation.z = s * -0.06;

    stabPivot.add(enableShadow(new THREE.Mesh(isLeft ? leftStabGeo : rightStabGeo, skinMat), true, true));
    stabPivot.add(enableShadow(new THREE.Mesh(isLeft ? leftStabTipGeo : rightStabTipGeo, paintMat), false, true));

    engineCoreGroup.add(stabPivot);
    stabilators.push({ pivot: stabPivot, side: s });
  }

  // --- 6. Tall Crimson Dorsal Vertical Stabilizer Fin (bump + roughness mapped!) ---
  dorsalFinGroup.position.set(0, 0.72, 2.52);

  const dorsalFinGeo = createDorsalFinGeometry(THREE);
  const dorsalPanelGeo = createDorsalFinPanelGeometry(THREE);
  const finRootGeo = new THREE.BoxGeometry(0.46, 0.14, 3.14);
  const finGoldAccentGeo = new THREE.BoxGeometry(0.36, 0.15, 0.88);

  const tailPaintGeo = mergeGeometryParts([
    prepareGeometryPart(THREE, dorsalFinGeo, null, null, cCrimson),
    prepareGeometryPart(THREE, dorsalPanelGeo, null, null, cPearl),
    prepareGeometryPart(THREE, finRootGeo, makeTransformMatrix(THREE, [0, 0.04, -0.25]), null, cPearl),
    prepareGeometryPart(THREE, finGoldAccentGeo, makeTransformMatrix(THREE, [0, 0.22, -1.42], [-0.35, 0, 0]), null, cGold)
  ], trackGeo);
  dorsalFinGeo.dispose();
  dorsalPanelGeo.dispose();
  finRootGeo.dispose();
  finGoldAccentGeo.dispose();

  dorsalFinGroup.add(enableShadow(new THREE.Mesh(tailPaintGeo, paintMat), true, true));

  // Dorsal fin hardware: RWR sensor pod, blade antennas & trailing static wicks
  const finHwParts = [];
  const rwrPodGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.68, 10);
  rwrPodGeo.rotateX(Math.PI / 2);
  finHwParts.push(
    prepareGeometryPart(THREE, rwrPodGeo, makeTransformMatrix(THREE, [0, 2.40, 0.80]), swU.spineGunmetal)
  );
  rwrPodGeo.dispose();

  const finBladeGeo = new THREE.BoxGeometry(0.028, 0.26, 0.24);
  finHwParts.push(
    prepareGeometryPart(THREE, finBladeGeo, makeTransformMatrix(THREE, [0, 2.60, 0.56], [-0.36, 0, 0]), swU.dark)
  );
  finBladeGeo.dispose();

  const tailWickGeo = new THREE.CylinderGeometry(0.008, 0.014, 0.30, 6);
  tailWickGeo.rotateX(Math.PI / 2);
  finHwParts.push(
    prepareGeometryPart(THREE, tailWickGeo, makeTransformMatrix(THREE, [0, 2.18, 1.27]), swU.dark)
  );
  finHwParts.push(
    prepareGeometryPart(THREE, tailWickGeo, makeTransformMatrix(THREE, [0, 1.18, 1.48]), swU.dark)
  );
  tailWickGeo.dispose();

  const finHwGeo = mergeGeometryParts(finHwParts, trackGeo);
  dorsalFinGroup.add(enableShadow(new THREE.Mesh(finHwGeo, paletteMat), false, true));

  // Animated central rudder kicking cleanly into turns (bump + roughness mapped)
  const rudderSrcGeo = createRudderGeometry(THREE);
  const rudderGeo = mergeGeometryParts([prepareGeometryPart(THREE, rudderSrcGeo, null, null, cCrimson)], trackGeo);
  rudderSrcGeo.dispose();

  const rudderPivot = new THREE.Group();
  rudderPivot.position.set(0, 0.28, 1.32);
  rudderPivot.rotation.x = -0.09;
  rudderPivot.add(enableShadow(new THREE.Mesh(rudderGeo, paintMat), false, true));
  dorsalFinGroup.add(rudderPivot);

  // Tail strobe navigation beacon
  const tailBeaconGeo = trackGeo(new THREE.SphereGeometry(0.075, 10, 8));
  const tailStrobeMesh = new THREE.Mesh(tailBeaconGeo, navTailMat);
  tailStrobeMesh.position.set(0, 2.54, 0.84);
  dorsalFinGroup.add(tailStrobeMesh);

  let tailStrobeSprite = null;
  if (glowSpriteMatTail) {
    tailStrobeSprite = new THREE.Sprite(glowSpriteMatTail);
    tailStrobeSprite.position.set(0, 2.54, 0.84);
    tailStrobeSprite.scale.set(0.76, 0.76, 1);
    dorsalFinGroup.add(tailStrobeSprite);
  }

  // --- 7. Massive Variable-Geometry 16-Petal Central Exhaust Nozzle & Mach-Diamond Afterburner ---
  const engineGroup = new THREE.Group();
  engineGroup.name = 'JetCentralEngine';
  engineGroup.position.set(0, 0.02, 4.30);

  const nozzleParts = [];

  // Brushed metallic heat-shield cooling ring collar
  const heatRingGeo = new THREE.CylinderGeometry(0.98, 0.94, 0.44, 36);
  heatRingGeo.rotateX(Math.PI / 2);
  nozzleParts.push(
    prepareGeometryPart(THREE, heatRingGeo, makeTransformMatrix(THREE, [0, 0, -0.06]), swU.nozzleBronze)
  );
  heatRingGeo.dispose();

  // Dark titanium inner collar shroud
  const nozzleShroudGeo = new THREE.CylinderGeometry(0.91, 0.78, 0.56, 36, 1, false);
  nozzleShroudGeo.rotateX(Math.PI / 2);
  nozzleParts.push(
    prepareGeometryPart(THREE, nozzleShroudGeo, makeTransformMatrix(THREE, [0, 0, 0.28]), swU.nozzleDarkTi)
  );
  nozzleShroudGeo.dispose();

  // 16 overlapping dark-titanium / burnt-bronze feathered petals + hydraulic actuator linkages
  const petalGeo = createNozzlePetalGeometry(THREE);
  const actuatorGeo = new THREE.CylinderGeometry(0.018, 0.022, 0.48, 6);
  actuatorGeo.rotateX(Math.PI / 2);
  const petalCount = 16;

  for (let p = 0; p < petalCount; p++) {
    const angle = (p / petalCount) * Math.PI * 2;
    const isOuter = p % 2 === 0;
    const r = isOuter ? 0.795 : 0.748;
    nozzleParts.push(
      prepareGeometryPart(
        THREE,
        petalGeo,
        makeTransformMatrix(
          THREE,
          [Math.cos(angle) * r, Math.sin(angle) * r, 0.52],
          [-0.19, 0, angle + Math.PI / 2]
        ),
        isOuter ? swU.nozzleDarkTi : swU.nozzleBronze
      )
    );
    // Crisp hydraulic actuator rod linking collar ring onto each petal hinge
    const actR = 0.89;
    nozzleParts.push(
      prepareGeometryPart(
        THREE,
        actuatorGeo,
        makeTransformMatrix(
          THREE,
          [Math.cos(angle) * actR, Math.sin(angle) * actR, 0.24],
          [Math.sin(angle) * 0.14, -Math.cos(angle) * 0.14, 0]
        ),
        swU.titaniumEdge
      )
    );
  }
  petalGeo.dispose();
  actuatorGeo.dispose();

  // Recessed turbine cooling ring liner + flameholder inner bezel ring
  const bezelGeo = new THREE.TorusGeometry(0.675, 0.052, 10, 36);
  nozzleParts.push(
    prepareGeometryPart(THREE, bezelGeo, makeTransformMatrix(THREE, [0, 0, 0.74]), swU.titaniumEdge)
  );
  bezelGeo.dispose();

  const coolingLinerGeo = new THREE.CylinderGeometry(0.65, 0.56, 0.82, 28, 1, true);
  coolingLinerGeo.rotateX(Math.PI / 2);
  nozzleParts.push(
    prepareGeometryPart(THREE, coolingLinerGeo, makeTransformMatrix(THREE, [0, 0, 0.44]), swU.nozzleLiner)
  );
  coolingLinerGeo.dispose();

  // Subtle ribbed flameholder liner ring inside recessed cavity
  const ribGeo = new THREE.TorusGeometry(0.58, 0.022, 6, 28);
  nozzleParts.push(
    prepareGeometryPart(THREE, ribGeo, makeTransformMatrix(THREE, [0, 0, 0.56]), swU.spineGunmetal)
  );
  ribGeo.dispose();

  const engineNozzleStaticGeo = mergeGeometryParts(nozzleParts, trackGeo);
  const engineNozzleStatic = enableShadow(new THREE.Mesh(engineNozzleStaticGeo, nozzlePaletteMat), true, true);
  engineGroup.add(engineNozzleStatic);

  // Pulsing white-hot -> molten amber -> orange core disc (animated GLSL shader)
  const turbineGlowMat = trackMat(createTurbineGlowShaderMaterial(THREE));
  const coreDiscGeo = trackGeo(new THREE.CircleGeometry(0.60, 32));
  const coreDisc = new THREE.Mesh(coreDiscGeo, turbineGlowMat);
  coreDisc.position.z = 0.46;
  engineGroup.add(coreDisc);

  // Merged additive afterburner core + rim rings
  const coreRingCol = new THREE.Color(0xfff8d6).multiplyScalar(0.95);
  const rimRingCol = new THREE.Color(0xff9c24).multiplyScalar(0.88);
  const coreRingGeo = new THREE.TorusGeometry(0.49, 0.052, 8, 28);
  const rimRingGeo = new THREE.TorusGeometry(0.59, 0.042, 8, 28);
  const afterburnerRingsGeo = mergeGeometryParts([
    prepareGeometryPart(THREE, coreRingGeo, makeTransformMatrix(THREE, [0, 0, 0.62]), null, coreRingCol),
    prepareGeometryPart(THREE, rimRingGeo, makeTransformMatrix(THREE, [0, 0, 0.69]), null, rimRingCol)
  ], trackGeo);
  coreRingGeo.dispose();
  rimRingGeo.dispose();
  const afterburnerRings = new THREE.Mesh(afterburnerRingsGeo, afterburnerRingsMat);
  engineGroup.add(afterburnerRings);

  // Nozzle exhaust world marker
  const nozzleMarker = new THREE.Object3D();
  nozzleMarker.position.set(0, 0, 0.78);
  engineGroup.add(nozzleMarker);

  // 3-layer roaring GLSL afterburner Mach-diamond flame plume (stripped cleanly on wreckage!)
  const outerPlumeGeo = trackGeo(new THREE.CylinderGeometry(0.10, 0.76, 6.10, 22, 12, true));
  outerPlumeGeo.rotateX(Math.PI / 2);
  outerPlumeGeo.translate(0, 0, 3.05);

  const midPlumeGeo = trackGeo(new THREE.CylinderGeometry(0.06, 0.55, 4.55, 18, 10, true));
  midPlumeGeo.rotateX(Math.PI / 2);
  midPlumeGeo.translate(0, 0, 2.275);

  const innerPlumeGeo = trackGeo(new THREE.CylinderGeometry(0.03, 0.35, 2.80, 14, 8, true));
  innerPlumeGeo.rotateX(Math.PI / 2);
  innerPlumeGeo.translate(0, 0, 1.40);

  const outerPlumeMat = trackMat(createExhaustShaderMaterial(THREE, 0xffaa22, 0xe83b0f, 0.92));
  const midPlumeMat = trackMat(createExhaustShaderMaterial(THREE, 0xffe866, 0xff7718, 0.95));
  const innerPlumeMat = trackMat(createExhaustShaderMaterial(THREE, 0xffffff, 0xffee88, 0.98));

  const outerPlume = new THREE.Mesh(outerPlumeGeo, outerPlumeMat);
  outerPlume.position.z = 0.58;
  outerPlume.castShadow = false;
  outerPlume.receiveShadow = false;
  outerPlume.renderOrder = 3;
  outerPlume.userData.isPlume = true;
  engineGroup.add(outerPlume);

  const midPlume = new THREE.Mesh(midPlumeGeo, midPlumeMat);
  midPlume.position.z = 0.56;
  midPlume.castShadow = false;
  midPlume.receiveShadow = false;
  midPlume.renderOrder = 4;
  midPlume.userData.isPlume = true;
  engineGroup.add(midPlume);

  const innerPlume = new THREE.Mesh(innerPlumeGeo, innerPlumeMat);
  innerPlume.position.z = 0.54;
  innerPlume.castShadow = false;
  innerPlume.receiveShadow = false;
  innerPlume.renderOrder = 5;
  innerPlume.userData.isPlume = true;
  engineGroup.add(innerPlume);

  // Subtle warm additive afterburner flare halo
  let burnerGlowSprite = null;
  if (softParticle) {
    const burnerSpriteMat = trackMat(new THREE.SpriteMaterial({
      map: softParticle,
      color: 0xff8c20,
      transparent: true,
      opacity: 0.54,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    }));
    burnerGlowSprite = new THREE.Sprite(burnerSpriteMat);
    burnerGlowSprite.position.set(0, 0, 1.38);
    burnerGlowSprite.scale.set(2.45, 2.25, 1);
    burnerGlowSprite.castShadow = false;
    burnerGlowSprite.renderOrder = 6;
    burnerGlowSprite.userData.isPlume = true;
    engineGroup.add(burnerGlowSprite);
  }

  engineCoreGroup.add(engineGroup);

  // Dynamic warm orange-amber PointLight illuminating tailplanes & waves beneath the scaled jet
  const burnerLight = new THREE.PointLight(0xff9630, 32, 72, 1.45);
  burnerLight.position.set(0, -0.22, 6.2);
  burnerLight.castShadow = false;
  airframe.add(burnerLight);

  // --- 8. Subtle Shimmering Transonic Mach Vapor Collar at 900+ m/s ---
  const machConeGeo = trackGeo(new THREE.CylinderGeometry(4.05, 0.58, 2.50, 32, 1, true));
  machConeGeo.rotateX(Math.PI / 2);
  const machConeMat = trackMat(createMachConeShaderMaterial(THREE));
  const machCone = new THREE.Mesh(machConeGeo, machConeMat);
  machCone.position.set(0, 0.14, 1.12);
  machCone.castShadow = false;
  machCone.receiveShadow = false;
  machCone.renderOrder = 5;
  machCone.visible = false;
  airframe.add(machCone);

  // --- 9. Delicate Atmospheric World-Space Wingtip Vortex Contrails ---
  const trailMat = trackMat(createTrailShaderMaterial(THREE));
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

  function updateVisuals(time, dt, emitTrails) {
    const bankNorm = Math.max(-1, Math.min(1, bank / Math.max(0.01, maxBank)));
    const bankAbs = Math.abs(bankNorm);

    // Organic supersonic airborne bob + crisp micro-vibration
    const vibAmp = 0.014 + speedRatio * 0.028 + bankAbs * 0.022;
    const bobY = Math.sin(time * 2.2) * 0.12 + Math.sin(time * 4.8) * 0.04 + Math.sin(time * 44.0) * vibAmp * 0.28;
    const microRoll = Math.sin(time * 1.7) * 0.008 + Math.sin(time * 32.0) * vibAmp * 0.10;
    const microPitch = Math.sin(time * 1.9 + 0.8) * 0.006;

    airframe.position.set(0, bobY, 0);
    airframe.rotation.set(pitchG + microPitch, yawSlip, bank + microRoll);

    // Animated control surfaces responding cleanly to steering + bank load
    const inputDir = (inputRight ? 1 : 0) - (inputLeft ? 1 : 0);
    const targetDeflect = inputDir !== 0 ? inputDir : bankNorm * 0.65;
    const defBlend = dt > 0 ? (1.0 - Math.exp(-16.0 * dt)) : 1.0;
    surfaceDeflect += (targetDeflect - surfaceDeflect) * defBlend;

    for (let i = 0; i < ailerons.length; i++) {
      const a = ailerons[i];
      a.pivot.rotation.x = a.side * surfaceDeflect * -0.34;
    }
    for (let i = 0; i < stabilators.length; i++) {
      const st = stabilators[i];
      st.pivot.rotation.x = Math.abs(surfaceDeflect) * 0.07 + st.side * surfaceDeflect * 0.14;
    }
    rudderPivot.rotation.y = -surfaceDeflect * 0.28;

    // Tail strobe beacon
    const strobeCycle = time % 1.15;
    const strobeOn = strobeCycle < 0.06 || (strobeCycle > 0.14 && strobeCycle < 0.20);
    tailStrobeMesh.visible = strobeOn;
    if (tailStrobeSprite) tailStrobeSprite.visible = strobeOn;

    // Dynamic roaring GLSL afterburner flames
    const power = 0.88 + speedRatio * 0.44 + bankAbs * 0.22;
    const plumeScaleZ = 0.94 + speedRatio * 0.46 + bankAbs * 0.24 + Math.sin(time * 40.0) * 0.07;
    const plumeScaleXY = 1.00 + speedRatio * 0.12 + bankAbs * 0.10 + Math.sin(time * 46.0) * 0.05;

    turbineGlowMat.userData.uniforms.uTime.value = time;
    outerPlumeMat.userData.uniforms.uTime.value = time;
    outerPlumeMat.userData.uniforms.uIntensity.value = 0.78 + power * 0.30;
    midPlumeMat.userData.uniforms.uTime.value = time;
    midPlumeMat.userData.uniforms.uIntensity.value = 0.84 + power * 0.28;
    innerPlumeMat.userData.uniforms.uTime.value = time;
    innerPlumeMat.userData.uniforms.uIntensity.value = 0.92 + power * 0.22;

    outerPlume.scale.set(plumeScaleXY, plumeScaleXY, plumeScaleZ);
    midPlume.scale.set(plumeScaleXY * 0.97, plumeScaleXY * 0.97, plumeScaleZ * 0.94);
    innerPlume.scale.set(plumeScaleXY * 0.94, plumeScaleXY * 0.94, plumeScaleZ * 0.88);
    if (burnerGlowSprite) {
      const flare = 0.94 + Math.sin(time * 44.0) * 0.07 + bankAbs * 0.12 + speedRatio * 0.12;
      burnerGlowSprite.scale.set(2.45 * flare, 2.25 * flare, 1);
    }

    // Dynamic warm orange-gold afterburner PointLight kissing waves beneath jet
    const flickerLight = 0.88 + Math.sin(time * 48.0) * 0.12;
    burnerLight.intensity = (30 + speedRatio * 18 + bankAbs * 14) * flickerLight;
    burnerColTmp.copy(burnerColWarm).lerp(burnerColHot, 0.28 + (Math.sin(time * 34.0) * 0.5 + 0.5) * 0.22);
    burnerLight.color.copy(burnerColTmp);

    // Subtle transonic Mach vapor collar fluttering around mid-fuselage at 900+ m/s
    const machStrength = isActive && currentSpeed >= 890
      ? Math.max(0.08, Math.min(1.0, 0.12 + speedRatio * 0.42 + bankAbs * 0.46))
      : 0.0;
    if (machStrength > 0.04) {
      machCone.visible = true;
      machConeMat.userData.uniforms.uTime.value = time;
      machConeMat.userData.uniforms.uStrength.value = machStrength * 0.22;
      const coneScale = 0.96 + Math.sin(time * 26.0) * 0.04 + bankAbs * 0.10;
      machCone.scale.set(coneScale, coneScale, 0.88 + machStrength * 0.28);
    } else {
      machCone.visible = false;
    }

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

    group.position.set(0, worldCfg.ALTITUDE ?? 17, 0);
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

      const speedScale = Math.max(0.85, currentSpeed / Math.max(1, baseSpeed));
      const controlAccel = latAccel * speedScale * speedScale;

      // Centrifugal force: track curving RIGHT (curvature > 0) pushes jet LEFT (-R).
      // Smooth tanh saturation guarantees active steering always beats peak bends at 980 m/s.
      const rawCent = -currentCurvature * currentSpeed * currentSpeed * CENTRIFUGAL_FACTOR * centrifugalScale;
      const maxCentAcc = controlAccel * 0.82;
      const centrifugalAcc = Math.tanh(rawCent / maxCentAcc) * maxCentAcc;

      let acc = 0;
      if (isAutopilot) {
        const safeTarget = Math.max(-currentHalfWidth * 0.55, Math.min(currentHalfWidth * 0.55, targetLatOffset));
        const err = safeTarget - lateralOffset;
        const desiredVel = Math.max(-maxLatSpeed * 0.45, Math.min(maxLatSpeed * 0.45, err * 1.8));
        acc = (desiredVel - lateralVel) * 4.8;
      } else {
        const dir = (inputRight ? 1 : 0) - (inputLeft ? 1 : 0);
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
   * Positions root `group` on the curving track spline and syncs delicate world-space wingtip vortices.
   */
  function applyTrackPose(sample, time = 0) {
    if (!sample) return;
    const alt = (sample.y !== undefined && sample.y !== 0) ? sample.y : (worldCfg.ALTITUDE ?? 17);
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

      // Ultra-faint misty whisper in level flight (~0.10), blooming crisply during hard banking (~0.42)
      const trailIntensity = 0.085 + speedRatio * 0.025 + Math.pow(bankAbs, 1.35) * 0.33;
      const trailWidth = (0.34 + speedRatio * 0.10 + bankAbs * 0.56) * visualScale;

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

  function getVisualHalfSpan() {
    return UNSCALED_HALF_SPAN * visualScale;
  }

  function getWorldBounds(out = null) {
    group.updateMatrixWorld(true);
    const box = out || new THREE.Box3();
    box.makeEmpty();
    // Measure tight airframe bounds excluding billowing additive plumes
    const corner = new THREE.Vector3();
    const minX = -UNSCALED_HALF_SPAN;
    const maxX = UNSCALED_HALF_SPAN;
    const minY = -0.95;
    const maxY = 3.28;
    const minZ = -6.30;
    const maxZ = 5.08;
    for (let ix = 0; ix < 2; ix++) {
      for (let iy = 0; iy < 2; iy++) {
        for (let iz = 0; iz < 2; iz++) {
          corner.set(ix ? maxX : minX, iy ? maxY : minY, iz ? maxZ : minZ);
          corner.applyMatrix4(airframe.matrixWorld);
          box.expandByPoint(corner);
        }
      }
    }
    return box;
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
   * Produces 5 real, detailed scaled 3D wreckage chunks cloned from the jet's exact world pose
   * (`nose_cockpit`, `left_wing`, `right_wing`, `tail_fin`, `engine_core`) with live plumes stripped.
   */
  function detachWreckageParts() {
    group.updateMatrixWorld(true);

    const defs = [
      {
        name: 'wreck_nose_cockpit',
        kind: 'nose_cockpit',
        source: noseCockpitGroup,
        radius: 1.65 * visualScale,
        mass: 1.2,
        outward: new THREE.Vector3(0.0, 0.36, -1.0).normalize(),
        spinBias: new THREE.Vector3(2.8, 1.5, 1.1)
      },
      {
        name: 'wreck_left_wing',
        kind: 'left_wing',
        source: wingPivots[0],
        radius: 2.55 * visualScale,
        mass: 1.05,
        outward: new THREE.Vector3(-0.95, 0.30, 0.14).normalize(),
        spinBias: new THREE.Vector3(1.5, -2.6, 4.1)
      },
      {
        name: 'wreck_right_wing',
        kind: 'right_wing',
        source: wingPivots[1],
        radius: 2.55 * visualScale,
        mass: 1.05,
        outward: new THREE.Vector3(0.95, 0.30, 0.14).normalize(),
        spinBias: new THREE.Vector3(-1.7, 2.5, -3.9)
      },
      {
        name: 'wreck_tail_fin',
        kind: 'tail_fin',
        source: dorsalFinGroup,
        radius: 1.35 * visualScale,
        mass: 0.65,
        outward: new THREE.Vector3(0.18, 0.96, 0.25).normalize(),
        spinBias: new THREE.Vector3(3.6, 2.8, 4.4)
      },
      {
        name: 'wreck_engine_core',
        kind: 'engine_core',
        source: engineCoreGroup,
        radius: 2.25 * visualScale,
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

      // Strip live additive exhaust plumes from dead wreckage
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
    getVisualHalfSpan,
    getWorldBounds,
    getWorldPosition,
    getNozzleWorldPositions,
    getTrailWorldPoints,
    setVisible,
    detachWreckageParts,
    dispose
  };
}
