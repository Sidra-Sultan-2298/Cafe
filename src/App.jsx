// src/App.jsx
import React from 'react';
import { HashRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AppProvider, useApp } from './context';
import { routeAllowedForUser } from './roleAccess';
import Sidebar from './components/Sidebar';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import POS from './pages/POS';
import KitchenDisplay from './pages/KitchenDisplay';
import Products from './pages/Products';
import Recipes from './pages/Recipes';
import Inventory from './pages/Inventory';
import Tables from './pages/Tables';
import Customers from './pages/Customers';
import Suppliers from './pages/Suppliers';
import Expenses from './pages/Expenses';
import Reports from './pages/Reports';
import Settings from './pages/Settings';
import OrderLog from './pages/OrderLog';
import DayClose from './pages/DayClose';
import MyAccount from './pages/MyAccount';
import ActivityLog from './pages/ActivityLog';
import HRPayroll from './pages/HRPayroll';
import RolesPermissions from './pages/RolesPermissions';
import SalaryPayments from './pages/SalaryPayments';
import AppErrorBoundary from './components/AppErrorBoundary';

function Protected({ children }) {
  const { user } = useApp();
  const location = useLocation();
  if (!user) return <Navigate to="/login" replace />;
  // Real route guard, not just a hidden nav link — non-admin roles are
  // redirected home even if they type a restricted URL directly.
  if (!routeAllowedForUser(user, location.pathname)) return <Navigate to="/dashboard" replace />;
  return (
    <div className="app-shell">
      <Sidebar />
      <div className="main-area">{children}</div>
    </div>
  );
}

function Shell() {
  const { user } = useApp();
  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/dashboard" /> : <Login />} />
      <Route path="/dashboard" element={<Protected><Dashboard /></Protected>} />
      <Route path="/pos" element={<Protected><POS /></Protected>} />
      <Route path="/kitchen" element={<Protected><KitchenDisplay /></Protected>} />
      <Route path="/products" element={<Protected><Products /></Protected>} />
      <Route path="/recipes" element={<Protected><Recipes /></Protected>} />
      <Route path="/inventory" element={<Protected><Inventory /></Protected>} />
      <Route path="/tables" element={<Protected><Tables /></Protected>} />
      <Route path="/customers" element={<Protected><Customers /></Protected>} />
      <Route path="/suppliers" element={<Protected><Suppliers /></Protected>} />
      <Route path="/expenses" element={<Protected><Expenses /></Protected>} />
      <Route path="/reports" element={<Protected><Reports /></Protected>} />
      <Route path="/settings" element={<Protected><Settings /></Protected>} />
      <Route path="/order-log" element={<Protected><OrderLog /></Protected>} />
      <Route path="/day-close" element={<Protected><DayClose /></Protected>} />
      <Route path="/my-account" element={<Protected><MyAccount /></Protected>} />
      <Route path="/activity-log" element={<Protected><ActivityLog /></Protected>} />
      <Route path="/hr-payroll" element={<Protected><HRPayroll /></Protected>} />
      <Route path="/salary-payments" element={<Protected><SalaryPayments /></Protected>} />
      <Route path="/roles-permissions" element={<Protected><RolesPermissions /></Protected>} />
      <Route path="*" element={<Navigate to={user ? '/dashboard' : '/login'} />} />
    </Routes>
  );
}

export default function App() {
  return (
    <AppProvider>
      <AppErrorBoundary>
        <HashRouter>
          <Shell />
        </HashRouter>
      </AppErrorBoundary>
    </AppProvider>
  );
}
