import { api } from "../api.js?v=5";
import { state, storeQuery } from "../state.js?v=5";
import { badge, clearCharts, compact, esc, loadScript, money, paint, pill, shortWhen, thumb, trackChart } from "../ui.js?v=5";

let range = "1y";

export async function renderDashboard(root) {
  clearCharts();
  paint(root, `<div class="empty">Loading the floor…</div>`);
  try {
    const data = await api(`/api/dashboard?range=${range}${storeQuery("&")}`);
    const first = (state.user?.name || "there").split(" ")[0];
    const alert = data.alert;
    const hidden = sessionStorage.getItem("nexora-alert-hide") === String(alert?.id || "");
    paint(root, `
      <div class="page-head">
        <div>
          <h1>Welcome, ${esc(first)}</h1>
          <p class="page-sub">You have <strong>${data.orders_today}</strong> order${data.orders_today === 1 ? "" : "s"} today</p>
        </div>
        <div class="date-pill"><i data-lucide="calendar"></i> ${esc(data.range.label)}</div>
      </div>
      ${alert && !hidden ? `<div class="alert-banner"><i data-lucide="alert-triangle"></i>
        <span>Your product <strong>${esc(alert.name)}</strong> is running low, already below ${esc(alert.min_stock)} pcs.</span>
        <a href="#/stock">Add stock</a><button data-dismiss aria-label="Dismiss"><i data-lucide="x"></i></button></div>` : ""}
      <section class="kpi-grid">
        ${kpi("Total Sales", "badge-dollar-sign", "kpi-orange", data.kpis.sales)}
        ${kpi("Total Sales Return", "undo-2", "kpi-navy", data.kpis.sales_return)}
        ${kpi("Total Purchase", "shopping-bag", "kpi-green", data.kpis.purchase)}
        ${kpi("Total Purchase Return", "rotate-ccw", "kpi-blue", data.kpis.purchase_return)}
      </section>
      <section class="stat-grid">
        ${stat("Profit", data.stats.profit, "trending-up", "tone-green", "#/reports/profit", data.range.comparison)}
        ${stat("Invoice Due", data.stats.invoice_due, "file-warning", "tone-red", "#/sales", data.range.comparison)}
        ${stat("Total Expenses", data.stats.expenses, "wallet", "tone-orange", "#/expenses", data.range.comparison)}
        ${stat("Total Payment Returns", data.stats.payment_returns, "banknote", "tone-blue", "#/sale-returns", data.range.comparison)}
      </section>
      <section class="dash-mid">
        <article class="card">
          <div class="card-head">
            <h2><i data-lucide="shopping-cart"></i> Sales & Purchase</h2>
            <div class="range-switch">
              ${["1d", "1w", "1m", "3m", "6m", "1y"].map((key) => `<button data-range="${key}" class="${key === range ? "active" : ""}">${key.toUpperCase()}</button>`).join("")}
            </div>
          </div>
          <div class="chart-legend">
            <div class="legend-card"><span><i class="dot dot-peach"></i> Total Purchase</span><strong>${compact(sum(data.chart.purchase))}</strong></div>
            <div class="legend-card"><span><i class="dot dot-orange"></i> Total Sales</span><strong>${compact(sum(data.chart.sales))}</strong></div>
          </div>
          <div class="chart-box"><canvas id="sales-chart"></canvas></div>
        </article>
        <div class="side-stack">
          <article class="card">
            <div class="card-head"><h2><i data-lucide="info"></i> Overall Information</h2></div>
            <div class="overall">
              <div><i data-lucide="truck"></i><strong>${data.overall.suppliers}</strong><span>Suppliers</span></div>
              <div><i data-lucide="users"></i><strong>${data.overall.customers}</strong><span>Customers</span></div>
              <div><i data-lucide="shopping-bag"></i><strong>${data.overall.orders}</strong><span>Orders</span></div>
            </div>
          </article>
          <article class="card">
            <div class="card-head"><h2>Customers Overview</h2></div>
            <div class="donut-wrap">
              <div class="donut-box"><canvas id="customer-chart"></canvas></div>
              <div class="donut-stats">
                <div><strong>${data.customers_overview.first_time}</strong><span>First time</span>${pill(data.customers_overview.first_change)}</div>
                <div><strong>${data.customers_overview.returning}</strong><span>Returning</span>${pill(data.customers_overview.return_change)}</div>
              </div>
            </div>
          </article>
        </div>
      </section>
      <section class="dash-bot">
        <article class="card">
          <div class="card-head"><h2>Top Selling Products</h2></div>
          ${(data.top_selling || []).map((item) => `<div class="list-row">${thumb(item.name, item.category)}<div class="grow"><strong>${esc(item.name)}</strong><em>${qtyLabel(item.qty)} sold</em></div>${pill(item.change)}</div>`).join("") || `<div class="empty">No sales in this range.</div>`}
        </article>
        <article class="card">
          <div class="card-head"><h2>Low Stock Products</h2><a href="#/low-stock">View all</a></div>
          ${(data.low_stock || []).map((item) => `<div class="list-row">${thumb(item.name)}<div class="grow"><strong>${esc(item.name)}</strong><em>${esc(item.sku)}</em></div><span class="stock-count">${item.stock}</span></div>`).join("") || `<div class="empty">Stock levels look healthy.</div>`}
        </article>
        <article class="card">
          <div class="card-head"><h2>Recent Sales</h2></div>
          ${(data.recent_sales || []).map((item) => `<div class="list-row">${thumb(item.product_name, item.category)}<div class="grow"><strong>${esc(item.product_name || item.reference)}</strong><em>${esc(item.category || "")} · ${money(item.total)}</em></div><div>${badge(item.status)}<div class="muted">${esc(shortWhen(item.sold_at))}</div></div></div>`).join("") || `<div class="empty">No sales yet.</div>`}
        </article>
      </section>`);
    root.querySelector("[data-dismiss]")?.addEventListener("click", () => {
      sessionStorage.setItem("nexora-alert-hide", String(alert.id));
      root.querySelector(".alert-banner")?.remove();
    });
    root.querySelectorAll("[data-range]").forEach((button) => button.addEventListener("click", () => {
      range = button.dataset.range;
      renderDashboard(root);
    }));
    await loadScript("vendor/chart.umd.min.js?v=5");
    drawCharts(data);
  } catch (error) {
    paint(root, `<div class="card empty">${esc(error.message)}</div>`);
  }
}

function kpi(label, icon, tone, card) {
  return `<article class="kpi ${tone}"><div class="kpi-top"><span class="kpi-icon"><i data-lucide="${icon}"></i></span><span>${label}</span></div><div class="kpi-bottom"><strong>${money(card.value)}</strong><span class="pill">${card.change >= 0 ? "↑" : "↓"} ${Math.abs(Math.round(card.change))}%</span></div></article>`;
}

function stat(label, card, icon, tone, href, comparison) {
  const up = card.change >= 0;
  return `<article class="stat"><div class="stat-top"><div><strong>${money(card.value)}</strong><em>${label}</em></div><span class="stat-icon ${tone}"><i data-lucide="${icon}"></i></span></div><div class="stat-foot"><span class="delta ${up ? "up" : "down"}">${up ? "+" : ""}${Math.round(card.change)}% ${esc(comparison)}</span><a href="${href}">View All</a></div></article>`;
}

function sum(values) { return (values || []).reduce((total, value) => total + Number(value || 0), 0); }
function qtyLabel(value) { return Number(value) % 1 === 0 ? String(value) : Number(value).toFixed(1); }

function drawCharts(data) {
  const dark = document.documentElement.dataset.theme === "dark";
  const grid = dark ? "rgba(255,255,255,0.06)" : "#eef1f6";
  const tick = dark ? "#95a0b8" : "#8b93a7";
  const sales = document.getElementById("sales-chart");
  if (sales && window.Chart) {
    trackChart(new window.Chart(sales, {
      type: "bar",
      data: {
        labels: data.chart.labels,
        datasets: [
          { label: "Total Purchase", data: data.chart.purchase, backgroundColor: "#f6c7a4", borderRadius: 7, maxBarThickness: 18 },
          { label: "Total Sales", data: data.chart.sales, backgroundColor: "#ff9f43", borderRadius: 7, maxBarThickness: 18 },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: { grid: { display: false }, ticks: { color: tick, maxRotation: 0, autoSkip: true } },
          y: { grid: { color: grid }, ticks: { color: tick, callback: (value) => compact(value) } },
        },
      },
    }));
  }
  const donut = document.getElementById("customer-chart");
  if (donut && window.Chart) {
    const first = data.customers_overview.first_time;
    const returning = data.customers_overview.returning;
    trackChart(new window.Chart(donut, {
      type: "doughnut",
      data: {
        labels: ["First time", "Returning"],
        datasets: [{ data: [first || 0.0001, returning || 0.0001], backgroundColor: ["#ff9f43", "#1aa56a"], borderWidth: 0 }],
      },
      options: { responsive: true, maintainAspectRatio: false, cutout: "72%", plugins: { legend: { display: false } } },
    }));
  }
}
