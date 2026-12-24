// Threat-diff explanations for a judged flag (Pente only, pure). Compares the engine's threats
// after the played move with those after the engine's best move.
import { analyzePosition } from '../../threats/threatEngine';
import {
  TYPE_POTENTIAL_CAPTURE, TYPE_TRIA, TYPE_CLOSED_FOUR, TYPE_OPEN_FOUR,
} from '../../threats/threatConstants';
import { buildBoardGame } from '../viewer/boardGameFactory';
import { gridSizeForGame } from '../../board/boardGeometry';
import { formatMove } from '../../export/coords';
import { categoryOf } from '../threats/threatModel';

const NAMES = { 1: 'White', 2: 'Black' };
const SHOWN = new Set([TYPE_POTENTIAL_CAPTURE, TYPE_TRIA, TYPE_CLOSED_FOUR, TYPE_OPEN_FOUR]);
const WORD = { [TYPE_TRIA]: 'open three', [TYPE_CLOSED_FOUR]: 'four', [TYPE_OPEN_FOUR]: 'open four' };
const key = (t) => t.type + ':' + t.cells.join(',');

function threatsAfter(game, moves, n) {
  const res = analyzePosition({ game: buildBoardGame(game, moves), moves, boardW: n, boardH: n });
  return res.threats.filter((t) => SHOWN.has(t.type));
}

function describeThreat(t, n, opponent, mover) {
  const cell = (c) => formatMove(c, n);
  if (t.type === TYPE_POTENTIAL_CAPTURE) {
    const at = t.captureMove != null && t.captureMove >= 0 ? t.captureMove : (t.resps || [])[0];
    if (at == null) return null;
    return opponent ? 'Allows a capture at ' + cell(at) : 'Misses a capture at ' + cell(at);
  }
  const span = cell(t.cells[0]) + '-' + cell(t.cells[t.cells.length - 1]);
  return opponent
    ? "Leaves " + NAMES[3 - mover] + "'s " + WORD[t.type] + ' at ' + span
    : 'Misses ' + NAMES[mover] + "'s " + WORD[t.type] + ' at ' + span;
}

export function explainFlag({ game, line, flag }) {
  const found = [];
  if (game === 1 || game === 2) {
    const n = gridSizeForGame(game);
    const base = line.slice(0, flag.ply);
    const afterPlayed = threatsAfter(game, base.concat(flag.played), n);
    const afterBest = threatsAfter(game, base.concat(flag.best), n);
    const playedKeys = new Set(afterPlayed.map(key));
    const bestKeys = new Set(afterBest.map(key));
    const opp = 3 - flag.mover;
    const push = (t, opponent) => {
      const text = describeThreat(t, n, opponent, flag.mover);
      if (text) found.push({ text, opponent, type: t.type, cat: categoryOf(t.type) });
    };
    afterPlayed.filter((t) => t.player === opp && !bestKeys.has(key(t))).forEach((t) => push(t, true));
    afterBest.filter((t) => t.player === flag.mover && !playedKeys.has(key(t))).forEach((t) => push(t, false));
    found.sort((a, b) => (b.opponent - a.opponent) || (b.type - a.type));
  }
  const top = found.slice(0, 2);
  const lines = top.map((f) => f.text);
  // Only opponent-side threats are drawn; mover-side "misses" lines add no kinds.
  const threatKinds = [...new Set(top.filter((f) => f.opponent).map((f) => f.cat))];
  if (flag.kind === 'loses') lines.push(NAMES[3 - flag.mover] + ' wins the game after this move.');
  else if (!lines.length && flag.forcedBy) lines.push(NAMES[flag.forcedBy] + ' can force a win from here.');
  return { lines, threatKinds };
}
