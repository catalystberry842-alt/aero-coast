import { COLORS } from './config.js';

function createFallbackSoftTexture(THREE) {
  const size = 64;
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
  grad.addColorStop(0.35, 'rgba(255, 245, 225, 0.85)');
  grad.addColorStop(0.7, 'rgba(255, 210, 160, 0.25)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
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
    // Taper corners unevenly so shards read as bent aircraft skin/panels
    const skew = 0.72 + ((i * 37) % 10) * 0.055;
    pos.setXYZ(i, px * skew, py * (i % 2 === 0 ? 0.85 : 1.1), pz * (0.8 + ((i * 19) % 7) * 0.06));
  }
  geo.computeVertexNormals();
  return geo;
}

export function createCrashEffects(THREE, scene, textures) {
  const group = new THREE.Group();
  group.name = 'crash_effects';
  group.visible = false;
  scene.add(group);

  const ownsSoftTex = !textures || !textures.softParticle;
  const softTex = ownsSoftTex ? createFallbackSoftTexture(THREE) : textures.softParticle;

  const GRAVITY = -32;
  const WATER_Y = 0.3;

  // Color ramp helpers (pre-allocated to avoid GC during updates)
  const colCore = new THREE.Color(0xfff4c2);
  const colOrange = new THREE.Color(0xff7e26);
  const colCrimson = new THREE.Color(0xc83214);
  const colSmokeDark = new THREE.Color(0x282b30);
  const colSmokeMid = new THREE.Color(0x565c63);
  const tmpColor = new THREE.Color();

  // --- Fireball pool (additive glowing sprites) ---
  const FIRE_COUNT = 22;
  const firePool = [];
  for (let i = 0; i < FIRE_COUNT; i++) {
    const mat = new THREE.SpriteMaterial({
      map: softTex,
      color: 0xffb84d,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const sprite = new THREE.Sprite(mat);
    sprite.visible = false;
    group.add(sprite);
    firePool.push({
      sprite,
      mat,
      active: false,
      age: 0,
      life: 0.6,
      vx: 0,
      vy: 0,
      vz: 0,
      startScale: 1,
      endScale: 8,
      drag: 2.2
    });
  }

  // --- Dark smoke pool (normal-blended billowing sprites) ---
  const SMOKE_COUNT = 26;
  const smokePool = [];
  for (let i = 0; i < SMOKE_COUNT; i++) {
    const mat = new THREE.SpriteMaterial({
      map: softTex,
      color: 0x30343a,
      transparent: true,
      opacity: 0,
      depthWrite: false
    });
    const sprite = new THREE.Sprite(mat);
    sprite.visible = false;
    group.add(sprite);
    smokePool.push({
      sprite,
      mat,
      active: false,
      age: 0,
      life: 1.6,
      delay: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      startScale: 2,
      endScale: 14,
      drag: 1.4,
      baseAlpha: 0.72
    });
  }

  // --- Metallic debris shards ---
  const DEBRIS_COUNT = 28;
  const shardGeos = [
    createShardGeometry(THREE, 1.4, 0.22, 1.8),
    createShardGeometry(THREE, 0.9, 0.35, 1.1),
    createShardGeometry(THREE, 1.9, 0.16, 0.75)
  ];
  const shardMats = [
    new THREE.MeshStandardMaterial({
      color: COLORS.JET_PRIMARY ?? 0xe8edf2,
      metalness: 0.68,
      roughness: 0.34,
      side: THREE.DoubleSide
    }),
    new THREE.MeshStandardMaterial({
      color: COLORS.JET_SPINE ?? 0x38424d,
      metalness: 0.62,
      roughness: 0.44,
      side: THREE.DoubleSide
    }),
    new THREE.MeshStandardMaterial({
      color: COLORS.JET_ACCENT ?? 0xf05028,
      metalness: 0.35,
      roughness: 0.38,
      side: THREE.DoubleSide
    })
  ];

  const debrisPool = [];
  for (let i = 0; i < DEBRIS_COUNT; i++) {
    const mesh = new THREE.Mesh(
      shardGeos[i % shardGeos.length],
      shardMats[i % 5 === 0 ? 2 : i % 3 === 0 ? 1 : 0]
    );
    mesh.visible = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    group.add(mesh);
    debrisPool.push({
      mesh,
      active: false,
      age: 0,
      life: 2.2,
      vx: 0,
      vy: 0,
      vz: 0,
      rx: 0,
      ry: 0,
      rz: 0,
      scale: 1
    });
  }

  // --- Hot spark streaks ---
  const SPARK_COUNT = 20;
  const sparkGeo = new THREE.BoxGeometry(0.14, 0.14, 1.6);
  const sparkMat = new THREE.MeshBasicMaterial({
    color: 0xffd27a,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const sparkPool = [];
  const sparkDir = new THREE.Vector3();
  const sparkUp = new THREE.Vector3(0, 0, 1);
  for (let i = 0; i < SPARK_COUNT; i++) {
    const mesh = new THREE.Mesh(sparkGeo, sparkMat);
    mesh.visible = false;
    group.add(mesh);
    sparkPool.push({
      mesh,
      active: false,
      age: 0,
      life: 0.7,
      vx: 0,
      vy: 0,
      vz: 0
    });
  }

  // --- Expanding shockwave rings ---
  const shockGeo = new THREE.RingGeometry(0.8, 1.0, 48);
  const shockMat1 = new THREE.MeshBasicMaterial({
    color: 0xffe4b5,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const shockRing1 = new THREE.Mesh(shockGeo, shockMat1);
  shockRing1.visible = false;
  group.add(shockRing1);

  const shockMat2 = new THREE.MeshBasicMaterial({
    color: 0xff9b4a,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const shockRing2 = new THREE.Mesh(shockGeo, shockMat2);
  shockRing2.visible = false;
  group.add(shockRing2);

  // Subtle transient impact flash light illuminating nearby water/cliff
  const flashLight = new THREE.PointLight(0xff9c44, 0, 95, 1.8);
  flashLight.visible = false;
  group.add(flashLight);

  let active = false;
  let elapsed = 0;
  let shockActive = false;

  function randRange(min, max) {
    return min + Math.random() * (max - min);
  }

  function trigger(x, y, z, vx = 0) {
    group.visible = true;
    active = true;
    elapsed = 0;
    shockActive = true;

    // Slight forward drift so explosion lingers clearly ahead of the chase camera
    const carryVx = vx * 0.25;
    const carryVz = -16;

    // Flash light
    flashLight.position.set(x, y + 1.5, z);
    flashLight.intensity = 28;
    flashLight.visible = true;

    // Shockwave rings (vertical facing chase cam + horizontal blast)
    shockRing1.position.set(x, y, z + 0.5);
    shockRing1.rotation.set(0, 0, 0);
    shockRing1.scale.set(1, 1, 1);
    shockMat1.opacity = 0.92;
    shockRing1.visible = true;

    shockRing2.position.set(x, y, z);
    shockRing2.rotation.set(-Math.PI * 0.5, 0, 0);
    shockRing2.scale.set(1, 1, 1);
    shockMat2.opacity = 0.72;
    shockRing2.visible = true;

    // Fireball puffs
    for (let i = 0; i < firePool.length; i++) {
      const p = firePool[i];
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(randRange(-0.8, 0.95));
      const speed = i < 4 ? randRange(2, 7) : randRange(8, 28);
      p.active = true;
      p.age = 0;
      p.life = i < 4 ? randRange(0.45, 0.65) : randRange(0.38, 0.85);
      p.vx = Math.sin(phi) * Math.cos(theta) * speed + carryVx;
      p.vy = Math.abs(Math.cos(phi)) * speed * 0.85 + randRange(2, 9);
      p.vz = Math.sin(phi) * Math.sin(theta) * speed * 0.7 + carryVz * 0.6;
      p.startScale = i < 4 ? randRange(3.5, 5.5) : randRange(1.8, 3.8);
      p.endScale = i < 4 ? randRange(14, 19) : randRange(7.5, 13.5);
      p.drag = randRange(1.9, 3.2);
      p.sprite.position.set(
        x + randRange(-1.2, 1.2),
        y + randRange(-0.8, 0.8),
        z + randRange(-1.2, 1.2)
      );
      p.sprite.scale.set(p.startScale, p.startScale, 1);
      p.mat.color.copy(colCore);
      p.mat.opacity = 1;
      p.sprite.visible = true;
    }

    // Billowing smoke puffs
    for (let i = 0; i < smokePool.length; i++) {
      const p = smokePool[i];
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(randRange(-0.6, 0.95));
      const speed = randRange(5, 21);
      p.active = true;
      p.age = 0;
      p.delay = randRange(0.02, 0.24);
      p.life = randRange(1.3, 2.35);
      p.vx = Math.sin(phi) * Math.cos(theta) * speed + carryVx * 0.7;
      p.vy = Math.abs(Math.cos(phi)) * speed * 0.9 + randRange(4, 11);
      p.vz = Math.sin(phi) * Math.sin(theta) * speed * 0.75 + carryVz * 0.45;
      p.startScale = randRange(2.4, 4.2);
      p.endScale = randRange(11, 18.5);
      p.drag = randRange(1.1, 1.9);
      p.baseAlpha = randRange(0.55, 0.82);
      p.sprite.position.set(
        x + randRange(-1.8, 1.8),
        y + randRange(-0.8, 1.2),
        z + randRange(-1.8, 1.8)
      );
      p.sprite.scale.set(p.startScale, p.startScale, 1);
      p.mat.color.copy(colSmokeDark);
      p.mat.opacity = 0;
      p.sprite.visible = false;
    }

    // Metallic jet debris shards
    for (let i = 0; i < debrisPool.length; i++) {
      const d = debrisPool[i];
      const theta = Math.random() * Math.PI * 2;
      const speed = randRange(11, 34);
      d.active = true;
      d.age = 0;
      d.life = randRange(1.8, 2.8);
      d.vx = Math.cos(theta) * speed + carryVx * 1.1;
      d.vy = randRange(8, 26);
      d.vz = Math.sin(theta) * speed * 0.75 + carryVz * 0.9;
      d.rx = randRange(-11, 11);
      d.ry = randRange(-11, 11);
      d.rz = randRange(-11, 11);
      d.scale = randRange(0.55, 1.25);
      d.mesh.position.set(
        x + randRange(-1.6, 1.6),
        y + randRange(-0.5, 0.7),
        z + randRange(-1.6, 1.6)
      );
      d.mesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
      d.mesh.scale.setScalar(d.scale);
      d.mesh.visible = true;
    }

    // Sparks
    for (let i = 0; i < sparkPool.length; i++) {
      const s = sparkPool[i];
      const theta = Math.random() * Math.PI * 2;
      const speed = randRange(24, 52);
      s.active = true;
      s.age = 0;
      s.life = randRange(0.35, 0.85);
      s.vx = Math.cos(theta) * speed + carryVx;
      s.vy = randRange(5, 28);
      s.vz = Math.sin(theta) * speed * 0.75 + carryVz;
      s.mesh.position.set(x, y, z);
      s.mesh.scale.set(1, 1, randRange(0.8, 1.9));
      s.mesh.visible = true;
    }
    sparkMat.opacity = 0.95;
  }

  function update(dt) {
    if (!active) return;

    elapsed += dt;
    let anyAlive = false;

    // Flash light decay
    if (flashLight.visible) {
      const t = Math.min(1, elapsed / 0.36);
      flashLight.intensity = 28 * (1 - t) * (1 - t);
      if (t >= 1) {
        flashLight.intensity = 0;
        flashLight.visible = false;
      } else {
        anyAlive = true;
      }
    }

    // Shockwave rings
    if (shockActive) {
      const t1 = Math.min(1, elapsed / 0.42);
      const ease1 = 1 - Math.pow(1 - t1, 3);
      const s1 = 1 + ease1 * 21;
      shockRing1.scale.set(s1, s1, 1);
      shockMat1.opacity = (1 - t1) * 0.85;

      const t2 = Math.min(1, elapsed / 0.55);
      const ease2 = 1 - Math.pow(1 - t2, 2.5);
      const s2 = 1 + ease2 * 26;
      shockRing2.scale.set(s2, s2, 1);
      shockMat2.opacity = (1 - t2) * 0.6;

      if (t2 >= 1) {
        shockRing1.visible = false;
        shockRing2.visible = false;
        shockActive = false;
      } else {
        anyAlive = true;
      }
    }

    // Fireball update
    for (let i = 0; i < firePool.length; i++) {
      const p = firePool[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        p.sprite.visible = false;
        continue;
      }
      anyAlive = true;
      const t = p.age / p.life;
      const damp = Math.exp(-p.drag * dt);
      p.vx *= damp;
      p.vy = p.vy * damp + 5.5 * dt;
      p.vz *= damp;
      p.sprite.position.x += p.vx * dt;
      p.sprite.position.y += p.vy * dt;
      p.sprite.position.z += p.vz * dt;

      const easeOut = 1 - (1 - t) * (1 - t);
      const scale = p.startScale + (p.endScale - p.startScale) * easeOut;
      p.sprite.scale.set(scale, scale, 1);

      if (t < 0.28) {
        tmpColor.copy(colCore).lerp(colOrange, t / 0.28);
      } else {
        tmpColor.copy(colOrange).lerp(colCrimson, (t - 0.28) / 0.72);
      }
      p.mat.color.copy(tmpColor);
      p.mat.opacity = t < 0.12 ? 1 : Math.pow(1 - (t - 0.12) / 0.88, 1.5);
    }

    // Smoke update
    for (let i = 0; i < smokePool.length; i++) {
      const p = smokePool[i];
      if (!p.active) continue;
      p.age += dt;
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
      const damp = Math.exp(-p.drag * dt);
      p.vx *= damp;
      p.vy = p.vy * damp + 4.5 * dt;
      p.vz *= damp;
      p.sprite.position.x += p.vx * dt;
      p.sprite.position.y += p.vy * dt;
      p.sprite.position.z += p.vz * dt;

      const easeOut = 1 - Math.pow(1 - t, 2.2);
      const scale = p.startScale + (p.endScale - p.startScale) * easeOut;
      p.sprite.scale.set(scale, scale, 1);

      tmpColor.copy(colSmokeDark).lerp(colSmokeMid, t * 0.85);
      p.mat.color.copy(tmpColor);
      const fadeIn = Math.min(1, t / 0.14);
      const fadeOut = Math.pow(1 - t, 1.4);
      p.mat.opacity = p.baseAlpha * fadeIn * fadeOut;
    }

    // Debris shards update
    for (let i = 0; i < debrisPool.length; i++) {
      const d = debrisPool[i];
      if (!d.active) continue;
      d.age += dt;
      if (d.age >= d.life) {
        d.active = false;
        d.mesh.visible = false;
        continue;
      }
      anyAlive = true;
      d.vy += GRAVITY * dt;
      d.mesh.position.x += d.vx * dt;
      d.mesh.position.y += d.vy * dt;
      d.mesh.position.z += d.vz * dt;

      if (d.mesh.position.y < WATER_Y) {
        d.mesh.position.y = WATER_Y;
        d.vy = Math.abs(d.vy) * 0.12;
        d.vx *= 0.65;
        d.vz *= 0.65;
        d.rx *= 0.5;
        d.rz *= 0.5;
      }

      d.mesh.rotation.x += d.rx * dt;
      d.mesh.rotation.y += d.ry * dt;
      d.mesh.rotation.z += d.rz * dt;

      const t = d.age / d.life;
      if (t > 0.72) {
        d.mesh.scale.setScalar(d.scale * (1 - (t - 0.72) / 0.28));
      }
    }

    // Spark streaks update
    let anySpark = false;
    for (let i = 0; i < sparkPool.length; i++) {
      const s = sparkPool[i];
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        s.mesh.visible = false;
        continue;
      }
      anyAlive = true;
      anySpark = true;
      s.vy += GRAVITY * 0.7 * dt;
      s.mesh.position.x += s.vx * dt;
      s.mesh.position.y += s.vy * dt;
      s.mesh.position.z += s.vz * dt;

      sparkDir.set(s.vx, s.vy, s.vz).normalize();
      s.mesh.quaternion.setFromUnitVectors(sparkUp, sparkDir);
    }
    if (anySpark) {
      sparkMat.opacity = Math.max(0, 1 - elapsed / 0.85);
    }

    if (!anyAlive) {
      active = false;
      group.visible = false;
    }
  }

  function reset() {
    active = false;
    elapsed = 0;
    shockActive = false;
    group.visible = false;
    flashLight.intensity = 0;
    flashLight.visible = false;
    shockRing1.visible = false;
    shockRing2.visible = false;

    for (let i = 0; i < firePool.length; i++) {
      firePool[i].active = false;
      firePool[i].sprite.visible = false;
      firePool[i].mat.opacity = 0;
    }
    for (let i = 0; i < smokePool.length; i++) {
      smokePool[i].active = false;
      smokePool[i].sprite.visible = false;
      smokePool[i].mat.opacity = 0;
    }
    for (let i = 0; i < debrisPool.length; i++) {
      debrisPool[i].active = false;
      debrisPool[i].mesh.visible = false;
    }
    for (let i = 0; i < sparkPool.length; i++) {
      sparkPool[i].active = false;
      sparkPool[i].mesh.visible = false;
    }
  }

  function dispose() {
    reset();
    scene.remove(group);

    for (let i = 0; i < firePool.length; i++) {
      firePool[i].mat.dispose();
    }
    for (let i = 0; i < smokePool.length; i++) {
      smokePool[i].mat.dispose();
    }
    for (let i = 0; i < shardGeos.length; i++) {
      shardGeos[i].dispose();
    }
    for (let i = 0; i < shardMats.length; i++) {
      shardMats[i].dispose();
    }
    sparkGeo.dispose();
    sparkMat.dispose();
    shockGeo.dispose();
    shockMat1.dispose();
    shockMat2.dispose();
    if (ownsSoftTex) {
      softTex.dispose();
    }
  }

  return {
    trigger,
    update,
    reset,
    dispose
  };
}
