/**
 * WebGPU / TSL 5-biome curving coastal & canyon world engine for AERO COAST v2.
 * Zero raw GLSL ShaderMaterial — uses Three.js NodeMaterials & TSL exclusively
 * so rendering works seamlessly on both WebGPU (WGSL) and WebGL2 fallback.
 */
import * as TSL from 'three/tsl';
import { BIOMES, getBiomeBlendState, lerpBiome } from './biomes.js';

const {
  Fn,
  uniform,
  uv,
  positionLocal,
  positionGeometry,
  positionWorld,
  normalWorld,
  cameraPosition,
  time,
  sin,
  cos,
  mix,
  pow,
  max,
  min,
  clamp,
  smoothstep,
  normalize,
  dot,
  reflect,
  abs,
  floor,
  fract,
  length,
  sqrt,
  exp,
  vec2,
  vec3,
  vec4,
  float,
  texture,
  varying
} = TSL;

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

function hash3i(a, b, c) {
  let h =
    Math.imul(a | 0, 374761393) +
    Math.imul(b | 0, 668265263) +
    Math.imul(c | 0, 2147483647);
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function clampNum(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function createFallbackTexture(THREE, r, g, b, srgb = false) {
  const data = new Uint8Array([r, g, b, 255, r, g, b, 255, r, g, b, 255, r, g, b, 255]);
  const tex = new THREE.DataTexture(data, 2, 2);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Computes the TSL procedural 4-octave Gerstner-like rolling ocean surface height
 * in strictly world-space XZ so waves never slide or pop while flying at 305 m/s.
 */
function buildWaterMaterial(THREE, textures, fallbackNormal, fallbackFoam) {
  const waterNormalTex = textures.waterNormal || fallbackNormal;
  const foamTex = textures.foamMap || fallbackFoam;

  const uTime = uniform(0);
  const uWaveHeight = uniform(1.0);
  const uWaveSpeed = uniform(1.1);
  const uWaterDeep = uniform(new THREE.Color(0x063d68));
  const uWaterShallow = uniform(new THREE.Color(0x1493a8));
  const uWaterHighlight = uniform(new THREE.Color(0x52c7cc));
  const uWaterFoam = uniform(new THREE.Color(0xf6fbfd));
  const uWaterGlint = uniform(new THREE.Color(0xffe6b0));
  const uSkyHorizon = uniform(new THREE.Color(0xf9dfc0));
  const uSkyZenith = uniform(new THREE.Color(0x155ca8));
  const uSunDir = uniform(new THREE.Vector3(0.56, 0.34, -0.75).normalize());
  const uSunColor = uniform(new THREE.Color(0xffe6b5));
  const uSunGlow = uniform(new THREE.Color(0xffb366));
  const uFogColor = uniform(new THREE.Color(0xe8d9c4));
  const uFogNear = uniform(210);
    const uFogFar = uniform(900);
    const uFresnelPower = uniform(3.2);
    const uWaterRoughness = uniform(0.14);
    const uOceanOffset = uniform(new THREE.Vector2(0, 0));
  const uDuskCool = uniform(0.0);

  // Four directional ocean swells with wavelengths >= 24m (clean Nyquist on ~11m vertex grid)
  const d1 = vec2(0.84, 0.54);
  const d2 = vec2(-0.56, 0.83);
  const d3 = vec2(0.32, -0.95);
  const d4 = vec2(-0.91, -0.41);

  const evalWaveHeight = (xz, t) => {
    const p1 = dot(xz, d1).mul(0.056).add(t.mul(1.32));
    const p2 = dot(xz, d2).mul(0.104).add(t.mul(1.78));
    const p3 = dot(xz, d3).mul(0.175).add(t.mul(2.35));
    const p4 = dot(xz, d4).mul(0.248).add(t.mul(2.95));

    // Sharpened Gerstner-like wave crests via slightly peaked sine profile
    const w1 = sin(p1).mul(0.50).add(sin(p1.mul(2.0).sub(0.5)).mul(0.09));
    const w2 = sin(p2).mul(0.28).add(sin(p2.mul(2.0).sub(0.4)).mul(0.06));
    const w3 = sin(p3).mul(0.15);
    const w4 = sin(p4).mul(0.09);

    return w1.add(w2).add(w3).add(w4).mul(uWaveHeight);
  };

  // Evaluate analytic wave slopes in world XZ (matches displaced geometry smoothly)
  const evalWaveSlope = (xz, t) => {
    const p1 = dot(xz, d1).mul(0.056).add(t.mul(1.32));
    const p2 = dot(xz, d2).mul(0.104).add(t.mul(1.78));
    const p3 = dot(xz, d3).mul(0.175).add(t.mul(2.35));
    const p4 = dot(xz, d4).mul(0.248).add(t.mul(2.95));

    const c1 = cos(p1).mul(0.0280).add(cos(p1.mul(2.0).sub(0.5)).mul(0.0101));
    const c2 = cos(p2).mul(0.0291).add(cos(p2.mul(2.0).sub(0.4)).mul(0.0125));
    const c3 = cos(p3).mul(0.0262);
    const c4 = cos(p4).mul(0.0223);

    const sx = d1.x.mul(c1).add(d2.x.mul(c2)).add(d3.x.mul(c3)).add(d4.x.mul(c4)).mul(uWaveHeight);
    const sz = d1.y.mul(c1).add(d2.y.mul(c2)).add(d3.y.mul(c3)).add(d4.y.mul(c4)).mul(uWaveHeight);
    return vec2(sx, sz);
  };

  // World-space XZ computed from local plane coords + snapped offset uniform
  const worldXZVertex = positionLocal.xz.add(uOceanOffset);
  const tScaled = uTime.mul(uWaveSpeed);

  // Subtle distance attenuation so distant waves merge cleanly into calm horizon
  const distToCamVert = length(worldXZVertex.sub(cameraPosition.xz));
  const waveAtten = float(1.0).sub(smoothstep(float(280.0), float(760.0), distToCamVert));
  const dispY = evalWaveHeight(worldXZVertex, tScaled).mul(waveAtten);

  // Slight horizontal Gerstner chop for organic rolling crests
  const chopX = sin(dot(worldXZVertex, d1).mul(0.056).add(tScaled.mul(1.32)))
    .mul(uWaveHeight)
    .mul(0.32)
    .mul(waveAtten);
  const chopZ = sin(dot(worldXZVertex, d2).mul(0.104).add(tScaled.mul(1.78)))
    .mul(uWaveHeight)
    .mul(0.28)
    .mul(waveAtten);

  const displacedPos = vec3(
    positionLocal.x.add(chopX),
    positionLocal.y.add(dispY),
    positionLocal.z.add(chopZ)
  );

  // Pass exact world XZ and normalized crest height cleanly to fragment stage
  const vWorldPos = varying(
    vec3(worldXZVertex.x.add(chopX), dispY, worldXZVertex.y.add(chopZ)),
    'vWaterWorldPos'
  );
  const vCrest = varying(dispY, 'vWaterCrest');

  const colorNode = Fn(() => {
    const wxz = vWorldPos.xz;
    const viewVec = cameraPosition.sub(vWorldPos);
    const dist = length(viewVec);
    const V = normalize(viewVec);
    const L = normalize(uSunDir);

    // Distance fade to prevent high-frequency shimmer past mid-range
    const detailFade = float(1.0).sub(smoothstep(float(140.0), float(640.0), dist));
    const microFade = float(1.0).sub(smoothstep(float(40.0), float(290.0), dist));

    // Analytic rolling wave slope
    const baseSlope = evalWaveSlope(wxz, tScaled).mul(1.65);

    // 4 counter-rotating scrolling procedural normal map layers in WORLD SPACE (zero grid!)
    const uvA = wxz.mul(0.0145).add(vec2(tScaled.mul(0.022), tScaled.mul(0.016)));
    const uvB = vec2(
      wxz.x.mul(0.80).sub(wxz.y.mul(0.60)),
      wxz.x.mul(0.60).add(wxz.y.mul(0.80))
    ).mul(0.028).add(vec2(tScaled.mul(-0.031), tScaled.mul(0.024)));
    const uvC = vec2(
      wxz.x.mul(-0.62).sub(wxz.y.mul(0.78)),
      wxz.x.mul(0.78).sub(wxz.y.mul(0.62))
    ).mul(0.056).add(vec2(tScaled.mul(0.042), tScaled.mul(-0.038)));
    const uvD = wxz.mul(0.118).add(vec2(tScaled.mul(-0.055), tScaled.mul(-0.048)));

    const nA = texture(waterNormalTex, uvA).rgb.mul(2.0).sub(1.0);
    const nB = texture(waterNormalTex, uvB).rgb.mul(2.0).sub(1.0);
    const nC = texture(waterNormalTex, uvC).rgb.mul(2.0).sub(1.0);
    const nD = texture(waterNormalTex, uvD).rgb.mul(2.0).sub(1.0);

    const rippleXY = nA.xy.mul(0.38)
      .add(nB.xy.mul(0.34))
      .add(nC.xy.mul(0.24).mul(detailFade))
      .add(nD.xy.mul(0.18).mul(microFade));

    const chopAmp = float(0.28).add(uWaterRoughness.mul(0.85));
    const nx = baseSlope.x.negate().add(rippleXY.x.mul(chopAmp));
    const nz = baseSlope.y.negate().add(rippleXY.y.mul(chopAmp));
    const N = normalize(vec3(nx, float(1.0), nz));

    // Energy-conserving Schlick Fresnel
    const NdotV = clamp(dot(N, V), float(0.0), float(1.0));
    const f0 = mix(float(0.06), float(0.028), clamp(uWaterRoughness.mul(4.0), float(0.0), float(1.0)));
    const fresnel = f0.add(
      float(1.0).sub(f0).mul(pow(max(float(1.0).sub(NdotV), float(0.0001)), uFresnelPower))
    );

    // Rich deep-to-shallow ocean body absorption + crest subsurface turquoise/emerald/copper scatter
    const crestNorm = clamp(vCrest.div(max(uWaveHeight, float(0.2))).mul(0.55).add(0.45), float(0.0), float(1.0));
    const bodyBase = mix(uWaterDeep, uWaterShallow, pow(max(crestNorm, float(0.0001)), float(1.45)).mul(0.78));

    // Subsurface glow when looking across wave crests back toward sun
    const backLight = pow(max(dot(V, L.negate()), float(0.0001)), float(3.2));
    const sunThroughCrest = pow(max(crestNorm, float(0.0001)), float(2.2))
      .mul(float(0.42).add(backLight.mul(0.75)))
      .mul(max(dot(N, L).mul(0.45).add(0.55), float(0.0)));
    const subColor = mix(
      mix(uWaterShallow, uWaterHighlight, float(0.68)),
      vec3(0.04, 0.44, 0.78),
      uDuskCool.mul(0.85)
    );
    const deepTint = mix(bodyBase, vec3(0.008, 0.038, 0.135), uDuskCool.mul(0.82));
    const waterBody = deepTint.add(subColor.mul(sunThroughCrest).mul(mix(float(0.62), float(0.68), uDuskCool)));

    // Reflected sky dome gradient (deep glassy sapphire-cyan-indigo in dusk_skyline!)
    const R = normalize(reflect(V.negate(), N));
    const reflElev = clamp(R.y, float(0.0), float(1.0));
    const reflSkyDay = mix(uSkyHorizon, uSkyZenith, pow(max(reflElev, float(0.0001)), float(0.58)));
    const reflSkyDusk = mix(
      vec3(0.03, 0.18, 0.46),
      vec3(0.11, 0.06, 0.32),
      pow(max(reflElev, float(0.0001)), float(0.65))
    ).add(vec3(0.03, 0.28, 0.44).mul(pow(max(float(1.0).sub(reflElev), float(0.0001)), float(2.6))).mul(0.48));
    const reflSkyBase = mix(reflSkyDay, reflSkyDusk, uDuskCool.mul(0.95));
    const reflSunDot = max(dot(R, L), float(0.0));
    const reflMie = pow(max(reflSunDot, float(0.0001)), mix(float(7.5), float(26.0), uDuskCool))
      .mul(mix(float(0.68), float(0.16), uDuskCool));
    const reflColor = reflSkyBase.add(uSunGlow.mul(reflMie));

    // Dual-lobe crisp sun glitter path (narrow sapphire-amber sparkle in dusk_skyline, zero tan wash)
    const sheenPow = mix(float(28.0), float(22.0), clamp(uWaterRoughness.mul(3.5), float(0.0), float(1.0)));
    const glintPow = mix(float(320.0), float(140.0), clamp(uWaterRoughness.mul(4.5), float(0.0), float(1.0)));
    const specBroad = pow(max(reflSunDot, float(0.0001)), sheenPow).mul(mix(float(0.55), float(0.10), uDuskCool));
    const specSharp = pow(max(reflSunDot, float(0.0001)), glintPow).mul(mix(float(2.45), float(1.85), uDuskCool));
    const duskGlintTint = mix(uWaterGlint, vec3(0.35, 0.82, 1.0), uDuskCool.mul(0.75));
    const duskCoreTint = mix(uSunColor, vec3(0.82, 0.92, 1.0), uDuskCool.mul(0.55));
    const sunSpecular = duskGlintTint.mul(specBroad).add(duskCoreTint.mul(specSharp));

    // Combine body & Fresnel sky reflection + dual-lobe specular
    const surfaceCol = mix(waterBody, reflColor, clamp(fresnel.mul(0.92).add(0.08), float(0.0), float(0.92)))
      .add(sunSpecular.mul(float(0.65).add(detailFade.mul(0.35))));

    // Lacy scrolling crest foam & crisp wind streaks (anchored in worldXZ!)
    const fUv1 = wxz.mul(0.032).add(vec2(tScaled.mul(0.038), tScaled.mul(-0.021)));
    const fUv2 = wxz.mul(0.072).add(vec2(tScaled.mul(-0.029), tScaled.mul(0.034)));
    const foamSample = texture(foamTex, fUv1).r.mul(0.62).add(texture(foamTex, fUv2).r.mul(0.48));
    const rippleBoost = clamp(abs(rippleXY.x).add(abs(rippleXY.y)).mul(0.42), float(0.0), float(0.65));
    const foamMask = smoothstep(
      float(0.66),
      float(1.05),
      crestNorm.mul(0.88).add(foamSample.mul(0.44)).add(rippleBoost.mul(0.28))
    ).mul(float(0.52).add(detailFade.mul(0.48)));
    const crestHighlight = mix(surfaceCol, uWaterFoam, foamMask.mul(mix(float(0.62), float(0.38), uDuskCool)));

    // Seamless directional horizon fog blending perfectly into sky dome
    const fogFactor = smoothstep(uFogNear, uFogFar, dist);
    const viewHorizSun = max(dot(normalize(V.negate()), L), float(0.0));
    const fogWarmMix = mix(mix(uSkyHorizon, uSunGlow, float(0.28)), vec3(0.08, 0.16, 0.34), uDuskCool.mul(0.88));
    const horizonFogCol = mix(uFogColor, fogWarmMix, pow(max(viewHorizSun, float(0.0001)), float(4.0)).mul(0.45));
    return mix(crestHighlight, horizonFogCol, fogFactor);
  })();

  const material = new THREE.MeshBasicNodeMaterial();
  material.positionNode = displacedPos;
  material.colorNode = colorNode;
  material.fog = false;
  material.depthWrite = true;

  return {
    material,
    uniforms: {
      uTime,
      uWaveHeight,
      uWaveSpeed,
      uWaterDeep,
      uWaterShallow,
      uWaterHighlight,
      uWaterFoam,
      uWaterGlint,
      uSkyHorizon,
      uSkyZenith,
      uSunDir,
      uSunColor,
      uSunGlow,
      uFogColor,
      uFogNear,
      uFogFar,
      uFresnelPower,
      uWaterRoughness,
      uOceanOffset,
      uDuskCool
    }
  };
}

/**
 * Distant ocean horizon skirt at Y = -1.2 so the sea never ends in a visible edge
 * even at extreme chase camera angles.
 */
function buildHorizonSkirtMaterial(THREE, waterUniforms) {
  const colorNode = Fn(() => {
    const viewDir = normalize(positionWorld.sub(cameraPosition));
    const sunDot = max(dot(viewDir, normalize(waterUniforms.uSunDir)), float(0.0));
    const hazeCol = mix(
      waterUniforms.uFogColor,
      mix(waterUniforms.uSkyHorizon, waterUniforms.uSunGlow, float(0.28)),
      pow(max(sunDot, float(0.0001)), float(4.0)).mul(0.45)
    );
    return hazeCol;
  })();

  const material = new THREE.MeshBasicNodeMaterial();
  material.colorNode = colorNode;
  material.fog = false;
  material.depthWrite = true;
  return material;
}

/**
 * TSL Atmospheric Sky Dome with Rayleigh/Mie scattering, crisp sun disc + halo,
 * drifting multi-layer procedural clouds, shimmering Arctic aurora curtains,
 * and twilight starfield.
 */
function buildSkyMaterial(THREE) {
  const uTime = uniform(0);
  const uSkyZenith = uniform(new THREE.Color(0x155ca8));
  const uSkyMid = uniform(new THREE.Color(0x4b99d9));
  const uSkyHorizon = uniform(new THREE.Color(0xf9dfc0));
  const uCloudColor = uniform(new THREE.Color(0xfff3e2));
  const uCloudShadow = uniform(new THREE.Color(0xb7c2d2));
  const uSunDir = uniform(new THREE.Vector3(0.56, 0.34, -0.75).normalize());
  const uSunColor = uniform(new THREE.Color(0xffe6b5));
  const uSunGlow = uniform(new THREE.Color(0xffb366));
  const uSunDiscSize = uniform(0.022);
  const uAuroraStrength = uniform(0.0);
  const uStarStrength = uniform(0.0);

  const colorNode = Fn(() => {
    const dir = normalize(positionLocal);
    const L = normalize(uSunDir);
    const elev = clamp(dir.y, float(-0.15), float(1.0));
    const posElev = max(elev, float(0.0));

    // Smooth 3-stop Rayleigh atmospheric gradient
    const lowerMix = pow(max(clamp(posElev.mul(2.8), float(0.0), float(1.0)), float(0.0001)), float(0.68));
    const upperMix = pow(max(clamp(posElev.sub(0.18).mul(1.22), float(0.0), float(1.0)), float(0.0001)), float(0.85));
    const skyBase = mix(uSkyHorizon, uSkyMid, lowerMix);
    const skyGrad = mix(skyBase, uSkyZenith, upperMix);

    // Subtle below-horizon warmth for crisp reflection continuity
    const horizonGlow = exp(abs(elev).negate().mul(11.0)).mul(0.24);
    let col = skyGrad.add(uSkyHorizon.mul(horizonGlow));

    // Mie sun scattering halo + sharp crisp sun disc
    const sunDot = max(dot(dir, L), float(0.0));
    const mieWide = pow(max(sunDot, float(0.0001)), float(6.0)).mul(0.32);
    const mieTight = pow(max(sunDot, float(0.0001)), float(42.0)).mul(0.68);
    const discInner = float(1.0).sub(uSunDiscSize.mul(0.6));
    const discOuter = float(1.0).sub(uSunDiscSize.mul(0.1));
    const sunDisc = smoothstep(discInner, discOuter, sunDot);
    col = col
      .add(uSunGlow.mul(mieWide))
      .add(uSunColor.mul(mieTight))
      .add(uSunColor.mul(sunDisc).mul(2.4));

    // Twilight starfield emerging gracefully in Arctic & Dusk Skyline (soft circular pinpoints)
    const starVis = uStarStrength.mul(smoothstep(float(0.08), float(0.38), posElev));
    const sGrid = dir.mul(128.0);
    const cell = floor(sGrid);
    const fLocal = fract(sGrid).sub(0.5);
    const h1 = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))).mul(43758.5453));
    const h2 = fract(sin(dot(cell, vec3(39.346, 11.135, 83.155))).mul(21345.1234));
    const h3 = fract(sin(dot(cell, vec3(73.156, 52.235, 9.151))).mul(19283.4712));
    const starOffset = vec3(h1, h2, h3).sub(0.5).mul(0.46);
    const starDist = length(fLocal.sub(starOffset));
    const pinCore = float(1.0).sub(smoothstep(float(0.025), float(0.145), starDist));
    const twinkle = sin(uTime.mul(2.4).add(h2.mul(40.0))).mul(0.28).add(0.72);
    const starKeep = smoothstep(float(0.925), float(0.945), h1);
    const starTint = mix(vec3(0.78, 0.90, 1.0), vec3(1.0, 0.93, 0.82), h3);
    col = col.add(starTint.mul(pinCore).mul(starKeep).mul(twinkle).mul(starVis).mul(2.1));

    // Shimmering Arctic Aurora Borealis curtains high across northern sky
    const auFade = uAuroraStrength
      .mul(smoothstep(float(0.05), float(0.24), posElev))
      .mul(float(1.0).sub(smoothstep(float(0.55), float(0.95), posElev)));
    const az = dir.x.mul(3.4).add(dir.z.mul(1.2));
    const waveA = sin(az.mul(1.8).add(uTime.mul(0.24))).mul(0.28)
      .add(sin(az.mul(4.1).sub(uTime.mul(0.35))).mul(0.14));
    const waveB = sin(az.mul(2.5).sub(uTime.mul(0.19)).add(1.6)).mul(0.22);
    const bandA = exp(abs(posElev.sub(0.30).sub(waveA.mul(0.18))).mul(-15.0));
    const bandB = exp(abs(posElev.sub(0.42).sub(waveB.mul(0.16))).mul(-19.0));
    const curtainRays = sin(az.mul(18.0).add(uTime.mul(0.65))).mul(0.35).add(0.65);
    const curtainRays2 = sin(az.mul(26.0).sub(uTime.mul(0.52))).mul(0.3).add(0.7);
    const auEmerald = vec3(0.14, 0.95, 0.72).mul(bandA).mul(curtainRays);
    const auCyanViolet = vec3(0.26, 0.68, 1.0).mul(bandB).mul(curtainRays2)
      .add(vec3(0.45, 0.25, 0.95).mul(bandB).mul(0.38));
    col = col.add(auEmerald.add(auCyanViolet).mul(auFade).mul(0.78));

    // Multi-layer drifting procedural cumulus clouds projected across upper dome
    const cloudPlaneY = max(posElev.add(0.16), float(0.10));
    const cUv1 = dir.xz.div(cloudPlaneY).mul(0.68).add(vec2(uTime.mul(0.012), uTime.mul(-0.007)));
    const cUv2 = dir.xz.div(cloudPlaneY).mul(1.42).add(vec2(uTime.mul(-0.008), uTime.mul(0.011)));
    const cUv3 = dir.xz.div(cloudPlaneY).mul(2.55).add(vec2(uTime.mul(0.005), uTime.mul(0.006)));

    const f1 = sin(cUv1.x.mul(2.0).add(sin(cUv1.y.mul(1.6).add(uTime.mul(0.03))))).mul(0.5).add(0.5);
    const f2 = sin(cUv1.y.mul(2.6).sub(cos(cUv1.x.mul(2.2)))).mul(0.5).add(0.5);
    const f3 = sin(cUv2.x.mul(3.1).add(cUv2.y.mul(2.4))).mul(0.5).add(0.5);
    const f4 = cos(cUv3.x.mul(3.8).sub(cUv3.y.mul(3.1))).mul(0.5).add(0.5);
    const cloudNoise = f1.mul(0.36).add(f2.mul(0.26)).add(f3.mul(0.24)).add(f4.mul(0.14));

    const cloudMask = smoothstep(float(0.47), float(0.75), cloudNoise)
      .mul(smoothstep(float(0.025), float(0.16), posElev))
      .mul(float(1.0).sub(smoothstep(float(0.80), float(1.0), posElev)));

    const sunRim = pow(max(sunDot, float(0.0001)), float(2.8)).mul(0.58).add(f3.mul(0.42));
    const cloudLight = clamp(sunRim.mul(1.08).add(f4.mul(0.24)).sub(0.06), float(0.0), float(1.0));
    const cloudCol = mix(uCloudShadow, uCloudColor, cloudLight)
      .add(uSunGlow.mul(pow(max(sunDot, float(0.0001)), float(8.0)).mul(0.52)));

    // Keep aurora/stars visible through wispy polar/dusk clouds
    const cloudOpacity = mix(float(0.82), float(0.32), max(uAuroraStrength, uStarStrength));
    return mix(col, cloudCol, cloudMask.mul(cloudOpacity));
  })();

  const material = new THREE.MeshBasicNodeMaterial();
  material.colorNode = colorNode;
  material.side = THREE.BackSide;
  material.depthWrite = false;
  material.fog = false;

  return {
    material,
    uniforms: {
      uTime,
      uSkyZenith,
      uSkyMid,
      uSkyHorizon,
      uCloudColor,
      uCloudShadow,
      uSunDir,
      uSunColor,
      uSunGlow,
      uSunDiscSize,
      uAuroraStrength,
      uStarStrength
    }
  };
}

/**
 * Shared canyon wall material with PBR rock textures, vertex biome colors,
 * and subtle TSL emissive curve-guide strips (Dusk Skyline) + glacial sheen (Arctic).
 */
function buildWallMaterial(THREE, textures, fallbackWhite, fallbackBump) {
  const map = textures.wallMap || textures.rockMap || fallbackWhite;
  const bump = textures.wallBump || textures.rockBump || fallbackBump;
  const rough = textures.wallRoughness || textures.rockRoughness || fallbackWhite;

  const uNeonGuide = uniform(0.0);
  const uIceGlow = uniform(0.0);
  const uNeonColor = uniform(new THREE.Color(0x2de2e6));
  const uNeonAlt = uniform(new THREE.Color(0xff9b54));
  const uIceColor = uniform(new THREE.Color(0x55e2ff));
  const uTime = uniform(0);

  const emissiveNode = Fn(() => {
    const wy = positionWorld.y;
    const pulse = sin(positionWorld.z.mul(0.06).add(uTime.mul(3.2))).mul(0.18).add(0.82);

    // Crisp horizontal neon highway curve-guide ribbons hugging the seawall at Y=12.5 and Y=3.0
    const stripUpper = smoothstep(float(10.8), float(11.9), wy)
      .mul(float(1.0).sub(smoothstep(float(12.6), float(13.8), wy)));
    const stripLower = smoothstep(float(1.6), float(2.4), wy)
      .mul(float(1.0).sub(smoothstep(float(3.1), float(4.0), wy)));
    const neonEmit = uNeonColor.mul(stripUpper).mul(1.85).mul(pulse)
      .add(uNeonAlt.mul(stripLower).mul(0.95));

    // Translucent cyan glacial scatter band inside lower ice walls in Arctic Trench
    const iceBand = smoothstep(float(0.0), float(10.0), wy)
      .mul(float(1.0).sub(smoothstep(float(28.0), float(52.0), wy)));
    const iceEmit = uIceColor.mul(iceBand).mul(0.42);

    return neonEmit.mul(uNeonGuide).add(iceEmit.mul(uIceGlow));
  })();

  const material = new THREE.MeshStandardNodeMaterial({
    vertexColors: true,
    map,
    bumpMap: bump,
    bumpScale: 1.35,
    roughnessMap: rough,
    roughness: 0.90,
    metalness: 0.06,
    side: THREE.FrontSide
  });
  material.emissiveNode = emissiveNode;

  return {
    material,
    uniforms: { uNeonGuide, uIceGlow, uNeonColor, uNeonAlt, uIceColor, uTime }
  };
}

/**
 * Animated scrolling shoreline surf foam tracing the exact curving canyon edge.
 */
function buildShoreFoamMaterial(THREE, textures, fallbackFoam) {
  const foamTex = textures.foamMap || fallbackFoam;
  const uTime = uniform(0);
  const uFoamColor = uniform(new THREE.Color(0xf6fbfd));
  const uFoamBoost = uniform(1.0);

  const colorNode = Fn(() => {
    const u = uv();
    const uvScroll1 = vec2(u.x.mul(1.6).add(sin(uTime.mul(1.8).add(u.y.mul(4.0))).mul(0.08)), u.y.mul(0.75).sub(uTime.mul(0.18)));
    const uvScroll2 = vec2(u.x.mul(2.1).sub(0.3), u.y.mul(1.2).add(uTime.mul(0.11)));
    const f1 = texture(foamTex, uvScroll1).r;
    const f2 = texture(foamTex, uvScroll2).r;
    const edgeFade = smoothstep(float(0.0), float(0.18), u.x)
      .mul(float(1.0).sub(smoothstep(float(0.55), float(1.0), u.x)));
    const crispLine = float(1.0).sub(smoothstep(float(0.04), float(0.32), abs(u.x.sub(0.22))));
    const intensity = clamp(f1.mul(0.65).add(f2.mul(0.45)).add(crispLine.mul(0.55)), float(0.0), float(1.3));
    return uFoamColor.mul(intensity).mul(uFoamBoost).mul(float(0.75).add(edgeFade.mul(0.35)));
  })();

  const opacityNode = Fn(() => {
    const u = uv();
    const uvScroll1 = vec2(u.x.mul(1.6).add(sin(uTime.mul(1.8).add(u.y.mul(4.0))).mul(0.08)), u.y.mul(0.75).sub(uTime.mul(0.18)));
    const f1 = texture(foamTex, uvScroll1).r;
    const edgeIn = smoothstep(float(0.0), float(0.12), u.x);
    const edgeOut = float(1.0).sub(smoothstep(float(0.48), float(1.0), u.x));
    const crest = smoothstep(float(0.18), float(0.72), f1.add(0.26));
    return clamp(edgeIn.mul(edgeOut).mul(crest).mul(0.92), float(0.0), float(1.0));
  })();

  const material = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  material.colorNode = colorNode;
  material.opacityNode = opacityNode;
  return { material, uniforms: { uTime, uFoamColor, uFoamBoost } };
}

/**
 * Animated cascading waterfall ribbon material (soft feathered side/top/bottom edges,
 * rich cyan/aqua-to-white gradient, downward-scrolling multi-layer foam streaks).
 */
function buildWaterfallMaterial(THREE, textures, fallbackWhite) {
  const wfTex = textures.waterfallMap || fallbackWhite;
  const uTime = uniform(0);

  const colorNode = Fn(() => {
    const u = uv();
    const uv1 = vec2(u.x.mul(1.2), u.y.mul(1.6).add(uTime.mul(1.05)));
    const uv2 = vec2(u.x.mul(2.1).add(0.37), u.y.mul(2.9).add(uTime.mul(1.75)));
    const s1 = texture(wfTex, uv1).r;
    const s2 = texture(wfTex, uv2).r;
    const streak = clamp(s1.mul(0.58).add(s2.mul(0.52)), float(0.0), float(1.0));
    const splashBoost = float(1.0).sub(smoothstep(float(0.0), float(0.28), u.y)).mul(0.45);
    const lipFoam = smoothstep(float(0.80), float(0.96), u.y).mul(0.32);
    const aquaDeep = vec3(0.14, 0.58, 0.72);
    const aquaMid = vec3(0.42, 0.86, 0.92);
    const foamWhite = vec3(0.90, 0.99, 1.0);
    const baseGrad = mix(aquaDeep, aquaMid, streak);
    return mix(baseGrad, foamWhite, clamp(streak.mul(0.62).add(splashBoost).add(lipFoam), float(0.0), float(0.92)));
  })();

  const opacityNode = Fn(() => {
    const u = uv();
    const uv1 = vec2(u.x.mul(1.2), u.y.mul(1.6).add(uTime.mul(1.05)));
    const uv2 = vec2(u.x.mul(2.1).add(0.37), u.y.mul(2.9).add(uTime.mul(1.75)));
    const streak = texture(wfTex, uv1).r.mul(0.65).add(texture(wfTex, uv2).r.mul(0.45));
    const sideMask = smoothstep(float(0.0), float(0.30), u.x)
      .mul(float(1.0).sub(smoothstep(float(0.70), float(1.0), u.x)));
    const bottomFade = smoothstep(float(0.0), float(0.16), u.y);
    const topFade = float(1.0).sub(smoothstep(float(0.84), float(1.0), u.y));
    const alpha = sideMask.mul(bottomFade).mul(topFade).mul(streak.mul(0.68).add(0.22));
    return clamp(alpha.mul(0.78), float(0.0), float(0.68));
  })();

  const material = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  material.colorNode = colorNode;
  material.opacityNode = opacityNode;
  return { material, uniforms: { uTime } };
}

/**
 * Circular soft-alpha waterfall base spray mist material (zero square edges).
 */
function buildMistMaterial(THREE, textures, fallbackWhite) {
  const softTex = textures.softParticle || fallbackWhite;
  const colorNode = Fn(() => {
    const u = uv();
    const d = length(u.sub(vec2(0.5, 0.5)));
    const core = float(1.0).sub(smoothstep(float(0.05), float(0.48), d));
    return mix(vec3(0.70, 0.94, 0.98), vec3(0.96, 1.0, 1.0), core);
  })();
  const opacityNode = Fn(() => {
    const u = uv();
    const d = length(u.sub(vec2(0.5, 0.5)));
    const radial = float(1.0).sub(smoothstep(float(0.04), float(0.48), d));
    const texA = texture(softTex, u).a;
    return clamp(radial.mul(radial).mul(texA.mul(0.65).add(0.35)).mul(0.52), float(0.0), float(0.52));
  })();
  const material = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  material.colorNode = colorNode;
  material.opacityNode = opacityNode;
  return material;
}

/**
 * Builds a flared, gently forward-arcing waterfall curtain geometry with normals.
 */
function buildWaterfallGeometry(THREE) {
  const geo = new THREE.PlaneGeometry(1, 1, 8, 10);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i); // [-0.5, 0.5]
    const y = pos.getY(i); // [-0.5, 0.5] (bottom=-0.5, top=+0.5)
    const v = y + 0.5; // 0 bottom .. 1 top
    const flare = lerp(1.22, 0.70, v);
    const arcZ = Math.sin(v * Math.PI) * 0.22 + (1 - v) * 0.16;
    pos.setX(i, x * flare);
    pos.setZ(i, arcZ);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a sculpted curved natural sandstone rock arch spanning x in [-0.5, +0.5].
 * Thick rugged haunches taper gracefully toward a high sweeping crown so jets roar underneath!
 */
function buildCurvedArchGeometry(THREE) {
  const segs = 16;
  const ringPts = 8;
  const verts = [];
  const uvs = [];
  const indices = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs; // 0..1 across span
    const u = t * 2 - 1; // -1..+1
    const cx = u * 0.5;
    // Graceful parabolic curve rising high at crown (0 -> +0.26) and plunging at haunches (-0.42)
    const cy = 0.24 - u * u * 0.62;
    // Thicker rocky haunches tapering toward crown
    const rx = 0.08 + u * u * 0.085;
    const ry = 0.14 + u * u * 0.20;
    const rz = 0.42 + u * u * 0.30;
    const slope = -2 * u * 0.62 * 2; // dcy/dcx approximation
    const ang = Math.atan2(slope, 1);
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    for (let j = 0; j <= ringPts; j++) {
      const a = (j / ringPts) * Math.PI * 2;
      const craggy = 1.0 + Math.sin(t * 17.0 + a * 3.0) * 0.12 + Math.cos(t * 9.0 - a * 2.0) * 0.08;
      const ly = Math.sin(a) * ry * craggy;
      const lz = Math.cos(a) * rz * craggy;
      const px = cx - ly * sa;
      const py = cy + ly * ca;
      verts.push(px, py, lz);
      uvs.push(t * 3.2, j / ringPts);
    }
  }
  const stride = ringPts + 1;
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < ringPts; j++) {
      const a0 = i * stride + j;
      const a1 = a0 + 1;
      const b0 = (i + 1) * stride + j;
      const b1 = b0 + 1;
      indices.push(a0, b0, b1, a0, b1, a1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a sleek curved steel suspension/arched gantry bridge chord spanning x in [-0.5, +0.5].
 */
function buildArchedBridgeChordGeometry(THREE, thickness = 0.055, depth = 0.55, archRise = 0.34, yBase = 0.0) {
  const segs = 16;
  const ringPts = 6;
  const verts = [];
  const uvs = [];
  const indices = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const u = t * 2 - 1;
    const cx = u * 0.5;
    const cy = yBase + archRise * (1 - u * u);
    for (let j = 0; j <= ringPts; j++) {
      const a = (j / ringPts) * Math.PI * 2;
      const ly = Math.sin(a) * thickness;
      const lz = Math.cos(a) * depth * 0.5;
      verts.push(cx, cy + ly, lz);
      uvs.push(t * 2.0, j / ringPts);
    }
  }
  const stride = ringPts + 1;
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < ringPts; j++) {
      const a0 = i * stride + j;
      const a1 = a0 + 1;
      const b0 = (i + 1) * stride + j;
      const b1 = b0 + 1;
      indices.push(a0, b0, b1, a0, b1, a1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Computes canyon wall cross-section profile points deterministically at a given longitudinal
 * sample index `edgeStepIdx` so neighboring segments stitch together with 0.000m seam error!
 */
const PROFILE_COUNT = 10; // 10 points per wall side
const SUB_Z = 2; // 2 longitudinal slices per 22m segment -> 11m curve precision!

function computeWallProfile(edgeStepIdx, side, halfWidth, wallHeightBase, outOffsets, outHeights) {
  const n0 = hash3i(edgeStepIdx, side + 2, 11) - 0.5;
  const n1 = hash3i(edgeStepIdx, side + 2, 23) - 0.5;
  const n2 = hash3i(edgeStepIdx, side + 2, 37) - 0.5;
  const n3 = hash3i(edgeStepIdx, side + 2, 53) - 0.5;
  const n4 = hash3i(edgeStepIdx, side + 2, 71) - 0.5;

  // Low-frequency geological ridge modulation along the track
  const macro =
    Math.sin(edgeStepIdx * 0.14 + side * 1.4) * 0.35 +
    Math.sin(edgeStepIdx * 0.055 - side * 0.8) * 0.45 +
    Math.cos(edgeStepIdx * 0.29 + side * 2.1) * 0.20;

  const hInner = wallHeightBase * clampNum(0.88 + macro * 0.34 + n2 * 0.18, 0.58, 1.45);
  const hOuter = hInner * clampNum(1.75 + Math.sin(edgeStepIdx * 0.09 + side * 2.7) * 0.38 + n4 * 0.25, 1.32, 2.45);

  // Strictly keep inner cliff edge >= halfWidth at flight altitude (Y=13) so visuals match collision 1:1!
  outOffsets[0] = halfWidth - 1.4; outHeights[0] = -1.6;
  outOffsets[1] = halfWidth - 0.2; outHeights[1] = 1.9 + n0 * 0.5;
  outOffsets[2] = halfWidth + 0.0; outHeights[2] = 9.5 + n0 * 1.4;
  outOffsets[3] = halfWidth + 1.8 + Math.max(0, n1 * 2.2); outHeights[3] = 20.5 + n1 * 2.2;
  outOffsets[4] = halfWidth + 1.1 + Math.max(0, n2 * 2.4); outHeights[4] = 33.5 + n2 * 3.0;
  outOffsets[5] = halfWidth + 6.8 + n1 * 3.2; outHeights[5] = hInner * 0.74;
  outOffsets[6] = halfWidth + 18.0 + n3 * 5.0; outHeights[6] = hInner;
  outOffsets[7] = halfWidth + 44.0 + n3 * 8.0; outHeights[7] = hInner * 0.72 + Math.max(0, n0 * 10);
  outOffsets[8] = halfWidth + 104.0 + n4 * 16.0; outHeights[8] = hOuter;
  outOffsets[9] = halfWidth + 215.0; outHeights[9] = -4.5;
}

export function createEnvironment(THREE, scene, textures, track, config) {
  const WORLD = config.WORLD;
  const SEG_LEN = WORLD.SEGMENT_LENGTH || 22;
  const VISIBLE_AHEAD = WORLD.VISIBLE_AHEAD || 920;
  const VISIBLE_BEHIND = WORLD.VISIBLE_BEHIND || 110;
  const WALL_H = WORLD.WALL_HEIGHT_BASE || 68;
  const WATER_Y = WORLD.WATER_Y || 0;

  const isMobile =
    typeof navigator !== 'undefined' &&
    /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');

  // Safe texture fallbacks so WebGPU bind groups never encounter null textures
  const fallbackWhite = createFallbackTexture(THREE, 240, 240, 240, true);
  const fallbackNormal = createFallbackTexture(THREE, 128, 128, 255, false);
  const fallbackBump = createFallbackTexture(THREE, 128, 128, 128, false);
  const fallbackFoam = createFallbackTexture(THREE, 220, 235, 240, true);

  const rootGroup = new THREE.Group();
  rootGroup.name = 'EnvironmentRoot';
  scene.add(rootGroup);

  const disposables = [];
  const trackDispose = (obj) => {
    disposables.push(obj);
    return obj;
  };
  trackDispose(fallbackWhite);
  trackDispose(fallbackNormal);
  trackDispose(fallbackBump);
  trackDispose(fallbackFoam);

  // Reusable scratch objects (zero GC churn per frame!)
  const _biomeState = { index: 0, nextIndex: 1, blend: 0, biomeProgress: 0, portalProximity: 0, activeIndex: 0 };
  const _biomeBlended = { sunDir: [0.56, 0.34, -0.75] };
  const _sunDirVec = new THREE.Vector3(0.56, 0.34, -0.75).normalize();
  const _trackSample = {};
  const _collSample = {};
  const _proxSample = {};
  const _colorA = new THREE.Color();
  const _colorB = new THREE.Color();
  const _colorC = new THREE.Color();
  const _colorMix = new THREE.Color();
  const _dummy = new THREE.Object3D();
  const _mat4 = new THREE.Matrix4();
  const _hideMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
  const _quat = new THREE.Quaternion();
  const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const _pos = new THREE.Vector3();
  const _scale = new THREE.Vector3();
  const _upVec = new THREE.Vector3(0, 1, 0);
  const _profOff = new Float32Array(PROFILE_COUNT);
  const _profH = new Float32Array(PROFILE_COUNT);
  const _segSample = {};
  const _segBiome = { sunDir: [0, 0, -1] };

  // ---------------------------------------------------------------------------
  // 1. Lighting & Fog Engine
  // ---------------------------------------------------------------------------
  const initialBiome = BIOMES[0];
  scene.fog = new THREE.Fog(initialBiome.fogColor, initialBiome.fogNear, initialBiome.fogFar);
  scene.background = new THREE.Color(initialBiome.skyHorizon);

  const hemiLight = new THREE.HemisphereLight(
    initialBiome.hemiSky,
    initialBiome.hemiGround,
    initialBiome.hemiIntensity
  );
  rootGroup.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(initialBiome.sunColor, initialBiome.sunIntensity);
  sunLight.position.set(80, 70, -110);
  sunLight.castShadow = true;
  const shadowSize = isMobile ? 1024 : 1536;
  sunLight.shadow.mapSize.set(shadowSize, shadowSize);
  sunLight.shadow.camera.near = 10;
  sunLight.shadow.camera.far = 380;
  sunLight.shadow.camera.left = -88;
  sunLight.shadow.camera.right = 88;
  sunLight.shadow.camera.top = 105;
  sunLight.shadow.camera.bottom = -95;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.04;
  rootGroup.add(sunLight);
  rootGroup.add(sunLight.target);

  const rimLight = new THREE.DirectionalLight(initialBiome.rimColor, initialBiome.rimIntensity);
  rimLight.position.set(-70, 38, 60);
  rimLight.castShadow = false;
  rootGroup.add(rimLight);

  // ---------------------------------------------------------------------------
  // 2. TSL Sky Dome (with clouds, sun disc/halo, aurora, starfield)
  // ---------------------------------------------------------------------------
  const skyBundle = buildSkyMaterial(THREE);
  const skyGeo = trackDispose(new THREE.SphereGeometry(1260, 44, 28));
  trackDispose(skyBundle.material);
  const skyMesh = new THREE.Mesh(skyGeo, skyBundle.material);
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = -10;
  rootGroup.add(skyMesh);

  // ---------------------------------------------------------------------------
  // 3. TSL Animated Ocean Engine + Seamless Horizon Skirt
  // ---------------------------------------------------------------------------
  const waterBundle = buildWaterMaterial(THREE, textures, fallbackNormal, fallbackFoam);
  trackDispose(waterBundle.material);

  const OCEAN_SIZE = 1280;
  const OCEAN_SEGS = isMobile ? 84 : 108;
  const OCEAN_SNAP = OCEAN_SIZE / OCEAN_SEGS;
  const oceanGeo = trackDispose(new THREE.PlaneGeometry(OCEAN_SIZE, OCEAN_SIZE, OCEAN_SEGS, OCEAN_SEGS));
  oceanGeo.rotateX(-Math.PI / 2);

  const oceanMesh = new THREE.Mesh(oceanGeo, waterBundle.material);
  oceanMesh.position.y = WATER_Y;
  oceanMesh.frustumCulled = false;
  rootGroup.add(oceanMesh);

  // Huge calm horizon ring beneath outer edge so ocean merges seamlessly into sky forever
  const skirtMat = trackDispose(buildHorizonSkirtMaterial(THREE, waterBundle.uniforms));
  const skirtGeo = trackDispose(new THREE.PlaneGeometry(3600, 3600, 1, 1));
  skirtGeo.rotateX(-Math.PI / 2);
  const skirtMesh = new THREE.Mesh(skirtGeo, skirtMat);
  skirtMesh.position.y = WATER_Y - 1.35;
  skirtMesh.frustumCulled = false;
  rootGroup.add(skirtMesh);

  // ---------------------------------------------------------------------------
  // 4. Shared Canyon Wall, Shoreline Foam, Waterfall & City Materials
  // ---------------------------------------------------------------------------
  const wallBundle = buildWallMaterial(THREE, textures, fallbackWhite, fallbackBump);
  trackDispose(wallBundle.material);

  const shoreFoamBundle = buildShoreFoamMaterial(THREE, textures, fallbackFoam);
  trackDispose(shoreFoamBundle.material);

  const waterfallBundle = buildWaterfallMaterial(THREE, textures, fallbackWhite);
  trackDispose(waterfallBundle.material);

  // Skyscraper lit-window glass material (TSL MeshStandardNodeMaterial)
  const cityMat = trackDispose(
    new THREE.MeshStandardNodeMaterial({
      map: textures.cityWindowMap || fallbackWhite,
      emissiveMap: textures.cityWindowEmissive || fallbackWhite,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 1.75,
      color: new THREE.Color(0xffffff),
      roughness: 0.22,
      metalness: 0.65
    })
  );

  // Shared biome prop materials (Mediterranean facade + terracotta tile maps from Nano Banana build!)
  const stuccoMat = trackDispose(
    new THREE.MeshStandardNodeMaterial({
      color: 0xffffff,
      map: textures.villaFacadeMap || fallbackWhite,
      roughness: 0.78,
      metalness: 0.04
    })
  );
  const roofMat = trackDispose(
    new THREE.MeshStandardNodeMaterial({
      color: 0xffffff,
      map: textures.terracottaRoofMap || fallbackWhite,
      roughness: 0.74,
      metalness: 0.06
    })
  );
  const foliageMat = trackDispose(
    new THREE.MeshStandardNodeMaterial({
      color: 0xffffff,
      roughness: 0.88,
      metalness: 0.02
    })
  );
  const barkMat = trackDispose(
    new THREE.MeshStandardNodeMaterial({
      color: 0x4b3b2c,
      roughness: 0.92,
      metalness: 0.02
    })
  );
  const sandBeachMat = trackDispose(
    new THREE.MeshStandardNodeMaterial({
      color: 0xc2a67a,
      roughness: 0.96,
      metalness: 0.0
    })
  );
  const roadWallMat = trackDispose(
    new THREE.MeshStandardNodeMaterial({
      color: 0xc9b493,
      map: textures.stoneViaductMap || textures.bridgeMap || fallbackWhite,
      bumpMap: textures.bridgeBump || fallbackBump,
      bumpScale: 0.28,
      roughness: 0.88,
      metalness: 0.04
    })
  );
  const viaductStoneMat = trackDispose(
    new THREE.MeshStandardNodeMaterial({
      color: 0xe3cfad,
      map: textures.stoneViaductMap || textures.bridgeMap || fallbackWhite,
      bumpMap: textures.bridgeBump || fallbackBump,
      bumpScale: 0.42,
      roughness: 0.84,
      metalness: 0.05
    })
  );
  const lighthouseMat = trackDispose(
    new THREE.MeshStandardNodeMaterial({
      color: 0xffffff,
      map: textures.lighthouseStripeMap || fallbackWhite,
      roughness: 0.56,
      metalness: 0.08
    })
  );
  const ironDarkMat = trackDispose(
    new THREE.MeshStandardNodeMaterial({
      color: 0x262d34,
      roughness: 0.44,
      metalness: 0.72
    })
  );
  const lanternGlowMat = trackDispose(
    new THREE.MeshBasicNodeMaterial({
      color: 0xfff0b8
    })
  );
  const headlandRockMat = trackDispose(
    new THREE.MeshStandardNodeMaterial({
      color: 0xba9b6e,
      bumpMap: textures.wallBump || fallbackBump,
      bumpScale: 0.72,
      roughness: 0.94,
      metalness: 0.02
    })
  );
  const spireMat = trackDispose(
    new THREE.MeshStandardNodeMaterial({
      color: 0xffffff,
      map: textures.wallMap || fallbackWhite,
      roughness: 0.62,
      metalness: 0.14
    })
  );
  const iceFloeMat = trackDispose(
    new THREE.MeshStandardNodeMaterial({
      color: 0xdcf7ff,
      emissive: 0x3ec8e8,
      emissiveIntensity: 0.28,
      roughness: 0.22,
      metalness: 0.15
    })
  );
  const beaconMat = trackDispose(
    new THREE.MeshBasicNodeMaterial({
      color: 0xff3b30
    })
  );
  const portalMat = trackDispose(
    new THREE.MeshStandardNodeMaterial({
      color: 0xffffff,
      map: textures.bridgeMap || fallbackWhite,
      bumpMap: textures.bridgeBump || fallbackBump,
      bumpScale: 0.45,
      roughness: 0.46,
      metalness: 0.42
    })
  );
  const portalGlowMat = trackDispose(
    new THREE.MeshBasicNodeMaterial({
      color: 0xffffff
    })
  );
  const mistMat = trackDispose(buildMistMaterial(THREE, textures, fallbackWhite));
  const archMat = trackDispose(
    new THREE.MeshStandardNodeMaterial({
      color: 0xffffff,
      map: textures.wallMap || fallbackWhite,
      roughness: 0.84,
      metalness: 0.12
    })
  );
  // Pure TSL feathered volumetric sunbeam material (zero rectangular box edge artifacts!)
  const makeGodRayMat = (baseStrength = 0.2) => {
    const uStrength = uniform(baseStrength);
    const u = uv();
    const edgeX = pow(max(sin(u.x.mul(3.14159)), float(0.0)), float(2.8));
    const topFade = smoothstep(float(0.0), float(0.28), u.y);
    const botFade = float(1.0).sub(smoothstep(float(0.72), float(1.0), u.y));
    const streaks = sin(u.x.mul(18.0)).mul(0.22).add(cos(u.x.mul(31.0).add(0.8)).mul(0.14)).add(0.64);
    const m = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      fog: false
    });
    m.colorNode = vec3(1.0, 0.90, 0.68).mul(edgeX).mul(topFade).mul(botFade).mul(streaks).mul(uStrength);
    m.opacityNode = clamp(edgeX.mul(topFade).mul(botFade).mul(streaks).mul(uStrength), float(0.0), float(0.45));
    m.userData.uStrength = uStrength;
    return trackDispose(m);
  };
  const mountainMat = trackDispose(
    new THREE.MeshBasicNodeMaterial({
      color: 0x7694ab,
      transparent: true,
      opacity: 0.78,
      fog: false
    })
  );

  // ---------------------------------------------------------------------------
  // 5. Pooled Continuous Curving Canyon Segments (ZERO per-frame GC!)
  // ---------------------------------------------------------------------------
  const SLOT_COUNT = Math.ceil((VISIBLE_AHEAD + VISIBLE_BEHIND) / SEG_LEN) + 2; // ~49 segments
  const VERTS_PER_SIDE = (SUB_Z + 1) * PROFILE_COUNT;
  const VERTS_PER_SEG = VERTS_PER_SIDE * 2;
  const TRIS_PER_SIDE = SUB_Z * (PROFILE_COUNT - 1) * 2;
  const INDICES_PER_SEG = TRIS_PER_SIDE * 2 * 3;

  // Build static shared index buffer for every pooled wall segment (verified inward winding!)
  const wallIndices = new Uint16Array(INDICES_PER_SEG);
  let idxPtr = 0;
  for (let sIdx = 0; sIdx < 2; sIdx++) {
    const baseOff = sIdx * VERTS_PER_SIDE;
    const isRight = sIdx === 1;
    for (let j = 0; j < SUB_Z; j++) {
      for (let p = 0; p < PROFILE_COUNT - 1; p++) {
        const a00 = baseOff + j * PROFILE_COUNT + p;
        const a10 = baseOff + (j + 1) * PROFILE_COUNT + p;
        const a11 = baseOff + (j + 1) * PROFILE_COUNT + (p + 1);
        const a01 = baseOff + j * PROFILE_COUNT + (p + 1);
        if (!isRight) {
          // Left wall (-R): normal faces +R (inward toward jet!)
          wallIndices[idxPtr++] = a00;
          wallIndices[idxPtr++] = a10;
          wallIndices[idxPtr++] = a11;
          wallIndices[idxPtr++] = a00;
          wallIndices[idxPtr++] = a11;
          wallIndices[idxPtr++] = a01;
        } else {
          // Right wall (+R): normal faces -R (inward toward jet!)
          wallIndices[idxPtr++] = a00;
          wallIndices[idxPtr++] = a11;
          wallIndices[idxPtr++] = a10;
          wallIndices[idxPtr++] = a00;
          wallIndices[idxPtr++] = a01;
          wallIndices[idxPtr++] = a11;
        }
      }
    }
  }
  const sharedWallIndexAttr = new THREE.BufferAttribute(wallIndices, 1);

  // Build static shared index buffer for shoreline foam skirt (2 sides x 2 verts x (SUB_Z + 1))
  const FOAM_VERTS_PER_SEG = 2 * (SUB_Z + 1) * 2;
  const foamIndices = new Uint16Array(2 * SUB_Z * 6);
  let fPtr = 0;
  for (let sIdx = 0; sIdx < 2; sIdx++) {
    const base = sIdx * (SUB_Z + 1) * 2;
    for (let j = 0; j < SUB_Z; j++) {
      const i00 = base + j * 2;
      const i01 = i00 + 1;
      const i10 = base + (j + 1) * 2;
      const i11 = i10 + 1;
      foamIndices[fPtr++] = i00;
      foamIndices[fPtr++] = i10;
      foamIndices[fPtr++] = i11;
      foamIndices[fPtr++] = i00;
      foamIndices[fPtr++] = i11;
      foamIndices[fPtr++] = i01;
    }
  }
  const sharedFoamIndexAttr = new THREE.BufferAttribute(foamIndices, 1);

  // Pre-build reusable segment slots
  const segments = [];
  for (let i = 0; i < SLOT_COUNT; i++) {
    const posArr = new Float32Array(VERTS_PER_SEG * 3);
    const normArr = new Float32Array(VERTS_PER_SEG * 3);
    const colArr = new Float32Array(VERTS_PER_SEG * 3);
    const uvArr = new Float32Array(VERTS_PER_SEG * 2);

    const geo = trackDispose(new THREE.BufferGeometry());
    const posAttr = new THREE.BufferAttribute(posArr, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    const normAttr = new THREE.BufferAttribute(normArr, 3);
    normAttr.setUsage(THREE.DynamicDrawUsage);
    const colAttr = new THREE.BufferAttribute(colArr, 3);
    colAttr.setUsage(THREE.DynamicDrawUsage);
    const uvAttr = new THREE.BufferAttribute(uvArr, 2);
    uvAttr.setUsage(THREE.DynamicDrawUsage);

    geo.setAttribute('position', posAttr);
    geo.setAttribute('normal', normAttr);
    geo.setAttribute('color', colAttr);
    geo.setAttribute('uv', uvAttr);
    geo.setIndex(sharedWallIndexAttr);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 400);

    const wallMesh = new THREE.Mesh(geo, wallBundle.material);
    wallMesh.receiveShadow = true;
    wallMesh.castShadow = false;
    wallMesh.frustumCulled = false;
    rootGroup.add(wallMesh);

    // Shoreline foam ribbon tracing exact curving turn edge!
    const fPosArr = new Float32Array(FOAM_VERTS_PER_SEG * 3);
    const fNormArr = new Float32Array(FOAM_VERTS_PER_SEG * 3);
    for (let n = 0; n < FOAM_VERTS_PER_SEG; n++) {
      fNormArr[n * 3 + 1] = 1.0;
    }
    const fUvArr = new Float32Array(FOAM_VERTS_PER_SEG * 2);
    const fGeo = trackDispose(new THREE.BufferGeometry());
    const fPosAttr = new THREE.BufferAttribute(fPosArr, 3);
    fPosAttr.setUsage(THREE.DynamicDrawUsage);
    const fUvAttr = new THREE.BufferAttribute(fUvArr, 2);
    fUvAttr.setUsage(THREE.DynamicDrawUsage);
    fGeo.setAttribute('position', fPosAttr);
    fGeo.setAttribute('normal', new THREE.BufferAttribute(fNormArr, 3));
    fGeo.setAttribute('uv', fUvAttr);
    fGeo.setIndex(sharedFoamIndexAttr);
    fGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 400);

    const foamMesh = new THREE.Mesh(fGeo, shoreFoamBundle.material);
    foamMesh.frustumCulled = false;
    rootGroup.add(foamMesh);

    segments.push({
      slot: i,
      segIdx: -999999,
      geo,
      posArr,
      normArr,
      colArr,
      uvArr,
      posAttr,
      normAttr,
      colAttr,
      uvAttr,
      wallMesh,
      fGeo,
      fPosArr,
      fUvArr,
      fPosAttr,
      fUvAttr,
      foamMesh
    });
  }

  // ---------------------------------------------------------------------------
  // 6. Rich InstancedMesh Biome Props (Indexed directly by segment slot!)
  // ---------------------------------------------------------------------------
  function makeInstanced(geo, mat, count, castShadow = false) {
    trackDispose(geo);
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    for (let i = 0; i < count; i++) {
      mesh.setMatrixAt(i, _hideMatrix);
      mesh.setColorAt(i, _colorA.setHex(0xffffff));
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    rootGroup.add(mesh);
    return mesh;
  }

  // Villas (2 per segment)
  const VILLAS_PER_SEG = 2;
  const villaWallMesh = makeInstanced(new THREE.BoxGeometry(1, 1, 1), stuccoMat, SLOT_COUNT * VILLAS_PER_SEG);
  const villaRoofMesh = makeInstanced(new THREE.ConeGeometry(0.76, 0.56, 4), roofMat, SLOT_COUNT * VILLAS_PER_SEG);

  // Coastal trees / cypresses / emerald canopy (4 per segment)
  const TREES_PER_SEG = 4;
  const treeCrownMesh = makeInstanced(new THREE.ConeGeometry(1, 1, 6), foliageMat, SLOT_COUNT * TREES_PER_SEG);

  // Rock / Volcanic / Ice spires (3 per segment)
  const SPIRES_PER_SEG = 3;
  const spireGeo = new THREE.ConeGeometry(1, 1, 6);
  const spireMesh = makeInstanced(spireGeo, spireMat, SLOT_COUNT * SPIRES_PER_SEG);

  // Sandstone Mesas (1 per segment — Crimson Canyon)
  const mesaMesh = makeInstanced(new THREE.CylinderGeometry(0.72, 1.0, 1.0, 7), spireMat, SLOT_COUNT);

  // Floating Ice Floes hugging cliff edge (2 per segment — Arctic Glacier)
  const FLOES_PER_SEG = 2;
  const iceFloeMesh = makeInstanced(new THREE.CylinderGeometry(0.95, 1.15, 0.45, 6), iceFloeMat, SLOT_COUNT * FLOES_PER_SEG);

  // Skyscrapers with glowing lit windows (2 per segment — Neon Strait)
  const CITIES_PER_SEG = 2;
  const cityMesh = makeInstanced(new THREE.BoxGeometry(1, 1, 1), cityMat, SLOT_COUNT * CITIES_PER_SEG);
  const roofBeaconMesh = makeInstanced(new THREE.SphereGeometry(0.9, 6, 6), beaconMat, SLOT_COUNT * CITIES_PER_SEG);

  // Animated cascading waterfalls (1 flared arcing curtain + 3 soft mist puffs per segment — Emerald Fjord)
  const MISTS_PER_SEG = 3;
  const waterfallGeo = buildWaterfallGeometry(THREE);
  const waterfallMesh = makeInstanced(waterfallGeo, waterfallBundle.material, SLOT_COUNT);
  const wfMistMesh = makeInstanced(new THREE.PlaneGeometry(1, 1), mistMat, SLOT_COUNT * MISTS_PER_SEG);

  // Curved natural sandstone arches (Crimson Canyon — Y >= 36m clearance!)
  const archSpanMesh = makeInstanced(buildCurvedArchGeometry(THREE), archMat, SLOT_COUNT);
  const archLegMesh = makeInstanced(new THREE.BoxGeometry(1, 1, 1), archMat, SLOT_COUNT * 2);

  // Sleek arched suspension gantry bridge chord & glowing neon strip (Neon Strait — Y >= 36m clearance!)
  const gantrySteelMat = trackDispose(
    new THREE.MeshStandardNodeMaterial({
      color: 0x3b4f69,
      roughness: 0.36,
      metalness: 0.78
    })
  );
  const gantryGlowMat = trackDispose(
    new THREE.MeshBasicNodeMaterial({
      color: 0x38e8f0
    })
  );
  const neonGantryChord = makeInstanced(
    buildArchedBridgeChordGeometry(THREE, 0.055, 0.78, 0.42, 0.0),
    gantrySteelMat,
    SLOT_COUNT
  );
  const neonGantryGlow = makeInstanced(
    buildArchedBridgeChordGeometry(THREE, 0.018, 0.86, 0.42, -0.05),
    gantryGlowMat,
    SLOT_COUNT
  );
  const neonGantryCable = makeInstanced(
    new THREE.CylinderGeometry(0.18, 0.18, 1.0, 5),
    gantrySteelMat,
    SLOT_COUNT * 4
  );

  // Grand Biome Transition Portal Pool (up to 3 visible at once across 920m)
  const PORTAL_COUNT = 3;
  const portalGroupList = [];
  const portalPillarGeo = trackDispose(new THREE.BoxGeometry(6.8, 102, 8.0));
  const portalArchGeo = trackDispose(buildArchedBridgeChordGeometry(THREE, 0.055, 0.65, 0.24, 0.0));
  const portalCrestGeo = trackDispose(buildArchedBridgeChordGeometry(THREE, 0.022, 0.82, 0.24, -0.05));
  const portalSideStripGeo = trackDispose(new THREE.BoxGeometry(1.1, 88, 1.4));
  const portalCapGeo = trackDispose(new THREE.ConeGeometry(5.6, 16, 4));
  for (let i = 0; i < PORTAL_COUNT; i++) {
    const g = new THREE.Group();
    g.visible = false;

    const pL = new THREE.Mesh(portalPillarGeo, portalMat);
    const pR = new THREE.Mesh(portalPillarGeo, portalMat);
    const beam = new THREE.Mesh(portalArchGeo, portalMat);
    const crestMatClone = trackDispose(portalGlowMat.clone());
    const crest = new THREE.Mesh(portalCrestGeo, crestMatClone);
    const stripL = new THREE.Mesh(portalSideStripGeo, crestMatClone);
    const stripR = new THREE.Mesh(portalSideStripGeo, crestMatClone);
    const capL = new THREE.Mesh(portalCapGeo, portalMat);
    const capR = new THREE.Mesh(portalCapGeo, portalMat);
    const beaconL = new THREE.Mesh(trackDispose(new THREE.SphereGeometry(2.6, 8, 8)), crestMatClone);
    const beaconR = new THREE.Mesh(trackDispose(new THREE.SphereGeometry(2.6, 8, 8)), crestMatClone);

    g.add(pL, pR, beam, crest, stripL, stripR, capL, capR, beaconL, beaconR);
    rootGroup.add(g);

    portalGroupList.push({
      group: g,
      pL,
      pR,
      beam,
      crest,
      stripL,
      stripR,
      capL,
      capR,
      beaconL,
      beaconR,
      crestMat: crestMatClone,
      portalK: -1
    });
  }

  // ---------------------------------------------------------------------------
  // 6b. Nano Banana Concept Hero Landmarks (Umbrella Pines, Lighthouse, Viaduct,
  //     Pocket Beaches, Coastal Retaining Roads, God-Rays, Distant Mountains!)
  // ---------------------------------------------------------------------------
  // Umbrella Stone Pines (Pinus pinea) — distinct wide domed canopies atop slender trunks!
  const PINES_PER_SEG = 2;
  const pineCanopyGeo = new THREE.SphereGeometry(1.0, 9, 6);
  pineCanopyGeo.scale(1.38, 0.52, 1.38);
  const pineCanopyMesh = makeInstanced(pineCanopyGeo, foliageMat, SLOT_COUNT * PINES_PER_SEG, false);
  const pineTrunkMesh = makeInstanced(new THREE.CylinderGeometry(0.18, 0.30, 1.0, 6), barkMat, SLOT_COUNT * PINES_PER_SEG);

  // Mid-cliff stone retaining-wall coastal roadway ledge (Amalfi Coast)
  const ROADS_PER_SEG = 1;
  const roadWallMesh = makeInstanced(new THREE.BoxGeometry(1, 1, 1), roadWallMat, SLOT_COUNT * ROADS_PER_SEG);

  // Golden sandy pocket beaches tucked gently at cove waterline (Amalfi Coast)
  const BEACHES_PER_SEG = 1;
  const beachGeo = new THREE.CylinderGeometry(0.85, 1.25, 1.0, 9);
  beachGeo.scale(1.0, 1.0, 2.0);
  const beachMesh = makeInstanced(beachGeo, sandBeachMat, SLOT_COUNT * BEACHES_PER_SEG);

  // Helper: Iconic Red-and-White Striped Coastal Lighthouse + Keeper's Cottage + Rocky Headland
  function createLighthouseLandmark() {
    const g = new THREE.Group();
    g.visible = false;

    // Multi-boulder craggy golden limestone rocky headland promontory (no striped cylinder!)
    const baseRock = new THREE.Mesh(trackDispose(new THREE.DodecahedronGeometry(16.5, 1)), headlandRockMat);
    baseRock.scale.set(1.18, 0.78, 1.32);
    baseRock.position.set(2.5, 7.5, 0);
    baseRock.castShadow = true;
    baseRock.receiveShadow = true;
    g.add(baseRock);

    const upperLedge = new THREE.Mesh(trackDispose(new THREE.DodecahedronGeometry(12.2, 1)), headlandRockMat);
    upperLedge.scale.set(1.12, 0.62, 1.08);
    upperLedge.position.set(0.5, 14.5, 0.2);
    upperLedge.receiveShadow = true;
    g.add(upperLedge);

    const sideBoulder = new THREE.Mesh(trackDispose(new THREE.DodecahedronGeometry(8.5, 0)), headlandRockMat);
    sideBoulder.scale.set(1.1, 0.72, 1.25);
    sideBoulder.position.set(-7.2, 3.2, 4.8);
    g.add(sideBoulder);

    // Crashing white surf ring hugging the headland base
    const surfGeo = trackDispose(new THREE.RingGeometry(13.5, 22.8, 22));
    surfGeo.rotateX(-Math.PI / 2);
    const surf = new THREE.Mesh(surfGeo, shoreFoamBundle.material);
    surf.position.set(0.5, WATER_Y + 0.52, 0);
    g.add(surf);

    // Stone terrace plinth directly beneath lighthouse & cottage
    const plinth = new THREE.Mesh(trackDispose(new THREE.BoxGeometry(17, 2.6, 13.5)), roadWallMat);
    plinth.position.set(1.6, 19.6, 0.4);
    plinth.receiveShadow = true;
    g.add(plinth);

    // Tapering red-and-white striped masonry lighthouse tower
    const towerGeo = trackDispose(new THREE.CylinderGeometry(2.2, 3.65, 22.0, 20, 1));
    const tower = new THREE.Mesh(towerGeo, lighthouseMat);
    tower.position.set(-2.4, 31.6, 0);
    tower.castShadow = true;
    tower.receiveShadow = true;
    g.add(tower);

    // Dark iron watch gallery & parapet ring
    const gallery = new THREE.Mesh(trackDispose(new THREE.CylinderGeometry(3.0, 2.45, 1.35, 18)), ironDarkMat);
    gallery.position.set(-2.4, 42.6, 0);
    g.add(gallery);
    const rail = new THREE.Mesh(trackDispose(new THREE.TorusGeometry(2.85, 0.14, 6, 18)), ironDarkMat);
    rail.rotation.x = Math.PI / 2;
    rail.position.set(-2.4, 43.8, 0);
    g.add(rail);

    // Glowing warm glass lantern room + pure TSL soft radial beacon glow (zero disc edge!)
    const lantern = new THREE.Mesh(trackDispose(new THREE.CylinderGeometry(1.75, 1.75, 2.8, 12)), lanternGlowMat);
    lantern.position.set(-2.4, 44.6, 0);
    g.add(lantern);

    const hUv = uv();
    const hDist = length(hUv.sub(vec2(0.5, 0.5))).mul(2.0);
    const hFalloff = pow(max(float(1.0).sub(hDist), float(0.0)), float(2.8));
    const haloMat = trackDispose(
      new THREE.MeshBasicNodeMaterial({
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false
      })
    );
    haloMat.colorNode = vec3(1.0, 0.90, 0.62).mul(hFalloff).mul(0.85);
    haloMat.opacityNode = clamp(hFalloff.mul(0.85), float(0.0), float(0.9));
    const halo = new THREE.Mesh(trackDispose(new THREE.PlaneGeometry(18, 18)), haloMat);
    halo.position.set(-2.4, 44.6, 0);
    g.add(halo);

    // Crimson domed cupola roof + brass finial spike
    const cupolaMat = trackDispose(new THREE.MeshStandardNodeMaterial({ color: 0xaa2b24, roughness: 0.42, metalness: 0.25 }));
    const cupola = new THREE.Mesh(trackDispose(new THREE.SphereGeometry(2.0, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55)), cupolaMat);
    cupola.position.set(-2.4, 45.9, 0);
    g.add(cupola);
    const finial = new THREE.Mesh(trackDispose(new THREE.ConeGeometry(0.32, 2.4, 8)), ironDarkMat);
    finial.position.set(-2.4, 48.6, 0);
    g.add(finial);

    // Attached white Mediterranean keeper's cottage with shuttered windows & terracotta roof
    const cottage = new THREE.Mesh(trackDispose(new THREE.BoxGeometry(9.6, 6.2, 7.6)), stuccoMat);
    cottage.position.set(4.6, 23.8, 0.8);
    cottage.castShadow = true;
    cottage.receiveShadow = true;
    g.add(cottage);

    const cRoof = new THREE.Mesh(trackDispose(new THREE.ConeGeometry(7.6, 3.6, 4)), roofMat);
    cRoof.rotation.y = Math.PI * 0.25;
    cRoof.scale.set(1.06, 1.0, 0.86);
    cRoof.position.set(4.6, 28.6, 0.8);
    cRoof.castShadow = true;
    g.add(cRoof);

    // Little umbrella pine framing the cottage terrace
    const pTrunk = new THREE.Mesh(trackDispose(new THREE.CylinderGeometry(0.32, 0.48, 8.5, 6)), barkMat);
    pTrunk.position.set(9.2, 24.8, 3.8);
    g.add(pTrunk);
    const pCrown = new THREE.Mesh(trackDispose(pineCanopyGeo.clone()), trackDispose(new THREE.MeshStandardNodeMaterial({ color: 0x3b5c2d, roughness: 0.88 })));
    pCrown.scale.set(4.6, 4.2, 4.6);
    pCrown.position.set(9.2, 29.6, 3.8);
    g.add(pCrown);

    rootGroup.add(g);
    return { group: g, halo, targetS: -1 };
  }

  const LIGHTHOUSE_COUNT = 2;
  const lighthousePool = [];
  for (let i = 0; i < LIGHTHOUSE_COUNT; i++) {
    lighthousePool.push(createLighthouseLandmark());
  }

  // Helper: Real 3D Open-Arch Roman/Mediterranean Stone Viaduct Bridge
  // Built strictly from solid masonry piers + curved arch rings + roadway deck (ZERO Shape.holes triangulation issues!)
  function createViaductLandmark() {
    const g = new THREE.Group();
    g.visible = false;

    const deckTopY = 50.0;
    const deckH = 4.6;
    const pierDepth = 9.4;

    // Continuous top ashlar stone roadway deck, projecting cornice & twin parapets
    const deckBeam = new THREE.Mesh(trackDispose(new THREE.BoxGeometry(276, deckH, pierDepth)), viaductStoneMat);
    deckBeam.position.set(0, deckTopY - deckH * 0.5, 0);
    deckBeam.castShadow = true;
    deckBeam.receiveShadow = true;
    g.add(deckBeam);

    const cornice = new THREE.Mesh(trackDispose(new THREE.BoxGeometry(280, 1.8, pierDepth + 2.8)), roadWallMat);
    cornice.position.set(0, deckTopY + 0.8, 0);
    g.add(cornice);

    const parapetL = new THREE.Mesh(trackDispose(new THREE.BoxGeometry(280, 2.1, 1.2)), roadWallMat);
    parapetL.position.set(0, deckTopY + 2.6, -(pierDepth * 0.5 + 0.6));
    g.add(parapetL);
    const parapetR = new THREE.Mesh(trackDispose(new THREE.BoxGeometry(280, 2.1, 1.2)), roadWallMat);
    parapetR.position.set(0, deckTopY + 2.6, pierDepth * 0.5 + 0.6);
    g.add(parapetR);

    // Tall tapering stone piers planted deep into the sea (central piers STRICTLY at +-44m outside corridor!)
    const pierSpecs = [
      { x: -124, w: 9.0 },
      { x: -84, w: 8.8 },
      { x: -44, w: 9.6 },
      { x: 44, w: 9.6 },
      { x: 84, w: 8.8 },
      { x: 124, w: 9.0 }
    ];
    const wetCollarMat = trackDispose(new THREE.MeshStandardNodeMaterial({ color: 0x4b3f31, roughness: 0.44 }));
    const pierFoamGeo = trackDispose(new THREE.RingGeometry(6.8, 13.8, 18));
    pierFoamGeo.rotateX(-Math.PI / 2);

    for (const ps of pierSpecs) {
      const pH = deckTopY - deckH + 4.0;
      const pier = new THREE.Mesh(trackDispose(new THREE.BoxGeometry(ps.w, pH, pierDepth)), viaductStoneMat);
      pier.position.set(ps.x, pH * 0.5 - 4.0, 0);
      pier.castShadow = true;
      pier.receiveShadow = true;
      g.add(pier);

      // Decorative stone impost capital shelf right where arches spring
      const cap = new THREE.Mesh(trackDispose(new THREE.BoxGeometry(ps.w + 2.2, 2.0, pierDepth + 1.8)), roadWallMat);
      cap.position.set(ps.x, Math.abs(ps.x) === 44 ? 25.0 : 30.0, 0);
      g.add(cap);

      if (Math.abs(ps.x) === 44) {
        const collar = new THREE.Mesh(trackDispose(new THREE.BoxGeometry(ps.w + 2.2, 5.2, pierDepth + 2.2)), wetCollarMat);
        collar.position.set(ps.x, 1.8, 0);
        g.add(collar);
        const pFoam = new THREE.Mesh(pierFoamGeo, shoreFoamBundle.material);
        pFoam.position.set(ps.x, WATER_Y + 0.58, 0);
        g.add(pFoam);
      }
    }

    // Helper: curved Roman semicircular/elliptical arch ring + spandrel wedge struts (100% open underneath!)
    const addStoneArch = (cx, halfSpan, springY, crownY, ringThick, segs) => {
      for (let i = 0; i < segs; i++) {
        const t0 = i / segs;
        const t1 = (i + 1) / segs;
        const tm = (t0 + t1) * 0.5;
        const a0 = Math.PI * (1 - t0);
        const a1 = Math.PI * (1 - t1);
        const am = Math.PI * (1 - tm);
        const x0 = cx + Math.cos(a0) * halfSpan;
        const y0 = springY + Math.sin(a0) * (crownY - springY);
        const x1 = cx + Math.cos(a1) * halfSpan;
        const y1 = springY + Math.sin(a1) * (crownY - springY);
        const mx = cx + Math.cos(am) * halfSpan;
        const my = springY + Math.sin(am) * (crownY - springY);
        const segLen = Math.hypot(x1 - x0, y1 - y0) + 0.65;
        const ang = Math.atan2(y1 - y0, x1 - x0);

        const voussoir = new THREE.Mesh(
          trackDispose(new THREE.BoxGeometry(segLen, ringThick, pierDepth - 0.15)),
          viaductStoneMat
        );
        voussoir.position.set(mx, my + ringThick * 0.35, 0);
        voussoir.rotation.z = ang;
        voussoir.castShadow = true;
        voussoir.receiveShadow = true;
        g.add(voussoir);

        // Masonry spandrel filler rising strictly ABOVE the arch ring up to the roadway beam underside
        const deckBottom = deckTopY - deckH;
        const spTop = deckBottom;
        const spBot = my + ringThick * 0.4;
        const spH = spTop - spBot;
        if (spH > 0.6) {
          const spW = Math.abs(x1 - x0) + 0.55;
          const sp = new THREE.Mesh(
            trackDispose(new THREE.BoxGeometry(spW, spH, pierDepth - 0.7)),
            viaductStoneMat
          );
          sp.position.set(mx, spBot + spH * 0.5, 0);
          g.add(sp);
        }
      }
    };

    // Grand wide open central arch spanning [-39.2, +39.2] (78.4m clear width! crown Y=44.0m -> 31m clearance over Y=13!)
    addStoneArch(0, 39.2, 24.5, 43.8, 3.2, 16);
    // Flanking tall open Roman stone arches
    addStoneArch(-64, 15.6, 29.8, 44.0, 2.5, 10);
    addStoneArch(64, 15.6, 29.8, 44.0, 2.5, 10);
    addStoneArch(-104, 15.6, 29.8, 44.0, 2.5, 10);
    addStoneArch(104, 15.6, 29.8, 44.0, 2.5, 10);

    rootGroup.add(g);
    return { group: g, targetS: -1 };
  }

  const VIADUCT_COUNT = 2;
  const viaductPool = [];
  for (let i = 0; i < VIADUCT_COUNT; i++) {
    viaductPool.push(createViaductLandmark());
  }

  // Diagonal Golden Volumetric Sunbeams (pure TSL soft shafts pouring off right ridge!)
  const godRayGroup = new THREE.Group();
  const godRayPlanes = [];
  const rayConfigs = [
    { offX: 78, offY: 66, ahead: 195, w: 72, h: 175, rotZ: 0.46, baseOp: 0.24 },
    { offX: 112, offY: 74, ahead: 255, w: 88, h: 195, rotZ: 0.48, baseOp: 0.19 },
    { offX: 58, offY: 62, ahead: 310, w: 66, h: 165, rotZ: 0.44, baseOp: 0.16 },
    { offX: 98, offY: 82, ahead: 390, w: 96, h: 210, rotZ: 0.49, baseOp: 0.14 }
  ];
  for (const rc of rayConfigs) {
    const rMat = makeGodRayMat(rc.baseOp);
    const rMesh = new THREE.Mesh(trackDispose(new THREE.PlaneGeometry(rc.w, rc.h)), rMat);
    rMesh.frustumCulled = false;
    godRayGroup.add(rMesh);
    godRayPlanes.push({ mesh: rMesh, mat: rMat, cfg: rc });
  }
  rootGroup.add(godRayGroup);

  // Layered Hazy Blue-Slate Distant Coastal Mountain Peaks framing horizon behind viaducts
  const mountainRingGroup = new THREE.Group();
  const mtnPeaks = [
    { angle: -0.22, dist: 810, w: 280, h: 155, col: 0x6f8ca1, op: 0.68 },
    { angle: 0.04, dist: 840, w: 320, h: 138, col: 0x7c97ab, op: 0.62 },
    { angle: 0.26, dist: 790, w: 260, h: 168, col: 0x688499, op: 0.72 },
    { angle: -0.45, dist: 760, w: 290, h: 190, col: 0x617d91, op: 0.74 },
    { angle: 0.50, dist: 775, w: 270, h: 175, col: 0x6c879c, op: 0.68 },
    { angle: -0.10, dist: 690, w: 210, h: 112, col: 0x87a2b5, op: 0.50 }
  ];
  const mtnMats = [];
  for (const mp of mtnPeaks) {
    const mGeo = trackDispose(new THREE.ConeGeometry(mp.w * 0.58, mp.h, 7));
    mGeo.scale(1.35, 1.0, 0.72);
    const mMat = trackDispose(mountainMat.clone());
    mMat.color.setHex(mp.col);
    mMat.opacity = mp.op;
    mtnMats.push(mMat);
    const mMesh = new THREE.Mesh(mGeo, mMat);
    mMesh.position.set(
      Math.sin(mp.angle) * mp.dist,
      mp.h * 0.36 - 8,
      -Math.cos(mp.angle) * mp.dist
    );
    mMesh.rotation.y = mp.angle + 0.3;
    mMesh.frustumCulled = false;
    mountainRingGroup.add(mMesh);
  }
  rootGroup.add(mountainRingGroup);

  // ---------------------------------------------------------------------------
  // 7. Blazing Speed FX: Subtle Peripheral Air-Speed Streaks & Biome Particles
  // ---------------------------------------------------------------------------
  const STREAK_COUNT = isMobile ? 36 : 52;
  const streakGeo = trackDispose(new THREE.PlaneGeometry(0.15, 22));
  streakGeo.rotateX(Math.PI / 2);
  const streakMat = trackDispose(
    new THREE.MeshBasicNodeMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide
    })
  );
  const streakMesh = new THREE.InstancedMesh(streakGeo, streakMat, STREAK_COUNT);
  streakMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  streakMesh.frustumCulled = false;
  rootGroup.add(streakMesh);

  const streakSeeds = [];
  const streakRand = mulberry32(9901);
  for (let i = 0; i < STREAK_COUNT; i++) {
    streakSeeds.push({
      side: i % 2 === 0 ? -1 : 1,
      distFromEdge: 0.4 + streakRand() * 6.5,
      y: 7.5 + streakRand() * 34,
      sOff: streakRand() * 280,
      len: 0.70 + streakRand() * 0.95,
      speedMul: 0.9 + streakRand() * 0.5
    });
  }

  const MOTE_COUNT = isMobile ? 84 : 132;
  const moteGeo = trackDispose(new THREE.PlaneGeometry(0.58, 0.58));
  const moteMat = trackDispose(
    new THREE.MeshBasicNodeMaterial({
      map: textures.softParticle || fallbackWhite,
      color: 0xfff0d4,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide
    })
  );
  const moteMesh = new THREE.InstancedMesh(moteGeo, moteMat, MOTE_COUNT);
  moteMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  moteMesh.frustumCulled = false;
  rootGroup.add(moteMesh);

  const moteSeeds = [];
  const moteRand = mulberry32(4417);
  for (let i = 0; i < MOTE_COUNT; i++) {
    moteSeeds.push({
      lat: (moteRand() * 2 - 1) * 38,
      y: 2.0 + moteRand() * 29,
      sOff: moteRand() * 220,
      driftPhase: moteRand() * Math.PI * 2,
      size: 0.55 + moteRand() * 1.25
    });
  }

  // Dirty flags for InstancedMesh uploads (only flush when a segment recycles!)
  let propsDirty = false;
  const markPropsDirty = () => {
    propsDirty = true;
  };

  function flushPropsDirty() {
    if (!propsDirty) return;
    propsDirty = false;
    villaWallMesh.instanceMatrix.needsUpdate = true;
    villaRoofMesh.instanceMatrix.needsUpdate = true;
    treeCrownMesh.instanceMatrix.needsUpdate = true;
    spireMesh.instanceMatrix.needsUpdate = true;
    mesaMesh.instanceMatrix.needsUpdate = true;
    iceFloeMesh.instanceMatrix.needsUpdate = true;
    cityMesh.instanceMatrix.needsUpdate = true;
    roofBeaconMesh.instanceMatrix.needsUpdate = true;
    waterfallMesh.instanceMatrix.needsUpdate = true;
    wfMistMesh.instanceMatrix.needsUpdate = true;
    archSpanMesh.instanceMatrix.needsUpdate = true;
    archLegMesh.instanceMatrix.needsUpdate = true;
    neonGantryChord.instanceMatrix.needsUpdate = true;
    neonGantryGlow.instanceMatrix.needsUpdate = true;
    neonGantryCable.instanceMatrix.needsUpdate = true;
    pineCanopyMesh.instanceMatrix.needsUpdate = true;
    pineTrunkMesh.instanceMatrix.needsUpdate = true;
    roadWallMesh.instanceMatrix.needsUpdate = true;
    beachMesh.instanceMatrix.needsUpdate = true;

    if (villaWallMesh.instanceColor) villaWallMesh.instanceColor.needsUpdate = true;
    if (villaRoofMesh.instanceColor) villaRoofMesh.instanceColor.needsUpdate = true;
    if (treeCrownMesh.instanceColor) treeCrownMesh.instanceColor.needsUpdate = true;
    if (pineCanopyMesh.instanceColor) pineCanopyMesh.instanceColor.needsUpdate = true;
    if (spireMesh.instanceColor) spireMesh.instanceColor.needsUpdate = true;
    if (mesaMesh.instanceColor) mesaMesh.instanceColor.needsUpdate = true;
    if (iceFloeMesh.instanceColor) iceFloeMesh.instanceColor.needsUpdate = true;
    if (cityMesh.instanceColor) cityMesh.instanceColor.needsUpdate = true;
    if (archSpanMesh.instanceColor) archSpanMesh.instanceColor.needsUpdate = true;
    if (archLegMesh.instanceColor) archLegMesh.instanceColor.needsUpdate = true;
  }

  // ---------------------------------------------------------------------------
  // 8. Segment Builder (Wall Ribbons + Shoreline Foam + Biome Props)
  // ---------------------------------------------------------------------------
  function placeBoxMatrix(mesh, idx, px, py, pz, yaw, sx, sy, sz, colorHex) {
    _euler.set(0, yaw, 0);
    _quat.setFromEuler(_euler);
    _pos.set(px, py, pz);
    _scale.set(sx, sy, sz);
    _mat4.compose(_pos, _quat, _scale);
    mesh.setMatrixAt(idx, _mat4);
    if (colorHex !== undefined) {
      mesh.setColorAt(idx, _colorA.setHex(colorHex));
    }
  }

  function populateSegment(seg, segIdx) {
    seg.segIdx = segIdx;
    const sStart = segIdx * SEG_LEN;
    const {
      posArr,
      normArr,
      colArr,
      uvArr,
      posAttr,
      normAttr,
      colAttr,
      uvAttr,
      fPosArr,
      fUvArr,
      fPosAttr,
      fUvAttr
    } = seg;

    // Sample cross-sections along [sStart, sStart + SEG_LEN]
    let fOutBase = 0;
    for (let j = 0; j <= SUB_Z; j++) {
      const sCurr = sStart + (j / SUB_Z) * SEG_LEN;
      const edgeStepIdx = segIdx * SUB_Z + j;
      track.sample(sCurr, _segSample);

      const bA = BIOMES[_segSample.biomeIndex];
      const bB = BIOMES[_segSample.nextBiomeIndex];
      lerpBiome(bA, bB, _segSample.biomeBlend, _segBiome);

      const hw = _segSample.halfWidth;
      const cx = _segSample.x;
      const cz = _segSample.z;
      const rx = _segSample.rx;
      const rz = _segSample.rz;

      // Subtle strata wave variation for rich geological banding
      const strataShift = Math.sin(sCurr * 0.032) * 3.8 + Math.cos(sCurr * 0.081) * 1.6;

      for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
        const side = sideIdx === 0 ? -1 : 1;
        computeWallProfile(edgeStepIdx, side, hw, WALL_H, _profOff, _profH);

        const vertBase = sideIdx * VERTS_PER_SIDE + j * PROFILE_COUNT;
        const vCoord = sCurr * 0.042;

        for (let p = 0; p < PROFILE_COUNT; p++) {
          const vIdx = vertBase + p;
          const off = _profOff[p];
          const py = _profH[p];
          const px = cx + side * rx * off;
          const pz = cz + side * rz * off;

          const p3 = vIdx * 3;
          posArr[p3] = px;
          posArr[p3 + 1] = py;
          posArr[p3 + 2] = pz;

          // UVs wrap naturally: U along arc distance, V along cliff height (matches horizontal strata!)
          const p2 = vIdx * 2;
          uvArr[p2] = vCoord;
          uvArr[p2 + 1] = p * 0.42;

          // Rich geological biome vertex color banding (sRGB hex -> linear via Color!)
          const hNorm = clampNum((py + strataShift * 0.4) / (WALL_H * 0.95), 0, 1);
          if (p <= 1) {
            // Wet dark tidal band right above waterline
            _colorMix.setHex(_segBiome.wallDark).multiplyScalar(0.72);
          } else if (p === 2) {
            // Lower cliff catching bounce & curve rim
            _colorA.setHex(_segBiome.wallMid);
            _colorB.setHex(_segBiome.wallBase);
            _colorMix.copy(_colorA).lerp(_colorB, 0.48);
          } else if (p === 3 || p === 4) {
            // Bold alternating geological strata bands
            const band = 0.5 + 0.5 * Math.sin((py + strataShift) * 0.34);
            _colorA.setHex(_segBiome.wallBase);
            _colorB.setHex(_segBiome.wallMid);
            _colorMix.copy(_colorB).lerp(_colorA, band * 0.85 + 0.15);
          } else if (p === 5) {
            // Sunlit upper cliff shelf highlight (guides eyes through turns!)
            _colorA.setHex(_segBiome.wallRidge);
            _colorB.setHex(_segBiome.wallRim);
            _colorMix.copy(_colorA).lerp(_colorB, 0.42);
          } else if (p === 6 || p === 7) {
            // Cliff crown tinted with biome foliage/ridge mix
            _colorA.setHex(_segBiome.wallRidge);
            _colorB.setHex(_segBiome.foliageMain);
            const foliageMix = _segBiome.id === 'arctic_glacier' ? 0.05 : _segBiome.id === 'dusk_skyline' ? 0.12 : _segBiome.id === 'crimson_canyon' ? 0.08 : 0.48;
            _colorMix.copy(_colorA).lerp(_colorB, foliageMix);
          } else if (p === 8) {
            // Outer soaring mountain peak catching atmospheric rim
            _colorA.setHex(_segBiome.outerRidge);
            _colorB.setHex(_segBiome.wallRim);
            _colorMix.copy(_colorA).lerp(_colorB, 0.25 + hNorm * 0.22);
          } else {
            _colorMix.setHex(_segBiome.outerRidge).multiplyScalar(0.8);
          }

          colArr[p3] = _colorMix.r;
          colArr[p3 + 1] = _colorMix.g;
          colArr[p3 + 2] = _colorMix.b;

          // Seed initial normal pointing cleanly inward/upward (refined below!)
          normArr[p3] = -side * rx * 0.82;
          normArr[p3 + 1] = 0.52;
          normArr[p3 + 2] = -side * rz * 0.82;
        }

        // Shoreline foam ribbon vertices hugging exact curving turn edge!
        const foamBase = (sideIdx * (SUB_Z + 1) + j) * 2;
        const innerOff = hw - 4.8;
        const outerOff = hw + 0.5;
        const fInIdx = foamBase * 3;
        const fOutIdx = (foamBase + 1) * 3;

        fPosArr[fInIdx] = cx + side * rx * innerOff;
        fPosArr[fInIdx + 1] = WATER_Y + 0.38;
        fPosArr[fInIdx + 2] = cz + side * rz * innerOff;

        fPosArr[fOutIdx] = cx + side * rx * outerOff;
        fPosArr[fOutIdx + 1] = WATER_Y + 0.82;
        fPosArr[fOutIdx + 2] = cz + side * rz * outerOff;

        const fuIn = foamBase * 2;
        const fuOut = (foamBase + 1) * 2;
        fUvArr[fuIn] = 0.0;
        fUvArr[fuIn + 1] = sCurr * 0.08;
        fUvArr[fuOut] = 1.0;
        fUvArr[fuOut + 1] = sCurr * 0.08;
        fOutBase++;
      }
    }

    // Fast exact area-weighted vertex normal accumulation (zero GC, guarantees crisp shading!)
    for (let k = 0; k < normArr.length; k++) normArr[k] = 0;
    for (let i = 0; i < INDICES_PER_SEG; i += 3) {
      const ia = wallIndices[i] * 3;
      const ib = wallIndices[i + 1] * 3;
      const ic = wallIndices[i + 2] * 3;

      const e1x = posArr[ib] - posArr[ia];
      const e1y = posArr[ib + 1] - posArr[ia + 1];
      const e1z = posArr[ib + 2] - posArr[ia + 2];
      const e2x = posArr[ic] - posArr[ia];
      const e2y = posArr[ic + 1] - posArr[ia + 1];
      const e2z = posArr[ic + 2] - posArr[ia + 2];

      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;

      normArr[ia] += nx; normArr[ia + 1] += ny; normArr[ia + 2] += nz;
      normArr[ib] += nx; normArr[ib + 1] += ny; normArr[ib + 2] += nz;
      normArr[ic] += nx; normArr[ic + 1] += ny; normArr[ic + 2] += nz;
    }
    for (let v = 0; v < VERTS_PER_SEG; v++) {
      const p3 = v * 3;
      const nx = normArr[p3];
      const ny = normArr[p3 + 1];
      const nz = normArr[p3 + 2];
      const inv = 1 / (Math.hypot(nx, ny, nz) || 1);
      normArr[p3] = nx * inv;
      normArr[p3 + 1] = ny * inv;
      normArr[p3 + 2] = nz * inv;
    }

    posAttr.needsUpdate = true;
    normAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    uvAttr.needsUpdate = true;
    fPosAttr.needsUpdate = true;
    fUvAttr.needsUpdate = true;

    // -------------------------------------------------------------------------
    // Populate Biome Props for this segment slot (strictly outside path!)
    // -------------------------------------------------------------------------
    const slot = seg.slot;
    const sMid = sStart + SEG_LEN * 0.5;
    track.sample(sMid, _segSample);
    const domBiomeIdx = _segSample.biomeBlend < 0.5 ? _segSample.biomeIndex : _segSample.nextBiomeIndex;
    const domBiome = BIOMES[domBiomeIdx];
    const hw = _segSample.halfWidth;
    const mx = _segSample.x;
    const mz = _segSample.z;
    const mrx = _segSample.rx;
    const mrz = _segSample.rz;
    const mYaw = _segSample.yaw;
    const nearPortal = track.getPortalDistance(sMid) < 62;

    // Hide all prop slots belonging to this segment first
    for (let k = 0; k < VILLAS_PER_SEG; k++) {
      villaWallMesh.setMatrixAt(slot * VILLAS_PER_SEG + k, _hideMatrix);
      villaRoofMesh.setMatrixAt(slot * VILLAS_PER_SEG + k, _hideMatrix);
    }
    for (let k = 0; k < TREES_PER_SEG; k++) {
      treeCrownMesh.setMatrixAt(slot * TREES_PER_SEG + k, _hideMatrix);
    }
    for (let k = 0; k < SPIRES_PER_SEG; k++) {
      spireMesh.setMatrixAt(slot * SPIRES_PER_SEG + k, _hideMatrix);
    }
    mesaMesh.setMatrixAt(slot, _hideMatrix);
    for (let k = 0; k < FLOES_PER_SEG; k++) {
      iceFloeMesh.setMatrixAt(slot * FLOES_PER_SEG + k, _hideMatrix);
    }
    for (let k = 0; k < CITIES_PER_SEG; k++) {
      cityMesh.setMatrixAt(slot * CITIES_PER_SEG + k, _hideMatrix);
      roofBeaconMesh.setMatrixAt(slot * CITIES_PER_SEG + k, _hideMatrix);
    }
    waterfallMesh.setMatrixAt(slot, _hideMatrix);
    for (let m = 0; m < MISTS_PER_SEG; m++) {
      wfMistMesh.setMatrixAt(slot * MISTS_PER_SEG + m, _hideMatrix);
    }
    archSpanMesh.setMatrixAt(slot, _hideMatrix);
    archLegMesh.setMatrixAt(slot * 2, _hideMatrix);
    archLegMesh.setMatrixAt(slot * 2 + 1, _hideMatrix);
    neonGantryChord.setMatrixAt(slot, _hideMatrix);
    neonGantryGlow.setMatrixAt(slot, _hideMatrix);
    for (let c = 0; c < 4; c++) {
      neonGantryCable.setMatrixAt(slot * 4 + c, _hideMatrix);
    }
    for (let k = 0; k < PINES_PER_SEG; k++) {
      pineCanopyMesh.setMatrixAt(slot * PINES_PER_SEG + k, _hideMatrix);
      pineTrunkMesh.setMatrixAt(slot * PINES_PER_SEG + k, _hideMatrix);
    }
    roadWallMesh.setMatrixAt(slot, _hideMatrix);
    beachMesh.setMatrixAt(slot, _hideMatrix);

    // Helper: sample exact interpolated wall surface Y at lateral offset `off`
    const sampleCliffY = (offVal, offArr, hArr) => {
      for (let i = 0; i < PROFILE_COUNT - 1; i++) {
        if (offVal >= offArr[i] && offVal <= offArr[i + 1]) {
          const span = Math.max(0.001, offArr[i + 1] - offArr[i]);
          const u = (offVal - offArr[i]) / span;
          return hArr[i] + (hArr[i + 1] - hArr[i]) * u;
        }
      }
      return hArr[6];
    };

    // Avoid cluttering right on top of monumental biome portals
    if (!nearPortal && segIdx >= 0) {
      const r0 = hash2i(segIdx, 101);
      const r1 = hash2i(segIdx, 202);
      const r2 = hash2i(segIdx, 303);

      if (domBiome.id === 'golden_coast') {
        computeWallProfile(segIdx * SUB_Z + 1, -1, hw, WALL_H, _profOff, _profH);
        const offL = Float32Array.from(_profOff);
        const hL = Float32Array.from(_profH);
        computeWallProfile(segIdx * SUB_Z + 1, 1, hw, WALL_H, _profOff, _profH);
        const offR = Float32Array.from(_profOff);
        const hR = Float32Array.from(_profH);

        // Textured Mediterranean hillside villas nestled cleanly into sunlit upper cliff shelves
        const villaPalettes = [0xf8f2e6, 0xf2e1c4, 0xecd4ba, 0xf4eee4];
        const roofPalettes = [0xc97454, 0xd4835e, 0xb86647];
        for (let k = 0; k < VILLAS_PER_SEG; k++) {
          const hk = hash2i(segIdx, 40 + k);
          if (hk < 0.28) continue;
          const side = k === 0 ? -1 : 1;
          const off = hw + 10 + hk * 14;
          const vw = 7.6 + hk * 5.2;
          const vh = 6.2 + hash2i(segIdx, 60 + k) * 4.8;
          const vd = 7.2 + hk * 4.2;
          const shelfY = sampleCliffY(off, side === -1 ? offL : offR, side === -1 ? hL : hR);
          const vy = shelfY + vh * 0.16; // firmly anchored into the cliff rock!
          const px = mx + side * mrx * off;
          const pz = mz + side * mrz * off;
          const wallCol = villaPalettes[(Math.abs(segIdx) + k) % villaPalettes.length];
          const roofCol = roofPalettes[(Math.abs(segIdx) + k) % roofPalettes.length];
          placeBoxMatrix(villaWallMesh, slot * VILLAS_PER_SEG + k, px, vy, pz, mYaw + (hk - 0.5) * 0.28, vw, vh, vd, wallCol);
          placeBoxMatrix(villaRoofMesh, slot * VILLAS_PER_SEG + k, px, vy + vh * 0.5 + vh * 0.21, pz, mYaw + Math.PI * 0.25 + (hk - 0.5) * 0.28, vw * 1.12, vh * 0.52, vd * 1.12, roofCol);
        }

        // Slender grounded Italian cypress spires beside villas & ledges
        for (let k = 0; k < TREES_PER_SEG; k++) {
          const hk = hash2i(segIdx, 70 + k);
          const side = k % 2 === 0 ? -1 : 1;
          const off = hw + 8 + hk * 20;
          const groundY = sampleCliffY(off, side === -1 ? offL : offR, side === -1 ? hL : hR);
          const th = 8.5 + hk * 9.5;
          const tr = 1.65 + hk * 1.45;
          const sJit = (hash2i(segIdx, 90 + k) - 0.5) * SEG_LEN * 0.78;
          const px = mx + _segSample.tx * sJit + side * mrx * off;
          const pz = mz + _segSample.tz * sJit + side * mrz * off;
          const col = k % 2 === 0 ? 0x2f542a : 0x456b32;
          // Embed bottom slightly below shelf so zero trees ever float!
          placeBoxMatrix(treeCrownMesh, slot * TREES_PER_SEG + k, px, groundY + th * 0.34, pz, hk * 6.28, tr, th, tr, col);
        }

        // Iconic Mediterranean umbrella stone pines (Pinus pinea) framing cliff shoulders
        for (let k = 0; k < PINES_PER_SEG; k++) {
          const hk = hash2i(segIdx, 155 + k);
          const side = k === 0 ? -1 : 1;
          const off = hw + 7 + hk * 16;
          const groundY = sampleCliffY(off, side === -1 ? offL : offR, side === -1 ? hL : hR);
          const trunkH = 7.5 + hk * 5.2;
          const crownR = 4.6 + hk * 3.4;
          const sJit = (hash2i(segIdx, 165 + k) - 0.5) * SEG_LEN * 0.7;
          const px = mx + _segSample.tx * sJit + side * mrx * off;
          const pz = mz + _segSample.tz * sJit + side * mrz * off;
          placeBoxMatrix(pineTrunkMesh, slot * PINES_PER_SEG + k, px, groundY + trunkH * 0.32, pz, hk * 6.28, 1.0, trunkH, 1.0);
          const pCol = hk > 0.5 ? 0x4a6f33 : 0x385928;
          placeBoxMatrix(pineCanopyMesh, slot * PINES_PER_SEG + k, px, groundY + trunkH * 0.84, pz, hk * 6.28, crownR, crownR * 0.88, crownR, pCol);
        }

        // Subtle golden sandy pocket beaches sloping gently into coves
        if (r2 > 0.68 && Math.abs(sMid - 195) > 42 && Math.abs(sMid - 340) > 38) {
          const side = r0 > 0.5 ? -1 : 1;
          const off = hw - 0.8;
          const px = mx + side * mrx * off;
          const pz = mz + side * mrz * off;
          placeBoxMatrix(beachMesh, slot, px, WATER_Y + 0.08, pz, mYaw, 5.8, 0.72, 10.2);
        }
      } else if (domBiome.id === 'emerald_fjord') {
        computeWallProfile(segIdx * SUB_Z + 1, -1, hw, WALL_H, _profOff, _profH);
        const crestYL = _profH[6];
        computeWallProfile(segIdx * SUB_Z + 1, 1, hw, WALL_H, _profOff, _profH);
        const crestYR = _profH[6];

        // Dense emerald jungle canopies crowning basalt cliffs
        for (let k = 0; k < TREES_PER_SEG; k++) {
          const hk = hash2i(segIdx, 110 + k);
          const side = k % 2 === 0 ? -1 : 1;
          const off = hw + 9 + hk * 20;
          const crestY = side === -1 ? crestYL : crestYR;
          const ty = Math.max(42, crestY - 4.0);
          const th = 11.5 + hk * 12;
          const tr = 4.6 + hk * 4.8;
          const sJit = (hash2i(segIdx, 130 + k) - 0.5) * SEG_LEN * 0.85;
          const px = mx + _segSample.tx * sJit + side * mrx * off;
          const pz = mz + _segSample.tz * sJit + side * mrz * off;
          const col = hk > 0.5 ? domBiome.foliageAlt : domBiome.foliageMain;
          placeBoxMatrix(treeCrownMesh, slot * TREES_PER_SEG + k, px, ty + th * 0.36, pz, hk * 6.28, tr, th, tr, col);
        }
        // Dark volcanic rock spires rising behind inner walls
        for (let k = 0; k < SPIRES_PER_SEG; k++) {
          const hk = hash2i(segIdx, 140 + k);
          if (hk < 0.35) continue;
          const side = k % 2 === 0 ? -1 : 1;
          const off = hw + 28 + hk * 38;
          const sh = 38 + hk * 56;
          const sr = 6.5 + hk * 8.0;
          const px = mx + side * mrx * off;
          const pz = mz + side * mrz * off;
          placeBoxMatrix(spireMesh, slot * SPIRES_PER_SEG + k, px, 28 + sh * 0.45, pz, hk * 6.28, sr, sh, sr, 0x263236);
        }
        // Soft feathered translucent waterfalls pouring down cliff face with 3 billowing mist puffs!
        if (r0 > 0.58) {
          const side = r1 > 0.5 ? -1 : 1;
          const wfOff = hw - 0.55;
          const wfH = 44 + r2 * 18;
          const wfW = 7.4 + r2 * 5.8;
          const px = mx + side * mrx * wfOff;
          const pz = mz + side * mrz * wfOff;
          const wfYaw = mYaw + (side === -1 ? Math.PI * 0.5 : -Math.PI * 0.5);
          placeBoxMatrix(waterfallMesh, slot, px, wfH * 0.46, pz, wfYaw, wfW, wfH, 2.2);
          // 3 soft billowing spray mist puffs at ocean splash base (faced along track + side)
          placeBoxMatrix(wfMistMesh, slot * MISTS_PER_SEG + 0, mx + side * mrx * (hw - 2.2), 3.6, mz + side * mrz * (hw - 2.2), mYaw, wfW * 2.4, 11.5, 1.0);
          placeBoxMatrix(wfMistMesh, slot * MISTS_PER_SEG + 1, mx + _segSample.tx * 2.5 + side * mrx * (hw - 3.6), 5.2, mz + _segSample.tz * 2.5 + side * mrz * (hw - 3.6), wfYaw, wfW * 2.9, 13.5, 1.0);
          placeBoxMatrix(wfMistMesh, slot * MISTS_PER_SEG + 2, mx - _segSample.tx * 2.2 + side * mrx * (hw - 1.8), 2.4, mz - _segSample.tz * 2.2 + side * mrz * (hw - 1.8), mYaw + 0.4, wfW * 2.1, 8.8, 1.0);
        }
      } else if (domBiome.id === 'crimson_canyon') {
        // Towering stratified sandstone spires & mesas
        for (let k = 0; k < SPIRES_PER_SEG; k++) {
          const hk = hash2i(segIdx, 160 + k);
          if (hk < 0.3) continue;
          const side = k % 2 === 0 ? -1 : 1;
          const off = hw + 24 + hk * 38;
          const sh = 42 + hk * 62;
          const sr = 8.0 + hk * 9.5;
          const px = mx + side * mrx * off;
          const pz = mz + side * mrz * off;
          const col = hk > 0.55 ? 0xd9753b : 0xa34329;
          placeBoxMatrix(spireMesh, slot * SPIRES_PER_SEG + k, px, 28 + sh * 0.45, pz, hk * 6.28, sr, sh, sr, col);
        }
        if (r0 > 0.35) {
          const side = r1 > 0.5 ? -1 : 1;
          const off = hw + 38 + r2 * 44;
          const mh = 54 + r2 * 48;
          const mr = 14 + r0 * 16;
          placeBoxMatrix(mesaMesh, slot, mx + side * mrx * off, 24 + mh * 0.42, mz + side * mrz * off, r2 * 6.28, mr, mh, mr, 0xbf5832);
        }
        // Monumental Curved Natural Sandstone Arches (crown Y >= 48m, underside clears Y >= 36m!)
        if (segIdx % 14 === 5) {
          const span = hw * 2 + 28;
          const archY = 44 + r2 * 7;
          placeBoxMatrix(archSpanMesh, slot, mx, archY, mz, mYaw, span, 36, 12.5, 0xb8522f);
          placeBoxMatrix(archLegMesh, slot * 2, mx - mrx * (hw + 11), archY * 0.42, mz - mrz * (hw + 11), mYaw, 15, archY + 2, 13, 0x993c22);
          placeBoxMatrix(archLegMesh, slot * 2 + 1, mx + mrx * (hw + 11), archY * 0.42, mz + mrz * (hw + 11), mYaw, 15, archY + 2, 13, 0x993c22);
        }
      } else if (domBiome.id === 'arctic_glacier') {
        // Faceted glowing cyan glacial ice spires
        for (let k = 0; k < SPIRES_PER_SEG; k++) {
          const hk = hash2i(segIdx, 210 + k);
          const side = k % 2 === 0 ? -1 : 1;
          const off = hw + 12 + hk * 32;
          const sh = 34 + hk * 58;
          const sr = 5.5 + hk * 8.5;
          const px = mx + side * mrx * off;
          const pz = mz + side * mrz * off;
          const col = hk > 0.5 ? 0xd9f5ff : 0x7fd4ed;
          placeBoxMatrix(spireMesh, slot * SPIRES_PER_SEG + k, px, 26 + sh * 0.42, pz, hk * 6.28, sr, sh, sr, col);
        }
        // Floating angular ice floes parked safely against cliff waterline
        for (let k = 0; k < FLOES_PER_SEG; k++) {
          const hk = hash2i(segIdx, 230 + k);
          if (hk < 0.32) continue;
          const side = k === 0 ? -1 : 1;
          const off = hw + 0.6 + hk * 1.4;
          const fw = 5.5 + hk * 5.0;
          const fd = 4.2 + hk * 4.5;
          const sJit = (hash2i(segIdx, 240 + k) - 0.5) * SEG_LEN * 0.6;
          placeBoxMatrix(
            iceFloeMesh,
            slot * FLOES_PER_SEG + k,
            mx + _segSample.tx * sJit + side * mrx * off,
            WATER_Y + 0.45,
            mz + _segSample.tz * sJit + side * mrz * off,
            hk * 6.28,
            fw,
            1.4 + hk * 1.1,
            fd
          );
        }
      } else if (domBiome.id === 'dusk_skyline') {
        // Towering illuminated glass skyscrapers flanking the Neon Strait!
        for (let k = 0; k < CITIES_PER_SEG; k++) {
          const hk = hash2i(segIdx, 260 + k);
          const side = k === 0 ? -1 : 1;
          const off = hw + 22 + hk * 24;
          const ch = 68 + hk * 86;
          const cw = 15 + hash2i(segIdx, 270 + k) * 14;
          const cd = 14 + hash2i(segIdx, 280 + k) * 11;
          const px = mx + side * mrx * off;
          const pz = mz + side * mrz * off;
          const tint = hk > 0.5 ? 0x6f98b8 : 0x526b8c;
          placeBoxMatrix(cityMesh, slot * CITIES_PER_SEG + k, px, ch * 0.44 + 8, pz, mYaw, cw, ch, cd, tint);
          if (ch > 102) {
            placeBoxMatrix(roofBeaconMesh, slot * CITIES_PER_SEG + k, px, ch * 0.94 + 10, pz, 0, 1.3, 1.3, 1.3);
          }
        }
        // Sleek curved steel suspension gantries with glowing cyan arch chord & vertical hanger cables
        if (segIdx % 12 === 4) {
          const span = hw * 2 + 20;
          const gy = 40;
          const archH = 26;
          placeBoxMatrix(neonGantryChord, slot, mx, gy, mz, mYaw, span, archH, 3.6);
          placeBoxMatrix(neonGantryGlow, slot, mx, gy - 0.8, mz, mYaw, span, archH, 3.8);
          placeBoxMatrix(archLegMesh, slot * 2, mx - mrx * (hw + 7), gy * 0.62, mz - mrz * (hw + 7), mYaw, 3.8, gy + 16, 4.4, 0x26384d);
          placeBoxMatrix(archLegMesh, slot * 2 + 1, mx + mrx * (hw + 7), gy * 0.62, mz + mrz * (hw + 7), mYaw, 3.8, gy + 16, 4.4, 0x26384d);
          // 4 delicate vertical hanger cables rising cleanly from deck/portal height to arch curve
          const cableFracs = [-0.28, -0.11, 0.11, 0.28];
          for (let c = 0; c < 4; c++) {
            const frac = cableFracs[c];
            const u = frac * 2;
            const cOff = frac * span;
            const cyTop = gy + archH * 0.42 * (1 - u * u);
            const chLen = Math.max(4, cyTop - (gy - 4));
            placeBoxMatrix(
              neonGantryCable,
              slot * 4 + c,
              mx + mrx * cOff,
              gy - 4 + chLen * 0.5,
              mz + mrz * cOff,
              mYaw,
              1.0,
              chLen,
              1.0
            );
          }
        }
      }
    }

    markPropsDirty();
  }

  // Update monumental biome transition portal landmarks every s = k * BIOME_LENGTH (k >= 1)
  function updatePortals(s) {
    const bLen = WORLD.BIOME_LENGTH || 2050;
    const minK = Math.max(1, Math.floor((s - VISIBLE_BEHIND) / bLen));
    const maxK = Math.ceil((s + VISIBLE_AHEAD) / bLen);

    for (let i = 0; i < PORTAL_COUNT; i++) {
      const k = minK + i;
      const p = portalGroupList[i];
      if (k > maxK) {
        p.group.visible = false;
        p.portalK = -1;
        continue;
      }

      p.group.visible = true;
      if (p.portalK !== k) {
        p.portalK = k;
        const ps = k * bLen;
        track.sample(ps, _segSample);
        const targetBiome = BIOMES[k % BIOMES.length];
        const hw = _segSample.halfWidth;
        const span = hw * 2 + 22;

        p.group.position.set(_segSample.x, WATER_Y, _segSample.z);
        p.group.rotation.set(0, _segSample.yaw, 0);

        p.pL.position.set(-(hw + 7.5), 50, 0);
        p.pR.position.set(hw + 7.5, 50, 0);
        p.stripL.position.set(-(hw + 3.8), 46, 0);
        p.stripR.position.set(hw + 3.8, 46, 0);
        p.capL.position.set(-(hw + 7.5), 108, 0);
        p.capR.position.set(hw + 7.5, 108, 0);

        // Monumental curved arch span soaring high over water (underside Y >= 46m -> 33m+ clearance!)
        p.beam.scale.set(span, 44, 9.5);
        p.beam.position.set(0, 48, 0);
        p.crest.scale.set(span * 0.98, 44, 9.8);
        p.crest.position.set(0, 46.8, 0);
        p.beaconL.position.set(-(hw + 7.5), 118, 0);
        p.beaconR.position.set(hw + 7.5, 118, 0);

        p.crestMat.color.setHex(targetBiome.accent ? parseInt(targetBiome.accent.replace('#', ''), 16) : targetBiome.sunGlow);
      }
    }
  }

  function updateSegments(s) {
    const startIdx = Math.floor((s - VISIBLE_BEHIND) / SEG_LEN);
    for (let i = 0; i < SLOT_COUNT; i++) {
      const targetIdx = startIdx + i;
      const slot = ((targetIdx % SLOT_COUNT) + SLOT_COUNT) % SLOT_COUNT;
      const seg = segments[slot];
      if (seg.segIdx !== targetIdx) {
        populateSegment(seg, targetIdx);
      }
    }
    flushPropsDirty();
  }

  // ---------------------------------------------------------------------------
  // 9. Public API Implementation
  // ---------------------------------------------------------------------------
  function applyBiomeVisuals(biome, animTime) {
    // Sky Dome uniforms
    skyBundle.uniforms.uTime.value = animTime;
    skyBundle.uniforms.uSkyZenith.value.setHex(biome.skyZenith);
    skyBundle.uniforms.uSkyMid.value.setHex(biome.skyMid);
    skyBundle.uniforms.uSkyHorizon.value.setHex(biome.skyHorizon);
    skyBundle.uniforms.uCloudColor.value.setHex(biome.cloudColor);
    skyBundle.uniforms.uCloudShadow.value.setHex(biome.cloudShadow);
    skyBundle.uniforms.uSunDir.value.copy(_sunDirVec);
    skyBundle.uniforms.uSunColor.value.setHex(biome.sunColor);
    skyBundle.uniforms.uSunGlow.value.setHex(biome.sunGlow);
    skyBundle.uniforms.uSunDiscSize.value = biome.sunDiscSize;
    skyBundle.uniforms.uAuroraStrength.value = biome.auroraStrength;
    skyBundle.uniforms.uStarStrength.value = biome.starStrength;

    // Ocean Water uniforms
    waterBundle.uniforms.uTime.value = animTime;
    waterBundle.uniforms.uWaveHeight.value = biome.waveHeight;
    waterBundle.uniforms.uWaveSpeed.value = biome.waveSpeed;
    waterBundle.uniforms.uWaterDeep.value.setHex(biome.waterDeep);
    waterBundle.uniforms.uWaterShallow.value.setHex(biome.waterShallow);
    waterBundle.uniforms.uWaterHighlight.value.setHex(biome.waterHighlight);
    waterBundle.uniforms.uWaterFoam.value.setHex(biome.waterFoam);
    waterBundle.uniforms.uWaterGlint.value.setHex(biome.waterGlint);
    waterBundle.uniforms.uSkyHorizon.value.setHex(biome.skyHorizon);
    waterBundle.uniforms.uSkyZenith.value.setHex(biome.skyZenith);
    waterBundle.uniforms.uSunDir.value.copy(_sunDirVec);
    waterBundle.uniforms.uSunColor.value.setHex(biome.sunColor);
    waterBundle.uniforms.uSunGlow.value.setHex(biome.sunGlow);
    waterBundle.uniforms.uFogColor.value.setHex(biome.fogColor);
    waterBundle.uniforms.uFogNear.value = biome.fogNear;
    waterBundle.uniforms.uFogFar.value = biome.fogFar;
    waterBundle.uniforms.uFresnelPower.value = biome.fresnelPower;
    waterBundle.uniforms.uWaterRoughness.value = biome.waterRoughness;

    // Wall, foam & waterfall uniforms
    wallBundle.uniforms.uTime.value = animTime;
    const isNeon = biome.id === 'dusk_skyline' ? 1.0 : clampNum((biome.emissiveStrength - 0.25) / 0.6, 0.0, 1.0);
    const isIce = biome.id === 'arctic_glacier' ? 1.0 : clampNum(biome.auroraStrength * 1.1, 0.0, 1.0);
    waterBundle.uniforms.uDuskCool.value = isNeon;
    wallBundle.uniforms.uNeonGuide.value = isNeon;
    wallBundle.uniforms.uIceGlow.value = isIce;
    shoreFoamBundle.uniforms.uTime.value = animTime;
    shoreFoamBundle.uniforms.uFoamColor.value.setHex(biome.waterFoam);
    shoreFoamBundle.uniforms.uFoamBoost.value = biome.id === 'dusk_skyline' ? 0.72 : 1.05;
    waterfallBundle.uniforms.uTime.value = animTime;

    // Atmospheric scene fog & background
    if (scene.fog) {
      scene.fog.color.setHex(biome.fogColor);
      scene.fog.near = biome.fogNear;
      scene.fog.far = biome.fogFar;
    }
    if (scene.background && scene.background.isColor) {
      scene.background.setHex(biome.fogColor);
    }

    // Scene lights
    hemiLight.color.setHex(biome.hemiSky);
    hemiLight.groundColor.setHex(biome.hemiGround);
    hemiLight.intensity = biome.hemiIntensity;
    sunLight.color.setHex(biome.sunColor);
    sunLight.intensity = biome.sunIntensity;
    rimLight.color.setHex(biome.rimColor);
    rimLight.intensity = biome.rimIntensity;

    // City window glow scales up richly in dusk skyline
    cityMat.emissiveIntensity = biome.id === 'dusk_skyline' ? 2.1 : 1.15;

    // Speed motes tint & aviation beacon blink
    moteMat.color.setHex(biome.particleColor);
    const blink = Math.sin(animTime * 5.2) > 0.35 ? 1.0 : 0.18;
    beaconMat.color.setRGB(1.0 * blink, 0.18 * blink, 0.12 * blink);
  }

  function updateSpeedFX(s, speed, animTime) {
    const speedNorm = clampNum((speed - 140) / 170, 0.25, 1.3);
    streakMat.opacity = 0.065 + speedNorm * 0.095;

    // Fast peripheral air-speed streaks strictly outside center sightline
    for (let i = 0; i < STREAK_COUNT; i++) {
      const st = streakSeeds[i];
      const rel = ((st.sOff - s * st.speedMul * 1.18) % 280 + 280) % 280;
      const sampleS = s + rel - 22;
      track.sample(sampleS, _trackSample);
      const lat = st.side * Math.max(20, _trackSample.halfWidth - st.distFromEdge);
      const px = _trackSample.x + _trackSample.rx * lat;
      const pz = _trackSample.z + _trackSample.rz * lat;
      _euler.set(0, _trackSample.yaw, 0);
      _quat.setFromEuler(_euler);
      _pos.set(px, st.y, pz);
      _scale.set(0.7 + speedNorm * 0.4, 1.0, st.len * (0.7 + speedNorm * 0.75));
      _mat4.compose(_pos, _quat, _scale);
      streakMesh.setMatrixAt(i, _mat4);
    }
    streakMesh.instanceMatrix.needsUpdate = true;

    // Atmospheric drifting motes (spray, dust, snow flurries, dusk embers)
    for (let i = 0; i < MOTE_COUNT; i++) {
      const m = moteSeeds[i];
      const rel = ((m.sOff - s * 1.02) % 220 + 220) % 220;
      const sampleS = s + rel - 18;
      track.sample(sampleS, _trackSample);
      const lat = clampNum(m.lat + Math.sin(animTime * 1.6 + m.driftPhase) * 2.2, -(_trackSample.halfWidth - 2), _trackSample.halfWidth - 2);
      const py = m.y + Math.cos(animTime * 1.9 + m.driftPhase) * 1.4;
      const px = _trackSample.x + _trackSample.rx * lat;
      const pz = _trackSample.z + _trackSample.rz * lat;
      _euler.set(0, _trackSample.yaw, 0);
      _quat.setFromEuler(_euler);
      _pos.set(px, Math.max(1.2, py), pz);
      _scale.set(m.size, m.size, m.size);
      _mat4.compose(_pos, _quat, _scale);
      moteMesh.setMatrixAt(i, _mat4);
    }
    moteMesh.instanceMatrix.needsUpdate = true;
  }

  let initialized = false;
  function update(dt, s, jetWorldPos, lateralOffset, speed, elapsedTime) {
    const safeS = Math.max(0, s || 0);
    const t = typeof elapsedTime === 'number' ? elapsedTime : performance.now() * 0.001;

    // Compute smooth biome blend state
    getBiomeBlendState(safeS, _biomeState);
    lerpBiome(BIOMES[_biomeState.index], BIOMES[_biomeState.nextIndex], _biomeState.blend, _biomeBlended);
    _sunDirVec.set(_biomeBlended.sunDir[0], _biomeBlended.sunDir[1], _biomeBlended.sunDir[2]).normalize();

    applyBiomeVisuals(_biomeBlended, t);

    // Anchor sky dome & ocean skirt smoothly to jet
    track.sample(safeS, _trackSample);
    const jx = jetWorldPos ? jetWorldPos.x : _trackSample.x;
    const jz = jetWorldPos ? jetWorldPos.z : _trackSample.z;
    const jy = jetWorldPos ? jetWorldPos.y : WORLD.ALTITUDE;

    skyMesh.position.set(jx, Math.max(0, jy * 0.35), jz);
    skirtMesh.position.set(jx, WATER_Y - 1.35, jz);

    // Snap ocean mesh ahead along forward track direction so waves stay anchored in WORLD SPACE!
    const aheadX = jx + _trackSample.tx * 290;
    const aheadZ = jz + _trackSample.tz * 290;
    const snapX = Math.floor(aheadX / OCEAN_SNAP) * OCEAN_SNAP;
    const snapZ = Math.floor(aheadZ / OCEAN_SNAP) * OCEAN_SNAP;
    oceanMesh.position.set(snapX, WATER_Y, snapZ);
    waterBundle.uniforms.uOceanOffset.value.set(snapX, snapZ);

    // Shadow-casting sun light tightly tracks jet position
    sunLight.position.set(
      jx + _sunDirVec.x * 165,
      Math.max(48, jy + _sunDirVec.y * 165),
      jz + _sunDirVec.z * 165
    );
    sunLight.target.position.set(jx + _trackSample.tx * 45, 8, jz + _trackSample.tz * 45);
    sunLight.target.updateMatrixWorld();

    // Cool/warm sculpted rim light opposite sun direction
    rimLight.position.set(
      jx - _sunDirVec.x * 110,
      54,
      jz - _sunDirVec.z * 110
    );

    // Update hero coastal landmarks (lighthouse promontories, 5-arch stone viaducts, god-rays, distant mountains)
    const bLen = WORLD.BIOME_LENGTH || 2050;
    const cycleLen = bLen * BIOMES.length;
    const goldenFade =
      _biomeState.index === 0
        ? 1.0 - _biomeState.blend
        : _biomeState.nextIndex === 0
        ? _biomeState.blend
        : 0.0;

    // Beacon glow breathing + lighthouse placement (first hero lighthouse at s=195m RIGHT headland!)
    const lhOffsets = [195, 1140];
    const baseCycle = Math.floor(safeS / cycleLen);
    let lhSlot = 0;
    for (let cy = baseCycle; cy <= baseCycle + 1 && lhSlot < LIGHTHOUSE_COUNT; cy++) {
      const cyStart = cy * cycleLen;
      for (const off of lhOffsets) {
        if (lhSlot >= LIGHTHOUSE_COUNT) break;
        const ls = cyStart + off;
        if (ls >= safeS - VISIBLE_BEHIND && ls <= safeS + VISIBLE_AHEAD) {
          const lh = lighthousePool[lhSlot++];
          lh.group.visible = true;
          if (lh.targetS !== ls) {
            lh.targetS = ls;
            track.sample(ls, _segSample);
            const hw = _segSample.halfWidth;
            // Right-hand jutting headland matching concept composition!
            const sideOff = hw + 3.2;
            lh.group.position.set(
              _segSample.x + _segSample.rx * sideOff,
              WATER_Y,
              _segSample.z + _segSample.rz * sideOff
            );
            lh.group.rotation.set(0, _segSample.yaw, 0);
          }
          const pulse = 0.62 + 0.38 * Math.sin(t * 2.6 + lhSlot * 1.4);
          lh.halo.scale.setScalar(0.85 + pulse * 0.45);
          lh.halo.rotation.y = -lh.group.rotation.y + _trackSample.yaw;
        }
      }
    }
    while (lhSlot < LIGHTHOUSE_COUNT) {
      const lh = lighthousePool[lhSlot++];
      lh.group.visible = false;
      lh.targetS = -1;
    }

    // Grand 5-arch Roman stone viaduct placement (first hero viaduct at s=340m straight behind lighthouse!)
    const vdOffsets = [340, 1290];
    let vdSlot = 0;
    for (let cy = baseCycle; cy <= baseCycle + 1 && vdSlot < VIADUCT_COUNT; cy++) {
      const cyStart = cy * cycleLen;
      for (const off of vdOffsets) {
        if (vdSlot >= VIADUCT_COUNT) break;
        const vs = cyStart + off;
        if (vs >= safeS - VISIBLE_BEHIND && vs <= safeS + VISIBLE_AHEAD) {
          const vd = viaductPool[vdSlot++];
          vd.group.visible = true;
          if (vd.targetS !== vs) {
            vd.targetS = vs;
            track.sample(vs, _segSample);
            vd.group.position.set(_segSample.x, WATER_Y, _segSample.z);
            vd.group.rotation.set(0, _segSample.yaw, 0);
          }
        }
      }
    }
    while (vdSlot < VIADUCT_COUNT) {
      const vd = viaductPool[vdSlot++];
      vd.group.visible = false;
      vd.targetS = -1;
    }

    // Diagonal golden volumetric sunbeams streaming across upper-right cliff in Amalfi Coast
    godRayGroup.visible = goldenFade > 0.02;
    if (godRayGroup.visible) {
      for (let i = 0; i < godRayPlanes.length; i++) {
        const gp = godRayPlanes[i];
        const rc = gp.cfg;
        const px = jx + _trackSample.tx * rc.ahead + _trackSample.rx * rc.offX;
        const pz = jz + _trackSample.tz * rc.ahead + _trackSample.rz * rc.offX;
        gp.mesh.position.set(px, rc.offY, pz);
        gp.mesh.rotation.set(0, _trackSample.yaw, rc.rotZ);
        const breathe = 0.85 + 0.15 * Math.sin(t * 0.9 + i * 1.7);
        gp.mat.userData.uStrength.value = rc.baseOp * goldenFade * breathe;
      }
    }

    // Layered hazy blue-slate distant mountain peaks framing sunlit horizon beyond viaduct
    mountainRingGroup.visible = goldenFade > 0.02;
    if (mountainRingGroup.visible) {
      mountainRingGroup.position.set(jx, WATER_Y, jz);
      mountainRingGroup.rotation.set(0, _trackSample.yaw * 0.65, 0);
      for (let i = 0; i < mtnMats.length; i++) {
        mtnMats[i].opacity = mtnPeaks[i].op * goldenFade;
      }
    }

    // Recycle curving canyon segments & transition portals
    updateSegments(safeS);
    updatePortals(safeS);
    updateSpeedFX(safeS, speed || WORLD.BASE_SPEED, t);

    initialized = true;
  }

  function reset() {
    for (let i = 0; i < segments.length; i++) {
      segments[i].segIdx = -999999;
    }
    for (let i = 0; i < portalGroupList.length; i++) {
      portalGroupList[i].portalK = -1;
      portalGroupList[i].group.visible = false;
    }
    for (let i = 0; i < lighthousePool.length; i++) {
      lighthousePool[i].targetS = -1;
      lighthousePool[i].group.visible = false;
    }
    for (let i = 0; i < viaductPool.length; i++) {
      viaductPool[i].targetS = -1;
      viaductPool[i].group.visible = false;
    }
    initialized = false;
    update(0, 0, { x: 0, y: WORLD.ALTITUDE, z: 0 }, 0, WORLD.BASE_SPEED, 0);
  }

  function checkCollision(s, lateralOffset, halfSpan) {
    const safeS = Math.max(0, s || 0);
    track.sample(safeS, _collSample);
    const span = typeof halfSpan === 'number' ? halfSpan : 4.1;
    if (Math.abs(lateralOffset) + span > _collSample.halfWidth) {
      const side = lateralOffset >= 0 ? 1 : -1;
      const hitLat = side * _collSample.halfWidth;
      const nxRaw = -side * _collSample.rx;
      const nzRaw = -side * _collSample.rz;
      const nyRaw = 0.10;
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
    const span = typeof halfSpan === 'number' ? halfSpan : 4.1;
    const gap = _proxSample.halfWidth - (Math.abs(lateralOffset) + span);
    const warnDist = 14.0;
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
    for (let i = 0; i < disposables.length; i++) {
      const item = disposables[i];
      if (item && typeof item.dispose === 'function') {
        item.dispose();
      }
    }
    disposables.length = 0;
  }

  // Build initial world frame immediately so title view renders seamlessly from frame 1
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
