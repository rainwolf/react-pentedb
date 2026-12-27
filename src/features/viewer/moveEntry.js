// Move entry: the only way UI code adds moves to the active document. Callers hand back the
// position they computed the cells for, so a late click or engine reply can never land in a
// document or line the user has since left. Turn, AI lock and game over are deliberately not
// checked: an analysis may continue past a win.
import { applyMove, selectActivePosition } from '../../model/docSlice';
import { gridSizeForGame } from '../../board/boardGeometry';
import { GameState } from '../../game/GameClass';
import { buildBoardGame } from './boardGameFactory';

export function samePosition(a, b) {
  if (!a || !b) return false;
  return (
    a.tabId === b.tabId &&
    a.game === b.game &&
    a.moves.length === b.moves.length &&
    a.moves.every((m, i) => m === b.moves[i])
  );
}

// Whether `cells` can be played in order from `position`: each must be the pass sentinel or a cell
// without a stone on the replayed board, where captured and poofed cells are free again. After two
// passes in Go, GameClass takes the next cell as a dead stone and throws on an empty one.
export function canPlay({ game, moves }, cells) {
  const pass = gridSizeForGame(game) ** 2;
  return cells.every((cell, i) => {
    if (!Number.isInteger(cell) || cell < 0 || cell > pass) return false;
    if (cell === pass) return true;
    const board = buildBoardGame(game, [...moves, ...cells.slice(0, i)]);
    return board.getPosition(cell) === 0 && board.gameState.goState !== GameState.GoState.MARK_STONES;
  });
}

// `seen` is the selectActivePosition value the cells were computed for. Returns 'played', 'stale'
// (the active position is no longer `seen`) or 'illegal'; the last two change nothing.
export const playCells = ({ cells, seen }) => (dispatch, getState) => {
  const active = selectActivePosition(getState());
  if (!samePosition(active, seen)) return 'stale';
  if (!canPlay(active, cells)) return 'illegal';
  cells.forEach((cell) => dispatch(applyMove(cell)));
  return 'played';
};
