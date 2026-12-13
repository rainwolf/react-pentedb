// Calibrate THRESHOLDS.heurEdge (judge.js) against a deeper reference search.
//
// usage: node scripts/analysis-calibrate.mjs <games.json> [--ref-level 6] [--level 4]
//   games.json = [{gid, game, moves:number[], winner?:1|2|0}]  (winner defaults to the mover of
//   the last move: these are finished games). Runs the analysisRunner pipeline (every prefix
//   searched at --level, plus the position after each differing best move) with a loose
//   heurEdge of 2000, then re-searches the two positions of every candidate flag at --ref-level.
//   A flag is "confirmed" when refBest - refPlayed >= 2000 (fixed, independent of the heurEdge
//   under test). Prints flags/game and precision for each heurEdge in CANDIDATES.
//
// WASM loading follows scripts/ai-smoke.mjs (emscripten glue extended via a prepended
// `var Module`); searches use getAIMoveEval, as src/workers/aiWorker.js does. Sequential
// (one engine): the pipeline in analysisRunner.js is parallel only across workers.
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { THRESHOLDS, judgeGame } from '../src/features/gameAnalysis/judge.js';

const CANDIDATES = [2000, 3000, 5000, 7000, 9000];
const CONFIRM_GAP = 2000;
const GATHER_EDGE = 2000;

function parseArgs(argv) {
  const opts = { file: null, level: 4, refLevel: 6 };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--ref-level') opts.refLevel = Number(argv[++i]);
    else if (argv[i] === '--level') opts.level = Number(argv[++i]);
    else if (!opts.file) opts.file = argv[i];
  }
  if (!opts.file || !Number.isInteger(opts.refLevel) || !Number.isInteger(opts.level)) {
    console.error('usage: node scripts/analysis-calibrate.mjs <games.json> [--ref-level 6] [--level 4]');
    process.exit(2);
  }
  return opts;
}

async function loadEngine() {
  const require = createRequire(import.meta.url);
  const here = dirname(fileURLToPath(import.meta.url));
  const aiJs = join(here, '..', 'public', 'ai', 'ai.js');
  // The glue locates ai.wasm next to itself, so the temp copy lives beside ai.js.
  const glueTmp = join(dirname(aiJs), `.calibrate_ai.${process.pid}.js`);
  const M = {};
  const ready = new Promise((resolve) => {
    M.onRuntimeInitialized = () => resolve();
  });
  globalThis.__CAL_M = M;
  writeFileSync(glueTmp, 'var Module = globalThis.__CAL_M;\n' + readFileSync(aiJs, 'utf8'));
  try {
    require(glueTmp);
    await ready;
  } finally {
    try {
      unlinkSync(glueTmp);
    } catch {
      /* best-effort cleanup */
    }
  }
  return M;
}

function makeEval(M, game) {
  // Mirrors aiWorker.callEval: book off, returns {best, score}.
  return (moves, level) => {
    const ta = new Int32Array(moves);
    const ptr = M._malloc(ta.length * ta.BYTES_PER_ELEMENT);
    const sp = M._malloc(4);
    M.HEAPU8.set(new Uint8Array(ta.buffer), ptr);
    const best = M.ccall(
      'getAIMoveEval',
      'number',
      ['number', 'number', 'number', 'number', 'number', 'number'],
      [game, level, 0, ptr, ta.length, sp],
    );
    const score = new Int32Array(M.HEAPU8.buffer, sp, 1)[0];
    M._free(ptr);
    M._free(sp);
    return { best, score };
  };
}

const main = async () => {
  const { file, level, refLevel } = parseArgs(process.argv.slice(2));
  const games = JSON.parse(readFileSync(file, 'utf8'));
  for (const g of games) {
    if (g.game !== 1 && g.game !== 2) {
      throw new Error(`game ${g.gid ?? '?'}: unsupported game id ${g.game} (only Pente 1 and Speed Pente 2)`);
    }
  }
  const M = await loadEngine();
  const timing = { [level]: { n: 0, ms: 0 }, [refLevel]: { n: 0, ms: 0 } };
  const timed = (fn, lvl) => (moves) => {
    const t0 = performance.now();
    const r = fn(moves, lvl);
    if (!timing[lvl]) timing[lvl] = { n: 0, ms: 0 };
    timing[lvl].n += 1;
    timing[lvl].ms += performance.now() - t0;
    return r;
  };

  // Per candidate heurEdge: flags per game and precision over the 'worse' flags;
  // forced flags (independent of heurEdge) are tallied once.
  const worse = Object.fromEntries(CANDIDATES.map((e) => [e, { flags: 0, confirmed: 0 }]));
  const forced = { flags: 0, confirmed: 0 };

  for (const g of games) {
    const line = g.moves;
    // Same grouping as aiClient.getAiCapability (even Speed twin -> odd base id): the engine
    // maps a literal 2 to Keryo, so Speed Pente must be searched as game 1.
    const engineGame = g.game % 2 === 0 ? g.game - 1 : g.game;
    const evalAt = (m, lvl) => timed(makeEval(M, engineGame), lvl)(m);
    const winner = g.winner === undefined ? (line.length - 1) % 2 + 1 : g.winner;
    const toPly = winner ? line.length - 1 : line.length;
    const evals = new Map();
    const bestEvals = new Map();
    for (let k = 3; k <= toPly; k += 1) {
      const r = evalAt(line.slice(0, k), level);
      evals.set(k, { best: r.best, score: r.score });
      if (k <= line.length - 1 && r.best !== line[k]) {
        bestEvals.set(k, { score: evalAt(line.slice(0, k).concat(r.best), level).score });
      }
    }
    // Reference confirmation, cached per ply (a flag's two positions are fixed).
    const refGap = new Map();
    const confirmed = (f) => {
      if (!refGap.has(f.ply)) {
        const bestRef = -evalAt(line.slice(0, f.ply).concat(f.best), refLevel).score;
        const playedRef = -evalAt(line.slice(0, f.ply + 1), refLevel).score;
        refGap.set(f.ply, bestRef - playedRef);
      }
      return refGap.get(f.ply) >= CONFIRM_GAP;
    };
    for (const edge of CANDIDATES) {
      const flags = judgeGame({ line, evals, bestEvals, winner, t: { ...THRESHOLDS, heurEdge: edge } });
      for (const f of flags) {
        if (f.kind === 'worse') {
          worse[edge].flags += 1;
          if (confirmed(f)) worse[edge].confirmed += 1;
        } else if (edge === CANDIDATES[0]) {
          forced.flags += 1;
          if (confirmed(f)) forced.confirmed += 1;
        }
      }
    }
    console.error(`game ${g.gid ?? '?'}: ${line.length} moves done`);
  }

  const pct = (c, n) => (n ? (c / n).toFixed(2) : 'n/a');
  console.log(`level ${level}, reference level ${refLevel}, ${games.length} games, gather heurEdge ${GATHER_EDGE}`);
  console.log('heurEdge  flags/game  worse-flags  confirmed  precision');
  for (const edge of CANDIDATES) {
    const w = worse[edge];
    console.log(
      [String(edge).padEnd(8), (w.flags / games.length).toFixed(2).padEnd(10), String(w.flags).padEnd(12), String(w.confirmed).padEnd(10), pct(w.confirmed, w.flags)].join('  '),
    );
  }
  console.log(`forced flags: ${forced.flags}, reference-confirmed ${forced.confirmed} (rate ${pct(forced.confirmed, forced.flags)})`);
  for (const [lvl, t] of Object.entries(timing)) {
    console.log(`level ${lvl}: ${t.n} searches, ${t.n ? (t.ms / t.n).toFixed(0) : 0} ms/position`);
  }
};

main();
