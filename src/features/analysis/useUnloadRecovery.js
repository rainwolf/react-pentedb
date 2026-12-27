// Snapshots every dirty tab when the page unloads, so that a reload, or leaving to log in or to
// subscribe, never loses unsaved work; the Workbench offers it back on the next visit.
//
// Mounted by AccessGate and not by the Workbench: the gate replaces the Workbench when access ends,
// while the tabs, and the links that leave the page, are still there.
import { useEffect, useRef } from 'react';
import { useStore } from 'react-redux';

import { writeRecovery } from './recovery';

export default function useUnloadRecovery(authName) {
  const store = useStore();
  // After a logout the tabs are still the work of the user who was logged in.
  const user = useRef(null);
  useEffect(() => {
    if (authName) user.current = authName;
  }, [authName]);
  useEffect(() => {
    // Reads the store at unload time, so a dispatch that lands after the last render is included.
    const onBeforeUnload = () => {
      for (const t of store.getState().docs.tabs) {
        if (t.dirty) writeRecovery(t, user.current);
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [store]);
}
