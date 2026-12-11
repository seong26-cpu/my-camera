// 3D 사람: 관절 18개(머리·목·가슴·허리·골반·어깨·팔꿈치·손목·엉덩이·무릎·발목), 체형·피부·옷 색, 자세 프리셋
import * as THREE from 'three';

// 관절 이름 → 한글, 돌릴 수 있는 축 범위(도) [x: 앞뒤 굽힘, y: 비틀기, z: 옆으로]
export const JOINTS = {
  pelvis: { ko: '골반(몸 전체 기울기)', lim: [[-90, 90], [-180, 180], [-45, 45]] },
  spine: { ko: '허리', lim: [[-45, 90], [-60, 60], [-40, 40]] },
  chest: { ko: '가슴', lim: [[-30, 45], [-45, 45], [-30, 30]] },
  neck: { ko: '목', lim: [[-40, 50], [-70, 70], [-40, 40]] },
  head: { ko: '머리', lim: [[-40, 40], [-60, 60], [-30, 30]] },
  lShoulder: { ko: '왼쪽 어깨', lim: [[-180, 60], [-90, 90], [-10, 180]] },
  lElbow: { ko: '왼쪽 팔꿈치', lim: [[-150, 0], [-90, 90], [0, 0]] },
  lWrist: { ko: '왼쪽 손목', lim: [[-80, 80], [-90, 90], [-40, 40]] },
  rShoulder: { ko: '오른쪽 어깨', lim: [[-180, 60], [-90, 90], [-180, 10]] },
  rElbow: { ko: '오른쪽 팔꿈치', lim: [[-150, 0], [-90, 90], [0, 0]] },
  rWrist: { ko: '오른쪽 손목', lim: [[-80, 80], [-90, 90], [-40, 40]] },
  lHip: { ko: '왼쪽 엉덩이(다리)', lim: [[-120, 45], [-60, 60], [-20, 80]] },
  lKnee: { ko: '왼쪽 무릎', lim: [[0, 150], [0, 0], [0, 0]] },
  lAnkle: { ko: '왼쪽 발목', lim: [[-45, 45], [-30, 30], [-20, 20]] },
  rHip: { ko: '오른쪽 엉덩이(다리)', lim: [[-120, 45], [-60, 60], [-80, 20]] },
  rKnee: { ko: '오른쪽 무릎', lim: [[0, 150], [0, 0], [0, 0]] },
  rAnkle: { ko: '오른쪽 발목', lim: [[-45, 45], [-30, 30], [-20, 20]] },
};
export const MIRROR = { lShoulder: 'rShoulder', rShoulder: 'lShoulder', lElbow: 'rElbow', rElbow: 'lElbow', lWrist: 'rWrist', rWrist: 'lWrist', lHip: 'rHip', rHip: 'lHip', lKnee: 'rKnee', rKnee: 'lKnee', lAnkle: 'rAnkle', rAnkle: 'lAnkle' };

export const DEFAULT_BODY = {
  skin: '#e0b48f', shirt: '#3d85c6', pants: '#2f3542', shoes: '#3b2a20', hair: '#2b1d14',
  build: 1, shoulders: 1, armLen: 1, legLen: 1, head: 1, hairStyle: 'short', sleeves: 'short', female: false,
};

// 자세: 관절별 [x, y, z] 도 (없는 관절은 0)
export const POSES = {
  stand: { ko: '서기', j: { lShoulder: [0, 0, 8], rShoulder: [0, 0, -8], lElbow: [-8, 0, 0], rElbow: [-8, 0, 0] } },
  tpose: { ko: 'T자', j: { lShoulder: [0, 0, 88], rShoulder: [0, 0, -88] } },
  walk: { ko: '걷기', j: { lShoulder: [28, 0, 6], rShoulder: [-28, 0, -6], lElbow: [-20, 0, 0], rElbow: [-25, 0, 0], lHip: [-28, 0, 2], rHip: [22, 0, -2], lKnee: [10, 0, 0], rKnee: [30, 0, 0], rAnkle: [-10, 0, 0], spine: [4, 0, 0] } },
  run: { ko: '달리기', j: { spine: [14, 0, 0], lShoulder: [55, 0, 8], rShoulder: [-50, 0, -8], lElbow: [-90, 0, 0], rElbow: [-90, 0, 0], lHip: [-60, 0, 0], rHip: [30, 0, 0], lKnee: [60, 0, 0], rKnee: [95, 0, 0], neck: [-8, 0, 0] } },
  sit: { ko: '앉기', j: { lHip: [-90, 0, 4], rHip: [-90, 0, -4], lKnee: [90, 0, 0], rKnee: [90, 0, 0], lShoulder: [-20, 0, 6], rShoulder: [-20, 0, -6], lElbow: [-50, 0, 0], rElbow: [-50, 0, 0] } },
  wave: { ko: '손 흔들기', j: { rShoulder: [0, 0, -150], rElbow: [-30, 0, 0], lShoulder: [0, 0, 8], lElbow: [-10, 0, 0], head: [0, -10, 4] } },
  point: { ko: '가리키기', j: { rShoulder: [-85, 0, -10], rElbow: [0, 0, 0], lShoulder: [0, 0, 8], head: [0, -20, 0], chest: [0, -10, 0] } },
  armsCrossed: { ko: '팔짱', j: { lShoulder: [-40, -30, 25], rShoulder: [-40, 30, -25], lElbow: [-120, 0, 0], rElbow: [-120, 0, 0] } },
  think: { ko: '생각하기', j: { rShoulder: [-40, 10, -10], rElbow: [-140, 0, 0], head: [10, 0, -8], lShoulder: [-25, -20, 20], lElbow: [-95, 0, 0] } },
  kneel: { ko: '한쪽 무릎 꿇기', j: { lHip: [-90, 0, 0], lKnee: [90, 0, 0], rHip: [0, 0, 0], rKnee: [90, 0, 0], rAnkle: [30, 0, 0], lShoulder: [-10, 0, 6], rShoulder: [-10, 0, -6] } },
  jump: { ko: '점프', j: { lShoulder: [0, 0, 150], rShoulder: [0, 0, -150], lHip: [-30, 0, 6], rHip: [-30, 0, -6], lKnee: [60, 0, 0], rKnee: [60, 0, 0], lAnkle: [30, 0, 0], rAnkle: [30, 0, 0] } },
};
// 앉기·무릎 꿇기는 골반을 내린다
export const POSE_DROP = { sit: 0.45, kneel: 0.42 };

const D2R = Math.PI / 180;

function mats(body) {
  const m = (c, rough = 0.75) => new THREE.MeshStandardMaterial({ color: c, roughness: rough, metalness: 0 });
  return { skin: m(body.skin, 0.55), shirt: m(body.shirt), pants: m(body.pants, 0.85), shoes: m(body.shoes, 0.5), hair: m(body.hair, 0.9), eye: m('#1b1b1b', 0.3), white: m('#f4f4f4', 0.4), lip: m(new THREE.Color(body.skin).multiplyScalar(0.8).getStyle(), 0.5) };
}

// 위아래가 다른 굵기의 둥근 막대 (팔·다리·몸통) — 끝이 둥글게
function limb(r1, r2, len, mat, segs = 18) {
  const g = new THREE.Group();
  const cyl = new THREE.Mesh(new THREE.CylinderGeometry(r2, r1, len, segs, 1, true), mat);
  cyl.position.y = -len / 2;
  const top = new THREE.Mesh(new THREE.SphereGeometry(r1, segs, 10), mat);
  const bot = new THREE.Mesh(new THREE.SphereGeometry(r2, segs, 10), mat); bot.position.y = -len;
  g.add(cyl, top, bot);
  return g;
}
// 몸통: 위에서 아래로 단면 너비를 정해 돌려 만든 모양(Lathe)을 앞뒤로 눌러서
function torsoShape(profile, mat, depth = 0.62) {
  const pts = profile.map(([r, y]) => new THREE.Vector2(r, y));
  const geo = new THREE.LatheGeometry(pts, 28);
  const m = new THREE.Mesh(geo, mat);
  m.scale.z = depth;
  return m;
}

export function buildPerson(body = DEFAULT_BODY, pose = {}) {
  const b = { ...DEFAULT_BODY, ...body };
  const M = mats(b);
  const root = new THREE.Group();
  const J = {};
  const joint = (name, parent, x, y, z) => { const g = new THREE.Group(); g.name = 'joint:' + name; g.position.set(x, y, z); g.userData.joint = name; parent.add(g); J[name] = g; return g; };
  const tag = (obj, name) => { obj.traverse((o) => { if (o.isMesh) o.userData.joint = name; }); return obj; };

  const W = b.build, S = b.shoulders, AL = b.armLen, LL = b.legLen, HS = b.head;
  const sleeve = b.sleeves === 'long' ? M.shirt : M.skin;
  const thighLen = 0.43 * LL, shinLen = 0.42 * LL;
  const hipY = 0.06 + shinLen + thighLen + 0.03;

  // 골반
  const pelvis = joint('pelvis', root, 0, hipY, 0);
  tag(pelvis.add(torsoShape([[0.001, -0.1], [0.13 * W, -0.09], [0.165 * W, -0.02], [0.155 * W, 0.06], [0.001, 0.07]], M.pants, 0.7)), 'pelvis');
  // 허리·배
  const spine = joint('spine', pelvis, 0, 0.06, 0);
  tag(spine.add(torsoShape(b.female
    ? [[0.001, -0.01], [0.15 * W, -0.01], [0.125 * W, 0.1], [0.135 * W, 0.18], [0.001, 0.2]]
    : [[0.001, -0.01], [0.15 * W, -0.01], [0.14 * W, 0.1], [0.15 * W, 0.18], [0.001, 0.2]], M.shirt, 0.66)), 'spine');
  // 가슴·어깨
  const chest = joint('chest', spine, 0, 0.18, 0);
  tag(chest.add(torsoShape([[0.001, -0.01], [0.16 * W, -0.01], [0.18 * W * S, 0.12], [0.17 * W * S, 0.2], [0.11 * S, 0.25], [0.001, 0.26]], M.shirt, 0.62)), 'chest');
  if (b.female) {
    for (const sx of [-1, 1]) { const br = new THREE.Mesh(new THREE.SphereGeometry(0.058 * W, 16, 12), M.shirt); br.position.set(sx * 0.07 * W, 0.11, 0.075 * W); br.scale.set(1, 0.9, 0.8); tag(br, 'chest'); chest.add(br); }
  }
  // 목·머리
  const neck = joint('neck', chest, 0, 0.25, 0);
  tag(neck.add(limb(0.048, 0.052, 0.07, M.skin)), 'neck').children.at(-1).position.y = 0.07;
  neck.children.at(-1).rotation.x = Math.PI; // 위로 향하게
  const head = joint('head', neck, 0, 0.08, 0);
  const hg = new THREE.Group(); hg.scale.setScalar(HS); head.add(hg);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.1, 28, 20), M.skin); skull.scale.set(0.92, 1.12, 1); skull.position.y = 0.11; hg.add(skull);
  const jaw = new THREE.Mesh(new THREE.SphereGeometry(0.075, 20, 14), M.skin); jaw.scale.set(1, 0.9, 1); jaw.position.set(0, 0.055, 0.02); hg.add(jaw);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.016, 0.04, 10), M.skin); nose.rotation.x = Math.PI / 2.4; nose.position.set(0, 0.1, 0.1); hg.add(nose);
  for (const sx of [-1, 1]) {
    const eyeW = new THREE.Mesh(new THREE.SphereGeometry(0.016, 12, 10), M.white); eyeW.position.set(sx * 0.036, 0.125, 0.083); eyeW.scale.z = 0.6; hg.add(eyeW);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.009, 10, 8), M.eye); eye.position.set(sx * 0.036, 0.125, 0.093); hg.add(eye);
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.006, 0.01), M.hair); brow.position.set(sx * 0.037, 0.148, 0.09); brow.rotation.z = sx * -0.12; hg.add(brow);
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.022, 10, 8), M.skin); ear.position.set(sx * 0.094, 0.11, 0); ear.scale.set(0.45, 1, 0.7); hg.add(ear);
  }
  const lip = new THREE.Mesh(new THREE.CapsuleGeometry(0.006, 0.03, 4, 8), M.lip); lip.rotation.z = Math.PI / 2; lip.position.set(0, 0.068, 0.088); hg.add(lip);
  // 머리카락
  if (b.hairStyle !== 'bald') {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.106, 28, 16, 0, Math.PI * 2, 0, Math.PI * (b.hairStyle === 'long' ? 0.62 : 0.5)), M.hair);
    cap.scale.set(0.95, 1.12, 1.04); cap.position.set(0, 0.118, -0.006); cap.rotation.x = -0.25; hg.add(cap);
    if (b.hairStyle === 'long') {
      const back = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.075, 0.2, 20, 1, true, Math.PI * 0.6, Math.PI * 0.8), M.hair);
      back.position.set(0, 0.03, -0.01); hg.add(back);
    }
    if (b.hairStyle === 'bun') { const bun = new THREE.Mesh(new THREE.SphereGeometry(0.04, 14, 10), M.hair); bun.position.set(0, 0.2, -0.07); hg.add(bun); }
  }
  tag(hg, 'head');

  // 팔
  for (const [side, sx] of [['l', 1], ['r', -1]]) {
    const sh = joint(side + 'Shoulder', chest, sx * 0.185 * W * S, 0.2, 0);
    const deltoid = new THREE.Mesh(new THREE.SphereGeometry(0.055 * W, 16, 12), M.shirt); deltoid.scale.set(1, 0.9, 0.95); sh.add(deltoid);
    const upper = limb(0.047 * W, 0.04 * W, 0.28 * AL, sleeve); sh.add(upper);
    if (b.sleeves !== 'long') { const sl = limb(0.054 * W, 0.05 * W, 0.11, M.shirt); sh.add(sl); }
    tag(sh, side + 'Shoulder');
    const el = joint(side + 'Elbow', sh, 0, -0.28 * AL, 0);
    tag(el.add(limb(0.039 * W, 0.03 * W, 0.25 * AL, b.sleeves === 'long' ? M.shirt : M.skin)), side + 'Elbow');
    const wr = joint(side + 'Wrist', el, 0, -0.25 * AL, 0);
    const hand = new THREE.Group();
    const palm = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.085, 0.028, 2, 2, 2), M.skin); palm.position.y = -0.045; hand.add(palm);
    for (let f = 0; f < 4; f++) { const fi = limb(0.009, 0.008, 0.06 - Math.abs(f - 1.5) * 0.008, M.skin, 8); fi.position.set(-0.027 + f * 0.018, -0.09, 0); hand.add(fi); }
    const th = limb(0.011, 0.009, 0.045, M.skin, 8); th.position.set(sx * 0.04, -0.035, 0.01); th.rotation.z = sx * 0.7; hand.add(th);
    hand.scale.x = sx; // 엄지 방향
    tag(wr.add(hand), side + 'Wrist');
  }
  // 다리
  for (const [side, sx] of [['l', 1], ['r', -1]]) {
    const hp = joint(side + 'Hip', pelvis, sx * 0.09 * W, -0.04, 0);
    tag(hp.add(limb(0.078 * W, 0.056 * W, thighLen, M.pants)), side + 'Hip');
    const kn = joint(side + 'Knee', hp, 0, -thighLen, 0);
    tag(kn.add(limb(0.055 * W, 0.04 * W, shinLen, M.pants)), side + 'Knee');
    const an = joint(side + 'Ankle', kn, 0, -shinLen, 0);
    const shoe = new THREE.Group();
    const sole = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.13, 6, 14), M.shoes); sole.rotation.x = Math.PI / 2; sole.scale.set(0.95, 1, 0.75); sole.position.set(0, -0.035, 0.05); shoe.add(sole);
    tag(an.add(shoe), side + 'Ankle');
  }

  root.userData.joints = J;
  root.userData.body = b;
  root.userData.hipY = hipY;
  applyPose(root, pose);
  return root;
}

// pose: { joint: [x,y,z] 또는 [x,y,z,s] }  s = 그 부위(와 그 아래) 크기 배율
export function applyPose(root, pose = {}) {
  const J = root.userData.joints;
  for (const [n, g] of Object.entries(J)) {
    const v = pose[n] || [0, 0, 0, 1];
    g.rotation.set((v[0] || 0) * D2R, (v[1] || 0) * D2R, (v[2] || 0) * D2R, 'XYZ');
    g.scale.setScalar(v[3] || 1);
  }
  J.pelvis.position.y = root.userData.hipY - (pose.__drop || 0);
}
export function readPose(root) {
  const out = {};
  for (const [n, g] of Object.entries(root.userData.joints)) {
    const r = [g.rotation.x / D2R, g.rotation.y / D2R, g.rotation.z / D2R].map((x) => Math.round(x * 10) / 10);
    const s = Math.round(g.scale.x * 100) / 100;
    if (r.some((x) => x) || s !== 1) out[n] = s !== 1 ? [...r, s] : r;
  }
  const drop = Math.round((root.userData.hipY - root.userData.joints.pelvis.position.y) * 1000) / 1000;
  if (drop) out.__drop = drop;
  return out;
}
export function presetPose(key) {
  const p = POSES[key];
  if (!p) return {};
  const out = JSON.parse(JSON.stringify(p.j));
  if (POSE_DROP[key]) out.__drop = POSE_DROP[key];
  return out;
}
