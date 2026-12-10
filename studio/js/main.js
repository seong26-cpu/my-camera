// 나의 아트 스튜디오 — 진입점: 모듈 연결
import { VERSION, showTab, bindTabs } from './util.js';
import { initPaint } from './paint.js';
import { initScene } from './scene.js';
import { initGen } from './gen.js';
import { initGallery } from './gallery.js';

document.getElementById('ver').textContent = VERSION;
bindTabs();

// 모듈 연결: 각 모듈은 서로를 직접 부르지 않고 app 을 통해 부른다
export const app = {};
app.gallery = await initGallery(app);
app.paint = initPaint(app);
app.scene = initScene(app);
app.gen = initGen(app);

let first = 'paint';
try { first = localStorage.getItem('studio.tab') || 'paint'; } catch {}
if (!document.getElementById('tab-' + first)) first = 'paint';
showTab(first);
window.__studio = app; // 시험용
