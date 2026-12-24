// Heuristic 'worse' flags are off: calibration (2026-12-22, 78 local-DB games, ref level 6/8)
// found no heurEdge with precision >= 0.9 (best 0.50). Re-run scripts/analysis-calibrate.mjs
// before lowering it.
export const THRESHOLDS = {forced: 11000, heurEdge: Infinity};

export const WIN_SCORE = 30000;
const RANK = {losing: 0, even: 1, winning: 2};

export function bucket(score, t = THRESHOLDS) {
  if (score === 0) return 'unknown';
  if (score >= t.forced || score >= t.heurEdge) return 'winning';
  if (score <= -t.forced || score <= -t.heurEdge) return 'losing';
  return 'even';
}

function classify(played, bestScore, t) {
  if (played <= -t.forced && bestScore > -t.forced) return 'allows-win';
  if (bestScore >= t.forced && played < t.forced && played !== 0) return 'missed-win';
  if (
    played !== 0 && bestScore !== 0 &&
    bestScore - played >= t.heurEdge &&
    RANK[bucket(played, t)] < RANK[bucket(bestScore, t)]
  ) return 'worse';
  return null;
}

export function judgeGame({line, evals, bestEvals, winner, t = THRESHOLDS}) {
  const flags = [];
  for (let i = 3; i < line.length; i++) {
    const ev = evals.get(i);
    if (!ev || line[i] === ev.best) continue;
    const mover = (i % 2) + 1;
    const next = evals.get(i + 1);
    // The final move can also LOSE on the spot: a self-poof that hands over the last captures, or
    // (O-Pente) leaving a five unbroken.
    const ended = !next && i === line.length - 1 && winner !== 0;
    let played;
    if (next) played = -next.score;
    else if (ended) played = winner === mover ? WIN_SCORE : -WIN_SCORE;
    else continue;
    const bestEval = bestEvals.get(i);
    if (!bestEval) continue;
    const bestScore = -bestEval.score;
    let kind = classify(played, bestScore, t);
    if (!kind) continue;
    if (ended && kind === 'allows-win') kind = 'loses';
    const opponent = mover === 1 ? 2 : 1;
    flags.push({
      ply: i,
      mover,
      played: line[i],
      best: ev.best,
      from: bucket(bestScore, t),
      to: bucket(played, t),
      kind,
      forcedBy: kind === 'allows-win' ? opponent : kind === 'missed-win' ? mover : null,
    });
  }
  return flags;
}
