// Central frontend access map. Backend permission checks are authoritative.
const ROUTE_REQUIREMENTS = {
  '/dashboard': ['dashboard.view'],
  '/pos': ['pos.access'],
  '/kitchen': ['kitchen.access'],
  '/products': ['products.view'],
  '/recipes': ['recipes.view'],
  '/inventory': ['inventory.view'],
  '/tables': ['tables.view'],
  '/customers': ['customers.view'],
  '/suppliers': ['suppliers.view'],
  '/expenses': ['expenses.view'],
  '/reports': ['reports.sales','reports.attendance','reports.payroll','reports.salary','reports.inventory','reports.financial'],
  '/settings': ['system.settings'],
  '/order-log': ['order_log.view'],
  '/day-close': ['dayclose.view'],
  '/activity-log': ['activity.view'],
  '/hr-payroll': ['employee.view','attendance.view','payroll.view'],
  '/salary-payments': ['payroll.payment.view'],
  '/roles-permissions': ['system.role.manage'],
  '/my-account': ['my_account.view'],
};
export function routeAllowedForUser(user, pathname) {
  if (!user) return false;
  if (user.is_super_admin) return true;
  const reqs = ROUTE_REQUIREMENTS[pathname];
  if (!reqs) return false;
  return (user.permissions || []).some(p => reqs.includes(p));
}
export function routeRequirements(pathname) { return ROUTE_REQUIREMENTS[pathname] || []; }
