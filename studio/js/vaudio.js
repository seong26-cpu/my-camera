// 영상 편집용 소리 계산 (인터넷·AI 모델 없음)
//  - 파일의 소리 읽기(decodeAudioData)
//  - 말소리 찾기(VAD): 전화 음성 대역(300~3400Hz) 에너지가 바닥 잡음보다 충분히 크면 '말'로 본다
//  - 자동 더킹: 대사가 나오는 동안 음악 볼륨을 줄이는 키프레임 만들기 (프리미어 Essential Sound 와 같은 설정: 민감도·줄이기 dB·페이드 ms)
//  - 내보내기용 소리 섞기(OfflineAudioContext)

const cache = new Map(); // mediaId → Promise<AudioBuffer|null>
export function decodeMedia(id, blob) {
  if (!cache.has(id)) {
    cache.set(id, (async () => {
      try {
        const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
        const ctx = new OAC(2, 48000, 48000);
        return await ctx.decodeAudioData(await blob.arrayBuffer());
      } catch { return null; } // 소리 없는 영상·지원하지 않는 형식
    })());
  }
  return cache.get(id);
}
export function forgetMedia(id) { cache.delete(id); }

// RBJ 2차 필터 계수
function biquad(type, f, sr, q = Math.SQRT1_2) {
  const w = (2 * Math.PI * f) / sr, c = Math.cos(w), al = Math.sin(w) / (2 * q);
  let b0, b1, b2;
  if (type === 'hp') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = (1 + c) / 2; } else { b0 = (1 - c) / 2; b1 = 1 - c; b2 = (1 - c) / 2; }
  const a0 = 1 + al, a1 = -2 * c, a2 = 1 - al;
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}
function filt(x, k) {
  const [b0, b1, b2, a1, a2] = k; const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) { const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; }
  return y;
}

// 말소리 구간 [[시작초, 끝초], …] (원본 파일 기준 시간)
export function detectSpeech(buf, { sensitivity = 6, minMs = 150, gapMs = 300 } = {}) {
  const sr = buf.sampleRate, n = buf.length;
  const mono = new Float32Array(n);
  for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) mono[i] += d[i] / buf.numberOfChannels; }
  const band = filt(filt(mono, biquad('hp', 300, sr)), biquad('lp', 3400, sr));
  const hop = Math.round(sr * 0.02); // 20ms 칸
  const db = [];
  for (let i = 0; i + hop <= n; i += hop) {
    let s = 0; for (let j = i; j < i + hop; j++) s += band[j] * band[j];
    db.push(10 * Math.log10(s / hop + 1e-12));
  }
  if (!db.length) return [];
  const sorted = [...db].sort((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length * 0.1)];
  const margin = 22 - Math.min(10, Math.max(1, sensitivity)) * 1.8; // 민감도 1 → 20dB 위, 10 → 4dB 위
  const thr = Math.max(floor + margin, -55);
  const segs = [];
  let start = -1;
  db.forEach((v, i) => {
    if (v > thr) { if (start < 0) start = i; }
    else if (start >= 0) { segs.push([start, i]); start = -1; }
  });
  if (start >= 0) segs.push([start, db.length]);
  const merged = [];
  for (const [a, b] of segs.map(([a, b]) => [a * 0.02, b * 0.02])) {
    const last = merged[merged.length - 1];
    if (last && a - last[1] <= gapMs / 1000) last[1] = b; else merged.push([a, b]);
  }
  return merged.filter(([a, b]) => b - a >= minMs / 1000);
}

// 대사 클립 구간 → 타임라인 시간
export function toTimeline(c, segs) {
  const out = [];
  for (const [a, b] of segs) {
    const ta = c.start + (a - c.trimIn) / c.speed, tb = c.start + (b - c.trimIn) / c.speed;
    const s = Math.max(c.start, ta), e = Math.min(c.start + c.dur, tb);
    if (e > s) out.push([s, e]);
  }
  return out;
}

// 음악 클립의 더킹 키프레임 [{t: 클립 안 초, g: 배율}]
export function duckKeys(music, tlSegs, { reduceDb = -15, fadeMs = 800 } = {}) {
  const f = fadeMs / 1000, g = Math.pow(10, reduceDb / 20);
  const segs = tlSegs.map(([a, b]) => [a - music.start, b - music.start]).filter(([a, b]) => b > -f && a < music.dur + f).sort((x, y) => x[0] - y[0]);
  const merged = [];
  for (const s of segs) { const last = merged[merged.length - 1]; if (last && s[0] - f <= last[1] + f) last[1] = Math.max(last[1], s[1]); else merged.push([...s]); }
  const keys = [];
  for (const [a, b] of merged) keys.push({ t: a - f, g: 1 }, { t: a, g }, { t: b, g }, { t: b + f, g: 1 });
  return keys.map((k) => ({ t: +k.t.toFixed(3), g: +k.g.toFixed(4) }));
}
export function duckGain(keys, local) {
  if (!keys || !keys.length) return 1;
  if (local <= keys[0].t) return keys[0].g;
  for (let i = 1; i < keys.length; i++) {
    if (local <= keys[i].t) { const a = keys[i - 1], b = keys[i]; return a.g + (b.g - a.g) * ((local - a.t) / Math.max(1e-6, b.t - a.t)); }
  }
  return keys[keys.length - 1].g;
}

// 내보내기: 타임라인 소리를 한 번에 섞는다. gainAt(c, local) 는 볼륨·페이드·더킹을 합친 값
export async function renderMix(items, from, end, gainAt, sampleRate = 48000) {
  const len = Math.max(1, Math.ceil((end - from) * sampleRate));
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const ctx = new OAC(2, len, sampleRate);
  for (const { c, buf } of items) {
    const s = Math.max(c.start, from), e = Math.min(c.start + c.dur, end);
    if (e <= s || !buf) continue;
    const src = ctx.createBufferSource(); src.buffer = buf; src.playbackRate.value = c.speed;
    const gn = ctx.createGain();
    const step = 0.02;
    gn.gain.setValueAtTime(gainAt(c, s - c.start), s - from);
    for (let tt = s + step; tt <= e; tt += step) gn.gain.linearRampToValueAtTime(gainAt(c, tt - c.start), tt - from);
    src.connect(gn); gn.connect(ctx.destination);
    const offset = c.trimIn + (s - c.start) * c.speed;
    if (offset >= buf.duration) continue;
    src.start(s - from, offset, Math.min(buf.duration - offset, (e - s) * c.speed));
  }
  return ctx.startRendering();
}
