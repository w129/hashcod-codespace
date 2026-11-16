import { dots, destinations } from './platform-intro-map-data.mjs';

const namespace = 'http://www.w3.org/2000/svg';

function svgNode(tag, attributes) {
  const element = document.createElementNS(namespace, tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

export function mountMap(stage) {
  const svg = svgNode('svg', { class: 'hpi-world', viewBox: '0 0 150 75', 'aria-label': 'Mapa mundial de Tokenization' });
  svg.append(svgNode('path', { class: 'hpi-world-dots', d: dots, 'aria-hidden': 'true' }));

  const badge = document.createElement('div');
  badge.className = 'hpi-world-badge';
  badge.setAttribute('aria-hidden', 'true');
  const flag = document.createElement('img');
  flag.alt = '';
  const label = document.createElement('span');
  badge.append(flag, label);
  stage.append(svg, badge);

  const markers = destinations.map(({ code, label: name, x, y }, index) => {
    const marker = svgNode('g', {
      class: 'hpi-world-marker', 'data-country': code, role: 'button',
      'aria-label': name, 'aria-pressed': 'false', tabindex: index === 0 ? 0 : -1,
      transform: `translate(${x} ${y})`,
    });
    marker.append(
      svgNode('circle', { class: 'hpi-world-target', r: 2.2 }),
      svgNode('circle', { class: 'hpi-world-ring', r: 1.55 }),
      svgNode('circle', { class: 'hpi-world-pin', r: 0.77 }),
    );
    svg.append(marker);
    return marker;
  });

  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let active = 0;
  let timer;
  let manual = false;

  function positionBadge() {
    const matrix = markers[active].getScreenCTM();
    if (!matrix) return;
    const bounds = stage.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = badge;
    const pointX = matrix.e - bounds.left;
    const pointY = matrix.f - bounds.top;
    const right = pointX + 14;
    const left = right + width <= bounds.width - 10 ? right : pointX - 14 - width;
    badge.style.left = Math.max(10, Math.min(bounds.width - width - 10, left)) + 'px';
    badge.style.top = Math.max(10, Math.min(bounds.height - height - 10, pointY - height / 2)) + 'px';
  }

  function select(index, focus = false) {
    active = index;
    for (const [i, marker] of markers.entries()) {
      marker.setAttribute('aria-pressed', String(i === active));
      marker.setAttribute('tabindex', i === active ? '0' : '-1');
      if (i <= active || motion.matches) marker.classList.add('is-visited');
    }
    const destination = destinations[active];
    stage.dataset.activeCountry = destination.code;
    flag.src = destination.flag;
    label.textContent = destination.label;
    positionBadge();
    if (focus) markers[active].focus({ preventScroll: true });
  }

  function schedule() {
    clearTimeout(timer);
    if (manual || motion.matches || document.hidden || active === markers.length - 1) return;
    timer = setTimeout(() => {
      select(active + 1);
      schedule();
    }, 1800);
  }

  function choose(index, focus = false) {
    manual = true;
    select(index, focus);
    schedule();
  }

  for (const [index, marker] of markers.entries()) {
    marker.addEventListener('click', () => choose(index));
    marker.addEventListener('focus', () => choose(index));
    marker.addEventListener('keydown', event => {
      let next = index;
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % markers.length;
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index + markers.length - 1) % markers.length;
      else if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      choose(next, true);
    });
  }

  function motionChanged() {
    select(active);
    schedule();
  }

  const resize = new ResizeObserver(positionBadge);
  resize.observe(stage);
  resize.observe(badge);
  motion.addEventListener('change', motionChanged);
  document.addEventListener('visibilitychange', schedule);
  select(0);
  schedule();

  return {
    stop() {
      clearTimeout(timer);
      resize.disconnect();
      motion.removeEventListener('change', motionChanged);
      document.removeEventListener('visibilitychange', schedule);
    },
  };
}
