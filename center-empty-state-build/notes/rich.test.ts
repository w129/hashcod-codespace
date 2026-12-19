// bun test notes/   (desde center-empty-state-build)
import { describe, expect, test } from 'bun:test';
import { concat, equal, formatOf, fromPlain, hasMark, insertText, length, normalize, plain, removeRange, safeHref, safeUrl, setColor, setLink, slice, split, toggleMark } from './rich';
import type { Span } from './rich';

const r: Span[] = [{ t: 'hola ' }, { t: 'mundo', b: true }, { t: ' feliz' }];

describe('texto con formato (datos tipados)', () => {
  test('normalize une trozos, quita vacíos y valores no permitidos', () => {
    expect(normalize([{ t: 'a', b: true }, { t: '' }, { t: 'b', b: true, i: false }, { t: 'c', color: 'url(x)' as never }, { t: 'd', href: 'javascript:alert(1)' }, { t: 'e', color: 'default' }]))
      .toEqual([{ t: 'ab', b: true }, { t: 'cde' }]);
  });
  test('el texto con «<» es solo texto', () => {
    expect(plain(fromPlain('<script>x</script>'))).toBe('<script>x</script>');
    expect(fromPlain('')).toEqual([]);
  });
  test('slice, split, concat y longitud', () => {
    expect(length(r)).toBe(16);
    expect(slice(r, 2, 7)).toEqual([{ t: 'la ' }, { t: 'mu', b: true }]);
    const [a, b] = split(r, 7);
    expect(plain(a)).toBe('hola mu');
    expect(b[0]).toEqual({ t: 'ndo', b: true });
    expect(concat(a, b)).toEqual(normalize(r));
    expect(plain(removeRange(r, 4, 10))).toBe('hola feliz');
  });
  test('insertar hereda el formato del carácter anterior', () => {
    expect(insertText(r, 10, '!')).toEqual([{ t: 'hola ' }, { t: 'mundo!', b: true }, { t: ' feliz' }]);
    expect(insertText([], 0, 'x')).toEqual([{ t: 'x' }]);
  });
  test('marcas: se ponen si falta en parte del rango y se quitan si está en todo', () => {
    expect(hasMark(r, 5, 10, 'b')).toBe(true);
    expect(hasMark(r, 4, 10, 'b')).toBe(false);
    const on = toggleMark(r, 0, 10, 'b');
    expect(on).toEqual([{ t: 'hola mundo', b: true }, { t: ' feliz' }]);
    expect(toggleMark(on, 0, 10, 'b')).toEqual([{ t: 'hola mundo feliz' }]);
    expect(toggleMark(r, 3, 3, 'i')).toEqual(normalize(r)); // rango vacío: nada
  });
  test('color y enlace', () => {
    expect(setColor(r, 0, 4, 'red_bg')[0]).toEqual({ t: 'hola', color: 'red_bg' });
    expect(setColor(setColor(r, 0, 4, 'red'), 0, 4, 'default')[0]).toEqual({ t: 'hola ' });
    expect(setLink(r, 0, 4, 'https://hashcod.com')[0]).toEqual({ t: 'hola', href: 'https://hashcod.com' });
    expect(setLink(r, 0, 4, 'javascript:alert(1)')[0]).toEqual({ t: 'hola ' });
    const f = formatOf(setLink(r, 5, 10, 'https://a.com'), 5, 10);
    expect(f.marks.b).toBe(true);
    expect(f.href).toBe('https://a.com');
    expect(equal(r, [{ t: 'hola ' }, { t: 'mun', b: true }, { t: 'do', b: true }, { t: ' feliz' }])).toBe(true);
  });
  test('enlaces permitidos', () => {
    expect(safeHref('https://hashcod.com')).toBe(true);
    expect(safeHref('mailto:a@b.c')).toBe(true);
    expect(safeHref('#ancla')).toBe(true);
    expect(safeHref('http://inseguro.com')).toBe(false);
    expect(safeHref('javascript:alert(1)')).toBe(false);
    expect(safeHref('https://a.com/"onmouseover')).toBe(false);
    expect(safeUrl('mailto:a@b.c')).toBe(false);
  });
});
