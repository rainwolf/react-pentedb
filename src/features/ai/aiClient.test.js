// aiClient is the ONLY seam between UI code and the WASM engine. The Worker is mocked
// here (jsdom has no real Worker / wasm); the real-engine contract is covered by the
// node smoke runner (scripts/ai-smoke.mjs, `npm run test:engine`).
import { describe, it, expect, beforeEach } from 'vitest';
import { getAiCapability, createAiClient } from './aiClient';

// Minimal Worker double: records posted messages, lets a test push a reply back through
// onmessage, and records terminate() so cancel()/respawn is observable.
class FakeWorker {
  constructor() {
    this.posted = [];
    this.terminated = false;
    this.onmessage = null;
    this.onerror = null;
    FakeWorker.instances.push(this);
  }
  postMessage(m) {
    this.posted.push(m);
  }
  terminate() {
    this.terminated = true;
  }
  // Test helper: simulate the worker replying.
  _reply(data) {
    if (this.onmessage) this.onmessage({ data });
  }
}
FakeWorker.instances = [];

const factory = () => new FakeWorker();

beforeEach(() => {
  FakeWorker.instances = [];
});

describe('getAiCapability', () => {
  // Every supported id -> its odd engine base.
  const supported = [
    [1, 1], [2, 1], [3, 3], [4, 3],
    [11, 11], [12, 11], [13, 13], [14, 13],
    [15, 15], [16, 15], [25, 25], [26, 25],
  ];
  it.each(supported)('game %i -> supported, engineGame %i', (game, engineGame) => {
    expect(getAiCapability(game)).toEqual({ supported: true, engineGame });
  });

  it('marks the 2->1 quirk explicitly (Speed-Pente base is 1, not 2)', () => {
    expect(getAiCapability(2)).toEqual({ supported: true, engineGame: 1 });
  });

  it.each([0, 5, 7, 9, 17, 19, 21, 23, 100, -1])(
    'game %i -> unsupported',
    (game) => {
      expect(getAiCapability(game).supported).toBe(false);
    },
  );
});

describe('requestMove', () => {
  it('rejects when the worker cannot be constructed, and the next request tries again', async () => {
    let broken = true;
    const client = createAiClient(() => {
      if (broken) throw new Error('cannot construct');
      return factory();
    });
    const request = { game: 1, level: 1, openingBook: 0, moves: [180] };
    let p;
    expect(() => { p = client.requestMove(request); }).not.toThrow();
    await expect(p).rejects.toThrow('cannot construct');

    broken = false;
    p = client.requestMove(request);
    const [w] = FakeWorker.instances;
    w._reply({ type: 'result', id: w.posted[0].id, move: 200 });
    await expect(p).resolves.toEqual({ moves: [200] });
  });

  it('lazily creates a single worker and posts the exact message shape', () => {
    const client = createAiClient(factory);
    client.requestMove({ game: 1, level: 3, openingBook: 1, moves: [180] }).catch(() => {});
    expect(FakeWorker.instances.length).toBe(1);
    const [w] = FakeWorker.instances;
    expect(w.posted.length).toBe(1);
    const msg = w.posted[0];
    expect(msg).toMatchObject({
      type: 'move',
      game: 1,
      level: 3,
      openingBook: 1,
      moves: [180],
    });
    expect(typeof msg.id).toBe('number');
    // The main thread computes the asset base and hands it to the worker.
    expect(typeof msg.aiBase).toBe('string');
    expect(msg.aiBase.endsWith('/ai/')).toBe(true);
  });

  it('forwards the opening book switched off', () => {
    const client = createAiClient(factory);
    client.requestMove({ game: 1, level: 1, openingBook: 0, moves: [180] }).catch(() => {});
    expect(FakeWorker.instances[0].posted[0].openingBook).toBe(0);
  });

  it('resolves a single move for non-Connect6 variants', async () => {
    const client = createAiClient(factory);
    const p = client.requestMove({ game: 1, level: 1, openingBook: 1, moves: [180] });
    const w = FakeWorker.instances[0];
    w._reply({ type: 'result', id: w.posted[0].id, move: 200 });
    await expect(p).resolves.toEqual({ moves: [200] });
  });

  it('unpacks a Connect6 two-stone reply (m1*362 + m2)', async () => {
    const client = createAiClient(factory);
    const p = client.requestMove({ game: 13, level: 1, openingBook: 1, moves: [180] });
    const w = FakeWorker.instances[0];
    const m1 = 200;
    const m2 = 201;
    w._reply({ type: 'result', id: w.posted[0].id, move: m1 * 362 + m2 });
    await expect(p).resolves.toEqual({ moves: [200, 201] });
  });

  it('unpacks a Connect6 single-stone sentinel (m2 === 361 -> one move)', async () => {
    const client = createAiClient(factory);
    const p = client.requestMove({ game: 14, level: 1, openingBook: 1, moves: [180] });
    const w = FakeWorker.instances[0];
    const m1 = 180;
    w._reply({ type: 'result', id: w.posted[0].id, move: m1 * 362 + 361 });
    await expect(p).resolves.toEqual({ moves: [180] });
  });

  it('rejects when the worker reports an error', async () => {
    const client = createAiClient(factory);
    const p = client.requestMove({ game: 1, level: 1, openingBook: 1, moves: [180] });
    const w = FakeWorker.instances[0];
    w._reply({ type: 'error', id: w.posted[0].id, message: 'boom' });
    await expect(p).rejects.toThrow(/boom/);
  });

  it('routes concurrent replies to the right promise by id', async () => {
    const client = createAiClient(factory);
    const p1 = client.requestMove({ game: 1, level: 1, openingBook: 1, moves: [180] });
    const p2 = client.requestMove({ game: 1, level: 1, openingBook: 1, moves: [180, 200] });
    const w = FakeWorker.instances[0];
    const [m1, m2] = w.posted;
    // reply out of order
    w._reply({ type: 'result', id: m2.id, move: 55 });
    w._reply({ type: 'result', id: m1.id, move: 44 });
    await expect(p1).resolves.toEqual({ moves: [44] });
    await expect(p2).resolves.toEqual({ moves: [55] });
  });
});

describe('engine game id', () => {
  // The engine reads a literal 2 as Keryo-Pente, so Speed Pente must reach it as 1.
  const engineIds = [
    [1, 1], [2, 1], [3, 3], [4, 3],
    [11, 11], [12, 11], [13, 13], [14, 13],
    [15, 15], [16, 15], [25, 25], [26, 25],
  ];
  it.each(engineIds)('game %i is searched as %i by both request types', (game, engineId) => {
    const client = createAiClient(factory);
    client.requestMove({ game, level: 1, openingBook: 1, moves: [180] }).catch(() => {});
    client.requestEval({ game, level: 1, moves: [180] }).catch(() => {});
    expect(FakeWorker.instances[0].posted.map((m) => [m.type, m.game])).toEqual([
      ['move', engineId],
      ['eval', engineId],
    ]);
  });
});

describe('cancel', () => {
  it('terminates the running worker and immediately respawns a fresh one', () => {
    const client = createAiClient(factory);
    client.requestMove({ game: 1, level: 1, openingBook: 1, moves: [180] }).catch(() => {});
    expect(FakeWorker.instances.length).toBe(1);
    const first = FakeWorker.instances[0];

    client.cancel();
    expect(first.terminated).toBe(true);
    // respawned eagerly so the next request starts from a clean engine
    expect(FakeWorker.instances.length).toBe(2);

    client.requestMove({ game: 1, level: 1, openingBook: 1, moves: [180] }).catch(() => {});
    // the new request went to the fresh worker, not the terminated one
    expect(FakeWorker.instances[1].posted.length).toBe(1);
    expect(first.posted.length).toBe(1);
  });

  it('rejects any in-flight request with a typed error (err.cancelled === true)', async () => {
    const client = createAiClient(factory);
    const p = client.requestMove({ game: 1, level: 1, openingBook: 1, moves: [180] });
    client.cancel();
    await expect(p).rejects.toMatchObject({ cancelled: true });
  });
});

describe('crash recovery', () => {
  it('worker onerror rejects in-flight (workerCrashed) and the next request gets a FRESH worker', async () => {
    const client = createAiClient(factory);
    const p = client.requestMove({ game: 1, level: 1, openingBook: 1, moves: [180] });
    const first = FakeWorker.instances[0];

    // Worker-level crash (uncaught error / failed load).
    first.onerror(new Error('worker boom'));
    await expect(p).rejects.toMatchObject({ workerCrashed: true });

    // A reused dead worker would hang forever — the next request must spawn a new one.
    const p2 = client.requestMove({ game: 1, level: 1, openingBook: 1, moves: [180] });
    expect(FakeWorker.instances.length).toBe(2);
    const second = FakeWorker.instances[1];
    expect(second).not.toBe(first);
    second._reply({ type: 'result', id: second.posted[0].id, move: 200 });
    await expect(p2).resolves.toEqual({ moves: [200] });
  });

  it('a fatal engine error tears down the worker so the next request re-inits a fresh engine', async () => {
    const client = createAiClient(factory);
    const p = client.requestMove({ game: 1, level: 1, openingBook: 1, moves: [180] });
    const first = FakeWorker.instances[0];

    first._reply({ type: 'error', id: first.posted[0].id, message: 'abort(OOM)' });
    await expect(p).rejects.toThrow(/abort/);
    expect(first.terminated).toBe(true); // torn down — a post-abort Module can't recover in place

    const p2 = client.requestMove({ game: 1, level: 1, openingBook: 1, moves: [180] });
    expect(FakeWorker.instances.length).toBe(2);
    const second = FakeWorker.instances[1];
    second._reply({ type: 'result', id: second.posted[0].id, move: 199 });
    await expect(p2).resolves.toEqual({ moves: [199] });
  });

  it('onerror rejects every in-flight request, not just one', async () => {
    const client = createAiClient(factory);
    const p1 = client.requestMove({ game: 1, level: 1, openingBook: 1, moves: [180] });
    const p2 = client.requestMove({ game: 1, level: 1, openingBook: 1, moves: [180, 200] });
    FakeWorker.instances[0].onerror(new Error('boom'));
    await expect(p1).rejects.toMatchObject({ workerCrashed: true });
    await expect(p2).rejects.toMatchObject({ workerCrashed: true });
  });
});

describe('requestEval', () => {
  it('posts an eval message with the engine base game and the book off', () => {
    const client = createAiClient(factory);
    client.requestEval({ game: 2, level: 4, moves: [180, 181, 162] }).catch(() => {});
    const [w] = FakeWorker.instances;
    expect(w.posted[0]).toMatchObject({
      type: 'eval',
      game: 1,
      openingBook: 0,
      level: 4,
      moves: [180, 181, 162],
    });
  });

  it('resolves { moves, score } from an evalResult reply', async () => {
    const client = createAiClient(factory);
    const p = client.requestEval({ game: 1, level: 4, moves: [180] });
    const [w] = FakeWorker.instances;
    w._reply({ type: 'evalResult', id: w.posted[0].id, move: 200, score: -350 });
    await expect(p).resolves.toEqual({ moves: [200], score: -350 });
  });

  it('decodes a packed Connect6 move', async () => {
    const client = createAiClient(factory);
    const p = client.requestEval({ game: 13, level: 4, moves: [180] });
    const [w] = FakeWorker.instances;
    w._reply({ type: 'evalResult', id: w.posted[0].id, move: 5 * 362 + 7, score: 12 });
    await expect(p).resolves.toEqual({ moves: [5, 7], score: 12 });
  });

  it('cancel() rejects a pending requestEval with err.cancelled', async () => {
    const client = createAiClient(factory);
    const p = client.requestEval({ game: 1, level: 4, moves: [180] });
    client.cancel();
    await expect(p).rejects.toMatchObject({ cancelled: true });
  });

  it('dispose() terminates the worker without respawning and rejects pending', async () => {
    const client = createAiClient(factory);
    const p = client.requestEval({ game: 1, level: 4, moves: [180] });
    const [w] = FakeWorker.instances;
    client.dispose();
    expect(w.terminated).toBe(true);
    expect(FakeWorker.instances.length).toBe(1);
    await expect(p).rejects.toMatchObject({ cancelled: true });
  });
});
