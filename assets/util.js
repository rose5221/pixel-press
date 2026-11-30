/* ---------------------------------------------------------------
   PIXEL PRESS — util.js
   基础工具：随机、噪声、canvas、颜色、图像读写
--------------------------------------------------------------- */

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const uid = () => Math.random().toString(36).slice(2, 9);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* 确定性随机 —— 同一个 seed 每次生成同样的“随机”，排版件才可复现 */
export function mulberry32(a) {
  let s = a >>> 0;
  return function () {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), 1 | t);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export class Rand {
  constructor(seed = 1) { this.r = mulberry32(seed); }
  next() { return this.r(); }
  range(a, b) { return a + (b - a) * this.r(); }
  int(a, b) { return Math.floor(this.range(a, b + 1)); }
  pick(arr) { return arr[Math.floor(this.r() * arr.length)]; }
  sign() { return this.r() < 0.5 ? -1 : 1; }
}

/* ---------------------------------------------------------------- canvas */
export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}
export function ctx2d(canvas) {
  return canvas.getContext('2d', { willReadFrequently: true });
}
export function copyCanvas(src) {
  const c = makeCanvas(src.width, src.height);
  ctx2d(c).drawImage(src, 0, 0);
  return c;
}

/* ---------------------------------------------------------------- 颜色 */
export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((x) => x + x).join('') : h;
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function rgbToHex(r, g, b) {
  const f = (v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
  return '#' + f(r) + f(g) + f(b);
}
export const rgba = (r, g, b, a = 1) => `rgba(${r},${g},${b},${a})`;
export const luminance = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

/* ---------------------------------------------------------------- 噪声 */
/**
 * 灰度噪声画布（多倍频叠加），用“小图放大”取双线性插值，速度快
 */
export function noiseCanvas(size = 256, seed = 1, octaves = 4, base = 8) {
  const out = makeCanvas(size, size);
  const og = ctx2d(out);
  const acc = new Float32Array(size * size);
  let ampTotal = 0;

  for (let o = 0; o < octaves; o++) {
    const res = Math.max(2, Math.round(base * Math.pow(2, o)));
    const tile = makeCanvas(res, res);
    const tg = ctx2d(tile);
    const id = tg.createImageData(res, res);
    const rnd = mulberry32(seed + o * 977 + 13);
    for (let i = 0; i < res * res; i++) {
      const v = rnd() * 255;
      id.data[i * 4] = v;
      id.data[i * 4 + 1] = v;
      id.data[i * 4 + 2] = v;
      id.data[i * 4 + 3] = 255;
    }
    tg.putImageData(id, 0, 0);

    const up = makeCanvas(size, size);
    const ug = ctx2d(up);
    ug.imageSmoothingEnabled = true;
    ug.imageSmoothingQuality = 'high';
    ug.drawImage(tile, 0, 0, res, res, 0, 0, size, size);
    const d = ug.getImageData(0, 0, size, size).data;
    const amp = 1 / Math.pow(1.9, o);
    ampTotal += amp;
    for (let i = 0; i < size * size; i++) acc[i] += (d[i * 4] / 255) * amp;
  }

  const id = og.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const v = clamp((acc[i] / ampTotal) * 255, 0, 255);
    id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = v;
    id.data[i * 4 + 3] = 255;
  }
  og.putImageData(id, 0, 0);
  return out;
}

/** 归一化 0..1 的噪声场，用于位移 / 抖动 */
export function noiseField(w, h, seed = 1, base = 8, octaves = 4) {
  const n = noiseCanvas(256, seed, octaves, base);
  const c = makeCanvas(w, h);
  const g = ctx2d(c);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(n, 0, 0, 256, 256, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const f = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) f[i] = d[i * 4] / 255;
  return f;
}

/* ---------------------------------------------------------------- alpha 形态学 */
export function dilateAlpha(src, w, h, steps = 1) {
  let a = src, b = new Uint8ClampedArray(src.length);
  for (let s = 0; s < steps; s++) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let m = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            const v = a[yy * w + xx];
            if (v > m) m = v;
          }
        }
        b[y * w + x] = m;
      }
    }
    const t = a; a = b; b = t;
  }
  return a === src ? src.slice() : a;
}

export function erodeAlpha(src, w, h, steps = 1) {
  let a = src, b = new Uint8ClampedArray(src.length);
  for (let s = 0; s < steps; s++) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let m = 255;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            const v = a[yy * w + xx];
            if (v < m) m = v;
          }
        }
        b[y * w + x] = m;
      }
    }
    const t = a; a = b; b = t;
  }
  return a === src ? src.slice() : a;
}

/** 对单通道 alpha 做 3 次盒式模糊 ≈ 高斯，r 为半径 */
export function featherAlpha(src, w, h, radius = 0) {
  if (radius < 1) return src.slice();
  let a = Float32Array.from(src);
  const r = Math.round(radius);
  const tmp = new Float32Array(src.length);
  for (let pass = 0; pass < 3; pass++) {
    // 横向
    for (let y = 0; y < h; y++) {
      let sum = 0;
      const row = y * w;
      for (let x = -r; x <= r; x++) sum += a[row + clamp(x, 0, w - 1)];
      for (let x = 0; x < w; x++) {
        tmp[row + x] = sum / (2 * r + 1);
        sum += a[row + clamp(x + r + 1, 0, w - 1)] - a[row + clamp(x - r, 0, w - 1)];
      }
    }
    // 纵向
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let y = -r; y <= r; y++) sum += tmp[clamp(y, 0, h - 1) * w + x];
      for (let y = 0; y < h; y++) {
        a[y * w + x] = sum / (2 * r + 1);
        sum += tmp[clamp(y + r + 1, 0, h - 1) * w + x] - tmp[clamp(y - r, 0, h - 1) * w + x];
      }
    }
  }
  const out = new Uint8ClampedArray(src.length);
  for (let i = 0; i < out.length; i++) out[i] = a[i];
  return out;
}

/* ---------------------------------------------------------------- 图像 IO */
export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (e) => reject(e);
    img.src = src;
  });
}

export function canvasToDataURL(canvas, type = 'image/png', quality = 0.95) {
  return canvas.toDataURL(type, quality);
}

export function dataURLToBlob(dataURL) {
  const [head, body] = dataURL.split(',');
  const mime = head.match(/:(.*?);/)[1];
  const bin = atob(body);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

export function blobToDataURL(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = reject;
    fr.readAsDataURL(blob);
  });
}

export function download(blobOrURL, filename) {
  const isBlob = blobOrURL instanceof Blob;
  const url = isBlob ? URL.createObjectURL(blobOrURL) : blobOrURL;
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  if (isBlob) setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/* 把任意 canvas 缩到长边 max 以内，返回新 canvas */
export function downscaleCanvas(src, max = 2400) {
  const long = Math.max(src.width, src.height);
  if (long <= max) return src;
  const k = max / long;
  const c = makeCanvas(src.width * k, src.height * k);
  const g = ctx2d(c);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

export function todayStamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())}`;
}
