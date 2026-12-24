import type { SessionResponse, SessionUser } from '@ims/shared';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, Outlet } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '@/auth/AuthProvider';
import { AppProviders } from '@/providers/AppProviders';
import { createTestQueryClient, jsonResponse } from '@/test/render';
import type { RequestDetailDto } from './api';
import { InboxPanel } from './InboxPanel';
import { RequestsPage } from './RequestsPage';

const institute = {
  name: 'Apex Skills Academy', legalName: null, tagline: null, logoUrl: null, email: null, phone: null, website: null, address: null, taxId: null, cin: null,
  receiptNote: null, receiptTerms: null, signatoryName: null, billStartNumber: 848, hasReceiptLogo: false, hasSignature: false, timezone: 'Asia/Kolkata',
  currency: 'INR', locale: 'en-IN', fiscalYearStartMonth: 4, weekStartsOn: 1, studentCodePrefix: 'STU', admissionNumberPrefix: 'ADM', receiptNumberPrefix: 'RCT',
  leadCodePrefix: 'LEAD', expenseCodePrefix: 'EXP', expenseApprovalRequired: false, dueReminderDays: 3, unassignedAlertDays: 7, reportRecipients: [], spocLoginEnabled: false,
} as SessionResponse['institute'];

const person = (over: Partial<SessionUser>): SessionResponse => ({
  csrfToken: 'csrf-0123456789abcdefghijklmnopqrstuv',
  institute,
  user: {
    id: 'u-staff', name: 'Asha Rao', email: 'asha@institute.test', phone: null, role: 'staff', accountType: 'team', jobRole: null, studentId: null, trainerId: null,
    hasPhoto: false, permissions: ['leads:read'], mustChangePassword: false, lastLoginAt: null, ...over,
  },
});

const detail = (over: Partial<RequestDetailDto> = {}): RequestDetailDto => ({
  id: 'r1', type: 'permission', module: 'crm', subject: 'See student profiles', status: 'open',
  requester: { id: 'u-staff', name: 'Asha Rao', email: 'asha@institute.test', accountType: 'team' }, assignee: null,
  requestedPermission: 'students:read', requestedModule: null, decision: null, decisionNote: null, decidedAt: null,
  lastMessageAt: '2026-11-27T08:00:00.000Z', createdAt: '2026-11-27T08:00:00.000Z', unread: false,
  lastMessage: { body: 'I handle admissions calls.', senderName: 'Asha Rao' },
  messages: [{ id: 'm1', kind: 'message', body: 'I handle admissions calls.', senderId: 'u-staff', senderName: 'Asha Rao', fromSuperAdmin: false, recipientId: null, createdAt: '2026-11-27T08:00:00.000Z' }],
  ...over,
});

type Call = { url: string; method: string; body: unknown };

function mockApi(session: SessionResponse, request = detail()) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, method, body });
      const path = url.replace(/^.*\/api\/v1/, '').split('?')[0];
      if (path === '/auth/me') return jsonResponse({ success: true, data: session });
      if (path === '/auth/csrf') return jsonResponse({ success: true, data: { csrfToken: session.csrfToken } });
      if ((path === '/requests' || path === '/requests/inbox') && method === 'GET') {
        return jsonResponse({ success: true, data: { items: [request], page: 1, limit: 100, total: 1, totalPages: 1, unread: 0 } });
      }
      if (path === '/requests' && method === 'POST') return jsonResponse({ success: true, data: { ...request, ...body } }, 201);
      if (path === `/requests/${request.id}`) return jsonResponse({ success: true, data: request });
      if (path === `/requests/${request.id}/status`) return jsonResponse({ success: true, data: { ...request, status: body.status } });
      if (path?.startsWith(`/requests/${request.id}/`)) return jsonResponse({ success: true, data: {} });
      return jsonResponse({ success: false, error: { code: 'NOT_FOUND', message: 'not mocked' } }, 404);
    }),
  );
  return calls;
}

function renderAt(path: string, page: React.ReactNode) {
  const router = createMemoryRouter(
    [
      {
        element: (
          <AuthProvider>
            <Outlet />
          </AuthProvider>
        ),
        children: [
          { path: '/requests', element: page },
          { path: '/console', element: <p>Console inbox</p> },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  render(
    <AppProviders queryClient={createTestQueryClient()}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return userEvent.setup();
}

afterEach(() => vi.unstubAllGlobals());

describe('Help & requests', () => {
  it('lets office staff ask for a permission they do not hold', async () => {
    const calls = mockApi(person({}));
    const user = renderAt('/requests', <RequestsPage />);
    await user.click(await screen.findByRole('button', { name: /new request/i }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText(/kind of request/i), 'permission');
    const picker = within(dialog).getByLabelText(/^permission/i);
    // Already held: not offered.
    expect(within(picker).queryByRole('option', { name: 'Enquiries & leads: View' })).toBeNull();
    await user.selectOptions(picker, 'students:read');
    await user.type(within(dialog).getByLabelText(/subject/i), 'See student profiles');
    await user.type(within(dialog).getByLabelText(/message/i), 'I handle admissions calls.');
    await user.click(within(dialog).getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/requests'))).toBe(true));
    expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/requests'))!.body).toEqual({
      type: 'permission', subject: 'See student profiles', body: 'I handle admissions calls.', module: 'crm', requestedPermission: 'students:read',
    });
  });

  it('gives a candidate a support form only', async () => {
    const calls = mockApi(person({ id: 'u-cand', accountType: 'candidate', permissions: [] }));
    const user = renderAt('/requests', <RequestsPage />);
    expect(await screen.findByRole('heading', { name: 'Help & support' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /ask for help/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByLabelText(/kind of request/i)).toBeNull();
    await user.type(within(dialog).getByLabelText(/subject/i), 'Test link');
    await user.type(within(dialog).getByLabelText(/message/i), 'It does not open.');
    await user.click(within(dialog).getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/requests'))?.body).toEqual({ type: 'support', subject: 'Test link', body: 'It does not open.' }));
  });

  it('shows the requester the conversation, with no decision buttons', async () => {
    mockApi(person({}));
    renderAt('/requests?request=r1', <RequestsPage />);
    expect(await screen.findByRole('heading', { name: 'See student profiles' })).toBeInTheDocument();
    expect(screen.getByText('Students: View')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.getByRole('button', { name: /close request/i })).toBeInTheDocument();
  });

  it('sends the Super Admin to the console inbox', async () => {
    mockApi(person({ id: 'u-owner', role: 'owner', permissions: ['*'] }));
    renderAt('/requests?request=r1', <RequestsPage />);
    expect(await screen.findByText('Console inbox')).toBeInTheDocument();
  });
});

describe('the Super Admin inbox', () => {
  it('approves a permission request after confirming what will be granted', async () => {
    const calls = mockApi(person({ id: 'u-owner', role: 'owner', permissions: ['*'] }));
    const user = renderAt('/requests', <InboxPanel selected="r1" onSelect={() => undefined} />);
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Asha Rao gets Students: View straight away/)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/note/i), 'For the season.');
    await user.click(within(dialog).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/requests/r1/status'))?.body).toEqual({ status: 'approved', note: 'For the season.' }));
  });

  it('asks for a reason before rejecting', async () => {
    const calls = mockApi(person({ id: 'u-owner', role: 'owner', permissions: ['*'] }));
    const user = renderAt('/requests', <InboxPanel selected="r1" onSelect={() => undefined} />);
    await user.click(await screen.findByRole('button', { name: 'Reject' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Reject' });
    expect(confirm).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/reason/i), 'Not needed for your role.');
    await user.click(confirm);
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/requests/r1/status'))?.body).toEqual({ status: 'rejected', note: 'Not needed for your role.' }));
  });
});
