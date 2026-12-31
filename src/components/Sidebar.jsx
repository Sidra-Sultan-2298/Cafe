// src/components/Sidebar.jsx — navigation is permission-driven, not role-driven.
import React from 'react';
import { NavLink } from 'react-router-dom';
import { useApp } from '../context';

const NAV = [
  { section: 'Operate', items: [
    { to: '/dashboard', label: 'Dashboard', icon: '📊', p: 'dashboard.view' },
    { to: '/pos', label: 'POS / Billing', icon: '🧾', p: 'pos.access' },
    { to: '/tables', label: 'Tables', icon: '🍽️', p: 'tables.view' },
    { to: '/kitchen', label: 'Kitchen Display', icon: '🔥', p: 'kitchen.access' },
    { to: '/order-log', label: 'Order Log', icon: '📋', p: 'order_log.view' },
  ]},
  { section: 'Manage', items: [
    { to: '/products', label: 'Menu & Products', icon: '☕', p: 'products.view' },
    { to: '/recipes', label: 'Recipes / Lock Sheet', icon: '🔒', p: 'recipes.view' },
    { to: '/inventory', label: 'Inventory', icon: '📦', p: 'inventory.view' },
    { to: '/suppliers', label: 'Suppliers', icon: '🚚', p: 'suppliers.view' },
    { to: '/customers', label: 'Customers', icon: '👤', p: 'customers.view' },
    { to: '/expenses', label: 'Expenses', icon: '💵', p: 'expenses.view' },
    { to: '/hr-payroll', label: 'People Operations', icon: '👥', any: ['employee.view','attendance.view','payroll.view'] },
    { to: '/salary-payments', label: 'Salary & Payments', icon: '💳', p: 'payroll.payment.view' },
  ]},
  { section: 'Insights', items: [
    { to: '/reports', label: 'Reports', icon: '📈', any: ['reports.attendance','reports.payroll','reports.salary','reports.sales','reports.inventory','reports.financial'] },
    { to: '/day-close', label: 'Day Close', icon: '🔒', p: 'dayclose.view' },
  ]},
  { section: 'System', items: [
    { to: '/activity-log', label: 'Activity Log', icon: '🕵️', p: 'activity.view' },
    { to: '/roles-permissions', label: 'Roles & Permissions', icon: '🛡️', p: 'system.role.manage' },
    { to: '/settings', label: 'Settings', icon: '⚙️', super: true },
  ]},
];

const roleLabel = (role) => typeof role === 'string' ? role : (role && typeof role === 'object' ? (role.name || role.role || '') : '');

export default function Sidebar() {
  const { user, settings, logout, hasPermission, hasAnyPermission } = useApp();
  return (
    <aside className="sidebar no-print">
      <div className="sidebar-brand">
        {settings.cafe_logo ? <img src={settings.cafe_logo} alt="logo" className="logo-mark" style={{ objectFit: 'cover' }} /> : <div className="logo-mark">CG</div>}
        <div><div className="name">{settings.cafe_name || 'The Common Grounds'}</div><div className="tagline">{settings.cafe_tagline}</div></div>
      </div>
      {NAV.map(sec => {
        const items = sec.items.filter(it => it.super ? !!user?.is_super_admin : (it.p ? hasPermission(it.p) : hasAnyPermission(it.any || [])));
        if (!items.length) return null;
        return <div key={sec.section}><div className="nav-section-label">{sec.section}</div>{items.map(it => <NavLink key={it.to} to={it.to} className={({isActive}) => 'nav-link'+(isActive?' active':'')}><span>{it.icon}</span> {it.label}</NavLink>)}</div>;
      })}
      <div className="sidebar-footer">
        <div className="sidebar-user"><div>{user?.name}</div><div className="role-badge">{user?.is_super_admin ? 'Super Admin' : ((Array.isArray(user?.roles) ? user.roles.map(roleLabel).filter(Boolean).join(' + ') : '') || roleLabel(user?.role))}</div></div>
        <NavLink to="/my-account" className="btn btn-outline btn-sm btn-block" style={{marginTop:10}}>🔑 My Account</NavLink>
        <button className="btn btn-outline btn-sm btn-block" style={{marginTop:8}} onClick={logout}>Log Out</button>
      </div>
    </aside>
  );
}
