// Title and tree of a new tab, for documents/documentRef.js and shell/routeSync.js. Keep this module
// a leaf: it may import only other leaves (the pure gameTree model), never the shell or a feature.
// An import cycle through it once left a module's factory unregistered on cold load, which showed as
// a blank first render ("factory is undefined").
import { createTree, addMove } from '../model/gameTree';

export function gameTitle(header) {
  if (!header) return 'Game';
  const p1 = header.player1 && header.player1.name;
  const p2 = header.player2 && header.player2.name;
  if (p1 && p2) return `${p1} vs ${p2}`;
  if (p1 || p2) return p1 || p2;
  return header.gid != null ? `Game ${header.gid}` : 'Game';
}

export function buildTreeFromMoves(moves) {
  let tree = createTree();
  let path = [];
  for (const m of moves) {
    ({ tree, path } = addMove(tree, path, m));
  }
  return { tree, path };
}
