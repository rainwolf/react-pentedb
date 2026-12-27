// A stored tree can hold a line the board cannot replay. The cursor stops before it: every view
// replays the line to the cursor, and a throw there takes the whole app down.
import { describe, test, expect } from 'vitest';
import reducer, {
  openTab, navTo, navNext, navLast, navPrev, navSiblingUp, navSiblingDown, deleteBranch, restoreTab, selectActivePosition,
} from './docSlice';
import { createTree, addMove, mainline } from './gameTree';
import { buildTreeFromMoves } from '../shell/gameTab';

const GO = 19;
const PASS = 361;
const run = (tab, ...actions) => actions.reduce(reducer, reducer(undefined, openTab({ kind: 'analysis', ...tab })));
const moves = (s) => selectActivePosition({ docs: s }).moves;

// After two passes Go marks dead stones, and 100 is an empty point.
const BAD_GO = [60, 61, PASS, PASS, 100, 101];
const { tree: badGo, path: badGoEnd } = buildTreeFromMoves(BAD_GO);
const go = { game: GO, tree: badGo };

describe('a line the board cannot replay', () => {
  test.each([
    ['going to its end', [navLast()]],
    ['stepping into it', Array(6).fill(navNext())],
    ['picking a move in it', [navTo(badGoEnd)]],
  ])('%s stops at the last playable move', (_how, actions) => {
    expect(moves(run(go, ...actions))).toEqual([60, 61, PASS, PASS]);
  });

  test('a game that opens at its end opens at the last playable move', () => {
    expect(moves(run({ ...go, kind: 'game', cursorPath: badGoEnd }))).toEqual([60, 61, PASS, PASS]);
  });

  test('the first bad move counts, also when an off-board one follows it', () => {
    expect(moves(run({ game: GO, tree: buildTreeFromMoves([...BAD_GO, 999]).tree }, navLast()))).toEqual([60, 61, PASS, PASS]);
  });

  test('an off-board move stops the cursor in any variant', () => {
    expect(moves(run({ game: 1, tree: buildTreeFromMoves([180, 999, 181]).tree }, navLast()))).toEqual([180]);
  });

  test('a forced opening does not put the cursor on an off-board first move', () => {
    let { tree } = addMove(createTree(), [], 999);
    expect(moves(run({ game: 1, tree }, navLast()))).toEqual([]);
    ({ tree } = addMove(tree, [], 180));
    expect(moves(run({ game: 1, tree }))).toEqual([180]);
  });

  test('nothing is removed from the tree, and looking at it is not an edit', () => {
    const [tab] = run(go, navLast()).tabs;
    expect(mainline(tab.tree)).toEqual(BAD_GO);
    expect(tab.dirty).toBe(false);
  });

  test('it can be deleted, and the cursor steps back as usual', () => {
    const s = run(go, navLast(), deleteBranch([0, 0, 0, 0, 0]));
    expect(mainline(s.tabs[0].tree)).toEqual(BAD_GO.slice(0, 4));
    expect(moves(reducer(s, navPrev()))).toEqual([60, 61, PASS]);
  });

  test('stepping between variations passes over it', () => {
    let { tree } = addMove(createTree(), [], 10);
    for (const cell of [999, 30]) ({ tree } = addMove(tree, [], cell));
    const s = run({ game: 27, tree }, navTo([0]), navSiblingDown());
    expect(moves(s)).toEqual([30]);
    expect(moves(reducer(s, navSiblingUp()))).toEqual([10]);
  });

  test('stepping between variations stays put when no other is playable', () => {
    let { tree } = addMove(createTree(), [], 10);
    ({ tree } = addMove(tree, [], 999));
    expect(moves(run({ game: 27, tree }, navTo([0]), navSiblingDown()))).toEqual([10]);
  });
});

test('dead stones marked after two passes in Go stay reachable', () => {
  const line = [60, 61, PASS, PASS, 60, PASS, PASS];
  expect(moves(run({ game: GO, tree: buildTreeFromMoves(line).tree }, navLast()))).toEqual(line);
});

test('restored work with such a line can be walked too', () => {
  const s = reducer(reducer(undefined, restoreTab({ id: 'a:7', kind: 'analysis', aid: 7, ...go })), navLast());
  expect(moves(s)).toEqual([60, 61, PASS, PASS]);
});
