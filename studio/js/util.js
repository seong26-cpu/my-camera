// 공용 도구 (탭·알림·파일)
export const VERSION = 'v0.1.0';

let toastTimer = 0;
export function toast(msg, ms = 2600) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

const tabs = [...document.querySelectorAll('.tabs button')];
const listeners = [];
export function showTab(name) {
  tabs.forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
  document.querySelectorAll('.tab').forEach((s) => s.classList.toggle('on', s.id === 'tab-' + name));
  try { localStorage.setItem('studio.tab', name); } catch {}
  listeners.forEach((fn) => fn(name));
}
export function onTab(fn) { listeners.push(fn); }
export function currentTab() { return tabs.find((b) => b.classList.contains('on'))?.dataset.tab; }
export function bindTabs() { tabs.forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab))); }

// 키보드 단축키가 글자 입력 칸에서는 동작하지 않게
export function typing(e) {
  const t = e.target;
  return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
}

export function blobToImage(blob) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('이미지를 읽을 수 없습니다')); };
    img.src = url;
  });
}

export function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

