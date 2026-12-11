// 모션 트래킹(점 하나 따라가기)과 흔들림 보정 계산 — 화면·DOM 없이 숫자만 다룬다(단위 시험 가능)
// 방식: 앞 프레임의 점 주변 작은 조각(패치)을 다음 프레임의 찾기 범위 안에서 ZNCC(정규화 상관)로 가장 닮은 곳을 찾는다.
//       점수가 낮으면(가려짐·흐림·너무 빠름) '놓침'으로 멈춘다.

/** canvas/ImageData → 회색조(밝기) 배열. 폭이 maxW 보다 크면 줄인다 */
export function toGray(src, maxW = 640) {
  let img;
  if (src.data && src.width) img = src;
  else {
    const s = Math.min(1, maxW / (src.width || 1));
    const w = Math.max(8, Math.round(src.width * s)), h = Math.max(8, Math.round(src.height * s));
    const c = (typeof OffscreenCanvas !== 'undefined') ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(src, 0, 0, w, h);
    img = x.getImageData(0, 0, w, h);
  }
  const { width: w, height: h, data: d } = img;
  const g = new Float32Array(w * h);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = 0.2126 * d[j] + 0.7152 * d[j + 1] + 0.0722 * d[j + 2];
  return { w, h, g };
}

/**
 * 한 프레임 추적. A·B = toGray 결과, (x, y) = A 에서의 점(픽셀).
 * opts.patch = 조각 반지름(px), opts.search = 찾는 범위 반지름(px)
 * 반환 { x, y, score } — score 는 -1~1 (1 = 똑같음)
 */
export function trackStep(A, B, x, y, opts = {}) {
  const R = opts.patch ?? 10, S = opts.search ?? 32;
  const xi = Math.round(x), yi = Math.round(y);
  if (xi - R < 0 || yi - R < 0 || xi + R >= A.w || yi + R >= A.h) return { x, y, score: -1 };
  // 조각(평균 빼고 크기 1로)
  const n = (2 * R + 1) * (2 * R + 1);
  const T = new Float32Array(n);
  let m = 0, k = 0;
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { const v = A.g[(yi + dy) * A.w + xi + dx]; T[k++] = v; m += v; }
  m /= n;
  let tv = 0; for (let i = 0; i < n; i++) { T[i] -= m; tv += T[i] * T[i]; }
  const tn = Math.sqrt(tv);
  if (tn < 1e-3 * n) return { x, y, score: -1, flat: true }; // 무늬가 없는 곳(벽·하늘)은 추적 불가
  const W = 2 * S + 1;
  const sc = new Float32Array(W * W).fill(-2);
  let best = -2, bx = 0, by = 0;
  for (let oy = -S; oy <= S; oy++) {
    const cy = yi + oy; if (cy - R < 0 || cy + R >= B.h) continue;
    for (let ox = -S; ox <= S; ox++) {
      const cx = xi + ox; if (cx - R < 0 || cx + R >= B.w) continue;
      let sum = 0, sum2 = 0, cr = 0; k = 0;
      for (let dy = -R; dy <= R; dy++) {
        const row = (cy + dy) * B.w + cx;
        for (let dx = -R; dx <= R; dx++) { const v = B.g[row + dx]; sum += v; sum2 += v * v; cr += T[k++] * v; }
      }
      const varB = sum2 - (sum * sum) / n;
      const s = varB > 1e-6 ? cr / (tn * Math.sqrt(varB)) : -1;
      sc[(oy + S) * W + ox + S] = s;
      if (s > best) { best = s; bx = ox; by = oy; }
    }
  }
  // 소수점 위치(포물선 맞춤)
  const at = (ox, oy) => (Math.abs(ox) <= S && Math.abs(oy) <= S ? sc[(oy + S) * W + ox + S] : -2);
  const sub = (l, c, r) => { const d = l - 2 * c + r; return l > -2 && r > -2 && d < 0 ? Math.max(-0.5, Math.min(0.5, (l - r) / (2 * d))) : 0; };
  const fx = sub(at(bx - 1, by), best, at(bx + 1, by)), fy = sub(at(bx, by - 1), best, at(bx, by + 1));
  return { x: xi + bx + fx + (x - xi), y: yi + by + fy + (y - yi), score: best };
}

/** 추적점 목록 [[원본시각, u, v], ...] 에서 시각 ts 의 위치 (선형 보간, 범위 밖은 끝 값) */
export function pointAt(pts, ts) {
  if (!pts || !pts.length) return null;
  if (ts <= pts[0][0]) return { u: pts[0][1], v: pts[0][2] };
  const last = pts[pts.length - 1];
  if (ts >= last[0]) return { u: last[1], v: last[2] };
  let lo = 0, hi = pts.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (pts[mid][0] <= ts) lo = mid; else hi = mid; }
  const a = pts[lo], b = pts[hi], f = (ts - a[0]) / Math.max(1e-9, b[0] - a[0]);
  return { u: a[1] + (b[1] - a[1]) * f, v: a[2] + (b[2] - a[2]) * f };
}

/** 점 하나를 시각 ts 에 넣는다(그 뒤 점들은 지움 — 여기서부터 다시 분석) */
export function setPoint(pts, ts, u, v) {
  const keep = pts.filter((p) => p[0] < ts - 1e-4);
  keep.push([+ts.toFixed(4), +u.toFixed(5), +v.toFixed(5)]);
  return keep;
}

/**
 * 흔들림 보정 변환 (클립 안쪽 픽셀 좌표). a = 기준점 A 의 위치 함수, b = 두 번째 점(회전 보정, 없으면 null)
 * 반환 { tx, ty, rot, ax, ay } : 그릴 때 translate(ax,ay) → rotate(rot) → translate(-현재A) 를 하면 기준 프레임에 고정된다.
 */
export function stabilizeAt(Aref, Anow, Bref = null, Bnow = null) {
  if (!Aref || !Anow) return null;
  let rot = 0;
  if (Bref && Bnow) {
    const a0 = Math.atan2(Bref.y - Aref.y, Bref.x - Aref.x), a1 = Math.atan2(Bnow.y - Anow.y, Bnow.x - Anow.x);
    rot = a0 - a1;
    while (rot > Math.PI) rot -= 2 * Math.PI;
    while (rot < -Math.PI) rot += 2 * Math.PI;
  }
  return { ax: Aref.x, ay: Aref.y, nx: Anow.x, ny: Anow.y, rot, tx: Aref.x - Anow.x, ty: Aref.y - Anow.y };
}

/** 화면 가장자리가 비지 않게 필요한 확대 배율 (움직임 최대치 기준) */
export function autoZoom(offsets, W, H) {
  let mx = 0, my = 0, mr = 0;
  for (const o of offsets) { if (!o) continue; mx = Math.max(mx, Math.abs(o.tx)); my = Math.max(my, Math.abs(o.ty)); mr = Math.max(mr, Math.abs(o.rot)); }
  const zr = mr ? Math.abs(Math.cos(mr)) + Math.abs(Math.sin(mr)) * Math.max(W / H, H / W) : 1;
  return Math.min(2, Math.max(1, zr, (W / 2 + mx) / (W / 2), (H / 2 + my) / (H / 2)));
}

/** 모자이크: 이미지의 사각 영역을 block px 크기로 뭉갠다 */
export function pixelate(img, x0, y0, w, h, block) {
  const { width: W, height: H, data: d } = img;
  const b = Math.max(2, Math.round(block));
  const xa = Math.max(0, Math.floor(x0)), ya = Math.max(0, Math.floor(y0)), xb = Math.min(W, Math.ceil(x0 + w)), yb = Math.min(H, Math.ceil(y0 + h));
  for (let by = ya; by < yb; by += b) for (let bx = xa; bx < xb; bx += b) {
    const ex = Math.min(xb, bx + b), ey = Math.min(yb, by + b);
    let r = 0, g = 0, bl = 0, a = 0, n = 0;
    for (let y = by; y < ey; y++) for (let x = bx; x < ex; x++) { const i = (y * W + x) * 4; r += d[i]; g += d[i + 1]; bl += d[i + 2]; a += d[i + 3]; n++; }
    r /= n; g /= n; bl /= n; a /= n;
    for (let y = by; y < ey; y++) for (let x = bx; x < ex; x++) { const i = (y * W + x) * 4; d[i] = r; d[i + 1] = g; d[i + 2] = bl; d[i + 3] = a; }
  }
  return img;
}
