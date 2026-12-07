import { useEffect, useState } from 'react';
import { api, errorMessage } from '../api.js';
import { useAuth } from '../auth.jsx';
import { money, saveBlob } from '../lib.js';
import { Badge, Empty, Field, Modal, useToast } from '../ui.jsx';

const emptyProduct = {
  name: '', sku: '', barcode: '', categoryId: '', supplierId: '', description: '',
  purchasePrice: '', sellingPrice: '', stockQty: 0, minStock: 0,
};

export function InventoryPage() {
  const { user } = useAuth();
  const currency = user?.business?.currency || 'USD';
  const toast = useToast();
  const [rows, setRows] = useState([]);
  const [meta, setMeta] = useState({ page: 1, pages: 1 });
  const [query, setQuery] = useState({ q: '', stock: '', sort: 'created', order: 'desc', page: 1 });
  const [categories, setCategories] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [editing, setEditing] = useState(null);
  const [adjusting, setAdjusting] = useState(null);
  const [form, setForm] = useState(emptyProduct);
  const [adjust, setAdjust] = useState({ mode: 'increase', quantity: 1, reason: '' });
  const [history, setHistory] = useState(null);

  async function load(next = query) {
    const response = await api.get('/api/products', { params: next });
    setRows(response.data.data);
    setMeta(response.data.meta);
  }

  useEffect(() => {
    load(query).catch((err) => toast(errorMessage(err), 'error'));
    api.get('/api/categories').then((res) => setCategories(res.data.data)).catch(() => {});
    api.get('/api/suppliers', { params: { limit: 100 } }).then((res) => setSuppliers(res.data.data)).catch(() => {});
  }, [query.page, query.stock, query.sort, query.order]);

  function openCreate() {
    setForm(emptyProduct);
    setEditing('new');
  }

  function openEdit(product) {
    setForm({
      name: product.name,
      sku: product.sku,
      barcode: product.barcode,
      categoryId: product.category?.id || '',
      supplierId: product.supplier?.id || '',
      description: product.description,
      purchasePrice: product.purchasePrice,
      sellingPrice: product.sellingPrice,
      minStock: product.minStock,
    });
    setEditing(product);
  }

  async function saveProduct(event) {
    event.preventDefault();
    const payload = {
      ...form,
      categoryId: form.categoryId || null,
      supplierId: form.supplierId || null,
      purchasePrice: Number(form.purchasePrice),
      sellingPrice: Number(form.sellingPrice),
      stockQty: Number(form.stockQty || 0),
      minStock: Number(form.minStock || 0),
    };
    try {
      if (editing === 'new') await api.post('/api/products', payload);
      else await api.put(`/api/products/${editing.id}`, payload);
      setEditing(null);
      toast('Product saved');
      await load();
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  async function remove(product) {
    if (!window.confirm(`Remove ${product.name}?`)) return;
    try {
      const response = await api.delete(`/api/products/${product.id}`);
      toast(response.data.message || 'Updated');
      await load();
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  async function submitAdjust(event) {
    event.preventDefault();
    try {
      await api.post(`/api/products/${adjusting.id}/stock`, { ...adjust, quantity: Number(adjust.quantity) });
      setAdjusting(null);
      toast('Stock updated');
      await load();
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  async function uploadImage(product, file) {
    const body = new FormData();
    body.append('image', file);
    try {
      await api.post(`/api/products/${product.id}/image`, body);
      toast('Image uploaded');
      await load();
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  async function importCsv(file) {
    const body = new FormData();
    body.append('file', file);
    try {
      const response = await api.post('/api/products/import', body);
      toast(`Imported ${response.data.data.imported} products`);
      await load();
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  async function exportCsv() {
    const response = await api.get('/api/products/export', { responseType: 'blob' });
    await saveBlob(response.data, 'aurion-products.csv');
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-[family-name:var(--font-display)] text-3xl">Inventory</h1>
        <div className="flex flex-wrap gap-2">
          <label className="btn btn-ghost cursor-pointer">Import CSV<input className="hidden" type="file" accept=".csv,text/csv" onChange={(event) => event.target.files?.[0] && importCsv(event.target.files[0])} /></label>
          <button className="btn btn-ghost" type="button" onClick={exportCsv}>Export</button>
          <button className="btn btn-primary" type="button" onClick={openCreate}>Add product</button>
        </div>
      </div>
      <form className="grid gap-2 md:grid-cols-4" onSubmit={(event) => { event.preventDefault(); load({ ...query, page: 1 }); }}>
        <input className="field md:col-span-2" placeholder="Search name, SKU, barcode" value={query.q} onChange={(event) => setQuery({ ...query, q: event.target.value })} />
        <select className="field" aria-label="Stock filter" value={query.stock} onChange={(event) => setQuery({ ...query, stock: event.target.value, page: 1 })}>
          <option value="">All stock</option>
          <option value="in">In stock</option>
          <option value="low">Low stock</option>
          <option value="out">Out of stock</option>
        </select>
        <select className="field" aria-label="Sort" value={query.sort} onChange={(event) => setQuery({ ...query, sort: event.target.value })}>
          <option value="created">Newest</option>
          <option value="name">Name</option>
          <option value="stock">Stock</option>
          <option value="price">Price</option>
        </select>
      </form>
      {rows.length === 0 ? <Empty title="No products yet" body="Add a product or import a CSV. Stock changes are recorded from this point." action={<button className="btn btn-primary" type="button" onClick={openCreate}>Add product</button>} /> : (
        <>
          <div className="hidden overflow-hidden md:block">
            <table className="w-full text-left text-sm">
              <thead className="text-muted"><tr><th className="p-3">Product</th><th>SKU</th><th>Stock</th><th>Price</th><th>Value</th><th /></tr></thead>
              <tbody>
                {rows.map((product) => (
                  <tr key={product.id} className="border-t border-line">
                    <td className="p-3">
                      <div className="flex items-center gap-3">
                        {product.imageUrl ? <img src={product.imageUrl} alt="" width="40" height="40" className="h-10 w-10 rounded-lg object-cover" onError={(event) => { event.currentTarget.src = '/images/fallback.svg'; }} /> : <div className="h-10 w-10 rounded-lg bg-panel" />}
                        <div><p className="font-semibold">{product.name}</p><p className="text-xs text-muted">{product.barcode || 'No barcode'}</p></div>
                      </div>
                    </td>
                    <td>{product.sku}</td>
                    <td><Badge tone={product.stockStatus === 'out' ? 'rose' : product.stockStatus === 'low' ? 'amber' : 'cyan'}>{product.stockQty}</Badge></td>
                    <td>{money(product.sellingPrice, currency)}</td>
                    <td>{money(product.inventoryValue, currency)}</td>
                    <td className="space-x-2 text-right">
                      <button className="text-cyan" type="button" onClick={() => openEdit(product)}>Edit</button>
                      <button className="text-cyan" type="button" onClick={() => setAdjusting(product)}>Adjust</button>
                      <button className="text-cyan" type="button" onClick={async () => setHistory({ name: product.name, rows: (await api.get(`/api/products/${product.id}/movements`)).data.data })}>History</button>
                      <label className="cursor-pointer text-cyan">Image<input className="hidden" type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => event.target.files?.[0] && uploadImage(product, event.target.files[0])} /></label>
                      <button className="text-rose-300" type="button" onClick={() => remove(product)}>Delete</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="space-y-3 md:hidden">
            {rows.map((product) => (
              <article key={product.id} className="card p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-semibold">{product.name}</h2>
                    <p className="text-xs text-muted">{product.sku}</p>
                  </div>
                  <Badge tone={product.stockStatus === 'out' ? 'rose' : product.stockStatus === 'low' ? 'amber' : 'cyan'}>{product.stockQty}</Badge>
                </div>
                <p className="mt-2 text-sm">{money(product.sellingPrice, currency)}</p>
                <div className="mt-3 flex gap-3 text-sm">
                  <button className="text-cyan" type="button" onClick={() => openEdit(product)}>Edit</button>
                  <button className="text-cyan" type="button" onClick={() => setAdjusting(product)}>Adjust</button>
                      <button className="text-cyan" type="button" onClick={async () => setHistory({ name: product.name, rows: (await api.get(`/api/products/${product.id}/movements`)).data.data })}>History</button>
                  <button className="text-rose-300" type="button" onClick={() => remove(product)}>Delete</button>
                </div>
              </article>
            ))}
          </div>
          <div className="flex items-center justify-between text-sm">
            <button className="btn btn-ghost" type="button" disabled={meta.page <= 1} onClick={() => setQuery({ ...query, page: meta.page - 1 })}>Previous</button>
            <span className="text-muted">Page {meta.page} of {meta.pages}</span>
            <button className="btn btn-ghost" type="button" disabled={meta.page >= meta.pages} onClick={() => setQuery({ ...query, page: meta.page + 1 })}>Next</button>
          </div>
        </>
      )}
      {editing ? (
        <Modal title={editing === 'new' ? 'New product' : 'Edit product'} onClose={() => setEditing(null)}>
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={saveProduct}>
            <Field label="Name"><input className="field" required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></Field>
            <Field label="SKU"><input className="field" value={form.sku} onChange={(event) => setForm({ ...form, sku: event.target.value })} /></Field>
            <Field label="Barcode"><input className="field" value={form.barcode} onChange={(event) => setForm({ ...form, barcode: event.target.value })} /></Field>
            <Field label="Category">
              <select className="field" value={form.categoryId} onChange={(event) => setForm({ ...form, categoryId: event.target.value })}>
                <option value="">None</option>
                {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
              </select>
            </Field>
            <Field label="Supplier">
              <select className="field" value={form.supplierId} onChange={(event) => setForm({ ...form, supplierId: event.target.value })}>
                <option value="">None</option>
                {suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
              </select>
            </Field>
            <Field label="Purchase price"><input className="field" required type="number" min="0" step="0.01" value={form.purchasePrice} onChange={(event) => setForm({ ...form, purchasePrice: event.target.value })} /></Field>
            <Field label="Selling price"><input className="field" required type="number" min="0" step="0.01" value={form.sellingPrice} onChange={(event) => setForm({ ...form, sellingPrice: event.target.value })} /></Field>
            {editing === 'new' ? <Field label="Opening stock"><input className="field" type="number" min="0" step="1" value={form.stockQty} onChange={(event) => setForm({ ...form, stockQty: event.target.value })} /></Field> : null}
            <Field label="Minimum stock"><input className="field" type="number" min="0" step="1" value={form.minStock} onChange={(event) => setForm({ ...form, minStock: event.target.value })} /></Field>
            <label className="sm:col-span-2 text-sm text-muted">Description<textarea className="field mt-1" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></label>
            <button className="btn btn-primary sm:col-span-2" type="submit">Save product</button>
          </form>
        </Modal>
      ) : null}
      {history ? (
        <Modal title={`${history.name} movements`} onClose={() => setHistory(null)}>
          <ul className="space-y-2 text-sm">
            {history.rows.length === 0 ? <li>No movements yet.</li> : history.rows.map((row) => (
              <li key={row.id}>{row.type} · {row.quantityChange} · on hand {row.stockAfter} · {row.reason}</li>
            ))}
          </ul>
        </Modal>
      ) : null}
      {adjusting ? (
        <Modal title={`Adjust ${adjusting.name}`} onClose={() => setAdjusting(null)}>
          <form className="space-y-3" onSubmit={submitAdjust}>
            <Field label="Mode">
              <select className="field" value={adjust.mode} onChange={(event) => setAdjust({ ...adjust, mode: event.target.value })}>
                <option value="increase">Increase</option>
                <option value="decrease">Decrease</option>
                <option value="set">Set exact quantity</option>
              </select>
            </Field>
            <Field label="Quantity"><input className="field" required type="number" min="0" step="1" value={adjust.quantity} onChange={(event) => setAdjust({ ...adjust, quantity: event.target.value })} /></Field>
            <Field label="Reason"><input className="field" required minLength={2} value={adjust.reason} onChange={(event) => setAdjust({ ...adjust, reason: event.target.value })} /></Field>
            <button className="btn btn-primary" type="submit">Update stock</button>
          </form>
        </Modal>
      ) : null}
    </div>
  );
}
