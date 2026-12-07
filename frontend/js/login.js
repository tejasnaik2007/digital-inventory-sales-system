import { api, getToken, setToken } from "./api.js?v=6";

if (getToken()) location.replace("./");

const form = document.querySelector("#auth-form");
const errorBox = document.querySelector("#form-error");
let mode = "login";

document.querySelector("#switch-btn").addEventListener("click", () => {
  mode = mode === "login" ? "register" : "login";
  const register = mode === "register";
  document.querySelector("#name-field").hidden = !register;
  document.querySelector("#remember-field").hidden = register;
  document.querySelector("#form-kicker").textContent = register ? "Join the desk" : "Welcome back";
  document.querySelector("#form-title").textContent = register ? "Create a cashier account" : "Sign in to Freshmart";
  document.querySelector("#form-lede").textContent = register
    ? "New accounts start as cashiers. An admin can promote you later."
    : "Use your staff account. Demo access is on the card below.";
  document.querySelector("#submit-btn").textContent = register ? "Create account" : "Sign in";
  document.querySelector("#switch-copy").textContent = register ? "Already on the team?" : "New cashier?";
  document.querySelector("#switch-btn").textContent = register ? "Sign in" : "Create an account";
  errorBox.hidden = true;
});

document.querySelector("#fill-demo").addEventListener("click", () => {
  form.email.value = "admin@demo.com";
  form.password.value = "Admin@123";
  form.email.focus();
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  errorBox.hidden = true;
  const button = document.querySelector("#submit-btn");
  button.disabled = true;
  try {
    const payload = mode === "register"
      ? { name: form.name.value.trim(), email: form.email.value.trim(), password: form.password.value }
      : { email: form.email.value.trim(), password: form.password.value, remember: form.remember.checked };
    const result = await api(mode === "register" ? "/api/auth/register" : "/api/auth/login", {
      method: "POST",
      body: payload,
    });
    setToken(result.token);
    location.href = "./";
  } catch (error) {
    errorBox.textContent = error.message;
    errorBox.hidden = false;
  } finally {
    button.disabled = false;
  }
});

// ---- Sign in with Google (Google Identity Services) ----
async function setupGoogle() {
  let clientId = (window.GOOGLE_CLIENT_ID || "").trim();
  if (!clientId) {
    try {
      const config = await api("/api/auth/config");
      clientId = ((config && config.google_client_id) || "").trim();
    } catch { /* no config: keep the button hidden */ }
  }
  if (!clientId) return;
  await new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = resolve;
    script.onerror = reject;
    document.head.appendChild(script);
  }).catch(() => null);
  if (!window.google || !window.google.accounts) return;
  window.google.accounts.id.initialize({
    client_id: clientId,
    callback: async (response) => {
      errorBox.hidden = true;
      try {
        const result = await api("/api/auth/google", {
          method: "POST",
          body: { credential: response.credential, remember: form.remember.checked },
        });
        setToken(result.token);
        location.href = "./";
      } catch (error) {
        errorBox.textContent = error.message;
        errorBox.hidden = false;
      }
    },
  });
  const holder = document.querySelector("#google-button");
  window.google.accounts.id.renderButton(holder, {
    theme: "outline",
    size: "large",
    shape: "rectangular",
    text: "signin_with",
    logo_alignment: "left",
    width: Math.min(400, Math.max(240, form.getBoundingClientRect().width || 360)),
  });
  document.querySelector("#google-block").hidden = false;
}
setupGoogle();
