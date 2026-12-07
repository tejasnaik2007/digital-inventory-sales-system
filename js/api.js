const TOKEN_KEY = "nexora_token";
// Sessions live in sessionStorage: they last while this tab is open (reloads included), and a
// new tab or a reopened browser starts at the login page.
const LEGACY_KEYS = ["nexora_token", "nexora_user"];

function dropLegacySession() {
  try {
    for (const key of LEGACY_KEYS) localStorage.removeItem(key);
  } catch { /* storage blocked */ }
}

dropLegacySession();

export function getToken() {
  try {
    return sessionStorage.getItem(TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

export function setToken(token) {
  dropLegacySession();
  sessionStorage.setItem(TOKEN_KEY, token);
}

export function clearToken() {
  sessionStorage.removeItem(TOKEN_KEY);
  dropLegacySession();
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

// Read-heavy endpoints are cached by the browser for a minute (Cache-Control from the API).
// A write bumps this stamp so the next read bypasses that copy and shows the change at once.
const WRITE_STAMP_KEY = "nexora_write_stamp";
const STAMPED_PATHS = ["/api/dashboard", "/api/bootstrap", "/api/reports/"];

function stamped(path) {
  if (!STAMPED_PATHS.some((prefix) => path.startsWith(prefix))) return path;
  const stamp = sessionStorage.getItem(WRITE_STAMP_KEY) || "0";
  return path + (path.includes("?") ? "&" : "?") + `_w=${stamp}`;
}

function bumpWriteStamp() {
  sessionStorage.setItem(WRITE_STAMP_KEY, String(Date.now()));
}

// Safety valve: the D1 free plan counts every row read, so a runaway render loop must not be
// able to hammer the API. More than 80 requests in 10 seconds is never normal use.
const recent = [];
function throttle() {
  const now = Date.now();
  while (recent.length && now - recent[0] > 10000) recent.shift();
  if (recent.length >= 80) throw new Error("Too many requests too quickly. Please wait a few seconds.");
  recent.push(now);
}

// Identical GETs that are already in flight share one request.
const IN_FLIGHT = new Map();

export function api(path, options = {}) {
  const method = options.method || "GET";
  if (method !== "GET") return send(path, options).finally(bumpWriteStamp);
  const key = `${getToken()}|${path}`;
  if (IN_FLIGHT.has(key)) return IN_FLIGHT.get(key);
  const pending = send(path, options).finally(() => IN_FLIGHT.delete(key));
  IN_FLIGHT.set(key, pending);
  return pending;
}

async function send(path, { method = "GET", body } = {}) {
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
  throttle();
  const response = await fetch(BASE + (method === "GET" ? stamped(path) : path), { method, headers, body: payload });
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
