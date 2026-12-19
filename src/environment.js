/**
 * High-performance stylized tropical archipelago environment for AERO COAST v3.
 * Pure native Three.js + custom GLSL ShaderMaterials + InstancedMesh.
 * Zero `three/tsl` or `three/webgpu` imports.
 *
 * Draw-call budget (18 total, max):
 *   1  Sky dome (royal-azure zenith -> luminous sky blue -> aqua-cream horizon + sun disc/Mie halo)
 *   4  Painterly towering cumulus cloud banks (cloudBankTexA / cloudBankTexB)
 *   1  Merged diagonal top-right volumetric sunbeams (4 feathered radiating planes, zero quad edges)
 *   2  Distant twin-peak volcanic island arcs (volcanoBackdropTex)
 *   1  World-XZ snapped crystal sapphire-to-turquoise rolling ocean grid
 *   1  Far horizon ocean skirt disk
 *   2  Sculpted layered cliff headlands & sea stacks (InstancedMesh, GLSL height+slope splat shader)
 *   1  Curved golden sandy pocket beaches (InstancedMesh)
 *   1  Wave-hugging glowing turquoise shallow reef halos + breaking surf rings (InstancedMesh)
 *   1  Nearshore angular coastal boulders (InstancedMesh, shared cliff splat shader)
 *   1  Leaning curved tropical palm trunks (InstancedMesh)
 *   1  Feathery arched palm frond crowns (InstancedMesh, palmFrondMap alphaTest)
 *   1  Peripheral 900 m/s supersonic slipstream speed streaks (InstancedMesh)
 */
import { BIOMES, getBiomeBlendState, lerpBiome } from './biomes.js';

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

function hash2i(a, b) {
  let h = Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263);
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function clampNum(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function createFallbackTexture(THREE, r, g, b, a = 255, srgb = false) {
  const data = new Uint8Array([
    r, g, b, a, r, g, b, a,
    r, g, b, a, r, g, b, a
  ]);
  const tex = new THREE.DataTexture(data, 2, 2);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

// Shared GLSL wave model so ocean mesh & shallow reef/surf halos lock together seamlessly.
const SHARED_WAVE_GLSL = /* glsl */ `
const vec2 WAVE_D1 = vec2(0.84, 0.54);
const vec2 WAVE_D2 = vec2(-0.56, 0.83);
const vec2 WAVE_D3 = vec2(0.32, -0.95);
const vec2 WAVE_D4 = vec2(-0.91, -0.41);

float evalWaveHeight(vec2 xz, float tScaled, float waveH) {
  float p1 = dot(xz, WAVE_D1) * 0.032 + tScaled * 1.22;
  float p2 = dot(xz, WAVE_D2) * 0.058 + tScaled * 1.62;
  float p3 = dot(xz, WAVE_D3) * 0.104 + tScaled * 2.15;
  float p4 = dot(xz, WAVE_D4) * 0.162 + tScaled * 2.75;

  float w1 = sin(p1) * 0.50 + sin(p1 * 2.0 - 0.55) * 0.11;
  float w2 = sin(p2) * 0.28 + sin(p2 * 2.0 - 0.45) * 0.07;
  float w3 = sin(p3) * 0.15;
  float w4 = sin(p4) * 0.08;
  return (w1 + w2 + w3 + w4) * waveH;
}

vec2 evalWaveSlope(vec2 xz, float tScaled, float waveH) {
  float p1 = dot(xz, WAVE_D1) * 0.032 + tScaled * 1.22;
  float p2 = dot(xz, WAVE_D2) * 0.058 + tScaled * 1.62;
  float p3 = dot(xz, WAVE_D3) * 0.104 + tScaled * 2.15;
  float p4 = dot(xz, WAVE_D4) * 0.162 + tScaled * 2.75;

  float c1 = cos(p1) * 0.0160 + cos(p1 * 2.0 - 0.55) * 0.0070;
  float c2 = cos(p2) * 0.0162 + cos(p2 * 2.0 - 0.45) * 0.0081;
  float c3 = cos(p3) * 0.0156;
  float c4 = cos(p4) * 0.0130;

  return (WAVE_D1 * c1 + WAVE_D2 * c2 + WAVE_D3 * c3 + WAVE_D4 * c4) * waveH;
}
`;

// Fast exact normal transform for rotation * non-uniform scale matrices.
const TRANSFORM_NORMAL_GLSL = /* glsl */ `
vec3 transformNormalSafe(mat3 m, vec3 n) {
  vec3 c0 = m[0];
  vec3 c1 = m[1];
  vec3 c2 = m[2];
  float l0 = max(dot(c0, c0), 1e-6);
  float l1 = max(dot(c1, c1), 1e-6);
  float l2 = max(dot(c2, c2), 1e-6);
  return normalize(c0 * (n.x / l0) + c1 * (n.y / l1) + c2 * (n.z / l2));
}
`;

// ---------------------------------------------------------------------------
// 1. Sky Dome ShaderMaterial
// ---------------------------------------------------------------------------
function buildSkyMaterial(THREE) {
  const uniforms = {
    uTime: { value: 0 },
    uSkyZenith: { value: new THREE.Color(0x064ec2) },
    uSkyMid: { value: new THREE.Color(0x2588eb) },
    uSkyHorizon: { value: new THREE.Color(0xaee3fc) },
    uCloudColor: { value: new THREE.Color(0xffffff) },
    uSunDir: { value: new THREE.Vector3(0.68, 0.56, -0.47).normalize() },
    uSunColor: { value: new THREE.Color(0xfff8df) },
    uSunGlow: { value: new THREE.Color(0xffe49e) },
    uSunDiscSize: { value: 0.028 },
    uAuroraStrength: { value: 0.0 },
    uStarStrength: { value: 0.0 }
  };

  const material = new THREE.ShaderMaterial({
    name: 'sky_dome_mat',
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSkyZenith;
      uniform vec3 uSkyMid;
      uniform vec3 uSkyHorizon;
      uniform vec3 uCloudColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSunGlow;
      uniform float uSunDiscSize;
      uniform float uAuroraStrength;
      uniform float uStarStrength;

      varying vec3 vDir;

      void main() {
        vec3 dir = normalize(vDir);
        vec3 L = normalize(uSunDir);
        float elev = clamp(dir.y, -0.18, 1.0);
        float posElev = max(elev, 0.0);

        // Bright royal-azure zenith -> luminous sky blue -> aqua-cream horizon haze
        float lowerMix = pow(max(clamp(posElev * 3.15, 0.0, 1.0), 0.0001), 0.60);
        float upperMix = pow(max(clamp((posElev - 0.14) * 1.26, 0.0, 1.0), 0.0001), 0.80);
        vec3 col = mix(uSkyHorizon, uSkyMid, lowerMix);
        col = mix(col, uSkyZenith, upperMix);

        // Luminous horizon rim haze for seamless ocean merge
        float horizonRim = exp(-abs(elev) * 10.5) * 0.30;
        col += uSkyHorizon * horizonRim;

        // Top-right golden-white sun disc + soft Mie scattering halo
        float sunDot = max(dot(dir, L), 0.0001);
        float mieWide = pow(sunDot, 4.2) * 0.44;
        float mieTight = pow(sunDot, 28.0) * 0.85;
        float discInner = 1.0 - uSunDiscSize * 0.68;
        float discOuter = 1.0 - uSunDiscSize * 0.08;
        float sunDisc = smoothstep(discInner, discOuter, sunDot);
        col += uSunGlow * mieWide + uSunColor * mieTight + uSunColor * sunDisc * 2.6;

        // Delicate high-altitude cirrus wisps keeping upper-center blue clear
        float planeY = max(posElev + 0.24, 0.15);
        vec2 cUv1 = (dir.xz / planeY) * 0.72 + vec2(uTime * 0.007, -uTime * 0.004);
        vec2 cUv2 = (dir.xz / planeY) * 1.85 + vec2(-uTime * 0.005, uTime * 0.008);
        float w1 = sin(cUv1.x * 1.9 + sin(cUv1.y * 1.4)) * 0.5 + 0.5;
        float w2 = cos(cUv2.x * 2.3 - cUv2.y * 2.0) * 0.5 + 0.5;
        float wisp = smoothstep(0.64, 0.93, w1 * 0.62 + w2 * 0.38)
          * smoothstep(0.10, 0.30, posElev)
          * (1.0 - smoothstep(0.72, 0.98, posElev))
          * 0.22;
        col = mix(col, uCloudColor, wisp);

        // Optional stars for dusk / glacier biomes
        if (uStarStrength > 0.005) {
          vec3 sGrid = dir * 128.0;
          vec3 cell = floor(sGrid);
          vec3 fLocal = fract(sGrid) - 0.5;
          float h1 = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
          float h2 = fract(sin(dot(cell, vec3(39.346, 11.135, 83.155))) * 21345.1234);
          float dStar = length(fLocal - (vec3(h1, h2, h1) - 0.5) * 0.45);
          float pin = 1.0 - smoothstep(0.025, 0.14, dStar);
          float keep = smoothstep(0.93, 0.955, h1);
          col += vec3(0.92, 0.96, 1.0) * pin * keep * uStarStrength * smoothstep(0.08, 0.34, posElev) * 1.8;
        }

        // Optional aurora ribbons for azure_glacier_strait
        if (uAuroraStrength > 0.005) {
          float auFade = uAuroraStrength
            * smoothstep(0.08, 0.26, posElev)
            * (1.0 - smoothstep(0.55, 0.92, posElev));
          float az = dir.x * 3.2 + dir.z * 1.1;
          float waveA = sin(az * 1.8 + uTime * 0.22) * 0.22;
          float bandA = exp(-abs(posElev - 0.34 - waveA * 0.16) * 16.0);
          float rays = sin(az * 16.0 + uTime * 0.55) * 0.32 + 0.68;
          col += vec3(0.18, 0.94, 0.85) * bandA * rays * auFade * 0.52;
        }

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });

  return { material, uniforms };
}

// ---------------------------------------------------------------------------
// 2. Painterly Cumulus Cloud Bank ShaderMaterial
// ---------------------------------------------------------------------------
function buildCloudBankMaterial(THREE, tex, flipX, sharedCloudUniforms, opacity = 0.96) {
  const uniforms = {
    uMap: { value: tex },
    uFlipX: { value: flipX ? 1.0 : 0.0 },
    uOpacity: { value: opacity },
    uCloudColor: sharedCloudUniforms.uCloudColor,
    uCloudShadow: sharedCloudUniforms.uCloudShadow,
    uSkyHorizon: sharedCloudUniforms.uSkyHorizon,
    uSunGlow: sharedCloudUniforms.uSunGlow
  };

  const material = new THREE.ShaderMaterial({
    name: 'cloud_bank_mat',
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uFlipX;
      uniform float uOpacity;
      uniform vec3 uCloudColor;
      uniform vec3 uCloudShadow;
      uniform vec3 uSkyHorizon;
      uniform vec3 uSunGlow;

      varying vec2 vUv;

      void main() {
        vec2 sampleUv = vec2(mix(vUv.x, 1.0 - vUv.x, uFlipX), vUv.y);
        vec4 tex = texture2D(uMap, sampleUv);
        if (tex.a < 0.015) discard;

        // Preserve painterly cauliflower shading while tinting smoothly per biome
        float lum = dot(tex.rgb, vec3(0.299, 0.587, 0.114));
        float lit = smoothstep(0.32, 0.88, lum);
        vec3 biomeTinted = mix(uCloudShadow, uCloudColor, lit);
        vec3 col = mix(tex.rgb * uCloudColor, biomeTinted, 0.42);

        // Soft sunlit warm rim kiss on top crowns
        float topRim = smoothstep(0.56, 0.94, vUv.y) * smoothstep(0.60, 0.95, lum);
        col += uSunGlow * topRim * 0.14;

        // Seamless aqua-cream mist dissolving the cloud base into the horizon
        float baseMist = 1.0 - smoothstep(0.05, 0.34, vUv.y);
        col = mix(col, uSkyHorizon, baseMist * 0.58);

        float alpha = tex.a * uOpacity * smoothstep(0.02, 0.18, vUv.y);
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });

  return material;
}

// ---------------------------------------------------------------------------
// 3. Top-Right Diagonal Volumetric Sunbeams (1 merged mesh of 4 planes)
// ---------------------------------------------------------------------------
function buildSunbeamGeometry(THREE) {
  const configs = [
    { x: -160, y: 120, z: 0, w: 460, h: 1750, rotZ: -0.58, phase: 0.2, gain: 0.82 },
    { x: 140, y: 190, z: -90, w: 620, h: 1920, rotZ: -0.52, phase: 1.7, gain: 1.0 },
    { x: 420, y: 240, z: -150, w: 500, h: 1840, rotZ: -0.45, phase: 3.1, gain: 0.78 },
    { x: 640, y: 200, z: -200, w: 380, h: 1680, rotZ: -0.39, phase: 4.5, gain: 0.62 }
  ];

  const pos = [];
  const uv = [];
  const beam = [];
  const idx = [];

  let vOffset = 0;
  for (let i = 0; i < configs.length; i++) {
    const c = configs[i];
    const hw = c.w * 0.5;
    const hh = c.h * 0.5;
    const cs = Math.cos(c.rotZ);
    const sn = Math.sin(c.rotZ);

    const corners = [
      [-hw, -hh, 0, 0],
      [hw, -hh, 1, 0],
      [-hw, hh, 0, 1],
      [hw, hh, 1, 1]
    ];

    for (let k = 0; k < 4; k++) {
      const lx = corners[k][0];
      const ly = corners[k][1];
      pos.push(
        c.x + lx * cs - ly * sn,
        c.y + lx * sn + ly * cs,
        c.z
      );
      uv.push(corners[k][2], corners[k][3]);
      beam.push(c.phase, c.gain);
    }

    idx.push(vOffset, vOffset + 1, vOffset + 2, vOffset + 1, vOffset + 3, vOffset + 2);
    vOffset += 4;
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geom.setAttribute('aBeam', new THREE.Float32BufferAttribute(beam, 2));
  geom.setIndex(idx);
  return geom;
}

function buildSunbeamMaterial(THREE) {
  const uniforms = {
    uTime: { value: 0 },
    uColor: { value: new THREE.Color(0xfff1c2) },
    uStrength: { value: 0.24 }
  };

  const material = new THREE.ShaderMaterial({
    name: 'sunbeam_mat',
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false,
    vertexShader: /* glsl */ `
      attribute vec2 aBeam;
      varying vec2 vUv;
      varying vec2 vBeam;
      void main() {
        vUv = uv;
        vBeam = aBeam;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uStrength;
      varying vec2 vUv;
      varying vec2 vBeam;

      void main() {
        // Strict smooth bell falloff -> zero visible rectangular edges
        float across = pow(max(sin(vUv.x * 3.14159265), 0.0), 2.55);
        float along = smoothstep(0.0, 0.24, vUv.y) * pow(max(1.0 - vUv.y, 0.0), 1.45);
        float subRays = 0.78
          + 0.14 * sin(vUv.x * 16.0 + uTime * 0.35 + vBeam.x)
          + 0.08 * cos(vUv.x * 29.0 - uTime * 0.24 + vBeam.x * 1.4);
        float alpha = clamp(across * along * subRays * vBeam.y * uStrength, 0.0, 0.55);
        gl_FragColor = vec4(uColor * alpha, alpha);
        #include <colorspace_fragment>
      }
    `
  });

  return { material, uniforms };
}

// ---------------------------------------------------------------------------
// 4. Distant Twin-Peak Volcanic Island Arcs (2 draw calls, volcanoBackdropTex)
// ---------------------------------------------------------------------------
function buildCurvedBackdropGeometry(THREE, width, height, arcDepth, segX = 14) {
  const geom = new THREE.PlaneGeometry(width, height, segX, 1);
  const p = geom.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const nx = x / (width * 0.5);
    // Gentle concave arc curving toward the viewer
    p.setZ(i, nx * nx * arcDepth);
  }
  geom.computeVertexNormals();
  return geom;
}

function buildVolcanoBackdropMaterial(THREE, tex, flipX, hazeBoost, sharedUniforms) {
  const uniforms = {
    uMap: { value: tex },
    uFlipX: { value: flipX ? 1.0 : 0.0 },
    uHazeBoost: { value: hazeBoost },
    uMountainFar: sharedUniforms.uMountainFar,
    uSkyHorizon: sharedUniforms.uSkyHorizon,
    uFogColor: sharedUniforms.uFogColor
  };

  return new THREE.ShaderMaterial({
    name: 'volcano_backdrop_mat',
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uFlipX;
      uniform float uHazeBoost;
      uniform vec3 uMountainFar;
      uniform vec3 uSkyHorizon;
      uniform vec3 uFogColor;
      varying vec2 vUv;

      void main() {
        vec2 sampleUv = vec2(mix(vUv.x, 1.0 - vUv.x, uFlipX), vUv.y);
        vec4 tex = texture2D(uMap, sampleUv);
        if (tex.a < 0.015) discard;

        // Blend painted volcanic peaks with active biome atmospheric palette
        float peakHeight = clamp(vUv.y, 0.0, 1.0);
        vec3 baseTint = mix(uSkyHorizon, uMountainFar, smoothstep(0.08, 0.65, peakHeight));
        vec3 col = mix(tex.rgb, tex.rgb * uMountainFar * 1.45, 0.34);
        col = mix(col, baseTint, (1.0 - peakHeight) * 0.48 + uHazeBoost);

        // Soft shoreline mist fade so distant volcano emerges organically from the ocean
        float bottomFade = smoothstep(0.01, 0.14, vUv.y);
        vec3 hazeCol = mix(uFogColor, uSkyHorizon, 0.45);
        col = mix(hazeCol, col, 0.48 + 0.52 * bottomFade);
        float alpha = tex.a * (1.0 - uHazeBoost * 0.42);

        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
}

// ---------------------------------------------------------------------------
// 5. Crystal Sapphire-to-Turquoise Animated Ocean + Horizon Skirt
// ---------------------------------------------------------------------------
function buildOceanMaterial(THREE, textures, fallbackNormal, fallbackFoam) {
  const uniforms = {
    uTime: { value: 0 },
    uWaveHeight: { value: 1.55 },
    uWaveSpeed: { value: 1.35 },
    uWaterDeep: { value: new THREE.Color(0x013470) },
    uWaterMid: { value: new THREE.Color(0x035ea8) },
    uWaterShallow: { value: new THREE.Color(0x07c4d6) },
    uWaterHighlight: { value: new THREE.Color(0x16dce8) },
    uWaterFoam: { value: new THREE.Color(0xffffff) },
    uWaterGlint: { value: new THREE.Color(0xfff2c7) },
    uSkyHorizon: { value: new THREE.Color(0xaee3fc) },
    uSkyZenith: { value: new THREE.Color(0x064ec2) },
    uSunDir: { value: new THREE.Vector3(0.68, 0.56, -0.47).normalize() },
    uSunColor: { value: new THREE.Color(0xfff8df) },
    uSunGlow: { value: new THREE.Color(0xffe49e) },
    uFogColor: { value: new THREE.Color(0x7ec8f2) },
    uFogNear: { value: 1050 },
    uFogFar: { value: 2850 },
    uFresnelPower: { value: 3.1 },
    uWaterRoughness: { value: 0.12 },
    uOceanOffset: { value: new THREE.Vector2(0, 0) },
    uWaterNormal: { value: textures.waterNormal || fallbackNormal },
    uFoamMap: { value: textures.foamMap || fallbackFoam }
  };

  const material = new THREE.ShaderMaterial({
    name: 'ocean_mat',
    uniforms,
    depthWrite: true,
    fog: false,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uWaveHeight;
      uniform float uWaveSpeed;
      uniform vec2 uOceanOffset;

      varying vec3 vWorldPos;
      varying float vCrest;

      ${SHARED_WAVE_GLSL}

      void main() {
        vec2 wxz = position.xz + uOceanOffset;
        float tScaled = uTime * uWaveSpeed;
        float distVert = length(wxz - cameraPosition.xz);
        float waveAtten = 1.0 - smoothstep(900.0, 2400.0, distVert);

        float dispY = evalWaveHeight(wxz, tScaled, uWaveHeight) * waveAtten;
        float chopX = sin(dot(wxz, WAVE_D1) * 0.032 + tScaled * 1.22) * uWaveHeight * 0.42 * waveAtten;
        float chopZ = sin(dot(wxz, WAVE_D2) * 0.058 + tScaled * 1.62) * uWaveHeight * 0.34 * waveAtten;

        vec3 displaced = vec3(position.x + chopX, position.y + dispY, position.z + chopZ);
        vWorldPos = vec3(wxz.x + chopX, dispY, wxz.y + chopZ);
        vCrest = dispY;

        gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uWaveHeight;
      uniform float uWaveSpeed;
      uniform vec3 uWaterDeep;
      uniform vec3 uWaterMid;
      uniform vec3 uWaterShallow;
      uniform vec3 uWaterHighlight;
      uniform vec3 uWaterFoam;
      uniform vec3 uWaterGlint;
      uniform vec3 uSkyHorizon;
      uniform vec3 uSkyZenith;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSunGlow;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      uniform float uFresnelPower;
      uniform float uWaterRoughness;
      uniform sampler2D uWaterNormal;
      uniform sampler2D uFoamMap;

      varying vec3 vWorldPos;
      varying float vCrest;

      ${SHARED_WAVE_GLSL}

      void main() {
        vec2 wxz = vWorldPos.xz;
        float tScaled = uTime * uWaveSpeed;

        vec3 viewVec = cameraPosition - vWorldPos;
        float dist = length(viewVec);
        vec3 V = normalize(viewVec);
        vec3 L = normalize(uSunDir);

        float detailFade = 1.0 - smoothstep(520.0, 2150.0, dist);
        float microFade = 1.0 - smoothstep(160.0, 980.0, dist);

        vec2 baseSlope = evalWaveSlope(wxz, tScaled, uWaveHeight) * 1.24;

        // 3 counter-rotating ripple layers (fast & razor sharp)
        vec2 uvA = wxz * 0.0095 + vec2(tScaled * 0.020, tScaled * 0.013);
        vec2 uvB = vec2(wxz.x * 0.80 - wxz.y * 0.60, wxz.x * 0.60 + wxz.y * 0.80) * 0.019
          + vec2(-tScaled * 0.025, tScaled * 0.020);
        vec2 uvC = vec2(wxz.x * -0.62 - wxz.y * 0.78, wxz.x * 0.78 - wxz.y * 0.62) * 0.042
          + vec2(tScaled * 0.036, -tScaled * 0.030);

        vec2 nA = texture2D(uWaterNormal, uvA).rg * 2.0 - 1.0;
        vec2 nB = texture2D(uWaterNormal, uvB).rg * 2.0 - 1.0;
        vec2 nC = texture2D(uWaterNormal, uvC).rg * 2.0 - 1.0;

        vec2 rippleXY = nA * 0.42 + nB * 0.34 * detailFade + nC * 0.24 * microFade;
        float chopAmp = 0.28 + uWaterRoughness * 0.72;
        vec3 N = normalize(vec3(-baseSlope.x + rippleXY.x * chopAmp, 1.0, -baseSlope.y + rippleXY.y * chopAmp));

        // Schlick Fresnel (kept restrained so sapphire-cobalt wave bodies stay bold!)
        float NdotV = clamp(dot(N, V), 0.0, 1.0);
        float f0 = 0.032;
        float fresnel = f0 + (1.0 - f0) * pow(max(1.0 - NdotV, 0.0001), uFresnelPower);

        // Deep crystal sapphire troughs -> vibrant cobalt faces -> glowing turquoise crest scatter
        float crestNorm = clamp((vCrest / max(uWaveHeight, 0.25)) * 0.56 + 0.42, 0.0, 1.0);
        float crestSafe = max(crestNorm, 0.0001);
        vec3 bodyBase = mix(uWaterDeep, uWaterMid, pow(crestSafe, 1.38) * 0.88);

        float backLight = pow(max(dot(V, -L), 0.0001), 2.6);
        float sunThrough = pow(crestSafe, 2.4)
          * (0.28 + backLight * 0.58)
          * max(dot(N, L) * 0.45 + 0.55, 0.0);
        vec3 subCol = mix(uWaterShallow, uWaterHighlight, 0.42);
        vec3 waterBody = bodyBase + subCol * sunThrough * 0.54;

        // Sky dome reflection + soft sun Mie sheen
        vec3 R = normalize(reflect(-V, N));
        float reflElev = clamp(R.y, 0.0, 1.0);
        vec3 reflSky = mix(uSkyHorizon, uSkyZenith, pow(max(reflElev, 0.0001), 0.55));
        float reflSunDot = max(dot(R, L), 0.0001);
        vec3 reflColor = reflSky + uSunGlow * pow(reflSunDot, 9.5) * 0.44;

        // Bright sparkling golden-white sun glitter path toward the top-right sun
        float specBroad = pow(reflSunDot, 30.0) * 0.68;
        float specSharp = pow(reflSunDot, 220.0) * 3.45;
        float shimmer = clamp(abs(rippleXY.x - rippleXY.y) * 1.95, 0.22, 1.35);
        vec3 sunSpec = uWaterGlint * (specBroad * 0.72) + uSunColor * (specSharp * shimmer);

        vec3 surfaceCol = mix(waterBody, reflColor, clamp(fresnel * 0.40 + 0.04, 0.0, 0.44))
          + sunSpec * (0.65 + 0.35 * detailFade);

        // Crisp white curling wave crests restricted strictly to top ~10-14% of crests!
        vec4 fS1 = texture2D(uFoamMap, wxz * 0.0115 + vec2(tScaled * 0.022, -tScaled * 0.011));
        vec4 fS2 = texture2D(uFoamMap, wxz * 0.0255 + vec2(-tScaled * 0.018, tScaled * 0.020));
        float foam1 = min(fS1.r, fS1.a);
        float foam2 = min(fS2.r, fS2.a);
        float lacyFoam = foam1 * 0.58 + foam2 * 0.42;

        float crestField = crestNorm * 0.72 + lacyFoam * 0.52;
        float crestMask = smoothstep(0.78, 0.94, crestField);
        float streakMask = smoothstep(0.83, 0.96, foam2) * smoothstep(0.50, 0.88, crestNorm) * 0.34;
        float whitecap = clamp(crestMask + streakMask, 0.0, 1.0) * (0.24 + 0.76 * detailFade);

        // Subtle glowing turquoise lip directly under whitecap curls
        float fringe = smoothstep(0.66, 0.81, crestField) * (1.0 - crestMask) * 0.28 * detailFade;
        vec3 litCol = mix(surfaceCol, uWaterHighlight, fringe);
        litCol = mix(litCol, uWaterFoam, whitecap * 0.88);

        // Seamless directional horizon fog blend into sky dome
        float fogFactor = smoothstep(uFogNear, uFogFar, dist);
        vec3 viewDir = -V;
        float viewSun = max(dot(viewDir, L), 0.0001);
        vec3 horizonFog = mix(
          uFogColor,
          mix(uSkyHorizon, uSunGlow, 0.30),
          pow(viewSun, 3.0) * 0.55
        );
        vec3 finalCol = mix(litCol, horizonFog, fogFactor);

        gl_FragColor = vec4(finalCol, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });

  return { material, uniforms };
}

function buildHorizonSkirtMaterial(THREE, waterUniforms) {
  const uniforms = {
    uFogColor: waterUniforms.uFogColor,
    uSkyHorizon: waterUniforms.uSkyHorizon,
    uSunGlow: waterUniforms.uSunGlow,
    uSunDir: waterUniforms.uSunDir
  };

  return new THREE.ShaderMaterial({
    name: 'horizon_skirt_mat',
    uniforms,
    depthWrite: true,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uFogColor;
      uniform vec3 uSkyHorizon;
      uniform vec3 uSunGlow;
      uniform vec3 uSunDir;
      varying vec3 vWorldPos;

      void main() {
        vec3 viewDir = normalize(vWorldPos - cameraPosition);
        float sunDot = max(dot(viewDir, normalize(uSunDir)), 0.0);
        vec3 col = mix(
          uFogColor,
          mix(uSkyHorizon, uSunGlow, 0.28),
          pow(sunDot, 3.2) * 0.52
        );
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
}

// ---------------------------------------------------------------------------
// 6. Sculpted Rock Cliff & Boulder GLSL Height+Slope Splat Shader
// ---------------------------------------------------------------------------
function buildCliffMaterial(THREE, textures, fallbackWhite, fallbackBump) {
  const uniforms = {
    uTime: { value: 0 },
    uCliffMap: { value: textures.stylizedCliffMap || fallbackWhite },
    uCliffBump: { value: textures.stylizedCliffBump || fallbackBump },
    uWallBase: { value: new THREE.Color(0x9c8f81) },
    uWallMid: { value: new THREE.Color(0x6b676e) },
    uWallRidge: { value: new THREE.Color(0xd4be9a) },
    uFoliageMain: { value: new THREE.Color(0x2f8a3e) },
    uFoliageAlt: { value: new THREE.Color(0x6ea828) },
    uWaterShallow: { value: new THREE.Color(0x07c4d6) },
    uSunDir: { value: new THREE.Vector3(0.68, 0.56, -0.47).normalize() },
    uSunColor: { value: new THREE.Color(0xfff8df) },
    uSkyHorizon: { value: new THREE.Color(0xaee3fc) },
    uFogColor: { value: new THREE.Color(0x7ec8f2) },
    uFogNear: { value: 1050 },
    uFogFar: { value: 2850 }
  };

  const material = new THREE.ShaderMaterial({
    name: 'cliff_splat_mat',
    uniforms,
    fog: false,
    vertexShader: /* glsl */ `
      attribute float aAO;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vAO;

      ${TRANSFORM_NORMAL_GLSL}

      void main() {
        vec4 wp = vec4(position, 1.0);
        mat3 nMat = mat3(modelMatrix);
        #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
          nMat = nMat * mat3(instanceMatrix);
        #endif
        wp = modelMatrix * wp;
        vWorldPos = wp.xyz;
        vWorldNormal = transformNormalSafe(nMat, normal);
        vAO = aAO;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform sampler2D uCliffMap;
      uniform sampler2D uCliffBump;
      uniform vec3 uWallBase;
      uniform vec3 uWallMid;
      uniform vec3 uWallRidge;
      uniform vec3 uFoliageMain;
      uniform vec3 uFoliageAlt;
      uniform vec3 uWaterShallow;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSkyHorizon;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vAO;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float wy = vWorldPos.y;

        // Cheap world-space triplanar projection prevents ANY vertical UV stretch on tall cliffs
        vec3 an = abs(N);
        vec3 blend = an * an * an;
        blend /= max(blend.x + blend.y + blend.z, 1e-4);
        vec2 uvX = vWorldPos.zy * 0.022;
        vec2 uvY = vWorldPos.xz * 0.025;
        vec2 uvZ = vWorldPos.xy * 0.022;

        vec3 rockTex = texture2D(uCliffMap, uvX).rgb * blend.x
          + texture2D(uCliffMap, uvY).rgb * blend.y
          + texture2D(uCliffMap, uvZ).rgb * blend.z;
        float bumpC = texture2D(uCliffBump, uvX).r * blend.x
          + texture2D(uCliffBump, uvY).r * blend.y
          + texture2D(uCliffBump, uvZ).r * blend.z;

        // Subtle crisp fissure bump modulation
        float rockDetail = mix(0.76, 1.18, bumpC);
        float rockLum = dot(rockTex, vec3(0.35, 0.45, 0.20));
        float strata = sin(wy * 0.38 + rockLum * 3.2) * 0.06 + 0.98;

        // Warm sunlit grey-tan rock with lifted cool blue-slate shadow bounce (ZERO dark navy-black triangles!)
        float ndl = clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
        vec3 shadowCol = mix(uWallMid, uWallBase, 0.42) * mix(vec3(0.86, 0.91, 1.04), vec3(1.0), ndl);
        vec3 sunlitCol = mix(uWallBase, uWallRidge, smoothstep(0.42, 0.90, ndl));
        vec3 rockCol = mix(shadowCol, sunlitCol, smoothstep(0.16, 0.78, ndl));
        rockCol = mix(rockCol * rockDetail, rockTex * mix(uWallBase, uWallRidge, 0.55) * 1.45, 0.34) * strata;

        // Soft turquoise water bounce light under lower cliff overhangs facing sea
        float seaBounce = (1.0 - smoothstep(0.0, 16.0, wy)) * clamp(0.65 - N.y, 0.0, 1.0);
        rockCol += uWaterShallow * seaBounce * 0.16;

        // Subtle warm crisp sun highlight on chiseled vertical edges
        vec3 H = normalize(L + V);
        float ndh = max(dot(N, H), 0.0001);
        float edgeSpec = pow(ndh, 18.0) * 0.14;
        rockCol += uSunColor * edgeSpec * (1.0 - smoothstep(0.35, 0.75, N.y));

        // Dark wet tidal waterline band at Y = 0..2.2m with subtle wave lap
        float waveLap = sin(uTime * 2.1 + vWorldPos.x * 0.09 + vWorldPos.z * 0.07) * 0.30;
        float wetMask = 1.0 - smoothstep(0.25, 2.25 + waveLap, wy);
        rockCol = mix(rockCol, rockCol * 0.52, wetMask * 0.62);
        rockCol += uSunColor * pow(ndh, 42.0) * wetMask * 0.28;

        // Lush emerald & golden-lime moss/grass cap on upward ledges (normal.y > 0.42, smooth feathered blend!)
        float slopeRaw = N.y + (bumpC - 0.5) * 0.18;
        float grassSlope = smoothstep(0.40, 0.64, slopeRaw);
        float grassHeight = smoothstep(2.4, 5.6, wy);
        float grassMask = grassSlope * grassHeight;
        float grassVar = smoothstep(0.30, 0.85, ndl * 0.65 + bumpC * 0.35);
        vec3 grassCol = mix(uFoliageMain, uFoliageAlt, grassVar) * (0.94 + 0.24 * ndl);

        vec3 col = mix(rockCol, grassCol, grassMask) * mix(0.76, 1.06, vAO);

        // Smooth directional horizon fog fade
        float dist = length(cameraPosition - vWorldPos);
        float fogFactor = smoothstep(uFogNear, uFogFar, dist);
        vec3 hazeCol = mix(uFogColor, uSkyHorizon, 0.30);
        col = mix(col, hazeCol, fogFactor);

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });

  return { material, uniforms };
}

// ---------------------------------------------------------------------------
// 7. Curved Golden Sandy Pocket Beach ShaderMaterial
// ---------------------------------------------------------------------------
function buildBeachMaterial(THREE, textures, fallbackFoam, sharedUniforms) {
  const uniforms = {
    uTime: sharedUniforms.uTime,
    uFoamMap: { value: textures.foamMap || fallbackFoam },
    uSandColor: { value: new THREE.Color(0xe5cb8d) },
    uSandWet: { value: new THREE.Color(0xb89660) },
    uSunDir: sharedUniforms.uSunDir,
    uWaterFoam: sharedUniforms.uWaterFoam,
    uSkyHorizon: sharedUniforms.uSkyHorizon,
    uFogColor: sharedUniforms.uFogColor,
    uFogNear: sharedUniforms.uFogNear,
    uFogFar: sharedUniforms.uFogFar
  };

  const material = new THREE.ShaderMaterial({
    name: 'golden_beach_mat',
    uniforms,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;

      ${TRANSFORM_NORMAL_GLSL}

      void main() {
        vec4 wp = vec4(position, 1.0);
        mat3 nMat = mat3(modelMatrix);
        #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
          nMat = nMat * mat3(instanceMatrix);
        #endif
        wp = modelMatrix * wp;
        vWorldPos = wp.xyz;
        vWorldNormal = transformNormalSafe(nMat, normal);
        vUv = uv;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform sampler2D uFoamMap;
      uniform vec3 uSandColor;
      uniform vec3 uSandWet;
      uniform vec3 uSunDir;
      uniform vec3 uWaterFoam;
      uniform vec3 uSkyHorizon;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uSunDir);
        float ndl = clamp(dot(N, L) * 0.45 + 0.55, 0.0, 1.0);

        float grain = sin(vWorldPos.x * 0.55) * cos(vWorldPos.z * 0.48) * 0.035 + 1.0;
        float wet = 1.0 - smoothstep(0.15, 1.85, vWorldPos.y);
        vec3 col = mix(uSandColor * grain, uSandWet, wet * 0.62) * (0.86 + 0.22 * ndl);

        // Delicate lapping shoreline swash foam along the wet edge
        float swashWave = sin(uTime * 1.45 + vWorldPos.z * 0.06) * 0.12;
        float edgeBand = 1.0 - smoothstep(0.05, 0.42, abs(vWorldPos.y - (0.35 + swashWave)));
        vec4 fS = texture2D(uFoamMap, vWorldPos.xz * 0.045 + vec2(uTime * 0.02, -uTime * 0.015));
        float lacy = min(fS.r, fS.a);
        col = mix(col, uWaterFoam, edgeBand * lacy * 0.78);

        float dist = length(cameraPosition - vWorldPos);
        float fogFactor = smoothstep(uFogNear, uFogFar, dist);
        col = mix(col, mix(uFogColor, uSkyHorizon, 0.30), fogFactor);

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });

  return { material, uniforms };
}

// ---------------------------------------------------------------------------
// 8. Wave-Hugging Glowing Turquoise Reef Halo + Breaking Surf Rings
// ---------------------------------------------------------------------------
function buildShallowHaloMaterial(THREE, textures, fallbackFoam, waterUniforms) {
  const uniforms = {
    uTime: waterUniforms.uTime,
    uWaveHeight: waterUniforms.uWaveHeight,
    uWaveSpeed: waterUniforms.uWaveSpeed,
    uWaterShallow: waterUniforms.uWaterShallow,
    uWaterHighlight: waterUniforms.uWaterHighlight,
    uWaterFoam: waterUniforms.uWaterFoam,
    uFogColor: waterUniforms.uFogColor,
    uFogNear: waterUniforms.uFogNear,
    uFogFar: waterUniforms.uFogFar,
    uFoamMap: { value: textures.foamMap || fallbackFoam }
  };

  return new THREE.ShaderMaterial({
    name: 'shallow_halo_mat',
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uWaveHeight;
      uniform float uWaveSpeed;

      varying vec2 vUv;
      varying vec2 vWxz;
      varying float vDist;

      ${SHARED_WAVE_GLSL}

      void main() {
        vec4 wp = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
        #endif
        wp = modelMatrix * wp;

        float tScaled = uTime * uWaveSpeed;
        float distVert = length(wp.xz - cameraPosition.xz);
        float waveAtten = 1.0 - smoothstep(900.0, 2400.0, distVert);
        float waveY = evalWaveHeight(wp.xz, tScaled, uWaveHeight) * waveAtten;

        // Ride cleanly +0.28m above exact ocean wave height — zero clipping!
        wp.y = waveY + 0.28;
        vUv = uv;
        vWxz = wp.xz;
        vDist = distVert;

        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uWaveSpeed;
      uniform vec3 uWaterShallow;
      uniform vec3 uWaterHighlight;
      uniform vec3 uWaterFoam;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      uniform sampler2D uFoamMap;

      varying vec2 vUv;
      varying vec2 vWxz;
      varying float vDist;

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0) discard;

        float tScaled = uTime * uWaveSpeed;
        vec4 s1 = texture2D(uFoamMap, vWxz * 0.020 + vec2(tScaled * 0.022, -tScaled * 0.016));
        vec4 s2 = texture2D(uFoamMap, vWxz * 0.044 + vec2(-tScaled * 0.028, tScaled * 0.022));
        float n1 = min(s1.r, s1.a);
        float n2 = min(s2.r, s2.a);
        float swirl = n1 * 0.58 + n2 * 0.42;

        // Luminous glowing turquoise reef halo brightest near shore
        float innerGlow = 1.0 - smoothstep(0.18, 0.88, r);
        vec3 baseCol = mix(uWaterShallow, uWaterHighlight, innerGlow * 0.72 + swirl * 0.28);

        // Two crisp pulsing white breaking surf rings hugging the island/boulder perimeter
        float pulseA = fract(tScaled * 0.14);
        float ringA = exp(-abs(r - 0.34 - pulseA * 0.40) * 26.0) * (1.0 - pulseA) * 0.85;
        float ring1 = 1.0 - smoothstep(0.02, 0.075, abs(r - 0.47 + n1 * 0.10 - 0.04));
        float ring2 = 1.0 - smoothstep(0.018, 0.068, abs(r - 0.67 + n2 * 0.12 - 0.05));
        float surfMask = clamp(ring1 * 0.90 + ring2 * 0.58 + ringA * (swirl * 0.65 + 0.42), 0.0, 1.0);

        vec3 col = mix(baseCol, uWaterFoam, surfMask * 0.94);

        float outerFade = 1.0 - smoothstep(0.46, 0.98, r);
        float alpha = clamp(outerFade * 0.82 + ring1 * 0.54 + ring2 * 0.34, 0.0, 0.96);

        float fogFactor = smoothstep(uFogNear, uFogFar, vDist);
        col = mix(col, uFogColor, fogFactor);
        alpha *= (1.0 - fogFactor * 0.85);

        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
}

// ---------------------------------------------------------------------------
// 9. Tropical Palm Trunk & Feathery Frond Shaders
// ---------------------------------------------------------------------------
function buildPalmTrunkMaterial(THREE, sharedUniforms) {
  const uniforms = {
    uTime: sharedUniforms.uTime,
    uSunDir: sharedUniforms.uSunDir,
    uFogColor: sharedUniforms.uFogColor,
    uFogNear: sharedUniforms.uFogNear,
    uFogFar: sharedUniforms.uFogFar
  };

  return new THREE.ShaderMaterial({
    name: 'palm_trunk_mat',
    uniforms,
    fog: false,
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;

      ${TRANSFORM_NORMAL_GLSL}

      void main() {
        vec4 wp = vec4(position, 1.0);
        mat3 nMat = mat3(modelMatrix);
        float hFac = uv.y * uv.y;
        #ifdef USE_INSTANCING
          float instSeed = instanceMatrix[3].x * 0.04 + instanceMatrix[3].z * 0.03;
          float iSway = sin(uTime * 1.35 + instSeed) * 0.42 * hFac;
          wp.x += iSway;
          wp.z += iSway * 0.5;
          wp = instanceMatrix * wp;
          nMat = nMat * mat3(instanceMatrix);
        #else
          float sway = sin(uTime * 1.35) * 0.42 * hFac;
          wp.x += sway;
          wp.z += sway * 0.5;
        #endif
        wp = modelMatrix * wp;
        vWorldPos = wp.xyz;
        vWorldNormal = transformNormalSafe(nMat, normal);
        vUv = uv;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uSunDir);
        float ndl = clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
        float rings = sin(vUv.y * 56.0) * 0.09 + 0.96;
        vec3 darkBark = vec3(0.18, 0.12, 0.06);
        vec3 warmBark = vec3(0.46, 0.32, 0.16);
        vec3 col = mix(darkBark, warmBark, ndl) * rings;

        float dist = length(cameraPosition - vWorldPos);
        col = mix(col, uFogColor, smoothstep(uFogNear, uFogFar, dist));

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
}

function buildPalmFrondMaterial(THREE, palmFrondTex, sharedUniforms) {
  const uniforms = {
    uTime: sharedUniforms.uTime,
    uMap: { value: palmFrondTex },
    uSunDir: sharedUniforms.uSunDir,
    uFoliageMain: sharedUniforms.uFoliageMain,
    uFoliageAlt: sharedUniforms.uFoliageAlt,
    uFogColor: sharedUniforms.uFogColor,
    uFogNear: sharedUniforms.uFogNear,
    uFogFar: sharedUniforms.uFogFar
  };

  return new THREE.ShaderMaterial({
    name: 'palm_frond_mat',
    uniforms,
    side: THREE.DoubleSide,
    fog: false,
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vTip;

      ${TRANSFORM_NORMAL_GLSL}

      void main() {
        float tip = uv.x;
        vec4 wp = vec4(position, 1.0);
        mat3 nMat = mat3(modelMatrix);
        #ifdef USE_INSTANCING
          float instSeed = instanceMatrix[3].x * 0.04 + instanceMatrix[3].z * 0.03;
          float crownSway = sin(uTime * 1.35 + instSeed) * 0.42;
          float flutter = sin(uTime * 2.6 + instSeed + tip * 3.0) * 0.28 * tip;
          wp.x += crownSway + flutter * 0.6;
          wp.y += flutter * 0.45;
          wp.z += crownSway * 0.5;
          wp = instanceMatrix * wp;
          nMat = nMat * mat3(instanceMatrix);
        #endif
        wp = modelMatrix * wp;
        vUv = uv;
        vTip = tip;
        vWorldPos = wp.xyz;
        vWorldNormal = transformNormalSafe(nMat, normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform vec3 uSunDir;
      uniform vec3 uFoliageMain;
      uniform vec3 uFoliageAlt;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vTip;

      void main() {
        vec4 tex = texture2D(uMap, vUv);
        if (tex.a < 0.45) discard;

        vec3 N = normalize(vWorldNormal) * (gl_FrontFacing ? 1.0 : -1.0);
        vec3 L = normalize(uSunDir);
        float ndl = abs(dot(N, L)) * 0.50 + 0.50;
        vec3 biomeLeaf = mix(uFoliageMain, uFoliageAlt, smoothstep(0.18, 0.88, vTip));
        // Vivid sunlit emerald + golden-lime frond tips
        vec3 col = mix(tex.rgb * 1.18, biomeLeaf * 1.25, 0.32) * (0.78 + 0.42 * ndl);

        float dist = length(cameraPosition - vWorldPos);
        col = mix(col, uFogColor, smoothstep(uFogNear, uFogFar, dist));

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
}

// ---------------------------------------------------------------------------
// High-Subdivision Procedural Geometries
// ---------------------------------------------------------------------------

/**
 * Sculpted coastal headland cliff with organic terraced strata ledges,
 * flat moss-friendly top plateau, vertical rock fissures, and baked crevice AO.
 */
function buildHeadlandCliffGeometry(THREE, seed = 1047) {
  const segR = 36;
  const segY = 16;
  const baseRadius = 56;
  const maxHeight = 68;
  const geom = new THREE.CylinderGeometry(1, 1, 1, segR, segY, false);
  const p = geom.attributes.position;
  const ao = new Float32Array(p.count);

  for (let i = 0; i < p.count; i++) {
    const ox = p.getX(i);
    const oy = p.getY(i); // -0.5 .. +0.5
    const oz = p.getZ(i);
    const ang = Math.atan2(oz, ox);
    const rOrig = Math.hypot(ox, oz);
    const hNorm = clampNum(oy + 0.5, 0, 1);

    // Organic asymmetric promontory silhouette (wider at shore, gently scalloped bays)
    const lobe =
      1.0 +
      0.24 * Math.sin(ang * 2.0 + seed * 0.13) +
      0.16 * Math.cos(ang * 3.0 - seed * 0.21) +
      0.09 * Math.sin(ang * 5.0 + seed * 0.37) +
      0.06 * Math.cos(ang * 7.0 - 0.8);

    // Vertical chiseled rock fissures carved into cliff walls
    const fissure = Math.abs(Math.sin(ang * 6.0 + hNorm * 1.4 + seed * 0.05));
    const fissure2 = Math.abs(Math.cos(ang * 11.0 - hNorm * 2.1 + 1.2));
    const cliffCarve = 0.86 + 0.14 * fissure + 0.07 * fissure2;

    // 3 bold stepped geological strata ledges (flat tops catch lush lime moss!)
    const terraceStep =
      0.08 * Math.sin(hNorm * Math.PI * 6.0) +
      0.045 * Math.cos(hNorm * Math.PI * 10.0);
    const taper =
      hNorm < 0.12
        ? lerp(1.18, 1.0, hNorm / 0.12)
        : hNorm > 0.86
          ? lerp(0.76, 0.52, (hNorm - 0.86) / 0.14)
          : lerp(1.0, 0.76, (hNorm - 0.12) / 0.74) + terraceStep;

    const rScale = rOrig * baseRadius * lobe * cliffCarve * taper;
    let y = lerp(-6.0, maxHeight, hNorm);

    // Gently crown the top cap with natural undulating grassy hills (not a flat pancake!)
    if (hNorm > 0.90) {
      const capWave =
        4.2 * Math.sin(ang * 2.0 + 0.6) * rOrig +
        2.6 * Math.cos(ox * 2.4 - oz * 1.9);
      y += capWave * (1.0 - rOrig * 0.35);
    }
    // Lower the seaward (+X) flank slightly so headland steps down toward golden beach cove
    const beachSlope = clampNum(Math.cos(ang) * 0.5 + 0.5, 0, 1);
    y -= beachSlope * beachSlope * 18.0 * hNorm;

    p.setXYZ(i, Math.cos(ang) * rScale, y, Math.sin(ang) * rScale);

    // Baked AO: crevices & waterline recessed slightly, sunlit ledges crisp
    const baseAO = lerp(0.72, 1.0, clampNum(hNorm * 2.6, 0, 1));
    const fissAO = lerp(0.78, 1.0, fissure);
    ao[i] = clampNum(baseAO * fissAO, 0.55, 1.0);
  }

  geom.setAttribute('aAO', new THREE.BufferAttribute(ao, 1));
  geom.computeVertexNormals();
  return geom;
}

/**
 * Sculpted coastal sea stack / rocky tropical islet with bold flat mossy cap.
 */
function buildSeaStackGeometry(THREE, seed = 2089) {
  const segR = 24;
  const segY = 12;
  const baseRadius = 28;
  const maxHeight = 32;
  const geom = new THREE.CylinderGeometry(1, 1, 1, segR, segY, false);
  const p = geom.attributes.position;
  const ao = new Float32Array(p.count);

  for (let i = 0; i < p.count; i++) {
    const ox = p.getX(i);
    const oy = p.getY(i);
    const oz = p.getZ(i);
    const ang = Math.atan2(oz, ox);
    const rOrig = Math.hypot(ox, oz);
    const hNorm = clampNum(oy + 0.5, 0, 1);

    const lobe =
      1.0 +
      0.26 * Math.sin(ang * 2.0 + seed * 0.11) +
      0.18 * Math.cos(ang * 4.0 - 0.5) +
      0.10 * Math.sin(ang * 7.0 + 1.1);
    const fissure = Math.abs(Math.sin(ang * 5.0 + hNorm * 1.8 + 0.7));
    const shelf = 0.09 * Math.sin(hNorm * Math.PI * 5.0);
    const taper =
      hNorm < 0.20
        ? lerp(1.22, 0.96, hNorm / 0.20)
        : lerp(0.96, 0.62, (hNorm - 0.20) / 0.80) + shelf;

    const rScale = rOrig * baseRadius * lobe * (0.88 + 0.14 * fissure) * taper;
    let y = lerp(-4.5, maxHeight, hNorm);
    if (hNorm > 0.88) {
      y += 2.8 * Math.sin(ox * 3.0 + oz * 2.0) + 1.5;
    }

    p.setXYZ(i, Math.cos(ang) * rScale, y, Math.sin(ang) * rScale);
    ao[i] = clampNum(lerp(0.76, 1.0, hNorm * 2.2) * lerp(0.80, 1.0, fissure), 0.58, 1.0);
  }

  geom.setAttribute('aAO', new THREE.BufferAttribute(ao, 1));
  geom.computeVertexNormals();
  return geom;
}

/**
 * Curved golden sandy pocket beach sloping naturally into shallow water.
 */
function buildBeachGeometry(THREE) {
  const segX = 18;
  const segZ = 14;
  const geom = new THREE.PlaneGeometry(54, 88, segX, segZ);
  geom.rotateX(-Math.PI / 2);
  const p = geom.attributes.position;

  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i); // -27 (back against cliff) .. +27 (seaward!)
    const z = p.getZ(i); // -44 .. +44
    const u = (x + 27) / 54; // 0 = inland, 1 = submerged seaward
    const v = z / 44; // -1 .. +1

    // Graceful crescent cove bend
    const arcX = x - v * v * 12.0 + Math.sin(v * Math.PI) * 3.0;
    // Taper beach tips gently beneath water at north & south ends
    const endMask = Math.max(0, 1.0 - Math.pow(Math.abs(v), 2.2));
    const slopeY = lerp(5.4, -1.8, Math.pow(u, 0.85)) * (0.35 + 0.65 * endMask) - (1.0 - endMask) * 1.4;
    const dune = Math.sin(v * 4.5 + u * 2.0) * 0.45 * (1.0 - u) * endMask;

    p.setXYZ(i, arcX, slopeY + dune, z);
  }

  geom.computeVertexNormals();
  return geom;
}

/**
 * Sculpted angular nearshore boulder with crisp planes & subtle flat top for moss.
 */
function buildBoulderGeometry(THREE) {
  const geom = new THREE.IcosahedronGeometry(1.0, 2);
  const p = geom.attributes.position;
  const ao = new Float32Array(p.count);

  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i);
    let y = p.getY(i);
    let z = p.getZ(i);

    const facet =
      0.86 +
      0.16 * Math.abs(Math.sin(x * 2.8 + z * 2.1 + 0.6)) +
      0.10 * Math.cos(y * 3.6 - x * 1.9);
    x *= facet * 1.15;
    z *= facet * 1.02;
    // Flatten underside slightly & broaden upper shoulder for natural boulder sit
    y = y < 0 ? y * 0.58 : Math.min(y * 0.92, 0.78) * facet;

    p.setXYZ(i, x, y, z);
    ao[i] = clampNum(lerp(0.72, 1.0, clampNum(y + 0.4, 0, 1)), 0.62, 1.0);
  }

  geom.setAttribute('aAO', new THREE.BufferAttribute(ao, 1));
  geom.computeVertexNormals();
  return geom;
}

/**
 * Curved leaning tropical palm trunk (returns geometry + exact crown top position).
 */
function buildPalmGeometry(THREE) {
  const segR = 8;
  const segH = 9;
  const height = 14.5;
  const leanX = 3.8;
  const leanZ = 1.4;

  const trunkGeom = new THREE.CylinderGeometry(0.28, 0.56, height, segR, segH, false);
  const tp = trunkGeom.attributes.position;
  for (let i = 0; i < tp.count; i++) {
    const x = tp.getX(i);
    const y = tp.getY(i) + height * 0.5; // 0 .. height
    const z = tp.getZ(i);
    const t = clampNum(y / height, 0, 1);
    const curve = t * t * 0.85 + Math.sin(t * Math.PI * 0.7) * 0.15;
    tp.setXYZ(i, x + leanX * curve, y, z + leanZ * curve);
  }
  trunkGeom.computeVertexNormals();

  // Arched feathery palm frond crown (12 multi-tier curved blades mapped cleanly to palmFrondMap!)
  const fPos = [];
  const fUv = [];
  const fIdx = [];
  const crownX = leanX;
  const crownY = height - 0.35;
  const crownZ = leanZ;
  const segL = 5;

  const frondSpecs = [];
  for (let i = 0; i < 5; i++) {
    frondSpecs.push({
      yaw: (i / 5) * Math.PI * 2 + 0.25,
      len: 7.4,
      width: 2.35,
      rise: 2.6,
      droop: 2.2
    });
  }
  for (let i = 0; i < 7; i++) {
    frondSpecs.push({
      yaw: (i / 7) * Math.PI * 2 + 0.62,
      len: 8.6,
      width: 2.55,
      rise: 1.5,
      droop: 4.5
    });
  }

  let vBase = 0;
  for (let f = 0; f < frondSpecs.length; f++) {
    const sp = frondSpecs[f];
    const dirX = Math.cos(sp.yaw);
    const dirZ = Math.sin(sp.yaw);
    const sideX = -dirZ;
    const sideZ = dirX;

    for (let s = 0; s <= segL; s++) {
      const t = s / segL;
      const dist = t * sp.len;
      const archY = Math.sin(t * Math.PI * 0.78) * sp.rise - t * t * sp.droop;
      const cx = crownX + dirX * dist;
      const cy = crownY + archY;
      const cz = crownZ + dirZ * dist;
      const hw = sp.width * 0.5;
      const vFold = hw * 0.24 * Math.sin(t * Math.PI);

      // Left edge (v = 0), midrib (v = 0.5), right edge (v = 1) for realistic V-arched blades
      fPos.push(cx + sideX * hw, cy - vFold, cz + sideZ * hw);
      fUv.push(t, 0.0);

      fPos.push(cx, cy + vFold * 0.35, cz);
      fUv.push(t, 0.5);

      fPos.push(cx - sideX * hw, cy - vFold, cz - sideZ * hw);
      fUv.push(t, 1.0);
    }

    for (let s = 0; s < segL; s++) {
      const r0 = vBase + s * 3;
      const r1 = r0 + 3;
      // Left leaflet wing
      fIdx.push(r0, r1, r0 + 1, r1, r1 + 1, r0 + 1);
      // Right leaflet wing
      fIdx.push(r0 + 1, r1 + 1, r0 + 2, r1 + 1, r1 + 2, r0 + 2);
    }

    vBase += (segL + 1) * 3;
  }

  const frondGeom = new THREE.BufferGeometry();
  frondGeom.setAttribute('position', new THREE.Float32BufferAttribute(fPos, 3));
  frondGeom.setAttribute('uv', new THREE.Float32BufferAttribute(fUv, 2));
  frondGeom.setIndex(fIdx);
  frondGeom.computeVertexNormals();

  return { trunkGeom, frondGeom };
}

// ---------------------------------------------------------------------------
// Main Exported Factory
// ---------------------------------------------------------------------------
export function createEnvironment(THREE, scene, textures = {}, track, config = {}) {
  const WORLD = {
    WATER_Y: 0,
    ALTITUDE: 18,
    BASE_SPEED: 900,
    MAX_SPEED: 980,
    BASE_HALF_WIDTH: 195,
    MIN_HALF_WIDTH: 135,
    VISIBLE_AHEAD: 2600,
    VISIBLE_BEHIND: 260,
    FOG_NEAR: 950,
    FOG_FAR: 2700,
    BIOME_LENGTH: 9500,
    TRANSITION_LENGTH: 1400,
    ...(config && config.WORLD ? config.WORLD : {})
  };

  const isMobile =
    typeof navigator !== 'undefined' && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
  const WATER_Y = WORLD.WATER_Y || 0;

  const rootGroup = new THREE.Group();
  rootGroup.name = 'tropical_archipelago_env';
  scene.add(rootGroup);

  const disposables = [];
  const keep = (obj) => {
    if (obj) disposables.push(obj);
    return obj;
  };

  const fallbackWhite = keep(createFallbackTexture(THREE, 255, 255, 255, 255, true));
  const fallbackBump = keep(createFallbackTexture(THREE, 128, 128, 128, 255, false));
  const fallbackNormal = keep(createFallbackTexture(THREE, 128, 128, 255, 255, false));
  const fallbackFoam = keep(createFallbackTexture(THREE, 220, 220, 220, 220, true));
  const fallbackCloud = keep(createFallbackTexture(THREE, 255, 255, 255, 0, true));
  const fallbackVolcano = keep(createFallbackTexture(THREE, 92, 146, 198, 0, true));
  const fallbackPalm = keep(createFallbackTexture(THREE, 60, 165, 55, 255, true));

  // Scene fog synced dynamically to horizon haze for any MeshStandardMaterial actors
  scene.fog = new THREE.Fog(0x7ec8f2, WORLD.FOG_NEAR, WORLD.FOG_FAR);

  // Lighting: 1 shadow-casting sun (1024x1024 tight ±130m frustum tracking jet ONLY),
  // 1 hemisphere sky/ocean bounce, 1 subtle cool fill directional light.
  const sunLight = new THREE.DirectionalLight(0xfff8df, 3.15);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 20;
  sunLight.shadow.camera.far = 520;
  sunLight.shadow.camera.left = -130;
  sunLight.shadow.camera.right = 130;
  sunLight.shadow.camera.top = 130;
  sunLight.shadow.camera.bottom = -130;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.06;
  rootGroup.add(sunLight);
  rootGroup.add(sunLight.target);

  const hemiLight = new THREE.HemisphereLight(0x9ed8ff, 0x216a9e, 1.42);
  rootGroup.add(hemiLight);

  const fillLight = new THREE.DirectionalLight(0x7fd6ff, 0.85);
  rootGroup.add(fillLight);

  // --- Shared dynamic biome uniform references ---
  const sharedEnvUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.68, 0.56, -0.47).normalize() },
    uSunGlow: { value: new THREE.Color(0xffe49e) },
    uCloudColor: { value: new THREE.Color(0xffffff) },
    uCloudShadow: { value: new THREE.Color(0x78aee6) },
    uSkyHorizon: { value: new THREE.Color(0xaee3fc) },
    uMountainFar: { value: new THREE.Color(0x5b94c8) },
    uFogColor: { value: new THREE.Color(0x7ec8f2) },
    uFogNear: { value: WORLD.FOG_NEAR },
    uFogFar: { value: WORLD.FOG_FAR },
    uWaterFoam: { value: new THREE.Color(0xffffff) },
    uFoliageMain: { value: new THREE.Color(0x2f8a3e) },
    uFoliageAlt: { value: new THREE.Color(0x6ea828) }
  };

  // --- 1. Sky Dome (1 draw call) ---
  const skyBundle = buildSkyMaterial(THREE);
  keep(skyBundle.material);
  const skyGeom = keep(new THREE.SphereGeometry(4200, 32, 20));
  const skyMesh = new THREE.Mesh(skyGeom, skyBundle.material);
  skyMesh.name = 'sky_dome';
  skyMesh.renderOrder = -3;
  skyMesh.frustumCulled = false;
  rootGroup.add(skyMesh);

  // --- 2. Painterly Towering Cumulus Cloud Banks (4 draw calls) ---
  const cloudRingGroup = new THREE.Group();
  cloudRingGroup.name = 'cumulus_cloud_banks';
  rootGroup.add(cloudRingGroup);

  const cloudTexA = textures.cloudBankTexA || fallbackCloud;
  const cloudTexB = textures.cloudBankTexB || fallbackCloud;
  const cloudSpecs = [
    // Hero towering cumulus directly behind the twin-peak volcano (left-center)
    { tex: cloudTexA, flipX: false, az: -0.30, dist: 3250, w: 2300, h: 1180, y: 495, op: 0.98 },
    // Secondary sunlit cumulus bank framing far left cliff horizon
    { tex: cloudTexB, flipX: false, az: -0.78, dist: 3080, w: 1780, h: 800, y: 360, op: 0.94 },
    // Towering sunlit right cumulus bank framing upper-right sky
    { tex: cloudTexA, flipX: true, az: 0.49, dist: 3280, w: 2150, h: 980, y: 430, op: 0.96 },
    // Soft low mid-right horizon cumulus puffs under the top-right sun
    { tex: cloudTexB, flipX: true, az: 0.16, dist: 3420, w: 1520, h: 560, y: 240, op: 0.88 }
  ];

  const cloudPlaneGeom = keep(new THREE.PlaneGeometry(1, 1));
  for (let i = 0; i < cloudSpecs.length; i++) {
    const cs = cloudSpecs[i];
    const mat = keep(buildCloudBankMaterial(THREE, cs.tex, cs.flipX, sharedEnvUniforms, cs.op));
    const mesh = new THREE.Mesh(cloudPlaneGeom, mat);
    mesh.name = `cloud_bank_${i}`;
    mesh.position.set(Math.sin(cs.az) * cs.dist, cs.y, -Math.cos(cs.az) * cs.dist);
    mesh.scale.set(cs.w, cs.h, 1);
    mesh.lookAt(0, cs.y, 0);
    mesh.renderOrder = -2;
    mesh.frustumCulled = false;
    cloudRingGroup.add(mesh);
  }

  // --- 3. Distant Twin-Peak Volcanic Island Range (2 draw calls) ---
  const volcanoRingGroup = new THREE.Group();
  volcanoRingGroup.name = 'distant_volcano_range';
  rootGroup.add(volcanoRingGroup);

  const volcanoTex = textures.volcanoBackdropTex || fallbackVolcano;
  const heroVolcanoGeom = keep(buildCurvedBackdropGeometry(THREE, 2300, 560, 140, 14));
  const heroVolcanoMat = keep(
    buildVolcanoBackdropMaterial(THREE, volcanoTex, false, 0.06, sharedEnvUniforms)
  );
  const heroVolcanoMesh = new THREE.Mesh(heroVolcanoGeom, heroVolcanoMat);
  heroVolcanoMesh.name = 'volcano_hero_left';
  const hvAz = -0.31;
  const hvDist = 2680;
  heroVolcanoMesh.position.set(Math.sin(hvAz) * hvDist, 235, -Math.cos(hvAz) * hvDist);
  heroVolcanoMesh.lookAt(0, 235, 0);
  heroVolcanoMesh.renderOrder = -1;
  heroVolcanoMesh.frustumCulled = false;
  volcanoRingGroup.add(heroVolcanoMesh);

  const rightVolcanoGeom = keep(buildCurvedBackdropGeometry(THREE, 1780, 265, 95, 10));
  const rightVolcanoMat = keep(
    buildVolcanoBackdropMaterial(THREE, volcanoTex, true, 0.34, sharedEnvUniforms)
  );
  const rightVolcanoMesh = new THREE.Mesh(rightVolcanoGeom, rightVolcanoMat);
  rightVolcanoMesh.name = 'volcano_arc_right';
  const rvAz = 0.35;
  const rvDist = 2860;
  rightVolcanoMesh.position.set(Math.sin(rvAz) * rvDist, 102, -Math.cos(rvAz) * rvDist);
  rightVolcanoMesh.lookAt(0, 102, 0);
  rightVolcanoMesh.renderOrder = -1;
  rightVolcanoMesh.frustumCulled = false;
  volcanoRingGroup.add(rightVolcanoMesh);

  // --- 4. Top-Right Diagonal Volumetric Sunbeams (1 merged draw call) ---
  const sunbeamGeom = keep(buildSunbeamGeometry(THREE));
  const sunbeamBundle = buildSunbeamMaterial(THREE);
  keep(sunbeamBundle.material);
  const sunbeamMesh = new THREE.Mesh(sunbeamGeom, sunbeamBundle.material);
  sunbeamMesh.name = 'volumetric_sunbeams';
  sunbeamMesh.renderOrder = 4;
  sunbeamMesh.frustumCulled = false;
  rootGroup.add(sunbeamMesh);

  // --- 5. Crystal Sapphire-to-Turquoise Animated Ocean + Horizon Skirt (2 draw calls) ---
  const OCEAN_SIZE = 3600;
  const OCEAN_SEGS = isMobile ? 64 : 88;
  const OCEAN_SNAP = OCEAN_SIZE / OCEAN_SEGS;

  const oceanGeom = keep(new THREE.PlaneGeometry(OCEAN_SIZE, OCEAN_SIZE, OCEAN_SEGS, OCEAN_SEGS));
  oceanGeom.rotateX(-Math.PI / 2);
  const waterBundle = buildOceanMaterial(THREE, textures, fallbackNormal, fallbackFoam);
  keep(waterBundle.material);
  const oceanMesh = new THREE.Mesh(oceanGeom, waterBundle.material);
  oceanMesh.name = 'animated_ocean';
  oceanMesh.frustumCulled = false;
  rootGroup.add(oceanMesh);

  const skirtGeom = keep(new THREE.CircleGeometry(4350, 48));
  skirtGeom.rotateX(-Math.PI / 2);
  const skirtMat = keep(buildHorizonSkirtMaterial(THREE, waterBundle.uniforms));
  const skirtMesh = new THREE.Mesh(skirtGeom, skirtMat);
  skirtMesh.name = 'horizon_ocean_skirt';
  skirtMesh.frustumCulled = false;
  rootGroup.add(skirtMesh);

  // --- 6. Instanced Tropical Archipelago Pools (8 draw calls total!) ---
  const cliffBundle = buildCliffMaterial(THREE, textures, fallbackWhite, fallbackBump);
  keep(cliffBundle.material);

  const beachBundle = buildBeachMaterial(THREE, textures, fallbackFoam, sharedEnvUniforms);
  keep(beachBundle.material);

  const haloMat = keep(buildShallowHaloMaterial(THREE, textures, fallbackFoam, waterBundle.uniforms));
  const palmTrunkMat = keep(buildPalmTrunkMaterial(THREE, sharedEnvUniforms));
  const palmFrondMat = keep(
    buildPalmFrondMaterial(THREE, textures.palmFrondMap || fallbackPalm, sharedEnvUniforms)
  );

  const headlandGeom = keep(buildHeadlandCliffGeometry(THREE, 1047));
  const seaStackGeom = keep(buildSeaStackGeometry(THREE, 2089));
  const beachGeom = keep(buildBeachGeometry(THREE));
  const haloGeom = keep(new THREE.PlaneGeometry(1, 1, 8, 8));
  haloGeom.rotateX(-Math.PI / 2);
  const boulderGeom = keep(buildBoulderGeometry(THREE));
  const palmAssets = buildPalmGeometry(THREE);
  keep(palmAssets.trunkGeom);
  keep(palmAssets.frondGeom);

  const MAX_HEADLANDS = 44;
  const MAX_SEASTACKS = 64;
  const MAX_BEACHES = 30;
  const MAX_HALOS = 140;
  const MAX_BOULDERS = 160;
  const MAX_PALMS = 220;

  function makeInstanced(geom, mat, maxCount, name, renderOrder = 0) {
    const im = new THREE.InstancedMesh(geom, mat, maxCount);
    im.name = name;
    im.castShadow = false;
    im.receiveShadow = false;
    im.frustumCulled = false;
    im.count = 0;
    im.renderOrder = renderOrder;
    rootGroup.add(im);
    return im;
  }

  const headlandIM = makeInstanced(headlandGeom, cliffBundle.material, MAX_HEADLANDS, 'cliff_headlands');
  const seaStackIM = makeInstanced(seaStackGeom, cliffBundle.material, MAX_SEASTACKS, 'sea_stacks');
  const beachIM = makeInstanced(beachGeom, beachBundle.material, MAX_BEACHES, 'golden_beaches');
  const haloIM = makeInstanced(haloGeom, haloMat, MAX_HALOS, 'shallow_surf_halos', 1);
  const boulderIM = makeInstanced(boulderGeom, cliffBundle.material, MAX_BOULDERS, 'nearshore_boulders');
  const palmTrunkIM = makeInstanced(palmAssets.trunkGeom, palmTrunkMat, MAX_PALMS, 'palm_trunks');
  const palmFrondIM = makeInstanced(palmAssets.frondGeom, palmFrondMat, MAX_PALMS, 'palm_fronds');

  // --- 7. Peripheral 900 m/s Speed Streaks (1 InstancedMesh draw call, 28 streaks) ---
  const STREAK_COUNT = 28;
  const streakGeom = keep(new THREE.BoxGeometry(0.20, 0.20, 44));
  const streakMat = keep(
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      fog: false
    })
  );
  const streakIM = makeInstanced(streakGeom, streakMat, STREAK_COUNT, 'speed_streaks', 3);
  streakIM.count = STREAK_COUNT;

  const streakRand = mulberry32(4242);
  const streakData = [];
  for (let i = 0; i < STREAK_COUNT; i++) {
    const side = i % 2 === 0 ? 1 : -1;
    streakData.push({
      side,
      lat: side * (62 + streakRand() * 110),
      y: 7 + streakRand() * 52,
      offset: streakRand() * 920
    });
  }

  // --- Slot-based infinite archipelago recycling (rebuild ONLY when crossing a slot!) ---
  const SLOT_LEN = 310;
  const SLOTS_BEHIND = 1;
  const SLOTS_AHEAD = 8;

  // Pre-allocated scratch math objects (ZERO per-frame GC allocations)
  const _trackSample = { x: 0, y: WORLD.ALTITUDE, z: 0, tx: 0, tz: -1, rx: 1, rz: 0, yaw: 0, halfWidth: WORLD.BASE_HALF_WIDTH };
  const _slotSample = { x: 0, y: WORLD.ALTITUDE, z: 0, tx: 0, tz: -1, rx: 1, rz: 0, yaw: 0, halfWidth: WORLD.BASE_HALF_WIDTH };
  const _collSample = { x: 0, y: WORLD.ALTITUDE, z: 0, rx: 1, rz: 0, halfWidth: WORLD.BASE_HALF_WIDTH };
  const _proxSample = { x: 0, y: WORLD.ALTITUDE, z: 0, rx: 1, rz: 0, halfWidth: WORLD.BASE_HALF_WIDTH };
  const _biomeState = { index: 0, nextIndex: 1, blend: 0, biomeProgress: 0, portalProximity: 0, activeIndex: 0 };
  const _blendedBiome = { sunDir: [0.68, 0.56, -0.47] };
  const _sunDirVec = new THREE.Vector3(0.68, 0.56, -0.47).normalize();

  const _m = new THREE.Matrix4();
  const _pos = new THREE.Vector3();
  const _quat = new THREE.Quaternion();
  const _scale = new THREE.Vector3();
  const _euler = new THREE.Euler(0, 0, 0, 'YXZ');

  let lastCenterSlot = -999999;
  let initialized = false;

  // Transform a slot-local point (lx, ly, lz) into world space and write instance matrix.
  function pushInstance(im, count, slotX, slotZ, cosY, sinY, lx, ly, lz, rotY, sx, sy, sz, tiltX = 0, tiltZ = 0) {
    if (count >= im.instanceMatrix.count) return count;
    const wx = slotX + lx * cosY + lz * sinY;
    const wz = slotZ - lx * sinY + lz * cosY;
    _pos.set(wx, WATER_Y + ly, wz);
    _euler.set(tiltX, Math.atan2(sinY, cosY) + rotY, tiltZ, 'YXZ');
    _quat.setFromEuler(_euler);
    _scale.set(sx, sy, sz);
    _m.compose(_pos, _quat, _scale);
    im.setMatrixAt(count, _m);
    return count + 1;
  }

  function sampleSurfaceY(im, idx, worldX, worldZ, fallbackY, tol = 9) {
    if (idx < 0) return fallbackY;
    im.getMatrixAt(idx, _m);
    _mInv.copy(_m).invert();
    _tmpV.set(worldX, 0, worldZ).applyMatrix4(_mInv);
    const lx = _tmpV.x;
    const lz = _tmpV.z;
    const posAttr = im.geometry.attributes.position;
    let bestY = -Infinity;
    for (let i = 0; i < posAttr.count; i++) {
      const dx = posAttr.getX(i) - lx;
      const dz = posAttr.getZ(i) - lz;
      if (dx * dx + dz * dz <= tol * tol) {
        _tmpV.fromBufferAttribute(posAttr, i).applyMatrix4(_m);
        if (_tmpV.y > bestY) bestY = _tmpV.y;
      }
    }
    return bestY > -50 ? bestY : fallbackY;
  }

  const _mInv = new THREE.Matrix4();
  const _tmpV = new THREE.Vector3();

  function pushPalm(count, slotX, slotZ, cosY, sinY, lx, ly, lz, rotY, s) {
    if (count >= MAX_PALMS) return count;
    pushInstance(palmTrunkIM, count, slotX, slotZ, cosY, sinY, lx, ly, lz, rotY, s, s, s);
    pushInstance(palmFrondIM, count, slotX, slotZ, cosY, sinY, lx, ly, lz, rotY, s, s, s);
    return count + 1;
  }

  function pushGroundedPalm(count, surfIM, surfIdx, slotX, slotZ, cosY, sinY, lx, fallbackY, lz, rotY, s, sink = 0.45, tol = 9) {
    const wx = slotX + lx * cosY + lz * sinY;
    const wz = slotZ - lx * sinY + lz * cosY;
    const sy = sampleSurfaceY(surfIM, surfIdx, wx, wz, fallbackY, tol) - sink;
    return pushPalm(count, slotX, slotZ, cosY, sinY, lx, sy, lz, rotY, s);
  }

  function rebuildArchipelagoInstances(centerSlot) {
    const minSlot = Math.max(0, centerSlot - SLOTS_BEHIND);
    const maxSlot = centerSlot + SLOTS_AHEAD;

    let cHead = 0;
    let cStack = 0;
    let cBeach = 0;
    let cHalo = 0;
    let cBould = 0;
    let cPalm = 0;

    for (let slotIdx = minSlot; slotIdx <= maxSlot; slotIdx++) {
      const sPos = Math.max(0, slotIdx * SLOT_LEN + 130);
      track.sample(sPos, _slotSample);
      const sx0 = _slotSample.x;
      const sz0 = _slotSample.z;
      const hw = _slotSample.halfWidth;
      const yaw = _slotSample.yaw;
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);

      const rL = hash2i(slotIdx, 17);
      const rR = hash2i(slotIdx, 53);
      const rO = hash2i(slotIdx, 97);

      // Guaranteed iconic framing on title/launch slots 0..3 matching target composition!
      let leftKind = null;
      let rightKind = null;
      if (slotIdx === 0 || slotIdx === 1) {
        leftKind = 'hero_cliff_beach';
        rightKind = slotIdx === 0 ? 'reef_rocks' : 'sea_stacks';
      } else if (slotIdx === 2) {
        leftKind = 'cliff_headland';
        rightKind = 'reef_rocks';
      } else if (slotIdx === 3) {
        leftKind = 'hero_cliff_beach';
        rightKind = null;
      } else {
        if (rL < 0.36) leftKind = 'hero_cliff_beach';
        else if (rL < 0.66) leftKind = 'cliff_headland';
        else if (rL < 0.86) leftKind = 'sea_stacks';
        else leftKind = 'reef_rocks';

        // Keep right side predominantly open sea for warships & golden sun glitter path!
        if (rR < 0.25) rightKind = 'sea_stacks';
        else if (rR < 0.54) rightKind = 'reef_rocks';
      }

      // ---- LEFT ARCHIPELAGO ----
      if (leftKind === 'hero_cliff_beach') {
        const lx = -(hw + 28 + (rL - 0.5) * 20);
        const lz = (hash2i(slotIdx, 19) - 0.5) * 40;
        const sc = 1.02 + hash2i(slotIdx, 29) * 0.22;

        // Towering terraced rock headland
        const hIdx = cHead;
        cHead = pushInstance(headlandIM, cHead, sx0, sz0, cosY, sinY, lx - 36, 0, lz, (hash2i(slotIdx, 23) - 0.5) * 0.45, sc * 1.15, sc * 1.25, sc * 1.28);
        // Secondary lower flanking cliff shoulder
        const h2Idx = cHead;
        cHead = pushInstance(headlandIM, cHead, sx0, sz0, cosY, sinY, lx - 14, -4, lz - 68, 1.3 + rL, sc * 0.72, sc * 0.78, sc * 0.78);
        // Curved golden sandy pocket beach tucked right at the cliff foot
        const bIdx = cBeach;
        cBeach = pushInstance(beachIM, cBeach, sx0, sz0, cosY, sinY, lx + 30, 0, lz + 6, 0.08, sc, sc, sc * 1.12);
        // Glowing turquoise reef halo + white breaking surf rings hugging cliff + beach cove
        cHalo = pushInstance(haloIM, cHalo, sx0, sz0, cosY, sinY, lx + 38, 0, lz + 4, 0, 185 * sc, 1, 210 * sc);

        // Nearshore angular boulders sitting inside glowing shallow ring
        cBould = pushInstance(boulderIM, cBould, sx0, sz0, cosY, sinY, lx + 68, 1.6, lz + 38, rL * 6.0, 11 * sc, 6.8 * sc, 9.5 * sc, 0.08, -0.06);
        cBould = pushInstance(boulderIM, cBould, sx0, sz0, cosY, sinY, lx + 58, 1.2, lz - 34, rR * 5.0, 8.2 * sc, 5.2 * sc, 7.6 * sc, -0.05, 0.09);
        cBould = pushInstance(boulderIM, cBould, sx0, sz0, cosY, sinY, lx + 82, 0.8, lz + 8, rO * 4.0, 6.4 * sc, 4.1 * sc, 5.8 * sc, 0.04, 0.05);

        // Grounded beach palms tucked cleanly onto dry golden sand slope (clear of main cliff face)
        const beachPalms = [
          { dx: 18, dz: -18, ry: 0.25, s: 1.04 },
          { dx: 22, dz: 6, ry: -0.32, s: 1.14 },
          { dx: 17, dz: 26, ry: 0.48, s: 0.96 }
        ];
        for (let k = 0; k < beachPalms.length; k++) {
          const ps = beachPalms[k];
          const jz = (hash2i(slotIdx * 13 + k, 7) - 0.5) * 4;
          cPalm = pushGroundedPalm(cPalm, beachIM, bIdx, sx0, sz0, cosY, sinY, lx + ps.dx * sc, 2.8, lz + (ps.dz + jz) * sc, ps.ry, ps.s, 0.3, 8);
        }

        // Grounded cliff-top palms crowning terraced mossy ledges
        const cliffPalms = [
          { im: headlandIM, idx: hIdx, dx: -16, dz: 26, ry: -0.45, s: 1.12 },
          { im: headlandIM, idx: hIdx, dx: -26, dz: -10, ry: 0.25, s: 1.20 },
          { im: headlandIM, idx: hIdx, dx: -44, dz: 14, ry: -0.15, s: 1.10 },
          { im: headlandIM, idx: h2Idx, dx: -12, dz: -62, ry: 0.65, s: 0.98 }
        ];
        for (let k = 0; k < cliffPalms.length; k++) {
          const ps = cliffPalms[k];
          cPalm = pushGroundedPalm(cPalm, ps.im, ps.idx, sx0, sz0, cosY, sinY, lx + ps.dx * sc, 42 * sc, lz + ps.dz * sc, ps.ry, ps.s, 0.6, 11);
        }
      } else if (leftKind === 'cliff_headland') {
        const lx = -(hw + 32 + rL * 24);
        const lz = (hash2i(slotIdx, 19) - 0.5) * 44;
        const sc = 0.95 + hash2i(slotIdx, 31) * 0.28;

        const hIdx = cHead;
        cHead = pushInstance(headlandIM, cHead, sx0, sz0, cosY, sinY, lx - 18, 0, lz, rL * 2.2, sc * 1.08, sc * 1.18, sc * 1.12);
        cHalo = pushInstance(haloIM, cHalo, sx0, sz0, cosY, sinY, lx + 12, 0, lz, 0, 152 * sc, 1, 162 * sc);
        cBould = pushInstance(boulderIM, cBould, sx0, sz0, cosY, sinY, lx + 46, 1.4, lz + 26, rL * 5.0, 9.5 * sc, 5.8 * sc, 8.2 * sc);
        cBould = pushInstance(boulderIM, cBould, sx0, sz0, cosY, sinY, lx + 38, 1.0, lz - 30, rR * 5.0, 7.8 * sc, 4.6 * sc, 6.8 * sc);

        const pSpots = [
          { dx: -16, dz: 10, ry: 0.3, s: 1.08 },
          { dx: -26, dz: -14, ry: -0.5, s: 1.14 },
          { dx: -4, dz: 22, ry: 0.75, s: 0.96 }
        ];
        for (let k = 0; k < pSpots.length; k++) {
          const ps = pSpots[k];
          cPalm = pushGroundedPalm(cPalm, headlandIM, hIdx, sx0, sz0, cosY, sinY, lx + ps.dx * sc, 44 * sc, lz + ps.dz * sc, ps.ry, ps.s, 0.6, 11);
        }
      } else if (leftKind === 'sea_stacks') {
        const lx = -(hw + 22 + rL * 30);
        const lz = (hash2i(slotIdx, 19) - 0.5) * 48;
        const sc = 0.95 + rR * 0.3;
        const sIdx = cStack;
        cStack = pushInstance(seaStackIM, cStack, sx0, sz0, cosY, sinY, lx, 0, lz, rL * 6.28, sc * 1.1, sc * 1.15, sc);
        cStack = pushInstance(seaStackIM, cStack, sx0, sz0, cosY, sinY, lx + 34, -2, lz - 32, rR * 6.28, sc * 0.68, sc * 0.72, sc * 0.68);
        cHalo = pushInstance(haloIM, cHalo, sx0, sz0, cosY, sinY, lx + 14, 0, lz - 12, 0, 118 * sc, 1, 134 * sc);
        cPalm = pushGroundedPalm(cPalm, seaStackIM, sIdx, sx0, sz0, cosY, sinY, lx, 32 * sc, lz, 0.3, 0.98, 0.5, 10);
      } else if (leftKind === 'reef_rocks') {
        const lx = -(hw + 14 + rL * 24);
        const lz = (hash2i(slotIdx, 19) - 0.5) * 44;
        cBould = pushInstance(boulderIM, cBould, sx0, sz0, cosY, sinY, lx, 2.2, lz, rL * 6.0, 14, 8.8, 12);
        cBould = pushInstance(boulderIM, cBould, sx0, sz0, cosY, sinY, lx + 20, 1.4, lz + 18, rR * 6.0, 9.5, 5.8, 8.4);
        cHalo = pushInstance(haloIM, cHalo, sx0, sz0, cosY, sinY, lx + 8, 0, lz + 6, 0, 88, 1, 96);
      }

      // ---- RIGHT ARCHIPELAGO (kept low & airy so open sea & sun glitter shine!) ----
      if (rightKind === 'sea_stacks') {
        const rx = hw + 38 + rR * 32;
        const rz = (hash2i(slotIdx, 61) - 0.5) * 52;
        const sc = 0.85 + hash2i(slotIdx, 71) * 0.28;
        const sIdx = cStack;
        cStack = pushInstance(seaStackIM, cStack, sx0, sz0, cosY, sinY, rx, -2, rz, rR * 6.28, sc, sc * 0.88, sc * 0.95);
        cHalo = pushInstance(haloIM, cHalo, sx0, sz0, cosY, sinY, rx, 0, rz, 0, 108 * sc, 1, 114 * sc);
        cBould = pushInstance(boulderIM, cBould, sx0, sz0, cosY, sinY, rx - 28, 1.2, rz + 18, rO * 5.0, 8.8 * sc, 5.5 * sc, 7.6 * sc);
        cPalm = pushGroundedPalm(cPalm, seaStackIM, sIdx, sx0, sz0, cosY, sinY, rx + 2, 24 * sc, rz, 2.8, 0.92, 0.5, 10);
      } else if (rightKind === 'reef_rocks') {
        const rx = hw + 28 + rR * 34;
        const rz = (hash2i(slotIdx, 61) - 0.5) * 50;
        const sc = 0.92 + hash2i(slotIdx, 71) * 0.22;
        cBould = pushInstance(boulderIM, cBould, sx0, sz0, cosY, sinY, rx, 2.4, rz, rR * 6.0, 14 * sc, 8.6 * sc, 12 * sc);
        cBould = pushInstance(boulderIM, cBould, sx0, sz0, cosY, sinY, rx - 22, 1.3, rz + 14, rL * 6.0, 9.2 * sc, 5.4 * sc, 8.0 * sc);
        const sIdx = cStack;
        cStack = pushInstance(seaStackIM, cStack, sx0, sz0, cosY, sinY, rx + 18, -5, rz - 14, rO * 6.28, sc * 0.52, sc * 0.45, sc * 0.52);
        cHalo = pushInstance(haloIM, cHalo, sx0, sz0, cosY, sinY, rx, 0, rz, 0, 96 * sc, 1, 102 * sc);
        cPalm = pushGroundedPalm(cPalm, seaStackIM, sIdx, sx0, sz0, cosY, sinY, rx + 18, 9.5 * sc, rz - 14, 2.5, 0.80, 0.4, 8);
      }

      // ---- OUTER FAR-LEFT ISLAND SILHOUETTES (leaves right sun-glitter lane wide open!) ----
      if (rO > 0.42) {
        const ox = -(hw + 320 + hash2i(slotIdx, 101) * 280);
        const oz = (hash2i(slotIdx, 103) - 0.5) * 90;
        const osc = 1.25 + hash2i(slotIdx, 109) * 0.90;
        cHead = pushInstance(headlandIM, cHead, sx0, sz0, cosY, sinY, ox, -3, oz, rO * 6.28, osc, osc * 0.78, osc);
      }
    }

    headlandIM.count = cHead;
    seaStackIM.count = cStack;
    beachIM.count = cBeach;
    haloIM.count = cHalo;
    boulderIM.count = cBould;
    palmTrunkIM.count = cPalm;
    palmFrondIM.count = cPalm;

    headlandIM.instanceMatrix.needsUpdate = true;
    seaStackIM.instanceMatrix.needsUpdate = true;
    beachIM.instanceMatrix.needsUpdate = true;
    haloIM.instanceMatrix.needsUpdate = true;
    boulderIM.instanceMatrix.needsUpdate = true;
    palmTrunkIM.instanceMatrix.needsUpdate = true;
    palmFrondIM.instanceMatrix.needsUpdate = true;
  }

  function applyBiomeVisuals(b) {
    // Sync scene fog for jet, warships & effects
    scene.fog.color.setHex(b.fogColor);
    scene.fog.near = b.fogNear || WORLD.FOG_NEAR;
    scene.fog.far = b.fogFar || WORLD.FOG_FAR;

    _sunDirVec.set(b.sunDir[0], b.sunDir[1], b.sunDir[2]).normalize();

    // Lights
    sunLight.color.setHex(b.sunColor);
    sunLight.intensity = b.sunIntensity;
    hemiLight.color.setHex(b.hemiSky);
    hemiLight.groundColor.setHex(b.hemiGround);
    hemiLight.intensity = b.hemiIntensity;
    fillLight.color.setHex(b.rimColor);
    fillLight.intensity = b.rimIntensity * 0.95;

    // Shared uniforms automatically update clouds, volcano arcs, beach, palms
    sharedEnvUniforms.uSunDir.value.copy(_sunDirVec);
    sharedEnvUniforms.uSunGlow.value.setHex(b.sunGlow);
    sharedEnvUniforms.uCloudColor.value.setHex(b.cloudColor);
    sharedEnvUniforms.uCloudShadow.value.setHex(b.cloudShadow);
    sharedEnvUniforms.uSkyHorizon.value.setHex(b.skyHorizon);
    sharedEnvUniforms.uMountainFar.value.setHex(b.mountainFar !== undefined ? b.mountainFar : b.outerRidge);
    sharedEnvUniforms.uFogColor.value.setHex(b.fogColor);
    sharedEnvUniforms.uFogNear.value = b.fogNear || WORLD.FOG_NEAR;
    sharedEnvUniforms.uFogFar.value = b.fogFar || WORLD.FOG_FAR;
    sharedEnvUniforms.uWaterFoam.value.setHex(b.waterFoam);
    sharedEnvUniforms.uFoliageMain.value.setHex(b.foliageMain);
    sharedEnvUniforms.uFoliageAlt.value.setHex(b.foliageAlt);

    // Sky uniforms
    const su = skyBundle.uniforms;
    su.uSkyZenith.value.setHex(b.skyZenith);
    su.uSkyMid.value.setHex(b.skyMid);
    su.uSkyHorizon.value.setHex(b.skyHorizon);
    su.uCloudColor.value.setHex(b.cloudColor);
    su.uSunDir.value.copy(_sunDirVec);
    su.uSunColor.value.setHex(b.sunColor);
    su.uSunGlow.value.setHex(b.sunGlow);
    su.uSunDiscSize.value = b.sunDiscSize;
    su.uAuroraStrength.value = b.auroraStrength || 0;
    su.uStarStrength.value = b.starStrength || 0;

    // Ocean uniforms
    const wu = waterBundle.uniforms;
    wu.uWaterDeep.value.setHex(b.waterDeep);
    wu.uWaterMid.value.setHex(b.waterMid !== undefined ? b.waterMid : b.waterDeep);
    wu.uWaterShallow.value.setHex(b.waterShallow);
    wu.uWaterHighlight.value.setHex(b.waterHighlight);
    wu.uWaterFoam.value.setHex(b.waterFoam);
    wu.uWaterGlint.value.setHex(b.waterGlint);
    wu.uSkyHorizon.value.setHex(b.skyHorizon);
    wu.uSkyZenith.value.setHex(b.skyZenith);
    wu.uSunDir.value.copy(_sunDirVec);
    wu.uSunColor.value.setHex(b.sunColor);
    wu.uSunGlow.value.setHex(b.sunGlow);
    wu.uFogColor.value.setHex(b.fogColor);
    wu.uFogNear.value = b.fogNear || WORLD.FOG_NEAR;
    wu.uFogFar.value = b.fogFar || WORLD.FOG_FAR;
    wu.uWaveHeight.value = b.waveHeight;
    wu.uWaveSpeed.value = b.waveSpeed;
    wu.uFresnelPower.value = b.fresnelPower;
    wu.uWaterRoughness.value = b.waterRoughness;

    // Cliff & boulder uniforms
    const cu = cliffBundle.uniforms;
    cu.uWallBase.value.setHex(b.wallBase);
    cu.uWallMid.value.setHex(b.wallMid);
    cu.uWallRidge.value.setHex(b.wallRidge);
    cu.uFoliageMain.value.setHex(b.foliageMain);
    cu.uFoliageAlt.value.setHex(b.foliageAlt);
    cu.uWaterShallow.value.setHex(b.waterShallow);
    cu.uSunDir.value.copy(_sunDirVec);
    cu.uSunColor.value.setHex(b.sunColor);
    cu.uSkyHorizon.value.setHex(b.skyHorizon);
    cu.uFogColor.value.setHex(b.fogColor);
    cu.uFogNear.value = b.fogNear || WORLD.FOG_NEAR;
    cu.uFogFar.value = b.fogFar || WORLD.FOG_FAR;

    // Beach uniforms
    const sandHex = b.sandColor !== undefined ? b.sandColor : 0xe5cb8d;
    beachBundle.uniforms.uSandColor.value.setHex(sandHex);
    beachBundle.uniforms.uSandWet.value.setHex(sandHex).multiplyScalar(0.76);
  }

  function update(dt, s, jetWorldPos, lateralOffset, speed, elapsed) {
    const safeS = Math.max(0, s || 0);
    const t = typeof elapsed === 'number' ? elapsed : 0;
    const spd = typeof speed === 'number' ? speed : WORLD.BASE_SPEED;

    track.sample(safeS, _trackSample);
    getBiomeBlendState(safeS, _biomeState);
    lerpBiome(BIOMES[_biomeState.index], BIOMES[_biomeState.nextIndex], _biomeState.blend, _blendedBiome);
    applyBiomeVisuals(_blendedBiome);

    sharedEnvUniforms.uTime.value = t;
    waterBundle.uniforms.uTime.value = t;
    skyBundle.uniforms.uTime.value = t;
    sunbeamBundle.uniforms.uTime.value = t;
    cliffBundle.uniforms.uTime.value = t;

    const jx = jetWorldPos ? jetWorldPos.x : _trackSample.x;
    const jy = jetWorldPos ? jetWorldPos.y : WORLD.ALTITUDE;
    const jz = jetWorldPos ? jetWorldPos.z : _trackSample.z;

    // Sky dome, cloud banks, distant volcanoes & far horizon skirt track jet smoothly
    skyMesh.position.set(jx, Math.max(0, jy * 0.25), jz);
    skirtMesh.position.set(jx, WATER_Y - 1.8, jz);

    cloudRingGroup.position.set(jx, WATER_Y, jz);
    cloudRingGroup.rotation.y = _trackSample.yaw * 0.28 + Math.sin(t * 0.015) * 0.012;

    volcanoRingGroup.position.set(jx, WATER_Y, jz);
    volcanoRingGroup.rotation.y = _trackSample.yaw * 0.42;

    // World-space XZ snapped ocean centered strongly ahead of jet — ZERO wave swimming!
    const aheadX = jx + _trackSample.tx * 1150;
    const aheadZ = jz + _trackSample.tz * 1150;
    const snapX = Math.floor(aheadX / OCEAN_SNAP) * OCEAN_SNAP;
    const snapZ = Math.floor(aheadZ / OCEAN_SNAP) * OCEAN_SNAP;
    oceanMesh.position.set(snapX, WATER_Y, snapZ);
    waterBundle.uniforms.uOceanOffset.value.set(snapX, snapZ);

    // Tight ±130m shadow frustum tracking jet ONLY
    sunLight.position.set(
      jx + _sunDirVec.x * 200,
      Math.max(80, jy + _sunDirVec.y * 200),
      jz + _sunDirVec.z * 200
    );
    sunLight.target.position.set(jx + _trackSample.tx * 45, 6, jz + _trackSample.tz * 45);
    sunLight.target.updateMatrixWorld();

    fillLight.position.set(jx - _sunDirVec.x * 160, 72, jz - _sunDirVec.z * 160);

    // Top-right diagonal volumetric sunbeams (softly attenuated in dusk / glacier night)
    const beamFade = clampNum(
      1.0 - (_blendedBiome.starStrength || 0) * 1.4 - (_blendedBiome.auroraStrength || 0) * 1.0,
      0,
      1
    );
    sunbeamMesh.visible = beamFade > 0.04;
    if (sunbeamMesh.visible) {
      sunbeamBundle.uniforms.uColor.value.setHex(_blendedBiome.sunGlow || 0xfff1c2);
      sunbeamBundle.uniforms.uStrength.value = (0.20 + 0.04 * Math.sin(t * 0.75)) * beamFade;
      const px = jx + _trackSample.tx * 1750 + _trackSample.rx * 650;
      const pz = jz + _trackSample.tz * 1750 + _trackSample.rz * 650;
      sunbeamMesh.position.set(px, 460, pz);
      sunbeamMesh.rotation.set(0, _trackSample.yaw, 0);
    }

    // Rebuild instanced archipelago ONLY when crossing a 310m track slot boundary!
    const centerSlot = Math.floor(safeS / SLOT_LEN);
    if (centerSlot !== lastCenterSlot) {
      lastCenterSlot = centerSlot;
      rebuildArchipelagoInstances(centerSlot);
    }

    // Update 28 peripheral 900 m/s speed streaks (single InstancedMesh draw call)
    const speedRatio = clampNum(spd / Math.max(1, WORLD.BASE_SPEED), 0, 1.35);
    streakMat.opacity = clampNum((speedRatio - 0.35) * 0.28, 0, 0.26);
    streakIM.visible = streakMat.opacity > 0.01;
    if (streakIM.visible) {
      const stretch = 0.72 + speedRatio * 1.15;
      _euler.set(0, _trackSample.yaw, 0, 'YXZ');
      _quat.setFromEuler(_euler);
      _scale.set(1, 1, stretch);
      for (let i = 0; i < STREAK_COUNT; i++) {
        const st = streakData[i];
        const cycle = (t * spd * 0.65 + st.offset) % 920;
        const aheadDist = 660 - cycle;
        _pos.set(
          _trackSample.x + _trackSample.tx * aheadDist + _trackSample.rx * st.lat,
          st.y,
          _trackSample.z + _trackSample.tz * aheadDist + _trackSample.rz * st.lat
        );
        _m.compose(_pos, _quat, _scale);
        streakIM.setMatrixAt(i, _m);
      }
      streakIM.instanceMatrix.needsUpdate = true;
    }

    initialized = true;
  }

  function reset() {
    lastCenterSlot = -999999;
    initialized = false;
    update(0, 0, { x: 0, y: WORLD.ALTITUDE, z: 0 }, 0, WORLD.BASE_SPEED, 0);
  }

  function checkCollision(s, lateralOffset, halfSpan) {
    const safeS = Math.max(0, s || 0);
    track.sample(safeS, _collSample);
    const span = typeof halfSpan === 'number' ? halfSpan : 4.8;
    const forgivingHalf = _collSample.halfWidth + 8.0;
    if (Math.abs(lateralOffset) + span > forgivingHalf) {
      const side = lateralOffset >= 0 ? 1 : -1;
      const hitLat = side * forgivingHalf;
      const nxRaw = -side * _collSample.rx;
      const nzRaw = -side * _collSample.rz;
      const nyRaw = 0.12;
      const inv = 1 / (Math.hypot(nxRaw, nyRaw, nzRaw) || 1);
      return {
        side,
        x: _collSample.x + _collSample.rx * hitLat,
        y: WORLD.ALTITUDE,
        z: _collSample.z + _collSample.rz * hitLat,
        nx: nxRaw * inv,
        ny: nyRaw * inv,
        nz: nzRaw * inv,
        kind: 'wall'
      };
    }
    return null;
  }

  function getWallProximity(s, lateralOffset, halfSpan) {
    const safeS = Math.max(0, s || 0);
    track.sample(safeS, _proxSample);
    const span = typeof halfSpan === 'number' ? halfSpan : 4.8;
    const gap = _proxSample.halfWidth + 8.0 - (Math.abs(lateralOffset) + span);
    const warnDist = 36.0;
    if (gap >= warnDist) return 0;
    if (gap <= 0) return 1;
    const t = 1 - gap / warnDist;
    return t * t * (3 - 2 * t);
  }

  function getCurrentBiome(s) {
    const st = getBiomeBlendState(Math.max(0, s || 0), _biomeState);
    const b = BIOMES[st.activeIndex];
    return {
      index: st.activeIndex,
      id: b.id,
      name: b.name,
      accent: b.accent,
      blend: st.blend,
      nextIndex: st.nextIndex,
      portalProximity: st.portalProximity,
      biomeProgress: st.biomeProgress
    };
  }

  function getSunDirection() {
    return _sunDirVec.clone();
  }

  function dispose() {
    scene.remove(rootGroup);
    const instanced = [
      headlandIM, seaStackIM, beachIM, haloIM,
      boulderIM, palmTrunkIM, palmFrondIM, streakIM
    ];
    for (let i = 0; i < instanced.length; i++) {
      if (instanced[i] && typeof instanced[i].dispose === 'function') {
        instanced[i].dispose();
      }
    }
    for (let i = 0; i < disposables.length; i++) {
      const item = disposables[i];
      if (item && typeof item.dispose === 'function') {
        item.dispose();
      }
    }
    disposables.length = 0;
  }

  if (!initialized) {
    reset();
  }

  return {
    update,
    reset,
    checkCollision,
    getWallProximity,
    getCurrentBiome,
    getSunDirection,
    dispose
  };
}
