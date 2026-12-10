// ① 캔버스 그리기: 레이어, 붓·지우개·채우기·색 뽑기·도형, 필압, 되돌리기, 확대·이동
import { toast, download, stamp, typing, currentTab, onTab } from './util.js';

const UNDO_MAX = 40;
const SWATCHES = ['#222222', '#ffffff', '#e74c3c', '#f39c12', '#f1c40f', '#2ecc71', '#1abc9c', '#3498db', '#5b4bdb', '#9b59b6', '#e91e63', '#8d6e63'];

export function initPaint(app) {
  const $ = (id) => document.getElementById(id);
  const stage = $('paintStage');
  const view = $('paintView');
  const vctx = view.getContext('2d');

  let W = 1024, H = 1024;
  let layers = [];
  let active = 0;
  let seq = 1;
  let tool = 'brush';
  let undo = [], redo = [];
  let dirty = false;
  const vt = { s: 1, x: 0, y: 0 }; // 화면 변환: 화면 = 문서 * s + (x, y)

  const temp = document.createElement('canvas'); // 붓 한 획을 모아 두는 곳 (겹쳐도 진해지지 않게)
  const tctx = temp.getContext('2d');
  let preview = null; // 도형 미리보기 {kind, x0, y0, x1, y1}

  const opt = () => ({
    color: $('pColor').value,
    size: +$('pSize').value,
    alpha: +$('pAlpha').value / 100,
    pressure: $('pPressure').checked,
    shapeFill: $('pShapeFill').checked,
  });

  // ---------- 레이어 ----------
  function makeLayer(name, fillWhite = false) {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (fillWhite) { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H); }
    return { id: seq++, name, canvas: c, ctx, visible: true, opacity: 1 };
  }
  function reset(w = W, h = H) {
    W = w; H = h;
    layers = [makeLayer('배경', true), makeLayer('레이어 1')];
    active = 1;
    undo = []; redo = [];
    temp.width = W; temp.height = H;
    fit(); renderLayers(); render();
  }
  const cur = () => layers[active];

  function renderLayers() {
    const ul = $('layerList');
    ul.innerHTML = '';
    // 위쪽 레이어가 목록 위에 오도록 거꾸로
    for (let i = layers.length - 1; i >= 0; i--) {
      const L = layers[i];
      const li = document.createElement('li');
      li.className = i === active ? 'on' : '';
      li.dataset.index = i;
      const eye = document.createElement('button');
      eye.textContent = L.visible ? '👁' : '—';
      eye.title = '보이기/숨기기';
      eye.addEventListener('click', (e) => { e.stopPropagation(); L.visible = !L.visible; renderLayers(); render(); });
      const nm = document.createElement('span');
      nm.className = 'nm';
      nm.textContent = L.name;
      nm.title = '두 번 눌러 이름 바꾸기';
      li.append(eye, nm);
      li.addEventListener('click', () => { active = i; renderLayers(); });
      li.addEventListener('dblclick', () => { const n = prompt('레이어 이름', L.name); if (n) { L.name = n.slice(0, 40); renderLayers(); } });
      ul.appendChild(li);
    }
    $('lAlpha').value = Math.round(cur().opacity * 100);
  }

  $('lAdd').addEventListener('click', () => { layers.splice(active + 1, 0, makeLayer('레이어 ' + (layers.length))); active++; renderLayers(); render(); });
  $('lDel').addEventListener('click', () => {
    if (layers.length <= 1) { toast('레이어는 최소 1개가 필요합니다'); return; }
    if (!confirm(`"${cur().name}" 레이어를 지울까요? (되돌리기 안 됨)`)) return;
    const id = cur().id;
    layers.splice(active, 1);
    undo = undo.filter((u) => u.id !== id); redo = redo.filter((u) => u.id !== id);
    active = Math.max(0, active - 1);
    renderLayers(); render();
  });
  $('lUp').addEventListener('click', () => { if (active < layers.length - 1) { [layers[active], layers[active + 1]] = [layers[active + 1], layers[active]]; active++; renderLayers(); render(); } });
  $('lDown').addEventListener('click', () => { if (active > 0) { [layers[active], layers[active - 1]] = [layers[active - 1], layers[active]]; active--; renderLayers(); render(); } });
  $('lAlpha').addEventListener('input', (e) => { cur().opacity = +e.target.value / 100; render(); });

  // ---------- 되돌리기 ----------
  function snapshot(L = cur()) {
    undo.push({ id: L.id, data: L.ctx.getImageData(0, 0, W, H) });
    if (undo.length > UNDO_MAX) undo.shift();
    redo = [];
    dirty = true;
  }
  function swap(from, to) {
    const u = from.pop();
    if (!u) return false;
    const L = layers.find((l) => l.id === u.id);
    if (!L || L.canvas.width !== u.data.width || L.canvas.height !== u.data.height) return swap(from, to);
    to.push({ id: L.id, data: L.ctx.getImageData(0, 0, W, H) });
    L.ctx.putImageData(u.data, 0, 0);
    render();
    return true;
  }
  $('pUndo').addEventListener('click', () => swap(undo, redo) || toast('더 되돌릴 것이 없습니다'));
  $('pRedo').addEventListener('click', () => swap(redo, undo) || toast('다시 할 것이 없습니다'));
  $('pClear').addEventListener('click', () => { snapshot(); cur().ctx.clearRect(0, 0, W, H); render(); });

  // ---------- 화면 ----------
  function resizeView() {
    const r = stage.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    view.width = Math.max(1, Math.round(r.width * dpr));
    view.height = Math.max(1, Math.round(r.height * dpr));
    render();
  }
  function fit() {
    const r = stage.getBoundingClientRect();
    if (!r.width || !r.height) return;
    vt.s = Math.min((r.width - 24) / W, (r.height - 24) / H);
    vt.s = Math.max(0.05, vt.s);
    vt.x = (r.width - W * vt.s) / 2;
    vt.y = (r.height - H * vt.s) / 2;
    render();
  }
  let checker = null;
  function render() {
    const dpr = window.devicePixelRatio || 1;
    vctx.setTransform(1, 0, 0, 1, 0, 0);
    vctx.clearRect(0, 0, view.width, view.height);
    vctx.setTransform(dpr * vt.s, 0, 0, dpr * vt.s, dpr * vt.x, dpr * vt.y);
    if (!checker) {
      const c = document.createElement('canvas'); c.width = c.height = 16;
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 16, 16); x.fillStyle = '#d0d0d0'; x.fillRect(0, 0, 8, 8); x.fillRect(8, 8, 8, 8);
      checker = vctx.createPattern(c, 'repeat');
    }
    vctx.fillStyle = checker;
    vctx.fillRect(0, 0, W, H);
    vctx.imageSmoothingEnabled = vt.s < 2;
    layers.forEach((L, i) => {
      if (!L.visible) return;
      vctx.globalAlpha = L.opacity;
      vctx.drawImage(L.canvas, 0, 0);
      if (i === active && stroke && stroke.kind === 'brush') {
        vctx.globalAlpha = L.opacity * stroke.alpha;
        vctx.drawImage(temp, 0, 0);
      }
    });
    vctx.globalAlpha = 1;
    if (preview) { drawShape(vctx, preview, true); }
    vctx.strokeStyle = '#0005';
    vctx.lineWidth = 1 / vt.s;
    vctx.strokeRect(0, 0, W, H);
  }
  new ResizeObserver(() => { const had = view.width > 1; resizeView(); if (!had) fit(); }).observe(stage);
  onTab((t) => { if (t === 'paint') requestAnimationFrame(() => { resizeView(); }); });

  const toDoc = (e) => {
    const r = view.getBoundingClientRect();
    return { x: (e.clientX - r.left - vt.x) / vt.s, y: (e.clientY - r.top - vt.y) / vt.s };
  };

  // ---------- 도구 ----------
  document.querySelectorAll('#paintTools button').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
  function setTool(t) {
    tool = t;
    document.querySelectorAll('#paintTools button').forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
    view.style.cursor = t === 'picker' ? 'copy' : t === 'fill' ? 'cell' : 'crosshair';
  }
  const sw = $('swatches');
  SWATCHES.forEach((c) => {
    const b = document.createElement('button');
    b.style.background = c; b.title = c;
    b.addEventListener('click', () => { $('pColor').value = c; });
    sw.appendChild(b);
  });
  $('pSize').addEventListener('input', (e) => { $('pSizeOut').value = e.target.value; });
  $('pAlpha').addEventListener('input', (e) => { $('pAlphaOut').value = e.target.value; });

  function hexToRgb(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }

  function composite() {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d', { willReadFrequently: true });
    layers.forEach((L) => { if (L.visible) { x.globalAlpha = L.opacity; x.drawImage(L.canvas, 0, 0); } });
    return c;
  }

  // 채우기: 보이는 모든 레이어를 기준으로 영역을 찾고, 지금 레이어에 칠한다
  function floodFill(px, py, hex, alpha, tol = 32) {
    px = Math.floor(px); py = Math.floor(py);
    if (px < 0 || py < 0 || px >= W || py >= H) return false;
    const src = composite().getContext('2d').getImageData(0, 0, W, H).data;
    const i0 = (py * W + px) * 4;
    const t = [src[i0], src[i0 + 1], src[i0 + 2], src[i0 + 3]];
    const same = (i) => Math.abs(src[i] - t[0]) <= tol && Math.abs(src[i + 1] - t[1]) <= tol && Math.abs(src[i + 2] - t[2]) <= tol && Math.abs(src[i + 3] - t[3]) <= tol;
    const mask = new Uint8Array(W * H);
    const stack = [px, py];
    while (stack.length) {
      const y = stack.pop(), x0 = stack.pop();
      let x = x0;
      while (x >= 0 && !mask[y * W + x] && same((y * W + x) * 4)) x--;
      x++;
      let up = false, down = false;
      while (x < W && !mask[y * W + x] && same((y * W + x) * 4)) {
        mask[y * W + x] = 1;
        if (y > 0) { const m = !mask[(y - 1) * W + x] && same(((y - 1) * W + x) * 4); if (m && !up) { stack.push(x, y - 1); up = true; } else if (!m) up = false; }
        if (y < H - 1) { const m = !mask[(y + 1) * W + x] && same(((y + 1) * W + x) * 4); if (m && !down) { stack.push(x, y + 1); down = true; } else if (!m) down = false; }
        x++;
      }
    }
    // 경계의 흰 틈이 남지 않도록 1픽셀 넓힘
    const grown = mask.slice();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (mask[y * W + x]) continue;
      if ((x > 0 && mask[y * W + x - 1]) || (x < W - 1 && mask[y * W + x + 1]) || (y > 0 && mask[(y - 1) * W + x]) || (y < H - 1 && mask[(y + 1) * W + x])) grown[y * W + x] = 1;
    }
    const L = cur();
    snapshot(L);
    const img = L.ctx.getImageData(0, 0, W, H);
    const d = img.data;
    const [r, g, b] = hexToRgb(hex);
    const a = alpha;
    for (let k = 0; k < grown.length; k++) {
      if (!grown[k]) continue;
      const i = k * 4;
      const da = d[i + 3] / 255;
      const oa = a + da * (1 - a);
      d[i] = Math.round((r * a + d[i] * da * (1 - a)) / oa);
      d[i + 1] = Math.round((g * a + d[i + 1] * da * (1 - a)) / oa);
      d[i + 2] = Math.round((b * a + d[i + 2] * da * (1 - a)) / oa);
      d[i + 3] = Math.round(oa * 255);
    }
    L.ctx.putImageData(img, 0, 0);
    return true;
  }

  function pick(x, y) {
    x = Math.floor(x); y = Math.floor(y);
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const d = composite().getContext('2d').getImageData(x, y, 1, 1).data;
    const hex = '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('');
    $('pColor').value = hex;
    toast('색을 골랐습니다: ' + hex);
    setTool('brush');
  }

  function drawShape(ctx, p, isPreview) {
    const o = opt();
    let { x0, y0, x1, y1 } = p;
    if (p.square && p.kind !== 'line') { const d = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)); x1 = x0 + Math.sign(x1 - x0 || 1) * d; y1 = y0 + Math.sign(y1 - y0 || 1) * d; }
    if (p.square && p.kind === 'line') { // 45도 단위로 고정
      const ang = Math.round(Math.atan2(y1 - y0, x1 - x0) / (Math.PI / 4)) * (Math.PI / 4);
      const len = Math.hypot(x1 - x0, y1 - y0);
      x1 = x0 + Math.cos(ang) * len; y1 = y0 + Math.sin(ang) * len;
    }
    ctx.save();
    ctx.globalAlpha = (isPreview ? cur().opacity : 1) * o.alpha;
    ctx.strokeStyle = ctx.fillStyle = o.color;
    ctx.lineWidth = o.size; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath();
    if (p.kind === 'line') { ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); }
    else if (p.kind === 'rect') { ctx.rect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)); o.shapeFill ? ctx.fill() : ctx.stroke(); }
    else if (p.kind === 'ellipse') { ctx.ellipse((x0 + x1) / 2, (y0 + y1) / 2, Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2, 0, 0, Math.PI * 2); o.shapeFill ? ctx.fill() : ctx.stroke(); }
    ctx.restore();
  }

  // ---------- 포인터 (그리기·확대·이동) ----------
  let stroke = null;
  const pointers = new Map();
  let pinch = null;
  let spaceDown = false;
  let pan = null;

  function seg(ctx, a, b, o, erase) {
    const pa = o.pressure && a.p > 0 ? a.p : 0.5, pb = o.pressure && b.p > 0 ? b.p : 0.5;
    const k = o.pressure ? 2 : 1; // 압력 0.5 = 원래 굵기
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = erase ? '#000' : o.color;
    ctx.lineWidth = Math.max(0.5, o.size * ((pa + pb) / 2) * k);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x + 0.01, b.y); ctx.stroke();
  }

  function cancelStroke() {
    if (!stroke) return;
    if (stroke.kind === 'eraser') { const u = undo.pop(); if (u) cur().ctx.putImageData(u.data, 0, 0); }
    stroke = null; preview = null; tctx.clearRect(0, 0, W, H); render();
  }

  view.addEventListener('pointerdown', (e) => {
    view.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) { // 두 손가락: 그리던 것 취소하고 확대/이동
      cancelStroke();
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, s: vt.s, x: vt.x, y: vt.y };
      return;
    }
    if (pointers.size > 2) return;
    if (e.button === 1 || e.button === 2 || spaceDown) { pan = { x: e.clientX, y: e.clientY, vx: vt.x, vy: vt.y }; e.preventDefault(); return; }
    if (e.button !== 0) return;
    const L = cur();
    if (!L.visible) { toast('숨긴 레이어에는 그릴 수 없습니다 (👁 눌러 보이기)'); return; }
    const p = toDoc(e);
    const o = opt();
    if (tool === 'fill') { floodFill(p.x, p.y, o.color, o.alpha); render(); return; }
    if (tool === 'picker') { pick(p.x, p.y); return; }
    if (tool === 'line' || tool === 'rect' || tool === 'ellipse') {
      stroke = { kind: 'shape' };
      preview = { kind: tool, x0: p.x, y0: p.y, x1: p.x, y1: p.y, square: e.shiftKey };
      render(); return;
    }
    const pt = { x: p.x, y: p.y, p: e.pressure };
    if (tool === 'eraser') {
      snapshot(L);
      stroke = { kind: 'eraser', last: pt, o };
      L.ctx.save(); L.ctx.globalCompositeOperation = 'destination-out'; L.ctx.globalAlpha = o.alpha; seg(L.ctx, pt, pt, o, true); L.ctx.restore();
    } else {
      tctx.clearRect(0, 0, W, H);
      stroke = { kind: 'brush', last: pt, o, alpha: o.alpha };
      seg(tctx, pt, pt, o, false);
    }
    render();
  });

  view.addEventListener('pointermove', (e) => {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      const r = view.getBoundingClientRect();
      const ns = Math.min(32, Math.max(0.05, pinch.s * d / (pinch.d || 1)));
      const dx = (pinch.cx - r.left - pinch.x) / pinch.s, dy = (pinch.cy - r.top - pinch.y) / pinch.s;
      vt.s = ns; vt.x = cx - r.left - dx * ns; vt.y = cy - r.top - dy * ns;
      render(); return;
    }
    if (pan) { vt.x = pan.vx + e.clientX - pan.x; vt.y = pan.vy + e.clientY - pan.y; render(); return; }
    if (!stroke) return;
    const p = toDoc(e);
    if (stroke.kind === 'shape') { preview.x1 = p.x; preview.y1 = p.y; preview.square = e.shiftKey; render(); return; }
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ce of evs.length ? evs : [e]) {
      const q = toDoc(ce);
      const pt = { x: q.x, y: q.y, p: ce.pressure };
      if (stroke.kind === 'eraser') {
        const L = cur();
        L.ctx.save(); L.ctx.globalCompositeOperation = 'destination-out'; L.ctx.globalAlpha = stroke.o.alpha; seg(L.ctx, stroke.last, pt, stroke.o, true); L.ctx.restore();
      } else {
        seg(tctx, stroke.last, pt, stroke.o, false);
      }
      stroke.last = pt;
    }
    render();
  });

  function endPointer(e) {
    pointers.delete(e.pointerId);
    if (pinch) { if (pointers.size < 2) pinch = null; return; }
    if (pan) { pan = null; return; }
    if (!stroke) return;
    const L = cur();
    if (stroke.kind === 'brush') {
      snapshot(L);
      L.ctx.save(); L.ctx.globalAlpha = stroke.alpha; L.ctx.drawImage(temp, 0, 0); L.ctx.restore();
      tctx.clearRect(0, 0, W, H);
    } else if (stroke.kind === 'shape' && preview) {
      if (Math.hypot(preview.x1 - preview.x0, preview.y1 - preview.y0) > 1) { snapshot(L); drawShape(L.ctx, preview, false); }
      preview = null;
    }
    stroke = null;
    render();
  }
  view.addEventListener('pointerup', endPointer);
  view.addEventListener('pointercancel', (e) => { pointers.delete(e.pointerId); pinch = null; pan = null; cancelStroke(); });
  view.addEventListener('contextmenu', (e) => e.preventDefault());
  view.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = view.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    const ns = Math.min(32, Math.max(0.05, vt.s * Math.exp(-e.deltaY * 0.0015)));
    vt.x = mx - (mx - vt.x) * ns / vt.s; vt.y = my - (my - vt.y) * ns / vt.s; vt.s = ns;
    render();
  }, { passive: false });

  window.addEventListener('keydown', (e) => {
    if (currentTab() !== 'paint' || typing(e)) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); e.shiftKey ? $('pRedo').click() : $('pUndo').click(); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); $('pRedo').click(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'Space') { spaceDown = true; view.style.cursor = 'grab'; e.preventDefault(); return; }
    const map = { b: 'brush', e: 'eraser', g: 'fill', i: 'picker', l: 'line', r: 'rect', o: 'ellipse' };
    if (map[k]) setTool(map[k]);
    if (k === '0') fit();
    if (k === '[') { $('pSize').value = Math.max(1, +$('pSize').value - 2); $('pSize').dispatchEvent(new Event('input')); }
    if (k === ']') { $('pSize').value = Math.min(120, +$('pSize').value + 2); $('pSize').dispatchEvent(new Event('input')); }
  });
  window.addEventListener('keyup', (e) => { if (e.code === 'Space') { spaceDown = false; setTool(tool); } });

  // ---------- 가져오기·내보내기 ----------
  function addImageLayer(img, name = '사진') {
    const L = makeLayer(String(name).slice(0, 30));
    const s = Math.min(W / img.width, H / img.height);
    const w = img.width * s, h = img.height * s;
    L.ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
    layers.splice(active + 1, 0, L);
    active++;
    dirty = true;
    renderLayers(); render();
    toast('새 레이어로 넣었습니다');
    return L;
  }
  $('pImport').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      const bmp = await createImageBitmap(f);
      addImageLayer(bmp, f.name.replace(/\.[^.]+$/, ''));
    } catch { toast('이 형식의 사진은 읽을 수 없습니다'); }
  });
  function exportBlob() { return new Promise((res) => composite().toBlob(res, 'image/png')); }
  $('pExport').addEventListener('click', async () => { download(await exportBlob(), `canvas-${stamp()}.png`); dirty = false; });
  $('pToGallery').addEventListener('click', async () => { await app.gallery.add(await exportBlob(), { kind: 'paint', w: W, h: H }); toast('갤러리에 담았습니다'); });

  $('pSizeSel').addEventListener('change', (e) => {
    const [w, h] = e.target.value.split('x').map(Number);
    if (w === W && h === H) return;
    if (!confirm(`캔버스를 ${w}×${h}로 바꿀까요? 그림이 새 크기에 맞춰 늘어나고, 되돌리기 기록은 지워집니다.`)) { e.target.value = `${W}x${H}`; return; }
    for (const L of layers) {
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const x = c.getContext('2d', { willReadFrequently: true });
      x.drawImage(L.canvas, 0, 0, w, h);
      L.canvas = c; L.ctx = x;
    }
    W = w; H = h; temp.width = w; temp.height = h;
    undo = []; redo = [];
    fit();
  });

  window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

  reset(1024, 1024);
  setTool('brush');

  return {
    addImageLayer,
    exportBlob,
    // 시험용
    _state: () => ({ W, H, layers: layers.map((l) => ({ name: l.name, visible: l.visible, opacity: l.opacity })), active, undo: undo.length, redo: redo.length, vt: { ...vt } }),
    _pixel: (x, y) => [...composite().getContext('2d').getImageData(x, y, 1, 1).data],
    _layerPixel: (i, x, y) => [...layers[i].ctx.getImageData(x, y, 1, 1).data],
    _toScreen: (x, y) => { const r = view.getBoundingClientRect(); return { x: r.left + vt.x + x * vt.s, y: r.top + vt.y + y * vt.s }; },
  };
}
