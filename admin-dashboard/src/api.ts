export interface Stats { users: number; families: number; children: number; devices: number; activeDevices: number }
export interface CommandHealth { last24h: Record<string, number>; executedRate: number | null; avgSecondsToExecute: number | null }
export interface Plan { code: string; name: string; priceCents: number; currency: string; maxChildren: number; features: unknown }

export const BASE = (import.meta.env?.VITE_API_URL as string | undefined) ?? 'http://localhost:3000/v1'; // the backend mounts every route under /v1

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Access token is kept in memory only; after a reload or expiry the admin simply signs in again. */
let token: string | null = null;
export const setToken = (t: string | null) => { token = t; };

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init.headers },
  });
  if (!res.ok) {
    let msg = res.statusText;
    try { const b = await res.json(); msg = Array.isArray(b.message) ? b.message.join(', ') : b.message ?? msg; } catch { /* keep statusText */ }
    throw new ApiError(res.status, msg);
  }
  return res.json() as Promise<T>;
}

export async function login(email: string, password: string): Promise<void> {
  const t = await call<{ accessToken: string }>('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
  setToken(t.accessToken);
  // Reject non-admin accounts up front rather than showing a dashboard full of 403s.
  try { await call<Stats>('/admin/stats'); } catch (e) {
    setToken(null);
    if (e instanceof ApiError && e.status === 403) throw new ApiError(403, 'This account is not an administrator.');
    throw e;
  }
}
export const getStats = () => call<Stats>('/admin/stats');
export const getCommandHealth = () => call<CommandHealth>('/admin/command-health');
export const getPlans = () => call<Plan[]>('/plans');

// ── Admin operations ─────────────────────────────────────────────────────────
export interface AdminUser { id: string; email: string; displayName: string | null; role: string; status: string; createdAt: string; deletionRequestedAt: string | null; families: number; activeSessions: number }
export interface AdminFamily { id: string; name: string; createdAt: string; ownerEmail: string; ownerStatus: string; plan: string | null; subscriptionStatus: string | null; guardians: number; children: number; devices: number }
export interface AdminPlan { code: string; name: string; priceCents: number; currency: string; maxChildren: number; active: boolean; _count: { subscriptions: number } }
export interface DeviceHealth { activeDevices: number; notSeenIn24h: number; locationPermissionOff: number; byEnforcementTier: Record<string, number>; byRemovalProtection: Record<string, number>; byAppVersion: Record<string, number> }
export interface AuditRow { id: string; action: string; entity: string; at: string; actorEmail: string | null }
export interface Page<T> { total: number; items: T[] }

const qs = (o: Record<string, string | number | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};
const post = <T>(path: string, body: unknown = {}) => call<T>(path, { method: 'POST', body: JSON.stringify(body) });

export const getUsers = (o: { q?: string; status?: string; role?: string; skip?: number }) => call<Page<AdminUser>>(`/admin/users${qs({ ...o, take: 25 })}`);
export const suspendUser = (id: string, reason?: string) => post(`/admin/users/${id}/suspend`, reason ? { reason } : {});
export const reactivateUser = (id: string) => post(`/admin/users/${id}/reactivate`);
export const revokeSessions = (id: string) => post<{ revoked: number }>(`/admin/users/${id}/revoke-sessions`);
export const getFamilies = (o: { q?: string; skip?: number }) => call<Page<AdminFamily>>(`/admin/families${qs({ ...o, take: 25 })}`);
export const setFamilyPlan = (id: string, planCode: string) => call(`/admin/families/${id}/plan`, { method: 'PUT', body: JSON.stringify({ planCode }) });
export const getAdminPlans = () => call<AdminPlan[]>('/admin/plans');
export const updatePlan = (code: string, body: { priceCents?: number; maxChildren?: number; active?: boolean }) =>
  call(`/admin/plans/${code}`, { method: 'PATCH', body: JSON.stringify(body) });
export const getDeviceHealth = () => call<DeviceHealth>('/admin/devices/health');
export const getCommandFailures = () => call<{ type: string; status: string; count: number }[]>('/admin/command-failures');
export const getSignups = () => call<{ day: string; count: number }[]>('/admin/signups');
export const getAudit = (action?: string) => call<AuditRow[]>(`/admin/audit${qs({ action, take: 100 })}`);
