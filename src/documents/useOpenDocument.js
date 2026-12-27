// Opens documents from a list row. It works on the store, not the router: opening the tab lets
// Workbench's URL sync push the address, while navigating first would race that sync.
import { useEffect, useState } from 'react';
import { useDispatch, useStore } from 'react-redux';
import { openTab, activateTab } from '../model/docSlice';
import { documentTabId, toTab } from './documentRef';
import useDocument from './useDocument';

// -> {open(ref, fallbackGame), openingId, error}. openingId is the tab id being loaded (or null),
// error the last failed open. Only the last requested document opens.
export default function useOpenDocument() {
  const dispatch = useDispatch();
  const store = useStore();
  const [request, setRequest] = useState(null); // {ref, fallbackGame}
  const [openError, setOpenError] = useState(null);
  const { response, error } = useDocument(request && request.ref);

  // Reads the live store: the same document may have been opened elsewhere since the last render.
  const activateIfOpen = (id) => {
    if (!store.getState().docs.tabs.some((t) => t.id === id)) return false;
    dispatch(activateTab(id));
    return true;
  };

  useEffect(() => {
    if (!request || (!response && !error)) return;
    if (!activateIfOpen(documentTabId(request.ref))) {
      if (error) setOpenError(error);
      else dispatch(openTab(toTab(request.ref, response, request.fallbackGame)));
    }
    setRequest(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request, response, error]);

  const open = (ref, fallbackGame) => {
    setOpenError(null);
    setRequest(activateIfOpen(documentTabId(ref)) ? null : { ref, fallbackGame });
  };

  return { open, openingId: request ? documentTabId(request.ref) : null, error: openError };
}
