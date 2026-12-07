import { useEffect, useState } from 'react';
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, errorMessage } from '../api.js';
import { money } from '../lib.js';
import { Badge, useToast } from '../ui.jsx';

function useAdmin(path) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    api.get(path).then((res) => setData(res.data.data)).catch((err) => toast(errorMessage(err), 'error'));
  }, [path, reloadKey]);
  return { data, reload: () => setReloadKey((value) => value + 1) };
}

export function AdminHomePage() {
  const { data } = useAdmin('/api/admin/stats');
  if (!data) return null;
  const cards = [
    ['Registered users', data.registeredUsers],
    ['Active users', data.activeUsers],
    ['Recently active', data.recentlyActive],
    ['Suspended', data.suspendedUsers],
    ['Products', data.products],
    ['Sales', data.sales],
    ['Platform revenue', money(data.revenue)],
  ];
  return (
    <div className="space-y-5">
      <h1 className="font-[family-name:var(--font-display)] text-3xl">Platform</h1>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map(([label, value]) => <article key={label} className="card p-4"><p className="text-xs text-muted uppercase">{label}</p><p className="mt-2 text-2xl">{value}</p></article>)}
      </div>
      <div className="card h-64 p-4">
        <h2 className="mb-2 font-semibold">Signups</h2>
        <ResponsiveContainer width="100%" height="85%">
          <AreaChart data={data.signups}><XAxis dataKey="label" stroke="#94A3B8" fontSize={11} /><YAxis stroke="#94A3B8" /><Tooltip /><Area dataKey="count" stroke="#8B5CF6" fill="#8B5CF633" /></AreaChart>
        </ResponsiveContainer>
      </div>
      <section className="card p-4">
        <h2 className="font-semibold">Recent platform activity</h2>
        <ul className="mt-3 space-y-2 text-sm text-muted">{data.activity.map((row) => <li key={row.id}>{row.actor} · {row.message || row.action}</li>)}</ul>
      </section>
    </div>
  );
}

export function AdminUsersPage() {
  const toast = useToast();
  const { data, reload } = useAdmin('/api/admin/users');
  if (!data) return null;
  async function update(id, body) {
    try {
      await api.patch(`/api/admin/users/${id}`, body);
      reload();
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }
  return (
    <div className="space-y-3">
      <h1 className="font-[family-name:var(--font-display)] text-3xl">Users</h1>
      {data.map((user) => (
        <article key={user.id} className="card flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <p className="font-semibold">{user.name}</p>
            <p className="text-sm text-muted">{user.email}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={user.status === 'active' ? 'cyan' : 'rose'}>{user.status}</Badge>
            <select className="field w-auto" aria-label={`Role for ${user.email}`} value={user.role} onChange={(event) => update(user.id, { role: event.target.value })}>
              <option value="owner">owner</option>
              <option value="admin">admin</option>
            </select>
            <button className="btn btn-ghost" type="button" onClick={() => update(user.id, { status: user.status === 'active' ? 'suspended' : 'active' })}>
              {user.status === 'active' ? 'Suspend' : 'Activate'}
            </button>
          </div>
        </article>
      ))}
    </div>
  );
}

export function AdminAuditPage() {
  const { data } = useAdmin('/api/admin/audit');
  if (!data) return null;
  return (
    <div>
      <h1 className="mb-4 font-[family-name:var(--font-display)] text-3xl">Audit log</h1>
      <ul className="space-y-2 text-sm">{data.map((row) => <li key={row.id} className="card p-3">{new Date(row.createdAt).toLocaleString()} · {row.actor || 'system'} · {row.message || row.action}</li>)}</ul>
    </div>
  );
}

export function AdminCategoriesPage() {
  const toast = useToast();
  const { data, reload } = useAdmin('/api/admin/categories');
  if (!data) return null;
  async function toggle(row) {
    try {
      await api.patch(`/api/admin/categories/${row.id}`, { isActive: !row.isActive });
      reload();
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }
  return (
    <div className="space-y-3">
      <h1 className="font-[family-name:var(--font-display)] text-3xl">Categories</h1>
      <p className="text-sm text-muted">Moderation view across businesses. Deactivating a category does not grant access to that business's products.</p>
      {data.map((row) => (
        <article key={row.id} className="card flex items-center justify-between p-4">
          <div><p>{row.name}</p><p className="text-xs text-muted">{row.owner?.email}</p></div>
          <button className="btn btn-ghost" type="button" onClick={() => toggle(row)}>{row.isActive ? 'Deactivate' : 'Activate'}</button>
        </article>
      ))}
    </div>
  );
}

export function AdminMonitorPage() {
  const { data } = useAdmin('/api/admin/monitoring');
  if (!data) return null;
  return (
    <div className="space-y-4">
      <h1 className="font-[family-name:var(--font-display)] text-3xl">Monitoring</h1>
      <div className="grid gap-3 sm:grid-cols-2">
        <article className="card p-4"><p className="text-xs text-muted">Status</p><p className="text-2xl">{data.status}</p></article>
        <article className="card p-4"><p className="text-xs text-muted">Database</p><p className="text-2xl">{data.database.status}</p><p className="text-sm text-muted">{data.database.pingMs} ms</p></article>
        <article className="card p-4"><p className="text-xs text-muted">Uptime</p><p className="text-2xl">{data.uptimeSeconds}s</p></article>
        <article className="card p-4"><p className="text-xs text-muted">Node</p><p className="text-2xl">{data.node}</p><p className="text-sm text-muted">Heap {Math.round(data.memory.heapUsed / 1024 / 1024)} MB</p></article>
      </div>
    </div>
  );
}
