import { describe, test, expect } from 'vitest';
import { recordFromServer, recordToServer } from '../gameRecord';
import { exportGameSgf, parseSgf } from '../sgf';
import { exportGamePgn, parsePgn } from '../pgn';

const MOVES = [180, 181, 200];

// GameHeader.java's wire shape: every field is always sent.
const serverHeader = (overrides = {}) => ({
  gid: 7,
  source: 'archive',
  game: 1,
  player1: { name: 'alice', rating: 1810, nameColor: -65536, crown: 1 },
  player2: { name: 'bob', rating: 1720, nameColor: 0, crown: 0 },
  winner: 1,
  site: 'Pente.org',
  event: 'Ladder',
  round: '1',
  section: 'A',
  playDate: '2019-05-01T17:03:09Z',
  moveCount: 3,
  ...overrides,
});

describe('recordFromServer', () => {
  test('maps a server header onto the record the codecs read', () => {
    expect(recordFromServer(serverHeader())).toStrictEqual({
      game: 1,
      player1: { name: 'alice', rating: 1810 },
      player2: { name: 'bob', rating: 1720 },
      site: 'Pente.org',
      event: 'Ladder',
      round: '1',
      section: 'A',
      result: 'player1',
      date: '05/01/2019',
      rated: undefined,
      timeControl: undefined,
    });
  });

  test.each([
    [0, undefined],
    [1, 'player1'],
    [2, 'player2'],
    [3, 'draw'],
  ])('winner %s gives result %s', (winner, result) => {
    expect(recordFromServer(serverHeader({ winner })).result).toBe(result);
  });

  test.each([
    ['2019-05-01T00:00:00Z', '05/01/2019'],
    ['2019-05-01T23:59:59Z', '05/01/2019'],
    [null, undefined],
  ])('playDate %s gives the UTC date %s', (playDate, date) => {
    expect(recordFromServer(serverHeader({ playDate })).date).toBe(date);
  });

  test('an absent player stays absent and a zero rating is unknown', () => {
    const record = recordFromServer(serverHeader({ player1: null, player2: { name: 'bob', rating: 0 } }));
    expect(record.player1).toBeUndefined();
    expect(record.player2).toStrictEqual({ name: 'bob', rating: undefined });
  });
});

describe('recordToServer', () => {
  test('builds the import payload: player names, and explicit null for what is unknown', () => {
    const record = { player1: { name: 'Alice', rating: 1800 }, player2: null, result: 'player2', site: 'Pente.org' };
    expect(recordToServer(record, 3, MOVES)).toStrictEqual({
      game: 3,
      player1: 'Alice',
      player2: null,
      winner: 2,
      site: 'Pente.org',
      event: null,
      round: null,
      section: null,
      playDate: null,
      moves: MOVES,
    });
  });

  test.each([
    ['player1', 1],
    ['player2', 2],
    ['draw', 3],
    ['unknown', 0], // parsePgn's value for [Result "?"]
    [undefined, 0],
  ])('result %s gives winner %s', (result, winner) => {
    expect(recordToServer({ result }, 1, MOVES).winner).toBe(winner);
  });

  test.each([
    ['07/18/2026', undefined, '2026-07-18T12:00:00Z'],
    ['2026.07.18', undefined, '2026-07-18T12:00:00Z'],
    ['2026-07-18', undefined, '2026-07-18T12:00:00Z'], // standard SGF
    ['07/18/2026', '14:30:05', '2026-07-18T14:30:05Z'],
    ['07/18/2026', '24:61:00', '2026-07-18T12:00:00Z'],
    ['02/29/2024', undefined, '2024-02-29T12:00:00Z'],
    ['02/29/2026', undefined, null],
    ['13/01/2026', undefined, null],
    ['2026.04.31', undefined, null],
    ['????.??.??', undefined, null],
    ['', undefined, null],
    [undefined, '14:30:05', null],
  ])('date %s with time %s gives playDate %s', (date, time, playDate) => {
    expect(recordToServer({ date, time }, 1, MOVES).playDate).toBe(playDate);
  });
});

describe('server -> record -> file text -> record -> server', () => {
  const codecs = {
    SGF: (record) => parseSgf(exportGameSgf(record, MOVES)),
    PGN: (record) => parsePgn(exportGamePgn(record, MOVES))[0],
  };

  test.each(
    Object.keys(codecs).flatMap((codec) => [0, 1, 2, 3].map((winner) => [codec, winner]))
  )('%s keeps winner %s, day, players and ratings', (codec, winner) => {
    const header = serverHeader({ winner, player2: { name: 'bob', rating: 0, nameColor: 0, crown: 0 } });
    const { header: read, moves } = codecs[codec](recordFromServer(header));

    expect(read.player1).toMatchObject({ name: 'alice', rating: 1810 });
    expect(read.player2).toMatchObject({ name: 'bob', rating: null });
    expect(recordToServer(read, read.game, moves)).toStrictEqual({
      game: 1,
      player1: 'alice',
      player2: 'bob',
      winner,
      site: 'Pente.org',
      event: 'Ladder',
      round: '1',
      section: 'A',
      playDate: '2019-05-01T12:00:00Z',
      moves: MOVES,
    });
  });
});
