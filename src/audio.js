/**
 * Procedural zero-asset Web Audio API engine for AERO COAST.
 *
 * Tuned exclusively for pure, thrilling 900 m/s scenic supersonic jet flight
 * (cinematic engine, slipstream, Doppler cliffs, and coastal atmosphere).
 *
 * All sound is synthesized in real time with zero per-frame allocations:
 *  - Warm supersonic engine: deep sub-rumble, smooth resonant sawtooth turbine
 *    core, triangle harmonic body, saturated pink-noise exhaust roar + upper
 *    jet wash, shock-diamond pulse modulation, and restrained silky
 *    high-altitude twin-spool air-whine (zero ear-fatiguing shrillness)
 *  - Coastal slipstream bed + dual-layer aerodynamic bank carving rush
 *    (low-mid G-load buffet + crisp canopy wing-rush rising naturally on banks)
 *  - Canyon-wall skim Doppler whoosh (velocity-shifted dual resonant cliff
 *    reflections + rock-rib flutter + optional subtle stereo spread)
 *  - Slow-motion audio drop (smooth bed lowpass sweep, pitch drop, and ducking)
 *  - Uplifting atmospheric chord swell on biome transitions (~2.1s Dmaj9/Lydian)
 *  - Punchy slow-mo crash boom, metallic fuselage crunch, staggered debris
 *    crackles/pings, and wide stereo ocean splash surge (~1.9s)
 *  - Tight master dynamics compressor + safety peak limiter (phone & desktop safe)
 */

const VALID_MODES = new Set(['title', 'playing', 'gameover']);
const MIN_EXP_GAIN = 0.0001;
const MASTER_TARGET_GAIN = 0.88;
const BED_OPEN_FREQ = 18000;
const BED_SLOWMO_FREQ = 205;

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
 * Builds a gentle tanh soft-clipping curve for warm exhaust roar and
 * impact crunch without harsh digital edge distortion.
 */
function createSoftClipCurve(drive = 1.6, samples = 1024) {
  const curve = new Float32Array(samples);
  const norm = Math.tanh(drive);
  for (let i = 0; i < samples; i++) {
    const x = (i / (samples - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * drive) / norm;
  }
  return curve;
}

function safeStop(node) {
  if (!node || typeof node.stop !== 'function') return;
  try {
    node.stop();
  } catch {
    // Node may already be stopped or never started
  }
}

function safeDisconnect(node) {
  if (!node || typeof node.disconnect !== 'function') return;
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

function setParamValue(param, value, time) {
  if (!param) return;
  if (typeof param.setValueAtTime === 'function') {
    param.setValueAtTime(value, time);
  } else {
    param.value = value;
  }
}

function rampParamLinear(param, value, endTime) {
  if (param && typeof param.linearRampToValueAtTime === 'function') {
    param.linearRampToValueAtTime(value, endTime);
  }
}

function rampParamExp(param, value, endTime) {
  if (param && typeof param.exponentialRampToValueAtTime === 'function') {
    param.exponentialRampToValueAtTime(Math.max(MIN_EXP_GAIN, value), endTime);
  }
}

function cancelParam(param, time) {
  if (param && typeof param.cancelScheduledValues === 'function') {
    param.cancelScheduledValues(time);
  }
}

function maybeCreateStereoPanner(ctx) {
  if (!ctx || typeof ctx.createStereoPanner !== 'function') return null;
  try {
    return ctx.createStereoPanner();
  } catch {
    return null;
  }
}

function maybeCreateWaveShaper(ctx, curve) {
  if (!ctx || typeof ctx.createWaveShaper !== 'function') return null;
  try {
    const shaper = ctx.createWaveShaper();
    shaper.curve = curve;
    shaper.oversample = 'none';
    return shaper;
  } catch {
    return null;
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
  let prevSmoothWall = 0;
  let smoothWallVel = 0;
  let smoothTimeScale = 1;
  let engineSwellTime = 0;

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

  // Persistent engine nodes (Warm Supersonic Jet)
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
  let jetWashFilter = null;
  let jetWashGain = null;
  let flutterLfo = null;
  let flutterGain = null;
  let burnLfo = null;
  let burnLfoGain = null;

  // Persistent coastal slipstream & canyon Doppler wall-reflection nodes
  let windSrc = null;
  let windHighpass = null;
  let windFilter = null;
  let windBedGain = null;
  let bankBuffetFilter = null;
  let bankBuffetGain = null;
  let bankRushFilter = null;
  let bankRushGain = null;
  let canyonFilterA = null;
  let canyonGainA = null;
  let canyonPannerA = null;
  let canyonFilterB = null;
  let canyonGainB = null;
  let canyonPannerB = null;
  let windLfo = null;
  let windLfoGain = null;

  // Track active one-shot sources and helper nodes so dispose() disconnects everything immediately
  const activeOneShots = new Map();

  function clampFreq(freq, min = 20) {
    return clamp(freq, min, maxSafeFreq);
  }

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
    cancelParam(masterGain.gain, now);
    setParamTarget(masterGain.gain, target, now, timeConstant);
  }

  function resetWallTracking() {
    smoothWall = 0;
    prevSmoothWall = 0;
    smoothWallVel = 0;
  }

  function resetSlowMoBed(now) {
    smoothTimeScale = 1;
    if (bedLowpass) {
      setParamTarget(bedLowpass.frequency, clampFreq(BED_OPEN_FREQ), now, 0.14);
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
      targetEngine = 0.18;
      targetWind = 0.25;
      engineTau = 0.36;
      windTau = 0.44;
      resetWallTracking();
      resetSlowMoBed(now);
    } else if (mode === 'playing') {
      targetEngine = 0.66;
      targetWind = 0.54;
      engineTau = 0.18;
      windTau = 0.22;
      resetSlowMoBed(now);
    } else if (mode === 'gameover') {
      targetEngine = 0.0;
      targetWind = 0.22;
      engineTau = 0.22;
      windTau = 0.55;
    }

    if (immediate) {
      cancelParam(engineGain.gain, now);
      setParamValue(engineGain.gain, targetEngine, now);
      cancelParam(windGain.gain, now);
      setParamValue(windGain.gain, targetWind, now);
    } else {
      cancelParam(engineGain.gain, now);
      setParamTarget(engineGain.gain, targetEngine, now, engineTau);
      cancelParam(windGain.gain, now);
      setParamTarget(windGain.gain, targetWind, now, windTau);
    }

    // Mode baseline timbre shaping
    if (mode === 'gameover') {
      setParamTarget(oscSub.frequency, 28, now, 0.28);
      setParamTarget(oscCore.frequency, 33, now, 0.26);
      setParamTarget(oscBody.frequency, 66, now, 0.26);
      setParamTarget(oscWhine.frequency, 185, now, 0.24);
      setParamTarget(oscWhineHigh.frequency, 277, now, 0.24);
      setParamTarget(whineGain.gain, 0.0, now, 0.18);
      setParamTarget(whineHighGain.gain, 0.0, now, 0.18);
      setParamTarget(whineFilter.frequency, clampFreq(760), now, 0.22);
      setParamTarget(coreFilter.frequency, clampFreq(120), now, 0.22);
      setParamTarget(jetRoarGain.gain, 0.05, now, 0.22);
      setParamTarget(jetWashGain.gain, 0.02, now, 0.22);
      setParamTarget(windFilter.frequency, clampFreq(320), now, 0.45);
      setParamTarget(bankBuffetGain.gain, 0.0, now, 0.14);
      setParamTarget(bankRushGain.gain, 0.0, now, 0.14);
      setParamTarget(canyonGainA.gain, 0.0, now, 0.14);
      setParamTarget(canyonGainB.gain, 0.0, now, 0.14);
      setParamTarget(burnLfoGain.gain, 4, now, 0.2);
    } else if (mode === 'title') {
      setParamTarget(oscSub.frequency, 35, now, 0.3);
      setParamTarget(oscCore.frequency, 46, now, 0.3);
      setParamTarget(oscBody.frequency, 92, now, 0.3);
      setParamTarget(oscWhine.frequency, 260, now, 0.3);
      setParamTarget(oscWhineHigh.frequency, 390, now, 0.3);
      setParamTarget(whineGain.gain, 0.004, now, 0.3);
      setParamTarget(whineHighGain.gain, 0.0015, now, 0.3);
      setParamTarget(whineFilter.frequency, clampFreq(980), now, 0.3);
      setParamTarget(coreFilter.frequency, clampFreq(168), now, 0.3);
      setParamTarget(subGain.gain, 0.15, now, 0.3);
      setParamTarget(jetRoarGain.gain, 0.15, now, 0.3);
      setParamTarget(jetWashGain.gain, 0.045, now, 0.3);
      setParamTarget(windFilter.frequency, clampFreq(390), now, 0.35);
      setParamTarget(bankBuffetGain.gain, 0.0, now, 0.22);
      setParamTarget(bankRushGain.gain, 0.014, now, 0.25);
      setParamTarget(canyonGainA.gain, 0.0, now, 0.2);
      setParamTarget(canyonGainB.gain, 0.0, now, 0.2);
      setParamTarget(burnLfoGain.gain, 5, now, 0.25);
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

    if (typeof ctx.createDynamicsCompressor === 'function') {
      compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 4.0;
      compressor.attack.value = 0.007;
      compressor.release.value = 0.17;

      limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -1.8;
      limiter.knee.value = 2.5;
      limiter.ratio.value = 16;
      limiter.attack.value = 0.0015;
      limiter.release.value = 0.08;
    }

    masterGain = ctx.createGain();
    masterGain.gain.value = muted ? 0 : MASTER_TARGET_GAIN;

    masterBus.connect(busHighpass);
    if (compressor && limiter) {
      busHighpass.connect(compressor);
      compressor.connect(limiter);
      limiter.connect(masterGain);
    } else {
      busHighpass.connect(masterGain);
    }
    masterGain.connect(ctx.destination);

    // Slow-motion bed filter & duck stage (engine + wind route through here; SFX bypasses for crisp crash clarity)
    bedLowpass = ctx.createBiquadFilter();
    bedLowpass.type = 'lowpass';
    bedLowpass.frequency.value = clampFreq(BED_OPEN_FREQ);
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

    // Pre-generate seamless noise buffers & soft-clip waveshaper curves
    pinkStereoBuffer = createPinkNoiseBuffer(ctx, 3.2, 2);
    pinkMonoBuffer = createPinkNoiseBuffer(ctx, 2.6, 1);
    whiteMonoBuffer = createWhiteNoiseBuffer(ctx, 1.8, 1);
    crunchCurve = createSoftClipCurve(2.5, 1024);
    roarCurve = createSoftClipCurve(1.52, 512);

    // --- Warm Supersonic Jet Engine Layers ---
    // Layer A: Rich low-end sub-rumble foundation
    oscSub = ctx.createOscillator();
    oscSub.type = 'sine';
    oscSub.frequency.value = 36;

    subFilter = ctx.createBiquadFilter();
    subFilter.type = 'lowpass';
    subFilter.frequency.value = clampFreq(88);
    subFilter.Q.value = 0.85;

    subGain = ctx.createGain();
    subGain.gain.value = 0.18;

    oscSub.connect(subFilter);
    subFilter.connect(subGain);
    subGain.connect(engineGain);

    // Layer B: Warm sawtooth turbine core through smooth resonant lowpass
    oscCore = ctx.createOscillator();
    oscCore.type = 'sawtooth';
    oscCore.frequency.value = 50;

    coreFilter = ctx.createBiquadFilter();
    coreFilter.type = 'lowpass';
    coreFilter.frequency.value = clampFreq(195);
    coreFilter.Q.value = 1.35;

    coreGain = ctx.createGain();
    coreGain.gain.value = 0.18;

    oscCore.connect(coreFilter);
    coreFilter.connect(coreGain);
    coreGain.connect(engineGain);

    // Layer C: Triangle harmonic body (warm turbine presence on mobile & laptop speakers)
    oscBody = ctx.createOscillator();
    oscBody.type = 'triangle';
    oscBody.frequency.value = 100;

    bodyFilter = ctx.createBiquadFilter();
    bodyFilter.type = 'bandpass';
    bodyFilter.frequency.value = clampFreq(260);
    bodyFilter.Q.value = 1.05;

    bodyGain = ctx.createGain();
    bodyGain.gain.value = 0.15;

    oscBody.connect(bodyFilter);
    bodyFilter.connect(bodyGain);
    bodyGain.connect(engineGain);

    // Layer D: Restrained silky high-altitude twin-spool air-whine (cinematic sheen, never shrill)
    whineFilter = ctx.createBiquadFilter();
    whineFilter.type = 'lowpass';
    whineFilter.frequency.value = clampFreq(1180);
    whineFilter.Q.value = 0.72;
    whineFilter.connect(engineGain);

    oscWhine = ctx.createOscillator();
    oscWhine.type = 'sine';
    oscWhine.frequency.value = 340;

    whineGain = ctx.createGain();
    whineGain.gain.value = 0.008;

    oscWhine.connect(whineGain);
    whineGain.connect(whineFilter);

    oscWhineHigh = ctx.createOscillator();
    oscWhineHigh.type = 'sine';
    oscWhineHigh.frequency.value = 509;

    whineHighGain = ctx.createGain();
    whineHighGain.gain.value = 0.003;

    oscWhineHigh.connect(whineHighGain);
    whineHighGain.connect(whineFilter);

    // Subtle organic twin-spool pitch shimmer
    flutterLfo = ctx.createOscillator();
    flutterLfo.type = 'sine';
    flutterLfo.frequency.value = 5.6;

    flutterGain = ctx.createGain();
    flutterGain.gain.value = 1.15;

    flutterLfo.connect(flutterGain);
    flutterGain.connect(oscBody.frequency);

    // Shared jet exhaust pink noise driving parallel roar + smooth upper wash layers
    jetNoiseSrc = ctx.createBufferSource();
    jetNoiseSrc.buffer = pinkMonoBuffer;
    jetNoiseSrc.loop = true;

    // Layer E: Warm saturated low-mid jet exhaust roar
    jetRoarFilter = ctx.createBiquadFilter();
    jetRoarFilter.type = 'bandpass';
    jetRoarFilter.frequency.value = clampFreq(290);
    jetRoarFilter.Q.value = 0.78;

    jetRoarShaper = maybeCreateWaveShaper(ctx, roarCurve);

    jetRoarGain = ctx.createGain();
    jetRoarGain.gain.value = 0.20;

    jetNoiseSrc.connect(jetRoarFilter);
    if (jetRoarShaper) {
      jetRoarFilter.connect(jetRoarShaper);
      jetRoarShaper.connect(jetRoarGain);
    } else {
      jetRoarFilter.connect(jetRoarGain);
    }
    jetRoarGain.connect(engineGain);

    // Layer F: Sculpted smooth upper jet exhaust wash (pink-noise based, silky air roar)
    jetWashFilter = ctx.createBiquadFilter();
    jetWashFilter.type = 'bandpass';
    jetWashFilter.frequency.value = clampFreq(1280);
    jetWashFilter.Q.value = 0.65;

    jetWashGain = ctx.createGain();
    jetWashGain.gain.value = 0.07;

    jetNoiseSrc.connect(jetWashFilter);
    jetWashFilter.connect(jetWashGain);
    jetWashGain.connect(engineGain);

    // Subtle shock-diamond rumble modulation
    burnLfo = ctx.createOscillator();
    burnLfo.type = 'sine';
    burnLfo.frequency.value = 12.5;

    burnLfoGain = ctx.createGain();
    burnLfoGain.gain.value = 10;

    burnLfo.connect(burnLfoGain);
    burnLfoGain.connect(jetRoarFilter.frequency);

    // --- Coastal Slipstream, Hard-Bank Carving Rush & Canyon Doppler Reflections ---
    windSrc = ctx.createBufferSource();
    windSrc.buffer = pinkStereoBuffer;
    windSrc.loop = true;

    windHighpass = ctx.createBiquadFilter();
    windHighpass.type = 'highpass';
    windHighpass.frequency.value = clampFreq(125);
    windHighpass.Q.value = 0.7;

    windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = clampFreq(460);
    windFilter.Q.value = 0.62;

    windBedGain = ctx.createGain();
    windBedGain.gain.value = 0.25;

    windSrc.connect(windHighpass);
    windHighpass.connect(windFilter);
    windFilter.connect(windBedGain);
    windBedGain.connect(windGain);

    // Bank-linked low-mid G-load carving buffet
    bankBuffetFilter = ctx.createBiquadFilter();
    bankBuffetFilter.type = 'bandpass';
    bankBuffetFilter.frequency.value = clampFreq(340);
    bankBuffetFilter.Q.value = 1.15;

    bankBuffetGain = ctx.createGain();
    bankBuffetGain.gain.value = 0.0;

    windHighpass.connect(bankBuffetFilter);
    bankBuffetFilter.connect(bankBuffetGain);
    bankBuffetGain.connect(windGain);

    // Bank-linked crisp canopy / wing-slipstream rush
    bankRushFilter = ctx.createBiquadFilter();
    bankRushFilter.type = 'bandpass';
    bankRushFilter.frequency.value = clampFreq(1450);
    bankRushFilter.Q.value = 1.05;

    bankRushGain = ctx.createGain();
    bankRushGain.gain.value = 0.0;

    windHighpass.connect(bankRushFilter);
    bankRushFilter.connect(bankRushGain);
    bankRushGain.connect(windGain);

    // Wall-proximity dual resonant Doppler canyon reflection whoosh (zero extra BufferSource)
    canyonFilterA = ctx.createBiquadFilter();
    canyonFilterA.type = 'bandpass';
    canyonFilterA.frequency.value = clampFreq(520);
    canyonFilterA.Q.value = 2.6;

    canyonGainA = ctx.createGain();
    canyonGainA.gain.value = 0.0;

    canyonPannerA = maybeCreateStereoPanner(ctx);
    windHighpass.connect(canyonFilterA);
    canyonFilterA.connect(canyonGainA);
    if (canyonPannerA) {
      canyonGainA.connect(canyonPannerA);
      canyonPannerA.connect(windGain);
    } else {
      canyonGainA.connect(windGain);
    }

    canyonFilterB = ctx.createBiquadFilter();
    canyonFilterB.type = 'bandpass';
    canyonFilterB.frequency.value = clampFreq(1380);
    canyonFilterB.Q.value = 3.2;

    canyonGainB = ctx.createGain();
    canyonGainB.gain.value = 0.0;

    canyonPannerB = maybeCreateStereoPanner(ctx);
    windHighpass.connect(canyonFilterB);
    canyonFilterB.connect(canyonGainB);
    if (canyonPannerB) {
      canyonGainB.connect(canyonPannerB);
      canyonPannerB.connect(windGain);
    } else {
      canyonGainB.connect(windGain);
    }

    // Slow coastal breeze breathing LFO
    windLfo = ctx.createOscillator();
    windLfo.type = 'sine';
    windLfo.frequency.value = 0.22;

    windLfoGain = ctx.createGain();
    windLfoGain.gain.value = 44;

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
    // Fade in master smoothly on first unlock so there is zero click/pop
    if (!muted) {
      const now = ctx.currentTime;
      setParamValue(masterGain.gain, 0.0, now);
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
      trackOneShot(src);
      src.start(0);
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

    const bankAlpha = 1 - Math.exp(-step * 9.5);
    const speedAlpha = 1 - Math.exp(-step * 5.0);
    const wallAlpha = 1 - Math.exp(-step * 12.0);
    const wallVelAlpha = 1 - Math.exp(-step * 9.0);
    const timeAlpha = 1 - Math.exp(-step * 14.0);

    smoothBank += (targetBank - smoothBank) * bankAlpha;
    smoothSpeed += (targetSpeed - smoothSpeed) * speedAlpha;
    smoothWall += (targetWall - smoothWall) * wallAlpha;

    // Velocity estimate drives Doppler reflection shift as the jet closes on or leaves a sea cliff
    const rawWallVel = step > 0.0005 ? clamp((smoothWall - prevSmoothWall) / step, -2.5, 2.5) : 0;
    smoothWallVel += (rawWallVel - smoothWallVel) * wallVelAlpha;
    prevSmoothWall = smoothWall;

    smoothTimeScale += (targetTimeScale - smoothTimeScale) * timeAlpha;
    engineSwellTime += step * smoothTimeScale;

    const now = ctx.currentTime;

    // --- Slow-Motion Audio Drop (active in both playing and gameover crash states) ---
    const slowFactor = clamp((1 - smoothTimeScale) / 0.78, 0, 1);
    const slowCurve = Math.pow(slowFactor, 0.75);
    const targetBedFreq = clampFreq(
      BED_OPEN_FREQ * Math.pow(BED_SLOWMO_FREQ / BED_OPEN_FREQ, slowCurve),
      160
    );
    const targetBedQ = 0.707 + 2.1 * slowFactor;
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
      const slowBreath = Math.sin(engineSwellTime * 0.85) * 0.016;
      const bankLoad = smoothBank * smoothBank;
      const buffetCurve = Math.pow(smoothBank, 1.55);
      const speedClamped = clamp(smoothSpeed, 0, 1.35);
      const speedPower = speedClamped * speedClamped * 0.35 + speedClamped * 0.65;
      const wallLoad = smoothWall * smoothWall * 0.52 + smoothWall * 0.48;
      const doppler = clamp(1.0 + smoothWallVel * 0.24, 0.72, 1.38);
      const approachBoost = 1.0 + 0.20 * clamp(smoothWallVel, -0.5, 1.0);
      const rockRibFlutter = Math.sin(engineSwellTime * 13.0) * 0.16 * smoothWall;

      // Rich warm supersonic turbine register (exciting 900 m/s climb without shrillness)
      const subFreq = clampFreq((34 + 17 * speedPower + 4.5 * smoothBank) * pitchScale, 20);
      const coreFreq = clampFreq((48 + 30 * speedClamped + 11 * smoothBank + slowBreath * 12) * pitchScale, 24);
      const bodyFreq = clampFreq(coreFreq * 2.0, 48);
      const whineFreq = clamp((290 + 380 * speedPower + 120 * smoothBank) * pitchScale, 130, 1180);
      const whineHighFreq = clamp(whineFreq * 1.498, 195, 1720);

      setParamTarget(oscSub.frequency, subFreq, now, 0.05);
      setParamTarget(oscCore.frequency, coreFreq, now, 0.05);
      setParamTarget(oscBody.frequency, bodyFreq, now, 0.05);
      setParamTarget(oscWhine.frequency, whineFreq, now, 0.055);
      setParamTarget(oscWhineHigh.frequency, whineHighFreq, now, 0.055);

      // Deep velvety sub-rumble & resonant turbine body
      setParamTarget(subGain.gain, 0.17 + 0.17 * speedPower + 0.04 * smoothBank, now, 0.06);
      setParamTarget(coreFilter.frequency, clampFreq(190 + 340 * speedPower + 180 * bankLoad, 120), now, 0.05);
      setParamTarget(coreFilter.Q, 1.35 + 0.65 * smoothBank + 0.28 * speedClamped, now, 0.06);
      setParamTarget(coreGain.gain, 0.16 + 0.09 * speedPower + 0.045 * smoothBank, now, 0.055);
      setParamTarget(bodyFilter.frequency, clampFreq(250 + 360 * speedPower + 170 * smoothBank, 150), now, 0.05);
      setParamTarget(bodyGain.gain, 0.14 + 0.08 * speedPower + 0.035 * smoothBank, now, 0.055);

      // Restrained silky high-altitude air-whine (cinematic sheen, zero fatigue)
      setParamTarget(whineFilter.frequency, Math.min(1950, clampFreq(980 + 820 * speedPower + 220 * smoothBank, 600)), now, 0.065);
      setParamTarget(whineGain.gain, 0.006 + 0.016 * speedPower + 0.009 * smoothBank, now, 0.06);
      setParamTarget(whineHighGain.gain, 0.002 + 0.007 * speedPower + 0.004 * smoothBank, now, 0.06);

      // Sculpted smooth exhaust roar + airy upper turbine wash
      setParamTarget(jetRoarFilter.frequency, clampFreq(240 + 340 * speedPower + 165 * smoothBank, 140), now, 0.05);
      setParamTarget(jetRoarGain.gain, 0.18 + 0.22 * speedPower + 0.09 * smoothBank, now, 0.055);
      setParamTarget(burnLfo.frequency, clamp(11 + 8.5 * speedClamped + 3.5 * smoothBank, 6, 26), now, 0.08);
      setParamTarget(burnLfoGain.gain, 8 + 20 * speedPower + 9 * smoothBank, now, 0.08);

      setParamTarget(jetWashFilter.frequency, Math.min(3200, clampFreq(980 + 1350 * speedPower + 520 * smoothBank, 520)), now, 0.05);
      setParamTarget(jetWashGain.gain, 0.06 + 0.14 * speedPower + 0.06 * smoothBank, now, 0.055);

      // Coastal wind bed + dual-layer bank carving rush
      setParamTarget(windFilter.frequency, clampFreq(390 + 580 * speedPower + 360 * smoothBank, 210), now, 0.06);
      setParamTarget(windBedGain.gain, 0.22 + 0.19 * speedPower + 0.08 * smoothBank, now, 0.06);

      setParamTarget(bankBuffetFilter.frequency, clampFreq(260 + 260 * speedPower + 220 * smoothBank, 180), now, 0.045);
      setParamTarget(bankBuffetGain.gain, 0.19 * buffetCurve * (0.65 + 0.35 * speedClamped), now, 0.045);

      setParamTarget(bankRushFilter.frequency, Math.min(3800, clampFreq(1050 + 860 * speedPower + 1180 * smoothBank, 420)), now, 0.045);
      setParamTarget(bankRushGain.gain, 0.015 + 0.28 * bankLoad * (0.6 + 0.4 * speedClamped), now, 0.045);

      // Thrilling canyon-wall skim Doppler reflection whoosh
      const canyonFreqA = clampFreq((310 + 960 * wallLoad + 190 * speedClamped + rockRibFlutter * 140) * doppler, 200);
      const canyonFreqB = Math.min(4400, clampFreq((880 + 1780 * wallLoad + 360 * speedClamped - rockRibFlutter * 280) * doppler, 420));

      setParamTarget(canyonFilterA.frequency, canyonFreqA, now, 0.038);
      setParamTarget(canyonFilterA.Q, 2.3 + 2.6 * smoothWall, now, 0.05);
      setParamTarget(canyonGainA.gain, 0.30 * wallLoad * (0.6 + 0.4 * speedClamped) * approachBoost, now, 0.038);

      setParamTarget(canyonFilterB.frequency, canyonFreqB, now, 0.038);
      setParamTarget(canyonFilterB.Q, 2.8 + 2.8 * smoothWall, now, 0.05);
      setParamTarget(canyonGainB.gain, 0.21 * wallLoad * (0.55 + 0.45 * speedClamped) * approachBoost, now, 0.038);

      if (canyonPannerA && canyonPannerA.pan) {
        setParamTarget(canyonPannerA.pan, -0.22 * Math.sin(engineSwellTime * 1.9) * smoothWall, now, 0.08);
      }
      if (canyonPannerB && canyonPannerB.pan) {
        setParamTarget(canyonPannerB.pan, 0.22 * Math.sin(engineSwellTime * 1.9 + 0.6) * smoothWall, now, 0.08);
      }
    } else if (mode === 'title') {
      const breeze = Math.sin(engineSwellTime * 0.50) * 0.04;
      const coreFreq = 46 + 3.5 * smoothBank;
      setParamTarget(oscSub.frequency, 35 + 1.8 * smoothBank, now, 0.16);
      setParamTarget(oscCore.frequency, coreFreq, now, 0.14);
      setParamTarget(oscBody.frequency, coreFreq * 2.0, now, 0.14);
      setParamTarget(oscWhine.frequency, 260 + 22 * smoothBank, now, 0.16);
      setParamTarget(oscWhineHigh.frequency, 390 + 33 * smoothBank, now, 0.16);
      setParamTarget(coreFilter.frequency, clampFreq(168 + 38 * smoothBank, 110), now, 0.16);
      setParamTarget(jetRoarFilter.frequency, clampFreq(285 + 60 * smoothBank, 140), now, 0.16);
      setParamTarget(jetRoarGain.gain, 0.15, now, 0.2);
      setParamTarget(jetWashGain.gain, 0.045, now, 0.2);
      setParamTarget(whineFilter.frequency, clampFreq(980, 500), now, 0.2);
      setParamTarget(whineGain.gain, 0.004, now, 0.2);
      setParamTarget(whineHighGain.gain, 0.0015, now, 0.2);

      setParamTarget(windFilter.frequency, clampFreq(390 + 110 * smoothBank + breeze * 160, 200), now, 0.18);
      setParamTarget(windBedGain.gain, 0.26 + 0.04 * smoothBank, now, 0.2);
      setParamTarget(bankBuffetGain.gain, 0.0, now, 0.16);
      setParamTarget(bankRushGain.gain, 0.03 * smoothBank, now, 0.14);
      setParamTarget(canyonGainA.gain, 0.0, now, 0.14);
      setParamTarget(canyonGainB.gain, 0.0, now, 0.14);
    } else if (mode === 'gameover') {
      // Gentle residual coastal breeze + fading cliff echo under slow-mo filter
      setParamTarget(windFilter.frequency, clampFreq(320 + 120 * smoothWall, 180), now, 0.2);
      setParamTarget(bankBuffetGain.gain, 0.0, now, 0.14);
      setParamTarget(bankRushGain.gain, 0.0, now, 0.14);
      setParamTarget(canyonGainA.gain, 0.045 * smoothWall, now, 0.12);
      setParamTarget(canyonGainB.gain, 0.025 * smoothWall, now, 0.12);
    }
  }

  function playStart() {
    if (disposed) return;
    unlock();
    if (!ctx || !sfxGain || muted) return;

    const now = ctx.currentTime;

    // 1. Warm afterburner ignition punch
    const ignite = ctx.createOscillator();
    const igniteGain = ctx.createGain();
    ignite.type = 'sine';
    ignite.frequency.setValueAtTime(124, now);
    ignite.frequency.exponentialRampToValueAtTime(44, now + 0.24);

    igniteGain.gain.setValueAtTime(MIN_EXP_GAIN, now);
    rampParamLinear(igniteGain.gain, 0.34, now + 0.014);
    rampParamExp(igniteGain.gain, MIN_EXP_GAIN, now + 0.29);

    ignite.connect(igniteGain);
    igniteGain.connect(sfxGain);
    ignite.start(now);
    ignite.stop(now + 0.31);
    trackOneShot(ignite, [igniteGain]);

    // 2. Silky uplifting turbine spool fifth
    const sweep1 = ctx.createOscillator();
    const sweep2 = ctx.createOscillator();
    const sweepFilter = ctx.createBiquadFilter();
    const sweepGain = ctx.createGain();

    sweep1.type = 'triangle';
    sweep2.type = 'sine';
    sweep1.frequency.setValueAtTime(196, now); // G3
    sweep1.frequency.exponentialRampToValueAtTime(392, now + 0.24); // G4
    sweep1.frequency.exponentialRampToValueAtTime(523.25, now + 0.48); // C5

    sweep2.frequency.setValueAtTime(293.66, now); // D4
    sweep2.frequency.exponentialRampToValueAtTime(587.33, now + 0.30); // D5
    sweep2.frequency.exponentialRampToValueAtTime(783.99, now + 0.52); // G5

    sweepFilter.type = 'lowpass';
    sweepFilter.frequency.setValueAtTime(clampFreq(680), now);
    sweepFilter.frequency.exponentialRampToValueAtTime(clampFreq(2450), now + 0.26);
    sweepFilter.frequency.exponentialRampToValueAtTime(clampFreq(1150), now + 0.62);

    sweepGain.gain.setValueAtTime(MIN_EXP_GAIN, now);
    rampParamLinear(sweepGain.gain, 0.105, now + 0.05);
    rampParamExp(sweepGain.gain, 0.048, now + 0.29);
    rampParamExp(sweepGain.gain, MIN_EXP_GAIN, now + 0.64);

    sweep1.connect(sweepFilter);
    sweep2.connect(sweepFilter);
    sweepFilter.connect(sweepGain);
    sweepGain.connect(sfxGain);

    sweep1.start(now);
    sweep2.start(now);
    sweep1.stop(now + 0.66);
    sweep2.stop(now + 0.66);
    trackOneShot(sweep1, [sweepFilter, sweepGain]);
    trackOneShot(sweep2);

    // 3. Wide supersonic takeoff slipstream whoosh
    const whoosh = ctx.createBufferSource();
    whoosh.buffer = pinkStereoBuffer;
    whoosh.loop = false;

    const whooshFilter = ctx.createBiquadFilter();
    whooshFilter.type = 'bandpass';
    whooshFilter.Q.value = 1.25;
    whooshFilter.frequency.setValueAtTime(clampFreq(250), now);
    whooshFilter.frequency.exponentialRampToValueAtTime(clampFreq(2150), now + 0.30);
    whooshFilter.frequency.exponentialRampToValueAtTime(clampFreq(680), now + 0.66);

    const whooshGain = ctx.createGain();
    whooshGain.gain.setValueAtTime(MIN_EXP_GAIN, now);
    rampParamLinear(whooshGain.gain, 0.28, now + 0.15);
    rampParamExp(whooshGain.gain, MIN_EXP_GAIN, now + 0.68);

    whoosh.connect(whooshFilter);
    whooshFilter.connect(whooshGain);
    whooshGain.connect(sfxGain);

    whoosh.start(now, 0, 0.70);
    whoosh.stop(now + 0.70);
    trackOneShot(whoosh, [whooshFilter, whooshGain]);
  }

  /**
   * Uplifting atmospheric coastal chord swell (~2.1s open Dmaj9/Lydian bloom)
   * with warm bass anchor, sweeping slipstream air wash, and soft sunlit chimes.
   */
  function playBiomeShift() {
    if (disposed || !ctx || !sfxGain || muted) return;

    const now = ctx.currentTime;

    // 1. Warm sub-horizon anchor swell (serene, cinematic — zero harsh zap)
    const bass = ctx.createOscillator();
    const bassGain = ctx.createGain();
    bass.type = 'sine';
    bass.frequency.setValueAtTime(73.42, now); // D2
    bass.frequency.exponentialRampToValueAtTime(73.42 * 1.003, now + 1.55);

    bassGain.gain.setValueAtTime(MIN_EXP_GAIN, now);
    rampParamLinear(bassGain.gain, 0.22, now + 0.24);
    rampParamExp(bassGain.gain, 0.08, now + 0.95);
    rampParamExp(bassGain.gain, MIN_EXP_GAIN, now + 1.75);

    bass.connect(bassGain);
    bassGain.connect(sfxGain);
    bass.start(now);
    bass.stop(now + 1.78);
    trackOneShot(bass, [bassGain]);

    // 2. Wide sunlit coastal air bloom
    const whoosh = ctx.createBufferSource();
    whoosh.buffer = pinkStereoBuffer;
    whoosh.loop = false;

    const whooshFilter = ctx.createBiquadFilter();
    whooshFilter.type = 'bandpass';
    whooshFilter.Q.value = 1.3;
    whooshFilter.frequency.setValueAtTime(clampFreq(220), now);
    whooshFilter.frequency.exponentialRampToValueAtTime(clampFreq(2550), now + 0.54);
    whooshFilter.frequency.exponentialRampToValueAtTime(clampFreq(680), now + 1.86);

    const whooshGain = ctx.createGain();
    whooshGain.gain.setValueAtTime(MIN_EXP_GAIN, now);
    rampParamLinear(whooshGain.gain, 0.24, now + 0.32);
    rampParamExp(whooshGain.gain, 0.09, now + 0.92);
    rampParamExp(whooshGain.gain, MIN_EXP_GAIN, now + 1.92);

    whoosh.connect(whooshFilter);
    whooshFilter.connect(whooshGain);
    whooshGain.connect(sfxGain);

    whoosh.start(now, 0.05, 1.94);
    whoosh.stop(now + 1.96);
    trackOneShot(whoosh, [whooshFilter, whooshGain]);

    // 3. Lush atmospheric chord pad swell (open Dmaj9 voicing)
    const chordNotes = [
      { start: 146.83, end: 147.2, type: 'sine', gain: 0.095 },     // D3
      { start: 220.0, end: 220.6, type: 'triangle', gain: 0.064 },  // A3
      { start: 329.63, end: 330.7, type: 'sine', gain: 0.058 },     // E4 (add9)
      { start: 369.99, end: 371.2, type: 'triangle', gain: 0.044 }, // F#4
      { start: 440.0, end: 441.5, type: 'sine', gain: 0.048 },      // A4
      { start: 554.37, end: 556.0, type: 'sine', gain: 0.036 }      // C#5 (maj7 sky shimmer)
    ];

    const chordFilter = ctx.createBiquadFilter();
    chordFilter.type = 'lowpass';
    chordFilter.Q.value = 0.85;
    chordFilter.frequency.setValueAtTime(clampFreq(420), now);
    chordFilter.frequency.exponentialRampToValueAtTime(clampFreq(3200), now + 0.56);
    chordFilter.frequency.exponentialRampToValueAtTime(clampFreq(1080), now + 2.02);

    const chordBus = ctx.createGain();
    chordBus.gain.setValueAtTime(MIN_EXP_GAIN, now);
    rampParamLinear(chordBus.gain, 1.0, now + 0.24);
    rampParamExp(chordBus.gain, 0.45, now + 0.96);
    rampParamExp(chordBus.gain, MIN_EXP_GAIN, now + 2.08);

    chordFilter.connect(chordBus);
    chordBus.connect(sfxGain);

    for (let i = 0; i < chordNotes.length; i++) {
      const note = chordNotes[i];
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = note.type;
      osc.frequency.setValueAtTime(note.start, now);
      osc.frequency.exponentialRampToValueAtTime(note.end, now + 1.98);
      setParamValue(g.gain, note.gain, now);

      osc.connect(g);
      g.connect(chordFilter);

      osc.start(now);
      osc.stop(now + 2.12);
      if (i === 0) {
        trackOneShot(osc, [g, chordFilter, chordBus]);
      } else {
        trackOneShot(osc, [g]);
      }
    }

    // 4. Delicate sunlit harmonic chimes floating above the horizon
    const chimes = [
      { delay: 0.14, freq: 587.33, gain: 0.036, dur: 0.92 },  // D5
      { delay: 0.28, freq: 880.0, gain: 0.028, dur: 0.98 },   // A5
      { delay: 0.42, freq: 1318.51, gain: 0.018, dur: 1.05 }  // E6
    ];

    const chimeLp = ctx.createBiquadFilter();
    chimeLp.type = 'lowpass';
    chimeLp.frequency.value = clampFreq(3400);
    chimeLp.Q.value = 0.7;
    chimeLp.connect(sfxGain);

    for (let i = 0; i < chimes.length; i++) {
      const c = chimes[i];
      const t = now + c.delay;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(c.freq, t);

      g.gain.setValueAtTime(MIN_EXP_GAIN, t);
      rampParamLinear(g.gain, c.gain, t + 0.045);
      rampParamExp(g.gain, MIN_EXP_GAIN, t + c.dur);

      osc.connect(g);
      g.connect(chimeLp);
      osc.start(t);
      osc.stop(t + c.dur + 0.03);
      if (i === chimes.length - 1) {
        trackOneShot(osc, [g, chimeLp]);
      } else {
        trackOneShot(osc, [g]);
      }
    }
  }

  /**
   * Massive cinematic supersonic slow-motion crash:
   *  - Chest-thumping sub-bass shockwave boom
   *  - Slow-mo resonant pitch drop
   *  - Tight mid-low hull impact thud (mobile-speaker punch)
   *  - Warm-saturated metallic fuselage crunch & aluminum tear
   *  - Staggered debris crackles & ringing slow-mo metallic pings
   *  - Wide rushing stereo ocean splash spray & deep foamy surge (~1.9s)
   */
  function playCollision() {
    if (disposed || !ctx || !sfxGain || muted) return;

    const now = ctx.currentTime;

    // 1. Huge sub-bass shockwave boom (118Hz -> 26Hz)
    const subOsc = ctx.createOscillator();
    const subG = ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(118, now);
    subOsc.frequency.exponentialRampToValueAtTime(26, now + 0.74);

    subG.gain.setValueAtTime(MIN_EXP_GAIN, now);
    rampParamLinear(subG.gain, 0.78, now + 0.005);
    rampParamExp(subG.gain, 0.30, now + 0.26);
    rampParamExp(subG.gain, 0.085, now + 0.72);
    rampParamExp(subG.gain, MIN_EXP_GAIN, now + 1.32);

    subOsc.connect(subG);
    subG.connect(sfxGain);
    subOsc.start(now);
    subOsc.stop(now + 1.36);
    trackOneShot(subOsc, [subG]);

    // 2. Dramatic slow-motion resonant drop sweep
    const dropOsc = ctx.createOscillator();
    const dropFilter = ctx.createBiquadFilter();
    const dropG = ctx.createGain();
    dropOsc.type = 'sawtooth';
    dropOsc.frequency.setValueAtTime(220, now);
    dropOsc.frequency.exponentialRampToValueAtTime(32, now + 0.98);

    dropFilter.type = 'lowpass';
    dropFilter.Q.value = 2.9;
    dropFilter.frequency.setValueAtTime(clampFreq(880), now);
    dropFilter.frequency.exponentialRampToValueAtTime(clampFreq(78), now + 0.94);

    dropG.gain.setValueAtTime(MIN_EXP_GAIN, now);
    rampParamLinear(dropG.gain, 0.27, now + 0.018);
    rampParamExp(dropG.gain, 0.09, now + 0.46);
    rampParamExp(dropG.gain, MIN_EXP_GAIN, now + 1.08);

    dropOsc.connect(dropFilter);
    dropFilter.connect(dropG);
    dropG.connect(sfxGain);
    dropOsc.start(now);
    dropOsc.stop(now + 1.12);
    trackOneShot(dropOsc, [dropFilter, dropG]);

    // 3. Tight mid-low hull impact punch (cuts cleanly through phone speakers)
    const punchOsc = ctx.createOscillator();
    const punchG = ctx.createGain();
    punchOsc.type = 'triangle';
    punchOsc.frequency.setValueAtTime(196, now);
    punchOsc.frequency.exponentialRampToValueAtTime(46, now + 0.26);

    punchG.gain.setValueAtTime(MIN_EXP_GAIN, now);
    rampParamLinear(punchG.gain, 0.44, now + 0.004);
    rampParamExp(punchG.gain, MIN_EXP_GAIN, now + 0.32);

    punchOsc.connect(punchG);
    punchG.connect(sfxGain);
    punchOsc.start(now);
    punchOsc.stop(now + 0.34);
    trackOneShot(punchOsc, [punchG]);

    // 4. Layered crackling metallic fuselage crunch (soft-clipped white noise)
    const burst = ctx.createBufferSource();
    burst.buffer = whiteMonoBuffer;
    burst.loop = false;

    const burstFilter = ctx.createBiquadFilter();
    burstFilter.type = 'lowpass';
    burstFilter.Q.value = 1.0;
    burstFilter.frequency.setValueAtTime(clampFreq(4200), now);
    burstFilter.frequency.exponentialRampToValueAtTime(clampFreq(480), now + 0.36);
    burstFilter.frequency.exponentialRampToValueAtTime(clampFreq(155), now + 1.02);

    const shaper = maybeCreateWaveShaper(ctx, crunchCurve);

    const burstG = ctx.createGain();
    burstG.gain.setValueAtTime(MIN_EXP_GAIN, now);
    rampParamLinear(burstG.gain, 0.48, now + 0.005);
    rampParamExp(burstG.gain, 0.16, now + 0.24);
    rampParamExp(burstG.gain, MIN_EXP_GAIN, now + 1.04);

    burst.connect(burstFilter);
    if (shaper) {
      burstFilter.connect(shaper);
      shaper.connect(burstG);
    } else {
      burstFilter.connect(burstG);
    }
    burstG.connect(sfxGain);

    burst.start(now, 0, 1.08);
    burst.stop(now + 1.08);
    trackOneShot(burst, shaper ? [burstFilter, shaper, burstG] : [burstFilter, burstG]);

    // 4b. Secondary aluminum fuselage tear layer
    const tear = ctx.createBufferSource();
    tear.buffer = pinkMonoBuffer;
    tear.loop = false;

    const tearFilter = ctx.createBiquadFilter();
    tearFilter.type = 'bandpass';
    tearFilter.Q.value = 2.5;
    tearFilter.frequency.setValueAtTime(clampFreq(1720), now + 0.01);
    tearFilter.frequency.exponentialRampToValueAtTime(clampFreq(540), now + 0.68);

    const tearShaper = maybeCreateWaveShaper(ctx, roarCurve);

    const tearG = ctx.createGain();
    tearG.gain.setValueAtTime(MIN_EXP_GAIN, now + 0.01);
    rampParamLinear(tearG.gain, 0.25, now + 0.025);
    rampParamExp(tearG.gain, 0.08, now + 0.30);
    rampParamExp(tearG.gain, MIN_EXP_GAIN, now + 0.74);

    tear.connect(tearFilter);
    if (tearShaper) {
      tearFilter.connect(tearShaper);
      tearShaper.connect(tearG);
    } else {
      tearFilter.connect(tearG);
    }
    tearG.connect(sfxGain);

    tear.start(now + 0.01, 0.18, 0.78);
    tear.stop(now + 0.79);
    trackOneShot(tear, tearShaper ? [tearFilter, tearShaper, tearG] : [tearFilter, tearG]);

    // 5. Staggered metallic shatter / debris crackle (~0.02s .. ~0.95s)
    const shards = [
      { delay: 0.022, freq: 2600, q: 3.3, dur: 0.14, gain: 0.19, offset: 0.08 },
      { delay: 0.068, freq: 3850, q: 4.2, dur: 0.11, gain: 0.135, offset: 0.26 },
      { delay: 0.135, freq: 1680, q: 3.7, dur: 0.17, gain: 0.13, offset: 0.51 },
      { delay: 0.225, freq: 3150, q: 4.8, dur: 0.14, gain: 0.092, offset: 0.74 },
      { delay: 0.340, freq: 1980, q: 4.5, dur: 0.18, gain: 0.072, offset: 0.92 },
      { delay: 0.485, freq: 2780, q: 5.4, dur: 0.19, gain: 0.052, offset: 0.18 },
      { delay: 0.640, freq: 1480, q: 5.0, dur: 0.22, gain: 0.036, offset: 0.42 },
      { delay: 0.820, freq: 2300, q: 5.8, dur: 0.21, gain: 0.025, offset: 0.65 }
    ];

    for (let i = 0; i < shards.length; i++) {
      const s = shards[i];
      const t = now + s.delay;
      const src = ctx.createBufferSource();
      src.buffer = whiteMonoBuffer;
      src.loop = false;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(clampFreq(s.freq), t);
      bp.frequency.exponentialRampToValueAtTime(clampFreq(s.freq * 0.64), t + s.dur);
      bp.Q.value = s.q;

      const g = ctx.createGain();
      g.gain.setValueAtTime(MIN_EXP_GAIN, t);
      rampParamLinear(g.gain, s.gain, t + 0.005);
      rampParamExp(g.gain, MIN_EXP_GAIN, t + s.dur);

      src.connect(bp);
      bp.connect(g);
      g.connect(sfxGain);

      src.start(t, s.offset, s.dur + 0.02);
      src.stop(t + s.dur + 0.02);
      trackOneShot(src, [bp, g]);
    }

    // 6. Staggered ringing metallic debris pings (cinematic slow-mo pitch drift)
    const pings = [
      { delay: 0.012, freq: 610, endFreq: 430, gain: 0.09, dur: 0.60, type: 'triangle' },
      { delay: 0.090, freq: 1080, endFreq: 790, gain: 0.058, dur: 0.52, type: 'sine' },
      { delay: 0.220, freq: 1620, endFreq: 1210, gain: 0.04, dur: 0.46, type: 'sine' },
      { delay: 0.390, freq: 2180, endFreq: 1680, gain: 0.024, dur: 0.40, type: 'triangle' }
    ];

    for (let i = 0; i < pings.length; i++) {
      const p = pings[i];
      const t = now + p.delay;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = p.type;
      osc.frequency.setValueAtTime(clampFreq(p.freq), t);
      osc.frequency.exponentialRampToValueAtTime(clampFreq(p.endFreq), t + p.dur);

      g.gain.setValueAtTime(MIN_EXP_GAIN, t);
      rampParamLinear(g.gain, p.gain, t + 0.006);
      rampParamExp(g.gain, MIN_EXP_GAIN, t + p.dur);

      osc.connect(g);
      g.connect(sfxGain);
      osc.start(t);
      osc.stop(t + p.dur + 0.03);
      trackOneShot(osc, [g]);
    }

    // 7. Wide rushing stereo ocean splash spray (~1.88s rich decaying tail)
    const splash = ctx.createBufferSource();
    splash.buffer = pinkStereoBuffer;
    splash.loop = false;

    const splashHp = ctx.createBiquadFilter();
    splashHp.type = 'highpass';
    splashHp.frequency.value = clampFreq(220);
    splashHp.Q.value = 0.7;

    const splashLp = ctx.createBiquadFilter();
    splashLp.type = 'lowpass';
    splashLp.Q.value = 0.8;
    splashLp.frequency.setValueAtTime(clampFreq(4800), now + 0.03);
    splashLp.frequency.exponentialRampToValueAtTime(clampFreq(960), now + 0.96);
    splashLp.frequency.exponentialRampToValueAtTime(clampFreq(420), now + 1.84);

    const splashG = ctx.createGain();
    splashG.gain.setValueAtTime(MIN_EXP_GAIN, now + 0.03);
    rampParamLinear(splashG.gain, 0.34, now + 0.14);
    rampParamExp(splashG.gain, 0.11, now + 0.78);
    rampParamExp(splashG.gain, MIN_EXP_GAIN, now + 1.86);

    splash.connect(splashHp);
    splashHp.connect(splashLp);
    splashLp.connect(splashG);
    splashG.connect(sfxGain);

    splash.start(now + 0.03, 0.1, 1.86);
    splash.stop(now + 1.90);
    trackOneShot(splash, [splashHp, splashLp, splashG]);

    // 7b. Low foamy ocean water surge body
    const surge = ctx.createBufferSource();
    surge.buffer = pinkMonoBuffer;
    surge.loop = false;

    const surgeFilter = ctx.createBiquadFilter();
    surgeFilter.type = 'bandpass';
    surgeFilter.Q.value = 0.78;
    surgeFilter.frequency.setValueAtTime(clampFreq(560), now + 0.06);
    surgeFilter.frequency.exponentialRampToValueAtTime(clampFreq(165), now + 1.78);

    const surgeG = ctx.createGain();
    surgeG.gain.setValueAtTime(MIN_EXP_GAIN, now + 0.06);
    rampParamLinear(surgeG.gain, 0.24, now + 0.18);
    rampParamExp(surgeG.gain, 0.085, now + 0.84);
    rampParamExp(surgeG.gain, MIN_EXP_GAIN, now + 1.80);

    surge.connect(surgeFilter);
    surgeFilter.connect(surgeG);
    surgeG.connect(sfxGain);

    surge.start(now + 0.06, 0.25, 1.80);
    surge.stop(now + 1.86);
    trackOneShot(surge, [surgeFilter, surgeG]);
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
      jetWashFilter,
      jetWashGain,
      flutterLfo,
      flutterGain,
      burnLfo,
      burnLfoGain,
      windSrc,
      windHighpass,
      windFilter,
      windBedGain,
      bankBuffetFilter,
      bankBuffetGain,
      bankRushFilter,
      bankRushGain,
      canyonFilterA,
      canyonGainA,
      canyonPannerA,
      canyonFilterB,
      canyonGainB,
      canyonPannerB,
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

    resetWallTracking();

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
    jetWashFilter = null;
    jetWashGain = null;
    flutterLfo = null;
    flutterGain = null;
    burnLfo = null;
    burnLfoGain = null;
    windSrc = null;
    windHighpass = null;
    windFilter = null;
    windBedGain = null;
    bankBuffetFilter = null;
    bankBuffetGain = null;
    bankRushFilter = null;
    bankRushGain = null;
    canyonFilterA = null;
    canyonGainA = null;
    canyonPannerA = null;
    canyonFilterB = null;
    canyonGainB = null;
    canyonPannerB = null;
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
    setMuted,
    isMuted,
    dispose
  };
}
