import { api, download } from "../api.js?v=7";
import { state, storeQuery } from "../state.js?v=7";
import { esc, fieldHtml, money, mountCrud, openModal, paint, toast } from "../ui.js?v=7";

export async function renderSystem(root, kind) {
  if (kind === "users") return usersPage(root);
  if (kind === "activity") return activityPage(root);
  if (kind === "settings") return settingsPage(root);
  return reportPage(root, kind);
}

async function reportPage(root, kind) {
  const titles = { sales: "Sales Report", purchases: "Purchase Report", inventory: "Inventory Report", profit: "Profit Report" };
  const today = new Date().toISOString().slice(0, 10);
  const startDefault = `${today.slice(0, 4)}-01-01`;
  let start = startDefault;
  let end = today;
  async function draw() {
    const query = kind === "inventory" ? "" : `?start=${start}&end=${end}${storeQuery("&")}`;
    const report = await api(`/api/reports/${kind}${query}`);
    paint(root, `
      <div class="page-head"><div><h1 class="page-title">${titles[kind]}</h1><p class="page-sub">${esc(report.subtitle)}</p></div>
        <div class="head-actions">
          <button class="btn" data-csv><i data-lucide="download"></i> CSV</button>
          <button class="btn btn-primary" data-pdf><i data-lucide="file-text"></i> PDF</button>
        </div></div>
      ${kind === "inventory" ? "" : `<div class="toolbar"><input data-start type="date" value="${start}" /><input data-end type="date" value="${end}" /><button class="btn" data-apply>Apply</button></div>`}
      <section class="stat-grid">${report.summary.map((item) => `<article class="stat"><strong>${formatSummary(item)}</strong><em>${esc(item.label)}</em></article>`).join("")}</section>
      <div class="table-wrap" style="margin-top:16px"><table><thead><tr>${report.columns.map((column) => `<th>${esc(column.label)}</th>`).join("")}</tr></thead>
        <tbody>${report.rows.slice(0, 80).map((row) => `<tr>${report.columns.map((column) => `<td>${formatCell(row[column.key], column.key)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
      ${report.rows.length > 80 ? `<p class="muted">Showing 80 of ${report.rows.length}. Export the full file.</p>` : ""}`);
    root.querySelector("[data-apply]")?.addEventListener("click", () => {
      start = root.querySelector("[data-start]").value;
      end = root.querySelector("[data-end]").value;
      draw().catch((error) => toast(error.message, "error"));
    });
    const file = `${kind}-report`;
    root.querySelector("[data-csv]").onclick = () => download(`/api/reports/${kind}/export?format=csv&start=${start}&end=${end}${storeQuery("&")}`, `${file}.csv`).catch((error) => toast(error.message, "error"));
    root.querySelector("[data-pdf]").onclick = () => download(`/api/reports/${kind}/export?format=pdf&start=${start}&end=${end}${storeQuery("&")}`, `${file}.pdf`).catch((error) => toast(error.message, "error"));
  }
  await draw();
}

const MONEY_KEYS = new Set(["subtotal", "discount_amount", "tax_amount", "total", "cost", "price", "stock_value", "net_sales", "cogs", "gross_profit", "amount"]);

function formatSummary(item) {
  if (typeof item.value === "number" && /sales|profit|cost|value|expense|purchase/i.test(item.label)) return money(item.value);
  return esc(item.value);
}

function formatCell(value, key) {
  if (typeof value === "number" && MONEY_KEYS.has(key)) return money(value);
  return esc(value ?? "");
}

function usersPage(root) {
  return mountCrud(root, {
    title: "Users",
    subtitle: "Admins, managers, and cashiers.",
    endpoint: "/api/users",
    addLabel: "Add user",
    pageSize: 20,
    columns: [
      { key: "name", label: "Name" },
      { key: "email", label: "Email" },
      { key: "role", label: "Role" },
      { key: "active", label: "Status", render: (row) => row.active ? "Active" : "Inactive" },
    ],
    fields: [
      { name: "name", label: "Name", required: true },
      { name: "email", label: "Email", required: true },
      { name: "phone", label: "Phone" },
      { name: "role", label: "Role", type: "select", options: ["cashier", "manager", "admin"].map((role) => ({ value: role, label: role })) },
      { name: "password", label: "New password", type: "password", omitEmpty: true, placeholder: "Leave blank to keep the current password", hint: "Admins can set a new password here if someone can't use the reset email. 8+ characters with a letter and a number." },
      { name: "active", label: "Active", type: "select", options: [{ value: "true", label: "Active" }, { value: "false", label: "Inactive" }] },
    ],
  });
}

async function activityPage(root) {
  let page = 1;
  let query = "";
  async function draw() {
    const data = await api(`/api/activity?page=${page}&page_size=20&q=${encodeURIComponent(query)}`);
    paint(root, `
      <div class="page-head"><div><h1 class="page-title">Activity Log</h1><p class="page-sub">Sign-ins, sales, stock changes, and settings.</p></div></div>
      <div class="toolbar"><input data-q value="${esc(query)}" placeholder="Search the log" /></div>
      <div class="table-wrap"><table><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Detail</th></tr></thead>
        <tbody>${data.items.map((item) => `<tr><td>${esc(item.created_at)}</td><td>${esc(item.user_name || "System")}</td><td>${esc(item.action)}</td><td>${esc(item.details)}</td></tr>`).join("")}</tbody></table></div>
      <div class="pager"><span>${data.total} events</span><span><button class="btn btn-sm" data-prev ${page<=1?"disabled":""}>Prev</button><button class="btn btn-sm" data-next ${page*data.page_size>=data.total?"disabled":""}>Next</button></span></div>`);
    root.querySelector("[data-q]").onchange = (event) => { query = event.target.value; page = 1; draw(); };
    root.querySelector("[data-prev]").onclick = () => { page -= 1; draw(); };
    root.querySelector("[data-next]").onclick = () => { page += 1; draw(); };
  }
  await draw();
}

async function settingsPage(root) {
  const settings = await api("/api/settings");
  const fields = [
    ["company_name", "Store name"],
    ["legal_name", "Legal name"],
    ["email", "Email"],
    ["phone", "Phone"],
    ["currency", "Currency code"],
    ["currency_symbol", "Currency symbol"],
    ["tax_rate", "Default tax %"],
    ["address", "Address"],
    ["receipt_footer", "Receipt footer"],
  ];
  paint(root, `
    <div class="page-head"><div><h1 class="page-title">Settings</h1><p class="page-sub">What prints on the receipt, and the tax the register starts with.</p></div></div>
    <form class="card form-grid" id="settings-form">
      ${fields.map(([name, label]) => fieldHtml({ name, label, wide: ["address", "receipt_footer"].includes(name), type: name === "tax_rate" ? "number" : "text" }, settings[name] ?? "")).join("")}
      <div><button class="btn btn-primary" type="submit">Save settings</button></div>
    </form>`);
  root.querySelector("#settings-form").onsubmit = async (event) => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.target).entries());
    body.tax_rate = Number(body.tax_rate || 0);
    try {
      const saved = await api("/api/settings", { method: "PUT", body });
      state.settings = saved;
      toast("Settings saved");
    } catch (error) { toast(error.message, "error"); }
  };
}
