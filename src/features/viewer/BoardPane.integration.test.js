// Integration test: BoardPane wired to the REAL <Board> (NOT the stub used by viewer.test.js).
// This exercises the actual click->onMove contract the stub could not: the real BoardSquare
// hands BoardPane `e.target.id` — a STRING flat-index with its quotes stripped — so the
// rotation inverse-map must survive that. Regression guard for the Phase-2 live defect where a
// click on a rotated board stored the raw display index (string) as if it were canonical.
import { describe, test, expect, afterEach } from 'vitest';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { render, fireEvent, act, cleanup, screen } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';

import docsReducer, { openTab, markSaved, selectActivePosition } from '../../model/docSlice';
import uiReducer, { setRotation } from '../../app/uiSlice';
import { createTree, addMove } from '../../model/gameTree';
import { invSymCell, symCell, SYMMETRY_COUNT } from './boardSymmetry';
import BoardPane from './BoardPane';

const theme = createTheme();
const N = 19;

function treeFromLine(moves) {
  let tree = createTree();
  let path = [];
  for (const m of moves) {
    const res = addMove(tree, path, m);
    tree = res.tree;
    path = res.path;
  }
  return { tree, path };
}

function makeStore(moves, cursorPath, game = 1) {
  const store = configureStore({ reducer: { docs: docsReducer, ui: uiReducer } });
  const { tree } = treeFromLine(moves);
  store.dispatch(openTab({ id: 't', kind: 'scratch', title: 'T', game, tree, cursorPath }));
  return store;
}

function renderWith(store, node) {
  return render(
    <Provider store={store}>
      <ThemeProvider theme={theme}>{node}</ThemeProvider>
    </Provider>
  );
}

// The real BoardSquare renders each cell's hit-rect with id=`"<flatIndex>"` (literal quotes).
function rectFor(container, displayCell) {
  return [...container.querySelectorAll('rect[id]')].find((r) => r.id === `"${displayCell}"`);
}

afterEach(() => cleanup());

describe('BoardPane + real Board — touch tap-confirm', () => {
  // Staging player 1 on 183 captures 181 and 182 in the preview, so both look empty there.
  const LINE = [180, 181, 100, 182];

  function renderStaged(cell) {
    const store = makeStore(LINE, [0, 0, 0, 0]);
    const { container } = renderWith(store, <BoardPane pointerCoarse />);
    const tap = (c) => fireEvent.click(rectFor(container, c));
    tap(cell);
    return { store, tap };
  }

  test('a staged stone survives the first save of its tab', () => {
    const { store } = renderStaged(183);
    act(() => { store.dispatch(markSaved({ tab: store.getState().docs.tabs[0], aid: 7 })); });
    fireEvent.click(screen.getByLabelText('Confirm move'));
    expect(selectActivePosition(store.getState()).moves).toEqual([...LINE, 183]);
  });

  test('a cell that only looks empty because of the staged stone cannot be staged over a real stone', () => {
    const { store, tap } = renderStaged(183);
    tap(181);
    expect(screen.getByTestId('board-pane').getAttribute('data-shake')).toBe('true');

    fireEvent.click(screen.getByLabelText('Confirm move')); // the staged stone is still 183
    expect(selectActivePosition(store.getState()).moves).toEqual([...LINE, 183]);
  });

  test('the staged stone still moves to another free cell', () => {
    const { store, tap } = renderStaged(183);
    tap(220);
    fireEvent.click(screen.getByLabelText('Confirm move'));
    expect(selectActivePosition(store.getState()).moves).toEqual([...LINE, 220]);
  });

  test('a staged stone does not follow the user to another tab on the same line', () => {
    const { store } = renderStaged(183);
    const { tree } = treeFromLine(LINE);
    act(() => {
      store.dispatch(openTab({ id: 'other', kind: 'scratch', title: 'O', game: 1, tree, cursorPath: [0, 0, 0, 0] }));
    });
    expect(screen.queryByLabelText('Confirm move')).toBeNull();
  });
});

describe('BoardPane + real Board — rotation-aware move input', () => {
  test('a click on the rotated board stores the CANONICAL cell and paints the stone under the cursor', () => {
    const store = makeStore([180], [0]); // one centre stone; the centre is rotation-invariant
    const { container } = renderWith(store, <BoardPane />);

    fireEvent.click(screen.getByLabelText('Rotate board')); // rotation -> 1 (non-identity)

    const displayCell = 200; // an empty interior cell on the rotated view
    const expectedCanonical = invSymCell(displayCell, 1, N); // 198
    expect(expectedCanonical).not.toBe(displayCell); // the transform must actually move it

    const target = rectFor(container, displayCell);
    expect(target).toBeTruthy();
    act(() => {
      fireEvent.click(target);
    });

    // 1) the stored move is the canonical preimage, as a number (tree stays canonical)
    expect(selectActivePosition(store.getState()).moves).toEqual([180, expectedCanonical]);

    // 2) the stone paints at the CLICKED display cell — its group now holds a placed Stone
    const g = rectFor(container, displayCell).closest('g');
    expect(g).toBeTruthy();
    expect(g.querySelector('circle[filter="url(#shadow)"]')).toBeTruthy();
  });
});

describe('BoardPane + real Board — a pass under every board orientation', () => {
  const stoneCells = (container) =>
    [...container.querySelectorAll('rect[id]')]
      .filter((r) => r.closest('g').querySelector('circle[filter="url(#shadow)"]'))
      .map((r) => Number(r.id.replace(/"/g, '')))
      .sort((a, b) => a - b);

  test.each([
    ['Go 19x19', 19, 19],
    ['Go 9x9', 21, 9],
    ['Go 13x13', 23, 13],
    ['Renju 15x15', 31, 15],
  ])('%s draws the stones and nothing for the pass', (_, game, n) => {
    const centre = (n * n - 1) / 2;
    const pass = n * n;
    for (const moves of [[centre, pass, 1], [centre, 1, pass]]) {
      const store = makeStore(moves, [0, 0, 0], game);
      const { container } = renderWith(store, <BoardPane />);
      for (let s = 0; s < SYMMETRY_COUNT; s++) {
        act(() => {
          store.dispatch(setRotation(s));
        });
        expect(stoneCells(container), `orientation ${s}`).toEqual(
          [centre, symCell(1, s, n)].sort((a, b) => a - b)
        );
      }
      cleanup();
    }
  });
});
