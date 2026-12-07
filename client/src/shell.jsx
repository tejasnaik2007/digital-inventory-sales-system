import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { BarChart3, Bell, LayoutDashboard, LogOut, Menu, Package, Settings, ShoppingCart, Truck, Users, Warehouse, X } from 'lucide-react';
import { useAuth } from './auth.jsx';
import { Brand } from './ui.jsx';

const links = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/inventory', label: 'Inventory', icon: Package },
  { to: '/sales', label: 'Sales', icon: ShoppingCart },
  { to: '/purchases', label: 'Purchases', icon: Truck },
  { to: '/suppliers', label: 'Suppliers', icon: Warehouse },
  { to: '/customers', label: 'Customers', icon: Users },
  { to: '/reports', label: 'Reports', icon: BarChart3 },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export function Shell() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  async function signOut() {
    await logout();
    navigate('/login');
  }
  return (
    <div className="min-h-screen bg-night text-ink">
      <aside className={`fixed inset-y-0 left-0 z-40 w-72 border-r border-line bg-panel p-5 transition-transform lg:translate-x-0 ${open ? 'translate-x-0' : '-translate-x-full'}`}>
        <Brand />
        <p className="mt-4 truncate text-sm text-muted">{user?.business?.name}</p>
        <nav className="mt-6 space-y-1">
          {links.map((link) => (
            <NavLink key={link.to} to={link.to} onClick={() => setOpen(false)} className={({ isActive }) => `flex items-center gap-3 rounded-2xl px-3 py-2.5 text-sm ${isActive ? 'bg-blue/15 text-ink' : 'text-muted hover:bg-white/5 hover:text-ink'}`}>
              <link.icon size={18} />
              {link.label}
            </NavLink>
          ))}
        </nav>
      </aside>
      {open ? <button className="fixed inset-0 z-30 bg-black/50 lg:hidden" aria-label="Close menu" onClick={() => setOpen(false)} /> : null}
      <div className="lg:pl-72">
        <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-line bg-night/80 px-4 py-3 backdrop-blur-xl">
          <button className="btn btn-ghost px-3 py-2 lg:hidden" type="button" onClick={() => setOpen(true)} aria-label="Open menu"><Menu size={18} /></button>
          <div className="min-w-0">
            <p className="truncate text-sm text-muted">Signed in as</p>
            <p className="truncate font-semibold">{user?.name}</p>
          </div>
          <div className="flex items-center gap-2">
            <NavLink to="/settings" className="btn btn-ghost px-3 py-2" aria-label="Notifications and settings"><Bell size={18} /></NavLink>
            <button className="btn btn-ghost px-3 py-2" type="button" onClick={signOut}><LogOut size={16} /> <span className="hidden sm:inline">Log out</span></button>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-4 py-6">
          <Outlet />
        </main>
      </div>
      <button className="sr-only" type="button" onClick={() => setOpen(false)}><X /></button>
    </div>
  );
}

export function AdminShell() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const items = [
    ['/admin', 'Overview'],
    ['/admin/users', 'Users'],
    ['/admin/audit', 'Audit log'],
    ['/admin/categories', 'Categories'],
    ['/admin/monitoring', 'Monitoring'],
  ];
  return (
    <div className="min-h-screen bg-night text-ink">
      <aside className={`fixed inset-y-0 left-0 z-40 w-72 border-r border-line bg-panel p-5 lg:translate-x-0 ${open ? 'translate-x-0' : '-translate-x-full'} transition-transform`}>
        <Brand />
        <p className="mt-3 text-xs tracking-[0.2em] text-violet uppercase">Platform</p>
        <nav className="mt-6 space-y-1">
          {items.map(([to, label]) => (
            <NavLink key={to} to={to} end={to === '/admin'} onClick={() => setOpen(false)} className={({ isActive }) => `block rounded-2xl px-3 py-2.5 text-sm ${isActive ? 'bg-violet/20 text-ink' : 'text-muted hover:bg-white/5'}`}>{label}</NavLink>
          ))}
        </nav>
      </aside>
      {open ? <button className="fixed inset-0 z-30 bg-black/50 lg:hidden" aria-label="Close menu" onClick={() => setOpen(false)} /> : null}
      <div className="lg:pl-72">
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-line bg-night/80 px-4 py-3 backdrop-blur-xl">
          <button className="btn btn-ghost px-3 py-2 lg:hidden" type="button" aria-label="Open menu" onClick={() => setOpen(true)}><Menu size={18} /></button>
          <p className="font-semibold">{user?.email}</p>
          <button className="btn btn-ghost" type="button" onClick={async () => { await logout(); navigate('/admin/login'); }}>Log out</button>
        </header>
        <main className="mx-auto max-w-6xl px-4 py-6"><Outlet /></main>
      </div>
    </div>
  );
}
