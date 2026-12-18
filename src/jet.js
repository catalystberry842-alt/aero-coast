import {
  uniform,
  color,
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

// Fallback palette in case config.COLORS is trimmed in v2
const DEFAULT_COLORS = {
  JET_PRIMARY: 0xe8edf2,
  JET_SECONDARY: 0xcbd5df,
  JET_SPINE: 0x35404c,
  JET_DARK: 0x1b2229,
  JET_ACCENT: 0xf05028,
  JET_ACCENT_DARK: 0xbd3414,
  JET_CANOPY_TINT: 0x8cc9ef,
  JET_NOZZLE: 0x2a3036,
  JET_EXHAUST_CORE: 0x9fe9ff,
  JET_EXHAUST_OUTER: 0xffa64d,
  NAV_LEFT: 0xff3b30,
  NAV_RIGHT: 0x34c759,
  NAV_TAIL: 0xf8fbff
};

// Calibrated empirically against real src/track.js across 10 seeds (with effectiveDrag = 2.2):
// hands-off drifts reliably into outer canyon walls on real bends (10/10 crash, ~3.9s from s=450),
// while active steering clears 12.5+ km with generous margin at any speed (225..305 m/s).
const CENTRIFUGAL_FACTOR = 1.40;

/**
 * Creates a smooth multi-station lofted fuselage BufferGeometry oriented along -Z (nose) to +Z (tail).
 * UVs map v=1 at the nose to v=0 at the tail so textures.aircraftMap aligns naturally.
 */
function createLoftedFuselage(THREE) {
  const stations = [
    { z: -5.72, w: 0.015, hTop: 0.015, hBot: 0.015, yOff: -0.04, chine: 0.0, valley: 0.0, flattenTop: 0.0, flattenBot: 0.0 },
    { z: -5.30, w: 0.16, hTop: 0.145, hBot: 0.145, yOff: -0.04, chine: 0.03, valley: 0.0, flattenTop: 0.0, flattenBot: 0.0 },
    { z: -4.64, w: 0.35, hTop: 0.295, hBot: 0.275, yOff: -0.03, chine: 0.08, valley: 0.0, flattenTop: 0.02, flattenBot: 0.06 },
    { z: -3.92, w: 0.51, hTop: 0.42, hBot: 0.37, yOff: -0.02, chine: 0.16, valley: 0.0, flattenTop: 0.08, flattenBot: 0.14 },
    { z: -3.18, w: 0.64, hTop: 0.49, hBot: 0.43, yOff: -0.01, chine: 0.24, valley: 0.0, flattenTop: 0.16, flattenBot: 0.20 },
    { z: -2.42, w: 0.76, hTop: 0.52, hBot: 0.48, yOff: 0.0, chine: 0.28, valley: 0.0, flattenTop: 0.22, flattenBot: 0.26 },
    { z: -1.56, w: 0.88, hTop: 0.56, hBot: 0.51, yOff: 0.0, chine: 0.25, valley: 0.0, flattenTop: 0.18, flattenBot: 0.30 },
    { z: -0.60, w: 1.00, hTop: 0.62, hBot: 0.53, yOff: 0.0, chine: 0.21, valley: 0.01, flattenTop: 0.14, flattenBot: 0.32 },
    { z: 0.40, w: 1.09, hTop: 0.68, hBot: 0.53, yOff: 0.0, chine: 0.17, valley: 0.03, flattenTop: 0.10, flattenBot: 0.30 },
    { z: 1.38, w: 1.15, hTop: 0.69, hBot: 0.52, yOff: 0.0, chine: 0.14, valley: 0.07, flattenTop: 0.08, flattenBot: 0.28 },
    { z: 2.34, w: 1.19, hTop: 0.66, hBot: 0.50, yOff: 0.0, chine: 0.12, valley: 0.12, flattenTop: 0.06, flattenBot: 0.26 },
    { z: 3.30, w: 1.18, hTop: 0.62, hBot: 0.47, yOff: 0.0, chine: 0.09, valley: 0.17, flattenTop: 0.05, flattenBot: 0.22 },
    { z: 4.14, w: 1.13, hTop: 0.56, hBot: 0.43, yOff: 0.0, chine: 0.06, valley: 0.20, flattenTop: 0.04, flattenBot: 0.18 },
    { z: 4.86, w: 1.04, hTop: 0.49, hBot: 0.39, yOff: 0.0, chine: 0.03, valley: 0.17, flattenTop: 0.02, flattenBot: 0.14 },
    { z: 5.02, w: 0.98, hTop: 0.45, hBot: 0.36, yOff: 0.0, chine: 0.0, valley: 0.14, flattenTop: 0.0, flattenBot: 0.10 }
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
    const v = 0.995 - ((st.z - zMin) / zSpan) * 0.99;

    for (let r = 0; r <= radialSegs; r++) {
      const uFrac = r / radialSegs;
      const theta = uFrac * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      let x = cosT * st.w;
      const isTop = sinT >= 0;
      let yBase = sinT * (isTop ? st.hTop : st.hBot);

      // Sharp F-22/Su-57 inspired stealth side chines near mid-plane
      const chineBand = Math.exp(-Math.pow(sinT * 3.8, 2));
      x += Math.sign(cosT) * Math.pow(Math.abs(cosT), 1.35) * st.chine * chineBand;

      // Twin-engine hump + sleek aft centerline valley
      const twinHump = Math.pow(Math.abs(Math.sin(theta * 2)), 1.5);
      const centerWeight = Math.exp(-Math.pow(cosT * 2.4, 2));
      if (st.valley > 0) {
        if (isTop) {
          yBase -= st.valley * 0.85 * centerWeight * sinT;
          yBase += st.valley * 0.36 * twinHump * sinT;
        } else {
          yBase += st.valley * 0.65 * centerWeight * (-sinT);
          yBase -= st.valley * 0.24 * twinHump * (-sinT);
        }
      }

      // Deck & belly flattening
      if (isTop && st.flattenTop > 0) {
        yBase *= 1.0 - st.flattenTop * 0.34 * Math.pow(sinT, 4);
      } else if (!isTop && st.flattenBot > 0) {
        yBase *= 1.0 - st.flattenBot * 0.42 * Math.pow(-sinT, 3);
      }

      const idx = (s * ringVerts + r) * 3;
      positions[idx] = x;
      positions[idx + 1] = yBase + st.yOff;
      positions[idx + 2] = st.z;

      const uvIdx = (s * ringVerts + r) * 2;
      uvs[uvIdx] = 0.005 + uFrac * 0.99;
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
  geo.computeVertexNormals();
  return geo;
}

/**
 * Remaps ExtrudeGeometry planar UVs into a clean rectangular region of textures.aircraftMap.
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
 * Creates a sculpted swept delta wing with LERX strake extruded along Y (rotated flat onto XZ).
 */
function createMainWingGeometry(THREE, side) {
  const s = side;
  const shape = new THREE.Shape();
  // Shape coords (x, y) -> after rotateX(-PI/2): local (x, 0, -y), so shapeY = -z
  shape.moveTo(s * 0.72, 2.75);    // sleek forward LERX tip (z = -2.75)
  shape.quadraticCurveTo(s * 1.22, 2.15, s * 1.42, 1.08);
  shape.lineTo(s * 4.72, -1.32);   // swept leading edge to wingtip (z = +1.32)
  shape.lineTo(s * 4.78, -1.46);   // tip front bevel
  shape.lineTo(s * 4.78, -2.30);   // tip trailing edge (z = +2.30)
  shape.lineTo(s * 1.56, -2.60);   // trailing edge inboard
  shape.lineTo(s * 1.12, -2.42);
  shape.lineTo(s * 0.72, -2.34);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.145,
    bevelEnabled: true,
    bevelThickness: 0.056,
    bevelSize: 0.058,
    bevelSegments: 3,
    curveSegments: 14
  });

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i) - 0.0725;
    const spanT = Math.min(1, Math.max(0, (Math.abs(x) - 0.9) / 3.85));
    const chordApprox = Math.max(0.22, 1.0 - spanT * 0.48);
    const taperY = Math.max(0.28, 1.0 - spanT * 0.64) * chordApprox;
    const camberLift = (1.0 - Math.min(1, Math.abs(y + 0.5) / 2.7)) * 0.042 * (1 - spanT);
    pos.setZ(i, z * (0.45 + 0.85 * taperY) + camberLift);
  }
  pos.needsUpdate = true;

  remapPlanarUVs(geo, 0.06, 0.94, 0.34, 0.70);
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Proud sculpted coral-vermilion wingtip flash overlaid cleanly above/below the silver wing.
 */
function createWingAccentGeometry(THREE, side) {
  const s = side;
  const shape = new THREE.Shape();
  shape.moveTo(s * 3.58, -0.50);
  shape.lineTo(s * 4.72, -1.32);
  shape.lineTo(s * 4.78, -1.46);
  shape.lineTo(s * 4.78, -2.30);
  shape.lineTo(s * 3.96, -2.37);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.20,
    bevelEnabled: true,
    bevelThickness: 0.062,
    bevelSize: 0.024,
    bevelSegments: 2
  });
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i) - 0.10;
    const spanT = Math.min(1, Math.max(0, (Math.abs(x) - 0.9) / 3.85));
    const chordApprox = Math.max(0.22, 1.0 - spanT * 0.48);
    const taperY = Math.max(0.28, 1.0 - spanT * 0.64) * chordApprox;
    const camberLift = (1.0 - Math.min(1, Math.abs(y + 0.5) / 2.7)) * 0.042 * (1 - spanT);
    pos.setZ(i, z * (0.45 + 0.85 * taperY) + camberLift);
  }
  pos.needsUpdate = true;
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Animated outboard aileron control surface geometry (pivots along its leading edge at local Z = 0).
 */
function createAileronGeometry(THREE, side) {
  const s = side;
  const shape = new THREE.Shape();
  // Local (x, y) after rotateX(-PI/2): x = span from hinge center, z = -y (aft = +Z)
  shape.moveTo(s * -0.78, 0.0);
  shape.lineTo(s * 0.78, 0.0);
  shape.lineTo(s * 0.76, -0.34);
  shape.lineTo(s * -0.76, -0.38);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.065,
    bevelEnabled: true,
    bevelThickness: 0.022,
    bevelSize: 0.016,
    bevelSegments: 2
  });
  geo.translate(0, 0, -0.0325);
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Swept all-moving horizontal stabilator geometry.
 */
function createStabilatorGeometry(THREE, side) {
  const s = side;
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.82);
  shape.lineTo(s * 2.04, -0.28);
  shape.lineTo(s * 2.10, -0.46);
  shape.lineTo(s * 2.06, -1.06);
  shape.lineTo(s * 0.12, -1.26);
  shape.lineTo(0, -0.94);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.085,
    bevelEnabled: true,
    bevelThickness: 0.032,
    bevelSize: 0.036,
    bevelSegments: 2
  });
  geo.translate(0, 0, -0.0425);

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = Math.abs(pos.getX(i));
    const t = Math.min(1, x / 2.10);
    pos.setZ(i, pos.getZ(i) * (1.0 - t * 0.56));
  }
  pos.needsUpdate = true;

  remapPlanarUVs(geo, 0.14, 0.86, 0.36, 0.68);
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Sculpted swept canted vertical tail fin geometry (standing upright in YZ plane).
 */
function createVerticalTailGeometry(THREE) {
  const shape = new THREE.Shape();
  shape.moveTo(-1.18, 0.0);
  shape.lineTo(0.28, 1.98);
  shape.lineTo(1.08, 1.98);
  shape.lineTo(1.25, 0.15);
  shape.lineTo(1.10, 0.0);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.092,
    bevelEnabled: true,
    bevelThickness: 0.032,
    bevelSize: 0.025,
    bevelSegments: 2
  });
  geo.translate(0, 0, -0.046);

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const h = Math.min(1, Math.max(0, pos.getY(i) / 1.98));
    pos.setZ(i, pos.getZ(i) * (1.0 - h * 0.44));
  }
  pos.needsUpdate = true;

  remapPlanarUVs(geo, 0.10, 0.90, 0.38, 0.68);
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Proud coral-vermilion top tip cap for vertical stabilizers.
 */
function createTailTipGeometry(THREE) {
  const shape = new THREE.Shape();
  shape.moveTo(-0.08, 1.46);
  shape.lineTo(0.28, 1.98);
  shape.lineTo(1.08, 1.98);
  shape.lineTo(1.12, 1.46);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.136,
    bevelEnabled: true,
    bevelThickness: 0.038,
    bevelSize: 0.028,
    bevelSegments: 2
  });
  geo.translate(0, 0, -0.068);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const h = Math.min(1, Math.max(0, pos.getY(i) / 1.98));
    pos.setZ(i, pos.getZ(i) * (1.0 - h * 0.44));
  }
  pos.needsUpdate = true;
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Animated rudder blade mounted at aft edge of each vertical stabilizer.
 */
function createRudderGeometry(THREE) {
  const shape = new THREE.Shape();
  // Leading hinge edge at x=0, extends aft (+x -> +Z after rotateY(-PI/2))
  shape.moveTo(0.0, 0.0);
  shape.lineTo(0.0, 1.18);
  shape.lineTo(0.32, 1.16);
  shape.lineTo(0.36, 0.04);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.056,
    bevelEnabled: true,
    bevelThickness: 0.018,
    bevelSize: 0.012,
    bevelSegments: 1
  });
  geo.translate(0, 0, -0.028);
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Sculpted teardrop bubble canopy geometry.
 */
function createCanopyGeometry(THREE) {
  const geo = new THREE.SphereGeometry(1, 36, 22, 0, Math.PI * 2, 0, Math.PI * 0.56);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const lengthScale = z < 0 ? 1.58 : 1.78;
    const widthScale = z < 0
      ? 0.50 * (1.0 - 0.16 * Math.abs(z))
      : 0.50 * (1.0 - 0.34 * z * z);

    const heightProfile = z < 0
      ? 0.70 * (1.0 - 0.10 * z * z)
      : 0.70 * (1.0 - 0.42 * z * z);

    x *= widthScale;
    y = Math.max(-0.04, y * heightProfile);
    z *= lengthScale;

    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * Sculpted side air intake cowl housing with supersonic overhanging lip.
 */
function createIntakeCowlGeometry(THREE) {
  const shape = new THREE.Shape();
  shape.moveTo(-0.33, -0.31);
  shape.lineTo(0.29, -0.31);
  shape.quadraticCurveTo(0.39, -0.27, 0.37, -0.02);
  shape.lineTo(0.27, 0.25);
  shape.quadraticCurveTo(0.18, 0.32, -0.18, 0.30);
  shape.lineTo(-0.33, 0.18);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 3.22,
    bevelEnabled: true,
    bevelThickness: 0.12,
    bevelSize: 0.055,
    bevelSegments: 3
  });

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    const t = Math.min(1, Math.max(0, z / 3.22));
    const taper = 1.0 - t * 0.24;
    pos.setX(i, pos.getX(i) * (0.94 + 0.08 * Math.sin(t * Math.PI)) * taper);
    pos.setY(i, pos.getY(i) * (1.0 - t * 0.26));
    if (z < 0.12 && pos.getY(i) > 0.05) {
      pos.setZ(i, z - 0.22 * (pos.getY(i) / 0.30));
    }
  }
  pos.needsUpdate = true;

  remapPlanarUVs(geo, 0.15, 0.85, 0.38, 0.65);
  geo.computeVertexNormals();
  return geo;
}

/**
 * TSL NodeMaterial animated supersonic afterburner exhaust plume with Mach shock diamonds.
 * Zero raw GLSL — compiles cleanly to WGSL (WebGPU) and GLSL (WebGL2 fallback).
 */
function createExhaustNodeMaterial(THREE, innerColorHex, outerColorHex) {
  const uTime = uniform(0.0);
  const uIntensity = uniform(0.75);
  const uInnerColor = uniform(new THREE.Color(innerColorHex));
  const uOuterColor = uniform(new THREE.Color(outerColorHex));

  const uvNode = uv();
  const axial = uvNode.y; // 1.0 at nozzle exit -> 0.0 at plume tip
  const rim = abs(dot(normalize(normalView), normalize(positionViewDirection)));
  const coreFalloff = pow(clamp(rim, 0.0, 1.0), 1.55);

  const wave = sin(axial.mul(26.0).add(uTime.mul(44.0))).mul(0.5).add(0.5);
  const diamondWave = max(0.0, sin(float(1.0).sub(axial).mul(22.0).sub(uTime.mul(14.0))));
  const diamonds = pow(diamondWave, 5.5).mul(smoothstep(0.12, 0.88, axial));
  const flicker = float(0.86).add(sin(uTime.mul(52.0).add(uvNode.x.mul(12.566))).mul(0.14));

  const alphaBase = smoothstep(0.0, 0.72, axial)
    .mul(coreFalloff)
    .mul(uIntensity)
    .mul(flicker)
    .mul(float(0.76).add(wave.mul(0.24)));

  const colorMix = clamp(
    smoothstep(0.22, 0.90, axial.mul(float(0.65).add(coreFalloff.mul(0.55)))).add(diamonds.mul(0.45)),
    0.0,
    1.0
  );
  const finalCol = mix(uOuterColor, uInnerColor, colorMix).mul(float(1.0).add(diamonds.mul(0.75)));

  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide
  });
  mat.colorNode = finalCol;
  mat.opacityNode = clamp(alphaBase, 0.0, 0.88);
  mat.userData.uniforms = { uTime, uIntensity, uInnerColor, uOuterColor };
  return mat;
}

/**
 * TSL NodeMaterial translucent transonic Mach vapor cone hugging mid-fuselage at high speed/G-loads.
 */
function createMachConeNodeMaterial(THREE) {
  const uTime = uniform(0.0);
  const uStrength = uniform(0.0);

  const uvNode = uv();
  // uv.y: 1.0 = tight front shock edge, 0.0 = aft dissipating skirt
  const axial = uvNode.y;
  const frontEdge = smoothstep(1.0, 0.82, axial);
  const backFade = smoothstep(0.0, 0.62, axial);
  const streak = sin(uvNode.x.mul(37.699).add(uTime.mul(22.0))).mul(0.18)
    .add(sin(uvNode.x.mul(18.849).sub(uTime.mul(14.0))).mul(0.14))
    .add(0.68);
  const rim = abs(dot(normalize(normalView), normalize(positionViewDirection)));
  const grazing = pow(clamp(float(1.0).sub(rim), 0.0, 1.0), 0.75).mul(0.65).add(0.35);

  const alpha = frontEdge.mul(backFade).mul(streak).mul(grazing).mul(uStrength);

  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide
  });
  mat.colorNode = vec3(0.92, 0.97, 1.0);
  mat.opacityNode = clamp(alpha, 0.0, 0.42);
  mat.userData.uniforms = { uTime, uStrength };
  return mat;
}

/**
 * TSL NodeMaterial wispy Gaussian-edged ribbon material for world-space wingtip vortex trails.
 */
function createTrailNodeMaterial(THREE) {
  const aAlpha = attribute('aAlpha', 'float');
  const aEdge = attribute('aEdge', 'float');
  const uColor = uniform(new THREE.Color(0xf4fbff));

  // Soft velvety Gaussian taper across ribbon width so trails read as misty ribbons, never razor lines
  const centered = aEdge.mul(2.0).sub(1.0).mul(1.55);
  const edgeFade = exp(centered.mul(centered).negate());

  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide
  });
  mat.colorNode = uColor;
  mat.opacityNode = clamp(aAlpha.mul(edgeFade), 0.0, 0.78);
  mat.userData.uniforms = { uColor };
  return mat;
}

/**
 * Pre-allocated world-space ring-buffer wingtip vortex ribbon (zero per-frame allocations).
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
      // Guard against huge teleports (e.g. instant reset/restart jump)
      if (this.filled > 0) {
        const dx = x - this.lastX;
        const dy = y - this.lastY;
        const dz = z - this.lastZ;
        if (dx * dx + dy * dy + dz * dz > 45 * 45) {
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
        const fade = Math.pow(Math.max(0, 1.0 - lifeT), 1.40);

        const cx = this.wx[bufIdx];
        const cy = this.wy[bufIdx];
        const cz = this.wz[bufIdx];

        const halfW = this.wWidth[bufIdx] * (1.0 + lifeT * 2.35) * 0.5;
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

        const attachFade = i === 0 ? 0.5 : 1.0;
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
 * Builds the WebGPU/TSL supersonic coastal interceptor controller.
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

  const baseSpeed = worldCfg.BASE_SPEED ?? worldCfg.FORWARD_SPEED ?? 225;
  const maxSpeed = worldCfg.MAX_SPEED ?? 305;
  const baseHalfWidth = worldCfg.BASE_HALF_WIDTH ?? worldCfg.CORRIDOR_HALF_WIDTH ?? 36;
  const maxLatSpeed = jetCfg.MAX_LATERAL_SPEED ?? worldCfg.MAX_LATERAL_SPEED ?? 58;
  const latAccel = jetCfg.LATERAL_ACCEL ?? 155;
  const latDrag = jetCfg.LATERAL_DRAG ?? 4.6;
  const maxBank = jetCfg.MAX_BANK ?? 0.92;
  const bankResponse = jetCfg.BANK_RESPONSE ?? 11.5;
  const centrifugalScale = jetCfg.CENTRIFUGAL_SCALE ?? 0.56;
  const yawFromBank = jetCfg.YAW_FROM_BANK ?? 0.16;
  const pitchGLoad = jetCfg.PITCH_G_LOAD ?? 0.032;
  const pitchLevel = jetCfg.PITCH_LEVEL ?? 0.015;
  const rollDeadzone = jetCfg.ROLL_DEADZONE ?? 0.02;

  const aircraftMap = textures && textures.aircraftMap ? textures.aircraftMap : null;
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

  // Separate world-space group for wingtip vortex ribbons so trails bend smoothly behind the jet
  const trailGroup = new THREE.Group();
  trailGroup.name = 'CoastalJetWingtipTrails';

  // Sub-groups for clean wreckage cloning (mirrors exact visual hierarchy)
  const noseCockpitGroup = new THREE.Group();
  noseCockpitGroup.name = 'JetNoseCockpit';
  const engineCoreGroup = new THREE.Group();
  engineCoreGroup.name = 'JetEngineCore';
  airframe.add(noseCockpitGroup);
  airframe.add(engineCoreGroup);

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

  // --- NodeMaterials (100% WebGPU + WebGL2 compatible) ---
  const skinOpts = {
    color: aircraftMap ? 0xffffff : colorCfg.JET_PRIMARY,
    roughness: aircraftRoughness ? 0.82 : 0.30,
    metalness: 0.46,
    envMapIntensity: 1.2
  };
  if (aircraftMap) skinOpts.map = aircraftMap;
  if (aircraftBump) {
    skinOpts.bumpMap = aircraftBump;
    skinOpts.bumpScale = 0.024;
  }
  if (aircraftRoughness) skinOpts.roughnessMap = aircraftRoughness;
  const skinMat = trackMat(new THREE.MeshStandardNodeMaterial(skinOpts));

  const silverTrimOpts = {
    color: colorCfg.JET_SECONDARY,
    roughness: 0.32,
    metalness: 0.54,
    envMapIntensity: 1.25
  };
  if (aircraftBump) {
    silverTrimOpts.bumpMap = aircraftBump;
    silverTrimOpts.bumpScale = 0.015;
  }
  const silverTrimMat = trackMat(new THREE.MeshStandardNodeMaterial(silverTrimOpts));

  const spineMat = trackMat(new THREE.MeshStandardNodeMaterial({
    color: colorCfg.JET_SPINE,
    roughness: 0.44,
    metalness: 0.48,
    envMapIntensity: 1.0
  }));

  const darkMat = trackMat(new THREE.MeshStandardNodeMaterial({
    color: colorCfg.JET_DARK,
    roughness: 0.54,
    metalness: 0.34,
    envMapIntensity: 0.78
  }));

  const radomeMat = trackMat(new THREE.MeshStandardNodeMaterial({
    color: 0x222931,
    roughness: 0.42,
    metalness: 0.28,
    envMapIntensity: 0.9
  }));

  const intakeThroatMat = trackMat(new THREE.MeshStandardNodeMaterial({
    color: 0x090d12,
    roughness: 0.96,
    metalness: 0.08
  }));

  const accentMat = trackMat(new THREE.MeshStandardNodeMaterial({
    color: colorCfg.JET_ACCENT,
    roughness: 0.25,
    metalness: 0.26,
    envMapIntensity: 1.15
  }));

  const accentDarkMat = trackMat(new THREE.MeshStandardNodeMaterial({
    color: colorCfg.JET_ACCENT_DARK,
    roughness: 0.32,
    metalness: 0.30,
    envMapIntensity: 0.95
  }));

  const nozzleOuterMat = trackMat(new THREE.MeshStandardNodeMaterial({
    color: colorCfg.JET_NOZZLE,
    roughness: 0.30,
    metalness: 0.88,
    envMapIntensity: 1.4
  }));

  const nozzlePetalAltMat = trackMat(new THREE.MeshStandardNodeMaterial({
    color: 0x414b5a,
    roughness: 0.24,
    metalness: 0.92,
    envMapIntensity: 1.5
  }));

  const titaniumEdgeMat = trackMat(new THREE.MeshStandardNodeMaterial({
    color: 0xa2adb8,
    roughness: 0.22,
    metalness: 0.82,
    envMapIntensity: 1.45
  }));

  // Iridescent clearcoat teardrop canopy (warm gold/cyan fighter glint!)
  const canopyMat = trackMat(new THREE.MeshPhysicalNodeMaterial({
    color: colorCfg.JET_CANOPY_TINT,
    metalness: 0.24,
    roughness: 0.03,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    iridescence: 0.72,
    iridescenceIOR: 1.38,
    iridescenceThicknessRange: [180, 460],
    transparent: true,
    opacity: 0.64,
    envMapIntensity: 2.2
  }));

  const hudGlassMat = trackMat(new THREE.MeshBasicNodeMaterial({
    color: 0x3ef8b8,
    transparent: true,
    opacity: 0.42,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  }));

  const afterburnerCoreMat = trackMat(new THREE.MeshBasicNodeMaterial({
    color: colorCfg.JET_EXHAUST_CORE,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending
  }));

  const afterburnerRimMat = trackMat(new THREE.MeshBasicNodeMaterial({
    color: colorCfg.JET_EXHAUST_OUTER,
    transparent: true,
    opacity: 0.78,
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

  // --- 1. Sculpted Lofted Fuselage (main engine core body) ---
  const fuselageGeo = trackGeo(createLoftedFuselage(THREE));
  const fuselage = enableShadow(new THREE.Mesh(fuselageGeo, skinMat));
  engineCoreGroup.add(fuselage);

  // Dark gunmetal dorsal spine ridge + vibrant coral center stripe
  const spineShape = new THREE.Shape();
  spineShape.moveTo(0, 0.37);
  spineShape.lineTo(0.28, 0.24);
  spineShape.lineTo(0.43, 0.0);
  spineShape.lineTo(-0.43, 0.0);
  spineShape.lineTo(-0.28, 0.24);
  spineShape.closePath();

  const spineGeo = trackGeo(new THREE.ExtrudeGeometry(spineShape, {
    depth: 3.92,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.04,
    bevelSegments: 2
  }));
  {
    const pos = spineGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i);
      const t = Math.min(1, Math.max(0, z / 3.92));
      pos.setX(i, pos.getX(i) * (1.0 - t * 0.44));
      pos.setY(i, pos.getY(i) * (1.0 - t * 0.56));
    }
    pos.needsUpdate = true;
    spineGeo.computeVertexNormals();
  }
  const spine = enableShadow(new THREE.Mesh(spineGeo, spineMat));
  spine.position.set(0, 0.50, -0.05);
  engineCoreGroup.add(spine);

  const spineStripeGeo = trackGeo(new THREE.BoxGeometry(0.15, 0.055, 3.28));
  const spineStripe = enableShadow(new THREE.Mesh(spineStripeGeo, accentMat), false, true);
  spineStripe.position.set(0, 0.81, 1.58);
  spineStripe.rotation.x = -0.052;
  engineCoreGroup.add(spineStripe);

  const bladeGeo = trackGeo(new THREE.BoxGeometry(0.036, 0.27, 0.30));
  const bladeAnt = new THREE.Mesh(bladeGeo, darkMat);
  bladeAnt.position.set(0, 0.95, 0.85);
  bladeAnt.rotation.x = -0.25;
  engineCoreGroup.add(bladeAnt);

  const dorsalStrobeGeo = trackGeo(new THREE.SphereGeometry(0.058, 10, 8));
  const dorsalStrobeMat = trackMat(new THREE.MeshBasicNodeMaterial({ color: colorCfg.JET_ACCENT }));
  const dorsalStrobe = new THREE.Mesh(dorsalStrobeGeo, dorsalStrobeMat);
  dorsalStrobe.position.set(0, 0.89, 0.36);
  engineCoreGroup.add(dorsalStrobe);

  // --- 2. Nose Cone, Pitot, Cockpit Tub, Pilot, HUD & Iridescent Bubble Canopy ---
  const radomeGeo = trackGeo(new THREE.ConeGeometry(0.345, 1.62, 24));
  radomeGeo.rotateX(-Math.PI / 2);
  const radome = enableShadow(new THREE.Mesh(radomeGeo, radomeMat));
  radome.position.set(0, -0.036, -4.96);
  radome.scale.set(1.04, 0.92, 1.0);
  noseCockpitGroup.add(radome);

  // Metallic pitot boom
  const pitotGeo = trackGeo(new THREE.CylinderGeometry(0.009, 0.024, 0.54, 8));
  pitotGeo.rotateX(-Math.PI / 2);
  const pitot = new THREE.Mesh(pitotGeo, titaniumEdgeMat);
  pitot.position.set(0, -0.04, -5.98);
  noseCockpitGroup.add(pitot);

  // Anti-glare coaming
  const glareGeo = trackGeo(new THREE.BoxGeometry(0.58, 0.085, 0.98));
  const glare = enableShadow(new THREE.Mesh(glareGeo, darkMat));
  glare.position.set(0, 0.47, -3.18);
  glare.rotation.x = 0.08;
  noseCockpitGroup.add(glare);

  // Forward fuselage nose collar so detached nose chunk reads as a solid aircraft section
  const noseCollarGeo = trackGeo(new THREE.CylinderGeometry(0.52, 0.72, 1.35, 18));
  noseCollarGeo.rotateX(Math.PI / 2);
  const noseCollar = enableShadow(new THREE.Mesh(noseCollarGeo, skinMat), false, true);
  noseCollar.position.set(0, -0.01, -3.22);
  noseCollar.scale.set(1.0, 0.68, 1.0);
  noseCockpitGroup.add(noseCollar);

  // Cockpit tub
  const tubGeo = trackGeo(new THREE.BoxGeometry(0.70, 0.34, 2.42));
  const cockpitTub = new THREE.Mesh(tubGeo, intakeThroatMat);
  cockpitTub.position.set(0, 0.44, -1.64);
  noseCockpitGroup.add(cockpitTub);

  // Ejection seat back, headrest & amber pull handle
  const seatBackGeo = trackGeo(new THREE.BoxGeometry(0.34, 0.44, 0.14));
  const seatBack = new THREE.Mesh(seatBackGeo, darkMat);
  seatBack.position.set(0, 0.68, -1.35);
  seatBack.rotation.x = -0.22;
  noseCockpitGroup.add(seatBack);

  const headrestGeo = trackGeo(new THREE.BoxGeometry(0.25, 0.20, 0.19));
  const headrest = new THREE.Mesh(headrestGeo, spineMat);
  headrest.position.set(0, 0.95, -1.42);
  headrest.rotation.x = -0.15;
  noseCockpitGroup.add(headrest);

  const pullGeo = trackGeo(new THREE.BoxGeometry(0.15, 0.032, 0.032));
  const pullMat = trackMat(new THREE.MeshBasicNodeMaterial({ color: 0xffd24d }));
  const pullHandle = new THREE.Mesh(pullGeo, pullMat);
  pullHandle.position.set(0, 1.05, -1.48);
  noseCockpitGroup.add(pullHandle);

  // Pilot helmet & dark reflective visor
  const helmetGeo = trackGeo(new THREE.SphereGeometry(0.14, 14, 12));
  const helmet = new THREE.Mesh(helmetGeo, silverTrimMat);
  helmet.position.set(0, 0.89, -1.64);
  noseCockpitGroup.add(helmet);

  const visorGeo = trackGeo(new THREE.SphereGeometry(0.13, 12, 8, 0, Math.PI, 0.25, 0.95));
  const visor = new THREE.Mesh(visorGeo, darkMat);
  visor.position.set(0, 0.89, -1.67);
  visor.rotation.y = Math.PI;
  noseCockpitGroup.add(visor);

  // Glowing emerald HUD glass combiner
  const hudGeo = trackGeo(new THREE.PlaneGeometry(0.26, 0.19));
  const hudGlass = new THREE.Mesh(hudGeo, hudGlassMat);
  hudGlass.position.set(0, 0.79, -2.38);
  hudGlass.rotation.x = -0.45;
  noseCockpitGroup.add(hudGlass);

  // Reflective clearcoat teardrop canopy
  const canopyGeo = trackGeo(createCanopyGeometry(THREE));
  const canopy = enableShadow(new THREE.Mesh(canopyGeo, canopyMat), false, true);
  canopy.position.set(0, 0.49, -1.36);
  canopy.renderOrder = 2;
  noseCockpitGroup.add(canopy);

  const addCanopyFrame = (zPos, radiusX, radiusY, tube, tiltX) => {
    const bowGeo = trackGeo(new THREE.TorusGeometry(1.0, tube, 8, 28, Math.PI));
    const bow = enableShadow(new THREE.Mesh(bowGeo, darkMat), false, true);
    bow.position.set(0, 0.50, zPos);
    bow.scale.set(radiusX, radiusY, 1.0);
    bow.rotation.x = tiltX;
    noseCockpitGroup.add(bow);
  };
  addCanopyFrame(-2.12, 0.42, 0.60, 0.052, -0.34);
  addCanopyFrame(-1.24, 0.50, 0.70, 0.048, -0.05);
  addCanopyFrame(-0.26, 0.45, 0.60, 0.058, 0.25);

  for (const s of [-1, 1]) {
    const sillGeo = trackGeo(new THREE.BoxGeometry(0.065, 0.062, 2.92));
    const sill = new THREE.Mesh(sillGeo, darkMat);
    sill.position.set(s * 0.47, 0.52, -1.33);
    sill.rotation.y = s * 0.04;
    noseCockpitGroup.add(sill);
  }

  // --- 3. Twin Side Air Intakes with Splitter Plates & Dark Recessed Throats ---
  const intakeCowlGeo = trackGeo(createIntakeCowlGeometry(THREE));
  const throatGeo = trackGeo(new THREE.BoxGeometry(0.51, 0.46, 0.26));
  const splitterGeo = trackGeo(new THREE.BoxGeometry(0.036, 0.56, 0.90));
  const intakeLipGeo = trackGeo(new THREE.BoxGeometry(0.60, 0.07, 0.15));

  for (const s of [-1, 1]) {
    const intakeGroup = new THREE.Group();
    intakeGroup.position.set(s * 1.07, -0.10, -1.28);
    intakeGroup.rotation.y = s * -0.05;

    intakeGroup.add(enableShadow(new THREE.Mesh(intakeCowlGeo, skinMat)));

    const throat = new THREE.Mesh(throatGeo, intakeThroatMat);
    throat.position.set(s * 0.01, -0.01, -0.12);
    intakeGroup.add(throat);

    const lipAccent = enableShadow(new THREE.Mesh(intakeLipGeo, accentMat), false, true);
    lipAccent.position.set(s * 0.01, 0.27, -0.20);
    intakeGroup.add(lipAccent);

    const splitter = enableShadow(new THREE.Mesh(splitterGeo, darkMat), false, true);
    splitter.position.set(s * -0.35, 0.02, -0.11);
    intakeGroup.add(splitter);

    engineCoreGroup.add(intakeGroup);
  }

  // --- 4. Swept Delta Wings, Animated Ailerons, Proud Coral Wingtips & Nav Halos ---
  const leftWingGeo = trackGeo(createMainWingGeometry(THREE, -1));
  const rightWingGeo = trackGeo(createMainWingGeometry(THREE, 1));
  const leftWingAccentGeo = trackGeo(createWingAccentGeometry(THREE, -1));
  const rightWingAccentGeo = trackGeo(createWingAccentGeometry(THREE, 1));
  const leftAileronGeo = trackGeo(createAileronGeometry(THREE, -1));
  const rightAileronGeo = trackGeo(createAileronGeometry(THREE, 1));
  const tipPodGeo = trackGeo(new THREE.CylinderGeometry(0.08, 0.098, 2.08, 12));
  tipPodGeo.rotateX(Math.PI / 2);
  const tipNoseGeo = trackGeo(new THREE.ConeGeometry(0.08, 0.36, 12));
  tipNoseGeo.rotateX(-Math.PI / 2);
  const pylonGeo = trackGeo(new THREE.BoxGeometry(0.085, 0.22, 1.15));
  const storePodGeo = trackGeo(new THREE.CylinderGeometry(0.112, 0.112, 1.52, 12));
  storePodGeo.rotateX(Math.PI / 2);
  const storeNoseGeo = trackGeo(new THREE.SphereGeometry(0.112, 10, 8));
  const navBulbGeo = trackGeo(new THREE.SphereGeometry(0.06, 10, 8));
  const flapSeamGeo = trackGeo(new THREE.BoxGeometry(1.78, 0.026, 0.034));
  const leadingEdgeGeo = trackGeo(new THREE.BoxGeometry(3.92, 0.058, 0.095));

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

  const glowSpriteMatLeft = makeGlowSpriteMat(colorCfg.NAV_LEFT, 0.78);
  const glowSpriteMatRight = makeGlowSpriteMat(colorCfg.NAV_RIGHT, 0.78);
  const glowSpriteMatTail = makeGlowSpriteMat(colorCfg.NAV_TAIL, 0.88);

  const wingPivots = [];
  const wingTipMarkers = [];
  const ailerons = [];

  for (const s of [-1, 1]) {
    const wingPivot = new THREE.Group();
    wingPivot.name = s === -1 ? 'JetLeftWing' : 'JetRightWing';
    wingPivot.position.set(0, -0.02, 0);
    wingPivot.rotation.z = s * -0.038;

    const wingMesh = enableShadow(
      new THREE.Mesh(s === -1 ? leftWingGeo : rightWingGeo, skinMat)
    );
    wingPivot.add(wingMesh);

    const accentMesh = enableShadow(
      new THREE.Mesh(s === -1 ? leftWingAccentGeo : rightWingAccentGeo, accentMat),
      false,
      true
    );
    accentMesh.position.y = 0.006;
    wingPivot.add(accentMesh);

    // Titanium leading-edge slat strip
    const leStrip = new THREE.Mesh(leadingEdgeGeo, titaniumEdgeMat);
    leStrip.position.set(s * 3.04, 0.006, 0.07);
    leStrip.rotation.y = s * -0.625;
    wingPivot.add(leStrip);

    // Flap hinge seam lines
    const flapSeamTop = new THREE.Mesh(flapSeamGeo, darkMat);
    flapSeamTop.position.set(s * 2.88, 0.122, 2.06);
    flapSeamTop.rotation.y = s * 0.095;
    wingPivot.add(flapSeamTop);

    const flapSeamBot = new THREE.Mesh(flapSeamGeo, darkMat);
    flapSeamBot.position.set(s * 2.88, -0.102, 2.06);
    flapSeamBot.rotation.y = s * 0.095;
    wingPivot.add(flapSeamBot);

    // Animated trailing-edge aileron (deflects visibly on steering input!)
    const aileronPivot = new THREE.Group();
    aileronPivot.position.set(s * 3.12, 0.0, 2.26);
    aileronPivot.rotation.y = s * 0.092;
    const aileronMesh = enableShadow(
      new THREE.Mesh(s === -1 ? leftAileronGeo : rightAileronGeo, silverTrimMat),
      false,
      true
    );
    aileronPivot.add(aileronMesh);
    wingPivot.add(aileronPivot);
    ailerons.push({ pivot: aileronPivot, side: s });

    // Wingtip rail pod + navigation light + trail emitter
    const podGroup = new THREE.Group();
    podGroup.position.set(s * 4.82, 0.01, 1.84);

    podGroup.add(enableShadow(new THREE.Mesh(tipPodGeo, darkMat), true, true));

    const podBandGeo = trackGeo(new THREE.CylinderGeometry(0.092, 0.095, 0.44, 12));
    podBandGeo.rotateX(Math.PI / 2);
    const podBand = new THREE.Mesh(podBandGeo, accentMat);
    podBand.position.z = -0.35;
    podGroup.add(podBand);

    const podNose = enableShadow(new THREE.Mesh(tipNoseGeo, titaniumEdgeMat), false, true);
    podNose.position.z = -1.20;
    podGroup.add(podNose);

    const navBulb = new THREE.Mesh(navBulbGeo, s === -1 ? navLeftMat : navRightMat);
    navBulb.position.set(s * 0.098, 0.03, -0.58);
    podGroup.add(navBulb);

    const navSpriteMat = s === -1 ? glowSpriteMatLeft : glowSpriteMatRight;
    if (navSpriteMat) {
      const halo = new THREE.Sprite(navSpriteMat);
      halo.position.copy(navBulb.position);
      halo.scale.set(0.76, 0.76, 1);
      podGroup.add(halo);
    }

    const trailAnchor = new THREE.Object3D();
    trailAnchor.position.set(0, 0.02, 1.06);
    podGroup.add(trailAnchor);
    wingTipMarkers.push(trailAnchor);

    wingPivot.add(podGroup);

    // Underwing pylon + sleek external store pod
    const pylon = enableShadow(new THREE.Mesh(pylonGeo, spineMat));
    pylon.position.set(s * 2.28, -0.18, 1.20);
    wingPivot.add(pylon);

    const store = enableShadow(new THREE.Mesh(storePodGeo, silverTrimMat));
    store.position.set(s * 2.28, -0.34, 1.14);
    wingPivot.add(store);

    const storeNose = new THREE.Mesh(storeNoseGeo, accentDarkMat);
    storeNose.position.set(s * 2.28, -0.34, 0.38);
    storeNose.scale.set(1, 1, 1.6);
    wingPivot.add(storeNose);

    airframe.add(wingPivot);
    wingPivots.push(wingPivot);
  }

  // --- 5. All-Moving Horizontal Stabilators ---
  const leftStabGeo = trackGeo(createStabilatorGeometry(THREE, -1));
  const rightStabGeo = trackGeo(createStabilatorGeometry(THREE, 1));
  const stabTipGeo = trackGeo(new THREE.BoxGeometry(0.44, 0.085, 0.66));
  const stabilators = [];

  for (const s of [-1, 1]) {
    const stabPivot = new THREE.Group();
    stabPivot.position.set(s * 1.14, -0.06, 3.74);
    stabPivot.rotation.z = s * -0.065;

    stabPivot.add(enableShadow(new THREE.Mesh(s === -1 ? leftStabGeo : rightStabGeo, skinMat)));

    const tipFlash = enableShadow(new THREE.Mesh(stabTipGeo, accentMat), false, true);
    tipFlash.position.set(s * 1.88, 0.005, 0.72);
    tipFlash.scale.set(1.0, 0.92, 0.92);
    stabPivot.add(tipFlash);

    engineCoreGroup.add(stabPivot);
    stabilators.push({ pivot: stabPivot, side: s });
  }

  // --- 6. Canted Twin Vertical Stabilizers with Proud Coral Caps & Animated Rudders ---
  const vTailGeo = trackGeo(createVerticalTailGeometry(THREE));
  const vTailTipGeo = trackGeo(createTailTipGeometry(THREE));
  const rudderGeo = trackGeo(createRudderGeometry(THREE));
  const tailBeaconGeo = trackGeo(new THREE.SphereGeometry(0.058, 8, 8));
  const tailFinAccentGeo = trackGeo(new THREE.BoxGeometry(0.148, 0.165, 1.28));
  const rwrPodGeo = trackGeo(new THREE.CylinderGeometry(0.05, 0.056, 0.54, 8));
  rwrPodGeo.rotateX(Math.PI / 2);

  const finGroups = [];
  const rudders = [];
  const tailStrobeMeshes = [];
  const tailStrobeSprites = [];

  for (const s of [-1, 1]) {
    const finGroup = new THREE.Group();
    finGroup.name = s === -1 ? 'JetLeftTailFin' : 'JetRightTailFin';
    finGroup.position.set(s * 1.00, 0.36, 3.68);
    finGroup.rotation.z = s * -0.42;
    finGroup.rotation.y = s * -0.02;

    finGroup.add(enableShadow(new THREE.Mesh(vTailGeo, skinMat)));
    finGroup.add(enableShadow(new THREE.Mesh(vTailTipGeo, accentMat), false, true));

    const finBand = new THREE.Mesh(tailFinAccentGeo, spineMat);
    finBand.position.set(0, 1.39, 0.49);
    finGroup.add(finBand);

    // Animated rudder kicking gently into turns
    const rudderPivot = new THREE.Group();
    rudderPivot.position.set(0, 0.14, 0.90);
    rudderPivot.rotation.x = -0.09;
    rudderPivot.add(enableShadow(new THREE.Mesh(rudderGeo, darkMat), false, true));
    finGroup.add(rudderPivot);
    rudders.push({ pivot: rudderPivot, side: s });

    const rwrPod = new THREE.Mesh(rwrPodGeo, darkMat);
    rwrPod.position.set(0, 1.94, 0.54);
    finGroup.add(rwrPod);

    const strobe = new THREE.Mesh(tailBeaconGeo, navTailMat);
    strobe.position.set(0, 2.04, 0.84);
    finGroup.add(strobe);
    tailStrobeMeshes.push(strobe);

    if (glowSpriteMatTail) {
      const sprite = new THREE.Sprite(glowSpriteMatTail);
      sprite.position.set(0, 2.04, 0.84);
      sprite.scale.set(0.72, 0.72, 1);
      finGroup.add(sprite);
      tailStrobeSprites.push(sprite);
    }

    airframe.add(finGroup);
    finGroups.push(finGroup);
  }

  // --- 7. Twin Segmented Petaled Afterburner Nozzles + TSL Mach Diamond Plumes + PointLight ---
  const nozzleShroudGeo = trackGeo(new THREE.CylinderGeometry(0.46, 0.41, 0.36, 24, 1, false));
  nozzleShroudGeo.rotateX(Math.PI / 2);
  const heatRingGeo = trackGeo(new THREE.CylinderGeometry(0.48, 0.47, 0.24, 24));
  heatRingGeo.rotateX(Math.PI / 2);
  const innerCavityGeo = trackGeo(new THREE.CylinderGeometry(0.33, 0.27, 0.68, 18, 1, true));
  innerCavityGeo.rotateX(Math.PI / 2);
  const cavityBackGeo = trackGeo(new THREE.CircleGeometry(0.28, 18));
  const turbineCoreGeo = trackGeo(new THREE.CircleGeometry(0.17, 16));
  const coreRingGeo = trackGeo(new THREE.TorusGeometry(0.24, 0.034, 8, 22));
  const rimRingGeo = trackGeo(new THREE.TorusGeometry(0.31, 0.024, 8, 22));
  const petalGeo = trackGeo(new THREE.BoxGeometry(0.17, 0.034, 0.46));

  const outerPlumeGeo = trackGeo(new THREE.CylinderGeometry(0.055, 0.32, 3.25, 16, 12, true));
  outerPlumeGeo.rotateX(Math.PI / 2);
  outerPlumeGeo.translate(0, 0, 1.625);

  const innerPlumeGeo = trackGeo(new THREE.CylinderGeometry(0.02, 0.20, 1.95, 14, 10, true));
  innerPlumeGeo.rotateX(Math.PI / 2);
  innerPlumeGeo.translate(0, 0, 0.975);

  const outerPlumeMat = trackMat(createExhaustNodeMaterial(THREE, colorCfg.JET_EXHAUST_CORE, colorCfg.JET_EXHAUST_OUTER));
  const innerPlumeMat = trackMat(createExhaustNodeMaterial(THREE, 0xeefcff, colorCfg.JET_EXHAUST_CORE));

  const plumeMeshes = [];
  const nozzleMarkers = [];

  for (const s of [-1, 1]) {
    const engineGroup = new THREE.Group();
    engineGroup.position.set(s * 0.55, -0.02, 4.98);

    const heatRing = enableShadow(new THREE.Mesh(heatRingGeo, nozzlePetalAltMat));
    heatRing.position.z = -0.05;
    engineGroup.add(heatRing);

    const shroud = enableShadow(new THREE.Mesh(nozzleShroudGeo, nozzleOuterMat));
    shroud.position.z = 0.22;
    engineGroup.add(shroud);

    const petalCount = 12;
    for (let p = 0; p < petalCount; p++) {
      const angle = (p / petalCount) * Math.PI * 2;
      const petal = enableShadow(
        new THREE.Mesh(petalGeo, p % 2 === 0 ? nozzleOuterMat : nozzlePetalAltMat),
        false,
        true
      );
      const r = 0.372;
      petal.position.set(Math.cos(angle) * r, Math.sin(angle) * r, 0.46);
      petal.rotation.z = angle + Math.PI / 2;
      petal.rotation.x = -0.14;
      engineGroup.add(petal);
    }

    const cavity = new THREE.Mesh(innerCavityGeo, intakeThroatMat);
    cavity.position.z = 0.33;
    engineGroup.add(cavity);

    const backplate = new THREE.Mesh(cavityBackGeo, intakeThroatMat);
    backplate.position.z = 0.06;
    engineGroup.add(backplate);

    const coreDisc = new THREE.Mesh(turbineCoreGeo, afterburnerCoreMat);
    coreDisc.position.z = 0.39;
    engineGroup.add(coreDisc);

    const coreRing = new THREE.Mesh(coreRingGeo, afterburnerCoreMat);
    coreRing.position.z = 0.49;
    engineGroup.add(coreRing);

    const rimRing = new THREE.Mesh(rimRingGeo, afterburnerRimMat);
    rimRing.position.z = 0.57;
    engineGroup.add(rimRing);

    const nozzleMarker = new THREE.Object3D();
    nozzleMarker.position.set(0, 0, 0.60);
    engineGroup.add(nozzleMarker);
    nozzleMarkers.push(nozzleMarker);

    const outerPlume = new THREE.Mesh(outerPlumeGeo, outerPlumeMat);
    outerPlume.position.z = 0.54;
    outerPlume.renderOrder = 3;
    outerPlume.userData.isPlume = true;
    engineGroup.add(outerPlume);

    const innerPlume = new THREE.Mesh(innerPlumeGeo, innerPlumeMat);
    innerPlume.position.z = 0.52;
    innerPlume.renderOrder = 4;
    innerPlume.userData.isPlume = true;
    engineGroup.add(innerPlume);

    plumeMeshes.push({ outerPlume, innerPlume });
    engineCoreGroup.add(engineGroup);
  }

  // Dynamic afterburner PointLight illuminating skimming ocean waves & canyon walls
  const burnerLight = new THREE.PointLight(0x88dfff, 16, 42, 1.5);
  burnerLight.position.set(0, -0.1, 6.4);
  burnerLight.castShadow = false;
  airframe.add(burnerLight);

  // --- 8. Subtle Supersonic Transonic Mach Vapor Cone ---
  const machConeGeo = trackGeo(new THREE.CylinderGeometry(0.45, 3.35, 2.35, 32, 1, true));
  machConeGeo.rotateX(Math.PI / 2); // narrow front ring at -Z, flared skirt at +Z
  const machConeMat = trackMat(createMachConeNodeMaterial(THREE));
  const machCone = new THREE.Mesh(machConeGeo, machConeMat);
  machCone.position.set(0, 0.08, 1.05);
  machCone.renderOrder = 5;
  machCone.visible = false;
  airframe.add(machCone);

  // --- 9. World-Space Twin Wingtip Vortex Ribbon Trails ---
  const trailMat = trackMat(createTrailNodeMaterial(THREE));
  const leftTrail = createWingTrail(THREE, 64, trailMat);
  const rightTrail = createWingTrail(THREE, 64, trailMat);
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
  const burnerColCool = new THREE.Color(0x6bdcff);
  const burnerColWarm = new THREE.Color(0xffb86a);
  const burnerColTmp = new THREE.Color();

  function updateVisuals(time, dt, emitTrails) {
    const bankNorm = Math.max(-1, Math.min(1, bank / Math.max(0.01, maxBank)));
    const bankAbs = Math.abs(bankNorm);

    // Organic airborne bob + subtle high-speed airframe vibration
    const vibAmp = 0.018 + speedRatio * 0.036 + bankAbs * 0.025;
    const bobY = Math.sin(time * 2.2) * 0.12 + Math.sin(time * 4.8) * 0.04 + Math.sin(time * 42.0) * vibAmp * 0.35;
    const microRoll = Math.sin(time * 1.7) * 0.008 + Math.sin(time * 31.0) * vibAmp * 0.12;
    const microPitch = Math.sin(time * 1.9 + 0.8) * 0.006;

    airframe.position.set(0, bobY, 0);
    airframe.rotation.set(pitchG + microPitch, yawSlip, bank + microRoll);

    // Smooth animated control surfaces responding to steering input + bank load
    const inputDir = (inputRight ? 1 : 0) - (inputLeft ? 1 : 0);
    const targetDeflect = inputDir !== 0 ? inputDir : bankNorm * 0.65;
    const defBlend = dt > 0 ? (1.0 - Math.exp(-15.0 * dt)) : 1.0;
    surfaceDeflect += (targetDeflect - surfaceDeflect) * defBlend;

    // Differential ailerons: turning LEFT (surfaceDeflect < 0) tilts left trailing edge UP (+rot.x)
    for (let i = 0; i < ailerons.length; i++) {
      const a = ailerons[i];
      a.pivot.rotation.x = a.side * surfaceDeflect * -0.34;
    }
    // All-moving horizontal stabilators: pitch trim + subtle differential roll
    for (let i = 0; i < stabilators.length; i++) {
      const st = stabilators[i];
      st.pivot.rotation.x = Math.abs(surfaceDeflect) * 0.075 + st.side * surfaceDeflect * 0.15;
    }
    // Twin rudders kick into turns
    for (let i = 0; i < rudders.length; i++) {
      rudders[i].pivot.rotation.y = -surfaceDeflect * 0.24;
    }

    // Strobes
    const strobeCycle = time % 1.15;
    const strobeOn = strobeCycle < 0.06 || (strobeCycle > 0.14 && strobeCycle < 0.20);
    for (let i = 0; i < tailStrobeMeshes.length; i++) {
      tailStrobeMeshes[i].visible = strobeOn;
      if (tailStrobeSprites[i]) tailStrobeSprites[i].visible = strobeOn;
    }
    dorsalStrobe.visible = ((time + 0.42) % 1.4) < 0.085;

    // Dynamic TSL afterburner Mach-diamond exhaust plumes
    const power = 0.62 + speedRatio * 0.58 + bankAbs * 0.24;
    const plumeScaleZ = 0.85 + speedRatio * 0.58 + bankAbs * 0.28 + Math.sin(time * 34.0) * 0.06;
    const plumeScaleXY = 0.96 + speedRatio * 0.12 + bankAbs * 0.09 + Math.sin(time * 40.0) * 0.035;

    const outerU = outerPlumeMat.userData.uniforms;
    outerU.uTime.value = time;
    outerU.uIntensity.value = 0.52 + power * 0.34;
    const innerU = innerPlumeMat.userData.uniforms;
    innerU.uTime.value = time;
    innerU.uIntensity.value = 0.68 + power * 0.30;

    for (let i = 0; i < plumeMeshes.length; i++) {
      const pm = plumeMeshes[i];
      pm.outerPlume.scale.set(plumeScaleXY, plumeScaleXY, plumeScaleZ);
      pm.innerPlume.scale.set(plumeScaleXY * 0.95, plumeScaleXY * 0.95, plumeScaleZ * 0.92);
    }

    // Dynamic afterburner PointLight
    const flickerLight = 0.88 + Math.sin(time * 46.0) * 0.12;
    burnerLight.intensity = (10 + speedRatio * 18 + bankAbs * 7) * flickerLight;
    burnerColTmp.copy(burnerColCool).lerp(burnerColWarm, 0.25 + bankAbs * 0.35 + (Math.sin(time * 30.0) * 0.5 + 0.5) * 0.15);
    burnerLight.color.copy(burnerColTmp);

    // Subtle supersonic transonic Mach vapor cone at high speed / hard G-turns
    const machStrength = Math.max(0, Math.min(1, (speedRatio - 0.35) * 1.1 + bankAbs * 0.55 - 0.22));
    if (machStrength > 0.02) {
      machCone.visible = true;
      machConeMat.userData.uniforms.uTime.value = time;
      machConeMat.userData.uniforms.uStrength.value = machStrength * 0.34;
      const coneScale = 0.94 + Math.sin(time * 24.0) * 0.04 + bankAbs * 0.12;
      machCone.scale.set(coneScale, coneScale, 0.90 + machStrength * 0.35);
    } else {
      machCone.visible = false;
    }

    // Advance trail sampling timers in update(); actual world-space emission happens
    // inside applyTrackPose() right after group is moved onto the new track sample.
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

    group.position.set(0, worldCfg.ALTITUDE ?? 13.0, 0);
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

      // Centrifugal force: track curving RIGHT (curvature > 0) pushes jet LEFT (-R)
      const centrifugalAcc = -currentCurvature * currentSpeed * currentSpeed * CENTRIFUGAL_FACTOR * centrifugalScale;

      let acc = 0;
      if (isAutopilot) {
        // Silky autopilot centerline carve for title screen live flyover
        const safeTarget = Math.max(-currentHalfWidth * 0.65, Math.min(currentHalfWidth * 0.65, targetLatOffset));
        const err = safeTarget - lateralOffset;
        const desiredVel = Math.max(-maxLatSpeed * 0.58, Math.min(maxLatSpeed * 0.58, err * 2.2));
        acc = (desiredVel - lateralVel) * 5.2 + centrifugalAcc * 0.15;
        // Gently counter centrifugal so autopilot never drifts into walls
        if (Math.abs(err) < 6) {
          acc -= centrifugalAcc * 0.15;
        }
      } else {
        const dir = (inputRight ? 1 : 0) - (inputLeft ? 1 : 0);
        // Aerodynamic control authority scales with airspeed^2 so even peak late-game curves (305 m/s) carve cleanly
        const speedScale = Math.max(0.85, currentSpeed / Math.max(1, baseSpeed));
        const controlAccel = Math.max(175, latAccel) * speedScale * speedScale;
        acc = dir * controlAccel + centrifugalAcc;
      }

      // Calibrated lower lateral drag (2.2) so real alternating canyon bends visibly pull the jet outward
      const effectiveDrag = Math.min(latDrag, 2.2);
      lateralVel += (acc - lateralVel * effectiveDrag) * safeDt;
      if (lateralVel > maxLatSpeed) lateralVel = maxLatSpeed;
      else if (lateralVel < -maxLatSpeed) lateralVel = -maxLatSpeed;

      lateralOffset += lateralVel * safeDt;

      // Natural banking roll: steering right (+vel) dips right wing down (-rot.z);
      // steering left (-vel) dips left wing down (+rot.z).
      const velNorm = Math.max(-1, Math.min(1, lateralVel / Math.max(1, maxLatSpeed * 0.72)));
      const inputBias = (!isAutopilot) ? (((inputRight ? 1 : 0) - (inputLeft ? 1 : 0)) * 0.16) : 0;
      let targetBank = -(velNorm * 0.88 + inputBias) * maxBank;
      targetBank = Math.max(-maxBank, Math.min(maxBank, targetBank));
      if (Math.abs(targetBank) < rollDeadzone * 0.5) targetBank = 0;

      const bankBlend = 1.0 - Math.exp(-bankResponse * safeDt);
      bank += (targetBank - bank) * bankBlend;

      // Coupled yaw-slip into turn + G-load pitch-up
      const targetYaw = -velNorm * yawFromBank;
      yawSlip += (targetYaw - yawSlip) * bankBlend;

      const targetPitch = pitchLevel + Math.abs(bank / Math.max(0.01, maxBank)) * pitchGLoad * 1.65;
      pitchG += (targetPitch - pitchG) * (1.0 - Math.exp(-7.0 * safeDt));
    }

    updateVisuals(time, safeDt, isActive);
  }

  /**
   * Positions root `group` on the curving track spline and syncs world-space wingtip trails.
   * Call after `update()` each frame once `sample` is sampled at the jet's distance `s`.
   */
  function applyTrackPose(sample, time = 0) {
    if (!sample) return;
    const alt = (sample.y !== undefined && sample.y !== 0) ? sample.y : (worldCfg.ALTITUDE ?? 13.0);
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

    // Ensure world matrices reflect exact track position BEFORE sampling wingtip trail points
    group.updateMatrixWorld(true);

    if (isActive && group.visible) {
      airframe.getWorldQuaternion(tmpQuat);
      tmpWingUp.set(0, 1, 0).applyQuaternion(tmpQuat);
      tmpWingRight.set(1, 0, 0).applyQuaternion(tmpQuat);
      const bankAbs = Math.min(1, Math.abs(bank) / Math.max(0.01, maxBank));
      const trailIntensity = 0.13 + speedRatio * 0.11 + Math.pow(bankAbs, 1.15) * 0.46;
      const trailWidth = 0.36 + speedRatio * 0.14 + bankAbs * 0.58;

      const sampleInterval = 0.011;
      // Blend wing-right (88%) with wing-up (42%) so ribbons present full misty width to the chase camera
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

    // Keep subtle Mach cone & plume animation fresh even if called independently
    outerPlumeMat.userData.uniforms.uTime.value = time;
    innerPlumeMat.userData.uniforms.uTime.value = time;
    if (machCone.visible) {
      machConeMat.userData.uniforms.uTime.value = time;
    }
  }

  /**
   * Alias matching `applyTrackFrame(sample, time, isCrashing)`.
   */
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
    if (outLeft) nozzleMarkers[0].getWorldPosition(outLeft);
    if (outRight) nozzleMarkers[1].getWorldPosition(outRight);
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
   * Produces 6 real, detailed 3D wreckage chunks cloned from the jet's exact current world pose
   * so effects.js can fling actual fuselage, wings, tail fins, and engine core tumbling through the air!
   */
  function detachWreckageParts() {
    group.updateMatrixWorld(true);

    const defs = [
      {
        name: 'wreck_nose_cockpit',
        kind: 'nose_cockpit',
        source: noseCockpitGroup,
        radius: 1.45,
        mass: 1.15,
        outward: new THREE.Vector3(0.0, 0.35, -1.0).normalize(),
        spinBias: new THREE.Vector3(2.8, 1.6, 1.2)
      },
      {
        name: 'wreck_left_wing',
        kind: 'left_wing',
        source: wingPivots[0],
        radius: 2.25,
        mass: 1.0,
        outward: new THREE.Vector3(-0.95, 0.32, 0.15).normalize(),
        spinBias: new THREE.Vector3(1.4, -2.6, 4.2)
      },
      {
        name: 'wreck_right_wing',
        kind: 'right_wing',
        source: wingPivots[1],
        radius: 2.25,
        mass: 1.0,
        outward: new THREE.Vector3(0.95, 0.32, 0.15).normalize(),
        spinBias: new THREE.Vector3(-1.8, 2.5, -4.0)
      },
      {
        name: 'wreck_left_tail_fin',
        kind: 'left_tail_fin',
        source: finGroups[0],
        radius: 1.05,
        mass: 0.45,
        outward: new THREE.Vector3(-0.65, 0.85, 0.35).normalize(),
        spinBias: new THREE.Vector3(3.8, 3.1, 4.6)
      },
      {
        name: 'wreck_right_tail_fin',
        kind: 'right_tail_fin',
        source: finGroups[1],
        radius: 1.05,
        mass: 0.45,
        outward: new THREE.Vector3(0.65, 0.85, 0.35).normalize(),
        spinBias: new THREE.Vector3(-3.6, -2.9, -4.8)
      },
      {
        name: 'wreck_engine_core',
        kind: 'engine_core',
        source: engineCoreGroup,
        radius: 2.05,
        mass: 2.4,
        outward: new THREE.Vector3(0.0, 0.18, 0.95).normalize(),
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

      // Strip live exhaust plumes & additive glow sprites from detached dead wreckage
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
    setVisible,
    detachWreckageParts,
    dispose
  };
}
