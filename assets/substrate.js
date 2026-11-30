/* ---------------------------------------------------------------
   PIXEL PRESS — substrate.js
   底板纹理：全部用 Canvas 现场生成，不依赖任何图片资源
--------------------------------------------------------------- */

import { makeCanvas, ctx2d, noiseCanvas, Rand, clamp } from './util.js';

export const SUBSTRATES = [
  { id: 'paper', name: '宣纸', hint: '米白 · 纤维' },
  { id: 'kraft', name: '牛皮纸', hint: '棕黄 · 粗纹' },
  { id: 'watercolor', name: '水彩', hint: '晕染 · 湿边' },
  { id: 'concrete', name: '水泥', hint: '灰 · 颗粒' },
  { id: 'metal', name: '拉丝金属', hint: '冷灰 · 横向' },
  { id: 'newsprint', name: '旧报纸', hint: '微黄 · 假字栏' },
  { id: 'halftone', name: '网点纸', hint: '印刷网点' },
  { id: 'scan', name: '扫描暗场', hint: '深底 · 光带' },
  { id: 'solid', name: '纯色', hint: '自定色' },
];

function tilePattern(g, w, h, tileCanvas, alpha, mode, scale = 1) {
  const t = makeCanvas(tileCanvas.width * scale, tileCanvas.height * scale);
  const tg = ctx2d(t);
  tg.imageSmoothingEnabled = true;
  tg.drawImage(tileCanvas, 0, 0, t.width, t.height);
  const p = g.createPattern(t, 'repeat');
  if (!p) return;
  g.save();
  g.globalAlpha = alpha;
  g.globalCompositeOperation = mode;
  g.fillStyle = p;
  g.fillRect(0, 0, w, h);
  g.restore();
}

function vignette(g, w, h, strength = 0.35) {
  const cx = w / 2, cy = h / 2;
  const r = Math.hypot(w, h) / 2;
  const grad = g.createRadialGradient(cx, cy, r * 0.35, cx, cy, r);
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(1, `rgba(0,0,0,${strength})`);
  g.save();
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  g.restore();
}

/**
 * 生成底板
 * @param {string} id
 * @param {number} w
 * @param {number} h
 * @param {object} opts { seed, color, strength }
 */
export function makeSubstrate(id, w, h, opts = {}) {
  const seed = opts.seed || 7;
  const strength = opts.strength != null ? opts.strength : 1;
  const rnd = new Rand(seed);
  const c = makeCanvas(w, h);
  const g = ctx2d(c);
  const grain = noiseCanvas(256, seed, 4, 6);

  const fill = (color) => {
    g.fillStyle = color;
    g.fillRect(0, 0, w, h);
  };

  switch (id) {
    case 'kraft': {
      fill('#C8A57A');
      tilePattern(g, w, h, grain, 0.5 * strength, 'multiply', 1);
      tilePattern(g, w, h, grain, 0.35 * strength, 'overlay', 2);
      // 长纤维
      g.save();
      for (let i = 0; i < 260; i++) {
        const y = rnd.range(0, h);
        g.strokeStyle = rnd.next() > 0.5 ? 'rgba(90,64,38,0.25)' : 'rgba(255,240,215,0.18)';
        g.lineWidth = rnd.range(0.4, 1.6);
        g.beginPath();
        g.moveTo(rnd.range(-40, w), y);
        g.quadraticCurveTo(rnd.range(0, w), y + rnd.range(-6, 6), rnd.range(0, w + 40), y + rnd.range(-10, 10));
        g.stroke();
      }
      g.restore();
      vignette(g, w, h, 0.3 * strength);
      break;
    }
    case 'watercolor': {
      fill('#F3EEE3');
      // 若干晕染斑点
      for (let i = 0; i < 26; i++) {
        const cx = rnd.range(0, w), cy = rnd.range(0, h);
        const r = rnd.range(Math.min(w, h) * 0.12, Math.min(w, h) * 0.5);
        const hue = rnd.pick(['#B9CBD0', '#D8C6B2', '#C6D2C0', '#E3CBC6', '#C9C2D8']);
        const grad = g.createRadialGradient(cx, cy, 0, cx, cy, r);
        grad.addColorStop(0, hue + '66');
        grad.addColorStop(0.62, hue + '2e');
        grad.addColorStop(0.88, hue + '10');
        grad.addColorStop(1, hue + '00');
        g.save();
        g.globalCompositeOperation = 'multiply';
        g.fillStyle = grad;
        g.fillRect(cx - r, cy - r, r * 2, r * 2);
        g.restore();
      }
      tilePattern(g, w, h, grain, 0.28 * strength, 'multiply', 1);
      vignette(g, w, h, 0.12 * strength);
      break;
    }
    case 'concrete': {
      fill('#8C8A85');
      tilePattern(g, w, h, grain, 0.7 * strength, 'overlay', 3);
      tilePattern(g, w, h, grain, 0.35 * strength, 'multiply', 1);
      for (let i = 0; i < 900; i++) {
        const x = rnd.range(0, w), y = rnd.range(0, h);
        const r = rnd.range(0.4, 2.2);
        g.fillStyle = rnd.next() > 0.5 ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.18)';
        g.beginPath();
        g.arc(x, y, r, 0, Math.PI * 2);
        g.fill();
      }
      vignette(g, w, h, 0.32 * strength);
      break;
    }
    case 'metal': {
      const lg = g.createLinearGradient(0, 0, 0, h);
      lg.addColorStop(0, '#C9C7C2');
      lg.addColorStop(0.35, '#A9A7A2');
      lg.addColorStop(0.5, '#D5D3CE');
      lg.addColorStop(0.7, '#9E9C97');
      lg.addColorStop(1, '#B4B2AD');
      g.fillStyle = lg;
      g.fillRect(0, 0, w, h);
      g.save();
      for (let i = 0; i < 420; i++) {
        const y = rnd.range(0, h);
        g.strokeStyle = rnd.next() > 0.5 ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.12)';
        g.lineWidth = rnd.range(0.5, 2);
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(w, y + rnd.range(-3, 3));
        g.stroke();
      }
      g.restore();
      tilePattern(g, w, h, grain, 0.22 * strength, 'overlay', 1);
      break;
    }
    case 'newsprint': {
      fill('#E9E1CC');
      // 假字栏：一排排短横
      g.save();
      const cols = Math.max(3, Math.round(w / (w > 1200 ? 300 : 110)));
      const colW = w / cols;
      for (let ci = 0; ci < cols; ci++) {
        const x0 = ci * colW + colW * 0.08;
        const cw = colW * 0.84;
        let y = h * 0.06;
        while (y < h * 0.94) {
          const lh = rnd.range(6, 9);
          let x = x0;
          while (x < x0 + cw) {
            const seg = rnd.range(cw * 0.05, cw * 0.28);
            if (rnd.next() > 0.15) {
              g.fillStyle = 'rgba(40,36,30,' + rnd.range(0.25, 0.5) + ')';
              g.fillRect(x, y, Math.min(seg, x0 + cw - x), 1.2);
            }
            x += seg + rnd.range(2, 5);
          }
          y += lh;
        }
      }
      g.restore();
      g.save();
      g.globalCompositeOperation = 'multiply';
      const eg = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.2, w / 2, h / 2, Math.max(w, h) * 0.75);
      eg.addColorStop(0, 'rgba(255,255,255,0)');
      eg.addColorStop(1, 'rgba(140,110,60,0.55)');
      g.fillStyle = eg;
      g.fillRect(0, 0, w, h);
      g.restore();
      tilePattern(g, w, h, grain, 0.4 * strength, 'multiply', 1);
      break;
    }
    case 'halftone': {
      fill('#EFE7D6');
      const step = Math.max(6, Math.round(Math.min(w, h) / 46));
      g.save();
      g.fillStyle = 'rgba(35,32,28,0.35)';
      for (let y = 0; y < h + step; y += step) {
        for (let x = 0; x < w + step; x += step) {
          const ox = (y / step) % 2 ? step / 2 : 0;
          g.beginPath();
          g.arc(x + ox, y, step * 0.26, 0, Math.PI * 2);
          g.fill();
        }
      }
      g.restore();
      tilePattern(g, w, h, grain, 0.3 * strength, 'multiply', 1);
      vignette(g, w, h, 0.2);
      break;
    }
    case 'scan': {
      const lg = g.createLinearGradient(0, 0, w, h);
      lg.addColorStop(0, '#16161A');
      lg.addColorStop(0.6, '#0E0E10');
      lg.addColorStop(1, '#1C1B1F');
      g.fillStyle = lg;
      g.fillRect(0, 0, w, h);
      // 横向扫描线
      g.save();
      for (let y = 0; y < h; y += 3) {
        g.fillStyle = 'rgba(255,255,255,0.028)';
        g.fillRect(0, y, w, 1);
      }
      g.restore();
      // 一条光带
      const band = g.createLinearGradient(0, h * 0.28, 0, h * 0.42);
      band.addColorStop(0, 'rgba(255,230,190,0)');
      band.addColorStop(0.5, 'rgba(255,230,190,0.10)');
      band.addColorStop(1, 'rgba(255,230,190,0)');
      g.fillStyle = band;
      g.fillRect(0, h * 0.28, w, h * 0.14);
      vignette(g, w, h, 0.5 * strength);
      break;
    }
    case 'solid':
    default: {
      fill(opts.color || '#F4EEE2');
      if (id === 'paper' || (!id)) {
        tilePattern(g, w, h, grain, 0.26 * strength, 'multiply', 1);
        tilePattern(g, w, h, grain, 0.16 * strength, 'overlay', 2);
        g.save();
        for (let i = 0; i < 300; i++) {
          const y = rnd.range(0, h);
          g.strokeStyle = rnd.next() > 0.5 ? 'rgba(120,100,70,0.14)' : 'rgba(255,255,255,0.22)';
          g.lineWidth = rnd.range(0.3, 1.1);
          g.beginPath();
          g.moveTo(rnd.range(-50, w), y);
          g.bezierCurveTo(
            rnd.range(0, w), y + rnd.range(-8, 8),
            rnd.range(0, w), y + rnd.range(-8, 8),
            rnd.range(0, w + 50), y + rnd.range(-14, 14)
          );
          g.stroke();
        }
        g.restore();
        vignette(g, w, h, 0.1 * strength);
      }
      break;
    }
  }

  if (id === 'paper' && opts.color && opts.color.toLowerCase() !== '#f4eee2') {
    // 允许给宣纸换底色（只在用户改过色时才叠）
    g.save();
    g.globalCompositeOperation = 'multiply';
    g.fillStyle = opts.color;
    g.globalAlpha = 0.55;
    g.fillRect(0, 0, w, h);
    g.restore();
  }

  return c;
}

/** 上传的照片做旧：去饱和 + 叠纸纹 + 暗角 */
export function agePhoto(src) {
  const w = src.width, h = src.height;
  const c = makeCanvas(w, h);
  const g = ctx2d(c);
  g.drawImage(src, 0, 0);
  g.save();
  g.globalCompositeOperation = 'saturation';
  g.fillStyle = 'rgba(128,128,128,0.35)';
  g.fillRect(0, 0, w, h);
  g.restore();
  tilePattern(g, w, h, noiseCanvas(256, 21, 4, 6), 0.45, 'multiply', Math.max(1, Math.round(w / 600)));
  vignette(g, w, h, 0.35);
  return c;
}
