// Test-only backend for the real RTK Query slice: stubs fetch per pathname, so request timing,
// caching and retained data are RTK's own instead of a hand-written hook mock's guess.
// Undo with vi.unstubAllGlobals().
import { vi } from 'vitest';
import { configureStore } from '@reduxjs/toolkit';
import docsReducer from '../../model/docSlice';
import uiReducer from '../../app/uiSlice';
import { api } from '../../app/api';

const json = (body, status) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export const notFound = (message) => ({ error: { code: 'not_found', message } });

export function stubServer() {
  const RealRequest = globalThis.Request;
  // undici's Request rejects the slice's relative URLs under jsdom.
  vi.stubGlobal(
    'Request',
    class extends RealRequest {
      constructor(input, init) {
        super(typeof input === 'string' && input.startsWith('/') ? `http://localhost${input}` : input, init);
      }
    }
  );
  const handlers = new Map();
  const requests = [];
  vi.stubGlobal('fetch', (req) => {
    const { pathname } = new URL(req.url);
    requests.push({ pathname, method: req.method });
    const handler = handlers.get(pathname);
    return handler ? handler() : Promise.resolve(json(notFound('No stub'), 404));
  });
  return {
    reply(path, body, status = 200) {
      handlers.set(path, () => Promise.resolve(json(body, status)));
    },
    // One [body, status] per request, in order; null is a dropped connection.
    replyInTurn(path, ...answers) {
      handlers.set(path, () => {
        const answer = answers.shift();
        return answer ? Promise.resolve(json(answer[0], answer[1] ?? 200)) : Promise.reject(new TypeError('Failed to fetch'));
      });
    },
    // Keeps requests to `path` in flight until the returned function answers them.
    hold(path) {
      let release;
      const answer = new Promise((resolve) => {
        release = (body, status = 200) => resolve([body, status]);
      });
      handlers.set(path, () => answer.then(([body, status]) => json(body, status)));
      return release;
    },
    count: (path) => requests.filter((r) => r.pathname === path).length,
    methods: (path) => requests.filter((r) => r.pathname === path).map((r) => r.method),
  };
}

export function makeStore() {
  return configureStore({
    reducer: { docs: docsReducer, ui: uiReducer, [api.reducerPath]: api.reducer },
    middleware: (getDefault) => getDefault().concat(api.middleware),
  });
}
