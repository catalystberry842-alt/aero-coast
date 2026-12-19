/**
 * WebGPU / TSL Open Tropical Archipelago world engine for AERO COAST v3 (900 m/s scale).
 * Pure Three.js NodeMaterials & TSL — ZERO raw GLSL ShaderMaterial.
 *
 * Key visual pillars:
 *   - Vivid royal-azure sky dome fading to aqua-cream horizon haze + high top-right sun
 *   - Huge sculpted 3D cumulus cloud banks (sunlit white crowns, soft sky-blue undersides)
 *   - Soft feathered diagonal top-right radiating sunbeams (zero rectangular edges)
 *   - Crystal sapphire-to-turquoise rolling ocean with crisp white curling wave crests,
 *     right-horizon golden sun glitter, and wave-hugging turquoise shallow halos + surf rings
 *   - Wide open tropical islands, chiseled faceted cliffs with lime-green grass caps,
 *     curved golden sandy pocket beaches, nearshore boulder clusters, leaning feathery palm trees
 *   - Towering hazy distant volcanic mountain islands along the horizon
 *   - Subtle peripheral 900 m/s supersonic slipstream streaks
 */
import * as TSL from 'three/tsl';
import { BIOMES, getBiomeBlendState, lerpBiome } from './biomes.js';

const {
  Fn,
  uniform,
  uv,
  positionLocal,
  positionWorld,
  normalWorld,
  modelWorldMatrix,
  cameraPosition,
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
 * Ensures every BufferGeometry has valid normalized normals so TSL NormalNode never warns.
 */
function ensureNormals(geom, forceFlat = false) {
  const out = forceFlat && geom.index ? geom.toNonIndexed() : geom;
  if (forceFlat || !out.attributes.normal) {
    out.computeVertexNormals();
  }
  return out;
}

/**
 * Shared 4-octave directional Gerstner-like wave model scaled for the 900 m/s
 * open tropical archipelago. Reused by both the ocean mesh AND shallow-water
 * turquoise halos / breaking surf rings so they hug every wave with zero clipping.
 */
const WAVE_D1 = vec2(0.84, 0.54);
const WAVE_D2 = vec2(-0.56, 0.83);
const WAVE_D3 = vec2(0.32, -0.95);
const WAVE_D4 = vec2(-0.91, -0.41);

function evalSharedWaveHeight(xz, tScaled, uWaveHeight) {
  const p1 = dot(xz, WAVE_D1).mul(0.032).add(tScaled.mul(1.22));
  const p2 = dot(xz, WAVE_D2).mul(0.058).add(tScaled.mul(1.62));
  const p3 = dot(xz, WAVE_D3).mul(0.104).add(tScaled.mul(2.15));
  const p4 = dot(xz, WAVE_D4).mul(0.162).add(tScaled.mul(2.75));

  const w1 = sin(p1).mul(0.50).add(sin(p1.mul(2.0).sub(0.55)).mul(0.11));
  const w2 = sin(p2).mul(0.28).add(sin(p2.mul(2.0).sub(0.45)).mul(0.07));
  const w3 = sin(p3).mul(0.15);
  const w4 = sin(p4).mul(0.08);
  return w1.add(w2).add(w3).add(w4).mul(uWaveHeight);
}

function evalSharedWaveSlope(xz, tScaled, uWaveHeight) {
  const p1 = dot(xz, WAVE_D1).mul(0.032).add(tScaled.mul(1.22));
  const p2 = dot(xz, WAVE_D2).mul(0.058).add(tScaled.mul(1.62));
  const p3 = dot(xz, WAVE_D3).mul(0.104).add(tScaled.mul(2.15));
  const p4 = dot(xz, WAVE_D4).mul(0.162).add(tScaled.mul(2.75));

  const c1 = cos(p1).mul(0.0160).add(cos(p1.mul(2.0).sub(0.55)).mul(0.0070));
  const c2 = cos(p2).mul(0.0162).add(cos(p2.mul(2.0).sub(0.45)).mul(0.0081));
  const c3 = cos(p3).mul(0.0156);
  const c4 = cos(p4).mul(0.0130);

  const sx = WAVE_D1.x.mul(c1).add(WAVE_D2.x.mul(c2)).add(WAVE_D3.x.mul(c3)).add(WAVE_D4.x.mul(c4)).mul(uWaveHeight);
  const sz = WAVE_D1.y.mul(c1).add(WAVE_D2.y.mul(c2)).add(WAVE_D3.y.mul(c3)).add(WAVE_D4.y.mul(c4)).mul(uWaveHeight);
  return vec2(sx, sz);
}

/**
 * Crystal Sapphire-to-Turquoise Animated Ocean (pure TSL NodeMaterial).
 */
function buildOceanMaterial(THREE, textures, fallbackNormal, fallbackFoam) {
  const waterNormalTex = textures.waterNormal || fallbackNormal;
  const foamTex = textures.foamMap || fallbackFoam;

  const uTime = uniform(0);
  const uWaveHeight = uniform(1.65);
  const uWaveSpeed = uniform(1.35);
  const uWaterDeep = uniform(new THREE.Color(0x024685));
  const uWaterMid = uniform(new THREE.Color(0x0572b8));
  const uWaterShallow = uniform(new THREE.Color(0x08c9d6));
  const uWaterHighlight = uniform(new THREE.Color(0x1ee2eb));
  const uWaterFoam = uniform(new THREE.Color(0xffffff));
  const uWaterGlint = uniform(new THREE.Color(0xfff2c7));
  const uSkyHorizon = uniform(new THREE.Color(0xbce8fc));
  const uSkyZenith = uniform(new THREE.Color(0x0c63d4));
  const uSunDir = uniform(new THREE.Vector3(0.68, 0.56, -0.47).normalize());
  const uSunColor = uniform(new THREE.Color(0xfff8df));
  const uSunGlow = uniform(new THREE.Color(0xffe49e));
  const uFogColor = uniform(new THREE.Color(0x8fd2f7));
  const uFogNear = uniform(950);
  const uFogFar = uniform(2700);
  const uFresnelPower = uniform(3.1);
  const uWaterRoughness = uniform(0.12);
  const uOceanOffset = uniform(new THREE.Vector2(0, 0));

  const worldXZVertex = positionLocal.xz.add(uOceanOffset);
  const tScaled = uTime.mul(uWaveSpeed);

  // Smooth wave attenuation toward far horizon so silhouette stays calm & clean
  const distToCamVert = length(worldXZVertex.sub(cameraPosition.xz));
  const waveAtten = float(1.0).sub(smoothstep(float(900.0), float(2400.0), distToCamVert));
  const dispY = evalSharedWaveHeight(worldXZVertex, tScaled, uWaveHeight).mul(waveAtten);

  // Subtle horizontal Gerstner chop for crisp rolling crests
  const chopX = sin(dot(worldXZVertex, WAVE_D1).mul(0.032).add(tScaled.mul(1.22)))
    .mul(uWaveHeight).mul(0.45).mul(waveAtten);
  const chopZ = sin(dot(worldXZVertex, WAVE_D2).mul(0.058).add(tScaled.mul(1.62)))
    .mul(uWaveHeight).mul(0.38).mul(waveAtten);

  const displacedPos = vec3(
    positionLocal.x.add(chopX),
    positionLocal.y.add(dispY),
    positionLocal.z.add(chopZ)
  );

  const vWorldPos = varying(
    vec3(worldXZVertex.x.add(chopX), dispY, worldXZVertex.y.add(chopZ)),
    'vOceanWorldPos'
  );
  const vCrest = varying(dispY, 'vOceanCrest');

  const colorNode = Fn(() => {
    const wxz = vWorldPos.xz;
    const viewVec = cameraPosition.sub(vWorldPos);
    const dist = length(viewVec);
    const V = normalize(viewVec);
    const L = normalize(uSunDir);

    const detailFade = float(1.0).sub(smoothstep(float(550.0), float(2100.0), dist));
    const microFade = float(1.0).sub(smoothstep(float(140.0), float(950.0), dist));

    const baseSlope = evalSharedWaveSlope(wxz, tScaled, uWaveHeight).mul(1.18);

    // 4 counter-rotating scrolling procedural normal layers in world XZ
    const uvA = wxz.mul(0.0085).add(vec2(tScaled.mul(0.018), tScaled.mul(0.012)));
    const uvB = vec2(
      wxz.x.mul(0.80).sub(wxz.y.mul(0.60)),
      wxz.x.mul(0.60).add(wxz.y.mul(0.80))
    ).mul(0.017).add(vec2(tScaled.mul(-0.024), tScaled.mul(0.019)));
    const uvC = vec2(
      wxz.x.mul(-0.62).sub(wxz.y.mul(0.78)),
      wxz.x.mul(0.78).sub(wxz.y.mul(0.62))
    ).mul(0.032).add(vec2(tScaled.mul(0.032), tScaled.mul(-0.028)));
    const uvD = wxz.mul(0.064).add(vec2(tScaled.mul(-0.042), tScaled.mul(-0.035)));

    const nA = texture(waterNormalTex, uvA).rgb.mul(2.0).sub(1.0);
    const nB = texture(waterNormalTex, uvB).rgb.mul(2.0).sub(1.0);
    const nC = texture(waterNormalTex, uvC).rgb.mul(2.0).sub(1.0);
    const nD = texture(waterNormalTex, uvD).rgb.mul(2.0).sub(1.0);

    const rippleXY = nA.xy.mul(0.38)
      .add(nB.xy.mul(0.32))
      .add(nC.xy.mul(0.22).mul(detailFade))
      .add(nD.xy.mul(0.14).mul(microFade));

    const chopAmp = float(0.28).add(uWaterRoughness.mul(0.72));
    const nx = baseSlope.x.negate().add(rippleXY.x.mul(chopAmp));
    const nz = baseSlope.y.negate().add(rippleXY.y.mul(chopAmp));
    const N = normalize(vec3(nx, float(1.0), nz));

    // Schlick Fresnel reflection (kept restrained so deep crystal sapphire blue dominates!)
    const NdotV = clamp(dot(N, V), float(0.0), float(1.0));
    const f0 = float(0.032);
    const fresnel = f0.add(
      float(1.0).sub(f0).mul(pow(max(float(1.0).sub(NdotV), float(0.0001)), uFresnelPower))
    );

    // Rich crystal sapphire troughs -> vibrant cobalt mid-slopes -> turquoise subsurface crests
    const crestNorm = clamp(vCrest.div(max(uWaveHeight, float(0.25))).mul(0.55).add(0.42), float(0.0), float(1.0));
    const bodyBase = mix(uWaterDeep, uWaterMid, pow(max(crestNorm, float(0.0001)), float(1.45)).mul(0.84));

    const backLight = pow(max(dot(V, L.negate()), float(0.0001)), float(2.8));
    const sunThrough = pow(max(crestNorm, float(0.0001)), float(2.6))
      .mul(float(0.24).add(backLight.mul(0.55)))
      .mul(max(dot(N, L).mul(0.45).add(0.55), float(0.0)));
    const subCol = mix(uWaterShallow, uWaterHighlight, float(0.38));
    const waterBody = bodyBase.add(subCol.mul(sunThrough).mul(0.46));

    // Reflected sky dome + soft Mie sun sheen
    const R = normalize(reflect(V.negate(), N));
    const reflElev = clamp(R.y, float(0.0), float(1.0));
    const reflSky = mix(uSkyHorizon, uSkyZenith, pow(max(reflElev, float(0.0001)), float(0.55)));
    const reflSunDot = max(dot(R, L), float(0.0));
    const reflMie = pow(max(reflSunDot, float(0.0001)), float(10.0)).mul(0.42);
    const reflColor = reflSky.add(uSunGlow.mul(reflMie));

    // Crisp dual-lobe warm golden-white sun glitter shimmer path toward the right horizon!
    const specBroad = pow(max(reflSunDot, float(0.0001)), float(34.0)).mul(0.62);
    const specSharp = pow(max(reflSunDot, float(0.0001)), float(240.0)).mul(3.15);
    const shimmerNoise = clamp(abs(rippleXY.x.sub(rippleXY.y)).mul(1.75), float(0.28), float(1.30));
    const sunSpec = uWaterGlint.mul(specBroad.mul(0.72)).add(uSunColor.mul(specSharp.mul(shimmerNoise)));

    // Keep deep sapphire sea bold & saturated (0.04..0.46 Fresnel sky reflection mix)
    const surfaceCol = mix(waterBody, reflColor, clamp(fresnel.mul(0.42).add(0.04), float(0.0), float(0.46)))
      .add(sunSpec.mul(float(0.65).add(detailFade.mul(0.35))));

    // Sample min(R, A) so foam is strictly lacy even if RGB is solid white or grayscale!
    const fUv1 = wxz.mul(0.0115).add(vec2(tScaled.mul(0.022), tScaled.mul(-0.011)));
    const fUv2 = wxz.mul(0.0245).add(vec2(tScaled.mul(-0.018), tScaled.mul(0.020)));
    const fUv3 = vec2(wxz.x.mul(0.0062), wxz.y.mul(0.021)).add(vec2(tScaled.mul(0.014), tScaled.mul(0.004)));
    const fS1 = texture(foamTex, fUv1);
    const fS2 = texture(foamTex, fUv2);
    const fS3 = texture(foamTex, fUv3);
    const foam1 = min(fS1.r, fS1.a);
    const foam2 = min(fS2.r, fS2.a);
    const foam3 = min(fS3.r, fS3.a);
    const lacyFoam = foam1.mul(0.58).add(foam2.mul(0.42));

    // Crisp bright WHITE curling wave crests restricted strictly to top ~10% of swells!
    const crestMask = smoothstep(
      float(0.77),
      float(0.95),
      crestNorm.mul(0.72).add(lacyFoam.mul(0.52))
    );
    const streakMask = smoothstep(float(0.82), float(0.97), foam3)
      .mul(smoothstep(float(0.45), float(0.88), crestNorm))
      .mul(0.38);
    const whitecap = clamp(crestMask.add(streakMask), float(0.0), float(1.0))
      .mul(float(0.24).add(detailFade.mul(0.76)));

    // Subtle crisp turquoise accent right beneath breaking whitecap peaks
    const foamFringe = smoothstep(float(0.64), float(0.80), crestNorm.mul(0.72).add(lacyFoam.mul(0.45)))
      .mul(float(1.0).sub(crestMask))
      .mul(0.26)
      .mul(detailFade);
    const fringedCol = mix(surfaceCol, uWaterHighlight, foamFringe);
    const foamLitCol = mix(fringedCol, uWaterFoam, whitecap.mul(0.86));

    // Smooth aqua-cream horizon fog fade
    const fogFactor = smoothstep(uFogNear, uFogFar, dist);
    const viewDirNorm = normalize(V.negate());
    const viewSun = max(dot(viewDirNorm, L), float(0.0));
    const horizonFogCol = mix(
      uFogColor,
      mix(uSkyHorizon, uSunGlow, float(0.30)),
      pow(max(viewSun, float(0.0001)), float(3.0)).mul(0.55)
    );
    return mix(foamLitCol, horizonFogCol, fogFactor);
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
      uWaterMid,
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
      uOceanOffset
    }
  };
}

/**
 * Huge flat horizon skirt far below waves so zero ocean edge is ever visible.
 */
function buildHorizonSkirtMaterial(THREE, waterUniforms) {
  const colorNode = Fn(() => {
    const viewDir = normalize(positionWorld.sub(cameraPosition));
    const sunDot = max(dot(viewDir, normalize(waterUniforms.uSunDir)), float(0.0));
    return mix(
      waterUniforms.uFogColor,
      mix(waterUniforms.uSkyHorizon, waterUniforms.uSunGlow, float(0.28)),
      pow(max(sunDot, float(0.0001)), float(3.2)).mul(0.52)
    );
  })();
  const material = new THREE.MeshBasicNodeMaterial();
  material.colorNode = colorNode;
  material.fog = false;
  material.depthWrite = true;
  return material;
}

/**
 * Wave-hugging luminous turquoise shallow-water halo + animated swirling white surf rings.
 * Rides the exact shared evalSharedWaveHeight() function slightly above the ocean surface.
 */
function buildShallowHaloMaterial(THREE, textures, fallbackFoam, waterUniforms) {
  const foamTex = textures.foamMap || fallbackFoam;
  const uTime = waterUniforms.uTime;
  const uWaveHeight = waterUniforms.uWaveHeight;
  const uWaveSpeed = waterUniforms.uWaveSpeed;
  const uShallow = waterUniforms.uWaterShallow;
  const uHighlight = waterUniforms.uWaterHighlight;
  const uFoam = waterUniforms.uWaterFoam;
  const uFogColor = waterUniforms.uFogColor;
  const uFogNear = waterUniforms.uFogNear;
  const uFogFar = waterUniforms.uFogFar;

  const worldPosInit = modelWorldMatrix.mul(vec4(positionLocal, float(1.0)));
  const worldXZ = worldPosInit.xz;
  const tScaled = uTime.mul(uWaveSpeed);
  const distVert = length(worldXZ.sub(cameraPosition.xz));
  const waveAtten = float(1.0).sub(smoothstep(float(900.0), float(2400.0), distVert));
  const waveY = evalSharedWaveHeight(worldXZ, tScaled, uWaveHeight).mul(waveAtten);

  // Float cleanly +0.26m above exact rolling wave height so zero clipping!
  const displacedPos = vec3(positionLocal.x, positionLocal.y.add(waveY).add(0.26), positionLocal.z);
  const vDist = varying(distVert, 'vShallowDist');
  const vWxz = varying(worldXZ, 'vShallowWxz');

  const colorNode = Fn(() => {
    const p = uv().sub(0.5).mul(2.0);
    const r = length(p);
    const s1 = texture(foamTex, vWxz.mul(0.020).add(vec2(tScaled.mul(0.022), tScaled.mul(-0.016))));
    const s2 = texture(foamTex, vWxz.mul(0.044).add(vec2(tScaled.mul(-0.028), tScaled.mul(0.022))));
    const n1 = min(s1.r, s1.a);
    const n2 = min(s2.r, s2.a);
    const swirl = n1.mul(0.58).add(n2.mul(0.42));

    // Luminous cyan/turquoise radial gradient brightest toward shore
    const innerGlow = float(1.0).sub(smoothstep(float(0.16), float(0.84), r));
    const baseCol = mix(uShallow, uHighlight, innerGlow.mul(0.78).add(swirl.mul(0.22)));

    // Two pulsing crisp white breaking surf rings hugging the island/rock perimeter
    const pulseA = fract(tScaled.mul(0.15));
    const ringA = exp(abs(r.sub(float(0.32)).sub(pulseA.mul(0.38))).mul(-28.0))
      .mul(float(1.0).sub(pulseA)).mul(0.88);
    const staticRing1 = float(1.0).sub(smoothstep(float(0.02), float(0.075), abs(r.sub(0.46).add(n1.mul(0.10).sub(0.04)))));
    const staticRing2 = float(1.0).sub(smoothstep(float(0.018), float(0.068), abs(r.sub(0.66).add(n2.mul(0.12).sub(0.05)))));
    const surfMask = clamp(
      staticRing1.mul(0.92).add(staticRing2.mul(0.62)).add(ringA.mul(swirl.mul(0.65).add(0.45))),
      float(0.0),
      float(1.0)
    );

    const col = mix(baseCol, uFoam, surfMask.mul(0.92));
    const fogFactor = smoothstep(uFogNear, uFogFar, vDist);
    return mix(col, uFogColor, fogFactor);
  })();

  const opacityNode = Fn(() => {
    const p = uv().sub(0.5).mul(2.0);
    const r = length(p);
    const s1 = texture(foamTex, vWxz.mul(0.020).add(vec2(tScaled.mul(0.022), tScaled.mul(-0.016))));
    const s2 = texture(foamTex, vWxz.mul(0.044).add(vec2(tScaled.mul(-0.028), tScaled.mul(0.022))));
    const n1 = min(s1.r, s1.a);
    const n2 = min(s2.r, s2.a);
    const outerFade = float(1.0).sub(smoothstep(float(0.42), float(0.98), r));
    const ringBoost = float(1.0).sub(smoothstep(float(0.02), float(0.085), abs(r.sub(0.46).add(n1.mul(0.10).sub(0.04))))).mul(0.58);
    const ringBoost2 = float(1.0).sub(smoothstep(float(0.02), float(0.075), abs(r.sub(0.66).add(n2.mul(0.12).sub(0.05))))).mul(0.38);
    const fogFade = float(1.0).sub(smoothstep(uFogNear, uFogFar, vDist).mul(0.85));
    return clamp(outerFade.mul(0.84).add(ringBoost).add(ringBoost2), float(0.0), float(0.96)).mul(fogFade);
  })();

  const material = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  material.positionNode = displacedPos;
  material.colorNode = colorNode;
  material.opacityNode = opacityNode;
  material.fog = false;
  return material;
}

/**
 * Sky Dome with vivid royal-to-azure zenith fading to aqua-cream horizon haze,
 * radiant top-right sun, subtle cirrus wisps, aurora & stars for alternate biomes.
 */
function buildSkyMaterial(THREE) {
  const uTime = uniform(0);
  const uSkyZenith = uniform(new THREE.Color(0x0c63d4));
  const uSkyMid = uniform(new THREE.Color(0x3a9df0));
  const uSkyHorizon = uniform(new THREE.Color(0xbce8fc));
  const uCloudColor = uniform(new THREE.Color(0xffffff));
  const uCloudShadow = uniform(new THREE.Color(0x82b4e8));
  const uSunDir = uniform(new THREE.Vector3(0.68, 0.56, -0.47).normalize());
  const uSunColor = uniform(new THREE.Color(0xfff8df));
  const uSunGlow = uniform(new THREE.Color(0xffe49e));
  const uSunDiscSize = uniform(0.028);
  const uAuroraStrength = uniform(0.0);
  const uStarStrength = uniform(0.0);

  const colorNode = Fn(() => {
    const dir = normalize(positionLocal);
    const L = normalize(uSunDir);
    const elev = clamp(dir.y, float(-0.18), float(1.0));
    const posElev = max(elev, float(0.0));

    // Crisp 3-stop vibrant tropical sky gradient
    const lowerMix = pow(max(clamp(posElev.mul(3.1), float(0.0), float(1.0)), float(0.0001)), float(0.62));
    const upperMix = pow(max(clamp(posElev.sub(0.16).mul(1.24), float(0.0), float(1.0)), float(0.0001)), float(0.82));
    const skyBase = mix(uSkyHorizon, uSkyMid, lowerMix);
    const skyGrad = mix(skyBase, uSkyZenith, upperMix);

    // Sunlit horizon rim haze for seamless ocean merge
    const horizonGlow = exp(abs(elev).negate().mul(10.5)).mul(0.28);
    let col = skyGrad.add(uSkyHorizon.mul(horizonGlow));

    // Radiant top-right Mie sun scattering + bright crisp sun disc
    const sunDot = max(dot(dir, L), float(0.0));
    const mieWide = pow(max(sunDot, float(0.0001)), float(4.8)).mul(0.42);
    const mieTight = pow(max(sunDot, float(0.0001)), float(32.0)).mul(0.82);
    const discInner = float(1.0).sub(uSunDiscSize.mul(0.65));
    const discOuter = float(1.0).sub(uSunDiscSize.mul(0.1));
    const sunDisc = smoothstep(discInner, discOuter, sunDot);
    col = col
      .add(uSunGlow.mul(mieWide))
      .add(uSunColor.mul(mieTight))
      .add(uSunColor.mul(sunDisc).mul(2.8));

    // Subtle high-altitude cirrus wisps leaving upper-center blue sky bright & clear
    const planeY = max(posElev.add(0.22), float(0.14));
    const cUv1 = dir.xz.div(planeY).mul(0.75).add(vec2(uTime.mul(0.008), uTime.mul(-0.005)));
    const cUv2 = dir.xz.div(planeY).mul(1.85).add(vec2(uTime.mul(-0.006), uTime.mul(0.009)));
    const w1 = sin(cUv1.x.mul(1.9).add(sin(cUv1.y.mul(1.5)))).mul(0.5).add(0.5);
    const w2 = cos(cUv2.x.mul(2.4).sub(cUv2.y.mul(2.1))).mul(0.5).add(0.5);
    const wisp = smoothstep(float(0.62), float(0.92), w1.mul(0.62).add(w2.mul(0.38)))
      .mul(smoothstep(float(0.08), float(0.28), posElev))
      .mul(float(1.0).sub(smoothstep(float(0.72), float(0.98), posElev)))
      .mul(0.26);
    col = mix(col, uCloudColor, wisp);

    // Optional twinkling starfield for dusk / glacier biomes
    const starVis = uStarStrength.mul(smoothstep(float(0.08), float(0.35), posElev));
    const sGrid = dir.mul(128.0);
    const cell = floor(sGrid);
    const fLocal = fract(sGrid).sub(0.5);
    const h1 = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))).mul(43758.5453));
    const h2 = fract(sin(dot(cell, vec3(39.346, 11.135, 83.155))).mul(21345.1234));
    const pinCore = float(1.0).sub(smoothstep(float(0.025), float(0.14), length(fLocal.sub(vec3(h1, h2, h1).sub(0.5).mul(0.45)))));
    const starKeep = smoothstep(float(0.93), float(0.95), h1);
    col = col.add(vec3(0.92, 0.96, 1.0).mul(pinCore).mul(starKeep).mul(starVis).mul(1.8));

    // Optional subtle Aurora ribbons in azure_glacier_strait
    const auFade = uAuroraStrength
      .mul(smoothstep(float(0.08), float(0.26), posElev))
      .mul(float(1.0).sub(smoothstep(float(0.55), float(0.92), posElev)));
    const az = dir.x.mul(3.2).add(dir.z.mul(1.1));
    const waveA = sin(az.mul(1.8).add(uTime.mul(0.22))).mul(0.22);
    const bandA = exp(abs(posElev.sub(0.34).sub(waveA.mul(0.16))).mul(-16.0));
    const rays = sin(az.mul(16.0).add(uTime.mul(0.55))).mul(0.32).add(0.68);
    col = col.add(vec3(0.18, 0.94, 0.85).mul(bandA).mul(rays).mul(auFade).mul(0.55));

    return col;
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
 * Stylized sculpted 3D Cumulus cloud material:
 * bright pure-white sunlit crowns, crisp soft sky-blue undersides, warm solar rim glow.
 */
function buildCumulusMaterial(THREE) {
  const uSunDir = uniform(new THREE.Vector3(0.68, 0.56, -0.47).normalize());
  const uCloudColor = uniform(new THREE.Color(0xffffff));
  const uCloudShadow = uniform(new THREE.Color(0x82b4e8));
  const uSunGlow = uniform(new THREE.Color(0xffe49e));
  const uSkyHorizon = uniform(new THREE.Color(0xbce8fc));

  const colorNode = Fn(() => {
    const N = normalize(normalWorld);
    const V = normalize(cameraPosition.sub(positionWorld));
    const L = normalize(uSunDir);

    // Soft wrapped sunlit top + sky-blue lower belly
    const ndl = dot(N, L).mul(0.5).add(0.5);
    const topBoost = smoothstep(float(-0.35), float(0.62), N.y);
    const lit = clamp(smoothstep(float(0.18), float(0.82), ndl.mul(0.52).add(topBoost.mul(0.62))), float(0.0), float(1.0));

    // Crisp mid-shadow sky-blue tint rather than muddy grey!
    const coolShadow = mix(uCloudShadow.mul(0.94), uCloudColor, float(0.22));
    let col = mix(coolShadow, uCloudColor, lit);

    // Soft sunlit silver-cream edge rim toward the sun
    const rim = pow(max(float(1.0).sub(clamp(dot(N, V), float(0.0), float(1.0))), float(0.0001)), float(2.2));
    const sunAlign = pow(max(dot(V.negate(), L), float(0.0001)), float(3.0));
    col = col.add(uSunGlow.mul(rim).mul(0.18 + 0.0).mul(sunAlign.mul(0.75).add(0.25)));

    // Gentle base fade right into horizon haze so cloud bottoms float airily
    const baseFade = float(1.0).sub(smoothstep(float(0.0), float(0.45), max(N.y.negate(), float(0.0))));
    const horizonHaze = float(1.0).sub(baseFade).mul(0.35);
    return mix(col, uSkyHorizon, horizonHaze);
  })();

  const material = new THREE.MeshBasicNodeMaterial();
  material.colorNode = colorNode;
  material.fog = false;
  material.depthWrite = true;
  return {
    material,
    uniforms: { uSunDir, uCloudColor, uCloudShadow, uSunGlow, uSkyHorizon }
  };
}

/**
 * Pure TSL feathered diagonal sunbeam shader — ZERO rectangular quad edges!
 */
function buildSunbeamMaterial(THREE) {
  const uTime = uniform(0);
  const uColor = uniform(new THREE.Color(0xfff4c4));
  const uStrength = uniform(0.18);

  const colorNode = Fn(() => uColor)();

  const opacityNode = Fn(() => {
    const u = uv();
    // Smooth bell curve across beam width (0 at left & right edges!)
    const across = pow(max(sin(u.x.mul(Math.PI)), float(0.0001)), float(2.35));
    // Soft origin fade at top sun end & long misty fade toward bottom sea end
    const along = smoothstep(float(0.0), float(0.22), u.y)
      .mul(pow(max(float(1.0).sub(u.y), float(0.0001)), float(1.55)));
    // Subtle shimmering sub-rays inside each feathered shaft
    const rays = sin(u.x.mul(18.0).add(uTime.mul(0.35))).mul(0.18)
      .add(cos(u.x.mul(31.0).sub(uTime.mul(0.22))).mul(0.12))
      .add(0.82);
    return clamp(across.mul(along).mul(rays).mul(uStrength), float(0.0), float(0.55));
  })();

  const material = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide
  });
  material.colorNode = colorNode;
  material.opacityNode = opacityNode;
  material.fog = false;
  return { material, uniforms: { uTime, uColor, uStrength } };
}

/**
 * Stylized faceted cliff / sea stack / boulder NodeMaterial.
 * Automatically paints:
 *   - Golden-lime / emerald grass caps on flat upper ledges (normalWorld.y > 0.56, Y > 4.2)
 *   - Warm grey-tan chiseled sunlit rock facets & cool blue-violet shadowed facets
 *   - Dark damp wet tide band near waterline (Y < 3.6)
 */
function buildCliffMaterial(THREE, textures, fallbackWhite, fallbackBump) {
  const map = textures.stylizedCliffMap || textures.wallMap || textures.rockMap || fallbackWhite;
  const bump = textures.stylizedCliffBump || textures.wallBump || textures.rockBump || fallbackBump;

  const uWallBase = uniform(new THREE.Color(0x9c8f81));
  const uWallMid = uniform(new THREE.Color(0x6b676e));
  const uWallDark = uniform(new THREE.Color(0x464e64));
  const uWallRidge = uniform(new THREE.Color(0xd4be9a));
  const uFoliageMain = uniform(new THREE.Color(0x2f8a3e));
  const uFoliageAlt = uniform(new THREE.Color(0x6ea828));
  const uSunDir = uniform(new THREE.Vector3(0.68, 0.56, -0.47).normalize());

  const colorNode = Fn(() => {
    const N = normalize(normalWorld);
    const wy = positionWorld.y;
    const L = normalize(uSunDir);

    // Subtle rock texture modulation
    const texSample = texture(map, uv().mul(2.1)).rgb;
    const texLum = clamp(texSample.r.mul(0.35).add(texSample.g.mul(0.45)).add(texSample.b.mul(0.20)).mul(0.55).add(0.62), float(0.65), float(1.18));

    // Soft warm-taupe/slate ambient bounce keeps shaded cliff facets chiseled & bright (never dark navy-black!)
    const ndl = clamp(dot(N, L).mul(0.5).add(0.5), float(0.0), float(1.0));
    const warmShadow = mix(uWallMid, uWallBase, float(0.46));
    const rockWarm = mix(uWallBase, uWallRidge, smoothstep(float(0.42), float(0.90), ndl));
    const rockCol = mix(warmShadow, rockWarm, smoothstep(float(0.14), float(0.72), ndl)).mul(texLum).mul(1.18);

    // Gentle damp coastal band near ocean waterline (warmed so never turns black)
    const wetBand = float(1.0).sub(smoothstep(float(0.4), float(3.4), wy));
    const wetRock = mix(rockCol, warmShadow.mul(0.84), wetBand.mul(0.40));

    // Lush generous bright golden-lime / emerald grass caps cascading across terraced ledges!
    const grassSlope = smoothstep(float(0.36), float(0.62), N.y);
    const grassHeight = smoothstep(float(2.8), float(7.5), wy);
    const grassMask = grassSlope.mul(grassHeight);
    const grassVar = smoothstep(float(0.35), float(0.84), ndl.mul(0.62).add(N.y.mul(0.38)));
    const grassCol = mix(uFoliageMain, uFoliageAlt, grassVar).mul(1.14);

    return mix(wetRock, grassCol, grassMask);
  })();

  const material = new THREE.MeshStandardNodeMaterial({
    bumpMap: bump,
    bumpScale: 0.75,
    roughness: 0.88,
    metalness: 0.04
  });
  material.colorNode = colorNode;

  return {
    material,
    uniforms: {
      uWallBase,
      uWallMid,
      uWallDark,
      uWallRidge,
      uFoliageMain,
      uFoliageAlt,
      uSunDir
    }
  };
}

/**
 * Curved golden sandy pocket beach material (warm sunlit sand -> damp amber waterline).
 */
function buildBeachMaterial(THREE) {
  const uSandColor = uniform(new THREE.Color(0xe8cf97));
  const uSandWet = uniform(new THREE.Color(0xb89660));

  const colorNode = Fn(() => {
    const wet = float(1.0).sub(smoothstep(float(0.2), float(2.2), positionWorld.y));
    const sparkle = sin(positionWorld.x.mul(0.42)).cos().mul(0.03).add(0.99);
    return mix(uSandColor.mul(sparkle), uSandWet, wet.mul(0.65));
  })();

  const material = new THREE.MeshStandardNodeMaterial({
    roughness: 0.94,
    metalness: 0.02
  });
  material.colorNode = colorNode;
  return { material, uniforms: { uSandColor, uSandWet } };
}

/**
 * Distant hazy volcanic mountain island material blending naturally into horizon mist.
 */
function buildDistantMountainMaterial(THREE) {
  const uSunDir = uniform(new THREE.Vector3(0.68, 0.56, -0.47).normalize());
  const uMountainFar = uniform(new THREE.Color(0x5b94c8));
  const uSkyHorizon = uniform(new THREE.Color(0xbce8fc));
  const uFoliageMain = uniform(new THREE.Color(0x3a8f5c));
  const uWallRidge = uniform(new THREE.Color(0xa6c5e0));

  const colorNode = Fn(() => {
    const N = normalize(normalWorld);
    const L = normalize(uSunDir);
    const ndl = clamp(dot(N, L).mul(0.5).add(0.5), float(0.0), float(1.0));
    const slope = smoothstep(float(0.52), float(0.84), N.y);

    // Deeper teal-blue misty volcanic silhouette (0x4e86be bias) with sunlit ridges & soft green lower slopes
    const deepHaze = mix(uMountainFar, vec3(0.306, 0.525, 0.745), float(0.55));
    const shaded = deepHaze.mul(0.74);
    const sunlit = mix(deepHaze.mul(1.16), uWallRidge, float(0.36));
    const rock = mix(shaded, sunlit, smoothstep(float(0.26), float(0.80), ndl));
    const lushHint = mix(rock, mix(uFoliageMain, deepHaze, float(0.52)), slope.mul(0.54));

    // Lighter atmospheric base mist so twin peaks stand out boldly above the ships & sea
    const baseMist = float(1.0).sub(smoothstep(float(0.0), float(140.0), positionWorld.y));
    return mix(lushHint, uSkyHorizon, baseMist.mul(0.42).add(0.14));
  })();

  const material = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    opacity: 0.92,
    depthWrite: true
  });
  material.colorNode = colorNode;
  material.fog = false;
  return {
    material,
    uniforms: { uSunDir, uMountainFar, uSkyHorizon, uFoliageMain, uWallRidge }
  };
}

/**
 * Builds sculpted billowing multi-sphere cumulus cloud bank geometry with smooth normals.
 */
function buildCumulusBankGeometry(THREE, seed, lobeConfigs) {
  const rand = mulberry32(seed);
  const posArr = [];
  const normArr = [];
  const uvArr = [];

  for (let i = 0; i < lobeConfigs.length; i++) {
    const lc = lobeConfigs[i];
    const g = new THREE.SphereGeometry(lc.r, 12, 10);
    g.scale(lc.sx || 1.0, lc.sy || 1.0, lc.sz || 1.0);
    const nonIdx = g.toNonIndexed();
    // Slight organic puff jitter before smooth normal recalc
    const p = nonIdx.attributes.position;
    const n = nonIdx.attributes.normal;
    const u = nonIdx.attributes.uv;
    for (let k = 0; k < p.count; k++) {
      const vx = p.getX(k);
      const vy = p.getY(k);
      const vz = p.getZ(k);
      // Gently flatten underside for iconic anvil/cumulus base!
      const flatY = vy < 0 ? vy * 0.42 : vy;
      const wobble = 1.0 + 0.06 * Math.sin(vx * 0.08 + i) * Math.cos(vz * 0.07 - rand() * 0.01);
      posArr.push(lc.x + vx * wobble, lc.y + flatY * wobble, lc.z + vz * wobble);
      normArr.push(n.getX(k), n.getY(k), n.getZ(k));
      uvArr.push(u.getX(k), u.getY(k));
    }
    nonIdx.dispose();
    g.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(normArr, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uvArr, 2));
  return out;
}

/**
 * Builds crisp chiseled flat-faceted tropical cliff headland or sea stack geometry.
 * Non-indexed with freshly computed flat normals so every rock facet catches sunlight!
 */
function buildFacetedCliffGeometry(THREE, seed, opts) {
  const {
    radiusX = 36,
    radiusZ = 42,
    height = 82,
    radialSegs = 11,
    tiers = 5,
    taper = 0.42,
    ridgeSkew = 0.25,
    spireMode = false
  } = opts;

  const rand = mulberry32(seed);
  const rings = [];

  for (let ty = 0; ty <= tiers; ty++) {
    const v = ty / tiers;
    // Terraced rocky ledges stepping inward toward dramatic cliff crown
    const terrace = spireMode
      ? Math.pow(1 - v * 0.72, 1.35)
      : 1.0 - v * (1.0 - taper) - (ty === 2 || ty === 3 ? 0.08 : 0.0) + (ty === 1 ? 0.05 : 0.0);
    const y = v === 0 ? -4.5 : v * height;
    const shiftX = Math.sin(v * Math.PI * 0.85) * radiusX * ridgeSkew * (rand() > 0.5 ? 1 : -1);
    const ring = [];
    for (let i = 0; i < radialSegs; i++) {
      const a = (i / radialSegs) * Math.PI * 2;
      const noise = 0.74 + rand() * 0.50;
      const sharp = spireMode && i % 3 === 0 ? 1.24 : 1.0;
      const rx = Math.cos(a) * radiusX * terrace * noise * sharp + shiftX;
      const rz = Math.sin(a) * radiusZ * terrace * noise * (0.86 + rand() * 0.28);
      const ry = y + (v > 0 && v < 1 ? (rand() - 0.5) * (height / tiers) * 0.34 : 0);
      ring.push([rx, ry, rz]);
    }
    rings.push(ring);
  }

  // Sculpted angular cap vertex
  const topCenter = [
    (rand() - 0.5) * radiusX * 0.2,
    height + (spireMode ? 10 + rand() * 12 : 2.5 + rand() * 5),
    (rand() - 0.5) * radiusZ * 0.2
  ];

  const pos = [];
  const uvs = [];
  const pushTri = (a, b, c, ua, ub, uc) => {
    pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    uvs.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]);
  };

  for (let ty = 0; ty < tiers; ty++) {
    const r0 = rings[ty];
    const r1 = rings[ty + 1];
    const v0 = ty / tiers;
    const v1 = (ty + 1) / tiers;
    for (let i = 0; i < radialSegs; i++) {
      const j = (i + 1) % radialSegs;
      const u0 = i / radialSegs;
      const u1 = (i + 1) / radialSegs;
      // Right-handed outward winding (flipped so normals point outward & upward)
      pushTri(r0[i], r1[j], r0[j], [u0, v0], [u1, v1], [u1, v0]);
      pushTri(r0[i], r1[i], r1[j], [u0, v0], [u0, v1], [u1, v1]);
    }
  }

  // Top terraced crown cap
  const topRing = rings[tiers];
  for (let i = 0; i < radialSegs; i++) {
    const j = (i + 1) % radialSegs;
    pushTri(topRing[i], topCenter, topRing[j], [0, 0], [0.5, 1], [1, 0]);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeVertexNormals();
  return geom;
}

/**
 * Curved crescent golden sandy pocket beach sloping smoothly into the turquoise shallows.
 */
function buildPocketBeachGeometry(THREE, innerR = 24, outerR = 54, arc = Math.PI * 0.78) {
  const segArc = 16;
  const segRad = 5;
  const pos = [];
  const uvs = [];
  const idx = [];

  for (let ir = 0; ir <= segRad; ir++) {
    const t = ir / segRad;
    const r = lerp(innerR, outerR, t);
    // Gently slopes from Y=5.8 back edge down to Y=-0.9 submerged lip
    const y = lerp(5.8, -0.9, Math.pow(t, 0.78));
    for (let ia = 0; ia <= segArc; ia++) {
      const s = ia / segArc;
      const a = (s - 0.5) * arc;
      // Taper depth softly at crescent tips
      const tipDrop = Math.pow(Math.sin(s * Math.PI), 0.65);
      pos.push(Math.cos(a) * r, y * tipDrop - (1 - tipDrop) * 0.6, Math.sin(a) * r);
      uvs.push(s, t);
    }
  }

  const stride = segArc + 1;
  for (let ir = 0; ir < segRad; ir++) {
    for (let ia = 0; ia < segArc; ia++) {
      const a = ir * stride + ia;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(idx);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Sculpted leaning tropical palm tree geometry pair (curved segmented bark trunk +
 * fanning double-tier arched feathery palm frond blades with vibrant vertex greens).
 */
function buildPalmGeometries(THREE, variantSeed = 1) {
  const rand = mulberry32(variantSeed);
  const height = 18 + rand() * 6.5;
  const lean = 4.2 + rand() * 4.5;
  const segs = 7;
  const sides = 6;

  const tPos = [];
  const tUv = [];
  const tCol = [];
  const tIdx = [];

  const getTrunkCenter = (t) => {
    const curve = Math.pow(t, 1.45);
    return [curve * lean, t * height, Math.sin(t * Math.PI) * 0.55 * (rand() > 0.5 ? 1 : -1)];
  };

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const c = getTrunkCenter(t);
    const r = lerp(1.22, 0.52, t);
    // Subtle ringed bark contrast
    const ringShade = i % 2 === 0 ? 0.92 : 1.04;
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      tPos.push(c[0] + Math.cos(a) * r, c[1], c[2] + Math.sin(a) * r);
      tUv.push(s / sides, t * 3.0);
      tCol.push(0.58 * ringShade, 0.44 * ringShade, 0.28 * ringShade);
    }
  }
  for (let i = 0; i < segs; i++) {
    for (let s = 0; s < sides; s++) {
      const ns = (s + 1) % sides;
      const a = i * sides + s;
      const b = i * sides + ns;
      const c = (i + 1) * sides + s;
      const d = (i + 1) * sides + ns;
      tIdx.push(a, d, b, a, c, d);
    }
  }

  const trunkGeom = new THREE.BufferGeometry();
  trunkGeom.setAttribute('position', new THREE.Float32BufferAttribute(tPos, 3));
  trunkGeom.setAttribute('uv', new THREE.Float32BufferAttribute(tUv, 2));
  trunkGeom.setAttribute('color', new THREE.Float32BufferAttribute(tCol, 3));
  trunkGeom.setIndex(tIdx);
  trunkGeom.computeVertexNormals();

  // Lush fanning crown of 10 arched sculpted feathery palm fronds
  const top = getTrunkCenter(1.0);
  const fPos = [];
  const fUv = [];
  const fCol = [];
  const frondCount = 10;

  for (let f = 0; f < frondCount; f++) {
    const upperTier = f >= 6;
    const yaw = (f / (upperTier ? 4 : 6)) * Math.PI * 2 + (upperTier ? 0.42 : 0.0) + (rand() - 0.5) * 0.16;
    const frondLen = (upperTier ? 10.2 : 12.8) + rand() * 2.0;
    const frondW = upperTier ? 2.25 : 2.65;
    const rise = upperTier ? 4.4 : 2.1;
    const droop = upperTier ? 5.6 : 7.8;
    const bladeSegs = 5;

    const dx = Math.cos(yaw);
    const dz = Math.sin(yaw);
    const sx = -dz;
    const sz = dx;

    const basePt = (k) => {
      const t = k / bladeSegs;
      const dist = t * frondLen;
      const y = top[1] + rise * Math.sin(t * Math.PI * 0.65) - droop * Math.pow(t, 1.9);
      return [top[0] + dx * dist, y, top[2] + dz * dist];
    };

    for (let k = 0; k < bladeSegs; k++) {
      const t0 = k / bladeSegs;
      const t1 = (k + 1) / bladeSegs;
      const p0 = basePt(k);
      const p1 = basePt(k + 1);
      // Leaf width swells mid-frond then tapers sharply to feathery tip
      const w0 = frondW * Math.sin(Math.pow(t0, 0.72) * Math.PI) * (k % 2 === 0 ? 1.0 : 0.88);
      const w1 = frondW * Math.sin(Math.pow(t1, 0.72) * Math.PI);
      const vDrop0 = w0 * 0.34;
      const vDrop1 = w1 * 0.34;

      // Vivid emerald base -> sunlit golden-lime frond tips
      const c0r = lerp(0.14, 0.46, t0);
      const c0g = lerp(0.54, 0.83, t0);
      const c0b = lerp(0.19, 0.16, t0);
      const c1r = lerp(0.14, 0.56, t1);
      const c1g = lerp(0.54, 0.88, t1);
      const c1b = lerp(0.19, 0.17, t1);

      const l0 = [p0[0] + sx * w0, p0[1] - vDrop0, p0[2] + sz * w0];
      const r0 = [p0[0] - sx * w0, p0[1] - vDrop0, p0[2] - sz * w0];
      const l1 = [p1[0] + sx * w1, p1[1] - vDrop1, p1[2] + sz * w1];
      const r1 = [p1[0] - sx * w1, p1[1] - vDrop1, p1[2] - sz * w1];

      // Left arched wing
      fPos.push(...p0, ...l0, ...l1, ...p0, ...l1, ...p1);
      fUv.push(0.5, t0, 0, t0, 0, t1, 0.5, t0, 0, t1, 0.5, t1);
      fCol.push(c0r, c0g, c0b, c0r * 0.9, c0g * 0.96, c0b, c1r * 0.9, c1g * 0.96, c1b, c0r, c0g, c0b, c1r * 0.9, c1g * 0.96, c1b, c1r, c1g, c1b);

      // Right arched wing
      fPos.push(...p0, ...p1, ...r1, ...p0, ...r1, ...r0);
      fUv.push(0.5, t0, 0.5, t1, 1, t1, 0.5, t0, 1, t1, 1, t0);
      fCol.push(c0r, c0g, c0b, c1r, c1g, c1b, c1r * 0.92, c1g * 0.98, c1b, c0r, c0g, c0b, c1r * 0.92, c1g * 0.98, c1b, c0r * 0.92, c0g * 0.98, c0b);
    }
  }

  const frondGeom = new THREE.BufferGeometry();
  frondGeom.setAttribute('position', new THREE.Float32BufferAttribute(fPos, 3));
  frondGeom.setAttribute('uv', new THREE.Float32BufferAttribute(fUv, 2));
  frondGeom.setAttribute('color', new THREE.Float32BufferAttribute(fCol, 3));
  frondGeom.computeVertexNormals();

  return { trunkGeom, frondGeom, topOffset: top };
}

/**
 * Angular faceted nearshore boulder geometry.
 */
function buildBoulderGeometry(THREE, seed, rx, ry, rz) {
  const rand = mulberry32(seed);
  const raw = new THREE.DodecahedronGeometry(1.0, 0);
  const g = raw.index ? raw.toNonIndexed() : raw;
  if (raw.index) raw.dispose();
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const k = 0.85 + 0.25 * Math.sin(x * 3.1 + z * 2.7 + seed);
    p.setXYZ(i, x * rx * k, (y < 0 ? y * 0.55 : y) * ry * (0.9 + rand() * 0.02), z * rz * k);
  }
  g.computeVertexNormals();
  return g;
}

/**
 * Sculpted towering multi-peak volcanic mountain range silhouette for the distant horizon.
 */
function buildVolcanicPeakGeometry(THREE, seed, width, depth, height, peakOffsets) {
  const rand = mulberry32(seed);
  const segX = 20;
  const segZ = 8;
  const pos = [];
  const idx = [];

  for (let iz = 0; iz <= segZ; iz++) {
    const vz = iz / segZ - 0.5;
    for (let ix = 0; ix <= segX; ix++) {
      const vx = ix / segX - 0.5;
      let h = 0;
      for (let p = 0; p < peakOffsets.length; p++) {
        const pk = peakOffsets[p];
        const dx = (vx - pk.x) / pk.w;
        const dz = (vz - pk.z) / (pk.d || 0.42);
        const d2 = dx * dx + dz * dz;
        h += pk.h * Math.exp(-d2 * 2.6);
      }
      // Subtle ridged volcanic flanks
      const ridge = Math.abs(Math.sin(vx * 18.0 + vz * 7.0)) * 0.14 + (rand() - 0.5) * 0.04;
      const edgeMask = Math.max(0, 1 - Math.abs(vx) * 2.02) * Math.max(0, 1 - Math.abs(vz) * 2.08);
      const y = Math.max(-8, h * height * (0.92 + ridge) * Math.pow(edgeMask, 0.45));
      pos.push(vx * width, y, vz * depth);
    }
  }

  const stride = segX + 1;
  for (let iz = 0; iz < segZ; iz++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iz * stride + ix;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }

  const raw = new THREE.BufferGeometry();
  raw.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  raw.setIndex(idx);
  const flat = raw.toNonIndexed();
  raw.dispose();
  flat.computeVertexNormals();
  return flat;
}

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

  const isMobile = typeof navigator !== 'undefined' && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
  const WATER_Y = WORLD.WATER_Y || 0;

  const rootGroup = new THREE.Group();
  rootGroup.name = 'tropical_archipelago_root';
  scene.add(rootGroup);

  const disposables = [];
  const trackDisposable = (obj) => {
    if (obj) disposables.push(obj);
    return obj;
  };

  const fallbackWhite = trackDisposable(createFallbackTexture(THREE, 255, 255, 255, true));
  const fallbackBump = trackDisposable(createFallbackTexture(THREE, 128, 128, 128, false));
  const fallbackNormal = trackDisposable(createFallbackTexture(THREE, 128, 128, 255, false));
  const fallbackFoam = trackDisposable(createFallbackTexture(THREE, 220, 220, 220, true));

  // Scene fog synced dynamically to horizon haze
  scene.fog = new THREE.Fog(0x8fd2f7, WORLD.FOG_NEAR, WORLD.FOG_FAR);

  // Lights (bright tropical daylight + crisp soft shadow tracking + sky/ocean bounce)
  const sunLight = new THREE.DirectionalLight(0xfff8df, 3.15);
  sunLight.castShadow = true;
  const shadowSize = isMobile ? 1024 : 1536;
  sunLight.shadow.mapSize.set(shadowSize, shadowSize);
  sunLight.shadow.camera.near = 20;
  sunLight.shadow.camera.far = 920;
  sunLight.shadow.camera.left = -220;
  sunLight.shadow.camera.right = 220;
  sunLight.shadow.camera.top = 220;
  sunLight.shadow.camera.bottom = -220;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.08;
  rootGroup.add(sunLight);
  rootGroup.add(sunLight.target);

  const hemiLight = new THREE.HemisphereLight(0x9ed8ff, 0x2c78a8, 1.42);
  rootGroup.add(hemiLight);

  const rimLight = new THREE.DirectionalLight(0x7fd6ff, 0.90);
  rootGroup.add(rimLight);

  // Shared core materials
  const waterBundle = buildOceanMaterial(THREE, textures, fallbackNormal, fallbackFoam);
  trackDisposable(waterBundle.material);

  const skyBundle = buildSkyMaterial(THREE);
  trackDisposable(skyBundle.material);

  const cumulusBundle = buildCumulusMaterial(THREE);
  trackDisposable(cumulusBundle.material);

  const sunbeamBundle = buildSunbeamMaterial(THREE);
  trackDisposable(sunbeamBundle.material);

  const cliffBundle = buildCliffMaterial(THREE, textures, fallbackWhite, fallbackBump);
  trackDisposable(cliffBundle.material);

  const beachBundle = buildBeachMaterial(THREE);
  trackDisposable(beachBundle.material);

  const mountainBundle = buildDistantMountainMaterial(THREE);
  trackDisposable(mountainBundle.material);

  const shallowHaloMat = trackDisposable(buildShallowHaloMaterial(THREE, textures, fallbackFoam, waterBundle.uniforms));

  const palmTrunkMat = trackDisposable(new THREE.MeshStandardNodeMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.02
  }));
  const palmFrondMat = trackDisposable(new THREE.MeshStandardNodeMaterial({
    vertexColors: true,
    roughness: 0.68,
    metalness: 0.03,
    side: THREE.DoubleSide
  }));

  // 1. Sky Dome
  const skyGeom = trackDisposable(new THREE.SphereGeometry(4200, 48, 28));
  const skyMesh = new THREE.Mesh(skyGeom, skyBundle.material);
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = -100;
  rootGroup.add(skyMesh);

  // 2. Ocean plane (world-space XZ snapped, scaled for 900 m/s) + huge distant skirt
  const OCEAN_SIZE = 3600;
  const OCEAN_SEGS = isMobile ? 72 : 108;
  const OCEAN_SNAP = OCEAN_SIZE / OCEAN_SEGS;
  const oceanGeom = trackDisposable(new THREE.PlaneGeometry(OCEAN_SIZE, OCEAN_SIZE, OCEAN_SEGS, OCEAN_SEGS));
  oceanGeom.rotateX(-Math.PI / 2);
  const oceanMesh = new THREE.Mesh(oceanGeom, waterBundle.material);
  oceanMesh.frustumCulled = false;
  oceanMesh.renderOrder = -2;
  rootGroup.add(oceanMesh);

  const skirtGeom = trackDisposable(new THREE.PlaneGeometry(14000, 14000, 1, 1));
  skirtGeom.rotateX(-Math.PI / 2);
  const skirtMat = trackDisposable(buildHorizonSkirtMaterial(THREE, waterBundle.uniforms));
  const skirtMesh = new THREE.Mesh(skirtGeom, skirtMat);
  skirtMesh.frustumCulled = false;
  skirtMesh.renderOrder = -5;
  rootGroup.add(skirtMesh);

  // 3. Towering Sculpted 3D Cumulus Cloud Banks (flanking left volcanic peak & right sun!)
  const cloudRingGroup = new THREE.Group();
  cloudRingGroup.name = 'cumulus_cloud_banks';
  rootGroup.add(cloudRingGroup);

  const cloudBankDefs = [
    // Iconic GIANT LEFT cauliflower cumulus thunderhead towering behind the twin-peak volcano!
    {
      x: -740, y: 205, z: -2060, s: 1.72, ry: 0.22,
      lobes: [
        { x: 0, y: 235, z: 0, r: 108, sx: 1.05, sy: 1.18, sz: 0.85 },
        { x: -85, y: 175, z: 14, r: 96, sx: 1.08, sy: 1.08, sz: 0.88 },
        { x: 92, y: 162, z: -12, r: 98, sx: 1.1, sy: 1.04, sz: 0.88 },
        { x: -175, y: 105, z: 22, r: 102, sx: 1.14, sy: 0.94, sz: 0.88 },
        { x: 185, y: 98, z: -18, r: 104, sx: 1.16, sy: 0.92, sz: 0.88 },
        { x: -285, y: 42, z: 34, r: 98, sx: 1.24, sy: 0.78, sz: 0.9 },
        { x: 280, y: 44, z: 26, r: 102, sx: 1.22, sy: 0.8, sz: 0.9 },
        { x: -95, y: 78, z: 46, r: 92, sx: 1.15, sy: 0.86, sz: 0.92 },
        { x: 88, y: 82, z: 42, r: 96, sx: 1.16, sy: 0.88, sz: 0.92 },
        { x: -185, y: 26, z: 54, r: 96, sx: 1.28, sy: 0.68, sz: 0.9 },
        { x: 165, y: 28, z: 48, r: 98, sx: 1.26, sy: 0.70, sz: 0.9 },
        { x: 0, y: 24, z: 58, r: 108, sx: 1.32, sy: 0.66, sz: 0.92 }
      ]
    },
    // Sweeping far-left towering cumulus shelf
    {
      x: -1580, y: 165, z: -1460, s: 1.48, ry: 0.72,
      lobes: [
        { x: 0, y: 120, z: 0, r: 112, sx: 1.22, sy: 1.05, sz: 0.85 },
        { x: -140, y: 65, z: 18, r: 96, sx: 1.25, sy: 0.88, sz: 0.88 },
        { x: 145, y: 70, z: -12, r: 102, sx: 1.22, sy: 0.92, sz: 0.88 },
        { x: -245, y: 18, z: 26, r: 92, sx: 1.3, sy: 0.72, sz: 0.9 },
        { x: 245, y: 22, z: 22, r: 95, sx: 1.28, sy: 0.74, sz: 0.9 }
      ]
    },
    // Iconic GIANT RIGHT cumulus bank billowing around the top-right golden sunbeams!
    {
      x: 1140, y: 195, z: -1880, s: 1.68, ry: -0.32,
      lobes: [
        { x: 0, y: 225, z: 0, r: 112, sx: 1.08, sy: 1.15, sz: 0.86 },
        { x: -98, y: 162, z: 14, r: 98, sx: 1.12, sy: 1.02, sz: 0.88 },
        { x: 105, y: 170, z: -16, r: 106, sx: 1.14, sy: 1.06, sz: 0.88 },
        { x: -205, y: 95, z: 26, r: 102, sx: 1.18, sy: 0.9, sz: 0.88 },
        { x: 215, y: 100, z: 18, r: 108, sx: 1.2, sy: 0.92, sz: 0.88 },
        { x: -315, y: 34, z: 36, r: 94, sx: 1.28, sy: 0.72, sz: 0.9 },
        { x: 325, y: 40, z: 28, r: 102, sx: 1.3, sy: 0.76, sz: 0.9 },
        { x: 0, y: 28, z: 58, r: 116, sx: 1.35, sy: 0.65, sz: 0.92 },
        { x: -120, y: 44, z: 50, r: 98, sx: 1.26, sy: 0.74, sz: 0.92 },
        { x: 130, y: 46, z: 46, r: 102, sx: 1.25, sy: 0.76, sz: 0.92 }
      ]
    },
    // Center-left high drifting puff (keeps upper-center bright royal-blue sky open!)
    {
      x: -220, y: 285, z: -2520, s: 1.15, ry: 0.1,
      lobes: [
        { x: 0, y: 52, z: 0, r: 96, sx: 1.32, sy: 0.86, sz: 0.85 },
        { x: -102, y: 18, z: 10, r: 74, sx: 1.24, sy: 0.74, sz: 0.85 },
        { x: 102, y: 22, z: -8, r: 78, sx: 1.22, sy: 0.76, sz: 0.85 }
      ]
    },
    // Center-right horizon puff bank
    {
      x: 520, y: 145, z: -2360, s: 1.22, ry: -0.22,
      lobes: [
        { x: 0, y: 74, z: 0, r: 104, sx: 1.28, sy: 0.92, sz: 0.85 },
        { x: -118, y: 22, z: 12, r: 84, sx: 1.3, sy: 0.76, sz: 0.85 },
        { x: 122, y: 28, z: -10, r: 88, sx: 1.26, sy: 0.78, sz: 0.85 }
      ]
    },
    // Rear/side clouds for banked turns & wide FOV parallax
    {
      x: 1680, y: 175, z: -850, s: 1.28, ry: -1.1,
      lobes: [
        { x: 0, y: 84, z: 0, r: 112, sx: 1.28, sy: 0.95, sz: 0.88 },
        { x: -125, y: 26, z: 14, r: 88, sx: 1.28, sy: 0.78, sz: 0.86 },
        { x: 125, y: 30, z: -12, r: 92, sx: 1.28, sy: 0.8, sz: 0.86 }
      ]
    },
    {
      x: -1650, y: 180, z: -550, s: 1.28, ry: 1.2,
      lobes: [
        { x: 0, y: 84, z: 0, r: 112, sx: 1.28, sy: 0.95, sz: 0.88 },
        { x: -128, y: 24, z: 12, r: 88, sx: 1.28, sy: 0.76, sz: 0.86 },
        { x: 125, y: 28, z: -14, r: 90, sx: 1.25, sy: 0.8, sz: 0.86 }
      ]
    }
  ];

  cloudBankDefs.forEach((def, idx) => {
    const geom = trackDisposable(buildCumulusBankGeometry(THREE, 910 + idx * 73, def.lobes));
    const mesh = new THREE.Mesh(geom, cumulusBundle.material);
    mesh.position.set(def.x, def.y, def.z);
    mesh.rotation.y = def.ry;
    mesh.scale.setScalar(def.s);
    mesh.frustumCulled = false;
    mesh.renderOrder = -60;
    cloudRingGroup.add(mesh);
  });

  // 4. Bold Radiating Diagonal Golden-White Sunbeams from Top-Right Corner
  const sunbeamGroup = new THREE.Group();
  sunbeamGroup.name = 'top_right_sunbeams';
  rootGroup.add(sunbeamGroup);

  const sunbeamGeom = trackDisposable(new THREE.PlaneGeometry(1, 1, 1, 1));
  const beamCfgs = [
    { offX: 740, offY: 360, ahead: 1480, w: 460, h: 1580, rotZ: -0.62 },
    { offX: 880, offY: 390, ahead: 1520, w: 540, h: 1720, rotZ: -0.48 },
    { offX: 590, offY: 325, ahead: 1440, w: 360, h: 1420, rotZ: -0.76 },
    { offX: 1020, offY: 345, ahead: 1560, w: 420, h: 1480, rotZ: -0.35 },
    { offX: 460, offY: 280, ahead: 1380, w: 310, h: 1260, rotZ: -0.88 }
  ];
  const sunbeamMeshes = beamCfgs.map((bc) => {
    const m = new THREE.Mesh(sunbeamGeom, sunbeamBundle.material);
    m.scale.set(bc.w, bc.h, 1);
    m.renderOrder = -10;
    m.frustumCulled = false;
    sunbeamGroup.add(m);
    return { mesh: m, cfg: bc };
  });

  // 5. Towering Hazy Distant Volcanic Mountain Islands lining the horizon
  const mountainRingGroup = new THREE.Group();
  mountainRingGroup.name = 'distant_volcanic_islands';
  rootGroup.add(mountainRingGroup);

  const mountainDefs = [
    // Iconic GIANT LEFT-CENTER twin-peak hazy blue-teal volcanic mountain!
    {
      x: -560, z: -2300, ry: 0.22, w: 2050, d: 860, h: 780,
      peaks: [
        { x: -0.09, z: 0.0, w: 0.22, h: 1.0 },
        { x: 0.14, z: -0.06, w: 0.19, h: 0.82 },
        { x: -0.28, z: 0.05, w: 0.23, h: 0.64 },
        { x: 0.32, z: 0.04, w: 0.20, h: 0.46 }
      ]
    },
    // Mid-left misty archipelago silhouette
    {
      x: -110, z: -2580, ry: -0.08, w: 720, d: 380, h: 190,
      peaks: [
        { x: -0.12, z: 0.0, w: 0.28, h: 0.85 },
        { x: 0.2, z: 0.05, w: 0.22, h: 0.56 }
      ]
    },
    // Center-right delicate low distant island
    {
      x: 720, z: -2680, ry: -0.28, w: 680, d: 360, h: 145,
      peaks: [
        { x: 0.0, z: 0.0, w: 0.26, h: 0.85 },
        { x: -0.24, z: 0.06, w: 0.2, h: 0.52 }
      ]
    },
    // Far-right low layered horizon ridge beneath sunbeams (keeps right sea open!)
    {
      x: 1620, z: -2420, ry: -0.58, w: 920, d: 420, h: 110,
      peaks: [
        { x: -0.15, z: 0.0, w: 0.30, h: 0.72 },
        { x: 0.22, z: -0.04, w: 0.28, h: 0.58 }
      ]
    },
    // Far-left trailing coastal mountain range
    {
      x: -1780, z: -1820, ry: 0.62, w: 1220, d: 520, h: 280,
      peaks: [
        { x: 0.05, z: 0.0, w: 0.28, h: 0.86 },
        { x: -0.24, z: 0.08, w: 0.24, h: 0.58 }
      ]
    }
  ];

  mountainDefs.forEach((md, idx) => {
    const geom = trackDisposable(buildVolcanicPeakGeometry(THREE, 2400 + idx * 101, md.w, md.d, md.h, md.peaks));
    const mesh = new THREE.Mesh(geom, mountainBundle.material);
    mesh.position.set(md.x, WATER_Y - 2, md.z);
    mesh.rotation.y = md.ry;
    mesh.frustumCulled = false;
    mesh.renderOrder = -35;
    mountainRingGroup.add(mesh);
  });

  // 6. Broad Terraced Tropical Coastal Headlands, Low Sea Stacks, Beaches, Boulders & Palms
  // (Wider, lower, lush organic profiles — NO skinny vertical chess-piece pillars!)
  const cliffGeoms = [
    trackDisposable(buildFacetedCliffGeometry(THREE, 111, { radiusX: 78, radiusZ: 108, height: 68, radialSegs: 13, tiers: 5, taper: 0.58, ridgeSkew: 0.24 })),
    trackDisposable(buildFacetedCliffGeometry(THREE, 222, { radiusX: 94, radiusZ: 124, height: 86, radialSegs: 14, tiers: 6, taper: 0.54, ridgeSkew: 0.28 })),
    trackDisposable(buildFacetedCliffGeometry(THREE, 333, { radiusX: 34, radiusZ: 42, height: 28, radialSegs: 10, tiers: 4, taper: 0.45, ridgeSkew: 0.18 })),
    trackDisposable(buildFacetedCliffGeometry(THREE, 444, { radiusX: 26, radiusZ: 30, height: 18, radialSegs: 9, tiers: 3, taper: 0.48, ridgeSkew: 0.15 }))
  ];

  const beachGeom = trackDisposable(buildPocketBeachGeometry(THREE, 24, 58, Math.PI * 0.78));
  const shallowDiscGeom = trackDisposable(ensureNormals(new THREE.PlaneGeometry(2, 2, 1, 1).rotateX(-Math.PI / 2)));

  const boulderGeoms = [
    trackDisposable(buildBoulderGeometry(THREE, 501, 7.2, 5.2, 6.4)),
    trackDisposable(buildBoulderGeometry(THREE, 602, 5.4, 3.8, 5.9))
  ];

  const palmVariants = [
    buildPalmGeometries(THREE, 701),
    buildPalmGeometries(THREE, 702)
  ];
  palmVariants.forEach((pv) => {
    trackDisposable(pv.trunkGeom);
    trackDisposable(pv.frondGeom);
  });

  function makePalm(variantIdx, x, y, z, yaw, scale = 1.0) {
    const pv = palmVariants[variantIdx % palmVariants.length];
    const g = new THREE.Group();
    const trunk = new THREE.Mesh(pv.trunkGeom, palmTrunkMat);
    const crown = new THREE.Mesh(pv.frondGeom, palmFrondMat);
    trunk.castShadow = !isMobile;
    crown.castShadow = !isMobile;
    g.add(trunk);
    g.add(crown);
    g.position.set(x, y, z);
    g.rotation.y = yaw;
    g.scale.setScalar(scale);
    return g;
  }

  function makeShallowHalo(x, z, rx, rz) {
    const m = new THREE.Mesh(shallowDiscGeom, shallowHaloMat);
    m.position.set(x, WATER_Y, z);
    m.scale.set(rx, 1, rz);
    m.renderOrder = -1;
    return m;
  }

  // Recycled Archipelago Slot Pool — wide open sea lane with dramatic spaced islands!
  const SLOT_LEN = 270;
  const SLOTS_BEHIND = 2;
  const SLOTS_AHEAD = 11;
  const SLOT_COUNT = SLOTS_BEHIND + SLOTS_AHEAD + 1;

  const archipelagoGroup = new THREE.Group();
  archipelagoGroup.name = 'archipelago_islands';
  rootGroup.add(archipelagoGroup);

  function buildIslandAssembly(variant) {
    const g = new THREE.Group();

    if (variant === 'hero_cliff_beach') {
      // Broad terraced faceted cliff headland + curved golden sandy pocket beach + glowing turquoise cove + lush leaning palms!
      const mainCliff = new THREE.Mesh(cliffGeoms[1], cliffBundle.material);
      mainCliff.position.set(-76, -1, 0);
      mainCliff.castShadow = true;
      mainCliff.receiveShadow = true;
      g.add(mainCliff);

      const shoulderCliff = new THREE.Mesh(cliffGeoms[0], cliffBundle.material);
      shoulderCliff.position.set(-96, -1, -72);
      shoulderCliff.scale.set(0.86, 0.72, 0.90);
      shoulderCliff.rotation.y = 0.75;
      shoulderCliff.castShadow = true;
      shoulderCliff.receiveShadow = true;
      g.add(shoulderCliff);

      // Curved golden sandy pocket beach sloping right into channel-side turquoise lagoon!
      const beach = new THREE.Mesh(beachGeom, beachBundle.material);
      beach.position.set(-16, 0, 14);
      beach.rotation.y = -0.18;
      beach.scale.set(1.42, 1.0, 1.55);
      beach.receiveShadow = true;
      g.add(beach);

      // Luminous turquoise shallow lagoon halo + swirling white surf hugging beach & headland
      g.add(makeShallowHalo(24, 12, 128, 152));

      // Nearshore boulders sitting right inside the glowing cyan cove
      const bOffsets = [
        [34, 42, 1.45, 0], [48, 22, 0.95, 1], [24, -44, 1.25, 0],
        [62, -6, 1.05, 1], [4, 68, 1.45, 0]
      ];
      bOffsets.forEach(([bx, bz, bs, bi], idx) => {
        const b = new THREE.Mesh(boulderGeoms[bi], cliffBundle.material);
        b.position.set(bx, 0.2, bz);
        b.rotation.set(0, idx * 1.15, 0);
        b.scale.setScalar(bs);
        b.castShadow = !isMobile;
        b.receiveShadow = true;
        g.add(b);
        g.add(makeShallowHalo(bx, bz, 22 * bs, 22 * bs));
      });

      // Lush bigger leaning tropical palm groves crowning sandy beach & terraced cliff shelves!
      const palmSpots = [
        [18, 3.2, 28, 0.12, 1.42],
        [10, 3.8, 0, 0.35, 1.58],
        [4, 3.5, 48, -0.25, 1.35],
        [-4, 4.0, -24, 0.55, 1.48],
        [-14, 4.4, 18, -0.08, 1.32],
        [-22, 4.2, -48, 0.42, 1.28],
        [-46, 44, 20, 0.22, 1.36],
        [-54, 58, -16, -0.14, 1.45],
        [-72, 72, 14, 0.40, 1.38],
        [-84, 42, -56, 0.18, 1.42]
      ];
      palmSpots.forEach(([px, py, pz, pyaw, ps], idx) => {
        g.add(makePalm(idx, px, py, pz, pyaw, ps));
      });
    } else if (variant === 'cliff_headland') {
      const cliff = new THREE.Mesh(cliffGeoms[0], cliffBundle.material);
      cliff.position.set(-64, -1, 0);
      cliff.castShadow = true;
      cliff.receiveShadow = true;
      g.add(cliff);

      const beach = new THREE.Mesh(beachGeom, beachBundle.material);
      beach.position.set(-22, 0, -10);
      beach.rotation.y = 0.22;
      beach.scale.set(1.12, 0.9, 1.18);
      beach.receiveShadow = true;
      g.add(beach);

      g.add(makeShallowHalo(16, 0, 112, 128));

      const b1 = new THREE.Mesh(boulderGeoms[0], cliffBundle.material);
      b1.position.set(38, 0.2, 26);
      b1.rotation.y = 0.9;
      b1.scale.setScalar(1.35);
      g.add(b1);
      g.add(makeShallowHalo(38, 26, 26, 26));

      g.add(makePalm(0, 6, 3.2, 12, 0.2, 1.48));
      g.add(makePalm(1, -4, 3.4, -22, 0.48, 1.32));
      g.add(makePalm(0, -44, 44, 16, 0.1, 1.4));
      g.add(makePalm(1, -64, 58, -14, -0.3, 1.34));
    } else if (variant === 'sea_stacks') {
      // Chunky low rocky tropical islets ringed by bright cyan surf halos!
      const s1 = new THREE.Mesh(cliffGeoms[2], cliffBundle.material);
      s1.position.set(-14, -1, 0);
      s1.castShadow = !isMobile;
      s1.receiveShadow = true;
      g.add(s1);

      const s2 = new THREE.Mesh(cliffGeoms[3], cliffBundle.material);
      s2.position.set(28, -1, -36);
      s2.rotation.y = 1.6;
      s2.scale.set(1.05, 0.9, 1.05);
      s2.castShadow = !isMobile;
      s2.receiveShadow = true;
      g.add(s2);

      g.add(makeShallowHalo(6, -14, 82, 92));

      const b = new THREE.Mesh(boulderGeoms[1], cliffBundle.material);
      b.position.set(44, 0.2, 18);
      b.scale.setScalar(1.4);
      g.add(b);
      g.add(makeShallowHalo(44, 18, 26, 26));

      // Little tuft of leaning palms crowning the rocky islets
      g.add(makePalm(0, -16, 20, 2, 0.3, 1.08));
      g.add(makePalm(1, -6, 18, -10, 1.9, 0.95));
      g.add(makePalm(0, 26, 12, -34, -0.4, 0.88));
    } else {
      // Low nearshore rocky reef boulder cluster inside bright glowing cyan halo
      const bA = new THREE.Mesh(boulderGeoms[0], cliffBundle.material);
      bA.position.set(-6, 0.4, 0);
      bA.scale.set(2.0, 1.4, 1.8);
      g.add(bA);
      const bB = new THREE.Mesh(boulderGeoms[1], cliffBundle.material);
      bB.position.set(16, 0.2, 18);
      bB.scale.set(1.5, 1.15, 1.4);
      g.add(bB);
      const bC = new THREE.Mesh(cliffGeoms[3], cliffBundle.material);
      bC.position.set(-18, -1, -24);
      bC.scale.set(0.75, 0.65, 0.75);
      g.add(bC);
      g.add(makeShallowHalo(0, 0, 68, 74));
      g.add(makePalm(1, -18, 7.5, -24, 0.7, 0.82));
    }

    return g;
  }

  // Build slot pool (each slot has a left island assembly, right island assembly, and optional outer flank island)
  const slots = [];
  for (let i = 0; i < SLOT_COUNT; i++) {
    const slotGroup = new THREE.Group();
    const leftPool = {
      hero_cliff_beach: buildIslandAssembly('hero_cliff_beach'),
      cliff_headland: buildIslandAssembly('cliff_headland'),
      sea_stacks: buildIslandAssembly('sea_stacks'),
      reef_rocks: buildIslandAssembly('reef_rocks')
    };
    const rightPool = {
      cliff_headland: buildIslandAssembly('cliff_headland'),
      sea_stacks: buildIslandAssembly('sea_stacks'),
      reef_rocks: buildIslandAssembly('reef_rocks')
    };
    const outerMesh = new THREE.Mesh(cliffGeoms[1], cliffBundle.material);
    outerMesh.castShadow = false;
    outerMesh.receiveShadow = false;
    outerMesh.visible = false;

    Object.values(leftPool).forEach((m) => {
      m.visible = false;
      slotGroup.add(m);
    });
    Object.values(rightPool).forEach((m) => {
      m.visible = false;
      // Rotate right-side assemblies 180 deg to face inward with strictly positive determinant
      m.rotation.y = Math.PI;
      slotGroup.add(m);
    });
    slotGroup.add(outerMesh);

    archipelagoGroup.add(slotGroup);
    slots.push({
      slotIdx: -999999,
      group: slotGroup,
      leftPool,
      rightPool,
      outerMesh
    });
  }

  // 7. Blazing 900 m/s Peripheral Speed Streaks (keeps center reticle 100% spotless!)
  const STREAK_COUNT = isMobile ? 20 : 34;
  const streakGeom = trackDisposable(new THREE.BoxGeometry(0.18, 0.18, 42));
  const streakMat = trackDisposable(new THREE.MeshBasicNodeMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.22,
    depthWrite: false
  }));
  const streakGroup = new THREE.Group();
  streakGroup.name = 'speed_streaks';
  rootGroup.add(streakGroup);

  const streakRand = mulberry32(4242);
  const streaks = [];
  for (let i = 0; i < STREAK_COUNT; i++) {
    const m = new THREE.Mesh(streakGeom, streakMat);
    const side = i % 2 === 0 ? 1 : -1;
    const data = {
      mesh: m,
      side,
      lat: side * (56 + streakRand() * 115),
      y: 6 + streakRand() * 54,
      offset: streakRand() * 900
    };
    streakGroup.add(m);
    streaks.push(data);
  }

  // Pre-allocated scratch state for zero-GC update()
  const _trackSample = { x: 0, y: WORLD.ALTITUDE, z: 0, tx: 0, tz: -1, rx: 1, rz: 0, yaw: 0, halfWidth: WORLD.BASE_HALF_WIDTH };
  const _slotSample = { x: 0, y: WORLD.ALTITUDE, z: 0, tx: 0, tz: -1, rx: 1, rz: 0, yaw: 0, halfWidth: WORLD.BASE_HALF_WIDTH };
  const _collSample = { x: 0, y: WORLD.ALTITUDE, z: 0, rx: 1, rz: 0, halfWidth: WORLD.BASE_HALF_WIDTH };
  const _proxSample = { x: 0, y: WORLD.ALTITUDE, z: 0, rx: 1, rz: 0, halfWidth: WORLD.BASE_HALF_WIDTH };
  const _biomeState = { index: 0, nextIndex: 1, blend: 0, biomeProgress: 0, portalProximity: 0, activeIndex: 0 };
  const _blendedBiome = { sunDir: [0.68, 0.56, -0.47] };
  const _sunDirVec = new THREE.Vector3(0.68, 0.56, -0.47).normalize();
  let initialized = false;

  function populateSlot(slot, slotIdx) {
    slot.slotIdx = slotIdx;
    const sPos = Math.max(0, slotIdx * SLOT_LEN + 110);
    track.sample(sPos, _slotSample);
    const hw = _slotSample.halfWidth;

    slot.group.position.set(_slotSample.x, WATER_Y, _slotSample.z);
    slot.group.rotation.set(0, _slotSample.yaw, 0);

    // Hide all pooled variants before selecting this slot's dramatic coastal layout
    Object.values(slot.leftPool).forEach((m) => { m.visible = false; });
    Object.values(slot.rightPool).forEach((m) => { m.visible = false; });
    slot.outerMesh.visible = false;

    const rL = hash2i(slotIdx, 17);
    const rR = hash2i(slotIdx, 53);
    const rO = hash2i(slotIdx, 97);

    // Guaranteed iconic hero framing on launch & title screen (matching reference image!)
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
      // Wide open organic archipelago rhythm — generous sweeping turquoise coves & open sea!
      if (rL < 0.34) leftKind = 'hero_cliff_beach';
      else if (rL < 0.64) leftKind = 'cliff_headland';
      else if (rL < 0.84) leftKind = 'sea_stacks';
      else if (rL < 0.94) leftKind = 'reef_rocks';

      // Keep RIGHT ocean predominantly wide open for warships & golden sun glitter shimmer!
      if (rR < 0.24) rightKind = 'sea_stacks';
      else if (rR < 0.50) rightKind = 'reef_rocks';
    }

    if (leftKind && slot.leftPool[leftKind]) {
      const m = slot.leftPool[leftKind];
      m.visible = true;
      const jitter = (rL - 0.5) * 32;
      m.position.set(-(hw + 14 + Math.max(0, jitter)), 0, (hash2i(slotIdx, 19) - 0.5) * 44);
      m.rotation.y = (hash2i(slotIdx, 23) - 0.5) * 0.22;
      const sc = leftKind === 'hero_cliff_beach' ? 1.05 + hash2i(slotIdx, 29) * 0.24 : 0.92 + hash2i(slotIdx, 31) * 0.34;
      m.scale.set(sc, sc * (0.94 + hash2i(slotIdx, 37) * 0.18), sc);
    }

    if (rightKind && slot.rightPool[rightKind]) {
      const m = slot.rightPool[rightKind];
      m.visible = true;
      const jitter = (rR - 0.5) * 40;
      m.position.set(hw + 48 + Math.max(0, jitter), 0, (hash2i(slotIdx, 61) - 0.5) * 56);
      m.rotation.y = Math.PI + (hash2i(slotIdx, 67) - 0.5) * 0.28;
      const sc = 0.85 + hash2i(slotIdx, 71) * 0.32;
      m.scale.set(sc, sc * (0.90 + hash2i(slotIdx, 73) * 0.20), sc);
    }

    // Secondary distant flank islands placed ONLY far left so right horizon & sun glitter stay wide open!
    if (rO > 0.42) {
      const distOut = hw + 340 + hash2i(slotIdx, 101) * 280;
      slot.outerMesh.visible = true;
      slot.outerMesh.position.set(-distOut, -2, (hash2i(slotIdx, 103) - 0.5) * 90);
      slot.outerMesh.rotation.y = hash2i(slotIdx, 107) * Math.PI * 2;
      const osc = 1.25 + hash2i(slotIdx, 109) * 0.95;
      slot.outerMesh.scale.set(osc, osc * (0.72 + hash2i(slotIdx, 113) * 0.24), osc);
    }
  }

  function updateSlots(safeS) {
    const centerSlot = Math.floor(safeS / SLOT_LEN);
    const minSlot = Math.max(0, centerSlot - SLOTS_BEHIND);
    const maxSlot = centerSlot + SLOTS_AHEAD;

    // Map active slots cleanly without GC churn
    const activeByIdx = new Set();
    for (let i = 0; i < slots.length; i++) {
      const sl = slots[i];
      if (sl.slotIdx >= minSlot && sl.slotIdx <= maxSlot) {
        activeByIdx.add(sl.slotIdx);
      } else {
        sl.slotIdx = -999999;
        sl.group.visible = false;
      }
    }

    let cursor = 0;
    for (let idx = minSlot; idx <= maxSlot; idx++) {
      if (activeByIdx.has(idx)) continue;
      while (cursor < slots.length && slots[cursor].slotIdx !== -999999) {
        cursor++;
      }
      if (cursor >= slots.length) break;
      slots[cursor].group.visible = true;
      populateSlot(slots[cursor], idx);
      cursor++;
    }
  }

  function applyBiomeVisuals(b) {
    // Sync scene fog
    scene.fog.color.setHex(b.fogColor);
    scene.fog.near = b.fogNear || WORLD.FOG_NEAR;
    scene.fog.far = b.fogFar || WORLD.FOG_FAR;

    // Sun direction vector
    _sunDirVec.set(b.sunDir[0], b.sunDir[1], b.sunDir[2]).normalize();

    // Lights
    sunLight.color.setHex(b.sunColor);
    sunLight.intensity = b.sunIntensity;
    hemiLight.color.setHex(b.hemiSky);
    hemiLight.groundColor.setHex(b.hemiGround);
    hemiLight.intensity = b.hemiIntensity;
    rimLight.color.setHex(b.rimColor);
    rimLight.intensity = b.rimIntensity;

    // Sky uniforms
    const su = skyBundle.uniforms;
    su.uSkyZenith.value.setHex(b.skyZenith);
    su.uSkyMid.value.setHex(b.skyMid);
    su.uSkyHorizon.value.setHex(b.skyHorizon);
    su.uCloudColor.value.setHex(b.cloudColor);
    su.uCloudShadow.value.setHex(b.cloudShadow);
    su.uSunDir.value.copy(_sunDirVec);
    su.uSunColor.value.setHex(b.sunColor);
    su.uSunGlow.value.setHex(b.sunGlow);
    su.uSunDiscSize.value = b.sunDiscSize;
    su.uAuroraStrength.value = b.auroraStrength || 0;
    su.uStarStrength.value = b.starStrength || 0;

    // Cumulus cloud uniforms
    const cu = cumulusBundle.uniforms;
    cu.uSunDir.value.copy(_sunDirVec);
    cu.uCloudColor.value.setHex(b.cloudColor);
    cu.uCloudShadow.value.setHex(b.cloudShadow);
    cu.uSunGlow.value.setHex(b.sunGlow);
    cu.uSkyHorizon.value.setHex(b.skyHorizon);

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

    // Cliff & grass uniforms
    const clu = cliffBundle.uniforms;
    clu.uWallBase.value.setHex(b.wallBase);
    clu.uWallMid.value.setHex(b.wallMid);
    clu.uWallDark.value.setHex(b.wallDark);
    clu.uWallRidge.value.setHex(b.wallRidge);
    clu.uFoliageMain.value.setHex(b.foliageMain);
    clu.uFoliageAlt.value.setHex(b.foliageAlt);
    clu.uSunDir.value.copy(_sunDirVec);

    // Beach uniforms
    const sandHex = b.sandColor !== undefined ? b.sandColor : 0xe8cf97;
    beachBundle.uniforms.uSandColor.value.setHex(sandHex);
    beachBundle.uniforms.uSandWet.value.setHex(sandHex).multiplyScalar(0.76);

    // Distant volcanic mountains
    const mu = mountainBundle.uniforms;
    mu.uSunDir.value.copy(_sunDirVec);
    mu.uMountainFar.value.setHex(b.mountainFar !== undefined ? b.mountainFar : b.outerRidge);
    mu.uSkyHorizon.value.setHex(b.skyHorizon);
    mu.uFoliageMain.value.setHex(b.foliageMain);
    mu.uWallRidge.value.setHex(b.wallRidge);
  }

  function update(dt, s, jetWorldPos, lateralOffset, speed, elapsed) {
    const safeS = Math.max(0, s || 0);
    const t = typeof elapsed === 'number' ? elapsed : 0;
    const spd = typeof speed === 'number' ? speed : WORLD.BASE_SPEED;

    track.sample(safeS, _trackSample);
    getBiomeBlendState(safeS, _biomeState);
    lerpBiome(BIOMES[_biomeState.index], BIOMES[_biomeState.nextIndex], _biomeState.blend, _blendedBiome);
    applyBiomeVisuals(_blendedBiome);

    waterBundle.uniforms.uTime.value = t;
    skyBundle.uniforms.uTime.value = t;
    sunbeamBundle.uniforms.uTime.value = t;

    const jx = jetWorldPos ? jetWorldPos.x : _trackSample.x;
    const jy = jetWorldPos ? jetWorldPos.y : WORLD.ALTITUDE;
    const jz = jetWorldPos ? jetWorldPos.z : _trackSample.z;

    // Sky dome, clouds & distant horizon skirt track jet cleanly
    skyMesh.position.set(jx, Math.max(0, jy * 0.25), jz);
    skirtMesh.position.set(jx, WATER_Y - 1.8, jz);

    cloudRingGroup.position.set(jx, WATER_Y, jz);
    cloudRingGroup.rotation.y = _trackSample.yaw * 0.28 + Math.sin(t * 0.015) * 0.015;

    mountainRingGroup.position.set(jx, WATER_Y, jz);
    mountainRingGroup.rotation.y = _trackSample.yaw * 0.42;

    // World-space XZ snapped ocean centered strongly ahead of jet
    const aheadX = jx + _trackSample.tx * 1120;
    const aheadZ = jz + _trackSample.tz * 1120;
    const snapX = Math.floor(aheadX / OCEAN_SNAP) * OCEAN_SNAP;
    const snapZ = Math.floor(aheadZ / OCEAN_SNAP) * OCEAN_SNAP;
    oceanMesh.position.set(snapX, WATER_Y, snapZ);
    waterBundle.uniforms.uOceanOffset.value.set(snapX, snapZ);

    // Shadow-casting sun light tightly tracks jet position
    sunLight.position.set(
      jx + _sunDirVec.x * 260,
      Math.max(85, jy + _sunDirVec.y * 260),
      jz + _sunDirVec.z * 260
    );
    sunLight.target.position.set(jx + _trackSample.tx * 95, 6, jz + _trackSample.tz * 95);
    sunLight.target.updateMatrixWorld();

    rimLight.position.set(jx - _sunDirVec.x * 160, 72, jz - _sunDirVec.z * 160);

    // Top-right soft feathered diagonal sunbeams (prominent in sunlit tropical/coral biomes)
    const beamFade = clampNum(1.0 - (_blendedBiome.starStrength || 0) * 1.4 - (_blendedBiome.auroraStrength || 0) * 1.1, 0, 1);
    sunbeamGroup.visible = beamFade > 0.04;
    if (sunbeamGroup.visible) {
      sunbeamBundle.uniforms.uColor.value.setHex(_blendedBiome.sunGlow || 0xfff4c4);
      sunbeamBundle.uniforms.uStrength.value = (0.46 + 0.08 * Math.sin(t * 0.85)) * beamFade;
      for (let i = 0; i < sunbeamMeshes.length; i++) {
        const sb = sunbeamMeshes[i];
        const bc = sb.cfg;
        const px = jx + _trackSample.tx * bc.ahead + _trackSample.rx * bc.offX;
        const pz = jz + _trackSample.tz * bc.ahead + _trackSample.rz * bc.offX;
        sb.mesh.position.set(px, bc.offY, pz);
        sb.mesh.rotation.set(0, _trackSample.yaw, bc.rotZ);
      }
    }

    // Recycle wide open tropical island slots
    updateSlots(safeS);

    // Blazing 900 m/s peripheral slipstream speed streaks (never clutter center target view!)
    const speedRatio = clampNum(spd / Math.max(1, WORLD.BASE_SPEED), 0, 1.35);
    streakMat.opacity = clampNum((speedRatio - 0.35) * 0.28, 0, 0.28);
    streakGroup.visible = streakMat.opacity > 0.01;
    if (streakGroup.visible) {
      const stretch = 0.7 + speedRatio * 1.15;
      for (let i = 0; i < streaks.length; i++) {
        const st = streaks[i];
        const cycle = (t * spd * 0.65 + st.offset) % 920;
        const aheadDist = 660 - cycle;
        st.mesh.position.set(
          _trackSample.x + _trackSample.tx * aheadDist + _trackSample.rx * st.lat,
          st.y,
          _trackSample.z + _trackSample.tz * aheadDist + _trackSample.rz * st.lat
        );
        st.mesh.rotation.set(0, _trackSample.yaw, 0);
        st.mesh.scale.set(1, 1, stretch);
      }
    }

    initialized = true;
  }

  function reset() {
    for (let i = 0; i < slots.length; i++) {
      slots[i].slotIdx = -999999;
      slots[i].group.visible = false;
    }
    initialized = false;
    update(0, 0, { x: 0, y: WORLD.ALTITUDE, z: 0 }, 0, WORLD.BASE_SPEED, 0);
  }

  function checkCollision(s, lateralOffset, halfSpan) {
    const safeS = Math.max(0, s || 0);
    track.sample(safeS, _collSample);
    const span = typeof halfSpan === 'number' ? halfSpan : 4.8;
    // Slight forgiving edge margin so skimming close to palm beaches feels thrilling, not unfair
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
