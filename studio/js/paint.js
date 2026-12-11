// ① 캔버스: 그림판 전체 기능(선택·자유 선택·잘라내기/복사/붙여넣기·자르기·텍스트·연필·붓·에어브러시·지우개·채우기·색 뽑기·도형 8종·회전·뒤집기·크기)
//          + 포토샵식(레이어 블렌드 모드·복제·병합, 조정·필터 18종, 선택 영역 안에만 적용)
import { toast, download, stamp, typing, currentTab, onTab, dialog, saveImageDialog } from './util.js';
import { FILTERS, applyFilter, BLEND_MODES } from './filters.js';

const UNDO_MAX = 40;
const UNDO_BYTES = 400 * 1024 * 1024;
const SWATCHES = ['#222222', '#ffffff', '#7f7f7f', '#e74c3c', '#f39c12', '#f1c40f', '#2ecc71', '#1abc9c', '#3498db', '#5b4bdb', '#9b59b6', '#e91e63', '#8d6e63', '#f5cba7'];
const STROKE_TOOLS = new Set(['brush', 'pencil', 'airbrush']);
const SHAPE_TOOLS = new Set(['line', 'rect', 'roundrect', 'ellipse', 'triangle', 'diamond', 'arrow', 'star']);
const FONTS = [['sans-serif', '고딕'], ['serif', '명조'], ['monospace', '고정폭'], ['cursive', '손글씨'], ['"Malgun Gothic", sans-serif', '맑은 고딕']];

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
  let sel = null;       // { kind:'rect'|'lasso', pts:[[x,y]...], x, y, w, h }
  let clip = null;      // { canvas, x, y }
  const vt = { s: 1, x: 0, y: 0 };

  const temp = document.createElement('canvas');
  const tctx = temp.getContext('2d');
  let preview = null;   // 도형/선택 미리보기

  const opt = () => ({
    color: $('pColor').value, color2: $('pColor2').value,
    size: +$('pSize').value, alpha: +$('pAlpha').value / 100,
    pressure: $('pPressure').checked, shapeMode: $('pShapeMode').value,
  });
  const newCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const ctx2d = (c) => c.getContext('2d', { willReadFrequently: true });

  // ---------- 레이어 ----------
  function makeLayer(name, fillWhite = false, w = W, h = H) {
    const c = newCanvas(w, h);
    const ctx = ctx2d(c);
    if (fillWhite) { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h); }
    return { id: seq++, name, canvas: c, ctx, visible: true, opacity: 1, blend: 'source-over', preview: null };
  }
  function reset(w = W, h = H) {
    W = w; H = h;
    layers = [makeLayer('배경', true), makeLayer('레이어 1')];
    active = 1; undo = []; redo = []; sel = null;
    temp.width = W; temp.height = H;
    fit(); renderLayers(); render();
  }
  const cur = () => layers[active];

  function renderLayers() {
    const ul = $('layerList');
    ul.innerHTML = '';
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
      nm.textContent = L.name + (L.blend !== 'source-over' ? ` · ${BLEND_MODES.find((b) => b[0] === L.blend)?.[1] || ''}` : '');
      nm.title = '두 번 눌러 이름 바꾸기';
      li.append(eye, nm);
      li.addEventListener('click', () => { active = i; renderLayers(); });
      li.addEventListener('dblclick', () => { const n = prompt('레이어 이름', L.name); if (n) { L.name = n.slice(0, 40); renderLayers(); } });
      ul.appendChild(li);
    }
    $('lAlpha').value = Math.round(cur().opacity * 100);
    $('lBlend').value = cur().blend;
  }
  const blendSel = $('lBlend');
  BLEND_MODES.forEach(([v, t]) => { const o = document.createElement('option'); o.value = v; o.textContent = t; blendSel.appendChild(o); });
  blendSel.addEventListener('change', () => { cur().blend = blendSel.value; renderLayers(); render(); dirty = true; });

  $('lAdd').addEventListener('click', () => { layers.splice(active + 1, 0, makeLayer('레이어 ' + layers.length)); active++; renderLayers(); render(); });
  $('lDel').addEventListener('click', () => {
    if (layers.length <= 1) { toast('레이어는 최소 1개가 필요합니다'); return; }
    docSnapshot();
    layers.splice(active, 1);
    active = Math.max(0, active - 1);
    renderLayers(); render();
    toast('레이어를 지웠습니다 (↶ 되돌리기 가능)');
  });
  $('lUp').addEventListener('click', () => { if (active < layers.length - 1) { [layers[active], layers[active + 1]] = [layers[active + 1], layers[active]]; active++; renderLayers(); render(); } });
  $('lDown').addEventListener('click', () => { if (active > 0) { [layers[active], layers[active - 1]] = [layers[active - 1], layers[active]]; active--; renderLayers(); render(); } });
  $('lAlpha').addEventListener('input', (e) => { cur().opacity = +e.target.value / 100; render(); });
  $('lDup').addEventListener('click', () => {
    const L = cur(), N = makeLayer(L.name + ' 복사');
    N.ctx.drawImage(L.canvas, 0, 0); N.opacity = L.opacity; N.blend = L.blend;
    layers.splice(active + 1, 0, N); active++; renderLayers(); render();
  });
  $('lMerge').addEventListener('click', () => {
    if (active === 0) { toast('맨 아래 레이어는 합칠 곳이 없습니다'); return; }
    docSnapshot();
    const up = cur(), down = layers[active - 1];
    if (up.visible) { down.ctx.save(); down.ctx.globalAlpha = up.opacity; down.ctx.globalCompositeOperation = up.blend; down.ctx.drawImage(up.canvas, 0, 0); down.ctx.restore(); }
    layers.splice(active, 1); active--;
    renderLayers(); render();
  });
  $('lFlatten').addEventListener('click', () => {
    if (layers.length < 2) return;
    docSnapshot();
    const c = composite();
    const L = makeLayer('배경');
    L.ctx.drawImage(c, 0, 0);
    layers = [L]; active = 0;
    renderLayers(); render();
  });

  // ---------- 되돌리기 (레이어 한 장 / 문서 전체) ----------
  const bytesOf = (u) => (u.type === 'doc' ? u.layers.reduce((n, l) => n + l.data.data.length, 0) : u.data.data.length);
  function pushUndo(u) {
    undo.push(u);
    let total = undo.reduce((n, x) => n + bytesOf(x), 0);
    while (undo.length > 1 && (undo.length > UNDO_MAX || total > UNDO_BYTES)) total -= bytesOf(undo.shift());
    redo = []; dirty = true;
  }
  function snapshot(L = cur()) { pushUndo({ type: 'layer', id: L.id, data: L.ctx.getImageData(0, 0, W, H) }); }
  function docState() {
    return { type: 'doc', W, H, active, layers: layers.map((l) => ({ id: l.id, name: l.name, visible: l.visible, opacity: l.opacity, blend: l.blend, data: l.ctx.getImageData(0, 0, l.canvas.width, l.canvas.height) })) };
  }
  function docSnapshot() { pushUndo(docState()); }
  function restoreDoc(s) {
    W = s.W; H = s.H; temp.width = W; temp.height = H;
    layers = s.layers.map((l) => {
      const c = newCanvas(l.data.width, l.data.height); const ctx = ctx2d(c); ctx.putImageData(l.data, 0, 0);
      return { id: l.id, name: l.name, canvas: c, ctx, visible: l.visible, opacity: l.opacity, blend: l.blend, preview: null };
    });
    active = Math.min(s.active, layers.length - 1);
    sel = null; renderLayers(); fit();
  }
  function swap(from, to) {
    const u = from.pop();
    if (!u) return false;
    if (u.type === 'doc') { to.push(docState()); restoreDoc(u); return true; }
    const L = layers.find((l) => l.id === u.id);
    if (!L || L.canvas.width !== u.data.width || L.canvas.height !== u.data.height) return swap(from, to);
    to.push({ type: 'layer', id: L.id, data: L.ctx.getImageData(0, 0, W, H) });
    L.ctx.putImageData(u.data, 0, 0);
    render();
    return true;
  }
  $('pUndo').addEventListener('click', () => swap(undo, redo) || toast('더 되돌릴 것이 없습니다'));
  $('pRedo').addEventListener('click', () => swap(redo, undo) || toast('다시 할 것이 없습니다'));
  $('pClear').addEventListener('click', () => { snapshot(); withSel(cur().ctx, (c) => c.clearRect(0, 0, W, H)); render(); });

  // ---------- 선택 영역 ----------
  function makeSel(kind, pts) {
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    let x = Math.max(0, Math.floor(Math.min(...xs))), y = Math.max(0, Math.floor(Math.min(...ys)));
    let x2 = Math.min(W, Math.ceil(Math.max(...xs))), y2 = Math.min(H, Math.ceil(Math.max(...ys)));
    if (x2 - x < 2 || y2 - y < 2) return null;
    return { kind, pts, x, y, w: x2 - x, h: y2 - y };
  }
  function selPath(s = sel, dx = 0, dy = 0) {
    const p = new Path2D();
    s.pts.forEach(([x, y], i) => (i ? p.lineTo(x + dx, y + dy) : p.moveTo(x + dx, y + dy)));
    p.closePath();
    return p;
  }
  function withSel(ctx, fn) { ctx.save(); if (sel) ctx.clip(selPath()); fn(ctx); ctx.restore(); }
  const rectPts = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  function selectAll() { sel = makeSel('rect', rectPts(0, 0, W, H)); render(); }
  function deselect() { sel = null; render(); }
  function needSel() { if (!sel) { toast('먼저 ⬚ 선택 도구로 영역을 고르세요 (Ctrl+A = 전체)'); return false; } return true; }

  function copySel() {
    if (!needSel()) return false;
    const L = cur();
    const c = newCanvas(sel.w, sel.h);
    const x = c.getContext('2d');
    x.save(); x.translate(-sel.x, -sel.y); x.clip(selPath()); x.drawImage(L.canvas, 0, 0); x.restore();
    clip = { canvas: c, x: sel.x, y: sel.y };
    // 시스템 클립보드에도 넣기 (가능한 브라우저만)
    try {
      if (navigator.clipboard && window.ClipboardItem) c.toBlob((b) => b && navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]).catch(() => {}));
    } catch {}
    return true;
  }
  function cutSel() { if (!copySel()) return; snapshot(); withSel(cur().ctx, (c) => c.clearRect(0, 0, W, H)); render(); toast('잘라냈습니다 (Ctrl+V 로 붙여넣기)'); }
  function deleteSel() { if (!needSel()) return; snapshot(); withSel(cur().ctx, (c) => c.clearRect(0, 0, W, H)); render(); }
  function fillSel() {
    if (!needSel()) return;
    const o = opt(); snapshot();
    withSel(cur().ctx, (c) => { c.globalAlpha = o.alpha; c.fillStyle = o.color; c.fillRect(0, 0, W, H); });
    render();
  }
  function pasteCanvas(c, x = 0, y = 0, name = '붙여넣기') {
    const L = makeLayer(name);
    if (c.width > W || c.height > H) { const s = Math.min(W / c.width, H / c.height); L.ctx.drawImage(c, 0, 0, c.width * s, c.height * s); }
    else L.ctx.drawImage(c, Math.min(x, W - c.width), Math.min(y, H - c.height));
    layers.splice(active + 1, 0, L); active++;
    sel = null; dirty = true;
    renderLayers(); render(); setTool('move');
    toast('새 레이어로 붙여넣었습니다. ✥ 이동 도구로 끌어서 옮기세요');
  }
  function paste() { if (!clip) { toast('붙여넣을 것이 없습니다 (먼저 복사·잘라내기)'); return; } pasteCanvas(clip.canvas, clip.x, clip.y); }
  function cropSel() {
    if (!needSel()) return;
    docSnapshot();
    const { x, y, w, h } = sel;
    for (const L of layers) { const c = newCanvas(w, h); const cx = ctx2d(c); cx.drawImage(L.canvas, -x, -y); L.canvas = c; L.ctx = cx; }
    W = w; H = h; temp.width = w; temp.height = h; sel = null;
    fit(); toast(`${w}×${h}로 잘랐습니다`);
  }

  // ---------- 이미지 메뉴 ----------
  function rotateCanvas(deg) {
    docSnapshot();
    const sw = deg % 180 !== 0;
    const nw = sw ? H : W, nh = sw ? W : H;
    for (const L of layers) {
      const c = newCanvas(nw, nh); const x = ctx2d(c);
      x.translate(nw / 2, nh / 2); x.rotate((deg * Math.PI) / 180); x.drawImage(L.canvas, -W / 2, -H / 2);
      L.canvas = c; L.ctx = x;
    }
    W = nw; H = nh; temp.width = W; temp.height = H; sel = null; fit();
  }
  function flipLayer(horiz) {
    const L = cur(); snapshot(L);
    const c = newCanvas(W, H); const x = c.getContext('2d');
    if (sel) { // 선택 영역만 뒤집기
      x.save(); x.clip(selPath());
      const cx = sel.x + sel.w / 2, cy = sel.y + sel.h / 2;
      x.translate(cx, cy); x.scale(horiz ? -1 : 1, horiz ? 1 : -1); x.translate(-cx, -cy);
      x.drawImage(L.canvas, 0, 0); x.restore();
      withSel(L.ctx, (k) => k.clearRect(0, 0, W, H));
      L.ctx.drawImage(c, 0, 0);
    } else {
      x.translate(horiz ? W : 0, horiz ? 0 : H); x.scale(horiz ? -1 : 1, horiz ? 1 : -1); x.drawImage(L.canvas, 0, 0);
      L.ctx.clearRect(0, 0, W, H); L.ctx.drawImage(c, 0, 0);
    }
    render();
  }
  async function resizeDialog() {
    const v = await dialog({
      title: '📐 캔버스 크기', okText: '바꾸기',
      fields: [
        { id: 'w', label: '가로(px)', type: 'number', min: 16, max: 4096, value: W },
        { id: 'h', label: '세로(px)', type: 'number', min: 16, max: 4096, value: H },
        { id: 'mode', label: '방법', type: 'select', options: [['stretch', '그림도 같이 늘리기/줄이기'], ['extend', '그림은 그대로, 가운데 기준 여백 추가/자르기']], value: 'stretch' },
        { id: 'keep', label: '비율 유지(가로 기준)', type: 'checkbox', value: false },
      ],
    });
    if (!v) return;
    let w = Math.round(Math.min(4096, Math.max(16, v.w || W)));
    let h = Math.round(Math.min(4096, Math.max(16, v.keep ? w * H / W : (v.h || H))));
    if (w === W && h === H) return;
    resizeDoc(w, h, v.mode);
  }
  function resizeDoc(w, h, mode = 'stretch') {
    docSnapshot();
    layers.forEach((L, i) => {
      const c = newCanvas(w, h); const x = ctx2d(c);
      if (mode === 'extend' && i === 0 && L.name === '배경') { x.fillStyle = '#ffffff'; x.fillRect(0, 0, w, h); }
      x.imageSmoothingQuality = 'high';
      if (mode === 'stretch') x.drawImage(L.canvas, 0, 0, w, h);
      else x.drawImage(L.canvas, Math.round((w - W) / 2), Math.round((h - H) / 2));
      L.canvas = c; L.ctx = x;
    });
    W = w; H = h; temp.width = w; temp.height = h; sel = null; fit();
  }

  // ---------- 조정·필터 ----------
  function filtered(L, key, params) {
    const r = sel ? { x: sel.x, y: sel.y, w: sel.w, h: sel.h } : { x: 0, y: 0, w: W, h: H };
    const img = applyFilter(L.ctx.getImageData(r.x, r.y, r.w, r.h), key, params);
    const piece = newCanvas(r.w, r.h); piece.getContext('2d').putImageData(img, 0, 0);
    const out = newCanvas(W, H); const o = out.getContext('2d');
    o.drawImage(L.canvas, 0, 0);
    o.save(); if (sel) o.clip(selPath());
    o.clearRect(r.x, r.y, r.w, r.h); o.drawImage(piece, r.x, r.y);
    o.restore();
    return out;
  }
  function commitFiltered(L, out) { snapshot(L); L.ctx.clearRect(0, 0, W, H); L.ctx.drawImage(out, 0, 0); L.preview = null; render(); }
  async function runFilter(key) {
    const L = cur(), f = FILTERS[key];
    if (!L.visible) { toast('숨긴 레이어입니다'); return; }
    if (!f.params.length) { commitFiltered(L, filtered(L, key, {})); toast(f.name + ' 적용'); return; }
    let lastOut = null, lastKey = '';
    const v = await dialog({
      title: `🎛 ${f.name}${sel ? ' (선택 영역)' : ''}`, okText: '적용', fields: f.params.map((p) => ({ ...p })),
      html: '<label class="mField"><span>미리보기</span><input type="checkbox" data-pv checked></label>',
      onChange: (vals, box) => {
        const on = box.querySelector('[data-pv]').checked;
        if (!on) { L.preview = null; render(); return; }
        const k = JSON.stringify(vals);
        if (k !== lastKey) { lastOut = filtered(L, key, vals); lastKey = k; }
        L.preview = lastOut; render();
      },
      onOpen: (box) => box.querySelector('[data-pv]').addEventListener('change', () => box.querySelector('.mBody').dispatchEvent(new Event('input'))),
    });
    L.preview = null;
    if (!v) { render(); return; }
    commitFiltered(L, JSON.stringify(v) === lastKey && lastOut ? lastOut : filtered(L, key, v));
    toast(f.name + ' 적용');
  }
  function buildFilterMenu() {
    const box = $('menuFilter');
    let group = '';
    for (const [k, f] of Object.entries(FILTERS)) {
      if (f.group !== group) { group = f.group; const h = document.createElement('div'); h.className = 'menuHead'; h.textContent = group; box.appendChild(h); }
      const b = document.createElement('button'); b.textContent = f.name + (f.params.length ? '…' : ''); b.dataset.filter = k;
      b.addEventListener('click', () => runFilter(k));
      box.appendChild(b);
    }
  }
  buildFilterMenu();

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
    vt.s = Math.max(0.05, Math.min((r.width - 24) / W, (r.height - 24) / H));
    vt.x = (r.width - W * vt.s) / 2;
    vt.y = (r.height - H * vt.s) / 2;
    render();
  }
  let checker = null, ants = 0;
  function render() {
    const dpr = window.devicePixelRatio || 1;
    vctx.setTransform(1, 0, 0, 1, 0, 0);
    vctx.clearRect(0, 0, view.width, view.height);
    vctx.setTransform(dpr * vt.s, 0, 0, dpr * vt.s, dpr * vt.x, dpr * vt.y);
    if (!checker) {
      const c = newCanvas(16, 16);
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 16, 16); x.fillStyle = '#d0d0d0'; x.fillRect(0, 0, 8, 8); x.fillRect(8, 8, 8, 8);
      checker = vctx.createPattern(c, 'repeat');
    }
    vctx.fillStyle = checker;
    vctx.fillRect(0, 0, W, H);
    vctx.imageSmoothingEnabled = vt.s < 2;
    // 레이어끼리의 블렌드가 바둑판 무늬와 섞이지 않도록 따로 합성한 뒤 올린다
    const comp = compositeView();
    vctx.drawImage(comp, 0, 0);
    if (preview) drawShape(vctx, preview, true);
    if (sel || (preview && preview.selKind)) {
      const p = preview && preview.selKind ? selPath({ pts: preview.pts }) : selPath();
      vctx.save();
      vctx.lineWidth = 1 / vt.s;
      vctx.setLineDash([5 / vt.s, 4 / vt.s]);
      vctx.strokeStyle = '#000'; vctx.lineDashOffset = -ants / vt.s; vctx.stroke(p);
      vctx.strokeStyle = '#fff'; vctx.lineDashOffset = (-ants + 4.5) / vt.s; vctx.stroke(p);
      vctx.restore();
    }
    vctx.strokeStyle = '#0005';
    vctx.lineWidth = 1 / vt.s;
    vctx.strokeRect(0, 0, W, H);
  }
  let compCanvas = null;
  function compositeView() {
    if (!compCanvas || compCanvas.width !== W || compCanvas.height !== H) compCanvas = newCanvas(W, H);
    const x = compCanvas.getContext('2d');
    x.clearRect(0, 0, W, H);
    layers.forEach((L, i) => {
      if (!L.visible) return;
      let src = L.preview || L.canvas;
      if (i === active && stroke && STROKE_TOOLS.has(stroke.kind)) {
        // 그리는 중인 획을 레이어에 얹어서 보여 준다
        const t = newCanvas(W, H); const tc = t.getContext('2d');
        tc.drawImage(src, 0, 0);
        tc.save(); if (sel) tc.clip(selPath()); tc.globalAlpha = stroke.alpha; tc.drawImage(temp, 0, 0); tc.restore();
        src = t;
      }
      x.globalAlpha = L.opacity;
      x.globalCompositeOperation = L.blend || 'source-over';
      x.drawImage(src, 0, 0);
    });
    x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
    return compCanvas;
  }
  setInterval(() => { if (sel && currentTab() === 'paint') { ants = (ants + 1) % 9; render(); } }, 160);
  new ResizeObserver(() => { const had = view.width > 1; resizeView(); if (!had) fit(); }).observe(stage);
  onTab((t) => { if (t === 'paint') requestAnimationFrame(() => { resizeView(); }); });

  const toDoc = (e) => {
    const r = view.getBoundingClientRect();
    return { x: (e.clientX - r.left - vt.x) / vt.s, y: (e.clientY - r.top - vt.y) / vt.s };
  };

  // ---------- 도구 ----------
  document.querySelectorAll('#paintTools [data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
  function setTool(t) {
    if (tool === 'text' && t !== 'text') closeTextBox(false);
    tool = t;
    document.querySelectorAll('#paintTools [data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
    view.style.cursor = { picker: 'copy', fill: 'cell', move: 'move', text: 'text' }[t] || 'crosshair';
  }
  const sw = $('swatches');
  SWATCHES.forEach((c) => {
    const b = document.createElement('button');
    b.style.background = c; b.title = c + ' (오른쪽 클릭 = 색 2)';
    b.addEventListener('click', () => { $('pColor').value = c; });
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); $('pColor2').value = c; });
    sw.appendChild(b);
  });
  $('pSwap').addEventListener('click', () => { const a = $('pColor').value; $('pColor').value = $('pColor2').value; $('pColor2').value = a; });
  $('pSize').addEventListener('input', (e) => { $('pSizeOut').value = e.target.value; });
  $('pAlpha').addEventListener('input', (e) => { $('pAlphaOut').value = e.target.value; });

  function hexToRgb(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }

  function composite() {
    const c = newCanvas(W, H);
    const x = ctx2d(c);
    layers.forEach((L) => { if (L.visible) { x.globalAlpha = L.opacity; x.globalCompositeOperation = L.blend || 'source-over'; x.drawImage(L.canvas, 0, 0); } });
    return c;
  }

  // 채우기: 보이는 모든 레이어를 기준으로 영역을 찾고, 지금 레이어에 (선택 영역 안만) 칠한다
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
    const [r, g, b] = hexToRgb(hex);
    const out = new ImageData(W, H), d = out.data;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const k = y * W + x;
      // 경계의 흰 틈이 남지 않도록 1픽셀 넓힘
      if (mask[k] || (x > 0 && mask[k - 1]) || (x < W - 1 && mask[k + 1]) || (y > 0 && mask[k - W]) || (y < H - 1 && mask[k + W])) {
        const i = k * 4; d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255;
      }
    }
    const c = newCanvas(W, H); c.getContext('2d').putImageData(out, 0, 0);
    const L = cur();
    snapshot(L);
    withSel(L.ctx, (k) => { k.globalAlpha = alpha; k.drawImage(c, 0, 0); });
    return true;
  }

  function pick(x, y, second = false) {
    x = Math.floor(x); y = Math.floor(y);
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const d = composite().getContext('2d').getImageData(x, y, 1, 1).data;
    const hex = '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('');
    $(second ? 'pColor2' : 'pColor').value = hex;
    toast(`색${second ? ' 2' : ''}를 골랐습니다: ${hex}`);
    setTool('brush');
  }

  function shapePath(p) {
    let { x0, y0, x1, y1 } = p;
    if (p.square && p.kind !== 'line' && p.kind !== 'arrow') { const d = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)); x1 = x0 + Math.sign(x1 - x0 || 1) * d; y1 = y0 + Math.sign(y1 - y0 || 1) * d; }
    if (p.square && (p.kind === 'line' || p.kind === 'arrow')) {
      const ang = Math.round(Math.atan2(y1 - y0, x1 - x0) / (Math.PI / 4)) * (Math.PI / 4);
      const len = Math.hypot(x1 - x0, y1 - y0);
      x1 = x0 + Math.cos(ang) * len; y1 = y0 + Math.sin(ang) * len;
    }
    const L = Math.min(x0, x1), T = Math.min(y0, y1), R = Math.max(x0, x1), B = Math.max(y0, y1), w = R - L, h = B - T;
    const path = new Path2D();
    let closed = true;
    switch (p.kind) {
      case 'line': path.moveTo(x0, y0); path.lineTo(x1, y1); closed = false; break;
      case 'arrow': {
        const ang = Math.atan2(y1 - y0, x1 - x0), len = Math.hypot(x1 - x0, y1 - y0);
        const head = Math.min(len * 0.4, Math.max(12, +$('pSize').value * 3));
        path.moveTo(x0, y0); path.lineTo(x1, y1);
        path.moveTo(x1 - head * Math.cos(ang - 0.45), y1 - head * Math.sin(ang - 0.45)); path.lineTo(x1, y1);
        path.lineTo(x1 - head * Math.cos(ang + 0.45), y1 - head * Math.sin(ang + 0.45));
        closed = false; break;
      }
      case 'rect': path.rect(L, T, w, h); break;
      case 'roundrect': {
        const r = Math.min(w, h) * 0.2;
        path.moveTo(L + r, T); path.arcTo(R, T, R, B, r); path.arcTo(R, B, L, B, r); path.arcTo(L, B, L, T, r); path.arcTo(L, T, R, T, r); path.closePath(); break;
      }
      case 'ellipse': path.ellipse((L + R) / 2, (T + B) / 2, w / 2, h / 2, 0, 0, Math.PI * 2); break;
      case 'triangle': path.moveTo((L + R) / 2, T); path.lineTo(R, B); path.lineTo(L, B); path.closePath(); break;
      case 'diamond': path.moveTo((L + R) / 2, T); path.lineTo(R, (T + B) / 2); path.lineTo((L + R) / 2, B); path.lineTo(L, (T + B) / 2); path.closePath(); break;
      case 'star': {
        const cx = (L + R) / 2, cy = (T + B) / 2;
        for (let i = 0; i < 10; i++) {
          const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? 0.4 : 1;
          const x = cx + Math.cos(a) * (w / 2) * rr, y = cy + Math.sin(a) * (h / 2) * rr;
          i ? path.lineTo(x, y) : path.moveTo(x, y);
        }
        path.closePath(); break;
      }
    }
    return { path, closed };
  }
  function drawShape(ctx, p, isPreview) {
    const o = opt();
    const { path, closed } = shapePath(p);
    ctx.save();
    if (isPreview && sel) ctx.clip(selPath());
    ctx.globalAlpha = (isPreview ? cur().opacity : 1) * o.alpha;
    ctx.strokeStyle = o.color;
    ctx.lineWidth = o.size; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (closed && o.shapeMode === 'fill') { ctx.fillStyle = o.color; ctx.fill(path); }
    else if (closed && o.shapeMode === 'both') { ctx.fillStyle = o.color2; ctx.fill(path); ctx.stroke(path); }
    else ctx.stroke(path);
    ctx.restore();
  }

  // ---------- 텍스트 ----------
  const tb = $('textBox');
  const fontSel = $('tFont');
  FONTS.forEach(([v, t]) => { const o = document.createElement('option'); o.value = v; o.textContent = t; fontSel.appendChild(o); });
  let textAt = null;
  function openTextBox(p, e) {
    textAt = p;
    const r = stage.getBoundingClientRect();
    tb.hidden = false;
    tb.style.left = Math.min(r.width - 260, Math.max(0, e.clientX - r.left)) + 'px';
    tb.style.top = Math.min(r.height - 150, Math.max(0, e.clientY - r.top)) + 'px';
    $('tText').value = '';
    $('tText').focus();
  }
  function textFont() { return `${$('tItalic').checked ? 'italic ' : ''}${$('tBold').checked ? 'bold ' : ''}${+$('tSize').value}px ${fontSel.value}`; }
  function drawText(ctx, text, x, y) {
    const size = +$('tSize').value;
    ctx.font = textFont(); ctx.textBaseline = 'top';
    ctx.fillStyle = $('pColor').value;
    const lines = text.split('\n');
    if ($('tBg').checked) {
      const wMax = Math.max(...lines.map((l) => ctx.measureText(l).width));
      ctx.save(); ctx.fillStyle = $('pColor2').value; ctx.fillRect(x - size * 0.2, y - size * 0.15, wMax + size * 0.4, lines.length * size * 1.25 + size * 0.15); ctx.restore();
    }
    lines.forEach((l, i) => {
      if ($('tOutline').checked) { ctx.save(); ctx.lineWidth = Math.max(2, size / 10); ctx.strokeStyle = $('pColor2').value; ctx.lineJoin = 'round'; ctx.strokeText(l, x, y + i * size * 1.25); ctx.restore(); }
      ctx.fillText(l, x, y + i * size * 1.25);
    });
  }
  function closeTextBox(commit) {
    if (tb.hidden) return;
    const text = $('tText').value;
    tb.hidden = true;
    if (commit && text.trim() && textAt) {
      const L = cur(); snapshot(L);
      withSel(L.ctx, (c) => { c.globalAlpha = +$('pAlpha').value / 100; drawText(c, text, textAt.x, textAt.y); });
      render();
    }
    textAt = null;
  }
  $('tOk').addEventListener('click', () => closeTextBox(true));
  $('tCancel').addEventListener('click', () => closeTextBox(false));
  $('tText').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); closeTextBox(true); }
    if (e.key === 'Escape') { e.preventDefault(); closeTextBox(false); }
    e.stopPropagation();
  });

  // ---------- 포인터 ----------
  let stroke = null;
  const pointers = new Map();
  let pinch = null, spaceDown = false, pan = null, sprayTimer = 0;

  function seg(ctx, a, b, o, erase) {
    const pa = o.pressure && a.p > 0 ? a.p : 0.5, pb = o.pressure && b.p > 0 ? b.p : 0.5;
    const k = o.pressure ? 2 : 1;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = erase ? '#000' : o.color;
    ctx.lineWidth = Math.max(0.5, o.size * ((pa + pb) / 2) * k);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x + 0.01, b.y); ctx.stroke();
  }
  function pencilSeg(ctx, a, b, o) { // 각진 픽셀 선 (부드럽게 처리 없음)
    const s = Math.max(1, Math.round(o.size / 4));
    ctx.fillStyle = o.color;
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y)));
    for (let i = 0; i <= n; i++) { const t = i / n; ctx.fillRect(Math.round(a.x + (b.x - a.x) * t - s / 2), Math.round(a.y + (b.y - a.y) * t - s / 2), s, s); }
  }
  function spray(ctx, p, o) {
    ctx.fillStyle = o.color;
    const r = o.size * 1.5, n = Math.max(6, Math.round(o.size));
    for (let i = 0; i < n; i++) { const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * r; ctx.fillRect(p.x + Math.cos(a) * d, p.y + Math.sin(a) * d, 1.2, 1.2); }
  }

  function cancelStroke() {
    if (!stroke) return;
    clearInterval(sprayTimer);
    if (stroke.kind === 'eraser' || stroke.kind === 'move') { const u = undo.pop(); if (u && u.type === 'layer') { const L = layers.find((l) => l.id === u.id); if (L) L.ctx.putImageData(u.data, 0, 0); } }
    stroke = null; preview = null; tctx.clearRect(0, 0, W, H); render();
  }

  view.addEventListener('pointerdown', (e) => {
    view.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      cancelStroke();
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, s: vt.s, x: vt.x, y: vt.y };
      return;
    }
    if (pointers.size > 2) return;
    if (e.button === 1 || spaceDown || (e.button === 2 && tool !== 'picker')) { pan = { x: e.clientX, y: e.clientY, vx: vt.x, vy: vt.y }; e.preventDefault(); return; }
    const p = toDoc(e);
    if (tool === 'picker') { pick(p.x, p.y, e.button === 2); return; }
    if (e.button !== 0) return;
    if (tool === 'select' || tool === 'lasso') {
      stroke = { kind: tool, x0: p.x, y0: p.y, pts: [[p.x, p.y]] };
      preview = { selKind: tool, pts: [[p.x, p.y]] };
      return;
    }
    const L = cur();
    if (!L.visible) { toast('숨긴 레이어에는 그릴 수 없습니다 (👁 눌러 보이기)'); return; }
    const o = opt();
    if (tool === 'text') { if (!tb.hidden) closeTextBox(true); openTextBox(p, e); return; }
    if (tool === 'fill') { floodFill(p.x, p.y, o.color, o.alpha); render(); return; }
    if (tool === 'move') {
      snapshot(L);
      const base = newCanvas(W, H); const bx = base.getContext('2d');
      let piece = null;
      if (sel) { // 선택 영역만 들어서 옮기기
        piece = newCanvas(W, H); const px = piece.getContext('2d');
        px.save(); px.clip(selPath()); px.drawImage(L.canvas, 0, 0); px.restore();
        bx.drawImage(L.canvas, 0, 0); bx.save(); bx.clip(selPath()); bx.clearRect(0, 0, W, H); bx.restore();
      } else { piece = newCanvas(W, H); piece.getContext('2d').drawImage(L.canvas, 0, 0); }
      stroke = { kind: 'move', x0: p.x, y0: p.y, base, piece, selPts: sel ? sel.pts.map((q) => q.slice()) : null, dx: 0, dy: 0 };
      return;
    }
    if (SHAPE_TOOLS.has(tool)) {
      stroke = { kind: 'shape' };
      preview = { kind: tool, x0: p.x, y0: p.y, x1: p.x, y1: p.y, square: e.shiftKey };
      render(); return;
    }
    const pt = { x: p.x, y: p.y, p: e.pressure };
    if (tool === 'eraser') {
      snapshot(L);
      stroke = { kind: 'eraser', last: pt, o };
      withSel(L.ctx, (c) => { c.globalCompositeOperation = 'destination-out'; c.globalAlpha = o.alpha; seg(c, pt, pt, o, true); });
    } else {
      tctx.clearRect(0, 0, W, H);
      stroke = { kind: tool, last: pt, o, alpha: o.alpha };
      if (tool === 'pencil') pencilSeg(tctx, pt, pt, o);
      else if (tool === 'airbrush') { spray(tctx, pt, o); sprayTimer = setInterval(() => { if (stroke) { spray(tctx, stroke.last, stroke.o); render(); } }, 40); }
      else seg(tctx, pt, pt, o, false);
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
    if (stroke.kind === 'select') { preview.pts = rectPts(stroke.x0, stroke.y0, p.x, p.y); render(); return; }
    if (stroke.kind === 'lasso') { stroke.pts.push([p.x, p.y]); preview.pts = stroke.pts; render(); return; }
    if (stroke.kind === 'move') {
      let dx = Math.round(p.x - stroke.x0), dy = Math.round(p.y - stroke.y0);
      if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      stroke.dx = dx; stroke.dy = dy;
      const L = cur();
      L.ctx.clearRect(0, 0, W, H); L.ctx.drawImage(stroke.base, 0, 0); L.ctx.drawImage(stroke.piece, dx, dy);
      if (stroke.selPts) sel = makeSel(sel.kind, stroke.selPts.map(([x, y]) => [x + dx, y + dy])) || sel;
      render(); return;
    }
    if (stroke.kind === 'shape') { preview.x1 = p.x; preview.y1 = p.y; preview.square = e.shiftKey; render(); return; }
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ce of evs.length ? evs : [e]) {
      const q = toDoc(ce);
      const pt = { x: q.x, y: q.y, p: ce.pressure };
      if (stroke.kind === 'eraser') {
        withSel(cur().ctx, (c) => { c.globalCompositeOperation = 'destination-out'; c.globalAlpha = stroke.o.alpha; seg(c, stroke.last, pt, stroke.o, true); });
      } else if (stroke.kind === 'pencil') pencilSeg(tctx, stroke.last, pt, stroke.o);
      else if (stroke.kind === 'airbrush') spray(tctx, pt, stroke.o);
      else seg(tctx, stroke.last, pt, stroke.o, false);
      stroke.last = pt;
    }
    render();
  });

  function endPointer(e) {
    pointers.delete(e.pointerId);
    if (pinch) { if (pointers.size < 2) pinch = null; return; }
    if (pan) { pan = null; return; }
    if (!stroke) return;
    clearInterval(sprayTimer);
    const L = cur();
    if (stroke.kind === 'select' || stroke.kind === 'lasso') {
      sel = makeSel(stroke.kind === 'select' ? 'rect' : 'lasso', stroke.kind === 'select' ? preview.pts : stroke.pts);
      preview = null; stroke = null; render(); return;
    }
    if (stroke.kind === 'move') { if (!stroke.dx && !stroke.dy) undo.pop(); stroke = null; render(); return; }
    if (STROKE_TOOLS.has(stroke.kind)) {
      snapshot(L);
      withSel(L.ctx, (c) => { c.globalAlpha = stroke.alpha; c.drawImage(temp, 0, 0); });
      tctx.clearRect(0, 0, W, H);
    } else if (stroke.kind === 'shape' && preview) {
      if (Math.hypot(preview.x1 - preview.x0, preview.y1 - preview.y0) > 1) { snapshot(L); withSel(L.ctx, (c) => drawShape(c, preview, false)); }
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
    if (currentTab() !== 'paint' || typing(e) || document.querySelector('.modalBack')) return;
    const k = e.key.toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? $('pRedo').click() : $('pUndo').click(); return; }
    if (mod && k === 'y') { e.preventDefault(); $('pRedo').click(); return; }
    if (mod && k === 'a') { e.preventDefault(); selectAll(); return; }
    if (mod && k === 'd') { e.preventDefault(); deselect(); return; }
    if (mod && k === 'c') { if (sel) { e.preventDefault(); copySel() && toast('복사했습니다'); } return; }
    if (mod && k === 'x') { e.preventDefault(); cutSel(); return; }
    if (mod && k === 'v') return; // paste 이벤트에서 처리 (시스템 클립보드 사진 포함)
    if (mod && k === 's') { e.preventDefault(); $('pExport').click(); return; }
    if (mod || e.altKey) return;
    if (e.code === 'Space') { spaceDown = true; view.style.cursor = 'grab'; e.preventDefault(); return; }
    if (k === 'delete' || k === 'backspace') { if (sel) { e.preventDefault(); deleteSel(); } return; }
    if (k === 'escape') { deselect(); return; }
    const map = { m: 'select', q: 'lasso', v: 'move', p: 'pencil', b: 'brush', a: 'airbrush', e: 'eraser', g: 'fill', i: 'picker', t: 'text', l: 'line', r: 'rect', o: 'ellipse' };
    if (map[k]) setTool(map[k]);
    if (k === 'x') $('pSwap').click();
    if (k === '0') fit();
    if (k === '[') { $('pSize').value = Math.max(1, +$('pSize').value - 2); $('pSize').dispatchEvent(new Event('input')); }
    if (k === ']') { $('pSize').value = Math.min(200, +$('pSize').value + 2); $('pSize').dispatchEvent(new Event('input')); }
  });
  window.addEventListener('keyup', (e) => { if (e.code === 'Space') { spaceDown = false; setTool(tool); } });
  window.addEventListener('paste', async (e) => {
    if (currentTab() !== 'paint' || typing(e)) return;
    const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith('image/'));
    e.preventDefault();
    if (f) { try { const bmp = await createImageBitmap(f); const c = newCanvas(bmp.width, bmp.height); c.getContext('2d').drawImage(bmp, 0, 0); pasteCanvas(c, 0, 0, '붙여넣은 사진'); } catch { toast('붙여넣은 그림을 읽을 수 없습니다'); } return; }
    paste();
  });

  // ---------- 메뉴 버튼 ----------
  const on = (id, fn) => $(id).addEventListener('click', fn);
  on('eCut', cutSel); on('eCopy', () => copySel() && toast('복사했습니다')); on('ePaste', paste); on('eDelete', deleteSel);
  on('eAll', selectAll); on('eNone', deselect); on('eFill', fillSel); on('eCrop', cropSel);
  on('iRotR', () => rotateCanvas(90)); on('iRotL', () => rotateCanvas(-90)); on('iRot180', () => rotateCanvas(180));
  on('pFit', () => fit());
  on('iFlipH', () => flipLayer(true)); on('iFlipV', () => flipLayer(false)); on('iResize', resizeDialog);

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
    return L;
  }
  async function importFiles(files) {
    const list = [...files].filter((f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(f.name));
    let ok = 0, bad = 0;
    for (const f of list) {
      try { const bmp = await createImageBitmap(f); addImageLayer(bmp, f.name.replace(/\.[^.]+$/, '')); ok++; }
      catch { bad++; }
    }
    if (ok) toast(`사진 ${ok}장을 각각 새 레이어로 넣었습니다${bad ? ` (읽지 못한 파일 ${bad}개)` : ''}`);
    else if (bad || files.length) toast('넣을 수 있는 사진이 없습니다 (PNG·JPG·WebP·GIF 등)');
    return ok;
  }
  $('pImport').addEventListener('change', async (e) => { const fs = [...e.target.files]; e.target.value = ''; await importFiles(fs); });
  stage.addEventListener('dragover', (e) => { e.preventDefault(); });
  stage.addEventListener('drop', (e) => { e.preventDefault(); importFiles(e.dataTransfer.files); });

  function exportBlob() { return new Promise((res) => composite().toBlob(res, 'image/png')); }
  $('pExport').addEventListener('click', async () => {
    const r = await saveImageDialog(composite(), `canvas-${stamp()}`);
    if (!r) return;
    download(r.blob, r.name); dirty = false;
  });
  $('pToGallery').addEventListener('click', async () => { await app.gallery.add(await exportBlob(), { kind: 'paint', w: W, h: H }); toast('갤러리에 담았습니다'); });

  window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

  reset(1024, 1024);
  setTool('brush');

  return {
    addImageLayer, exportBlob, importFiles,
    // 시험용
    _state: () => ({ W, H, layers: layers.map((l) => ({ name: l.name, visible: l.visible, opacity: l.opacity, blend: l.blend })), active, undo: undo.length, redo: redo.length, vt: { ...vt }, sel: sel ? { kind: sel.kind, x: sel.x, y: sel.y, w: sel.w, h: sel.h } : null, tool, clip: !!clip }),
    _pixel: (x, y) => [...composite().getContext('2d').getImageData(x, y, 1, 1).data],
    _layerPixel: (i, x, y) => [...layers[i].ctx.getImageData(x, y, 1, 1).data],
    _toScreen: (x, y) => { const r = view.getBoundingClientRect(); return { x: r.left + vt.x + x * vt.s, y: r.top + vt.y + y * vt.s }; },
    _setActive: (i) => { active = i; renderLayers(); },
    _viewPixel: (x, y) => [...compositeView().getContext('2d').getImageData(x, y, 1, 1).data],
  };
}
