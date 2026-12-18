import { WORLD, JET, COLORS } from './config.js';

/**
 * Creates a smooth multi-station lofted fuselage BufferGeometry oriented along -Z (nose) to +Z (tail).
 * UVs map v=1 at the nose to v=0 at the tail so textures.aircraftMap's anti-glare nose band,
 * forward coral livery stripe, mid silver plates, aft chevron band, and exhaust soot align naturally.
 */
function createLoftedFuselage(THREE) {
  // Each station: { z, w (half-width), hTop, hBot, yOff, chine, valley, flattenTop, flattenBot }
  const stations = [
    { z: -5.58, w: 0.015, hTop: 0.015, hBot: 0.015, yOff: -0.04, chine: 0.0, valley: 0.0, flattenTop: 0.0, flattenBot: 0.0 },
    { z: -5.18, w: 0.16, hTop: 0.15, hBot: 0.15, yOff: -0.04, chine: 0.02, valley: 0.0, flattenTop: 0.0, flattenBot: 0.0 },
    { z: -4.55, w: 0.34, hTop: 0.30, hBot: 0.28, yOff: -0.03, chine: 0.06, valley: 0.0, flattenTop: 0.0, flattenBot: 0.05 },
    { z: -3.85, w: 0.49, hTop: 0.43, hBot: 0.38, yOff: -0.02, chine: 0.12, valley: 0.0, flattenTop: 0.08, flattenBot: 0.12 },
    { z: -3.15, w: 0.61, hTop: 0.50, hBot: 0.44, yOff: -0.01, chine: 0.18, valley: 0.0, flattenTop: 0.16, flattenBot: 0.18 },
    { z: -2.40, w: 0.72, hTop: 0.53, hBot: 0.49, yOff: 0.0, chine: 0.22, valley: 0.0, flattenTop: 0.22, flattenBot: 0.24 },
    { z: -1.55, w: 0.84, hTop: 0.56, hBot: 0.52, yOff: 0.0, chine: 0.20, valley: 0.0, flattenTop: 0.18, flattenBot: 0.28 },
    { z: -0.60, w: 0.96, hTop: 0.62, hBot: 0.54, yOff: 0.0, chine: 0.16, valley: 0.0, flattenTop: 0.14, flattenBot: 0.30 },
    { z: 0.40, w: 1.05, hTop: 0.68, hBot: 0.54, yOff: 0.0, chine: 0.14, valley: 0.02, flattenTop: 0.10, flattenBot: 0.30 },
    { z: 1.35, w: 1.12, hTop: 0.69, hBot: 0.53, yOff: 0.0, chine: 0.12, valley: 0.06, flattenTop: 0.08, flattenBot: 0.28 },
    { z: 2.30, w: 1.16, hTop: 0.66, hBot: 0.51, yOff: 0.0, chine: 0.10, valley: 0.11, flattenTop: 0.06, flattenBot: 0.25 },
    { z: 3.25, w: 1.15, hTop: 0.62, hBot: 0.48, yOff: 0.0, chine: 0.08, valley: 0.16, flattenTop: 0.05, flattenBot: 0.22 },
    { z: 4.10, w: 1.10, hTop: 0.56, hBot: 0.44, yOff: 0.0, chine: 0.05, valley: 0.18, flattenTop: 0.04, flattenBot: 0.18 },
    { z: 4.82, w: 1.02, hTop: 0.49, hBot: 0.40, yOff: 0.0, chine: 0.02, valley: 0.16, flattenTop: 0.02, flattenBot: 0.14 },
    { z: 4.98, w: 0.96, hTop: 0.45, hBot: 0.37, yOff: 0.0, chine: 0.0, valley: 0.14, flattenTop: 0.0, flattenBot: 0.10 }
  ];

  const radialSegs = 32;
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
      const cosT = Math.cos(theta); // X direction
      const sinT = Math.sin(theta); // Y direction (0 = right, pi/2 = top, pi = left, 3pi/2 = bottom)

      let x = cosT * st.w;
      const isTop = sinT >= 0;
      let yBase = sinT * (isTop ? st.hTop : st.hBot);

      // Subtle side chine flare near mid-plane for crisp modern fighter silhouette
      const chineBand = Math.exp(-Math.pow(sinT * 3.1, 2));
      x += Math.sign(cosT) * Math.pow(Math.abs(cosT), 1.4) * st.chine * chineBand;

      // Twin-engine hump + slight central valley on upper & lower aft fuselage
      const twinHump = Math.pow(Math.abs(Math.sin(theta * 2)), 1.5);
      const centerWeight = Math.exp(-Math.pow(cosT * 2.4, 2));
      if (st.valley > 0) {
        if (isTop) {
          yBase -= st.valley * 0.85 * centerWeight * sinT;
          yBase += st.valley * 0.35 * twinHump * sinT;
        } else {
          yBase += st.valley * 0.65 * centerWeight * (-sinT);
          yBase -= st.valley * 0.25 * twinHump * (-sinT);
        }
      }

      // Gentle deck & belly flattening so canopy, intakes, and ventral keel seat cleanly
      if (isTop && st.flattenTop > 0) {
        yBase *= 1.0 - st.flattenTop * 0.35 * Math.pow(sinT, 4);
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
      // Outward-facing CCW winding from -Z to +Z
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
 * Remaps ExtrudeGeometry planar UVs into a clean rectangular region of textures.aircraftMap
 * (avoiding unintended nose anti-glare or aft soot bands on wings/intakes).
 */
function remapPlanarUVs(geometry, uMin, uMax, vMin, vMax) {
  geometry.computeBoundingBox();
  const bb = geometry.boundingBox;
  const pos = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  if (!pos || !uv || !bb) return;

  const sizeX = Math.max(0.001, bb.max.x - bb.min.x);
  const sizeY = Math.max(0.001, bb.max.y - bb.min.y);
  const uSpan = uMax - uMin;
  const vSpan = vMax - vMin;

  for (let i = 0; i < pos.count; i++) {
    const nx = (pos.getX(i) - bb.min.x) / sizeX;
    const ny = (pos.getY(i) - bb.min.y) / sizeY;
    uv.setXY(i, uMin + nx * uSpan, vMin + ny * vSpan);
  }
  uv.needsUpdate = true;
}

/**
 * Creates a swept trapezoidal wing + LERX strake extruded along Y (rotated flat onto XZ plane).
 * side: -1 for left wing, +1 for right wing.
 */
function createMainWingGeometry(THREE, side) {
  const s = side;
  const shape = new THREE.Shape();
  // Shape coords (x, y) -> after rotateX(-PI/2): local (x, 0, -y), so shapeY = -z
  // Root tucked neatly inside fuselage (x = s * 0.72)
  shape.moveTo(s * 0.72, 2.50);    // LERX forward tip (z = -2.50)
  shape.quadraticCurveTo(s * 1.18, 2.05, s * 1.38, 1.05); // sleek curved strake
  shape.lineTo(s * 4.62, -1.28);   // swept leading edge to wingtip (z = +1.28)
  shape.lineTo(s * 4.68, -1.42);   // tip front bevel
  shape.lineTo(s * 4.68, -2.26);   // tip trailing edge (z = +2.26)
  shape.lineTo(s * 1.55, -2.56);   // main trailing edge (z = +2.56)
  shape.lineTo(s * 1.12, -2.38);   // slight root trailing notch
  shape.lineTo(s * 0.72, -2.32);   // root aft tucked inside fuselage
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.14,
    bevelEnabled: true,
    bevelThickness: 0.055,
    bevelSize: 0.06,
    bevelSegments: 3,
    curveSegments: 12
  });

  // Taper wing thickness gracefully from thick sturdy root to sleek razor wingtip
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i) - 0.07; // center thickness around 0
    const spanT = Math.min(1, Math.max(0, (Math.abs(x) - 0.9) / 3.75));
    const chordApprox = Math.max(0.2, 1.0 - spanT * 0.48);
    // Airfoil-like slight camber taper front/back
    const taperY = Math.max(0.28, 1.0 - spanT * 0.64) * chordApprox;
    const camberLift = (1.0 - Math.min(1, Math.abs(y + 0.5) / 2.6)) * 0.04 * (1 - spanT);
    pos.setZ(i, z * (0.45 + 0.85 * taperY) + camberLift);
  }
  pos.needsUpdate = true;

  // Map into clean silver aerospace plate region of aircraftMap (no nose/soot stripes)
  remapPlanarUVs(geo, 0.06, 0.94, 0.34, 0.70);
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Creates sculpted beveled coral-vermilion accent flash overlaid near wingtip.
 */
function createWingAccentGeometry(THREE, side) {
  const s = side;
  const shape = new THREE.Shape();
  shape.moveTo(s * 3.55, -0.52);
  shape.lineTo(s * 4.62, -1.28);
  shape.lineTo(s * 4.68, -1.42);
  shape.lineTo(s * 4.68, -2.26);
  shape.lineTo(s * 3.92, -2.33);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.19,
    bevelEnabled: true,
    bevelThickness: 0.058,
    bevelSize: 0.022,
    bevelSegments: 2
  });
  // Center thickness around 0 and apply matching span taper + camber lift
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i) - 0.095;
    const spanT = Math.min(1, Math.max(0, (Math.abs(x) - 0.9) / 3.75));
    const chordApprox = Math.max(0.2, 1.0 - spanT * 0.48);
    const taperY = Math.max(0.28, 1.0 - spanT * 0.64) * chordApprox;
    const camberLift = (1.0 - Math.min(1, Math.abs(y + 0.5) / 2.6)) * 0.04 * (1 - spanT);
    pos.setZ(i, z * (0.45 + 0.85 * taperY) + camberLift);
  }
  pos.needsUpdate = true;
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Creates sleek swept horizontal stabilator geometry (pivots around aerodynamic axis).
 */
function createStabilatorGeometry(THREE, side) {
  const s = side;
  const shape = new THREE.Shape();
  // Local pivot is around z=3.70, x=±1.10
  shape.moveTo(0, 0.78);
  shape.lineTo(s * 1.98, -0.28);
  shape.lineTo(s * 2.04, -0.45);
  shape.lineTo(s * 2.00, -1.04);
  shape.lineTo(s * 0.12, -1.24);
  shape.lineTo(0, -0.92);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.08,
    bevelEnabled: true,
    bevelThickness: 0.032,
    bevelSize: 0.035,
    bevelSegments: 2
  });
  geo.translate(0, 0, -0.04);

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = Math.abs(pos.getX(i));
    const t = Math.min(1, x / 2.04);
    pos.setZ(i, pos.getZ(i) * (1.0 - t * 0.56));
  }
  pos.needsUpdate = true;

  remapPlanarUVs(geo, 0.14, 0.86, 0.36, 0.68);
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Creates dramatic swept canted vertical tail fin geometry (standing upright in XY, thin along Z).
 */
function createVerticalTailGeometry(THREE) {
  const shape = new THREE.Shape();
  // Local x maps to +Z (aft) after rotateY(-PI/2), y maps to +Y (up)
  shape.moveTo(-1.15, 0.0);    // leading edge root (forward)
  shape.lineTo(0.28, 1.92);    // leading edge tip (swept sharply aft)
  shape.lineTo(1.06, 1.92);    // flat modern tip cap
  shape.lineTo(1.22, 0.15);    // swept trailing edge
  shape.lineTo(1.08, 0.0);     // root trailing edge
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.09,
    bevelEnabled: true,
    bevelThickness: 0.032,
    bevelSize: 0.025,
    bevelSegments: 2
  });
  geo.translate(0, 0, -0.045);

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const h = Math.min(1, Math.max(0, pos.getY(i) / 1.92));
    pos.setZ(i, pos.getZ(i) * (1.0 - h * 0.45));
  }
  pos.needsUpdate = true;

  remapPlanarUVs(geo, 0.10, 0.90, 0.38, 0.68);
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Creates coral-vermilion painted top tip cap for vertical stabilizers.
 */
function createTailTipGeometry(THREE) {
  const shape = new THREE.Shape();
  shape.moveTo(-0.08, 1.44);
  shape.lineTo(0.28, 1.92);
  shape.lineTo(1.06, 1.92);
  shape.lineTo(1.11, 1.44);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.13,
    bevelEnabled: true,
    bevelThickness: 0.036,
    bevelSize: 0.028,
    bevelSegments: 2
  });
  geo.translate(0, 0, -0.065);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const h = Math.min(1, Math.max(0, pos.getY(i) / 1.92));
    pos.setZ(i, pos.getZ(i) * (1.0 - h * 0.45));
  }
  pos.needsUpdate = true;
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Creates sculpted teardrop bubble canopy geometry (open bottom, sits flush on fuselage spine).
 */
function createCanopyGeometry(THREE) {
  const geo = new THREE.SphereGeometry(1, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.56);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Stretch into sleek fighter teardrop along Z (-1 forward, +1 aft)
    const lengthScale = z < 0 ? 1.56 : 1.72;
    const widthScale = z < 0
      ? 0.49 * (1.0 - 0.16 * Math.abs(z))
      : 0.49 * (1.0 - 0.34 * z * z);

    // Forward windshield rises crisply; aft tapers seamlessly down into dorsal spine
    const heightProfile = z < 0
      ? 0.68 * (1.0 - 0.10 * z * z)
      : 0.68 * (1.0 - 0.42 * z * z);

    // Pin bottom rim slightly wider so it seats organically inside frame sill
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
 * Creates sculpted side air intake cowl housing (outer fairing body).
 */
function createIntakeCowlGeometry(THREE) {
  const shape = new THREE.Shape();
  // Cross-section looking from front (XY)
  shape.moveTo(-0.32, -0.30);
  shape.lineTo(0.28, -0.30);
  shape.quadraticCurveTo(0.38, -0.26, 0.36, -0.02);
  shape.lineTo(0.26, 0.24);
  shape.quadraticCurveTo(0.18, 0.31, -0.18, 0.29);
  shape.lineTo(-0.32, 0.18);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 3.15,
    bevelEnabled: true,
    bevelThickness: 0.12,
    bevelSize: 0.055,
    bevelSegments: 3
  });

  // Gently blend aft end slightly narrower/flatter into engine fairing
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    const t = Math.min(1, Math.max(0, z / 3.15));
    const taper = 1.0 - t * 0.24;
    pos.setX(i, pos.getX(i) * (0.94 + 0.08 * Math.sin(t * Math.PI)) * taper);
    pos.setY(i, pos.getY(i) * (1.0 - t * 0.26));
    // Slight swept supersonic top lip overhang
    if (z < 0.12 && pos.getY(i) > 0.05) {
      pos.setZ(i, z - 0.18 * (pos.getY(i) / 0.30));
    }
  }
  pos.needsUpdate = true;

  remapPlanarUVs(geo, 0.15, 0.85, 0.38, 0.65);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Custom animated jet exhaust plume shader with subtle Mach diamonds and smooth axial falloff.
 */
function createExhaustShaderMaterial(THREE, innerColorHex, outerColorHex) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0.72 },
      uInnerColor: { value: new THREE.Color(innerColorHex) },
      uOuterColor: { value: new THREE.Color(outerColorHex) }
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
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
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        // vUv.y = 1.0 at nozzle exit (cone base), 0.0 at plume tip
        float axial = vUv.y;
        float rim = abs(dot(normalize(vNormalView), normalize(vViewDir)));
        float coreFalloff = pow(clamp(rim, 0.0, 1.0), 1.65);

        // Gentle high-frequency jet flicker + subtle Mach shock diamond bands
        float wave = sin(axial * 24.0 + uTime * 38.0) * 0.5 + 0.5;
        float diamonds = pow(max(0.0, sin((1.0 - axial) * 18.0 - uTime * 10.0)), 6.0) * smoothstep(0.15, 0.85, axial);
        float flicker = 0.88 + 0.12 * sin(uTime * 46.0 + vUv.x * 12.566);

        float alpha = smoothstep(0.0, 0.72, axial) * coreFalloff * uIntensity * flicker;
        alpha *= (0.78 + 0.22 * wave);

        // Cool cyan-blue core transitioning to soft warm amber outer shear plume
        float colorMix = smoothstep(0.25, 0.92, axial * (0.65 + 0.55 * coreFalloff)) + diamonds * 0.35;
        vec3 col = mix(uOuterColor, uInnerColor, clamp(colorMix, 0.0, 1.0));
        col *= 1.0 + diamonds * 0.55;

        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.72));
      }
    `
  });
}

/**
 * Custom soft-edged ribbon shader for wingtip vapor contrails.
 */
function createTrailMaterial(THREE) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(0xf6fbff) }
    },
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
        // Soft Gaussian taper across the ribbon width so edges look wispy, never boxy
        float edgeFade = exp(-pow((vEdge * 2.0 - 1.0) * 1.9, 2.0));
        float alpha = vAlpha * edgeFade;
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(uColor, alpha);
      }
    `
  });
}

/**
 * Creates a pre-allocated ring-buffer wingtip contrail ribbon (zero per-frame allocations).
 */
function createWingTrail(THREE, segmentCount, material) {
  const maxVerts = segmentCount * 2;
  const positions = new Float32Array(maxVerts * 3);
  const alphas = new Float32Array(maxVerts);
  const edges = new Float32Array(maxVerts);
  const indices = new Uint16Array((segmentCount - 1) * 6);

  for (let i = 0; i < segmentCount; i++) {
    edges[i * 2] = 0.0;
    edges[i * 2 + 1] = 1.0;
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
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1));
  geometry.setAttribute('aEdge', new THREE.BufferAttribute(edges, 1));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.setDrawRange(0, 0);

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;

  // Pre-allocated world-space ring buffer
  const wx = new Float32Array(segmentCount);
  const wy = new Float32Array(segmentCount);
  const wz = new Float32Array(segmentCount);
  const wWidth = new Float32Array(segmentCount);
  const wIntensity = new Float32Array(segmentCount);
  const wUx = new Float32Array(segmentCount); // ribbon side normal (wing up/right blend)
  const wUy = new Float32Array(segmentCount);
  const wUz = new Float32Array(segmentCount);

  return {
    mesh,
    geometry,
    positions,
    alphas,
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
    reset() {
      this.head = 0;
      this.filled = 0;
      this.sampleTimer = 0;
      this.geometry.setDrawRange(0, 0);
    },
    push(x, y, z, ux, uy, uz, width, intensity) {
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
    syncGeometry(originX, originY, originZ) {
      const n = this.filled;
      if (n < 2) {
        this.geometry.setDrawRange(0, 0);
        return;
      }

      const maxSeg = this.segmentCount;
      for (let i = 0; i < n; i++) {
        // Walk from newest sample (i=0) to oldest (i=n-1)
        const bufIdx = (this.head - 1 - i + maxSeg) % maxSeg;
        const lifeT = i / (maxSeg - 1); // 0 at wingtip -> 1 at tail fade
        const fade = Math.pow(Math.max(0, 1.0 - lifeT), 1.65);

        const cx = this.wx[bufIdx] - originX;
        const cy = this.wy[bufIdx] - originY;
        const cz = this.wz[bufIdx] - originZ;

        // Slight expansion as vortex diffuses softly aft of wingtip
        const halfW = this.wWidth[bufIdx] * (1.0 + lifeT * 1.45) * 0.5;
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

        // Fade slightly right off the wingtip seam (i=0 -> i=1) so it attaches cleanly
        const attachFade = i === 0 ? 0.55 : 1.0;
        const a = this.wIntensity[bufIdx] * fade * attachFade;
        this.alphas[i * 2] = a;
        this.alphas[i * 2 + 1] = a;
      }

      this.geometry.attributes.position.needsUpdate = true;
      this.geometry.attributes.aAlpha.needsUpdate = true;
      this.geometry.setDrawRange(0, (n - 1) * 6);
    },
    dispose() {
      this.geometry.dispose();
    }
  };
}

/**
 * Builds and returns the coastal fighter/aerobatic jet controller.
 */
export function createJet(THREE, textures = {}, config = null) {
  const worldCfg = (config && config.WORLD) || WORLD;
  const jetCfg = (config && config.JET) || JET;
  const colorCfg = (config && config.COLORS) || COLORS;

  const aircraftMap = textures && textures.aircraftMap ? textures.aircraftMap : null;
  const aircraftBump = textures && textures.aircraftBump ? textures.aircraftBump : null;
  const aircraftRoughness = textures && textures.aircraftRoughness ? textures.aircraftRoughness : null;
  const softParticle = textures && textures.softParticle ? textures.softParticle : null;

  // Root group translates purely in world space (keeps world-space trails drift-free)
  const group = new THREE.Group();
  group.name = 'CoastalJetRoot';

  // Inner group rotates for banking, yaw, pitch & micro-bobbing
  const aircraftGroup = new THREE.Group();
  aircraftGroup.name = 'CoastalJetAirframe';
  group.add(aircraftGroup);

  // Track created geometries & materials for clean dispose()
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

  // --- Materials ---
  const skinOpts = {
    color: aircraftMap ? 0xffffff : colorCfg.JET_PRIMARY,
    roughness: aircraftRoughness ? 0.85 : 0.34,
    metalness: 0.42,
    envMapIntensity: 1.05
  };
  if (aircraftMap) skinOpts.map = aircraftMap;
  if (aircraftBump) {
    skinOpts.bumpMap = aircraftBump;
    skinOpts.bumpScale = 0.025;
  }
  if (aircraftRoughness) skinOpts.roughnessMap = aircraftRoughness;
  const skinMat = trackMat(new THREE.MeshStandardMaterial(skinOpts));

  const silverTrimOpts = {
    color: colorCfg.JET_SECONDARY,
    roughness: 0.36,
    metalness: 0.48,
    envMapIntensity: 1.1
  };
  if (aircraftBump) {
    silverTrimOpts.bumpMap = aircraftBump;
    silverTrimOpts.bumpScale = 0.015;
  }
  const silverTrimMat = trackMat(new THREE.MeshStandardMaterial(silverTrimOpts));

  const spineMat = trackMat(new THREE.MeshStandardMaterial({
    color: colorCfg.JET_SPINE,
    roughness: 0.48,
    metalness: 0.44,
    envMapIntensity: 0.9
  }));

  const darkMat = trackMat(new THREE.MeshStandardMaterial({
    color: colorCfg.JET_DARK,
    roughness: 0.56,
    metalness: 0.32,
    envMapIntensity: 0.7
  }));

  const radomeMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x242c34,
    roughness: 0.44,
    metalness: 0.25,
    envMapIntensity: 0.85
  }));

  const intakeThroatMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x0b0f14,
    roughness: 0.95,
    metalness: 0.1
  }));

  const accentMat = trackMat(new THREE.MeshStandardMaterial({
    color: colorCfg.JET_ACCENT,
    roughness: 0.28,
    metalness: 0.24,
    envMapIntensity: 1.0
  }));

  const accentDarkMat = trackMat(new THREE.MeshStandardMaterial({
    color: colorCfg.JET_ACCENT_DARK,
    roughness: 0.34,
    metalness: 0.28,
    envMapIntensity: 0.9
  }));

  const nozzleOuterMat = trackMat(new THREE.MeshStandardMaterial({
    color: colorCfg.JET_NOZZLE,
    roughness: 0.34,
    metalness: 0.84,
    envMapIntensity: 1.25
  }));

  const nozzlePetalAltMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x3b4450,
    roughness: 0.28,
    metalness: 0.88,
    envMapIntensity: 1.35
  }));

  const titaniumEdgeMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x9aa4ae,
    roughness: 0.24,
    metalness: 0.78,
    envMapIntensity: 1.3
  }));

  const canopyMat = trackMat(new THREE.MeshPhysicalMaterial({
    color: colorCfg.JET_CANOPY_TINT,
    metalness: 0.22,
    roughness: 0.04,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    reflectivity: 1.0,
    transparent: true,
    opacity: 0.62,
    envMapIntensity: 1.9
  }));

  const hudGlassMat = trackMat(new THREE.MeshBasicMaterial({
    color: 0x4ef5b8,
    transparent: true,
    opacity: 0.36,
    side: THREE.DoubleSide,
    depthWrite: false
  }));

  const afterburnerCoreMat = trackMat(new THREE.MeshBasicMaterial({
    color: colorCfg.JET_EXHAUST_CORE,
    transparent: true,
    opacity: 0.9
  }));

  const afterburnerRimMat = trackMat(new THREE.MeshBasicMaterial({
    color: colorCfg.JET_EXHAUST_OUTER,
    transparent: true,
    opacity: 0.75
  }));

  const navLeftMat = trackMat(new THREE.MeshBasicMaterial({ color: colorCfg.NAV_LEFT }));
  const navRightMat = trackMat(new THREE.MeshBasicMaterial({ color: colorCfg.NAV_RIGHT }));
  const navTailMat = trackMat(new THREE.MeshBasicMaterial({ color: colorCfg.NAV_TAIL }));

  const enableShadow = (mesh, cast = true, receive = true) => {
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    return mesh;
  };

  // --- 1. Sculpted Lofted Fuselage ---
  const fuselageGeo = trackGeo(createLoftedFuselage(THREE));
  const fuselage = enableShadow(new THREE.Mesh(fuselageGeo, skinMat));
  aircraftGroup.add(fuselage);

  // Dark satin radar nose cone tip (seamless fit over forward radome)
  const radomeGeo = trackGeo(new THREE.ConeGeometry(0.325, 1.48, 24));
  radomeGeo.rotateX(-Math.PI / 2);
  const radome = enableShadow(new THREE.Mesh(radomeGeo, radomeMat));
  radome.position.set(0, -0.036, -4.86);
  radome.scale.set(1.04, 0.92, 1.0);
  aircraftGroup.add(radome);

  // Fine metallic pitot boom at very tip of nose
  const pitotGeo = trackGeo(new THREE.CylinderGeometry(0.008, 0.022, 0.44, 8));
  pitotGeo.rotateX(-Math.PI / 2);
  const pitot = new THREE.Mesh(pitotGeo, titaniumEdgeMat);
  pitot.position.set(0, -0.04, -5.78);
  aircraftGroup.add(pitot);

  // Anti-glare cockpit coaming strip ahead of windshield
  const glareGeo = trackGeo(new THREE.BoxGeometry(0.56, 0.08, 0.92));
  const glare = enableShadow(new THREE.Mesh(glareGeo, darkMat));
  glare.position.set(0, 0.47, -3.12);
  glare.rotation.x = 0.08;
  aircraftGroup.add(glare);

  // Sculpted dark gunmetal dorsal spine ridge behind canopy
  const spineShape = new THREE.Shape();
  spineShape.moveTo(0, 0.36);
  spineShape.lineTo(0.28, 0.24);
  spineShape.lineTo(0.42, 0.0);
  spineShape.lineTo(-0.42, 0.0);
  spineShape.lineTo(-0.28, 0.24);
  spineShape.closePath();

  const spineGeo = trackGeo(new THREE.ExtrudeGeometry(spineShape, {
    depth: 3.85,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.04,
    bevelSegments: 2
  }));
  // Taper dorsal spine cleanly toward rear fuselage
  {
    const pos = spineGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i);
      const t = Math.min(1, Math.max(0, z / 3.85));
      pos.setX(i, pos.getX(i) * (1.0 - t * 0.44));
      pos.setY(i, pos.getY(i) * (1.0 - t * 0.56));
    }
    pos.needsUpdate = true;
    spineGeo.computeVertexNormals();
  }
  const spine = enableShadow(new THREE.Mesh(spineGeo, spineMat));
  spine.position.set(0, 0.50, -0.05);
  aircraftGroup.add(spine);

  // Bold coral-vermilion center dorsal racing stripe (reads crisply from chase camera!)
  const spineStripeGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.05, 3.2));
  const spineStripe = enableShadow(new THREE.Mesh(spineStripeGeo, accentMat), false, true);
  spineStripe.position.set(0, 0.80, 1.55);
  spineStripe.rotation.x = -0.052;
  aircraftGroup.add(spineStripe);

  // Dorsal blade UHF antenna + subtle anti-collision beacon
  const bladeGeo = trackGeo(new THREE.BoxGeometry(0.035, 0.26, 0.28));
  const bladeAnt = new THREE.Mesh(bladeGeo, darkMat);
  bladeAnt.position.set(0, 0.94, 0.85);
  bladeAnt.rotation.x = -0.25;
  aircraftGroup.add(bladeAnt);

  const dorsalStrobeGeo = trackGeo(new THREE.SphereGeometry(0.055, 10, 8));
  const dorsalStrobeMat = trackMat(new THREE.MeshBasicMaterial({ color: colorCfg.JET_ACCENT }));
  const dorsalStrobe = new THREE.Mesh(dorsalStrobeGeo, dorsalStrobeMat);
  dorsalStrobe.position.set(0, 0.88, 0.36);
  aircraftGroup.add(dorsalStrobe);

  // --- 2. Cockpit Tub, Ejection Seat, HUD & Reflective Bubble Canopy ---
  const tubGeo = trackGeo(new THREE.BoxGeometry(0.68, 0.32, 2.35));
  const cockpitTub = new THREE.Mesh(tubGeo, intakeThroatMat);
  cockpitTub.position.set(0, 0.44, -1.62);
  aircraftGroup.add(cockpitTub);

  // Ejection seat back & headrest
  const seatBackGeo = trackGeo(new THREE.BoxGeometry(0.32, 0.42, 0.14));
  const seatBack = new THREE.Mesh(seatBackGeo, darkMat);
  seatBack.position.set(0, 0.68, -1.35);
  seatBack.rotation.x = -0.22;
  aircraftGroup.add(seatBack);

  const headrestGeo = trackGeo(new THREE.BoxGeometry(0.24, 0.18, 0.18));
  const headrest = new THREE.Mesh(headrestGeo, spineMat);
  headrest.position.set(0, 0.94, -1.42);
  headrest.rotation.x = -0.15;
  aircraftGroup.add(headrest);

  // Subtle amber ejection pull-handle strip on headrest
  const pullGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.03, 0.03));
  const pullMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xffd24d }));
  const pullHandle = new THREE.Mesh(pullGeo, pullMat);
  pullHandle.position.set(0, 1.03, -1.48);
  aircraftGroup.add(pullHandle);

  // Pilot helmet silhouette
  const helmetGeo = trackGeo(new THREE.SphereGeometry(0.135, 14, 12));
  const helmet = new THREE.Mesh(helmetGeo, silverTrimMat);
  helmet.position.set(0, 0.88, -1.62);
  aircraftGroup.add(helmet);

  const visorGeo = trackGeo(new THREE.SphereGeometry(0.125, 12, 8, 0, Math.PI, 0.25, 0.95));
  const visor = new THREE.Mesh(visorGeo, darkMat);
  visor.position.set(0, 0.88, -1.65);
  visor.rotation.y = Math.PI;
  aircraftGroup.add(visor);

  // Translucent green-cyan HUD glass combiner
  const hudGeo = trackGeo(new THREE.PlaneGeometry(0.24, 0.18));
  const hudGlass = new THREE.Mesh(hudGeo, hudGlassMat);
  hudGlass.position.set(0, 0.78, -2.35);
  hudGlass.rotation.x = -0.45;
  aircraftGroup.add(hudGlass);

  // Reflective sculpted bubble canopy
  const canopyGeo = trackGeo(createCanopyGeometry(THREE));
  const canopy = enableShadow(new THREE.Mesh(canopyGeo, canopyMat), false, true);
  canopy.position.set(0, 0.49, -1.35);
  canopy.renderOrder = 2;
  aircraftGroup.add(canopy);

  // Dark titanium canopy frame arches (windshield bow, center hoop, aft seal)
  const addCanopyFrame = (zPos, radiusX, radiusY, tube, tiltX) => {
    const bowGeo = trackGeo(new THREE.TorusGeometry(1.0, tube, 8, 28, Math.PI));
    const bow = enableShadow(new THREE.Mesh(bowGeo, darkMat), false, true);
    bow.position.set(0, 0.50, zPos);
    bow.scale.set(radiusX, radiusY, 1.0);
    bow.rotation.x = tiltX;
    aircraftGroup.add(bow);
  };
  addCanopyFrame(-2.08, 0.415, 0.585, 0.052, -0.34);
  addCanopyFrame(-1.22, 0.49, 0.68, 0.048, -0.05);
  addCanopyFrame(-0.28, 0.44, 0.59, 0.058, 0.25);

  // Canopy sill collar rails left/right
  for (const s of [-1, 1]) {
    const sillGeo = trackGeo(new THREE.BoxGeometry(0.06, 0.06, 2.85));
    const sill = new THREE.Mesh(sillGeo, darkMat);
    sill.position.set(s * 0.46, 0.52, -1.32);
    sill.rotation.y = s * 0.04;
    aircraftGroup.add(sill);
  }

  // --- 3. Twin Side Air Intakes with Splitter Plates & Dark Recessed Throats ---
  const intakeCowlGeo = trackGeo(createIntakeCowlGeometry(THREE));
  const throatGeo = trackGeo(new THREE.BoxGeometry(0.49, 0.44, 0.25));
  const splitterGeo = trackGeo(new THREE.BoxGeometry(0.035, 0.54, 0.85));
  const intakeLipGeo = trackGeo(new THREE.BoxGeometry(0.58, 0.065, 0.14));

  for (const s of [-1, 1]) {
    const intakeGroup = new THREE.Group();
    intakeGroup.position.set(s * 1.05, -0.10, -1.25);
    intakeGroup.rotation.y = s * -0.05;

    const cowl = enableShadow(new THREE.Mesh(intakeCowlGeo, skinMat));
    intakeGroup.add(cowl);

    // Deep dark recessed intake throat
    const throat = new THREE.Mesh(throatGeo, intakeThroatMat);
    throat.position.set(s * 0.01, -0.01, -0.10);
    intakeGroup.add(throat);

    // Coral racing lip stripe along intake top brow
    const lipAccent = enableShadow(new THREE.Mesh(intakeLipGeo, accentMat), false, true);
    lipAccent.position.set(s * 0.01, 0.26, -0.18);
    intakeGroup.add(lipAccent);

    // Vertical boundary-layer splitter plate standing proud of fuselage
    const splitter = enableShadow(new THREE.Mesh(splitterGeo, darkMat), false, true);
    splitter.position.set(s * -0.34, 0.02, -0.10);
    intakeGroup.add(splitter);

    aircraftGroup.add(intakeGroup);
  }

  // --- 4. Swept Main Delta/Trapezoidal Wings + Tips + Navigation Lights ---
  const leftWingGeo = trackGeo(createMainWingGeometry(THREE, -1));
  const rightWingGeo = trackGeo(createMainWingGeometry(THREE, 1));
  const leftWingAccentGeo = trackGeo(createWingAccentGeometry(THREE, -1));
  const rightWingAccentGeo = trackGeo(createWingAccentGeometry(THREE, 1));
  const tipPodGeo = trackGeo(new THREE.CylinderGeometry(0.078, 0.095, 2.02, 12));
  tipPodGeo.rotateX(Math.PI / 2);
  const tipNoseGeo = trackGeo(new THREE.ConeGeometry(0.078, 0.34, 12));
  tipNoseGeo.rotateX(-Math.PI / 2);
  const pylonGeo = trackGeo(new THREE.BoxGeometry(0.08, 0.22, 1.12));
  const storePodGeo = trackGeo(new THREE.CylinderGeometry(0.11, 0.11, 1.48, 12));
  storePodGeo.rotateX(Math.PI / 2);
  const storeNoseGeo = trackGeo(new THREE.SphereGeometry(0.11, 10, 8));
  const navBulbGeo = trackGeo(new THREE.SphereGeometry(0.058, 10, 8));
  const flapSeamGeo = trackGeo(new THREE.BoxGeometry(1.75, 0.025, 0.032));
  const leadingEdgeGeo = trackGeo(new THREE.BoxGeometry(3.82, 0.055, 0.09));

  const glowSpriteMatLeft = softParticle
    ? trackMat(new THREE.SpriteMaterial({
        map: softParticle,
        color: colorCfg.NAV_LEFT,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      }))
    : null;
  const glowSpriteMatRight = softParticle
    ? trackMat(new THREE.SpriteMaterial({
        map: softParticle,
        color: colorCfg.NAV_RIGHT,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      }))
    : null;
  const glowSpriteMatTail = softParticle
    ? trackMat(new THREE.SpriteMaterial({
        map: softParticle,
        color: colorCfg.NAV_TAIL,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      }))
    : null;

  const wingTipMarkers = [];

  for (const s of [-1, 1]) {
    const wingPivot = new THREE.Group();
    wingPivot.position.set(0, -0.02, 0);
    // Subtle fighter anhedral stance (-2.2 deg outer tip drop)
    wingPivot.rotation.z = s * -0.038;

    const wingMesh = enableShadow(
      new THREE.Mesh(s === -1 ? leftWingGeo : rightWingGeo, skinMat)
    );
    wingPivot.add(wingMesh);

    // High-contrast coral-vermilion wingtip racing stripe
    const accentMesh = enableShadow(
      new THREE.Mesh(s === -1 ? leftWingAccentGeo : rightWingAccentGeo, accentMat),
      false,
      true
    );
    accentMesh.position.y = 0.005;
    wingPivot.add(accentMesh);

    // Subtle dark metallic leading-edge slat strip
    const leStrip = new THREE.Mesh(leadingEdgeGeo, titaniumEdgeMat);
    leStrip.position.set(s * 2.98, 0.005, 0.08);
    leStrip.rotation.y = s * -0.623;
    wingPivot.add(leStrip);

    // Aileron / flap hinge seam lines (top & bottom read sharply in sunlight)
    const flapSeamTop = new THREE.Mesh(flapSeamGeo, darkMat);
    flapSeamTop.position.set(s * 2.85, 0.122, 2.02);
    flapSeamTop.rotation.y = s * 0.096;
    wingPivot.add(flapSeamTop);

    const flapSeamBot = new THREE.Mesh(flapSeamGeo, darkMat);
    flapSeamBot.position.set(s * 2.85, -0.102, 2.02);
    flapSeamBot.rotation.y = s * 0.096;
    wingPivot.add(flapSeamBot);

    // Wingtip aerodynamic sensor/smoke rail pod
    const podGroup = new THREE.Group();
    podGroup.position.set(s * 4.72, 0.01, 1.80);

    const podBody = enableShadow(new THREE.Mesh(tipPodGeo, darkMat), true, true);
    podGroup.add(podBody);

    const podBandGeo = trackGeo(new THREE.CylinderGeometry(0.088, 0.092, 0.42, 12));
    podBandGeo.rotateX(Math.PI / 2);
    const podBand = new THREE.Mesh(podBandGeo, accentMat);
    podBand.position.z = -0.35;
    podGroup.add(podBand);

    const podNose = enableShadow(new THREE.Mesh(tipNoseGeo, titaniumEdgeMat), false, true);
    podNose.position.z = -1.17;
    podGroup.add(podNose);

    // Navigation light bulb + subtle glow halo
    const navBulb = new THREE.Mesh(navBulbGeo, s === -1 ? navLeftMat : navRightMat);
    navBulb.position.set(s * 0.095, 0.03, -0.58);
    podGroup.add(navBulb);

    const navSpriteMat = s === -1 ? glowSpriteMatLeft : glowSpriteMatRight;
    if (navSpriteMat) {
      const halo = new THREE.Sprite(navSpriteMat);
      halo.position.copy(navBulb.position);
      halo.scale.set(0.68, 0.68, 1);
      podGroup.add(halo);
    }

    // Subtle trail emitter anchor at aft tip of wingtip rail
    const trailAnchor = new THREE.Object3D();
    trailAnchor.position.set(0, 0.02, 1.02);
    podGroup.add(trailAnchor);
    wingTipMarkers.push(trailAnchor);

    wingPivot.add(podGroup);

    // Clean single underwing pylon + compact aerodynamic pod for realistic fighter profile
    const pylon = enableShadow(new THREE.Mesh(pylonGeo, spineMat));
    pylon.position.set(s * 2.25, -0.18, 1.18);
    wingPivot.add(pylon);

    const store = enableShadow(new THREE.Mesh(storePodGeo, silverTrimMat));
    store.position.set(s * 2.25, -0.34, 1.12);
    wingPivot.add(store);

    const storeNose = new THREE.Mesh(storeNoseGeo, accentDarkMat);
    storeNose.position.set(s * 2.25, -0.34, 0.38);
    storeNose.scale.set(1, 1, 1.6);
    wingPivot.add(storeNose);

    aircraftGroup.add(wingPivot);
  }

  // --- 5. Horizontal Tailplanes (All-Moving Stabilators) ---
  const leftStabGeo = trackGeo(createStabilatorGeometry(THREE, -1));
  const rightStabGeo = trackGeo(createStabilatorGeometry(THREE, 1));
  const stabTipGeo = trackGeo(new THREE.BoxGeometry(0.42, 0.08, 0.64));
  const stabilators = [];

  for (const s of [-1, 1]) {
    const stabPivot = new THREE.Group();
    stabPivot.position.set(s * 1.12, -0.06, 3.68);
    stabPivot.rotation.z = s * -0.065; // muscular slight tail anhedral

    const stabMesh = enableShadow(
      new THREE.Mesh(s === -1 ? leftStabGeo : rightStabGeo, skinMat)
    );
    stabPivot.add(stabMesh);

    // Coral tip accent stripe on horizontal tailplane
    const tipFlash = enableShadow(new THREE.Mesh(stabTipGeo, accentMat), false, true);
    tipFlash.position.set(s * 1.82, 0.005, 0.72);
    tipFlash.scale.set(1.0, 0.92, 0.92);
    stabPivot.add(tipFlash);

    aircraftGroup.add(stabPivot);
    stabilators.push({ pivot: stabPivot, side: s });
  }

  // --- 6. Canted Twin Vertical Stabilizers (Iconic Chase-Camera Silhouette!) ---
  const vTailGeo = trackGeo(createVerticalTailGeometry(THREE));
  const vTailTipGeo = trackGeo(createTailTipGeometry(THREE));
  const tailBeaconGeo = trackGeo(new THREE.SphereGeometry(0.055, 8, 8));
  const rudderLineGeo = trackGeo(new THREE.BoxGeometry(0.145, 1.25, 0.032));
  const tailFinAccentGeo = trackGeo(new THREE.BoxGeometry(0.142, 0.16, 1.26));
  const rwrPodGeo = trackGeo(new THREE.CylinderGeometry(0.048, 0.055, 0.52, 8));
  rwrPodGeo.rotateX(Math.PI / 2);

  const tailStrobeMeshes = [];
  const tailStrobeSprites = [];

  for (const s of [-1, 1]) {
    const finGroup = new THREE.Group();
    finGroup.position.set(s * 0.98, 0.36, 3.62);
    // Dramatic outward cant (~23 degrees) + tiny toe-in aesthetic
    finGroup.rotation.z = s * -0.40;
    finGroup.rotation.y = s * -0.02;

    const finMesh = enableShadow(new THREE.Mesh(vTailGeo, skinMat));
    finGroup.add(finMesh);

    // Vibrant coral-vermilion painted tail fin cap
    const finTip = enableShadow(new THREE.Mesh(vTailTipGeo, accentMat), false, true);
    finGroup.add(finTip);

    // Crisp dark slate separation band right beneath coral tip
    const finBand = new THREE.Mesh(tailFinAccentGeo, spineMat);
    finBand.position.set(0, 1.37, 0.49);
    finGroup.add(finBand);

    // Rudder seam accent line
    const rudderLine = new THREE.Mesh(rudderLineGeo, darkMat);
    rudderLine.position.set(0, 0.72, 0.86);
    rudderLine.rotation.x = -0.09;
    finGroup.add(rudderLine);

    // Tiny tip RWR sensor pod
    const rwrPod = new THREE.Mesh(rwrPodGeo, darkMat);
    rwrPod.position.set(0, 1.88, 0.52);
    finGroup.add(rwrPod);

    // Tail tip anti-collision white strobe light
    const strobe = new THREE.Mesh(tailBeaconGeo, navTailMat);
    strobe.position.set(0, 1.98, 0.82);
    finGroup.add(strobe);
    tailStrobeMeshes.push(strobe);

    if (glowSpriteMatTail) {
      const sprite = new THREE.Sprite(glowSpriteMatTail);
      sprite.position.set(0, 1.98, 0.82);
      sprite.scale.set(0.65, 0.65, 1);
      finGroup.add(sprite);
      tailStrobeSprites.push(sprite);
    }

    aircraftGroup.add(finGroup);
  }

  // --- 7. Twin Detailed Titanium Engine Nozzles & Glowing Afterburner Rings ---
  const nozzleShroudGeo = trackGeo(new THREE.CylinderGeometry(0.45, 0.40, 0.34, 24, 1, false));
  nozzleShroudGeo.rotateX(Math.PI / 2);
  const heatRingGeo = trackGeo(new THREE.CylinderGeometry(0.47, 0.46, 0.22, 24));
  heatRingGeo.rotateX(Math.PI / 2);
  const innerCavityGeo = trackGeo(new THREE.CylinderGeometry(0.32, 0.26, 0.65, 18, 1, true));
  innerCavityGeo.rotateX(Math.PI / 2);
  const cavityBackGeo = trackGeo(new THREE.CircleGeometry(0.27, 18));
  const turbineCoreGeo = trackGeo(new THREE.CircleGeometry(0.16, 16));
  const coreRingGeo = trackGeo(new THREE.TorusGeometry(0.23, 0.032, 8, 22));
  const rimRingGeo = trackGeo(new THREE.TorusGeometry(0.30, 0.022, 8, 22));
  const petalGeo = trackGeo(new THREE.BoxGeometry(0.165, 0.032, 0.44));

  // Exhaust plume cones (outer warm amber shear cone + inner cool cyan core)
  const outerPlumeGeo = trackGeo(new THREE.CylinderGeometry(0.05, 0.30, 2.75, 16, 10, true));
  outerPlumeGeo.rotateX(Math.PI / 2); // base (r=0.30) at -Z (nozzle), tip (r=0.05) at +Z (aft)
  outerPlumeGeo.translate(0, 0, 1.375);

  const innerPlumeGeo = trackGeo(new THREE.CylinderGeometry(0.02, 0.19, 1.65, 14, 8, true));
  innerPlumeGeo.rotateX(Math.PI / 2);
  innerPlumeGeo.translate(0, 0, 0.825);

  const outerPlumeMat = trackMat(createExhaustShaderMaterial(THREE, colorCfg.JET_EXHAUST_CORE, colorCfg.JET_EXHAUST_OUTER));
  const innerPlumeMat = trackMat(createExhaustShaderMaterial(THREE, 0xe8fbff, colorCfg.JET_EXHAUST_CORE));
  const plumeMeshes = [];
  const afterburnerRings = [];

  for (const s of [-1, 1]) {
    const engineGroup = new THREE.Group();
    engineGroup.position.set(s * 0.54, -0.02, 4.92);

    // Subtle heat-blued fairing collar joining fuselage to nozzle
    const heatRing = enableShadow(new THREE.Mesh(heatRingGeo, nozzlePetalAltMat));
    heatRing.position.z = -0.05;
    engineGroup.add(heatRing);

    // Tapered gunmetal titanium nozzle shroud
    const shroud = enableShadow(new THREE.Mesh(nozzleShroudGeo, nozzleOuterMat));
    shroud.position.z = 0.22;
    engineGroup.add(shroud);

    // 12 individual petaled exhaust feather segments arranged radially
    const petalCount = 12;
    for (let p = 0; p < petalCount; p++) {
      const angle = (p / petalCount) * Math.PI * 2;
      const petal = enableShadow(
        new THREE.Mesh(petalGeo, p % 2 === 0 ? nozzleOuterMat : nozzlePetalAltMat),
        false,
        true
      );
      const r = 0.365;
      petal.position.set(Math.cos(angle) * r, Math.sin(angle) * r, 0.44);
      petal.rotation.z = angle + Math.PI / 2;
      petal.rotation.x = -0.14; // converge slightly inward toward nozzle exit
      engineGroup.add(petal);
    }

    // Dark recessed turbine housing & flameholder backplate
    const cavity = new THREE.Mesh(innerCavityGeo, intakeThroatMat);
    cavity.position.z = 0.32;
    engineGroup.add(cavity);

    const backplate = new THREE.Mesh(cavityBackGeo, intakeThroatMat);
    backplate.position.z = 0.06;
    engineGroup.add(backplate);

    // Glowing afterburner rings (cool cyan core + warm amber outer ring)
    const coreDisc = new THREE.Mesh(turbineCoreGeo, afterburnerCoreMat);
    coreDisc.position.z = 0.38;
    engineGroup.add(coreDisc);

    const coreRing = new THREE.Mesh(coreRingGeo, afterburnerCoreMat);
    coreRing.position.z = 0.48;
    engineGroup.add(coreRing);

    const rimRing = new THREE.Mesh(rimRingGeo, afterburnerRimMat);
    rimRing.position.z = 0.56;
    engineGroup.add(rimRing);

    afterburnerRings.push(coreDisc, coreRing, rimRing);

    // Animated translucent twin exhaust cones
    const outerPlume = new THREE.Mesh(outerPlumeGeo, outerPlumeMat);
    outerPlume.position.z = 0.52;
    outerPlume.renderOrder = 3;
    engineGroup.add(outerPlume);

    const innerPlume = new THREE.Mesh(innerPlumeGeo, innerPlumeMat);
    innerPlume.position.z = 0.50;
    innerPlume.renderOrder = 4;
    engineGroup.add(innerPlume);

    plumeMeshes.push({ outerPlume, innerPlume });
    aircraftGroup.add(engineGroup);
  }

  // --- 8. Restrained Wingtip Vapor Ribbon Trails (world-space ring buffer) ---
  const trailMat = trackMat(createTrailMaterial(THREE));
  const leftTrail = createWingTrail(THREE, 46, trailMat);
  const rightTrail = createWingTrail(THREE, 46, trailMat);
  group.add(leftTrail.mesh);
  group.add(rightTrail.mesh);

  // --- 9. Simulation State (zero per-frame allocations) ---
  let posX = 0;
  let posY = worldCfg.ALTITUDE;
  let posZ = 0;
  let velX = 0;
  let bank = 0;
  let yaw = 0;
  let pitch = jetCfg.PITCH_LEVEL;
  let speedRatio = 1.0;

  let inputLeft = false;
  let inputRight = false;

  // Pre-allocated scratch vectors & collider records
  const tmpPos = new THREE.Vector3();
  const tmpTipWorld = new THREE.Vector3();
  const tmpWingUp = new THREE.Vector3();
  const colliderLocal = [
    { x: 0.0, y: 0.0, z: -3.90, r: 0.92 },  // nose
    { x: 0.0, y: 0.05, z: 0.40, r: 1.42 },  // mid-fuselage
    { x: -2.75, y: -0.05, z: 1.35, r: 1.35 }, // left wing
    { x: 2.75, y: -0.05, z: 1.35, r: 1.35 }   // right wing
  ];
  const colliderWorld = colliderLocal.map((c) => ({ x: c.x, y: c.y, z: c.z, r: c.r }));

  const posReturn = { x: 0, y: worldCfg.ALTITUDE, z: 0 };

  function syncTransforms(time, dt) {
    // Organic subtle atmospheric micro-bobbing so the jet feels genuinely airborne
    const bobY = Math.sin(time * 2.15) * 0.14 + Math.sin(time * 4.7) * 0.04;
    const microRoll = Math.sin(time * 1.65) * 0.008 + Math.sin(time * 3.9) * 0.003;
    const microPitch = Math.sin(time * 1.9 + 0.8) * 0.006;

    group.position.set(posX, posY, posZ);
    aircraftGroup.position.set(0, bobY, 0);
    aircraftGroup.rotation.order = 'YXZ';
    aircraftGroup.rotation.set(pitch + microPitch, yaw, bank + microRoll);

    // Subtle stabilator differential deflection while turning
    const bankNorm = Math.max(-1, Math.min(1, bank / Math.max(0.01, jetCfg.MAX_BANK)));
    for (let i = 0; i < stabilators.length; i++) {
      const st = stabilators[i];
      st.pivot.rotation.x = Math.abs(bankNorm) * 0.06 + st.side * bankNorm * 0.12;
    }

    // Subtle tail strobe pulse (sharp brief aviation flash every ~1.25s)
    const strobeCycle = time % 1.25;
    const strobeOn = strobeCycle < 0.065 || (strobeCycle > 0.15 && strobeCycle < 0.21);
    for (let i = 0; i < tailStrobeMeshes.length; i++) {
      tailStrobeMeshes[i].visible = strobeOn;
      if (tailStrobeSprites[i]) {
        tailStrobeSprites[i].visible = strobeOn;
      }
    }
    dorsalStrobe.visible = ((time + 0.45) % 1.5) < 0.09;

    // Exhaust plume shader pulse & subtle turn-throttle response
    const bankAbs = Math.abs(bankNorm);
    const plumeScaleZ = 0.86 + bankAbs * 0.24 + Math.sin(time * 28.0) * 0.05;
    const plumeScaleXY = 0.96 + bankAbs * 0.08 + Math.sin(time * 33.0) * 0.03;
    outerPlumeMat.uniforms.uTime.value = time;
    outerPlumeMat.uniforms.uIntensity.value = 0.48 + bankAbs * 0.20;
    innerPlumeMat.uniforms.uTime.value = time;
    innerPlumeMat.uniforms.uIntensity.value = 0.62 + bankAbs * 0.22;

    for (let i = 0; i < plumeMeshes.length; i++) {
      const pm = plumeMeshes[i];
      pm.outerPlume.scale.set(plumeScaleXY, plumeScaleXY, plumeScaleZ);
      pm.innerPlume.scale.set(plumeScaleXY * 0.95, plumeScaleXY * 0.95, plumeScaleZ * 0.92);
    }

    // Update world matrices once so wingtip emitters & collision spheres match rendered pose
    group.updateMatrixWorld(true);

    // Wingtip vapor ribbon trails: ultra-faint at level flight, crisp curving ribbons during turns
    const sampleInterval = 0.014;
    const shouldPush = dt > 0;
    if (shouldPush) {
      leftTrail.sampleTimer += dt;
      rightTrail.sampleTimer += dt;
    }

    // Ribbon orientation blends wing up vector so trails remain readable from chase camera
    tmpWingUp.set(0, 1, 0).applyQuaternion(aircraftGroup.quaternion);
    const trailIntensity = 0.05 + Math.pow(bankAbs, 1.35) * 0.42;
    const trailWidth = 0.11 + Math.pow(bankAbs, 1.15) * 0.22;

    if (shouldPush && (leftTrail.sampleTimer >= sampleInterval || leftTrail.filled === 0)) {
      leftTrail.sampleTimer = 0;
      wingTipMarkers[0].getWorldPosition(tmpTipWorld);
      leftTrail.push(
        tmpTipWorld.x,
        tmpTipWorld.y,
        tmpTipWorld.z,
        tmpWingUp.x * 0.72 + 0.28,
        tmpWingUp.y * 0.72,
        tmpWingUp.z * 0.72,
        trailWidth,
        trailIntensity
      );
    }
    if (shouldPush && (rightTrail.sampleTimer >= sampleInterval || rightTrail.filled === 0)) {
      rightTrail.sampleTimer = 0;
      wingTipMarkers[1].getWorldPosition(tmpTipWorld);
      rightTrail.push(
        tmpTipWorld.x,
        tmpTipWorld.y,
        tmpTipWorld.z,
        tmpWingUp.x * 0.72 - 0.28,
        tmpWingUp.y * 0.72,
        tmpWingUp.z * 0.72,
        trailWidth,
        trailIntensity
      );
    }

    leftTrail.syncGeometry(posX, posY, posZ);
    rightTrail.syncGeometry(posX, posY, posZ);
  }

  function reset() {
    posX = 0;
    posY = worldCfg.ALTITUDE;
    posZ = 0;
    velX = 0;
    bank = 0;
    yaw = 0;
    pitch = jetCfg.PITCH_LEVEL;
    speedRatio = 1.0;
    inputLeft = false;
    inputRight = false;

    leftTrail.reset();
    rightTrail.reset();
    group.visible = true;
    syncTransforms(0, 0);
  }

  function setInput(left, right) {
    inputLeft = Boolean(left);
    inputRight = Boolean(right);
  }

  function update(dt, isPlaying, isAutopilot, time = 0, targetAutopilotX = 0) {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);

    if (isPlaying || isAutopilot) {
      // Forward motion along -Z
      speedRatio = 1.0;
      posZ -= worldCfg.FORWARD_SPEED * speedRatio * safeDt;

      let targetVx = 0;
      let responseRate = 5.4;

      if (isAutopilot) {
        // Silky cinematic steering toward autopilot safe line for title flyover
        const safeTarget = Math.max(-worldCfg.JET_MAX_X * 0.85, Math.min(worldCfg.JET_MAX_X * 0.85, targetAutopilotX));
        const err = safeTarget - posX;
        targetVx = Math.max(-19, Math.min(19, err * 1.48));
        responseRate = 3.2;
      } else {
        const dir = (inputRight ? 1 : 0) - (inputLeft ? 1 : 0);
        targetVx = dir * worldCfg.MAX_LATERAL_SPEED;
        responseRate = dir !== 0 ? 4.8 : 5.6;
      }

      // Smooth inertial horizontal steering toward desired lateral speed
      const blend = 1.0 - Math.exp(-responseRate * safeDt);
      velX += (targetVx - velX) * blend;

      // Soft wall deceleration approaching corridor edge (zero harsh bounce)
      const edgeDist = worldCfg.JET_MAX_X - Math.abs(posX);
      const movingOutward = (posX > 0 && velX > 0) || (posX < 0 && velX < 0);
      if (movingOutward && edgeDist < 4.5) {
        const wallFactor = Math.max(0, edgeDist / 4.5);
        velX *= wallFactor;
      }

      posX += velX * safeDt;

      if (posX > worldCfg.JET_MAX_X) {
        posX = worldCfg.JET_MAX_X;
        if (velX > 0) velX = 0;
      } else if (posX < -worldCfg.JET_MAX_X) {
        posX = -worldCfg.JET_MAX_X;
        if (velX < 0) velX = 0;
      }

      // Natural banking roll: moving right (+velX) dips right wing down (-rotation.z)
      const speedNorm = Math.max(-1, Math.min(1, velX / Math.max(1, worldCfg.MAX_LATERAL_SPEED)));
      let targetBank = -speedNorm * jetCfg.MAX_BANK;
      if (Math.abs(targetBank) < jetCfg.ROLL_DEADZONE * 0.5) {
        targetBank = 0;
      }

      const bankBlend = 1.0 - Math.exp(-jetCfg.BANK_RESPONSE * safeDt);
      bank += (targetBank - bank) * bankBlend;

      // Coupled yaw-into-turn (-rotation.y noses toward +X right) & subtle pitch-up in turns
      const targetYaw = -speedNorm * jetCfg.YAW_FROM_BANK;
      yaw += (targetYaw - yaw) * bankBlend;

      const targetPitch = jetCfg.PITCH_LEVEL + Math.abs(bank / Math.max(0.01, jetCfg.MAX_BANK)) * 0.045;
      pitch += (targetPitch - pitch) * (1.0 - Math.exp(-6.5 * safeDt));
    } else {
      // Frozen / gameover state: gently quiet speedRatio
      speedRatio = 0;
    }

    syncTransforms(time, isPlaying || isAutopilot ? safeDt : 0);
  }

  function getPosition() {
    posReturn.x = posX;
    posReturn.y = posY;
    posReturn.z = posZ;
    return posReturn;
  }

  function getBank() {
    return bank;
  }

  function getVelocityX() {
    return velX;
  }

  function getSpeedRatio() {
    return speedRatio;
  }

  function getColliders() {
    // Transform the 4 conservative local spheres into world space (zero allocations)
    for (let i = 0; i < colliderLocal.length; i++) {
      const c = colliderLocal[i];
      tmpPos.set(c.x, c.y, c.z).applyMatrix4(aircraftGroup.matrixWorld);
      colliderWorld[i].x = tmpPos.x;
      colliderWorld[i].y = tmpPos.y;
      colliderWorld[i].z = tmpPos.z;
      colliderWorld[i].r = c.r;
    }
    return colliderWorld;
  }

  function setVisible(visible) {
    group.visible = Boolean(visible);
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

  // Initialize starting pose cleanly
  reset();

  return {
    group,
    reset,
    setInput,
    update,
    getPosition,
    getBank,
    getVelocityX,
    getSpeedRatio,
    getColliders,
    setVisible,
    dispose
  };
}
