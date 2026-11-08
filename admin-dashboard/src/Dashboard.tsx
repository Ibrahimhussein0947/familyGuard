import { useCallback, useEffect, useState } from 'react';
import { ApiError, CommandHealth, Plan, Stats, getCommandHealth, getPlans, getStats } from './api';
import { Accounts, Audit, Families, Insights, Plans } from './Admin';
import { money, pct, secs } from './format';

const TABS = ['Overview', 'Accounts', 'Families', 'Plans', 'Audit log'] as const;

const STATUS_ORDER = ['EXECUTED', 'FAILED', 'EXPIRED', 'PENDING', 'SENT', 'RECEIVED'];

export function Dashboard({ onLogout }: { onLogout: () => void }) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [health, setHealth] = useState<CommandHealth | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [updated, setUpdated] = useState<Date | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]>('Overview');

  const load = useCallback(async () => {
    try {
      const [s, h, p] = await Promise.all([getStats(), getCommandHealth(), getPlans()]);
      setStats(s); setHealth(h); setPlans(p); setErr(null); setUpdated(new Date());
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { onLogout(); return; } // access tokens are short-lived
      setErr((e as Error).message);
    }
  }, [onLogout]);

  useEffect(() => { void load(); const t = setInterval(() => void load(), 30_000); return () => clearInterval(t); }, [load]);

  const counts = health?.last24h ?? {};
  const statuses = [...STATUS_ORDER.filter((s) => s in counts), ...Object.keys(counts).filter((s) => !STATUS_ORDER.includes(s))];

  return (
    <main>
      <header>
        <h1>FamilyGuard Admin</h1>
        <div><button onClick={() => void load()}>Refresh</button> <button onClick={onLogout}>Sign out</button></div>
      </header>
      <p className="muted">Platform health and account management. No child usage, location or content is shown here.{updated && ` Updated ${updated.toLocaleTimeString()}.`}</p>
      <nav className="tabs" role="tablist" aria-label="Sections">
        {TABS.map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t}</button>)}
      </nav>
      {tab === 'Accounts' && <Accounts onLogout={onLogout} />}
      {tab === 'Families' && <Families onLogout={onLogout} />}
      {tab === 'Plans' && <Plans onLogout={onLogout} />}
      {tab === 'Audit log' && <Audit onLogout={onLogout} />}
      {tab === 'Overview' && <>
      {err && <p role="alert" className="err">Could not load: {err}</p>}

      <section aria-label="Platform totals" className="grid">
        <Tile label="Users" v={stats?.users} /><Tile label="Families" v={stats?.families} />
        <Tile label="Children" v={stats?.children} /><Tile label="Devices" v={stats?.devices} />
        <Tile label="Active devices" v={stats?.activeDevices} />
      </section>

      <section className="card" aria-label="Command health">
        <h2>Commands, last 24 h</h2>
        <div className="grid">
          <Tile label="Executed rate" text={pct(health?.executedRate ?? null)} />
          <Tile label="Avg time to execute" text={secs(health?.avgSecondsToExecute ?? null)} />
        </div>
        {health && statuses.length === 0 && <p className="muted">No commands in the last 24 hours.</p>}
        {statuses.length > 0 && (
          <table><thead><tr><th>Status</th><th>Count</th></tr></thead>
            <tbody>{statuses.map((s) => <tr key={s}><td>{s}</td><td>{counts[s]}</td></tr>)}</tbody></table>
        )}
      </section>

      <section className="card" aria-label="Plans">
        <h2>Plans</h2>
        <table><thead><tr><th>Code</th><th>Name</th><th>Price</th><th>Max children</th></tr></thead>
          <tbody>{plans.map((p) => <tr key={p.code}><td>{p.code}</td><td>{p.name}</td><td>{money(p.priceCents, p.currency)}</td><td>{p.maxChildren}</td></tr>)}</tbody></table>
        <p className="muted">Edit plans on the Plans tab. Billing is not implemented yet.</p>
      </section>
      <Insights onLogout={onLogout} />
      </>}
    </main>
  );
}

function Tile({ label, v, text }: { label: string; v?: number; text?: string }) {
  return <div className="tile"><div className="num">{text ?? (v === undefined ? '…' : v.toLocaleString())}</div><div className="muted">{label}</div></div>;
}
