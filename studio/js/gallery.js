// 갤러리: 만든 그림을 이 브라우저의 IndexedDB 에 저장 (서버로 보내지 않음)
import { toast, download, blobToImage, showTab } from './util.js';

const DB = 'art-studio', STORE = 'images';

function openDB() {
  return new Promise((res, rej) => {
    let req;
    try { req = indexedDB.open(DB, 1); } catch (e) { rej(e); return; }
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}

export async function initGallery(app) {
  let db = null;
  const mem = new Map(); // IndexedDB 를 못 쓰는 경우(사생활 보호 창 등) 임시 보관
  try { db = await openDB(); } catch { db = null; }

  const tx = (mode, fn) => new Promise((res, rej) => {
    const t = db.transaction(STORE, mode);
    const r = fn(t.objectStore(STORE));
    t.oncomplete = () => res(r && r.result);
    t.onerror = () => rej(t.error);
  });

  async function all() {
    if (!db) return [...mem.values()];
    return (await tx('readonly', (s) => s.getAll())) || [];
  }
  async function add(blob, meta = {}) {
    const item = { id: Date.now() + '-' + Math.random().toString(36).slice(2, 7), blob, created: Date.now(), ...meta };
    try {
      if (db) await tx('readwrite', (s) => s.put(item)); else mem.set(item.id, item);
    } catch (e) {
      mem.set(item.id, item);
      toast('브라우저 저장 공간이 부족해 임시로만 보관합니다');
    }
    render();
    return item;
  }
  async function remove(id) {
    if (db) await tx('readwrite', (s) => s.delete(id)); mem.delete(id);
    render();
  }
  async function clear() {
    if (db) await tx('readwrite', (s) => s.clear()); mem.clear();
    render();
  }

  const grid = document.getElementById('galGrid');
  const count = document.getElementById('galCount');
  const urls = [];
  const KIND = { gen: '✨ 생성', paint: '🖌 캔버스', scene: '🧊 3D', video: '🎬 영상' };

  async function render() {
    urls.splice(0).forEach((u) => URL.revokeObjectURL(u));
    const items = (await all()).sort((a, b) => b.created - a.created);
    count.textContent = items.length ? `(${items.length})` : '';
    grid.innerHTML = '';
    if (!items.length) {
      grid.innerHTML = '<p class="empty">아직 담긴 그림이 없습니다. 캔버스·3D·생성 화면에서 ⭐/📸/✨ 결과가 여기에 모입니다.</p>';
      return;
    }
    for (const it of items) {
      const u = URL.createObjectURL(it.blob); urls.push(u);
      const card = document.createElement('div');
      card.className = 'card';
      card.dataset.id = it.id;
      const img = document.createElement('img');
      img.src = u; img.alt = it.prompt || KIND[it.kind] || '그림';
      img.addEventListener('click', () => window.open(u, '_blank'));
      const meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = `${KIND[it.kind] || ''} ${it.prompt ? '· ' + it.prompt : ''} ${it.seed != null ? '· seed ' + it.seed : ''}`;
      const row = document.createElement('div');
      row.className = 'row';
      const b = (label, fn) => { const x = document.createElement('button'); x.textContent = label; x.addEventListener('click', fn); row.appendChild(x); };
      b('🖌 캔버스로', async () => { await app.paint.addImageLayer(await blobToImage(it.blob), it.prompt || '갤러리'); showTab('paint'); });
      b('🧊 3D로', async () => { await app.scene.addImagePlane(it.blob, it.prompt || '갤러리 이미지'); showTab('scene'); });
      b('💾', () => download(it.blob, `art-${it.kind || 'img'}-${it.id}.${it.blob.type.includes('jpeg') ? 'jpg' : 'png'}`));
      b('🗑', () => { if (confirm('이 그림을 지울까요?')) remove(it.id); });
      b('🎬 영상으로', async () => { await app.video.addMediaBlob(it.blob, it.prompt ? it.prompt.slice(0, 20) : '갤러리', 'image'); showTab('video'); });
      if (it.prompt && app.gen) b('📝 문장 다시 쓰기', () => { app.gen.usePrompt(it.prompt, it.seed); showTab('gen'); });
      card.append(img, meta, row);
      grid.appendChild(card);
    }
  }

  document.getElementById('galClear').addEventListener('click', () => {
    if (confirm('갤러리의 그림을 모두 지울까요? 되돌릴 수 없습니다.')) clear();
  });

  await render();
  return { add, remove, all, clear, persistent: !!db };
}
