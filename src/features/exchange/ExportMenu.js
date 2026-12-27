// Export menu (P3 Task 5): a self-contained button+menu bound to the ACTIVE tab (no props
// required) so the same component can be dropped in at multiple entry points
// (GameHeaderBar, TreeView) per the brief. Offers all three formats regardless of tab kind
// ("SGF (analysis tree)" preserves the full branching tree; "SGF (game)"/"PGN" want a linear
// move list + a GameHeader — for an 'analysis'/'scratch' tab that header is just {game}, for
// a 'game' tab it's read through useDocument, since docSlice tabs never persist the raw header.
//
// PGN always exports mainline(tree) — never the full tree — matching spec §12 (an analysis's
// PGN is mainline-only; PGN has no branch representation to begin with, so this also governs
// the 'game'/'scratch' cases uniformly).
//
// Download: Blob + temporary <a download> click (client-side, no server round trip). jsdom has
// no native URL.createObjectURL, so callers/tests must stub it (see export.test.js).
import { useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import Button from '@mui/material/Button';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Snackbar from '@mui/material/Snackbar';
import Alert from '@mui/material/Alert';

import { mainline } from '../../model/gameTree';
import { exportAnalysisSgf, exportGameSgf } from '../../export/sgf';
import { exportGamePgn } from '../../export/pgn';
import { recordFromServer } from '../../export/gameRecord';
import useDocument from '../../documents/useDocument';
import { documentRefOfTab, documentTabId } from '../../documents/documentRef';

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

// Filenames must survive a filesystem: strip path separators/colons (illegal or dangerous on
// most OSes) and collapse whitespace so a title with spaces doesn't produce a quoting hazard.
export function sanitizeFilename(value) {
  const s = String(value == null ? '' : value).trim();
  if (!s) return 'export';
  const cleaned = s
    .replace(/[\\/:]/g, '-')
    .replace(/\s+/g, '_')
    .replace(/[^A-Za-z0-9._-]/g, '');
  return cleaned || 'export';
}

// `<name-or-players>-<date>.<ext>` per the brief's Interfaces block.
export function exportFilename(nameOrPlayers, dateStr, ext) {
  return `${sanitizeFilename(nameOrPlayers)}-${sanitizeFilename(dateStr)}.${ext}`;
}

export function downloadText(filename, content, mimeType = 'text/plain') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export default function ExportMenu({ label = 'Export', size } = {}) {
  const activeTab = useSelector((s) => s.docs.tabs.find((t) => t.id === s.docs.activeTabId) || null);
  const isGame = Boolean(activeTab && activeTab.kind === 'game');
  // Only games have a header; an analysis exports from its tab, so don't load it here.
  const ref = isGame ? documentRefOfTab(activeTab) : null;
  const { response } = useDocument(ref);
  // The last header received per game. A tab outlives its game on the server: once that is deleted
  // the refetch fails, but the tab can still be exported.
  const headersRef = useRef({});
  const headerKey = ref ? documentTabId(ref) : null;
  useEffect(() => {
    if (response) headersRef.current[headerKey] = response.header;
  }, [headerKey, response]);
  const [anchorEl, setAnchorEl] = useState(null);
  const [failure, setFailure] = useState(null); // {tabUid, message}

  if (!activeTab) return null;

  const open = (e) => setAnchorEl(e.currentTarget);
  const close = () => setAnchorEl(null);

  // For a 'game' tab the real GameHeader (players/site/event/date/...) only exists server-side;
  // the tab itself carries just title/game. For 'analysis'/'scratch' there's no such header at
  // all, so a minimal {game} stands in — the codecs already default every other field.
  const fetchedHeader = response ? response.header : headersRef.current[headerKey];
  const record = fetchedHeader ? recordFromServer(fetchedHeader) : { game: activeTab.game };
  const dataReady = !isGame || Boolean(fetchedHeader);
  const filenameBase = activeTab.title || 'export';
  // playDate is ISO UTC, so its first ten characters are the date the record carries.
  const dateStr = fetchedHeader?.playDate?.slice(0, 10) || todayIso();

  const runExport = (ext, buildContent) => {
    close();
    try {
      downloadText(exportFilename(filenameBase, dateStr, ext), buildContent());
      setFailure(null);
    } catch (e) {
      setFailure({ tabUid: activeTab.uid, message: `Could not export: ${e.message}` });
    }
  };

  const handleAnalysisSgf = () =>
    runExport('sgf', () =>
      exportAnalysisSgf({ name: activeTab.title, game: activeTab.game, tree: activeTab.tree })
    );
  const handleGameSgf = () => runExport('sgf', () => exportGameSgf(record, mainline(activeTab.tree)));
  const handlePgn = () => runExport('pgn', () => exportGamePgn(record, mainline(activeTab.tree)));

  return (
    <>
      <Button size={size} onClick={open}>
        {label}
      </Button>
      <Menu anchorEl={anchorEl} open={Boolean(anchorEl)} onClose={close}>
        <MenuItem onClick={handleAnalysisSgf}>SGF (analysis tree)</MenuItem>
        <MenuItem onClick={handleGameSgf} disabled={!dataReady}>
          SGF (game)
        </MenuItem>
        <MenuItem onClick={handlePgn} disabled={!dataReady}>
          PGN
        </MenuItem>
      </Menu>
      {failure?.tabUid === activeTab.uid && (
        <Snackbar open>
          <Alert severity="error" onClose={() => setFailure(null)}>
            {failure.message}
          </Alert>
        </Snackbar>
      )}
    </>
  );
}
