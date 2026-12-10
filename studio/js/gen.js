// ③ 이미지 생성: Pollinations Classic API (무료·키 없음)
// 문서: https://github.com/pollinations/pollinations/blob/master/APIDOCS.md
//  - GET https://image.pollinations.ai/prompt/{prompt}?width&height&seed&safe
//  - 최대 768×768 면적(비율 유지), 한 번에 1장·45초 간격, 초과 시 402(이미지) / 429(HEAD) + Retry-After
import { toast, download, stamp, blobToImage, showTab } from './util.js';

export const ENDPOINT = 'https://image.pollinations.ai/prompt/';
const GAP_MS = 45_000;
const TIMEOUT_MS = 150_000;
const LS_LAST = 'studio.gen.lastAt';
const LS_FORM = 'studio.gen.form';

export function buildUrl({ prompt, width, height, seed, safe }) {
  const q = new URLSearchParams({ width: String(width), height: String(height), seed: String(seed) });
  if (safe) q.set('safe', 'true');
  return ENDPOINT + encodeURIComponent(prompt) + '?' + q.toString();
}

export function initGen(app) {
  const $ = (id) => document.getElementById(id);
  const form = $('genForm');
  const btn = $('gGo');
  const status = $('gStatus');
  const result = $('gResult');
  const actions = $('gActions');
  let current = null; // { blob|null, url, prompt, seed, w, h }
  let busy = false;
  let waitTimer = 0;

  // 지난 입력 복원
  try {
    const f = JSON.parse(localStorage.getItem(LS_FORM) || 'null');
    if (f) { $('gPrompt').value = f.prompt || ''; $('gStyle').value = f.style || ''; $('gRatio').value = f.ratio || '768x768'; $('gRandom').checked = f.random !== false; $('gSafe').checked = !!f.safe; if (f.seed != null) $('gSeed').value = f.seed; }
  } catch {}
  const saveForm = () => { try { localStorage.setItem(LS_FORM, JSON.stringify({ prompt: $('gPrompt').value, style: $('gStyle').value, ratio: $('gRatio').value, random: $('gRandom').checked, safe: $('gSafe').checked, seed: +$('gSeed').value })); } catch {} };
  form.addEventListener('input', saveForm);

  const lastAt = () => { try { return +localStorage.getItem(LS_LAST) || 0; } catch { return 0; } };
  const setLastAt = (t) => { try { localStorage.setItem(LS_LAST, String(t)); } catch {} };
  let memLast = 0;
  const remaining = () => Math.max(0, Math.max(lastAt(), memLast) + GAP_MS - Date.now());

  function setStatus(msg, err = false) { status.textContent = msg; status.classList.toggle('err', err); }

  function tickWait(thenRun) {
    clearInterval(waitTimer);
    const upd = () => {
      const r = remaining();
      if (r <= 0) { clearInterval(waitTimer); $('gWait').textContent = ''; if (!busy) btn.disabled = false; if (thenRun) thenRun(); return; }
      $('gWait').textContent = `무료 엔진 간격 때문에 ${Math.ceil(r / 1000)}초 뒤 ${thenRun ? '자동으로 시작합니다' : '다시 만들 수 있습니다'}`;
    };
    waitTimer = setInterval(upd, 250); upd();
  }

  function params() {
    const text = $('gPrompt').value.trim();
    const style = $('gStyle').value;
    const prompt = [text, style].filter(Boolean).join(', ');
    const [w, h] = $('gRatio').value.split('x').map(Number);
    let seed = Math.floor(+$('gSeed').value) || 0;
    if ($('gRandom').checked) { seed = Math.floor(Math.random() * 2 ** 31); $('gSeed').value = seed; }
    return { text, prompt, width: w, height: h, seed, safe: $('gSafe').checked };
  }

  async function run(p) {
    busy = true; btn.disabled = true;
    const t0 = Date.now();
    memLast = t0; setLastAt(t0);
    setStatus(`그리는 중… (보통 10~60초) · seed ${p.seed}`);
    const url = buildUrl(p);
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    let blob = null, fallback = false;
    try {
      const res = await fetch(url, { signal: ctl.signal, mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (res.status === 402 || res.status === 429) {
        const ra = parseInt(res.headers.get('Retry-After') || '45', 10);
        memLast = Date.now() + (isFinite(ra) ? ra * 1000 : GAP_MS) - GAP_MS; setLastAt(memLast);
        throw new Error(`무료 사용 간격 초과(${res.status}). ${isFinite(ra) ? ra : 45}초 뒤 다시 시도하세요`);
      }
      if (res.status === 413) throw new Error('문장이 너무 깁니다 (16,000자 이하)');
      if (!res.ok) throw new Error(`엔진 응답 오류 ${res.status}`);
      const ct = res.headers.get('content-type') || '';
      blob = await res.blob();
      if (!ct.startsWith('image/') && !(blob.type || '').startsWith('image/')) throw new Error('그림이 아닌 응답이 왔습니다 (엔진 상태 확인 필요)');
    } catch (e) {
      clearTimeout(to);
      if (e.name === 'AbortError') { finish(); setStatus('시간이 너무 오래 걸려 멈췄습니다. 잠시 뒤 다시 시도하세요.', true); return; }
      if (e instanceof TypeError) fallback = true; // 브라우저 보안(CORS) 또는 네트워크 문제 → 그림 태그로 다시 시도
      else { finish(); setStatus('실패: ' + e.message, true); return; }
    }
    clearTimeout(to);
    if (fallback) {
      const ok = await new Promise((res) => {
        const img = new Image();
        img.referrerPolicy = 'no-referrer';
        img.onload = () => res(img); img.onerror = () => res(null);
        img.src = url;
      });
      finish();
      if (!ok) { setStatus('그림을 받지 못했습니다. 인터넷 연결 또는 엔진 상태를 확인하고 45초 뒤 다시 시도하세요.', true); return; }
      show({ blob: null, url, prompt: p.prompt, text: p.text, seed: p.seed, w: p.width, h: p.height }, ok);
      setStatus(`완료 (${((Date.now() - t0) / 1000).toFixed(0)}초). ⚠ 브라우저 보안 때문에 갤러리 자동 저장은 안 됩니다 — 그림을 길게 누르거나 오른쪽 클릭해서 저장하세요.`);
      return;
    }
    finish();
    const img = await blobToImage(blob);
    show({ blob, url, prompt: p.prompt, text: p.text, seed: p.seed, w: p.width, h: p.height }, img);
    await app.gallery.add(blob, { kind: 'gen', prompt: p.prompt, seed: p.seed, w: p.width, h: p.height });
    setStatus(`완료 (${((Date.now() - t0) / 1000).toFixed(0)}초) · 갤러리에 저장했습니다 · seed ${p.seed}`);
  }

  function finish() { busy = false; tickWait(null); }

  function show(item, img) {
    current = item;
    result.innerHTML = '';
    img.alt = item.prompt;
    result.appendChild(img);
    actions.hidden = false;
    $('gToPaint').disabled = $('gToScene').disabled = !item.blob;
    $('gDownload').textContent = item.blob ? '💾 저장' : '↗ 새 탭에서 열기';
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (busy) return;
    const p = params();
    if (!p.text) { setStatus('무엇을 그릴지 먼저 적어 주세요.', true); $('gPrompt').focus(); return; }
    saveForm();
    const r = remaining();
    if (r > 0) { btn.disabled = true; setStatus('잠시 기다렸다가 자동으로 시작합니다…'); tickWait(() => run(p)); return; }
    run(p);
  });

  $('gToPaint').addEventListener('click', async () => { if (current?.blob) { app.paint.addImageLayer(await blobToImage(current.blob), current.text || '생성 그림'); showTab('paint'); } });
  $('gToScene').addEventListener('click', async () => { if (current?.blob) { await app.scene.addImagePlane(current.blob, (current.text || '생성 그림').slice(0, 30)); showTab('scene'); } });
  $('gDownload').addEventListener('click', () => {
    if (!current) return;
    if (current.blob) download(current.blob, `gen-${stamp()}-seed${current.seed}.jpg`);
    else window.open(current.url, '_blank', 'noopener');
  });
  $('gAgain').addEventListener('click', () => { $('gRandom').checked = true; form.requestSubmit(); });

  if (remaining() > 0) { btn.disabled = true; tickWait(null); }

  function usePrompt(text, seed = null, append = false) {
    const ta = $('gPrompt');
    ta.value = append && ta.value.trim() ? ta.value.trim() + '\n' + text : text;
    if (seed != null) { $('gSeed').value = seed; $('gRandom').checked = false; }
    saveForm();
  }

  return { usePrompt, buildUrl, _remaining: remaining };
}
