/**
 * Pull Cord physics & Web Audio engine for the interactive theme pull-switch.
 *
 * - Verlet chain of points hanging from the mount with a weighted turned bead at the tip.
 * - Dragging past the click threshold snaps the switch over once per pull, emitting a
 *   synthesized latch click; releasing reels the cord back in with damped spring bounce
 *   and a lighter release tick.
 * - Tapping the bead or pressing Enter/Space runs a smooth automatic pull-and-release.
 * - Brushing the pointer past the cord gently pushes nearby segments so it sways.
 */

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const f1 = (v) => (Math.round(v * 10) / 10).toString();

class CordSound {
  constructor() {
    this.ctx = null;
  }

  ensureContext() {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      try {
        this.ctx = new AudioCtx();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  click(isOn) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // 1. Crisp plastic/metal latch transient (short filtered noise burst)
    const bufferLen = Math.max(1, Math.floor(ctx.sampleRate * 0.014));
    const noiseBuf = ctx.createBuffer(1, bufferLen, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < bufferLen; i++) {
      const env = Math.pow(1 - i / bufferLen, 2.4);
      data[i] = (Math.random() * 2 - 1) * env;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(isOn ? 2350 : 1850, now);
    filter.Q.setValueAtTime(1.8, now);
    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.24, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.015);
    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(ctx.destination);
    noise.start(now);

    // 2. Subtle switch housing knock (slightly distinct pitch for on vs off)
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'triangle';
    const baseFreq = isOn ? 560 : 420;
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.42, now + 0.036);
    oscGain.gain.setValueAtTime(0.14, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.038);
    osc.connect(oscGain);
    oscGain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.042);
  }

  release(isOn) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    const freq = isOn ? 780 : 620;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.55, now + 0.022);
    gain.gain.setValueAtTime(0.06, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.024);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.028);
  }

  destroy() {
    if (this.ctx && typeof this.ctx.close === 'function') {
      this.ctx.close().catch(() => {});
    }
    this.ctx = null;
  }
}

export class PullCord {
  constructor(root, options = {}) {
    this.root = root;
    this.length = Math.max(56, Number(options.length) || 140);
    this.soundEnabled = options.sound !== false;
    this.onChange = typeof options.onChange === 'function' ? options.onChange : null;

    this.btn = root.querySelector('.pcd-pull');
    this.hitPath = root.querySelector('.pcd-hit');
    this.cordPath = root.querySelector('.pcd-cord');
    this.twistPath = root.querySelector('.pcd-twist');
    this.svg = root.querySelector('.pcd-svg');

    this.sound = new CordSound();
    this.ac = new AbortController();

    this.segments = 10;
    this.nodes = [];
    for (let i = 0; i <= this.segments; i++) {
      const y = (this.length * i) / this.segments;
      this.nodes.push({ x: 0, y, ox: 0, oy: y });
    }

    this.draw = 0;
    this.drawVel = 0;
    this.triggerThreshold = Math.min(34, Math.max(22, this.length * 0.28));
    this.maxDraw = Math.min(68, Math.max(42, this.length * 0.52));

    this.dragging = false;
    this.dragPointerId = null;
    this.dragStartClientX = 0;
    this.dragStartClientY = 0;
    this.dragMoved = false;
    this.flippedDuringPull = false;
    this.targetX = 0;
    this.targetY = this.length;

    this.autoPullState = null; // { phase: 'down' | 'up', start: number }
    this.lastBrushX = null;
    this.lastBrushY = null;
    this.rafId = 0;
    this.destroyed = false;

    this.reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    this.bindEvents();
    this.render();
  }

  set(patch = {}) {
    if (typeof patch.sound === 'boolean') {
      this.soundEnabled = patch.sound;
    }
  }

  getChecked() {
    return this.btn?.getAttribute('aria-checked') === 'true';
  }

  flipSwitch() {
    const next = !this.getChecked();
    if (this.btn) {
      this.btn.setAttribute('aria-checked', String(next));
    }
    if (this.soundEnabled) {
      this.sound.click(next);
    }
    this.onChange?.(next);
  }

  getAnchorOrigin() {
    const rect = this.root.getBoundingClientRect();
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + 6,
    };
  }

  wake() {
    if (this.destroyed || this.rafId) return;
    this.rafId = window.requestAnimationFrame(() => this.tick());
  }

  triggerAutoPull() {
    if (this.destroyed) return;
    if (this.reducedMotion) {
      this.flipSwitch();
      this.render();
      return;
    }
    this.autoPullState = {
      phase: 'down',
      start: performance.now(),
      flipped: false,
    };
    this.wake();
  }

  bindEvents() {
    const signal = this.ac.signal;

    const onPointerDown = (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      event.preventDefault();
      this.autoPullState = null;
      this.dragging = true;
      this.dragPointerId = event.pointerId;
      this.dragStartClientX = event.clientX;
      this.dragStartClientY = event.clientY;
      this.dragMoved = false;
      this.flippedDuringPull = false;
      this.root.classList.add('is-dragging');
      try {
        (this.btn || this.root).setPointerCapture?.(event.pointerId);
      } catch {
        // Ignore capture failure on synthetic pointers.
      }
      this.updateDragTarget(event.clientX, event.clientY);
      this.wake();
    };

    const onPointerMove = (event) => {
      if (this.dragging && (this.dragPointerId === null || event.pointerId === this.dragPointerId)) {
        const dx = event.clientX - this.dragStartClientX;
        const dy = event.clientY - this.dragStartClientY;
        if (Math.hypot(dx, dy) > 5) {
          this.dragMoved = true;
        }
        this.updateDragTarget(event.clientX, event.clientY);
        this.wake();
        return;
      }

      // Gentle brush-past sway when pointer crosses near the hanging cord
      if (event.pointerType === 'mouse' && !this.reducedMotion) {
        this.handleBrush(event.clientX, event.clientY);
      }
    };

    const onPointerUp = (event) => {
      if (!this.dragging) return;
      if (this.dragPointerId !== null && event.pointerId !== this.dragPointerId) return;
      this.dragging = false;
      this.root.classList.remove('is-dragging');
      try {
        (this.btn || this.root).releasePointerCapture?.(event.pointerId);
      } catch {
        // Ignore release errors.
      }
      this.dragPointerId = null;

      if (!this.dragMoved && !this.flippedDuringPull) {
        this.triggerAutoPull();
        return;
      }
      if (this.flippedDuringPull && this.soundEnabled) {
        this.sound.release(this.getChecked());
      }
      // Small elastic upward kick on release
      this.drawVel -= Math.min(8, this.draw * 0.14);
      this.wake();
    };

    const onKeyDown = (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        this.triggerAutoPull();
      }
    };

    if (this.btn) {
      this.btn.addEventListener('pointerdown', onPointerDown, { signal });
      this.btn.addEventListener('keydown', onKeyDown, { signal });
    }
    if (this.hitPath) {
      this.hitPath.addEventListener('pointerdown', onPointerDown, { signal });
    }
    window.addEventListener('pointermove', onPointerMove, { signal, passive: true });
    window.addEventListener('pointerup', onPointerUp, { signal });
    window.addEventListener('pointercancel', onPointerUp, { signal });
  }

  updateDragTarget(clientX, clientY) {
    const anchor = this.getAnchorOrigin();
    const relX = clamp(clientX - anchor.x, -76, 76);
    const relY = clamp(clientY - anchor.y, 24, this.length + this.maxDraw);
    this.targetX = relX;
    this.targetY = relY;

    const desiredDraw = clamp(Math.hypot(relX, relY) - this.length, 0, this.maxDraw);
    this.draw += (desiredDraw - this.draw) * 0.45;

    if (!this.flippedDuringPull && this.draw >= this.triggerThreshold) {
      this.flippedDuringPull = true;
      this.flipSwitch();
    }
  }

  handleBrush(clientX, clientY) {
    const prevX = this.lastBrushX;
    const prevY = this.lastBrushY;
    this.lastBrushX = clientX;
    this.lastBrushY = clientY;
    if (prevX === null || prevY === null) return;

    const vx = clamp(clientX - prevX, -28, 28);
    if (Math.abs(vx) < 1.2) return;

    const anchor = this.getAnchorOrigin();
    const relX = clientX - anchor.x;
    const relY = clientY - anchor.y;
    if (relY < 8 || relY > this.length + 34 || Math.abs(relX) > 36) return;

    let pushed = false;
    for (let i = 2; i <= this.segments; i++) {
      const node = this.nodes[i];
      const dist = Math.hypot(relX - node.x, relY - node.y);
      if (dist < 26) {
        const strength = (1 - dist / 26) * 0.24;
        node.ox -= vx * strength;
        pushed = true;
      }
    }
    if (pushed) {
      this.wake();
    }
  }

  tick() {
    this.rafId = 0;
    if (this.destroyed) return;

    const now = performance.now();

    // Auto-pull animation (tap or keyboard Enter/Space)
    if (this.autoPullState) {
      const elapsed = now - this.autoPullState.start;
      if (this.autoPullState.phase === 'down') {
        const t = clamp(elapsed / 145, 0, 1);
        const eased = 1 - Math.pow(1 - t, 3);
        const targetDraw = this.triggerThreshold + 10;
        this.draw = targetDraw * eased;
        const tip = this.nodes[this.segments];
        tip.y = this.length + this.draw;
        tip.oy = tip.y;
        if (t >= 1) {
          if (!this.autoPullState.flipped) {
            this.autoPullState.flipped = true;
            this.flipSwitch();
          }
          this.autoPullState.phase = 'up';
          this.autoPullState.start = now;
          this.drawVel = -5.5;
          // Give a tiny playful sway on rebound
          this.nodes[this.segments].ox += (Math.random() > 0.5 ? 1 : -1) * 1.4;
          if (this.soundEnabled) {
            this.sound.release(this.getChecked());
          }
        }
      } else {
        this.autoPullState = null;
      }
    }

    // Spring-reel retraction when not dragging and not in downward auto-pull
    if (!this.dragging && (!this.autoPullState || this.autoPullState.phase !== 'down')) {
      const springForce = -this.draw * 0.22;
      this.drawVel = (this.drawVel + springForce) * 0.76;
      this.draw += this.drawVel;
      if (this.draw < -8) {
        this.draw = -8;
        this.drawVel *= -0.35;
      }
    }

    const totalLen = Math.max(40, this.length + this.draw);
    const segLen = totalLen / this.segments;

    // Verlet integration
    for (let i = 1; i <= this.segments; i++) {
      const n = this.nodes[i];
      const vx = (n.x - n.ox) * 0.965;
      const vy = (n.y - n.oy) * 0.955;
      n.ox = n.x;
      n.oy = n.y;
      const gravity = i === this.segments ? 1.55 : 0.72;
      n.x += vx;
      n.y += vy + gravity;
    }

    // Pin tip while dragging
    if (this.dragging) {
      const tip = this.nodes[this.segments];
      tip.x += (this.targetX - tip.x) * 0.55;
      tip.y += (this.targetY - tip.y) * 0.55;
      tip.ox = tip.x;
      tip.oy = tip.y;
    }

    // Relax distance constraints
    for (let iter = 0; iter < 8; iter++) {
      this.nodes[0].x = 0;
      this.nodes[0].y = 0;
      for (let i = 0; i < this.segments; i++) {
        const a = this.nodes[i];
        const b = this.nodes[i + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 0.0001;
        const diff = (dist - segLen) / dist;
        if (i === 0) {
          b.x -= dx * diff;
          b.y -= dy * diff;
        } else if (this.dragging && i + 1 === this.segments) {
          a.x += dx * diff;
          a.y += dy * diff;
        } else {
          a.x += dx * diff * 0.5;
          a.y += dy * diff * 0.5;
          b.x -= dx * diff * 0.5;
          b.y -= dy * diff * 0.5;
        }
      }
    }

    this.render();

    // Compute remaining kinetic energy so we stop RAF cleanly when settled
    let energy = Math.abs(this.draw) + Math.abs(this.drawVel);
    for (let i = 1; i <= this.segments; i++) {
      const n = this.nodes[i];
      energy += Math.abs(n.x - n.ox) + Math.abs(n.y - n.oy) + Math.abs(n.x) * 0.03;
    }
    if (this.dragging || this.autoPullState || energy > 0.06) {
      this.wake();
    } else {
      // Snap cleanly to rest
      this.draw = 0;
      this.drawVel = 0;
      for (let i = 0; i <= this.segments; i++) {
        const y = (this.length * i) / this.segments;
        this.nodes[i].x = 0;
        this.nodes[i].y = y;
        this.nodes[i].ox = 0;
        this.nodes[i].oy = y;
      }
      this.render();
    }
  }

  render() {
    const pts = this.nodes;
    let d = `M${f1(pts[0].x)} ${f1(pts[0].y)}`;
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i].x + pts[i + 1].x) * 0.5;
      const my = (pts[i].y + pts[i + 1].y) * 0.5;
      d += ` Q${f1(pts[i].x)} ${f1(pts[i].y)} ${f1(mx)} ${f1(my)}`;
    }
    const last = pts[pts.length - 1];
    d += ` L${f1(last.x)} ${f1(last.y)}`;

    if (this.hitPath) this.hitPath.setAttribute('d', d);
    if (this.cordPath) this.cordPath.setAttribute('d', d);
    if (this.twistPath) {
      this.twistPath.setAttribute('d', d);
      this.twistPath.setAttribute('stroke-dashoffset', f1(-this.draw * 1.4));
    }

    if (this.btn) {
      const prev = pts[pts.length - 2];
      const angleRad = Math.atan2(last.x - prev.x, Math.max(1, last.y - prev.y));
      const angleDeg = clamp((-angleRad * 180) / Math.PI, -42, 42);
      this.btn.style.transform = `translate3d(calc(-50% + ${f1(last.x)}px), ${f1(last.y)}px, 0) rotate(${f1(angleDeg)}deg)`;
    }
  }

  destroy() {
    this.destroyed = true;
    this.ac.abort();
    if (this.rafId) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.sound.destroy();
  }
}
