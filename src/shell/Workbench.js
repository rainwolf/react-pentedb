// The single routed component: the layout shell, save and recovery. Every route (see app/router.js)
// renders it; useRouteSync keeps the URL and the active docSlice tab together.
import React, { Suspense, useEffect, useState } from 'react';
import { useDispatch, useSelector, useStore } from 'react-redux';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Drawer from '@mui/material/Drawer';
import Tabs from '@mui/material/Tabs';
import Tab from '@mui/material/Tab';
import Typography from '@mui/material/Typography';
import SaveIcon from '@mui/icons-material/Save';

import { activateTab, closeTab, restoreTab } from '../model/docSlice';
import { fromWire } from '../model/gameTree';
import '../resources/board.css';

import useRouteSync from './useRouteSync';
import { useBreakpoint } from './responsive';
import { useThemeModeContext } from './theme';
import TopBar from './TopBar';
import PanelTabs from './PanelTabs';
import PanelSkeleton from './PanelSkeleton';
import PanelError from './PanelError';
import GameHeaderBar from '../features/viewer/GameHeaderBar';
import NavControls from '../features/viewer/NavControls';
import BoardPane from '../features/viewer/BoardPane';
import MoveStrip from '../features/viewer/MoveStrip';
import useKeyboardNav from '../features/viewer/useKeyboardNav';
import useSaveShortcut from '../features/analysis/useSaveShortcut';
import useAnalysisSave from '../features/analysis/useAnalysisSave';
import SaveDialog, { LoginPromptDialog, RecoveryDialog } from '../features/analysis/SaveDialog';
import { writeRecovery, clearRecovery, readAllRecovery } from '../features/analysis/recovery';

const ExplorerPanel = React.lazy(() => import('../features/explorer/ExplorerPanel'));
const SearchPanel = React.lazy(() => import('../features/search/SearchPanel'));
const AnalysesList = React.lazy(() => import('../features/analysis/AnalysesList'));
const AnalysisPanel = React.lazy(() => import('../features/analysis/AnalysisPanel'));
const AiPanel = React.lazy(() => import('../features/ai/AiPanel'));
const ThreatsPanel = React.lazy(() => import('../features/threats/ThreatsPanel'));
const GameAnalysisPanel = React.lazy(() => import('../features/gameAnalysis/GameAnalysisPanel'));

// Tool tab bars: labels size to their text (MUI's 90px minWidth cuts a 4th tab off the 320px
// panel) and still stretch to fill; if they ever stop fitting, the bar scrolls instead of clipping.
const fitTabsSx = { '& .MuiTab-root': { minWidth: 0, px: 1, flexGrow: 1 } };

export default function Workbench() {
  const dispatch = useDispatch();
  const bp = useBreakpoint();
  const [mode, toggleTheme] = useThemeModeContext();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [rightTab, setRightTab] = useState('explorer');
  const [mobileTab, setMobileTab] = useState('explorer');
  const [leftTab, setLeftTab] = useState('search');

  // ←/→/Home/End/↑/↓ step the active tab's cursor (spec §9); dispatches flow through the same
  // activePos -> URL-sync path as the NavControls buttons.
  useKeyboardNav();

  const docs = useSelector((s) => s.docs);
  const activeTab = docs.tabs.find((t) => t.id === docs.activeTabId) || null;

  // --- Save / recovery (P3 Task 3) ----------------------------------------------
  // useAnalysisSave owns the whole save flow (name dialog vs anonymous login prompt, POST
  // vs PUT, tab re-key); we just wire Ctrl/Cmd+S and the toolbar button to requestSave and
  // render the dialogs it drives.
  const { canSave, requestSave, saveDialog, loginPrompt } = useAnalysisSave();
  useSaveShortcut(requestSave);

  // Snapshot every dirty analysis/scratch tab on unload so a reload (or a bounce through
  // login) never loses in-progress work; offered back via the restore dialog next visit.
  // Reads the store directly at unload time (not a render-synced ref) so a dispatch that
  // lands between the last render and the unload is still captured.
  const reduxStore = useStore();
  useEffect(() => {
    const onBeforeUnload = () => {
      for (const t of reduxStore.getState().docs.tabs) {
        if (t.dirty && (t.kind === 'analysis' || t.kind === 'scratch')) writeRecovery(t);
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [reduxStore]);

  // Read once on mount: any snapshots left by a previous visit are offered for restore.
  const [recoveries, setRecoveries] = useState(() => readAllRecovery());
  const dismissRecovery = () => {
    recoveries.forEach((r) => clearRecovery(r.id));
    setRecoveries([]);
  };
  const restoreRecovery = () => {
    recoveries.forEach((r) => {
      // restoreTab is idempotent on id: it replaces an existing tab (the '/' default
      // scratch tab or a dirty-reloaded /a/:aid tab share the recovery's id) instead of
      // pushing a duplicate. See docSlice.restoreTab.
      dispatch(
        restoreTab({
          id: r.id,
          kind: r.aid != null ? 'analysis' : 'scratch',
          title: r.name,
          game: r.game,
          aid: r.aid != null ? r.aid : undefined,
          tree: fromWire(r.tree),
        })
      );
      clearRecovery(r.id);
    });
    setRecoveries([]);
  };

  const routeLoadError = useRouteSync();

  const handleActivate = (id) => dispatch(activateTab(id));
  const handleClose = (id) => dispatch(closeTab(id));

  // Center pane: tab strip, game header (captures/to-move), transport controls, the interactive
  // board, and the move strip. Each viewer piece reads the active position from docSlice itself.
  const centerColumn = (
    <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0, overflowY: 'auto', scrollbarGutter: 'stable' }}>
      <PanelTabs tabs={docs.tabs} activeTabId={docs.activeTabId} onActivate={handleActivate} onClose={handleClose} />
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1, py: 0.5, borderBottom: 1, borderColor: 'divider' }}>
        <Button
          size="small"
          startIcon={<SaveIcon fontSize="small" />}
          onClick={requestSave}
          disabled={!canSave}
          aria-label="Save analysis"
        >
          Save
        </Button>
        {activeTab && activeTab.dirty && (
          <Typography variant="caption" color="warning.main">
            Unsaved changes
          </Typography>
        )}
      </Box>
      {/* Without this the workbench would stay blank: a document that fails to load gets no tab. */}
      {routeLoadError && <PanelError error={routeLoadError} />}
      <GameHeaderBar />
      <NavControls />
      <BoardPane />
      <MoveStrip />
    </Box>
  );

  // Left-panel body: Search or the signed-in user's saved analyses (P3 Task 3). Shared by
  // the wide left rail and the medium drawer so both offer the same two tabs.
  const leftPanelBody = (
    <>
      <Tabs value={leftTab} onChange={(e, v) => setLeftTab(v)} variant="fullWidth">
        <Tab value="search" label="Search" />
        <Tab value="mine" label="My analyses" />
      </Tabs>
      <Box sx={{ flex: 1, overflow: 'auto' }}>
        <Suspense fallback={<PanelSkeleton />}>
          {leftTab === 'search' && <SearchPanel />}
          {leftTab === 'mine' && <AnalysesList />}
        </Suspense>
      </Box>
    </>
  );

  const leftPanel = (
    <Box sx={{ width: 280, flexShrink: 0, borderRight: 1, borderColor: 'divider', display: 'flex', flexDirection: 'column' }}>
      {leftPanelBody}
    </Box>
  );

  const rightPanel = (
    <Box sx={{ width: 320, flexShrink: 0, borderLeft: 1, borderColor: 'divider', display: 'flex', flexDirection: 'column' }}>
      <Tabs value={rightTab} onChange={(e, v) => setRightTab(v)} variant="scrollable" scrollButtons="auto" allowScrollButtonsMobile sx={fitTabsSx}>
        <Tab value="explorer" label="Explorer" />
        <Tab value="ai" label="AI" />
        <Tab value="threats" label="Threats" />
        <Tab value="review" label="Review" />
      </Tabs>
      <Box sx={{ flex: 1, overflow: 'auto' }}>
        <Suspense fallback={<PanelSkeleton />}>
          {rightTab === 'explorer' && <ExplorerPanel />}
          {rightTab === 'ai' && <AiPanel />}
          {rightTab === 'threats' && <ThreatsPanel />}
          {rightTab === 'review' && <GameAnalysisPanel />}
        </Suspense>
      </Box>
    </Box>
  );

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100vh' }}>
      <TopBar
        mode={mode}
        onToggleTheme={toggleTheme}
        showMenuButton={bp === 'medium'}
        onOpenDrawer={() => setDrawerOpen(true)}
      />
      <Box sx={{ flex: 1, display: 'flex', minHeight: 0 }}>
        {bp === 'wide' && leftPanel}
        {bp === 'medium' && (
          <Drawer anchor="left" open={drawerOpen} onClose={() => setDrawerOpen(false)}>
            <Box sx={{ width: 280, display: 'flex', flexDirection: 'column', height: '100%' }}>
              {leftPanelBody}
            </Box>
          </Drawer>
        )}
        {centerColumn}
        {(bp === 'wide' || bp === 'medium') && rightPanel}
      </Box>
      {bp === 'narrow' && (
        <Box sx={{ borderTop: 1, borderColor: 'divider', flexShrink: 0 }}>
          <Tabs value={mobileTab} onChange={(e, v) => setMobileTab(v)} variant="scrollable" scrollButtons="auto" allowScrollButtonsMobile sx={fitTabsSx}>
            <Tab value="explorer" label="Explorer" />
            <Tab value="games" label="Games" />
            <Tab value="analysis" label="Analysis" />
            <Tab value="saved" label="Saved" />
            <Tab value="ai" label="AI" />
            <Tab value="review" label="Review" />
          </Tabs>
          <Box sx={{ maxHeight: 240, overflow: 'auto' }}>
            <Suspense fallback={<PanelSkeleton />}>
              {mobileTab === 'explorer' && <ExplorerPanel />}
              {mobileTab === 'games' && <SearchPanel />}
              {mobileTab === 'analysis' && <AnalysisPanel />}
              {mobileTab === 'saved' && <AnalysesList />}
              {mobileTab === 'ai' && <AiPanel />}
              {mobileTab === 'review' && <GameAnalysisPanel />}
            </Suspense>
          </Box>
        </Box>
      )}

      <SaveDialog {...saveDialog} />
      <LoginPromptDialog {...loginPrompt} />
      <RecoveryDialog
        open={recoveries.length > 0}
        entries={recoveries}
        onRestore={restoreRecovery}
        onDismiss={dismissRecovery}
      />
    </Box>
  );
}
