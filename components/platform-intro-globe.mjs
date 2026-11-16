/* Responsive pointer-controlled COBE globe for the Hashcod welcome screen. */
import createGlobe from './platform-intro-cobe.mjs';

export function mountGlobe(canvas) {
  const options = { alpha: true, antialias: true };
  if (!canvas.getContext('webgl2', options) && !canvas.getContext('webgl', options)) return null;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let phi = 4.2;
  let theta = 0.22;
  let pointer;
  let frame = 0;
  let previous;
  let stopped = false;

  function dimensions() {
    const size = Math.max(1, canvas.clientWidth);
    const ratio = Math.min(devicePixelRatio || 1, 2);
    return { width: size, height: size, devicePixelRatio: ratio };
  }

  const globe = createGlobe(canvas, {
    ...dimensions(), phi, theta, dark: 0, diffuse: 1.3, mapSamples: 16000,
    mapBrightness: 2.5, mapBaseBrightness: 0.05, baseColor: [0.95, 0.95, 0.95],
    markerColor: [0.08, 0.08, 0.08], glowColor: [1, 1, 1], markerElevation: 0, context: options,
    markers: [
      { location: [18.49, -69.93], size: 0.08 },
      { location: [40.71, -74.01], size: 0.045 },
      { location: [51.51, -0.13], size: 0.045 },
      { location: [-23.55, -46.63], size: 0.045 },
      { location: [35.68, 139.69], size: 0.045 },
    ],
  });

  function tick(time) {
    frame = 0;
    if (stopped || motion.matches || document.hidden) return;
    if (previous !== undefined && !pointer) phi += Math.min(time - previous, 32) * 0.00032;
    previous = time;
    globe.update({ phi, theta });
    frame = requestAnimationFrame(tick);
  }

  function restart() {
    cancelAnimationFrame(frame);
    frame = 0;
    previous = undefined;
    if (!stopped && !motion.matches && !document.hidden) frame = requestAnimationFrame(tick);
  }

  function down(event) {
    if (!event.isPrimary || event.button !== 0) return;
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    canvas.setPointerCapture(event.pointerId);
    canvas.classList.add('is-dragging');
  }

  function move(event) {
    if (pointer?.id !== event.pointerId) return;
    phi += (event.clientX - pointer.x) * 0.008;
    theta = Math.max(-1.15, Math.min(1.15, theta + (event.clientY - pointer.y) * 0.008));
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    globe.update({ phi, theta });
  }

  function release(event) {
    if (pointer?.id !== event.pointerId) return;
    pointer = undefined;
    canvas.classList.remove('is-dragging');
  }

  function keydown(event) {
    const step = 0.14;
    switch (event.key) {
      case 'ArrowLeft': phi -= step; break;
      case 'ArrowRight': phi += step; break;
      case 'ArrowUp': theta = Math.max(-1.15, theta - step); break;
      case 'ArrowDown': theta = Math.min(1.15, theta + step); break;
      default: return;
    }
    event.preventDefault();
    globe.update({ phi, theta });
  }

  const events = { keydown, pointerdown: down, pointermove: move, pointerup: release, pointercancel: release, lostpointercapture: release };
  for (const [name, handler] of Object.entries(events)) canvas.addEventListener(name, handler);
  const resize = new ResizeObserver(() => globe.update(dimensions()));
  resize.observe(canvas);
  document.addEventListener('visibilitychange', restart);
  motion.addEventListener('change', restart);
  canvas.classList.add('is-rendering');
  canvas.tabIndex = 0;
  canvas.removeAttribute('aria-hidden');
  restart();

  return {
    stop() {
      stopped = true;
      cancelAnimationFrame(frame);
      resize.disconnect();
      document.removeEventListener('visibilitychange', restart);
      motion.removeEventListener('change', restart);
      for (const [name, handler] of Object.entries(events)) canvas.removeEventListener(name, handler);
      globe.destroy();
    },
  };
}
