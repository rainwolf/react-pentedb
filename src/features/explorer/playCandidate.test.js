// Playing an explorer candidate, by board disc or list row, against the real RTK Query slice: the
// candidates stay on screen for the 150 ms debounce after a move, so a second click can still hit
// them. (Hand-mocked hooks would hide that timing.)
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { Provider } from 'react-redux';
import { render, screen, fireEvent, act, cleanup, waitFor } from '@testing-library/react';

import { openTab, markSaved, selectActivePosition } from '../../model/docSlice';
import { buildTreeFromMoves } from '../../shell/gameTab';
import { stubServer, makeStore } from '../../documents/__tests__/stubServer';
import { setRotation } from '../../app/uiSlice';
import BoardPane from '../viewer/BoardPane';
import useKeyboardNav from '../viewer/useKeyboardNav';
import { symCell } from '../viewer/boardSymmetry';
import ExplorerPanel from './ExplorerPanel';

const STATS_PATH = '/api/db/position-stats';
const STATS = {
  totalGames: 40,
  totalWinPct: 55,
  rotation: 0,
  nextMoves: [
    { move: 200, games: 10, wins: 6, winPct: 60 },
    { move: 220, games: 30, wins: 9, winPct: 30 },
  ],
};

let server;
beforeEach(() => {
  server = stubServer();
  server.reply('/api/db/ping', { ok: true, auth: null, dbAccess: true });
  server.reply(STATS_PATH, STATS);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function open(store, id, moves, game = 1) {
  const { tree, path } = buildTreeFromMoves(moves);
  store.dispatch(openTab({ id, kind: 'scratch', title: id, game, tree, cursorPath: path }));
}

function Explorer({ pointerCoarse }) {
  useKeyboardNav();
  return (
    <>
      <BoardPane pointerCoarse={pointerCoarse} />
      <ExplorerPanel />
    </>
  );
}

async function renderCandidates({ moves = [180], game = 1, pointerCoarse = false } = {}) {
  const store = makeStore();
  open(store, 't', moves, game);
  const { container } = render(
    <Provider store={store}>
      <Explorer pointerCoarse={pointerCoarse} />
    </Provider>
  );
  await waitFor(() => expect(screen.queryAllByTestId(/^stats-row-/)).not.toHaveLength(0));
  const disc = (cell) => container.querySelector(`circle[data-canonical="${cell}"]`);
  const controls = {
    'board disc': () => disc(200),
    'list row': () => screen.getByTestId('stats-row-200'),
  };
  const boardCell = (cell) => [...container.querySelectorAll('rect[id]')].find((r) => r.id === `"${cell}"`);
  const hasStone = (cell) => !!boardCell(cell).closest('g').querySelector('circle[filter="url(#shadow)"]');
  return { store, controls, container, disc, boardCell, hasStone };
}

const line = (store) => selectActivePosition(store.getState()).moves;
const settleDebounce = () => act(() => new Promise((resolve) => setTimeout(resolve, 200)));

describe.each(['board disc', 'list row'])('clicking a candidate %s', (name) => {
  test('twice in quick succession plays one stone', async () => {
    const { store, controls } = await renderCandidates();
    const control = controls[name]();
    fireEvent.click(control);
    fireEvent.click(control);
    expect(line(store)).toEqual([180, 200]);
  });

  test('just after switching to a tab on another line plays nothing there', async () => {
    const { store, controls } = await renderCandidates();
    const control = controls[name]();
    act(() => open(store, 'other', [180, 181]));
    fireEvent.click(control);
    expect(line(store)).toEqual([180, 181]);
  });

  test('plays in the now active tab after switching to one on the same line', async () => {
    const { store, controls } = await renderCandidates();
    await settleDebounce();
    act(() => open(store, 'other', [180]));
    await settleDebounce();
    fireEvent.click(controls[name]());
    expect(store.getState().docs.activeTabId).toBe('other');
    expect(line(store)).toEqual([180, 200]);
  });

  test('still plays when the tab id changed but the line did not, without a refetch', async () => {
    const { store, controls } = await renderCandidates();
    await settleDebounce();
    act(() => {
      store.dispatch(markSaved({ tab: store.getState().docs.tabs[0], aid: 7 })); // re-keys the tab to a:7
    });
    await settleDebounce();
    expect(server.count(STATS_PATH)).toBe(1);
    fireEvent.click(controls[name]());
    expect(line(store)).toEqual([180, 200]);
  });
});

describe('tapping a board disc on a coarse pointer', () => {
  test('stages the stone like a tap on the board; Confirm plays it', async () => {
    const { store, disc, hasStone } = await renderCandidates({ pointerCoarse: true });
    act(() => {
      store.dispatch(setRotation(1));
    });
    fireEvent.click(disc(200));
    expect(line(store)).toEqual([180]);
    expect(hasStone(symCell(200, 1, 19))).toBe(true);
    expect(disc(200)).toBeNull(); // it would cover the staged stone
    fireEvent.click(screen.getByLabelText('Confirm move'));
    expect(line(store)).toEqual([180, 200]);
  });

  test('a tap on another disc or cell moves the staged stone', async () => {
    const { store, disc, boardCell, hasStone } = await renderCandidates({ pointerCoarse: true });
    fireEvent.click(boardCell(100));
    fireEvent.click(disc(200));
    expect(hasStone(100)).toBe(false);
    expect(hasStone(200)).toBe(true);
    fireEvent.click(disc(220));
    expect(disc(200)).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Confirm move'));
    expect(line(store)).toEqual([180, 220]);
  });

  test('a disc left over from another tab stages nothing', async () => {
    const { store, disc } = await renderCandidates({ pointerCoarse: true });
    const leftover = disc(200);
    act(() => open(store, 'other', [180, 181]));
    fireEvent.click(leftover);
    expect(screen.queryByLabelText('Confirm move')).toBeNull();
  });
});

describe('a pass among the candidates', () => {
  test.each([
    ['Go 19x19', 19, 19, [60]],
    ['Go 9x9', 21, 9, [40]],
    ['Go 13x13', 23, 13, [84]],
    ['Renju', 31, 15, [112]],
    ['Go, after a pass', 19, 19, [60, 361]],
  ])('%s: is listed as PASS, has no disc, and plays from the list', async (_, game, n, moves) => {
    const pass = n * n;
    server.reply(STATS_PATH, {
      ...STATS,
      nextMoves: [{ move: pass, games: 12, wins: 6, winPct: 50 }, { move: 2, games: 10, wins: 6, winPct: 60 }],
    });
    const { store, container, disc } = await renderCandidates({ game, moves });
    const row = screen.getByTestId(`stats-row-${pass}`);
    expect(row.textContent).toMatch(/^PASS/);
    expect(disc(2)).toBeTruthy();
    expect(container.querySelectorAll('[data-testid="heat-overlay"] circle')).toHaveLength(1);
    fireEvent.click(row);
    expect(line(store)).toEqual([...moves, pass]);
  });
});

describe('an empty cell among the candidates after two passes in Go', () => {
  test.each(['board disc', 'list row'])('clicking its %s is refused', async (name) => {
    const moves = [60, 361, 361];
    const { store, controls } = await renderCandidates({ game: 19, moves });
    fireEvent.click(controls[name]());
    expect(line(store)).toEqual(moves);
    expect(screen.getByTestId('board-pane')).toBeTruthy();
  });
});

describe('a hovered candidate that disappears', () => {
  const steps = {
    keyboard: {
      back: () => fireEvent.keyDown(window, { key: 'ArrowLeft' }),
      forward: () => fireEvent.keyDown(window, { key: 'ArrowRight' }),
    },
    wheel: {
      back: () => fireEvent.wheel(screen.getByTestId('board-pane'), { deltaY: -120, altKey: true }),
      forward: () => fireEvent.wheel(screen.getByTestId('board-pane'), { deltaY: 120, altKey: true }),
    },
  };

  test.each([
    ['board disc', 'keyboard'],
    ['board disc', 'wheel'],
    ['list row', 'keyboard'],
    ['list row', 'wheel'],
  ])('(%s, left by %s) is not highlighted when it comes back', async (name, by) => {
    const { controls, disc } = await renderCandidates({ moves: [180, 181] });
    fireEvent.mouseEnter(controls[name]());
    expect(disc(200).getAttribute('data-hover')).toBe('true');

    server.reply(STATS_PATH, { ...STATS, nextMoves: [STATS.nextMoves[1]] });
    steps[by].back();
    await waitFor(() => expect(disc(200)).toBeNull());
    await waitFor(() => expect(disc(220)).toBeTruthy());

    server.reply(STATS_PATH, STATS);
    steps[by].forward();
    await waitFor(() => expect(disc(200)).toBeTruthy());
    expect(disc(200).getAttribute('data-hover')).toBe('false');
    expect(screen.getByTestId('stats-row-200').getAttribute('data-active-hover')).toBe('false');
  });
});
