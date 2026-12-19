/**
 * Procedural offscreen canvas PBR textures and WebGPU-safe equirectangular
 * environment map for AERO COAST v2. Zero external network assets.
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
  return t * t * (3 - 2 * t);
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

function clampByte(n) {
  return n < 0 ? 0 : n > 255 ? 255 : n | 0;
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
 * Generates paired aircraft albedo (1024), bump (1024), and roughness (512) maps.
 * High-contrast pearl/white aerospace skin with vibrant coral-vermilion livery
 * that reads crisply against sunlit coasts, arctic ice, crimson canyons, and dusk skylines.
 */
function buildAircraftTextures(THREE) {
  const size = 1024;
  const rSize = 512;
  const rand = mulberry32(4209);

  const colorCanvas = makeCanvas(size, size);
  const cCtx = colorCanvas.getContext('2d');

  const bumpCanvas = makeCanvas(size, size);
  const bCtx = bumpCanvas.getContext('2d');

  const roughCanvas = makeCanvas(rSize, rSize);
  const rCtx = roughCanvas.getContext('2d');

  // Crisp bright pearl-white aerospace base
  cCtx.fillStyle = '#eef2f6';
  cCtx.fillRect(0, 0, size, size);

  const baseGrad = cCtx.createLinearGradient(0, 0, 0, size);
  baseGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.22)');
  baseGrad.addColorStop(0.55, 'rgba(226, 232, 240, 0.0)');
  baseGrad.addColorStop(1.0, 'rgba(130, 148, 168, 0.16)');
  cCtx.fillStyle = baseGrad;
  cCtx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  rCtx.fillStyle = '#5c5c5c'; // ~0.36 satin clearcoat paint baseline
  rCtx.fillRect(0, 0, rSize, rSize);

  const xSplits = [0, 118, 256, 390, 512, 634, 768, 906, 1024];
  const ySplits = [0, 128, 240, 384, 512, 640, 772, 896, 1024];

  for (let yi = 0; yi < ySplits.length - 1; yi++) {
    for (let xi = 0; xi < xSplits.length - 1; xi++) {
      const x = xSplits[xi];
      const y = ySplits[yi];
      const w = xSplits[xi + 1] - x;
      const h = ySplits[yi + 1] - y;

      const delta = (rand() - 0.5) * 14;
      const lum = clampByte(236 + delta);
      cCtx.fillStyle = `rgb(${lum - 2}, ${lum}, ${lum + 3})`;
      cCtx.fillRect(x + 1, y + 1, w - 2, h - 2);

      const bVal = clampByte(128 + (rand() - 0.5) * 14);
      bCtx.fillStyle = `rgb(${bVal}, ${bVal}, ${bVal})`;
      bCtx.fillRect(x + 2, y + 2, w - 4, h - 4);

      const rVal = clampByte(88 + (rand() - 0.5) * 32);
      rCtx.fillStyle = `rgb(${rVal}, ${rVal}, ${rVal})`;
      rCtx.fillRect(x / 2 + 1, y / 2 + 1, w / 2 - 2, h / 2 - 2);
    }
  }

  // Fine brushed aerospace grain
  for (let i = 0; i < 1200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 18 + rand() * 76;
    const alpha = 0.016 + rand() * 0.024;
    cCtx.fillStyle = rand() > 0.5 ? `rgba(255,255,255,${alpha})` : `rgba(52,66,82,${alpha})`;
    cCtx.fillRect(x, y, 1, len);
  }

  // Matte anti-glare nose/spine strip
  cCtx.fillStyle = '#1e252e';
  cCtx.fillRect(0, 0, size, 44);
  rCtx.fillStyle = '#bdbdbd';
  rCtx.fillRect(0, 0, rSize, 22);

  // Secondary charcoal trim stripe
  cCtx.fillStyle = '#2d3744';
  cCtx.fillRect(0, 46, size, 16);

  // Vibrant coral-vermilion interceptor racing livery
  const drawStripe = (y, height, color, edgeColor) => {
    cCtx.fillStyle = edgeColor;
    cCtx.fillRect(0, y - 4, size, height + 8);
    cCtx.fillStyle = color;
    cCtx.fillRect(0, y, size, height);
    rCtx.fillStyle = '#424242';
    rCtx.fillRect(0, y / 2, rSize, Math.max(2, height / 2));
  };

  drawStripe(194, 42, '#f24e29', '#be3012');
  drawStripe(246, 12, '#1f2935', '#f1f5f9');

  // High-contrast diagonal chevron band
  cCtx.save();
  cCtx.beginPath();
  cCtx.rect(0, 738, size, 72);
  cCtx.clip();
  cCtx.fillStyle = '#1e2733';
  cCtx.fillRect(0, 738, size, 72);
  cCtx.fillStyle = '#f24e29';
  for (let x = -80; x < size + 80; x += 64) {
    cCtx.beginPath();
    cCtx.moveTo(x, 810);
    cCtx.lineTo(x + 28, 738);
    cCtx.lineTo(x + 50, 738);
    cCtx.lineTo(x + 22, 810);
    cCtx.closePath();
    cCtx.fill();
  }
  cCtx.restore();

  // Aft titanium / afterburner soot weathering streaks
  for (let i = 0; i < 72; i++) {
    const x = rand() * size;
    const w = 4 + rand() * 22;
    const h = 90 + rand() * 195;
    const grad = cCtx.createLinearGradient(0, size - h, 0, size);
    grad.addColorStop(0, 'rgba(34, 40, 48, 0.0)');
    grad.addColorStop(0.6, `rgba(34, 40, 48, ${0.06 + rand() * 0.1})`);
    grad.addColorStop(1, `rgba(22, 26, 32, ${0.24 + rand() * 0.18})`);
    cCtx.fillStyle = grad;
    cCtx.fillRect(x, size - h, w, h);

    const rGrad = rCtx.createLinearGradient(0, (size - h) / 2, 0, rSize);
    rGrad.addColorStop(0, 'rgba(180, 180, 180, 0.0)');
    rGrad.addColorStop(1, 'rgba(210, 210, 210, 0.36)');
    rCtx.fillStyle = rGrad;
    rCtx.fillRect(x / 2, (size - h) / 2, Math.max(1, w / 2), h / 2);
  }

  // Crisp recessed panel seams
  cCtx.strokeStyle = 'rgba(36, 46, 58, 0.56)';
  cCtx.lineWidth = 2;
  bCtx.strokeStyle = '#323232';
  bCtx.lineWidth = 2.6;
  rCtx.strokeStyle = '#a4a4a4';
  rCtx.lineWidth = 1.2;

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

  // Inspection hatches & aerospace warning stencils
  const hatches = [
    [150, 420, 74, 56],
    [660, 420, 82, 56],
    [295, 675, 58, 44],
    [805, 670, 68, 46]
  ];
  for (const [hx, hy, hw, hh] of hatches) {
    cCtx.strokeStyle = 'rgba(42, 54, 68, 0.5)';
    cCtx.lineWidth = 1.6;
    cCtx.strokeRect(hx, hy, hw, hh);
    bCtx.strokeStyle = '#3a3a3a';
    bCtx.lineWidth = 2;
    bCtx.strokeRect(hx, hy, hw, hh);
    cCtx.fillStyle = 'rgba(242, 78, 41, 0.78)';
    cCtx.fillRect(hx + 8, hy + 8, 14, 4);
  }

  // Rivet rows along every major panel seam
  const drawRivet = (x, y) => {
    cCtx.fillStyle = 'rgba(42, 52, 64, 0.36)';
    cCtx.fillRect(x - 1, y - 1, 2.2, 2.2);
    bCtx.fillStyle = '#484848';
    bCtx.fillRect(x - 1.2, y - 1.2, 2.4, 2.4);
    bCtx.fillStyle = '#a6a6a6';
    bCtx.fillRect(x - 0.5, y + 1.0, 1.5, 1.0);
  };

  for (let i = 1; i < xSplits.length - 1; i++) {
    const x = xSplits[i];
    for (let y = 16; y < size - 16; y += 26) {
      drawRivet(x - 6, y);
      drawRivet(x + 6, y);
    }
  }
  for (let i = 1; i < ySplits.length - 1; i++) {
    const y = ySplits[i];
    for (let x = 16; x < size - 16; x += 26) {
      drawRivet(x, y - 6);
      drawRivet(x, y + 6);
    }
  }

  // Wingtip high-visibility flash bars
  cCtx.fillStyle = '#f24e29';
  cCtx.fillRect(0, 916, 184, 28);
  cCtx.fillRect(size - 184, 916, 184, 28);

  return {
    aircraftMap: configureTexture(THREE, colorCanvas, { srgb: true, repeat: false, anisotropy: 8 }),
    aircraftBump: configureTexture(THREE, bumpCanvas, { srgb: false, repeat: false, anisotropy: 8 }),
    aircraftRoughness: configureTexture(THREE, roughCanvas, { srgb: false, repeat: false, anisotropy: 4 })
  };
}

/**
 * Generates neutral-luminance tileable geological cliff/canyon wall maps
 * so vertex colors tint cleanly to limestone, basalt, red sandstone, and glacier ice.
 */
function buildWallTextures(THREE) {
  const size = 512;
  const rSize = 256;

  const colorCanvas = makeCanvas(size, size);
  const cCtx = colorCanvas.getContext('2d');
  const cImg = cCtx.createImageData(size, size);

  const bumpCanvas = makeCanvas(size, size);
  const bCtx = bumpCanvas.getContext('2d');
  const bImg = bCtx.createImageData(size, size);

  const roughCanvas = makeCanvas(rSize, rSize);
  const rCtx = roughCanvas.getContext('2d');
  const rImg = rCtx.createImageData(rSize, rSize);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      // Gentle horizontal sedimentary bedding warp (no sharp closed contours)
      const warp =
        (tileableFbm(u, v, 2, 2, 3, 19) - 0.5) * 0.11 +
        Math.sin(u * Math.PI * 2 * 2 + 0.7) * 0.018;
      const vw = ((v + warp) % 1 + 1) % 1;

      // Layered geological strata with natural asymmetric bevel shading
      const s1 = Math.sin(vw * Math.PI * 2 * 4 + 0.4);
      const s2 = Math.sin(vw * Math.PI * 2 * 9 + 1.5);
      const s3 = Math.sin(vw * Math.PI * 2 * 19 + 2.8);
      const s4 = Math.sin(vw * Math.PI * 2 * 37 + 0.9);
      const strataVal = s1 * 0.38 + s2 * 0.28 + s3 * 0.19 + s4 * 0.1;
      const strataN = Math.min(1, Math.max(0, strataVal * 0.5 + 0.5));

      // Subtle directional bedding ledge lip (top edge slightly brighter, underside gently recessed)
      const shelfGrad =
        Math.cos(vw * Math.PI * 2 * 9 + 1.5) * 0.055 +
        Math.cos(vw * Math.PI * 2 * 19 + 2.8) * 0.032;

      // Soft broad organic rock albedo variation & tactile mineral grain
      const macro = tileableFbm(u, v, 4, 3, 4, 107);
      const mid = tileableFbm(u, vw, 8, 6, 3, 223);
      const grain = tileableFbm(u, v, 18, 18, 2, 263);

      // Very gentle broad vertical rainwater weathering wash (low-contrast, never sharp lines)
      const wash = tileableFbm(u, v * 0.5, 6, 2, 3, 389);
      const washShade = 1.0 - Math.max(0, wash - 0.48) * 0.24;

      // Soft recessed sedimentary pocket modulation (multiplicative, zero dark spaghetti loops)
      const pocket = Math.pow(Math.max(0, 0.55 - strataN), 1.6) * 0.16;

      // Bright neutral grey centered near ~212 so all 5 biome vertex palettes tint cleanly & vividly
      const baseLum =
        0.78 +
        (strataN - 0.5) * 0.22 +
        shelfGrad +
        (macro - 0.5) * 0.16 +
        (mid - 0.5) * 0.12 +
        (grain - 0.5) * 0.1 -
        pocket;
      const shade = Math.min(1.0, Math.max(0.56, baseLum * washShade));
      const lum = clampByte(shade * 246);

      const idx = (y * size + x) * 4;
      cImg.data[idx] = lum;
      cImg.data[idx + 1] = lum;
      cImg.data[idx + 2] = lum;
      cImg.data[idx + 3] = 255;

      // Tactile matching bump height (strata shelves + broad slabs + fine mineral grit)
      const h =
        128 +
        (strataN - 0.5) * 86 +
        (macro - 0.5) * 48 +
        (mid - 0.5) * 34 +
        (grain - 0.5) * 38;
      const hb = clampByte(h);
      bImg.data[idx] = hb;
      bImg.data[idx + 1] = hb;
      bImg.data[idx + 2] = hb;
      bImg.data[idx + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  for (let y = 0; y < rSize; y++) {
    const v = y / rSize;
    for (let x = 0; x < rSize; x++) {
      const u = x / rSize;
      const n = tileableFbm(u, v, 6, 6, 3, 751);
      const strataR = Math.sin(v * Math.PI * 2 * 6) * 0.08;
      const rv = clampByte((0.76 + (n - 0.5) * 0.24 + strataR) * 255);
      const idx = (y * rSize + x) * 4;
      rImg.data[idx] = rv;
      rImg.data[idx + 1] = rv;
      rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }
  rCtx.putImageData(rImg, 0, 0);

  const wallMap = configureTexture(THREE, colorCanvas, { srgb: true, repeat: true, anisotropy: 4 });
  const wallBump = configureTexture(THREE, bumpCanvas, { srgb: false, repeat: true, anisotropy: 4 });
  const wallRoughness = configureTexture(THREE, roughCanvas, { srgb: false, repeat: true, anisotropy: 4 });

  return {
    wallMap,
    wallBump,
    wallRoughness,
    // Backward/peer aliases pointing to the same neutral-luminance GPU textures
    rockMap: wallMap,
    rockBump: wallBump,
    rockRoughness: wallRoughness
  };
}

/**
 * Generates weathered architectural concrete & riveted steel bridge textures.
 */
function buildBridgeTextures(THREE) {
  const size = 512;
  const rand = mulberry32(9021);

  const colorCanvas = makeCanvas(size, size);
  const cCtx = colorCanvas.getContext('2d');

  const bumpCanvas = makeCanvas(size, size);
  const bCtx = bumpCanvas.getContext('2d');

  cCtx.fillStyle = '#cfcec8';
  cCtx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  const blockH = 128;
  const blockW = 256;
  for (let row = 0; row < size / blockH; row++) {
    const offset = row % 2 === 0 ? 0 : 128;
    for (let col = -1; col <= size / blockW; col++) {
      const bx = col * blockW + offset;
      const by = row * blockH;
      const delta = (rand() - 0.5) * 20;
      const lum = clampByte(206 + delta);
      cCtx.fillStyle = `rgb(${lum + 2}, ${lum + 1}, ${lum - 4})`;
      cCtx.fillRect(bx + 1, by + 1, blockW - 2, blockH - 2);

      const bv = clampByte(128 + (rand() - 0.5) * 18);
      bCtx.fillStyle = `rgb(${bv}, ${bv}, ${bv})`;
      bCtx.fillRect(bx + 2, by + 2, blockW - 4, blockH - 4);
    }
  }

  for (let i = 0; i < 3800; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const s = 1 + rand() * 2.4;
    const light = rand() > 0.48;
    cCtx.fillStyle = light ? 'rgba(245,243,238,0.16)' : 'rgba(62,64,62,0.12)';
    cCtx.fillRect(x, y, s, s);
    bCtx.fillStyle = light ? 'rgba(175,175,175,0.22)' : 'rgba(92,92,92,0.22)';
    bCtx.fillRect(x, y, s, s);
  }

  cCtx.strokeStyle = 'rgba(56, 60, 62, 0.5)';
  cCtx.lineWidth = 2;
  bCtx.strokeStyle = '#383838';
  bCtx.lineWidth = 3;
  for (let y = 0; y <= size; y += blockH) {
    cCtx.beginPath();
    cCtx.moveTo(0, y);
    cCtx.lineTo(size, y);
    cCtx.stroke();
    bCtx.beginPath();
    bCtx.moveTo(0, y);
    bCtx.lineTo(size, y);
    bCtx.stroke();
  }
  for (let row = 0; row < size / blockH; row++) {
    const offset = row % 2 === 0 ? 0 : 128;
    const y0 = row * blockH;
    for (let x = offset; x < size; x += blockW) {
      cCtx.beginPath();
      cCtx.moveTo(x, y0);
      cCtx.lineTo(x, y0 + blockH);
      cCtx.stroke();
      bCtx.beginPath();
      bCtx.moveTo(x, y0);
      bCtx.lineTo(x, y0 + blockH);
      bCtx.stroke();
    }
  }

  const bandY = 236;
  const bandH = 40;
  cCtx.fillStyle = '#47525b';
  cCtx.fillRect(0, bandY, size, bandH);
  cCtx.fillStyle = '#606d77';
  cCtx.fillRect(0, bandY + 3, size, 6);
  cCtx.fillStyle = '#2d343a';
  cCtx.fillRect(0, bandY + bandH - 5, size, 5);
  bCtx.fillStyle = '#b4b4b4';
  bCtx.fillRect(0, bandY, size, bandH);

  for (let x = 16; x < size; x += 32) {
    cCtx.fillStyle = '#2e363c';
    cCtx.beginPath();
    cCtx.arc(x, bandY + 12, 3, 0, Math.PI * 2);
    cCtx.arc(x, bandY + bandH - 12, 3, 0, Math.PI * 2);
    cCtx.fill();
    bCtx.fillStyle = '#e5e5e5';
    bCtx.beginPath();
    bCtx.arc(x, bandY + 12, 3.2, 0, Math.PI * 2);
    bCtx.arc(x, bandY + bandH - 12, 3.2, 0, Math.PI * 2);
    bCtx.fill();
  }

  return {
    bridgeMap: configureTexture(THREE, colorCanvas, { srgb: true, repeat: true, anisotropy: 4 }),
    bridgeBump: configureTexture(THREE, bumpCanvas, { srgb: false, repeat: true, anisotropy: 4 })
  };
}

/**
 * Generates crisp architectural skyscraper glass facade + paired lit window emissive map.
 * Clusters of warm amber, cool white, and cyan lit offices/apartments for Neon Strait!
 */
function buildCityWindowTextures(THREE) {
  const size = 512;
  const rand = mulberry32(7717);

  const colorCanvas = makeCanvas(size, size);
  const cCtx = colorCanvas.getContext('2d');

  const emissiveCanvas = makeCanvas(size, size);
  const eCtx = emissiveCanvas.getContext('2d');

  // Deep reflective curtain-wall slate glass base
  cCtx.fillStyle = '#182433';
  cCtx.fillRect(0, 0, size, size);

  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, size, size);

  const cols = 16;
  const rows = 32;
  const cellW = size / cols;
  const cellH = size / rows;

  const palettes = [
    ['#ffcf87', '#ffb15a'], // warm office amber
    ['#fff3d6', '#ffdca3'], // soft incandescent white
    ['#80f2ff', '#2de2e6'], // crisp cyan tech floor
    ['#dbeeff', '#9ed4ff']  // cool fluorescent daylight
  ];

  // Floor-level activity clusters (makes skyscrapers feel genuinely inhabited)
  for (let r = 0; r < rows; r++) {
    const isMechanical = r === 7 || r === 15 || r === 23;
    const floorActivity = isMechanical ? 0.08 : 0.25 + rand() * 0.55;
    const floorPalette = palettes[Math.floor(rand() * palettes.length)];
    const y = r * cellH;

    // Horizontal structural spandrel beam
    cCtx.fillStyle = isMechanical ? '#111924' : '#243447';
    cCtx.fillRect(0, y, size, 3);

    for (let c = 0; c < cols; c++) {
      const x = c * cellW;
      const wx = x + 3;
      const wy = y + 4;
      const ww = cellW - 6;
      const wh = cellH - 6;

      // Subtle glass pane reflection tint
      const refl = 0.7 + rand() * 0.5;
      const gr = clampByte(24 * refl);
      const gg = clampByte(42 * refl);
      const gb = clampByte(62 * refl);
      cCtx.fillStyle = `rgb(${gr}, ${gg}, ${gb})`;
      cCtx.fillRect(wx, wy, ww, wh);

      // Vertical mullion highlight
      cCtx.fillStyle = '#2d4158';
      cCtx.fillRect(x, y, 1.5, cellH);

      // Lit window cluster check
      const clusterNoise = tileableValueNoise(c / cols, r / rows, 4, 8, 991);
      const litChance = floorActivity * (0.55 + clusterNoise * 0.7);
      if (rand() < litChance) {
        const useAlt = rand() < 0.22;
        const pal = useAlt ? palettes[Math.floor(rand() * palettes.length)] : floorPalette;
        const grad = eCtx.createLinearGradient(wx, wy, wx, wy + wh);
        grad.addColorStop(0, pal[0]);
        grad.addColorStop(1, pal[1]);

        const intensity = 0.55 + rand() * 0.45;
        eCtx.save();
        eCtx.globalAlpha = intensity;
        eCtx.fillStyle = grad;
        eCtx.fillRect(wx + 0.5, wy + 0.5, ww - 1, wh - 1);

        // Occasional horizontal blinds break
        if (rand() < 0.28) {
          eCtx.fillStyle = '#000000';
          eCtx.globalAlpha = 0.4;
          eCtx.fillRect(wx, wy, ww, wh * 0.42);
        }
        eCtx.restore();

        // Mirror lit tint softly in albedo too
        cCtx.save();
        cCtx.globalAlpha = 0.35 * intensity;
        cCtx.fillStyle = pal[0];
        cCtx.fillRect(wx, wy, ww, wh);
        cCtx.restore();
      }
    }

    // Subtle glowing crown accent line on penthouse/mechanical tier
    if (r === 0 || r === 15) {
      eCtx.fillStyle = r === 0 ? 'rgba(62, 232, 245, 0.7)' : 'rgba(255, 168, 84, 0.45)';
      eCtx.fillRect(0, y + 1, size, 2);
    }
  }

  return {
    cityWindowMap: configureTexture(THREE, colorCanvas, { srgb: true, repeat: true, anisotropy: 4 }),
    cityWindowEmissive: configureTexture(THREE, emissiveCanvas, { srgb: true, repeat: true, anisotropy: 4 })
  };
}

/**
 * Generates a seamlessly tileable multi-octave periodic ocean normal map (512x512).
 * Strict integer wave frequencies guarantee zero tile seams.
 */
function buildWaterNormal(THREE) {
  const size = 512;
  const heights = new Float32Array(size * size);

  const waves = [
    { kx: 2, ky: 1, amp: 0.44, phase: 0.2 },
    { kx: -1, ky: 3, amp: 0.36, phase: 1.7 },
    { kx: 3, ky: -2, amp: 0.26, phase: 3.1 },
    { kx: 5, ky: 2, amp: 0.19, phase: 0.8 },
    { kx: -4, ky: 5, amp: 0.16, phase: 2.3 },
    { kx: 7, ky: -5, amp: 0.12, phase: 4.5 },
    { kx: 9, ky: 4, amp: 0.09, phase: 1.1 },
    { kx: -6, ky: -9, amp: 0.075, phase: 5.2 },
    { kx: 13, ky: -7, amp: 0.055, phase: 2.9 },
    { kx: -11, ky: 12, amp: 0.045, phase: 0.4 },
    { kx: 19, ky: 11, amp: 0.03, phase: 3.8 },
    { kx: -17, ky: -15, amp: 0.025, phase: 5.6 }
  ];

  const TAU = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      let h = 0;
      for (let i = 0; i < waves.length; i++) {
        const w = waves[i];
        const arg = TAU * (w.kx * u + w.ky * v) + w.phase;
        const s = Math.sin(arg);
        h += w.amp * (s + 0.22 * s * s);
      }
      h += (tileableFbm(u, v, 16, 16, 2, 607) - 0.5) * 0.32;
      heights[y * size + x] = h;
    }
  }

  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const strength = 3.85;

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;

      const dX = (heights[y * size + xp] - heights[y * size + xm]) * strength;
      const dY = (heights[yp * size + x] - heights[ym * size + x]) * strength;

      const nx = -dX;
      const ny = -dY;
      const nz = 1.0;
      const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + nz * nz);

      const idx = (y * size + x) * 4;
      img.data[idx] = clampByte((nx * invLen * 0.5 + 0.5) * 255);
      img.data[idx + 1] = clampByte((ny * invLen * 0.5 + 0.5) * 255);
      img.data[idx + 2] = clampByte((nz * invLen * 0.5 + 0.5) * 255);
      img.data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return configureTexture(THREE, canvas, {
    srgb: false,
    repeat: true,
    anisotropy: 4
  });
}

/**
 * Generates an organic lacy coastal surf foam texture (256x256 seamless repeat)
 * blending cellular Worley ridges with fBm bubbles.
 */
function buildFoamMap(THREE) {
  const size = 256;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Gentle domain warp breaks up any tiling or geometric polygon lines
      const wu = (u + (tileableFbm(u, v, 4, 4, 2, 131) - 0.5) * 0.09 + 1) % 1;
      const wv = (v + (tileableFbm(u, v, 4, 4, 2, 257) - 0.5) * 0.09 + 1) % 1;

      // Elongated wind-swept wave crest wisps + fine organic sea-spray bubbles
      const macro = tileableFbm(wu, wv, 3, 7, 3, 409);
      const mid = tileableFbm(wu, wv, 6, 12, 3, 617);
      const fine = tileableFbm(u, v, 16, 16, 2, 829);

      // Soft undulating crest wisps (never giant Voronoi cracks)
      const wispWave = Math.pow(Math.max(0, Math.sin((wv * 4.0 + macro * 1.6) * Math.PI * 2) * 0.5 + 0.5), 4.0);
      const density = macro * 0.42 + mid * 0.34 + fine * 0.24 + wispWave * 0.26;

      // Balanced high threshold so organic lacy streaks cover ~15-18% of the tile cleanly
      const raw = (density - 0.65) / 0.21;
      const clamped = raw < 0 ? 0 : raw > 1 ? 1 : raw;
      const lacy = clamped * clamped * (3 - 2 * clamped);
      // Soft feather into zero while keeping lacy crest cores crisp pure white
      const mask = Math.min(1, Math.max(0, lacy * (0.62 + 0.52 * fine)));
      const val = clampByte(mask * 255);

      const idx = (y * size + x) * 4;
      img.data[idx] = val;
      img.data[idx + 1] = val;
      img.data[idx + 2] = val;
      img.data[idx + 3] = val;
    }
  }

  ctx.putImageData(img, 0, 0);
  return configureTexture(THREE, canvas, {
    srgb: true,
    repeat: true,
    anisotropy: 4
  });
}

/**
 * Generates a vertical cascading waterfall curtain texture (256x256 seamless repeat)
 * with bright aerated water streaks for scrolling TSL UVs.
 */
function buildWaterfallMap(THREE) {
  const size = 256;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      // High-aspect vertical velocity streaks with wispy translucent gaps
      const s1 = tileableFbm(u, v, 12, 3, 3, 509);
      const s2 = tileableFbm(u, v, 24, 4, 2, 613);
      const s3 = tileableFbm(u, v, 6, 2, 2, 719);
      const core = Math.min(1, Math.max(0, s1 * 0.56 + s2 * 0.44 + (s3 - 0.5) * 0.28 - 0.08));
      const foamCrest = Math.pow(Math.min(1, core * 1.12), 1.45);

      // Gentle falling surge bands
      const pulse = 0.58 + 0.42 * Math.sin((v * 2 + s1 * 0.55) * Math.PI * 2);
      // Soft feathered horizontal edges so waterfall blends organically against cliff basalt
      const edgeNoise = (s3 - 0.5) * 0.14;
      const uDist = Math.max(0, Math.min(1, Math.sin(u * Math.PI) + edgeNoise));
      const edge = Math.pow(uDist, 1.85);
      // Subtle translucent wispy gaps between aerated water curtains
      const streakAlpha = Math.pow(Math.min(1, core * 1.25), 1.15) * (0.62 + 0.38 * pulse);
      const alphaRaw = Math.min(0.92, Math.max(0, streakAlpha * edge));

      const idx = (y * size + x) * 4;
      // Crisp glacial aqua-cyan deep sheet -> bright aerated white foam cores
      img.data[idx] = clampByte(118 + foamCrest * 134);
      img.data[idx + 1] = clampByte(198 + foamCrest * 55);
      img.data[idx + 2] = clampByte(224 + foamCrest * 31);
      img.data[idx + 3] = clampByte(alphaRaw * 255);
    }
  }

  ctx.putImageData(img, 0, 0);
  return configureTexture(THREE, canvas, {
    srgb: true,
    repeat: true,
    anisotropy: 2
  });
}

/**
 * Generates a soft radial alpha sprite (128x128) for smoke, spray, clouds, and glow.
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

  return configureTexture(THREE, canvas, {
    srgb: true,
    repeat: false,
    anisotropy: 1
  });
}

/**
 * Generates a sleek elongated horizontal spark/streak sprite (128x32)
 * for wingtip scrape sparks, explosion embers, and speed lines.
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

  // Bright needle core
  const coreGrad = ctx.createLinearGradient(12, h / 2, w - 6, h / 2);
  coreGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
  coreGrad.addColorStop(0.6, 'rgba(255, 255, 255, 0.95)');
  coreGrad.addColorStop(0.88, 'rgba(255, 255, 255, 1.0)');
  coreGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = coreGrad;
  ctx.fillRect(10, h / 2 - 2, w - 16, 4);

  return configureTexture(THREE, canvas, {
    srgb: true,
    repeat: false,
    anisotropy: 1
  });
}

/**
 * Generates a crisp glowing shockwave / ripple ring texture (256x256).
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

  return configureTexture(THREE, canvas, {
    srgb: true,
    repeat: false,
    anisotropy: 2
  });
}

/**
 * Creates a WebGPU-safe procedural equirectangular sky/sun/horizon environment map.
 * Works directly as `scene.environment` under WebGPURenderer (and WebGL2 fallback)
 * without GLSL ShaderMaterial or pre-init PMREM warnings.
 */
export function createEnvMap(renderer, THREE) {
  const w = 512;
  const h = 256;
  const canvas = makeCanvas(w, h);
  const ctx = canvas.getContext('2d');

  // Vivid royal-azure sky -> luminous sky blue -> aqua-cream horizon -> crystal sapphire ocean
  const skyGrad = ctx.createLinearGradient(0, 0, 0, h);
  skyGrad.addColorStop(0.0, '#0c63d4');
  skyGrad.addColorStop(0.24, '#3a9df0');
  skyGrad.addColorStop(0.45, '#bce8fc');
  skyGrad.addColorStop(0.50, '#eef9ff');
  skyGrad.addColorStop(0.54, '#08c9d6');
  skyGrad.addColorStop(0.68, '#0572b8');
  skyGrad.addColorStop(1.0, '#024685');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, w, h);

  // Bright pure-white cumulus cloud banks for crisp curved canopy reflections
  const clouds = [
    { x: 0.18, y: 0.34, rx: 0.14, ry: 0.06, a: 0.72 },
    { x: 0.44, y: 0.36, rx: 0.12, ry: 0.045, a: 0.56 },
    { x: 0.74, y: 0.31, rx: 0.16, ry: 0.06, a: 0.74 },
    { x: 0.90, y: 0.38, rx: 0.10, ry: 0.04, a: 0.58 }
  ];
  for (const cl of clouds) {
    ctx.save();
    ctx.translate(cl.x * w, cl.y * h);
    ctx.scale(cl.rx * w, cl.ry * h);
    const cg = ctx.createRadialGradient(0, -0.15, 0, 0, 0, 1);
    cg.addColorStop(0, `rgba(255, 255, 255, ${cl.a})`);
    cg.addColorStop(0.65, `rgba(232, 246, 255, ${cl.a * 0.65})`);
    cg.addColorStop(1, 'rgba(130, 180, 232, 0)');
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Bright top-right golden-white sun lobe for jewel-like cockpit canopy highlights
  const sunX = w * 0.68;
  const sunY = h * 0.28;
  const sunHalo = ctx.createRadialGradient(sunX, sunY, 2, sunX, sunY, w * 0.16);
  sunHalo.addColorStop(0.0, 'rgba(255, 255, 245, 1.0)');
  sunHalo.addColorStop(0.14, 'rgba(255, 246, 210, 0.94)');
  sunHalo.addColorStop(0.38, 'rgba(255, 224, 152, 0.38)');
  sunHalo.addColorStop(1.0, 'rgba(255, 220, 148, 0.0)');
  ctx.fillStyle = sunHalo;
  ctx.fillRect(0, 0, w, h);

  // Opposite vivid aqua-cyan sky rim lobe
  const rimX = w * 0.18;
  const rimY = h * 0.44;
  const rimGlow = ctx.createRadialGradient(rimX, rimY, 4, rimX, rimY, w * 0.2);
  rimGlow.addColorStop(0.0, 'rgba(125, 236, 255, 0.65)');
  rimGlow.addColorStop(1.0, 'rgba(125, 236, 255, 0.0)');
  ctx.fillStyle = rimGlow;
  ctx.fillRect(0, 0, w, h);

  const envTex = new THREE.CanvasTexture(canvas);
  envTex.colorSpace = THREE.SRGBColorSpace;
  envTex.mapping = THREE.EquirectangularReflectionMapping;
  envTex.needsUpdate = true;

  // Optionally bake through PMREMGenerator only if renderer backend is already initialized
  if (renderer && THREE.PMREMGenerator && renderer._initialized) {
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const rt = pmrem.fromEquirectangular(envTex);
      pmrem.dispose();
      envTex.dispose();
      return { texture: rt.texture, renderTarget: rt };
    } catch {
      // Fallback cleanly to raw equirectangular CanvasTexture (supported natively by WebGPURenderer)
    }
  }

  return { texture: envTex, renderTarget: null };
}

/**
 * Procedural Mediterranean stucco villa facade with dark-green shuttered windows,
 * stone quoins, arched doorway, and weathered cornice shadow band.
 */
function buildVillaFacadeMap(THREE) {
  const size = 256;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');

  // Warm cream stucco base with subtle plaster variation
  ctx.fillStyle = '#efe5d2';
  ctx.fillRect(0, 0, size, size);
  const rand = mulberry32(7319);
  for (let i = 0; i < 600; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 4 + rand() * 14;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,250,240,0.14)' : 'rgba(176,154,122,0.11)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Subtle lower stone plinth & eaves shadow cornice
  ctx.fillStyle = 'rgba(130, 114, 92, 0.42)';
  ctx.fillRect(0, size - 26, size, 26);
  ctx.fillStyle = 'rgba(92, 74, 54, 0.34)';
  ctx.fillRect(0, 0, size, 12);

  // Thin floor string-course molding
  ctx.fillStyle = 'rgba(255, 248, 235, 0.55)';
  ctx.fillRect(0, 124, size, 5);
  ctx.fillStyle = 'rgba(135, 118, 95, 0.25)';
  ctx.fillRect(0, 129, size, 4);

  // Two rows of Mediterranean windows with dark-olive shutters
  const drawWindow = (cx, cy, w, h, withBalcony = false) => {
    const x = cx - w / 2;
    const y = cy - h / 2;
    // Soft stone lintel + sill
    ctx.fillStyle = '#cfc2ab';
    ctx.fillRect(x - 4, y - 5, w + 8, 5);
    ctx.fillRect(x - 5, y + h, w + 10, 5);
    // Dark olive shutters flanking window
    ctx.fillStyle = '#2d4536';
    ctx.fillRect(x - 9, y + 1, 8, h - 1);
    ctx.fillRect(x + w + 1, y + 1, 8, h - 1);
    // Deep recessed glass panes
    ctx.fillStyle = '#1b262e';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = 'rgba(140, 175, 200, 0.22)';
    ctx.fillRect(x + 2, y + 2, w * 0.42, h * 0.44);
    // Window mullion cross
    ctx.fillStyle = '#dcd4c6';
    ctx.fillRect(cx - 1, y, 2, h);
    ctx.fillRect(x, cy - 1, w, 2);

    if (withBalcony) {
      ctx.fillStyle = '#2b2f33';
      ctx.fillRect(x - 6, y + h - 8, w + 12, 2);
      ctx.fillRect(x - 6, y + h + 1, w + 12, 2);
      for (let bx = x - 5; bx <= x + w + 5; bx += 6) {
        ctx.fillRect(bx, y + h - 8, 1.5, 10);
      }
    }
  };

  for (let row = 0; row < 2; row++) {
    const wy = row === 0 ? 64 : 176;
    for (let col = 0; col < 3; col++) {
      const wx = 44 + col * 84;
      if (row === 1 && col === 1) {
        // Arched wooden doorway at ground center
        const dw = 28;
        const dh = 54;
        const dx = wx - dw / 2;
        const dy = size - dh - 4;
        ctx.fillStyle = '#bdb09a';
        ctx.fillRect(dx - 5, dy - 4, dw + 10, dh + 6);
        ctx.fillStyle = '#3d2c22';
        ctx.beginPath();
        ctx.arc(wx, dy + 14, dw / 2, Math.PI, 0);
        ctx.lineTo(dx + dw, dy + dh);
        ctx.lineTo(dx, dy + dh);
        ctx.closePath();
        ctx.fill();
      } else {
        drawWindow(wx, wy, 22, 38, row === 0);
      }
    }
  }

  return configureTexture(THREE, canvas, { srgb: true, repeat: true, anisotropy: 4 });
}

/**
 * Procedural Mediterranean terracotta barrel-tile roof texture.
 */
function buildTerracottaRoofMap(THREE) {
  const size = 256;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const rand = mulberry32(9911);

  ctx.fillStyle = '#a85334';
  ctx.fillRect(0, 0, size, size);

  const cols = 16;
  const rows = 12;
  const cw = size / cols;
  const rh = size / rows;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const shade = rand();
      const red = Math.round(156 + shade * 42);
      const green = Math.round(70 + shade * 28);
      const blue = Math.round(44 + shade * 18);
      const x = c * cw;
      const y = r * rh;

      const grad = ctx.createLinearGradient(x, y, x + cw, y);
      grad.addColorStop(0.0, `rgb(${Math.round(red * 0.65)},${Math.round(green * 0.65)},${Math.round(blue * 0.65)})`);
      grad.addColorStop(0.45, `rgb(${red},${green},${blue})`);
      grad.addColorStop(0.85, `rgb(${Math.min(255, Math.round(red * 1.1))},${Math.min(255, Math.round(green * 1.08))},${blue})`);
      grad.addColorStop(1.0, `rgb(${Math.round(red * 0.58)},${Math.round(green * 0.58)},${Math.round(blue * 0.58)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, cw, rh);

      ctx.fillStyle = 'rgba(42, 18, 12, 0.34)';
      ctx.fillRect(x, y + rh - 2.2, cw, 2.2);
    }
  }

  return configureTexture(THREE, canvas, { srgb: true, repeat: true, anisotropy: 4 });
}

/**
 * Iconic red-and-white horizontal striped coastal lighthouse masonry texture.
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
    ctx.fillStyle = isRed ? '#b62d26' : '#f4efe6';
    ctx.fillRect(0, i * bh, size, bh + 1);
    // Crisp soft edge shadow between bands
    ctx.fillStyle = 'rgba(40, 28, 22, 0.16)';
    ctx.fillRect(0, (i + 1) * bh - 2, size, 2);
  }

  // Subtle vertical coastal weathering & masonry speckle
  for (let i = 0; i < 420; i++) {
    const x = rand() * size;
    const y = rand() * size;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,250,0.08)' : 'rgba(60,48,38,0.09)';
    ctx.fillRect(x, y, 2 + rand() * 5, 6 + rand() * 18);
  }

  // Dark damp stone base skirt
  const baseGrad = ctx.createLinearGradient(0, size * 0.84, 0, size);
  baseGrad.addColorStop(0.0, 'rgba(72, 62, 50, 0.0)');
  baseGrad.addColorStop(1.0, 'rgba(54, 46, 38, 0.65)');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, size * 0.84, size, size * 0.16);

  return configureTexture(THREE, canvas, { srgb: true, repeat: true, anisotropy: 4 });
}

/**
 * Warm weathered ashlar Roman/Mediterranean stone viaduct masonry texture.
 */
function buildStoneViaductMap(THREE) {
  const w = 512;
  const h = 256;
  const canvas = makeCanvas(w, h);
  const ctx = canvas.getContext('2d');
  const rand = mulberry32(3097);

  ctx.fillStyle = '#c2ab86';
  ctx.fillRect(0, 0, w, h);

  const rows = 10;
  const rh = h / rows;
  for (let r = 0; r < rows; r++) {
    const blocks = 10 + (r % 2) * 2;
    const bw = w / blocks;
    const offset = (r % 2) * (bw * 0.5);
    for (let c = -1; c <= blocks; c++) {
      const tone = 0.86 + rand() * 0.24;
      const red = Math.min(255, Math.round(196 * tone));
      const green = Math.min(255, Math.round(170 * tone));
      const blue = Math.min(255, Math.round(132 * tone));
      ctx.fillStyle = `rgb(${red},${green},${blue})`;
      ctx.fillRect(c * bw + offset + 1.5, r * rh + 1.5, bw - 3, rh - 3);
    }
    ctx.fillStyle = 'rgba(78, 62, 42, 0.28)';
    ctx.fillRect(0, r * rh, w, 1.5);
  }

  // Subtle vertical rainwater staining
  for (let i = 0; i < 64; i++) {
    const x = rand() * w;
    const sw = 4 + rand() * 14;
    const g = ctx.createLinearGradient(0, 0, 0, h * (0.4 + rand() * 0.6));
    g.addColorStop(0.0, 'rgba(68, 56, 42, 0.14)');
    g.addColorStop(1.0, 'rgba(68, 56, 42, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, sw, h);
  }

  return configureTexture(THREE, canvas, { srgb: true, repeat: true, anisotropy: 4 });
}

/**
 * Soft feathered volumetric golden sunbeam / god-ray texture sheet.
 */
function buildGodRayMap(THREE) {
  const w = 128;
  const h = 256;
  const canvas = makeCanvas(w, h);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(w, h);
  const d = img.data;

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1); // 0 = top sun source, 1 = bottom fading into mist
    const vertFade = Math.pow(1 - v, 1.45) * smoothstep(Math.min(1, v / 0.14));
    for (let x = 0; x < w; x++) {
      const u = x / (w - 1);
      const edge = Math.pow(Math.sin(u * Math.PI), 2.1);
      const rays =
        0.55 +
        0.25 * Math.sin(u * Math.PI * 7.0 + 0.6) +
        0.20 * Math.cos(u * Math.PI * 13.0 - 0.8);
      const alpha = Math.max(0, Math.min(1, edge * vertFade * rays * 0.82));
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
 * Tileable Voronoi angular facet helper returning nearest cell distances, ID hash, and delta vector.
 */
function tileableFacetCell(u, v, cellsX, cellsY, seed) {
  const x = u * cellsX;
  const y = v * cellsY;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let f1 = 1e9;
  let f2 = 1e9;
  let bestCx = 0;
  let bestCy = 0;
  let bestDx = 0;
  let bestDy = 0;

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = ix + dx;
      const cy = iy + dy;
      // Slightly jittered grid yields crisp angular chiseled stone plates
      const ox = 0.14 + hash2D(cx, cy, cellsX, cellsY, seed) * 0.72;
      const oy = 0.14 + hash2D(cx, cy, cellsX, cellsY, seed + 173) * 0.72;
      const px = cx + ox - x;
      const py = cy + oy - y;
      const d = Math.hypot(px, py);
      if (d < f1) {
        f2 = f1;
        f1 = d;
        bestCx = cx;
        bestCy = cy;
        bestDx = px;
        bestDy = py;
      } else if (d < f2) {
        f2 = d;
      }
    }
  }

  return {
    f1,
    f2,
    edge: f2 - f1,
    idA: hash2D(bestCx, bestCy, cellsX, cellsY, seed + 311),
    idB: hash2D(bestCx, bestCy, cellsX, cellsY, seed + 577),
    idC: hash2D(bestCx, bestCy, cellsX, cellsY, seed + 881),
    dx: bestDx,
    dy: bestDy
  };
}

/**
 * Generates crisp chiseled warm-grey/tan angular rock facets (512x512 repeat)
 * with painted-style sunlit planes, cool blue-violet shadow faces, and sharp ridges.
 */
function buildStylizedCliffTextures(THREE) {
  const size = 512;

  const colorCanvas = makeCanvas(size, size);
  const cCtx = colorCanvas.getContext('2d');
  const cImg = cCtx.createImageData(size, size);

  const bumpCanvas = makeCanvas(size, size);
  const bCtx = bumpCanvas.getContext('2d');
  const bImg = bCtx.createImageData(size, size);

  // Light coming from top-right to match sunDir [0.68, 0.56, -0.47]
  const lx = 0.66;
  const ly = -0.58;
  const lz = 0.48;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      // Very slight angular warp so facet edges stay crisp & hand-sculpted (never blurry stripes)
      const wu = (u + (tileableFbm(u, v, 5, 5, 2, 137) - 0.5) * 0.022 + 1) % 1;
      const wv = (v + (tileableFbm(u, v, 5, 5, 2, 269) - 0.5) * 0.022 + 1) % 1;

      const cMajor = tileableFacetCell(wu, wv, 5, 5, 419);
      const cMinor = tileableFacetCell(wu, wv, 11, 11, 907);

      // Chiseled flat-shaded normal per facet plane
      const majNx = (cMajor.idA - 0.5) * 1.45;
      const majNy = (cMajor.idB - 0.5) * 1.35;
      const majNz = 0.85;
      const majLen = Math.hypot(majNx, majNy, majNz);

      const minNx = (cMinor.idA - 0.5) * 0.85;
      const minNy = (cMinor.idB - 0.5) * 0.85;
      const minNz = 1.0;
      const minLen = Math.hypot(minNx, minNy, minNz);

      const nDotMaj = Math.max(0, Math.min(1, ((majNx / majLen) * lx + (majNy / majLen) * ly + (majNz / majLen) * lz) * 0.85 + 0.34));
      const nDotMin = Math.max(0, Math.min(1, ((minNx / minLen) * lx + (minNy / minLen) * ly + (minNz / minLen) * lz) * 0.72 + 0.38));

      // Blend big bold angular planes with secondary chipped rock faces
      const facetLit = nDotMaj * 0.68 + nDotMin * 0.32;
      // Subtle painted-style step bias for crisp stylized stone readability
      const steppedLit = facetLit * 0.65 + smoothstep(facetLit) * 0.35;

      // Subtle mineral & brushstroke variation
      const brush = (tileableFbm(u, v, 14, 14, 2, 643) - 0.5) * 0.075;
      const plateTilt = (cMajor.dx * lx + cMajor.dy * ly) * 0.14;

      // Crisp crevice AO right in tightest joints + sharp sunlit ridge highlight
      const majorSeam = Math.max(0, 1 - cMajor.edge / 0.055);
      const minorSeam = Math.max(0, 1 - cMinor.edge / 0.048);
      const isCrevice = Math.min(1, majorSeam * 0.72 + minorSeam * 0.28);
      const ridgePop =
        cMajor.edge < 0.11 && cMajor.edge > 0.025 && nDotMaj > 0.56
          ? (1 - Math.abs(cMajor.edge - 0.062) / 0.045) * 0.18
          : 0;

      // Cool blue-violet shadow plane -> warm grey-tan mid -> sunlit sandy-ochre ridge
      const tone = Math.max(0, Math.min(1, steppedLit + plateTilt + brush + ridgePop - isCrevice * 0.24));

      // Interpolate between cool shadow stone (112, 118, 138) -> neutral stone (178, 166, 152) -> sunlit stone (236, 220, 194)
      let r, g, b;
      if (tone < 0.5) {
        const t = tone * 2;
        r = 112 + (178 - 112) * t;
        g = 118 + (166 - 118) * t;
        b = 138 + (152 - 138) * t;
      } else {
        const t = (tone - 0.5) * 2;
        r = 178 + (236 - 178) * t;
        g = 166 + (220 - 166) * t;
        b = 152 + (194 - 152) * t;
      }

      // Slight warm-vs-cool per-facet rock diversity
      const hueShift = (cMajor.idC - 0.5) * 14;
      r = clampByte(r + hueShift * 0.8);
      g = clampByte(g + hueShift * 0.25);
      b = clampByte(b - hueShift * 0.5);

      const idx = (y * size + x) * 4;
      cImg.data[idx] = r;
      cImg.data[idx + 1] = g;
      cImg.data[idx + 2] = b;
      cImg.data[idx + 3] = 255;

      // Sharp faceted bump height plateaus + crisp angular bevel crevices
      const bevelMaj = Math.min(1, cMajor.edge / 0.14);
      const bevelMin = Math.min(1, cMinor.edge / 0.11);
      const plateau = cMajor.idC * 0.58 + cMinor.idC * 0.42;
      const bumpH =
        48 +
        plateau * 116 +
        (bevelMaj * 0.65 + bevelMin * 0.35) * 68 +
        plateTilt * 52 +
        brush * 60;
      const hb = clampByte(bumpH);
      bImg.data[idx] = hb;
      bImg.data[idx + 1] = hb;
      bImg.data[idx + 2] = hb;
      bImg.data[idx + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  return {
    stylizedCliffMap: configureTexture(THREE, colorCanvas, { srgb: true, repeat: true, anisotropy: 4 }),
    stylizedCliffBump: configureTexture(THREE, bumpCanvas, { srgb: false, repeat: true, anisotropy: 4 })
  };
}

/**
 * Generates a crisp feathered tropical palm frond leaf cutout texture (256x128 sRGB + alpha).
 * Deep emerald inner stem fading to luminous golden-lime sunlit leaflet tips.
 */
function buildPalmFrondMap(THREE) {
  const w = 256;
  const h = 128;
  const canvas = makeCanvas(w, h);
  const ctx = canvas.getContext('2d');
  const rand = mulberry32(31415);

  ctx.clearRect(0, 0, w, h);

  // Midrib curve along X (0 = stem base, w = tip)
  const midY = (t) => h * 0.52 - Math.sin(t * Math.PI) * 5.5;

  // Draw feathered leaflets in pairs radiating out and sweeping forward
  const pairs = 24;
  for (let i = 0; i < pairs; i++) {
    const t = 0.05 + (i / (pairs - 1)) * 0.90;
    const bx = t * (w - 8);
    const by = midY(t);
    // Natural arched frond envelope: fuller in the middle, tapered at base and tip
    const env = Math.pow(Math.sin(t * Math.PI), 0.72);
    const lenBase = (16 + 44 * env) * (0.9 + rand() * 0.2);

    for (const side of [-1, 1]) {
      const len = lenBase * (0.92 + rand() * 0.16);
      const sweepX = bx + len * (0.52 + t * 0.42);
      const tipY = by + side * len * (0.86 - t * 0.22);
      const ctrlX = bx + len * 0.26;
      const ctrlY = by + side * len * 0.58;
      const width = (3.4 + 3.2 * env) * (1 - t * 0.25);

      const leafGrad = ctx.createLinearGradient(bx, by, sweepX, tipY);
      const litBoost = t * 0.55 + rand() * 0.2;
      if (litBoost > 0.52) {
        leafGrad.addColorStop(0.0, '#2e8f35');
        leafGrad.addColorStop(0.55, '#59b02b');
        leafGrad.addColorStop(1.0, '#8ad435');
      } else {
        leafGrad.addColorStop(0.0, '#20722c');
        leafGrad.addColorStop(0.52, '#3a9b32');
        leafGrad.addColorStop(1.0, '#72c22c');
      }

      ctx.fillStyle = leafGrad;
      ctx.beginPath();
      ctx.moveTo(bx - width * 0.35, by);
      ctx.quadraticCurveTo(ctrlX - width * 0.45, ctrlY, sweepX, tipY);
      ctx.quadraticCurveTo(ctrlX + width * 0.65, ctrlY - side * width * 0.3, bx + width * 0.75, by);
      ctx.closePath();
      ctx.fill();

      // Subtle bright sunlit spine vein along each leaflet
      ctx.strokeStyle = 'rgba(195, 240, 102, 0.38)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.quadraticCurveTo(ctrlX, ctrlY, sweepX, tipY);
      ctx.stroke();
    }
  }

  // Central golden-olive rachis stem
  const stemGrad = ctx.createLinearGradient(0, h / 2, w, h / 2);
  stemGrad.addColorStop(0.0, '#4f7a29');
  stemGrad.addColorStop(0.55, '#76ab30');
  stemGrad.addColorStop(1.0, '#9cd63a');
  ctx.strokeStyle = stemGrad;
  ctx.lineWidth = 5.2;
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
 * Generates crisp stylized arcade player jet skin (512x512 sRGB) matching the reference hero jet:
 * off-white/pearl fuselage paneling, golden-yellow wing accent bands, crimson-red trim, clean rivets.
 */
function buildPlayerJetMap(THREE) {
  const size = 512;
  const rand = mulberry32(20263);
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');

  // Crisp off-white / pearl base
  ctx.fillStyle = '#eef2f6';
  ctx.fillRect(0, 0, size, size);

  const grad = ctx.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.32)');
  grad.addColorStop(0.5, 'rgba(220, 230, 240, 0.0)');
  grad.addColorStop(1.0, 'rgba(140, 158, 178, 0.16)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const xSplits = [0, 64, 128, 192, 256, 320, 384, 448, 512];
  const ySplits = [0, 64, 124, 192, 256, 320, 388, 452, 512];

  // Clean subtle stylized panel brightness shifts
  for (let yi = 0; yi < ySplits.length - 1; yi++) {
    for (let xi = 0; xi < xSplits.length - 1; xi++) {
      const x = xSplits[xi];
      const y = ySplits[yi];
      const w = xSplits[xi + 1] - x;
      const h = ySplits[yi + 1] - y;
      const lum = clampByte(236 + (rand() - 0.5) * 14);
      ctx.fillStyle = `rgb(${lum - 2}, ${lum}, ${lum + 3})`;
      ctx.fillRect(x + 1, y + 1, w - 2, h - 2);
    }
  }

  // Bold golden-yellow wing accent band (#f5bd1f)
  ctx.fillStyle = '#c48b08';
  ctx.fillRect(0, 122, size, 40);
  ctx.fillStyle = '#f5bd1f';
  ctx.fillRect(0, 125, size, 34);
  // Subtle crisp sunlit sheen inside yellow band
  ctx.fillStyle = 'rgba(255, 246, 178, 0.35)';
  ctx.fillRect(0, 128, size, 7);

  // Bright crimson-red accent trim band (#df2f2b)
  ctx.fillStyle = '#9c1b18';
  ctx.fillRect(0, 168, size, 28);
  ctx.fillStyle = '#df2f2b';
  ctx.fillRect(0, 171, size, 22);

  // Thin crisp slate pinstripe framing livery
  ctx.fillStyle = '#2d3a49';
  ctx.fillRect(0, 200, size, 5);

  // Secondary golden-yellow & crimson rear tip stripe
  ctx.fillStyle = '#f5bd1f';
  ctx.fillRect(0, 418, size, 16);
  ctx.fillStyle = '#df2f2b';
  ctx.fillRect(0, 438, size, 22);

  // Subtle aft nozzle soot wash
  const soot = ctx.createLinearGradient(0, size - 72, 0, size);
  soot.addColorStop(0.0, 'rgba(34, 42, 52, 0.0)');
  soot.addColorStop(1.0, 'rgba(28, 34, 44, 0.24)');
  ctx.fillStyle = soot;
  ctx.fillRect(0, size - 72, size, 72);

  // Crisp stylized recessed panel seams
  ctx.strokeStyle = 'rgba(42, 56, 72, 0.55)';
  ctx.lineWidth = 1.6;
  for (const x of xSplits) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, size);
    ctx.stroke();
  }
  for (const y of ySplits) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
  }

  // Stylized clean rivets flanking seams
  ctx.fillStyle = 'rgba(46, 58, 74, 0.42)';
  for (let i = 1; i < xSplits.length - 1; i++) {
    const x = xSplits[i];
    for (let y = 14; y < size - 14; y += 22) {
      ctx.fillRect(x - 5, y, 2, 2);
      ctx.fillRect(x + 3, y, 2, 2);
    }
  }
  for (let i = 1; i < ySplits.length - 1; i++) {
    const y = ySplits[i];
    for (let x = 14; x < size - 14; x += 22) {
      ctx.fillRect(x, y - 5, 2, 2);
      ctx.fillRect(x, y + 3, 2, 2);
    }
  }

  // Maintenance hatches
  const hatches = [
    [76, 270, 38, 30],
    [336, 270, 40, 30],
    [206, 338, 36, 24]
  ];
  ctx.strokeStyle = 'rgba(38, 50, 66, 0.6)';
  ctx.lineWidth = 1.4;
  for (const [hx, hy, hw, hh] of hatches) {
    ctx.strokeRect(hx, hy, hw, hh);
    ctx.fillStyle = '#df2f2b';
    ctx.fillRect(hx + 5, hy + 5, 8, 3);
  }

  return configureTexture(THREE, canvas, {
    srgb: true,
    repeat: false,
    anisotropy: 8
  });
}

/**
 * Generates clean stylized naval battleship steel hull texture (256x256 repeat sRGB)
 * with riveted plates, portholes, deck lines, and bold crimson diagonal bow stripe.
 */
function buildWarshipHullMap(THREE) {
  const size = 256;
  const rand = mulberry32(8842);
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');

  // Clean battleship steel grey base (#6e7f8e)
  ctx.fillStyle = '#6e7f8e';
  ctx.fillRect(0, 0, size, size);

  // Subtle vertical hull lighting gradient (lighter upper freeboard, deeper lower waterline)
  const hullGrad = ctx.createLinearGradient(0, 0, 0, size);
  hullGrad.addColorStop(0.0, '#8596a6');
  hullGrad.addColorStop(0.65, '#6e7f8e');
  hullGrad.addColorStop(0.76, '#485664');
  hullGrad.addColorStop(1.0, '#36434f');
  ctx.fillStyle = hullGrad;
  ctx.fillRect(0, 0, size, size);

  // Subtle riveted steel armor plates
  const pw = 64;
  const ph = 42;
  for (let row = 0; row < 6; row++) {
    const y = row * ph;
    for (let col = 0; col < 4; col++) {
      const x = col * pw;
      const shade = (rand() - 0.5) * 14;
      ctx.fillStyle = shade > 0 ? `rgba(255,255,255,${shade / 255})` : `rgba(20,30,42,${-shade / 255})`;
      ctx.fillRect(x + 1, y + 1, pw - 2, ph - 2);
      ctx.strokeStyle = 'rgba(34, 46, 58, 0.36)';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(x, y, pw, ph);
    }
  }

  // Crisp upper deck & gunwale trim stripe
  ctx.fillStyle = '#eef3f7';
  ctx.fillRect(0, 14, size, 4);
  ctx.fillStyle = '#2c3947';
  ctx.fillRect(0, 18, size, 3);

  // Bold crimson-red diagonal bow stripe (#df2f2b)
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(46, 0);
  ctx.lineTo(88, 0);
  ctx.lineTo(156, size);
  ctx.lineTo(114, size);
  ctx.closePath();
  ctx.fillStyle = '#df2f2b';
  ctx.fill();
  ctx.strokeStyle = '#9c1b18';
  ctx.lineWidth = 3;
  ctx.stroke();

  // Secondary thinner crimson accent slash
  ctx.beginPath();
  ctx.moveTo(100, 0);
  ctx.lineTo(116, 0);
  ctx.lineTo(184, size);
  ctx.lineTo(168, size);
  ctx.closePath();
  ctx.fillStyle = '#df2f2b';
  ctx.fill();
  ctx.restore();

  // Clean recessed circular naval portholes
  for (let x = 22; x < size; x += 44) {
    for (const py of [58, 108]) {
      ctx.fillStyle = '#25313d';
      ctx.beginPath();
      ctx.arc(x, py, 5.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(220, 232, 242, 0.45)';
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.fillStyle = 'rgba(130, 175, 210, 0.25)';
      ctx.beginPath();
      ctx.arc(x - 1.4, py - 1.4, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Waterline anti-fouling red-grey boot stripe
  ctx.fillStyle = '#4e3538';
  ctx.fillRect(0, 198, size, 12);

  return configureTexture(THREE, canvas, {
    srgb: true,
    repeat: true,
    anisotropy: 4
  });
}

/**
 * Painterly towering billowing cumulus thunderhead cloud bank (512x256 RGBA).
 * Brilliant pure-white sunlit cauliflower crowns + crisp sky-blue shaded undersides!
 */
function buildCloudBankTexture(THREE, seed = 4109, tallCenter = true) {
  const w = 512;
  const h = 256;
  const canvas = makeCanvas(w, h);
  const ctx = canvas.getContext('2d');
  const rand = mulberry32(seed);

  ctx.clearRect(0, 0, w, h);

  const clampLobe = (cx, cy, rx, ry) => {
    const padX = 12;
    const padTop = 14;
    const maxRx = Math.min(rx, w * 0.44);
    const maxRy = Math.min(ry, h * 0.42);
    const safeCx = Math.max(padX + maxRx, Math.min(w - padX - maxRx, cx));
    const safeCy = Math.max(padTop + maxRy, Math.min(h - 14, cy));
    return { cx: safeCx, cy: safeCy, rx: maxRx, ry: maxRy };
  };

  const lobes = [];
  // Broad solid billowing lower cumulus deck (zero hollow arch gap!)
  const baseCount = 14;
  for (let i = 0; i < baseCount; i++) {
    const t = i / (baseCount - 1);
    const edgeFade = Math.sin(t * Math.PI);
    const rx = 28 + edgeFade * 36 + rand() * 14;
    const ry = rx * (0.68 + rand() * 0.22);
    const cx = 56 + t * (w - 112) + (rand() - 0.5) * 18;
    const cy = h * 0.78 - edgeFade * 16 - rand() * 12;
    lobes.push(clampLobe(cx, cy, rx, ry));
  }

  // Towering cauliflower upper domes (strictly inside top margin!)
  const crowns = tallCenter
    ? [
        [0.50, 0.34, 62, 54],
        [0.39, 0.42, 52, 46],
        [0.61, 0.40, 54, 48],
        [0.29, 0.56, 48, 40],
        [0.72, 0.55, 50, 42],
        [0.45, 0.52, 56, 48],
        [0.56, 0.52, 56, 46],
        [0.20, 0.66, 38, 30],
        [0.82, 0.66, 38, 30]
      ]
    : [
        [0.36, 0.46, 56, 46],
        [0.54, 0.42, 60, 48],
        [0.68, 0.52, 50, 40],
        [0.24, 0.58, 44, 34],
        [0.45, 0.56, 54, 42],
        [0.79, 0.66, 38, 30],
        [0.16, 0.68, 34, 26]
      ];
  for (const [ux, uy, rx, ry] of crowns) {
    lobes.push(clampLobe(ux * w, uy * h, rx, ry));
    // Add crisp medium sculpted sub-puffs around each dome crown!
    for (let k = 0; k < 3; k++) {
      const ang = -Math.PI * 0.9 + (k / 2) * Math.PI * 0.8 + (rand() - 0.5) * 0.4;
      const sr = 20 + rand() * 18;
      lobes.push(
        clampLobe(
          ux * w + Math.cos(ang) * rx * 0.62,
          uy * h + Math.sin(ang) * ry * 0.56,
          sr,
          sr * (0.86 + rand() * 0.16)
        )
      );
    }
  }

  // Pass 1: crisp sky-blue cool cloud shadow body
  for (const l of lobes) {
    const g = ctx.createRadialGradient(l.cx, l.cy + l.ry * 0.18, l.rx * 0.08, l.cx, l.cy, Math.max(l.rx, l.ry));
    g.addColorStop(0.0, 'rgba(138, 184, 236, 0.96)');
    g.addColorStop(0.72, 'rgba(122, 172, 228, 0.90)');
    g.addColorStop(1.0, 'rgba(122, 172, 228, 0.0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(l.cx, l.cy + 6, l.rx * 1.04, l.ry * 0.96, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Pass 2: soft periwinkle mid-tone volume
  for (const l of lobes) {
    const g = ctx.createRadialGradient(l.cx + 3, l.cy - l.ry * 0.10, l.rx * 0.08, l.cx, l.cy, Math.max(l.rx, l.ry));
    g.addColorStop(0.0, 'rgba(226, 238, 252, 0.98)');
    g.addColorStop(0.68, 'rgba(182, 212, 244, 0.92)');
    g.addColorStop(1.0, 'rgba(182, 212, 244, 0.0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(l.cx + 2, l.cy, l.rx * 0.95, l.ry * 0.88, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Pass 3: brilliant sunlit pure-white cumulus tops facing upper-right sun!
  for (const l of lobes) {
    const lx = l.cx + l.rx * 0.16;
    const ly = l.cy - l.ry * 0.22;
    const g = ctx.createRadialGradient(lx, ly, l.rx * 0.04, lx, ly, Math.max(l.rx, l.ry) * 0.84);
    g.addColorStop(0.0, 'rgba(255, 255, 253, 1.0)');
    g.addColorStop(0.58, 'rgba(252, 254, 255, 0.90)');
    g.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(lx, ly, l.rx * 0.80, l.ry * 0.72, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Softly mist the lower base edge cleanly into the horizon
  ctx.globalCompositeOperation = 'destination-in';
  const maskGrad = ctx.createLinearGradient(0, 0, 0, h);
  maskGrad.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  maskGrad.addColorStop(0.80, 'rgba(255,255,255,0.96)');
  maskGrad.addColorStop(0.95, 'rgba(255,255,255,0.22)');
  maskGrad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = maskGrad;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'source-over';

  return configureTexture(THREE, canvas, { srgb: true, repeat: false, anisotropy: 2 });
}

/**
 * Rich stylized layered tropical volcanic mountain range silhouette (1024x384 RGBA).
 * Renders sunlit emerald/slate ridges, sharp volcanic spires, and misty turquoise base fade!
 */
function buildVolcanoBackdropTexture(THREE, seed = 8821) {
  const w = 1024;
  const h = 384;
  const canvas = makeCanvas(w, h);
  const ctx = canvas.getContext('2d');
  const rand = mulberry32(seed);

  ctx.clearRect(0, 0, w, h);

  const drawRange = (baseY, peakSpecs, fillTop, fillBot, ridgeCol, mistAlpha) => {
    const pts = [];
    for (let x = 0; x <= w; x += 4) {
      const u = x / w;
      let elev = 0;
      for (const p of peakSpecs) {
        const d = Math.abs(u - p.u) / p.w;
        if (d < 1.0) {
          const ridge = Math.pow(1 - d, p.sharp);
          const jagged =
            Math.sin(u * 48 + p.phase) * 0.06 +
            Math.sin(u * 96 - p.phase * 1.4) * 0.03 +
            Math.cos(u * 170 + p.phase * 0.7) * 0.015;
          elev = Math.max(elev, p.h * Math.max(0, ridge + jagged * ridge));
        }
      }
      pts.push({ x, y: baseY - elev });
    }

    const grad = ctx.createLinearGradient(0, baseY - 290, 0, baseY + 12);
    grad.addColorStop(0.0, fillTop);
    grad.addColorStop(0.55, fillBot);
    grad.addColorStop(1.0, `rgba(148, 214, 240, ${mistAlpha})`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (const pt of pts) ctx.lineTo(pt.x, pt.y);
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();

    // Sunlit right-facing volcanic ridge facets (facing top-right sun!)
    ctx.save();
    ctx.clip();
    ctx.fillStyle = ridgeCol;
    for (const p of peakSpecs) {
      const px = p.u * w;
      const py = baseY - p.h;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px + p.w * w * 0.72, baseY + 20);
      ctx.lineTo(px - p.w * w * 0.08 + (rand() - 0.5) * 18, baseY + 20);
      ctx.closePath();
      ctx.fill();
    }
    // Lush misty green lower volcanic foothills
    const treeGrad = ctx.createLinearGradient(0, baseY - 95, 0, baseY + 6);
    treeGrad.addColorStop(0.0, 'rgba(42, 134, 118, 0.0)');
    treeGrad.addColorStop(0.55, 'rgba(48, 138, 108, 0.36)');
    treeGrad.addColorStop(1.0, 'rgba(130, 206, 224, 0.58)');
    ctx.fillStyle = treeGrad;
    ctx.fillRect(0, baseY - 95, w, 105);
    ctx.restore();
  };

  // Back hazy peaks
  drawRange(
    h - 14,
    [
      { u: 0.16, w: 0.18, h: 165, sharp: 1.45, phase: 1.1 },
      { u: 0.52, w: 0.24, h: 145, sharp: 1.5, phase: 2.3 },
      { u: 0.80, w: 0.20, h: 175, sharp: 1.55, phase: 3.7 }
    ],
    'rgba(88, 148, 206, 0.76)',
    'rgba(104, 166, 214, 0.72)',
    'rgba(182, 224, 248, 0.24)',
    0.15
  );

  // Hero jagged twin-peak tropical volcanic island silhouette
  drawRange(
    h - 6,
    [
      { u: 0.32, w: 0.24, h: 278, sharp: 1.55, phase: 0.5 },
      { u: 0.43, w: 0.17, h: 218, sharp: 1.65, phase: 1.9 },
      { u: 0.67, w: 0.15, h: 122, sharp: 1.5, phase: 2.8 }
    ],
    'rgba(58, 118, 174, 0.94)',
    'rgba(62, 134, 158, 0.94)',
    'rgba(154, 214, 226, 0.32)',
    0.35
  );

  return configureTexture(THREE, canvas, { srgb: true, repeat: false, anisotropy: 2 });
}

/**
 * Thick billowing white cotton puff sprite for curved missile smoke trails & explosions.
 */
function buildSmokeCottonTexture(THREE) {
  const size = 128;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const rand = mulberry32(6617);
  ctx.clearRect(0, 0, size, size);

  const puffs = [
    { x: 64, y: 66, r: 44 },
    { x: 46, y: 58, r: 30 },
    { x: 82, y: 58, r: 32 },
    { x: 64, y: 44, r: 28 },
    { x: 52, y: 78, r: 26 },
    { x: 78, y: 78, r: 24 }
  ];
  for (const p of puffs) {
    const g = ctx.createRadialGradient(p.x + 4, p.y - 6, p.r * 0.1, p.x, p.y, p.r);
    g.addColorStop(0.0, 'rgba(255, 255, 255, 0.95)');
    g.addColorStop(0.58, 'rgba(232, 240, 248, 0.72)');
    g.addColorStop(1.0, 'rgba(205, 220, 236, 0.0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p.x + (rand() - 0.5) * 4, p.y + (rand() - 0.5) * 4, p.r, 0, Math.PI * 2);
    ctx.fill();
  }
  return configureTexture(THREE, canvas, { srgb: true, repeat: false, anisotropy: 1 });
}

/**
 * Generates all procedural textures needed by AERO COAST v3.
 */
export function createTextures(THREE) {
  const aircraft = buildAircraftTextures(THREE);
  const wall = buildWallTextures(THREE);
  const bridge = buildBridgeTextures(THREE);
  const city = buildCityWindowTextures(THREE);
  const stylizedCliff = buildStylizedCliffTextures(THREE);
  const palmFrondMap = buildPalmFrondMap(THREE);
  const playerJetMap = buildPlayerJetMap(THREE);
  const warshipHullMap = buildWarshipHullMap(THREE);
  const waterNormal = buildWaterNormal(THREE);
  const foamMap = buildFoamMap(THREE);
  const waterfallMap = buildWaterfallMap(THREE);
  const softParticle = buildSoftParticle(THREE);
  const sparkStreak = buildSparkStreak(THREE);
  const glowRing = buildGlowRing(THREE);
  const villaFacadeMap = buildVillaFacadeMap(THREE);
  const terracottaRoofMap = buildTerracottaRoofMap(THREE);
  const lighthouseStripeMap = buildLighthouseStripeMap(THREE);
  const stoneViaductMap = buildStoneViaductMap(THREE);
  const godRayMap = buildGodRayMap(THREE);
  const cloudBankTexA = buildCloudBankTexture(THREE, 4109, true);
  const cloudBankTexB = buildCloudBankTexture(THREE, 7283, false);
  const volcanoBackdropTex = buildVolcanoBackdropTexture(THREE, 8821);
  const smokeCottonTex = buildSmokeCottonTexture(THREE);

  const envTargets = [];
  const ownedEnvTextures = [];

  return {
    aircraftMap: aircraft.aircraftMap,
    aircraftBump: aircraft.aircraftBump,
    aircraftRoughness: aircraft.aircraftRoughness,

    stylizedCliffMap: stylizedCliff.stylizedCliffMap,
    stylizedCliffBump: stylizedCliff.stylizedCliffBump,
    palmFrondMap,
    playerJetMap,
    warshipHullMap,

    wallMap: wall.wallMap,
    wallBump: wall.wallBump,
    wallRoughness: wall.wallRoughness,
    rockMap: wall.rockMap,
    rockBump: wall.rockBump,
    rockRoughness: wall.rockRoughness,

    bridgeMap: bridge.bridgeMap,
    bridgeBump: bridge.bridgeBump,

    cityWindowMap: city.cityWindowMap,
    cityWindowEmissive: city.cityWindowEmissive,

    waterNormal,
    foamMap,
    waterfallMap,

    softParticle,
    sparkStreak,
    glowRing,

    villaFacadeMap,
    terracottaRoofMap,
    lighthouseStripeMap,
    stoneViaductMap,
    godRayMap,

    cloudBankTexA,
    cloudBankTexB,
    volcanoBackdropTex,
    smokeCottonTex,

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
    'aircraftMap',
    'aircraftBump',
    'aircraftRoughness',
    'stylizedCliffMap',
    'stylizedCliffBump',
    'palmFrondMap',
    'playerJetMap',
    'warshipHullMap',
    'wallMap',
    'wallBump',
    'wallRoughness',
    'rockMap',
    'rockBump',
    'rockRoughness',
    'bridgeMap',
    'bridgeBump',
    'cityWindowMap',
    'cityWindowEmissive',
    'waterNormal',
    'foamMap',
    'waterfallMap',
    'softParticle',
    'sparkStreak',
    'glowRing',
    'villaFacadeMap',
    'terracottaRoofMap',
    'lighthouseStripeMap',
    'stoneViaductMap',
    'godRayMap',
    'cloudBankTexA',
    'cloudBankTexB',
    'volcanoBackdropTex',
    'smokeCottonTex'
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
