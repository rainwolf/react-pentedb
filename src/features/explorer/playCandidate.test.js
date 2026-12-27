// Playing an explorer candidate, by board disc or list row, against the real RTK Query slice: the
// candidates stay on screen for the 150 ms debounce after a move, so a second click can still hit
// them. (Hand-mocked hooks would hide that timing.)
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { Provider } from 'react-redux';
import { render, screen, fireEvent, act, cleanup, waitFor } from '@testing-library/react';

import { openTab, markSaved, selectActivePosition } from '../../model/docSlice';
import { buildTreeFromMoves } from '../../shell/gameTab';
import { stubServer, makeStore } from '../../documents/__tests__/stubServer';
import BoardHeatOverlay from './BoardHeatOverlay';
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

function open(store, id, moves) {
  const { tree, path } = buildTreeFromMoves(moves);
  store.dispatch(openTab({ id, kind: 'scratch', title: id, game: 1, tree, cursorPath: path }));
}

async function renderCandidates() {
  const store = makeStore();
  open(store, 't', [180]);
  const { container } = render(
    <Provider store={store}>
      <BoardHeatOverlay />
      <ExplorerPanel />
    </Provider>
  );
  await waitFor(() => expect(container.querySelector('circle[data-canonical="200"]')).toBeTruthy());
  const controls = {
    'board disc': () => container.querySelector('circle[data-canonical="200"]'),
    'list row': () => screen.getByTestId('stats-row-200'),
  };
  return { store, controls };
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
