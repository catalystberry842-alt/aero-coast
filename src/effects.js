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
  grad.addColorStop(0.28, 'rgba(255, 246, 232, 0.9)');
  grad.addColorStop(0.62, 'rgba(255, 226, 192, 0.32)');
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
  grad.addColorStop(0, 'rgba(255, 160, 40, 0)');
  grad.addColorStop(0.55, 'rgba(255, 220, 120, 0.85)');
  grad.addColorStop(0.88, 'rgba(255, 255, 235, 1)');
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

// --- Native WebGL InstancedMesh Billboard & Streak Shaders (4 draw calls total) ---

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

const PARTICLE_ADDITIVE_FRAG = /* glsl */ `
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

const PARTICLE_ALPHA_FRAG = /* glsl */ `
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
 * Ultra-fast native WebGL effects engine using 4 pre-allocated InstancedMesh pools:
 * - firePool  (80 additive billboards: fireballs, explosion cores, crash flashes)
 * - smokePool (120 alpha billboards: billowing smoke, missile puffs, ocean spray, splashes)
 * - sparkPool (80 additive velocity-aligned streaks: wall scrapes, explosion & crash embers)
 * - ringPool  (12 rings: ocean splash ripples & crash shockwave ring)
 * Plus detached 3D jet wreckage during slow-mo crash, 1 instanced shard pool (crash only),
 * and 1 shared transient explosion PointLight (only visible while an explosion is active).
 */
export function createEffects(THREE, scene, textures, config) {
  const waterY = config?.WORLD?.WATER_Y ?? WORLD.WATER_Y ?? 0;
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

  // Textures (use provided procedural textures with safe canvas fallbacks)
  const ownsSoftTex = !textures || !textures.softParticle;
  const ownsSmokeTex = !textures || (!textures.smokeCottonTex && !textures.softParticle);
  const ownsRingTex = !textures || !textures.glowRing;
  const ownsSparkTex = !textures || (!textures.sparkStreak && !textures.softParticle);

  const softTex = ownsSoftTex ? createFallbackSoftTexture(THREE) : textures.softParticle;
  const smokeTex = textures?.smokeCottonTex || softTex;
  const ringTex = ownsRingTex ? createFallbackRingTexture(THREE) : textures.glowRing;
  const sparkTex = textures?.sparkStreak || (ownsSparkTex ? createFallbackSparkTexture(THREE) : softTex);

  // Pre-allocated color ramp constants (zero GC in loop)
  const colWhiteHot = new THREE.Color(0xfffbe8);
  const colGold = new THREE.Color(0xffd066);
  const colOrange = new THREE.Color(0xff6b1a);
  const colCrimson = new THREE.Color(0xb82210);
  const colFlashHalo = new THREE.Color(0xff8c28);
  const colShockWarm = new THREE.Color(0xffd088);
  const colSmokeHot = new THREE.Color(0x3a241d);
  const colSmokeDark = new THREE.Color(0x23262b);
  const colSmokeMid = new THREE.Color(0x5a626b);
  const colEnemyDark = new THREE.Color(0x28303b);
  const colEnemyWarm = new THREE.Color(0x6e4230);
  const colMissileWarm = new THREE.Color(0xfff5db);
  const colMissileWhite = new THREE.Color(0xffffff);
  const colMissileCool = new THREE.Color(0xdbeafa);
  const colSprayLight = new THREE.Color(0xf2faff);
  const colSprayTint = new THREE.Color(0xe6f6ff);
  const colRingWater = new THREE.Color(0xf2fbff);
  const colSparkWhite = new THREE.Color(0xfff8dc);
  const colSparkGold = new THREE.Color(0xffc23d);
  const colSparkOrange = new THREE.Color(0xff6d24);
  const tmpColor = new THREE.Color();

  // Shared scratch math objects
  const tmpMat = new THREE.Matrix4();
  const tmpPos = new THREE.Vector3();
  const tmpScale = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpEuler = new THREE.Euler();
  const tmpRight = new THREE.Vector3();
  const tmpForward = new THREE.Vector3();
  const identityQuat = new THREE.Quaternion();
  const horizQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI * 0.5, 0, 0));

  function makeInstancedPool(geometry, material, maxCount, name, extraAttrs = {}) {
    const mesh = new THREE.InstancedMesh(geometry, material, maxCount);
    mesh.name = name;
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
  // 1. FIRE POOL (80 additive billboards)
  // =========================================================================
  const FIRE_COUNT = 80;
  const fireGeo = new THREE.PlaneGeometry(1, 1);
  const fireMat = new THREE.ShaderMaterial({
    uniforms: { uMap: { value: softTex } },
    vertexShader: BILLBOARD_VERT,
    fragmentShader: PARTICLE_ADDITIVE_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  const fireInst = makeInstancedPool(fireGeo, fireMat, FIRE_COUNT, 'fx_fire_pool', { aRot: 1 });
  const fireSlots = Array.from({ length: FIRE_COUNT }, () => ({
    active: false,
    isCrash: false,
    priority: 0, // 0 normal, 1 explosion, 2 flash core/halo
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
    endScale: 12,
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
    p.isCrash = Boolean(opts.isCrash);
    p.priority = opts.priority ?? 1;
    p.kind = opts.kind ?? 0;
    p.age = 0;
    p.delay = opts.delay ?? 0;
    p.life = opts.life ?? 0.7;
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
  // 2. SMOKE POOL (120 alpha-blended billboards: smoke, spray, missiles, splashes)
  // =========================================================================
  const SMOKE_COUNT = 120;
  const smokeGeo = new THREE.PlaneGeometry(1, 1);
  const smokeMat = new THREE.ShaderMaterial({
    uniforms: { uMap: { value: smokeTex } },
    vertexShader: BILLBOARD_VERT,
    fragmentShader: PARTICLE_ALPHA_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending
  });
  const smokeInst = makeInstancedPool(smokeGeo, smokeMat, SMOKE_COUNT, 'fx_smoke_pool', { aRot: 1 });
  // kind: 0 spray, 1 missile, 2 enemySmoke, 3 crashSmoke, 4 splash
  const smokeSlots = Array.from({ length: SMOKE_COUNT }, () => ({
    active: false,
    isCrash: false,
    priority: 0, // 0 spray, 1 missile, 2 enemy/crash smoke & splash
    kind: 0,
    age: 0,
    delay: 0,
    life: 0.8,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    startScale: 2,
    endScale: 8,
    aspectX: 1,
    aspectY: 1,
    drag: 1.4,
    buoyancy: 0,
    gravityScale: 0,
    baseAlpha: 0.7,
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
    p.baseAlpha = opts.baseAlpha ?? 0.72;
    p.hot = Boolean(opts.hot);
    p.rot = opts.rot ?? Math.random() * Math.PI * 2;
    p.rotSpeed = opts.rotSpeed ?? randRange(-0.9, 0.9);
  }

  // =========================================================================
  // 3. SPARK POOL (80 additive camera-facing velocity-aligned streaks)
  // =========================================================================
  const SPARK_COUNT = 80;
  const sparkGeo = new THREE.PlaneGeometry(1, 1);
  const sparkMat = new THREE.ShaderMaterial({
    uniforms: { uMap: { value: sparkTex } },
    vertexShader: STREAK_VERT,
    fragmentShader: PARTICLE_ADDITIVE_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide
  });
  const sparkInst = makeInstancedPool(sparkGeo, sparkMat, SPARK_COUNT, 'fx_spark_pool', { aDir: 3 });
  const sparkSlots = Array.from({ length: SPARK_COUNT }, () => ({
    active: false,
    isCrash: false,
    priority: 0,
    age: 0,
    life: 0.4,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    length: 2.5,
    width: 0.45,
    gravityScale: 0.65,
    bounceWater: false,
    r: 1,
    g: 0.82,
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
    s.life = opts.life ?? 0.4;
    s.x = opts.x;
    s.y = opts.y;
    s.z = opts.z;
    s.vx = opts.vx;
    s.vy = opts.vy;
    s.vz = opts.vz;
    s.length = opts.length ?? 2.8;
    s.width = opts.width ?? 0.45;
    s.gravityScale = opts.gravityScale ?? 0.7;
    s.bounceWater = Boolean(opts.bounceWater);
    const col = opts.color ?? colSparkGold;
    s.r = col.r;
    s.g = col.g;
    s.b = col.b;
  }

  // =========================================================================
  // 4. RING POOL (12 horizontal ocean ripples & crash shockwave ring)
  // =========================================================================
  const RING_COUNT = 12;
  const ringGeo = new THREE.PlaneGeometry(2, 2);
  const ringMat = new THREE.ShaderMaterial({
    uniforms: { uMap: { value: ringTex } },
    vertexShader: RING_VERT,
    fragmentShader: PARTICLE_ALPHA_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide
  });
  const ringInst = makeInstancedPool(ringGeo, ringMat, RING_COUNT, 'fx_ring_pool');
  const ringSlots = Array.from({ length: RING_COUNT }, () => ({
    active: false,
    isCrash: false,
    age: 0,
    life: 1.3,
    x: 0,
    y: 0.7,
    z: 0,
    startScale: 2.5,
    endScale: 24,
    baseAlpha: 0.8,
    r: 0.95,
    g: 0.98,
    b: 1.0,
    useCustomQuat: false,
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
    r.isCrash = Boolean(opts.isCrash);
    r.age = opts.age ?? 0;
    r.life = opts.life ?? 1.3;
    r.x = opts.x;
    r.y = opts.y;
    r.z = opts.z;
    r.startScale = opts.startScale ?? 2.5;
    r.endScale = opts.endScale ?? 24;
    r.baseAlpha = opts.baseAlpha ?? 0.78;
    const col = opts.color ?? colRingWater;
    r.r = col.r;
    r.g = col.g;
    r.b = col.b;
    if (opts.quat) {
      r.useCustomQuat = true;
      r.qx = opts.quat.x;
      r.qy = opts.quat.y;
      r.qz = opts.quat.z;
      r.qw = opts.quat.w;
    } else {
      r.useCustomQuat = false;
      r.qx = horizQuat.x;
      r.qy = horizQuat.y;
      r.qz = horizQuat.z;
      r.qw = horizQuat.w;
    }
  }

  // =========================================================================
  // 5. SINGLE TRANSIENT EXPLOSION POINT LIGHT (shared for combat & crash!)
  // =========================================================================
  const flashLight = new THREE.PointLight(0xff9c38, 0, 240, 1.45);
  flashLight.visible = false;
  scene.add(flashLight);
  let flashLightLife = 0;
  let flashLightDuration = 0.4;
  let flashLightPeak = 0;
  let flashLightIsCrash = false;

  // =========================================================================
  // 6. CRASH ONLY: INSTANCED SHARDS (1 draw call) + REAL DETACHED JET PARTS
  // =========================================================================
  const DEBRIS_COUNT = 24;
  const shardGeo = createShardGeometry(THREE, 1.35, 0.22, 1.55);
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
    new THREE.Color(0xe8edf2),
    new THREE.Color(0x35404d),
    new THREE.Color(0xf05028)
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
  let impactY = 12;
  let impactZ = 0;

  // --- Emission helpers ---
  function setAtmosphereTint(hexColor) {
    colSprayTint.set(hexColor).lerp(colSprayLight, 0.58);
  }

  function clearWreckage() {
    for (let i = 0; i < activeWreckage.length; i++) {
      wreckageGroup.remove(activeWreckage[i].obj);
    }
    activeWreckage.length = 0;
  }

  function spawnWaterSpray(x, y, z, vx, vy, vz, startScale = 1.8, endScale = 8.0, life = 0.45, alpha = 0.28) {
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
      aspectX: 1.18,
      aspectY: 0.72,
      life,
      drag: 1.4,
      gravityScale: 0.16,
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
      length: randRange(1.8, 3.6),
      width: 0.42,
      gravityScale: 0.45,
      color: Math.random() < 0.35 ? colSparkWhite : colSparkGold
    });
  }

  function spawnMissileSmokePuff(x, y, z, scale = 1.0) {
    const sc = Math.min(1.45, Math.max(0.4, Number(scale) || 1.0));
    spawnSmokeParticle({
      isCrash: false,
      priority: 1,
      kind: 1,
      x: x + randRange(-0.18, 0.18) * sc,
      y: y + randRange(-0.16, 0.16) * sc,
      z: z + randRange(-0.18, 0.18) * sc,
      vx: randRange(-0.7, 0.7) * sc,
      vy: randRange(0.5, 1.5) * sc,
      vz: randRange(-0.7, 0.7) * sc,
      startScale: randRange(1.4, 2.0) * sc,
      endScale: randRange(3.6, 5.4) * sc,
      life: randRange(0.44, 0.68),
      drag: 1.1,
      baseAlpha: randRange(0.72, 0.86)
    });
  }

  function triggerWaterSplash(x, z, scale = 1.0, carryVx = 0, carryVz = 0, isCrash = true) {
    if (isCrash) crashGroup.visible = true;
    const count = Math.min(14, Math.max(6, Math.round(10 * scale)));
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + randRange(-0.22, 0.22);
      const radialSpeed = randRange(4.0, 14.0) * scale;
      spawnSmokeParticle({
        isCrash,
        priority: 2,
        kind: 4,
        x: x + randRange(-1.2, 1.2) * scale,
        y: waterY + randRange(0.4, 1.3),
        z: z + randRange(-1.2, 1.2) * scale,
        vx: Math.cos(angle) * radialSpeed + carryVx * 0.25,
        vy: randRange(13, 30) * scale * (i < 3 ? 1.25 : 0.92),
        vz: Math.sin(angle) * radialSpeed + carryVz * 0.25,
        startScale: randRange(2.2, 4.0) * scale,
        endScale: randRange(9.0, 15.5) * scale,
        aspectX: 0.95,
        aspectY: 1.28,
        life: randRange(0.72, 1.32) * Math.max(0.75, Math.min(1.2, scale)),
        drag: 1.2,
        gravityScale: randRange(0.58, 0.92),
        baseAlpha: randRange(0.68, 0.88)
      });
    }

    for (let r = 0; r < 2; r++) {
      spawnRingParticle({
        isCrash,
        age: -r * 0.08,
        life: 1.15 + r * 0.42,
        x,
        y: waterY + 0.72 + r * 0.1,
        z,
        startScale: (2.4 + r * 1.6) * scale,
        endScale: (22 + r * 12) * scale,
        baseAlpha: r === 0 ? 0.68 : 0.46,
        color: colRingWater
      });
    }
  }

  function spawnEnemyExplosion(x, y, z, isBig = false) {
    const scale = isBig ? (y < 24 ? 1.85 : 1.35) : 0.78;
    const isNearWater = y < 26;

    // Shared transient PointLight flash (never overrides active crash light)
    if (!flashLightIsCrash || flashLightLife <= 0) {
      flashLight.position.set(x, Math.max(waterY + 4, y + 3), z);
      flashLightPeak = isBig ? 95 : 42;
      flashLightDuration = isBig ? 0.52 : 0.24;
      flashLightLife = flashLightDuration;
      flashLightIsCrash = false;
      flashLight.color.setHex(0xffa440);
      flashLight.intensity = flashLightPeak;
      flashLight.visible = true;
    }

    // Core molten orange-yellow-white fireballs
    const fireCount = isBig ? 12 : 5;
    for (let i = 0; i < fireCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const elev = randRange(-0.2, 1.1);
      const spd = randRange(8, isBig ? 36 : 20) * scale;
      spawnFireParticle({
        isCrash: false,
        priority: 1,
        kind: 0,
        delay: i < 2 ? 0 : randRange(0, isBig ? 0.14 : 0.05),
        life: randRange(0.42, isBig ? 0.9 : 0.46),
        x: x + randRange(-2.5, 2.5) * scale,
        y: y + randRange(-1.2, 2.2) * scale,
        z: z + randRange(-2.5, 2.5) * scale,
        vx: Math.cos(theta) * spd,
        vy: Math.sin(elev) * spd * 0.85 + (isBig ? 10 : 4),
        vz: Math.sin(theta) * spd,
        startScale: randRange(5.5, 9.8) * scale,
        endScale: randRange(18, isBig ? 34 : 18) * scale,
        buoyancy: randRange(8, 20),
        drag: randRange(1.8, 2.8)
      });
    }

    // Billowing dark smoke behind fire
    const smokeCount = isBig ? 10 : 3;
    for (let i = 0; i < smokeCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const spd = randRange(4, isBig ? 24 : 12) * scale;
      spawnSmokeParticle({
        isCrash: false,
        priority: 2,
        kind: 2,
        delay: randRange(0.02, isBig ? 0.22 : 0.08),
        life: randRange(0.95, isBig ? 2.1 : 1.05),
        x: x + randRange(-3.0, 3.0) * scale,
        y: y + randRange(0, 3.5) * scale,
        z: z + randRange(-3.0, 3.0) * scale,
        vx: Math.cos(theta) * spd,
        vy: randRange(10, isBig ? 28 : 16) * (0.65 + scale * 0.2),
        vz: Math.sin(theta) * spd,
        startScale: randRange(5.5, 10.5) * scale,
        endScale: randRange(20, isBig ? 42 : 20) * scale,
        buoyancy: randRange(8, 16),
        drag: randRange(1.1, 1.8),
        baseAlpha: randRange(0.62, 0.84),
        hot: i % 2 === 0
      });
    }

    // Radiating gold/amber sparks
    const sparkCount = isBig ? 18 : 8;
    for (let i = 0; i < sparkCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = randRange(-0.25, 1.15);
      const spd = randRange(36, isBig ? 120 : 75) * (0.75 + scale * 0.25);
      spawnSparkParticle({
        isCrash: false,
        priority: 1,
        life: randRange(0.28, isBig ? 0.68 : 0.36),
        x,
        y,
        z,
        vx: Math.cos(theta) * Math.cos(phi) * spd,
        vy: Math.sin(phi) * spd + (isBig ? 18 : 8),
        vz: Math.sin(theta) * Math.cos(phi) * spd,
        length: randRange(3.2, isBig ? 9.5 : 4.8),
        width: randRange(0.55, isBig ? 1.15 : 0.72),
        gravityScale: 0.88,
        color: i % 3 === 0 ? colSparkWhite : i % 2 === 0 ? colSparkGold : colSparkOrange
      });
    }

    // Ocean splash plumes & expanding rings for ship blasts
    if (isBig && isNearWater) {
      const splashCount = 10;
      for (let i = 0; i < splashCount; i++) {
        const ang = (i / splashCount) * Math.PI * 2 + randRange(-0.18, 0.18);
        const radSpd = randRange(12, 34);
        spawnSmokeParticle({
          isCrash: false,
          priority: 2,
          kind: 4,
          life: randRange(0.85, 1.45),
          x: x + Math.cos(ang) * randRange(4, 14),
          y: waterY + 1.5,
          z: z + Math.sin(ang) * randRange(4, 14),
          vx: Math.cos(ang) * radSpd,
          vy: randRange(24, 56) * (i % 3 === 0 ? 1.25 : 0.9),
          vz: Math.sin(ang) * radSpd,
          startScale: randRange(7, 12),
          endScale: randRange(22, 38),
          aspectX: 0.95,
          aspectY: 1.32,
          drag: 1.1,
          gravityScale: 1.1,
          baseAlpha: randRange(0.75, 0.92)
        });
      }

      for (let r = 0; r < 2; r++) {
        spawnRingParticle({
          isCrash: false,
          age: -r * 0.12,
          life: 1.25 + r * 0.4,
          x,
          y: waterY + 1.2 + r * 0.15,
          z,
          startScale: 12 + r * 6,
          endScale: 76 + r * 30,
          baseAlpha: r === 0 ? 0.82 : 0.56,
          color: colRingWater
        });
      }
    }
  }

  function triggerCrash(pos, vel, hitNormal, wreckageParts = []) {
    clearWreckage();

    crashGroup.visible = true;
    crashActive = true;
    crashElapsed = 0;

    const x = pos?.x ?? 0;
    const y = pos?.y ?? 13;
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

    // Compact bright flash core & warm amber halo inside firePool
    spawnFireParticle({
      isCrash: true,
      priority: 2,
      kind: 1,
      x: x + nx * 0.8,
      y: y + 0.5,
      z: z + nz * 0.8,
      startScale: 3.8,
      endScale: 14.5,
      life: 0.14,
      baseAlpha: 0.82,
      rotSpeed: 0
    });
    spawnFireParticle({
      isCrash: true,
      priority: 2,
      kind: 2,
      x: x + nx * 0.8,
      y: y + 0.5,
      z: z + nz * 0.8,
      startScale: 11.0,
      endScale: 36.0,
      life: 0.34,
      baseAlpha: 0.94,
      rotSpeed: 0
    });

    // Subtle expanding shockwave ring (tilted perpendicular to impact velocity)
    const dir = new THREE.Vector3(-carryVx, -carryVy, -carryVz);
    if (dir.lengthSq() < 0.001) dir.set(0, 0, 1);
    dir.normalize();
    const airQuat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
    spawnRingParticle({
      isCrash: true,
      life: 0.45,
      x: x + nx * 1.2,
      y,
      z: z + nz * 1.2,
      startScale: 2.2,
      endScale: 32,
      baseAlpha: 0.38,
      color: colShockWarm,
      quat: airQuat
    });
    spawnRingParticle({
      isCrash: true,
      life: 0.72,
      x,
      y: waterY + 0.78,
      z,
      startScale: 3.5,
      endScale: 48,
      baseAlpha: 0.65,
      color: colRingWater
    });

    // Pulsing warm explosion PointLight
    flashLight.position.set(x + nx * 2.5, y + 2.2, z + nz * 2.5);
    flashLight.color.setHex(0xff9238);
    flashLightPeak = 155;
    flashLightDuration = 1.05;
    flashLightLife = flashLightDuration;
    flashLightIsCrash = true;
    flashLight.intensity = flashLightPeak;
    flashLight.visible = true;

    // Initial ocean blast plume underneath low-altitude impact
    triggerWaterSplash(x + carryVx * 0.14, z + carryVz * 0.14, 1.35, carryVx * 0.6, carryVz * 0.6, true);

    // Rich blazing orange-yellow-red fireball billows
    for (let i = 0; i < 32; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(randRange(-0.75, 0.98));
      const isCore = i < 8;
      const speed = isCore ? randRange(3, 14) : randRange(12, 44);
      spawnFireParticle({
        isCrash: true,
        priority: 2,
        kind: 0,
        delay: isCore ? 0 : randRange(0, 0.12),
        life: isCore ? randRange(0.65, 0.96) : randRange(0.58, 1.15),
        x: x + randRange(-2.2, 2.2),
        y: y + randRange(-1.4, 1.6),
        z: z + randRange(-2.2, 2.2),
        vx: Math.sin(phi) * Math.cos(theta) * speed + nx * randRange(4, 18) + carryVx * 0.45,
        vy: Math.abs(Math.cos(phi)) * speed * 0.95 + randRange(5, 16),
        vz: Math.sin(phi) * Math.sin(theta) * speed * 0.85 + nz * randRange(4, 18) + carryVz * 0.45,
        startScale: isCore ? randRange(6.2, 9.8) : randRange(3.4, 6.2),
        endScale: isCore ? randRange(21, 30) : randRange(12.5, 22.0),
        drag: randRange(1.7, 2.9),
        buoyancy: randRange(4.8, 10.5)
      });
    }

    // Thick billowing dark smoke columns
    for (let i = 0; i < 26; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(randRange(-0.55, 0.98));
      const speed = randRange(7, 28);
      spawnSmokeParticle({
        isCrash: true,
        priority: 2,
        kind: 3,
        delay: randRange(0.04, 0.32),
        life: randRange(1.5, 2.8),
        x: x + randRange(-2.4, 2.4),
        y: y + randRange(-1.0, 2.0),
        z: z + randRange(-2.4, 2.4),
        vx: Math.sin(phi) * Math.cos(theta) * speed + nx * randRange(3, 14) + carryVx * 0.36,
        vy: Math.abs(Math.cos(phi)) * speed * 0.95 + randRange(5, 14),
        vz: Math.sin(phi) * Math.sin(theta) * speed + nz * randRange(3, 14) + carryVz * 0.36,
        startScale: randRange(3.2, 5.2),
        endScale: randRange(13, 24),
        drag: randRange(1.0, 1.8),
        buoyancy: randRange(3.5, 8.0),
        baseAlpha: randRange(0.58, 0.85),
        hot: i % 3 === 0
      });
    }

    // High-velocity glowing spark/ember streaks
    for (let i = 0; i < 56; i++) {
      const theta = Math.random() * Math.PI * 2;
      const elev = randRange(-0.28, 0.92);
      const speed = randRange(28, 86);
      const c = Math.cos(elev);
      spawnSparkParticle({
        isCrash: true,
        priority: 2,
        life: randRange(0.38, 1.15),
        x: x + randRange(-1.2, 1.2),
        y: y + randRange(-0.8, 0.8),
        z: z + randRange(-1.2, 1.2),
        vx: Math.cos(theta) * c * speed + nx * randRange(10, 32) + carryVx * 0.4,
        vy: Math.sin(elev) * speed + randRange(6, 20),
        vz: Math.sin(theta) * c * speed + nz * randRange(10, 32) + carryVz * 0.4,
        length: randRange(2.4, 5.8),
        width: randRange(0.42, 0.85),
        gravityScale: 0.72,
        bounceWater: true,
        color: i % 4 === 0 ? colSparkWhite : i % 2 === 0 ? colSparkGold : colSparkOrange
      });
    }

    // Detached real 3D jet wreckage parts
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

    // Metallic instanced shrapnel shards (1 draw call, visible only during crash)
    for (let i = 0; i < DEBRIS_COUNT; i++) {
      const d = debrisSlots[i];
      const theta = Math.random() * Math.PI * 2;
      const speed = randRange(16, 46);
      d.active = true;
      d.age = 0;
      d.life = randRange(2.2, 3.4);
      d.x = x + randRange(-1.8, 1.8);
      d.y = y + randRange(-0.8, 0.8);
      d.z = z + randRange(-1.8, 1.8);
      d.vx = Math.cos(theta) * speed + nx * randRange(8, 22) + carryVx * 0.65;
      d.vy = randRange(8, 30);
      d.vz = Math.sin(theta) * speed + nz * randRange(8, 22) + carryVz * 0.65;
      d.rx = randRange(-14, 14);
      d.ry = randRange(-14, 14);
      d.rz = randRange(-14, 14);
      d.ax = Math.random() * Math.PI;
      d.ay = Math.random() * Math.PI;
      d.az = Math.random() * Math.PI;
      d.scale = randRange(0.5, 1.35);
      d.bounced = false;
    }

    syncPools();
  }

  // --- Particle simulation steppers ---
  function stepParticles(dt, filterCrash) {
    let anyAlive = false;

    // 1. Fire
    for (let i = 0; i < FIRE_COUNT; i++) {
      const p = fireSlots[i];
      if (!p.active || p.isCrash !== filterCrash) continue;
      p.age += dt;
      if (p.age < p.delay) {
        anyAlive = true;
        continue;
      }
      const elapsed = p.age - p.delay;
      if (elapsed >= p.life) {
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

    // 2. Smoke / spray / missiles / splashes
    for (let i = 0; i < SMOKE_COUNT; i++) {
      const p = smokeSlots[i];
      if (!p.active || p.isCrash !== filterCrash) continue;
      p.age += dt;
      if (p.age < p.delay) {
        anyAlive = true;
        continue;
      }
      const elapsed = p.age - p.delay;
      if (elapsed >= p.life) {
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
      const minY = p.kind === 0 ? waterY + 0.35 : p.kind === 4 ? waterY + 0.3 : waterY + 0.6;
      p.y = Math.max(minY, p.y + p.vy * dt);
      p.z += p.vz * dt;
      p.rot += p.rotSpeed * dt;
    }

    // 3. Sparks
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

    // 4. Rings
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

    // Shared transient light
    if (flashLightLife > 0 && flashLightIsCrash === filterCrash) {
      flashLightLife -= dt;
      if (flashLightLife <= 0) {
        flashLightLife = 0;
        flashLight.intensity = 0;
        flashLight.visible = false;
        flashLightIsCrash = false;
      } else {
        const t = 1 - flashLightLife / Math.max(0.01, flashLightDuration);
        if (flashLightIsCrash) {
          const flicker = 0.85 + 0.15 * Math.sin(crashElapsed * 58) + 0.1 * Math.cos(crashElapsed * 39);
          flashLight.intensity = flashLightPeak * Math.pow(1 - t, 1.9) * flicker;
        } else {
          flashLight.intensity = flashLightPeak * Math.min(1, flashLightLife / 0.25);
        }
        anyAlive = true;
      }
    }

    return anyAlive;
  }

  // Pack active slots into GPU InstancedMesh attributes (0 draw calls when empty!)
  function syncPools() {
    // --- Fire pool ---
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
          else if (t < 0.5) tmpColor.copy(colGold).lerp(colOrange, (t - 0.18) / 0.32);
          else tmpColor.copy(colOrange).lerp(colCrimson, (t - 0.5) / 0.5);
          op = (t < 0.1 ? t / 0.1 : Math.pow(1 - (t - 0.1) / 0.9, 1.4)) * p.baseAlpha;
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

    // --- Smoke pool ---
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
          // Ocean rooster-tail spray
          const easeOut = 1 - (1 - t) * (1 - t);
          sc = p.startScale + (p.endScale - p.startScale) * easeOut;
          tmpColor.copy(colSprayTint);
          op = p.baseAlpha * Math.min(1, t / 0.14) * Math.pow(1 - t, 1.5);
        } else if (p.kind === 1) {
          // Missile smoke ribbon puff
          const easeOut = 1 - Math.pow(1 - t, 2.1);
          sc = p.startScale + (p.endScale - p.startScale) * easeOut;
          if (t < 0.14) tmpColor.copy(colMissileWarm).lerp(colMissileWhite, t / 0.14);
          else tmpColor.copy(colMissileWhite).lerp(colMissileCool, Math.min(1, (t - 0.14) * 0.72));
          op = p.baseAlpha * Math.min(1, t / 0.06) * Math.pow(1 - t, 1.35);
        } else if (p.kind === 2) {
          // Enemy explosion dark billowing smoke
          const easeOut = 1 - Math.pow(1 - t, 1.9);
          sc = p.startScale + (p.endScale - p.startScale) * easeOut;
          if (t < 0.25) tmpColor.copy(colEnemyWarm).lerp(colEnemyDark, t / 0.25);
          else tmpColor.copy(colEnemyDark).lerp(colSmokeMid, (t - 0.25) * 0.65);
          op = p.baseAlpha * Math.min(1, t / 0.12) * Math.pow(1 - t, 1.25);
        } else if (p.kind === 3) {
          // Crash dark billowing smoke
          const easeOut = 1 - Math.pow(1 - t, 2.2);
          sc = p.startScale + (p.endScale - p.startScale) * easeOut;
          if (p.hot && t < 0.32) tmpColor.copy(colOrange).lerp(colSmokeHot, t / 0.32);
          else tmpColor.copy(colSmokeDark).lerp(colSmokeMid, t * 0.82);
          op = p.baseAlpha * Math.min(1, t / 0.12) * Math.pow(1 - t, 1.35);
        } else {
          // Water splash plume
          const easeOut = 1 - Math.pow(1 - t, 1.95);
          sc = p.startScale + (p.endScale - p.startScale) * easeOut;
          tmpColor.copy(colSprayLight);
          op = p.baseAlpha * Math.pow(1 - t, 1.35);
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

    // --- Spark pool ---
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

    // --- Ring pool ---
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
    isPlaying
  ) {
    // Low-altitude ocean rooster-tail spray & wingtip wall-scrape sparks
    if (jetWorldPos && trackSample) {
      const rate = 15 + speedRatio * 14 + bankAbs * 12;
      sprayAccum += dt * rate;
      const altitude = Math.max(2, jetWorldPos.y - waterY);
      const lowBoost = Math.max(0.55, Math.min(1.4, 16 / altitude));

      tmpRight.set(trackSample.rx, 0, trackSample.rz);
      tmpForward.set(trackSample.tx, 0, trackSample.tz);

      while (sprayAccum >= 1) {
        sprayAccum -= 1;
        const sideSpread = randRange(-2.6, 2.6) + randRange(-2.4, 2.4) * bankAbs;
        const sx = jetWorldPos.x + tmpRight.x * sideSpread - tmpForward.x * randRange(4.0, 9.0);
        const sz = jetWorldPos.z + tmpRight.z * sideSpread - tmpForward.z * randRange(4.0, 9.0);
        const sy = waterY + randRange(0.45, 1.3);

        const outVel = Math.sign(sideSpread || 1) * randRange(4.5, 11.5) * (0.65 + bankAbs * 0.85);
        spawnWaterSpray(
          sx,
          sy,
          sz,
          tmpRight.x * outVel - tmpForward.x * randRange(-8, 12),
          randRange(3.2, 8.2) * lowBoost,
          tmpRight.z * outVel - tmpForward.z * randRange(-8, 12),
          randRange(1.5, 2.8) * lowBoost,
          randRange(6.5, 10.8) * lowBoost,
          randRange(0.32, 0.54),
          (0.22 + bankAbs * 0.14 + speedRatio * 0.08) * (isPlaying ? 1.0 : 0.72)
        );
      }

      if (isPlaying && wallProximity > 0.72) {
        const intensity = (wallProximity - 0.72) / 0.28;
        scrapeAccum += dt * (20 + intensity * 56);
        const side = wallSide || 1;
        const wingOffset = side * 4.5;
        while (scrapeAccum >= 1) {
          scrapeAccum -= 1;
          const backSpeed = randRange(48, 95);
          const inward = -side * randRange(6, 22);
          spawnWallSparks(
            jetWorldPos.x + tmpRight.x * wingOffset + randRange(-0.4, 0.4),
            jetWorldPos.y + randRange(-0.8, 0.8),
            jetWorldPos.z + tmpRight.z * wingOffset + randRange(-0.4, 0.4),
            tmpRight.x * inward - tmpForward.x * backSpeed,
            randRange(-5, 16),
            tmpRight.z * inward - tmpForward.z * backSpeed,
            randRange(0.18, 0.38)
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

    // Detached real 3D jet parts (skip/bounce once on water + splash!)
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
        w.smokeAccum += simDt * 8;
        while (w.smokeAccum >= 1) {
          w.smokeAccum -= 1;
          spawnSmokeParticle({
            isCrash: true,
            priority: 2,
            kind: 3,
            x: w.obj.position.x,
            y: w.obj.position.y,
            z: w.obj.position.z,
            vx: randRange(-2, 2),
            vy: randRange(2, 6),
            vz: randRange(-2, 2),
            startScale: 1.6,
            endScale: 8.2,
            life: randRange(0.85, 1.4),
            baseAlpha: 0.52,
            hot: i % 2 === 0 && w.age < 0.7
          });
        }
      }

      if (w.obj.position.y <= waterY + 0.5) {
        if (!w.bounced) {
          w.bounced = true;
          w.obj.position.y = waterY + 0.55;
          w.vy = Math.max(8.5, Math.abs(w.vy) * 0.42);
          w.vx *= 0.68;
          w.vz *= 0.68;
          w.rx *= 0.62;
          w.ry *= 0.62;
          w.rz *= 0.62;
          triggerWaterSplash(w.obj.position.x, w.obj.position.z, 1.0, w.vx, w.vz, true);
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
            triggerWaterSplash(d.x, d.z, 0.55, d.vx, d.vz, true);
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
    crashGroup.visible = false;
    clearWreckage();

    flashLightLife = 0;
    flashLightIsCrash = false;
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
    if (ownsSmokeTex && smokeTex !== softTex) smokeTex.dispose();
  }

  return {
    update,
    updateFlightEffects,
    spawnSmokePuff: spawnMissileSmokePuff,
    spawnMissileSmokePuff,
    spawnEnemyExplosion,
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

export { createEffects as createCrashEffects };
