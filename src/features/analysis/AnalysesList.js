// "My analyses" left-panel tab (P3 Task 3): the signed-in user's saved analyses. Each row
// opens the analysis as a docSlice tab (fetching its tree on demand), delete asks for
// confirmation then hits useDeleteAnalysisMutation (which invalidates the Analyses list tag
// so this list refetches). Anonymous users get a sign-in hint instead of a list.
//
// Auth is read via usePingQuery (UserMenu's precedent); the list query is skipped while
// anonymous so no 401 is fired.
import { useState } from 'react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemText from '@mui/material/ListItemText';
import IconButton from '@mui/material/IconButton';
import CircularProgress from '@mui/material/CircularProgress';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import Button from '@mui/material/Button';

import { usePingQuery, useAnalysesQuery, useDeleteAnalysisMutation } from '../../app/api';
import useOpenDocument from '../../documents/useOpenDocument';
import { variantKey } from '../../board/boardGeometry';
import PanelError from '../../shell/PanelError';

function updatedLabel(updated) {
  if (updated == null) return '';
  const d = new Date(updated);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString();
}

export default function AnalysesList() {
  const { data: ping } = usePingQuery();
  const authName = ping?.auth ?? null;
  const { data, isLoading, isError, error } = useAnalysesQuery(undefined, { skip: !authName });
  const [deleteAnalysis, { isLoading: deleting }] = useDeleteAnalysisMutation();
  const [confirm, setConfirm] = useState(null); // { aid, name } pending deletion
  const { open, error: openError } = useOpenDocument();

  if (!authName) {
    return (
      <Box sx={{ p: 2 }}>
        <Typography variant="subtitle2" gutterBottom>
          My analyses
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Log in to see and save your analyses.
        </Typography>
      </Box>
    );
  }

  const analyses = (data && data.analyses) || [];

  const runDelete = async () => {
    if (!confirm) return;
    try {
      await deleteAnalysis(confirm.aid).unwrap();
    } catch {
      /* leave the list as-is; the tag stays valid so nothing vanished */
    } finally {
      setConfirm(null);
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'auto' }}>
      <Box sx={{ px: 2, pt: 1 }}>
        <Typography variant="subtitle2">My analyses</Typography>
      </Box>
      {isLoading && (
        <Box sx={{ display: 'flex', justifyContent: 'center', p: 2 }}>
          <CircularProgress size={18} />
        </Box>
      )}
      <PanelError error={error || openError} />
      {!isLoading && !isError && analyses.length === 0 && (
        <Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 1 }}>
          No saved analyses yet.
        </Typography>
      )}
      <List dense disablePadding>
        {analyses.map((a) => (
          <ListItem
            key={a.aid}
            disablePadding
            secondaryAction={
              <IconButton
                edge="end"
                size="small"
                aria-label={`Delete ${a.name || 'analysis'}`}
                onClick={() => setConfirm({ aid: a.aid, name: a.name })}
              >
                <DeleteOutlineIcon fontSize="small" />
              </IconButton>
            }
          >
            <ListItemButton onClick={() => open({ kind: 'analysis', id: a.aid })}>
              <ListItemText
                primary={a.name || '(untitled)'}
                secondary={`${variantKey(a.game)}${updatedLabel(a.updated) ? ` · ${updatedLabel(a.updated)}` : ''}`}
                primaryTypographyProps={{ noWrap: true }}
              />
            </ListItemButton>
          </ListItem>
        ))}
      </List>

      <Dialog open={!!confirm} onClose={() => setConfirm(null)} aria-labelledby="delete-analysis-title">
        <DialogTitle id="delete-analysis-title">Delete analysis?</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            Delete “{confirm ? confirm.name || '(untitled)' : ''}”? This cannot be undone.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirm(null)}>Cancel</Button>
          <Button onClick={runDelete} color="error" variant="contained" disabled={deleting}>
            Delete
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
