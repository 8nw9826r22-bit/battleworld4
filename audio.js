// Procedural Web Audio: every sound is synthesised. Initialised on the first user gesture (iOS requirement).
import { prefs } from './settings.js';

class Audio {
  constructor() { this.ctx = null; this.last = {}; this.musicOn = false; this.loopTimer = 0; this.step = 0; this.flameNode = null; }
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain(); this.master.connect(this.ctx.destination);
    this.sfx = this.ctx.createGain(); this.sfx.connect(this.master);
    this.mus = this.ctx.createGain(); this.mus.gain.value = 0.18; this.mus.connect(this.master);
    const len = this.ctx.sampleRate * 1.0;
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.apply();
  }
  apply() {
    if (!this.ctx) return;
    this.master.gain.value = prefs.volume;
    this.sfx.gain.value = prefs.sfx ? 1 : 0;
    this.mus.gain.value = prefs.music ? 0.16 : 0;
  }
  ok(name, gap = 0.03) {
    if (!this.ctx || !prefs.sfx || prefs.volume <= 0) return false;
    const t = this.ctx.currentTime;
    if (this.last[name] && t - this.last[name] < gap) return false;
    this.last[name] = t; return true;
  }
  tone(freq, dur, type = 'sine', vol = 0.2, slide = 0, delay = 0, dest = null) {
    const c = this.ctx, t = c.currentTime + delay;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq * slide), t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(dest || this.sfx); o.start(t); o.stop(t + dur + 0.02);
  }
  noiseBurst(dur, vol, filt = 'bandpass', freq = 1500, q = 1, delay = 0, slideTo = 0) {
    const c = this.ctx, t = c.currentTime + delay;
    const s = c.createBufferSource(); s.buffer = this.noise;
    const f = c.createBiquadFilter(); f.type = filt; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
    if (slideTo) f.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.sfx);
    s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.02);
  }
  play(name, opt = {}) {
    if (!this.ok(name, opt.gap ?? GAPS[name] ?? 0.03)) return;
    switch (name) {
      case 'pop': this.tone(520 + Math.random() * 200, 0.07, 'triangle', 0.12, 1.6); break;
      case 'click': this.tone(900, 0.04, 'square', 0.05, 0.8); break;
      case 'rifle': this.noiseBurst(0.07, 0.18, 'bandpass', 1800, 0.8); this.tone(160, 0.05, 'square', 0.05, 0.5); break;
      case 'pistol': this.noiseBurst(0.05, 0.1, 'bandpass', 2400, 1); break;
      case 'sniper': this.noiseBurst(0.25, 0.35, 'lowpass', 2600, 0.7, 0, 300); this.tone(90, 0.3, 'sine', 0.3, 0.4); break;
      case 'clink': this.tone(1800 + Math.random() * 600, 0.08, 'triangle', 0.08, 0.7); this.noiseBurst(0.04, 0.06, 'highpass', 4000); break;
      case 'arrow': this.noiseBurst(0.18, 0.08, 'bandpass', 3000, 2, 0, 900); break;
      case 'flame': this.noiseBurst(0.22, 0.1, 'lowpass', 900, 0.6, 0, 400); break;
      case 'thump': this.tone(140, 0.12, 'sine', 0.2, 0.5); break;
      case 'explosion': this.noiseBurst(0.6, 0.45, 'lowpass', 1200, 0.5, 0, 80); this.tone(70, 0.5, 'sine', 0.4, 0.4); break;
      case 'splash': this.noiseBurst(0.18, 0.08, 'bandpass', 900, 1.5, 0, 2400); break;
      case 'hiss': this.noiseBurst(0.3, 0.05, 'highpass', 5000); break;
      case 'beep': this.tone(1400, 0.08, 'square', 0.1); this.tone(1400, 0.08, 'square', 0.1, 0, 0.12); break;
      case 'death': this.tone(420 + Math.random() * 120, 0.16, 'triangle', 0.07, 0.4); break;
      case 'flagPickup': [523, 659, 784].forEach((f, k) => this.tone(f, 0.14, 'square', 0.1, 0, k * 0.08)); break;
      case 'flagReturn': [784, 659, 523].forEach((f, k) => this.tone(f, 0.14, 'triangle', 0.12, 0, k * 0.08)); break;
      case 'capture': [523, 659, 784, 1047, 784, 1047].forEach((f, k) => this.tone(f, 0.22, 'square', 0.12, 0, k * 0.12)); break;
      case 'horn-attack': this.tone(220, 0.45, 'sawtooth', 0.12, 1.5); this.tone(330, 0.45, 'sawtooth', 0.08, 1.5, 0.05); break;
      case 'horn-defence': this.tone(196, 0.6, 'square', 0.09); this.tone(247, 0.6, 'square', 0.07); this.tone(294, 0.6, 'square', 0.06); break;
      case 'horn-regroup': this.tone(392, 0.25, 'triangle', 0.14, 0.75); this.tone(294, 0.35, 'triangle', 0.12, 0.75, 0.22); break;
      case 'denied': this.tone(110, 0.22, 'sawtooth', 0.14, 0.9); break;
      case 'heal': this.tone(1320 + Math.random() * 300, 0.18, 'sine', 0.05); break;
      case 'count': this.tone(660, 0.14, 'square', 0.12); break;
      case 'fight': this.tone(880, 0.4, 'square', 0.14); this.tone(1320, 0.4, 'square', 0.08); break;
      case 'win': [523, 659, 784, 659, 784, 1047].forEach((f, k) => this.tone(f, 0.25, 'triangle', 0.14, 0, k * 0.14)); break;
      case 'lock': this.tone(330, 0.1, 'square', 0.1); this.tone(660, 0.16, 'square', 0.1, 0, 0.08); break;
    }
  }
  // tiny chiptune loop
  music(on) {
    if (!this.ctx) return;
    if (on && !this.musicOn) {
      this.musicOn = true;
      const notes = [0, 3, 7, 10, 7, 3, 0, 5, 8, 12, 8, 5, -2, 2, 5, 9];
      const bass = [0, 0, 5, 5, -2, -2, 3, 3];
      let next = this.ctx.currentTime + 0.1;
      this.loopTimer = setInterval(() => {
        if (!this.ctx) return;
        while (next < this.ctx.currentTime + 0.3) {
          const st = this.step++;
          const base = 220 * Math.pow(2, notes[st % 16] / 12);
          const d = next - this.ctx.currentTime;
          this.tone(base * 2, 0.12, 'triangle', 0.05, 0, d, this.mus);
          if (st % 2 === 0) this.tone(110 * Math.pow(2, bass[(st >> 1) % 8] / 12), 0.22, 'square', 0.035, 0, d, this.mus);
          next += 0.16;
        }
      }, 100);
    } else if (!on && this.musicOn) { this.musicOn = false; clearInterval(this.loopTimer); }
  }
}
const GAPS = { rifle: 0.035, sniper: 0.08, clink: 0.05, arrow: 0.06, flame: 0.12, explosion: 0.08, death: 0.05, splash: 0.15, heal: 0.25, pop: 0.03 };
export const audio = new Audio();

// Map simulation events to sounds
export function eventSound(ev) {
  switch (ev.t) {
    case 'shot': audio.play(ev.k === 'sniper' ? 'sniper' : ev.k === 'pistol' ? 'pistol' : 'rifle'); break;
    case 'slash': audio.play('clink'); break;
    case 'throw': audio.play('thump'); break;
    case 'arrow': audio.play('arrow'); break;
    case 'flame': audio.play('flame'); break;
    case 'treeDown': audio.play('hiss'); break;
    case 'explode': audio.play('explosion'); break;
    case 'death': audio.play('death'); break;
    case 'mineClick': audio.play('beep'); break;
    case 'flagPickup': audio.play('flagPickup'); break;
    case 'flagReturn': audio.play('flagReturn'); break;
    case 'capture': audio.play('capture'); break;
    case 'heal': audio.play('heal'); break;
    case 'steam': audio.play('hiss'); break;
    case 'stance': audio.play('horn-' + ev.name); break;
  }
}
