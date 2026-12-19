// bun test notes/   (desde center-empty-state-build)
import { describe, expect, test } from 'bun:test';
import { codeState, descendants, inTrash, sortPages, split, summaryOf, titleFromFile, upsert } from './workspace';
import type { Page, Summary } from './types';

const s = (id: string, extra: Partial<Summary> = {}): Summary => ({ id, kind: 'page', title: id, order: 0, created: 0, updated: 0, blocks: 0, ...extra });

describe('espacio de notas', () => {
  test('summaryOf toma la vista previa del primer texto (no del código)', () => {
    const p: Page = { id: 'p', kind: 'page', title: 'T', order: 1, created: 1, updated: 2, blocks: [
      { id: 'a', type: 'code', text: 'x=1' }, { id: 'b', type: 'text', rich: [{ t: '  ' }] }, { id: 'c', type: 'quote', rich: [{ t: 'hola ' }, { t: 'mundo', b: true }] },
    ] };
    const r = summaryOf(p);
    expect(r.preview).toBe('hola mundo');
    expect(r.blocks).toBe(3);
    expect(r.parent).toBeUndefined();
  });
  test('papelera: las hijas se esconden con su madre', () => {
    const list = [s('a', { trashed: true }), s('b', { parent: 'a' }), s('c'), s('d', { parent: 'c' })];
    expect(inTrash(list, 'b')).toBe(true);
    expect(inTrash(list, 'd')).toBe(false);
    const { live, trash } = split(list);
    expect(live.map(x => x.id)).toEqual(['c', 'd']);
    expect(trash.map(x => x.id)).toEqual(['a']);
    expect(descendants(list, 'c')).toEqual(['c', 'd']);
  });
  test('orden y alta', () => {
    const list = [s('b', { updated: 1, title: 'Zeta' }), s('a', { updated: 3, title: 'árbol' })];
    expect(sortPages(list, 'updated').map(x => x.id)).toEqual(['a', 'b']);
    expect(sortPages(list, 'title').map(x => x.id)).toEqual(['a', 'b']);
    expect(upsert(list, s('a', { title: 'X' }))[1].title).toBe('X');
    expect(upsert(list, s('n')).length).toBe(3);
  });
  test('caducidad de códigos y título de archivo', () => {
    const now = 1_000_000_000;
    expect(codeState({ code: 'A', count: 1, bytes: 1, created: 0, expires: now - 1 }, now)).toEqual({ active: false, label: 'Caducado' });
    expect(codeState({ code: 'A', count: 1, bytes: 1, created: 0, expires: now + 5 * 3600000 }, now).label).toBe('Caduca en 5 h');
    expect(codeState({ code: 'A', count: 1, bytes: 1, created: 0, expires: now + 72 * 3600000 }, now).label).toBe('Caduca en 3 días');
    expect(titleFromFile('mis_notas-2026.md')).toBe('mis notas 2026');
  });
});
