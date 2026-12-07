import { api, clearToken, getToken } from "./api.js?v=5";
import { applyTheme, setStore, state } from "./state.js?v=5";
import { badge, clearCharts, esc, paint, toast } from "./ui.js?v=5";
import { renderDashboard } from "./views/dashboard.js?v=5";
import { renderCatalog } from "./views/catalog.js?v=5";
import { renderTrade } from "./views/trade.js?v=5";
import { renderSystem } from "./views/system.js?v=5";

const ALL = ["admin", "manager", "cashier"];
const MANAGERS = ["admin", "manager"];
const ADMIN = ["admin"];

const NAV = [
  { section: "Main", items: [
    { href: "/dashboard", label: "Dashboard", icon: "layout-dashboard", roles: ALL },
    { href: "/users", label: "Users", icon: "shield", roles: ADMIN },
  ]},
  { section: "Inventory", items: [
    { href: "/products", label: "Products", icon: "package", roles: ALL },
    { href: "/products/new", label: "Create Product", icon: "plus-square", roles: MANAGERS },
    { href: "/expired", label: "Expired Products", icon: "calendar-x", roles: MANAGERS },
    { href: "/low-stock", label: "Low Stocks", icon: "alert-triangle", roles: ALL },
    { href: "/categories", label: "Categories", icon: "folder-tree", roles: MANAGERS },
    { href: "/brands", label: "Brands", icon: "bookmark", roles: MANAGERS },
    { href: "/units", label: "Units", icon: "ruler", roles: MANAGERS },
    { href: "/barcodes", label: "Print Barcode", icon: "barcode", roles: ALL },
    { href: "/qr", label: "Print QR Code", icon: "qr-code", roles: ALL },
  ]},
  { section: "Stock", items: [
    { href: "/stock", label: "Manage Stock", icon: "layers", roles: MANAGERS },
    { href: "/adjustments", label: "Stock Adjustment", icon: "sliders-horizontal", roles: MANAGERS },
  ]},
  { section: "Sales", items: [
    { href: "/pos", label: "POS", icon: "monitor-smartphone", roles: ALL },
    { href: "/sales", label: "Sales", icon: "receipt", roles: ALL },
    { href: "/sale-returns", label: "Sales Returns", icon: "undo-2", roles: ALL },
  ]},
  { section: "Purchases", items: [
    { href: "/purchases", label: "Purchases", icon: "shopping-cart", roles: MANAGERS },
    { href: "/purchase-returns", label: "Purchase Returns", icon: "rotate-ccw", roles: MANAGERS },
    { href: "/suppliers", label: "Suppliers", icon: "truck", roles: MANAGERS },
  ]},
  { section: "People", items: [{ href: "/customers", label: "Customers", icon: "users", roles: ALL }] },
  { section: "Finance", items: [{ href: "/expenses", label: "Expenses", icon: "wallet", roles: MANAGERS }] },
  { section: "Insights", items: [
    { href: "/reports/sales", label: "Sales Report", icon: "bar-chart-3", roles: MANAGERS },
    { href: "/reports/purchases", label: "Purchase Report", icon: "line-chart", roles: MANAGERS },
    { href: "/reports/inventory", label: "Inventory Report", icon: "clipboard-list", roles: MANAGERS },
    { href: "/reports/profit", label: "Profit Report", icon: "trending-up", roles: MANAGERS },
  ]},
  { section: "System", items: [
    { href: "/activity", label: "Activity Log", icon: "scroll-text", roles: MANAGERS },
    { href: "/settings", label: "Settings", icon: "settings", roles: ADMIN },
  ]},
];

const ROUTES = {
  "/dashboard": { roles: ALL, render: renderDashboard },
  "/users": { roles: ADMIN, render: (root) => renderSystem(root, "users") },
  "/products": { roles: ALL, render: (root) => renderCatalog(root, "products") },
  "/products/new": { roles: MANAGERS, render: (root, ctx) => renderCatalog(root, "products", { create: true, ...ctx }) },
  "/expired": { roles: MANAGERS, render: (root) => renderCatalog(root, "expired") },
  "/low-stock": { roles: ALL, render: (root) => renderCatalog(root, "low") },
  "/categories": { roles: MANAGERS, render: (root) => renderCatalog(root, "categories") },
  "/brands": { roles: MANAGERS, render: (root) => renderCatalog(root, "brands") },
  "/units": { roles: MANAGERS, render: (root) => renderCatalog(root, "units") },
  "/barcodes": { roles: ALL, render: (root) => renderCatalog(root, "barcodes") },
  "/qr": { roles: ALL, render: (root) => renderCatalog(root, "qr") },
  "/stock": { roles: MANAGERS, render: (root) => renderCatalog(root, "stock") },
  "/adjustments": { roles: MANAGERS, render: (root) => renderCatalog(root, "adjustments") },
  "/pos": { roles: ALL, render: (root) => renderTrade(root, "pos") },
  "/sales": { roles: ALL, render: (root) => renderTrade(root, "sales") },
  "/sale-returns": { roles: ALL, render: (root) => renderTrade(root, "sale-returns") },
  "/purchases": { roles: MANAGERS, render: (root) => renderTrade(root, "purchases") },
  "/purchase-returns": { roles: MANAGERS, render: (root) => renderTrade(root, "purchase-returns") },
  "/suppliers": { roles: MANAGERS, render: (root) => renderTrade(root, "suppliers") },
  "/customers": { roles: ALL, render: (root) => renderTrade(root, "customers") },
  "/expenses": { roles: MANAGERS, render: (root) => renderTrade(root, "expenses") },
  "/reports/sales": { roles: MANAGERS, render: (root) => renderSystem(root, "sales") },
  "/reports/purchases": { roles: MANAGERS, render: (root) => renderSystem(root, "purchases") },
  "/reports/inventory": { roles: MANAGERS, render: (root) => renderSystem(root, "inventory") },
  "/reports/profit": { roles: MANAGERS, render: (root) => renderSystem(root, "profit") },
  "/activity": { roles: MANAGERS, render: (root) => renderSystem(root, "activity") },
  "/settings": { roles: ADMIN, render: (root) => renderSystem(root, "settings") },
};

const app = document.querySelector("#app");
applyTheme();

if (!getToken()) location.replace("login.html");

let searchTimer;
let alerts = { low: 0, expired: 0 };

function pathOf() {
  const hash = location.hash.replace(/^#/, "") || "/dashboard";
  const path = hash.split("?")[0];
  return path.startsWith("/") ? path : `/${path}`;
}

function allowed(roles) {
  return roles.includes(state.user?.role);
}

function shell() {
  const storeName = state.storeId === "all"
    ? "All stores"
    : (state.stores.find((store) => String(store.id) === String(state.storeId))?.name || "Freshmart");
  const alertCount = (alerts.low || 0) + (alerts.expired || 0);
  const initials = (state.user?.name || "N").split(" ").map((part) => part[0]).slice(0, 2).join("").toUpperCase();
  paint(app, `
    <div class="topbar">
      <button class="icon-btn menu-btn" data-menu aria-label="Menu"><i data-lucide="menu"></i></button>
      <a class="brand" href="#/dashboard"><span class="mark">N</span><span class="word">Nexora</span><span class="pos-badge">POS</span></a>
      <div class="search" id="search-box">
        <i data-lucide="search" class="search-icon"></i>
        <input id="global-search" placeholder="Search products, customers, sales" />
        <kbd>Ctrl K</kbd>
        <div class="search-results" id="search-results" hidden></div>
      </div>
      <div class="top-actions">
        <div class="menu">
          <button class="store-btn" data-toggle="store"><i data-lucide="store"></i><span class="hide-lg">${esc(storeName)}</span><i data-lucide="chevron-down"></i></button>
          <div class="dropdown" data-menu-panel="store" hidden>
            <button data-store="all">All stores</button>
            ${state.stores.map((store) => `<button data-store="${store.id}">${esc(store.name)}</button>`).join("")}
          </div>
        </div>
        <div class="menu">
          <button class="add-btn" data-toggle="add"><i data-lucide="plus"></i><span class="hide-lg">Add New</span></button>
          <div class="dropdown" data-menu-panel="add" hidden>
            ${allowed(MANAGERS) ? `<a href="#/products/new">Product</a><a href="#/purchases">Purchase</a><a href="#/suppliers">Supplier</a><a href="#/expenses">Expense</a>` : ""}
            <a href="#/customers">Customer</a>
            <a href="#/pos">POS sale</a>
          </div>
        </div>
        <a class="pos-btn" href="#/pos"><i data-lucide="monitor-smartphone"></i> POS</a>
        <button class="icon-btn" data-theme aria-label="Toggle color theme"><i data-lucide="${state.theme === "dark" ? "sun" : "moon"}"></i></button>
        <div class="menu">
          <button class="icon-btn" data-toggle="bell" aria-label="Notifications">${alertCount ? `<span class="badge-dot">${alertCount}</span>` : ""}<i data-lucide="bell"></i></button>
          <div class="dropdown" data-menu-panel="bell" hidden>
            <div class="muted">${alertCount ? "Needs a look" : "You're caught up"}</div>
            <a href="#/low-stock">${alerts.low || 0} low-stock products</a>
            <a href="#/expired">${alerts.expired || 0} expired products</a>
          </div>
        </div>
        <div class="menu">
          <button class="avatar" data-toggle="user">${esc(initials)}</button>
          <div class="dropdown" data-menu-panel="user" hidden>
            <div class="muted">${esc(state.user?.name || "")}<br>${esc(state.user?.role || "")}</div>
            ${allowed(ADMIN) ? `<a href="#/settings">Settings</a>` : ""}
            <button data-logout><i data-lucide="log-out"></i> Log out</button>
          </div>
        </div>
      </div>
    </div>
    <div class="scrim" data-scrim></div>
    <aside class="sidebar" id="sidebar">
      ${NAV.map((group) => {
        const items = group.items.filter((item) => allowed(item.roles));
        if (!items.length) return "";
        return `<div class="nav-label">${group.section}</div>${items.map((item) => `<a class="nav-item" href="#${item.href}"><i data-lucide="${item.icon}"></i><span>${item.label}</span></a>`).join("")}`;
      }).join("")}
    </aside>
    <main class="content" id="view"></main>`);
  bindShell();
}

function refreshThemeIcon() {
  const button = document.querySelector("button[data-theme]");
  if (!button) return;
  button.innerHTML = `<i data-lucide="${state.theme === "dark" ? "sun" : "moon"}"></i>`;
  if (window.lucide) window.lucide.createIcons({ icons: window.lucide.icons });
}

let routeRun = 0;

function bindShell() {
  document.querySelectorAll(".nav-item").forEach((link) => {
    if (link.getAttribute("href") === `#${pathOf()}`) link.classList.add("active");
  });
  document.querySelector("[data-menu]")?.addEventListener("click", () => {
    document.querySelector("#sidebar").classList.toggle("open");
    document.querySelector("[data-scrim]").classList.toggle("show");
  });
  document.querySelector("[data-scrim]")?.addEventListener("click", () => {
    document.querySelector("#sidebar").classList.remove("open");
    document.querySelector("[data-scrim]").classList.remove("show");
  });
  document.querySelectorAll("[data-store]").forEach((button) => button.addEventListener("click", () => {
    setStore(button.dataset.store);
    renderRoute();
  }));
  // button[...] only: <html data-theme="..."> also matches [data-theme], and binding the
  // toggle there made every click on the page re-render the route (and stack listeners).
  document.querySelector("button[data-theme]")?.addEventListener("click", () => {
    state.theme = state.theme === "dark" ? "light" : "dark";
    localStorage.setItem("nexora_theme", state.theme);
    applyTheme();
    refreshThemeIcon();
  });
  document.querySelector("[data-logout]")?.addEventListener("click", async () => {
    try { await api("/api/auth/logout", { method: "POST" }); } catch { /* session is client-side */ }
    clearToken();
    location.href = "login.html";
  });
  const input = document.querySelector("#global-search");
  input?.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => runSearch(input.value), 250);
  });
}

document.addEventListener("click", (event) => {
  const toggle = event.target.closest?.("[data-toggle]");
  if (toggle) {
    const name = toggle.dataset.toggle;
    document.querySelectorAll("[data-menu-panel]").forEach((panel) => {
      panel.hidden = panel.dataset.menuPanel === name ? !panel.hidden : true;
    });
    return;
  }
  if (!event.target.closest?.(".dropdown") && !event.target.closest?.(".search")) closeMenus();
});
document.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    document.querySelector("#global-search")?.focus();
  }
});

function closeMenus() {
  document.querySelectorAll("[data-menu-panel]").forEach((panel) => { panel.hidden = true; });
  const results = document.querySelector("#search-results");
  if (results) results.hidden = true;
}

async function runSearch(value) {
  const box = document.querySelector("#search-results");
  if (!box) return;
  if (!value.trim()) { box.hidden = true; return; }
  try {
    const data = await api(`/api/search?q=${encodeURIComponent(value.trim())}`);
    const href = { product: "/products", customer: "/customers", supplier: "/suppliers", sale: "/sales" };
    box.innerHTML = data.results.length ? data.results.map((item) => `
      <button data-go="${href[item.type] || "/dashboard"}"><span>${esc(item.title)}</span><small>${esc(item.type)} · ${esc(item.subtitle || "")}</small></button>`).join("") : `<div class="muted" style="padding:10px">No matches</div>`;
    box.hidden = false;
    box.querySelectorAll("[data-go]").forEach((button) => button.addEventListener("click", () => {
      location.hash = button.dataset.go;
      box.hidden = true;
    }));
  } catch (error) {
    toast(error.message, "error");
  }
}

async function renderRoute() {
  if (!state.user) return;
  clearCharts();
  shell();
  const path = pathOf();
  const route = ROUTES[path];
  const view = document.querySelector("#view");
  if (!route) {
    paint(view, `<div class="card forbidden"><h2>That page isn't on the desk</h2><p>Try the dashboard.</p><a class="btn btn-primary" href="#/dashboard">Back to dashboard</a></div>`);
    return;
  }
  if (!allowed(route.roles)) {
    paint(view, `<div class="card forbidden"><h2>This desk is for another role</h2><p>Your ${esc(state.user.role)} account can't open this page.</p></div>`);
    return;
  }
  document.querySelectorAll(".nav-item").forEach((link) => {
    link.classList.toggle("active", link.getAttribute("href") === `#${path}`);
  });
  paint(view, `<div class="skel-page" aria-busy="true">
    <div class="skeleton" style="height:32px;width:42%;margin-bottom:16px"></div>
    <div class="skeleton" style="height:120px;margin-bottom:14px"></div>
    <div class="skeleton" style="height:220px"></div>
  </div>`);
  const run = ++routeRun;
  await route.render(view, { isCurrent: () => run === routeRun });
}


async function boot() {
  try {
    const data = await api("/api/bootstrap");
    state.user = data.user;
    state.settings = data.settings;
    state.stores = data.stores;
    alerts = data.alerts || alerts;
    if (state.storeId !== "all" && !state.stores.some((store) => String(store.id) === String(state.storeId))) {
      state.storeId = String(state.stores[0]?.id || "1");
    }
    if (!location.hash) location.hash = "/dashboard";
    await renderRoute();
    window.addEventListener("hashchange", renderRoute);
  } catch (error) {
    paint(app, `<div class="boot"><div class="boot-card">${esc(error.message)}</div></div>`);
  }
}

boot();
