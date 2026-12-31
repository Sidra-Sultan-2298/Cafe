// db/seed.js — run once with `npm run seed`
// Creates default users, cafe branding/settings, sample categories/products,
// raw materials, a locked recipe example, and a few tables.

const bcrypt = require('bcryptjs');
const db = require('./index');
const { seedRoles } = require('../permissions');

function upsertSetting(key, value) {
  db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(key, String(value));
}

seedRoles();

// ---- 1. Cafe branding / settings ----
upsertSetting('cafe_name', 'The Common Grounds');
upsertSetting('cafe_tagline', 'Good coffee. Good company.');
upsertSetting('cafe_address', '12 Mall Road, Lahore');
upsertSetting('cafe_phone', '+92 300 1234567');
upsertSetting('cafe_logo', ''); // base64 or url, set from Settings screen
upsertSetting('theme', 'light');
upsertSetting('language', 'en');
upsertSetting('receipt_footer', 'Thank you for visiting The Common Grounds!');
upsertSetting('currency_symbol', 'Rs.');

// ---- 2. Users ----
const userCount = db.prepare('SELECT COUNT(*) c FROM users').get().c;
if (userCount === 0) {
  const insertUser = db.prepare(
    `INSERT INTO users (name, username, password_hash, role) VALUES (?, ?, ?, ?)`
  );
  insertUser.run('Admin', 'admin', bcrypt.hashSync('admin123', 8), 'admin');
  db.prepare("UPDATE users SET is_super_admin=1 WHERE username='admin'").run();
  insertUser.run('Cashier', 'cashier', bcrypt.hashSync('cashier123', 8), 'cashier');
  insertUser.run('Kitchen', 'kitchen', bcrypt.hashSync('kitchen123', 8), 'kitchen');
  console.log('Created default users: admin/admin123, cashier/cashier123, kitchen/kitchen123');
}

// ---- 3. Categories & Products ----
const catCount = db.prepare('SELECT COUNT(*) c FROM categories').get().c;
if (catCount === 0) {
  const insCat = db.prepare('INSERT INTO categories (name, sort_order) VALUES (?, ?)');
  const catIds = {};
  ['Hot Bar', 'Cold Bar', 'Kitchen', 'Bakery'].forEach((name, i) => {
    const info = insCat.run(name, i);
    catIds[name] = info.lastInsertRowid;
  });

  // Raw materials
  const insRM = db.prepare(
    `INSERT INTO raw_materials (name, unit, opening_stock, current_stock, reorder_level, cost_per_unit)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  const rm = {};
  const rawMaterials = [
    ['Coffee Beans', 'g', 5000, 5000, 500, 3],
    ['Milk', 'ml', 10000, 10000, 2000, 0.15],
    ['Paper Cup (Regular)', 'pcs', 200, 200, 50, 8],
    ['Sugar', 'g', 5000, 5000, 500, 0.2],
    ['Chocolate Syrup', 'ml', 2000, 2000, 300, 1.2],
    ['Bread Slice', 'pcs', 100, 100, 20, 15],
    ['Cheese Slice', 'pcs', 100, 100, 20, 25],
  ];
  rawMaterials.forEach(([name, unit, opening, current, reorder, cost]) => {
    const info = insRM.run(name, unit, opening, current, reorder, cost);
    rm[name] = info.lastInsertRowid;
    db.prepare(
      `INSERT INTO stock_transactions (raw_material_id, type, qty, ref_type, note) VALUES (?, 'opening', ?, 'manual', 'Initial opening stock')`
    ).run(info.lastInsertRowid, opening);
  });

  // Products
  const insProd = db.prepare(
    `INSERT INTO products (name, category_id, price, cost, is_active) VALUES (?, ?, ?, ?, 1)`
  );
  const cappuccino = insProd.run('Cappuccino', catIds['Hot Bar'], 450, 0).lastInsertRowid;
  const latte = insProd.run('Cafe Latte', catIds['Hot Bar'], 480, 0).lastInsertRowid;
  const coldCoffee = insProd.run('Iced Chocolate Mocha', catIds['Cold Bar'], 550, 0).lastInsertRowid;
  const grilledCheese = insProd.run('Grilled Cheese Sandwich', catIds['Kitchen'], 500, 0).lastInsertRowid;

  // Recipe example given in the spec: 1 Cappuccino = 18g Coffee, 200ml Milk, 1 Cup — LOCKED
  const recCap = db.prepare('INSERT INTO recipes (product_id, is_locked) VALUES (?, 1)').run(cappuccino).lastInsertRowid;
  const insRI = db.prepare('INSERT INTO recipe_items (recipe_id, raw_material_id, qty) VALUES (?, ?, ?)');
  insRI.run(recCap, rm['Coffee Beans'], 18);
  insRI.run(recCap, rm['Milk'], 200);
  insRI.run(recCap, rm['Paper Cup (Regular)'], 1);

  const recLatte = db.prepare('INSERT INTO recipes (product_id, is_locked) VALUES (?, 1)').run(latte).lastInsertRowid;
  insRI.run(recLatte, rm['Coffee Beans'], 16);
  insRI.run(recLatte, rm['Milk'], 220);
  insRI.run(recLatte, rm['Paper Cup (Regular)'], 1);

  const recMocha = db.prepare('INSERT INTO recipes (product_id, is_locked) VALUES (?, 0)').run(coldCoffee).lastInsertRowid;
  insRI.run(recMocha, rm['Coffee Beans'], 15);
  insRI.run(recMocha, rm['Milk'], 180);
  insRI.run(recMocha, rm['Chocolate Syrup'], 30);
  insRI.run(recMocha, rm['Paper Cup (Regular)'], 1);

  const recSandwich = db.prepare('INSERT INTO recipes (product_id, is_locked) VALUES (?, 0)').run(grilledCheese).lastInsertRowid;
  insRI.run(recSandwich, rm['Bread Slice'], 2);
  insRI.run(recSandwich, rm['Cheese Slice'], 2);

  console.log('Seeded categories, products, raw materials, and example recipes.');
}

// ---- 4. Tables (floor plan) ----
const tableCount = db.prepare('SELECT COUNT(*) c FROM floor_tables').get().c;
if (tableCount === 0) {
  const insT = db.prepare('INSERT INTO floor_tables (name, floor, capacity, pos_x, pos_y) VALUES (?, ?, ?, ?, ?)');
  for (let i = 1; i <= 8; i++) {
    insT.run(`T${i}`, 'Main Floor', i <= 4 ? 2 : 4, ((i - 1) % 4) * 120 + 20, Math.floor((i - 1) / 4) * 120 + 20);
  }
  console.log('Seeded 8 floor tables.');
}

db.prepare("UPDATE users SET is_super_admin=1 WHERE role='admin'").run();
console.log('Seeding complete.');

// ---- 5. HR defaults ----
const shift = db.prepare('SELECT id FROM shifts WHERE is_default=1 LIMIT 1').get();
if (!shift) db.prepare(`INSERT INTO shifts(name,start_time,end_time,grace_minutes,break_minutes,standard_hours,weekly_off,is_default,active) VALUES('General Shift','09:00','18:00',15,60,8,'Sunday',1,1)`).run();
if (!db.prepare('SELECT id FROM overtime_rules LIMIT 1').get()) db.prepare(`INSERT INTO overtime_rules(name,enabled,minimum_threshold,rounding_minutes,multiplier,normal_hourly_rate,overtime_rate,holiday_multiplier,weekly_off_multiplier,max_hours_per_day,active) VALUES('Default OT Rule',1,0,0,1,0,0,2,2,0,1)`).run();
upsertSetting('hr_standard_hours_per_day', settingValue('hr_standard_hours_per_day', 8));
upsertSetting('hr_break_minutes', settingValue('hr_break_minutes', 60));
upsertSetting('hr_weekly_off', settingValue('hr_weekly_off', 'Sunday'));
function settingValue(key, fallback){ const r=db.prepare('SELECT value FROM settings WHERE key=?').get(key); return r?.value ?? fallback; }
