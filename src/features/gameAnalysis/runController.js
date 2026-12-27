// Module-level analysis run controller. NOT owned by the panel component: switching right-hand
// tabs (which unmounts the panel) must not stop a run. Only Cancel, a new run, or closing the
// analysed tab disposes the pool.
import { closeTab } from '../../model/docSlice';
import { evaluateGame } from '../../game/winCheck';
import { defaultWorkerFactory } from '../ai/aiClient';
import { poolSize, createAnalysisPool, runGame } from './analysisRunner';
import { judgeGame, THRESHOLDS, WIN_SCORE } from './judge';
import { explainFlag } from './explain';
import { started, progressed, finished, failed, cancelled } from './gameAnalysisSlice';

let seq = 0;
let active = null; // { runId, pool, dispatch, tabUid }

function stop() {
  if (!active) return null;
  const prev = active;
  active = null;
  prev.pool.dispose();
  return prev;
}

export function cancelRun(dispatch) {
  const prev = stop();
  if (prev) (dispatch || prev.dispatch)(cancelled({ runId: prev.runId }));
}

export function startRun(dispatch, { game, line, level, sig, tabUid = null }) {
  stop(); // a replaced run's late dispatches carry its old runId and are ignored
  const winner = evaluateGame(game, line).winner;
  const toPly = winner ? line.length - 1 : line.length;
  const runId = ++seq;
  const pool = createAnalysisPool(poolSize(), defaultWorkerFactory);
  const run = { runId, pool, dispatch, tabUid };
  active = run;
  dispatch(started({ runId, sig, total: Math.max(0, toPly - 2), level }));

  runGame({
    pool,
    game,
    level,
    line,
    toPly,
    onProgress: (done, total) => dispatch(progressed({ runId, done, total })),
  }).then(
    ({ evals, bestEvals }) => {
      if (active !== run) return;
      try {
        // Heuristic 'worse' flags are calibrated for Pente / Speed Pente only; other variants
        // get forced-win flags alone.
        const t = game === 1 || game === 2 ? THRESHOLDS : { ...THRESHOLDS, heurEdge: Infinity };
        const last = line.length - 1;
        // A stone added after the game was already over decided nothing: don't judge it.
        const decided = winner && !evaluateGame(game, line.slice(0, last)).over ? winner : 0;
        // The engine can misread a finished position, so when the last move lost but its best
        // alternative won outright, score that alternative from the rules.
        const mover = (last % 2) + 1;
        const lastEval = evals.get(last);
        if (decided && decided !== mover && lastEval && bestEvals.has(last)
          && evaluateGame(game, line.slice(0, last).concat(lastEval.best)).winner === mover) {
          bestEvals.set(last, { score: -WIN_SCORE });
        }
        const flags = judgeGame({ line, evals, bestEvals, winner: decided, t });
        const explanations = {};
        for (const f of flags) explanations[f.ply] = explainFlag({ game, line, flag: f });
        stop();
        dispatch(finished({ runId, flags, explanations }));
      } catch (err) {
        // A throw while judging/explaining must not leave the run stuck in "running".
        pool.dispose();
        if (active === run) active = null;
        dispatch(failed({ runId, msg: (err && err.message) || 'Analysis failed' }));
      }
    },
    (err) => {
      // runGame leaves remaining searches running after a non-cancel rejection: always dispose.
      pool.dispose();
      if (active === run) active = null;
      dispatch(err && err.cancelled ? cancelled({ runId }) : failed({ runId, msg: (err && err.message) || 'Analysis failed' }));
    }
  );
}

// Redux middleware: closing the analysed tab cancels its run. The run knows the tab by uid, because a
// save during the run changes the tab's id.
export const analysisCloseGuard = ({ getState }) => (next) => (action) => {
  if (active && active.tabUid != null && closeTab.match(action)) {
    const closing = getState().docs.tabs.find((t) => t.id === action.payload);
    if (closing?.uid === active.tabUid) cancelRun();
  }
  return next(action);
};
