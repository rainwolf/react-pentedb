// displayedCandidates — the ONE candidate set the explorer shows: drop cells already on the
// board, order by the chosen sort, then keep the first `limit`. ExplorerPanel (list) and
// BoardHeatOverlay (board heat) both call this, so they cannot diverge; heat domain is then
// computed over exactly these displayed moves.
import { sortedRows } from './StatsRows';
import { usableCandidates } from './heatScale';
import { buildBoardGame } from '../viewer/boardGameFactory';
import { gridSizeForGame } from '../../board/boardGeometry';

export const DEFAULT_EXPLORER_LIMIT = 20;

// The played cells still holding a stone. A capture or poof empties a cell, which makes it legal
// (and a real candidate) again. A pass (cell = size²) takes no cell, so it can be played again.
export function occupiedCells(game, moves = []) {
  const board = buildBoardGame(game, moves);
  const pass = gridSizeForGame(game) ** 2;
  return moves.filter((m) => m < pass && board.getPosition(m) !== 0);
}

export function displayedCandidates(nextMoves = [], occupied = [], sortMode = 'winrate', limit = DEFAULT_EXPLORER_LIMIT) {
  const n = Number.isInteger(limit) && limit >= 1 ? limit : DEFAULT_EXPLORER_LIMIT;
  return sortedRows(usableCandidates(nextMoves, occupied), sortMode).slice(0, n);
}
