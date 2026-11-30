/* ---------------------------------------------------------------
   PIXEL PRESS — pixel.js
   机头 01：像素化。降采样 → 调色板量化 → 抖动 → 硬边输出
--------------------------------------------------------------- */

import { makeCanvas, ctx2d, clamp, rgba, hexToRgb } from './util.js';

export const PALETTES = {
  pico8: {
    name: '掌机 PICO-8',
    colors: ['#000000', '#1D2B53', '#7E2553', '#008751', '#AB5236', '#5F574F', '#C2C3C7', '#FFF1E8',
      '#FF004D', '#FFA300', '#FFEC27', '#00E436', '#29ADFF', '#83769C', '#FF77A8', '#FFCCAA'],
  },
  gameboy: {
    name: '掌机 四绿',
    colors: ['#0F380F', '#306230', '#8BAC0F', '#9BBC0F'],
  },
  ink: {
    name: '朱印 三色',
    colors: ['#111014', '#B2382F', '#F2E9DC'],
  },
  news: {
    name: '旧报 三色',
    colors: ['#171412', '#8C8377', '#EDE6D6'],
  },
  silk: {
    name: '丝网 双色',
    colors: ['#0E2A3A', '#E8D9C0', '#C6553F'],
  },
  earth: {
    name: '土色 四阶',
    colors: ['#241E18', '#5C4B3A', '#A88A63', '#E7D9C0'],
  },
  bw: {
    name: '黑白 两阶',
    colors: ['#111010', '#F3EFE4'],
  },
  gray: {
    name: '灰阶 八阶',
    colors: ['#101010', '#303030', '#505050', '#707070', '#909090', '#B0B0B0', '#D0D0D0', '#F0F0F0'],
  },
};

const BAYER4 = [
  [0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5],
].map((r) => r.map((v) => v / 16 - 0.5));

const BAYER8 = (() => {
  const m = [];
  for (let y = 0; y < 8; y++) {
    m.push([]);
    for (let x = 0; x < 8; x++) {
      let v = 0, xx = x, yy = y, bit = 0;
      for (let i = 0; i < 3; i++) {
        v |= ((yy & 1) ^ (xx & 1)) << (bit++);
        v |= (yy & 1) << (bit++);
        xx >>= 1; yy >>= 1;
      }
      m[y].push(v / 64 - 0.5);
    }
  }
  return m;
})();

/* ---------------------------------------------------------------- 中位切分取色 */
function boxRange(list, ch) {
  let min = 255, max = 0;
  for (const c of list) {
    if (c[ch] < min) min = c[ch];
    if (c[ch] > max) max = c[ch];
  }
  return { min, max };
}

function avgColor(list) {
  let r = 0, g = 0, b = 0;
  for (const c of list) { r += c[0]; g += c[1]; b += c[2]; }
  const n = list.length || 1;
  return [r / n, g / n, b / n];
}

export function medianCut(colors, k) {
  if (!colors.length) return [[0, 0, 0]];
  let boxes = [colors];
  while (boxes.length < k) {
    let bi = -1, best = 0;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (b.length < 2) continue;
      let top = 0;
      for (let ch = 0; ch < 3; ch++) {
        const r = boxRange(b, ch);
        const v = (r.max - r.min) * Math.sqrt(b.length);
        if (v > top) top = v;
      }
      if (top > best) { best = top; bi = i; }
    }
    if (bi < 0) break;
    const box = boxes.splice(bi, 1)[0];
    let ch = 0, top = -1;
    for (let c = 0; c < 3; c++) {
      const r = boxRange(box, c);
      if (r.max - r.min > top) { top = r.max - r.min; ch = c; }
    }
    box.sort((a, b) => a[ch] - b[ch]);
    const mid = box.length >> 1;
    boxes.push(box.slice(0, mid), box.slice(mid));
  }
  return boxes.map(avgColor);
}

/* ---------------------------------------------------------------- 量化 */
function nearest(rgb, pal) {
  let best = 0, bd = Infinity;
  for (let i = 0; i < pal.length; i++) {
    const p = pal[i];
    const dr = rgb[0] - p[0], dg = rgb[1] - p[1], db = rgb[2] - p[2];
    const d = dr * dr * 0.299 + dg * dg * 0.587 + db * db * 0.114;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

/**
 * @param {HTMLCanvasElement} src 抠好的素材（含 alpha）
 * @param {object} opts
 */
export function pixelate(src, opts = {}) {
  const cells = clamp(Math.round(opts.cells || 32), 4, 160);
  const gw = cells;
  const gh = Math.max(1, Math.round(cells * (src.height / src.width)));

  const small = makeCanvas(gw, gh);
  const sg = ctx2d(small);
  sg.imageSmoothingEnabled = true;
  sg.imageSmoothingQuality = 'high';
  sg.drawImage(src, 0, 0, gw, gh);
  const sd = sg.getImageData(0, 0, gw, gh).data;

  const alphaCut = (opts.alphaCut != null ? opts.alphaCut : 0.55) * 255;

  // 收集不透明像素用于取色
  const samples = [];
  for (let i = 0; i < gw * gh; i++) {
    const o = i * 4;
    if (sd[o + 3] < alphaCut) continue;
    if ((i * 7) % 5 !== 0) continue; // 抽样提速
    samples.push([sd[o], sd[o + 1], sd[o + 2]]);
  }

  let pal;
  if (Array.isArray(opts.palette)) {
    pal = opts.palette.map((c) => (typeof c === 'string' ? hexToRgb(c) : c));
  } else if (opts.palette && opts.palette !== 'auto' && PALETTES[opts.palette]) {
    pal = PALETTES[opts.palette].colors.map(hexToRgb);
  } else {
    pal = medianCut(samples.length ? samples : [[127, 127, 127]], clamp(opts.colors || 8, 2, 24));
  }
  if (!pal.length) pal = [[0, 0, 0]];

  // 网格像素缓冲
  const out = new Uint8ClampedArray(gw * gh * 4);
  const dither = opts.dither || 'none';
  const amplitude = opts.ditherStrength != null ? opts.ditherStrength : 1;

  const errR = new Float32Array(gw * gh);
  const errG = new Float32Array(gw * gh);
  const errB = new Float32Array(gw * gh);

  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const i = y * gw + x;
      const o = i * 4;
      if (sd[o + 3] < alphaCut) { out[i * 4 + 3] = 0; continue; }

      let r = sd[o], g = sd[o + 1], b = sd[o + 2];

      if (dither === 'bayer4' || dither === 'bayer8') {
        const m = dither === 'bayer4' ? BAYER4 : BAYER8;
        const t = m[y % m.length][x % m.length] * 42 * amplitude;
        r += t; g += t; b += t;
      } else if (dither === 'fs') {
        r += errR[i]; g += errG[i]; b += errB[i];
        r = clamp(r, 0, 255); g = clamp(g, 0, 255); b = clamp(b, 0, 255);
      }

      const pi = nearest([r, g, b], pal);
      const p = pal[pi];
      out[o] = p[0]; out[o + 1] = p[1]; out[o + 2] = p[2]; out[o + 3] = 255;

      if (dither === 'fs') {
        const er = r - p[0], eg = g - p[1], eb = b - p[2];
        const push = (dx, dy, k) => {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || nx >= gw || ny >= gh) return;
          const ni = ny * gw + nx;
          errR[ni] += er * k; errG[ni] += eg * k; errB[ni] += eb * k;
        };
        push(1, 0, 7 / 16);
        push(-1, 1, 3 / 16);
        push(0, 1, 5 / 16);
        push(1, 1, 1 / 16);
      }
    }
  }

  // 描边
  const outline = opts.outline || 'none';
  if (outline !== 'none') {
    const col = outline === 'dark' ? [12, 10, 10] : [245, 240, 228];
    const copy = out.slice();
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const i = (y * gw + x) * 4;
        if (copy[i + 3] === 255) continue;
        let edge = false;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
          if (copy[(ny * gw + nx) * 4 + 3] === 255) { edge = true; break; }
        }
        if (edge) {
          out[i] = col[0]; out[i + 1] = col[1]; out[i + 2] = col[2]; out[i + 3] = 255;
        }
      }
    }
  }

  const grid = makeCanvas(gw, gh);
  const gg = ctx2d(grid);
  const gid = gg.createImageData(gw, gh);
  gid.data.set(out);
  gg.putImageData(gid, 0, 0);

  const scale = clamp(Math.round(opts.scale || 900 / Math.max(gw, gh)), 1, 24);
  const canvas = makeCanvas(gw * scale, gh * scale);
  const cg = ctx2d(canvas);
  cg.imageSmoothingEnabled = false;
  cg.drawImage(grid, 0, 0, gw, gh, 0, 0, gw * scale, gh * scale);

  return { canvas, grid, gw, gh, palette: pal };
}

export function paletteSwatches(pal) {
  return pal.map(([r, g, b]) => rgba(r, g, b, 1));
}
