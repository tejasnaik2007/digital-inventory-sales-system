const savedStore = localStorage.getItem("nexora_store");
const savedTheme = localStorage.getItem("nexora_theme") || "light";

export const state = {
  user: null,
  settings: { currency_symbol: "$", tax_rate: 8, company_name: "Freshmart" },
  stores: [],
  storeId: savedStore || "1",
  theme: savedTheme,
};

export function applyTheme() {
  document.documentElement.dataset.theme = state.theme === "dark" ? "dark" : "light";
}

export function setStore(id) {
  state.storeId = id || "all";
  localStorage.setItem("nexora_store", state.storeId);
}

export function storeQuery(prefix = "?") {
  if (!state.storeId || state.storeId === "all") return "";
  return `${prefix}store_id=${encodeURIComponent(state.storeId)}`;
}
