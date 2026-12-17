import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import type { World, RigidBody, Collider, ColliderDesc, KinematicCharacterController } from '@dimforge/rapier3d-compat';
import './style.css';
import { sound } from './audio';
import { Multiplayer, makeEmoteSprite, disposeSprite } from './multiplayer';
import {
  onlineEnabled,
  onlineLoadAttractions,
  onlineLogin,
  onlineClaimBonus,
  onlineRideStart,
  onlineRideFinish,
  onlineErrorText,
  type OnlineAttraction,
  type OnlinePlayer,
} from './online';
import parkConfig from '../config/park.json';

// ---------- Settings ----------
type RideId = 'carousel' | 'wheel' | 'coaster' | 'haunted' | 'shooting';
interface RideConfig {
  name: string;
  price: number;
  maxReward?: number;
  maxScore?: number;
  maxCaught?: number;
}
interface ParkConfig {
  startCoins: number;
  dailyBonus: number;
  rides: Record<RideId, RideConfig>;
}
const CONFIG = parkConfig as ParkConfig;

const WALK_SPEED = 6.5;
const RUN_SPEED = 9.5;
const IS_TOUCH = window.matchMedia('(pointer: coarse)').matches;
const CAROUSEL_RADIUS = 5;
const SEAT_COUNT = 6;
const SEAT_RING_RADIUS = 3.6;
const BOUND = 45;
const STORAGE_KEY = 'park_coins';
const NICK_KEY = 'park_nick';
const BONUS_KEY = 'park_bonus_date';
const BASE_FOV = 60;
const HEMI_INTENSITY = 1.1;
const WORLD_UP = new THREE.Vector3(0, 1, 0);

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

// ---------- DOM ----------
const coinsEl = document.querySelector<HTMLElement>('#coins-value')!;
const nickEl = document.querySelector<HTMLElement>('#nick')!;
const btnSound = document.querySelector<HTMLButtonElement>('#btn-sound')!;
const modalEl = document.querySelector<HTMLElement>('#modal')!;
const modalTitleEl = document.querySelector<HTMLElement>('#modal-title')!;
const modalTextEl = document.querySelector<HTMLElement>('#modal-text')!;
const modalInputEl = document.querySelector<HTMLInputElement>('#modal-input')!;
const modalConfirmEl = document.querySelector<HTMLButtonElement>('#modal-confirm')!;
const modalCancelEl = document.querySelector<HTMLButtonElement>('#modal-cancel')!;
const btnSit = document.querySelector<HTMLButtonElement>('#btn-sit')!;
const btnStand = document.querySelector<HTMLButtonElement>('#btn-stand')!;
const btnBoost = document.querySelector<HTMLButtonElement>('#btn-boost')!;
const btnCatch = document.querySelector<HTMLButtonElement>('#btn-catch')!;
const crosshairEl = document.querySelector<HTMLElement>('#crosshair')!;
const shootHudEl = document.querySelector<HTMLElement>('#shoot-hud')!;
const resultEl = document.querySelector<HTMLElement>('#result')!;
const resultTitleEl = document.querySelector<HTMLElement>('#result-title')!;
const resultTextEl = document.querySelector<HTMLElement>('#result-text')!;
const btnResultClose = document.querySelector<HTMLButtonElement>('#btn-result-close')!;
const toastEl = document.querySelector<HTMLElement>('#toast')!;
const joystickEl = document.querySelector<HTMLElement>('#joystick')!;
const knobEl = document.querySelector<HTMLElement>('#joystick-knob')!;

// ---------- Coins ----------
function loadCoins(): number {
  const raw = localStorage.getItem(STORAGE_KEY);
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : CONFIG.startCoins;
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

function showResult(title: string, text: string) {
  resultTitleEl.textContent = title;
  resultTextEl.textContent = text;
  resultEl.style.display = 'flex';
}

function hideResult() {
  resultEl.style.display = 'none';
}

btnResultClose.addEventListener('click', hideResult);

// ---------- Player profile: nick and daily bonus ----------
let nick = localStorage.getItem(NICK_KEY) ?? '';

function setNick(value: string) {
  nick = value;
  localStorage.setItem(NICK_KEY, nick);
  nickEl.textContent = nick;
  nickEl.style.display = 'flex';
}

if (nick) {
  nickEl.textContent = nick;
  nickEl.style.display = 'flex';
}

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function bonusAvailable(): boolean {
  return localStorage.getItem(BONUS_KEY) !== todayKey();
}

// ---------- Modal dialog ----------
interface ModalOptions {
  title: string;
  text: string;
  confirmText: string;
  cancelText?: string;
  input?: boolean;
  inputValue?: string;
  onConfirm?: (inputValue: string) => void;
  onCancel?: () => void;
}
let modalOpen = false;
let modalOnConfirm: ((inputValue: string) => void) | null = null;
let modalOnCancel: (() => void) | null = null;

function openModal(opts: ModalOptions) {
  modalOpen = true;
  modalTitleEl.textContent = opts.title;
  modalTextEl.textContent = opts.text;
  modalConfirmEl.textContent = opts.confirmText;
  modalOnConfirm = opts.onConfirm ?? null;
  if (opts.cancelText) {
    modalOnCancel = opts.onCancel ?? (() => {});
    modalCancelEl.textContent = opts.cancelText;
    modalCancelEl.style.display = 'block';
  } else {
    modalOnCancel = null;
    modalCancelEl.style.display = 'none';
  }
  if (opts.input) {
    modalInputEl.style.display = 'block';
    modalInputEl.value = opts.inputValue ?? '';
  } else {
    modalInputEl.style.display = 'none';
  }
  modalEl.style.display = 'flex';
  if (opts.input) {
    setTimeout(() => modalInputEl.focus(), 50);
  }
}

function closeModal() {
  modalOpen = false;
  modalOnConfirm = null;
  modalOnCancel = null;
  modalEl.style.display = 'none';
  modalInputEl.blur();
}

function confirmModal() {
  if (!modalOpen) return;
  const value = modalInputEl.value;
  const cb = modalOnConfirm;
  closeModal();
  sound.playClick();
  cb?.(value);
}

function cancelModal() {
  if (!modalOpen || !modalOnCancel) return;
  const cb = modalOnCancel;
  closeModal();
  sound.playClick();
  cb?.();
}

// ---------- Sound toggle ----------
function updateSoundButton() {
  btnSound.textContent = sound.isMuted ? '🔇' : '🔊';
}
updateSoundButton();
btnSound.addEventListener('click', () => {
  sound.unlock();
  sound.setMuted(!sound.isMuted);
  updateSoundButton();
});
window.addEventListener('pointerdown', () => sound.unlock());
window.addEventListener('keydown', () => sound.unlock());

modalConfirmEl.addEventListener('click', confirmModal);
modalCancelEl.addEventListener('click', cancelModal);
modalInputEl.addEventListener('keydown', (e) => {
  if (e.code === 'Enter') confirmModal();
});

// ---------- Start: Supabase or local mode ----------
function utcToday(): string {
  return new Date().toISOString().slice(0, 10);
}

// Игрок, загруженный из базы данных
function applyPlayer(p: OnlinePlayer) {
  setCoins(p.coins);
  if (p.nick) setNick(p.nick);
}

// Цены, названия и открытость аттракционов приходят из таблицы attractions
function applyAttractions(list: OnlineAttraction[]) {
  for (const a of list) {
    const r = RIDES.find((x) => x.id === a.id);
    if (!r) continue;
    r.name = a.name;
    r.price = a.price;
    r.open = a.is_open;
    if (a.id === 'shooting') setShootingAvailable(true);
  }
  lastUiKey = '';
  updateUI();
}

function askLocalDailyBonus() {
  if (!bonusAvailable()) return;
  openModal({
    title: 'Ежедневный бонус',
    text: `Сегодня вы ещё не заходили.\nБонус: ${CONFIG.dailyBonus} монет.`,
    confirmText: 'Забрать',
    onConfirm: () => {
      localStorage.setItem(BONUS_KEY, todayKey());
      setCoins(coins + CONFIG.dailyBonus);
      sound.playBonus();
      showToast(`Бонус: +${CONFIG.dailyBonus} монет`);
    },
  });
}

function startLocalFlow() {
  if (!nick) {
    openModal({
      title: 'Добро пожаловать!',
      text: 'Введите ник. Он сохранится в этом браузере.',
      confirmText: 'Начать',
      input: true,
      onConfirm: (value) => {
        setNick(value.trim().slice(0, 20) || 'Гость');
        askLocalDailyBonus();
      },
    });
  } else {
    askLocalDailyBonus();
  }
}

function askServerDailyBonus(p: OnlinePlayer) {
  if (p.last_bonus_date === utcToday()) return;
  openModal({
    title: 'Ежедневный бонус',
    text: `Сегодня вы ещё не заходили.\nБонус: ${CONFIG.dailyBonus} монет.`,
    confirmText: 'Забрать',
    onConfirm: () => {
      void onlineClaimBonus()
        .then((row) => {
          applyPlayer(row);
          sound.playBonus();
          showToast(`Бонус: +${CONFIG.dailyBonus} монет`);
        })
        .catch(() => showToast('Не удалось получить бонус. Попробуйте позже.'));
    },
  });
}

// serverMode = true, когда игрок вошёл и монеты хранятся в Supabase
let serverMode = false;
let activeRideRowId: number | null = null;
let paying = false;

async function serverLogin(value: string) {
  const clean = value.trim().slice(0, 20) || 'Гость';
  try {
    const p = await onlineLogin(clean);
    serverMode = true;
    onlinePlayerId = p.id;
    onlineNick = p.nick || clean;
    applyPlayer(p);
    askServerDailyBonus(p);
  } catch {
    showToast('Сервер не ответил. Играем без сохранения.');
    startLocalFlow();
  }
}

async function initGameMode() {
  if (!onlineEnabled) {
    startLocalFlow();
    return;
  }
  try {
    const list = await onlineLoadAttractions();
    applyAttractions(list);
    const saved = localStorage.getItem(NICK_KEY) ?? '';
    if (!saved) {
      openModal({
        title: 'Добро пожаловать!',
        text: 'Введите ник. Монеты и поездки будут храниться на сервере.',
        confirmText: 'Начать',
        input: true,
        onConfirm: (value) => {
          void serverLogin(value);
        },
      });
    } else {
      await serverLogin(saved);
    }
  } catch {
    showToast('Сервер недоступен. Играем без сохранения.');
    setShootingAvailable(true);
    startLocalFlow();
  }
}

initGameMode();

// ---------- Renderer, scene, camera ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
// На телефонах меньше пикселей и проще тени, чтобы игра шла плавно
renderer.setPixelRatio(Math.min(window.devicePixelRatio, IS_TOUCH ? 1.5 : 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);
const canvas = renderer.domElement;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x8fd3f4);
scene.fog = new THREE.Fog(0xc6e6f7, 70, 170);

// Небо: купол с градиентом
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(220, 24, 12),
  new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      topColor: { value: new THREE.Color(0x3f8de0) },
      bottomColor: { value: new THREE.Color(0xd6effc) },
    },
    vertexShader: 'varying float vY; void main() { vY = normalize(position).y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader:
      'uniform vec3 topColor; uniform vec3 bottomColor; varying float vY; void main() { float t = clamp(vY * 1.5 + 0.12, 0.0, 1.0); gl_FragColor = vec4(mix(bottomColor, topColor, t), 1.0); }',
  }),
);
scene.add(sky);

const camera = new THREE.PerspectiveCamera(BASE_FOV, window.innerWidth / window.innerHeight, 0.1, 300);

const hemi = new THREE.HemisphereLight(0xdff3ff, 0x4f7a3a, HEMI_INTENSITY);
scene.add(hemi);

const sun = new THREE.DirectionalLight(0xfff2d6, 2.2);
sun.position.set(35, 55, 25);
sun.castShadow = true;
const SHADOW_SIZE = IS_TOUCH ? 1024 : 2048;
sun.shadow.mapSize.set(SHADOW_SIZE, SHADOW_SIZE);
sun.shadow.camera.left = -55;
sun.shadow.camera.right = 55;
sun.shadow.camera.top = 55;
sun.shadow.camera.bottom = -55;
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 140;
sun.shadow.bias = -0.0005;
scene.add(sun);

// Фонарик для комнаты страха
const torch = new THREE.SpotLight(0xfff1c9, 110, 26, Math.PI / 5, 0.55, 1.2);
torch.visible = false;
scene.add(torch);
const torchTarget = new THREE.Object3D();
scene.add(torchTarget);
torch.target = torchTarget;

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
  metal: new THREE.MeshStandardMaterial({ color: 0xc0c7cf, roughness: 0.5, metalness: 0.4 }),
  support: new THREE.MeshStandardMaterial({ color: 0x9aa3ad, roughness: 0.7, metalness: 0.2 }),
  track: new THREE.MeshStandardMaterial({ color: 0xd13c3c, roughness: 0.6, metalness: 0.2 }),
  darkTrack: new THREE.MeshStandardMaterial({ color: 0x6a7080, roughness: 0.6, metalness: 0.3 }),
  tie: new THREE.MeshStandardMaterial({ color: 0x6b4a2e, roughness: 0.9 }),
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

// ---------- Geometry helpers ----------
function addBeam(
  parent: THREE.Object3D,
  a: THREE.Vector3,
  b: THREE.Vector3,
  radius: number,
  mat: THREE.Material,
): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const m = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 8), mat);
  m.position.copy(a).addScaledVector(dir, 0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  m.castShadow = true;
  parent.add(m);
  return m;
}

function buildRails(
  curve: THREE.Curve<THREE.Vector3>,
  segments: number,
  tubeSegments: number,
  offset: number,
  radius: number,
  mat: THREE.Material,
) {
  const left: THREE.Vector3[] = [];
  const right: THREE.Vector3[] = [];
  for (let i = 0; i < segments; i++) {
    const p = curve.getPointAt(i / segments);
    const t = curve.getTangentAt(i / segments);
    const lat = new THREE.Vector3().crossVectors(t, WORLD_UP);
    if (lat.lengthSq() < 1e-4) lat.set(1, 0, 0);
    lat.normalize();
    left.push(p.clone().addScaledVector(lat, offset));
    right.push(p.clone().addScaledVector(lat, -offset));
  }
  for (const pts of [left, right]) {
    const railCurve = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
    const railMesh = new THREE.Mesh(new THREE.TubeGeometry(railCurve, tubeSegments, radius, 6, true), mat);
    railMesh.castShadow = true;
    scene.add(railMesh);
  }
}

function makeCart(color: number): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.2 });
  const base = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.5, 2.2), mat);
  base.position.y = 0.35;
  base.castShadow = true;
  const front = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.55, 0.18), mat);
  front.position.set(0, 0.82, 1.05);
  const back = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.85, 0.18), mat);
  back.position.set(0, 0.97, -1.05);
  g.add(base, front, back);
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
addPath(3, 12, -20, -8);
addPath(4, 7, 27, -5.5);
addPath(3, 24, -24, 14);
addPath(8, 3, 21, 16);

const ring = new THREE.Mesh(new THREE.RingGeometry(6.2, 9, 48), MAT.path);
ring.rotation.x = -Math.PI / 2;
ring.position.y = 0.025;
ring.receiveShadow = true;
scene.add(ring);

// ---------- Colliders (Rapier) ----------
interface BoxSpec {
  x: number;
  y: number;
  z: number;
  hx: number;
  hy: number;
  hz: number;
  yaw: number;
}
interface CylSpec {
  x: number;
  z: number;
  r: number;
  h: number;
}
const boxColliders: BoxSpec[] = [];
const cylColliders: CylSpec[] = [];

function colliderBox(x: number, y: number, z: number, hx: number, hy: number, hz: number, yaw = 0) {
  boxColliders.push({ x, y, z, hx, hy, hz, yaw });
}
function colliderCylinder(x: number, z: number, r: number, h: number) {
  cylColliders.push({ x, z, r, h });
}

// ---------- Models (Kenney, Quaternius; лицензия CC0) ----------
interface PlacedModel {
  model: string;
  x: number;
  z: number;
  scale: number;
  rotY?: number;
  shadow?: boolean;
}
const modelPlacements: PlacedModel[] = [];
const MODEL_NAMES = [
  'tree-large',
  'bench',
  'lantern',
  'flowers',
  'grass',
  'park-entrance',
  'stall-food',
  'stall-drinks',
  'stall-information',
  'trash',
  'ride-entrance',
  'station-fence',
];
const gltfLoader = new GLTFLoader();
function loadModel(name: string): Promise<THREE.Group> {
  return new Promise((resolve, reject) => {
    gltfLoader.load(`./models/${name}.glb`, (g) => resolve(g.scene), undefined, reject);
  });
}

// ---------- Trees ----------
[
  [-10, 14, 1],
  [10, 14, 1],
  [-16, 8, 1.1],
  [16, 8, 1.1],
  [-9, -8, 1],
  [9, -8, 1],
  [-27, 2, 1.2],
  [27, 2, 1.2],
  [10, -25, 1],
  [-32, 24, 1.2],
  [32, 24, 1.2],
  [-14, 32, 1],
  [14, 32, 1],
  [-36, -30, 1.3],
  [36, -30, 1.3],
  [0, -35, 1.1],
  [-38, 12, 1.1],
  [-3, -38, 1.1],
].forEach(([x, z, s]) => {
  modelPlacements.push({ model: 'tree-large', x, z, scale: 2.4 * s, rotY: (x * 1.7 + z) % 6.28 });
  colliderCylinder(x, z, 0.45 * s, 3);
});

// ---------- Benches around the carousel ----------
for (const deg of [45, 135, 225, 315]) {
  const a = (deg * Math.PI) / 180;
  const x = Math.sin(a) * 10.4;
  const z = Math.cos(a) * 10.4;
  const rot = Math.atan2(-x, -z);
  modelPlacements.push({ model: 'bench', x, z, scale: 2.4, rotY: rot });
  colliderBox(x, 0.55, z, 1.0, 0.55, 0.7, rot);
}

// ---------- Lanterns ----------
const LANTERNS: [number, number][] = [
  [3.2, 12],
  [-3.2, 12],
  [3.2, -12],
  [-3.2, -12],
  [14, 3.2],
  [14, -3.2],
  [-14, 3.2],
  [-14, -3.2],
  [34, 3.2],
  [-34, 3.2],
  [-21.9, -4],
  [-18.1, -9],
  [29.4, -4],
  [-25.9, 6],
  [-22.1, 10],
  [3.2, 26],
  [-3.2, 26],
  [3.2, 36],
  [-3.2, 36],
];
LANTERNS.forEach(([x, z], i) => {
  modelPlacements.push({ model: 'lantern', x, z, scale: 2.1 });
  colliderCylinder(x, z, 0.3, 2);
  if (i % 3 === 0) {
    const light = new THREE.PointLight(0xffd9a0, 7, 11, 1.4);
    light.position.set(x, 3.2, z);
    scene.add(light);
  }
});

// ---------- Stalls and small buildings ----------
const STALLS: { model: string; x: number; z: number; scale: number; lookAtX: number; lookAtZ: number }[] = [
  { model: 'stall-food', x: 7.2, z: 17.5, scale: 2.4, lookAtX: 0, lookAtZ: 17.5 },
  { model: 'stall-drinks', x: -7.2, z: 17.5, scale: 2.4, lookAtX: 0, lookAtZ: 17.5 },
  { model: 'stall-information', x: 6.6, z: 32, scale: 2.2, lookAtX: 0, lookAtZ: 32 },
];
for (const s of STALLS) {
  const rot = Math.atan2(s.lookAtX - s.x, s.lookAtZ - s.z);
  modelPlacements.push({ model: s.model, x: s.x, z: s.z, scale: s.scale, rotY: rot });
  colliderBox(s.x, 0.9 * s.scale, s.z, 0.6 * s.scale, 0.9 * s.scale, 0.8 * s.scale, rot);
}
for (const [x, z] of [
  [9.9, 8.8],
  [-9.9, 8.8],
  [4.2, 32.4],
  [-4.2, 32.4],
]) {
  modelPlacements.push({ model: 'trash', x, z, scale: 2.4 });
  colliderCylinder(x, z, 0.5, 1.1);
}
// Вход на горки и ограда станции
modelPlacements.push({ model: 'ride-entrance', x: 23.4, z: -4.4, scale: 2.2 });
colliderBox(23.4, 1.5, -4.4, 1.1, 1.5, 1.1);
for (const x of [24.2, 27.5, 30.8]) {
  modelPlacements.push({ model: 'station-fence', x, z: -6.0, scale: 2.2 });
}

// ---------- Flowers and grass ----------
const FLOWERS: [number, number][] = [
  [4.5, 15],
  [-4.5, 15],
  [4.4, 19.4],
  [-4.4, 19.4],
  [11, 7.5],
  [-11, 7.5],
  [11, -7.5],
  [-11, -7.5],
  [22.5, 4.6],
  [-22.5, 4.6],
  [-4.2, 30],
  [4.2, 30],
  [6.4, 8.6],
  [-6.4, 8.6],
];
for (const [x, z] of FLOWERS) {
  modelPlacements.push({ model: 'flowers', x, z, scale: 2.2, rotY: x + z, shadow: false });
}
const GRASS: [number, number][] = [
  [3.6, 22],
  [-3.6, 22],
  [3.6, 8],
  [-3.6, 8],
  [3.6, -6],
  [-3.6, -6],
  [3.6, -18],
  [-3.6, -18],
  [16, 3.6],
  [-16, 3.6],
  [16, -3.6],
  [-16, -3.6],
  [31, 3.6],
  [-31, 3.6],
  [1.4, 42],
  [-1.4, 42],
  [10.5, 18.5],
  [-10.5, 18.5],
  [12.5, -10.5],
  [-12.5, -10.5],
  [19, 27],
  [-19, 29],
  [37, 17],
  [-37, 17],
  [6, -37],
  [-6, -37],
];
for (const [x, z] of GRASS) {
  modelPlacements.push({ model: 'grass', x, z, scale: 2.4, rotY: x * 0.7 + z, shadow: false });
}

// Ставим модели, когда они загрузятся (если не загрузились — park всё равно работает)
Promise.all(
  MODEL_NAMES.map((n) =>
    loadModel(n)
      .then((g) => [n, g] as const)
      .catch(() => null),
  ),
).then((entries) => {
  const groups: Record<string, THREE.Group> = {};
  for (const e of entries) if (e) groups[e[0]] = e[1];
  for (const p of modelPlacements) {
    const base = groups[p.model];
    if (!base) continue;
    const obj = base.clone(true);
    obj.position.set(p.x, 0, p.z);
    obj.scale.setScalar(p.scale);
    obj.rotation.y = p.rotY ?? 0;
    const shadow = p.shadow ?? true;
    obj.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = shadow;
        o.receiveShadow = false;
      }
    });
    scene.add(obj);
  }
});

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

// ---------- Entrance gate ----------
{
  modelPlacements.push({ model: 'park-entrance', x: 0, z: 46.0, scale: 2.9 });
  colliderBox(0, 3.4, 46.0, 4.4, 3.4, 1.3);
  const sign = makeSignBoard('ПАРК АТТРАКЦИОНОВ', 8.4, 1.2);
  sign.position.set(0, 7.65, 46.0);
  scene.add(sign);
}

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
colliderCylinder(0, 0, CAROUSEL_RADIUS + 0.15, 1.6);

// ---------- Ferris wheel ----------
const WHEEL_X = -20;
const WHEEL_Z = -14;
const WHEEL_HUB_Y = 9.3;
const WHEEL_RADIUS = 8;
const WHEEL_CABIN_COUNT = 8;
const WHEEL_SPEED = (Math.PI * 2) / 30;
const WHEEL_RIDE_TIME = 30;

const wheelBase = new THREE.Group();
wheelBase.position.set(WHEEL_X, 0, WHEEL_Z);
scene.add(wheelBase);

const wheelPad = new THREE.Mesh(
  new THREE.CylinderGeometry(6, 6.4, 0.3, 32),
  new THREE.MeshStandardMaterial({ color: 0x7fb3d5, roughness: 0.9 }),
);
wheelPad.position.y = 0.15;
wheelPad.castShadow = true;
wheelPad.receiveShadow = true;
wheelBase.add(wheelPad);

for (const sz of [-1, 1]) {
  addBeam(wheelBase, new THREE.Vector3(-3.6, 0.3, sz), new THREE.Vector3(0, WHEEL_HUB_Y, sz), 0.18, MAT.metal);
  addBeam(wheelBase, new THREE.Vector3(3.6, 0.3, sz), new THREE.Vector3(0, WHEEL_HUB_Y, sz), 0.18, MAT.metal);
}
const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 2.6, 12), MAT.metal);
axle.rotation.x = Math.PI / 2;
axle.position.y = WHEEL_HUB_Y;
wheelBase.add(axle);

const wheel = new THREE.Group();
wheel.position.set(WHEEL_X, WHEEL_HUB_Y, WHEEL_Z);
scene.add(wheel);

for (const sz of [-0.7, 0.7]) {
  const rim = new THREE.Mesh(new THREE.TorusGeometry(WHEEL_RADIUS, 0.17, 8, 48), MAT.metal);
  rim.position.z = sz;
  rim.castShadow = true;
  wheel.add(rim);
}
for (let i = 0; i < 8; i++) {
  const a = (i / 8) * Math.PI * 2;
  for (const sz of [-0.7, 0.7]) {
    addBeam(
      wheel,
      new THREE.Vector3(0, 0, sz),
      new THREE.Vector3(Math.cos(a) * WHEEL_RADIUS, Math.sin(a) * WHEEL_RADIUS, sz),
      0.08,
      MAT.metal,
    );
  }
}
const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 1.8, 12), MAT.metal);
hub.rotation.x = Math.PI / 2;
wheel.add(hub);

type WheelCabin = { pivot: THREE.Group; cabin: THREE.Group };
const wheelCabins: WheelCabin[] = [];
const cabinColors = [0xef476f, 0xffd166, 0x06d6a0, 0x118ab2];
for (let i = 0; i < WHEEL_CABIN_COUNT; i++) {
  const a = (i / WHEEL_CABIN_COUNT) * Math.PI * 2;
  const pivot = new THREE.Group();
  pivot.position.set(Math.cos(a) * WHEEL_RADIUS, Math.sin(a) * WHEEL_RADIUS, 0);
  wheel.add(pivot);

  addBeam(pivot, new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, -0.25, 0), 0.07, MAT.metal);

  const cabin = new THREE.Group();
  cabin.position.y = -0.25;
  const col = new THREE.MeshStandardMaterial({ color: cabinColors[i % cabinColors.length], roughness: 0.7 });
  const floor = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.12, 1.6), col);
  floor.position.y = -0.6;
  floor.castShadow = true;
  const roofM = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.14, 1.8), col);
  roofM.position.y = 1.45;
  roofM.castShadow = true;
  const backWall = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.95, 0.08), col);
  backWall.position.set(0, 0.38, -0.76);
  cabin.add(floor, roofM, backWall);
  for (const sx of [-0.76, 0.76]) {
    for (const sz of [-0.76, 0.76]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.09, 2.0, 0.09), col);
      post.position.set(sx, 0.4, sz);
      post.castShadow = true;
      cabin.add(post);
    }
  }
  for (const sx of [-0.76, 0.76]) {
    const side = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.7, 1.5), col);
    side.position.set(sx, -0.2, 0);
    cabin.add(side);
  }
  pivot.add(cabin);
  wheelCabins.push({ pivot, cabin });
}
colliderCylinder(WHEEL_X, WHEEL_Z, 4.0, 3);

// Вывеска колеса обозрения
{
  const sign = makeSignBoard('Колесо обозрения', 7, 1.75);
  sign.position.set(WHEEL_X, 4.4, WHEEL_Z + 6.4);
  scene.add(sign);
  for (const sx of [-3.3, 3.3]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.22, 4.4, 0.22), MAT.wood);
    post.position.set(WHEEL_X + sx, 2.2, WHEEL_Z + 6.4);
    post.castShadow = true;
    scene.add(post);
  }
}

// ---------- Roller coaster ----------
const COASTER_CENTER = { x: 22, z: -20 };
const coasterLocalPts: [number, number, number][] = [
  [1, 0.8, 11],
  [5, 0.8, 11],
  [8.5, 1.2, 10.2],
  [11.2, 3.2, 7.5],
  [12.6, 6.5, 1],
  [12.4, 10.2, -4],
  [10.2, 13.2, -7.8],
  [6.4, 14.2, -9.7],
  [4.2, 11, -11],
  [4.4, 7.5, -11],
  [4.4, 4.6, -11],
  // петля
  [0, 3.5, -11],
  [-3.03, 5.25, -11],
  [-3.03, 8.75, -11],
  [0, 10.5, -11],
  [3.03, 8.75, -11.3],
  [3.03, 5.25, -12],
  [0, 3.5, -12.4],
  // выход из петли и горка слева
  [-4.2, 3.2, -12],
  [-8.2, 4.6, -10.8],
  [-11.2, 7.2, -8],
  [-12.4, 6, -2],
  [-11.6, 3.2, 3],
  [-9.6, 1.4, 7.5],
  [-6, 0.85, 10.2],
  [-2.5, 0.8, 11],
];
const coasterCurve = new THREE.CatmullRomCurve3(
  coasterLocalPts.map(([x, y, z]) => new THREE.Vector3(COASTER_CENTER.x + x, y, COASTER_CENTER.z + z)),
  true,
  'centripetal',
);
const coasterLength = coasterCurve.getLength();
const COASTER_N = 600;
const coasterPos: THREE.Vector3[] = [];
const coasterTan: THREE.Vector3[] = [];
const coasterUp: THREE.Vector3[] = [];
{
  const frames = coasterCurve.computeFrenetFrames(COASTER_N, true);
  let up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < COASTER_N; i++) {
    const p = coasterCurve.getPointAt(i / COASTER_N);
    const t = frames.tangents[i];
    coasterPos.push(p);
    coasterTan.push(t.clone());
    up = up.clone().addScaledVector(t, -up.dot(t));
    if (up.lengthSq() < 1e-4) up.copy(frames.normals[i]);
    up.normalize();
    coasterUp.push(up.clone());
  }
}

buildRails(coasterCurve, 240, 420, 0.5, 0.11, MAT.track);

// Шпалы
{
  const tieGeo = new THREE.BoxGeometry(1.35, 0.09, 0.2);
  const xAxis = new THREE.Vector3();
  const m = new THREE.Matrix4();
  for (let i = 0; i < COASTER_N; i += 12) {
    const t = coasterTan[i];
    const up = coasterUp[i];
    xAxis.crossVectors(up, t).normalize();
    m.makeBasis(xAxis, up, t);
    const tie = new THREE.Mesh(tieGeo, MAT.tie);
    tie.position.copy(coasterPos[i]);
    tie.quaternion.setFromRotationMatrix(m);
    scene.add(tie);
  }
}

// Опоры
for (let i = 20; i < COASTER_N; i += 30) {
  const p = coasterPos[i];
  const lx = p.x - COASTER_CENTER.x;
  const lz = p.z - COASTER_CENTER.z;
  if (p.y < 1.4) continue;
  if (Math.abs(lx) < 5.5 && lz < -9) continue; // внутри петли
  const s = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, p.y, 8), MAT.support);
  s.position.set(p.x, p.y / 2, p.z);
  s.castShadow = true;
  scene.add(s);
  colliderCylinder(p.x, p.z, 0.3, p.y);
}

// Станция горок
{
  const station = new THREE.Mesh(
    new THREE.BoxGeometry(10, 0.8, 2.4),
    new THREE.MeshStandardMaterial({ color: 0xf1c27d, roughness: 0.8 }),
  );
  station.position.set(27, 0.4, -7.2);
  station.castShadow = true;
  station.receiveShadow = true;
  scene.add(station);
  const sign = makeSignBoard('Американские горки', 7, 1.75);
  sign.position.set(27, 4.5, -6.2);
  scene.add(sign);
  for (const sx of [24.2, 29.8]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.22, 4.5, 0.22), MAT.wood);
    post.position.set(sx, 2.25, -6.3);
    post.castShadow = true;
    scene.add(post);
  }
  colliderBox(27, 0.9, -7.35, 5.0, 0.9, 1.35);
}

const coasterCart = makeCart(0xd13c3c);
coasterCart.visible = false;
scene.add(coasterCart);

// ---------- Haunted house ----------
const HOUSE_X = -24;
const HOUSE_Z = 18;
const house = new THREE.Group();
house.position.set(HOUSE_X, 0, HOUSE_Z);
scene.add(house);

const wallMat = new THREE.MeshStandardMaterial({ color: 0x3b2f4f, roughness: 0.95 });
const wallDarkMat = new THREE.MeshStandardMaterial({ color: 0x2a2038, roughness: 0.95 });
const roofMat = new THREE.MeshStandardMaterial({ color: 0x20182e, roughness: 0.9 });
const HW = 14;
const HD = 12;
const HH = 5.5;
const HT = 0.4;
const DOOR_W = 2.6;
const DOOR_H = 3.4;
{
  const floor = new THREE.Mesh(
    new THREE.BoxGeometry(HW - 2 * HT, 0.1, HD - 2 * HT),
    new THREE.MeshStandardMaterial({ color: 0x140f1f, roughness: 1 }),
  );
  floor.position.y = 0.05;
  floor.receiveShadow = true;
  house.add(floor);

  const leftWall = new THREE.Mesh(new THREE.BoxGeometry(HT, HH, HD), wallMat);
  leftWall.position.set(-HW / 2 + HT / 2, HH / 2, 0);
  const rightWall = new THREE.Mesh(new THREE.BoxGeometry(HT, HH, HD), wallMat);
  rightWall.position.set(HW / 2 - HT / 2, HH / 2, 0);
  const backWall = new THREE.Mesh(new THREE.BoxGeometry(HW - 2 * HT, HH, HT), wallMat);
  backWall.position.set(0, HH / 2, -HD / 2 + HT / 2);
  const frontSegW = (HW - DOOR_W) / 2;
  const frontL = new THREE.Mesh(new THREE.BoxGeometry(frontSegW, HH, HT), wallDarkMat);
  frontL.position.set(-(DOOR_W / 2 + frontSegW / 2), HH / 2, HD / 2 - HT / 2);
  const frontR = new THREE.Mesh(new THREE.BoxGeometry(frontSegW, HH, HT), wallDarkMat);
  frontR.position.set(DOOR_W / 2 + frontSegW / 2, HH / 2, HD / 2 - HT / 2);
  const frontTop = new THREE.Mesh(new THREE.BoxGeometry(DOOR_W, HH - DOOR_H, HT), wallDarkMat);
  frontTop.position.set(0, DOOR_H + (HH - DOOR_H) / 2, HD / 2 - HT / 2);
  for (const w of [leftWall, rightWall, backWall, frontL, frontR, frontTop]) {
    w.castShadow = true;
    w.receiveShadow = true;
    house.add(w);
  }

  const roofMesh = new THREE.Mesh(new THREE.ConeGeometry(HW * 0.78, 3.2, 4), roofMat);
  roofMesh.rotation.y = Math.PI / 4;
  roofMesh.position.y = HH + 1.6;
  roofMesh.castShadow = true;
  house.add(roofMesh);

  const sign = makeSignBoard('Комната страха', 6.2, 1.55);
  sign.position.set(0, 4.35, HD / 2 + 0.09);
  house.add(sign);
}
// Стены дома не дают пройти внутрь
colliderBox(HOUSE_X, HH / 2, HOUSE_Z - HD / 2 + HT / 2, HW / 2, HH / 2, HT / 2 + 0.05);
colliderBox(HOUSE_X, HH / 2, HOUSE_Z + HD / 2 - HT / 2, HW / 2, HH / 2, HT / 2 + 0.05);
colliderBox(HOUSE_X - HW / 2 + HT / 2, HH / 2, HOUSE_Z, HT / 2 + 0.05, HH / 2, HD / 2);
colliderBox(HOUSE_X + HW / 2 - HT / 2, HH / 2, HOUSE_Z, HT / 2 + 0.05, HH / 2, HD / 2);

const hauntedLocalPts: [number, number, number][] = [
  [0, 0.85, 3.6],
  [3, 0.85, 3.4],
  [4.4, 0.85, 1.5],
  [4.4, 0.85, -1.5],
  [3, 0.85, -3.4],
  [0, 0.85, -3.8],
  [-3, 0.85, -3.4],
  [-4.4, 0.85, -1.5],
  [-4.4, 0.85, 1.5],
  [-3, 0.85, 3.4],
];
const hauntedCurve = new THREE.CatmullRomCurve3(
  hauntedLocalPts.map(([x, y, z]) => new THREE.Vector3(HOUSE_X + x, y, HOUSE_Z + z)),
  true,
  'centripetal',
);
const hauntedLength = hauntedCurve.getLength();
const HAUNTED_SPEED = 1.9;
buildRails(hauntedCurve, 120, 220, 0.55, 0.09, MAT.darkTrack);

const hauntedCart = makeCart(0x6c4ab6);
hauntedCart.visible = false;
scene.add(hauntedCart);

type Ghost = { group: THREE.Group; baseY: number; phase: number; caught: boolean };
const ghosts: Ghost[] = [];
{
  const ghostMat = new THREE.MeshStandardMaterial({
    color: 0xf4f8ff,
    emissive: 0x9fc4ff,
    emissiveIntensity: 0.9,
    roughness: 0.6,
    transparent: true,
    opacity: 0.9,
  });
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x0a0a14 });
  const ghostUs = [0.1, 0.28, 0.46, 0.64, 0.82];
  ghostUs.forEach((u, i) => {
    const p = hauntedCurve.getPointAt(u);
    const t = hauntedCurve.getTangentAt(u);
    const lat = new THREE.Vector3().crossVectors(t, WORLD_UP).normalize();
    const side = i % 2 === 0 ? 1 : -1;
    const gp = p.clone().addScaledVector(lat, 1.5 * side);
    const g = new THREE.Group();
    g.position.set(gp.x, 2.4, gp.z);
    g.rotation.y = Math.atan2(HOUSE_X - gp.x, HOUSE_Z - gp.z);

    const bodyM = new THREE.Mesh(new THREE.SphereGeometry(0.42, 12, 10), ghostMat);
    bodyM.scale.set(1, 1.2, 1);
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.4, 0.8, 12), ghostMat);
    tail.position.y = -0.5;
    tail.rotation.x = Math.PI;
    const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), eyeMat);
    eyeL.position.set(-0.14, 0.1, 0.38);
    const eyeR = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), eyeMat);
    eyeR.position.set(0.14, 0.1, 0.38);
    const light = new THREE.PointLight(0x9fc4ff, 6, 5, 1.5);

    g.add(bodyM, tail, eyeL, eyeR, light);
    scene.add(g);
    ghosts.push({ group: g, baseY: 2.4, phase: i * 1.7, caught: false });
  });
}

// ---------- Shooting gallery (Тир) ----------
const SHOOTING_X = 26;
const SHOOTING_Z = 16;
const shootingBooth = new THREE.Group();
shootingBooth.position.set(SHOOTING_X, 0, SHOOTING_Z);
shootingBooth.rotation.y = -Math.PI / 2; // вход смотрит в сторону парка
scene.add(shootingBooth);

type ShootingTarget = { group: THREE.Group; hit: boolean };
const shootingTargets: ShootingTarget[] = [];
const shootingTargetsRoot = new THREE.Group();
{
  const wood = new THREE.MeshStandardMaterial({ color: 0x9a6434, roughness: 0.85 });
  const woodDark = new THREE.MeshStandardMaterial({ color: 0x5f3b1e, roughness: 0.9 });
  const boothRoofMat = new THREE.MeshStandardMaterial({ color: 0xc0392b, roughness: 0.8 });
  const boothFloorMat = new THREE.MeshStandardMaterial({ color: 0xd9c7a3, roughness: 0.95 });

  const pad = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.2, 4.6), boothFloorMat);
  pad.position.set(0, 0.1, -0.3);
  pad.receiveShadow = true;
  shootingBooth.add(pad);

  const counter = new THREE.Mesh(new THREE.BoxGeometry(5.2, 1.1, 0.6), wood);
  counter.position.set(0, 0.75, 0.7);
  counter.castShadow = true;
  counter.receiveShadow = true;
  shootingBooth.add(counter);

  const backWall = new THREE.Mesh(new THREE.BoxGeometry(5.6, 3.4, 0.3), woodDark);
  backWall.position.set(0, 1.9, -2.2);
  backWall.castShadow = true;
  backWall.receiveShadow = true;
  shootingBooth.add(backWall);

  for (const sx of [-2.7, 2.7]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.25, 3.4, 0.25), wood);
    post.position.set(sx, 1.9, 1.5);
    post.castShadow = true;
    shootingBooth.add(post);
  }

  const boothRoof = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.25, 4.4), boothRoofMat);
  boothRoof.position.set(0, 3.7, -0.35);
  boothRoof.castShadow = true;
  shootingBooth.add(boothRoof);

  const sign = makeSignBoard('Тир', 3.2, 1.05);
  sign.position.set(0, 4.45, 1.5);
  shootingBooth.add(sign);

  shootingTargetsRoot.position.set(0, 0, -2.03);
  shootingBooth.add(shootingTargetsRoot);

  const ringGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.05, 20);
  ringGeo.rotateX(Math.PI / 2);
  const midGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.07, 16);
  midGeo.rotateX(Math.PI / 2);
  const dotGeo = new THREE.CylinderGeometry(0.08, 0.08, 0.09, 12);
  dotGeo.rotateX(Math.PI / 2);
  const redMat = new THREE.MeshStandardMaterial({ color: 0xd62828, roughness: 0.55 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55 });
  for (const y of [1.55, 2.5]) {
    for (const x of [-2.0, -1.0, 0, 1.0, 2.0]) {
      const g = new THREE.Group();
      g.position.set(x, y, 0);
      const mid = new THREE.Mesh(midGeo, whiteMat);
      mid.position.z = 0.01;
      const dot = new THREE.Mesh(dotGeo, redMat);
      dot.position.z = 0.02;
      g.add(new THREE.Mesh(ringGeo, redMat), mid, dot);
      g.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = true;
      });
      shootingTargetsRoot.add(g);
      shootingTargets.push({ group: g, hit: false });
    }
  }
}
colliderBox(26.3, 1.6, 16, 2.1, 1.6, 3.1);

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

// ---------- Character model with animations (Quaternius, CC0) ----------
let charMixer: THREE.AnimationMixer | null = null;
const charActions: Record<string, THREE.AnimationAction> = {};
let currentAnim = '';

function playAnim(name: string) {
  if (!charMixer || currentAnim === name) return;
  const next = charActions[name];
  if (!next) return;
  const prev = charActions[currentAnim];
  next.reset().fadeIn(0.15).play();
  if (prev) prev.fadeOut(0.15);
  currentAnim = name;
}

gltfLoader.load(
  './models/character.glb',
  (gltf) => {
    const model = gltf.scene;
    model.scale.setScalar(0.38);
    model.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = true;
        o.frustumCulled = false;
      }
    });
    playerModel.remove(body, head);
    playerModel.add(model);
    charMixer = new THREE.AnimationMixer(model);
    for (const clip of gltf.animations) {
      charActions[clip.name] = charMixer.clipAction(clip);
    }
    for (const n of ['Man_Idle', 'Man_Walk', 'Man_Run', 'Man_Sitting']) {
      charActions[n]?.setLoop(THREE.LoopRepeat, Infinity);
    }
    playAnim('Man_Idle');
  },
  undefined,
  () => {
    // Модель не загрузилась — остаётся простая фигурка из капсулы и сферы
  },
);

// ---------- Physics (Rapier): игрок не проходит сквозь здания и деревья ----------
const PLAYER_HALF = 0.95;
let rapierWorld: World | null = null;
let playerBody: RigidBody | null = null;
let playerCollider: Collider | null = null;
let charController: KinematicCharacterController | null = null;

function setupPhysics(R: typeof RAPIER_NS) {
  const world = new R.World({ x: 0, y: -9.81, z: 0 });
  const addFixed = (desc: ColliderDesc, x: number, y: number, z: number, yaw = 0) => {
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    const rigid = world.createRigidBody(
      R.RigidBodyDesc.fixed()
        .setTranslation(x, y, z)
        .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }),
    );
    world.createCollider(desc, rigid);
  };
  addFixed(R.ColliderDesc.cuboid(60, 0.5, 60), 0, -0.5, 0);
  for (const b of boxColliders) addFixed(R.ColliderDesc.cuboid(b.hx, b.hy, b.hz), b.x, b.y, b.z, b.yaw);
  for (const c of cylColliders) addFixed(R.ColliderDesc.cylinder(c.h / 2, c.r), c.x, c.h / 2, c.z);
  // Стены по краям парка
  addFixed(R.ColliderDesc.cuboid(0.5, 3, 48), -47.2, 3, 0);
  addFixed(R.ColliderDesc.cuboid(0.5, 3, 48), 47.2, 3, 0);
  addFixed(R.ColliderDesc.cuboid(48, 3, 0.5), 0, 3, -47.2);
  addFixed(R.ColliderDesc.cuboid(48, 3, 0.5), 0, 3, 47.2);

  playerBody = world.createRigidBody(
    R.RigidBodyDesc.kinematicPositionBased().setTranslation(player.position.x, PLAYER_HALF, player.position.z),
  );
  playerCollider = world.createCollider(R.ColliderDesc.capsule(0.63, 0.32), playerBody);
  charController = world.createCharacterController(0.05);
  charController.enableAutostep(0.25, 0.2, true);
  charController.enableSnapToGround(0.25);
  world.step();
  rapierWorld = world;
}

// Физика грузится отдельным файлом в фоне, чтобы игра открывалась быстрее
import('@dimforge/rapier3d-compat')
  .then((mod) => {
    const R = mod.default;
    return R.init().then(() => R);
  })
  .then((R) => setupPhysics(R))
  .catch(() => {
    // Если физика не загрузилась, ходьба работает без столкновений
  });

function teleportPlayerBody(x: number, z: number) {
  if (!playerBody) return;
  playerBody.setTranslation({ x, y: PLAYER_HALF, z }, true);
  rapierWorld?.step();
}

// ---------- Rides ----------
interface RideDef {
  id: RideId;
  name: string;
  price: number;
  open: boolean;
  available: boolean;
  x: number;
  z: number;
  radius: number;
}
const RIDE_PLACES: Record<RideId, { x: number; z: number; radius: number }> = {
  carousel: { x: 0, z: 0, radius: 8 },
  wheel: { x: WHEEL_X, z: WHEEL_Z, radius: 10.5 },
  coaster: { x: 26, z: -5.5, radius: 5.5 },
  haunted: { x: -24, z: 25.5, radius: 5.5 },
  shooting: { x: 22.5, z: 16, radius: 5 },
};
const RIDES: RideDef[] = (Object.keys(RIDE_PLACES) as RideId[]).map((id) => ({
  id,
  ...RIDE_PLACES[id],
  name: CONFIG.rides[id].name,
  price: CONFIG.rides[id].price,
  open: true,
  // Тир в онлайн-режиме открывается после покупки директором; локально он открыт сразу
  available: id !== 'shooting' || !onlineEnabled,
}));

const shootingRide = RIDES.find((r) => r.id === 'shooting')!;
shootingTargetsRoot.visible = shootingRide.available;

function setShootingAvailable(on: boolean) {
  if (shootingRide.available === on) return;
  shootingRide.available = on;
  shootingTargetsRoot.visible = on;
  lastUiKey = '';
  updateUI();
}

function rideName(id: RideId): string {
  return RIDES.find((r) => r.id === id)?.name ?? CONFIG.rides[id].name;
}

let riding: RideId | null = null;
let currentSeat: Seat | null = null;
let wheelElapsed = 0;
let snapCamera = false;

// Горки
const BOOST_WINDOW = 1.0;
let coasterU = 0;
let coasterSpeed = 4.5;
let coasterScore = 0;
let coasterBoosts = 0;
let coasterDescents = 0;
let coasterDescentTime = -1;
let coasterBoostUsed = false;
let coasterPrevTy = 0;

// Комната страха
let hauntedU = 0;
let hauntedCaught = 0;

// Тир
const SHOOTING_TIME = 25;
const SHOOT_CAM = new THREE.Vector3(23.0, 1.8, 16);
const SHOOT_LOOK = new THREE.Vector3(28.0, 2.05, 16);
let shootingLeft = 0;
let shootingScore = 0;
let shootingHudText = '';
const _shootRay = new THREE.Raycaster();
const _shootNdc = new THREE.Vector2();
const aimNdc = { x: 0, y: 0 };

function findNearestRide(): RideDef | null {
  if (riding) return null;
  let best: RideDef | null = null;
  let bestDist = Infinity;
  for (const r of RIDES) {
    if (!r.available) continue;
    const d = Math.hypot(player.position.x - r.x, player.position.z - r.z);
    if (d <= r.radius && d < bestDist) {
      best = r;
      bestDist = d;
    }
  }
  return best;
}

function trySit() {
  if (riding || modalOpen || paying) return;
  const ride = findNearestRide();
  if (!ride) return;
  sound.playClick();
  if (!ride.open) {
    showToast(`${ride.name} закрыт.`);
    return;
  }
  const affordable = coins >= ride.price;
  if (!affordable) {
    openModal({
      title: ride.name,
      text: `Цена билета: ${ride.price} монет\nВаш баланс: ${coins} монет\nНе хватает ${ride.price - coins} монет.`,
      confirmText: 'Понятно',
      onConfirm: () => showToast(`Нужно ${ride.price} монет. Не хватает ${ride.price - coins}.`),
    });
    return;
  }
  openModal({
    title: ride.name,
    text: `Цена билета: ${ride.price} монет\nВаш баланс: ${coins} монет`,
    confirmText: `Сесть — ${ride.price}`,
    cancelText: 'Отмена',
    onConfirm: () => startPaidRide(ride),
  });
}

function startPaidRide(ride: RideDef) {
  if (riding || paying) return;
  if (!ride.open) {
    showToast(`${ride.name} закрыт.`);
    return;
  }
  if (coins < ride.price) {
    showToast(`Нужно ${ride.price} монет. Не хватает ${ride.price - coins}.`);
    return;
  }
  if (serverMode) {
    // Деньги списывает функция ride_start в базе данных
    paying = true;
    void onlineRideStart(ride.id)
      .then((res) => {
        paying = false;
        activeRideRowId = res.ride_id;
        setCoins(res.coins);
        riding = ride.id;
        hideResult();
        sound.playCoin();
        showToast(`${ride.name}: −${res.price} монет`);
        startRide(ride);
        updateUI();
      })
      .catch((e: unknown) => {
        paying = false;
        showToast(onlineErrorText(e));
      });
    return;
  }
  setCoins(coins - ride.price);
  riding = ride.id;
  hideResult();
  sound.playCoin();
  showToast(`${ride.name}: −${ride.price} монет`);
  startRide(ride);
  updateUI();
}

// Закрывает поездку в базе: начисляет награду и возвращает новый баланс
function completeServerRide(score: number, caught: number, onDone?: (reward: number) => void) {
  const id = activeRideRowId;
  activeRideRowId = null;
  if (id == null || !serverMode) {
    onDone?.(0);
    return;
  }
  void onlineRideFinish(id, score, caught)
    .then((res) => {
      setCoins(res.coins);
      onDone?.(res.reward);
    })
    .catch(() => onDone?.(0));
}

function startRide(ride: RideDef) {
  if (ride.id === 'carousel') {
    const seat = seats.find((s) => !s.occupied);
    if (!seat) {
      setCoins(coins + ride.price);
      riding = null;
      showToast('Все места заняты.');
      return;
    }
    currentSeat = seat;
    seat.occupied = true;
    carousel.add(player);
    player.position.set(seat.group.position.x, seat.group.position.y + 0.8, seat.group.position.z);
    player.rotation.y = seat.group.rotation.y;
    playerModel.position.y = 0;
    sound.startCarousel();
    playAnim('Man_Sitting');
  } else if (ride.id === 'wheel') {
    wheel.updateMatrixWorld(true);
    let best = wheelCabins[0];
    let bestY = Infinity;
    const wp = new THREE.Vector3();
    for (const c of wheelCabins) {
      c.cabin.getWorldPosition(wp);
      if (wp.y < bestY) {
        bestY = wp.y;
        best = c;
      }
    }
    best.cabin.add(player);
    player.position.set(0, -0.54, 0.05);
    player.rotation.set(0, 0, 0);
    playerModel.position.y = 0;
    wheelElapsed = 0;
    sound.startWheel();
    playAnim('Man_Sitting');
  } else if (ride.id === 'coaster') {
    coasterU = 0;
    coasterSpeed = 4.5;
    coasterScore = 0;
    coasterBoosts = 0;
    coasterDescents = 0;
    coasterDescentTime = -1;
    coasterBoostUsed = false;
    coasterPrevTy = 0;
    player.visible = false;
    coasterCart.visible = true;
    sound.startCoaster();
    camera.fov = 72;
    camera.updateProjectionMatrix();
  } else if (ride.id === 'shooting') {
    shootingLeft = SHOOTING_TIME;
    shootingScore = 0;
    for (const t of shootingTargets) {
      t.hit = false;
      t.group.visible = true;
    }
    aimNdc.x = 0;
    aimNdc.y = 0;
    crosshairEl.style.left = '50%';
    crosshairEl.style.top = '50%';
    crosshairEl.style.display = 'block';
    shootHudEl.style.display = 'block';
    shootingHudText = '';
    shootingHud();
    player.visible = false;
    camera.position.copy(SHOOT_CAM);
    camera.lookAt(SHOOT_LOOK);
    camera.fov = 50;
    camera.updateProjectionMatrix();
    sound.playClick();
  } else {
    hauntedU = 0;
    hauntedCaught = 0;
    for (const g of ghosts) {
      g.caught = false;
      g.group.visible = true;
    }
    player.visible = false;
    hauntedCart.visible = true;
    hemi.intensity = 0.16;
    torch.visible = true;
    sound.startHaunted();
    camera.fov = 74;
    camera.updateProjectionMatrix();
  }
}

function endRide(exitPos: THREE.Vector3, faceTarget: THREE.Vector3) {
  const mode = riding;
  if (!mode) return;
  if (player.parent) player.parent.remove(player);
  scene.add(player);
  player.visible = true;
  player.position.copy(exitPos);
  player.rotation.set(0, Math.atan2(faceTarget.x - exitPos.x, faceTarget.z - exitPos.z), 0);
  playerModel.position.y = 0;
  if (mode === 'carousel' && currentSeat) {
    currentSeat.occupied = false;
    currentSeat = null;
  }
  if (mode === 'coaster') coasterCart.visible = false;
  if (mode === 'haunted') {
    hauntedCart.visible = false;
    hemi.intensity = HEMI_INTENSITY;
    torch.visible = false;
  }
  camera.fov = BASE_FOV;
  camera.updateProjectionMatrix();
  crosshairEl.style.display = 'none';
  shootHudEl.style.display = 'none';
  teleportPlayerBody(exitPos.x, exitPos.z);
  sound.stopRideLoop();
  playAnim('Man_Idle');
  riding = null;
  snapCamera = true;
  updateUI();
}

function standUp() {
  sound.playStand();
  if (riding === 'carousel') {
    const wp = new THREE.Vector3();
    player.getWorldPosition(wp);
    const len = Math.hypot(wp.x, wp.z) || 1;
    const dx = wp.x / len;
    const dz = wp.z / len;
    const r = CAROUSEL_RADIUS + 2.4;
    endRide(new THREE.Vector3(dx * r, 0, dz * r), new THREE.Vector3(0, 0, 0));
    completeServerRide(0, 0);
  } else if (riding === 'wheel') {
    endRide(new THREE.Vector3(WHEEL_X, 0, WHEEL_Z + 9), new THREE.Vector3(0, 0, 0));
    completeServerRide(0, 0);
  }
}

// ---------- Track helpers ----------
const _p = new THREE.Vector3();
const _t = new THREE.Vector3();
const _u = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _xAxis = new THREE.Vector3();
const _zAxis = new THREE.Vector3();
const _m4 = new THREE.Matrix4();

function sampleCoaster(u: number, outPos: THREE.Vector3, outTan: THREE.Vector3, outUp: THREE.Vector3) {
  const f = (((u % 1) + 1) % 1) * COASTER_N;
  const i0 = Math.floor(f) % COASTER_N;
  const i1 = (i0 + 1) % COASTER_N;
  const a = f - Math.floor(f);
  outPos.lerpVectors(coasterPos[i0], coasterPos[i1], a);
  outTan.lerpVectors(coasterTan[i0], coasterTan[i1], a).normalize();
  outUp.lerpVectors(coasterUp[i0], coasterUp[i1], a).normalize();
}

function setObjectOnTrack(obj: THREE.Object3D, p: THREE.Vector3, t: THREE.Vector3, up: THREE.Vector3) {
  _xAxis.crossVectors(up, t).normalize();
  _m4.makeBasis(_xAxis, up, t);
  obj.position.copy(p);
  obj.quaternion.setFromRotationMatrix(_m4);
}

function setFirstPersonCamera(p: THREE.Vector3, t: THREE.Vector3, up: THREE.Vector3) {
  camera.position.copy(p).addScaledVector(up, 1.25);
  _xAxis.crossVectors(up, t).normalize().negate();
  _zAxis.copy(t).negate();
  _m4.makeBasis(_xAxis, up, _zAxis);
  camera.quaternion.setFromRotationMatrix(_m4);
}

// ---------- Ride updates ----------
function updateCoaster(dt: number) {
  sampleCoaster(coasterU, _p, _t, _u);
  coasterSpeed += -_t.y * 2.6 * dt;
  coasterSpeed = clamp(coasterSpeed, 3.2, 12);
  sound.setCoasterSpeed(coasterSpeed);
  coasterU += (coasterSpeed * dt) / coasterLength;
  if (coasterU >= 1) {
    finishCoaster();
    return;
  }
  sampleCoaster(coasterU, _p, _t, _u);

  if (coasterDescentTime >= 0) {
    coasterDescentTime += dt;
    if (coasterDescentTime > BOOST_WINDOW) coasterDescentTime = -1;
  }
  if (coasterPrevTy >= -0.12 && _t.y < -0.12) {
    coasterDescents++;
    coasterDescentTime = 0;
    coasterBoostUsed = false;
  }
  coasterPrevTy = _t.y;

  setObjectOnTrack(coasterCart, _p, _t, _u);
  setFirstPersonCamera(_p, _t, _u);
}

function finishCoaster() {
  endRide(new THREE.Vector3(21.5, 0, -6.2), new THREE.Vector3(26, 0, -5.5));
  sound.playFinish();
  const text = (reward: number) =>
    `Разгоны вовремя: ${coasterBoosts} из ${coasterDescents}\nОчки: ${coasterScore}\nНаграда: +${reward} монет`;
  if (serverMode) {
    completeServerRide(coasterScore, 0, (reward) => showResult(rideName('coaster'), text(reward)));
    return;
  }
  const c = CONFIG.rides.coaster;
  const maxReward = c.maxReward ?? 0;
  const maxScore = c.maxScore && c.maxScore > 0 ? c.maxScore : 1;
  const reward = Math.round(maxReward * clamp(coasterScore / maxScore, 0, 1));
  if (reward > 0) setCoins(coins + reward);
  showResult(rideName('coaster'), text(reward));
}

const _hp = new THREE.Vector3();
const _ht = new THREE.Vector3();

function updateHaunted(dt: number) {
  hauntedU += (HAUNTED_SPEED * dt) / hauntedLength;
  if (hauntedU >= 1) {
    finishHaunted();
    return;
  }
  hauntedCurve.getPointAt(hauntedU, _hp);
  hauntedCurve.getTangentAt(hauntedU, _ht).normalize();
  setObjectOnTrack(hauntedCart, _hp, _ht, WORLD_UP);
  setFirstPersonCamera(_hp, _ht, WORLD_UP);

  torch.position.copy(camera.position);
  camera.getWorldDirection(_dir);
  torchTarget.position.copy(camera.position).addScaledVector(_dir, 8);
}

function finishHaunted() {
  endRide(new THREE.Vector3(-20.5, 0, 26.2), new THREE.Vector3(-24, 0, 25.5));
  sound.playFinish();
  const text = (reward: number) =>
    `Поймано призраков: ${hauntedCaught} из ${ghosts.length}\nНаграда: +${reward} монет`;
  if (serverMode) {
    completeServerRide(0, hauntedCaught, (reward) => showResult(rideName('haunted'), text(reward)));
    return;
  }
  const c = CONFIG.rides.haunted;
  const maxReward = c.maxReward ?? 0;
  const maxCaught = c.maxCaught && c.maxCaught > 0 ? c.maxCaught : Math.max(1, ghosts.length);
  const reward = Math.round(maxReward * clamp(hauntedCaught / maxCaught, 0, 1));
  if (reward > 0) setCoins(coins + reward);
  showResult(rideName('haunted'), text(reward));
}

function updateShooting(dt: number) {
  shootingLeft -= dt;
  shootingHud();
  camera.position.copy(SHOOT_CAM);
  camera.lookAt(SHOOT_LOOK);
  if (shootingLeft <= 0) finishShooting();
}

function finishShooting() {
  if (riding !== 'shooting') return;
  endRide(new THREE.Vector3(22.2, 0, 16), new THREE.Vector3(26, 0, 16));
  sound.playFinish();
  const text = (reward: number) =>
    `Попаданий: ${shootingScore} из ${shootingTargets.length}\nНаграда: +${reward} монет`;
  if (serverMode) {
    completeServerRide(shootingScore, 0, (reward) => showResult(rideName('shooting'), text(reward)));
    return;
  }
  const c = CONFIG.rides.shooting;
  const maxReward = c.maxReward ?? 0;
  const maxScore = c.maxScore && c.maxScore > 0 ? c.maxScore : Math.max(1, shootingTargets.length);
  const reward = Math.round(maxReward * clamp(shootingScore / maxScore, 0, 1));
  if (reward > 0) setCoins(coins + reward);
  showResult(rideName('shooting'), text(reward));
}

function updateWheel(dt: number) {
  wheelElapsed += dt;
  if (wheelElapsed >= WHEEL_RIDE_TIME) standUp();
}

function updateRide(dt: number) {
  if (riding === 'wheel') updateWheel(dt);
  else if (riding === 'coaster') updateCoaster(dt);
  else if (riding === 'haunted') updateHaunted(dt);
  else if (riding === 'shooting') updateShooting(dt);
}

// ---------- Ride actions ----------
function coasterBoost() {
  if (riding !== 'coaster') return;
  if (coasterBoostUsed) {
    showToast('Разгон уже был на этом спуске');
    return;
  }
  if (coasterDescentTime < 0) {
    showToast('Нажми «Разгон» в начале спуска');
    return;
  }
  const early = coasterDescentTime <= 0.45;
  coasterBoosts++;
  coasterBoostUsed = true;
  coasterSpeed = Math.min(coasterSpeed + (early ? 4 : 2.5), 12);
  const pts = early ? 150 : 75;
  coasterScore += pts;
  sound.playBoost();
  showToast(early ? `Точный разгон! +${pts}` : `Разгон! +${pts}`);
}

function hauntedCatch() {
  if (riding !== 'haunted') return;
  let nearest: Ghost | null = null;
  let nd = Infinity;
  for (const g of ghosts) {
    if (g.caught) continue;
    const d = g.group.position.distanceTo(camera.position);
    if (d < nd) {
      nd = d;
      nearest = g;
    }
  }
  if (nearest && nd < 6.5) {
    nearest.caught = true;
    nearest.group.visible = false;
    hauntedCaught++;
    sound.playCatch();
    showToast(`Призрак пойман! ${hauntedCaught} из 5`);
  } else {
    sound.playMiss();
    showToast('Мимо — призрака рядом нет');
  }
}

function shootingHud() {
  const text = `Осталось: ${Math.max(0, Math.ceil(shootingLeft))} с · Попаданий: ${shootingScore} из ${shootingTargets.length}`;
  if (text !== shootingHudText) {
    shootingHudText = text;
    shootHudEl.textContent = text;
  }
}

function aimAtClient(clientX: number, clientY: number) {
  const rect = canvas.getBoundingClientRect();
  const nx = (clientX - rect.left) / rect.width;
  const ny = (clientY - rect.top) / rect.height;
  aimNdc.x = nx * 2 - 1;
  aimNdc.y = -(ny * 2 - 1);
  crosshairEl.style.left = `${nx * 100}%`;
  crosshairEl.style.top = `${ny * 100}%`;
}

function shootAt(x: number, y: number) {
  if (riding !== 'shooting') return;
  sound.playShot();
  _shootNdc.set(x, y);
  _shootRay.setFromCamera(_shootNdc, camera);
  let hit: ShootingTarget | null = null;
  for (const t of shootingTargets) {
    if (t.hit) continue;
    if (_shootRay.intersectObject(t.group, true).length > 0) {
      hit = t;
      break;
    }
  }
  if (!hit) {
    sound.playMiss();
    return;
  }
  hit.hit = true;
  hit.group.visible = false;
  shootingScore++;
  sound.playCatch();
  showToast(`Попадание! ${shootingScore} из ${shootingTargets.length}`);
  shootingHud();
  if (shootingScore >= shootingTargets.length) finishShooting();
}

function actionPress() {
  if (riding === 'coaster') coasterBoost();
  else if (riding === 'haunted') hauntedCatch();
  else if (riding === 'shooting') shootAt(aimNdc.x, aimNdc.y);
}

// ---------- UI ----------
let lastUiKey = '';

function updateUI() {
  const near = findNearestRide();
  const affordable = near ? coins >= near.price : false;
  const key = `${near?.id ?? '-'}|${coins}|${riding ?? '-'}|${near && !near.open ? 'closed' : 'open'}`;
  if (key === lastUiKey) return;
  lastUiKey = key;

  if (near) {
    btnSit.style.display = 'flex';
    if (!near.open) {
      btnSit.disabled = true;
      btnSit.textContent = `${near.name}: закрыт`;
    } else {
      btnSit.disabled = false;
      btnSit.textContent = affordable
        ? `${near.name}: сесть — ${near.price} монет`
        : `${near.name}: сесть — ${near.price} монет (не хватает ${near.price - coins})`;
    }
  } else {
    btnSit.style.display = 'none';
  }
  btnStand.style.display = riding === 'carousel' || riding === 'wheel' ? 'flex' : 'none';
  btnBoost.style.display = riding === 'coaster' ? 'flex' : 'none';
  btnCatch.style.display = riding === 'haunted' || riding === 'shooting' ? 'flex' : 'none';
  btnCatch.textContent = riding === 'shooting' ? 'Выстрел!' : 'Поймать призрака';
}

btnSit.addEventListener('click', () => trySit());
btnStand.addEventListener('click', () => standUp());
btnBoost.addEventListener('click', () => actionPress());
btnCatch.addEventListener('click', () => actionPress());

// ---------- Keyboard ----------
const keys = new Set<string>();

window.addEventListener('keydown', (e) => {
  if (modalOpen) {
    if (e.code === 'Enter' && modalInputEl.style.display === 'none') confirmModal();
    if (e.code === 'Escape') cancelModal();
    return;
  }
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  keys.add(e.code);
  if (e.code === 'KeyE' && !e.repeat) {
    if (riding === 'carousel' || riding === 'wheel') standUp();
    else if (!riding) trySit();
  }
  if (e.code === 'Space' && !e.repeat && (riding === 'coaster' || riding === 'haunted' || riding === 'shooting')) {
    actionPress();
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
  if (riding === 'coaster' || riding === 'haunted' || riding === 'shooting') return;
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
  if (riding === 'shooting') {
    aimAtClient(e.clientX, e.clientY);
    shootAt(aimNdc.x, aimNdc.y);
    return;
  }
  if (riding === 'coaster' || riding === 'haunted') {
    actionPress();
    return;
  }
  if (e.pointerType === 'touch' && camTouchId === -1) {
    camTouchId = e.pointerId;
    lastTouchX = e.clientX;
    lastTouchY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  }
});
canvas.addEventListener('pointermove', (e) => {
  if (riding === 'shooting') {
    aimAtClient(e.clientX, e.clientY);
    return;
  }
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

// ---------- Camera ----------
const CAM_DIST = 8;
const camTarget = new THREE.Vector3();
const camDesired = new THREE.Vector3();

function placeThirdPersonCamera(instant: boolean, dt = 0) {
  player.getWorldPosition(camTarget);
  camTarget.y += 1.5;
  camDesired.set(
    camTarget.x + Math.sin(camYaw) * Math.cos(camPitch) * CAM_DIST,
    camTarget.y + Math.sin(camPitch) * CAM_DIST,
    camTarget.z + Math.cos(camYaw) * Math.cos(camPitch) * CAM_DIST,
  );
  if (camDesired.y < 0.8) camDesired.y = 0.8;
  if (instant) camera.position.copy(camDesired);
  else camera.position.lerp(camDesired, 1 - Math.exp(-10 * dt));
  camera.lookAt(camTarget);
}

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

// ---------- Online: другие посетители (этап 7) ----------
const onlineEl = document.querySelector<HTMLElement>('#online')!;
const emoteButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.emote-btn'));

let onlinePlayerId = '';
let onlineNick = '';
let multiplayer: Multiplayer | null = null;
let localEmote: THREE.Sprite | null = null;
let localEmoteUntil = 0;
const _netPos = new THREE.Vector3();
const _netQuat = new THREE.Quaternion();
const _netEuler = new THREE.Euler();

// Где показывать игрока, пока он на горках или в комнате страха (там вид от первого лица)
const RIDE_STATIONS: Record<'coaster' | 'haunted' | 'shooting', { x: number; z: number; ry: number }> = {
  coaster: { x: 21.5, z: -6.2, ry: Math.atan2(26 - 21.5, -5.5 + 6.2) },
  haunted: { x: -20.5, z: 26.2, ry: Math.atan2(-24 + 20.5, 25.5 - 26.2) },
  shooting: { x: 22.2, z: 16, ry: Math.PI / 2 },
};

function ensureMultiplayer() {
  if (multiplayer || !serverMode || !onlinePlayerId) return;
  const selfKey = `${onlinePlayerId}-${Math.random().toString(36).slice(2, 8)}`;
  multiplayer = new Multiplayer(scene, selfKey, onlineNick || nick || 'Гость', {
    onCount: (count) => {
      onlineEl.textContent = `👥 В парке: ${count}`;
      onlineEl.style.display = 'flex';
    },
    onConnected: (connected) => {
      onlineEl.textContent = connected ? '👥 В парке: …' : 'Онлайн недоступен';
      onlineEl.style.display = 'flex';
    },
    rideName: (id) => RIDES.find((r) => r.id === id)?.name ?? id,
  });
  multiplayer.start();
}

function triggerEmote(emoji: string) {
  sound.playClick();
  if (localEmote) {
    player.remove(localEmote);
    disposeSprite(localEmote);
  }
  localEmote = makeEmoteSprite(emoji);
  localEmote.position.set(0, 2.85, 0);
  player.add(localEmote);
  localEmoteUntil = performance.now() + 2500;
  multiplayer?.sendEmote(emoji);
}

for (const btn of emoteButtons) {
  btn.addEventListener('click', () => {
    triggerEmote(btn.dataset.emote ?? '😀');
    btn.blur();
  });
}

function updateOnline(dt: number, now: number) {
  ensureMultiplayer();
  if (localEmote && now > localEmoteUntil) {
    player.remove(localEmote);
    disposeSprite(localEmote);
    localEmote = null;
  }
  if (!multiplayer) return;
  let x: number;
  let y: number;
  let z: number;
  let ry: number;
  let anim: string;
  if (riding === 'coaster' || riding === 'haunted' || riding === 'shooting') {
    const st = RIDE_STATIONS[riding];
    x = st.x;
    y = 0;
    z = st.z;
    ry = st.ry;
    anim = 'Man_Sitting';
  } else {
    player.getWorldPosition(_netPos);
    x = _netPos.x;
    y = _netPos.y;
    z = _netPos.z;
    player.getWorldQuaternion(_netQuat);
    _netEuler.setFromQuaternion(_netQuat, 'YXZ');
    ry = _netEuler.y;
    anim = currentAnim || 'Man_Idle';
  }
  multiplayer.updateOwnState(dt, x, y, z, ry, anim, riding);
  multiplayer.update(dt, now);
}

// ---------- Game loop ----------
const timer = new THREE.Timer();

function walkPlayer(dt: number) {
  if (modalOpen) {
    playAnim('Man_Idle');
    return;
  }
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

    const running =
      keys.has('ShiftLeft') || keys.has('ShiftRight') || (joy.active && Math.hypot(joy.x, joy.y) > 0.92);
    const step = (running ? RUN_SPEED : WALK_SPEED) * mag * dt;

    if (rapierWorld && playerBody && playerCollider && charController) {
      charController.computeColliderMovement(playerCollider, { x: mx * step, y: 0, z: mz * step });
      const mv = charController.computedMovement();
      const tr = playerBody.translation();
      const px = tr.x + mv.x;
      const pz = tr.z + mv.z;
      playerBody.setNextKinematicTranslation({ x: px, y: PLAYER_HALF, z: pz });
      rapierWorld.step();
      player.position.set(px, 0, pz);
    } else {
      player.position.x = clamp(player.position.x + mx * step, -BOUND, BOUND);
      player.position.z = clamp(player.position.z + mz * step, -BOUND, BOUND);
    }
    player.rotation.y = Math.atan2(mx, mz);
    playAnim(running ? 'Man_Run' : 'Man_Walk');
  } else {
    playAnim('Man_Idle');
  }
}

function animate() {
  timer.update();
  const dt = Math.min(timer.getDelta(), 0.05);
  const t = timer.getElapsed();

  carousel.rotation.y += 0.35 * dt;
  wheel.rotation.z += WHEEL_SPEED * dt;
  for (const c of wheelCabins) c.pivot.rotation.z = -wheel.rotation.z;
  for (const g of ghosts) {
    if (!g.caught) g.group.position.y = g.baseY + Math.sin(t * 2 + g.phase) * 0.18;
  }

  if (charMixer) charMixer.update(dt);
  sound.update(dt);

  if (!riding) walkPlayer(dt);
  else updateRide(dt);

  updateOnline(dt, performance.now());

  if (riding === 'coaster' || riding === 'haunted' || riding === 'shooting') {
    // Камеру ставит сам аттракцион (вид от первого лица)
  } else if (snapCamera) {
    placeThirdPersonCamera(true);
    snapCamera = false;
  } else {
    placeThirdPersonCamera(false, dt);
  }

  updateUI();
  renderer.render(scene, camera);
  requestAnimationFrame(animate);
}

updateUI();
animate();



