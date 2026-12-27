// Crash/anonymous-bounce recovery for unsaved analysis work (P3 Task 3).
//
// Each dirty (or anonymously-saved) tab is snapshotted to localStorage under
// `pentedb.recovery.<windowId>.<tabId>`, carrying the tree in WIRE form so it round-trips by
// structure (see gameTree toWire/fromWire). All windows share localStorage, so a window writes
// and clears only its own keys, and deletes another's snapshot only after offering it. Written on two triggers:
//   - an anonymous Save (the user must log in first, so we keep their work), and
//   - `beforeunload` for every dirty tab, logged in or not.
// Restored on the next visit (Workbench offers a restore dialog on mount), and cleared
// once the tab is persisted to the server or the user discards the restore offer.
import { toWire, fromWire } from '../../model/gameTree';

export const RECOVERY_PREFIX = 'pentedb.recovery.';

// One per page load. Not kept in sessionStorage: duplicating a browser tab copies that, and a
// reload needs no memory of it, because every snapshot found at startup is offered.
const WINDOW_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const keyOf = (tabId) => `${RECOVERY_PREFIX}${WINDOW_ID}.${tabId}`;

// localStorage may be absent (SSR) or throw (privacy mode / disabled) — recovery is a
// best-effort convenience, never a hard dependency, so every access is guarded.
function ls() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

// Snapshot one tab. `tab` is a docSlice tab ({ id, kind, title, game, gid?, aid?, tree }); the tree
// is serialized to wire form here so the stored value is plain JSON. `user` is whose work it is.
export function writeRecovery(tab, user) {
  const store = ls();
  if (!store || !tab || !tab.tree) return;
  try {
    store.setItem(
      keyOf(tab.id),
      JSON.stringify({
        id: tab.id,
        name: tab.title || '',
        game: tab.game,
        kind: tab.kind,
        gid: tab.gid,
        aid: tab.aid != null ? tab.aid : null,
        tree: toWire(tab.tree),
        user: user ?? undefined,
        ts: Date.now(),
      })
    );
  } catch {
    /* quota exceeded or disabled — drop the snapshot silently */
  }
}

function readEntry(store, key) {
  try {
    const entry = JSON.parse(store.getItem(key));
    return entry && entry.tree ? { ...entry, key } : null;
  } catch {
    return null; // corrupt
  }
}

function remove(store, key) {
  try {
    store.removeItem(key);
  } catch {
    /* ignore */
  }
}

// Forget this window's snapshot of a tab.
export function clearRecovery(tabId) {
  const store = ls();
  if (store) remove(store, keyOf(tabId));
}

// Delete a snapshot that was offered to the user, whichever window wrote it, unless that window
// has replaced it since.
export function discardRecovery(entry) {
  const store = ls();
  if (store && readEntry(store, entry.key)?.ts === entry.ts) remove(store, entry.key);
}

// The unsaved work of `tab` was snapshotted under `oldId`, before a save gave the tab its new id.
export function moveRecovery(oldId, tab) {
  const store = ls();
  const old = store && readEntry(store, keyOf(oldId));
  if (!old) return;
  clearRecovery(oldId);
  writeRecovery(tab, old.user);
}

// All recovery snapshots, newest first. Malformed entries are skipped rather than thrown.
export function readAllRecovery() {
  const store = ls();
  if (!store) return [];
  const out = [];
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i);
    if (!key || !key.startsWith(RECOVERY_PREFIX)) continue;
    const entry = readEntry(store, key);
    if (entry) out.push(entry);
  }
  return out.sort((a, b) => (b.ts || 0) - (a.ts || 0));
}

// The snapshots to offer to `user`: another user's stay stored, for when that user is back. Those
// without a user are offered to anyone: they are older than this field, or of an anonymous save.
export function recoveryFor(user) {
  return readAllRecovery().filter((e) => e.user == null || e.user === user);
}

// The restoreTab payloads that bring back `entries` (newest first). Two windows can have left
// snapshots with the same tab id: the newest gets that id, the others become new scratch tabs. So
// does a snapshot of a tab in `openTabs` with unsaved work: restoring it there would replace that work.
// Those come last, so that the id they are given is not one a later entry still claims.
export function tabsToRestore(entries, openTabs = []) {
  const unsaved = new Set(openTabs.filter((t) => t.dirty).map((t) => t.id));
  const originals = new Map();
  const copies = [];
  for (const entry of entries) {
    const content = { title: entry.name, game: entry.game, tree: fromWire(entry.tree) };
    if (originals.has(entry.id) || unsaved.has(entry.id)) {
      copies.push({ ...content, kind: 'scratch' });
    } else {
      originals.set(entry.id, {
        ...content,
        id: entry.id,
        // Snapshots written before games could be saved have no kind.
        kind: entry.kind ?? (entry.aid != null ? 'analysis' : 'scratch'),
        gid: entry.gid,
        aid: entry.aid ?? undefined,
      });
    }
  }
  return [...originals.values(), ...copies];
}
