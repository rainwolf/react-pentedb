// playCells: the one way UI code adds moves. Table over its three outcomes.
import { describe, test, expect } from 'vitest';
import { configureStore } from '@reduxjs/toolkit';

import docsReducer, { openTab, activateTab, navPrev, markSaved, selectActivePosition } from '../../model/docSlice';
import { buildTreeFromMoves } from '../../shell/gameTab';
import { playCells } from './moveEntry';

const PENTE = 1;
const CONNECT6 = 13;
const GO_9X9 = 21;

function makeStore(moves, game = PENTE) {
  const store = configureStore({ reducer: { docs: docsReducer } });
  const { tree, path } = buildTreeFromMoves(moves);
  store.dispatch(openTab({ id: 't', kind: 'scratch', title: 'T', game, tree, cursorPath: path }));
  return store;
}

const activePosition = (store) => selectActivePosition(store.getState());

// Player 1 on 180, player 2 on 181 and 182: player 1 on 183 captures the pair.
const BEFORE_CAPTURE = [180, 181, 100, 182];
const AFTER_CAPTURE = [...BEFORE_CAPTURE, 183];

describe('playCells', () => {
  test.each([
    ['a free cell', PENTE, [180], [200]],
    ['a cell freed by a capture', PENTE, AFTER_CAPTURE, [181]],
    ['a Connect6 pair', CONNECT6, [180], [200, 201]],
    ['a pass', GO_9X9, [40], [81]],
    ['a third pass', GO_9X9, [40, 81, 81], [81]],
    ['the last cell of a small board', GO_9X9, [40], [80]],
  ])('played: %s is appended to the line', (_, game, line, cells) => {
    const store = makeStore(line, game);
    expect(store.dispatch(playCells({ cells, seen: activePosition(store) }))).toBe('played');
    expect(activePosition(store).moves).toEqual([...line, ...cells]);
  });

  test.each([
    ['an occupied cell', PENTE, [180], [180]],
    ['a cell whose stone the next move would capture', PENTE, BEFORE_CAPTURE, [181]],
    ['a cell past the pass', GO_9X9, [40], [82]],
    ['a pass in a variant that has none', PENTE, [180], [361]],
    ['an empty cell after two passes, when only stones can be marked dead', GO_9X9, [40, 81, 81], [41]],
    ['a negative cell', PENTE, [180], [-1]],
    ['a string cell', PENTE, [180], ['200']],
    ['a fraction', PENTE, [180], [200.5]],
    ['a missing cell', PENTE, [180], [undefined]],
    ['a pair whose second cell is occupied', CONNECT6, [180], [200, 180]],
    ['a pair on one cell', CONNECT6, [180], [200, 200]],
  ])('illegal: %s changes nothing', (_, game, line, cells) => {
    const store = makeStore(line, game);
    const before = store.getState();
    expect(store.dispatch(playCells({ cells, seen: activePosition(store) }))).toBe('illegal');
    expect(store.getState()).toBe(before);
  });

  test('stale: another tab is active, even one on the same line', () => {
    const store = makeStore([180]);
    const seen = activePosition(store);
    const { tree, path } = buildTreeFromMoves([180]);
    store.dispatch(openTab({ id: 'other', kind: 'scratch', title: 'O', game: PENTE, tree, cursorPath: path }));
    const before = store.getState();
    expect(store.dispatch(playCells({ cells: [200], seen }))).toBe('stale');
    expect(store.getState()).toBe(before);
    store.dispatch(activateTab('t'));
    expect(store.dispatch(playCells({ cells: [200], seen }))).toBe('played');
  });

  test('played: the first save changed the tab id meanwhile', () => {
    const store = makeStore([180]);
    const seen = activePosition(store);
    store.dispatch(markSaved({ tab: store.getState().docs.tabs[0], aid: 7 }));
    expect(store.getState().docs.activeTabId).toBe('a:7');
    expect(store.dispatch(playCells({ cells: [200], seen }))).toBe('played');
  });

  test('stale: the cursor moved, or the same cells were already played', () => {
    const store = makeStore([180, 200]);
    const seen = activePosition(store);
    expect(store.dispatch(playCells({ cells: [201], seen }))).toBe('played');
    expect(store.dispatch(playCells({ cells: [201], seen }))).toBe('stale');
    expect(activePosition(store).moves).toEqual([180, 200, 201]);
    store.dispatch(navPrev());
    store.dispatch(navPrev());
    expect(store.dispatch(playCells({ cells: [201], seen }))).toBe('stale');
    expect(activePosition(store).moves).toEqual([180]);
  });

  test('stale: no tab is open', () => {
    const store = configureStore({ reducer: { docs: docsReducer } });
    expect(store.dispatch(playCells({ cells: [200], seen: null }))).toBe('stale');
  });
});
