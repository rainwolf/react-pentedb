// Saving and recovering through the real workbench UI on the real API slice.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, fireEvent, waitFor, act, cleanup } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';

import { openTab, activateTab, applyMove, closeTab } from '../../../model/docSlice';
import { mainline, fromWire } from '../../../model/gameTree';
import { buildTreeFromMoves } from '../../../shell/gameTab';
import { ThemeModeProvider } from '../../../shell/theme';
import AppRoutes from '../../../app/router';
import { stubServer, makeStore } from '../../../documents/__tests__/stubServer';
import { readAllRecovery } from '../recovery';
import './localStorage';

vi.mock('../../../board/Board', () => ({ default: () => <div data-testid="board-stub" /> }));

const ANALYSES = '/api/db/analyses';
const theme = createTheme();
let server;
let store;

const renderAt = (url) =>
  render(
    <Provider store={store}>
      <ThemeModeProvider>
        <ThemeProvider theme={theme}>
          <MemoryRouter initialEntries={[url]} useTransitions={false}>
            <AppRoutes />
          </MemoryRouter>
        </ThemeProvider>
      </ThemeModeProvider>
    </Provider>
  );
const tabs = () => store.getState().docs.tabs;
const summary = () => tabs().map(({ id, title, dirty, aid }) => ({ id, title, dirty, aid }));
const dispatch = (action) => act(() => { store.dispatch(action); });
const settle = (answer) =>
  act(async () => {
    answer();
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  });
const saveButton = () => screen.getByRole('button', { name: 'Save analysis' });
const saveAs = async (name) => {
  fireEvent.click(saveButton());
  fireEvent.change(await screen.findByLabelText('Name'), { target: { value: name } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
};
const dialogClosed = () => waitFor(() => expect(screen.queryByLabelText('Name')).toBeNull());
const cancelDialog = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await dialogClosed();
};

beforeEach(() => {
  window.localStorage.clear();
  server = stubServer();
  store = makeStore();
  server.reply('/api/db/ping', { ok: true, auth: 'me', dbAccess: true });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe('a save that completes after the user moved on', () => {
  const LINE_A = [180, 181, 182];
  let release;

  // Two dirty scratch tabs, A (active) and B; A's save is in flight and its dialog cancelled.
  beforeEach(async () => {
    for (const [id, moves] of [['A', LINE_A], ['B', [180, 200, 201]]]) {
      const { tree, path } = buildTreeFromMoves(moves.slice(0, -1));
      store.dispatch(openTab({ id, title: id, game: 1, tree, cursorPath: path }));
      store.dispatch(applyMove(moves.at(-1)));
    }
    store.dispatch(activateTab('A'));
    renderAt(`/p/1/${LINE_A.join('-')}`);
    release = server.hold(ANALYSES);
    await waitFor(() => expect(store.getState().api.queries['ping(undefined)']?.status).toBe('fulfilled'));
    await saveAs('Saved A');
    await waitFor(() => expect(server.methods(ANALYSES)).toEqual(['POST']));
    await cancelDialog();
  });

  const B = { id: 'B', title: 'B', dirty: true, aid: undefined };

  test('marks the tab that was saved, not the active one', async () => {
    dispatch(activateTab('B'));
    await settle(() => release({ aid: 42 }));
    expect(summary()).toEqual([{ id: 'a:42', title: 'Saved A', dirty: false, aid: 42 }, B]);
    expect(store.getState().docs.activeTabId).toBe('B');
  });

  test('a tab edited meanwhile adopts the id but keeps its edits unsaved and recoverable', async () => {
    dispatch(applyMove(183));
    fireEvent(window, new Event('beforeunload'));
    await settle(() => release({ aid: 42 }));
    expect(summary()).toEqual([{ id: 'a:42', title: 'Saved A', dirty: true, aid: 42 }, B]);
    const snapshots = readAllRecovery().filter((e) => e.name !== 'B');
    expect(snapshots).toMatchObject([{ id: 'a:42', aid: 42, user: 'me' }]);
    expect(mainline(fromWire(snapshots[0].tree))).toEqual([...LINE_A, 183]);
  });

  test('marks nothing when the tab was closed', async () => {
    dispatch(closeTab('A'));
    await settle(() => release({ aid: 42 }));
    expect(summary()).toEqual([B]);
  });

  test('does not mark a new tab that reuses the id of the closed one', async () => {
    dispatch(closeTab('A'));
    dispatch(openTab({ id: 'A', title: 'New', game: 1 }));
    await settle(() => release({ aid: 42 }));
    expect(summary()).toEqual([B, { id: 'A', title: 'New', dirty: false, aid: undefined }]);
  });

  test.each([
    ['success', { aid: 42 }, 200],
    ['failure', { error: { message: 'down' } }, 500],
  ])('its %s leaves the dialog of another tab alone', async (_label, body, status) => {
    dispatch(activateTab('B'));
    fireEvent.click(saveButton());
    await screen.findByLabelText('Name');
    await settle(() => release(body, status));
    await new Promise((resolve) => { setTimeout(resolve, 300); }); // MUI's closing transition
    expect(screen.getByLabelText('Name').value).toBe('B');
    expect(screen.queryByText(/could not save/i)).toBeNull();
  });
});

describe('Ctrl+S pressed again while the save is out', () => {
  let release;
  beforeEach(async () => {
    const { tree, path } = buildTreeFromMoves([180, 181]);
    store.dispatch(openTab({ id: 'A', title: 'A', game: 1, tree, cursorPath: path }));
    renderAt('/p/1/180-181');
    release = server.hold(ANALYSES);
    await waitFor(() => expect(store.getState().api.queries['ping(undefined)']?.status).toBe('fulfilled'));
    await saveAs('Saved A');
    await waitFor(() => expect(server.methods(ANALYSES)).toEqual(['POST']));
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
  });

  test('the dialog still closes on success', async () => {
    await settle(() => release({ aid: 42 }));
    await dialogClosed();
    expect(summary()).toEqual([{ id: 'a:42', title: 'Saved A', dirty: false, aid: 42 }]);
  });

  test('the dialog still shows a failure', async () => {
    await settle(() => release({ error: { message: 'down' } }, 500));
    expect(screen.getByText(/could not save/i)).toBeTruthy();
  });
});

describe('edits on a loaded game', () => {
  const header = {
    gid: 5, game: 1, player1: { name: 'Alice' }, player2: { name: 'Bob' }, winner: 1, playDate: '2020-01-01T00:00:00Z',
  };
  const GAME = { header, moves: [180, 181] };
  const KINDS = [
    ['archive', '/g/5', '/api/db/games/5', 'g:5'],
    ['personal', '/w/5', '/api/db/collection/5', 'w:5'],
  ];

  test.each(KINDS)('an edited %s game is saved as a new analysis', async (_kind, url, path, id) => {
    server.reply(path, GAME);
    server.reply(ANALYSES, { aid: 42 });
    renderAt(url);
    await waitFor(() => expect(tabs().map((t) => t.id)).toEqual([id]));
    expect(saveButton().disabled).toBe(true);

    dispatch(applyMove(200));
    expect(saveButton().disabled).toBe(false);
    await saveAs('My version');
    await waitFor(() => expect(tabs()[0].id).toBe('a:42'));
    expect(tabs()).toMatchObject([{ kind: 'analysis', aid: 42, title: 'My version', dirty: false }]);
    expect(tabs()[0].gid).toBeUndefined();
    expect(server.methods(ANALYSES)).toEqual(['POST']);
    expect(new Set(server.methods(path))).toEqual(new Set(['GET']));
  });

  test.each(KINDS)('an edited %s game survives a reload as the same document', async (_kind, url, path, id) => {
    server.reply(path, GAME);
    renderAt(url);
    await waitFor(() => expect(tabs()).toHaveLength(1));
    dispatch(applyMove(200));
    fireEvent(window, new Event('beforeunload'));
    cleanup();

    store = makeStore();
    const release = server.hold(path);
    renderAt(url);
    fireEvent.click(await screen.findByRole('button', { name: 'Restore' }));
    await settle(() => release(GAME));
    expect(tabs()).toMatchObject([{ id, kind: 'game', gid: 5, title: 'Alice vs Bob', dirty: true }]);
    expect(mainline(tabs()[0].tree)).toEqual([180, 181, 200]);
    expect(readAllRecovery()).toEqual([]);
  });
});
