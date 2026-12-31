// src/components/Receipt.jsx
// A stylish 80mm thermal-style invoice. Printable via window.print() —
// only .receipt-print is visible when printing (see @media print rules below).
import React from 'react';
import { useApp } from '../context';

export default function Receipt({ order, provisional }) {
  const { settings } = useApp();
  if (!order) return null;
  const cur = settings.currency_symbol || 'Rs.';
  const dt = new Date(order.completed_at || order.created_at);

  return (
    <div className="receipt-print" style={{
      width: 300, margin: '0 auto', background: '#fff', color: '#111',
      fontFamily: "'Courier New', monospace", padding: '18px 16px', fontSize: 12.5,
      position: 'relative',
    }}>
      <style>{`
        @media print {
          body * { visibility: hidden; }
          .receipt-print, .receipt-print * { visibility: visible; }
          .receipt-print { position: absolute; left: 0; top: 0; width: 80mm; padding: 4mm; }
          @page { size: 80mm auto; margin: 0; }
        }
      `}</style>

      {provisional && (
        <div style={{
          textAlign: 'center', border: '2px dashed #b84a3c', color: '#b84a3c', fontWeight: 700,
          padding: '5px 0', marginBottom: 10, fontSize: 12, letterSpacing: 1,
        }}>
          PROVISIONAL BILL — NOT A FINAL RECEIPT
        </div>
      )}

      <div style={{ textAlign: 'center', marginBottom: 10 }}>
        {settings.cafe_logo && (
          <img src={settings.cafe_logo} alt="logo" style={{ width: 54, height: 54, objectFit: 'cover', borderRadius: '50%', marginBottom: 6 }} />
        )}
        <div style={{ fontFamily: "'Fraunces', Georgia, serif", fontWeight: 700, fontSize: 19, letterSpacing: 0.5 }}>
          {settings.cafe_name || 'The Common Grounds'}
        </div>
        {settings.cafe_tagline && <div style={{ fontSize: 10.5, fontStyle: 'italic', margin: '2px 0' }}>{settings.cafe_tagline}</div>}
        {settings.cafe_address && <div style={{ fontSize: 10.5 }}>{settings.cafe_address}</div>}
        {settings.cafe_phone && <div style={{ fontSize: 10.5 }}>{settings.cafe_phone}</div>}
      </div>

      <div style={{ borderTop: '1px dashed #333', borderBottom: '1px dashed #333', padding: '6px 0', margin: '8px 0' }}>
        <Row l="Order #" r={order.order_no} bold />
        <Row l="Date" r={dt.toLocaleString()} />
        <Row l="Type" r={order.order_type} />
        {order.table_name && <Row l="Table" r={order.table_name} />}
        {order.customer_name && <Row l="Customer" r={order.customer_name} />}
        <Row l="Served by" r={order.cashier_name || '-'} />
      </div>

      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
        <thead>
          <tr style={{ borderBottom: '1px dashed #333' }}>
            <th style={{ textAlign: 'left', padding: '3px 0' }}>Item</th>
            <th style={{ textAlign: 'center', padding: '3px 0' }}>Qty</th>
            <th style={{ textAlign: 'right', padding: '3px 0' }}>Rate</th>
            <th style={{ textAlign: 'right', padding: '3px 0' }}>Total</th>
          </tr>
        </thead>
        <tbody>
          {order.items?.map((it) => {
            const addonsTotal = (it.addons || []).reduce((s, a) => s + (a.price || 0), 0);
            const rate = it.rate + addonsTotal;
            return (
              <tr key={it.id}>
                <td style={{ padding: '4px 0' }}>
                  {it.product_name}
                  {it.addons?.length > 0 && (
                    <div style={{ fontSize: 10, color: '#555' }}>+ {it.addons.map((a) => a.name).join(', ')}</div>
                  )}
                </td>
                <td style={{ textAlign: 'center' }}>{it.qty}</td>
                <td style={{ textAlign: 'right' }}>{rate.toFixed(0)}</td>
                <td style={{ textAlign: 'right' }}>{(rate * it.qty).toFixed(0)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <div style={{ borderTop: '1px dashed #333', marginTop: 8, paddingTop: 8 }}>
        <Row l="Subtotal" r={`${cur} ${order.subtotal?.toFixed(0)}`} />
        {order.discount > 0 && (
          <Row l={`Discount ${order.discount_type === 'percent' ? `(${order.discount}%)` : ''}`} r={`- ${cur} ${(order.subtotal - order.total).toFixed(0)}`} />
        )}
        <Row l="TOTAL" r={`${cur} ${order.total?.toFixed(0)}`} bold big />
        {!provisional && order.payment_mode && <Row l="Payment" r={order.payment_mode.toUpperCase()} />}
        {!provisional && order.payment_mode === 'split' && (
          <>
            <Row l="Cash" r={`${cur} ${order.cash_amount?.toFixed(0)}`} />
            <Row l="Card" r={`${cur} ${order.card_amount?.toFixed(0)}`} />
          </>
        )}
      </div>

      {provisional && (
        <div style={{ textAlign: 'center', fontSize: 10.5, color: '#555', marginTop: 8 }}>
          Amount not yet paid. Please pay at the counter to receive your final receipt.
        </div>
      )}

      <div style={{ textAlign: 'center', marginTop: 14, fontSize: 11 }}>
        <div style={{ marginBottom: 4 }}>★ ★ ★</div>
        {settings.receipt_footer || 'Thank you for visiting!'}
      </div>
    </div>
  );
}

function Row({ l, r, bold, big }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', margin: '2px 0', fontWeight: bold ? 700 : 400, fontSize: big ? 15 : 12.5 }}>
      <span>{l}</span><span>{r}</span>
    </div>
  );
}
