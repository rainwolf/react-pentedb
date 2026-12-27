// The document hooks against the real API slice, one table over the three document kinds.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { Provider } from 'react-redux';
import { renderHook, waitFor, act, cleanup } from '@testing-library/react';

import { api } from '../../app/api';
import { closeTab } from '../../model/docSlice';
import { mainline } from '../../model/gameTree';
import { documentTabId } from '../documentRef';
import useDocument from '../useDocument';
import useOpenDocument from '../useOpenDocument';
import { stubServer, makeStore, notFound } from './stubServer';

const gameResponse = (id) => ({
  header: { gid: id, game: 1, player1: { name: `White${id}` }, player2: { name: `Black${id}` }, winner: 1, playDate: '2020-01-01T00:00:00Z' },
  moves: [180, 200 + id],
});
const KINDS = [
  { kind: 'archive', endpoint: 'game', path: (id) => `/api/db/games/${id}`, response: gameResponse, title: (id) => `White${id} vs Black${id}` },
  { kind: 'personal', endpoint: 'collectionGame', path: (id) => `/api/db/collection/${id}`, response: gameResponse, title: (id) => `White${id} vs Black${id}` },
  {
    kind: 'analysis',
    endpoint: 'analysis',
    path: (id) => `/api/db/analyses/${id}`,
    response: (id) => ({ aid: id, name: `Line ${id}`, game: 1, tree: { v: 1, root: { m: null, kids: [{ m: 180, kids: [{ m: 200 + id }] }] } } }),
    title: (id) => `Line ${id}`,
  },
];

let server;
let store;
const wrapper = ({ children }) => <Provider store={store}>{children}</Provider>;
beforeEach(() => {
  server = stubServer();
  store = makeStore();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe.each(KINDS)('$kind', ({ kind, endpoint, path, response, title }) => {
  const ref = (id) => ({ kind, id });
  const tabId = (id) => documentTabId(ref(id));
  const docs = () => store.getState().docs;
  const tabIds = () => docs().tabs.map((t) => t.id);
  const expectTab = (id) => {
    const tab = docs().tabs.find((t) => t.id === tabId(id));
    expect(tab.title).toBe(title(id));
    expect(mainline(tab.tree)).toEqual([180, 200 + id]);
  };

  describe('useDocument', () => {
    const renderDocument = (initial) => renderHook(({ r }) => useDocument(r), { wrapper, initialProps: { r: initial } });

    test('no reference: nothing requested, nothing pending', () => {
      const { result } = renderDocument(null);
      expect(result.current).toEqual({ response: undefined, isPending: false, error: null });
      expect(server.count(path(1))).toBe(0);
    });

    test('the previous reference response is never exposed for the next one', async () => {
      server.reply(path(1), response(1));
      const release = server.hold(path(2));
      const { result, rerender } = renderDocument(ref(1));
      expect(result.current).toEqual({ response: undefined, isPending: true, error: null });
      await waitFor(() => expect(result.current).toEqual({ response: response(1), isPending: false, error: null }));

      rerender({ r: ref(2) });
      await waitFor(() => expect(server.count(path(2))).toBe(1));
      expect(result.current).toEqual({ response: undefined, isPending: true, error: null });

      release(response(2));
      await waitFor(() => expect(result.current.response).toEqual(response(2)));
    });

    test('an error is not carried over to the next reference', async () => {
      server.reply(path(1), notFound('Gone'), 404);
      server.hold(path(2));
      const { result, rerender } = renderDocument(ref(1));
      await waitFor(() => expect(result.current.error).toMatchObject({ status: 404 }));
      expect(result.current.isPending).toBe(false);

      rerender({ r: ref(2) });
      await waitFor(() => expect(server.count(path(2))).toBe(1));
      expect(result.current).toEqual({ response: undefined, isPending: true, error: null });
    });

    test('a response carrying another id is never exposed', async () => {
      server.reply(path(1), response(2));
      const { result } = renderDocument(ref(1));
      await waitFor(() => expect(server.count(path(1))).toBe(1));
      await act(() => new Promise((r) => setTimeout(r, 20)));
      expect(result.current.response).toBeUndefined();
    });

    test('its own retained response is withheld during a refetch', async () => {
      server.reply(path(1), response(1));
      const { result } = renderDocument(ref(1));
      await waitFor(() => expect(result.current.response).toEqual(response(1)));

      const release = server.hold(path(1));
      act(() => {
        store.dispatch(api.endpoints[endpoint].initiate(1, { forceRefetch: true, subscribe: false }));
      });
      await waitFor(() => expect(result.current).toEqual({ response: undefined, isPending: true, error: null }));
      release(notFound('Gone'), 404);
      await waitFor(() => expect(result.current.error).toMatchObject({ status: 404 }));
      expect(result.current.response).toBeUndefined();
    });
  });

  describe('useOpenDocument', () => {
    // `routed` stands for the route loader: a second reader that keeps a failed entry cached.
    const renderOpener = (routed = null) =>
      renderHook(() => {
        useDocument(routed);
        return useOpenDocument();
      }, { wrapper });

    test('fresh open: reports the tab being opened, then opens it', async () => {
      const release = server.hold(path(1));
      const { result } = renderOpener();
      act(() => result.current.open(ref(1), 1));
      expect(result.current.openingId).toBe(tabId(1));
      expect(tabIds()).toEqual([]);

      release(response(1));
      await waitFor(() => expect(docs().activeTabId).toBe(tabId(1)));
      expectTab(1);
      expect(result.current.openingId).toBeNull();
      expect(result.current.error).toBeNull();
    });

    test('already open: activates the tab without a request, and drops a load in flight', async () => {
      server.reply(path(1), response(1));
      const { result } = renderOpener();
      act(() => result.current.open(ref(1), 1));
      await waitFor(() => expect(tabIds()).toEqual([tabId(1)]));

      const release = server.hold(path(2));
      act(() => result.current.open(ref(2), 1));
      await waitFor(() => expect(server.count(path(2))).toBe(1));
      act(() => result.current.open(ref(1), 1));
      expect(result.current.openingId).toBeNull();

      await act(async () => {
        release(response(2));
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(tabIds()).toEqual([tabId(1)]);
      expect(server.count(path(1))).toBe(1);
    });

    test('previous response retained: the second document opens with its own content', async () => {
      server.reply(path(1), response(1));
      const { result } = renderOpener();
      act(() => result.current.open(ref(1), 1));
      await waitFor(() => expect(tabIds()).toEqual([tabId(1)]));
      act(() => { store.dispatch(closeTab(tabId(1))); });

      const release = server.hold(path(2));
      act(() => result.current.open(ref(2), 1));
      await waitFor(() => expect(server.count(path(2))).toBe(1));
      expect(tabIds()).toEqual([]);
      release(response(2));
      await waitFor(() => expect(tabIds()).toEqual([tabId(2)]));
      expectTab(2);
    });

    test('failure then retry: the cached error stays hidden until the new request settles', async () => {
      server.reply(path(1), notFound('Gone'), 404);
      const { result } = renderOpener(ref(1));
      await waitFor(() => expect(server.count(path(1))).toBe(1));
      await act(() => new Promise((r) => setTimeout(r, 20)));

      act(() => result.current.open(ref(1), 1));
      expect(result.current.error).toBeNull();
      await waitFor(() => expect(result.current.error).toMatchObject({ status: 404 }));
      expect(server.count(path(1))).toBe(2);
      expect(result.current.openingId).toBeNull();
      expect(tabIds()).toEqual([]);

      const release = server.hold(path(1));
      act(() => result.current.open(ref(1), 1));
      await waitFor(() => expect(server.count(path(1))).toBe(3));
      expect(result.current.error).toBeNull();
      expect(result.current.openingId).toBe(tabId(1));

      release(response(1));
      await waitFor(() => expect(tabIds()).toEqual([tabId(1)]));
      expectTab(1);
      expect(result.current.error).toBeNull();
    });

    test('second click while the first loads: only the last one opens', async () => {
      const release1 = server.hold(path(1));
      const release2 = server.hold(path(2));
      const { result } = renderOpener();
      act(() => result.current.open(ref(1), 1));
      await waitFor(() => expect(server.count(path(1))).toBe(1));
      act(() => result.current.open(ref(2), 1));
      expect(result.current.openingId).toBe(tabId(2));

      await act(async () => {
        release1(response(1));
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(tabIds()).toEqual([]);
      release2(response(2));
      await waitFor(() => expect(tabIds()).toEqual([tabId(2)]));
      expectTab(2);
    });
  });
});
