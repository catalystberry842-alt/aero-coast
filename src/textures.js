/**
 * High-craft procedural offscreen canvas PBR textures and equirectangular
 * environment map for AERO COAST v4. Zero external network assets.
 */

function makeCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2D(ix, iy, periodX, periodY, seed) {
  const x = ((ix % periodX) + periodX) % periodX;
  const y = ((iy % periodY) + periodY) % periodY;
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function smoothstep(t) {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampByte(n) {
  return n < 0 ? 0 : n > 255 ? 255 : n | 0;
}

function tileableValueNoise(u, v, freqX, freqY, seed) {
  const x = u * freqX;
  const y = v * freqY;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smoothstep(x - ix);
  const fy = smoothstep(y - iy);

  const v00 = hash2D(ix, iy, freqX, freqY, seed);
  const v10 = hash2D(ix + 1, iy, freqX, freqY, seed);
  const v01 = hash2D(ix, iy + 1, freqX, freqY, seed);
  const v11 = hash2D(ix + 1, iy + 1, freqX, freqY, seed);

  const a = v00 + (v10 - v00) * fx;
  const b = v01 + (v11 - v01) * fx;
  return a + (b - a) * fy;
}

function tileableFbm(u, v, baseFreqX, baseFreqY, octaves, seed) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let fx = baseFreqX;
  let fy = baseFreqY;
  for (let i = 0; i < octaves; i++) {
    sum += tileableValueNoise(u, v, fx, fy, seed + i * 31) * amp;
    norm += amp;
    amp *= 0.5;
    fx *= 2;
    fy *= 2;
  }
  return sum / norm;
}

function tileableWorley(u, v, cellsX, cellsY, seed) {
  const x = u * cellsX;
  const y = v * cellsY;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let minD = 1e9;
  let secondD = 1e9;

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = ix + dx;
      const cy = iy + dy;
      const ox = hash2D(cx, cy, cellsX, cellsY, seed);
      const oy = hash2D(cx, cy, cellsX, cellsY, seed + 173);
      const px = cx + ox - x;
      const py = cy + oy - y;
      const d = Math.hypot(px, py);
      if (d < minD) {
        secondD = minD;
        minD = d;
      } else if (d < secondD) {
        secondD = d;
      }
    }
  }
  return { f1: minD, f2: secondD };
}

/**
 * Fast precomputed periodic lattice fBm evaluator (~10x faster than hash-per-pixel at 1024x1024).
 */
function createPeriodicLattice(freqX, freqY, seed) {
  const grid = new Float32Array(freqX * freqY);
  const rand = mulberry32(seed);
  for (let i = 0; i < grid.length; i++) {
    grid[i] = rand();
  }
  return { grid, fx: freqX, fy: freqY };
}

function wrap01(v) {
  return v >= 0 && v < 1 ? v : v - Math.floor(v);
}

function sampleLattice(lat, u, v) {
  const { grid, fx, fy } = lat;
  const x = wrap01(u) * fx;
  const y = wrap01(v) * fy;
  const ix = x | 0;
  const iy = y | 0;
  const ix1 = ix + 1 >= fx ? 0 : ix + 1;
  const iy1 = iy + 1 >= fy ? 0 : iy + 1;
  const tx = x - ix;
  const ty = y - iy;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const r0 = iy * fx;
  const r1 = iy1 * fx;
  const v00 = grid[r0 + ix];
  const v10 = grid[r0 + ix1];
  const v01 = grid[r1 + ix];
  const v11 = grid[r1 + ix1];
  const a = v00 + (v10 - v00) * sx;
  const b = v01 + (v11 - v01) * sx;
  return a + (b - a) * sy;
}

function createFastFbm(baseFx, baseFy, octaves, seed) {
  const layers = [];
  let fx = baseFx;
  let fy = baseFy;
  for (let i = 0; i < octaves; i++) {
    layers.push(createPeriodicLattice(fx, fy, seed + i * 197 + 13));
    fx *= 2;
    fy *= 2;
  }
  return function evalFbm(u, v) {
    let sum = 0;
    let amp = 0.5;
    let norm = 0;
    for (let i = 0; i < layers.length; i++) {
      sum += sampleLattice(layers[i], u, v) * amp;
      norm += amp;
      amp *= 0.5;
    }
    return sum / norm;
  };
}

function createFastBillowFbm(baseFx, baseFy, octaves, seed) {
  const layers = [];
  let fx = baseFx;
  let fy = baseFy;
  for (let i = 0; i < octaves; i++) {
    layers.push(createPeriodicLattice(fx, fy, seed + i * 251 + 29));
    fx *= 2;
    fy *= 2;
  }
  return function evalBillow(u, v) {
    let sum = 0;
    let amp = 0.5;
    let norm = 0;
    for (let i = 0; i < layers.length; i++) {
      const n = sampleLattice(layers[i], u, v);
      const b = 1.0 - Math.abs(n * 2.0 - 1.0);
      sum += b * b * amp;
      norm += amp;
      amp *= 0.5;
    }
    return sum / norm;
  };
}

/**
 * Fast precomputed periodic Worley cell table returning { f1, f2, id } without allocations.
 */
function createFastWorley(cellsX, cellsY, seed, jitter = 0.82) {
  const total = cellsX * cellsY;
  const oxArr = new Float32Array(total);
  const oyArr = new Float32Array(total);
  const idArr = new Float32Array(total);
  const rand = mulberry32(seed);
  const pad = (1 - jitter) * 0.5;

  for (let i = 0; i < total; i++) {
    oxArr[i] = pad + rand() * jitter;
    oyArr[i] = pad + rand() * jitter;
    idArr[i] = rand();
  }

  let outF1 = 0;
  let outF2 = 0;
  let outId = 0;

  return {
    sample(u, v) {
      const x = wrap01(u) * cellsX;
      const y = wrap01(v) * cellsY;
      const ix = x | 0;
      const iy = y | 0;
      let f1 = 1e9;
      let f2 = 1e9;
      let id = 0;

      for (let dy = -1; dy <= 1; dy++) {
        const cy = iy + dy;
        let wy = cy;
        if (cy < 0) wy += cellsY;
        else if (cy >= cellsY) wy -= cellsY;
        const row = wy * cellsX;

        for (let dx = -1; dx <= 1; dx++) {
          const cx = ix + dx;
          let wx = cx;
          if (cx < 0) wx += cellsX;
          else if (cx >= cellsX) wx -= cellsX;
          const idx = row + wx;

          const px = cx + oxArr[idx] - x;
          const py = cy + oyArr[idx] - y;
          const d2 = px * px + py * py;
          if (d2 < f1) {
            f2 = f1;
            f1 = d2;
            id = idArr[idx];
          } else if (d2 < f2) {
            f2 = d2;
          }
        }
      }
      outF1 = Math.sqrt(f1);
      outF2 = Math.sqrt(f2);
      outId = id;
    },
    get f1() { return outF1; },
    get f2() { return outF2; },
    get edge() { return outF2 - outF1; },
    get id() { return outId; }
  };
}

function configureTexture(THREE, canvas, options = {}) {
  const {
    srgb = false,
    repeat = false,
    repeatX = 1,
    repeatY = 1,
    anisotropy = 4,
    generateMipmaps = true
  } = options;

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  if (repeat) {
    tex.repeat.set(repeatX, repeatY);
  }
  tex.generateMipmaps = generateMipmaps;
  tex.minFilter = generateMipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Museum-grade paired player aircraft skin:
 * - playerJetMap (1024x1024 sRGB): satin pearl-white & brushed light-grey aerospace hull plating,
 *   fine panel seams, flush fastener/rivet rows, access hatches, subtle directional weathering,
 *   and tasteful maintenance stencils — clean neutral mid-canvas so gold/crimson wing materials tint cleanly!
 * - playerJetBump (1024x1024 linear): crisp recessed seams, rivets, louvers, and hatch bevels.
 * - playerJetRoughness (512x512 linear): matte/satin/gloss panel contrast.
 */
function buildPlayerJetTextures(THREE) {
  const size = 1024;
  const rSize = 512;
  const rand = mulberry32(42091);

  const colorCanvas = makeCanvas(size, size);
  const cCtx = colorCanvas.getContext('2d');

  const bumpCanvas = makeCanvas(size, size);
  const bCtx = bumpCanvas.getContext('2d');

  const roughCanvas = makeCanvas(rSize, rSize);
  const rCtx = roughCanvas.getContext('2d');

  // Satin pearl-white aerospace base
  cCtx.fillStyle = '#eff2f6';
  cCtx.fillRect(0, 0, size, size);

  const baseGrad = cCtx.createLinearGradient(0, 0, 0, size);
  baseGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.25)');
  baseGrad.addColorStop(0.55, 'rgba(225, 232, 240, 0.0)');
  baseGrad.addColorStop(1.0, 'rgba(138, 152, 170, 0.14)');
  cCtx.fillStyle = baseGrad;
  cCtx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  // Baseline satin clearcoat paint roughness (~0.30..0.36)
  rCtx.fillStyle = '#565656';
  rCtx.fillRect(0, 0, rSize, rSize);

  const xSplits = [0, 92, 198, 316, 424, 512, 608, 720, 838, 934, 1024];
  const ySplits = [0, 88, 196, 304, 412, 512, 622, 736, 844, 936, 1024];

  // Subtle aerospace panel-to-panel tonal, height, and roughness variation
  for (let yi = 0; yi < ySplits.length - 1; yi++) {
    for (let xi = 0; xi < xSplits.length - 1; xi++) {
      const x = xSplits[xi];
      const y = ySplits[yi];
      const w = xSplits[xi + 1] - x;
      const h = ySplits[yi + 1] - y;

      const isAccentPlate =
        (yi === 2 && (xi === 2 || xi === 7)) ||
        (yi === 5 && (xi === 1 || xi === 8)) ||
        (yi === 6 && xi === 4) ||
        (yi === 4 && (xi === 3 || xi === 6));

      if (isAccentPlate) {
        // Brushed light titanium-grey composite service panel
        const lum = clampByte(206 + (rand() - 0.5) * 14);
        cCtx.fillStyle = `rgb(${lum - 3}, ${lum}, ${lum + 6})`;
        cCtx.fillRect(x + 1, y + 1, w - 2, h - 2);
        const rVal = clampByte(112 + (rand() - 0.5) * 24);
        rCtx.fillStyle = `rgb(${rVal}, ${rVal}, ${rVal})`;
        rCtx.fillRect(x / 2 + 1, y / 2 + 1, w / 2 - 2, h / 2 - 2);
      } else {
        const lum = clampByte(241 + (rand() - 0.5) * 14);
        cCtx.fillStyle = `rgb(${lum - 2}, ${lum}, ${lum + 3})`;
        cCtx.fillRect(x + 1, y + 1, w - 2, h - 2);
        const rVal = clampByte(72 + (rand() - 0.5) * 34);
        rCtx.fillStyle = `rgb(${rVal}, ${rVal}, ${rVal})`;
        rCtx.fillRect(x / 2 + 1, y / 2 + 1, w / 2 - 2, h / 2 - 2);
      }

      const bVal = clampByte(128 + (rand() - 0.5) * 12);
      bCtx.fillStyle = `rgb(${bVal}, ${bVal}, ${bVal})`;
      bCtx.fillRect(x + 2, y + 2, w - 4, h - 4);
    }
  }

  // Fine brushed directional aluminum / airflow grain
  for (let i = 0; i < 2200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 18 + rand() * 88;
    const alpha = 0.012 + rand() * 0.022;
    cCtx.fillStyle = rand() > 0.45 ? `rgba(255,255,255,${alpha})` : `rgba(48,60,76,${alpha})`;
    cCtx.fillRect(x, y, 1, len);
  }

  // Subtle top titanium anti-glare edge strip (y = 0..42, v > 0.95)
  cCtx.fillStyle = '#252e3a';
  cCtx.fillRect(0, 0, size, 32);
  cCtx.fillStyle = '#4a5666';
  cCtx.fillRect(0, 32, size, 12);
  rCtx.fillStyle = '#c8c8c8';
  rCtx.fillRect(0, 0, rSize, 22);

  // Subtle directional grime/oil weathering trailing behind panel joints
  for (let yi = 1; yi < ySplits.length - 1; yi++) {
    const py = ySplits[yi];
    for (let k = 0; k < 28; k++) {
      const px = rand() * size;
      const pw = 3 + rand() * 14;
      const ph = 18 + rand() * 68;
      const g = cCtx.createLinearGradient(0, py, 0, py + ph);
      g.addColorStop(0.0, `rgba(44, 52, 64, ${0.045 + rand() * 0.055})`);
      g.addColorStop(1.0, 'rgba(44, 52, 64, 0.0)');
      cCtx.fillStyle = g;
      cCtx.fillRect(px, py + 1, pw, ph);
    }
  }

  // Delicate diagonal wing-spar sub-panel lines
  cCtx.strokeStyle = 'rgba(52, 64, 80, 0.22)';
  cCtx.lineWidth = 1.2;
  bCtx.strokeStyle = '#5c5c5c';
  bCtx.lineWidth = 1.6;
  for (let d = -256; d < size + 256; d += 256) {
    cCtx.beginPath();
    cCtx.moveTo(d, 220);
    cCtx.lineTo(d + 180, 740);
    cCtx.stroke();
    bCtx.beginPath();
    bCtx.moveTo(d, 220);
    bCtx.lineTo(d + 180, 740);
    bCtx.stroke();
  }

  // Subtle aft nozzle thermal soot & titanium heat tint (bottom edge y = 900..1024)
  const sootGrad = cCtx.createLinearGradient(0, size - 128, 0, size);
  sootGrad.addColorStop(0.0, 'rgba(40, 44, 52, 0.0)');
  sootGrad.addColorStop(0.55, 'rgba(62, 56, 52, 0.14)');
  sootGrad.addColorStop(1.0, 'rgba(26, 28, 34, 0.34)');
  cCtx.fillStyle = sootGrad;
  cCtx.fillRect(0, size - 128, size, 128);

  const sootR = rCtx.createLinearGradient(0, rSize - 64, 0, rSize);
  sootR.addColorStop(0.0, 'rgba(180, 180, 180, 0.0)');
  sootR.addColorStop(1.0, 'rgba(215, 215, 215, 0.45)');
  rCtx.fillStyle = sootR;
  rCtx.fillRect(0, rSize - 64, rSize, 64);

  // Fine recessed major panel seams across all 3 maps
  cCtx.strokeStyle = 'rgba(34, 46, 62, 0.56)';
  cCtx.lineWidth = 1.9;
  bCtx.strokeStyle = '#2d2d2d';
  bCtx.lineWidth = 2.8;
  rCtx.strokeStyle = '#aeaeae';
  rCtx.lineWidth = 1.25;

  for (const x of xSplits) {
    cCtx.beginPath();
    cCtx.moveTo(x, 0);
    cCtx.lineTo(x, size);
    cCtx.stroke();
    bCtx.beginPath();
    bCtx.moveTo(x, 0);
    bCtx.lineTo(x, size);
    bCtx.stroke();
    rCtx.beginPath();
    rCtx.moveTo(x / 2, 0);
    rCtx.lineTo(x / 2, rSize);
    rCtx.stroke();
  }
  for (const y of ySplits) {
    cCtx.beginPath();
    cCtx.moveTo(0, y);
    cCtx.lineTo(size, y);
    cCtx.stroke();
    bCtx.beginPath();
    bCtx.moveTo(0, y);
    bCtx.lineTo(size, y);
    bCtx.stroke();
    rCtx.beginPath();
    rCtx.moveTo(0, y / 2);
    rCtx.lineTo(rSize, y / 2);
    rCtx.stroke();
  }

  // Subtle top-left bevel highlight beside major seams for crisp sunlit relief
  cCtx.strokeStyle = 'rgba(255, 255, 255, 0.36)';
  cCtx.lineWidth = 1.0;
  for (let i = 1; i < ySplits.length - 1; i++) {
    const y = ySplits[i] + 2;
    cCtx.beginPath();
    cCtx.moveTo(0, y);
    cCtx.lineTo(size, y);
    cCtx.stroke();
  }

  // Double flush rivet / fastener rows along every seam
  const drawRivet = (rx, ry) => {
    cCtx.fillStyle = 'rgba(38, 48, 62, 0.44)';
    cCtx.fillRect(rx - 1, ry - 1, 2.1, 2.1);
    bCtx.fillStyle = '#383838';
    bCtx.fillRect(rx - 1.3, ry - 1.3, 2.6, 2.6);
    bCtx.fillStyle = '#b4b4b4';
    bCtx.fillRect(rx - 0.6, ry + 1.0, 1.4, 0.9);
  };

  for (let i = 1; i < xSplits.length - 1; i++) {
    const x = xSplits[i];
    for (let y = 20; y < size - 18; y += 22) {
      drawRivet(x - 6, y);
      drawRivet(x + 6, y);
    }
  }
  for (let i = 1; i < ySplits.length - 1; i++) {
    const y = ySplits[i];
    for (let x = 20; x < size - 18; x += 22) {
      drawRivet(x, y - 6);
      drawRivet(x, y + 6);
    }
  }

  // Sculpted avionics access hatches, fasteners, and tiny stencil placards
  const hatches = [
    [118, 224, 60, 52, 'AVIONICS'],
    [628, 224, 72, 52, 'HYD'],
    [224, 434, 68, 54, 'NO STEP'],
    [742, 434, 66, 54, 'FUEL'],
    [340, 540, 58, 46, 'ACCESS'],
    [632, 646, 62, 44, 'AUX'],
    [122, 650, 54, 42, 'TEST']
  ];
  cCtx.font = 'bold 9px monospace';
  cCtx.textBaseline = 'middle';
  for (const [hx, hy, hw, hh, label] of hatches) {
    // Subtle inner shaded door fill
    cCtx.fillStyle = 'rgba(205, 214, 226, 0.35)';
    cCtx.fillRect(hx, hy, hw, hh);
    cCtx.strokeStyle = 'rgba(34, 46, 62, 0.62)';
    cCtx.lineWidth = 1.6;
    cCtx.strokeRect(hx, hy, hw, hh);
    bCtx.strokeStyle = '#323232';
    bCtx.lineWidth = 2.2;
    bCtx.strokeRect(hx, hy, hw, hh);

    // Corner Dzuz fasteners
    drawRivet(hx + 5, hy + 5);
    drawRivet(hx + hw - 5, hy + 5);
    drawRivet(hx + 5, hy + hh - 5);
    drawRivet(hx + hw - 5, hy + hh - 5);

    // Tiny micro stencil stripe & text
    cCtx.fillStyle = 'rgba(208, 46, 40, 0.72)';
    cCtx.fillRect(hx + 8, hy + hh - 11, 14, 3);
    cCtx.fillStyle = 'rgba(42, 54, 68, 0.66)';
    cCtx.fillText(label, hx + 8, hy + 14);
  }

  // Louvered cooling vents (crisp tactile bump ridges)
  const drawLouverVent = (vx, vy, vw, vh, slits) => {
    cCtx.fillStyle = '#394554';
    cCtx.fillRect(vx, vy, vw, vh);
    bCtx.fillStyle = '#262626';
    bCtx.fillRect(vx, vy, vw, vh);
    rCtx.fillStyle = '#c4c4c4';
    rCtx.fillRect(vx / 2, vy / 2, vw / 2, vh / 2);
    const step = vh / slits;
    for (let s = 0; s < slits; s++) {
      const sy = vy + s * step + 1;
      cCtx.fillStyle = '#8b99aa';
      cCtx.fillRect(vx + 2, sy, vw - 4, Math.max(1.5, step * 0.42));
      bCtx.fillStyle = '#d4d4d4';
      bCtx.fillRect(vx + 2, sy, vw - 4, Math.max(1.5, step * 0.42));
    }
  };
  drawLouverVent(444, 534, 46, 44, 6);
  drawLouverVent(536, 534, 46, 44, 6);
  drawLouverVent(444, 756, 52, 34, 5);
  drawLouverVent(530, 756, 52, 34, 5);

  // Fine dashed maintenance walkline / trim ticks along lower mid-body
  cCtx.fillStyle = 'rgba(56, 68, 84, 0.36)';
  for (let x = 24; x < size - 24; x += 28) {
    cCtx.fillRect(x, 620, 14, 2.5);
  }

  // Recessed circular static ports & flush flush-fuel cap rings
  const ports = [
    [256, 356, 10],
    [768, 356, 10],
    [512, 462, 13]
  ];
  for (const [px, py, rad] of ports) {
    cCtx.strokeStyle = 'rgba(38, 50, 64, 0.65)';
    cCtx.lineWidth = 1.6;
    cCtx.beginPath();
    cCtx.arc(px, py, rad, 0, Math.PI * 2);
    cCtx.stroke();
    cCtx.fillStyle = '#c4ceda';
    cCtx.beginPath();
    cCtx.arc(px, py, rad - 2, 0, Math.PI * 2);
    cCtx.fill();
    bCtx.strokeStyle = '#303030';
    bCtx.lineWidth = 2.0;
    bCtx.beginPath();
    bCtx.arc(px, py, rad, 0, Math.PI * 2);
    bCtx.stroke();
  }

  const playerJetMap = configureTexture(THREE, colorCanvas, { srgb: true, repeat: false, anisotropy: 8 });
  const playerJetBump = configureTexture(THREE, bumpCanvas, { srgb: false, repeat: false, anisotropy: 8 });
  const playerJetRoughness = configureTexture(THREE, roughCanvas, { srgb: false, repeat: false, anisotropy: 4 });

  return {
    playerJetMap,
    playerJetBump,
    playerJetRoughness,
    aircraftMap: playerJetMap,
    aircraftBump: playerJetBump,
    aircraftRoughness: playerJetRoughness
  };
}

/**
 * High-craft craggy coastal cliff PBR textures (1024x1024 repeat sRGB + 1024x1024 linear bump + 512x512 roughness).
 * Multi-scale domain-warped angular strata breaks, deep vertical basalt/limestone clefts,
 * mineral seepage streaks, subtle mossy/lichen specks, tactile grit, zero flat stripes!
 */
function buildStylizedCliffTextures(THREE) {
  const size = 1024;
  const rSize = 512;

  const warpX = createFastFbm(4, 4, 3, 103);
  const warpY = createFastFbm(4, 4, 3, 211);
  const macroFbm = createFastFbm(4, 4, 4, 307);
  const midBillow = createFastBillowFbm(8, 8, 4, 419);
  const fineGrit = createFastFbm(32, 32, 3, 521);
  const streakFbm = createFastFbm(16, 2, 3, 631);
  const lichenFbm = createFastFbm(12, 12, 3, 739);

  // High-aspect vertical cleft cracks + angular chipped fracture plates
  const cleftMajor = createFastWorley(12, 4, 823, 0.84);
  const cleftMinor = createFastWorley(24, 8, 941, 0.88);
  const blockPlates = createFastWorley(8, 8, 1051, 0.78);
  const chipPlates = createFastWorley(20, 14, 1187, 0.84);

  const heights = new Float32Array(size * size);
  const clefts = new Float32Array(size * size);
  const blockIds = new Float32Array(size * size);
  const streaks = new Float32Array(size * size);
  const lichens = new Float32Array(size * size);
  const grits = new Float32Array(size * size);

  const TAU = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const rowOff = y * size;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      // Strong domain warp breaks up any straight bedding line or repeating grid
      const wx = warpX(u, v) - 0.5;
      const wy = warpY(u, v) - 0.5;
      const wu = ((u + wx * 0.14) % 1 + 1) % 1;
      const wv = ((v + wy * 0.11) % 1 + 1) % 1;

      const macro = macroFbm(wu, wv);
      const billow = midBillow(wu, wv);
      const grit = fineGrit(u, v);

      // Broken asymmetric geological strata shelves (terraced steps, never smooth sine stripes!)
      const blockWarp = (blockPlates.sample(wu, wv), blockPlates.id);
      const stepPhase = wv * 5.0 + (blockWarp - 0.5) * 0.45 + wx * 1.1;
      const frac = stepPhase - Math.floor(stepPhase);
      // Asymmetric fractured rock lip: crisp vertical break + angled talus ramp
      const shelf = frac < 0.22 ? frac / 0.22 : 1.0 - (frac - 0.22) / 0.78;
      const stepPhase2 = wv * 11.0 + (macro - 0.5) * 0.65;
      const frac2 = stepPhase2 - Math.floor(stepPhase2);
      const shelf2 = frac2 < 0.18 ? frac2 / 0.18 : 1.0 - (frac2 - 0.18) / 0.82;

      // Deep vertical erosional clefts & columnar cracks
      cleftMajor.sample(wu, ((v + wy * 0.06) % 1 + 1) % 1);
      const cmEdge = cleftMajor.edge;
      const cmCrack = clamp01(1.0 - cmEdge / 0.11);
      const cmSharp = cmCrack * cmCrack * (1.2 - 0.2 * billow);

      cleftMinor.sample(((u + wx * 0.08) % 1 + 1) % 1, wv);
      const cnEdge = cleftMinor.edge;
      const cnCrack = clamp01(1.0 - cnEdge / 0.095);
      const cnSharp = cnCrack * cnCrack;

      // Angular chipped rock facets
      chipPlates.sample(wu, wv);
      const chipRidge = clamp01(chipPlates.edge / 0.16);
      const blockFacet = clamp01(blockPlates.edge / 0.18);

      const crackMask = clamp01(cmSharp * 0.78 + cnSharp * 0.36 + (1.0 - chipRidge) * 0.10);

      // Combined multi-scale craggy rock heightfield [0..1] (lower micro-grit to prevent close-up pixel speckle)
      let h =
        0.48 +
        (shelf - 0.5) * 0.22 +
        (shelf2 - 0.5) * 0.10 +
        (macro - 0.5) * 0.28 +
        (billow - 0.5) * 0.22 +
        (blockPlates.id - 0.5) * 0.12 +
        (chipPlates.id - 0.5) * 0.06 +
        (blockFacet - 0.5) * 0.07 +
        (grit - 0.5) * 0.05 -
        crackMask * 0.38 +
        Math.sin((wu * 3.0 + wv * 0.5) * TAU) * 0.03;

      const idx = rowOff + x;
      heights[idx] = clamp01(h);
      clefts[idx] = crackMask;
      blockIds[idx] = blockPlates.id * 0.65 + chipPlates.id * 0.35;
      streaks[idx] = streakFbm(wu, ((v * 0.5 + wy * 0.1) % 1 + 1) % 1);
      lichens[idx] = lichenFbm(u, v);
      grits[idx] = grit;
    }
  }

  // Seamless 3x3 Gaussian blur pass removes 1-2px aliasing spikes while keeping bold crags & clefts crisp
  const smoothH = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) & (size - 1);
    const yp = (y + 1) & (size - 1);
    const rowOff = y * size;
    const rowM = ym * size;
    const rowP = yp * size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) & (size - 1);
      const xp = (x + 1) & (size - 1);
      smoothH[rowOff + x] = (
        heights[rowOff + x] * 4.0 +
        (heights[rowOff + xm] + heights[rowOff + xp] + heights[rowM + x] + heights[rowP + x]) * 2.0 +
        heights[rowM + xm] + heights[rowM + xp] + heights[rowP + xm] + heights[rowP + xp]
      ) * 0.0625;
    }
  }

  const colorCanvas = makeCanvas(size, size);
  const cCtx = colorCanvas.getContext('2d');
  const cImg = cCtx.createImageData(size, size);

  const bumpCanvas = makeCanvas(size, size);
  const bCtx = bumpCanvas.getContext('2d');
  const bImg = bCtx.createImageData(size, size);

  const cd = cImg.data;
  const bd = bImg.data;

  // Bake crisp self-occluded height-gradient relief & mineral variation into neutral-high limestone/basalt albedo
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) & (size - 1);
    const yp = (y + 1) & (size - 1);
    const ym2 = (y - 4 + size) & (size - 1);
    const yp2 = (y + 4) & (size - 1);
    const rowOff = y * size;
    const rowM = ym * size;
    const rowP = yp * size;
    const rowM2 = ym2 * size;
    const rowP2 = yp2 * size;

    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) & (size - 1);
      const xp = (x + 1) & (size - 1);
      const xm2 = (x - 4 + size) & (size - 1);
      const xp2 = (x + 4) & (size - 1);

      const idx = rowOff + x;
      const h = smoothH[idx];
      const crack = clefts[idx];
      const bid = blockIds[idx];
      const streak = streaks[idx];
      const lichen = lichens[idx];
      const grit = grits[idx];

      // Broad smoothed height derivatives for clean carved rock planes without pixel speckle
      const dhx = (smoothH[rowOff + xp] - smoothH[rowOff + xm]) * 1.1 + (smoothH[rowOff + xp2] - smoothH[rowOff + xm2]) * 0.75;
      const dhy = (smoothH[rowP + x] - smoothH[rowM + x]) * 1.1 + (smoothH[rowP2 + x] - smoothH[rowM2 + x]) * 0.75;

      // Top-right raking sunlight highlight on craggy stone facets
      const lit = clamp01(0.58 + (dhx * 1.65 - dhy * 1.9) * 0.92);
      // Softened natural AO inside vertical clefts & undercut ledges
      const ao = clamp01(1.0 - crack * 0.50 - Math.max(0, 0.36 - h) * 0.24);

      // Cool slate shadow crevice -> sunlit neutral-warm limestone mid -> crisp pale ridge highlight
      const tone = clamp01(0.20 + h * 0.42 + lit * 0.42 + (grit - 0.5) * 0.06) * ao;

      let r, g, b;
      if (tone < 0.40) {
        const t = tone / 0.40;
        r = 78 + (194 - 78) * t;
        g = 84 + (188 - 84) * t;
        b = 98 + (180 - 98) * t;
      } else {
        const t = (tone - 0.40) / 0.60;
        r = 194 + (248 - 194) * t;
        g = 188 + (242 - 188) * t;
        b = 180 + (232 - 180) * t;
      }

      // Gentle per-block warm/cool rock diversity (reduced 26 -> 10 to prevent speckle)
      const rockVar = (bid - 0.5) * 10;
      r += rockVar * 0.85;
      g += rockVar * 0.35;
      b -= rockVar * 0.45;

      // Subtle vertical iron/ochre mineral staining seeping from cracks
      const stain = clamp01((streak - 0.55) * 2.2) * (0.28 + crack * 0.68);
      r = r * (1 - stain * 0.18) + 132 * stain * 0.18;
      g = g * (1 - stain * 0.22) + 102 * stain * 0.22;
      b = b * (1 - stain * 0.28) + 74 * stain * 0.28;

      // Subtle dark-olive coastal lichen & moss flecks tucked on upward ledges (dhy > 0)
      const ledgeMask = clamp01((dhy - 0.03) * 6.0) * clamp01((lichen - 0.56) * 3.4);
      if (ledgeMask > 0.01) {
        const m = ledgeMask * 0.42;
        r = r * (1 - m) + 86 * m;
        g = g * (1 - m) + 114 * m;
        b = b * (1 - m) + 64 * m;
      }

      // Gentle micro-grit mineral texture (reduced 26 -> 10 so close cliffs never speckle)
      const micro = (grit - 0.5) * 10;
      const p4 = idx * 4;
      cd[p4] = clampByte(r + micro);
      cd[p4 + 1] = clampByte(g + micro);
      cd[p4 + 2] = clampByte(b + micro);
      cd[p4 + 3] = 255;

      // Smooth carved bump map across balanced range for artifact-free dFdx/dFdy derivatives
      const bh = clampByte((h - 0.12) / 0.76 * 255);
      bd[p4] = bh;
      bd[p4 + 1] = bh;
      bd[p4 + 2] = bh;
      bd[p4 + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  // Paired roughness map (512x512 linear): dusty chalky ridges high roughness, sheared quartz/damp clefts slightly lower
  const roughCanvas = makeCanvas(rSize, rSize);
  const rCtx = roughCanvas.getContext('2d');
  const rImg = rCtx.createImageData(rSize, rSize);
  const rd = rImg.data;
  for (let y = 0; y < rSize; y++) {
    const sy = y * 2;
    for (let x = 0; x < rSize; x++) {
      const idx = sy * size + x * 2;
      const h = heights[idx];
      const crack = clefts[idx];
      const grit = grits[idx];
      const rough = clamp01(0.72 + (grit - 0.5) * 0.22 + (h - 0.5) * 0.16 - crack * 0.24);
      const rv = clampByte(rough * 255);
      const p4 = (y * rSize + x) * 4;
      rd[p4] = rv;
      rd[p4 + 1] = rv;
      rd[p4 + 2] = rv;
      rd[p4 + 3] = 255;
    }
  }
  rCtx.putImageData(rImg, 0, 0);

  const stylizedCliffMap = configureTexture(THREE, colorCanvas, { srgb: true, repeat: true, anisotropy: 8 });
  const stylizedCliffBump = configureTexture(THREE, bumpCanvas, { srgb: false, repeat: true, anisotropy: 8 });
  const stylizedCliffRoughness = configureTexture(THREE, roughCanvas, { srgb: false, repeat: true, anisotropy: 4 });

  return {
    stylizedCliffMap,
    stylizedCliffBump,
    stylizedCliffRoughness,
    wallMap: stylizedCliffMap,
    wallBump: stylizedCliffBump,
    wallRoughness: stylizedCliffRoughness,
    rockMap: stylizedCliffMap,
    rockBump: stylizedCliffBump,
    rockRoughness: stylizedCliffRoughness
  };
}

/**
 * Rich layered botanical tropical leaf spray / coastal shrub cluster (256x256 sRGB alpha cutout)
 * for lush cliff rims, ledges, and overhanging tropical vines.
 */
function buildFoliageClusterMap(THREE) {
  const size = 256;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const rand = mulberry32(55109);

  ctx.clearRect(0, 0, size, size);

  const cx = size * 0.5;
  const cy = size * 0.60;

  // Subtle dark woody interior twigs anchoring the botanical spray
  ctx.strokeStyle = '#3b2e22';
  ctx.lineWidth = 4.2;
  ctx.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    const ang = -Math.PI * 0.92 + (i / 5) * Math.PI * 0.84 + (rand() - 0.5) * 0.16;
    const len = 38 + rand() * 34;
    ctx.beginPath();
    ctx.moveTo(cx + (rand() - 0.5) * 14, cy + 28);
    ctx.quadraticCurveTo(
      cx + Math.cos(ang) * len * 0.5,
      cy + Math.sin(ang) * len * 0.4,
      cx + Math.cos(ang) * len,
      cy + Math.sin(ang) * len
    );
    ctx.stroke();
  }

  // Paint back-to-front layers: deep shadowed interior foliage -> mid emerald -> sunlit upper olive-green tips
  const drawLeaf = (ox, oy, ang, len, wid, layer) => {
    ctx.save();
    ctx.translate(ox, oy);
    ctx.rotate(ang);

    const g = ctx.createLinearGradient(0, 0, len, 0);
    if (layer === 0) {
      g.addColorStop(0.0, '#163d1b');
      g.addColorStop(0.6, '#1f5424');
      g.addColorStop(1.0, '#2a6a2b');
    } else if (layer === 1) {
      g.addColorStop(0.0, '#1e5023');
      g.addColorStop(0.55, '#2d702c');
      g.addColorStop(1.0, '#448832');
    } else {
      g.addColorStop(0.0, '#2d6d2b');
      g.addColorStop(0.55, '#468a30');
      g.addColorStop(1.0, '#629e35');
    }

    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(len * 0.25, -wid, len * 0.72, -wid * 0.72, len, 0);
    ctx.bezierCurveTo(len * 0.72, wid * 0.72, len * 0.25, wid, 0, 0);
    ctx.closePath();
    ctx.fill();

    // Subtle midrib vein
    ctx.strokeStyle = layer === 2 ? 'rgba(148, 198, 92, 0.42)' : 'rgba(72, 134, 62, 0.34)';
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.moveTo(2, 0);
    ctx.lineTo(len * 0.88, 0);
    ctx.stroke();
    ctx.restore();
  };

  for (let layer = 0; layer < 3; layer++) {
    const count = layer === 0 ? 34 : layer === 1 ? 30 : 24;
    for (let i = 0; i < count; i++) {
      const ang = -Math.PI * 1.05 + rand() * Math.PI * 1.15;
      const dist = (layer === 0 ? 12 : layer === 1 ? 22 : 30) + rand() * (layer === 2 ? 42 : 38);
      const ox = cx + Math.cos(ang) * dist * 0.65 + (rand() - 0.5) * 34;
      const oy = cy + Math.sin(ang) * dist * 0.58 + (layer === 2 ? -14 : 6) + (rand() - 0.5) * 20;
      // Keep leaves comfortably inside canvas borders to prevent hard square clipping
      const clampedX = Math.max(38, Math.min(size - 38, ox));
      const clampedY = Math.max(38, Math.min(size - 28, oy));
      const leafAng = Math.atan2(clampedY - (cy + 30), clampedX - cx) + (rand() - 0.5) * 0.65;
      const len = (24 + rand() * 24) * (layer === 0 ? 1.05 : layer === 2 ? 0.82 : 0.94);
      const wid = (8 + rand() * 6) * (layer === 2 ? 0.85 : 1.0);
      drawLeaf(clampedX, clampedY, leafAng, len, wid, layer);
    }
  }

  return configureTexture(THREE, canvas, {
    srgb: true,
    repeat: false,
    anisotropy: 4
  });
}

/**
 * Razor-crisp feathered tropical palm frond cutout texture (256x128 sRGB + alpha).
 * Natural deep olive-emerald stem fading to warm sunlit tropical leaf tips (never neon!).
 */
function buildPalmFrondMap(THREE) {
  const w = 256;
  const h = 128;
  const canvas = makeCanvas(w, h);
  const ctx = canvas.getContext('2d');
  const rand = mulberry32(31415);

  ctx.clearRect(0, 0, w, h);

  const midY = (t) => h * 0.52 - Math.sin(t * Math.PI) * 5.0;

  const pairs = 26;
  for (let i = 0; i < pairs; i++) {
    const t = 0.04 + (i / (pairs - 1)) * 0.91;
    const bx = t * (w - 8);
    const by = midY(t);
    const env = Math.pow(Math.sin(t * Math.PI), 0.72);
    const lenBase = (15 + 45 * env) * (0.9 + rand() * 0.2);

    for (const side of [-1, 1]) {
      const len = lenBase * (0.92 + rand() * 0.16);
      const sweepX = bx + len * (0.52 + t * 0.44);
      const tipY = by + side * len * (0.86 - t * 0.22);
      const ctrlX = bx + len * 0.25;
      const ctrlY = by + side * len * 0.56;
      const width = (3.1 + 2.9 * env) * (1 - t * 0.24);

      const leafGrad = ctx.createLinearGradient(bx, by, sweepX, tipY);
      const litBoost = t * 0.52 + rand() * 0.24;
      if (litBoost > 0.52) {
        leafGrad.addColorStop(0.0, '#225926');
        leafGrad.addColorStop(0.55, '#3b7b2b');
        leafGrad.addColorStop(1.0, '#629c34');
      } else {
        leafGrad.addColorStop(0.0, '#184420');
        leafGrad.addColorStop(0.52, '#286428');
        leafGrad.addColorStop(1.0, '#4c882d');
      }

      ctx.fillStyle = leafGrad;
      ctx.beginPath();
      ctx.moveTo(bx - width * 0.35, by);
      ctx.quadraticCurveTo(ctrlX - width * 0.45, ctrlY, sweepX, tipY);
      ctx.quadraticCurveTo(ctrlX + width * 0.62, ctrlY - side * width * 0.28, bx + width * 0.72, by);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = 'rgba(150, 198, 92, 0.34)';
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.quadraticCurveTo(ctrlX, ctrlY, sweepX, tipY);
      ctx.stroke();
    }
  }

  const stemGrad = ctx.createLinearGradient(0, h / 2, w, h / 2);
  stemGrad.addColorStop(0.0, '#3e5e22');
  stemGrad.addColorStop(0.55, '#5b8229');
  stemGrad.addColorStop(1.0, '#789c32');
  ctx.strokeStyle = stemGrad;
  ctx.lineWidth = 4.8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(2, midY(0));
  for (let s = 1; s <= 16; s++) {
    const t = s / 16;
    ctx.lineTo(t * (w - 4), midY(t));
  }
  ctx.stroke();

  return configureTexture(THREE, canvas, {
    srgb: true,
    repeat: false,
    anisotropy: 4
  });
}

/**
 * Photographic volumetric cumulus cloud bank (1024x512 RGBA sRGB).
 * Multi-octave domain-warped billow-fBm density puffing + 4-step directional
 * Beer-Powder sun scattering from upper-right! Zero cartoon circles, zero flat top edges.
 */
function buildCloudBankTexture(THREE, seed = 4109, tallCenter = true) {
  const w = 1024;
  const h = 512;
  const canvas = makeCanvas(w, h);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(w, h);
  const d = img.data;

  const warpU = createFastFbm(4, 3, 3, seed + 17);
  const warpV = createFastFbm(4, 3, 3, seed + 73);
  const coreFbm = createFastFbm(5, 4, 4, seed + 139);
  const billow = createFastBillowFbm(7, 5, 4, seed + 257);
  const detailFbm = createFastFbm(16, 8, 3, seed + 349);
  const wispBreak = createFastFbm(5, 3, 2, seed + 419);

  // Wide flat-based trade-wind cumulus decks + irregular bumpy cauliflower turret tops (firmly overlapping, zero gaps or ovals!)
  const peaks = tallCenter
    ? [
        // Broad undulating condensation-base deck
        { u: 0.23, v: 0.73, rw: 0.18, rh: 0.11, amp: 0.90, flatBase: true },
        { u: 0.44, v: 0.72, rw: 0.27, rh: 0.12, amp: 1.00, flatBase: true },
        { u: 0.67, v: 0.73, rw: 0.23, rh: 0.11, amp: 0.94, flatBase: true },
        { u: 0.80, v: 0.75, rw: 0.16, rh: 0.095, amp: 0.74, flatBase: true },
        // Irregular bumpy cauliflower turrets seated directly inside the wide deck
        { u: 0.27, v: 0.65, rw: 0.13, rh: 0.12, amp: 0.82, flatBase: false },
        { u: 0.39, v: 0.56, rw: 0.16, rh: 0.14, amp: 0.96, flatBase: false },
        { u: 0.49, v: 0.51, rw: 0.14, rh: 0.13, amp: 0.92, flatBase: false },
        { u: 0.59, v: 0.60, rw: 0.15, rh: 0.13, amp: 0.88, flatBase: false },
        { u: 0.69, v: 0.58, rw: 0.16, rh: 0.135, amp: 0.90, flatBase: false },
        { u: 0.77, v: 0.66, rw: 0.12, rh: 0.10, amp: 0.76, flatBase: false }
      ]
    : [
        // Sweeping wide layered coastal cumulus bank
        { u: 0.22, v: 0.74, rw: 0.19, rh: 0.11, amp: 0.88, flatBase: true },
        { u: 0.47, v: 0.73, rw: 0.28, rh: 0.12, amp: 0.98, flatBase: true },
        { u: 0.72, v: 0.74, rw: 0.22, rh: 0.11, amp: 0.90, flatBase: true },
        // Asymmetric bumpy top turrets firmly overlapping base deck
        { u: 0.30, v: 0.64, rw: 0.15, rh: 0.125, amp: 0.86, flatBase: false },
        { u: 0.42, v: 0.58, rw: 0.14, rh: 0.13, amp: 0.90, flatBase: false },
        { u: 0.58, v: 0.56, rw: 0.17, rh: 0.135, amp: 0.95, flatBase: false },
        { u: 0.69, v: 0.63, rw: 0.14, rh: 0.115, amp: 0.82, flatBase: false },
        { u: 0.81, v: 0.68, rw: 0.12, rh: 0.095, amp: 0.72, flatBase: false }
      ];

  const evalDensity = (u, v) => {
    if (u <= 0.02 || u >= 0.98 || v <= 0.04 || v >= 0.95) return 0;

    // Soft organic boundary margin so tops/sides/bottom NEVER clip against canvas edges
    const mx = smoothstep(Math.min(1, (u - 0.02) / 0.10)) * smoothstep(Math.min(1, (0.98 - u) / 0.10));
    const mt = smoothstep(Math.min(1, (v - 0.04) / 0.14));
    const mb = smoothstep(Math.min(1, (0.95 - v) / 0.16));
    const edgeMask = mx * mt * mb;
    if (edgeMask <= 0.001) return 0;

    // Domain warp carves feathery horizontal wisps & ragged cauliflower edges without splitting the deck
    const wu = u + (warpU(u, v) - 0.5) * 0.16;
    const wv = v + (warpV(u, v) - 0.5) * 0.07;

    // Smooth continuous Gaussian deck + overlapping bumpy top turrets
    let env = 0;
    for (let i = 0; i < peaks.length; i++) {
      const p = peaks[i];
      const dx = (wu - p.u) / p.rw;
      const dy = (wv - p.v) / p.rh;
      // Flatten lower underside on condensation-base deck lobes only
      const dyAdj = dy > 0 ? (p.flatBase ? dy * 1.95 : dy * 1.15) : dy * 0.96;
      const dist2 = dx * dx + dyAdj * dyAdj;
      if (dist2 < 4.5) {
        const contrib = Math.exp(-dist2 * 1.25) * p.amp;
        if (contrib > env) env = contrib + env * 0.28;
        else env += contrib * 0.28;
      }
    }
    env = Math.min(1.25, env) * edgeMask;
    if (env <= 0.08) return 0;

    // Smooth core fBm keeps interiors lush & solid; billow + detail fray tops/rims into feathery cotton wisps
    const core = coreFbm(wu, wv);
    const bil = billow(wu * 1.2, wv * 1.05);
    const det = detailFbm(wu * 1.9 + 0.19, wv * 1.65 + 0.37);
    const brk = wispBreak(u * 1.3 + 0.07, v * 1.1);
    const puff = core * 0.52 + bil * 0.26 + det * 0.22;

    const raw = env * (0.48 + puff * 1.02) - (0.42 + brk * 0.09);
    return raw <= 0 ? 0 : raw;
  };

  // Precompute density field first so directional 4-step sun-ray marching is fast
  const dens = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const u = x / (w - 1);
      dens[row + x] = evalDensity(u, v);
    }
  }

  // Sun-ray marching direction toward upper-right sun matching sunDir [0.64, 0.48, -0.60]
  const stepX = 9;
  const stepY = -7;
  const inv255 = 255;

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    const row = y * w;
    // Soft feathered condensation base fading gently into horizon air
    const botMist = smoothstep(clamp01((0.92 - v) / 0.17));
    const heightLit = clamp01(1.0 - (v - 0.28) / 0.56);

    for (let x = 0; x < w; x++) {
      const rho = dens[row + x];
      if (rho <= 0.002) continue;

      // Gentle Beer-Powder optical depth toward upper-right sun for luminous sunlit cumulus
      let occ = 0;
      for (let s = 1; s <= 4; s++) {
        const sx = x + stepX * s;
        const sy = y + stepY * s;
        if (sx >= 0 && sx < w && sy >= 0 && sy < h) {
          occ += dens[sy * w + sx] * (1.05 - s * 0.18);
        }
      }

      // Softer feathery translucent edge transition (1.55 instead of steep 2.65!)
      const alphaRaw = clamp01(rho * 1.55) * botMist;
      const alpha = alphaRaw * alphaRaw * (3.0 - 2.0 * alphaRaw);
      if (alpha <= 0.004) continue;

      const beer = Math.exp(-occ * 1.05);
      const powder = 1.0 - Math.exp(-rho * 3.4);
      const directSun = clamp01(beer * (0.58 + 0.46 * powder) + heightLit * 0.26);

      // Luminous cool sky-blue shadow belly [176,204,232] -> airy mid [222,236,248] -> warm white crown [255,254,250]
      let r, g, b;
      if (directSun < 0.45) {
        const t = directSun / 0.45;
        r = 176 + (222 - 176) * t;
        g = 204 + (236 - 204) * t;
        b = 232 + (248 - 232) * t;
      } else {
        const t = (directSun - 0.45) / 0.55;
        r = 222 + (255 - 222) * t;
        g = 236 + (254 - 236) * t;
        b = 248 + (250 - 248) * t;
      }

      // Soft bright silver-lining rim on wispy sun-facing fringes
      const edgeRim = clamp01((1.0 - alpha) * 1.6) * beer * 0.18;
      r += 255 * edgeRim;
      g += 252 * edgeRim;
      b += 245 * edgeRim;

      // Blend lowest wisps seamlessly toward sunlit horizon aqua-white haze
      const mistBlend = (1.0 - botMist) * 0.38;
      const p4 = (row + x) * 4;
      d[p4] = clampByte(r * (1 - mistBlend) + 218 * mistBlend);
      d[p4 + 1] = clampByte(g * (1 - mistBlend) + 236 * mistBlend);
      d[p4 + 2] = clampByte(b * (1 - mistBlend) + 250 * mistBlend);
      d[p4 + 3] = clampByte(alpha * inv255);
    }
  }

  ctx.putImageData(img, 0, 0);
  return configureTexture(THREE, canvas, { srgb: true, repeat: false, anisotropy: 4 });
}

/**
 * Rich layered distant tropical volcanic mountain range (1024x384 RGBA sRGB).
 * Broad organic asymmetric Gaussian/caldera ridgelines, notched summits, wide gentle
 * volcanic aprons, strong multi-octave fBm silhouette modulation, zero pointed pyramids!
 */
function buildVolcanoBackdropTexture(THREE, seed = 8821) {
  const w = 1024;
  const h = 384;
  const canvas = makeCanvas(w, h);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(w, h);
  const d = img.data;

  const ridgeNoiseA = createFastFbm(6, 2, 4, seed + 19);
  const ridgeNoiseB = createFastFbm(12, 3, 4, seed + 97);
  const ridgeFine = createFastFbm(28, 4, 3, seed + 163);
  const gullyNoise = createFastBillowFbm(14, 6, 4, seed + 223);
  const mistFbm = createFastFbm(6, 4, 3, seed + 347);

  // Broad overlapping Gaussian volcanic shield ridges & notched caldera summits (no linear cones!)
  const layers = [
    {
      baseY: h - 18,
      peaks: [
        { u: 0.17, wL: 0.11, wR: 0.14, h: 122, caldera: 0.18, apron: 0.35 },
        { u: 0.36, wL: 0.15, wR: 0.13, h: 146, caldera: 0.24, apron: 0.42 },
        { u: 0.57, wL: 0.13, wR: 0.16, h: 118, caldera: 0.12, apron: 0.36 },
        { u: 0.78, wL: 0.14, wR: 0.11, h: 138, caldera: 0.20, apron: 0.38 }
      ],
      shadowCol: [108, 158, 208],
      litCol: [184, 220, 244],
      footCol: [118, 174, 206],
      alpha: 0.62,
      seedOff: 0.13
    },
    {
      baseY: h - 8,
      peaks: [
        { u: 0.27, wL: 0.12, wR: 0.16, h: 196, caldera: 0.26, apron: 0.48 },
        { u: 0.42, wL: 0.10, wR: 0.13, h: 158, caldera: 0.16, apron: 0.44 },
        { u: 0.62, wL: 0.14, wR: 0.12, h: 116, caldera: 0.14, apron: 0.40 },
        { u: 0.77, wL: 0.11, wR: 0.10, h: 98, caldera: 0.10, apron: 0.36 }
      ],
      shadowCol: [64, 114, 160],
      litCol: [140, 192, 206],
      footCol: [66, 132, 122],
      alpha: 0.90,
      seedOff: 0.47
    }
  ];

  const evalLayerHeight = (layer, u) => {
    let elev = 0;
    const modA = ridgeNoiseA(u + layer.seedOff, 0.25) - 0.5;
    const modB = ridgeNoiseB(u + layer.seedOff, 0.62) - 0.5;
    const modC = ridgeFine(u * 1.1 + layer.seedOff, 0.35) - 0.5;
    // Broad rolling coastal saddle connecting volcanic massifs
    const saddle = (Math.sin(u * Math.PI) * 0.65 + 0.35) * (24 + modA * 38);

    for (let i = 0; i < layer.peaks.length; i++) {
      const p = layer.peaks[i];
      const du = u - p.u;
      const sigma = du < 0 ? p.wL : p.wR;
      const x = du / sigma;
      // Smooth bell-shaped shield slope + broader gentler volcanic apron skirt
      const mainBell = Math.exp(-x * x * 1.15);
      const wideApron = Math.exp(-x * x * 0.34) * p.apron * 0.35;
      // Subtle weathered summit caldera notch flattens/dips peak naturally
      const caldera = p.caldera * Math.exp(-Math.pow((du - p.wR * 0.06) / (sigma * 0.26), 2));
      const baseShape = Math.max(0, mainBell - caldera + wideApron);
      // Strong multi-octave fBm silhouette breaks straight slopes into rugged ridges/spurs
      const crag = (modA * 0.42 + modB * 0.26 + modC * 0.14) * Math.pow(baseShape, 0.55);
      const hVal = p.h * Math.max(0, baseShape + crag);
      if (hVal > elev) elev = hVal;
    }
    return Math.max(0, elev + saddle * Math.sin(u * Math.PI));
  };

  for (let li = 0; li < layers.length; li++) {
    const layer = layers[li];
    const prof = new Float32Array(w);
    for (let x = 0; x < w; x++) {
      prof[x] = evalLayerHeight(layer, x / (w - 1));
    }

    for (let x = 0; x < w; x++) {
      const u = x / (w - 1);
      const topY = layer.baseY - prof[x];
      const pL = prof[Math.max(0, x - 4)];
      const pR = prof[Math.min(w - 1, x + 4)];
      // Slope normal facing top-right sun
      const slope = (pL - pR) * 0.08;

      for (let y = Math.max(0, Math.floor(topY)); y < h; y++) {
        const v = y / (h - 1);
        const depth = Math.max(0, y - topY);
        const fracY = clamp01(depth / Math.max(22, prof[x]));

        // Eroded vertical volcanic gullies radiating down weathered flanks
        const g1 = gullyNoise(u + (v - 0.5) * slope * 0.16 + layer.seedOff, v * 0.78);
        const g2 = ridgeNoiseB(u * 1.4 + layer.seedOff, v * 0.9);
        const gullyShade = (g1 - 0.46) * 0.58 + (g2 - 0.5) * 0.26;

        // Crisp sunlit right-facing ridges vs cool atmospheric blue-slate left faces
        const sunLit = clamp01(0.46 + slope * 0.82 + gullyShade * 0.48);

        let r = layer.shadowCol[0] + (layer.litCol[0] - layer.shadowCol[0]) * sunLit;
        let g = layer.shadowCol[1] + (layer.litCol[1] - layer.shadowCol[1]) * sunLit;
        let b = layer.shadowCol[2] + (layer.litCol[2] - layer.shadowCol[2]) * sunLit;

        // Subtle misty emerald-teal jungle foothills along lower third
        const vegMask = smoothstep(clamp01((fracY - 0.52) / 0.36)) * (0.45 + 0.55 * (1 - sunLit));
        r = r * (1 - vegMask * 0.42) + layer.footCol[0] * vegMask * 0.42;
        g = g * (1 - vegMask * 0.38) + layer.footCol[1] * vegMask * 0.38;
        b = b * (1 - vegMask * 0.42) + layer.footCol[2] * vegMask * 0.42;

        // Atmospheric horizon mist & soft cloud-base veil near ocean edge
        const baseFade = smoothstep(clamp01((v - 0.70) / 0.30));
        const midCloud = clamp01((mistFbm(u + layer.seedOff, v) - 0.52) * 2.1) *
          Math.exp(-Math.pow((v - 0.73) / 0.13, 2)) * 0.46;
        const haze = clamp01(baseFade * 0.76 + midCloud);
        r = r * (1 - haze) + 194 * haze;
        g = g * (1 - haze) + 228 * haze;
        b = b * (1 - haze) + 246 * haze;

        // Smooth crest anti-aliasing, soft bottom fade, and seamless left/right horizon taper
        const crestAA = clamp01(y - topY + 0.5);
        const botAlpha = smoothstep(clamp01((1.0 - v) / 0.09));
        const sideAlpha = smoothstep(clamp01(u / 0.10)) * smoothstep(clamp01((1.0 - u) / 0.10));
        const srcA = layer.alpha * crestAA * botAlpha * sideAlpha;

        const p4 = (y * w + x) * 4;
        const dstA = d[p4 + 3] / 255;
        const outA = srcA + dstA * (1 - srcA);
        if (outA > 0.001) {
          d[p4] = clampByte((r * srcA + d[p4] * dstA * (1 - srcA)) / outA);
          d[p4 + 1] = clampByte((g * srcA + d[p4 + 1] * dstA * (1 - srcA)) / outA);
          d[p4 + 2] = clampByte((b * srcA + d[p4 + 2] * dstA * (1 - srcA)) / outA);
          d[p4 + 3] = clampByte(outA * 255);
        }
      }
    }
  }

  ctx.putImageData(img, 0, 0);
  return configureTexture(THREE, canvas, { srgb: true, repeat: false, anisotropy: 4 });
}

/**
 * Sharper multi-scale periodic ocean normal map (512x512 seamless linear).
 * Strict integer wave frequencies + asymmetric wind-chop peaking for razor-sharp sun sparkles at 900 m/s!
 */
function buildWaterNormal(THREE) {
  const size = 512;
  const heights = new Float32Array(size * size);
  const chopFbm = createFastFbm(16, 16, 3, 607);
  const rippleFbm = createFastFbm(32, 32, 2, 919);

  const waves = [
    { kx: 2, ky: 1, amp: 0.42, phase: 0.2 },
    { kx: -1, ky: 3, amp: 0.34, phase: 1.7 },
    { kx: 3, ky: -2, amp: 0.25, phase: 3.1 },
    { kx: 5, ky: 2, amp: 0.20, phase: 0.8 },
    { kx: -4, ky: 5, amp: 0.17, phase: 2.3 },
    { kx: 7, ky: -5, amp: 0.14, phase: 4.5 },
    { kx: 9, ky: 4, amp: 0.11, phase: 1.1 },
    { kx: -6, ky: -9, amp: 0.095, phase: 5.2 },
    { kx: 13, ky: -7, amp: 0.075, phase: 2.9 },
    { kx: -11, ky: 12, amp: 0.062, phase: 0.4 },
    { kx: 17, ky: 9, amp: 0.048, phase: 3.8 },
    { kx: -15, ky: -13, amp: 0.040, phase: 5.6 },
    { kx: 23, ky: -11, amp: 0.032, phase: 1.9 },
    { kx: -19, ky: 21, amp: 0.026, phase: 4.1 },
    { kx: 28, ky: 15, amp: 0.020, phase: 0.6 },
    { kx: -25, ky: -22, amp: 0.017, phase: 2.7 }
  ];

  const TAU = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      let h = 0;
      for (let i = 0; i < waves.length; i++) {
        const wv = waves[i];
        const s = Math.sin(TAU * (wv.kx * u + wv.ky * v) + wv.phase);
        // Asymmetric trochoidal wave crest sharpening for crisp sparkling ocean facets
        h += wv.amp * (s + 0.30 * s * s);
      }
      h += (chopFbm(u, v) - 0.5) * 0.34;
      h += (rippleFbm(u, v) - 0.5) * 0.18;
      heights[row + x] = h;
    }
  }

  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const strength = 4.65;

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) & (size - 1);
    const yp = (y + 1) & (size - 1);
    const row = y * size;
    const rowM = ym * size;
    const rowP = yp * size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) & (size - 1);
      const xp = (x + 1) & (size - 1);

      const dX = (heights[row + xp] - heights[row + xm]) * strength;
      const dY = (heights[rowP + x] - heights[rowM + x]) * strength;
      const nx = -dX;
      const ny = -dY;
      const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + 1.0);

      const idx = (row + x) * 4;
      d[idx] = clampByte((nx * invLen * 0.5 + 0.5) * 255);
      d[idx + 1] = clampByte((ny * invLen * 0.5 + 0.5) * 255);
      d[idx + 2] = clampByte((invLen * 0.5 + 0.5) * 255);
      d[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return configureTexture(THREE, canvas, { srgb: false, repeat: true, anisotropy: 8 });
}

/**
 * Organic wispy lacy coastal sea-foam streaks (512x512 seamless RGBA sRGB).
 * Strictly tuned so lacy white streaks cover ~12-16% of tile area across R, G, B, A.
 */
function buildFoamMap(THREE) {
  const size = 512;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;

  const warpA = createFastFbm(4, 4, 3, 131);
  const warpB = createFastFbm(4, 4, 3, 257);
  const macroFbm = createFastFbm(4, 8, 3, 409);
  const fineFbm = createFastFbm(16, 16, 3, 829);
  const lacyWeb = createFastWorley(10, 10, 617, 0.86);

  const TAU = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const wu = ((u + (warpA(u, v) - 0.5) * 0.14) % 1 + 1) % 1;
      const wv = ((v + (warpB(u, v) - 0.5) * 0.14) % 1 + 1) % 1;

      const macro = macroFbm(wu, wv);
      const fine = fineFbm(u, v);
      lacyWeb.sample(wu, wv);
      const web = clamp01(1.0 - lacyWeb.edge / 0.22);

      // Elongated wind-swept lacy wisps + aerated cellular bubble threads
      const wispWave = Math.pow(Math.max(0, Math.sin((wv * 3.0 + macro * 1.5) * TAU) * 0.5 + 0.5), 3.2);
      const density = macro * 0.34 + fine * 0.22 + web * 0.30 + wispWave * 0.28;

      // Calibrated threshold for delicate ~12-16% lacy sea-foam coverage
      const raw = clamp01((density - 0.53) / 0.20);
      const lacy = raw * raw * (3.0 - 2.0 * raw);
      const mask = clamp01(lacy * (0.68 + 0.42 * fine));
      const val = clampByte(mask * 255);

      const idx = (row + x) * 4;
      d[idx] = val;
      d[idx + 1] = val;
      d[idx + 2] = val;
      d[idx + 3] = val;
    }
  }

  ctx.putImageData(img, 0, 0);
  return configureTexture(THREE, canvas, { srgb: true, repeat: true, anisotropy: 4 });
}

/**
 * Shimmering underwater sunlight caustics web (256x256 seamless sRGB)
 * for glowing shallow turquoise tropical coves and reefs.
 */
function buildCausticsMap(THREE) {
  const size = 256;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;

  const warpX = createFastFbm(4, 4, 2, 331);
  const warpY = createFastFbm(4, 4, 2, 467);
  const cellA = createFastWorley(6, 6, 701, 0.88);
  const cellB = createFastWorley(10, 10, 887, 0.86);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const wu = ((u + (warpX(u, v) - 0.5) * 0.08) % 1 + 1) % 1;
      const wv = ((v + (warpY(u, v) - 0.5) * 0.08) % 1 + 1) % 1;

      cellA.sample(wu, wv);
      cellB.sample((wu + 0.37) % 1, (wv + 0.61) % 1);

      // Optical ridge web peaks sharply where cell boundaries intersect
      const netA = Math.pow(clamp01(1.0 - cellA.edge / 0.22), 2.8);
      const netB = Math.pow(clamp01(1.0 - cellB.edge / 0.20), 3.0);
      const caustic = clamp01(netA * 0.72 + netB * 0.52 + netA * netB * 0.6);

      const idx = (row + x) * 4;
      d[idx] = clampByte(caustic * 225);
      d[idx + 1] = clampByte(caustic * 255);
      d[idx + 2] = clampByte(caustic * 250);
      d[idx + 3] = clampByte(caustic * 255);
    }
  }

  ctx.putImageData(img, 0, 0);
  return configureTexture(THREE, canvas, { srgb: true, repeat: true, anisotropy: 4 });
}

/**
 * Vertical cascading waterfall curtain texture (256x256 seamless RGBA sRGB)
 * with bright aerated water streaks for scrolling shader UVs.
 */
function buildWaterfallMap(THREE) {
  const size = 256;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;

  const s1Fbm = createFastFbm(12, 3, 3, 509);
  const s2Fbm = createFastFbm(24, 4, 2, 613);
  const s3Fbm = createFastFbm(6, 2, 2, 719);

  const TAU = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const s1 = s1Fbm(u, v);
      const s2 = s2Fbm(u, v);
      const s3 = s3Fbm(u, v);

      const core = clamp01(s1 * 0.56 + s2 * 0.44 + (s3 - 0.5) * 0.28 - 0.08);
      const foamCrest = Math.pow(Math.min(1, core * 1.15), 1.4);
      const pulse = 0.58 + 0.42 * Math.sin((v * 2 + s1 * 0.55) * TAU);
      const uDist = clamp01(Math.sin(u * Math.PI) + (s3 - 0.5) * 0.14);
      const edge = Math.pow(uDist, 1.85);
      const streakAlpha = Math.pow(Math.min(1, core * 1.28), 1.15) * (0.62 + 0.38 * pulse);
      const alphaRaw = Math.min(0.92, Math.max(0, streakAlpha * edge));

      const idx = (row + x) * 4;
      d[idx] = clampByte(130 + foamCrest * 124);
      d[idx + 1] = clampByte(206 + foamCrest * 49);
      d[idx + 2] = clampByte(228 + foamCrest * 27);
      d[idx + 3] = clampByte(alphaRaw * 255);
    }
  }

  ctx.putImageData(img, 0, 0);
  return configureTexture(THREE, canvas, { srgb: true, repeat: true, anisotropy: 2 });
}

/**
 * Soft radial alpha sprite (128x128 sRGB) for spray, glow halos, and soft atmospheric dust.
 */
function buildSoftParticle(THREE) {
  const size = 128;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const c = size / 2;

  const grad = ctx.createRadialGradient(c, c, 0, c, c, c);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.28, 'rgba(255, 255, 255, 0.8)');
  grad.addColorStop(0.58, 'rgba(255, 255, 255, 0.3)');
  grad.addColorStop(0.84, 'rgba(255, 255, 255, 0.06)');
  grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  return configureTexture(THREE, canvas, { srgb: true, repeat: false, anisotropy: 1 });
}

/**
 * Elongated horizontal spark/streak sprite (128x32 sRGB) for cliff-scrape sparks & wind streaks.
 */
function buildSparkStreak(THREE) {
  const w = 128;
  const h = 32;
  const canvas = makeCanvas(w, h);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);

  const grad = ctx.createLinearGradient(0, h / 2, w, h / 2);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
  grad.addColorStop(0.28, 'rgba(255, 255, 255, 0.45)');
  grad.addColorStop(0.75, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');

  ctx.fillStyle = grad;
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.scale(1, 0.28);
  ctx.beginPath();
  ctx.arc(0, 0, w * 0.48, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const coreGrad = ctx.createLinearGradient(12, h / 2, w - 6, h / 2);
  coreGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
  coreGrad.addColorStop(0.6, 'rgba(255, 255, 255, 0.95)');
  coreGrad.addColorStop(0.88, 'rgba(255, 255, 255, 1.0)');
  coreGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = coreGrad;
  ctx.fillRect(10, h / 2 - 2, w - 16, 4);

  return configureTexture(THREE, canvas, { srgb: true, repeat: false, anisotropy: 1 });
}

/**
 * Crisp glowing shockwave / water ripple ring texture (256x256 sRGB).
 */
function buildGlowRing(THREE) {
  const size = 256;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const c = size / 2;

  const grad = ctx.createRadialGradient(c, c, c * 0.48, c, c, c);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
  grad.addColorStop(0.45, 'rgba(255, 255, 255, 0.12)');
  grad.addColorStop(0.72, 'rgba(255, 255, 255, 0.95)');
  grad.addColorStop(0.82, 'rgba(255, 255, 255, 0.55)');
  grad.addColorStop(0.95, 'rgba(255, 255, 255, 0.06)');
  grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  return configureTexture(THREE, canvas, { srgb: true, repeat: false, anisotropy: 2 });
}

/**
 * Billowing fBm smoke/spray puff sprite (128x128 RGBA sRGB) for crash plumes and rooster-tail spray.
 */
function buildSmokeCottonTexture(THREE) {
  const size = 128;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const fbm = createFastBillowFbm(4, 4, 4, 6617);

  for (let y = 0; y < size; y++) {
    const v = y / (size - 1);
    const dy = (v - 0.5) * 2.0;
    for (let x = 0; x < size; x++) {
      const u = x / (size - 1);
      const dx = (u - 0.5) * 2.0;
      const dist = Math.hypot(dx, dy);
      if (dist >= 1.0) continue;

      const falloff = Math.pow(1.0 - dist, 1.45);
      const n = fbm(u * 0.85, v * 0.85);
      const alpha = clamp01((falloff * (0.55 + n * 0.82) - 0.14) * 1.65);
      if (alpha <= 0.005) continue;

      const shade = clamp01(0.76 + (0.5 - v) * 0.34 + n * 0.18);
      const idx = (y * size + x) * 4;
      d[idx] = clampByte(218 + shade * 37);
      d[idx + 1] = clampByte(226 + shade * 29);
      d[idx + 2] = clampByte(234 + shade * 21);
      d[idx + 3] = clampByte(alpha * 255);
    }
  }

  ctx.putImageData(img, 0, 0);
  return configureTexture(THREE, canvas, { srgb: true, repeat: false, anisotropy: 1 });
}

/**
 * Iconic weathered red-and-white horizontal striped coastal lighthouse masonry (256x256 repeat sRGB).
 */
function buildLighthouseStripeMap(THREE) {
  const size = 256;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const rand = mulberry32(5543);

  const bands = 6;
  const bh = size / bands;
  for (let i = 0; i < bands; i++) {
    const isRed = i % 2 === 0;
    ctx.fillStyle = isRed ? '#b62d26' : '#f2ede3';
    ctx.fillRect(0, i * bh, size, bh + 1);
    ctx.fillStyle = 'rgba(40, 28, 22, 0.16)';
    ctx.fillRect(0, (i + 1) * bh - 2, size, 2);
  }

  for (let i = 0; i < 520; i++) {
    const x = rand() * size;
    const y = rand() * size;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,250,0.08)' : 'rgba(60,48,38,0.10)';
    ctx.fillRect(x, y, 2 + rand() * 5, 6 + rand() * 18);
  }

  const baseGrad = ctx.createLinearGradient(0, size * 0.84, 0, size);
  baseGrad.addColorStop(0.0, 'rgba(72, 62, 50, 0.0)');
  baseGrad.addColorStop(1.0, 'rgba(54, 46, 38, 0.65)');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, size * 0.84, size, size * 0.16);

  return configureTexture(THREE, canvas, { srgb: true, repeat: true, anisotropy: 4 });
}

/**
 * Weathered coastal timber planks (256x256 repeat sRGB) for wooden piers and coastal docks.
 */
function buildWoodDockMap(THREE) {
  const size = 256;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const rand = mulberry32(4177);

  ctx.fillStyle = '#33281f';
  ctx.fillRect(0, 0, size, size);

  const planks = 8;
  const ph = size / planks;

  for (let p = 0; p < planks; p++) {
    const y = p * ph;
    // Salt-bleached coastal driftwood variations (warm tan -> silvered grey-brown)
    const warmth = rand();
    const baseR = Math.round(126 + warmth * 38);
    const baseG = Math.round(108 + warmth * 30);
    const baseB = Math.round(88 + (1 - warmth) * 26);

    ctx.fillStyle = `rgb(${baseR},${baseG},${baseB})`;
    ctx.fillRect(0, y + 1.5, size, ph - 3);

    // Subtle sunlit top chamfer & dark damp underside bevel
    ctx.fillStyle = 'rgba(255, 244, 224, 0.16)';
    ctx.fillRect(0, y + 2, size, 2);
    ctx.fillStyle = 'rgba(30, 22, 16, 0.28)';
    ctx.fillRect(0, y + ph - 3.5, size, 2);

    // Fine longitudinal wood grain fibers
    for (let g = 0; g < 18; g++) {
      const gy = y + 3 + rand() * (ph - 6);
      const dark = rand() > 0.35;
      ctx.strokeStyle = dark ? 'rgba(54, 40, 28, 0.24)' : 'rgba(222, 206, 184, 0.18)';
      ctx.lineWidth = 0.8 + rand() * 0.9;
      ctx.beginPath();
      ctx.moveTo(0, gy);
      const wave = (rand() - 0.5) * 4.5;
      ctx.bezierCurveTo(size * 0.33, gy + wave, size * 0.66, gy - wave, size, gy);
      ctx.stroke();
    }

    // Occasional plank end joint + twin iron nail heads
    const jointX = ((p * 97 + 42) % (size - 32)) + 16;
    ctx.fillStyle = '#2a2018';
    ctx.fillRect(jointX, y + 1, 2.5, ph - 2);
    for (const nx of [jointX - 6, jointX + 8]) {
      ctx.fillStyle = '#38302a';
      ctx.beginPath();
      ctx.arc(nx, y + ph * 0.32, 1.8, 0, Math.PI * 2);
      ctx.arc(nx, y + ph * 0.70, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Subtle sea-salt weathering mottling
  for (let i = 0; i < 480; i++) {
    const x = rand() * size;
    const y = rand() * size;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(218, 212, 200, 0.08)' : 'rgba(42, 34, 26, 0.09)';
    ctx.fillRect(x, y, 2 + rand() * 8, 1 + rand() * 2);
  }

  return configureTexture(THREE, canvas, { srgb: true, repeat: true, anisotropy: 4 });
}

/**
 * Soft feathered volumetric golden sunbeam / god-ray sheet (128x256 RGBA sRGB).
 */
function buildGodRayMap(THREE) {
  const w = 128;
  const h = 256;
  const canvas = makeCanvas(w, h);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(w, h);
  const d = img.data;

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    const vertFade = Math.pow(1 - v, 1.45) * smoothstep(Math.min(1, v / 0.14));
    for (let x = 0; x < w; x++) {
      const u = x / (w - 1);
      const edge = Math.pow(Math.sin(u * Math.PI), 2.1);
      const rays =
        0.55 +
        0.25 * Math.sin(u * Math.PI * 7.0 + 0.6) +
        0.20 * Math.cos(u * Math.PI * 13.0 - 0.8);
      const alpha = clamp01(edge * vertFade * rays * 0.82);
      const idx = (y * w + x) * 4;
      d[idx] = 255;
      d[idx + 1] = 236;
      d[idx + 2] = 192;
      d[idx + 3] = Math.round(alpha * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  return configureTexture(THREE, canvas, { srgb: true, repeat: false, anisotropy: 1 });
}

/**
 * Crisp sunlit procedural equirectangular environment map (1024x512) with wispy fBm clouds,
 * bright top-right golden-white sun disc, azure sky, and deep sapphire ocean bounce.
 */
export function createEnvMap(renderer, THREE) {
  const w = 1024;
  const h = 512;
  const canvas = makeCanvas(w, h);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(w, h);
  const d = img.data;

  const cloudFbm = createFastBillowFbm(6, 3, 4, 9103);
  const warpFbm = createFastFbm(4, 2, 3, 9221);

  // Align bright sun highlight to tropical_archipelago sunDir [0.64, 0.48, -0.60]
  const sunU = 0.68;
  const sunV = 0.30;

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    const row = y * w;

    // Vivid sky zenith -> azure mid -> aqua-cream horizon -> turquoise shallows -> deep sapphire ocean
    let br, bg, bb;
    if (v < 0.24) {
      const t = v / 0.24;
      br = 10 + (52 - 10) * t;
      bg = 86 + (146 - 86) * t;
      bb = 184 + (232 - 184) * t;
    } else if (v < 0.47) {
      const t = (v - 0.24) / 0.23;
      br = 52 + (203 - 52) * t;
      bg = 146 + (232 - 146) * t;
      bb = 232 + (248 - 232) * t;
    } else if (v < 0.51) {
      const t = (v - 0.47) / 0.04;
      br = 203 + (238 - 203) * t;
      bg = 232 + (249 - 232) * t;
      bb = 248 + (255 - 248) * t;
    } else if (v < 0.56) {
      const t = (v - 0.51) / 0.05;
      br = 238 + (12 - 238) * t;
      bg = 249 + (184 - 249) * t;
      bb = 255 + (196 - 255) * t;
    } else if (v < 0.72) {
      const t = (v - 0.56) / 0.16;
      br = 12 + (6 - 12) * t;
      bg = 184 + (95 - 184) * t;
      bb = 196 + (160 - 196) * t;
    } else {
      const t = (v - 0.72) / 0.28;
      br = 6 + (3 - 6) * t;
      bg = 95 + (50 - 95) * t;
      bb = 160 + (98 - 160) * t;
    }

    const cloudBand = v > 0.12 && v < 0.46
      ? Math.sin(((v - 0.12) / 0.34) * Math.PI)
      : 0;

    for (let x = 0; x < w; x++) {
      const u = x / w;
      let r = br;
      let g = bg;
      let b = bb;

      // Soft wispy fBm cumulus cloud bands for natural curved canopy reflections
      if (cloudBand > 0.01) {
        const wu = u + (warpFbm(u, v) - 0.5) * 0.10;
        const c = cloudFbm(wu, v * 1.4) * cloudBand;
        const ca = clamp01((c - 0.24) / 0.32) * 0.85;
        if (ca > 0.005) {
          r = r * (1 - ca) + 252 * ca;
          g = g * (1 - ca) + 250 * ca;
          b = b * (1 - ca) + 245 * ca;
        }
      }

      // Bright wrapped horizontal distance to sun highlight
      let du = Math.abs(u - sunU);
      if (du > 0.5) du = 1.0 - du;
      const dv = (v - sunV) * 0.85;
      const sd = Math.hypot(du, dv);
      if (sd < 0.20) {
        const halo = Math.exp(-sd * sd * 85.0) * 0.90;
        const core = Math.exp(-sd * sd * 1800.0) * 1.25;
        const glow = halo + core;
        r = Math.min(255, r + 255 * glow);
        g = Math.min(255, g + 244 * glow);
        b = Math.min(255, b + 206 * glow);
      }

      // Subtle aqua sky rim opposite sun
      let rdu = Math.abs(u - 0.18);
      if (rdu > 0.5) rdu = 1.0 - rdu;
      const rdv = v - 0.44;
      const rd = Math.hypot(rdu, rdv);
      if (rd < 0.22) {
        const rg = Math.exp(-rd * rd * 42.0) * 0.38;
        r = Math.min(255, r + 122 * rg);
        g = Math.min(255, g + 230 * rg);
        b = Math.min(255, b + 248 * rg);
      }

      const idx = (row + x) * 4;
      d[idx] = clampByte(r);
      d[idx + 1] = clampByte(g);
      d[idx + 2] = clampByte(b);
      d[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);

  const envTex = new THREE.CanvasTexture(canvas);
  envTex.colorSpace = THREE.SRGBColorSpace;
  envTex.mapping = THREE.EquirectangularReflectionMapping;
  envTex.needsUpdate = true;

  if (renderer && THREE.PMREMGenerator && renderer._initialized) {
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const rt = pmrem.fromEquirectangular(envTex);
      pmrem.dispose();
      envTex.dispose();
      return { texture: rt.texture, renderTarget: rt };
    } catch {
      // Fallback cleanly to equirectangular CanvasTexture
    }
  }

  return { texture: envTex, renderTarget: null };
}

/**
 * Generates all high-craft procedural textures needed by AERO COAST v4.
 */
export function createTextures(THREE) {
  const jet = buildPlayerJetTextures(THREE);
  const cliff = buildStylizedCliffTextures(THREE);
  const foliageClusterMap = buildFoliageClusterMap(THREE);
  const palmFrondMap = buildPalmFrondMap(THREE);
  const cloudBankTexA = buildCloudBankTexture(THREE, 4109, true);
  const cloudBankTexB = buildCloudBankTexture(THREE, 7283, false);
  const volcanoBackdropTex = buildVolcanoBackdropTexture(THREE, 8821);
  const waterNormal = buildWaterNormal(THREE);
  const foamMap = buildFoamMap(THREE);
  const causticsMap = buildCausticsMap(THREE);
  const waterfallMap = buildWaterfallMap(THREE);
  const softParticle = buildSoftParticle(THREE);
  const sparkStreak = buildSparkStreak(THREE);
  const glowRing = buildGlowRing(THREE);
  const smokeCottonTex = buildSmokeCottonTexture(THREE);
  const lighthouseStripeMap = buildLighthouseStripeMap(THREE);
  const woodDockMap = buildWoodDockMap(THREE);
  const godRayMap = buildGodRayMap(THREE);

  const envTargets = [];
  const ownedEnvTextures = [];

  return {
    playerJetMap: jet.playerJetMap,
    playerJetBump: jet.playerJetBump,
    playerJetRoughness: jet.playerJetRoughness,
    aircraftMap: jet.aircraftMap,
    aircraftBump: jet.aircraftBump,
    aircraftRoughness: jet.aircraftRoughness,

    stylizedCliffMap: cliff.stylizedCliffMap,
    stylizedCliffBump: cliff.stylizedCliffBump,
    stylizedCliffRoughness: cliff.stylizedCliffRoughness,
    wallMap: cliff.wallMap,
    wallBump: cliff.wallBump,
    wallRoughness: cliff.wallRoughness,
    rockMap: cliff.rockMap,
    rockBump: cliff.rockBump,
    rockRoughness: cliff.rockRoughness,

    foliageClusterMap,
    palmFrondMap,
    cloudBankTexA,
    cloudBankTexB,
    volcanoBackdropTex,

    waterNormal,
    foamMap,
    causticsMap,
    waterfallMap,

    softParticle,
    sparkStreak,
    glowRing,
    smokeCottonTex,

    lighthouseStripeMap,
    woodDockMap,
    godRayMap,

    _envTargets: envTargets,
    _ownedEnvTextures: ownedEnvTextures,
    createEnvMap(renderer, threeOverride) {
      const lib = threeOverride || THREE;
      const result = createEnvMap(renderer, lib);
      if (result.renderTarget) {
        envTargets.push(result.renderTarget);
      } else if (result.texture) {
        ownedEnvTextures.push(result.texture);
      }
      return result.texture;
    }
  };
}

/**
 * Disposes all unique textures and PMREM render targets created by createTextures().
 */
export function disposeTextures(textures) {
  if (!textures) return;

  const keys = [
    'playerJetMap',
    'playerJetBump',
    'playerJetRoughness',
    'aircraftMap',
    'aircraftBump',
    'aircraftRoughness',
    'stylizedCliffMap',
    'stylizedCliffBump',
    'stylizedCliffRoughness',
    'wallMap',
    'wallBump',
    'wallRoughness',
    'rockMap',
    'rockBump',
    'rockRoughness',
    'foliageClusterMap',
    'palmFrondMap',
    'cloudBankTexA',
    'cloudBankTexB',
    'volcanoBackdropTex',
    'waterNormal',
    'foamMap',
    'causticsMap',
    'waterfallMap',
    'softParticle',
    'sparkStreak',
    'glowRing',
    'smokeCottonTex',
    'lighthouseStripeMap',
    'woodDockMap',
    'godRayMap'
  ];

  const disposed = new Set();
  for (const key of keys) {
    const tex = textures[key];
    if (tex && !disposed.has(tex) && typeof tex.dispose === 'function') {
      tex.dispose();
      disposed.add(tex);
    }
    textures[key] = null;
  }

  if (Array.isArray(textures._ownedEnvTextures)) {
    for (const tex of textures._ownedEnvTextures) {
      if (tex && !disposed.has(tex) && typeof tex.dispose === 'function') {
        tex.dispose();
        disposed.add(tex);
      }
    }
    textures._ownedEnvTextures.length = 0;
  }

  if (Array.isArray(textures._envTargets)) {
    for (const rt of textures._envTargets) {
      if (rt && typeof rt.dispose === 'function') {
        rt.dispose();
      }
    }
    textures._envTargets.length = 0;
  }
}
