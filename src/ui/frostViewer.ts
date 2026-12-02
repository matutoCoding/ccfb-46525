// three.js 三维场景: 蒸发器翅片霜层渲染 + 风流动画 + 除霜效果
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { EvaporatorConfig, SimSnapshot } from '../types';
import { GRID_COLS, GRID_ROWS } from '../sim/engine';
import { coilGeometry } from '../sim/physics';

const FROST_WHITE = new THREE.Color(0xf0f7ff);
const FROST_ICE = new THREE.Color(0x96c8eb);

export interface ViewerHandle {
  update: (snap: SimSnapshot, density: number) => void;
  setDefrostMode: (mode: SimSnapshot['mode'], type?: string) => void;
  dispose: () => void;
  resize: () => void;
}

export function createFrostViewer(container: HTMLElement, ev: EvaporatorConfig): ViewerHandle {
  const width = container.clientWidth;
  const height = container.clientHeight;

  const scene = new THREE.Scene();
  scene.background = null;
  const camera = new THREE.PerspectiveCamera(48, width / height, 0.05, 100);
  camera.position.set(3.2, 2.2, 4.4);

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  renderer.setSize(width, height);
  renderer.shadowMap.enabled = true;
  container.append(renderer.domElement);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 0.6, 0);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;

  // 灯光
  scene.add(new THREE.AmbientLight(0x88a0b8, 0.7));
  const key = new THREE.DirectionalLight(0xffffff, 1.4);
  key.position.set(4, 6, 5);
  key.castShadow = true;
  scene.add(key);
  const fill = new THREE.DirectionalLight(0x66aaff, 0.5);
  fill.position.set(-4, 2, -3);
  scene.add(fill);

  const root = new THREE.Group();
  scene.add(root);

  const geo = coilGeometry(ev, GRID_ROWS * GRID_COLS);
  const W = ev.coilWidthM;
  const H = ev.coilHeightM;
  const D = ev.coilDepthM;

  // ---------- 外壳/集水盘 ----------
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x5b7184, metalness: 0.7, roughness: 0.4 });
  const frame = new THREE.Mesh(new THREE.BoxGeometry(W + 0.16, H + 0.28, D + 0.16), frameMat);
  frame.position.y = 0.7;
  // 用线框避免遮挡内部
  const frameWire = new THREE.LineSegments(
    new THREE.EdgesGeometry(frame.geometry),
    new THREE.LineBasicMaterial({ color: 0x7d97ab, transparent: true, opacity: 0.55 }),
  );
  frameWire.position.copy(frame.position);
  root.add(frameWire);

  const pan = new THREE.Mesh(
    new THREE.BoxGeometry(W + 0.22, 0.04, D + 0.24),
    new THREE.MeshStandardMaterial({ color: 0x3b4e5e, metalness: 0.6, roughness: 0.5 }),
  );
  pan.position.y = 0.7 - H / 2 - 0.12;
  root.add(pan);

  // ---------- 翅片组 ----------
  const fp = ev.finSpacingMm / 1000;
  const finCount = Math.min(geo.finCount, 220); // 渲染抽样, 不影响仿真网格
  const finGeo = new THREE.BoxGeometry(fp * 0.32, H, D);
  const finMat = new THREE.MeshStandardMaterial({
    color: 0xb8c6d2,
    metalness: 0.85,
    roughness: 0.35,
  });
  const fins = new THREE.InstancedMesh(finGeo, finMat, finCount);
  const dummy = new THREE.Object3D();
  const finSpan = finCount * fp;
  for (let i = 0; i < finCount; i++) {
    dummy.position.set(-finSpan / 2 + i * fp, 0.7, 0);
    dummy.updateMatrix();
    fins.setMatrixAt(i, dummy.matrix);
  }
  root.add(fins);

  // ---------- 铜管 ----------
  const tubeMat = new THREE.MeshStandardMaterial({ color: 0xc97b45, metalness: 0.8, roughness: 0.3 });
  const tubeR = ev.tubeDiameterMm / 2000;
  for (let r = 0; r < ev.tubeRows; r++) {
    for (let t = 0; t < ev.tubesPerRow; t++) {
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(tubeR, tubeR, finSpan, 10), tubeMat);
      tube.rotation.z = Math.PI / 2;
      const ty = 0.7 - H / 2 + ((t + 1) * H) / (ev.tubesPerRow + 1);
      const tz = -D / 2 + ((r + 1) * D) / (ev.tubeRows + 1);
      tube.position.set(0, ty, tz);
      root.add(tube);
    }
  }

  // ---------- 风机 ----------
  const fanGroup = new THREE.Group();
  const fanMat = new THREE.MeshStandardMaterial({ color: 0x2c3e50, metalness: 0.5, roughness: 0.6 });
  const bladeMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, metalness: 0.3, roughness: 0.5 });
  const fanBlades: THREE.Mesh[] = [];
  const fanN = Math.min(ev.fanCount, 4);
  for (let f = 0; f < fanN; f++) {
    const fg = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.022, 10, 28), fanMat);
    fg.add(ring);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.05, 14), fanMat);
    hub.rotation.x = Math.PI / 2;
    fg.add(hub);
    const blades = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.06, 0.015), bladeMat);
    fg.add(blades);
    fanBlades.push(blades);
    fg.position.set(-((fanN - 1) * 0.55) / 1 + f * 0.55, 0.7 + H / 2 + 0.28, D / 2 + 0.12);
    fanGroup.add(fg);
  }
  root.add(fanGroup);

  // ---------- 霜层 InstancedMesh(8x10 网格, 每格一块可缩放的霜立方) ----------
  const cellW = W / GRID_COLS;
  const cellH = H / GRID_ROWS;
  const frostGeo = new THREE.BoxGeometry(1, 1, 1);
  const frostMat = new THREE.MeshPhysicalMaterial({
    color: FROST_WHITE,
    transparent: true,
    opacity: 0.85,
    roughness: 0.85,
    metalness: 0,
    transmission: 0.15,
    depthWrite: false,
  });
  const frostMesh = new THREE.InstancedMesh(frostGeo, frostMat, GRID_ROWS * GRID_COLS);
  frostMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const frostColor = new THREE.Color();
  for (let i = 0; i < GRID_ROWS * GRID_COLS; i++) {
    frostMesh.setColorAt(i, frostColor);
    dummy.scale.set(0.0001, 0.0001, 0.0001);
    dummy.position.set(0, -10, 0);
    dummy.updateMatrix();
    frostMesh.setMatrixAt(i, dummy.matrix);
  }
  root.add(frostMesh);

  // ---------- 气流粒子 ----------
  const P_N = 140;
  const pGeo = new THREE.BufferGeometry();
  const pPos = new Float32Array(P_N * 3);
  const pSpeed = new Float32Array(P_N);
  for (let i = 0; i < P_N; i++) {
    pPos[i * 3] = (Math.random() - 0.5) * W;
    pPos[i * 3 + 1] = 0.7 + (Math.random() - 0.5) * H;
    pPos[i * 3 + 2] = D / 2 + 0.2 + Math.random() * 1.4;
    pSpeed[i] = 0.4 + Math.random() * 0.5;
  }
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  const pMat = new THREE.PointsMaterial({
    color: 0x7dd3fc,
    size: 0.035,
    transparent: true,
    opacity: 0.75,
    depthWrite: false,
  });
  const particles = new THREE.Points(pGeo, pMat);
  root.add(particles);

  // ---------- 除霜效果 ----------
  // 电热: 红色辉光环; 热气: 橙色蒸汽粒子; 水冲: 蓝色水滴
  const heatRing = new THREE.Mesh(
    new THREE.TorusGeometry(Math.max(W, H) * 0.42, 0.015, 8, 60),
    new THREE.MeshBasicMaterial({ color: 0xff5a4d, transparent: true, opacity: 0 }),
  );
  heatRing.position.set(0, 0.7, D / 2 + 0.05);
  root.add(heatRing);

  const D_N = 90;
  const dGeo = new THREE.BufferGeometry();
  const dPos = new Float32Array(D_N * 3);
  const dVel = new Float32Array(D_N);
  for (let i = 0; i < D_N; i++) {
    dPos[i * 3] = (Math.random() - 0.5) * W;
    dPos[i * 3 + 1] = 0.7 + (Math.random() - 0.5) * H;
    dPos[i * 3 + 2] = (Math.random() - 0.5) * D;
    dVel[i] = 0.5 + Math.random();
  }
  dGeo.setAttribute('position', new THREE.BufferAttribute(dPos, 3));
  const dMat = new THREE.PointsMaterial({
    color: 0xffa05a,
    size: 0.05,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const defrostPts = new THREE.Points(dGeo, dMat);
  root.add(defrostPts);

  // 地面网格
  const grid = new THREE.GridHelper(8, 16, 0x2a4256, 0x1c2e3d);
  grid.position.y = 0.05;
  root.add(grid);

  // ---------- 状态 ----------
  let airflow = 1;
  let mode: SimSnapshot['mode'] = 'cooling';
  let defrostType = 'electric';

  function updateFrost(snap: SimSnapshot, density: number) {
    const vals = snap.grid.length ? snap.grid : new Array(GRID_ROWS * GRID_COLS).fill(snap.frostMm);
    // 密度 -> 颜色(白->冰蓝)与透明度(密实更透明)
    const t = Math.min(1, Math.max(0, (density - 140) / 420));
    frostColor.copy(FROST_WHITE).lerp(FROST_ICE, t);
    frostMat.opacity = 0.92 - t * 0.35;
    frostMat.color.copy(frostColor);
    frostMat.transmission = 0.1 + t * 0.35;
    frostMat.needsUpdate = true;

    for (let i = 0; i < GRID_ROWS * GRID_COLS; i++) {
      const row = Math.floor(i / GRID_COLS);
      const col = i % GRID_COLS;
      const mm = vals[i] ?? 0;
      if (mm <= 0.005) {
        // 无霜: 缩到极小并移出视野
        dummy.scale.set(0.0001, 0.0001, 0.0001);
        dummy.position.set(0, -10, 0);
        dummy.updateMatrix();
        frostMesh.setMatrixAt(i, dummy.matrix);
        frostMesh.setColorAt(i, frostColor);
        continue;
      }
      // 视觉厚度夸张系数(真实霜厚毫米级, 直接按比例肉眼难辨), 深度方向沿盘管表面向外生长
      const visualDepth = (mm / 1000) * 18;
      dummy.scale.set(cellW * 0.82, cellH * 0.8, visualDepth);
      dummy.position.set(
        -W / 2 + cellW * (col + 0.5),
        0.7 - H / 2 + cellH * (GRID_ROWS - row - 0.5),
        D / 2 + visualDepth / 2,
      );
      dummy.updateMatrix();
      frostMesh.setMatrixAt(i, dummy.matrix);
      // 迎风侧更亮
      const shade = 0.85 + 0.15 * (1 - row / GRID_ROWS);
      const c = frostColor.clone().multiplyScalar(shade);
      frostMesh.setColorAt(i, c);
    }
    frostMesh.instanceMatrix.needsUpdate = true;
    if (frostMesh.instanceColor) frostMesh.instanceColor.needsUpdate = true;
  }

  const clock = new THREE.Clock();
  let raf = 0;
  function animate() {
    raf = requestAnimationFrame(animate);
    const dt = Math.min(0.05, clock.getDelta());
    controls.update();

    // 风机转速跟随风量
    const spin = mode === 'cooling' ? 9 * airflow : mode === 'drain' ? 2 : 0;
    for (const b of fanBlades) b.rotation.z += spin * dt;

    // 气流粒子
    pMat.opacity = mode === 'cooling' ? 0.75 * airflow + 0.1 : 0.08;
    const arr = pGeo.attributes.position.array as Float32Array;
    for (let i = 0; i < P_N; i++) {
      arr[i * 3 + 2] -= pSpeed[i] * airflow * dt * 1.6;
      if (arr[i * 3 + 2] < -D / 2 - 0.3) {
        arr[i * 3 + 2] = D / 2 + 1.2;
        arr[i * 3] = (Math.random() - 0.5) * W;
        arr[i * 3 + 1] = 0.7 + (Math.random() - 0.5) * H;
      }
    }
    pGeo.attributes.position.needsUpdate = true;

    // 除霜粒子
    const dOn = mode === 'defrost';
    dMat.opacity += ((dOn ? (defrostType === 'water' ? 0.85 : 0.7) : 0) - dMat.opacity) * 0.1;
    dMat.color.set(defrostType === 'water' ? 0x6cc4ff : defrostType === 'hotgas' ? 0xff8c3a : 0xffd0a0);
    dMat.size = defrostType === 'water' ? 0.06 : 0.045;
    const dArr = dGeo.attributes.position.array as Float32Array;
    for (let i = 0; i < D_N; i++) {
      if (!dOn) continue;
      if (defrostType === 'water') {
        dArr[i * 3 + 1] -= dVel[i] * dt * 0.9;
        if (dArr[i * 3 + 1] < 0.7 - H / 2) {
          dArr[i * 3 + 1] = 0.7 + H / 2;
          dArr[i * 3] = (Math.random() - 0.5) * W;
        }
      } else {
        dArr[i * 3 + 1] += dVel[i] * dt * 0.6;
        dArr[i * 3 + 2] += Math.sin(clock.elapsedTime * 3 + i) * dt * 0.12;
        if (dArr[i * 3 + 1] > 0.7 + H / 2 + 0.3) {
          dArr[i * 3 + 1] = 0.7 - H / 2;
          dArr[i * 3] = (Math.random() - 0.5) * W;
        }
      }
    }
    dGeo.attributes.position.needsUpdate = true;

    // 电热辉光
    const ringTarget = dOn && defrostType === 'electric' ? 0.8 : 0;
    heatRing.material.opacity += (ringTarget - heatRing.material.opacity) * 0.12;
    heatRing.scale.setScalar(1 + Math.sin(clock.elapsedTime * 6) * 0.04);

    renderer.render(scene, camera);
  }
  animate();

  return {
    update(snap, density) {
      airflow = snap.airflowRatio;
      updateFrost(snap, density);
    },
    setDefrostMode(m, type) {
      mode = m;
      if (type) defrostType = type;
    },
    resize() {
      const w = container.clientWidth;
      const hgt = container.clientHeight;
      camera.aspect = w / hgt;
      camera.updateProjectionMatrix();
      renderer.setSize(w, hgt);
    },
    dispose() {
      cancelAnimationFrame(raf);
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.Points) {
          o.geometry.dispose();
          const m = o.material;
          if (Array.isArray(m)) m.forEach((x) => x.dispose());
          else m.dispose();
        }
      });
    },
  };
}
