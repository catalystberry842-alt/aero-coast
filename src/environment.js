import { WORLD as DEFAULT_WORLD, COLORS as DEFAULT_COLORS } from './config.js';

// Deterministic PRNG (mulberry32)
function createRng(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash3(ix, iy, iz) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(iz, 2147483647);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function smoothstep(t) {
  return t * t * (3 - 2 * t);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function noise3D(x, y, z) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = smoothstep(x - ix);
  const fy = smoothstep(y - iy);
  const fz = smoothstep(z - iz);

  const n000 = hash3(ix, iy, iz);
  const n100 = hash3(ix + 1, iy, iz);
  const n010 = hash3(ix, iy + 1, iz);
  const n110 = hash3(ix + 1, iy + 1, iz);
  const n001 = hash3(ix, iy, iz + 1);
  const n101 = hash3(ix + 1, iy, iz + 1);
  const n011 = hash3(ix, iy + 1, iz + 1);
  const n111 = hash3(ix + 1, iy + 1, iz + 1);

  const nx00 = lerp(n000, n100, fx);
  const nx10 = lerp(n010, n110, fx);
  const nx01 = lerp(n001, n101, fx);
  const nx11 = lerp(n011, n111, fx);
  const nxy0 = lerp(nx00, nx10, fy);
  const nxy1 = lerp(nx01, nx11, fy);
  return lerp(nxy0, nxy1, fz);
}

function fbm3D(x, y, z, octaves = 3) {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    value += amp * noise3D(x * freq, y * freq, z * freq);
    norm += amp;
    freq *= 2.07;
    amp *= 0.5;
  }
  return value / norm;
}

function ridge3D(x, y, z) {
  const n = fbm3D(x, y, z, 3);
  return 1.0 - Math.abs(n * 2.0 - 1.0);
}

const SECTION_DEFS = [
  { name: 'Open Coast', start: 0, end: 450 },
  { name: 'Sea Stacks', start: 450, end: 1000 },
  { name: 'Coastal Bridges', start: 1000, end: 1450 },
  { name: 'Canyon Narrows', start: 1450, end: 1850 }
];
const CYCLE_LENGTH = 1850;

/**
 * Creates the sunlit coastal 3D environment: sky dome, animated ocean shader,
 * lighting/shadow rig, sculpted rock cliffs, pines, coastal bridges, wind streaks,
 * and guaranteed-solvable infinite chunk generator.
 */
export function createEnvironment(THREE, scene, textures = {}, config = {}) {
  const W = {
    OCEAN_Y: 0,
    ALTITUDE: 16,
    FORWARD_SPEED: 82,
    CORRIDOR_HALF_WIDTH: 38,
    JET_MAX_X: 33,
    CHUNK_LENGTH: 160,
    VISIBLE_CHUNKS_AHEAD: 7,
    CHUNKS_BEHIND: 1,
    MAX_LATERAL_SPEED: 31,
    FOG_NEAR: 180,
    FOG_FAR: 920,
    ...DEFAULT_WORLD,
    ...(config && (config.WORLD || config))
  };

  const C = {
    SKY_ZENITH: 0x1e6bb8,
    SKY_MID: 0x5ca4dc,
    SKY_HORIZON: 0xdbeeff,
    SKY_HAZE: 0xeef5f8,
    SUN_WARM: 0xfff1cc,
    SUN_GLOW: 0xffd28a,
    FOG: 0xcbe3f4,
    OCEAN_DEEP: 0x0b3d66,
    OCEAN_MID: 0x14648f,
    OCEAN_SHALLOW: 0x2a9fb4,
    OCEAN_FOAM: 0xf0f8fc,
    CLIFF_WARM: 0xb99d7a,
    CLIFF_OCHRE: 0x9e7e5d,
    CLIFF_SLATE: 0x6f777c,
    CLIFF_DARK: 0x4b5156,
    CLIFF_CREVICE: 0x353b40,
    CLIFF_SAND: 0xdac8a8,
    FOLIAGE_DARK: 0x355331,
    FOLIAGE_MID: 0x4d7341,
    FOLIAGE_BRIGHT: 0x6b8e4e,
    FOLIAGE_DRY: 0x8d8e5a,
    CONCRETE_LIGHT: 0xc8c7c1,
    CONCRETE_WEATHERED: 0x8f908a,
    STEEL_DARK: 0x46515a,
    WARNING_STRIPE: 0xe25a34,
    ...DEFAULT_COLORS,
    ...(config && config.COLORS)
  };

  const sunDir = new THREE.Vector3(0.36, 0.34, -0.86).normalize();
  const fogColor = new THREE.Color(C.FOG);
  const horizonColor = new THREE.Color(C.SKY_HORIZON);
  const zenithColor = new THREE.Color(C.SKY_ZENITH);
  const midSkyColor = new THREE.Color(C.SKY_MID);
  const sunWarmColor = new THREE.Color(C.SUN_WARM);
  const sunGlowColor = new THREE.Color(C.SUN_GLOW);

  // Scene background and atmospheric distance haze
  scene.background = fogColor.clone();
  scene.fog = new THREE.Fog(fogColor, W.FOG_NEAR, W.FOG_FAR);

  const ownedGeometries = [];
  const ownedMaterials = [];
  const trackGeo = (g) => {
    ownedGeometries.push(g);
    return g;
  };
  const trackMat = (m) => {
    ownedMaterials.push(m);
    return m;
  };

  // Root container for chunks
  const worldGroup = new THREE.Group();
  scene.add(worldGroup);

  // =========================================================================
  // 1. SUNLIT SKY DOME
  // =========================================================================
  const skyUniforms = {
    uSunDir: { value: sunDir.clone() },
    uZenithColor: { value: zenithColor.clone() },
    uMidSkyColor: { value: midSkyColor.clone() },
    uHorizonColor: { value: horizonColor.clone() },
    uFogColor: { value: fogColor.clone() },
    uSunColor: { value: sunWarmColor.clone() },
    uSunGlowColor: { value: sunGlowColor.clone() },
    uTime: { value: 0 }
  };

  const skyMat = trackMat(
    new THREE.ShaderMaterial({
      name: 'CoastalSkyShader',
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: skyUniforms,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vec4 worldPos = vec4(position, 1.0);
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * worldPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uSunDir;
        uniform vec3 uZenithColor;
        uniform vec3 uMidSkyColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uFogColor;
        uniform vec3 uSunColor;
        uniform vec3 uSunGlowColor;
        uniform float uTime;
        varying vec3 vDir;

        float hash21(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.5);
          return fract(p.x * p.y);
        }

        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = hash21(i);
          float b = hash21(i + vec2(1.0, 0.0));
          float c = hash21(i + vec2(0.0, 1.0));
          float d = hash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }

        float fbm2(vec2 p) {
          float s = 0.0;
          float a = 0.5;
          mat2 r = mat2(0.80, -0.60, 0.60, 0.80);
          for (int i = 0; i < 4; i++) {
            s += a * vnoise(p);
            p = r * p * 2.05 + vec2(13.1, 7.3);
            a *= 0.5;
          }
          return s;
        }

        void main() {
          vec3 dir = normalize(vDir);
          float h = dir.y;
          float hPos = max(h, 0.0);

          // Rich cerulean zenith -> azure mid -> luminous coastal horizon
          vec3 col = mix(uHorizonColor, uMidSkyColor, pow(hPos, 0.42));
          col = mix(col, uZenithColor, smoothstep(0.16, 0.85, hPos));

          // Soft warm coastal haze band near the horizon toward the sun azimuth
          float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
          float horizonBand = exp(-abs(h) * 8.5);
          col = mix(col, mix(uFogColor, uSunGlowColor, 0.34), horizonBand * (0.28 + 0.42 * pow(sunDot, 2.0)));

          // High-altitude sunlit cirrus cloud wisps
          if (h > 0.025) {
            vec2 cloudUv = dir.xz / (h + 0.14);
            vec2 drift = vec2(uTime * 0.008, uTime * 0.014);
            float c1 = fbm2(cloudUv * 0.95 + drift);
            float c2 = fbm2(cloudUv * 2.15 - drift * 0.55 + vec2(4.2, -1.7));
            float wisp = smoothstep(0.50, 0.82, c1 * 0.72 + c2 * 0.36);
            float cloudFade = smoothstep(0.025, 0.18, h) * (1.0 - smoothstep(0.72, 0.99, h));
            vec3 cloudCol = mix(vec3(0.95, 0.98, 1.0), uSunColor, 0.25 + 0.45 * pow(sunDot, 3.0));
            col = mix(col, cloudCol, wisp * cloudFade * 0.46);
          }

          // Subtle lower hemisphere mist reflection
          if (h < 0.0) {
            col = mix(uFogColor, vec3(0.14, 0.40, 0.56), smoothstep(0.0, -0.45, h));
          }

          // Atmospheric Mie scattering halo + crisp sun disc
          float glowWide = pow(sunDot, 10.0) * 0.26;
          float glowMid = pow(sunDot, 64.0) * 0.52;
          float disc = smoothstep(0.9972, 0.9990, sunDot);
          col += uSunGlowColor * (glowWide + glowMid);
          col = mix(col, uSunColor * 1.35, clamp(disc, 0.0, 1.0));

          gl_FragColor = vec4(col, 1.0);
        }
      `
    })
  );

  const skyGeo = trackGeo(new THREE.SphereGeometry(1150, 40, 24));
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = -10;
  scene.add(skyMesh);

  // =========================================================================
  // 2. ANIMATED SUNLIT OCEAN
  // =========================================================================
  const hasWaterNormal = Boolean(textures && textures.waterNormal);
  if (hasWaterNormal) {
    textures.waterNormal.wrapS = THREE.RepeatWrapping;
    textures.waterNormal.wrapT = THREE.RepeatWrapping;
  }

  const oceanUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: sunDir.clone() },
    uDeepColor: { value: new THREE.Color(C.OCEAN_DEEP) },
    uMidColor: { value: new THREE.Color(C.OCEAN_MID) },
    uShallowColor: { value: new THREE.Color(C.OCEAN_SHALLOW) },
    uFoamColor: { value: new THREE.Color(C.OCEAN_FOAM) },
    uSkyHorizon: { value: horizonColor.clone() },
    uSkyZenith: { value: zenithColor.clone() },
    uFogColor: { value: fogColor.clone() },
    uFogNear: { value: W.FOG_NEAR },
    uFogFar: { value: W.FOG_FAR },
    uSunColor: { value: sunWarmColor.clone() },
    uWaterNormal: { value: hasWaterNormal ? textures.waterNormal : null },
    uHasNormalMap: { value: hasWaterNormal ? 1.0 : 0.0 }
  };

  const oceanMat = trackMat(
    new THREE.ShaderMaterial({
      name: 'CoastalOceanShader',
      uniforms: oceanUniforms,
      vertexShader: /* glsl */ `
        varying vec3 vWorldPos;
        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldPos = worldPos.xyz;
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uDeepColor;
        uniform vec3 uMidColor;
        uniform vec3 uShallowColor;
        uniform vec3 uFoamColor;
        uniform vec3 uSkyHorizon;
        uniform vec3 uSkyZenith;
        uniform vec3 uFogColor;
        uniform float uFogNear;
        uniform float uFogFar;
        uniform vec3 uSunColor;
        uniform sampler2D uWaterNormal;
        uniform float uHasNormalMap;
        varying vec3 vWorldPos;

        vec3 analyticNormal(vec2 p, float t) {
          float wx = 0.0;
          float wz = 0.0;
          // 4 directional wave harmonics for smooth organic swells
          float p1 = dot(p, vec2(0.065, 0.092)) + t * 1.15;
          float p2 = dot(p, vec2(-0.11, 0.072)) + t * 1.52;
          float p3 = dot(p, vec2(0.18, -0.14)) + t * 2.10;
          float p4 = dot(p, vec2(-0.27, -0.21)) + t * 2.65;
          float c1 = cos(p1), c2 = cos(p2), c3 = cos(p3), c4 = cos(p4);
          wx += c1 * 0.048 + c2 * -0.042 + c3 * 0.028 + c4 * -0.020;
          wz += c1 * 0.068 + c2 * 0.028 + c3 * -0.022 + c4 * -0.016;
          return normalize(vec3(-wx, 1.0, -wz));
        }

        void main() {
          vec3 viewVec = cameraPosition - vWorldPos;
          float dist = length(viewVec);
          vec3 V = viewVec / max(dist, 0.0001);
          vec3 L = normalize(uSunDir);

          vec2 wp = vWorldPos.xz;
          float t = uTime;

          // Fade fine normal detail with distance to keep distant water silky & alias-free
          float detailFade = 1.0 - smoothstep(140.0, 720.0, dist);
          vec3 N = analyticNormal(wp, t);

          if (uHasNormalMap > 0.5) {
            vec2 uv1 = wp * 0.0115 + vec2(t * 0.016, t * 0.022);
            vec2 uv2 = wp * 0.0245 + vec2(-t * 0.023, t * 0.014);
            vec3 n1 = texture2D(uWaterNormal, uv1).xyz * 2.0 - 1.0;
            vec3 n2 = texture2D(uWaterNormal, uv2).xyz * 2.0 - 1.0;
            // Convert tangent-space wave normals (x, y, z) -> world (x, z, y)
            vec2 texSlope = (n1.xy * 0.58 + n2.xy * 0.42) * (0.28 + 0.52 * detailFade);
            N = normalize(vec3(N.x + texSlope.x, N.y, N.z + texSlope.y));
          }

          float NdotV = max(dot(N, V), 0.001);
          float fresnel = clamp(0.03 + 0.97 * pow(1.0 - NdotV, 4.2), 0.0, 1.0);

          // Rich sapphire -> turquoise depth gradient + slight coastal turquoise near corridor edges
          float coastProx = smoothstep(26.0, 95.0, abs(vWorldPos.x));
          vec3 waterBase = mix(uDeepColor, uMidColor, smoothstep(0.05, 0.72, 1.0 - NdotV));
          waterBase = mix(waterBase, uShallowColor, coastProx * 0.42 + (1.0 - NdotV) * 0.16);

          // Subtle subsurface wave-crest turquoise glow when sunlit
          float crestHeight = clamp((N.x * 0.6 + N.z * 0.8) * 1.8 + 0.25, 0.0, 1.0);
          float backScatter = pow(max(dot(V, -L), 0.0), 3.0) * crestHeight;
          waterBase += uShallowColor * backScatter * 0.38;

          // Sky reflection
          vec3 R = reflect(-V, N);
          vec3 skyRefl = mix(uSkyHorizon, uSkyZenith, smoothstep(0.0, 0.65, max(R.y, 0.0)));
          vec3 col = mix(waterBase, skyRefl, fresnel * 0.74);

          // Dual-lobe shimmering golden sun glitter path ahead
          vec3 H = normalize(L + V);
          float NdotH = max(dot(N, H), 0.0);
          float specBroad = pow(NdotH, 48.0) * 0.46;
          float specSparkle = pow(NdotH, 320.0) * 1.65;
          col += uSunColor * (specBroad + specSparkle);

          // Subtle sunlit white micro-foam streaks on steeper ripple peaks
          float waveCrest = smoothstep(0.095, 0.175, length(N.xz));
          float streakNoise = sin(wp.x * 0.14 + wp.y * 0.08 + t * 1.8) * 0.5 + 0.5;
          float foamAmt = waveCrest * smoothstep(0.45, 0.85, streakNoise) * detailFade * 0.28;
          col = mix(col, uFoamColor, foamAmt);

          // Soft atmospheric distance fog matching scene.fog
          float fogFactor = smoothstep(uFogNear, uFogFar, dist);
          col = mix(col, uFogColor, fogFactor);

          gl_FragColor = vec4(col, 1.0);
        }
      `
    })
  );

  const oceanGeo = trackGeo(new THREE.PlaneGeometry(2400, 2400, 1, 1));
  oceanGeo.rotateX(-Math.PI / 2);
  const oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
  oceanMesh.position.set(0, W.OCEAN_Y, -760);
  oceanMesh.frustumCulled = false;
  oceanMesh.renderOrder = -2;
  scene.add(oceanMesh);

  // =========================================================================
  // 3. LIGHTING & SOFT SHADOW RIG
  // =========================================================================
  const hemiLight = new THREE.HemisphereLight(0xb8e4ff, 0x3596aa, 1.3);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(C.SUN_WARM, 2.38);
  sunLight.position.copy(sunDir).multiplyScalar(140);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 15;
  sunLight.shadow.camera.far = 310;
  sunLight.shadow.camera.left = -68;
  sunLight.shadow.camera.right = 68;
  sunLight.shadow.camera.top = 95;
  sunLight.shadow.camera.bottom = -85;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.08;
  sunLight.target.position.set(0, 0, -50);
  scene.add(sunLight);
  scene.add(sunLight.target);

  const fillLight = new THREE.DirectionalLight(0xa3d7ff, 0.84);
  fillLight.position.set(-0.68, 0.36, 0.63).normalize().multiplyScalar(120);
  scene.add(fillLight);

  // =========================================================================
  // 4. SHARED MATERIALS & PROCEDURAL ROCK / TREE / BRIDGE ARCHETYPES
  // =========================================================================
  if (textures.rockMap) {
    textures.rockMap.wrapS = THREE.RepeatWrapping;
    textures.rockMap.wrapT = THREE.RepeatWrapping;
    textures.rockMap.repeat.set(1.2, 1.2);
  }
  if (textures.rockBump) {
    textures.rockBump.wrapS = THREE.RepeatWrapping;
    textures.rockBump.wrapT = THREE.RepeatWrapping;
    textures.rockBump.repeat.set(1.2, 1.2);
  }
  if (textures.rockRoughness) {
    textures.rockRoughness.wrapS = THREE.RepeatWrapping;
    textures.rockRoughness.wrapT = THREE.RepeatWrapping;
    textures.rockRoughness.repeat.set(1.2, 1.2);
  }
  if (textures.bridgeMap) {
    textures.bridgeMap.wrapS = THREE.RepeatWrapping;
    textures.bridgeMap.wrapT = THREE.RepeatWrapping;
    textures.bridgeMap.repeat.set(3, 1);
  }
  if (textures.bridgeBump) {
    textures.bridgeBump.wrapS = THREE.RepeatWrapping;
    textures.bridgeBump.wrapT = THREE.RepeatWrapping;
    textures.bridgeBump.repeat.set(3, 1);
  }

  const rockMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.01,
      flatShading: true,
      map: textures.rockMap || null,
      bumpMap: textures.rockBump || null,
      bumpScale: textures.rockBump ? 0.3 : 0,
      roughnessMap: textures.rockRoughness || null
    })
  );

  // Brighten vertex colors when multiplied against rockMap so cliffs read as sunlit Mediterranean limestone
  const rockColorBoost = textures.rockMap ? 1.38 : 1.06;

  const colWet = new THREE.Color(C.CLIFF_DARK);
  const colDamp = new THREE.Color(C.CLIFF_SLATE);
  const colSlate = new THREE.Color(0x9ca4a8);
  const colWarm = new THREE.Color(0xd9c2a2);
  const colOchre = new THREE.Color(0xc4a47e);
  const colSand = new THREE.Color(0xeadbc0);
  const colGrassA = new THREE.Color(C.FOLIAGE_MID);
  const colGrassB = new THREE.Color(C.FOLIAGE_BRIGHT);

  function paintRockGeometry(geo, seed, topGrass = true, wetBandHeight = 0.085) {
    const nonIdx = geo.index ? geo.toNonIndexed() : geo;
    nonIdx.computeVertexNormals();
    const pos = nonIdx.attributes.position;
    const norm = nonIdx.attributes.normal;
    const uvAttr = new Float32Array(pos.count * 2);
    const colors = new Float32Array(pos.count * 3);
    const tmp = new THREE.Color();
    const strataTmp = new THREE.Color();

    for (let i = 0; i < pos.count; i += 3) {
      // Flat facet average for crisp painterly rock planes
      const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
      const cy = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
      const cz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
      const nx = (norm.getX(i) + norm.getX(i + 1) + norm.getX(i + 2)) / 3;
      const ny = (norm.getY(i) + norm.getY(i + 1) + norm.getY(i + 2)) / 3;
      const nz = (norm.getZ(i) + norm.getZ(i + 1) + norm.getZ(i + 2)) / 3;

      // Seamless per-triangle dominant-axis planar UVs (zero atan2 wrap seam!)
      const ax = Math.abs(nx);
      const ay = Math.abs(ny);
      const az = Math.abs(nz);
      for (let k = 0; k < 3; k++) {
        const vx = pos.getX(i + k);
        const vy = pos.getY(i + k);
        const vz = pos.getZ(i + k);
        if (ay >= ax && ay >= az) {
          uvAttr[(i + k) * 2] = vx * 0.65;
          uvAttr[(i + k) * 2 + 1] = vz * 0.65;
        } else if (ax >= az) {
          uvAttr[(i + k) * 2] = vz * 0.62;
          uvAttr[(i + k) * 2 + 1] = vy * 1.15;
        } else {
          uvAttr[(i + k) * 2] = vx * 0.62;
          uvAttr[(i + k) * 2 + 1] = vy * 1.15;
        }
      }

      const yNorm = clamp(cy, 0, 1);
      const strata = Math.sin(cy * 20.0 + fbm3D(cx * 2.0 + seed, cy * 3.8, cz * 2.0, 2) * 3.0);
      const patch = fbm3D(cx * 1.8 + seed * 1.7, cy * 2.0, cz * 1.8 - seed, 2);

      // Sunlit warm coastal limestone & sandstone bands
      strataTmp.copy(colWarm).lerp(colOchre, clamp(strata * 0.42 + 0.42, 0, 1));
      if (strata > 0.48) strataTmp.lerp(colSand, 0.42);
      if (patch > 0.60) strataTmp.lerp(colSlate, (patch - 0.60) * 0.78);

      tmp.copy(strataTmp);

      // Gentle cool atmospheric tint on steep overhangs (never gloomy/black)
      if (ny < -0.1) {
        tmp.lerp(colDamp, clamp(-ny * 0.35, 0, 0.3));
      }

      // Coastal moss / pine scrub caps on high flat ledges
      if (topGrass && yNorm > 0.62 && ny > 0.50) {
        const grassMix = clamp((ny - 0.50) * 2.6, 0, 1) * clamp((yNorm - 0.6) * 4.0, 0, 1);
        const gCol = patch > 0.5 ? colGrassB : colGrassA;
        tmp.lerp(gCol, grassMix * 0.85);
      }

      // Soft wet slate waterline band near ocean surface (yNorm = 0..wetBandHeight)
      if (yNorm < wetBandHeight * 2.0) {
        const dampMix = 1.0 - smoothstep(clamp(yNorm / (wetBandHeight * 2.0), 0, 1));
        tmp.lerp(colDamp, dampMix * 0.48);
      }
      if (yNorm < wetBandHeight) {
        const wetMix = 1.0 - smoothstep(clamp(yNorm / wetBandHeight, 0, 1));
        tmp.lerp(colWet, wetMix * 0.58);
      }

      const r = clamp(tmp.r * rockColorBoost, 0, 1);
      const g = clamp(tmp.g * rockColorBoost, 0, 1);
      const b = clamp(tmp.b * rockColorBoost, 0, 1);

      for (let k = 0; k < 3; k++) {
        colors[(i + k) * 3] = r;
        colors[(i + k) * 3 + 1] = g;
        colors[(i + k) * 3 + 2] = b;
      }
    }

    nonIdx.setAttribute('uv', new THREE.BufferAttribute(uvAttr, 2));
    nonIdx.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    nonIdx.computeVertexNormals();
    nonIdx.computeBoundingSphere();
    return nonIdx;
  }

  /**
   * Generates a unit-height (Y: 0..1) and unit-radius (~1.0 at mid-height) sculpted
   * coastal rock formation with smooth natural strata and organic ridges.
   */
  function buildRockArchetype(seed, opts) {
    const {
      radialSegs = 16,
      heightSegs = 10,
      topRadius = 0.55,
      baseRadius = 1.15,
      ridgeAmp = 0.2,
      shelfAmp = 0.07,
      squashZ = 1.0,
      skewX = 0.0,
      topGrass = true,
      wetBand = 0.085
    } = opts;

    const geo = new THREE.CylinderGeometry(topRadius, baseRadius, 1.0, radialSegs, heightSegs, false);
    geo.translate(0, 0.5, 0);

    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);

      const angle = Math.atan2(z, x);
      const rad = Math.hypot(x, z);
      const yNorm = clamp(y, 0, 1);

      if (rad > 0.001) {
        const ridge = ridge3D(Math.cos(angle) * 1.25 + seed, yNorm * 2.4 + seed * 0.5, Math.sin(angle) * 1.25 - seed);
        const coarse = fbm3D(Math.cos(angle) * 0.78 - seed, yNorm * 1.6, Math.sin(angle) * 0.78 + seed, 2);
        // Subtle natural geological strata ledges (no razor wedges)
        const shelf = Math.sin(yNorm * Math.PI * 4.2 + coarse * 1.8) * shelfAmp * (1.0 - yNorm * 0.45);
        const overhang = yNorm > 0.68 && yNorm < 0.9 ? 0.035 * Math.sin((yNorm - 0.68) * 13.0) : 0;
        const scaleR = 0.88 + ridge * ridgeAmp + (coarse - 0.5) * 0.18 + shelf + overhang;

        x = (x / rad) * rad * scaleR;
        z = (z / rad) * rad * scaleR * squashZ;
      }

      // Slight organic crown height variation (keep bottom grounded cleanly at 0)
      if (yNorm > 0.92) {
        const crownBump = (fbm3D(x * 1.5 + seed, 2.0, z * 1.5 - seed, 2) - 0.5) * 0.10;
        y += crownBump;
      } else if (yNorm > 0.05) {
        y += (noise3D(x * 1.9, yNorm * 3.4 + seed, z * 1.9) - 0.5) * 0.02;
      }

      // Subtle lean/asymmetry
      x += skewX * yNorm * yNorm;

      pos.setXYZ(i, x, Math.max(0, y), z);
    }

    const sculpted = paintRockGeometry(geo, seed, topGrass, wetBand);
    geo.dispose();
    return trackGeo(sculpted);
  }

  // 4 sea stack / spire archetypes (sculpted organic silhouettes)
  const stackGeos = [
    buildRockArchetype(11.3, { radialSegs: 15, heightSegs: 10, topRadius: 0.46, baseRadius: 1.12, ridgeAmp: 0.21, shelfAmp: 0.075, skewX: 0.12, wetBand: 0.075 }),
    buildRockArchetype(27.8, { radialSegs: 16, heightSegs: 10, topRadius: 0.60, baseRadius: 1.16, ridgeAmp: 0.18, shelfAmp: 0.085, squashZ: 0.88, skewX: -0.10, wetBand: 0.07 }),
    buildRockArchetype(43.1, { radialSegs: 14, heightSegs: 10, topRadius: 0.38, baseRadius: 1.08, ridgeAmp: 0.23, shelfAmp: 0.065, squashZ: 1.10, skewX: 0.06, wetBand: 0.08 }),
    buildRockArchetype(59.4, { radialSegs: 16, heightSegs: 9, topRadius: 0.68, baseRadius: 1.20, ridgeAmp: 0.17, shelfAmp: 0.08, squashZ: 0.94, skewX: -0.05, wetBand: 0.085 })
  ];

  // 2 coastal island / mesa archetypes (broad terraced green-capped plateaus)
  const islandGeos = [
    buildRockArchetype(73.6, { radialSegs: 18, heightSegs: 8, topRadius: 0.74, baseRadius: 1.32, ridgeAmp: 0.16, shelfAmp: 0.06, squashZ: 1.18, topGrass: true, wetBand: 0.10 }),
    buildRockArchetype(91.2, { radialSegs: 17, heightSegs: 8, topRadius: 0.64, baseRadius: 1.28, ridgeAmp: 0.19, shelfAmp: 0.07, squashZ: 0.84, skewX: 0.08, topGrass: true, wetBand: 0.095 })
  ];

  // 2 sculpted fjord/headland cliff wall archetypes
  const cliffGeos = [
    buildRockArchetype(117.5, { radialSegs: 18, heightSegs: 10, topRadius: 0.80, baseRadius: 1.24, ridgeAmp: 0.19, shelfAmp: 0.075, squashZ: 1.28, topGrass: true, wetBand: 0.05 }),
    buildRockArchetype(139.9, { radialSegs: 16, heightSegs: 10, topRadius: 0.70, baseRadius: 1.26, ridgeAmp: 0.22, shelfAmp: 0.085, squashZ: 1.20, skewX: -0.12, topGrass: true, wetBand: 0.045 })
  ];

  // Surf foam ring texture & material around rock bases
  const foamRingCanvas = (() => {
    if (typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    const grad = ctx.createRadialGradient(64, 64, 28, 64, 64, 58);
    grad.addColorStop(0.0, 'rgba(255,255,255,0.0)');
    grad.addColorStop(0.30, 'rgba(244,251,255,0.52)');
    grad.addColorStop(0.50, 'rgba(232,247,255,0.22)');
    grad.addColorStop(0.75, 'rgba(215,242,252,0.06)');
    grad.addColorStop(1.0, 'rgba(215,242,252,0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    // Crisp irregular surf flecks
    const r = createRng(404);
    for (let i = 0; i < 42; i++) {
      const ang = r() * Math.PI * 2;
      const rad = 32 + r() * 17;
      ctx.fillStyle = `rgba(255,255,255,${0.18 + r() * 0.34})`;
      ctx.beginPath();
      ctx.arc(64 + Math.cos(ang) * rad, 64 + Math.sin(ang) * rad, 2.5 + r() * 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  })();

  const foamMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: C.OCEAN_FOAM,
      map: foamRingCanvas,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1
    })
  );
  const foamGeo = trackGeo(new THREE.PlaneGeometry(2.55, 2.55));
  foamGeo.rotateX(-Math.PI / 2);

  // Stylized coastal pine / cypress trees
  const pineTrunkGeo = trackGeo(new THREE.CylinderGeometry(0.18, 0.3, 1.8, 5));
  pineTrunkGeo.translate(0, 0.9, 0);
  const pineTier1Geo = trackGeo(new THREE.ConeGeometry(1.75, 3.2, 6));
  pineTier1Geo.translate(0, 2.5, 0);
  const pineTier2Geo = trackGeo(new THREE.ConeGeometry(1.35, 2.8, 6));
  pineTier2Geo.translate(0, 4.1, 0);
  const pineTier3Geo = trackGeo(new THREE.ConeGeometry(0.92, 2.4, 5));
  pineTier3Geo.translate(0, 5.5, 0);

  const trunkMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x5c4636, roughness: 0.95, flatShading: true }));
  const pineMatA = trackMat(new THREE.MeshStandardMaterial({ color: C.FOLIAGE_MID, roughness: 0.88, flatShading: true }));
  const pineMatB = trackMat(new THREE.MeshStandardMaterial({ color: C.FOLIAGE_DARK, roughness: 0.9, flatShading: true }));
  const pineMatC = trackMat(new THREE.MeshStandardMaterial({ color: C.FOLIAGE_BRIGHT, roughness: 0.85, flatShading: true }));

  function createCoastalPine(scale = 1, variant = 0) {
    const g = new THREE.Group();
    const fMat = variant === 0 ? pineMatA : variant === 1 ? pineMatB : pineMatC;
    const trunk = new THREE.Mesh(pineTrunkGeo, trunkMat);
    const t1 = new THREE.Mesh(pineTier1Geo, fMat);
    const t2 = new THREE.Mesh(pineTier2Geo, fMat);
    const t3 = new THREE.Mesh(pineTier3Geo, fMat);
    t1.rotation.y = 0.4;
    t2.rotation.y = 1.1;
    t3.rotation.y = 2.0;
    g.add(trunk, t1, t2, t3);
    g.scale.setScalar(scale);
    return g;
  }

  // Bridge materials & shared primitive geometries
  const bridgeConcreteMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: C.CONCRETE_LIGHT,
      roughness: 0.8,
      metalness: 0.04,
      map: textures.bridgeMap || null,
      bumpMap: textures.bridgeBump || null,
      bumpScale: textures.bridgeBump ? 0.28 : 0
    })
  );
  const bridgeWeatheredMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: C.CONCRETE_WEATHERED,
      roughness: 0.88,
      metalness: 0.05
    })
  );
  const bridgeSteelMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: C.STEEL_DARK,
      roughness: 0.48,
      metalness: 0.52
    })
  );
  const bridgeAccentMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: C.WARNING_STRIPE,
      roughness: 0.55,
      metalness: 0.1
    })
  );
  const bridgeDeckGeo = trackGeo(new THREE.BoxGeometry(240, 2.3, 13.5));
  const bridgeRailGeo = trackGeo(new THREE.BoxGeometry(240, 0.9, 0.55));
  const bridgeGirderGeo = trackGeo(new THREE.BoxGeometry(240, 1.35, 10.6));
  const bridgePierGeo = trackGeo(new THREE.CylinderGeometry(3.2, 4.35, 31.0, 8));
  bridgePierGeo.translate(0, 15.5, 0);
  const bridgePierCapGeo = trackGeo(new THREE.BoxGeometry(7.2, 2.2, 13.6));
  const bridgeFootingGeo = trackGeo(new THREE.CylinderGeometry(5.1, 6.2, 3.4, 8));
  bridgeFootingGeo.translate(0, 1.5, 0);
  const bridgeBandGeo = trackGeo(new THREE.CylinderGeometry(3.75, 3.85, 1.1, 8));
  const bridgeTowerPylonGeo = trackGeo(new THREE.BoxGeometry(2.1, 34, 2.2));
  const bridgeTowerCrossGeo = trackGeo(new THREE.BoxGeometry(10.8, 1.6, 1.7));
  const hangerGeo = trackGeo(new THREE.CylinderGeometry(0.14, 0.14, 1.0, 4));
  const unitBoxGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));

  function createFoamMesh(radiusX, radiusZ, phase) {
    const m = new THREE.Mesh(foamGeo, foamMat);
    m.scale.set(radiusX, 1, radiusZ);
    m.position.y = W.OCEAN_Y + 0.14;
    m.rotation.y = phase;
    return m;
  }

  // =========================================================================
  // 5. SUBTLE OUTER WIND-STREAK PARTICLES (sense of speed)
  // =========================================================================
  const WIND_COUNT = 40;
  const windGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.08, 15.0));
  const windMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.24,
      depthWrite: false
    })
  );
  const windGroup = new THREE.Group();
  const windItems = [];
  const windRng = createRng(909);
  for (let i = 0; i < WIND_COUNT; i++) {
    const mesh = new THREE.Mesh(windGeo, windMat);
    const side = i % 2 === 0 ? -1 : 1;
    const x = side * (22 + windRng() * 28);
    const y = 6 + windRng() * 22;
    const z = -windRng() * 280;
    const speedMul = 0.8 + windRng() * 0.5;
    mesh.position.set(x, y, z);
    mesh.scale.z = 0.65 + windRng() * 0.85;
    windGroup.add(mesh);
    windItems.push({ mesh, side, x, y, z, speedMul });
  }
  scene.add(windGroup);

  // =========================================================================
  // 6. SECTION INFO & HARD SOLVABILITY ROUTE PLANNER
  // =========================================================================
  function getSectionInfo(distance) {
    const d = Math.max(0, distance);
    const cycle = Math.floor(d / CYCLE_LENGTH);
    const cycleDist = d % CYCLE_LENGTH;
    let index = 0;
    for (let i = 0; i < SECTION_DEFS.length; i++) {
      if (cycleDist >= SECTION_DEFS[i].start && cycleDist < SECTION_DEFS[i].end) {
        index = i;
        break;
      }
    }
    const def = SECTION_DEFS[index];
    const progress = clamp((cycleDist - def.start) / (def.end - def.start), 0, 1);
    const intensity = clamp(d / 2600, 0, 1);
    return { name: def.name, index, cycle, progress, intensity };
  }

  // Opening half-width narrows smoothly with distance from 15.5 (31u wide) to >= 9.0 (18u wide vs 9.6 wingspan)
  function getOpeningHalfWidthAtDistance(dist) {
    const t = clamp((dist - 280) / 2300, 0, 1);
    return Math.max(9.0, lerp(15.5, 9.0, Math.pow(t, 0.82)));
  }

  let routeRng = createRng(20261218);
  let activeChunks = new Map();
  let safeWaypoints = [];
  let lastSafeX = 0;
  let lastSafeHalfW = 24;
  let lastGateZ = 0;
  let nextChunkToBuild = 0;

  function resetPlanner() {
    routeRng = createRng(20261218 + Math.floor(Math.random() * 100000));
    lastSafeX = 0;
    lastSafeHalfW = 24;
    lastGateZ = 0;
    nextChunkToBuild = 0;
    safeWaypoints = [
      { z: 60, x: 0, halfWidth: 26 },
      { z: 0, x: 0, halfWidth: 24 }
    ];
  }

  /**
   * Evaluates interpolated safe centerline X and half-width at any Z.
   */
  function sampleSafeRibbon(z) {
    const pts = safeWaypoints;
    if (pts.length === 0) return { x: 0, halfWidth: 24 };
    if (z >= pts[0].z) return { x: pts[0].x, halfWidth: pts[0].halfWidth };
    const last = pts[pts.length - 1];
    if (z <= last.z) return { x: last.x, halfWidth: last.halfWidth };

    // pts are sorted descending by z (nearest first, farthest ahead last)
    let lo = 0;
    let hi = pts.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (pts[mid].z >= z) lo = mid;
      else hi = mid;
    }
    const a = pts[lo];
    const b = pts[hi];
    const span = a.z - b.z;
    const t = span > 0.0001 ? clamp((a.z - z) / span, 0, 1) : 0;
    const st = smoothstep(t);
    return {
      x: lerp(a.x, b.x, st),
      halfWidth: Math.min(a.halfWidth, b.halfWidth) * 0.15 + lerp(a.halfWidth, b.halfWidth, t) * 0.85
    };
  }

  function getSafeXAt(z) {
    return sampleSafeRibbon(z).x;
  }

  /**
   * Guarantees that a circle (x, z, r) does not intrude into the interpolated
   * safe flight ribbon connecting every consecutive gate waypoint.
   */
  function isClearOfSafeRibbon(x, z, r, margin = 1.0) {
    const zSamples = [z - r, z, z + r];
    for (let i = 0; i < zSamples.length; i++) {
      const rib = sampleSafeRibbon(zSamples[i]);
      if (Math.abs(x - rib.x) < rib.halfWidth + r + margin) {
        return false;
      }
    }
    return true;
  }

  /**
   * Advances the guaranteed-solvable safe line to a new gate Z ahead of lastGateZ.
   * Uses <= 48% of MAX_LATERAL_SPEED so the player can always steer smoothly through.
   */
  function advanceSafeGate(gateZ, corridorHalfW, biasDir = 0, extraHalfW = 0) {
    const dz = Math.max(10, lastGateZ - gateZ);
    const travelTime = dz / W.FORWARD_SPEED;
    const maxShift = Math.min(26, 0.48 * W.MAX_LATERAL_SPEED * travelTime);

    const dist = Math.max(0, -gateZ);
    const openingHalfW = Math.max(9.0, getOpeningHalfWidthAtDistance(dist) + extraHalfW);
    const safeLimit = Math.max(6, Math.min(24.5, corridorHalfW - openingHalfW - 2.0));

    let minX = Math.max(-safeLimit, lastSafeX - maxShift);
    let maxX = Math.min(safeLimit, lastSafeX + maxShift);
    if (minX > maxX) {
      const mid = clamp(lastSafeX, -safeLimit, safeLimit);
      minX = mid;
      maxX = mid;
    }

    let nextX;
    if (biasDir !== 0) {
      const desired = clamp(lastSafeX + biasDir * maxShift * (0.62 + routeRng() * 0.3), minX, maxX);
      nextX = desired;
    } else {
      // Pick a lively sweeping curve rather than hugging dead-center every time
      let candidate = lerp(minX, maxX, routeRng());
      if (maxX - minX > 10 && Math.abs(candidate - lastSafeX) < 5.0) {
        const pushRight = lastSafeX <= 0;
        candidate = pushRight ? Math.min(maxX, lastSafeX + 6 + routeRng() * 6) : Math.max(minX, lastSafeX - 6 - routeRng() * 6);
      }
      nextX = clamp(candidate, minX, maxX);
    }

    // Clamp strictly for safety
    nextX = clamp(nextX, -safeLimit, safeLimit);

    safeWaypoints.push({ z: gateZ, x: nextX, halfWidth: openingHalfW });
    lastSafeX = nextX;
    lastSafeHalfW = openingHalfW;
    lastGateZ = gateZ;

    return { z: gateZ, safeX: nextX, halfWidth: openingHalfW };
  }

  // =========================================================================
  // 7. CHUNK BUILDERS (rock formations, trees, bridges, colliders)
  // =========================================================================
  function addSeaStack(group, colliders, chunkFoams, x, z, radius, height, rng, addCollider = true) {
    const geo = stackGeos[Math.floor(rng() * stackGeos.length)];
    const mesh = new THREE.Mesh(geo, rockMat);
    mesh.position.set(x, W.OCEAN_Y - 0.8, z);
    mesh.scale.set(radius, height + 0.8, radius * (0.88 + rng() * 0.24));
    mesh.rotation.y = rng() * Math.PI * 2;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);

    // Optional pine perched atop wide sea stacks
    if (height > 20 && radius > 5.0 && rng() > 0.35) {
      const pineCount = 1 + (rng() > 0.6 ? 1 : 0);
      for (let i = 0; i < pineCount; i++) {
        const p = createCoastalPine(0.75 + rng() * 0.55, Math.floor(rng() * 3));
        p.position.set(
          x + (rng() - 0.5) * radius * 0.45,
          W.OCEAN_Y + height * 0.88,
          z + (rng() - 0.5) * radius * 0.45
        );
        p.rotation.y = rng() * Math.PI * 2;
        group.add(p);
      }
    }

    const foam = createFoamMesh(radius * 1.16, radius * 1.12, rng() * Math.PI * 2);
    foam.position.x = x;
    foam.position.z = z;
    group.add(foam);
    chunkFoams.push(foam);

    if (addCollider) {
      // Inset cylinder slightly relative to visual stack so grazing edges feels fair
      colliders.push({
        type: 'cylinder',
        x,
        z,
        r: Math.max(2.2, radius * 0.82),
        maxY: W.OCEAN_Y + height * 0.94
      });
    }
  }

  function addIsland(group, chunkFoams, x, z, radius, height, rng) {
    const geo = islandGeos[Math.floor(rng() * islandGeos.length)];
    const mesh = new THREE.Mesh(geo, rockMat);
    mesh.position.set(x, W.OCEAN_Y - 1.2, z);
    mesh.scale.set(radius, height + 1.2, radius * (0.9 + rng() * 0.3));
    mesh.rotation.y = rng() * Math.PI * 2;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);

    // Scenic pine grove on top of the plateau
    const treeCount = 2 + Math.floor(rng() * 4);
    for (let i = 0; i < treeCount; i++) {
      const ang = rng() * Math.PI * 2;
      const distR = rng() * radius * 0.46;
      const pine = createCoastalPine(0.95 + rng() * 0.9, Math.floor(rng() * 3));
      pine.position.set(
        x + Math.cos(ang) * distR,
        W.OCEAN_Y + height * (0.86 + rng() * 0.06),
        z + Math.sin(ang) * distR
      );
      pine.rotation.y = rng() * Math.PI * 2;
      group.add(pine);
    }

    const foam = createFoamMesh(radius * 1.22, radius * 1.18, rng() * Math.PI * 2);
    foam.position.x = x;
    foam.position.z = z;
    group.add(foam);
    chunkFoams.push(foam);
  }

  function addFlankingCliff(group, colliders, chunkFoams, side, innerEdgeX, z, depthZ, height, rng, addCollider = true) {
    const geo = cliffGeos[Math.floor(rng() * cliffGeos.length)];
    const widthX = 22 + rng() * 14;
    // Account for baseRadius (~1.3) + ridge/shelf displacement (~0.15) so inner rock face sits cleanly at innerEdgeX
    const centerX = side * (innerEdgeX + widthX * 1.18);
    const mesh = new THREE.Mesh(geo, rockMat);
    mesh.position.set(centerX, W.OCEAN_Y - 2.0, z);
    mesh.scale.set(widthX, height + 2.0, depthZ * 0.56);
    mesh.rotation.y = (rng() - 0.5) * 0.24 + (side < 0 ? 0 : Math.PI);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);

    // Add coastal pines along the cliff shoulder
    const pineCount = 2 + Math.floor(rng() * 3);
    for (let i = 0; i < pineCount; i++) {
      const pine = createCoastalPine(1.1 + rng() * 0.95, Math.floor(rng() * 3));
      pine.position.set(
        centerX + (rng() - 0.5) * widthX * 0.9,
        W.OCEAN_Y + height * (0.88 + rng() * 0.07),
        z + (rng() - 0.5) * depthZ * 0.52
      );
      pine.rotation.y = rng() * Math.PI * 2;
      group.add(pine);
    }

    // Subtle surf band hugging the cliff waterline
    const foam = createFoamMesh(widthX * 0.96, depthZ * 0.56, rng() * 0.25);
    foam.position.x = centerX;
    foam.position.z = z;
    group.add(foam);
    chunkFoams.push(foam);

    if (addCollider) {
      // Conservative outer wall collider matching the inner rock face
      const faceX = side * innerEdgeX;
      if (side < 0) {
        colliders.push({
          type: 'box',
          minX: faceX - 48,
          maxX: faceX - 1.5,
          minY: W.OCEAN_Y,
          maxY: W.OCEAN_Y + height,
          minZ: z - depthZ * 0.40,
          maxZ: z + depthZ * 0.40
        });
      } else {
        colliders.push({
          type: 'box',
          minX: faceX + 1.5,
          maxX: faceX + 48,
          minY: W.OCEAN_Y,
          maxY: W.OCEAN_Y + height,
          minZ: z - depthZ * 0.40,
          maxZ: z + depthZ * 0.40
        });
      }
    }
  }

  /**
   * Builds a sweeping sunlit coastal bridge high across the fjord (deck bottom ~Y=29.1,
   * far above flight altitude Y=16). Massive concrete piers clearly frame the flight gate!
   */
  function addCoastalBridge(group, colliders, chunkFoams, z, safeX, openingHalfW, style, rng) {
    const deckY = 30.8;
    const bridgeGroup = new THREE.Group();
    bridgeGroup.position.set(0, 0, z);

    // Main roadway deck and steel underside girder
    const deck = new THREE.Mesh(bridgeDeckGeo, bridgeConcreteMat);
    deck.position.y = deckY;
    deck.castShadow = true;
    deck.receiveShadow = true;
    bridgeGroup.add(deck);

    const girder = new THREE.Mesh(bridgeGirderGeo, bridgeSteelMat);
    girder.position.y = deckY - 1.75;
    girder.castShadow = true;
    bridgeGroup.add(girder);

    const railF = new THREE.Mesh(bridgeRailGeo, bridgeSteelMat);
    railF.position.set(0, deckY + 1.55, 6.4);
    const railB = new THREE.Mesh(bridgeRailGeo, bridgeSteelMat);
    railB.position.set(0, deckY + 1.55, -6.4);
    bridgeGroup.add(railF, railB);

    // Safety clearance collider for overhead deck
    colliders.push({
      type: 'box',
      minX: -120,
      maxX: 120,
      minY: deckY - 2.4,
      maxY: deckY + 3.0,
      minZ: z - 6.6,
      maxZ: z + 6.6
    });

    // Place framing main piers cleanly outside [safeX - openingHalfW, safeX + openingHalfW]
    const pierRadius = 4.2;
    const pierClearDist = openingHalfW + pierRadius + 2.2;
    const leftPierX = safeX - pierClearDist;
    const rightPierX = safeX + pierClearDist;
    const pierXs = [leftPierX, rightPierX];

    // Add outer support piers where there's room
    if (leftPierX - 28 > -82) pierXs.push(leftPierX - 28);
    if (rightPierX + 28 < 82) pierXs.push(rightPierX + 28);

    for (let i = 0; i < pierXs.length; i++) {
      const px = pierXs[i];
      if (px < -88 || px > 88) continue;

      const pier = new THREE.Mesh(bridgePierGeo, bridgeConcreteMat);
      pier.position.set(px, W.OCEAN_Y - 0.5, 0);
      pier.castShadow = true;
      pier.receiveShadow = true;
      bridgeGroup.add(pier);

      const footing = new THREE.Mesh(bridgeFootingGeo, bridgeWeatheredMat);
      footing.position.set(px, W.OCEAN_Y - 0.5, 0);
      footing.receiveShadow = true;
      bridgeGroup.add(footing);

      const cap = new THREE.Mesh(bridgePierCapGeo, bridgeWeatheredMat);
      cap.position.set(px, deckY - 2.6, 0);
      bridgeGroup.add(cap);

      // Subtle coastal aviation warning stripe band on framing piers at flight altitude
      if (i < 2) {
        const band = new THREE.Mesh(bridgeBandGeo, bridgeAccentMat);
        band.position.set(px, W.ALTITUDE, 0);
        bridgeGroup.add(band);
      }

      const foam = createFoamMesh(5.8, 5.8, rng() * Math.PI * 2);
      foam.position.set(px, W.OCEAN_Y + 0.14, z);
      group.add(foam);
      chunkFoams.push(foam);

      // Slightly inset pier collider so close under-bridge passes feel thrilling & fair
      colliders.push({
        type: 'cylinder',
        x: px,
        z,
        r: 3.4,
        maxY: deckY
      });
    }

    if (style === 0) {
      // Suspension towers above the two framing piers + sweeping main cables
      const towerTopY = deckY + 34;
      for (let i = 0; i < 2; i++) {
        const px = pierXs[i];
        const pF = new THREE.Mesh(bridgeTowerPylonGeo, bridgeConcreteMat);
        pF.position.set(px, deckY + 17, 5.4);
        const pB = new THREE.Mesh(bridgeTowerPylonGeo, bridgeConcreteMat);
        pB.position.set(px, deckY + 17, -5.4);
        pF.castShadow = true;
        pB.castShadow = true;
        bridgeGroup.add(pF, pB);

        const c1 = new THREE.Mesh(bridgeTowerCrossGeo, bridgeSteelMat);
        c1.position.set(px, deckY + 16, 0);
        c1.rotation.y = Math.PI / 2;
        const c2 = new THREE.Mesh(bridgeTowerCrossGeo, bridgeSteelMat);
        c2.position.set(px, deckY + 29, 0);
        c2.rotation.y = Math.PI / 2;
        bridgeGroup.add(c1, c2);
      }

      // Sweeping parabolic main suspension cables between the two framing towers
      const segs = 12;
      for (const zSide of [-5.4, 5.4]) {
        for (let s = 0; s < segs; s++) {
          const t0 = s / segs;
          const t1 = (s + 1) / segs;
          const x0 = lerp(leftPierX, rightPierX, t0);
          const x1 = lerp(leftPierX, rightPierX, t1);
          const y0 = deckY + 5.5 + (towerTopY - (deckY + 5.5)) * Math.pow(t0 * 2 - 1, 2);
          const y1 = deckY + 5.5 + (towerTopY - (deckY + 5.5)) * Math.pow(t1 * 2 - 1, 2);
          const dx = x1 - x0;
          const dy = y1 - y0;
          const len = Math.hypot(dx, dy);
          const seg = new THREE.Mesh(unitBoxGeo, bridgeSteelMat);
          seg.scale.set(len + 0.2, 0.55, 0.55);
          seg.position.set((x0 + x1) * 0.5, (y0 + y1) * 0.5, zSide);
          seg.rotation.z = Math.atan2(dy, dx);
          bridgeGroup.add(seg);

          // Vertical hanger cables every step
          if (s > 0) {
            const hLen = Math.max(0.5, y0 - deckY);
            const hanger = new THREE.Mesh(hangerGeo, bridgeSteelMat);
            hanger.scale.y = hLen;
            hanger.position.set(x0, deckY + hLen * 0.5, zSide);
            bridgeGroup.add(hanger);
          }
        }

        // Graceful outer backstay cables from each tower down to the far deck
        for (const dir of [-1, 1]) {
          const tx = dir < 0 ? leftPierX : rightPierX;
          const anchorX = tx + dir * 56;
          const bsSegs = 5;
          for (let s = 0; s < bsSegs; s++) {
            const t0 = s / bsSegs;
            const t1 = (s + 1) / bsSegs;
            const x0 = lerp(tx, anchorX, t0);
            const x1 = lerp(tx, anchorX, t1);
            const y0 = lerp(towerTopY, deckY + 1.5, Math.pow(t0, 0.85));
            const y1 = lerp(towerTopY, deckY + 1.5, Math.pow(t1, 0.85));
            const dx = x1 - x0;
            const dy = y1 - y0;
            const seg = new THREE.Mesh(unitBoxGeo, bridgeSteelMat);
            seg.scale.set(Math.hypot(dx, dy) + 0.2, 0.5, 0.5);
            seg.position.set((x0 + x1) * 0.5, (y0 + y1) * 0.5, zSide);
            seg.rotation.z = Math.atan2(dy, dx);
            bridgeGroup.add(seg);
          }
        }
      }
    } else {
      // Sweeping high steel arch bridge framing the center span above the deck
      const archRise = 21;
      const segs = 14;
      for (const zSide of [-5.2, 5.2]) {
        for (let s = 0; s < segs; s++) {
          const t0 = s / segs;
          const t1 = (s + 1) / segs;
          const x0 = lerp(leftPierX, rightPierX, t0);
          const x1 = lerp(leftPierX, rightPierX, t1);
          const y0 = deckY + archRise * (1 - Math.pow(t0 * 2 - 1, 2));
          const y1 = deckY + archRise * (1 - Math.pow(t1 * 2 - 1, 2));
          const dx = x1 - x0;
          const dy = y1 - y0;
          const len = Math.hypot(dx, dy);
          const rib = new THREE.Mesh(unitBoxGeo, bridgeSteelMat);
          rib.scale.set(len + 0.25, 1.05, 0.9);
          rib.position.set((x0 + x1) * 0.5, (y0 + y1) * 0.5, zSide);
          rib.rotation.z = Math.atan2(dy, dx);
          bridgeGroup.add(rib);

          if (s > 0 && s < segs && s % 2 === 0) {
            const hLen = Math.max(0.5, y0 - deckY);
            const strut = new THREE.Mesh(hangerGeo, bridgeConcreteMat);
            strut.scale.set(1.6, hLen, 1.6);
            strut.position.set(x0, deckY + hLen * 0.5, zSide);
            bridgeGroup.add(strut);
          }
        }
      }
    }

    group.add(bridgeGroup);
  }

  /**
   * Builds a sculpted natural rock gate row with guaranteed clear opening
   * centered at (gate.safeX, gate.z) with full width >= 2 * gate.halfWidth.
   */
  function addRockGate(group, colliders, chunkFoams, gate, corridorHalfW, rng, style = 'stacks') {
    const gapLeft = gate.safeX - gate.halfWidth;
    const gapRight = gate.safeX + gate.halfWidth;

    // Place framing rock pillar on each side (only if inside outer wall bounds and clear of safe ribbon)
    const leftMargin = 2.0;
    const leftRadius = clamp(4.8 + rng() * 3.0, 4.4, 7.6);
    const leftX = gapLeft - leftRadius - leftMargin;
    const leftZ = gate.z + (rng() - 0.5) * 4;
    if (leftX + leftRadius < gapLeft - 0.8 && leftX > -corridorHalfW - 4 && isClearOfSafeRibbon(leftX, leftZ, leftRadius * 0.86, 1.0)) {
      const h = style === 'canyon' ? 38 + rng() * 24 : 26 + rng() * 24;
      addSeaStack(group, colliders, chunkFoams, leftX, leftZ, leftRadius, h, rng, true);

      // Fill further left if there's a big gap before the outer cliff wall
      const extraLeftX = leftX - leftRadius - 7.5 - rng() * 4.5;
      if (extraLeftX > -corridorHalfW - 2) {
        const er = 4.6 + rng() * 3.2;
        const extraLeftZ = gate.z + (rng() - 0.5) * 8;
        if (isClearOfSafeRibbon(extraLeftX, extraLeftZ, er * 0.86, 1.2)) {
          addSeaStack(group, colliders, chunkFoams, extraLeftX, extraLeftZ, er, 22 + rng() * 22, rng, true);
        }
      }
    }

    const rightRadius = clamp(4.8 + rng() * 3.0, 4.4, 7.6);
    const rightX = gapRight + rightRadius + leftMargin;
    const rightZ = gate.z + (rng() - 0.5) * 4;
    if (rightX - rightRadius > gapRight + 0.8 && rightX < corridorHalfW + 4 && isClearOfSafeRibbon(rightX, rightZ, rightRadius * 0.86, 1.0)) {
      const h = style === 'canyon' ? 38 + rng() * 24 : 26 + rng() * 24;
      addSeaStack(group, colliders, chunkFoams, rightX, rightZ, rightRadius, h, rng, true);

      const extraRightX = rightX + rightRadius + 7.5 + rng() * 4.5;
      if (extraRightX < corridorHalfW + 2) {
        const er = 4.6 + rng() * 3.2;
        const extraRightZ = gate.z + (rng() - 0.5) * 8;
        if (isClearOfSafeRibbon(extraRightX, extraRightZ, er * 0.86, 1.2)) {
          addSeaStack(group, colliders, chunkFoams, extraRightX, extraRightZ, er, 22 + rng() * 22, rng, true);
        }
      }
    }
  }

  function buildChunk(chunkIndex) {
    const chunkLen = W.CHUNK_LENGTH;
    const zStart = -chunkIndex * chunkLen;
    const zEnd = -(chunkIndex + 1) * chunkLen;
    const zMid = (zStart + zEnd) * 0.5;
    const distMid = -zMid;

    const section = getSectionInfo(distMid);
    const rng = createRng(7331 + chunkIndex * 997 + Math.floor(routeRng() * 10000));

    const group = new THREE.Group();
    const colliders = [];
    const chunkFoams = [];

    // Determine corridor wall tightness based on biome
    const isCanyon = section.name === 'Canyon Narrows';
    const isOpenIntro = chunkIndex < 2; // First 320m: wide, airy sunlit coastal vista!
    const wallInnerBase = isCanyon ? 27.5 : isOpenIntro ? 58 : W.CORRIDOR_HALF_WIDTH + 3;

    // 1. Plan guaranteed-solvable gates INSIDE this chunk FIRST so flanking cliffs respect safe ribbon
    const gatesInChunk = [];
    if (isOpenIntro) {
      // Gentle welcoming centerline waypoint with huge clearance
      gatesInChunk.push({ gate: advanceSafeGate(zEnd + 20, wallInnerBase, 0, 6.0), type: 'none' });
    } else if (section.name === 'Open Coast') {
      // Gentle forgiving sea-stack slalom (1 gate per chunk)
      const g1 = advanceSafeGate(zStart - chunkLen * 0.52, wallInnerBase, 0, 2.2);
      gatesInChunk.push({ gate: g1, type: 'slalom' });
      const g2 = advanceSafeGate(zEnd + 16, wallInnerBase, 0, 2.0);
      gatesInChunk.push({ gate: g2, type: 'none' });
    } else if (section.name === 'Sea Stacks') {
      // 2 dramatic sculpted rock gates per chunk with crisp sunlit gaps
      const g1 = advanceSafeGate(zStart - chunkLen * 0.34, wallInnerBase, 0, 0.5);
      const g2 = advanceSafeGate(zStart - chunkLen * 0.80, wallInnerBase, 0, 0.0);
      gatesInChunk.push({ gate: g1, type: 'stacks' }, { gate: g2, type: 'stacks' });
    } else if (section.name === 'Coastal Bridges') {
      // Dramatic sweeping coastal bridge per chunk + optional flanking sea stack
      const g1 = advanceSafeGate(zStart - chunkLen * 0.48, wallInnerBase, 0, 1.4);
      gatesInChunk.push({ gate: g1, type: 'bridge', bridgeStyle: chunkIndex % 2 });
      const g2 = advanceSafeGate(zEnd + 18, wallInnerBase, 0, 1.2);
      gatesInChunk.push({ gate: g2, type: 'optional_stack' });
    } else {
      // Canyon Narrows: dramatic high fjord walls & alternating S-curve gates!
      const sideA = chunkIndex % 2 === 0 ? -1 : 1;
      const g1 = advanceSafeGate(zStart - chunkLen * 0.30, wallInnerBase + 1.5, sideA, -0.2);
      const g2 = advanceSafeGate(zStart - chunkLen * 0.66, wallInnerBase + 1.0, -sideA, -0.3);
      const g3 = advanceSafeGate(zStart - chunkLen * 0.94, wallInnerBase + 2.0, sideA * 0.5, 0.0);
      gatesInChunk.push({ gate: g1, type: 'canyon' }, { gate: g2, type: 'canyon' }, { gate: g3, type: 'none' });
    }

    // 2. Populate planned gates & obstacles
    for (let i = 0; i < gatesInChunk.length; i++) {
      const entry = gatesInChunk[i];
      if (!entry || !entry.type || entry.type === 'none') continue;

      if (entry.type === 'bridge') {
        addCoastalBridge(group, colliders, chunkFoams, entry.gate.z, entry.gate.safeX, entry.gate.halfWidth, entry.bridgeStyle, rng);
      } else if (entry.type === 'slalom') {
        // Single off-center hero sea stack with massive sunlit bypass on the safe side
        const placeLeft = entry.gate.safeX >= 0;
        const sr = 5.4 + rng() * 2.2;
        const sx = placeLeft
          ? entry.gate.safeX - entry.gate.halfWidth - sr - 2.0
          : entry.gate.safeX + entry.gate.halfWidth + sr + 2.0;
        if (Math.abs(sx) < wallInnerBase - 1 && isClearOfSafeRibbon(sx, entry.gate.z, sr * 0.85, 1.5)) {
          addSeaStack(group, colliders, chunkFoams, sx, entry.gate.z, sr, 24 + rng() * 22, rng, true);
        }
      } else if (entry.type === 'optional_stack') {
        // Occasional lone scenic stack away from the bridge line
        const placeLeft = entry.gate.safeX > 0;
        const sr = 4.5 + rng() * 2.0;
        const sx = placeLeft
          ? entry.gate.safeX - entry.gate.halfWidth - sr - 4.0
          : entry.gate.safeX + entry.gate.halfWidth + sr + 4.0;
        if (Math.abs(sx) < wallInnerBase - 2 && isClearOfSafeRibbon(sx, entry.gate.z, sr * 0.85, 2.0)) {
          addSeaStack(group, colliders, chunkFoams, sx, entry.gate.z, sr, 22 + rng() * 20, rng, true);
        }
      } else if (entry.type === 'stacks') {
        addRockGate(group, colliders, chunkFoams, entry.gate, wallInnerBase, rng, 'stacks');
      } else if (entry.type === 'canyon') {
        addRockGate(group, colliders, chunkFoams, entry.gate, wallInnerBase + 1.5, rng, 'canyon');
      }
    }

    // 3. Extra scenic mid-channel sea stacks (only if strictly clear of safe ribbon!)
    if (!isOpenIntro && (section.name === 'Sea Stacks' || section.name === 'Open Coast')) {
      const extraCount = section.name === 'Sea Stacks' ? 2 : 1;
      for (let i = 0; i < extraCount; i++) {
        const z = zStart - 24 - rng() * (chunkLen - 48);
        const side = rng() > 0.5 ? 1 : -1;
        const sr = 3.8 + rng() * 2.8;
        const x = side * (16 + rng() * 20);
        if (isClearOfSafeRibbon(x, z, sr * 0.9, 2.4)) {
          addSeaStack(group, colliders, chunkFoams, x, z, sr, 18 + rng() * 24, rng, true);
        }
      }
    }

    // 4. Flanking sculpted coastal cliff walls (checked across 3 Z points so curves never pinch!)
    const wallCount = isCanyon ? 4 : 3;
    const stepZ = chunkLen / wallCount;
    for (const side of [-1, 1]) {
      for (let w = 0; w < wallCount; w++) {
        const wz = zStart - (w + 0.5) * stepZ + (rng() - 0.5) * 12;
        const depthZ = stepZ * (1.15 + rng() * 0.35);
        let edgeX = wallInnerBase + (rng() - 0.3) * 10;

        // Hard safety push across the full cliff Z span so S-curves never encroach on safe ribbon
        const halfCheckZ = depthZ * 0.38;
        for (const sz of [wz - halfCheckZ, wz, wz + halfCheckZ]) {
          const rib = sampleSafeRibbon(sz);
          const minRequiredEdge = side < 0
            ? -(rib.x - rib.halfWidth - 3.5)
            : (rib.x + rib.halfWidth + 3.5);
          edgeX = Math.max(edgeX, minRequiredEdge);
        }
        edgeX = Math.max(edgeX, 24);

        const cliffHeight = isCanyon
          ? 58 + rng() * 44
          : isOpenIntro
            ? 22 + rng() * 22
            : 36 + rng() * 34;
        addFlankingCliff(group, colliders, chunkFoams, side, edgeX, wz, depthZ, cliffHeight, rng, !isOpenIntro || edgeX < 48);
      }
    }

    // 5. Distant scenic coastal islands & outer vista stacks for rich parallax depth
    const islandCount = isOpenIntro ? 4 : 3;
    for (let i = 0; i < islandCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const ix = side * (62 + rng() * 98);
      const iz = zStart - rng() * chunkLen;
      const ir = 12 + rng() * 20;
      const ih = 22 + rng() * 46;
      addIsland(group, chunkFoams, ix, iz, ir, ih, rng);
    }

    // Decorative off-corridor foreground sea stacks during intro (strictly outside steering bounds)
    if (isOpenIntro) {
      for (const side of [-1, 1]) {
        const sr = 4.8 + rng() * 2.5;
        const sx = side * (W.JET_MAX_X + sr + 7.0 + rng() * 10);
        const sz = zStart - 35 - rng() * 90;
        addSeaStack(group, colliders, chunkFoams, sx, sz, sr, 22 + rng() * 20, rng, true);
      }
    }

    worldGroup.add(group);
    return { index: chunkIndex, zStart, zEnd, group, colliders, foams: chunkFoams };
  }

  function removeChunk(chunk) {
    worldGroup.remove(chunk.group);
    // All geometries and materials in chunks are shared from our archetype pool,
    // so removing the group cleans up scene graph references cleanly with zero GPU churn.
  }

  function ensureChunksAround(jetZ) {
    const currentChunk = Math.max(0, Math.floor(Math.max(0, -jetZ) / W.CHUNK_LENGTH));
    const minChunk = Math.max(0, currentChunk - W.CHUNKS_BEHIND);
    const maxChunk = currentChunk + W.VISIBLE_CHUNKS_AHEAD;

    // Recycle chunks behind camera
    for (const [idx, chunk] of activeChunks) {
      if (idx < minChunk) {
        removeChunk(chunk);
        activeChunks.delete(idx);
      }
    }

    // Build any missing chunks sequentially ahead so the safe ribbon stays strictly continuous
    while (nextChunkToBuild <= maxChunk) {
      const built = buildChunk(nextChunkToBuild);
      activeChunks.set(nextChunkToBuild, built);
      nextChunkToBuild++;
    }

    // Trim old waypoints far behind the camera
    const pruneZ = -(minChunk - 1) * W.CHUNK_LENGTH + 80;
    while (safeWaypoints.length > 4 && safeWaypoints[1].z > pruneZ) {
      safeWaypoints.shift();
    }
  }

  // Initialize starting vista immediately
  resetPlanner();
  ensureChunksAround(0);

  // =========================================================================
  // 8. FAST COLLISION CHECK (sphere vs chunk primitive cylinders & boxes)
  // =========================================================================
  function checkCollision(jetColliders) {
    if (!jetColliders || jetColliders.length === 0) return null;

    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < jetColliders.length; i++) {
      const s = jetColliders[i];
      if (s.y - s.r <= W.OCEAN_Y) {
        return { type: 'ocean', x: s.x, y: W.OCEAN_Y, z: s.z };
      }
      if (s.z - s.r < minZ) minZ = s.z - s.r;
      if (s.z + s.r > maxZ) maxZ = s.z + s.r;
    }

    const cStart = Math.max(0, Math.floor(Math.max(0, -maxZ) / W.CHUNK_LENGTH));
    const cEnd = Math.max(0, Math.floor(Math.max(0, -minZ) / W.CHUNK_LENGTH));

    for (let ci = cStart; ci <= cEnd; ci++) {
      const chunk = activeChunks.get(ci);
      if (!chunk) continue;
      const cols = chunk.colliders;
      for (let k = 0; k < cols.length; k++) {
        const c = cols[k];
        if (c.type === 'cylinder') {
          for (let i = 0; i < jetColliders.length; i++) {
            const s = jetColliders[i];
            if (s.y - s.r > c.maxY) continue;
            const dx = s.x - c.x;
            const dz = s.z - c.z;
            const hitR = c.r + s.r;
            if (dx * dx + dz * dz <= hitR * hitR) {
              return { type: 'rock', x: s.x, y: s.y, z: s.z };
            }
          }
        } else if (c.type === 'box') {
          for (let i = 0; i < jetColliders.length; i++) {
            const s = jetColliders[i];
            const cx = clamp(s.x, c.minX, c.maxX);
            const cy = clamp(s.y, c.minY, c.maxY);
            const cz = clamp(s.z, c.minZ, c.maxZ);
            const dx = s.x - cx;
            const dy = s.y - cy;
            const dz = s.z - cz;
            if (dx * dx + dy * dy + dz * dz <= s.r * s.r) {
              return { type: 'cliff', x: s.x, y: s.y, z: s.z };
            }
          }
        }
      }
    }
    return null;
  }

  // =========================================================================
  // 9. UPDATE / RESET / DISPOSE
  // =========================================================================
  let lastChunkIndex = 0;
  let internalTime = 0;

  function update(dt, jetZ = 0, jetX = 0, speedFactor = 1, time = null) {
    const t = time !== null ? time : (internalTime += dt);

    skyUniforms.uTime.value = t;
    oceanUniforms.uTime.value = t;

    // Follow jet softly with sky & ocean (world-space UVs prevent any sliding)
    skyMesh.position.set(jetX * 0.12, 0, jetZ);
    oceanMesh.position.set(jetX * 0.4, W.OCEAN_Y, jetZ - 760);

    // Keep shadow frustum tightly centered ahead of the jet for crisp mobile shadows
    const targetZ = jetZ - 46;
    const targetX = jetX * 0.28;
    sunLight.target.position.set(targetX, 0, targetZ);
    sunLight.position.set(
      targetX + sunDir.x * 140,
      sunDir.y * 140,
      targetZ + sunDir.z * 140
    );

    // Subtle pulsing breath on surf foam rings
    const pulse = 0.38 + 0.08 * Math.sin(t * 2.1);
    foamMat.opacity = pulse;

    // Update subtle outer wind streaks
    const windDrift = W.FORWARD_SPEED * speedFactor * dt * 0.45;
    for (let i = 0; i < windItems.length; i++) {
      const w = windItems[i];
      w.z += windDrift * w.speedMul;
      if (w.z > jetZ + 28) {
        w.z = jetZ - 190 - Math.random() * 120;
        w.x = w.side * (22 + Math.random() * 28);
        w.y = 6 + Math.random() * 22;
      }
      w.mesh.position.set(w.x, w.y, w.z);
    }

    // Recycle & spawn chunks ahead when jet crosses chunk threshold
    const currentChunk = Math.max(0, Math.floor(Math.max(0, -jetZ) / W.CHUNK_LENGTH));
    if (currentChunk !== lastChunkIndex || activeChunks.size === 0) {
      lastChunkIndex = currentChunk;
      ensureChunksAround(jetZ);
    }
  }

  function reset() {
    for (const chunk of activeChunks.values()) {
      removeChunk(chunk);
    }
    activeChunks.clear();
    lastChunkIndex = 0;
    internalTime = 0;

    resetPlanner();
    ensureChunksAround(0);

    // Re-seed wind streaks around spawn
    for (let i = 0; i < windItems.length; i++) {
      const w = windItems[i];
      w.z = -((i / WIND_COUNT) * 280);
      w.mesh.position.set(w.x, w.y, w.z);
    }

    skyMesh.position.set(0, 0, 0);
    oceanMesh.position.set(0, W.OCEAN_Y, -760);
    sunLight.target.position.set(0, 0, -46);
    sunLight.position.set(sunDir.x * 140, sunDir.y * 140, -46 + sunDir.z * 140);
  }

  function getSunDirection() {
    return sunDir.clone();
  }

  function dispose() {
    for (const chunk of activeChunks.values()) {
      removeChunk(chunk);
    }
    activeChunks.clear();
    scene.remove(worldGroup, skyMesh, oceanMesh, windGroup, hemiLight, sunLight, sunLight.target, fillLight);

    if (foamRingCanvas) {
      foamRingCanvas.dispose();
    }
    for (let i = 0; i < ownedGeometries.length; i++) {
      ownedGeometries[i].dispose();
    }
    for (let i = 0; i < ownedMaterials.length; i++) {
      ownedMaterials[i].dispose();
    }
  }

  return {
    update,
    reset,
    checkCollision,
    getSafeXAt,
    getSectionInfo,
    getSunDirection,
    dispose
  };
}
