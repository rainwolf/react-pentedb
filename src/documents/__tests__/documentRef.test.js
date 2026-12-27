import { describe, test, expect } from 'vitest';
import { mainline } from '../../model/gameTree';
import { documentTabId, documentRefOfTab, toTab } from '../documentRef';

const header = { gid: 5, game: 3, player1: { name: 'Alice' }, player2: { name: 'Bob' }, winner: 1 };
const wire = { v: 1, root: { m: null, kids: [{ m: 180, kids: [{ m: 199 }] }] } };

describe('document reference <-> tab', () => {
  test.each([
    ['archive', 'g:5', { kind: 'game', gid: 5 }],
    ['personal', 'w:5', { kind: 'game', gid: 5 }],
    ['analysis', 'a:5', { kind: 'analysis', aid: 5 }],
  ])('%s 5 <-> %s', (kind, id, fields) => {
    expect(documentTabId({ kind, id: 5 })).toBe(id);
    expect(documentRefOfTab({ id, ...fields })).toEqual({ kind, id: 5 });
  });

  test('a scratch tab, or no tab, represents no document', () => {
    expect(documentRefOfTab({ id: 'p:1:180', kind: 'scratch' })).toBeNull();
    expect(documentRefOfTab(null)).toBeNull();
  });
});

describe('toTab', () => {
  test.each([
    ['archive', 'g:5'],
    ['personal', 'w:5'],
  ])('%s game opens at its final move', (kind, id) => {
    const { tree, ...tab } = toTab({ kind, id: 5 }, { header, moves: [180, 199, 210] });
    expect(tab).toEqual({ id, kind: 'game', title: 'Alice vs Bob', game: 3, gid: 5, cursorPath: [0, 0, 0] });
    expect(mainline(tree)).toEqual([180, 199, 210]);
  });

  test('analysis opens at the root', () => {
    const { tree, ...tab } = toTab({ kind: 'analysis', id: 5 }, { aid: 5, name: 'Trap', game: 3, tree: wire });
    expect(tab).toEqual({ id: 'a:5', kind: 'analysis', title: 'Trap', game: 3, aid: 5, cursorPath: [] });
    expect(mainline(tree)).toEqual([180, 199]);
  });

  test.each([
    ['one player missing', 'personal', { header: { ...header, player2: null }, moves: [] }, 'Alice'],
    ['no players', 'personal', { header: { gid: 5, game: 3 }, moves: [] }, 'Game 5'],
    ['unnamed analysis', 'analysis', { aid: 5, name: '', game: 3, tree: wire }, 'Analysis 5'],
  ])('title: %s', (_label, kind, response, title) => {
    expect(toTab({ kind, id: 5 }, response).title).toBe(title);
  });

  test('the fallback game applies only when the response names none', () => {
    const ref = { kind: 'personal', id: 5 };
    expect(toTab(ref, { header, moves: [] }, 7).game).toBe(3);
    expect(toTab(ref, { header: { gid: 5 }, moves: [] }, 7).game).toBe(7);
  });
});
