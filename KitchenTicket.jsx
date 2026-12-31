// src/components/KitchenTicket.jsx
// A printable Kitchen Order Ticket (KOT) — deliberately shows NO prices or
// money at all, just what to make: item, quantity, add-ons, and any notes.
// This is the physical slip kitchen staff work from, separate from the
// customer's priced receipt (see Receipt.jsx).
import React from 'react';
import { useApp } from '../context';

export default function KitchenTicket({ order, items }) {
  const { settings } = useApp();
  if (!order) return null;
  const ticketItems = items || order.items || [];
  const dt = new Date();

  return (
    <div className="kitchen-ticket-print" style={{
      width: 300, margin: '0 auto', background: '#fff', color: '#111',
      fontFamily: "'Courier New', monospace", padding: '18px 16px', fontSize: 14,
    }}>
      <style>{`
        @media print {
          body * { visibility: hidden; }
          .kitchen-ticket-print, .kitchen-ticket-print * { visibility: visible; }
          .kitchen-ticket-print { position: absolute; left: 0; top: 0; width: 80mm; padding: 4mm; }
          @page { size: 80mm auto; margin: 0; }
        }
      `}</style>

      <div style={{ textAlign: 'center', marginBottom: 10, border: '2px solid #000', padding: '6px 0' }}>
        <div style={{ fontWeight: 700, fontSize: 20, letterSpacing: 1 }}>KITCHEN TICKET</div>
        {settings.cafe_name && <div style={{ fontSize: 11 }}>{settings.cafe_name}</div>}
      </div>

      <div style={{ borderBottom: '1px dashed #333', paddingBottom: 8, marginBottom: 8 }}>
        <Row l="Order #" r={order.order_no} bold big />
        <Row l="Time" r={dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} />
        <Row l="Type" r={(order.order_type || '').toUpperCase()} bold />
        {order.table_name && <Row l="Table" r={order.table_name} bold />}
      </div>

      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <tbody>
          {ticketItems.map((it, i) => (
            <tr key={it.id || i} style={{ borderBottom: '1px dashed #ccc' }}>
              <td style={{ padding: '8px 0', verticalAlign: 'top' }}>
                <div style={{ fontWeight: 700, fontSize: 16 }}>
                  <span style={{ display: 'inline-block', minWidth: 28 }}>{it.qty}×</span> {it.product_name}
                </div>
                {it.addons?.length > 0 && (
                  <div style={{ fontSize: 12.5, marginLeft: 32, color: '#333' }}>+ {it.addons.map((a) => a.name).join(', ')}</div>
                )}
                {it.notes && (
                  <div style={{ fontSize: 12.5, marginLeft: 32, fontStyle: 'italic' }}>Note: {it.notes}</div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div style={{ textAlign: 'center', marginTop: 14, fontSize: 11, borderTop: '1px dashed #333', paddingTop: 8 }}>
        No prices shown — kitchen copy only
      </div>
    </div>
  );
}

function Row({ l, r, bold, big }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', margin: '2px 0', fontWeight: bold ? 700 : 400, fontSize: big ? 16 : 13 }}>
      <span>{l}</span><span>{r}</span>
    </div>
  );
}
