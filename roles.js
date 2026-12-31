const express = require('express');
const db = require('../db');
const { authRequired } = require('../middleware/auth');
const { PERMISSIONS, seedRoles } = require('../permissions');
const router = express.Router();

function superAdmin(req, res, next) {
  if (!req.user?.is_super_admin) return res.status(403).json({ error: 'Only Super Admin can manage roles and permissions' });
  next();
}
function log(userId, action, detail) {
  db.prepare('INSERT INTO activity_log (user_id, action, detail) VALUES (?, ?, ?)').run(userId, action, detail);
}
function rolePayload(id) {
  const role = db.prepare('SELECT * FROM roles WHERE id=?').get(id);
  if (!role) return null;
  const permissions = db.prepare('SELECT permission FROM role_permissions WHERE role_id=? ORDER BY permission').all(id).map(x=>x.permission);
  const employees = db.prepare(`SELECT e.id,e.name,e.employee_code FROM employee_roles er JOIN employees e ON e.id=er.employee_id WHERE er.role_id=? ORDER BY e.name COLLATE NOCASE`).all(id);
  return { ...role, permissions, employees };
}

router.get('/permissions', authRequired, superAdmin, (req,res) => res.json(PERMISSIONS.map(([key,label])=>({key,label}))));
router.get('/roles', authRequired, superAdmin, (req,res) => {
  seedRoles();
  const rows = db.prepare(`SELECT r.*, COUNT(er.employee_id) AS users,
    GROUP_CONCAT(rp.permission, ',') AS permission_list
    FROM roles r LEFT JOIN employee_roles er ON er.role_id=r.id
    LEFT JOIN role_permissions rp ON rp.role_id=r.id GROUP BY r.id ORDER BY r.is_system DESC,r.name COLLATE NOCASE`).all();
  res.json(rows.map(r=>({...r, permissions:(r.permission_list||'').split(',').filter(Boolean)})));
});
router.get('/roles/:id', authRequired, superAdmin, (req,res)=>{
  const role=rolePayload(req.params.id); if(!role) return res.status(404).json({error:'Role not found'}); res.json(role);
});
router.post('/roles', authRequired, superAdmin, (req,res)=>{
  const name=String(req.body?.name||'').trim(); const description=String(req.body?.description||'').trim(); const permissions=Array.isArray(req.body?.permissions)?req.body.permissions:[];
  if(!name) return res.status(400).json({error:'Role name is required'});
  try {
    const id=db.prepare('INSERT INTO roles(name,description,is_system,active) VALUES(?,?,0,1)').run(name,description).lastInsertRowid;
    const ins=db.prepare('INSERT INTO role_permissions(role_id,permission) VALUES(?,?)'); for(const p of permissions) ins.run(id,p);
    log(req.user.id,'role_created',`Created role "${name}"`); res.json(rolePayload(id));
  } catch(e){ res.status(400).json({error:e.message.includes('UNIQUE')?'Role name already exists':'Unable to create role'}); }
});
router.put('/roles/:id', authRequired, superAdmin, (req,res)=>{
  const id=Number(req.params.id), before=db.prepare('SELECT * FROM roles WHERE id=?').get(id); if(!before) return res.status(404).json({error:'Role not found'});
  if(before.name==='Super Admin' && req.body?.name && req.body.name!=='Super Admin') return res.status(400).json({error:'Super Admin role cannot be renamed'});
  const name=String(req.body?.name||before.name).trim(), description=String(req.body?.description??before.description??'').trim(), permissions=Array.isArray(req.body?.permissions)?req.body.permissions:null;
  try {
    db.prepare('UPDATE roles SET name=?,description=? WHERE id=?').run(name,description,id);
    if(permissions){ const tx=db.transaction(()=>{db.prepare('DELETE FROM role_permissions WHERE role_id=?').run(id); const ins=db.prepare('INSERT INTO role_permissions(role_id,permission) VALUES(?,?)'); for(const p of permissions) ins.run(id,p);}); tx(); }
    log(req.user.id,'role_updated',`Updated role "${before.name}" → "${name}"`); res.json(rolePayload(id));
  } catch(e){res.status(400).json({error:e.message.includes('UNIQUE')?'Role name already exists':'Unable to update role'});}
});
router.post('/roles/:id/duplicate', authRequired, superAdmin, (req,res)=>{
  const source=rolePayload(req.params.id); if(!source) return res.status(404).json({error:'Role not found'});
  const name=String(req.body?.name||`${source.name} Copy`).trim();
  try { const id=db.prepare('INSERT INTO roles(name,description,is_system,active) VALUES(?,?,0,1)').run(name,`Copy of ${source.name}`).lastInsertRowid; const ins=db.prepare('INSERT INTO role_permissions(role_id,permission) VALUES(?,?)'); for(const p of source.permissions) ins.run(id,p); log(req.user.id,'role_duplicated',`Duplicated role "${source.name}" as "${name}"`); res.json(rolePayload(id)); }
  catch(e){res.status(400).json({error:e.message.includes('UNIQUE')?'Role name already exists':'Unable to duplicate role'});}
});
router.put('/roles/:id/active', authRequired, superAdmin, (req,res)=>{
  const role=db.prepare('SELECT * FROM roles WHERE id=?').get(req.params.id); if(!role) return res.status(404).json({error:'Role not found'});
  if(role.name==='Super Admin' && !req.body?.active) return res.status(400).json({error:'Super Admin cannot be disabled'});
  db.prepare('UPDATE roles SET active=? WHERE id=?').run(req.body?.active?1:0,role.id); log(req.user.id,'role_status_changed',`Role "${role.name}" ${req.body?.active?'enabled':'disabled'}`); res.json({ok:true});
});
router.delete('/roles/:id', authRequired, superAdmin, (req,res)=>{
  const role=db.prepare('SELECT * FROM roles WHERE id=?').get(req.params.id); if(!role) return res.status(404).json({error:'Role not found'});
  const count=db.prepare('SELECT COUNT(*) c FROM employee_roles WHERE role_id=?').get(role.id).c;
  if(count>0) return res.status(400).json({error:'This role is assigned to employees. Reassign them before deleting the role.'});
  if(role.is_system) return res.status(400).json({error:'Built-in roles cannot be deleted; disable them instead.'});
  db.prepare('DELETE FROM roles WHERE id=?').run(role.id); log(req.user.id,'role_deleted',`Deleted role "${role.name}"`); res.json({ok:true});
});
router.get('/roles/:id/employees', authRequired, superAdmin, (req,res)=>res.json(db.prepare(`SELECT e.id,e.name,e.employee_code,e.department,e.designation FROM employee_roles er JOIN employees e ON e.id=er.employee_id WHERE er.role_id=? ORDER BY e.name COLLATE NOCASE`).all(req.params.id)));

router.get('/employees/:id/roles', authRequired, superAdmin, (req,res)=>{
  const roles=db.prepare(`SELECT r.id,r.name,r.description,r.active FROM employee_roles er JOIN roles r ON r.id=er.role_id WHERE er.employee_id=? ORDER BY r.name`).all(req.params.id);
  const overrides=db.prepare('SELECT permission,allowed,updated_at,updated_by FROM employee_permission_overrides WHERE employee_id=? ORDER BY permission').all(req.params.id);
  res.json({roles,overrides});
});
router.put('/employees/:id/roles', authRequired, superAdmin, (req,res)=>{
  const employee=db.prepare('SELECT id,name FROM employees WHERE id=?').get(req.params.id); if(!employee) return res.status(404).json({error:'Employee not found'});
  const roleIds=[...new Set((Array.isArray(req.body?.role_ids)?req.body.role_ids:[]).map(Number).filter(Boolean))];
  const before=db.prepare(`SELECT r.name FROM employee_roles er JOIN roles r ON r.id=er.role_id WHERE er.employee_id=? ORDER BY r.name`).all(employee.id).map(x=>x.name);
  const beforePermissions=[...require('../permissions').getUserPermissions({employee_id:employee.id,role:'custom',is_super_admin:false})].sort();
  try {
    const tx=db.transaction(()=>{db.prepare('DELETE FROM employee_roles WHERE employee_id=?').run(employee.id); const ins=db.prepare('INSERT INTO employee_roles(employee_id,role_id) VALUES(?,?)'); for(const rid of roleIds){const r=db.prepare('SELECT id FROM roles WHERE id=? AND active=1').get(rid); if(!r) throw new Error('Invalid or disabled role'); ins.run(employee.id,rid);}}); tx();
    const after=db.prepare(`SELECT r.name FROM employee_roles er JOIN roles r ON r.id=er.role_id WHERE er.employee_id=? ORDER BY r.name`).all(employee.id).map(x=>x.name);
    const afterPermissions=[...require('../permissions').getUserPermissions({employee_id:employee.id,role:'custom',is_super_admin:false})].sort();
    log(req.user.id,'employee_roles_changed',`${employee.name}: roles ${before.join(', ')||'None'} → ${after.join(', ')||'None'}; permissions ${JSON.stringify(beforePermissions)} → ${JSON.stringify(afterPermissions)}`); res.json({ok:true,roles:after});
  } catch(e){res.status(400).json({error:e.message||'Unable to assign roles'});}
});
router.put('/employees/:id/permission-overrides', authRequired, superAdmin, (req,res)=>{
  const employee=db.prepare('SELECT id,name FROM employees WHERE id=?').get(req.params.id); if(!employee) return res.status(404).json({error:'Employee not found'});
  const overrides=req.body?.overrides && typeof req.body.overrides==='object' ? req.body.overrides : {};
  const valid=new Set(PERMISSIONS.map(x=>x[0]));
  const before=db.prepare('SELECT permission,allowed FROM employee_permission_overrides WHERE employee_id=? ORDER BY permission').all(employee.id);
  const beforePermissions=[...require('../permissions').getUserPermissions({employee_id:employee.id,role:'custom',is_super_admin:false})].sort();
  try {
    const tx=db.transaction(()=>{db.prepare('DELETE FROM employee_permission_overrides WHERE employee_id=?').run(employee.id); const ins=db.prepare('INSERT INTO employee_permission_overrides(employee_id,permission,allowed,updated_by) VALUES(?,?,?,?)'); for(const [permission,allowed] of Object.entries(overrides)){if(!valid.has(permission)) continue; if(allowed===true || allowed===false) ins.run(employee.id,permission,allowed?1:0,req.user.id);}}); tx();
    const after=db.prepare('SELECT permission,allowed FROM employee_permission_overrides WHERE employee_id=? ORDER BY permission').all(employee.id);
    const afterPermissions=[...require('../permissions').getUserPermissions({employee_id:employee.id,role:'custom',is_super_admin:false})].sort();
    log(req.user.id,'employee_permissions_changed',`${employee.name}: overrides ${JSON.stringify(before)} → ${JSON.stringify(after)}; effective permissions ${JSON.stringify(beforePermissions)} → ${JSON.stringify(afterPermissions)}`); res.json({ok:true,overrides:after});
  } catch(e){res.status(400).json({error:e.message||'Unable to save permission overrides'});}
});
router.get('/employee-permissions', authRequired, superAdmin, (req,res)=>res.json(PERMISSIONS.map(([key,label])=>({key,label}))));

module.exports = router;
