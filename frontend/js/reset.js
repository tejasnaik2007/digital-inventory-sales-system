const BASE = (window.API_BASE || "").replace(/\/+$/, "");
const form = document.querySelector("#reset-form");
const errorBox = document.querySelector("#reset-error");
const submit = document.querySelector("#reset-submit");
const token = new URLSearchParams(location.search).get("token") || "";

function showError(message) {
  errorBox.textContent = message;
  errorBox.hidden = false;
}

async function post(path, body) {
  const response = await fetch(BASE + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = data && data.detail;
    throw new Error(typeof detail === "string" ? detail : "Something went wrong. Try again.");
  }
  return data;
}

function passwordProblem(password, confirm) {
  if (password.length < 8 || new TextEncoder().encode(password).length > 72) return "Use 8 to 72 characters.";
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return "Password needs a letter and a number.";
  if (password !== confirm) return "The two passwords don't match.";
  return "";
}

async function checkLink() {
  if (!token) {
    showError("This reset link is missing its code. Request a new link from the sign-in page.");
    submit.disabled = true;
    return;
  }
  try {
    const response = await fetch(`${BASE}/api/auth/reset/check?token=${encodeURIComponent(token)}`);
    const data = await response.json();
    if (!data.valid) {
      const reasons = {
        used: "This reset link has already been used. Request a new one from the sign-in page.",
        expired: "This reset link has expired. Request a new one from the sign-in page.",
      };
      showError(reasons[data.reason] || "This reset link is not valid. Request a new one from the sign-in page.");
      submit.disabled = true;
    }
  } catch { /* offline: the submit will report errors */ }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  errorBox.hidden = true;
  const problem = passwordProblem(form.password.value, form.confirm.value);
  if (problem) {
    showError(problem);
    return;
  }
  submit.disabled = true;
  try {
    await post("/api/auth/reset", { token, password: form.password.value });
    try { sessionStorage.removeItem("nexora_token"); } catch { /* ignore */ }
    location.replace("login.html?reset=success");
  } catch (error) {
    showError(error.message);
    submit.disabled = false;
  }
});

checkLink();
