// The colour the board draws a stone in ('white' | 'black'). `stone` is GameClass's number, which is
// the player's number in every variant but Renju, where player 1 opens with stone 2 (black).
import { isGoBoard, variantKey } from './boardGeometry';

export function stoneColor(gameId, stone) {
  return (stone === 1) === isGoBoard(gameId) ? 'black' : 'white';
}

// The colour of the stones that player 1 or 2 plays.
export function playerColor(gameId, player) {
  return stoneColor(gameId, variantKey(gameId) === 'renju' ? 3 - player : player);
}
