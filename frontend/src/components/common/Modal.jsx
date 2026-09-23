// ==========================================
// กล่องโต้ตอบมาตรฐาน
// ==========================================
import React from 'react';
import { X } from 'lucide-react';

export function Modal({ open, onClose, title, icon, maxWidth = 400, children, zIndex = 10000 }) {
  if (!open) return null;

  return (
    <div
      className="modal-overlay"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.6)',
        zIndex,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <div
        className="modal-content"
        onClick={(e) => e.stopPropagation()}
        style={{
          background: 'var(--panel-bg)',
          border: '1px solid var(--panel-border)',
          borderRadius: '12px',
          padding: '24px',
          width: '90%',
          maxWidth: `${maxWidth}px`,
          maxHeight: '85vh',
          overflowY: 'auto',
          boxShadow: '0 8px 32px rgba(0,0,0,0.5)',
        }}
      >
        {title && (
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: '20px',
            }}
          >
            <h3 style={{ display: 'flex', alignItems: 'center', gap: '8px', margin: 0 }}>
              {icon} {title}
            </h3>
            <button
              onClick={onClose}
              style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer' }}
            >
              <X size={20} />
            </button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

export function Field({ label, children, style }) {
  return (
    <div className="form-group" style={{ marginBottom: '16px', ...style }}>
      <span className="form-label" style={{ fontSize: '0.85rem' }}>
        {label}
      </span>
      {children}
    </div>
  );
}

export default Modal;
