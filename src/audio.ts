// Звук без внешних файлов: фоновая музыка, звуки аттракционов и кнопок
// создаются в браузере через Web Audio API.

type LoopType = 'none' | 'carousel' | 'wheel' | 'coaster' | 'haunted';

const MIDI = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
const STEP = 0.21;

// Мелодии в нотах MIDI (0 — пауза)
const PARK_MELODY = [
  72, 76, 79, 76, 77, 81, 79, 76, 74, 77, 81, 79, 76, 74, 72, 0,
  72, 76, 79, 84, 83, 79, 81, 76, 77, 74, 71, 74, 72, 0, 76, 0,
];
const PARK_BASS = [48, 43, 45, 48];
const CAROUSEL_MELODY = [
  76, 79, 84, 79, 76, 79, 74, 76, 77, 76, 74, 72,
  71, 74, 79, 74, 71, 74, 72, 76, 79, 84, 88, 84,
];
const CAROUSEL_BASS = [60, 55, 67, 60];

export class SoundManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private muted = false;
  private loopType: LoopType = 'none';
  private loopNodes: AudioNode[] = [];
  private rumbleGain: GainNode | null = null;
  private coasterSpeed = 0;
  private step = 0;
  private nextTime = 0;

  constructor() {
    this.muted = localStorage.getItem('park_sound') === 'off';
  }

  get isMuted(): boolean {
    return this.muted;
  }

  // Вызывается при первом действии игрока: браузеры не дают звук до клика или тапа
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    this.ctx = new Ctor();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    this.master.connect(this.ctx.destination);

    const len = Math.floor(this.ctx.sampleRate * 1.2);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;
    this.nextTime = this.ctx.currentTime + 0.1;
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    localStorage.setItem('park_sound', muted ? 'off' : 'on');
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(muted ? 0 : 0.9, this.ctx.currentTime, 0.05);
    }
  }

  private tone(
    freq: number,
    dur: number,
    type: OscillatorType,
    vol: number,
    when = 0,
    slideTo?: number,
  ) {
    if (!this.ctx || !this.master) return;
    const t0 = this.ctx.currentTime + when;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freq), t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  private noise(dur: number, vol: number, freqFrom: number, freqTo: number, when = 0) {
    if (!this.ctx || !this.master || !this.noiseBuf) return;
    const t0 = this.ctx.currentTime + when;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 1.2;
    filter.frequency.setValueAtTime(freqFrom, t0);
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqTo), t0 + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + Math.min(0.06, dur / 3));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter).connect(g).connect(this.master);
    src.start(t0);
    src.stop(t0 + dur + 0.05);
  }

  // ---------- Короткие звуки ----------
  playClick() {
    this.tone(620, 0.07, 'square', 0.05);
  }

  playCoin() {
    this.tone(1320, 0.08, 'sine', 0.09);
    this.tone(1760, 0.14, 'sine', 0.09, 0.07);
  }

  playBonus() {
    [72, 76, 79, 84].forEach((m, i) => this.tone(MIDI(m), 0.18, 'triangle', 0.09, i * 0.09));
  }

  playBoost() {
    this.tone(220, 0.28, 'sawtooth', 0.07, 0, 720);
    this.noise(0.35, 0.16, 400, 2400);
    this.tone(MIDI(88), 0.18, 'sine', 0.08, 0.05);
  }

  playCatch() {
    this.tone(760, 0.32, 'triangle', 0.09, 0, 240);
    this.tone(1320, 0.16, 'sine', 0.08, 0.06);
  }

  playShot() {
    this.tone(900, 0.07, 'square', 0.06, 0, 220);
    this.noise(0.12, 0.12, 1400, 300);
  }

  playMiss() {
    this.tone(190, 0.16, 'sawtooth', 0.06, 0, 130);
  }

  playFinish() {
    [72, 76, 79, 84, 88].forEach((m, i) => this.tone(MIDI(m), 0.22, 'triangle', 0.08, i * 0.1));
  }

  playStand() {
    this.tone(520, 0.12, 'triangle', 0.06, 0, 360);
  }

  // ---------- Фоновые петли аттракционов ----------
  private clearLoop() {
    for (const n of this.loopNodes) {
      const stoppable = n as unknown as { stop?: (t?: number) => void };
      try {
        stoppable.stop?.();
      } catch {
        // узел уже остановлен
      }
      try {
        n.disconnect();
      } catch {
        // уже отключён
      }
    }
    this.loopNodes = [];
    this.rumbleGain = null;
  }

  startCarousel() {
    if (!this.ctx) return;
    this.clearLoop();
    this.loopType = 'carousel';
    this.step = 0;
  }

  startWheel() {
    if (!this.ctx) return;
    this.clearLoop();
    this.loopType = 'wheel';
    this.step = 0;
  }

  startCoaster() {
    if (!this.ctx || !this.master || !this.noiseBuf) return;
    this.clearLoop();
    this.loopType = 'coaster';
    this.coasterSpeed = 4;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 240;
    const g = this.ctx.createGain();
    g.gain.value = 0.05;
    src.connect(filter).connect(g).connect(this.master);
    src.start();
    this.loopNodes.push(src, filter, g);
    this.rumbleGain = g;
  }

  setCoasterSpeed(speed: number) {
    this.coasterSpeed = speed;
  }

  startHaunted() {
    if (!this.ctx || !this.master) return;
    this.clearLoop();
    this.loopType = 'haunted';
    this.step = 0;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 180;
    const g = this.ctx.createGain();
    g.gain.value = 0.12;
    for (const f of [55, 58.5]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = f;
      osc.connect(filter);
      osc.start();
      this.loopNodes.push(osc);
    }
    filter.connect(g).connect(this.master);
    this.loopNodes.push(filter, g);
  }

  stopRideLoop() {
    this.clearLoop();
    this.loopType = 'none';
  }

  // ---------- Планировщик музыки: вызывается каждый кадр ----------
  update(dt: number) {
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    if (this.rumbleGain) {
      const target = 0.03 + this.coasterSpeed * 0.012;
      this.rumbleGain.gain.setTargetAtTime(target, now, 0.15);
    }
    if (this.nextTime < now) this.nextTime = now + 0.05;
    while (this.nextTime < now + 0.35) {
      this.scheduleStep(this.nextTime);
      this.nextTime += STEP;
    }
    void dt;
  }

  private scheduleStep(time: number) {
    if (!this.ctx || !this.master) return;
    const when = Math.max(0, time - this.ctx.currentTime);
    const step = this.step++;

    if (this.loopType === 'coaster' || this.loopType === 'haunted') {
      if (step % 12 === 0) this.noise(0.5, 0.02, 300, 150, when);
      return;
    }

    if (this.loopType === 'carousel') {
      const m = CAROUSEL_MELODY[step % CAROUSEL_MELODY.length];
      if (m) this.tone(MIDI(m), 0.2, 'triangle', 0.07, when);
      if (step % 6 === 0) this.tone(MIDI(CAROUSEL_BASS[(step / 6) % CAROUSEL_BASS.length]), 0.4, 'sine', 0.08, when);
      if (step % 6 === 3) this.tone(1200, 0.02, 'square', 0.02, when);
      return;
    }

    if (this.loopType === 'wheel') {
      if (step % 3 === 0) {
        this.tone(95, 0.22, 'sawtooth', 0.05, when, 62);
        this.tone(620, 0.1, 'sine', 0.025, when, 470);
      }
      return;
    }

    // Обычная фоновая музыка парка
    const m = PARK_MELODY[step % PARK_MELODY.length];
    if (m) this.tone(MIDI(m), 0.2, 'triangle', 0.05, when);
    if (step % 8 === 0) {
      this.tone(MIDI(PARK_BASS[(step / 8) % PARK_BASS.length]), 0.5, 'sine', 0.06, when);
    }
  }
}

export const sound = new SoundManager();
