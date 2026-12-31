// HR, Attendance & Payroll — centralized calculation engine.
const express = require('express');
const bcrypt = require('bcryptjs');
const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');
const db = require('../db');
const { authRequired } = require('../middleware/auth');
const { getUserPermissions } = require('../permissions');

const router = express.Router();
const auth = [authRequired];
const round2 = n => Math.round((Number(n) || 0) * 100) / 100;
const money = n => Number(n || 0).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const validDate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const validMonth = s => /^\d{4}-\d{2}$/.test(String(s || ''));
const hoursBetween = (a,b) => {
  if (!a || !b) return null;
  const [ah,am] = String(a).split(':').map(Number), [bh,bm] = String(b).split(':').map(Number);
  if (![ah,am,bh,bm].every(Number.isFinite)) return null;
  let mins=(bh*60+bm)-(ah*60+am); if (mins<0) mins += 24*60;
  return mins/60;
};
const minutesToHours = mins => round2(Math.max(0, mins)/60);
const jsonObject = v => { if (!v) return {}; if (typeof v==='object') return v; try{return JSON.parse(v)}catch{return{}} };
function log(uid, action, detail){ db.prepare('INSERT INTO activity_log (user_id,action,detail) VALUES (?,?,?)').run(uid,action,detail); }
function perms(req){ return getUserPermissions(req.user); }
function can(req,p){ return req.user?.is_super_admin || perms(req).has(p); }
function requirePerm(p){ return (req,res,next)=> can(req,p)?next():res.status(403).json({error:'You do not have permission for this action',permission:p}); }
function ownOr(req,id,p){ return req.user?.is_super_admin || can(req,p) || Number(req.user.employee_id)===Number(id); }

function setting(key, fallback){ const r=db.prepare('SELECT value FROM settings WHERE key=?').get(key); return r?.value ?? fallback; }
function numSetting(key,fallback){ const n=Number(setting(key,'')); return Number.isFinite(n)?n:fallback; }
function getShiftForEmployee(employeeId, date){
  const e=db.prepare('SELECT * FROM employees WHERE id=?').get(employeeId); if(!e) return null;
  let s=null;
  if(e.shift_id) s=db.prepare('SELECT * FROM shifts WHERE id=? AND active=1').get(e.shift_id);
  if(!s && e.department) s=db.prepare('SELECT * FROM shifts WHERE department=? AND active=1 ORDER BY id LIMIT 1').get(e.department);
  if(!s) s=db.prepare('SELECT * FROM shifts WHERE is_default=1 AND active=1 ORDER BY id LIMIT 1').get();
  if(!s) s=db.prepare('SELECT * FROM shifts WHERE active=1 ORDER BY id LIMIT 1').get();
  return s;
}
function daysInMonth(month){ const [y,m]=month.split('-').map(Number); return new Date(y,m,0).getDate(); }
function workingDaysFromWeeklyOff(month, weeklyOff){
  if(!month || !validMonth(month)) return 0;
  const [y,m]=month.split('-').map(Number), days=daysInMonth(month); let count=0;
  const offs=String(weeklyOff||'Sunday').toLowerCase().split(',').map(x=>x.trim()).filter(Boolean);
  for(let d=1;d<=days;d++){ const dt=new Date(y,m-1,d); const wd=dt.toLocaleDateString('en-US',{weekday:'long'}).toLowerCase(); if(offs.includes(wd)) continue; count++; }
  return count;
}
function workingDaysForEmployee(employeeId,month){
  const e=db.prepare('SELECT working_days_per_month,weekly_off FROM employees WHERE id=?').get(employeeId);
  if(Number(e?.working_days_per_month)>0) return Number(e.working_days_per_month);
  const cfg=employeeConfig(employeeId);
  return workingDaysFromWeeklyOff(month,cfg?.weeklyOff||e?.weekly_off||'Sunday');
}
function derivedSalaryRates(employeeId, basicSalary, workingHours, month, workingDaysOverride, weeklyOff){
  const monthly=Number(basicSalary)||0;
  const days=Number(workingDaysOverride)>0 ? Number(workingDaysOverride) : (employeeId ? workingDaysForEmployee(employeeId,month) : workingDaysFromWeeklyOff(month,weeklyOff||'Sunday'));
  const hours=Math.max(0.01, Number(workingHours)||8);
  const daily=days>0?round2(monthly/days):0, hourly=days>0?round2(daily/hours):0;
  return {daily_rate:daily,hourly_rate:hourly,working_days:days};
}
function payloadWorkingHours(f){
  if(f.working_hours_per_day!==undefined && f.working_hours_per_day!==null && f.working_hours_per_day!=='') return Math.max(0.01,Number(f.working_hours_per_day)||8);
  if(f.shift_id){ const sh=db.prepare('SELECT standard_hours FROM shifts WHERE id=?').get(f.shift_id); if(sh?.standard_hours) return Number(sh.standard_hours); }
  return numSetting('hr_standard_hours_per_day',8);
}
function salaryRatesForPayload(f){
  const hours=payloadWorkingHours(f), mode=f.salary_rate_mode||'automatic';
  if(mode==='manual') return {daily_rate:Number(f.daily_rate)||0,hourly_rate:Number(f.hourly_rate)||0,overtime_rate:Number(f.overtime_rate)||Number(f.hourly_rate)||0,working_days:Number(f.working_days_per_month)||0};
  const month=(f.salary_effective_date&&/^\d{4}-\d{2}-\d{2}$/.test(f.salary_effective_date)) ? f.salary_effective_date.slice(0,7) : new Date().toISOString().slice(0,7);
  let weeklyOff=f.weekly_off||'Sunday';
  if(!f.weekly_off && f.shift_id){ weeklyOff=db.prepare('SELECT weekly_off FROM shifts WHERE id=?').get(f.shift_id)?.weekly_off||weeklyOff; }
  const rates=derivedSalaryRates(f.id||null,f.basic_salary,hours,month,f.working_days_per_month,weeklyOff);
  return {daily_rate:rates.daily_rate,hourly_rate:rates.hourly_rate,overtime_rate:Number(f.overtime_rate)>0?Number(f.overtime_rate):rates.hourly_rate,working_days:rates.working_days};
}

function getOTRule(employeeId, month){
  const e=db.prepare('SELECT * FROM employees WHERE id=?').get(employeeId);
  let rule=null;
  if(e?.overtime_rule_id) rule=db.prepare('SELECT * FROM overtime_rules WHERE id=?').get(e.overtime_rule_id);
  if(!rule) rule=db.prepare('SELECT * FROM overtime_rules WHERE active=1 ORDER BY id LIMIT 1').get();
  rule=rule || {enabled:1,normal_hourly_rate:0,overtime_rate:0,minimum_threshold:0,rounding_minutes:0,holiday_multiplier:2,weekly_off_multiplier:2,max_hours_per_day:0};
  const rates=derivedSalaryRates(employeeId,e?.basic_salary,employeeConfig(employeeId)?.standardHours,month);
  const automatic=String(e?.salary_rate_mode||'automatic')!=='manual';
  const normalHourly=automatic ? rates.hourly_rate : (Number(e?.hourly_rate)>0?Number(e.hourly_rate):rates.hourly_rate);
  const directOT=Number(e?.overtime_rate)>0 ? Number(e.overtime_rate) : Number(rule.overtime_rate)>0 ? Number(rule.overtime_rate) : normalHourly;
  return {
    ...rule, enabled:Number(rule.enabled)!==0,
    normal_hourly_rate:normalHourly,
    overtime_rate:directOT,
    minimum_threshold:Number(e?.ot_min_threshold)>0?Number(e.ot_min_threshold):Number(rule.minimum_threshold||0),
    rounding_minutes:Number(e?.ot_rounding_minutes)>0?Number(e.ot_rounding_minutes):Number(rule.rounding_minutes||0),
    holiday_multiplier:Number(e?.holiday_ot_multiplier)>0?Number(e.holiday_ot_multiplier):Number(rule.holiday_multiplier||2),
    weekly_off_multiplier:Number(e?.weekly_off_ot_multiplier)>0?Number(e.weekly_off_ot_multiplier):Number(rule.weekly_off_multiplier||2),
    max_hours_per_day:Number(e?.max_ot_hours_per_day)>0?Number(e.max_ot_hours_per_day):Number(rule.max_hours_per_day||0)
  };
}

function employeeConfig(employeeId){
  const e=db.prepare('SELECT * FROM employees WHERE id=?').get(employeeId); if(!e) return null;
  const s=getShiftForEmployee(employeeId);
  const globalHours=numSetting('hr_standard_hours_per_day',8);
  const breakMins=e.break_minutes!=null?Number(e.break_minutes):(s?.break_minutes!=null?Number(s.break_minutes):numSetting('hr_break_minutes',60));
  const standard=e.working_hours_per_day!=null?Number(e.working_hours_per_day):(s?.standard_hours!=null?Number(s.standard_hours):globalHours);
  return {shift:s,standardHours:standard,breakMinutes:Math.max(0,breakMins),weeklyOff:e.weekly_off || s?.weekly_off || setting('hr_weekly_off','Sunday')};
}
function calculateAttendance(employeeId,date,inTime,outTime,breakMinutes,status){
  const cfg=employeeConfig(employeeId),standard=Number(cfg?.standardHours||8);
  if(!inTime||!outTime)return {total_hours:0,regular_hours:0,overtime_hours:0,overtime_amount:0,status:status||(!inTime?'missing_in':'missing_out')};
  const [ih,im]=String(inTime).split(':').map(Number),[oh,om]=String(outTime).split(':').map(Number);
  if(![ih,im,oh,om].every(Number.isFinite))throw new Error('Invalid IN/OUT time');
  if(oh*60+om<ih*60+im)throw new Error('OUT time cannot be earlier than IN time');
  const duration=hoursBetween(inTime,outTime); if(duration===null)throw new Error('Invalid IN/OUT time');
  const br=Number(breakMinutes!=null?breakMinutes:(cfg?.breakMinutes||0)),worked=Math.max(0,duration-br/60),rule=getOTRule(employeeId, String(date).slice(0,7));
  const d=new Date(`${date}T00:00:00`),weekday=d.toLocaleDateString('en-US',{weekday:'long'}),weeklyOff=String(cfg?.weeklyOff||'Sunday').toLowerCase().split(',').map(x=>x.trim()).includes(weekday.toLowerCase()),holiday=!!db.prepare('SELECT id FROM holidays WHERE holiday_date=?').get(date);
  const hourly=Number(rule.overtime_rate||0)>0?Number(rule.overtime_rate):Number(rule.normal_hourly_rate||0);
  let ot=rule.enabled?(holiday||weeklyOff?worked:Math.max(0,worked-standard)):0;
  if(rule.minimum_threshold&&ot<Number(rule.minimum_threshold))ot=0;
  const rounding=Number(rule.rounding_minutes||0);if(rounding>0&&ot>0)ot=Math.floor((ot*60)/rounding)*rounding/60;
  if(rule.max_hours_per_day>0)ot=Math.min(ot,Number(rule.max_hours_per_day));
  return {total_hours:round2(worked),regular_hours:round2(holiday||weeklyOff?0:Math.min(worked,standard)),overtime_hours:round2(ot),overtime_amount:round2(ot*hourly),status:status||'present'};
}
function ensureAttendanceDate(employeeId,date){
  const row=db.prepare('SELECT * FROM employee_attendance WHERE employee_id=? AND attendance_date=?').get(employeeId,date);
  return row;
}
function attendanceSummary(employeeId,month){
  const cfg=employeeConfig(employeeId),[y,m]=month.split('-').map(Number),last=daysInMonth(month),today=localDateTime().date;
  const rows=db.prepare('SELECT * FROM employee_attendance WHERE employee_id=? AND substr(attendance_date,1,7)=?').all(employeeId,month),byDate=new Map(rows.map(r=>[r.attendance_date,r]));
  const offs=String(cfg?.weeklyOff||'Sunday').toLowerCase().split(',').map(x=>x.trim());
  let working_days=0,present_days=0,absent_days=0,leave_days=0,half_days=0,late_days=0,early_departures=0,missing_in=0,missing_out=0,total_hours=0,regular_hours=0,overtime_hours=0,overtime_amount=0;
  for(let d=1;d<=last;d++){
    const date=`${month}-${String(d).padStart(2,'0')}`,dt=new Date(y,m-1,d),wd=dt.toLocaleDateString('en-US',{weekday:'long'}).toLowerCase();
    if(offs.includes(wd) || date>today) continue;
    working_days++;
    const r=byDate.get(date), approved=db.prepare("SELECT 1 FROM leave_records WHERE employee_id=? AND status='approved' AND start_date<=? AND end_date>=? LIMIT 1").get(employeeId,date,date);
    if(approved && !r?.in_time && !r?.out_time){leave_days++;continue;}
    if(!r){absent_days++;continue;}
    if(r.status==='leave'){leave_days++;continue;}
    if(r.status==='half_day'){half_days++;present_days+=0.5;} else if(['present','late','early_departure','missing_in','missing_out'].includes(r.status)){present_days++;}
    if(r.status==='late')late_days++; if(r.status==='early_departure')early_departures++; if(r.status==='missing_in')missing_in++; if(r.status==='missing_out')missing_out++;
    let calc=r;
    if(r.in_time && r.out_time){
      try {
        const c=calculateAttendance(employeeId,date,r.in_time,r.out_time,r.break_minutes,r.status);
        calc={...r,...c};
      } catch (_) {}
    }
    total_hours+=Number(calc.total_hours||0);regular_hours+=Number(calc.regular_hours||0);overtime_hours+=Number(calc.overtime_hours||0);overtime_amount+=Number(calc.overtime_amount||0);
  }
  absent_days=Math.max(0,round2(working_days-present_days-leave_days));
  return {working_days,present_days,absent_days,leave_days,half_days,total_hours:round2(total_hours),regular_hours:round2(regular_hours),overtime_hours:round2(overtime_hours),overtime_amount:round2(overtime_amount),late_days,early_departures,missing_in,missing_out};
}
function buildPayrollEmployee(employeeId,month,workingDaysOverride){
  const e=db.prepare('SELECT * FROM employees WHERE id=?').get(employeeId); if(!e) throw new Error('Employee not found');
  const s=attendanceSummary(employeeId,month); const days=Number(workingDaysOverride)>0?Number(workingDaysOverride):(Number(e.working_days_per_month)>0?Number(e.working_days_per_month):workingDaysForEmployee(employeeId,month));
  // Salary module intentionally has no allowance/bonus/other-earning/deduction JSON fields.
  // Payroll is based on basic salary, attendance, overtime and system-managed advances.
  const monthlyBasic=Number(e.basic_salary||0);
  const configuredAllowances=Math.max(0,Number(e.monthly_allowances||0));
  const configuredDeductions=Math.max(0,Number(e.monthly_deductions||0));

  // Monthly salary is prorated by the actual working days in the selected month.
  // A complete month of all scheduled working days earns the full monthly basic salary;
  // there is no fixed 26-day divisor.
  const salaryDays=days;
  const dailySalary=salaryDays>0 ? monthlyBasic/salaryDays : 0;
  // Only completed IN + OUT attendance earns a payable day. A half-day earns 0.5.
  // Approved leave is treated as a paid day; incomplete Missing IN/OUT is not payable.
  const payableAttendance=Number(db.prepare(`SELECT COALESCE(SUM(CASE WHEN status='half_day' THEN 0.5 ELSE 1 END),0) days
    FROM employee_attendance WHERE employee_id=? AND substr(attendance_date,1,7)=?
    AND in_time IS NOT NULL AND out_time IS NOT NULL AND status IN ('present','late','early_departure','half_day')`).get(employeeId,month)?.days||0);
  const payableDays=Math.min(salaryDays,round2(payableAttendance+Number(s.leave_days||0)));
  const earnedBasic=round2(dailySalary*payableDays);

  const cfg=employeeConfig(employeeId);
  const standardHours=Number(e.working_hours_per_day)||Number(cfg?.standardHours)||8;
  const automaticHourly=dailySalary>0 && standardHours>0 ? dailySalary/standardHours : 0;
  const hourly=String(e.salary_rate_mode||'automatic')==='manual' && Number(e.hourly_rate)>0
    ? Number(e.hourly_rate) : automaticHourly;
  const rule=getOTRule(employeeId,month);
  const otRate=String(e.salary_rate_mode||'automatic')==='manual' && Number(e.overtime_rate)>0
    ? Number(e.overtime_rate) : (Number(rule.overtime_rate)>0 ? Number(rule.overtime_rate) : hourly);
  const otAmount=round2(Number(s.overtime_hours||0)*otRate);

  // Do not subtract an absence again: unpaid absence is already reflected by earnedBasic.
  const absentDeduction=0;
  const openAdvance=db.prepare("SELECT COALESCE(SUM(amount-recovered_amount),0) balance FROM employee_advances WHERE employee_id=? AND status='open'").get(employeeId).balance;
  const advanceDeduction=round2(Math.min(Number(openAdvance||0), db.prepare("SELECT COALESCE(SUM(recovery_per_month),0) r FROM employee_advances WHERE employee_id=? AND status='open'").get(employeeId).r || 0));
  const allowances=round2(configuredAllowances), other=round2(configuredDeductions), gross=round2(earnedBasic+allowances+otAmount), net=round2(gross-advanceDeduction-other);
  return {employee_id:e.id,employee_code:e.employee_code,name:e.name,department:e.department,
    monthly_basic_salary:round2(monthlyBasic),daily_salary:round2(dailySalary),payable_days:payableDays,basic_salary:earnedBasic,allowances,monthly_allowances:allowances,monthly_deductions:other,
    hourly_rate:round2(hourly),overtime_rate:round2(otRate),working_days:days,
    present_days:Number(s.present_days||0),absent_days:Number(s.absent_days||0),leave_days:Number(s.leave_days||0),half_days:Number(s.half_days||0),
    late_days:Number(s.late_days||0),early_departures:Number(s.early_departures||0),missing_in:Number(s.missing_in||0),missing_out:Number(s.missing_out||0),
    regular_hours:round2(s.regular_hours),total_hours:round2(s.total_hours),overtime_hours:round2(s.overtime_hours),overtime_amount:otAmount,
    absent_deduction:absentDeduction,advance_deduction:advanceDeduction,other_deductions:other,gross_salary:gross,net_salary:net};
}

// Employee self-service clocking. This is deliberately limited to the logged-in user's linked employee record.
function localDateTime(){
  const tz=setting('hr_timezone','Asia/Karachi');
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date());
  const get=k=>parts.find(x=>x.type===k)?.value||'';
  return {date:`${get('year')}-${get('month')}-${get('day')}`,time:`${get('hour')}:${get('minute')}`};
}
router.post('/hr/clock/in', ...auth, (req,res)=>{
  if(!req.user?.employee_id)return res.status(403).json({error:'This login is not linked to an employee'});
  const {date,time}=localDateTime(); const existing=ensureAttendanceDate(req.user.employee_id,date);
  if(existing?.in_time)return res.status(409).json({error:`IN already recorded today at ${existing.in_time}`});
  try{const calc=calculateAttendance(req.user.employee_id,date,time,null,null,'missing_out');db.prepare(`INSERT INTO employee_attendance(employee_id,attendance_date,in_time,out_time,break_minutes,total_hours,regular_hours,overtime_hours,overtime_amount,status,remarks,created_by,updated_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(req.user.employee_id,date,time,null,employeeConfig(req.user.employee_id)?.breakMinutes||0,0,0,0,0,'missing_out','Self-service IN',req.user.id,req.user.id);log(req.user.id,'employee_clock_in',`Employee #${req.user.employee_id} clocked IN at ${time}`);res.json({ok:true,date,time});}catch(e){res.status(400).json({error:e.message})}
});
router.post('/hr/clock/out', ...auth, (req,res)=>{
  if(!req.user?.employee_id)return res.status(403).json({error:'This login is not linked to an employee'});
  const {date,time}=localDateTime(); const existing=ensureAttendanceDate(req.user.employee_id,date);
  if(!existing?.in_time)return res.status(409).json({error:'No IN record exists for today'});
  if(existing.out_time)return res.status(409).json({error:`OUT already recorded today at ${existing.out_time}`});
  try{const calc=calculateAttendance(req.user.employee_id,date,existing.in_time,time,existing.break_minutes,null);db.prepare(`UPDATE employee_attendance SET out_time=?,total_hours=?,regular_hours=?,overtime_hours=?,overtime_amount=?,status=?,remarks=?,updated_by=?,updated_at=datetime('now') WHERE id=?`).run(time,calc.total_hours,calc.regular_hours,calc.overtime_hours,calc.overtime_amount,calc.status==='present'?'present':calc.status,'Self-service OUT',req.user.id,existing.id);log(req.user.id,'employee_clock_out',`Employee #${req.user.employee_id} clocked OUT at ${time}`);res.json({ok:true,date,time,...calc});}catch(e){res.status(400).json({error:e.message})}
});
// Position / Designation management. Positions are administrator-created records; they never create logins or roles automatically.
router.get('/hr/positions', ...auth, requirePerm('position.view'), (req,res)=>{
  const rows=db.prepare('SELECT * FROM positions ORDER BY active DESC,name COLLATE NOCASE').all();
  res.json(rows.map(r=>({...r,permission_template:jsonObject(r.permission_template_json)})));
});
router.post('/hr/positions', ...auth, requirePerm('position.add'), (req,res)=>{
  const name=String(req.body?.name||'').trim(); if(!name)return res.status(400).json({error:'Position name is required'});
  try{const i=db.prepare("INSERT INTO positions(name,description,active,permission_template_json,updated_at) VALUES(?,?,1,?,datetime('now'))").run(name,req.body?.description||null,JSON.stringify(Array.isArray(req.body?.permission_template)?req.body.permission_template:[])); log(req.user.id,'position_created',`Created position "${name}"`); res.json({id:i.lastInsertRowid});}
  catch(e){res.status(400).json({error:e.message.includes('UNIQUE')?'Position already exists':'Unable to create position'});}
});
router.put('/hr/positions/:id', ...auth, requirePerm('position.edit'), (req,res)=>{
  const old=db.prepare('SELECT * FROM positions WHERE id=?').get(req.params.id); if(!old)return res.status(404).json({error:'Position not found'});
  const name=String(req.body?.name||'').trim(); if(!name)return res.status(400).json({error:'Position name is required'});
  try{db.prepare("UPDATE positions SET name=?,description=?,active=?,permission_template_json=?,updated_at=datetime('now') WHERE id=?").run(name,req.body?.description||null,req.body?.active===false?0:1,JSON.stringify(Array.isArray(req.body?.permission_template)?req.body.permission_template:jsonObject(old.permission_template_json)),old.id); log(req.user.id,'position_updated',`Updated position "${old.name}"`); res.json({ok:true});}
  catch(e){res.status(400).json({error:e.message.includes('UNIQUE')?'Position already exists':'Unable to update position'});}
});
router.put('/hr/positions/:id/active', ...auth, requirePerm('position.edit'), (req,res)=>{const row=db.prepare('SELECT * FROM positions WHERE id=?').get(req.params.id);if(!row)return res.status(404).json({error:'Position not found'});db.prepare("UPDATE positions SET active=?,updated_at=datetime('now') WHERE id=?").run(req.body?.active?1:0,row.id);res.json({ok:true});});
router.delete('/hr/positions/:id', ...auth, requirePerm('position.delete'), (req,res)=>{const row=db.prepare('SELECT * FROM positions WHERE id=?').get(req.params.id);if(!row)return res.status(404).json({error:'Position not found'});const n=db.prepare('SELECT COUNT(*) c FROM employees WHERE position_id=?').get(row.id).c;if(n) return res.status(400).json({error:'Position is assigned to employees. Deactivate it instead or reassign employees first.'});db.prepare('DELETE FROM positions WHERE id=?').run(row.id);log(req.user.id,'position_deleted',`Deleted position "${row.name}"`);res.json({ok:true});});

// Dashboard / employees
router.get('/hr/dashboard', ...auth, requirePerm('employee.view'), (req,res)=>{
  const date=validDate(req.query.date)?req.query.date:new Date().toISOString().slice(0,10), month=date.slice(0,7);
  const total=db.prepare("SELECT COUNT(*) c FROM employees WHERE status='active'").get().c;
  const r=db.prepare(`SELECT SUM(status='present') present,SUM(status='absent') absent,SUM(status='leave') leave,SUM(status='missing_in') missing_in,SUM(status='missing_out') missing_out,SUM(status='late') late,COALESCE(SUM(total_hours),0) hours,COALESCE(SUM(overtime_hours),0) ot FROM employee_attendance WHERE attendance_date=?`).get(date);
  res.json({total_employees:total,present:r.present||0,absent:r.absent||0,on_leave:r.leave||0,late:r.late||0,missing_in:r.missing_in||0,missing_out:r.missing_out||0,total_working_hours:round2(r.hours),total_overtime_hours:round2(r.ot),month});
});
router.get('/hr/employees', ...auth, requirePerm('employee.view'), (req,res)=>{
  const rows=db.prepare(`SELECT e.*,COALESCE((SELECT SUM(a.amount-a.recovered_amount) FROM employee_advances a WHERE a.employee_id=e.id AND a.status='open'),0) advance_balance,(SELECT u.username FROM users u WHERE u.employee_id=e.id ORDER BY u.id LIMIT 1) login_username,(SELECT u.active FROM users u WHERE u.employee_id=e.id ORDER BY u.id LIMIT 1) login_active FROM employees e ORDER BY e.status='active' DESC,e.name COLLATE NOCASE`).all();
  const canSalary=can(req,'employee.salary.view');
  res.json(rows.map(r=>{const out={...r}; if(!canSalary){delete out.basic_salary;delete out.bank_name;delete out.account_no;delete out.hourly_rate;delete out.overtime_rate;} out.roles=db.prepare(`SELECT r.id,r.name FROM employee_roles er JOIN roles r ON r.id=er.role_id WHERE er.employee_id=? AND r.active=1 ORDER BY r.name`).all(r.id); return out;}));
});
// Active login roles, for the employee form's "System Login" role picker.
// Kept separate from GET /roles (Super Admin only, full role management)
// so anyone with system.user.manage can link a login to an employee
// without needing full role-management access.
router.get('/hr/login-roles', ...auth, requirePerm('system.user.manage'), (req,res)=>{
  res.json(db.prepare('SELECT id,name FROM roles WHERE active=1 ORDER BY name COLLATE NOCASE').all());
});
router.post('/hr/employees', ...auth, requirePerm('employee.add'), (req,res)=>{
  const f=req.body||{}; if(!String(f.name||'').trim()) return res.status(400).json({error:'Employee name is required'}); if(!String(f.employee_code||'').trim()) return res.status(400).json({error:'TP Number / Employee ID is required'});
  if(f.working_days_per_month!==undefined && f.working_days_per_month!=='' && (Number(f.working_days_per_month)<=0 || Number(f.working_days_per_month)>31)) return res.status(400).json({error:'Working days/month must be between 1 and 31'});
  if(f.working_hours_per_day!==undefined && f.working_hours_per_day!=='' && (Number(f.working_hours_per_day)<=0 || Number(f.working_hours_per_day)>24)) return res.status(400).json({error:'Working hours/day must be between 0.1 and 24'});
  // Creating an employee is controlled by employee.add. Salary fields entered on a new
  // employee are saved with the employee; salary.edit remains required for later edits.
  const createLogin=!!f.create_login; if(createLogin && !can(req,'system.user.manage')) return res.status(403).json({error:'User management permission required to create a login'});
  if(createLogin && (!String(f.username||'').trim() || String(f.password||'').length<4 || String(f.password)!==String(f.confirm_password||''))) return res.status(400).json({error:'Username, password (minimum 4 characters) and matching confirmation are required'});
  if(createLogin && !f.login_role_id) return res.status(400).json({error:'Select a login role'});
  try{
    const rates=salaryRatesForPayload(f);
    // Final SQLite boundary: never pass undefined, non-finite numbers, booleans,
    // or arbitrary objects to better-sqlite3. Optional form fields become NULL.
    const sqlValue = v => {
      // better-sqlite3 accepts only scalar SQLite values. Normalize every
      // employee field at the last possible boundary so a browser/form value
      // can never reach SQLite as undefined, an object, or a non-finite number.
      if (v === undefined || v === null) return null;
      if (typeof v === 'string') return v;
      if (typeof v === 'number') return Number.isFinite(v) ? v : null;
      if (typeof v === 'bigint') return Number(v);
      if (typeof v === 'boolean') return v ? 1 : 0;
      if (Buffer.isBuffer(v)) return v;
      try { return JSON.stringify(v); } catch (_) { return String(v); }
    };
    const optionalText = v => {
      if (v === undefined || v === null) return null;
      const x=String(v).trim();
      return x==='' ? null : x;
    };
    const optionalNumber = v => {
      if (v === undefined || v === null || v === '') return null;
      const n=Number(v);
      return Number.isFinite(n) ? n : null;
    };
    const saveEmployeeTx=db.transaction(()=>{
      const employeeValues=[
        optionalText(f.employee_code), String(f.name).trim(), optionalText(f.father_name), optionalText(f.cnic),
        optionalText(f.phone), optionalText(f.email), optionalText(f.address), optionalText(f.department), optionalText(f.designation), optionalNumber(f.position_id),
        optionalText(f.join_date)||'', optionalText(f.employment_type)||'full-time', optionalText(f.status)||'active', Math.max(0,Number(f.basic_salary)||0),
        Math.max(0,Number(f.monthly_allowances)||0), Math.max(0,Number(f.monthly_deductions)||0), optionalText(f.pay_frequency)||'monthly', optionalText(f.bank_name), optionalText(f.account_no), optionalText(f.notes), Number(rates.daily_rate)||0, Number(rates.hourly_rate)||0, Number(rates.overtime_rate)||0,
        'automatic', 1, optionalNumber(f.working_hours_per_day), optionalNumber(f.working_days_per_month),
        optionalNumber(f.break_minutes), optionalText(f.weekly_off), optionalNumber(f.shift_id), Number(f.ot_min_threshold)||0,
        Number(f.ot_rounding_minutes)||0, Number(f.holiday_ot_multiplier)||2, Number(f.weekly_off_ot_multiplier)||2,
        Number(f.max_ot_hours_per_day)||0, optionalText(f.salary_effective_date), optionalNumber(f.overtime_rule_id)
      ].map(sqlValue);
      const employeeFieldNames=['employee_code','name','father_name','cnic','phone','email','address','department','designation','position_id','join_date','employment_type','status','basic_salary','monthly_allowances','monthly_deductions','pay_frequency','bank_name','account_no','notes','daily_rate','hourly_rate','overtime_rate','salary_rate_mode','overtime_multiplier','working_hours_per_day','working_days_per_month','break_minutes','weekly_off','shift_id','ot_min_threshold','ot_rounding_minutes','holiday_ot_multiplier','weekly_off_ot_multiplier','max_ot_hours_per_day','salary_effective_date','overtime_rule_id'];
      const unsupported=employeeValues.findIndex(v=>v!==null && typeof v!=='string' && typeof v!=='number' && typeof v!=='bigint' && !Buffer.isBuffer(v));
      if(unsupported>=0) throw new Error(`Invalid employee field value: ${employeeFieldNames[unsupported]}`);
      const info=db.prepare(`INSERT INTO employees (employee_code,name,father_name,cnic,phone,email,address,department,designation,position_id,join_date,employment_type,status,basic_salary,monthly_allowances,monthly_deductions,pay_frequency,bank_name,account_no,notes,daily_rate,hourly_rate,overtime_rate,salary_rate_mode,overtime_multiplier,working_hours_per_day,working_days_per_month,break_minutes,weekly_off,shift_id,ot_min_threshold,ot_rounding_minutes,holiday_ot_multiplier,weekly_off_ot_multiplier,max_ot_hours_per_day,salary_effective_date,overtime_rule_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(...employeeValues);
      if(createLogin){
        const role=db.prepare('SELECT id,name,active FROM roles WHERE id=?').get(Number(f.login_role_id)); if(!role||!role.active) throw new Error('Selected login role is invalid or disabled');
        const exists=db.prepare('SELECT id FROM users WHERE username=?').get(String(f.username).trim()); if(exists) throw new Error('Username already exists');
        db.prepare('INSERT INTO users(name,username,password_hash,role,employee_id,active) VALUES(?,?,?,?,?,1)').run(String(f.name).trim(),String(f.username).trim(),bcrypt.hashSync(String(f.password),8),'cashier',Number(info.lastInsertRowid));
        db.prepare('INSERT INTO employee_roles(employee_id,role_id) VALUES(?,?)').run(Number(info.lastInsertRowid),Number(role.id));
      }
      const employeeId=Number(info.lastInsertRowid);
      // Read the newly-created employee inside the same transaction and return it directly.
      const saved=db.prepare(`SELECT e.*,COALESCE((SELECT SUM(a.amount-a.recovered_amount) FROM employee_advances a WHERE a.employee_id=e.id AND a.status='open'),0) advance_balance FROM employees e WHERE e.id=?`).get(employeeId);
      if(!saved) throw new Error('Employee was inserted but could not be read back from the database');
      saved.roles=db.prepare(`SELECT r.id,r.name FROM employee_roles er JOIN roles r ON r.id=er.role_id WHERE er.employee_id=? AND r.active=1 ORDER BY r.name`).all(employeeId);
      return {id:employeeId,employee:saved};
    });
    // Execute the transaction. Keeping the transaction function separate from its
    // result makes it explicit that the INSERT actually commits before the response.
    const result=saveEmployeeTx();
    // Employee creation must not be reported as failed because an audit-log write
    // fails after the database transaction has already committed. The employee is
    // the primary transaction; audit logging is best-effort here.
    try { log(req.user?.id ?? null,'employee_created',`Created employee ${f.name}${createLogin?' with login':''}`); } catch (_) {}
    const canSalary=can(req,'employee.salary.view');
    const saved=result.employee;
    if(!canSalary){delete saved.basic_salary;delete saved.bank_name;delete saved.account_no;delete saved.hourly_rate;delete saved.overtime_rate;}
    res.status(201).json({id:result.id,employee:saved});
  }catch(e){res.status(400).json({error:e.message.includes('UNIQUE')?'Employee code or username already exists':e.message||'Unable to save employee'});}
});
router.put('/hr/employees/:id', ...auth, requirePerm('employee.edit'), (req,res)=>{
  const f=req.body||{}, existing=db.prepare('SELECT * FROM employees WHERE id=?').get(req.params.id); if(!existing)return res.status(404).json({error:'Employee not found'});
  if(f.working_days_per_month!==undefined && f.working_days_per_month!=='' && (Number(f.working_days_per_month)<=0 || Number(f.working_days_per_month)>31)) return res.status(400).json({error:'Working days/month must be between 1 and 31'});
  if(f.working_hours_per_day!==undefined && f.working_hours_per_day!=='' && (Number(f.working_hours_per_day)<=0 || Number(f.working_hours_per_day)>24)) return res.status(400).json({error:'Working hours/day must be between 0.1 and 24'});
  if(['basic_salary','monthly_allowances','monthly_deductions','bank_name','account_no','daily_rate','hourly_rate','overtime_rate','salary_rate_mode','overtime_multiplier','working_hours_per_day','working_days_per_month','position_id','break_minutes','weekly_off','shift_id','ot_min_threshold','ot_rounding_minutes','holiday_ot_multiplier','weekly_off_ot_multiplier','max_ot_hours_per_day','salary_effective_date'].some(k=>f[k]!==undefined)&&!can(req,'employee.salary.edit')) return res.status(403).json({error:'Salary permission required'});
  if(!String(f.name||'').trim())return res.status(400).json({error:'Employee name is required'}); if(!String(f.employee_code||existing.employee_code||'').trim())return res.status(400).json({error:'TP Number / Employee ID is required'});
  const loginRequested = f.create_login === true || f.create_login === 1 || f.create_login === 'true' || f.create_login === '1';
  const manageLogin = f.create_login !== undefined || f.username !== undefined || f.password !== undefined || f.login_role_id !== undefined;
  if(manageLogin && !can(req,'system.user.manage')) return res.status(403).json({error:'User management permission required to change this employee login'});
  try{
    const rates=salaryRatesForPayload({...existing,...f});
    const optionalText=v=>{if(v===undefined||v===null)return null;const x=String(v).trim();return x===''?null:x;};
    const optionalNumber=v=>{if(v===undefined||v===null||v==='')return null;const n=Number(v);return Number.isFinite(n)?n:null;};
    const jsonSafe=v=>JSON.stringify(v!==undefined&&v!==null?v:{});
    const tx=db.transaction(()=>{
      db.prepare(`UPDATE employees SET employee_code=?,name=?,father_name=?,cnic=?,phone=?,email=?,address=?,department=?,designation=?,position_id=?,join_date=?,employment_type=?,status=?,basic_salary=?,monthly_allowances=?,monthly_deductions=?,pay_frequency=?,bank_name=?,account_no=?,notes=?,daily_rate=?,hourly_rate=?,overtime_rate=?,salary_rate_mode=?,overtime_multiplier=?,working_hours_per_day=?,working_days_per_month=?,break_minutes=?,weekly_off=?,shift_id=?,ot_min_threshold=?,ot_rounding_minutes=?,holiday_ot_multiplier=?,weekly_off_ot_multiplier=?,max_ot_hours_per_day=?,salary_effective_date=?,overtime_rule_id=?,updated_at=datetime('now') WHERE id=?`).run(
        optionalText(f.employee_code)??optionalText(existing.employee_code),String(f.name).trim(),optionalText(f.father_name)??optionalText(existing.father_name),optionalText(f.cnic)??optionalText(existing.cnic),optionalText(f.phone)??optionalText(existing.phone),optionalText(f.email)??optionalText(existing.email),optionalText(f.address)??optionalText(existing.address),optionalText(f.department)??optionalText(existing.department),optionalText(f.designation)??optionalText(existing.designation),optionalNumber(f.position_id)??existing.position_id??null,optionalText(f.join_date)??optionalText(existing.join_date)??'',optionalText(f.employment_type)||existing.employment_type,optionalText(f.status)||existing.status,Math.max(0,Number(f.basic_salary??existing.basic_salary)||0),Math.max(0,Number(f.monthly_allowances??existing.monthly_allowances)||0),Math.max(0,Number(f.monthly_deductions??existing.monthly_deductions)||0),optionalText(f.pay_frequency)??existing.pay_frequency??'monthly',optionalText(f.bank_name)??optionalText(existing.bank_name),optionalText(f.account_no)??optionalText(existing.account_no),optionalText(f.notes)??optionalText(existing.notes),rates.daily_rate,rates.hourly_rate,rates.overtime_rate,f.salary_rate_mode||existing.salary_rate_mode||'automatic',1,optionalNumber(f.working_hours_per_day)??existing.working_hours_per_day??null,optionalNumber(f.working_days_per_month)??existing.working_days_per_month??null,optionalNumber(f.break_minutes)??existing.break_minutes??null,optionalText(f.weekly_off)??optionalText(existing.weekly_off),optionalNumber(f.shift_id)??existing.shift_id??null,Number(f.ot_min_threshold??existing.ot_min_threshold)||0,Number(f.ot_rounding_minutes??existing.ot_rounding_minutes)||0,Number(f.holiday_ot_multiplier??existing.holiday_ot_multiplier)||2,Number(f.weekly_off_ot_multiplier??existing.weekly_off_ot_multiplier)||2,Number(f.max_ot_hours_per_day??existing.max_ot_hours_per_day)||0,optionalText(f.salary_effective_date)??optionalText(existing.salary_effective_date),optionalNumber(f.overtime_rule_id)??existing.overtime_rule_id??null,req.params.id);
      if(manageLogin){
        const user=db.prepare('SELECT * FROM users WHERE employee_id=? ORDER BY id LIMIT 1').get(req.params.id);
        if(loginRequested){
          const username=String(f.username||user?.username||'').trim();
          if(!username) throw new Error('Username is required when system login is enabled');
          if(!user && String(f.password||'').length<4) throw new Error('Password must be at least 4 characters for a new login');
          if(f.password!==undefined && f.password!=='' && String(f.password)!==String(f.confirm_password||'')) throw new Error('Password and confirmation do not match');
          const role=db.prepare('SELECT id,name,active FROM roles WHERE id=?').get(Number(f.login_role_id||0));
          if(!role||!role.active){ if(!user) throw new Error('Select an active login role'); }
          const duplicate=db.prepare('SELECT id FROM users WHERE username=? AND id<>?').get(username,user?.id||0); if(duplicate) throw new Error('Username already exists');
          if(user){
            db.prepare(`UPDATE users SET name=?,username=?,active=1${f.password?' ,password_hash=?':''} WHERE id=?`).run(...(f.password?[String(f.name).trim(),username,bcrypt.hashSync(String(f.password),8),user.id]:[String(f.name).trim(),username,user.id]));
            if(f.login_role_id!==undefined){db.prepare('DELETE FROM employee_roles WHERE employee_id=?').run(req.params.id);db.prepare('INSERT INTO employee_roles(employee_id,role_id) VALUES(?,?)').run(Number(req.params.id),Number(role.id));}
          }else{
            if(!f.login_role_id) throw new Error('Select an active login role');
            const info=db.prepare('INSERT INTO users(name,username,password_hash,role,employee_id,active) VALUES(?,?,?,?,?,1)').run(String(f.name).trim(),username,bcrypt.hashSync(String(f.password),8),'cashier',Number(req.params.id));
            db.prepare('INSERT INTO employee_roles(employee_id,role_id) VALUES(?,?)').run(Number(req.params.id),Number(role.id));
          }
        }else if(user){
          db.prepare('UPDATE users SET active=0 WHERE id=?').run(user.id);
        }
      }
    });
    try { log(req.user.id,'employee_updated',`Updated employee #${req.params.id}${manageLogin?(loginRequested?' with login':' login disabled'):''}`); } catch (_) {}
    res.json({ok:true,id:Number(req.params.id)});
  }catch(e){res.status(400).json({error:e.message.includes('UNIQUE')?'Employee code or username already exists':e.message||'Unable to update employee'});}
});
router.delete('/hr/employees/:id', ...auth, requirePerm('employee.delete'), (req,res)=>{try{db.prepare('DELETE FROM employees WHERE id=?').run(req.params.id);log(req.user.id,'employee_deleted',`Deleted employee #${req.params.id}`);res.json({ok:true});}catch(e){res.status(400).json({error:'Unable to delete employee. Historical records may reference this employee.'});}});
router.get('/hr/employees/:id/attendance', ...auth, (req,res)=>{if(!ownOr(req,req.params.id,'attendance.view'))return res.status(403).json({error:'Access denied'}); const month=validMonth(req.query.month)?req.query.month:new Date().toISOString().slice(0,7); res.json(db.prepare(`SELECT a.*,e.employee_code,e.name,e.department,e.designation FROM employee_attendance a JOIN employees e ON e.id=a.employee_id WHERE a.employee_id=? AND substr(a.attendance_date,1,7)=? ORDER BY a.attendance_date`).all(req.params.id,month));});

// Complete employee month sheet. It returns every calendar day, including days not yet saved.
router.get('/hr/attendance/month-sheet', ...auth, requirePerm('attendance.view'), (req,res)=>{
  const month=validMonth(req.query.month)?req.query.month:new Date().toISOString().slice(0,7), employeeId=Number(req.query.employee_id);
  if(!employeeId)return res.status(400).json({error:'Employee is required'});
  const e=db.prepare('SELECT id,employee_code,name,department,designation FROM employees WHERE id=?').get(employeeId); if(!e)return res.status(404).json({error:'Employee not found'});
  if(!ownOr(req,employeeId,'attendance.view'))return res.status(403).json({error:'Access denied'});
  const cfg=employeeConfig(employeeId),[y,m]=month.split('-').map(Number),last=daysInMonth(month),now=localDateTime(),currentDate=now.date;
  const saved=db.prepare('SELECT * FROM employee_attendance WHERE employee_id=? AND substr(attendance_date,1,7)=?').all(employeeId,month),byDate=new Map(saved.map(r=>[r.attendance_date,r]));
  const rows=[];
  for(let d=1;d<=last;d++){
    const date=`${month}-${String(d).padStart(2,'0')}`,dt=new Date(y,m-1,d),weekday=dt.toLocaleDateString('en-US',{weekday:'long'}),off=String(cfg?.weeklyOff||'Sunday').toLowerCase().split(',').map(x=>x.trim()).includes(weekday.toLowerCase()),leaveRow=db.prepare("SELECT leave_type FROM leave_records WHERE employee_id=? AND status='approved' AND start_date<=? AND end_date>=? LIMIT 1").get(employeeId,date,date),r=byDate.get(date);
    let row={id:r?.id||null,employee_id:employeeId,attendance_date:date,weekday,in_time:r?.in_time||null,out_time:r?.out_time||null,break_minutes:r?.break_minutes??cfg?.breakMinutes??0,total_hours:r?.total_hours||0,regular_hours:r?.regular_hours||0,overtime_hours:r?.overtime_hours||0,overtime_amount:r?.overtime_amount||0,status:r?.status||(off?'off':leaveRow?'leave':date>currentDate?'scheduled':'absent'),remarks:r?.remarks||null};
    if(row.in_time&&row.out_time){try{row={...row,...calculateAttendance(employeeId,date,row.in_time,row.out_time,row.break_minutes,row.status)};}catch(_){}}
    rows.push(row);
  }
  const summary={calendar_days:last,working_days:rows.filter(r=>r.status!=='off').length,present_days:rows.filter(r=>['present','late','early_departure'].includes(r.status)).length,absent_days:rows.filter(r=>r.status==='absent').length,leave_days:rows.filter(r=>r.status==='leave').length,late_days:rows.filter(r=>r.status==='late').length,early_departures:rows.filter(r=>r.status==='early_departure').length,missing_in:rows.filter(r=>r.status==='missing_in').length,missing_out:rows.filter(r=>r.status==='missing_out').length,total_hours:round2(rows.reduce((a,r)=>a+Number(r.total_hours||0),0)),regular_hours:round2(rows.reduce((a,r)=>a+Number(r.regular_hours||0),0)),overtime_hours:round2(rows.reduce((a,r)=>a+Number(r.overtime_hours||0),0)),overtime_amount:round2(rows.reduce((a,r)=>a+Number(r.overtime_amount||0),0))};
  res.json({month,employee:e,config:{standard_hours:cfg?.standardHours||8,break_minutes:cfg?.breakMinutes||0,weekly_off:cfg?.weeklyOff||'Sunday',shift:cfg?.shift||null},summary,rows});
});

// Attendance / clocking
router.get('/hr/attendance', ...auth, requirePerm('attendance.view'), (req,res)=>{const month=validMonth(req.query.month)?req.query.month:new Date().toISOString().slice(0,7); let sql=`SELECT a.*,e.employee_code,e.name,e.department,e.designation FROM employee_attendance a JOIN employees e ON e.id=a.employee_id WHERE substr(a.attendance_date,1,7)=?`;const args=[month];if(req.query.employee_id){sql+=' AND a.employee_id=?';args.push(req.query.employee_id);}if(req.query.department){sql+=' AND e.department=?';args.push(req.query.department);}if(req.query.status){sql+=' AND a.status=?';args.push(req.query.status);}sql+=' ORDER BY a.attendance_date DESC,e.name COLLATE NOCASE';const rows=db.prepare(sql).all(...args).map(r=>{if(!r.in_time||!r.out_time)return r;try{return {...r,...calculateAttendance(r.employee_id,r.attendance_date,r.in_time,r.out_time,r.break_minutes,r.status)}}catch(_){return r;}});res.json(rows);});
router.post('/hr/attendance', ...auth, requirePerm('attendance.add'), (req,res)=>{
  const f=req.body||{};if(!f.employee_id||!validDate(f.attendance_date))return res.status(400).json({error:'Employee and valid date are required'});
  if(f.in_time && f.out_time && hoursBetween(f.in_time,f.out_time)===null)return res.status(400).json({error:'Invalid IN/OUT time'});
  if(f.in_time&&f.out_time){const [ih,im]=f.in_time.split(':').map(Number),[oh,om]=f.out_time.split(':').map(Number);if(oh*60+om<ih*60+im)return res.status(400).json({error:'OUT time cannot be earlier than IN time'});}
  const existing=ensureAttendanceDate(f.employee_id,f.attendance_date); if(existing&&!f.id)return res.status(409).json({error:'Attendance already exists for this employee/day. Edit the existing record instead.'});
  const calc=calculateAttendance(f.employee_id,f.attendance_date,f.in_time||null,f.out_time||null,f.break_minutes, f.status);
  let status=f.status||calc.status; if(f.in_time&&!f.out_time)status='missing_out'; if(!f.in_time&&f.out_time)status='missing_in';
  const cfg=employeeConfig(f.employee_id); const shift=cfg?.shift; if(status==='present'&&shift?.start_time&&f.in_time){const grace=Number(shift.grace_minutes||0);const [ih,im]=f.in_time.split(':').map(Number),[sh,sm]=shift.start_time.split(':').map(Number);if(ih*60+im>sh*60+sm+grace)status='late';}
  const data={...calc,status};
  try{
    if(f.id){if(!can(req,'attendance.edit'))return res.status(403).json({error:'Attendance edit permission required'});db.prepare(`UPDATE employee_attendance SET employee_id=?,attendance_date=?,in_time=?,out_time=?,break_minutes=?,total_hours=?,regular_hours=?,overtime_hours=?,overtime_amount=?,status=?,remarks=?,updated_by=?,updated_at=datetime('now') WHERE id=?`).run(f.employee_id,f.attendance_date,f.in_time||null,f.out_time||null,Number(f.break_minutes!=null?f.break_minutes:(cfg?.breakMinutes||0)),data.total_hours,data.regular_hours,data.overtime_hours,data.overtime_amount,status,f.remarks||null,req.user.id,f.id);log(req.user.id,'attendance_updated',`Attendance #${f.id} updated`);
    }else{db.prepare(`INSERT INTO employee_attendance (employee_id,attendance_date,in_time,out_time,break_minutes,total_hours,regular_hours,overtime_hours,overtime_amount,status,remarks,created_by,updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(f.employee_id,f.attendance_date,f.in_time||null,f.out_time||null,Number(f.break_minutes!=null?f.break_minutes:(cfg?.breakMinutes||0)),data.total_hours,data.regular_hours,data.overtime_hours,data.overtime_amount,status,f.remarks||null,req.user.id,req.user.id);log(req.user.id,'attendance_created',`Attendance created for employee #${f.employee_id}`);}
    res.json({ok:true});
  }catch(e){res.status(400).json({error:e.message.includes('UNIQUE')?'Attendance already exists for this employee/day':'Unable to save attendance'});}
});
router.delete('/hr/attendance/:id', ...auth, requirePerm('attendance.delete'), (req,res)=>{db.prepare('DELETE FROM employee_attendance WHERE id=?').run(req.params.id);log(req.user.id,'attendance_deleted',`Deleted attendance #${req.params.id}`);res.json({ok:true});});
router.post('/hr/attendance/process', ...auth, requirePerm('attendance.process'), (req,res)=>{
  const month=String(req.body?.month||''); if(!validMonth(month))return res.status(400).json({error:'Valid month required'});
  try{
    const emps=db.prepare("SELECT id FROM employees WHERE status='active'").all();
    const [y,m]=month.split('-').map(Number), last=daysInMonth(month), todayParts=localDateTime(), maxDay=month===todayParts.date.slice(0,7)?Number(todayParts.date.slice(8,10)):last;
    const upsertAbsent=db.prepare(`INSERT OR IGNORE INTO employee_attendance(employee_id,attendance_date,status,break_minutes,created_by,updated_by) VALUES(?,?,?,COALESCE((SELECT break_minutes FROM employee_attendance WHERE employee_id=? AND attendance_date=?),0),?,?)`);
    const out=db.transaction(()=>{
      for(const e of emps){
        const cfg=employeeConfig(e.id); const offs=String(cfg?.weeklyOff||'Sunday').toLowerCase().split(',').map(x=>x.trim());
        for(let d=1;d<=maxDay;d++){
          const dt=new Date(y,m-1,d), ds=`${month}-${String(d).padStart(2,'0')}`, wd=dt.toLocaleDateString('en-US',{weekday:'long'}).toLowerCase();
          if(offs.includes(wd))continue;
          const approved=db.prepare(`SELECT 1 FROM leave_records WHERE employee_id=? AND status='approved' AND start_date<=? AND end_date>=? LIMIT 1`).get(e.id,ds,ds);
          const existing=ensureAttendanceDate(e.id,ds);
          if(!existing){
            if(approved) db.prepare(`INSERT INTO employee_attendance(employee_id,attendance_date,status,remarks,created_by,updated_by) VALUES(?,?,?,?,?,?)`).run(e.id,ds,'leave','Auto-marked from approved leave',req.user.id,req.user.id);
            else db.prepare(`INSERT INTO employee_attendance(employee_id,attendance_date,status,remarks,created_by,updated_by) VALUES(?,?,?,?,?,?)`).run(e.id,ds,'absent','Auto-marked during monthly processing',req.user.id,req.user.id);
          } else if(approved && ['absent','leave'].includes(existing.status) && !existing.in_time && !existing.out_time && existing.status!=='leave') {
            db.prepare(`UPDATE employee_attendance SET status='leave',remarks='Auto-marked from approved leave',updated_by=?,updated_at=datetime('now') WHERE id=?`).run(req.user.id,existing.id);
          }
        }
      }
      return emps.map(e=>({employee_id:e.id,working_days:workingDaysForEmployee(e.id,month),...attendanceSummary(e.id,month)}));
    })();
    log(req.user.id,'attendance_processed',`Processed attendance ${month} and populated missing working-day records`); res.json({month,employees:out});
  }catch(e){res.status(400).json({error:e.message||'Unable to process attendance'});}
});

// Shifts / working hours / overtime settings
router.get('/hr/shifts', ...auth, requirePerm('attendance.view'), (req,res)=>res.json(db.prepare('SELECT * FROM shifts ORDER BY is_default DESC,name').all()));
router.post('/hr/shifts', ...auth, requirePerm('attendance.edit'), (req,res)=>{const f=req.body||{};if(!f.name)return res.status(400).json({error:'Shift name is required'});try{const i=db.prepare(`INSERT INTO shifts (name,start_time,end_time,grace_minutes,break_minutes,standard_hours,weekly_off,department,is_default,active) VALUES (?,?,?,?,?,?,?,?,?,1)`).run(f.name,f.start_time||'09:00',f.end_time||'18:00',Number(f.grace_minutes)||0,Number(f.break_minutes)||60,Number(f.standard_hours)||8,f.weekly_off||'Sunday',f.department||null,f.is_default?1:0);if(f.is_default)db.prepare('UPDATE shifts SET is_default=0 WHERE id<>?').run(i.lastInsertRowid);res.json({id:i.lastInsertRowid});}catch(e){res.status(400).json({error:'Unable to save shift'});}});
router.put('/hr/shifts/:id', ...auth, requirePerm('attendance.edit'), (req,res)=>{const f=req.body||{};db.prepare(`UPDATE shifts SET name=?,start_time=?,end_time=?,grace_minutes=?,break_minutes=?,standard_hours=?,weekly_off=?,department=?,is_default=?,active=? WHERE id=?`).run(f.name,f.start_time,f.end_time,Number(f.grace_minutes)||0,Number(f.break_minutes)||0,Number(f.standard_hours)||8,f.weekly_off||'Sunday',f.department||null,f.is_default?1:0,f.active===false?0:1,req.params.id);if(f.is_default)db.prepare('UPDATE shifts SET is_default=0 WHERE id<>?').run(req.params.id);res.json({ok:true});});
router.get('/hr/overtime-rules', ...auth, requirePerm('attendance.overtime.view'), (req,res)=>res.json(db.prepare('SELECT * FROM overtime_rules ORDER BY active DESC,id').all()));
router.post('/hr/overtime-rules', ...auth, requirePerm('attendance.overtime.manage'), (req,res)=>{const f=req.body||{};try{const i=db.prepare(`INSERT INTO overtime_rules (name,enabled,minimum_threshold,rounding_minutes,multiplier,normal_hourly_rate,overtime_rate,holiday_multiplier,weekly_off_multiplier,max_hours_per_day,active) VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(f.name||'Default',f.enabled===false?0:1,Number(f.minimum_threshold)||0,Number(f.rounding_minutes)||0,1,Number(f.normal_hourly_rate)||0,Number(f.overtime_rate)||0,Number(f.holiday_multiplier)||2,Number(f.weekly_off_multiplier)||2,Number(f.max_hours_per_day)||0,f.active===false?0:1);if(f.active!==false)db.prepare('UPDATE overtime_rules SET active=0 WHERE id<>?').run(i.lastInsertRowid);res.json({id:i.lastInsertRowid});}catch(e){res.status(400).json({error:e.message||'Unable to save overtime rule'});}});
router.put('/hr/overtime-rules/:id', ...auth, requirePerm('attendance.overtime.manage'), (req,res)=>{const f=req.body||{};try{db.prepare(`UPDATE overtime_rules SET name=?,enabled=?,minimum_threshold=?,rounding_minutes=?,multiplier=?,normal_hourly_rate=?,overtime_rate=?,holiday_multiplier=?,weekly_off_multiplier=?,max_hours_per_day=?,active=? WHERE id=?`).run(f.name||'Rule',f.enabled===false?0:1,Number(f.minimum_threshold)||0,Number(f.rounding_minutes)||0,1,Number(f.normal_hourly_rate)||0,Number(f.overtime_rate)||0,Number(f.holiday_multiplier)||2,Number(f.weekly_off_multiplier)||2,Number(f.max_hours_per_day)||0,f.active===false?0:1,req.params.id);if(f.active!==false)db.prepare('UPDATE overtime_rules SET active=0 WHERE id<>?').run(req.params.id);res.json({ok:true});}catch(e){res.status(400).json({error:e.message||'Unable to update overtime rule'});}});
router.delete('/hr/overtime-rules/:id', ...auth, requirePerm('attendance.overtime.manage'), (req,res)=>{const inUse=db.prepare('SELECT COUNT(*) c FROM employees WHERE overtime_rule_id=?').get(req.params.id).c;if(inUse)return res.status(400).json({error:`This overtime rule is assigned to ${inUse} employee(s). Reassign them before deleting it.`});db.prepare('DELETE FROM overtime_rules WHERE id=?').run(req.params.id);res.json({ok:true});});
router.get('/hr/settings', ...auth, requirePerm('employee.view'), (req,res)=>res.json({standard_hours_per_day:numSetting('hr_standard_hours_per_day',8),break_minutes:numSetting('hr_break_minutes',60),weekly_off:setting('hr_weekly_off','Sunday'),}));
router.put('/hr/settings', ...auth, requirePerm('system.settings'), (req,res)=>{for(const [k,v] of Object.entries({hr_standard_hours_per_day:req.body?.standard_hours_per_day,hr_break_minutes:req.body?.break_minutes,hr_weekly_off:req.body?.weekly_off})) if(v!==undefined) db.prepare(`INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`).run(k,String(v));log(req.user.id,'hr_settings_updated','Updated HR working-hour settings');res.json({ok:true});});

// Leave
router.get('/hr/leave', ...auth, requirePerm('leave.view'), (req,res)=>{const month=validMonth(req.query.month)?req.query.month:null;let sql=`SELECT l.*,e.employee_code,e.name,e.department FROM leave_records l JOIN employees e ON e.id=l.employee_id`;const a=[];if(month){sql+=' WHERE substr(l.start_date,1,7)=?';a.push(month);}sql+=' ORDER BY l.start_date DESC';res.json(db.prepare(sql).all(...a));});
router.post('/hr/leave', ...auth, requirePerm('leave.apply'), (req,res)=>{const f=req.body||{};if(!f.employee_id||!validDate(f.start_date)||!validDate(f.end_date))return res.status(400).json({error:'Employee and valid dates are required'});const i=db.prepare(`INSERT INTO leave_records(employee_id,leave_type,start_date,end_date,days,status,reason,created_by) VALUES(?,?,?,?,?,?,?,?)`).run(f.employee_id,f.leave_type||'Annual',f.start_date,f.end_date,Math.max(1,Number(f.days)||1),f.status||'pending',f.reason||null,req.user.id);res.json({id:i.lastInsertRowid});});
router.put('/hr/leave/:id', ...auth, requirePerm('leave.edit'), (req,res)=>{const f=req.body||{};db.prepare(`UPDATE leave_records SET leave_type=?,start_date=?,end_date=?,days=?,status=?,reason=?,approved_by=?,approved_at=CASE WHEN ?='approved' THEN datetime('now') ELSE approved_at END WHERE id=?`).run(f.leave_type,f.start_date,f.end_date,Number(f.days)||1,f.status||'pending',f.reason||null,req.user.id,f.status||'pending',req.params.id);res.json({ok:true});});
router.delete('/hr/leave/:id', ...auth, requirePerm('leave.delete'), (req,res)=>{db.prepare('DELETE FROM leave_records WHERE id=?').run(req.params.id);res.json({ok:true});});

// Advances
router.get('/hr/advances', ...auth, requirePerm('payroll.view'), (req,res)=>res.json(db.prepare(`SELECT a.*,e.employee_code,e.name,round(a.amount-a.recovered_amount,2) balance FROM employee_advances a JOIN employees e ON e.id=a.employee_id ORDER BY a.advance_date DESC,a.id DESC`).all()));
router.post('/hr/advances', ...auth, requirePerm('payroll.edit'), (req,res)=>{const f=req.body||{},amount=Number(f.amount)||0;if(!f.employee_id||amount<=0||!validDate(f.advance_date))return res.status(400).json({error:'Employee, positive amount and valid date are required'});const i=db.prepare(`INSERT INTO employee_advances(employee_id,amount,advance_date,recovery_per_month,remarks,created_by) VALUES(?,?,?,?,?,?)`).run(f.employee_id,round2(amount),f.advance_date,Math.max(0,Number(f.recovery_per_month)||0),f.remarks||null,req.user.id);log(req.user.id,'employee_advance_created',`Advance #${i.lastInsertRowid} created`);res.json({id:i.lastInsertRowid});});
router.put('/hr/advances/:id/recover', ...auth, requirePerm('payroll.edit'), (req,res)=>{const amount=Number(req.body?.amount)||0,row=db.prepare('SELECT * FROM employee_advances WHERE id=?').get(req.params.id);if(!row||amount<=0)return res.status(400).json({error:'Invalid advance or recovery amount'});const recovery=Math.min(amount,row.amount-row.recovered_amount);db.prepare(`UPDATE employee_advances SET recovered_amount=recovered_amount+?,status=CASE WHEN recovered_amount+? >= amount THEN 'closed' ELSE 'open' END WHERE id=?`).run(recovery,recovery,row.id);res.json({ok:true});});

router.get('/hr/payroll/preview', ...auth, requirePerm('payroll.generate.individual'), (req,res)=>{const month=String(req.query.month||''),id=Number(req.query.employee_id);if(!validMonth(month)||!id)return res.status(400).json({error:'Employee and payroll month are required'});try{res.json(buildPayrollEmployee(id,month,Number(req.query.working_days)||null))}catch(e){res.status(400).json({error:e.message})}});
router.get('/hr/payroll/preview-all', ...auth, requirePerm('payroll.generate.all'), (req,res)=>{const month=String(req.query.month||'');if(!validMonth(month))return res.status(400).json({error:'Payroll month must be YYYY-MM'});const employees=db.prepare("SELECT id,name,employee_code,status,basic_salary FROM employees WHERE status='active' ORDER BY name").all();const rows=[],issues=[];for(const e of employees){if(Number(e.basic_salary||0)<=0){issues.push({employee_id:e.id,employee:e.name,issue:'No basic salary configured'});continue;}try{rows.push(buildPayrollEmployee(e.id,month,Number(req.query.working_days)||null));}catch(err){issues.push({employee_id:e.id,employee:e.name,issue:err.message});}}res.json({month,eligible:rows.length,employees:rows,issues});});
router.get('/hr/holidays', ...auth, requirePerm('attendance.view'), (req,res)=>res.json(db.prepare('SELECT * FROM holidays ORDER BY holiday_date DESC').all()));
router.post('/hr/holidays', ...auth, requirePerm('attendance.settings'), (req,res)=>{if(!validDate(req.body?.holiday_date)||!req.body?.name)return res.status(400).json({error:'Holiday date and name are required'});db.prepare('INSERT INTO holidays(holiday_date,name,created_by) VALUES(?,?,?)').run(req.body.holiday_date,req.body.name,req.user.id);res.json({ok:true})});
router.delete('/hr/holidays/:id', ...auth, requirePerm('attendance.settings'), (req,res)=>{db.prepare('DELETE FROM holidays WHERE id=?').run(req.params.id);res.json({ok:true})});

// Salary payment module — payment is a separate accounting event from payroll generation.
function ensureSalaryPayment(entry) {
  let row = db.prepare('SELECT * FROM salary_payments WHERE payroll_entry_id=?').get(entry.id);
  if (!row) {
    const info = db.prepare(`INSERT INTO salary_payments(payroll_entry_id,employee_id,payroll_month,net_salary,payment_status)
      VALUES(?,?,?,?,'unpaid')`).run(entry.id, entry.employee_id, entry.payroll_month, round2(entry.net_salary));
    row = db.prepare('SELECT * FROM salary_payments WHERE id=?').get(info.lastInsertRowid);
  } else if (row.net_salary !== round2(entry.net_salary) && row.payment_status !== 'paid') {
    db.prepare('UPDATE salary_payments SET net_salary=?,updated_at=datetime(\'now\') WHERE id=?').run(round2(entry.net_salary), row.id);
    row = db.prepare('SELECT * FROM salary_payments WHERE id=?').get(row.id);
  }
  return row;
}
function salaryPaymentRows(q={}) {
  let sql = `SELECT sp.id, COALESCE(sp.employee_id,p.employee_id) employee_id, pp.payroll_month, COALESCE(sp.net_salary,p.net_salary) net_salary,
    COALESCE(sp.payment_status,'unpaid') payment_status, sp.payment_date, sp.recorded_at, sp.paid_by, sp.payment_reference, sp.remarks, sp.expense_id,
    p.id payroll_entry_id, p.basic_salary, p.allowances, p.overtime_amount, p.gross_salary, p.absent_deduction, p.advance_deduction, p.other_deductions,
    p.net_salary payroll_net_salary, p.present_days,p.absent_days,p.leave_days,p.overtime_hours,p.regular_hours,p.total_hours,p.working_days,
    pp.id payroll_period_id, pp.status payroll_status, e.employee_code, e.name employee_name, e.department,
    COALESCE(pos.name,e.designation) position, u.name paid_by_name
    FROM payroll_entries p JOIN payroll_periods pp ON pp.id=p.payroll_period_id JOIN employees e ON e.id=p.employee_id
    LEFT JOIN salary_payments sp ON sp.payroll_entry_id=p.id LEFT JOIN positions pos ON pos.id=e.position_id LEFT JOIN users u ON u.id=sp.paid_by WHERE 1=1`;
  const a=[];
  if(validMonth(q.month)) { sql+=' AND pp.payroll_month=?'; a.push(q.month); }
  if(q.year && /^\d{4}$/.test(String(q.year))) { sql+=' AND substr(pp.payroll_month,1,4)=?'; a.push(String(q.year)); }
  if(q.employee_id) { sql+=' AND COALESCE(sp.employee_id,p.employee_id)=?'; a.push(Number(q.employee_id)); }
  if(q.employee_ids) { const ids=String(q.employee_ids).split(',').map(Number).filter(Boolean); if(ids.length){ sql+=` AND COALESCE(sp.employee_id,p.employee_id) IN (${ids.map(()=>'?').join(',')})`; a.push(...ids); } }
  if(q.department) { sql+=' AND e.department=?'; a.push(q.department); }
  if(q.position_id) { sql+=' AND e.position_id=?'; a.push(Number(q.position_id)); }
  if(q.status && ['unpaid','paid'].includes(q.status)) { sql+=" AND COALESCE(sp.payment_status,'unpaid')=?"; a.push(q.status); }
  if(validDate(q.payment_from)) { sql+=' AND sp.payment_date>=?'; a.push(q.payment_from); }
  if(validDate(q.payment_to)) { sql+=' AND sp.payment_date<=?'; a.push(q.payment_to); }
  sql+=' ORDER BY sp.payment_date DESC, e.name';
  return db.prepare(sql).all(...a);
}
function paymentDateTime(input) {
  if(!input) return localDateTime().date;
  const v=String(input); return validDate(v.slice(0,10)) ? v : null;
}
function recordSalaryPayment(entryId, userId, body={}) {
  const entry=db.prepare(`SELECT p.*,pp.payroll_month,pp.status payroll_status,e.employee_code,e.name employee_name
    FROM payroll_entries p JOIN payroll_periods pp ON pp.id=p.payroll_period_id JOIN employees e ON e.id=p.employee_id WHERE p.id=?`).get(entryId);
  if(!entry) throw new Error('Payroll entry not found');
  if(entry.payroll_status==='paid') throw new Error('Paid payroll cannot be changed');
  // Locking freezes recalculation/editing, but it must NOT block the actual salary payment.
  // An authorized accountant can therefore pay a locked payroll entry, while any payroll
  // data change still requires unlocking the period first.
  const current=ensureSalaryPayment(entry);
  if(current.payment_status==='paid') return {already:true,payment:current,entry};
  const payDate=paymentDateTime(body.payment_date);
  if(!payDate) throw new Error('Payment date must be YYYY-MM-DD');
  const result=db.transaction(()=>{
    const expense=db.prepare(`INSERT INTO expenses(category,description,amount,expense_date,created_by,payment_status,payment_reference) VALUES(?,?,?,?,?,'paid',?)`).run(
      'Salaries & Wages', `${entry.name} — ${entry.payroll_month} Salary`, round2(entry.net_salary), payDate, userId, body.payment_reference||null);
    db.prepare(`UPDATE salary_payments SET payment_status='paid',payment_date=?,recorded_at=datetime('now'),paid_by=?,payment_reference=?,remarks=?,expense_id=?,updated_at=datetime('now') WHERE id=?`)
      .run(payDate,userId,body.payment_reference||null,body.remarks||null,expense.lastInsertRowid,current.id);
    db.prepare(`INSERT INTO salary_payment_audit(salary_payment_id,employee_id,payroll_month,previous_status,new_status,salary_amount,payment_date,changed_by,payment_reference,remarks)
      VALUES(?,?,?,?,?,?,?,?,?,?)`).run(current.id,entry.employee_id,entry.payroll_month,'unpaid','paid',round2(entry.net_salary),payDate,userId,body.payment_reference||null,body.remarks||null);
    log(userId,'salary_paid',`${entry.name} — ${entry.payroll_month} — ${round2(entry.net_salary)} paid; salary expense #${expense.lastInsertRowid}`);
    return {expense_id:Number(expense.lastInsertRowid)};
  })();
  return {already:false,payment:db.prepare('SELECT * FROM salary_payments WHERE id=?').get(current.id),entry,expense_id:result.expense_id};
}

router.get('/hr/salary-payments', ...auth, requirePerm('payroll.payment.view'), (req,res)=>{
  // Upgrade legacy generated payrolls lazily so every payroll entry has a payment record.
  const periodSql=validMonth(req.query?.month)?'SELECT id FROM payroll_periods WHERE payroll_month=?':'SELECT id FROM payroll_periods';
  const periods=validMonth(req.query?.month)?db.prepare(periodSql).all(req.query.month):db.prepare(periodSql).all();
  periods.forEach(period=>db.prepare('SELECT * FROM payroll_entries WHERE payroll_period_id=?').all(period.id).forEach(ensureSalaryPayment));
  res.json(salaryPaymentRows(req.query||{}));
});
router.get('/hr/salary-payments/:id', ...auth, requirePerm('payroll.payment.view'), (req,res)=>{
  const row=salaryPaymentRows({}).find(x=>Number(x.id)===Number(req.params.id));
  if(!row)return res.status(404).json({error:'Salary payment record not found'}); res.json(row);
});
router.put('/hr/salary-payments/:id/pay', ...auth, requirePerm('payroll.payment.manage'), (req,res)=>{
  const sp=db.prepare('SELECT * FROM salary_payments WHERE id=?').get(req.params.id); if(!sp)return res.status(404).json({error:'Salary payment record not found'});
  try{const result=recordSalaryPayment(sp.payroll_entry_id,req.user.id,req.body||{});if(result.already)return res.status(409).json({error:'Salary has already been paid and recorded as an expense.',payment:result.payment});res.json({ok:true,message:'Salary marked as paid and recorded as a Salaries & Wages expense.',...result});}
  catch(e){res.status(400).json({error:e.message||'Unable to record salary payment'});}
});
router.put('/hr/salary-payments/:id', ...auth, requirePerm('payroll.payment.manage'), (req,res)=>{
  const sp=db.prepare('SELECT * FROM salary_payments WHERE id=?').get(req.params.id);
  if(!sp)return res.status(404).json({error:'Salary payment record not found'});
  if(sp.payment_status!=='paid')return res.status(400).json({error:'Only paid salary records can be corrected here. Use Mark Salary as Paid for unpaid records.'});
  const date=paymentDateTime(req.body?.payment_date); if(!date)return res.status(400).json({error:'Payment date must be YYYY-MM-DD'});
  try{db.transaction(()=>{
    db.prepare(`UPDATE salary_payments SET payment_date=?,payment_reference=?,remarks=?,updated_at=datetime('now') WHERE id=?`).run(date,req.body?.payment_reference||null,req.body?.remarks||null,sp.id);
    const entry=db.prepare('SELECT p.*,pp.payroll_month FROM payroll_entries p JOIN payroll_periods pp ON pp.id=p.payroll_period_id WHERE p.id=?').get(sp.payroll_entry_id);
    const emp=db.prepare('SELECT name FROM employees WHERE id=?').get(sp.employee_id || entry?.employee_id);
    if(sp.expense_id) db.prepare(`UPDATE expenses SET expense_date=?,description=?,payment_status='paid',payment_reference=? WHERE id=?`).run(date,`${emp?.name||'Employee'} — ${entry?.payroll_month||sp.payroll_month} Salary`,req.body?.payment_reference||null,sp.expense_id);
    db.prepare(`INSERT INTO salary_payment_audit(salary_payment_id,employee_id,payroll_month,previous_status,new_status,salary_amount,payment_date,changed_by,payment_reference,remarks) VALUES(?,?,?,?,?,?,?,?,?,?)`).run(sp.id,sp.employee_id || entry?.employee_id,entry?.payroll_month || sp.payroll_month,'paid','paid',sp.net_salary,date,req.user.id,req.body?.payment_reference||null,`Payment details corrected${req.body?.remarks?': '+req.body.remarks:''}`);
    log(req.user.id,'salary_payment_corrected',`Salary payment #${sp.id} corrected; payment date ${date}`);
  })(); res.json({ok:true,message:'Salary payment details updated.'});}catch(e){res.status(400).json({error:e.message||'Unable to update salary payment'});}
});
router.post('/hr/salary-payments/bulk-pay', ...auth, requirePerm('payroll.payment.manage'), (req,res)=>{
  const ids=Array.isArray(req.body?.payment_ids)?req.body.payment_ids.map(Number).filter(Boolean):[]; if(!ids.length)return res.status(400).json({error:'Select at least one salary'});
  const payment_date=req.body?.payment_date;
  try{const results=db.transaction(()=>ids.map(id=>{const sp=db.prepare('SELECT * FROM salary_payments WHERE id=?').get(id);if(!sp)throw new Error(`Salary payment #${id} not found`);return recordSalaryPayment(sp.payroll_entry_id,req.user.id,{payment_date,payment_reference:req.body?.payment_reference,remarks:req.body?.remarks});}))();
    const paid=results.filter(x=>!x.already).length,already=results.filter(x=>x.already).length; res.json({ok:true,paid,already,message:already?`${paid} salary payment(s) recorded; ${already} already paid.`:`${paid} salary payment(s) marked as paid.`});
  }catch(e){res.status(400).json({error:e.message||'Unable to record bulk salary payment'});}
});
router.get('/hr/salary-pay-sheet/pdf', ...auth, requirePerm('payroll.pay_sheet.print'), (req,res)=>{
  let month=validMonth(req.query?.month)?req.query.month:null;
  const periods=month?db.prepare('SELECT id FROM payroll_periods WHERE payroll_month=?').all(month):db.prepare('SELECT id FROM payroll_periods').all();
  periods.forEach(period=>db.prepare('SELECT * FROM payroll_entries WHERE payroll_period_id=?').all(period.id).forEach(ensureSalaryPayment));
  const rows=salaryPaymentRows(req.query||{}); if(!month && rows[0]?.payroll_month) month=rows[0].payroll_month; if(!month) month=new Date().toISOString().slice(0,7); if(!rows.length)return res.status(400).json({error:`No generated payroll found for ${month}. Generate payroll before printing the salary sheet.`});
  const doc=new PDFDocument({margin:24,size:'A4',layout:'landscape'});
  res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition',`inline; filename="salary-pay-sheet-${month}.pdf"`);doc.pipe(res);
  const org=setting('cafe_name','The Common Grounds');
  doc.font('Helvetica-Bold').fontSize(18).text(`${org} — EMPLOYEE SALARY PAYMENT SHEET`,{align:'center'});
  doc.font('Helvetica').fontSize(11).text(`Payroll Month: ${month}`,{align:'center'});
  doc.moveDown(0.7);
  const headers=['S.No','Employee ID','Employee Name','Position','Department','Present','Absent','Leave','OT Hrs','Basic / Earned','OT Amount','Allowances','Deductions','Net Salary','Status','Signature'];
  const widths=[25,48,70,60,55,34,34,32,40,58,55,52,52,65,45,60];
  let y=doc.y;
  const drawHeader=()=>{let x=24;doc.font('Helvetica-Bold').fontSize(6.5);headers.forEach((h,i)=>{doc.rect(x,y,widths[i],24).stroke();doc.text(h,x+2,y+5,{width:widths[i]-4,align:'center'});x+=widths[i];});y+=24;doc.font('Helvetica').fontSize(6.3);};
  const drawSummary=()=>{
    const totals=rows.reduce((a,r)=>{a.present+=Number(r.present_days||0);a.absent+=Number(r.absent_days||0);a.leave+=Number(r.leave_days||0);a.ot+=Number(r.overtime_hours||0);a.basic+=Number(r.basic_salary||0);a.ota+=Number(r.overtime_amount||0);a.allow+=Number(r.allowances||0);a.deduct+=Number(r.absent_deduction||0)+Number(r.advance_deduction||0)+Number(r.other_deductions||0);a.net+=Number(r.net_salary||0);return a;},{present:0,absent:0,leave:0,ot:0,basic:0,ota:0,allow:0,deduct:0,net:0});
    const summary=[
      ['TOTAL PRESENT',totals.present.toFixed(2)],
      ['TOTAL ABSENT',totals.absent.toFixed(2)],
      ['TOTAL LEAVE',totals.leave.toFixed(2)],
      ['TOTAL OT HOURS',totals.ot.toFixed(2)+' h'],
      ['TOTAL BASIC / EARNED','PKR '+money(totals.basic)],
      ['TOTAL OT AMOUNT','PKR '+money(totals.ota)],
      ['TOTAL ALLOWANCES','PKR '+money(totals.allow)],
      ['TOTAL DEDUCTIONS','PKR '+money(totals.deduct)],
      ['TOTAL NET SALARY','PKR '+money(totals.net)]
    ];
    y+=10;
    doc.font('Helvetica-Bold').fontSize(9).text('PAYROLL TOTALS',24,y);
    y+=16;
    const gap=6, cardW=(785-gap*2)/3, cardH=28;
    summary.forEach((item,idx)=>{
      const col=idx%3,row=Math.floor(idx/3);
      const x=24+col*(cardW+gap);
      const yy=y+row*(cardH+7);
      doc.roundedRect(x,yy,cardW,cardH,4).lineWidth(0.8).stroke();
      doc.font('Helvetica-Bold').fontSize(6.8).text(item[0],x+6,yy+5,{width:cardW*0.56-8});
      doc.font('Helvetica-Bold').fontSize(8.2).text(item[1],x+cardW*0.56,yy+4,{width:cardW*0.44-6,align:'right'});
    });
    y+=3*(cardH+7)+4;
    return totals;
  };
  drawHeader();
  rows.forEach((r,i)=>{
    if(y>500){doc.addPage();y=24;drawHeader();}
    const vals=[i+1,r.employee_code||r.employee_id,r.employee_name,r.position||'-',r.department||'-',Number(r.present_days||0).toFixed(2),Number(r.absent_days||0).toFixed(2),Number(r.leave_days||0).toFixed(2),Number(r.overtime_hours||0).toFixed(2),`PKR ${money(r.basic_salary)}`,`PKR ${money(r.overtime_amount)}`,`PKR ${money(r.allowances)}`,`PKR ${money(Number(r.absent_deduction)+Number(r.advance_deduction)+Number(r.other_deductions))}`,`PKR ${money(r.net_salary)}`,r.payment_status==='paid'?'Paid':'Unpaid',''];
    let x=24;vals.forEach((v,j)=>{doc.rect(x,y,widths[j],26).stroke();doc.fontSize(6.2).text(String(v),x+2,y+8,{width:widths[j]-4,align:[5,6,7,8,9,10,11,12,13].includes(j)?'right':'left'});x+=widths[j];});y+=26;
  });
  drawSummary();
  const lines=['Prepared By: __________________________________________','Checked By: ___________________________________________','Approved By: __________________________________________','Accountant/Admin Signature: ____________________________','Date: ________________________________________________'];
  doc.font('Helvetica').fontSize(9);lines.forEach(line=>{doc.text(line,40,y);y+=20;});
  doc.end();
});

// Payroll
router.get('/hr/payroll', ...auth, requirePerm('payroll.view'), (req,res)=>{const month=validMonth(req.query.month)?req.query.month:new Date().toISOString().slice(0,7);const period=db.prepare('SELECT * FROM payroll_periods WHERE payroll_month=?').get(month);if(!period)return res.json({period:null,entries:[]});const entries=db.prepare(`SELECT p.*,e.employee_code,e.name,e.department,e.designation,e.position_id,COALESCE(pos.name,e.designation) position_name,COALESCE(sp.payment_status,'unpaid') payment_status,sp.payment_date,sp.paid_by,sp.expense_id FROM payroll_entries p JOIN employees e ON e.id=p.employee_id LEFT JOIN positions pos ON pos.id=e.position_id LEFT JOIN salary_payments sp ON sp.payroll_entry_id=p.id WHERE p.payroll_period_id=? ORDER BY e.name`).all(period.id);entries.forEach(ensureSalaryPayment);res.json({period,entries:entries.map(e=>({...e,...(db.prepare('SELECT payment_status,payment_date,paid_by,expense_id FROM salary_payments WHERE payroll_entry_id=?').get(e.id)||{})}))});});
function generatePayroll(month,employeeIds,workingDays,createdBy,regenerate=false){
  if(!createdBy) throw new Error('Authenticated user is required to generate payroll');
  if(!validMonth(month)) throw new Error('Payroll month must be YYYY-MM');
  const existing=db.prepare('SELECT * FROM payroll_periods WHERE payroll_month=?').get(month);
  if(existing?.status==='paid'||existing?.status==='locked') throw new Error('Payroll is locked/paid and cannot be regenerated');
  const ids=(employeeIds?.length?employeeIds:db.prepare("SELECT id FROM employees WHERE status='active' ORDER BY name").all().map(x=>x.id)).map(Number).filter(Boolean);
  if(!ids.length) throw new Error('No active employees found for the selected payroll period.');
  const employees=ids.map(id=>db.prepare("SELECT * FROM employees WHERE id=? AND status='active'").get(id)).filter(Boolean);
  const missing=ids.filter(id=>!employees.some(e=>e.id===id));
  if(missing.length) throw new Error(`Some selected employees are not active: ${missing.join(', ')}`);
  const noSalary=employees.filter(e=>Number(e.basic_salary||0)<=0);
  if(noSalary.length) throw new Error(`Payroll cannot be generated because these active employees have no basic salary: ${noSalary.map(e=>e.name).join(', ')}`);
  if(existing && !regenerate){
    const found=ids.filter(id=>db.prepare('SELECT 1 FROM payroll_entries WHERE payroll_period_id=? AND employee_id=?').get(existing.id,id));
    if(found.length) throw new Error(found.length===1?'Payroll already exists for this employee and month. Use Regenerate Payroll to recalculate it.':'Payroll already exists for one or more selected employees in this month. Use Regenerate Payroll to recalculate it.');
  }
  return db.transaction(()=>{
    let pid;
    if(existing){
      pid=existing.id;
      if(regenerate){
        if(!employeeIds?.length){db.prepare('DELETE FROM payroll_entries WHERE payroll_period_id=?').run(pid);}
        else {const qs=ids.map(()=>'?').join(',');db.prepare(`DELETE FROM payroll_entries WHERE payroll_period_id=? AND employee_id IN (${qs})`).run(pid,...ids);}
      }
      db.prepare(`UPDATE payroll_periods SET working_days=?,period_start=?,period_end=?,status='generated',generated_at=datetime('now'),created_by=? WHERE id=?`).run(workingDays||existing.working_days||daysInMonth(month),`${month}-01`,`${month}-${String(daysInMonth(month)).padStart(2,'0')}`,createdBy,pid);
    } else {
      pid=db.prepare(`INSERT INTO payroll_periods(payroll_month,period_start,period_end,working_days,status,generated_at,created_by) VALUES(?,?,?,?,'generated',datetime('now'),?)`).run(month,`${month}-01`,`${month}-${String(daysInMonth(month)).padStart(2,'0')}`,workingDays||daysInMonth(month),createdBy).lastInsertRowid;
    }
    const ins=db.prepare(`INSERT INTO payroll_entries(payroll_period_id,employee_id,basic_salary,allowances,overtime_amount,gross_salary,absent_deduction,advance_deduction,other_deductions,net_salary,present_days,payable_days,absent_days,leave_days,half_days,overtime_hours,regular_hours,total_hours,working_days,late_days,early_departures,missing_in,missing_out) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const item=db.prepare(`INSERT INTO payroll_items(payroll_period_id,payroll_entry_id,item_type,item_name,amount,quantity,rate) VALUES(?,?,?,?,?,?,?)`);
    const created=[];
    for(const id of ids){
      const p=buildPayrollEmployee(id,month,workingDays);
      const ei=ins.run(pid,id,p.basic_salary,p.allowances,p.overtime_amount,p.gross_salary,p.absent_deduction,p.advance_deduction,p.other_deductions,p.net_salary,p.present_days,p.payable_days,p.absent_days,p.leave_days,p.half_days,p.overtime_hours,p.regular_hours,p.total_hours,p.working_days,p.late_days,p.early_departures,p.missing_in,p.missing_out).lastInsertRowid;
      ensureSalaryPayment({...p,id:ei,payroll_month:month});
      if(p.allowances) item.run(pid,ei,'allowance','Monthly Allowances',p.allowances,1,p.allowances);
      if(p.overtime_amount) item.run(pid,ei,'overtime','Overtime',p.overtime_amount,p.overtime_hours,p.overtime_rate);
      if(p.absent_deduction) item.run(pid,ei,'deduction','Absence Deduction',-p.absent_deduction,1,p.absent_deduction);
      if(p.advance_deduction) item.run(pid,ei,'deduction','Advance Recovery',-p.advance_deduction,1,p.advance_deduction);
      if(p.other_deductions) item.run(pid,ei,'deduction','Other Deductions',-p.other_deductions,1,p.other_deductions);
      created.push(db.prepare('SELECT * FROM payroll_entries WHERE id=?').get(ei));
    }
    return {id:Number(pid),entries:created,count:created.length};
  })();
}
router.post('/hr/payroll/generate', ...auth, requirePerm('payroll.generate.all'), (req,res)=>{const month=String(req.body?.payroll_month||'');if(!validMonth(month))return res.status(400).json({error:'Payroll month must be YYYY-MM'});try{const result=generatePayroll(month,req.body?.employee_ids?.map(Number),Number(req.body?.working_days)||null,req.user.id,!!req.body?.regenerate);log(req.user.id,'payroll_generated',`Generated payroll ${month} (${result.count} employee(s))`);res.json(result);}catch(e){res.status(400).json({error:e.message});}});
router.post('/hr/payroll/generate-individual', ...auth, requirePerm('payroll.generate.individual'), (req,res)=>{const month=String(req.body?.payroll_month||''),id=Number(req.body?.employee_id);if(!validMonth(month)||!id)return res.status(400).json({error:'Employee and payroll month are required'});try{const result=generatePayroll(month,[id],Number(req.body?.working_days)||null,req.user.id,!!req.body?.regenerate);res.json(result);}catch(e){res.status(400).json({error:e.message});}});
router.put('/hr/payroll/:id/status', ...auth, (req,res)=>{const status=req.body?.status,allowed=['draft','generated','approved','paid','locked'];if(!allowed.includes(status))return res.status(400).json({error:'Invalid payroll status'});const p=db.prepare('SELECT * FROM payroll_periods WHERE id=?').get(req.params.id);if(!p)return res.status(404).json({error:'Payroll period not found'});const required=status==='approved'?'payroll.approve':status==='locked'?'payroll.lock':status==='paid'?'payroll.approve':(p.status==='locked'&&status==='generated')?'payroll.unlock':'payroll.edit';if(!can(req,required))return res.status(403).json({error:'Permission required',permission:required});if(p.status==='paid'&&status!=='paid')return res.status(400).json({error:'Paid payroll cannot be changed'});if(p.status==='locked'&&status==='generated'){const paidCount=db.prepare(`SELECT COUNT(*) c FROM salary_payments sp JOIN payroll_entries pe ON pe.id=sp.payroll_entry_id WHERE pe.payroll_period_id=? AND sp.payment_status='paid'`).get(p.id).c;if(paidCount)return res.status(400).json({error:'Locked payroll cannot be unlocked after salary payment has been recorded. Correct the payment first.'});}if(status==='paid'){const total=db.prepare('SELECT COUNT(*) c FROM payroll_entries WHERE payroll_period_id=?').get(p.id).c;const unpaid=db.prepare(`SELECT COUNT(*) c FROM payroll_entries pe LEFT JOIN salary_payments sp ON sp.payroll_entry_id=pe.id WHERE pe.payroll_period_id=? AND COALESCE(sp.payment_status,'unpaid')<>'paid'`).get(p.id).c;if(!total)return res.status(400).json({error:'Cannot mark an empty payroll period as paid.'});if(unpaid)return res.status(400).json({error:`Cannot mark payroll as paid: ${unpaid} salary payment(s) are still unpaid. Record the actual salary payments first.`});}db.prepare(`UPDATE payroll_periods SET status=?,approved_at=CASE WHEN ?='approved' THEN datetime('now') ELSE approved_at END,locked_at=CASE WHEN ?='locked' THEN datetime('now') ELSE locked_at END,paid_at=CASE WHEN ?='paid' THEN datetime('now') ELSE paid_at END WHERE id=?`).run(status,status,status,status,p.id);db.prepare(`INSERT INTO payroll_history(payroll_period_id,action,previous_status,new_status,changed_by,changed_at,details) VALUES(?,?,?,?,?,datetime('now'),?)`).run(p.id,'status_change',p.status,status,req.user.id,`Payroll ${p.payroll_month}: ${p.status} → ${status}`);log(req.user.id,'payroll_status_changed',`Payroll ${p.payroll_month}: ${p.status} → ${status}`);res.json({ok:true});});
router.get('/hr/payroll/:periodId/employee/:employeeId', ...auth, requirePerm('payroll.view'), (req,res)=>{const row=db.prepare(`SELECT p.*,e.employee_code,e.name,e.department,e.designation,e.cnic,e.phone,e.join_date,e.bank_name,e.account_no FROM payroll_entries p JOIN employees e ON e.id=p.employee_id WHERE p.payroll_period_id=? AND p.employee_id=?`).get(req.params.periodId,req.params.employeeId);if(!row)return res.status(404).json({error:'Payroll entry not found'});res.json({...row,items:db.prepare('SELECT * FROM payroll_items WHERE payroll_entry_id=?').all(row.id)});});

// Employee self-service: read-only own records.
router.get('/hr/my-attendance', ...auth, (req,res)=>{if(!req.user.employee_id||!can(req,'attendance.view'))return res.status(403).json({error:'Access denied'});const month=validMonth(req.query.month)?req.query.month:new Date().toISOString().slice(0,7);res.json(db.prepare('SELECT * FROM employee_attendance WHERE employee_id=? AND substr(attendance_date,1,7)=? ORDER BY attendance_date').all(req.user.employee_id,month));});
router.get('/hr/my-payroll', ...auth, (req,res)=>{if(!req.user.employee_id||!can(req,'payroll.salary_slip.view'))return res.status(403).json({error:'Access denied'});const month=validMonth(req.query.month)?req.query.month:new Date().toISOString().slice(0,7);res.json(db.prepare(`SELECT p.*,pp.payroll_month,pp.status FROM payroll_entries p JOIN payroll_periods pp ON pp.id=p.payroll_period_id WHERE p.employee_id=? AND pp.payroll_month=?`).get(req.user.employee_id,month)||null);});

// Reports + exports
function reportRows(type,params){
  const {from,to,employeeId,department,positionId}=params; const argsBase=[from,to];
  const empFilter=(alias='e')=>{let x='',a=[];if(employeeId){x+=` AND ${alias}.id=?`;a.push(employeeId);}if(department){x+=` AND ${alias}.department=?`;a.push(department);}if(positionId){x+=` AND ${alias}.position_id=?`;a.push(positionId);}return {x,a};};
  if(type==='attendance'){const f=empFilter();return db.prepare(`SELECT a.attendance_date date,e.employee_code employee_id,e.name,e.department,COALESCE(pos.name,e.designation) position,a.in_time,a.out_time,a.total_hours,a.regular_hours,a.overtime_hours,a.overtime_amount,a.status,a.remarks FROM employee_attendance a JOIN employees e ON e.id=a.employee_id LEFT JOIN positions pos ON pos.id=e.position_id WHERE a.attendance_date BETWEEN ? AND ?${f.x} ORDER BY a.attendance_date,e.name`).all(...argsBase,...f.a);}
  if(type==='attendance-payroll'){const f=empFilter();return db.prepare(`SELECT e.employee_code employee_id,e.name,e.department,COALESCE(pos.name,e.designation) position,pp.payroll_month month,p.present_days,p.absent_days,p.leave_days,p.regular_hours,p.overtime_hours,p.overtime_amount,p.gross_salary,p.net_salary FROM payroll_entries p JOIN payroll_periods pp ON pp.id=p.payroll_period_id JOIN employees e ON e.id=p.employee_id LEFT JOIN positions pos ON pos.id=e.position_id WHERE pp.payroll_month BETWEEN ? AND ?${f.x} ORDER BY pp.payroll_month,e.name`).all(from.slice(0,7),to.slice(0,7),...f.a);}
  if(type==='overtime'){const f=empFilter();return db.prepare(`SELECT a.attendance_date date,e.employee_code employee_id,e.name,e.department,COALESCE(pos.name,e.designation) position,a.in_time,a.out_time,a.regular_hours,a.overtime_hours,a.overtime_amount FROM employee_attendance a JOIN employees e ON e.id=a.employee_id LEFT JOIN positions pos ON pos.id=e.position_id WHERE a.attendance_date BETWEEN ? AND ? AND a.overtime_hours>0${f.x} ORDER BY a.attendance_date,e.name`).all(...argsBase,...f.a);}
  if(type==='payroll'){const f=empFilter();return db.prepare(`SELECT pp.payroll_month month,e.employee_code employee_id,e.name,e.department,COALESCE(pos.name,e.designation) position,p.basic_salary,p.working_days,p.present_days,p.absent_days,p.leave_days,p.overtime_hours,p.overtime_amount,p.gross_salary,p.absent_deduction,p.advance_deduction,p.other_deductions,p.net_salary,pp.status FROM payroll_entries p JOIN payroll_periods pp ON pp.id=p.payroll_period_id JOIN employees e ON e.id=p.employee_id LEFT JOIN positions pos ON pos.id=e.position_id WHERE pp.payroll_month BETWEEN ? AND ?${f.x} ORDER BY pp.payroll_month,e.name`).all(from.slice(0,7),to.slice(0,7),...f.a);}
  return [];
}
router.get('/hr/reports/:type', ...auth, (req,res)=>{const map={attendance:'reports.attendance',payroll:'reports.payroll','overtime':'reports.attendance'};if(!can(req,map[req.params.type]||'reports.payroll'))return res.status(403).json({error:'Permission denied'});const from=validDate(req.query.from)?req.query.from:(validMonth(req.query.month)?req.query.month+'-01':new Date().toISOString().slice(0,8)+'01');const to=validDate(req.query.to)?req.query.to:(validMonth(req.query.month)?req.query.month+'-'+String(daysInMonth(req.query.month)).padStart(2,'0'):new Date().toISOString().slice(0,10));const rows=reportRows(req.params.type,{from,to,employeeId:req.query.employee_id?Number(req.query.employee_id):null,department:req.query.department||'',positionId:req.query.position_id?Number(req.query.position_id):null});res.json({columns:Object.keys(rows[0]||{}).map(k=>({key:k,label:k.replaceAll('_',' ').replace(/\b\w/g,c=>c.toUpperCase())})),rows});});
async function makeXlsx(rows,res,filename){const wb=new ExcelJS.Workbook(),ws=wb.addWorksheet('Report');if(!rows.length){ws.addRow(['No data']);}else{const cols=Object.keys(rows[0]);ws.columns=cols.map(k=>({header:k.replaceAll('_',' ').replace(/\b\w/g,c=>c.toUpperCase()),key:k,width:18}));rows.forEach(r=>ws.addRow(r));ws.getRow(1).font={bold:true};}res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');res.setHeader('Content-Disposition',`attachment; filename="${filename}"`);await wb.xlsx.write(res);res.end();}
function makePdf(rows,res,title){const doc=new PDFDocument({margin:30,size:'A4',layout:'landscape'});res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition',`attachment; filename="${title.replace(/\s+/g,'-')}.pdf"`);doc.pipe(res);doc.fontSize(16).text(title);doc.moveDown();if(!rows.length)doc.text('No data for this period.');else{const cols=Object.keys(rows[0]);doc.fontSize(7).text(cols.join(' | '));rows.forEach(r=>doc.text(cols.map(c=>String(r[c]??'')).join(' | ')));}doc.end();}
router.get('/hr/reports/:type/export/xlsx', ...auth, async(req,res)=>{const required=req.params.type==='payroll'?'reports.payroll':'reports.attendance';if(!can(req,required))return res.status(403).json({error:'Permission denied'});const from=validDate(req.query.from)?req.query.from:new Date().toISOString().slice(0,8)+'01',to=validDate(req.query.to)?req.query.to:new Date().toISOString().slice(0,10);await makeXlsx(reportRows(req.params.type,{from,to,employeeId:req.query.employee_id?Number(req.query.employee_id):null,department:req.query.department||'',positionId:req.query.position_id?Number(req.query.position_id):null}),res,`HR-${req.params.type}`);});
router.get('/hr/reports/:type/export/pdf', ...auth, (req,res)=>{const required=req.params.type==='payroll'?'reports.payroll':'reports.attendance';if(!can(req,required))return res.status(403).json({error:'Permission denied'});const from=validDate(req.query.from)?req.query.from:new Date().toISOString().slice(0,8)+'01',to=validDate(req.query.to)?req.query.to:new Date().toISOString().slice(0,10);makePdf(reportRows(req.params.type,{from,to,employeeId:req.query.employee_id?Number(req.query.employee_id):null,department:req.query.department||'',positionId:req.query.position_id?Number(req.query.position_id):null}),res,`HR ${req.params.type} Report`);});
router.get('/hr/payroll/:periodId/slips/pdf', ...auth, (req,res)=>{if(!can(req,'payroll.salary_slip.print'))return res.status(403).json({error:'Permission denied'});const rows=db.prepare(`SELECT p.*,pp.payroll_month,e.employee_code,e.name,e.department,e.designation FROM payroll_entries p JOIN payroll_periods pp ON pp.id=p.payroll_period_id JOIN employees e ON e.id=p.employee_id LEFT JOIN positions pos ON pos.id=e.position_id WHERE p.payroll_period_id=? ORDER BY e.name`).all(req.params.periodId);if(!rows.length)return res.status(404).json({error:'No generated payroll entries exist for this period.'});const doc=new PDFDocument({margin:35});res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition',`inline; filename="salary-slips-${req.params.periodId}.pdf"`);doc.pipe(res);rows.forEach((p,i)=>{if(i)doc.addPage();doc.fontSize(18).text('The Common Grounds — Salary Slip');doc.fontSize(11).text(`Employee: ${p.name} (${p.employee_code||p.employee_id})`);doc.text(`Department: ${p.department||'-'} | Designation: ${p.designation||'-'}`);doc.text(`Payroll Month: ${p.payroll_month}`);doc.moveDown();[['Basic Salary',p.basic_salary],['Overtime Amount',p.overtime_amount],['Gross Salary',p.gross_salary],['Absence Deduction',p.absent_deduction],['Advance Deduction',p.advance_deduction],['Other Deductions',p.other_deductions],['Net Salary',p.net_salary]].forEach(([k,v])=>doc.text(`${k}: PKR ${Number(v||0).toLocaleString('en-PK',{maximumFractionDigits:2})}`));doc.moveDown();doc.text(`Working Days: ${p.working_days} | Present: ${p.present_days} | Absent: ${p.absent_days} | Leave: ${p.leave_days}`);doc.text(`Regular Hours: ${p.regular_hours} | Overtime Hours: ${p.overtime_hours}`);});doc.end();});
router.get('/hr/payroll/:periodId/slip/:employeeId/pdf', ...auth, (req,res)=>{if(!can(req,'payroll.salary_slip.print'))return res.status(403).json({error:'Permission denied'});const p=db.prepare(`SELECT p.*,pp.payroll_month,e.* FROM payroll_entries p JOIN payroll_periods pp ON pp.id=p.payroll_period_id JOIN employees e ON e.id=p.employee_id WHERE p.payroll_period_id=? AND p.employee_id=?`).get(req.params.periodId,req.params.employeeId);if(!p)return res.status(404).json({error:'Payroll entry not found'});const doc=new PDFDocument({margin:45});res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition',`inline; filename="salary-slip-${p.employee_code||p.employee_id}-${p.payroll_month}.pdf"`);doc.pipe(res);doc.fontSize(20).text('The Common Grounds');doc.fontSize(16).text('Salary Slip');doc.moveDown();doc.fontSize(10).text(`Employee: ${p.name} (${p.employee_code||p.employee_id})`);doc.text(`Department: ${p.department||'-'}   Designation: ${p.designation||'-'}`);doc.text(`Payroll Month: ${p.payroll_month}`);doc.moveDown();[['Basic Salary',p.basic_salary],['Overtime Hours',p.overtime_hours],['Overtime Amount',p.overtime_amount],['Gross Salary',p.gross_salary],['Absence Deduction',p.absent_deduction],['Advance Deduction',p.advance_deduction],['Other Deductions',p.other_deductions],['Net Salary',p.net_salary]].forEach(([k,v])=>doc.text(`${k}: PKR ${Number(v||0).toLocaleString('en-PK',{maximumFractionDigits:2})}`));doc.moveDown();doc.text(`Working Days: ${p.working_days} | Present: ${p.present_days} | Leave: ${p.leave_days} | Absent: ${p.absent_days}`);doc.text(`Regular Hours: ${p.regular_hours} | OT Hours: ${p.overtime_hours}`);doc.end();});

router.get('/hr/day-close/employee/:employeeId/:date/pdf', ...auth, requirePerm('attendance.view'), (req,res)=>{
  const employeeId=Number(req.params.employeeId),date=String(req.params.date||'');
  if(!employeeId||!validDate(date))return res.status(400).json({error:'Employee and valid date are required'});
  const e=db.prepare('SELECT id,employee_code,name,department,designation FROM employees WHERE id=?').get(employeeId);
  if(!e)return res.status(404).json({error:'Employee not found'});
  const a=db.prepare('SELECT * FROM employee_attendance WHERE employee_id=? AND attendance_date=?').get(employeeId,date);
  const cfg=employeeConfig(employeeId);
  const doc=new PDFDocument({margin:45,size:'A4'});res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition',`inline; filename="employee-day-close-${e.employee_code||e.id}-${date}.pdf"`);doc.pipe(res);
  doc.fontSize(20).font('Helvetica-Bold').text('The Common Grounds',{align:'center'});doc.fontSize(15).text('EMPLOYEE DAY CLOSE / DAILY ATTENDANCE',{align:'center'});doc.moveDown();
  doc.fontSize(11).font('Helvetica').text(`Date: ${date}`);doc.text(`Employee: ${e.name} (${e.employee_code||e.id})`);doc.text(`Department: ${e.department||'-'}   Designation: ${e.designation||'-'}`);doc.moveDown();
  let live=a;
  if(a?.in_time && a?.out_time){ try { live={...a,...calculateAttendance(employeeId,date,a.in_time,a.out_time,a.break_minutes,a.status)}; } catch (_) {} }
  const vals=[['IN Time',live?.in_time||'—'],['OUT Time',live?.out_time||'—'],['Break',`${Number(live?.break_minutes||cfg?.breakMinutes||0)} minutes`],['Worked Hours',`${Number(live?.total_hours||0).toFixed(2)} h`],['Regular Hours',`${Number(live?.regular_hours||0).toFixed(2)} h`],['Overtime Hours',`${Number(live?.overtime_hours||0).toFixed(2)} h`],['Overtime Amount',`PKR ${money(live?.overtime_amount||0)}`],['Status',live?.status||'No attendance record'],['Remarks',live?.remarks||'—']];
  vals.forEach(([k,v])=>doc.font('Helvetica-Bold').text(`${k}: `,{continued:true}).font('Helvetica').text(String(v)));
  doc.moveDown();doc.font('Helvetica').text('Employee Signature: ______________________________________________');doc.moveDown();doc.text('Supervisor Signature: ____________________________________________');doc.moveDown();doc.text('Date / Time Verified: ____________________________________________');doc.end();
});

module.exports=router;
