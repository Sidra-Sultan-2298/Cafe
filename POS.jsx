// src/pages/POS.jsx — Book order, add items, discounts, hold/split, KOT, invoice.
import React, { useEffect, useState, useCallback } from 'react';
import api from '../api';
import { Modal, Toast } from '../components/Modal';
import Receipt from '../components/Receipt';
import KitchenTicket from '../components/KitchenTicket';
import { useApp } from '../context';

export default function POS() {
  const { settings, hasPermission } = useApp();
  const [categories, setCategories] = useState([]);
  const [products, setProducts] = useState([]);
  const [activeCat, setActiveCat] = useState('all');
  const [tables, setTables] = useState([]);
  const [activeOrders, setActiveOrders] = useState([]);
  const [order, setOrder] = useState(null); // full order detail
  const [variantModal, setVariantModal] = useState(null); // product being configured
  const [startModal, setStartModal] = useState(false);
  const [discountModal, setDiscountModal] = useState(false);
  const [payModal, setPayModal] = useState(false);
  const [splitMode, setSplitMode] = useState(false);
  const [splitSelection, setSplitSelection] = useState([]);
  const [receiptOrder, setReceiptOrder] = useState(null);
  const [provisionalOrder, setProvisionalOrder] = useState(null);
  const [kitchenTicket, setKitchenTicket] = useState(null);
  const [queuedReceipt, setQueuedReceipt] = useState(null); // shown after kitchenTicket closes, so their print styles never overlap
  const [toast, setToast] = useState('');
  const cur = settings.currency_symbol || 'Rs.';

  const loadStatic = useCallback(async () => {
    const [c, p, t] = await Promise.all([api.get('/categories'), api.get('/products'), api.get('/tables')]);
    setCategories(c.data); setProducts(p.data); setTables(t.data);
  }, []);
  const loadActiveOrders = useCallback(() => api.get('/orders/active').then((r) => setActiveOrders(r.data)), []);
  const refreshOrder = useCallback((id) => api.get(`/orders/${id}`).then((r) => setOrder(r.data)), []);

  useEffect(() => { loadStatic(); loadActiveOrders(); }, []);

  const filteredProducts = activeCat === 'all' ? products : products.filter((p) => p.category_id === activeCat);

  // ---- Order lifecycle ----
  const startOrder = async ({ order_type, table_id }) => {
    const { data } = await api.post('/orders', { order_type, table_id: table_id || null });
    setStartModal(false);
    await refreshOrder(data.id);
    loadActiveOrders();
  };

  const resumeOrder = async (id) => { await refreshOrder(id); };

  const addToCart = async (product, variant, addons) => {
    if (!order) { setToast('Start or resume an order first'); return; }
    await api.post(`/orders/${order.id}/items`, {
      product_id: product.id, variant_id: variant?.id, qty: 1, addons: addons || [],
    });
    refreshOrder(order.id);
    setVariantModal(null);
  };

  const onProductClick = (p) => {
    if (p.variants?.length > 0 || p.addons?.length > 0) setVariantModal(p);
    else addToCart(p, null, []);
  };

  const changeQty = async (item, qty) => {
    if (qty <= 0) return removeItem(item);
    await api.put(`/orders/${order.id}/items/${item.id}`, { qty, notes: item.notes });
    refreshOrder(order.id);
  };
  const removeItem = async (item) => {
    try {
      await api.delete(`/orders/${order.id}/items/${item.id}`);
      refreshOrder(order.id);
    } catch (e) { setToast(e.response?.data?.error || 'Cannot remove item'); }
  };

  const applyDiscount = async (discount, discount_type) => {
    await api.put(`/orders/${order.id}/discount`, { discount, discount_type });
    setDiscountModal(false);
    refreshOrder(order.id);
  };

  const sendKOT = async () => {
    try {
      const { data } = await api.post(`/orders/${order.id}/kot`);
      setToast(`KOT sent to kitchen for ${data.order_no}${data.table_name ? ' · ' + data.table_name : ''}`);
      // Open the printable kitchen ticket for just the items that were sent
      // this time (not the whole order's history, in case more get added later).
      setKitchenTicket({
        order_no: data.order_no,
        table_name: data.table_name,
        order_type: order.order_type,
        items: (data.items || []).map((it) => ({ ...it, addons: JSON.parse(it.addons_json || '[]') })),
      });
      refreshOrder(order.id);
    } catch (e) { setToast(e.response?.data?.error || 'Nothing new to send'); }
  };

  const holdOrder = async () => { await api.put(`/orders/${order.id}/hold`); setOrder(null); loadActiveOrders(); };

  const cancelOrder = async () => {
    const hasKotItems = order.items.some((it) => it.kot_status !== 'pending');
    const warning = hasKotItems
      ? `This order has items already sent to the kitchen. Cancelling will void the whole order (${order.order_no}), but raw materials already deducted for those items will NOT be automatically restored to stock. Continue?`
      : `Cancel order ${order.order_no}? This cannot be undone.`;
    if (!confirm(warning)) return;
    const reason = prompt('Reason for cancelling (optional, shown in the Cancelled Orders report):') || '';
    const { data } = await api.put(`/orders/${order.id}/cancel`, { reason });
    setOrder(null);
    loadActiveOrders();
    loadStatic();
    setToast(data.stock_note || `Order ${order.order_no} cancelled`);
  };

  const toggleSplitItem = (id) => setSplitSelection((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const doSplit = async () => {
    if (!splitSelection.length) { setToast('Select items to move to the new bill'); return; }
    await api.post(`/orders/${order.id}/split`, { item_ids: splitSelection });
    setSplitMode(false); setSplitSelection([]);
    refreshOrder(order.id); loadActiveOrders();
    setToast('Bill split successfully');
  };

  const completeOrder = async (payment) => {
    // Capture pending items BEFORE completing — the backend auto-sends any
    // still-pending items to the kitchen at payment time (so nothing is ever
    // missed), so the kitchen still needs a printed slip for those.
    const stillPending = order.items.filter((it) => it.kot_status === 'pending');

    await api.put(`/orders/${order.id}/complete`, payment);
    const { data: fullOrder } = await api.get(`/orders/${order.id}`);
    if (stillPending.length > 0) {
      // Show the kitchen ticket first — the receipt is queued and appears
      // right after it's closed, so the two print stylesheets never overlap.
      setQueuedReceipt(fullOrder);
      setKitchenTicket({
        order_no: fullOrder.order_no,
        table_name: fullOrder.table_name,
        order_type: fullOrder.order_type,
        items: stillPending,
      });
    } else {
      setReceiptOrder(fullOrder);
    }
    setPayModal(false);
    setOrder(null);
    loadActiveOrders();
    loadStatic();
  };

  return (
    <div className="pos-layout">
      <div className="pos-menu">
        <div className="page-header">
          <div>
            <h1>Point of Sale</h1>
            <div className="page-sub">{order ? `Order ${order.order_no} · ${order.order_type}${order.table_name ? ' · ' + order.table_name : ''}` : 'No active order'}</div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-outline" onClick={() => setStartModal(true)}>+ New Order</button>
          </div>
        </div>

        {activeOrders.length > 0 && (
          <div style={{ marginBottom: 16, display: 'flex', gap: 8, overflowX: 'auto' }}>
            {activeOrders.map((o) => (
              <button key={o.id} className="pill" onClick={() => resumeOrder(o.id)}
                style={{ background: order?.id === o.id ? 'var(--accent)' : undefined, color: order?.id === o.id ? '#fff' : undefined }}>
                {o.order_no.slice(-4)} {o.table_name ? `· ${o.table_name}` : ''} {o.status === 'held' && '⏸'}
              </button>
            ))}
          </div>
        )}

        <div className="category-pills">
          <button className={'pill' + (activeCat === 'all' ? ' active' : '')} onClick={() => setActiveCat('all')}>All</button>
          {categories.map((c) => (
            <button key={c.id} className={'pill' + (activeCat === c.id ? ' active' : '')} onClick={() => setActiveCat(c.id)}>{c.name}</button>
          ))}
        </div>

        <div className="product-grid">
          {filteredProducts.map((p) => (
            <button key={p.id} className="product-tile" onClick={() => onProductClick(p)} disabled={!p.is_active}>
              <div className="p-img">{p.image_url ? <img src={p.image_url} /> : '☕'}</div>
              <div className="p-name">{p.name}</div>
              <div className="p-price">{cur} {p.price}</div>
            </button>
          ))}
          {filteredProducts.length === 0 && <div className="empty-state">No products in this category yet.</div>}
        </div>
      </div>

      <div className="pos-cart">
        {!order ? (
          <div className="empty-state" style={{ margin: 'auto' }}>Start a new order or resume one to begin billing.</div>
        ) : (
          <>
            <div className="cart-items">
              {order.items.length === 0 && <div className="empty-state">Cart is empty. Tap a product to add it.</div>}
              {order.items.map((it) => (
                <div className="cart-item" key={it.id}>
                  {splitMode && (
                    <input type="checkbox" checked={splitSelection.includes(it.id)} onChange={() => toggleSplitItem(it.id)} style={{ marginTop: 4 }} />
                  )}
                  <div style={{ flex: 1 }}>
                    <div className="ci-name">{it.product_name}</div>
                    {it.addons?.length > 0 && <div className="ci-meta">+ {it.addons.map((a) => a.name).join(', ')}</div>}
                    <div className="ci-meta">
                      {cur} {it.rate} ·{' '}
                      <span className={'badge ' + (it.kot_status === 'pending' ? 'badge-muted' : 'badge-success')}>{it.kot_status}</span>
                    </div>
                  </div>
                  {it.kot_status === 'pending' ? (
                    <div className="qty-stepper">
                      <button onClick={() => changeQty(it, it.qty - 1)}>−</button>
                      <span>{it.qty}</span>
                      <button onClick={() => changeQty(it, it.qty + 1)}>+</button>
                    </div>
                  ) : (
                    <div style={{ fontWeight: 600 }}>x{it.qty}</div>
                  )}
                </div>
              ))}
            </div>

            <div className="cart-summary">
              <div className="summary-row"><span>Subtotal</span><span>{cur} {order.subtotal.toFixed(0)}</span></div>
              {order.discount > 0 && (
                <div className="summary-row"><span>Discount</span><span>- {cur} {(order.subtotal - order.total).toFixed(0)}</span></div>
              )}
              <div className="summary-row total"><span>Total</span><span>{cur} {order.total.toFixed(0)}</span></div>
              <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                {hasPermission('pos.discount') && <button className="btn btn-outline btn-sm" onClick={() => setDiscountModal(true)}>Apply Discount</button>}
                {order.items.length > 0 && (
                  <button className="btn btn-outline btn-sm" onClick={() => setProvisionalOrder(order)}>🧾 Print Bill (Provisional)</button>
                )}
              </div>
            </div>

            {splitMode ? (
              <div className="cart-actions">
                <button className="btn btn-outline" onClick={() => { setSplitMode(false); setSplitSelection([]); }}>Cancel</button>
                <button className="btn btn-primary" onClick={doSplit}>Split Selected</button>
              </div>
            ) : (
              <>
                <div className="cart-actions">
                  <button className="btn btn-outline" onClick={holdOrder}>Hold</button>
                  <button className="btn btn-outline" onClick={() => setSplitMode(true)}>Split Bill</button>
                  <button className="btn btn-gold" onClick={sendKOT}>Send KOT</button>
                  <button className="btn btn-primary" onClick={() => setPayModal(true)}>Pay & Complete</button>
                </div>
                {hasPermission('pos.sale.cancel') && (
                  <div style={{ padding: '0 16px 14px' }}>
                    <button className="btn btn-danger btn-block" onClick={cancelOrder}>🗑️ Cancel Order (Admin)</button>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>

      {startModal && <StartOrderModal tables={tables} onStart={startOrder} onClose={() => setStartModal(false)} />}
      {variantModal && (
        <VariantModal product={variantModal} onAdd={addToCart} onClose={() => setVariantModal(null)} cur={cur} />
      )}
      {discountModal && <DiscountModal current={order} onApply={applyDiscount} onClose={() => setDiscountModal(false)} cur={cur} />}
      {payModal && <PayModal order={order} onPay={completeOrder} onClose={() => setPayModal(false)} cur={cur} />}
      {receiptOrder && (
        <Modal title="Invoice" onClose={() => setReceiptOrder(null)} width={340}>
          <Receipt order={receiptOrder} />
          <div className="modal-actions no-print">
            <button className="btn btn-outline" onClick={() => setReceiptOrder(null)}>Close</button>
            <button className="btn btn-primary" onClick={() => window.print()}>🖨️ Print Receipt</button>
          </div>
        </Modal>
      )}
      {provisionalOrder && (
        <Modal title="Provisional Bill" onClose={() => setProvisionalOrder(null)} width={340}>
          <Receipt order={provisionalOrder} provisional />
          <div className="modal-actions no-print">
            <button className="btn btn-outline" onClick={() => setProvisionalOrder(null)}>Close</button>
            <button className="btn btn-primary" onClick={() => window.print()}>🖨️ Print Provisional Bill</button>
          </div>
        </Modal>
      )}
      {kitchenTicket && (
        <Modal title="Kitchen Ticket" onClose={() => { setKitchenTicket(null); if (queuedReceipt) { setReceiptOrder(queuedReceipt); setQueuedReceipt(null); } }} width={340}>
          <KitchenTicket order={kitchenTicket} items={kitchenTicket.items} />
          <div className="modal-actions no-print">
            <button className="btn btn-outline" onClick={() => { setKitchenTicket(null); if (queuedReceipt) { setReceiptOrder(queuedReceipt); setQueuedReceipt(null); } }}>Close</button>
            <button className="btn btn-primary" onClick={() => window.print()}>🖨️ Print Kitchen Ticket</button>
          </div>
        </Modal>
      )}
      <Toast message={toast} onDone={() => setToast('')} />
    </div>
  );
}

function StartOrderModal({ tables, onStart, onClose }) {
  const [order_type, setType] = useState('dine-in');
  const [table_id, setTableId] = useState('');
  return (
    <Modal title="Start New Order" onClose={onClose}>
      <div className="field">
        <label>Order Type</label>
        <select className="input" value={order_type} onChange={(e) => setType(e.target.value)}>
          <option value="dine-in">Dine-in</option>
          <option value="takeaway">Takeaway</option>
          <option value="delivery">Delivery</option>
        </select>
      </div>
      {order_type === 'dine-in' && (
        <div className="field">
          <label>Table</label>
          <select className="input" value={table_id} onChange={(e) => setTableId(e.target.value)}>
            <option value="">Select table…</option>
            {tables.filter((t) => t.status === 'free').map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>
      )}
      <div className="modal-actions">
        <button className="btn btn-outline" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={() => onStart({ order_type, table_id: table_id || null })}>Start Order</button>
      </div>
    </Modal>
  );
}

function VariantModal({ product, onAdd, onClose, cur }) {
  const [variant, setVariant] = useState(product.variants?.[0] || null);
  const [addons, setAddons] = useState([]);
  const toggleAddon = (a) => setAddons((list) => (list.find((x) => x.id === a.id) ? list.filter((x) => x.id !== a.id) : [...list, a]));
  return (
    <Modal title={product.name} onClose={onClose}>
      {product.variants?.length > 0 && (
        <div className="field">
          <label>Size / Variant</label>
          {product.variants.map((v) => (
            <label key={v.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0' }}>
              <span><input type="radio" checked={variant?.id === v.id} onChange={() => setVariant(v)} /> {v.name}</span>
              <span>{v.price_diff >= 0 ? '+' : ''}{v.price_diff}</span>
            </label>
          ))}
        </div>
      )}
      {product.addons?.length > 0 && (
        <div className="field">
          <label>Add-ons</label>
          {product.addons.map((a) => (
            <label key={a.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0' }}>
              <span><input type="checkbox" checked={!!addons.find((x) => x.id === a.id)} onChange={() => toggleAddon(a)} /> {a.name}</span>
              <span>+{a.price}</span>
            </label>
          ))}
        </div>
      )}
      <div className="modal-actions">
        <button className="btn btn-outline" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={() => onAdd(product, variant, addons)}>Add to Cart</button>
      </div>
    </Modal>
  );
}

function DiscountModal({ current, onApply, onClose, cur }) {
  const [type, setType] = useState(current?.discount_type || 'amount');
  const [value, setValue] = useState(current?.discount || 0);
  return (
    <Modal title="Apply Discount" onClose={onClose}>
      <div className="row">
        <div className="field">
          <label>Type</label>
          <select className="input" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="amount">Flat Amount ({cur})</option>
            <option value="percent">Percent (%)</option>
          </select>
        </div>
        <div className="field">
          <label>Value</label>
          <input className="input" type="number" value={value} onChange={(e) => setValue(Number(e.target.value))} />
        </div>
      </div>
      <div className="modal-actions">
        <button className="btn btn-outline" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={() => onApply(value, type)}>Apply</button>
      </div>
    </Modal>
  );
}

function PayModal({ order, onPay, onClose, cur }) {
  const [mode, setMode] = useState('cash');
  const [cash, setCash] = useState(order?.total || 0);
  const [card, setCard] = useState(0);
  const total = order?.total || 0;
  return (
    <Modal title="Payment" onClose={onClose}>
      <div className="field">
        <label>Payment Mode</label>
        <select className="input" value={mode} onChange={(e) => { setMode(e.target.value); setCash(e.target.value === 'cash' ? total : 0); setCard(e.target.value === 'card' ? total : 0); }}>
          <option value="cash">Cash</option>
          <option value="card">Card</option>
          <option value="split">Split (Cash + Card)</option>
        </select>
      </div>
      {(mode === 'cash' || mode === 'split') && (
        <div className="field"><label>Cash Amount</label><input className="input" type="number" value={cash} onChange={(e) => setCash(Number(e.target.value))} /></div>
      )}
      {(mode === 'card' || mode === 'split') && (
        <div className="field"><label>Card Amount</label><input className="input" type="number" value={card} onChange={(e) => setCard(Number(e.target.value))} /></div>
      )}
      <div style={{ fontWeight: 700, fontSize: 16, margin: '10px 0' }}>Total Due: {cur} {total.toFixed(0)}</div>
      <div className="modal-actions">
        <button className="btn btn-outline" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={() => onPay({ payment_mode: mode, cash_amount: cash, card_amount: card })}>Complete Order</button>
      </div>
    </Modal>
  );
}
