// routes/reports.js — Reports & Dashboard (features 5, 12) + Excel/PDF export (feature 6)
const express = require('express');
const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');
const db = require('../db');
const { authRequired, allowRoles } = require('../middleware/auth');
const router = express.Router();

const todayStr = () => new Date().toISOString().slice(0, 10);
const cafeName = () => (db.prepare("SELECT value FROM settings WHERE key='cafe_name'").get() || {}).value || 'The Common Grounds';

// ---------------------------------------------------------------------
// Data builders — each returns { title, columns:[{key,label}], rows:[], summary:[{label,value}] }
// ---------------------------------------------------------------------
function dailySalesReport(date) {
  date = date || todayStr();
  const orders = db.prepare(
    `SELECT * FROM orders WHERE status = 'completed' AND date(completed_at) = ?`
  ).all(date);

  const totalSales = orders.reduce((s, o) => s + o.total, 0);
  const cash = orders.reduce((s, o) => s + (o.cash_amount || 0), 0);
  const card = orders.reduce((s, o) => s + (o.card_amount || 0), 0);

  const itemWise = db.prepare(
    `SELECT oi.product_name, SUM(oi.qty) AS qty, SUM(oi.qty * oi.rate) AS total
     FROM order_items oi JOIN orders o ON o.id = oi.order_id
     WHERE o.status = 'completed' AND date(o.completed_at) = ?
     GROUP BY oi.product_name ORDER BY total DESC`
  ).all(date);

  return {
    title: `Daily Sale Report — ${date}`,
    columns: [
      { key: 'product_name', label: 'Item' },
      { key: 'qty', label: 'Qty Sold' },
      { key: 'total', label: 'Total Sales' },
    ],
    rows: itemWise,
    summary: [
      { label: 'Total Orders', value: orders.length },
      { label: 'Total Sales', value: totalSales.toFixed(2) },
      { label: 'Cash Received', value: cash.toFixed(2) },
      { label: 'Card Received', value: card.toFixed(2) },
    ],
  };
}

function monthlySalesReport(month) {
  month = month || todayStr().slice(0, 7); // YYYY-MM
  const rows = db.prepare(
    `SELECT date(completed_at) AS day, SUM(total) AS total, COUNT(*) AS orders
     FROM orders WHERE status='completed' AND strftime('%Y-%m', completed_at) = ?
     GROUP BY day ORDER BY day`
  ).all(month);
  const totalSales = rows.reduce((s, r) => s + r.total, 0);
  return {
    title: `Monthly Sale Report — ${month}`,
    columns: [
      { key: 'day', label: 'Date' },
      { key: 'orders', label: 'Orders' },
      { key: 'total', label: 'Sales' },
    ],
    rows,
    summary: [
      { label: 'Total Orders', value: rows.reduce((s, r) => s + r.orders, 0) },
      { label: 'Total Sales', value: totalSales.toFixed(2) },
    ],
    chart: rows.map((r) => ({ x: r.day, y: r.total })),
  };
}

function salaryReport(q={}) {
  const month = q.month && /^\d{4}-\d{2}$/.test(String(q.month)) ? String(q.month) : '';
  const year = q.year && /^\d{4}$/.test(String(q.year)) ? String(q.year) : '';
  const from = q.from && /^\d{4}-\d{2}-\d{2}$/.test(String(q.from)) ? String(q.from) : '';
  const to = q.to && /^\d{4}-\d{2}-\d{2}$/.test(String(q.to)) ? String(q.to) : '';
  const paymentFrom = q.payment_from && /^\d{4}-\d{2}-\d{2}$/.test(String(q.payment_from)) ? String(q.payment_from) : '';
  const paymentTo = q.payment_to && /^\d{4}-\d{2}-\d{2}$/.test(String(q.payment_to)) ? String(q.payment_to) : '';
  let sql=`SELECT pp.payroll_month month,e.employee_code employee_id,e.name employee_name,
    COALESCE(pos.name,e.designation) position,e.department,p.basic_salary,p.overtime_amount,
    p.gross_salary,p.absent_deduction,p.advance_deduction,p.other_deductions,p.net_salary,
    COALESCE(sp.payment_status,'unpaid') payment_status,sp.payment_date,u.name paid_by
    FROM payroll_entries p JOIN payroll_periods pp ON pp.id=p.payroll_period_id JOIN employees e ON e.id=p.employee_id
    LEFT JOIN positions pos ON pos.id=e.position_id LEFT JOIN salary_payments sp ON sp.payroll_entry_id=p.id
    LEFT JOIN users u ON u.id=sp.paid_by WHERE 1=1`;
  const a=[];
  if(month){sql+=' AND pp.payroll_month=?';a.push(month);} if(year){sql+=' AND substr(pp.payroll_month,1,4)=?';a.push(year);}
  if(from){sql+=' AND pp.payroll_month>=substr(?,1,7)';a.push(from);} if(to){sql+=' AND pp.payroll_month<=substr(?,1,7)';a.push(to);}
  if(paymentFrom){sql+=' AND sp.payment_date>=?';a.push(paymentFrom);} if(paymentTo){sql+=' AND sp.payment_date<=?';a.push(paymentTo);}
  if(q.employee_id){sql+=' AND e.id=?';a.push(Number(q.employee_id));} if(q.department){sql+=' AND e.department=?';a.push(q.department);} if(q.position_id){sql+=' AND e.position_id=?';a.push(Number(q.position_id));}
  if(['paid','unpaid'].includes(q.status)){sql+=' AND COALESCE(sp.payment_status,\'unpaid\')=?';a.push(q.status);}
  sql+=' ORDER BY pp.payroll_month,e.name';
  const rows=db.prepare(sql).all(...a).map(r=>({...r,
    basic_salary:Number(r.basic_salary||0),overtime_amount:Number(r.overtime_amount||0),gross_salary:Number(r.gross_salary||0),
    deductions:Number(r.absent_deduction||0)+Number(r.advance_deduction||0)+Number(r.other_deductions||0),net_salary:Number(r.net_salary||0),payment_status:r.payment_status==='paid'?'Paid':'Unpaid',paid_by:r.paid_by||''
  }));
  const totalPayroll=rows.reduce((n,r)=>n+r.net_salary,0), totalPaid=rows.filter(r=>r.payment_status==='Paid').reduce((n,r)=>n+r.net_salary,0);
  return {title:`Salary Report${month?` — ${month}`:''}`,columns:[
    {key:'month',label:'Month'},{key:'employee_id',label:'Employee ID'},{key:'employee_name',label:'Employee Name'},{key:'position',label:'Position'},{key:'department',label:'Department'},
    {key:'basic_salary',label:'Basic Salary'},{key:'overtime_amount',label:'Overtime'},{key:'gross_salary',label:'Gross Salary'},{key:'deductions',label:'Deductions'},
    {key:'net_salary',label:'Net Salary'},{key:'payment_status',label:'Payment Status'},{key:'payment_date',label:'Payment Date'},{key:'paid_by',label:'Paid By'}
  ],rows,summary:[
    {label:'Total Employees',value:new Set(rows.map(r=>r.employee_id)).size},{label:'Total Payroll',value:totalPayroll.toFixed(2)},
    {label:'Total Paid',value:totalPaid.toFixed(2)},{label:'Total Unpaid',value:(totalPayroll-totalPaid).toFixed(2)},{label:'Total Salary Expense',value:totalPaid.toFixed(2)}
  ]};
}

function expenseReport(from, to) {
  from = from || todayStr().slice(0, 8) + '01';
  to = to || todayStr();
  const rows = db.prepare(
    `SELECT category, SUM(amount) AS total, COUNT(*) AS entries FROM expenses
     WHERE expense_date BETWEEN ? AND ? GROUP BY category ORDER BY total DESC`
  ).all(from, to);
  const totalExpense = rows.reduce((s, r) => s + r.total, 0);
  return {
    title: `Expense Report — ${from} to ${to}`,
    columns: [
      { key: 'category', label: 'Category' },
      { key: 'entries', label: 'Entries' },
      { key: 'total', label: 'Amount' },
    ],
    rows,
    summary: [{ label: 'Total Expenses', value: totalExpense.toFixed(2) }],
  };
}

function profitReport(from, to) {
  from = from || todayStr().slice(0, 8) + '01';
  to = to || todayStr();
  const sales = db.prepare(
    `SELECT COALESCE(SUM(total),0) AS s FROM orders WHERE status='completed' AND date(completed_at) BETWEEN ? AND ?`
  ).get(from, to).s;
  // Cost of goods sold — sum of recipe cost at time of sale (approx via current cost_per_unit)
  const cogs = db.prepare(
    `SELECT COALESCE(SUM(st.qty * rm.cost_per_unit),0) AS c
     FROM stock_transactions st JOIN raw_materials rm ON rm.id = st.raw_material_id
     WHERE st.type = 'sale' AND date(st.created_at) BETWEEN ? AND ?`
  ).get(from, to).c;
  // Expenses that are actually inventory purchases (recorded with items —
  // see routes/expenses.js) are deliberately excluded here: that cost is
  // already captured above as Cost of Goods Sold at the moment the item is
  // actually used in a sale. Counting it here too would double-count it.
  const expenses = db.prepare(
    `SELECT COALESCE(SUM(amount),0) AS e FROM expenses
     WHERE expense_date BETWEEN ? AND ?
     AND id NOT IN (SELECT DISTINCT expense_id FROM expense_items)`
  ).get(from, to).e;
  const grossProfit = sales - cogs;
  const netProfit = grossProfit - expenses;
  return {
    title: `Sale vs Expense Profit Report — ${from} to ${to}`,
    columns: [
      { key: 'label', label: 'Metric' },
      { key: 'value', label: 'Amount' },
    ],
    rows: [
      { label: 'Total Sales', value: sales.toFixed(2) },
      { label: 'Cost of Goods Sold (est.)', value: cogs.toFixed(2) },
      { label: 'Gross Profit', value: grossProfit.toFixed(2) },
      { label: 'Total Expenses', value: expenses.toFixed(2) },
      { label: 'Net Profit', value: netProfit.toFixed(2) },
    ],
    summary: [
      { label: 'Net Profit', value: netProfit.toFixed(2) },
      { label: 'Total Sales', value: sales.toFixed(2) },
    ],
  };
}

// Closing Inventory Stock — a full audit reconciliation per raw material:
// Opening Stock (as of start of range) + Stock In - Used in Sales - Wastage
// - Stock Out - Adjustments = Expected Closing, compared against the live
// Actual Closing so staff/owners can spot discrepancies to investigate.
function closingStockReport(from, to) {
  from = from || todayStr().slice(0, 8) + '01';
  to = to || todayStr();

  const rows = db.prepare(
    `WITH pre AS (
       SELECT raw_material_id,
         SUM(CASE WHEN type IN ('opening','in','purchase') THEN qty
                  WHEN type IN ('out','wastage','sale','adjustment') THEN -qty
                  ELSE 0 END) AS opening_stock
       FROM stock_transactions WHERE date(created_at) < ?
       GROUP BY raw_material_id
     ),
     during AS (
       SELECT raw_material_id,
         SUM(CASE WHEN type IN ('opening','in','purchase') THEN qty ELSE 0 END) AS stock_in,
         SUM(CASE WHEN type = 'sale' THEN qty ELSE 0 END) AS used_in_sales,
         SUM(CASE WHEN type = 'wastage' THEN qty ELSE 0 END) AS wastage,
         SUM(CASE WHEN type = 'out' THEN qty ELSE 0 END) AS stock_out,
         SUM(CASE WHEN type = 'adjustment' THEN qty ELSE 0 END) AS adjustments
       FROM stock_transactions WHERE date(created_at) BETWEEN ? AND ?
       GROUP BY raw_material_id
     )
     SELECT rm.name, rm.unit, rm.cost_per_unit, rm.current_stock AS actual_closing,
            COALESCE(pre.opening_stock, 0) AS opening_stock,
            COALESCE(during.stock_in, 0) AS stock_in,
            COALESCE(during.used_in_sales, 0) AS used_in_sales,
            COALESCE(during.wastage, 0) AS wastage,
            COALESCE(during.stock_out, 0) AS stock_out,
            COALESCE(during.adjustments, 0) AS adjustments
     FROM raw_materials rm
     LEFT JOIN pre ON pre.raw_material_id = rm.id
     LEFT JOIN during ON during.raw_material_id = rm.id
     ORDER BY rm.name`
  ).all(from, from, to);

  const withCalc = rows.map((r) => {
    const expected_closing = r.opening_stock + r.stock_in - r.used_in_sales - r.wastage - r.stock_out - r.adjustments;
    const variance = r.actual_closing - expected_closing;
    return {
      ...r,
      opening_stock: r.opening_stock.toFixed(2),
      stock_in: r.stock_in.toFixed(2),
      used_in_sales: r.used_in_sales.toFixed(2),
      wastage: r.wastage.toFixed(2),
      stock_out: r.stock_out.toFixed(2),
      adjustments: r.adjustments.toFixed(2),
      expected_closing: expected_closing.toFixed(2),
      actual_closing: r.actual_closing.toFixed(2),
      variance: variance.toFixed(2),
      stock_value: (r.actual_closing * r.cost_per_unit).toFixed(2),
    };
  });

  const totalValue = withCalc.reduce((s, r) => s + Number(r.stock_value), 0);
  const flagged = withCalc.filter((r) => Math.abs(Number(r.variance)) > 0.001).length;
  const isToday = to === todayStr();

  return {
    title: `Closing Inventory Stock Report (Audit) — ${from} to ${to}`,
    columns: [
      { key: 'name', label: 'Item' },
      { key: 'unit', label: 'Unit' },
      { key: 'opening_stock', label: 'Opening' },
      { key: 'stock_in', label: 'Stock In (incl. Opening)' },
      { key: 'used_in_sales', label: 'Used in Sales' },
      { key: 'wastage', label: 'Wastage' },
      { key: 'stock_out', label: 'Stock Out' },
      { key: 'adjustments', label: 'Adjustments' },
      { key: 'expected_closing', label: 'Expected Closing' },
      { key: 'actual_closing', label: isToday ? 'Actual Closing (now)' : 'Actual Closing (live, not historical)' },
      { key: 'variance', label: 'Variance' },
    ],
    rows: withCalc,
    summary: [
      { label: 'Total Stock Value', value: totalValue.toFixed(2) },
      { label: 'Items with Variance', value: flagged },
    ],
  };
}

function topSellingReport(from, to, limit) {
  from = from || todayStr().slice(0, 8) + '01';
  to = to || todayStr();
  limit = limit || 20;
  const rows = db.prepare(
    `SELECT oi.product_name, SUM(oi.qty) AS qty_sold, SUM(oi.qty * oi.rate) AS revenue
     FROM order_items oi JOIN orders o ON o.id = oi.order_id
     WHERE o.status = 'completed' AND date(o.completed_at) BETWEEN ? AND ?
     GROUP BY oi.product_name ORDER BY qty_sold DESC LIMIT ?`
  ).all(from, to, limit);
  return {
    title: `Top Selling Items — ${from} to ${to}`,
    columns: [
      { key: 'product_name', label: 'Item' },
      { key: 'qty_sold', label: 'Qty Sold' },
      { key: 'revenue', label: 'Revenue' },
    ],
    rows,
    summary: [],
  };
}

// Category-wise profit — e.g. Kitchen vs Cold Bar vs Bakery. Groups every
// product's category and nets its sales against its recipe-based cost.
function categoryProfitReport(from, to) {
  from = from || todayStr().slice(0, 8) + '01';
  to = to || todayStr();
  const rows = db.prepare(
    `SELECT COALESCE(c.name, 'Uncategorized') AS category,
            SUM(oi.qty * oi.rate) AS revenue,
            SUM(oi.qty * COALESCE(rc.cost, 0)) AS cost,
            SUM(oi.qty * oi.rate) - SUM(oi.qty * COALESCE(rc.cost, 0)) AS profit,
            SUM(oi.qty) AS qty_sold
     FROM order_items oi
     JOIN orders o ON o.id = oi.order_id
     JOIN products p ON p.id = oi.product_id
     LEFT JOIN categories c ON c.id = p.category_id
     LEFT JOIN (
       SELECT r.product_id, SUM(ri.qty * rm.cost_per_unit) AS cost
       FROM recipes r JOIN recipe_items ri ON ri.recipe_id = r.id
       JOIN raw_materials rm ON rm.id = ri.raw_material_id
       WHERE r.variant_id IS NULL
       GROUP BY r.product_id
     ) rc ON rc.product_id = oi.product_id
     WHERE o.status = 'completed' AND date(o.completed_at) BETWEEN ? AND ?
     GROUP BY category ORDER BY profit DESC`
  ).all(from, to);

  const totalRevenue = rows.reduce((s, r) => s + r.revenue, 0);
  const totalCost = rows.reduce((s, r) => s + r.cost, 0);
  const totalProfit = rows.reduce((s, r) => s + r.profit, 0);

  return {
    title: `Category-wise Profit (e.g. Kitchen / Cold Bar / Bakery) — ${from} to ${to}`,
    columns: [
      { key: 'category', label: 'Category' },
      { key: 'qty_sold', label: 'Qty Sold' },
      { key: 'revenue', label: 'Sales' },
      { key: 'cost', label: 'Cost (COGS)' },
      { key: 'profit', label: 'Gross Profit' },
    ],
    rows: rows.map((r) => ({ ...r, revenue: r.revenue.toFixed(2), cost: r.cost.toFixed(2), profit: r.profit.toFixed(2) })),
    summary: [
      { label: 'Total Sales', value: totalRevenue.toFixed(2) },
      { label: 'Total Cost', value: totalCost.toFixed(2) },
      { label: 'Total Gross Profit', value: totalProfit.toFixed(2) },
    ],
  };
}

// Product-wise profit — same idea as category profit, one row per product,
// so you can see exactly which items are actually making money.
function productProfitReport(from, to) {
  from = from || todayStr().slice(0, 8) + '01';
  to = to || todayStr();
  const rows = db.prepare(
    `SELECT oi.product_name AS product, COALESCE(c.name, 'Uncategorized') AS category,
            SUM(oi.qty) AS qty_sold,
            SUM(oi.qty * oi.rate) AS revenue,
            SUM(oi.qty * COALESCE(rc.cost, 0)) AS cost,
            SUM(oi.qty * oi.rate) - SUM(oi.qty * COALESCE(rc.cost, 0)) AS profit
     FROM order_items oi
     JOIN orders o ON o.id = oi.order_id
     JOIN products p ON p.id = oi.product_id
     LEFT JOIN categories c ON c.id = p.category_id
     LEFT JOIN (
       SELECT r.product_id, SUM(ri.qty * rm.cost_per_unit) AS cost
       FROM recipes r JOIN recipe_items ri ON ri.recipe_id = r.id
       JOIN raw_materials rm ON rm.id = ri.raw_material_id
       WHERE r.variant_id IS NULL
       GROUP BY r.product_id
     ) rc ON rc.product_id = oi.product_id
     WHERE o.status = 'completed' AND date(o.completed_at) BETWEEN ? AND ?
     GROUP BY oi.product_name, category ORDER BY profit DESC`
  ).all(from, to);

  const totalRevenue = rows.reduce((s, r) => s + r.revenue, 0);
  const totalCost = rows.reduce((s, r) => s + r.cost, 0);
  const totalProfit = rows.reduce((s, r) => s + r.profit, 0);

  return {
    title: `Product-wise Profit — ${from} to ${to}`,
    columns: [
      { key: 'product', label: 'Product' },
      { key: 'category', label: 'Category' },
      { key: 'qty_sold', label: 'Qty Sold' },
      { key: 'revenue', label: 'Sales' },
      { key: 'cost', label: 'Cost (COGS)' },
      { key: 'profit', label: 'Profit' },
    ],
    rows: rows.map((r) => ({ ...r, revenue: r.revenue.toFixed(2), cost: r.cost.toFixed(2), profit: r.profit.toFixed(2) })),
    summary: [
      { label: 'Total Sales', value: totalRevenue.toFixed(2) },
      { label: 'Total Cost', value: totalCost.toFixed(2) },
      { label: 'Total Profit', value: totalProfit.toFixed(2) },
    ],
  };
}

function cancelledOrdersReport(from, to) {
  from = from || todayStr().slice(0, 8) + '01';
  to = to || todayStr();
  const rows = db.prepare(
    `SELECT o.order_no, o.order_type, t.name AS table_name, o.total,
            u.name AS cancelled_by_name, o.cancel_reason, o.cancelled_at,
            (SELECT COUNT(*) FROM order_items WHERE order_id = o.id AND stock_deducted = 1) AS kot_items_sent
     FROM orders o
     LEFT JOIN floor_tables t ON t.id = o.table_id
     LEFT JOIN users u ON u.id = o.cancelled_by
     WHERE o.status = 'cancelled' AND date(o.cancelled_at) BETWEEN ? AND ?
     ORDER BY o.cancelled_at DESC`
  ).all(from, to);
  const totalValue = rows.reduce((s, r) => s + r.total, 0);
  return {
    title: `Cancelled Orders Report — ${from} to ${to}`,
    columns: [
      { key: 'order_no', label: 'Order #' },
      { key: 'order_type', label: 'Type' },
      { key: 'table_name', label: 'Table' },
      { key: 'total', label: 'Value' },
      { key: 'kot_items_sent', label: 'Items Already Sent to Kitchen' },
      { key: 'cancelled_by_name', label: 'Cancelled By' },
      { key: 'cancel_reason', label: 'Reason' },
      { key: 'cancelled_at', label: 'Cancelled At' },
    ],
    rows,
    summary: [
      { label: 'Cancelled Orders', value: rows.length },
      { label: 'Total Value Voided', value: totalValue.toFixed(2) },
    ],
  };
}

const REPORTS = {
  'daily-sales': (q) => dailySalesReport(q.date),
  'monthly-sales': (q) => monthlySalesReport(q.month),
  expenses: (q) => expenseReport(q.from, q.to),
  salary: (q) => salaryReport(q),
  profit: (q) => profitReport(q.from, q.to),
  'category-profit': (q) => categoryProfitReport(q.from, q.to),
  'product-profit': (q) => productProfitReport(q.from, q.to),
  'closing-stock': (q) => closingStockReport(q.from, q.to),
  'top-selling': (q) => topSellingReport(q.from, q.to, q.limit),
  'cancelled-orders': (q) => cancelledOrdersReport(q.from, q.to),
};

// ---------------------------------------------------------------------
// JSON endpoints
// ---------------------------------------------------------------------
router.get('/reports/:type', authRequired, (req, res) => {
  const builder = REPORTS[req.params.type];
  if (!builder) return res.status(404).json({ error: 'Unknown report type' });
  res.json(builder(req.query));
});

// ---------------------------------------------------------------------
// Export: Excel
// ---------------------------------------------------------------------
router.get('/reports/:type/export/xlsx', authRequired, async (req, res) => {
  const builder = REPORTS[req.params.type];
  if (!builder) return res.status(404).json({ error: 'Unknown report type' });
  const report = builder(req.query);

  const wb = new ExcelJS.Workbook();
  wb.creator = cafeName();
  const sheet = wb.addWorksheet(report.title.slice(0, 30));
  sheet.addRow([cafeName()]).font = { bold: true, size: 14 };
  sheet.addRow([report.title]);
  sheet.addRow([]);
  sheet.addRow(report.columns.map((c) => c.label)).font = { bold: true };
  report.rows.forEach((r) => sheet.addRow(report.columns.map((c) => r[c.key])));
  if (report.summary?.length) {
    sheet.addRow([]);
    report.summary.forEach((s) => sheet.addRow([s.label, s.value]));
  }
  sheet.columns.forEach((c) => { c.width = 22; });

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${req.params.type}-${todayStr()}.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
});

// ---------------------------------------------------------------------
// Export: PDF
// ---------------------------------------------------------------------
router.get('/reports/:type/export/pdf', authRequired, (req, res) => {
  const builder = REPORTS[req.params.type];
  if (!builder) return res.status(404).json({ error: 'Unknown report type' });
  const report = builder(req.query);

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${req.params.type}-${todayStr()}.pdf"`);

  const doc = new PDFDocument({ margin: 30, size: 'A4', layout: req.params.type === 'salary' ? 'landscape' : 'portrait' });
  doc.pipe(res);

  doc.fontSize(18).fillColor('#5b3a29').text(cafeName(), { align: 'center' });
  doc.fontSize(11).fillColor('#333').text(report.title, { align: 'center' });
  doc.moveDown(1);

  const colWidths = report.columns.map(() => 500 / report.columns.length);
  let y = doc.y;
  doc.fontSize(10).fillColor('#000');
  report.columns.forEach((c, i) => {
    doc.text(c.label, 40 + colWidths.slice(0, i).reduce((a, b) => a + b, 0), y, { width: colWidths[i], underline: true });
  });
  y += 18;
  report.rows.forEach((row) => {
    report.columns.forEach((c, i) => {
      doc.text(String(row[c.key] ?? ''), 40 + colWidths.slice(0, i).reduce((a, b) => a + b, 0), y, { width: colWidths[i] });
    });
    y += 16;
    if (y > 760) { doc.addPage(); y = 40; }
  });

  if (report.summary?.length) {
    y += 14;
    doc.moveTo(40, y).lineTo(540, y).stroke();
    y += 10;
    report.summary.forEach((s) => {
      doc.fontSize(11).text(`${s.label}: ${s.value}`, 40, y);
      y += 16;
    });
  }

  doc.end();
});

// ---------------------------------------------------------------------
// Dashboard summary (feature 12): today's sale, profit, low stock, top 5
// ---------------------------------------------------------------------
router.get('/dashboard', authRequired, (req, res) => {
  const date = todayStr();
  const todaySales = db.prepare(
    `SELECT COALESCE(SUM(total),0) AS s, COUNT(*) AS c FROM orders WHERE status='completed' AND date(completed_at) = ?`
  ).get(date);
  const todayExpenses = db.prepare(
    `SELECT COALESCE(SUM(amount),0) AS e FROM expenses WHERE expense_date = ?
     AND id NOT IN (SELECT DISTINCT expense_id FROM expense_items)`
  ).get(date).e;
  const todayCogs = db.prepare(
    `SELECT COALESCE(SUM(st.qty * rm.cost_per_unit),0) AS c FROM stock_transactions st
     JOIN raw_materials rm ON rm.id = st.raw_material_id WHERE st.type='sale' AND date(st.created_at) = ?`
  ).get(date).c;
  const lowStock = db.prepare('SELECT * FROM raw_materials WHERE current_stock <= reorder_level ORDER BY name LIMIT 10').all();
  const topProducts = db.prepare(
    `SELECT oi.product_name, SUM(oi.qty) AS qty FROM order_items oi JOIN orders o ON o.id=oi.order_id
     WHERE o.status='completed' AND date(o.completed_at) = ? GROUP BY oi.product_name ORDER BY qty DESC LIMIT 5`
  ).all(date);
  const activeOrders = db.prepare(`SELECT COUNT(*) c FROM orders WHERE status IN ('open','held')`).get().c;
  const activeTables = db.prepare(`SELECT COUNT(*) c FROM floor_tables WHERE status='occupied'`).get().c;

  res.json({
    today_sales: todaySales.s,
    today_orders: todaySales.c,
    today_profit: todaySales.s - todayCogs - todayExpenses,
    today_expenses: todayExpenses,
    low_stock: lowStock,
    top_products: topProducts,
    active_orders: activeOrders,
    active_tables: activeTables,
  });
});

module.exports = router;
