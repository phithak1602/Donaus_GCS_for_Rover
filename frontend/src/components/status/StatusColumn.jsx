// ==========================================
// แผงข้อมูลรถที่ย่อเก็บได้ (หน้า "สถานะรถ")
// ==========================================
//
// แท็บเล็ต : แผงลอยซ้ายกว้าง 352px สูงเต็มแผนที่
// มือถือ  : bottom sheet ใต้แผนที่
//
// ย่อแล้วยังต้องเห็นของสำคัญ
// -----------------------
// ถ้าย่อแล้วหายไปทั้งหมด ผู้ใช้จะต้องกางกลับมาดูทุกครั้งที่สงสัย
// จึงเหลือ "แถบสรุป" ไว้บรรทัดเดียว — เห็นสถานะสำคัญได้โดยไม่บังแผนที่
import React, { useCallback, useState } from 'react';
import { ChevronDown } from 'lucide-react';

/**
 * จำสถานะย่อ/กางไว้ในเครื่อง — ค่าเริ่มต้นคือกาง
 */
function useCollapsed(storageKey) {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (saved === '1') return true;
      if (saved === '0') return false;
    } catch (e) { /* โหมดส่วนตัวอ่านไม่ได้ ใช้ค่าเริ่มต้น */ }
    return false;
  });

  const toggle = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      try { window.localStorage.setItem(storageKey, next ? '1' : '0'); } catch (e) { /* ไม่ต้องจำก็ได้ */ }
      return next;
    });
  }, [storageKey]);

  return [collapsed, toggle];
}

/**
 * แผงข้อมูลที่ย่อเก็บได้
 *
 * @param {string} title     หัวแผง
 * @param {React.ReactNode} subtitle บรรทัดรองใต้หัวแผง
 * @param {React.ReactNode} summary  แถบสรุปที่โชว์ตอนย่อ
 * @param {string} storageKey คีย์ที่ใช้จำสถานะย่อ/กาง
 * @param {string} label     ป้ายของแผงสำหรับโปรแกรมอ่านหน้าจอ
 */
export function StatusColumn({ title, subtitle = null, summary, storageKey, label = title, children }) {
  const [collapsed, toggle] = useCollapsed(storageKey);

  return (
    <section className={`status-panel glass${collapsed ? ' is-collapsed' : ''}`} aria-label={label}>
      {/* แถบจับของ bottom sheet (มือถือ) — แตะเพื่อย่อ/กาง */}
      <button
        type="button"
        className="status-grabber"
        onClick={toggle}
        aria-label={collapsed ? `กาง${title}` : `ย่อ${title}`}
      >
        <span />
      </button>
      <div className="status-panel-head">
        <div className="status-panel-titles">
          <h1 className="status-panel-title">{title}</h1>
          {subtitle && <p className="status-panel-sub">{subtitle}</p>}
        </div>
        <button
          type="button"
          className="icon-btn is-close status-panel-toggle"
          onClick={toggle}
          aria-expanded={!collapsed}
          aria-label={collapsed ? `กาง${title}` : `ย่อ${title}`}
          title={collapsed ? `กาง${title}` : `ย่อ${title}`}
        >
          <ChevronDown size={16} className={`sw-2 status-panel-chevron${collapsed ? '' : ' is-open'}`} />
        </button>
      </div>

      {collapsed && <div className="status-panel-summary">{summary}</div>}

      <div className="status-panel-body" hidden={collapsed}>
        {children}
      </div>
    </section>
  );
}

export default StatusColumn;
