/* ---------------------------------------------------------------
   PIXEL PRESS — matte.js
   抠像台：自动（RMBG 模型）+ 魔棒 + 手刷 + 边缘处理
--------------------------------------------------------------- */

import {
  makeCanvas, ctx2d, clamp, downscaleCanvas, loadImage,
  dilateAlpha, erodeAlpha, featherAlpha,
} from './util.js';

const TINT = [178, 54, 47];

export class MatteStudio {
  constructor({ canvas, onStatus, onChange }) {
    this.canvas = canvas;
    this.ctx = ctx2d(canvas);
    this.onStatus = onStatus || (() => {});
    this.onChange = onChange || (() => {});

    this.src = null;
    this.srcData = null;
    this.w = 0;
    this.h = 0;
    this.mask = null;
    this.overlay = null;

    this.scale = 1;
    this.tx = 0;
    this.ty = 0;

    this.tool = 'brush';
    this.brush = 26;
    this.hardness = 0.55;
    this.wandCut = true; // 魔棒默认「扣掉所选」
    this.tolerance = 28;
    this.grow = 1;
    this.feather = 2;
    this.despill = 0.9;

    this.preview = false;
    this.composed = null;

    this.worker = null;
    this.busy = false;

    this.pointers = new Map();
    this.dragging = false;
    this.panning = false;
    this.last = null;
    this.cursor = null;

    this._bind();
    this._observeResize();
  }

  /* ------------------------------------------------------------ 图像 */
  async setImage(sourceCanvas) {
    this._syncSize();
    this.src = sourceCanvas;
    this.w = sourceCanvas.width;
    this.h = sourceCanvas.height;
    const g = ctx2d(sourceCanvas);
    this.srcData = g.getImageData(0, 0, this.w, this.h);
    this.mask = new Uint8ClampedArray(this.w * this.h);
    this.overlay = makeCanvas(this.w, this.h);

    // 魔棒在缩小图上跑，避免百万级泛洪把页面卡死
    const wandSrc = downscaleCanvas(sourceCanvas, 1100);
    this.wand = {
      w: wandSrc.width,
      h: wandSrc.height,
      data: ctx2d(wandSrc).getImageData(0, 0, wandSrc.width, wandSrc.height).data,
    };
    this.preview = false;
    this.composed = null;
    this.fit();
    this.rebuildOverlay();
    this.draw();
    this.onChange(this.hasMask());
  }

  fit() {
    const rect = this.canvas.getBoundingClientRect();
    const cw = rect.width, ch = rect.height;
    const pad = 28;
    this.scale = Math.min((cw - pad * 2) / this.w, (ch - pad * 2) / this.h);
    this.tx = (cw - this.w * this.scale) / 2;
    this.ty = (ch - this.h * this.scale) / 2;
  }

  hasMask() {
    if (!this.mask) return false;
    for (let i = 0; i < this.mask.length; i += 97) if (this.mask[i] > 12) return true;
    return false;
  }

  _syncSize() {
    const dpr = window.devicePixelRatio || 1;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    const w = Math.round(rect.width * dpr);
    const h = Math.round(rect.height * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  /* ------------------------------------------------------------ 绘制 */
  _observeResize() {
    this._ro = new ResizeObserver(() => {
      if (!this.src) return;
      this._syncSize();
      this.fit();
      this.draw();
    });
    this._ro.observe(this.canvas);
  }

  draw() {
    if (!this.src) return;
    const dpr = window.devicePixelRatio || 1;
    const cw = this.canvas.width / dpr;
    const ch = this.canvas.height / dpr;
    const g = this.ctx;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, cw, ch);

    g.save();
    g.translate(this.tx, this.ty);
    g.scale(this.scale, this.scale);

    if (this.preview && this.composed) {
      this._checker(g, 0, 0, this.w, this.h, 8);
      g.drawImage(this.composed, 0, 0);
    } else {
      g.drawImage(this.src, 0, 0);
      g.drawImage(this.overlay, 0, 0);
    }
    g.restore();

    // 光标
    if (this.cursor && !this.panning) {
      const sx = this.tx + this.cursor.x * this.scale;
      const sy = this.ty + this.cursor.y * this.scale;
      const r = this.tool === 'wand' ? 6 : this.brush * this.scale * 0.5;
      g.beginPath();
      g.arc(sx, sy, r, 0, Math.PI * 2);
      g.strokeStyle = this.tool === 'erase' ? '#7fd1c4' : '#ffd7a1';
      g.lineWidth = 1.2;
      g.stroke();
      if (this.tool !== 'wand' && r > 10) {
        g.beginPath();
        g.arc(sx, sy, 1.4, 0, Math.PI * 2);
        g.fillStyle = '#ffd7a1';
        g.fill();
      }
    }
  }

  _checker(g, x, y, w, h, size) {
    g.save();
    g.fillStyle = 'rgba(255,255,255,0.9)';
    g.fillRect(x, y, w, h);
    g.fillStyle = 'rgba(0,0,0,0.06)';
    for (let yy = 0; yy < h; yy += size) {
      for (let xx = 0; xx < w; xx += size) {
        if (((xx / size) + (yy / size)) % 2 === 0) g.fillRect(x + xx, y + yy, size, size);
      }
    }
    g.restore();
  }

  rebuildOverlay() {
    const w = this.w, h = this.h, m = this.mask;
    const id = ctx2d(this.overlay).createImageData(w, h);
    const d = id.data;

    // 1) 去掉的部分压暗，保留的部分原样
    for (let i = 0; i < m.length; i++) {
      if (m[i] >= 8) continue;
      const o = i * 4;
      d[o] = 7; d[o + 1] = 8; d[o + 2] = 10;
      d[o + 3] = 128;
    }

    // 2) 边界描一条青光，像「边缘待定」
    const edge = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const v = m[i];
        const l = x > 0 ? m[i - 1] : v;
        const r = x < w - 1 ? m[i + 1] : v;
        const u = y > 0 ? m[i - w] : v;
        const dn = y < h - 1 ? m[i + w] : v;
        const on = v > 60;
        if ((on && (l < 60 || r < 60 || u < 60 || dn < 60)) ||
            (!on && (l > 60 || r > 60 || u > 60 || dn > 60))) edge[i] = 1;
      }
    }
    const edge2 = edge.slice();
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (!edge[i] && (edge[i - 1] || edge[i + 1] || edge[i - w] || edge[i + w])) edge2[i] = 2;
      }
    }
    for (let i = 0; i < edge2.length; i++) {
      if (!edge2[i]) continue;
      const o = i * 4;
      d[o] = 86; d[o + 1] = 219; d[o + 2] = 255;
      d[o + 3] = edge2[i] === 1 ? 235 : 110;
    }

    ctx2d(this.overlay).putImageData(id, 0, 0);
  }

  _repaintRect(x0, y0, x1, y1) {
    const rx = clamp(Math.floor(x0), 0, this.w);
    const ry = clamp(Math.floor(y0), 0, this.h);
    const rw = clamp(Math.ceil(x1) - rx + 1, 1, this.w - rx);
    const rh = clamp(Math.ceil(y1) - ry + 1, 1, this.h - ry);
    if (rw <= 0 || rh <= 0) return;
    const og = ctx2d(this.overlay);
    const part = og.getImageData(rx, ry, rw, rh);
    const m = this.mask, W = this.w, H = this.h;
    for (let y = 0; y < rh; y++) {
      for (let x = 0; x < rw; x++) {
        const gx = rx + x, gy = ry + y;
        const mi = gy * W + gx;
        const v = m[mi];
        const o = (y * rw + x) * 4;
        const l = gx > 0 ? m[mi - 1] : v;
        const r = gx < W - 1 ? m[mi + 1] : v;
        const u = gy > 0 ? m[mi - W] : v;
        const dn = gy < H - 1 ? m[mi + W] : v;
        const on = v > 60;
        const isEdge = (on && (l < 60 || r < 60 || u < 60 || dn < 60)) ||
                       (!on && (l > 60 || r > 60 || u > 60 || dn > 60));
        if (isEdge) {
          part.data[o] = 86; part.data[o + 1] = 219; part.data[o + 2] = 255;
          part.data[o + 3] = 225;
        } else if (!on) {
          part.data[o] = 7; part.data[o + 1] = 8; part.data[o + 2] = 10;
          part.data[o + 3] = 128;
        } else {
          part.data[o + 3] = 0;
        }
      }
    }
    og.putImageData(part, rx, ry);
  }

  /* ------------------------------------------------------------ 遮罩笔刷 */
  _stamp(cx, cy, value, hard) {
    const r = this.brush / 2;
    const soft = Math.max(0.02, 1 - hard);
    const x0 = cx - r, x1 = cx + r, y0 = cy - r, y1 = cy + r;
    for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(this.h - 1, Math.ceil(y1)); y++) {
      for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(this.w - 1, Math.ceil(x1)); x++) {
        const dx = x - cx, dy = y - cy;
        const d = Math.sqrt(dx * dx + dy * dy) / r;
        if (d >= 1) continue;
        let f = clamp((1 - d) / soft, 0, 1);
        f = f * f * (3 - 2 * f);
        const i = y * this.w + x;
        if (value > 0) {
          const v = f * value;
          if (v > this.mask[i]) this.mask[i] = v;
        } else {
          this.mask[i] = this.mask[i] * (1 - f);
        }
      }
    }
    this._repaintRect(x0 - 1, y0 - 1, x1 + 1, y1 + 1);
  }

  _strokeTo(x, y) {
    if (!this.last) {
      this._stamp(x, y, this.tool === 'erase' ? 0 : 255, this.hardness);
      this.last = { x, y };
      return;
    }
    const dist = Math.hypot(x - this.last.x, y - this.last.y);
    const step = Math.max(1.5, this.brush * 0.22);
    const n = Math.max(1, Math.ceil(dist / step));
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const px = this.last.x + (x - this.last.x) * t;
      const py = this.last.y + (y - this.last.y) * t;
      this._stamp(px, py, this.tool === 'erase' ? 0 : 255, this.hardness);
    }
    this.last = { x, y };
  }

  /* ------------------------------------------------------------ 魔棒 */
  magicWand(x, y) {
    if (!this.wand) return;
    const { w, h, data } = this.wand;
    const sx = clamp(Math.round((x / this.w) * w), 0, w - 1);
    const sy = clamp(Math.round((y / this.h) * h), 0, h - 1);
    const si = (sy * w + sx) * 4;
    const r0 = data[si], g0 = data[si + 1], b0 = data[si + 2], a0 = data[si + 3];
    const tol = this.tolerance * 2.6;
    const visited = new Uint8Array(w * h);
    const filled = new Uint8Array(w * h);
    const stack = [sy * w + sx];
    let count = 0;

    while (stack.length) {
      const idx = stack.pop();
      if (visited[idx]) continue;
      visited[idx] = 1;
      const o = idx * 4;
      if (data[o + 3] < 8) continue;
      const dr = data[o] - r0, dg = data[o + 1] - g0, db = data[o + 2] - b0, da = data[o + 3] - a0;
      if (Math.sqrt(dr * dr + dg * dg + db * db + da * da) > tol) continue;
      if (filled[idx]) continue;
      filled[idx] = 255;
      count++;
      const px = idx % w, py = (idx / w) | 0;
      if (px > 0) stack.push(idx - 1);
      if (px < w - 1) stack.push(idx + 1);
      if (py > 0) stack.push(idx - w);
      if (py < h - 1) stack.push(idx + w);
    }
    if (!count) { this.onStatus('这里没有可选的连通区，调大容差试试'); return; }

    // 放大回原图尺寸
    const mc = makeCanvas(w, h);
    const mg = ctx2d(mc);
    const mid = mg.createImageData(w, h);
    for (let i = 0; i < w * h; i++) {
      mid.data[i * 4] = 255;
      mid.data[i * 4 + 1] = 255;
      mid.data[i * 4 + 2] = 255;
      mid.data[i * 4 + 3] = filled[i];
    }
    mg.putImageData(mid, 0, 0);

    const up = makeCanvas(this.w, this.h);
    const ug = ctx2d(up);
    ug.imageSmoothingEnabled = false;
    ug.drawImage(mc, 0, 0, w, h, 0, 0, this.w, this.h);
    const ud = ug.getImageData(0, 0, this.w, this.h).data;
    for (let i = 0; i < this.w * this.h; i++) {
      const raw = ud[i * 4 + 3];
      const v = this.wandCut ? 255 - raw : raw;
      if (v > this.mask[i]) this.mask[i] = v;
    }

    this.rebuildOverlay();
    this.draw();
    this.onChange(this.hasMask());
    this.onStatus(this.wandCut ? '已扣掉这块 · 剩下的就是素材' : '已留一块 · 再点点凑齐');
  }

  /* ------------------------------------------------------------ 自动抠图 */
  async auto() {
    if (this.busy || !this.src) return;
    this.busy = true;
    this.onStatus('模型准备中…');
    try {
      const small = downscaleCanvas(this.src, 1024);
      const dataURL = small.toDataURL('image/jpeg', 0.92);
      const res = await this._runWorker(dataURL);
      this._applyMask(res);
      this.onStatus('自动抠图完成，可以用刷子修一下边缘');
    } catch (err) {
      console.error(err);
      this.onStatus('自动抠图不可用：' + (err.message || '模型加载失败') + '。请用手刷或魔棒。');
      throw err;
    } finally {
      this.busy = false;
      this.draw();
      this.onChange(this.hasMask());
    }
  }

  _ensureWorker() {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./matte-worker.js', import.meta.url), { type: 'module' });
    w.onerror = (e) => {
      this._workerError = e.message || 'worker 出错';
    };
    this.worker = w;
    return w;
  }

  _runWorker(dataURL) {
    return new Promise((resolve, reject) => {
      let worker;
      try {
        worker = this._ensureWorker();
      } catch (e) {
        return reject(e);
      }
      const timer = setTimeout(() => reject(new Error('模型加载超时')), 1000 * 60 * 6);
      const onMsg = (e) => {
        const d = e.data;
        if (d.type === 'progress') {
          if (d.status === 'progress' && d.progress) {
            this.onStatus(`下载模型 ${Math.round(d.progress)}%（首次较慢）`);
          } else if (d.status === 'ready') {
            this.onStatus('模型就绪，开始显影…');
          }
        } else if (d.type === 'phase') {
          this.onStatus(d.message);
        } else if (d.type === 'result') {
          clearTimeout(timer);
          worker.removeEventListener('message', onMsg);
          resolve(d);
        } else if (d.type === 'error') {
          clearTimeout(timer);
          worker.removeEventListener('message', onMsg);
          reject(new Error(d.message));
        }
      };
      worker.addEventListener('message', onMsg);
      worker.postMessage({ type: 'run', dataURL });
    });
  }

  _applyMask({ w, h, data }) {
    // 把模型输出的单通道 mask 放大到原图尺寸
    const mc = makeCanvas(w, h);
    const mg = ctx2d(mc);
    const id = mg.createImageData(w, h);
    for (let i = 0; i < w * h; i++) {
      const v = data[i];
      id.data[i * 4] = v;
      id.data[i * 4 + 1] = v;
      id.data[i * 4 + 2] = v;
      id.data[i * 4 + 3] = 255;
    }
    mg.putImageData(id, 0, 0);

    const up = makeCanvas(this.w, this.h);
    const ug = ctx2d(up);
    ug.imageSmoothingEnabled = true;
    ug.imageSmoothingQuality = 'high';
    ug.drawImage(mc, 0, 0, w, h, 0, 0, this.w, this.h);
    const ud = ug.getImageData(0, 0, this.w, this.h).data;
    for (let i = 0; i < this.w * this.h; i++) this.mask[i] = ud[i * 4];
    this.rebuildOverlay();
    this.preview = false;
    this.composed = null;
  }

  /* ------------------------------------------------------------ 合成 */
  compose() {
    let m = this.mask.slice();
    if (this.grow > 0) m = dilateAlpha(m, this.w, this.h, Math.max(1, Math.round(this.grow)));
    else if (this.grow < 0) m = erodeAlpha(m, this.w, this.h, Math.max(1, Math.round(-this.grow)));
    if (this.feather > 0) m = featherAlpha(m, this.w, this.h, this.feather);

    const out = makeCanvas(this.w, this.h);
    const g = ctx2d(out);
    g.drawImage(this.src, 0, 0);
    const id = g.getImageData(0, 0, this.w, this.h);
    const d = id.data;
    const ds = clamp(this.despill, 0, 1);

    for (let i = 0, p = 0; i < m.length; i++, p += 4) {
      const a = (d[p + 3] * m[i]) / 255;
      d[p + 3] = a;
      if (ds > 0 && a > 4 && a < 252) {
        const af = a / 255;
        // 从白色背景反解，去掉抠图边上的白边
        const rr = (d[p] - 255 * (1 - af)) / Math.max(0.06, af);
        const gg = (d[p + 1] - 255 * (1 - af)) / Math.max(0.06, af);
        const bb = (d[p + 2] - 255 * (1 - af)) / Math.max(0.06, af);
        d[p] = d[p] * (1 - ds) + clamp(rr, 0, 255) * ds;
        d[p + 1] = d[p + 1] * (1 - ds) + clamp(gg, 0, 255) * ds;
        d[p + 2] = d[p + 2] * (1 - ds) + clamp(bb, 0, 255) * ds;
      }
    }
    g.putImageData(id, 0, 0);
    return this._trim(out);
  }

  _trim(canvas) {
    const g = ctx2d(canvas);
    const d = g.getImageData(0, 0, canvas.width, canvas.height).data;
    let x0 = canvas.width, y0 = canvas.height, x1 = 0, y1 = 0;
    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        if (d[(y * canvas.width + x) * 4 + 3] > 6) {
          if (x < x0) x0 = x;
          if (y < y0) y0 = y;
          if (x > x1) x1 = x;
          if (y > y1) y1 = y;
        }
      }
    }
    if (x1 <= x0 || y1 <= y0) return canvas;
    const pad = 2;
    x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
    x1 = Math.min(canvas.width - 1, x1 + pad); y1 = Math.min(canvas.height - 1, y1 + pad);
    const c = makeCanvas(x1 - x0 + 1, y1 - y0 + 1);
    ctx2d(c).drawImage(canvas, x0, y0, c.width, c.height, 0, 0, c.width, c.height);
    return c;
  }

  togglePreview() {
    if (!this.preview) this.composed = this.compose();
    this.preview = !this.preview;
    this.draw();
  }

  clear() {
    this.mask.fill(0);
    this.rebuildOverlay();
    this.draw();
    this.onChange(false);
  }

  invert() {
    for (let i = 0; i < this.mask.length; i++) this.mask[i] = 255 - this.mask[i];
    this.rebuildOverlay();
    this.draw();
    this.onChange(this.hasMask());
  }

  /* ------------------------------------------------------------ 交互 */
  _toImage(e) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left - this.tx) / this.scale,
      y: (e.clientY - rect.top - this.ty) / this.scale,
    };
  }

  _bind() {
    const c = this.canvas;

    c.addEventListener('pointerdown', (e) => {
      if (!this.src) return;
      c.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const p = this._toImage(e);
      if (this.pointers.size === 2) {
        this.panning = false;
        this.dragging = false;
        return;
      }
      if (this.tool === 'pan' || e.button === 1 || e.altKey) {
        this.panning = true;
        this.panStart = { x: e.clientX, y: e.clientY, tx: this.tx, ty: this.ty };
        return;
      }
      if (this.tool === 'wand') {
        this.magicWand(p.x, p.y);
        return;
      }
      this.dragging = true;
      this.last = null;
      this._strokeTo(p.x, p.y);
      this.draw();
    });

    c.addEventListener('pointermove', (e) => {
      if (!this.src) return;
      const p = this._toImage(e);
      this.cursor = p;
      if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (this._pinch) {
          this._zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, d / this._pinch);
        }
        this._pinch = d;
        this.draw();
        return;
      }
      this._pinch = null;

      if (this.panning && this.panStart) {
        this.tx = this.panStart.tx + (e.clientX - this.panStart.x);
        this.ty = this.panStart.ty + (e.clientY - this.panStart.y);
        this.draw();
        return;
      }
      if (this.dragging) {
        this._strokeTo(p.x, p.y);
      }
      this.draw();
    });

    const end = (e) => {
      this.pointers.delete(e.pointerId);
      this.dragging = false;
      this.panning = false;
      this.last = null;
      this._pinch = null;
      if (this.overlay) this.onChange(this.hasMask());
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);

    c.addEventListener('pointerleave', () => {
      this.cursor = null;
      this.draw();
    });

    c.addEventListener('wheel', (e) => {
      if (!this.src) return;
      e.preventDefault();
      const rect = c.getBoundingClientRect();
      const k = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      this._zoomAt(e.clientX - rect.left, e.clientY - rect.top, k);
      this.draw();
    }, { passive: false });

    c.addEventListener('dblclick', () => {
      this.fit();
      this.draw();
    });
  }

  _zoomAt(mx, my, k) {
    const ns = clamp(this.scale * k, 0.05, 8);
    const real = ns / this.scale;
    this.tx = mx - (mx - this.tx) * real;
    this.ty = my - (my - this.ty) * real;
    this.scale = ns;
  }
}
