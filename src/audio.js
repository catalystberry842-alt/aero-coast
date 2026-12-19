/**
 * Procedural zero-asset Web Audio API engine for AERO COAST.
 *
 * All sound is synthesized in real time with zero per-frame allocations:
 *  - Supersonic afterburner engine (deep sub-rumble, resonant sawtooth turbine
 *    core, twin-detuned triangle body, shock-diamond roar, aggressive exhaust
 *    hiss, and twin-spool climbing compressor scream tuned for 900 m/s)
 *  - Coastal wind bed + bank-linked wing-buffet rush
 *  - Dual resonant canyon wall-proximity reflection whoosh
 *  - Slow-motion audio drop (smooth bed lowpass sweep, pitch drop, and ducking)
 *  - Uplifting harmonic portal/biome-shift whoosh (~1.15s)
 *  - Combat SFX: rate-limited radar lock-on chirp, supersonic missile launch
 *    whoosh/sizzle, naval ship vs. fighter explosions, and flak damage hit + beep
 *  - Massive cinematic supersonic collision: sub-bass shockwave boom,
 *    slow-mo resonant drop, crackling metallic fuselage tear, staggered
 *    shatter & ringing debris pings, and wide ocean splash spray (~1.55s)
 *  - Tight master dynamics compressor + safety peak limiter (phone & desktop safe)
 */

const VALID_MODES = new Set(['title', 'playing', 'gameover']);
const MIN_EXP_GAIN = 0.0001;
const MASTER_TARGET_GAIN = 0.88;
const BED_OPEN_FREQ = 18000;
const BED_SLOWMO_FREQ = 210;
const LOCK_TONE_COOLDOWN = 0.18;
const MISSILE_COOLDOWN = 0.065;
const EXPLOSION_COOLDOWN = 0.04;
const HIT_DAMAGE_COOLDOWN = 0.12;

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

function getAudioContextClass() {
  if (typeof window !== 'undefined') {
    return window.AudioContext || window.webkitAudioContext || null;
  }
  if (typeof globalThis !== 'undefined') {
    return globalThis.AudioContext || globalThis.webkitAudioContext || null;
  }
  return null;
}

/**
 * Generates a seamlessly loopable pink noise buffer using Paul Kellet's
 * 7-pole approximation with an equal-power tail cross-fade.
 */
function createPinkNoiseBuffer(ctx, durationSeconds, channels) {
  const sampleRate = ctx.sampleRate || 48000;
  const length = Math.max(1024, Math.floor(sampleRate * durationSeconds));
  const fadeSamples = Math.min(Math.floor(length * 0.08), Math.floor(sampleRate * 0.12));
  const buffer = ctx.createBuffer(channels, length, sampleRate);

  for (let ch = 0; ch < channels; ch++) {
    const data = buffer.getChannelData(ch);
    const totalLen = length + fadeSamples;
    const raw = new Float32Array(totalLen);

    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    let peak = 0.001;

    for (let i = 0; i < totalLen; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      const sample = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;
      raw[i] = sample;
      const abs = Math.abs(sample);
      if (abs > peak) peak = abs;
    }

    const norm = 0.85 / peak;
    for (let i = 0; i < length; i++) {
      data[i] = raw[i] * norm;
    }

    // Equal-power cross-fade at the loop seam to prevent clicks
    for (let i = 0; i < fadeSamples; i++) {
      const t = i / fadeSamples;
      const fadeIn = Math.sin(t * Math.PI * 0.5);
      const fadeOut = Math.cos(t * Math.PI * 0.5);
      data[i] = data[i] * fadeIn + raw[length + i] * norm * fadeOut;
    }
  }

  return buffer;
}

/**
 * Generates a normalized white noise buffer with a soft loop seam.
 */
function createWhiteNoiseBuffer(ctx, durationSeconds, channels) {
  const sampleRate = ctx.sampleRate || 48000;
  const length = Math.max(1024, Math.floor(sampleRate * durationSeconds));
  const fadeSamples = Math.min(256, Math.floor(length * 0.05));
  const buffer = ctx.createBuffer(channels, length, sampleRate);

  for (let ch = 0; ch < channels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * 0.9;
    }
    for (let i = 0; i < fadeSamples; i++) {
      const t = i / fadeSamples;
      const tailIdx = length - fadeSamples + i;
      data[tailIdx] = data[tailIdx] * (1 - t) + data[i] * t;
    }
  }

  return buffer;
}

/**
 * Builds a gentle tanh soft-clipping curve for warm afterburner roar and
 * impact crunch without harsh digital edge distortion.
 */
function createSoftClipCurve(drive = 2.4, samples = 1024) {
  const curve = new Float32Array(samples);
  const norm = Math.tanh(drive);
  for (let i = 0; i < samples; i++) {
    const x = (i / (samples - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * drive) / norm;
  }
  return curve;
}

function safeStop(node) {
  if (!node) return;
  try {
    node.stop();
  } catch {
    // Node may already be stopped or never started
  }
}

function safeDisconnect(node) {
  if (!node) return;
  try {
    node.disconnect();
  } catch {
    // Already disconnected
  }
}

function setParamTarget(param, value, time, timeConstant) {
  if (param && typeof param.setTargetAtTime === 'function') {
    param.setTargetAtTime(value, time, timeConstant);
  }
}

export function createAudio() {
  let ctx = null;
  let disposed = false;
  let muted = false;
  let mode = 'title';
  let iosUnlocked = false;
  let maxSafeFreq = 18000;

  // Smoothed modulation state (zero per-frame allocations)
  let smoothBank = 0;
  let smoothSpeed = 0.5;
  let smoothWall = 0;
  let smoothTimeScale = 1;
  let engineSwellTime = 0;

  // Combat SFX rate-limiting timestamps (seconds on ctx.currentTime)
  let lastLockToneTime = -Infinity;
  let lastMissileTime = -Infinity;
  let lastEnemyExplosionTime = -Infinity;
  let lastHitDamageTime = -Infinity;

  // Reusable noise buffers & distortion curves
  let pinkStereoBuffer = null;
  let pinkMonoBuffer = null;
  let whiteMonoBuffer = null;
  let crunchCurve = null;
  let roarCurve = null;

  // Master bus & dynamics
  let masterBus = null;
  let busHighpass = null;
  let compressor = null;
  let limiter = null;
  let masterGain = null;

  // Sub-buses & slow-mo bed filter
  let engineGain = null;
  let windGain = null;
  let bedLowpass = null;
  let slowMoDuckGain = null;
  let sfxGain = null;

  // Persistent engine nodes (Supersonic Afterburner)
  let oscSub = null;
  let subFilter = null;
  let subGain = null;
  let oscCore = null;
  let oscBody = null;
  let oscWhine = null;
  let oscWhineHigh = null;
  let whineFilter = null;
  let coreFilter = null;
  let bodyFilter = null;
  let coreGain = null;
  let bodyGain = null;
  let whineGain = null;
  let whineHighGain = null;
  let jetNoiseSrc = null;
  let jetRoarFilter = null;
  let jetRoarShaper = null;
  let jetRoarGain = null;
  let jetHissFilter = null;
  let jetHissGain = null;
  let flutterLfo = null;
  let flutterGain = null;
  let burnLfo = null;
  let burnLfoGain = null;

  // Persistent wind & canyon wall-reflection nodes
  let windSrc = null;
  let windHighpass = null;
  let windFilter = null;
  let windBedGain = null;
  let bankRushFilter = null;
  let bankRushGain = null;
  let canyonFilterA = null;
  let canyonGainA = null;
  let canyonFilterB = null;
  let canyonGainB = null;
  let windLfo = null;
  let windLfoGain = null;

  // Track active one-shot sources and their helper nodes so dispose() disconnects everything immediately
  const activeOneShots = new Map();

  function trackOneShot(source, cleanupNodes) {
    activeOneShots.set(source, cleanupNodes || null);
    source.onended = () => {
      const nodes = activeOneShots.get(source);
      activeOneShots.delete(source);
      if (nodes) {
        for (let i = 0; i < nodes.length; i++) {
          safeDisconnect(nodes[i]);
        }
      }
      safeDisconnect(source);
    };
  }

  function applyMasterGain(timeConstant = 0.03) {
    if (!ctx || !masterGain) return;
    const now = ctx.currentTime;
    const target = muted ? 0 : MASTER_TARGET_GAIN;
    masterGain.gain.cancelScheduledValues(now);
    setParamTarget(masterGain.gain, target, now, timeConstant);
  }

  function resetSlowMoBed(now) {
    smoothTimeScale = 1;
    if (bedLowpass) {
      setParamTarget(bedLowpass.frequency, Math.min(BED_OPEN_FREQ, maxSafeFreq), now, 0.14);
      setParamTarget(bedLowpass.Q, 0.707, now, 0.14);
    }
    if (slowMoDuckGain) {
      setParamTarget(slowMoDuckGain.gain, 1.0, now, 0.14);
    }
    if (jetNoiseSrc && jetNoiseSrc.playbackRate) {
      setParamTarget(jetNoiseSrc.playbackRate, 1.0, now, 0.14);
    }
    if (windSrc && windSrc.playbackRate) {
      setParamTarget(windSrc.playbackRate, 1.0, now, 0.14);
    }
  }

  function applyModeTargets(immediate = false) {
    if (!ctx || !engineGain || !windGain) return;
    const now = ctx.currentTime;

    let targetEngine = 0.0;
    let targetWind = 0.0;
    let engineTau = 0.25;
    let windTau = 0.35;

    if (mode === 'title') {
      targetEngine = 0.16;
      targetWind = 0.22;
      engineTau = 0.36;
      windTau = 0.42;
      smoothWall = 0;
      resetSlowMoBed(now);
    } else if (mode === 'playing') {
      targetEngine = 0.68;
      targetWind = 0.50;
      engineTau = 0.18;
      windTau = 0.22;
      resetSlowMoBed(now);
    } else if (mode === 'gameover') {
      targetEngine = 0.0;
      targetWind = 0.20;
      engineTau = 0.24;
      windTau = 0.55;
    }

    if (immediate) {
      engineGain.gain.cancelScheduledValues(now);
      engineGain.gain.setValueAtTime(targetEngine, now);
      windGain.gain.cancelScheduledValues(now);
      windGain.gain.setValueAtTime(targetWind, now);
    } else {
      engineGain.gain.cancelScheduledValues(now);
      setParamTarget(engineGain.gain, targetEngine, now, engineTau);
      windGain.gain.cancelScheduledValues(now);
      setParamTarget(windGain.gain, targetWind, now, windTau);
    }

    // Base tone shaping for each mode
    if (mode === 'gameover') {
      setParamTarget(oscSub.frequency, 28, now, 0.28);
      setParamTarget(oscCore.frequency, 34, now, 0.26);
      setParamTarget(oscBody.frequency, 68, now, 0.26);
      setParamTarget(oscWhine.frequency, 210, now, 0.24);
      setParamTarget(oscWhineHigh.frequency, 315, now, 0.24);
      setParamTarget(whineHighGain.gain, 0.0, now, 0.2);
      setParamTarget(whineFilter.frequency, 900, now, 0.22);
      setParamTarget(coreFilter.frequency, 130, now, 0.22);
      setParamTarget(jetRoarGain.gain, 0.06, now, 0.22);
      setParamTarget(jetHissGain.gain, 0.03, now, 0.22);
      setParamTarget(windFilter.frequency, 340, now, 0.45);
      setParamTarget(bankRushGain.gain, 0, now, 0.14);
      setParamTarget(canyonGainA.gain, 0, now, 0.14);
      setParamTarget(canyonGainB.gain, 0, now, 0.14);
      setParamTarget(burnLfoGain.gain, 4, now, 0.2);
    } else if (mode === 'title') {
      setParamTarget(oscSub.frequency, 36, now, 0.3);
      setParamTarget(oscCore.frequency, 48, now, 0.3);
      setParamTarget(oscBody.frequency, 96, now, 0.3);
      setParamTarget(oscWhine.frequency, 340, now, 0.3);
      setParamTarget(oscWhineHigh.frequency, 510, now, 0.3);
      setParamTarget(whineGain.gain, 0.008, now, 0.3);
      setParamTarget(whineHighGain.gain, 0.003, now, 0.3);
      setParamTarget(whineFilter.frequency, 1500, now, 0.3);
      setParamTarget(coreFilter.frequency, 180, now, 0.3);
      setParamTarget(subGain.gain, 0.12, now, 0.3);
      setParamTarget(jetRoarGain.gain, 0.13, now, 0.3);
      setParamTarget(jetHissGain.gain, 0.05, now, 0.3);
      setParamTarget(windFilter.frequency, 420, now, 0.35);
      setParamTarget(bankRushGain.gain, 0.02, now, 0.25);
      setParamTarget(canyonGainA.gain, 0, now, 0.2);
      setParamTarget(canyonGainB.gain, 0, now, 0.2);
      setParamTarget(burnLfoGain.gain, 6, now, 0.25);
    }
  }

  function buildGraph() {
    const sampleRate = ctx.sampleRate || 48000;
    maxSafeFreq = clamp(sampleRate * 0.45, 8000, 20000);

    // Master chain: sub-buses -> masterBus -> highpass -> compressor -> safety limiter -> masterGain -> destination
    masterBus = ctx.createGain();
    masterBus.gain.value = 1.0;

    busHighpass = ctx.createBiquadFilter();
    busHighpass.type = 'highpass';
    busHighpass.frequency.value = 28;
    busHighpass.Q.value = 0.707;

    compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -15;
    compressor.knee.value = 16;
    compressor.ratio.value = 4.5;
    compressor.attack.value = 0.006;
    compressor.release.value = 0.16;

    limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -2.0;
    limiter.knee.value = 2.5;
    limiter.ratio.value = 16;
    limiter.attack.value = 0.0015;
    limiter.release.value = 0.075;

    masterGain = ctx.createGain();
    masterGain.gain.value = muted ? 0 : MASTER_TARGET_GAIN;

    masterBus.connect(busHighpass);
    busHighpass.connect(compressor);
    compressor.connect(limiter);
    limiter.connect(masterGain);
    masterGain.connect(ctx.destination);

    // Slow-motion bed filter & duck stage (engine + wind route through here; SFX bypasses for crisp crash clarity)
    bedLowpass = ctx.createBiquadFilter();
    bedLowpass.type = 'lowpass';
    bedLowpass.frequency.value = Math.min(BED_OPEN_FREQ, maxSafeFreq);
    bedLowpass.Q.value = 0.707;

    slowMoDuckGain = ctx.createGain();
    slowMoDuckGain.gain.value = 1.0;

    bedLowpass.connect(slowMoDuckGain);
    slowMoDuckGain.connect(masterBus);

    // Sub-buses
    engineGain = ctx.createGain();
    engineGain.gain.value = 0.0;
    engineGain.connect(bedLowpass);

    windGain = ctx.createGain();
    windGain.gain.value = 0.0;
    windGain.connect(bedLowpass);

    sfxGain = ctx.createGain();
    sfxGain.gain.value = 0.88;
    sfxGain.connect(masterBus);

    // Pre-generate noise buffers & soft-clip waveshaper curves
    pinkStereoBuffer = createPinkNoiseBuffer(ctx, 2.8, 2);
    pinkMonoBuffer = createPinkNoiseBuffer(ctx, 2.2, 1);
    whiteMonoBuffer = createWhiteNoiseBuffer(ctx, 1.5, 1);
    crunchCurve = createSoftClipCurve(2.6, 1024);
    roarCurve = createSoftClipCurve(1.85, 512);

    // --- Supersonic Afterburner Engine Layers ---
    // Layer A: Deep low-end sub-rumble
    oscSub = ctx.createOscillator();
    oscSub.type = 'sine';
    oscSub.frequency.value = 38;

    subFilter = ctx.createBiquadFilter();
    subFilter.type = 'lowpass';
    subFilter.frequency.value = 95;
    subFilter.Q.value = 0.9;

    subGain = ctx.createGain();
    subGain.gain.value = 0.16;

    oscSub.connect(subFilter);
    subFilter.connect(subGain);
    subGain.connect(engineGain);

    // Layer B: Warm sawtooth turbine core through resonant lowpass
    oscCore = ctx.createOscillator();
    oscCore.type = 'sawtooth';
    oscCore.frequency.value = 54;

    coreFilter = ctx.createBiquadFilter();
    coreFilter.type = 'lowpass';
    coreFilter.frequency.value = 210;
    coreFilter.Q.value = 1.75;

    coreGain = ctx.createGain();
    coreGain.gain.value = 0.22;

    oscCore.connect(coreFilter);
    coreFilter.connect(coreGain);
    coreGain.connect(engineGain);

    // Layer C: Triangle harmonic body (reads warmly on mobile speakers)
    oscBody = ctx.createOscillator();
    oscBody.type = 'triangle';
    oscBody.frequency.value = 108;

    bodyFilter = ctx.createBiquadFilter();
    bodyFilter.type = 'bandpass';
    bodyFilter.frequency.value = 290;
    bodyFilter.Q.value = 1.25;

    bodyGain = ctx.createGain();
    bodyGain.gain.value = 0.17;

    oscBody.connect(bodyFilter);
    bodyFilter.connect(bodyGain);
    bodyGain.connect(engineGain);

    // Layer D: Twin-spool supersonic compressor scream (softly lowpass-tamed)
    whineFilter = ctx.createBiquadFilter();
    whineFilter.type = 'lowpass';
    whineFilter.frequency.value = 1800;
    whineFilter.Q.value = 0.9;
    whineFilter.connect(engineGain);

    oscWhine = ctx.createOscillator();
    oscWhine.type = 'sine';
    oscWhine.frequency.value = 480;

    whineGain = ctx.createGain();
    whineGain.gain.value = 0.018;

    oscWhine.connect(whineGain);
    whineGain.connect(whineFilter);

    oscWhineHigh = ctx.createOscillator();
    oscWhineHigh.type = 'sine';
    oscWhineHigh.frequency.value = 720;

    whineHighGain = ctx.createGain();
    whineHighGain.gain.value = 0.008;

    oscWhineHigh.connect(whineHighGain);
    whineHighGain.connect(whineFilter);

    // Subtle organic twin-engine pitch shimmer
    flutterLfo = ctx.createOscillator();
    flutterLfo.type = 'sine';
    flutterLfo.frequency.value = 6.4;

    flutterGain = ctx.createGain();
    flutterGain.gain.value = 1.45;

    flutterLfo.connect(flutterGain);
    flutterGain.connect(oscBody.frequency);

    // Shared jet exhaust pink noise driving parallel roar + aggressive hiss layers
    jetNoiseSrc = ctx.createBufferSource();
    jetNoiseSrc.buffer = pinkMonoBuffer;
    jetNoiseSrc.loop = true;

    // Layer E: Low-mid saturated afterburner roar
    jetRoarFilter = ctx.createBiquadFilter();
    jetRoarFilter.type = 'bandpass';
    jetRoarFilter.frequency.value = 340;
    jetRoarFilter.Q.value = 0.95;

    jetRoarShaper = ctx.createWaveShaper();
    jetRoarShaper.curve = roarCurve;
    jetRoarShaper.oversample = 'none';

    jetRoarGain = ctx.createGain();
    jetRoarGain.gain.value = 0.18;

    jetNoiseSrc.connect(jetRoarFilter);
    jetRoarFilter.connect(jetRoarShaper);
    jetRoarShaper.connect(jetRoarGain);
    jetRoarGain.connect(engineGain);

    // Layer F: Aggressive high-speed jet turbine air hiss
    jetHissFilter = ctx.createBiquadFilter();
    jetHissFilter.type = 'bandpass';
    jetHissFilter.frequency.value = 1650;
    jetHissFilter.Q.value = 0.85;

    jetHissGain = ctx.createGain();
    jetHissGain.gain.value = 0.11;

    jetNoiseSrc.connect(jetHissFilter);
    jetHissFilter.connect(jetHissGain);
    jetHissGain.connect(engineGain);

    // Subtle afterburner shock-diamond rumble modulation
    burnLfo = ctx.createOscillator();
    burnLfo.type = 'sine';
    burnLfo.frequency.value = 15.5;

    burnLfoGain = ctx.createGain();
    burnLfoGain.gain.value = 14;

    burnLfo.connect(burnLfoGain);
    burnLfoGain.connect(jetRoarFilter.frequency);

    // --- Coastal Wind & Canyon Wall-Reflection Layers ---
    windSrc = ctx.createBufferSource();
    windSrc.buffer = pinkStereoBuffer;
    windSrc.loop = true;

    windHighpass = ctx.createBiquadFilter();
    windHighpass.type = 'highpass';
    windHighpass.frequency.value = 140;
    windHighpass.Q.value = 0.7;

    windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 520;
    windFilter.Q.value = 0.68;

    windBedGain = ctx.createGain();
    windBedGain.gain.value = 0.28;

    windSrc.connect(windHighpass);
    windHighpass.connect(windFilter);
    windFilter.connect(windBedGain);
    windBedGain.connect(windGain);

    // Bank-driven aerodynamic wing-buffet rush
    bankRushFilter = ctx.createBiquadFilter();
    bankRushFilter.type = 'bandpass';
    bankRushFilter.frequency.value = 1350;
    bankRushFilter.Q.value = 1.25;

    bankRushGain = ctx.createGain();
    bankRushGain.gain.value = 0.0;

    windHighpass.connect(bankRushFilter);
    bankRushFilter.connect(bankRushGain);
    bankRushGain.connect(windGain);

    // Wall-proximity dual resonant canyon reflection whoosh (zero extra BufferSource)
    canyonFilterA = ctx.createBiquadFilter();
    canyonFilterA.type = 'bandpass';
    canyonFilterA.frequency.value = 620;
    canyonFilterA.Q.value = 3.2;

    canyonGainA = ctx.createGain();
    canyonGainA.gain.value = 0.0;

    windHighpass.connect(canyonFilterA);
    canyonFilterA.connect(canyonGainA);
    canyonGainA.connect(windGain);

    canyonFilterB = ctx.createBiquadFilter();
    canyonFilterB.type = 'bandpass';
    canyonFilterB.frequency.value = 1480;
    canyonFilterB.Q.value = 3.8;

    canyonGainB = ctx.createGain();
    canyonGainB.gain.value = 0.0;

    windHighpass.connect(canyonFilterB);
    canyonFilterB.connect(canyonGainB);
    canyonGainB.connect(windGain);

    // Slow coastal breeze breathing LFO
    windLfo = ctx.createOscillator();
    windLfo.type = 'sine';
    windLfo.frequency.value = 0.27;

    windLfoGain = ctx.createGain();
    windLfoGain.gain.value = 48;

    windLfo.connect(windLfoGain);
    windLfoGain.connect(windFilter.frequency);

    // Start all persistent generators cleanly
    oscSub.start();
    oscCore.start();
    oscBody.start();
    oscWhine.start();
    oscWhineHigh.start();
    flutterLfo.start();
    burnLfo.start();
    jetNoiseSrc.start();
    windSrc.start();
    windLfo.start();

    applyModeTargets(true);
    // Fade in master smoothly on first unlock so there is zero pop
    if (!muted) {
      const now = ctx.currentTime;
      masterGain.gain.setValueAtTime(0.0, now);
      setParamTarget(masterGain.gain, MASTER_TARGET_GAIN, now, 0.08);
    }
  }

  function kickIosUnlock() {
    if (!ctx || iosUnlocked) return;
    try {
      const silent = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = silent;
      src.connect(ctx.destination);
      src.start(0);
      src.onended = () => {
        safeDisconnect(src);
      };
      iosUnlocked = true;
    } catch {
      // Non-fatal
    }
  }

  function unlock() {
    if (disposed) return;

    if (!ctx) {
      const AudioCtx = getAudioContextClass();
      if (!AudioCtx) return;
      try {
        ctx = new AudioCtx({ latencyHint: 'interactive' });
        buildGraph();
      } catch {
        ctx = null;
        return;
      }
    }

    kickIosUnlock();

    if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
      try {
        const promise = ctx.resume();
        if (promise && typeof promise.catch === 'function') {
          promise.catch(() => {});
        }
      } catch {
        // Autoplay policy may still block until next gesture
      }
    }

    applyMasterGain(0.05);
    applyModeTargets(false);
  }

  function setState(nextMode) {
    if (disposed || !VALID_MODES.has(nextMode)) return;
    mode = nextMode;
    applyModeTargets(false);
  }

  function update(dt, bankAbs = 0, speedRatio = 1, wallProximity = 0, timeScale = 1) {
    if (disposed || !ctx || ctx.state !== 'running') return;

    const step = clamp(dt, 0, 0.1);
    const targetBank = clamp(bankAbs, 0, 1);
    const targetSpeed = clamp(speedRatio, 0, 1.5);
    const targetWall = clamp(wallProximity, 0, 1);
    const targetTimeScale = clamp(timeScale, 0.08, 1.25);

    const bankAlpha = 1 - Math.exp(-step * 9.0);
    const speedAlpha = 1 - Math.exp(-step * 5.2);
    const wallAlpha = 1 - Math.exp(-step * 11.5);
    const timeAlpha = 1 - Math.exp(-step * 14.0);

    smoothBank += (targetBank - smoothBank) * bankAlpha;
    smoothSpeed += (targetSpeed - smoothSpeed) * speedAlpha;
    smoothWall += (targetWall - smoothWall) * wallAlpha;
    smoothTimeScale += (targetTimeScale - smoothTimeScale) * timeAlpha;
    engineSwellTime += step * smoothTimeScale;

    const now = ctx.currentTime;

    // --- Slow-Motion Audio Drop (active in both playing and gameover crash states) ---
    const slowFactor = clamp((1 - smoothTimeScale) / 0.78, 0, 1);
    const slowCurve = Math.pow(slowFactor, 0.75);
    const targetBedFreq = clamp(
      BED_OPEN_FREQ * Math.pow(BED_SLOWMO_FREQ / BED_OPEN_FREQ, slowCurve),
      160,
      maxSafeFreq
    );
    const targetBedQ = 0.707 + 2.2 * slowFactor;
    const targetDuck = 1.0 - 0.56 * slowFactor;
    const pitchScale = 0.40 + 0.60 * clamp(smoothTimeScale, 0, 1.15);

    setParamTarget(bedLowpass.frequency, targetBedFreq, now, 0.045);
    setParamTarget(bedLowpass.Q, targetBedQ, now, 0.045);
    setParamTarget(slowMoDuckGain.gain, targetDuck, now, 0.045);
    if (jetNoiseSrc && jetNoiseSrc.playbackRate) {
      setParamTarget(jetNoiseSrc.playbackRate, clamp(pitchScale, 0.32, 1.15), now, 0.05);
    }
    if (windSrc && windSrc.playbackRate) {
      setParamTarget(windSrc.playbackRate, clamp(pitchScale, 0.35, 1.15), now, 0.05);
    }

    if (mode === 'playing') {
      const slowBreath = Math.sin(engineSwellTime * 0.95) * 0.018;
      const bankLoad = smoothBank * smoothBank;
      const speedClamped = clamp(smoothSpeed, 0, 1.35);
      const speedPower = speedClamped * speedClamped * 0.35 + speedClamped * 0.65;
      const wallLoad = smoothWall * smoothWall * 0.55 + smoothWall * 0.45;
      const rockRibFlutter = Math.sin(engineSwellTime * 11.5) * 0.14 * smoothWall;

      // Supersonic afterburner pitches climb unmistakably with speed & banking (900 m/s combat feel)
      const subFreq = clamp((36 + 20 * speedPower + 6 * smoothBank) * pitchScale, 20, 120);
      const coreFreq = clamp((52 + 42 * speedClamped + 16 * smoothBank + slowBreath * 18) * pitchScale, 26, 175);
      const bodyFreq = coreFreq * 2.0;
      const whineFreq = clamp((440 + 820 * speedPower + 260 * smoothBank) * pitchScale, 140, 2250);
      const whineHighFreq = clamp(whineFreq * 1.502, 210, 3150);

      setParamTarget(oscSub.frequency, subFreq, now, 0.05);
      setParamTarget(oscCore.frequency, coreFreq, now, 0.05);
      setParamTarget(oscBody.frequency, bodyFreq, now, 0.05);
      setParamTarget(oscWhine.frequency, whineFreq, now, 0.05);
      setParamTarget(oscWhineHigh.frequency, whineHighFreq, now, 0.05);

      // Sub rumble & core warmth climb smoothly into fierce supersonic roar
      setParamTarget(subGain.gain, 0.14 + 0.18 * speedPower + 0.05 * smoothBank, now, 0.06);
      setParamTarget(coreFilter.frequency, clamp(210 + 560 * speedPower + 280 * bankLoad, 130, maxSafeFreq), now, 0.05);
      setParamTarget(coreFilter.Q, 1.7 + 1.0 * smoothBank + 0.45 * speedClamped, now, 0.06);
      setParamTarget(coreGain.gain, 0.19 + 0.12 * speedPower + 0.06 * smoothBank, now, 0.055);
      setParamTarget(bodyFilter.frequency, clamp(280 + 520 * speedPower + 240 * smoothBank, 160, maxSafeFreq), now, 0.05);
      setParamTarget(bodyGain.gain, 0.14 + 0.09 * speedPower + 0.05 * smoothBank, now, 0.055);

      // Twin-spool supersonic turbine scream (tamed by whineFilter so zero ear fatigue)
      setParamTarget(whineFilter.frequency, clamp(1600 + 1850 * speedPower + 420 * smoothBank, 900, Math.min(3900, maxSafeFreq)), now, 0.06);
      setParamTarget(whineGain.gain, 0.011 + 0.040 * speedPower + 0.022 * smoothBank, now, 0.055);
      setParamTarget(whineHighGain.gain, 0.004 + 0.019 * speedPower + 0.011 * smoothBank, now, 0.055);

      // Layered afterburner roar + aggressive turbine exhaust hiss
      setParamTarget(jetRoarFilter.frequency, clamp(270 + 460 * speedPower + 240 * smoothBank, 150, 1550), now, 0.05);
      setParamTarget(jetRoarGain.gain, 0.15 + 0.25 * speedPower + 0.12 * smoothBank, now, 0.055);
      setParamTarget(burnLfo.frequency, clamp(13 + 12 * speedClamped + 5 * smoothBank, 7, 34), now, 0.08);
      setParamTarget(burnLfoGain.gain, 10 + 34 * speedPower + 14 * smoothBank, now, 0.08);

      setParamTarget(jetHissFilter.frequency, clamp(1450 + 2600 * speedPower + 800 * smoothBank, 550, Math.min(5400, maxSafeFreq)), now, 0.05);
      setParamTarget(jetHissGain.gain, 0.07 + 0.23 * speedPower + 0.10 * smoothBank, now, 0.055);

      // Coastal wind bed + bank-driven wing-buffet rush
      setParamTarget(windFilter.frequency, clamp(420 + 780 * speedPower + 520 * smoothBank, 220, maxSafeFreq), now, 0.06);
      setParamTarget(windBedGain.gain, 0.21 + 0.21 * speedPower + 0.12 * smoothBank, now, 0.06);
      setParamTarget(bankRushFilter.frequency, clamp(1250 + 920 * speedPower + 1080 * smoothBank, 420, maxSafeFreq), now, 0.045);
      setParamTarget(bankRushGain.gain, 0.016 + 0.25 * bankLoad, now, 0.045);

      // Thrilling canyon wall-proximity reflection whoosh
      const canyonFreqA = clamp(440 + 1320 * wallLoad + 220 * speedClamped + rockRibFlutter * 180, 240, maxSafeFreq);
      const canyonFreqB = clamp(1020 + 2250 * wallLoad + 420 * speedClamped - rockRibFlutter * 340, 480, maxSafeFreq);
      setParamTarget(canyonFilterA.frequency, canyonFreqA, now, 0.04);
      setParamTarget(canyonFilterA.Q, 2.6 + 2.8 * smoothWall, now, 0.05);
      setParamTarget(canyonGainA.gain, 0.26 * wallLoad * (0.65 + 0.35 * speedClamped), now, 0.04);

      setParamTarget(canyonFilterB.frequency, canyonFreqB, now, 0.04);
      setParamTarget(canyonFilterB.Q, 3.0 + 3.0 * smoothWall, now, 0.05);
      setParamTarget(canyonGainB.gain, 0.18 * wallLoad * (0.6 + 0.4 * speedClamped), now, 0.04);
    } else if (mode === 'title') {
      const breeze = Math.sin(engineSwellTime * 0.55) * 0.04;
      const coreFreq = 48 + 4 * smoothBank;
      setParamTarget(oscSub.frequency, 36 + 2 * smoothBank, now, 0.16);
      setParamTarget(oscCore.frequency, coreFreq, now, 0.14);
      setParamTarget(oscBody.frequency, coreFreq * 2.0, now, 0.14);
      setParamTarget(oscWhine.frequency, 340 + 28 * smoothBank, now, 0.16);
      setParamTarget(oscWhineHigh.frequency, 510 + 42 * smoothBank, now, 0.16);
      setParamTarget(coreFilter.frequency, 175 + 45 * smoothBank, now, 0.16);
      setParamTarget(jetRoarFilter.frequency, 330 + 70 * smoothBank, now, 0.16);
      setParamTarget(jetRoarGain.gain, 0.13, now, 0.2);
      setParamTarget(jetHissGain.gain, 0.05, now, 0.2);
      setParamTarget(whineGain.gain, 0.008, now, 0.2);
      setParamTarget(whineHighGain.gain, 0.003, now, 0.2);

      setParamTarget(windFilter.frequency, 420 + 130 * smoothBank + breeze * 180, now, 0.18);
      setParamTarget(windBedGain.gain, 0.26 + 0.05 * smoothBank, now, 0.2);
      setParamTarget(bankRushGain.gain, 0.04 * smoothBank, now, 0.14);
      setParamTarget(canyonGainA.gain, 0, now, 0.14);
      setParamTarget(canyonGainB.gain, 0, now, 0.14);
    } else if (mode === 'gameover') {
      // Gentle residual coastal air + fading canyon echo under slow-mo filter
      setParamTarget(windFilter.frequency, clamp(330 + 140 * smoothWall, 180, maxSafeFreq), now, 0.2);
      setParamTarget(canyonGainA.gain, 0.05 * smoothWall, now, 0.12);
      setParamTarget(canyonGainB.gain, 0.03 * smoothWall, now, 0.12);
    }
  }

  function playStart() {
    if (disposed) return;
    unlock();
    if (!ctx || !sfxGain || muted) return;

    const now = ctx.currentTime;

    // 1. Afterburner ignition punch
    const ignite = ctx.createOscillator();
    const igniteGain = ctx.createGain();
    ignite.type = 'sine';
    ignite.frequency.setValueAtTime(118, now);
    ignite.frequency.exponentialRampToValueAtTime(48, now + 0.22);

    igniteGain.gain.setValueAtTime(MIN_EXP_GAIN, now);
    igniteGain.gain.linearRampToValueAtTime(0.32, now + 0.012);
    igniteGain.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.26);

    ignite.connect(igniteGain);
    igniteGain.connect(sfxGain);
    ignite.start(now);
    ignite.stop(now + 0.28);
    trackOneShot(ignite, [igniteGain]);

    // 2. Crisp uplifting turbine spool sweep (clean harmonic fifth)
    const sweep1 = ctx.createOscillator();
    const sweep2 = ctx.createOscillator();
    const sweepFilter = ctx.createBiquadFilter();
    const sweepGain = ctx.createGain();

    sweep1.type = 'triangle';
    sweep2.type = 'sine';
    sweep1.frequency.setValueAtTime(196, now); // G3
    sweep1.frequency.exponentialRampToValueAtTime(392, now + 0.22); // G4
    sweep1.frequency.exponentialRampToValueAtTime(523.25, now + 0.44); // C5

    sweep2.frequency.setValueAtTime(293.66, now); // D4
    sweep2.frequency.exponentialRampToValueAtTime(587.33, now + 0.28); // D5
    sweep2.frequency.exponentialRampToValueAtTime(783.99, now + 0.48); // G5

    sweepFilter.type = 'lowpass';
    sweepFilter.frequency.setValueAtTime(780, now);
    sweepFilter.frequency.exponentialRampToValueAtTime(3400, now + 0.24);
    sweepFilter.frequency.exponentialRampToValueAtTime(1450, now + 0.56);

    sweepGain.gain.setValueAtTime(MIN_EXP_GAIN, now);
    sweepGain.gain.linearRampToValueAtTime(0.115, now + 0.04);
    sweepGain.gain.exponentialRampToValueAtTime(0.058, now + 0.26);
    sweepGain.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.58);

    sweep1.connect(sweepFilter);
    sweep2.connect(sweepFilter);
    sweepFilter.connect(sweepGain);
    sweepGain.connect(sfxGain);

    sweep1.start(now);
    sweep2.start(now);
    sweep1.stop(now + 0.6);
    sweep2.stop(now + 0.6);
    trackOneShot(sweep1, [sweepFilter, sweepGain]);
    trackOneShot(sweep2);

    // 3. Supersonic takeoff air whoosh
    const whoosh = ctx.createBufferSource();
    whoosh.buffer = pinkMonoBuffer;
    whoosh.loop = false;

    const whooshFilter = ctx.createBiquadFilter();
    whooshFilter.type = 'bandpass';
    whooshFilter.Q.value = 1.45;
    whooshFilter.frequency.setValueAtTime(250, now);
    whooshFilter.frequency.exponentialRampToValueAtTime(2350, now + 0.28);
    whooshFilter.frequency.exponentialRampToValueAtTime(720, now + 0.58);

    const whooshGain = ctx.createGain();
    whooshGain.gain.setValueAtTime(MIN_EXP_GAIN, now);
    whooshGain.gain.linearRampToValueAtTime(0.28, now + 0.13);
    whooshGain.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.6);

    whoosh.connect(whooshFilter);
    whooshFilter.connect(whooshGain);
    whooshGain.connect(sfxGain);

    whoosh.start(now, 0, 0.62);
    whoosh.stop(now + 0.62);
    trackOneShot(whoosh, [whooshFilter, whooshGain]);
  }

  function playBiomeShift() {
    if (disposed || !ctx || !sfxGain || muted) return;

    const now = ctx.currentTime;

    // 1. Portal shockwave warp pulse
    const pulse = ctx.createOscillator();
    const pulseGain = ctx.createGain();
    pulse.type = 'sine';
    pulse.frequency.setValueAtTime(118, now);
    pulse.frequency.exponentialRampToValueAtTime(64, now + 0.34);

    pulseGain.gain.setValueAtTime(MIN_EXP_GAIN, now);
    pulseGain.gain.linearRampToValueAtTime(0.30, now + 0.018);
    pulseGain.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.40);

    pulse.connect(pulseGain);
    pulseGain.connect(sfxGain);
    pulse.start(now);
    pulse.stop(now + 0.42);
    trackOneShot(pulse, [pulseGain]);

    // 2. Wide uplifting atmospheric portal whoosh
    const whoosh = ctx.createBufferSource();
    whoosh.buffer = pinkStereoBuffer;
    whoosh.loop = false;

    const whooshFilter = ctx.createBiquadFilter();
    whooshFilter.type = 'bandpass';
    whooshFilter.Q.value = 1.75;
    whooshFilter.frequency.setValueAtTime(220, now);
    whooshFilter.frequency.exponentialRampToValueAtTime(3400, now + 0.32);
    whooshFilter.frequency.exponentialRampToValueAtTime(1100, now + 1.08);

    const whooshGain = ctx.createGain();
    whooshGain.gain.setValueAtTime(MIN_EXP_GAIN, now);
    whooshGain.gain.linearRampToValueAtTime(0.30, now + 0.16);
    whooshGain.gain.exponentialRampToValueAtTime(0.11, now + 0.48);
    whooshGain.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 1.12);

    whoosh.connect(whooshFilter);
    whooshFilter.connect(whooshGain);
    whooshGain.connect(sfxGain);

    whoosh.start(now, 0, 1.15);
    whoosh.stop(now + 1.15);
    trackOneShot(whoosh, [whooshFilter, whooshGain]);

    // 3. Luminous harmonic chord bloom (open D major add9 voicing)
    const chordFreqs = [
      { start: 293.66, end: 293.66 * 1.004, type: 'triangle', gain: 0.095 }, // D4
      { start: 440.0, end: 440.0 * 1.005, type: 'sine', gain: 0.078 },       // A4
      { start: 587.33, end: 587.33 * 1.006, type: 'triangle', gain: 0.068 }, // D5
      { start: 739.99, end: 739.99 * 1.006, type: 'sine', gain: 0.056 }      // F#5
    ];

    const chordFilter = ctx.createBiquadFilter();
    chordFilter.type = 'lowpass';
    chordFilter.Q.value = 1.2;
    chordFilter.frequency.setValueAtTime(680, now);
    chordFilter.frequency.exponentialRampToValueAtTime(Math.min(5200, maxSafeFreq), now + 0.28);
    chordFilter.frequency.exponentialRampToValueAtTime(1600, now + 1.1);

    const chordBus = ctx.createGain();
    chordBus.gain.setValueAtTime(MIN_EXP_GAIN, now);
    chordBus.gain.linearRampToValueAtTime(1.0, now + 0.08);
    chordBus.gain.exponentialRampToValueAtTime(0.42, now + 0.46);
    chordBus.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 1.14);

    chordFilter.connect(chordBus);
    chordBus.connect(sfxGain);

    for (let i = 0; i < chordFreqs.length; i++) {
      const note = chordFreqs[i];
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = note.type;
      osc.frequency.setValueAtTime(note.start, now);
      osc.frequency.exponentialRampToValueAtTime(note.end, now + 1.05);
      g.gain.setValueAtTime(note.gain, now);

      osc.connect(g);
      g.connect(chordFilter);

      osc.start(now);
      osc.stop(now + 1.16);
      if (i === 0) {
        trackOneShot(osc, [g, chordFilter, chordBus]);
      } else {
        trackOneShot(osc, [g]);
      }
    }

    // 4. Shimmering high portal chimes
    const chimes = [
      { delay: 0.05, freq: 1174.66, gain: 0.048, dur: 0.56 }, // D6
      { delay: 0.13, freq: 1760.0, gain: 0.036, dur: 0.62 }   // A6
    ];

    for (let i = 0; i < chimes.length; i++) {
      const c = chimes[i];
      const t = now + c.delay;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(c.freq, t);

      g.gain.setValueAtTime(MIN_EXP_GAIN, t);
      g.gain.linearRampToValueAtTime(c.gain, t + 0.02);
      g.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, t + c.dur);

      osc.connect(g);
      g.connect(sfxGain);
      osc.start(t);
      osc.stop(t + c.dur + 0.02);
      trackOneShot(osc, [g]);
    }
  }

  function playCollision() {
    if (disposed || !ctx || !sfxGain || muted) return;

    const now = ctx.currentTime;

    // 1. Huge sub-bass shockwave boom (120Hz -> 28Hz)
    const subOsc = ctx.createOscillator();
    const subGain = ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(120, now);
    subOsc.frequency.exponentialRampToValueAtTime(28, now + 0.66);

    subGain.gain.setValueAtTime(MIN_EXP_GAIN, now);
    subGain.gain.linearRampToValueAtTime(0.76, now + 0.006);
    subGain.gain.exponentialRampToValueAtTime(0.28, now + 0.24);
    subGain.gain.exponentialRampToValueAtTime(0.08, now + 0.62);
    subGain.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 1.18);

    subOsc.connect(subGain);
    subGain.connect(sfxGain);
    subOsc.start(now);
    subOsc.stop(now + 1.22);
    trackOneShot(subOsc, [subGain]);

    // 2. Dramatic slow-motion resonant drop sweep
    const dropOsc = ctx.createOscillator();
    const dropFilter = ctx.createBiquadFilter();
    const dropGain = ctx.createGain();
    dropOsc.type = 'sawtooth';
    dropOsc.frequency.setValueAtTime(235, now);
    dropOsc.frequency.exponentialRampToValueAtTime(36, now + 0.88);

    dropFilter.type = 'lowpass';
    dropFilter.Q.value = 3.2;
    dropFilter.frequency.setValueAtTime(920, now);
    dropFilter.frequency.exponentialRampToValueAtTime(90, now + 0.86);

    dropGain.gain.setValueAtTime(MIN_EXP_GAIN, now);
    dropGain.gain.linearRampToValueAtTime(0.26, now + 0.02);
    dropGain.gain.exponentialRampToValueAtTime(0.09, now + 0.42);
    dropGain.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.96);

    dropOsc.connect(dropFilter);
    dropFilter.connect(dropGain);
    dropGain.connect(sfxGain);
    dropOsc.start(now);
    dropOsc.stop(now + 1.0);
    trackOneShot(dropOsc, [dropFilter, dropGain]);

    // 3. Mid-low hull impact punch (cuts cleanly through phone speakers)
    const punchOsc = ctx.createOscillator();
    const punchGain = ctx.createGain();
    punchOsc.type = 'triangle';
    punchOsc.frequency.setValueAtTime(192, now);
    punchOsc.frequency.exponentialRampToValueAtTime(48, now + 0.24);

    punchGain.gain.setValueAtTime(MIN_EXP_GAIN, now);
    punchGain.gain.linearRampToValueAtTime(0.42, now + 0.004);
    punchGain.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.30);

    punchOsc.connect(punchGain);
    punchGain.connect(sfxGain);
    punchOsc.start(now);
    punchOsc.stop(now + 0.32);
    trackOneShot(punchOsc, [punchGain]);

    // 4. Layered crackling metallic fuselage tear (saturated noise burst)
    const burst = ctx.createBufferSource();
    burst.buffer = whiteMonoBuffer;
    burst.loop = false;

    const burstFilter = ctx.createBiquadFilter();
    burstFilter.type = 'lowpass';
    burstFilter.Q.value = 1.05;
    burstFilter.frequency.setValueAtTime(4600, now);
    burstFilter.frequency.exponentialRampToValueAtTime(540, now + 0.34);
    burstFilter.frequency.exponentialRampToValueAtTime(175, now + 0.92);

    const shaper = ctx.createWaveShaper();
    shaper.curve = crunchCurve;
    shaper.oversample = 'none';

    const burstGain = ctx.createGain();
    burstGain.gain.setValueAtTime(MIN_EXP_GAIN, now);
    burstGain.gain.linearRampToValueAtTime(0.46, now + 0.006);
    burstGain.gain.exponentialRampToValueAtTime(0.16, now + 0.22);
    burstGain.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.96);

    burst.connect(burstFilter);
    burstFilter.connect(shaper);
    shaper.connect(burstGain);
    burstGain.connect(sfxGain);

    burst.start(now, 0, 1.0);
    burst.stop(now + 1.0);
    trackOneShot(burst, [burstFilter, shaper, burstGain]);

    // 4b. Secondary aluminum screech/tear layer
    const tear = ctx.createBufferSource();
    tear.buffer = pinkMonoBuffer;
    tear.loop = false;

    const tearFilter = ctx.createBiquadFilter();
    tearFilter.type = 'bandpass';
    tearFilter.Q.value = 2.8;
    tearFilter.frequency.setValueAtTime(1850, now + 0.01);
    tearFilter.frequency.exponentialRampToValueAtTime(620, now + 0.62);

    const tearShaper = ctx.createWaveShaper();
    tearShaper.curve = roarCurve;
    tearShaper.oversample = 'none';

    const tearGain = ctx.createGain();
    tearGain.gain.setValueAtTime(MIN_EXP_GAIN, now + 0.01);
    tearGain.gain.linearRampToValueAtTime(0.24, now + 0.025);
    tearGain.gain.exponentialRampToValueAtTime(0.08, now + 0.28);
    tearGain.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.68);

    tear.connect(tearFilter);
    tearFilter.connect(tearShaper);
    tearShaper.connect(tearGain);
    tearGain.connect(sfxGain);

    tear.start(now + 0.01, 0.15, 0.72);
    tear.stop(now + 0.73);
    trackOneShot(tear, [tearFilter, tearShaper, tearGain]);

    // 5. Staggered metallic shatter / debris crackle (~0.02s .. ~0.95s)
    const shards = [
      { delay: 0.022, freq: 2700, q: 3.4, dur: 0.14, gain: 0.19, offset: 0.08 },
      { delay: 0.068, freq: 4100, q: 4.4, dur: 0.11, gain: 0.14, offset: 0.26 },
      { delay: 0.130, freq: 1750, q: 3.8, dur: 0.16, gain: 0.13, offset: 0.51 },
      { delay: 0.215, freq: 3350, q: 5.0, dur: 0.13, gain: 0.095, offset: 0.74 },
      { delay: 0.320, freq: 2100, q: 4.6, dur: 0.18, gain: 0.075, offset: 0.92 },
      { delay: 0.455, freq: 2950, q: 5.6, dur: 0.19, gain: 0.055, offset: 0.18 },
      { delay: 0.610, freq: 1550, q: 5.2, dur: 0.22, gain: 0.038, offset: 0.42 },
      { delay: 0.785, freq: 2450, q: 6.2, dur: 0.20, gain: 0.028, offset: 0.65 }
    ];

    for (let i = 0; i < shards.length; i++) {
      const s = shards[i];
      const t = now + s.delay;
      const src = ctx.createBufferSource();
      src.buffer = whiteMonoBuffer;
      src.loop = false;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(s.freq, t);
      bp.frequency.exponentialRampToValueAtTime(s.freq * 0.66, t + s.dur);
      bp.Q.value = s.q;

      const g = ctx.createGain();
      g.gain.setValueAtTime(MIN_EXP_GAIN, t);
      g.gain.linearRampToValueAtTime(s.gain, t + 0.005);
      g.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, t + s.dur);

      src.connect(bp);
      bp.connect(g);
      g.connect(sfxGain);

      src.start(t, s.offset, s.dur + 0.02);
      src.stop(t + s.dur + 0.02);
      trackOneShot(src, [bp, g]);
    }

    // 6. Staggered ringing metallic debris pings (cinematic slow-mo shimmer)
    const pings = [
      { delay: 0.012, freq: 640, endFreq: 470, gain: 0.095, dur: 0.56, type: 'triangle' },
      { delay: 0.085, freq: 1120, endFreq: 860, gain: 0.064, dur: 0.48, type: 'sine' },
      { delay: 0.210, freq: 1690, endFreq: 1320, gain: 0.044, dur: 0.44, type: 'sine' },
      { delay: 0.370, freq: 2380, endFreq: 1890, gain: 0.028, dur: 0.38, type: 'triangle' }
    ];

    for (let i = 0; i < pings.length; i++) {
      const p = pings[i];
      const t = now + p.delay;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = p.type;
      osc.frequency.setValueAtTime(p.freq, t);
      osc.frequency.exponentialRampToValueAtTime(p.endFreq, t + p.dur);

      g.gain.setValueAtTime(MIN_EXP_GAIN, t);
      g.gain.linearRampToValueAtTime(p.gain, t + 0.006);
      g.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, t + p.dur);

      osc.connect(g);
      g.connect(sfxGain);
      osc.start(t);
      osc.stop(t + p.dur + 0.03);
      trackOneShot(osc, [g]);
    }

    // 7. Wide rushing ocean splash spray (~1.55s rich stereo decaying tail)
    const splash = ctx.createBufferSource();
    splash.buffer = pinkStereoBuffer;
    splash.loop = false;

    const splashHp = ctx.createBiquadFilter();
    splashHp.type = 'highpass';
    splashHp.frequency.value = 240;
    splashHp.Q.value = 0.7;

    const splashLp = ctx.createBiquadFilter();
    splashLp.type = 'lowpass';
    splashLp.Q.value = 0.8;
    splashLp.frequency.setValueAtTime(Math.min(5400, maxSafeFreq), now + 0.03);
    splashLp.frequency.exponentialRampToValueAtTime(1150, now + 0.85);
    splashLp.frequency.exponentialRampToValueAtTime(520, now + 1.52);

    const splashGain = ctx.createGain();
    splashGain.gain.setValueAtTime(MIN_EXP_GAIN, now + 0.03);
    splashGain.gain.linearRampToValueAtTime(0.32, now + 0.14);
    splashGain.gain.exponentialRampToValueAtTime(0.11, now + 0.68);
    splashGain.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 1.54);

    splash.connect(splashHp);
    splashHp.connect(splashLp);
    splashLp.connect(splashGain);
    splashGain.connect(sfxGain);

    splash.start(now + 0.03, 0.1, 1.54);
    splash.stop(now + 1.57);
    trackOneShot(splash, [splashHp, splashLp, splashGain]);

    // 7b. Low foamy ocean surge body
    const surge = ctx.createBufferSource();
    surge.buffer = pinkMonoBuffer;
    surge.loop = false;

    const surgeFilter = ctx.createBiquadFilter();
    surgeFilter.type = 'bandpass';
    surgeFilter.Q.value = 0.8;
    surgeFilter.frequency.setValueAtTime(620, now + 0.05);
    surgeFilter.frequency.exponentialRampToValueAtTime(190, now + 1.48);

    const surgeGain = ctx.createGain();
    surgeGain.gain.setValueAtTime(MIN_EXP_GAIN, now + 0.05);
    surgeGain.gain.linearRampToValueAtTime(0.22, now + 0.16);
    surgeGain.gain.exponentialRampToValueAtTime(0.08, now + 0.72);
    surgeGain.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 1.50);

    surge.connect(surgeFilter);
    surgeFilter.connect(surgeGain);
    surgeGain.connect(sfxGain);

    surge.start(now + 0.05, 0.3, 1.48);
    surge.stop(now + 1.53);
    trackOneShot(surge, [surgeFilter, surgeGain]);
  }

  /**
   * Brief crisp high-tech radar lock-on chirp (~0.09s).
   * Dual-pip 1480Hz -> 1960Hz, rate-limited so continuous target tracking never spams.
   */
  function playLockTone() {
    if (disposed || !ctx || !sfxGain || muted) return;

    const now = ctx.currentTime;
    if (now >= lastLockToneTime && now - lastLockToneTime < LOCK_TONE_COOLDOWN) {
      return;
    }
    lastLockToneTime = now;

    // Gentle lowpass keeps the radar chirp sleek and crisp on phone speakers
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = Math.min(4400, maxSafeFreq);
    lp.Q.value = 0.8;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(MIN_EXP_GAIN, now);
    gain.gain.linearRampToValueAtTime(0.115, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.025, now + 0.036);
    gain.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.043);
    gain.gain.linearRampToValueAtTime(0.135, now + 0.050);
    gain.gain.exponentialRampToValueAtTime(0.045, now + 0.078);
    gain.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.094);

    // Primary crisp sine dual-pip: 1480Hz -> 1960Hz
    const tone = ctx.createOscillator();
    tone.type = 'sine';
    tone.frequency.setValueAtTime(1480, now);
    tone.frequency.setValueAtTime(1480, now + 0.044);
    tone.frequency.setValueAtTime(1960, now + 0.046);

    // Subtle harmonic edge for avionics bite
    const overtone = ctx.createOscillator();
    const overGain = ctx.createGain();
    overtone.type = 'triangle';
    overtone.frequency.setValueAtTime(2960, now);
    overtone.frequency.setValueAtTime(3920, now + 0.046);
    overGain.gain.value = 0.16;

    tone.connect(lp);
    overtone.connect(overGain);
    overGain.connect(lp);
    lp.connect(gain);
    gain.connect(sfxGain);

    tone.start(now);
    overtone.start(now);
    tone.stop(now + 0.098);
    overtone.stop(now + 0.098);
    trackOneShot(tone, [overGain, lp, gain]);
    trackOneShot(overtone);
  }

  /**
   * Punchy supersonic missile ignition whoosh + brief sizzling thrust hiss (~0.42s).
   * Warmly filtered for zero ear fatigue even during rapid salvos.
   */
  function playMissileLaunch() {
    if (disposed || !ctx || !sfxGain || muted) return;

    const now = ctx.currentTime;
    if (now >= lastMissileTime && now - lastMissileTime < MISSILE_COOLDOWN) {
      return;
    }
    lastMissileTime = now;

    const pitchVar = 0.96 + Math.random() * 0.08;

    // 1. Punchy launch tube ignition thump (240Hz -> 62Hz)
    const thump = ctx.createOscillator();
    const thumpGain = ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(240 * pitchVar, now);
    thump.frequency.exponentialRampToValueAtTime(62, now + 0.15);

    thumpGain.gain.setValueAtTime(MIN_EXP_GAIN, now);
    thumpGain.gain.linearRampToValueAtTime(0.28, now + 0.004);
    thumpGain.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.18);

    thump.connect(thumpGain);
    thumpGain.connect(sfxGain);
    thump.start(now);
    thump.stop(now + 0.20);
    trackOneShot(thump, [thumpGain]);

    // 2. Supersonic rocket whoosh
    const whoosh = ctx.createBufferSource();
    whoosh.buffer = pinkMonoBuffer;
    whoosh.loop = false;

    const whooshBp = ctx.createBiquadFilter();
    whooshBp.type = 'bandpass';
    whooshBp.Q.value = 1.35;
    whooshBp.frequency.setValueAtTime(380 * pitchVar, now);
    whooshBp.frequency.exponentialRampToValueAtTime(Math.min(3100 * pitchVar, maxSafeFreq), now + 0.065);
    whooshBp.frequency.exponentialRampToValueAtTime(860, now + 0.39);

    const whooshGain = ctx.createGain();
    whooshGain.gain.setValueAtTime(MIN_EXP_GAIN, now);
    whooshGain.gain.linearRampToValueAtTime(0.27, now + 0.030);
    whooshGain.gain.exponentialRampToValueAtTime(0.095, now + 0.18);
    whooshGain.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.41);

    whoosh.connect(whooshBp);
    whooshBp.connect(whooshGain);
    whooshGain.connect(sfxGain);

    whoosh.start(now, 0.05, 0.42);
    whoosh.stop(now + 0.42);
    trackOneShot(whoosh, [whooshBp, whooshGain]);

    // 3. Brief sizzling solid-fuel thrust hiss (soft-clipped & lowpass-capped)
    const hiss = ctx.createBufferSource();
    hiss.buffer = whiteMonoBuffer;
    hiss.loop = false;

    const hissBp = ctx.createBiquadFilter();
    hissBp.type = 'bandpass';
    hissBp.Q.value = 1.05;
    hissBp.frequency.setValueAtTime(Math.min(3500 * pitchVar, maxSafeFreq), now);
    hissBp.frequency.exponentialRampToValueAtTime(1950, now + 0.38);

    const hissLp = ctx.createBiquadFilter();
    hissLp.type = 'lowpass';
    hissLp.frequency.value = Math.min(5400, maxSafeFreq);
    hissLp.Q.value = 0.7;

    const hissShaper = ctx.createWaveShaper();
    hissShaper.curve = roarCurve;
    hissShaper.oversample = 'none';

    const hissGain = ctx.createGain();
    hissGain.gain.setValueAtTime(MIN_EXP_GAIN, now);
    hissGain.gain.linearRampToValueAtTime(0.125, now + 0.022);
    hissGain.gain.exponentialRampToValueAtTime(0.048, now + 0.19);
    hissGain.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.42);

    hiss.connect(hissBp);
    hissBp.connect(hissLp);
    hissLp.connect(hissShaper);
    hissShaper.connect(hissGain);
    hissGain.connect(sfxGain);

    hiss.start(now, 0.0, 0.42);
    hiss.stop(now + 0.43);
    trackOneShot(hiss, [hissBp, hissLp, hissShaper, hissGain]);
  }

  /**
   * Enemy destruction blast:
   *  - isShip = true: deep booming naval detonation, rolling low rumble & ocean splash plume.
   *  - isShip = false: tighter snappy airborne fireball crack & debris snap.
   */
  function playEnemyExplosion(isShip = false) {
    if (disposed || !ctx || !sfxGain || muted) return;

    const now = ctx.currentTime;
    if (now >= lastEnemyExplosionTime && now - lastEnemyExplosionTime < EXPLOSION_COOLDOWN) {
      return;
    }
    lastEnemyExplosionTime = now;

    const ship = Boolean(isShip);
    const pitchVar = 0.94 + Math.random() * 0.12;

    if (ship) {
      // 1. Deep booming sub-bass shockwave (98Hz -> 24Hz)
      const subOsc = ctx.createOscillator();
      const subG = ctx.createGain();
      subOsc.type = 'sine';
      subOsc.frequency.setValueAtTime(98 * pitchVar, now);
      subOsc.frequency.exponentialRampToValueAtTime(24, now + 0.78);

      subG.gain.setValueAtTime(MIN_EXP_GAIN, now);
      subG.gain.linearRampToValueAtTime(0.56, now + 0.008);
      subG.gain.exponentialRampToValueAtTime(0.20, now + 0.28);
      subG.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 1.02);

      subOsc.connect(subG);
      subG.connect(sfxGain);
      subOsc.start(now);
      subOsc.stop(now + 1.06);
      trackOneShot(subOsc, [subG]);

      // 2. Naval hull concussion thump (reads cleanly on mobile speakers)
      const punch = ctx.createOscillator();
      const punchG = ctx.createGain();
      punch.type = 'triangle';
      punch.frequency.setValueAtTime(165 * pitchVar, now);
      punch.frequency.exponentialRampToValueAtTime(42, now + 0.30);

      punchG.gain.setValueAtTime(MIN_EXP_GAIN, now);
      punchG.gain.linearRampToValueAtTime(0.35, now + 0.006);
      punchG.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.36);

      punch.connect(punchG);
      punchG.connect(sfxGain);
      punch.start(now);
      punch.stop(now + 0.38);
      trackOneShot(punch, [punchG]);

      // 3. Fiery broad blast burst (warmly saturated)
      const blast = ctx.createBufferSource();
      blast.buffer = whiteMonoBuffer;
      blast.loop = false;

      const blastLp = ctx.createBiquadFilter();
      blastLp.type = 'lowpass';
      blastLp.Q.value = 0.9;
      blastLp.frequency.setValueAtTime(Math.min(2800, maxSafeFreq), now);
      blastLp.frequency.exponentialRampToValueAtTime(480, now + 0.28);
      blastLp.frequency.exponentialRampToValueAtTime(165, now + 0.78);

      const blastShaper = ctx.createWaveShaper();
      blastShaper.curve = crunchCurve;
      blastShaper.oversample = 'none';

      const blastG = ctx.createGain();
      blastG.gain.setValueAtTime(MIN_EXP_GAIN, now);
      blastG.gain.linearRampToValueAtTime(0.36, now + 0.008);
      blastG.gain.exponentialRampToValueAtTime(0.14, now + 0.26);
      blastG.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.80);

      blast.connect(blastLp);
      blastLp.connect(blastShaper);
      blastShaper.connect(blastG);
      blastG.connect(sfxGain);
      blast.start(now, 0.0, 0.82);
      blast.stop(now + 0.84);
      trackOneShot(blast, [blastLp, blastShaper, blastG]);

      // 4. Distant rolling naval rumble
      const rumble = ctx.createBufferSource();
      rumble.buffer = pinkMonoBuffer;
      rumble.loop = false;

      const rumbleLp = ctx.createBiquadFilter();
      rumbleLp.type = 'lowpass';
      rumbleLp.Q.value = 0.75;
      rumbleLp.frequency.setValueAtTime(420, now + 0.02);
      rumbleLp.frequency.exponentialRampToValueAtTime(130, now + 1.12);

      const rumbleG = ctx.createGain();
      rumbleG.gain.setValueAtTime(MIN_EXP_GAIN, now + 0.02);
      rumbleG.gain.linearRampToValueAtTime(0.28, now + 0.11);
      rumbleG.gain.exponentialRampToValueAtTime(0.10, now + 0.56);
      rumbleG.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 1.16);

      rumble.connect(rumbleLp);
      rumbleLp.connect(rumbleG);
      rumbleG.connect(sfxGain);
      rumble.start(now + 0.02, 0.12, 1.18);
      rumble.stop(now + 1.20);
      trackOneShot(rumble, [rumbleLp, rumbleG]);

      // 5. Wide ocean water splash plume
      const splash = ctx.createBufferSource();
      splash.buffer = pinkStereoBuffer;
      splash.loop = false;

      const splashHp = ctx.createBiquadFilter();
      splashHp.type = 'highpass';
      splashHp.frequency.value = 280;
      splashHp.Q.value = 0.7;

      const splashLp = ctx.createBiquadFilter();
      splashLp.type = 'lowpass';
      splashLp.Q.value = 0.75;
      splashLp.frequency.setValueAtTime(Math.min(3900, maxSafeFreq), now + 0.04);
      splashLp.frequency.exponentialRampToValueAtTime(980, now + 0.65);
      splashLp.frequency.exponentialRampToValueAtTime(520, now + 1.24);

      const splashG = ctx.createGain();
      splashG.gain.setValueAtTime(MIN_EXP_GAIN, now + 0.04);
      splashG.gain.linearRampToValueAtTime(0.24, now + 0.16);
      splashG.gain.exponentialRampToValueAtTime(0.085, now + 0.62);
      splashG.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 1.26);

      splash.connect(splashHp);
      splashHp.connect(splashLp);
      splashLp.connect(splashG);
      splashG.connect(sfxGain);
      splash.start(now + 0.04, 0.08, 1.28);
      splash.stop(now + 1.30);
      trackOneShot(splash, [splashHp, splashLp, splashG]);
    } else {
      // Fighter fireball: tighter snappy crack & punch
      // 1. Compact sub boom (118Hz -> 36Hz)
      const subOsc = ctx.createOscillator();
      const subG = ctx.createGain();
      subOsc.type = 'sine';
      subOsc.frequency.setValueAtTime(118 * pitchVar, now);
      subOsc.frequency.exponentialRampToValueAtTime(36, now + 0.34);

      subG.gain.setValueAtTime(MIN_EXP_GAIN, now);
      subG.gain.linearRampToValueAtTime(0.38, now + 0.004);
      subG.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.39);

      subOsc.connect(subG);
      subG.connect(sfxGain);
      subOsc.start(now);
      subOsc.stop(now + 0.42);
      trackOneShot(subOsc, [subG]);

      // 2. Crisp mid-low detonation punch
      const punch = ctx.createOscillator();
      const punchG = ctx.createGain();
      punch.type = 'triangle';
      punch.frequency.setValueAtTime(215 * pitchVar, now);
      punch.frequency.exponentialRampToValueAtTime(52, now + 0.19);

      punchG.gain.setValueAtTime(MIN_EXP_GAIN, now);
      punchG.gain.linearRampToValueAtTime(0.33, now + 0.003);
      punchG.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.23);

      punch.connect(punchG);
      punchG.connect(sfxGain);
      punch.start(now);
      punch.stop(now + 0.25);
      trackOneShot(punch, [punchG]);

      // 3. Snappy fireball crack
      const crack = ctx.createBufferSource();
      crack.buffer = whiteMonoBuffer;
      crack.loop = false;

      const crackBp = ctx.createBiquadFilter();
      crackBp.type = 'bandpass';
      crackBp.Q.value = 0.95;
      crackBp.frequency.setValueAtTime(Math.min(2500 * pitchVar, maxSafeFreq), now);
      crackBp.frequency.exponentialRampToValueAtTime(680, now + 0.32);

      const crackShaper = ctx.createWaveShaper();
      crackShaper.curve = crunchCurve;
      crackShaper.oversample = 'none';

      const crackG = ctx.createGain();
      crackG.gain.setValueAtTime(MIN_EXP_GAIN, now);
      crackG.gain.linearRampToValueAtTime(0.34, now + 0.003);
      crackG.gain.exponentialRampToValueAtTime(0.11, now + 0.11);
      crackG.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.34);

      crack.connect(crackBp);
      crackBp.connect(crackShaper);
      crackShaper.connect(crackG);
      crackG.connect(sfxGain);
      crack.start(now, 0.05, 0.36);
      crack.stop(now + 0.38);
      trackOneShot(crack, [crackBp, crackShaper, crackG]);

      // 4. Short airborne debris snap
      const snap = ctx.createBufferSource();
      snap.buffer = pinkMonoBuffer;
      snap.loop = false;

      const snapBp = ctx.createBiquadFilter();
      snapBp.type = 'bandpass';
      snapBp.Q.value = 2.0;
      snapBp.frequency.setValueAtTime(1650 * pitchVar, now + 0.015);
      snapBp.frequency.exponentialRampToValueAtTime(520, now + 0.42);

      const snapG = ctx.createGain();
      snapG.gain.setValueAtTime(MIN_EXP_GAIN, now + 0.015);
      snapG.gain.linearRampToValueAtTime(0.16, now + 0.025);
      snapG.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.45);

      snap.connect(snapBp);
      snapBp.connect(snapG);
      snapG.connect(sfxGain);
      snap.start(now + 0.015, 0.22, 0.46);
      snap.stop(now + 0.48);
      trackOneShot(snap, [snapBp, snapG]);
    }
  }

  /**
   * Crisp metallic flak impact thud + tiny cockpit warning beep when the player jet takes damage.
   */
  function playHitDamage() {
    if (disposed || !ctx || !sfxGain || muted) return;

    const now = ctx.currentTime;
    if (now >= lastHitDamageTime && now - lastHitDamageTime < HIT_DAMAGE_COOLDOWN) {
      return;
    }
    lastHitDamageTime = now;

    // 1. Crisp metallic flak impact thud
    const thud = ctx.createOscillator();
    const thudG = ctx.createGain();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(260, now);
    thud.frequency.exponentialRampToValueAtTime(58, now + 0.13);

    thudG.gain.setValueAtTime(MIN_EXP_GAIN, now);
    thudG.gain.linearRampToValueAtTime(0.34, now + 0.002);
    thudG.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.15);

    thud.connect(thudG);
    thudG.connect(sfxGain);
    thud.start(now);
    thud.stop(now + 0.17);
    trackOneShot(thud, [thudG]);

    // 2. Short hull shrapnel / metallic clang burst
    const clang = ctx.createBufferSource();
    clang.buffer = whiteMonoBuffer;
    clang.loop = false;

    const clangBp = ctx.createBiquadFilter();
    clangBp.type = 'bandpass';
    clangBp.Q.value = 2.4;
    clangBp.frequency.setValueAtTime(2200, now);
    clangBp.frequency.exponentialRampToValueAtTime(860, now + 0.13);

    const clangShaper = ctx.createWaveShaper();
    clangShaper.curve = crunchCurve;
    clangShaper.oversample = 'none';

    const clangG = ctx.createGain();
    clangG.gain.setValueAtTime(MIN_EXP_GAIN, now);
    clangG.gain.linearRampToValueAtTime(0.22, now + 0.003);
    clangG.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.14);

    clang.connect(clangBp);
    clangBp.connect(clangShaper);
    clangShaper.connect(clangG);
    clangG.connect(sfxGain);
    clang.start(now, 0.10, 0.16);
    clang.stop(now + 0.18);
    trackOneShot(clang, [clangBp, clangShaper, clangG]);

    // 3. Tiny cockpit warning beep
    const beep = ctx.createOscillator();
    const beepLp = ctx.createBiquadFilter();
    const beepG = ctx.createGain();
    beep.type = 'sine';
    beep.frequency.setValueAtTime(1040, now + 0.022);
    beep.frequency.exponentialRampToValueAtTime(880, now + 0.115);

    beepLp.type = 'lowpass';
    beepLp.frequency.value = Math.min(3200, maxSafeFreq);
    beepLp.Q.value = 0.7;

    beepG.gain.setValueAtTime(MIN_EXP_GAIN, now + 0.022);
    beepG.gain.linearRampToValueAtTime(0.095, now + 0.028);
    beepG.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.125);

    beep.connect(beepLp);
    beepLp.connect(beepG);
    beepG.connect(sfxGain);
    beep.start(now + 0.022);
    beep.stop(now + 0.135);
    trackOneShot(beep, [beepLp, beepG]);
  }

  function setMuted(nextMuted) {
    muted = Boolean(nextMuted);
    applyMasterGain(0.03);
  }

  function isMuted() {
    return muted;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;

    for (const [src, nodes] of activeOneShots.entries()) {
      src.onended = null;
      safeStop(src);
      if (nodes) {
        for (let i = 0; i < nodes.length; i++) {
          safeDisconnect(nodes[i]);
        }
      }
      safeDisconnect(src);
    }
    activeOneShots.clear();

    const persistentSources = [
      oscSub,
      oscCore,
      oscBody,
      oscWhine,
      oscWhineHigh,
      flutterLfo,
      burnLfo,
      jetNoiseSrc,
      windSrc,
      windLfo
    ];
    for (let i = 0; i < persistentSources.length; i++) {
      safeStop(persistentSources[i]);
    }

    const allNodes = [
      oscSub,
      subFilter,
      subGain,
      oscCore,
      oscBody,
      oscWhine,
      oscWhineHigh,
      whineFilter,
      coreFilter,
      bodyFilter,
      coreGain,
      bodyGain,
      whineGain,
      whineHighGain,
      jetNoiseSrc,
      jetRoarFilter,
      jetRoarShaper,
      jetRoarGain,
      jetHissFilter,
      jetHissGain,
      flutterLfo,
      flutterGain,
      burnLfo,
      burnLfoGain,
      windSrc,
      windHighpass,
      windFilter,
      windBedGain,
      bankRushFilter,
      bankRushGain,
      canyonFilterA,
      canyonGainA,
      canyonFilterB,
      canyonGainB,
      windLfo,
      windLfoGain,
      engineGain,
      windGain,
      bedLowpass,
      slowMoDuckGain,
      sfxGain,
      masterBus,
      busHighpass,
      compressor,
      limiter,
      masterGain
    ];
    for (let i = 0; i < allNodes.length; i++) {
      safeDisconnect(allNodes[i]);
    }

    if (ctx) {
      const closing = ctx;
      ctx = null;
      try {
        const p = closing.close();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch {
        // Ignore close errors
      }
    }

    lastLockToneTime = -Infinity;
    lastMissileTime = -Infinity;
    lastEnemyExplosionTime = -Infinity;
    lastHitDamageTime = -Infinity;

    pinkStereoBuffer = null;
    pinkMonoBuffer = null;
    whiteMonoBuffer = null;
    crunchCurve = null;
    roarCurve = null;
    masterBus = null;
    busHighpass = null;
    compressor = null;
    limiter = null;
    masterGain = null;
    engineGain = null;
    windGain = null;
    bedLowpass = null;
    slowMoDuckGain = null;
    sfxGain = null;
    oscSub = null;
    subFilter = null;
    subGain = null;
    oscCore = null;
    oscBody = null;
    oscWhine = null;
    oscWhineHigh = null;
    whineFilter = null;
    coreFilter = null;
    bodyFilter = null;
    coreGain = null;
    bodyGain = null;
    whineGain = null;
    whineHighGain = null;
    jetNoiseSrc = null;
    jetRoarFilter = null;
    jetRoarShaper = null;
    jetRoarGain = null;
    jetHissFilter = null;
    jetHissGain = null;
    flutterLfo = null;
    flutterGain = null;
    burnLfo = null;
    burnLfoGain = null;
    windSrc = null;
    windHighpass = null;
    windFilter = null;
    windBedGain = null;
    bankRushFilter = null;
    bankRushGain = null;
    canyonFilterA = null;
    canyonGainA = null;
    canyonFilterB = null;
    canyonGainB = null;
    windLfo = null;
    windLfoGain = null;
  }

  return {
    unlock,
    setState,
    update,
    playStart,
    playBiomeShift,
    playCollision,
    playLockTone,
    playMissileLaunch,
    playEnemyExplosion,
    playHitDamage,
    setMuted,
    isMuted,
    dispose
  };
}
