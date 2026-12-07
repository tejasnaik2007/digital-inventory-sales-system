import { useEffect, useState } from 'react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, errorMessage } from '../api.js';
import { money, saveBlob } from '../lib.js';
import { useToast } from '../ui.jsx';

const kinds = [
  ['sales', 'Sales'],
  ['profit', 'Profit'],
  ['revenue', 'Revenue'],
  ['inventory', 'Inventory'],
  ['purchases', 'Purchases'],
  ['movements', 'Stock movement'],
  ['bestsellers', 'Best sellers'],
];

export function ReportsPage() {
  const toast = useToast();
  const [kind, setKind] = useState('sales');
  const [period, setPeriod] = useState('monthly');
  const [report, setReport] = useState(null);

  useEffect(() => {
    api.get(`/api/reports/${kind}`, { params: { period } })
      .then((res) => setReport(res.data.data))
      .catch((err) => toast(errorMessage(err), 'error'));
  }, [kind, period]);

  async function download(format) {
    const response = await api.get(`/api/reports/${kind}/export`, { params: { period, format }, responseType: 'blob' });
    await saveBlob(response.data, `aurion-${kind}.${format === 'pdf' ? 'pdf' : 'csv'}`);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-[family-name:var(--font-display)] text-3xl">Reports</h1>
        <div className="flex gap-2">
          <button className="btn btn-ghost" type="button" onClick={() => download('csv')}>CSV</button>
          <button className="btn btn-ghost" type="button" onClick={() => download('pdf')}>PDF</button>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {kinds.map(([value, label]) => (
          <button key={value} className={`btn ${kind === value ? 'btn-primary' : 'btn-ghost'}`} type="button" onClick={() => setKind(value)}>{label}</button>
        ))}
      </div>
      <select className="field w-auto" aria-label="Period" value={period} onChange={(event) => setPeriod(event.target.value)}>
        <option value="daily">Daily</option>
        <option value="weekly">Weekly</option>
        <option value="monthly">Monthly</option>
        <option value="annual">Annual</option>
      </select>
      {report ? (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            {Object.entries(report.summary).map(([key, value]) => (
              <article key={key} className="card p-4">
                <p className="text-xs text-muted uppercase">{key}</p>
                <p className="mt-1 text-2xl">{typeof value === 'number' && /revenue|profit|cogs|spend|value/i.test(key) ? money(value) : value}</p>
              </article>
            ))}
          </div>
          {report.series?.length ? (
            <div className="card h-72 p-4">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={report.series}>
                  <XAxis dataKey="label" stroke="#94A3B8" fontSize={11} />
                  <YAxis stroke="#94A3B8" fontSize={12} />
                  <Tooltip />
                  <Bar dataKey={Object.keys(report.series[0]).find((key) => key !== 'label') || 'revenue'} fill="#4F8CFF" radius={8} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : null}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-muted">{report.rows[0] ? <tr>{Object.keys(report.rows[0]).filter((key) => key !== 'id').map((key) => <th key={key} className="p-2">{key}</th>)}</tr> : null}</thead>
              <tbody>
                {report.rows.slice(0, 50).map((row, index) => (
                  <tr key={index} className="border-t border-line">{Object.entries(row).filter(([key]) => key !== 'id').map(([key, value]) => <td key={key} className="p-2">{String(value ?? '')}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </div>
  );
}
