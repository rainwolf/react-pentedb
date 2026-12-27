// GameAnalysisPanel — the Review tab. Runs the engine over the active tab's mainline (on
// request), then lists the moves where a player's position clearly got worse. The run lives in
// runController (module-level); this component only starts/cancels it and renders the slice.
import { useMemo } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import Alert from '@mui/material/Alert';
import LinearProgress from '@mui/material/LinearProgress';

import { navTo } from '../../model/docSlice';
import { mainline } from '../../model/gameTree';
import { setThreatToggle } from '../../app/uiSlice';
import { gridSizeForGame } from '../../board/boardGeometry';
import { formatMove } from '../../export/coords';
import { getAiCapability } from '../ai/aiClient';
import { selectGameAnalysis, setLevel } from './gameAnalysisSlice';
import { startRun, cancelRun } from './runController';

const ANALYSABLE = new Set([1, 2, 3, 4, 11, 12, 15, 16, 25, 26]);
const COLOUR = { 1: 'White', 2: 'Black' };
const MIN_MOVES = 4;

function kindText(flag) {
  if (flag.kind === 'missed-win') return 'missed a forced win';
  if (flag.kind === 'allows-win') return 'lets ' + COLOUR[3 - flag.mover] + ' force a win';
  if (flag.kind === 'loses') return 'loses the game on the spot';
  return 'position went from ' + flag.from + ' to ' + flag.to;
}

const selectActiveTab = (state) => state.docs.tabs.find((t) => t.id === state.docs.activeTabId) || null;

export default function GameAnalysisPanel() {
  const dispatch = useDispatch();
  const tab = useSelector(selectActiveTab);
  const ga = useSelector(selectGameAnalysis);

  const game = tab ? tab.game : null;
  const tree = tab ? tab.tree : null;
  const line = useMemo(() => (tree ? mainline(tree) : []), [tree]);
  const sig = game != null ? game + ':' + line.join('-') : null;

  if (!tab) return null;
  if (!ANALYSABLE.has(game) || !getAiCapability(game).supported) {
    return (
      <Box sx={{ p: 2 }}>
        <Typography data-testid="ga-unsupported" variant="body2">
          Analysis is not available for this variant.
        </Typography>
      </Box>
    );
  }
  if (line.length < MIN_MOVES) {
    return (
      <Box sx={{ p: 2 }}>
        <Typography data-testid="ga-too-short" variant="body2">
          Too few moves to analyse.
        </Typography>
      </Box>
    );
  }

  const size = gridSizeForGame(game);
  const mine = ga.sig === sig; // results/progress belong to this exact game
  const running = mine && ga.status === 'running';
  const done = mine && ga.status === 'done';

  const onRun = () => startRun(dispatch, { game, line, level: ga.level, sig, tabUid: tab.uid });
  const onFlag = (flag) => {
    dispatch(navTo(Array(flag.ply + 1).fill(0)));
    const ex = ga.explanations[flag.ply];
    for (const kind of (ex && ex.threatKinds) || []) {
      dispatch(setThreatToggle({ player: 3 - flag.mover, kind, value: true }));
    }
  };

  return (
    <Box sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
      {running ? (
        <Box>
          <Typography data-testid="ga-progress" variant="body2">
            {'Analyzing… ' + ga.progress.done + '/' + ga.progress.total + ' positions'}
          </Typography>
          <LinearProgress
            variant="determinate"
            value={ga.progress.total ? (100 * ga.progress.done) / ga.progress.total : 0}
            sx={{ my: 1 }}
          />
          <Button data-testid="ga-cancel" size="small" onClick={() => cancelRun(dispatch)}>
            Cancel
          </Button>
        </Box>
      ) : (
        <>
          <TextField
            select
            size="small"
            label="Depth"
            value={ga.level}
            onChange={(e) => dispatch(setLevel(Number(e.target.value)))}
            SelectProps={{ native: true }}
            inputProps={{ 'data-testid': 'ga-level' }}
          >
            <option value={4}>Normal</option>
            <option value={6}>Deeper</option>
          </TextField>
          {ga.level === 6 && (
            <Typography variant="caption" color="text.secondary">
              Deeper analysis can take 10-20 minutes.
            </Typography>
          )}
          <Button data-testid="ga-run" variant="contained" onClick={onRun}>
            {done && ga.resultLevel === ga.level ? 'Analyze again' : 'Analyze game'}
          </Button>
        </>
      )}
      {mine && ga.status === 'error' && <Alert severity="error">{ga.error}</Alert>}
      {mine && ga.status === 'cancelled' && <Typography variant="body2">Analysis cancelled.</Typography>}
      {done && ga.flags.length === 0 && (
        <Typography data-testid="ga-empty" variant="body2">
          No missed or allowed forced wins found.
        </Typography>
      )}
      {done && ga.flags.length > 0 && (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          {ga.flags.map((f) => {
            const ex = ga.explanations[f.ply];
            return (
              <Box
                key={f.ply}
                role="button"
                tabIndex={0}
                data-testid={'ga-flag-' + f.ply}
                onClick={() => onFlag(f)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onFlag(f);
                  }
                }}
                sx={{ cursor: 'pointer', p: 1, border: 1, borderColor: 'divider', borderRadius: 1, '&:hover': { bgcolor: 'action.hover' } }}
              >
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  {'Move ' + (f.ply + 1) + ' (' + COLOUR[f.mover] + ' ' + formatMove(f.played, size) + ') — ' + kindText(f)}
                </Typography>
                <Typography variant="body2">{'Better: ' + formatMove(f.best, size)}</Typography>
                {ex && ex.lines.map((l, i) => (
                  <Typography key={i} variant="caption" display="block" color="text.secondary">
                    {l}
                  </Typography>
                ))}
              </Box>
            );
          })}
        </Box>
      )}
    </Box>
  );
}
