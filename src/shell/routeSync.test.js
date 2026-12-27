// Route sync, driven without React: a small world holds the real docs reducer, a history stack
// and a server, and feeds every action syncStep returns back into them.
import { describe, test, expect } from 'vitest';
import docsReducer, {
  openTab,
  activateTab,
  closeTab,
  navTo,
  navPrev,
  applyMove,
  applyComment,
  deleteBranch,
  markSaved,
  retargetScratch,
} from '../model/docSlice';
import { lineTo, mainline } from '../model/gameTree';
import { toTab } from '../documents/documentRef';
import { buildTreeFromMoves } from './gameTab';
import { START, canonicalUrl, parseRoute, syncStep } from './routeSync';

const MAX_STEPS = 8;

const archive = (id) => ({ kind: 'archive', id });
const gameTab = (id) =>
  openTab(toTab(archive(id), { header: { gid: id, game: 1 }, moves: [180, 181 + id] }, 1));
const scratch = (game, moves = [], id) => {
  const { tree, path } = buildTreeFromMoves(moves);
  return openTab({ id, kind: 'scratch', title: 'Scratch', game, tree, cursorPath: path });
};

// lateLocation: a navigation reaches the pathname only after a further step ran with the old one,
// as when a store update renders before the router's.
function makeWorld(pathname, { tabs = [], games = [1, 2, 3], lateLocation = false } = {}) {
  let docs = tabs.reduce(docsReducer, docsReducer(undefined, { type: 'init' }));
  let entries = [pathname];
  let index = 0;
  let memory = START;
  let landing = null;
  const log = [];

  const navigate = (path, replace) => {
    log.push(`${replace ? 'REPLACE' : 'PUSH'} ${path}`);
    const land = () => {
      if (!replace) index += 1;
      entries = [...entries.slice(0, index), path];
    };
    if (lateLocation) landing = land;
    else land();
  };

  const perform = (action) => {
    if (action.type === 'navigate') navigate(action.path, action.replace);
    if (action.type === 'open') docs = docsReducer(docs, openTab(action.tab));
    if (action.type === 'activate') {
      docs = docsReducer(docs, activateTab(action.tabId));
      if (action.cursorPath) docs = docsReducer(docs, navTo(action.cursorPath));
    }
    if (action.type === 'load' && games.includes(action.ref.id)) docs = docsReducer(docs, gameTab(action.ref.id));
  };

  const settle = () => {
    for (let steps = 1; ; steps += 1) {
      if (steps > MAX_STEPS) throw new Error(`did not settle: ${log.join(', ')}`);
      const result = syncStep(memory, entries[index], docs);
      memory = result.memory;
      if (result.action) perform(result.action);
      else if (landing) {
        landing();
        landing = null;
      } else return;
    }
  };

  const world = {
    log,
    dispatch(...actions) {
      docs = actions.reduce(docsReducer, docs);
      settle();
    },
    go(delta) {
      index += delta;
      settle();
    },
    visit(path) {
      index += 1;
      entries = [...entries.slice(0, index), path];
      settle();
    },
    get url() {
      return entries[index];
    },
    get entries() {
      return entries;
    },
    get tabs() {
      return docs.tabs;
    },
    get activeId() {
      return docs.activeTabId;
    },
    get active() {
      return docs.tabs.find((t) => t.id === docs.activeTabId);
    },
    get line() {
      return lineTo(world.active.tree, world.active.cursorPath);
    },
    get loading() {
      return memory.loading;
    },
  };
  settle();
  return world;
}

describe('parseRoute', () => {
  test.each([
    ['/', { type: 'root' }],
    ['/g/12', { type: 'document', ref: { kind: 'archive', id: 12 } }],
    ['/w/12', { type: 'document', ref: { kind: 'personal', id: 12 } }],
    ['/a/12', { type: 'document', ref: { kind: 'analysis', id: 12 } }],
    ['/g/12/', { type: 'document', ref: { kind: 'archive', id: 12 } }],
    ['/G/12', { type: 'document', ref: { kind: 'archive', id: 12 } }],
    ['/p/1/180-199', { type: 'position', game: 1, cells: [180, 199] }],
    ['/p/19', { type: 'position', game: 19, cells: [] }],
    ['/p/5', { type: 'position', game: 5, cells: [] }],
    ['/p/1/180-360', { type: 'position', game: 1, cells: [180, 360] }],
    ['/p/19/3-361', { type: 'position', game: 19, cells: [3, 361] }], // a pass
    ['/p/19/3-361-361-3', { type: 'position', game: 19, cells: [3, 361, 361, 3] }], // 3 marked dead
    ['/p/21/40-81', { type: 'position', game: 21, cells: [40, 81] }],
    ['/p/23/84-169', { type: 'position', game: 23, cells: [84, 169] }],
    ['/p/31/112-225', { type: 'position', game: 31, cells: [112, 225] }],
  ])('%s', (pathname, target) => {
    expect(parseRoute(pathname)).toEqual(target);
  });

  test.each(['/g/0', '/g/abc', '/g/1.5', '/w/-1', '/a/', '/p', '/p/999', '/p/999/180', '/p/33/180', '/p/abc', '/p/0/180', '/p/1/abc-199', '/p/1/180-', '/x/1',
    '/p/1/180-362', '/p/1/180-999', '/p/19/362', '/p/21/82', '/p/23/170', '/p/31/112-226',
    '/p/1/180-361', '/p/19/361-361-5'])(
    '%s is invalid',
    (pathname) => {
      expect(parseRoute(pathname)).toEqual({ type: 'invalid' });
    }
  );
});

describe('canonicalUrl and parseRoute agree', () => {
  test.each(['/g/7', '/w/7', '/a/7'])('%s', (path) => {
    const { ref } = parseRoute(path);
    const response = { header: { gid: 7, game: 1 }, moves: [180], name: 'A', game: 1, tree: { v: 1, root: { m: null } } };
    expect(canonicalUrl(toTab(ref, response, 1), { game: 1, moves: [180] })).toBe(path);
  });

  test.each(['/p/1/180-199', '/p/19', '/p/5/180', '/p/19/3'])('%s', (path) => {
    const { game, cells } = parseRoute(path);
    expect(canonicalUrl({ kind: 'scratch' }, { game, moves: cells })).toBe(path);
  });
});

describe.each([
  ['the location follows at once', false],
  ['a step runs before the location follows', true],
])('syncStep, %s', (_, lateLocation) => {
  const world = (pathname, options) => makeWorld(pathname, { lateLocation, ...options });

  describe('a URL that leads', () => {
    test("'/' opens one default scratch tab", () => {
      const w = world('/');
      expect(w.tabs).toHaveLength(1);
      expect(w.active).toMatchObject({ kind: 'scratch', game: 1 });
      expect(w.log).toEqual([]);
    });

    test("'/' activates the most recent tab at '/', keeping the active one if it is there", () => {
      const tabs = [scratch(1, [], 'x'), scratch(1, [], 'y'), gameTab(1)];
      expect(world('/', { tabs }).activeId).toBe('y');
      expect(world('/', { tabs: [...tabs, activateTab('x')] }).activeId).toBe('x');
    });

    test("'/' opens a scratch tab when no open tab is at '/'", () => {
      const w = world('/', { tabs: [gameTab(1), scratch(1, [180, 199], 'x')] });
      expect(w.tabs).toHaveLength(3);
      expect(w.line).toEqual([180]);
      expect(w.log).toEqual([]);
    });

    test('a document loads, then activates its tab when visited again', () => {
      const w = world('/g/1');
      w.visit('/g/2');
      w.visit('/g/1');
      expect(w.tabs.map((t) => t.id)).toEqual(['g:1', 'g:2']);
      expect(w.activeId).toBe('g:1');
      expect(w.log).toEqual([]);
    });

    test("an invalid URL is replaced with '/', which then resolves", () => {
      const w = world('/g/1');
      w.visit('/p/1/abc');
      expect(w.log).toEqual(['REPLACE /']);
      expect(w.entries).toEqual(['/g/1', '/']);
      expect(w.active).toMatchObject({ kind: 'scratch', game: 1 });
    });

    test('a non-canonical URL is corrected by replace', () => {
      expect(world('/g/1/').log).toEqual(['REPLACE /g/1']);
      expect(world('/g/1/', { tabs: [gameTab(1)] }).log).toEqual(['REPLACE /g/1']);
      expect(world('/g/1/', { tabs: [gameTab(1), gameTab(2)] }).log).toEqual(['REPLACE /g/1']);
      expect(world('/p/1/180').log).toEqual(['REPLACE /']);
    });
  });

  describe('a position URL', () => {
    test('opens a scratch tab with that line', () => {
      const w = world('/p/1/180-199');
      expect(w.tabs).toHaveLength(1);
      expect(w.active.kind).toBe('scratch');
      expect(w.line).toEqual([180, 199]);
      expect(w.log).toEqual([]);
    });

    test('prefers an exact current line over a tree that contains it, even in the active tab', () => {
      const tabs = [scratch(1, [180, 199], 'exact'), scratch(1, [180, 199, 200], 'longer')];
      const w = world('/p/1/180-199', { tabs });
      expect(w.activeId).toBe('exact');
      expect(w.tabs.find((t) => t.id === 'longer').cursorPath).toEqual([0, 0, 0]);
    });

    test('among exact lines prefers the active tab, then the most recently opened', () => {
      const tabs = [scratch(1, [180, 199], 'x'), scratch(1, [180, 199], 'y'), scratch(1, [180], 'z')];
      expect(world('/p/1/180-199', { tabs }).activeId).toBe('y');
      expect(world('/p/1/180-199', { tabs: [...tabs, activateTab('x')] }).activeId).toBe('x');
    });

    test('moves the cursor of a tree that contains the line, also in a variation', () => {
      const variation = [scratch(1, [180, 199, 200], 'x'), navTo([0]), applyMove(210)];
      const w = world('/p/1/180-199', { tabs: [...variation, gameTab(1)] });
      expect(w.activeId).toBe('x');
      expect(w.line).toEqual([180, 199]);
      w.visit('/p/1/180-210');
      expect(w.activeId).toBe('x');
      expect(w.line).toEqual([180, 210]);
      expect(w.tabs).toHaveLength(2);
      expect(w.log).toEqual([]);
    });

    test('is never answered by a document tab or by another variant', () => {
      const w = world('/p/1/180-182', { tabs: [gameTab(1), scratch(3, [180, 182], 'keryo')] });
      expect(w.tabs).toHaveLength(3);
      expect(w.active).toMatchObject({ kind: 'scratch', game: 1 });
    });

    test('/p/19 reuses an empty Go tab', () => {
      const w = world('/p/19', { tabs: [scratch(19, [], 'go'), gameTab(1)] });
      expect(w.tabs).toHaveLength(2);
      expect(w.activeId).toBe('go');
    });

    test.each([
      ['/p/19', 19, [3, 4]],
      ['/p/5', 5, [180, 199]],
    ])('%s opens a new tab rather than rewind a tab that has moves', (path, game, moves) => {
      const w = world(path, { tabs: [scratch(game, moves, 'played')] });
      expect(w.tabs).toHaveLength(2);
      expect(w.tabs[0].cursorPath).toEqual([0, 0]);
      expect(w.activeId).not.toBe('played');
      expect(mainline(w.active.tree)).toEqual(moves.slice(0, w.line.length));
      expect(w.line).toEqual(game === 5 ? [180] : []);
    });

    test('/p/19 reuses a tab with moves whose cursor is at its start', () => {
      const w = world('/p/19', { tabs: [scratch(19, [3, 4], 'go'), navTo([]), gameTab(1)] });
      expect(w.tabs).toHaveLength(2);
      expect(w.activeId).toBe('go');
      expect(mainline(w.active.tree)).toEqual([3, 4]);
    });

    test('/p/5 opens the fresh board of a forced-centre variant, at its full URL', () => {
      const w = world('/p/5');
      expect(w.line).toEqual([180]);
      expect(w.log).toEqual(['REPLACE /p/5/180']);
      expect(w.tabs).toHaveLength(1);
    });

    test.each(['/p/5', '/p/5/180'])('%s reuses an untouched tab of a forced-centre variant', (path) => {
      const w = world(path, { tabs: [scratch(5, [], 'gomoku'), gameTab(1)] });
      expect(w.tabs).toHaveLength(2);
      expect(w.activeId).toBe('gomoku');
      expect(w.url).toBe('/p/5/180');
    });

    test('opens a tab with its own id when the line was deleted from the tab that had it', () => {
      const w = world('/p/1/180-199');
      w.dispatch(applyMove(200), deleteBranch([0, 0]), gameTab(1));
      w.visit('/p/1/180-199');
      expect(new Set(w.tabs.map((t) => t.id)).size).toBe(3);
      expect(w.line).toEqual([180, 199]);
      expect(w.log).toEqual(['PUSH /g/1']);
    });
  });

  describe('a document that leads', () => {
    test('stepping the cursor replaces, and keeps the tab and its tree', () => {
      const w = world('/p/1/180-199-200');
      w.dispatch(navPrev());
      w.dispatch(navPrev());
      expect(w.log).toEqual(['REPLACE /p/1/180-199', 'REPLACE /']);
      expect(w.tabs).toHaveLength(1);
      expect(mainline(w.active.tree)).toEqual([180, 199, 200]);
    });

    test('changing the active tab pushes', () => {
      const w = world('/g/2', { tabs: [gameTab(1), gameTab(2)] });
      w.dispatch(activateTab('g:1'));
      expect(w.log).toEqual(['PUSH /g/1']);
    });

    test('switching between two tabs at the same path does not navigate', () => {
      const w = world('/', { tabs: [scratch(1, [], 'x'), scratch(1, [], 'y')] });
      w.dispatch(activateTab('x'));
      expect(w.activeId).toBe('x');
      expect(w.log).toEqual([]);
    });

    test('the first save re-keys the tab: /p/... becomes /a/<aid> by replace', () => {
      const w = world('/p/1/180-199');
      w.dispatch(markSaved({ tab: w.active, aid: 9, name: 'Mine' }));
      expect(w.activeId).toBe('a:9');
      expect(w.entries).toEqual(['/a/9']);
      expect(w.log).toEqual(['REPLACE /a/9']);
    });

    test('picking another variant on an untouched tab pushes', () => {
      const w = world('/p/19');
      w.dispatch(retargetScratch({ id: w.activeId, game: 5 }));
      expect(w.log).toEqual(['PUSH /p/5/180']);
    });

    test('closing the active tab pushes the URL of the tab that takes over', () => {
      const w = world('/g/2', { tabs: [gameTab(1), gameTab(2)] });
      w.dispatch(closeTab('g:2'));
      expect(w.log).toEqual(['PUSH /g/1']);
    });

    test.each(['/', '/g/1', '/p/1/180-199'])('closing the last tab at %s leaves it empty and the URL alone', (path) => {
      const w = world(path);
      w.dispatch(closeTab(w.activeId));
      expect(w.tabs).toHaveLength(0);
      expect(w.url).toBe(path);
      expect(w.log).toEqual([]);
      expect(w.loading).toBeNull();

      w.dispatch(gameTab(3));
      expect(w.log).toEqual(['PUSH /g/3']);
    });
  });

  describe('history', () => {
    test("(a) '/' -> open a game -> Back returns to '/' and its tab; Forward to the game", () => {
      const w = world('/');
      const root = w.activeId;
      w.dispatch(gameTab(1));
      w.go(-1);
      expect(w.activeId).toBe(root);
      expect(w.url).toBe('/');
      w.go(1);
      expect(w.activeId).toBe('g:1');
      expect(w.entries).toEqual(['/', '/g/1']);
      expect(w.log).toEqual(['PUSH /g/1']);
      expect(w.tabs).toHaveLength(2);
    });

    test('(b) play on the scratch tab -> open a game -> Back returns to that tab; Forward to the game', () => {
      const w = world('/');
      const root = w.activeId;
      w.dispatch(applyMove(199));
      w.dispatch(gameTab(1));
      w.go(-1);
      expect(w.activeId).toBe(root);
      expect(w.url).toBe('/p/1/180-199');
      w.go(1);
      expect(w.activeId).toBe('g:1');
      expect(w.tabs).toHaveLength(2);
      expect(w.log).toEqual(['REPLACE /p/1/180-199', 'PUSH /g/1']);
    });

    test('Back and Forward through two positions of one tab move its cursor', () => {
      const w = world('/p/1/180-199');
      const id = w.activeId;
      w.dispatch(gameTab(1));
      w.dispatch(activateTab(id));
      w.dispatch(applyMove(200));
      w.go(-2);
      expect(w.line).toEqual([180, 199]);
      w.go(2);
      expect(w.line).toEqual([180, 199, 200]);
      expect(w.activeId).toBe(id);
      expect(w.tabs).toHaveLength(2);
    });

    test('Back to a closed document loads it again', () => {
      const w = world('/g/1');
      w.dispatch(gameTab(2));
      w.dispatch(closeTab('g:1'));
      w.go(-1);
      expect(w.activeId).toBe('g:1');
      expect(w.entries).toEqual(['/g/1', '/g/2']);
    });
  });

  describe('a document that is loading or failed to load', () => {
    const atMissingGame = () => {
      const w = world('/g/1', { tabs: [gameTab(3)] });
      w.visit('/g/404');
      return w;
    };

    test('keeps its URL while the active document stays the same', () => {
      const w = atMissingGame();
      expect(w.loading).toEqual(archive(404));
      w.dispatch(applyComment('still here'), closeTab('g:3'));
      expect(w.url).toBe('/g/404');
      expect(w.loading).toEqual(archive(404));
      expect(w.log).toEqual([]);
    });

    test('a tab click takes the URL back; Back asks for the document again', () => {
      const w = atMissingGame();
      w.dispatch(activateTab('g:3'));
      expect(w.log).toEqual(['PUSH /g/3']);
      expect(w.loading).toBeNull();
      w.go(-1);
      expect(w.url).toBe('/g/404');
      expect(w.loading).toEqual(archive(404));
      expect(w.log).toEqual(['PUSH /g/3']);
    });

    test('the first save of the active tab keeps it, and the document still opens', () => {
      const w = world('/p/1/180-199');
      w.visit('/g/404');
      w.dispatch(markSaved({ tab: w.active, aid: 9 }));
      expect(w.activeId).toBe('a:9');
      expect(w.url).toBe('/g/404');
      expect(w.loading).toEqual(archive(404));
      w.dispatch(gameTab(404));
      expect(w.entries).toEqual(['/p/1/180-199', '/g/404']);
      expect(w.log).toEqual([]);

      w.dispatch(activateTab('a:9'));
      expect(w.log).toEqual(['PUSH /a/9']);
    });

    test('stepping the cursor of the still active scratch tab replaces it', () => {
      const w = world('/p/1/180-199');
      w.visit('/g/404');
      w.dispatch(applyMove(200));
      expect(w.log).toEqual(['REPLACE /p/1/180-199-200']);
      expect(w.loading).toBeNull();
    });

    test('its tab arriving later settles without a navigation', () => {
      const w = atMissingGame();
      w.dispatch(gameTab(404));
      expect(w.url).toBe('/g/404');
      expect(w.loading).toBeNull();
      expect(w.log).toEqual([]);
    });
  });
});

describe('syncStep between a write and its location', () => {
  test('a second document change waits, then follows', () => {
    let docs = [gameTab(1), gameTab(2), gameTab(3)].reduce(docsReducer, undefined);
    let { memory, action } = syncStep(START, '/g/3', docs);
    expect(action).toBeNull();

    docs = docsReducer(docs, activateTab('g:1'));
    ({ memory, action } = syncStep(memory, '/g/3', docs));
    expect(action).toEqual({ type: 'navigate', path: '/g/1', replace: false });

    docs = docsReducer(docs, activateTab('g:2'));
    ({ memory, action } = syncStep(memory, '/g/3', docs));
    expect(action).toBeNull();
    ({ memory, action } = syncStep(memory, '/g/1', docs));
    expect(action).toEqual({ type: 'navigate', path: '/g/2', replace: false });
    ({ memory, action } = syncStep(memory, '/g/2', docs));
    expect(action).toBeNull();
  });
});
