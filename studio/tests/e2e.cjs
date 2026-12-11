// 나의 아트 스튜디오 e2e 시험 (Playwright) — 서버 없이 route 로 파일 제공, 인터넷 요청은 모두 막고 센다
// node tests/e2e.cjs           웹판 (index.html + js 모듈)
// node tests/e2e.cjs --local   로컬판 (HTML 파일 하나, file://, 인터넷 차단 CSP, 인터넷 요청 0건 확인)
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '../..');
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-e2e-'));
const MODE = process.argv.includes('--local') || process.argv.includes('--offline') ? 'local' : 'web';
const BASE = MODE === 'local' ? 'file://' + path.join(ROOT, 'studio/local/art-studio.html') : 'https://studio.test/studio/';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };
console.log('대상:', { web: '웹판', local: '로컬판(HTML 하나, 인터넷 차단)' }[MODE]);

function png(w, h, rgb) {
  const crc = (b) => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } let x = 0xffffffff; for (const v of b) x = t[(x ^ v) & 255] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * (w * 3 + 1) + 1 + x * 3; raw[i] = rgb[0]; raw[i + 1] = rgb[1]; raw[i + 2] = rgb[2]; }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
// 16비트 모노 WAV: fn(초) → -1~1
function wav(sec, fn, sr = 48000) {
  const n = Math.round(sec * sr), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, fn(i / sr, rnd))) * 32000), 44 + i * 2);
  return b;
}

// 아주 작은 GLB(빨간 상자 + 위아래로 움직이는 동작 'move') 만들기
function glb() {
  const P = [-0.5,-0.5,-0.5, 0.5,-0.5,-0.5, 0.5,0.5,-0.5, -0.5,0.5,-0.5, -0.5,-0.5,0.5, 0.5,-0.5,0.5, 0.5,0.5,0.5, -0.5,0.5,0.5];
  const I = [0,2,1, 0,3,2, 4,5,6, 4,6,7, 0,1,5, 0,5,4, 3,7,6, 3,6,2, 1,2,6, 1,6,5, 0,4,7, 0,7,3];
  const T = [0, 1], O = [0, 0, 0, 0, 1, 0];
  const pos = Buffer.from(new Float32Array(P).buffer), idx = Buffer.from(new Uint16Array(I).buffer);
  const tin = Buffer.from(new Float32Array(T).buffer), tout = Buffer.from(new Float32Array(O).buffer);
  const pad = (b) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);
  const parts = [pos, idx, tin, tout].map(pad);
  let off = 0; const views = parts.map((b, i) => { const v = { buffer: 0, byteOffset: off, byteLength: [pos, idx, tin, tout][i].length }; off += b.length; return v; });
  const bin = Buffer.concat(parts);
  const json = {
    asset: { version: '2.0', generator: 'e2e' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: 'box' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1], metallicFactor: 0, roughnessFactor: 1 } }],
    buffers: [{ byteLength: bin.length }], bufferViews: views,
    accessors: [
      { bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] },
      { bufferView: 1, componentType: 5123, count: 36, type: 'SCALAR' },
      { bufferView: 2, componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [1] },
      { bufferView: 3, componentType: 5126, count: 2, type: 'VEC3' },
    ],
    animations: [{ name: 'move', samplers: [{ input: 2, output: 3, interpolation: 'LINEAR' }], channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }] }],
  };
  let j = Buffer.from(JSON.stringify(json)); j = Buffer.concat([j, Buffer.alloc((4 - (j.length % 4)) % 4, 0x20)]);
  const head = Buffer.alloc(12); head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + j.length + 8 + bin.length, 8);
  const ch = (len, type) => { const b = Buffer.alloc(8); b.writeUInt32LE(len, 0); b.write(type, 4); return b; };
  return Buffer.concat([head, ch(j.length, 'JSON'), j, ch(bin.length, 'BIN\0'), bin]);
}

const results = [];
const check = (name, ok, info = '') => { results.push({ name, ok: !!ok, info }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  — ' + info : ''}`); };

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, acceptDownloads: true, ignoreHTTPSErrors: true });
  const outside = [];
  await ctx.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if (u.protocol === 'file:' || u.protocol === 'blob:' || u.protocol === 'data:') return route.continue();
    if (u.hostname === 'studio.test' && MODE === 'web') {
      let p = path.join(ROOT, decodeURIComponent(u.pathname));
      if (p.endsWith('/')) p += 'index.html';
      if (!p.startsWith(ROOT) || !fs.existsSync(p)) return route.fulfill({ status: 404, body: 'nf' });
      return route.fulfill({ status: 200, body: fs.readFileSync(p), headers: { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' } });
    }
    outside.push(u.href);
    return route.abort();
  });

  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('request', (r) => { const u = r.url(); if (/^https?:/.test(u) && (MODE === 'local' || !u.startsWith('https://studio.test/'))) outside.push(u); });
  // 메뉴 안에 숨은 항목은 그 메뉴를 먼저 연다
  const act = async (sel) => {
    if (!(await page.isVisible(sel))) await page.evaluate((s) => { const el = document.querySelector(s); const list = el && el.closest('.menuList'); if (list && list.hidden) list.previousElementSibling.click(); }, sel);
    await page.click(sel);
  };

  await page.goto(BASE);
  await page.waitForFunction(() => window.__studio && window.__studio.video && window.__studio.scene);
  check('앱이 오류 없이 열림', errors.length === 0, errors.join(' | '));
  const ver = await page.textContent('#ver');
  check('판 번호 v0.4.0', /v0\.4\.0/.test(ver), ver);
  check('이미지 생성 기능 없음(탭·코드)', (await page.locator('[data-tab="gen"], #tab-gen, #gPrompt').count()) === 0 && (await page.evaluate(() => !window.__studio.gen)));
  if (MODE === 'local') {
    check('로컬판 표시', /로컬/.test(ver), ver);
    const csp = await page.evaluate(() => document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content || '');
    check('로컬판: 인터넷 차단 규칙(CSP) 있음', /default-src 'none'/.test(csp) && /connect-src data: blob:/.test(csp), csp.slice(0, 60));
    const files = await page.evaluate(() => [...document.querySelectorAll('script[src],link[href]')].map((e) => e.getAttribute('src') || e.getAttribute('href')).filter((u) => !u.startsWith('data:')));
    check('한 파일: 바깥 파일을 부르지 않음', files.length === 0, files.join(','));
  }

  // ==================== 화면 넓게 쓰기 (메뉴 재편·접기) ====================
  {
    const small = await browser.newContext({ viewport: { width: 1366, height: 768 }, ignoreHTTPSErrors: true });
    const sp = await small.newPage();
    await sp.route('**/*', async (route) => {
      const u = new URL(route.request().url());
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return route.continue();
      if (u.hostname !== 'studio.test') return route.abort();
      let p = path.join(ROOT, decodeURIComponent(u.pathname)); if (p.endsWith('/')) p += 'index.html';
      if (!fs.existsSync(p)) return route.fulfill({ status: 404, body: '' });
      return route.fulfill({ status: 200, body: fs.readFileSync(p), headers: { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' } });
    });
    await sp.goto(BASE); await sp.waitForFunction(() => window.__studio && window.__studio.video);
    const geo = () => sp.evaluate(() => { const s = document.querySelector('.tab.on .stage, .tab.on .vStage').getBoundingClientRect(); return { top: Math.round(s.top), w: Math.round(s.width), h: Math.round(s.height) }; });
    let g = await geo();
    check('1366×768: 위쪽 메뉴 영역 80px 이하(예전 183px)', g.top <= 80, JSON.stringify(g));
    check('1366×768: 캔버스 화면 높이 650px 이상', g.h >= 650, JSON.stringify(g));
    check('주메뉴 → 하위 메뉴: 캔버스에 파일·편집·이미지·조정·필터·레이어·보기', (await sp.locator('#tab-paint .menuBtn').allTextContents()).join(',') === '파일,편집,이미지,조정·필터,레이어,보기');
    await sp.click('#tab-paint .menuBtn:has-text("파일")');
    check('하위 메뉴 열림', await sp.isVisible('#pExport'));
    await sp.hover('#tab-paint .menuBtn:has-text("편집")');
    check('열린 채로 옆 메뉴에 올리면 바로 옮겨 감', (await sp.isVisible('#eCut')) && !(await sp.isVisible('#pExport')));
    await sp.keyboard.press('Escape');
    check('Esc: 메뉴 닫힘', !(await sp.isVisible('#eCut')));
    await sp.click('.viewBtns [data-ui="panel"]'); await sp.waitForTimeout(150);
    const g2 = await geo();
    check('오른쪽 패널 접기 → 화면이 넓어짐', !(await sp.isVisible('#tab-paint .panel')) && g2.w > g.w + 200, `${g.w}→${g2.w}`);
    await sp.click('.viewBtns [data-ui="palette"]'); await sp.waitForTimeout(150);
    check('왼쪽 도구 접기', !(await sp.isVisible('#paintTools')) && (await geo()).w > g2.w + 50);
    await sp.reload(); await sp.waitForFunction(() => window.__studio && window.__studio.video);
    check('접은 상태는 새로고침 뒤에도 기억', !(await sp.isVisible('#tab-paint .panel')) && !(await sp.isVisible('#paintTools')));
    await sp.click('.viewBtns [data-ui="panel"]'); await sp.click('.viewBtns [data-ui="palette"]');
    await sp.keyboard.press('Tab'); await sp.waitForTimeout(150);
    g = await geo();
    check('Tab = 넓게 보기: 메뉴·도구·패널 모두 접힘, 화면 거의 전체', !(await sp.isVisible('.top')) && !(await sp.isVisible('#tab-paint .menubar')) && g.h >= 760 && g.w >= 1360, JSON.stringify(g));
    check('넓게 보기: [메뉴 보기] 버튼 보임', await sp.isVisible('#uiRestore'));
    await sp.click('#uiRestore');
    check('메뉴 다시 보기', await sp.isVisible('.top') && await sp.isVisible('#tab-paint .menubar'));
    await sp.click('#tab-paint [data-sec="paint.layers"] > summary');
    check('패널 칸 접기(레이어)', !(await sp.isVisible('#layerList')));
    await sp.waitForTimeout(150); await sp.reload(); await sp.waitForFunction(() => window.__studio && window.__studio.video);
    check('패널 칸 접은 상태 기억', !(await sp.isVisible('#layerList')));
    await sp.click('#tab-paint [data-sec="paint.layers"] > summary');
    await sp.click('.viewBtns [data-ui="menubar"]');
    check('메뉴줄 접기', !(await sp.isVisible('#tab-paint .menubar')));
    await sp.click('.viewBtns [data-ui="menubar"]');
    await sp.click('[data-tab="video"]'); await sp.waitForTimeout(200);
    check('영상 메뉴: 파일·편집·클립·효과·트랙·오디오·보기', (await sp.locator('#tab-video .menuBtn').allTextContents()).join(',') === '파일,편집,클립,효과,트랙,오디오,보기');
    await sp.screenshot({ path: path.join(OUT, 'shot-video-empty-768.png') });
    await small.close();
  }

  // ==================== ① 캔버스 ====================
  const P = (fn, ...a) => page.evaluate(([f, a]) => window.__studio.paint[f](...a), [fn, a]);
  const setRange = (id, v) => page.evaluate(([id, v]) => { const s = document.getElementById(id); s.value = v; s.dispatchEvent(new Event('input')); }, [id, v]);
  const scr = (x, y) => P('_toScreen', x, y);
  async function drag(points, opts = {}) {
    const a = await scr(...points[0]);
    await page.mouse.move(a.x, a.y); await page.mouse.down(opts);
    for (const pt of points.slice(1)) { const b = await scr(...pt); await page.mouse.move(b.x, b.y, { steps: 6 }); }
    await page.mouse.up(opts);
  }
  const clickDoc = async (x, y) => { const c = await scr(x, y); await page.mouse.click(c.x, c.y); };
  const modalOk = async () => { await page.waitForSelector('.modal [data-ok]'); await page.click('.modal [data-ok]'); await page.waitForSelector('.modalBack', { state: 'detached' }); };
  const tool = (t) => page.click(`[data-tool="${t}"]`);
  const menu = async (btnText, itemId) => act('#' + itemId);

  let st = await P('_state');
  check('캔버스 기본: 1024×1024, 레이어 2개', st.W === 1024 && st.layers.length === 2 && st.active === 1);
  await page.fill('#pColor', '#ff0000'); await setRange('pSize', 20);
  await drag([[100, 200], [500, 200]]);
  let px = await P('_pixel', 300, 200);
  check('붓: 빨간 선', px[0] > 200 && px[1] < 60, px.join(','));
  check('붓: 배경 레이어 그대로', (await P('_layerPixel', 0, 300, 200)).join(',') === '255,255,255,255');
  await setRange('pAlpha', 50); await page.fill('#pColor', '#0000ff');
  await drag([[100, 400], [500, 400], [100, 400], [500, 400]]);
  px = await P('_layerPixel', 1, 300, 400);
  check('불투명 50%: 한 획 겹침이 누적되지 않음', Math.abs(px[3] - 128) <= 3, 'alpha=' + px[3]);
  await setRange('pAlpha', 100);
  await page.click('#pUndo');
  check('되돌리기', (await P('_layerPixel', 1, 300, 400))[3] === 0);
  await page.click('#pRedo');
  check('다시 하기', (await P('_layerPixel', 1, 300, 400))[3] > 100);
  await page.keyboard.press('Control+z');
  check('Ctrl+Z', (await P('_layerPixel', 1, 300, 400))[3] === 0);
  await tool('eraser'); await drag([[250, 180], [350, 220]]);
  check('지우개', (await P('_layerPixel', 1, 300, 200))[3] < 20);

  // 연필·에어브러시
  await tool('pencil'); await page.fill('#pColor', '#000000'); await setRange('pSize', 8);
  await drag([[100, 300], [400, 300]]);
  px = await P('_layerPixel', 1, 250, 300);
  check('연필: 각진 검은 선(반투명 가장자리 없음)', px[3] === 255 && px[0] === 0, px.join(','));
  await tool('airbrush'); await page.fill('#pColor', '#00aa00'); await setRange('pSize', 30);
  { const a = await scr(700, 150); await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.waitForTimeout(400); await page.mouse.up(); }
  const sprayCount = await page.evaluate(() => { let n = 0; for (let y = 100; y < 200; y += 2) for (let x = 650; x < 750; x += 2) { const p = window.__studio.paint._layerPixel(1, x, y); if (p[3] > 0) n++; } return n; });
  check('에어브러시: 점이 흩뿌려짐', sprayCount > 30 && sprayCount < 2500, 'dots=' + sprayCount);

  // 도형
  await tool('rect'); await page.fill('#pColor', '#000000'); await setRange('pSize', 6);
  await drag([[600, 600], [900, 900]]);
  check('사각형 테두리', (await P('_pixel', 600, 750))[0] < 40);
  check('사각형 안은 빔', (await P('_pixel', 750, 750))[0] > 240);
  await tool('fill'); await page.fill('#pColor', '#ffcc00'); await clickDoc(750, 750);
  px = await P('_pixel', 750, 750);
  check('채우기: 안쪽만', px[0] > 240 && px[1] > 190 && px[2] < 30, px.join(','));
  check('채우기: 밖은 그대로', (await P('_pixel', 950, 950)).join(',') === '255,255,255,255');
  await tool('picker'); await clickDoc(750, 750);
  check('색 뽑기', (await page.inputValue('#pColor')) === '#ffcc00');
  await tool('ellipse'); await page.fill('#pColor', '#00aa00'); await drag([[100, 600], [400, 900]]);
  check('원', (await P('_pixel', 100, 750))[1] > 120);
  await page.selectOption('#pShapeMode', 'both'); await page.fill('#pColor2', '#ff00ff');
  await tool('star'); await page.fill('#pColor', '#000000'); await drag([[420, 600], [580, 760]]);
  px = await P('_pixel', 500, 690);
  check('별: 외곽선+채움(색2)', px[0] > 200 && px[1] < 60 && px[2] > 200, px.join(','));
  await tool('triangle'); await drag([[420, 800], [580, 960]]);
  check('삼각형: 채움', (await P('_pixel', 500, 930))[0] > 200 && (await P('_pixel', 500, 930))[1] < 60);
  await page.selectOption('#pShapeMode', 'stroke');
  await tool('line'); await page.fill('#pColor', '#00aa00'); await drag([[50, 1000], [950, 1000]]);
  check('직선', (await P('_pixel', 500, 1000))[1] > 120);
  await tool('arrow'); await drag([[600, 60], [950, 60]]);
  check('화살표', (await P('_pixel', 800, 60))[1] > 120);

  // 텍스트
  await tool('text'); await page.fill('#pColor', '#123456');
  await clickDoc(120, 470);
  await page.waitForSelector('#textBox:not([hidden])');
  await page.fill('#tText', 'HELLO 안녕');
  await page.fill('#tSize', '60'); await page.check('#tBold');
  await page.click('#tOk');
  const textDark = await page.evaluate(() => { let n = 0; for (let y = 470; y < 540; y += 2) for (let x = 120; x < 500; x += 2) { const p = window.__studio.paint._layerPixel(1, x, y); if (p[3] > 0 && p[2] > 0x40 && p[0] < 0x30) n++; } return n; });
  check('텍스트: 글자가 그려짐', textDark > 100, 'px=' + textDark);

  // 선택 → 복사 → 붙여넣기
  await tool('select'); await drag([[600, 600], [900, 900]]);
  st = await P('_state');
  check('사각 선택', st.sel && st.sel.kind === 'rect' && Math.abs(st.sel.w - 300) <= 2, JSON.stringify(st.sel));
  await page.keyboard.press('Control+c');
  await menu('편집', 'ePaste');
  st = await P('_state');
  check('복사→붙여넣기: 새 레이어', st.layers.length === 3 && st.layers[2].name === '붙여넣기' && st.tool === 'move', JSON.stringify(st.layers.map((l) => l.name)));
  check('붙여넣은 레이어에 노란 영역', (await P('_layerPixel', 2, 750, 750))[1] > 190);
  // 이동 도구로 옮기기
  await drag([[750, 750], [650, 750]]);
  check('이동 도구: 레이어 내용 옮김', (await P('_layerPixel', 2, 650, 750))[1] > 190 && (await P('_layerPixel', 2, 860, 750))[3] === 0);
  await page.keyboard.press('Control+z');
  check('이동 되돌리기', (await P('_layerPixel', 2, 860, 750))[1] > 190);
  // 잘라내기
  await P('_setActive', 1);
  await tool('select'); await drag([[100, 180], [240, 220]]);
  await page.keyboard.press('Control+x');
  check('잘라내기: 선택 영역 비워짐', (await P('_layerPixel', 1, 150, 200))[3] === 0);
  // 선택 영역 안에만 그리기
  await tool('brush'); await page.fill('#pColor', '#ff0000'); await setRange('pSize', 10);
  await drag([[60, 205], [300, 205]]);
  check('선택 영역 밖에는 안 그려짐', (await P('_layerPixel', 1, 70, 205))[3] === 0 && (await P('_layerPixel', 1, 290, 205))[3] === 0);
  check('선택 영역 안에는 그려짐', (await P('_layerPixel', 1, 170, 205))[0] > 200);
  await page.keyboard.press('Escape');
  check('Esc: 선택 해제', !(await P('_state')).sel);
  // 자유 선택 + 채우기
  await tool('lasso'); await drag([[300, 40], [420, 40], [420, 140], [300, 140]]);
  st = await P('_state'); check('자유형 선택', st.sel && st.sel.kind === 'lasso');
  await page.fill('#pColor', '#0000ff'); await menu('편집', 'eFill');
  check('선택 영역 채우기', (await P('_layerPixel', 1, 360, 90))[2] > 200 && (await P('_layerPixel', 1, 440, 90))[3] === 0);
  await page.keyboard.press('Escape');

  // 조정·필터 (선택 없음 → 레이어 전체)
  await P('_setActive', 0);
  await page.click('#menuFilterBtn'); await page.click('[data-filter="grayscale"]');
  px = await P('_layerPixel', 0, 750, 750);
  check('필터 메뉴: 흑백(배경 레이어)', px[0] === px[1] && px[1] === px[2], px.join(','));
  await page.click('#menuFilterBtn'); await page.click('[data-filter="brightnessContrast"]');
  await page.waitForSelector('.modal');
  await page.evaluate(() => { const r = document.querySelector('.modal [data-field="b"]'); r.value = -50; r.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.waitForTimeout(200);
  const pv = await P('_viewPixel', 980, 980);
  check('조정 미리보기: 적용 전에 화면에 반영', pv[0] < 200, pv.join(','));
  check('조정 미리보기: 원본은 아직 그대로', (await P('_layerPixel', 0, 980, 980))[0] === 255);
  await modalOk();
  check('밝기/대비 적용', (await P('_layerPixel', 0, 980, 980))[0] < 200);
  await page.keyboard.press('Control+z');
  check('필터 되돌리기', (await P('_layerPixel', 0, 980, 980))[0] === 255);
  await page.click('#menuFilterBtn'); await page.click('[data-filter="blur"]');
  await page.waitForSelector('.modal');
  await page.click('.modal [data-cancel]');
  check('필터 취소: 그대로', (await P('_layerPixel', 0, 980, 980))[0] === 255);

  // 레이어: 블렌드·복제·병합
  await P('_setActive', 2);
  await page.selectOption('#lBlend', 'multiply');
  st = await P('_state'); check('블렌드 모드: 곱하기', st.layers[2].blend === 'multiply');
  await page.click('#lDup');
  st = await P('_state'); check('레이어 복제', st.layers.length === 4 && st.layers[3].name === '붙여넣기 복사');
  await page.click('#lMerge');
  st = await P('_state'); check('아래로 병합', st.layers.length === 3);
  await page.click('#pUndo');
  st = await P('_state'); check('병합 되돌리기(문서 전체)', st.layers.length === 4);
  await page.click('#lFlatten');
  st = await P('_state'); check('이미지 병합 → 1개', st.layers.length === 1);
  await page.click('#pUndo');
  check('이미지 병합 되돌리기', (await P('_state')).layers.length === 4);

  // 이미지 메뉴
  await menu('이미지', 'iResize');
  await page.waitForSelector('.modal');
  await page.fill('.modal [data-field="w"]', '800'); await page.fill('.modal [data-field="h"]', '600');
  await modalOk();
  st = await P('_state'); check('캔버스 크기 800×600', st.W === 800 && st.H === 600);
  await menu('이미지', 'iRotR');
  st = await P('_state'); check('90° 회전 → 600×800', st.W === 600 && st.H === 800);
  await page.click('#pUndo'); await page.click('#pUndo');
  st = await P('_state'); check('회전·크기 되돌리기 → 1024×1024', st.W === 1024 && st.H === 1024);
  await P('_setActive', 1);
  const before = await P('_layerPixel', 1, 170, 205);
  await menu('이미지', 'iFlipH');
  check('좌우 뒤집기', (await P('_layerPixel', 1, 1023 - 170, 205)).join(',') === before.join(','));
  await page.click('#pUndo');
  // 크롭
  await tool('select'); await drag([[100, 100], [612, 612]]);
  await menu('편집', 'eCrop');
  st = await P('_state'); check('선택 영역으로 자르기', Math.abs(st.W - 512) <= 2 && Math.abs(st.H - 512) <= 2, `${st.W}×${st.H}`);
  await page.click('#pUndo');
  check('자르기 되돌리기', (await P('_state')).W === 1024);

  // 확대
  const s0 = (await P('_state')).vt.s;
  const mid = await scr(512, 512); await page.mouse.move(mid.x, mid.y); await page.mouse.wheel(0, -400);
  check('휠 확대', (await P('_state')).vt.s > s0 * 1.3);
  await page.keyboard.press('0');

  // 사진 여러 장 넣기
  const f1 = path.join(OUT, 'a.png'), f2 = path.join(OUT, 'b.png'), f3 = path.join(OUT, 'c.png');
  fs.writeFileSync(f1, png(200, 100, [10, 20, 200])); fs.writeFileSync(f2, png(50, 50, [200, 20, 10])); fs.writeFileSync(f3, png(80, 160, [20, 200, 10]));
  const nBefore = (await P('_state')).layers.length;
  await page.setInputFiles('#pImport', [f1, f2, f3]);
  await page.waitForFunction((n) => window.__studio.paint._state().layers.length === n + 3, nBefore);
  st = await P('_state');
  check('사진 3장 한꺼번에 → 레이어 3개', st.layers.length === nBefore + 3 && st.layers.map((l) => l.name).join(',').includes('a,b,c'), st.layers.map((l) => l.name).join(','));

  // 압축 저장
  await act('#pExport');
  await page.waitForSelector('.modal [data-size]');
  await page.waitForFunction(() => /예상 용량/.test(document.querySelector('.modal [data-size]').textContent));
  const pngInfo = await page.textContent('.modal [data-size]');
  await page.selectOption('.modal [data-field="fmt"]', 'image/jpeg');
  await page.evaluate(() => { const r = document.querySelector('.modal [data-field="q"]'); r.value = 60; r.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.selectOption('.modal [data-field="scale"]', '50');
  await page.waitForFunction(() => /512×512/.test(document.querySelector('.modal [data-size]').textContent));
  const jpgInfo = await page.textContent('.modal [data-size]');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('.modal [data-ok]')]);
  const dlPath = path.join(OUT, dl.suggestedFilename()); await dl.saveAs(dlPath);
  const size = fs.statSync(dlPath).size;
  check('압축 저장: JPEG 50% 크기', /\.jpg$/.test(dl.suggestedFilename()) && size < 200 * 1024, `${dl.suggestedFilename()} ${size}B · ${jpgInfo}`);
  check('압축 저장: 예상 용량·절감률 표시', /원본 PNG .*작음/.test(jpgInfo), pngInfo + ' → ' + jpgInfo);
  await act('#pToGallery');
  await page.waitForFunction(async () => (await window.__studio.gallery.all()).length >= 1);
  await page.screenshot({ path: path.join(OUT, 'shot-paint.png') });

  // ==================== ② 3D ====================
  await page.click('[data-tab="scene"]'); await page.waitForTimeout(400);
  const S = (fn, ...a) => page.evaluate(([f, a]) => window.__studio.scene[f](...a), [fn, a]);
  let ss = await S('_state');
  check('3D 예시 장면 4개', ss.count === 4, ss.names.join(','));
  for (const t of ['box', 'sphere', 'cylinder', 'cone', 'plane', 'person', 'light']) await page.click(`[data-add="${t}"]`);
  ss = await S('_state'); check('3D 7종 넣기 → 11개', ss.count === 11);
  await page.click('#sDup'); ss = await S('_state'); check('복제', ss.count === 12);
  await page.keyboard.press('Delete'); ss = await S('_state'); check('Delete 삭제', ss.count === 11);
  await page.click('#sUndo'); check('되돌리기', (await S('_state')).count === 12);
  await page.click('#sRedo'); check('다시', (await S('_state')).count === 11);

  // 크기: 축별
  await S('_select', '상자 2');
  await page.fill('#oSx', '2'); await page.press('#oSx', 'Enter');
  check('크기: 가로만 2배', JSON.stringify(await S('_scale')) === '[2,1,1]', JSON.stringify(await S('_scale')));
  await page.fill('#oSy', '3'); await page.press('#oSy', 'Enter');
  check('크기: 세로만 3배', JSON.stringify(await S('_scale')) === '[2,3,1]');
  await page.check('#oLock'); await page.fill('#oSz', '2'); await page.press('#oSz', 'Enter');
  check('크기: 비율 고정 → 모두 2배', JSON.stringify(await S('_scale')) === '[4,6,2]', JSON.stringify(await S('_scale')));
  await page.uncheck('#oLock'); await page.click('#oScaleReset');
  check('크기 원래대로', JSON.stringify(await S('_scale')) === '[1,1,1]');

  // 사람
  await S('_select', '사람 2');
  check('사람 선택 → 사람 칸 보임', await page.isVisible('#personBox') && !(await page.isVisible('#oRough')));
  const size0 = await S('_size');
  check('사람 키 약 1.7m', size0[1] > 1.55 && size0[1] < 1.9, JSON.stringify(size0));
  await page.selectOption('#pjPreset', 'sit');
  let j = await S('_joint', 'lHip');
  check('자세 프리셋: 앉기 → 엉덩이 -90°', j[0] === -90, JSON.stringify(j));
  check('앉기 → 골반 내려감(키 줄어듦)', (await S('_size'))[1] < size0[1] - 0.3, JSON.stringify(await S('_size')));
  await page.selectOption('#pjJoint', 'lElbow');
  await page.check('#pjMirror');
  await setRange('pjX', -100);
  j = await S('_joint', 'lElbow');
  check('관절 하나 조정: 왼쪽 팔꿈치 -100°', j[0] === -100, JSON.stringify(j));
  check('좌우 대칭: 오른쪽 팔꿈치도 -100°', (await S('_joint', 'rElbow'))[0] === -100);
  check('직접 조정하면 프리셋 = (직접 조정함)', (await page.inputValue('#pjPreset')) === 'custom' && (await S('_preset')) === 'custom');
  await page.uncheck('#pjMirror');
  await page.selectOption('#pjJoint', 'rShoulder');
  await setRange('pjZ', -120);
  check('오른쪽 어깨 옆으로 -120°(팔 들기)', (await S('_joint', 'rShoulder'))[2] === -120 && (await S('_joint', 'lShoulder'))[2] !== -120);
  await page.selectOption('#pjJoint', 'head');
  await setRange('pjS', 140);
  check('부위 크기: 머리 140%', Math.abs((await S('_joint', 'head'))[3] - 1.4) < 0.01);
  await page.selectOption('#pjJoint', 'lKnee');
  check('무릎은 한 축만(비틀기 칸 잠김)', await page.isDisabled('#pjY') && !(await page.isDisabled('#pjX')));
  // 체형
  await page.selectOption('#pjPreset', 'stand');
  const h1 = (await S('_size'))[1];
  await page.evaluate(() => { const r = document.getElementById('pb_legLen'); r.value = 130; r.dispatchEvent(new Event('change')); });
  const h2 = (await S('_size'))[1];
  check('체형: 다리 길이 130% → 키 커짐', h2 > h1 + 0.15, `${h1}→${h2}`);
  check('체형을 바꿔도 자세 유지', (await S('_preset')) === 'stand' && (await S('_joint', 'lShoulder'))[2] === 8);
  await page.click('[data-sec="scene.body"] > summary'); // 접힌 칸 열기
  await page.check('#pb_female'); await page.selectOption('#pb_hairStyle', 'long');
  const bd = await S('_body');
  check('여성 체형·긴 머리', bd.female === true && bd.hairStyle === 'long');
  await page.fill('#pb_pants', '#ff0000'); await page.dispatchEvent('#pb_pants', 'change');
  check('바지 색', (await S('_body')).pants === '#ff0000');
  // 사람 크기 축별
  await page.fill('#oSx', '1.5'); await page.press('#oSx', 'Enter');
  check('사람 좌우로 늘리기', JSON.stringify(await S('_scale')) === '[1.5,1,1]');
  await page.click('#oScaleReset');
  // 관절 손잡이
  await page.selectOption('#pjJoint', 'rElbow');
  await page.check('#pjGizmo');
  check('관절 손잡이: 회전 모드', (await S('_state')).mode === 'rotate');
  await page.uncheck('#pjGizmo');
  // 저장 → 불러오기 후 자세 유지
  await page.selectOption('#pjPreset', 'wave');
  const [dlz] = await Promise.all([page.waitForEvent('download'), act('#sSave')]);
  const gzPath = path.join(OUT, dlz.suggestedFilename()); await dlz.saveAs(gzPath);
  const gzHead = fs.readFileSync(gzPath).subarray(0, 2);
  check('장면 압축 저장(.json.gz)', /\.json\.gz$/.test(dlz.suggestedFilename()) && gzHead[0] === 0x1f && gzHead[1] === 0x8b, dlz.suggestedFilename() + ' ' + fs.statSync(gzPath).size + 'B');
  page.once('dialog', (d) => d.accept());
  await act('#sNew');
  check('새 장면 → 0개', (await S('_state')).count === 0);
  await page.setInputFiles('#sLoad', gzPath);
  await page.waitForFunction(() => window.__studio.scene._state().count === 11);
  await S('_select', '사람 2');
  check('압축 파일 불러오기 + 사람 자세·체형 유지', (await S('_preset')) === 'wave' && (await S('_joint', 'rShoulder'))[2] === -150 && (await S('_body')).female === true && (await S('_body')).pants === '#ff0000');
  // 장면 설명
  await act('#sDescribe');
  const pr = await S('_description');
  check('장면 → 영어 설명(사람 자세 포함)', /woman in a \w+ shirt and red pants, waving/.test(pr), pr.match(/a woman[^;]*/)?.[0] || pr.slice(0, 300));
  if (await page.isVisible('.modal')) await page.click('.modal [data-ok]');
  // 장면 찍기 (압축 저장 대화 상자)
  await act('#sShot');
  await page.waitForSelector('.modal [data-size]');
  await page.selectOption('.modal [data-field="fmt"]', 'image/jpeg');
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('.modal [data-ok]')]);
  check('장면 찍기 → 압축 저장(JPEG)', /scene-.*\.jpg$/.test(dl2.suggestedFilename()), dl2.suggestedFilename());
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(OUT, 'shot-scene.png') });
  // 사람 가까이 찍은 사진
  await page.evaluate(() => { const s = window.__studio.scene; s._select('사람 2'); });
  await page.click('#sFocus'); await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(OUT, 'shot-person.png') });

  // 새로고침 후 복원
  await page.reload();
  await page.waitForFunction(() => window.__studio && window.__studio.scene && window.__studio.video);
  check('새로고침 후 3D 장면 복원', (await S('_state')).count === 11);

  // ==================== 3D: 복사·붙여넣기 ====================
  await page.click('[data-tab="scene"]'); await page.waitForTimeout(300);
  {
    const n0 = (await S('_state')).count;
    await S('_select', '상자 2');
    await page.keyboard.press('Control+c');
    check('3D 복사(Ctrl+C)', (await S('_clip')) === '상자 2');
    await page.keyboard.press('Control+v'); await page.keyboard.press('Control+v');
    let s3 = await S('_state');
    check('3D 붙여넣기 두 번 → 2개 추가, 이름 "복사"·"복사 2"', s3.count === n0 + 2 && s3.names.includes('상자 2 복사') && s3.names.includes('상자 2 복사 2'), s3.names.slice(-3).join(','));
    const pa = await page.evaluate(() => { const d = window.__studio.scene._serialize().objects; const f = (n) => d.find((o) => o.name === n).p; return [f('상자 2'), f('상자 2 복사'), f('상자 2 복사 2')]; });
    check('붙여넣은 물체는 겹치지 않게 비켜 놓임', pa[1][0] !== pa[0][0] && pa[2][0] !== pa[1][0], JSON.stringify(pa));
    await page.click('#sUndo');
    check('붙여넣기 되돌리기', (await S('_state')).count === n0 + 1);
    await S('_select', '사람 2');
    await page.click('#sCut');
    s3 = await S('_state');
    check('잘라내기 → 없어짐', !s3.names.includes('사람 2'));
    await page.click('#sPaste');
    s3 = await S('_state');
    const pers = await page.evaluate(() => window.__studio.scene._serialize().objects.find((o) => o.name === '사람 2 복사'));
    check('사람 잘라내서 붙여넣기 → 자세·체형 유지', pers && pers.preset === 'wave' && pers.body.female === true, JSON.stringify(pers && { preset: pers.preset }));
    await page.reload(); await page.waitForFunction(() => window.__studio && window.__studio.scene);
    await page.click('[data-tab="scene"]');
    const n1 = (await S('_state')).count;
    await act('[data-click="sPaste"]');
    check('새로고침 뒤에도 붙여넣기 가능(메뉴 ▸ 편집 ▸ 붙여넣기)', (await S('_state')).count === n1 + 1);
    await page.click('#sUndo');
  }

  // ==================== 3D: 글자 + 모션 ====================
  {
    const n0 = (await S('_state')).count;
    await act('[data-click="sAddText"]');
    await page.waitForSelector('.modal');
    await page.fill('.modal [data-field="text"]', '');
    await page.click('.modal [data-ok]');
    await page.waitForTimeout(150);
    check('3D 글자: 빈 글자는 안 넣음(음성)', (await S('_state')).count === n0);
    await page.click('#sAddText');
    await page.waitForSelector('.modal');
    await page.fill('.modal [data-field="text"]', '반가워요\n3D');
    await page.selectOption('.modal [data-field="motion"]', 'bob');
    await page.click('.modal [data-ok]');
    await page.waitForTimeout(200);
    let st = await S('_state');
    const tn = st.selected;
    check('3D 글자 넣기(한글·두 줄) → 선택됨', st.count === n0 + 1 && /^글자: 반가워요/.test(tn || ''), tn);
    const od = await S('_objData', tn);
    check('글자 정보 저장(글자·모션)', od.type === 'text' && od.text.text === '반가워요\n3D' && od.motion.type === 'bob', JSON.stringify({ t: od.text, m: od.motion }));
    check('글자 칸 보임, 거칠기 칸 숨김', await page.isVisible('#oText') && !(await page.isVisible('#oRough')));
    const asp1 = await S('_textAspect');
    await page.fill('#oText', '아주 긴 글자를 넣어 봅니다'); await page.press('#oText', 'Tab');
    const asp2 = await S('_textAspect');
    check('글자 고치기 → 판 모양이 따라 바뀜', asp2 > asp1, `${asp1}→${asp2}`);
    check('글자 고치기는 되돌리기 가능', (await S('_objData', tn)).text.text === '아주 긴 글자를 넣어 봅니다');
    // 화면에 실제로 그려졌는지(글자 색 픽셀)
    await page.evaluate(() => document.getElementById('sFocus').click());
    await page.waitForTimeout(300);
    // 모션: 시간을 고정하고 위치 확인
    await S('_setMotionTime', 0.5); // 속도 1 → 0.5초에 sin(π/2)=1 → 0.25 위로
    const base = (await S('_objData', tn)).p, posed = await S('_posed', tn);
    check('모션 위아래 둥실: 0.5초에 0.25 위', Math.abs(posed.p[1] - base[1] - 0.25) < 0.01, `${base[1]} → ${posed.p[1]}`);
    check('모션은 저장 위치를 바꾸지 않음', JSON.stringify((await S('_objData', tn)).p) === JSON.stringify(base));
    await page.selectOption('#oMotion', 'spin');
    await S('_setMotionTime', 2);
    check('모션 빙글빙글: 속도 1 → 2초에 반 바퀴(π)', Math.abs((await S('_posed', tn)).r[1] - Math.PI) < 0.02 || Math.abs(Math.abs((await S('_posed', tn)).r[1]) - Math.PI) < 0.02, JSON.stringify((await S('_posed', tn)).r));
    await page.selectOption('#oMotion', 'pulse');
    await S('_setMotionTime', 0.5);
    check('모션 커졌다 작아졌다: 0.5초에 1.15배', Math.abs((await S('_posed', tn)).s[0] - 1.15) < 0.01, JSON.stringify((await S('_posed', tn)).s));
    await page.selectOption('#oMotion', 'none');
    check('모션 없음 → 빠르기 칸 잠김', await page.isDisabled('#oMotionSpeed'));
    check('모션 없음 → 위치 그대로', JSON.stringify((await S('_posed', tn)).p) === JSON.stringify(base));
    await page.selectOption('#oMotion', 'bob');
    // 다른 물체에도 모션(상자)
    await S('_select', '상자 2');
    await page.selectOption('#oMotion', 'orbit');
    check('상자에도 모션(원 그리며 돌기) 저장', (await S('_objData', '상자 2')).motion.type === 'orbit');
    // M 키 = 재생/멈춤
    await page.mouse.move(683, 400);
    const mo1 = (await S('_motion')).on;
    await page.keyboard.press('m');
    check('M 키 = 모션 재생/멈춤', (await S('_motion')).on === !mo1);
    // 복사해도 글자·모션 유지
    await S('_select', tn);
    await page.keyboard.press('Control+c'); await page.keyboard.press('Control+v');
    const cp = await S('_objData', tn + ' 복사');
    check('3D 글자 복사·붙여넣기 → 글자·모션 유지', cp && cp.text.text === '아주 긴 글자를 넣어 봅니다' && cp.motion.type === 'bob');
    // 새로고침 뒤 복원
    await page.waitForTimeout(700);
    await page.reload(); await page.waitForFunction(() => window.__studio && window.__studio.scene);
    await page.click('[data-tab="scene"]');
    const rd = await S('_objData', tn);
    check('새로고침 뒤 3D 글자·모션 복원', rd && rd.type === 'text' && rd.motion.type === 'bob' && (await S('_objData', '상자 2')).motion.type === 'orbit');
    // 장면 설명에 글자 포함
    await act('#sDescribe'); await page.waitForTimeout(200);
    const dsc = await S('_description');
    check('장면 설명에 3D 글자 포함', /3D text "아주 긴 글자/.test(dsc), dsc.slice(0, 120));
    if (await page.isVisible('.modal')) await page.click('.modal [data-ok]');
    // 모션 녹화 → 영상 탭
    const v0 = await page.evaluate(() => window.__studio.video._state().clips.length);
    await page.click('#sRecord');
    await page.waitForSelector('.modal');
    await page.fill('.modal [data-field="sec"]', '1');
    await page.click('.modal [data-ok]');
    await page.waitForFunction((n) => window.__studio.video._state().clips.length === n + 1, v0, { timeout: 15000 }).catch(() => {});
    const rb = await page.evaluate(() => { const b = window.__studio.scene._lastRecording(); return b ? b.size : 0; });
    const vst = await page.evaluate(() => window.__studio.video._state());
    check('🎬 모션 녹화 → WebM 이 영상 탭 V1 에 들어감', rb > 1000 && vst.clips.length === v0 + 1 && vst.clips[vst.clips.length - 1].name === '3D 모션', `size=${rb} clips=${vst.clips.length}`);
    // 정리: 넣은 것 지우기(뒤 시험에 영향 없게)
    await page.evaluate(() => { const v = window.__studio.video; const st = v._state(); if (st.clips.length) { v._select('3D 모션'); } });
    await page.click('[data-tab="video"]'); await page.keyboard.press('Delete'); await page.click('[data-tab="scene"]');
    await S('_select', tn + ' 복사'); await page.click('#sDel');
    await S('_select', tn); await page.click('#sDel');
    await S('_select', '상자 2'); await page.selectOption('#oMotion', 'none');
    check('영상 탭 정리됨', (await page.evaluate(() => window.__studio.video._state().clips.length)) === v0);
  }

  // ==================== 3D: GLB 모델 ====================
  {
    const gpath = path.join(OUT, '로봇.glb'); fs.writeFileSync(gpath, glb());
    const bad = path.join(OUT, 'broken.glb'); fs.writeFileSync(bad, Buffer.from('glTF this is not a model'));
    const n0 = (await S('_state')).count;
    await page.setInputFiles('#sGlb', bad);
    await page.waitForTimeout(400);
    check('깨진 GLB 는 거절(음성)', (await S('_state')).count === n0 && /모델을 읽을 수 없|못 읽습니다/.test(await page.textContent('#toast')), await page.textContent('#toast'));
    // (Playwright 는 한글 경로 파일을 넘기지 못해서 내용으로 넘김 — 파일 이름은 그대로 한글)
    await page.setInputFiles('#sGlb', { name: '로봇.glb', mimeType: 'model/gltf-binary', buffer: fs.readFileSync(gpath) });
    await page.waitForFunction(() => { const m = window.__studio.scene._model('로봇'); return m && m.loaded; }, null, { timeout: 8000 }).catch(() => {});
    let md = await S('_model', '로봇');
    check('GLB 불러오기 → 3D 모델 추가·선택', md && md.loaded && md.meshes >= 1 && (await S('_state')).selected === '로봇', JSON.stringify(md));
    check('GLB 크기 자동 맞춤(가장 긴 변 = 2)', md && Math.abs(Math.max(...md.size) - 2) < 0.05, JSON.stringify(md && md.size));
    check('GLB 동작(애니메이션) 목록·재생', md && md.anims.join() === 'move' && md.playing, JSON.stringify(md && md.anims));
    check('모델 칸: 동작 고르기 보임', await page.isVisible('#oAnim') && !(await page.isVisible('#oColor')));
    await page.selectOption('#oAnim', '');
    check('동작 멈춤 선택 → 재생 안 함', !(await S('_model', '로봇')).playing);
    await page.selectOption('#oAnim', 'move');
    // 복사·붙여넣기 → 같은 모델 복제
    await page.keyboard.press('Control+c'); await page.keyboard.press('Control+v');
    await page.waitForFunction(() => { const m = window.__studio.scene._model('로봇 복사'); return m && m.loaded; }, null, { timeout: 5000 }).catch(() => {});
    check('모델 복사·붙여넣기', (await S('_model', '로봇 복사'))?.loaded === true);
    await S('_select', '로봇 복사'); await page.click('#sDel');
    // 장면 파일에 모델이 함께 저장됨
    await page.evaluate(() => { document.getElementById('sGz').checked = false; });
    const [dl] = await Promise.all([page.waitForEvent('download'), act('#sSave')]);
    const sp2 = path.join(OUT, dl.suggestedFilename()); await dl.saveAs(sp2);
    const sj = JSON.parse(fs.readFileSync(sp2, 'utf8'));
    const mobj = sj.objects.find((o) => o.type === 'model');
    check('장면 파일 저장 → 모델 파일 포함(data URL)', mobj && sj.models && /^data:/.test(sj.models[mobj.modelId] || ''), Object.keys(sj.models || {}).join());
    await page.evaluate(() => { document.getElementById('sGz').checked = true; });
    // 새로고침 → 브라우저 저장소에서 복원
    await page.waitForTimeout(700);
    await page.reload(); await page.waitForFunction(() => window.__studio && window.__studio.scene);
    await page.click('[data-tab="scene"]');
    await page.waitForFunction(() => { const m = window.__studio.scene._model('로봇'); return m && (m.loaded || m.missing); }, null, { timeout: 8000 }).catch(() => {});
    md = await S('_model', '로봇');
    check('새로고침 뒤 GLB 모델 복원', md && md.loaded && !md.missing, JSON.stringify(md));
    // 파일에서 다시 불러오기(모델 포함)
    await S('_select', '로봇'); await page.click('#sDel');
    await page.setInputFiles('#sLoad', sp2);
    await page.waitForFunction(() => { const m = window.__studio.scene._model('로봇'); return m && m.loaded; }, null, { timeout: 8000 }).catch(() => {});
    check('장면 파일 불러오기 → 모델도 복원', (await S('_model', '로봇'))?.loaded === true);
    await page.screenshot({ path: path.join(OUT, 'shot-glb.png') });
    await S('_select', '로봇'); await page.click('#sDel');
  }

  // ==================== ③ 영상·모션 ====================
  await page.click('[data-tab="video"]'); await page.waitForTimeout(300);
  const V = (fn, ...a) => page.evaluate(([f, a]) => window.__studio.video[f](...a), [fn, a]);
  const near = (a, b, e = 0.02) => Math.abs(a - b) <= e;
  const clipBox = async (name) => { const id = await page.evaluate((n) => { const s = window.__studio.video._clip(n); return s && s.id; }, name); return page.locator(`.tlClip[data-id="${id}"]`).boundingBox(); };
  const dragX = async (x, y, dx) => { await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx, y, { steps: 8 }); await page.mouse.up(); };
  check('영상 탭 열림', await page.isVisible('#vCanvas'));
  check('기본 트랙 V1·V2·A1·A2', (await V('_state')).tracks.join(',') === 'V1,V2,A1,A2');
  await V('_setPPS', 60);
  // 사진 2장 → V1 에 이어 붙음
  await page.setInputFiles('#vImport', [f1, f2]);
  await page.waitForFunction(() => window.__studio.video._state().clips.length === 2);
  let vs = await V('_state');
  check('사진 2장 → V1 에 이어 붙은 클립 2개', vs.clips.every((c) => c.track === 'V1') && vs.clips[1].start === vs.clips[0].dur, JSON.stringify(vs.clips.map((c) => [c.name, c.track, c.start, c.dur])));
  // 테스트 영상: 앞 0.75초 빨강 → 뒤 파랑
  const made = await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 320; c.height = 180;
    const x = c.getContext('2d');
    const rec = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm;codecs=vp8' });
    const chunks = []; rec.ondataavailable = (e) => chunks.push(e.data);
    const done = new Promise((r) => { rec.onstop = r; });
    rec.start(100);
    const t0 = performance.now();
    await new Promise((res) => { const f = () => { const t = performance.now() - t0; x.fillStyle = t < 750 ? '#ff0000' : '#0000ff'; x.fillRect(0, 0, 320, 180); if (t < 1500) requestAnimationFrame(f); else res(); }; f(); });
    rec.stop(); await done;
    const file = new File(chunks, 'test-video.webm', { type: 'video/webm' });
    return { n: await window.__studio.video.importFiles([file]), size: file.size };
  });
  vs = await V('_state');
  const vid = vs.clips.find((c) => c.type === 'video');
  check('영상 파일 넣기 → V1 끝', made.n === 1 && vid && vid.track === 'V1' && vid.dur > 1 && vid.dur < 2.5 && near(vid.start, 8, 0.01), JSON.stringify(vid));
  // 나누기
  await V('_select', 'test-video');
  await V('_seek', vid.start + 0.6);
  await page.keyboard.press('s');
  let parts = (await V('_state')).clips.filter((c) => c.type === 'video');
  check('나누기(S): 둘로, 뒤쪽은 원본 0.6초부터', parts.length === 2 && near(parts[1].trimIn, 0.6, 0.06) && near(parts[0].dur, 0.6, 0.06), JSON.stringify(parts));
  await page.keyboard.press('Control+z');
  check('나누기 되돌리기', (await V('_state')).clips.filter((c) => c.type === 'video').length === 1);
  // 타임코드 입력
  await page.fill('#vTC', '00:00:01:15'); await page.press('#vTC', 'Enter');
  check('타임코드 입력 00:00:01:15 → 1.5초', near((await V('_state')).t, 1.5, 0.001), String((await V('_state')).t));
  await page.fill('#vTC', '0:02.3'); await page.press('#vTC', 'Enter');
  check('타임코드 입력 0:02.3 → 2.3초', near((await V('_state')).t, 2.3, 0.001));
  await page.keyboard.press('ArrowRight');
  check('→ = 1프레임(1/30초)', near((await V('_state')).t, 2.3 + 1 / 30, 0.001));
  await page.keyboard.press('Shift+ArrowRight');
  check('Shift+→ = 0.1초', near((await V('_state')).t, 2.3 + 1 / 30 + 0.1, 0.001));
  // 리플 편집: 첫 사진 오른쪽 끝을 1초 줄이면 둘째 사진이 따라옴
  await page.click('[data-vtool="ripple"]');
  check('도구 바꾸기: 리플(B)', (await V('_state')).tool === 'ripple');
  let bA = await clipBox('a'); const bStart0 = (await V('_clip', 'b')).start;
  await dragX(bA.x + bA.width - 2, bA.y + bA.height / 2, -60);
  check('리플 편집: 앞 클립 1초 줄임 → 뒤 클립도 1초 당겨짐(빈틈 없음)', near((await V('_clip', 'a')).dur, 3, 0.05) && near((await V('_clip', 'b')).start, bStart0 - 1, 0.05), `${(await V('_clip', 'a')).dur} / ${bStart0}→${(await V('_clip', 'b')).start}`);
  await page.keyboard.press('Control+z');
  // 선택 도구로 자르면 빈틈이 남음 (음성 시험)
  await page.keyboard.press('v');
  bA = await clipBox('a');
  await dragX(bA.x + bA.width - 2, bA.y + bA.height / 2, -60);
  check('선택 도구로 자르면 뒤 클립은 그대로(빈틈 남김)', near((await V('_clip', 'b')).start, bStart0, 0.01));
  await page.keyboard.press('Control+z');
  // 롤링 편집: a·b 경계를 1초 오른쪽으로 → a 늘고 b 줄고, 전체 길이 그대로
  await page.keyboard.press('n');
  const total0 = (await V('_state')).total;
  bA = await clipBox('a');
  await dragX(bA.x + bA.width - 2, bA.y + bA.height / 2, 60);
  let ca = await V('_clip', 'a'), cb = await V('_clip', 'b');
  check('롤링 편집: 경계만 이동(a +1초, b −1초, 전체 길이 그대로)', near(ca.dur, 5, 0.05) && near(cb.start, 5, 0.05) && near(cb.dur, 3, 0.05) && near((await V('_state')).total, total0, 0.01), `${ca.dur} ${cb.start} ${cb.dur}`);
  await page.keyboard.press('Control+z');
  // 밀어 넣기(Slip): 자리·길이 그대로, 원본 시작만 바뀜
  await V('_set', 'test-video', { trimIn: 0.5, dur: 0.6 });
  await page.keyboard.press('y');
  let bv = await clipBox('test-video');
  const v0 = await V('_clip', 'test-video');
  await dragX(bv.x + bv.width / 2, bv.y + bv.height / 2, -12); // 0.2초
  let v1 = await V('_clip', 'test-video');
  check('Slip: 시작·길이 그대로, 원본 시작만 +0.2초', v1.start === v0.start && v1.dur === v0.dur && near(v1.trimIn, 0.7, 0.03), `${v0.trimIn}→${v1.trimIn}`);
  await V('_set', 'test-video', { trimIn: 0, dur: (await page.evaluate(() => 0)) || vid.dur });
  // 자르기 칼
  await page.keyboard.press('c');
  bA = await clipBox('a');
  await page.mouse.click(bA.x + 120, bA.y + bA.height / 2); // 2초 지점
  vs = await V('_state');
  check('자르기 칼(C): 누른 곳(2초)에서 나눔', vs.clips.filter((c) => c.name.startsWith('a')).length === 2 && near((await V('_clip', 'a')).dur, 2, 0.05), JSON.stringify(vs.clips.map((c) => [c.name, c.start, c.dur])));
  // 리플 삭제
  await page.keyboard.press('v');
  const bBefore = (await V('_clip', 'b')).start;
  await V('_select', 'a (2)');
  await page.keyboard.press('Shift+Delete');
  check('리플 삭제(Shift+Del): 지운 만큼 뒤 클립이 당겨짐', near((await V('_clip', 'b')).start, bBefore - 2, 0.05), `${bBefore}→${(await V('_clip', 'b')).start}`);
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z');
  // 0.1초 스냅 + Alt+→ 한 프레임 옮기기
  await V('_select', 'b');
  const bb0 = await clipBox('b');
  await dragX(bb0.x + bb0.width / 2, bb0.y + bb0.height / 2, 200);
  const sb = (await V('_clip', 'b')).start;
  check('0.1초 스냅: 끌어 놓은 시작이 0.1초 단위', near(sb * 10, Math.round(sb * 10), 0.001) && sb > 4, String(sb));
  await page.keyboard.press('Alt+ArrowRight');
  check('Alt+→: 클립을 1프레임 옮김', near((await V('_clip', 'b')).start, sb + 1 / 30, 0.001));
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z');
  // Q: 재생 위치까지 앞을 리플 자르기
  await V('_select', 'b'); await V('_seek', (await V('_clip', 'b')).start + 1);
  const bQ = await V('_clip', 'b');
  await page.keyboard.press('q');
  let bq = await V('_clip', 'b');
  check('Q: 앞을 재생 위치까지 리플 자르기(시작 그대로, 1초 짧아짐)', near(bq.start, bQ.start, 0.001) && near(bq.dur, bQ.dur - 1, 0.01), JSON.stringify([bQ.dur, bq.dur]));
  await page.keyboard.press('Control+z');

  // 속도·지속 시간 (Ctrl+R) + 리플
  await V('_select', 'test-video');
  const tv0 = await V('_clip', 'test-video');
  await page.keyboard.press('Control+r');
  await page.waitForSelector('.modal');
  await page.fill('.modal [data-field="pct"]', '50');
  await page.selectOption('.modal [data-field="interp"]', 'blend');
  await modalOk();
  const tv1 = await V('_clip', 'test-video');
  check('속도 50% → 길이 2배, 시간 보간 = 프레임 혼합', tv1.speed === 0.5 && near(tv1.dur, tv0.dur * 2, 0.02) && tv1.interp === 'blend', `${tv0.dur}→${tv1.dur}`);
  // 프레임 혼합: 원본 fps 를 4로 두면 빨강(0.625초)·파랑(0.875초) 프레임 사이 = 보라
  await V('_set', 'test-video', { speed: 0.25, srcFps: 4, interp: 'blend', dur: 5, trimIn: 0 });
  await V('_seek', tv1.start + 2.5);
  let pxv = await V('_pixel', 640, 360);
  check('프레임 혼합: 사이 프레임이 두 프레임을 섞음(보라)', pxv[0] > 80 && pxv[2] > 80, pxv.join(','));
  await V('_set', 'test-video', { interp: 'sample' });
  await V('_seek', tv1.start + 2.5);
  pxv = await V('_pixel', 640, 360);
  check('프레임 샘플링: 섞지 않음(빨강 그대로)', pxv[0] > 200 && pxv[2] < 60, pxv.join(','));
  // 광학 흐름 (합성 그림으로 계산 확인)
  const flow = await page.evaluate(() => {
    const mk = (x0) => { const im = new ImageData(64, 64); for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) { const i = (y * 64 + x) * 4; const on = x >= x0 && x < x0 + 10 && y >= 20 && y < 40; im.data[i] = im.data[i + 1] = im.data[i + 2] = on ? 255 : 0; im.data[i + 3] = 255; } return im; };
    const f = window.__studio.video._vfx.interpolate(mk(10), mk(26), 0.5, 'flow'), b = window.__studio.video._vfx.interpolate(mk(10), mk(26), 0.5, 'blend');
    const p = (im, x) => im.data[(30 * 64 + x) * 4];
    return { flowMid: p(f, 23), blendMid: p(b, 23), flowGhost: p(f, 12), blendGhost: p(b, 12) };
  });
  check('광학 흐름: 움직이는 물체를 가운데(중간 위치)에 새로 그림', flow.flowMid > 200 && flow.flowGhost < 30, JSON.stringify(flow));
  check('프레임 혼합은 반투명 두 겹(비교용)', flow.blendMid < 30 && flow.blendGhost > 100 && flow.blendGhost < 160, JSON.stringify(flow));
  await V('_set', 'test-video', { speed: 1, srcFps: 0, interp: 'sample', dur: vid.dur, trimIn: 0 });

  // 글자·단색 → 빈 위 트랙(V2)에
  await V('_seek', 0);
  await page.click('#vAddText');
  await page.waitForSelector('.modal');
  await page.fill('.modal [data-field="text"]', '안녕하세요');
  await modalOk();
  vs = await V('_state');
  const tc = vs.clips.find((c) => c.type === 'text');
  check('글자 클립 → V2 트랙 + 기본 모션(나타나기)', tc && tc.track === 'V2' && tc.kf && tc.preset === 'fadeIn', JSON.stringify(tc));
  // 단색 2개: 빨강(V3 아래) 매트 시험용
  await V('_seek', 20);
  await page.click('#vAddColor');
  vs = await V('_state');
  const cc = vs.clips.find((c) => c.type === 'color');
  check('단색 클립 → 빈 트랙(V2)', cc.track === 'V2', cc.track);
  await V('_seek', cc.start + 0.5);
  px = await V('_pixel', 20, 20);
  check('단색 클립이 화면에 그려짐(파랑)', px[2] > 200 && px[0] < 100, px.join(','));

  // Lumetri
  await V('_set', '단색 배경', { fill: '#808080' });
  const g0 = (await V('_pixel', 20, 20))[0];
  await V('_set', '단색 배경', { lum: { exposure: 1 } });
  const g1 = (await V('_pixel', 20, 20))[0];
  check('Lumetri 노출 +1 → 밝아짐', g1 > g0 + 30, `${g0}→${g1}`);
  await V('_set', '단색 배경', { fill: '#3355ff', lum: { sat: 0 } });
  px = await V('_pixel', 20, 20);
  check('Lumetri 채도 0 → 회색', Math.abs(px[0] - px[2]) < 4 && Math.abs(px[1] - px[2]) < 4, px.join(','));
  await V('_set', '단색 배경', { fill: '#808080', lum: { temp: 80 } });
  px = await V('_pixel', 20, 20);
  check('Lumetri 색온도 + → 따뜻하게(빨강>파랑)', px[0] > px[2] + 20, px.join(','));
  // 패널에서 슬라이더 (음성: 다른 클립은 영향 없음)
  await V('_set', '단색 배경', { fill: '#3355ff', lum: {} });
  await V('_select', '단색 배경');
  await page.click('#vProps [data-sec="video.lumetri"] > summary');
  await page.evaluate(() => { const r = [...document.querySelectorAll('#vProps label')].find((l) => l.textContent.startsWith('대비')).querySelector('input'); r.value = 60; r.dispatchEvent(new Event('input')); r.dispatchEvent(new Event('change')); });
  check('패널 슬라이더: 대비 60 저장', (await V('_clip', '단색 배경')).lum.contrast === 60);
  check('다른 클립의 색은 그대로', (await V('_clip', 'a')).lum.contrast === 0);
  // .cube LUT (반전)
  const cube = path.join(OUT, 'invert.cube');
  fs.writeFileSync(cube, 'TITLE "invert"\nLUT_3D_SIZE 2\n1 1 1\n0 1 1\n1 0 1\n0 0 1\n1 1 0\n0 1 0\n1 0 0\n0 0 0\n');
  await V('_set', '단색 배경', { lum: {} });
  await V('_select', '단색 배경');
  await page.setInputFiles('#vProps input[accept*="cube"]', cube);
  await page.waitForFunction(() => !!window.__studio.video._clip('단색 배경').lum.lutId);
  await V('_seek', (await V('_clip', '단색 배경')).start + 0.5);
  px = await V('_pixel', 20, 20);
  check('.cube LUT 적용: 파랑(#3355ff) → 반전(노랑 쪽)', px[0] > 180 && px[2] < 60, px.join(','));
  const badCube = path.join(OUT, 'bad.cube'); fs.writeFileSync(badCube, 'LUT_3D_SIZE 3\n0 0 0\n');
  await page.setInputFiles('#vProps input[accept*="cube"]', badCube);
  await page.waitForTimeout(300);
  check('잘못된 LUT 는 거절(음성)', /LUT 를 읽을 수 없습니다/.test(await page.textContent('#toast')), await page.textContent('#toast'));
  await V('_set', '단색 배경', { lum: {} });
  // 스코프
  await page.click('[data-sec="video.scopes"] > summary');
  const sc = await V('_scopes');
  check('스코프: 파랑 화면 → 평균 색 각도가 파랑 쪽(약 347°)', sc && sc.hueAngle > 330 && sc.hueAngle < 360, JSON.stringify(sc));
  const wavePx = await page.evaluate(() => { const c = document.getElementById('scWave'), x = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < x.length; i += 4) if (x[i + 1] > 60) n++; return n; });
  check('스코프: Waveform 이 그려짐', wavePx > 50, 'px=' + wavePx);
  check('스코프: 피부색 선(123°)·75% 색 막대 안내', /피부색 선 123°/.test(await page.textContent('#scInfo')), await page.textContent('#scInfo'));
  await V('_set', '단색 배경', { fill: '#ffffff' });
  check('스코프: 흰 화면 → 100 IRE 닿음 100%', (await V('_scopes')).clipHiPct === 100);
  await V('_set', '단색 배경', { fill: '#3355ff' });

  // 그래프 에디터 + Easy Ease
  await V('_select', '단색 배경');
  await V('_set', '단색 배경', { preset: 'custom', anim: { x: [{ t: 0, v: 0 }, { t: 2, v: 100 }] } });
  check('선형 키프레임: 1초에 50, 0.5초에 25', near(await V('_value', '단색 배경', 'x', 1), 50, 0.5) && near(await V('_value', '단색 배경', 'x', 0.5), 25, 0.5));
  await page.keyboard.press('F9');
  const e05 = await V('_value', '단색 배경', 'x', 0.5), e1 = await V('_value', '단색 배경', 'x', 1);
  check('Easy Ease(F9): 가운데 50 그대로, 시작은 천천히(0.5초 < 25)', near(e1, 50, 0.5) && e05 < 20, `${e05.toFixed(1)} / ${e1.toFixed(1)}`);
  check('Easy Ease: 시작 속도 ≈ 0, 가운데가 가장 빠름', Math.abs(await V('_speed', '단색 배경', 'x', 0.01)) < 5 && (await V('_speed', '단색 배경', 'x', 1)) > 60);
  await page.click('#vTabGraph');
  check('그래프 에디터 열림', await page.isVisible('#gCanvas') && !(await page.isVisible('#vTimeline')));
  check('그래프 에디터: 키가 있는 속성(X) 자동 선택', (await V('_graph')).prop === 'x');
  const k1 = await V('_graphPt', 1);
  await page.mouse.move(k1.x, k1.y); await page.mouse.down(); await page.mouse.move(k1.x, k1.y - 30, { steps: 5 }); await page.mouse.up();
  const kv = (await V('_clip', '단색 배경')).anim.x[1].v;
  check('그래프 에디터: 키를 위로 끌면 값이 커짐', kv > 100, String(kv));
  await page.click('#gSpeed');
  check('속도 그래프로 바꾸기', (await V('_graph')).mode === 'speed');
  await page.click('#gValue'); await page.click('#vTabTl');
  await V('_set', '단색 배경', { anim: {}, preset: 'none' });

  // 트랙 매트: V1 빨강, V2 가운데 작은 흰 사각(매트) → V1 은 가운데만 보임
  await V('_set', '단색 배경', { track: 'V1', start: 30, dur: 2, fill: '#ff0000', matte: 'alpha' });
  await page.click('#vAddColor');
  await V('_setLast', { name: '매트', track: 'V2', start: 30, dur: 2, fill: '#ffffff', tf: { x: 0, y: 0, s: 0.5, r: 0, o: 1 } });
  await V('_seek', 31);
  let pc = await V('_pixel', 640, 360), pe = await V('_pixel', 20, 20);
  check('Alpha 매트: 위 트랙 모양 안에만 아래 영상(빨강) 보임', pc[0] > 200 && pc[1] < 50 && pe[0] < 30, `${pc} / ${pe}`);
  check('매트로 쓴 클립(흰색)은 따로 안 보임', !(pc[0] > 200 && pc[1] > 200));
  await V('_set', '단색 배경', { matte: 'alphaInv' });
  pc = await V('_pixel', 640, 360); pe = await V('_pixel', 20, 20);
  check('Alpha 반전 매트: 가운데만 뚫림', pc[0] < 30 && pe[0] > 200, `${pc} / ${pe}`);
  await V('_set', '매트', { fill: '#000000' });
  await V('_set', '단색 배경', { matte: 'luma' });
  pc = await V('_pixel', 640, 360);
  check('Luma 매트: 매트가 검정이면 안 보임(음성)', pc[0] < 30, pc.join(','));
  await V('_set', '매트', { fill: '#ffffff' });
  pc = await V('_pixel', 640, 360);
  check('Luma 매트: 매트가 흰색이면 보임', pc[0] > 200, pc.join(','));
  await V('_set', '단색 배경', { matte: 'none' });
  pe = await V('_pixel', 640, 360);
  check('매트 끄면 매트 클립이 다시 보임(흰색)', pe[0] > 200 && pe[1] > 200, pe.join(','));

  // 자동 더킹: 대사(1kHz 말소리 흉내, 1~2초·3.5~4.3초) + 음악
  const sp1 = path.join(OUT, 'speech.wav'), mu1 = path.join(OUT, 'music.wav');
  fs.writeFileSync(sp1, wav(6, (s, r) => r() * 0.004 + (((s > 1 && s < 2) || (s > 3.5 && s < 4.3)) ? 0.4 * Math.sin(2 * Math.PI * 900 * s) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 5 * s)) : 0)));
  fs.writeFileSync(mu1, wav(6, (s) => 0.2 * Math.sin(2 * Math.PI * 220 * s) + 0.1 * Math.sin(2 * Math.PI * 330 * s)));
  await page.setInputFiles('#vImport', [sp1, mu1]);
  await page.waitForFunction(() => window.__studio.video._state().clips.filter((c) => c.type === 'audio').length === 2);
  await V('_set', 'speech', { start: 40, role: 'dialogue', track: 'A1' });
  await V('_set', 'music', { start: 40, role: 'music', track: 'A2' });
  await act('#vDuck');
  await page.waitForSelector('.modal');
  await page.click('.modal [data-ok]');
  await page.waitForFunction(() => window.__studio.video._clip('music').duck.length > 0, null, { timeout: 10000 }).catch(() => {});
  const mus = await V('_clip', 'music');
  const gIn = await V('_gain', 'music', 1.5), gOut = await V('_gain', 'music', 0.2), gGap = await V('_gain', 'music', 5.5);
  check('자동 더킹: 음악에 키프레임 생성', mus.duck.length >= 4, String(mus.duck.length));
  check('자동 더킹: 말하는 동안(1.5초) 음악 −15dB', near(gIn, Math.pow(10, -15 / 20), 0.02), gIn.toFixed(3));
  check('자동 더킹: 말 없을 때(0.2초·5.5초) 음악 그대로(음성)', gOut === 1 && gGap === 1, `${gOut} ${gGap}`);
  check('대사 클립 볼륨은 그대로', (await V('_gain', 'speech', 1.5)) === 1);
  check('타임라인에 더킹 선 표시', (await page.locator('.tlClip svg polyline').count()) >= 1);
  await act('#vDuckClear');
  check('더킹 지우기', (await V('_clip', 'music')).duck.length === 0);
  await page.keyboard.press('Control+z');

  // 트랙 추가·트랙 잠금
  await act('#vAddV');
  check('비디오 트랙 추가', (await V('_state')).tracks.includes('V4') || (await V('_state')).tracks.filter((x) => x[0] === 'V').length >= 3);
  await page.click('.tlRow[data-track="V1"] .tlLabel button[title*="잠그기"]');
  const aBefore = (await V('_clip', 'a')).start;
  const lb = await clipBox('a');
  await dragX(lb.x + lb.width / 2, lb.y + lb.height / 2, 120);
  check('잠근 트랙의 클립은 안 움직임(음성)', (await V('_clip', 'a')).start === aBefore);
  await page.click('.tlRow[data-track="V1"] .tlLabel button[title*="잠그기"]');

  // 프레임 정확 내보내기 (빨강 단색 구간만)
  await V('_set', '단색 배경', { fill: '#ff0000', lum: {}, matte: 'none' });
  await V('_set', '매트', { start: 50 });
  await V('_select', '단색 배경');
  await page.click('#vExport');
  await page.waitForSelector('.modal');
  check('내보내기: 프레임 정확(WebCodecs) 기본', (await page.inputValue('.modal [data-field="how"]')) === 'accurate');
  await page.selectOption('.modal [data-field="range"]', 'sel');
  await page.selectOption('.modal [data-field="q"]', '1500000');
  const [dlv] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click('.modal [data-ok]')]);
  const vPath = path.join(OUT, dlv.suggestedFilename()); await dlv.saveAs(vPath);
  const vHead = fs.readFileSync(vPath).subarray(0, 4);
  check('프레임 정확 내보내기 → WebM 파일', /video-.*\.webm$/.test(dlv.suggestedFilename()) && vHead[0] === 0x1a && vHead[1] === 0x45 && vHead[2] === 0xdf && vHead[3] === 0xa3, `${dlv.suggestedFilename()} ${fs.statSync(vPath).size}B`);
  const pb = await page.evaluate(async () => {
    const b = window.__studio.video._lastExport();
    const v = document.createElement('video'); v.muted = true; v.src = URL.createObjectURL(b);
    await new Promise((r) => { v.onloadeddata = r; v.onerror = r; setTimeout(r, 5000); });
    const out = { w: v.videoWidth, h: v.videoHeight, dur: v.duration };
    v.currentTime = 1.0; await new Promise((r) => { v.onseeked = r; setTimeout(r, 3000); });
    const c = document.createElement('canvas'); c.width = 64; c.height = 36; const x = c.getContext('2d'); x.drawImage(v, 0, 0, 64, 36);
    out.px = [...x.getImageData(32, 18, 1, 1).data];
    return out;
  });
  check('내보낸 영상이 다시 열림(1280×720, 길이 2초)', pb.w === 1280 && pb.h === 720 && near(pb.dur, 2, 0.15), JSON.stringify(pb));
  check('내보낸 영상 1초 지점 색 = 빨강(되감기 가능)', pb.px && pb.px[0] > 180 && pb.px[1] < 70, JSON.stringify(pb.px));
  // 실시간 녹화도 그대로 동작
  await page.click('#vExport');
  await page.waitForSelector('.modal');
  await page.selectOption('.modal [data-field="how"]', 'realtime');
  await page.selectOption('.modal [data-field="range"]', 'sel');
  const [dlr] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('.modal [data-ok]')]);
  check('실시간 녹화 내보내기', /video-.*\.(webm|mp4)$/.test(dlr.suggestedFilename()));
  await page.screenshot({ path: path.join(OUT, 'shot-video.png') });
  // 새로고침 후 복원 (트랙·LUT 포함)
  await page.waitForTimeout(600);
  const before2 = await V('_state');
  await page.reload();
  await page.waitForFunction(() => window.__studio && window.__studio.video);
  await page.waitForFunction((n) => window.__studio.video._state().clips.length === n, before2.clips.length, { timeout: 8000 }).catch(() => {});
  const after2 = await V('_state');
  check('새로고침 후 영상 프로젝트·트랙·파일 복원', after2.clips.length === before2.clips.length && after2.tracks.join() === before2.tracks.join(), `${after2.clips.length}/${before2.clips.length} ${after2.tracks}`);

  // 예전(v0.2) 프로젝트 불러오기
  await page.evaluate(() => {
    localStorage.setItem('studio.video.project.v1', JSON.stringify({ w: 1280, h: 720, fps: 30, bg: '#000000', clips: [
      { id: 'c1', name: '옛 단색', type: 'color', start: 0, dur: 3, trimIn: 0, speed: 1, volume: 1, muted: false, fadeIn: 0, fadeOut: 0, blend: 'source-over', fx: { brightness: 100, contrast: 100, saturate: 100, hue: 0, blur: 0, grayscale: 0, sepia: 0 }, kf: { from: { x: -100, y: 0, s: 1, r: 0, o: 1 }, to: { x: 0, y: 0, s: 1, r: 0, o: 1 }, ease: 'linear', span: 1, on: true }, preset: 'none', wiggle: 0, fill: '#00ff00' },
      { id: 'c2', name: '옛 글자', type: 'text', start: 1, dur: 2, trimIn: 0, speed: 1, volume: 1, muted: false, fadeIn: 0, fadeOut: 0, blend: 'source-over', fx: { brightness: 100, contrast: 100, saturate: 100, hue: 0, blur: 0, grayscale: 0, sepia: 0 }, kf: { from: { x: 0, y: 0, s: 1, r: 0, o: 1 }, to: { x: 0, y: 0, s: 1, r: 0, o: 1 }, ease: 'inOut', span: 1, on: false }, preset: 'none', wiggle: 0, text: 'hi' }] }));
  });
  await page.reload(); await page.waitForFunction(() => window.__studio && window.__studio.video && window.__studio.video._state().clips.length === 2, null, { timeout: 8000 }).catch(() => {});
  const old = await V('_state');
  check('예전 판 영상 프로젝트 → 트랙으로 변환(겹친 글자는 V2)', old.clips.length === 2 && old.clips[0].track === 'V1' && old.clips[1].track === 'V2', JSON.stringify(old.clips.map((c) => [c.name, c.track])));
  check('예전 키프레임 → 새 키프레임(1.5초에 x=-50)', near(await V('_value', '옛 단색', 'x', 1.5), -50, 0.5));

  // ==================== ③-2 영상: 파티클·빛나는 선·3D 레이어·트래킹 ====================
  {
    await page.click('[data-tab="video"]');
    page.once('dialog', (d) => d.accept());
    await act('#vNew');
    await page.waitForTimeout(200);
    check('새 영상 프로젝트', (await V('_state')).clips.length === 0);
    const canvasSum = (x0, y0, w, h) => page.evaluate(([x0, y0, w, h]) => { const d = document.getElementById('vCanvas').getContext('2d').getImageData(x0, y0, w, h).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] * 3 + d[i + 1] * 5 + d[i + 2] * 7; return s; }, [x0, y0, w, h]);
    // --- 파티클 ---
    await act('[data-click="vAddParticles"]');
    await page.waitForSelector('.modal');
    await page.selectOption('.modal [data-field="preset"]', 'snow');
    await page.click('.modal [data-ok]');
    let st = await V('_state');
    check('파티클 넣기(효과 메뉴) → 클립', st.clips.length === 1 && st.clips[0].type === 'particles' && st.clips[0].name === '눈 파티클', JSON.stringify(st.clips));
    await V('_seek', 2);
    const n1 = await V('_particles');
    check('눈 파티클: 처음부터 가득(수백 개)', n1 > 300, String(n1));
    const sumA = await canvasSum(0, 0, 1280, 720);
    await V('_seek', 4); await V('_seek', 2);
    check('파티클은 같은 시각이면 같은 그림(프레임 정확)', (await canvasSum(0, 0, 1280, 720)) === sumA);
    await V('_set', '눈 파티클', { pt: { ...(await V('_clip', '눈 파티클')).pt, prewarm: false } });
    await V('_seek', 0);
    check('처음부터 가득 끄면 0초엔 거의 없음(음성)', (await V('_particles')) < 3, String(await V('_particles')));
    await V('_seek', 2);
    const n2 = await V('_particles');
    await V('_set', '눈 파티클', { pt: { ...(await V('_clip', '눈 파티클')).pt, amount: 2 } });
    check('양 2배 → 입자 약 2배', (await V('_particles')) > n2 * 1.6, `${n2}→${await V('_particles')}`);
    await V('_select', '눈 파티클');
    await page.selectOption('#vProps [data-sec="video.particles"] select', 'fire');
    check('패널에서 종류 바꾸기(불) → 이름도 바뀜', (await V('_clip', '불 파티클'))?.pt.preset === 'fire');
    await V('_seek', 1);
    const fireSum = await canvasSum(560, 380, 160, 200);
    check('불 파티클: 아래쪽 가운데가 밝게 그려짐', fireSum > 160 * 200 * 150, String(fireSum));
    await page.keyboard.press('Delete');
    // --- 빛나는 선 ---
    await V('_seek', 0);
    await page.click('#vAddSaber');
    await page.waitForSelector('.modal');
    await page.fill('.modal [data-field="glow"]', '#ff0000');
    await page.click('.modal [data-ok]');
    await V('_set', '빛나는 선', { sb: { ...(await V('_clip', '빛나는 선')).sb, x1: -400, y1: 0, x2: 400, y2: 0, flicker: 0, grow: 0.8 } });
    check('빛나는 선: 기본 블렌드 = 스크린', (await V('_clip', '빛나는 선')).blend === 'screen');
    await V('_seek', 1);
    let core = await V('_pixel', 640, 360), glow = await V('_pixel', 640, 380), far = await V('_pixel', 640, 600);
    check('빛나는 선: 심은 흰색에 가까움', core[0] > 230 && core[1] > 200 && core[2] > 200, core.join(','));
    check('빛나는 선: 주변은 빛 색(빨강)으로 번짐', glow[0] > 30 && glow[0] > glow[1] * 2, glow.join(','));
    check('빛나는 선: 먼 곳은 어두움(음성)', far[0] < 20, far.join(','));
    await V('_seek', 0.2); // 그려지는 시간 0.8초 → 0.2초엔 앞 25%만
    const startPx = await V('_pixel', 260, 360), mid = await V('_pixel', 800, 360);
    check('그려지는 시간: 시작 쪽부터 그려짐(뒤쪽은 아직 없음)', startPx[0] > 200 && mid[0] < 40, `${startPx} / ${mid}`);
    await V('_set', '빛나는 선', { sb: { ...(await V('_clip', '빛나는 선')).sb, shape: 'text', text: 'HI', size: 200, grow: 0 } });
    await V('_seek', 1);
    check('빛나는 선: 글자 테두리 모양도 그림', (await canvasSum(440, 240, 400, 240)) > 400 * 240 * 30);
    await V('_select', '빛나는 선'); await page.keyboard.press('Delete');
    // --- 3D 레이어 ---
    await V('_seek', 0);
    await page.click('#vAddColor');
    await V('_setLast', { name: '판3D', tf: { x: 0, y: 0, s: 0.5, r: 0, o: 1, z: 0, rx: 0, ry: 0 } });
    await V('_seek', 1);
    const in2d = await V('_pixel', 330, 360), out2d = await V('_pixel', 310, 360);
    await V('_select', '판3D');
    await page.click('#vProps [data-sec="video.l3d"] > summary');
    await page.check('#vProps [data-sec="video.l3d"] input[type=checkbox]');
    st = await V('_state');
    check('3D 레이어 켜기(패널)', st.clips.find((c) => c.name === '판3D').l3d === true);
    check('3D 레이어: 모션에 깊이 Z·X/Y 회전 칸 생김', (await page.locator('#vProps .kfRow span', { hasText: '깊이 Z' }).count()) === 1);
    const in3d = await V('_pixel', 330, 360), out3d = await V('_pixel', 310, 360);
    check('3D 레이어(z=0, 회전 0)는 2D와 같은 자리·크기', in3d[2] > 200 && out3d[2] < 30 && in2d[2] > 200 && out2d[2] < 30, `${in3d}/${out3d}`);
    check('3D 렌더 정보', (await V('_last3d'))?.layers === 1);
    const camD = (await V('_camPose', {})).pos[2];
    check('기본 3D 카메라 거리 = (높이/2)/tan(20°) ≈ 989', Math.abs(camD - 989.09) < 0.5, String(camD));
    await V('_set', '판3D', { tf: { x: 0, y: 0, s: 0.5, r: 0, o: 1, z: 0, rx: 0, ry: 60 } });
    check('Y 회전 60° → 가로가 좁아짐(가장자리 빔), 가운데는 그대로', (await V('_pixel', 330, 360))[2] < 30 && (await V('_pixel', 640, 360))[2] > 200);
    await V('_set', '판3D', { tf: { x: 0, y: 0, s: 0.5, r: 0, o: 1, z: 989, rx: 0, ry: 0 } });
    check('깊이 Z +989(카메라 거리만큼 멀리) → 절반 크기', (await V('_pixel', 400, 360))[2] < 30 && (await V('_pixel', 500, 360))[2] > 200);
    await V('_set', '판3D', { tf: { x: 0, y: 0, s: 0.5, r: 0, o: 1, z: 0, rx: 0, ry: 0 } });
    // 거리 순서: 아래 트랙(초록)이 더 가까우면 앞에 보임
    await page.click('#vAddColor');
    await V('_setLast', { name: '초록3D', fill: '#00ff00', l3d: true, track: 'V1', tf: { x: 0, y: 0, s: 0.3, r: 0, o: 1, z: -200, rx: 0, ry: 0 } });
    await V('_set', '판3D', { track: 'V2', fill: '#ff0000' });
    let pc = await V('_pixel', 640, 360);
    check('3D 레이어는 트랙 순서가 아니라 거리 순서로 겹침(가까운 초록이 앞)', pc[1] > 200 && pc[0] < 50, pc.join(','));
    await V('_set', '초록3D', { tf: { x: 0, y: 0, s: 0.3, r: 0, o: 1, z: 200, rx: 0, ry: 0 } });
    pc = await V('_pixel', 640, 360);
    check('초록을 멀리 보내면 빨강이 앞(음성 확인)', pc[0] > 200 && pc[1] < 50, pc.join(','));
    await V('_select', '초록3D'); await page.keyboard.press('Delete');
    // 3D 카메라
    await V('_seek', 0);
    await act('[data-click="vAddCam"]');
    await V('_set', '3D 카메라', { start: 0, dur: 4 });
    await V('_seek', 1);
    check('3D 카메라(기본값) → 화면 그대로', (await V('_pixel', 330, 360))[0] > 200 && (await V('_pixel', 310, 360))[0] < 30 && (await V('_last3d')).cam === true);
    await V('_set', '3D 카메라', { tf: { x: 0, y: 0, s: 2, r: 0, o: 1, z: 0, rx: 0, ry: 0 } });
    check('카메라 줌 2배 → 판이 화면을 가득', (await V('_pixel', 40, 360))[0] > 200);
    await V('_set', '3D 카메라', { tf: { x: 0, y: 0, s: 1, r: 0, o: 1, z: 0, rx: 0, ry: 0 }, anim: { ry: [{ t: 0, v: 0, out: [1 / 3, 1 / 3], in: [2 / 3, 2 / 3] }, { t: 2, v: 70, out: [1 / 3, 1 / 3], in: [2 / 3, 2 / 3] }] } });
    await V('_seek', 2);
    check('카메라 키프레임(오빗 Y 0→70°) → 판이 옆으로 보여 좁아짐', (await V('_pixel', 400, 360))[0] < 30 && (await V('_pixel', 640, 360))[0] > 100);
    await V('_select', '3D 카메라');
    check('카메라 클립 패널: 불투명 칸 없음·3D 칸 있음', (await page.locator('#vProps .kfRow span', { hasText: '불투명' }).count()) === 0 && (await page.locator('#vProps .kfRow span', { hasText: 'Y 회전' }).count()) === 1);
    await page.keyboard.press('Delete');
    // 2D 클립은 카메라 영향 없음
    // 3D 조명
    await V('_seek', 1);
    const unlit = await V('_pixel', 640, 360);
    await act('[data-click="vAddLight"]');
    await V('_set', '3D 조명', { start: 0, dur: 4, amb: 0.2, tf: { x: 0, y: 0, s: 1, r: 0, o: 1, z: 2000, rx: 0, ry: 0 } });
    await V('_seek', 1);
    const back = await V('_pixel', 640, 360);
    await V('_set', '3D 조명', { tf: { x: 0, y: 0, s: 1, r: 0, o: 1, z: -600, rx: 0, ry: 0 } });
    const front = await V('_pixel', 640, 360);
    check('3D 조명: 뒤에서 비추면 어둡고(주변광만) 앞에서 비추면 밝음', back[0] < unlit[0] * 0.5 && front[0] > back[0] + 80, `${unlit} / ${back} / ${front}`);
    await V('_select', '3D 조명'); await page.keyboard.press('Delete');
    await V('_select', '판3D'); await page.keyboard.press('Delete');
    // --- 트래킹 ---
    const mv = await page.evaluate(async () => {
      const c = document.createElement('canvas'); c.width = 640; c.height = 360;
      const x = c.getContext('2d');
      const bg = document.createElement('canvas'); bg.width = 640; bg.height = 360; const bx = bg.getContext('2d');
      bx.fillStyle = '#202830'; bx.fillRect(0, 0, 640, 360);
      for (let i = 0; i < 400; i++) { bx.fillStyle = `rgb(${30 + (i * 37) % 40},${40 + (i * 53) % 30},${50 + (i * 29) % 30})`; bx.fillRect((i * 97) % 640, 50 + (i * 61) % 310, 6, 6); } // 위쪽 50px 는 무늬 없음(음성 시험용)
      const rec = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm;codecs=vp8', videoBitsPerSecond: 4e6 });
      const chunks = []; rec.ondataavailable = (e) => chunks.push(e.data);
      const done = new Promise((r) => { rec.onstop = r; });
      rec.start(100);
      const t0 = performance.now();
      await new Promise((res) => { const f = () => { const t = (performance.now() - t0) / 1000; x.drawImage(bg, 0, 0); const px = 120 + 160 * Math.min(t, 2), py = 120 + 50 * Math.min(t, 2); for (let yy = 0; yy < 5; yy++) for (let xx = 0; xx < 5; xx++) { x.fillStyle = [1,0,0,1,1, 0,1,1,0,0, 1,1,0,1,0, 0,0,1,1,1, 1,0,1,0,0][yy * 5 + xx] ? '#ffffff' : '#ff0000'; x.fillRect(px - 20 + xx * 8, py - 20 + yy * 8, 8, 8); } if (t < 2.4) requestAnimationFrame(f); else res(); }; f(); });
      rec.stop(); await done;
      return window.__studio.video.importFiles([new File(chunks, 'moving.webm', { type: 'video/webm' })]);
    });
    st = await V('_state');
    const mvc = st.clips.find((c) => c.type === 'video');
    check('트래킹 시험 영상 넣기', mv === 1 && mvc && mvc.dur > 2, JSON.stringify(mvc));
    await V('_select', 'moving');
    await V('_seek', mvc.start + 0.05);
    // 화면에서 빨강·흰 바둑판 가운데 찾기
    const redCenter = () => page.evaluate(() => { const d = document.getElementById('vCanvas').getContext('2d').getImageData(0, 0, 1280, 720).data; let sx = 0, sy = 0, n = 0; for (let y = 0; y < 720; y += 2) for (let x = 0; x < 1280; x += 2) { const i = (y * 1280 + x) * 4; if (d[i] > 170 && d[i + 1] < 90 && d[i + 2] < 90) { sx += x; sy += y; n++; } } return n ? { x: sx / n, y: sy / n, n } : null; });
    const rc0 = await redCenter();
    check('시험 영상: 움직이는 표식(반복 없는 무늬) 보임', rc0 && rc0.n > 20, JSON.stringify(rc0));
    await page.click('#vProps [data-sec="video.track"] > summary');
    // 음성: 무늬 없는 곳에 점 → 분석 거절
    await page.click('#vTrkAdd');
    check('추적점 추가 → 점 찍기 모드(십자 커서)', await page.evaluate(() => document.getElementById('vCanvas').classList.contains('picking')));
    const cr = await page.locator('#vCanvas').boundingBox();
    const toClient = (p) => ({ x: cr.x + (p.x / 1280) * cr.width, y: cr.y + (p.y / 720) * cr.height });
    let cp = toClient({ x: 1200, y: 24 });
    await page.mouse.click(cp.x, cp.y);
    await page.click('#vProps [data-trk-run="0"]');
    await page.waitForFunction(() => window.__studio.video._trackResult(), null, { timeout: 30000 });
    const rFlat = await V('_trackResult');
    check('무늬 없는 곳의 추적은 바로 멈춤(음성)', rFlat.lost === true && rFlat.frames < 10, JSON.stringify(rFlat));
    // 양성: 바둑판 위에 점 찍기 → 분석
    await page.click('#vProps [data-trk-pick="0"]');
    cp = toClient(rc0);
    await page.mouse.click(cp.x, cp.y);
    check('표식 위에 점 찍기 → 점 1개', (await V('_state')).clips.find((c) => c.name === 'moving').trk[0] === 1);
    await page.click('#vProps [data-trk-run="0"]');
    await page.waitForFunction(() => !!window.__studio.video._trackResult(), null, { timeout: 90000 });
    const rOk = await V('_trackResult');
    const npts = (await V('_state')).clips.find((c) => c.name === 'moving').trk[0];
    check('앞으로 분석 → 영상 끝까지 따라감', !rOk.lost && rOk.frames > 30 && npts > 30, JSON.stringify(rOk) + ' pts=' + npts);
    let worst = 0;
    for (const dt of [0.6, 1.2, 1.8, 2.3]) {
      if (mvc.start + dt >= mvc.start + mvc.dur) continue;
      await V('_seek', mvc.start + dt);
      const rc = await redCenter(), tsn = await V('_trackerScreen', 'moving', 0, mvc.start + dt);
      worst = Math.max(worst, Math.hypot(rc.x - tsn.x, rc.y - tsn.y));
    }
    check('추적 정확도: 실제 표식 위치와 원본 기준 4px 이내(화면 2배 → 8px)', worst < 8, 'worst=' + worst.toFixed(2) + 'px');
    const pA = await V('_trackerScreen', 'moving', 0, mvc.start + 0.3), pB = await V('_trackerScreen', 'moving', 0, mvc.start + 1.8);
    check('추적점이 실제로 움직임(오른쪽·아래로)', pB.x - pA.x > 300 && pB.y > pA.y + 60, `${JSON.stringify(pA)} → ${JSON.stringify(pB)}`);
    // 따라가기: 글자
    await V('_seek', mvc.start + 0.5);
    await page.click('#vAddText'); await page.waitForSelector('.modal'); await page.fill('.modal [data-field="text"]', '따라와'); await page.click('.modal [data-ok]');
    await V('_set', '글자: 따라와', { anim: {}, preset: 'none', start: mvc.start, dur: mvc.dur });
    await V('_select', '글자: 따라와');
    await page.click('#vProps [data-sec="video.follow"] > summary');
    await page.selectOption('#vProps [data-sec="video.follow"] select', { index: 1 });
    const fo = await V('_followOffset', '글자: 따라와', mvc.start + 1.5), tp = await V('_trackerScreen', 'moving', 0, mvc.start + 1.5);
    check('글자가 추적점을 따라감', fo && Math.abs(fo.x + 640 - tp.x) < 0.5 && Math.abs(fo.y + 360 - tp.y) < 0.5, JSON.stringify(fo));
    // 모자이크
    await V('_set', 'moving', { trkFx: { kind: 'mosaic', w: 120, h: 120, amt: 24, k: 0 } });
    await V('_set', '글자: 따라와', { follow: null, start: 30 });
    await V('_seek', mvc.start + 1.2);
    const tp2 = await V('_trackerScreen', 'moving', 0, mvc.start + 1.2);
    const distinct = await page.evaluate(([x, y]) => { const d = document.getElementById('vCanvas').getContext('2d').getImageData(Math.round(x) - 40, Math.round(y) - 40, 80, 80).data; const s = new Set(); for (let i = 0; i < d.length; i += 4) s.add(d[i] + ',' + d[i + 1] + ',' + d[i + 2]); return s.size; }, [tp2.x, tp2.y]);
    check('추적점 모자이크: 그 자리 색이 큰 덩어리로 뭉개짐(색 종류 적음)', distinct <= 25, 'colors=' + distinct);
    await V('_set', 'moving', { trkFx: { kind: 'none', w: 120, h: 120, amt: 24, k: 0 } });
    // 흔들림 보정
    await V('_select', 'moving');
    await page.check('#vProps [data-sec="video.track"] label:has-text("흔들림 보정") input');
    const s1 = await V('_trackerScreen', 'moving', 0, mvc.start + 0.4), s2 = await V('_trackerScreen', 'moving', 0, mvc.start + 2.0);
    const stb = await V('_stab', 'moving', mvc.start + 2.0);
    check('흔들림 보정: 추적점이 화면에 고정(2px 이내)', Math.hypot(s1.x - s2.x, s1.y - s2.y) < 2, `${JSON.stringify(s1)} ${JSON.stringify(s2)}`);
    check('흔들림 보정: 빈 가장자리를 가리는 자동 확대 > 1', stb && stb.zoom > 1.1, JSON.stringify(stb && stb.zoom));
    await V('_set', 'moving', { stab: { on: true, rot: false, zoom: 1 } }); // 확대 없이 보면 표식이 첫 자리에 그대로
    const s1z = await V('_trackerScreen', 'moving', 0, mvc.start + 0.4);
    await V('_seek', mvc.start + 2.0);
    const rcS = await redCenter();
    check('보정한 화면에서도 표식이 처음 자리 근처', rcS && Math.hypot(rcS.x - s1z.x, rcS.y - s1z.y) < 8, JSON.stringify(rcS) + ' vs ' + JSON.stringify(s1z));
    // 새로고침 뒤 추적점 유지
    await page.waitForTimeout(600);
    await page.reload(); await page.waitForFunction(() => window.__studio && window.__studio.video);
    await page.waitForFunction(() => window.__studio.video._state().clips.some((c) => c.name === 'moving'), null, { timeout: 8000 }).catch(() => {});
    const after = (await V('_state')).clips.find((c) => c.name === 'moving');
    check('새로고침 뒤 추적점·보정 유지', after && after.trk[0] === npts && (await V('_clip', 'moving')).stab.on === true);
    await page.click('[data-tab="video"]');
    await V('_select', 'moving'); await V('_seek', mvc.start + 1);
    await page.screenshot({ path: path.join(OUT, 'shot-track.png') });
  }

  // ==================== ④ 갤러리 ====================
  await page.click('[data-tab="gallery"]');
  const cards = await page.locator('.card').count();
  check('갤러리 카드', cards >= 2, String(cards));
  check('갤러리: 영상으로 보내기 버튼', (await page.locator('.card button:has-text("영상으로")').count()) === cards);
  check('갤러리에 생성 관련 버튼 없음', (await page.locator('.card button:has-text("문장 다시")').count()) === 0);

  // ==================== 모바일 ====================
  const m = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await m.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if (u.protocol === 'file:' || u.protocol === 'blob:' || u.protocol === 'data:') return route.continue();
    if (u.hostname !== 'studio.test') return route.abort();
    let p = path.join(ROOT, decodeURIComponent(u.pathname)); if (p.endsWith('/')) p += 'index.html';
    if (!fs.existsSync(p)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ status: 200, body: fs.readFileSync(p), headers: { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' } });
  });
  const mp = await m.newPage();
  const merr = []; mp.on('pageerror', (e) => merr.push(e.message));
  await mp.goto(BASE); await mp.waitForFunction(() => window.__studio && window.__studio.video);
  for (const t of ['paint', 'scene', 'video', 'gallery']) {
    await mp.click(`[data-tab="${t}"]`); await mp.waitForTimeout(250);
    const ov = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(`모바일 390px ${t}: 가로 넘침 없음`, ov <= 0, 'overflow=' + ov);
  }
  await mp.click('[data-tab="paint"]');
  await mp.screenshot({ path: path.join(OUT, 'shot-mobile.png') });
  check('모바일 오류 없음', merr.length === 0, merr.join('|'));

  check('인터넷 주소를 부르지 않음' + (MODE === 'local' ? ' (로컬: 0건)' : ''), outside.length === 0, outside.slice(0, 3).join(','));
  check('전체 실행 중 페이지 오류 없음', errors.filter((e) => !/Failed to load resource/.test(e)).length === 0, errors.join(' | '));
  const fail = results.filter((r) => !r.ok);
  console.log(`\n결과: ${results.length - fail.length}/${results.length} 통과  (스크린샷: ${OUT})`);
  await browser.close();
  process.exit(fail.length ? 1 : 0);
})().catch((e) => { console.error('시험 중단:', e); process.exit(2); });
