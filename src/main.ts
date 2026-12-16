import * as THREE from 'three';
import './style.css';

// ---------- Settings ----------
const START_COINS = 100;
const RIDE_COST = 10;
const WALK_SPEED = 6.5;
const CAROUSEL_RADIUS = 5;
const SEAT_COUNT = 6;
const SEAT_RING_RADIUS = 3.6;
const SIT_DISTANCE = 8;
const BOUND = 45;
const STORAGE_KEY = 'park_coins';

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

// ---------- DOM ----------
const coinsEl = document.querySelector<HTMLElement>('#coins-value')!;
const btnSit = document.querySelector<HTMLButtonElement>('#btn-sit')!;
const btnStand = document.querySelector<HTMLButtonElement>('#btn-stand')!;
const toastEl = document.querySelector<HTMLElement>('#toast')!;
const joystickEl = document.querySelector<HTMLElement>('#joystick')!;
const knobEl = document.querySelector<HTMLElement>('#joystick-knob')!;

// ---------- Coins ----------
function loadCoins(): number {
  const raw = localStorage.getItem(STORAGE_KEY);
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : START_COINS;
}

let coins = loadCoins();
coinsEl.textContent = String(coins);

function setCoins(value: number) {
  coins = value;
  localStorage.setItem(STORAGE_KEY, String(coins));
  coinsEl.textContent = String(coins);
  updateUI();
}

let toastTimer = 0;
function showToast(text: string) {
  toastEl.textContent = text;
  toastEl.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.remove('show'), 2200);
}

// ---------- Renderer, scene, camera ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);
const canvas = renderer.domElement;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x8fd3f4);
scene.fog = new THREE.Fog(0x8fd3f4, 70, 170);

const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 300);

const hemi = new THREE.HemisphereLight(0xdff3ff, 0x4f7a3a, 1.1);
scene.add(hemi);

const sun = new THREE.DirectionalLight(0xfff2d6, 2.2);
sun.position.set(35, 55, 25);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -55;
sun.shadow.camera.right = 55;
sun.shadow.camera.top = 55;
sun.shadow.camera.bottom = -55;
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 140;
sun.shadow.bias = -0.0005;
scene.add(sun);

// ---------- Materials ----------
const MAT = {
  grass: new THREE.MeshStandardMaterial({ color: 0x5aa04a, roughness: 1 }),
  path: new THREE.MeshStandardMaterial({ color: 0xc9bfa8, roughness: 1 }),
  wood: new THREE.MeshStandardMaterial({ color: 0x8a5a33, roughness: 0.9 }),
  trunk: new THREE.MeshStandardMaterial({ color: 0x7a5230, roughness: 1 }),
  leaf: new THREE.MeshStandardMaterial({ color: 0x2e8b3d, roughness: 1 }),
  fence: new THREE.MeshStandardMaterial({ color: 0xe8e2d4, roughness: 0.9 }),
  cloud: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 }),
  gold: new THREE.MeshStandardMaterial({ color: 0xf5b400, roughness: 0.4, metalness: 0.3 }),
};

// ---------- Text and signs ----------
function makeSignTexture(text: string, bg = '#fff4d6', fg = '#3b2a1a'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1024, 256);
  ctx.strokeStyle = '#8a5a33';
  ctx.lineWidth = 16;
  ctx.strokeRect(8, 8, 1008, 240);
  ctx.fillStyle = fg;
  let size = 110;
  ctx.font = `bold ${size}px Arial, sans-serif`;
  while (ctx.measureText(text).width > 900 && size > 36) {
    size -= 6;
    ctx.font = `bold ${size}px Arial, sans-serif`;
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 512, 132);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeSignBoard(text: string, width = 7, height = 1.75): THREE.Group {
  const g = new THREE.Group();
  const board = new THREE.Mesh(new THREE.BoxGeometry(width + 0.3, height + 0.3, 0.15), MAT.wood);
  board.castShadow = true;
  g.add(board);
  const mat = new THREE.MeshBasicMaterial({ map: makeSignTexture(text) });
  const front = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
  front.position.z = 0.081;
  g.add(front);
  const back = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
  back.position.z = -0.081;
  back.rotation.y = Math.PI;
  g.add(back);
  return g;
}

// ---------- Ground and paths ----------
const ground = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), MAT.grass);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

function addPath(w: number, d: number, x: number, z: number) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.04, d), MAT.path);
  m.position.set(x, 0.02, z);
  m.receiveShadow = true;
  scene.add(m);
}
addPath(4, 94, 0, 0);
addPath(94, 4, 0, 0);

const ring = new THREE.Mesh(new THREE.RingGeometry(6.2, 9, 48), MAT.path);
ring.rotation.x = -Math.PI / 2;
ring.position.y = 0.025;
ring.receiveShadow = true;
scene.add(ring);

// ---------- Trees ----------
function addTree(x: number, z: number, scale = 1) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.scale.setScalar(scale);
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.4, 1.8, 8), MAT.trunk);
  trunk.position.y = 0.9;
  trunk.castShadow = true;
  const crown = new THREE.Mesh(new THREE.ConeGeometry(1.5, 3.2, 10), MAT.leaf);
  crown.position.y = 3.1;
  crown.castShadow = true;
  g.add(trunk, crown);
  scene.add(g);
}

[
  [-10, 14, 1],
  [10, 14, 1],
  [-16, 8, 1.1],
  [16, 8, 1.1],
  [-9, -8, 1],
  [9, -8, 1],
  [-27, 2, 1.2],
  [27, 2, 1.2],
  [-10, -25, 1],
  [10, -25, 1],
  [-32, 24, 1.2],
  [32, 24, 1.2],
  [-14, 32, 1],
  [14, 32, 1],
  [-36, -30, 1.3],
  [36, -30, 1.3],
  [0, -35, 1.1],
].forEach(([x, z, s]) => addTree(x, z, s));

// ---------- Clouds ----------
function addCloud(x: number, y: number, z: number) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  const parts: [number, number, number, number][] = [
    [0, 0, 0, 3.2],
    [3, -0.4, 0.3, 2.4],
    [-3, -0.5, -0.2, 2.2],
    [1.4, 0.9, -0.4, 2],
  ];
  for (const [px, py, pz, r] of parts) {
    const s = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), MAT.cloud);
    s.position.set(px, py, pz);
    g.add(s);
  }
  scene.add(g);
}
addCloud(-30, 30, -30);
addCloud(25, 34, -45);
addCloud(45, 28, 10);
addCloud(-45, 33, 20);
addCloud(5, 38, 45);

// ---------- Fence ----------
function addFenceSegment(x1: number, z1: number, x2: number, z2: number) {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const len = Math.hypot(dx, dz);
  const angle = Math.atan2(dx, dz);
  const mx = (x1 + x2) / 2;
  const mz = (z1 + z2) / 2;
  for (const y of [0.5, 0.95]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, len), MAT.fence);
    rail.position.set(mx, y, mz);
    rail.rotation.y = angle;
    scene.add(rail);
  }
  const count = Math.max(1, Math.round(len / 3));
  for (let i = 0; i <= count; i++) {
    const t = i / count;
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.15, 0.22), MAT.fence);
    post.position.set(x1 + dx * t, 0.575, z1 + dz * t);
    scene.add(post);
  }
}
addFenceSegment(-47, -47, 47, -47);
addFenceSegment(-47, -47, -47, 47);
addFenceSegment(47, -47, 47, 47);
addFenceSegment(-47, 47, -5, 47);
addFenceSegment(5, 47, 47, 47);

// ---------- Entrance arch ----------
{
  const arch = new THREE.Group();
  arch.position.set(0, 0, 47);
  for (const sx of [-5, 5]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(1.4, 6, 1.4), MAT.fence);
    pillar.position.set(sx, 3, 0);
    pillar.castShadow = true;
    pillar.receiveShadow = true;
    arch.add(pillar);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(13, 1.5, 1.6), MAT.wood);
  beam.position.set(0, 6.75, 0);
  beam.castShadow = true;
  arch.add(beam);
  const signMat = new THREE.MeshBasicMaterial({ map: makeSignTexture('ПАРК АТТРАКЦИОНОВ') });
  const frontSign = new THREE.Mesh(new THREE.PlaneGeometry(10.5, 1.25), signMat);
  frontSign.position.set(0, 6.75, 0.81);
  arch.add(frontSign);
  const backSign = new THREE.Mesh(new THREE.PlaneGeometry(10.5, 1.25), signMat);
  backSign.position.set(0, 6.75, -0.81);
  backSign.rotation.y = Math.PI;
  arch.add(backSign);
  scene.add(arch);
}

// ---------- Future attraction stubs ----------
function addStub(x: number, z: number, title: string, color: number) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  const pad = new THREE.Mesh(
    new THREE.CylinderGeometry(3.8, 3.8, 0.3, 24),
    new THREE.MeshStandardMaterial({ color, roughness: 0.9 }),
  );
  pad.position.y = 0.15;
  pad.castShadow = true;
  pad.receiveShadow = true;
  g.add(pad);
  for (const sx of [-3.4, 3.4]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.25, 4.2, 0.25), MAT.wood);
    post.position.set(sx, 2.1, 0);
    post.castShadow = true;
    g.add(post);
  }
  const sign = makeSignBoard(title, 7, 1.75);
  sign.position.set(0, 3.6, 0);
  g.add(sign);
  scene.add(g);
}
addStub(-20, -14, 'Колесо обозрения', 0x7fb3d5);
addStub(20, -14, 'Американские горки', 0xd9887f);

// ---------- Carousel ----------
const carousel = new THREE.Group();
scene.add(carousel);

const platform = new THREE.Mesh(
  new THREE.CylinderGeometry(CAROUSEL_RADIUS, CAROUSEL_RADIUS, 0.5, 32),
  new THREE.MeshStandardMaterial({ color: 0xf1c27d, roughness: 0.8 }),
);
platform.position.y = 0.25;
platform.castShadow = true;
platform.receiveShadow = true;
carousel.add(platform);

const pole = new THREE.Mesh(
  new THREE.CylinderGeometry(0.35, 0.35, 4.6, 12),
  new THREE.MeshStandardMaterial({ color: 0xc0392b, roughness: 0.7 }),
);
pole.position.y = 2.8;
pole.castShadow = true;
carousel.add(pole);

const roof = new THREE.Mesh(
  new THREE.ConeGeometry(6, 2.4, 32),
  new THREE.MeshStandardMaterial({ color: 0xd64541, roughness: 0.8 }),
);
roof.position.y = 6.4;
roof.castShadow = true;
carousel.add(roof);

const finial = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 10), MAT.gold);
finial.position.y = 7.7;
carousel.add(finial);

type Seat = { group: THREE.Group; occupied: boolean };
const seats: Seat[] = [];
const seatMat = new THREE.MeshStandardMaterial({ color: 0x3b82f6, roughness: 0.6 });
const seatBaseMat = new THREE.MeshStandardMaterial({ color: 0x555555, roughness: 0.7 });

for (let i = 0; i < SEAT_COUNT; i++) {
  const a = (i / SEAT_COUNT) * Math.PI * 2;
  const sg = new THREE.Group();
  sg.position.set(Math.sin(a) * SEAT_RING_RADIUS, 0.5, Math.cos(a) * SEAT_RING_RADIUS);
  sg.rotation.y = a;

  const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.7, 8), seatBaseMat);
  pedestal.position.y = 0.35;

  const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.15, 0.9), seatMat);
  cushion.position.y = 0.775;

  const back = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.9, 0.12), seatMat);
  back.position.set(0, 1.28, -0.4);

  for (const m of [pedestal, cushion, back]) {
    m.castShadow = true;
    sg.add(m);
  }
  carousel.add(sg);
  seats.push({ group: sg, occupied: false });
}

// ---------- Player ----------
const player = new THREE.Group();
const playerModel = new THREE.Group();
const body = new THREE.Mesh(
  new THREE.CapsuleGeometry(0.32, 0.7, 6, 12),
  new THREE.MeshStandardMaterial({ color: 0xff8c42, roughness: 0.7 }),
);
body.position.y = 0.67;
const head = new THREE.Mesh(
  new THREE.SphereGeometry(0.28, 16, 12),
  new THREE.MeshStandardMaterial({ color: 0xffd7a8, roughness: 0.8 }),
);
head.position.y = 1.62;
body.castShadow = true;
head.castShadow = true;
playerModel.add(body, head);
player.add(playerModel);
player.position.set(0, 0, 38);
scene.add(player);

// ---------- Ride state ----------
let sitting = false;
let currentSeat: Seat | null = null;

function nearCarousel(): boolean {
  const wp = new THREE.Vector3();
  player.getWorldPosition(wp);
  return Math.hypot(wp.x, wp.z) <= SIT_DISTANCE;
}

function trySit() {
  if (sitting || !nearCarousel()) return;
  if (coins < RIDE_COST) {
    showToast(`Нужно ${RIDE_COST} монет. Не хватает ${RIDE_COST - coins}.`);
    return;
  }
  const seat = seats.find((s) => !s.occupied);
  if (!seat) {
    showToast('Все места заняты.');
    return;
  }
  setCoins(coins - RIDE_COST);
  sitting = true;
  currentSeat = seat;
  seat.occupied = true;
  carousel.add(player);
  player.position.set(seat.group.position.x, seat.group.position.y + 0.8, seat.group.position.z);
  player.rotation.y = seat.group.rotation.y;
  playerModel.position.y = 0;
  showToast(`Поездка на карусели: −${RIDE_COST} монет`);
  updateUI();
}

function standUp() {
  if (!sitting || !currentSeat) return;
  const wp = new THREE.Vector3();
  player.getWorldPosition(wp);
  carousel.remove(player);
  scene.add(player);
  let dx = wp.x;
  let dz = wp.z;
  const len = Math.hypot(dx, dz) || 1;
  dx /= len;
  dz /= len;
  const r = CAROUSEL_RADIUS + 2.4;
  player.position.set(dx * r, 0, dz * r);
  player.rotation.y = Math.atan2(-dx, -dz);
  currentSeat.occupied = false;
  currentSeat = null;
  sitting = false;
  updateUI();
}

// ---------- UI ----------
let lastUiKey = '';

function updateUI() {
  const near = !sitting && nearCarousel();
  const key = `${near}|${sitting}|${coins < RIDE_COST}`;
  if (key === lastUiKey) return;
  lastUiKey = key;
  btnSit.style.display = near ? 'flex' : 'none';
  btnSit.disabled = coins < RIDE_COST;
  btnSit.textContent = coins < RIDE_COST ? `Сесть — ${RIDE_COST} монет (мало монет)` : `Сесть — ${RIDE_COST} монет`;
  btnStand.style.display = sitting ? 'flex' : 'none';
}

btnSit.addEventListener('click', () => trySit());
btnStand.addEventListener('click', () => standUp());

// ---------- Keyboard ----------
const keys = new Set<string>();

window.addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  keys.add(e.code);
  if (e.code === 'KeyE' && !e.repeat) {
    if (sitting) standUp();
    else trySit();
  }
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());

// ---------- Virtual joystick ----------
const joy = { x: 0, y: 0, active: false, pointerId: -1 };
const JOY_RADIUS = 46;

function setJoyFromEvent(e: PointerEvent) {
  const rect = joystickEl.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  let dx = e.clientX - cx;
  let dy = e.clientY - cy;
  const len = Math.hypot(dx, dy);
  if (len > JOY_RADIUS) {
    dx = (dx / len) * JOY_RADIUS;
    dy = (dy / len) * JOY_RADIUS;
  }
  knobEl.style.transform = `translate(${dx}px, ${dy}px)`;
  joy.x = dx / JOY_RADIUS;
  joy.y = -dy / JOY_RADIUS;
}

joystickEl.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  joy.active = true;
  joy.pointerId = e.pointerId;
  joystickEl.setPointerCapture(e.pointerId);
  setJoyFromEvent(e);
});
joystickEl.addEventListener('pointermove', (e) => {
  if (joy.active && e.pointerId === joy.pointerId) setJoyFromEvent(e);
});
function endJoy(e: PointerEvent) {
  if (e.pointerId !== joy.pointerId) return;
  joy.active = false;
  joy.x = 0;
  joy.y = 0;
  joy.pointerId = -1;
  knobEl.style.transform = 'translate(0px, 0px)';
}
joystickEl.addEventListener('pointerup', endJoy);
joystickEl.addEventListener('pointercancel', endJoy);

// ---------- Camera controls ----------
let camYaw = 0;
let camPitch = 0.32;
const PITCH_MIN = 0.05;
const PITCH_MAX = 1.2;
let pointerLocked = false;

canvas.addEventListener('click', () => {
  if (!pointerLocked && canvas.requestPointerLock) {
    const res = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
    if (res && typeof res.catch === 'function') res.catch(() => {});
  }
});
document.addEventListener('pointerlockchange', () => {
  pointerLocked = document.pointerLockElement === canvas;
});
document.addEventListener('mousemove', (e) => {
  if (!pointerLocked) return;
  camYaw -= e.movementX * 0.0025;
  camPitch = clamp(camPitch + e.movementY * 0.0025, PITCH_MIN, PITCH_MAX);
});

// Swipe camera on touch screens
let camTouchId = -1;
let lastTouchX = 0;
let lastTouchY = 0;
canvas.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch' && camTouchId === -1) {
    camTouchId = e.pointerId;
    lastTouchX = e.clientX;
    lastTouchY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  }
});
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerId !== camTouchId) return;
  const dx = e.clientX - lastTouchX;
  const dy = e.clientY - lastTouchY;
  lastTouchX = e.clientX;
  lastTouchY = e.clientY;
  camYaw -= dx * 0.005;
  camPitch = clamp(camPitch + dy * 0.005, PITCH_MIN, PITCH_MAX);
});
function endCamTouch(e: PointerEvent) {
  if (e.pointerId === camTouchId) camTouchId = -1;
}
canvas.addEventListener('pointerup', endCamTouch);
canvas.addEventListener('pointercancel', endCamTouch);

// ---------- Initial camera position ----------
const CAM_DIST = 8;
camera.position.set(
  Math.sin(camYaw) * Math.cos(camPitch) * CAM_DIST,
  1.5 + Math.sin(camPitch) * CAM_DIST,
  player.position.z + Math.cos(camYaw) * Math.cos(camPitch) * CAM_DIST,
);

// ---------- Resize ----------
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ---------- Game loop ----------
const timer = new THREE.Timer();
const camTarget = new THREE.Vector3();
const camDesired = new THREE.Vector3();

function animate() {
  timer.update();
  const dt = Math.min(timer.getDelta(), 0.05);
  const t = timer.getElapsed();

  carousel.rotation.y += 0.35 * dt;

  if (!sitting) {
    let ix = 0;
    let iz = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) iz += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) iz -= 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) ix -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) ix += 1;
    ix += joy.x;
    iz += joy.y;

    const len = Math.hypot(ix, iz);
    if (len > 0.05) {
      const mag = Math.min(len, 1);
      const nx = ix / len;
      const nz = iz / len;
      const fx = -Math.sin(camYaw);
      const fz = -Math.cos(camYaw);
      const rx = Math.cos(camYaw);
      const rz = -Math.sin(camYaw);
      const mx = fx * nz + rx * nx;
      const mz = fz * nz + rz * nx;

      player.position.x = clamp(player.position.x + mx * WALK_SPEED * mag * dt, -BOUND, BOUND);
      player.position.z = clamp(player.position.z + mz * WALK_SPEED * mag * dt, -BOUND, BOUND);
      player.rotation.y = Math.atan2(mx, mz);
      playerModel.position.y = Math.abs(Math.sin(t * 10)) * 0.07;
    } else {
      playerModel.position.y = 0;
    }
  }

  player.getWorldPosition(camTarget);
  camTarget.y += 1.5;
  camDesired.set(
    camTarget.x + Math.sin(camYaw) * Math.cos(camPitch) * CAM_DIST,
    camTarget.y + Math.sin(camPitch) * CAM_DIST,
    camTarget.z + Math.cos(camYaw) * Math.cos(camPitch) * CAM_DIST,
  );
  if (camDesired.y < 0.8) camDesired.y = 0.8;
  camera.position.lerp(camDesired, 1 - Math.exp(-10 * dt));
  camera.lookAt(camTarget);

  updateUI();
  renderer.render(scene, camera);
  requestAnimationFrame(animate);
}

updateUI();
animate();
