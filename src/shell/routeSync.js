// Keeps the URL and the active document pointing at the same thing. Pure: useRouteSync feeds it the
// location and the docs state and performs what it returns.
//
// The one rule: whichever side changed since the last step leads. A pathname that changed without
// us writing it leads, and is resolved to a tab; otherwise a changed active document leads, and the
// URL follows it. When neither changed nothing happens, which is what keeps the URL of a document
// that is still loading, that failed to load, or whose last tab was closed.
import { lineTo } from '../model/gameTree';
import { forcedOpening, gridSizeForGame, variantKey } from '../board/boardGeometry';
import { documentRefOfTab, documentTabId } from '../documents/documentRef';
import { buildTreeFromMoves } from './gameTab';

// No prefs feature yet: '/' is always a fresh Pente board.
export const DEFAULT_GAME = 1;

// Game ids the workbench knows (pente family 1..32 incl. speed variants, renju 81/82).
function isKnownGame(id) {
  return (id >= 1 && id <= 32) || id === 81 || id === 82;
}

function sameLine(a, b) {
  return a.length === b.length && a.every((cell, i) => cell === b[i]);
}

// --- Route grammar --------------------------------------------------------------------------

const SEGMENT_OF_KIND = { archive: 'g', personal: 'w', analysis: 'a' };
const KIND_OF_SEGMENT = { g: 'archive', w: 'personal', a: 'analysis' };
const INVALID = { type: 'invalid' };

// A cell of the game's board, or a pass (gridSize squared) in the variants that have one: elsewhere
// the board cannot draw it.
export function isPlayable(game, cell) {
  const pass = gridSizeForGame(game) ** 2;
  return cell < pass || (cell === pass && ['go', 'renju'].includes(variantKey(game)));
}

function parsePosition(gameSegment, movesSegment) {
  const game = Number(gameSegment);
  if (!Number.isInteger(game) || !isKnownGame(game)) return INVALID;
  if (!movesSegment) return { type: 'position', game, cells: [] };
  const cells = movesSegment.split('-');
  const valid = cells.every((cell) => /^\d+$/.test(cell) && isPlayable(game, Number(cell)));
  return valid ? { type: 'position', game, cells: cells.map(Number) } : INVALID;
}

// pathname -> {type: 'root'} | {type: 'document', ref} | {type: 'position', game, cells} |
// {type: 'invalid'}. As tolerant as the router: any case, trailing slashes allowed.
export function parseRoute(pathname) {
  const path = pathname.toLowerCase().replace(/\/+$/, '');
  if (path === '') return { type: 'root' };
  const doc = /^\/([gwa])\/(\d+)$/.exec(path);
  if (doc) {
    const id = Number(doc[2]);
    return id > 0 ? { type: 'document', ref: { kind: KIND_OF_SEGMENT[doc[1]], id } } : INVALID;
  }
  const position = /^\/p\/([^/]+)(?:\/([^/]+))?$/.exec(path);
  return position ? parsePosition(position[1], position[2]) : INVALID;
}

// The one path of `tab` at `pos`: documents are addressed by id whatever the cursor, everything
// else by its move line. Only the default game's fresh board is '/'.
export function canonicalUrl(tab, pos) {
  const ref = documentRefOfTab(tab);
  if (ref) return `/${SEGMENT_OF_KIND[ref.kind]}/${ref.id}`;
  const { game, moves } = pos;
  if (game === DEFAULT_GAME && (moves.length === 0 || sameLine(moves, forcedOpening(game)))) return '/';
  return moves.length === 0 ? `/p/${game}` : `/p/${game}/${moves.join('-')}`;
}

const currentLine = (tab) => lineTo(tab.tree, tab.cursorPath);
const pathOfTab = (tab) => canonicalUrl(tab, { game: tab.game, moves: currentLine(tab) });

// --- Resolving a URL that leads -------------------------------------------------------------

// The cursor path of the line `cells` in `tree`, or null if the tree doesn't contain it.
function findLine(tree, cells) {
  const path = [];
  let node = tree.root;
  for (const cell of cells) {
    const i = node.kids.findIndex((kid) => kid.m === cell);
    if (i === -1) return null;
    path.push(i);
    node = node.kids[i];
  }
  return path;
}

// Order of preference when several tabs answer a URL: the active one, then the latest opened.
function byPreference({ tabs, activeTabId }) {
  const latestFirst = [...tabs].reverse();
  return [...latestFirst.filter((t) => t.id === activeTabId), ...latestFirst.filter((t) => t.id !== activeTabId)];
}

// A tab opened for a line can have moved on since, so its id may be taken.
function unusedTabId(tabs, base) {
  let id = base;
  for (let n = 2; tabs.some((t) => t.id === id); n += 1) id = `${base}:${n}`;
  return id;
}

// -> {tab, cursorPath?} for an open tab, or {action} that will bring one.
function resolve(target, docs) {
  if (target.type === 'document') {
    const tab = docs.tabs.find((t) => t.id === documentTabId(target.ref));
    return tab ? { tab } : { action: { type: 'load', ref: target.ref } };
  }
  const candidates = byPreference(docs);
  if (target.type === 'root') {
    const tab = candidates.find((t) => pathOfTab(t) === '/');
    return tab
      ? { tab }
      : { action: { type: 'open', tab: { kind: 'scratch', title: 'New position', game: DEFAULT_GAME } } };
  }

  const { game } = target;
  // /p/:game is that variant's fresh board, forced centre stone included.
  const cells = target.cells.length ? target.cells : forcedOpening(game);
  const scratchTabs = candidates.filter((t) => t.game === game && !documentRefOfTab(t));
  const exact = scratchTabs.find((t) => sameLine(currentLine(t), cells));
  if (exact) return { tab: exact };
  // Every tab contains the fresh board: finding it there would rewind a tab that has moves.
  const containing = target.cells.length > 0 && scratchTabs.find((t) => findLine(t.tree, cells));
  if (containing) return { tab: containing, cursorPath: findLine(containing.tree, cells) };
  const { tree, path } = buildTreeFromMoves(cells);
  return {
    action: {
      type: 'open',
      tab: {
        id: unusedTabId(docs.tabs, `p:${game}:${target.cells.join('-')}`),
        kind: 'scratch',
        title: target.cells.length ? `Position ${game}` : 'New position',
        game,
        tree,
        cursorPath: path,
      },
    },
  };
}

// --- The decision ---------------------------------------------------------------------------

// What a step remembers for the next one.
export const START = {
  pathname: null, // the pathname last seen
  written: null, // the path we navigated to, until the location shows it
  tab: null, // the active tab last seen
  answerId: null, // the tab that will answer the URL: its becoming active is not the user's doing
  loading: null, // the document reference the URL waits for, also after its load failed
};

// The first save gives a tab a new id but keeps its tree.
function isSameTab(before, now) {
  return !!before && (before.id === now.id || before.tree === now.tree);
}

function followTab(memory, tab, replace) {
  const path = pathOfTab(tab);
  if (path === memory.pathname) return { memory, action: null };
  return { memory: { ...memory, written: path }, action: { type: 'navigate', path, replace } };
}

function followUrl(pathname, docs, activeTab) {
  const memory = { ...START, pathname, tab: activeTab };
  const target = parseRoute(pathname);
  // Not recorded as written: '/' has to lead when it arrives.
  if (target.type === 'invalid') return { memory, action: { type: 'navigate', path: '/', replace: true } };

  const { tab, cursorPath, action } = resolve(target, docs);
  if (!tab) {
    if (action.type === 'load') {
      return { memory: { ...memory, answerId: documentTabId(action.ref), loading: action.ref }, action };
    }
    return { memory: { ...memory, answerId: action.tab.id ?? null }, action };
  }
  if (tab === activeTab && !cursorPath) return followTab(memory, tab, true);
  return {
    memory: { ...memory, answerId: tab.id },
    action: { type: 'activate', tabId: tab.id, ...(cursorPath && { cursorPath }) },
  };
}

// (memory, pathname, docs state) -> {memory, action}, where action is null or one of
//   {type: 'activate', tabId, cursorPath?}   {type: 'open', tab}   (an openTab payload)
//   {type: 'load', ref}                      {type: 'navigate', path, replace}
// Running it again on the same input, action performed or not, asks for nothing twice.
export function syncStep(memory, pathname, docs) {
  // A store update can render before the location we wrote does: the old pathname is no news.
  if (memory.written !== null && pathname === memory.pathname) return { memory, action: null };

  const activeTab = docs.tabs.find((t) => t.id === docs.activeTabId) || null;
  if (pathname !== (memory.written ?? memory.pathname)) return followUrl(pathname, docs, activeTab);

  const next = { ...memory, pathname, written: null, tab: activeTab };
  const before = memory.tab;
  const docChanged =
    !!activeTab && (!before || before.id !== activeTab.id || pathOfTab(before) !== pathOfTab(activeTab));
  if (!docChanged) return { memory: next, action: null };
  // A save that finishes while a document loads is not the user turning back to the saved tab.
  if (memory.loading && before && before.id !== activeTab.id && isSameTab(before, activeTab)) {
    return { memory: next, action: null };
  }
  const replace = activeTab.id === memory.answerId || isSameTab(before, activeTab);
  return followTab({ ...next, answerId: null, loading: null }, activeTab, replace);
}
