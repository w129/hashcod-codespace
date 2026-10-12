import React from 'react';

// Small line-icon set drawn for this builder (24×24, stroke = currentColor).
const P = {
  section: 'M4 5h16v14H4z M4 9h16', container: 'M5 6h14v12H5z', grid: 'M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z', columns3: 'M4 5h4v14H4z M10 5h4v14h-4z M16 5h4v14h-4z',
  heading: 'M6 5v14 M18 5v14 M6 12h12', subheading: 'M5 6v12 M13 6v12 M5 12h8 M17 10l3-2v10', text: 'M4 6h16 M4 10h16 M4 14h16 M4 18h10',
  image: 'M4 5h16v14H4z M4 16l5-5 4 4 3-3 4 4 M9 9.5h.01', button: 'M4 9h16v6H4z M8 12h8', link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  list: 'M9 7h11 M9 12h11 M9 17h11 M4.5 7h.01 M4.5 12h.01 M4.5 17h.01', quote: 'M7 8c-2 1-3 3-3 6h4v-4H5 M17 8c-2 1-3 3-3 6h4v-4h-3', divider: 'M4 12h16',
  header: 'M4 5h16v5H4z M7 7.5h3 M14 7.5h3', hero: 'M4 5h16v14H4z M8 10h8 M9 13h6 M10 16h4', features: 'M4 6h5v12H4z M10 6h5v12h-5z M16 6h4v12h-4z', stats: 'M5 18V9 M10 18V5 M15 18v-7 M20 18V8',
  pricing: 'M12 4v16 M16 8c-1-1-2.5-1.5-4-1.5-2 0-3.5 1-3.5 2.5s1.5 2.2 3.5 2.7 3.5 1.2 3.5 2.7-1.5 2.5-3.5 2.5c-1.5 0-3-.5-4-1.5', testimonials: 'M4 5h16v11H9l-5 4z M8 9h8 M8 12h5',
  team: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M3 19c0-3 3-5 6-5s6 2 6 5 M16 6a3 3 0 0 1 0 5 M17 14c2 .5 4 2 4 5', faq: 'M12 18h.01 M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 1-1 1.7 M4 4h16v16H4z',
  cta: 'M4 8h16v8H4z M9 12h6 M13 10l2 2-2 2', contact: 'M4 6h16v12H4z M4 7l8 6 8-6', footer: 'M4 5h16v14H4z M4 15h16 M8 17.5h3 M14 17.5h2',
  arrowLeft: 'M19 12H5 M11 6l-6 6 6 6', desktop: 'M3 5h18v11H3z M9 20h6 M12 16v4', tablet: 'M6 3h12v18H6z M11 18h2', mobile: 'M8 3h8v18H8z M11 18h2',
  undo: 'M9 14L4 9l5-5 M4 9h10a6 6 0 0 1 0 12h-3', redo: 'M15 14l5-5-5-5 M20 9H10a6 6 0 0 0 0 12h3', clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 7v5l3 2',
  share: 'M4 16v3h16v-3 M12 4v11 M7 9l5-5 5 5', eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 1-1 1.7 M12 17h.01',
  up: 'M6 15l6-6 6 6', down: 'M6 9l6 6 6-6', copy: 'M9 9h11v11H9z M5 15V4h11', more: 'M5 12h.01 M12 12h.01 M19 12h.01', trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 11v6 M14 11v6',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z M20 20l-4-4', check: 'M5 12l5 5 9-10', close: 'M6 6l12 12 M18 6L6 18', palette: 'M12 3a9 9 0 1 0 0 18c1.5 0 2-1 1.5-2-.6-1.3.2-3 2-3H18a3 3 0 0 0 3-3c0-5-4-10-9-10z M7.5 11h.01 M10 7.5h.01 M14.5 7.5h.01',
  layers: 'M12 4l9 5-9 5-9-5z M3 14l9 5 9-5', plus: 'M12 5v14 M5 12h14', a: 'M12 4l7 16 M12 4L5 20 M8 14h8',
};
export default function Icon({ name, size = 20 }) {
  const d = P[name] ?? P.container;
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{d.split(' M').map((s, i) => <path key={i} d={(i ? 'M' : '') + s} />)}</svg>;
}
export const iconFor = tag => ({ main: 'layers', section: 'section', div: 'container', header: 'header', footer: 'footer', nav: 'header', article: 'container', aside: 'container', h1: 'heading', h2: 'subheading', h3: 'subheading', h4: 'subheading', h5: 'subheading', h6: 'subheading',
  p: 'text', span: 'text', a: 'link', button: 'button', img: 'image', ul: 'list', ol: 'list', li: 'list', hr: 'divider', blockquote: 'quote', figure: 'image', figcaption: 'text', strong: 'text', em: 'text' }[tag] ?? 'container');
