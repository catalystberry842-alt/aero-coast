/**
 * Procedural zero-asset Web Audio API engine for AERO COAST.
 *
 * All sound is synthesized in real time:
 *  - Warm layered jet turbine (low sawtooth core, triangle harmonic body,
 *    subtle turbine whine, and bandpass-filtered exhaust air noise)
 *  - Stereo coastal wind bed with dynamic bank-linked wing-buffet rush
 *  - Uplifting turbine spool-up start whoosh
 *  - Punchy multi-layered impact / metallic debris collision tail (~0.92s)
 *  - Gentle master dynamics compressor + peak safety limiter
 */

const VALID_MODES = new Set(['title', 'playing', 'gameover']);
const MIN_EXP_GAIN = 0.0001;

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

function getAudioContextClass() {
  if (typeof window === 'undefined') return null;
  return window.AudioContext || window.webkitAudioContext || null;
}

/**
 * Generates a seamlessly loopable pink noise buffer using Paul Kellet's
 * 7-pole approximation with an equal-power tail cross-fade.
 */
function createPinkNoiseBuffer(ctx, durationSeconds, channels) {
  const length = Math.max(1024, Math.floor(ctx.sampleRate * durationSeconds));
  const fadeSamples = Math.min(Math.floor(length * 0.08), Math.floor(ctx.sampleRate * 0.12));
  const buffer = ctx.createBuffer(channels, length, ctx.sampleRate);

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
  const length = Math.max(1024, Math.floor(ctx.sampleRate * durationSeconds));
  const fadeSamples = Math.min(256, Math.floor(length * 0.05));
  const buffer = ctx.createBuffer(channels, length, ctx.sampleRate);

  for (let ch = 0; ch < channels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * 0.9;
    }
    for (let i = 0; i < fadeSamples; i++) {
      const t = i / fadeSamples;
      const tailIdx = length - fadeSamples + i;
      const mixed = data[tailIdx] * (1 - t) + data[i] * t;
      data[tailIdx] = mixed;
    }
  }

  return buffer;
}

/**
 * Builds a gentle tanh soft-clipping curve for impact crunch without
 * harsh digital edge distortion.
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

export function createAudio() {
  let ctx = null;
  let disposed = false;
  let muted = false;
  let mode = 'title';
  let iosUnlocked = false;

  // Smoothed modulation state (zero per-frame allocations)
  let smoothBank = 0;
  let smoothSpeed = 1;
  let engineSwellTime = 0;

  // Reusable noise buffers & distortion curve
  let pinkStereoBuffer = null;
  let pinkMonoBuffer = null;
  let whiteMonoBuffer = null;
  let crunchCurve = null;

  // Master bus & dynamics
  let masterBus = null;
  let busHighpass = null;
  let compressor = null;
  let limiter = null;
  let masterGain = null;

  // Sub-buses
  let engineGain = null;
  let windGain = null;
  let sfxGain = null;

  // Persistent engine nodes
  let oscCore = null;
  let oscBody = null;
  let oscWhine = null;
  let coreFilter = null;
  let bodyFilter = null;
  let coreGain = null;
  let bodyGain = null;
  let whineGain = null;
  let jetNoiseSrc = null;
  let jetNoiseFilter = null;
  let jetNoiseGain = null;
  let flutterLfo = null;
  let flutterGain = null;

  // Persistent wind nodes
  let windSrc = null;
  let windHighpass = null;
  let windFilter = null;
  let windBedGain = null;
  let bankRushFilter = null;
  let bankRushGain = null;
  let windLfo = null;
  let windLfoGain = null;

  // Track active one-shot sources so dispose() can halt them immediately
  const activeOneShots = new Set();

  function trackOneShot(source, cleanupNodes) {
    activeOneShots.add(source);
    source.onended = () => {
      activeOneShots.delete(source);
      if (cleanupNodes) {
        for (let i = 0; i < cleanupNodes.length; i++) {
          safeDisconnect(cleanupNodes[i]);
        }
      }
      safeDisconnect(source);
    };
  }

  function applyMasterGain(timeConstant = 0.03) {
    if (!ctx || !masterGain) return;
    const now = ctx.currentTime;
    const target = muted ? 0 : 0.88;
    masterGain.gain.cancelScheduledValues(now);
    masterGain.gain.setTargetAtTime(target, now, timeConstant);
  }

  function applyModeTargets(immediate = false) {
    if (!ctx || !engineGain || !windGain) return;
    const now = ctx.currentTime;

    let targetEngine = 0.0;
    let targetWind = 0.0;
    let engineTau = 0.25;
    let windTau = 0.35;

    if (mode === 'title') {
      targetEngine = 0.14;
      targetWind = 0.24;
      engineTau = 0.4;
      windTau = 0.45;
    } else if (mode === 'playing') {
      targetEngine = 0.62;
      targetWind = 0.48;
      engineTau = 0.22;
      windTau = 0.26;
    } else if (mode === 'gameover') {
      targetEngine = 0.0;
      targetWind = 0.20;
      engineTau = 0.14;
      windTau = 0.55;
    }

    if (immediate) {
      engineGain.gain.cancelScheduledValues(now);
      engineGain.gain.setValueAtTime(targetEngine, now);
      windGain.gain.cancelScheduledValues(now);
      windGain.gain.setValueAtTime(targetWind, now);
    } else {
      engineGain.gain.cancelScheduledValues(now);
      engineGain.gain.setTargetAtTime(targetEngine, now, engineTau);
      windGain.gain.cancelScheduledValues(now);
      windGain.gain.setTargetAtTime(targetWind, now, windTau);
    }

    // Immediate base tone shift for mode feel
    if (mode === 'gameover') {
      oscCore.frequency.setTargetAtTime(38, now, 0.22);
      oscBody.frequency.setTargetAtTime(76, now, 0.22);
      oscWhine.frequency.setTargetAtTime(240, now, 0.2);
      coreFilter.frequency.setTargetAtTime(140, now, 0.18);
      windFilter.frequency.setTargetAtTime(360, now, 0.45);
      bankRushGain.gain.setTargetAtTime(0, now, 0.12);
    } else if (mode === 'title') {
      oscCore.frequency.setTargetAtTime(48, now, 0.3);
      oscBody.frequency.setTargetAtTime(96, now, 0.3);
      oscWhine.frequency.setTargetAtTime(320, now, 0.3);
      coreFilter.frequency.setTargetAtTime(175, now, 0.3);
      windFilter.frequency.setTargetAtTime(440, now, 0.35);
      bankRushGain.gain.setTargetAtTime(0.02, now, 0.25);
    }
  }

  function buildGraph() {
    // Master chain: sub-buses -> masterBus -> gentle highpass -> compressor -> safety limiter -> masterGain -> destination
    masterBus = ctx.createGain();
    masterBus.gain.value = 1.0;

    busHighpass = ctx.createBiquadFilter();
    busHighpass.type = 'highpass';
    busHighpass.frequency.value = 28;
    busHighpass.Q.value = 0.707;

    compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -16;
    compressor.knee.value = 18;
    compressor.ratio.value = 3.5;
    compressor.attack.value = 0.01;
    compressor.release.value = 0.18;

    limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -2.5;
    limiter.knee.value = 3;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.08;

    masterGain = ctx.createGain();
    masterGain.gain.value = muted ? 0 : 0.88;

    masterBus.connect(busHighpass);
    busHighpass.connect(compressor);
    compressor.connect(limiter);
    limiter.connect(masterGain);
    masterGain.connect(ctx.destination);

    // Sub-buses
    engineGain = ctx.createGain();
    engineGain.gain.value = 0.0;
    engineGain.connect(masterBus);

    windGain = ctx.createGain();
    windGain.gain.value = 0.0;
    windGain.connect(masterBus);

    sfxGain = ctx.createGain();
    sfxGain.gain.value = 0.92;
    sfxGain.connect(masterBus);

    // Pre-generate noise buffers & soft clip curve
    pinkStereoBuffer = createPinkNoiseBuffer(ctx, 2.8, 2);
    pinkMonoBuffer = createPinkNoiseBuffer(ctx, 2.2, 1);
    whiteMonoBuffer = createWhiteNoiseBuffer(ctx, 1.4, 1);
    crunchCurve = createSoftClipCurve(2.5, 1024);

    // --- Jet Engine Layers ---
    // Layer A: warm sawtooth turbine core through resonant lowpass
    oscCore = ctx.createOscillator();
    oscCore.type = 'sawtooth';
    oscCore.frequency.value = 54;

    coreFilter = ctx.createBiquadFilter();
    coreFilter.type = 'lowpass';
    coreFilter.frequency.value = 195;
    coreFilter.Q.value = 1.65;

    coreGain = ctx.createGain();
    coreGain.gain.value = 0.24;

    oscCore.connect(coreFilter);
    coreFilter.connect(coreGain);
    coreGain.connect(engineGain);

    // Layer B: triangle harmonic body (clear warmth on small phone speakers)
    oscBody = ctx.createOscillator();
    oscBody.type = 'triangle';
    oscBody.frequency.value = 108;

    bodyFilter = ctx.createBiquadFilter();
    bodyFilter.type = 'bandpass';
    bodyFilter.frequency.value = 260;
    bodyFilter.Q.value = 1.3;

    bodyGain = ctx.createGain();
    bodyGain.gain.value = 0.18;

    oscBody.connect(bodyFilter);
    bodyFilter.connect(bodyGain);
    bodyGain.connect(engineGain);

    // Layer C: restrained jet turbine air-whine
    oscWhine = ctx.createOscillator();
    oscWhine.type = 'sine';
    oscWhine.frequency.value = 390;

    whineGain = ctx.createGain();
    whineGain.gain.value = 0.022;

    oscWhine.connect(whineGain);
    whineGain.connect(engineGain);

    // Subtle organic twin-engine pitch shimmer
    flutterLfo = ctx.createOscillator();
    flutterLfo.type = 'sine';
    flutterLfo.frequency.value = 6.2;

    flutterGain = ctx.createGain();
    flutterGain.gain.value = 1.35;

    flutterLfo.connect(flutterGain);
    flutterGain.connect(oscBody.frequency);

    // Layer D: jet exhaust bandpass pink noise
    jetNoiseSrc = ctx.createBufferSource();
    jetNoiseSrc.buffer = pinkMonoBuffer;
    jetNoiseSrc.loop = true;

    jetNoiseFilter = ctx.createBiquadFilter();
    jetNoiseFilter.type = 'bandpass';
    jetNoiseFilter.frequency.value = 540;
    jetNoiseFilter.Q.value = 1.05;

    jetNoiseGain = ctx.createGain();
    jetNoiseGain.gain.value = 0.24;

    jetNoiseSrc.connect(jetNoiseFilter);
    jetNoiseFilter.connect(jetNoiseGain);
    jetNoiseGain.connect(engineGain);

    // --- Coastal Wind Layers ---
    windSrc = ctx.createBufferSource();
    windSrc.buffer = pinkStereoBuffer;
    windSrc.loop = true;

    windHighpass = ctx.createBiquadFilter();
    windHighpass.type = 'highpass';
    windHighpass.frequency.value = 145;
    windHighpass.Q.value = 0.7;

    windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 520;
    windFilter.Q.value = 0.68;

    windBedGain = ctx.createGain();
    windBedGain.gain.value = 0.34;

    windSrc.connect(windHighpass);
    windHighpass.connect(windFilter);
    windFilter.connect(windBedGain);
    windBedGain.connect(windGain);

    // Bank-driven aerodynamic rush branch (zero extra buffer source)
    bankRushFilter = ctx.createBiquadFilter();
    bankRushFilter.type = 'bandpass';
    bankRushFilter.frequency.value = 1450;
    bankRushFilter.Q.value = 1.25;

    bankRushGain = ctx.createGain();
    bankRushGain.gain.value = 0.0;

    windHighpass.connect(bankRushFilter);
    bankRushFilter.connect(bankRushGain);
    bankRushGain.connect(windGain);

    // Slow coastal breeze breathing LFO
    windLfo = ctx.createOscillator();
    windLfo.type = 'sine';
    windLfo.frequency.value = 0.27;

    windLfoGain = ctx.createGain();
    windLfoGain.gain.value = 48;

    windLfo.connect(windLfoGain);
    windLfoGain.connect(windFilter.frequency);

    // Start all persistent generators cleanly
    oscCore.start();
    oscBody.start();
    oscWhine.start();
    flutterLfo.start();
    jetNoiseSrc.start();
    windSrc.start();
    windLfo.start();

    applyModeTargets(true);
    // Fade in master smoothly on first unlock so there is zero pop
    if (!muted) {
      const now = ctx.currentTime;
      masterGain.gain.setValueAtTime(0.0, now);
      masterGain.gain.setTargetAtTime(0.88, now, 0.08);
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

  function update(dt, bankAbs = 0, speedRatio = 1) {
    if (disposed || !ctx || ctx.state !== 'running') return;

    const step = clamp(dt, 0, 0.1);
    const targetBank = clamp(bankAbs, 0, 1);
    const targetSpeed = clamp(speedRatio, 0, 1.5);

    const bankAlpha = 1 - Math.exp(-step * 8.5);
    const speedAlpha = 1 - Math.exp(-step * 5.0);
    smoothBank += (targetBank - smoothBank) * bankAlpha;
    smoothSpeed += (targetSpeed - smoothSpeed) * speedAlpha;
    engineSwellTime += step;

    const now = ctx.currentTime;

    if (mode === 'playing') {
      const slowBreath = Math.sin(engineSwellTime * 0.9) * 0.018;
      const bankLoad = smoothBank * smoothBank;

      // Pitch climbs tactfully when banking into a hard turn and with speed
      const coreFreq = 56 * (0.86 + 0.18 * smoothSpeed + 0.15 * smoothBank + slowBreath);
      const bodyFreq = coreFreq * 2.0;
      const whineFreq = 370 + 115 * smoothSpeed + 95 * smoothBank;

      oscCore.frequency.setTargetAtTime(coreFreq, now, 0.055);
      oscBody.frequency.setTargetAtTime(bodyFreq, now, 0.055);
      oscWhine.frequency.setTargetAtTime(whineFreq, now, 0.06);

      // Filter warmth opens nicely during banks for tactile physical feel
      coreFilter.frequency.setTargetAtTime(205 + 85 * smoothSpeed + 145 * bankLoad, now, 0.06);
      coreFilter.Q.setTargetAtTime(1.55 + 0.75 * smoothBank, now, 0.06);
      bodyFilter.frequency.setTargetAtTime(270 + 110 * smoothSpeed + 150 * smoothBank, now, 0.06);

      // Exhaust & whine lift gently with turn G-load
      whineGain.gain.setTargetAtTime(0.02 + 0.014 * smoothSpeed + 0.018 * smoothBank, now, 0.06);
      jetNoiseFilter.frequency.setTargetAtTime(520 + 210 * smoothSpeed + 340 * smoothBank, now, 0.06);
      jetNoiseGain.gain.setTargetAtTime(0.22 + 0.07 * smoothSpeed + 0.10 * smoothBank, now, 0.06);

      // Coastal wind sweeps upward with airspeed & banking wing-buffet
      windFilter.frequency.setTargetAtTime(480 + 230 * smoothSpeed + 420 * smoothBank, now, 0.07);
      windBedGain.gain.setTargetAtTime(0.30 + 0.10 * smoothSpeed + 0.12 * smoothBank, now, 0.07);
      bankRushFilter.frequency.setTargetAtTime(1250 + 350 * smoothSpeed + 860 * smoothBank, now, 0.05);
      bankRushGain.gain.setTargetAtTime(0.015 + 0.19 * bankLoad, now, 0.05);
    } else if (mode === 'title') {
      const breeze = Math.sin(engineSwellTime * 0.55) * 0.04;
      const coreFreq = 47 + 4 * smoothBank;
      oscCore.frequency.setTargetAtTime(coreFreq, now, 0.14);
      oscBody.frequency.setTargetAtTime(coreFreq * 2.0, now, 0.14);
      coreFilter.frequency.setTargetAtTime(165 + 45 * smoothBank, now, 0.16);
      jetNoiseFilter.frequency.setTargetAtTime(420 + 90 * smoothBank, now, 0.16);
      jetNoiseGain.gain.setTargetAtTime(0.14, now, 0.2);
      whineGain.gain.setTargetAtTime(0.008, now, 0.2);

      windFilter.frequency.setTargetAtTime(420 + 130 * smoothBank + breeze * 180, now, 0.18);
      windBedGain.gain.setTargetAtTime(0.28 + 0.05 * smoothBank, now, 0.2);
      bankRushGain.gain.setTargetAtTime(0.045 * smoothBank, now, 0.14);
    }
  }

  function playStart() {
    if (disposed) return;
    unlock();
    if (!ctx || !sfxGain || muted) return;

    const now = ctx.currentTime;

    // 1. Crisp uplifting turbine spool sweep (clean harmonic fifth)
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
    sweepFilter.frequency.setValueAtTime(750, now);
    sweepFilter.frequency.exponentialRampToValueAtTime(3200, now + 0.24);
    sweepFilter.frequency.exponentialRampToValueAtTime(1400, now + 0.56);

    sweepGain.gain.setValueAtTime(MIN_EXP_GAIN, now);
    sweepGain.gain.linearRampToValueAtTime(0.11, now + 0.04);
    sweepGain.gain.exponentialRampToValueAtTime(0.055, now + 0.26);
    sweepGain.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.56);

    sweep1.connect(sweepFilter);
    sweep2.connect(sweepFilter);
    sweepFilter.connect(sweepGain);
    sweepGain.connect(sfxGain);

    sweep1.start(now);
    sweep2.start(now);
    sweep1.stop(now + 0.58);
    sweep2.stop(now + 0.58);
    trackOneShot(sweep1, [sweepFilter, sweepGain]);
    trackOneShot(sweep2);

    // 2. Aerodynamic takeoff whoosh
    const whoosh = ctx.createBufferSource();
    whoosh.buffer = pinkMonoBuffer;
    whoosh.loop = false;

    const whooshFilter = ctx.createBiquadFilter();
    whooshFilter.type = 'bandpass';
    whooshFilter.Q.value = 1.4;
    whooshFilter.frequency.setValueAtTime(260, now);
    whooshFilter.frequency.exponentialRampToValueAtTime(1950, now + 0.28);
    whooshFilter.frequency.exponentialRampToValueAtTime(680, now + 0.55);

    const whooshGain = ctx.createGain();
    whooshGain.gain.setValueAtTime(MIN_EXP_GAIN, now);
    whooshGain.gain.linearRampToValueAtTime(0.26, now + 0.14);
    whooshGain.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.58);

    whoosh.connect(whooshFilter);
    whooshFilter.connect(whooshGain);
    whooshGain.connect(sfxGain);

    whoosh.start(now, 0, 0.6);
    whoosh.stop(now + 0.6);
    trackOneShot(whoosh, [whooshFilter, whooshGain]);
  }

  function playCollision() {
    if (disposed || !ctx || !sfxGain || muted) return;

    const now = ctx.currentTime;

    // 1. Sub-bass impact thump
    const subOsc = ctx.createOscillator();
    const subGain = ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(132, now);
    subOsc.frequency.exponentialRampToValueAtTime(34, now + 0.28);

    subGain.gain.setValueAtTime(MIN_EXP_GAIN, now);
    subGain.gain.linearRampToValueAtTime(0.72, now + 0.005);
    subGain.gain.exponentialRampToValueAtTime(0.18, now + 0.14);
    subGain.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.42);

    subOsc.connect(subGain);
    subGain.connect(sfxGain);
    subOsc.start(now);
    subOsc.stop(now + 0.45);
    trackOneShot(subOsc, [subGain]);

    // 2. Low-mid hull punch (reads solidly on phone speakers)
    const punchOsc = ctx.createOscillator();
    const punchGain = ctx.createGain();
    punchOsc.type = 'triangle';
    punchOsc.frequency.setValueAtTime(195, now);
    punchOsc.frequency.exponentialRampToValueAtTime(52, now + 0.19);

    punchGain.gain.setValueAtTime(MIN_EXP_GAIN, now);
    punchGain.gain.linearRampToValueAtTime(0.42, now + 0.004);
    punchGain.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.24);

    punchOsc.connect(punchGain);
    punchGain.connect(sfxGain);
    punchOsc.start(now);
    punchOsc.stop(now + 0.27);
    trackOneShot(punchOsc, [punchGain]);

    // 3. Crunchy filtered noise burst through soft saturation
    const burst = ctx.createBufferSource();
    burst.buffer = whiteMonoBuffer;
    burst.loop = false;

    const burstFilter = ctx.createBiquadFilter();
    burstFilter.type = 'lowpass';
    burstFilter.Q.value = 0.9;
    burstFilter.frequency.setValueAtTime(3800, now);
    burstFilter.frequency.exponentialRampToValueAtTime(420, now + 0.28);
    burstFilter.frequency.exponentialRampToValueAtTime(190, now + 0.62);

    const shaper = ctx.createWaveShaper();
    shaper.curve = crunchCurve;
    shaper.oversample = 'none';

    const burstGain = ctx.createGain();
    burstGain.gain.setValueAtTime(MIN_EXP_GAIN, now);
    burstGain.gain.linearRampToValueAtTime(0.50, now + 0.006);
    burstGain.gain.exponentialRampToValueAtTime(0.14, now + 0.18);
    burstGain.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.68);

    burst.connect(burstFilter);
    burstFilter.connect(shaper);
    shaper.connect(burstGain);
    burstGain.connect(sfxGain);

    burst.start(now, 0, 0.72);
    burst.stop(now + 0.72);
    trackOneShot(burst, [burstFilter, shaper, burstGain]);

    // 4. Metallic rattle / debris scatter tail (~0.04s .. ~0.88s)
    const shards = [
      { delay: 0.025, freq: 2450, q: 3.4, dur: 0.12, gain: 0.20, offset: 0.1 },
      { delay: 0.075, freq: 3800, q: 4.5, dur: 0.10, gain: 0.14, offset: 0.3 },
      { delay: 0.145, freq: 1650, q: 3.8, dur: 0.14, gain: 0.13, offset: 0.55 },
      { delay: 0.240, freq: 3100, q: 5.2, dur: 0.11, gain: 0.09, offset: 0.72 },
      { delay: 0.365, freq: 1950, q: 4.6, dur: 0.16, gain: 0.065, offset: 0.9 },
      { delay: 0.520, freq: 2700, q: 6.0, dur: 0.18, gain: 0.04, offset: 0.22 }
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
      bp.frequency.exponentialRampToValueAtTime(s.freq * 0.72, t + s.dur);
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

    // 5. Two short damped metallic hull pings (aluminum crunch sheen)
    const pings = [
      { freq: 690, endFreq: 560, gain: 0.09, dur: 0.28 },
      { freq: 1185, endFreq: 980, gain: 0.055, dur: 0.22 }
    ];

    for (let i = 0; i < pings.length; i++) {
      const p = pings[i];
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(p.freq, now + 0.01);
      osc.frequency.exponentialRampToValueAtTime(p.endFreq, now + 0.01 + p.dur);

      g.gain.setValueAtTime(MIN_EXP_GAIN, now + 0.01);
      g.gain.linearRampToValueAtTime(p.gain, now + 0.014);
      g.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.01 + p.dur);

      osc.connect(g);
      g.connect(sfxGain);
      osc.start(now + 0.01);
      osc.stop(now + 0.03 + p.dur);
      trackOneShot(osc, [g]);
    }

    // 6. Soft low-end debris/spray tail fading cleanly by ~0.92s
    const tail = ctx.createBufferSource();
    tail.buffer = pinkMonoBuffer;
    tail.loop = false;

    const tailFilter = ctx.createBiquadFilter();
    tailFilter.type = 'bandpass';
    tailFilter.Q.value = 0.85;
    tailFilter.frequency.setValueAtTime(780, now + 0.05);
    tailFilter.frequency.exponentialRampToValueAtTime(280, now + 0.9);

    const tailGain = ctx.createGain();
    tailGain.gain.setValueAtTime(MIN_EXP_GAIN, now + 0.05);
    tailGain.gain.linearRampToValueAtTime(0.16, now + 0.12);
    tailGain.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, now + 0.92);

    tail.connect(tailFilter);
    tailFilter.connect(tailGain);
    tailGain.connect(sfxGain);

    tail.start(now + 0.05, 0.2, 0.9);
    tail.stop(now + 0.94);
    trackOneShot(tail, [tailFilter, tailGain]);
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

    for (const src of activeOneShots) {
      safeStop(src);
      safeDisconnect(src);
    }
    activeOneShots.clear();

    const persistentSources = [
      oscCore,
      oscBody,
      oscWhine,
      flutterLfo,
      jetNoiseSrc,
      windSrc,
      windLfo
    ];
    for (let i = 0; i < persistentSources.length; i++) {
      safeStop(persistentSources[i]);
    }

    const allNodes = [
      oscCore,
      oscBody,
      oscWhine,
      coreFilter,
      bodyFilter,
      coreGain,
      bodyGain,
      whineGain,
      jetNoiseSrc,
      jetNoiseFilter,
      jetNoiseGain,
      flutterLfo,
      flutterGain,
      windSrc,
      windHighpass,
      windFilter,
      windBedGain,
      bankRushFilter,
      bankRushGain,
      windLfo,
      windLfoGain,
      engineGain,
      windGain,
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

    pinkStereoBuffer = null;
    pinkMonoBuffer = null;
    whiteMonoBuffer = null;
    crunchCurve = null;
    masterBus = null;
    busHighpass = null;
    compressor = null;
    limiter = null;
    masterGain = null;
    engineGain = null;
    windGain = null;
    sfxGain = null;
    oscCore = null;
    oscBody = null;
    oscWhine = null;
    coreFilter = null;
    bodyFilter = null;
    coreGain = null;
    bodyGain = null;
    whineGain = null;
    jetNoiseSrc = null;
    jetNoiseFilter = null;
    jetNoiseGain = null;
    flutterLfo = null;
    flutterGain = null;
    windSrc = null;
    windHighpass = null;
    windFilter = null;
    windBedGain = null;
    bankRushFilter = null;
    bankRushGain = null;
    windLfo = null;
    windLfoGain = null;
  }

  return {
    unlock,
    setState,
    update,
    playStart,
    playCollision,
    setMuted,
    isMuted,
    dispose
  };
}
