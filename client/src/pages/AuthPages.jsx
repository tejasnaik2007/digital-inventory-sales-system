import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import { api, apiOrigin, errorMessage } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Brand, Field } from '../ui.jsx';

const googleErrors = {
  google_not_configured: 'Google sign-in is not configured on the server yet.',
  google_denied: 'Google sign-in was cancelled.',
  google_state: 'Google sign-in could not be verified. Try again.',
  google_failed: 'Google sign-in failed. Try again.',
  google_link: 'That email is already linked to a different Google account.',
  account_suspended: 'This account is suspended.',
};

function AuthFrame({ title, children }) {
  return (
    <div className="grid min-h-screen place-items-center bg-night px-4 py-10 text-ink">
      <div className="w-full max-w-md">
        <Link to="/" className="mb-6 inline-flex"><Brand /></Link>
        <div className="card p-6">
          <h1 className="font-[family-name:var(--font-display)] text-2xl">{title}</h1>
          <div className="mt-5">{children}</div>
        </div>
      </div>
    </div>
  );
}

function PasswordField({ label, value, onChange, autoComplete }) {
  const [show, setShow] = useState(false);
  return (
    <Field label={label}>
      <span className="relative block">
        <input className="field pr-12" type={show ? 'text' : 'password'} value={value} autoComplete={autoComplete} onChange={onChange} required />
        <button className="absolute top-1/2 right-3 -translate-y-1/2 text-muted" type="button" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow((valueShown) => !valueShown)}>
          {show ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </span>
    </Field>
  );
}

export function LoginPage({ admin = false }) {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [form, setForm] = useState({ email: '', password: '', rememberMe: true });
  const [error, setError] = useState(googleErrors[params.get('error')] || '');
  const [google, setGoogle] = useState(false);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (admin) return undefined;
    api.get('/api/auth/config').then((response) => setGoogle(response.data.data.googleEnabled)).catch(() => setGoogle(false));
    return undefined;
  }, [admin]);

  async function onSubmit(event) {
    event.preventDefault();
    setError('');
    if (!form.email || !form.password) {
      setError('Enter your email and password.');
      return;
    }
    setPending(true);
    try {
      const user = await login(form, admin ? '/api/admin/login' : '/api/auth/login');
      navigate(user.role === 'admin' ? '/admin' : '/dashboard');
    } catch (err) {
      setError(errorMessage(err, 'Sign-in failed'));
    } finally {
      setPending(false);
    }
  }

  return (
    <AuthFrame title={admin ? 'Admin sign in' : 'Welcome back'}>
      <form className="space-y-4" noValidate onSubmit={onSubmit}>
        {error ? <p className="rounded-2xl bg-rose-400/10 px-3 py-2 text-sm text-rose-200" role="alert">{error}</p> : null}
        <Field label="Email"><input className="field" type="email" autoComplete="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} required /></Field>
        <PasswordField label="Password" autoComplete="current-password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} />
        <label className="flex items-center gap-2 text-sm text-muted">
          <input type="checkbox" checked={form.rememberMe} onChange={(event) => setForm({ ...form, rememberMe: event.target.checked })} />
          Remember me
        </label>
        <button className="btn btn-primary w-full" disabled={pending} type="submit">{pending ? 'Signing in…' : 'Sign in'}</button>
      </form>
      {google ? (
        <a className="btn btn-ghost mt-3 w-full" href={`${apiOrigin()}/api/auth/google`}>Continue with Google</a>
      ) : null}
      {admin ? (
        <p className="mt-4 text-sm text-muted">Business account? <Link className="text-cyan" to="/login">Use the main sign in</Link></p>
      ) : (
        <div className="mt-4 space-y-2 text-sm text-muted">
          <p><Link className="text-cyan" to="/forgot-password">Forgot password</Link></p>
          <p>New to Aurion? <Link className="text-cyan" to="/register">Create an account</Link></p>
          <p><Link to="/admin/login">Admin portal</Link></p>
        </div>
      )}
    </AuthFrame>
  );
}

export function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', phone: '', password: '', confirmPassword: '' });
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  function set(key) {
    return (event) => setForm({ ...form, [key]: event.target.value });
  }

  async function onSubmit(event) {
    event.preventDefault();
    if (form.password !== form.confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setPending(true);
    setError('');
    try {
      await register(form);
      navigate('/dashboard');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <AuthFrame title="Create your workspace">
      <form className="space-y-4" noValidate onSubmit={onSubmit}>
        {error ? <p className="rounded-2xl bg-rose-400/10 px-3 py-2 text-sm text-rose-200" role="alert">{error}</p> : null}
        <Field label="Full name"><input className="field" value={form.name} onChange={set('name')} required minLength={2} /></Field>
        <Field label="Email"><input className="field" type="email" value={form.email} onChange={set('email')} required /></Field>
        <Field label="Phone"><input className="field" value={form.phone} onChange={set('phone')} required minLength={7} /></Field>
        <PasswordField label="Password" autoComplete="new-password" value={form.password} onChange={set('password')} />
        <PasswordField label="Confirm password" autoComplete="new-password" value={form.confirmPassword} onChange={set('confirmPassword')} />
        <button className="btn btn-primary w-full" disabled={pending} type="submit">{pending ? 'Creating…' : 'Get Started'}</button>
      </form>
      <p className="mt-4 text-sm text-muted">Already registered? <Link className="text-cyan" to="/login">Sign in</Link></p>
    </AuthFrame>
  );
}

export function ForgotPage() {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  async function onSubmit(event) {
    event.preventDefault();
    setError('');
    try {
      const response = await api.post('/api/auth/forgot-password', { email });
      setMessage(response.data.message);
    } catch (err) {
      setError(errorMessage(err));
    }
  }
  return (
    <AuthFrame title="Reset your password">
      <form className="space-y-4" noValidate onSubmit={onSubmit}>
        {message ? <p className="text-sm text-cyan" role="status">{message}</p> : null}
        {error ? <p className="text-sm text-rose-200" role="alert">{error}</p> : null}
        <Field label="Email"><input className="field" type="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></Field>
        <button className="btn btn-primary w-full" type="submit">Send reset link</button>
      </form>
    </AuthFrame>
  );
}

export function ResetPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  async function onSubmit(event) {
    event.preventDefault();
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    try {
      await api.post('/api/auth/reset-password', { token: params.get('token'), password, confirmPassword });
      navigate('/login');
    } catch (err) {
      setError(errorMessage(err));
    }
  }
  return (
    <AuthFrame title="Choose a new password">
      <form className="space-y-4" noValidate onSubmit={onSubmit}>
        {error ? <p className="text-sm text-rose-200" role="alert">{error}</p> : null}
        <PasswordField label="New password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} />
        <PasswordField label="Confirm password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
        <button className="btn btn-primary w-full" type="submit">Update password</button>
      </form>
    </AuthFrame>
  );
}

export function AuthCallback() {
  const { refreshUser } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  useEffect(() => {
    refreshUser()
      .then((user) => navigate(params.get('next') || (user.role === 'admin' ? '/admin' : '/dashboard'), { replace: true }))
      .catch(() => navigate('/login?error=google_failed', { replace: true }));
  }, [navigate, params, refreshUser]);
  return <AuthFrame title="Signing you in"><p className="text-sm text-muted">Confirming your Google session…</p></AuthFrame>;
}
