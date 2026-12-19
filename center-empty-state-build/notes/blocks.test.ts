// bun test notes/   (desde center-empty-state-build)
import { describe, expect, test } from 'bun:test';
import { addCol, addRow, block, blocksFromPlainText, breadcrumbs, childrenRange, codesPerDay, coverClass, defaultCover, duplicatePage, parseVideo, duplicate, indent, marker, move, numbering, relTime, remove, removeCol, removeRow, setCell, shortcutFor, tocEntries, tree, turnInto, visible, MAX_TABLE_COLS } from './blocks';
import { plain } from './rich';
import type { Block } from './types';

const b = (id: string, type: Block['type'] = 'text', indent = 0, extra: Partial<Block> = {}): Block => ({ id, type, rich: [{ t: id }], indent, ...extra });
const ids = (bs: Block[]) => bs.map(x => `${x.id}${x.indent ? ':' + x.indent : ''}`).join(' ');

describe('atajos de Markdown', () => {
  test('tipos', () => {
    expect(shortcutFor('#')?.type).toBe('h1');
    expect(shortcutFor('###')?.type).toBe('h3');
    expect(shortcutFor('1.')?.type).toBe('number');
    expect(shortcutFor('[x]')).toEqual({ type: 'todo', checked: true });
    expect(shortcutFor('>')?.type).toBe('toggle');
    expect(shortcutFor('hola')).toBeNull();
  });
  test('pegar texto con varias líneas', () => {
    const out = blocksFromPlainText('# Título\n- uno\n  - dos\n```js\nlet a = 1 < 2\n```\n---\nfin <b>');
    expect(out.map(x => x.type)).toEqual(['h1', 'bullet', 'bullet', 'code', 'divider', 'text']);
    expect(out[2].indent).toBe(1);
    expect(out[3].text).toBe('let a = 1 < 2');
    expect(out[3].lang).toBe('js');
    expect(out[5].rich).toEqual([{ t: 'fin <b>' }]); // texto literal, nunca una etiqueta
    expect(out[5].text).toBeUndefined();
  });
});

describe('operaciones de bloques', () => {
  const list = [b('a'), b('t', 'toggle', 0, { open: false }), b('c1', 'text', 1), b('c2', 'text', 2), b('d')];
  test('hijos y visibles', () => {
    expect(childrenRange(list, 1)).toEqual([2, 4]);
    expect(ids(visible(list))).toBe('a t d');
    expect(ids(visible(list.map(x => (x.id === 't' ? { ...x, open: true } : x))))).toBe('a t c1:1 c2:2 d');
  });
  test('sangría: nunca más de uno por encima del de arriba, y arrastra a los hijos', () => {
    expect(ids(indent([b('a'), b('b')], 'b', 1))).toBe('a b:1');
    expect(ids(indent([b('a'), b('b', 'text', 1)], 'b', 1))).toBe('a b:1');
    expect(ids(indent(list, 't', 1))).toBe('a t:1 c1:2 c2:3 d');
    expect(ids(indent(list, 'c1', -1))).toBe('a t c1 c2:1 d');
    expect(ids(indent([b('a')], 'a', 1))).toBe('a');
  });
  test('mover con hijos', () => {
    expect(ids(move(list, 't', 'a'))).toBe('t c1:1 c2:2 a d');
    expect(ids(move(list, 't', null))).toBe('a d t c1:1 c2:2');
    expect(ids(move(list, 't', 'c1'))).toBe(ids(list));
    expect(ids(move([b('a'), b('x', 'text', 3)], 'x', 'a'))).toBe('x a');
  });
  test('duplicar, quitar, convertir', () => {
    const d = duplicate(list, 't');
    expect(d.length).toBe(8);
    expect(d[4].type).toBe('toggle');
    expect(new Set(d.map(x => x.id)).size).toBe(8);
    expect(remove([b('a')], 'a').length).toBe(1);
    const code = turnInto([b('x', 'text', 0, { rich: [{ t: 'a < b\n' }, { t: 'c', b: true }] })], 'x', 'code');
    expect(code[0].text).toBe('a < b\nc');
    expect(code[0].rich).toBeUndefined();
    const back = turnInto(code, 'x', 'quote');
    expect(back[0].rich).toEqual([{ t: 'a < b\nc' }]);
    expect(back[0].text).toBeUndefined();
    expect(turnInto([b('x')], 'x', 'divider')[0].rich).toBeUndefined();
    expect(plain(turnInto([b('x', 'text', 0, { rich: [{ t: 'h', i: true }] })], 'x', 'h2')[0].rich)).toBe('h');
    expect(turnInto([b('x', 'todo', 0, { checked: true })], 'x', 'text')[0].checked).toBeUndefined();
  });
  test('numeración y marcadores', () => {
    const n = numbering([b('1', 'number'), b('2', 'number'), b('2a', 'number', 1), b('2b', 'number', 1), b('3', 'number'), b('x'), b('4', 'number')]);
    expect([...n.values()]).toEqual([1, 2, 1, 2, 3, 1]);
    expect(marker('number', 2, 1)).toBe('b.');
    expect(marker('number', 4, 2)).toBe('iv.');
    expect(marker('number', 28, 1)).toBe('ab.');
    expect(marker('bullet', 1, 1)).toBe('◦');
  });
  test('ids nuevos válidos para el motor', () => {
    for (let i = 0; i < 200; i++) expect(block().id).toMatch(/^[A-Za-z0-9_-]{1,40}$/);
  });
});

describe('árbol, migas y fechas', () => {
  const pages = [{ id: 'r', order: 2 }, { id: 'h', parent: 'r', order: 1 }, { id: 'n', parent: 'h', order: 1 }, { id: 'o', parent: 'gone', order: 1 }, { id: 'loop', parent: 'loop', order: 0 }];
  test('árbol con huérfanas y ciclos', () => {
    const t = tree(pages);
    expect(t.map(n => n.item.id)).toEqual(['loop', 'o', 'r']);
    expect(t[2].children[0].children[0].item.id).toBe('n');
    expect(breadcrumbs(pages, 'n').map(p => p.id)).toEqual(['r', 'h', 'n']);
  });
  test('hora relativa y códigos por día', () => {
    const now = new Date(2026, 11, 19, 12).getTime();
    expect(relTime(now - 10_000, now)).toBe('hace un momento');
    expect(relTime(now - 5 * 60_000, now)).toBe('hace 5 min');
    expect(relTime(now - 26 * 3600_000, now)).toBe('ayer');
    const per = codesPerDay([now, now - 3600_000, now - 86400_000 * 2, now - 86400_000 * 40], 14, now);
    expect(per.length).toBe(14);
    expect(per[13].count).toBe(2);
    expect(per[11].count).toBe(1);
    expect(per.reduce((s, x) => s + x.count, 0)).toBe(3);
  });
});

describe('parseVideo', () => {
  test('YouTube en sus formas', () => {
    for (const u of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://youtu.be/dQw4w9WgXcQ', 'https://m.youtube.com/shorts/dQw4w9WgXcQ', 'https://youtube.com/embed/dQw4w9WgXcQ?t=3']) {
      expect(parseVideo(u)?.embed).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    }
  });
  test('Vimeo y rechazos', () => {
    expect(parseVideo('https://vimeo.com/76979871')?.embed).toBe('https://player.vimeo.com/video/76979871');
    expect(parseVideo('http://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(parseVideo('https://evil.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(parseVideo('https://youtu.be/short')).toBeNull();
    expect(parseVideo('https://user:pw@youtube.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(parseVideo('https://vimeo.com/abc')).toBeNull();
  });
});

describe('portadas', () => {
  test('defaultCover es estable y válido', () => {
    expect(defaultCover('p1')).toBe(defaultCover('p1'));
    expect(/^(gradient|pattern|color):[a-z0-9-]+$/.test(defaultCover('abc'))).toBe(true);
    expect(coverClass('pattern:dots')).toBe('hnt-cover--pattern-dots');
  });
});

describe('herramientas de Notion', () => {
  test('un título desplegable cerrado oculta a sus hijos, como el desplegable', () => {
    const list = [b('t', 'th2', 0, { open: false }), b('hijo', 'text', 1), b('fuera')];
    expect(ids(visible(list))).toBe('t fuera');
    expect(ids(visible([{ ...list[0], open: true }, list[1], list[2]]))).toBe('t hijo:1 fuera');
  });

  test('bloques nuevos nacen con sus datos', () => {
    const t = block('table');
    expect(t.rows).toEqual([['', '', ''], ['', '', ''], ['', '', '']]);
    expect(t.header).toBe(true);
    expect(block('th1').open).toBe(true);
    expect(block('th1').rich).toEqual([]);
  });

  test('convertir en tabla y volver quita las celdas', () => {
    const toTable = turnInto([b('a')], 'a', 'table');
    expect(toTable[0].rows?.length).toBe(3);
    const back = turnInto(toTable, 'a', 'text');
    expect(back[0].rows).toBeUndefined();
    expect(back[0].header).toBeUndefined();
    expect(turnInto([b('h', 'h1')], 'h', 'th1')[0]).toMatchObject({ type: 'th1', open: true, rich: [{ t: 'h' }] });
  });

  test('tabla: celdas, filas y columnas', () => {
    let rows = [['a', 'b'], ['c', 'd']];
    rows = setCell(rows, 1, 0, 'x');
    expect(rows).toEqual([['a', 'b'], ['x', 'd']]);
    expect(addRow(rows, 0)).toEqual([['a', 'b'], ['', ''], ['x', 'd']]);
    expect(addCol(rows, -1)).toEqual([['', 'a', 'b'], ['', 'x', 'd']]);
    expect(removeRow(rows, 0)).toEqual([['x', 'd']]);
    expect(removeCol(rows, 1)).toEqual([['a'], ['x']]);
    expect(removeRow([['solo']], 0)).toEqual([['solo']]);
    expect(removeCol([['solo']], 0)).toEqual([['solo']]);
    const wide = [Array.from({ length: MAX_TABLE_COLS }, () => '')];
    expect(addCol(wide, 0)[0].length).toBe(MAX_TABLE_COLS);
  });

  test('tabla de contenido: títulos normales y desplegables, en orden', () => {
    const list = [b('uno', 'h1'), b('p'), b('dos', 'th2'), b('tres', 'h3')];
    expect(tocEntries(list)).toEqual([{ id: 'uno', level: 1, text: 'uno' }, { id: 'dos', level: 2, text: 'dos' }, { id: 'tres', level: 3, text: 'tres' }]);
  });

  test('duplicar una página: ids nuevos y las subpáginas pasan a ser enlaces', () => {
    const page = { id: 'p1', kind: 'page' as const, title: 'Plan', favorite: true, locked: true, order: 1, created: 1, updated: 1,
      blocks: [b('a'), { id: 's', type: 'page' as const, page: 'hija' }] };
    const copy = duplicatePage(page);
    expect(copy.id).not.toBe('p1');
    expect(copy.title).toBe('Plan (copia)');
    expect(copy.favorite).toBe(false);
    expect(copy.locked).toBe(false);
    expect(copy.blocks[0].id).not.toBe('a');
    expect(copy.blocks[1]).toMatchObject({ type: 'link', page: 'hija' });
    expect(page.blocks[1].type).toBe('page');
  });
});
