// Review panel tests. The worker pool/runner (analysisRunner) and the engine client seam are
// mocked; judge and explain are real. The run controller is real (module-level), so these tests
// also cover that a run survives the panel unmounting and that stale runIds are ignored.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { render, screen, fireEvent, act, cleanup, waitFor } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';

import docsReducer, { openTab, closeTab, markSaved } from '../../model/docSlice';
import uiReducer from '../../app/uiSlice';
import { createTree, addMove } from '../../model/gameTree';
import gaReducer, { finished, selectGameAnalysis } from './gameAnalysisSlice';

vi.mock('../ai/aiClient', () => {
  const SUPPORTED = new Set([1, 2, 3, 4, 11, 12, 13, 14, 15, 16, 25, 26]);
  return {
    getAiCapability: (game) => ({ supported: SUPPORTED.has(game), engineGame: game }),
    defaultWorkerFactory: vi.fn(),
  };
});
vi.mock('./analysisRunner', () => ({
  poolSize: vi.fn(() => 1),
  createAnalysisPool: vi.fn(),
  runGame: vi.fn(),
}));
vi.mock('./judge', async (orig) => {
  const actual = await orig();
  // The shipped heurEdge is Infinity (no heuristic flags). Use a finite one here so the 'worse'
  // flag rendering and runController's Pente-only gate stay exercised.
  return {
    ...actual,
    THRESHOLDS: { forced: 11000, heurEdge: 5000 },
    judgeGame: vi.fn(actual.judgeGame),
  };
});
// eslint-disable-next-line import/first
import { judgeGame } from './judge';
// eslint-disable-next-line import/first
import { createAnalysisPool, runGame } from './analysisRunner';
// eslint-disable-next-line import/first
import { startRun, cancelRun, analysisCloseGuard } from './runController';
// eslint-disable-next-line import/first
import GameAnalysisPanel from './GameAnalysisPanel';

const theme = createTheme();
const LINE = [180, 181, 182, 183, 184, 185]; // 6 plies, no winner

function makeStore(line = LINE, game = 1) {
  const store = configureStore({
    reducer: { docs: docsReducer, ui: uiReducer, gameAnalysis: gaReducer },
    middleware: (gdm) => gdm().concat(analysisCloseGuard),
  });
  let tree = createTree();
  let path = [];
  for (const m of line) {
    const res = addMove(tree, path, m);
    tree = res.tree;
    path = res.path;
  }
  store.dispatch(openTab({ id: 't', kind: 'scratch', title: 'T', game, tree, cursorPath: path }));
  return store;
}

const mount = (store) =>
  render(
    <Provider store={store}>
      <ThemeProvider theme={theme}>
        <GameAnalysisPanel />
      </ThemeProvider>
    </Provider>
  );

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// Engine results that make ply 4 a 'worse' flag (played -6000 'losing' vs best +100 'even').
const RESULT = {
  evals: new Map([
    [4, { best: 200, score: 100 }],
    [5, { best: 185, score: 6000 }],
  ]),
  bestEvals: new Map([[4, { score: -100 }]]),
};

let pool;
beforeEach(() => {
  pool = { evalPosition: vi.fn(), dispose: vi.fn() };
  createAnalysisPool.mockReset().mockReturnValue(pool);
  runGame.mockReset();
});
afterEach(() => {
  cancelRun(() => {});
  cleanup();
});

// Lines found by comparing with the server rules; the last ply is the interesting one.
describe('startRun — a final move that loses', () => {
  async function flagsFor(game, line, best, bestScore) {
    const last = line.length - 1;
    runGame.mockResolvedValue({
      evals: new Map([[last, { best, score: 0 }]]),
      bestEvals: new Map([[last, { score: bestScore }]]),
    });
    const store = makeStore(line, game);
    startRun(store.dispatch, { game, line, level: 4, sig: 'x' });
    await waitFor(() => expect(selectGameAnalysis(store.getState()).status).toBe('done'));
    return selectGameAnalysis(store.getState()).flags;
  }

  test('a stone added after the game was already lost is not flagged', async () => {
    const line = [180, 121, 219, 122, 201, 218, 163, 140, 161, 143, 217, 139, 125, 141, 220, 162, 144, 200, 196, 182, 158, 142, 20];
    expect(await flagsFor(1, line, 104, 0)).toEqual([]);
  });

  test('a losing self-poof is flagged even when the engine misreads the winning alternative', async () => {
    // 239 makes five for the mover, but the engine scores the finished position for the other side.
    const line = [180, 196, 159, 142, 201, 143, 217, 178, 125, 162, 179, 160, 141, 216, 182, 144, 199, 181, 158, 179, 124, 121, 197, 177, 163, 139, 180, 120, 218, 123, 140, 219, 215, 198, 220, 159, 177, 161, 200, 196, 141];
    const flags = await flagsFor(11, line, 239, 30000);
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({ ply: 40, mover: 1, best: 239, from: 'winning', to: 'losing', kind: 'loses' });
  });
});

describe('GameAnalysisPanel', () => {
  test('unsupported variant shows the fallback and no run button', () => {
    mount(makeStore(LINE, 13));
    expect(screen.getByTestId('ga-unsupported').textContent).toBe('Analysis is not available for this variant.');
    expect(screen.queryByTestId('ga-run')).toBeNull();
  });

  test('too-short: 3 moves runs nothing', () => {
    mount(makeStore([180, 181, 182]));
    expect(screen.getByTestId('ga-too-short').textContent).toBe('Too few moves to analyse.');
    expect(screen.queryByTestId('ga-run')).toBeNull();
    expect(runGame).not.toHaveBeenCalled();
  });

  test('deeper level shows the warning and is sent to the runner', () => {
    runGame.mockReturnValue(new Promise(() => {}));
    mount(makeStore());
    fireEvent.change(screen.getByTestId('ga-level'), { target: { value: '6' } });
    expect(screen.getByText('Deeper analysis can take 10-20 minutes.')).toBeTruthy();
    fireEvent.click(screen.getByTestId('ga-run'));
    expect(runGame.mock.calls[0][0]).toMatchObject({ level: 6, game: 1, line: LINE, toPly: 6 });
  });

  test('run shows progress, then a flag with the better move; clicking it navigates and sets threat toggles', async () => {
    const d = deferred();
    runGame.mockImplementation(({ onProgress }) => {
      onProgress(1, 4);
      return d.promise;
    });
    const store = makeStore();
    mount(store);
    fireEvent.click(screen.getByTestId('ga-run'));
    expect(screen.getByTestId('ga-progress').textContent).toBe('Analyzing… 1/4 positions');
    await act(async () => d.resolve(RESULT));
    const row = await screen.findByTestId('ga-flag-4');
    expect(row.textContent).toContain('Move 5 (White ');
    expect(row.textContent).toContain('position went from even to losing');
    expect(row.textContent).toContain('Better: ');
    expect(pool.dispose).toHaveBeenCalled(); // finished -> pool released

    fireEvent.click(row);
    const tab = store.getState().docs.tabs[0];
    expect(tab.cursorPath).toHaveLength(5);
  });

  test('clicking a flag turns on the opponent threat kinds from its explanation', () => {
    runGame.mockReturnValue(new Promise(() => {}));
    const store = makeStore();
    mount(store);
    fireEvent.click(screen.getByTestId('ga-run'));
    const { runId, sig } = selectGameAnalysis(store.getState());
    const flag = { ply: 4, mover: 1, played: 184, best: 200, from: 'even', to: 'losing', kind: 'worse', forcedBy: null };
    act(() => {
      store.dispatch(finished({ runId, flags: [flag], explanations: { 4: { lines: ['x'], threatKinds: ['captures'] } } }));
    });
    expect(sig).toBeTruthy();
    expect(store.getState().ui.threats[2].captures).toBe(false);
    fireEvent.click(screen.getByTestId('ga-flag-4'));
    expect(store.getState().ui.threats[2].captures).toBe(true);
    expect(store.getState().ui.threats[1].captures).toBe(false);
  });

  test('after a finished run, Deeper still offers a button that starts a new run at level 6', async () => {
    runGame.mockResolvedValueOnce(RESULT).mockReturnValue(new Promise(() => {}));
    const store = makeStore();
    mount(store);
    fireEvent.click(screen.getByTestId('ga-run'));
    await screen.findByTestId('ga-flag-4');
    expect(screen.getByTestId('ga-run').textContent).toBe('Analyze again');
    expect(selectGameAnalysis(store.getState()).resultLevel).toBe(4);
    fireEvent.change(screen.getByTestId('ga-level'), { target: { value: '6' } });
    expect(screen.getByTestId('ga-run').textContent).toBe('Analyze game');
    fireEvent.click(screen.getByTestId('ga-run'));
    expect(runGame.mock.calls[1][0]).toMatchObject({ level: 6 });
  });

  test('non-Pente variants get only forced flags (no heuristic worse flag)', async () => {
    runGame.mockResolvedValue(RESULT); // a 'worse' flag in Pente
    const s3 = makeStore(LINE, 3);
    mount(s3);
    fireEvent.click(screen.getByTestId('ga-run'));
    expect((await screen.findByTestId('ga-empty')).textContent).toBe('No missed or allowed forced wins found.');
    cleanup();
    cancelRun(() => {});
    runGame.mockResolvedValue({
      evals: new Map([[4, { best: 200, score: 100 }], [5, { best: 185, score: 12000 }]]),
      bestEvals: new Map([[4, { score: -100 }]]),
    });
    mount(makeStore(LINE, 3));
    fireEvent.click(screen.getByTestId('ga-run'));
    expect((await screen.findByTestId('ga-flag-4')).textContent).toContain('force a win');
  });

  test('no flags shows the empty message', async () => {
    runGame.mockResolvedValue({ evals: new Map(), bestEvals: new Map() });
    mount(makeStore());
    fireEvent.click(screen.getByTestId('ga-run'));
    expect((await screen.findByTestId('ga-empty')).textContent).toBe('No missed or allowed forced wins found.');
  });

  test('a winning final move is not sent to the engine (toPly = length - 1)', () => {
    runGame.mockReturnValue(new Promise(() => {}));
    // White five in a row on row 9: 171..175 with black stones elsewhere
    const line = [171, 0, 172, 1, 173, 2, 174, 3, 175];
    mount(makeStore(line));
    fireEvent.click(screen.getByTestId('ga-run'));
    expect(runGame.mock.calls[0][0].toPly).toBe(line.length - 1);
  });

  test('stale-sig: opening another tab hides the finished flags', async () => {
    runGame.mockResolvedValue(RESULT);
    const store = makeStore();
    mount(store);
    fireEvent.click(screen.getByTestId('ga-run'));
    await screen.findByTestId('ga-flag-4');
    act(() => {
      store.dispatch(openTab({ id: 'u', kind: 'scratch', title: 'U', game: 1, tree: makeStore([180, 181, 182, 183, 190]).getState().docs.tabs[0].tree }));
    });
    expect(screen.queryByTestId('ga-flag-4')).toBeNull();
    expect(screen.getByTestId('ga-run').textContent).toBe('Analyze game');
  });

  test('tab-switch-keeps-running: unmounting does not dispose the pool; result lands and shows on remount', async () => {
    const d = deferred();
    runGame.mockReturnValue(d.promise);
    const store = makeStore();
    const first = mount(store);
    fireEvent.click(screen.getByTestId('ga-run'));
    first.unmount();
    expect(pool.dispose).not.toHaveBeenCalled();
    await act(async () => d.resolve(RESULT));
    expect(selectGameAnalysis(store.getState()).status).toBe('done');
    mount(store);
    expect(await screen.findByTestId('ga-flag-4')).toBeTruthy();
  });

  test('cancel disposes the pool and marks the run cancelled', () => {
    runGame.mockReturnValue(new Promise(() => {}));
    const store = makeStore();
    mount(store);
    fireEvent.click(screen.getByTestId('ga-run'));
    fireEvent.click(screen.getByTestId('ga-cancel'));
    expect(pool.dispose).toHaveBeenCalled();
    expect(selectGameAnalysis(store.getState()).status).toBe('cancelled');
    expect(screen.getByTestId('ga-run')).toBeTruthy();
  });

  test('closing the analysed tab disposes the pool', () => {
    runGame.mockReturnValue(new Promise(() => {}));
    const store = makeStore();
    mount(store);
    fireEvent.click(screen.getByTestId('ga-run'));
    act(() => {
      store.dispatch(closeTab('t'));
    });
    expect(pool.dispose).toHaveBeenCalled();
    expect(selectGameAnalysis(store.getState()).status).toBe('cancelled');
  });

  test('a save re-keys the analysed tab; the run goes on and still ends with that tab', () => {
    runGame.mockReturnValue(new Promise(() => {}));
    const store = makeStore();
    mount(store);
    fireEvent.click(screen.getByTestId('ga-run'));
    act(() => {
      store.dispatch(markSaved({ tab: store.getState().docs.tabs[0], aid: 42, name: 'Saved' }));
    });
    expect(store.getState().docs.tabs[0].id).toBe('a:42');
    expect(screen.getByTestId('ga-progress')).toBeTruthy();
    expect(pool.dispose).not.toHaveBeenCalled();
    act(() => {
      store.dispatch(closeTab('a:42'));
    });
    expect(pool.dispose).toHaveBeenCalled();
    expect(selectGameAnalysis(store.getState()).status).toBe('cancelled');
  });

  test('a non-cancel failure disposes the pool and shows the error', async () => {
    runGame.mockRejectedValue(new Error('engine crashed'));
    const store = makeStore();
    mount(store);
    fireEvent.click(screen.getByTestId('ga-run'));
    await waitFor(() => expect(selectGameAnalysis(store.getState()).status).toBe('error'));
    expect(pool.dispose).toHaveBeenCalled();
    expect(screen.getByText('engine crashed')).toBeTruthy();
  });

  test('an exception while judging fails the run, disposes the pool, and leaves no unhandled rejection', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    judgeGame.mockImplementationOnce(() => {
      throw new Error('judge blew up');
    });
    runGame.mockResolvedValue(RESULT);
    const store = makeStore();
    mount(store);
    fireEvent.click(screen.getByTestId('ga-run'));
    await waitFor(() => expect(selectGameAnalysis(store.getState()).status).toBe('error'));
    expect(pool.dispose).toHaveBeenCalled();
    expect(screen.getByText('judge blew up')).toBeTruthy();
    expect(screen.getByTestId('ga-run')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 10));
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  test('late-result-ignored: a finished action from an old runId changes nothing', async () => {
    const first = deferred();
    runGame.mockReturnValueOnce(first.promise).mockReturnValue(new Promise(() => {}));
    const store = makeStore();
    startRun(store.dispatch, { game: 1, line: LINE, level: 4, sig: 'sig' });
    const oldId = selectGameAnalysis(store.getState()).runId;
    startRun(store.dispatch, { game: 1, line: LINE, level: 4, sig: 'sig' });
    const newId = selectGameAnalysis(store.getState()).runId;
    expect(newId).not.toBe(oldId);
    store.dispatch(finished({ runId: oldId, flags: [{ ply: 4 }], explanations: {} }));
    await act(async () => first.resolve(RESULT));
    const s = selectGameAnalysis(store.getState());
    expect(s.status).toBe('running');
    expect(s.runId).toBe(newId);
    expect(s.flags).toEqual([]);
  });
});
