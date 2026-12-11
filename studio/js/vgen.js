// 영상 생성 효과: 파티클(눈·비·불꽃·불·연기·꽃가루·거품·반짝이)과 빛나는 선(Saber 스타일)
// 모두 "시간 → 그림" 순수 함수라서 어느 프레임으로 건너뛰어도 같은 그림이 나온다(프레임 정확 내보내기와 맞음).

// ---------- 난수 (입자 번호 i, 항목 k, 씨앗 s → 0~1) ----------
function rnd(i, k, s) {
  let h = (i * 374761393 + k * 668265263 + s * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// 화면 1280 폭 기준 값 (화면 크기에 맞춰 배율)
export const PARTICLE_PRESETS = {
  snow: { ko: '❄ 눈', area: 'top', dir: 90, spread: 20, speed: 60, gravity: 0, wind: 10, life: 12, rate: 60, size: 4, color: '#ffffff', color2: '#dde8ff', shape: 'soft', wobble: 25, fade: 0.1 },
  rain: { ko: '🌧 비', area: 'top', dir: 100, spread: 2, speed: 900, gravity: 0, wind: 0, life: 1.2, rate: 300, size: 1.5, color: '#b8d0ff', color2: '#ffffff', shape: 'streak', wobble: 0, fade: 0.05, alpha: 0.6 },
  sparks: { ko: '✨ 불꽃 튀기', area: 'point', dir: -90, spread: 120, speed: 350, gravity: 500, wind: 0, life: 1.4, rate: 120, size: 2.5, color: '#ffe08a', color2: '#ff5a1f', shape: 'streak', glow: true, fade: 0.3 },
  fire: { ko: '🔥 불', area: 'bottomPoint', dir: -90, spread: 25, speed: 140, gravity: -60, wind: 0, life: 1.1, rate: 160, size: 26, color: '#ffd040', color2: '#ff3000', shape: 'soft', glow: true, shrink: true, fade: 0.5 },
  smoke: { ko: '💨 연기', area: 'bottomPoint', dir: -90, spread: 30, speed: 60, gravity: -10, wind: 20, life: 5, rate: 25, size: 50, color: '#9a9a9a', color2: '#5a5a5a', shape: 'soft', grow: 3, fade: 0.5, alpha: 0.35 },
  confetti: { ko: '🎉 꽃가루', area: 'top', dir: 90, spread: 40, speed: 150, gravity: 120, wind: 0, life: 6, rate: 50, size: 10, color: '#ff4d6d', color2: '#ffd23f', shape: 'rect', multi: true, wobble: 30, fade: 0.1 },
  bubbles: { ko: '🫧 거품', area: 'bottom', dir: -90, spread: 10, speed: 80, gravity: 0, wind: 0, life: 8, rate: 15, size: 18, color: '#cfefff', color2: '#ffffff', shape: 'ring', wobble: 15, fade: 0.15 },
  stars: { ko: '⭐ 반짝이', area: 'screen', dir: 0, spread: 0, speed: 0, gravity: 0, wind: 0, life: 2, rate: 40, size: 6, color: '#fff6c0', color2: '#ffffff', shape: 'star', glow: true, twinkle: true, fade: 0.5 },
};
export const PARTICLE_DEFAULT = { preset: 'snow', amount: 1, speedK: 1, sizeK: 1, lifeK: 1, color: '#ffffff', color2: '#dde8ff', wind: 10, gravity: 0, ex: 0, ey: 0, ew: 1, seed: 1, prewarm: true };
export function particleParams(preset) {
  const p = PARTICLE_PRESETS[preset] || PARTICLE_PRESETS.snow;
  return { ...PARTICLE_DEFAULT, preset, color: p.color, color2: p.color2, wind: p.wind, gravity: p.gravity };
}

const MAX_PARTICLES = 4000;
/**
 * 파티클 그리기. x 는 화면 가운데가 (0,0) 인 좌표계.
 * emitterAt(birthLocal) → {x, y} : 태어난 순간의 방출 위치 이동(트래킹 따라가기). 없으면 0.
 * 반환: 그린 입자 수
 */
export function drawParticles(x, pt, local, W, H, emitterAt = null) {
  const P = PARTICLE_PRESETS[pt.preset] || PARTICLE_PRESETS.snow;
  const k = W / 1280;
  const rate = Math.max(0.1, P.rate * (pt.amount ?? 1));
  const lifeMax = P.life * (pt.lifeK ?? 1) * 1.3;
  const T = local + (pt.prewarm ? lifeMax : 0);
  const iEnd = Math.floor(T * rate);
  let iStart = Math.max(0, Math.floor((T - lifeMax) * rate));
  if (iEnd - iStart > MAX_PARTICLES) iStart = iEnd - MAX_PARTICLES;
  const seed = pt.seed | 0;
  const speedK = pt.speedK ?? 1, sizeK = pt.sizeK ?? 1;
  const g = (pt.gravity ?? P.gravity) * k, wind = (pt.wind ?? P.wind) * k;
  const ex = (pt.ex || 0) * W / 2, ey = (pt.ey || 0) * H / 2, ewK = pt.ew ?? 1;
  const palette = ['#ff4d6d', '#ffd23f', '#3ec1d3', '#7bd389', '#9b5de5', '#ff8c42'];
  x.save();
  const A0 = x.globalAlpha;
  if (P.glow) x.globalCompositeOperation = 'lighter';
  let n = 0;
  for (let i = iStart; i <= iEnd; i++) {
    const born = i / rate;
    const life = P.life * (pt.lifeK ?? 1) * (0.7 + 0.6 * rnd(i, 1, seed));
    const age = T - born;
    if (age < 0 || age > life) continue;
    const u = age / life;
    // 태어난 자리
    let x0, y0;
    const r2 = rnd(i, 2, seed), r3 = rnd(i, 3, seed);
    switch (P.area) {
      case 'top': x0 = (r2 - 0.5) * W * 1.15 * ewK; y0 = -H / 2 - 20 * k; break;
      case 'bottom': x0 = (r2 - 0.5) * W * 1.1 * ewK; y0 = H / 2 + 20 * k; break;
      case 'screen': x0 = (r2 - 0.5) * W * ewK; y0 = (r3 - 0.5) * H; break;
      case 'bottomPoint': x0 = (r2 - 0.5) * 160 * k * ewK; y0 = H * 0.3; break;
      default: x0 = (r2 - 0.5) * 20 * k * ewK; y0 = (r3 - 0.5) * 20 * k;
    }
    x0 += ex; y0 += ey;
    if (emitterAt) { const o = emitterAt(born - (pt.prewarm ? lifeMax : 0)); if (o) { x0 += o.x; y0 += o.y; } }
    const ang = ((P.dir + P.spread * (rnd(i, 4, seed) - 0.5)) * Math.PI) / 180;
    const sp = P.speed * k * speedK * (0.6 + 0.8 * rnd(i, 5, seed));
    const vx = Math.cos(ang) * sp, vy = Math.sin(ang) * sp;
    let px = x0 + vx * age + 0.5 * wind * age * age;
    const py = y0 + vy * age + 0.5 * g * age * age;
    if (P.wobble) px += Math.sin(age * 1.7 + rnd(i, 6, seed) * 6.28) * P.wobble * k;
    if (px < -W / 2 - 200 * k || px > W / 2 + 200 * k || py < -H / 2 - 300 * k || py > H / 2 + 300 * k) continue;
    // 모양·색
    let size = P.size * k * sizeK * (0.6 + 0.8 * rnd(i, 7, seed));
    if (P.shrink) size *= 1 - u * 0.8;
    if (P.grow) size *= 1 + u * (P.grow - 1);
    const f = P.fade || 0.1;
    let a = (P.alpha ?? 1) * Math.min(1, u / f, (1 - u) / f);
    if (P.twinkle) a *= 0.5 + 0.5 * Math.sin(age * 9 + rnd(i, 8, seed) * 6.28);
    if (a <= 0.01 || size <= 0.1) continue;
    const col = P.multi ? palette[Math.floor(rnd(i, 9, seed) * palette.length)] : (rnd(i, 9, seed) < 0.5 || P.shrink ? mix(pt.color, pt.color2, P.shrink ? u : 0) : pt.color2);
    x.globalAlpha = a * A0;
    x.fillStyle = col; x.strokeStyle = col;
    switch (P.shape) {
      case 'streak': {
        const vx2 = vx + wind * age, vy2 = vy + g * age, vl = Math.hypot(vx2, vy2) || 1;
        const len = Math.min(60 * k, vl * 0.03 + size * 2);
        x.lineWidth = size; x.lineCap = 'round';
        x.beginPath(); x.moveTo(px, py); x.lineTo(px - (vx2 / vl) * len, py - (vy2 / vl) * len); x.stroke();
        break;
      }
      case 'rect': {
        const rot = age * (2 + rnd(i, 10, seed) * 4) + rnd(i, 11, seed) * 6.28;
        x.save(); x.translate(px, py); x.rotate(rot); x.scale(1, Math.abs(Math.cos(rot * 1.3)) + 0.2);
        x.fillRect(-size / 2, -size / 4, size, size / 2); x.restore();
        break;
      }
      case 'ring': x.lineWidth = Math.max(1, size * 0.12); x.beginPath(); x.arc(px, py, size / 2, 0, 6.283); x.stroke(); x.globalAlpha = a * A0 * 0.15; x.fill(); break;
      case 'star': star(x, px, py, size); break;
      default: { // 부드러운 점
        const gr = x.createRadialGradient(px, py, 0, px, py, size);
        gr.addColorStop(0, col); gr.addColorStop(1, hexA(col, 0));
        x.fillStyle = gr; x.beginPath(); x.arc(px, py, size, 0, 6.283); x.fill();
      }
    }
    n++;
  }
  x.restore();
  return n;
}
function star(x, cx, cy, r) {
  x.beginPath();
  for (let j = 0; j < 8; j++) { const rr = j % 2 ? r * 0.25 : r * 1.4; const a = (j * Math.PI) / 4; x.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); }
  x.closePath(); x.fill();
}
function hex2(h) { const n = parseInt(String(h).replace('#', '').slice(0, 6), 16) || 0; return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function hexA(h, a) { const [r, g, b] = hex2(h); return `rgba(${r},${g},${b},${a})`; }
function mix(a, b, u) { const A = hex2(a), B = hex2(b); return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * u)).join(',')})`; }

// ---------- 빛나는 선 (Saber 스타일) ----------
export const SABER_SHAPES = [['line', '직선 (광선검)'], ['rect', '사각 테두리'], ['circle', '원'], ['wave', '물결선'], ['text', '글자 테두리']];
export const SABER_DEFAULT = { shape: 'line', text: 'NEON', size: 160, x1: -400, y1: 120, x2: 400, y2: -120, w: 600, h: 320, rad: 200, core: '#ffffff', glow: '#2a8cff', width: 8, glowSize: 1, intensity: 1, flicker: 0.15, grow: 0.8, start: 0, end: 1, wave: 40 };

function saberPath(sb) {
  const p = new Path2D();
  let len = 0;
  switch (sb.shape) {
    case 'rect': p.rect(-sb.w / 2, -sb.h / 2, sb.w, sb.h); len = 2 * (sb.w + sb.h); break;
    case 'circle': p.arc(0, 0, sb.rad, -Math.PI / 2, Math.PI * 1.5); len = 2 * Math.PI * sb.rad; break;
    case 'wave': {
      const n = 64; let px = 0, py = 0;
      for (let j = 0; j <= n; j++) {
        const u = j / n, xx = sb.x1 + (sb.x2 - sb.x1) * u, yy = sb.y1 + (sb.y2 - sb.y1) * u + Math.sin(u * Math.PI * 4) * sb.wave;
        if (j) { p.lineTo(xx, yy); len += Math.hypot(xx - px, yy - py); } else p.moveTo(xx, yy);
        px = xx; py = yy;
      }
      break;
    }
    default: p.moveTo(sb.x1, sb.y1); p.lineTo(sb.x2, sb.y2); len = Math.hypot(sb.x2 - sb.x1, sb.y2 - sb.y1);
  }
  return { p, len: Math.max(1, len) };
}
/** 빛나는 선. 반환: 이번 프레임 밝기 배율(시험용) */
export function drawSaber(x, sb, local) {
  const s = { ...SABER_DEFAULT, ...sb };
  const prog = s.grow > 0 ? Math.min(1, Math.max(0, local / s.grow)) : 1;
  const fl = s.flicker > 0 ? 1 - s.flicker * 0.5 * (0.5 + 0.5 * Math.sin(local * 47) * Math.sin(local * 23 + 1)) : 1;
  const I = s.intensity * fl;
  const passes = [[s.width * s.glowSize * 7, 0.18, s.width * s.glowSize * 4], [s.width * s.glowSize * 3, 0.4, s.width * s.glowSize * 1.6], [s.width * 1.5, 0.85, 2]];
  x.save();
  const A0 = x.globalAlpha;
  x.globalCompositeOperation = 'lighter';
  x.lineCap = 'round'; x.lineJoin = 'round';
  const baseFilter = x.filter && x.filter !== 'none' ? x.filter + ' ' : '';
  if (s.shape === 'text') {
    x.font = `bold ${s.size}px sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
    const tw = x.measureText(s.text).width + s.size;
    if (prog < 1) { x.beginPath(); x.rect(-tw / 2, -s.size, tw * prog, s.size * 2); x.clip(); } // 글자는 왼쪽부터 드러나기
    const stroke = (w, a, blur, col) => { x.filter = baseFilter + (blur > 0.5 ? `blur(${blur}px)` : 'none'); x.globalAlpha = A0 * Math.min(1, a * I); x.strokeStyle = col; x.lineWidth = w; x.strokeText(s.text, 0, 0); };
    for (const [w, a, b] of passes) stroke(w, a, b, s.glow);
    stroke(Math.max(1, s.width * 0.5), 1, 0, s.core);
  } else {
    const { p, len } = saberPath(s);
    const a0 = Math.min(s.start, s.end), a1 = Math.max(s.start, s.end);
    const vis = (a1 - a0) * prog;
    if (vis < 1) { x.setLineDash([Math.max(0.001, vis * len), len * 2]); x.lineDashOffset = -a0 * len; }
    const stroke = (w, a, blur, col) => { x.filter = baseFilter + (blur > 0.5 ? `blur(${blur}px)` : 'none'); x.globalAlpha = A0 * Math.min(1, a * I); x.strokeStyle = col; x.lineWidth = w; x.stroke(p); };
    if (vis > 0) {
      for (const [w, a, b] of passes) stroke(w, a, b, s.glow);
      stroke(Math.max(1, s.width * 0.55), 1, 0, s.core);
    }
  }
  x.restore();
  return I;
}
