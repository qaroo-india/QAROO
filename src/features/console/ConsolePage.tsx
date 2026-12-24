/**
 * The Super Admin console: central control of every person and every module.
 *
 *   Overview       accounts, roles, sign-ins in the last day, recent activity
 *   Users          everyone (staff, faculty, students, candidates): switch on/off,
 *                  roles, modules, extra and removed permissions, activity
 *   Roles          system roles (permissions editable) and custom roles
 *   Module access  people x modules
 *   Login history  every sign-in attempt and sign-out
 *   Inbox          requests and messages from everyone: reply, approve,
 *                  reject, resolve (?tab=inbox&request=<id> opens one)
 *
 * Every change goes through the server, which enforces the same rules (and
 * audits each change); this page only presents them. Owners only.
 */

import { ACCOUNT_TYPE_LABELS, MODULE_LABELS, MODULES, OWNER_GRANTED_PERMISSIONS, type Module, type Permission, type UserSummary } from '@ims/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Inbox, KeyRound, Plus, ShieldCheck, UsersRound } from 'lucide-react';
import { useDeferredValue, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { roleLabel } from '@/app/navigation';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { DialogContent, DialogRoot, DrawerContent } from '@/components/ui/Dialog';
import { EmptyState, ErrorState, LoadingBlock } from '@/components/ui/Feedback';
import { Field } from '@/components/ui/Field';
import { Input, Select, Textarea } from '@/components/ui/Input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/Menu';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatCard } from '@/components/ui/StatCard';
import { Checkbox, Switch } from '@/components/ui/Toggle';
import { api } from '@/lib/api';
import { toastError } from '@/lib/forms';
import { dateTime, relative } from '@/utils/format';
import { InboxPanel } from '../requests/InboxPanel';
import { PermissionMatrix } from '../staff/PermissionMatrix';

interface RoleDto {
  id: string;
  key: string | null;
  name: string;
  description: string | null;
  permissions: string[];
  isSystem: boolean;
  members: number;
}

interface Overview {
  accounts: Record<string, { active: number; inactive: number }>;
  roles: number;
  last24h: { successfulSignIns: number; failedSignIns: number };
  recentActivity: { id: string; action: string; summary: string; actorName: string | null; occurredAt: string }[];
  requests: { active: number; unread: number };
}

interface LoginEventDto {
  id: string;
  userName: string | null;
  accountType: string | null;
  email: string | null;
  outcome: 'success' | 'failure' | 'logout';
  reason: string | null;
  portal: string | null;
  ip: string | null;
  userAgent: string | null;
  occurredAt: string;
}

const REASON: Record<string, string> = {
  wrong_password: 'Wrong password',
  unknown_account: 'No such account',
  locked: 'Locked after failed attempts',
  deactivated: 'Account switched off',
  not_super_admin: 'Not a Super Admin',
  wrong_audience: 'Wrong login tab',
  spoc_disabled: 'SPOC login disabled',
  error: 'Error',
};
const PORTAL: Record<string, string> = { crm: 'CRM Login', interview: 'Interview Portal', 'super-admin': 'Super Admin' };

const useRoles = () => useQuery({ queryKey: ['access', 'roles'], queryFn: () => api.get<RoleDto[]>('/access/roles') });
const useAllUsers = () => useQuery({ queryKey: ['console', 'users'], queryFn: () => api.get<UserSummary[]>('/users?accountType=all') });

/* Overview --------------------------------------------------------------------- */

function OverviewTab() {
  const q = useQuery({ queryKey: ['console', 'overview'], queryFn: () => api.get<Overview>('/console/overview') });
  if (q.isPending) return <LoadingBlock />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const o = q.data;
  const total = (t: string) => (o.accounts[t]?.active ?? 0) + (o.accounts[t]?.inactive ?? 0);
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <StatCard label="Office accounts" icon={UsersRound} value={String(total('team'))} hint={`${o.accounts.team?.inactive ?? 0} switched off`} />
        <StatCard label="Faculty and students" icon={UsersRound} value={String(total('faculty') + total('student'))} hint={`${total('faculty')} faculty, ${total('student')} students`} />
        <StatCard label="Job candidates" icon={UsersRound} value={String(total('candidate'))} />
        <StatCard label="Sign-ins, last 24 hours" icon={KeyRound} value={String(o.last24h.successfulSignIns)} hint={`${o.last24h.failedSignIns} failed attempts`} />
        <StatCard label="Requests needing action" icon={Inbox} value={String(o.requests.active)} hint={`${o.requests.unread} unread`} />
      </div>
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Activity aria-hidden className="size-5" /> Recent activity</CardTitle></CardHeader>
        <CardContent>
          {o.recentActivity.length === 0 ? (
            <p className="text-sm text-fg-muted">Nothing recorded yet.</p>
          ) : (
            <ul className="divide-y text-sm">
              {o.recentActivity.map((a) => (
                <li key={a.id} className="flex flex-wrap justify-between gap-2 py-2">
                  <span><span className="font-medium text-fg">{a.actorName ?? 'System'}</span> <span className="text-fg-muted">{a.summary}</span></span>
                  <span className="text-xs text-fg-subtle" title={dateTime(a.occurredAt)}>{relative(a.occurredAt)}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-sm"><a href="/app/audit" className="text-primary hover:underline">Open the full audit log</a></p>
        </CardContent>
      </Card>
    </div>
  );
}

/* A person's access --------------------------------------------------------------- */

function AccessDrawer({ user, roles, onClose }: { user: UserSummary; roles: RoleDto[]; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [roleIds, setRoleIds] = useState<string[]>(user.roleIds);
  const [permissions, setPermissions] = useState<string[]>(user.permissions.filter((p) => p !== '*'));
  const [revoked, setRevoked] = useState<string[]>(user.revokedPermissions);
  const [disabled, setDisabled] = useState<string[]>(user.disabledModules);
  const portalAccount = user.accountType === 'student' || user.accountType === 'candidate';
  const isOwner = user.role === 'owner';

  const rolePermissions = useMemo(() => [...new Set(roles.filter((r) => roleIds.includes(r.id)).flatMap((r) => r.permissions))], [roles, roleIds]);
  const preview = useMemo(() => {
    const set = new Set([...permissions, ...rolePermissions]);
    revoked.forEach((p) => set.delete(p));
    return [...set].filter((p) => !disabled.some((m) => MODULE_PERMISSION_OF(p) === m));
  }, [permissions, rolePermissions, revoked, disabled]);

  const save = useMutation({
    mutationFn: () => api.put(`/access/users/${user.id}`, { roleIds, permissions, revokedPermissions: revoked, disabledModules: disabled }),
    onSuccess: () => {
      toast.success(`Access saved for ${user.name}`);
      void queryClient.invalidateQueries({ queryKey: ['console'] });
      void queryClient.invalidateQueries({ queryKey: ['access'] });
      onClose();
    },
    onError: (e) => toastError(e),
  });

  const toggleActive = useMutation({
    mutationFn: () => api.post(`/users/${user.id}/${user.isActive ? 'deactivate' : 'reactivate'}`),
    onSuccess: () => {
      toast.success(user.isActive ? `${user.name} switched off` : `${user.name} switched on`);
      void queryClient.invalidateQueries({ queryKey: ['console'] });
      onClose();
    },
    onError: (e) => toastError(e),
  });

  const activity = useQuery({
    queryKey: ['console', 'activity', user.id],
    queryFn: () => api.get<{ signIns: LoginEventDto[]; actions: { id: string; summary: string; occurredAt: string }[] }>(`/console/users/${user.id}/activity`),
  });

  return (
    <DrawerContent
      title={user.name}
      description={`${user.email} · ${roleLabel(user)} · ${ACCOUNT_TYPE_LABELS[user.accountType]}`}
      width="xl"
      footer={
        <>
          {!isOwner && (
            <Button variant={user.isActive ? 'danger' : 'secondary'} loading={toggleActive.isPending} onClick={() => toggleActive.mutate()}>
              {user.isActive ? 'Switch off account' : 'Switch on account'}
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>Close</Button>
          {!portalAccount && !isOwner && <Button loading={save.isPending} onClick={() => save.mutate()}>Save access</Button>}
        </>
      }
    >
      <div className="space-y-6">
        {isOwner ? (
          <p className="rounded-control border bg-surface-sunken p-3 text-sm">A Super Admin (owner) always holds every permission in every module.</p>
        ) : portalAccount ? (
          <p className="rounded-control border bg-surface-sunken p-3 text-sm">
            {user.accountType === 'student' ? 'A student login' : 'A candidate login'} reaches only its own portal and holds no back-office access. You can switch the account on or off.
          </p>
        ) : (
          <>
            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-fg">Roles</h3>
              <div className="grid gap-2 sm:grid-cols-2">
                {roles.map((r) => (
                  <Checkbox
                    key={r.id}
                    id={`role-${r.id}`}
                    checked={roleIds.includes(r.id)}
                    onCheckedChange={(on) => setRoleIds((ids) => (on ? [...ids, r.id] : ids.filter((x) => x !== r.id)))}
                    label={<span>{r.name}{!r.isSystem && <span className="ml-1 text-xs text-fg-subtle">(custom)</span>}</span>}
                  />
                ))}
              </div>
            </section>
            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-fg">Modules</h3>
              <div className="grid gap-2 sm:grid-cols-2">
                {MODULES.map((m) => (
                  <Switch
                    key={m}
                    id={`module-${m}`}
                    label={MODULE_LABELS[m]}
                    checked={!disabled.includes(m)}
                    onCheckedChange={(on) => setDisabled((d) => (on ? d.filter((x) => x !== m) : [...d, m]))}
                  />
                ))}
              </div>
            </section>
            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-fg">Extra permissions</h3>
              <p className="text-xs text-fg-muted">Given to this person on top of their roles. Ticked and greyed: already given by a role.</p>
              <PermissionMatrix value={permissions} onChange={(next) => setPermissions(next)} locked={rolePermissions} />
            </section>
            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-fg">Removed permissions</h3>
              <p className="text-xs text-fg-muted">Taken away from this person even though a role or grant gives them.</p>
              {rolePermissions.length + permissions.length === 0 ? (
                <p className="text-sm text-fg-subtle">Nothing to remove.</p>
              ) : (
                <PermissionMatrix value={revoked} onChange={(next) => setRevoked(next)} only={[...new Set([...rolePermissions, ...permissions])]} />
              )}
            </section>
            <p className="rounded-control border bg-surface-sunken p-3 text-sm">
              After saving, this person can do <strong>{preview.length}</strong> things{OWNER_GRANTED_PERMISSIONS.some((p) => preview.includes(p)) ? ', including owner-granted ones' : ''}. Changes apply on their next click.
            </p>
          </>
        )}

        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-fg">Recent sign-ins</h3>
          {activity.isPending ? (
            <LoadingBlock />
          ) : activity.data && activity.data.signIns.length > 0 ? (
            <ul className="divide-y text-sm">
              {activity.data.signIns.slice(0, 10).map((e) => (
                <li key={e.id} className="flex flex-wrap justify-between gap-2 py-1.5">
                  <span>
                    <Badge tone={e.outcome === 'success' ? 'success' : e.outcome === 'failure' ? 'danger' : 'neutral'}>{e.outcome === 'success' ? 'Signed in' : e.outcome === 'failure' ? REASON[e.reason ?? 'error'] ?? 'Failed' : 'Signed out'}</Badge>
                    <span className="ml-2 text-fg-muted">{PORTAL[e.portal ?? ''] ?? ''} {e.ip ? `· ${e.ip}` : ''}</span>
                  </span>
                  <span className="text-xs text-fg-subtle">{dateTime(e.occurredAt)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-fg-subtle">No sign-ins recorded.</p>
          )}
        </section>
        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-fg">Recent actions</h3>
          {activity.data && activity.data.actions.length > 0 ? (
            <ul className="divide-y text-sm">
              {activity.data.actions.slice(0, 15).map((a) => (
                <li key={a.id} className="flex flex-wrap justify-between gap-2 py-1.5">
                  <span className="text-fg-muted">{a.summary}</span>
                  <span className="text-xs text-fg-subtle">{relative(a.occurredAt)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-fg-subtle">No actions recorded.</p>
          )}
        </section>
      </div>
    </DrawerContent>
  );
}

/** Which module a permission belongs to (mirrors shared/constants/access). */
function MODULE_PERMISSION_OF(permission: string): Module {
  const resource = permission.split(':')[0];
  if (resource === 'website') return 'website';
  if (resource === 'bills') return 'billing';
  if (resource === 'jobPostings' || resource === 'applications' || resource === 'interviews') return 'interview';
  if (resource === 'users' || resource === 'settings' || resource === 'audit' || resource === 'roles') return 'admin';
  return 'crm';
}

/* Users -------------------------------------------------------------------------- */

function UsersTab() {
  const users = useAllUsers();
  const roles = useRoles();
  const [type, setType] = useState('');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const term = useDeferredValue(q.trim().toLowerCase());
  const [open, setOpen] = useState<UserSummary | null>(null);

  if (users.isPending || roles.isPending) return <LoadingBlock />;
  if (users.isError) return <ErrorState error={users.error} onRetry={() => void users.refetch()} />;
  if (roles.isError) return <ErrorState error={roles.error} onRetry={() => void roles.refetch()} />;
  const roleName = new Map(roles.data.map((r) => [r.id, r.name]));
  const list = users.data.filter(
    (u) =>
      (!type || u.accountType === type) &&
      (!status || (status === 'active' ? u.isActive : !u.isActive)) &&
      (!term || u.name.toLowerCase().includes(term) || u.email.toLowerCase().includes(term)),
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <Input aria-label="Search people" placeholder="Name or email" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-xs" />
        <Select aria-label="Account type" value={type} onChange={(e) => setType(e.target.value)} options={[{ value: '', label: 'All accounts' }, ...Object.entries(ACCOUNT_TYPE_LABELS).map(([value, label]) => ({ value, label }))]} />
        <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} options={[{ value: '', label: 'On and off' }, { value: 'active', label: 'Switched on' }, { value: 'inactive', label: 'Switched off' }]} />
        <a href="/app/staff" className="self-center text-sm text-primary hover:underline">Create staff accounts in Staff &amp; permissions</a>
      </div>
      {list.length === 0 ? (
        <EmptyState icon={UsersRound} title="Nobody matches" description="Change the filters." compact />
      ) : (
        <div className="overflow-x-auto rounded-control border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-surface-raised text-left text-xs text-fg-subtle uppercase">
                <th scope="col" className="px-3 py-2 font-medium">Person</th>
                <th scope="col" className="px-3 py-2 font-medium">Account</th>
                <th scope="col" className="px-3 py-2 font-medium">Roles</th>
                <th scope="col" className="px-3 py-2 font-medium">Modules off</th>
                <th scope="col" className="px-3 py-2 font-medium">Last sign-in</th>
                <th scope="col" className="px-3 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {list.map((u) => (
                <tr key={u.id} className="cursor-pointer border-b last:border-b-0 hover:bg-surface-raised" onClick={() => setOpen(u)}>
                  <td className="px-3 py-2"><span className="font-medium text-fg">{u.name}</span><span className="block text-xs text-fg-muted">{u.email}</span></td>
                  <td className="px-3 py-2">{roleLabel(u)}</td>
                  <td className="px-3 py-2 text-xs">{u.role === 'owner' ? 'Super Admin' : u.roleIds.map((id) => roleName.get(id)).filter(Boolean).join(', ') || '—'}</td>
                  <td className="px-3 py-2 text-xs">{u.disabledModules.map((m) => MODULE_LABELS[m as Module] ?? m).join(', ') || '—'}</td>
                  <td className="px-3 py-2 text-xs">{u.lastLoginAt ? relative(u.lastLoginAt) : 'Never'}</td>
                  <td className="px-3 py-2"><Badge tone={u.isActive ? 'success' : 'neutral'}>{u.isActive ? 'On' : 'Off'}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <DialogRoot open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        {open && <AccessDrawer user={open} roles={roles.data} onClose={() => setOpen(null)} />}
      </DialogRoot>
    </div>
  );
}

/* Roles -------------------------------------------------------------------------- */

function RoleDialog({ role, onClose }: { role: RoleDto | 'new'; onClose: () => void }) {
  const queryClient = useQueryClient();
  const editing = role === 'new' ? null : role;
  const [name, setName] = useState(editing?.name ?? '');
  const [description, setDescription] = useState(editing?.description ?? '');
  const [permissions, setPermissions] = useState<string[]>(editing?.permissions ?? []);
  const save = useMutation({
    mutationFn: () => (editing ? api.put(`/access/roles/${editing.id}`, { name, description, permissions }) : api.post('/access/roles', { name, description, permissions })),
    onSuccess: () => {
      toast.success(editing ? `Role "${name}" saved: its members' access changed at once` : `Role "${name}" created`);
      void queryClient.invalidateQueries({ queryKey: ['access'] });
      void queryClient.invalidateQueries({ queryKey: ['console'] });
      onClose();
    },
    onError: (e) => toastError(e),
  });
  const assignable = useMemo(() => (p: string) => !OWNER_GRANTED_PERMISSIONS.includes(p as Permission), []);
  return (
    <DialogContent
      title={editing ? `Role: ${editing.name}` : 'New role'}
      description={editing?.isSystem ? 'A system role: its name is fixed, its permissions can change.' : 'Give the role a name and choose what it allows.'}
      size="xl"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button loading={save.isPending} disabled={!name.trim()} onClick={() => save.mutate()}>Save role</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" required><Input value={name} disabled={editing?.isSystem} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Description"><Textarea rows={1} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        </div>
        <p className="text-xs text-fg-muted">Generate bills and Manage roles are never part of a role: only the Super Admin gives them, to a person.</p>
        <PermissionMatrix value={permissions} onChange={(next) => setPermissions(next.filter(assignable))} only={undefined} locked={[]} />
      </div>
    </DialogContent>
  );
}

function RolesTab() {
  const roles = useRoles();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState<RoleDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<RoleDto | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/access/roles/${id}`),
    onSuccess: () => {
      toast.success('Role deleted');
      setDeleting(null);
      void queryClient.invalidateQueries({ queryKey: ['access'] });
      void queryClient.invalidateQueries({ queryKey: ['console'] });
    },
    onError: (e) => toastError(e),
  });
  if (roles.isPending) return <LoadingBlock />;
  if (roles.isError) return <ErrorState error={roles.error} onRetry={() => void roles.refetch()} />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-fg-muted">Super Admin (owner accounts) and Candidate (Interview Portal logins) are built in and need no role.</p>
        <Button onClick={() => setOpen('new')}><Plus aria-hidden className="size-4" /> New role</Button>
      </div>
      <div className="overflow-x-auto rounded-control border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-surface-raised text-left text-xs text-fg-subtle uppercase">
              <th scope="col" className="px-3 py-2 font-medium">Role</th>
              <th scope="col" className="px-3 py-2 font-medium">Permissions</th>
              <th scope="col" className="px-3 py-2 font-medium">People</th>
              <th scope="col" className="px-3 py-2 font-medium"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {roles.data.map((r) => (
              <tr key={r.id} className="border-b last:border-b-0">
                <td className="px-3 py-2"><span className="font-medium text-fg">{r.name}</span> {r.isSystem ? <Badge tone="neutral">System</Badge> : <Badge tone="primary">Custom</Badge>}{r.description && <span className="block text-xs text-fg-muted">{r.description}</span>}</td>
                <td className="px-3 py-2 tabular-nums">{r.permissions.length}</td>
                <td className="px-3 py-2 tabular-nums">{r.members}</td>
                <td className="px-3 py-2">
                  <div className="flex justify-end gap-1">
                    <Button size="sm" variant="secondary" onClick={() => setOpen(r)}>Edit</Button>
                    {!r.isSystem && <Button size="sm" variant="ghost" onClick={() => setDeleting(r)}>Delete</Button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <DialogRoot open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        {open && <RoleDialog role={open} onClose={() => setOpen(null)} />}
      </DialogRoot>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={deleting ? `Delete the role "${deleting.name}"?` : 'Delete role'}
        description={deleting ? `${deleting.members} people hold it; they lose what it gave them at once (their other roles and grants stay).` : ''}
        confirmLabel="Delete role"
        tone="danger"
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </div>
  );
}

/* Module access ------------------------------------------------------------------ */

function ModulesTab() {
  const users = useAllUsers();
  const queryClient = useQueryClient();
  const change = useMutation({
    mutationFn: ({ user, module, on }: { user: UserSummary; module: Module; on: boolean }) =>
      api.put(`/access/users/${user.id}`, {
        roleIds: user.roleIds,
        permissions: user.permissions.filter((p) => p !== '*'),
        revokedPermissions: user.revokedPermissions,
        disabledModules: on ? user.disabledModules.filter((m) => m !== module) : [...user.disabledModules, module],
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['console', 'users'] }),
    onError: (e) => toastError(e),
  });
  if (users.isPending) return <LoadingBlock />;
  if (users.isError) return <ErrorState error={users.error} onRetry={() => void users.refetch()} />;
  const office = users.data.filter((u) => (u.accountType === 'team' || u.accountType === 'faculty') && u.role !== 'owner');
  return (
    <div className="space-y-3">
      <p className="text-sm text-fg-muted">A module switched off blocks every permission in it for that person, whatever their roles give. Super Admins always have every module.</p>
      <div className="overflow-x-auto rounded-control border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-surface-raised text-left text-xs text-fg-subtle uppercase">
              <th scope="col" className="px-3 py-2 font-medium">Person</th>
              {MODULES.map((m) => <th key={m} scope="col" className="px-3 py-2 text-center font-medium">{MODULE_LABELS[m]}</th>)}
            </tr>
          </thead>
          <tbody>
            {office.map((u) => (
              <tr key={u.id} className="border-b last:border-b-0">
                <td className="px-3 py-2"><span className="font-medium text-fg">{u.name}</span><span className="block text-xs text-fg-muted">{roleLabel(u)}</span></td>
                {MODULES.map((m) => (
                  <td key={m} className="px-3 py-2 text-center">
                    <Switch aria-label={`${MODULE_LABELS[m]} for ${u.name}`} checked={!u.disabledModules.includes(m)} disabled={change.isPending} onCheckedChange={(on) => change.mutate({ user: u, module: m, on })} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* Login history ------------------------------------------------------------------ */

function LoginHistoryTab() {
  const [outcome, setOutcome] = useState('');
  const [q, setQ] = useState('');
  const term = useDeferredValue(q.trim());
  const history = useQuery({
    queryKey: ['console', 'login-history', outcome, term],
    queryFn: () => api.get<LoginEventDto[]>(`/console/login-history?${new URLSearchParams({ ...(outcome ? { outcome } : {}), ...(term ? { search: term } : {}) }).toString()}`),
  });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <Input aria-label="Search sign-ins" placeholder="Name or email" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-xs" />
        <Select aria-label="Outcome" value={outcome} onChange={(e) => setOutcome(e.target.value)} options={[{ value: '', label: 'All attempts' }, { value: 'success', label: 'Signed in' }, { value: 'failure', label: 'Failed' }, { value: 'logout', label: 'Signed out' }]} />
      </div>
      {history.isPending ? (
        <LoadingBlock />
      ) : history.isError ? (
        <ErrorState error={history.error} onRetry={() => void history.refetch()} />
      ) : history.data.length === 0 ? (
        <EmptyState icon={KeyRound} title="No sign-ins match" description="Every sign-in attempt and sign-out appears here." compact />
      ) : (
        <div className="overflow-x-auto rounded-control border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-surface-raised text-left text-xs text-fg-subtle uppercase">
                <th scope="col" className="px-3 py-2 font-medium">When</th>
                <th scope="col" className="px-3 py-2 font-medium">Who</th>
                <th scope="col" className="px-3 py-2 font-medium">Outcome</th>
                <th scope="col" className="px-3 py-2 font-medium">Page</th>
                <th scope="col" className="px-3 py-2 font-medium">From</th>
              </tr>
            </thead>
            <tbody>
              {history.data.map((e) => (
                <tr key={e.id} className="border-b last:border-b-0">
                  <td className="px-3 py-2 text-xs tabular-nums">{dateTime(e.occurredAt)}</td>
                  <td className="px-3 py-2">{e.userName ?? <span className="text-fg-muted">{e.email ?? '—'}</span>}{e.userName && e.email && <span className="block text-xs text-fg-muted">{e.email}</span>}</td>
                  <td className="px-3 py-2">
                    <Badge tone={e.outcome === 'success' ? 'success' : e.outcome === 'failure' ? 'danger' : 'neutral'}>
                      {e.outcome === 'success' ? 'Signed in' : e.outcome === 'failure' ? REASON[e.reason ?? 'error'] ?? 'Failed' : 'Signed out'}
                    </Badge>
                  </td>
                  <td className="px-3 py-2 text-xs">{PORTAL[e.portal ?? ''] ?? '—'}</td>
                  <td className="px-3 py-2 text-xs text-fg-muted" title={e.userAgent ?? undefined}>{e.ip ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const TABS = ['overview', 'users', 'roles', 'modules', 'logins', 'inbox'] as const;

export function ConsolePage() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS as readonly string[]).includes(params.get('tab') ?? '') ? params.get('tab')! : 'overview';
  const request = params.get('request');
  return (
    <div className="space-y-6">
      <PageHeader title="Super Admin console" description="Central control of every person, role and module across the CRM, website, receipts and Interview Portal." />
      <Tabs value={tab} onValueChange={(t) => setParams(t === 'overview' ? {} : { tab: t })}>
        <TabsList>
          <TabsTrigger value="overview"><ShieldCheck aria-hidden className="size-4" /> Overview</TabsTrigger>
          <TabsTrigger value="users">Users</TabsTrigger>
          <TabsTrigger value="roles">Roles</TabsTrigger>
          <TabsTrigger value="modules">Module access</TabsTrigger>
          <TabsTrigger value="logins">Login history</TabsTrigger>
          <TabsTrigger value="inbox"><Inbox aria-hidden className="size-4" /> Inbox</TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="pt-4"><OverviewTab /></TabsContent>
        <TabsContent value="users" className="pt-4"><UsersTab /></TabsContent>
        <TabsContent value="roles" className="pt-4"><RolesTab /></TabsContent>
        <TabsContent value="modules" className="pt-4"><ModulesTab /></TabsContent>
        <TabsContent value="logins" className="pt-4"><LoginHistoryTab /></TabsContent>
        <TabsContent value="inbox" className="pt-4">
          <InboxPanel selected={request} onSelect={(id) => setParams(id ? { tab: 'inbox', request: id } : { tab: 'inbox' })} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
