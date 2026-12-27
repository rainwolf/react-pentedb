import { useState } from 'react';
import Button from '@mui/material/Button';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import AccountCircleIcon from '@mui/icons-material/AccountCircle';

import { usePingQuery } from '../../app/api';
import { loginUrl } from './access';

// Where pente.org's (non-SPA, session-cookie-setting) login page sends the browser back
// to on success: this app's own current URL, full same-origin navigation so the session
// cookie login.jsp sets is shared with this app.

// TopBar's login/account affordance: a "Log in" link while anonymous, or the user's name
// (opens a menu with Log out) once `/api/db/ping` reports a session. Logout hits the
// (non-SPA) /gameServer/logout endpoint, then refetches ping so the UI drops back to the
// login link — RTK Query's cache, not local state, is the source of truth throughout.
export default function UserMenu() {
  // AccessGate asks; this only reads. Were it to ask on mount too, a failed check would never settle:
  // the gate mounts this menu, whose request brings the Workbench back until it fails again.
  const { data, refetch } = usePingQuery(undefined, { refetchOnMountOrArgChange: false });
  const [anchorEl, setAnchorEl] = useState(null);
  const authName = data?.auth ?? null;

  if (!authName) {
    return (
      <Button color="inherit" href={loginUrl()}>
        Log in
      </Button>
    );
  }

  const open = Boolean(anchorEl);

  const handleLogout = async () => {
    setAnchorEl(null);
    try {
      await fetch('/gameServer/logout', { credentials: 'include' });
    } finally {
      refetch();
    }
  };

  return (
    <>
      <Button
        color="inherit"
        aria-haspopup="true"
        aria-expanded={open ? 'true' : undefined}
        startIcon={<AccountCircleIcon />}
        onClick={(e) => setAnchorEl(e.currentTarget)}
      >
        {authName}
      </Button>
      <Menu anchorEl={anchorEl} open={open} onClose={() => setAnchorEl(null)}>
        <MenuItem onClick={handleLogout}>Log out</MenuItem>
      </Menu>
    </>
  );
}
