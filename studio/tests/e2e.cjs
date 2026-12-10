// 나의 아트 스튜디오 e2e 시험 — 서버 없이 Playwright route 로 파일 제공, 생성 엔진은 가짜 응답
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '../..');
const LOCAL = process.argv.includes('--local');
const BASE = LOCAL ? 'file://' + path.join(ROOT, 'studio/local/art-studio-local.html') : 'http://studio.test/studio/';
console.log('대상:', LOCAL ? '로컬판(한 파일, file://)' : '웹판');
const OUT = require('os').tmpdir();
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

// 단색 PNG 만들기 (가짜 생성 결과)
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
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 }, acceptDownloads: true });
  const genCalls = [];
  let genMode = 'cors'; // cors | nocors | limit
  await ctx.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if (u.protocol === 'file:') return route.continue();
    if (u.hostname === 'studio.test') {
      let p = path.join(ROOT, decodeURIComponent(u.pathname));
      if (p.endsWith('/')) p += 'index.html';
      if (!p.startsWith(ROOT) || !fs.existsSync(p)) return route.fulfill({ status: 404, body: 'nf' });
      return route.fulfill({ status: 200, body: fs.readFileSync(p), headers: { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' } });
    }
    if (u.hostname === 'image.pollinations.ai') {
      genCalls.push(u.href);
      if (genMode === 'limit') return route.fulfill({ status: 402, body: '{"error":"limit"}', headers: { 'content-type': 'application/json', 'retry-after': '30', 'access-control-allow-origin': '*', 'access-control-expose-headers': 'Retry-After' } });
      // CORS 차단 흉내: fetch 요청은 네트워크 오류(TypeError), <img> 요청은 성공
      if (genMode === 'nocors' && route.request().resourceType() === 'fetch') return route.abort('failed');
      const h = { 'content-type': 'image/png' };
      if (genMode === 'cors') h['access-control-allow-origin'] = '*';
      return route.fulfill({ status: 200, body: png(64, 48, [30, 160, 90]), headers: h });
    }
    return route.abort();
  });

  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  const outside = [];
  page.on('request', (r) => { const u = r.url(); if (/^https?:/.test(u) && !u.startsWith('http://studio.test/') && !u.startsWith('https://image.pollinations.ai/')) outside.push(u); });
  await page.goto(BASE);
  await page.waitForFunction(() => window.__studio && window.__studio.gen);
  check('앱이 오류 없이 열림', errors.length === 0, errors.join(' | '));
  if (LOCAL) {
    check('로컬판 표시', /로컬판/.test(await page.textContent('#ver')));
    const files = await page.evaluate(() => [...document.querySelectorAll('script[src],link[href]')].map((e) => e.getAttribute('src') || e.getAttribute('href')).filter((u) => !u.startsWith('data:')));
    check('로컬판: 바깥 파일을 부르지 않음(한 파일)', files.length === 0, files.join(','));
  }

  // ---------- ① 캔버스 ----------
  const P = (fn, ...a) => page.evaluate(([f, a]) => window.__studio.paint[f](...a), [fn, a]);
  let st = await P('_state');
  check('캔버스 기본: 1024×1024, 레이어 2개(배경+레이어1)', st.W === 1024 && st.layers.length === 2 && st.active === 1, JSON.stringify(st.layers));
  const scr = async (x, y) => P('_toScreen', x, y);
  async function drag(points) {
    const a = await scr(...points[0]);
    await page.mouse.move(a.x, a.y); await page.mouse.down();
    for (const pt of points.slice(1)) { const b = await scr(...pt); await page.mouse.move(b.x, b.y, { steps: 6 }); }
    await page.mouse.up();
  }
  await page.fill('#pColor', '#ff0000');
  await page.evaluate(() => { const s = document.getElementById('pSize'); s.value = 20; s.dispatchEvent(new Event('input')); });
  await drag([[100, 200], [500, 200]]);
  let px = await P('_pixel', 300, 200);
  check('붓: 빨간 선이 그려짐', px[0] > 200 && px[1] < 60 && px[2] < 60, px.join(','));
  check('붓: 배경 레이어는 그대로(레이어 분리)', (await P('_layerPixel', 0, 300, 200)).join(',') === '255,255,255,255');
  st = await P('_state'); check('되돌리기 기록 1개', st.undo === 1);

  // 반투명 붓: 겹쳐 그려도 한 획 안에서는 진해지지 않음
  await page.evaluate(() => { const s = document.getElementById('pAlpha'); s.value = 50; s.dispatchEvent(new Event('input')); });
  await page.fill('#pColor', '#0000ff');
  await drag([[100, 400], [500, 400], [100, 400], [500, 400]]);
  px = await P('_layerPixel', 1, 300, 400);
  check('불투명 50%: 한 획 겹침이 누적되지 않음', Math.abs(px[3] - 128) <= 3, 'alpha=' + px[3]);
  await page.evaluate(() => { const s = document.getElementById('pAlpha'); s.value = 100; s.dispatchEvent(new Event('input')); });

  await page.click('#pUndo');
  px = await P('_layerPixel', 1, 300, 400);
  check('되돌리기: 파란 선이 사라짐', px[3] === 0, px.join(','));
  await page.click('#pRedo');
  px = await P('_layerPixel', 1, 300, 400);
  check('다시 하기: 파란 선 복구', px[3] > 100);
  await page.keyboard.press('Control+z');
  check('Ctrl+Z 단축키', (await P('_layerPixel', 1, 300, 400))[3] === 0);

  // 지우개
  await page.click('[data-tool="eraser"]');
  await drag([[250, 180], [350, 220]]);
  check('지우개: 빨간 선 일부 지워짐', (await P('_layerPixel', 1, 300, 200))[3] < 20);

  // 사각형 + 채우기
  await page.click('[data-tool="rect"]');
  await page.fill('#pColor', '#000000');
  await page.evaluate(() => { const s = document.getElementById('pSize'); s.value = 6; s.dispatchEvent(new Event('input')); });
  await drag([[600, 600], [900, 900]]);
  check('사각형: 테두리 그려짐', (await P('_pixel', 600, 750))[0] < 40);
  check('사각형: 안쪽은 비어 있음', (await P('_pixel', 750, 750))[0] > 240);
  await page.click('[data-tool="fill"]');
  await page.fill('#pColor', '#ffcc00');
  const c = await scr(750, 750); await page.mouse.click(c.x, c.y);
  px = await P('_pixel', 750, 750);
  check('채우기: 사각형 안쪽만 노랗게', px[0] > 240 && px[1] > 190 && px[2] < 30, px.join(','));
  check('채우기: 사각형 밖은 그대로', (await P('_pixel', 950, 950)).join(',') === '255,255,255,255');
  // 색 뽑기
  await page.click('[data-tool="picker"]');
  const c2 = await scr(750, 750); await page.mouse.click(c2.x, c2.y);
  check('색 뽑기: 노란색을 집음', (await page.inputValue('#pColor')) === '#ffcc00', await page.inputValue('#pColor'));
  // 원, 직선
  await page.click('[data-tool="ellipse"]'); await page.fill('#pColor', '#00aa00');
  await drag([[100, 600], [400, 900]]);
  check('원: 가장자리 그려짐', (await P('_pixel', 100, 750))[1] > 120);
  await page.click('[data-tool="line"]');
  await drag([[50, 1000], [950, 1000]]);
  check('직선 그려짐', (await P('_pixel', 500, 1000))[1] > 120);

  // 레이어
  await page.click('#lAdd');
  st = await P('_state'); check('레이어 추가 → 3개', st.layers.length === 3 && st.active === 2);
  await page.click('#layerList li:nth-child(2) button'); // 레이어 1 숨기기 (목록은 위에서부터: 레이어2, 레이어1, 배경)
  st = await P('_state');
  check('레이어 숨기기', st.layers[1].visible === false);
  check('숨긴 레이어 그림은 합성에서 빠짐', (await P('_pixel', 750, 750)).join(',') === '255,255,255,255');
  await page.click('#layerList li:nth-child(2) button');
  page.once('dialog', (d) => d.accept());
  await page.click('#lDel');
  st = await P('_state'); check('레이어 삭제 → 2개', st.layers.length === 2);

  // 확대
  const before = (await P('_state')).vt.s;
  const mid = await scr(512, 512);
  await page.mouse.move(mid.x, mid.y); await page.mouse.wheel(0, -400);
  const after = (await P('_state')).vt.s;
  check('휠 확대', after > before * 1.3, `${before.toFixed(3)}→${after.toFixed(3)}`);
  await page.keyboard.press('0');
  check('0 키: 화면 맞춤', Math.abs((await P('_state')).vt.s - before) < 0.01);

  // 사진 넣기
  fs.writeFileSync(path.join(OUT, 'fixture.png'), png(200, 100, [10, 20, 200]));
  await page.setInputFiles('#pImport', path.join(OUT, 'fixture.png'));
  await page.waitForFunction(() => window.__studio.paint._state().layers.length === 3);
  px = await P('_pixel', 512, 512);
  check('사진 넣기: 새 레이어에 비율 맞춰 들어감', px[2] > 180 && px[0] < 40, px.join(','));
  check('사진 넣기: 비율 유지(위쪽 여백은 투명)', (await P('_layerPixel', 2, 512, 100))[3] === 0);

  // PNG 저장, 갤러리 담기
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#pExport')]);
  check('PNG 저장 다운로드', /canvas-.*\.png$/.test(dl.suggestedFilename()), dl.suggestedFilename());
  await page.click('#pToGallery');
  await page.waitForFunction(async () => (await window.__studio.gallery.all()).length === 1);
  check('갤러리에 담기', true);
  await page.screenshot({ path: path.join(OUT, 'shot-paint.png') });

  // ---------- ② 3D ----------
  await page.click('[data-tab="scene"]');
  await page.waitForTimeout(400);
  const S = (fn, ...a) => page.evaluate(([f, a]) => window.__studio.scene[f](...a), [fn, a]);
  let ss = await S('_state');
  check('3D: 예시 장면 4개 물체', ss.count === 4, ss.names.join(','));
  const glOk = await page.evaluate(() => { const c = document.querySelector('#sceneStage canvas'); return c && c.width > 100; });
  check('3D: WebGL 캔버스 생성', glOk);
  for (const t of ['box', 'sphere', 'cylinder', 'cone', 'plane', 'person', 'light']) await page.click(`[data-add="${t}"]`);
  ss = await S('_state');
  check('3D: 7종 넣기 → 11개', ss.count === 11, ss.names.slice(4).join(','));
  check('3D: 넣은 물체가 자동 선택', ss.selected === '조명 1', ss.selected);
  await page.click('#sDup');
  ss = await S('_state'); check('복제', ss.count === 12 && ss.selected === '조명 1 복사');
  await page.keyboard.press('Delete');
  ss = await S('_state'); check('Delete 키 삭제', ss.count === 11 && ss.selected === null);
  await page.click('#sUndo');
  ss = await S('_state'); check('3D 되돌리기: 삭제 취소', ss.count === 12, String(ss.count));
  await page.click('#sRedo');
  ss = await S('_state'); check('3D 다시: 다시 삭제', ss.count === 11);
  await page.keyboard.press('e'); check('E 키: 회전 모드', (await S('_state')).mode === 'rotate');
  await page.keyboard.press('w');

  // 클릭으로 고르기
  await page.evaluate(() => window.__studio.scene._select(null));
  const tgt = await S('_screenOf', '탁자');
  await page.mouse.click(tgt.x, tgt.y);
  ss = await S('_state');
  check('3D: 화면 클릭으로 물체 고르기', ss.selected === '탁자' || ss.selected === '공', ss.selected);
  await S('_select', '탁자');
  await page.fill('#oPx', '2.5'); await page.press('#oPx', 'Enter');
  const ser = await S('_serialize');
  check('위치 입력칸으로 이동', ser.objects.find((o) => o.name === '탁자').p[0] === 2.5);
  await page.fill('#oName', '나무 탁자'); await page.press('#oName', 'Enter');
  check('이름 바꾸기', (await S('_state')).names.includes('나무 탁자'));

  // 샷
  await page.click('#shotAdd');
  check('샷 저장', (await S('_state')).shots === 1);

  // 장면 → 프롬프트
  await page.click('#sDescribe');
  const pr = await page.inputValue('#gPrompt');
  check('장면 → 생성 문장', /Scene composition: .*person/.test(pr) && /Camera:/.test(pr), pr.slice(0, 160));
  await page.click('[data-tab="scene"]');

  // 장면 찍기
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('#sShot')]);
  const shotPath = path.join(OUT, 'scene-capture.png'); await dl2.saveAs(shotPath);
  const shotSize = fs.statSync(shotPath).size;
  check('장면 찍기 PNG', shotSize > 5000, shotSize + ' bytes');
  await page.waitForFunction(async () => (await window.__studio.gallery.all()).length === 2);

  // 저장 → 새 장면 → 불러오기
  const [dl3] = await Promise.all([page.waitForEvent('download'), page.click('#sSave')]);
  const scenePath = path.join(OUT, 'scene.json'); await dl3.saveAs(scenePath);
  page.once('dialog', (d) => d.accept());
  await page.click('#sNew');
  check('새 장면 → 0개', (await S('_state')).count === 0);
  await page.setInputFiles('#sLoad', scenePath);
  await page.waitForFunction(() => window.__studio.scene._state().count === 11);
  ss = await S('_state');
  check('장면 파일 불러오기 → 11개 + 샷 1개', ss.count === 11 && ss.shots === 1 && ss.names.includes('나무 탁자'));

  // 이미지 판
  await page.setInputFiles('#sImg', path.join(OUT, 'fixture.png'));
  await page.waitForFunction(() => window.__studio.scene._state().count === 12);
  check('이미지 판 넣기', (await S('_state')).names.includes('fixture'));
  check('이미지 판 선택 시 색·빛 세기 칸 숨김', !(await page.isVisible('#oColor')) && !(await page.isVisible('#oIntensity')) && await page.isVisible('#oName'));
  await S('_select', '조명 1');
  check('조명 선택 시 빛 세기 칸 보임', await page.isVisible('#oIntensity'));
  await S('_select', 'fixture');
  await page.screenshot({ path: path.join(OUT, 'shot-scene.png') });

  // 자동 저장 → 새로고침 후 복원
  await page.waitForTimeout(700);
  await page.reload();
  await page.waitForFunction(() => window.__studio && window.__studio.scene);
  ss = await S('_state');
  check('새로고침 후 3D 장면 자동 복원', ss.count === 12 && ss.names.includes('나무 탁자'), String(ss.count));
  check('새로고침 후 갤러리 유지(IndexedDB)', (await page.evaluate(async () => (await window.__studio.gallery.all()).length)) === 2);

  // ---------- ③ 이미지 생성 ----------
  await page.click('[data-tab="gen"]');
  await page.evaluate(() => localStorage.removeItem('studio.gen.lastAt'));
  check('생성 전 결과 버튼 숨김', !(await page.isVisible('#gActions')));
  await page.fill('#gPrompt', '');
  await page.click('#gGo');
  check('빈 문장 → 안내', /먼저 적어/.test(await page.textContent('#gStatus')));
  await page.fill('#gPrompt', 'a cozy cabin in snow');
  await page.selectOption('#gStyle', { index: 1 });
  await page.selectOption('#gRatio', '1024x576');
  await page.click('#gGo');
  await page.waitForFunction(() => /완료|실패/.test(document.getElementById('gStatus').textContent), null, { timeout: 15000 });
  const u = new URL(genCalls[0]);
  check('생성 요청 주소 형식', u.pathname.startsWith('/prompt/a%20cozy%20cabin%20in%20snow') && u.searchParams.get('width') === '1024' && u.searchParams.get('height') === '576' && u.searchParams.get('seed'), decodeURIComponent(u.pathname).slice(0, 80) + ' ' + u.search);
  check('스타일이 문장에 붙음', decodeURIComponent(u.pathname).includes('photorealistic'));
  check('생성 완료 + 갤러리 저장', /완료.*갤러리/.test(await page.textContent('#gStatus')), await page.textContent('#gStatus'));
  check('결과 그림 표시', await page.isVisible('#gResult img'));
  check('생성 전에는 결과 버튼 숨김 → 생성 후 보임', await page.isVisible('#gActions'));
  check('45초 대기 표시', /초 뒤/.test(await page.textContent('#gWait')) && await page.isDisabled('#gGo'));
  await page.click('#gToScene');
  await page.waitForFunction(() => window.__studio.scene._state().count === 13, null, { timeout: 5000 }).catch(() => {});
  check('생성 그림 → 3D 이미지 판', (await S('_state')).count === 13);
  await page.click('[data-tab="gen"]');
  await page.click('#gToPaint');
  await page.waitForFunction(() => window.__studio.paint._state().layers.length === 3, null, { timeout: 5000 }).catch(() => {});
  check('생성 그림 → 캔버스 레이어', (await P('_state')).layers.length === 3);

  // 간격 지키기: 대기 중 누르면 자동 시작 예약
  await page.click('[data-tab="gen"]');
  const callsBefore = genCalls.length;
  await page.evaluate(() => { document.getElementById('gGo').disabled = false; document.getElementById('genForm').requestSubmit(); });
  await page.waitForTimeout(500);
  check('45초 안에는 엔진에 다시 요청하지 않음', genCalls.length === callsBefore && /자동으로 시작/.test(await page.textContent('#gWait')));

  // 한도 초과(402) 처리
  await page.reload(); await page.waitForFunction(() => window.__studio && window.__studio.gen);
  await page.click('[data-tab="gen"]');
  await page.evaluate(() => localStorage.removeItem('studio.gen.lastAt'));
  genMode = 'limit';
  await page.evaluate(() => { document.getElementById('gGo').disabled = false; });
  await page.click('#gGo');
  await page.waitForFunction(() => /실패/.test(document.getElementById('gStatus').textContent));
  check('402 한도 초과 → 쉬운 안내', /간격 초과\(402\).*30초/.test(await page.textContent('#gStatus')), await page.textContent('#gStatus'));

  // CORS 없는 응답 → 그림 태그로 대체 표시
  await page.evaluate(() => localStorage.removeItem('studio.gen.lastAt'));
  await page.reload(); await page.waitForFunction(() => window.__studio && window.__studio.gen);
  genMode = 'nocors';
  await page.click('#gGo');
  await page.waitForFunction(() => /완료|실패|못했/.test(document.getElementById('gStatus').textContent), null, { timeout: 15000 });
  const st2 = await page.textContent('#gStatus');
  check('CORS 막힘 → 그림은 보여주고 저장 방법 안내', /완료.*브라우저 보안/.test(st2) && await page.isVisible('#gResult img'), st2);
  check('CORS 막힘 → 캔버스/3D 보내기 버튼 비활성', await page.isDisabled('#gToPaint'));
  await page.screenshot({ path: path.join(OUT, 'shot-gen.png') });

  // ---------- ④ 갤러리 ----------
  await page.click('[data-tab="gallery"]');
  const cards = await page.locator('.card').count();
  check('갤러리 카드 3개(캔버스·3D·생성)', cards === 3, String(cards));
  await page.screenshot({ path: path.join(OUT, 'shot-gallery.png') });

  // ---------- 모바일 화면 ----------
  const m = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
  await m.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if (u.protocol === 'file:') return route.continue();
    if (u.hostname !== 'studio.test') return route.abort();
    let p = path.join(ROOT, decodeURIComponent(u.pathname)); if (p.endsWith('/')) p += 'index.html';
    if (!fs.existsSync(p)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ status: 200, body: fs.readFileSync(p), headers: { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' } });
  });
  const mp = await m.newPage();
  const merr = []; mp.on('pageerror', (e) => merr.push(e.message));
  await mp.goto(BASE); await mp.waitForFunction(() => window.__studio && window.__studio.gen);
  const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check('모바일(390px): 가로 넘침 없음', overflow <= 0, 'overflow=' + overflow);
  for (const t of ['paint', 'scene', 'gen', 'gallery']) {
    await mp.click(`[data-tab="${t}"]`); await mp.waitForTimeout(250);
    const ov = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (ov > 0) check(`모바일 ${t} 탭 가로 넘침`, false, 'overflow=' + ov);
  }
  await mp.click('[data-tab="paint"]');
  await mp.screenshot({ path: path.join(OUT, 'shot-mobile.png') });
  check('모바일 오류 없음', merr.length === 0, merr.join('|'));

  check('생성 엔진 말고 다른 인터넷 주소를 부르지 않음', outside.length === 0, outside.slice(0, 3).join(','));
  check('전체 실행 중 페이지 오류 없음', errors.filter((e) => !/Failed to load resource/.test(e)).length === 0, errors.join(' | '));
  const fail = results.filter((r) => !r.ok);
  console.log(`\n결과: ${results.length - fail.length}/${results.length} 통과`);
  await browser.close();
  process.exit(fail.length ? 1 : 0);
})().catch((e) => { console.error('시험 중단:', e); process.exit(2); });
