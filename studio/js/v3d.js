// 영상 탭 3D 레이어 (애프터 이펙트식): 클립을 3D 공간의 판으로 놓고 3D 카메라·조명으로 그린다 (three.js, 인터넷 없음)
// 좌표: 화면 가운데 = (0,0,0), 오른쪽 +x, 아래 +y(화면 기준), z 가 클수록 멀어짐. 기본 카메라에서 z=0 판은 2D와 똑같은 크기로 보인다.
import * as THREE from 'three';

export const FOV = 40; // 세로 화각(도)
const D2R = Math.PI / 180;

export class Comp3D {
  constructor() { this.r = null; this.pool = []; }
  init() {
    if (this.r) return true;
    try {
      this.canvas = document.createElement('canvas');
      this.r = new THREE.WebGLRenderer({ canvas: this.canvas, alpha: true, antialias: true, preserveDrawingBuffer: true, premultipliedAlpha: true });
    } catch { this.r = null; return false; }
    this.r.outputColorSpace = THREE.SRGBColorSpace;
    this.r.setClearColor(0x000000, 0);
    this.scene = new THREE.Scene();
    this.cam = new THREE.PerspectiveCamera(FOV, 16 / 9, 1, 100000);
    this.amb = new THREE.AmbientLight(0xffffff, 1);
    this.scene.add(this.amb);
    this.lights = [];
    return true;
  }
  plane(i, lit) {
    let p = this.pool[i];
    if (!p) {
      const cv = document.createElement('canvas');
      const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
      const basic = new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, depthWrite: false });
      const lambert = new THREE.MeshLambertMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, depthWrite: false });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), basic);
      p = this.pool[i] = { cv, tex, basic, lambert, mesh };
    }
    p.mesh.material = lit ? p.lambert : p.basic;
    return p;
  }
  /** 이 레이어 번호의 그림판(캔버스) — 여기에 2D 로 그린 뒤 render 에 넘긴다 */
  layerCanvas(i, w, h) {
    const p = this.plane(i, false);
    if (p.cv.width !== w || p.cv.height !== h) { p.cv.width = w; p.cv.height = h; p.tex.dispose(); }
    return p.cv;
  }
  /** 카메라 자리 계산 (시험에서도 씀) */
  static camPose(w, h, cam) {
    const c = { x: 0, y: 0, z: 0, rx: 0, ry: 0, r: 0, s: 1, ...(cam || {}) };
    const D = (h / 2) / Math.tan((FOV * D2R) / 2);
    const dist = Math.max(10, D - c.z);
    const target = new THREE.Vector3(c.x, -c.y, 0);
    const off = new THREE.Vector3(0, 0, dist).applyEuler(new THREE.Euler(-c.rx * D2R, c.ry * D2R, 0, 'YXZ'));
    const fov = 2 * Math.atan(Math.tan((FOV * D2R) / 2) / Math.max(0.05, c.s)) / D2R;
    return { pos: target.clone().add(off), target, fov, roll: -c.r * D2R };
  }
  /**
   * layers: [{ i, x, y, z, rx, ry, r, s, o }] (i = layerCanvas 번호, 아래→위 순서)
   * cam: 카메라 클립 값 또는 null, lights: [{ x, y, z, color, intensity }], ambient: 0~1 (조명 있을 때만)
   */
  render(w, h, layers, cam, lights = [], ambient = 0.3) {
    if (!this.init()) return null;
    if (this.canvas.width !== w || this.canvas.height !== h) this.r.setSize(w, h, false);
    const pose = Comp3D.camPose(w, h, cam);
    this.cam.aspect = w / h; this.cam.fov = pose.fov; this.cam.near = 1; this.cam.far = 100000;
    this.cam.position.copy(pose.pos); this.cam.up.set(0, 1, 0); this.cam.lookAt(pose.target);
    this.cam.rotateZ(pose.roll);
    this.cam.updateProjectionMatrix();
    const lit = lights.length > 0;
    this.amb.intensity = lit ? ambient : 1;
    while (this.lights.length > lights.length) this.scene.remove(this.lights.pop());
    lights.forEach((L, k) => {
      let pl = this.lights[k];
      if (!pl) { pl = new THREE.PointLight(0xffffff, 1, 0, 0); this.scene.add(pl); this.lights.push(pl); }
      pl.color.set(L.color); pl.intensity = L.intensity * Math.PI; pl.position.set(L.x, -L.y, -L.z);
    });
    for (const p of this.pool) if (p) this.scene.remove(p.mesh);
    // 먼 것부터 그린다(같은 거리면 아래 트랙 먼저 = 애프터 이펙트와 같음)
    const camPos = pose.pos;
    const sorted = layers.map((L, k) => ({ L, k, d: camPos.distanceTo(new THREE.Vector3(L.x, -L.y, -L.z)) }))
      .sort((a, b) => (Math.abs(a.d - b.d) > 0.5 ? b.d - a.d : a.k - b.k));
    sorted.forEach(({ L }, order) => {
      const p = this.plane(L.i, lit);
      p.tex.needsUpdate = true;
      const m = p.mesh;
      m.material.opacity = L.o;
      m.scale.set(w * L.s, h * L.s, 1);
      m.position.set(L.x, -L.y, -L.z);
      m.rotation.set(-L.rx * D2R, L.ry * D2R, -L.r * D2R, 'YXZ');
      m.renderOrder = order;
      this.scene.add(m);
    });
    this.r.render(this.scene, this.cam);
    return this.canvas;
  }
}
