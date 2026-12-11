// ③ 영상·모션 (프리미어 프로 + 애프터 이펙트 방식, 브라우저 안에서, 인터넷 없음)
//  프리미어식: 다중 트랙(V1·V2…/A1·A2…), 선택·리플·롤링·밀어 넣기(Slip)·자르기 칼, 0.1초/1프레임 스냅, 타임코드 입력,
//             속도·지속 시간 + 시간 보간(프레임 샘플링·프레임 혼합·광학 흐름), 자동 더킹, Lumetri 색 보정·스코프,
//             프레임 정확 내보내기(WebCodecs → WebM) / 실시간 녹화(MediaRecorder)
//  애프터 이펙트식: 속성별 키프레임(스톱워치), 그래프 에디터(값·속도 그래프, 베지어 손잡이, Easy Ease F9),
//             트랙 매트(Alpha·Luma, 반전), 블렌드 모드, 모션 프리셋, 위글, 글자 애니메이션
import { toast, download, stamp, typing, currentTab, onTab, dialog, fmtBytes } from './util.js';
import { BLEND_MODES } from './filters.js';
import { LUMETRI_DEFAULT, lumetriNeutral, gradePixels, parseCube, lumaToAlpha, analyze, drawWave, drawVector, interpolate, SKIN_ANGLE } from './vfx.js';
import { decodeMedia, detectSpeech, toTimeline, duckKeys, duckGain, renderMix } from './vaudio.js';
import { WebmMuxer, opusHead } from './webm.js';
import { drawParticles, particleParams, PARTICLE_PRESETS, drawSaber, SABER_DEFAULT, SABER_SHAPES } from './vgen.js';
import { toGray, trackStep, pointAt, setPoint, stabilizeAt, autoZoom, pixelate } from './vtrack.js';
import { Comp3D } from './v3d.js';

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
// 이징 이름 → 베지어 손잡이 (CSS cubic-bezier 와 같은 뜻). back·bounce 는 이름 함수로 계산
const HANDLES = { linear: [[1 / 3, 1 / 3], [2 / 3, 2 / 3]], inOut: [[1 / 3, 0], [2 / 3, 1]], out: [[0, 0], [0.58, 1]], in: [[0.42, 0], [1, 1]] };
const LIN_OUT = [1 / 3, 1 / 3], LIN_IN = [2 / 3, 2 / 3];
const EASY_OUT = [1 / 3, 0], EASY_IN = [2 / 3, 1]; // 애프터 이펙트 Easy Ease: 속도 0, 영향 33.33%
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
const PROPS = [['x', '위치 X', 1], ['y', '위치 Y', 1], ['s', '크기 배율', 0.01], ['r', '회전(도)', 1], ['o', '불투명(0~1)', 0.01], ['z', '깊이 Z (3D)', 1], ['rx', 'X 회전° (3D)', 1], ['ry', 'Y 회전° (3D)', 1]];
const PROPS3D = new Set(['z', 'rx', 'ry']);
const FONTS = [['sans-serif', '고딕'], ['serif', '명조'], ['monospace', '고정폭'], ['cursive', '손글씨'], ['"Malgun Gothic", sans-serif', '맑은 고딕']];
const BASE = { x: 0, y: 0, s: 1, r: 0, o: 1, z: 0, rx: 0, ry: 0 };
const TYPE_ICON = { video: '🎞', image: '🖼', audio: '🎵', text: '🔤', color: '🟦', particles: '✨', saber: '⚔', camera: '🎥', light: '💡' };
const TRK_FX = [['none', '없음'], ['mosaic', '모자이크 (얼굴·번호판 가리기)'], ['blur', '흐리게'], ['bar', '검은 상자']];
const MATTES = [['none', '없음'], ['alpha', 'Alpha 매트 (위 트랙 모양대로 보이기)'], ['alphaInv', 'Alpha 반전 매트 (위 트랙 모양만 뚫기)'], ['luma', 'Luma 매트 (위 트랙 밝은 곳만)'], ['lumaInv', 'Luma 반전 매트 (위 트랙 어두운 곳만)']];
const INTERP = [['sample', '프레임 샘플링 (반복)'], ['blend', '프레임 혼합 (겹쳐 섞기)'], ['flow', '광학 흐름 (움직임 추정, 느림)']];
const TOOLS = { select: '선택 도구(V): 끌어 옮기기 · 양 끝 끌어 자르기(빈틈 남김)', ripple: '리플 편집(B): 양 끝을 자르면 같은 트랙 뒤 클립이 따라와 빈틈이 안 생깁니다', rolling: '롤링 편집(N): 붙어 있는 두 클립의 경계를 끌면 한쪽이 줄고 한쪽이 늘어납니다(전체 길이 그대로)', slip: '밀어 넣기·Slip(Y): 클립을 끌면 자리·길이는 그대로, 원본에서 보이는 부분만 바뀝니다', razor: '자르기 칼(C): 클립을 누른 곳에서 나눕니다' };

function openDB() {
  return new Promise((res, rej) => {
    let req; try { req = indexedDB.open(DB, 1); } catch (e) { rej(e); return; }
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error);
  });
}
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const timeBased = (c) => c.type === 'video' || c.type === 'audio';
const kindOfType = (type) => (type === 'audio' ? 'a' : 'v');
const tnum = (id) => parseInt(String(id).slice(1), 10) || 1;

// ---------- 키프레임 계산 ----------
function bez(p1, p2, u) {
  const bx = (s) => 3 * (1 - s) * (1 - s) * s * p1[0] + 3 * (1 - s) * s * s * p2[0] + s * s * s;
  const by = (s) => 3 * (1 - s) * (1 - s) * s * p1[1] + 3 * (1 - s) * s * s * p2[1] + s * s * s;
  let lo = 0, hi = 1, s = u;
  for (let i = 0; i < 40; i++) { s = (lo + hi) / 2; if (bx(s) < u) lo = s; else hi = s; }
  return by(s);
}
function segProgress(k0, k1, u) {
  if (k0.hold) return 0;
  if (k0.fn && EASE[k0.fn]) return EASE[k0.fn](u);
  return bez(k0.out || LIN_OUT, k1.in || LIN_IN, u);
}
export function valueAt(c, prop, local) {
  const keys = c.anim && c.anim[prop];
  if (!keys || !keys.length) return c.tf[prop] ?? BASE[prop];
  if (local <= keys[0].t) return keys[0].v;
  const last = keys[keys.length - 1];
  if (local >= last.t) return last.v;
  for (let i = 1; i < keys.length; i++) {
    const k1 = keys[i];
    if (local <= k1.t) { const k0 = keys[i - 1]; const u = (local - k0.t) / Math.max(1e-6, k1.t - k0.t); return k0.v + (k1.v - k0.v) * segProgress(k0, k1, u); }
  }
  return last.v;
}
const speedAt = (c, prop, local, e = 1 / 240) => (valueAt(c, prop, local + e) - valueAt(c, prop, local - e)) / (2 * e);

export function initVideo(app) {
  const $ = (id) => document.getElementById(id);
  const canvas = $('vCanvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const newTracks = () => [{ id: 'V1', kind: 'v' }, { id: 'V2', kind: 'v' }, { id: 'A1', kind: 'a' }, { id: 'A2', kind: 'a' }];
  let P = { v: 3, w: 1280, h: 720, fps: 30, bg: '#000000', tracks: newTracks(), clips: [] };
  const media = new Map(); // id → { blob, url, kind, el, w, h, dur, name, fps, lut }
  let selId = null;
  let t = 0, playing = false, playStart = 0, playFrom = 0, raf = 0;
  let pps = 60;
  let seq = 1;
  let db = null;
  let exporting = null;
  let undo = [], redo = [], lastState = null;
  let tool = 'select';
  let zebra = false;
  let lastScopes = null;
  let lastPrepared = null; // 멈춘 화면에 쓴 정확한 프레임들 (색 보정 미리보기 때 다시 씀)

  // ---------- 저장소 ----------
  const dbOp = (mode, fn) => new Promise((res, rej) => { if (!db) { res(null); return; } const tx = db.transaction(STORE, mode); const r = fn(tx.objectStore(STORE)); tx.oncomplete = () => res(r && r.result); tx.onerror = () => rej(tx.error); });
  async function saveMedia(m) { try { await dbOp('readwrite', (s) => s.put({ id: m.id, blob: m.blob, kind: m.kind, name: m.name })); } catch { toast('브라우저 저장 공간이 부족해 이 파일은 새로고침하면 사라집니다', 4000); } }
  let saveTimer = 0;
  function autosave() { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { localStorage.setItem(LS, JSON.stringify(P)); } catch {} }, 400); }
  function commit() {
    const s = JSON.stringify(P);
    if (s === lastState) { renderTimeline(); renderProps(); return; }
    if (lastState) { undo.push(lastState); if (undo.length > 60) undo.shift(); }
    redo = []; lastState = s;
    autosave(); renderTimeline(); renderProps(); seek(t); renderGraph();
  }
  function stepUndo(from, to) {
    const s = from.pop(); if (!s) return false;
    to.push(lastState); lastState = s; P = JSON.parse(s);
    if (!P.clips.find((c) => c.id === selId)) selId = null;
    autosave(); applyProjectUI(); renderTimeline(); renderProps(); seek(t); renderGraph();
    return true;
  }

  // ---------- 예전(v0.2) 프로젝트 고치기 ----------
  function migrate(p) {
    if (!p || !Array.isArray(p.clips)) return null;
    if (p.v === 3) { p.tracks = p.tracks && p.tracks.length ? p.tracks : newTracks(); p.clips.forEach(fixClip); return p; }
    const tracks = newTracks();
    const ensure = (kind, n) => { const id = (kind === 'v' ? 'V' : 'A') + n; if (!tracks.find((x) => x.id === id)) tracks.push({ id, kind }); return id; };
    const placed = [];
    for (const c of p.clips) { // 예전엔 목록 순서 = 레이어 순서 → 겹치는 앞 클립 수만큼 위 트랙에
      const kind = kindOfType(c.type);
      const over = placed.filter((o) => kindOfType(o.type) === kind && o.start < c.start + c.dur && c.start < o.start + o.dur);
      const n = over.length ? Math.max(...over.map((o) => tnum(o.track))) + 1 : 1;
      c.track = ensure(kind, n);
      const k = c.kf || {};
      c.tf = { ...BASE, ...(k.to || {}) };
      c.anim = {};
      if (k.on) {
        const span = clamp(k.span || 1, 0.01, 1) * c.dur;
        for (const pr of Object.keys(BASE)) {
          const a = { ...BASE, ...(k.from || {}) }[pr], b = c.tf[pr];
          if (a !== b) c.anim[pr] = [easeKey({ t: 0, v: a }, k.ease, 'out'), easeKey({ t: +span.toFixed(3), v: b }, k.ease, 'in')];
        }
      }
      const fx = c.fx || {};
      c.lum = { ...LUMETRI_DEFAULT };
      if (fx.brightness && fx.brightness !== 100) c.lum.exposure = +Math.log2(Math.max(0.05, fx.brightness / 100)).toFixed(2);
      if (fx.contrast && fx.contrast !== 100) c.lum.contrast = clamp(fx.contrast - 100, -100, 100);
      if (fx.saturate && fx.saturate !== 100) c.lum.sat = clamp(fx.saturate, 0, 200);
      c.fx = { hue: fx.hue || 0, blur: fx.blur || 0, grayscale: fx.grayscale || 0, sepia: fx.sepia || 0 };
      delete c.kf;
      fixClip(c);
      placed.push(c);
    }
    tracks.sort((a, b) => (a.kind === b.kind ? tnum(a.id) - tnum(b.id) : a.kind === 'v' ? -1 : 1));
    return { v: 3, w: p.w || 1280, h: p.h || 720, fps: p.fps || 30, bg: p.bg || '#000000', tracks, clips: p.clips };
  }
  function fixClip(c) {
    c.tf = { ...BASE, ...(c.tf || {}) }; c.anim = c.anim || {}; c.lum = { ...LUMETRI_DEFAULT, ...(c.lum || {}) };
    c.fx = { hue: 0, blur: 0, grayscale: 0, sepia: 0, ...(c.fx || {}) };
    c.matte = c.matte || 'none'; c.interp = c.interp || 'sample'; c.role = c.role || ''; c.duck = c.duck || [];
    c.trackers = c.trackers || []; c.stab = { on: false, rot: false, zoom: 0, ...(c.stab || {}) }; c.trkFx = { kind: 'none', w: 160, h: 160, amt: 16, k: 0, ...(c.trkFx || {}) };
    c.l3d = !!c.l3d; c.follow = c.follow || null;
    if (c.type === 'particles') c.pt = { ...particleParams((c.pt && c.pt.preset) || 'snow'), ...(c.pt || {}) };
    if (c.type === 'saber') c.sb = { ...SABER_DEFAULT, ...(c.sb || {}) };
    if (!c.track) c.track = kindOfType(c.type) === 'a' ? 'A1' : 'V1';
  }
  function easeKey(k, ease, side) {
    if (ease === 'back' || ease === 'bounce') { if (side === 'out') k.fn = ease; k.out = LIN_OUT; k.in = LIN_IN; return k; }
    const h = HANDLES[ease] || HANDLES.linear;
    k.out = [...h[0]]; k.in = [...h[1]];
    return k;
  }

  // ---------- 트랙 ----------
  const trackOf = (id) => P.tracks.find((x) => x.id === id);
  const vTracks = () => P.tracks.filter((x) => x.kind === 'v').sort((a, b) => tnum(a.id) - tnum(b.id));
  const aTracks = () => P.tracks.filter((x) => x.kind === 'a').sort((a, b) => tnum(a.id) - tnum(b.id));
  const displayTracks = () => [...vTracks().reverse(), ...aTracks()];
  function addTrack(kind) {
    const list = kind === 'v' ? vTracks() : aTracks();
    const id = (kind === 'v' ? 'V' : 'A') + ((list.length ? tnum(list[list.length - 1].id) : 0) + 1);
    P.tracks.push({ id, kind });
    return id;
  }
  const onTrack = (id) => P.clips.filter((c) => c.track === id).sort((a, b) => a.start - b.start);
  const trackEnd = (id) => Math.max(0, ...onTrack(id).map((c) => c.start + c.dur));
  function freeTrack(kind, start, dur) {
    const list = kind === 'v' ? vTracks().reverse() : aTracks();
    for (const tr of list) if (!onTrack(tr.id).some((o) => o.start < start + dur - 1e-6 && start < o.start + o.dur - 1e-6)) return tr.id;
    return addTrack(kind);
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
      if (m.kind === 'lut') { m.blob.text().then((s) => { try { m.lut = parseCube(s); res(m); } catch (e) { rej(e); } }, rej); return; }
      m.url = URL.createObjectURL(m.blob);
      if (m.kind === 'image') {
        const img = new Image();
        img.onload = () => { m.el = img; m.w = img.naturalWidth; m.h = img.naturalHeight; m.dur = 5; res(m); };
        img.onerror = () => rej(new Error('사진을 읽을 수 없습니다'));
        img.src = m.url;
      } else {
        const el = document.createElement(m.kind === 'video' ? 'video' : 'audio');
        el.preload = 'auto'; el.playsInline = true; el.crossOrigin = 'anonymous';
        if ('preservesPitch' in el) el.preservesPitch = false; // 내보내기(속도 바꾸면 음높이도 바뀜)와 같게
        el.onloadedmetadata = () => {
          m.el = el; m.w = el.videoWidth || 0; m.h = el.videoHeight || 0;
          m.dur = isFinite(el.duration) && el.duration > 0 ? el.duration : 5;
          if (!isFinite(el.duration)) { // 녹화된 WebM 은 길이가 Infinity 로 나올 때가 있다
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
  // 원본 초당 프레임 추정 (requestVideoFrameCallback 이 있는 브라우저에서만, 아니면 30)
  function detectFps(m) {
    if (m.kind !== 'video' || !m.el.requestVideoFrameCallback) return;
    const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.src = m.url;
    const times = [];
    const step = (now, meta) => { times.push(meta.mediaTime); if (times.length < 12) v.requestVideoFrameCallback(step); else done(); };
    const done = () => {
      v.pause(); v.removeAttribute('src'); v.load();
      const d = []; for (let i = 1; i < times.length; i++) { const x = times[i] - times[i - 1]; if (x > 0.003) d.push(x); }
      if (d.length >= 4) { d.sort((a, b) => a - b); const f = 1 / d[Math.floor(d.length / 2)]; if (f > 5 && f < 241) m.fps = Math.round(f * 100) / 100; }
    };
    v.requestVideoFrameCallback(step);
    v.play().catch(() => {});
    setTimeout(() => { if (times.length < 12) done(); }, 2500);
  }
  async function addMediaBlob(blob, name, kind, place = true) {
    const m = { id: 'm' + Date.now().toString(36) + (seq++), blob, name: name || kind, kind };
    await loadElement(m);
    media.set(m.id, m);
    saveMedia(m);
    detectFps(m);
    if (place) {
      const track = kind === 'audio' ? 'A1' : 'V1';
      addClip({ type: kind, mediaId: m.id, name: m.name, track, start: trackEnd(track), dur: kind === 'image' ? 4 : Math.min(m.dur, 3600) });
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
    const n = {
      id: 'c' + Date.now().toString(36) + (seq++), name: c.name || '클립', type: c.type, mediaId: c.mediaId || null,
      track: c.track || (kindOfType(c.type) === 'a' ? 'A1' : 'V1'),
      start: Math.max(0, c.start ?? t), dur: c.dur ?? 4, trimIn: 0, speed: 1, interp: 'sample', srcFps: 0,
      volume: 1, muted: false, role: '', duck: [], fadeIn: 0, fadeOut: 0, blend: 'source-over', matte: 'none',
      tf: { ...BASE }, anim: {}, preset: 'none', wiggle: 0,
      fx: { hue: 0, blur: 0, grayscale: 0, sepia: 0 }, lum: { ...LUMETRI_DEFAULT },
      text: c.text ?? '', font: 'sans-serif', size: 72, color: '#ffffff', stroke: '#000000', strokeW: 4, box: '#000000', boxA: 0, bold: true, typewriter: false, align: 'center',
      fill: c.fill || '#3355ff',
      trackers: [], stab: { on: false, rot: false, zoom: 0 }, trkFx: { kind: 'none', w: 160, h: 160, amt: 16, k: 0 }, l3d: false, follow: null,
      lightI: 1, amb: 0.3,
      ...c,
    };
    if (n.type === 'particles') n.pt = { ...particleParams((c.pt && c.pt.preset) || 'snow'), ...(c.pt || {}) };
    if (n.type === 'saber') n.sb = { ...SABER_DEFAULT, ...(c.sb || {}) };
    if (!trackOf(n.track)) { while (!trackOf(n.track)) addTrack(kindOfType(n.type)); }
    return n;
  }
  function addClip(c) { const n = newClip(c); P.clips.push(n); selId = n.id; commit(); return n; }
  const sel = () => P.clips.find((c) => c.id === selId) || null;
  const totalDur = () => Math.max(1, ...P.clips.map((c) => c.start + c.dur));
  const mediaOf = (c) => (c.mediaId ? media.get(c.mediaId) : null);
  const maxDurOf = (c) => { const m = mediaOf(c); return timeBased(c) && m ? Math.max(1 / P.fps, (m.dur - c.trimIn) / c.speed) : 36000; };
  const frame = () => 1 / P.fps;

  function splitAt(c, at) {
    if (at <= c.start + 1e-3 || at >= c.start + c.dur - 1e-3) return null;
    const left = at - c.start;
    const b = JSON.parse(JSON.stringify(c));
    b.id = 'c' + Date.now().toString(36) + (seq++); b.name = c.name + ' (2)';
    b.start = at; b.dur = c.dur - left; b.trimIn = c.trimIn + left * c.speed; b.fadeIn = 0;
    // 키프레임도 나눈다: 뒤 클립은 시간을 당긴다
    for (const pr of Object.keys(b.anim)) { b.anim[pr] = b.anim[pr].map((k) => ({ ...k, t: +(k.t - left).toFixed(4) })); if (b.anim[pr].every((k) => k.t < 0)) { b.tf[pr] = valueAt(c, pr, left); delete b.anim[pr]; } }
    b.duck = (b.duck || []).map((k) => ({ ...k, t: +(k.t - left).toFixed(3) }));
    c.dur = left; c.fadeOut = 0;
    P.clips.splice(P.clips.indexOf(c) + 1, 0, b);
    return b;
  }
  function split() {
    const c = sel();
    if (!c) { toast('먼저 클립을 고르세요'); return; }
    const b = splitAt(c, t);
    if (!b) { toast('재생 위치(빨간 선)를 클립 가운데에 두고 나누세요'); return; }
    selId = b.id; commit(); toast('나눴습니다');
  }
  function duplicate() {
    const c = sel(); if (!c) { toast('먼저 클립을 고르세요'); return; }
    const b = JSON.parse(JSON.stringify(c)); b.id = 'c' + Date.now().toString(36) + (seq++); b.name = c.name + ' 복사'; b.start = trackEnd(c.track);
    P.clips.push(b); selId = b.id; commit();
  }
  function shiftAfter(track, from, delta, except) {
    for (const o of P.clips) if (o !== except && o.track === track && o.start >= from - 1e-4) o.start = Math.max(0, +(o.start + delta).toFixed(4));
  }
  function remove(ripple = false) {
    const c = sel(); if (!c) return;
    P.clips.splice(P.clips.indexOf(c), 1); selId = null;
    if (ripple) shiftAfter(c.track, c.start + c.dur, -c.dur);
    commit();
    if (ripple) toast('리플 삭제: 뒤 클립을 당겨 빈틈을 메웠습니다');
  }
  function rippleTrim(side) { // Q / W
    const c = sel(); if (!c) { toast('먼저 클립을 고르세요'); return; }
    if (t <= c.start + 1e-3 || t >= c.start + c.dur - 1e-3) { toast('재생 위치를 클립 안에 두세요'); return; }
    const oldEnd = c.start + c.dur;
    if (side === 'in') { const d = t - c.start; if (timeBased(c)) c.trimIn += d * c.speed; c.dur -= d; shiftAnim(c, -d); shiftAfter(c.track, oldEnd, -d, c); t = c.start; }
    else { const d = oldEnd - t; c.dur -= d; shiftAfter(c.track, oldEnd, -d, c); }
    commit();
  }
  function shiftAnim(c, d) { for (const pr of Object.keys(c.anim)) c.anim[pr].forEach((k) => { k.t = +(k.t + d).toFixed(4); }); (c.duck || []).forEach((k) => { k.t = +(k.t + d).toFixed(3); }); }
  function moveTrack(d) {
    const c = sel(); if (!c) return;
    const kind = kindOfType(c.type);
    let n = tnum(c.track) + (kind === 'v' ? d : -d);
    if (n < 1) return;
    const id = (kind === 'v' ? 'V' : 'A') + n;
    if (!trackOf(id)) addTrack(kind);
    c.track = id; commit();
  }
  function nudge(d) { const c = sel(); if (!c) return; c.start = Math.max(0, +(c.start + d).toFixed(4)); commit(); }

  // ---------- 변환 ----------
  function transformAt(c, local) {
    const tr = {}; for (const k of Object.keys(BASE)) tr[k] = valueAt(c, k, local);
    if (c.wiggle > 0) {
      const n = (s) => Math.sin(local * 7.1 + s) * 0.6 + Math.sin(local * 13.3 + s * 2) * 0.4;
      tr.x += n(1) * c.wiggle; tr.y += n(5) * c.wiggle; tr.r += n(9) * c.wiggle * 0.1;
    }
    let o = tr.o;
    if (c.fadeIn > 0 && local < c.fadeIn) o *= local / c.fadeIn;
    if (c.fadeOut > 0 && local > c.dur - c.fadeOut) o *= Math.max(0, (c.dur - local) / c.fadeOut);
    tr.o = clamp(o, 0, 1);
    return tr;
  }
  function fxString(fx) {
    const parts = [];
    if (fx.hue) parts.push(`hue-rotate(${fx.hue}deg)`);
    if (fx.blur) parts.push(`blur(${fx.blur}px)`);
    if (fx.grayscale) parts.push(`grayscale(${fx.grayscale}%)`);
    if (fx.sepia) parts.push(`sepia(${fx.sepia}%)`);
    return parts.join(' ') || 'none';
  }

  // ---------- 그리기 ----------
  const layers = [document.createElement('canvas'), document.createElement('canvas')];
  const layerCtx = (i) => { const c = layers[i]; if (c.width !== P.w || c.height !== P.h) { c.width = P.w; c.height = P.h; } const x = c.getContext('2d', { willReadFrequently: true }); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.filter = 'none'; x.clearRect(0, 0, P.w, P.h); return x; };
  function drawText(x, c, local) {
    const lines = (c.typewriter ? c.text.slice(0, Math.ceil(c.text.length * Math.min(1, local / Math.max(0.3, c.dur * 0.5)))) : c.text).split('\n');
    x.font = `${c.bold ? 'bold ' : ''}${c.size}px ${c.font}`;
    x.textBaseline = 'middle'; x.textAlign = c.align;
    const lh = c.size * 1.25, hTot = lines.length * lh;
    const wMax = Math.max(1, ...lines.map((l) => x.measureText(l).width));
    const ax = c.align === 'left' ? -wMax / 2 : c.align === 'right' ? wMax / 2 : 0;
    if (c.boxA > 0) { x.save(); x.globalAlpha *= c.boxA; x.fillStyle = c.box; x.fillRect(-wMax / 2 - c.size * 0.4, -hTot / 2 - c.size * 0.2, wMax + c.size * 0.8, hTot + c.size * 0.4); x.restore(); }
    lines.forEach((l, i) => {
      const y = -hTot / 2 + lh * (i + 0.5);
      if (c.strokeW > 0) { x.lineWidth = c.strokeW; x.strokeStyle = c.stroke; x.lineJoin = 'round'; x.strokeText(l, ax, y); }
      x.fillStyle = c.color; x.fillText(l, ax, y);
    });
  }
  function srcOf(c, frames) {
    if (c.type !== 'video' && c.type !== 'image') return true;
    if (frames && frames.has(c.id)) return frames.get(c.id);
    const m = mediaOf(c);
    if (!m || !m.el) return null;
    if (c.type === 'video' && m.el.readyState < 2) return null;
    return m.el;
  }
  // ---------- 트래킹 좌표 ----------
  const srcTime = (c, local) => c.trimIn + local * c.speed;
  function frameTime(c, local) { // 화면에 실제로 보이는 원본 프레임의 가운데 시각(추적점이 보이는 그림과 딱 맞게)
    const m = mediaOf(c); const fs = c.srcFps || (m && m.fps) || 30;
    return (Math.floor(srcTime(c, local) * fs + 1e-6) + 0.5) / fs;
  }
  function dispSize(c) { // 클립 안쪽 좌표계에서 원본 영상이 차지하는 크기(화면에 맞춤)
    const m = mediaOf(c); const sw = (m && m.w) || P.w, sh = (m && m.h) || P.h; const k = Math.min(P.w / sw, P.h / sh);
    return { dw: sw * k, dh: sh * k };
  }
  function trackerLocal(c, k, local) {
    const tk = c.trackers && c.trackers[k]; if (!tk || !tk.pts.length) return null;
    const p = pointAt(tk.pts, frameTime(c, local)); const { dw, dh } = dispSize(c);
    return { x: (p.u - 0.5) * dw, y: (p.v - 0.5) * dh };
  }
  const stabZoomCache = new Map();
  function stabFor(c, local) {
    if (!c.stab || !c.stab.on || !c.trackers[0] || !c.trackers[0].pts.length) return null;
    const A = c.trackers[0].pts, B = c.stab.rot && c.trackers[1] && c.trackers[1].pts.length ? c.trackers[1].pts : null;
    const { dw, dh } = dispSize(c);
    const L = (pts, ts) => { const p = pointAt(pts, ts); return { x: (p.u - 0.5) * dw, y: (p.v - 0.5) * dh }; };
    const ref = A[0][0], ts = frameTime(c, local);
    const st = stabilizeAt(L(A, ref), L(A, ts), B ? L(B, ref) : null, B ? L(B, ts) : null);
    let zoom = c.stab.zoom;
    if (!zoom) {
      const key = `${c.id}:${A.length}:${B ? B.length : 0}:${A[A.length - 1][0]}`;
      if (!stabZoomCache.has(key)) stabZoomCache.set(key, autoZoom(A.map((p) => stabilizeAt(L(A, ref), L(A, p[0]), B ? L(B, ref) : null, B ? L(B, p[0]) : null)), dw, dh));
      zoom = stabZoomCache.get(key);
    }
    return { ...st, zoom };
  }
  /** 클립 안쪽 좌표 → 화면 좌표 행렬. flat = 3D 레이어용(위치·회전·크기 없이 가운데) */
  function clipMatrix(c, local, tr, flat = false) {
    let M = new DOMMatrix();
    if (!flat) M = M.translate(P.w / 2 + tr.x, P.h / 2 + tr.y).rotate(tr.r).scale(tr.s, tr.s);
    else M = M.translate(P.w / 2, P.h / 2);
    const st = stabFor(c, local);
    if (st) M = M.scale(st.zoom, st.zoom).translate(st.ax, st.ay).rotate((st.rot * 180) / Math.PI).translate(-st.nx, -st.ny);
    return M;
  }
  /** 다른 클립의 추적점을 따라가기: 시각 T 에서 그 점의 화면 위치 - 화면 가운데 */
  function followOffset(c, T) {
    if (!c.follow) return null;
    const s = P.clips.find((x) => x.id === c.follow.clip); if (!s) return null;
    const local = clamp(T - s.start, 0, s.dur);
    const p = trackerLocal(s, c.follow.k || 0, local); if (!p) return null;
    const M = clipMatrix(s, local, transformAt(s, local));
    const q = M.transformPoint(new DOMPoint(p.x, p.y));
    return { x: q.x - P.w / 2, y: q.y - P.h / 2 };
  }
  function trackerScreen(c, k, local) {
    const p = trackerLocal(c, k, local); if (!p) return null;
    const q = clipMatrix(c, local, transformAt(c, local)).transformPoint(new DOMPoint(p.x, p.y));
    return { x: q.x, y: q.y };
  }
  function applyTrkFx(x, c, local) {
    const f = c.trkFx; if (!f || f.kind === 'none') return;
    const q = trackerScreen(c, f.k || 0, local); if (!q) return;
    const x0 = q.x - f.w / 2, y0 = q.y - f.h / 2;
    x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.filter = 'none';
    if (f.kind === 'mosaic') {
      const xa = Math.max(0, Math.floor(x0)), ya = Math.max(0, Math.floor(y0)), w = Math.min(P.w, Math.ceil(x0 + f.w)) - xa, h = Math.min(P.h, Math.ceil(y0 + f.h)) - ya;
      if (w > 0 && h > 0) { const img = x.getImageData(xa, ya, w, h); pixelate(img, 0, 0, w, h, f.amt); x.putImageData(img, xa, ya); }
    } else if (f.kind === 'blur') {
      x.beginPath(); x.rect(x0, y0, f.w, f.h); x.clip(); x.filter = `blur(${f.amt}px)`; x.drawImage(x.canvas, 0, 0);
    } else if (f.kind === 'bar') { x.fillStyle = '#000'; x.fillRect(x0, y0, f.w, f.h); }
    x.restore();
  }
  function drawClip(x, c, local, src, comp, flat = false) {
    const tr = transformAt(c, local);
    if (!flat) { const fo = c.type !== 'particles' && followOffset(c, c.start + local); if (fo) { tr.x += fo.x; tr.y += fo.y; } }
    if (tr.o <= 0 || !src) return;
    x.save();
    x.globalAlpha = flat ? 1 : tr.o;
    x.globalCompositeOperation = comp;
    x.filter = fxString(c.fx);
    const M = clipMatrix(c, local, tr, flat);
    x.transform(M.a, M.b, M.c, M.d, M.e, M.f);
    if (c.type === 'video' || c.type === 'image') {
      const sw = src.videoWidth || src.naturalWidth || src.width || P.w, sh = src.videoHeight || src.naturalHeight || src.height || P.h;
      const k = Math.min(P.w / sw, P.h / sh); // 화면에 맞춤(잘림 없음)
      x.drawImage(src, (-sw * k) / 2, (-sh * k) / 2, sw * k, sh * k);
    } else if (c.type === 'text') drawText(x, c, local);
    else if (c.type === 'color') { x.fillStyle = c.fill; x.fillRect(-P.w / 2, -P.h / 2, P.w, P.h); }
    else if (c.type === 'particles') {
      const em = c.follow ? (bl) => followOffset(c, c.start + bl) : null;
      lastParticleCount = drawParticles(x, c.pt, local, P.w, P.h, em);
    } else if (c.type === 'saber') drawSaber(x, c.sb, local);
    x.restore();
  }
  let lastParticleCount = 0;
  const activeOn = (track, time) => onTrack(track).filter((c) => time >= c.start && time < c.start + c.dur);
  const trackAbove = (id) => 'V' + (tnum(id) + 1);
  const trackBelow = (id) => 'V' + (tnum(id) - 1);
  const hasMatte = (c) => c.matte && c.matte !== 'none';
  // 트랙 매트: 바로 위 트랙의 클립이 모양(또는 밝기)을 빌려준다. 빌려준 클립은 화면에 따로 그리지 않는다(애프터 이펙트와 같음)
  const matteSourceFor = (c, time) => { const a = activeOn(trackAbove(c.track), time); return a[a.length - 1] || null; };
  const isMatteSource = (c, time) => tnum(c.track) > 1 && activeOn(trackBelow(c.track), time).some(hasMatte);
  function renderLayer(i, c, time, frames) {
    const x = layerCtx(i);
    drawClip(x, c, time - c.start, srcOf(c, frames), 'source-over');
    if (!lumetriNeutral(c.lum)) {
      const img = x.getImageData(0, 0, P.w, P.h);
      const lut = c.lum.lutId ? media.get(c.lum.lutId)?.lut : null;
      gradePixels(img.data, c.lum, lut);
      x.putImageData(img, 0, 0);
    }
    return x;
  }
  const comp3d = new Comp3D();
  let warned3d = false;
  function render3D(group, time, frames) {
    const layersIn = [];
    group.forEach((c, i) => {
      const local = time - c.start;
      const tr = transformAt(c, local);
      const fo = followOffset(c, time); if (fo) { tr.x += fo.x; tr.y += fo.y; }
      const cv = comp3d.layerCanvas(i, P.w, P.h);
      const x = cv.getContext('2d', { willReadFrequently: true });
      x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.filter = 'none'; x.clearRect(0, 0, P.w, P.h);
      drawClip(x, c, local, srcOf(c, frames), 'source-over', true);
      if (!lumetriNeutral(c.lum)) { const img = x.getImageData(0, 0, P.w, P.h); gradePixels(img.data, c.lum, c.lum.lutId ? media.get(c.lum.lutId)?.lut : null); x.putImageData(img, 0, 0); }
      layersIn.push({ i, x: tr.x, y: tr.y, z: tr.z, rx: tr.rx, ry: tr.ry, r: tr.r, s: tr.s, o: tr.o });
    });
    const cams = vTracks().flatMap((tr) => (tr.hide ? [] : activeOn(tr.id, time).filter((c) => c.type === 'camera')));
    const camC = cams[cams.length - 1];
    const cam = camC ? transformAt(camC, time - camC.start) : null;
    const lights = vTracks().flatMap((tr) => (tr.hide ? [] : activeOn(tr.id, time).filter((c) => c.type === 'light'))).map((L) => { const v = transformAt(L, time - L.start); return { x: v.x, y: v.y, z: v.z, color: L.fill, intensity: (L.lightI ?? 1) * v.o, amb: L.amb ?? 0.3 }; });
    const out = comp3d.render(P.w, P.h, layersIn, cam, lights, lights.length ? Math.max(...lights.map((l) => l.amb)) : 1);
    if (!out) { // WebGL 이 없으면 2D 로 대신 그림
      if (!warned3d) { warned3d = true; toast('이 기기는 WebGL 이 없어 3D 레이어를 평면으로 그립니다', 4000); }
      group.forEach((c) => drawClip(ctx, c, time - c.start, srcOf(c, frames), c.blend || 'source-over'));
      return;
    }
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1; ctx.filter = 'none'; ctx.drawImage(out, 0, 0); ctx.restore();
    last3d = { layers: layersIn.length, cam: !!camC, lights: lights.length };
  }
  let last3d = null;
  const nonVisual = (c) => c.type === 'camera' || c.type === 'light';
  // 추적점 표시(편집 화면에만 — 내보내기·스코프에는 안 들어감)
  function drawTrackOverlay(time) {
    const c = sel(); if (!c || c.type !== 'video' || !c.trackers.length) return;
    if (time < c.start || time >= c.start + c.dur) return;
    const local = time - c.start;
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.filter = 'none';
    c.trackers.forEach((tk, k) => {
      const col = k ? '#ff3df0' : '#29f0ff';
      const M = clipMatrix(c, local, transformAt(c, local)); const { dw, dh } = dispSize(c);
      ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.beginPath();
      const ts = srcTime(c, local);
      tk.pts.filter((p) => Math.abs(p[0] - ts) < 2).forEach((p, i) => { const q = M.transformPoint(new DOMPoint((p[1] - 0.5) * dw, (p[2] - 0.5) * dh)); if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); });
      ctx.stroke();
      const q = trackerScreen(c, k, local); if (!q) return;
      ctx.beginPath(); ctx.arc(q.x, q.y, 14, 0, 6.283); ctx.moveTo(q.x - 22, q.y); ctx.lineTo(q.x + 22, q.y); ctx.moveTo(q.x, q.y - 22); ctx.lineTo(q.x, q.y + 22); ctx.stroke();
      ctx.fillStyle = col; ctx.font = 'bold 16px sans-serif'; ctx.fillText(tk.name || `추적점 ${k + 1}`, q.x + 18, q.y - 16);
    });
    ctx.restore();
  }
  function draw(time = t, opts = {}) {
    const frames = opts.frames || null;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1; ctx.filter = 'none';
    ctx.fillStyle = P.bg; ctx.fillRect(0, 0, P.w, P.h);
    ctx.restore();
    let group = [];
    const flush = () => { if (group.length) { render3D(group, time, frames); group = []; } };
    for (const tr of vTracks()) {
      if (tr.hide) continue;
      for (const c of activeOn(tr.id, time)) {
        if (nonVisual(c) || isMatteSource(c, time)) continue;
        if (c.l3d) { group.push(c); continue; } // 이어진 3D 레이어끼리 한 공간에서 함께 그림
        flush();
        const needLayer = !lumetriNeutral(c.lum) || hasMatte(c);
        if (!needLayer) { drawClip(ctx, c, time - c.start, srcOf(c, frames), c.blend || 'source-over'); applyTrkFx(ctx, c, time - c.start); continue; }
        const L = renderLayer(0, c, time, frames);
        if (hasMatte(c)) {
          const ms = matteSourceFor(c, time);
          const M = ms ? renderLayer(1, ms, time, frames) : layerCtx(1);
          if (c.matte === 'luma' || c.matte === 'lumaInv') { const img = M.getImageData(0, 0, P.w, P.h); lumaToAlpha(img.data, c.matte === 'lumaInv'); M.putImageData(img, 0, 0); }
          L.globalCompositeOperation = c.matte === 'alphaInv' ? 'destination-out' : 'destination-in';
          L.drawImage(layers[1], 0, 0);
          L.globalCompositeOperation = 'source-over';
        }
        applyTrkFx(L, c, time - c.start);
        ctx.save(); ctx.globalCompositeOperation = c.blend || 'source-over'; ctx.drawImage(layers[0], 0, 0); ctx.restore();
      }
    }
    flush();
    if (!opts.noScopes) updateScopes();
    if (zebra && !opts.clean) drawZebra();
    if (!opts.clean && !exporting) drawTrackOverlay(time);
    $('vTime').textContent = `${time.toFixed(2)}s / ${totalDur().toFixed(2)}s`;
    const tc = $('vTC'); if (document.activeElement !== tc) tc.value = fmtTC(time);
    const ph = $('vPlayhead'); if (ph) ph.style.left = (time * pps) + 'px';
    refreshKfInputs();
  }
  function fmtTC(s) {
    const f = Math.round(s * P.fps), fps = Math.round(P.fps);
    const ff = f % fps, tot = Math.floor(f / fps), ss = tot % 60, mm = Math.floor(tot / 60) % 60, hh = Math.floor(tot / 3600);
    const p = (n) => String(n).padStart(2, '0');
    return `${p(hh)}:${p(mm)}:${p(ss)}:${p(ff)}`;
  }
  function parseTC(s) {
    s = String(s).trim();
    let m;
    if (/^\d+(\.\d+)?$/.test(s)) return +s;
    if ((m = s.match(/^(\d+):(\d+):(\d+)[:;](\d+)$/))) return +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / P.fps;
    if ((m = s.match(/^(\d+):(\d+):(\d+(?:\.\d+)?)$/))) return +m[1] * 3600 + +m[2] * 60 + +m[3];
    if ((m = s.match(/^(\d+):(\d+(?:\.\d+)?)$/))) return +m[1] * 60 + +m[2];
    return NaN;
  }
  function drawZebra() { // 100 IRE 가까이(밝기 98% 이상) 닿은 곳에 빗금
    const img = ctx.getImageData(0, 0, P.w, P.h), d = img.data;
    for (let y = 0; y < P.h; y++) for (let x = 0; x < P.w; x++) {
      const i = (y * P.w + x) * 4;
      if (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2] >= 250 && ((x + y) >> 3) % 2 === 0) { d[i] = 255; d[i + 1] = 0; d[i + 2] = 200; }
    }
    ctx.putImageData(img, 0, 0);
  }

  // ---------- Lumetri 스코프 ----------
  const scSmall = document.createElement('canvas'); scSmall.width = 240; scSmall.height = 135;
  let scopeTimer = 0;
  function updateScopes(force = false) {
    const sec = document.querySelector('[data-sec="video.scopes"]');
    if (!force && (!sec || !sec.open || currentTab() !== 'video')) return;
    const now = performance.now();
    if (!force && playing && now - scopeTimer < 250) return;
    scopeTimer = now;
    scSmall.height = Math.max(40, Math.round(240 * (P.h / P.w)));
    const sx = scSmall.getContext('2d', { willReadFrequently: true });
    sx.drawImage(canvas, 0, 0, scSmall.width, scSmall.height);
    const img = sx.getImageData(0, 0, scSmall.width, scSmall.height);
    drawWave($('scWave'), img, $('scKind').value);
    drawVector($('scVec'), img);
    const a = analyze(img);
    lastScopes = { ...a, hist: undefined };
    const ire = (y) => Math.round((y / 255) * 100);
    $('scInfo').textContent = `밝기 ${ire(a.lumaMin)}~${ire(a.lumaMax)} IRE · 100 IRE 닿음 ${a.clipHiPct}% · 0 IRE ${a.clipLoPct}% · 75% 색 막대 밖 ${a.over75Pct}% · 평균 색 각도 ${a.hueAngle}° (피부색 선 ${SKIN_ANGLE}°)`;
  }
  $('scKind').addEventListener('change', () => updateScopes(true));
  document.querySelector('[data-sec="video.scopes"]').addEventListener('toggle', () => updateScopes());

  // ---------- 정확한 프레임 준비 (멈춤 화면·내보내기) ----------
  function seekEl(el, time) {
    return new Promise((res) => {
      if (Math.abs(el.currentTime - time) < 1e-4 && el.readyState >= 2) { res(); return; }
      let done = false;
      const fin = () => { if (done) return; done = true; el.removeEventListener('seeked', fin); res(); };
      el.addEventListener('seeked', fin);
      setTimeout(fin, 10000); // 큐(색인) 없는 WebM 은 되감기가 느릴 수 있다
      el.currentTime = time;
    });
  }
  const grabCache = new Map();
  function cacheSet(k, v) { grabCache.set(k, v); if (grabCache.size > 12) grabCache.delete(grabCache.keys().next().value); }
  async function grab(m, time) {
    const tt = clamp(time, 0, Math.max(0, m.dur - 0.001));
    const key = m.id + '@' + tt.toFixed(4);
    if (grabCache.has(key)) return grabCache.get(key);
    await seekEl(m.el, tt);
    const s = Math.min(1, 1280 / Math.max(1, m.w));
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(m.w * s)); c.height = Math.max(1, Math.round(m.h * s));
    c.getContext('2d').drawImage(m.el, 0, 0, c.width, c.height);
    cacheSet(key, c);
    return c;
  }
  async function prepare(time) {
    const frames = new Map();
    const list = P.clips.filter((c) => c.type === 'video' && time >= c.start && time < c.start + c.dur);
    for (const c of list) {
      const m = mediaOf(c); if (!m || !m.el) continue;
      const ts = c.trimIn + (time - c.start) * c.speed;
      const fs = c.srcFps || m.fps || 30;
      if (c.interp === 'sample' || c.speed >= 1) { frames.set(c.id, await grab(m, Math.floor(ts * fs + 1e-6) / fs + 0.5 / fs)); continue; }
      const fa = Math.floor(ts * fs + 1e-6), alpha = ts * fs - fa;
      const A = await grab(m, fa / fs + 0.5 / fs);
      if (alpha < 0.02 || (fa + 1) / fs >= m.dur) { frames.set(c.id, A); continue; }
      const key = `${c.id}:${c.interp}:${ts.toFixed(4)}`;
      if (grabCache.has(key)) { frames.set(c.id, grabCache.get(key)); continue; }
      const B = await grab(m, (fa + 1) / fs + 0.5 / fs);
      const ia = A.getContext('2d').getImageData(0, 0, A.width, A.height), ib = B.getContext('2d').getImageData(0, 0, B.width, B.height);
      const out = interpolate(ia, ib, alpha, c.interp);
      const oc = document.createElement('canvas'); oc.width = A.width; oc.height = A.height; oc.getContext('2d').putImageData(out, 0, 0);
      cacheSet(key, oc);
      frames.set(c.id, oc);
    }
    return frames;
  }
  let seekToken = 0;
  async function seek(nt) {
    t = clamp(nt, 0, totalDur());
    const my = ++seekToken;
    draw(t, { frames: lastPrepared }); // 우선 바로 보이게
    if (playing) return;
    const fr = await prepare(t);
    if (my !== seekToken || playing) return;
    lastPrepared = fr;
    draw(t, { frames: fr });
  }
  const redraw = () => { if (!playing) draw(t, { frames: lastPrepared }); };

  // ---------- 소리 ----------
  let ac = null, recDest = null;
  const srcNodes = new Map();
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
  const fadeVol = (c, local) => { let v = 1; if (c.fadeIn > 0 && local < c.fadeIn) v *= local / c.fadeIn; if (c.fadeOut > 0 && local > c.dur - c.fadeOut) v *= Math.max(0, (c.dur - local) / c.fadeOut); return v; };
  const clipGain = (c, local) => (c.muted || trackOf(c.track)?.mute ? 0 : c.volume * fadeVol(c, local) * duckGain(c.duck, local));

  // ---------- 재생 ----------
  function syncMedia(running) {
    for (const c of P.clips) {
      if (!timeBased(c)) continue;
      const m = mediaOf(c); if (!m || !m.el) continue;
      const inside = t >= c.start && t < c.start + c.dur;
      const owner = P.clips.find((o) => o.mediaId === c.mediaId && t >= o.start && t < o.start + o.dur);
      if (owner && owner !== c) continue;
      if (inside && running) {
        const node = audioFor(m);
        const vol = clipGain(c, t - c.start);
        if (node) node.gain.gain.value = vol; else m.el.volume = Math.min(1, vol);
        m.el.playbackRate = clamp(c.speed, 0.0625, 16);
        const target = c.trimIn + (t - c.start) * c.speed;
        if (Math.abs(m.el.currentTime - target) > 0.3) m.el.currentTime = target;
        if (m.el.paused) m.el.play().catch(() => {});
      } else if (!m.el.paused) m.el.pause();
    }
  }
  function loop() {
    t = playFrom + (performance.now() - playStart) / 1000;
    const end = exporting ? exporting.end : totalDur();
    if (t >= end) { t = end; stop(); if (exporting && exporting.finish) exporting.finish(); return; }
    syncMedia(true);
    draw(t);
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
    if (!playing) return;
    playing = false; cancelAnimationFrame(raf);
    for (const m of media.values()) if (m.el && m.el.pause) m.el.pause();
    $('vPlay').textContent = '▶ 재생';
    seek(t);
  }

  // ---------- 내보내기 ----------
  function pickMime(pref) {
    const list = pref === 'mp4' ? ['video/mp4;codecs=avc1,mp4a', 'video/mp4'] : ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
    return list.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || null;
  }
  async function pickCodec(w, h, bitrate) {
    if (!window.VideoEncoder) return null;
    for (const [codec, mk] of [['vp09.00.10.08', 'V_VP9'], ['vp8', 'V_VP8']]) {
      const cfg = { codec, width: w, height: h, bitrate, framerate: P.fps };
      try { const r = await VideoEncoder.isConfigSupported(cfg); if (r.supported) return { cfg, mk }; } catch {}
    }
    return null;
  }
  async function exportVideo() {
    if (exporting) { exporting.cancel = true; return; }
    if (!P.clips.length) { toast('먼저 클립을 넣으세요'); return; }
    const accurateOK = !!window.VideoEncoder;
    const mp4 = !!pickMime('mp4');
    const c = sel();
    const v = await dialog({
      title: '🎬 영상 내보내기', okText: '내보내기 시작',
      fields: [
        { id: 'how', label: '방식', type: 'select', options: [...(accurateOK ? [['accurate', '프레임 정확 (권장) — 보간·색 보정 그대로, WebM']] : []), ['realtime', '실시간 녹화 — 영상 길이만큼 걸림' + (mp4 ? ', MP4 가능' : '')]], value: accurateOK ? 'accurate' : 'realtime' },
        { id: 'fmt', label: '형식(실시간 녹화)', type: 'select', options: [['webm', 'WebM'], ...(mp4 ? [['mp4', 'MP4']] : [])], value: 'webm' },
        { id: 'q', label: '화질·용량(압축)', type: 'select', options: [['1500000', '낮음 — 작은 용량 (1.5Mbps)'], ['4000000', '보통 (4Mbps)'], ['8000000', '높음 — 큰 용량 (8Mbps)']], value: '4000000' },
        { id: 'range', label: '범위', type: 'select', options: [['all', '처음부터 끝까지'], ['sel', '고른 클립 구간만']], value: 'all' },
      ],
      html: `<p class="hint">전체 ${totalDur().toFixed(1)}초 · ${P.w}×${P.h} · ${P.fps}fps. ${accurateOK ? '프레임 정확 방식은 한 장씩 그려서 묶으므로 광학 흐름·Lumetri 를 많이 쓰면 오래 걸립니다.' : '이 브라우저는 WebCodecs 가 없어 실시간 녹화만 됩니다(크롬·엣지 권장).'} 내보내는 동안 이 탭을 그대로 두세요.</p>`,
    });
    if (!v) return;
    const from = v.range === 'sel' && c ? c.start : 0;
    const end = v.range === 'sel' && c ? c.start + c.dur : totalDur();
    stop();
    const bar = $('vProgress'); bar.hidden = false; bar.value = 0;
    $('vExport').textContent = '■ 취소';
    let blob = null;
    try {
      blob = v.how === 'accurate' ? await exportAccurate(from, end, +v.q, bar) : await exportRealtime(from, end, +v.q, v.fmt, bar);
    } catch (e) { toast('내보내기 실패: ' + (e && e.message ? e.message : e), 5000); }
    bar.hidden = true; $('vExport').textContent = '⬇ 내보내기';
    const cancelled = exporting && exporting.cancel;
    exporting = null;
    seek(t);
    if (!blob) { if (cancelled) toast('내보내기를 취소했습니다'); return null; }
    const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
    download(blob, `video-${stamp()}.${ext}`);
    toast(`영상을 저장했습니다 (${fmtBytes(blob.size)})`, 3500);
    lastExport = blob;
    return blob;
  }
  async function exportAccurate(from, end, bitrate, bar) {
    exporting = { end, cancel: false, accurate: true };
    const W = P.w - (P.w % 2), H = P.h - (P.h % 2);
    const pick = await pickCodec(W, H, bitrate);
    if (!pick) throw new Error('이 브라우저가 VP9/VP8 인코딩을 지원하지 않습니다 — [실시간 녹화]를 고르세요');
    // 소리: 미리 한 번에 섞어 Opus 로
    const items = [];
    for (const c of P.clips) {
      if (!timeBased(c) || c.muted || trackOf(c.track)?.mute) continue;
      const m = mediaOf(c); if (!m) continue;
      const buf = await decodeMedia(m.id, m.blob);
      if (buf) items.push({ c, buf });
    }
    let audioCfg = null, mix = null;
    if (items.length && window.AudioEncoder) {
      const cfg = { codec: 'opus', sampleRate: 48000, numberOfChannels: 2, bitrate: 128000 };
      try { if ((await AudioEncoder.isConfigSupported(cfg)).supported) { audioCfg = cfg; mix = await renderMix(items, from, end, clipGain, 48000); } } catch {}
    }
    let opusPriv = null;
    const vchunks = [], achunks = [];
    let encErr = null;
    const venc = new VideoEncoder({ output: (ch) => vchunks.push(ch), error: (e) => { encErr = e; } });
    venc.configure({ ...pick.cfg, width: W, height: H });
    let aenc = null;
    if (audioCfg) {
      aenc = new AudioEncoder({ output: (ch, meta) => { achunks.push(ch); if (meta && meta.decoderConfig && meta.decoderConfig.description && !opusPriv) opusPriv = new Uint8Array(meta.decoderConfig.description.slice ? meta.decoderConfig.description.slice(0) : meta.decoderConfig.description); }, error: (e) => { encErr = e; } });
      aenc.configure(audioCfg);
      const n = mix.length, step = 4800;
      for (let i = 0; i < n; i += step) {
        const len = Math.min(step, n - i);
        const data = new Float32Array(len * 2);
        data.set(mix.getChannelData(0).subarray(i, i + len), 0);
        data.set(mix.getChannelData(1).subarray(i, i + len), len);
        const ad = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: len, numberOfChannels: 2, timestamp: Math.round((i / 48000) * 1e6), data });
        aenc.encode(ad); ad.close();
      }
    }
    const frames = Math.max(1, Math.round((end - from) * P.fps));
    const cv = (W === P.w && H === P.h) ? canvas : Object.assign(document.createElement('canvas'), { width: W, height: H });
    for (let i = 0; i < frames; i++) {
      if (exporting.cancel) { try { venc.close(); aenc && aenc.close(); } catch {} return null; }
      if (encErr) throw encErr;
      const time = from + i / P.fps;
      const fr = await prepare(time);
      draw(time, { frames: fr, clean: true, noScopes: true });
      if (cv !== canvas) cv.getContext('2d').drawImage(canvas, 0, 0);
      const vf = new VideoFrame(cv, { timestamp: Math.round((i * 1e6) / P.fps), duration: Math.round(1e6 / P.fps) });
      venc.encode(vf, { keyFrame: i % Math.max(1, Math.round(P.fps * 2)) === 0 });
      vf.close();
      while (venc.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 5));
      if (i % 3 === 0) { bar.value = (i / frames) * 100; t = time; await new Promise((r) => setTimeout(r, 0)); }
    }
    await venc.flush(); venc.close();
    if (aenc) { await aenc.flush(); aenc.close(); }
    if (encErr) throw encErr;
    const mux = new WebmMuxer({ video: { codec: pick.mk, width: W, height: H }, audio: aenc ? { sampleRate: 48000, channels: 2, codecPrivate: opusPriv && opusPriv.length >= 19 ? opusPriv : opusHead(2, 48000) } : null });
    vchunks.forEach((ch) => mux.addVideo(ch));
    achunks.forEach((ch) => mux.addAudio(ch));
    return mux.finish(((end - from) * 1000));
  }
  async function exportRealtime(from, end, bitrate, fmt, bar) {
    if (!window.MediaRecorder || !canvas.captureStream) throw new Error('이 브라우저는 영상 녹화를 지원하지 않습니다');
    const mime = pickMime(fmt);
    if (!mime) throw new Error('이 형식으로 녹화할 수 없습니다');
    for (const cl of P.clips) { const m = mediaOf(cl); if (m && m.el && timeBased(cl)) audioFor(m); }
    if (ac && ac.state === 'suspended') await ac.resume();
    const vs = canvas.captureStream(P.fps);
    const tracks = [...vs.getVideoTracks()];
    if (recDest) tracks.push(...recDest.stream.getAudioTracks());
    const rec = new MediaRecorder(new MediaStream(tracks), { mimeType: mime, videoBitsPerSecond: bitrate, audioBitsPerSecond: 128000 });
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const done = new Promise((res) => { rec.onstop = res; });
    t = from; draw(t);
    const tick = setInterval(() => { bar.value = Math.min(100, ((t - from) / Math.max(0.01, end - from)) * 100); if (exporting && exporting.cancel && rec.state !== 'inactive') { stop(); rec.stop(); } }, 200);
    exporting = { end, cancel: false, finish: () => { if (rec.state !== 'inactive') rec.stop(); } };
    rec.start(250);
    play();
    await done;
    clearInterval(tick);
    if (exporting.cancel) return null;
    return new Blob(chunks, { type: mime.split(';')[0] });
  }
  let lastExport = null;
  async function exportFrame() {
    draw(t, { frames: lastPrepared, clean: true, noScopes: true });
    const b = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    redraw();
    await app.gallery.add(b, { kind: 'video', w: P.w, h: P.h });
    download(b, `frame-${stamp()}.png`);
    toast('지금 장면을 사진으로 저장하고 갤러리에 담았습니다');
  }

  // ---------- 타임라인 화면 ----------
  const tl = $('vTimeline');
  function renderTimeline() {
    const dur = totalDur() + 5;
    tl.innerHTML = '';
    tl.className = 'timeline tool-' + tool;
    const inner = document.createElement('div'); inner.className = 'tlInner'; inner.style.width = (dur * pps + 110) + 'px';
    const ruler = document.createElement('div'); ruler.className = 'tlRuler';
    const step = pps >= 300 ? 0.5 : pps >= 100 ? 1 : pps >= 40 ? 2 : 5;
    for (let s = 0; s <= dur; s += step) { const m = document.createElement('span'); m.style.left = (s * pps) + 'px'; m.textContent = (step < 1 ? s.toFixed(1) : s) + 's'; ruler.appendChild(m); }
    ruler.addEventListener('pointerdown', (e) => {
      const r = ruler.getBoundingClientRect(); stop();
      const go = (ev) => seek(snapPlain((ev.clientX - r.left) / pps));
      go(e);
      const up = () => { window.removeEventListener('pointermove', go); window.removeEventListener('pointerup', up); };
      window.addEventListener('pointermove', go); window.addEventListener('pointerup', up);
    });
    const rows = document.createElement('div'); rows.className = 'tlRows';
    for (const tr of displayTracks()) {
      const row = document.createElement('div'); row.className = 'tlRow' + (tr.kind === 'a' ? ' audio' : ''); row.dataset.track = tr.id;
      const lab = document.createElement('div'); lab.className = 'tlLabel';
      const nm = document.createElement('b'); nm.textContent = tr.id; lab.appendChild(nm);
      const tg = (txt, key, title) => { const b = document.createElement('button'); b.textContent = txt; b.title = title; b.className = tr[key] ? 'on' : ''; b.addEventListener('click', () => { tr[key] = !tr[key]; commit(); }); lab.appendChild(b); };
      if (tr.kind === 'v') tg(tr.hide ? '🚫' : '👁', 'hide', '이 트랙 숨기기'); else tg(tr.mute ? '🔇' : '🔊', 'mute', '이 트랙 소리 끄기');
      tg(tr.lock ? '🔒' : '🔓', 'lock', '이 트랙 잠그기(편집 막기)');
      const track = document.createElement('div'); track.className = 'tlTrack';
      for (const c of onTrack(tr.id)) track.appendChild(clipBar(c, tr));
      row.append(lab, track);
      rows.appendChild(row);
    }
    const ph = document.createElement('div'); ph.id = 'vPlayhead'; ph.className = 'tlPlayhead'; ph.style.left = (t * pps) + 'px';
    const area = document.createElement('div'); area.className = 'tlArea';
    area.append(ruler, rows, ph);
    inner.appendChild(area);
    tl.appendChild(inner);
    if (!P.clips.length) { const e = document.createElement('p'); e.className = 'hint'; e.style.padding = '6px 10px'; e.textContent = '왼쪽 [＋]로 영상·사진·음악을 여러 개 한꺼번에 넣거나, 여기로 끌어 놓으세요.'; rows.appendChild(e); }
    $('vHint').textContent = TOOLS[tool];
  }
  function clipBar(c, tr) {
    const bar = document.createElement('div');
    bar.className = 'tlClip t-' + c.type + (c.id === selId ? ' on' : '') + (hasMatte(c) ? ' matte' : '');
    bar.dataset.id = c.id;
    bar.style.left = (c.start * pps) + 'px'; bar.style.width = Math.max(6, c.dur * pps) + 'px';
    const label = c.type === 'text' ? (c.text || '글자').split('\n')[0] : c.name;
    bar.textContent = (['particles', 'saber', 'camera', 'light'].includes(c.type) || c.l3d ? TYPE_ICON[c.type] + ' ' : '') + label;
    const info = [];
    if (c.speed !== 1) info.push(`${+c.speed.toFixed(2)}×${c.interp === 'flow' ? ' 광학흐름' : c.interp === 'blend' ? ' 혼합' : ''}`);
    if (c.role) info.push(c.role === 'dialogue' ? '🗣 대사' : '🎵 음악');
    if (hasMatte(c)) info.push('◩ 매트');
    if (!lumetriNeutral(c.lum)) info.push('🎨');
    if (Object.keys(c.anim).length) info.push('◆');
    if (c.l3d) info.push('🧊 3D');
    if (c.trackers && c.trackers.some((tk) => tk.pts.length)) info.push('📍');
    if (c.stab && c.stab.on) info.push('보정');
    if (c.follow) info.push('🔗');
    if (info.length) { const sp = document.createElement('span'); sp.className = 'sp'; sp.textContent = info.join(' · '); bar.appendChild(sp); }
    if (c.duck && c.duck.length) { // 더킹 볼륨 선
      const NS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', `0 0 ${Math.max(1, c.dur)} 1`); svg.setAttribute('preserveAspectRatio', 'none');
      const pl = document.createElementNS(NS, 'polyline');
      const pts = [[0, duckGain(c.duck, 0)], ...c.duck.filter((k) => k.t >= 0 && k.t <= c.dur).map((k) => [k.t, k.g]), [c.dur, duckGain(c.duck, c.dur)]];
      pl.setAttribute('points', pts.map(([x, g]) => `${x},${(1 - g) * 0.8 + 0.1}`).join(' '));
      pl.setAttribute('fill', 'none'); pl.setAttribute('stroke', '#ffe066'); pl.setAttribute('stroke-width', '0.06'); pl.setAttribute('vector-effect', 'non-scaling-stroke');
      pl.style.strokeWidth = '1.5px';
      svg.appendChild(pl); bar.appendChild(svg);
    }
    const hl = document.createElement('i'); hl.className = 'h l'; const hr = document.createElement('i'); hr.className = 'h r';
    bar.append(hl, hr);
    bar.addEventListener('pointerdown', (e) => {
      if (tr.lock) { toast(`${tr.id} 트랙이 잠겨 있습니다 (🔒)`); return; }
      startDrag(e, c, e.target === hl ? 'l' : e.target === hr ? 'r' : 'body');
    });
    return bar;
  }
  function snapUnit(v) {
    const u = $('vSnap').value;
    if (u === 'off') return v;
    const q = u === 'frame' ? frame() : +u;
    return Math.round(v / q) * q;
  }
  const snapPlain = (v) => Math.max(0, $('vSnap').value === 'off' ? v : Math.round(v * P.fps) / P.fps);
  function snapper(except) {
    const s = [0, t];
    for (const c of P.clips) if (c !== except) s.push(c.start, c.start + c.dur);
    return (v) => { for (const x of s) if (Math.abs(x - v) * pps < 7) return x; return snapUnit(v); };
  }
  function startDrag(e, c, part) {
    e.preventDefault(); e.stopPropagation();
    selId = c.id;
    stop();
    const r0 = tl.querySelector('.tlRows').getBoundingClientRect();
    const x0 = e.clientX;
    const clickT = c.start + (e.clientX - e.currentTarget.getBoundingClientRect().left) / pps;
    if (tool === 'razor') {
      const at = snapper(c)(clickT);
      const b = splitAt(c, at);
      if (b) { selId = b.id; commit(); toast(`${at.toFixed(2)}초에서 나눴습니다`); } else { renderTimeline(); renderProps(); }
      return;
    }
    const snap = snapper(c);
    const s0 = c.start, d0 = c.dur, tr0 = c.trimIn, track0 = c.track;
    const m = mediaOf(c);
    const srcLen = timeBased(c) && m ? m.dur : Infinity;
    const minD = frame();
    // 롤링: 붙어 있는 이웃 찾기
    let nb = null, nbS = 0, nbD = 0, nbT = 0;
    if (tool === 'rolling' && part !== 'body') {
      nb = part === 'r' ? onTrack(c.track).find((o) => o !== c && Math.abs(o.start - (s0 + d0)) < 0.02) : onTrack(c.track).find((o) => o !== c && Math.abs(o.start + o.dur - s0) < 0.02);
      if (nb) { nbS = nb.start; nbD = nb.dur; nbT = nb.trimIn; } else toast('붙어 있는 옆 클립이 없어 일반 자르기로 동작합니다');
    }
    const after0 = P.clips.filter((o) => o !== c && o.track === c.track && o.start >= s0 + d0 - 1e-4).map((o) => [o, o.start]);
    const hint = (s) => { $('vHint').textContent = s; };
    const mv = (ev) => {
      const dt = (ev.clientX - x0) / pps;
      if (part === 'body' && tool === 'slip') {
        if (!timeBased(c)) { hint('Slip 은 영상·음악 클립에만 쓸 수 있습니다'); return; }
        c.trimIn = clamp(tr0 - snapUnit(dt) * c.speed, 0, Math.max(0, srcLen - c.dur * c.speed));
        hint(`Slip: 원본 ${c.trimIn.toFixed(2)}초 ~ ${(c.trimIn + c.dur * c.speed).toFixed(2)}초가 보입니다`);
      } else if (part === 'body') {
        let ns = Math.max(0, s0 + dt);
        const a = snap(ns), b = snap(ns + d0) - d0;
        ns = Math.abs(a - ns) <= Math.abs(b - ns) ? a : b;
        c.start = Math.max(0, +ns.toFixed(4));
        // 위아래로 끌면 같은 종류 트랙으로 옮김
        const rowEl = document.elementsFromPoint(ev.clientX, ev.clientY).find((x) => x.classList && x.classList.contains('tlRow'));
        if (rowEl && trackOf(rowEl.dataset.track)?.kind === kindOfType(c.type) && !trackOf(rowEl.dataset.track).lock) c.track = rowEl.dataset.track;
        hint(`시작 ${c.start.toFixed(2)}초 · ${c.track}`);
      } else if (nb) { // 롤링
        let d = snap((part === 'r' ? s0 + d0 : s0) + dt) - (part === 'r' ? s0 + d0 : s0);
        const L = part === 'r' ? c : nb, R = part === 'r' ? nb : c;
        const L0d = part === 'r' ? d0 : nbD, R0s = part === 'r' ? nbS : s0, R0d = part === 'r' ? nbD : d0, R0t = part === 'r' ? nbT : tr0;
        const Lm = mediaOf(L), lMax = timeBased(L) && Lm ? (Lm.dur - L.trimIn) / L.speed : Infinity;
        d = clamp(d, -(L0d - minD), Math.min(R0d - minD, lMax - L0d));
        if (timeBased(R)) d = Math.max(d, -R0t / R.speed);
        L.dur = L0d + d; R.start = R0s + d; R.dur = R0d - d; if (timeBased(R)) R.trimIn = R0t + d * R.speed;
        hint(`롤링: 경계 ${(R.start).toFixed(2)}초 (전체 길이 그대로)`);
      } else if (part === 'r') {
        const nd = clamp(snap(s0 + d0 + dt) - s0, minD, timeBased(c) ? (srcLen - c.trimIn) / c.speed : 36000);
        c.dur = +nd.toFixed(4);
        if (tool === 'ripple') for (const [o, os] of after0) o.start = Math.max(0, +(os + (nd - d0)).toFixed(4));
        hint(`길이 ${c.dur.toFixed(2)}초${tool === 'ripple' ? ' · 뒤 클립이 따라옴' : ''}`);
      } else { // 앞부분 자르기
        let ns = Math.min(s0 + d0 - minD, Math.max(0, snap(s0 + dt)));
        if (timeBased(c)) ns = Math.max(ns, s0 - tr0 / c.speed);
        const d = ns - s0;
        c.trimIn = Math.max(0, tr0 + (timeBased(c) ? d * c.speed : 0)); c.dur = d0 - d;
        if (tool === 'ripple') { c.start = s0; for (const [o, os] of after0) o.start = Math.max(0, +(os - d).toFixed(4)); }
        else c.start = ns;
        hint(`앞 자르기 ${d >= 0 ? '+' : ''}${d.toFixed(2)}초${tool === 'ripple' ? ' · 뒤 클립이 따라옴' : ''}`);
      }
      for (const o of [c, nb, ...after0.map((a) => a[0])]) {
        if (!o) continue;
        const b = tl.querySelector(`[data-id="${o.id}"]`);
        if (b) { b.style.left = (o.start * pps) + 'px'; b.style.width = Math.max(6, o.dur * pps) + 'px'; }
      }
      if (c.track !== track0) renderTimeline();
      draw(t, { frames: lastPrepared });
    };
    const up = () => {
      window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
      if (part === 'l' && tool !== 'ripple' && !nb) shiftAnim(c, -(c.start - s0)); // 앞을 자르면 키프레임 시간도 당긴다
      else if (part === 'l' && tool === 'ripple') shiftAnim(c, -(d0 - c.dur));
      commit();
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
    renderTimeline(); renderProps(); renderGraph();
  }
  tl.addEventListener('dragover', (e) => e.preventDefault());
  tl.addEventListener('drop', (e) => { e.preventDefault(); importFiles([...e.dataTransfer.files]); });
  tl.addEventListener('pointerdown', (e) => { if (e.target.classList.contains('tlTrack')) { selId = null; renderTimeline(); renderProps(); renderGraph(); } });
  function setTool(x) { tool = x; document.querySelectorAll('#vTools [data-vtool]').forEach((b) => b.classList.toggle('on', b.dataset.vtool === x)); renderTimeline(); }
  document.querySelectorAll('#vTools [data-vtool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.vtool)));

  // ---------- 속성 칸 ----------
  const box = $('vProps');
  let kfInputs = [];
  function field(label, el) { const l = document.createElement('label'); const s = document.createElement('span'); s.textContent = label; l.append(s, el); return l; }
  function num(v, min, max, step, on) { const i = document.createElement('input'); i.type = 'number'; i.min = min; i.max = max; i.step = step; i.value = +(+v).toFixed(3); i.addEventListener('change', () => { const x = parseFloat(i.value); if (isFinite(x)) { on(clamp(x, min, max)); commit(); } }); return i; }
  function range(v, min, max, step, on, live = redraw) { const i = document.createElement('input'); i.type = 'range'; i.min = min; i.max = max; i.step = step; i.value = v; i.addEventListener('input', () => { on(+i.value); live(); }); i.addEventListener('change', commit); return i; }
  function color(v, on) { const i = document.createElement('input'); i.type = 'color'; i.value = v; i.addEventListener('input', () => { on(i.value); redraw(); }); i.addEventListener('change', commit); return i; }
  function select(v, opts, on) { const s = document.createElement('select'); for (const [k, l] of opts) { const o = document.createElement('option'); o.value = k; o.textContent = l; s.appendChild(o); } s.value = v; s.addEventListener('change', () => { on(s.value); commit(); }); return s; }
  function check(v, on) { const i = document.createElement('input'); i.type = 'checkbox'; i.checked = v; i.addEventListener('change', () => { on(i.checked); commit(); }); return i; }
  function hint(txt) { const p = document.createElement('p'); p.className = 'hint'; p.textContent = txt; return p; }
  function sec(key, title, open, ...kids) {
    const d = document.createElement('details'); d.className = 'sec'; d.dataset.sec = 'video.' + key; d.open = open;
    const s = document.createElement('summary'); s.textContent = title; d.append(s, ...kids.flat().filter(Boolean));
    app.bindSection && app.bindSection(d);
    return d;
  }
  const localNow = (c) => clamp(t - c.start, 0, c.dur);
  function setKey(c, pr, local, v) {
    const keys = c.anim[pr] || (c.anim[pr] = []);
    const k = keys.find((x) => Math.abs(x.t - local) < 0.5 / P.fps);
    if (k) k.v = v; else { keys.push({ t: +local.toFixed(4), v, out: [...LIN_OUT], in: [...LIN_IN] }); keys.sort((a, b) => a.t - b.t); }
  }
  function kfRow(c, pr, label, step) {
    const row = document.createElement('div'); row.className = 'kfRow';
    const s = document.createElement('span'); s.textContent = label;
    const animated = !!(c.anim[pr] && c.anim[pr].length);
    const watch = document.createElement('button'); watch.textContent = '⏱'; watch.title = animated ? '키프레임 끄기(지금 값으로 고정)' : '키프레임 켜기(스톱워치) — 지금 위치에 키 하나'; watch.className = animated ? 'on' : '';
    const inp = document.createElement('input'); inp.type = 'number'; inp.step = step; inp.value = +valueAt(c, pr, localNow(c)).toFixed(3);
    const add = document.createElement('button'); add.textContent = '◆'; add.title = '지금 위치에 키프레임 추가/고침';
    const prev = document.createElement('button'); prev.textContent = '◀'; prev.title = '이전 키프레임으로';
    const next = document.createElement('button'); next.textContent = '▶'; next.title = '다음 키프레임으로';
    watch.addEventListener('click', () => { if (animated) { c.tf[pr] = valueAt(c, pr, localNow(c)); delete c.anim[pr]; } else setKey(c, pr, localNow(c), valueAt(c, pr, localNow(c))); c.preset = 'custom'; commit(); });
    inp.addEventListener('change', () => { const v = parseFloat(inp.value); if (!isFinite(v)) return; if (c.anim[pr] && c.anim[pr].length) setKey(c, pr, localNow(c), v); else c.tf[pr] = v; commit(); });
    add.addEventListener('click', () => { setKey(c, pr, localNow(c), valueAt(c, pr, localNow(c))); commit(); });
    const jump = (d) => { const ks = (c.anim[pr] || []).map((k) => k.t).filter((x) => (d > 0 ? x > localNow(c) + 1e-4 : x < localNow(c) - 1e-4)); if (!ks.length) return; seek(c.start + (d > 0 ? Math.min(...ks) : Math.max(...ks))); };
    prev.addEventListener('click', () => jump(-1)); next.addEventListener('click', () => jump(1));
    row.append(s, watch, inp, add, prev, next);
    kfInputs.push({ c, pr, inp });
    return row;
  }
  function refreshKfInputs() {
    for (const { c, pr, inp } of kfInputs) if (document.activeElement !== inp) inp.value = +valueAt(c, pr, localNow(c)).toFixed(3);
  }
  function renderProps() {
    box.innerHTML = ''; kfInputs = [];
    const c = sel();
    if (!c) {
      box.append(sec('project', '⚙ 프로젝트', true,
        field('화면 크기', select(`${P.w}x${P.h}`, [['1280x720', '1280×720 가로 HD'], ['1920x1080', '1920×1080 가로 FHD'], ['1080x1920', '1080×1920 세로(쇼츠·릴스)'], ['1080x1080', '1080×1080 정사각'], ['854x480', '854×480 가볍게']], (v) => { const [w, h] = v.split('x').map(Number); P.w = w; P.h = h; applyProjectUI(); })),
        field('초당 프레임(fps)', select(String(P.fps), [['24', '24 (영화)'], ['25', '25'], ['30', '30 (기본)'], ['60', '60 (부드럽게)']], (v) => { P.fps = +v; })),
        field('배경색', color(P.bg, (v) => { P.bg = v; })),
        hint('타임라인에서 클립을 누르면 그 클립의 속성(속도·소리·색·모션·합성)이 여기에 나옵니다.')));
      return;
    }
    const m = mediaOf(c);
    const tb = timeBased(c);
    box.append(sec('clip', `${TYPE_ICON[c.type]} 클립 — ${c.track}`, true,
      (() => { const nm = document.createElement('input'); nm.value = c.name; nm.addEventListener('change', () => { c.name = nm.value.slice(0, 40) || c.name; commit(); }); return field('이름', nm); })(),
      field('시작(초)', num(c.start, 0, 36000, 0.1, (v) => { c.start = v; })),
      field('길이(초)', num(c.dur, frame(), maxDurOf(c) + 1e-6, 0.1, (v) => { c.dur = v; })),
      tb && field('원본에서 시작(초)', num(c.trimIn, 0, m ? m.dur : 36000, 0.1, (v) => { c.trimIn = v; })),
      hint('숫자 칸은 0.1초 단위(직접 입력하면 더 잘게)로 맞출 수 있습니다.')));
    if (c.type === 'video' || c.type === 'audio') {
      box.append(sec('speed', '⏩ 속도·시간 보간', false,
        field('속도(배)', num(c.speed, 0.1, 10, 0.05, (v) => { const old = c.speed; c.speed = v; c.dur = Math.min(c.dur * old / v, maxDurOf(c)); })),
        c.type === 'video' && field('시간 보간', select(c.interp, INTERP, (v) => { c.interp = v; })),
        c.type === 'video' && field('원본 fps(0=자동)', num(c.srcFps || 0, 0, 240, 1, (v) => { c.srcFps = v; })),
        hint(`느리게(1× 미만)일 때만 보간이 쓰입니다. 원본 fps 자동 추정: ${m && m.fps ? m.fps : '30(추정 못 함)'}. 보간은 멈춘 화면과 [프레임 정확] 내보내기에 적용되고, 재생 중 미리보기는 반복 프레임으로 보입니다.`)));
      box.append(sec('audio', '🔊 오디오', false,
        field('볼륨 %', range(Math.round(c.volume * 100), 0, 200, 1, (v) => { c.volume = v / 100; })),
        field('소리 끄기', check(c.muted, (v) => { c.muted = v; })),
        field('오디오 유형', select(c.role, [['', '지정 안 함'], ['dialogue', '🗣 대사'], ['music', '🎵 음악']], (v) => { c.role = v; })),
        c.duck && c.duck.length ? hint(`더킹 키프레임 ${c.duck.length}개 (노란 선). [오디오 ▸ 자동 더킹]으로 다시 만들 수 있습니다.`) : hint('대사·음악을 지정한 뒤 [오디오 ▸ 자동 더킹]을 누르면 말할 때 음악이 자동으로 작아집니다.')));
    }
    if (c.type === 'text') {
      const ta = document.createElement('textarea'); ta.rows = 3; ta.value = c.text; ta.addEventListener('input', () => { c.text = ta.value; redraw(); }); ta.addEventListener('change', commit);
      box.append(sec('text', '🔤 글자', true, field('내용', ta), field('글꼴', select(c.font, FONTS, (v) => { c.font = v; })), field('크기', num(c.size, 8, 400, 1, (v) => { c.size = v; })),
        field('굵게', check(c.bold, (v) => { c.bold = v; })), field('정렬', select(c.align, [['center', '가운데'], ['left', '왼쪽'], ['right', '오른쪽']], (v) => { c.align = v; })),
        field('글자색', color(c.color, (v) => { c.color = v; })), field('테두리색', color(c.stroke, (v) => { c.stroke = v; })), field('테두리 굵기', range(c.strokeW, 0, 20, 1, (v) => { c.strokeW = v; })),
        field('바탕 상자색', color(c.box, (v) => { c.box = v; })), field('바탕 불투명', range(Math.round(c.boxA * 100), 0, 100, 1, (v) => { c.boxA = v / 100; })),
        field('타자기 효과', check(c.typewriter, (v) => { c.typewriter = v; }))));
    }
    if (c.type === 'color') box.append(sec('color', '🟦 단색', true, field('색', color(c.fill, (v) => { c.fill = v; }))));
    if (c.type === 'particles') {
      const pt = c.pt;
      const pr = (label, key, min, max, step) => field(label, range(pt[key], min, max, step, (v) => { pt[key] = v; }));
      box.append(sec('particles', '✨ 파티클', true,
        field('종류', select(pt.preset, Object.entries(PARTICLE_PRESETS).map(([k, v]) => [k, v.ko]), (v) => { c.pt = { ...particleParams(v), amount: pt.amount, speedK: pt.speedK, sizeK: pt.sizeK, lifeK: pt.lifeK, ex: pt.ex, ey: pt.ey, ew: pt.ew, seed: pt.seed, prewarm: pt.prewarm }; c.name = PARTICLE_PRESETS[v].ko.replace(/^\S+\s/, '') + ' 파티클'; })),
        pr('양(배)', 'amount', 0.1, 5, 0.1), pr('빠르기(배)', 'speedK', 0.1, 4, 0.1), pr('크기(배)', 'sizeK', 0.2, 5, 0.1), pr('수명(배)', 'lifeK', 0.2, 4, 0.1),
        field('색 1', color(pt.color, (v) => { pt.color = v; })), field('색 2', color(pt.color2, (v) => { pt.color2 = v; })),
        pr('바람(→+)', 'wind', -300, 300, 5), pr('중력(↓+)', 'gravity', -600, 900, 10),
        pr('나오는 곳 X', 'ex', -1, 1, 0.01), pr('나오는 곳 Y', 'ey', -1, 1, 0.01), pr('나오는 폭(배)', 'ew', 0, 3, 0.05),
        field('무작위 씨앗', num(pt.seed, 1, 9999, 1, (v) => { pt.seed = Math.round(v); })), field('처음부터 가득', check(pt.prewarm, (v) => { pt.prewarm = v; })),
        hint('입자는 시간만으로 계산되어 어느 프레임으로 건너뛰어도 같은 모양입니다(내보내기와 화면이 같음). [트래킹 ▸ 따라가기]를 고르면 나오는 곳이 추적점을 따라갑니다.')));
    }
    if (c.type === 'saber') {
      const sb = c.sb;
      const sr = (label, key, min, max, step) => field(label, range(sb[key], min, max, step, (v) => { sb[key] = v; }));
      const txt = document.createElement('input'); txt.value = sb.text; txt.addEventListener('input', () => { sb.text = txt.value.slice(0, 40); redraw(); }); txt.addEventListener('change', commit);
      box.append(sec('saber', '⚔ 빛나는 선 (Saber 스타일)', true,
        field('모양', select(sb.shape, SABER_SHAPES, (v) => { sb.shape = v; })),
        sb.shape === 'text' && field('글자', txt), sb.shape === 'text' && sr('글자 크기', 'size', 20, 400, 1),
        (sb.shape === 'line' || sb.shape === 'wave') && sr('시작 X', 'x1', -P.w, P.w, 1), (sb.shape === 'line' || sb.shape === 'wave') && sr('시작 Y', 'y1', -P.h, P.h, 1),
        (sb.shape === 'line' || sb.shape === 'wave') && sr('끝 X', 'x2', -P.w, P.w, 1), (sb.shape === 'line' || sb.shape === 'wave') && sr('끝 Y', 'y2', -P.h, P.h, 1),
        sb.shape === 'wave' && sr('물결 높이', 'wave', 0, 200, 1),
        sb.shape === 'rect' && sr('가로', 'w', 10, P.w * 1.5, 1), sb.shape === 'rect' && sr('세로', 'h', 10, P.h * 1.5, 1), sb.shape === 'circle' && sr('반지름', 'rad', 5, P.h, 1),
        field('속 색(심)', color(sb.core, (v) => { sb.core = v; })), field('빛 색', color(sb.glow, (v) => { sb.glow = v; })),
        sr('굵기', 'width', 1, 40, 0.5), sr('빛 번짐(배)', 'glowSize', 0.2, 4, 0.05), sr('밝기', 'intensity', 0, 3, 0.05), sr('깜빡임', 'flicker', 0, 1, 0.01),
        sr('그려지는 시간(초, 0=바로)', 'grow', 0, 10, 0.1), sr('시작 위치(0~1)', 'start', 0, 1, 0.01), sr('끝 위치(0~1)', 'end', 0, 1, 0.01),
        hint('위치·회전·크기 키프레임과 트래킹 따라가기도 쓸 수 있습니다. 상용 Saber 플러그인이 아니라 비슷한 빛 효과를 직접 그린 것입니다.')));
    }
    if (c.type === 'camera') box.append(sec('camera', '🎥 3D 카메라', true,
      hint('3D 레이어(✓ 3D 레이어로 켠 클립)만 이 카메라로 보입니다. 아래 [모션] 칸: X·Y = 옆·위아래로 옮기기(팬), 깊이 Z = 앞으로 다가가기(돌리), X·Y 회전 = 가운데를 보며 돌기(오빗), 회전 = 기울이기, 크기 배율 = 줌. 키프레임으로 카메라 움직임을 만드세요.')));
    if (c.type === 'light') box.append(sec('light', '💡 3D 조명', true,
      field('빛 색', color(c.fill, (v) => { c.fill = v; })), field('세기', range(c.lightI, 0, 4, 0.05, (v) => { c.lightI = v; })), field('주변광(그림자 쪽 밝기)', range(c.amb, 0, 1, 0.01, (v) => { c.amb = v; })),
      hint('조명이 있으면 3D 레이어가 빛 방향에 따라 밝고 어둡게 보입니다. 위치는 [모션] 칸의 X·Y·깊이 Z.')));
    if (c.type === 'video') {
      const trkList = c.trackers.map((tk, k) => {
        const row = document.createElement('div'); row.className = 'row trkRow';
        const lab = document.createElement('span'); lab.textContent = `${k ? '🟣' : '🔵'} ${tk.name || '추적점 ' + (k + 1)} · 점 ${tk.pts.length}개`;
        const pick = document.createElement('button'); pick.textContent = trackPick && trackPick.k === k && trackPick.id === c.id ? '화면을 누르세요…' : '📍 점 찍기'; pick.dataset.trkPick = k;
        pick.addEventListener('click', () => startPick(c, k));
        const run = document.createElement('button'); run.textContent = trackJob && trackJob.id === c.id && trackJob.k === k ? '⏹ 멈춤' : '▶ 앞으로 분석'; run.dataset.trkRun = k;
        run.addEventListener('click', () => (trackJob ? (trackJob.cancel = true) : analyzeTracker(c, k)));
        const del = document.createElement('button'); del.textContent = '🗑'; del.title = '이 추적점 지우기';
        del.addEventListener('click', () => { c.trackers.splice(k, 1); commit(); });
        row.append(lab, pick, run, del);
        return row;
      });
      const addTk = document.createElement('button'); addTk.textContent = '＋ 추적점 추가'; addTk.disabled = c.trackers.length >= 2; addTk.id = 'vTrkAdd';
      addTk.addEventListener('click', () => { c.trackers.push({ name: '추적점 ' + (c.trackers.length + 1), pts: [], fast: false }); commit(); startPick(c, c.trackers.length - 1); });
      const fast = c.trackers[0] ? field('빠른 움직임(넓게 찾기)', check(!!c.trackers[0].fast, (v) => { c.trackers.forEach((tk) => { tk.fast = v; }); })) : null;
      box.append(sec('track', '📍 트래킹·흔들림 보정', false,
        hint('① 추적점 추가 → 화면에서 따라갈 곳(무늬·모서리가 뚜렷한 곳)을 누름 → ② ▶ 앞으로 분석. 점은 재생 위치부터 클립 끝까지 따라갑니다.'),
        ...trkList, addTk, fast,
        field('흔들림 보정', check(c.stab.on, (v) => { c.stab.on = v; })),
        field('회전도 보정(추적점 2개)', check(c.stab.rot, (v) => { c.stab.rot = v; })),
        field('확대(0=자동)', num(c.stab.zoom, 0, 2, 0.01, (v) => { c.stab.zoom = v; })),
        hint('보정은 추적점 1의 첫 위치에 화면을 고정하고, 비는 가장자리는 확대로 가립니다.'),
        field('추적점에 효과', select(c.trkFx.kind, TRK_FX, (v) => { c.trkFx.kind = v; })),
        field('효과 가로 px', num(c.trkFx.w, 10, P.w, 1, (v) => { c.trkFx.w = v; })), field('효과 세로 px', num(c.trkFx.h, 10, P.h, 1, (v) => { c.trkFx.h = v; })),
        field('모자이크·흐림 세기', range(c.trkFx.amt, 2, 60, 1, (v) => { c.trkFx.amt = v; })),
        hint('글자·사진·파티클·빛나는 선이 이 점을 따라가게 하려면 그 클립을 고르고 [트래킹 따라가기]에서 이 점을 고르세요.')));
    }
    if (c.type !== 'audio' && c.type !== 'video' && !nonVisual(c)) {
      const opts = [['', '따라가지 않음']];
      P.clips.filter((x) => x.type === 'video' && x.trackers && x.trackers.length).forEach((x) => x.trackers.forEach((tk, k) => opts.push([`${x.id}:${k}`, `${x.name} · ${tk.name || '추적점 ' + (k + 1)}`])));
      box.append(sec('follow', '🔗 트래킹 따라가기', false,
        field('따라갈 추적점', select(c.follow ? `${c.follow.clip}:${c.follow.k}` : '', opts, (v) => { if (!v) { c.follow = null; return; } const [id, k] = v.split(':'); c.follow = { clip: id, k: +k }; c.tf.x = 0; c.tf.y = 0; delete c.anim.x; delete c.anim.y; })),
        hint(opts.length > 1 ? '고르면 이 클립의 가운데가 추적점에 붙습니다. 위치 X·Y 값은 점에서 떨어진 거리로 쓰입니다.' : '먼저 영상 클립에서 [트래킹·흔들림 보정]으로 추적점을 만드세요.')));
    }
    if (c.type !== 'audio' && !nonVisual(c)) box.append(sec('l3d', '🧊 3D 레이어', false,
      field('3D 레이어로', check(c.l3d, (v) => { c.l3d = v; })),
      hint('켜면 [모션]에 깊이 Z·X 회전·Y 회전이 생기고 3D 카메라·조명(효과 메뉴)의 영향을 받습니다. 이어진 3D 레이어끼리 거리 순서로 겹칩니다. 3D 레이어에는 블렌드 모드·트랙 매트가 적용되지 않습니다.')));
    if (nonVisual(c)) {
      const keep = c.type === 'camera' ? PROPS.filter(([k]) => k !== 'o') : PROPS.filter(([k]) => ['x', 'y', 'z', 'o'].includes(k));
      box.append(sec('motion', '✥ 모션 (키프레임)', true, ...keep.map(([pr, label, step]) => kfRow(c, pr, c.type === 'light' && pr === 'o' ? '세기 배율' : label, step)),
        hint('⏱ = 키프레임 켜기 · 곡선은 [그래프 에디터]에서 · F9 = Easy Ease')));
    }
    if (c.type !== 'audio' && !nonVisual(c)) {
      const L = c.lum;
      const lr = (label, key, min, max, step = 1) => field(label, range(L[key], min, max, step, (v) => { L[key] = v; }));
      const lutBtn = document.createElement('label'); lutBtn.className = 'btn'; lutBtn.textContent = L.lutId ? `LUT: ${L.lutName}` : '.cube LUT 불러오기';
      const lutIn = document.createElement('input'); lutIn.type = 'file'; lutIn.accept = '.cube,text/plain'; lutIn.hidden = true; lutBtn.appendChild(lutIn);
      lutIn.addEventListener('change', async () => { const f = lutIn.files[0]; lutIn.value = ''; if (f) await loadLut(c, f); });
      const reset = document.createElement('button'); reset.textContent = '색 보정 초기화'; reset.addEventListener('click', () => { c.lum = { ...LUMETRI_DEFAULT }; commit(); });
      const noLut = document.createElement('button'); noLut.textContent = 'LUT 빼기'; noLut.disabled = !L.lutId; noLut.addEventListener('click', () => { L.lutId = null; L.lutName = ''; commit(); });
      box.append(sec('lumetri', '🎨 Lumetri 색 보정', false,
        hint('기본 교정'), lr('노출(stop)', 'exposure', -4, 4, 0.05), lr('대비', 'contrast', -100, 100), lr('밝은 영역', 'highlights', -100, 100), lr('어두운 영역', 'shadows', -100, 100), lr('흰색', 'whites', -100, 100), lr('검정', 'blacks', -100, 100),
        lr('색온도(따뜻하게+)', 'temp', -100, 100), lr('색조(자홍+)', 'tint', -100, 100), lr('채도 %', 'sat', 0, 200), lr('활기', 'vibrance', -100, 100),
        hint('색 바퀴 (색상환 각도 · 세기)'), lr('어두운 곳 색상', 'liftH', 0, 360), lr('어두운 곳 세기', 'liftA', 0, 100), lr('중간 색상', 'gammaH', 0, 360), lr('중간 세기', 'gammaA', 0, 100), lr('밝은 곳 색상', 'gainH', 0, 360), lr('밝은 곳 세기', 'gainA', 0, 100),
        hint('Creative LUT'), (() => { const r = document.createElement('div'); r.className = 'row'; r.append(lutBtn, noLut); return r; })(), lr('LUT 강도 %', 'lutAmt', 0, 100),
        reset,
        hint('스코프(📊)를 펴 놓고 맞추면 밝기·색 치우침을 숫자로 볼 수 있습니다.')));
      box.append(sec('motion', '✥ 모션 (키프레임)', false,
        ...PROPS.filter(([pr]) => c.l3d || !PROPS3D.has(pr)).map(([pr, label, step]) => kfRow(c, pr, label, step)),
        field('모션 프리셋', select(PRESETS[c.preset] ? c.preset : 'none', Object.entries(PRESETS).map(([key, p]) => [key, p.ko]), (v) => applyPreset(c, v))),
        field('흔들기(위글) px', range(c.wiggle, 0, 60, 1, (v) => { c.wiggle = v; })),
        hint('⏱ = 그 속성에 키프레임 켜기 · 값 칸을 바꾸면 지금 위치의 키가 바뀝니다 · 곡선은 [그래프 에디터]에서 · F9 = Easy Ease')));
      const canMatte = vTracks().some((x) => x.id === trackAbove(c.track));
      box.append(sec('comp', '🧩 합성·효과', false,
        field('블렌드 모드', select(c.blend, BLEND_MODES, (v) => { c.blend = v; })),
        field('트랙 매트', select(c.matte, MATTES, (v) => { c.matte = v; if (v !== 'none' && !vTracks().some((x) => x.id === trackAbove(c.track))) addTrack('v'); })),
        hint(canMatte ? `매트는 바로 위 트랙(${trackAbove(c.track)})의 클립 모양/밝기를 씁니다. 예: 위 트랙에 큰 글자를 두고 이 영상에 Alpha 매트 → 글자 모양 안에만 영상이 보입니다.` : '트랙 매트를 고르면 위 트랙이 만들어집니다. 거기에 글자·도형 클립을 두세요.'),
        field('색조 회전°', range(c.fx.hue, -180, 180, 1, (v) => { c.fx.hue = v; })), field('흐림 px', range(c.fx.blur, 0, 30, 1, (v) => { c.fx.blur = v; })),
        field('흑백 %', range(c.fx.grayscale, 0, 100, 1, (v) => { c.fx.grayscale = v; })), field('세피아 %', range(c.fx.sepia, 0, 100, 1, (v) => { c.fx.sepia = v; }))));
    }
    box.append(sec('trans', '🌓 전환', false, field('나타나기(페이드 인) 초', num(c.fadeIn, 0, 30, 0.1, (v) => { c.fadeIn = v; })), field('사라지기(페이드 아웃) 초', num(c.fadeOut, 0, 30, 0.1, (v) => { c.fadeOut = v; })),
      hint('두 트랙에 클립을 겹치고 위 클립에 페이드 인을 주면 디졸브(교차 전환)가 됩니다.')));
  }
  async function loadLut(c, f) {
    try {
      const text = await f.text();
      parseCube(text); // 먼저 검사
      const m = { id: 'm' + Date.now().toString(36) + (seq++), blob: new Blob([text], { type: 'text/plain' }), name: f.name, kind: 'lut' };
      await loadElement(m); media.set(m.id, m); saveMedia(m);
      c.lum.lutId = m.id; c.lum.lutName = f.name.slice(0, 30); commit();
      toast(`LUT '${f.name}'를 적용했습니다 (${m.lut.size}³)`);
    } catch (e) { toast('LUT 를 읽을 수 없습니다: ' + e.message, 4000); }
  }
  function applyPreset(c, key) {
    c.preset = key;
    const r = PRESETS[key].f(P);
    if (!r) { for (const pr of Object.keys(BASE)) if (c.anim[pr]) { c.tf[pr] = valueAt(c, pr, 0); } c.anim = {}; return; }
    const span = +(clamp(r.span, 0.05, 1) * c.dur).toFixed(3);
    c.anim = {};
    for (const pr of Object.keys(BASE)) {
      if (!(pr in r.from) && !(pr in r.to)) continue;
      const a = pr in r.from ? r.from[pr] : c.tf[pr], b = pr in r.to ? r.to[pr] : c.tf[pr];
      c.anim[pr] = [easeKey({ t: 0, v: a }, r.ease, 'out'), easeKey({ t: span, v: b }, r.ease, 'in')];
    }
  }
  function applyProjectUI() { canvas.width = P.w; canvas.height = P.h; draw(t, { frames: lastPrepared }); }

  // ---------- 그래프 에디터 (애프터 이펙트식) ----------
  const G = { prop: 'x', mode: 'value', sel: -1 };
  const gc = $('gCanvas');
  const gPropSel = $('gProp');
  for (const [k, l] of PROPS) { const o = document.createElement('option'); o.value = k; o.textContent = l; gPropSel.appendChild(o); }
  gPropSel.addEventListener('change', () => { G.prop = gPropSel.value; G.sel = -1; renderGraph(); });
  const showGraph = (on) => { $('vGraph').hidden = !on; $('vTimeline').hidden = on; $('vTabGraph').classList.toggle('on', on); $('vTabTl').classList.toggle('on', !on); if (on) { autoProp(); renderGraph(); } };
  $('vTabTl').addEventListener('click', () => showGraph(false));
  $('vTabGraph').addEventListener('click', () => showGraph(true));
  $('gValue').addEventListener('click', () => { G.mode = 'value'; $('gValue').classList.add('on'); $('gSpeed').classList.remove('on'); renderGraph(); });
  $('gSpeed').addEventListener('click', () => { G.mode = 'speed'; $('gSpeed').classList.add('on'); $('gValue').classList.remove('on'); renderGraph(); });
  function autoProp() { const c = sel(); if (c && !(c.anim[G.prop] && c.anim[G.prop].length)) { const f = PROPS.find(([k]) => c.anim[k] && c.anim[k].length); if (f) { G.prop = f[0]; gPropSel.value = f[0]; } } }
  function gGeom() {
    const c = sel();
    const dpr = window.devicePixelRatio || 1;
    const W = Math.max(100, gc.clientWidth), H = Math.max(60, gc.clientHeight);
    if (gc.width !== Math.round(W * dpr) || gc.height !== Math.round(H * dpr)) { gc.width = Math.round(W * dpr); gc.height = Math.round(H * dpr); }
    const L = 48, R = 12, T = 10, B = 18;
    const dur = c ? c.dur : 1;
    const keys = c ? (c.anim[G.prop] || []) : [];
    let lo = Infinity, hi = -Infinity;
    if (c) for (let i = 0; i <= 160; i++) { const x = (i / 160) * dur; const v = G.mode === 'value' ? valueAt(c, G.prop, x) : Math.abs(speedAt(c, G.prop, x)); lo = Math.min(lo, v); hi = Math.max(hi, v); }
    if (G.mode === 'value') keys.forEach((k) => { lo = Math.min(lo, k.v); hi = Math.max(hi, k.v); }); else lo = 0;
    if (!isFinite(lo)) { lo = 0; hi = 1; }
    if (hi - lo < 1e-6) { hi += 1; lo -= G.mode === 'value' ? 1 : 0; }
    const pad = (hi - lo) * 0.12; if (G.mode === 'value') lo -= pad; hi += pad;
    const tx = (x) => L + (x / dur) * (W - L - R), xt = (px) => ((px - L) / (W - L - R)) * dur;
    const vy = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B), yv = (py) => lo + (1 - (py - T) / (H - T - B)) * (hi - lo);
    return { c, W, H, dpr, L, R, T, B, dur, keys, lo, hi, tx, xt, vy, yv };
  }
  function handlePts(g, i) { // 고른 키의 들어오는·나가는 손잡이 화면 위치
    const k = g.keys[i], out = [];
    const dvE = (a, b) => (Math.abs(b.v - a.v) > 1e-9 ? b.v - a.v : (g.hi - g.lo) * 0.3);
    if (i < g.keys.length - 1 && !k.hold && !k.fn) { const n = g.keys[i + 1], o = k.out || LIN_OUT; out.push({ side: 'out', x: g.tx(k.t + o[0] * (n.t - k.t)), y: g.vy(k.v + o[1] * dvE(k, n)), ax: g.tx(k.t), ay: g.vy(k.v) }); }
    if (i > 0 && !g.keys[i - 1].hold && !g.keys[i - 1].fn) { const p = g.keys[i - 1], h = k.in || LIN_IN; out.push({ side: 'in', x: g.tx(p.t + h[0] * (k.t - p.t)), y: g.vy(p.v + h[1] * dvE(p, k)), ax: g.tx(k.t), ay: g.vy(k.v) }); }
    return out;
  }
  function renderGraph() {
    if ($('vGraph').hidden) return;
    const g = gGeom(), x = gc.getContext('2d');
    x.setTransform(g.dpr, 0, 0, g.dpr, 0, 0);
    const cs = getComputedStyle(document.body);
    const ink = cs.getPropertyValue('--ink') || '#222', sub = cs.getPropertyValue('--sub') || '#888', line = cs.getPropertyValue('--line') || '#ddd', acc = cs.getPropertyValue('--acc') || '#55f';
    x.clearRect(0, 0, g.W, g.H);
    x.font = '10px sans-serif'; x.fillStyle = sub; x.strokeStyle = line; x.lineWidth = 1;
    if (!g.c || g.c.type === 'audio') { x.fillText('영상·사진·글자·단색 클립을 고르면 키프레임 곡선이 여기에 나옵니다.', 12, 24); return; }
    for (let i = 0; i <= 4; i++) { const v = g.lo + ((g.hi - g.lo) * i) / 4, py = g.vy(v); x.beginPath(); x.moveTo(g.L, py); x.lineTo(g.W - g.R, py); x.stroke(); x.fillText(+v.toFixed(G.prop === 'o' || G.prop === 's' ? 2 : 0) + (G.mode === 'speed' ? '/s' : ''), 2, py + 3); }
    for (let i = 0; i <= 5; i++) { const tt = (g.dur * i) / 5; x.fillText(tt.toFixed(1) + 's', g.tx(tt) - 8, g.H - 4); }
    const pl = g.tx(localNow(g.c)); x.strokeStyle = '#e53935'; x.beginPath(); x.moveTo(pl, g.T); x.lineTo(pl, g.H - g.B); x.stroke();
    if (!g.keys.length) { x.fillStyle = sub; x.fillText('이 속성에는 키프레임이 없습니다 — [◆ 키 추가] 또는 속성 칸의 ⏱ 를 누르세요.', g.L + 8, g.T + 14); }
    x.strokeStyle = acc; x.lineWidth = 2; x.beginPath();
    for (let i = 0; i <= 300; i++) { const tt = (i / 300) * g.dur; const v = G.mode === 'value' ? valueAt(g.c, G.prop, tt) : Math.abs(speedAt(g.c, G.prop, tt)); const px = g.tx(tt), py = g.vy(v); i ? x.lineTo(px, py) : x.moveTo(px, py); }
    x.stroke(); x.lineWidth = 1;
    g.keys.forEach((k, i) => {
      const px = g.tx(k.t), py = g.vy(G.mode === 'value' ? k.v : Math.abs(speedAt(g.c, G.prop, k.t)));
      x.save(); x.translate(px, py); x.rotate(Math.PI / 4);
      x.fillStyle = i === G.sel ? acc : ink; x.fillRect(-4, -4, 8, 8); x.restore();
    });
    if (G.mode === 'value' && G.sel >= 0 && G.sel < g.keys.length) {
      for (const h of handlePts(g, G.sel)) { x.strokeStyle = sub; x.beginPath(); x.moveTo(h.ax, h.ay); x.lineTo(h.x, h.y); x.stroke(); x.fillStyle = acc; x.beginPath(); x.arc(h.x, h.y, 4, 0, Math.PI * 2); x.fill(); }
    }
  }
  gc.addEventListener('pointerdown', (e) => {
    const g = gGeom(); if (!g.c) return;
    const r = gc.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
    let target = null;
    if (G.mode === 'value' && G.sel >= 0 && G.sel < g.keys.length) for (const h of handlePts(g, G.sel)) if (Math.hypot(h.x - px, h.y - py) < 8) target = { kind: 'h', side: h.side };
    if (!target) g.keys.forEach((k, i) => { const ky = g.vy(G.mode === 'value' ? k.v : Math.abs(speedAt(g.c, G.prop, k.t))); if (Math.hypot(g.tx(k.t) - px, ky - py) < 8) target = { kind: 'k', i }; });
    if (!target) { G.sel = -1; seek(g.c.start + clamp(g.xt(px), 0, g.dur)); renderGraph(); return; }
    if (target.kind === 'k') G.sel = target.i;
    const keys = g.c.anim[G.prop];
    const k = keys[G.sel];
    gc.setPointerCapture(e.pointerId);
    const mv = (ev) => {
      const qx = ev.clientX - r.left, qy = ev.clientY - r.top;
      if (target.kind === 'k') {
        const lo = G.sel > 0 ? keys[G.sel - 1].t + frame() : 0, hi = G.sel < keys.length - 1 ? keys[G.sel + 1].t - frame() : g.dur;
        k.t = +clamp(Math.round(g.xt(qx) * P.fps) / P.fps, lo, hi).toFixed(4);
        if (G.mode === 'value') k.v = +g.yv(qy).toFixed(G.prop === 'o' || G.prop === 's' ? 3 : 1);
      } else {
        const i = G.sel;
        const a = target.side === 'out' ? keys[i] : keys[i - 1], b = target.side === 'out' ? keys[i + 1] : keys[i];
        const dv = Math.abs(b.v - a.v) > 1e-9 ? b.v - a.v : (g.hi - g.lo) * 0.3;
        const hx = clamp((g.xt(qx) - a.t) / Math.max(1e-6, b.t - a.t), 0.01, 1), hy = clamp((g.yv(qy) - a.v) / dv, -4, 5);
        if (target.side === 'out') keys[i].out = [+hx.toFixed(3), +hy.toFixed(3)]; else keys[i].in = [+hx.toFixed(3), +hy.toFixed(3)];
      }
      renderGraph(); redraw();
    };
    const up = () => { gc.removeEventListener('pointermove', mv); gc.removeEventListener('pointerup', up); commit(); };
    gc.addEventListener('pointermove', mv); gc.addEventListener('pointerup', up);
    renderGraph();
  });
  new ResizeObserver(() => renderGraph()).observe(gc);
  function easeKeys(kind) {
    const c = sel(); if (!c) { toast('먼저 클립을 고르세요'); return 0; }
    let list = [];
    const ks = c.anim[G.prop];
    if (!$('vGraph').hidden && G.sel >= 0 && ks && ks[G.sel]) list = [ks[G.sel]];
    else for (const pr of Object.keys(c.anim)) list.push(...c.anim[pr]);
    if (!list.length) { toast('키프레임이 없습니다 — 모션 칸의 ⏱ 로 먼저 만드세요'); return 0; }
    for (const k of list) {
      delete k.fn;
      if (kind === 'hold') { k.hold = true; continue; }
      delete k.hold;
      if (kind === 'ease' || kind === 'in') k.in = [...EASY_IN];
      if (kind === 'ease' || kind === 'out') k.out = [...EASY_OUT];
      if (kind === 'linear') { k.in = [...LIN_IN]; k.out = [...LIN_OUT]; }
    }
    c.preset = 'custom';
    commit();
    toast({ ease: 'Easy Ease', in: 'Easy Ease In', out: 'Easy Ease Out', linear: '선형', hold: '정지(Hold)' }[kind] + ` — 키프레임 ${list.length}개`);
    return list.length;
  }
  $('gAddKey').addEventListener('click', () => { const c = sel(); if (!c || c.type === 'audio') return; setKey(c, G.prop, localNow(c), valueAt(c, G.prop, localNow(c))); G.sel = c.anim[G.prop].findIndex((k) => Math.abs(k.t - localNow(c)) < 0.5 / P.fps); commit(); });
  $('gDelKey').addEventListener('click', () => { const c = sel(); const ks = c && c.anim[G.prop]; if (!ks || G.sel < 0) { toast('지울 키프레임을 그래프에서 고르세요'); return; } ks.splice(G.sel, 1); if (!ks.length) { delete c.anim[G.prop]; } G.sel = -1; commit(); });

  // ---------- 자동 더킹 ----------
  async function autoDuck() {
    let dlg = P.clips.filter((c) => c.role === 'dialogue' && timeBased(c));
    let mus = P.clips.filter((c) => c.role === 'music' && timeBased(c));
    let guessed = false;
    if (!dlg.length || !mus.length) { // 지정이 없으면: 영상 = 대사, 음악 파일 = 음악 으로 짐작
      if (!dlg.length) dlg = P.clips.filter((c) => c.type === 'video');
      if (!mus.length) mus = P.clips.filter((c) => c.type === 'audio');
      guessed = true;
    }
    if (!dlg.length || !mus.length) { toast('대사 클립과 음악 클립이 필요합니다 — 클립 속성 ▸ 오디오 ▸ 유형에서 고르세요', 4500); return null; }
    const v = await dialog({
      title: '🦆 자동 더킹 (Auto Ducking)', okText: '키프레임 만들기',
      fields: [
        { id: 'sens', label: '민감도 (클수록 작은 말소리도)', type: 'range', min: 1, max: 10, step: 1, value: 6 },
        { id: 'db', label: '줄이기 (dB)', type: 'range', min: -30, max: -3, step: 1, value: -15 },
        { id: 'fade', label: '페이드 (ms)', type: 'range', min: 100, max: 2000, step: 50, value: 800 },
        { id: 'gap', label: '말 사이 틈 메우기 (ms)', type: 'range', min: 0, max: 1500, step: 50, value: 300 },
      ],
      html: `<p class="hint">대사 ${dlg.length}개 · 음악 ${mus.length}개${guessed ? ' (지정이 없어 영상=대사, 음악 파일=음악으로 짐작)' : ''}. 누를 때마다 음악의 더킹 키프레임을 새로 만듭니다. 말소리는 AI 가 아니라 음성 대역(300~3400Hz) 소리 크기로 찾으므로, 잡음이 크면 민감도를 낮추세요.</p>`,
    });
    if (!v) return null;
    toast('대사를 분석하는 중…', 2000);
    const segs = [];
    for (const c of dlg) {
      const m = mediaOf(c); if (!m) continue;
      const buf = await decodeMedia(m.id, m.blob);
      if (!buf) continue;
      segs.push(...toTimeline(c, detectSpeech(buf, { sensitivity: v.sens, gapMs: v.gap })));
    }
    let nk = 0;
    for (const m of mus) { m.duck = duckKeys(m, segs, { reduceDb: v.db, fadeMs: v.fade }); nk += m.duck.length; if (!m.role) m.role = 'music'; }
    for (const c of dlg) if (!c.role) c.role = 'dialogue';
    commit();
    toast(segs.length ? `말소리 ${segs.length}구간 → 음악 ${mus.length}개에 키프레임 ${nk}개` : '말소리를 찾지 못했습니다 — 민감도를 높여 보세요', 4000);
    return { segs, keys: nk };
  }

  // ---------- 속도·지속 시간 대화 상자 (Ctrl+R) ----------
  async function speedDialog() {
    const c = sel(); if (!c || !timeBased(c)) { toast('영상·음악 클립을 고르세요'); return; }
    const v = await dialog({
      title: '⏩ 속도·지속 시간', okText: '적용',
      fields: [
        { id: 'pct', label: '속도 %', type: 'number', min: 10, max: 1000, step: 1, value: Math.round(c.speed * 100) },
        ...(c.type === 'video' ? [{ id: 'interp', label: '시간 보간', type: 'select', options: INTERP, value: c.interp }] : []),
        { id: 'ripple', label: '리플 편집(뒤 클립 밀기·당기기)', type: 'checkbox', value: true },
      ],
      html: '<p class="hint">20% = 5배 느린 슬로 모션. 느리게 할 때 [광학 흐름]을 고르면 사이 프레임을 움직임으로 만들어 부드럽습니다(물체가 가려지는 곳은 일그러질 수 있음).</p>',
    });
    if (!v) return;
    const old = c.speed, oldEnd = c.start + c.dur;
    c.speed = clamp(v.pct / 100, 0.1, 10);
    if (v.interp) c.interp = v.interp;
    c.dur = Math.min(c.dur * old / c.speed, maxDurOf(c));
    if (v.ripple) shiftAfter(c.track, oldEnd, c.start + c.dur - oldEnd, c);
    commit();
    toast(`속도 ${Math.round(c.speed * 100)}% · 길이 ${c.dur.toFixed(2)}초`);
  }

  // ---------- 버튼 ----------
  const on = (id, fn) => $(id).addEventListener('click', fn);
  $('vImport').addEventListener('change', async (e) => { const fs = [...e.target.files]; e.target.value = ''; await importFiles(fs); });
  on('vAddText', async () => {
    const v = await dialog({ title: '🔤 글자 넣기', fields: [{ id: 'text', label: '내용', type: 'textarea', value: '제목을 입력하세요' }, { id: 'dur', label: '길이(초)', type: 'number', min: 0.5, max: 600, step: 0.5, value: 3 }] });
    if (!v || !v.text.trim()) return;
    const dur = v.dur || 3;
    const c = addClip({ type: 'text', name: '글자: ' + v.text.split('\n')[0].slice(0, 12), text: v.text, dur, start: t, track: freeTrack('v', t, dur) });
    applyPreset(c, 'fadeIn'); commit();
  });
  on('vAddColor', () => addClip({ type: 'color', name: '단색 배경', dur: 3, start: t, fill: '#3355ff', track: freeTrack('v', t, 3) }));
  on('vAddGallery', async () => {
    const items = (await app.gallery.all()).sort((a, b) => b.created - a.created).slice(0, 30);
    if (!items.length) { toast('갤러리가 비어 있습니다'); return; }
    const v = await dialog({ title: '🖼 갤러리에서 넣기', fields: [{ id: 'n', label: '최근 몇 장', type: 'number', min: 1, max: items.length, value: Math.min(5, items.length) }, { id: 'each', label: '한 장당 초', type: 'number', min: 0.5, max: 60, step: 0.5, value: 3 }], html: '<p class="hint">최근 그림부터 V1 트랙 끝에 차례로 이어 붙이고 켄 번스(천천히 확대)를 넣습니다.</p>' });
    if (!v) return;
    let start = trackEnd('V1');
    for (const it of items.slice(0, v.n).reverse()) {
      const m = await addMediaBlob(it.blob, it.prompt ? it.prompt.slice(0, 20) : '갤러리', 'image', false);
      const c = newClip({ type: 'image', mediaId: m.id, name: m.name, start, dur: v.each, track: 'V1' });
      P.clips.push(c); applyPreset(c, 'kenBurns'); c.fadeIn = 0.3; start += v.each; selId = c.id;
    }
    commit(); toast('갤러리 그림을 이어 붙였습니다');
  });
  on('vPlay', () => (playing ? stop() : play()));
  on('vHome', () => { stop(); seek(0); });
  on('vPrev', () => { stop(); seek(Math.round((t - frame()) * P.fps) / P.fps); });
  on('vNext', () => { stop(); seek(Math.round((t + frame()) * P.fps) / P.fps); });
  on('vSplit', split); on('vDup', duplicate); on('vDel', () => remove(false)); on('vRippleDel', () => remove(true));
  on('vTrimIn', () => rippleTrim('in')); on('vTrimOut', () => rippleTrim('out'));
  on('vUp', () => moveTrack(1)); on('vDown', () => moveTrack(-1));
  on('vUndo', () => stepUndo(undo, redo) || toast('더 되돌릴 것이 없습니다'));
  on('vRedo', () => stepUndo(redo, undo) || toast('다시 할 것이 없습니다'));
  on('vExport', exportVideo); on('vFrame', exportFrame);
  on('vDeselect', () => { selId = null; renderTimeline(); renderProps(); renderGraph(); });
  on('vProject', () => { selId = null; renderTimeline(); renderProps(); if (!app.ui.panel) app.toggleUI('panel'); });
  on('vSpeed', speedDialog);
  on('vEase', () => easeKeys('ease')); on('vEaseIn', () => easeKeys('in')); on('vEaseOut', () => easeKeys('out'));
  on('vLinear', () => easeKeys('linear')); on('vHold', () => easeKeys('hold'));
  on('vAddV', () => { const id = addTrack('v'); commit(); toast(`${id} 트랙을 만들었습니다`); });
  on('vAddA', () => { const id = addTrack('a'); commit(); toast(`${id} 트랙을 만들었습니다`); });
  on('vDelTrack', () => {
    const before = P.tracks.length;
    P.tracks = P.tracks.filter((x) => x.id === 'V1' || x.id === 'A1' || P.clips.some((c) => c.track === x.id));
    commit(); toast(before - P.tracks.length ? `빈 트랙 ${before - P.tracks.length}개를 지웠습니다` : '지울 빈 트랙이 없습니다');
  });
  on('vDuck', autoDuck);
  on('vDuckClear', () => { let n = 0; for (const c of P.clips) if (c.duck && c.duck.length) { c.duck = []; n++; } commit(); toast(n ? `클립 ${n}개의 더킹을 지웠습니다` : '더킹 키프레임이 없습니다'); });
  on('vZebra', () => { zebra = !zebra; redraw(); toast(zebra ? '얼룩말 켬: 100 IRE(가장 밝음)에 닿은 곳을 빗금으로 표시합니다(저장·내보내기에는 안 들어감)' : '얼룩말 끔'); });
  on('vNew', () => {
    if (P.clips.length && !confirm('지금 영상 프로젝트를 비울까요? (↶ 되돌리기 가능)')) return;
    stop(); P.clips = []; P.tracks = newTracks(); selId = null; t = 0; commit();
  });
  $('vTC').addEventListener('keydown', (e) => { if (e.key === 'Enter') { const v = parseTC(e.target.value); if (isFinite(v)) { stop(); seek(v); e.target.blur(); } else toast('예: 1.2 · 0:01.2 · 00:00:01:06'); } });
  $('vTC').addEventListener('change', (e) => { const v = parseTC(e.target.value); if (isFinite(v)) seek(v); });
  $('vZoom').addEventListener('input', (e) => { pps = +e.target.value; renderTimeline(); });
  canvas.addEventListener('click', (e) => {
    if (trackPick) { placePick(e); return; }
    playing ? stop() : play();
  });

  // ---------- 효과 넣기 (파티클·빛나는 선·3D 카메라·조명) ----------
  function addGen(type, extra) {
    const dur = 5;
    const c = addClip({ type, dur, start: t, track: freeTrack('v', t, dur), ...extra });
    if (type === 'saber') { c.blend = 'screen'; commit(); }
    if (!app.ui.panel) app.toggleUI('panel');
    return c;
  }
  on('vAddParticles', async () => {
    const v = await dialog({ title: '✨ 파티클 넣기', fields: [{ id: 'preset', label: '종류', type: 'select', options: Object.entries(PARTICLE_PRESETS).map(([k, p]) => [k, p.ko]), value: 'snow' }] });
    if (!v) return;
    addGen('particles', { name: PARTICLE_PRESETS[v.preset].ko.replace(/^\S+\s/, '') + ' 파티클', pt: particleParams(v.preset) });
  });
  on('vAddSaber', async () => {
    const v = await dialog({ title: '⚔ 빛나는 선 넣기', fields: [{ id: 'shape', label: '모양', type: 'select', options: SABER_SHAPES, value: 'line' }, { id: 'glow', label: '빛 색', type: 'color', value: '#2a8cff' }, { id: 'text', label: '글자(글자 테두리일 때)', value: 'NEON' }] });
    if (!v) return;
    addGen('saber', { name: '빛나는 선', sb: { ...SABER_DEFAULT, shape: v.shape, glow: v.glow, text: (v.text || 'NEON').slice(0, 40) } });
  });
  on('vAddCam', () => {
    const c = addGen('camera', { name: '3D 카메라' });
    if (!P.clips.some((x) => x.l3d)) toast('3D 카메라를 넣었습니다. 움직일 클립을 골라 [🧊 3D 레이어]를 켜세요', 4000);
    return c;
  });
  on('vTrackHelp', () => dialog({ title: '📍 트래킹·흔들림 보정', okText: '닫기', html: '<ol class="hint"><li>영상 클립을 고르고 오른쪽 [📍 트래킹·흔들림 보정] 칸을 폅니다.</li><li>[＋ 추적점 추가] → 미리보기에서 따라갈 곳(무늬·모서리·글자처럼 뚜렷한 곳)을 누릅니다.</li><li>[▶ 앞으로 분석] — 재생 위치부터 클립 끝까지 따라갑니다. 놓치면 그 자리에서 점을 다시 찍고 이어서 분석하세요. <kbd>Esc</kbd> = 멈춤.</li><li>쓰기: ⓐ [추적점에 효과] 모자이크·흐림·검은 상자 ⓑ 글자·사진·파티클·빛나는 선을 고르고 [🔗 트래킹 따라가기] ⓒ [흔들림 보정] 켜기(추적점 2개면 회전도 보정).</li></ol>' }));
  on('vAddLight', () => addGen('light', { name: '3D 조명', fill: '#ffffff', lightI: 1, amb: 0.3, tf: { ...BASE, x: -300, y: -250, z: -400 } }));

  // ---------- 트래킹: 점 찍기·분석 ----------
  let trackPick = null, trackJob = null;
  function startPick(c, k) {
    if (playing) stop();
    trackPick = { id: c.id, k };
    canvas.classList.add('picking');
    toast('미리보기 화면에서 따라갈 곳(무늬·모서리가 뚜렷한 곳)을 누르세요', 4000);
    renderProps();
  }
  function placePick(e) {
    const c = P.clips.find((x) => x.id === trackPick.id); const k = trackPick.k;
    trackPick = null; canvas.classList.remove('picking');
    if (!c || !c.trackers[k]) { renderProps(); return; }
    if (t < c.start || t >= c.start + c.dur) { toast('재생 위치를 이 클립 위로 옮긴 뒤 점을 찍으세요'); renderProps(); return; }
    const r = canvas.getBoundingClientRect();
    const sx = ((e.clientX - r.left) / r.width) * P.w, sy = ((e.clientY - r.top) / r.height) * P.h;
    putPoint(c, k, sx, sy);
  }
  function putPoint(c, k, sx, sy) { // 화면 좌표 → 원본 좌표(u, v)로 저장
    const local = t - c.start;
    const M = clipMatrix(c, local, transformAt(c, local)).inverse();
    const q = M.transformPoint(new DOMPoint(sx, sy));
    const { dw, dh } = dispSize(c);
    const u = q.x / dw + 0.5, v = q.y / dh + 0.5;
    if (u < 0 || u > 1 || v < 0 || v > 1) { toast('영상 밖입니다. 영상 위를 누르세요'); renderProps(); return false; }
    const m = mediaOf(c); const fs = c.srcFps || (m && m.fps) || 30;
    const ts = (Math.floor(srcTime(c, local) * fs + 1e-6) + 0.5) / fs; // 보이는 프레임의 가운데 시각
    c.trackers[k].pts = setPoint(c.trackers[k].pts, ts, u, v);
    commit();
    toast('점을 찍었습니다. ▶ 앞으로 분석을 누르세요');
    return true;
  }
  async function analyzeTracker(c, k) {
    const m = mediaOf(c), tk = c.trackers[k];
    if (!m || !m.el || !tk) return;
    if (playing) stop();
    const fs = c.srcFps || m.fps || 30;
    const local = clamp(t - c.start, 0, c.dur);
    let f = Math.floor(srcTime(c, local) * fs + 1e-6);
    const fEnd = Math.floor(Math.min(m.dur, srcTime(c, c.dur)) * fs - 1e-6);
    const at = (fr) => (fr + 0.5) / fs;
    const p0 = tk.pts.length ? pointAt(tk.pts, at(f)) : null;
    if (!p0) { toast('먼저 📍 점 찍기로 따라갈 곳을 고르세요'); return; }
    trackJob = { id: c.id, k, cancel: false };
    lastTrackResult = null;
    renderProps();
    const bar = $('vProgress'); bar.hidden = false; bar.value = 0;
    let prev = toGray(await grab(m, at(f)));
    let x = p0.u * prev.w, y = p0.v * prev.h;
    tk.pts = setPoint(tk.pts, at(f), p0.u, p0.v);
    const opt = { patch: Math.round(prev.w / 64), search: Math.round(prev.w / (tk.fast ? 10 : 20)) };
    let n = 0, lost = null;
    const total = Math.max(1, fEnd - f);
    try {
      while (f < fEnd && !trackJob.cancel) {
        f++;
        const cur = toGray(await grab(m, at(f)));
        const r = trackStep(prev, cur, x, y, opt);
        if (r.flat) { lost = '무늬가 없는 곳이라 따라갈 수 없습니다. 모서리·글자처럼 뚜렷한 곳을 고르세요'; break; }
        if (r.score < 0.6) { lost = `${at(f).toFixed(2)}초(원본)에서 점을 놓쳤습니다(가려짐·흐림·너무 빠름). 거기서 점을 다시 찍고 이어서 분석하세요`; break; }
        x = r.x; y = r.y; prev = cur; n++;
        tk.pts.push([+at(f).toFixed(4), +(x / cur.w).toFixed(5), +(y / cur.h).toFixed(5)]);
        if (n % 5 === 0) { bar.value = (n / total) * 100; lastTrackScore = r.score; await new Promise((res) => setTimeout(res, 0)); }
      }
    } finally {
      bar.hidden = true;
      const cancelled = trackJob.cancel;
      trackJob = null;
      commit();
      toast(lost || (cancelled ? `분석을 멈췄습니다 (${n}프레임)` : `추적 완료: ${n}프레임`), lost ? 5000 : 2500);
      lastTrackResult = { frames: n, lost: !!lost, cancelled };
    }
  }
  let lastTrackScore = 0, lastTrackResult = null;

  window.addEventListener('keydown', (e) => {
    if (currentTab() !== 'video' || typing(e) || document.querySelector('.modalBack')) return;
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (e.key === 'F9') { e.preventDefault(); easeKeys(mod && e.shiftKey ? 'out' : e.shiftKey ? 'in' : 'ease'); return; }
    if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? stepUndo(redo, undo) : stepUndo(undo, redo); return; }
    if (mod && k === 'y') { e.preventDefault(); stepUndo(redo, undo); return; }
    if (mod && k === 'd') { e.preventDefault(); duplicate(); return; }
    if (mod && k === 'r') { e.preventDefault(); speedDialog(); return; }
    if (mod) return;
    const step = e.shiftKey ? 0.1 : frame();
    if (e.altKey && (k === 'arrowright' || k === 'arrowleft')) { e.preventDefault(); nudge(k === 'arrowright' ? step : -step); return; }
    if (e.code === 'Space') { e.preventDefault(); playing ? stop() : play(); }
    else if (k === 's') split();
    else if (k === 'q') rippleTrim('in');
    else if (k === 'w') rippleTrim('out');
    else if (k === 'v') setTool('select');
    else if (k === 'b') setTool('ripple');
    else if (k === 'n') setTool('rolling');
    else if (k === 'y') setTool('slip');
    else if (k === 'c') setTool('razor');
    else if (k === 'delete' || k === 'backspace') { e.preventDefault(); remove(e.shiftKey); }
    else if (k === 'escape') { if (trackJob) { trackJob.cancel = true; return; } if (trackPick) { trackPick = null; canvas.classList.remove('picking'); renderProps(); return; } selId = null; renderTimeline(); renderProps(); renderGraph(); }
    else if (k === 'home') { stop(); seek(0); }
    else if (k === 'end') { stop(); seek(totalDur()); }
    else if (k === 'arrowright') { e.preventDefault(); stop(); seek(Math.round((t + step) * 1e4) / 1e4); }
    else if (k === 'arrowleft') { e.preventDefault(); stop(); seek(Math.max(0, Math.round((t - step) * 1e4) / 1e4)); }
  });
  onTab((name) => { if (name !== 'video' && playing && !exporting) stop(); if (name === 'video') requestAnimationFrame(() => { renderGraph(); updateScopes(); }); });

  // ---------- 시작: 저장본 복원 ----------
  (async () => {
    try { db = await openDB(); } catch { db = null; }
    try {
      const s = localStorage.getItem(LS);
      if (s) {
        const p = migrate(JSON.parse(s));
        if (p) P = { ...P, ...p };
        const need = new Set([...P.clips.map((c) => c.mediaId), ...P.clips.map((c) => c.lum && c.lum.lutId)].filter(Boolean));
        const missing = [];
        for (const id of need) {
          const rec = await dbOp('readonly', (st) => st.get(id));
          if (rec && rec.blob) { const m = { id, blob: rec.blob, kind: rec.kind, name: rec.name }; try { await loadElement(m); media.set(id, m); detectFps(m); } catch { missing.push(id); } }
          else missing.push(id);
        }
        if (missing.length) {
          P.clips = P.clips.filter((c) => !missing.includes(c.mediaId));
          P.clips.forEach((c) => { if (missing.includes(c.lum.lutId)) { c.lum.lutId = null; c.lum.lutName = ''; } });
          toast('저장 공간에서 사라진 파일이 있어 해당 클립을 뺐습니다', 4000);
        }
      }
    } catch { /* 깨진 저장본 무시 */ }
    lastState = JSON.stringify(P);
    applyProjectUI(); renderTimeline(); renderProps(); seek(0);
  })();

  return {
    importFiles, addMediaBlob, exportVideo, autoDuck,
    _state: () => ({ clips: P.clips.map((c) => ({ name: c.name, type: c.type, track: c.track, start: +c.start.toFixed(3), dur: +c.dur.toFixed(3), trimIn: +c.trimIn.toFixed(3), speed: c.speed, interp: c.interp, kf: Object.keys(c.anim).length > 0, preset: c.preset, matte: c.matte, role: c.role, duck: (c.duck || []).length, l3d: !!c.l3d, follow: c.follow ? c.follow.k : null, trk: (c.trackers || []).map((tk) => tk.pts.length) })), tracks: P.tracks.map((x) => x.id), t, w: P.w, h: P.h, fps: P.fps, sel: sel()?.name || null, undo: undo.length, playing, exporting: !!exporting, total: totalDur(), tool }),
    _select: (name) => { const c = P.clips.find((x) => x.name === name); selId = c ? c.id : null; renderTimeline(); renderProps(); renderGraph(); },
    _seek: (x) => { stop(); return seek(x); },
    _pixel: (x, y) => [...ctx.getImageData(x, y, 1, 1).data],
    _clip: (name) => JSON.parse(JSON.stringify(P.clips.find((x) => x.name === name) || null)),
    _set: (name, patch) => { const c = P.clips.find((x) => x.name === name); Object.assign(c, JSON.parse(JSON.stringify(patch))); commit(); return seek(t); },
    _setLast: (patch) => { Object.assign(P.clips[P.clips.length - 1], JSON.parse(JSON.stringify(patch))); commit(); return seek(t); },
    _transform: (name, local) => transformAt(P.clips.find((x) => x.name === name), local),
    _value: (name, pr, local) => valueAt(P.clips.find((x) => x.name === name), pr, local),
    _speed: (name, pr, local) => speedAt(P.clips.find((x) => x.name === name), pr, local),
    _lastExport: () => lastExport,
    _setPPS: (v) => { pps = v; renderTimeline(); },
    _scopes: () => { updateScopes(true); return lastScopes; },
    _graph: () => ({ prop: G.prop, sel: G.sel, mode: G.mode }),
    _vfx: { interpolate },
    _gain: (name, local) => clipGain(P.clips.find((x) => x.name === name), local),
    _particles: () => lastParticleCount,
    _last3d: () => last3d,
    _putPoint: (name, k, sx, sy) => { const c = P.clips.find((x) => x.name === name); return putPoint(c, k, sx, sy); },
    _analyze: (name, k) => analyzeTracker(P.clips.find((x) => x.name === name), k),
    _trackResult: () => lastTrackResult,
    _trackerScreen: (name, k, time) => { const c = P.clips.find((x) => x.name === name); return trackerScreen(c, k, time - c.start); },
    _followOffset: (name, time) => followOffset(P.clips.find((x) => x.name === name), time),
    _stab: (name, time) => { const c = P.clips.find((x) => x.name === name); return stabFor(c, time - c.start); },
    _camPose: (cam) => { const p = Comp3D.camPose(P.w, P.h, cam); return { pos: p.pos.toArray().map((v) => +v.toFixed(2)), fov: +p.fov.toFixed(3) }; },
    _graphPt: (i) => { const g = gGeom(); const k = g.keys[i]; const r = gc.getBoundingClientRect(); return k ? { x: r.left + g.tx(k.t), y: r.top + g.vy(k.v) } : null; },
  };
}
