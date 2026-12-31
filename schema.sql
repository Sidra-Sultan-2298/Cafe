-- =====================================================================
-- The Common Grounds — Cafe Management Software
-- Database Schema (SQLite)
-- No tax/GST/VAT fields anywhere by design.
-- =====================================================================

-- ---------- USERS & ROLES ----------
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','cashier','kitchen')),
  active INTEGER NOT NULL DEFAULT 1,
  employee_id INTEGER REFERENCES employees(id),
  is_super_admin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

-- ---------- MENU: CATEGORIES / PRODUCTS / VARIANTS / ADDONS ----------
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE NOT NULL,
  sort_order INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  category_id INTEGER REFERENCES categories(id),
  price REAL NOT NULL DEFAULT 0,      -- selling price
  cost REAL NOT NULL DEFAULT 0,       -- derived/estimated cost (auto from recipe if locked)
  image_url TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS variants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name TEXT NOT NULL,                 -- e.g. Regular / Large
  price_diff REAL NOT NULL DEFAULT 0  -- added to base price
);

CREATE TABLE IF NOT EXISTS addons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,                 -- e.g. Extra Shot, Whipped Cream
  price REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS product_addons (
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  addon_id INTEGER NOT NULL REFERENCES addons(id) ON DELETE CASCADE,
  PRIMARY KEY (product_id, addon_id)
);

-- ---------- INVENTORY: RAW MATERIALS & STOCK LEDGER ----------
CREATE TABLE IF NOT EXISTS raw_materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  unit TEXT NOT NULL,                 -- g, ml, pcs, kg, l...
  opening_stock REAL NOT NULL DEFAULT 0,
  current_stock REAL NOT NULL DEFAULT 0,
  reorder_level REAL NOT NULL DEFAULT 0,
  cost_per_unit REAL NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

-- Every stock movement is logged here (immutable ledger = auditable)
CREATE TABLE IF NOT EXISTS stock_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  raw_material_id INTEGER NOT NULL REFERENCES raw_materials(id),
  type TEXT NOT NULL CHECK(type IN ('opening','in','out','wastage','sale','adjustment','purchase')),
  qty REAL NOT NULL,                  -- always positive; 'type' tells direction
  ref_type TEXT,                      -- 'order','purchase','manual'
  ref_id INTEGER,
  note TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT DEFAULT (datetime('now'))
);

-- ---------- RECIPES / LOCK SHEET ----------
CREATE TABLE IF NOT EXISTS recipes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  variant_id INTEGER REFERENCES variants(id),
  is_locked INTEGER NOT NULL DEFAULT 0,   -- once locked, only admin can edit
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS recipe_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  raw_material_id INTEGER NOT NULL REFERENCES raw_materials(id),
  qty REAL NOT NULL                   -- qty of raw material per 1 unit of product
);

-- ---------- TABLES / FLOOR PLAN ----------
CREATE TABLE IF NOT EXISTS floor_tables (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,                 -- T1, T2...
  floor TEXT DEFAULT 'Main',
  capacity INTEGER DEFAULT 4,
  pos_x INTEGER DEFAULT 0,
  pos_y INTEGER DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'free' CHECK(status IN ('free','occupied','merged')),
  merged_with INTEGER REFERENCES floor_tables(id)
);

-- ---------- CUSTOMERS ----------
CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT UNIQUE,
  loyalty_points REAL NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

-- ---------- ORDERS / POS / KOT ----------
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT UNIQUE NOT NULL,
  table_id INTEGER REFERENCES floor_tables(id),
  customer_id INTEGER REFERENCES customers(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','held','completed','cancelled')),
  order_type TEXT NOT NULL DEFAULT 'dine-in' CHECK(order_type IN ('dine-in','takeaway','delivery')),
  subtotal REAL NOT NULL DEFAULT 0,
  discount REAL NOT NULL DEFAULT 0,
  discount_type TEXT DEFAULT 'amount' CHECK(discount_type IN ('amount','percent')),
  total REAL NOT NULL DEFAULT 0,
  payment_mode TEXT CHECK(payment_mode IN ('cash','card','split',NULL)),
  cash_amount REAL DEFAULT 0,
  card_amount REAL DEFAULT 0,
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT DEFAULT (datetime('now')),
  completed_at TEXT,
  cancelled_by INTEGER REFERENCES users(id),
  cancelled_at TEXT,
  cancel_reason TEXT
);

CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  variant_id INTEGER REFERENCES variants(id),
  product_name TEXT NOT NULL,          -- snapshot at time of sale
  qty REAL NOT NULL DEFAULT 1,
  rate REAL NOT NULL,                  -- unit price at time of sale
  addons_json TEXT DEFAULT '[]',       -- [{id,name,price}]
  kot_status TEXT NOT NULL DEFAULT 'pending' CHECK(kot_status IN ('pending','sent','preparing','ready','served')),
  notes TEXT,
  stock_deducted INTEGER NOT NULL DEFAULT 0
);

-- Bill split support: a parent order can be split into N sub-bills
CREATE TABLE IF NOT EXISTS order_splits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  parent_order_id INTEGER NOT NULL REFERENCES orders(id),
  split_order_id INTEGER NOT NULL REFERENCES orders(id)
);

-- ---------- SUPPLIERS / PURCHASES ----------
CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT,
  address TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS purchases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  supplier_id INTEGER REFERENCES suppliers(id),
  invoice_no TEXT,
  total_amount REAL NOT NULL DEFAULT 0,
  paid_amount REAL NOT NULL DEFAULT 0,
  due_amount REAL NOT NULL DEFAULT 0,
  purchase_date TEXT DEFAULT (datetime('now')),
  created_by INTEGER REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS purchase_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  raw_material_id INTEGER NOT NULL REFERENCES raw_materials(id),
  qty REAL NOT NULL,
  rate REAL NOT NULL,
  amount REAL NOT NULL
);

-- ---------- EXPENSES ----------
CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL,             -- Rent, Salary, Utility Bill, Maintenance...
  description TEXT,
  amount REAL NOT NULL,
  expense_date TEXT DEFAULT (date('now')),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT DEFAULT (datetime('now')),
  payment_status TEXT NOT NULL DEFAULT 'paid',
  payment_reference TEXT
);

-- Optional line items on an expense that represent actual inventory bought
-- (e.g. a kitchen/bakery supplies bill) — recording these here is what lets
-- an expense entry automatically stock the purchased items into Inventory,
-- instead of the two screens being disconnected.
CREATE TABLE IF NOT EXISTS expense_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  expense_id INTEGER NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  raw_material_id INTEGER NOT NULL REFERENCES raw_materials(id),
  qty REAL NOT NULL,
  cost_per_unit REAL NOT NULL DEFAULT 0,
  amount REAL NOT NULL
);

-- ---------- SETTINGS (key/value store: cafe name, logo, theme, language...) ----------
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

-- ---------- DAY CLOSE (end-of-day cash reconciliation, one per calendar date) ----------
CREATE TABLE IF NOT EXISTS day_closes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  close_date TEXT UNIQUE NOT NULL,      -- YYYY-MM-DD
  total_sales REAL NOT NULL DEFAULT 0,  -- expected total from completed orders that date
  expected_cash REAL NOT NULL DEFAULT 0,
  expected_card REAL NOT NULL DEFAULT 0,
  cash_counted REAL NOT NULL DEFAULT 0, -- physically counted cash entered by staff
  variance REAL NOT NULL DEFAULT 0,     -- cash_counted - expected_cash
  orders_count INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  closed_by INTEGER REFERENCES users(id),
  closed_at TEXT DEFAULT (datetime('now'))
);

-- ---------- ACTIVITY LOG (for accountability, sensitive-action tracking) ----------
CREATE TABLE IF NOT EXISTS activity_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id),
  action TEXT NOT NULL,
  detail TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

-- ---------- INDEXES ----------
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_stock_tx_material ON stock_transactions(raw_material_id);
CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date);

-- ---------- HR, ATTENDANCE & PAYROLL ----------
CREATE TABLE IF NOT EXISTS positions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, description TEXT, active INTEGER NOT NULL DEFAULT 1, permission_template_json TEXT NOT NULL DEFAULT '[]', created_at TEXT DEFAULT(datetime('now')), updated_at TEXT DEFAULT(datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_positions_active ON positions(active);

CREATE TABLE IF NOT EXISTS employees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_code TEXT UNIQUE,
  name TEXT NOT NULL,
  father_name TEXT, cnic TEXT, phone TEXT, email TEXT, address TEXT,
  department TEXT, designation TEXT, position_id INTEGER REFERENCES positions(id) ON DELETE SET NULL, join_date TEXT NOT NULL,
  employment_type TEXT NOT NULL DEFAULT 'full-time' CHECK(employment_type IN ('full-time','part-time','contract','intern')),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','inactive','terminated')),
  basic_salary REAL NOT NULL DEFAULT 0,
  monthly_allowances REAL NOT NULL DEFAULT 0, monthly_deductions REAL NOT NULL DEFAULT 0,
  pay_frequency TEXT NOT NULL DEFAULT 'monthly',
  bank_name TEXT, account_no TEXT, notes TEXT,
  daily_rate REAL NOT NULL DEFAULT 0,
  hourly_rate REAL NOT NULL DEFAULT 0,
  overtime_rate REAL NOT NULL DEFAULT 0,
  salary_rate_mode TEXT NOT NULL DEFAULT 'automatic' CHECK(salary_rate_mode IN ('automatic','manual')),
  overtime_multiplier REAL NOT NULL DEFAULT 1,
  working_hours_per_day REAL,
  working_days_per_month REAL,
  break_minutes REAL,
  weekly_off TEXT,
  shift_id INTEGER REFERENCES shifts(id),
  ot_min_threshold REAL NOT NULL DEFAULT 0,
  ot_rounding_minutes INTEGER NOT NULL DEFAULT 0,
  holiday_ot_multiplier REAL NOT NULL DEFAULT 2,
  weekly_off_ot_multiplier REAL NOT NULL DEFAULT 2,
  max_ot_hours_per_day REAL NOT NULL DEFAULT 0,
  salary_effective_date TEXT,
  overtime_rule_id INTEGER REFERENCES overtime_rules(id),
  created_at TEXT DEFAULT(datetime('now')), updated_at TEXT DEFAULT(datetime('now'))
);
CREATE TABLE IF NOT EXISTS shifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE NOT NULL,
  start_time TEXT NOT NULL DEFAULT '09:00', end_time TEXT NOT NULL DEFAULT '18:00',
  grace_minutes INTEGER NOT NULL DEFAULT 0, break_minutes INTEGER NOT NULL DEFAULT 60,
  standard_hours REAL NOT NULL DEFAULT 8, weekly_off TEXT NOT NULL DEFAULT 'Sunday',
  department TEXT, is_default INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT(datetime('now'))
);
CREATE TABLE IF NOT EXISTS holidays (id INTEGER PRIMARY KEY AUTOINCREMENT, holiday_date TEXT UNIQUE NOT NULL, name TEXT NOT NULL, created_by INTEGER REFERENCES users(id), created_at TEXT DEFAULT(datetime('now')));
CREATE TABLE IF NOT EXISTS overtime_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1, minimum_threshold REAL NOT NULL DEFAULT 0,
  rounding_minutes INTEGER NOT NULL DEFAULT 0, multiplier REAL NOT NULL DEFAULT 1,
  normal_hourly_rate REAL NOT NULL DEFAULT 0, overtime_rate REAL NOT NULL DEFAULT 0,
  holiday_multiplier REAL NOT NULL DEFAULT 2, weekly_off_multiplier REAL NOT NULL DEFAULT 2,
  max_hours_per_day REAL NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT(datetime('now'))
);
CREATE TABLE IF NOT EXISTS employee_attendance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  attendance_date TEXT NOT NULL,
  in_time TEXT, out_time TEXT, break_minutes REAL NOT NULL DEFAULT 0,
  total_hours REAL NOT NULL DEFAULT 0, regular_hours REAL NOT NULL DEFAULT 0,
  overtime_hours REAL NOT NULL DEFAULT 0, overtime_amount REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'absent' CHECK(status IN ('present','absent','leave','half_day','late','early_departure','missing_in','missing_out')),
  remarks TEXT, created_by INTEGER REFERENCES users(id), updated_by INTEGER REFERENCES users(id),
  created_at TEXT DEFAULT(datetime('now')), updated_at TEXT DEFAULT(datetime('now')),
  UNIQUE(employee_id,attendance_date)
);
CREATE TABLE IF NOT EXISTS leave_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT, employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  leave_type TEXT NOT NULL DEFAULT 'Annual', start_date TEXT NOT NULL, end_date TEXT NOT NULL,
  days REAL NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','cancelled')),
  reason TEXT, created_by INTEGER REFERENCES users(id), approved_by INTEGER REFERENCES users(id),
  created_at TEXT DEFAULT(datetime('now')), approved_at TEXT
);
CREATE TABLE IF NOT EXISTS employee_advances (
  id INTEGER PRIMARY KEY AUTOINCREMENT, employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  amount REAL NOT NULL CHECK(amount>0), recovered_amount REAL NOT NULL DEFAULT 0, advance_date TEXT NOT NULL DEFAULT(date('now')),
  recovery_per_month REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed')),
  remarks TEXT, created_by INTEGER REFERENCES users(id), created_at TEXT DEFAULT(datetime('now'))
);
CREATE TABLE IF NOT EXISTS payroll_periods (
  id INTEGER PRIMARY KEY AUTOINCREMENT, payroll_month TEXT UNIQUE NOT NULL, period_start TEXT, period_end TEXT, working_days INTEGER NOT NULL DEFAULT 30,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','generated','approved','paid','locked')),
  generated_at TEXT, approved_at TEXT, locked_at TEXT, paid_at TEXT, created_by INTEGER REFERENCES users(id), notes TEXT
);
CREATE TABLE IF NOT EXISTS payroll_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, payroll_period_id INTEGER NOT NULL REFERENCES payroll_periods(id) ON DELETE CASCADE,
  employee_id INTEGER NOT NULL REFERENCES employees(id), basic_salary REAL NOT NULL DEFAULT 0, allowances REAL NOT NULL DEFAULT 0,
  overtime_amount REAL NOT NULL DEFAULT 0, gross_salary REAL NOT NULL DEFAULT 0, absent_deduction REAL NOT NULL DEFAULT 0,
  advance_deduction REAL NOT NULL DEFAULT 0, other_deductions REAL NOT NULL DEFAULT 0, net_salary REAL NOT NULL DEFAULT 0,
  present_days REAL NOT NULL DEFAULT 0, payable_days REAL NOT NULL DEFAULT 0, absent_days REAL NOT NULL DEFAULT 0, leave_days REAL NOT NULL DEFAULT 0, half_days REAL NOT NULL DEFAULT 0,
  overtime_hours REAL NOT NULL DEFAULT 0, regular_hours REAL NOT NULL DEFAULT 0, total_hours REAL NOT NULL DEFAULT 0,
  working_days REAL NOT NULL DEFAULT 0, late_days REAL NOT NULL DEFAULT 0, early_departures REAL NOT NULL DEFAULT 0,
  missing_in REAL NOT NULL DEFAULT 0, missing_out REAL NOT NULL DEFAULT 0, notes TEXT, created_at TEXT DEFAULT(datetime('now')),
  UNIQUE(payroll_period_id,employee_id)
);
CREATE TABLE IF NOT EXISTS payroll_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT, payroll_period_id INTEGER NOT NULL REFERENCES payroll_periods(id) ON DELETE CASCADE,
  payroll_entry_id INTEGER NOT NULL REFERENCES payroll_entries(id) ON DELETE CASCADE,
  item_type TEXT NOT NULL CHECK(item_type IN ('allowance','deduction','overtime','earning')),
  item_name TEXT NOT NULL, amount REAL NOT NULL DEFAULT 0, quantity REAL NOT NULL DEFAULT 1, rate REAL NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS payroll_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT, payroll_period_id INTEGER NOT NULL REFERENCES payroll_periods(id) ON DELETE CASCADE,
  action TEXT NOT NULL, previous_status TEXT, new_status TEXT, changed_by INTEGER REFERENCES users(id), changed_at TEXT DEFAULT(datetime('now')), details TEXT
);

-- Salary payment is intentionally separate from payroll generation. Generated
-- payroll remains unpaid until an authorized user records the actual payment.
CREATE TABLE IF NOT EXISTS salary_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payroll_entry_id INTEGER NOT NULL UNIQUE REFERENCES payroll_entries(id) ON DELETE CASCADE,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  payroll_month TEXT NOT NULL,
  net_salary REAL NOT NULL DEFAULT 0,
  payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK(payment_status IN ('unpaid','paid')),
  payment_date TEXT,
  recorded_at TEXT,
  paid_by INTEGER REFERENCES users(id),
  payment_reference TEXT,
  remarks TEXT,
  expense_id INTEGER UNIQUE REFERENCES expenses(id),
  created_at TEXT DEFAULT(datetime('now')),
  updated_at TEXT DEFAULT(datetime('now'))
);
CREATE TABLE IF NOT EXISTS salary_payment_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  salary_payment_id INTEGER NOT NULL REFERENCES salary_payments(id) ON DELETE CASCADE,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  payroll_month TEXT NOT NULL,
  previous_status TEXT,
  new_status TEXT NOT NULL,
  salary_amount REAL NOT NULL DEFAULT 0,
  payment_date TEXT,
  changed_by INTEGER REFERENCES users(id),
  changed_at TEXT DEFAULT(datetime('now')),
  payment_reference TEXT,
  remarks TEXT
);
CREATE INDEX IF NOT EXISTS idx_salary_payments_month ON salary_payments(payroll_month);
CREATE INDEX IF NOT EXISTS idx_salary_payments_employee ON salary_payments(employee_id);
CREATE INDEX IF NOT EXISTS idx_salary_payment_audit_entry ON salary_payment_audit(salary_payment_id);
CREATE INDEX IF NOT EXISTS idx_employee_attendance_date ON employee_attendance(attendance_date);
CREATE INDEX IF NOT EXISTS idx_employee_attendance_employee ON employee_attendance(employee_id);
CREATE INDEX IF NOT EXISTS idx_leave_employee ON leave_records(employee_id,start_date);
CREATE INDEX IF NOT EXISTS idx_payroll_entries_period ON payroll_entries(payroll_period_id);
CREATE INDEX IF NOT EXISTS idx_payroll_items_entry ON payroll_items(payroll_entry_id);

-- ---------- CONFIGURABLE EMPLOYEE ROLES & PERMISSIONS ----------
CREATE TABLE IF NOT EXISTS roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, description TEXT,
  is_system INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at TEXT DEFAULT(datetime('now'))
);
CREATE TABLE IF NOT EXISTS role_permissions (role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE, permission TEXT NOT NULL, PRIMARY KEY(role_id,permission));
CREATE TABLE IF NOT EXISTS employee_roles (employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE, role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE RESTRICT, PRIMARY KEY(employee_id,role_id));
CREATE TABLE IF NOT EXISTS employee_permission_overrides (employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE, permission TEXT NOT NULL, allowed INTEGER NOT NULL CHECK(allowed IN(0,1)), updated_by INTEGER REFERENCES users(id), updated_at TEXT DEFAULT(datetime('now')), PRIMARY KEY(employee_id,permission));
CREATE INDEX IF NOT EXISTS idx_employee_roles_role ON employee_roles(role_id);
CREATE INDEX IF NOT EXISTS idx_employee_overrides_employee ON employee_permission_overrides(employee_id);
