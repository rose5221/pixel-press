/* ---------------------------------------------------------------
   PIXEL PRESS — typo.js
   字体抽象化：把打出来的字变成“痕迹”，而不是可读的排版
   五种方式：拓印 / 碎裂 / 负形 / 点阵 / 枯笔
--------------------------------------------------------------- */

import { makeCanvas, ctx2d, Rand, noiseField, clamp, hexToRgb } from './util.js';

export const TYPO_MODES = [
  { id: 'ink', name: '拓印', hint: '实心墨块，毛边' },
  { id: 'frag', name: '碎裂', hint: '笔画散成颗粒' },
  { id: 'dot', name: '点阵', hint: '网格缺笔' },
  { id: 'dry', name: '枯笔', hint: '断连，飞白' },
  { id: 'neg', name: '负形', hint: '从画面里挖出来' },
];

export const FONTS = [
  { id: 'song', name: '宋体', css: '"Songti SC","STSong","Noto Serif CJK SC",serif' },
  { id: 'hei', name: '黑体', css: '"PingFang SC","Heiti SC","Noto Sans CJK SC",sans-serif' },
  { id: 'kai', name: '楷体', css: '"Kaiti SC","STKaiti","KaiTi",serif' },
  { id: 'mono', name: '等宽', css: 'ui-monospace,"SF Mono",Menlo,Consolas,monospace' },
  { id: 'eng', name: '英文粗黑', css: 'Impact,"Arial Black","Helvetica Neue",sans-serif' },
];

/* 文字 → alpha 蒙版 */
function buildMask(params, fontSize) {
  const font = FONTS.find((f) => f.id === params.font) || FONTS[0];
  const weight = params.weight || 700;
  const tracking = params.tracking || 0;
  const lines = String(params.text || '字').split('\n').slice(0, 6);

  const meas = makeCanvas(8, 8);
  const mg = ctx2d(meas);
  mg.font = `${weight} ${fontSize}px ${font.css}`;
  try { mg.letterSpacing = `${tracking}px`; } catch (e) { /* 老浏览器忽略字距 */ }

  let maxW = 10;
  for (const l of lines) maxW = Math.max(maxW, mg.measureText(l || ' ').width);

  const lineH = fontSize * 1.16;
  const pad = Math.max(6, fontSize * 0.22);
  const w = Math.ceil(maxW + pad * 2);
  const h = Math.ceil(lineH * lines.length + pad * 2);

  const c = makeCanvas(w, h);
  const g = ctx2d(c);
  g.font = `${weight} ${fontSize}px ${font.css}`;
  try { g.letterSpacing = `${tracking}px`; } catch (e) {}
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#fff';
  lines.forEach((l, i) => {
    g.fillText(l, w / 2, pad + lineH * (i + 0.5));
  });

  const data = g.getImageData(0, 0, w, h).data;
  const alpha = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) alpha[i] = data[i * 4 + 3] / 255;

  return { canvas: c, w, h, alpha };
}

/**
 * 渲染一枚抽象字
 * @param {object} params {text,mode,font,weight,color,size,seed,roughness,tracking,opacity}
 * @param {number} renderWidth 画板（或导出）宽度，用于换算字号
 * @param {object} extra { snapshot: canvas 底板快照, rect: {x,y} }
 */
export function renderStamp(params, renderWidth, extra = null) {
  const fontSize = clamp((params.size || 0.08) * renderWidth, 8, renderWidth * 1.6);
  const { w, h, alpha } = buildMask(params, fontSize);
  const seed = params.seed || 1;
  const rnd = new Rand(seed);
  const rough = params.roughness != null ? params.roughness : 0.6;
  const col = hexToRgb(params.color || '#111014');

  const out = makeCanvas(w, h);
  const g = ctx2d(out);
  const img = g.createImageData(w, h);
  const d = img.data;

  const put = (i, r, gg, b, a) => {
    const o = i * 4;
    d[o] = r; d[o + 1] = gg; d[o + 2] = b;
    d[o + 3] = clamp(a * 255, 0, 255);
  };

  const mode = params.mode || 'ink';

  if (mode === 'ink') {
    const n = noiseField(w, h, seed, 5, 3);
    const gate = 0.3 + rough * 0.32;
    for (let i = 0; i < w * h; i++) {
      let a = alpha[i];
      if (a > 0.02) {
        a = a > gate + n[i] * 0.25 ? Math.min(1, a * 1.12) : a * 0.12;
        a *= 0.86 + n[i] * 0.18;
      }
      put(i, col[0], col[1], col[2], a);
    }
    // 墨迹洇开一点
    g.putImageData(img, 0, 0);
    g.save();
    g.globalAlpha = 0.35;
    g.filter = 'blur(1px)';
    g.drawImage(out, 0, 0);
    g.restore();
  } else if (mode === 'frag') {
    const n1 = noiseField(w, h, seed, 4, 3);
    const n2 = noiseField(w, h, seed + 91, 3, 3);
    const dotSize = Math.max(1, Math.round(fontSize * 0.055));
    const amp = fontSize * 0.16 * rough;

    g.putImageData(img, 0, 0);
    for (let y = 0; y < h; y += dotSize) {
      for (let x = 0; x < w; x += dotSize) {
        const i = y * w + x;
        if (alpha[i] < 0.45) continue;
        if (rnd.next() > 0.82) continue;
        const dx = (n1[i] - 0.5) * amp * 2;
        const dy = (n2[i] - 0.5) * amp * 2;
        const size = dotSize * rnd.range(0.7, 1.6);
        g.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${rnd.range(0.5, 1)})`;
        g.fillRect(x + dx, y + dy, size, size);
      }
    }
  } else if (mode === 'dot') {
    const cell = Math.max(2, Math.round(fontSize * 0.075));
    for (let cy = 0; cy < h; cy += cell) {
      for (let cx = 0; cx < w; cx += cell) {
        let sum = 0, cnt = 0;
        for (let y = cy; y < Math.min(h, cy + cell); y++) {
          for (let x = cx; x < Math.min(w, cx + cell); x++) {
            sum += alpha[y * w + x]; cnt++;
          }
        }
        const cov = sum / (cnt || 1);
        if (cov < 0.34) continue;
        if (rnd.next() > 0.94) continue; // 随机缺笔
        g.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${clamp(cov + 0.25, 0, 1)})`;
        const inset = cell * 0.12;
        const bx = cx + inset, by = cy + inset, bw = cell - inset * 2, bh = cell - inset * 2;
        if (g.roundRect) {
          g.beginPath();
          g.roundRect(bx, by, bw, bh, cell * 0.12);
          g.fill();
        } else {
          g.fillRect(bx, by, bw, bh);
        }
      }
    }
  } else if (mode === 'dry') {
    const n = noiseField(w, h, seed, 7, 4);
    const gate = 0.34 + rough * 0.4;
    for (let i = 0; i < w * h; i++) {
      const x = (i % w);
      // 横向拉丝，制造飞白
      const streakNoise = n[i] * 0.7 + (n[Math.min(w * h - 1, i - 3)] || 0) * 0.3;
      const a = alpha[i] * (streakNoise > gate ? 1 : 0.18) * (0.75 + 0.25 * (1 - x / w));
      put(i, col[0], col[1], col[2], a > 0.06 ? a : 0);
    }
    g.putImageData(img, 0, 0);
  } else if (mode === 'neg') {
    // 负形：用底板的像素把字“挖”出来
    const snap = extra && extra.snapshot;
    if (snap) {
      const rect = extra.rect || { x: 0, y: 0 };
      const sg = ctx2d(snap);
      const sd = sg.getImageData(
        clamp(Math.round(rect.x), 0, snap.width - 1),
        clamp(Math.round(rect.y), 0, snap.height - 1),
        Math.min(w, snap.width), Math.min(h, snap.height)
      ).data;
      const sw = Math.min(w, snap.width);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < sw; x++) {
          const i = y * w + x;
          if (alpha[i] < 0.4) continue;
          const so = (y * sw + x) * 4;
          d[i * 4] = sd[so];
          d[i * 4 + 1] = sd[so + 1];
          d[i * 4 + 2] = sd[so + 2];
          d[i * 4 + 3] = 255;
        }
      }
      g.putImageData(img, 0, 0);
      // 给个极细的内阴影边，才像“挖出来的口子”
      g.save();
      g.strokeStyle = 'rgba(0,0,0,0.18)';
      g.lineWidth = 1;
      g.filter = 'none';
      g.restore();
    } else {
      // 没有快照时退化为空心描边
      for (let i = 0; i < w * h; i++) {
        const a = alpha[i];
        put(i, col[0], col[1], col[2], a > 0.4 && a < 0.75 ? 0.8 : 0);
      }
      g.putImageData(img, 0, 0);
    }
  } else {
    for (let i = 0; i < w * h; i++) put(i, col[0], col[1], col[2], alpha[i]);
    g.putImageData(img, 0, 0);
  }

  out.typoW = w;
  out.typoH = h;
  return out;
}
