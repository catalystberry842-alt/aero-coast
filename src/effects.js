import { WORLD } from './config.js';

function createFallbackSoftTexture(THREE) {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(
    size * 0.5,
    size * 0.5,
    0,
    size * 0.5,
    size * 0.5,
    size * 0.5
  );
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.28, 'rgba(255, 248, 236, 0.9)');
  grad.addColorStop(0.62, 'rgba(255, 232, 204, 0.34)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createFallbackRingTexture(THREE) {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const c = size * 0.5;
  const grad = ctx.createRadialGradient(c, c, c * 0.58, c, c, c);
  grad.addColorStop(0, 'rgba(255, 255, 255, 0)');
  grad.addColorStop(0.45, 'rgba(255, 255, 255, 0.16)');
  grad.addColorStop(0.72, 'rgba(255, 255, 255, 0.92)');
  grad.addColorStop(0.86, 'rgba(255, 255, 255, 0.5)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createFallbackSparkTexture(THREE) {
  const w = 128;
  const h = 32;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, 'rgba(255, 165, 45, 0)');
  grad.addColorStop(0.55, 'rgba(255, 224, 128, 0.88)');
  grad.addColorStop(0.88, 'rgba(255, 255, 240, 1)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  const vGrad = ctx.createLinearGradient(0, 0, 0, h);
  vGrad.addColorStop(0, 'rgba(0, 0, 0, 1)');
  vGrad.addColorStop(0.35, 'rgba(0, 0, 0, 0)');
  vGrad.addColorStop(0.65, 'rgba(0, 0, 0, 0)');
  vGrad.addColorStop(1, 'rgba(0, 0, 0, 1)');
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = vGrad;
  ctx.fillRect(0, 0, w, h);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createShardGeometry(THREE, sx, sy, sz) {
  const geo = new THREE.BoxGeometry(sx, sy, sz, 1, 1, 1);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const skew = 0.68 + ((i * 37) % 10) * 0.06;
    pos.setXYZ(
      i,
      px * skew,
      py * (i % 2 === 0 ? 0.78 : 1.12),
      pz * (0.76 + ((i * 19) % 7) * 0.07)
    );
  }
  geo.computeVertexNormals();
  return geo;
}

function randRange(min, max) {
  return min + Math.random() * (max - min);
}

// --- Native WebGL InstancedMesh Billboard, Streak & Ring Shaders (<= 5 draw calls total) ---

const BILLBOARD_VERT = /* glsl */ `
attribute float aAlpha;
attribute float aRot;

varying vec2 vUv;
varying vec3 vColor;
varying float vAlpha;

void main() {
  vUv = uv;
  #ifdef USE_INSTANCING_COLOR
    vColor = instanceColor;
  #else
    vColor = vec3(1.0);
  #endif
  vAlpha = aAlpha;

  vec3 centerWorld = instanceMatrix[3].xyz;
  float sx = length(instanceMatrix[0].xyz);
  float sy = length(instanceMatrix[1].xyz);

  float c = cos(aRot);
  float s = sin(aRot);
  vec2 rp = vec2(
    position.x * c - position.y * s,
    position.x * s + position.y * c
  );

  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 worldPos = centerWorld + camRight * (rp.x * sx) + camUp * (rp.y * sy);

  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const STREAK_VERT = /* glsl */ `
attribute float aAlpha;
attribute vec3 aDir;

varying vec2 vUv;
varying vec3 vColor;
varying float vAlpha;

void main() {
  vUv = uv;
  #ifdef USE_INSTANCING_COLOR
    vColor = instanceColor;
  #else
    vColor = vec3(1.0);
  #endif
  vAlpha = aAlpha;

  vec3 centerWorld = instanceMatrix[3].xyz;
  float len = length(instanceMatrix[0].xyz);
  float width = length(instanceMatrix[1].xyz);

  float dirLen = length(aDir);
  vec3 dir = dirLen > 0.0001 ? aDir / dirLen : vec3(0.0, 0.0, -1.0);
  vec3 toCam = normalize(cameraPosition - centerWorld);
  vec3 rawSide = cross(dir, toCam);
  float rawLen = length(rawSide);
  vec3 side = rawLen > 0.001
    ? rawSide / rawLen
    : vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);

  vec3 worldPos = centerWorld + dir * (position.x * len) + side * (position.y * width);
  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const RING_VERT = /* glsl */ `
attribute float aAlpha;

varying vec2 vUv;
varying vec3 vColor;
varying float vAlpha;

void main() {
  vUv = uv;
  #ifdef USE_INSTANCING_COLOR
    vColor = instanceColor;
  #else
    vColor = vec3(1.0);
  #endif
  vAlpha = aAlpha;

  vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const PARTICLE_FRAG = /* glsl */ `
uniform sampler2D uMap;

varying vec2 vUv;
varying vec3 vColor;
varying float vAlpha;

void main() {
  vec4 tex = texture2D(uMap, vUv);
  float a = tex.a * vAlpha;
  if (a < 0.004) discard;
  gl_FragColor = vec4(tex.rgb * vColor, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/**
 * Pure-flight native WebGL effects engine using <= 5 InstancedMesh draw calls:
 * - smokePool  (96 alpha billboards: ocean rooster-tail spray, crash smoke & splash plumes)
 * - firePool   (64 additive billboards: crash fireballs, flash core & warm halo)
 * - sparkPool  (84 additive streaks: cliff-skim wall-scrape sparks & crash embers)
 * - ringPool   (14 rings: ocean splash ripple rings & crisp crash shockwave ring)
 * - debrisMesh (26 instanced metallic shards, visible during slow-mo crash only)
 * Plus real detached 3D jet wreckage chunks and 1 shared transient warm PointLight.
 */
export function createEffects(THREE, scene, textures, config) {
  const waterY = config?.WORLD?.WATER_Y ?? WORLD.WATER_Y ?? 0;
  const wingHalfSpan =
    (config?.JET?.COLLISION_HALF_SPAN ?? 6.2) * 1.12;
  const GRAVITY = -36;

  const group = new THREE.Group();
  group.name = 'effects_instanced';
  scene.add(group);

  const crashGroup = new THREE.Group();
  crashGroup.name = 'crash_wreckage';
  crashGroup.visible = false;
  scene.add(crashGroup);

  const wreckageGroup = new THREE.Group();
  wreckageGroup.name = 'detached_wreckage';
  crashGroup.add(wreckageGroup);

  const ownsSoftTex = !textures || !textures.softParticle;
  const ownsRingTex = !textures || !textures.glowRing;
  const ownsSparkTex = !textures || (!textures.sparkStreak && !textures.softParticle);

  const softTex = ownsSoftTex ? createFallbackSoftTexture(THREE) : textures.softParticle;
  const smokeTex = textures?.smokeCottonTex || softTex;
  const ringTex = ownsRingTex ? createFallbackRingTexture(THREE) : textures.glowRing;
  const sparkTex =
    textures?.sparkStreak || (ownsSparkTex ? createFallbackSparkTexture(THREE) : softTex);

  // Pre-allocated color ramp constants (zero GC in loop)
  const colWhiteHot = new THREE.Color(0xffef9f);
  const colGold = new THREE.Color(0xffab24);
  const colOrange = new THREE.Color(0xf2520e);
  const colCrimson = new THREE.Color(0x99160a);
  const colFlashHalo = new THREE.Color(0xff7d18);
  const colShockWarm = new THREE.Color(0xffc978);
  const colSmokeHot = new THREE.Color(0x3a2018);
  const colSmokeDark = new THREE.Color(0x1b1e24);
  const colSmokeMid = new THREE.Color(0x4a525c);
  const colSprayLight = new THREE.Color(0xf8fdff);
  const colSprayTint = new THREE.Color(0xf0f9ff);
  const colRingWater = new THREE.Color(0xf4fcff);
  const colSparkWhite = new THREE.Color(0xfff8dc);
  const colSparkGold = new THREE.Color(0xffc942);
  const colSparkOrange = new THREE.Color(0xff7224);
  const tmpColor = new THREE.Color();

  // Shared scratch math objects
  const tmpMat = new THREE.Matrix4();
  const tmpPos = new THREE.Vector3();
  const tmpScale = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpEuler = new THREE.Euler();
  const tmpRight = new THREE.Vector3();
  const tmpForward = new THREE.Vector3();
  const tmpDir = new THREE.Vector3();
  const tmpAirQuat = new THREE.Quaternion();
  const zAxis = new THREE.Vector3(0, 0, 1);
  const identityQuat = new THREE.Quaternion();
  const horizQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI * 0.5, 0, 0));

  function makeInstancedPool(geometry, material, maxCount, name, renderOrder, extraAttrs = {}) {
    const mesh = new THREE.InstancedMesh(geometry, material, maxCount);
    mesh.name = name;
    mesh.renderOrder = renderOrder;
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.visible = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const alphaArray = new Float32Array(maxCount);
    const alphaAttr = new THREE.InstancedBufferAttribute(alphaArray, 1);
    alphaAttr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('aAlpha', alphaAttr);

    const colorArray = new Float32Array(maxCount * 3);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(colorArray, 3);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);

    const attrs = { alpha: alphaAttr, alphaArray, colorArray };
    for (const [attrName, itemSize] of Object.entries(extraAttrs)) {
      const arr = new Float32Array(maxCount * itemSize);
      const attr = new THREE.InstancedBufferAttribute(arr, itemSize);
      attr.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(attrName, attr);
      attrs[attrName] = attr;
      attrs[`${attrName}Array`] = arr;
    }

    group.add(mesh);
    return { mesh, attrs, maxCount };
  }

  // =========================================================================
  // 1. FIRE POOL (64 additive billboards — crash fireballs & flash)
  // =========================================================================
  const FIRE_COUNT = 64;
  const fireGeo = new THREE.PlaneGeometry(1, 1);
  const fireMat = new THREE.ShaderMaterial({
    uniforms: { uMap: { value: softTex } },
    vertexShader: BILLBOARD_VERT,
    fragmentShader: PARTICLE_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  const fireInst = makeInstancedPool(fireGeo, fireMat, FIRE_COUNT, 'fx_fire_pool', 4, { aRot: 1 });
  const fireSlots = Array.from({ length: FIRE_COUNT }, () => ({
    active: false,
    isCrash: true,
    priority: 1,
    kind: 0, // 0 fireball, 1 flashCore, 2 flashHalo
    age: 0,
    delay: 0,
    life: 0.7,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    startScale: 2,
    endScale: 14,
    drag: 2.0,
    buoyancy: 6.5,
    rot: 0,
    rotSpeed: 0,
    baseAlpha: 1.0
  }));
  let fireCursor = 0;

  function allocFireSlot(priority) {
    for (let i = 0; i < FIRE_COUNT; i++) {
      const idx = (fireCursor + i) % FIRE_COUNT;
      if (!fireSlots[idx].active) {
        fireCursor = (idx + 1) % FIRE_COUNT;
        return fireSlots[idx];
      }
    }
    let pick = fireCursor;
    for (let i = 0; i < FIRE_COUNT; i++) {
      const idx = (fireCursor + i) % FIRE_COUNT;
      if (fireSlots[idx].priority <= priority) {
        pick = idx;
        break;
      }
    }
    fireCursor = (pick + 1) % FIRE_COUNT;
    return fireSlots[pick];
  }

  function spawnFireParticle(opts) {
    const p = allocFireSlot(opts.priority ?? 1);
    p.active = true;
    p.isCrash = opts.isCrash !== false;
    p.priority = opts.priority ?? 1;
    p.kind = opts.kind ?? 0;
    p.age = 0;
    p.delay = opts.delay ?? 0;
    p.life = opts.life ?? 0.75;
    p.x = opts.x;
    p.y = opts.y;
    p.z = opts.z;
    p.vx = opts.vx ?? 0;
    p.vy = opts.vy ?? 0;
    p.vz = opts.vz ?? 0;
    p.startScale = opts.startScale ?? 4;
    p.endScale = opts.endScale ?? 18;
    p.drag = opts.drag ?? 2.0;
    p.buoyancy = opts.buoyancy ?? 8;
    p.rot = opts.rot ?? Math.random() * Math.PI * 2;
    p.rotSpeed = opts.rotSpeed ?? randRange(-1.2, 1.2);
    p.baseAlpha = opts.baseAlpha ?? 1.0;
  }

  // =========================================================================
  // 2. SMOKE & SPRAY POOL (96 alpha billboards: rooster-tail spray, smoke, splashes)
  // =========================================================================
  const SMOKE_COUNT = 96;
  const smokeGeo = new THREE.PlaneGeometry(1, 1);
  const smokeMat = new THREE.ShaderMaterial({
    uniforms: { uMap: { value: smokeTex } },
    vertexShader: BILLBOARD_VERT,
    fragmentShader: PARTICLE_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending
  });
  const smokeInst = makeInstancedPool(smokeGeo, smokeMat, SMOKE_COUNT, 'fx_smoke_pool', 3, {
    aRot: 1
  });
  // kind: 0 ocean rooster-tail spray, 1 crash billowing dark smoke, 2 ocean splash plume
  const smokeSlots = Array.from({ length: SMOKE_COUNT }, () => ({
    active: false,
    isCrash: false,
    priority: 0,
    kind: 0,
    age: 0,
    delay: 0,
    life: 0.5,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    startScale: 2,
    endScale: 10,
    aspectX: 1,
    aspectY: 1,
    drag: 1.4,
    buoyancy: 0,
    gravityScale: 0,
    baseAlpha: 0.5,
    hot: false,
    rot: 0,
    rotSpeed: 0
  }));
  let smokeCursor = 0;

  function allocSmokeSlot(priority) {
    for (let i = 0; i < SMOKE_COUNT; i++) {
      const idx = (smokeCursor + i) % SMOKE_COUNT;
      if (!smokeSlots[idx].active) {
        smokeCursor = (idx + 1) % SMOKE_COUNT;
        return smokeSlots[idx];
      }
    }
    let pick = smokeCursor;
    let lowestPrio = smokeSlots[pick].priority;
    for (let i = 0; i < SMOKE_COUNT; i++) {
      const idx = (smokeCursor + i) % SMOKE_COUNT;
      const s = smokeSlots[idx];
      if (s.priority < lowestPrio) {
        lowestPrio = s.priority;
        pick = idx;
        if (lowestPrio === 0) break;
      } else if (s.priority === lowestPrio && s.age > smokeSlots[pick].age) {
        pick = idx;
      }
    }
    if (lowestPrio > priority) return null;
    smokeCursor = (pick + 1) % SMOKE_COUNT;
    return smokeSlots[pick];
  }

  function spawnSmokeParticle(opts) {
    const p = allocSmokeSlot(opts.priority ?? 1);
    if (!p) return;
    p.active = true;
    p.isCrash = Boolean(opts.isCrash);
    p.priority = opts.priority ?? 1;
    p.kind = opts.kind ?? 1;
    p.age = 0;
    p.delay = opts.delay ?? 0;
    p.life = opts.life ?? 0.8;
    p.x = opts.x;
    p.y = opts.y;
    p.z = opts.z;
    p.vx = opts.vx ?? 0;
    p.vy = opts.vy ?? 0;
    p.vz = opts.vz ?? 0;
    p.startScale = opts.startScale ?? 2;
    p.endScale = opts.endScale ?? 10;
    p.aspectX = opts.aspectX ?? 1;
    p.aspectY = opts.aspectY ?? 1;
    p.drag = opts.drag ?? 1.4;
    p.buoyancy = opts.buoyancy ?? 0;
    p.gravityScale = opts.gravityScale ?? 0;
    p.baseAlpha = opts.baseAlpha ?? 0.7;
    p.hot = Boolean(opts.hot);
    p.rot = opts.rot ?? Math.random() * Math.PI * 2;
    p.rotSpeed = opts.rotSpeed ?? randRange(-0.9, 0.9);
  }

  // =========================================================================
  // 3. SPARK POOL (84 additive velocity-aligned streaks)
  // =========================================================================
  const SPARK_COUNT = 84;
  const sparkGeo = new THREE.PlaneGeometry(1, 1);
  const sparkMat = new THREE.ShaderMaterial({
    uniforms: { uMap: { value: sparkTex } },
    vertexShader: STREAK_VERT,
    fragmentShader: PARTICLE_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide
  });
  const sparkInst = makeInstancedPool(sparkGeo, sparkMat, SPARK_COUNT, 'fx_spark_pool', 5, {
    aDir: 3
  });
  const sparkSlots = Array.from({ length: SPARK_COUNT }, () => ({
    active: false,
    isCrash: false,
    priority: 0,
    age: 0,
    life: 0.35,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    length: 2.5,
    width: 0.45,
    gravityScale: 0.6,
    bounceWater: false,
    r: 1,
    g: 0.84,
    b: 0.35
  }));
  let sparkCursor = 0;

  function allocSparkSlot(priority) {
    for (let i = 0; i < SPARK_COUNT; i++) {
      const idx = (sparkCursor + i) % SPARK_COUNT;
      if (!sparkSlots[idx].active) {
        sparkCursor = (idx + 1) % SPARK_COUNT;
        return sparkSlots[idx];
      }
    }
    let pick = sparkCursor;
    for (let i = 0; i < SPARK_COUNT; i++) {
      const idx = (sparkCursor + i) % SPARK_COUNT;
      if (sparkSlots[idx].priority <= priority) {
        pick = idx;
        break;
      }
    }
    sparkCursor = (pick + 1) % SPARK_COUNT;
    return sparkSlots[pick];
  }

  function spawnSparkParticle(opts) {
    const s = allocSparkSlot(opts.priority ?? 0);
    s.active = true;
    s.isCrash = Boolean(opts.isCrash);
    s.priority = opts.priority ?? 0;
    s.age = 0;
    s.life = opts.life ?? 0.38;
    s.x = opts.x;
    s.y = opts.y;
    s.z = opts.z;
    s.vx = opts.vx;
    s.vy = opts.vy;
    s.vz = opts.vz;
    s.length = opts.length ?? 2.8;
    s.width = opts.width ?? 0.46;
    s.gravityScale = opts.gravityScale ?? 0.68;
    s.bounceWater = Boolean(opts.bounceWater);
    const col = opts.color ?? colSparkGold;
    s.r = col.r;
    s.g = col.g;
    s.b = col.b;
  }

  // =========================================================================
  // 4. RING POOL (14 ocean splash ripples & crisp crash shockwave ring)
  // =========================================================================
  const RING_COUNT = 14;
  const ringGeo = new THREE.PlaneGeometry(2, 2);
  const ringMat = new THREE.ShaderMaterial({
    uniforms: { uMap: { value: ringTex } },
    vertexShader: RING_VERT,
    fragmentShader: PARTICLE_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide
  });
  const ringInst = makeInstancedPool(ringGeo, ringMat, RING_COUNT, 'fx_ring_pool', 2);
  const ringSlots = Array.from({ length: RING_COUNT }, () => ({
    active: false,
    isCrash: true,
    age: 0,
    life: 1.3,
    x: 0,
    y: 0.72,
    z: 0,
    startScale: 2.5,
    endScale: 28,
    baseAlpha: 0.78,
    r: 0.96,
    g: 0.99,
    b: 1.0,
    qx: horizQuat.x,
    qy: horizQuat.y,
    qz: horizQuat.z,
    qw: horizQuat.w
  }));
  let ringCursor = 0;

  function spawnRingParticle(opts) {
    const r = ringSlots[ringCursor];
    ringCursor = (ringCursor + 1) % RING_COUNT;
    r.active = true;
    r.isCrash = opts.isCrash !== false;
    r.age = opts.age ?? 0;
    r.life = opts.life ?? 1.3;
    r.x = opts.x;
    r.y = opts.y;
    r.z = opts.z;
    r.startScale = opts.startScale ?? 2.5;
    r.endScale = opts.endScale ?? 28;
    r.baseAlpha = opts.baseAlpha ?? 0.74;
    const col = opts.color ?? colRingWater;
    r.r = col.r;
    r.g = col.g;
    r.b = col.b;
    if (opts.quat) {
      r.qx = opts.quat.x;
      r.qy = opts.quat.y;
      r.qz = opts.quat.z;
      r.qw = opts.quat.w;
    } else {
      r.qx = horizQuat.x;
      r.qy = horizQuat.y;
      r.qz = horizQuat.z;
      r.qw = horizQuat.w;
    }
  }

  // =========================================================================
  // 5. SINGLE TRANSIENT WARM CRASH POINT LIGHT
  // =========================================================================
  const flashLight = new THREE.PointLight(0xff9c38, 0, 260, 1.45);
  flashLight.visible = false;
  scene.add(flashLight);
  let flashLightLife = 0;
  let flashLightDuration = 1.0;
  let flashLightPeak = 0;

  // =========================================================================
  // 6. CRASH ONLY: INSTANCED SHARDS (1 draw call) + REAL DETACHED JET PARTS
  // =========================================================================
  const DEBRIS_COUNT = 26;
  const shardGeo = createShardGeometry(THREE, 1.45, 0.24, 1.65);
  const shardMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    metalness: 0.68,
    roughness: 0.34,
    side: THREE.DoubleSide
  });
  const debrisMesh = new THREE.InstancedMesh(shardGeo, shardMat, DEBRIS_COUNT);
  debrisMesh.name = 'fx_crash_debris';
  debrisMesh.frustumCulled = false;
  debrisMesh.count = 0;
  debrisMesh.visible = false;
  debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const debrisColors = [
    new THREE.Color(0xf0f3f7),
    new THREE.Color(0x313c4a),
    new THREE.Color(0xdc2f29)
  ];
  for (let i = 0; i < DEBRIS_COUNT; i++) {
    debrisMesh.setColorAt(i, debrisColors[i % 5 === 0 ? 2 : i % 3 === 0 ? 1 : 0]);
  }
  if (debrisMesh.instanceColor) debrisMesh.instanceColor.needsUpdate = true;
  crashGroup.add(debrisMesh);

  const debrisSlots = Array.from({ length: DEBRIS_COUNT }, () => ({
    active: false,
    age: 0,
    life: 2.8,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    rx: 0,
    ry: 0,
    rz: 0,
    ax: 0,
    ay: 0,
    az: 0,
    scale: 1,
    bounced: false
  }));

  const activeWreckage = [];
  let crashActive = false;
  let crashElapsed = 0;
  let sprayAccum = 0;
  let scrapeAccum = 0;
  let impactX = 0;
  let impactY = 14;
  let impactZ = 0;
  let hasPrevJet = false;
  let prevJetX = 0;
  let prevJetY = 17;
  let prevJetZ = 0;

  function setAtmosphereTint(hexColor) {
    colSprayTint.set(hexColor).lerp(colSprayLight, 0.72);
  }

  function clearWreckage() {
    for (let i = 0; i < activeWreckage.length; i++) {
      wreckageGroup.remove(activeWreckage[i].obj);
    }
    activeWreckage.length = 0;
  }

  function spawnWaterSpray(
    x,
    y,
    z,
    vx,
    vy,
    vz,
    startScale = 1.9,
    endScale = 8.4,
    life = 0.42,
    alpha = 0.34
  ) {
    spawnSmokeParticle({
      isCrash: false,
      priority: 0,
      kind: 0,
      x,
      y,
      z,
      vx,
      vy,
      vz,
      startScale,
      endScale,
      aspectX: 1.24,
      aspectY: 0.74,
      life,
      drag: 1.35,
      gravityScale: 0.14,
      baseAlpha: alpha
    });
  }

  function spawnWallSparks(x, y, z, vx, vy, vz, life = 0.28) {
    spawnSparkParticle({
      isCrash: false,
      priority: 0,
      x,
      y,
      z,
      vx,
      vy,
      vz,
      life,
      length: randRange(2.4, 4.8),
      width: 0.48,
      gravityScale: 0.42,
      color: Math.random() < 0.36 ? colSparkWhite : colSparkGold
    });
  }

  function triggerWaterSplash(x, z, scale = 1.0, carryVx = 0, carryVz = 0, isCrash = true) {
    if (isCrash) crashGroup.visible = true;
    const count = Math.min(14, Math.max(6, Math.round(10 * scale)));
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + randRange(-0.22, 0.22);
      const radialSpeed = randRange(4.5, 15.0) * scale;
      spawnSmokeParticle({
        isCrash,
        priority: 2,
        kind: 2,
        x: x + randRange(-1.3, 1.3) * scale,
        y: waterY + randRange(0.4, 1.4),
        z: z + randRange(-1.3, 1.3) * scale,
        vx: Math.cos(angle) * radialSpeed + carryVx * 0.24,
        vy: randRange(14, 34) * scale * (i < 3 ? 1.28 : 0.92),
        vz: Math.sin(angle) * radialSpeed + carryVz * 0.24,
        startScale: randRange(2.6, 4.6) * scale,
        endScale: randRange(10.5, 18.0) * scale,
        aspectX: 0.94,
        aspectY: 1.32,
        life: randRange(0.76, 1.38) * Math.max(0.75, Math.min(1.2, scale)),
        drag: 1.15,
        gravityScale: randRange(0.56, 0.9),
        baseAlpha: randRange(0.72, 0.92)
      });
    }

    for (let r = 0; r < 2; r++) {
      spawnRingParticle({
        isCrash,
        age: -r * 0.08,
        life: 1.2 + r * 0.45,
        x,
        y: waterY + 0.78 + r * 0.12,
        z,
        startScale: (2.8 + r * 1.8) * scale,
        endScale: (25 + r * 14) * scale,
        baseAlpha: r === 0 ? 0.72 : 0.48,
        color: colRingWater
      });
    }
  }

  function triggerCrash(pos, vel, hitNormal, wreckageParts = []) {
    clearWreckage();

    crashGroup.visible = true;
    crashActive = true;
    crashElapsed = 0;

    const x = pos?.x ?? 0;
    const y = pos?.y ?? 14;
    const z = pos?.z ?? 0;
    impactX = x;
    impactY = y;
    impactZ = z;

    const vx = vel?.x ?? 0;
    const vy = vel?.y ?? 0;
    const vz = vel?.z ?? -140;

    const nLen = Math.hypot(hitNormal?.x ?? 0, hitNormal?.y ?? 0, hitNormal?.z ?? 0) || 1;
    const nx = (hitNormal?.x ?? 1) / nLen;
    const ny = (hitNormal?.y ?? 0.15) / nLen;
    const nz = (hitNormal?.z ?? 0) / nLen;

    const vLen = Math.hypot(vx, vy, vz) || 1;
    const carryScale = Math.min(72, vLen) / vLen;
    const carryVx = vx * carryScale * 0.58 + nx * 16;
    const carryVy = vy * carryScale * 0.25 + 6;
    const carryVz = vz * carryScale * 0.58 + nz * 16;

    // Compact amber flash core & warm orange halo (no pure-white blowout)
    spawnFireParticle({
      isCrash: true,
      priority: 2,
      kind: 1,
      x: x + nx * 0.8,
      y: y + 0.5,
      z: z + nz * 0.8,
      startScale: 2.8,
      endScale: 9.5,
      life: 0.11,
      baseAlpha: 0.52,
      rotSpeed: 0
    });
    spawnFireParticle({
      isCrash: true,
      priority: 2,
      kind: 2,
      x: x + nx * 0.8,
      y: y + 0.5,
      z: z + nz * 0.8,
      startScale: 7.5,
      endScale: 22.0,
      life: 0.28,
      baseAlpha: 0.42,
      rotSpeed: 0
    });

    // Tiny crisp air shockwave ring & expanding ocean ripple ring
    tmpDir.set(-carryVx, -carryVy, -carryVz);
    if (tmpDir.lengthSq() < 0.001) tmpDir.set(0, 0, 1);
    tmpDir.normalize();
    tmpAirQuat.setFromUnitVectors(zAxis, tmpDir);
    spawnRingParticle({
      isCrash: true,
      life: 0.4,
      x: x + nx * 1.2,
      y,
      z: z + nz * 1.2,
      startScale: 2.0,
      endScale: 26,
      baseAlpha: 0.22,
      color: colShockWarm,
      quat: tmpAirQuat
    });
    spawnRingParticle({
      isCrash: true,
      life: 0.85,
      x,
      y: waterY + 0.82,
      z,
      startScale: 4.0,
      endScale: 52,
      baseAlpha: 0.65,
      color: colRingWater
    });

    // Shared transient warm explosion PointLight (subtle enough never to bleach wreckage)
    flashLight.position.set(x + nx * 2.5, y + 2.4, z + nz * 2.5);
    flashLight.color.setHex(0xff7e24);
    flashLightPeak = 88;
    flashLightDuration = 0.95;
    flashLightLife = flashLightDuration;
    flashLight.intensity = flashLightPeak;
    flashLight.visible = true;

    // Initial ocean blast plume underneath low-altitude impact
    triggerWaterSplash(
      x + carryVx * 0.14,
      z + carryVz * 0.14,
      1.35,
      carryVx * 0.6,
      carryVz * 0.6,
      true
    );

    // Rich molten orange-amber-crimson fireball billows (controlled alpha prevents white clipping)
    for (let i = 0; i < 20; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(randRange(-0.72, 0.98));
      const isCore = i < 5;
      const speed = isCore ? randRange(4, 15) : randRange(12, 42);
      spawnFireParticle({
        isCrash: true,
        priority: 2,
        kind: 0,
        delay: isCore ? 0 : randRange(0, 0.14),
        life: isCore ? randRange(0.55, 0.82) : randRange(0.5, 1.05),
        x: x + randRange(-2.6, 2.6),
        y: y + randRange(-1.4, 1.8),
        z: z + randRange(-2.6, 2.6),
        vx: Math.sin(phi) * Math.cos(theta) * speed + nx * randRange(4, 18) + carryVx * 0.45,
        vy: Math.abs(Math.cos(phi)) * speed * 0.95 + randRange(5, 16),
        vz: Math.sin(phi) * Math.sin(theta) * speed * 0.85 + nz * randRange(4, 18) + carryVz * 0.45,
        startScale: isCore ? randRange(4.8, 7.6) : randRange(3.2, 5.6),
        endScale: isCore ? randRange(14, 21) : randRange(10.5, 18.0),
        drag: randRange(1.8, 2.9),
        buoyancy: randRange(5.0, 10.5),
        baseAlpha: isCore ? randRange(0.42, 0.56) : randRange(0.38, 0.58)
      });
    }

    // Thick billowing dark charcoal smoke columns so detached wreckage pops sharply
    for (let i = 0; i < 34; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(randRange(-0.55, 0.98));
      const speed = randRange(8, 32);
      spawnSmokeParticle({
        isCrash: true,
        priority: 2,
        kind: 1,
        delay: randRange(0.02, 0.32),
        life: randRange(1.7, 3.0),
        x: x + randRange(-3.0, 3.0),
        y: y + randRange(-1.2, 2.4),
        z: z + randRange(-3.0, 3.0),
        vx: Math.sin(phi) * Math.cos(theta) * speed + nx * randRange(3, 15) + carryVx * 0.38,
        vy: Math.abs(Math.cos(phi)) * speed * 0.95 + randRange(5, 15),
        vz: Math.sin(phi) * Math.sin(theta) * speed + nz * randRange(3, 15) + carryVz * 0.38,
        startScale: randRange(4.4, 7.0),
        endScale: randRange(16, 29),
        drag: randRange(1.0, 1.75),
        buoyancy: randRange(3.5, 8.2),
        baseAlpha: randRange(0.72, 0.92),
        hot: i % 4 === 0
      });
    }

    // High-velocity glowing spark/ember streaks bouncing off water
    for (let i = 0; i < 58; i++) {
      const theta = Math.random() * Math.PI * 2;
      const elev = randRange(-0.28, 0.92);
      const speed = randRange(28, 88);
      const c = Math.cos(elev);
      spawnSparkParticle({
        isCrash: true,
        priority: 2,
        life: randRange(0.4, 1.2),
        x: x + randRange(-1.4, 1.4),
        y: y + randRange(-0.9, 0.9),
        z: z + randRange(-1.4, 1.4),
        vx: Math.cos(theta) * c * speed + nx * randRange(10, 32) + carryVx * 0.4,
        vy: Math.sin(elev) * speed + randRange(6, 22),
        vz: Math.sin(theta) * c * speed + nz * randRange(10, 32) + carryVz * 0.4,
        length: randRange(2.6, 6.2),
        width: randRange(0.45, 0.88),
        gravityScale: 0.72,
        bounceWater: true,
        color: i % 4 === 0 ? colSparkWhite : i % 2 === 0 ? colSparkGold : colSparkOrange
      });
    }

    // Detached real 3D jet wreckage parts (fuselage, wings, tail, engine)
    if (Array.isArray(wreckageParts)) {
      for (let i = 0; i < wreckageParts.length; i++) {
        const raw = wreckageParts[i];
        if (!raw) continue;
        const obj = raw.group || raw.object || raw.mesh || raw;
        if (!obj || !obj.position) continue;

        if (raw.position && typeof obj.position.copy === 'function') {
          obj.position.copy(raw.position);
        }
        if (raw.quaternion && typeof obj.quaternion.copy === 'function') {
          obj.quaternion.copy(raw.quaternion);
        }
        wreckageGroup.add(obj);

        const spreadAngle =
          (i / Math.max(1, wreckageParts.length)) * Math.PI * 2 + randRange(-0.35, 0.35);
        const blastSpeed = randRange(12, 24) / Math.sqrt(Math.max(0.45, raw.mass ?? 1));
        const ox = raw.outwardDir?.x ?? Math.cos(spreadAngle);
        const oy = raw.outwardDir?.y ?? 0.35;
        const oz = raw.outwardDir?.z ?? Math.sin(spreadAngle);
        const sb = raw.spinBias ?? 1;

        const hasVel = raw.vel && Number.isFinite(raw.vel.x);
        activeWreckage.push({
          obj,
          vx: hasVel
            ? raw.vel.x
            : carryVx * randRange(0.88, 1.32) + nx * randRange(13, 28) + ox * blastSpeed,
          vy: hasVel
            ? raw.vel.y
            : carryVy + randRange(11, 26) + oy * blastSpeed * 0.55 + (i === 0 ? 5 : 0),
          vz: hasVel
            ? raw.vel.z
            : carryVz * randRange(0.88, 1.32) + nz * randRange(13, 28) + oz * blastSpeed,
          rx: (randRange(-8.5, 8.5) + (sb > 0 ? 2.2 : -2.2)) * (0.75 + 0.35 * Math.abs(sb)),
          ry: randRange(-9.5, 9.5),
          rz: (randRange(-9.5, 9.5) + sb * 3.0) * (0.75 + 0.35 * Math.abs(sb)),
          age: 0,
          bounced: false,
          smokeAccum: 0
        });
      }
    }

    // Metallic instanced shrapnel shards (1 draw call, crash only)
    for (let i = 0; i < DEBRIS_COUNT; i++) {
      const d = debrisSlots[i];
      const theta = Math.random() * Math.PI * 2;
      const speed = randRange(16, 48);
      d.active = true;
      d.age = 0;
      d.life = randRange(2.2, 3.5);
      d.x = x + randRange(-2.0, 2.0);
      d.y = y + randRange(-0.8, 0.8);
      d.z = z + randRange(-2.0, 2.0);
      d.vx = Math.cos(theta) * speed + nx * randRange(8, 22) + carryVx * 0.65;
      d.vy = randRange(8, 30);
      d.vz = Math.sin(theta) * speed + nz * randRange(8, 22) + carryVz * 0.65;
      d.rx = randRange(-14, 14);
      d.ry = randRange(-14, 14);
      d.rz = randRange(-14, 14);
      d.ax = Math.random() * Math.PI;
      d.ay = Math.random() * Math.PI;
      d.az = Math.random() * Math.PI;
      d.scale = randRange(0.55, 1.45);
      d.bounced = false;
    }

    syncPools();
  }

  function stepParticles(dt, filterCrash) {
    let anyAlive = false;

    for (let i = 0; i < FIRE_COUNT; i++) {
      const p = fireSlots[i];
      if (!p.active || p.isCrash !== filterCrash) continue;
      p.age += dt;
      if (p.age < p.delay) {
        anyAlive = true;
        continue;
      }
      if (p.age - p.delay >= p.life) {
        p.active = false;
        continue;
      }
      anyAlive = true;
      if (p.kind === 0) {
        const damp = Math.exp(-p.drag * dt);
        p.vx *= damp;
        p.vy = p.vy * damp + p.buoyancy * dt;
        p.vz *= damp;
        p.x += p.vx * dt;
        p.y = Math.max(waterY + 1.0, p.y + p.vy * dt);
        p.z += p.vz * dt;
        p.rot += p.rotSpeed * dt;
      }
    }

    for (let i = 0; i < SMOKE_COUNT; i++) {
      const p = smokeSlots[i];
      if (!p.active || p.isCrash !== filterCrash) continue;
      p.age += dt;
      if (p.age < p.delay) {
        anyAlive = true;
        continue;
      }
      if (p.age - p.delay >= p.life) {
        p.active = false;
        continue;
      }
      anyAlive = true;
      const damp = Math.exp(-p.drag * dt);
      p.vx *= damp;
      p.vz *= damp;
      if (p.gravityScale !== 0) {
        p.vy += GRAVITY * p.gravityScale * dt;
      } else {
        p.vy = p.vy * damp + p.buoyancy * dt;
      }
      p.x += p.vx * dt;
      const minY = p.kind === 0 ? waterY + 0.35 : p.kind === 2 ? waterY + 0.3 : waterY + 0.6;
      p.y = Math.max(minY, p.y + p.vy * dt);
      p.z += p.vz * dt;
      p.rot += p.rotSpeed * dt;
    }

    for (let i = 0; i < SPARK_COUNT; i++) {
      const s = sparkSlots[i];
      if (!s.active || s.isCrash !== filterCrash) continue;
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        continue;
      }
      anyAlive = true;
      s.vy += GRAVITY * s.gravityScale * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      if (s.bounceWater && s.y < waterY + 0.15 && s.vy < 0) {
        s.y = waterY + 0.18;
        s.vy = -s.vy * 0.25;
        s.vx *= 0.65;
        s.vz *= 0.65;
      }
    }

    for (let i = 0; i < RING_COUNT; i++) {
      const r = ringSlots[i];
      if (!r.active || r.isCrash !== filterCrash) continue;
      r.age += dt;
      if (r.age >= r.life) {
        r.active = false;
        continue;
      }
      anyAlive = true;
    }

    if (filterCrash && flashLightLife > 0) {
      flashLightLife -= dt;
      if (flashLightLife <= 0) {
        flashLightLife = 0;
        flashLight.intensity = 0;
        flashLight.visible = false;
      } else {
        const t = 1 - flashLightLife / Math.max(0.01, flashLightDuration);
        const flicker =
          0.86 + 0.14 * Math.sin(crashElapsed * 58) + 0.08 * Math.cos(crashElapsed * 39);
        flashLight.intensity = flashLightPeak * Math.pow(1 - t, 1.85) * flicker;
        anyAlive = true;
      }
    }

    return anyAlive;
  }

  function syncPools() {
    // Fire pool (additive)
    {
      let w = 0;
      const { alpha, alphaArray, aRot, aRotArray, colorArray } = fireInst.attrs;
      for (let i = 0; i < FIRE_COUNT; i++) {
        const p = fireSlots[i];
        if (!p.active || p.age < p.delay) continue;
        const t = Math.min(1, (p.age - p.delay) / Math.max(0.001, p.life));
        let sc;
        let op;
        if (p.kind === 1) {
          sc = p.startScale + (1 - Math.pow(1 - t, 3)) * (p.endScale - p.startScale);
          op = Math.pow(1 - t, 2.2) * p.baseAlpha;
          tmpColor.copy(colWhiteHot);
        } else if (p.kind === 2) {
          sc = p.startScale + (1 - Math.pow(1 - t, 2.4)) * (p.endScale - p.startScale);
          op = Math.pow(1 - t, 1.7) * p.baseAlpha;
          tmpColor.copy(colFlashHalo);
        } else {
          const easeOut = 1 - (1 - t) * (1 - t);
          sc = p.startScale + (p.endScale - p.startScale) * easeOut;
          if (t < 0.18) tmpColor.copy(colWhiteHot).lerp(colGold, t / 0.18);
          else if (t < 0.52) tmpColor.copy(colGold).lerp(colOrange, (t - 0.18) / 0.34);
          else tmpColor.copy(colOrange).lerp(colCrimson, (t - 0.52) / 0.48);
          op = (t < 0.1 ? t / 0.1 : Math.pow(1 - (t - 0.1) / 0.9, 1.38)) * p.baseAlpha;
        }
        tmpPos.set(p.x, p.y, p.z);
        tmpScale.set(sc, sc, 1);
        tmpMat.compose(tmpPos, identityQuat, tmpScale);
        fireInst.mesh.setMatrixAt(w, tmpMat);
        colorArray[w * 3] = tmpColor.r;
        colorArray[w * 3 + 1] = tmpColor.g;
        colorArray[w * 3 + 2] = tmpColor.b;
        alphaArray[w] = op;
        aRotArray[w] = p.rot;
        w++;
      }
      fireInst.mesh.count = w;
      fireInst.mesh.visible = w > 0;
      if (w > 0) {
        fireInst.mesh.instanceMatrix.needsUpdate = true;
        fireInst.mesh.instanceColor.needsUpdate = true;
        alpha.needsUpdate = true;
        aRot.needsUpdate = true;
      }
    }

    // Smoke & ocean spray pool (alpha blended)
    {
      let w = 0;
      const { alpha, alphaArray, aRot, aRotArray, colorArray } = smokeInst.attrs;
      for (let i = 0; i < SMOKE_COUNT; i++) {
        const p = smokeSlots[i];
        if (!p.active || p.age < p.delay) continue;
        const t = Math.min(1, (p.age - p.delay) / Math.max(0.001, p.life));
        let sc;
        let op;
        if (p.kind === 0) {
          // Crisp sunlit white ocean rooster-tail spray
          const easeOut = 1 - (1 - t) * (1 - t);
          sc = p.startScale + (p.endScale - p.startScale) * easeOut;
          tmpColor.copy(colSprayTint);
          op = p.baseAlpha * Math.min(1, t / 0.14) * Math.pow(1 - t, 1.45);
        } else if (p.kind === 1) {
          // Crash dark billowing smoke
          const easeOut = 1 - Math.pow(1 - t, 2.2);
          sc = p.startScale + (p.endScale - p.startScale) * easeOut;
          if (p.hot && t < 0.34) tmpColor.copy(colOrange).lerp(colSmokeHot, t / 0.34);
          else tmpColor.copy(colSmokeDark).lerp(colSmokeMid, t * 0.8);
          op = p.baseAlpha * Math.min(1, t / 0.12) * Math.pow(1 - t, 1.35);
        } else {
          // Sunlit water splash plume
          const easeOut = 1 - Math.pow(1 - t, 1.95);
          sc = p.startScale + (p.endScale - p.startScale) * easeOut;
          tmpColor.copy(colSprayLight);
          op = p.baseAlpha * Math.pow(1 - t, 1.32);
        }
        tmpPos.set(p.x, p.y, p.z);
        tmpScale.set(sc * p.aspectX, sc * p.aspectY, 1);
        tmpMat.compose(tmpPos, identityQuat, tmpScale);
        smokeInst.mesh.setMatrixAt(w, tmpMat);
        colorArray[w * 3] = tmpColor.r;
        colorArray[w * 3 + 1] = tmpColor.g;
        colorArray[w * 3 + 2] = tmpColor.b;
        alphaArray[w] = op;
        aRotArray[w] = p.rot;
        w++;
      }
      smokeInst.mesh.count = w;
      smokeInst.mesh.visible = w > 0;
      if (w > 0) {
        smokeInst.mesh.instanceMatrix.needsUpdate = true;
        smokeInst.mesh.instanceColor.needsUpdate = true;
        alpha.needsUpdate = true;
        aRot.needsUpdate = true;
      }
    }

    // Spark streak pool (additive)
    {
      let w = 0;
      const { alpha, alphaArray, aDir, aDirArray, colorArray } = sparkInst.attrs;
      for (let i = 0; i < SPARK_COUNT; i++) {
        const s = sparkSlots[i];
        if (!s.active) continue;
        const t = Math.min(1, s.age / Math.max(0.001, s.life));
        tmpPos.set(s.x, s.y, s.z);
        tmpScale.set(s.length, s.width, 1);
        tmpMat.compose(tmpPos, identityQuat, tmpScale);
        sparkInst.mesh.setMatrixAt(w, tmpMat);
        aDirArray[w * 3] = s.vx;
        aDirArray[w * 3 + 1] = s.vy;
        aDirArray[w * 3 + 2] = s.vz;
        colorArray[w * 3] = s.r;
        colorArray[w * 3 + 1] = s.g;
        colorArray[w * 3 + 2] = s.b;
        alphaArray[w] = Math.pow(1 - t, 1.2);
        w++;
      }
      sparkInst.mesh.count = w;
      sparkInst.mesh.visible = w > 0;
      if (w > 0) {
        sparkInst.mesh.instanceMatrix.needsUpdate = true;
        sparkInst.mesh.instanceColor.needsUpdate = true;
        alpha.needsUpdate = true;
        aDir.needsUpdate = true;
      }
    }

    // Ring pool (ocean ripples & crash shockwave)
    {
      let w = 0;
      const { alpha, alphaArray, colorArray } = ringInst.attrs;
      for (let i = 0; i < RING_COUNT; i++) {
        const r = ringSlots[i];
        if (!r.active || r.age < 0) continue;
        const t = Math.min(1, r.age / Math.max(0.001, r.life));
        const easeOut = 1 - Math.pow(1 - t, 2.2);
        const sc = r.startScale + (r.endScale - r.startScale) * easeOut;
        tmpPos.set(r.x, r.y, r.z);
        tmpQuat.set(r.qx, r.qy, r.qz, r.qw);
        tmpScale.set(sc, sc, 1);
        tmpMat.compose(tmpPos, tmpQuat, tmpScale);
        ringInst.mesh.setMatrixAt(w, tmpMat);
        colorArray[w * 3] = r.r;
        colorArray[w * 3 + 1] = r.g;
        colorArray[w * 3 + 2] = r.b;
        alphaArray[w] = r.baseAlpha * Math.pow(1 - t, 1.55);
        w++;
      }
      ringInst.mesh.count = w;
      ringInst.mesh.visible = w > 0;
      if (w > 0) {
        ringInst.mesh.instanceMatrix.needsUpdate = true;
        ringInst.mesh.instanceColor.needsUpdate = true;
        alpha.needsUpdate = true;
      }
    }
  }

  function updateFlightEffects(
    dt,
    jetWorldPos,
    trackSample,
    speedRatio,
    bankAbs,
    wallProximity,
    wallSide,
    isPlaying,
    bankSigned = 0
  ) {
    if (jetWorldPos && trackSample) {
      const rate = 18 + speedRatio * 14 + bankAbs * 16;
      sprayAccum += dt * rate;
      const altitude = Math.max(2, jetWorldPos.y - waterY);
      const lowBoost = Math.max(0.65, Math.min(1.55, 17.5 / altitude));

      tmpRight.set(trackSample.rx, 0, trackSample.rz);
      tmpForward.set(trackSample.tx, 0, trackSample.tz);

      const jumpDistSq = hasPrevJet
        ? (jetWorldPos.x - prevJetX) * (jetWorldPos.x - prevJetX) +
          (jetWorldPos.z - prevJetZ) * (jetWorldPos.z - prevJetZ)
        : 0;
      const canInterp = hasPrevJet && jumpDistSq > 1 && jumpDistSq < 1600;

      while (sprayAccum >= 1) {
        sprayAccum -= 1;
        const frac = canInterp ? Math.random() : 1;
        const baseX = canInterp ? prevJetX + (jetWorldPos.x - prevJetX) * frac : jetWorldPos.x;
        const baseZ = canInterp ? prevJetZ + (jetWorldPos.z - prevJetZ) * frac : jetWorldPos.z;
        // Favor the dipped wing when carving hard banks over the waves
        const bankBias = bankSigned * 2.4;
        const sideSpread = randRange(-3.2, 3.2) + bankBias + randRange(-2.2, 2.2) * bankAbs;
        const sx = baseX + tmpRight.x * sideSpread - tmpForward.x * randRange(4.8, 12.0);
        const sz = baseZ + tmpRight.z * sideSpread - tmpForward.z * randRange(4.8, 12.0);
        const sy = waterY + randRange(0.45, 1.35);

        const outVel = Math.sign(sideSpread || 1) * randRange(5.5, 13.5) * (0.72 + bankAbs * 0.95);
        spawnWaterSpray(
          sx,
          sy,
          sz,
          tmpRight.x * outVel - tmpForward.x * randRange(-6, 12),
          randRange(3.8, 9.5) * lowBoost * (1 + bankAbs * 0.35),
          tmpRight.z * outVel - tmpForward.z * randRange(-6, 12),
          randRange(1.7, 3.1) * lowBoost,
          randRange(7.4, 12.6) * lowBoost,
          randRange(0.32, 0.54),
          (0.26 + bankAbs * 0.18 + speedRatio * 0.08) * (isPlaying ? 1.0 : 0.78)
        );
      }

      prevJetX = jetWorldPos.x;
      prevJetY = jetWorldPos.y;
      prevJetZ = jetWorldPos.z;
      hasPrevJet = true;

      if (isPlaying && wallProximity > 0.72) {
        const intensity = (wallProximity - 0.72) / 0.28;
        scrapeAccum += dt * (24 + intensity * 62);
        const side = wallSide || 1;
        const tipOffset = side * wingHalfSpan;
        while (scrapeAccum >= 1) {
          scrapeAccum -= 1;
          const backSpeed = randRange(54, 108);
          const inward = -side * randRange(8, 26);
          spawnWallSparks(
            jetWorldPos.x + tmpRight.x * tipOffset + randRange(-0.45, 0.45),
            jetWorldPos.y + randRange(-0.9, 0.9),
            jetWorldPos.z + tmpRight.z * tipOffset + randRange(-0.45, 0.45),
            tmpRight.x * inward - tmpForward.x * backSpeed,
            randRange(-5, 18),
            tmpRight.z * inward - tmpForward.z * backSpeed,
            randRange(0.2, 0.4)
          );
        }
      }
    }

    stepParticles(dt, false);
    syncPools();
  }

  function updateCrash(simDt) {
    if (!crashActive) return;
    crashElapsed += simDt;

    let anyAlive = stepParticles(simDt, true);

    // Detached real 3D jet parts (skip once off waves with splash plumes + ripples!)
    for (let i = 0; i < activeWreckage.length; i++) {
      const w = activeWreckage[i];
      w.age += simDt;
      if (w.age > 5.0) continue;
      anyAlive = true;

      w.vy += GRAVITY * simDt;
      w.obj.position.x += w.vx * simDt;
      w.obj.position.y += w.vy * simDt;
      w.obj.position.z += w.vz * simDt;
      w.obj.rotation.x += w.rx * simDt;
      w.obj.rotation.y += w.ry * simDt;
      w.obj.rotation.z += w.rz * simDt;

      if (w.age < 2.2 && w.obj.position.y > waterY + 0.6) {
        w.smokeAccum += simDt * 9;
        while (w.smokeAccum >= 1) {
          w.smokeAccum -= 1;
          spawnSmokeParticle({
            isCrash: true,
            priority: 2,
            kind: 1,
            x: w.obj.position.x,
            y: w.obj.position.y,
            z: w.obj.position.z,
            vx: randRange(-2, 2),
            vy: randRange(2, 6),
            vz: randRange(-2, 2),
            startScale: 1.8,
            endScale: 9.0,
            life: randRange(0.85, 1.45),
            baseAlpha: 0.56,
            hot: i % 2 === 0 && w.age < 0.7
          });
        }
      }

      if (w.obj.position.y <= waterY + 0.5) {
        if (!w.bounced) {
          w.bounced = true;
          w.obj.position.y = waterY + 0.55;
          w.vy = Math.max(9.0, Math.abs(w.vy) * 0.42);
          w.vx *= 0.68;
          w.vz *= 0.68;
          w.rx *= 0.62;
          w.ry *= 0.62;
          w.rz *= 0.62;
          triggerWaterSplash(w.obj.position.x, w.obj.position.z, 1.05, w.vx, w.vz, true);
        } else {
          w.obj.position.y = waterY + 0.25;
          w.vy = 0;
          w.vx *= Math.exp(-3.5 * simDt);
          w.vz *= Math.exp(-3.5 * simDt);
          w.rx *= Math.exp(-4.0 * simDt);
          w.ry *= Math.exp(-4.0 * simDt);
          w.rz *= Math.exp(-4.0 * simDt);
        }
      }
    }

    // Metallic instanced shrapnel shards (1 draw call)
    let dw = 0;
    for (let i = 0; i < DEBRIS_COUNT; i++) {
      const d = debrisSlots[i];
      if (!d.active) continue;
      d.age += simDt;
      if (d.age >= d.life) {
        d.active = false;
        continue;
      }
      anyAlive = true;
      d.vy += GRAVITY * simDt;
      d.x += d.vx * simDt;
      d.y += d.vy * simDt;
      d.z += d.vz * simDt;

      if (d.y <= waterY + 0.4) {
        if (!d.bounced) {
          d.bounced = true;
          d.y = waterY + 0.42;
          d.vy = Math.max(4.0, Math.abs(d.vy) * 0.34);
          d.vx *= 0.62;
          d.vz *= 0.62;
          if (i % 6 === 0) {
            triggerWaterSplash(d.x, d.z, 0.58, d.vx, d.vz, true);
          }
        } else {
          d.y = waterY + 0.2;
          d.vy = 0;
          d.vx *= Math.exp(-3.0 * simDt);
          d.vz *= Math.exp(-3.0 * simDt);
        }
      }

      d.ax += d.rx * simDt;
      d.ay += d.ry * simDt;
      d.az += d.rz * simDt;
      const t = d.age / d.life;
      const sc = t > 0.74 ? d.scale * (1 - (t - 0.74) / 0.26) : d.scale;
      tmpPos.set(d.x, d.y, d.z);
      tmpEuler.set(d.ax, d.ay, d.az);
      tmpQuat.setFromEuler(tmpEuler);
      tmpScale.setScalar(sc);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      debrisMesh.setMatrixAt(dw, tmpMat);
      dw++;
    }
    debrisMesh.count = dw;
    debrisMesh.visible = dw > 0;
    if (dw > 0) debrisMesh.instanceMatrix.needsUpdate = true;

    syncPools();
    if (!anyAlive) crashActive = false;
  }

  function update(dt, ...rest) {
    if (rest.length > 0) {
      updateFlightEffects(dt, ...rest);
      return;
    }
    if (crashActive) {
      updateCrash(dt);
    }
    stepParticles(dt, false);
    syncPools();
  }

  function getImpactCenter(out) {
    if (out) return out.set(impactX, impactY, impactZ);
    return { x: impactX, y: impactY, z: impactZ };
  }

  function reset() {
    crashActive = false;
    crashElapsed = 0;
    sprayAccum = 0;
    scrapeAccum = 0;
    hasPrevJet = false;
    crashGroup.visible = false;
    clearWreckage();

    flashLightLife = 0;
    flashLight.intensity = 0;
    flashLight.visible = false;

    for (let i = 0; i < FIRE_COUNT; i++) fireSlots[i].active = false;
    for (let i = 0; i < SMOKE_COUNT; i++) smokeSlots[i].active = false;
    for (let i = 0; i < SPARK_COUNT; i++) sparkSlots[i].active = false;
    for (let i = 0; i < RING_COUNT; i++) ringSlots[i].active = false;
    for (let i = 0; i < DEBRIS_COUNT; i++) debrisSlots[i].active = false;

    fireInst.mesh.count = 0;
    fireInst.mesh.visible = false;
    smokeInst.mesh.count = 0;
    smokeInst.mesh.visible = false;
    sparkInst.mesh.count = 0;
    sparkInst.mesh.visible = false;
    ringInst.mesh.count = 0;
    ringInst.mesh.visible = false;
    debrisMesh.count = 0;
    debrisMesh.visible = false;
  }

  function dispose() {
    reset();
    scene.remove(group);
    scene.remove(crashGroup);
    scene.remove(flashLight);

    fireGeo.dispose();
    fireMat.dispose();
    smokeGeo.dispose();
    smokeMat.dispose();
    sparkGeo.dispose();
    sparkMat.dispose();
    ringGeo.dispose();
    ringMat.dispose();
    shardGeo.dispose();
    shardMat.dispose();

    if (ownsSoftTex) softTex.dispose();
    if (ownsRingTex) ringTex.dispose();
    if (ownsSparkTex && sparkTex !== softTex) sparkTex.dispose();
  }

  return {
    update,
    updateFlightEffects,
    spawnWaterSpray,
    spawnWallSparks,
    triggerCrash,
    updateCrash,
    triggerWaterSplash,
    setAtmosphereTint,
    getImpactCenter,
    reset,
    dispose
  };
}
