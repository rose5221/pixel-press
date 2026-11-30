/* ---------------------------------------------------------------
   PIXEL PRESS — export.js
   按印刷尺寸重绘整张作品（不是截图放大）
--------------------------------------------------------------- */

import { makeCanvas, ctx2d, clamp, todayStamp } from './util.js';
import { makeSubstrate } from './substrate.js';

export const SIZES = {
  a4: { name: 'A4 300dpi', width: 2480 },
  a3: { name: 'A3 200dpi', width: 3508 },
  p45: { name: '4:5', width: 2160 },
  square: { name: '1:1', width: 2160 },
  screen: { name: '屏幕', width: 1600 },
};

export function exportSize(preset, aspect) {
  const base = SIZES[preset] || SIZES.a4;
  const w = base.width;
  const h = Math.round(w / aspect);
  return { w, h };
}

function drawCustom(g, source, w, h) {
  const sw = source.width, sh = source.height;
  const k = Math.max(w / sw, h / sh);
  const dw = sw * k, dh = sh * k;
  g.drawImage(source, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

/**
 * @param {object} o
 * @param {number} o.width       导出宽度
 * @param {number} o.aspect      宽/高
 * @param {Array}  o.items       画面模型
 * @param {Map}    o.assets      assetId -> canvas
 * @param {string} o.substrateId
 * @param {object} o.substrateOpts
 * @param {HTMLCanvasElement=} o.customSource  上传的底板原图
 * @param {Function} o.renderStamp
 * @param {string} o.edition     版数文字
 * @param {string=} o.mark       右下角小字
 */
export function renderArtwork(o) {
  const w = o.width;
  const h = Math.round(w / o.aspect);
  const c = makeCanvas(w, h);
  const g = ctx2d(c);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';

  // 底板
  if (o.substrateId === 'upload' && o.customSource) {
    drawCustom(g, o.customSource, w, h);
    if (o.substrateOpts && o.substrateOpts.age) {
      g.save();
      g.globalCompositeOperation = 'multiply';
      g.fillStyle = 'rgba(244,238,226,0.22)';
      g.fillRect(0, 0, w, h);
      g.restore();
    }
  } else {
    const sub = makeSubstrate(o.substrateId || 'paper', w, h, o.substrateOpts || {});
    g.drawImage(sub, 0, 0);
  }

  // 素材 / 字
  for (const it of o.items || []) {
    let canvas = null;
    if (it.kind === 'img') {
      canvas = o.assets.get(it.assetId);
    } else if (o.renderStamp) {
      canvas = o.renderStamp(it.params, w, null);
    }
    if (!canvas) continue;

    const wPx = clamp(it.w, 0.001, 3) * w;
    const aspect = (canvas.height || 1) / (canvas.width || 1);
    const hPx = wPx * aspect;

    g.save();
    g.globalAlpha = it.opacity != null ? it.opacity : 1;
    g.globalCompositeOperation = it.blend || 'source-over';
    g.translate(it.cx * w, it.cy * h);
    g.rotate(((it.rot || 0) * Math.PI) / 180);
    if (it.flipX) g.scale(-1, 1);
    g.drawImage(canvas, -wPx / 2, -hPx / 2, wPx, hPx);
    g.restore();
  }

  // 版数小字
  const mark = o.mark != null ? o.mark : `${o.edition || '1/1'} · ${todayStamp()}`;
  if (mark) {
    const fs = Math.max(10, Math.round(w * 0.0082));
    g.save();
    g.font = `400 ${fs}px Menlo, Consolas, monospace`;
    g.fillStyle = 'rgba(20,18,16,0.52)';
    g.textAlign = 'right';
    g.textBaseline = 'bottom';
    g.fillText(mark, w - fs * 2.2, h - fs * 2);
    g.restore();
  }

  return c;
}
