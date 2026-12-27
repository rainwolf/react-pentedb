// The document module as its callers use it: rendered UI on the real API slice.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { Provider } from 'react-redux';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { render, screen, fireEvent, waitFor, act, cleanup } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';

import { openTab, activateTab, closeTab, navLast } from '../../model/docSlice';
import { mainline, toWire } from '../../model/gameTree';
import { buildTreeFromMoves } from '../../shell/gameTab';
import { ThemeModeProvider } from '../../shell/theme';
import AppRoutes from '../../app/router';
import CollectionList from '../../features/collection/CollectionList';
import ExportMenu from '../../features/exchange/ExportMenu';
import { stubServer, makeStore, notFound } from './stubServer';

vi.mock('../../board/Board', () => ({ default: () => <div data-testid="board-stub" /> }));

const theme = createTheme();
const header = (gid, white, black) => ({
  gid, game: 1, player1: { name: white }, player2: { name: black }, winner: 1, playDate: '2020-01-01T00:00:00Z',
});
const HEADER_1 = header(1, 'Alice', 'Bob');
const HEADER_2 = header(2, 'Carol', 'Dan');

let server;
let store;
const renderUi = (node) =>
  render(
    <Provider store={store}>
      <ThemeModeProvider>
        <ThemeProvider theme={theme}>{node}</ThemeProvider>
      </ThemeModeProvider>
    </Provider>
  );
const tabById = (id) => store.getState().docs.tabs.find((t) => t.id === id);

beforeEach(() => {
  server = stubServer();
  store = makeStore();
  server.reply('/api/db/ping', { ok: true, auth: 'me', dbAccess: true });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('CollectionList', () => {
  beforeEach(() => {
    server.reply('/api/db/collection', { total: 2, games: [HEADER_1, HEADER_2].map((h) => ({ ...h, source: 'mine' })) });
    server.reply('/api/db/collection/1', { header: HEADER_1, moves: [180, 181] });
  });

  test('a second game opens with its own moves and title, not the first one', async () => {
    renderUi(<CollectionList game={1} />);
    fireEvent.click(await screen.findByText('Alice vs Bob'));
    await waitFor(() => expect(tabById('w:1')).toBeDefined());

    const release = server.hold('/api/db/collection/2');
    fireEvent.click(screen.getByText('Carol vs Dan'));
    await waitFor(() => expect(server.count('/api/db/collection/2')).toBe(1));
    expect(tabById('w:2')).toBeUndefined();

    release({ header: HEADER_2, moves: [180, 200, 220] });
    await waitFor(() => expect(tabById('w:2')).toBeDefined());
    expect(tabById('w:2').title).toBe('Carol vs Dan');
    expect(mainline(tabById('w:2').tree)).toEqual([180, 200, 220]);
  });

  test('a failed open stops the spinner and shows the error', async () => {
    const release = server.hold('/api/db/collection/2');
    renderUi(<CollectionList game={1} />);
    fireEvent.click(await screen.findByText('Carol vs Dan'));
    expect(await screen.findByRole('progressbar')).toBeTruthy();

    release(notFound('Game not found'), 404);
    expect((await screen.findByRole('alert')).textContent).toBe('Game not found');
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(store.getState().docs.tabs).toEqual([]);
  });
});

describe('/a/:aid', () => {
  test('Back to a closed analysis reloads it instead of reusing the other analysis tree', async () => {
    const analysis = (aid, cell) => ({
      aid, name: `Line ${aid}`, game: 1, tree: { v: 1, root: { m: null, kids: [{ m: 180, kids: [{ m: cell }] }] } },
    });
    server.reply('/api/db/analyses/1', analysis(1, 201));
    server.reply('/api/db/analyses/2', analysis(2, 202));
    let navigate;
    function Navigator() {
      navigate = useNavigate();
      return null;
    }
    renderUi(
      <MemoryRouter initialEntries={['/a/1']} useTransitions={false}>
        <Navigator />
        <AppRoutes />
      </MemoryRouter>
    );
    await waitFor(() => expect(tabById('a:1')).toBeDefined());
    act(() => navigate('/a/2'));
    await waitFor(() => expect(tabById('a:2')).toBeDefined());
    expect(mainline(tabById('a:2').tree)).toEqual([180, 202]);

    act(() => { store.dispatch(closeTab('a:1')); });
    const before = server.count('/api/db/analyses/1');
    const release = server.hold('/api/db/analyses/1');
    act(() => navigate(-1));
    await waitFor(() => expect(server.count('/api/db/analyses/1')).toBe(before + 1));
    expect(tabById('a:1')).toBeUndefined();

    release(analysis(1, 201));
    await waitFor(() => expect(tabById('a:1')).toBeDefined());
    expect(tabById('a:1').title).toBe('Line 1');
    expect(mainline(tabById('a:1').tree)).toEqual([180, 201]);
  });
});

describe('ExportMenu', () => {
  const isDisabled = (name) => screen.getByRole('menuitem', { name }).getAttribute('aria-disabled') === 'true';

  test('after a tab switch, game exports wait for the new tab own header', async () => {
    for (const h of [HEADER_1, HEADER_2]) {
      const { tree, path } = buildTreeFromMoves([180, 180 + h.gid]);
      store.dispatch(openTab({ id: `g:${h.gid}`, kind: 'game', title: 'x', game: 1, gid: h.gid, tree, cursorPath: path }));
    }
    store.dispatch(activateTab('g:1'));
    server.reply('/api/db/games/1', { header: HEADER_1, moves: [180, 181] });
    const release = server.hold('/api/db/games/2');
    renderUi(<ExportMenu />);
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(isDisabled('PGN')).toBe(false));

    act(() => { store.dispatch(activateTab('g:2')); });
    await waitFor(() => expect(server.count('/api/db/games/2')).toBe(1));
    expect(isDisabled('PGN')).toBe(true);
    expect(isDisabled('SGF (game)')).toBe(true);

    release({ header: HEADER_2, moves: [180, 182] });
    await waitFor(() => expect(isDisabled('PGN')).toBe(false));
  });

  test('an analysis tab exports without fetching the analysis', async () => {
    store.dispatch(openTab({ id: 'a:3', kind: 'analysis', title: 'x', game: 1, aid: 3 }));
    renderUi(<ExportMenu />);
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect(isDisabled('PGN')).toBe(false);
    expect(server.count('/api/db/analyses/3')).toBe(0);
  });
});

test.each([
  ['an empty point after two passes', 100],
  ['an off-board cell', 999],
  ['a negative cell', -1],
])('an analysis with %s, which the board cannot replay, opens and can be walked', async (_what, cell) => {
  const { tree } = buildTreeFromMoves([60, 61, 361, 361, cell]);
  server.reply('/api/db/analyses/7', { aid: 7, name: 'Study', game: 19, tree: toWire(tree) });
  renderUi(<MemoryRouter initialEntries={['/a/7']} useTransitions={false}><AppRoutes /></MemoryRouter>);
  await waitFor(() => expect(tabById('a:7')).toBeDefined());
  act(() => { store.dispatch(navLast()); });
  expect(screen.getByTestId('board-stub')).toBeTruthy();
  expect(tabById('a:7').cursorPath).toEqual([0, 0, 0, 0]);
});
