// ⑤ 영상·모션 (프리미어 프로 + 애프터 이펙트 방식, 브라우저 안에서)
//  - 프리미어식: 영상·사진·음악·글자·단색 클립, 타임라인(끌어 옮기기·길이·앞 자르기), 분할(S), 복제, 레이어 순서, 속도, 볼륨, 페이드, 내보내기(WebM/MP4)
//  - 애프터 이펙트식: 시작→끝 키프레임(위치·크기·회전·불투명), 이징, 모션 프리셋, 위글(흔들기), 블렌드 모드, 색 보정 효과, 글자 애니메이션(타자기)
import { toast, download, stamp, typing, currentTab, onTab, dialog, fmtBytes } from './util.js';
import { BLEND_MODES } from './filters.js';

const LS = 'studio.video.project.v1';
const DB = 'art-studio-video', STORE = 'media';
const EASE = {
  linear: (t) => t,
  in: (t) => t * t * t,
  out: (t) => 1 - Math.pow(1 - t, 3),
  inOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  back: (t) => { const c = 1.70158; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); },
  bounce: (t) => { const n = 7.5625, d = 2.75; if (t < 1 / d) return n * t * t; if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75; if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375; return n * (t -= 2.625 / d) * t + 0.984375; },
};
const EASE_KO = [['linear', '일정하게'], ['inOut', '부드럽게(천천히-빠르게-천천히)'], ['out', '빠르게 시작'], ['in', '천천히 시작'], ['back', '살짝 튕기기'], ['bounce', '통통 튀기']];
const PRESETS = {
  none: { ko: '없음', f: () => null },
  fadeIn: { ko: '서서히 나타나기', f: () => ({ from: { o: 0 }, to: { o: 1 }, ease: 'out', span: 0.4 }) },
  slideL: { ko: '왼쪽에서 들어오기', f: (P) => ({ from: { x: -P.w * 0.6 }, to: { x: 0 }, ease: 'out', span: 0.35 }) },
  slideR: { ko: '오른쪽에서 들어오기', f: (P) => ({ from: { x: P.w * 0.6 }, to: { x: 0 }, ease: 'out', span: 0.35 }) },
  slideUp: { ko: '아래에서 올라오기', f: (P) => ({ from: { y: P.h * 0.5, o: 0 }, to: { y: 0, o: 1 }, ease: 'out', span: 0.35 }) },
  pop: { ko: '톡 튀어나오기', f: () => ({ from: { s: 0.2, o: 0 }, to: { s: 1, o: 1 }, ease: 'back', span: 0.3 }) },
  kenBurns: { ko: '천천히 확대(켄 번스)', f: () => ({ from: { s: 1 }, to: { s: 1.2 }, ease: 'linear', span: 1 }) },
  zoomOut: { ko: '천천히 축소', f: () => ({ from: { s: 1.25 }, to: { s: 1 }, ease: 'linear', span: 1 }) },
  spinIn: { ko: '돌면서 등장', f: () => ({ from: { r: -180, s: 0.3, o: 0 }, to: { r: 0, s: 1, o: 1 }, ease: 'out', span: 0.4 }) },
  drop: { ko: '위에서 떨어지기', f: (P) => ({ from: { y: -P.h * 0.6 }, to: { y: 0 }, ease: 'bounce', span: 0.5 }) },
};
const FONTS = [['sans-serif', '고딕'], ['serif', '명조'], ['monospace', '고정폭'], ['cursive', '손글씨'], ['"Malgun Gothic", sans-serif', '맑은 고딕']];
const BASE = { x: 0, y: 0, s: 1, r: 0, o: 1 };

function openDB() {
  return new Promise((res, rej) => {
    let req; try { req = indexedDB.open(DB, 1); } catch (e) { rej(e); return; }
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error);
  });
}

export function initVideo(app) {
  const $ = (id) => document.getElementById(id);
  const canvas = $('vCanvas');
  const ctx = canvas.getContext('2d');
  let P = { w: 1280, h: 720, fps: 30, bg: '#000000', clips: [] };
  const media = new Map(); // id → { blob, url, kind, el, w, h, dur, name }
  let selId = null;
  let t = 0, playing = false, playStart = 0, playFrom = 0, raf = 0;
  let pps = 60; // 타임라인: 1초당 픽셀
  let seq = 1;
  let db = null;
  let exporting = null;
  let undo = [], redo = [], lastState = null;

  // ---------- 저장소 ----------
  const dbOp = (mode, fn) => new Promise((res, rej) => { if (!db) { res(null); return; } const tx = db.transaction(STORE, mode); const r = fn(tx.objectStore(STORE)); tx.oncomplete = () => res(r && r.result); tx.onerror = () => rej(tx.error); });
  async function saveMedia(m) { try { await dbOp('readwrite', (s) => s.put({ id: m.id, blob: m.blob, kind: m.kind, name: m.name })); } catch { toast('브라우저 저장 공간이 부족해 이 파일은 새로고침하면 사라집니다', 4000); } }
  let saveTimer = 0;
  function autosave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { try { localStorage.setItem(LS, JSON.stringify(P)); } catch {} }, 400);
  }
  function commit() {
    const s = JSON.stringify(P);
    if (s === lastState) return;
    if (lastState) { undo.push(lastState); if (undo.length > 60) undo.shift(); }
    redo = []; lastState = s;
    autosave(); renderTimeline(); renderProps(); draw();
  }
  function stepUndo(from, to) {
    const s = from.pop(); if (!s) return false;
    to.push(lastState); lastState = s; P = JSON.parse(s);
    if (!P.clips.find((c) => c.id === selId)) selId = null;
    autosave(); applyProjectUI(); renderTimeline(); renderProps(); seek(t);
    return true;
  }

  // ---------- 미디어 ----------
  function kindOf(file) {
    const ty = file.type || '';
    if (ty.startsWith('video/') || /\.(mp4|webm|mov|m4v|ogv|mkv)$/i.test(file.name || '')) return 'video';
    if (ty.startsWith('audio/') || /\.(mp3|wav|m4a|aac|ogg|oga|flac)$/i.test(file.name || '')) return 'audio';
    if (ty.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name || '')) return 'image';
    return null;
  }
  function loadElement(m) {
    return new Promise((res, rej) => {
      m.url = URL.createObjectURL(m.blob);
      if (m.kind === 'image') {
        const img = new Image();
        img.onload = () => { m.el = img; m.w = img.naturalWidth; m.h = img.naturalHeight; m.dur = 5; res(m); };
        img.onerror = () => rej(new Error('사진을 읽을 수 없습니다'));
        img.src = m.url;
      } else {
        const el = document.createElement(m.kind === 'video' ? 'video' : 'audio');
        el.preload = 'auto'; el.playsInline = true; el.crossOrigin = 'anonymous';
        el.onloadedmetadata = () => {
          m.el = el; m.w = el.videoWidth || 0; m.h = el.videoHeight || 0;
          m.dur = isFinite(el.duration) && el.duration > 0 ? el.duration : 5;
          if (!isFinite(el.duration)) { // 녹화된 WebM 은 길이가 Infinity 로 나올 때가 있다 → 끝으로 한 번 보내서 계산
            el.currentTime = 1e7;
            el.ontimeupdate = () => { el.ontimeupdate = null; m.dur = isFinite(el.duration) ? el.duration : 5; el.currentTime = 0; res(m); };
            return;
          }
          res(m);
        };
        el.onerror = () => rej(new Error('이 형식은 이 브라우저에서 재생할 수 없습니다'));
        el.src = m.url;
      }
    });
  }
  async function addMediaBlob(blob, name, kind, place = true) {
    const m = { id: 'm' + Date.now().toString(36) + (seq++), blob, name: name || kind, kind };
    await loadElement(m);
    media.set(m.id, m);
    saveMedia(m);
    if (place) {
      const start = P.clips.length ? Math.max(...P.clips.filter((c) => c.type === kind || (kind !== 'audio' && c.type !== 'audio')).map((c) => c.start + c.dur), 0) : 0;
      addClip({ type: kind, mediaId: m.id, name: m.name, start: kind === 'audio' ? 0 : start, dur: kind === 'image' ? 4 : Math.min(m.dur, 600) });
    }
    return m;
  }
  async function importFiles(files) {
    let ok = 0, bad = 0;
    for (const f of files) {
      const k = kindOf(f);
      if (!k) { bad++; continue; }
      try { await addMediaBlob(f, f.name.replace(/\.[^.]+$/, ''), k); ok++; } catch (e) { bad++; toast(`${f.name}: ${e.message}`, 3500); }
    }
    if (ok) toast(`${ok}개를 타임라인에 넣었습니다${bad ? ` (못 넣은 파일 ${bad}개)` : ''}`);
    else if (bad) toast('넣을 수 있는 파일이 없습니다 (영상·사진·음악)');
    return ok;
  }

  // ---------- 클립 ----------
  function newClip(c) {
    return {
      id: 'c' + Date.now().toString(36) + (seq++), name: c.name || '클립', type: c.type, mediaId: c.mediaId || null,
      start: Math.max(0, c.start ?? t), dur: c.dur ?? 4, trimIn: 0, speed: 1, volume: 1, muted: false,
      fadeIn: 0, fadeOut: 0, blend: 'source-over',
      fx: { brightness: 100, contrast: 100, saturate: 100, hue: 0, blur: 0, grayscale: 0, sepia: 0 },
      kf: { from: { ...BASE }, to: { ...BASE }, ease: 'inOut', span: 1, on: false }, preset: 'none', wiggle: 0,
      text: c.text ?? '', font: 'sans-serif', size: 72, color: '#ffffff', stroke: '#000000', strokeW: 4, box: '#000000', boxA: 0, bold: true, typewriter: false, align: 'center',
      fill: c.fill || '#3355ff',
      ...c,
    };
  }
  function addClip(c) { const n = newClip(c); P.clips.push(n); selId = n.id; commit(); return n; }
  const sel = () => P.clips.find((c) => c.id === selId) || null;
  const totalDur = () => Math.max(1, ...P.clips.map((c) => c.start + c.dur));

  function split() {
    const c = sel();
    if (!c) { toast('먼저 클립을 고르세요'); return; }
    if (t <= c.start + 0.05 || t >= c.start + c.dur - 0.05) { toast('재생 위치(빨간 선)를 클립 가운데에 두고 나누세요'); return; }
    const left = t - c.start;
    const b = JSON.parse(JSON.stringify(c));
    b.id = 'c' + Date.now().toString(36) + (seq++); b.name = c.name + ' (2)';
    b.start = t; b.dur = c.dur - left; b.trimIn = c.trimIn + left * c.speed; b.fadeIn = 0;
    c.dur = left; c.fadeOut = 0;
    P.clips.splice(P.clips.indexOf(c) + 1, 0, b);
    selId = b.id; commit(); toast('나눴습니다');
  }
  function duplicate() {
    const c = sel(); if (!c) { toast('먼저 클립을 고르세요'); return; }
    const b = JSON.parse(JSON.stringify(c)); b.id = 'c' + Date.now().toString(36) + (seq++); b.name = c.name + ' 복사'; b.start = c.start + c.dur;
    P.clips.splice(P.clips.indexOf(c) + 1, 0, b); selId = b.id; commit();
  }
  function remove() { const c = sel(); if (!c) return; P.clips.splice(P.clips.indexOf(c), 1); selId = null; commit(); }
  function moveLayer(d) {
    const c = sel(); if (!c) return; const i = P.clips.indexOf(c), j = i + d;
    if (j < 0 || j >= P.clips.length) return;
    [P.clips[i], P.clips[j]] = [P.clips[j], P.clips[i]]; commit();
  }

  // ---------- 그리기 ----------
  const lerp = (a, b, k) => a + (b - a) * k;
  function transformAt(c, local) {
    let tr = { ...BASE };
    if (c.kf.on) {
      const span = Math.max(0.01, Math.min(1, c.kf.span || 1)) * c.dur;
      const k = EASE[c.kf.ease || 'linear'](Math.min(1, Math.max(0, local / span)));
      const f = { ...BASE, ...c.kf.from }, to = { ...BASE, ...c.kf.to };
      tr = { x: lerp(f.x, to.x, k), y: lerp(f.y, to.y, k), s: lerp(f.s, to.s, k), r: lerp(f.r, to.r, k), o: lerp(f.o, to.o, k) };
    } else tr = { ...BASE, ...c.kf.to };
    if (c.wiggle > 0) { // 애프터 이펙트 wiggle: 부드러운 무작위 흔들림
      const n = (s) => Math.sin(local * 7.1 + s) * 0.6 + Math.sin(local * 13.3 + s * 2) * 0.4;
      tr.x += n(1) * c.wiggle; tr.y += n(5) * c.wiggle; tr.r += n(9) * c.wiggle * 0.1;
    }
    let o = tr.o;
    if (c.fadeIn > 0 && local < c.fadeIn) o *= local / c.fadeIn;
    if (c.fadeOut > 0 && local > c.dur - c.fadeOut) o *= Math.max(0, (c.dur - local) / c.fadeOut);
    tr.o = Math.max(0, Math.min(1, o));
    return tr;
  }
  function fxString(fx) {
    const parts = [];
    if (fx.brightness !== 100) parts.push(`brightness(${fx.brightness}%)`);
    if (fx.contrast !== 100) parts.push(`contrast(${fx.contrast}%)`);
    if (fx.saturate !== 100) parts.push(`saturate(${fx.saturate}%)`);
    if (fx.hue) parts.push(`hue-rotate(${fx.hue}deg)`);
    if (fx.blur) parts.push(`blur(${fx.blur}px)`);
    if (fx.grayscale) parts.push(`grayscale(${fx.grayscale}%)`);
    if (fx.sepia) parts.push(`sepia(${fx.sepia}%)`);
    return parts.join(' ') || 'none';
  }
  function drawText(c, local) {
    const lines = (c.typewriter ? c.text.slice(0, Math.ceil(c.text.length * Math.min(1, local / Math.max(0.3, c.dur * 0.5)))) : c.text).split('\n');
    ctx.font = `${c.bold ? 'bold ' : ''}${c.size}px ${c.font}`;
    ctx.textBaseline = 'middle'; ctx.textAlign = c.align;
    const lh = c.size * 1.25, hTot = lines.length * lh;
    const wMax = Math.max(1, ...lines.map((l) => ctx.measureText(l).width));
    const ax = c.align === 'left' ? -wMax / 2 : c.align === 'right' ? wMax / 2 : 0;
    if (c.boxA > 0) { ctx.save(); ctx.globalAlpha *= c.boxA; ctx.fillStyle = c.box; ctx.fillRect(-wMax / 2 - c.size * 0.4, -hTot / 2 - c.size * 0.2, wMax + c.size * 0.8, hTot + c.size * 0.4); ctx.restore(); }
    lines.forEach((l, i) => {
      const y = -hTot / 2 + lh * (i + 0.5);
      if (c.strokeW > 0) { ctx.lineWidth = c.strokeW; ctx.strokeStyle = c.stroke; ctx.lineJoin = 'round'; ctx.strokeText(l, ax, y); }
      ctx.fillStyle = c.color; ctx.fillText(l, ax, y);
    });
  }
  function drawClip(c, local) {
    const tr = transformAt(c, local);
    if (tr.o <= 0) return;
    const m = c.mediaId ? media.get(c.mediaId) : null;
    if ((c.type === 'video' || c.type === 'image') && (!m || !m.el)) return;
    if (c.type === 'audio') return;
    ctx.save();
    ctx.globalAlpha = tr.o;
    ctx.globalCompositeOperation = c.blend || 'source-over';
    ctx.filter = fxString(c.fx);
    ctx.translate(P.w / 2 + tr.x, P.h / 2 + tr.y);
    ctx.rotate((tr.r * Math.PI) / 180);
    ctx.scale(tr.s, tr.s);
    if (c.type === 'video' || c.type === 'image') {
      const sw = m.w || P.w, sh = m.h || P.h;
      const k = Math.min(P.w / sw, P.h / sh); // 화면에 맞춤(잘림 없음)
      if (c.type === 'video' && m.el.readyState < 2) { ctx.restore(); return; }
      ctx.drawImage(m.el, (-sw * k) / 2, (-sh * k) / 2, sw * k, sh * k);
    } else if (c.type === 'text') drawText(c, local);
    else if (c.type === 'color') { ctx.fillStyle = c.fill; ctx.fillRect(-P.w / 2, -P.h / 2, P.w, P.h); }
    ctx.restore();
  }
  function draw() {
    ctx.save();
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1; ctx.filter = 'none';
    ctx.fillStyle = P.bg; ctx.fillRect(0, 0, P.w, P.h);
    ctx.restore();
    for (const c of P.clips) if (t >= c.start && t < c.start + c.dur) drawClip(c, t - c.start);
    $('vTime').textContent = `${fmtT(t)} / ${fmtT(totalDur())}`;
    const ph = $('vPlayhead'); if (ph) ph.style.left = (t * pps) + 'px';
  }
  const fmtT = (s) => { const m = Math.floor(s / 60), ss = s - m * 60; return `${m}:${ss.toFixed(2).padStart(5, '0')}`; };

  // 멈춘 상태에서 위치 옮기기: 영상 프레임을 그 시간으로 맞춘 뒤 그린다
  let seekToken = 0;
  async function seek(nt) {
    t = Math.max(0, Math.min(nt, totalDur()));
    const my = ++seekToken;
    const waits = [];
    for (const c of P.clips) {
      if (c.type !== 'video' && c.type !== 'audio') continue;
      const m = media.get(c.mediaId); if (!m || !m.el) continue;
      if (t >= c.start && t < c.start + c.dur) {
        const target = Math.min(m.dur - 0.01, c.trimIn + (t - c.start) * c.speed);
        if (Math.abs(m.el.currentTime - target) > 0.02) {
          waits.push(new Promise((res) => { const done = () => { m.el.removeEventListener('seeked', done); res(); }; m.el.addEventListener('seeked', done); setTimeout(done, 800); m.el.currentTime = target; }));
        }
      }
    }
    draw();
    if (waits.length) { await Promise.all(waits); if (my === seekToken) draw(); }
  }

  // ---------- 소리 (내보내기 때 녹음하려고 Web Audio 로 연결) ----------
  let ac = null, recDest = null;
  const srcNodes = new Map(); // mediaId → { gain }
  function audioFor(m) {
    if (!ac) { const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null; ac = new AC(); recDest = ac.createMediaStreamDestination(); }
    if (!srcNodes.has(m.id)) {
      try {
        const src = ac.createMediaElementSource(m.el);
        const gain = ac.createGain();
        src.connect(gain); gain.connect(ac.destination); gain.connect(recDest);
        srcNodes.set(m.id, { gain });
      } catch { return null; }
    }
    return srcNodes.get(m.id);
  }

  // ---------- 재생 ----------
  function syncMedia(running) {
    for (const c of P.clips) {
      if (c.type !== 'video' && c.type !== 'audio') continue;
      const m = media.get(c.mediaId); if (!m || !m.el) continue;
      const inside = t >= c.start && t < c.start + c.dur;
      // 같은 파일을 쓰는 다른 클립이 지금 재생 중이면 건드리지 않는다
      const owner = P.clips.find((o) => o.mediaId === c.mediaId && t >= o.start && t < o.start + o.dur);
      if (owner && owner !== c) continue;
      if (inside && running) {
        const node = audioFor(m);
        const vol = c.muted ? 0 : c.volume * fadeVol(c, t - c.start);
        if (node) node.gain.gain.value = vol; else m.el.volume = Math.min(1, vol);
        m.el.playbackRate = c.speed;
        const target = c.trimIn + (t - c.start) * c.speed;
        if (Math.abs(m.el.currentTime - target) > 0.3) m.el.currentTime = target;
        if (m.el.paused) m.el.play().catch(() => {});
      } else if (!m.el.paused) m.el.pause();
    }
  }
  const fadeVol = (c, local) => { let v = 1; if (c.fadeIn > 0 && local < c.fadeIn) v *= local / c.fadeIn; if (c.fadeOut > 0 && local > c.dur - c.fadeOut) v *= Math.max(0, (c.dur - local) / c.fadeOut); return v; };
  function loop() {
    t = playFrom + (performance.now() - playStart) / 1000;
    const end = exporting ? exporting.end : totalDur();
    if (t >= end) { t = end; stop(); if (exporting) exporting.finish(); return; }
    syncMedia(true);
    draw();
    raf = requestAnimationFrame(loop);
  }
  function play() {
    if (playing) return;
    if (t >= totalDur() - 0.01) t = 0;
    if (ac && ac.state === 'suspended') ac.resume();
    playing = true; playFrom = t; playStart = performance.now();
    $('vPlay').textContent = '⏸ 멈춤';
    loop();
  }
  function stop() {
    playing = false; cancelAnimationFrame(raf);
    for (const m of media.values()) if (m.el && m.el.pause) m.el.pause();
    $('vPlay').textContent = '▶ 재생';
    draw();
  }

  // ---------- 내보내기 ----------
  function pickMime(pref) {
    const list = pref === 'mp4' ? ['video/mp4;codecs=avc1,mp4a', 'video/mp4'] : ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
    return list.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || null;
  }
  async function exportVideo() {
    if (!P.clips.length) { toast('먼저 클립을 넣으세요'); return; }
    if (!window.MediaRecorder || !canvas.captureStream) { toast('이 브라우저는 영상 내보내기를 지원하지 않습니다 (크롬·엣지 권장)', 4000); return; }
    const mp4 = !!pickMime('mp4');
    const v = await dialog({
      title: '🎬 영상 내보내기', okText: '내보내기 시작',
      fields: [
        { id: 'fmt', label: '형식', type: 'select', options: [['webm', 'WebM (대부분의 브라우저·유튜브)'], ...(mp4 ? [['mp4', 'MP4 (이 브라우저가 지원함)']] : [])], value: 'webm' },
        { id: 'q', label: '화질·용량(압축)', type: 'select', options: [['1500000', '낮음 — 작은 용량 (1.5Mbps)'], ['4000000', '보통 (4Mbps)'], ['8000000', '높음 — 큰 용량 (8Mbps)']], value: '4000000' },
        { id: 'range', label: '범위', type: 'select', options: [['all', '처음부터 끝까지'], ['sel', '고른 클립 구간만']], value: 'all' },
      ],
      html: `<p class="hint">실제 시간만큼 걸립니다(${fmtT(totalDur())}). 내보내는 동안 이 탭을 그대로 두세요.${mp4 ? '' : ' 이 브라우저는 MP4 녹화를 지원하지 않아 WebM 으로 저장합니다.'}</p>`,
    });
    if (!v) return;
    const mime = pickMime(v.fmt);
    if (!mime) { toast('이 형식으로 녹화할 수 없습니다'); return; }
    const c = sel();
    const from = v.range === 'sel' && c ? c.start : 0;
    const end = v.range === 'sel' && c ? c.start + c.dur : totalDur();
    stop();
    // 소리 연결 준비
    for (const cl of P.clips) { const m = cl.mediaId && media.get(cl.mediaId); if (m && m.el && (cl.type === 'video' || cl.type === 'audio')) audioFor(m); }
    if (ac && ac.state === 'suspended') await ac.resume();
    const vs = canvas.captureStream(P.fps);
    const tracks = [...vs.getVideoTracks()];
    if (recDest) tracks.push(...recDest.stream.getAudioTracks());
    const rec = new MediaRecorder(new MediaStream(tracks), { mimeType: mime, videoBitsPerSecond: +v.q, audioBitsPerSecond: 128000 });
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const done = new Promise((res) => { rec.onstop = res; });
    await seek(from);
    $('vExport').disabled = true;
    const bar = $('vProgress'); bar.hidden = false;
    const tick = setInterval(() => { bar.value = Math.min(100, ((t - from) / Math.max(0.01, end - from)) * 100); }, 200);
    exporting = { end, finish: () => { if (rec.state !== 'inactive') rec.stop(); } };
    rec.start(250);
    play();
    await done;
    clearInterval(tick); bar.hidden = true; $('vExport').disabled = false;
    exporting = null;
    const blob = new Blob(chunks, { type: mime.split(';')[0] });
    const ext = mime.startsWith('video/mp4') ? 'mp4' : 'webm';
    download(blob, `video-${stamp()}.${ext}`);
    toast(`영상을 저장했습니다 (${fmtBytes(blob.size)})`, 3500);
    lastExport = blob;
    return blob;
  }
  let lastExport = null;
  async function exportFrame() {
    const b = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    await app.gallery.add(b, { kind: 'video', w: P.w, h: P.h });
    download(b, `frame-${stamp()}.png`);
    toast('지금 장면을 사진으로 저장하고 갤러리에 담았습니다');
  }

  // ---------- 타임라인 화면 ----------
  const tl = $('vTimeline');
  const TYPE_ICON = { video: '🎞', image: '🖼', audio: '🎵', text: '🔤', color: '🟦' };
  function renderTimeline() {
    const dur = totalDur() + 5;
    tl.innerHTML = '';
    const inner = document.createElement('div'); inner.className = 'tlInner'; inner.style.width = (dur * pps + 140) + 'px';
    const ruler = document.createElement('div'); ruler.className = 'tlRuler';
    const step = pps >= 100 ? 1 : pps >= 40 ? 2 : 5;
    for (let s = 0; s <= dur; s += step) { const m = document.createElement('span'); m.style.left = (s * pps) + 'px'; m.textContent = s + 's'; ruler.appendChild(m); }
    ruler.addEventListener('pointerdown', (e) => { const r = ruler.getBoundingClientRect(); stop(); seek((e.clientX - r.left) / pps); });
    const rows = document.createElement('div'); rows.className = 'tlRows';
    // 위쪽 행 = 위 레이어
    [...P.clips].reverse().forEach((c) => {
      const row = document.createElement('div'); row.className = 'tlRow';
      const lab = document.createElement('div'); lab.className = 'tlLabel'; lab.textContent = `${TYPE_ICON[c.type] || ''} ${c.name}`; lab.title = c.name;
      lab.addEventListener('click', () => { selId = c.id; renderTimeline(); renderProps(); });
      const track = document.createElement('div'); track.className = 'tlTrack';
      const bar = document.createElement('div'); bar.className = 'tlClip t-' + c.type + (c.id === selId ? ' on' : '');
      bar.dataset.id = c.id;
      bar.style.left = (c.start * pps) + 'px'; bar.style.width = Math.max(6, c.dur * pps) + 'px';
      bar.textContent = c.type === 'text' ? (c.text || '글자').split('\n')[0] : c.name;
      const hl = document.createElement('i'); hl.className = 'h l'; const hr = document.createElement('i'); hr.className = 'h r';
      bar.append(hl, hr);
      bar.addEventListener('pointerdown', (e) => startDrag(e, c, e.target === hl ? 'l' : e.target === hr ? 'r' : 'move'));
      track.appendChild(bar);
      row.append(lab, track);
      rows.appendChild(row);
    });
    const ph = document.createElement('div'); ph.id = 'vPlayhead'; ph.className = 'tlPlayhead'; ph.style.left = (t * pps) + 'px';
    const area = document.createElement('div'); area.className = 'tlArea';
    area.append(ruler, rows); area.appendChild(ph);
    inner.appendChild(area);
    tl.appendChild(inner);
    if (!P.clips.length) { const e = document.createElement('p'); e.className = 'hint'; e.style.padding = '10px'; e.textContent = '위의 [＋ 영상·사진·음악]으로 파일을 여러 개 한꺼번에 넣거나, 여기로 끌어 놓으세요.'; rows.appendChild(e); }
  }
  function snapTimes(except) {
    const s = [0, t];
    for (const c of P.clips) if (c !== except) s.push(c.start, c.start + c.dur);
    return s;
  }
  function startDrag(e, c, mode) {
    e.preventDefault(); e.stopPropagation();
    selId = c.id;
    stop();
    const x0 = e.clientX, s0 = c.start, d0 = c.dur, tr0 = c.trimIn;
    const m = c.mediaId && media.get(c.mediaId);
    const maxDur = (c.type === 'video' || c.type === 'audio') && m ? (m.dur - c.trimIn) / c.speed : 3600;
    const snaps = snapTimes(c);
    const snap = (v) => { for (const s of snaps) if (Math.abs(s - v) * pps < 7) return s; return Math.round(v * 20) / 20; };
    const mv = (ev) => {
      const dt = (ev.clientX - x0) / pps;
      if (mode === 'move') {
        let ns = Math.max(0, s0 + dt);
        const a = snap(ns), b = snap(ns + d0) - d0;
        ns = Math.abs(a - ns) <= Math.abs(b - ns) ? a : b;
        c.start = Math.max(0, ns);
      } else if (mode === 'r') c.dur = Math.max(0.1, Math.min(maxDur, snap(s0 + d0 + dt) - s0));
      else { // 앞부분 자르기
        let ns = Math.min(s0 + d0 - 0.1, Math.max(0, snap(s0 + dt)));
        if (c.type === 'video' || c.type === 'audio') ns = Math.max(ns, s0 - tr0 / c.speed);
        c.trimIn = Math.max(0, tr0 + (ns - s0) * c.speed); c.dur = d0 - (ns - s0); c.start = ns;
      }
      const bar = tl.querySelector(`[data-id="${c.id}"]`);
      if (bar) { bar.style.left = (c.start * pps) + 'px'; bar.style.width = Math.max(6, c.dur * pps) + 'px'; }
      seek(t);
    };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); commit(); };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
    renderTimeline(); renderProps();
  }
  tl.addEventListener('dragover', (e) => e.preventDefault());
  tl.addEventListener('drop', (e) => { e.preventDefault(); importFiles([...e.dataTransfer.files]); });

  // ---------- 속성 칸 ----------
  const box = $('vProps');
  function field(label, el) { const l = document.createElement('label'); const s = document.createElement('span'); s.textContent = label; l.append(s, el); return l; }
  function num(v, min, max, step, on) { const i = document.createElement('input'); i.type = 'number'; i.min = min; i.max = max; i.step = step; i.value = +(+v).toFixed(3); i.addEventListener('change', () => { const x = parseFloat(i.value); if (isFinite(x)) { on(Math.min(max, Math.max(min, x))); commit(); } }); return i; }
  function range(v, min, max, step, on) { const i = document.createElement('input'); i.type = 'range'; i.min = min; i.max = max; i.step = step; i.value = v; i.addEventListener('input', () => { on(+i.value); seek(t); }); i.addEventListener('change', commit); return i; }
  function color(v, on) { const i = document.createElement('input'); i.type = 'color'; i.value = v; i.addEventListener('input', () => { on(i.value); seek(t); }); i.addEventListener('change', commit); return i; }
  function select(v, opts, on) { const s = document.createElement('select'); for (const [k, l] of opts) { const o = document.createElement('option'); o.value = k; o.textContent = l; s.appendChild(o); } s.value = v; s.addEventListener('change', () => { on(s.value); commit(); }); return s; }
  function check(v, on) { const i = document.createElement('input'); i.type = 'checkbox'; i.checked = v; i.addEventListener('change', () => { on(i.checked); commit(); }); return i; }
  function head(txt) { const h = document.createElement('h3'); h.textContent = txt; return h; }
  function renderProps() {
    box.innerHTML = '';
    const c = sel();
    if (!c) {
      box.append(head('프로젝트'),
        field('화면 크기', select(`${P.w}x${P.h}`, [['1280x720', '1280×720 가로 HD'], ['1920x1080', '1920×1080 가로 FHD'], ['1080x1920', '1080×1920 세로(쇼츠·릴스)'], ['1080x1080', '1080×1080 정사각'], ['854x480', '854×480 가볍게']], (v) => { const [w, h] = v.split('x').map(Number); P.w = w; P.h = h; applyProjectUI(); })),
        field('초당 프레임(fps)', select(String(P.fps), [['24', '24 (영화)'], ['30', '30 (기본)'], ['60', '60 (부드럽게)']], (v) => { P.fps = +v; })),
        field('배경색', color(P.bg, (v) => { P.bg = v; })));
      const p = document.createElement('p'); p.className = 'hint'; p.textContent = '타임라인에서 클립을 누르면 그 클립의 속성(위치·크기·효과·모션)이 여기에 나옵니다.'; box.appendChild(p);
      return;
    }
    const m = c.mediaId && media.get(c.mediaId);
    box.append(head(`${TYPE_ICON[c.type]} 클립`));
    const nm = document.createElement('input'); nm.value = c.name; nm.addEventListener('change', () => { c.name = nm.value.slice(0, 40) || c.name; commit(); });
    box.append(field('이름', nm), field('시작(초)', num(c.start, 0, 36000, 0.05, (v) => { c.start = v; })), field('길이(초)', num(c.dur, 0.1, 36000, 0.05, (v) => { c.dur = v; })));
    if (c.type === 'video' || c.type === 'audio') {
      box.append(field('원본에서 시작(초)', num(c.trimIn, 0, m ? m.dur : 36000, 0.05, (v) => { c.trimIn = v; })),
        field('속도(배)', select(String(c.speed), [['0.25', '0.25× 아주 느리게'], ['0.5', '0.5× 느리게'], ['1', '1× 보통'], ['1.5', '1.5×'], ['2', '2× 빠르게'], ['4', '4×']], (v) => { const old = c.speed; c.speed = +v; c.dur = c.dur * old / c.speed; })),
        field('볼륨', range(Math.round(c.volume * 100), 0, 200, 1, (v) => { c.volume = v / 100; })), field('소리 끄기', check(c.muted, (v) => { c.muted = v; })));
    }
    if (c.type === 'text') {
      const ta = document.createElement('textarea'); ta.rows = 3; ta.value = c.text; ta.addEventListener('input', () => { c.text = ta.value; seek(t); }); ta.addEventListener('change', commit);
      box.append(head('🔤 글자'), field('내용', ta), field('글꼴', select(c.font, FONTS, (v) => { c.font = v; })), field('크기', num(c.size, 8, 400, 1, (v) => { c.size = v; })),
        field('굵게', check(c.bold, (v) => { c.bold = v; })), field('정렬', select(c.align, [['center', '가운데'], ['left', '왼쪽'], ['right', '오른쪽']], (v) => { c.align = v; })),
        field('글자색', color(c.color, (v) => { c.color = v; })), field('테두리색', color(c.stroke, (v) => { c.stroke = v; })), field('테두리 굵기', range(c.strokeW, 0, 20, 1, (v) => { c.strokeW = v; })),
        field('바탕 상자색', color(c.box, (v) => { c.box = v; })), field('바탕 불투명', range(Math.round(c.boxA * 100), 0, 100, 1, (v) => { c.boxA = v / 100; })),
        field('타자기 효과', check(c.typewriter, (v) => { c.typewriter = v; })));
    }
    if (c.type === 'color') box.append(field('색', color(c.fill, (v) => { c.fill = v; })));
    if (c.type !== 'audio') {
      const k = c.kf;
      box.append(head('✥ 위치·크기 (끝 상태 / 기본)'),
        field('가로 위치 X', num(k.to.x ?? 0, -10000, 10000, 1, (v) => { k.to.x = v; })), field('세로 위치 Y', num(k.to.y ?? 0, -10000, 10000, 1, (v) => { k.to.y = v; })),
        field('크기 배율', num(k.to.s ?? 1, 0.01, 20, 0.01, (v) => { k.to.s = v; })), field('회전(도)', num(k.to.r ?? 0, -3600, 3600, 1, (v) => { k.to.r = v; })),
        field('불투명 %', range(Math.round((k.to.o ?? 1) * 100), 0, 100, 1, (v) => { k.to.o = v / 100; })),
        head('✨ 모션 (애프터 이펙트식 키프레임)'),
        field('모션 프리셋', select(c.preset, Object.entries(PRESETS).map(([key, p]) => [key, p.ko]), (v) => applyPreset(c, v))),
        field('키프레임 켜기', check(k.on, (v) => { k.on = v; })),
        field('시작 X', num(k.from.x ?? 0, -10000, 10000, 1, (v) => { k.from.x = v; k.on = true; })), field('시작 Y', num(k.from.y ?? 0, -10000, 10000, 1, (v) => { k.from.y = v; k.on = true; })),
        field('시작 크기', num(k.from.s ?? 1, 0.01, 20, 0.01, (v) => { k.from.s = v; k.on = true; })), field('시작 회전', num(k.from.r ?? 0, -3600, 3600, 1, (v) => { k.from.r = v; k.on = true; })),
        field('시작 불투명 %', range(Math.round((k.from.o ?? 1) * 100), 0, 100, 1, (v) => { k.from.o = v / 100; k.on = true; })),
        field('움직임 방식(이징)', select(k.ease, EASE_KO, (v) => { k.ease = v; })),
        field('움직이는 구간 %', range(Math.round((k.span ?? 1) * 100), 5, 100, 1, (v) => { k.span = v / 100; })),
        field('흔들기(위글) px', range(c.wiggle, 0, 60, 1, (v) => { c.wiggle = v; })),
        head('🎨 효과·합성'),
        field('블렌드 모드', select(c.blend, BLEND_MODES, (v) => { c.blend = v; })),
        field('밝기 %', range(c.fx.brightness, 0, 200, 1, (v) => { c.fx.brightness = v; })), field('대비 %', range(c.fx.contrast, 0, 200, 1, (v) => { c.fx.contrast = v; })),
        field('채도 %', range(c.fx.saturate, 0, 300, 1, (v) => { c.fx.saturate = v; })), field('색조 회전°', range(c.fx.hue, -180, 180, 1, (v) => { c.fx.hue = v; })),
        field('흐림 px', range(c.fx.blur, 0, 30, 1, (v) => { c.fx.blur = v; })), field('흑백 %', range(c.fx.grayscale, 0, 100, 1, (v) => { c.fx.grayscale = v; })), field('세피아 %', range(c.fx.sepia, 0, 100, 1, (v) => { c.fx.sepia = v; })));
    }
    box.append(head('🌓 전환'), field('나타나기(페이드 인) 초', num(c.fadeIn, 0, 30, 0.1, (v) => { c.fadeIn = v; })), field('사라지기(페이드 아웃) 초', num(c.fadeOut, 0, 30, 0.1, (v) => { c.fadeOut = v; })));
    const p = document.createElement('p'); p.className = 'hint'; p.textContent = '두 클립을 겹치고 위 클립에 페이드 인을 주면 디졸브(교차 전환)가 됩니다.'; box.appendChild(p);
  }
  function applyPreset(c, key) {
    c.preset = key;
    const r = PRESETS[key].f(P);
    if (!r) { c.kf.on = false; return; }
    c.kf = { from: { ...BASE, ...(c.kf.to || {}), ...r.from }, to: { ...BASE, ...(c.kf.to || {}), ...r.to }, ease: r.ease, span: r.span, on: true };
    renderProps();
  }
  function applyProjectUI() {
    canvas.width = P.w; canvas.height = P.h;
    draw();
  }

  // ---------- 버튼 ----------
  const on = (id, fn) => $(id).addEventListener('click', fn);
  $('vImport').addEventListener('change', async (e) => { const fs = [...e.target.files]; e.target.value = ''; await importFiles(fs); });
  on('vAddText', async () => {
    const v = await dialog({ title: '🔤 글자 넣기', fields: [{ id: 'text', label: '내용', type: 'textarea', value: '제목을 입력하세요' }, { id: 'dur', label: '길이(초)', type: 'number', min: 0.5, max: 600, step: 0.5, value: 3 }] });
    if (!v || !v.text.trim()) return;
    const c = addClip({ type: 'text', name: '글자: ' + v.text.split('\n')[0].slice(0, 12), text: v.text, dur: v.dur || 3, start: t });
    applyPreset(c, 'fadeIn'); commit();
  });
  on('vAddColor', () => addClip({ type: 'color', name: '단색 배경', dur: 3, start: t, fill: '#3355ff' }));
  on('vAddGallery', async () => {
    const items = (await app.gallery.all()).sort((a, b) => b.created - a.created).slice(0, 30);
    if (!items.length) { toast('갤러리가 비어 있습니다'); return; }
    const v = await dialog({ title: '🖼 갤러리에서 넣기', fields: [{ id: 'n', label: '최근 몇 장', type: 'number', min: 1, max: items.length, value: Math.min(5, items.length) }, { id: 'each', label: '한 장당 초', type: 'number', min: 0.5, max: 60, step: 0.5, value: 3 }], html: '<p class="hint">최근 그림부터 차례로 이어 붙이고 켄 번스(천천히 확대)를 넣습니다.</p>' });
    if (!v) return;
    let start = P.clips.length ? totalDur() : 0;
    for (const it of items.slice(0, v.n).reverse()) {
      const m = await addMediaBlob(it.blob, it.prompt ? it.prompt.slice(0, 20) : '갤러리', 'image', false);
      const c = newClip({ type: 'image', mediaId: m.id, name: m.name, start, dur: v.each });
      P.clips.push(c); applyPreset(c, 'kenBurns'); c.fadeIn = 0.3; start += v.each; selId = c.id;
    }
    commit(); toast('갤러리 그림을 이어 붙였습니다');
  });
  on('vPlay', () => (playing ? stop() : play()));
  on('vHome', () => { stop(); seek(0); });
  on('vSplit', split); on('vDup', duplicate); on('vDel', remove);
  on('vUp', () => moveLayer(1)); on('vDown', () => moveLayer(-1));
  on('vUndo', () => stepUndo(undo, redo) || toast('더 되돌릴 것이 없습니다'));
  on('vRedo', () => stepUndo(redo, undo) || toast('다시 할 것이 없습니다'));
  on('vExport', exportVideo); on('vFrame', exportFrame);
  on('vDeselect', () => { selId = null; renderTimeline(); renderProps(); });
  on('vNew', () => {
    if (P.clips.length && !confirm('지금 영상 프로젝트를 비울까요? (↶ 되돌리기 가능)')) return;
    stop(); P.clips = []; selId = null; t = 0; commit();
  });
  $('vZoom').addEventListener('input', (e) => { pps = +e.target.value; renderTimeline(); });
  canvas.addEventListener('click', () => (playing ? stop() : play()));

  window.addEventListener('keydown', (e) => {
    if (currentTab() !== 'video' || typing(e) || document.querySelector('.modalBack')) return;
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? stepUndo(redo, undo) : stepUndo(undo, redo); return; }
    if (mod && k === 'y') { e.preventDefault(); stepUndo(redo, undo); return; }
    if (mod && k === 'd') { e.preventDefault(); duplicate(); return; }
    if (mod) return;
    if (e.code === 'Space') { e.preventDefault(); playing ? stop() : play(); }
    else if (k === 's') split();
    else if (k === 'delete' || k === 'backspace') { e.preventDefault(); remove(); }
    else if (k === 'home') { stop(); seek(0); }
    else if (k === 'arrowright') { e.preventDefault(); stop(); seek(t + (e.shiftKey ? 1 : 1 / P.fps)); }
    else if (k === 'arrowleft') { e.preventDefault(); stop(); seek(t - (e.shiftKey ? 1 : 1 / P.fps)); }
  });
  onTab((name) => { if (name !== 'video' && playing && !exporting) stop(); });

  // ---------- 시작: 저장본 복원 ----------
  (async () => {
    try { db = await openDB(); } catch { db = null; }
    try {
      const s = localStorage.getItem(LS);
      if (s) {
        const p = JSON.parse(s);
        if (p && Array.isArray(p.clips)) P = { ...P, ...p };
        const need = new Set(P.clips.map((c) => c.mediaId).filter(Boolean));
        const missing = [];
        for (const id of need) {
          const rec = await dbOp('readonly', (st) => st.get(id));
          if (rec && rec.blob) { const m = { id, blob: rec.blob, kind: rec.kind, name: rec.name }; try { await loadElement(m); media.set(id, m); } catch { missing.push(id); } }
          else missing.push(id);
        }
        if (missing.length) { P.clips = P.clips.filter((c) => !missing.includes(c.mediaId)); toast('저장 공간에서 사라진 파일이 있어 해당 클립을 뺐습니다', 4000); }
      }
    } catch { /* 깨진 저장본 무시 */ }
    lastState = JSON.stringify(P);
    applyProjectUI(); renderTimeline(); renderProps(); seek(0);
  })();

  return {
    importFiles, addMediaBlob, exportVideo,
    _state: () => ({ clips: P.clips.map((c) => ({ name: c.name, type: c.type, start: +c.start.toFixed(3), dur: +c.dur.toFixed(3), trimIn: +c.trimIn.toFixed(3), kf: c.kf.on, preset: c.preset })), t, w: P.w, h: P.h, sel: sel()?.name || null, undo: undo.length, playing, exporting: !!exporting, total: totalDur() }),
    _select: (name) => { const c = P.clips.find((x) => x.name === name); selId = c ? c.id : null; renderTimeline(); renderProps(); },
    _seek: (x) => { stop(); return seek(x); },
    _pixel: (x, y) => [...ctx.getImageData(x, y, 1, 1).data],
    _clip: (name) => JSON.parse(JSON.stringify(P.clips.find((x) => x.name === name) || null)),
    _transform: (name, local) => transformAt(P.clips.find((x) => x.name === name), local),
    _lastExport: () => lastExport,
    _setPPS: (v) => { pps = v; renderTimeline(); },
  };
}
