import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import {
  onlineJoinPark,
  type ParkChannel,
  type ParkEmotePayload,
  type ParkStatePayload,
} from './online';

// Онлайн-режим (этап 7): другие посетители в парке как 3D-персонажи.
// Позиции и анимации идут через Supabase Realtime (broadcast), количество людей — через presence.

const AVATAR_SCALE = 0.38;
const EMOTE_TIME = 2.5;
const STALE_MS = 8000;
const SEND_INTERVAL = 0.1;

export interface MultiplayerCallbacks {
  onCount: (count: number) => void;
  onConnected: (connected: boolean) => void;
  rideName: (id: string) => string;
}

interface Remote {
  id: string;
  group: THREE.Group;
  modelGroup: THREE.Group;
  label: THREE.Sprite;
  labelText: string;
  emote: THREE.Sprite | null;
  emoteUntil: number;
  mixer: THREE.AnimationMixer | null;
  actions: Record<string, THREE.AnimationAction>;
  currentAnim: string;
  target: THREE.Vector3;
  targetYaw: number;
  anim: string;
  ride: string | null;
  nick: string;
  lastSeen: number;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Табличка с ником над головой (и строкой «на «Аттракцион»», если игрок катается)
export function makeLabelSprite(text: string): THREE.Sprite {
  const lines = text.split('\n');
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  const fontMain = 'bold 44px system-ui, Arial, sans-serif';
  const fontSub = '30px system-ui, Arial, sans-serif';
  ctx.font = fontMain;
  let w = Math.ceil(ctx.measureText(lines[0]).width);
  if (lines[1]) {
    ctx.font = fontSub;
    w = Math.max(w, Math.ceil(ctx.measureText(lines[1]).width));
  }
  const padX = 22;
  const padY = 12;
  const lineH1 = 52;
  const lineH2 = 38;
  const h = padY * 2 + lineH1 + (lines[1] ? lineH2 : 0);
  canvas.width = Math.max(60, w + padX * 2);
  canvas.height = h;
  ctx.fillStyle = 'rgba(20, 20, 30, 0.72)';
  roundRect(ctx, 0, 0, canvas.width, canvas.height, 18);
  ctx.fill();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.font = fontMain;
  ctx.fillText(lines[0], canvas.width / 2, padY + lineH1 / 2);
  if (lines[1]) {
    ctx.font = fontSub;
    ctx.fillStyle = '#ffd27a';
    ctx.fillText(lines[1], canvas.width / 2, padY + lineH1 + lineH2 / 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
  const sprite = new THREE.Sprite(mat);
  const scale = 0.0095;
  sprite.scale.set(canvas.width * scale, canvas.height * scale, 1);
  sprite.center.set(0.5, 0);
  return sprite;
}

// Эмодзи-эмоция над головой
export function makeEmoteSprite(emoji: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.font = '96px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(emoji, 64, 70);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.95, 0.95, 1);
  sprite.center.set(0.5, 0.5);
  return sprite;
}

export function disposeSprite(sprite: THREE.Sprite) {
  const mat = sprite.material as THREE.SpriteMaterial;
  mat.map?.dispose();
  mat.dispose();
}

function makeFallbackModel(): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.32, 0.7, 6, 12),
    new THREE.MeshStandardMaterial({ color: 0x4aa3ff, roughness: 0.7 }),
  );
  body.position.y = 0.67;
  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.28, 16, 12),
    new THREE.MeshStandardMaterial({ color: 0xffd7a8, roughness: 0.8 }),
  );
  head.position.y = 1.62;
  body.castShadow = true;
  head.castShadow = true;
  g.add(body, head);
  return g;
}

export class Multiplayer {
  private remotes = new Map<string, Remote>();
  private channel: ParkChannel | null = null;
  private gltf: GLTF | null = null;
  private loader = new GLTFLoader();
  private scene: THREE.Scene;
  private selfKey: string;
  private nick: string;
  private cb: MultiplayerCallbacks;
  private sendAccum = 0;
  private lastSentRide: string | null | undefined = undefined;

  constructor(scene: THREE.Scene, selfKey: string, nick: string, cb: MultiplayerCallbacks) {
    this.scene = scene;
    this.selfKey = selfKey;
    this.nick = nick;
    this.cb = cb;
    this.loader.load(
      './models/character.glb',
      (gltf) => {
        this.gltf = gltf;
        for (const r of this.remotes.values()) this.attachModel(r);
      },
      undefined,
      () => {
        // Модель не загрузилась — у других игроков останутся простые фигурки
      },
    );
  }

  start() {
    this.channel = onlineJoinPark(this.selfKey, this.nick, {
      onState: (p) => this.handleState(p),
      onEmote: (p) => this.handleEmote(p),
      onPresence: (count) => this.cb.onCount(count),
      onStatus: (connected) => this.cb.onConnected(connected),
    });
  }

  stop() {
    this.channel?.leave();
    this.channel = null;
    for (const r of this.remotes.values()) this.removeRemote(r);
    this.remotes.clear();
  }

  sendEmote(emoji: string) {
    this.channel?.sendEmote(emoji);
  }

  // Отправка своего состояния: не чаще 10 раз в секунду; при смене аттракциона — сразу
  updateOwnState(
    dt: number,
    x: number,
    y: number,
    z: number,
    ry: number,
    anim: string,
    ride: string | null,
  ) {
    if (!this.channel) return;
    this.sendAccum += dt;
    const rideChanged = ride !== this.lastSentRide;
    if (this.sendAccum < SEND_INTERVAL && !rideChanged) return;
    this.sendAccum = 0;
    this.lastSentRide = ride;
    this.channel.sendState({ x, y, z, ry, anim, ride });
  }

  update(dt: number, now: number) {
    const k = 1 - Math.exp(-12 * dt);
    for (const r of this.remotes.values()) {
      r.group.position.lerp(r.target, k);
      let d = r.targetYaw - r.group.rotation.y;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      r.group.rotation.y += d * k;
      r.mixer?.update(dt);
      if (r.emote && now > r.emoteUntil) {
        r.group.remove(r.emote);
        disposeSprite(r.emote);
        r.emote = null;
      }
      if (now - r.lastSeen > STALE_MS) {
        this.removeRemote(r);
        this.remotes.delete(r.id);
      }
    }
  }

  private handleState(p: ParkStatePayload) {
    let r = this.remotes.get(p.id);
    if (!r) {
      r = this.createRemote(p);
      this.remotes.set(p.id, r);
    }
    r.nick = p.nick || r.nick;
    r.lastSeen = performance.now();
    r.target.set(p.x, p.y, p.z);
    r.targetYaw = p.ry;
    r.anim = p.anim || 'Man_Idle';
    r.ride = p.ride;
    const label = p.ride ? `${r.nick}\nна «${this.cb.rideName(p.ride)}»` : r.nick;
    if (label !== r.labelText) {
      r.labelText = label;
      const next = makeLabelSprite(label);
      r.group.remove(r.label);
      disposeSprite(r.label);
      r.label = next;
      r.group.add(next);
    }
    this.playRemoteAnim(r, r.anim);
  }

  private handleEmote(p: ParkEmotePayload) {
    const r = this.remotes.get(p.id);
    if (!r) return;
    if (r.emote) {
      r.group.remove(r.emote);
      disposeSprite(r.emote);
    }
    const sprite = makeEmoteSprite(p.emote);
    sprite.position.set(0, 2.85, 0);
    r.group.add(sprite);
    r.emote = sprite;
    r.emoteUntil = performance.now() + EMOTE_TIME * 1000;
  }

  private createRemote(p: ParkStatePayload): Remote {
    const group = new THREE.Group();
    group.position.set(p.x, p.y, p.z);
    group.rotation.y = p.ry;
    const modelGroup = new THREE.Group();
    group.add(modelGroup);
    const labelText = p.nick;
    const label = makeLabelSprite(labelText);
    label.position.set(0, 2.2, 0);
    group.add(label);
    this.scene.add(group);
    const r: Remote = {
      id: p.id,
      group,
      modelGroup,
      label,
      labelText,
      emote: null,
      emoteUntil: 0,
      mixer: null,
      actions: {},
      currentAnim: '',
      target: new THREE.Vector3(p.x, p.y, p.z),
      targetYaw: p.ry,
      anim: p.anim || 'Man_Idle',
      ride: p.ride,
      nick: p.nick,
      lastSeen: performance.now(),
    };
    this.attachModel(r);
    return r;
  }

  private attachModel(r: Remote) {
    r.modelGroup.clear();
    r.mixer = null;
    r.actions = {};
    r.currentAnim = '';
    if (this.gltf) {
      const model = cloneSkeleton(this.gltf.scene);
      model.scale.setScalar(AVATAR_SCALE);
      model.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          o.castShadow = true;
          o.frustumCulled = false;
        }
      });
      r.modelGroup.add(model);
      r.mixer = new THREE.AnimationMixer(model);
      for (const clip of this.gltf.animations) {
        r.actions[clip.name] = r.mixer.clipAction(clip);
      }
      for (const n of ['Man_Idle', 'Man_Walk', 'Man_Run', 'Man_Sitting']) {
        r.actions[n]?.setLoop(THREE.LoopRepeat, Infinity);
      }
    } else {
      r.modelGroup.add(makeFallbackModel());
    }
    this.playRemoteAnim(r, r.anim);
  }

  private playRemoteAnim(r: Remote, name: string) {
    if (!r.mixer || r.currentAnim === name) return;
    const next = r.actions[name] ?? r.actions['Man_Idle'];
    if (!next) return;
    const prev = r.actions[r.currentAnim];
    next.reset().fadeIn(0.15).play();
    if (prev) prev.fadeOut(0.15);
    r.currentAnim = name;
  }

  private removeRemote(r: Remote) {
    this.scene.remove(r.group);
    r.group.remove(r.label);
    disposeSprite(r.label);
    if (r.emote) {
      r.group.remove(r.emote);
      disposeSprite(r.emote);
      r.emote = null;
    }
    // Геометрию и материалы клона не удаляем: они общие с моделью character.glb
  }
}
