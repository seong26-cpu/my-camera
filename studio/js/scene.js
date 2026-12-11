// ② 3D 장면 배치: 기본 도형·사람·조명·이미지 판, 이동/회전/크기, 샷 저장, 장면 찍기, 저장/불러오기, 되돌리기
import * as THREE from 'three';
import { OrbitControls } from '../vendor/three/OrbitControls.js';
import { TransformControls } from '../vendor/three/TransformControls.js';
import { toast, download, stamp, typing, currentTab, onTab, showTab, saveImageDialog, canGzip, gzip, readMaybeGzip, dialog } from './util.js';
import { GLTFLoader } from '../vendor/three/GLTFLoader.js';
import { clone as skeletonClone } from '../vendor/three/SkeletonUtils.js';
import { buildPerson, applyPose, readPose, presetPose, JOINTS, MIRROR, POSES, DEFAULT_BODY } from './person.js';

const AUTOSAVE = 'studio.scene.v1';
const TYPE_KO = { box: '상자', sphere: '구', cylinder: '원기둥', cone: '원뿔', plane: '판', person: '사람', light: '조명', image: '이미지 판', text: '글자', model: '3D 모델' };
// 물체 모션(반복 움직임): 저장된 위치를 바꾸지 않고 그릴 때만 더한다
export const MOTIONS = { none: '없음', spin: '빙글빙글 돌기', bob: '위아래 둥실', pulse: '커졌다 작아졌다', swing: '좌우 흔들기', orbit: '원 그리며 돌기', bounce: '통통 튀기' };
const FONTS = { sans: 'sans-serif', serif: 'serif', mono: 'monospace', cursive: 'cursive' };
const COLORS = ['#e07a5f', '#3d85c6', '#81b29a', '#f2cc8f', '#9b5de5', '#f15bb5', '#00bbf9', '#8d99ae'];
const UNDO_MAX = 50;

export function initScene(app) {
  const $ = (id) => document.getElementById(id);
  const stage = $('sceneStage');

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  } catch (e) {
    stage.innerHTML = '<p class="empty">이 브라우저/기기는 3D(WebGL)를 지원하지 않습니다. 최신 크롬·엣지·사파리에서 열어 주세요.</p>';
    return { addImagePlane: async () => toast('3D를 쓸 수 없는 환경입니다'), describe: () => '' };
  }
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  stage.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color($('cBg').value);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 500);
  camera.position.set(6, 4.5, 8);

  const hemi = new THREE.HemisphereLight(0xffffff, 0x8a8070, 1.4);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(6, 10, 5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -15, right: 15, top: 15, bottom: -15, near: 0.5, far: 50 });
  scene.add(sun);

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.ShadowMaterial({ opacity: 0.22 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  const grid = new THREE.GridHelper(40, 40, 0x666666, 0xaaaaaa);
  grid.material.transparent = true; grid.material.opacity = 0.5;
  scene.add(grid);

  const orbit = new OrbitControls(camera, renderer.domElement);
  orbit.target.set(0, 0.8, 0);
  orbit.enableDamping = true;
  orbit.update();

  const tc = new TransformControls(camera, renderer.domElement);
  const tcHelper = tc.getHelper();
  scene.add(tcHelper);
  tc.addEventListener('dragging-changed', (e) => { orbit.enabled = !e.value; if (!e.value) commit(); });
  tc.addEventListener('objectChange', () => { syncProps(); });

  /** @type {THREE.Object3D[]} */
  const objs = [];
  let selected = null;
  let shots = [];
  let seq = 1;

  // ---------- 물체 만들기 ----------
  function mat(color, rough = 0.6, metal = 0) {
    return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
  }
  function shadowAll(o) { o.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } }); }

  // 글자: 캔버스에 그린 글자를 판에 붙이고, 뒤로 층을 쌓아 두께를 흉내 낸다(한글 포함, 인터넷 글꼴 없음)
  function textTexture(t) {
    const lines = String(t.text || '글자').split('\n').slice(0, 8);
    const px = 128, font = `${t.bold ? 'bold ' : ''}${px}px ${FONTS[t.font] || 'sans-serif'}`;
    const c = document.createElement('canvas'), x = c.getContext('2d');
    x.font = font;
    const pad = 24, lh = px * 1.2;
    const w = Math.min(4096, Math.ceil(Math.max(...lines.map((l) => x.measureText(l).width), px)) + pad * 2);
    const h = Math.ceil(lines.length * lh) + pad * 2;
    c.width = w; c.height = h;
    x.font = font; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.lineJoin = 'round';
    lines.forEach((l, i) => {
      const y = pad + lh * (i + 0.5);
      if (t.outline) { x.strokeStyle = '#000'; x.lineWidth = px * 0.12; x.strokeText(l, w / 2, y); }
      x.fillStyle = '#fff'; x.fillText(l, w / 2, y);
    });
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    return { tex, aspect: w / h, lines: lines.length };
  }
  function buildText(o, t, color) {
    o.children.slice().forEach((m) => { o.remove(m); m.geometry.dispose(); if (m.material.map && !m.userData.shared) m.material.map.dispose(); m.material.dispose(); });
    const { tex, lines } = textTexture(t);
    const hgt = 0.5 * lines + 0.2, wid = hgt * (tex.image.width / tex.image.height);
    const geo = new THREE.PlaneGeometry(wid, hgt);
    const front = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, color, transparent: true, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.5 }));
    o.add(front);
    const n = Math.max(0, Math.min(30, Math.round(t.depth || 0))); // 두께 = 층 수(1층 0.01)
    const back = new THREE.Color(color).multiplyScalar(0.55);
    for (let i = 1; i <= n; i++) {
      const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, color: back, transparent: true, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.6 }));
      m.position.z = -i * 0.01; m.userData.shared = true; m.userData.depthLayer = true;
      o.add(m);
    }
    o.userData.textH = hgt;
  }

  function normMotion(m) {
    const t = m && MOTIONS[m.type] ? m.type : 'none';
    const num = (v, d, lo, hi) => (isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : d);
    return { type: t, speed: num(m?.speed, 1, 0.1, 5), amt: num(m?.amt, 1, 0.1, 3), phase: num(m?.phase, 0, 0, 1) };
  }
  // t초에서의 모션을 물체에 더한다(호출 뒤 원래대로 되돌려야 함)
  function applyMotion(o, m, t) {
    const w = 2 * Math.PI * 0.5 * m.speed, a = m.amt, x = w * t + m.phase * 2 * Math.PI;
    switch (m.type) {
      case 'spin': o.rotation.y += w * t * 0.5; break; // 속도 1 = 4초에 한 바퀴
      case 'bob': o.position.y += Math.sin(x) * 0.25 * a; break;
      case 'pulse': o.scale.multiplyScalar(1 + 0.15 * a * Math.sin(x)); break;
      case 'swing': o.rotation.z += Math.sin(x) * 0.35 * a; break;
      case 'orbit': o.position.x += Math.sin(x) * a; o.position.z += (Math.cos(x) - 1) * a; break;
      case 'bounce': o.position.y += Math.abs(Math.sin(x)) * 0.6 * a; break;
    }
  }
  let motionOn = true, mt = 0, lastNow = performance.now();
  const motionSaved = [];
  function poseForRender(cam) { // 모션·카메라 보기 글자를 잠깐 적용
    for (const o of objs) {
      const m = o.userData.motion, bb = o.userData.type === 'text' && o.userData.text.billboard;
      if ((!m || m.type === 'none') && !bb) continue;
      if (tc.dragging && o === selected) continue; // 끄는 동안은 멈춤
      motionSaved.push([o, o.position.clone(), o.rotation.clone(), o.scale.clone()]);
      if (bb) { const dx = cam.position.x - o.position.x, dz = cam.position.z - o.position.z; o.rotation.set(0, Math.atan2(dx, dz), 0); }
      if (m && m.type !== 'none') applyMotion(o, m, mt);
    }
  }
  function unpose() {
    for (const [o, p, r, sc] of motionSaved) { o.position.copy(p); o.rotation.copy(r); o.scale.copy(sc); }
    motionSaved.length = 0;
  }
  function renderNow() { poseForRender(camera); renderer.render(scene, camera); unpose(); }

  // ---------- GLB 3D 모델 ----------
  // 파일은 브라우저 저장소(IndexedDB)에 두고 장면에는 번호만 적는다. 장면 파일로 저장할 때는 모델도 함께 넣는다.
  const MDB = 'art-studio-scene', MSTORE = 'models';
  let mdb = null;
  const mdbReady = new Promise((res) => {
    try {
      const rq = indexedDB.open(MDB, 1);
      rq.onupgradeneeded = () => rq.result.createObjectStore(MSTORE, { keyPath: 'id' });
      rq.onsuccess = () => { mdb = rq.result; res(mdb); };
      rq.onerror = () => res(null);
    } catch { res(null); }
  });
  const mOp = async (mode, fn) => { const d = await mdbReady; if (!d) return null; return new Promise((res, rej) => { const tx = d.transaction(MSTORE, mode); const r = fn(tx.objectStore(MSTORE)); tx.oncomplete = () => res(r && r.result); tx.onerror = () => rej(tx.error); }); };
  const modelBlobs = new Map(); // id → Blob (메모리)
  const modelCache = new Map(); // id → Promise<{ scene, animations }>
  function parseGlb(buf) {
    return new Promise((res, rej) => {
      try { new GLTFLoader().parse(buf, '', res, (e) => rej(e)); } catch (e) { rej(e); }
    });
  }
  function glbError(e) {
    const m = String((e && e.message) || e);
    if (/draco/i.test(m)) return 'Draco 압축 모델은 아직 못 읽습니다(압축 없이 .glb 로 내보내 주세요)';
    if (/meshopt|KTX2|basisu/i.test(m)) return '특수 압축(meshopt·KTX2) 모델은 아직 못 읽습니다';
    if (/fetch|load|uri|Failed/i.test(m)) return '외부 파일(.bin·텍스처)을 따로 쓰는 .gltf 는 못 읽습니다 — 한 파일짜리 .glb 로 저장해 주세요';
    return '모델을 읽을 수 없습니다: ' + m.slice(0, 80);
  }
  function getModel(id) {
    if (!modelCache.has(id)) {
      modelCache.set(id, (async () => {
        let blob = modelBlobs.get(id);
        if (!blob) { const r = await mOp('readonly', (st) => st.get(id)); blob = r && r.blob; if (blob) modelBlobs.set(id, blob); }
        if (!blob) throw new Error('missing');
        return parseGlb(await blob.arrayBuffer());
      })());
      modelCache.get(id).catch(() => modelCache.delete(id));
    }
    return modelCache.get(id);
  }
  const mixers = new Set();
  function attachModel(o, d) {
    getModel(d.modelId).then((gl) => {
      if (!objs.includes(o) && !o.userData.pendingCreate) return;
      const inner = skeletonClone(gl.scene);
      inner.scale.setScalar(d.fit || 1);
      if (d.off) inner.position.fromArray(d.off);
      inner.traverse((m) => { m.userData.shared = true; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
      o.add(inner);
      o.userData.model = inner;
      o.userData.anims = gl.animations.map((a) => a.name || '동작');
      if (gl.animations.length) {
        const mixer = new THREE.AnimationMixer(inner);
        o.userData.mixer = mixer; mixers.add(mixer);
        o.userData.clips = gl.animations;
        playModelAnim(o);
      }
      o.userData.loaded = true;
      if (o === selected) syncProps();
    }).catch(() => {
      const ph = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xff3355, wireframe: true }));
      ph.position.y = 0.5; o.add(ph); o.userData.missing = true;
      if (o === selected) syncProps();
    });
  }
  function playModelAnim(o) {
    const mx = o.userData.mixer; if (!mx) return;
    mx.stopAllAction();
    const name = o.userData.anim;
    const clip = (o.userData.clips || []).find((a, i) => (a.name || '동작') === name || String(i) === name);
    if (clip) { const act = mx.clipAction(clip); act.play(); }
    mx.timeScale = o.userData.animSpeed ?? 1;
  }

  function create(d) {
    const color = d.color || COLORS[(seq - 1) % COLORS.length];
    let o;
    const m = mat(color, d.rough ?? 0.6, d.metal ?? 0);
    switch (d.type) {
      case 'box': o = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), m); o.position.y = 0.5; break;
      case 'sphere': o = new THREE.Mesh(new THREE.SphereGeometry(0.5, 32, 24), m); o.position.y = 0.5; break;
      case 'cylinder': o = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 1, 32), m); o.position.y = 0.5; break;
      case 'cone': o = new THREE.Mesh(new THREE.ConeGeometry(0.5, 1, 32), m); o.position.y = 0.5; break;
      case 'plane': o = new THREE.Mesh(new THREE.BoxGeometry(2, 0.04, 2), m); o.position.y = 0.02; break;
      case 'person': {
        o = new THREE.Group();
        const body = { ...DEFAULT_BODY, ...(d.body || {}), ...(d.body ? {} : { shirt: color }) };
        const inner = buildPerson(body, d.pose || presetPose('stand'));
        o.add(inner);
        o.userData.inner = inner;
        o.userData.preset = d.preset || (d.pose ? 'custom' : 'stand');
        m.dispose();
        break;
      }
      case 'light': {
        o = new THREE.Group();
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 12), new THREE.MeshBasicMaterial({ color }));
        bulb.userData.helper = true;
        const pl = new THREE.PointLight(color, (d.intensity ?? 60) / 1, 30, 2);
        pl.castShadow = true; pl.shadow.mapSize.set(1024, 1024);
        o.add(bulb, pl); o.position.y = 3;
        o.userData.light = pl;
        break;
      }
      case 'image': {
        const tex = new THREE.TextureLoader().load(d.image);
        tex.colorSpace = THREE.SRGBColorSpace;
        const aspect = d.aspect || 1;
        const w = aspect >= 1 ? 3 : 3 * aspect, h = aspect >= 1 ? 3 / aspect : 3;
        o = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, transparent: true, alphaTest: 0.02, side: THREE.DoubleSide, roughness: 1 }));
        o.position.y = h / 2;
        o.userData.image = d.image; o.userData.aspect = aspect;
        break;
      }
      case 'text': {
        o = new THREE.Group();
        const t = { text: '안녕하세요', font: 'sans', bold: true, outline: false, depth: 6, billboard: false, ...(d.text || {}) };
        o.userData.text = t;
        buildText(o, t, color);
        o.position.y = o.userData.textH / 2 + 0.05;
        m.dispose();
        break;
      }
      case 'model': {
        o = new THREE.Group();
        o.userData.modelId = d.modelId; o.userData.anim = d.anim || ''; o.userData.animSpeed = d.animSpeed ?? 1;
        o.userData.fit = d.fit || 1; o.userData.off = d.off || [0, 0, 0];
        o.userData.pendingCreate = true;
        m.dispose();
        attachModel(o, d);
        break;
      }
      default: throw new Error('unknown type ' + d.type);
    }
    o.userData.type = d.type;
    o.userData.color = color;
    o.userData.id = d.id || 'o' + Date.now().toString(36) + (seq++);
    o.name = d.name || `${TYPE_KO[d.type]} ${objs.filter((x) => x.userData.type === d.type).length + 1}`;
    if (d.p) o.position.fromArray(d.p);
    if (d.r) o.rotation.fromArray(d.r);
    if (d.s) o.scale.fromArray(d.s);
    o.userData.motion = normMotion(d.motion);
    if (d.type !== 'light') shadowAll(o);
    scene.add(o);
    objs.push(o);
    return o;
  }

  function add(type, extra = {}) {
    const o = create({ type, ...extra });
    if (!extra.p) { // 카메라가 보는 곳 근처에 둔다
      const t = orbit.target;
      const off = (objs.length % 5) * 0.4 - 0.8;
      o.position.x = Math.round((t.x + off) * 4) / 4;
      o.position.z = Math.round(t.z * 4) / 4;
    }
    select(o);
    commit();
    return o;
  }

  function serializeOne(o) {
    const u = o.userData;
    const d = { id: u.id, type: u.type, name: o.name, color: u.color, p: o.position.toArray(), r: o.rotation.toArray().slice(0, 3), s: o.scale.toArray() };
    const m = materialOf(o);
    if (m && u.type !== 'image' && u.type !== 'light') { d.rough = +m.roughness.toFixed(2); d.metal = +m.metalness.toFixed(2); }
    if (u.type === 'light') d.intensity = u.light.intensity;
    if (u.type === 'image') { d.image = u.image; d.aspect = u.aspect; }
    if (u.type === 'text') d.text = { ...u.text };
    if (u.type === 'model') { d.modelId = u.modelId; d.anim = u.anim; d.animSpeed = u.animSpeed; d.fit = u.fit; d.off = u.off; }
    if (u.motion && u.motion.type !== 'none') d.motion = { ...u.motion };
    if (u.type === 'person') { d.body = { ...u.inner.userData.body }; d.pose = readPose(u.inner); d.preset = u.preset; d.color = d.body.shirt; }
    return d;
  }
  function serialize() {
    return {
      app: 'art-studio-scene', version: 1,
      bg: '#' + scene.background.getHexString(),
      camera: { p: camera.position.toArray(), t: orbit.target.toArray(), fov: camera.fov },
      shots, objects: objs.map(serializeOne),
    };
  }
  function disposeObj(o) {
    if (o.userData.mixer) { o.userData.mixer.stopAllAction(); mixers.delete(o.userData.mixer); }
    o.traverse((m) => { if (m.userData.shared) return; if (m.geometry) m.geometry.dispose(); if (m.material) { if (m.material.map) m.material.map.dispose(); m.material.dispose(); } if (m.isLight && m.dispose) m.dispose(); });
  }
  function clearAll() {
    select(null);
    objs.splice(0).forEach((o) => { scene.remove(o); disposeObj(o); });
  }
  function load(data, { keepCamera = false } = {}) {
    if (!data || data.app !== 'art-studio-scene') throw new Error('이 앱에서 저장한 장면 파일이 아닙니다');
    const selId = selected?.userData.id;
    clearAll();
    for (const d of data.objects || []) { try { create(d); } catch { /* 모르는 물체는 건너뜀 */ } }
    if (data.bg) { scene.background.set(data.bg); $('cBg').value = data.bg; }
    if (!keepCamera && data.camera) {
      camera.position.fromArray(data.camera.p); orbit.target.fromArray(data.camera.t);
      camera.fov = data.camera.fov || 45; camera.updateProjectionMatrix(); orbit.update();
      $('cFov').value = Math.round(camera.fov); $('cFovOut').value = Math.round(camera.fov);
    }
    shots = Array.isArray(data.shots) ? data.shots : [];
    const again = objs.find((o) => o.userData.id === selId);
    select(again || null);
    renderList(); renderShots();
  }

  // ---------- 되돌리기·자동 저장 ----------
  let undo = [], redo = [];
  let lastState = null;
  let saveTimer = 0;
  function commit() {
    const s = JSON.stringify(serialize());
    if (s === lastState) return;
    if (lastState) { undo.push(lastState); if (undo.length > UNDO_MAX) undo.shift(); }
    redo = [];
    lastState = s;
    renderList();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try { localStorage.setItem(AUTOSAVE, lastState); }
      catch { toast('장면이 커서 자동 저장을 못 했습니다. [💾 장면 저장]으로 파일에 저장하세요', 4000); }
    }, 500);
  }
  function step(from, to) {
    const s = from.pop();
    if (!s) return false;
    to.push(lastState);
    lastState = s;
    load(JSON.parse(s), { keepCamera: true });
    try { localStorage.setItem(AUTOSAVE, s); } catch {}
    return true;
  }
  $('sUndo').addEventListener('click', () => step(undo, redo) || toast('더 되돌릴 것이 없습니다'));
  $('sRedo').addEventListener('click', () => step(redo, undo) || toast('다시 할 것이 없습니다'));

  // ---------- 선택 ----------
  function materialOf(o) {
    if (o.userData.type === 'light' || o.userData.type === 'person' || o.userData.type === 'model') return null;
    let m = null; o.traverse((c) => { if (!m && c.isMesh) m = c.material; }); return m;
  }
  function select(o) {
    selected = o;
    jointMode = false; $('pjGizmo').checked = false;
    if (o) tc.attach(o); else tc.detach();
    $('propBox').hidden = !o;
    $('personBox').hidden = !o || o.userData.type !== 'person';
    syncProps();
    syncPerson();
    renderList();
  }
  function syncProps() {
    const o = selected;
    if (!o) return;
    $('oName').value = o.name;
    $('oColor').value = o.userData.color;
    const m = materialOf(o);
    const isLight = o.userData.type === 'light', isImg = o.userData.type === 'image';
    $('oRough').parentElement.hidden = !m || isImg; $('oMetal').parentElement.hidden = !m || isImg;
    $('oColor').parentElement.hidden = isImg || o.userData.type === 'model';
    const isModel = o.userData.type === 'model';
    $('oModelBox').hidden = !isModel;
    if (isModel) {
      const sel = $('oAnim'); sel.innerHTML = '';
      const names = o.userData.anims || [];
      [['', names.length ? '(멈춤)' : '(동작 없음)'], ...names.map((n) => [n, n])].forEach(([v, t]) => { const op = document.createElement('option'); op.value = v; op.textContent = t; sel.appendChild(op); });
      sel.value = o.userData.anim || ''; sel.disabled = !names.length;
      $('oAnimSpeed').value = Math.round((o.userData.animSpeed ?? 1) * 100);
      $('oModelInfo').textContent = o.userData.missing ? '⚠ 모델 파일이 이 브라우저에 없습니다. 장면 파일(모델 포함)로 다시 불러오세요.' : o.userData.loaded ? `동작 ${names.length}개` : '읽는 중…';
    }
    $('oIntensityRow').hidden = !isLight;
    if (m) { $('oRough').value = Math.round(m.roughness * 100); $('oMetal').value = Math.round(m.metalness * 100); }
    if (isLight) $('oIntensity').value = Math.round(o.userData.light.intensity);
    $('oPx').value = o.position.x.toFixed(2); $('oPy').value = o.position.y.toFixed(2); $('oPz').value = o.position.z.toFixed(2);
    $('oSx').value = o.scale.x.toFixed(2); $('oSy').value = o.scale.y.toFixed(2); $('oSz').value = o.scale.z.toFixed(2);
    const isText = o.userData.type === 'text';
    $('oTextBox').hidden = !isText;
    if (isText) {
      $('oRough').parentElement.hidden = true; $('oMetal').parentElement.hidden = true;
      const t = o.userData.text;
      $('oText').value = t.text; $('oFont').value = t.font; $('oBold').checked = !!t.bold; $('oOutline').checked = !!t.outline;
      $('oDepth').value = t.depth; $('oBillboard').checked = !!t.billboard;
    }
    const mo = o.userData.motion;
    $('oMotion').value = mo.type; $('oMotionSpeed').value = Math.round(mo.speed * 100); $('oMotionAmt').value = Math.round(mo.amt * 100);
    $('oMotionSpeed').disabled = $('oMotionAmt').disabled = mo.type === 'none';
    $('oColor').parentElement.querySelector('span') && ($('oColor').parentElement.querySelector('span').textContent = o.userData.type === 'person' ? '옷 색' : '색');
  }
  $('oName').addEventListener('change', (e) => { if (selected) { selected.name = e.target.value.slice(0, 40) || selected.name; commit(); } });
  $('oColor').addEventListener('input', (e) => {
    if (!selected) return;
    selected.userData.color = e.target.value;
    if (selected.userData.type === 'light') { selected.userData.light.color.set(e.target.value); selected.children[0].material.color.set(e.target.value); }
    else if (selected.userData.type === 'person') setBody({ shirt: e.target.value }, false);
    else if (selected.userData.type === 'text') buildText(selected, selected.userData.text, e.target.value);
    else materialOf(selected)?.color.set(e.target.value);
  });
  $('oColor').addEventListener('change', commit);
  $('oRough').addEventListener('input', (e) => { const m = selected && materialOf(selected); if (m) m.roughness = +e.target.value / 100; });
  $('oMetal').addEventListener('input', (e) => { const m = selected && materialOf(selected); if (m) m.metalness = +e.target.value / 100; });
  ['oRough', 'oMetal', 'oIntensity'].forEach((id) => $(id).addEventListener('change', commit));
  $('oIntensity').addEventListener('input', (e) => { if (selected?.userData.light) selected.userData.light.intensity = +e.target.value; });
  ['oPx', 'oPy', 'oPz'].forEach((id, i) => $(id).addEventListener('change', (e) => {
    if (!selected) return; const v = parseFloat(e.target.value); if (!isFinite(v)) return;
    selected.position.setComponent(i, v); commit();
  }));
  // 크기: 가로(X)·세로(Y)·깊이(Z) 따로, 또는 비율 고정
  ['oSx', 'oSy', 'oSz'].forEach((id, i) => $(id).addEventListener('change', (e) => {
    if (!selected) return; let v = parseFloat(e.target.value); if (!isFinite(v) || v <= 0) { syncProps(); return; }
    v = Math.min(50, Math.max(0.05, v));
    if ($('oLock').checked) { const k = v / (selected.scale.getComponent(i) || 1); selected.scale.multiplyScalar(k); }
    else selected.scale.setComponent(i, v);
    syncProps(); commit();
  }));
  // ---------- 글자 ----------
  function setText(patch, doCommit = true) {
    if (selected?.userData.type !== 'text') return;
    Object.assign(selected.userData.text, patch);
    buildText(selected, selected.userData.text, selected.userData.color);
    shadowAll(selected);
    if (doCommit) commit();
  }
  $('oText').addEventListener('input', (e) => setText({ text: e.target.value.slice(0, 200) || ' ' }, false));
  $('oText').addEventListener('change', () => commit());
  $('oFont').addEventListener('change', (e) => setText({ font: e.target.value }));
  $('oBold').addEventListener('change', (e) => setText({ bold: e.target.checked }));
  $('oOutline').addEventListener('change', (e) => setText({ outline: e.target.checked }));
  $('oDepth').addEventListener('input', (e) => setText({ depth: +e.target.value }, false));
  $('oDepth').addEventListener('change', () => commit());
  $('oBillboard').addEventListener('change', (e) => setText({ billboard: e.target.checked }));
  function addText() {
    return dialog({ title: '🔤 3D 글자 넣기', okText: '넣기', fields: [
      { id: 'text', label: '글자 (여러 줄 가능)', type: 'textarea', rows: 3, value: '안녕하세요' },
      { id: 'font', label: '글꼴', type: 'select', options: [['sans', '고딕(기본)'], ['serif', '명조'], ['mono', '고정폭'], ['cursive', '손글씨풍']], value: 'sans' },
      { id: 'motion', label: '모션', type: 'select', options: Object.entries(MOTIONS), value: 'bob' },
    ] }).then((v) => {
      if (!v) return null;
      const text = String(v.text || '').trim().slice(0, 200);
      if (!text) { toast('글자를 입력하세요'); return null; }
      return add('text', { text: { text, font: v.font, bold: true, depth: 6 }, motion: { type: v.motion }, name: '글자: ' + text.split('\n')[0].slice(0, 12) });
    });
  }
  $('sAddText').addEventListener('click', addText);

  // ---------- 모션 ----------
  function setMotion(patch, doCommit = true) {
    if (!selected) return;
    selected.userData.motion = normMotion({ ...selected.userData.motion, ...patch });
    syncProps();
    if (doCommit) commit();
  }
  $('oMotion').addEventListener('change', (e) => { setMotion({ type: e.target.value }); if (e.target.value !== 'none' && !motionOn) toggleMotion(true); });
  $('oMotionSpeed').addEventListener('input', (e) => setMotion({ speed: +e.target.value / 100 }, false));
  $('oMotionAmt').addEventListener('input', (e) => setMotion({ amt: +e.target.value / 100 }, false));
  ['oMotionSpeed', 'oMotionAmt'].forEach((id) => $(id).addEventListener('change', () => commit()));
  function toggleMotion(on = !motionOn) {
    motionOn = on;
    $('sMotion').textContent = on ? '⏸ 모션' : '▶ 모션';
    $('sMotion').classList.toggle('on', on);
  }
  $('sMotion').addEventListener('click', () => toggleMotion());
  $('sMotionReset').addEventListener('click', () => { mt = 0; toast('모션을 처음(0초)으로 돌렸습니다'); });

  // 모션 녹화 → 영상 탭(WebM). 화면을 그대로 녹화하므로 녹화 시간만큼 걸린다
  let recording = null;
  async function recordMotion() {
    if (recording) { recording.stop(); return; }
    if (!window.MediaRecorder || !renderer.domElement.captureStream) { toast('이 브라우저는 화면 녹화를 지원하지 않습니다'); return; }
    const v = await dialog({ title: '🎬 3D 모션 녹화', okText: '녹화 시작', fields: [
      { id: 'sec', label: '길이(초, 1~30)', type: 'number', value: 4, min: 1, max: 30, step: 1 },
      { id: 'to', label: '녹화한 뒤', type: 'select', options: [['video', '영상 탭에 넣기'], ['file', '파일로 받기'], ['both', '둘 다']], value: 'video' },
    ], html: '<p class="hint">조작 손잡이·바닥 격자는 빼고 녹화합니다. 녹화 중에도 카메라를 돌릴 수 있습니다.</p>' });
    if (!v) return;
    const sec = Math.min(30, Math.max(1, +v.sec || 4));
    const types = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    const mime = types.find((t) => MediaRecorder.isTypeSupported(t)) || '';
    const stream = renderer.domElement.captureStream(30);
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 6e6 } : {});
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const hidden = [grid, tcHelper].filter((o) => o.visible);
    objs.forEach((o) => o.traverse((c) => { if (c.userData.helper && c.visible) hidden.push(c); }));
    hidden.forEach((o) => { o.visible = false; });
    if (!motionOn) toggleMotion(true);
    const done = new Promise((res) => { rec.onstop = res; });
    recording = rec;
    $('sRecord').textContent = '⏹ 녹화 중지';
    rec.start(200);
    const timer = setTimeout(() => rec.state !== 'inactive' && rec.stop(), sec * 1000);
    await done;
    clearTimeout(timer);
    stream.getTracks().forEach((t) => t.stop());
    hidden.forEach((o) => { o.visible = true; });
    recording = null;
    $('sRecord').textContent = '🎬 모션 녹화';
    const blob = new Blob(chunks, { type: 'video/webm' });
    lastRecording = blob;
    if (!blob.size) { toast('녹화된 내용이 없습니다'); return; }
    const name = `3d-motion-${stamp()}`;
    if (v.to !== 'video') download(blob, name + '.webm');
    if (v.to !== 'file' && app.video?.addMediaBlob) { await app.video.addMediaBlob(blob, '3D 모션', 'video'); toast('3D 모션을 영상 탭 V1 끝에 넣었습니다', 3000); }
    else toast('3D 모션 영상을 저장했습니다');
  }
  let lastRecording = null;
  $('sRecord').addEventListener('click', recordMotion);

  $('oScaleReset').addEventListener('click', () => { if (selected) { selected.scale.set(1, 1, 1); syncProps(); commit(); } });

  // ---------- 사람: 자세·관절·체형 ----------
  let jointMode = false;
  const jSel = $('pjJoint');
  Object.entries(JOINTS).forEach(([k, v]) => { const o = document.createElement('option'); o.value = k; o.textContent = v.ko; jSel.appendChild(o); });
  const pSel = $('pjPreset');
  Object.entries(POSES).forEach(([k, v]) => { const o = document.createElement('option'); o.value = k; o.textContent = v.ko; pSel.appendChild(o); });
  { const o = document.createElement('option'); o.value = 'custom'; o.textContent = '(직접 조정함)'; pSel.appendChild(o); }
  const inner = () => selected?.userData.inner;
  const jointObj = () => inner()?.userData.joints[jSel.value];
  function syncPerson() {
    const P = inner();
    if (!P) return;
    pSel.value = selected.userData.preset || 'custom';
    syncJoint();
    const b = P.userData.body;
    for (const k of ['skin', 'shirt', 'pants', 'shoes', 'hair']) $('pb_' + k).value = b[k];
    for (const k of ['build', 'shoulders', 'armLen', 'legLen', 'head']) $('pb_' + k).value = Math.round(b[k] * 100);
    $('pb_hairStyle').value = b.hairStyle; $('pb_sleeves').value = b.sleeves; $('pb_female').checked = !!b.female;
  }
  function syncJoint() {
    const g = jointObj();
    if (!g) return;
    const lim = JOINTS[jSel.value].lim;
    ['x', 'y', 'z'].forEach((ax, i) => {
      const el = $('pj' + ax.toUpperCase());
      el.min = lim[i][0]; el.max = lim[i][1];
      el.disabled = lim[i][0] === lim[i][1];
      el.value = Math.round(THREE.MathUtils.radToDeg(g.rotation[ax]));
      $('pj' + ax.toUpperCase() + 'Out').value = el.value;
    });
    $('pjS').value = Math.round(g.scale.x * 100); $('pjSOut').value = $('pjS').value;
  }
  jSel.addEventListener('change', () => { syncJoint(); if (jointMode) attachJoint(); });
  function setJoint(name, rx, ry, rz, sc, mirror) {
    const P = inner(); if (!P) return;
    const g = P.userData.joints[name];
    if (rx != null) g.rotation.set(THREE.MathUtils.degToRad(rx), THREE.MathUtils.degToRad(ry), THREE.MathUtils.degToRad(rz));
    if (sc != null) g.scale.setScalar(sc);
    if (mirror && MIRROR[name]) {
      const m = P.userData.joints[MIRROR[name]];
      m.rotation.set(g.rotation.x, -g.rotation.y, -g.rotation.z); m.scale.copy(g.scale);
    }
    selected.userData.preset = 'custom'; pSel.value = 'custom';
  }
  ['X', 'Y', 'Z', 'S'].forEach((ax) => {
    const el = $('pj' + ax);
    el.addEventListener('input', () => {
      $('pj' + ax + 'Out').value = el.value;
      setJoint(jSel.value, +$('pjX').value, +$('pjY').value, +$('pjZ').value, +$('pjS').value / 100, $('pjMirror').checked);
    });
    el.addEventListener('change', commit);
  });
  $('pjResetJoint').addEventListener('click', () => { setJoint(jSel.value, 0, 0, 0, 1, $('pjMirror').checked); syncJoint(); commit(); });
  pSel.addEventListener('change', () => {
    if (!inner() || pSel.value === 'custom') return;
    applyPose(inner(), presetPose(pSel.value));
    selected.userData.preset = pSel.value;
    syncJoint(); commit();
  });
  function attachJoint() { const g = jointObj(); if (g) { tc.attach(g); tc.setMode('rotate'); } }
  $('pjGizmo').addEventListener('change', (e) => {
    if (!inner()) { e.target.checked = false; return; }
    jointMode = e.target.checked;
    if (jointMode) attachJoint(); else { tc.attach(selected); setMode(document.querySelector('#gizmoModes .on')?.dataset.mode || 'translate'); }
  });
  tc.addEventListener('objectChange', () => { if (jointMode && selected) { selected.userData.preset = 'custom'; pSel.value = 'custom'; syncJoint(); } });
  function setBody(patch, doCommit = true) {
    const P = inner(); if (!P) return;
    const pose = readPose(P);
    const body = { ...P.userData.body, ...patch };
    const N = buildPerson(body, pose);
    selected.remove(P); disposeObj(P);
    selected.add(N); selected.userData.inner = N; selected.userData.color = body.shirt;
    shadowAll(N);
    if (jointMode) attachJoint();
    if (doCommit) commit();
  }
  for (const k of ['skin', 'shirt', 'pants', 'shoes', 'hair']) {
    $('pb_' + k).addEventListener('input', (e) => setBody({ [k]: e.target.value }, false));
    $('pb_' + k).addEventListener('change', () => { syncProps(); commit(); });
  }
  for (const k of ['build', 'shoulders', 'armLen', 'legLen', 'head']) {
    $('pb_' + k).addEventListener('change', (e) => { setBody({ [k]: +e.target.value / 100 }); toGroundSoft(); });
  }
  $('pb_hairStyle').addEventListener('change', (e) => setBody({ hairStyle: e.target.value }));
  $('pb_sleeves').addEventListener('change', (e) => setBody({ sleeves: e.target.value }));
  $('pb_female').addEventListener('change', (e) => setBody({ female: e.target.checked }));
  function toGroundSoft() { if (!selected) return; const box = new THREE.Box3().setFromObject(selected); if (isFinite(box.min.y) && Math.abs(box.min.y) < 1) { selected.position.y -= box.min.y; syncProps(); } }

  function renderList() {
    const ul = $('objList');
    ul.innerHTML = '';
    if (!objs.length) { ul.innerHTML = '<li class="hint" style="cursor:default">위의 [넣기] 버튼으로 물체를 추가하세요</li>'; return; }
    objs.forEach((o) => {
      const li = document.createElement('li');
      li.className = o === selected ? 'on' : '';
      li.dataset.id = o.userData.id;
      const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = o.name;
      const vis = document.createElement('button'); vis.textContent = o.visible ? '👁' : '—'; vis.title = '보이기/숨기기';
      vis.addEventListener('click', (e) => { e.stopPropagation(); o.visible = !o.visible; renderList(); });
      li.append(vis, nm);
      li.addEventListener('click', () => select(o));
      ul.appendChild(li);
    });
  }

  // 클릭으로 고르기 (끌어서 카메라를 돌린 경우는 제외)
  const ray = new THREE.Raycaster();
  let downAt = null;
  renderer.domElement.addEventListener('pointerdown', (e) => { downAt = { x: e.clientX, y: e.clientY }; });
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (!downAt || tc.dragging) { downAt = null; return; }
    const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
    downAt = null;
    if (moved > 5 || e.button !== 0) return;
    if (tc.axis) return; // 조작 손잡이 위
    const r = renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
    const hits = ray.intersectObjects(objs.filter((o) => o.visible), true);
    let hit = null;
    let part = null;
    for (const h of hits) { let p = h.object; while (p && !objs.includes(p)) p = p.parent; if (p) { hit = p; part = h.object.userData.joint || null; break; } }
    if (hit && hit === selected && hit.userData.type === 'person' && part) { // 이미 고른 사람의 팔·다리를 누르면 그 관절 선택
      jSel.value = part; syncJoint(); if (jointMode) attachJoint();
      toast(JOINTS[part].ko + ' 선택 — 오른쪽 [사람] 칸에서 조정');
      return;
    }
    select(hit);
  });

  // ---------- 버튼 ----------
  document.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', () => add(b.dataset.add)));
  document.querySelectorAll('#gizmoModes [data-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  function setMode(m) { tc.setMode(m); document.querySelectorAll('#gizmoModes [data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === m)); }
  $('sSnap').addEventListener('change', (e) => {
    const on = e.target.checked;
    tc.setTranslationSnap(on ? 0.25 : null); tc.setRotationSnap(on ? THREE.MathUtils.degToRad(15) : null); tc.setScaleSnap(on ? 0.1 : null);
  });
  function duplicate() {
    if (!selected) { toast('먼저 물체를 고르세요'); return; }
    const d = serializeOne(selected); delete d.id; d.name = selected.name + ' 복사';
    d.p = [d.p[0] + 0.5, d.p[1], d.p[2] + 0.5];
    const o = create(d); select(o); commit();
  }
  // ---------- 복사·잘라내기·붙여넣기 (Ctrl+C / Ctrl+X / Ctrl+V) ----------
  // 복사본은 브라우저에 남겨 두므로 다른 장면을 불러온 뒤나 새로고침 뒤에도 붙여 넣을 수 있다
  const CLIP = 'studio.scene.clip';
  let clip = null, pasteN = 0;
  try { clip = JSON.parse(localStorage.getItem(CLIP) || 'null'); } catch { clip = null; }
  function copySel(cut = false) {
    if (!selected) { toast('먼저 물체를 고르세요'); return false; }
    clip = serializeOne(selected); delete clip.id; pasteN = 0;
    try { localStorage.setItem(CLIP, JSON.stringify(clip)); } catch { /* 큰 이미지 판은 메모리에만 */ }
    if (cut) { const nm = selected.name; removeSel(); toast(`'${nm}'을(를) 잘라냈습니다 — Ctrl+V 로 붙여넣기`); }
    else toast(`'${clip.name}'을(를) 복사했습니다 — Ctrl+V 로 몇 번이든 붙여넣기`);
    return true;
  }
  function paste() {
    if (!clip) { toast('먼저 물체를 복사(Ctrl+C)하세요'); return null; }
    pasteN++;
    const d = JSON.parse(JSON.stringify(clip));
    d.name = clip.name + (pasteN > 1 ? ` 복사 ${pasteN}` : ' 복사');
    d.p = [d.p[0] + 0.5 * pasteN, d.p[1], d.p[2] + 0.5 * pasteN]; // 겹치지 않게 조금씩 비켜 놓는다
    const o = create(d); select(o); commit();
    return o;
  }
  function removeSel() {
    if (!selected) { toast('먼저 물체를 고르세요'); return; }
    const o = selected; select(null);
    objs.splice(objs.indexOf(o), 1); scene.remove(o); disposeObj(o); commit();
  }
  function focusSel() {
    if (!selected) { toast('먼저 물체를 고르세요'); return; }
    const box = new THREE.Box3().setFromObject(selected);
    const c = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length() || 1;
    const dir = camera.position.clone().sub(orbit.target).normalize();
    orbit.target.copy(c);
    camera.position.copy(c).addScaledVector(dir, size * 1.8 + 1);
    orbit.update();
  }
  function toGround() {
    if (!selected) { toast('먼저 물체를 고르세요'); return; }
    const box = new THREE.Box3().setFromObject(selected);
    if (isFinite(box.min.y)) { selected.position.y -= box.min.y; syncProps(); commit(); }
  }
  $('sDup').addEventListener('click', duplicate);
  $('sCopy').addEventListener('click', () => copySel(false));
  $('sCut').addEventListener('click', () => copySel(true));
  $('sPaste').addEventListener('click', paste);
  $('sDel').addEventListener('click', removeSel);
  $('sFocus').addEventListener('click', focusSel);
  $('sGround').addEventListener('click', toGround);

  $('cFov').addEventListener('input', (e) => { camera.fov = +e.target.value; camera.updateProjectionMatrix(); $('cFovOut').value = e.target.value; });
  $('cBg').addEventListener('input', (e) => scene.background.set(e.target.value));
  $('cBg').addEventListener('change', commit);
  $('cGrid').addEventListener('change', (e) => { grid.visible = e.target.checked; });

  // ---------- 샷 ----------
  function renderShots() {
    const ul = $('shotList'); ul.innerHTML = '';
    shots.forEach((s, i) => {
      const li = document.createElement('li');
      const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = `${s.name} · ${Math.round(s.fov)}°`;
      const del = document.createElement('button'); del.textContent = '✕'; del.title = '샷 지우기';
      del.addEventListener('click', (e) => { e.stopPropagation(); shots.splice(i, 1); renderShots(); commit(); });
      li.append(nm, del);
      li.addEventListener('click', () => {
        camera.position.fromArray(s.p); orbit.target.fromArray(s.t); camera.fov = s.fov; camera.updateProjectionMatrix(); orbit.update();
        $('cFov').value = Math.round(s.fov); $('cFovOut').value = Math.round(s.fov);
      });
      ul.appendChild(li);
    });
  }
  $('shotAdd').addEventListener('click', () => {
    shots.push({ name: '샷 ' + (shots.length + 1), p: camera.position.toArray(), t: orbit.target.toArray(), fov: camera.fov });
    renderShots(); commit(); toast('지금 카메라 위치를 샷으로 저장했습니다');
  });

  // ---------- 장면 찍기 ----------
  function capture() {
    const helpers = [];
    const hide = (o) => { if (o.visible) { helpers.push(o); o.visible = false; } };
    hide(grid); hide(tcHelper);
    objs.forEach((o) => o.traverse((c) => { if (c.userData.helper) hide(c); }));
    renderNow();
    return new Promise((res) => renderer.domElement.toBlob((b) => { helpers.forEach((o) => { o.visible = true; }); res(b); }, 'image/png'));
  }
  $('sShot').addEventListener('click', async () => {
    const b = await capture();
    await app.gallery.add(b, { kind: 'scene' });
    const bmp = await createImageBitmap(b);
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; c.getContext('2d').drawImage(bmp, 0, 0);
    const r = await saveImageDialog(c, `scene-${stamp()}`);
    if (r) download(r.blob, r.name);
    toast(r ? '장면을 저장하고 갤러리에 담았습니다' : '갤러리에 담았습니다');
  });
  $('sToPaint').addEventListener('click', async () => {
    const b = await capture();
    const bmp = await createImageBitmap(b);
    app.paint.addImageLayer(bmp, '3D 장면');
    showTab('paint');
  });

  // ---------- 장면 → 생성 문장 ----------
  const NAMED = [['red', '#d0312d'], ['orange', '#f28c28'], ['yellow', '#f4d03f'], ['green', '#3cb043'], ['teal', '#1abc9c'], ['blue', '#2e86de'], ['navy', '#1f2a5a'], ['purple', '#8e44ad'], ['pink', '#f78fb3'], ['brown', '#8d6e63'], ['white', '#f5f5f5'], ['gray', '#8a8a8a'], ['black', '#1a1a1a'], ['beige', '#e8d8b0']];
  function colorName(hex) { // 화면에 보이는 색(sRGB) 기준으로 가장 가까운 이름
    const rgb = (h) => { const n = parseInt(String(h).replace('#', '').slice(0, 6), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
    const c = rgb(hex); let best = 'gray', bd = Infinity;
    for (const [n, h] of NAMED) { const k = rgb(h); const d = (c[0] - k[0]) ** 2 + (c[1] - k[1]) ** 2 + (c[2] - k[2]) ** 2; if (d < bd) { bd = d; best = n; } }
    return best;
  }
  const NOUN = { box: 'box', sphere: 'ball', cylinder: 'cylinder', cone: 'cone', plane: 'flat platform', person: 'person' };
  function describe() {
    camera.updateMatrixWorld();
    const parts = [];
    const items = objs.filter((o) => o.visible && o.userData.type !== 'light');
    const dists = items.map((o) => new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()).distanceTo(camera.position));
    const dMin = Math.min(...dists), dMax = Math.max(...dists);
    items.forEach((o, i) => {
      const c = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
      const v = c.clone().project(camera);
      if (v.z > 1 || Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1.1) return; // 화면 밖
      const h = v.x < -0.33 ? 'on the left' : v.x > 0.33 ? 'on the right' : 'in the center';
      const vert = v.y > 0.4 ? 'upper ' : v.y < -0.4 ? 'lower ' : '';
      let depth = '';
      if (items.length > 1 && dMax - dMin > 1) { const t = (dists[i] - dMin) / (dMax - dMin); depth = t < 0.34 ? ', in the foreground' : t > 0.66 ? ', in the background' : ''; }
      const u = o.userData;
      let noun;
      if (u.type === 'image') noun = `a backdrop image (${o.name})`;
      else if (u.type === 'model') noun = `a 3D model (${o.name})`;
      else if (u.type === 'text') noun = `3D text "${u.text.text.replace(/\s+/g, ' ')}"`;
      else {
        const sz = new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3());
        const big = Math.max(sz.x, sz.y, sz.z);
        const adj = u.type === 'person' ? '' : big > 2.5 ? 'large ' : big < 0.6 ? 'small ' : '';
        if (u.type === 'person') {
          const bd = u.inner.userData.body;
          const act = { stand: 'standing', tpose: 'in a T-pose', walk: 'walking', run: 'running', sit: 'sitting', wave: 'waving', point: 'pointing', armsCrossed: 'with arms crossed', think: 'in a thinking pose', kneel: 'kneeling', jump: 'jumping' }[u.preset] || 'posing';
          noun = `${bd.female ? 'a woman' : 'a man'} in a ${colorName(bd.shirt)} shirt and ${colorName(bd.pants)} pants, ${act}`;
        } else noun = `a ${adj}${colorName(u.color)} ${NOUN[u.type]}`;
        const custom = o.name && !o.name.startsWith(TYPE_KO[u.type]);
        if (custom) noun += ` (${o.name})`;
      }
      parts.push(`${noun} ${vert ? vert.trim() + ' ' : ''}${h}${depth}`.replace(/\s+/g, ' '));
    });
    const lens = camera.fov < 30 ? 'telephoto close-up shot' : camera.fov > 70 ? 'wide-angle shot' : 'medium shot';
    const dir = camera.position.clone().sub(orbit.target);
    const elev = THREE.MathUtils.radToDeg(Math.asin(dir.y / (dir.length() || 1)));
    const angle = elev > 45 ? "high angle, bird's-eye view" : elev > 20 ? 'slightly high angle' : elev < -5 ? 'low angle, looking up' : 'eye level';
    const lights = objs.filter((o) => o.visible && o.userData.type === 'light').map((o) => `${colorName(o.userData.color)} light`);
    let s = parts.length ? 'Scene composition: ' + parts.join('; ') + '.' : 'An empty stage.';
    s += ` Camera: ${lens}, ${angle}.`;
    if (lights.length) s += ` Lighting: ${[...new Set(lights)].join(', ')}.`;
    s += ` Background color: ${colorName('#' + scene.background.getHexString())}.`;
    return s;
  }
  let lastDescription = '';
  $('sDescribe').addEventListener('click', () => {
    const s = describe();
    // 다른 그림 도구에 붙여 넣을 수 있게 영어 설명을 복사만 한다(이 앱은 인터넷에 연결하지 않음)
    lastDescription = s;
    const fallback = () => dialog({ title: '📝 장면 설명 (영어)', okText: '닫기', fields: [{ id: 'text', label: '설명', type: 'textarea', rows: 8, value: s }], html: '<p class="hint">글자를 모두 골라(Ctrl+A) 복사(Ctrl+C)해서 쓰세요.</p>' });
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(s).then(() => toast('장면 설명(영어)을 복사했습니다', 3000), fallback);
    else fallback();
  });

  // ---------- 이미지 판 ----------
  async function blobToDataURL(blob, max = 1024) {
    const bmp = await createImageBitmap(blob);
    const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const png = c.toDataURL('image/png');
    return { url: png.length > 1.5e6 ? c.toDataURL('image/jpeg', 0.9) : png, aspect: bmp.width / bmp.height };
  }
  async function addImagePlane(blob, name = '이미지 판') {
    const { url, aspect } = await blobToDataURL(blob);
    const o = add('image', { image: url, aspect, name: String(name).slice(0, 30) });
    toast('이미지를 3D 판으로 넣었습니다. 배경처럼 뒤로 옮겨 보세요');
    return o;
  }
  async function importModel(file) {
    const name = file.name.replace(/\.[^.]+$/, '').slice(0, 30);
    if (file.size > 80 * 1024 * 1024) { toast('80MB 넘는 모델은 너무 커서 넣지 않습니다'); return null; }
    let gl;
    try { gl = await parseGlb(await file.arrayBuffer()); } catch (e) { toast(glbError(e), 5000); return null; }
    const id = 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const blob = new Blob([await file.arrayBuffer()], { type: 'model/gltf-binary' });
    modelBlobs.set(id, blob);
    modelCache.set(id, Promise.resolve(gl));
    try { await mOp('readwrite', (st) => st.put({ id, blob, name })); } catch { toast('저장 공간이 부족해 새로고침하면 모델이 사라질 수 있습니다. [💾 장면 저장]으로 파일에 저장하세요', 5000); }
    // 크기 맞추기: 가장 긴 변 = 2 (바닥에 세움)
    const box = new THREE.Box3().setFromObject(gl.scene), size = box.getSize(new THREE.Vector3());
    const fit = +(2 / Math.max(1e-6, size.x, size.y, size.z)).toFixed(5);
    const c = box.getCenter(new THREE.Vector3());
    const off = [-c.x * fit, -box.min.y * fit, -c.z * fit].map((v) => +v.toFixed(5));
    const o = add('model', { modelId: id, name, fit, off, anim: gl.animations.length ? (gl.animations[0].name || '동작') : '' });
    toast(`3D 모델 '${name}'을 넣었습니다${gl.animations.length ? ` · 동작 ${gl.animations.length}개` : ''}`, 3000);
    return o;
  }
  $('sGlb').addEventListener('change', async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) await importModel(f); });
  $('oAnim').addEventListener('change', (e) => { if (selected?.userData.type !== 'model') return; selected.userData.anim = e.target.value; playModelAnim(selected); commit(); });
  $('oAnimSpeed').addEventListener('input', (e) => { if (selected?.userData.mixer) { selected.userData.animSpeed = +e.target.value / 100; selected.userData.mixer.timeScale = selected.userData.animSpeed; } });
  $('oAnimSpeed').addEventListener('change', (e) => { if (selected?.userData.type === 'model') { selected.userData.animSpeed = +e.target.value / 100; commit(); } });
  // 장면 파일에 모델 넣기/꺼내기
  async function modelsForSave() {
    const ids = [...new Set(objs.filter((o) => o.userData.type === 'model').map((o) => o.userData.modelId))];
    const out = {};
    for (const id of ids) {
      let b = modelBlobs.get(id);
      if (!b) { const r = await mOp('readonly', (st) => st.get(id)); b = r && r.blob; }
      if (b) out[id] = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(b); });
    }
    return out;
  }
  async function modelsFromFile(models) {
    for (const [id, url] of Object.entries(models || {})) {
      if (typeof url !== 'string' || !url.startsWith('data:')) continue;
      const b = await (await fetch(url)).blob();
      modelBlobs.set(id, b); modelCache.delete(id);
      try { await mOp('readwrite', (st) => st.put({ id, blob: b, name: id })); } catch { /* 메모리에만 */ }
    }
  }
  $('sImg').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try { await addImagePlane(f, f.name.replace(/\.[^.]+$/, '')); } catch { toast('이 형식의 이미지는 읽을 수 없습니다'); }
  });

  // ---------- 저장·불러오기 ----------
  $('sSave').addEventListener('click', async () => {
    const data = serialize();
    const models = await modelsForSave();
    if (Object.keys(models).length) data.models = models;
    const text = JSON.stringify(data);
    if ($('sGz').checked && canGzip) { download(await gzip(text), `scene-${stamp()}.json.gz`); toast('압축해서 저장했습니다 (.json.gz)'); }
    else download(new Blob([text], { type: 'application/json' }), `scene-${stamp()}.json`);
  });
  $('sLoad').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try { const data = JSON.parse(await readMaybeGzip(f)); await modelsFromFile(data.models); delete data.models; load(data); commit(); toast('장면을 불러왔습니다'); }
    catch (err) { toast('불러오기 실패: ' + err.message, 4000); }
  });
  $('sNew').addEventListener('click', () => {
    if (objs.length && !confirm('지금 장면을 비우고 새로 시작할까요? (↶ 되돌리기 가능)')) return;
    clearAll(); shots = []; renderShots(); commit();
  });

  // ---------- 단축키 ----------
  window.addEventListener('keydown', (e) => {
    if (currentTab() !== 'scene' || typing(e)) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); e.shiftKey ? $('sRedo').click() : $('sUndo').click(); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); $('sRedo').click(); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'd') { e.preventDefault(); duplicate(); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'c') { e.preventDefault(); copySel(false); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'x') { e.preventDefault(); copySel(true); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'v') { e.preventDefault(); paste(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (k === 'w') setMode('translate');
    else if (k === 'e') setMode('rotate');
    else if (k === 'r') setMode('scale');
    else if (k === 'f') focusSel();
    else if (k === 'delete' || k === 'backspace') { e.preventDefault(); removeSel(); }
    else if (k === 'escape') select(null);
    else if (k === 'm') toggleMotion();
  });

  // ---------- 그리기 반복 ----------
  function resize() {
    const r = stage.getBoundingClientRect();
    if (!r.width || !r.height) return;
    renderer.setSize(r.width, r.height, false);
    camera.aspect = r.width / r.height;
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(stage);
  onTab((t) => { if (t === 'scene') requestAnimationFrame(resize); });
  renderer.setAnimationLoop(() => {
    const now = performance.now();
    const dt = Math.min(0.1, (now - lastNow) / 1000);
    if (motionOn) { mt += dt; for (const mx of mixers) mx.update(dt); }
    lastNow = now;
    if (currentTab() !== 'scene') return; // 다른 탭에서는 쉬어서 배터리 절약
    orbit.update();
    renderNow();
  });

  // ---------- 시작: 자동 저장본 또는 예시 장면 ----------
  let restored = false;
  try {
    const s = localStorage.getItem(AUTOSAVE);
    if (s) { load(JSON.parse(s)); restored = true; }
  } catch { /* 깨진 저장본은 무시 */ }
  if (!restored) {
    create({ type: 'plane', name: '바닥 무대', color: '#c8b89a', s: [3, 1, 3] });
    create({ type: 'person', name: '주인공', color: '#3d85c6', p: [-1, 0, 0.5], r: [0, 0.5, 0] });
    create({ type: 'box', name: '탁자', color: '#8d6e63', p: [1, 0.4, 0], s: [1.2, 0.8, 0.8] });
    create({ type: 'sphere', name: '공', color: '#e07a5f', p: [1, 1.05, 0], s: [0.5, 0.5, 0.5] });
    renderList();
  }
  lastState = JSON.stringify(serialize());
  renderShots();

  return {
    addImagePlane, describe, capture,
    // 시험용
    _state: () => ({ count: objs.length, names: objs.map((o) => o.name), selected: selected?.name || null, undo: undo.length, redo: redo.length, shots: shots.length, mode: tc.mode }),
    _select: (name) => select(objs.find((o) => o.name === name) || null),
    _joint: (name) => { const g = inner()?.userData.joints[name]; return g ? [g.rotation.x, g.rotation.y, g.rotation.z].map((v) => Math.round(THREE.MathUtils.radToDeg(v))).concat(g.scale.x) : null; },
    _body: () => inner()?.userData.body || null,
    _scale: () => selected ? selected.scale.toArray().map((v) => +v.toFixed(3)) : null,
    _size: () => { if (!selected) return null; const v = new THREE.Box3().setFromObject(selected).getSize(new THREE.Vector3()); return v.toArray().map((x) => +x.toFixed(3)); },
    _description: () => lastDescription,
    _motion: () => ({ on: motionOn, t: mt, recording: !!recording }),
    _setMotionTime: (t) => { mt = t; motionOn = false; toggleMotion(false); },
    _posed: (name) => { const o = objs.find((x) => x.name === name); if (!o) return null; poseForRender(camera); const r = { p: o.position.toArray().map((v) => +v.toFixed(3)), r: o.rotation.toArray().slice(0, 3).map((v) => +v.toFixed(3)), s: o.scale.toArray().map((v) => +v.toFixed(3)) }; unpose(); return r; },
    _objData: (name) => { const o = objs.find((x) => x.name === name); return o ? serializeOne(o) : null; },
    _lastRecording: () => lastRecording,
    _model: (name) => { const o = objs.find((x) => x.name === name); if (!o) return null; let meshes = 0; o.traverse((m) => { if (m.isMesh) meshes++; }); return { loaded: !!o.userData.loaded, missing: !!o.userData.missing, anims: o.userData.anims || [], anim: o.userData.anim, meshes, size: new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3()).toArray().map((v) => +v.toFixed(3)), playing: !!(o.userData.mixer && o.userData.mixer._actions.some((a) => a.isRunning())), innerPos: o.userData.model ? o.userData.model.children[0]?.position.toArray().map((v) => +v.toFixed(3)) : null }; },
    _importModel: async (b64, name) => { const bin = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)); return !!(await importModel(new File([bin], name))); },
    _textAspect: () => { const m = selected?.children[0]; return m?.material?.map ? +(m.material.map.image.width / m.material.map.image.height).toFixed(2) : null; },
    _clip: () => clip && clip.name,
    _preset: () => selected?.userData.preset || null,
    _move: (x, y, z) => { if (selected) { selected.position.set(x, y, z); commit(); } },
    _serialize: serialize,
    _screenOf: (name) => {
      const o = objs.find((x) => x.name === name); if (!o) return null;
      const c = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()).project(camera);
      const r = renderer.domElement.getBoundingClientRect();
      return { x: r.left + (c.x + 1) / 2 * r.width, y: r.top + (1 - c.y) / 2 * r.height };
    },
  };
}
