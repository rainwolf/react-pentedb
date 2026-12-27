// The header an export needs, on the real API slice: it is refetched whenever the collection changes.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { Provider } from 'react-redux';
import { render, screen, fireEvent, waitFor, act, cleanup } from '@testing-library/react';

import { api } from '../../app/api';
import { openTab, activateTab } from '../../model/docSlice';
import { toTab } from '../../documents/documentRef';
import { stubServer, makeStore, notFound } from '../../documents/__tests__/stubServer';
import ExportMenu from './ExportMenu';

const PATH = '/api/db/collection/5';
const game = (gid) => ({
  header: { gid, game: 1, player1: { name: 'Alice' }, player2: { name: 'Bob' }, winner: 1, playDate: '2020-01-01T00:00:00Z' },
  moves: [180, 181],
});

let server;
let store;
beforeEach(() => {
  server = stubServer();
  store = makeStore();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const open = (id) => act(() => { store.dispatch(openTab(toTab({ kind: 'personal', id }, game(id), 1))); });
const disabled = (name) => screen.getByRole('menuitem', { name }).getAttribute('aria-disabled') === 'true';

describe('ExportMenu on a personal game deleted from the collection', () => {
  test('its header formats stay available, those of a game that never loaded do not', async () => {
    server.reply(PATH, game(5));
    open(5);
    render(<Provider store={store}><ExportMenu /></Provider>);
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(disabled('PGN')).toBe(false));

    server.replyInTurn(PATH, [{ ok: true }], [notFound('Gone'), 404]);
    await act(() => store.dispatch(api.endpoints.deleteCollectionGame.initiate(5)));
    await waitFor(() => expect(server.methods(PATH)).toEqual(['GET', 'DELETE', 'GET']));
    await waitFor(() => expect(api.endpoints.collectionGame.select(5)(store.getState()).isError).toBe(true));
    expect(disabled('PGN')).toBe(false);
    expect(disabled('SGF (game)')).toBe(false);

    open(6); // the stub answers 404
    await waitFor(() => expect(api.endpoints.collectionGame.select(6)(store.getState()).isError).toBe(true));
    expect(disabled('PGN')).toBe(true);

    act(() => { store.dispatch(activateTab('w:5')); });
    expect(disabled('PGN')).toBe(false);
  });
});
