// Cloudflare Pages advanced-mode worker for https://digital-inventory-sales-system.pages.dev
// /api/* goes to the nexora-pos Python Worker through the service binding API.
// Everything else (login page, dashboard shell, CSS, JS) is served from Pages assets.
const LONG_CACHE = "public, max-age=31536000, immutable";
const WEEK_CACHE = "public, max-age=604800, stale-while-revalidate=86400";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      return env.API.fetch(request);
    }
    const response = await env.ASSETS.fetch(request);
    const path = url.pathname;
    let cache = "";
    if (path.startsWith("/vendor/")) cache = LONG_CACHE;
    else if (path === "/config.js") cache = "public, max-age=60";
    else if (/\.(css|js|svg)$/.test(path)) cache = WEEK_CACHE;
    if (!cache) return response;
    const headers = new Headers(response.headers);
    headers.set("Cache-Control", cache);
    return new Response(response.body, { status: response.status, headers });
  },
};
