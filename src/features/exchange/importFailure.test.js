// An import that partly fails, on the real API slice so the errors have RTK Query's own shapes.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { Provider } from 'react-redux';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';

import { api } from '../../app/api';
import { exportGamePgn } from '../../export/pgn';
import { exportAnalysisSgf } from '../../export/sgf';
import { stubServer, makeStore } from '../../documents/__tests__/stubServer';
import ImportDialog, { runImport } from './ImportDialog';

const IMPORT = '/api/db/collection/import';
const ANALYSES = '/api/db/analyses';
const envelope = (code, message) => ({ error: { code, message } });
const imported = (n) => ({ imported: n, duplicates: [], errors: [] });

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

describe('runImport when a request fails', () => {
  const run = (rows) =>
    runImport(rows, {
      importGames: (arg) => store.dispatch(api.endpoints.importGames.initiate(arg)),
      saveAnalysis: (arg) => store.dispatch(api.endpoints.saveAnalysis.initiate(arg)),
    });
  const row = (id, mode) => ({
    id, mode, name: id, gameId: 1, moves: [180], header: {}, tree: { v: 1, root: { m: null } }, status: { ok: true },
  });
  const games = (n) => Array.from({ length: n }, (_, i) => row(`g${i}`, 'games'));
  const analyses = (...ids) => ids.map((id) => row(id, 'analysis'));

  test.each([
    ['400', [envelope('bad_request', 'invalid playDate'), 400], 'invalid playDate'],
    ['500', [envelope('server_error', 'import failed'), 500], 'import failed'],
    ['502 without the JSON envelope', ['Bad gateway', 502], 'Server error (502)'],
    ['a dropped connection', null, 'Could not reach the server'],
  ])('%s: fails that batch only and still sends the rest', async (_name, answer, reason) => {
    server.replyInTurn(IMPORT, [imported(200)], answer, [imported(3)]);
    server.reply(ANALYSES, { aid: 7 });
    const summary = await run([...games(403), ...analyses('a0')]);

    expect(summary).toMatchObject({ imported: 203, analysesSaved: 1, analysisErrors: [] });
    expect(summary.errors.map((e) => e.id)).toEqual(games(400).slice(200).map((r) => r.id));
    expect(new Set(summary.errors.map((e) => e.message))).toEqual(new Set([reason]));
    expect(server.count(IMPORT)).toBe(3);
  });

  test('401: keeps the count so far and sends nothing more', async () => {
    server.replyInTurn(IMPORT, [imported(200)], [envelope('unauthorized', 'login required'), 401]);
    const summary = await run([...games(401), ...analyses('a0')]);

    expect(summary).toMatchObject({ imported: 200, analysesSaved: 0 });
    expect(summary.errors).toHaveLength(201);
    expect(summary.errors[0]).toEqual({ id: 'g200', message: 'You are no longer signed in' });
    expect(summary.errors[200]).toEqual({ id: 'g400', message: 'Not sent, you are no longer signed in' });
    expect(summary.analysisErrors).toEqual([{ id: 'a0', message: 'Not sent, you are no longer signed in' }]);
    expect(server.count(IMPORT)).toBe(2);
    expect(server.count(ANALYSES)).toBe(0);
  });

  test('a failed analysis does not stop the next one, a 401 does', async () => {
    server.replyInTurn(ANALYSES, [envelope('too_large', 'tree too large'), 413], [{ aid: 8 }], [envelope('unauthorized', 'x'), 401]);
    const summary = await run(analyses('a0', 'a1', 'a2', 'a3'));

    expect(summary.analysesSaved).toBe(1);
    expect(summary.analysisErrors).toEqual([
      { id: 'a0', message: 'tree too large' },
      { id: 'a2', message: 'You are no longer signed in' },
      { id: 'a3', message: 'Not sent, you are no longer signed in' },
    ]);
    expect(server.count(ANALYSES)).toBe(3);
  });
});

test('the dialog shows what was imported, which rows failed and why', async () => {
  server.reply(IMPORT, envelope('server_error', 'import failed'), 500);
  server.replyInTurn(ANALYSES, [envelope('too_large', 'tree too large'), 413], [{ aid: 8 }]);
  render(
    <Provider store={store}>
      <ThemeProvider theme={createTheme()}>
        <ImportDialog open onClose={() => {}} />
      </ThemeProvider>
    </Provider>
  );
  const analysis = (name) =>
    new File([exportAnalysisSgf({ name, game: 1, tree: { v: 1, root: { m: null, kids: [{ m: 180 }] } } })], `${name}.sgf`);
  const game = exportGamePgn({ game: 1, player1: { name: 'Alice' }, player2: { name: 'Bob' } }, [180, 199]);
  fireEvent.change(document.querySelector('input[type="file"]'), {
    target: { files: [new File([game], 'game.pgn'), analysis('Big'), analysis('Small')] },
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Import (3)' }));

  expect(await screen.findByText('0 imported, 1 saved as analyses')).toBeTruthy();
  expect(screen.getByText('1 not imported:')).toBeTruthy();
  expect(screen.getByText('Alice vs Bob — import failed')).toBeTruthy();
  expect(screen.getByText('1 not saved as analyses:')).toBeTruthy();
  expect(screen.getByText('Big — tree too large')).toBeTruthy();
  expect(screen.queryByText(/Small/)).toBeNull();
});
