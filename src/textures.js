/**
 * Procedural offscreen canvas PBR textures and PMREM environment map
 * for AERO COAST. Zero external network assets; lightweight for mobile GPUs.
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

function clampByte(n) {
  return n < 0 ? 0 : n > 255 ? 255 : n | 0;
}

function configureTexture(THREE, canvas, options = {}) {
  const {
    srgb = false,
    repeat = false,
    repeatX = 1,
    repeatY = 1,
    anisotropy = 4
  } = options;

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  if (repeat) {
    tex.repeat.set(repeatX, repeatY);
  }
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates paired aircraft albedo (1024), bump (1024), and roughness (512) maps.
 * Designed to look crisp both on curved fuselages and swept planar wings.
 */
function buildAircraftTextures(THREE) {
  const size = 1024;
  const rSize = 512;
  const rand = mulberry32(4109);

  const colorCanvas = makeCanvas(size, size);
  const cCtx = colorCanvas.getContext('2d');

  const bumpCanvas = makeCanvas(size, size);
  const bCtx = bumpCanvas.getContext('2d');

  const roughCanvas = makeCanvas(rSize, rSize);
  const rCtx = roughCanvas.getContext('2d');

  // Base pearl-silver painted aerospace aluminum
  cCtx.fillStyle = '#e4e9ee';
  cCtx.fillRect(0, 0, size, size);

  // Subtle vertical sheen gradient for visual depth along UV
  const baseGrad = cCtx.createLinearGradient(0, 0, 0, size);
  baseGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.14)');
  baseGrad.addColorStop(0.55, 'rgba(220, 228, 236, 0.0)');
  baseGrad.addColorStop(1.0, 'rgba(130, 145, 160, 0.16)');
  cCtx.fillStyle = baseGrad;
  cCtx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  rCtx.fillStyle = '#666666'; // ~0.40 satin paint baseline
  rCtx.fillRect(0, 0, rSize, rSize);

  // Hull plate grid with subtle tonal & roughness shifts per panel
  const xSplits = [0, 118, 256, 390, 512, 634, 768, 906, 1024];
  const ySplits = [0, 128, 240, 384, 512, 640, 772, 896, 1024];

  for (let yi = 0; yi < ySplits.length - 1; yi++) {
    for (let xi = 0; xi < xSplits.length - 1; xi++) {
      const x = xSplits[xi];
      const y = ySplits[yi];
      const w = xSplits[xi + 1] - x;
      const h = ySplits[yi + 1] - y;

      const delta = (rand() - 0.5) * 16;
      const lum = clampByte(228 + delta);
      cCtx.fillStyle = `rgb(${lum - 3}, ${lum}, ${lum + 4})`;
      cCtx.fillRect(x + 1, y + 1, w - 2, h - 2);

      // Slight bump height step per panel
      const bVal = clampByte(128 + (rand() - 0.5) * 12);
      bCtx.fillStyle = `rgb(${bVal}, ${bVal}, ${bVal})`;
      bCtx.fillRect(x + 2, y + 2, w - 4, h - 4);

      // Satin/gloss variation across plates
      const rVal = clampByte(96 + (rand() - 0.5) * 34);
      rCtx.fillStyle = `rgb(${rVal}, ${rVal}, ${rVal})`;
      rCtx.fillRect(x / 2 + 1, y / 2 + 1, w / 2 - 2, h / 2 - 2);
    }
  }

  // Fine brushed directional grain across airframe skin
  for (let i = 0; i < 1100; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 18 + rand() * 70;
    const alpha = 0.018 + rand() * 0.025;
    cCtx.fillStyle = rand() > 0.5 ? `rgba(255,255,255,${alpha})` : `rgba(60,74,88,${alpha})`;
    cCtx.fillRect(x, y, 1, len);
  }

  // Dark anti-glare strip near upper edge band (UV v near top)
  cCtx.fillStyle = '#252c34';
  cCtx.fillRect(0, 0, size, 46);
  rCtx.fillStyle = '#b8b8b8'; // matte anti-glare
  rCtx.fillRect(0, 0, rSize, 24);

  // Subtle racing slate secondary trim band
  cCtx.fillStyle = '#33404d';
  cCtx.fillRect(0, 48, size, 18);

  // Vibrant coral-orange / vermilion aviation livery stripes
  const drawStripe = (y, height, color, edgeColor) => {
    cCtx.fillStyle = edgeColor;
    cCtx.fillRect(0, y - 4, size, height + 8);
    cCtx.fillStyle = color;
    cCtx.fillRect(0, y, size, height);
    // Slightly glossier clearcoat over painted stripe
    rCtx.fillStyle = '#4c4c4c';
    rCtx.fillRect(0, y / 2, rSize, Math.max(2, height / 2));
  };

  drawStripe(196, 36, '#f05028', '#c83b19');
  drawStripe(242, 10, '#2a343f', '#e8edf2');

  // Subtle diagonal chevron markings along mid fuselage band
  cCtx.save();
  cCtx.beginPath();
  cCtx.rect(0, 740, size, 68);
  cCtx.clip();
  cCtx.fillStyle = '#2a3540';
  cCtx.fillRect(0, 740, size, 68);
  cCtx.fillStyle = '#f05028';
  for (let x = -80; x < size + 80; x += 64) {
    cCtx.beginPath();
    cCtx.moveTo(x, 808);
    cCtx.lineTo(x + 26, 740);
    cCtx.lineTo(x + 48, 740);
    cCtx.lineTo(x + 22, 808);
    cCtx.closePath();
    cCtx.fill();
  }
  cCtx.restore();

  // Exhaust / aft weathering streaks near bottom UV band
  for (let i = 0; i < 65; i++) {
    const x = rand() * size;
    const w = 4 + rand() * 20;
    const h = 90 + rand() * 190;
    const grad = cCtx.createLinearGradient(0, size - h, 0, size);
    grad.addColorStop(0, 'rgba(38, 44, 52, 0.0)');
    grad.addColorStop(0.65, `rgba(38, 44, 52, ${0.06 + rand() * 0.1})`);
    grad.addColorStop(1, `rgba(28, 30, 35, ${0.22 + rand() * 0.16})`);
    cCtx.fillStyle = grad;
    cCtx.fillRect(x, size - h, w, h);

    const rGrad = rCtx.createLinearGradient(0, (size - h) / 2, 0, rSize);
    rGrad.addColorStop(0, 'rgba(180, 180, 180, 0.0)');
    rGrad.addColorStop(1, 'rgba(205, 205, 205, 0.35)');
    rCtx.fillStyle = rGrad;
    rCtx.fillRect(x / 2, (size - h) / 2, Math.max(1, w / 2), h / 2);
  }

  // Crisp recessed panel seams
  cCtx.strokeStyle = 'rgba(42, 52, 64, 0.55)';
  cCtx.lineWidth = 2;
  bCtx.strokeStyle = '#363636';
  bCtx.lineWidth = 2.5;
  rCtx.strokeStyle = '#9c9c9c';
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

  // Secondary maintenance hatch lines & rivets
  const hatches = [
    [150, 420, 74, 56],
    [660, 420, 82, 56],
    [295, 675, 58, 44],
    [805, 670, 68, 46]
  ];
  for (const [hx, hy, hw, hh] of hatches) {
    cCtx.strokeStyle = 'rgba(54, 65, 78, 0.48)';
    cCtx.lineWidth = 1.5;
    cCtx.strokeRect(hx, hy, hw, hh);
    bCtx.strokeStyle = '#404040';
    bCtx.lineWidth = 2;
    bCtx.strokeRect(hx, hy, hw, hh);
    // Tiny aviation stencil dot
    cCtx.fillStyle = 'rgba(220, 68, 38, 0.65)';
    cCtx.fillRect(hx + 8, hy + 8, 12, 4);
  }

  // Rivet rows along every major panel seam
  const rivetColorC = 'rgba(52, 62, 74, 0.34)';
  const rivetColorB = '#4f4f4f';
  const rivetHighlightB = '#9a9a9a';

  const drawRivet = (x, y) => {
    cCtx.fillStyle = rivetColorC;
    cCtx.fillRect(x - 1, y - 1, 2.2, 2.2);
    bCtx.fillStyle = rivetColorB;
    bCtx.fillRect(x - 1.2, y - 1.2, 2.4, 2.4);
    bCtx.fillStyle = rivetHighlightB;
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

  // Wingtip / high-visibility decal bars near outer UV edges
  cCtx.fillStyle = '#f05028';
  cCtx.fillRect(0, 916, 180, 26);
  cCtx.fillRect(size - 180, 916, 180, 26);

  // Subtle grime dots along seams
  for (let i = 0; i < 180; i++) {
    const sy = ySplits[1 + Math.floor(rand() * (ySplits.length - 2))];
    const sx = rand() * size;
    cCtx.fillStyle = `rgba(48, 56, 66, ${0.05 + rand() * 0.08})`;
    cCtx.beginPath();
    cCtx.arc(sx, sy + (rand() - 0.5) * 14, 1.5 + rand() * 3.5, 0, Math.PI * 2);
    cCtx.fill();
  }

  return {
    aircraftMap: configureTexture(THREE, colorCanvas, { srgb: true, repeat: false, anisotropy: 8 }),
    aircraftBump: configureTexture(THREE, bumpCanvas, { srgb: false, repeat: false, anisotropy: 8 }),
    aircraftRoughness: configureTexture(THREE, roughCanvas, { srgb: false, repeat: false, anisotropy: 4 })
  };
}

/**
 * Generates seamlessly tileable stratified coastal limestone / basalt maps.
 */
function buildRockTextures(THREE) {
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

      // Warp vertical coordinate slightly for natural sedimentary bedding
      const warp = tileableFbm(u, v, 3, 2, 3, 17) * 0.14;
      const vw = (v + warp) % 1;

      // Layered geological strata
      const strata =
        Math.sin(vw * Math.PI * 2 * 6) * 0.45 +
        Math.sin(vw * Math.PI * 2 * 13 + 1.2) * 0.3 +
        Math.sin(vw * Math.PI * 2 * 27 + 2.7) * 0.15;
      const strataN = strata * 0.5 + 0.5;

      // Multi-scale rock grain & fracturing
      const macro = tileableFbm(u, v, 4, 4, 4, 101);
      const detail = tileableFbm(u, v, 12, 12, 3, 251);
      const crackRaw = Math.abs(tileableFbm(u, v, 6, 10, 3, 389) - 0.5) * 2.0;
      const crevice = Math.pow(1.0 - Math.min(1, crackRaw * 3.2), 2.5);

      // Blend warm coastal limestone ochre with cooler weathered basalt grey
      const warmMix = Math.min(1, Math.max(0, strataN * 0.65 + macro * 0.45 - 0.1));
      const baseR = 98 + warmMix * 90;
      const baseG = 100 + warmMix * 68;
      const baseB = 102 + warmMix * 36;

      // Smooth periodic damp mineral band so vertical tiling stays seamless
      const damp = Math.pow(Math.sin(v * Math.PI), 4) * 0.14 + Math.pow(Math.max(0, Math.sin(v * Math.PI * 2 - 1.2)), 2) * 0.09;
      const dampFactor = 1.0 - Math.min(0.24, damp);

      // Subtle Mediterranean lichen / moss specks on flatter sunlit ridges
      const mossNoise = tileableFbm(u, v, 8, 8, 3, 521);
      const mossMask = mossNoise > 0.68 && crevice < 0.25 && v < 0.62 ? (mossNoise - 0.68) * 1.9 : 0;

      // Crevice darkening + micro variation
      const shade = (0.78 + detail * 0.34 - crevice * 0.42) * dampFactor;

      let r = baseR * shade;
      let g = baseG * shade;
      let b = baseB * shade;

      if (mossMask > 0) {
        const m = Math.min(0.55, mossMask);
        r = r * (1 - m) + 92 * m;
        g = g * (1 - m) + 114 * m;
        b = b * (1 - m) + 66 * m;
      }

      const idx = (y * size + x) * 4;
      cImg.data[idx] = clampByte(r);
      cImg.data[idx + 1] = clampByte(g);
      cImg.data[idx + 2] = clampByte(b);
      cImg.data[idx + 3] = 255;

      // Matching bump height
      const h = 128 + (strataN - 0.5) * 90 + (detail - 0.5) * 70 - crevice * 95;
      const hb = clampByte(h);
      bImg.data[idx] = hb;
      bImg.data[idx + 1] = hb;
      bImg.data[idx + 2] = hb;
      bImg.data[idx + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  // Matte stone roughness map (256x256)
  for (let y = 0; y < rSize; y++) {
    const v = y / rSize;
    for (let x = 0; x < rSize; x++) {
      const u = x / rSize;
      const n = tileableFbm(u, v, 6, 6, 3, 733);
      const damp = Math.pow(Math.sin(v * Math.PI), 4) * 0.12 + Math.pow(Math.max(0, Math.sin(v * Math.PI * 2 - 1.2)), 2) * 0.07;
      const rv = clampByte((0.76 + (n - 0.5) * 0.24 - damp * 0.32) * 255);
      const idx = (y * rSize + x) * 4;
      rImg.data[idx] = rv;
      rImg.data[idx + 1] = rv;
      rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }
  rCtx.putImageData(rImg, 0, 0);

  return {
    rockMap: configureTexture(THREE, colorCanvas, { srgb: true, repeat: true, anisotropy: 4 }),
    rockBump: configureTexture(THREE, bumpCanvas, { srgb: false, repeat: true, anisotropy: 4 }),
    rockRoughness: configureTexture(THREE, roughCanvas, { srgb: false, repeat: true, anisotropy: 4 })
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

  // Weathered coastal concrete base
  cCtx.fillStyle = '#c1c0b9';
  cCtx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  // Concrete aggregate speckle & formwork tonal blocks
  const blockH = 128;
  const blockW = 256;
  for (let row = 0; row < size / blockH; row++) {
    const offset = row % 2 === 0 ? 0 : 128;
    for (let col = -1; col <= size / blockW; col++) {
      const bx = col * blockW + offset;
      const by = row * blockH;
      const delta = (rand() - 0.5) * 20;
      const lum = clampByte(192 + delta);
      cCtx.fillStyle = `rgb(${lum + 2}, ${lum + 1}, ${lum - 5})`;
      cCtx.fillRect(bx + 1, by + 1, blockW - 2, blockH - 2);

      const bv = clampByte(128 + (rand() - 0.5) * 18);
      bCtx.fillStyle = `rgb(${bv}, ${bv}, ${bv})`;
      bCtx.fillRect(bx + 2, by + 2, blockW - 4, blockH - 4);
    }
  }

  // Fine mineral grain
  for (let i = 0; i < 4200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const s = 1 + rand() * 2.5;
    const light = rand() > 0.48;
    cCtx.fillStyle = light ? 'rgba(240,238,230,0.16)' : 'rgba(62,64,62,0.14)';
    cCtx.fillRect(x, y, s, s);
    bCtx.fillStyle = light ? 'rgba(175,175,175,0.22)' : 'rgba(92,92,92,0.22)';
    bCtx.fillRect(x, y, s, s);
  }

  // Rain streaks & salt weathering under deck seams
  for (let i = 0; i < 52; i++) {
    const x = rand() * size;
    const w = 3 + rand() * 14;
    const h = 80 + rand() * 220;
    const y = rand() * (size * 0.45);
    const grad = cCtx.createLinearGradient(0, y, 0, y + h);
    grad.addColorStop(0, `rgba(68, 74, 72, ${0.14 + rand() * 0.14})`);
    grad.addColorStop(1, 'rgba(68, 74, 72, 0)');
    cCtx.fillStyle = grad;
    cCtx.fillRect(x, y, w, h);
  }

  // Formwork expansion seams
  cCtx.strokeStyle = 'rgba(56, 60, 62, 0.55)';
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

  // Riveted steel girder band running horizontally across tile center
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

  // Tie holes & rivets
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

  // Concrete tie-rod recesses
  for (let y = 32; y < size; y += 64) {
    if (y >= bandY - 8 && y <= bandY + bandH + 8) continue;
    for (let x = 64; x < size; x += 128) {
      cCtx.fillStyle = 'rgba(55, 58, 56, 0.45)';
      cCtx.beginPath();
      cCtx.arc(x, y, 3.2, 0, Math.PI * 2);
      cCtx.fill();
      bCtx.fillStyle = '#424242';
      bCtx.beginPath();
      bCtx.arc(x, y, 3.5, 0, Math.PI * 2);
      bCtx.fill();
    }
  }

  return {
    bridgeMap: configureTexture(THREE, colorCanvas, { srgb: true, repeat: true, anisotropy: 4 }),
    bridgeBump: configureTexture(THREE, bumpCanvas, { srgb: false, repeat: true, anisotropy: 4 })
  };
}

/**
 * Generates a seamlessly tileable multi-octave periodic ocean normal map (512x512).
 * Uses integer wave frequencies so opposite edges match with zero seams.
 */
function buildWaterNormal(THREE) {
  const size = 512;
  const heights = new Float32Array(size * size);

  // Sum of directional periodic Gerstner-like wave octaves (strictly integer kx, ky)
  const waves = [
    { kx: 2, ky: 1, amp: 0.42, phase: 0.2 },
    { kx: -1, ky: 3, amp: 0.34, phase: 1.7 },
    { kx: 3, ky: -2, amp: 0.24, phase: 3.1 },
    { kx: 5, ky: 2, amp: 0.17, phase: 0.8 },
    { kx: -4, ky: 5, amp: 0.14, phase: 2.3 },
    { kx: 7, ky: -5, amp: 0.11, phase: 4.5 },
    { kx: 9, ky: 4, amp: 0.08, phase: 1.1 },
    { kx: -6, ky: -9, amp: 0.07, phase: 5.2 },
    { kx: 13, ky: -7, amp: 0.05, phase: 2.9 },
    { kx: -11, ky: 12, amp: 0.04, phase: 0.4 },
    { kx: 19, ky: 11, amp: 0.025, phase: 3.8 },
    { kx: -17, ky: -15, amp: 0.02, phase: 5.6 }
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
        // Slight crest sharpening gives realistic coastal sunlit glints
        const s = Math.sin(arg);
        h += w.amp * (s + 0.18 * s * s);
      }
      // Fine isotropic periodic ripple layer
      h += (tileableFbm(u, v, 16, 16, 2, 607) - 0.5) * 0.28;
      heights[y * size + x] = h;
    }
  }

  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const strength = 2.8;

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
 * Generates a soft radial alpha sprite (128x128) for smoke, spray, clouds, and glow.
 */
function buildSoftParticle(THREE) {
  const size = 128;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const c = size / 2;

  const grad = ctx.createRadialGradient(c, c, 0, c, c, c);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.28, 'rgba(255, 255, 255, 0.78)');
  grad.addColorStop(0.58, 'rgba(255, 255, 255, 0.28)');
  grad.addColorStop(0.84, 'rgba(255, 255, 255, 0.05)');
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
 * Creates a procedural coastal sky/sun/ocean PMREM environment reflection map
 * for crisp specular reflections on the cockpit canopy and satin jet skin.
 */
function createProceduralEnvMap(THREE, renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileCubemapShader();

  const envScene = new THREE.Scene();

  // Backside sky + ocean hemisphere dome
  const domeGeo = new THREE.SphereGeometry(50, 32, 20);
  const domeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color(0x1b66b3) },
      horizonColor: { value: new THREE.Color(0xdcf0ff) },
      oceanColor: { value: new THREE.Color(0x10557d) },
      deepColor: { value: new THREE.Color(0x092c49) },
      sunDir: { value: new THREE.Vector3(0.42, 0.36, -0.83).normalize() },
      sunColor: { value: new THREE.Color(0xfff1c9) }
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 topColor;
      uniform vec3 horizonColor;
      uniform vec3 oceanColor;
      uniform vec3 deepColor;
      uniform vec3 sunDir;
      uniform vec3 sunColor;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float y = d.y;
        vec3 col;
        if (y >= 0.0) {
          float t = pow(y, 0.55);
          col = mix(horizonColor, topColor, t);
          float sunDot = max(dot(d, sunDir), 0.0);
          col += sunColor * (pow(sunDot, 28.0) * 0.65 + pow(sunDot, 240.0) * 2.6);
        } else {
          float t = pow(-y, 0.65);
          col = mix(horizonColor * 0.82, mix(oceanColor, deepColor, t), min(1.0, t * 1.4));
          // Subtle warm reflected glint on ocean horizon
          vec3 ref = reflect(d, vec3(0.0, 1.0, 0.0));
          float glint = max(dot(normalize(vec3(d.x, abs(d.y) * 0.4, d.z)), sunDir), 0.0);
          col += sunColor * pow(glint, 22.0) * 0.25 * (1.0 - t);
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `
  });
  const dome = new THREE.Mesh(domeGeo, domeMat);
  envScene.add(dome);

  // Bright sun disc card for crisp canopy specular highlights
  const sunGeo = new THREE.SphereGeometry(2.8, 12, 12);
  const sunMat = new THREE.MeshBasicMaterial({ color: 0xfff8df });
  const sunMesh = new THREE.Mesh(sunGeo, sunMat);
  sunMesh.position.set(18.5, 16, -36.5);
  envScene.add(sunMesh);

  // Soft sunlit coastal cloud bands for realistic curved-metal reflection breakup
  const cloudMat = new THREE.MeshBasicMaterial({ color: 0xf4f9ff });
  const cloudGeo = new THREE.SphereGeometry(1, 10, 8);
  const cloudPlacements = [
    [-22, 12, -26, 8, 2.2, 4],
    [12, 18, 22, 10, 2.4, 5],
    [-28, 8, 10, 7, 1.8, 5],
    [28, 10, -8, 9, 2.0, 4]
  ];
  for (const [cx, cy, cz, sx, sy, sz] of cloudPlacements) {
    const c = new THREE.Mesh(cloudGeo, cloudMat);
    c.position.set(cx, cy, cz);
    c.scale.set(sx, sy, sz);
    envScene.add(c);
  }

  const renderTarget = pmrem.fromScene(envScene, 0.02);

  domeGeo.dispose();
  domeMat.dispose();
  sunGeo.dispose();
  sunMat.dispose();
  cloudGeo.dispose();
  cloudMat.dispose();
  pmrem.dispose();

  return renderTarget;
}

/**
 * Generates all procedural textures needed by AERO COAST.
 * @param {typeof import('three')} THREE
 */
export function createTextures(THREE) {
  const aircraft = buildAircraftTextures(THREE);
  const rock = buildRockTextures(THREE);
  const bridge = buildBridgeTextures(THREE);
  const waterNormal = buildWaterNormal(THREE);
  const softParticle = buildSoftParticle(THREE);

  const envTargets = [];

  const textures = {
    aircraftMap: aircraft.aircraftMap,
    aircraftBump: aircraft.aircraftBump,
    aircraftRoughness: aircraft.aircraftRoughness,
    rockMap: rock.rockMap,
    rockBump: rock.rockBump,
    rockRoughness: rock.rockRoughness,
    bridgeMap: bridge.bridgeMap,
    bridgeBump: bridge.bridgeBump,
    waterNormal,
    softParticle,
    _envTargets: envTargets,
    createEnvMap(renderer) {
      const rt = createProceduralEnvMap(THREE, renderer);
      envTargets.push(rt);
      return rt.texture;
    }
  };

  return textures;
}

/**
 * Disposes all textures and PMREM render targets created by createTextures().
 */
export function disposeTextures(textures) {
  if (!textures) return;

  const keys = [
    'aircraftMap',
    'aircraftBump',
    'aircraftRoughness',
    'rockMap',
    'rockBump',
    'rockRoughness',
    'bridgeMap',
    'bridgeBump',
    'waterNormal',
    'softParticle'
  ];

  for (const key of keys) {
    if (textures[key] && typeof textures[key].dispose === 'function') {
      textures[key].dispose();
      textures[key] = null;
    }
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
