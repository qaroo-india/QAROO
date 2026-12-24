import { loginSchema, type AssessmentModuleOption } from '@ims/shared';
import { useQuery } from '@tanstack/react-query';
import { Briefcase, ClipboardCheck, GraduationCap, LockKeyhole, Mail, Presentation, type LucideIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { Input, Select } from '@/components/ui/Input';
import { SegmentedItem, SegmentedList } from '@/components/ui/Segmented';
import { api, ApiRequestError } from '@/lib/api';
import { useZodForm } from '@/lib/forms';
import { AuthLayout } from './AuthLayout';
import { useAuth } from './AuthProvider';

/** Only same-app paths are honoured as a return target (no open redirects). */
function safeNext(value: string | null): string {
  // "/\evil.example" is read by browsers as "//evil.example" (another site).
  return value && value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/\\') ? value : '/';
}

/**
 * The website admin (/admin) is another page of this site and signs in here.
 * Its paths are left with a full page load; everything else is a route of
 * this app. Only this prefix leaves -- never an arbitrary URL.
 */
const OTHER_PAGE = /^\/admin(?:[/?#]|$)/;

function go(navigate: ReturnType<typeof useNavigate>, next: string) {
  if (OTHER_PAGE.test(next)) window.location.replace(next);
  else navigate(next, { replace: true });
}

type Audience = 'office' | 'faculty' | 'student' | 'spoc';

/**
 * Who is signing in on CRM Login:
 *   office  -- Owner & Administrator credentials only
 *   faculty -- Faculty / trainers and all other office/CRM/HR staff credentials
 *   student -- Student accounts only
 *   spoc    -- Single Point of Contact (SPOC) accounts (only displayed when Admin enables the checkbox)
 * Enforced on the server during /auth/login as well as shaping the form copy.
 */
const AUDIENCES: Record<Audience, { label: string; icon: LucideIcon; title: string; help: string; placeholder: string }> = {
  office: {
    label: 'Office',
    icon: Briefcase,
    title: 'Office sign in',
    help: 'For Admin & Owner credentials only. Faculty and office/CRM staff sign in under Faculty / Staff.',
    placeholder: 'admin@institute.com',
  },
  faculty: {
    label: 'Faculty / Staff',
    icon: Presentation,
    title: 'Faculty sign in',
    help: 'For faculty, trainers, counsellors, accountants, HR, interviewers and office staff.',
    placeholder: 'staff@institute.com',
  },
  student: {
    label: 'Student',
    icon: GraduationCap,
    title: 'Student portal',
    help: 'For student accounts only. Use the email you gave at admission to view classes, attendance, exams, fees and certificates.',
    placeholder: 'you@example.com',
  },
  spoc: {
    label: 'SPOC',
    icon: ClipboardCheck,
    title: 'SPOC sign in',
    help: 'For Single Point of Contact (SPOC) test credentials only. Sign in to attend your test and view your score.',
    placeholder: 'spoc@organization.com',
  },
};

/**
 * The three sign-in pages. They share one form and one sign-in service; the
 * server decides what each account reaches and where it lands.
 *   crm         -- /login: office staff, faculty, students (tabs change wording only)
 *   interview   -- /interview/login: candidates, interview admins, interviewers
 *   super-admin -- /super-admin/login: owners only (refused by the server otherwise)
 */
type Portal = 'crm' | 'interview' | 'super-admin';

const PORTAL_COPY: Record<Exclude<Portal, 'crm'>, { title: string; help: string; placeholder: string }> = {
  interview: {
    title: 'Interview Portal',
    help: 'Candidates: sign in with the email on your application, and your mobile number as the password. Interview staff: your email and password.',
    placeholder: 'you@example.com',
  },
  'super-admin': {
    title: 'Super Admin sign in',
    help: 'For the institute owner only. Everyone else signs in through CRM Login.',
    placeholder: 'owner@institute.com',
  },
};
const AUDIENCE_KEYS = Object.keys(AUDIENCES) as Audience[];
const STORAGE_KEY = 'ims.login.audience';

function rememberedAudience(): Audience | null {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return AUDIENCE_KEYS.includes(value as Audience) ? (value as Audience) : null;
  } catch {
    return null;
  }
}

function remember(audience: Audience): void {
  try {
    localStorage.setItem(STORAGE_KEY, audience);
  } catch {
    // Private mode or blocked storage: the tab just isn't remembered.
  }
}

export function LoginPage({ portal = 'crm' }: { portal?: Portal }) {
  const auth = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const loginConfigQuery = useQuery({
    queryKey: ['public', 'login-config'],
    queryFn: async () => {
      try {
        return await api.get<{ spocLoginEnabled: boolean }>('/auth/login-config');
      } catch {
        return { spocLoginEnabled: false };
      }
    },
    enabled: portal === 'crm',
    staleTime: 30_000,
    retry: false,
  });

  const spocLoginEnabled = Boolean(loginConfigQuery.data?.spocLoginEnabled);
  const visibleAudienceKeys: Audience[] = spocLoginEnabled
    ? ['office', 'faculty', 'student', 'spoc']
    : ['office', 'faculty', 'student'];

  const next = safeNext(params.get('next') ?? (portal === 'super-admin' ? '/console' : null));
  const justReset = params.get('reset') === '1';
  const fromUrl = params.get('as') as Audience | null;
  const rawAudience: Audience = fromUrl && AUDIENCE_KEYS.includes(fromUrl) ? fromUrl : (rememberedAudience() ?? 'office');
  const audience: Audience = visibleAudienceKeys.includes(rawAudience) ? rawAudience : 'office';
  const copy = portal === 'crm' ? AUDIENCES[audience] : PORTAL_COPY[portal];
  const [formError, setFormError] = useState<string | null>(null);

  const form = useZodForm(loginSchema, {
    defaultValues: {
      email: params.get('email') ?? '',
      password: '',
      audience: portal === 'crm' ? audience : undefined,
      assessmentId: portal === 'interview' ? (params.get('assessment') ?? '') : '',
    },
  });

  useEffect(() => {
    form.setValue('audience', portal === 'crm' ? audience : undefined);
  }, [form, portal, audience]);

  const modulesQuery = useQuery({
    queryKey: ['public', 'assessment-modules'],
    queryFn: async () => {
      try {
        return await api.get<AssessmentModuleOption[]>('/public/assessment/modules');
      } catch {
        return [];
      }
    },
    enabled: portal === 'interview',
    staleTime: 60_000,
    retry: false,
  });

  if (auth.status === 'authenticated') {
    const landing = auth.selectedAssessmentId ? `/candidate/assessments/${auth.selectedAssessmentId}` : next;
    if (OTHER_PAGE.test(landing)) {
      window.location.replace(landing);
      return null;
    }
    return <Navigate to={landing} replace />;
  }

  const choose = (value: Audience) => {
    remember(value);
    setFormError(null);
    setParams(
      (current) => {
        const p = new URLSearchParams(current);
        p.set('as', value);
        return p;
      },
      { replace: true, state: location.state },
    );
  };

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      const payload =
        portal === 'interview' && values.assessmentId
          ? { email: values.email, password: values.password, assessmentId: values.assessmentId }
          : { email: values.email, password: values.password, ...(portal === 'crm' ? { audience } : {}) };
      const session = await auth.signIn({ ...payload, portal });
      if (portal === 'crm') remember(audience);
      const target = session.selectedAssessmentId ? `/candidate/assessments/${session.selectedAssessmentId}` : next;
      go(navigate, target);
    } catch (error) {
      setFormError(error instanceof ApiRequestError ? error.message : 'Could not sign in. Please try again.');
    }
  });

  return (
    <AuthLayout variant={portal === 'interview' ? 'interview' : 'default'}>
      {portal === 'crm' && (
        <SegmentedList
          label="Who is signing in"
          className={visibleAudienceKeys.length === 4 ? 'grid grid-cols-4 gap-1 rounded-control border bg-surface p-1' : 'grid grid-cols-3 gap-1 rounded-control border bg-surface p-1'}
        >
          {visibleAudienceKeys.map((key) => {
            const { label, icon: Icon } = AUDIENCES[key];
            return (
              <SegmentedItem key={key} selected={key === audience} onClick={() => choose(key)} className="px-2 py-2">
                <Icon aria-hidden className="size-4" />
                {label}
              </SegmentedItem>
            );
          })}
        </SegmentedList>
      )}

      <div key={`${portal}-${audience}`} className="animate-fade-in space-y-1.5">
        <h1 className="text-2xl font-semibold tracking-tight text-fg">{copy.title}</h1>
        <p className="text-sm text-fg-muted">{copy.help}</p>
      </div>

      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {justReset && !formError && (
          <div role="status" className="rounded-control border border-success/35 bg-success-soft px-3 py-2.5 text-sm text-fg">
            Your password is set. Sign in with it now.
          </div>
        )}
        {formError && (
          <div role="alert" className="rounded-control border border-danger/35 bg-danger-soft px-3 py-2.5 text-sm text-danger">
            {formError}
          </div>
        )}
        <Field label={portal === 'crm' && audience === 'spoc' ? 'Username / Mail ID' : 'Email'} error={form.formState.errors.email?.message} required>
          <Input
            type={portal === 'crm' && audience === 'spoc' ? 'text' : 'email'}
            autoComplete="username"
            autoFocus
            placeholder={copy.placeholder}
            leading={<Mail aria-hidden className="size-4" />}
            {...form.register('email')}
          />
        </Field>
        <Field label="Password" error={form.formState.errors.password?.message} required>
          <Input
            type="password"
            autoComplete="current-password"
            leading={<LockKeyhole aria-hidden className="size-4" />}
            {...form.register('password')}
          />
        </Field>
        {portal === 'interview' && (
          <Field
            label="Assessment title / module"
            hint="Candidates: choose your assessment module (each credential allows up to 2 sign-ins)."
            error={form.formState.errors.assessmentId?.message}
          >
            <Select
              placeholder={
                modulesQuery.isPending
                  ? 'Loading assessment modules…'
                  : (modulesQuery.data?.length ?? 0) > 0
                    ? 'Select an assessment module (candidates)'
                    : 'No published modules available yet'
              }
              options={(modulesQuery.data ?? []).map((m) => ({
                value: m.id,
                label: `${m.title}${m.topic && m.topic.toLowerCase() !== m.title.toLowerCase() ? ` — ${m.topic}` : ''} (${m.questionCount} Qs · ${m.durationMinutes} min)`,
              }))}
              {...form.register('assessmentId')}
            />
          </Field>
        )}
        <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>
          Sign in
        </Button>
      </form>

      <div className="space-y-1.5 text-center text-sm">
        <p>
          <Link to="/forgot-password" className="text-primary hover:underline">Forgot your password?</Link>
        </p>
        {portal === 'crm' && audience === 'student' && (
          <p className="text-fg-subtle">
            First time here? <Link to="/activate" className="text-primary hover:underline">Activate your portal login</Link>
          </p>
        )}
        {portal === 'crm' && audience === 'faculty' && <p className="text-fg-subtle">No login yet? Ask the institute office to give you one.</p>}
        {portal === 'crm' && audience === 'office' && <p className="text-fg-subtle">Staff accounts are created by the owner.</p>}
        {portal === 'crm' && audience === 'spoc' && <p className="text-fg-subtle">SPOC logins are issued by the administrator. After signing in, you can attend your test and view marks only.</p>}
        {portal === 'interview' && (
          <p className="text-fg-subtle">
            Not applied yet? <a href="/careers#apply" className="text-primary hover:underline">Fill out the application form</a>
          </p>
        )}
        {portal === 'interview' && (
          <p className="text-fg-subtle">
            Office staff? <Link to="/login" className="text-primary hover:underline">Use CRM Login</Link>
          </p>
        )}
        <p className="pt-1 text-fg-subtle">
          <a href="/" className="text-primary hover:underline">Back to public website</a>
        </p>
      </div>
    </AuthLayout>
  );
}

// Re-exported for existing imports (the sidebar uses it).
export { BrandMark, BrandLogo } from './AuthLayout';
