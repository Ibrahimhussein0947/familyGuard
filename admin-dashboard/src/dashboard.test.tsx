import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import App from './App';
import { setToken } from './api';

type Handler = () => { status?: number; body: unknown };
function mockFetch(handlers: Record<string, Handler>) {
  globalThis.fetch = vi.fn(async (url: string) => {
    const p = new URL(url).pathname;
    if (!p.startsWith('/v1/')) return { ok: false, status: 404, statusText: 'x', json: async () => ({ message: 'Cannot POST' }) } as Response;
    const h = handlers[p.slice(3)];
    const r = h ? h() : { status: 404, body: { message: 'nope' } };
    const status = r.status ?? 200;
    return { ok: status < 400, status, statusText: 'x', json: async () => r.body } as Response;
  }) as unknown as typeof fetch;
}
const ok = (body: unknown): Handler => () => ({ body });
const data: Record<string, Handler> = {
  '/auth/login': ok({ accessToken: 't' }),
  '/admin/stats': ok({ users: 12, families: 5, children: 7, devices: 9, activeDevices: 8 }),
  '/admin/command-health': ok({ last24h: { EXECUTED: 9, FAILED: 1 }, executedRate: 0.9, avgSecondsToExecute: 2.5 }),
  '/plans': ok([{ code: 'FREE', name: 'Free', priceCents: 0, currency: 'USD', maxChildren: 1, features: {} }]),
};
function signIn() {
  render(<App />);
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@b.c' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'pw' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}
afterEach(() => setToken(null));

test('admin sees stats, command health and plans', async () => {
  mockFetch(data);
  signIn();
  expect(await screen.findByText('12')).toBeInTheDocument();
  expect(screen.getByText('90.0%')).toBeInTheDocument();
  expect(screen.getByText('2.5 s')).toBeInTheDocument();
  expect(screen.getByText('FAILED')).toBeInTheDocument();
  expect(screen.getByText('$0.00')).toBeInTheDocument();
});

test('non-admin account is rejected with a clear message', async () => {
  mockFetch({ ...data, '/admin/stats': () => ({ status: 403, body: { message: 'Forbidden' } }) });
  signIn();
  expect(await screen.findByRole('alert')).toHaveTextContent('not an administrator');
});

test('wrong password shows the server message', async () => {
  mockFetch({ '/auth/login': () => ({ status: 401, body: { message: 'Invalid credentials' } }) });
  signIn();
  expect(await screen.findByRole('alert')).toHaveTextContent('Invalid credentials');
});

test('expired token on refresh returns to login', async () => {
  mockFetch(data);
  signIn();
  await screen.findByText('12');
  mockFetch({ ...data, '/admin/stats': () => ({ status: 401, body: { message: 'Unauthorized' } }) });
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument());
});
