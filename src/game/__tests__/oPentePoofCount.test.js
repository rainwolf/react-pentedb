// The placed stone is one captured stone, however many of its own lines poof at once.
import { describe, expect, test } from 'vitest';
import { Game } from '../GameClass';

function capturesAfter(gameId, moves) {
  const g = new Game();
  g.setGame(gameId);
  moves.forEach((m) => g.addMove(m));
  return g.captures.slice(1);
}

describe('O-Pente poof capture count', () => {
  // Server (OPenteState): 4 stones leave the board — the placed one, one from the pair, two from the three.
  test.each([25, 26])('variant %i: a pair and a three poofed by one move count the placed stone once', (id) => {
    const line = [180, 302, 262, 244, 245, 300, 321, 242, 301, 320, 280, 319, 263, 284, 282];
    expect(capturesAfter(id, line)).toEqual([4, 0]);
  });
  test('a pair-only poof still counts 2, a three-only poof 3', () => {
    expect(capturesAfter(25, [180, 179, 60, 182, 181])).toEqual([2, 0]);
    expect(capturesAfter(25, [180, 179, 181, 183, 182])).toEqual([3, 0]);
  });
});
