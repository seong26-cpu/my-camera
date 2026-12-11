// 포토샵식 조정·필터 (픽셀 직접 계산 → 모든 브라우저에서 같은 결과)
// 각 필터: (ImageData, params) => ImageData (새 객체 또는 같은 객체)

const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

function rgb2hsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0; const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  return [h, s, l];
}
function hue2rgb(p, q, t) { if (t < 0) t += 1; if (t > 1) t -= 1; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; }
function hsl2rgb(h, s, l) {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  return [hue2rgb(p, q, h + 1 / 3) * 255, hue2rgb(p, q, h) * 255, hue2rgb(p, q, h - 1 / 3) * 255];
}

function perPixel(img, fn) {
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    const o = fn(d[i], d[i + 1], d[i + 2], i);
    d[i] = clamp(o[0]); d[i + 1] = clamp(o[1]); d[i + 2] = clamp(o[2]);
  }
  return img;
}
function lut(img, table) { // 0~255 대응표를 R,G,B에 같이
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) { d[i] = table[d[i]]; d[i + 1] = table[d[i + 1]]; d[i + 2] = table[d[i + 2]]; }
  return img;
}

// 상자 흐림 3번 ≈ 가우시안 흐림 (알파 포함, 미리 곱한 색으로 계산해 가장자리 번짐 방지)
function boxBlurH(src, dst, w, h, r) {
  const iarr = 1 / (r + r + 1);
  const cl = (x) => (x < 0 ? 0 : x >= w ? w - 1 : x);
  for (let y = 0; y < h; y++) {
    const base = y * w;
    for (let c = 0; c < 4; c++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += src[(base + cl(k)) * 4 + c];
      for (let x = 0; x < w; x++) {
        dst[(base + x) * 4 + c] = sum * iarr;
        sum += src[(base + cl(x + r + 1)) * 4 + c] - src[(base + cl(x - r)) * 4 + c];
      }
    }
  }
}
function boxBlurV(src, dst, w, h, r) {
  const iarr = 1 / (r + r + 1);
  const cl = (y) => (y < 0 ? 0 : y >= h ? h - 1 : y);
  for (let x = 0; x < w; x++) {
    for (let c = 0; c < 4; c++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += src[(cl(k) * w + x) * 4 + c];
      for (let y = 0; y < h; y++) {
        dst[(y * w + x) * 4 + c] = sum * iarr;
        sum += src[(cl(y + r + 1) * w + x) * 4 + c] - src[(cl(y - r) * w + x) * 4 + c];
      }
    }
  }
}
export function blurData(img, radius) {
  const r = Math.max(1, Math.round(radius));
  const { width: w, height: h, data } = img;
  const a = new Float32Array(data.length), b = new Float32Array(data.length);
  for (let i = 0; i < data.length; i += 4) { const al = data[i + 3] / 255; a[i] = data[i] * al; a[i + 1] = data[i + 1] * al; a[i + 2] = data[i + 2] * al; a[i + 3] = data[i + 3]; }
  const rr = Math.max(1, Math.round(r / 1.7)); // 3번 겹치면 반지름이 커지므로 나눔
  for (let k = 0; k < 3; k++) { boxBlurH(a, b, w, h, rr); boxBlurV(b, a, w, h, rr); }
  for (let i = 0; i < data.length; i += 4) {
    const al = a[i + 3];
    data[i + 3] = clamp(al);
    if (al > 0) { const k = 255 / al; data[i] = clamp(a[i] * k); data[i + 1] = clamp(a[i + 1] * k); data[i + 2] = clamp(a[i + 2] * k); }
  }
  return img;
}

function convolve(img, k, div = 1, bias = 0) {
  const { width: w, height: h, data } = img;
  const src = new Uint8ClampedArray(data);
  const n = Math.sqrt(k.length) | 0, half = n >> 1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0;
    for (let ky = 0; ky < n; ky++) for (let kx = 0; kx < n; kx++) {
      const sx = Math.min(w - 1, Math.max(0, x + kx - half)), sy = Math.min(h - 1, Math.max(0, y + ky - half));
      const i = (sy * w + sx) * 4, wt = k[ky * n + kx];
      r += src[i] * wt; g += src[i + 1] * wt; b += src[i + 2] * wt;
    }
    const i = (y * w + x) * 4;
    data[i] = clamp(r / div + bias); data[i + 1] = clamp(g / div + bias); data[i + 2] = clamp(b / div + bias);
  }
  return img;
}

// 메뉴에 나오는 순서대로. params: 대화 상자 입력칸 정의
export const FILTERS = {
  brightnessContrast: {
    name: '밝기/대비', group: '조정',
    params: [{ id: 'b', label: '밝기', type: 'range', min: -100, max: 100, value: 0 }, { id: 'c', label: '대비', type: 'range', min: -100, max: 100, value: 0 }],
    run(img, { b, c }) {
      const f = (259 * (c * 2.55 + 255)) / (255 * (259 - c * 2.55));
      const t = new Uint8ClampedArray(256);
      for (let v = 0; v < 256; v++) t[v] = clamp(f * (v + b * 2.55 - 128) + 128);
      return lut(img, t);
    },
  },
  hueSat: {
    name: '색조/채도', group: '조정',
    params: [{ id: 'h', label: '색조', type: 'range', min: -180, max: 180, value: 0 }, { id: 's', label: '채도', type: 'range', min: -100, max: 100, value: 0 }, { id: 'l', label: '밝기', type: 'range', min: -100, max: 100, value: 0 }],
    run(img, { h, s, l }) {
      return perPixel(img, (r, g, b) => {
        let [hh, ss, ll] = rgb2hsl(r, g, b);
        hh = (hh + h / 360 + 1) % 1;
        ss = Math.min(1, Math.max(0, s >= 0 ? ss + (1 - ss) * ss * (s / 100) * 1.5 : ss * (1 + s / 100)));
        ll = Math.min(1, Math.max(0, l >= 0 ? ll + (1 - ll) * (l / 100) : ll * (1 + l / 100)));
        return hsl2rgb(hh, ss, ll);
      });
    },
  },
  levels: {
    name: '레벨', group: '조정',
    params: [{ id: 'black', label: '검정점', type: 'range', min: 0, max: 250, value: 0 }, { id: 'white', label: '흰점', type: 'range', min: 5, max: 255, value: 255 }, { id: 'gamma', label: '중간톤(감마)', type: 'range', min: 0.2, max: 3, step: 0.05, value: 1 }],
    run(img, { black, white, gamma }) {
      const t = new Uint8ClampedArray(256), span = Math.max(1, white - black);
      for (let v = 0; v < 256; v++) t[v] = clamp(255 * Math.pow(Math.min(1, Math.max(0, (v - black) / span)), 1 / gamma));
      return lut(img, t);
    },
  },
  curves: {
    name: '곡선(어둡게·밝게 S자)', group: '조정',
    params: [{ id: 'shadow', label: '어두운 부분', type: 'range', min: -60, max: 60, value: 0 }, { id: 'mid', label: '중간', type: 'range', min: -60, max: 60, value: 0 }, { id: 'high', label: '밝은 부분', type: 'range', min: -60, max: 60, value: 0 }],
    run(img, { shadow, mid, high }) {
      // 0,64,128,192,255 다섯 점을 부드럽게 잇는 곡선
      const ys = [0, 64 + shadow, 128 + mid, 192 + high, 255], xs = [0, 64, 128, 192, 255];
      const t = new Uint8ClampedArray(256);
      for (let v = 0; v < 256; v++) {
        let k = 0; while (k < 3 && v > xs[k + 1]) k++;
        const u = (v - xs[k]) / (xs[k + 1] - xs[k]);
        const p0 = ys[Math.max(0, k - 1)], p1 = ys[k], p2 = ys[k + 1], p3 = ys[Math.min(4, k + 2)];
        t[v] = clamp(0.5 * ((2 * p1) + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (-p0 + 3 * p1 - 3 * p2 + p3) * u * u * u));
      }
      return lut(img, t);
    },
  },
  temperature: {
    name: '색온도/틴트', group: '조정',
    params: [{ id: 't', label: '따뜻하게 ↔ 차갑게', type: 'range', min: -100, max: 100, value: 0 }, { id: 'g', label: '초록 ↔ 자주', type: 'range', min: -100, max: 100, value: 0 }],
    run(img, { t, g }) { return perPixel(img, (r, gg, b) => [r + t * 0.6, gg - g * 0.5, b - t * 0.6]); },
  },
  vibrance: {
    name: '활기(바이브런스)', group: '조정',
    params: [{ id: 'v', label: '양', type: 'range', min: -100, max: 100, value: 30 }],
    run(img, { v }) {
      const k = v / 100;
      return perPixel(img, (r, g, b) => { // 채도가 낮은 색일수록 많이 올린다(피부색 보호)
        const [h, s, l] = rgb2hsl(r, g, b);
        const s2 = k >= 0 ? s + k * (1 - s) * 0.6 : s * (1 + k);
        return hsl2rgb(h, Math.min(1, Math.max(0, s2)), l);
      });
    },
  },
  grayscale: { name: '흑백', group: '조정', params: [], run: (img) => perPixel(img, (r, g, b) => { const y = 0.299 * r + 0.587 * g + 0.114 * b; return [y, y, y]; }) },
  sepia: { name: '세피아', group: '조정', params: [], run: (img) => perPixel(img, (r, g, b) => [r * 0.393 + g * 0.769 + b * 0.189, r * 0.349 + g * 0.686 + b * 0.168, r * 0.272 + g * 0.534 + b * 0.131]) },
  invert: { name: '반전', group: '조정', params: [], run: (img) => perPixel(img, (r, g, b) => [255 - r, 255 - g, 255 - b]) },
  posterize: {
    name: '포스터화', group: '조정',
    params: [{ id: 'n', label: '단계 수', type: 'range', min: 2, max: 16, value: 4 }],
    run(img, { n }) { const t = new Uint8ClampedArray(256); const s = 255 / (n - 1); for (let v = 0; v < 256; v++) t[v] = Math.round(Math.round(v / s) * s); return lut(img, t); },
  },
  threshold: {
    name: '한계값(흑/백)', group: '조정',
    params: [{ id: 't', label: '기준', type: 'range', min: 1, max: 254, value: 128 }],
    run(img, { t }) { return perPixel(img, (r, g, b) => { const y = 0.299 * r + 0.587 * g + 0.114 * b >= t ? 255 : 0; return [y, y, y]; }); },
  },
  blur: {
    name: '가우시안 흐림', group: '필터',
    params: [{ id: 'r', label: '반지름(px)', type: 'range', min: 1, max: 40, value: 4 }],
    run: (img, { r }) => blurData(img, r),
  },
  sharpen: {
    name: '언샵 마스크(선명하게)', group: '필터',
    params: [{ id: 'amount', label: '양 %', type: 'range', min: 10, max: 300, value: 100 }, { id: 'r', label: '반지름(px)', type: 'range', min: 1, max: 10, value: 1 }],
    run(img, { amount, r }) {
      const blurred = blurData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), r).data;
      const d = img.data, k = amount / 100;
      for (let i = 0; i < d.length; i += 4) { d[i] = clamp(d[i] + (d[i] - blurred[i]) * k); d[i + 1] = clamp(d[i + 1] + (d[i + 1] - blurred[i + 1]) * k); d[i + 2] = clamp(d[i + 2] + (d[i + 2] - blurred[i + 2]) * k); }
      return img;
    },
  },
  noise: {
    name: '노이즈 추가', group: '필터',
    params: [{ id: 'a', label: '양', type: 'range', min: 1, max: 100, value: 20 }, { id: 'mono', label: '흑백 노이즈', type: 'checkbox', value: true }],
    run(img, { a, mono }) {
      let seed = 12345; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff - 0.5; }; // 같은 결과가 나오도록 고정 난수
      return perPixel(img, (r, g, b) => { if (mono) { const n = rnd() * a * 2.55; return [r + n, g + n, b + n]; } return [r + rnd() * a * 2.55, g + rnd() * a * 2.55, b + rnd() * a * 2.55]; });
    },
  },
  pixelate: {
    name: '모자이크', group: '필터',
    params: [{ id: 's', label: '칸 크기(px)', type: 'range', min: 2, max: 80, value: 12 }],
    run(img, { s }) {
      const { width: w, height: h, data: d } = img;
      for (let by = 0; by < h; by += s) for (let bx = 0; bx < w; bx += s) {
        let r = 0, g = 0, b = 0, a = 0, n = 0;
        for (let y = by; y < Math.min(h, by + s); y++) for (let x = bx; x < Math.min(w, bx + s); x++) { const i = (y * w + x) * 4; r += d[i]; g += d[i + 1]; b += d[i + 2]; a += d[i + 3]; n++; }
        r /= n; g /= n; b /= n; a /= n;
        for (let y = by; y < Math.min(h, by + s); y++) for (let x = bx; x < Math.min(w, bx + s); x++) { const i = (y * w + x) * 4; d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = a; }
      }
      return img;
    },
  },
  emboss: { name: '엠보스(돋을새김)', group: '필터', params: [], run: (img) => convolve(img, [-2, -1, 0, -1, 1, 1, 0, 1, 2], 1, 0) },
  edges: {
    name: '윤곽선 찾기', group: '필터', params: [],
    run(img) {
      const { width: w, height: h, data } = img;
      const g = new Float32Array(w * h);
      for (let i = 0, p = 0; i < data.length; i += 4, p++) g[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const at = (xx, yy) => g[Math.min(h - 1, Math.max(0, yy)) * w + Math.min(w - 1, Math.max(0, xx))];
        const gx = -at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1) + at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1);
        const gy = -at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1) + at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1);
        const v = 255 - clamp(Math.hypot(gx, gy));
        const i = (y * w + x) * 4; data[i] = data[i + 1] = data[i + 2] = v;
      }
      return img;
    },
  },
  vignette: {
    name: '비네트(가장자리 어둡게)', group: '필터',
    params: [{ id: 'a', label: '세기', type: 'range', min: 0, max: 100, value: 50 }, { id: 'size', label: '밝은 범위', type: 'range', min: 10, max: 100, value: 60 }],
    run(img, { a, size }) {
      const { width: w, height: h } = img;
      const cx = w / 2, cy = h / 2, maxd = Math.hypot(cx, cy), inner = size / 100;
      return perPixel(img, (r, g, b, i) => {
        const p = i / 4, x = p % w, y = (p / w) | 0;
        const d = Math.hypot(x - cx, y - cy) / maxd;
        const k = d <= inner ? 1 : 1 - (a / 100) * Math.pow((d - inner) / (1 - inner || 1), 2);
        return [r * k, g * k, b * k];
      });
    },
  },
};

export function applyFilter(img, key, params) {
  const f = FILTERS[key];
  if (!f) throw new Error('unknown filter ' + key);
  const p = {};
  for (const d of f.params) p[d.id] = params && params[d.id] != null ? params[d.id] : d.value;
  return f.run(img, p);
}

export const BLEND_MODES = [
  ['source-over', '표준'], ['multiply', '곱하기'], ['screen', '스크린'], ['overlay', '오버레이'], ['darken', '어둡게'], ['lighten', '밝게'],
  ['color-dodge', '색상 닷지'], ['color-burn', '색상 번'], ['hard-light', '하드 라이트'], ['soft-light', '소프트 라이트'], ['difference', '차이'],
  ['exclusion', '제외'], ['hue', '색조'], ['saturation', '채도'], ['color', '색상'], ['luminosity', '광도'],
];
