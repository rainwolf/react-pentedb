import {describe, it, expect} from 'vitest';
import {THRESHOLDS, bucket, judgeGame} from '../judge';

const t = {forced: 11000, heurEdge: 5000};

describe('bucket', () => {
  it.each([
    [0, 'unknown'],
    [30000, 'winning'],
    [11000, 'winning'],
    [5000, 'winning'],
    [4999, 'even'],
    [-4999, 'even'],
    [-5000, 'losing'],
    [-11000, 'losing'],
  ])('%i -> %s', (score, expected) => {
    expect(bucket(score, t)).toBe(expected);
  });

  it('uses THRESHOLDS when t is omitted: only forced scores leave even', () => {
    expect(bucket(10000)).toBe('even');
    expect(bucket(-10000)).toBe('even');
    expect(bucket(THRESHOLDS.forced)).toBe('winning');
    expect(bucket(-THRESHOLDS.forced)).toBe('losing');
  });
});

describe('judgeGame', () => {
  const line = [180, 181, 182, 183, 50, 51, 52, 53];
  const mk = (evalsArr, bestArr, opts = {}) => ({
    line: opts.line || line,
    evals: new Map(evalsArr),
    bestEvals: new Map(bestArr),
    winner: opts.winner || 0,
    t,
  });

  it('allows-win', () => {
    const flags = judgeGame(mk([[4, {best: 99, score: 0}], [5, {best: 1, score: 11990}]], [[4, {score: -200}]]));
    expect(flags).toEqual([
      {ply: 4, mover: 1, played: 50, best: 99, from: 'even', to: 'losing', kind: 'allows-win', forcedBy: 2},
    ]);
  });

  it('allows-win after forced reply (best unknown)', () => {
    const flags = judgeGame(mk([[4, {best: 99, score: 0}], [5, {best: 1, score: 11990}]], [[4, {score: 0}]]));
    expect(flags).toHaveLength(1);
    expect(flags[0].kind).toBe('allows-win');
    expect(flags[0].from).toBe('unknown');
  });

  it('never flags the best move', () => {
    const l = [...line];
    l[4] = 99;
    const flags = judgeGame(mk([[4, {best: 99, score: 0}], [5, {best: 1, score: 11990}]], [[4, {score: -200}]], {line: l}));
    expect(flags).toEqual([]);
  });

  it('zero is unknown, not flagged', () => {
    const flags = judgeGame(mk([[4, {best: 99, score: 0}], [5, {best: 1, score: 0}]], [[4, {score: -9000}]]));
    expect(flags).toEqual([]);
  });

  it('worse', () => {
    const flags = judgeGame(mk([[4, {best: 99, score: 0}], [5, {best: 1, score: 6000}]], [[4, {score: -500}]]));
    expect(flags).toEqual([
      {ply: 4, mover: 1, played: 50, best: 99, from: 'even', to: 'losing', kind: 'worse', forcedBy: null},
    ]);
  });

  it('not worse when both even', () => {
    const flags = judgeGame(mk([[4, {best: 99, score: 0}], [5, {best: 1, score: 4000}]], [[4, {score: -500}]]));
    expect(flags).toEqual([]);
  });

  it('missed-win', () => {
    const flags = judgeGame(mk([[4, {best: 99, score: 0}], [5, {best: 1, score: -300}]], [[4, {score: -11996}]]));
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({ply: 4, mover: 1, from: 'winning', to: 'even', kind: 'missed-win', forcedBy: 1});
  });

  it('final-move win is not flagged and does not throw', () => {
    const l = [180, 181, 182, 183, 50, 51, 52, 53, 54];
    // ply 8 is last, mover = 1, winner = 1
    const flags = judgeGame(mk([[8, {best: 99, score: 200}]], [[8, {score: -200}]], {line: l, winner: 1}));
    expect(flags).toEqual([]);
  });

  it('final move that loses the game (self-poof) is flagged', () => {
    const l = [180, 181, 182, 183, 50, 51, 52, 53, 54];
    const flags = judgeGame(mk([[8, {best: 99, score: 200}]], [[8, {score: -200}]], {line: l, winner: 2}));
    expect(flags).toEqual([
      {ply: 8, mover: 1, played: 54, best: 99, from: 'even', to: 'losing', kind: 'loses', forcedBy: null},
    ]);
  });

  it('final losing move is not flagged when the best move was lost too', () => {
    const l = [180, 181, 182, 183, 50, 51, 52, 53, 54];
    const flags = judgeGame(mk([[8, {best: 99, score: -11990}]], [[8, {score: 11990}]], {line: l, winner: 2}));
    expect(flags).toEqual([]);
  });

  it('skips plies with a missing eval', () => {
    expect(() => judgeGame(mk([[4, {best: 99, score: 0}]], [[4, {score: -200}]]))).not.toThrow();
    expect(judgeGame(mk([[4, {best: 99, score: 0}]], [[4, {score: -200}]]))).toEqual([]);
    expect(judgeGame(mk([[5, {best: 1, score: 11990}]], []))).toEqual([]);
    expect(judgeGame(mk([[4, {best: 99, score: 0}], [5, {best: 1, score: 11990}]], []))).toEqual([]);
  });

  it('never flags plies 0-2', () => {
    const flags = judgeGame(mk(
      [[0, {best: 99, score: 0}], [1, {best: 99, score: 11990}], [2, {best: 99, score: 11990}], [3, {best: 99, score: 11990}]],
      [[0, {score: -200}], [1, {score: -200}], [2, {score: -200}]],
    ));
    expect(flags.filter(f => f.ply < 3)).toEqual([]);
  });

  it('uses THRESHOLDS default when t is omitted: a heuristic-only drop is not flagged', () => {
    const args = mk([[4, {best: 99, score: 0}], [5, {best: 1, score: 10000}]], [[4, {score: -5000}]]);
    delete args.t;
    expect(judgeGame(args)).toEqual([]);
  });
});
