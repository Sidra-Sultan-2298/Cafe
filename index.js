// db/index.js
// Opens (or creates) the SQLite database file and applies the schema.
// better-sqlite3 is synchronous — perfect for a single-till offline POS,
// no async complexity, no network dependency (works fully offline).

const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

// DATA_DIR can be overridden (used by the automated test suite so tests run
// against a throwaway database and never touch real business data).
const DATA_DIR = process.env.CG_DATA_DIR || path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = path.join(DATA_DIR, 'cafe.db');
const db = new Database(DB_PATH);

db.pragma('journal_mode = WAL'); // better durability + concurrent reads while writing
db.pragma('foreign_keys = ON');

const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
db.exec(schema);

// Migrate legacy HR tables whose old CHECK constraints did not include the
// new attendance/payroll states. SQLite cannot ALTER a CHECK constraint, so
// rebuild only these small HR tables while preserving their existing rows.
function tableSql(table) {
  return db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(table)?.sql || '';
}
function rebuildAttendanceIfLegacy() {
  const sql = tableSql('employee_attendance');
  if (!sql || !sql.includes("'missing_in'") || !sql.includes('in_time')) {
    db.pragma('foreign_keys = OFF');
    db.exec(`CREATE TABLE IF NOT EXISTS employee_attendance_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT, employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      attendance_date TEXT NOT NULL, in_time TEXT, out_time TEXT, break_minutes REAL NOT NULL DEFAULT 0,
      total_hours REAL NOT NULL DEFAULT 0, regular_hours REAL NOT NULL DEFAULT 0, overtime_hours REAL NOT NULL DEFAULT 0,
      overtime_amount REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'absent' CHECK(status IN ('present','absent','leave','half_day','late','early_departure','missing_in','missing_out')),
      remarks TEXT, created_by INTEGER REFERENCES users(id), updated_by INTEGER REFERENCES users(id), created_at TEXT DEFAULT(datetime('now')), updated_at TEXT DEFAULT(datetime('now')),
      UNIQUE(employee_id,attendance_date)
    );`);
    const cols=db.prepare('PRAGMA table_info(employee_attendance)').all().map(x=>x.name);
    const pick=(c, fallback)=>cols.includes(c)?c:fallback;
    db.exec(`INSERT INTO employee_attendance_new(id,employee_id,attendance_date,status,overtime_hours,remarks,created_by,created_at)
      SELECT id,employee_id,attendance_date,status,overtime_hours,remarks,created_by,created_at FROM employee_attendance`);
    db.exec('DROP TABLE employee_attendance; ALTER TABLE employee_attendance_new RENAME TO employee_attendance;');
    db.pragma('foreign_keys = ON');
  }
}
function rebuildPayrollPeriodsIfLegacy() {
  const sql=tableSql('payroll_periods');
  if (sql && sql.includes("'finalized'") && !sql.includes("'generated'")) {
    db.pragma('foreign_keys = OFF');
    db.exec(`CREATE TABLE payroll_periods_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT, payroll_month TEXT UNIQUE NOT NULL, working_days INTEGER NOT NULL DEFAULT 30,
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','generated','approved','paid','locked')),
      generated_at TEXT, approved_at TEXT, locked_at TEXT, paid_at TEXT, created_by INTEGER REFERENCES users(id), notes TEXT
    );
    INSERT INTO payroll_periods_new(id,payroll_month,working_days,status,generated_at,paid_at,created_by,notes)
      SELECT id,payroll_month,working_days,CASE WHEN status='finalized' THEN 'approved' ELSE status END,generated_at,paid_at,created_by,notes FROM payroll_periods;
    DROP TABLE payroll_periods;
    ALTER TABLE payroll_periods_new RENAME TO payroll_periods;`);
    db.pragma('foreign_keys = ON');
  }
}
rebuildAttendanceIfLegacy();
rebuildPayrollPeriodsIfLegacy();

// ---------------------------------------------------------------------
// Lightweight migrations: schema.sql only CREATEs new tables/columns for
// fresh databases. For a database that already existed before an update,
// CREATE TABLE IF NOT EXISTS won't add new columns to an existing table —
// so we check for them here and ALTER TABLE if missing. This lets updates
// ship without anyone losing their existing orders/inventory/etc.
// ---------------------------------------------------------------------
function ensureColumn(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}
ensureColumn('orders', 'cancelled_by', 'INTEGER REFERENCES users(id)');
ensureColumn('orders', 'cancelled_at', 'TEXT');
ensureColumn('orders', 'cancel_reason', 'TEXT');
ensureColumn('users', 'employee_id', 'INTEGER REFERENCES employees(id)');
ensureColumn('users', 'is_super_admin', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('employees', 'position_id', 'INTEGER');
ensureColumn('employees', 'daily_rate', 'REAL NOT NULL DEFAULT 0');
ensureColumn('employees', 'hourly_rate', 'REAL NOT NULL DEFAULT 0');
ensureColumn('employees', 'overtime_rate', 'REAL NOT NULL DEFAULT 0');
ensureColumn('employees', 'salary_rate_mode', "TEXT NOT NULL DEFAULT 'automatic'");
ensureColumn('employees', 'overtime_multiplier', 'REAL NOT NULL DEFAULT 1');
ensureColumn('employees', 'working_hours_per_day', 'REAL');
ensureColumn('employees', 'working_days_per_month', 'REAL');
ensureColumn('employees', 'break_minutes', 'REAL');
ensureColumn('employees', 'weekly_off', 'TEXT');
ensureColumn('employees', 'shift_id', 'INTEGER');
ensureColumn('employees', 'ot_min_threshold', 'REAL NOT NULL DEFAULT 0');
ensureColumn('employees', 'ot_rounding_minutes', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('employees', 'holiday_ot_multiplier', 'REAL NOT NULL DEFAULT 2');
ensureColumn('employees', 'weekly_off_ot_multiplier', 'REAL NOT NULL DEFAULT 2');
ensureColumn('employees', 'max_ot_hours_per_day', 'REAL NOT NULL DEFAULT 0');
ensureColumn('employees', 'salary_effective_date', 'TEXT');
ensureColumn('employees', 'overtime_rule_id', 'INTEGER');
ensureColumn('employees', 'monthly_allowances', 'REAL NOT NULL DEFAULT 0');
ensureColumn('employees', 'monthly_deductions', 'REAL NOT NULL DEFAULT 0');
ensureColumn('employees', 'pay_frequency', "TEXT NOT NULL DEFAULT 'monthly'");
ensureColumn('payroll_entries', 'payable_days', 'REAL NOT NULL DEFAULT 0');
ensureColumn('payroll_entries', 'allowances', 'REAL NOT NULL DEFAULT 0');
ensureColumn('payroll_entries', 'notes', 'TEXT');
ensureColumn('payroll_periods', 'notes', 'TEXT');
ensureColumn('payroll_periods', 'period_start', 'TEXT');
ensureColumn('payroll_periods', 'period_end', 'TEXT');
db.prepare("UPDATE payroll_periods SET period_start=COALESCE(period_start, payroll_month||'-01'), period_end=COALESCE(period_end, payroll_month||'-'||printf('%02d', CAST(strftime('%d', date(payroll_month||'-01','+1 month','-1 day')) AS INTEGER))) WHERE payroll_month IS NOT NULL").run();
ensureColumn('payroll_periods', 'generated_at', 'TEXT');
ensureColumn('payroll_periods', 'approved_at', 'TEXT');
ensureColumn('payroll_periods', 'locked_at', 'TEXT');
ensureColumn('payroll_periods', 'paid_at', 'TEXT');
ensureColumn('payroll_periods', 'created_by', 'INTEGER');
ensureColumn('employee_attendance', 'in_time', 'TEXT');
ensureColumn('employee_attendance', 'out_time', 'TEXT');
ensureColumn('employee_attendance', 'break_minutes', 'REAL NOT NULL DEFAULT 0');
ensureColumn('employee_attendance', 'total_hours', 'REAL NOT NULL DEFAULT 0');
ensureColumn('employee_attendance', 'regular_hours', 'REAL NOT NULL DEFAULT 0');
ensureColumn('employee_attendance', 'overtime_amount', 'REAL NOT NULL DEFAULT 0');
ensureColumn('employee_attendance', 'updated_by', 'INTEGER');
ensureColumn('employee_attendance', 'updated_at', 'TEXT');
db.prepare("UPDATE users SET is_super_admin=1 WHERE role='admin'").run();
db.exec(`CREATE TABLE IF NOT EXISTS salary_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT, payroll_entry_id INTEGER NOT NULL UNIQUE REFERENCES payroll_entries(id) ON DELETE CASCADE,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE, payroll_month TEXT NOT NULL, net_salary REAL NOT NULL DEFAULT 0,
  payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK(payment_status IN ('unpaid','paid')), payment_date TEXT, recorded_at TEXT, paid_by INTEGER REFERENCES users(id),
  payment_reference TEXT, remarks TEXT, expense_id INTEGER UNIQUE REFERENCES expenses(id), created_at TEXT DEFAULT(datetime('now')), updated_at TEXT DEFAULT(datetime('now'))
);
CREATE TABLE IF NOT EXISTS salary_payment_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT, salary_payment_id INTEGER NOT NULL REFERENCES salary_payments(id) ON DELETE CASCADE, employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  payroll_month TEXT NOT NULL, previous_status TEXT, new_status TEXT NOT NULL, salary_amount REAL NOT NULL DEFAULT 0, payment_date TEXT, changed_by INTEGER REFERENCES users(id),
  changed_at TEXT DEFAULT(datetime('now')), payment_reference TEXT, remarks TEXT
);
CREATE INDEX IF NOT EXISTS idx_salary_payments_month ON salary_payments(payroll_month);
CREATE INDEX IF NOT EXISTS idx_salary_payments_employee ON salary_payments(employee_id);
CREATE INDEX IF NOT EXISTS idx_salary_payment_audit_entry ON salary_payment_audit(salary_payment_id);`);
db.exec(`CREATE TABLE IF NOT EXISTS positions (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, description TEXT, active INTEGER NOT NULL DEFAULT 1, permission_template_json TEXT NOT NULL DEFAULT '[]', created_at TEXT DEFAULT(datetime('now')), updated_at TEXT DEFAULT(datetime('now')));`);
ensureColumn('expenses', 'payment_status', "TEXT NOT NULL DEFAULT 'paid'");
ensureColumn('expenses', 'payment_reference', 'TEXT');
ensureColumn('salary_payments', 'recorded_at', 'TEXT');
// Roles/permission tables are additive and are created by schema.sql above.
// Existing installations keep their data and are upgraded in place.

module.exports = db;
module.exports.DB_PATH = DB_PATH;
module.exports.DATA_DIR = DATA_DIR;

// HR & Payroll is an additive module. These migrations are intentionally
// isolated from the existing cafe tables so upgrading never changes POS,
// inventory, recipes, orders, or reporting data.
// (Fresh databases get these from schema.sql; existing databases get them
// through CREATE TABLE IF NOT EXISTS above when this file is loaded.)
