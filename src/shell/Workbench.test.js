// Workbench routing/shell tests (P2 Task 5, brief Step 1):
//   - /p/1/180-199 opens a scratch tab with a 2-move line, cursor at the end
//   - /g/123 calls useGameQuery(123) (mocked) and opens a game tab
//   - tab close/activate updates docSlice state
//   - stepping the cursor syncs the URL via replaceState (history length stable);
//     switching tabs pushes instead
//
// Board is stubbed out — its own rendering is covered elsewhere (board/__tests__ +
// the Playwright smoke test); these tests are about routing/tabs/URL sync, and a real
// <Board> would only add unrelated surface area to fail on.
import { describe, test, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from 'vitest';
import { StrictMode, useEffect } from 'react';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { MemoryRouter, BrowserRouter, useNavigate, useLocation, useNavigationType } from 'react-router-dom';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';

import docsReducer, { openTab, applyMove } from '../model/docSlice';
import { mainline } from '../model/gameTree';
import { ThemeModeProvider } from './theme';
import AppRoutes from '../app/router';

vi.mock('../board/Board', () => ({
  default: () => <div data-testid="board-stub" />,
}));

vi.mock('../app/api', () => ({
  // TopBar renders UserMenu (P3 Task 1), which calls usePingQuery — stub it anonymous so
  // that path doesn't crash on an unmocked import; auth state isn't under test here.
  usePingQuery: vi.fn(() => ({ data: { ok: true, auth: null, dbAccess: true }, isLoading: false, isError: false, refetch: vi.fn() })),
  useGameQuery: vi.fn(() => ({ data: undefined, isLoading: true, isSuccess: false })),
  useAnalysisQuery: vi.fn(() => ({ data: undefined, isLoading: true, isSuccess: false })),
  useCollectionGameQuery: vi.fn(() => ({ data: undefined })),
  // The wide-breakpoint layout renders the real (Task 7) SearchPanel in the left pane —
  // stub its hooks too so that path doesn't crash on an unmocked import.
  useGamesSearchQuery: vi.fn(() => ({ data: { total: 0, games: [] }, isFetching: false })),
  useVenuesQuery: vi.fn(() => ({ data: { variants: [] }, isLoading: false })),
  usePlayersQuery: vi.fn(() => ({ data: { players: [] }, isFetching: false })),
  // The wide/medium layout's right panel defaults to the real (Task 8) ExplorerPanel —
  // stub its position-stats hook for the same reason.
  usePositionStatsQuery: vi.fn(() => ({ data: undefined, isFetching: false })),
  // The (P3 Task 3) save flow + "My analyses" panel: useAnalysisSave and AnalysesList call
  // these; stub them so the shell mounts. Saved-analyses behavior is covered in
  // features/analysis/persistence.test.js, not here.
  useSaveAnalysisMutation: vi.fn(() => [vi.fn(() => ({ unwrap: () => Promise.resolve({}) })), { isLoading: false }]),
  useAnalysesQuery: vi.fn(() => ({ data: { analyses: [] }, isLoading: false, isError: false })),
  useDeleteAnalysisMutation: vi.fn(() => [vi.fn(() => ({ unwrap: () => Promise.resolve({ ok: true }) })), { isLoading: false }]),
}));

// eslint-disable-next-line import/first
import { useGameQuery, useAnalysisQuery } from '../app/api';

// The URL-sync tests below used to hang on a loader/sync ping-pong; fail fast instead.
vi.setConfig({ testTimeout: 10000 });

// Records every router location change as "TYPE path" (PUSH/REPLACE/POP) and exposes navigate.
// Throws past MAX_NAVS so a loader<->sync bounce loop fails the test instead of hanging it.
const MAX_NAVS = 40;
function makeRouterProbe() {
  const probe = { log: [], navigate: null, pathname: null };
  function RouterProbe() {
    const location = useLocation();
    const type = useNavigationType();
    probe.navigate = useNavigate();
    probe.pathname = location.pathname;
    useEffect(() => {
      probe.log.push(`${type} ${location.pathname}`);
      if (probe.log.length > MAX_NAVS) throw new Error(`navigation loop: ${probe.log.slice(-6).join(', ')}`);
    }, [location.key]); // eslint-disable-line react-hooks/exhaustive-deps
    return null;
  }
  return { probe, RouterProbe };
}

function makeStore() {
  return configureStore({ reducer: { docs: docsReducer } });
}

const theme = createTheme();

function renderWithMemoryRouter(url, store) {
  return render(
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
}

// Optional initialPath sets window.history to the target URL *before* the first
// render, mirroring renderWithMemoryRouter's initialEntries — this avoids a transient
// first render at whatever URL window.location already happens to be at (which would
// spuriously open a default '/' tab before the route-loader effect ever sees the real
// params; see the "URL sync" tests below).
function renderWithBrowserRouter(store, initialPath) {
  if (initialPath) {
    window.history.replaceState(null, '', initialPath);
  }
  return render(
    <Provider store={store}>
      <ThemeModeProvider>
        <ThemeProvider theme={theme}>
          <BrowserRouter useTransitions={false}>
            <AppRoutes />
          </BrowserRouter>
        </ThemeProvider>
      </ThemeModeProvider>
    </Provider>
  );
}

beforeEach(() => {
  useGameQuery.mockReset();
  useAnalysisQuery.mockReset();
  useGameQuery.mockReturnValue({ data: undefined, isLoading: false, isSuccess: false });
  useAnalysisQuery.mockReturnValue({ data: undefined, isLoading: false, isSuccess: false });
});

// vitest.config.js does not set test.globals = true, so @testing-library/react's
// auto-cleanup (which only registers when a *global* afterEach exists) never fires.
// Without this, every render() in this file stays mounted in the shared jsdom
// document/window for the rest of the file — accumulating duplicate elements, live
// Redux subscriptions, and (for the BrowserRouter tests) popstate listeners across
// tests, which was hanging the "URL sync" tests when run after the earlier ones.
afterEach(() => {
  cleanup();
});

describe('routing -> docSlice', () => {
  test('/p/1/180-199 opens a scratch tab with a 2-move line, cursor at the end', async () => {
    const store = makeStore();
    renderWithMemoryRouter('/p/1/180-199', store);

    await waitFor(() => expect(store.getState().docs.tabs).toHaveLength(1));

    const tab = store.getState().docs.tabs[0];
    expect(tab.kind).toBe('scratch');
    expect(tab.game).toBe(1);
    expect(tab.cursorPath).toEqual([0, 0]);

    const { selectActivePosition } = await import('../model/docSlice');
    const pos = selectActivePosition(store.getState());
    expect(pos.moves).toEqual([180, 199]);
    expect(pos.cursorPath).toEqual([0, 0]);
  });

  test('invalid /p/ params redirect to /', async () => {
    const store = makeStore();
    renderWithMemoryRouter('/p/1/abc-199', store);

    // Falls through to the root loader, which opens the default empty scratch tab.
    await waitFor(() => expect(store.getState().docs.tabs).toHaveLength(1));
    const tab = store.getState().docs.tabs[0];
    expect(tab.kind).toBe('scratch');
    expect(tab.game).toBe(1);
    // Pente's first move is forced: the fresh board already carries the centre stone.
    expect(tab.cursorPath).toEqual([0]);
    expect(mainline(tab.tree)).toEqual([180]);
  });

  test('/g/123 calls useGameQuery(123) and opens a game tab once loaded', async () => {
    useGameQuery.mockReturnValue({
      data: {
        header: { gid: 123, game: 1, player1: { name: 'Alice' }, player2: { name: 'Bob' } },
        moves: [180, 199, 210],
      },
      isLoading: false,
      isSuccess: true,
    });

    const store = makeStore();
    renderWithMemoryRouter('/g/123', store);

    expect(useGameQuery).toHaveBeenCalled();
    expect(useGameQuery.mock.calls[0][0]).toBe(123);

    await waitFor(() => expect(store.getState().docs.tabs).toHaveLength(1));
    const tab = store.getState().docs.tabs[0];
    expect(tab.kind).toBe('game');
    expect(tab.gid).toBe(123);
    expect(tab.game).toBe(1);
    expect(tab.title).toBe('Alice vs Bob');
    expect(tab.cursorPath).toEqual([0, 0, 0]);
  });
});

describe('route-loader error states', () => {
  // A routed /a/:aid or /g/:gid whose query 404s (or 401s, etc.) never resolves a tab —
  // before this fix the loader effect's `if (!query.data) return;` guard just kept
  // returning forever, leaving a permanently blank workbench with no feedback. Render-time
  // only (no new effect/ref): the query's existing isError/error state is surfaced via the
  // shared PanelError in the center pane, and the rest of the shell (Save button, tab
  // strip) stays mounted and usable.
  test('/a/999 shows the error envelope message instead of a blank workbench', async () => {
    useAnalysisQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
      isSuccess: false,
      isError: true,
      error: { status: 404, data: { error: { message: 'Analysis not found' } } },
    });

    const store = makeStore();
    renderWithMemoryRouter('/a/999', store);

    expect((await screen.findByRole('alert')).textContent).toBe('Analysis not found');
    // No tab was ever opened for the 404ing route — the loader correctly declined.
    expect(store.getState().docs.tabs).toHaveLength(0);
    // Rest of the shell stays usable (Save button/toolbar still renders).
    expect(screen.getByLabelText('Save analysis')).toBeTruthy();
  });

  test('/g/999999 shows the error envelope message instead of a blank workbench', async () => {
    useGameQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
      isSuccess: false,
      isError: true,
      error: { status: 404, data: { error: { message: 'Game not found' } } },
    });

    const store = makeStore();
    renderWithMemoryRouter('/g/999999', store);

    expect((await screen.findByRole('alert')).textContent).toBe('Game not found');
    expect(store.getState().docs.tabs).toHaveLength(0);
    expect(screen.getByLabelText('Save analysis')).toBeTruthy();
  });
});

describe('tab strip', () => {
  test('activating and closing tabs updates docSlice state', async () => {
    const store = makeStore();
    store.dispatch(openTab({ id: 't1', kind: 'scratch', title: 'First', game: 1 }));
    store.dispatch(openTab({ id: 't2', kind: 'scratch', title: 'Second', game: 1 }));
    expect(store.getState().docs.activeTabId).toBe('t2');

    renderWithMemoryRouter('/', store);
    await waitFor(() => expect(store.getState().docs.tabs).toHaveLength(2));

    fireEvent.click(screen.getByText('First'));
    expect(store.getState().docs.activeTabId).toBe('t1');

    fireEvent.click(screen.getByLabelText('Close First'));
    await waitFor(() => expect(store.getState().docs.tabs).toHaveLength(1));
    expect(store.getState().docs.tabs.map((t) => t.id)).toEqual(['t2']);
    expect(store.getState().docs.activeTabId).toBe('t2');
  });
});

describe('URL sync', () => {
  test('stepping the cursor replaces the URL and keeps history length stable', async () => {
    const store = makeStore();
    renderWithBrowserRouter(store, '/p/1/180-199');

    await waitFor(() => expect(store.getState().docs.tabs).toHaveLength(1));
    await waitFor(() => expect(window.location.pathname).toBe('/p/1/180-199'));

    const baseLength = window.history.length;
    const pushSpy = vi.spyOn(window.history, 'pushState');

    fireEvent.click(screen.getByLabelText('Previous move'));

    // Back at the forced opener alone == a fresh board, addressed as '/'.
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(window.history.length).toBe(baseLength);
    expect(pushSpy).not.toHaveBeenCalled();

    // Regression guard: stepping the cursor must re-point the SAME scratch tab's
    // cursor, not open a second tab keyed off the (now cursor-truncated) URL. Before
    // the lastSyncedUrlRef fix, the route-loader effect misread its own replaceState
    // as an external navigation to '/p/1/180', found no tab with that id, and opened
    // a second scratch tab whose tree was truncated to just [180].
    const tabsAfterStep = store.getState().docs.tabs;
    expect(tabsAfterStep).toHaveLength(1);
    const activeAfterStep = tabsAfterStep.find((t) => t.id === store.getState().docs.activeTabId);
    expect(mainline(activeAfterStep.tree)).toEqual([180, 199]);

    pushSpy.mockRestore();
  });

  test('switching the active tab pushes a new history entry', async () => {
    const store = makeStore();
    store.dispatch(openTab({ id: 'g:1', kind: 'game', title: 'Game A', game: 1, gid: 1 }));
    store.dispatch(openTab({ id: 'g:2', kind: 'game', title: 'Game B', game: 1, gid: 2 }));

    renderWithBrowserRouter(store, '/g/2');
    await waitFor(() => expect(window.location.pathname).toBe('/g/2'));

    const baseLength = window.history.length;

    fireEvent.click(screen.getByText('Game A'));

    await waitFor(() => expect(window.location.pathname).toBe('/g/1'));
    expect(window.history.length).toBe(baseLength + 1);
  });
});

describe('responsive layout', () => {
  // useBreakpoint reads window.innerWidth in its useState initializer, so setting it
  // BEFORE render is enough to pick the layout (no resize event needed). Capture and
  // restore per-test so these three widths don't leak into the rest of the file (jsdom
  // defaults to 1024 = 'medium').
  let originalInnerWidth;
  beforeEach(() => {
    originalInnerWidth = window.innerWidth;
  });
  afterEach(() => {
    window.innerWidth = originalInnerWidth;
  });

  test('1400px renders the three-pane wide layout', async () => {
    window.innerWidth = 1400;
    const store = makeStore();
    renderWithMemoryRouter('/', store);
    await waitFor(() => expect(store.getState().docs.tabs).toHaveLength(1));
    // Right-panel Tabs (Explorer/AI/Threats) render for wide+medium; no bottom Games
    // tab and no medium-only hamburger.
    expect(screen.getByText('Threats')).toBeTruthy();
    expect(screen.queryByText('Games')).toBeNull();
    expect(screen.queryByLabelText('Open search panel')).toBeNull();
  });

  test('1400px Review tab renders the game-analysis panel', async () => {
    window.innerWidth = 1400;
    const store = makeStore();
    renderWithMemoryRouter('/', store);
    await waitFor(() => expect(store.getState().docs.tabs).toHaveLength(1));
    fireEvent.click(screen.getByRole('tab', { name: 'Review' }));
    expect(await screen.findByTestId('ga-too-short')).toBeTruthy();
  });

  // jsdom has no layout, so clipping itself is unmeasurable: pin the config that prevents it
  // (MUI's fullWidth keeps each Tab's 90px minWidth, which cuts a 4th tab off a 320px panel).
  test.each([
    [1400, 'Review'],
    [390, 'Saved'],
  ])('%ipx: the tool tab bar scrolls instead of clipping tabs', async (width, tabName) => {
    window.innerWidth = width;
    const store = makeStore();
    renderWithMemoryRouter('/', store);
    await waitFor(() => expect(store.getState().docs.tabs).toHaveLength(1));
    const tab = screen.getByRole('tab', { name: tabName });
    const root = tab.closest('.MuiTabs-root');
    expect(root.querySelector('.MuiTabs-scroller').classList.contains('MuiTabs-scrollableX')).toBe(true);
    for (const t of root.querySelectorAll('[role="tab"]')) {
      expect(getComputedStyle(t).minWidth).toMatch(/^0(px)?$/);
    }
  });

  test('900px renders the medium two-pane + drawer layout', async () => {
    window.innerWidth = 900;
    const store = makeStore();
    renderWithMemoryRouter('/', store);
    await waitFor(() => expect(store.getState().docs.tabs).toHaveLength(1));
    // Right panel still present, plus the TopBar hamburger that opens the search drawer;
    // no narrow bottom Games tab.
    expect(screen.getByText('Threats')).toBeTruthy();
    expect(screen.getByLabelText('Open search panel')).toBeTruthy();
    expect(screen.queryByText('Games')).toBeNull();
  });

  test('390px renders the narrow bottom-tabs layout', async () => {
    window.innerWidth = 390;
    const store = makeStore();
    renderWithMemoryRouter('/', store);
    await waitFor(() => expect(store.getState().docs.tabs).toHaveLength(1));
    // Bottom mobile Tabs include a Games tab; the right panel (Threats) and the
    // medium-only hamburger are both absent.
    expect(screen.getByText('Games')).toBeTruthy();
    expect(screen.queryByText('Threats')).toBeNull();
    expect(screen.queryByLabelText('Open search panel')).toBeNull();
  });
});

describe('/p/:game (empty board of a variant)', () => {
  test('/p/19 opens an empty Go scratch tab', async () => {
    const store = makeStore();
    renderWithMemoryRouter('/p/19', store);
    await waitFor(() => expect(store.getState().docs.tabs).toHaveLength(1));
    const tab = store.getState().docs.tabs[0];
    expect(tab.game).toBe(19);
    expect(tab.tree.root.kids).toHaveLength(0);
  });

  test('/p/999 (unknown game) redirects to / and opens the default game', async () => {
    const store = makeStore();
    renderWithMemoryRouter('/p/999', store);
    await waitFor(() => expect(store.getState().docs.tabs).toHaveLength(1));
    expect(store.getState().docs.tabs[0].game).toBe(1);
  });

  test('/p/19 reuses an untouched Go scratch tab instead of opening a duplicate', async () => {
    const store = makeStore();
    store.dispatch(openTab({ kind: 'scratch', title: 'New position', game: 19 }));
    renderWithMemoryRouter('/p/19', store);
    await new Promise((r) => setTimeout(r, 50));
    expect(store.getState().docs.tabs).toHaveLength(1);
  });
});

describe('/g/:gid loader across navigation (RTK keeps the previous arg data while fetching)', () => {
  // fetchBaseQuery builds new Request('/api/db/...'); undici's Request throws on a relative
  // URL under jsdom, so resolve it against localhost for this block only (same shim as api.test.js).
  let RealRequest;
  beforeAll(() => {
    RealRequest = globalThis.Request;
    globalThis.Request = class extends RealRequest {
      constructor(input, init) {
        if (typeof input === 'string' && input.startsWith('/')) input = 'http://localhost' + input;
        super(input, init);
      }
    };
  });
  afterAll(() => {
    globalThis.Request = RealRequest;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  const jsonResponse = (body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  test('/g/1 -> /g/2 (router navigation) opens g:2 with game 2 moves, not game 1 leftovers', async () => {
    // Real RTK Query hook (the file-level mock is swapped for this test only) so the
    // previous-arg data retention is the real behaviour under test.
    const actualApi = await vi.importActual('../app/api');
    useGameQuery.mockImplementation((...args) => actualApi.useGameQuery(...args));

    const game1 = { header: { gid: 1, game: 1, player1: { name: 'Alice' }, player2: { name: 'Bob' } }, moves: [180, 181] };
    const game2 = { header: { gid: 2, game: 1, player1: { name: 'Carol' }, player2: { name: 'Dan' } }, moves: [180, 200, 220] };
    let resolveGame2;
    const fetchMock = vi.fn((req) => {
      const path = new URL(req.url).pathname;
      if (path === '/api/db/games/1') return Promise.resolve(jsonResponse(game1));
      if (path === '/api/db/games/2') return new Promise((resolve) => { resolveGame2 = () => resolve(jsonResponse(game2)); });
      return Promise.resolve(jsonResponse({ error: { message: 'unexpected' } }, 404));
    });
    vi.stubGlobal('fetch', fetchMock);

    const { probe, RouterProbe } = makeRouterProbe();
    const store = configureStore({
      reducer: { docs: docsReducer, [actualApi.api.reducerPath]: actualApi.api.reducer },
      middleware: (gDM) => gDM().concat(actualApi.api.middleware),
    });
    render(
      <Provider store={store}>
        <ThemeModeProvider>
          <ThemeProvider theme={theme}>
            <MemoryRouter initialEntries={['/g/1']} useTransitions={false}>
              <RouterProbe />
              <AppRoutes />
            </MemoryRouter>
          </ThemeProvider>
        </ThemeModeProvider>
      </Provider>
    );

    await waitFor(() => expect(store.getState().docs.tabs.map((t) => t.id)).toContain('g:1'));
    await waitFor(() => expect(probe.pathname).toBe('/g/1'));
    const logBefore = probe.log.length;
    const isGame1 = ([req]) => new URL(req.url).pathname === '/api/db/games/1';
    const game1FetchesBefore = fetchMock.mock.calls.filter(isGame1).length;
    act(() => probe.navigate('/g/2'));
    await waitFor(() => expect(fetchMock.mock.calls.some(([req]) => new URL(req.url).pathname === '/api/db/games/2')).toBe(true));

    // Game 2 still in flight: RTK is serving game 1's data for the new arg. The loader must
    // not open g:2 from it.
    expect(store.getState().docs.tabs.find((t) => t.id === 'g:2')).toBeUndefined();

    await act(async () => {
      resolveGame2();
    });
    await waitFor(() => expect(store.getState().docs.tabs.find((t) => t.id === 'g:2')).toBeDefined());
    const tab2 = store.getState().docs.tabs.find((t) => t.id === 'g:2');
    expect(tab2.gid).toBe(2);
    expect(mainline(tab2.tree)).toEqual([180, 200, 220]);
    expect(store.getState().docs.activeTabId).toBe('g:2');

    // Exactly one new history entry, no bounce through /g/1 (which also refetched game 1).
    await new Promise((r) => setTimeout(r, 50));
    expect(probe.log.slice(logBefore)).toEqual(['PUSH /g/2']);
    expect(probe.pathname).toBe('/g/2');
    expect(fetchMock.mock.calls.filter(isGame1)).toHaveLength(game1FetchesBefore);

    // Back returns to game 1 and activates its tab.
    act(() => probe.navigate(-1));
    await waitFor(() => expect(store.getState().docs.activeTabId).toBe('g:1'));
    await new Promise((r) => setTimeout(r, 50));
    expect(probe.pathname).toBe('/g/1');
  });
});

describe('route <-> active tab handshake (MemoryRouter history)', () => {
  const header = (gid, a, b) => ({ gid, game: 1, player1: { name: a }, player2: { name: b } });
  const games = {
    1: { header: header(1, 'Alice', 'Bob'), moves: [180, 181] },
    3: { header: header(3, 'Eve', 'Fay'), moves: [180, 182] },
  };
  // Per-gid mock: known gids resolve, anything else 404s (mirrors the real hook's per-arg state).
  const perGid = (gid) =>
    games[gid]
      ? { data: games[gid], isLoading: false, isSuccess: true, isError: false }
      : { data: undefined, isLoading: false, isSuccess: false, isError: true, error: { status: 404, data: { error: { message: 'Game not found' } } } };

  function renderTracked(url, store, wrapper) {
    const { probe, RouterProbe } = makeRouterProbe();
    render(
      <Provider store={store}>
        <ThemeModeProvider>
          <ThemeProvider theme={theme}>
            <MemoryRouter initialEntries={[url]} useTransitions={false}>
              <RouterProbe />
              <AppRoutes />
            </MemoryRouter>
          </ThemeProvider>
        </ThemeModeProvider>
      </Provider>,
      { wrapper }
    );
    return probe;
  }
  const settle = () => act(() => new Promise((r) => setTimeout(r, 50)));

  test('row-click open (openTab g:2) pushes /g/2; Back returns to /g/1 and activates g:1', async () => {
    useGameQuery.mockImplementation((gid) => perGid(gid));
    const store = makeStore();
    const probe = renderTracked('/g/1', store);
    await waitFor(() => expect(store.getState().docs.activeTabId).toBe('g:1'));

    // What ResultsList's row click does: open the tab straight in the store, no navigate().
    act(() => {
      store.dispatch(openTab({ id: 'g:2', kind: 'game', title: 'Carol vs Dan', game: 1, gid: 2 }));
    });
    await waitFor(() => expect(probe.pathname).toBe('/g/2'));
    expect(probe.log.at(-1)).toBe('PUSH /g/2');

    const before = probe.log.length;
    act(() => probe.navigate(-1));
    await waitFor(() => expect(store.getState().docs.activeTabId).toBe('g:1'));
    await settle();
    expect(probe.pathname).toBe('/g/1');
    expect(probe.log.slice(before)).toEqual(['POP /g/1']);

    // Forward goes back to g:2 the same way.
    act(() => probe.navigate(1));
    await waitFor(() => expect(store.getState().docs.activeTabId).toBe('g:2'));
    await settle();
    expect(probe.pathname).toBe('/g/2');
  });

  test('a failed /g/2 keeps its URL + error until the user switches tabs, then the URL follows', async () => {
    useGameQuery.mockImplementation((gid) => perGid(gid));
    const store = makeStore();
    store.dispatch(openTab({ id: 'g:3', kind: 'game', title: 'Eve vs Fay', game: 1, gid: 3 }));
    const probe = renderTracked('/g/1', store);
    await waitFor(() => expect(store.getState().docs.activeTabId).toBe('g:1'));

    act(() => probe.navigate('/g/2'));
    expect((await screen.findByRole('alert')).textContent).toBe('Game not found');
    await settle();
    // Not bounced back to the still-active g:1.
    expect(probe.pathname).toBe('/g/2');
    expect(store.getState().docs.tabs.find((t) => t.id === 'g:2')).toBeUndefined();

    fireEvent.click(screen.getByText('Eve vs Fay'));
    await waitFor(() => expect(probe.pathname).toBe('/g/3'));
    expect(probe.log.at(-1)).toBe('PUSH /g/3');
    expect(screen.queryByRole('alert')).toBeNull();

    fireEvent.click(screen.getByText('Alice vs Bob'));
    await waitFor(() => expect(probe.pathname).toBe('/g/1'));
  });

  test('/a/:aid pending load does not bounce the URL back to the active tab', async () => {
    useGameQuery.mockImplementation((gid) => perGid(gid));
    // Analysis 5 stays pending (no data, no error).
    useAnalysisQuery.mockReturnValue({ data: undefined, isLoading: true, isSuccess: false, isError: false });
    const store = makeStore();
    const probe = renderTracked('/g/1', store);
    await waitFor(() => expect(store.getState().docs.activeTabId).toBe('g:1'));

    const before = probe.log.length;
    act(() => probe.navigate('/a/5'));
    await settle();
    expect(probe.pathname).toBe('/a/5');
    expect(probe.log.slice(before)).toEqual(['PUSH /a/5']);
  });

  const openGame3 = openTab({ id: 'g:3', kind: 'game', title: 'Eve vs Fay', game: 1, gid: 3 });

  test("'/' -> open a game -> Back stays on '/' with its tab, Forward returns to the game", async () => {
    const store = makeStore();
    const probe = renderTracked('/', store);
    await waitFor(() => expect(store.getState().docs.tabs).toHaveLength(1));
    const rootId = store.getState().docs.activeTabId;
    act(() => {
      store.dispatch(openGame3);
    });
    await waitFor(() => expect(probe.pathname).toBe('/g/3'));

    act(() => probe.navigate(-1));
    await settle();
    expect(probe.pathname).toBe('/');
    expect(store.getState().docs.activeTabId).toBe(rootId);

    act(() => probe.navigate(1));
    await settle();
    expect(probe.pathname).toBe('/g/3');
    expect(store.getState().docs.activeTabId).toBe('g:3');
    expect(store.getState().docs.tabs).toHaveLength(2);
    expect(probe.log).toEqual(['POP /', 'PUSH /g/3', 'POP /', 'POP /g/3']);
  });

  test('play on the scratch tab -> open a game -> Back returns to that tab, no duplicate', async () => {
    const store = makeStore();
    const probe = renderTracked('/', store);
    await waitFor(() => expect(store.getState().docs.tabs).toHaveLength(1));
    const scratchId = store.getState().docs.activeTabId;
    act(() => {
      store.dispatch(applyMove(199));
    });
    await waitFor(() => expect(probe.pathname).toBe('/p/1/180-199'));
    act(() => {
      store.dispatch(openGame3);
    });
    await waitFor(() => expect(probe.pathname).toBe('/g/3'));

    act(() => probe.navigate(-1));
    await settle();
    expect(probe.pathname).toBe('/p/1/180-199');
    expect(store.getState().docs.tabs.map((t) => t.id)).toEqual([scratchId, 'g:3']);
    expect(store.getState().docs.activeTabId).toBe(scratchId);

    act(() => probe.navigate(1));
    await settle();
    expect(probe.pathname).toBe('/g/3');
    expect(store.getState().docs.activeTabId).toBe('g:3');
  });

  test.each([
    ['/', 'POP /'],
    ['/g/1', 'POP /g/1'],
    ['/p/1/180-199', 'POP /p/1/180-199'],
    ['/p/1/abc', 'POP /p/1/abc', 'REPLACE /'],
  ])('StrictMode double effects at %s open one tab', async (url, ...navigations) => {
    useGameQuery.mockImplementation((gid) => perGid(gid));
    const store = makeStore();
    const probe = renderTracked(url, store, StrictMode);
    await settle();
    expect(store.getState().docs.tabs).toHaveLength(1);
    // StrictMode also runs the probe's own mount effect twice.
    expect(probe.log).toEqual([navigations[0], ...navigations]);
  });
});
