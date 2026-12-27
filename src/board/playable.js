// Which cells and lines the board can replay. Pure, for everything that takes moves from outside:
// URLs, files, candidates and engine replies.
import { gridSizeForGame, variantKey } from './boardGeometry';
import { Game, GameState } from '../game/GameClass';

// A cell of the game's board, or a pass (gridSize squared) in the variants that have one: elsewhere
// the board cannot draw it.
export function isPlayable(game, cell) {
  if (!Number.isInteger(cell) || cell < 0) return false;
  const pass = gridSizeForGame(game) ** 2;
  return cell < pass || (cell === pass && ['go', 'renju'].includes(variantKey(game)));
}

// The index of the first move of `moves` that the board cannot replay, or -1. Besides the cells
// this is one rule: after two passes in Go, GameClass takes the next cell as a dead stone, and
// throws when there is none.
export function firstUnplayable(game, moves) {
  const offBoard = moves.findIndex((cell) => !isPlayable(game, cell));
  if (variantKey(game) !== 'go') return offBoard;
  const line = offBoard === -1 ? moves : moves.slice(0, offBoard);
  const pass = gridSizeForGame(game) ** 2;
  if (!line.some((cell, i) => cell === pass && line[i - 1] === pass)) return offBoard; // no replay needed
  const board = new Game();
  board.setGame(game);
  const badMark = line.findIndex((cell) => {
    const marking = board.gameState.goState === GameState.GoState.MARK_STONES;
    if (marking && cell !== pass && board.getPosition(cell) === 0) return true;
    board.addMove(cell);
    return false;
  });
  return badMark === -1 ? offBoard : badMark;
}
