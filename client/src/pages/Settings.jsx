import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Field, useToast } from '../ui.jsx';

export function SettingsPage() {
  const { user, setUser, logout } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [profile, setProfile] = useState({ name: '', email: '', phone: '' });
  const [password, setPassword] = useState({ currentPassword: '', password: '', confirmPassword: '' });
  const [business, setBusiness] = useState(null);
  const [prefs, setPrefs] = useState(null);
  const [notes, setNotes] = useState([]);
  const [categories, setCategories] = useState([]);
  const [categoryName, setCategoryName] = useState('');

  useEffect(() => {
    if (!user) return;
    setProfile({ name: user.name, email: user.email, phone: user.phone });
    setBusiness({ ...user.business });
    setPrefs(user.preferences);
  }, [user]);

  useEffect(() => {
    api.get('/api/notifications').then((res) => setNotes(res.data.data)).catch(() => {});
    api.get('/api/categories').then((res) => setCategories(res.data.data)).catch(() => {});
  }, []);

  async function save(path, body, label) {
    try {
      const response = await api.put(path, body);
      if (response.data.data) setUser(response.data.data);
      toast(label);
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  async function uploadLogo(file) {
    const body = new FormData();
    body.append('image', file);
    try {
      await api.post('/api/settings/logo', body);
      const me = await api.get('/api/auth/me');
      setUser(me.data.data);
      toast('Logo updated');
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  async function addCategory(event) {
    event.preventDefault();
    try {
      await api.post('/api/categories', { name: categoryName });
      setCategoryName('');
      const response = await api.get('/api/categories');
      setCategories(response.data.data);
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  if (!business || !prefs) return null;
  return (
    <div className="space-y-6">
      <h1 className="font-[family-name:var(--font-display)] text-3xl">Settings</h1>
      <section className="card space-y-3 p-5">
        <h2 className="text-xl">Profile</h2>
        <Field label="Name"><input className="field" value={profile.name} onChange={(event) => setProfile({ ...profile, name: event.target.value })} /></Field>
        <Field label="Email"><input className="field" type="email" value={profile.email} onChange={(event) => setProfile({ ...profile, email: event.target.value })} /></Field>
        <Field label="Phone"><input className="field" value={profile.phone} onChange={(event) => setProfile({ ...profile, phone: event.target.value })} /></Field>
        <button className="btn btn-primary" type="button" onClick={() => save('/api/settings/profile', profile, 'Profile saved')}>Save profile</button>
      </section>
      <section className="card space-y-3 p-5">
        <h2 className="text-xl">Password</h2>
        <Field label="Current password"><input className="field" type="password" value={password.currentPassword} onChange={(event) => setPassword({ ...password, currentPassword: event.target.value })} /></Field>
        <Field label="New password"><input className="field" type="password" value={password.password} onChange={(event) => setPassword({ ...password, password: event.target.value })} /></Field>
        <Field label="Confirm password"><input className="field" type="password" value={password.confirmPassword} onChange={(event) => setPassword({ ...password, confirmPassword: event.target.value })} /></Field>
        <button className="btn btn-primary" type="button" onClick={() => save('/api/settings/password', password, 'Password updated')}>Change password</button>
      </section>
      <section className="card space-y-3 p-5">
        <h2 className="text-xl">Business</h2>
        {business.logoUrl ? <img src={business.logoUrl} alt="Business logo" width="72" height="72" className="h-16 w-16 rounded-2xl object-cover" onError={(event) => { event.currentTarget.src = '/images/fallback.svg'; }} /> : null}
        <label className="btn btn-ghost cursor-pointer">Upload logo<input className="hidden" type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => event.target.files?.[0] && uploadLogo(event.target.files[0])} /></label>
        {['name', 'email', 'phone', 'address', 'currency', 'currencySymbol', 'taxName', 'invoicePrefix'].map((key) => (
          <Field key={key} label={key}><input className="field" value={business[key] || ''} onChange={(event) => setBusiness({ ...business, [key]: event.target.value })} /></Field>
        ))}
        <Field label="Tax rate %"><input className="field" type="number" min="0" max="100" step="0.01" value={business.taxRate} onChange={(event) => setBusiness({ ...business, taxRate: Number(event.target.value) })} /></Field>
        <button className="btn btn-primary" type="button" onClick={() => save('/api/settings/business', {
          name: business.name, email: business.email, phone: business.phone, address: business.address,
          currency: business.currency, currencySymbol: business.currencySymbol, taxRate: Number(business.taxRate),
          taxName: business.taxName, invoicePrefix: business.invoicePrefix,
        }, 'Business saved')}>Save business</button>
      </section>
      <section className="card space-y-3 p-5">
        <h2 className="text-xl">Notifications and theme</h2>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={prefs.notifications.lowStock} onChange={(event) => setPrefs({ ...prefs, notifications: { ...prefs.notifications, lowStock: event.target.checked } })} /> Low stock alerts</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={prefs.notifications.sales} onChange={(event) => setPrefs({ ...prefs, notifications: { ...prefs.notifications, sales: event.target.checked } })} /> Sale notifications</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={prefs.notifications.email} onChange={(event) => setPrefs({ ...prefs, notifications: { ...prefs.notifications, email: event.target.checked } })} /> Email me when SMTP is configured</label>
        <Field label="Theme">
          <select className="field" value={prefs.theme} onChange={(event) => { const theme = event.target.value; setPrefs({ ...prefs, theme }); localStorage.setItem('aurion-theme', theme); document.documentElement.dataset.theme = theme; }}>
            <option value="dark">Dark</option>
            <option value="light">Light</option>
          </select>
        </Field>
        <button className="btn btn-primary" type="button" onClick={() => save('/api/settings/preferences', prefs, 'Preferences saved')}>Save preferences</button>
        <ul className="space-y-2 text-sm text-muted">
          {notes.length === 0 ? <li>No notifications.</li> : notes.slice(0, 8).map((note) => <li key={note.id}>{note.title}</li>)}
        </ul>
        <button className="text-sm text-cyan" type="button" onClick={() => api.post('/api/notifications/read-all').then(() => setNotes(notes.map((note) => ({ ...note, read: true }))))}>Mark all read</button>
      </section>
      <section className="card space-y-3 p-5">
        <h2 className="text-xl">Categories</h2>
        <form className="flex gap-2" onSubmit={addCategory}>
          <input className="field" placeholder="New category" value={categoryName} onChange={(event) => setCategoryName(event.target.value)} />
          <button className="btn btn-ghost" type="submit">Add</button>
        </form>
        <ul className="text-sm">{categories.map((category) => <li key={category.id}>{category.name}</li>)}</ul>
      </section>
      <button className="btn btn-ghost" type="button" onClick={async () => { await logout(); navigate('/login'); }}>Log out</button>
    </div>
  );
}
