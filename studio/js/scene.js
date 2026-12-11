// ② 3D 장면 배치: 기본 도형·사람·조명·이미지 판, 이동/회전/크기, 샷 저장, 장면 찍기, 저장/불러오기, 되돌리기
import * as THREE from 'three';
import { OrbitControls } from '../vendor/three/OrbitControls.js';
import { TransformControls } from '../vendor/three/TransformControls.js';
import { toast, download, stamp, typing, currentTab, onTab, showTab, saveImageDialog, canGzip, gzip, readMaybeGzip, OFFLINE } from './util.js';
import { buildPerson, applyPose, readPose, presetPose, JOINTS, MIRROR, POSES, DEFAULT_BODY } from './person.js';

const AUTOSAVE = 'studio.scene.v1';
const TYPE_KO = { box: '상자', sphere: '구', cylinder: '원기둥', cone: '원뿔', plane: '판', person: '사람', light: '조명', image: '이미지 판' };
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
      default: throw new Error('unknown type ' + d.type);
    }
    o.userData.type = d.type;
    o.userData.color = color;
    o.userData.id = d.id || 'o' + Date.now().toString(36) + (seq++);
    o.name = d.name || `${TYPE_KO[d.type]} ${objs.filter((x) => x.userData.type === d.type).length + 1}`;
    if (d.p) o.position.fromArray(d.p);
    if (d.r) o.rotation.fromArray(d.r);
    if (d.s) o.scale.fromArray(d.s);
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
    o.traverse((m) => { if (m.geometry) m.geometry.dispose(); if (m.material) { if (m.material.map) m.material.map.dispose(); m.material.dispose(); } if (m.isLight && m.dispose) m.dispose(); });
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
    if (o.userData.type === 'light' || o.userData.type === 'person') return null;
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
    $('oColor').parentElement.hidden = isImg;
    $('oIntensityRow').hidden = !isLight;
    if (m) { $('oRough').value = Math.round(m.roughness * 100); $('oMetal').value = Math.round(m.metalness * 100); }
    if (isLight) $('oIntensity').value = Math.round(o.userData.light.intensity);
    $('oPx').value = o.position.x.toFixed(2); $('oPy').value = o.position.y.toFixed(2); $('oPz').value = o.position.z.toFixed(2);
    $('oSx').value = o.scale.x.toFixed(2); $('oSy').value = o.scale.y.toFixed(2); $('oSz').value = o.scale.z.toFixed(2);
    $('oColor').parentElement.querySelector('span') && ($('oColor').parentElement.querySelector('span').textContent = o.userData.type === 'person' ? '옷 색' : '색');
  }
  $('oName').addEventListener('change', (e) => { if (selected) { selected.name = e.target.value.slice(0, 40) || selected.name; commit(); } });
  $('oColor').addEventListener('input', (e) => {
    if (!selected) return;
    selected.userData.color = e.target.value;
    if (selected.userData.type === 'light') { selected.userData.light.color.set(e.target.value); selected.children[0].material.color.set(e.target.value); }
    else if (selected.userData.type === 'person') setBody({ shirt: e.target.value }, false);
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
    renderer.render(scene, camera);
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
  $('sDescribe').addEventListener('click', () => {
    const s = describe();
    if (OFFLINE || !app.gen) { // 오프라인 전용판: 생성 탭이 없으므로 복사만
      navigator.clipboard?.writeText(s).then(() => toast('장면 설명(영어)을 복사했습니다', 3000), () => prompt('장면 설명 (복사해서 쓰세요)', s));
      return;
    }
    app.gen.usePrompt(s, null, true);
    showTab('gen');
    toast('장면 배치를 문장으로 바꿔 넣었습니다. 앞에 원하는 내용을 덧붙이세요', 3500);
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
  $('sImg').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try { await addImagePlane(f, f.name.replace(/\.[^.]+$/, '')); } catch { toast('이 형식의 이미지는 읽을 수 없습니다'); }
  });

  // ---------- 저장·불러오기 ----------
  $('sSave').addEventListener('click', async () => {
    const text = JSON.stringify(serialize());
    if ($('sGz').checked && canGzip) { download(await gzip(text), `scene-${stamp()}.json.gz`); toast('압축해서 저장했습니다 (.json.gz)'); }
    else download(new Blob([text], { type: 'application/json' }), `scene-${stamp()}.json`);
  });
  $('sLoad').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try { load(JSON.parse(await readMaybeGzip(f))); commit(); toast('장면을 불러왔습니다'); }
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
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (k === 'w') setMode('translate');
    else if (k === 'e') setMode('rotate');
    else if (k === 'r') setMode('scale');
    else if (k === 'f') focusSel();
    else if (k === 'delete' || k === 'backspace') { e.preventDefault(); removeSel(); }
    else if (k === 'escape') select(null);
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
    if (currentTab() !== 'scene') return; // 다른 탭에서는 쉬어서 배터리 절약
    orbit.update();
    renderer.render(scene, camera);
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
