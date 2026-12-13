// Game-analysis (Review panel) state. The run itself lives in runController.js (module-level,
// so it outlives the panel); this slice only mirrors it. Every run-scoped action carries the
// runId of the run that produced it and is ignored unless it is the current run's, so a late
// result from a cancelled/replaced run can never overwrite newer state.
import { createSlice } from '@reduxjs/toolkit';

const initialState = {
  status: 'idle', // 'idle' | 'running' | 'done' | 'error' | 'cancelled'
  level: 4,
  resultLevel: null, // level that produced the shown results
  runId: null,
  sig: null,
  progress: { done: 0, total: 0 },
  flags: [],
  explanations: {},
  error: null,
};

const current = (state, action) => state.runId != null && action.payload.runId === state.runId;

const slice = createSlice({
  name: 'gameAnalysis',
  initialState,
  reducers: {
    setLevel(state, action) {
      if (action.payload === 4 || action.payload === 6) state.level = action.payload;
    },
    started(state, action) {
      const { runId, sig, total, level } = action.payload;
      state.resultLevel = level == null ? null : level;
      state.status = 'running';
      state.runId = runId;
      state.sig = sig;
      state.progress = { done: 0, total: total || 0 };
      state.flags = [];
      state.explanations = {};
      state.error = null;
    },
    progressed(state, action) {
      if (!current(state, action) || state.status !== 'running') return;
      state.progress = { done: action.payload.done, total: action.payload.total };
    },
    finished(state, action) {
      if (!current(state, action) || state.status !== 'running') return;
      state.status = 'done';
      state.flags = action.payload.flags;
      state.explanations = action.payload.explanations;
    },
    failed(state, action) {
      if (!current(state, action) || state.status !== 'running') return;
      state.status = 'error';
      state.error = action.payload.msg || 'Analysis failed';
    },
    cancelled(state, action) {
      if (!current(state, action) || state.status !== 'running') return;
      state.status = 'cancelled';
    },
  },
});

export const { setLevel, started, progressed, finished, failed, cancelled } = slice.actions;
export const selectGameAnalysis = (state) => state.gameAnalysis || initialState;
export default slice.reducer;
