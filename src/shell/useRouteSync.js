// Runs routeSync against the router and the store.
import { useEffect, useRef, useState } from 'react';
import { useSelector, useStore } from 'react-redux';
import { useLocation, useNavigate } from 'react-router-dom';
import { activateTab, navTo, openTab } from '../model/docSlice';
import { documentTabId, toTab } from '../documents/documentRef';
import useDocument from '../documents/useDocument';
import { DEFAULT_GAME, START, syncStep } from './routeSync';

// -> the error of the document the URL points at, or null. Such a document never gets a tab, so
// the caller has to show it.
export default function useRouteSync() {
  const store = useStore();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const docs = useSelector((s) => s.docs);

  const memoryRef = useRef(START);
  // Mirrors memory.loading, so that a load renders. The first render asks right away.
  const [loading, setLoading] = useState(() => syncStep(START, pathname, docs).memory.loading);
  const { response, error } = useDocument(loading);

  useEffect(() => {
    // The live store, not this render's docs: StrictMode runs this twice, and the second run has
    // to see what the first one dispatched.
    const { memory, action } = syncStep(memoryRef.current, pathname, store.getState().docs);
    memoryRef.current = memory;
    setLoading(memory.loading); // performs 'load'

    if (action?.type === 'navigate') navigate(action.path, { replace: action.replace });
    if (action?.type === 'open') store.dispatch(openTab(action.tab));
    if (action?.type === 'activate') {
      store.dispatch(activateTab(action.tabId));
      if (action.cursorPath) store.dispatch(navTo(action.cursorPath));
    }
    // The response is for the `loading` of this render; the step may have moved on from it.
    if (response && memory.loading && documentTabId(memory.loading) === documentTabId(loading)) {
      store.dispatch(openTab(toTab(loading, response, DEFAULT_GAME)));
    }
  }, [pathname, docs, loading, response, navigate, store]);

  return error;
}
