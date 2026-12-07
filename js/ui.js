import { api } from "./api.js?v=4";
import { state } from "./state.js?v=4";

export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[char]));
}

export function paint(root, html) {
  root.innerHTML = html;
  if (window.lucide) window.lucide.createIcons({ icons: window.lucide.icons });
}

// Indian rupees by default, grouped the Indian way: 1,08,659.75
export function money(value) {
  const symbol = state.settings.currency_symbol || "₹";
  const number = Number(value || 0);
  const sign = number < 0 ? "-" : "";
  return sign + symbol + Math.abs(number).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// Short labels for chart axes and cards: 1.5K, 2.3L (lakh), 1.2Cr (crore)
export function compact(value) {
  const number = Number(value || 0);
  const symbol = state.settings.currency_symbol || "₹";
  const abs = Math.abs(number);
  const sign = number < 0 ? "-" : "";
  const fmt = (n, digits) => String(Number(n.toFixed(digits)));
  if (abs >= 10000000) return sign + symbol + fmt(abs / 10000000, 2) + "Cr";
  if (abs >= 100000) return sign + symbol + fmt(abs / 100000, 2) + "L";
  if (abs >= 1000) return sign + symbol + fmt(abs / 1000, abs >= 10000 ? 1 : 2) + "K";
  return money(number);
}

export function qty(value) {
  const number = Number(value || 0);
  return Number.isInteger(number) ? String(number) : number.toFixed(2);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatWhen(value) {
  if (!value) return { date: "", time: "", iso: "" };
  const [iso, clock = ""] = String(value).split(" ");
  const [year, month, day] = iso.split("-");
  let time = "";
  if (clock) {
    let hour = Number(clock.slice(0, 2));
    const suffix = hour < 12 ? "AM" : "PM";
    hour = hour % 12 || 12;
    time = `${hour}:${clock.slice(3, 5)} ${suffix}`;
  }
  return { date: `${day} ${MONTHS[Number(month) - 1]} ${year}`, time, iso };
}

export function shortWhen(value) {
  const parts = formatWhen(value);
  const today = new Date().toISOString().slice(0, 10);
  if (parts.iso === today) return `Today · ${parts.time}`;
  return `${parts.date}${parts.time ? " · " + parts.time : ""}`;
}

export function badge(status) {
  const map = {
    paid: ["Paid", "ok"], due: ["Due", "danger"], partial: ["Partial", "warn"], received: ["Received", "ok"],
    in_stock: ["In stock", "ok"], low: ["Low stock", "warn"], out: ["Out of stock", "danger"],
    expired: ["Expired", "danger"], active: ["Active", "ok"], inactive: ["Inactive", "muted"],
  };
  const [label, kind] = map[status] || [status || "—", "muted"];
  return `<span class="badge badge-${kind}">${esc(label)}</span>`;
}

export function pill(change) {
  if (change === null || change === undefined || Number.isNaN(Number(change))) return "";
  const up = Number(change) >= 0;
  return `<span class="pill ${up ? "up" : "down"}">${up ? "↑" : "↓"} ${Math.abs(Math.round(change))}%</span>`;
}

export function thumb(name, category) {
  const colors = {
    Electronics: ["#fff1e4", "#e8892b"],
    "Home & Kitchen": ["#e7f8ef", "#128a58"],
    Grocery: ["#eef3ff", "#3156c9"],
    "Personal Care": ["#f4edff", "#7c3aed"],
    Office: ["#f3f5f9", "#5c6b8a"],
  };
  const [bg, fg] = colors[category] || ["#f4f6fb", "#1b2559"];
  const letter = String(name || "?").trim().charAt(0).toUpperCase();
  return `<span class="thumb" style="background:${bg};color:${fg}">${esc(letter)}</span>`;
}

export function toast(message, type = "ok") {
  let wrap = document.querySelector(".toast-wrap");
  if (!wrap) {
    wrap = document.createElement("div");
    wrap.className = "toast-wrap";
    document.body.appendChild(wrap);
  }
  const node = document.createElement("div");
  node.className = `toast ${type === "error" ? "error" : ""}`;
  node.textContent = message;
  wrap.appendChild(node);
  setTimeout(() => node.remove(), 3200);
}

export function openModal({ title, body, wide = false, footer = "" }) {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal ${wide ? "modal-wide" : ""}" role="dialog" aria-modal="true">
      <div class="modal-head"><h3>${title}</h3><button class="icon-btn" data-close aria-label="Close"><i data-lucide="x"></i></button></div>
      <div class="modal-body">${body}</div>
      ${footer ? `<div class="modal-foot">${footer}</div>` : ""}
    </div>`;
  document.body.appendChild(overlay);
  if (window.lucide) window.lucide.createIcons({ icons: window.lucide.icons });
  const onKey = (event) => { if (event.key === "Escape") close(); };
  function close() {
    document.removeEventListener("keydown", onKey);
    overlay.remove();
  }
  document.addEventListener("keydown", onKey);
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay || event.target.closest("[data-close]")) close();
  });
  const first = overlay.querySelector(".modal-body input, .modal-body select, .modal-body textarea");
  if (first) queueMicrotask(() => first.focus());
  return { overlay, close, body: overlay.querySelector(".modal-body"), foot: overlay.querySelector(".modal-foot") };
}

export function confirmBox(message) {
  return new Promise((resolve) => {
    const modal = openModal({
      title: "Please confirm",
      body: `<p>${esc(message)}</p><div class="modal-foot" style="padding:12px 0 0"><button class="btn" data-no>Cancel</button><button class="btn btn-danger" data-yes>Confirm</button></div>`,
    });
    modal.body.querySelector("[data-no]").onclick = () => { modal.close(); resolve(false); };
    modal.body.querySelector("[data-yes]").onclick = () => { modal.close(); resolve(true); };
  });
}

const loadedScripts = new Set();

export function loadScript(src) {
  if (loadedScripts.has(src) || document.querySelector(`script[src="${src}"]`)) {
    loadedScripts.add(src);
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => { loadedScripts.add(src); resolve(); };
    script.onerror = () => reject(new Error(`Could not load ${src}`));
    document.head.appendChild(script);
  });
}

export function fieldHtml(field, value = "") {
  const required = field.required ? "required" : "";
  const extra = [
    field.step != null ? `step="${esc(field.step)}"` : "",
    field.min != null ? `min="${esc(field.min)}"` : "",
    field.max != null ? `max="${esc(field.max)}"` : "",
    field.placeholder ? `placeholder="${esc(field.placeholder)}"` : "",
    field.inputmode ? `inputmode="${esc(field.inputmode)}"` : "",
    field.disabled ? "disabled" : "",
    field.title ? `title="${esc(field.title)}"` : "",
    field.autocomplete ? `autocomplete="${esc(field.autocomplete)}"` : "",
  ].filter(Boolean).join(" ");
  const hint = field.hint ? `<em class="field-hint">${esc(field.hint)}</em>` : "";
  if (field.type === "select") {
    const options = (field.options || []).map((option) => {
      const selected = String(option.value) === String(value) ? "selected" : "";
      return `<option value="${esc(option.value)}" ${selected}>${esc(option.label)}</option>`;
    }).join("");
    return `<label class="field ${field.wide ? "span-2" : ""}"><span>${esc(field.label)}</span><select name="${esc(field.name)}" ${required} ${extra}>${options}</select>${hint}</label>`;
  }
  if (field.type === "textarea") {
    return `<label class="field span-2"><span>${esc(field.label)}</span><textarea name="${esc(field.name)}" ${required} ${extra}>${esc(value)}</textarea>${hint}</label>`;
  }
  const type = field.type || "text";
  return `<label class="field ${field.wide ? "span-2" : ""}"><span>${esc(field.label)}</span><input name="${esc(field.name)}" type="${type}" value="${esc(value)}" ${required} ${extra} />${hint}</label>`;
}

export function bindFormValidation(form) {
  form.addEventListener("invalid", (event) => {
    event.target.scrollIntoView({ block: "center", behavior: "smooth" });
  }, true);
}

export async function mountCrud(root, config) {
  let page = 1;
  let query = "";
  const canWrite = config.canWrite ? config.canWrite() : true;

  async function draw() {
    paint(root, `<div class="empty">Loading…</div>`);
    try {
      const data = await api(`${config.endpoint}?page=${page}&page_size=${config.pageSize || 12}&q=${encodeURIComponent(query)}`);
      const rows = data.items || [];
      paint(root, `
        <div class="page-head">
          <div><h1 class="page-title">${esc(config.title)}</h1><p class="page-sub">${esc(config.subtitle || "")}</p></div>
          ${canWrite ? `<button class="btn btn-primary" data-add><i data-lucide="plus"></i> ${esc(config.addLabel || "Add")}</button>` : ""}
        </div>
        <div class="toolbar"><input data-q value="${esc(query)}" placeholder="${esc(config.searchPlaceholder || "Search")}" /></div>
        <div class="table-wrap"><table>
          <thead><tr>${config.columns.map((column) => `<th>${esc(column.label)}</th>`).join("")}${canWrite ? "<th></th>" : ""}</tr></thead>
          <tbody>
            ${rows.length ? rows.map((row) => `<tr>
              ${config.columns.map((column) => `<td>${column.render ? column.render(row) : esc(row[column.key] ?? "")}</td>`).join("")}
              ${canWrite ? `<td><button class="btn btn-sm" data-edit="${row.id}">Edit</button> <button class="btn btn-sm btn-danger" data-del="${row.id}">Delete</button></td>` : ""}
            </tr>`).join("") : `<tr><td colspan="${config.columns.length + 1}"><div class="empty">${esc(config.empty || "Nothing here yet.")}</div></td></tr>`}
          </tbody>
        </table></div>
        <div class="pager"><span>${data.total || 0} records</span><span>
          <button class="btn btn-sm" data-prev ${page <= 1 ? "disabled" : ""}>Prev</button>
          <button class="btn btn-sm" data-next ${page * (data.page_size || 12) >= (data.total || 0) ? "disabled" : ""}>Next</button>
        </span></div>`);
      root.querySelector("[data-q]")?.addEventListener("change", (event) => { query = event.target.value; page = 1; draw(); });
      root.querySelector("[data-prev]")?.addEventListener("click", () => { page -= 1; draw(); });
      root.querySelector("[data-next]")?.addEventListener("click", () => { page += 1; draw(); });
      root.querySelector("[data-add]")?.addEventListener("click", () => formModal());
      root.querySelectorAll("[data-edit]").forEach((button) => button.addEventListener("click", () => {
        formModal(rows.find((row) => String(row.id) === button.dataset.edit));
      }));
      root.querySelectorAll("[data-del]").forEach((button) => button.addEventListener("click", async () => {
        if (!(await confirmBox(config.deleteMessage || "Delete this record?"))) return;
        try {
          await api(`${config.endpoint}/${button.dataset.del}`, { method: "DELETE" });
          toast("Removed");
          draw();
        } catch (error) { toast(error.message, "error"); }
      }));
    } catch (error) {
      paint(root, `<div class="card empty">${esc(error.message)}</div>`);
    }
  }

  function formModal(row) {
    const modal = openModal({
      title: row ? `Edit ${config.title}` : config.addLabel || `New ${config.title}`,
      body: `<form id="crud-form" class="form-grid">${config.fields.map((field) => {
        let current = row ? row[field.name] ?? "" : field.default ?? "";
        if (field.name === "active") current = row ? (row.active ? "true" : "false") : "true";
        return fieldHtml(field, current);
      }).join("")}</form>`,
      footer: `<button class="btn" type="button" data-close>Cancel</button><button class="btn btn-primary" type="submit" form="crud-form">Save</button>`,
    });
    const crudForm = modal.body.querySelector("form");
    bindFormValidation(crudForm);
    crudForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = new FormData(event.target);
      const body = {};
      for (const field of config.fields) {
        let value = form.get(field.name);
        if (field.type === "number") value = value === "" ? null : Number(value);
        if (value === "true") value = true;
        if (value === "false") value = false;
        if (value === "") value = field.optional ? null : "";
        if (!(field.omitEmpty && (value === "" || value === null))) body[field.name] = value;
      }
      try {
        await api(row ? `${config.endpoint}/${row.id}` : config.endpoint, { method: row ? "PUT" : "POST", body });
        toast("Saved");
        modal.close();
        draw();
      } catch (error) { toast(error.message, "error"); }
    });
  }
  await draw();
}

export function invoiceDocument(sale) {
  const settings = sale.settings || state.settings;
  const rows = (sale.items || []).map((item) => `
    <tr><td>${esc(item.product_name)}</td><td>${esc(item.sku || "")}</td><td>${qty(item.qty)}</td><td>${money(item.price)}</td><td>${money(item.total)}</td></tr>`).join("");
  return `<!DOCTYPE html><html><head><title>${esc(sale.reference)}</title>
    <style>
      body { font-family: Nunito, Segoe UI, sans-serif; color: #1b2559; margin: 32px; }
      h1 { margin: 0; } .muted { color: #66708a; }
      table { width: 100%; border-collapse: collapse; margin-top: 18px; }
      th, td { border-bottom: 1px solid #e8edf5; text-align: left; padding: 8px 4px; }
      .totals { margin-left: auto; width: 240px; }
      .bar { height: 6px; background: #ff9f43; border-radius: 99px; margin: 12px 0 20px; }
    </style></head><body>
    <div class="bar"></div>
    <h1>${esc(settings.company_name || "Nexora")}</h1>
    <p class="muted">${esc(settings.address || "")}<br>${esc(settings.phone || "")}</p>
    <h2>Receipt ${esc(sale.reference)}</h2>
    <p>${esc(sale.sold_at)} · ${esc(sale.store_name || "")}<br>
    Customer: ${esc(sale.customer_name || "Walk-in")}<br>Cashier: ${esc(sale.cashier_name || "")}</p>
    <table><thead><tr><th>Item</th><th>SKU</th><th>Qty</th><th>Price</th><th>Total</th></tr></thead><tbody>${rows}</tbody></table>
    <table class="totals">
      <tr><td>Subtotal</td><td>${money(sale.subtotal)}</td></tr>
      <tr><td>Discount</td><td>${money(sale.discount_amount)}</td></tr>
      <tr><td>Tax</td><td>${money(sale.tax_amount)}</td></tr>
      <tr><td><strong>Total</strong></td><td><strong>${money(sale.total)}</strong></td></tr>
      <tr><td>Paid (${esc(sale.payment_method)})</td><td>${money(sale.amount_paid)}</td></tr>
    </table>
    <p>${esc(settings.receipt_footer || "Thank you for shopping with us.")}</p>
    </body></html>`;
}

export function printHtml(html) {
  const popup = window.open("", "nexora-print", "noopener,width=840,height=900");
  if (!popup) { toast("Allow pop-ups to print", "error"); return; }
  popup.document.write(html);
  popup.document.close();
  popup.focus();
  setTimeout(() => popup.print(), 300);
}

const charts = [];
export function trackChart(chart) { charts.push(chart); }
export function clearCharts() {
  while (charts.length) charts.pop().destroy();
}
