import { useCallback, useEffect, useState } from 'react';
import {
  AdminFamily, AdminPlan, AdminUser, ApiError, AuditRow, DeviceHealth, getAdminPlans, getAudit, getCommandFailures, getDeviceHealth,
  getFamilies, getSignups, getUsers, reactivateUser, revokeSessions, setFamilyPlan, suspendUser, updatePlan,
} from './api';
import { money } from './format';

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '—');

/** Runs a loader and exposes its state; a 401 means the short-lived token expired, so go back to sign-in. */
function useLoad<T>(fn: () => Promise<T>, deps: unknown[], onLogout: () => void) {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try { setData(await fn()); setErr(null); } catch (e) {
      if (e instanceof ApiError && e.status === 401) onLogout(); else setErr((e as Error).message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { void reload(); }, [reload]);
  return { data, err, reload };
}

/** Wraps a mutating action: shows the server's message on failure and refreshes the list on success. */
function useAction(reload: () => Promise<void>, onLogout: () => void) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = async (text: string, fn: () => Promise<unknown>) => {
    try { await fn(); setMsg({ ok: true, text }); await reload(); } catch (e) {
      if (e instanceof ApiError && e.status === 401) { onLogout(); return; }
      setMsg({ ok: false, text: (e as Error).message });
    }
  };
  return { msg, run };
}

const Notice = ({ msg }: { msg: { ok: boolean; text: string } | null }) =>
  msg ? <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice' : 'notice err'}>{msg.text}</p> : null;

export function Accounts({ onLogout }: { onLogout: () => void }) {
  const [q, setQ] = useState(''); const [status, setStatus] = useState(''); const [skip, setSkip] = useState(0);
  const { data, err, reload } = useLoad(() => getUsers({ q, status, skip }), [q, status, skip], onLogout);
  const { msg, run } = useAction(reload, onLogout);
  return (
    <section className="card" aria-label="Accounts">
      <h2>Accounts</h2>
      <div className="row">
        <input aria-label="Search email" placeholder="Search by email" value={q} onChange={(e) => { setQ(e.target.value); setSkip(0); }} />
        <select aria-label="Status filter" value={status} onChange={(e) => { setStatus(e.target.value); setSkip(0); }}>
          <option value="">Any status</option><option>ACTIVE</option><option>SUSPENDED</option><option>PENDING_DELETION</option>
        </select>
        <span className="muted">{data ? `${data.total} accounts` : '…'}</span>
      </div>
      {err && <p role="alert" className="err">{err}</p>}
      <Notice msg={msg} />
      <div className="scroll"><table><thead><tr><th>Email</th><th>Name</th><th>Role</th><th>Status</th><th>Joined</th><th>Sessions</th><th>Actions</th></tr></thead>
        <tbody>{data?.items.map((u: AdminUser) => (
          <tr key={u.id}>
            <td>{u.email}</td><td>{u.displayName ?? '—'}</td><td>{u.role}</td>
            <td><span className={u.status === 'ACTIVE' ? 'pill' : 'pill bad'}>{u.status}</span></td>
            <td>{when(u.createdAt)}</td><td>{u.activeSessions}</td>
            <td className="row">
              {u.status === 'SUSPENDED'
                ? <button className="sec" onClick={() => void run(`${u.email} reactivated`, () => reactivateUser(u.id))}>Reactivate</button>
                : u.role !== 'ADMIN' && <button className="sec" onClick={() => {
                  const reason = window.prompt(`Suspend ${u.email}? They are signed out immediately. Reason (optional):`);
                  if (reason !== null) void run(`${u.email} suspended`, () => suspendUser(u.id, reason.trim() || undefined));
                }}>Suspend</button>}
              <button className="sec" onClick={() => void run(`Signed ${u.email} out everywhere`, () => revokeSessions(u.id))}>Sign out everywhere</button>
            </td>
          </tr>))}</tbody></table></div>
      {data && data.items.length === 0 && <p className="muted">No matching accounts.</p>}
      <Pager skip={skip} total={data?.total ?? 0} onSkip={setSkip} />
    </section>
  );
}

export function Families({ onLogout }: { onLogout: () => void }) {
  const [q, setQ] = useState(''); const [skip, setSkip] = useState(0);
  const { data, err, reload } = useLoad(() => getFamilies({ q, skip }), [q, skip], onLogout);
  const plans = useLoad(getAdminPlans, [], onLogout).data ?? [];
  const { msg, run } = useAction(reload, onLogout);
  return (
    <section className="card" aria-label="Families">
      <h2>Families</h2>
      <p className="muted">Counts only. Child names, usage, rules and locations are not shown to administrators.</p>
      <div className="row">
        <input aria-label="Search families" placeholder="Search family or owner email" value={q} onChange={(e) => { setQ(e.target.value); setSkip(0); }} />
        <span className="muted">{data ? `${data.total} families` : '…'}</span>
      </div>
      {err && <p role="alert" className="err">{err}</p>}
      <Notice msg={msg} />
      <div className="scroll"><table><thead><tr><th>Family</th><th>Owner</th><th>Guardians</th><th>Children</th><th>Devices</th><th>Plan</th></tr></thead>
        <tbody>{data?.items.map((f: AdminFamily) => (
          <tr key={f.id}>
            <td>{f.name}</td><td>{f.ownerEmail}{f.ownerStatus !== 'ACTIVE' && <> <span className="pill bad">{f.ownerStatus}</span></>}</td>
            <td>{f.guardians}</td><td>{f.children}</td><td>{f.devices}</td>
            <td><select aria-label={`Plan for ${f.name}`} value={f.plan ?? ''} onChange={(e) => {
              if (e.target.value && window.confirm(`Move ${f.name} to ${e.target.value}?`)) void run(`${f.name} is now on ${e.target.value}`, () => setFamilyPlan(f.id, e.target.value));
            }}>
              {!f.plan && <option value="">none</option>}
              {plans.filter((p) => p.active || p.code === f.plan).map((p) => <option key={p.code} value={p.code}>{p.code}</option>)}
            </select></td>
          </tr>))}</tbody></table></div>
      <Pager skip={skip} total={data?.total ?? 0} onSkip={setSkip} />
    </section>
  );
}

export function Plans({ onLogout }: { onLogout: () => void }) {
  const { data, err, reload } = useLoad(getAdminPlans, [], onLogout);
  const { msg, run } = useAction(reload, onLogout);
  const edit = (p: AdminPlan, field: 'priceCents' | 'maxChildren') => {
    const label = field === 'priceCents' ? 'price in cents' : 'max children';
    const v = window.prompt(`New ${label} for ${p.code}:`, String(p[field]));
    if (v === null) return;
    const n = Number(v);
    if (!Number.isInteger(n)) { return; }
    void run(`${p.code} updated`, () => updatePlan(p.code, { [field]: n }));
  };
  return (
    <section className="card" aria-label="Plan management">
      <h2>Plans</h2>
      <p className="muted">Basic safety features are never gated by a plan, so feature flags are not editable here. Billing is not implemented yet.</p>
      {err && <p role="alert" className="err">{err}</p>}
      <Notice msg={msg} />
      <div className="scroll"><table><thead><tr><th>Code</th><th>Name</th><th>Price</th><th>Max children</th><th>Families</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>{data?.map((p) => (
          <tr key={p.code}>
            <td>{p.code}</td><td>{p.name}</td><td>{money(p.priceCents, p.currency)}</td><td>{p.maxChildren}</td><td>{p._count.subscriptions}</td>
            <td><span className={p.active ? 'pill' : 'pill bad'}>{p.active ? 'ACTIVE' : 'INACTIVE'}</span></td>
            <td className="row">
              <button className="sec" onClick={() => edit(p, 'priceCents')}>Price</button>
              <button className="sec" onClick={() => edit(p, 'maxChildren')}>Max children</button>
              {p.code !== 'FREE' && <button className="sec" onClick={() => void run(`${p.code} ${p.active ? 'deactivated' : 'activated'}`, () => updatePlan(p.code, { active: !p.active }))}>
                {p.active ? 'Deactivate' : 'Activate'}</button>}
            </td>
          </tr>))}</tbody></table></div>
    </section>
  );
}

export function Audit({ onLogout }: { onLogout: () => void }) {
  const [filter, setFilter] = useState('');
  const { data, err, reload } = useLoad(() => getAudit(filter || undefined), [filter], onLogout);
  return (
    <section className="card" aria-label="Audit log">
      <h2>Audit log</h2>
      <p className="muted">Who did what and when. Details that could reveal a child's apps or sites are withheld.</p>
      <div className="row">
        <select aria-label="Action filter" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">All actions</option><option value="ADMIN_">Admin actions</option><option value="USER_">Account events</option>
          <option value="RESTRICTION_">Restrictions</option>
        </select>
        <button className="sec" onClick={() => void reload()}>Reload</button>
      </div>
      {err && <p role="alert" className="err">{err}</p>}
      <div className="scroll"><table><thead><tr><th>When</th><th>Action</th><th>Entity</th><th>By</th></tr></thead>
        <tbody>{data?.map((r: AuditRow) => <tr key={r.id}><td>{when(r.at)}</td><td>{r.action}</td><td>{r.entity}</td><td>{r.actorEmail ?? 'system / device'}</td></tr>)}</tbody></table></div>
      {data && data.length === 0 && <p className="muted">Nothing recorded yet.</p>}
    </section>
  );
}

/** Fleet, command-failure and signup aggregates shown under the overview. Failures here never hide the core tiles. */
export function Insights({ onLogout }: { onLogout: () => void }) {
  const health = useLoad<DeviceHealth>(getDeviceHealth, [], onLogout).data;
  const failures = useLoad(getCommandFailures, [], onLogout).data;
  const signups = useLoad(getSignups, [], onLogout).data;
  const max = Math.max(1, ...(signups ?? []).map((s) => s.count));
  const list = (o: Record<string, number>) => Object.entries(o).map(([k, v]) => `${k} ${v}`).join(' · ') || '—';
  return (
    <>
      {health && (
        <section className="card" aria-label="Device fleet">
          <h2>Device fleet</h2>
          <div className="grid">
            <Stat label="Active devices" v={health.activeDevices} /><Stat label="Not seen in 24 h" v={health.notSeenIn24h} />
            <Stat label="Location permission off" v={health.locationPermissionOff} />
          </div>
          <p>Enforcement: {list(health.byEnforcementTier)}</p>
          <p>Removal protection: {list(health.byRemovalProtection)}</p>
          <p>App versions: {list(health.byAppVersion)}</p>
        </section>
      )}
      {failures && failures.length > 0 && (
        <section className="card" aria-label="Command failures">
          <h2>Failed or expired commands, last 24 h</h2>
          <table><thead><tr><th>Type</th><th>Status</th><th>Count</th></tr></thead>
            <tbody>{failures.map((f) => <tr key={f.type + f.status}><td>{f.type}</td><td>{f.status}</td><td>{f.count}</td></tr>)}</tbody></table>
        </section>
      )}
      {signups && (
        <section className="card" aria-label="Signups">
          <h2>New parent accounts, last 14 days</h2>
          {signups.length === 0 ? <p className="muted">No signups in this period.</p> : (
            <div className="bars" role="img" aria-label={`Signups per day: ${signups.map((s) => `${s.day} ${s.count}`).join(', ')}`}>
              {signups.map((s) => <div key={s.day} title={`${s.day}: ${s.count}`} style={{ height: `${(s.count / max) * 100}%` }} />)}
            </div>)}
        </section>
      )}
    </>
  );
}

const Stat = ({ label, v }: { label: string; v: number }) =>
  <div className="tile"><div className="num">{v.toLocaleString()}</div><div className="muted">{label}</div></div>;

function Pager({ skip, total, onSkip }: { skip: number; total: number; onSkip: (n: number) => void }) {
  if (total <= 25) return null;
  return (
    <div className="row">
      <button className="sec" disabled={skip === 0} onClick={() => onSkip(Math.max(0, skip - 25))}>Previous</button>
      <span className="muted">{skip + 1}–{Math.min(skip + 25, total)} of {total}</span>
      <button className="sec" disabled={skip + 25 >= total} onClick={() => onSkip(skip + 25)}>Next</button>
    </div>
  );
}
