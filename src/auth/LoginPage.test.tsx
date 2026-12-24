import type { SessionResponse } from '@ims/shared';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, Outlet } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { describe, expect, it, vi } from 'vitest';
import { AppProviders } from '@/providers/AppProviders';
import { createTestQueryClient, jsonResponse } from '@/test/render';
import { AuthProvider } from './AuthProvider';
import { RequireAuth } from './guards';
import { LoginPage } from './LoginPage';

const session: SessionResponse = {
  csrfToken: 'csrf-after-login-0123456789abcdefghijk',
  user: {
    id: '0190a0a0-0000-7000-8000-000000000001',
    name: 'Priya Sharma',
    email: 'priya@institute.test',
    phone: null,
    role: 'owner',
    accountType: 'team',
    jobRole: null,
    studentId: null,
    trainerId: null,
    hasPhoto: false,
    permissions: ['*'],
    mustChangePassword: false,
    lastLoginAt: null,
  },
  institute: {
    name: 'Apex Skills Academy', legalName: null, tagline: null, logoUrl: null, email: null, phone: null, website: null,
    address: null, taxId: null,
    cin: null,
    receiptNote: null,
    receiptTerms: null,
    signatoryName: null,
    billStartNumber: 848,
    hasReceiptLogo: false,
    hasSignature: false, timezone: 'Asia/Kolkata', currency: 'INR', locale: 'en-IN', fiscalYearStartMonth: 4,
    weekStartsOn: 1, studentCodePrefix: 'STU', admissionNumberPrefix: 'ADM', receiptNumberPrefix: 'RCT', leadCodePrefix: 'LEAD',
    expenseCodePrefix: 'EXP', expenseApprovalRequired: false, dueReminderDays: 3, unassignedAlertDays: 7, reportRecipients: [], spocLoginEnabled: false,
  },
};

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

/** Route-aware fetch mock: anonymous until a successful login. */
function mockApi(loginResult: 'ok' | 'invalid') {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      calls.push({ url, method, headers: (init.headers ?? {}) as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication is required' } }, 401);
      }
      if (url.endsWith('/auth/csrf')) return jsonResponse({ success: true, data: { csrfToken: 'csrf-anon-0123456789abcdefghijklmnop' } });
      if (url.endsWith('/auth/login')) {
        return loginResult === 'ok'
          ? jsonResponse({ success: true, data: session })
          : jsonResponse({ success: false, error: { code: 'INVALID_CREDENTIALS', message: 'The email or password is incorrect.' } }, 401);
      }
      return jsonResponse({ success: false, error: { code: 'NOT_FOUND', message: 'not mocked' } }, 404);
    }),
  );
  return calls;
}

function renderLogin(initialPath = '/login') {
  const router = createMemoryRouter(
    [
      {
        element: (
          <AuthProvider>
            <Outlet />
          </AuthProvider>
        ),
        children: [
          { path: '/login', element: <LoginPage /> },
          { path: '/interview/login', element: <LoginPage portal="interview" /> },
          { path: '/super-admin/login', element: <LoginPage portal="super-admin" /> },
          { path: '/', element: <p>Dashboard home</p> },
          { path: '/payments', element: <p>Payments page</p> },
          // Like the real app: a page that needs a session.
          { path: '/protected', element: <RequireAuth><p>Protected page</p></RequireAuth> },
        ],
      },
    ],
    { initialEntries: [initialPath] },
  );
  const user = userEvent.setup();
  render(
    <AppProviders queryClient={createTestQueryClient()}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return { user, router };
}

describe('LoginPage', () => {
  it('validates the form before calling the API', async () => {
    const calls = mockApi('ok');
    const { user } = renderLogin();

    await user.click(await screen.findByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('must be a valid email address')).toBeInTheDocument();
    expect(screen.getByText('Password is required')).toBeInTheDocument();
    expect(calls.some((c) => c.url.endsWith('/auth/login'))).toBe(false);
  });

  it('shows the server message for wrong credentials', async () => {
    mockApi('invalid');
    const { user } = renderLogin();

    await user.type(await screen.findByLabelText(/Email/), 'priya@institute.test');
    await user.type(screen.getByLabelText(/Password/), 'Wrong-Password-1');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('The email or password is incorrect.');
  });

  it('signs in with the CSRF header and returns to the requested page', async () => {
    const calls = mockApi('ok');
    const { user } = renderLogin('/login?next=%2Fpayments');

    await user.type(await screen.findByLabelText(/Email/), 'priya@institute.test');
    await user.type(screen.getByLabelText(/Password/), 'Correct-Horse-42');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('Payments page')).toBeInTheDocument();
    const login = calls.find((c) => c.url.endsWith('/auth/login'))!;
    expect(login.method).toBe('POST');
    expect(login.headers['X-CSRF-Token']).toBe('csrf-anon-0123456789abcdefghijklmnop');
    expect(login.body).toEqual({ email: 'priya@institute.test', password: 'Correct-Horse-42', portal: 'crm', audience: 'office' });
  });

  it('lands on a page that needs a session, without bouncing back to sign-in', async () => {
    mockApi('ok');
    const { user, router } = renderLogin('/login?next=%2Fprotected');

    await user.type(await screen.findByLabelText(/Email/), 'priya@institute.test');
    await user.type(screen.getByLabelText(/Password/), 'Correct-Horse-42');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('Protected page')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/protected');
  });

  it('adapts the wording and help links to who is signing in', async () => {
    mockApi('ok');
    const { user } = renderLogin();

    expect(await screen.findByRole('heading', { name: 'Office sign in' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /Student/ }));
    expect(screen.getByRole('heading', { name: 'Student portal' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Activate your portal login' })).toHaveAttribute('href', '/activate');
    await user.click(screen.getByRole('tab', { name: /Faculty/ }));
    expect(screen.getByRole('heading', { name: 'Faculty sign in' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Activate your portal login' })).not.toBeInTheDocument();
  });

  it('sends the selected CRM tab (office, faculty, student) for server validation', async () => {
    const calls = mockApi('ok');
    const { user } = renderLogin();

    await user.click(await screen.findByRole('tab', { name: /Faculty/ }));
    await user.type(screen.getByLabelText(/Email/), 'staff@institute.test');
    await user.type(screen.getByLabelText(/Password/), 'Correct-Horse-42');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/auth/login'))).toBe(true));
    expect(calls.find((c) => c.url.endsWith('/auth/login'))!.body).toMatchObject({
      portal: 'crm',
      audience: 'faculty',
    });
  });

  it('has no candidate tab on CRM Login: candidates use the Interview Portal', async () => {
    mockApi('ok');
    renderLogin();
    expect(await screen.findByRole('tab', { name: /Office/ })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Candidate/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole('tab')).toHaveLength(3);
  });

  it('gives the Interview Portal its own page on the same sign-in', async () => {
    const calls = mockApi('ok');
    const { user } = renderLogin('/interview/login');

    expect(await screen.findByRole('heading', { name: 'Interview Portal' })).toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.getByText(/mobile number as the password/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Use CRM Login' })).toHaveAttribute('href', '/login');

    await user.type(screen.getByLabelText(/Email/), 'cand@example.com');
    await user.type(screen.getByLabelText(/Password/), '9876543210');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/auth/login'))).toBe(true));
    expect(calls.find((c) => c.url.endsWith('/auth/login'))!.body).toMatchObject({ portal: 'interview' });
  });

  it('asks the server to admit only a super admin on the Super Admin page', async () => {
    const calls = mockApi('ok');
    const { user } = renderLogin('/super-admin/login');

    expect(await screen.findByRole('heading', { name: 'Super Admin sign in' })).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Email/), 'owner@institute.test');
    await user.type(screen.getByLabelText(/Password/), 'Correct-Horse-42');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/auth/login'))).toBe(true));
    expect(calls.find((c) => c.url.endsWith('/auth/login'))!.body).toMatchObject({ portal: 'super-admin' });
  });

  it('lets candidates choose an assessment module on Interview Portal sign-in and opens it directly', async () => {
    const calls: Call[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit = {}) => {
        const method = init.method ?? 'GET';
        calls.push({ url, method, headers: (init.headers ?? {}) as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined });
        if (url.endsWith('/auth/me')) {
          return jsonResponse({ success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication is required' } }, 401);
        }
        if (url.endsWith('/auth/csrf')) return jsonResponse({ success: true, data: { csrfToken: 'csrf-anon-0123456789abcdefghijklmnop' } });
        if (url.endsWith('/public/assessment/modules')) {
          return jsonResponse({
            success: true,
            data: [{ id: 'mod-python', title: 'Python Assessment', topic: 'Python', durationMinutes: 20, questionCount: 10 }],
          });
        }
        if (url.endsWith('/auth/login')) {
          return jsonResponse({
            success: true,
            data: { ...session, user: { ...session.user, accountType: 'candidate', permissions: [] }, selectedAssessmentId: 'inv-123' },
          });
        }
        return jsonResponse({ success: false, error: { code: 'NOT_FOUND', message: 'not mocked' } }, 404);
      }),
    );

    const router = createMemoryRouter(
      [
        {
          element: (
            <AuthProvider>
              <Outlet />
            </AuthProvider>
          ),
          children: [
            { path: '/interview/login', element: <LoginPage portal="interview" /> },
            { path: '/candidate/assessments/:id', element: <p>Selected test inv-123</p> },
          ],
        },
      ],
      { initialEntries: ['/interview/login'] },
    );
    const user = userEvent.setup();
    render(
      <AppProviders queryClient={createTestQueryClient()}>
        <RouterProvider router={router} />
      </AppProviders>,
    );

    const select = await screen.findByLabelText(/Assessment title \/ module/);
    await waitFor(() => expect(screen.getByRole('option', { name: /Python Assessment/ })).toBeInTheDocument());
    await user.selectOptions(select, 'mod-python');
    await user.type(screen.getByLabelText(/Email/), 'cand@example.com');
    await user.type(screen.getByLabelText(/Password/), '9876543210');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('Selected test inv-123')).toBeInTheDocument();
    expect(calls.find((c) => c.url.endsWith('/auth/login'))!.body).toMatchObject({ portal: 'interview', assessmentId: 'mod-python' });
  });

  it('ignores an off-site return address', async () => {
    mockApi('ok');
    const { user } = renderLogin('/login?next=%2F%2Fevil.example');

    await user.type(await screen.findByLabelText(/Email/), 'priya@institute.test');
    await user.type(screen.getByLabelText(/Password/), 'Correct-Horse-42');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(screen.getByText('Dashboard home')).toBeInTheDocument());
  });

  it('shows the SPOC login tab only when enabled by the administrator', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('/auth/me')) return jsonResponse({ success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication is required' } }, 401);
        if (url.endsWith('/auth/csrf')) return jsonResponse({ success: true, data: { csrfToken: 'csrf-anon-0123456789abcdefghijklmnop' } });
        if (url.endsWith('/auth/login-config')) return jsonResponse({ success: true, data: { spocLoginEnabled: true } });
        return jsonResponse({ success: false, error: { code: 'NOT_FOUND', message: 'not mocked' } }, 404);
      }),
    );

    const { user } = renderLogin('/login');
    const spocTab = await screen.findByRole('tab', { name: 'SPOC' });
    await user.click(spocTab);
    expect(await screen.findByText('SPOC sign in')).toBeInTheDocument();
  });
});
