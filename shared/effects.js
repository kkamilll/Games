'use strict';

// Sound effects (Web Audio API) and confetti, shared by all games.

class SoundPlayer {
  constructor(storageKey) {
    this.storageKey = storageKey;
    this.ctx = null;
    try {
      this.muted = localStorage.getItem(storageKey) === 'true';
    } catch {
      this.muted = false;
    }
  }

  /** Browsers only allow audio after a user gesture, so call this from click handlers. */
  unlock() {
    if (this.muted) return null;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!this.ctx && AudioContextClass) this.ctx = new AudioContextClass();
    if (this.ctx?.state === 'suspended') this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  toggle() {
    this.muted = !this.muted;
    try {
      localStorage.setItem(this.storageKey, String(this.muted));
    } catch { /* storage blocked: the setting lasts until the page is closed */ }
    return this.muted;
  }

  /**
   * Plays a list of tones: { freq, at, length, wave, volume }.
   * freq is a number, or an array of pitches to slide through.
   */
  play(tones) {
    const ctx = this.unlock();
    if (!ctx) return;
    for (const { freq, at = 0, length = 0.2, wave = 'triangle', volume = 0.1 } of tones) {
      const start = ctx.currentTime + at;
      const pitches = [freq].flat();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = wave;
      osc.frequency.setValueAtTime(pitches[0], start);
      pitches.slice(1).forEach((pitch, i) => {
        osc.frequency.exponentialRampToValueAtTime(pitch, start + (length * (i + 1)) / (pitches.length - 1));
      });
      gain.gain.setValueAtTime(volume, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + length);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + length + 0.02);
    }
  }
}

/** Builds one tone per note, each starting `step` seconds after the previous one. */
function arpeggio(notes, step, options) {
  return notes.map((freq, i) => ({ freq, at: i * step, ...options }));
}

class Confetti {
  constructor(canvas, colors) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.colors = colors;
    this.frameId = null;
    window.addEventListener('resize', () => {
      if (this.frameId) this.resize();
    });
  }

  resize() {
    this.canvas.width = window.innerWidth;
    this.canvas.height = window.innerHeight;
  }

  start(durationMs = 5000) {
    this.stop();
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    this.resize();

    const { ctx, canvas, colors } = this;
    const pieces = Array.from({ length: 130 }, () => ({
      x: Math.random() * canvas.width,
      y: Math.random() * -canvas.height,
      size: 5 + Math.random() * 7,
      color: colors[Math.floor(Math.random() * colors.length)],
      angle: Math.random() * Math.PI * 2,
      vx: (Math.random() - 0.5) * 3,
      vy: 2.5 + Math.random() * 4,
      spin: (Math.random() - 0.5) * 0.2
    }));
    const endsAt = performance.now() + durationMs;

    const draw = () => {
      const refill = performance.now() < endsAt;
      let visible = false;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const p of pieces) {
        p.x += p.vx;
        p.y += p.vy;
        p.angle += p.spin;
        if (p.y > canvas.height + 20) {
          if (!refill) continue;
          p.y = -20;
          p.x = Math.random() * canvas.width;
        }
        visible = true;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
        ctx.restore();
      }
      if (visible) this.frameId = requestAnimationFrame(draw);
      else this.stop();
    };
    this.frameId = requestAnimationFrame(draw);
  }

  stop() {
    cancelAnimationFrame(this.frameId);
    this.frameId = null;
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }
}
