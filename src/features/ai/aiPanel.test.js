// AI panel tests (P4 Task 2, brief Step 1). The aiClient seam is mocked — no real worker
// ever spawns under vitest/jsdom. Coverage mirrors the brief's five required cases plus the
// busy/error discipline the interface calls out:
//   - unsupported variant -> fallback copy, no Hint control;
//   - Hint -> requestMove(game, level, book, line) -> ghost on board + coordinate chip;
//   - the chip plays the suggestion into the tree;
//   - Hint is disabled while a request is in flight (single in-flight);
//   - an engine crash surfaces a visible error; a *cancelled* rejection stays silent;
//   - play-vs-AI answers the AI's turn and appends the reply into the tree;
//   - Connect6 applies a two-stone reply as ONE turn from ONE request;
//   - leaving the panel (tab switch) while pending calls cancel().
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { render, screen, fireEvent, act, cleanup, waitFor, within } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';

import docsReducer, {
  applyMove,
  openTab,
  activateTab,
  closeTab,
  markSaved,
  navPrev,
  selectActivePosition,
} from '../../model/docSlice';
import { createTree, addMove } from '../../model/gameTree';

// The ONLY seam to the engine. Keep getAiCapability real (pure), stub the async surface.
vi.mock('./aiClient', () => {
  const SUPPORTED = new Set([1, 2, 3, 4, 11, 12, 13, 14, 15, 16, 25, 26]);
  return {
    getAiCapability: (game) => ({
      supported: SUPPORTED.has(game),
      engineGame: game % 2 === 0 ? game - 1 : game,
    }),
    requestMove: vi.fn(),
    cancel: vi.fn(),
  };
});
// eslint-disable-next-line import/first
import { requestMove, cancel } from './aiClient';
// eslint-disable-next-line import/first
import aiReducer from './aiSlice';
// eslint-disable-next-line import/first
import AiPanel from './AiPanel';
// eslint-disable-next-line import/first
import AiGhostOverlay from './AiGhostOverlay';
// eslint-disable-next-line import/first
import useKeyboardNav from '../viewer/useKeyboardNav';

const theme = createTheme();

function treeFromLine(moves) {
  let tree = createTree();
  let path = [];
  for (const m of moves) {
    const res = addMove(tree, path, m);
    tree = res.tree;
    path = res.path;
  }
  return { tree, path };
}

function makeStore(moves = [], cursorPath = [], game = 1, ...middleware) {
  const store = configureStore({
    reducer: { docs: docsReducer, ai: aiReducer },
    middleware: (defaults) => defaults().concat(middleware),
  });
  const { tree } = treeFromLine(moves);
  store.dispatch(openTab({ id: 't', kind: 'scratch', title: 'T', game, tree, cursorPath }));
  return store;
}

function renderWith(store, node) {
  return render(
    <Provider store={store}>
      <ThemeProvider theme={theme}>{node}</ThemeProvider>
    </Provider>
  );
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// Each requestMove call gets its own deferred reply.
function holdReplies() {
  const replies = [];
  requestMove.mockImplementation(() => {
    const d = deferred();
    replies.push(d);
    return d.promise;
  });
  return replies;
}

const clickOn = (testId) =>
  act(async () => {
    fireEvent.click(screen.getByTestId(testId));
  });
const run = (fn) =>
  act(async () => {
    fn();
  });
const line = (store) => selectActivePosition(store.getState()).moves;

beforeEach(() => {
  requestMove.mockReset();
  cancel.mockReset();
});
afterEach(() => cleanup());

// ===================================================================================
// Capability gating
// ===================================================================================
describe('AiPanel — capability gating', () => {
  test('an unsupported variant renders a fallback and no Hint control', () => {
    renderWith(makeStore([], [], 19), <AiPanel />); // 19 = Go, not AI-supported
    expect(screen.getByText(/not available/i)).toBeTruthy();
    expect(screen.queryByTestId('ai-hint')).toBeNull();
  });

  test('a supported variant renders the Hint control', () => {
    renderWith(makeStore([], [], 1), <AiPanel />);
    expect(screen.getByTestId('ai-hint')).toBeTruthy();
  });
});

// ===================================================================================
// Hint -> ghost suggestion
// ===================================================================================
describe('AiPanel — Hint / ghost suggestion', () => {
  test('Hint forwards the RAW id + level + book + canonical line and renders a ghost + chip', async () => {
    requestMove.mockResolvedValue({ moves: [200] });
    const store = makeStore([180], [0], 1);
    const { container } = renderWith(
      store,
      <>
        <AiPanel />
        <AiGhostOverlay />
      </>
    );
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-hint'));
    });
    expect(requestMove).toHaveBeenCalledTimes(1);
    expect(requestMove).toHaveBeenCalledWith(
      expect.objectContaining({ game: 1, moves: [180] })
    );
    await waitFor(() => expect(screen.getByTestId('ai-suggestion-chip')).toBeTruthy());
    // the chip names the coordinate (A1-style label), never a raw cell index
    expect(screen.getByTestId('ai-suggestion-chip').textContent).toMatch(/[A-HJ-T]\d/);
    // and a distinct ghost is painted on the board for the suggested cell
    expect(container.querySelector('[data-testid="ai-ghost-200"]')).toBeTruthy();
  });

  test('the suggestion is bound to its position — navigating away removes the ghost AND the chip', async () => {
    requestMove.mockResolvedValue({ moves: [200] });
    const store = makeStore([180, 181], [0, 0], 1);
    const { container } = renderWith(
      store,
      <>
        <AiPanel />
        <AiGhostOverlay />
      </>
    );
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-hint'));
    });
    await waitFor(() => expect(screen.getByTestId('ai-suggestion-chip')).toBeTruthy());
    expect(container.querySelector('[data-testid="ai-ghost-200"]')).toBeTruthy();

    // Step to a DIFFERENT position: the suggestion (cell 200 for the line [180]) no longer
    // applies, so both the ghost and the clickable chip must disappear.
    await act(async () => {
      store.dispatch(navPrev());
    });
    expect(screen.queryByTestId('ai-suggestion-chip')).toBeNull();
    expect(container.querySelector('[data-testid="ai-ghost-200"]')).toBeNull();
  });

  test('clicking the suggestion chip plays the move into the tree', async () => {
    requestMove.mockResolvedValue({ moves: [200] });
    const store = makeStore([180], [0], 1);
    renderWith(store, <AiPanel />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-hint'));
    });
    await waitFor(() => screen.getByTestId('ai-suggestion-chip'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-suggestion-chip'));
    });
    expect(selectActivePosition(store.getState()).moves).toEqual([180, 200]);
  });

  test('Hint is disabled while a request is in flight (single in-flight)', async () => {
    const d = deferred();
    requestMove.mockReturnValue(d.promise);
    renderWith(makeStore([180], [0], 1), <AiPanel />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-hint'));
    });
    expect(screen.getByTestId('ai-thinking')).toBeTruthy();
    expect(screen.getByTestId('ai-hint').disabled).toBe(true);
  });
});

// ===================================================================================
// Error discipline
// ===================================================================================
describe('AiPanel — error discipline', () => {
  test('an engine crash surfaces a visible error', async () => {
    const err = new Error('boom');
    err.workerCrashed = true;
    requestMove.mockRejectedValue(err);
    renderWith(makeStore([180], [0], 1), <AiPanel />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-hint'));
    });
    await waitFor(() => expect(screen.getByTestId('ai-error')).toBeTruthy());
  });

  test('a cancelled rejection stays silent (no error, no spinner)', async () => {
    const err = new Error('cancelled');
    err.cancelled = true;
    requestMove.mockRejectedValue(err);
    renderWith(makeStore([180], [0], 1), <AiPanel />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-hint'));
    });
    await waitFor(() => expect(screen.queryByTestId('ai-thinking')).toBeNull());
    expect(screen.queryByTestId('ai-error')).toBeNull();
  });
});

// ===================================================================================
// Play vs AI
// ===================================================================================
describe('AiPanel — play vs AI', () => {
  // The variants the engine supports; the board draws player 1 white in all of them.
  test.each([1, 2, 3, 4, 11, 12, 13, 14, 15, 16, 25, 26])('game %i: the first player is white', async (game) => {
    requestMove.mockReturnValue(new Promise(() => {}));
    renderWith(makeStore([180, 181], [0, 0], game), <AiPanel />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-play-toggle'));
    });
    expect(screen.getByTestId('ai-color-first').textContent).toBe('First (White)');
    expect(screen.getByTestId('ai-color-second').textContent).toBe('Second (Black)');
  });

  test('answers when it is the AI\'s turn and appends the reply into the tree', async () => {
    requestMove.mockResolvedValue({ moves: [200] });
    const store = makeStore([180], [0], 1); // after 1 move it is player 2's turn
    renderWith(store, <AiPanel />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-play-toggle')); // AI defaults to the second player
    });
    await waitFor(() =>
      expect(selectActivePosition(store.getState()).moves).toEqual([180, 200])
    );
    expect(requestMove).toHaveBeenCalledWith(expect.objectContaining({ game: 1, moves: [180] }));
  });

  test('Connect6: a two-stone reply is applied as ONE turn from ONE request', async () => {
    requestMove.mockResolvedValue({ moves: [200, 201] });
    const store = makeStore([180], [0], 13); // connect6: after the lone opener, player 2 plays two
    renderWith(store, <AiPanel />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-play-toggle'));
    });
    await waitFor(() =>
      expect(selectActivePosition(store.getState()).moves).toEqual([180, 200, 201])
    );
    expect(requestMove).toHaveBeenCalledTimes(1);
  });

  test('does not answer when it is the human\'s turn', async () => {
    requestMove.mockResolvedValue({ moves: [200] });
    const store = makeStore([180, 181], [0, 0], 1); // [centre, reply]: player 1 (human, AI is second) to move
    renderWith(store, <AiPanel />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-play-toggle'));
    });
    // give any stray effect a chance to (wrongly) fire
    await act(async () => {
      await Promise.resolve();
    });
    expect(requestMove).not.toHaveBeenCalled();
    expect(selectActivePosition(store.getState()).moves).toEqual([180, 181]);
  });
});

// ===================================================================================
// Cancellation on tab switch (unmount while pending)
// ===================================================================================
describe('AiPanel — cancellation', () => {
  test('leaving the panel while a request is pending cancels it', async () => {
    const d = deferred();
    requestMove.mockReturnValue(d.promise);
    const { unmount } = renderWith(makeStore([180], [0], 1), <AiPanel />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-hint'));
    });
    expect(screen.getByTestId('ai-thinking')).toBeTruthy();
    unmount();
    expect(cancel).toHaveBeenCalled();
  });
});

// ===================================================================================
// Leaving the position a request was made for
// ===================================================================================
describe('AiPanel — leaving the position while a request runs', () => {
  function PanelWithKeyboard() {
    useKeyboardNav();
    return <AiPanel />;
  }

  // Tab 't' on `moves` (active) next to tab 'other' on `otherMoves`.
  function makeTwoTabStore(moves, otherMoves) {
    const store = makeStore(moves, moves.map(() => 0), 1);
    const { tree, path } = treeFromLine(otherMoves);
    store.dispatch(openTab({ id: 'other', kind: 'scratch', title: 'O', game: 1, tree, cursorPath: path }));
    store.dispatch(activateTab('t'));
    return store;
  }

  const nodeCounts = (store) => store.getState().docs.tabs.map((tab) => tab.tree.nextId);

  const HUMAN_TO_MOVE = [180, 181];
  const AI_TO_MOVE = [180, 181, 182];

  test.each([
    ['a tab switch', (store) => store.dispatch(activateTab('other'))],
    ['ArrowLeft', () => fireEvent.keyDown(window, { key: 'ArrowLeft' })],
  ])('Play vs AI: after %s the reply lands nowhere and the board unlocks', async (_, leave) => {
    const replies = holdReplies();
    const store = makeTwoTabStore(AI_TO_MOVE, HUMAN_TO_MOVE);
    renderWith(store, <PanelWithKeyboard />);
    await clickOn('ai-play-toggle');
    expect(screen.getByTestId('ai-thinking')).toBeTruthy();
    const before = nodeCounts(store);

    await run(() => leave(store));
    await run(() => replies[0].resolve({ moves: [200] }));

    expect(nodeCounts(store)).toEqual(before);
    expect(line(store)).toEqual(HUMAN_TO_MOVE);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('ai-thinking')).toBeNull();
    expect(requestMove).toHaveBeenCalledTimes(1);
  });

  test('closing the tab cancels the request and unlocks the board', async () => {
    holdReplies();
    const store = makeTwoTabStore(AI_TO_MOVE, HUMAN_TO_MOVE);
    renderWith(store, <AiPanel />);
    await clickOn('ai-play-toggle');
    await run(() => store.dispatch(closeTab('t')));
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(store.getState().ai.status).toBe('idle');
  });

  test('a Hint is cancelled by a cursor move', async () => {
    const replies = holdReplies();
    const store = makeTwoTabStore(AI_TO_MOVE, HUMAN_TO_MOVE);
    renderWith(store, <PanelWithKeyboard />);
    await clickOn('ai-hint');
    await run(() => fireEvent.keyDown(window, { key: 'ArrowLeft' }));
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('ai-thinking')).toBeNull();
    await run(() => replies[0].resolve({ moves: [200] }));
    expect(screen.queryByTestId('ai-suggestion-chip')).toBeNull();
  });

  test('the panel unmounting unlocks the board', async () => {
    holdReplies();
    const store = makeStore([180], [0], 1);
    const { unmount } = renderWith(store, <AiPanel />);
    await clickOn('ai-hint');
    unmount();
    expect(store.getState().ai.status).toBe('idle');
  });

  test("the panel's own reply does not count as leaving", async () => {
    const replies = holdReplies();
    const store = makeTwoTabStore(AI_TO_MOVE, HUMAN_TO_MOVE);
    renderWith(store, <AiPanel />);
    await clickOn('ai-play-toggle');
    await run(() => replies[0].resolve({ moves: [200] }));
    expect(line(store)).toEqual([...AI_TO_MOVE, 200]);
    expect(cancel).not.toHaveBeenCalled();
    expect(requestMove).toHaveBeenCalledTimes(1);
  });

  test("a cancelled request's rejection does not unlock the board for the search that replaced it", async () => {
    const replies = holdReplies();
    cancel.mockImplementation(() => replies[0].reject(Object.assign(new Error('cancelled'), { cancelled: true })));
    const store = makeTwoTabStore(AI_TO_MOVE, [180]);
    renderWith(store, <AiPanel />);
    await clickOn('ai-play-toggle');
    await run(() => store.dispatch(activateTab('other'))); // the AI is to move here as well
    expect(requestMove).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('ai-thinking')).toBeTruthy();
    await run(() => replies[1].resolve({ moves: [200] }));
    expect(line(store)).toEqual([180, 200]);
  });

  test.each(['ai-play-toggle', 'ai-hint'])('the first save of the tab leaves the search started by %s running', async (control) => {
    const replies = holdReplies();
    const store = makeStore([180], [0], 1);
    renderWith(store, <AiPanel />);
    await clickOn(control);
    await run(() => store.dispatch(markSaved({ tab: store.getState().docs.tabs[0], aid: 7 })));
    expect(store.getState().docs.activeTabId).toBe('a:7');
    expect(cancel).not.toHaveBeenCalled();
    await run(() => replies[0].resolve({ moves: [200] }));
    expect(requestMove).toHaveBeenCalledTimes(1);
    if (control === 'ai-hint') expect(screen.getByTestId('ai-suggestion-chip')).toBeTruthy();
    else expect(line(store)).toEqual([180, 200]);
    expect(screen.queryByTestId('ai-thinking')).toBeNull();
  });

  test('a reply that beats the re-render is dropped, and the now active position is answered', async () => {
    const replies = holdReplies();
    const store = makeTwoTabStore(AI_TO_MOVE, [180]);
    renderWith(store, <AiPanel />);
    await clickOn('ai-play-toggle');
    await act(async () => {
      store.dispatch(activateTab('other'));
      replies[0].resolve({ moves: [200] });
      await replies[0].promise;
      await Promise.resolve();
      expect(line(store)).toEqual([180]);
    });
    expect(cancel).not.toHaveBeenCalled(); // the reply was in before the panel saw the switch
    expect(requestMove).toHaveBeenLastCalledWith(expect.objectContaining({ moves: [180] }));
    await run(() => replies[1].resolve({ moves: [201] }));
    expect(line(store)).toEqual([180, 201]);
    expect(screen.queryByTestId('ai-thinking')).toBeNull();
  });

  test('an unplayable reply is reported and unlocks the board', async () => {
    requestMove.mockResolvedValue({ moves: [180] }); // occupied
    const store = makeStore([180], [0], 1);
    renderWith(store, <AiPanel />);
    await clickOn('ai-play-toggle');
    expect(line(store)).toEqual([180]);
    expect(screen.getByTestId('ai-error')).toBeTruthy();
    expect(screen.queryByTestId('ai-thinking')).toBeNull();
  });
});

// ===================================================================================
// A decided position
// ===================================================================================
describe('AiPanel — play vs AI once the game is won', () => {
  // Player 1 completes five in a row (180..184); player 2, the AI, would be next.
  const WON = [180, 100, 181, 120, 182, 140, 183, 160, 184];
  const wonStore = () => makeStore(WON, WON.map(() => 0), 1);

  test('the AI does not answer and the panel says the game is over', async () => {
    holdReplies();
    renderWith(wonStore(), <AiPanel />);
    await clickOn('ai-play-toggle');
    expect(requestMove).not.toHaveBeenCalled();
    expect(screen.getByTestId('ai-game-over').textContent).toMatch(/game is over/i);
    expect(screen.queryByTestId('ai-thinking')).toBeNull();
  });

  test('stepping back to an undecided position resumes play', async () => {
    const replies = holdReplies();
    const store = wonStore();
    renderWith(store, <AiPanel />);
    await clickOn('ai-play-toggle');
    await run(() => store.dispatch(navPrev()));
    expect(screen.queryByTestId('ai-game-over')).toBeNull();
    expect(requestMove).not.toHaveBeenCalled(); // player 1's turn
    await run(() => store.dispatch(applyMove(200)));
    expect(requestMove).toHaveBeenCalledTimes(1);
    await run(() => replies[0].resolve({ moves: [184] }));
    expect(line(store)).toEqual([...WON.slice(0, -1), 200, 184]);
  });

  test.each([15, 16])('a Boat-Pente (id %i) five the AI can still break by a capture is answered', async (game) => {
    const replies = holdReplies();
    // Player 1's five is (5..9, 5); the AI on (7,7) can take (7,6) and (7,5) from (7,4).
    const BREAKABLE = [100, 140, 101, 342, 102, 345, 121, 348, 103, 351, 104];
    const store = makeStore(BREAKABLE, BREAKABLE.map(() => 0), game);
    renderWith(store, <AiPanel />);
    await clickOn('ai-play-toggle');
    expect(requestMove).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('ai-game-over')).toBeNull();
    await run(() => replies[0].resolve({ moves: [83] }));
    expect(line(store)).toEqual([...BREAKABLE, 83]);
  });

  test('a Hint is still available', async () => {
    holdReplies();
    renderWith(wonStore(), <AiPanel />);
    await clickOn('ai-play-toggle');
    await clickOn('ai-hint');
    expect(requestMove).toHaveBeenCalledWith(expect.objectContaining({ moves: WON }));
  });
});

// ===================================================================================
// Which positions the AI answers
// ===================================================================================
describe('AiPanel — play vs AI turn bookkeeping', () => {
  test("changing the AI's colour during its search cancels it and drops the reply", async () => {
    const replies = holdReplies();
    const store = makeStore([180], [0], 1);
    renderWith(store, <AiPanel />);
    await clickOn('ai-play-toggle'); // the AI, second, is to move
    await clickOn('ai-color-first');
    await run(() => replies[0].resolve({ moves: [200] }));
    expect(line(store)).toEqual([180]);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('ai-thinking')).toBeNull();
    expect(requestMove).toHaveBeenCalledTimes(1);
  });

  test("changing the AI's colour leaves a running Hint alone", async () => {
    const replies = holdReplies();
    renderWith(makeStore([180, 181], [0, 0], 1), <AiPanel />);
    await clickOn('ai-play-toggle');
    await clickOn('ai-hint');
    await clickOn('ai-color-first');
    expect(cancel).not.toHaveBeenCalled();
    await run(() => replies[0].resolve({ moves: [200] }));
    expect(requestMove).toHaveBeenCalledTimes(2); // the AI's own turn follows the Hint
  });

  test('abandoning a Hint does not make the AI answer a position it already answered', async () => {
    const replies = holdReplies();
    const store = makeStore([180], [0], 1);
    renderWith(store, <AiPanel />);
    await clickOn('ai-play-toggle');
    await run(() => replies[0].resolve({ moves: [200] }));
    await clickOn('ai-hint');
    await run(() => store.dispatch(navPrev())); // back to the position the AI answered
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(requestMove).toHaveBeenCalledTimes(2); // the reply and the Hint, nothing more
    expect(screen.queryByTestId('ai-thinking')).toBeNull();
  });

  const dismissError = () =>
    act(async () => {
      fireEvent.click(within(screen.getByTestId('ai-error')).getByLabelText('Close'));
    });

  test.each([
    ['an illegal reply', (reply) => reply.resolve({ moves: [180] })],
    ['a crash', (reply) => reply.reject(Object.assign(new Error('boom'), { workerCrashed: true }))],
  ])('dismissing the error after %s asks once more', async (_, fail) => {
    const replies = holdReplies();
    const store = makeStore([180], [0], 1);
    renderWith(store, <AiPanel />);
    await clickOn('ai-play-toggle');
    await run(() => fail(replies[0]));
    expect(requestMove).toHaveBeenCalledTimes(1);

    await dismissError();
    expect(requestMove).toHaveBeenCalledTimes(2);
    await run(() => fail(replies[1]));
    expect(requestMove).toHaveBeenCalledTimes(2); // no loop: the error waits for the user again

    await dismissError();
    await run(() => replies[2].resolve({ moves: [200] }));
    expect(line(store)).toEqual([180, 200]);
    expect(screen.queryByTestId('ai-error')).toBeNull();
  });

  test("dismissing a failed Hint's error does not make the AI answer an answered position", async () => {
    const replies = holdReplies();
    const store = makeStore([180], [0], 1);
    renderWith(store, <AiPanel />);
    await clickOn('ai-play-toggle');
    await run(() => replies[0].resolve({ moves: [200] }));
    await run(() => store.dispatch(navPrev()));
    await clickOn('ai-hint');
    await run(() => replies[1].reject(new Error('boom')));
    await dismissError();
    expect(requestMove).toHaveBeenCalledTimes(2);
  });

  test('an exception while the reply is applied surfaces as an error and unlocks the board', async () => {
    const replies = holdReplies();
    const failOnMove = () => (next) => (action) => {
      if (applyMove.match(action)) throw new Error('the move could not be applied');
      return next(action);
    };
    const store = makeStore([180], [0], 1, failOnMove);
    renderWith(store, <AiPanel />);
    await clickOn('ai-play-toggle');
    await run(() => replies[0].resolve({ moves: [200] }));
    expect(store.getState().ai.status).toBe('error');
    expect(screen.queryByTestId('ai-thinking')).toBeNull();
    expect(screen.getByTestId('ai-error').textContent).toMatch(/could not be applied/);
    expect(requestMove).toHaveBeenCalledTimes(1);
  });
});
