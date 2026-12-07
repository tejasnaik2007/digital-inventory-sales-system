import { api } from "../api.js?v=5";
import { state } from "../state.js?v=5";
import { badge, esc, invoiceDocument, money, mountCrud, openModal, paint, printHtml, qty, shortWhen, thumb, toast } from "../ui.js?v=5";

const cart = [];
let payMethod = "cash";

export async function renderTrade(root, kind) {
  if (kind === "pos") return renderPos(root);
  if (kind === "sales") return renderSales(root);
  if (kind === "sale-returns") return renderSaleReturns(root);
  if (kind === "purchases") return renderPurchases(root);
  if (kind === "purchase-returns") return renderPurchaseReturns(root);
  if (kind === "customers") return mountCrud(root, partyConfig("customers", "Customers", "People who buy at the counter."));
  if (kind === "suppliers") return mountCrud(root, partyConfig("suppliers", "Suppliers", "Who you buy inventory from.", true));
  if (kind === "expenses") return mountCrud(root, expenseConfig());
}

function partyConfig(endpoint, title, subtitle, company = false) {
  const fields = [
    { name: "name", label: "Name", required: true },
    ...(company ? [{ name: "company", label: "Company" }] : []),
    { name: "email", label: "Email" },
    { name: "phone", label: "Phone" },
    { name: "address", label: "Address", wide: true },
  ];
  return {
    title, subtitle, endpoint: `/api/${endpoint}`, addLabel: `Add ${title.slice(0, -1).toLowerCase()}`,
    canWrite: () => endpoint === "customers" || state.user?.role !== "cashier",
    columns: [
      { key: "name", label: "Name" },
      ...(company ? [{ key: "company", label: "Company" }] : []),
      { key: "phone", label: "Phone" },
      { key: "email", label: "Email" },
    ],
    fields,
  };
}

function expenseConfig() {
  return {
    title: "Expenses",
    subtitle: "Rent, payroll, and the other costs that sit under gross profit.",
    endpoint: "/api/expenses",
    addLabel: "Add expense",
    columns: [
      { key: "spent_at", label: "Date", render: (row) => esc(String(row.spent_at).slice(0, 10)) },
      { key: "category", label: "Category" },
      { key: "description", label: "Note" },
      { key: "amount", label: "Amount", render: (row) => money(row.amount) },
      { key: "store_name", label: "Store" },
    ],
    fields: [
      { name: "category", label: "Category", type: "select", options: ["Rent", "Payroll", "Utilities", "Marketing", "Supplies", "Transport", "Insurance", "Maintenance", "Other"].map((item) => ({ value: item, label: item })) },
      { name: "amount", label: "Amount", type: "number", required: true },
      { name: "spent_at", label: "Date", type: "date" },
      { name: "description", label: "Note", wide: true },
      { name: "store_id", label: "Store", type: "select", options: (state.stores || []).map((store) => ({ value: store.id, label: store.name })) },
    ],
  };
}

async function renderPos(root) {
  const [products, categories, customers] = await Promise.all([
    api("/api/products?page_size=200"),
    api("/api/categories"),
    api("/api/customers?page_size=100"),
  ]);
  let category = "";
  let query = "";
  const today = new Date().toISOString().slice(0, 10);
  const form = { customerId: "", discount: "0", dtype: "percent", tax: String(state.settings.tax_rate ?? 8), tender: "" };

  function capture() {
    const discount = root.querySelector("[data-discount]");
    if (!discount) return;
    form.discount = discount.value;
    form.dtype = root.querySelector("[data-dtype]").value;
    form.tax = root.querySelector("[data-tax]").value;
    form.tender = root.querySelector("[data-tender]").value;
    form.customerId = root.querySelector("[data-customer]").value;
  }

  function view() {
    capture();
    const list = products.items.filter((item) => {
      const text = `${item.name} ${item.sku}`.toLowerCase();
      return (!query || text.includes(query)) && (!category || String(item.category_id) === String(category));
    });
    const totals = quote();
    paint(root, `
      <div class="page-head"><div><h1 class="page-title">POS Register</h1><p class="page-sub">${esc(state.stores.find((store) => String(store.id) === String(state.storeId))?.name || "Freshmart")}</p></div></div>
      <div class="pos">
        <section>
          <div class="toolbar"><input data-q value="${esc(query)}" placeholder="Scan a name or SKU" /></div>
          <div class="chips"><button data-cat="" class="${category === "" ? "active" : ""}">All</button>
            ${categories.items.filter((item) => item.active).map((item) => `<button data-cat="${item.id}" class="${String(category) === String(item.id) ? "active" : ""}">${esc(item.name)}</button>`).join("")}</div>
          <div class="product-grid">
            ${list.map((item) => {
              const blocked = item.stock <= 0 || (item.expiry_date && item.expiry_date < today);
              return `<button class="product-card" data-add="${item.id}" ${blocked ? "disabled" : ""}>
                ${thumb(item.name, item.category_name)}
                <strong>${esc(item.name)}</strong>
                <em>${qty(item.stock)} in stock${item.status === "expired" ? " · expired" : ""}</em>
                <b>${money(item.price)}</b>
              </button>`;
            }).join("") || `<div class="empty">No products match.</div>`}
          </div>
        </section>
        <aside class="card cart">
          <div class="card-head"><h2>Cart</h2><button class="btn btn-sm" data-clear>Clear</button></div>
          ${cart.length ? cart.map((line) => `<div class="cart-line"><div><strong>${esc(line.name)}</strong><div class="muted">${money(line.price)}</div></div>
            <div><div class="stepper"><button data-dec="${line.id}">−</button><span>${qty(line.qty)}</span><button data-inc="${line.id}">+</button></div>
            <div>${money(line.price * line.qty)}</div></div></div>`).join("") : `<div class="empty">Tap a product to start a ticket.</div>`}
          <label class="field" style="margin-top:10px"><span>Customer</span>
            <select data-customer><option value="">Walk-in</option>${customers.items.map((item) => `<option value="${item.id}" ${String(form.customerId) === String(item.id) ? "selected" : ""}>${esc(item.name)}</option>`).join("")}</select></label>
          <div class="form-grid">
            <label class="field"><span>Discount</span><input data-discount type="number" min="0" step="0.01" value="${esc(form.discount)}" /></label>
            <label class="field"><span>Discount type</span><select data-dtype><option value="percent" ${form.dtype === "percent" ? "selected" : ""}>Percent</option><option value="fixed" ${form.dtype === "fixed" ? "selected" : ""}>Fixed amount</option></select></label>
          </div>
          <label class="field"><span>Tax %</span><input data-tax type="number" min="0" step="0.01" value="${esc(form.tax)}" /></label>
          <div class="pay-methods">${["cash", "card", "upi", "credit"].map((method) => `<button class="btn ${payMethod === method ? "active" : ""}" data-pay="${method}">${method}</button>`).join("")}</div>
          <label class="field" data-tender-wrap><span>Cash received</span><input data-tender type="number" min="0" step="0.01" value="${esc(form.tender)}" /></label>
          <div class="totals">
            <div><span>Subtotal</span><span>${money(totals.subtotal)}</span></div>
            <div><span>Discount</span><span>${money(totals.discount)}</span></div>
            <div><span>Tax</span><span>${money(totals.tax)}</span></div>
            <div><span>Total</span><strong>${money(totals.total)}</strong></div>
            <div data-change><span>Change</span><span>${money(totals.change)}</span></div>
          </div>
          <button class="btn btn-primary" style="width:100%" data-checkout ${cart.length ? "" : "disabled"}>Take payment</button>
        </aside>
      </div>`);
    root.querySelector("[data-q]").addEventListener("input", (event) => { query = event.target.value.toLowerCase(); view(); });
    root.querySelectorAll("[data-cat]").forEach((button) => button.onclick = () => { category = button.dataset.cat; view(); });
    root.querySelectorAll("[data-add]").forEach((button) => button.onclick = () => add(products.items.find((item) => String(item.id) === button.dataset.add)));
    root.querySelectorAll("[data-inc]").forEach((button) => button.onclick = () => changeQty(button.dataset.inc, 1));
    root.querySelectorAll("[data-dec]").forEach((button) => button.onclick = () => changeQty(button.dataset.dec, -1));
    root.querySelector("[data-clear]").onclick = () => { cart.splice(0, cart.length); view(); };
    root.querySelector("[data-customer]").onchange = (event) => { form.customerId = event.target.value; };
    ["data-discount", "data-dtype", "data-tax", "data-tender"].forEach((name) => {
      root.querySelector(`[${name}]`)?.addEventListener("input", () => {
        capture();
        const next = quote();
        root.querySelector(".totals").innerHTML = `<div><span>Subtotal</span><span>${money(next.subtotal)}</span></div><div><span>Discount</span><span>${money(next.discount)}</span></div><div><span>Tax</span><span>${money(next.tax)}</span></div><div><span>Total</span><strong>${money(next.total)}</strong></div><div><span>Change</span><span>${money(next.change)}</span></div>`;
      });
    });
    root.querySelectorAll("[data-pay]").forEach((button) => button.onclick = () => { payMethod = button.dataset.pay; view(); });
    root.querySelector("[data-tender-wrap]").hidden = payMethod !== "cash";
    root.querySelector("[data-change]").hidden = payMethod !== "cash";
    root.querySelector("[data-checkout]").onclick = checkout;
  }

  function add(product) {
    if (!product) return;
    const line = cart.find((item) => item.id === product.id);
    if (line) line.qty += 1;
    else cart.push({ id: product.id, name: product.name, price: Number(product.price), qty: 1, stock: Number(product.stock) });
    view();
  }
  function changeQty(id, delta) {
    const line = cart.find((item) => String(item.id) === String(id));
    if (!line) return;
    line.qty += delta;
    if (line.qty <= 0) cart.splice(cart.indexOf(line), 1);
    view();
  }
  function quote() {
    const subtotal = round(cart.reduce((sum, line) => sum + line.price * line.qty, 0));
    const dtype = form.dtype || "percent";
    const discountValue = Number(form.discount || 0);
    const discount = dtype === "percent" ? round(subtotal * discountValue / 100) : round(discountValue);
    const taxable = round(Math.max(0, subtotal - discount));
    const taxRate = Number(form.tax || 0);
    const tax = round(taxable * taxRate / 100);
    const total = round(taxable + tax);
    const tender = Number(form.tender || 0);
    return { subtotal, discount, tax, total, change: Math.max(0, round(tender - total)), taxRate, dtype, discountValue, tender };
  }
  async function checkout() {
    const totals = quote();
    if (!cart.length) return;
    const storeId = !state.storeId || state.storeId === "all" ? state.stores[0]?.id : Number(state.storeId);
    try {
      const sale = await api("/api/sales", {
        method: "POST",
        body: {
          customer_id: form.customerId ? Number(form.customerId) : null,
          store_id: Number(storeId),
          items: cart.map((line) => ({ product_id: line.id, qty: line.qty })),
          discount_type: totals.dtype,
          discount_value: totals.discountValue,
          tax_rate: totals.taxRate,
          payment_method: payMethod,
          amount_paid: payMethod === "cash" ? totals.tender || totals.total : payMethod === "credit" ? 0 : totals.total,
        },
      });
      cart.splice(0, cart.length);
      toast(`Sale ${sale.reference} recorded`);
      const modal = openModal({
        title: sale.reference,
        wide: true,
        body: `<p>Change due <strong>${money(sale.change_due || 0)}</strong></p><div class="modal-foot"><button class="btn" data-close>New sale</button><button class="btn btn-primary" data-print>Print receipt</button></div>`,
      });
      modal.body.querySelector("[data-print]").onclick = () => printHtml(invoiceDocument(sale));
      view();
    } catch (error) { toast(error.message, "error"); }
  }
  view();
}

function round(value) { return Math.round((Number(value) + Number.EPSILON) * 100) / 100; }

async function renderSales(root) {
  let page = 1;
  let query = "";
  async function draw() {
    const data = await api(`/api/sales?page=${page}&page_size=12&q=${encodeURIComponent(query)}`);
    paint(root, `
      <div class="page-head"><div><h1 class="page-title">Sales</h1><p class="page-sub">Every ticket from the register.</p></div><a class="btn btn-primary" href="#/pos">Open POS</a></div>
      <div class="toolbar"><input data-q value="${esc(query)}" placeholder="Search reference or customer" /></div>
      <div class="table-wrap"><table><thead><tr><th>Reference</th><th>When</th><th>Customer</th><th>Store</th><th>Payment</th><th>Total</th><th>Status</th><th></th></tr></thead>
        <tbody>${data.items.map((item) => `<tr>
          <td><strong>${esc(item.reference)}</strong></td><td>${esc(shortWhen(item.sold_at))}</td><td>${esc(item.customer_name)}</td>
          <td>${esc(item.store_name || "")}</td><td>${esc(item.payment_method)}</td><td>${money(item.total)}</td><td>${badge(item.status)}</td>
          <td><button class="btn btn-sm" data-view="${item.id}">Receipt</button> <button class="btn btn-sm" data-return="${item.id}">Return</button></td>
        </tr>`).join("")}</tbody></table></div>
        <div class="pager"><span>${data.total} sales</span><span><button class="btn btn-sm" data-prev ${page<=1?"disabled":""}>Prev</button><button class="btn btn-sm" data-next ${page*data.page_size>=data.total?"disabled":""}>Next</button></span></div>`);
    root.querySelector("[data-q]").onchange = (event) => { query = event.target.value; page = 1; draw(); };
    root.querySelector("[data-prev]").onclick = () => { page -= 1; draw(); };
    root.querySelector("[data-next]").onclick = () => { page += 1; draw(); };
    root.querySelectorAll("[data-view]").forEach((button) => button.onclick = () => showSale(button.dataset.view));
    root.querySelectorAll("[data-return]").forEach((button) => button.onclick = () => returnSale(button.dataset.view ? button.dataset.view : button.dataset.return, draw));
  }
  await draw();
}

async function showSale(id) {
  const sale = await api(`/api/sales/${id}`);
  const modal = openModal({ title: sale.reference, wide: true, body: `<p>${esc(sale.customer_name)} · ${money(sale.total)} · ${badge(sale.status)}</p><div class="modal-foot"><button class="btn btn-primary" data-print>Print receipt</button></div>` });
  modal.body.querySelector("[data-print]").onclick = () => printHtml(invoiceDocument(sale));
}

async function returnSale(id, refresh) {
  const sale = await api(`/api/sales/${id}`);
  const modal = openModal({
    title: `Return ${sale.reference}`,
    body: `<form>
      ${sale.items.map((item) => `<label class="field"><span>${esc(item.product_name)} · ${qty(item.qty - item.returned_qty)} returnable</span><input name="${item.id}" type="number" min="0" max="${item.qty - item.returned_qty}" step="1" value="0" /></label>`).join("")}
      <label class="field"><span>Reason</span><input name="reason" placeholder="Changed mind" /></label>
      <button class="btn btn-primary" type="submit">Post return</button></form>`,
  });
  modal.body.querySelector("form").onsubmit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    const items = sale.items.map((item) => ({ sale_item_id: item.id, qty: Number(form.get(String(item.id)) || 0) })).filter((item) => item.qty > 0);
    if (!items.length) return toast("Enter a quantity to return", "error");
    try {
      const result = await api("/api/sale-returns", { method: "POST", body: { sale_id: sale.id, reason: form.get("reason"), items } });
      toast(`${result.reference} · ${money(result.total)}`);
      modal.close();
      refresh();
    } catch (error) { toast(error.message, "error"); }
  };
}

async function renderSaleReturns(root) {
  const data = await api("/api/sale-returns?page_size=20");
  paint(root, `
    <div class="page-head"><div><h1 class="page-title">Sales Returns</h1><p class="page-sub">Refunds put the quantity back on the shelf.</p></div></div>
    <div class="table-wrap"><table><thead><tr><th>Reference</th><th>Sale</th><th>When</th><th>Reason</th><th>Total</th></tr></thead>
      <tbody>${data.items.map((item) => `<tr><td>${esc(item.reference)}</td><td>${esc(item.sale_reference)}</td><td>${esc(shortWhen(item.returned_at))}</td><td>${esc(item.reason)}</td><td>${money(item.total)}</td></tr>`).join("") || `<tr><td colspan="5"><div class="empty">No returns yet.</div></td></tr>`}</tbody></table></div>`);
}

async function renderPurchases(root) {
  const [purchases, suppliers, products] = await Promise.all([
    api("/api/purchases?page_size=12"),
    api("/api/suppliers?page_size=100"),
    api("/api/products?page_size=200"),
  ]);
  paint(root, `
    <div class="page-head"><div><h1 class="page-title">Purchases</h1><p class="page-sub">Receiving stock raises on-hand quantity and can update cost.</p></div>
      <button class="btn btn-primary" data-add>New purchase</button></div>
    <div class="table-wrap"><table><thead><tr><th>Reference</th><th>When</th><th>Supplier</th><th>Total</th><th>Status</th><th></th></tr></thead>
      <tbody>${purchases.items.map((item) => `<tr><td>${esc(item.reference)}</td><td>${esc(shortWhen(item.purchased_at))}</td><td>${esc(item.supplier_name || "")}</td><td>${money(item.total)}</td><td>${badge(item.status)}</td><td><button class="btn btn-sm" data-ret="${item.id}">Return</button></td></tr>`).join("")}</tbody></table></div>`);
  root.querySelector("[data-add]").onclick = () => purchaseForm(suppliers.items, products.items, () => renderPurchases(root));
  root.querySelectorAll("[data-ret]").forEach((button) => button.onclick = () => purchaseReturn(button.dataset.ret, () => renderPurchases(root)));
}

function purchaseForm(suppliers, products, refresh) {
  const modal = openModal({
    title: "Receive purchase",
    wide: true,
    body: `<form id="po">
      <label class="field"><span>Supplier</span><select name="supplier_id">${suppliers.map((item) => `<option value="${item.id}">${esc(item.name)}</option>`).join("")}</select></label>
      <div id="lines"></div>
      <button class="btn" type="button" data-line>Add line</button>
      <label class="field"><span>Notes</span><input name="notes" /></label>
      <button class="btn btn-primary" type="submit">Receive stock</button>
    </form>`,
  });
  const lines = modal.body.querySelector("#lines");
  const addLine = () => {
    const row = document.createElement("div");
    row.className = "form-grid";
    row.innerHTML = `<label class="field"><span>Product</span><select name="product_id">${products.map((item) => `<option value="${item.id}" data-cost="${item.cost}">${esc(item.name)}</option>`).join("")}</select></label>
      <label class="field"><span>Qty</span><input name="qty" type="number" min="1" step="1" value="1" /></label>
      <label class="field"><span>Cost</span><input name="cost" type="number" min="0" step="0.01" value="${products[0]?.cost || 0}" /></label>`;
    row.querySelector("select").onchange = (event) => {
      row.querySelector("[name=cost]").value = event.target.selectedOptions[0].dataset.cost;
    };
    lines.appendChild(row);
  };
  addLine();
  modal.body.querySelector("[data-line]").onclick = addLine;
  modal.body.querySelector("#po").onsubmit = async (event) => {
    event.preventDefault();
    const supplier = new FormData(event.target).get("supplier_id");
    const notes = new FormData(event.target).get("notes");
    const items = [...lines.querySelectorAll(".form-grid")].map((row) => ({
      product_id: Number(row.querySelector("[name=product_id]").value),
      qty: Number(row.querySelector("[name=qty]").value),
      cost: Number(row.querySelector("[name=cost]").value),
    }));
    try {
      const storeId = !state.storeId || state.storeId === "all" ? state.stores[0]?.id : Number(state.storeId);
      await api("/api/purchases", { method: "POST", body: { supplier_id: Number(supplier), store_id: Number(storeId), notes, items } });
      toast("Purchase received");
      modal.close();
      refresh();
    } catch (error) { toast(error.message, "error"); }
  };
}

async function purchaseReturn(id, refresh) {
  const purchase = await api(`/api/purchases/${id}`);
  const modal = openModal({
    title: `Return ${purchase.reference}`,
    body: `<form>${purchase.items.map((item) => `<label class="field"><span>${esc(item.product_name)} · ${qty(item.qty - item.returned_qty)} returnable</span><input data-id="${item.product_id}" type="number" min="0" step="1" value="0" /></label>`).join("")}
      <label class="field"><span>Reason</span><input name="reason" /></label><button class="btn btn-primary">Send back</button></form>`,
  });
  modal.body.querySelector("form").onsubmit = async (event) => {
    event.preventDefault();
    const items = [...modal.body.querySelectorAll("[data-id]")].map((input) => ({ product_id: Number(input.dataset.id), qty: Number(input.value || 0) })).filter((item) => item.qty > 0);
    try {
      await api("/api/purchase-returns", { method: "POST", body: { purchase_id: purchase.id, reason: new FormData(event.target).get("reason"), items } });
      toast("Purchase return posted");
      modal.close();
      refresh();
    } catch (error) { toast(error.message, "error"); }
  };
}

async function renderPurchaseReturns(root) {
  const data = await api("/api/purchase-returns?page_size=20");
  paint(root, `
    <div class="page-head"><div><h1 class="page-title">Purchase Returns</h1><p class="page-sub">Stock sent back to a supplier.</p></div></div>
    <div class="table-wrap"><table><thead><tr><th>Reference</th><th>Purchase</th><th>When</th><th>Reason</th><th>Total</th></tr></thead>
      <tbody>${data.items.map((item) => `<tr><td>${esc(item.reference)}</td><td>${esc(item.purchase_reference)}</td><td>${esc(shortWhen(item.returned_at))}</td><td>${esc(item.reason)}</td><td>${money(item.total)}</td></tr>`).join("")}</tbody></table></div>`);
}
