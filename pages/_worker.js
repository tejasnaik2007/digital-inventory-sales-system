// Cloudflare Pages advanced-mode worker for https://digital-inventory-sales-system.pages.dev
// /api/* goes to the nexora-pos Python Worker through the service binding API.
// Everything else (login page, dashboard shell, CSS, JS) is served from Pages assets.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      return env.API.fetch(request);
    }
    return env.ASSETS.fetch(request);
  },
};
