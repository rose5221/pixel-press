/* ---------------------------------------------------------------
   PIXEL PRESS — app.js
   01 取景 → 02 剥离 → 03 像素窑 → 04 展墙 → 05 排字 → 06 显影 → 07 沉积
   手机端单列流程：顶部极简标题条 + 浮层工具 + 底部抽屉
--------------------------------------------------------------- */

import {
  $, $$, clamp, makeCanvas, ctx2d, uid, download,
  canvasToDataURL, dataURLToBlob, todayStamp, sleep,
} from './util.js';
import { Capture, shutterSound } from './capture.js';
import { MatteStudio } from './matte.js';
import { PALETTES, pixelate } from './pixel.js';
import { SUBSTRATES, makeSubstrate } from './substrate.js';
import { Board } from './board.js';
import { renderStamp } from './typo.js';
import { applyFilters } from './filters.js';
import { renderArtwork, exportSize } from './export.js';
import { Store } from './store.js';

/* ================================================================= 状态 */
const S = {
  step: 'capture',
  capMode: 'photo',
  source: null,          // 原始照片 canvas
  cutout: null,          // 抠好的素材
  machineResult: null,
  inventory: [],         // [{id, canvas, thumb}]
  subId: 'paper',
  subOpts: { seed: 7, color: '#F4EEE2', strength: 1 },
  customSub: null,
  projectId: uid(),
  edition: 1,
  filterPreset: 'none',
  filterStrength: 70,
  extras: { grain: true, glow: false, vignette: true },
  sizePreset: 'p45',
  typo: { mode: 'ink', text: '山海', size: 40, rough: 60, seed: 11 },
  lastStampId: null,
  compare: false,
};

const store = new Store();
let cap = null;
let matte = null;
let board = null;
let exportPreview = null;

/* ================================================================= 基础 */
function toast(msg, ms = 1800) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('on'), ms);
}

function bindRange(sel, onInput) {
  const el = $(sel);
  if (!el) return;
  el.addEventListener('input', () => onInput(Number(el.value)));
}

function presentCanvas(cv, src, pad = 26, smooth = false) {
  const host = cv.parentElement;
  if (!host) return;
  const cw = host.clientWidth, ch = host.clientHeight;
  if (!cw || !ch) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const k = Math.min((cw - pad * 2) / src.width, (ch - pad * 2) / src.height);
  const dw = Math.max(1, Math.round(src.width * k));
  const dh = Math.max(1, Math.round(src.height * k));
  cv.style.width = dw + 'px';
  cv.style.height = dh + 'px';
  cv.width = Math.round(dw * dpr);
  cv.height = Math.round(dh * dpr);
  const g = ctx2d(cv);
  g.imageSmoothingEnabled = smooth;
  g.clearRect(0, 0, cv.width, cv.height);
  g.drawImage(src, 0, 0, cv.width, cv.height);
}

/* ================================================================= 阶段切换 */
const STEPS = {
  capture: { no: '01', name: '取景', screen: 'capture' },
  matte: { no: '02', name: '剥离', screen: 'matte' },
  machine: { no: '03', name: '像素窑', screen: 'machine' },
  board: { no: '04', name: '展墙', screen: 'board' },
  typo: { no: '05', name: '排字', screen: 'board' },
  export: { no: '06', name: '显影', screen: 'export' },
  library: { no: '07', name: '沉积', screen: 'library' },
};

function go(step) {
  S.step = step;
  const meta = STEPS[step];
  $$('.screen').forEach((el) => el.classList.toggle('on', el.dataset.screen === meta.screen));
  $('#step-no').textContent = meta.no;
  $('#step-name').textContent = meta.name;
  $('#sheet-board').classList.toggle('hidden', step === 'typo');
  $('#sheet-typo').classList.toggle('hidden', step !== 'typo');
  $('#btn-gallery').classList.toggle('txt', step === 'typo');
  renderTopRight();

  if (step === 'board' || step === 'typo') {
    ensureBoard();
    if (step === 'board' && !S._boardHinted) {
      S._boardHinted = true;
      setTimeout(() => toast('拖动移动 · 双指缩放旋转 · 点空白取消选中'), 260);
    }
    setTimeout(() => board && board.layout(), 60);
    syncBoardUI();
  }
  if (step === 'export') {
    renderFilterStrip();
    refreshExport();
  }
  if (step === 'library') renderLibrary();
  if (step === 'machine') updateMachine();
  if (step === 'capture' && cap && !cap.active) {
    $('#cap-status').textContent = '点下面的圆钮开启摄像头';
  }
}

function renderTopRight() {
  const b = $('#btn-gallery');
  if (S.step === 'typo') {
    b.innerHTML = '<span class="tbtn">跳过</span>';
  } else {
    b.innerHTML = '<svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M4 15l4.5-4.5L13 15" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="15.5" cy="9.5" r="1.4" fill="currentColor"/></svg>';
  }
}

$('#btn-back').addEventListener('click', () => {
  const back = { matte: 'capture', machine: 'matte', board: 'machine', typo: 'board', export: 'board', library: 'capture' };
  const t = back[S.step];
  if (t) go(t);
});

$('#btn-gallery').addEventListener('click', () => {
  if (S.step === 'typo') go('export');
  else go('library');
});

/* ================================================================= 01 取景 */
function initCapture() {
  cap = new Capture($('#video'));

  $('#cap-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-mode]');
    if (!b) return;
    $$('#cap-tabs button').forEach((x) => x.classList.toggle('on', x === b));
    S.capMode = b.dataset.mode;
    if (S.capMode === 'upload') $('#file-capture').click();
    $('#cap-note').textContent =
      S.capMode === 'burst' ? '连拍三帧 · 自动取最清晰的一张'
        : S.capMode === 'upload' ? '从相册里挑一张 · 背景越干净越好'
          : '点圆钮拍一张 · 直接进剥离台';
  });

  $('#btn-cam-start').addEventListener('click', async () => {
    try {
      await cap.start('environment');
      $('#cap-status').textContent = '取景中 · AUTO CUT 已就绪';
      $('#btn-cam-start').textContent = '重新对焦';
    } catch (e) {
      $('#cap-status').textContent = '打不开摄像头：' + (e.message || e.name);
      toast('需要 https 或 localhost 才能调摄像头');
    }
  });

  $('#btn-flip').addEventListener('click', async () => {
    try { await cap.switchCamera(); toast('已切换镜头'); }
    catch (e) { toast('切换失败：' + (e.message || e.name)); }
  });

  $('#btn-shutter').addEventListener('click', shoot);

  $('#file-capture').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const c = await cap.fromFile(f, 2200);
    enterMatte(c);
    e.target.value = '';
  });
}

async function shoot() {
  if (!cap.active) {
    toast('先开启摄像头，或选择「上传」');
    $('#file-capture').click();
    return;
  }
  if (S.capMode === 'burst') {
    const frames = [];
    for (let i = 0; i < 3; i++) {
      frames.push(cap.shoot(2200));
      await sleep(120);
    }
    const best = frames.sort((a, b) => sharpness(b) - sharpness(a))[0];
    enterMatte(best);
  } else {
    const c = cap.shoot(2200);
    enterMatte(c);
  }
  shutterSound();
  flash();
}

function flash() {
  const v = $('.vf');
  v.animate([{ boxShadow: 'inset 0 0 0 100px rgba(255,255,255,.75)' },
    { boxShadow: 'inset 0 0 0 100px rgba(255,255,255,0)' }],
  { duration: 420, easing: 'ease-out' });
}

function sharpness(canvas) {
  const w = 180, h = Math.max(1, Math.round(canvas.height * (w / canvas.width)));
  const c = makeCanvas(w, h);
  const g = ctx2d(c);
  g.drawImage(canvas, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  let sum = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      const v = (d[i] + d[i + 1] + d[i + 2]) / 3;
      const l = (d[i - 4] + d[i] + d[i + 4]) / 3;
      sum += Math.abs(v - l);
    }
  }
  return sum;
}

function enterMatte(canvas) {
  S.source = canvas;
  go('matte');
  matte.fit();
  matte.setImage(canvas).then(() => {
    updateCutBtn();
    $('#matte-status').textContent = '边缘待定 · 用画笔补，或点「自动」';
  }).catch((e) => console.error(e));
}

/* ================================================================= 02 剥离 */
function initMatte() {
  matte = new MatteStudio({
    canvas: $('#matte-canvas'),
    onStatus: (txt) => { $('#matte-status').textContent = txt; },
    onChange: () => updateCutBtn(),
  });

  $$('.tool-grid .tool[data-tool]').forEach((b) => {
    b.addEventListener('click', () => {
      $$('.tool-grid .tool').forEach((x) => x.classList.remove('on'));
      b.classList.add('on');
      matte.tool = b.dataset.tool;
      $('#matte-status').textContent = {
        brush: '画笔：涂哪儿留哪儿',
        erase: '橡皮：擦掉多余',
        wand: '魔棒：点一块背景，它会自己长',
      }[matte.tool] || '';
    });
  });

  $('#btn-auto').addEventListener('click', async () => {
    const btn = $('#btn-auto');
    btn.disabled = true;
    $('#matte-status').textContent = 'AI 正在认主体 · 首次要下模型';
    try {
      await matte.auto();
      $('#matte-status').textContent = '自动结果出炉 · 不对就补两笔';
      updateCutBtn();
    } catch (e) {
      $('#matte-status').textContent = '自动抠图失败：' + (e.message || e) + ' · 改用手动';
    } finally {
      btn.disabled = false;
    }
  });

  $$('.chip[data-wand]').forEach((b) => {
    b.addEventListener('click', () => {
      matte.wandCut = b.dataset.wand === 'cut';
      $$('.chip[data-wand]').forEach((x) => x.classList.toggle('on', x === b));
      $$('.tool-grid .tool').forEach((x) => x.classList.toggle('on', x.dataset.tool === 'wand'));
      matte.tool = 'wand';
      $('#matte-status').textContent = matte.wandCut ? '魔棒：点背景，背景消失' : '魔棒：点物体，物体留下';
    });
  });

  bindRange('#rng-brush', (v) => { matte.brush = v; $('#lbl-brush').textContent = v; });
  bindRange('#rng-feather', (v) => { matte.feather = v; $('#lbl-feather').textContent = v; });
  bindRange('#rng-tol', (v) => { matte.tolerance = v; $('#lbl-tol').textContent = v; });

  $('#btn-matte-back').addEventListener('click', () => {
    matte.clear();
    updateCutBtn();
    $('#matte-status').textContent = '已清空 · 重新画一遍';
  });

  $('#btn-confirm-cut').addEventListener('click', () => {
    const cut = matte.compose();
    if (!cut || cut.width < 8) { toast('还没抠出东西'); return; }
    S.cutout = cut;
    go('machine');
    updateMachine();
  });
}

function updateCutBtn() {
  const has = matte && matte.hasMask && matte.hasMask();
  $('#btn-confirm-cut').disabled = !has;
  $('#btn-confirm-cut').style.opacity = has ? '1' : '.4';
}

/* ================================================================= 03 像素窑 */
function machineParams() {
  return {
    cells: Number($('#rng-cells').value),
    palette: $('#sel-palette').value,
    colors: Number($('#rng-colors').value),
    dither: $('#sel-dither').value,
    alphaCut: 0.52,
    outline: $('#sel-outline').value,
    scale: 0,
  };
}

function initMachine() {
  const sel = $('#sel-palette');
  sel.innerHTML = '<option value="auto">自动取色</option>' +
    Object.entries(PALETTES).map(([k, v]) => `<option value="${k}">${v.name}</option>`).join('');

  const refresh = () => {
    $('#lbl-cells').textContent = $('#rng-cells').value;
    $('#lbl-colors').textContent = $('#rng-colors').value;
    $('#field-colors').style.display = sel.value === 'auto' ? 'grid' : 'none';
    updateMachine();
  };
  ['#rng-cells', '#rng-colors', '#sel-palette', '#sel-dither', '#sel-outline']
    .forEach((id) => $(id).addEventListener('input', refresh));

  const presets = {
    handheld: { cells: 40, palette: 'pico8', dither: 'none', outline: 'dark', colors: 8 },
    print: { cells: 64, palette: 'auto', dither: 'fs', outline: 'none', colors: 6 },
    seal: { cells: 26, palette: 'ink', dither: 'bayer4', outline: 'none', colors: 3 },
    lab: { cells: 12, palette: 'auto', dither: 'fs', outline: 'light', colors: 12 },
  };
  $('#machine-presets').addEventListener('click', (e) => {
    const b = e.target.closest('.chip[data-preset]');
    if (!b) return;
    $$('#machine-presets .chip').forEach((x) => x.classList.toggle('on', x === b));
    const p = presets[b.dataset.preset];
    if (!p) return;
    $('#rng-cells').value = p.cells;
    $('#sel-palette').value = p.palette;
    $('#sel-dither').value = p.dither;
    $('#sel-outline').value = p.outline;
    $('#rng-colors').value = p.colors;
    refresh();
  });

  $('#btn-machine-back').addEventListener('click', () => go('matte'));
  $('#btn-machine-apply').addEventListener('click', () => {
    if (!S.machineResult) return;
    addInventory(S.machineResult);
    go('board');
    ensureBoard();
    setTimeout(() => {
      board.addAsset(S.machineResult, { w: 0.46, cy: 0.5, rot: 0 });
      renderDrawer();
    }, 120);
  });
}

let machineTimer = null;
function updateMachine() {
  if (!S.cutout) return;
  clearTimeout(machineTimer);
  machineTimer = setTimeout(() => {
    try {
      const res = pixelate(S.cutout, machineParams());
      S.machineResult = res.canvas;
      const draw = () => presentCanvas($('#machine-canvas'), res.canvas, 26, false);
      draw();
      requestAnimationFrame(draw);
      setTimeout(draw, 180);
    } catch (e) {
      console.error('[pixel]', e);
      toast('像素化出错：' + e.message);
    }
  }, 60);
}

/* ================================================================= 素材抽屉 */
function addInventory(canvas) {
  const thumb = makeCanvas(canvas.width, canvas.height);
  ctx2d(thumb).drawImage(canvas, 0, 0);
  S.inventory.push({ id: uid(), canvas, thumb: canvasToDataURL(thumb, 'image/png') });
  renderDrawer();
}

function renderDrawer() {
  const box = $('#drawer-items');
  if (!box) return;
  box.innerHTML = '';
  S.inventory.slice(-12).forEach((item) => {
    const b = document.createElement('button');
    b.className = 's-thumb';
    b.innerHTML = `<img src="${item.thumb}" alt="" />`;
    b.addEventListener('click', () => {
      ensureBoard();
      board.addAsset(item.canvas, { w: 0.42 });
      toast('又贴了一块');
    });
    box.appendChild(b);
  });
  const strip = $('#cap-strip');
  if (strip) {
    strip.innerHTML = '';
    S.inventory.slice(-6).forEach((item) => {
      const b = document.createElement('button');
      b.className = 's-thumb';
      b.innerHTML = `<img src="${item.thumb}" alt="" />`;
      b.addEventListener('click', () => {
        ensureBoard();
        board.addAsset(item.canvas, { w: 0.42 });
        go('board');
      });
      strip.appendChild(b);
    });
  }

  const plus = document.createElement('button');
  plus.className = 's-thumb add';
  plus.innerHTML = '<span>+</span>';
  plus.addEventListener('click', () => go('capture'));
  box.appendChild(plus);
}

/* ================================================================= 04 展墙 */
function ensureBoard() {
  if (board) return board;
  board = new Board({
    container: $('#board-host'),
    onChange: () => syncBoardUI(),
    onSelect: (it) => syncSelection(it),
    renderStamp: (params, w) => renderStamp(params, w || 900, null),
  });
  board.aspect = 0.8;
  applySubstrate();
  renderSubGrid();
  return board;
}

function applySubstrate() {
  if (!board) return;
  const { boardW, boardH } = board;
  if (S.subId === 'upload' && S.customSub) {
    board.setSubstrate(S.customSub, { id: 'upload', opts: S.subOpts });
    return;
  }
  const c = makeSubstrate(S.subId, boardW, boardH, S.subOpts);
  board.setSubstrate(c, { id: S.subId, opts: S.subOpts });
}

const subPreviewCache = new Map();
function subPreview(id) {
  const key = id + '|' + S.subOpts.color + '|' + S.subOpts.seed;
  if (subPreviewCache.has(key)) return subPreviewCache.get(key);
  let url = '';
  try {
    const c = makeSubstrate(id, 96, 96, { ...S.subOpts, strength: Math.max(0.35, S.subOpts.strength) });
    url = canvasToDataURL(c, 'image/jpeg', 0.8);
  } catch (e) { url = ''; }
  subPreviewCache.set(key, url);
  return url;
}

function renderSubGrid() {
  const box = $('#sub-grid');
  if (!box) return;
  box.innerHTML = '';
  const list = SUBSTRATES.concat([{ id: 'upload', name: '我的' }]);
  list.forEach((s) => {
    const b = document.createElement('button');
    b.className = 'sub-cell' + (S.subId === s.id ? ' on' : '');
    b.dataset.sub = s.id;
    const img = s.id === 'upload' && S.customSub
      ? canvasToDataURL(S.customSub, 'image/jpeg', 0.7)
      : (s.id === 'upload' ? '' : subPreview(s.id));
    b.innerHTML = `<i style="background-image:url('${img}')"></i><span>${s.name}</span>`;
    b.addEventListener('click', () => {
      if (s.id === 'upload') { $('#file-sub').click(); return; }
      S.subId = s.id;
      $$('#sub-grid .sub-cell').forEach((x) => x.classList.toggle('on', x === b));
      applySubstrate();
    });
    box.appendChild(b);
  });
}

function initBoardUI() {
  $('#board-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-tab]');
    if (!b) return;
    $$('#board-tabs button').forEach((x) => x.classList.toggle('on', x === b));
    $$('.tab-pane').forEach((p) => p.classList.toggle('hidden', p.dataset.pane !== b.dataset.tab));
  });

  bindRange('#rng-tex', (v) => {
    $('#lbl-tex').textContent = v;
    S.subOpts.strength = Math.max(0.05, v / 100);
    clearTimeout(initBoardUI._t);
    initBoardUI._t = setTimeout(applySubstrate, 140);
  });

  $('#inp-sub-color').addEventListener('input', (e) => {
    S.subOpts.color = e.target.value;
    S.subOpts.seed = 3 + Math.floor(Math.random() * 90);
    applySubstrate();
    renderSubGrid();
  });

  $('#btn-regen-sub').addEventListener('click', () => {
    S.subOpts.seed = 3 + Math.floor(Math.random() * 200);
    subPreviewCache.clear();
    applySubstrate();
    renderSubGrid();
  });

  $('#btn-crop-sub').addEventListener('click', () => {
    S.subOpts.age = !S.subOpts.age;
    applySubstrate();
    toast(S.subOpts.age ? '底板做了旧' : '底板恢复原样');
  });

  $('#file-sub').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const img = new Image();
    img.src = URL.createObjectURL(f);
    await new Promise((r) => { img.onload = r; img.onerror = r; });
    const c = makeCanvas(img.naturalWidth, img.naturalHeight);
    ctx2d(c).drawImage(img, 0, 0);
    S.customSub = c;
    S.subId = 'upload';
    applySubstrate();
    renderSubGrid();
    toast('底板上墙');
    e.target.value = '';
  });

  $$('.tab-pane[data-pane="layout"] .chip[data-aspect]').forEach((b) => {
    b.addEventListener('click', () => {
      $$('.tab-pane[data-pane="layout"] .chip').forEach((x) => x.classList.toggle('on', x === b));
      const a = b.dataset.aspect.split(':').map(Number);
      board.setAspect(a[0] / a[1]);
      setTimeout(applySubstrate, 30);
    });
  });

  $('#btn-board-save').addEventListener('click', () => saveProject());
  $('#btn-board-undo').addEventListener('click', () => {
    if (!board || !board.items.length) return;
    board.removeItem(board.items[board.items.length - 1].id);
  });

  $('#btn-center').addEventListener('click', () => {
    const it = selectedItem();
    if (!it) { toast('先点选一块素材'); return; }
    it.cx = 0.5; it.cy = 0.5;
    board.rebuild(); board.select(it.id); board.onChange();
  });
  $('#btn-dup').addEventListener('click', () => board && board.selectedId && board.duplicateItem(board.selectedId));
  $('#btn-flip').addEventListener('click', () => {
    const it = selectedItem();
    if (!it) { toast('先点选一块素材'); return; }
    it.flipX = !it.flipX;
    board.rebuild(); board.select(it.id); board.onChange();
  });
  $('#btn-raise').addEventListener('click', () => board && board.selectedId && board.raise(board.selectedId));
  $('#btn-del').addEventListener('click', () => board && board.selectedId && board.removeItem(board.selectedId));

  $('#btn-lower').addEventListener('click', () => board && board.selectedId && board.lower(board.selectedId));
  $('#btn-reset-item').addEventListener('click', () => {
    const it = selectedItem();
    if (!it) return;
    it.rot = 0; it.flipX = false; it.opacity = 1; it.w = 0.42;
    board.rebuild(); board.select(it.id); board.onChange();
  });

  bindRange('#rng-op', (v) => {
    $('#lbl-op').textContent = v;
    const it = selectedItem();
    if (!it) return;
    it.opacity = v / 100;
    board.rebuild(); board.select(it.id); board.onChange();
  });

  $('#btn-standby').addEventListener('click', () => saveProject());
  $('#btn-produce').addEventListener('click', () => {
    if (!board || !board.items.length) { toast('墙上还空着'); return; }
    go('typo');
  });

  // 排字
  initTypoUI();
}

function selectedItem() {
  if (!board || !board.selectedId) return null;
  return board.items.find((i) => i.id === board.selectedId) || null;
}

function syncBoardUI() {
  const it = selectedItem();
  ['#btn-center', '#btn-dup', '#btn-flip', '#btn-raise', '#btn-del'].forEach((id) => {
    const b = $(id);
    if (b) b.disabled = !it;
  });
}

function syncSelection(it) {
  syncBoardUI();
  if (it && it.opacity != null) {
    $('#rng-op').value = Math.round(it.opacity * 100);
    $('#lbl-op').textContent = Math.round(it.opacity * 100);
  }
}

/* --------------------------------------------------------------- 排字 */
const CHARS = ['山', '海', '雲', '風', '月', '川', '林', '火', '土', '人'];

function initTypoUI() {
  $('#style-strip').addEventListener('click', (e) => {
    const b = e.target.closest('.style[data-mode]');
    if (!b) return;
    $$('#style-strip .style').forEach((x) => x.classList.toggle('on', x === b));
    S.typo.mode = b.dataset.mode;
  });

  $('#inp-stamp').addEventListener('input', (e) => {
    S.typo.text = e.target.value;
  });

  $('#btn-stamp-shuffle').addEventListener('click', () => {
    S.typo.seed = 1 + Math.floor(Math.random() * 999);
    toast('换了一套笔触');
  });

  bindRange('#rng-rough', (v) => {
    S.typo.rough = v;
    $('#lbl-rough').textContent = v;
  });
  bindRange('#rng-stamp-size', (v) => {
    S.typo.size = v;
    $('#lbl-stamp-size').textContent = v;
  });

  const grid = $('#char-grid');
  CHARS.forEach((ch) => {
    const b = document.createElement('button');
    b.textContent = ch;
    b.addEventListener('click', () => {
      const inp = $('#inp-stamp');
      if (inp.value.length >= 8) inp.value = ch;
      else inp.value += ch;
      S.typo.text = inp.value;
    });
    grid.appendChild(b);
  });

  $('#btn-stamp-place').addEventListener('click', () => {
    if (!board) ensureBoard();
    const text = ($('#inp-stamp').value || '字').trim().slice(0, 8);
    if (!text) { toast('先打几个字'); return; }
    const params = {
      text,
      mode: S.typo.mode,
      font: 'song',
      weight: 700,
      color: '#12100E',
      size: clamp(S.typo.size / 100, 0.08, 1.1),
      seed: S.typo.seed,
      roughness: S.typo.rough / 100,
      tracking: 0,
    };
    let extra = null;
    if (params.mode === 'neg') {
      const probe = renderStamp({ ...params, mode: 'ink' }, board.boardW, null);
      const snap = board.stage.toCanvas({ pixelRatio: 1 });
      extra = {
        snapshot: snap,
        rect: {
          x: Math.round((board.boardW - probe.width) / 2),
          y: Math.round((board.boardH - probe.height) / 2),
        },
      };
    }
    const stamp = renderStamp(params, board.boardW, extra);
    const item = board.addStamp(params, {
      w: clamp(stamp.width / board.boardW, 0.12, 1.2),
      rot: (Math.random() * 8 - 4),
      cy: 0.5 + (Math.random() * 0.1 - 0.05),
    });
    S.lastStampId = item.id;
    toast('落纸 · 可拖动、可缩放');
  });

  $('#btn-typo-back').addEventListener('click', () => {
    if (!board) return;
    const id = S.lastStampId || (board.items.length ? board.items[board.items.length - 1].id : null);
    if (!id) { toast('没有可撤的字'); return; }
    board.removeItem(id);
    S.lastStampId = null;
  });
}

/* ================================================================= 06 显影 */
const FILTER_PRESETS = [
  { id: 'none', name: '原片', list: [] },
  { id: 'silver', name: '银盐', list: [{ id: 'duotone', s: 0.9 }, { id: 'grain', s: 0.45 }] },
  { id: 'warm', name: '暖鸦', list: [{ id: 'paper', s: 0.5 }, { id: 'glow', s: 0.45 }, { id: 'grain', s: 0.4 }] },
  { id: 'cold', name: '冷青', list: [{ id: 'duotone', s: 0.75 }, { id: 'scanline', s: 0.3 }] },
  { id: 'contrast', name: '高反差', list: [{ id: 'xerox', s: 0.9 }, { id: 'halftone', s: 0.45 }] },
  { id: 'fade', name: '褪色', list: [{ id: 'paper', s: 0.8 }, { id: 'grain', s: 0.55 }] },
];

function activeFilters() {
  const preset = FILTER_PRESETS.find((p) => p.id === S.filterPreset) || FILTER_PRESETS[0];
  const k = S.filterStrength / 100;
  const list = preset.list.map((f) => ({ id: f.id, strength: clamp(f.s * k, 0, 1) }));
  if (S.extras.grain) list.push({ id: 'grain', strength: 0.22 });
  if (S.extras.glow) list.push({ id: 'glow', strength: 0.3 });
  if (S.extras.vignette) list.push({ id: 'vignette', strength: 0.55 });
  return list;
}

function renderBoardAt(width) {
  const aspect = board ? board.aspect : 0.8;
  return renderArtwork({
    width,
    aspect,
    items: board ? board.items : [],
    assets: board ? board.assets : new Map(),
    substrateId: S.subId,
    substrateOpts: S.subOpts,
    customSource: S.customSub,
    renderStamp: (params, w) => renderStamp(params, w || width, null),
    mark: '',
  });
}

let filterThumbCache = null;
function renderFilterStrip() {
  const box = $('#filter-strip');
  if (!box) return;
  box.innerHTML = '';
  if (!filterThumbCache) {
    const base = renderBoardAt(150);
    filterThumbCache = {};
    FILTER_PRESETS.forEach((p) => {
      const c = makeCanvas(120, 120);
      const g = ctx2d(c);
      const k = Math.max(120 / base.width, 120 / base.height);
      const dw = base.width * k, dh = base.height * k;
      g.drawImage(base, (120 - dw) / 2, (120 - dh) / 2, dw, dh);
      let out = c;
      if (p.list.length) {
        out = applyFilters(c, p.list.map((f) => ({ id: f.id, strength: f.s })), {
          duotoneColors: [[20, 24, 30], [236, 226, 205]],
        });
      }
      filterThumbCache[p.id] = canvasToDataURL(out, 'image/jpeg', 0.8);
    });
  }
  FILTER_PRESETS.forEach((p) => {
    const b = document.createElement('button');
    b.className = 'f-cell' + (S.filterPreset === p.id ? ' on' : '');
    b.dataset.preset = p.id;
    b.innerHTML = `<i style="background-image:url('${filterThumbCache[p.id]}')"></i><span>${p.name}</span>`;
    b.addEventListener('click', () => {
      S.filterPreset = p.id;
      $$('.f-cell').forEach((x) => x.classList.toggle('on', x === b));
      refreshExport();
    });
    box.appendChild(b);
  });
}

function initExportUI() {
  bindRange('#rng-strength', (v) => {
    S.filterStrength = v;
    $('#lbl-strength').textContent = v;
    refreshExport();
  });

  $('#extras').addEventListener('click', (e) => {
    const b = e.target.closest('.chip[data-extra]');
    if (!b) return;
    S.extras[b.dataset.extra] = !S.extras[b.dataset.extra];
    b.classList.toggle('on', S.extras[b.dataset.extra]);
    refreshExport();
  });

  $('#sel-size').addEventListener('change', () => {
    S.sizePreset = $('#sel-size').value;
    refreshExport();
  });

  $('#btn-compare').addEventListener('click', () => {
    S.compare = !S.compare;
    $('#btn-compare').textContent = S.compare ? '看效果' : '对比';
    refreshExport();
  });

  $('#btn-deliver').addEventListener('click', deliver);
}

let exportTimer = null;
function refreshExport() {
  clearTimeout(exportTimer);
  exportTimer = setTimeout(() => {
    if (!board) return;
    const base = renderBoardAt(720);
    let out = base;
    if (!S.compare) {
      out = applyFilters(base, activeFilters(), {
        duotoneColors: S.filterPreset === 'cold' ? [[18, 32, 40], [226, 224, 210]] : [[20, 24, 30], [236, 226, 205]],
      });
    }
    exportPreview = out;
    const draw = () => presentCanvas($('#export-canvas'), out, 22, true);
    draw();
    requestAnimationFrame(draw);
    setTimeout(draw, 180);
    const mark = `${editionLabel()} · ${todayStamp()}`;
    $('#export-badge').textContent = `ILFORD · ${S.filterPreset === 'none' ? '+0' : '+' + S.filterStrength}`;
  }, 90);
}

function editionLabel() {
  return `No.${String(S.edition).padStart(4, '0')}`;
}

async function deliver() {
  if (!board) return;
  const btn = $('#btn-deliver');
  btn.disabled = true;
  btn.textContent = '压制中…';
  try {
    const size = exportSize(S.sizePreset, board.aspect);
    const full = renderArtwork({
      width: size.w,
      aspect: board.aspect,
      items: board.items,
      assets: board.assets,
      substrateId: S.subId,
      substrateOpts: S.subOpts,
      customSource: S.customSub,
      renderStamp: (params, w) => renderStamp(params, w || size.w, null),
      edition: editionLabel(),
      mark: `${editionLabel()} · ${todayStamp()}`,
    });
    const out = applyFilters(full, activeFilters(), {
      duotoneColors: S.filterPreset === 'cold' ? [[18, 32, 40], [226, 224, 210]] : [[20, 24, 30], [236, 226, 205]],
    });
    const data = canvasToDataURL(out, 'image/jpeg', 0.94);
    const thumbC = makeCanvas(240, Math.round(240 / board.aspect));
    ctx2d(thumbC).drawImage(out, 0, 0, thumbC.width, thumbC.height);
    await store.saveWork({
      id: uid(),
      created: Date.now(),
      edition: editionLabel(),
      size: `${size.w}×${size.h}`,
      image: data,
      thumb: canvasToDataURL(thumbC, 'image/jpeg', 0.8),
      title: S.typo.text || '未命名',
    });
    S.edition += 1;
    localStorage.setItem('pp-edition', S.edition);

    const blob = dataURLToBlob(data);
    const file = new File([blob], `pixelpress-${Date.now()}.jpg`, { type: 'image/jpeg' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: '像素压印' }); }
      catch (e) { /* 用户取消 */ }
    } else {
      download(blob, file.name);
    }
    go('library');
    toast('已沉积 · 相册里也有一份');
  } catch (e) {
    console.error(e);
    toast('出图失败：' + (e.message || e));
  } finally {
    btn.disabled = false;
    btn.textContent = '产出 →';
  }
}

/* ================================================================= 存档 */
async function saveProject() {
  if (!board) return;
  try {
    const thumb = makeCanvas(200, Math.round(200 / board.aspect));
    const g = ctx2d(thumb);
    g.drawImage(board.stage.toCanvas({ pixelRatio: 1 }), 0, 0, thumb.width, thumb.height);
    await store.saveProject({
      id: S.projectId,
      name: '未命名 · ' + board.items.length + ' 块',
      updated: Date.now(),
      aspect: board.aspect,
      board: board.toJSON(),
      subId: S.subId,
      thumb: canvasToDataURL(thumb, 'image/jpeg', 0.72),
    });
    toast('已暂存 · 回去再拍一块');
    go('capture');
  } catch (e) {
    console.error(e);
    toast('暂存失败：' + (e.message || e));
  }
}

/* ================================================================= 07 沉积 */
let libTab = 'works';

async function renderLibrary() {
  const box = $('#lib-list');
  box.innerHTML = '<div class="lib-empty">读取中…</div>';
  try {
    if (libTab === 'works') {
      const works = await store.listWorks();
      $('#lib-count').textContent = `${works.length} 层 · 进行中 ${S.inventory.length ? 1 : 0}`;
      if (!works.length) { box.innerHTML = '<div class="lib-empty">还没有产出 · 先压一张</div>'; return; }
      box.innerHTML = '';
      works.forEach((w) => box.appendChild(libRow(w, 'work')));
    } else {
      const list = await store.listProjects();
      $('#lib-count').textContent = `${list.length} 层积 · 可继续`;
      if (!list.length) { box.innerHTML = '<div class="lib-empty">没有存档 · 展墙里点「暂存」</div>'; return; }
      box.innerHTML = '';
      list.forEach((p) => box.appendChild(libRow(p, 'project')));
    }
  } catch (e) {
    box.innerHTML = '<div class="lib-empty">读取失败：' + e.message + '</div>';
  }
}

function libRow(item, kind) {
  const row = document.createElement('div');
  row.className = 'lib-item';
  const date = new Date(item.created || item.updated || Date.now());
  const dstr = `${date.getMonth() + 1}.${String(date.getDate()).padStart(2, '0')}`;
  row.innerHTML = `
    <div class="lt"><img src="${item.thumb || item.image}" alt="" /></div>
    <div class="lm">
      <div class="d">${dstr} · ${kind === 'work' ? item.edition || '' : '存档'}</div>
      <div class="n">${item.name || item.title || '未命名'}</div>
      <div class="s">${kind === 'work' ? item.size || '' : '继续制作'}</div>
    </div>
    <div class="act"><button>${kind === 'work' ? '存图' : '继续'}</button></div>`;
  row.querySelector('.act button').addEventListener('click', async (e) => {
    e.stopPropagation();
    if (kind === 'work') {
      const blob = dataURLToBlob(item.image);
      download(blob, `pixelpress-${item.id}.jpg`);
      toast('已导出');
    } else {
      await loadProject(item);
    }
  });
  return row;
}

async function loadProject(p) {
  go('board');
  ensureBoard();
  await board.loadJSON(p.board);
  S.subId = p.subId || p.board.substrateId || 'paper';
  S.projectId = p.id;
  applySubstrate();
  renderSubGrid();
  renderDrawer();
  toast('墙已复位 · 继续拍');
}

/* ================================================================= 启动 */
function init() {
  S.edition = Number(localStorage.getItem('pp-edition') || 1);
  initCapture();
  initMatte();
  initMachine();
  initBoardUI();
  initExportUI();

  $('#lib-list').parentElement.querySelector('.lib-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-lib]');
    if (!b) return;
    $$('.lib-tabs button').forEach((x) => x.classList.toggle('on', x === b));
    libTab = b.dataset.lib;
    renderLibrary();
  });
  $('#btn-new').addEventListener('click', () => go('capture'));

  window.addEventListener('resize', () => {
    if (S.step === 'machine' && S.machineResult) presentCanvas($('#machine-canvas'), S.machineResult, 26, false);
    if (S.step === 'export' && exportPreview) presentCanvas($('#export-canvas'), exportPreview, 22, true);
  });

  go('capture');
  renderDrawer();
  if (!('ontouchstart' in window)) document.body.classList.add('pointer');
}

window.PP = { S, go, get board() { return board; }, get matte() { return matte; }, store };

init();
