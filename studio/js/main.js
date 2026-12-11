// 나의 아트 스튜디오 — 진입점: 모듈 연결
import { VERSION, OFFLINE, showTab, bindTabs } from './util.js';
import { initPaint } from './paint.js';
import { initScene } from './scene.js';
import { initGen } from './gen.js';
import { initGallery } from './gallery.js';
import { initVideo } from './video.js';

document.getElementById('ver').textContent = VERSION + (OFFLINE ? ' · 오프라인 전용판' : window.__LOCAL__ ? ' · 로컬판' : '');
if (OFFLINE) { // 웹판을 오프라인처럼 시험할 때도 생성 화면을 숨긴다
  document.querySelectorAll('[data-online]').forEach((el) => el.remove());
  document.getElementById('tab-gen')?.remove();
}
bindTabs();

// 드롭다운 메뉴: 누르면 열고, 메뉴 항목을 누르거나 바깥을 누르면 닫는다
document.addEventListener('click', (e) => {
  const btn = e.target.closest('.menuBtn');
  document.querySelectorAll('.menuList').forEach((l) => { if (!btn || l !== btn.nextElementSibling) l.hidden = true; });
  if (btn) btn.nextElementSibling.hidden = !btn.nextElementSibling.hidden;
});

// 모듈 연결: 각 모듈은 서로를 직접 부르지 않고 app 을 통해 부른다
export const app = {};
// 로컬판(한 파일 묶음)은 최상위 await 를 못 쓰므로 함수로 감싼다
(async () => {
  app.gallery = await initGallery(app);
  app.paint = initPaint(app);
  app.scene = initScene(app);
  app.video = initVideo(app);
  // 빌드 때 globalThis.__OFFLINE__ 가 true 로 바뀌면 이 줄과 생성 코드 전체가 묶음에서 빠진다
  if (globalThis.__OFFLINE__ !== true) app.gen = initGen(app);

  let first = 'paint';
  try { first = localStorage.getItem('studio.tab') || 'paint'; } catch {}
  if (!document.getElementById('tab-' + first)) first = 'paint';
  showTab(first);
  window.__studio = app; // 시험용
})();
