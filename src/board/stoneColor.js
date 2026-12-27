// The colour the board draws a stone in ('white' | 'black'). `stone` is GameClass's number, which is
// the player's number in every variant but Renju, where player 1 opens with stone 2 (black).
import { isGoBoard } from './boardGeometry';

export function stoneColor(gameId, stone) {
  return (stone === 1) === isGoBoard(gameId) ? 'black' : 'white';
}
