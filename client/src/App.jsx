import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useAuth } from './auth.jsx';
import { AdminShell, Shell } from './shell.jsx';
import { Spinner } from './ui.jsx';
import { Landing } from './pages/Landing.jsx';
import { AuthCallback, ForgotPage, LoginPage, RegisterPage, ResetPage } from './pages/AuthPages.jsx';
import { DashboardPage } from './pages/Dashboard.jsx';
import { InventoryPage } from './pages/Inventory.jsx';
import { SaleDetailPage, SaleFormPage, SalesPage } from './pages/Sales.jsx';
import { CustomerDetailPage, CustomersPage, PurchaseDetailPage, PurchasesPage, SuppliersPage } from './pages/Operations.jsx';
import { ReportsPage } from './pages/Reports.jsx';
import { SettingsPage } from './pages/Settings.jsx';
import { AdminAuditPage, AdminCategoriesPage, AdminHomePage, AdminMonitorPage, AdminUsersPage } from './pages/Admin.jsx';

function Boot() {
  return (
    <div className="grid min-h-screen place-items-center bg-night">
      <Spinner label="Opening Aurion" />
    </div>
  );
}

function OwnerRoute() {
  const { user, loading } = useAuth();
  if (loading) return <Boot />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role === 'admin') return <Navigate to="/admin" replace />;
  return <Shell />;
}

function AdminRoute() {
  const { user, loading } = useAuth();
  if (loading) return <Boot />;
  if (!user) return <Navigate to="/admin/login" replace />;
  if (user.role !== 'admin') return <Navigate to="/dashboard" replace />;
  return <AdminShell />;
}

function Guest({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <Boot />;
  if (user?.role === 'admin') return <Navigate to="/admin" replace />;
  if (user) return <Navigate to="/dashboard" replace />;
  return children;
}

function Fade({ children }) {
  const reduce = useReducedMotion();
  const location = useLocation();
  return (
    <AnimatePresence mode="wait">
      <motion.div key={location.pathname} initial={reduce ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={reduce ? undefined : { opacity: 0 }} transition={{ duration: 0.25 }}>
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Fade><Landing /></Fade>} />
      <Route path="/login" element={<Guest><LoginPage /></Guest>} />
      <Route path="/register" element={<Guest><RegisterPage /></Guest>} />
      <Route path="/forgot-password" element={<ForgotPage />} />
      <Route path="/reset-password" element={<ResetPage />} />
      <Route path="/auth/callback" element={<AuthCallback />} />
      <Route path="/admin/login" element={<LoginPage admin />} />
      <Route element={<OwnerRoute />}>
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/inventory" element={<InventoryPage />} />
        <Route path="/sales" element={<SalesPage />} />
        <Route path="/sales/new" element={<SaleFormPage />} />
        <Route path="/sales/:id" element={<SaleDetailPage />} />
        <Route path="/purchases" element={<PurchasesPage />} />
        <Route path="/purchases/:id" element={<PurchaseDetailPage />} />
        <Route path="/suppliers" element={<SuppliersPage />} />
        <Route path="/customers" element={<CustomersPage />} />
        <Route path="/customers/:id" element={<CustomerDetailPage />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/settings" element={<SettingsPage />} />
      </Route>
      <Route element={<AdminRoute />}>
        <Route path="/admin" element={<AdminHomePage />} />
        <Route path="/admin/users" element={<AdminUsersPage />} />
        <Route path="/admin/audit" element={<AdminAuditPage />} />
        <Route path="/admin/categories" element={<AdminCategoriesPage />} />
        <Route path="/admin/monitoring" element={<AdminMonitorPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

