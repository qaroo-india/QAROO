import type { AccountType, Permission } from '@ims/shared';
import { ShieldOff } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { firstAllowedPath, isExternalPath } from '@/app/navigation';
import { EmptyState, LoadingBlock } from '@/components/ui/Feedback';
import { useAuth } from './AuthProvider';
import { ChangePasswordPage } from './ChangePasswordPage';

/** Signed-in users only; a temporary password must be replaced first. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const location = useLocation();

  if (auth.status === 'loading') return <LoadingBlock label="Loading your workspace…" className="min-h-dvh" />;
  if (auth.status === 'anonymous') {
    const next = `${location.pathname}${location.search}`;
    // Candidate and interviewer pages sign in through the Interview Portal's page.
    const page = /^\/(candidate|interviews)(?:\/|$)/.test(location.pathname) ? '/interview/login' : '/login';
    return <Navigate to={next === '/' ? page : `${page}?next=${encodeURIComponent(next)}`} replace />;
  }
  if (auth.user?.mustChangePassword) return <ChangePasswordPage />;
  return <>{children}</>;
}

/**
 * Page-level permission gate. The server refuses the data anyway; this shows a
 * clear "no access" state instead of a page full of 403 errors.
 */
export function RequirePermission({ permission, children }: { permission: Permission; children: ReactNode }) {
  const auth = useAuth();
  // A student or candidate who follows a staff link lands back in their portal.
  if (auth.accountType === 'student') return <Navigate to="/portal" replace />;
  if (auth.accountType === 'candidate') return <Navigate to="/candidate" replace />;
  if (auth.accountType === 'spoc') return <Navigate to="/spoc" replace />;
  if (!auth.can(permission)) {
    return (
      <EmptyState
        icon={ShieldOff}
        title="You don't have access to this page"
        description={`It needs the "${permission}" permission. Ask the institute owner if you need it.`}
      />
    );
  }
  return <>{children}</>;
}

/**
 * "/" is home: the executive dashboard for the team (when permitted), the
 * teaching home for faculty, and the portal for students.
 */
export function HomeGate({ children, faculty }: { children: ReactNode; faculty: ReactNode }) {
  const auth = useAuth();
  if (auth.accountType === 'student') return <Navigate to="/portal" replace />;
  if (auth.accountType === 'candidate') return <Navigate to="/candidate" replace />;
  if (auth.accountType === 'spoc') return <Navigate to="/spoc" replace />;
  if (auth.accountType === 'faculty') return <>{faculty}</>;
  if (!auth.can('reports:read')) {
    const path = firstAllowedPath(auth.viewer);
    // Someone whose work is the website (content manager, HR) starts in its admin.
    return isExternalPath(path) ? <LeaveApp to={path} /> : <Navigate to={path} replace />;
  }
  return <>{children}</>;
}

/** A full page load to another page of the site (outside this app's router). */
function LeaveApp({ to }: { to: string }) {
  useEffect(() => {
    window.location.replace(to);
  }, [to]);
  return <LoadingBlock label="Opening…" className="min-h-dvh" />;
}

/** The Super Admin console: owners only (the server refuses everyone else too). */
export function RequireOwner({ children }: { children: ReactNode }) {
  const auth = useAuth();
  if (!auth.isOwner) {
    return <EmptyState icon={ShieldOff} title="This page is for the Super Admin" description="Ask the institute owner if you need something changed here." />;
  }
  return <>{children}</>;
}

/** Pages for one kind of account (the student portal, the back office). */
export function RequireAccount({ types, children }: { types: AccountType[]; children: ReactNode }) {
  const auth = useAuth();
  if (!types.includes(auth.accountType)) {
    if (auth.accountType === 'student') return <Navigate to="/portal" replace />;
    if (auth.accountType === 'candidate') return <Navigate to="/candidate" replace />;
    if (auth.accountType === 'spoc') return <Navigate to="/spoc" replace />;
    if (types.includes('spoc')) {
      return <EmptyState icon={ShieldOff} title="This page is for SPOC accounts" description="Admins manage SPOC accounts and tests from Admin Addon (SPOC)." />;
    }
    return types.includes('candidate') ? (
      <EmptyState icon={ShieldOff} title="This page is for job candidates" description="Staff see applications, interviews and results in the website admin under Job applications." />
    ) : (
      <EmptyState icon={ShieldOff} title="This page is for students" description="Staff see the same information from the student's profile." />
    );
  }
  return <>{children}</>;
}
