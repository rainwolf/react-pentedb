// Test-only: jsdom under this vitest config ships without a Storage implementation, and recovery is
// built on one. Importing this file installs a minimal in-memory localStorage.
if (!window.localStorage) {
  const map = new Map();
  const storage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    clear: () => { map.clear(); },
    key: (i) => (Array.from(map.keys())[i] ?? null),
    get length() { return map.size; },
  };
  Object.defineProperty(window, 'localStorage', { value: storage, configurable: true });
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
}
