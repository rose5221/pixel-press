/* ---------------------------------------------------------------
   PIXEL PRESS — filters.js
   出图前的最后一道：印刷感滤镜
--------------------------------------------------------------- */

import { makeCanvas, ctx2d, clamp, rgba, luminance, noiseCanvas } from './util.js';

export const FILTERS = [
  { id: 'halftone', name: '半调网点', hint: '印刷网点，颜色保留' },
  { id: 'misreg', name: 'CMYK 错版', hint: '套印偏移，像没对准' },
  { id: 'xerox', name: '复印 1-bit', hint: '黑白复印机质感' },
  { id: 'duotone', name: '丝网双色', hint: '两色专印' },
  { id: 'scanline', name: '扫描线', hint: '屏幕／扫描仪' },
  { id: 'paper', name: '纸纹叠加', hint: '整张压纸纤维' },
  { id: 'grain', name: '颗粒', hint: '胶片颗粒' },
  { id: 'glow', name: '漏光', hint: '暖色漏光' },
  { id: 'vignette', name: '暗角', hint: '四周压暗' },
];

function cloneCanvas(src) {
  const c = makeCanvas(src.width, src.height);
  ctx2d(c).drawImage(src, 0, 0);
  return c;
}

/* ---------------------------------------------------------------- 半调 */
function halftone(canvas, strength, ink) {
  const w = canvas.width, h = canvas.height;
  const cell = Math.max(3, Math.round(7 - strength * 3));
  const gw = Math.ceil(w / cell), gh = Math.ceil(h / cell);
  const small = makeCanvas(gw, gh);
  const sg = ctx2d(small);
  sg.imageSmoothingEnabled = true;
  sg.drawImage(canvas, 0, 0, gw, gh);
  const sd = sg.getImageData(0, 0, gw, gh).data;

  const out = makeCanvas(w, h);
  const og = ctx2d(out);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const i = (y * gw + x) * 4;
      const a = sd[i + 3] / 255;
      if (a < 0.06) continue;
      const lum = luminance(sd[i], sd[i + 1], sd[i + 2]) / 255;
      const dark = 1 - lum;
      const r = cell * 0.72 * Math.pow(dark, 0.85);
      if (r < 0.4) continue;
      og.fillStyle = `rgba(${sd[i]},${sd[i + 1]},${sd[i + 2]},${a})`;
      og.beginPath();
      og.arc(x * cell + cell / 2, y * cell + cell / 2, r, 0, Math.PI * 2);
      og.fill();
    }
  }
  void ink;
  return out;
}

/* ---------------------------------------------------------------- 错版 */
function misreg(canvas, strength) {
  const off = Math.round(2 + strength * 6);
  const dup = cloneCanvas(canvas);
  const g = ctx2d(canvas);
  g.save();
  g.globalCompositeOperation = 'multiply';
  g.globalAlpha = 0.85;
  g.filter = 'hue-rotate(-30deg) saturate(2.4)';
  g.drawImage(dup, -off, off * 0.6);
  g.filter = 'hue-rotate(150deg) saturate(1.8)';
  g.globalAlpha = 0.7;
  g.drawImage(dup, off, -off * 0.4);
  g.restore();
  g.save();
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = 0.9;
  g.drawImage(dup, 0, 0);
  g.restore();
  return canvas;
}

/* ---------------------------------------------------------------- 复印 */
function xerox(canvas, strength) {
  const w = canvas.width, h = canvas.height;
  const g = ctx2d(canvas);
  const id = g.getImageData(0, 0, w, h);
  const d = id.data;
  const nx = noiseCanvas(256, 31, 3, 4);
  const nd = ctx2d(nx).getImageData(0, 0, 256, 256).data;
  const th = 120 + (1 - strength) * 40;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const a = d[i + 3];
      if (a < 20) { d[i + 3] = 0; continue; }
      const n = nd[((y & 255) * 256 + (x & 255)) * 4] / 255;
      const lum = luminance(d[i], d[i + 1], d[i + 2]) + (n - 0.5) * 70;
      const inkAmount = lum < th;
      if (inkAmount) {
        d[i] = 18; d[i + 1] = 16; d[i + 2] = 14; d[i + 3] = 255;
      } else {
        d[i] = 242; d[i + 1] = 236; d[i + 2] = 222; d[i + 3] = a > 40 ? 235 : 0;
      }
    }
  }
  g.putImageData(id, 0, 0);
  return canvas;
}

/* ---------------------------------------------------------------- 双色 */
function duotone(canvas, strength, colors) {
  const w = canvas.width, h = canvas.height;
  const g = ctx2d(canvas);
  const id = g.getImageData(0, 0, w, h);
  const d = id.data;
  const dark = colors && colors[0] ? colors[0] : [20, 24, 32];
  const light = colors && colors[1] ? colors[1] : [236, 226, 205];
  const nx = noiseCanvas(256, 55, 3, 4);
  const nd = ctx2d(nx).getImageData(0, 0, 256, 256).data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (d[i + 3] < 20) continue;
      const n = (nd[((y & 255) * 256 + (x & 255)) * 4] / 255 - 0.5) * 0.28 * strength;
      const t = clamp(luminance(d[i], d[i + 1], d[i + 2]) / 255 + n, 0, 1);
      d[i] = dark[0] + (light[0] - dark[0]) * t;
      d[i + 1] = dark[1] + (light[1] - dark[1]) * t;
      d[i + 2] = dark[2] + (light[2] - dark[2]) * t;
    }
  }
  g.putImageData(id, 0, 0);
  return canvas;
}

/* ---------------------------------------------------------------- 扫描线 */
function scanline(canvas, strength) {
  const w = canvas.width, h = canvas.height;
  const g = ctx2d(canvas);
  g.save();
  g.globalCompositeOperation = 'multiply';
  for (let y = 0; y < h; y += 4) {
    g.fillStyle = rgba(0, 0, 0, 0.16 * strength);
    g.fillRect(0, y, w, 1.5);
  }
  g.restore();
  g.save();
  g.globalCompositeOperation = 'screen';
  g.fillStyle = rgba(255, 246, 220, 0.1 * strength);
  g.fillRect(0, 0, w, h);
  g.restore();
  return canvas;
}

/* ---------------------------------------------------------------- 纸纹 / 颗粒 / 漏光 */
function paperGrain(canvas, strength, seed = 9) {
  const w = canvas.width, h = canvas.height;
  const g = ctx2d(canvas);
  const n = noiseCanvas(256, seed, 4, 6);
  const t = makeCanvas(512, 512);
  ctx2d(t).drawImage(n, 0, 0, 512, 512);
  const p = g.createPattern(t, 'repeat');
  g.save();
  g.globalCompositeOperation = 'multiply';
  g.globalAlpha = 0.28 * strength;
  g.fillStyle = p;
  g.fillRect(0, 0, w, h);
  g.restore();
  return canvas;
}

function grain(canvas, strength, seed = 3) {
  const w = canvas.width, h = canvas.height;
  const g = ctx2d(canvas);
  const n = noiseCanvas(256, seed, 3, 3);
  const t = makeCanvas(256, 256);
  ctx2d(t).drawImage(n, 0, 0);
  const p = g.createPattern(t, 'repeat');
  g.save();
  g.globalCompositeOperation = 'overlay';
  g.globalAlpha = 0.35 * strength;
  g.fillStyle = p;
  g.fillRect(0, 0, w, h);
  g.restore();
  return canvas;
}

function glow(canvas, strength) {
  const w = canvas.width, h = canvas.height;
  const g = ctx2d(canvas);
  g.save();
  g.globalCompositeOperation = 'screen';
  const grad = g.createLinearGradient(w * 0.7, 0, w, h);
  grad.addColorStop(0, rgba(255, 200, 130, 0));
  grad.addColorStop(0.5, rgba(255, 176, 110, 0.5 * strength));
  grad.addColorStop(1, rgba(255, 230, 190, 0));
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  const rad = g.createRadialGradient(w * 0.9, h * 0.1, 0, w * 0.9, h * 0.1, w * 0.6);
  rad.addColorStop(0, rgba(255, 140, 80, 0.45 * strength));
  rad.addColorStop(1, rgba(255, 140, 80, 0));
  g.fillStyle = rad;
  g.fillRect(0, 0, w, h);
  g.restore();
  return canvas;
}

/* ---------------------------------------------------------------- 暗角 */
function vignette(canvas, strength) {
  const w = canvas.width, h = canvas.height;
  const g = ctx2d(canvas);
  g.save();
  g.globalCompositeOperation = 'multiply';
  const r = Math.hypot(w, h) * 0.55;
  const grad = g.createRadialGradient(w / 2, h / 2, r * 0.42, w / 2, h / 2, r);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(1, `rgba(${Math.round(210 - strength * 150)},${Math.round(206 - strength * 150)},${Math.round(198 - strength * 145)},1)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  g.restore();
  return canvas;
}

/**
 * @param {HTMLCanvasElement} canvas 会被就地修改
 * @param {Array<{id:string,strength:number}>} list
 * @param {object} extra {duotoneColors:[hex,hex]}
 */
export function applyFilters(canvas, list, extra = {}) {
  if (!list || !list.length) return canvas;
  for (const f of list) {
    const s = clamp(f.strength != null ? f.strength : 0.6, 0, 1);
    if (s <= 0) continue;
    switch (f.id) {
      case 'halftone': canvas = halftone(canvas, s); break;
      case 'misreg': canvas = misreg(canvas, s); break;
      case 'xerox': canvas = xerox(canvas, s); break;
      case 'duotone': canvas = duotone(canvas, s, extra.duotoneColors); break;
      case 'scanline': canvas = scanline(canvas, s); break;
      case 'paper': canvas = paperGrain(canvas, s); break;
      case 'grain': canvas = grain(canvas, s); break;
      case 'glow': canvas = glow(canvas, s); break;
      case 'vignette': canvas = vignette(canvas, s); break;
      default: break;
    }
  }
  return canvas;
}
