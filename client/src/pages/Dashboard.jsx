import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { money } from '../lib.js';
import { Badge, Spinner } from '../ui.jsx';

export function DashboardPage() {
  const { user } = useAuth();
  const currency = user?.business?.currency || 'USD';
  const [data, setData] = useState(null);
  const [alerts, setAlerts] = useState([]);
  const [range, setRange] = useState('30d');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    Promise.all([api.get('/api/dashboard', { params: { range } }), api.get('/api/inventory/alerts')])
      .then(([dash, alertRes]) => {
        if (!active) return;
        setData(dash.data.data);
        setAlerts(alertRes.data.data.slice(0, 5));
      })
      .catch((err) => active && setError(err?.response?.data?.message || 'Could not load the dashboard'));
    return () => { active = false; };
  }, [range]);

  if (error) return <p className="text-rose-200" role="alert">{error}</p>;
  if (!data) return <Spinner label="Loading your numbers" />;
  const cards = [
    ['Products', data.totals.products],
    ['Stock quantity', data.totals.stockQty],
    ['Inventory value', money(data.totals.inventoryValue, currency)],
    ['Revenue', money(data.totals.revenue, currency)],
    ['Monthly sales', money(data.totals.monthlySales, currency)],
    ['Low stock', data.totals.lowStock],
    ['Out of stock', data.totals.outOfStock],
  ];
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-[family-name:var(--font-display)] text-3xl">Dashboard</h1>
          <p className="text-sm text-muted">Figures come from your account only.</p>
        </div>
        <select className="field w-auto" value={range} onChange={(event) => setRange(event.target.value)} aria-label="Chart range">
          <option value="7d">7 days</option>
          <option value="30d">30 days</option>
          <option value="12m">12 months</option>
        </select>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(([label, value]) => (
          <article key={label} className="card p-4">
            <p className="text-xs tracking-wide text-muted uppercase">{label}</p>
            <p className="mt-2 font-[family-name:var(--font-display)] text-2xl">{value}</p>
          </article>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-5">
        <article className="card p-4 lg:col-span-3">
          <h2 className="mb-3 font-semibold">Revenue</h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.revenueChart}>
                <CartesianGrid stroke="rgba(148,163,184,0.15)" vertical={false} />
                <XAxis dataKey="label" stroke="#94A3B8" fontSize={12} />
                <YAxis stroke="#94A3B8" fontSize={12} />
                <Tooltip />
                <Area type="monotone" dataKey="revenue" stroke="#4F8CFF" fill="#4F8CFF33" />
                <Area type="monotone" dataKey="profit" stroke="#22D3EE" fill="#22D3EE22" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </article>
        <article className="card p-4 lg:col-span-2">
          <h2 className="mb-3 font-semibold">Top products</h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.topProducts}>
                <XAxis dataKey="name" stroke="#94A3B8" fontSize={11} hide />
                <YAxis stroke="#94A3B8" fontSize={12} />
                <Tooltip />
                <Bar dataKey="qty" fill="#8B5CF6" radius={8} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </article>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card p-4">
          <h2 className="font-semibold">Recent sales</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {data.recentSales.length === 0 ? <li className="text-muted">No sales yet.</li> : data.recentSales.map((sale) => (
              <li key={sale.id} className="flex items-center justify-between gap-2">
                <Link to={`/sales/${sale.id}`} className="text-cyan">{sale.reference}</Link>
                <span>{money(sale.total, currency)}</span>
                <Badge tone={sale.status === 'cancelled' ? 'rose' : 'cyan'}>{sale.status}</Badge>
              </li>
            ))}
          </ul>
        </section>
        <section className="card p-4">
          <h2 className="font-semibold">Recent activity</h2>
          <ul className="mt-3 space-y-2 text-sm text-muted">
            {data.recentActivity.length === 0 ? <li>No activity yet.</li> : data.recentActivity.map((row) => (
              <li key={row.id}>{row.message || row.action}</li>
            ))}
          </ul>
        </section>
      </div>
      <section className="card p-4">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Stock alerts</h2>
          <Link className="text-sm text-cyan" to="/inventory">Open inventory</Link>
        </div>
        <ul className="mt-3 space-y-2 text-sm">
          {alerts.length === 0 ? <li className="text-muted">Nothing is below its minimum.</li> : alerts.map((product) => (
            <li key={product.id} className="flex justify-between gap-3">
              <span>{product.name}</span>
              <Badge tone={product.stockStatus === 'out' ? 'rose' : 'amber'}>{product.stockQty} on hand</Badge>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
