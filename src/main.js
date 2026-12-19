import * as THREE from 'three';
import './style.css';
import { WORLD, JET, CAMERA, COLORS, STORAGE_KEYS } from './config.js';
import { BIOMES } from './biomes.js';
import { createTrack } from './track.js';
import { createTextures, disposeTextures } from './textures.js';
import { createJet } from './jet.js';
import { createEnvironment } from './environment.js';
import { createAudio } from './audio.js';
import { createEffects } from './effects.js';

// --- DOM Elements ---
const canvas = document.getElementById('game-canvas');
const speedVignetteEl = document.getElementById('speed-vignette');
const flashOverlay = document.getElementById('flash-overlay');
const titleScreen = document.getElementById('title-screen');
const hud = document.getElementById('hud');
const gameoverScreen = document.getElementById('gameover-screen');
const distanceValueEl = document.getElementById('distance-value');
const speedValueEl = document.getElementById('speed-value');
const biomeToastEl = document.getElementById('biome-toast');
const finalDistanceEl = document.getElementById('final-distance');
const bestDistanceEl = document.getElementById('best-distance');
const gameoverBiomeEl = document.getElementById('gameover-biome');
const newBestBadgeEl = document.getElementById('new-best-badge');
const btnPlay = document.getElementById('btn-play');
const btnRestart = document.getElementById('btn-restart');
const btnLeft = document.getElementById('btn-left');
const btnRight = document.getElementById('btn-right');

const rootStyle = document.documentElement.style;
const BEST_DIST_KEY = STORAGE_KEYS.BEST_DISTANCE || 'aero_coast_v4_best_distance_m';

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
  return Math.min(raw, isSmallOrTouch() ? 1.5 : 1.75);
}

// --- Synchronous Native WebGL Boot ---
function boot() {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: false,
    alpha: false
  });
  renderer.setPixelRatio(getTargetDpr());
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const backendName = renderer.capabilities?.isWebGL2 ? 'WebGL2' : 'WebGL';
  console.info(`[AERO COAST v4] Active renderer backend: ${backendName}`);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x3492e8);

  const camera = new THREE.PerspectiveCamera(
    CAMERA.BASE_FOV,
    window.innerWidth / Math.max(1, window.innerHeight),
    1.0,
    CAMERA.FAR ?? 5400
  );

  // --- Responsive Viewport & Portrait Phone Wingtip Framing ---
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

    if (aspect >= 1.1) {
      camBaseFov = CAMERA.BASE_FOV;
      camOffsetZAdd = 0;
      camOffsetYAdd = 0;
    } else {
      // Smoothly widen FOV & step back gently on portrait phones so both crimson wingtips
      // and flanking coastal islands remain comfortably framed
      const t = Math.min(1, Math.max(0, (1.1 - aspect) / (1.1 - 0.46)));
      const smoothT = t * t * (3 - 2 * t);
      camBaseFov = CAMERA.BASE_FOV + smoothT * 26;
      camOffsetZAdd = smoothT * 8.4;
      camOffsetYAdd = smoothT * 2.2;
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
    console.warn('[AERO COAST v4] Environment map setup skipped:', err);
  }

  const config = { WORLD, JET, CAMERA, COLORS, STORAGE_KEYS };
  let runSeed = 202612;
  const track = createTrack(runSeed);
  const environment = createEnvironment(THREE, scene, textures, track, config);
  const jet = createJet(THREE, textures, config);
  scene.add(jet.group);
  if (jet.trailGroup) {
    scene.add(jet.trailGroup);
  }

  const effects = createEffects(THREE, scene, textures, config);
  const audio = createAudio();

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

  // Pre-allocated scratch vector for exact vertex screen-bounds projection
  const cornerVec = new THREE.Vector3();

  // --- Game State ---
  let state = 'title'; // 'title' | 'playing' | 'gameover'
  let bestDistance = loadIntStorage(BEST_DIST_KEY);
  let trackS = 0;
  let currentSpeed = WORLD.BASE_SPEED;
  let speedRatio = 0;
  let wallProximity = 0;
  let wallSide = 1;
  let timeScale = 1.0;

  let displayedDistance = -1;
  let displayedSpeed = -1;
  let currentBiomeId = '';
  let currentBiomeName = 'TROPICAL ARCHIPELAGO';
  let biomeToastTimer = 0;

  let totalTime = 0;
  let playElapsed = 0;
  let hitstopTimer = 0;
  let crashRealElapsed = 0;
  let gameoverShown = false;
  let flashTimeoutId = 0;
  let lastFrameTime = performance.now();
  let rafId = 0;
  let isContextLost = false;

  // --- Heroic Chase Camera State ---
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

  function sampleCamBehind(s, offsetZ, jetSample, out) {
    if (s >= offsetZ) {
      track.sample(s - offsetZ, out);
      return;
    }
    track.sample(0, out);
    const backDist = offsetZ - s;
    out.x -= jetSample.tx * backDist;
    out.z -= jetSample.tz * backDist;
  }

  function snapCameraToTrack(s, isTitle) {
    track.sample(s, sampleJet);
    const offsetZ = CAMERA.OFFSET_Z + camOffsetZAdd + (isTitle ? 1.0 : 0);
    sampleCamBehind(s, offsetZ, sampleJet, sampleCam);

    titleCameraBlend = isTitle ? 1 : 0;
    const lat = jet.getLateralOffset();
    camHeading = sampleJet.yaw;
    camLat = lat * (CAMERA.FOLLOW_LAT_FACTOR ?? 0.74);
    camPosX = sampleCam.x + sampleCam.rx * camLat;
    camPosY = WORLD.ALTITUDE + CAMERA.OFFSET_Y + camOffsetYAdd + (isTitle ? 0.55 : 0);
    camPosZ = sampleCam.z + sampleCam.rz * camLat;
    camRoll = 0;
    camFov = camBaseFov + (isTitle ? 0.6 : 0);
    camShake = 0;
  }

  // --- UI Helpers ---
  function updateTelemetryUI(s, speed) {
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
  }

  function showBiomeToast(name, accent) {
    if (!biomeToastEl) return;
    biomeToastEl.textContent = name;
    biomeToastEl.style.borderColor = accent || '';
    biomeToastEl.classList.remove('hidden');
    biomeToastEl.classList.add('is-visible');
    biomeToastTimer = 1.9;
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
        (state === 'playing' ? 0.28 + speedRatioVal * 0.62 : 0.06).toFixed(3)
      );
    }
    const scrapeStrength =
      state === 'playing' && wallProxVal > 0.64
        ? Math.min(1, (wallProxVal - 0.64) / 0.36)
        : 0;
    rootStyle.setProperty('--scrape-left', (side < 0 ? scrapeStrength : 0).toFixed(3));
    rootStyle.setProperty('--scrape-right', (side > 0 ? scrapeStrength : 0).toFixed(3));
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
    }, 55);
  }

  function showTitleScreen() {
    titleScreen.classList.remove('hidden');
    titleScreen.classList.add('active');
    hud.classList.add('hidden');
    gameoverScreen.classList.remove('active');
    gameoverScreen.classList.add('hidden');
    hideBiomeToast();
    updateEdgeOverlays(0, 0, 1);
  }

  function showPlayingHud() {
    titleScreen.classList.remove('active');
    titleScreen.classList.add('hidden');
    gameoverScreen.classList.remove('active');
    gameoverScreen.classList.add('hidden');
    hud.classList.remove('hidden');
  }

  function revealGameoverCard() {
    gameoverShown = true;
    gameoverScreen.classList.remove('hidden');
    gameoverScreen.classList.add('active');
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

  // --- Start / Instant Zero-Stutter Restart ---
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

    displayedDistance = -1;
    displayedSpeed = -1;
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

    track.sample(0, sampleJet);
    jet.applyTrackPose(sampleJet, totalTime);
    jet.getWorldPosition(jetWorldPos);

    snapCameraToTrack(0, false);

    environment.update(0, 0, jetWorldPos, 0, currentSpeed, totalTime);
    syncBiomeAt(0, false);
    hideBiomeToast();

    updateTelemetryUI(0, currentSpeed);
    updateEdgeOverlays(0, 0, 1);
    updateCamera(0.016);
    showPlayingHud();

    audio.playStart();
    audio.setState('playing');
    lastFrameTime = performance.now();
  }

  // --- Dramatic Slow-Motion Crash Sequence ---
  function triggerGameOver(hit) {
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
      2.5,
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
    updateEdgeOverlays(0, 0, 1);
    hideBiomeToast();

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
    const isNewBest = finalMeters > bestDistance;
    if (isNewBest) {
      bestDistance = finalMeters;
      saveIntStorage(BEST_DIST_KEY, bestDistance);
    }

    if (finalDistanceEl) finalDistanceEl.textContent = `${formatMeters(finalMeters)} m`;
    if (bestDistanceEl) bestDistanceEl.textContent = `${formatMeters(bestDistance)} m`;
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

  // --- Close Heroic Chase Camera + Slow-Mo Crash Orbit ---
  function updateCamera(dt) {
    if (state === 'gameover') {
      const t = crashRealElapsed;
      const pull = Math.min(1, t / 1.45);
      const easedPull = 1 - Math.pow(1 - pull, 2.3);

      const orbitAngle = crashOrbitBaseHeading + crashOrbitSide * (0.28 + easedPull * 0.62);
      const dist = 25 + easedPull * 23 + camOffsetZAdd;
      const height = 8.5 + easedPull * 11 + camOffsetYAdd;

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
      const shakeAmp = camShake * camShake * 2.0;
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
      // Keep the hero jet BIG & crisp on title screen too (+1.0 only, never pushed far away)
      const offsetZ = CAMERA.OFFSET_Z + camOffsetZAdd + titleCameraBlend * 1.0;
      sampleCamBehind(trackS, offsetZ, sampleJet, sampleCam);
      track.sample(trackS + (CAMERA.LOOK_AHEAD_DIST ?? 310), sampleLook);

      const hStep = 1 - Math.exp(-(CAMERA.HEADING_SMOOTH ?? 6.4) * dt);
      camHeading += wrapAngleDiff(sampleJet.yaw, camHeading) * hStep;

      const latTarget = latOffset * (CAMERA.FOLLOW_LAT_FACTOR ?? 0.74);
      camLat += (latTarget - camLat) * (1 - Math.exp(-(CAMERA.FOLLOW_LAT_SMOOTH ?? 7.5) * dt));

      const swayX = titleCameraBlend * Math.sin(totalTime * 0.44) * 5.2;
      const swayY = titleCameraBlend * Math.cos(totalTime * 0.34) * 0.75;

      const maxCamLat = Math.max(20, sampleCam.halfWidth - 14);
      const clampedLat = Math.max(-maxCamLat, Math.min(maxCamLat, camLat + swayX));

      const splineCamX = sampleCam.x + sampleCam.rx * clampedLat;
      const splineCamZ = sampleCam.z + sampleCam.rz * clampedLat;
      const projFwdX = -Math.sin(camHeading);
      const projFwdZ = -Math.cos(camHeading);
      const projCamX = jetWorldPos.x - projFwdX * offsetZ;
      const projCamZ = jetWorldPos.z - projFwdZ * offsetZ;

      tmpCamTarget.set(
        splineCamX * 0.52 + projCamX * 0.48,
        jetWorldPos.y + CAMERA.OFFSET_Y + camOffsetYAdd + titleCameraBlend * 0.55 + swayY,
        splineCamZ * 0.52 + projCamZ * 0.48
      );

      const posSmooth = 1 - Math.exp(-18.0 * dt);
      camPosX += (tmpCamTarget.x - camPosX) * posSmooth;
      camPosY += (tmpCamTarget.y - camPosY) * posSmooth;
      camPosZ += (tmpCamTarget.z - camPosZ) * posSmooth;

      // Exhilarating subtle airframe vibration near walls / high speed
      camShake = Math.max(0, camShake - dt * 2.4);
      const shakeAmp = camShake * camShake * 1.6;
      const vibeAmp =
        state === 'playing' ? 0.03 + speedRatio * 0.065 + wallProximity * wallProximity * 0.16 : 0;
      const vx =
        Math.sin(totalTime * 54) * vibeAmp +
        (Math.sin(totalTime * 68) + Math.cos(totalTime * 43)) * 0.5 * shakeAmp;
      const vy =
        Math.cos(totalTime * 47) * vibeAmp +
        (Math.cos(totalTime * 59) + Math.sin(totalTime * 37)) * 0.5 * shakeAmp;

      const targetRoll = bank * CAMERA.BANK_FOLLOW * (1 - titleCameraBlend * 0.42);
      camRoll += (targetRoll - camRoll) * (1 - Math.exp(-7.5 * dt));

      const targetFov =
        camBaseFov +
        (state === 'playing' ? speedRatio * (CAMERA.SPEED_FOV_ADD ?? 6.5) : 0) +
        bankAbs * (CAMERA.TURN_FOV_ADD ?? 3.5) * (1 - titleCameraBlend * 0.5) +
        titleCameraBlend * 0.6;
      camFov += (targetFov - camFov) * (1 - Math.exp(-5.0 * dt));

      camera.position.set(camPosX + vx, camPosY + vy, camPosZ);

      const lookLat = latOffset * 0.48;
      lookTarget.set(
        sampleLook.x + sampleLook.rx * lookLat + vx * 0.35,
        (CAMERA.LOOK_Y ?? 13.6) + titleCameraBlend * 0.9 + vy * 0.35,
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

  // Project sampled solid vertex positions of CoastalJetAirframe for exact rendered screen bounds
  function getJetScreenRect() {
    jet.group.updateWorldMatrix(true, true);
    camera.updateMatrixWorld();

    const targetNode = jet.group.getObjectByName('CoastalJetAirframe') || jet.group;
    targetNode.updateWorldMatrix(true, true);

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let found = false;

    const viewMat = camera.matrixWorldInverse;
    const projMat = camera.projectionMatrix;

    targetNode.traverse((obj) => {
      if (!obj.visible || !obj.isMesh || !obj.geometry) return;
      if (obj.userData && (obj.userData.isPlume || obj.userData.isEffect)) return;
      const mat = obj.material;
      if (mat && !Array.isArray(mat) && mat.blending === THREE.AdditiveBlending) return;
      const posAttr = obj.geometry.attributes?.position;
      if (!posAttr || posAttr.count === 0) return;

      const count = posAttr.count;
      const stride = Math.max(1, Math.floor(count / 120));
      const worldMat = obj.matrixWorld;

      for (let i = 0; i < count; i += stride) {
        cornerVec.fromBufferAttribute(posAttr, i);
        cornerVec.applyMatrix4(worldMat).applyMatrix4(viewMat);
        if (cornerVec.z >= -0.1) continue;
        cornerVec.applyMatrix4(projMat);
        const px = (cornerVec.x * 0.5 + 0.5) * viewW;
        const py = (-cornerVec.y * 0.5 + 0.5) * viewH;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
        found = true;
      }

      if ((count - 1) % stride !== 0) {
        cornerVec.fromBufferAttribute(posAttr, count - 1);
        cornerVec.applyMatrix4(worldMat).applyMatrix4(viewMat);
        if (cornerVec.z < -0.1) {
          cornerVec.applyMatrix4(projMat);
          const px = (cornerVec.x * 0.5 + 0.5) * viewW;
          const py = (-cornerVec.y * 0.5 + 0.5) * viewH;
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
          found = true;
        }
      }
    });

    if (!found) {
      return { x: 0, y: 0, width: 0, height: 0, widthPct: 0, heightPct: 0 };
    }

    const width = Math.max(0, maxX - minX);
    const height = Math.max(0, maxY - minY);
    return {
      x: Math.round(minX * 10) / 10,
      y: Math.round(minY * 10) / 10,
      width: Math.round(width * 10) / 10,
      height: Math.round(height * 10) / 10,
      widthPct: Math.round((width / viewW) * 1000) / 10,
      heightPct: Math.round((height / viewH) * 1000) / 10
    };
  }

  function renderFrame() {
    renderer.render(scene, camera);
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

    if (state === 'title') {
      timeScale = 1.0;
      const demoSpeed = WORLD.BASE_SPEED * 0.8;
      currentSpeed = demoSpeed;
      trackS += demoSpeed * dt;
      track.sample(trackS, sampleJet);
      track.sample(trackS + 320, sampleAhead);

      // Silky autopilot flyover carving smoothly through the sunlit tropical archipelago
      const targetLat = -Math.max(-36, Math.min(36, sampleAhead.curvature * 22000));
      jet.update(dt, sampleJet.curvature, demoSpeed, false, true, totalTime, targetLat);
      jet.applyTrackPose(sampleJet, totalTime);
      jet.getWorldPosition(jetWorldPos);

      const bankNorm = Math.max(-1, Math.min(1, jet.getBank() / JET.MAX_BANK));
      const bankAbs = Math.abs(bankNorm);
      environment.update(dt, trackS, jetWorldPos, jet.getLateralOffset(), demoSpeed, totalTime);
      effects.updateFlightEffects(dt, jetWorldPos, sampleJet, 0.5, bankAbs, 0, 1, false, bankNorm);
      syncBiomeAt(trackS, false);
      audio.update(dt, bankAbs * 0.35, 0.5, 0, 1.0);
    } else if (state === 'playing') {
      timeScale = 1.0;
      playElapsed += dt;
      currentSpeed = computeSpeedAt(trackS);
      speedRatio = Math.max(
        0,
        Math.min(
          1,
          (currentSpeed - WORLD.BASE_SPEED) / Math.max(1, WORLD.MAX_SPEED - WORLD.BASE_SPEED)
        )
      );

      trackS += currentSpeed * dt;
      track.sample(trackS, sampleJet);

      jet.update(dt, sampleJet.curvature, currentSpeed, true, false, totalTime, 0);
      jet.applyTrackPose(sampleJet, totalTime);
      jet.getWorldPosition(jetWorldPos);

      const latOffset = jet.getLateralOffset();
      const bankNorm = Math.max(-1, Math.min(1, jet.getBank() / JET.MAX_BANK));
      const bankAbs = Math.abs(bankNorm);

      environment.update(dt, trackS, jetWorldPos, latOffset, currentSpeed, totalTime);
      wallProximity = environment.getWallProximity(trackS, latOffset, JET.COLLISION_HALF_SPAN);
      wallSide = latOffset >= 0 ? 1 : -1;

      effects.updateFlightEffects(
        dt,
        jetWorldPos,
        sampleJet,
        speedRatio,
        bankAbs,
        wallProximity,
        wallSide,
        true,
        bankNorm
      );

      syncBiomeAt(trackS, true);
      updateTelemetryUI(trackS, currentSpeed);
      updateEdgeOverlays(speedRatio, wallProximity, wallSide);
      audio.update(dt, bankAbs, speedRatio, wallProximity, 1.0);

      if (playElapsed > 0.65) {
        const hit = environment.checkCollision(trackS, latOffset, JET.COLLISION_HALF_SPAN);
        if (hit) {
          triggerGameOver(hit);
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
        effects.updateFlightEffects(simDt, null, null, 0, 0, 0, 1, false, 0);
        environment.update(simDt, trackS, impactPos, jet.getLateralOffset(), 0, totalTime);
      }

      audio.update(dt, 0, 0, 0, timeScale);

      if (!gameoverShown && crashRealElapsed >= 1.05) {
        revealGameoverCard();
      }
    }

    updateCamera(dt);
    renderFrame();
  }

  // Initial scene setup & first render
  showTitleScreen();
  track.sample(0, sampleJet);
  jet.applyTrackPose(sampleJet, 0);
  jet.getWorldPosition(jetWorldPos);
  environment.update(0, 0, jetWorldPos, 0, WORLD.BASE_SPEED * 0.8, 0);
  snapCameraToTrack(0, true);
  updateCamera(0.016);
  syncBiomeAt(0, false);
  renderFrame();
  audio.setState('title');

  rafId = window.requestAnimationFrame(tick);

  // Verification / inspection hook
  window.__AERO_COAST__ = {
    getBackend: () => backendName,
    getState: () => state,
    getDistance: () => trackS,
    getSpeed: () => currentSpeed,
    getDrawCalls: () => renderer.info.render.calls,
    getCurrentBiome: () => environment.getCurrentBiome(trackS),
    getJetScreenRect,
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
      updateTelemetryUI(trackS, currentSpeed);
      renderFrame();
    },
    triggerCrash: () => {
      if (state !== 'gameover') {
        const side = jet.getLateralOffset() >= 0 ? 1 : -1;
        track.sample(trackS, sampleJet);
        jet.getWorldPosition(jetWorldPos);
        triggerGameOver({
          side,
          x: jetWorldPos.x,
          y: jetWorldPos.y,
          z: jetWorldPos.z,
          nx: -sampleJet.rx * side,
          ny: 0.14,
          nz: -sampleJet.rz * side,
          kind: 'wall'
        });
      }
    }
  };

  window.addEventListener('beforeunload', () => {
    window.cancelAnimationFrame(rafId);
    if (flashTimeoutId) window.clearTimeout(flashTimeoutId);
    clearAllInputs();
    effects.dispose();
    jet.dispose();
    environment.dispose();
    disposeTextures(textures);
    audio.dispose();
    renderer.dispose();
  });
}

try {
  boot();
} catch (err) {
  console.error('[AERO COAST v4] Fatal initialization error:', err);
}
