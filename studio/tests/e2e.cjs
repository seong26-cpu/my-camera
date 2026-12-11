// 나의 아트 스튜디오 e2e 시험 (Playwright) — 서버 없이 route 로 파일 제공, 생성 엔진은 가짜 응답
// node tests/e2e.cjs            웹판
// node tests/e2e.cjs --local    로컬판(한 파일, file://)
// node tests/e2e.cjs --offline  오프라인 전용판(한 파일, 생성 없음, 인터넷 0건)
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '../..');
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-e2e-'));
const MODE = process.argv.includes('--offline') ? 'offline' : process.argv.includes('--local') ? 'local' : 'web';
const BASE = MODE === 'offline' ? 'file://' + path.join(ROOT, 'studio/local/art-studio-offline.html')
  : MODE === 'local' ? 'file://' + path.join(ROOT, 'studio/local/art-studio-local.html') : 'http://studio.test/studio/';
const ONLINE = MODE !== 'offline';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };
console.log('대상:', { web: '웹판', local: '로컬판(한 파일)', offline: '오프라인 전용판(한 파일)' }[MODE]);

function png(w, h, rgb) {
  const crc = (b) => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } let x = 0xffffffff; for (const v of b) x = t[(x ^ v) & 255] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * (w * 3 + 1) + 1 + x * 3; raw[i] = rgb[0]; raw[i + 1] = rgb[1]; raw[i + 2] = rgb[2]; }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const results = [];
const check = (name, ok, info = '') => { results.push({ name, ok: !!ok, info }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  — ' + info : ''}`); };

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, acceptDownloads: true });
  const genCalls = [];
  let genMode = 'cors';
  await ctx.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if (u.protocol === 'file:' || u.protocol === 'blob:' || u.protocol === 'data:') return route.continue();
    if (u.hostname === 'studio.test') {
      let p = path.join(ROOT, decodeURIComponent(u.pathname));
      if (p.endsWith('/')) p += 'index.html';
      if (!p.startsWith(ROOT) || !fs.existsSync(p)) return route.fulfill({ status: 404, body: 'nf' });
      return route.fulfill({ status: 200, body: fs.readFileSync(p), headers: { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' } });
    }
    if (u.hostname === 'image.pollinations.ai') {
      genCalls.push(u.href);
      if (genMode === 'limit') return route.fulfill({ status: 402, body: '{"error":"limit"}', headers: { 'content-type': 'application/json', 'retry-after': '30', 'access-control-allow-origin': '*', 'access-control-expose-headers': 'Retry-After' } });
      if (genMode === 'nocors' && route.request().resourceType() === 'fetch') return route.abort('failed');
      return route.fulfill({ status: 200, body: png(64, 48, [30, 160, 90]), headers: { 'content-type': 'image/png', 'access-control-allow-origin': '*' } });
    }
    return route.abort();
  });

  const page = await ctx.newPage();
  const errors = [];
  const outside = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('request', (r) => { const u = r.url(); if (/^https?:/.test(u) && !u.startsWith('http://studio.test/') && !u.startsWith('https://image.pollinations.ai/')) outside.push(u); if (MODE === 'offline' && /^https?:/.test(u)) outside.push(u); });

  await page.goto(BASE);
  await page.waitForFunction(() => window.__studio && window.__studio.video && window.__studio.scene);
  check('앱이 오류 없이 열림', errors.length === 0, errors.join(' | '));
  const ver = await page.textContent('#ver');
  if (MODE === 'local') check('로컬판 표시', /로컬판/.test(ver), ver);
  if (MODE === 'offline') {
    check('오프라인 전용판 표시', /오프라인 전용판/.test(ver), ver);
    check('오프라인: 생성 탭 없음', (await page.locator('[data-tab="gen"]').count()) === 0 && (await page.locator('#tab-gen').count()) === 0);
    check('오프라인: 생성 기능 객체 없음', await page.evaluate(() => !window.__studio.gen));
    const csp = await page.evaluate(() => document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content || '');
    check('오프라인: 인터넷 차단 규칙(CSP) 있음', /default-src 'none'/.test(csp) && /connect-src data: blob:/.test(csp), csp.slice(0, 60));
  }
  if (MODE !== 'web') {
    const files = await page.evaluate(() => [...document.querySelectorAll('script[src],link[href]')].map((e) => e.getAttribute('src') || e.getAttribute('href')).filter((u) => !u.startsWith('data:')));
    check('한 파일: 바깥 파일을 부르지 않음', files.length === 0, files.join(','));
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
  const menu = async (btnText, itemId) => { await page.click(`.menuBtn:has-text("${btnText}")`); await page.click('#' + itemId); };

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
  await page.click('#pExport');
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
  await page.click('#pToGallery');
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
  const [dlz] = await Promise.all([page.waitForEvent('download'), page.click('#sSave')]);
  const gzPath = path.join(OUT, dlz.suggestedFilename()); await dlz.saveAs(gzPath);
  const gzHead = fs.readFileSync(gzPath).subarray(0, 2);
  check('장면 압축 저장(.json.gz)', /\.json\.gz$/.test(dlz.suggestedFilename()) && gzHead[0] === 0x1f && gzHead[1] === 0x8b, dlz.suggestedFilename() + ' ' + fs.statSync(gzPath).size + 'B');
  page.once('dialog', (d) => d.accept());
  await page.click('#sNew');
  check('새 장면 → 0개', (await S('_state')).count === 0);
  await page.setInputFiles('#sLoad', gzPath);
  await page.waitForFunction(() => window.__studio.scene._state().count === 11);
  await S('_select', '사람 2');
  check('압축 파일 불러오기 + 사람 자세·체형 유지', (await S('_preset')) === 'wave' && (await S('_joint', 'rShoulder'))[2] === -150 && (await S('_body')).female === true && (await S('_body')).pants === '#ff0000');
  // 장면 설명
  await page.click('#sDescribe');
  if (ONLINE) {
    const pr = await page.inputValue('#gPrompt');
    check('장면 → 생성 문장(사람 자세 포함)', /woman in a \w+ shirt and red pants, waving/.test(pr), pr.match(/a woman[^;]*/)?.[0] || pr.slice(0, 300));
    await page.click('[data-tab="scene"]');
  } else {
    check('오프라인: 장면 설명은 복사 안내', /복사|장면 설명/.test(await page.textContent('#toast')) || (await page.evaluate(() => !!document.querySelector('.toast.show'))), await page.textContent('#toast'));
  }
  // 장면 찍기 (압축 저장 대화 상자)
  await page.click('#sShot');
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

  // ==================== ⑤ 영상·모션 ====================
  await page.click('[data-tab="video"]'); await page.waitForTimeout(300);
  const V = (fn, ...a) => page.evaluate(([f, a]) => window.__studio.video[f](...a), [fn, a]);
  check('영상 탭 열림', await page.isVisible('#vCanvas'));
  // 사진 2장 한꺼번에
  await page.setInputFiles('#vImport', [f1, f2]);
  await page.waitForFunction(() => window.__studio.video._state().clips.length === 2);
  let vs = await V('_state');
  check('사진 2장 → 이어 붙은 클립 2개', vs.clips[0].start === 0 && vs.clips[1].start === vs.clips[0].dur, JSON.stringify(vs.clips.map((c) => [c.name, c.start, c.dur])));
  // 테스트 영상 만들기 (브라우저 안에서 녹화) → 넣기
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
    const n = await window.__studio.video.importFiles([file]);
    return { n, size: file.size };
  });
  vs = await V('_state');
  const vid = vs.clips.find((c) => c.type === 'video');
  check('영상 파일 넣기', made.n === 1 && vid && vid.dur > 1 && vid.dur < 2.5, JSON.stringify(made) + ' ' + JSON.stringify(vid));
  // 나누기
  await V('_select', 'test-video');
  await V('_seek', vid.start + 0.6);
  await page.keyboard.press('s');
  vs = await V('_state');
  const parts = vs.clips.filter((c) => c.type === 'video');
  check('나누기(S): 영상이 둘로, 뒤쪽은 원본 0.6초부터', parts.length === 2 && Math.abs(parts[1].trimIn - 0.6) < 0.06 && Math.abs(parts[0].dur - 0.6) < 0.06, JSON.stringify(parts));
  await page.keyboard.press('Control+z');
  check('나누기 되돌리기', (await V('_state')).clips.filter((c) => c.type === 'video').length === 1);
  // 글자 클립
  await V('_seek', 0);
  await page.click('#vAddText');
  await page.waitForSelector('.modal');
  await page.fill('.modal [data-field="text"]', '안녕하세요');
  await modalOk();
  vs = await V('_state');
  const tc = vs.clips.find((c) => c.type === 'text');
  check('글자 클립 + 기본 모션(나타나기)', tc && tc.kf && tc.preset === 'fadeIn', JSON.stringify(tc));
  // 단색 클립 그리기 확인
  await page.click('#vAddColor');
  vs = await V('_state');
  const cc = vs.clips.find((c) => c.type === 'color');
  await V('_seek', cc.start + 0.5);
  px = await V('_pixel', 20, 20);
  check('단색 클립이 화면에 그려짐(파랑)', px[2] > 200 && px[0] < 100, px.join(','));
  // 모션 프리셋
  await V('_select', cc.name);
  const presetSel = page.locator('#vProps label:has-text("모션 프리셋") select');
  await presetSel.selectOption('pop');
  const tr0 = await V('_transform', cc.name, 0);
  const tr1 = await V('_transform', cc.name, 2.9);
  check('모션 프리셋: 톡 튀어나오기 (시작 작게 → 끝 원래 크기)', tr0.s < 0.3 && Math.abs(tr1.s - 1) < 0.01, `${tr0.s.toFixed(2)} → ${tr1.s.toFixed(2)}`);
  // 블렌드·효과
  await page.locator('#vProps label:has-text("블렌드 모드") select').selectOption('screen');
  check('클립 블렌드 모드', (await V('_clip', cc.name)).blend === 'screen');
  // 페이드
  const fin = page.locator('#vProps label:has-text("페이드 인") input');
  await fin.fill('1'); await fin.press('Enter');
  const trf = await V('_transform', cc.name, 0.5);
  check('페이드 인 1초 → 0.5초에 반투명', trf.o > 0.1 && trf.o < 0.9, String(trf.o));
  // 타임라인 끌기
  await V('_setPPS', 60);
  const bar = page.locator(`.tlClip:has-text("단색 배경")`);
  const bb = await bar.boundingBox();
  const startBefore = (await V('_clip', cc.name)).start;
  await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await page.mouse.down();
  await page.mouse.move(bb.x + bb.width / 2 + 60, bb.y + bb.height / 2, { steps: 8 }); await page.mouse.up();
  const startAfter = (await V('_clip', cc.name)).start;
  check('타임라인: 클립 끌어서 옮기기(약 1초)', Math.abs(startAfter - startBefore - 1) < 0.2, `${startBefore}→${startAfter}`);
  // 오른쪽 끝 끌기 → 길이
  const bb2 = await bar.boundingBox();
  const durBefore = (await V('_clip', cc.name)).dur;
  await page.mouse.move(bb2.x + bb2.width - 3, bb2.y + bb2.height / 2); await page.mouse.down();
  await page.mouse.move(bb2.x + bb2.width - 3 + 60, bb2.y + bb2.height / 2, { steps: 8 }); await page.mouse.up();
  check('타임라인: 오른쪽 끝 끌기 → 길이 늘림', (await V('_clip', cc.name)).dur > durBefore + 0.7, `${durBefore}→${(await V('_clip', cc.name)).dur}`);
  // 내보내기 (짧게: 고른 클립 구간만)
  await page.click('#vExport');
  await page.waitForSelector('.modal');
  await page.selectOption('.modal [data-field="range"]', 'sel');
  await page.selectOption('.modal [data-field="q"]', '1500000');
  const [dlv] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('.modal [data-ok]')]);
  const vPath = path.join(OUT, dlv.suggestedFilename()); await dlv.saveAs(vPath);
  const vSize = fs.statSync(vPath).size;
  check('영상 내보내기(WebM, 낮은 용량)', /video-.*\.(webm|mp4)$/.test(dlv.suggestedFilename()) && vSize > 1000, `${dlv.suggestedFilename()} ${vSize}B`);
  // 내보낸 영상이 다시 재생되는지
  const playable = await page.evaluate(async () => {
    const b = window.__studio.video._lastExport();
    const v = document.createElement('video'); v.muted = true; v.src = URL.createObjectURL(b);
    return await new Promise((r) => { v.onloadeddata = () => r({ w: v.videoWidth, h: v.videoHeight }); v.onerror = () => r(null); setTimeout(() => r(null), 5000); });
  });
  check('내보낸 영상이 다시 열림(1280×720)', playable && playable.w === 1280 && playable.h === 720, JSON.stringify(playable));
  await page.screenshot({ path: path.join(OUT, 'shot-video.png') });
  // 새로고침 후 영상 프로젝트 복원 (미디어는 IndexedDB)
  await page.waitForTimeout(600);
  const nClips = (await V('_state')).clips.length;
  await page.reload();
  await page.waitForFunction(() => window.__studio && window.__studio.video);
  await page.waitForFunction((n) => window.__studio.video._state().clips.length === n, nClips, { timeout: 8000 }).catch(() => {});
  check('새로고침 후 영상 프로젝트·파일 복원', (await V('_state')).clips.length === nClips, `${(await V('_state')).clips.length}/${nClips}`);

  // ==================== ③ 이미지 생성 (온라인판만) ====================
  if (ONLINE) {
    await page.click('[data-tab="gen"]');
    await page.evaluate(() => localStorage.removeItem('studio.gen.lastAt'));
    await page.reload(); await page.waitForFunction(() => window.__studio && window.__studio.gen);
    await page.fill('#gPrompt', 'a cozy cabin in snow');
    await page.selectOption('#gRatio', '1024x576');
    await page.click('#gGo');
    await page.waitForFunction(() => /완료|실패/.test(document.getElementById('gStatus').textContent), null, { timeout: 15000 });
    const u = new URL(genCalls[0]);
    check('생성 요청 주소', u.pathname.startsWith('/prompt/a%20cozy%20cabin') && u.searchParams.get('width') === '1024');
    check('생성 완료 + 갤러리 저장', /완료.*갤러리/.test(await page.textContent('#gStatus')));
    check('45초 간격 표시', /초 뒤/.test(await page.textContent('#gWait')));
    await page.evaluate(() => localStorage.removeItem('studio.gen.lastAt'));
    await page.reload(); await page.waitForFunction(() => window.__studio && window.__studio.gen);
    genMode = 'limit';
    await page.click('#gGo');
    await page.waitForFunction(() => /실패/.test(document.getElementById('gStatus').textContent));
    check('402 한도 초과 안내', /간격 초과\(402\)/.test(await page.textContent('#gStatus')));
  }

  // ==================== ④ 갤러리 ====================
  await page.click('[data-tab="gallery"]');
  const cards = await page.locator('.card').count();
  check('갤러리 카드', cards >= (ONLINE ? 3 : 2), String(cards));
  check('갤러리: 영상으로 보내기 버튼', (await page.locator('.card button:has-text("영상으로")').count()) === cards);
  if (!ONLINE) check('오프라인: 갤러리에 생성 관련 버튼 없음', (await page.locator('.card button:has-text("문장 다시")').count()) === 0);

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
  for (const t of ['paint', 'scene', 'video', ...(ONLINE ? ['gen'] : []), 'gallery']) {
    await mp.click(`[data-tab="${t}"]`); await mp.waitForTimeout(250);
    const ov = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(`모바일 390px ${t}: 가로 넘침 없음`, ov <= 0, 'overflow=' + ov);
  }
  await mp.click('[data-tab="paint"]');
  await mp.screenshot({ path: path.join(OUT, 'shot-mobile.png') });
  check('모바일 오류 없음', merr.length === 0, merr.join('|'));

  check('생성 엔진 말고 다른 인터넷 주소를 부르지 않음' + (MODE === 'offline' ? ' (오프라인: 0건)' : ''), outside.length === 0, outside.slice(0, 3).join(','));
  if (MODE === 'offline') check('오프라인: 생성 엔진 호출 0건', genCalls.length === 0);
  check('전체 실행 중 페이지 오류 없음', errors.filter((e) => !/Failed to load resource/.test(e)).length === 0, errors.join(' | '));
  const fail = results.filter((r) => !r.ok);
  console.log(`\n결과: ${results.length - fail.length}/${results.length} 통과  (스크린샷: ${OUT})`);
  await browser.close();
  process.exit(fail.length ? 1 : 0);
})().catch((e) => { console.error('시험 중단:', e); process.exit(2); });
