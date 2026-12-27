// Client-side win detection for the workbench. The copied GameClass has ZERO win/game-over
// logic (the live room is server-authoritative), so evaluateGame authors it on top of
// GameClass's replayed board (n-in-a-row) and capture counters (threshold wins).
//
// Fixtures are driven through real move sequences (GameClass.addMove), never hand-placed
// board state, so the capture counters they assert are the engine's own.
import { describe, test, expect } from 'vitest';
import { evaluateGame } from './winCheck';

const G = 19;
const cell = (x, y) => y * G + x;

// A run of standard-alternation player-1 stones, each followed by a harmless, well-spaced
// player-2 filler on the bottom edge (never 5-in-a-row, never a capture). Player-1 stones
// land on the odd move numbers, so `p1cells` are exactly player 1's moves.
function p1Line(p1cells, fillerRow = 18) {
  const moves = [];
  p1cells.forEach((c, i) => {
    moves.push(c);
    moves.push(cell(2 * i, fillerRow));
  });
  return moves;
}

// Mirror of p1Line but player 2 owns the line (player-1 gets the harmless fillers first).
function p2Line(p2cells, fillerRow = 0) {
  const moves = [];
  p2cells.forEach((c, i) => {
    moves.push(cell(2 * i, fillerRow));
    moves.push(c);
  });
  return moves;
}

// n bracket-capture blocks: player 1 captures a player-2 pair each block (+2 stones), so
// captures[2] === 2*n. Each block is 6 moves (anchor, s1, p1-filler, s2, closer, p2-filler)
// which keeps strict alternation and starts every block on a player-1 turn. Capture rows are
// spaced by 2 and fillers sit on the edges, so nothing ever forms an unintended 5-in-a-row.
function pairCaptures(n) {
  const moves = [];
  for (let k = 0; k < n; k++) {
    const r = 3 + 2 * k;
    moves.push(cell(4, r)); // P1 anchor
    moves.push(cell(5, r)); // P2 (to be captured)
    moves.push(cell(2 * k, 0)); // P1 filler (row 0, even cols -> gapped)
    moves.push(cell(6, r)); // P2 (to be captured)
    moves.push(cell(7, r)); // P1 closer -> brackets (5,r),(6,r) -> capture
    moves.push(cell(2 * k, 18)); // P2 filler (row 18, even cols -> gapped)
  }
  return moves;
}

describe('evaluateGame — n-in-a-row', () => {
  test('horizontal five is a win for player 1 (Gomoku, id 5)', () => {
    const seq = p1Line([cell(5, 5), cell(6, 5), cell(7, 5), cell(8, 5), cell(9, 5)]);
    expect(evaluateGame(5, seq)).toEqual({ over: true, winner: 1, reason: 'row' });
  });

  test('vertical five is a win', () => {
    const seq = p1Line([cell(5, 3), cell(5, 4), cell(5, 5), cell(5, 6), cell(5, 7)]);
    expect(evaluateGame(5, seq)).toEqual({ over: true, winner: 1, reason: 'row' });
  });

  test('down-right diagonal five is a win', () => {
    const seq = p1Line([cell(3, 3), cell(4, 4), cell(5, 5), cell(6, 6), cell(7, 7)]);
    expect(evaluateGame(5, seq)).toEqual({ over: true, winner: 1, reason: 'row' });
  });

  test('down-left (anti-)diagonal five is a win', () => {
    const seq = p1Line([cell(7, 3), cell(6, 4), cell(5, 5), cell(4, 6), cell(3, 7)]);
    expect(evaluateGame(5, seq)).toEqual({ over: true, winner: 1, reason: 'row' });
  });

  test('a five belonging to player 2 reports winner 2', () => {
    const seq = p2Line([cell(5, 10), cell(6, 10), cell(7, 10), cell(8, 10), cell(9, 10)]);
    expect(evaluateGame(5, seq)).toEqual({ over: true, winner: 2, reason: 'row' });
  });

  test('four in a row is NOT a win', () => {
    const seq = p1Line([cell(5, 5), cell(6, 5), cell(7, 5), cell(8, 5)]);
    expect(evaluateGame(5, seq)).toEqual({ over: false, winner: 0, reason: null });
  });
});

describe('evaluateGame — Connect6 needs six (ids 13/14)', () => {
  // Connect6 seating: player 1 plays move 1, then each side plays two per turn — player 1
  // owns move-lengths {1,4,5,8,9,12,...}. Feed p1cells onto those turns, fillers elsewhere.
  function connect6Seq(p1cells) {
    const moves = [];
    let pi = 0;
    let fi = 0;
    while (pi < p1cells.length) {
      const len = moves.length + 1;
      const seat = len % 4 === 1 || len % 4 === 0 ? 1 : 2;
      if (seat === 1) moves.push(p1cells[pi++]);
      else moves.push(cell(2 * fi++, 18));
    }
    return moves;
  }

  test('six in a row is a win', () => {
    const line = [cell(5, 5), cell(6, 5), cell(7, 5), cell(8, 5), cell(9, 5), cell(10, 5)];
    expect(evaluateGame(13, connect6Seq(line))).toEqual({ over: true, winner: 1, reason: 'row' });
  });

  test('five in a row is NOT a win for Connect6', () => {
    const line = [cell(5, 5), cell(6, 5), cell(7, 5), cell(8, 5), cell(9, 5)];
    expect(evaluateGame(13, connect6Seq(line))).toEqual({ over: false, winner: 0, reason: null });
  });
});

// Lines checked against the server's Java rules (SimplePoofPenteState / OPenteState / BoatPenteState).
const five = [cell(5, 5), cell(6, 5), cell(7, 5), cell(8, 5), cell(9, 5)];
// (7,6) hangs under the five; P2 at (7,7) can capture the pair (7,5),(7,6) from (7,4).
const breakable = [
  five[0], cell(7, 7), five[1], cell(0, 18), five[2], cell(3, 18), cell(7, 6), cell(6, 18),
  five[3], cell(9, 18), five[4],
];
// (7,6) and (7,7) hang under the five; only a three-stone capture from (7,4) takes (7,5).
const breakableByThree = [
  five[0], cell(7, 8), five[1], cell(0, 18), five[2], cell(3, 18), cell(7, 6), cell(6, 18),
  cell(7, 7), cell(9, 18), five[3], cell(12, 18), five[4],
];

describe('evaluateGame — O-Pente (id 25) five in a row', () => {
  test('an unbreakable five wins at once', () => {
    expect(evaluateGame(25, p1Line(five).slice(0, 9))).toEqual({ over: true, winner: 1, reason: 'row' });
  });

  test('a five the opponent can still break by capture is not over', () => {
    expect(evaluateGame(25, breakable)).toEqual({ over: false, winner: 0, reason: null });
  });
  test('the same five wins once the opponent has not broken it', () => {
    expect(evaluateGame(25, [...breakable, cell(12, 18)])).toEqual({ over: true, winner: 1, reason: 'row' });
  });
  test('and is gone when the opponent does break it', () => {
    expect(evaluateGame(25, [...breakable, cell(7, 4)])).toEqual({ over: false, winner: 0, reason: null });
  });
  test('breakable fives still win in the other variants', () => {
    expect(evaluateGame(11, breakable)).toEqual({ over: true, winner: 1, reason: 'row' });
    expect(evaluateGame(1, breakable)).toEqual({ over: true, winner: 1, reason: 'row' });
  });

  test('a five breakable only through a three-stone capture is not over', () => {
    expect(evaluateGame(25, breakableByThree)).toEqual({ over: false, winner: 0, reason: null });
  });
});

describe.each([15, 16])('evaluateGame — Boat-Pente (id %i) five in a row', (id) => {
  const notOver = { over: false, winner: 0, reason: null };
  const won = { over: true, winner: 1, reason: 'row' };

  test.each([
    ['an unbreakable five wins at once', p1Line(five).slice(0, 9), won],
    ['a five the opponent can still break by capture is not over', breakable, notOver],
    ['the same five wins once the opponent has not broken it', [...breakable, cell(12, 18)], won],
    ['and is gone when the opponent does break it', [...breakable, cell(7, 4)], notOver],
    ['a five breakable only through a three-stone capture wins: Boat captures pairs only', breakableByThree, won],
  ])('%s', (_, line, result) => {
    expect(evaluateGame(id, line)).toEqual(result);
  });

  test('a fifth captured pair wins', () => {
    expect(evaluateGame(id, pairCaptures(5))).toEqual({ over: true, winner: 1, reason: 'captures' });
  });
});

describe('evaluateGame — poof variants need a capture LEAD', () => {
  // Each round, both sides capture one pair in their own area.
  function bothCapture(rounds) {
    const moves = [];
    for (let k = 0; k < rounds; k++) {
      const r = 1 + 2 * k;
      moves.push(cell(1, r), cell(11, r)); // anchors
      moves.push(cell(12, r), cell(2, r)); // first victims
      moves.push(cell(13, r), cell(3, r)); // second victims
      moves.push(cell(4, r), cell(14, r)); // closers: both pairs captured
    }
    return moves;
  }
  test.each([[11, 5], [25, 8]])('variant %i: level at/over the threshold plays on; the leader wins', (id, rounds) => {
    const level = bothCapture(rounds);
    expect(evaluateGame(id, level)).toEqual({ over: false, winner: 0, reason: null });
    // Stopping before P2's last closer leaves P1 ahead at the threshold.
    expect(evaluateGame(id, level.slice(0, -1))).toEqual({ over: true, winner: 1, reason: 'captures' });
  });

  test('player 2 wins when ahead with both over the threshold', () => {
    const level = bothCapture(5);
    const r = 13;
    // P2 captures a sixth pair; P1's remaining moves are harmless.
    const line = [...level, cell(12, r), cell(11, r), cell(13, r), cell(14, r)];
    expect(evaluateGame(11, line)).toEqual({ over: true, winner: 2, reason: 'captures' });
  });
});

describe('evaluateGame — capture thresholds', () => {
  test('Pente (id 1): 5th captured pair (10 stones) wins', () => {
    expect(evaluateGame(1, pairCaptures(5))).toEqual({ over: true, winner: 1, reason: 'captures' });
  });

  test('Pente: 4 captured pairs (8 stones) is not yet a win', () => {
    expect(evaluateGame(1, pairCaptures(4))).toEqual({ over: false, winner: 0, reason: null });
  });

  test('Keryo (id 3): 5 pairs (10 stones) is NOT a win — threshold is 15', () => {
    expect(evaluateGame(3, pairCaptures(5))).toEqual({ over: false, winner: 0, reason: null });
  });

  test('Keryo (id 3): 8 pairs (16 stones) crosses the 15-stone threshold', () => {
    expect(evaluateGame(3, pairCaptures(8))).toEqual({ over: true, winner: 1, reason: 'captures' });
  });

  test('a would-be five broken by a capture is not a win', () => {
    // Player 2 plays five collinear cells on row 10, but the middle pair (5,10),(6,10) is
    // bracketed and captured by player 1 before the line completes, leaving 4,7 (P1) and
    // 8,9 (P2) — no five, only 2 stones captured (< 10).
    const seq = [
      cell(4, 10), // P1 anchor
      cell(5, 10), // P2
      cell(0, 0), // P1 filler
      cell(6, 10), // P2
      cell(7, 10), // P1 closer -> captures (5,10),(6,10)
      cell(8, 10), // P2
      cell(2, 0), // P1 filler
      cell(9, 10), // P2
    ];
    expect(evaluateGame(1, seq)).toEqual({ over: false, winner: 0, reason: null });
  });
});
