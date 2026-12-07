import { api } from "../api.js";
import { state } from "../state.js";
import { badge, confirmBox, esc, fieldHtml, money, mountCrud, openModal, paint, printHtml, qty, thumb, toast } from "../ui.js";

export async function renderCatalog(root, kind, options = {}) {
  if (kind === "products" || kind === "low" || kind === "expired" || kind === "stock") return productPage(root, kind, options);
  if (kind === "categories") return categoryPage(root);
  if (kind === "brands") return mountCrud(root, brandConfig());
  if (kind === "units") return mountCrud(root, unitConfig());
  if (kind === "adjustments") return adjustmentPage(root);
  if (kind === "barcodes" || kind === "qr") return codePage(root, kind);
}

function manager() { return state.user?.role !== "cashier"; }

async function productPage(root, kind, options) {
  const titles = {
    products: ["Products", "Catalog, price, and on-hand quantity."],
    low: ["Low Stocks", "Products sitting at or under their minimum."],
    expired: ["Expired Products", "Past their date, or due within 30 days."],
    stock: ["Manage Stock", "Warehouse quantities shared by every store."],
  };
  let page = 1;
  let query = "";
  let category = "";
  let status = kind === "low" ? "low" : "";
  let tab = "expired";

  async function draw() {
    const statusQuery = kind === "expired" ? (tab === "soon" ? "expiring" : "expired") : status;
    const params = new URLSearchParams({ page: String(page), page_size: "12", q: query, status: statusQuery });
    if (category) params.set("category_id", category);
    const data = await api(`/api/products?${params.toString()}`);
    const categories = await api("/api/categories");
    paint(root, `
      <div class="page-head">
        <div><h1 class="page-title">${titles[kind][0]}</h1><p class="page-sub">${titles[kind][1]}</p></div>
        ${manager() && kind === "products" ? `<button class="btn btn-primary" data-add><i data-lucide="plus"></i> Add product</button>` : ""}
      </div>
      ${kind === "expired" ? `<div class="chips"><button data-tab="expired" class="${tab === "expired" ? "active" : ""}">Expired</button><button data-tab="soon" class="${tab === "soon" ? "active" : ""}">Expiring in 30 days</button></div>` : ""}
      <div class="toolbar">
        <input data-q value="${esc(query)}" placeholder="Search name, SKU, or barcode" />
        ${kind === "products" || kind === "stock" ? `<select data-cat><option value="">All categories</option>${categories.items.map((item) => `<option value="${item.id}" ${String(item.id) === String(category) ? "selected" : ""}>${esc(item.name)}</option>`).join("")}</select>` : ""}
        ${kind === "products" ? `<select data-status><option value="">Any status</option>${["in_stock", "low", "out", "expired"].map((item) => `<option value="${item === "in_stock" ? "" : item}" ${status === item ? "selected" : ""}>${item.replace("_", " ")}</option>`).join("")}</select>` : ""}
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>Product</th><th>SKU</th><th>Category</th><th>Price</th>${manager() ? "<th>Cost</th>" : ""}<th>Stock</th><th>Status</th><th></th></tr></thead>
        <tbody>${data.items.map((item) => `<tr>
          <td><div class="list-row" style="border:0;padding:0">${thumb(item.name, item.category_name)}<div><strong>${esc(item.name)}</strong><div class="muted">${esc(item.brand_name || "")}</div></div></div></td>
          <td>${esc(item.sku)}</td><td>${esc(item.category_name || "—")}</td><td>${money(item.price)}</td>
          ${manager() ? `<td>${money(item.cost)}</td>` : ""}
          <td>${qty(item.stock)} ${esc(item.unit_short || "")}</td><td>${badge(item.status)}</td>
          <td>${manager() ? `<button class="btn btn-sm" data-edit="${item.id}">Edit</button>` : ""}
            <button class="btn btn-sm" data-code="${item.id}">Code</button>
            ${manager() ? `<button class="btn btn-sm btn-danger" data-del="${item.id}">Archive</button>` : ""}</td>
        </tr>`).join("") || `<tr><td colspan="8"><div class="empty">No products match.</div></td></tr>`}
        </tbody></table></div>
        <div class="pager"><span>${data.total} products</span><span>
          <button class="btn btn-sm" data-prev ${page <= 1 ? "disabled" : ""}>Prev</button>
          <button class="btn btn-sm" data-next ${page * data.page_size >= data.total ? "disabled" : ""}>Next</button>
        </span></div>`);
    root.querySelector("[data-q]")?.addEventListener("change", (event) => { query = event.target.value; page = 1; draw().catch(show); });
    root.querySelector("[data-cat]")?.addEventListener("change", (event) => { category = event.target.value; page = 1; draw().catch(show); });
    root.querySelector("[data-status]")?.addEventListener("change", (event) => { status = event.target.value; page = 1; draw().catch(show); });
    root.querySelectorAll("[data-tab]").forEach((button) => button.addEventListener("click", () => { tab = button.dataset.tab; page = 1; draw().catch(show); }));
    root.querySelector("[data-prev]")?.addEventListener("click", () => { page -= 1; draw().catch(show); });
    root.querySelector("[data-next]")?.addEventListener("click", () => { page += 1; draw().catch(show); });
    root.querySelector("[data-add]")?.addEventListener("click", () => productForm(null, draw));
    root.querySelectorAll("[data-edit]").forEach((button) => button.addEventListener("click", async () => {
      const product = await api(`/api/products/${button.dataset.edit}`);
      productForm(product, draw);
    }));
    root.querySelectorAll("[data-del]").forEach((button) => button.addEventListener("click", async () => {
      if (!(await confirmBox("Archive this product? Past sales stay on the books."))) return;
      await api(`/api/products/${button.dataset.del}`, { method: "DELETE" });
      toast("Archived");
      draw().catch(show);
    }));
    root.querySelectorAll("[data-code]").forEach((button) => button.addEventListener("click", () => {
      sessionStorage.setItem("nexora-code", button.dataset.code);
      location.hash = "/barcodes";
    }));
    if (kind === "stock") {
      root.querySelectorAll("[data-edit]").forEach((button) => {
        button.textContent = "Adjust";
        button.onclick = () => location.hash = "/adjustments";
      });
    }
  }
  try {
    await draw();
    if (options.create) productForm(null, draw);
  } catch (error) { show(error); }

  function show(error) { paint(root, `<div class="card empty">${esc(error.message)}</div>`); }
}

async function productForm(product, refresh) {
  const [categories, brands, units] = await Promise.all([api("/api/categories"), api("/api/brands"), api("/api/units")]);
  const subs = categories.items.flatMap((category) => (category.subcategories || []).map((sub) => ({ ...sub, category: category.name })));
  const modal = openModal({
    title: product ? "Edit product" : "New product",
    wide: true,
    body: `<form class="form-grid">
      ${fieldHtml({ name: "name", label: "Name", required: true, wide: true }, product?.name)}
      ${fieldHtml({ name: "sku", label: "SKU" }, product?.sku)}
      ${fieldHtml({ name: "barcode", label: "Barcode" }, product?.barcode)}
      ${fieldHtml({ name: "category_id", label: "Category", type: "select", options: [{ value: "", label: "None" }, ...categories.items.map((item) => ({ value: item.id, label: item.name }))] }, product?.category_id || "")}
      ${fieldHtml({ name: "subcategory_id", label: "Subcategory", type: "select", options: [{ value: "", label: "None" }, ...subs.map((item) => ({ value: item.id, label: `${item.category} · ${item.name}` }))] }, product?.subcategory_id || "")}
      ${fieldHtml({ name: "brand_id", label: "Brand", type: "select", options: [{ value: "", label: "None" }, ...brands.items.map((item) => ({ value: item.id, label: item.name }))] }, product?.brand_id || "")}
      ${fieldHtml({ name: "unit_id", label: "Unit", type: "select", options: [{ value: "", label: "None" }, ...units.items.map((item) => ({ value: item.id, label: item.name }))] }, product?.unit_id || "")}
      ${fieldHtml({ name: "price", label: "Selling price", type: "number", required: true }, product?.price ?? "")}
      ${fieldHtml({ name: "cost", label: "Cost", type: "number", required: true }, product?.cost ?? "")}
      ${fieldHtml({ name: "stock", label: "On-hand stock", type: "number" }, product?.stock ?? 0)}
      ${fieldHtml({ name: "min_stock", label: "Minimum stock", type: "number" }, product?.min_stock ?? 0)}
      ${fieldHtml({ name: "expiry_date", label: "Expiry date", type: "date" }, product?.expiry_date || "")}
      ${fieldHtml({ name: "description", label: "Description", type: "textarea" }, product?.description || "")}
      <div class="modal-foot span-2"><button class="btn" type="button" data-close>Cancel</button><button class="btn btn-primary" type="submit">Save product</button></div>
    </form>`,
  });
  modal.body.querySelector("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    const body = Object.fromEntries(form.entries());
    ["category_id", "subcategory_id", "brand_id", "unit_id"].forEach((key) => { body[key] = body[key] ? Number(body[key]) : null; });
    ["price", "cost", "stock", "min_stock"].forEach((key) => { body[key] = Number(body[key] || 0); });
    body.expiry_date = body.expiry_date || null;
    try {
      await api(product ? `/api/products/${product.id}` : "/api/products", { method: product ? "PUT" : "POST", body });
      toast(product ? "Product updated" : "Product added");
      modal.close();
      refresh();
    } catch (error) { toast(error.message, "error"); }
  });
}

async function categoryPage(root) {
  const data = await api("/api/categories");
  paint(root, `
    <div class="page-head"><div><h1 class="page-title">Categories</h1><p class="page-sub">Groups and the subcategories under them.</p></div>
      <button class="btn btn-primary" data-add>Add category</button></div>
    <div class="table-wrap"><table><thead><tr><th>Category</th><th>Description</th><th>Subcategories</th><th></th></tr></thead>
    <tbody>${data.items.map((item) => `<tr><td><strong>${esc(item.name)}</strong></td><td>${esc(item.description || "")}</td>
      <td>${(item.subcategories || []).map((sub) => esc(sub.name)).join(", ") || "—"}</td>
      <td><button class="btn btn-sm" data-sub="${item.id}">Add sub</button> <button class="btn btn-sm btn-danger" data-del="${item.id}">Delete</button></td></tr>`).join("")}
    </tbody></table></div>`);
  root.querySelector("[data-add]").onclick = () => simpleForm("New category", [{ name: "name", label: "Name", required: true }, { name: "description", label: "Description", wide: true }], async (body) => {
    await api("/api/categories", { method: "POST", body });
    renderCatalog(root, "categories");
  });
  root.querySelectorAll("[data-sub]").forEach((button) => button.onclick = () => simpleForm("New subcategory", [{ name: "name", label: "Name", required: true }], async (body) => {
    await api("/api/subcategories", { method: "POST", body: { ...body, category_id: Number(button.dataset.sub) } });
    renderCatalog(root, "categories");
  }));
  root.querySelectorAll("[data-del]").forEach((button) => button.onclick = async () => {
    if (!(await confirmBox("Delete this category?"))) return;
    await api(`/api/categories/${button.dataset.del}`, { method: "DELETE" });
    renderCatalog(root, "categories");
  });
}

function simpleForm(title, fields, onSave) {
  const modal = openModal({ title, body: `<form class="form-grid">${fields.map((field) => fieldHtml(field)).join("")}<div class="modal-foot span-2"><button class="btn btn-primary" type="submit">Save</button></div></form>` });
  modal.body.querySelector("form").onsubmit = async (event) => {
    event.preventDefault();
    try {
      await onSave(Object.fromEntries(new FormData(event.target).entries()));
      modal.close();
      toast("Saved");
    } catch (error) { toast(error.message, "error"); }
  };
}

function brandConfig() {
  return { title: "Brands", subtitle: "The labels on the shelf.", endpoint: "/api/brands", addLabel: "Add brand",
    columns: [{ key: "name", label: "Brand" }, { key: "active", label: "Status", render: (row) => badge(row.active ? "active" : "inactive") }],
    fields: [{ name: "name", label: "Name", required: true }] };
}
function unitConfig() {
  return { title: "Units", subtitle: "How quantities are counted.", endpoint: "/api/units", addLabel: "Add unit",
    columns: [{ key: "name", label: "Unit" }, { key: "short_name", label: "Short" }],
    fields: [{ name: "name", label: "Name", required: true }, { name: "short_name", label: "Short name", required: true }] };
}

async function adjustmentPage(root) {
  const [products, history] = await Promise.all([
    api("/api/products?page_size=200"),
    api("/api/stock/adjustments?page_size=15"),
  ]);
  paint(root, `
    <div class="page-head"><div><h1 class="page-title">Stock Adjustment</h1><p class="page-sub">Counts, damage, and samples. The reason is kept on the log.</p></div></div>
    <form class="card form-grid" id="adjust-form" style="margin-bottom:16px">
      <label class="field"><span>Product</span><select name="product_id">${products.items.map((item) => `<option value="${item.id}">${esc(item.name)} · ${qty(item.stock)}</option>`).join("")}</select></label>
      <label class="field"><span>Quantity change</span><input name="qty_change" type="number" step="1" placeholder="-2 or 5" required /></label>
      <label class="field span-2"><span>Reason</span><input name="reason" required placeholder="Damaged in the stockroom" /></label>
      <div><button class="btn btn-primary" type="submit">Post adjustment</button></div>
    </form>
    <div class="table-wrap"><table><thead><tr><th>When</th><th>Product</th><th>Change</th><th>After</th><th>Reason</th><th>By</th></tr></thead>
      <tbody>${history.items.map((item) => `<tr><td>${esc(item.created_at)}</td><td>${esc(item.product_name)}</td><td>${item.qty_change}</td><td>${item.stock_after}</td><td>${esc(item.reason)}</td><td>${esc(item.user_name || "")}</td></tr>`).join("")}</tbody>
    </table></div>`);
  root.querySelector("#adjust-form").onsubmit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    try {
      await api("/api/stock/adjustments", { method: "POST", body: {
        product_id: Number(form.get("product_id")), qty_change: Number(form.get("qty_change")), reason: form.get("reason"),
      }});
      toast("Stock updated");
      adjustmentPage(root);
    } catch (error) { toast(error.message, "error"); }
  };
}

async function codePage(root, kind) {
  const data = await api("/api/products?page_size=200");
  const preset = sessionStorage.getItem("nexora-code");
  paint(root, `
    <div class="page-head"><div><h1 class="page-title">${kind === "qr" ? "Print QR Code" : "Print Barcode"}</h1>
      <p class="page-sub">${kind === "qr" ? "QR labels encode the SKU, name, and price." : "Code 128 labels from each product barcode."}</p></div>
      <button class="btn btn-primary" data-print><i data-lucide="printer"></i> Print labels</button></div>
    <div class="toolbar"><input data-filter placeholder="Filter products" /></div>
    <div class="code-sheet" id="code-sheet">
      ${data.items.map((item) => `<label class="code-label"><input type="checkbox" value="${item.id}" ${preset === String(item.id) ? "checked" : ""} />
        <strong>${esc(item.name)}</strong><div class="muted">${esc(item.sku)} · ${money(item.price)}</div>
        <div data-art="${item.id}"></div></label>`).join("")}
    </div>`);
  const selected = () => [...root.querySelectorAll("input:checked")].map((box) => data.items.find((item) => String(item.id) === box.value));
  function renderArt() {
    selected().forEach((item) => {
      const holder = root.querySelector(`[data-art="${item.id}"]`);
      if (!holder) return;
      holder.innerHTML = "";
      if (kind === "qr") {
        try {
          const qr = window.qrcode(0, "M");
          qr.addData(`${item.name} ${item.sku} ${money(item.price)}`);
          qr.make();
          holder.innerHTML = qr.createSvgTag(4, 0);
        } catch (error) {
          holder.textContent = item.sku;
        }
      } else {
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        holder.appendChild(svg);
        window.JsBarcode(svg, item.barcode || item.sku, { format: "CODE128", width: 1.4, height: 48, fontSize: 12, margin: 6 });
      }
    });
    root.querySelectorAll("input:not(:checked)").forEach((box) => {
      const holder = root.querySelector(`[data-art="${box.value}"]`);
      if (holder) holder.innerHTML = "";
    });
  }
  root.querySelectorAll("input").forEach((box) => box.addEventListener("change", renderArt));
  root.querySelector("[data-filter]").addEventListener("input", (event) => {
    const term = event.target.value.toLowerCase();
    root.querySelectorAll(".code-label").forEach((label) => {
      label.hidden = term && !label.textContent.toLowerCase().includes(term);
    });
  });
  root.querySelector("[data-print]").onclick = () => {
    renderArt();
    const html = `<!DOCTYPE html><html><head><title>Labels</title><style>body{font-family:sans-serif;color:#1b2559} .grid{display:flex;flex-wrap:wrap;gap:12px} .label{border:1px dashed #ccc;padding:8px;width:220px;text-align:center}</style></head><body><div class="grid">${selected().map((item) => `<div class="label"><strong>${esc(item.name)}</strong><div>${esc(item.sku)} · ${money(item.price)}</div>${root.querySelector(`[data-art="${item.id}"]`).innerHTML}</div>`).join("")}</div></body></html>`;
    printHtml(html);
  };
  if (preset) renderArt();
}
