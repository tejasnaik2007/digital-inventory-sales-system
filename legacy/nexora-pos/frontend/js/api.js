const TOKEN_KEY = "nexora_token";

export function getToken() {
  return localStorage.getItem(TOKEN_KEY) || "";
}

export function setToken(token) {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
}

const BASE = (window.API_BASE || "").replace(/\/+$/, "");
const LOOKUP_CACHE = new Map();
const LOOKUP_PATHS = ["/api/categories", "/api/brands", "/api/units", "/api/stores", "/api/auth/config"];

export function invalidateApiCache() {
  LOOKUP_CACHE.clear();
}

function lookupKey(method, path) {
  if (method !== "GET") return "";
  const bare = path.split("?")[0];
  return LOOKUP_PATHS.includes(bare) ? path : "";
}

const LOGIN_PAGE = "login.html";

export function goToLogin() {
  const here = location.pathname;
  if (!/\/login(\.html)?$/.test(here)) location.href = LOGIN_PAGE;
}

export async function api(path, { method = "GET", body } = {}) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const cached = lookupKey(method, path);
  if (cached && LOOKUP_CACHE.has(cached)) return LOOKUP_CACHE.get(cached);
  const response = await fetch(BASE + path, { method, headers, body: payload });
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (response.status === 401 && !path.startsWith("/api/auth/login") && !path.startsWith("/api/auth/register")) {
    clearToken();
    goToLogin();
  }
  if (!response.ok) {
    const detail = data && data.detail ? data.detail : "Request failed";
    const error = new Error(typeof detail === "string" ? detail : "Request failed");
    error.status = response.status;
    throw error;
  }
  if (cached) LOOKUP_CACHE.set(cached, data);
  if (method !== "GET") invalidateApiCache();
  return data;
}

export async function download(path, filename) {
  const response = await fetch(BASE + path, { headers: { Authorization: `Bearer ${getToken()}` } });
  if (!response.ok) {
    throw new Error("Export failed");
  }
  const blob = await response.blob();
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(link.href);
}
