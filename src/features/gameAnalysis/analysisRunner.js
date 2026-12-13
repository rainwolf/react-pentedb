// Worker pool + per-game position runner for game analysis. Each pool slot owns its own
// aiClient (hence its own WASM worker), so searches run in parallel across slots while
// each slot handles one request at a time.
import { createAiClient } from '../ai/aiClient';

/** Pool size: leave a core for the UI, cap at 4 (each worker holds a WASM engine). */
export function poolSize(...args) {
  // No argument -> read the browser; an explicit undefined means "unknown core count".
  const hw = args.length ? args[0] : typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : undefined;
  return Math.max(1, Math.min(4, (hw || 2) - 1));
}

function cancelledError() {
  const err = new Error('Analysis cancelled');
  err.cancelled = true;
  return err;
}

/**
 * @param {number} size number of workers
 * @param {() => Worker} workerFactory
 * @returns {{evalPosition: Function, dispose: () => void}}
 */
export function createAnalysisPool(size, workerFactory) {
  const clients = Array.from({ length: size }, () => ({
    client: createAiClient(workerFactory),
    busy: false,
  }));
  const queue = [];
  let next = 0;
  let disposed = false;

  function pump() {
    while (!disposed && queue.length) {
      let slot = null;
      for (let i = 0; i < clients.length; i += 1) {
        const c = clients[(next + i) % clients.length];
        if (!c.busy) {
          slot = c;
          next = (next + i + 1) % clients.length;
          break;
        }
      }
      if (!slot) return;
      const job = queue.shift();
      slot.busy = true;
      slot.client.requestEval(job.req).then(
        (v) => {
          slot.busy = false;
          job.resolve(v);
          pump();
        },
        (e) => {
          slot.busy = false;
          job.reject(e);
          pump();
        },
      );
    }
  }

  function evalPosition(req) {
    if (disposed) return Promise.reject(cancelledError());
    return new Promise((resolve, reject) => {
      queue.push({ req, resolve, reject });
      pump();
    });
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const c of clients) c.client.dispose();
    for (const job of queue.splice(0)) job.reject(cancelledError());
  }

  return { evalPosition, dispose };
}

/**
 * Search every prefix line.slice(0, k) for k in [3, toPly]; for each prefix i whose best
 * move differs from the played line[i], also search the position after that best move.
 * @returns {Promise<{evals: Map<number,{best:number,score:number}>, bestEvals: Map<number,{score:number}>}>}
 */
export function runGame({ pool, game, level, line, toPly, onProgress }) {
  const evals = new Map();
  const bestEvals = new Map();
  let total = 0;
  let done = 0;
  let settled = false;

  return new Promise((resolve, reject) => {
    function fail(e) {
      if (settled) return;
      settled = true;
      reject(e);
    }
    function finishOne() {
      if (settled) return;
      done += 1;
      if (onProgress) onProgress(done, total);
      if (done === total) {
        settled = true;
        resolve({ evals, bestEvals });
      }
    }
    function search(moves) {
      total += 1;
      return pool.evalPosition({ game, level, moves });
    }

    if (toPly < 3) {
      resolve({ evals, bestEvals });
      return;
    }
    for (let k = 3; k <= toPly; k += 1) {
      search(line.slice(0, k)).then((r) => {
        if (settled) return;
        const best = r.moves[0];
        evals.set(k, { best, score: r.score });
        if (k <= line.length - 1 && best !== line[k]) {
          search(line.slice(0, k).concat(best)).then((br) => {
            if (settled) return;
            bestEvals.set(k, { score: br.score });
            finishOne();
          }, fail);
        }
        finishOne();
      }, fail);
    }
  });
}
