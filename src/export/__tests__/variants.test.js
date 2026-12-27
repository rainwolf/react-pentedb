// Every variant of the workbench must survive export and import, by name (PGN) and by GM number (SGF).
import { describe, test, expect } from 'vitest';
import { exportAnalysisSgf, exportGameSgf, parseSgf, getName, getGameId } from '../sgf';
import { exportGamePgn, parsePgn } from '../pgn';

// The server's names: pente.org GridStateFactory.java, the *_GAME constants.
const NAMES = {
  1: 'Pente',
  3: 'Keryo-Pente',
  5: 'Gomoku',
  7: 'D-Pente',
  9: 'G-Pente',
  11: 'Poof-Pente',
  13: 'Connect6',
  15: 'Boat-Pente',
  17: 'DK-Pente',
  19: 'Go',
  21: 'Go (9x9)',
  23: 'Go (13x13)',
  25: 'O-Pente',
  27: 'Swap2-Pente',
  29: 'Swap2-Keryo',
  31: 'Renju',
};
const VARIANTS = Object.entries(NAMES).flatMap(([id, name]) => [
  [Number(id), name],
  [Number(id) + 1, `Speed ${name}`],
]);
const TURN_BASED = Object.entries(NAMES).map(([id, name]) => [Number(id) + 50, `Turn-based ${name}`, Number(id)]);
const tree = { v: 1, root: { m: null, kids: [{ m: 40, kids: [{ m: 41 }] }] } };

describe('variant names and ids', () => {
  test.each(VARIANTS)('%i is "%s" in a PGN and reads back as itself', (id, name) => {
    const pgn = exportGamePgn({ game: id }, [40, 41]);
    expect(pgn).toContain(`[Game "${name}"]`);
    expect(parsePgn(pgn)[0].header.game).toBe(id);
  });

  test.each(VARIANTS)('%i (%s) keeps its GM number in both kinds of SGF', (id) => {
    expect(parseSgf(exportAnalysisSgf({ name: 'x', game: id, tree })).gameId).toBe(id);
    const game = parseSgf(exportGameSgf({ game: id }, [40, 41]));
    expect(game.gameId).toBe(id);
    expect(game.header.game).toBe(id);
  });

  test.each(TURN_BASED)('turn-based %i ("%s") imports as %i', (id, name, standard) => {
    expect(getName(id)).toBe(NAMES[standard]);
    expect(getGameId(name)).toBe(standard);
    expect(parsePgn(`[Game "${name}"]\n\n1. K10`)[0].header.game).toBe(standard);
    expect(parseSgf(`(;GM[${100 + id}] TV[1](;B[K10]))`).gameId).toBe(standard);
    expect(parseSgf(`(;GM[${100 + id}] DBNM[x](;B[K10]))`).header.game).toBe(standard);
  });

  test.each([1, 100, 133, 152, 183, 'x'])('GM[%s] names no variant of the workbench', (gm) => {
    expect(parseSgf(`(;GM[${gm}] TV[1](;B[K10]))`).gameId).toBeUndefined();
    expect(parseSgf(`(;GM[${gm}] DBNM[x](;B[K10]))`).gameId).toBeUndefined();
  });
});

describe('a pass', () => {
  // [game, the pass of its board, the last cell of its board]
  const BOARDS = [[19, 361, 360], [23, 169, 168], [21, 81, 80], [31, 225, 224]];

  test.each(BOARDS)('game %i: SGF writes the empty value and reads it back as %i', (game, pass, last) => {
    const moves = [40, pass, last, pass];
    const sgf = exportGameSgf({ game }, moves);
    expect(sgf).toContain(';W[]');
    expect(parseSgf(sgf).moves).toEqual(moves);

    const wire = { v: 1, root: { m: null, kids: [{ m: pass, c: 'why', kids: [{ m: last }, { m: pass }] }] } };
    const analysis = exportAnalysisSgf({ name: 'x', game, tree: wire });
    expect(analysis).toContain(';B[]C[why]');
    expect(parseSgf(analysis).tree).toEqual(wire);
  });

  test.each(BOARDS)('game %i: PGN writes "pass" and reads it back as %i', (game, pass, last) => {
    const moves = [40, pass, last, pass];
    const pgn = exportGamePgn({ game }, moves);
    expect(pgn).toMatch(/1\. \S+ pass 2\. \S+ pass$/);
    expect(parsePgn(pgn)[0].moves).toEqual(moves);
  });

  test('a smaller board keeps SZ[19] and 19-wide coordinates', () => {
    expect(exportGameSgf({ game: 21 }, [40])).toMatch(/GM\[121\] SZ\[19\][^]*;B\[C17\]/);
  });
});
