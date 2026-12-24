import { describe, test, expect } from 'vitest';
import { explainFlag } from '../explain';

// Black (2) has an open three on row 2 (cols 5-7, cells 43-45); White's stones are scattered
// so White has no threats. Ply 6 is White's move.
const PREFIX = [180, 43, 330, 44, 250, 45];
const flag = (over = {}) => ({
  ply: 6, mover: 1, played: 100, best: 42, from: 0, to: 0, kind: 'worse', forcedBy: null, ...over,
});

describe('explainFlag', () => {
  test('names an ignored opponent open three', () => {
    const r = explainFlag({ game: 1, line: [...PREFIX, 100], flag: flag() });
    expect(r.lines[0]).toMatch(/^Leaves Black's open three at /);
    expect(r.threatKinds).toContain('trias');
  });

  test('no threat lines for non-Pente variants; forcedBy falls back', () => {
    const r = explainFlag({ game: 3, line: [...PREFIX, 100], flag: flag() });
    expect(r.lines).toEqual([]);
    expect(r.threatKinds).toEqual([]);
    const f = explainFlag({ game: 3, line: [...PREFIX, 100], flag: flag({ forcedBy: 2 }) });
    expect(f.lines).toEqual(['Black can force a win from here.']);
  });

  test('a game-losing final move says who wins', () => {
    const f = explainFlag({ game: 11, line: [...PREFIX, 100], flag: flag({ kind: 'loses' }) });
    expect(f.lines).toEqual(['Black wins the game after this move.']);
  });

  test('forcedBy fallback when Pente yields no threat lines', () => {
    const r = explainFlag({ game: 1, line: [...PREFIX, 100], flag: flag({ played: 100, best: 100, forcedBy: 1 }) });
    expect(r.lines).toEqual(['White can force a win from here.']);
  });

  test('mover-side lines name the colour and add no threatKinds; opponent lines still do', () => {
    const line = [...PREFIX, 100, 120];
    const r = explainFlag({ game: 1, line, flag: flag({ ply: 7, mover: 2, played: 120, best: 46 }) });
    expect(r.lines.some((l) => /^Misses Black's /.test(l))).toBe(true);
    expect(r.lines.join(' ')).not.toMatch(/your/);
    const o = explainFlag({ game: 1, line: [...PREFIX, 100], flag: flag() });
    expect(o.threatKinds).toContain('trias');
  });

  test('reports a missed own open four and caps at 2 lines', () => {
    const line = [...PREFIX, 100, 120];
    const r = explainFlag({ game: 1, line, flag: flag({ ply: 7, mover: 2, played: 120, best: 46 }) });
    expect(r.lines[0]).toMatch(/^Misses Black's open four at /);
    expect(r.threatKinds).not.toContain('fours'); // mover-side lines contribute no drawn kinds
    expect(explainFlag({ game: 1, line: [...PREFIX, 100], flag: flag() }).lines.length).toBeLessThanOrEqual(2);
  });
});
