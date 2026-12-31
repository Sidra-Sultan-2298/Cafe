// src/components/Modal.jsx
import React from 'react';

export function Modal({ title, children, onClose, width }) {
  return (
    <div className="modal-overlay no-print" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div className="modal" style={width ? { width } : undefined}>
        <h3>{title}</h3>
        {children}
      </div>
    </div>
  );
}

export function Toast({ message, onDone }) {
  React.useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => onDone?.(), 2600);
    return () => clearTimeout(t);
  }, [message]);
  if (!message) return null;
  const text = typeof message === 'string' ? message : (message && typeof message === 'object' ? (typeof message.message === 'string' ? message.message : JSON.stringify(message)) : String(message));
  return <div className="toast">{text}</div>;
}
