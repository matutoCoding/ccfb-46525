// 库房三维场景: 建筑外壳、货物堆垛、开门状态、蒸发器位置
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { WarehouseConfig } from '../types';

export interface RoomHandle {
  setDoorOpen: (open: boolean) => void;
  dispose: () => void;
  resize: () => void;
}

export function createRoomViewer(container: HTMLElement, wh: WarehouseConfig): RoomHandle {
  const width = container.clientWidth;
  const height = container.clientHeight;
  const scene = new THREE.Scene();
  scene.background = null;
  const camera = new THREE.PerspectiveCamera(50, width / height, 0.1, 300);
  camera.position.set(wh.length * 0.9, wh.height * 1.6, wh.width * 1.15);

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  renderer.setSize(width, height);
  container.append(renderer.domElement);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, wh.height * 0.35, 0);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.49;

  scene.add(new THREE.AmbientLight(0x9fc4e8, 0.85));
  const key = new THREE.DirectionalLight(0xffffff, 1.2);
  key.position.set(wh.length * 0.5, wh.height * 2, wh.width * 0.6);
  scene.add(key);
  const cold = new THREE.PointLight(0x66ccff, 0.7, 60);
  cold.position.set(0, wh.height - 1, 0);
  scene.add(cold);

  const root = new THREE.Group();
  scene.add(root);

  // 地面(冷库保温板, 蓝灰色)
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(wh.length, wh.width),
    new THREE.MeshStandardMaterial({ color: 0x334b5e, roughness: 0.9, metalness: 0.1 }),
  );
  floor.rotation.x = -Math.PI / 2;
  root.add(floor);
  const grid = new THREE.GridHelper(Math.max(wh.length, wh.width), 24, 0x3a5870, 0x24394b);
  grid.position.y = 0.02;
  root.add(grid);

  // 墙体(半透明保温板)
  const wallMat = new THREE.MeshStandardMaterial({
    color: 0x9fc3df,
    transparent: true,
    opacity: 0.16,
    side: THREE.DoubleSide,
    roughness: 0.4,
  });
  const wallEdge = new THREE.LineBasicMaterial({ color: 0x5f87a5, transparent: true, opacity: 0.7 });
  const addWall = (w: number, h: number, x: number, y: number, z: number, ry = 0) => {
    const g = new THREE.PlaneGeometry(w, h);
    const m = new THREE.Mesh(g, wallMat);
    m.position.set(x, y, z);
    m.rotation.y = ry;
    root.add(m);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(g), wallEdge);
    edges.position.copy(m.position);
    edges.rotation.copy(m.rotation);
    root.add(edges);
  };
  addWall(wh.length, wh.height, 0, wh.height / 2, -wh.width / 2);
  addWall(wh.length, wh.height, 0, wh.height / 2, wh.width / 2);
  addWall(wh.width, wh.height, -wh.length / 2, wh.height / 2, 0, Math.PI / 2);
  // 正面墙留门洞
  const doorW = 3;
  const doorH = 3.2;
  addWall(wh.width / 2 - doorW / 2, wh.height, wh.length / 2, wh.height / 2, -wh.width / 4 - doorW / 4, Math.PI / 2);
  addWall(wh.width / 2 - doorW / 2, wh.height, wh.length / 2, wh.height / 2, wh.width / 4 + doorW / 4, Math.PI / 2);
  addWall(wh.width, wh.height - doorH, wh.length / 2, doorH + (wh.height - doorH) / 2, 0, Math.PI / 2);

  // 门(可滑动)
  const doorMat = new THREE.MeshStandardMaterial({ color: 0xd98c3f, metalness: 0.4, roughness: 0.5 });
  const door = new THREE.Mesh(new THREE.BoxGeometry(0.12, doorH, doorW), doorMat);
  const doorClosed = new THREE.Vector3(wh.length / 2, doorH / 2, 0);
  door.position.copy(doorClosed);
  root.add(door);

  // 货物堆垛(托盘 + 纸箱), 按占用率确定数量
  const stackMat = new THREE.MeshStandardMaterial({ color: 0xb08d5f, roughness: 0.85 });
  const palletMat = new THREE.MeshStandardMaterial({ color: 0x6b4f2e, roughness: 0.9 });
  const aisle = 2.4;
  const usableW = wh.width - 6;
  const cols = Math.max(2, Math.floor(usableW / 2.6));
  const rows = Math.max(3, Math.floor(wh.length / 3.2) - 1);
  const stackCount = Math.round(rows * cols * wh.cargoOccupancy);
  const boxGeo = new THREE.BoxGeometry(1.9, 1.35, 1.9);
  const palletGeo = new THREE.BoxGeometry(2.0, 0.16, 2.0);
  let placed = 0;
  for (let r = 0; r < rows && placed < stackCount; r++) {
    for (let c = 0; c < cols && placed < stackCount; c++) {
      const x = -wh.length / 2 + 4 + r * 3.2;
      const z = -usableW / 2 + c * (usableW / (cols - 1 || 1));
      if (Math.abs(z) < aisle / 2) continue;
      const levels = 2 + (placed % 3);
      for (let l = 0; l < levels; l++) {
        const box = new THREE.Mesh(boxGeo, stackMat);
        box.position.set(x, 0.85 + l * 1.42, z);
        root.add(box);
      }
      const pallet = new THREE.Mesh(palletGeo, palletMat);
      pallet.position.set(x, 0.1, z);
      root.add(pallet);
      placed++;
    }
  }

  // 吊顶蒸发器(简化为白色箱体 + 蓝色出风口)
  const evMat = new THREE.MeshStandardMaterial({ color: 0xd7e2ec, metalness: 0.3, roughness: 0.5 });
  const ev = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.9, 1.6), evMat);
  ev.position.set(0, wh.height - 0.7, 0);
  root.add(ev);
  const outlet = new THREE.Mesh(
    new THREE.BoxGeometry(3.4, 0.08, 1.2),
    new THREE.MeshBasicMaterial({ color: 0x38bdf8 }),
  );
  outlet.position.set(0, wh.height - 1.18, 0);
  root.add(outlet);

  // 开门渗风暖气流粒子
  const N = 60;
  const infGeo = new THREE.BufferGeometry();
  const infPos = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    infPos[i * 3] = wh.length / 2 + Math.random() * 2;
    infPos[i * 3 + 1] = Math.random() * doorH;
    infPos[i * 3 + 2] = (Math.random() - 0.5) * doorW;
  }
  infGeo.setAttribute('position', new THREE.BufferAttribute(infPos, 3));
  const infMat = new THREE.PointsMaterial({
    color: 0xffb066,
    size: 0.18,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const infPts = new THREE.Points(infGeo, infMat);
  root.add(infPts);

  let doorOpen = false;
  const clock = new THREE.Clock();
  let raf = 0;
  function animate() {
    raf = requestAnimationFrame(animate);
    const dt = Math.min(0.05, clock.getDelta());
    controls.update();
    const targetX = doorOpen ? wh.length / 2 : doorClosed.x;
    const targetZ = doorOpen ? doorW * 0.72 : 0;
    door.position.x += (targetX - door.position.x) * 0.08;
    door.position.z += (targetZ - door.position.z) * 0.08;
    infMat.opacity += ((doorOpen ? 0.75 : 0) - infMat.opacity) * 0.1;
    if (doorOpen) {
      const arr = infGeo.attributes.position.array as Float32Array;
      for (let i = 0; i < N; i++) {
        arr[i * 3] -= dt * 1.4;
        if (arr[i * 3] < wh.length / 2 - 4) {
          arr[i * 3] = wh.length / 2 + Math.random() * 2;
          arr[i * 3 + 1] = Math.random() * doorH;
          arr[i * 3 + 2] = (Math.random() - 0.5) * doorW;
        }
      }
      infGeo.attributes.position.needsUpdate = true;
    }
    renderer.render(scene, camera);
  }
  animate();

  return {
    setDoorOpen(open) {
      doorOpen = open;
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
    },
  };
}
