// Two browser windows share one localStorage, but each has its own instance of the recovery module.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { act, render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';

import { mainline, fromWire, toWire } from '../../../model/gameTree';
import { buildTreeFromMoves } from '../../../shell/gameTab';
import { ThemeModeProvider } from '../../../shell/theme';
import AppRoutes from '../../../app/router';
import { api } from '../../../app/api';
import { applyMove } from '../../../model/docSlice';
import { stubServer, makeStore } from '../../../documents/__tests__/stubServer';
import { RECOVERY_PREFIX, writeRecovery, clearRecovery, readAllRecovery } from '../recovery';
// The query makes this a second instance of the module.
import * as other from '../recovery?otherWindow';
import './localStorage';

vi.mock('../../../board/Board', () => ({ default: () => <div data-testid="board-stub" /> }));

const tab = (id, title, moves, fields = {}) => ({ id, title, game: 1, kind: 'scratch', tree: buildTreeFromMoves(moves).tree, ...fields });
const lines = () => readAllRecovery().map((e) => mainline(fromWire(e.tree)));

const PING = '/api/db/ping';
const ACCESS = { ok: true, auth: 'me', dbAccess: true };

let server;
let store;
const renderWorkbench = () =>
  render(
    <Provider store={store}>
      <ThemeModeProvider>
        <MemoryRouter useTransitions={false}>
          <AppRoutes />
        </MemoryRouter>
      </ThemeModeProvider>
    </Provider>
  );
const restoredLines = () => store.getState().docs.tabs.filter((t) => t.dirty).map((t) => mainline(t.tree));

beforeEach(() => {
  window.localStorage.clear();
  server = stubServer();
  server.reply(PING, ACCESS);
  store = makeStore();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  window.localStorage.clear();
});

describe('recovery snapshots of two windows', () => {
  test('neither overwriting nor clearing reaches the other window', () => {
    writeRecovery(tab('tab1', 'Mine', [180, 181]));
    other.writeRecovery(tab('tab1', 'Theirs', [180, 200]));
    expect(lines()).toHaveLength(2);
    clearRecovery('tab1');
    expect(lines()).toEqual([[180, 200]]);
  });

  test('discarding the offer keeps what the other window wrote since', async () => {
    writeRecovery(tab('tab1', 'Mine', [180, 181]));
    renderWorkbench();
    const discard = await screen.findByRole('button', { name: 'Discard' });
    other.writeRecovery(tab('tab1', 'Theirs', [180, 200]));
    fireEvent.click(discard);
    expect(lines()).toEqual([[180, 200]]);
  });

  test('discarding an older offer keeps the newer snapshot under the same key', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1000 });
    other.writeRecovery(tab('tab1', 'Theirs', [180, 200]));
    renderWorkbench();
    const discard = await screen.findByRole('button', { name: 'Discard' });
    vi.setSystemTime(2000);
    other.writeRecovery(tab('tab1', 'Theirs', [180, 200, 201]));
    fireEvent.click(discard);
    expect(lines()).toEqual([[180, 200, 201]]);
  });

  test('restoring brings back every snapshot, also those that share a tab id', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1000 });
    other.writeRecovery(tab('tab1', 'Theirs', [180, 200]));
    other.writeRecovery(tab('a:7', 'Study', [180, 210], { kind: 'analysis', aid: 7 }));
    vi.setSystemTime(2000);
    writeRecovery(tab('tab1', 'Mine', [180, 181]));
    writeRecovery(tab('tab2', 'Mine too', [180, 182]));
    writeRecovery(tab('a:7', 'Study', [180, 211], { kind: 'analysis', aid: 7 }));
    renderWorkbench();
    fireEvent.click(await screen.findByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(restoredLines()).toHaveLength(5));
    expect(restoredLines()).toEqual(expect.arrayContaining([[180, 200], [180, 210], [180, 181], [180, 182], [180, 211]]));
    const { tabs } = store.getState().docs;
    expect(new Set(tabs.map((t) => t.id)).size).toBe(tabs.length);
    // The newest version stays the document; the older one becomes a separate position.
    expect(tabs.filter((t) => t.aid === 7).map((t) => mainline(t.tree))).toEqual([[180, 211]]);
    expect(readAllRecovery()).toEqual([]);
  });

  test('a snapshot from before windows had their own keys is still offered and restored', async () => {
    const { tree } = buildTreeFromMoves([180, 199]);
    window.localStorage.setItem(
      `${RECOVERY_PREFIX}a:7`,
      JSON.stringify({ id: 'a:7', name: 'Old', game: 1, aid: 7, tree: toWire(tree), ts: 1 })
    );
    renderWorkbench();
    fireEvent.click(await screen.findByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(restoredLines()).toEqual([[180, 199]]));
    expect(store.getState().docs.tabs.find((t) => t.aid === 7)).toMatchObject({ id: 'a:7', kind: 'analysis', title: 'Old' });
    expect(readAllRecovery()).toEqual([]);
  });
});

describe('unsaved work when access is lost', () => {
  const askAgain = () => act(() => store.dispatch(api.endpoints.ping.initiate(undefined, { forceRefetch: true })));
  const editThenLose = async (...reply) => {
    renderWorkbench();
    await screen.findByTestId('board-stub');
    act(() => { store.dispatch(applyMove(181)); });
    expect(restoredLines()).toEqual([[180, 181]]);
    server.reply(PING, ...reply);
    await askAgain();
    await screen.findByTestId('access-gate');
    expect(screen.queryByTestId('board-stub')).toBeNull();
  };

  test.each([
    ['the subscription ended', { ok: true, auth: 'me', dbAccess: false }, 200],
    ['the login ended', { ok: true, auth: null, dbAccess: false }, 200],
    ['the access check failed', { error: { code: 'x', message: 'x' } }, 500],
  ])('is offered on the next visit after %s', async (_why, body, status) => {
    await editThenLose(body, status);
    fireEvent(window, new Event('beforeunload'));
    cleanup();
    expect(lines()).toEqual([[180, 181]]);

    store = makeStore();
    server.reply(PING, ACCESS);
    renderWorkbench();
    fireEvent.click(await screen.findByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(restoredLines()).toEqual([[180, 181]]));
  });

  test('is kept for its own user when someone else logs in', async () => {
    await editThenLose({ ok: true, auth: null, dbAccess: false });
    fireEvent(window, new Event('beforeunload'));
    const visitAs = async (auth) => {
      cleanup();
      store = makeStore();
      server.reply(PING, { ...ACCESS, auth });
      renderWorkbench();
      await screen.findByTestId('board-stub');
    };
    await visitAs('someone else');
    expect(screen.queryByText(/restore unsaved work/i)).toBeNull();
    expect(lines()).toEqual([[180, 181]]);

    await visitAs('me');
    fireEvent.click(await screen.findByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(restoredLines()).toEqual([[180, 181]]));
    expect(readAllRecovery()).toEqual([]);
  });

  test('is not replaced by a restored snapshot with the same tab id when access returns', async () => {
    await editThenLose({ ok: true, auth: 'me', dbAccess: false });
    const [live] = store.getState().docs.tabs;
    other.writeRecovery(tab(live.id, 'Theirs', [180, 200]));
    server.reply(PING, ACCESS);
    await askAgain();
    fireEvent.click(await screen.findByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(restoredLines()).toEqual([[180, 181], [180, 200]]));
    expect(store.getState().docs.tabs[0]).toMatchObject({ id: live.id, uid: live.uid });
  });

  test('is still open, with nothing to restore, when access returns without leaving the page', async () => {
    await editThenLose({ ok: true, auth: 'me', dbAccess: false });
    server.reply(PING, ACCESS);
    await askAgain();
    await screen.findByTestId('board-stub');
    expect(restoredLines()).toEqual([[180, 181]]);
    expect(screen.queryByText(/restore unsaved work/i)).toBeNull();
  });
});
