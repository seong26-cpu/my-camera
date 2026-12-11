// 나의 아트 스튜디오 — 진입점: 모듈 연결 + 메뉴·접기(화면 넓게 쓰기)
import { VERSION, showTab, bindTabs, typing } from './util.js';
import { initPaint } from './paint.js';
import { initScene } from './scene.js';
import { initGallery } from './gallery.js';
import { initVideo } from './video.js';

document.getElementById('ver').textContent = VERSION + (window.__LOCAL__ ? ' · 로컬(오프라인)' : '');
bindTabs();

// ---------- 하위 메뉴: 누르면 열고, 항목·바깥을 누르면 닫는다. 열린 상태에서 옆 메뉴에 마우스를 올리면 바로 옮겨 간다 ----------
function closeMenus(except) {
  document.querySelectorAll('.menuList').forEach((l) => { if (l !== except) { l.hidden = true; l.previousElementSibling?.classList.remove('open'); } });
}
document.addEventListener('click', (e) => {
  const btn = e.target.closest('.menuBtn');
  const list = btn && btn.nextElementSibling;
  closeMenus(list);
  if (list) { list.hidden = !list.hidden; btn.classList.toggle('open', !list.hidden); }
  // 메뉴 항목이 다른 버튼을 대신 누르는 경우 (같은 기능을 메뉴와 빠른 버튼 두 곳에 둔다)
  const proxy = e.target.closest('[data-click],[data-click-sel]');
  if (proxy) {
    const target = proxy.dataset.click ? document.getElementById(proxy.dataset.click) : document.querySelector(proxy.dataset.clickSel);
    if (target && target !== proxy) target.click();
  }
});
document.addEventListener('pointerover', (e) => {
  const btn = e.target.closest('.menuBtn');
  if (!btn) return;
  const open = document.querySelector('.menuList:not([hidden])');
  if (open && open !== btn.nextElementSibling && open.closest('.menubar') === btn.closest('.menubar')) {
    closeMenus(btn.nextElementSibling); btn.nextElementSibling.hidden = false; btn.classList.add('open');
  }
});

// ---------- 접기 상태 (브라우저에 기억) ----------
const UI_KEY = 'studio.ui';
const ui = { menubar: true, palette: true, panel: true, timeline: true, focus: false };
try { Object.assign(ui, JSON.parse(localStorage.getItem(UI_KEY) || '{}')); } catch {}
function applyUI() {
  const b = document.body.classList;
  b.toggle('no-menubar', !ui.menubar); b.toggle('no-palette', !ui.palette); b.toggle('no-panel', !ui.panel);
  b.toggle('no-timeline', !ui.timeline); b.toggle('focus', !!ui.focus);
  document.getElementById('uiRestore').hidden = !ui.focus;
  document.querySelectorAll('.viewBtns [data-ui]').forEach((x) => { const k = x.dataset.ui; if (k in ui) x.classList.toggle('on', k === 'focus' ? ui.focus : !ui[k]); });
  try { localStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch {}
  window.dispatchEvent(new Event('resize')); // 캔버스·3D 화면이 새 크기에 맞춘다
}
export function toggleUI(k) {
  if (k === 'full') {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else document.documentElement.requestFullscreen?.().catch(() => {});
    return;
  }
  ui[k] = !ui[k];
  applyUI();
}
document.addEventListener('click', (e) => { const x = e.target.closest('[data-ui]'); if (x) toggleUI(x.dataset.ui); });
window.addEventListener('keydown', (e) => {
  if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey && !typing(e) && !document.querySelector('.modalBack')) { e.preventDefault(); toggleUI('focus'); }
  if (e.key === 'Escape') closeMenus(null);
});
applyUI();

// ---------- 오른쪽 패널의 접는 칸(details) 상태 기억 ----------
const SEC_KEY = 'studio.sections';
let secs = {};
try { secs = JSON.parse(localStorage.getItem(SEC_KEY) || '{}'); } catch {}
export function bindSection(d) {
  const k = d.dataset.sec; if (!k || d.dataset.bound) return;
  d.dataset.bound = '1';
  if (k in secs) d.open = secs[k];
  d.addEventListener('toggle', () => { secs[k] = d.open; try { localStorage.setItem(SEC_KEY, JSON.stringify(secs)); } catch {} });
}
document.querySelectorAll('details.sec[data-sec]').forEach(bindSection);

// 모듈 연결: 각 모듈은 서로를 직접 부르지 않고 app 을 통해 부른다
export const app = { ui, toggleUI, bindSection };
// 로컬판(한 파일 묶음)은 최상위 await 를 못 쓰므로 함수로 감싼다
(async () => {
  app.gallery = await initGallery(app);
  app.paint = initPaint(app);
  app.scene = initScene(app);
  app.video = initVideo(app);

  let first = 'paint';
  try { first = localStorage.getItem('studio.tab') || 'paint'; } catch {}
  if (!document.getElementById('tab-' + first)) first = 'paint';
  showTab(first);
  window.__studio = app; // 시험용
})();
