import * as THREE from 'three';
import './style.css';
import { WORLD, JET, CAMERA, COLORS, STORAGE_KEYS } from './config.js';
import { createTextures, disposeTextures } from './textures.js';
import { createJet } from './jet.js';
import { createEnvironment } from './environment.js';
import { createAudio } from './audio.js';
import { createCrashEffects } from './effects.js';

// --- DOM Elements ---
const canvas = document.getElementById('game-canvas');
const flashOverlay = document.getElementById('flash-overlay');
const titleScreen = document.getElementById('title-screen');
const hud = document.getElementById('hud');
const gameoverScreen = document.getElementById('gameover-screen');
const distanceValueEl = document.getElementById('distance-value');
const distanceUnitEl = document.querySelector('.distance-unit');
const finalDistanceEl = document.getElementById('final-distance');
const bestDistanceEl = document.getElementById('best-distance');
const newBestBadgeEl = document.getElementById('new-best-badge');
const btnPlay = document.getElementById('btn-play');
const btnRestart = document.getElementById('btn-restart');
const btnLeft = document.getElementById('btn-left');
const btnRight = document.getElementById('btn-right');

// --- Storage helpers (safe in private mode / sandboxed iframes) ---
function loadBestDistance() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.BEST_DISTANCE);
    const parsed = parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function saveBestDistance(meters) {
  try {
    window.localStorage.setItem(STORAGE_KEYS.BEST_DISTANCE, String(Math.max(0, Math.floor(meters))));
  } catch {
    // Ignore storage errors gracefully
  }
}

const numberFormatter = new Intl.NumberFormat('en-US');

function formatMeters(meters) {
  return numberFormatter.format(Math.max(0, Math.floor(meters)));
}

// --- Renderer ---
const isSmallOrTouch = () =>
  window.matchMedia('(pointer: coarse)').matches || Math.min(window.innerWidth, window.innerHeight) < 768;

function getTargetDpr() {
  const raw = window.devicePixelRatio || 1;
  return Math.min(raw, isSmallOrTouch() ? 1.75 : 2);
}

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
  alpha: false
});
renderer.setPixelRatio(getTargetDpr());
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(COLORS.SKY_HORIZON);

const camera = new THREE.PerspectiveCamera(
  CAMERA.BASE_FOV,
  window.innerWidth / Math.max(1, window.innerHeight),
  0.5,
  2400
);

// --- Responsive FOV & Chase Offset (keeps jet + flanking corridor legible on phones & desktops) ---
let camBaseFov = CAMERA.BASE_FOV;
let camOffsetZAdd = 0;
let camOffsetYAdd = 0;

function updateViewport() {
  const width = Math.max(1, window.innerWidth);
  const height = Math.max(1, window.innerHeight);
  const aspect = width / height;

  renderer.setPixelRatio(getTargetDpr());
  renderer.setSize(width, height, false);
  camera.aspect = aspect;

  if (aspect >= 1.15) {
    camBaseFov = CAMERA.BASE_FOV;
    camOffsetZAdd = 0;
    camOffsetYAdd = 0;
  } else {
    // Smoothly widen vertical FOV and pull back slightly on portrait phones
    const t = Math.min(1, Math.max(0, (1.15 - aspect) / (1.15 - 0.46)));
    const smoothT = t * t * (3 - 2 * t);
    camBaseFov = CAMERA.BASE_FOV + smoothT * 24;
    camOffsetZAdd = smoothT * 5.8;
    camOffsetYAdd = smoothT * 1.4;
  }

  camera.fov = camBaseFov;
  camera.updateProjectionMatrix();
}

updateViewport();

// --- Modules ---
const textures = createTextures(THREE);
if (textures && typeof textures.createEnvMap === 'function') {
  const envMap = textures.createEnvMap(renderer);
  if (envMap) {
    scene.environment = envMap;
  }
}

const config = { WORLD, JET, CAMERA, COLORS, STORAGE_KEYS };
const environment = createEnvironment(THREE, scene, textures, config);
const jet = createJet(THREE, textures, config);
scene.add(jet.group);

const crashEffects = createCrashEffects(THREE, scene, textures);
const audio = createAudio();

// --- Game State ---
let state = 'title'; // 'title' | 'playing' | 'gameover'
let bestDistance = loadBestDistance();
let distance = 0;
let displayedDistance = -1;
let totalTime = 0;
let playElapsed = 0;
let hitstopTimer = 0;
let gameoverDelayTimer = 0;
let gameoverShown = false;
let flashTimeoutId = 0;
let lastFrameTime = performance.now();
let rafId = 0;
let isContextLost = false;

// --- Camera State ---
let camX = 0;
let camY = WORLD.ALTITUDE + CAMERA.OFFSET_Y + camOffsetYAdd;
let camZ = CAMERA.OFFSET_Z + camOffsetZAdd;
let camRoll = 0;
let camFov = camBaseFov;
let camShake = 0;
let titleCameraBlend = 1; // 1 in title flyover, smoothly decays to 0 in flight
let crashPosX = 0;
let crashPosY = WORLD.ALTITUDE;
let crashPosZ = 0;

// --- Pre-allocated look target vector ---
const lookTarget = new THREE.Vector3();

function snapCameraToJet(isTitle) {
  const pos = jet.getPosition();
  titleCameraBlend = isTitle ? 1 : 0;
  camX = pos.x * CAMERA.FOLLOW_X_FACTOR;
  camY = pos.y + CAMERA.OFFSET_Y + camOffsetYAdd + (isTitle ? 1.5 : 0);
  camZ = pos.z + CAMERA.OFFSET_Z + camOffsetZAdd + (isTitle ? 3.2 : 0);
  camRoll = 0;
  camFov = camBaseFov + (isTitle ? 2 : 0);
  camShake = 0;
}

snapCameraToJet(true);

// --- Bulletproof Input Tracking (Desktop + Multi-Touch Pointer) ---
const leftKeys = new Set();
const rightKeys = new Set();
const leftPointers = new Set();
const rightPointers = new Set();

function syncInputState() {
  const leftHeld = state === 'playing' && (leftKeys.size > 0 || leftPointers.size > 0);
  const rightHeld = state === 'playing' && (rightKeys.size > 0 || rightPointers.size > 0);
  jet.setInput(leftHeld, rightHeld);
  btnLeft.classList.toggle('is-pressed', leftHeld);
  btnRight.classList.toggle('is-pressed', rightHeld);
}

function clearAllInputs() {
  leftKeys.clear();
  rightKeys.clear();
  leftPointers.clear();
  rightPointers.clear();
  syncInputState();
}

function bindSteerButton(btn, pointerSet) {
  const addPointer = (e) => {
    e.preventDefault();
    audio.unlock();
    if (state !== 'playing') return;
    pointerSet.add(e.pointerId);
    if (typeof btn.setPointerCapture === 'function') {
      try {
        btn.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture errors on unsupported devices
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
    // Only release on mouse leave if mouse button is no longer pressed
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

// Prevent double-tap zoom quirks on mobile canvas
document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });

// --- UI State Helpers ---
function updateDistanceUI(meters) {
  const intMeters = Math.max(0, Math.floor(meters));
  if (intMeters === displayedDistance) return;
  displayedDistance = intMeters;
  distanceValueEl.textContent = formatMeters(intMeters);
  if (distanceUnitEl) {
    distanceUnitEl.textContent = 'm';
  }
}

function triggerImpactFlash() {
  if (flashTimeoutId) {
    window.clearTimeout(flashTimeoutId);
    flashTimeoutId = 0;
  }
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

// --- Start / Immediate Restart ---
function startGame(isRestart) {
  audio.unlock();
  clearAllInputs();

  if (flashTimeoutId) {
    window.clearTimeout(flashTimeoutId);
    flashTimeoutId = 0;
  }
  flashOverlay.classList.remove('is-flashing');

  state = 'playing';
  distance = 0;
  displayedDistance = -1;
  playElapsed = 0;
  hitstopTimer = 0;
  gameoverDelayTimer = 0;
  gameoverShown = false;
  camShake = 0;

  crashEffects.reset();
  jet.reset();
  jet.setVisible(true);
  environment.reset();

  // Keep title camera ease-in only when starting fresh from title; snap crisply on restart
  if (isRestart) {
    snapCameraToJet(false);
  } else {
    titleCameraBlend = 0.85;
    camX = 0;
    camZ = CAMERA.OFFSET_Z + camOffsetZAdd + 2.4;
    camY = WORLD.ALTITUDE + CAMERA.OFFSET_Y + camOffsetYAdd + 1.1;
  }

  // Warm initial world update so first rendered frame after Play/Restart is spotless
  environment.update(0, 0, 0, 1, totalTime);
  updateDistanceUI(0);
  showPlayingHud();

  audio.playStart();
  audio.setState('playing');
  lastFrameTime = performance.now();
}

function triggerGameOver() {
  state = 'gameover';
  hitstopTimer = 0.06; // crisp 60ms impact hitstop
  gameoverDelayTimer = 0.56;
  gameoverShown = false;

  const pos = jet.getPosition();
  const velX = jet.getVelocityX();
  crashPosX = pos.x;
  crashPosY = pos.y;
  crashPosZ = pos.z;

  clearAllInputs();
  jet.setVisible(false);
  crashEffects.trigger(pos.x, pos.y, pos.z, velX);
  triggerImpactFlash();
  camShake = 1.0;

  hud.classList.add('hidden');
  audio.playCollision();
  audio.setState('gameover');

  const finalMeters = Math.max(0, Math.floor(distance));
  const isNewBest = finalMeters > bestDistance;
  if (isNewBest) {
    bestDistance = finalMeters;
    saveBestDistance(bestDistance);
  }

  finalDistanceEl.textContent = `${formatMeters(finalMeters)} m`;
  bestDistanceEl.textContent = `${formatMeters(bestDistance)} m`;
  newBestBadgeEl.classList.toggle('hidden', !isNewBest);
}

// Button bindings
btnPlay.addEventListener('click', () => {
  if (state === 'title') startGame(false);
});

btnRestart.addEventListener('click', () => {
  if (state === 'gameover') startGame(true);
});

// WebGL context loss guard
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  isContextLost = true;
  clearAllInputs();
});

canvas.addEventListener('webglcontextrestored', () => {
  isContextLost = false;
  lastFrameTime = performance.now();
});

// --- Camera Update ---
function updateCamera(dt) {
  const pos = jet.getPosition();
  const bank = jet.getBank();
  const bankAbs = Math.min(1, Math.abs(bank) / JET.MAX_BANK);

  if (state === 'gameover') {
    // Gently pull slightly back while shaking on impact so debris burst fills the frame
    const targetX = crashPosX * 0.72;
    const targetY = crashPosY + CAMERA.OFFSET_Y + camOffsetYAdd + 1.8;
    const targetZ = crashPosZ + CAMERA.OFFSET_Z + camOffsetZAdd + 5.2;

    const k = 1 - Math.exp(-3.2 * dt);
    camX += (targetX - camX) * k;
    camY += (targetY - camY) * k;
    camZ += (targetZ - camZ) * k;
    camRoll += (0 - camRoll) * (1 - Math.exp(-4.0 * dt));
    camFov += (camBaseFov - camFov) * (1 - Math.exp(-4.0 * dt));

    camShake = Math.max(0, camShake - dt * 1.65);
    const shakeAmp = camShake * camShake * 1.55;
    const sx = (Math.sin(totalTime * 68) + Math.cos(totalTime * 43)) * 0.5 * shakeAmp;
    const sy = (Math.cos(totalTime * 59) + Math.sin(totalTime * 37)) * 0.5 * shakeAmp;

    camera.position.set(camX + sx, camY + sy, camZ);
    lookTarget.set(
      crashPosX * 0.85 + sx * 0.35,
      crashPosY + 0.5 + sy * 0.35,
      crashPosZ - 14
    );
    camera.lookAt(lookTarget);
    camera.rotateZ(camRoll);
  } else {
    // Smooth settle from title panoramic angle into crisp chase framing
    const blendTarget = state === 'title' ? 1 : 0;
    titleCameraBlend += (blendTarget - titleCameraBlend) * (1 - Math.exp(-3.6 * dt));

    const swayX = titleCameraBlend * Math.sin(totalTime * 0.42) * 2.2;
    const swayY = titleCameraBlend * Math.cos(totalTime * 0.31) * 0.55;

    const targetX = pos.x * CAMERA.FOLLOW_X_FACTOR + swayX;
    const targetY =
      pos.y + CAMERA.OFFSET_Y + camOffsetYAdd + titleCameraBlend * 1.5 + swayY;
    const targetZ =
      pos.z + CAMERA.OFFSET_Z + camOffsetZAdd + titleCameraBlend * 3.2;

    const smoothX = 1 - Math.exp(-CAMERA.FOLLOW_X_SMOOTH * dt);
    const smoothY = 1 - Math.exp(-5.4 * dt);

    camX += (targetX - camX) * smoothX;
    camY += (targetY - camY) * smoothY;
    camZ = targetZ;

    // Roll gently with the jet into turns (bank is signed rotation.z: negative when banking right)
    const targetRoll = bank * CAMERA.BANK_FOLLOW * (1 - titleCameraBlend * 0.4);
    camRoll += (targetRoll - camRoll) * (1 - Math.exp(-6.5 * dt));

    const targetFov =
      camBaseFov +
      bankAbs * CAMERA.TURN_FOV_ADD * (1 - titleCameraBlend * 0.5) +
      titleCameraBlend * 2.0;
    camFov += (targetFov - camFov) * (1 - Math.exp(-5.0 * dt));

    camera.position.set(camX, camY, camZ);
    lookTarget.set(
      pos.x * 0.62 + camX * 0.25,
      CAMERA.LOOK_Y + (pos.y - WORLD.ALTITUDE) * 0.5 + titleCameraBlend * 0.7,
      pos.z + CAMERA.LOOK_AHEAD_Z
    );
    camera.lookAt(lookTarget);
    camera.rotateZ(camRoll);
  }

  if (Math.abs(camera.fov - camFov) > 0.02) {
    camera.fov = camFov;
    camera.updateProjectionMatrix();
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

  if (state === 'title') {
    const pos = jet.getPosition();
    const safeTargetX = environment.getSafeXAt(pos.z - 38);
    jet.update(dt, false, true, totalTime, safeTargetX);

    const nextPos = jet.getPosition();
    // Loop title world gently if autopilot ever drifts super far (seamless infinite world handles it anyway)
    environment.update(dt, nextPos.z, nextPos.x, 0.92, totalTime);

    const bankAbs = Math.min(1, Math.abs(jet.getBank()) / JET.MAX_BANK);
    audio.update(dt, bankAbs * 0.45, 0.55);
  } else if (state === 'playing') {
    playElapsed += dt;
    jet.update(dt, true, false, totalTime, 0);

    const pos = jet.getPosition();
    const speedRatio = jet.getSpeedRatio();
    environment.update(dt, pos.z, pos.x, speedRatio, totalTime);

    distance = Math.max(0, -pos.z);
    updateDistanceUI(distance);

    const bankAbs = Math.min(1, Math.abs(jet.getBank()) / JET.MAX_BANK);
    audio.update(dt, bankAbs, speedRatio);

    // Small safety grace window on start (opening corridor is already clear)
    if (playElapsed > 1.5) {
      const colliders = jet.getColliders();
      if (environment.checkCollision(colliders)) {
        triggerGameOver();
      }
    }
  } else if (state === 'gameover') {
    if (hitstopTimer > 0) {
      hitstopTimer = Math.max(0, hitstopTimer - dt);
    } else {
      crashEffects.update(dt);
      environment.update(dt * 0.14, crashPosZ, crashPosX, 0.15, totalTime);
    }

    audio.update(dt, 0, 0);

    if (!gameoverShown) {
      gameoverDelayTimer -= dt;
      if (gameoverDelayTimer <= 0) {
        revealGameoverCard();
      }
    }
  }

  updateCamera(dt);
  renderer.render(scene, camera);
}

// Initial scene setup & first render
showTitleScreen();
environment.update(0, 0, 0, 0.92, 0);
updateCamera(0.016);
renderer.render(scene, camera);

// Initialize audio state cleanly (stays silent until unlocked by user gesture)
audio.setState('title');

rafId = window.requestAnimationFrame(tick);

// Optional cleanup on page unload
window.addEventListener('beforeunload', () => {
  window.cancelAnimationFrame(rafId);
  if (flashTimeoutId) window.clearTimeout(flashTimeoutId);
  crashEffects.dispose();
  jet.dispose();
  environment.dispose();
  audio.dispose();
  disposeTextures(textures);
  renderer.dispose();
});
