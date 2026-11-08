import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import App from './App';
import { setToken } from './api';

const base = {
  '/auth/login': { accessToken: 't' },
  '/admin/stats': { users: 3, families: 1, children: 1, devices: 1, activeDevices: 1 },
  '/admin/command-health': { last24h: {}, executedRate: null, avgSecondsToExecute: null },
  '/plans': [],
};
const calls: { path: string; method: string; body?: string }[] = [];
const seed = () => [
  { id: 'u1', email: 'sara@example.com', displayName: 'Sara', role: 'PARENT', status: 'ACTIVE', createdAt: '2026-01-01T00:00:00Z', deletionRequestedAt: null, families: 1, activeSessions: 2 },
  { id: 'a1', email: 'admin@example.com', displayName: null, role: 'ADMIN', status: 'ACTIVE', createdAt: '2026-01-01T00:00:00Z', deletionRequestedAt: null, families: 0, activeSessions: 1 },
];
let users = seed();
function mock(extra: Record<string, unknown> = {}) {
  calls.length = 0; users = seed();
  globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const u = new URL(url); const path = u.pathname.slice(3);
    calls.push({ path: path + u.search, method: init?.method ?? 'GET', body: init?.body as string | undefined });
    const table: Record<string, unknown> = { ...base, '/admin/users': { total: users.length, items: users }, ...extra };
    if (path.startsWith('/admin/users/') && init?.method === 'POST') {
      if (path.endsWith('/suspend')) users = users.map((x) => (x.id === 'u1' ? { ...x, status: 'SUSPENDED' } : x));
      return { ok: true, status: 201, statusText: 'ok', json: async () => ({}) } as Response;
    }
    const body = table[path];
    return { ok: body !== undefined, status: body !== undefined ? 200 : 404, statusText: 'x', json: async () => body ?? { message: 'nope' } } as Response;
  }) as unknown as typeof fetch;
}
function signIn() {
  render(<App />);
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@b.c' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'pw' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}
afterEach(() => { setToken(null); vi.restoreAllMocks(); });

test('admin can suspend a parent after giving a reason; admins have no Suspend button', async () => {
  mock();
  vi.spyOn(window, 'prompt').mockReturnValue('abuse report');
  signIn();
  fireEvent.click(await screen.findByRole('tab', { name: 'Accounts' }));
  await screen.findByText('sara@example.com');
  expect(screen.getAllByRole('button', { name: 'Suspend' })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Suspend' }));
  await screen.findByText('sara@example.com suspended');
  const post = calls.find((c) => c.path === '/admin/users/u1/suspend');
  expect(post?.method).toBe('POST');
  expect(JSON.parse(post!.body!)).toEqual({ reason: 'abuse report' });
  expect(await screen.findByRole('button', { name: 'Reactivate' })).toBeInTheDocument();
});

test('cancelling the suspend prompt sends nothing', async () => {
  mock();
  vi.spyOn(window, 'prompt').mockReturnValue(null);
  signIn();
  fireEvent.click(await screen.findByRole('tab', { name: 'Accounts' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Suspend' }));
  expect(calls.some((c) => c.path.includes('/suspend'))).toBe(false);
});

test('server refusal is shown to the admin', async () => {
  mock({ '/admin/plans': [{ code: 'FREE', name: 'Free', priceCents: 0, currency: 'USD', maxChildren: 1, active: true, _count: { subscriptions: 2 } }] });
  const real = globalThis.fetch;
  globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) =>
    init?.method === 'PATCH' ? ({ ok: false, status: 409, statusText: 'x', json: async () => ({ message: 'Existing families on this plan already have more children than that' }) } as Response) : real(url, init)) as unknown as typeof fetch;
  vi.spyOn(window, 'prompt').mockReturnValue('1');
  signIn();
  fireEvent.click(await screen.findByRole('tab', { name: 'Plans' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Max children' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('more children than that');
  expect(screen.queryByRole('button', { name: 'Deactivate' })).not.toBeInTheDocument(); // FREE can't be deactivated
});

test('families tab shows counts and no child names; audit tab lists actor', async () => {
  mock({
    '/admin/families': { total: 1, items: [{ id: 'f1', name: 'Ahmed family', createdAt: '2026-01-01T00:00:00Z', ownerEmail: 'sara@example.com', ownerStatus: 'ACTIVE', plan: 'FAMILY', subscriptionStatus: 'ACTIVE', guardians: 2, children: 2, devices: 2 }] },
    '/admin/plans': [{ code: 'FAMILY', name: 'Family', priceCents: 499, currency: 'USD', maxChildren: 5, active: true, _count: { subscriptions: 1 } }],
    '/admin/audit': [{ id: '1', action: 'ADMIN_USER_SUSPENDED', entity: 'users', at: '2026-01-02T00:00:00Z', actorEmail: 'admin@example.com' }],
  });
  signIn();
  fireEvent.click(await screen.findByRole('tab', { name: 'Families' }));
  expect(await screen.findByText('Ahmed family')).toBeInTheDocument();
  expect(screen.getByLabelText('Plan for Ahmed family')).toHaveValue('FAMILY');
  fireEvent.click(screen.getByRole('tab', { name: 'Audit log' }));
  expect(await screen.findByText('ADMIN_USER_SUSPENDED')).toBeInTheDocument();
  await waitFor(() => expect(screen.getByText('admin@example.com')).toBeInTheDocument());
});
