import { describe, it, expect, beforeEach, vi } from 'vitest';
import { poolSize, createAnalysisPool, runGame } from './analysisRunner';

// Worker double. With a `respond` function it auto-replies (async) to eval messages;
// without one it holds requests so a test can dispose mid-run.
class FakeWorker {
  constructor(respond) {
    this.posted = [];
    this.terminated = false;
    this.onmessage = null;
    this.onerror = null;
    this.respond = respond;
    FakeWorker.instances.push(this);
  }
  postMessage(m) {
    this.posted.push(m);
    if (!this.respond) return;
    const r = this.respond(m);
    Promise.resolve().then(() => {
      if (!this.terminated && this.onmessage) {
        this.onmessage({ data: { type: 'evalResult', id: m.id, move: r.move, score: r.score } });
      }
    });
  }
  terminate() {
    this.terminated = true;
  }
}
FakeWorker.instances = [];

beforeEach(() => {
  FakeWorker.instances = [];
});

describe('poolSize', () => {
  it('clamps to [1, 4] and leaves one core free', () => {
    expect(poolSize(8)).toBe(4);
    expect(poolSize(1)).toBe(1);
    expect(poolSize(undefined)).toBe(1);
    expect(poolSize(3)).toBe(2);
  });
});

describe('runGame', () => {
  const line = [180, 181, 182, 183, 184, 185];

  it('searches prefixes 3..toPly plus one best-move search for the deviating prefix', async () => {
    const respond = (m) => {
      const k = m.moves.length;
      // prefix 4 deviates (best 99); everything else agrees with the played move
      return { move: k === 4 ? 99 : line[k], score: k * 10 };
    };
    const pool = createAnalysisPool(2, () => new FakeWorker(respond));
    const progress = [];
    const res = await runGame({
      pool, game: 1, level: 3, line, toPly: 5, onProgress: (d, t) => progress.push([d, t]),
    });
    const sent = FakeWorker.instances.flatMap((w) => w.posted.map((p) => p.moves));
    expect(sent).toHaveLength(4);
    expect(sent).toContainEqual(line.slice(0, 3));
    expect(sent).toContainEqual(line.slice(0, 4));
    expect(sent).toContainEqual(line.slice(0, 5));
    expect(sent).toContainEqual([...line.slice(0, 4), 99]);
    expect([...res.evals.keys()].sort()).toEqual([3, 4, 5]);
    expect(res.evals.get(4)).toEqual({ best: 99, score: 40 });
    expect([...res.bestEvals.keys()]).toEqual([4]);
    expect(res.bestEvals.get(4)).toEqual({ score: 50 });
    expect(progress[progress.length - 1]).toEqual([4, 4]);
    pool.dispose();
  });

  it('cancel-stops-all: dispose mid-run terminates workers, spawns none, rejects cancelled, no more progress', async () => {
    const pool = createAnalysisPool(2, () => new FakeWorker(null));
    const onProgress = vi.fn();
    const run = runGame({ pool, game: 1, level: 3, line, toPly: 5, onProgress });
    const caught = run.catch((e) => e);
    await Promise.resolve();
    const before = FakeWorker.instances.length;
    expect(before).toBeGreaterThan(0);
    pool.dispose();
    const err = await caught;
    expect(err.cancelled).toBe(true);
    expect(FakeWorker.instances.every((w) => w.terminated)).toBe(true);
    await new Promise((r) => setTimeout(r, 5));
    expect(FakeWorker.instances.length).toBe(before);
    expect(onProgress).not.toHaveBeenCalled();
  });
});
