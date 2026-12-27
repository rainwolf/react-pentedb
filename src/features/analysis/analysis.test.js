// Analysis tooling (P3 Task 2, brief Step 1):
//   - variation TreeView renders a 2-branch fixture with correct nesting (mainline
//     horizontal, variations indented) and navigates on chip click
//   - TagBar toggles annotation glyphs on the cursor node; a toggled tag round-trips
//     through the wire format
//   - promote reorders a node's kids (new mainline) and keeps the cursor on its node
//   - delete removes the subtree and moves the cursor to the parent (with a confirm dialog)
//   - CommentBox autosaves to state after the 500ms debounce (fake timers)
//   - the MoveStrip's tree tray is SHOWN BY DEFAULT (fb15) and the toggle still hides/re-shows it
//   - a visible toolbar "Delete branch" button (fb15) — disabled at the root, shares the SAME
//     confirm dialog as the node context-menu's "Delete branch"
//   - the long-press timer is cleared on unmount (fb14 nit) — no post-unmount setState
import { describe, test, expect, vi, afterEach } from 'vitest';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';

import docsReducer, {
  openTab,
  navTo,
  toggleTag,
  promoteVariation,
  deleteBranch,
  markSaved,
  selectActivePosition,
} from '../../model/docSlice';
import uiReducer, { setTreeExpanded, selectTreeExpanded } from '../../app/uiSlice';
import {
  createTree,
  addMove,
  nodeAt,
  mainline,
  toWire,
  fromWire,
  toggleTag as gtToggleTag,
} from '../../model/gameTree';

import TreeView, { chipLabel } from './TreeView';
import TagBar, { TAG_GLYPHS } from './TagBar';
import CommentBox from './CommentBox';
import MoveStrip from '../viewer/MoveStrip';

// TreeView now renders an ExportMenu (P3 Task 5), which calls useGameQuery — stub it so these
// pre-existing stores (docsReducer only, no RTK-Query middleware) don't need the real api slice.
vi.mock('../../app/api', () => ({
  useGameQuery: () => ({ data: undefined, isLoading: true }),
  useCollectionGameQuery: () => ({ data: undefined }),
  useAnalysisQuery: () => ({ data: undefined }),
}));

const theme = createTheme();

// The canonical 2-branch fixture (mirrors gameTree.test):
//   root
//   ├─ 100 ─┬─ 101   (mainline)
//   │       └─ 102   (variation of 100)
//   └─ 200           (variation of root)
function fixture() {
  let { tree } = addMove(createTree(), [], 100); // 100 at [0]
  ({ tree } = addMove(tree, [0], 101)); // 101 at [0,0]
  ({ tree } = addMove(tree, [0], 102)); // 102 at [0,1]
  ({ tree } = addMove(tree, [], 200)); // 200 at [1]
  return tree;
}

function makeStore(tree, cursorPath = [], game = 1) {
  // `ui` is wired in (fb15) so MoveStrip's treeExpanded selector/dispatch works against a real
  // reducer rather than just the defensive no-slice fallback.
  const store = configureStore({ reducer: { docs: docsReducer, ui: uiReducer } });
  store.dispatch(openTab({ id: 't', kind: 'analysis', title: 'A', game, tree, cursorPath }));
  return store;
}

function renderWith(store, node) {
  return render(
    <Provider store={store}>
      <ThemeProvider theme={theme}>{node}</ThemeProvider>
    </Provider>
  );
}

const treeOf = (store) => store.getState().docs.tabs[0].tree;
const cursorOf = (store) => store.getState().docs.tabs[0].cursorPath;

afterEach(() => cleanup());

// --- pure model additions ------------------------------------------------------
describe('gameTree.toggleTag', () => {
  // Annotation type is mutually exclusive (sgf-pgn-formats.md L113): one of
  // GOOD/VERY_GOOD/BAD/VERY_BAD/INTERESTING per node, mapping to a single TE/BM/IT on export.
  test('is single-select: a new glyph replaces the active one; re-toggling clears', () => {
    let t = fixture();
    t = gtToggleTag(t, [0, 0], '!');
    expect(nodeAt(t, [0, 0]).tags).toEqual(['!']);
    t = gtToggleTag(t, [0, 0], '?'); // replaces '!' — not additive
    expect(nodeAt(t, [0, 0]).tags).toEqual(['?']);
    t = gtToggleTag(t, [0, 0], '?'); // re-toggling the active glyph clears it
    expect(nodeAt(t, [0, 0]).tags).toEqual([]);
  });

  test('does not mutate the input tree', () => {
    const t0 = fixture();
    gtToggleTag(t0, [0, 0], '!');
    expect(nodeAt(t0, [0, 0]).tags).toEqual([]);
  });
});

// --- docSlice reducers ---------------------------------------------------------
describe('docSlice.toggleTag', () => {
  test('single-selects the glyph on the cursor node and round-trips through the wire format', () => {
    const store = makeStore(fixture(), [0, 0]);
    store.dispatch(toggleTag('!'));
    expect(nodeAt(treeOf(store), [0, 0]).tags).toEqual(['!']);
    store.dispatch(toggleTag('??')); // replaces '!' — mutually exclusive
    expect(nodeAt(treeOf(store), [0, 0]).tags).toEqual(['??']);
    const round = fromWire(toWire(treeOf(store)));
    expect(nodeAt(round, [0, 0]).tags).toEqual(['??']);
    store.dispatch(toggleTag('??')); // re-toggling the active glyph clears it
    expect(nodeAt(treeOf(store), [0, 0]).tags).toEqual([]);
    expect(store.getState().docs.tabs[0].dirty).toBe(true);
  });
});

describe('docSlice.promoteVariation', () => {
  test('reorders kids into the new mainline and keeps the cursor on its node', () => {
    const store = makeStore(fixture(), [0, 1]); // cursor on 102 (the variation)
    store.dispatch(promoteVariation([0, 1]));
    expect(nodeAt(treeOf(store), [0, 0]).m).toBe(102);
    expect(nodeAt(treeOf(store), [0, 1]).m).toBe(101);
    expect(mainline(treeOf(store))).toEqual([100, 102]);
    expect(cursorOf(store)).toEqual([0, 0]); // cursor followed 102 to its new slot
  });

  test('remaps a displaced sibling under the cursor', () => {
    const store = makeStore(fixture(), [0, 0]); // cursor on 101 (mainline)
    store.dispatch(promoteVariation([0, 1])); // promote 102 above 101
    expect(cursorOf(store)).toEqual([0, 1]); // 101 shifted down to slot 1
  });
});

describe('docSlice.deleteBranch', () => {
  test('removes the subtree and moves the cursor to the parent', () => {
    const store = makeStore(fixture(), [0, 0]); // cursor on 101
    store.dispatch(deleteBranch([0, 0]));
    expect(nodeAt(treeOf(store), [0]).kids).toHaveLength(1);
    expect(nodeAt(treeOf(store), [0, 0]).m).toBe(102); // 102 shifted into slot 0
    expect(cursorOf(store)).toEqual([0]); // cursor moved to the deleted node's parent
  });

  test('reindexes the cursor when a lower-indexed sibling is deleted', () => {
    const store = makeStore(fixture(), [0, 1]); // cursor on 102
    store.dispatch(deleteBranch([0, 0])); // delete 101 (its earlier sibling)
    expect(cursorOf(store)).toEqual([0, 0]); // 102 followed down to slot 0
  });
});

// --- TreeView ------------------------------------------------------------------
// (The pure layout — exact col/row/edges for the branched fixture — is unit-tested in
// treeLayout.test.js. These cover the SVG render + the interactions on top of it.)
describe('TreeView (render)', () => {
  // Fixture moves 100/101/102/200 -> coordinates F14/G14/H14/L9 (cell = x + y*19, row = 19-y,
  // columns A-H,J-T skipping I; see src/export/coords.js). Chips must show the coordinate, not
  // the raw cell number.
  test('renders a chip per move and navigates the cursor on click', () => {
    const store = makeStore(fixture(), []);
    renderWith(store, <TreeView />);
    fireEvent.click(screen.getByText('G14')); // move 101
    expect(selectActivePosition(store.getState()).moves).toEqual([100, 101]);
    expect(cursorOf(store)).toEqual([0, 0]);
  });

  test('shows annotation glyphs on tagged nodes', () => {
    const store = makeStore(gtToggleTag(fixture(), [0, 0], '!'), []);
    renderWith(store, <TreeView />);
    expect(screen.getByText('G14 !')).toBeTruthy();
  });

  test('draws a node and a connecting edge for every move, with a variation elbow', () => {
    const { container } = renderWith(makeStore(fixture(), []), <TreeView />);
    // fixture: 4 moves (100/101/102/200) and 4 parent->child edges.
    expect(container.querySelectorAll('[data-testid^="tree-node-"]')).toHaveLength(4);
    const edges = container.querySelectorAll('[data-testid="tree-edge"]');
    expect(edges).toHaveLength(4);
    // At least one variation edge (an elbow): 102 branches off 100, 200 off the root.
    const kinds = Array.from(edges).map((e) => e.getAttribute('data-kind'));
    expect(kinds).toContain('variation');
    expect(kinds).toContain('main');
  });

  test('highlights the current cursor node and only it', () => {
    const { container } = renderWith(makeStore(fixture(), [0, 0]), <TreeView />); // cursor on 101
    const cursor = container.querySelector('[data-testid="tree-node-0-0"]');
    expect(cursor.getAttribute('data-cursor')).toBe('true');
    // every other node is not the cursor
    const others = container.querySelectorAll('[data-testid^="tree-node-"][data-cursor="true"]');
    expect(others).toHaveLength(1);
  });

  test('Enter on a focused node navigates the cursor there (keyboard access)', () => {
    const store = makeStore(fixture(), []);
    const { container } = renderWith(store, <TreeView />);
    const node = container.querySelector('[data-testid="tree-node-0-0"]'); // 101
    fireEvent.keyDown(node, { key: 'Enter' });
    expect(cursorOf(store)).toEqual([0, 0]);
  });

  test('right-click promotes a variation via the node menu', () => {
    const store = makeStore(fixture(), []);
    renderWith(store, <TreeView />);
    fireEvent.contextMenu(screen.getByText('H14')); // move 102
    fireEvent.click(screen.getByText('Promote variation'));
    expect(nodeAt(treeOf(store), [0, 0]).m).toBe(102);
  });

  test('right-click delete opens a confirm dialog, then removes the branch', () => {
    const store = makeStore(fixture(), [0, 0]); // cursor on 101
    renderWith(store, <TreeView />);
    fireEvent.contextMenu(screen.getByText('G14')); // move 101
    fireEvent.click(screen.getByText('Delete branch'));
    // confirm dialog
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(nodeAt(treeOf(store), [0]).kids).toHaveLength(1);
    expect(cursorOf(store)).toEqual([0]);
  });

  test('cancelling the confirm dialog leaves the tree unchanged', () => {
    const store = makeStore(fixture(), []);
    renderWith(store, <TreeView />);
    fireEvent.contextMenu(screen.getByText('G14')); // move 101
    fireEvent.click(screen.getByText('Delete branch'));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(nodeAt(treeOf(store), [0]).kids).toHaveLength(2); // still 101 + 102
  });

  test('long-press (touch) opens the node menu', () => {
    vi.useFakeTimers();
    try {
      const store = makeStore(fixture(), []);
      renderWith(store, <TreeView />);
      fireEvent.touchStart(screen.getByText('H14'), { touches: [{ clientX: 0, clientY: 0 }] }); // move 102
      act(() => vi.advanceTimersByTime(600));
      expect(screen.getByText('Promote variation')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  // fb14 nit: the long-press timer was cleared on touch-end/move but had NO unmount cleanup —
  // a pending timer could fire setState after the component was gone. Asserted directly against
  // clearTimeout (rather than console.error, which React 18 no longer emits for a post-unmount
  // setState — that warning was dropped, so it wouldn't distinguish fixed from unfixed here):
  // starting a long-press then unmounting must clear the pending timer.
  test('clears the long-press timer on unmount', () => {
    vi.useFakeTimers();
    const clearSpy = vi.spyOn(global, 'clearTimeout');
    try {
      const store = makeStore(fixture(), []);
      const { unmount } = renderWith(store, <TreeView />);
      fireEvent.touchStart(screen.getByText('H14'), { touches: [{ clientX: 0, clientY: 0 }] }); // move 102
      const callsBeforeUnmount = clearSpy.mock.calls.length;
      unmount();
      expect(clearSpy.mock.calls.length).toBeGreaterThan(callsBeforeUnmount);
    } finally {
      clearSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  test('renders the board coordinate for a move (180 -> K10, the coords.js worked example)', () => {
    const { tree } = addMove(createTree(), [], 180);
    const store = makeStore(tree, []);
    renderWith(store, <TreeView />);
    expect(screen.getByText('K10')).toBeTruthy();
    expect(screen.queryByText('180')).toBeNull();
  });

  test('chipLabel never crashes on the root node (m === null) and renders empty', () => {
    expect(chipLabel({ m: null, tags: [] })).toBe('');
    expect(chipLabel({ m: null, tags: ['!'] })).toBe(' !');
  });

  // gridSize-aware labeling: game 23 -> 13x13 (boardGeometry.gridSizeForGame). Move 84 is the
  // 13-board centre (x=6,y=6) -> "G7". Under the WRONG (hardcoded-19) formula 84 would read as
  // x=8,y=4 -> "J15" instead, so this also proves the component threads the active tab's game
  // through to cellToAlpha rather than always assuming 19.
  test('chipLabel(item, size) labels a 13x13-board move by the 13-board formula, not 19', () => {
    expect(chipLabel({ m: 84, tags: [] }, 13)).toBe('G7');
    expect(chipLabel({ m: 84, tags: [] })).not.toBe('G7'); // default size=19 gives a different label
  });

  test('renders a 13x13 game (id 23) move as its 13-board coordinate, not the 19-board one', () => {
    const { tree } = addMove(createTree(), [], 84);
    const store = makeStore(tree, [], 23); // game 23 -> gridSizeForGame = 13
    renderWith(store, <TreeView />);
    expect(screen.getByText('G7')).toBeTruthy();
    expect(screen.queryByText('J15')).toBeNull(); // would appear if 19 were used instead
  });

  // Pass-move regression: the pass sentinel is gridSize*gridSize (GameClass — Go AND Renju
  // share it; Renju passes are a shipped, DB-persisted feature via CollectionList/fromWire).
  // Before this fix, cellToAlpha(item.m, size) threw RangeError on the sentinel -> render CRASH.
  // chipLabel must render "PASS" instead, at every real board size including Renju's 15.
  test('chipLabel renders "PASS" for the pass sentinel instead of throwing, at every board size', () => {
    expect(chipLabel({ m: 19 * 19, tags: [] })).toBe('PASS'); // default size 19
    expect(chipLabel({ m: 13 * 13, tags: [] }, 13)).toBe('PASS');
    expect(chipLabel({ m: 9 * 9, tags: [] }, 9)).toBe('PASS');
    expect(chipLabel({ m: 15 * 15, tags: [] }, 15)).toBe('PASS'); // Renju (gridSizeForGame 31/32/81)
  });

  test('a 13x13 game (id 23) with a pass node renders "PASS" instead of crashing', () => {
    const { tree } = addMove(createTree(), [], 13 * 13); // 169 = pass sentinel for a 13-board
    const store = makeStore(tree, [], 23);
    expect(() => renderWith(store, <TreeView />)).not.toThrow();
    expect(screen.getByText('PASS')).toBeTruthy();
  });

  test('a Renju game (id 31, 15x15) with a pass node renders "PASS" instead of crashing', () => {
    const { tree } = addMove(createTree(), [], 15 * 15); // 225 = pass sentinel for a 15-board
    const store = makeStore(tree, [], 31); // game 31 -> gridSizeForGame = 15 (Renju)
    expect(() => renderWith(store, <TreeView />)).not.toThrow();
    expect(screen.getByText('PASS')).toBeTruthy();
  });
});

// --- TreeView toolbar: Delete branch button (fb15) ------------------------------
// Branch deletion previously only existed via the node context-menu/long-press — not
// discoverable. This is a small, always-visible toolbar button next to ExportMenu, gated on
// the SAME cursor-node-deletable rule as the reducer (root is a no-op) and routed through the
// SAME confirm-dialog state as the context menu, so there is exactly one delete confirmation
// UI regardless of entry point.
describe('TreeView toolbar — Delete branch button', () => {
  test('is disabled at the root (cursor has no move)', () => {
    const store = makeStore(fixture(), [], 27);
    renderWith(store, <TreeView />);
    expect(screen.getByRole('button', { name: 'Delete branch' }).disabled).toBe(true);
  });

  test('is enabled on a move node; clicking opens the confirm dialog; confirming deletes at the cursor', () => {
    const store = makeStore(fixture(), [0, 0]); // cursor on 101
    renderWith(store, <TreeView />);
    const btn = screen.getByRole('button', { name: 'Delete branch' });
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    expect(screen.getByText('Delete branch?')).toBeTruthy(); // the shared confirm dialog
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(nodeAt(treeOf(store), [0]).kids).toHaveLength(1);
    expect(cursorOf(store)).toEqual([0]); // cursor moved to the deleted node's parent (docSlice reducer)
  });

  test('cancelling from the toolbar button leaves the tree unchanged', () => {
    const store = makeStore(fixture(), [0, 0]);
    renderWith(store, <TreeView />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete branch' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(nodeAt(treeOf(store), [0]).kids).toHaveLength(2); // still 101 + 102
  });

  test('the context-menu delete still works and shares the same confirm dialog', () => {
    const store = makeStore(fixture(), []);
    renderWith(store, <TreeView />);
    fireEvent.contextMenu(screen.getByText('G14')); // move 101, via the node menu (not the toolbar)
    fireEvent.click(screen.getByText('Delete branch')); // the menu item (role=menuitem, distinct from the toolbar button)
    expect(screen.getByText('Delete branch?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(nodeAt(treeOf(store), [0]).kids).toHaveLength(1);
  });
});

// --- TagBar --------------------------------------------------------------------
describe('TagBar', () => {
  test('binds the exact glyph mapping (sgf-pgn-formats.md)', () => {
    const byName = Object.fromEntries(TAG_GLYPHS.map((t) => [t.name, t.glyph]));
    expect(byName).toEqual({
      GOOD: '!',
      VERY_GOOD: '!!',
      BAD: '?',
      VERY_BAD: '??',
      INTERESTING: '!?',
    });
  });

  test('renders a button per glyph and single-selects the tag on the cursor node', () => {
    const store = makeStore(fixture(), [0]); // cursor on 100
    renderWith(store, <TagBar />);
    fireEvent.click(screen.getByRole('button', { name: 'Very good' }));
    expect(nodeAt(treeOf(store), [0]).tags).toEqual(['!!']);
    fireEvent.click(screen.getByRole('button', { name: 'Bad' })); // replaces '!!'
    expect(nodeAt(treeOf(store), [0]).tags).toEqual(['?']);
    fireEvent.click(screen.getByRole('button', { name: 'Bad' })); // clears
    expect(nodeAt(treeOf(store), [0]).tags).toEqual([]);
  });
});

// --- CommentBox ----------------------------------------------------------------
describe('CommentBox', () => {
  test('autosaves the comment to state after the 500ms debounce', () => {
    vi.useFakeTimers();
    try {
      const store = makeStore(fixture(), [0]); // cursor on 100
      renderWith(store, <CommentBox />);
      const field = screen.getByLabelText('Comment');
      act(() => {
        fireEvent.change(field, { target: { value: 'sharp line' } });
      });
      // not yet flushed to state
      expect(nodeAt(treeOf(store), [0]).c).toBe('');
      act(() => vi.advanceTimersByTime(499));
      expect(nodeAt(treeOf(store), [0]).c).toBe('');
      act(() => vi.advanceTimersByTime(1));
      expect(nodeAt(treeOf(store), [0]).c).toBe('sharp line');
    } finally {
      vi.useRealTimers();
    }
  });

  test('text typed while the first save is out survives the new tab id and is stored', () => {
    vi.useFakeTimers();
    try {
      const store = makeStore(fixture(), [0]);
      renderWith(store, <CommentBox />);
      const sent = store.getState().docs.tabs[0];
      fireEvent.change(screen.getByLabelText('Comment'), { target: { value: 'sharp line' } });
      act(() => { store.dispatch(markSaved({ tab: sent, aid: 9 })); });
      expect(store.getState().docs.activeTabId).toBe('a:9');
      expect(screen.getByLabelText('Comment').value).toBe('sharp line');
      act(() => vi.advanceTimersByTime(500));
      expect(nodeAt(treeOf(store), [0]).c).toBe('sharp line');
      expect(store.getState().docs.tabs[0].dirty).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  test('preloads the existing comment for the cursor node', () => {
    let tree = fixture();
    tree = gtToggleTag(tree, [0], '!'); // unrelated edit; comment set directly below
    const store = makeStore(fixture(), [0]);
    // seed a comment through the public reducer so the box reflects state on mount
    store.dispatch({ type: 'docs/applyComment', payload: 'existing note' });
    renderWith(store, <CommentBox />);
    expect(screen.getByLabelText('Comment').value).toBe('existing note');
  });
});

// --- uiSlice: treeExpanded (fb15) ------------------------------------------------
describe('uiSlice — treeExpanded', () => {
  test('defaults to true; setTreeExpanded toggles it; selector reads it', () => {
    const store = configureStore({ reducer: { ui: uiReducer } });
    expect(selectTreeExpanded(store.getState())).toBe(true);
    store.dispatch(setTreeExpanded(false));
    expect(selectTreeExpanded(store.getState())).toBe(false);
    store.dispatch(setTreeExpanded(true));
    expect(selectTreeExpanded(store.getState())).toBe(true);
  });

  test('selectTreeExpanded defaults to true on a store without the ui slice', () => {
    expect(selectTreeExpanded({})).toBe(true);
  });
});

// --- MoveStrip toggle (fb15: tree tray is SHOWN BY DEFAULT) ---------------------
describe('MoveStrip — variation tree default + toggle', () => {
  test('the variation tree is shown by default (no click needed)', () => {
    const store = makeStore(fixture(), [0, 0]);
    renderWith(store, <MoveStrip />);
    expect(screen.getByTestId('tree-view')).toBeTruthy();
  });

  test('toggling hides the tree, and toggling again re-shows it', () => {
    const store = makeStore(fixture(), [0, 0]);
    renderWith(store, <MoveStrip />);
    expect(screen.getByTestId('tree-view')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Hide variation tree'));
    expect(screen.queryByTestId('tree-view')).toBeNull();
    fireEvent.click(screen.getByLabelText('Show variation tree'));
    expect(screen.getByTestId('tree-view')).toBeTruthy();
  });
});

describe('TreeView — protected opening stone', () => {
  test('Delete branch is disabled on the forced centre stone of pente but enabled for a free variant', () => {
    const { tree } = addMove(createTree(), [], 180);
    renderWith(makeStore(tree, [0], 1), <TreeView />);
    expect(screen.getByRole('button', { name: 'Delete branch' }).disabled).toBe(true);
    cleanup();
    renderWith(makeStore(tree, [0], 27), <TreeView />);
    expect(screen.getByRole('button', { name: 'Delete branch' }).disabled).toBe(false);
  });
});

describe('TreeView — keeping the cursor node visible', () => {
  // scrollIntoView scrolls EVERY scrollable ancestor, which pushed the centre column's document
  // tabs off screen on open. Only the tree's own scroll box may move.
  test('scrolls only the tree box, never an ancestor', () => {
    const original = Element.prototype.scrollIntoView;
    const spy = vi.fn();
    Element.prototype.scrollIntoView = spy;
    try {
      const store = makeStore(fixture(), [], 27); // no forced opener to redirect the cursor
      renderWith(
        store,
        <div data-testid="column" style={{ overflow: 'auto' }}>
          <TreeView />
        </div>
      );
      const box = screen.getByTestId('tree-view');
      const node = screen.getByTestId('tree-node-0');
      const rect = (left, top, w, h) => () => ({ left, top, right: left + w, bottom: top + h, width: w, height: h });
      // jsdom discards scrollLeft/scrollTop writes, so make them plain writable values.
      for (const el of [box, screen.getByTestId('column')]) {
        Object.defineProperty(el, 'scrollLeft', { value: 0, writable: true });
        Object.defineProperty(el, 'scrollTop', { value: 0, writable: true });
      }
      box.getBoundingClientRect = rect(0, 0, 200, 100);
      node.getBoundingClientRect = rect(210, 130, 40, 20); // 50px past the right and bottom edges

      act(() => {
        store.dispatch(navTo([0]));
      });

      expect(box.scrollLeft).toBe(50);
      expect(box.scrollTop).toBe(50);
      expect(screen.getByTestId('column').scrollTop).toBe(0);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
});
