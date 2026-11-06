// ==========================================
// กล่องโต้ตอบมาตรฐาน (หน้าตาแบบ iOS sheet)
// ==========================================
import React from 'react';
import { X } from 'lucide-react';

export function Modal({ open, onClose, title, icon, maxWidth = 440, children, zIndex = 10000 }) {
  if (!open) return null;

  return (
    <div
      className="modal-overlay"
      onClick={onClose}
      style={{ zIndex }}
    >
      <div
        className="modal-content"
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: `${maxWidth}px` }}
      >
        {title && (
          <div className="modal-head">
            <h2 className="modal-title">
              {icon}
              {title}
            </h2>
            <button type="button" className="icon-btn is-close" onClick={onClose} aria-label="ปิด">
              <X size={14} className="sw-26" />
            </button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

export function Field({ label, children, style, htmlFor }) {
  return (
    <div className="form-group modal-field" style={style}>
      {htmlFor ? (
        <label className="modal-label" htmlFor={htmlFor}>{label}</label>
      ) : (
        <span className="modal-label">{label}</span>
      )}
      {children}
    </div>
  );
}

export default Modal;
