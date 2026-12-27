// A document is anything the workbench loads by server id. Its reference is
// {kind: 'archive' | 'personal' | 'analysis', id: positive integer}. Archive and personal games
// share a response shape but not an id space, so the kind always travels with the id.
import { fromWire } from '../model/gameTree';
import { buildTreeFromMoves, gameTitle } from '../shell/gameTab';

const TAB_ID_PREFIX = { archive: 'g:', personal: 'w:', analysis: 'a:' };

export function documentTabId(ref) {
  return `${TAB_ID_PREFIX[ref.kind]}${ref.id}`;
}

// The reference `tab` represents, or null for a scratch tab (or no tab).
export function documentRefOfTab(tab) {
  if (!tab) return null;
  if (tab.kind === 'analysis' && tab.aid != null) return { kind: 'analysis', id: tab.aid };
  if (tab.kind === 'game' && tab.gid != null) {
    const personal = tab.id === documentTabId({ kind: 'personal', id: tab.gid });
    return { kind: personal ? 'personal' : 'archive', id: tab.gid };
  }
  return null;
}

// The openTab payload for a loaded document: games open at their final move, analyses at the root.
export function toTab(ref, response, fallbackGame) {
  const id = documentTabId(ref);
  if (ref.kind === 'analysis') {
    return {
      id,
      kind: 'analysis',
      title: response.name || `Analysis ${ref.id}`,
      game: response.game || fallbackGame,
      aid: ref.id,
      tree: fromWire(response.tree),
      cursorPath: [],
    };
  }
  const { header, moves } = response;
  const { tree, path } = buildTreeFromMoves(moves || []);
  return {
    id,
    kind: 'game',
    title: gameTitle({ ...header, gid: ref.id }),
    game: header.game || fallbackGame,
    gid: ref.id,
    tree,
    cursorPath: path,
  };
}
