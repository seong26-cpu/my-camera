// 공용 도구 (탭·알림·파일)
export const VERSION = 'v0.2.0';
export const OFFLINE = globalThis.__OFFLINE__ === true; // 오프라인 전용판(빌드 때 true)

let toastTimer = 0;
export function toast(msg, ms = 2600) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

const tabs = { forEach: (f) => [...document.querySelectorAll('.tabs button')].forEach(f), find: (f) => [...document.querySelectorAll('.tabs button')].find(f) };
const listeners = [];
export function showTab(name) {
  tabs.forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
  document.querySelectorAll('.tab').forEach((s) => s.classList.toggle('on', s.id === 'tab-' + name));
  try { localStorage.setItem('studio.tab', name); } catch {}
  listeners.forEach((fn) => fn(name));
}
export function onTab(fn) { listeners.push(fn); }
export function currentTab() { return tabs.find((b) => b.classList.contains('on'))?.dataset.tab; }
export function bindTabs() { tabs.forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab))); }

// 키보드 단축키가 글자 입력 칸에서는 동작하지 않게
export function typing(e) {
  const t = e.target;
  return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
}

export function blobToImage(blob) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('이미지를 읽을 수 없습니다')); };
    img.src = url;
  });
}

export function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}


// ---------- 대화 상자 ----------
// fields: [{ id, label, type: 'range'|'number'|'select'|'color'|'checkbox'|'text'|'textarea', min, max, step, value, options:[[v,label]] }]
// onChange(values) 는 미리보기용, 돌려주는 Promise 는 확인 시 values, 취소 시 null
export function dialog({ title, fields = [], html = '', okText = '확인', onChange = null, onOpen = null }) {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'modalBack';
    const box = document.createElement('div');
    box.className = 'modal';
    box.setAttribute('role', 'dialog');
    box.innerHTML = `<h3></h3><div class="mBody"></div><div class="mExtra"></div><div class="row mBtns"><button class="primary" data-ok></button><button data-cancel>취소</button></div>`;
    box.querySelector('h3').textContent = title;
    box.querySelector('[data-ok]').textContent = okText;
    box.querySelector('.mExtra').innerHTML = html;
    const body = box.querySelector('.mBody');
    const inputs = {};
    for (const f of fields) {
      const lab = document.createElement('label');
      lab.className = 'mField';
      const span = document.createElement('span'); span.textContent = f.label; lab.appendChild(span);
      let el;
      if (f.type === 'select') {
        el = document.createElement('select');
        for (const [v, t] of f.options) { const o = document.createElement('option'); o.value = v; o.textContent = t; el.appendChild(o); }
      } else if (f.type === 'textarea') { el = document.createElement('textarea'); el.rows = f.rows || 3; }
      else { el = document.createElement('input'); el.type = f.type || 'text'; }
      for (const k of ['min', 'max', 'step']) if (f[k] != null) el[k] = f[k];
      if (f.type === 'checkbox') el.checked = !!f.value; else if (f.value != null) el.value = f.value;
      el.dataset.field = f.id;
      lab.appendChild(el);
      if (f.type === 'range') { const o = document.createElement('output'); o.value = el.value; el.addEventListener('input', () => { o.value = el.value; }); lab.appendChild(o); }
      inputs[f.id] = el;
      body.appendChild(lab);
    }
    const values = () => {
      const v = {};
      for (const f of fields) { const el = inputs[f.id]; v[f.id] = f.type === 'checkbox' ? el.checked : (f.type === 'range' || f.type === 'number') ? +el.value : el.value; }
      return v;
    };
    let raf = 0;
    const changed = () => { if (!onChange) return; cancelAnimationFrame(raf); raf = requestAnimationFrame(() => onChange(values(), box)); };
    body.addEventListener('input', changed);
    const close = (v) => { back.remove(); document.removeEventListener('keydown', key, true); resolve(v); };
    const key = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); close(null); }
      if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'BUTTON') { e.preventDefault(); e.stopPropagation(); close(values()); }
    };
    document.addEventListener('keydown', key, true);
    box.querySelector('[data-ok]').addEventListener('click', () => close(values()));
    box.querySelector('[data-cancel]').addEventListener('click', () => close(null));
    back.addEventListener('pointerdown', (e) => { if (e.target === back) close(null); });
    back.appendChild(box);
    document.body.appendChild(back);
    const first = body.querySelector('input,select,textarea');
    if (first) first.focus();
    if (onOpen) onOpen(box, inputs);
    changed();
  });
}

// ---------- 압축 ----------
export const canGzip = typeof CompressionStream !== 'undefined';
export async function gzip(text) {
  const s = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Blob([await new Response(s).arrayBuffer()], { type: 'application/gzip' });
}
export async function readMaybeGzip(file) {
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  if (head[0] === 0x1f && head[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') throw new Error('이 브라우저는 압축 파일(.gz)을 풀 수 없습니다');
    return new Response(file.stream().pipeThrough(new DecompressionStream('gzip'))).text();
  }
  return file.text();
}
export function fmtBytes(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
  return (n / 1024 / 1024).toFixed(2) + ' MB';
}
export function blobToDataURL(blob) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
}
export async function dataURLToBlob(url) { return (await fetch(url)).blob(); }

// ---------- 그림 압축 저장 대화 상자 ----------
// source: HTMLCanvasElement (원본 크기). 확인하면 { blob, name } 을 돌려준다.
const SAVE_PREF = 'studio.savePref';
export async function saveImageDialog(source, baseName) {
  let pref = { fmt: 'image/png', q: 85, scale: 100 };
  try { pref = { ...pref, ...JSON.parse(localStorage.getItem(SAVE_PREF) || '{}') }; } catch {}
  const webp = document.createElement('canvas').toDataURL('image/webp').startsWith('data:image/webp');
  const fmts = [['image/png', 'PNG (무손실, 투명 유지, 가장 큼)'], ['image/jpeg', 'JPEG (사진용, 작음, 투명→흰색)']];
  if (webp) fmts.push(['image/webp', 'WebP (가장 작음, 투명 유지)']);
  if (!fmts.some(([v]) => v === pref.fmt)) pref.fmt = 'image/png';
  let last = null, token = 0, pngSize = 0;
  const encode = (v) => {
    const s = v.scale / 100;
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(source.width * s)); c.height = Math.max(1, Math.round(source.height * s));
    const x = c.getContext('2d');
    if (v.fmt === 'image/jpeg') { x.fillStyle = '#ffffff'; x.fillRect(0, 0, c.width, c.height); }
    x.imageSmoothingQuality = 'high';
    x.drawImage(source, 0, 0, c.width, c.height);
    return new Promise((res) => c.toBlob(res, v.fmt, v.q / 100)).then((b) => ({ blob: b, w: c.width, h: c.height }));
  };
  encode({ fmt: 'image/png', q: 100, scale: 100 }).then((r) => { pngSize = r.blob.size; });
  const v = await dialog({
    title: '💾 저장 (용량 압축)',
    okText: '저장',
    fields: [
      { id: 'fmt', label: '형식', type: 'select', options: fmts, value: pref.fmt },
      { id: 'q', label: '품질(JPEG·WebP)', type: 'range', min: 30, max: 100, step: 1, value: pref.q },
      { id: 'scale', label: '크기 배율 %', type: 'select', options: [['100', '100% (원래 크기)'], ['75', '75%'], ['50', '50%'], ['25', '25%']], value: String(pref.scale) },
    ],
    html: '<p class="hint" data-size>용량 계산 중…</p>',
    onChange: async (vals, box) => {
      const my = ++token;
      vals.scale = +vals.scale;
      const r = await encode(vals);
      if (my !== token) return;
      last = { ...r, vals };
      const cut = pngSize ? Math.round((1 - r.blob.size / pngSize) * 100) : 0;
      box.querySelector('[data-size]').textContent = `예상 용량: ${fmtBytes(r.blob.size)} · ${r.w}×${r.h}` + (pngSize && cut > 0 ? ` (원본 PNG ${fmtBytes(pngSize)}보다 ${cut}% 작음)` : '');
      box.querySelector('[data-field="q"]').disabled = vals.fmt === 'image/png';
    },
  });
  if (!v) return null;
  v.scale = +v.scale;
  try { localStorage.setItem(SAVE_PREF, JSON.stringify(v)); } catch {}
  const r = last && JSON.stringify(last.vals) === JSON.stringify(v) ? last : await encode(v);
  const ext = v.fmt === 'image/jpeg' ? 'jpg' : v.fmt === 'image/webp' ? 'webp' : 'png';
  return { blob: r.blob, name: `${baseName}.${ext}` };
}
