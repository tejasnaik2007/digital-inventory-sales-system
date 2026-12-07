import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, errorMessage } from '../api.js';
import { useAuth } from '../auth.jsx';
import { money, previewSale, saveBlob } from '../lib.js';
import { Badge, Empty, Field, useToast } from '../ui.jsx';

export function SalesPage() {
  const [rows, setRows] = useState([]);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const toast = useToast();
  useEffect(() => {
    api.get('/api/sales', { params: { q, status } }).then((res) => setRows(res.data.data)).catch((err) => toast(errorMessage(err), 'error'));
  }, [q, status]);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-[family-name:var(--font-display)] text-3xl">Sales</h1>
        <Link className="btn btn-primary" to="/sales/new">New sale</Link>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <input className="field" placeholder="Search reference" value={q} onChange={(event) => setQ(event.target.value)} />
        <select className="field" aria-label="Status" value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">All statuses</option>
          <option value="completed">Completed</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </div>
      {rows.length === 0 ? <Empty title="No sales yet" body="Record a sale and stock is deducted in the same step." /> : (
        <div className="space-y-2">
          {rows.map((sale) => (
            <Link key={sale.id} to={`/sales/${sale.id}`} className="card flex items-center justify-between gap-3 p-4 hover:border-blue/40">
              <div>
                <p className="font-semibold">{sale.reference}</p>
                <p className="text-xs text-muted">{sale.customer?.name || 'Walk-in'} · {new Date(sale.soldAt).toLocaleString()}</p>
              </div>
              <div className="text-right">
                <p>{money(sale.total)}</p>
                <Badge tone={sale.status === 'cancelled' ? 'rose' : 'cyan'}>{sale.status}</Badge>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export function SaleFormPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const idempotencyKey = useRef(crypto.randomUUID());
  const [products, setProducts] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [customerId, setCustomerId] = useState('');
  const [lines, setLines] = useState([]);
  const [productId, setProductId] = useState('');
  const [discountType, setDiscountType] = useState('fixed');
  const [discountValue, setDiscountValue] = useState(0);
  const [taxRate, setTaxRate] = useState(user?.business?.taxRate || 0);
  const [paymentMethod, setPaymentMethod] = useState('cash');
  const [paymentStatus, setPaymentStatus] = useState('paid');
  const [amountPaid, setAmountPaid] = useState('');
  const [notes, setNotes] = useState('');
  const [pending, setPending] = useState(false);

  useEffect(() => {
    api.get('/api/products', { params: { limit: 100 } }).then((res) => setProducts(res.data.data)).catch((err) => toast(errorMessage(err), 'error'));
    api.get('/api/customers', { params: { limit: 100 } }).then((res) => setCustomers(res.data.data)).catch(() => {});
  }, []);

  const priced = useMemo(() => lines.map((line) => {
    const product = products.find((item) => item.id === line.productId);
    return { ...line, name: product?.name || 'Product', price: product?.sellingPrice || 0 };
  }), [lines, products]);
  const totals = previewSale(priced, discountType, discountValue, taxRate);

  function addLine() {
    if (!productId) return;
    setLines((current) => {
      const existing = current.find((line) => line.productId === productId);
      if (existing) return current.map((line) => line.productId === productId ? { ...line, qty: line.qty + 1 } : line);
      return [...current, { productId, qty: 1 }];
    });
  }

  async function submit(event) {
    event.preventDefault();
    if (!lines.length) {
      toast('Add at least one product', 'error');
      return;
    }
    setPending(true);
    try {
      const response = await api.post('/api/sales', {
        customerId: customerId || null,
        items: lines,
        discountType,
        discountValue: Number(discountValue || 0),
        taxRate: Number(taxRate || 0),
        paymentMethod,
        paymentStatus,
        amountPaid: paymentStatus === 'partial' ? Number(amountPaid) : undefined,
        notes,
        idempotencyKey: idempotencyKey.current,
      });
      navigate(`/sales/${response.data.data.id}`);
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="grid gap-6 lg:grid-cols-[1.4fr_0.8fr]" onSubmit={submit}>
      <div className="space-y-4">
        <h1 className="font-[family-name:var(--font-display)] text-3xl">New sale</h1>
        <Field label="Customer">
          <select className="field" value={customerId} onChange={(event) => setCustomerId(event.target.value)}>
            <option value="">Walk-in</option>
            {customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}
          </select>
        </Field>
        <div className="flex gap-2">
          <select className="field" aria-label="Product" value={productId} onChange={(event) => setProductId(event.target.value)}>
            <option value="">Choose a product</option>
            {products.map((product) => <option key={product.id} value={product.id}>{product.name} · {product.stockQty} in stock</option>)}
          </select>
          <button className="btn btn-ghost" type="button" onClick={addLine}>Add</button>
        </div>
        <ul className="space-y-2">
          {priced.map((line) => (
            <li key={line.productId} className="card flex items-center justify-between gap-3 p-3">
              <div>
                <p className="font-semibold">{line.name}</p>
                <p className="text-xs text-muted">{money(line.price, user?.business?.currency)} each</p>
              </div>
              <input className="field w-20" type="number" min="1" aria-label={`Quantity for ${line.name}`} value={line.qty} onChange={(event) => setLines(lines.map((item) => item.productId === line.productId ? { ...item, qty: Number(event.target.value) } : item))} />
              <button type="button" className="text-sm text-rose-300" onClick={() => setLines(lines.filter((item) => item.productId !== line.productId))}>Remove</button>
            </li>
          ))}
        </ul>
      </div>
      <aside className="card h-fit space-y-3 p-4">
        <Field label="Discount type">
          <select className="field" value={discountType} onChange={(event) => setDiscountType(event.target.value)}>
            <option value="fixed">Fixed</option>
            <option value="percent">Percent</option>
          </select>
        </Field>
        <Field label="Discount"><input className="field" type="number" min="0" step="0.01" value={discountValue} onChange={(event) => setDiscountValue(event.target.value)} /></Field>
        <Field label="Tax %"><input className="field" type="number" min="0" max="100" step="0.01" value={taxRate} onChange={(event) => setTaxRate(event.target.value)} /></Field>
        <Field label="Payment method">
          <select className="field" value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value)}>
            {['cash', 'card', 'transfer', 'upi', 'other'].map((method) => <option key={method} value={method}>{method}</option>)}
          </select>
        </Field>
        <Field label="Payment status">
          <select className="field" value={paymentStatus} onChange={(event) => setPaymentStatus(event.target.value)}>
            <option value="paid">Paid</option>
            <option value="partial">Partial</option>
            <option value="unpaid">Unpaid</option>
          </select>
        </Field>
        {paymentStatus === 'partial' ? <Field label="Amount paid"><input className="field" required type="number" min="0" step="0.01" value={amountPaid} onChange={(event) => setAmountPaid(event.target.value)} /></Field> : null}
        <Field label="Notes"><textarea className="field" value={notes} onChange={(event) => setNotes(event.target.value)} /></Field>
        <dl className="space-y-1 text-sm">
          <div className="flex justify-between"><dt>Subtotal</dt><dd>{money(totals.subtotal, user?.business?.currency)}</dd></div>
          <div className="flex justify-between"><dt>Discount</dt><dd>{money(totals.discount, user?.business?.currency)}</dd></div>
          <div className="flex justify-between"><dt>Tax</dt><dd>{money(totals.tax, user?.business?.currency)}</dd></div>
          <div className="flex justify-between text-base font-semibold"><dt>Grand total</dt><dd>{money(totals.total, user?.business?.currency)}</dd></div>
        </dl>
        <button className="btn btn-primary w-full" disabled={pending} type="submit">{pending ? 'Saving…' : 'Complete sale'}</button>
      </aside>
    </form>
  );
}

export function SaleDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const [sale, setSale] = useState(null);
  useEffect(() => {
    api.get(`/api/sales/${id}`).then((res) => setSale(res.data.data)).catch((err) => toast(errorMessage(err), 'error'));
  }, [id]);
  if (!sale) return null;
  const currency = user?.business?.currency || 'USD';
  async function cancel() {
    if (!window.confirm('Cancel this sale and restore stock?')) return;
    try {
      const response = await api.post(`/api/sales/${id}/cancel`);
      setSale(response.data.data);
      toast('Sale cancelled and stock restored');
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }
  async function download() {
    const response = await api.get(`/api/sales/${id}/invoice.pdf`, { responseType: 'blob' });
    await saveBlob(response.data, `${sale.reference}.pdf`);
  }
  return (
    <article className="print-sheet card p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs tracking-[0.18em] text-cyan uppercase">{user?.business?.name}</p>
          <h1 className="font-[family-name:var(--font-display)] text-3xl">{sale.reference}</h1>
          <p className="text-sm text-muted">{sale.customer?.name || 'Walk-in customer'} · {new Date(sale.soldAt).toLocaleString()}</p>
        </div>
        <Badge tone={sale.status === 'cancelled' ? 'rose' : 'cyan'}>{sale.status}</Badge>
      </div>
      <table className="mt-6 w-full text-left text-sm">
        <thead className="text-muted"><tr><th>Item</th><th>Qty</th><th>Price</th><th>Total</th></tr></thead>
        <tbody>
          {sale.items.map((item) => (
            <tr key={item.id} className="border-t border-line"><td className="py-2">{item.name}</td><td>{item.qty}</td><td>{money(item.price, currency)}</td><td>{money(item.total, currency)}</td></tr>
          ))}
        </tbody>
      </table>
      <dl className="mt-4 ml-auto max-w-xs space-y-1 text-sm">
        <div className="flex justify-between"><dt>Subtotal</dt><dd>{money(sale.subtotal, currency)}</dd></div>
        <div className="flex justify-between"><dt>Discount</dt><dd>{money(sale.discountAmount, currency)}</dd></div>
        <div className="flex justify-between"><dt>Tax</dt><dd>{money(sale.taxAmount, currency)}</dd></div>
        <div className="flex justify-between font-semibold"><dt>Grand total</dt><dd>{money(sale.total, currency)}</dd></div>
        <div className="flex justify-between"><dt>Paid</dt><dd>{money(sale.amountPaid, currency)} · {sale.paymentMethod}</dd></div>
      </dl>
      <div className="mt-6 flex flex-wrap gap-2 print:hidden">
        <button className="btn btn-ghost" type="button" onClick={() => window.print()}>Print</button>
        <button className="btn btn-ghost" type="button" onClick={download}>Download PDF</button>
        {sale.status === 'completed' ? <button className="btn btn-primary" type="button" onClick={cancel}>Cancel sale</button> : null}
      </div>
    </article>
  );
}
