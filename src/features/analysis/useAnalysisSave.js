// Save orchestration for the active document (P3 Task 3). Encapsulates the whole flow so
// the Workbench shell stays thin: it wires the Ctrl/Cmd+S shortcut and a Save button to
// `requestSave`, and renders <SaveDialog {...saveDialog}/> / <LoginPromptDialog {...loginPrompt}/>.
//
//   requestSave():
//     - no savable active tab       -> no-op
//     - anonymous                   -> snapshot the tab to recovery + open the login prompt
//     - logged in                   -> open the name dialog
//   confirmSave(name):
//     - POST (new) or PUT (has aid) via useSaveAnalysisMutation, then markSaved, which re-keys the
//       tab to `a:<aid>` on its first save, so further saves PUT and the URL becomes /a/<aid>.
//     - The user may cancel the dialog, switch tabs, edit or open another dialog while the request
//       is out, so the outcome goes to the tab and the dialog it was sent from, not the current ones.
//
// Auth is read via usePingQuery (UserMenu's precedent) so it shares the single ping cache.
import { useCallback, useState } from 'react';
import { useDispatch, useSelector, useStore } from 'react-redux';

import { usePingQuery, useSaveAnalysisMutation } from '../../app/api';
import { markSaved } from '../../model/docSlice';
import { toWire } from '../../model/gameTree';
import { variantKey } from '../../board/boardGeometry';
import { writeRecovery, clearRecovery, moveRecovery } from './recovery';

// A loaded game can only be saved once it was edited, and then as a new analysis.
const isSavable = (tab) => tab.kind !== 'game' || tab.dirty;

const findTab = (docs, uid) => docs.tabs.find((t) => t.uid === uid) || null;

export default function useAnalysisSave() {
  const dispatch = useDispatch();
  const store = useStore();
  const { data: ping } = usePingQuery();
  const authName = ping?.auth ?? null;
  const activeTab = useSelector(
    (s) => s.docs.tabs.find((t) => t.id === s.docs.activeTabId) || null
  );
  const [saveAnalysis, { isLoading: saving }] = useSaveAnalysisMutation();

  // {tabUid}, one object per opened dialog, or null.
  const [dialog, setDialog] = useState(null);
  const [failure, setFailure] = useState(null); // {dialog, error}
  const [loginOpen, setLoginOpen] = useState(false);
  const dialogTab = useSelector((s) => (dialog ? findTab(s.docs, dialog.tabUid) : null)) || activeTab;

  const canSave = !!activeTab && isSavable(activeTab);

  const requestSave = useCallback(() => {
    if (!activeTab || !isSavable(activeTab)) return;
    if (!authName) {
      writeRecovery(activeTab); // keep the work across the login bounce
      setLoginOpen(true);
      return;
    }
    // Asked again for the same tab, the open dialog stays: a save sent from it still reports to it.
    setDialog((current) => (current?.tabUid === activeTab.uid ? current : { tabUid: activeTab.uid }));
  }, [activeTab, authName]);

  const confirmSave = useCallback(
    async (name) => {
      const tab = dialog && findTab(store.getState().docs, dialog.tabUid);
      if (!tab) return;
      try {
        const { aid } = await saveAnalysis({
          aid: tab.aid,
          name,
          game: tab.game,
          tree: toWire(tab.tree),
        }).unwrap();
        dispatch(markSaved({ tab, aid, name }));
        const saved = findTab(store.getState().docs, tab.uid);
        if (saved?.dirty) moveRecovery(tab.id, saved);
        else if (saved) clearRecovery(tab.id);
        setDialog((current) => (current === dialog ? null : current));
      } catch (error) {
        setFailure({ dialog, error });
      }
    },
    [dialog, store, saveAnalysis, dispatch]
  );

  return {
    canSave,
    requestSave,
    saveDialog: {
      open: dialog !== null,
      name: dialogTab ? dialogTab.title : '',
      variant: dialogTab ? variantKey(dialogTab.game) : '',
      saving,
      error: dialog && failure?.dialog === dialog ? failure.error : null,
      onCancel: () => setDialog(null),
      onSave: confirmSave,
    },
    loginPrompt: {
      open: loginOpen,
      onCancel: () => setLoginOpen(false),
    },
  };
}
