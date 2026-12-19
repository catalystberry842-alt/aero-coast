import * as THREE from 'three/webgpu';
import './style.css';
import { WORLD, JET, CAMERA, COLORS, STORAGE_KEYS } from './config.js';
import { BIOMES } from './biomes.js';
import { createTrack } from './track.js';
import { createTextures, disposeTextures } from './textures.js';
import { createJet } from './jet.js';
import { createEnvironment } from './environment.js';
import { createCombat } from './combat.js';
import { createAudio } from './audio.js';
import { createEffects } from './effects.js';

// --- DOM Elements ---
const canvas = document.getElementById('game-canvas');
const speedVignetteEl = document.getElementById('speed-vignette');
const damageVignetteEl = document.getElementById('damage-vignette');
const flashOverlay = document.getElementById('flash-overlay');
const titleScreen = document.getElementById('title-screen');
const hud = document.getElementById('hud');
const targetOverlayEl = document.getElementById('target-overlay');
const crosshairEl = document.getElementById('crosshair');
const hpBarFillEl = document.getElementById('hp-bar-fill');
const gameoverScreen = document.getElementById('gameover-screen');
const distanceValueEl = document.getElementById('distance-value');
const speedValueEl = document.getElementById('speed-value');
const killsValueEl = document.getElementById('kills-value');
const biomeToastEl = document.getElementById('biome-toast');
const finalDistanceEl = document.getElementById('final-distance');
const bestDistanceEl = document.getElementById('best-distance');
const gameoverKillsEl = document.getElementById('gameover-kills');
const gameoverBiomeEl = document.getElementById('gameover-biome');
const newBestBadgeEl = document.getElementById('new-best-badge');
const btnPlay = document.getElementById('btn-play');
const btnRestart = document.getElementById('btn-restart');
const btnLeft = document.getElementById('btn-left');
const btnRight = document.getElementById('btn-right');

const rootStyle = document.documentElement.style;

// --- Storage Helpers ---
function loadIntStorage(key) {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function saveIntStorage(key, value) {
  if (!key) return;
  try {
    window.localStorage.setItem(key, String(Math.max(0, Math.floor(value))));
  } catch {
    // Ignore storage errors gracefully
  }
}

const numberFormatter = new Intl.NumberFormat('en-US');

function formatMeters(meters) {
  return numberFormatter.format(Math.max(0, Math.floor(meters)));
}

function wrapAngleDiff(target, current) {
  let d = target - current;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

const isSmallOrTouch = () =>
  window.matchMedia('(pointer: coarse)').matches ||
  Math.min(window.innerWidth, window.innerHeight) < 768;

function getTargetDpr() {
  const raw = window.devicePixelRatio || 1;
  return Math.min(raw, isSmallOrTouch() ? 1.75 : 2.0);
}

// --- Pooled Projected Combat Target Marker DOM (zero innerHTML thrashing!) ---
function createTargetMarkerPool(container, maxCount = 14) {
  const pool = [];
  if (!container) return { update: () => {}, clear: () => {} };

  for (let i = 0; i < maxCount; i++) {
    const root = document.createElement('div');
    root.className = 'target-marker is-unlocked';
    root.style.display = 'none';

    const box = document.createElement('div');
    box.className = 'target-box';

    const tl = document.createElement('span');
    tl.className = 'target-bracket tl';
    const tr = document.createElement('span');
    tr.className = 'target-bracket tr';
    const bl = document.createElement('span');
    bl.className = 'target-bracket bl';
    const br = document.createElement('span');
    br.className = 'target-bracket br';

    const hp = document.createElement('div');
    hp.className = 'enemy-hp';
    const hpFill = document.createElement('div');
    hpFill.className = 'enemy-hp-fill';
    hp.appendChild(hpFill);

    box.appendChild(tl);
    box.appendChild(tr);
    box.appendChild(bl);
    box.appendChild(br);
    box.appendChild(hp);
    root.appendChild(box);
    container.appendChild(root);

    pool.push({ root, box, hpFill, visible: false });
  }

  function clear() {
    for (let i = 0; i < pool.length; i++) {
      const m = pool[i];
      if (m.visible) {
        m.visible = false;
        m.root.style.display = 'none';
      }
    }
  }

  function update(targets, viewW, viewH) {
    const count = targets ? Math.min(pool.length, targets.length) : 0;
    for (let i = 0; i < count; i++) {
      const t = targets[i];
      const m = pool[i];
      if (!t || !Number.isFinite(t.x) || !Number.isFinite(t.y)) {
        if (m.visible) {
          m.visible = false;
          m.root.style.display = 'none';
        }
        continue;
      }

      const px = t.x * viewW;
      const py = t.y * viewH;
      if (px < -80 || px > viewW + 80 || py < -80 || py > viewH + 80) {
        if (m.visible) {
          m.visible = false;
          m.root.style.display = 'none';
        }
        continue;
      }

      const isShip = t.kind === 'ship';
      const defaultW = isShip ? 92 : 66;
      const defaultH = isShip ? 52 : 42;
      const bw = Math.max(44, Math.min(185, Number.isFinite(t.w) ? t.w * viewW : defaultW));
      const bh = Math.max(30, Math.min(125, Number.isFinite(t.h) ? t.h * viewH : defaultH));
      const hpPct = Math.max(0, Math.min(100, (t.hpRatio ?? 1) * 100));

      m.root.style.display = 'block';
      m.root.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0)`;
      m.root.classList.toggle('is-locked', Boolean(t.locked));
      m.root.classList.toggle('is-unlocked', !t.locked);
      m.box.style.width = `${bw.toFixed(1)}px`;
      m.box.style.height = `${bh.toFixed(1)}px`;
      m.hpFill.style.width = `${hpPct.toFixed(1)}%`;
      m.visible = true;
    }

    for (let i = count; i < pool.length; i++) {
      const m = pool[i];
      if (m.visible) {
        m.visible = false;
        m.root.style.display = 'none';
      }
    }
  }

  return { update, clear };
}

// --- Async WebGPU Boot ---
async function boot() {
  const renderer = new THREE.WebGPURenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
    alpha: false
  });
  renderer.setPixelRatio(getTargetDpr());
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  await renderer.init();

  const isWebGPU = Boolean(renderer.backend && renderer.backend.isWebGPUBackend);
  const backendName = isWebGPU ? 'WebGPU' : 'WebGL2';
  console.info(`[AERO COAST v3] Active renderer backend: ${backendName}`);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x3a9df0);

  const camera = new THREE.PerspectiveCamera(
    CAMERA.BASE_FOV,
    window.innerWidth / Math.max(1, window.innerHeight),
    1.0,
    CAMERA.FAR ?? 4800
  );

  // Optional selective bloom on native WebGPU desktop only (bulletproof fallback otherwise)
  let postProcessing = null;
  if (isWebGPU && !isSmallOrTouch() && typeof THREE.PostProcessing === 'function') {
    try {
      const [{ pass }, { bloom }] = await Promise.all([
        import('three/tsl'),
        import('three/examples/jsm/tsl/display/BloomNode.js')
      ]);
      const scenePass = pass(scene, camera);
      const sceneColor = scenePass.getTextureNode('output');
      const bloomPass = bloom(sceneColor, 0.22, 0.42, 0.94);
      postProcessing = new THREE.PostProcessing(renderer);
      postProcessing.outputNode = sceneColor.add(bloomPass);
    } catch (err) {
      console.warn('[AERO COAST v3] Selective bloom bypassed:', err);
      postProcessing = null;
    }
  }

  // --- Viewport & Responsive Adaptive FOV ---
  let viewW = Math.max(1, window.innerWidth);
  let viewH = Math.max(1, window.innerHeight);
  let camBaseFov = CAMERA.BASE_FOV;
  let camOffsetZAdd = 0;
  let camOffsetYAdd = 0;

  function updateViewport() {
    viewW = Math.max(1, window.innerWidth);
    viewH = Math.max(1, window.innerHeight);
    const aspect = viewW / viewH;

    renderer.setPixelRatio(getTargetDpr());
    renderer.setSize(viewW, viewH, false);
    camera.aspect = aspect;

    if (aspect >= 1.15) {
      camBaseFov = CAMERA.BASE_FOV;
      camOffsetZAdd = 0;
      camOffsetYAdd = 0;
    } else {
      // Smoothly widen vertical FOV on portrait phones so warships, wings & archipelago fit crisply
      const t = Math.min(1, Math.max(0, (1.15 - aspect) / (1.15 - 0.46)));
      const smoothT = t * t * (3 - 2 * t);
      camBaseFov = CAMERA.BASE_FOV + smoothT * 18;
      camOffsetZAdd = smoothT * 5.2;
      camOffsetYAdd = smoothT * 1.8;
    }

    camera.fov = camBaseFov;
    camera.updateProjectionMatrix();
  }

  updateViewport();

  // --- Modules ---
  const textures = createTextures(THREE);
  try {
    if (textures && typeof textures.createEnvMap === 'function') {
      const envMap = textures.createEnvMap(renderer, THREE);
      if (envMap) {
        scene.environment = envMap;
      }
    }
  } catch (err) {
    console.warn('[AERO COAST v3] Environment map setup skipped:', err);
  }

  const config = { WORLD, JET, CAMERA, COLORS, STORAGE_KEYS };
  let runSeed = 202609;
  const track = createTrack(runSeed);
  const environment = createEnvironment(THREE, scene, textures, track, config);
  const jet = createJet(THREE, textures, config);
  scene.add(jet.group);
  if (jet.trailGroup) {
    scene.add(jet.trailGroup);
  }

  const combat = createCombat(THREE, scene, textures, track, config);
  const effects = createEffects(THREE, scene, textures, config);
  const audio = createAudio();
  const targetMarkers = createTargetMarkerPool(targetOverlayEl, 14);

  // --- Pre-allocated scratch objects (zero GC per frame) ---
  const sampleJet = {};
  const sampleCam = {};
  const sampleLook = {};
  const sampleAhead = {};
  const jetWorldPos = new THREE.Vector3();
  const impactPos = new THREE.Vector3();
  const impactVel = new THREE.Vector3();
  const impactNormal = new THREE.Vector3();
  const lookTarget = new THREE.Vector3();
  const tmpCamTarget = new THREE.Vector3();

  // --- Game State ---
  let state = 'title'; // 'title' | 'playing' | 'gameover'
  let bestDistance = loadIntStorage(STORAGE_KEYS.BEST_DISTANCE);
  let bestKills = loadIntStorage(STORAGE_KEYS.BEST_KILLS || 'aero_coast_v3_best_kills');
  let trackS = 0;
  let currentSpeed = WORLD.BASE_SPEED;
  let speedRatio = 0;
  let wallProximity = 0;
  let wallSide = 1;
  let timeScale = 1.0;

  let displayedDistance = -1;
  let displayedSpeed = -1;
  let displayedKills = -1;
  let displayedHpPct = -1;
  let currentBiomeId = '';
  let currentBiomeName = 'TROPICAL ARCHIPELAGO';
  let biomeToastTimer = 0;
  let damagePulse = 0;

  let totalTime = 0;
  let playElapsed = 0;
  let hitstopTimer = 0;
  let crashRealElapsed = 0;
  let gameoverShown = false;
  let flashTimeoutId = 0;
  let lastFrameTime = performance.now();
  let rafId = 0;
  let isContextLost = false;
  let lastHudSnapshot = null;

  // --- Camera State ---
  let camPosX = 0;
  let camPosY = WORLD.ALTITUDE + CAMERA.OFFSET_Y;
  let camPosZ = CAMERA.OFFSET_Z;
  let camHeading = 0;
  let camLat = 0;
  let camRoll = 0;
  let camFov = camBaseFov;
  let camShake = 0;
  let titleCameraBlend = 1;
  let crashOrbitBaseHeading = 0;
  let crashOrbitSide = 1;

  function computeSpeedAt(s) {
    const t = Math.min(1, Math.max(0, s / WORLD.SPEED_RAMP_DIST));
    const eased = 1 - Math.pow(1 - t, 1.35);
    return WORLD.BASE_SPEED + (WORLD.MAX_SPEED - WORLD.BASE_SPEED) * eased;
  }

  function snapCameraToTrack(s, isTitle) {
    track.sample(s, sampleJet);
    track.sample(Math.max(0, s - (CAMERA.OFFSET_Z + camOffsetZAdd)), sampleCam);

    titleCameraBlend = isTitle ? 1 : 0;
    const lat = jet.getLateralOffset();
    camHeading = sampleJet.yaw;
    camLat = lat * (CAMERA.FOLLOW_LAT_FACTOR ?? 0.72);
    camPosX = sampleCam.x + sampleCam.rx * camLat;
    camPosY = WORLD.ALTITUDE + CAMERA.OFFSET_Y + camOffsetYAdd + (isTitle ? 1.8 : 0);
    camPosZ = sampleCam.z + sampleCam.rz * camLat;
    camRoll = 0;
    camFov = camBaseFov + (isTitle ? 1.5 : 0);
    camShake = 0;
  }

  // --- UI Helpers ---
  function updateTelemetryUI(s, speed, kills, hp, maxHp) {
    const intMeters = Math.max(0, Math.floor(s));
    if (intMeters !== displayedDistance && distanceValueEl) {
      displayedDistance = intMeters;
      distanceValueEl.textContent = formatMeters(intMeters);
    }

    const mps = Math.round(speed);
    if (mps !== displayedSpeed && speedValueEl) {
      displayedSpeed = mps;
      speedValueEl.textContent = `${mps} m/s`;
    }

    if (kills !== displayedKills && killsValueEl) {
      displayedKills = kills;
      killsValueEl.textContent = String(kills);
    }

    if (hpBarFillEl) {
      const pct = Math.max(0, Math.min(100, (hp / Math.max(1, maxHp)) * 100));
      const rounded = Math.round(pct);
      if (rounded !== displayedHpPct) {
        displayedHpPct = rounded;
        hpBarFillEl.style.width = `${pct.toFixed(1)}%`;
        hpBarFillEl.classList.toggle('is-warn', pct > 28 && pct <= 55);
        hpBarFillEl.classList.toggle('is-crit', pct <= 28);
      }
    }
  }

  function showBiomeToast(name, accent) {
    if (!biomeToastEl) return;
    biomeToastEl.textContent = name;
    biomeToastEl.style.borderColor = accent || '';
    biomeToastEl.classList.remove('hidden');
    biomeToastEl.classList.add('is-visible');
    biomeToastTimer = 1.75;
  }

  function hideBiomeToast() {
    biomeToastTimer = 0;
    if (!biomeToastEl) return;
    biomeToastEl.classList.remove('is-visible');
    biomeToastEl.classList.add('hidden');
  }

  function syncBiomeAt(s, announce) {
    const biome = environment.getCurrentBiome(s);
    if (!biome) return;
    if (biome.id !== currentBiomeId) {
      const hadPrev = Boolean(currentBiomeId);
      currentBiomeId = biome.id;
      currentBiomeName = biome.name || biome.id;
      const biomeData = BIOMES[biome.index];
      const sprayTint = biomeData?.particleColor ?? biome.particleColor;
      if (sprayTint != null) {
        effects.setAtmosphereTint(sprayTint);
      }
      if (announce && hadPrev && state === 'playing') {
        audio.playBiomeShift();
        showBiomeToast(currentBiomeName, biome.accent);
      }
    }
  }

  function updateEdgeOverlays(speedRatioVal, wallProxVal, side) {
    if (speedVignetteEl) {
      rootStyle.setProperty(
        '--speed-intensity',
        (state === 'playing' ? 0.34 + speedRatioVal * 0.66 : 0.1).toFixed(3)
      );
    }
    const scrapeStrength =
      state === 'playing' && wallProxVal > 0.64
        ? Math.min(1, (wallProxVal - 0.64) / 0.36)
        : 0;
    rootStyle.setProperty('--scrape-left', (side < 0 ? scrapeStrength : 0).toFixed(3));
    rootStyle.setProperty('--scrape-right', (side > 0 ? scrapeStrength : 0).toFixed(3));
    if (damageVignetteEl) {
      rootStyle.setProperty('--damage-pulse', damagePulse.toFixed(3));
    }
  }

  function triggerImpactFlash() {
    if (flashTimeoutId) {
      window.clearTimeout(flashTimeoutId);
      flashTimeoutId = 0;
    }
    if (!flashOverlay) return;
    flashOverlay.classList.add('is-flashing');
    flashTimeoutId = window.setTimeout(() => {
      flashOverlay.classList.remove('is-flashing');
      flashTimeoutId = 0;
    }, 58);
  }

  function showTitleScreen() {
    titleScreen.classList.remove('hidden');
    titleScreen.classList.add('active');
    hud.classList.add('hidden');
    gameoverScreen.classList.remove('active');
    gameoverScreen.classList.add('hidden');
    if (targetOverlayEl) targetOverlayEl.style.display = 'none';
    targetMarkers.clear();
    hideBiomeToast();
    updateEdgeOverlays(0, 0, 1);
  }

  function showPlayingHud() {
    titleScreen.classList.remove('active');
    titleScreen.classList.add('hidden');
    gameoverScreen.classList.remove('active');
    gameoverScreen.classList.add('hidden');
    hud.classList.remove('hidden');
    if (targetOverlayEl) targetOverlayEl.style.display = 'block';
  }

  function revealGameoverCard() {
    gameoverShown = true;
    gameoverScreen.classList.remove('hidden');
    gameoverScreen.classList.add('active');
  }

  function processCombatEvents() {
    const events = combat.drainEvents ? combat.drainEvents() : null;
    if (!events || !events.length) return;

    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (!ev) continue;
      switch (ev.type) {
        case 'smoke_puff':
          effects.spawnSmokePuff(ev.x, ev.y, ev.z, ev.scale ?? 1.0);
          break;
        case 'lock':
          if (state === 'playing' && typeof audio.playLockTone === 'function') {
            audio.playLockTone();
          }
          break;
        case 'missile_launch':
          if (state === 'playing' && typeof audio.playMissileLaunch === 'function') {
            audio.playMissileLaunch();
          }
          if (state === 'playing') {
            camShake = Math.max(camShake, 0.12);
          }
          break;
        case 'enemy_hit':
          effects.spawnEnemyExplosion(ev.x, ev.y, ev.z, false);
          if (state === 'playing') {
            camShake = Math.max(camShake, 0.16);
          }
          break;
        case 'enemy_destroyed':
          effects.spawnEnemyExplosion(ev.x, ev.y, ev.z, true);
          if (state === 'playing') {
            if (typeof audio.playEnemyExplosion === 'function') {
              audio.playEnemyExplosion(ev.kind === 'ship');
            }
            camShake = Math.max(camShake, ev.kind === 'ship' ? 0.42 : 0.28);
          }
          break;
        case 'player_hit':
          if (state === 'playing') {
            damagePulse = 1.0;
            camShake = Math.max(camShake, 0.56);
            if (typeof audio.playHitDamage === 'function') {
              audio.playHitDamage();
            }
          }
          break;
        default:
          break;
      }
    }
  }

  function updateCombatHudOverlay() {
    const hudState = combat.getHudState ? combat.getHudState(camera) : null;
    lastHudSnapshot = hudState;
    if (crosshairEl) {
      crosshairEl.classList.toggle('is-locked', Boolean(combat.isLocked && combat.isLocked()));
    }
    if (state !== 'playing') {
      targetMarkers.clear();
      return;
    }
    if (hudState && Array.isArray(hudState.projectedTargets)) {
      targetMarkers.update(hudState.projectedTargets, viewW, viewH);
    } else if (hudState && Array.isArray(hudState.targets)) {
      targetMarkers.update(hudState.targets, viewW, viewH);
    } else {
      targetMarkers.clear();
    }
  }

  // --- Bulletproof Input Tracking (Desktop + Multi-Touch Pointer) ---
  const leftKeys = new Set();
  const rightKeys = new Set();
  const leftPointers = new Set();
  const rightPointers = new Set();

  function syncInputState() {
    const leftHeld = state === 'playing' && (leftKeys.size > 0 || leftPointers.size > 0);
    const rightHeld = state === 'playing' && (rightKeys.size > 0 || rightPointers.size > 0);
    jet.setInput(leftHeld, rightHeld);
    if (btnLeft) btnLeft.classList.toggle('is-pressed', leftHeld);
    if (btnRight) btnRight.classList.toggle('is-pressed', rightHeld);
  }

  function clearAllInputs() {
    leftKeys.clear();
    rightKeys.clear();
    leftPointers.clear();
    rightPointers.clear();
    syncInputState();
  }

  function bindSteerButton(btn, pointerSet) {
    if (!btn) return;
    const addPointer = (e) => {
      e.preventDefault();
      audio.unlock();
      if (state !== 'playing') return;
      pointerSet.add(e.pointerId);
      if (typeof btn.setPointerCapture === 'function') {
        try {
          btn.setPointerCapture(e.pointerId);
        } catch {
          // Ignore unsupported pointer capture
        }
      }
      syncInputState();
    };

    const removePointer = (e) => {
      if (pointerSet.has(e.pointerId)) {
        pointerSet.delete(e.pointerId);
        syncInputState();
      }
    };

    const handleLeave = (e) => {
      if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
        removePointer(e);
      }
    };

    btn.addEventListener('pointerdown', addPointer, { passive: false });
    btn.addEventListener('pointerup', removePointer);
    btn.addEventListener('pointercancel', removePointer);
    btn.addEventListener('lostpointercapture', removePointer);
    btn.addEventListener('pointerleave', handleLeave);
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  bindSteerButton(btnLeft, leftPointers);
  bindSteerButton(btnRight, rightPointers);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  function handleKeyDown(e) {
    const code = e.code;
    if (
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'Space'
    ) {
      e.preventDefault();
    }

    audio.unlock();

    if (state === 'playing') {
      if (code === 'ArrowLeft' || code === 'KeyA') {
        leftKeys.add(code);
        syncInputState();
      } else if (code === 'ArrowRight' || code === 'KeyD') {
        rightKeys.add(code);
        syncInputState();
      } else if (!e.repeat && code === 'Space') {
        if (typeof combat.fireManualSalvo === 'function') {
          combat.fireManualSalvo(jet);
        }
      }
    } else if (!e.repeat && (code === 'Space' || code === 'Enter')) {
      if (state === 'title') {
        startGame(false);
      } else if (state === 'gameover' && gameoverShown) {
        startGame(true);
      }
    }
  }

  function handleKeyUp(e) {
    const code = e.code;
    let changed = false;
    if (leftKeys.delete(code)) changed = true;
    if (rightKeys.delete(code)) changed = true;
    if (changed) syncInputState();
  }

  window.addEventListener('keydown', handleKeyDown, { passive: false });
  window.addEventListener('keyup', handleKeyUp);
  window.addEventListener('blur', clearAllInputs);
  window.addEventListener('resize', updateViewport);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearAllInputs();
    } else {
      lastFrameTime = performance.now();
    }
  });
  document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });

  // --- Start / Immediate Zero-Stutter Restart ---
  function startGame(isRestart) {
    audio.unlock();
    clearAllInputs();

    if (flashTimeoutId) {
      window.clearTimeout(flashTimeoutId);
      flashTimeoutId = 0;
    }
    if (flashOverlay) flashOverlay.classList.remove('is-flashing');

    if (isRestart) {
      runSeed = (runSeed + 7919) >>> 0;
      track.reset(runSeed);
    }

    state = 'playing';
    trackS = 0;
    currentSpeed = WORLD.BASE_SPEED;
    speedRatio = 0;
    wallProximity = 0;
    wallSide = 1;
    timeScale = 1.0;
    damagePulse = 0;

    displayedDistance = -1;
    displayedSpeed = -1;
    displayedKills = -1;
    displayedHpPct = -1;
    currentBiomeId = '';
    playElapsed = 0;
    hitstopTimer = 0;
    crashRealElapsed = 0;
    gameoverShown = false;
    camShake = 0;

    effects.reset();
    jet.reset();
    jet.setVisible(true);
    environment.reset();
    combat.reset();
    targetMarkers.clear();

    track.sample(0, sampleJet);
    jet.applyTrackPose(sampleJet, totalTime);
    jet.getWorldPosition(jetWorldPos);

    if (isRestart) {
      snapCameraToTrack(0, false);
    } else {
      titleCameraBlend = 0.65;
    }

    environment.update(0, 0, jetWorldPos, 0, currentSpeed, totalTime);
    combat.update(0.016, 0, jet, camera, totalTime, true);
    processCombatEvents();
    syncBiomeAt(0, false);
    hideBiomeToast();

    updateTelemetryUI(0, currentSpeed, combat.getKills(), combat.getHp(), combat.getMaxHp());
    updateEdgeOverlays(0, 0, 1);
    showPlayingHud();

    audio.playStart();
    audio.setState('playing');
    lastFrameTime = performance.now();
  }

  // --- Dramatic Slow-Motion Crash / Shot-Down Sequence ---
  function triggerGameOver(hit, reason = 'wall') {
    state = 'gameover';
    hitstopTimer = 0.055;
    crashRealElapsed = 0;
    timeScale = 0.26;
    gameoverShown = false;

    track.sample(trackS, sampleJet);
    jet.getWorldPosition(jetWorldPos);

    impactPos.set(
      hit?.x ?? jetWorldPos.x,
      hit?.y ?? jetWorldPos.y,
      hit?.z ?? jetWorldPos.z
    );

    const latVel = jet.getLateralVel();
    impactVel.set(
      sampleJet.tx * Math.min(260, currentSpeed) + sampleJet.rx * latVel,
      reason === 'hp' ? -4 : 2.5,
      sampleJet.tz * Math.min(260, currentSpeed) + sampleJet.rz * latVel
    );

    if (hit && Number.isFinite(hit.nx)) {
      impactNormal.set(hit.nx, hit.ny ?? 0.14, hit.nz ?? 0);
    } else {
      const sSign = jet.getLateralOffset() >= 0 ? -1 : 1;
      impactNormal.set(sampleJet.rx * sSign, 0.25, sampleJet.rz * sSign);
    }

    crashOrbitBaseHeading = sampleJet.yaw;
    crashOrbitSide = (hit?.side ?? (jet.getLateralOffset() >= 0 ? 1 : -1)) >= 0 ? -1 : 1;

    clearAllInputs();
    damagePulse = 0;
    updateEdgeOverlays(0, 0, 1);
    hideBiomeToast();
    if (targetOverlayEl) targetOverlayEl.style.display = 'none';
    targetMarkers.clear();

    const wreckageParts =
      typeof jet.detachWreckageParts === 'function' ? jet.detachWreckageParts() : [];
    jet.setVisible(false);
    effects.triggerCrash(impactPos, impactVel, impactNormal, wreckageParts);

    triggerImpactFlash();
    camShake = 1.0;

    hud.classList.add('hidden');
    audio.playCollision();
    audio.setState('gameover');

    const finalMeters = Math.max(0, Math.floor(trackS));
    const finalKills = combat.getKills ? combat.getKills() : 0;
    const isNewBest = finalMeters > bestDistance;
    if (isNewBest) {
      bestDistance = finalMeters;
      saveIntStorage(STORAGE_KEYS.BEST_DISTANCE, bestDistance);
    }
    if (finalKills > bestKills) {
      bestKills = finalKills;
      saveIntStorage(STORAGE_KEYS.BEST_KILLS || 'aero_coast_v3_best_kills', bestKills);
    }

    if (finalDistanceEl) finalDistanceEl.textContent = `${formatMeters(finalMeters)} m`;
    if (bestDistanceEl) bestDistanceEl.textContent = `${formatMeters(bestDistance)} m`;
    if (gameoverKillsEl) gameoverKillsEl.textContent = `${finalKills}`;
    if (gameoverBiomeEl) gameoverBiomeEl.textContent = currentBiomeName;
    if (newBestBadgeEl) newBestBadgeEl.classList.toggle('hidden', !isNewBest);
  }

  if (btnPlay) {
    btnPlay.addEventListener('click', () => {
      if (state === 'title') startGame(false);
    });
  }
  if (btnRestart) {
    btnRestart.addEventListener('click', () => {
      if (state === 'gameover') startGame(true);
    });
  }

  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    isContextLost = true;
    clearAllInputs();
  });
  canvas.addEventListener('webglcontextrestored', () => {
    isContextLost = false;
    lastFrameTime = performance.now();
  });

  // --- Sweeping High-Speed Chase Camera + Slow-Mo Orbit ---
  function updateCamera(dt) {
    if (state === 'gameover') {
      const t = crashRealElapsed;
      const pull = Math.min(1, t / 1.4);
      const easedPull = 1 - Math.pow(1 - pull, 2.3);

      const orbitAngle = crashOrbitBaseHeading + crashOrbitSide * (0.28 + easedPull * 0.62);
      const dist = 24 + easedPull * 22 + camOffsetZAdd;
      const height = 8 + easedPull * 11 + camOffsetYAdd;

      const forwardX = -Math.sin(orbitAngle);
      const forwardZ = -Math.cos(orbitAngle);

      const targetX = impactPos.x - forwardX * dist;
      const targetY = Math.max(WORLD.WATER_Y + 5.5, impactPos.y + height);
      const targetZ = impactPos.z - forwardZ * dist;

      const k = 1 - Math.exp(-3.4 * dt);
      camPosX += (targetX - camPosX) * k;
      camPosY += (targetY - camPosY) * k;
      camPosZ += (targetZ - camPosZ) * k;
      camRoll += (0 - camRoll) * (1 - Math.exp(-4.5 * dt));
      camFov += (camBaseFov - 2 - camFov) * (1 - Math.exp(-3.2 * dt));

      camShake = Math.max(0, camShake - dt * 1.45);
      const shakeAmp = camShake * camShake * 2.1;
      const sx = (Math.sin(totalTime * 62) + Math.cos(totalTime * 41)) * 0.5 * shakeAmp;
      const sy = (Math.cos(totalTime * 57) + Math.sin(totalTime * 35)) * 0.5 * shakeAmp;

      camera.position.set(camPosX + sx, camPosY + sy, camPosZ);
      lookTarget.set(
        impactPos.x + sx * 0.35,
        Math.max(WORLD.WATER_Y + 3.2, impactPos.y * 0.72 + 2.4) + sy * 0.35,
        impactPos.z
      );
      camera.lookAt(lookTarget);
      camera.rotateZ(camRoll);
    } else {
      const bank = jet.getBank();
      const bankAbs = Math.min(1, Math.abs(bank) / JET.MAX_BANK);
      const latOffset = jet.getLateralOffset();

      const blendTarget = state === 'title' ? 1 : 0;
      titleCameraBlend += (blendTarget - titleCameraBlend) * (1 - Math.exp(-3.4 * dt));

      track.sample(trackS, sampleJet);
      const offsetZ = CAMERA.OFFSET_Z + camOffsetZAdd + titleCameraBlend * 3.8;
      track.sample(Math.max(0, trackS - offsetZ), sampleCam);
      track.sample(trackS + (CAMERA.LOOK_AHEAD_DIST ?? 340), sampleLook);

      const hStep = 1 - Math.exp(-(CAMERA.HEADING_SMOOTH ?? 6.2) * dt);
      camHeading += wrapAngleDiff(sampleJet.yaw, camHeading) * hStep;

      const latTarget = latOffset * (CAMERA.FOLLOW_LAT_FACTOR ?? 0.72);
      camLat += (latTarget - camLat) * (1 - Math.exp(-(CAMERA.FOLLOW_LAT_SMOOTH ?? 7.5) * dt));

      const swayX = titleCameraBlend * Math.sin(totalTime * 0.44) * 6.5;
      const swayY = titleCameraBlend * Math.cos(totalTime * 0.32) * 1.1;

      const maxCamLat = Math.max(20, sampleCam.halfWidth - 14);
      const clampedLat = Math.max(-maxCamLat, Math.min(maxCamLat, camLat + swayX));

      const splineCamX = sampleCam.x + sampleCam.rx * clampedLat;
      const splineCamZ = sampleCam.z + sampleCam.rz * clampedLat;
      const projFwdX = -Math.sin(camHeading);
      const projFwdZ = -Math.cos(camHeading);
      const projCamX = jetWorldPos.x - projFwdX * offsetZ;
      const projCamZ = jetWorldPos.z - projFwdZ * offsetZ;

      tmpCamTarget.set(
        splineCamX * 0.55 + projCamX * 0.45,
        jetWorldPos.y + CAMERA.OFFSET_Y + camOffsetYAdd + titleCameraBlend * 1.8 + swayY,
        splineCamZ * 0.55 + projCamZ * 0.45
      );

      const posSmooth = 1 - Math.exp(-18.0 * dt);
      camPosX += (tmpCamTarget.x - camPosX) * posSmooth;
      camPosY += (tmpCamTarget.y - camPosY) * posSmooth;
      camPosZ += (tmpCamTarget.z - camPosZ) * posSmooth;

      // Subtle high-speed airframe vibration + crisp hit/explosion shake decay
      camShake = Math.max(0, camShake - dt * 2.4);
      const shakeAmp = camShake * camShake * 1.8;
      const vibeAmp =
        state === 'playing' ? 0.04 + speedRatio * 0.08 + wallProximity * wallProximity * 0.16 : 0;
      const vx =
        Math.sin(totalTime * 54) * vibeAmp +
        (Math.sin(totalTime * 68) + Math.cos(totalTime * 43)) * 0.5 * shakeAmp;
      const vy =
        Math.cos(totalTime * 47) * vibeAmp +
        (Math.cos(totalTime * 59) + Math.sin(totalTime * 37)) * 0.5 * shakeAmp;

      // Bank follow + supersonic dynamic FOV (66° -> ~82.5°)
      const targetRoll = bank * CAMERA.BANK_FOLLOW * (1 - titleCameraBlend * 0.45);
      camRoll += (targetRoll - camRoll) * (1 - Math.exp(-7.5 * dt));

      const targetFov =
        camBaseFov +
        (state === 'playing' ? speedRatio * (CAMERA.SPEED_FOV_ADD ?? 12) : 0) +
        bankAbs * (CAMERA.TURN_FOV_ADD ?? 4.5) * (1 - titleCameraBlend * 0.5) +
        titleCameraBlend * 1.6;
      camFov += (targetFov - camFov) * (1 - Math.exp(-5.0 * dt));

      camera.position.set(camPosX + vx, camPosY + vy, camPosZ);

      // Frame jet cleanly below center crosshair with sweeping horizon vista of ships & islands!
      const lookLat = latOffset * 0.48;
      lookTarget.set(
        sampleLook.x + sampleLook.rx * lookLat + vx * 0.35,
        (CAMERA.LOOK_Y ?? 14.0) + titleCameraBlend * 2.5 + vy * 0.35,
        sampleLook.z + sampleLook.rz * lookLat
      );
      camera.lookAt(lookTarget);
      camera.rotateZ(camRoll);
    }

    if (Math.abs(camera.fov - camFov) > 0.02) {
      camera.fov = camFov;
      camera.updateProjectionMatrix();
    }
  }

  function renderFrame() {
    if (postProcessing) {
      postProcessing.render();
    } else {
      renderer.render(scene, camera);
    }
  }

  // --- Main Loop ---
  function tick(now) {
    rafId = window.requestAnimationFrame(tick);
    if (isContextLost) return;

    const rawDt = (now - lastFrameTime) * 0.001;
    lastFrameTime = now;
    const dt = Math.min(0.05, Math.max(0.001, rawDt));
    totalTime += dt;

    if (biomeToastTimer > 0) {
      biomeToastTimer -= dt;
      if (biomeToastTimer <= 0) {
        hideBiomeToast();
      }
    }

    if (damagePulse > 0) {
      damagePulse = Math.max(0, damagePulse - dt * 2.6);
    }

    if (state === 'title') {
      timeScale = 1.0;
      const demoSpeed = WORLD.BASE_SPEED * 0.78;
      currentSpeed = demoSpeed;
      trackS += demoSpeed * dt;
      track.sample(trackS, sampleJet);
      track.sample(trackS + 320, sampleAhead);

      // Smooth autopilot cruising across the open tropical archipelago showcasing ships & fighters
      const targetLat = -Math.max(-42, Math.min(42, sampleAhead.curvature * 24000));
      jet.update(dt, sampleJet.curvature, demoSpeed, false, true, totalTime, targetLat);
      jet.applyTrackPose(sampleJet, totalTime);
      jet.getWorldPosition(jetWorldPos);

      const bankAbs = Math.min(1, Math.abs(jet.getBank()) / JET.MAX_BANK);
      environment.update(dt, trackS, jetWorldPos, jet.getLateralOffset(), demoSpeed, totalTime);
      combat.update(dt, trackS, jet, camera, totalTime, false);
      processCombatEvents();
      effects.updateFlightEffects(dt, jetWorldPos, sampleJet, 0.6, bankAbs, 0, 1, false);
      syncBiomeAt(trackS, false);
      audio.update(dt, bankAbs * 0.4, 0.56, 0, 1.0);
    } else if (state === 'playing') {
      timeScale = 1.0;
      playElapsed += dt;
      currentSpeed = computeSpeedAt(trackS);
      speedRatio = Math.max(
        0,
        Math.min(1, (currentSpeed - WORLD.BASE_SPEED) / Math.max(1, WORLD.MAX_SPEED - WORLD.BASE_SPEED))
      );

      trackS += currentSpeed * dt;
      track.sample(trackS, sampleJet);

      jet.update(dt, sampleJet.curvature, currentSpeed, true, false, totalTime, 0);
      jet.applyTrackPose(sampleJet, totalTime);
      jet.getWorldPosition(jetWorldPos);

      const latOffset = jet.getLateralOffset();
      const bankAbs = Math.min(1, Math.abs(jet.getBank()) / JET.MAX_BANK);

      environment.update(dt, trackS, jetWorldPos, latOffset, currentSpeed, totalTime);
      wallProximity = environment.getWallProximity(trackS, latOffset, JET.COLLISION_HALF_SPAN);
      wallSide = latOffset >= 0 ? 1 : -1;

      combat.update(dt, trackS, jet, camera, totalTime, true);
      processCombatEvents();

      effects.updateFlightEffects(
        dt,
        jetWorldPos,
        sampleJet,
        speedRatio,
        bankAbs,
        wallProximity,
        wallSide,
        true
      );

      syncBiomeAt(trackS, true);
      updateTelemetryUI(trackS, currentSpeed, combat.getKills(), combat.getHp(), combat.getMaxHp());
      updateEdgeOverlays(speedRatio, wallProximity, wallSide);
      audio.update(dt, bankAbs, speedRatio, wallProximity, 1.0);

      // Game-over on zero HP (flak) OR colliding into an island cliff edge
      if (combat.getHp && combat.getHp() <= 0) {
        triggerGameOver(null, 'hp');
      } else if (playElapsed > 0.65) {
        const hit = environment.checkCollision(trackS, latOffset, JET.COLLISION_HALF_SPAN);
        if (hit) {
          triggerGameOver(hit, 'wall');
        }
      }
    } else if (state === 'gameover') {
      if (hitstopTimer > 0) {
        hitstopTimer = Math.max(0, hitstopTimer - dt);
      } else {
        crashRealElapsed += dt;
        if (crashRealElapsed < 0.65) {
          timeScale = 0.26;
        } else {
          const easeT = Math.min(1, (crashRealElapsed - 0.65) / 1.2);
          timeScale = 0.26 + (0.55 - 0.26) * (easeT * easeT * (3 - 2 * easeT));
        }
        const simDt = dt * timeScale;
        effects.updateCrash(simDt);
        effects.updateFlightEffects(simDt, null, null, 0, 0, 0, 1, false);
        environment.update(simDt, trackS, impactPos, jet.getLateralOffset(), 0, totalTime);
      }

      audio.update(dt, 0, 0, 0, timeScale);

      if (!gameoverShown && crashRealElapsed >= 1.05) {
        revealGameoverCard();
      }
    }

    updateCamera(dt);
    // Project enemy lock brackets & health bars after camera matrices are fresh for this frame!
    camera.updateMatrixWorld();
    updateCombatHudOverlay();
    renderFrame();
  }

  // Initial scene setup & first render
  showTitleScreen();
  track.sample(0, sampleJet);
  jet.applyTrackPose(sampleJet, 0);
  jet.getWorldPosition(jetWorldPos);
  environment.update(0, 0, jetWorldPos, 0, WORLD.BASE_SPEED * 0.78, 0);
  snapCameraToTrack(0, true);
  updateCamera(0.016);
  camera.updateMatrixWorld();
  combat.update(0.016, 0, jet, camera, 0, false);
  processCombatEvents();
  syncBiomeAt(0, false);
  updateCombatHudOverlay();
  renderFrame();
  audio.setState('title');

  rafId = window.requestAnimationFrame(tick);

  // Clean lightweight verification/inspection hook (completely inert to players)
  window.__AERO_COAST__ = {
    getBackend: () => backendName,
    getState: () => state,
    getDistance: () => trackS,
    getSpeed: () => currentSpeed,
    getHp: () => (combat.getHp ? combat.getHp() : 100),
    getKills: () => (combat.getKills ? combat.getKills() : 0),
    getCombatState: () => lastHudSnapshot,
    getCurrentBiome: () => environment.getCurrentBiome(trackS),
    startGame: (isRestart = false) => startGame(isRestart),
    setDistance: (s) => {
      trackS = Math.max(0, Number(s) || 0);
      currentSpeed = computeSpeedAt(trackS);
      jet.reset();
      track.sample(trackS, sampleJet);
      jet.applyTrackPose(sampleJet, totalTime);
      jet.getWorldPosition(jetWorldPos);
      environment.update(0.016, trackS, jetWorldPos, jet.getLateralOffset(), currentSpeed, totalTime);
      hideBiomeToast();
      syncBiomeAt(trackS, false);
      snapCameraToTrack(trackS, state === 'title');
      updateCamera(0.016);
      camera.updateMatrixWorld();
      combat.update(0.016, trackS, jet, camera, totalTime, state === 'playing');
      processCombatEvents();
      updateCombatHudOverlay();
      updateTelemetryUI(trackS, currentSpeed, combat.getKills(), combat.getHp(), combat.getMaxHp());
    },
    triggerCrash: () => {
      if (state !== 'gameover') {
        const side = jet.getLateralOffset() >= 0 ? 1 : -1;
        track.sample(trackS, sampleJet);
        jet.getWorldPosition(jetWorldPos);
        triggerGameOver(
          {
            side,
            x: jetWorldPos.x,
            y: jetWorldPos.y,
            z: jetWorldPos.z,
            nx: -sampleJet.rx * side,
            ny: 0.14,
            nz: -sampleJet.rz * side,
            kind: 'wall'
          },
          'wall'
        );
      }
    }
  };

  window.addEventListener('beforeunload', () => {
    window.cancelAnimationFrame(rafId);
    if (flashTimeoutId) window.clearTimeout(flashTimeoutId);
    clearAllInputs();
    effects.dispose();
    combat.dispose();
    jet.dispose();
    environment.dispose();
    disposeTextures(textures);
    audio.dispose();
    renderer.dispose();
  });
}

boot().catch((err) => {
  console.error('[AERO COAST v3] Fatal initialization error:', err);
});
