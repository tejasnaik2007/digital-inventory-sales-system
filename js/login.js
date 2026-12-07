import { api, getToken, setToken } from "./api.js?v=8";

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

// ---- Forgot password ----
const forgotForm = document.querySelector("#forgot-form");
const forgotError = document.querySelector("#forgot-error");
const forgotSuccess = document.querySelector("#forgot-success");

function showForgot(show) {
  form.hidden = show;
  forgotForm.hidden = !show;
  forgotError.hidden = true;
  forgotSuccess.hidden = true;
  if (show) {
    forgotForm.email.value = form.email.value.trim();
    forgotForm.email.focus();
  }
}

document.querySelector("#forgot-link").addEventListener("click", () => showForgot(true));
document.querySelector("#forgot-back").addEventListener("click", () => showForgot(false));

forgotForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  forgotError.hidden = true;
  forgotSuccess.hidden = true;
  const email = forgotForm.email.value.trim();
  if (!email || !email.includes("@")) {
    forgotError.textContent = "Enter the email you use to sign in.";
    forgotError.hidden = false;
    return;
  }
  const button = document.querySelector("#forgot-submit");
  button.disabled = true;
  try {
    const result = await api("/api/auth/forgot", {
      method: "POST",
      body: { email, origin: location.origin + location.pathname.replace(/\/[^/]*$/, "") },
    });
    forgotSuccess.textContent = result.message;
    forgotSuccess.hidden = false;
  } catch (error) {
    forgotError.textContent = error.message;
    forgotError.hidden = false;
  } finally {
    button.disabled = false;
  }
});

// Returned from reset.html after a successful password change.
if (new URLSearchParams(location.search).get("reset") === "success") {
  const notice = document.querySelector("#form-notice");
  notice.textContent = "Your password has been changed. Sign in with your new password.";
  notice.hidden = false;
  history.replaceState(null, "", location.pathname);
}

// ---- Demo account (server issues the session; no credentials in the page) ----
document.querySelector("#demo-btn").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  errorBox.hidden = true;
  button.disabled = true;
  try {
    const result = await api("/api/auth/demo", { method: "POST" });
    setToken(result.token);
    location.href = "./";
  } catch (error) {
    errorBox.textContent = error.message;
    errorBox.hidden = false;
    button.disabled = false;
  }
});
