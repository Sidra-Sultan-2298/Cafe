// HR employee regression tests: employee persistence, position picker data,
// login-role assignment, edit persistence, and employee-linked login access.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer, stopTestServer, api, loginAs } = require('./helpers');

before(startTestServer);
after(stopTestServer);

test('employee lifecycle: create → reload → edit → reload preserves core and salary data', async () => {
  const admin = await loginAs('admin', 'admin123');

  const positions = await api('/hr/positions', { headers: admin });
  assert.equal(positions.status, 200);
  const createdPosition = await api('/hr/positions', {
    method: 'POST', headers: admin,
    body: JSON.stringify({ name: 'QA Test Position', description: 'Automated regression position' }),
  });
  assert.equal(createdPosition.status, 200);
  const positionId = createdPosition.data.id;
  assert.ok(positionId);

  const roles = await api('/hr/login-roles', { headers: admin });
  assert.equal(roles.status, 200);
  assert.ok(roles.data.some(r => r.name === 'Employee'));
  const employeeRole = roles.data.find(r => r.name === 'Employee');

  const code = `QA-${Date.now()}`;
  const create = await api('/hr/employees', {
    method: 'POST', headers: admin,
    body: JSON.stringify({
      employee_code: code,
      name: 'Automated QA Employee',
      father_name: 'Test Father',
      department: 'QA',
      position_id: positionId,
      designation: 'QA Test Position',
      join_date: '2026-09-01',
      basic_salary: 75000,
      working_days_per_month: 26,
      working_hours_per_day: 8,
      break_minutes: 60,
      weekly_off: 'Sunday',
      create_login: true,
      username: `qa_${Date.now()}`,
      password: 'qa12345',
      confirm_password: 'qa12345',
      login_role_id: employeeRole.id,
    }),
  });
  assert.equal(create.status, 201, JSON.stringify(create.data));
  assert.ok(create.data.employee?.id);
  const employeeId = create.data.employee.id;
  assert.equal(create.data.employee.employee_code, code);
  assert.equal(create.data.employee.position_id, positionId);
  assert.equal(Number(create.data.employee.basic_salary), 75000);
  assert.equal(create.data.employee.roles[0].name, 'Employee');

  // The exact bug reported previously: the employee must still exist after a fresh GET.
  const afterCreate = await api('/hr/employees', { headers: admin });
  assert.equal(afterCreate.status, 200);
  const persisted = afterCreate.data.find(e => e.id === employeeId);
  assert.ok(persisted, 'new employee disappeared from GET /hr/employees');
  assert.equal(persisted.employee_code, code);
  assert.equal(persisted.position_id, positionId);
  assert.equal(Number(persisted.basic_salary), 75000);
  assert.equal(persisted.roles[0].name, 'Employee');

  // Edit a normal field and salary field, then verify both survive another reload.
  const update = await api(`/hr/employees/${employeeId}`, {
    method: 'PUT', headers: admin,
    body: JSON.stringify({
      ...persisted,
      name: 'Automated QA Employee Updated',
      department: 'Operations',
      position_id: positionId,
      designation: 'QA Test Position',
      basic_salary: 80000,
      salary_rate_mode: 'automatic',
      create_login: true,
      username: persisted.login_username,
      login_role_id: employeeRole.id,
      password: '',
      confirm_password: '',
    }),
  });
  assert.equal(update.status, 200, JSON.stringify(update.data));

  const afterEdit = await api('/hr/employees', { headers: admin });
  assert.equal(afterEdit.status, 200);
  const edited = afterEdit.data.find(e => e.id === employeeId);
  assert.ok(edited, 'employee disappeared after edit');
  assert.equal(edited.name, 'Automated QA Employee Updated');
  assert.equal(edited.department, 'Operations');
  assert.equal(edited.position_id, positionId);
  assert.equal(Number(edited.basic_salary), 80000);
  assert.equal(edited.roles[0].name, 'Employee');

  // Verify the employee-linked login actually authenticates using the selected role.
  const employeeLogin = await api('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: persisted.login_username, password: 'qa12345' }),
  });
  assert.equal(employeeLogin.status, 200, JSON.stringify(employeeLogin.data));
  assert.equal(employeeLogin.data.user.employee_id, employeeId);
  assert.ok(employeeLogin.data.user.roles.includes('Employee'));
  assert.ok(employeeLogin.data.user.permissions.includes('attendance.view'));
  assert.ok(employeeLogin.data.user.permissions.includes('leave.apply'));
  assert.ok(!employeeLogin.data.user.permissions.includes('employee.delete'));
});


test('payroll generation persists employee attendance calculation and creates an unpaid salary record', async () => {
  const admin = await loginAs('admin', 'admin123');
  const employee = await api('/hr/employees', { method: 'POST', headers: admin, body: JSON.stringify({
    employee_code: `PAY-${Date.now()}`, name: 'Payroll Test Employee', join_date: '2026-09-01',
    department: 'Accounts', designation: 'Cashier', basic_salary: 40000,
    monthly_allowances: 2000, monthly_deductions: 500, working_hours_per_day: 8,
    working_days_per_month: 22, weekly_off: 'Sunday'
  }) });
  assert.equal(employee.status, 201);
  const id = employee.data.employee.id;
  const att = await api('/hr/attendance', { method: 'POST', headers: admin, body: JSON.stringify({
    employee_id: id, attendance_date: '2026-09-01', in_time: '09:00', out_time: '18:00', break_minutes: 60, status: 'present'
  }) });
  assert.equal(att.status, 200);
  // 09:00 -> 19:00 with a 60-minute break = 9 worked hours, so 1 OT hour over an 8-hour day.
  const attCheck = await api(`/hr/attendance?month=2026-09&employee_id=${id}`, { headers: admin });
  assert.equal(attCheck.status, 200);
  const savedAtt = attCheck.data.find(x => x.employee_id === id);
  assert.equal(Number(savedAtt.total_hours), 8);
  assert.equal(Number(savedAtt.overtime_hours), 0);

  const attOt = await api('/hr/attendance', { method: 'POST', headers: admin, body: JSON.stringify({
    employee_id: id, attendance_date: '2026-09-02', in_time: '09:00', out_time: '19:00', break_minutes: 60, status: 'present'
  }) });
  assert.equal(attOt.status, 200);
  const attOtCheck = await api(`/hr/attendance?month=2026-09&employee_id=${id}`, { headers: admin });
  const savedOt = attOtCheck.data.find(x => x.attendance_date === '2026-09-02');
  assert.equal(Number(savedOt.total_hours), 9);
  assert.equal(Number(savedOt.overtime_hours), 1);
  const preview = await api(`/hr/payroll/preview?month=2026-09&employee_id=${id}`, { headers: admin });
  assert.equal(preview.status, 200);
  assert.equal(preview.data.employee_id, id);
  assert.equal(preview.data.allowances, 2000);
  const generated = await api('/hr/payroll/generate-individual', { method: 'POST', headers: admin, body: JSON.stringify({ payroll_month: '2026-09', employee_id: id }) });
  assert.equal(generated.status, 200);
  assert.ok(generated.data.id);
  assert.equal(generated.data.count, 1);
  const payroll = await api(`/hr/payroll?month=2026-09`, { headers: admin });
  assert.equal(payroll.status, 200);
  const row = payroll.data.entries.find(x => x.employee_id === id);
  assert.ok(row);
  assert.equal(row.allowances, 2000);
  assert.equal(row.payment_status, 'unpaid');
  const payments = await api('/hr/salary-payments?month=2026-09', { headers: admin });
  assert.equal(payments.status, 200);
  const payment = payments.data.find(x => x.employee_id === id);
  assert.ok(payment && payment.payment_status === 'unpaid');

  const sheet = await fetch(`${require('./helpers').BASE}/hr/salary-pay-sheet/pdf?month=2026-09`, { headers: admin });
  assert.equal(sheet.status, 200);
  assert.match(sheet.headers.get('content-type') || '', /application\/pdf/);
  const pdf = Buffer.from(await sheet.arrayBuffer());
  assert.ok(pdf.length > 500, 'salary sheet PDF should contain real generated payroll data');

  const paid = await api(`/hr/salary-payments/${payment.id}/pay`, { method: 'PUT', headers: admin, body: JSON.stringify({ payment_date: '2026-09-04', payment_reference: 'TEST-PAY' }) });
  assert.equal(paid.status, 200, JSON.stringify(paid.data));
  const paymentsAfter = await api('/hr/salary-payments?month=2026-09', { headers: admin });
  const paidRow = paymentsAfter.data.find(x => x.employee_id === id);
  assert.equal(paidRow.payment_status, 'paid');
  assert.equal(paidRow.payment_reference, 'TEST-PAY');

  // Salary is an accounting event: it must create exactly one paid Salaries & Wages expense.
  const expenses = await api('/expenses', { headers: admin });
  assert.equal(expenses.status, 200);
  const salaryExpenses = (expenses.data || []).filter(x => x.category === 'Salaries & Wages' && String(x.description || '').includes('Payroll Test Employee'));
  assert.equal(salaryExpenses.length, 1);
  assert.equal(Number(salaryExpenses[0].amount), Number(paidRow.net_salary));

  // Locked payroll may be paid, while it remains protected from recalculation.
  const lockPeriod = await api('/hr/payroll', { method: 'GET', headers: admin });
  assert.equal(lockPeriod.status, 200);
  const lockId = lockPeriod.data.period.id;
  const locked = await api(`/hr/payroll/${lockId}/status`, { method: 'PUT', headers: admin, body: JSON.stringify({ status: 'locked' }) });
  assert.equal(locked.status, 200, JSON.stringify(locked.data));
  const lockedPayment = await api(`/hr/salary-payments/${paidRow.id}/pay`, { method: 'PUT', headers: admin, body: JSON.stringify({ payment_date: '2026-09-05', payment_reference: 'LOCKED-PAY-TEST' }) });
  assert.equal(lockedPayment.status, 400);
  // The payment above was already paid before locking; verify the UI/backend rule for a fresh locked entry below.
  const employee2 = await api('/hr/employees', { method: 'POST', headers: admin, body: JSON.stringify({
    employee_code: `LOCK-${Date.now()}`, name: 'Locked Payroll Test Employee', join_date: '2026-09-01', department: 'Accounts', designation: 'Cashier', basic_salary: 30000, working_days_per_month: 22, working_hours_per_day: 8, weekly_off: 'Sunday'
  }) });
  assert.equal(employee2.status, 201);
  const id2 = employee2.data.employee.id;
  const gen2 = await api('/hr/payroll/generate-individual', { method: 'POST', headers: admin, body: JSON.stringify({ payroll_month: '2026-10', employee_id: id2 }) });
  assert.equal(gen2.status, 200);
  const locked2 = await api(`/hr/payroll/${gen2.data.id}/status`, { method: 'PUT', headers: admin, body: JSON.stringify({ status: 'locked' }) });
  assert.equal(locked2.status, 200);
  const pays2 = await api('/hr/salary-payments?month=2026-10', { headers: admin });
  const pay2 = pays2.data.find(x => x.employee_id === id2);
  assert.ok(pay2);
  const payLocked = await api(`/hr/salary-payments/${pay2.id}/pay`, { method: 'PUT', headers: admin, body: JSON.stringify({ payment_date: '2026-10-05', payment_reference: 'LOCKED-OK' }) });
  assert.equal(payLocked.status, 200, JSON.stringify(payLocked.data));

});
