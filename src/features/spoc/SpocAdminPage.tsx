/**
 * Admin Addon — SPOC Test Portal Management:
 *   1. Checkbox toggle to show/hide the SPOC Login tab on /app/login
 *   2. Upload Excel (.xlsx / .csv) to create SPOC login credentials + export generated passwords
 *   3. Create/publish SPOC tests and upload questions from Excel (.xlsx / .csv)
 *   4. View and export SPOC marks & attempts
 */

import {
  SPOC_TEST_STATUSES,
  type SpocAttemptAdminRow,
  type SpocCreatedCredential,
  type SpocCredentialImportResult,
  type SpocCredentialPreviewResult,
  type SpocQuestionDto,
  type SpocTestDetail,
  type SpocTestDto,
  type SpocUserDto,
} from '@ims/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  Award,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Download,
  FileSpreadsheet,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  Send,
  Trash2,
  Upload,
  UserCheck,
  UsersRound,
  UserX,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { useAuth } from '@/auth/AuthProvider';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { DialogContent, DialogRoot } from '@/components/ui/Dialog';
import { EmptyState, ErrorState, LoadingBlock } from '@/components/ui/Feedback';
import { Field } from '@/components/ui/Field';
import { Input, Select, Textarea } from '@/components/ui/Input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/Menu';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { Checkbox, Switch } from '@/components/ui/Toggle';
import { api, fetchFile, saveBlob, upload } from '@/lib/api';
import { toastError } from '@/lib/forms';
import { dateTime, humanize, percent } from '@/utils/format';

const bpsText = (bps: number | null) => (bps === null ? '—' : percent(bps / 10_000, 1));

/* ------------------------------------------------------------------ *
 * Tab 1: SPOC Credentials (Excel upload & user directory)
 * ------------------------------------------------------------------ */

function AddSpocDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onCreated: (cred: SpocCreatedCredential) => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [organization, setOrganization] = useState('');
  const [department, setDepartment] = useState('');
  const [designation, setDesignation] = useState('');
  const [domain, setDomain] = useState('');
  const [password, setPassword] = useState('');

  useEffect(() => {
    if (!open) return;
    setName('');
    setContactEmail('');
    setEmail('');
    setPhone('');
    setOrganization('');
    setDepartment('');
    setDesignation('');
    setDomain('');
    setPassword('');
  }, [open]);

  const save = useMutation({
    mutationFn: () =>
      api.post<{ user: SpocUserDto; temporaryPassword: string }>('/spoc-admin/users', {
        name,
        email: (email || contactEmail).trim(),
        contactEmail: contactEmail || undefined,
        phone: phone || undefined,
        organization: organization || undefined,
        department: department || undefined,
        designation: designation || undefined,
        domain: domain || undefined,
        password: password || undefined,
      }),
    onSuccess: (res) => {
      toast.success(`SPOC credential created for ${res.user.name}`);
      void queryClient.invalidateQueries({ queryKey: ['spoc-admin'] });
      onCreated({
        row: 1,
        name: res.user.name,
        email: res.user.email,
        contactEmail: res.user.contactEmail,
        phone: res.user.phone,
        organization: res.user.organization,
        department: res.user.department,
        designation: res.user.designation,
        domain: res.user.domain,
        groupName: res.user.groupName,
        password: res.temporaryPassword,
        status: 'created',
      });
      onOpenChange(false);
    },
    onError: (e) => toastError(e),
  });

  return (
    <DialogRoot open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Create SPOC credential"
        description="Creates one SPOC login for the test portal. Leave Password blank to auto-generate one."
        size="lg"
        footer={
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button loading={save.isPending} onClick={() => save.mutate()}>Create SPOC login</Button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" required>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Karthik R" />
          </Field>
          <Field label="Email">
            <Input type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} placeholder="karthik@psgtech.ac.in" />
          </Field>
          <Field label="Phone">
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="9876543210" />
          </Field>
          <Field label="Organization / College Name">
            <Input value={organization} onChange={(e) => setOrganization(e.target.value)} placeholder="PSG College of Technology" />
          </Field>
          <Field label="Department">
            <Input value={department} onChange={(e) => setDepartment(e.target.value)} placeholder="Computer Science" />
          </Field>
          <Field label="Designation">
            <Input value={designation} onChange={(e) => setDesignation(e.target.value)} placeholder="Placement SPOC" />
          </Field>
          <Field label="Domain">
            <Input value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="Full Stack" />
          </Field>
          <Field label="Username / Mail ID" required hint="Used to sign in on the SPOC tab (email or username)">
            <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="spoc.karthik@qaroo.in" />
          </Field>
          <Field label="Password (optional)" hint="Min 6 chars. Blank auto-generates a password." className="sm:col-span-2">
            <Input value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Leave blank to auto-generate" />
          </Field>
        </div>
      </DialogContent>
    </DialogRoot>
  );
}

function CredentialsTab({ canWrite }: { canWrite: boolean }) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [defaultGroup, setDefaultGroup] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<SpocCredentialPreviewResult | null>(null);
  const [createdResult, setCreatedResult] = useState<SpocCreatedCredential[] | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [resetNotice, setResetNotice] = useState<{ name: string; email: string; password: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const usersQuery = useQuery({
    queryKey: ['spoc-admin', 'users', search],
    queryFn: () => api.get<SpocUserDto[]>(`/spoc-admin/users${search.trim() ? `?q=${encodeURIComponent(search.trim())}` : ''}`),
  });

  const downloadTemplate = async () => {
    try {
      saveBlob(await fetchFile('/spoc-admin/credentials/template', { fallbackName: 'spoc-credentials-template.xlsx' }));
    } catch (e) {
      toastError(e);
    }
  };

  const previewMutation = useMutation({
    mutationFn: async (file: File) => {
      const fd = new FormData();
      fd.append('file', file);
      if (defaultGroup.trim()) fd.append('defaultGroupName', defaultGroup.trim());
      return await upload<SpocCredentialPreviewResult>('/spoc-admin/credentials/preview', fd);
    },
    onSuccess: (res) => setPreview(res),
    onError: (e) => {
      setSelectedFile(null);
      setPreview(null);
      toastError(e);
    },
  });

  const importMutation = useMutation({
    mutationFn: async () => {
      if (!selectedFile) throw new Error('Choose an Excel or CSV file first');
      const fd = new FormData();
      fd.append('file', selectedFile);
      if (defaultGroup.trim()) fd.append('defaultGroupName', defaultGroup.trim());
      return await upload<SpocCredentialImportResult>('/spoc-admin/credentials/import', fd);
    },
    onSuccess: (res) => {
      toast.success(`Created ${res.createdCount} SPOC login(s)${res.skippedCount ? ` (${res.skippedCount} skipped)` : ''}`);
      setCreatedResult(res.credentials);
      setPreview(null);
      setSelectedFile(null);
      if (fileRef.current) fileRef.current.value = '';
      void queryClient.invalidateQueries({ queryKey: ['spoc-admin'] });
    },
    onError: (e) => toastError(e),
  });

  const exportCredentialsSheet = async (list: SpocCreatedCredential[]) => {
    try {
      saveBlob(
        await fetchFile('/spoc-admin/credentials/export', {
          method: 'POST',
          body: { credentials: list },
          fallbackName: `spoc-credentials-${new Date().toISOString().slice(0, 10)}.xlsx`,
        }),
      );
    } catch (e) {
      toastError(e);
    }
  };

  const toggleActive = useMutation({
    mutationFn: (u: SpocUserDto) => api.post(`/spoc-admin/users/${u.id}/${u.isActive ? 'deactivate' : 'activate'}`),
    onSuccess: () => {
      toast.success('SPOC account updated');
      void queryClient.invalidateQueries({ queryKey: ['spoc-admin', 'users'] });
    },
    onError: (e) => toastError(e),
  });

  const resetPw = useMutation({
    mutationFn: (u: SpocUserDto) => api.post<{ password: string }>(`/spoc-admin/users/${u.id}/reset-password`, {}),
    onSuccess: (res, u) => {
      toast.success(`Password reset for ${u.name}`);
      setResetNotice({ name: u.name, email: u.email, password: res.password });
    },
    onError: (e) => toastError(e),
  });

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2">
                <FileSpreadsheet aria-hidden className="size-5 text-primary" />
                Upload SPOC Credentials (Excel / CSV)
              </CardTitle>
              <CardDescription>
                Upload Excel/CSV with columns <strong>Name, Email, Phone, Organization/Collage_Name, Department, Designation, Domain, Username/Mailid, Password</strong>. Blank Password auto-generates; blank Username/Mailid falls back to Email.
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={() => void downloadTemplate()}>
                <Download aria-hidden className="size-4" /> Excel Template
              </Button>
              {canWrite && (
                <Button variant="secondary" size="sm" onClick={() => setAddOpen(true)}>
                  <Plus aria-hidden className="size-4" /> Add Single SPOC
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {canWrite && (
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Default Group / Batch (optional)" className="min-w-52">
                <Input
                  value={defaultGroup}
                  onChange={(e) => setDefaultGroup(e.target.value)}
                  placeholder="Applies if Group column is blank"
                />
              </Field>
              <div>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".xlsx,.csv"
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    setSelectedFile(file);
                    setCreatedResult(null);
                    previewMutation.mutate(file);
                  }}
                />
                <Button loading={previewMutation.isPending} onClick={() => fileRef.current?.click()}>
                  <Upload aria-hidden className="size-4" /> Choose Excel / CSV File
                </Button>
              </div>
              {selectedFile && (
                <span className="text-xs text-fg-muted">{selectedFile.name}</span>
              )}
            </div>
          )}

          {preview && (
            <div className="space-y-3 rounded-card border bg-surface-raised p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Badge tone="success">{preview.readyCount} ready to create</Badge>
                  {preview.duplicateCount > 0 && <Badge tone="warning">{preview.duplicateCount} duplicate(s) skipped</Badge>}
                  {preview.invalidCount > 0 && <Badge tone="danger">{preview.invalidCount} invalid</Badge>}
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setPreview(null);
                      setSelectedFile(null);
                      if (fileRef.current) fileRef.current.value = '';
                    }}
                  >
                    Clear
                  </Button>
                  <Button
                    size="sm"
                    disabled={preview.readyCount === 0}
                    loading={importMutation.isPending}
                    onClick={() => importMutation.mutate()}
                  >
                    Create {preview.readyCount} SPOC Login{preview.readyCount === 1 ? '' : 's'}
                  </Button>
                </div>
              </div>
              <div className="max-h-72 overflow-auto rounded-control border bg-surface">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b bg-surface-raised text-left text-fg-subtle uppercase">
                      <th className="px-3 py-2">Row</th>
                      <th className="px-3 py-2">Name</th>
                      <th className="px-3 py-2">Username/Mailid</th>
                      <th className="px-3 py-2">Organization</th>
                      <th className="px-3 py-2">Dept / Domain</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.rows.map((r) => (
                      <tr key={r.row} className="border-b last:border-b-0">
                        <td className="px-3 py-1.5 tabular-nums">{r.row}</td>
                        <td className="px-3 py-1.5 font-medium text-fg">{r.data.name || '—'}</td>
                        <td className="px-3 py-1.5">{r.data.email || '—'}</td>
                        <td className="px-3 py-1.5 text-fg-muted">{r.data.organization || '—'}</td>
                        <td className="px-3 py-1.5 text-fg-muted">{[r.data.department, r.data.domain].filter(Boolean).join(' · ') || '—'}</td>
                        <td className="px-3 py-1.5">
                          {r.valid ? (
                            <span className="text-success">
                              Ready {r.data.passwordProvided ? '(custom password)' : '(auto-password)'}
                            </span>
                          ) : (
                            <span className="text-danger">{r.errors.join('; ')}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {createdResult && (
            <div className="space-y-3 rounded-card border border-success/40 bg-success-soft/40 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-fg">Generated SPOC Login Credentials</p>
                  <p className="text-xs text-fg-muted">
                    Download or copy these credentials now — passwords are encrypted in the database and cannot be viewed again later.
                  </p>
                </div>
                <Button size="sm" onClick={() => void exportCredentialsSheet(createdResult)}>
                  <Download aria-hidden className="size-4" /> Download Credentials (.xlsx)
                </Button>
              </div>
              <div className="max-h-64 overflow-auto rounded-control border bg-surface">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b bg-surface-raised text-left text-fg-subtle uppercase">
                      <th className="px-3 py-2">Name</th>
                      <th className="px-3 py-2">Username/Mailid</th>
                      <th className="px-3 py-2">Password</th>
                      <th className="px-3 py-2">Domain</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {createdResult.map((c) => (
                      <tr key={`${c.row}-${c.email}`} className="border-b last:border-b-0">
                        <td className="px-3 py-1.5 font-medium text-fg">{c.name}</td>
                        <td className="px-3 py-1.5">{c.email}</td>
                        <td className="px-3 py-1.5">
                          {c.password ? (
                            <span className="inline-flex items-center gap-1.5 font-mono">
                              {c.password}
                              <button
                                type="button"
                                className="text-fg-muted hover:text-fg"
                                aria-label={`Copy password for ${c.email}`}
                                onClick={() => void navigator.clipboard?.writeText(c.password).then(() => toast.success('Password copied'))}
                              >
                                <Copy aria-hidden className="size-3.5" />
                              </button>
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="px-3 py-1.5 text-fg-muted">{c.domain ?? c.groupName ?? '—'}</td>
                        <td className="px-3 py-1.5">
                          <Badge tone={c.status === 'created' ? 'success' : 'neutral'}>
                            {c.status === 'created' ? 'Created' : c.reason ?? 'Skipped'}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {resetNotice && (
        <Card className="border-warning/40 bg-warning-soft/50">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
            <div>
              New password for <strong>{resetNotice.name}</strong> ({resetNotice.email}):{' '}
              <code className="rounded border bg-surface px-2 py-0.5 font-mono">{resetNotice.password}</code>
            </div>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void navigator.clipboard?.writeText(resetNotice.password).then(() => toast.success('Copied'))}
              >
                <Copy aria-hidden className="size-3.5" /> Copy
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setResetNotice(null)}>
                Dismiss
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle className="flex items-center gap-2">
              <UsersRound aria-hidden className="size-5" /> SPOC Accounts ({usersQuery.data?.length ?? 0})
            </CardTitle>
            <Input
              aria-label="Search SPOC accounts"
              placeholder="Search name, email, organization or group"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="max-w-xs"
            />
          </div>
        </CardHeader>
        <CardContent>
          {usersQuery.isPending ? (
            <LoadingBlock />
          ) : usersQuery.isError ? (
            <ErrorState error={usersQuery.error} onRetry={() => void usersQuery.refetch()} />
          ) : usersQuery.data.length === 0 ? (
            <EmptyState
              icon={UsersRound}
              title="No SPOC logins created yet"
              description="Upload an Excel file above or click Add Single SPOC to issue SPOC test portal credentials."
              compact
            />
          ) : (
            <div className="overflow-x-auto rounded-control border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-surface-raised text-left text-xs text-fg-subtle uppercase">
                    <th className="px-3 py-2 font-medium">SPOC</th>
                    <th className="px-3 py-2 font-medium">Organization / Dept / Domain</th>
                    <th className="px-3 py-2 font-medium">Tests Taken</th>
                    <th className="px-3 py-2 font-medium">Last Login</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    {canWrite && <th className="px-3 py-2 text-right font-medium">Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {usersQuery.data.map((u) => (
                    <tr key={u.id} className="border-b last:border-b-0">
                      <td className="px-3 py-2">
                        <p className="font-medium text-fg">{u.name}</p>
                        <p className="text-xs text-fg-muted">
                          Login: {u.email}
                          {u.contactEmail && u.contactEmail !== u.email ? ` · Email: ${u.contactEmail}` : ''}
                          {u.phone ? ` · ${u.phone}` : ''}
                        </p>
                      </td>
                      <td className="px-3 py-2 text-xs text-fg-muted">
                        <p>{u.organization ?? '—'}</p>
                        <p>{[u.department, u.designation].filter(Boolean).join(' · ') || ''}</p>
                        {(u.domain || u.groupName) && <Badge tone="neutral">{u.domain ?? u.groupName}</Badge>}
                      </td>
                      <td className="px-3 py-2 tabular-nums">{u.attemptsCount}</td>
                      <td className="px-3 py-2 text-xs text-fg-muted">{u.lastLoginAt ? dateTime(u.lastLoginAt) : 'Never'}</td>
                      <td className="px-3 py-2">
                        <Badge tone={u.isActive ? 'success' : 'neutral'}>{u.isActive ? 'Active' : 'Disabled'}</Badge>
                      </td>
                      {canWrite && (
                        <td className="px-3 py-2 text-right">
                          <div className="inline-flex gap-1.5">
                            <Button variant="ghost" size="sm" onClick={() => resetPw.mutate(u)} disabled={resetPw.isPending}>
                              <KeyRound aria-hidden className="size-3.5" /> Reset PW
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => toggleActive.mutate(u)}
                              disabled={toggleActive.isPending}
                            >
                              {u.isActive ? (
                                <>
                                  <UserX aria-hidden className="size-3.5" /> Disable
                                </>
                              ) : (
                                <>
                                  <UserCheck aria-hidden className="size-3.5" /> Enable
                                </>
                              )}
                            </Button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <AddSpocDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        onCreated={(cred) => setCreatedResult([cred])}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Tab 2: SPOC Tests & Questions (Excel upload)
 * ------------------------------------------------------------------ */

function TestSettingsDialog({
  open,
  onOpenChange,
  test,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  test: SpocTestDto | null;
  onSaved: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [instructions, setInstructions] = useState('');
  const [durationMinutes, setDurationMinutes] = useState('30');
  const [passPercent, setPassPercent] = useState('40');
  const [maxAttempts, setMaxAttempts] = useState('1');
  const [targetGroup, setTargetGroup] = useState('');
  const [shuffleQuestions, setShuffleQuestions] = useState(true);

  const frozen = Boolean(test && test.status !== 'draft');

  useEffect(() => {
    if (!open) return;
    setTitle(test?.title ?? '');
    setDescription(test?.description ?? '');
    setInstructions(test?.instructions ?? '');
    setDurationMinutes(String(test?.durationMinutes ?? 30));
    setPassPercent(String(test?.passPercent ?? 40));
    setMaxAttempts(String(test?.maxAttempts ?? 1));
    setTargetGroup(test?.targetGroup ?? '');
    setShuffleQuestions(test?.shuffleQuestions ?? true);
  }, [open, test]);

  const save = useMutation({
    mutationFn: () => {
      const body = {
        title,
        description: description || undefined,
        instructions: instructions || undefined,
        durationMinutes: Number(durationMinutes),
        passPercent: Number(passPercent),
        maxAttempts: Number(maxAttempts),
        targetGroup: targetGroup.trim() || undefined,
        shuffleQuestions,
      };
      return test ? api.put<SpocTestDetail>(`/spoc-admin/tests/${test.id}`, body) : api.post<SpocTestDetail>('/spoc-admin/tests', body);
    },
    onSuccess: (res) => {
      toast.success(test ? 'SPOC test updated' : 'SPOC test created');
      void queryClient.invalidateQueries({ queryKey: ['spoc-admin'] });
      onOpenChange(false);
      onSaved(res.id);
    },
    onError: (e) => toastError(e),
  });

  return (
    <DialogRoot open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={test ? 'Edit SPOC test settings' : 'Create SPOC test'}
        description={
          frozen
            ? 'Published: only title, description and instructions can change.'
            : 'Configure duration, pass percentage, and group targeting, then upload your question Excel file.'
        }
        size="lg"
        footer={
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button loading={save.isPending} onClick={() => save.mutate()}>{test ? 'Save settings' : 'Create test'}</Button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Test title" required className="sm:col-span-2">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. SPOC Technical Screening" />
          </Field>
          <Field label="Duration (minutes)">
            <Input type="number" min={1} max={600} disabled={frozen} value={durationMinutes} onChange={(e) => setDurationMinutes(e.target.value)} />
          </Field>
          <Field label="Pass mark (%)">
            <Input type="number" min={0} max={100} disabled={frozen} value={passPercent} onChange={(e) => setPassPercent(e.target.value)} />
          </Field>
          <Field label="Max attempts">
            <Input type="number" min={1} max={20} disabled={frozen} value={maxAttempts} onChange={(e) => setMaxAttempts(e.target.value)} />
          </Field>
          <Field label="Target SPOC Group (optional)" hint="Leave blank so all SPOC accounts see this test">
            <Input disabled={frozen} value={targetGroup} onChange={(e) => setTargetGroup(e.target.value)} placeholder="All SPOCs" />
          </Field>
          <div className="sm:col-span-2">
            <Switch label="Shuffle question order for each SPOC" checked={shuffleQuestions} disabled={frozen} onCheckedChange={setShuffleQuestions} />
          </div>
          <Field label="Description (optional)" className="sm:col-span-2">
            <Input value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>
          <Field label="Instructions for SPOCs (optional)" className="sm:col-span-2">
            <Textarea rows={3} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
          </Field>
        </div>
      </DialogContent>
    </DialogRoot>
  );
}

function QuestionEditor({ testId, question, onDone }: { testId: string; question: SpocQuestionDto | null; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [text, setText] = useState(question?.text ?? '');
  const [marks, setMarks] = useState(String(question?.marks ?? 1));
  const [options, setOptions] = useState<{ text: string; isCorrect: boolean }[]>(
    question?.options.map((o) => ({ text: o.text, isCorrect: o.isCorrect })) ?? [
      { text: '', isCorrect: true },
      { text: '', isCorrect: false },
      { text: '', isCorrect: false },
      { text: '', isCorrect: false },
    ],
  );

  const save = useMutation({
    mutationFn: () =>
      question
        ? api.put(`/spoc-admin/questions/${question.id}`, { text, marks: Number(marks), options })
        : api.post(`/spoc-admin/tests/${testId}/questions`, { text, marks: Number(marks), options }),
    onSuccess: () => {
      toast.success(question ? 'Question updated' : 'Question added');
      void queryClient.invalidateQueries({ queryKey: ['spoc-admin'] });
      onDone();
    },
    onError: (e) => toastError(e),
  });

  return (
    <div className="space-y-3 rounded-card border border-primary/30 bg-primary-soft/30 p-4">
      <Field label="Question text" required>
        <Textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      <Field label="Options (select the single correct answer)">
        <ul className="space-y-2">
          {options.map((o, i) => (
            <li key={i} className="flex items-center gap-2">
              <input
                type="radio"
                name={`spoc-correct-${question?.id ?? 'new'}`}
                checked={o.isCorrect}
                onChange={() => setOptions((list) => list.map((x, j) => ({ ...x, isCorrect: j === i })))}
                className="size-4 accent-[var(--color-primary)]"
              />
              <Input
                value={o.text}
                onChange={(e) => setOptions((list) => list.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
                placeholder={`Option ${String.fromCharCode(65 + i)}`}
              />
              <Button
                variant="ghost"
                size="icon"
                disabled={options.length <= 2}
                onClick={() =>
                  setOptions((list) =>
                    list
                      .filter((_, j) => j !== i)
                      .map((x, j, arr) => (arr.some((y) => y.isCorrect) ? x : { ...x, isCorrect: j === 0 })),
                  )
                }
              >
                <X aria-hidden className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
      </Field>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex items-end gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={options.length >= 8}
            onClick={() => setOptions((list) => [...list, { text: '', isCorrect: false }])}
          >
            <Plus aria-hidden className="size-4" /> Option
          </Button>
          <Field label="Marks">
            <Input type="number" min={1} max={100} className="h-8 w-20" value={marks} onChange={(e) => setMarks(e.target.value)} />
          </Field>
        </div>
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" onClick={onDone}>Cancel</Button>
          <Button size="sm" loading={save.isPending} onClick={() => save.mutate()}>
            {question ? 'Save question' : 'Add question'}
          </Button>
        </div>
      </div>
    </div>
  );
}

function TestsTab({ canWrite }: { canWrite: boolean }) {
  const queryClient = useQueryClient();
  const testsQuery = useQuery({
    queryKey: ['spoc-admin', 'tests'],
    queryFn: () => api.get<SpocTestDto[]>('/spoc-admin/tests'),
  });
  const [selectedId, setSelectedId] = useState<string>('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingTest, setEditingTest] = useState<SpocTestDto | null>(null);
  const [editingQuestion, setEditingQuestion] = useState<string | 'new' | null>(null);
  const [removingQuestion, setRemovingQuestion] = useState<SpocQuestionDto | null>(null);
  const [importing, setImporting] = useState(false);
  const [creatingFromWorkbook, setCreatingFromWorkbook] = useState(false);
  const [skippedRows, setSkippedRows] = useState<{ row: number; reason: string }[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const workbookFileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!selectedId && testsQuery.data?.length) {
      setSelectedId(testsQuery.data[0]!.id);
    }
  }, [selectedId, testsQuery.data]);

  const detailQuery = useQuery({
    queryKey: ['spoc-admin', 'test', selectedId],
    queryFn: () => api.get<SpocTestDetail>(`/spoc-admin/tests/${selectedId}`),
    enabled: Boolean(selectedId),
  });

  const downloadTemplate = async () => {
    try {
      saveBlob(await fetchFile('/spoc-admin/questions/template', { fallbackName: 'spoc-questions-template.xlsx' }));
    } catch (e) {
      toastError(e);
    }
  };

  const importQuestions = async (file: File | undefined) => {
    if (!file || !selectedId) return;
    setImporting(true);
    setSkippedRows([]);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await upload<{ importedCount: number; skipped: { row: number; reason: string }[] }>(
        `/spoc-admin/tests/${selectedId}/questions/import`,
        fd,
      );
      setSkippedRows(res.skipped ?? []);
      toast.success(`Imported ${res.importedCount} question(s)${res.skipped?.length ? ` (${res.skipped.length} skipped)` : ''}`);
      void queryClient.invalidateQueries({ queryKey: ['spoc-admin'] });
    } catch (e) {
      toastError(e);
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const createFromWorkbook = async (file: File | undefined) => {
    if (!file) return;
    setCreatingFromWorkbook(true);
    setSkippedRows([]);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await upload<{ importedCount: number; skipped: { row: number; reason: string }[]; test: SpocTestDetail }>(
        '/spoc-admin/tests/import-workbook',
        fd,
      );
      setSelectedId(res.test.id);
      setSkippedRows(res.skipped ?? []);
      toast.success(`Created "${res.test.title}" with ${res.importedCount} question(s) (${res.test.durationMinutes} min · ${res.test.totalMarks} marks)`);
      void queryClient.invalidateQueries({ queryKey: ['spoc-admin'] });
    } catch (e) {
      toastError(e);
    } finally {
      setCreatingFromWorkbook(false);
      if (workbookFileRef.current) workbookFileRef.current.value = '';
    }
  };

  const changeStatus = useMutation({
    mutationFn: (status: (typeof SPOC_TEST_STATUSES)[number]) =>
      api.post<SpocTestDetail>(`/spoc-admin/tests/${selectedId}/status`, { status }),
    onSuccess: (res) => {
      toast.success(`Test status: ${humanize(res.status)}`);
      void queryClient.invalidateQueries({ queryKey: ['spoc-admin'] });
    },
    onError: (e) => toastError(e),
  });

  const removeQuestion = useMutation({
    mutationFn: (qid: string) => api.delete(`/spoc-admin/questions/${qid}`),
    onSuccess: () => {
      toast.success('Question removed');
      setRemovingQuestion(null);
      void queryClient.invalidateQueries({ queryKey: ['spoc-admin'] });
    },
    onError: (e) => toastError(e),
  });

  const detail = detailQuery.data;
  const isDraft = detail?.status === 'draft';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(testsQuery.data ?? []).map((t) => (
            <Button
              key={t.id}
              size="sm"
              variant={t.id === selectedId ? 'primary' : 'secondary'}
              onClick={() => {
                setSelectedId(t.id);
                setEditingQuestion(null);
                setSkippedRows([]);
              }}
            >
              {t.title} ({t.questionCount} Q)
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => void downloadTemplate()}>
            <Download aria-hidden className="size-4" /> Questions Excel Template
          </Button>
          {canWrite && (
            <>
              <input
                ref={workbookFileRef}
                type="file"
                accept=".xlsx,.csv"
                className="sr-only"
                onChange={(e) => void createFromWorkbook(e.target.files?.[0])}
              />
              <Button variant="secondary" size="sm" loading={creatingFromWorkbook} onClick={() => workbookFileRef.current?.click()}>
                <Upload aria-hidden className="size-4" /> Create Test from Excel
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  setEditingTest(null);
                  setDialogOpen(true);
                }}
              >
                <Plus aria-hidden className="size-4" /> New SPOC Test
              </Button>
            </>
          )}
        </div>
      </div>

      {testsQuery.isPending ? (
        <LoadingBlock />
      ) : (testsQuery.data ?? []).length === 0 ? (
        <Card>
          <EmptyState
            icon={ClipboardCheck}
            title="No SPOC tests created yet"
            description="Create a test, download the Excel question template, and upload your questions."
            action={
              canWrite ? (
                <div className="flex flex-wrap justify-center gap-2">
                  <Button variant="secondary" loading={creatingFromWorkbook} onClick={() => workbookFileRef.current?.click()}>
                    <Upload aria-hidden className="size-4" /> Create Test from Excel
                  </Button>
                  <Button
                    onClick={() => {
                      setEditingTest(null);
                      setDialogOpen(true);
                    }}
                  >
                    <Plus aria-hidden className="size-4" /> Create SPOC Test
                  </Button>
                </div>
              ) : undefined
            }
          />
        </Card>
      ) : detailQuery.isPending ? (
        <LoadingBlock />
      ) : detailQuery.isError ? (
        <ErrorState error={detailQuery.error} onRetry={() => void detailQuery.refetch()} />
      ) : detail ? (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <CardTitle>{detail.title}</CardTitle>
                  <StatusBadge status={detail.status} />
                  {detail.targetGroup && <Badge tone="neutral">Group: {detail.targetGroup}</Badge>}
                </div>
                <CardDescription className="mt-1">
                  {detail.questionCount} questions · {detail.totalMarks} marks · {detail.durationMinutes} min · pass {detail.passPercent}% · max {detail.maxAttempts} attempt(s)
                </CardDescription>
              </div>
              {canWrite && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setEditingTest(detail);
                      setDialogOpen(true);
                    }}
                  >
                    <Pencil aria-hidden className="size-3.5" /> Settings
                  </Button>
                  {isDraft && (
                    <Button size="sm" loading={changeStatus.isPending} onClick={() => changeStatus.mutate('published')}>
                      <Send aria-hidden className="size-3.5" /> Publish
                    </Button>
                  )}
                  {detail.status === 'published' && (
                    <Button variant="secondary" size="sm" loading={changeStatus.isPending} onClick={() => changeStatus.mutate('closed')}>
                      <Lock aria-hidden className="size-3.5" /> Close
                    </Button>
                  )}
                  {detail.status === 'closed' && (
                    <Button variant="secondary" size="sm" loading={changeStatus.isPending} onClick={() => changeStatus.mutate('published')}>
                      <RotateCcw aria-hidden className="size-3.5" /> Reopen
                    </Button>
                  )}
                  {detail.status !== 'archived' && !isDraft && (
                    <Button variant="ghost" size="sm" loading={changeStatus.isPending} onClick={() => changeStatus.mutate('archived')}>
                      <Archive aria-hidden className="size-3.5" /> Archive
                    </Button>
                  )}
                  {detail.status === 'published' && detail.submissions === 0 && (
                    <Button variant="ghost" size="sm" loading={changeStatus.isPending} onClick={() => changeStatus.mutate('draft')}>
                      Back to draft
                    </Button>
                  )}
                </div>
              )}
            </div>
          </CardHeader>

          <CardContent className="space-y-4">
            {canWrite && isDraft && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border bg-surface-raised px-4 py-3">
                <p className="text-sm text-fg-muted">
                  Import MCQ questions from Excel (.xlsx / .csv) with columns: <strong>Question, Option A..D, Correct Answer, Marks</strong>
                </p>
                <div className="flex flex-wrap gap-2">
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".xlsx,.csv"
                    className="sr-only"
                    onChange={(e) => void importQuestions(e.target.files?.[0])}
                  />
                  <Button variant="secondary" size="sm" loading={importing} onClick={() => fileRef.current?.click()}>
                    <Upload aria-hidden className="size-4" /> Import Questions Excel
                  </Button>
                  <Button size="sm" onClick={() => setEditingQuestion('new')}>
                    <Plus aria-hidden className="size-4" /> Add Question
                  </Button>
                </div>
              </div>
            )}

            {!isDraft && (
              <p className="text-xs text-fg-subtle">
                Questions are locked once published. {detail.submissions === 0 ? 'Click "Back to draft" if you need to add or edit questions.' : ''}
              </p>
            )}

            {skippedRows.length > 0 && (
              <div className="rounded-control border border-warning/40 bg-warning-soft/50 p-3 text-xs">
                <p className="font-medium text-fg">Skipped {skippedRows.length} row(s) during import:</p>
                <ul className="mt-1 list-disc pl-4 text-fg-muted">
                  {skippedRows.slice(0, 10).map((s) => (
                    <li key={s.row}>
                      Row {s.row}: {s.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {editingQuestion === 'new' && (
              <QuestionEditor testId={detail.id} question={null} onDone={() => setEditingQuestion(null)} />
            )}

            {detail.questions.length === 0 ? (
              <EmptyState
                icon={FileSpreadsheet}
                title="No questions in this test yet"
                description="Import your questions from Excel or add them one by one while the test is in draft."
                compact
              />
            ) : (
              <ol className="space-y-3">
                {detail.questions.map((q, idx) =>
                  editingQuestion === q.id ? (
                    <li key={q.id}>
                      <QuestionEditor testId={detail.id} question={q} onDone={() => setEditingQuestion(null)} />
                    </li>
                  ) : (
                    <li key={q.id} className="rounded-control border p-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-sm font-medium text-fg">
                          <span className="mr-1.5 text-fg-subtle">{idx + 1}.</span>
                          <span className="whitespace-pre-line">{q.text}</span>
                        </p>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <Badge tone="neutral">{q.marks} mark{q.marks === 1 ? '' : 's'}</Badge>
                          {canWrite && isDraft && (
                            <>
                              <Button variant="ghost" size="icon" aria-label="Edit question" onClick={() => setEditingQuestion(q.id)}>
                                <Pencil aria-hidden className="size-3.5" />
                              </Button>
                              <Button variant="ghost" size="icon" aria-label="Delete question" onClick={() => setRemovingQuestion(q)}>
                                <Trash2 aria-hidden className="size-3.5 text-danger" />
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                      <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
                        {q.options.map((o, oi) => (
                          <li
                            key={o.id}
                            className={`flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs ${
                              o.isCorrect ? 'border-success/40 bg-success-soft text-fg font-medium' : 'text-fg-muted'
                            }`}
                          >
                            {o.isCorrect && <CheckCircle2 aria-hidden className="size-3.5 shrink-0 text-success" />}
                            <span>{String.fromCharCode(65 + oi)}. {o.text}</span>
                          </li>
                        ))}
                      </ul>
                    </li>
                  ),
                )}
              </ol>
            )}
          </CardContent>
        </Card>
      ) : null}

      <TestSettingsDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        test={editingTest}
        onSaved={(id) => setSelectedId(id)}
      />

      <ConfirmDialog
        open={Boolean(removingQuestion)}
        onOpenChange={(o) => !o && setRemovingQuestion(null)}
        title="Delete question?"
        description="This removes the question and its options from the draft test."
        confirmLabel="Delete"
        tone="danger"
        loading={removeQuestion.isPending}
        onConfirm={() => removingQuestion && removeQuestion.mutate(removingQuestion.id)}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Tab 3: Marks & Results (Admin view)
 * ------------------------------------------------------------------ */

function ResultsTab() {
  const [testId, setTestId] = useState('');
  const testsQuery = useQuery({
    queryKey: ['spoc-admin', 'tests'],
    queryFn: () => api.get<SpocTestDto[]>('/spoc-admin/tests'),
  });
  const resultsQuery = useQuery({
    queryKey: ['spoc-admin', 'results', testId],
    queryFn: () => api.get<SpocAttemptAdminRow[]>(`/spoc-admin/results${testId ? `?testId=${encodeURIComponent(testId)}` : ''}`),
  });

  const exportMarks = async () => {
    try {
      saveBlob(
        await fetchFile(`/spoc-admin/results/export${testId ? `?testId=${encodeURIComponent(testId)}` : ''}`, {
          fallbackName: 'spoc-marks.xlsx',
        }),
      );
    } catch (e) {
      toastError(e);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle className="flex items-center gap-2">
            <Award aria-hidden className="size-5" /> SPOC Test Marks &amp; Attempts
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label="Filter by test"
              value={testId}
              onChange={(e) => setTestId(e.target.value)}
              options={[
                { value: '', label: 'All tests' },
                ...(testsQuery.data ?? []).map((t) => ({ value: t.id, label: t.title })),
              ]}
            />
            <Button variant="secondary" size="sm" onClick={() => void exportMarks()}>
              <Download aria-hidden className="size-4" /> Export Marks (.xlsx)
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {resultsQuery.isPending ? (
          <LoadingBlock />
        ) : resultsQuery.isError ? (
          <ErrorState error={resultsQuery.error} onRetry={() => void resultsQuery.refetch()} />
        ) : resultsQuery.data.length === 0 ? (
          <EmptyState icon={Award} title="No SPOC attempts yet" description="Once SPOC users attend a published test, their scores appear here." compact />
        ) : (
          <div className="overflow-x-auto rounded-control border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-surface-raised text-left text-xs text-fg-subtle uppercase">
                  <th className="px-3 py-2 font-medium">SPOC</th>
                  <th className="px-3 py-2 font-medium">Test</th>
                  <th className="px-3 py-2 font-medium">Attempt</th>
                  <th className="px-3 py-2 font-medium">Score</th>
                  <th className="px-3 py-2 font-medium">Percentage</th>
                  <th className="px-3 py-2 font-medium">Result</th>
                  <th className="px-3 py-2 font-medium">Submitted</th>
                </tr>
              </thead>
              <tbody>
                {resultsQuery.data.map((r) => (
                  <tr key={r.attemptId} className="border-b last:border-b-0">
                    <td className="px-3 py-2">
                      <p className="font-medium text-fg">{r.spocName}</p>
                      <p className="text-xs text-fg-muted">
                        {r.email}
                        {r.organization ? ` · ${r.organization}` : ''}
                        {r.groupName ? ` · ${r.groupName}` : ''}
                      </p>
                    </td>
                    <td className="px-3 py-2">{r.testTitle}</td>
                    <td className="px-3 py-2 tabular-nums">#{r.attemptNumber}</td>
                    <td className="px-3 py-2 font-medium tabular-nums">
                      {r.submittedAt ? `${r.score}/${r.totalMarks}` : '—'}
                    </td>
                    <td className="px-3 py-2 tabular-nums">{bpsText(r.percentBps)}</td>
                    <td className="px-3 py-2">
                      {r.submittedAt ? (
                        <Badge tone={r.passed ? 'success' : 'danger'}>{r.passed ? 'Pass' : 'Fail'}</Badge>
                      ) : (
                        <Badge tone="warning">In progress</Badge>
                      )}
                    </td>
                    <td className="px-3 py-2 text-xs text-fg-muted">
                      {r.submittedAt ? dateTime(r.submittedAt) : `Started ${dateTime(r.startedAt)}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/* ------------------------------------------------------------------ *
 * Main Admin Addon Page
 * ------------------------------------------------------------------ */

const TABS = ['credentials', 'tests', 'results'] as const;

export function SpocAdminPage() {
  const { can } = useAuth();
  const canWrite = can('spoc:write');
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const tab = (TABS as readonly string[]).includes(params.get('tab') ?? '') ? params.get('tab')! : 'credentials';

  const settingsQuery = useQuery({
    queryKey: ['spoc-admin', 'settings'],
    queryFn: () => api.get<{ spocLoginEnabled: boolean }>('/spoc-admin/settings'),
  });

  const toggleLogin = useMutation({
    mutationFn: (enabled: boolean) =>
      api.patch<{ spocLoginEnabled: boolean }>('/spoc-admin/settings', { spocLoginEnabled: enabled }),
    onSuccess: (res) => {
      toast.success(res.spocLoginEnabled ? 'SPOC login form enabled on CRM Login' : 'SPOC login form hidden from CRM Login');
      void queryClient.invalidateQueries({ queryKey: ['spoc-admin', 'settings'] });
      void queryClient.invalidateQueries({ queryKey: ['public', 'login-config'] });
    },
    onError: (e) => toastError(e),
  });

  const spocLoginEnabled = Boolean(settingsQuery.data?.spocLoginEnabled);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Admin Addon — SPOC Test Portal"
        description="Toggle SPOC login visibility on the CRM login page, upload SPOC credentials via Excel, upload test questions via Excel, and review marks."
      />

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 py-4">
          <Checkbox
            id="spoc-login-toggle"
            checked={spocLoginEnabled}
            disabled={!canWrite || settingsQuery.isPending || toggleLogin.isPending}
            onCheckedChange={(checked) => toggleLogin.mutate(checked === true)}
            label={<span className="font-medium text-fg">Display SPOC login form on CRM Login page</span>}
            description="When checked, a SPOC tab appears at /app/login so SPOC users can sign in, attend their assigned test, and see marks only (no answers)."
          />
          <Badge tone={spocLoginEnabled ? 'success' : 'neutral'}>
            {spocLoginEnabled ? 'Visible on CRM Login' : 'Hidden from CRM Login'}
          </Badge>
        </CardContent>
      </Card>

      <Tabs value={tab} onValueChange={(t) => setParams(t === 'credentials' ? {} : { tab: t })}>
        <TabsList>
          <TabsTrigger value="credentials">
            <UsersRound aria-hidden className="size-4" /> SPOC Credentials (Excel)
          </TabsTrigger>
          <TabsTrigger value="tests">
            <ClipboardCheck aria-hidden className="size-4" /> Tests &amp; Questions (Excel)
          </TabsTrigger>
          <TabsTrigger value="results">
            <Award aria-hidden className="size-4" /> Marks &amp; Results
          </TabsTrigger>
        </TabsList>

        <TabsContent value="credentials" className="pt-4">
          <CredentialsTab canWrite={canWrite} />
        </TabsContent>
        <TabsContent value="tests" className="pt-4">
          <TestsTab canWrite={canWrite} />
        </TabsContent>
        <TabsContent value="results" className="pt-4">
          <ResultsTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}
