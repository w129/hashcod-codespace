// Palette elements and ready-made sections. Every one is a plain tree of builder nodes that uses the design tokens (var(--b-…)), so changing a
// colour or the font in Diseño restyles all of them.
import { newNode as n } from '../../supabase/functions/hashcod-shared-cloud/builder-model.ts';

const sec = (extra = {}) => ({ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '24px', padding: '72px 24px', ...extra });
const wrap = (kids, base = {}) => n('div', { s: { base: { display: 'flex', flexDirection: 'column', gap: '20px', maxWidth: '1080px', width: '100%', ...base } }, c: kids });
const h2 = text => n('h2', { text, s: { base: { fontSize: '36px', fontWeight: '800', textAlign: 'center', lineHeight: '1.15' }, mobile: { fontSize: '28px' } } });
const lead = text => n('p', { text, s: { base: { fontSize: '18px', color: 'var(--b-muted)', textAlign: 'center', maxWidth: '640px' } } });
const button = (text, href = '#contacto', ghost = false) => n('a', { text, a: { href }, s: { base: { display: 'inline-block', padding: '14px 26px', borderRadius: '10px', fontWeight: '600', textDecoration: 'none', ...(ghost ? { color: 'var(--b-primary)', border: '2px solid var(--b-primary)' } : { backgroundColor: 'var(--b-primary)', color: '#ffffff' }) }, hover: { opacity: '0.85' } } });
const card = (title, text) => n('div', { s: { base: { display: 'flex', flexDirection: 'column', gap: '10px', padding: '28px', backgroundColor: 'var(--b-surface)', borderRadius: '14px' } }, c: [
  n('h3', { text: title, s: { base: { fontSize: '20px', fontWeight: '700' } } }), n('p', { text, s: { base: { color: 'var(--b-muted)' } } })] });
const grid = (cols, kids) => n('div', { s: { base: { display: 'grid', gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap: '20px', width: '100%' }, tablet: { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }, mobile: { gridTemplateColumns: 'repeat(1, minmax(0, 1fr))' } }, c: kids });

/** Single elements. */
export const ELEMENTS = [
  { key: 'section', name: 'Sección', make: () => n('section', { s: { base: sec({ padding: '56px 24px' }) } }) },
  { key: 'container', name: 'Contenedor', make: () => n('div', { s: { base: { display: 'flex', flexDirection: 'column', gap: '16px', padding: '16px' } } }) },
  { key: 'columns2', name: '2 columnas', make: () => grid(2, [n('div', { s: { base: { display: 'flex', flexDirection: 'column', gap: '12px' } }, c: [n('p', { text: 'Columna 1' })] }), n('div', { s: { base: { display: 'flex', flexDirection: 'column', gap: '12px' } }, c: [n('p', { text: 'Columna 2' })] })]) },
  { key: 'columns3', name: '3 columnas', make: () => grid(3, [1, 2, 3].map(i => n('div', { s: { base: { display: 'flex', flexDirection: 'column', gap: '12px' } }, c: [n('p', { text: 'Columna ' + i })] }))) },
  { key: 'h1', name: 'Título', make: () => n('h1', { text: 'Un título que llama la atención', s: { base: { fontSize: '48px', fontWeight: '800', lineHeight: '1.1' }, mobile: { fontSize: '32px' } } }) },
  { key: 'h2', name: 'Subtítulo', make: () => n('h2', { text: 'Subtítulo de la sección', s: { base: { fontSize: '30px', fontWeight: '700' } } }) },
  { key: 'p', name: 'Párrafo', make: () => n('p', { text: 'Escribe aquí tu texto. Haz clic para seleccionarlo y edítalo en el panel de la derecha.', s: { base: { fontSize: '17px' } } }) },
  { key: 'link', name: 'Enlace', make: () => n('a', { text: 'Enlace', a: { href: '#' }, s: { base: { color: 'var(--b-primary)', textDecoration: 'underline' } } }) },
  { key: 'button', name: 'Botón', make: () => button('Botón', '#') },
  { key: 'img', name: 'Imagen', make: () => n('img', { a: { src: placeholder(), alt: 'Describe la imagen' }, s: { base: { width: '100%', aspectRatio: '16 / 9', borderRadius: '12px', objectFit: 'cover' } } }) },
  { key: 'ul', name: 'Lista', make: () => n('ul', { s: { base: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '0 0 0 22px' } }, c: ['Primer punto', 'Segundo punto', 'Tercer punto'].map(t => n('li', { text: t })) }) },
  { key: 'quote', name: 'Cita', make: () => n('blockquote', { text: '“Una frase memorable de un cliente satisfecho.”', s: { base: { fontSize: '22px', fontStyle: 'italic', padding: '8px 0 8px 20px', border: '1px solid var(--b-primary)' } } }) },
  { key: 'hr', name: 'Separador', make: () => n('hr', { s: { base: { width: '100%', border: '1px solid #e5e7eb' } } }) },
];

/** Placeholder picture: a 1×1 light-grey PNG that the element's own size/aspect-ratio stretches (a normal allowed data image, so it round-trips through the sanitiser). */
export const PLACEHOLDER = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGN4+vw1AAVsArjSAflTAAAAAElFTkSuQmCC';
export const placeholder = () => PLACEHOLDER;

/** Ready-made sections. */
export const SECTIONS = [
  { key: 'header', name: 'Cabecera con menú', make: () => n('header', { s: { base: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '18px 24px', backgroundColor: 'var(--b-bg)', border: '1px solid #e5e7eb' }, mobile: { flexDirection: 'column', gap: '12px' } }, c: [
    n('strong', { text: 'Tu marca', s: { base: { fontSize: '20px' } } }),
    n('nav', { s: { base: { display: 'flex', gap: '22px', flexWrap: 'wrap', justifyContent: 'center' } }, c: ['Inicio', 'Servicios', 'Precios', 'Contacto'].map(t => n('a', { text: t, a: { href: '#' + t.toLowerCase() }, s: { base: { textDecoration: 'none', fontWeight: '500' }, hover: { color: 'var(--b-primary)' } } })) })] }) },
  { key: 'hero', name: 'Portada (hero)', make: () => n('section', { s: { base: sec({ padding: '96px 24px', backgroundColor: 'var(--b-surface)', textAlign: 'center' }), mobile: { padding: '56px 20px' } }, c: [wrap([
    n('h1', { text: 'Haz crecer tu negocio con una web que convence', s: { base: { fontSize: '56px', fontWeight: '800', lineHeight: '1.08', textAlign: 'center' }, tablet: { fontSize: '44px' }, mobile: { fontSize: '34px' } } }), lead('Una propuesta clara en dos líneas: qué ofreces, a quién y por qué elegirte.'),
    n('div', { s: { base: { display: 'flex', gap: '14px', justifyContent: 'center', flexWrap: 'wrap' } }, c: [button('Solicitar información'), button('Ver servicios', '#servicios', true)] })], { alignItems: 'center' })] }) },
  { key: 'features', name: 'Servicios (3 tarjetas)', make: () => n('section', { a: { anchor: 'servicios' }, s: { base: sec() }, c: [wrap([h2('Nuestros servicios'), lead('Todo lo que necesitas, explicado sin rodeos.'), grid(3, [card('Consultoría', 'Analizamos tu situación y te proponemos un plan realista.'), card('Implementación', 'Lo ponemos en marcha contigo, paso a paso y sin sorpresas.'), card('Soporte', 'Resolvemos dudas y mantenemos todo funcionando.')])], { alignItems: 'center' })] }) },
  { key: 'stats', name: 'Cifras', make: () => n('section', { s: { base: sec({ padding: '48px 24px', backgroundColor: 'var(--b-primary)', color: '#ffffff' }) }, c: [wrap([grid(4, [['+250', 'clientes'], ['12', 'años de experiencia'], ['98 %', 'satisfacción'], ['24 h', 'respuesta']].map(([big, small]) => n('div', { s: { base: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' } }, c: [n('p', { text: big, a: { b: 'counter' }, s: { base: { fontSize: '40px', fontWeight: '800' } } }), n('p', { text: small, s: { base: { opacity: '0.85' } } })] })))])] }) },
  { key: 'pricing', name: 'Precios (3 planes)', make: () => n('section', { a: { anchor: 'precios' }, s: { base: sec() }, c: [wrap([h2('Planes y precios'), lead('Elige el plan que mejor se adapta a ti. Cambia o cancela cuando quieras.'), grid(3, [['Básico', '9 €', 'Para empezar'], ['Pro', '29 €', 'El más elegido'], ['Empresa', '79 €', 'Para equipos']].map(([name, price, tag], i) => n('div', { s: { base: { display: 'flex', flexDirection: 'column', gap: '14px', padding: '30px', borderRadius: '16px', border: i === 1 ? '2px solid var(--b-primary)' : '1px solid #e5e7eb', boxShadow: i === 1 ? 'md' : 'none' } }, c: [
    n('h3', { text: name, s: { base: { fontSize: '22px', fontWeight: '700' } } }), n('p', { text: tag, s: { base: { color: 'var(--b-muted)' } } }), n('p', { text: price + ' / mes', s: { base: { fontSize: '34px', fontWeight: '800' } } }), button('Elegir plan')] })))], { alignItems: 'center' })] }) },
  { key: 'testimonials', name: 'Opiniones', make: () => n('section', { s: { base: sec({ backgroundColor: 'var(--b-surface)' }) }, c: [wrap([h2('Lo que dicen nuestros clientes'), grid(2, [['“Nos ahorraron semanas de trabajo y el resultado superó lo esperado.”', 'Ana P., directora'], ['“Trato cercano, plazos claros y una web que por fin vende.”', 'Luis M., fundador']].map(([quote, who]) => n('div', { s: { base: { display: 'flex', flexDirection: 'column', gap: '12px', padding: '28px', backgroundColor: 'var(--b-bg)', borderRadius: '14px' } }, c: [n('blockquote', { text: quote, s: { base: { fontSize: '19px', fontStyle: 'italic' } } }), n('p', { text: who, s: { base: { fontWeight: '600', color: 'var(--b-muted)' } } })] })))], { alignItems: 'center' })] }) },
  { key: 'team', name: 'Equipo', make: () => n('section', { s: { base: sec() }, c: [wrap([h2('Nuestro equipo'), grid(3, ['Marta', 'Diego', 'Lucía'].map(name => n('div', { s: { base: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' } }, c: [n('img', { a: { src: placeholder(), alt: name }, s: { base: { width: '160px', height: '160px', borderRadius: '999px', objectFit: 'cover' } } }), n('h3', { text: name, s: { base: { fontSize: '18px', fontWeight: '700' } } }), n('p', { text: 'Cargo o especialidad', s: { base: { color: 'var(--b-muted)' } } })] })))], { alignItems: 'center' })] }) },
  { key: 'faq', name: 'Preguntas frecuentes', make: () => n('section', { s: { base: sec() }, c: [wrap([h2('Preguntas frecuentes'), ...[['¿Cuánto tarda el proyecto?', 'Depende del alcance; normalmente entre dos y cuatro semanas.'], ['¿Puedo cambiar de plan?', 'Sí, en cualquier momento y sin penalización.'], ['¿Ofrecéis soporte?', 'Incluimos soporte por correo en todos los planes.']].map(([q, a]) => n('div', { s: { base: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '18px 0', border: '1px solid #e5e7eb' } }, c: [n('h3', { text: q, s: { base: { fontSize: '18px', fontWeight: '700' } } }), n('p', { text: a, s: { base: { color: 'var(--b-muted)' } } })] }))], { maxWidth: '760px' })] }) },
  { key: 'cta', name: 'Llamada a la acción', make: () => n('section', { a: { anchor: 'contacto' }, s: { base: sec({ backgroundColor: 'var(--b-primary)', color: '#ffffff', textAlign: 'center' }) }, c: [wrap([n('h2', { text: '¿Hablamos?', s: { base: { fontSize: '36px', fontWeight: '800', textAlign: 'center' } } }), n('p', { text: 'Cuéntanos tu proyecto y te respondemos en menos de 24 horas.', s: { base: { textAlign: 'center', opacity: '0.9' } } }), n('div', { s: { base: { display: 'flex', justifyContent: 'center' } }, c: [n('a', { text: 'Escríbenos', a: { href: 'mailto:hola@tuempresa.com' }, s: { base: { display: 'inline-block', padding: '14px 28px', borderRadius: '10px', backgroundColor: '#ffffff', color: '#111827', fontWeight: '700', textDecoration: 'none' } } })] })], { alignItems: 'center' })] }) },
  { key: 'contact', name: 'Datos de contacto', make: () => n('section', { s: { base: sec({ padding: '56px 24px' }) }, c: [wrap([h2('Contacto'), grid(3, [['Dirección', 'Calle Mayor 1, 28001 Madrid'], ['Teléfono', '+34 600 000 000'], ['Correo', 'hola@tuempresa.com']].map(([k, v]) => n('div', { s: { base: { display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'center', textAlign: 'center' } }, c: [n('p', { text: k, s: { base: { fontWeight: '700' } } }), n('p', { text: v, s: { base: { color: 'var(--b-muted)' } } })] })))], { alignItems: 'center' })] }) },
  { key: 'footer', name: 'Pie de página', make: () => n('footer', { s: { base: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', padding: '28px 24px', backgroundColor: 'var(--b-text)', color: '#ffffff' }, mobile: { justifyContent: 'center', textAlign: 'center' } }, c: [n('p', { text: '© 2026 Tu empresa. Todos los derechos reservados.' }), n('nav', { s: { base: { display: 'flex', gap: '18px' } }, c: ['Aviso legal', 'Privacidad'].map(t => n('a', { text: t, a: { href: '#' }, s: { base: { textDecoration: 'none', opacity: '0.85' }, hover: { opacity: '1' } } })) })] }) },
];

/** The first site a new user gets. */
export function starterChildren() { return ['header', 'hero', 'features', 'cta', 'footer'].map(k => SECTIONS.find(s => s.key === k).make()); }

/* ---------- more elements: static or pure-CSS versions of what needs scripts elsewhere (no scripts are ever allowed in a site) ---------- */
const BORDER = '1px solid #e5e7eb';
const col = (gap, kids, base = {}) => n('div', { s: { base: { display: 'flex', flexDirection: 'column', gap, ...base } }, c: kids });
const row = (gap, kids, base = {}) => n('div', { s: { base: { display: 'flex', flexWrap: 'wrap', gap, alignItems: 'center', ...base } }, c: kids });
const pic = (alt, base = {}) => n('img', { a: { src: PLACEHOLDER, alt }, s: { base: { width: '100%', aspectRatio: '4 / 3', borderRadius: '12px', objectFit: 'cover', ...base } } });
const detailsItem = (q, a, open = false) => n('details', { ...(open ? { a: { open: 'open' } } : {}), s: { base: { border: BORDER, borderRadius: '12px', padding: '14px 18px' } }, c: [
  n('summary', { text: q, s: { base: { fontWeight: '700', cursor: 'pointer' } } }), n('p', { text: a, s: { base: { color: 'var(--b-muted)', margin: '10px 0 0 0' } } })] });

/** OpenStreetMap embed URL for a point (the only map the server accepts) and its inverse, used by the inspector. */
export function osmUrl(lat, lon, zoom = 14) {
  const half = 360 / 2 ** zoom * 2, f = v => Number(v.toFixed(6));
  return `https://www.openstreetmap.org/export/embed.html?bbox=${f(lon - half)}%2C${f(lat - half * 0.6)}%2C${f(lon + half)}%2C${f(lat + half * 0.6)}&layer=mapnik&marker=${f(lat)}%2C${f(lon)}`;
}
export function parseOsm(src) {
  const m = /bbox=(-?[\d.]+)%2C(-?[\d.]+)%2C(-?[\d.]+)%2C(-?[\d.]+)&layer=mapnik&marker=(-?[\d.]+)%2C(-?[\d.]+)/.exec(src || '');
  if (!m) return null; const half = (Number(m[3]) - Number(m[1])) / 2;
  return { lat: Number(m[5]), lon: Number(m[6]), zoom: Math.max(1, Math.min(19, Math.round(Math.log2(720 / half)))) };
}
/** YouTube / Vimeo page link → embed URL (null when it is neither). */
export function videoEmbed(link) {
  const text = String(link || '').trim(), yt = /(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/))([A-Za-z0-9_-]{11})/.exec(text), vm = /vimeo\.com\/(?:video\/)?(\d{6,12})/.exec(text);
  return yt ? `https://www.youtube-nocookie.com/embed/${yt[1]}` : vm ? `https://player.vimeo.com/video/${vm[1]}` : null;
}

/** Whatever the user pastes to embed: an <iframe> snippet, a YouTube / Vimeo page link, an OpenStreetMap page link or any https:// page → the URL to store (null when it is not usable). */
export function embedFrom(input) {
  const text = String(input || '').trim(); if (!text) return null;
  const code = /<iframe[^>]*\ssrc\s*=\s*["']([^"']+)["']/i.exec(text), raw = (code ? code[1] : text).trim().replace(/&amp;/g, '&').replace(/^\/\//, 'https://');
  const video = videoEmbed(raw); if (video) return video;
  const osm = /openstreetmap\.org\/.*#map=(\d{1,2})\/(-?[\d.]+)\/(-?[\d.]+)/.exec(raw); if (osm && Math.abs(Number(osm[2])) <= 85 && Math.abs(Number(osm[3])) <= 180) return osmUrl(Number(osm[2]), Number(osm[3]), Number(osm[1]));
  return /^https:\/\/[^\s"'<>]+$/.test(raw) ? raw : null;
}

ELEMENTS.push(
  { key: 'tabs', name: 'Pestañas', make: () => n('div', { a: { b: 'tabs' }, s: { base: { display: 'flex', flexDirection: 'column', gap: '16px' } }, c: [
    n('div', { a: { b: 'tablist' }, s: { base: { display: 'flex', flexWrap: 'wrap', gap: '4px', borderBottom: BORDER } }, c: ['Información', 'Detalles', 'Opiniones'].map(t => n('button', { a: { b: 'tab' }, text: t, s: { base: { padding: '10px 18px', backgroundColor: 'transparent', border: 'none', borderBottom: '3px solid transparent', fontWeight: '600', cursor: 'pointer', color: 'var(--b-muted)' } } })) }),
    ...['Contenido de la primera pestaña.', 'Contenido de la segunda pestaña.', 'Contenido de la tercera pestaña.'].map(t => n('div', { a: { b: 'panel' }, s: { base: { padding: '8px 0' } }, c: [n('p', { text: t })] }))] }) },
  { key: 'embed', name: 'Incrustar (Embed)', make: () => n('iframe', { a: { title: 'Contenido incrustado' }, s: { base: { width: '100%', height: '360px', border: 'none', borderRadius: '12px' } } }) },
  { key: 'grid4', name: '4 columnas', make: () => grid(4, [1, 2, 3, 4].map(i => col('12px', [n('p', { text: 'Columna ' + i })]))) },
  { key: 'carousel', name: 'Carrusel', make: () => n('div', { a: { b: 'carousel' }, s: { base: { display: 'flex', gap: '16px', overflowX: 'auto', scrollSnapType: 'x mandatory', padding: '4px' } }, c: [1, 2, 3, 4].map(i => n('div', {
    s: { base: { flex: '0 0 70%', scrollSnapAlign: 'start', padding: '56px 24px', backgroundColor: 'var(--b-surface)', borderRadius: '14px', textAlign: 'center' }, mobile: { flex: '0 0 88%' } },
    c: [n('h3', { text: 'Diapositiva ' + i, s: { base: { fontSize: '24px', fontWeight: '700' } } }), n('p', { text: 'Desliza hacia un lado para ver la siguiente.', s: { base: { color: 'var(--b-muted)' } } })] })) }) },
  { key: 'numbered', name: 'Lista numerada', make: () => n('ol', { s: { base: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '0 0 0 22px' } }, c: ['Primer paso', 'Segundo paso', 'Tercer paso'].map(t => n('li', { text: t })) }) },
  { key: 'spacer', name: 'Espacio', make: () => n('div', { s: { base: { height: '48px' } } }) },
  { key: 'icon', name: 'Icono', make: () => n('span', { text: '★', s: { base: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '48px', height: '48px', borderRadius: '999px', backgroundColor: 'var(--b-primary)', color: '#ffffff', fontSize: '22px' } } }) },
  { key: 'badge', name: 'Etiqueta', make: () => n('span', { text: 'Nuevo', s: { base: { display: 'inline-block', padding: '4px 12px', borderRadius: '999px', backgroundColor: 'var(--b-accent)', color: '#111827', fontSize: '13px', fontWeight: '700' } } }) },
  { key: 'buttons', name: 'Grupo de botones', make: () => row('14px', [button('Acción principal', '#contacto'), button('Más información', '#servicios', true)]) },
  { key: 'alert', name: 'Aviso', make: () => n('div', { s: { base: { padding: '16px 20px', backgroundColor: 'var(--b-surface)', borderLeft: '4px solid var(--b-primary)', borderRadius: '8px' } }, c: [n('p', { text: 'Un aviso importante que no debe pasar desapercibido.', s: { base: { fontWeight: '600' } } })] }) },
  { key: 'card', name: 'Tarjeta', make: () => n('div', { s: { base: { display: 'flex', flexDirection: 'column', gap: '12px', padding: '16px', border: BORDER, borderRadius: '14px', boxShadow: 'sm' } }, c: [
    pic('Imagen de la tarjeta'), n('h3', { text: 'Título de la tarjeta', s: { base: { fontSize: '20px', fontWeight: '700' } } }), n('p', { text: 'Una descripción breve de lo que ofrece.', s: { base: { color: 'var(--b-muted)' } } }), button('Saber más', '#contacto')] }) },
  { key: 'accordion', name: 'Preguntas y respuestas', make: () => col('10px', [detailsItem('¿Cómo funciona?', 'Haz clic en la pregunta para ver la respuesta.', true), detailsItem('¿Puedo editarlo?', 'Sí: selecciona el texto en el lienzo y cámbialo a la derecha.'), detailsItem('¿Cuesta algo?', 'Escribe aquí tu respuesta.')]) },
  { key: 'gallery', name: 'Galería', make: () => grid(3, [1, 2, 3, 4, 5, 6].map(i => pic('Foto ' + i, { aspectRatio: '1 / 1' }))) },
  { key: 'timeline', name: 'Cronología', make: () => n('div', { s: { base: { display: 'flex', flexDirection: 'column', gap: '28px', padding: '0 0 0 22px', borderLeft: '2px solid var(--b-primary)' } }, c: [['2019', 'Nace el proyecto'], ['2022', 'Primeros 100 clientes'], ['2025', 'Nueva etapa']].map(([y, t]) => col('4px', [
    n('strong', { text: y, s: { base: { color: 'var(--b-primary)' } } }), n('p', { text: t })])) }) },
  { key: 'breadcrumbs', name: 'Migas de pan', make: () => n('nav', { s: { base: { display: 'flex', flexWrap: 'wrap', gap: '8px', fontSize: '14px', color: 'var(--b-muted)' } }, c: [
    n('a', { text: 'Inicio', a: { href: 'inicio.html' }, s: { base: { textDecoration: 'underline' } } }), n('span', { text: '/' }), n('a', { text: 'Servicios', a: { href: '#servicios' }, s: { base: { textDecoration: 'underline' } } }), n('span', { text: '/' }), n('span', { text: 'Página actual' })] }) },
  { key: 'counter', name: 'Contador', make: () => col('4px', [n('p', { text: '1.250', a: { b: 'counter' }, s: { base: { fontSize: '56px', fontWeight: '800', lineHeight: '1', color: 'var(--b-primary)' } } }), n('p', { text: 'clientes satisfechos', s: { base: { color: 'var(--b-muted)' } } })], { alignItems: 'center', textAlign: 'center' }) },
  { key: 'progress', name: 'Barras de progreso', make: () => col('16px', [['Diseño', '90%'], ['Desarrollo', '75%'], ['Soporte', '60%']].map(([name, pct]) => col('6px', [
    n('p', { text: `${name} · ${pct}`, s: { base: { fontWeight: '600' } } }), n('div', { s: { base: { height: '10px', backgroundColor: 'var(--b-surface)', borderRadius: '999px', overflow: 'hidden' } }, c: [n('div', { s: { base: { height: '10px', width: pct, backgroundColor: 'var(--b-primary)', borderRadius: '999px' } } })] })])) ) },
  { key: 'video', name: 'Vídeo', make: () => n('iframe', { a: { title: 'Vídeo' }, s: { base: { width: '100%', aspectRatio: '16 / 9', border: 'none', borderRadius: '12px' } } }) },
  { key: 'map', name: 'Mapa', make: () => n('iframe', { a: { src: osmUrl(40.4168, -3.7038, 14), title: 'Mapa' }, s: { base: { width: '100%', aspectRatio: '16 / 9', border: 'none', borderRadius: '12px' } } }) },
  { key: 'hotspots', name: 'Puntos sobre imagen', make: () => n('div', { s: { base: { position: 'relative' } }, c: [pic('Imagen con puntos', { aspectRatio: '16 / 9' }), ...[['1', '25%', '30%', 'Primer punto de interés'], ['2', '55%', '60%', 'Segundo punto de interés'], ['3', '78%', '35%', 'Tercer punto de interés']].map(([t, left, top, title]) => n('span', {
    text: t, a: { title, b: 'hotspot' }, s: { base: { position: 'absolute', left, top, transform: 'translate(-50%, -50%)', width: '32px', height: '32px', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '999px', backgroundColor: 'var(--b-primary)', color: '#ffffff', fontWeight: '700', cursor: 'pointer' }, hover: { opacity: '0.8' } } }))] }) },
  { key: 'beforeafter', name: 'Antes y después', make: () => n('div', { a: { b: 'compare' }, s: { base: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '12px', borderRadius: '12px', overflow: 'hidden' }, mobile: { gridTemplateColumns: 'repeat(1, minmax(0, 1fr))' } }, c: [pic('Antes', { borderRadius: '0' }), pic('Después', { borderRadius: '0' })] }) },
  { key: 'logos', name: 'Logotipos', make: () => row('32px', ['EMPRESA', 'MARCA', 'ESTUDIO', 'GRUPO', 'LABS'].map(t => n('span', { text: t, s: { base: { fontSize: '20px', fontWeight: '800', letterSpacing: '2px', color: 'var(--b-muted)' } } })), { justifyContent: 'center' }) },
);

const el = key => ELEMENTS.find(e => e.key === key).make();
SECTIONS.push(
  { key: 'banner', name: 'Aviso superior', make: () => n('div', { s: { base: { padding: '10px 24px', backgroundColor: 'var(--b-accent)', color: '#111827', textAlign: 'center', fontWeight: '600' } }, c: [n('span', { text: '🎉 Oferta de lanzamiento: 20 % de descuento este mes.' })] }) },
  { key: 'hero2', name: 'Portada con imagen', make: () => n('section', { s: { base: sec({ padding: '80px 24px' }) }, c: [wrap([grid(2, [
    col('18px', [n('h1', { text: 'Una propuesta clara para tus clientes', s: { base: { fontSize: '48px', fontWeight: '800', lineHeight: '1.1' }, mobile: { fontSize: '32px' } } }), n('p', { text: 'Cuenta en dos frases qué haces y por qué eres la mejor opción.', s: { base: { fontSize: '18px', color: 'var(--b-muted)' } } }), row('12px', [button('Empezar'), button('Saber más', '#servicios', true)])], { justifyContent: 'center' }),
    pic('Imagen de portada')])])] }) },
  { key: 'imagetext', name: 'Imagen y texto', make: () => n('section', { s: { base: sec() }, c: [wrap([grid(2, [pic('Imagen'), col('14px', [n('h2', { text: 'Cuéntanos tu historia', s: { base: { fontSize: '32px', fontWeight: '800' } } }), n('p', { text: 'Un párrafo que explique tu propuesta con claridad y cercanía.', s: { base: { color: 'var(--b-muted)' } } }), button('Más información')], { justifyContent: 'center' })])])] }) },
  { key: 'textimage', name: 'Texto e imagen', make: () => n('section', { s: { base: sec() }, c: [wrap([grid(2, [col('14px', [n('h2', { text: 'Lo que nos distingue', s: { base: { fontSize: '32px', fontWeight: '800' } } }), n('p', { text: 'Explica aquí tu diferencial con ejemplos concretos.', s: { base: { color: 'var(--b-muted)' } } }), button('Hablemos')], { justifyContent: 'center' }), pic('Imagen')])])] }) },
  { key: 'features4', name: 'Servicios (4 tarjetas)', make: () => n('section', { s: { base: sec() }, c: [wrap([h2('Lo que hacemos'), grid(4, [['Estrategia', 'Definimos objetivos medibles.'], ['Diseño', 'Creamos una imagen coherente.'], ['Desarrollo', 'Construimos y mantenemos tu web.'], ['Soporte', 'Resolvemos tus dudas rápido.']].map(([t, d]) => card(t, d)))])] }) },
  { key: 'gallerySec', name: 'Galería de fotos', make: () => n('section', { s: { base: sec() }, c: [wrap([h2('Galería'), el('gallery')])] }) },
  { key: 'carouselSec', name: 'Carrusel de opiniones', make: () => n('section', { s: { base: sec({ backgroundColor: 'var(--b-surface)' }) }, c: [wrap([h2('Opiniones'), n('div', { a: { b: 'carousel' }, s: { base: { display: 'flex', gap: '16px', overflowX: 'auto', scrollSnapType: 'x mandatory' } }, c: [['“Un trabajo impecable.”', 'Ana · Barcelona'], ['“Rápidos y muy claros.”', 'Luis · Valencia'], ['“Lo recomiendo.”', 'Eva · Sevilla']].map(([q, who]) => n('div', { s: { base: { flex: '0 0 70%', scrollSnapAlign: 'start', padding: '32px', backgroundColor: 'var(--b-bg)', borderRadius: '14px' }, mobile: { flex: '0 0 88%' } }, c: [n('p', { text: q, s: { base: { fontSize: '20px', fontStyle: 'italic' } } }), n('p', { text: who, s: { base: { color: 'var(--b-muted)', margin: '12px 0 0 0' } } })] })) })])] }) },
  { key: 'timelineSec', name: 'Nuestra historia', make: () => n('section', { s: { base: sec() }, c: [wrap([h2('Nuestra historia'), el('timeline')], { maxWidth: '720px' })] }) },
  { key: 'logosSec', name: 'Clientes', make: () => n('section', { s: { base: sec({ padding: '40px 24px' }) }, c: [wrap([n('p', { text: 'Confían en nosotros', s: { base: { textAlign: 'center', color: 'var(--b-muted)', fontWeight: '600' } } }), el('logos')])] }) },
  { key: 'accordionSec', name: 'Preguntas (desplegable)', make: () => n('section', { s: { base: sec() }, c: [wrap([h2('Preguntas frecuentes'), el('accordion')], { maxWidth: '760px' })] }) },
  { key: 'progressSec', name: 'Habilidades', make: () => n('section', { s: { base: sec() }, c: [wrap([h2('Cómo trabajamos'), el('progress')], { maxWidth: '640px' })] }) },
  { key: 'videoSec', name: 'Vídeo destacado', make: () => n('section', { s: { base: sec() }, c: [wrap([h2('Míranos en acción'), el('video')], { maxWidth: '860px' })] }) },
  { key: 'tabsSec', name: 'Sección con pestañas', make: () => n('section', { s: { base: sec() }, c: [wrap([h2('Todo en un vistazo'), el('tabs')], { maxWidth: '820px' })] }) },
  { key: 'mapSec', name: 'Mapa y contacto', make: () => n('section', { a: { anchor: 'contacto' }, s: { base: sec() }, c: [wrap([h2('Dónde estamos'), grid(2, [col('10px', [n('h3', { text: 'Visítanos', s: { base: { fontSize: '22px', fontWeight: '700' } } }), n('p', { text: 'Calle Mayor 1, 28001 Madrid' }), n('p', { text: 'Lunes a viernes, de 9:00 a 18:00' }), n('p', { text: 'hola@tuempresa.com' })], { justifyContent: 'center' }), el('map')])])] }) },
);
