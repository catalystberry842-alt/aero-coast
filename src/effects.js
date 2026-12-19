import {
  abs,
  clamp,
  dot,
  normalize,
  normalView,
  oneMinus,
  positionViewDirection,
  pow,
  uniform
} from 'three/tsl';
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

/**
 * WebGPU/TSL-safe effects engine:
 * - High-speed water rooster-tail spray under the jet
 * - Wingtip wall-scrape golden sparks
 * - Multi-stage Hollywood slow-motion crash with real detached jet wreckage,
 *   water skip/bounce splashes, concentric ocean ripple rings, shockwave dome,
 *   fireball-to-smoke billows, 64 ember streaks, and pulsing explosion PointLight.
 */
export function createEffects(THREE, scene, textures, config) {
  const waterY = config?.WORLD?.WATER_Y ?? WORLD.WATER_Y ?? 0;
  const GRAVITY = -36;

  // Choose NodeMaterial variants when running under three/webgpu
  const SpriteMat = THREE.SpriteNodeMaterial || THREE.SpriteMaterial;
  const BasicMat = THREE.MeshBasicNodeMaterial || THREE.MeshBasicMaterial;
  const StdMat = THREE.MeshStandardNodeMaterial || THREE.MeshStandardMaterial;

  const flightGroup = new THREE.Group();
  flightGroup.name = 'flight_effects';
  scene.add(flightGroup);

  const crashGroup = new THREE.Group();
  crashGroup.name = 'crash_effects';
  crashGroup.visible = false;
  scene.add(crashGroup);

  const wreckageGroup = new THREE.Group();
  wreckageGroup.name = 'detached_wreckage';
  crashGroup.add(wreckageGroup);

  const ownsSoftTex = !textures || !textures.softParticle;
  const ownsRingTex = !textures || !textures.glowRing;
  const ownsSparkTex = !textures || !textures.sparkStreak;

  const softTex = ownsSoftTex ? createFallbackSoftTexture(THREE) : textures.softParticle;
  const ringTex = ownsRingTex ? createFallbackRingTexture(THREE) : textures.glowRing;
  const sparkTex = ownsSparkTex ? createFallbackSparkTexture(THREE) : textures.sparkStreak;

  // Pre-allocated color ramp constants (zero GC in loop)
  const colWhiteHot = new THREE.Color(0xfffbe8);
  const colGold = new THREE.Color(0xffd066);
  const colOrange = new THREE.Color(0xff6b1a);
  const colCrimson = new THREE.Color(0xb82210);
  const colSmokeHot = new THREE.Color(0x3a241d);
  const colSmokeDark = new THREE.Color(0x23262b);
  const colSmokeMid = new THREE.Color(0x5a626b);
  const colSprayLight = new THREE.Color(0xf2faff);
  const colSprayTint = new THREE.Color(0xe6f6ff);
  const tmpColor = new THREE.Color();

  // Shared vector scratch objects
  const tmpDir = new THREE.Vector3();
  const sparkAxis = new THREE.Vector3(0, 0, 1);
  const tmpQuat = new THREE.Quaternion();
  const tmpRight = new THREE.Vector3();
  const tmpForward = new THREE.Vector3();

  // =========================================================================
  // 1. HIGH-SPEED WATER ROOSTER-TAIL SPRAY
  // =========================================================================
  const SPRAY_COUNT = 38;
  const sprayPool = [];
  let sprayCursor = 0;
  let sprayAccum = 0;

  for (let i = 0; i < SPRAY_COUNT; i++) {
    const mat = new SpriteMat({
      map: softTex,
      color: 0xeef8ff,
      transparent: true,
      opacity: 0,
      depthWrite: false
    });
    const sprite = new THREE.Sprite(mat);
    sprite.visible = false;
    flightGroup.add(sprite);
    sprayPool.push({
      sprite,
      mat,
      active: false,
      age: 0,
      life: 0.55,
      vx: 0,
      vy: 0,
      vz: 0,
      startScale: 1.8,
      endScale: 8.5,
      baseAlpha: 0.42
    });
  }

  function spawnSprayPuff(x, y, z, vx, vy, vz, startScale, endScale, life, alpha) {
    const p = sprayPool[sprayCursor];
    sprayCursor = (sprayCursor + 1) % SPRAY_COUNT;
    p.active = true;
    p.age = 0;
    p.life = life;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.startScale = startScale;
    p.endScale = endScale;
    p.baseAlpha = alpha;
    p.sprite.position.set(x, y, z);
    p.sprite.scale.set(startScale, startScale * 0.72, 1);
    p.mat.color.copy(colSprayTint);
    p.mat.opacity = alpha * 0.5;
    p.sprite.visible = true;
  }

  // =========================================================================
  // 2. WALL-SCRAPE GOLDEN SPARKS
  // =========================================================================
  const SCRAPE_COUNT = 34;
  const scrapeGeo = new THREE.BoxGeometry(0.11, 0.11, 1.85);
  const scrapePool = [];
  let scrapeCursor = 0;
  let scrapeAccum = 0;

  for (let i = 0; i < SCRAPE_COUNT; i++) {
    const mat = new BasicMat({
      color: 0xffd578,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const mesh = new THREE.Mesh(scrapeGeo, mat);
    mesh.visible = false;
    flightGroup.add(mesh);
    scrapePool.push({
      mesh,
      mat,
      active: false,
      age: 0,
      life: 0.28,
      vx: 0,
      vy: 0,
      vz: 0
    });
  }

  function spawnScrapeSpark(x, y, z, vx, vy, vz, life) {
    const s = scrapePool[scrapeCursor];
    scrapeCursor = (scrapeCursor + 1) % SCRAPE_COUNT;
    s.active = true;
    s.age = 0;
    s.life = life;
    s.vx = vx;
    s.vy = vy;
    s.vz = vz;
    s.mesh.position.set(x, y, z);
    s.mesh.scale.set(1, 1, randRange(0.7, 1.7));
    s.mat.color.setHex(Math.random() < 0.35 ? 0xfff4cc : 0xffaa33);
    s.mat.opacity = 1;
    s.mesh.visible = true;
  }

  // =========================================================================
  // 3. CRASH: BLINDING FLASH CORE & MACH SHOCKWAVE DOME
  // =========================================================================
  const flashCoreMat = new SpriteMat({
    map: softTex,
    color: 0xffffff,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  const flashCore = new THREE.Sprite(flashCoreMat);
  flashCore.visible = false;
  crashGroup.add(flashCore);

  const flashHaloMat = new SpriteMat({
    map: softTex,
    color: 0xff8c28,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  const flashHalo = new THREE.Sprite(flashHaloMat);
  flashHalo.visible = false;
  crashGroup.add(flashHalo);

  const domeGeo = new THREE.SphereGeometry(1, 32, 20);
  const shockDomeAlphaU = uniform(0);
  const ndotv = clamp(abs(dot(normalize(normalView), normalize(positionViewDirection))), 0.0, 1.0);
  const fresnelRim = pow(oneMinus(ndotv), 6.2);
  const shockDomeMat = new BasicMat({
    color: 0xffa64d,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.FrontSide
  });
  shockDomeMat.opacityNode = fresnelRim.mul(shockDomeAlphaU);
  const shockDome = new THREE.Mesh(domeGeo, shockDomeMat);
  shockDome.visible = false;
  crashGroup.add(shockDome);

  const ringGeo = new THREE.PlaneGeometry(2, 2);
  const shockAirMat = new BasicMat({
    map: ringTex,
    color: 0xffd088,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  const shockAirRing = new THREE.Mesh(ringGeo, shockAirMat);
  shockAirRing.visible = false;
  crashGroup.add(shockAirRing);

  const shockWaterMat = new BasicMat({
    map: ringTex,
    color: 0xe6f6ff,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  const shockWaterRing = new THREE.Mesh(ringGeo, shockWaterMat);
  shockWaterRing.rotation.x = -Math.PI * 0.5;
  shockWaterRing.visible = false;
  crashGroup.add(shockWaterRing);

  // Intense pulsing warm explosion PointLight lighting canyon walls & water
  const flashLight = new THREE.PointLight(0xff9238, 0, 165, 1.55);
  flashLight.visible = false;
  crashGroup.add(flashLight);

  // =========================================================================
  // 4. CRASH: FIREBALL BILLOWS (36 additive sprites)
  // =========================================================================
  const FIRE_COUNT = 36;
  const firePool = [];
  let fireCursor = 0;

  for (let i = 0; i < FIRE_COUNT; i++) {
    const mat = new SpriteMat({
      map: softTex,
      color: 0xffb84d,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const sprite = new THREE.Sprite(mat);
    sprite.visible = false;
    crashGroup.add(sprite);
    firePool.push({
      sprite,
      mat,
      active: false,
      age: 0,
      life: 0.75,
      delay: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      startScale: 2,
      endScale: 12,
      drag: 2.0,
      buoyancy: 6.5
    });
  }

  function spawnFirePuff(x, y, z, vx, vy, vz, startScale, endScale, life, delay = 0, drag = 2.1) {
    const p = firePool[fireCursor];
    fireCursor = (fireCursor + 1) % FIRE_COUNT;
    p.active = true;
    p.age = 0;
    p.delay = delay;
    p.life = life;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.startScale = startScale;
    p.endScale = endScale;
    p.drag = drag;
    p.buoyancy = randRange(4.8, 10.5);
    p.sprite.position.set(x, y, z);
    p.sprite.scale.set(startScale, startScale, 1);
    p.mat.color.copy(colWhiteHot);
    p.mat.opacity = 0;
    p.sprite.visible = delay <= 0;
  }

  // =========================================================================
  // 5. CRASH: THICK BILLOWING SMOKE COLUMNS (44 sprites)
  // =========================================================================
  const SMOKE_COUNT = 44;
  const smokePool = [];
  let smokeCursor = 0;

  for (let i = 0; i < SMOKE_COUNT; i++) {
    const mat = new SpriteMat({
      map: softTex,
      color: 0x2a2e34,
      transparent: true,
      opacity: 0,
      depthWrite: false
    });
    const sprite = new THREE.Sprite(mat);
    sprite.visible = false;
    crashGroup.add(sprite);
    smokePool.push({
      sprite,
      mat,
      active: false,
      age: 0,
      life: 2.1,
      delay: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      startScale: 2.6,
      endScale: 16,
      drag: 1.4,
      buoyancy: 5.5,
      baseAlpha: 0.72,
      hot: false
    });
  }

  function spawnSmokePuff(
    x,
    y,
    z,
    vx,
    vy,
    vz,
    startScale,
    endScale,
    life,
    delay = 0,
    alpha = 0.72,
    hot = false
  ) {
    const p = smokePool[smokeCursor];
    smokeCursor = (smokeCursor + 1) % SMOKE_COUNT;
    p.active = true;
    p.age = 0;
    p.delay = delay;
    p.life = life;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.startScale = startScale;
    p.endScale = endScale;
    p.drag = randRange(1.0, 1.8);
    p.buoyancy = randRange(3.5, 8.0);
    p.baseAlpha = alpha;
    p.hot = hot;
    p.sprite.position.set(x, y, z);
    p.sprite.scale.set(startScale, startScale, 1);
    p.mat.color.copy(hot ? colSmokeHot : colSmokeDark);
    p.mat.opacity = 0;
    p.sprite.visible = delay <= 0;
  }

  // =========================================================================
  // 6. CRASH: WATER SPLASH PLUMES (60 sprites) & CONCENTRIC RIPPLE RINGS (10)
  // =========================================================================
  const SPLASH_COUNT = 60;
  const splashPool = [];
  let splashCursor = 0;

  for (let i = 0; i < SPLASH_COUNT; i++) {
    const mat = new SpriteMat({
      map: softTex,
      color: 0xf4fbff,
      transparent: true,
      opacity: 0,
      depthWrite: false
    });
    const sprite = new THREE.Sprite(mat);
    sprite.visible = false;
    crashGroup.add(sprite);
    splashPool.push({
      sprite,
      mat,
      active: false,
      age: 0,
      life: 1.1,
      vx: 0,
      vy: 0,
      vz: 0,
      startScale: 2.2,
      endScale: 12,
      baseAlpha: 0.85,
      gravityScale: 0.65
    });
  }

  const WATER_RING_COUNT = 10;
  const waterRingPool = [];
  let waterRingCursor = 0;

  for (let i = 0; i < WATER_RING_COUNT; i++) {
    const mat = new BasicMat({
      map: ringTex,
      color: 0xf2fbff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const mesh = new THREE.Mesh(ringGeo, mat);
    mesh.rotation.x = -Math.PI * 0.5;
    mesh.visible = false;
    crashGroup.add(mesh);
    waterRingPool.push({
      mesh,
      mat,
      active: false,
      age: 0,
      life: 1.5,
      startScale: 2.5,
      endScale: 24,
      baseAlpha: 0.88
    });
  }

  function triggerWaterSplash(x, z, scale = 1.0, carryVx = 0, carryVz = 0) {
    crashGroup.visible = true;
    const count = Math.min(20, Math.max(8, Math.round(14 * scale)));
    for (let i = 0; i < count; i++) {
      const p = splashPool[splashCursor];
      splashCursor = (splashCursor + 1) % SPLASH_COUNT;
      const angle = (i / count) * Math.PI * 2 + randRange(-0.22, 0.22);
      const radialSpeed = randRange(3.5, 13.5) * scale;
      p.active = true;
      p.age = 0;
      p.life = randRange(0.75, 1.45) * Math.max(0.75, Math.min(1.25, scale));
      p.vx = Math.cos(angle) * radialSpeed + carryVx * 0.25;
      p.vy = randRange(12, 29) * scale * (i < 4 ? 1.25 : 0.92);
      p.vz = Math.sin(angle) * radialSpeed + carryVz * 0.25;
      p.startScale = randRange(2.0, 3.8) * scale;
      p.endScale = randRange(9.0, 15.5) * scale;
      p.baseAlpha = randRange(0.68, 0.92);
      p.gravityScale = randRange(0.55, 0.95);
      p.sprite.position.set(
        x + randRange(-1.2, 1.2) * scale,
        waterY + randRange(0.3, 1.2),
        z + randRange(-1.2, 1.2) * scale
      );
      p.sprite.scale.set(p.startScale, p.startScale * 1.15, 1);
      p.mat.color.copy(colSprayLight);
      p.mat.opacity = p.baseAlpha;
      p.sprite.visible = true;
    }

    // Two concentric ripple rings staggered slightly (lifted cleanly above 3D wave crests)
    for (let r = 0; r < 2; r++) {
      const ring = waterRingPool[waterRingCursor];
      waterRingCursor = (waterRingCursor + 1) % WATER_RING_COUNT;
      ring.active = true;
      ring.age = -r * 0.08;
      ring.life = 1.15 + r * 0.45;
      ring.startScale = (2.4 + r * 1.5) * scale;
      ring.endScale = (22 + r * 12) * scale;
      ring.baseAlpha = r === 0 ? 0.68 : 0.46;
      ring.mesh.position.set(x, waterY + 0.72 + r * 0.08, z);
      ring.mesh.scale.setScalar(ring.startScale);
      ring.mat.opacity = 0;
      ring.mesh.visible = r === 0;
    }
  }

  // =========================================================================
  // 7. CRASH: HIGH-VELOCITY SPARK / EMBER STREAKS (64)
  // =========================================================================
  const SPARK_COUNT = 64;
  const sparkGeo = new THREE.BoxGeometry(0.15, 0.15, 2.35);
  const sparkPool = [];

  for (let i = 0; i < SPARK_COUNT; i++) {
    const mat = new BasicMat({
      map: sparkTex,
      color: 0xffd27a,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const mesh = new THREE.Mesh(sparkGeo, mat);
    mesh.visible = false;
    crashGroup.add(mesh);
    sparkPool.push({
      mesh,
      mat,
      active: false,
      age: 0,
      life: 0.75,
      vx: 0,
      vy: 0,
      vz: 0,
      lengthScale: 1
    });
  }

  // =========================================================================
  // 8. CRASH: FALLBACK METALLIC SHARDS (30) + DETACHED REAL JET PARTS
  // =========================================================================
  const DEBRIS_COUNT = 30;
  const shardGeos = [
    createShardGeometry(THREE, 1.45, 0.2, 1.9),
    createShardGeometry(THREE, 0.95, 0.34, 1.2),
    createShardGeometry(THREE, 2.05, 0.14, 0.72)
  ];
  const shardMats = [
    new StdMat({ color: 0xe8edf2, metalness: 0.72, roughness: 0.3, side: THREE.DoubleSide }),
    new StdMat({ color: 0x35404d, metalness: 0.65, roughness: 0.42, side: THREE.DoubleSide }),
    new StdMat({ color: 0xf05028, metalness: 0.35, roughness: 0.34, side: THREE.DoubleSide })
  ];
  const debrisPool = [];

  for (let i = 0; i < DEBRIS_COUNT; i++) {
    const mesh = new THREE.Mesh(
      shardGeos[i % shardGeos.length],
      shardMats[i % 5 === 0 ? 2 : i % 3 === 0 ? 1 : 0]
    );
    mesh.visible = false;
    crashGroup.add(mesh);
    debrisPool.push({
      mesh,
      active: false,
      age: 0,
      life: 2.8,
      vx: 0,
      vy: 0,
      vz: 0,
      rx: 0,
      ry: 0,
      rz: 0,
      scale: 1,
      bounced: false
    });
  }

  // Active detached real jet wreckage pieces (nose, wings, tails, engine core)
  const activeWreckage = [];

  let crashActive = false;
  let crashElapsed = 0;
  let shockActive = false;
  let impactX = 0;
  let impactY = 12;
  let impactZ = 0;

  function setAtmosphereTint(hexColor) {
    colSprayTint.set(hexColor).lerp(colSprayLight, 0.58);
  }

  function clearWreckage() {
    for (let i = 0; i < activeWreckage.length; i++) {
      const w = activeWreckage[i];
      wreckageGroup.remove(w.obj);
    }
    activeWreckage.length = 0;
  }

  /**
   * Update continuous in-flight water rooster-tail spray and wingtip wall-scrape sparks.
   */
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
    // Emit sunlit rooster-tail water spray beneath the low-flying jet
    if (jetWorldPos && trackSample) {
      const rate = 22 + speedRatio * 20 + bankAbs * 18;
      sprayAccum += dt * rate;
      const altitude = Math.max(2, jetWorldPos.y - waterY);
      const lowBoost = Math.max(0.55, Math.min(1.45, 16 / altitude));

      tmpRight.set(trackSample.rx, 0, trackSample.rz);
      tmpForward.set(trackSample.tx, 0, trackSample.tz);

      while (sprayAccum >= 1) {
        sprayAccum -= 1;
        const sideSpread = randRange(-2.6, 2.6) + randRange(-2.4, 2.4) * bankAbs;
        const sx = jetWorldPos.x + tmpRight.x * sideSpread - tmpForward.x * randRange(4.0, 9.0);
        const sz = jetWorldPos.z + tmpRight.z * sideSpread - tmpForward.z * randRange(4.0, 9.0);
        const sy = waterY + randRange(0.45, 1.3);

        const outVel = Math.sign(sideSpread || 1) * randRange(4.5, 11.5) * (0.65 + bankAbs * 0.85);
        const vx = tmpRight.x * outVel - tmpForward.x * randRange(-8, 12);
        const vz = tmpRight.z * outVel - tmpForward.z * randRange(-8, 12);
        const vy = randRange(3.2, 8.2) * lowBoost;

        spawnSprayPuff(
          sx,
          sy,
          sz,
          vx,
          vy,
          vz,
          randRange(1.5, 2.8) * lowBoost,
          randRange(6.8, 11.5) * lowBoost,
          randRange(0.38, 0.68),
          (0.24 + bankAbs * 0.16 + speedRatio * 0.08) * (isPlaying ? 1.0 : 0.78)
        );
      }

      // Emit golden shower of sparks when skimming dangerously close to a canyon wall
      if (isPlaying && wallProximity > 0.72) {
        const intensity = (wallProximity - 0.72) / 0.28; // 0..1
        scrapeAccum += dt * (22 + intensity * 64);
        const side = wallSide || 1;
        const wingOffset = side * 4.5;
        while (scrapeAccum >= 1) {
          scrapeAccum -= 1;
          const sx = jetWorldPos.x + tmpRight.x * wingOffset + randRange(-0.4, 0.4);
          const sy = jetWorldPos.y + randRange(-0.8, 0.8);
          const sz = jetWorldPos.z + tmpRight.z * wingOffset + randRange(-0.4, 0.4);
          const backSpeed = randRange(48, 95);
          const inward = -side * randRange(6, 22);
          spawnScrapeSpark(
            sx,
            sy,
            sz,
            tmpRight.x * inward - tmpForward.x * backSpeed,
            randRange(-5, 16),
            tmpRight.z * inward - tmpForward.z * backSpeed,
            randRange(0.18, 0.4)
          );
        }
      }
    }

    // Step active spray puffs
    for (let i = 0; i < SPRAY_COUNT; i++) {
      const p = sprayPool[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        p.sprite.visible = false;
        continue;
      }
      const t = p.age / p.life;
      p.vy -= 5.8 * dt;
      p.vx *= Math.exp(-1.4 * dt);
      p.vz *= Math.exp(-1.4 * dt);
      p.sprite.position.x += p.vx * dt;
      p.sprite.position.y = Math.max(waterY + 0.35, p.sprite.position.y + p.vy * dt);
      p.sprite.position.z += p.vz * dt;
      const easeOut = 1 - (1 - t) * (1 - t);
      const scale = p.startScale + (p.endScale - p.startScale) * easeOut;
      p.sprite.scale.set(scale * 1.15, scale * 0.72, 1);
      const fadeIn = Math.min(1, t / 0.14);
      const fadeOut = Math.pow(1 - t, 1.5);
      p.mat.opacity = p.baseAlpha * fadeIn * fadeOut;
    }

    // Step active scrape sparks
    for (let i = 0; i < SCRAPE_COUNT; i++) {
      const s = scrapePool[i];
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        s.mesh.visible = false;
        continue;
      }
      const t = s.age / s.life;
      s.vy += GRAVITY * 0.45 * dt;
      s.mesh.position.x += s.vx * dt;
      s.mesh.position.y += s.vy * dt;
      s.mesh.position.z += s.vz * dt;
      tmpDir.set(s.vx, s.vy, s.vz);
      if (tmpDir.lengthSq() > 0.001) {
        tmpDir.normalize();
        tmpQuat.setFromUnitVectors(sparkAxis, tmpDir);
        s.mesh.quaternion.copy(tmpQuat);
      }
      s.mat.opacity = Math.pow(1 - t, 1.25);
    }

    // Step combat VFX (thick white missile smoke plumes + enemy explosions)
    updateCombatEffects(dt);
  }

  // =========================================================================
  // 2B. COMBAT VFX: THICK BILLOWY WHITE MISSILE SMOKE + ENEMY EXPLOSIONS
  // =========================================================================
  const combatGroup = new THREE.Group();
  combatGroup.name = 'combat_effects';
  scene.add(combatGroup);

  const colMissileWarm = new THREE.Color(0xfff5db);
  const colMissileWhite = new THREE.Color(0xffffff);
  const colMissileCool = new THREE.Color(0xdbeafa);
  const colEnemyDark = new THREE.Color(0x28303b);
  const colEnemyWarm = new THREE.Color(0x6e4230);

  // Soft cotton-cloud alpha texture for crisp thick white missile smoke ribbon
  const MISSILE_SMOKE_COUNT = 380;
  const missileSmokePool = [];
  let missileSmokeCursor = 0;

  for (let i = 0; i < MISSILE_SMOKE_COUNT; i++) {
    const mat = new SpriteMat({
      map: softTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      depthWrite: false
    });
    const sprite = new THREE.Sprite(mat);
    sprite.visible = false;
    combatGroup.add(sprite);
    missileSmokePool.push({
      sprite,
      mat,
      active: false,
      age: 0,
      life: 0.85,
      vx: 0,
      vy: 0,
      vz: 0,
      startScale: 1.8,
      endScale: 5.0,
      baseAlpha: 0.84
    });
  }

  /**
   * Tight sculpted sunlit white cotton puff for curving interpolated missile exhaust trails.
   * Clamped so high upstream scales never white out the camera.
   */
  function spawnMissileSmokePuff(x, y, z, scale = 1.0) {
    const p = missileSmokePool[missileSmokeCursor];
    missileSmokeCursor = (missileSmokeCursor + 1) % MISSILE_SMOKE_COUNT;
    const sc = Math.min(1.5, Math.max(0.4, Number(scale) || 1.0));
    p.active = true;
    p.age = 0;
    p.life = randRange(0.65, 0.95);
    p.vx = randRange(-0.75, 0.75) * sc;
    p.vy = randRange(0.55, 1.75) * sc;
    p.vz = randRange(-0.75, 0.75) * sc;
    p.startScale = randRange(1.5, 2.1) * sc;
    p.endScale = randRange(4.0, 6.2) * sc;
    p.baseAlpha = randRange(0.78, 0.9);
    p.sprite.position.set(
      x + randRange(-0.18, 0.18) * sc,
      y + randRange(-0.16, 0.16) * sc,
      z + randRange(-0.18, 0.18) * sc
    );
    p.sprite.scale.set(p.startScale, p.startScale, 1);
    p.mat.color.copy(colMissileWarm);
    p.mat.opacity = p.baseAlpha;
    p.sprite.visible = true;
  }

  // Fiery enemy hit/destroy fireballs (additive bright yellow-orange-red)
  const ENEMY_FIRE_COUNT = 84;
  const enemyFirePool = [];
  let enemyFireCursor = 0;

  for (let i = 0; i < ENEMY_FIRE_COUNT; i++) {
    const mat = new SpriteMat({
      map: softTex,
      color: 0xffc04d,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const sprite = new THREE.Sprite(mat);
    sprite.visible = false;
    combatGroup.add(sprite);
    enemyFirePool.push({
      sprite,
      mat,
      active: false,
      age: 0,
      delay: 0,
      life: 0.65,
      vx: 0,
      vy: 0,
      vz: 0,
      startScale: 4,
      endScale: 24,
      buoyancy: 14,
      drag: 2.2
    });
  }

  // Dark billowing smoke from enemy ship/fighter blasts
  const ENEMY_SMOKE_COUNT = 72;
  const enemySmokePool = [];
  let enemySmokeCursor = 0;

  for (let i = 0; i < ENEMY_SMOKE_COUNT; i++) {
    const mat = new SpriteMat({
      map: softTex,
      color: 0x353c46,
      transparent: true,
      opacity: 0,
      depthWrite: false
    });
    const sprite = new THREE.Sprite(mat);
    sprite.visible = false;
    combatGroup.add(sprite);
    enemySmokePool.push({
      sprite,
      mat,
      active: false,
      age: 0,
      delay: 0,
      life: 1.8,
      vx: 0,
      vy: 0,
      vz: 0,
      startScale: 5,
      endScale: 28,
      buoyancy: 11,
      drag: 1.4,
      baseAlpha: 0.72
    });
  }

  // Radiating bright sparks on ship/fighter hits
  const ENEMY_SPARK_COUNT = 96;
  const enemySparkGeo = new THREE.BoxGeometry(0.32, 0.32, 4.6);
  const enemySparkPool = [];
  let enemySparkCursor = 0;

  for (let i = 0; i < ENEMY_SPARK_COUNT; i++) {
    const mat = new BasicMat({
      map: sparkTex,
      color: 0xffd266,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const mesh = new THREE.Mesh(enemySparkGeo, mat);
    mesh.visible = false;
    combatGroup.add(mesh);
    enemySparkPool.push({
      mesh,
      mat,
      active: false,
      age: 0,
      life: 0.55,
      vx: 0,
      vy: 0,
      vz: 0,
      scale: 1
    });
  }

  // Huge white ocean splash plumes when warships explode
  const ENEMY_SPLASH_COUNT = 64;
  const enemySplashPool = [];
  let enemySplashCursor = 0;

  for (let i = 0; i < ENEMY_SPLASH_COUNT; i++) {
    const mat = new SpriteMat({
      map: softTex,
      color: 0xf6fcff,
      transparent: true,
      opacity: 0,
      depthWrite: false
    });
    const sprite = new THREE.Sprite(mat);
    sprite.visible = false;
    combatGroup.add(sprite);
    enemySplashPool.push({
      sprite,
      mat,
      active: false,
      age: 0,
      life: 1.2,
      vx: 0,
      vy: 0,
      vz: 0,
      startScale: 6,
      endScale: 24,
      baseAlpha: 0.9
    });
  }

  // Expanding ocean blast rings when warships sink
  const ENEMY_RING_COUNT = 8;
  const enemyRingPool = [];
  let enemyRingCursor = 0;

  for (let i = 0; i < ENEMY_RING_COUNT; i++) {
    const mat = new BasicMat({
      map: ringTex,
      color: 0xeefbff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const mesh = new THREE.Mesh(ringGeo, mat);
    mesh.rotation.x = -Math.PI * 0.5;
    mesh.visible = false;
    combatGroup.add(mesh);
    enemyRingPool.push({
      mesh,
      mat,
      active: false,
      age: 0,
      life: 1.35,
      startScale: 8,
      endScale: 78,
      baseAlpha: 0.85
    });
  }

  const enemyFlashLight = new THREE.PointLight(0xffa440, 0, 260, 1.4);
  enemyFlashLight.visible = false;
  combatGroup.add(enemyFlashLight);
  let enemyLightLife = 0;
  let enemyLightPeak = 0;

  /**
   * Fiery naval destroyer or enemy fighter hit/destroy explosion.
   * @param {number} x
   * @param {number} y
   * @param {number} z
   * @param {boolean} isBig True for full ship/fighter kill blast; false for crisp hit burst
   */
  function spawnEnemyExplosion(x, y, z, isBig = false) {
    const scale = isBig ? (y < 24 ? 1.85 : 1.35) : 0.78;
    const isNearWater = y < 26;

    // Bright dynamic point light flash
    enemyFlashLight.position.set(x, Math.max(waterY + 4, y + 3), z);
    enemyLightPeak = isBig ? 95 : 42;
    enemyLightLife = isBig ? 0.52 : 0.24;
    enemyFlashLight.intensity = enemyLightPeak;
    enemyFlashLight.visible = true;

    // Core white-hot -> molten orange-yellow fireball billows
    const fireCount = isBig ? 16 : 6;
    for (let i = 0; i < fireCount; i++) {
      const f = enemyFirePool[enemyFireCursor];
      enemyFireCursor = (enemyFireCursor + 1) % ENEMY_FIRE_COUNT;
      const theta = Math.random() * Math.PI * 2;
      const elev = randRange(-0.2, 1.1);
      const spd = randRange(8, isBig ? 38 : 22) * scale;
      f.active = true;
      f.age = 0;
      f.delay = i < 3 ? 0 : randRange(0, isBig ? 0.16 : 0.06);
      f.life = randRange(0.42, isBig ? 0.95 : 0.48);
      f.vx = Math.cos(theta) * spd;
      f.vy = Math.sin(elev) * spd * 0.85 + (isBig ? 10 : 4);
      f.vz = Math.sin(theta) * spd;
      f.startScale = randRange(5.5, 9.8) * scale;
      f.endScale = randRange(18, isBig ? 34 : 18) * scale;
      f.buoyancy = randRange(8, 20);
      f.drag = randRange(1.8, 2.8);
      f.sprite.position.set(
        x + randRange(-2.5, 2.5) * scale,
        y + randRange(-1.2, 2.2) * scale,
        z + randRange(-2.5, 2.5) * scale
      );
      f.sprite.scale.set(f.startScale, f.startScale, 1);
      f.mat.color.copy(colWhiteHot);
      f.mat.opacity = 0;
      f.sprite.visible = f.delay <= 0;
    }

    // Thick billowing dark-grey smoke clouds rising behind the fire
    const smokeCount = isBig ? 14 : 4;
    for (let i = 0; i < smokeCount; i++) {
      const sm = enemySmokePool[enemySmokeCursor];
      enemySmokeCursor = (enemySmokeCursor + 1) % ENEMY_SMOKE_COUNT;
      const theta = Math.random() * Math.PI * 2;
      const spd = randRange(4, isBig ? 24 : 12) * scale;
      sm.active = true;
      sm.age = 0;
      sm.delay = randRange(0.02, isBig ? 0.24 : 0.08);
      sm.life = randRange(1.0, isBig ? 2.4 : 1.15);
      sm.vx = Math.cos(theta) * spd;
      sm.vy = randRange(10, isBig ? 28 : 16) * (0.65 + scale * 0.2);
      sm.vz = Math.sin(theta) * spd;
      sm.startScale = randRange(5.5, 10.5) * scale;
      sm.endScale = randRange(20, isBig ? 42 : 20) * scale;
      sm.buoyancy = randRange(8, 16);
      sm.drag = randRange(1.1, 1.8);
      sm.baseAlpha = randRange(0.62, 0.84);
      sm.sprite.position.set(
        x + randRange(-3.0, 3.0) * scale,
        y + randRange(0, 3.5) * scale,
        z + randRange(-3.0, 3.0) * scale
      );
      sm.sprite.scale.set(sm.startScale, sm.startScale, 1);
      sm.mat.color.copy(i % 2 === 0 ? colEnemyWarm : colEnemyDark);
      sm.mat.opacity = 0;
      sm.sprite.visible = false;
    }

    // Sharp radiating golden-orange spark burst streaks
    const sparkCount = isBig ? 24 : 10;
    for (let i = 0; i < sparkCount; i++) {
      const sp = enemySparkPool[enemySparkCursor];
      enemySparkCursor = (enemySparkCursor + 1) % ENEMY_SPARK_COUNT;
      const theta = Math.random() * Math.PI * 2;
      const phi = randRange(-0.25, 1.15);
      const spd = randRange(36, isBig ? 125 : 78) * (0.75 + scale * 0.25);
      sp.active = true;
      sp.age = 0;
      sp.life = randRange(0.28, isBig ? 0.72 : 0.38);
      sp.vx = Math.cos(theta) * Math.cos(phi) * spd;
      sp.vy = Math.sin(phi) * spd + (isBig ? 18 : 8);
      sp.vz = Math.sin(theta) * Math.cos(phi) * spd;
      sp.scale = randRange(0.85, isBig ? 2.1 : 1.1);
      sp.mesh.position.set(x, y, z);
      sp.mesh.scale.set(sp.scale * 0.7, sp.scale * 0.7, sp.scale * 1.4);
      sp.mat.color.setHex(i % 3 === 0 ? 0xfff7c2 : i % 2 === 0 ? 0xffc23d : 0xff6e1f);
      sp.mat.opacity = 1;
      sp.mesh.visible = true;
    }

    // Huge white ocean splash plumes & concentric sea rings for naval blasts!
    if (isBig && isNearWater) {
      const splashCount = 16;
      for (let i = 0; i < splashCount; i++) {
        const pl = enemySplashPool[enemySplashCursor];
        enemySplashCursor = (enemySplashCursor + 1) % ENEMY_SPLASH_COUNT;
        const ang = (i / splashCount) * Math.PI * 2 + randRange(-0.18, 0.18);
        const radSpd = randRange(12, 34);
        pl.active = true;
        pl.age = 0;
        pl.life = randRange(0.9, 1.55);
        pl.vx = Math.cos(ang) * radSpd;
        pl.vy = randRange(24, 58) * (i % 3 === 0 ? 1.25 : 0.9);
        pl.vz = Math.sin(ang) * radSpd;
        pl.startScale = randRange(7, 12);
        pl.endScale = randRange(22, 38);
        pl.baseAlpha = randRange(0.75, 0.94);
        pl.sprite.position.set(
          x + Math.cos(ang) * randRange(4, 14),
          waterY + 1.5,
          z + Math.sin(ang) * randRange(4, 14)
        );
        pl.sprite.scale.set(pl.startScale, pl.startScale * 1.35, 1);
        pl.mat.color.copy(colSprayLight);
        pl.mat.opacity = pl.baseAlpha;
        pl.sprite.visible = true;
      }

      for (let r = 0; r < 2; r++) {
        const ring = enemyRingPool[enemyRingCursor];
        enemyRingCursor = (enemyRingCursor + 1) % ENEMY_RING_COUNT;
        ring.active = true;
        ring.age = -r * 0.12;
        ring.life = 1.25 + r * 0.4;
        ring.startScale = 12 + r * 6;
        ring.endScale = 76 + r * 30;
        ring.baseAlpha = r === 0 ? 0.82 : 0.56;
        ring.mesh.position.set(x, waterY + 1.2 + r * 0.15, z);
        ring.mesh.scale.setScalar(ring.startScale);
        ring.mat.opacity = 0;
        ring.mesh.visible = r === 0;
      }
    }
  }

  function updateCombatEffects(dt) {
    if (enemyLightLife > 0) {
      enemyLightLife -= dt;
      if (enemyLightLife <= 0) {
        enemyFlashLight.intensity = 0;
        enemyFlashLight.visible = false;
      } else {
        enemyFlashLight.intensity = enemyLightPeak * Math.min(1, enemyLightLife / 0.25);
      }
    }

    // Thick white missile smoke puffs
    for (let i = 0; i < MISSILE_SMOKE_COUNT; i++) {
      const p = missileSmokePool[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        p.sprite.visible = false;
        continue;
      }
      const t = p.age / p.life;
      p.vx *= Math.exp(-1.1 * dt);
      p.vz *= Math.exp(-1.1 * dt);
      p.sprite.position.x += p.vx * dt;
      p.sprite.position.y += p.vy * dt;
      p.sprite.position.z += p.vz * dt;
      const easeOut = 1 - Math.pow(1 - t, 2.1);
      const s = p.startScale + (p.endScale - p.startScale) * easeOut;
      p.sprite.scale.set(s, s, 1);

      if (t < 0.14) {
        p.mat.color.copy(colMissileWarm).lerp(colMissileWhite, t / 0.14);
      } else {
        p.mat.color.copy(colMissileWhite).lerp(colMissileCool, Math.min(1, (t - 0.14) * 0.72));
      }
      const fadeIn = Math.min(1, t / 0.06);
      const fadeOut = Math.pow(1 - t, 1.35);
      p.mat.opacity = p.baseAlpha * fadeIn * fadeOut;
    }

    // Enemy fireball puffs
    for (let i = 0; i < ENEMY_FIRE_COUNT; i++) {
      const f = enemyFirePool[i];
      if (!f.active) continue;
      f.age += dt;
      if (f.age < f.delay) continue;
      const elapsed = f.age - f.delay;
      if (elapsed >= f.life) {
        f.active = false;
        f.sprite.visible = false;
        continue;
      }
      f.sprite.visible = true;
      const t = elapsed / f.life;
      const damp = Math.exp(-f.drag * dt);
      f.vx *= damp;
      f.vy = f.vy * damp + f.buoyancy * dt;
      f.vz *= damp;
      f.sprite.position.x += f.vx * dt;
      f.sprite.position.y = Math.max(waterY + 1.0, f.sprite.position.y + f.vy * dt);
      f.sprite.position.z += f.vz * dt;
      const easeOut = 1 - Math.pow(1 - t, 2.3);
      const s = f.startScale + (f.endScale - f.startScale) * easeOut;
      f.sprite.scale.set(s, s, 1);
      if (t < 0.18) {
        tmpColor.copy(colWhiteHot).lerp(colGold, t / 0.18);
      } else if (t < 0.56) {
        tmpColor.copy(colGold).lerp(colOrange, (t - 0.18) / 0.38);
      } else {
        tmpColor.copy(colOrange).lerp(colCrimson, (t - 0.56) / 0.44);
      }
      f.mat.color.copy(tmpColor);
      f.mat.opacity = (t < 0.1 ? t / 0.1 : Math.pow(1 - (t - 0.1) / 0.9, 1.4)) * 0.96;
    }

    // Enemy dark smoke billows
    for (let i = 0; i < ENEMY_SMOKE_COUNT; i++) {
      const sm = enemySmokePool[i];
      if (!sm.active) continue;
      sm.age += dt;
      if (sm.age < sm.delay) continue;
      const elapsed = sm.age - sm.delay;
      if (elapsed >= sm.life) {
        sm.active = false;
        sm.sprite.visible = false;
        continue;
      }
      sm.sprite.visible = true;
      const t = elapsed / sm.life;
      const damp = Math.exp(-sm.drag * dt);
      sm.vx *= damp;
      sm.vy = sm.vy * damp + sm.buoyancy * dt;
      sm.vz *= damp;
      sm.sprite.position.x += sm.vx * dt;
      sm.sprite.position.y = Math.max(waterY + 1.2, sm.sprite.position.y + sm.vy * dt);
      sm.sprite.position.z += sm.vz * dt;
      const easeOut = 1 - Math.pow(1 - t, 1.9);
      const s = sm.startScale + (sm.endScale - sm.startScale) * easeOut;
      sm.sprite.scale.set(s, s, 1);
      if (t < 0.25) {
        sm.mat.color.copy(colEnemyWarm).lerp(colEnemyDark, t / 0.25);
      } else {
        sm.mat.color.copy(colEnemyDark).lerp(colSmokeMid, (t - 0.25) * 0.65);
      }
      const fadeIn = Math.min(1, t / 0.12);
      const fadeOut = Math.pow(1 - t, 1.25);
      sm.mat.opacity = sm.baseAlpha * fadeIn * fadeOut;
    }

    // Enemy spark bursts
    for (let i = 0; i < ENEMY_SPARK_COUNT; i++) {
      const sp = enemySparkPool[i];
      if (!sp.active) continue;
      sp.age += dt;
      if (sp.age >= sp.life) {
        sp.active = false;
        sp.mesh.visible = false;
        continue;
      }
      const t = sp.age / sp.life;
      sp.vy += GRAVITY * 0.9 * dt;
      sp.mesh.position.x += sp.vx * dt;
      sp.mesh.position.y += sp.vy * dt;
      sp.mesh.position.z += sp.vz * dt;
      tmpDir.set(sp.vx, sp.vy, sp.vz);
      if (tmpDir.lengthSq() > 0.01) {
        tmpDir.normalize();
        tmpQuat.setFromUnitVectors(sparkAxis, tmpDir);
        sp.mesh.quaternion.copy(tmpQuat);
      }
      sp.mat.opacity = Math.pow(1 - t, 1.15);
    }

    // Naval explosion water splash plumes
    for (let i = 0; i < ENEMY_SPLASH_COUNT; i++) {
      const pl = enemySplashPool[i];
      if (!pl.active) continue;
      pl.age += dt;
      if (pl.age >= pl.life) {
        pl.active = false;
        pl.sprite.visible = false;
        continue;
      }
      const t = pl.age / pl.life;
      pl.vy += GRAVITY * 1.15 * dt;
      pl.vx *= Math.exp(-1.1 * dt);
      pl.vz *= Math.exp(-1.1 * dt);
      pl.sprite.position.x += pl.vx * dt;
      pl.sprite.position.y = Math.max(waterY + 0.8, pl.sprite.position.y + pl.vy * dt);
      pl.sprite.position.z += pl.vz * dt;
      const easeOut = 1 - Math.pow(1 - t, 1.9);
      const s = pl.startScale + (pl.endScale - pl.startScale) * easeOut;
      pl.sprite.scale.set(s * 0.95, s * 1.32, 1);
      pl.mat.opacity = pl.baseAlpha * Math.pow(1 - t, 1.35);
    }

    // Naval explosion sea ripple rings
    for (let i = 0; i < ENEMY_RING_COUNT; i++) {
      const r = enemyRingPool[i];
      if (!r.active) continue;
      r.age += dt;
      if (r.age < 0) continue;
      if (r.age >= r.life) {
        r.active = false;
        r.mesh.visible = false;
        continue;
      }
      r.mesh.visible = true;
      const t = r.age / r.life;
      const easeOut = 1 - Math.pow(1 - t, 2.2);
      r.mesh.scale.setScalar(r.startScale + (r.endScale - r.startScale) * easeOut);
      r.mat.opacity = r.baseAlpha * Math.pow(1 - t, 1.55);
    }
  }

  /**
   * Trigger the overhauled Hollywood slow-mo crash sequence.
   * @param {{x:number,y:number,z:number}} pos Impact world position
   * @param {{x:number,y:number,z:number}} vel Aircraft momentum velocity vector
   * @param {{x:number,y:number,z:number}} hitNormal Canyon wall ricochet normal (pointing into corridor)
   * @param {Array} wreckageParts Real detached 3D jet parts from jet.detachWreckageParts()
   */
  function triggerCrash(pos, vel, hitNormal, wreckageParts = []) {
    clearWreckage();

    crashGroup.visible = true;
    crashActive = true;
    crashElapsed = 0;
    shockActive = true;

    const x = pos?.x ?? 0;
    const y = pos?.y ?? 13;
    const z = pos?.z ?? 0;
    impactX = x;
    impactY = y;
    impactZ = z;

    const vx = vel?.x ?? 0;
    const vy = vel?.y ?? 0;
    const vz = vel?.z ?? -140;

    // Normalize ricochet normal cleanly
    const nLen = Math.hypot(hitNormal?.x ?? 0, hitNormal?.y ?? 0, hitNormal?.z ?? 0) || 1;
    const nx = (hitNormal?.x ?? 1) / nLen;
    const ny = (hitNormal?.y ?? 0.15) / nLen;
    const nz = (hitNormal?.z ?? 0) / nLen;

    // Keep explosion momentum visibly dramatic without flying miles out of frame
    const vLen = Math.hypot(vx, vy, vz) || 1;
    const carryScale = Math.min(72, vLen) / vLen;
    const carryVx = vx * carryScale * 0.58 + nx * 16;
    const carryVy = vy * carryScale * 0.25 + 6;
    const carryVz = vz * carryScale * 0.58 + nz * 16;

    // Compact warm flash core (lets blazing orange fireball & wreckage dominate)
    flashCore.position.set(x + nx * 0.8, y + 0.5, z + nz * 0.8);
    flashCore.scale.set(3.2, 3.2, 1);
    flashCoreMat.opacity = 0.72;
    flashCore.visible = true;

    flashHalo.position.set(x + nx * 0.8, y + 0.5, z + nz * 0.8);
    flashHalo.scale.set(10.5, 10.5, 1);
    flashHaloMat.opacity = 0.94;
    flashHalo.visible = true;

    // Very subtle thin amber rim shockwave (zero sharp white ring)
    shockDome.position.set(x, y, z);
    shockDome.scale.setScalar(2.0);
    shockDomeAlphaU.value = 0.12;
    shockDome.visible = true;

    shockAirRing.position.set(x + nx * 1.2, y, z + nz * 1.2);
    shockAirRing.lookAt(x - carryVx, y, z - carryVz);
    shockAirRing.scale.setScalar(2.2);
    shockAirMat.opacity = 0.28;
    shockAirRing.visible = true;

    shockWaterRing.position.set(x, waterY + 0.78, z);
    shockWaterRing.scale.setScalar(3.5);
    shockWaterMat.opacity = 0.62;
    shockWaterRing.visible = true;

    // Intense pulsing warm explosion PointLight
    flashLight.position.set(x + nx * 2.5, y + 2.2, z + nz * 2.5);
    flashLight.intensity = 155;
    flashLight.visible = true;

    // Initial ocean blast plume underneath the low-altitude impact
    triggerWaterSplash(x + carryVx * 0.14, z + carryVz * 0.14, 1.35, carryVx * 0.6, carryVz * 0.6);

    // Stage 2: Rich multi-layered blazing orange-yellow-red fireball billows
    for (let i = 0; i < 36; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(randRange(-0.75, 0.98));
      const speed = i < 8 ? randRange(3, 14) : randRange(12, 44);
      const isCore = i < 8;
      const delay = isCore ? 0 : randRange(0, 0.12);
      spawnFirePuff(
        x + randRange(-2.2, 2.2),
        y + randRange(-1.4, 1.6),
        z + randRange(-2.2, 2.2),
        Math.sin(phi) * Math.cos(theta) * speed + nx * randRange(4, 18) + carryVx * 0.45,
        Math.abs(Math.cos(phi)) * speed * 0.95 + randRange(5, 16),
        Math.sin(phi) * Math.sin(theta) * speed * 0.85 + nz * randRange(4, 18) + carryVz * 0.45,
        isCore ? randRange(6.2, 9.8) : randRange(3.4, 6.2),
        isCore ? randRange(21, 30) : randRange(12.5, 22.0),
        isCore ? randRange(0.65, 0.96) : randRange(0.58, 1.15),
        delay,
        randRange(1.7, 2.9)
      );
    }

    // Stage 3: Thick billowing dark smoke columns
    for (let i = 0; i < 28; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(randRange(-0.55, 0.98));
      const speed = randRange(7, 28);
      spawnSmokePuff(
        x + randRange(-2.4, 2.4),
        y + randRange(-1.0, 2.0),
        z + randRange(-2.4, 2.4),
        Math.sin(phi) * Math.cos(theta) * speed + nx * randRange(3, 14) + carryVx * 0.36,
        Math.abs(Math.cos(phi)) * speed * 0.95 + randRange(5, 14),
        Math.sin(phi) * Math.sin(theta) * speed + nz * randRange(3, 14) + carryVz * 0.36,
        randRange(3.2, 5.2),
        randRange(13, 24),
        randRange(1.5, 2.9),
        randRange(0.04, 0.32),
        randRange(0.58, 0.85),
        i % 3 === 0
      );
    }

    // Stage 4: 64 high-velocity glowing spark/ember streaks
    for (let i = 0; i < SPARK_COUNT; i++) {
      const s = sparkPool[i];
      const theta = Math.random() * Math.PI * 2;
      const elev = randRange(-0.28, 0.92);
      const speed = randRange(28, 86);
      const c = Math.cos(elev);
      s.active = true;
      s.age = 0;
      s.life = randRange(0.38, 1.15);
      s.vx = Math.cos(theta) * c * speed + nx * randRange(10, 32) + carryVx * 0.4;
      s.vy = Math.sin(elev) * speed + randRange(6, 20);
      s.vz = Math.sin(theta) * c * speed + nz * randRange(10, 32) + carryVz * 0.4;
      s.lengthScale = randRange(0.75, 2.1);
      s.mesh.position.set(x + randRange(-1.2, 1.2), y + randRange(-0.8, 0.8), z + randRange(-1.2, 1.2));
      s.mesh.scale.set(1, 1, s.lengthScale);
      s.mat.color.setHex(i % 4 === 0 ? 0xfff8dc : i % 2 === 0 ? 0xffbb44 : 0xff6d24);
      s.mat.opacity = 1;
      s.mesh.visible = true;
    }

    // Real detached 3D jet wreckage chunks flung along momentum + wall-ricochet vector!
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
        const wVx = hasVel
          ? raw.vel.x
          : carryVx * randRange(0.88, 1.32) + nx * randRange(13, 28) + ox * blastSpeed;
        const wVy = hasVel
          ? raw.vel.y
          : carryVy + randRange(11, 26) + oy * blastSpeed * 0.55 + (i === 0 ? 5 : 0);
        const wVz = hasVel
          ? raw.vel.z
          : carryVz * randRange(0.88, 1.32) + nz * randRange(13, 28) + oz * blastSpeed;

        activeWreckage.push({
          obj,
          radius: raw.radius ?? 1.0,
          vx: wVx,
          vy: wVy,
          vz: wVz,
          rx: (randRange(-8.5, 8.5) + (sb > 0 ? 2.2 : -2.2)) * (0.75 + 0.35 * Math.abs(sb)),
          ry: randRange(-9.5, 9.5),
          rz: (randRange(-9.5, 9.5) + sb * 3.0) * (0.75 + 0.35 * Math.abs(sb)),
          age: 0,
          bounced: false,
          smokeAccum: 0
        });
      }
    }

    // Fallback metallic shrapnel shards
    for (let i = 0; i < DEBRIS_COUNT; i++) {
      const d = debrisPool[i];
      const theta = Math.random() * Math.PI * 2;
      const speed = randRange(16, 46);
      d.active = true;
      d.age = 0;
      d.life = randRange(2.2, 3.4);
      d.vx = Math.cos(theta) * speed + nx * randRange(8, 22) + carryVx * 0.65;
      d.vy = randRange(8, 30);
      d.vz = Math.sin(theta) * speed + nz * randRange(8, 22) + carryVz * 0.65;
      d.rx = randRange(-14, 14);
      d.ry = randRange(-14, 14);
      d.rz = randRange(-14, 14);
      d.scale = randRange(0.5, 1.35);
      d.bounced = false;
      d.mesh.position.set(x + randRange(-1.8, 1.8), y + randRange(-0.8, 0.8), z + randRange(-1.8, 1.8));
      d.mesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
      d.mesh.scale.setScalar(d.scale);
      d.mesh.visible = true;
    }
  }

  /**
   * Advance crash animation by simulation dt (already scaled by slow-mo timeScale!).
   */
  function updateCrash(simDt) {
    if (!crashActive) return;

    crashElapsed += simDt;
    let anyAlive = false;

    // Flash core & halo (compact punch so blazing orange fireball & wreckage dominate)
    if (flashCore.visible) {
      const t = Math.min(1, crashElapsed / 0.12);
      const s = 3.2 + (1 - Math.pow(1 - t, 3)) * 10;
      flashCore.scale.set(s, s, 1);
      flashCoreMat.opacity = Math.pow(1 - t, 2.2) * 0.72;
      if (t >= 1) flashCore.visible = false;
      else anyAlive = true;
    }

    if (flashHalo.visible) {
      const t = Math.min(1, crashElapsed / 0.32);
      const s = 10.5 + (1 - Math.pow(1 - t, 2.4)) * 24;
      flashHalo.scale.set(s, s, 1);
      flashHaloMat.opacity = Math.pow(1 - t, 1.7) * 0.94;
      if (t >= 1) flashHalo.visible = false;
      else anyAlive = true;
    }

    // Pulsing explosion light illuminating islands & water
    if (flashLight.visible) {
      const t = Math.min(1, crashElapsed / 1.05);
      const flicker = 0.85 + 0.15 * Math.sin(crashElapsed * 58) + 0.1 * Math.cos(crashElapsed * 39);
      flashLight.intensity = 155 * Math.pow(1 - t, 1.9) * flicker;
      if (t >= 1) {
        flashLight.intensity = 0;
        flashLight.visible = false;
      } else {
        anyAlive = true;
      }
    }

    // Subtle thin amber rim shockwave shell & rings
    if (shockActive) {
      const td = Math.min(1, crashElapsed / 0.3);
      const easeD = 1 - Math.pow(1 - td, 3);
      shockDome.scale.setScalar(2.0 + easeD * 28);
      shockDomeAlphaU.value = Math.pow(1 - td, 1.8) * 0.12;
      if (td >= 1) {
        shockDomeAlphaU.value = 0;
        shockDome.visible = false;
      }

      const ta = Math.min(1, crashElapsed / 0.42);
      shockAirRing.scale.setScalar(2.2 + (1 - Math.pow(1 - ta, 3)) * 30);
      shockAirMat.opacity = Math.pow(1 - ta, 1.55) * 0.28;
      if (ta >= 1) shockAirRing.visible = false;

      const tw = Math.min(1, crashElapsed / 0.72);
      shockWaterRing.scale.setScalar(3.5 + (1 - Math.pow(1 - tw, 2.2)) * 46);
      shockWaterMat.opacity = Math.pow(1 - tw, 1.5) * 0.62;
      if (tw >= 1) shockWaterRing.visible = false;

      if (tw >= 1) shockActive = false;
      else anyAlive = true;
    }

    // Fireball billows
    for (let i = 0; i < FIRE_COUNT; i++) {
      const p = firePool[i];
      if (!p.active) continue;
      p.age += simDt;
      if (p.age < p.delay) {
        anyAlive = true;
        continue;
      }
      const localAge = p.age - p.delay;
      if (localAge >= p.life) {
        p.active = false;
        p.sprite.visible = false;
        continue;
      }
      anyAlive = true;
      p.sprite.visible = true;
      const t = localAge / p.life;
      const damp = Math.exp(-p.drag * simDt);
      p.vx *= damp;
      p.vy = p.vy * damp + p.buoyancy * simDt;
      p.vz *= damp;
      p.sprite.position.x += p.vx * simDt;
      p.sprite.position.y += p.vy * simDt;
      p.sprite.position.z += p.vz * simDt;

      const easeOut = 1 - (1 - t) * (1 - t);
      const scale = p.startScale + (p.endScale - p.startScale) * easeOut;
      p.sprite.scale.set(scale, scale, 1);

      if (t < 0.18) {
        tmpColor.copy(colWhiteHot).lerp(colGold, t / 0.18);
      } else if (t < 0.48) {
        tmpColor.copy(colGold).lerp(colOrange, (t - 0.18) / 0.3);
      } else {
        tmpColor.copy(colOrange).lerp(colCrimson, (t - 0.48) / 0.52);
      }
      p.mat.color.copy(tmpColor);
      p.mat.opacity = t < 0.12 ? 1 : Math.pow(1 - (t - 0.12) / 0.88, 1.45);
    }

    // Smoke columns
    for (let i = 0; i < SMOKE_COUNT; i++) {
      const p = smokePool[i];
      if (!p.active) continue;
      p.age += simDt;
      if (p.age < p.delay) {
        anyAlive = true;
        continue;
      }
      const localAge = p.age - p.delay;
      if (localAge >= p.life) {
        p.active = false;
        p.sprite.visible = false;
        continue;
      }
      anyAlive = true;
      p.sprite.visible = true;
      const t = localAge / p.life;
      const damp = Math.exp(-p.drag * simDt);
      p.vx *= damp;
      p.vy = p.vy * damp + p.buoyancy * simDt;
      p.vz *= damp;
      p.sprite.position.x += p.vx * simDt;
      p.sprite.position.y += p.vy * simDt;
      p.sprite.position.z += p.vz * simDt;

      const easeOut = 1 - Math.pow(1 - t, 2.2);
      const scale = p.startScale + (p.endScale - p.startScale) * easeOut;
      p.sprite.scale.set(scale, scale, 1);

      if (p.hot && t < 0.32) {
        tmpColor.copy(colOrange).lerp(colSmokeHot, t / 0.32);
      } else {
        tmpColor.copy(colSmokeDark).lerp(colSmokeMid, t * 0.82);
      }
      p.mat.color.copy(tmpColor);
      const fadeIn = Math.min(1, t / 0.12);
      const fadeOut = Math.pow(1 - t, 1.35);
      p.mat.opacity = p.baseAlpha * fadeIn * fadeOut;
    }

    // Real detached 3D jet parts (skip/bounce on water once + giant splash plume!)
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

      // Trailing smoke & occasional glowing embers off flying aircraft sections
      if (w.age < 2.4 && w.obj.position.y > waterY + 0.6) {
        w.smokeAccum += simDt * 11;
        while (w.smokeAccum >= 1) {
          w.smokeAccum -= 1;
          spawnSmokePuff(
            w.obj.position.x,
            w.obj.position.y,
            w.obj.position.z,
            randRange(-2, 2),
            randRange(2, 6),
            randRange(-2, 2),
            1.6,
            8.5,
            randRange(0.9, 1.5),
            0,
            0.55,
            i % 2 === 0 && w.age < 0.7
          );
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
          triggerWaterSplash(w.obj.position.x, w.obj.position.z, 1.05, w.vx, w.vz);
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

    // Metallic debris shards
    for (let i = 0; i < DEBRIS_COUNT; i++) {
      const d = debrisPool[i];
      if (!d.active) continue;
      d.age += simDt;
      if (d.age >= d.life) {
        d.active = false;
        d.mesh.visible = false;
        continue;
      }
      anyAlive = true;
      d.vy += GRAVITY * simDt;
      d.mesh.position.x += d.vx * simDt;
      d.mesh.position.y += d.vy * simDt;
      d.mesh.position.z += d.vz * simDt;

      if (d.mesh.position.y <= waterY + 0.4) {
        if (!d.bounced) {
          d.bounced = true;
          d.mesh.position.y = waterY + 0.42;
          d.vy = Math.max(4.0, Math.abs(d.vy) * 0.34);
          d.vx *= 0.62;
          d.vz *= 0.62;
          if (i % 5 === 0) {
            triggerWaterSplash(d.mesh.position.x, d.mesh.position.z, 0.55, d.vx, d.vz);
          }
        } else {
          d.mesh.position.y = waterY + 0.2;
          d.vy = 0;
          d.vx *= Math.exp(-3.0 * simDt);
          d.vz *= Math.exp(-3.0 * simDt);
        }
      }

      d.mesh.rotation.x += d.rx * simDt;
      d.mesh.rotation.y += d.ry * simDt;
      d.mesh.rotation.z += d.rz * simDt;
      const t = d.age / d.life;
      if (t > 0.74) {
        d.mesh.scale.setScalar(d.scale * (1 - (t - 0.74) / 0.26));
      }
    }

    // Water splash plumes
    for (let i = 0; i < SPLASH_COUNT; i++) {
      const p = splashPool[i];
      if (!p.active) continue;
      p.age += simDt;
      if (p.age >= p.life) {
        p.active = false;
        p.sprite.visible = false;
        continue;
      }
      anyAlive = true;
      const t = p.age / p.life;
      p.vy += GRAVITY * p.gravityScale * simDt;
      p.vx *= Math.exp(-1.2 * simDt);
      p.vz *= Math.exp(-1.2 * simDt);
      p.sprite.position.x += p.vx * simDt;
      p.sprite.position.y = Math.max(waterY + 0.3, p.sprite.position.y + p.vy * simDt);
      p.sprite.position.z += p.vz * simDt;
      const easeOut = 1 - Math.pow(1 - t, 2.0);
      const s = p.startScale + (p.endScale - p.startScale) * easeOut;
      p.sprite.scale.set(s * 0.92, s * 1.25, 1);
      p.mat.opacity = p.baseAlpha * Math.pow(1 - t, 1.35);
    }

    // Expanding concentric ocean ripple rings
    for (let i = 0; i < WATER_RING_COUNT; i++) {
      const r = waterRingPool[i];
      if (!r.active) continue;
      r.age += simDt;
      if (r.age < 0) {
        anyAlive = true;
        continue;
      }
      if (r.age >= r.life) {
        r.active = false;
        r.mesh.visible = false;
        continue;
      }
      anyAlive = true;
      r.mesh.visible = true;
      const t = r.age / r.life;
      const easeOut = 1 - Math.pow(1 - t, 2.2);
      r.mesh.scale.setScalar(r.startScale + (r.endScale - r.startScale) * easeOut);
      r.mat.opacity = r.baseAlpha * Math.pow(1 - t, 1.6);
    }

    // Glowing spark/ember streaks
    for (let i = 0; i < SPARK_COUNT; i++) {
      const s = sparkPool[i];
      if (!s.active) continue;
      s.age += simDt;
      if (s.age >= s.life) {
        s.active = false;
        s.mesh.visible = false;
        continue;
      }
      anyAlive = true;
      const t = s.age / s.life;
      s.vy += GRAVITY * 0.72 * simDt;
      s.mesh.position.x += s.vx * simDt;
      s.mesh.position.y += s.vy * simDt;
      s.mesh.position.z += s.vz * simDt;

      if (s.mesh.position.y < waterY + 0.15 && s.vy < 0) {
        s.mesh.position.y = waterY + 0.18;
        s.vy = -s.vy * 0.25;
        s.vx *= 0.65;
        s.vz *= 0.65;
      }

      tmpDir.set(s.vx, s.vy, s.vz);
      if (tmpDir.lengthSq() > 0.001) {
        tmpDir.normalize();
        tmpQuat.setFromUnitVectors(sparkAxis, tmpDir);
        s.mesh.quaternion.copy(tmpQuat);
      }
      s.mat.opacity = Math.pow(1 - t, 1.25);
    }

    if (!anyAlive) {
      crashActive = false;
    }
  }

  function getImpactCenter(out) {
    if (out) return out.set(impactX, impactY, impactZ);
    return { x: impactX, y: impactY, z: impactZ };
  }

  function reset() {
    crashActive = false;
    crashElapsed = 0;
    shockActive = false;
    sprayAccum = 0;
    scrapeAccum = 0;
    crashGroup.visible = false;
    clearWreckage();

    flashCore.visible = false;
    flashHalo.visible = false;
    shockDomeAlphaU.value = 0;
    shockDome.visible = false;
    shockAirRing.visible = false;
    shockWaterRing.visible = false;
    flashLight.intensity = 0;
    flashLight.visible = false;

    for (let i = 0; i < SPRAY_COUNT; i++) {
      sprayPool[i].active = false;
      sprayPool[i].sprite.visible = false;
    }
    for (let i = 0; i < SCRAPE_COUNT; i++) {
      scrapePool[i].active = false;
      scrapePool[i].mesh.visible = false;
    }
    for (let i = 0; i < FIRE_COUNT; i++) {
      firePool[i].active = false;
      firePool[i].sprite.visible = false;
    }
    for (let i = 0; i < SMOKE_COUNT; i++) {
      smokePool[i].active = false;
      smokePool[i].sprite.visible = false;
    }
    for (let i = 0; i < SPLASH_COUNT; i++) {
      splashPool[i].active = false;
      splashPool[i].sprite.visible = false;
    }
    for (let i = 0; i < WATER_RING_COUNT; i++) {
      waterRingPool[i].active = false;
      waterRingPool[i].mesh.visible = false;
    }
    for (let i = 0; i < SPARK_COUNT; i++) {
      sparkPool[i].active = false;
      sparkPool[i].mesh.visible = false;
    }
    for (let i = 0; i < DEBRIS_COUNT; i++) {
      debrisPool[i].active = false;
      debrisPool[i].mesh.visible = false;
    }

    enemyLightLife = 0;
    enemyFlashLight.intensity = 0;
    enemyFlashLight.visible = false;
    for (let i = 0; i < MISSILE_SMOKE_COUNT; i++) {
      missileSmokePool[i].active = false;
      missileSmokePool[i].sprite.visible = false;
    }
    for (let i = 0; i < ENEMY_FIRE_COUNT; i++) {
      enemyFirePool[i].active = false;
      enemyFirePool[i].sprite.visible = false;
    }
    for (let i = 0; i < ENEMY_SMOKE_COUNT; i++) {
      enemySmokePool[i].active = false;
      enemySmokePool[i].sprite.visible = false;
    }
    for (let i = 0; i < ENEMY_SPARK_COUNT; i++) {
      enemySparkPool[i].active = false;
      enemySparkPool[i].mesh.visible = false;
    }
    for (let i = 0; i < ENEMY_SPLASH_COUNT; i++) {
      enemySplashPool[i].active = false;
      enemySplashPool[i].sprite.visible = false;
    }
    for (let i = 0; i < ENEMY_RING_COUNT; i++) {
      enemyRingPool[i].active = false;
      enemyRingPool[i].mesh.visible = false;
    }
  }

  function dispose() {
    reset();
    scene.remove(flightGroup);
    scene.remove(combatGroup);
    scene.remove(crashGroup);

    for (let i = 0; i < SPRAY_COUNT; i++) sprayPool[i].mat.dispose();
    for (let i = 0; i < SCRAPE_COUNT; i++) scrapePool[i].mat.dispose();
    for (let i = 0; i < FIRE_COUNT; i++) firePool[i].mat.dispose();
    for (let i = 0; i < SMOKE_COUNT; i++) smokePool[i].mat.dispose();
    for (let i = 0; i < SPLASH_COUNT; i++) splashPool[i].mat.dispose();
    for (let i = 0; i < WATER_RING_COUNT; i++) waterRingPool[i].mat.dispose();
    for (let i = 0; i < SPARK_COUNT; i++) sparkPool[i].mat.dispose();

    for (let i = 0; i < MISSILE_SMOKE_COUNT; i++) missileSmokePool[i].mat.dispose();
    for (let i = 0; i < ENEMY_FIRE_COUNT; i++) enemyFirePool[i].mat.dispose();
    for (let i = 0; i < ENEMY_SMOKE_COUNT; i++) enemySmokePool[i].mat.dispose();
    for (let i = 0; i < ENEMY_SPARK_COUNT; i++) enemySparkPool[i].mat.dispose();
    for (let i = 0; i < ENEMY_SPLASH_COUNT; i++) enemySplashPool[i].mat.dispose();
    for (let i = 0; i < ENEMY_RING_COUNT; i++) enemyRingPool[i].mat.dispose();
    enemySparkGeo.dispose();

    scrapeGeo.dispose();
    domeGeo.dispose();
    ringGeo.dispose();
    sparkGeo.dispose();
    flashCoreMat.dispose();
    flashHaloMat.dispose();
    shockDomeMat.dispose();
    shockAirMat.dispose();
    shockWaterMat.dispose();

    for (let i = 0; i < shardGeos.length; i++) shardGeos[i].dispose();
    for (let i = 0; i < shardMats.length; i++) shardMats[i].dispose();

    if (ownsSoftTex) softTex.dispose();
    if (ownsRingTex) ringTex.dispose();
    if (ownsSparkTex) sparkTex.dispose();
  }

  return {
    updateFlightEffects,
    spawnSmokePuff: spawnMissileSmokePuff,
    spawnEnemyExplosion,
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
