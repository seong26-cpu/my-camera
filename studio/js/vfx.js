// 영상 효과 계산 (순수 JS, 인터넷 없음)
//  - Lumetri 색 보정: 노출·대비·밝은/어두운 영역·흰색/검정·색온도·색조·채도·활기·색 바퀴(Lift/Gamma/Gain)·.cube LUT
//  - Lumetri 스코프: Waveform(밝기, IRE 0~100) · RGB Parade · Histogram · Vectorscope(피부색 선 123°)
//  - 프레임 보간: 프레임 혼합(Frame Blending) · 광학 흐름(Optical Flow, 블록 매칭 + 양방향 와핑)
//  - 루마 매트용 밝기 → 투명도 변환

export const LUMETRI_DEFAULT = {
  exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0,
  temp: 0, tint: 0, sat: 100, vibrance: 0,
  liftH: 0, liftA: 0, gammaH: 0, gammaA: 0, gainH: 0, gainA: 0,
  lutId: null, lutName: '', lutAmt: 100,
};

export function lumetriNeutral(L) {
  if (!L) return true;
  for (const k of Object.keys(LUMETRI_DEFAULT)) {
    if (k === 'lutName' || k === 'lutAmt' || k.endsWith('H')) continue;
    if ((L[k] ?? LUMETRI_DEFAULT[k]) !== LUMETRI_DEFAULT[k]) return false;
  }
  return true;
}

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// 색상환 각도(도) → 회색을 뺀 색 방향 (합이 0 이 되게)
function wheel(h, a) {
  if (!a) return [0, 0, 0];
  const r = (Math.PI / 180) * h;
  const v = [Math.cos(r), Math.cos(r - (2 * Math.PI) / 3), Math.cos(r + (2 * Math.PI) / 3)];
  return v.map((x) => (x * a) / 100);
}

// 채널별 1차원 표(256칸)를 미리 만든다 → 화소마다 계산을 줄인다
function toneTables(L) {
  const p = { ...LUMETRI_DEFAULT, ...L };
  const ev = Math.pow(2, p.exposure);
  const con = 1 + p.contrast / 100;
  const wb = [1 + 0.2 * (p.temp / 100) + 0.08 * (p.tint / 100), 1 - 0.16 * (p.tint / 100), 1 - 0.2 * (p.temp / 100) + 0.08 * (p.tint / 100)];
  const lift = wheel(p.liftH, p.liftA).map((x) => x * 0.25), gam = wheel(p.gammaH, p.gammaA).map((x) => x * 0.5), gain = wheel(p.gainH, p.gainA).map((x) => x * 0.4);
  const tabs = [new Uint8ClampedArray(256), new Uint8ClampedArray(256), new Uint8ClampedArray(256)];
  for (let ch = 0; ch < 3; ch++) {
    for (let i = 0; i < 256; i++) {
      let v = Math.pow(Math.pow(i / 255, 2.2) * ev, 1 / 2.2) * wb[ch]; // 노출은 빛의 양(선형)으로 계산: +1 stop = 빛 2배
      v += (p.shadows / 100) * 0.3 * (1 - smooth(0, 0.6, v)) * Math.min(1, v * 4 + 0.2);
      v += (p.highlights / 100) * 0.3 * smooth(0.4, 1, v);
      v += (p.whites / 100) * 0.25 * smooth(0.7, 1.05, v);
      v += (p.blacks / 100) * 0.25 * (1 - smooth(0, 0.3, v));
      v = (v - 0.5) * con + 0.5;
      v = Math.min(1, Math.max(0, v));
      v = (1 + gain[ch]) * (v + lift[ch] * (1 - v));
      v = Math.pow(Math.min(1, Math.max(0, v)), 1 / Math.max(0.2, 1 + gam[ch]));
      tabs[ch][i] = Math.round(v * 255);
    }
  }
  return tabs;
}

// data: Uint8ClampedArray (RGBA). lut: parseCube 결과 또는 null
export function gradePixels(data, L, lut = null) {
  const p = { ...LUMETRI_DEFAULT, ...L };
  const [tr, tg, tb] = toneTables(p);
  const sat = p.sat / 100, vib = p.vibrance / 100;
  const doSat = sat !== 1 || vib !== 0;
  const amt = lut ? Math.min(1, Math.max(0, p.lutAmt / 100)) : 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    let r = tr[data[i]], g = tg[data[i + 1]], b = tb[data[i + 2]];
    if (doSat) {
      const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      const s0 = mx > 0 ? (mx - mn) / mx : 0;
      const k = sat * (1 + vib * (1 - s0)); // 활기: 덜 진한 색만 더 진하게
      r = y + (r - y) * k; g = y + (g - y) * k; b = y + (b - y) * k;
    }
    if (amt > 0) {
      const o = sampleCube(lut, r / 255, g / 255, b / 255);
      r += (o[0] * 255 - r) * amt; g += (o[1] * 255 - g) * amt; b += (o[2] * 255 - b) * amt;
    }
    data[i] = r; data[i + 1] = g; data[i + 2] = b; // Uint8ClampedArray 가 0~255 로 자른다
  }
}

// ---------- .cube LUT (Adobe/Resolve 공통 형식) ----------
export function parseCube(text) {
  let size = 0, min = [0, 0, 0], max = [1, 1, 1];
  const vals = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line[0] === '#') continue;
    const up = line.toUpperCase();
    if (up.startsWith('TITLE')) continue;
    if (up.startsWith('LUT_1D_SIZE')) throw new Error('1D LUT 는 지원하지 않습니다 (3D .cube 만)');
    if (up.startsWith('LUT_3D_SIZE')) { size = parseInt(line.split(/\s+/)[1], 10); continue; }
    if (up.startsWith('DOMAIN_MIN')) { min = line.split(/\s+/).slice(1, 4).map(Number); continue; }
    if (up.startsWith('DOMAIN_MAX')) { max = line.split(/\s+/).slice(1, 4).map(Number); continue; }
    const n = line.split(/\s+/).map(Number);
    if (n.length >= 3 && n.slice(0, 3).every(Number.isFinite)) vals.push(n[0], n[1], n[2]);
  }
  if (!(size >= 2 && size <= 129)) throw new Error('LUT_3D_SIZE 가 없거나 잘못되었습니다');
  if (vals.length !== size * size * size * 3) throw new Error(`LUT 값 개수가 맞지 않습니다 (${vals.length / 3}/${size ** 3})`);
  return { size, min, max, data: Float32Array.from(vals) };
}
export function sampleCube(lut, r, g, b) {
  const n = lut.size, d = lut.data;
  const f = (v, c) => Math.min(n - 1, Math.max(0, ((v - lut.min[c]) / (lut.max[c] - lut.min[c])) * (n - 1)));
  const x = f(r, 0), y = f(g, 1), z = f(b, 2);
  const x0 = Math.floor(x), y0 = Math.floor(y), z0 = Math.floor(z);
  const x1 = Math.min(n - 1, x0 + 1), y1 = Math.min(n - 1, y0 + 1), z1 = Math.min(n - 1, z0 + 1);
  const dx = x - x0, dy = y - y0, dz = z - z0;
  const at = (i, j, k, c) => d[(i + j * n + k * n * n) * 3 + c]; // R 가 가장 빨리 바뀜
  const out = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const c00 = at(x0, y0, z0, c) * (1 - dx) + at(x1, y0, z0, c) * dx;
    const c10 = at(x0, y1, z0, c) * (1 - dx) + at(x1, y1, z0, c) * dx;
    const c01 = at(x0, y0, z1, c) * (1 - dx) + at(x1, y0, z1, c) * dx;
    const c11 = at(x0, y1, z1, c) * (1 - dx) + at(x1, y1, z1, c) * dx;
    out[c] = (c00 * (1 - dy) + c10 * dy) * (1 - dz) + (c01 * (1 - dy) + c11 * dy) * dz;
  }
  return out;
}

// ---------- 루마 매트: 밝기를 투명도로 ----------
export function lumaToAlpha(data, invert = false) {
  for (let i = 0; i < data.length; i += 4) {
    const y = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
    const a = (data[i + 3] / 255) * (invert ? 1 - y : y);
    data[i + 3] = Math.round(a * 255);
  }
}

// ---------- 스코프 ----------
// BT.601 U·V (벡터스코프 표준 위치. 빨강 ≈ 103°, 피부색 선(I 축) = 123°)
const UV = (r, g, b) => [-0.14713 * r - 0.28886 * g + 0.436 * b, 0.615 * r - 0.51499 * g - 0.10001 * b];
export const SKIN_ANGLE = 123;
export function analyze(img) {
  const { data, width: w, height: h } = img;
  const n = w * h;
  let clipHi = 0, clipLo = 0, sumSat = 0, sx = 0, sy = 0, over75 = 0;
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const y = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
    hist[0][r]++; hist[1][g]++; hist[2][b]++; hist[3][y]++;
    if (y >= 250) clipHi++;
    if (y <= 5) clipLo++;
    const [u, v] = UV(r / 255, g / 255, b / 255);
    const s = Math.hypot(u, v);
    sumSat += s; sx += u; sy += v;
    if (s > 0.75 * 0.632) over75++; // 75% 색 막대의 빨강 크기(≈0.474) 밖
  }
  const ang = ((Math.atan2(sy, sx) * 180) / Math.PI + 360) % 360;
  return {
    clipHiPct: +((clipHi / n) * 100).toFixed(1), clipLoPct: +((clipLo / n) * 100).toFixed(1),
    avgSat: +(sumSat / n).toFixed(3), hueAngle: Math.round(ang), over75Pct: +((over75 / n) * 100).toFixed(1),
    lumaMax: maxIdx(hist[3]), lumaMin: minIdx(hist[3]), hist,
  };
}
const maxIdx = (h) => { for (let i = 255; i >= 0; i--) if (h[i]) return i; return 0; };
const minIdx = (h) => { for (let i = 0; i < 256; i++) if (h[i]) return i; return 0; };

export function drawWave(cv, img, kind = 'wave') {
  const x = cv.getContext('2d');
  const W = cv.width, H = cv.height, { data, width: w, height: h } = img;
  x.fillStyle = '#0d0d10'; x.fillRect(0, 0, W, H);
  const top = 8, bot = H - 12, span = bot - top;
  const out = x.createImageData(W, H);
  const o = out.data;
  const plot = (px, val, cr, cg, cb) => {
    const py = Math.round(bot - (val / 255) * span);
    if (px < 0 || px >= W || py < 0 || py >= H) return;
    const k = (py * W + px) * 4;
    o[k] = Math.min(255, o[k] + cr); o[k + 1] = Math.min(255, o[k + 1] + cg); o[k + 2] = Math.min(255, o[k + 2] + cb); o[k + 3] = 255;
  };
  if (kind === 'hist') {
    const a = analyze(img).hist;
    const peak = Math.max(1, ...a[0], ...a[1], ...a[2]);
    const cols = ['#ff5050', '#50ff70', '#5090ff'];
    x.globalCompositeOperation = 'lighter';
    for (let c = 0; c < 3; c++) {
      x.strokeStyle = cols[c]; x.beginPath();
      for (let i = 0; i < 256; i++) { const px = (i / 255) * (W - 1), py = bot - (Math.sqrt(a[c][i] / peak)) * span; i ? x.lineTo(px, py) : x.moveTo(px, py); }
      x.stroke();
    }
    x.globalCompositeOperation = 'source-over';
  } else {
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
      const i = (yy * w + xx) * 4, r = data[i], g = data[i + 1], b = data[i + 2];
      if (kind === 'parade') {
        const third = W / 3, px = Math.floor((xx / w) * third);
        plot(px, r, 70, 14, 14); plot(Math.floor(third + px), g, 14, 70, 14); plot(Math.floor(2 * third + px), b, 18, 30, 80);
      } else {
        const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        plot(Math.floor((xx / w) * W), y, 30, 60, 30);
      }
    }
    x.putImageData(out, 0, 0);
  }
  // 눈금: 0·50·100 IRE (화면의 0~255 를 0~100 으로 표시)
  x.fillStyle = '#9a9aa2'; x.font = '9px sans-serif'; x.strokeStyle = '#ffffff22';
  for (const ire of [0, 25, 50, 75, 100]) {
    const py = bot - (ire / 100) * span;
    x.beginPath(); x.moveTo(18, py + 0.5); x.lineTo(W, py + 0.5); x.stroke();
    x.fillText(String(ire), 1, py + 3);
  }
}

export function drawVector(cv, img) {
  const x = cv.getContext('2d');
  const W = cv.width, H = cv.height, cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - 6;
  const scale = R / 0.65;
  x.fillStyle = '#0d0d10'; x.fillRect(0, 0, W, H);
  const out = x.getImageData(0, 0, W, H), o = out.data;
  const { data } = img;
  for (let i = 0; i < data.length; i += 4) {
    const [u, v] = UV(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255);
    const px = Math.round(cx + u * scale), py = Math.round(cy - v * scale);
    if (px < 0 || px >= W || py < 0 || py >= H) continue;
    const k = (py * W + px) * 4;
    o[k] = Math.min(255, o[k] + 24); o[k + 1] = Math.min(255, o[k + 1] + 60); o[k + 2] = Math.min(255, o[k + 2] + 30);
  }
  x.putImageData(out, 0, 0);
  x.strokeStyle = '#ffffff30';
  x.beginPath(); x.arc(cx, cy, R, 0, Math.PI * 2); x.stroke();
  x.beginPath(); x.moveTo(cx - R, cy); x.lineTo(cx + R, cy); x.moveTo(cx, cy - R); x.lineTo(cx, cy + R); x.stroke();
  // 75% 색 막대 목표 칸
  const T = [['R', [0.75, 0, 0]], ['Mg', [0.75, 0, 0.75]], ['B', [0, 0, 0.75]], ['Cy', [0, 0.75, 0.75]], ['G', [0, 0.75, 0]], ['Yl', [0.75, 0.75, 0]]];
  x.font = '9px sans-serif'; x.fillStyle = '#c8c8d0'; x.strokeStyle = '#ffffff70';
  for (const [nm, c] of T) {
    const [u, v] = UV(...c);
    const px = cx + u * scale, py = cy - v * scale;
    x.strokeRect(px - 5, py - 5, 10, 10);
    x.fillText(nm, px + 7, py + 3);
  }
  // 피부색 선 (I 축, 123°)
  const a = (SKIN_ANGLE * Math.PI) / 180;
  x.strokeStyle = '#ffb07090'; x.setLineDash([4, 3]);
  x.beginPath(); x.moveTo(cx, cy); x.lineTo(cx + Math.cos(a) * R, cy - Math.sin(a) * R); x.stroke();
  x.setLineDash([]);
  x.fillStyle = '#ffb070'; x.fillText('피부색 선', cx + Math.cos(a) * R * 0.55 - 40, cy - Math.sin(a) * R * 0.55);
}

// ---------- 프레임 보간 ----------
// A, B: 같은 크기의 ImageData. alpha: 0(A)~1(B). mode: 'blend' | 'flow'
export function interpolate(A, B, alpha, mode = 'blend') {
  const w = A.width, h = A.height;
  const out = new ImageData(w, h);
  const a = A.data, b = B.data, o = out.data;
  if (mode !== 'flow') {
    for (let i = 0; i < o.length; i++) o[i] = a[i] + (b[i] - a[i]) * alpha;
    return out;
  }
  const fl = estimateFlow(A, B);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [fx, fy] = flowAt(fl, x, y);
      const ax = x - alpha * fx, ay = y - alpha * fy;
      const bx = x + (1 - alpha) * fx, by = y + (1 - alpha) * fy;
      const k = (y * w + x) * 4;
      for (let c = 0; c < 4; c++) o[k + c] = (1 - alpha) * sample(a, w, h, ax, ay, c) + alpha * sample(b, w, h, bx, by, c);
    }
  }
  return out;
}
function sample(d, w, h, x, y, c) {
  x = Math.min(w - 1, Math.max(0, x)); y = Math.min(h - 1, Math.max(0, y));
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
  const dx = x - x0, dy = y - y0;
  const p = (xx, yy) => d[(yy * w + xx) * 4 + c];
  return (p(x0, y0) * (1 - dx) + p(x1, y0) * dx) * (1 - dy) + (p(x0, y1) * (1 - dx) + p(x1, y1) * dx) * dy;
}
function gray(img, f) {
  const w = Math.max(8, Math.floor(img.width / f)), h = Math.max(8, Math.floor(img.height / f));
  const g = new Float32Array(w * h), d = img.data, W = img.width;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0, n = 0;
    for (let yy = y * f; yy < Math.min(img.height, (y + 1) * f); yy++) for (let xx = x * f; xx < Math.min(W, (x + 1) * f); xx++) { const i = (yy * W + xx) * 4; s += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; n++; }
    g[y * w + x] = n ? s / n : 0;
  }
  return { g, w, h };
}
function half(L) {
  const w = Math.max(4, L.w >> 1), h = Math.max(4, L.h >> 1), g = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (2 * y) * L.w + 2 * x;
    g[y * w + x] = (L.g[i] + L.g[Math.min(L.g.length - 1, i + 1)] + L.g[Math.min(L.g.length - 1, i + L.w)] + L.g[Math.min(L.g.length - 1, i + L.w + 1)]) / 4;
  }
  return { g, w, h };
}
function sad(A, B, bx, by, bs, dx, dy, best) {
  let s = 0;
  for (let y = by; y < by + bs; y++) {
    const yb = Math.min(B.h - 1, Math.max(0, y + dy));
    for (let x = bx; x < bx + bs; x++) {
      const xb = Math.min(B.w - 1, Math.max(0, x + dx));
      s += Math.abs(A.g[y * A.w + x] - B.g[yb * B.w + xb]);
    }
    if (s > best) return s; // 이미 더 나쁘면 그만
  }
  return s;
}
function match(A, B, bs, guess, R) {
  const nx = Math.ceil(A.w / bs), ny = Math.ceil(A.h / bs);
  const fx = new Float32Array(nx * ny), fy = new Float32Array(nx * ny), tex = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const bx = Math.min(i * bs, A.w - bs), by = Math.min(j * bs, A.h - bs);
    // 무늬가 있는 블록인지 (밋밋한 블록의 움직임은 믿을 수 없어 다듬기 때 표를 주지 않는다)
    let s1 = 0, s2 = 0;
    for (let y = Math.max(0, by); y < by + bs; y++) for (let x = Math.max(0, bx); x < bx + bs; x++) { const v = A.g[y * A.w + x]; s1 += v; s2 += v * v; }
    const nn = bs * bs, sd = Math.sqrt(Math.max(0, s2 / nn - (s1 / nn) ** 2));
    tex[j * nx + i] = sd > 4 ? 1 : 0;
    const g = guess ? guess(i, j) : [0, 0];
    let best = Infinity, bxv = g[0], byv = g[1];
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      const vx = g[0] + dx, vy = g[1] + dy;
      const pen = (Math.abs(vx) + Math.abs(vy)) * 0.5 * bs; // 비슷하면 움직임이 작은 쪽
      const s = sad(A, B, Math.max(0, bx), Math.max(0, by), bs, vx, vy, best - pen) + pen;
      if (s < best) { best = s; bxv = vx; byv = vy; }
    }
    fx[j * nx + i] = bxv; fy[j * nx + i] = byv;
  }
  return { fx: median(fx, tex, nx, ny), fy: median(fy, tex, nx, ny), nx, ny, bs };
}
// 무늬 있는 이웃끼리만 가운데값(median)으로 다듬는다 → 튀는 값은 없애고 작은 물체의 움직임은 지킨다
function median(f, tex, nx, ny) {
  const o = new Float32Array(f.length);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const v = []; // 밋밋한 블록은 무늬 있는 이웃을 따르고, 이웃도 없으면 멈춘 것(0)으로 본다
    for (let y = Math.max(0, j - 1); y <= Math.min(ny - 1, j + 1); y++) for (let x = Math.max(0, i - 1); x <= Math.min(nx - 1, i + 1); x++) if (tex[y * nx + x]) v.push(f[y * nx + x]);
    v.sort((a, b) => a - b);
    o[j * nx + i] = v.length ? v[v.length >> 1] : 0;
  }
  return o;
}
export function estimateFlow(A, B) {
  const f = Math.max(1, Math.round(A.width / 160)); // 계산은 가로 약 160 화소로 줄여서
  const a0 = gray(A, f), b0 = gray(B, f);
  const a1 = half(a0), b1 = half(b0);
  const coarse = match(a1, b1, 4, null, 8); // 거친 단계: 넓게 찾기
  const fine = match(a0, b0, 8, (i, j) => {
    const ci = Math.min(coarse.nx - 1, i), cj = Math.min(coarse.ny - 1, j);
    return [Math.round(coarse.fx[cj * coarse.nx + ci] * 2), Math.round(coarse.fy[cj * coarse.nx + ci] * 2)];
  }, 2); // 고운 단계: 주변만 다듬기
  return { ...fine, f, w: a0.w, h: a0.h };
}
function flowAt(fl, x, y) {
  // 원래 해상도 좌표 → 블록 중심 사이를 이중선형으로
  const gx = x / fl.f, gy = y / fl.f;
  const u = gx / fl.bs - 0.5, v = gy / fl.bs - 0.5;
  const i0 = Math.max(0, Math.min(fl.nx - 1, Math.floor(u))), j0 = Math.max(0, Math.min(fl.ny - 1, Math.floor(v)));
  const i1 = Math.min(fl.nx - 1, i0 + 1), j1 = Math.min(fl.ny - 1, j0 + 1);
  const du = Math.min(1, Math.max(0, u - i0)), dv = Math.min(1, Math.max(0, v - j0));
  const g = (arr) => (arr[j0 * fl.nx + i0] * (1 - du) + arr[j0 * fl.nx + i1] * du) * (1 - dv) + (arr[j1 * fl.nx + i0] * (1 - du) + arr[j1 * fl.nx + i1] * du) * dv;
  return [g(fl.fx) * fl.f, g(fl.fy) * fl.f];
}
