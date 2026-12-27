// Dependency-free tab/title helpers shared by the shell (Workbench.js) and the
// feature panels (e.g. search/ResultsList.js). Extracted from Workbench.js to break a
// module-init cycle: Workbench.js lazy-imports the panels, and a panel importing these
// helpers back from Workbench.js formed Workbench -> ExplorerPanel/SearchPanel ->
// ResultsList -> Workbench. That cycle left one module's factory unregistered on cold
// load, which surfaced as a blank first render ("factory is undefined") that only a
// reload — warming the module cache — could paper over. Keep this module a leaf: it may
// only import other leaves (the pure gameTree model), never the shell or any feature.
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
