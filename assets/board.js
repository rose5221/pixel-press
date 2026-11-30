/* ---------------------------------------------------------------
   PIXEL PRESS — board.js
   拼贴台：Konva 场景，素材归一化坐标，换任何尺寸都能重排
--------------------------------------------------------------- */

import { clamp, makeCanvas, ctx2d } from './util.js';

const K = () => window.Konva;

export class Board {
  constructor({ container, onChange, onSelect, renderStamp }) {
    this.container = container;
    this.onChange = onChange || (() => {});
    this.onSelect = onSelect || (() => {});
    this.renderStamp = renderStamp || null;

    this.aspect = 1 / Math.SQRT2; // 宽/高
    this.items = [];
    this.assets = new Map(); // id -> canvas
    this.selectedId = null;

    this.substrate = null;
    this.substrateId = 'paper';
    this.substrateOpts = { seed: 7, color: '#F4EEE2' };

    this.boardW = 600;
    this.boardH = Math.round(600 / this.aspect);

    this._initStage();
    this._observe();
    this.layout();
  }

  _initStage() {
    const Konva = K();
    this.stage = new Konva.Stage({ container: this.container, width: 600, height: 850 });
    this.bgLayer = new Konva.Layer({ listening: false });
    this.layer = new Konva.Layer();
    this.guideLayer = new Konva.Layer({ listening: false });
    this.stage.add(this.bgLayer);
    this.stage.add(this.layer);
    this.stage.add(this.guideLayer);

    this.stage.on('pointerdown', (e) => {
      if (e.target === this.stage || e.target.attrs.id === '__bg') {
        this.select(null);
      }
    });
  }

  _observe() {
    let t = null;
    this._ro = new ResizeObserver(() => {
      clearTimeout(t);
      t = setTimeout(() => this.layout(), 80);
    });
    this._ro.observe(this.container);
  }

  /* ------------------------------------------------------------- 布局 */
  layout() {
    const pad = 24;
    const cw = this.container.clientWidth - pad * 2;
    const ch = this.container.clientHeight - pad * 2;
    if (cw < 40 || ch < 40) return;

    let boardW = cw;
    let boardH = cw / this.aspect;
    if (boardH > ch) {
      boardH = ch;
      boardW = ch * this.aspect;
    }
    const changed = Math.abs(boardW - this.boardW) > 1 || Math.abs(boardH - this.boardH) > 1;
    this.boardW = Math.round(boardW);
    this.boardH = Math.round(boardH);

    this.stage.width(this.boardW);
    this.stage.height(this.boardH);
    this.stage.position({ x: 0, y: 0 });
    // Konva 的 stage.position 会偏移绘制内容；居中要改容器 div 的位置
    const content = this.stage.content;
    if (content) {
      content.style.position = 'absolute';
      content.style.left = Math.round((this.container.clientWidth - this.boardW) / 2) + 'px';
      content.style.top = Math.round((this.container.clientHeight - this.boardH) / 2) + 'px';
    }

    if (this.substrate) this._paintSubstrate();
    if (changed || this.items.length) this.rebuild();
    this.stage.batchDraw();
  }

  setAspect(aspect) {
    this.aspect = aspect;
    this.layout();
    this.onChange();
  }

  /* ------------------------------------------------------------- 底板 */
  setSubstrate(canvas, meta = {}) {
    this.substrate = canvas;
    if (meta.id) this.substrateId = meta.id;
    if (meta.opts) this.substrateOpts = meta.opts;
    this._paintSubstrate();
    this.bgLayer.batchDraw();
    this.onChange();
  }

  _paintSubstrate() {
    const Konva = K();
    const { boardW, boardH } = this;
    let src = this.substrate;
    // 纹理按当前尺寸重新裁切 / 缩放
    if (src.width !== boardW || src.height !== boardH) {
      const c = makeCanvas(boardW, boardH);
      const g = ctx2d(c);
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = 'high';
      g.drawImage(src, 0, 0, src.width, src.height, 0, 0, boardW, boardH);
      src = c;
    }
    this.bgLayer.destroyChildren();
    const node = new Konva.Image({
      id: '__bg', image: src, x: 0, y: 0, width: boardW, height: boardH, listening: false,
    });
    this.bgLayer.add(node);
  }

  /* ------------------------------------------------------------- 素材 */
  registerAsset(canvas) {
    const id = 'a' + Math.random().toString(36).slice(2, 8);
    this.assets.set(id, canvas);
    return id;
  }

  addAsset(canvas, opts = {}) {
    const assetId = this.registerAsset(canvas);
    const aspect = canvas.height / canvas.width;
    const w = opts.w || 0.42;
    const item = {
      id: 'i' + Math.random().toString(36).slice(2, 8),
      kind: 'img',
      assetId,
      cx: opts.cx != null ? opts.cx : 0.5,
      cy: opts.cy != null ? opts.cy : 0.62,
      w,
      aspect,
      rot: opts.rot != null ? opts.rot : (Math.random() * 12 - 6),
      opacity: opts.opacity != null ? opts.opacity : 1,
      flipX: false,
      blend: opts.blend || 'source-over',
    };
    this.items.push(item);
    this.rebuild();
    this.select(item.id);
    this.onChange();
    return item;
  }

  addStamp(params, opts = {}) {
    const item = {
      id: 'i' + Math.random().toString(36).slice(2, 8),
      kind: 'stamp',
      params,
      cx: opts.cx != null ? opts.cx : 0.5,
      cy: opts.cy != null ? opts.cy : 0.5,
      w: opts.w || 0.6,
      aspect: 0.4,
      rot: opts.rot != null ? opts.rot : (Math.random() * 14 - 7),
      opacity: opts.opacity != null ? opts.opacity : 0.95,
      flipX: false,
      blend: opts.blend || 'multiply',
    };
    this.items.push(item);
    this.rebuild();
    this.select(item.id);
    this.onChange();
    return item;
  }

  removeItem(id) {
    this.items = this.items.filter((i) => i.id !== id);
    if (this.selectedId === id) this.selectedId = null;
    this.rebuild();
    this.onChange();
  }

  duplicateItem(id) {
    const it = this.items.find((i) => i.id === id);
    if (!it) return;
    const copy = JSON.parse(JSON.stringify(it));
    copy.id = 'i' + Math.random().toString(36).slice(2, 8);
    copy.cx += 0.06;
    copy.cy += 0.06;
    if (it.kind === 'img' && !this.assets.has(it.assetId)) return;
    this.items.push(copy);
    this.rebuild();
    this.select(copy.id);
    this.onChange();
  }

  clearItems() {
    this.items = [];
    this.selectedId = null;
    this.rebuild();
    this.onChange();
  }

  select(id) {
    this.selectedId = id;
    if (this.tr) {
      if (id) {
        const node = this.layer.findOne('#' + id);
        if (node) this.tr.nodes([node]);
      } else {
        this.tr.nodes([]);
      }
    }
    this.layer.batchDraw();
    this.onSelect(id ? this.items.find((i) => i.id === id) : null);
  }

  /* ------------------------------------------------------------- 重建场景 */
  rebuild() {
    const Konva = K();
    this.layer.destroyChildren();
    this.guideLayer.destroyChildren();
    this.tr = null;

    const { boardW, boardH } = this;

    for (const it of this.items) {
      let canvas = null;
      if (it.kind === 'img') {
        canvas = this.assets.get(it.assetId);
      } else if (this.renderStamp) {
        canvas = this.renderStamp(it.params, boardW, null);
        if (canvas) it.aspect = canvas.height / canvas.width;
      }
      if (!canvas) continue;

      const w = it.w * boardW;
      const h = w * it.aspect;
      const node = new Konva.Image({
        id: it.id,
        image: canvas,
        x: it.cx * boardW,
        y: it.cy * boardH,
        width: w,
        height: h,
        offsetX: w / 2,
        offsetY: h / 2,
        rotation: it.rot,
        opacity: it.opacity,
        draggable: true,
        scaleX: it.flipX ? -1 : 1,
      });
      node.globalCompositeOperation = it.blend || 'source-over';

      node.on('dragstart', () => this.select(it.id));
      node.on('dragmove', () => this._snap(node));
      node.on('dragend', () => {
        it.cx = node.x() / boardW;
        it.cy = node.y() / boardH;
        this.guideLayer.destroyChildren();
        this.guideLayer.batchDraw();
        this.onChange();
      });
      node.on('transformend', () => {
        const sc = node.scaleX();
        const scY = node.scaleY();
        it.w = clamp((node.width() * Math.abs(sc)) / boardW, 0.02, 3);
        it.rot = node.rotation();
        node.scaleX(it.flipX ? -Math.sign(sc || 1) : Math.sign(sc || 1));
        node.scaleY(Math.sign(scY || 1));
        node.width(it.w * boardW);
        node.height(it.w * boardW * it.aspect);
        node.offsetX(node.width() / 2);
        node.offsetY(node.height() / 2);
        it.cx = node.x() / boardW;
        it.cy = node.y() / boardH;
        this.onChange();
        this.onSelect(it);
      });
      node.on('dblclick', () => {
        const idx = this.items.indexOf(it);
        if (idx >= 0 && idx < this.items.length - 1) {
          this.items.splice(idx, 1);
          this.items.push(it);
          this.rebuild();
        }
      });

      this.layer.add(node);
    }

    this.tr = new Konva.Transformer({
      rotateEnabled: true,
      keepRatio: true,
      centeredScaling: true,
      enabledAnchors: ['top-left', 'top-right', 'bottom-left', 'bottom-right'],
      anchorSize: 11,
      anchorCornerRadius: 2,
      anchorFill: '#F7F2E8',
      anchorStroke: '#F7F2E8',
      borderStroke: '#F7F2E8',
      borderStrokeWidth: 1,
      borderDash: [],
      rotateAnchorOffset: 28,
      ignoreStroke: true,
    });
    this.layer.add(this.tr);
    if (this.selectedId) {
      const node = this.layer.findOne('#' + this.selectedId);
      if (node) this.tr.nodes([node]);
    }
    this.layer.batchDraw();
    this.stage.batchDraw();
  }

  _snap(node) {
    const Konva = K();
    const { boardW, boardH } = this;
    const th = 10;
    const cx = node.x();
    const cy = node.y();
    this.guideLayer.destroyChildren();

    if (Math.abs(cx - boardW / 2) < th) {
      node.x(boardW / 2);
      this.guideLayer.add(new Konva.Line({
        points: [boardW / 2, 0, boardW / 2, boardH],
        stroke: '#D9A05B', strokeWidth: 1, dash: [6, 6], opacity: 0.7,
      }));
    }
    if (Math.abs(cy - boardH / 2) < th) {
      node.y(boardH / 2);
      this.guideLayer.add(new Konva.Line({
        points: [0, boardH / 2, boardW, boardH / 2],
        stroke: '#D9A05B', strokeWidth: 1, dash: [6, 6], opacity: 0.7,
      }));
    }
    this.guideLayer.batchDraw();
  }

  raise(id) {
    const idx = this.items.findIndex((i) => i.id === id);
    if (idx < 0) return;
    const it = this.items.splice(idx, 1)[0];
    this.items.push(it);
    this.rebuild();
    this.onChange();
  }

  lower(id) {
    const idx = this.items.findIndex((i) => i.id === id);
    if (idx <= 0) return;
    const it = this.items.splice(idx, 1)[0];
    this.items.splice(idx - 1, 0, it);
    this.rebuild();
    this.onChange();
  }

  /* ------------------------------------------------------------- 存取 */
  toJSON() {
    return {
      aspect: this.aspect,
      substrateId: this.substrateId,
      substrateOpts: this.substrateOpts,
      items: JSON.parse(JSON.stringify(this.items)),
      assets: Array.from(this.assets.entries()).map(([id, canvas]) => ({
        id, data: canvas.toDataURL('image/png'),
      })),
    };
  }

  async loadJSON(data) {
    this.items = data.items || [];
    this.aspect = data.aspect || 1 / Math.SQRT2;
    this.substrateId = data.substrateId || 'paper';
    this.substrateOpts = data.substrateOpts || { seed: 7, color: '#F4EEE2' };
    this.assets = new Map();
    for (const a of data.assets || []) {
      const img = new Image();
      await new Promise((res) => { img.onload = res; img.onerror = res; img.src = a.data; });
      const c = makeCanvas(img.naturalWidth || 2, img.naturalHeight || 2);
      ctx2d(c).drawImage(img, 0, 0);
      this.assets.set(a.id, c);
    }
    this.selectedId = null;
    this.layout();
    this.rebuild();
  }
}
