// Shared interaction controller for the 20 original Anatomy objects (center-empty-state-build/anatomy-objects/).
// Pattern distilled from how wheresryan22/anatomy's own examples (dial-indicator, push-button) drive a single
// moving part: a pointer position maps to a target value in [0,1], a critically-damped spring eases the
// current value toward it every animation frame, and the caller repaints from that value. Reused across every
// object here instead of being re-derived 20 times, but the spring math itself is the same real technique.
export function springController({ container, mode = 'press', onUpdate, stiffness = 420, damping = 26 }) {
  let value = 0, rate = 0, target = 0, frame = 0, last = 0, touring = false, visible = true;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');

  function tick(now) {
    const dt = last ? Math.min((now - last) / 1000, 1 / 30) : 1 / 60;
    last = now;
    const calm = reduce.matches;
    const drag = calm ? 2 * Math.sqrt(stiffness) : damping;
    for (let i = 0; i < 4; i++) {
      rate += ((target - value) * stiffness - rate * drag) * dt / 4;
      value += rate * dt / 4;
    }
    if (Math.abs(target - value) < 0.002 && Math.abs(rate) < 0.002) { value = target; rate = 0; }
    onUpdate(value);
    const settled = value === target && rate === 0;
    frame = visible && !settled ? requestAnimationFrame(tick) : 0;
  }
  function run() { if (!frame && visible) { last = 0; frame = requestAnimationFrame(tick); } }
  function setTarget(next) { target = Math.max(0, Math.min(1, next)); run(); }

  if (mode === 'press') {
    const press = () => setTarget(1);
    const release = () => setTarget(0);
    container.addEventListener('pointerdown', press);
    container.addEventListener('pointerup', release);
    container.addEventListener('pointerleave', release);
    container.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); press(); } });
    container.addEventListener('keyup', e => { if (e.key === ' ' || e.key === 'Enter') release(); });
  } else {
    container.addEventListener('pointermove', e => {
      const box = container.getBoundingClientRect();
      setTarget((e.clientX - box.left) / box.width);
    });
    container.addEventListener('pointerleave', () => setTarget(0));
  }
  const observer = new IntersectionObserver(entries => { visible = entries[entries.length - 1].isIntersecting; if (visible) run(); }, { rootMargin: '120px 0px' });
  observer.observe(container);
  onUpdate(0);
  return { destroy: () => { observer.disconnect(); if (frame) cancelAnimationFrame(frame); } };
}
