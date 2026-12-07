import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, errorMessage } from '../api.js';
import { money } from '../lib.js';
import { Badge, Empty, Field, Modal, useToast } from '../ui.jsx';

const blankParty = { name: '', company: '', email: '', phone: '', address: '', notes: '' };

function PartyForm({ initial, onSubmit, submitLabel }) {
  const [form, setForm] = useState(initial);
  return (
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); onSubmit(form); }}>
      {['name', 'company', 'email', 'phone', 'address', 'notes'].map((key) => (
        <Field key={key} label={key[0].toUpperCase() + key.slice(1)}>
          <input className="field" required={key === 'name'} value={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.value })} />
        </Field>
      ))}
      <button className="btn btn-primary sm:col-span-2" type="submit">{submitLabel}</button>
    </form>
  );
}

export function SuppliersPage() {
  const toast = useToast();
  const [rows, setRows] = useState([]);
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState(null);
  async function load() {
    const response = await api.get('/api/suppliers', { params: { q, limit: 50 } });
    setRows(response.data.data);
  }
  useEffect(() => { load().catch((err) => toast(errorMessage(err), 'error')); }, [q]);
  async function save(form) {
    try {
      if (editing === 'new') await api.post('/api/suppliers', form);
      else await api.put(`/api/suppliers/${editing.id}`, form);
      setEditing(null);
      toast('Supplier saved');
      await load();
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }
  async function remove(row) {
    try {
      await api.delete(`/api/suppliers/${row.id}`);
      toast('Supplier deleted');
      await load();
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="font-[family-name:var(--font-display)] text-3xl">Suppliers</h1>
        <button className="btn btn-primary" type="button" onClick={() => setEditing('new')}>Add supplier</button>
      </div>
      <input className="field" placeholder="Search suppliers" value={q} onChange={(event) => setQ(event.target.value)} />
      {rows.length === 0 ? <Empty title="No suppliers" body="Add the companies you buy from before creating a purchase." /> : rows.map((row) => (
        <article key={row.id} className="card flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <h2 className="font-semibold">{row.name}</h2>
            <p className="text-sm text-muted">{row.email || row.phone || 'No contact yet'}</p>
          </div>
          <div className="flex gap-3 text-sm">
            <Link className="text-cyan" to={`/purchases?supplier=${row.id}`}>Purchases</Link>
            <button className="text-cyan" type="button" onClick={() => setEditing(row)}>Edit</button>
            <button className="text-rose-300" type="button" onClick={() => remove(row)}>Delete</button>
          </div>
        </article>
      ))}
      {editing ? <Modal title={editing === 'new' ? 'New supplier' : 'Edit supplier'} onClose={() => setEditing(null)}><PartyForm initial={editing === 'new' ? blankParty : editing} onSubmit={save} submitLabel="Save supplier" /></Modal> : null}
    </div>
  );
}

export function CustomersPage() {
  const toast = useToast();
  const [rows, setRows] = useState([]);
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState(null);
  async function load() {
    const response = await api.get('/api/customers', { params: { q, limit: 50 } });
    setRows(response.data.data);
  }
  useEffect(() => { load().catch((err) => toast(errorMessage(err), 'error')); }, [q]);
  async function save(form) {
    try {
      if (editing === 'new') await api.post('/api/customers', form);
      else await api.put(`/api/customers/${editing.id}`, form);
      setEditing(null);
      await load();
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }
  async function remove(row) {
    try {
      await api.delete(`/api/customers/${row.id}`);
      toast('Customer deleted');
      await load();
    } catch (err) {
      if (err.response?.data?.code === 'CUSTOMER_HAS_SALES') {
        await api.delete(`/api/customers/${row.id}`, { params: { soft: 'true' } });
        toast('Customer archived because they have sales');
        await load();
        return;
      }
      toast(errorMessage(err), 'error');
    }
  }
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="font-[family-name:var(--font-display)] text-3xl">Customers</h1>
        <button className="btn btn-primary" type="button" onClick={() => setEditing('new')}>Add customer</button>
      </div>
      <input className="field" placeholder="Search name, email, phone" value={q} onChange={(event) => setQ(event.target.value)} />
      {rows.length === 0 ? <Empty title="No customers" body="Walk-in sales do not need a customer. Add one when you want a history." /> : rows.map((row) => (
        <article key={row.id} className="card flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <Link className="font-semibold text-cyan" to={`/customers/${row.id}`}>{row.name}</Link>
            <p className="text-sm text-muted">{row.orders} orders · {money(row.totalSpent)}</p>
          </div>
          <div className="flex gap-3 text-sm">
            <button type="button" className="text-cyan" onClick={() => setEditing(row)}>Edit</button>
            <button type="button" className="text-rose-300" onClick={() => remove(row)}>Delete</button>
          </div>
        </article>
      ))}
      {editing ? <Modal title={editing === 'new' ? 'New customer' : 'Edit customer'} onClose={() => setEditing(null)}><PartyForm initial={editing === 'new' ? blankParty : editing} onSubmit={save} submitLabel="Save customer" /></Modal> : null}
    </div>
  );
}

export function CustomerDetailPage() {
  const { id } = useParams();
  const [customer, setCustomer] = useState(null);
  useEffect(() => { api.get(`/api/customers/${id}`).then((res) => setCustomer(res.data.data)); }, [id]);
  if (!customer) return null;
  return (
    <div className="space-y-4">
      <h1 className="font-[family-name:var(--font-display)] text-3xl">{customer.name}</h1>
      <p className="text-muted">{customer.email} {customer.phone}</p>
      <p>Total spending {money(customer.totalSpent)} across {customer.orders} completed sales.</p>
      <ul className="space-y-2">
        {customer.sales.map((sale) => (
          <li key={sale.id}><Link className="text-cyan" to={`/sales/${sale.id}`}>{sale.reference}</Link> · {money(sale.total)} · {sale.status}</li>
        ))}
      </ul>
    </div>
  );
}

export function PurchasesPage() {
  const toast = useToast();
  const navigate = useNavigate();
  const [rows, setRows] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [products, setProducts] = useState([]);
  const [open, setOpen] = useState(false);
  const [supplierId, setSupplierId] = useState('');
  const [items, setItems] = useState([{ productId: '', qty: 1, cost: '' }]);
  const [receiveNow, setReceiveNow] = useState(true);
  useEffect(() => {
    api.get('/api/purchases').then((res) => setRows(res.data.data)).catch((err) => toast(errorMessage(err), 'error'));
    api.get('/api/suppliers', { params: { limit: 100 } }).then((res) => setSuppliers(res.data.data)).catch(() => {});
    api.get('/api/products', { params: { limit: 100 } }).then((res) => setProducts(res.data.data)).catch(() => {});
  }, []);
  async function create(event) {
    event.preventDefault();
    try {
      const response = await api.post('/api/purchases', {
        supplierId,
        receiveNow,
        idempotencyKey: crypto.randomUUID(),
        items: items.filter((item) => item.productId).map((item) => ({
          productId: item.productId,
          qty: Number(item.qty),
          cost: item.cost === '' ? undefined : Number(item.cost),
        })),
      });
      toast(receiveNow ? 'Purchase received and stock increased' : 'Purchase ordered');
      navigate(`/purchases/${response.data.data.id}`);
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="font-[family-name:var(--font-display)] text-3xl">Purchases</h1>
        <button className="btn btn-primary" type="button" onClick={() => setOpen(true)}>New purchase</button>
      </div>
      {rows.length === 0 ? <Empty title="No purchases" body="Create an order, then receive it once to increase stock." /> : rows.map((row) => (
        <Link key={row.id} to={`/purchases/${row.id}`} className="card flex items-center justify-between p-4">
          <div>
            <p className="font-semibold">{row.reference}</p>
            <p className="text-sm text-muted">{row.supplier?.name}</p>
          </div>
          <div className="text-right">
            <p>{money(row.total)}</p>
            <Badge>{row.status}</Badge>
          </div>
        </Link>
      ))}
      {open ? (
        <Modal title="New purchase" onClose={() => setOpen(false)}>
          <form className="space-y-3" onSubmit={create}>
            <Field label="Supplier">
              <select className="field" required value={supplierId} onChange={(event) => setSupplierId(event.target.value)}>
                <option value="">Choose</option>
                {suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
              </select>
            </Field>
            {items.map((item, index) => (
              <div key={index} className="grid gap-2 sm:grid-cols-3">
                <select className="field" aria-label="Purchase product" value={item.productId} onChange={(event) => setItems(items.map((row, i) => i === index ? { ...row, productId: event.target.value } : row))}>
                  <option value="">Product</option>
                  {products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}
                </select>
                <input className="field" aria-label="Purchase quantity" type="number" min="1" value={item.qty} onChange={(event) => setItems(items.map((row, i) => i === index ? { ...row, qty: event.target.value } : row))} />
                <input className="field" aria-label="Unit cost" type="number" min="0" step="0.01" placeholder="Cost" value={item.cost} onChange={(event) => setItems(items.map((row, i) => i === index ? { ...row, cost: event.target.value } : row))} />
              </div>
            ))}
            <button className="text-sm text-cyan" type="button" onClick={() => setItems([...items, { productId: '', qty: 1, cost: '' }])}>Add line</button>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={receiveNow} onChange={(event) => setReceiveNow(event.target.checked)} /> Receive now and increase stock</label>
            <button className="btn btn-primary" type="submit">Save purchase</button>
          </form>
        </Modal>
      ) : null}
    </div>
  );
}

export function PurchaseDetailPage() {
  const { id } = useParams();
  const toast = useToast();
  const [purchase, setPurchase] = useState(null);
  useEffect(() => { api.get(`/api/purchases/${id}`).then((res) => setPurchase(res.data.data)).catch((err) => toast(errorMessage(err), 'error')); }, [id]);
  if (!purchase) return null;
  async function receive() {
    try {
      const response = await api.post(`/api/purchases/${id}/receive`);
      setPurchase(response.data.data);
      toast('Stock increased');
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }
  return (
    <article className="card p-6">
      <div className="flex items-center justify-between">
        <h1 className="font-[family-name:var(--font-display)] text-3xl">{purchase.reference}</h1>
        <Badge>{purchase.status}</Badge>
      </div>
      <p className="text-muted">{purchase.supplier?.name}</p>
      <ul className="mt-4 space-y-2 text-sm">
        {purchase.items.map((item) => <li key={item.id}>{item.name} · {item.qty} × {money(item.cost)} = {money(item.total)}</li>)}
      </ul>
      <p className="mt-4 font-semibold">Total {money(purchase.total)}</p>
      {purchase.status === 'ordered' ? <button className="btn btn-primary mt-4" type="button" onClick={receive}>Receive stock</button> : <p className="mt-4 text-sm text-muted">Received {purchase.receivedAt ? new Date(purchase.receivedAt).toLocaleString() : ''}. Receiving again is blocked.</p>}
    </article>
  );
}
