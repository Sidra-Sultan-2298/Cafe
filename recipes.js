// routes/recipes.js — Recipe / Lock Sheet Management (feature 3)
// Once a recipe is locked, only admin can edit it. Cashier/kitchen can view only.
const express = require('express');
const db = require('../db');
const { authRequired, allowRoles } = require('../middleware/auth');
const { getUserPermissions } = require('../permissions');
const router = express.Router();

function computeCost(recipeId) {
  const items = db.prepare(
    `SELECT ri.qty, rm.cost_per_unit FROM recipe_items ri
     JOIN raw_materials rm ON rm.id = ri.raw_material_id WHERE ri.recipe_id = ?`
  ).all(recipeId);
  return items.reduce((sum, i) => sum + i.qty * i.cost_per_unit, 0);
}

// GET recipe for a product (+ variant optional)
router.get('/recipes/product/:productId', authRequired, (req, res) => {
  const variantId = req.query.variant_id || null;
  const recipe = variantId
    ? db.prepare('SELECT * FROM recipes WHERE product_id = ? AND variant_id = ?').get(req.params.productId, variantId)
    : db.prepare('SELECT * FROM recipes WHERE product_id = ? AND variant_id IS NULL').get(req.params.productId);
  if (!recipe) return res.json(null);
  recipe.items = db.prepare(
    `SELECT ri.*, rm.name AS material_name, rm.unit FROM recipe_items ri
     JOIN raw_materials rm ON rm.id = ri.raw_material_id WHERE ri.recipe_id = ?`
  ).all(recipe.id);
  recipe.total_cost = computeCost(recipe.id);
  res.json(recipe);
});

// CREATE recipe (admin or cashier, only while unlocked / doesn't exist yet)
router.post('/recipes', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  const { product_id, variant_id, items } = req.body; // items: [{raw_material_id, qty}]
  const existing = variant_id
    ? db.prepare('SELECT * FROM recipes WHERE product_id = ? AND variant_id = ?').get(product_id, variant_id)
    : db.prepare('SELECT * FROM recipes WHERE product_id = ? AND variant_id IS NULL').get(product_id);

  if (existing && existing.is_locked && !getUserPermissions(req.user).has('recipes.lock')) {
    return res.status(403).json({ error: 'This recipe is locked. You do not have permission to edit it.' });
  }

  const tx = db.transaction(() => {
    let recipeId;
    if (existing) {
      recipeId = existing.id;
      db.prepare('DELETE FROM recipe_items WHERE recipe_id = ?').run(recipeId);
      db.prepare('UPDATE recipes SET updated_at = datetime(\'now\') WHERE id = ?').run(recipeId);
    } else {
      recipeId = db.prepare('INSERT INTO recipes (product_id, variant_id) VALUES (?, ?)')
        .run(product_id, variant_id || null).lastInsertRowid;
    }
    const insItem = db.prepare('INSERT INTO recipe_items (recipe_id, raw_material_id, qty) VALUES (?, ?, ?)');
    (items || []).forEach((it) => insItem.run(recipeId, it.raw_material_id, it.qty));

    // auto-update product's estimated cost
    const cost = computeCost(recipeId);
    if (!variant_id) db.prepare('UPDATE products SET cost = ? WHERE id = ?').run(cost, product_id);
    return recipeId;
  });

  const recipeId = tx();
  res.json({ id: recipeId });
});

// LOCK / UNLOCK — admin only
router.put('/recipes/:id/lock', authRequired, allowRoles('admin'), (req, res) => {
  const { locked } = req.body;
  db.prepare('UPDATE recipes SET is_locked = ? WHERE id = ?').run(locked ? 1 : 0, req.params.id);
  db.prepare('INSERT INTO activity_log (user_id, action, detail) VALUES (?, ?, ?)')
    .run(req.user.id, locked ? 'recipe_locked' : 'recipe_unlocked', `Recipe #${req.params.id}`);
  res.json({ ok: true });
});

// List all recipes (for lock-sheet admin screen)
router.get('/recipes', authRequired, (req, res) => {
  const recipes = db.prepare(
    `SELECT r.*, p.name AS product_name FROM recipes r JOIN products p ON p.id = r.product_id ORDER BY p.name`
  ).all();
  const itemStmt = db.prepare(
    `SELECT ri.qty, rm.name AS material_name, rm.unit FROM recipe_items ri
     JOIN raw_materials rm ON rm.id = ri.raw_material_id WHERE ri.recipe_id = ?`
  );
  recipes.forEach((r) => { r.items = itemStmt.all(r.id); r.total_cost = computeCost(r.id); });
  res.json(recipes);
});

module.exports = router;
