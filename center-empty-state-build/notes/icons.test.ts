// bun test notes/   (desde center-empty-state-build)
import { describe, expect, test } from 'bun:test';
import { iconText, lucideIcon, parseIcon } from './glyph';
import { pushRecent, searchEmoji, searchIcons } from './IconPicker';
import { EMOJI, EMOJI_GROUPS } from './iconSets/emoji';
import { ES_EN, LUCIDE_ALL, LUCIDE_TAGS } from './iconSets/lucide';

describe('formatos de icono', () => {
  test('emoji, icono de Lucide con color e imagen', () => {
    expect(parseIcon('🚀')).toEqual({ kind: 'emoji', text: '🚀' });
    expect(parseIcon('icon:house:blue')).toEqual({ kind: 'lucide', name: 'house', color: 'blue' });
    expect(parseIcon('data:image/webp;base64,AAAA')).toEqual({ kind: 'image', src: 'data:image/webp;base64,AAAA' });
    expect(parseIcon(lucideIcon('arrow-up-right', 'red'))).toEqual({ kind: 'lucide', name: 'arrow-up-right', color: 'red' });
  });
  test('rechaza formatos raros sin pintarlos como texto', () => {
    expect(parseIcon(undefined).kind).toBe('none');
    expect(parseIcon('icon:house:magenta').kind).toBe('none');
    expect(parseIcon('icon:House:blue').kind).toBe('none');
    expect(parseIcon('data:text/html;base64,AAAA').kind).toBe('none');
    expect(iconText('icon:house:blue')).toBe('');
    expect(iconText('📒')).toBe('📒');
  });
});

describe('conjuntos completos', () => {
  test('todos los emoji agrupados y todos los iconos', () => {
    expect(EMOJI.length).toBeGreaterThan(1800);
    expect(new Set(EMOJI.map(r => r[3]))).toEqual(new Set(EMOJI_GROUPS.map((_, i) => i)));
    expect(Object.keys(LUCIDE_ALL).length).toBeGreaterThan(1500);
  });
  test('cada emoji de la lista tiene nombre en español', () => {
    expect(EMOJI.every(r => r[1].length > 0)).toBe(true);
  });
});

describe('búsqueda', () => {
  test('emoji en español e inglés', () => {
    expect(searchEmoji(EMOJI, 'cohete')[0][0]).toBe('🚀');
    expect(searchEmoji(EMOJI, 'rocket').map(r => r[0])).toContain('🚀');
    expect(searchEmoji(EMOJI, 'corazon rojo').map(r => r[0])).toContain('❤️');
    expect(searchEmoji(EMOJI, 'zzqxw')).toEqual([]);
    expect(searchEmoji(EMOJI, '  ').length).toBe(EMOJI.length);
  });
  test('iconos por nombre, etiqueta o palabra en español', () => {
    const names = Object.keys(LUCIDE_ALL);
    expect(searchIcons(names, LUCIDE_TAGS, ES_EN, 'house')[0]).toBe('house');
    expect(searchIcons(names, LUCIDE_TAGS, ES_EN, 'casa')[0]).toBe('house');
    expect(searchIcons(names, LUCIDE_TAGS, ES_EN, 'Estrella')[0]).toBe('star');
    expect(searchIcons(names, LUCIDE_TAGS, ES_EN, 'usuario')[0]).toBe('user');
    expect(searchIcons(names, LUCIDE_TAGS, ES_EN, 'perro')[0]).toBe('dog');
    expect(searchIcons(names, LUCIDE_TAGS, ES_EN, 'calendario').some(n => n.startsWith('calendar'))).toBe(true);
    expect(searchIcons(names, LUCIDE_TAGS, ES_EN, 'zzqxw')).toEqual([]);
  });
});

test('recientes: lo último primero, sin repetir, hasta 24', () => {
  let list: string[] = [];
  for (let i = 0; i < 30; i++) list = pushRecent(list, String(i));
  expect(list.length).toBe(24);
  expect(list[0]).toBe('29');
  expect(pushRecent(['a', 'b', 'c'], 'c')).toEqual(['c', 'a', 'b']);
});
