// ==========================================
// แผงที่พับเก็บได้
// ==========================================
//
// ทำไมต้องพับได้
// -------------
// แผงวางแผนภารกิจมีเครื่องมือเยอะมาก ถ้ากางทุกอันพร้อมกันต้องเลื่อนหาตลอด
// และบนมือถือแผงบังแผนที่จนดูเส้นทางไม่ได้เลย
//
// สิ่งที่ทำให้พับแล้วยังใช้งานง่าย
// -----------------------------
//   · หัวแถบโชว์ "สรุป" ตอนพับ เช่น "ห่าง 2 ม. · เอียง 0°"
//     จะได้รู้ค่าที่ตั้งไว้โดยไม่ต้องกางดู
//   · จำสถานะพับ/กางไว้ในเครื่อง เปิดเว็บใหม่ก็ยังเป็นแบบเดิม
//   · มือถือเริ่มที่พับ จอใหญ่เริ่มตามที่แต่ละแผงกำหนด
//   · กดที่หัวแถบทั้งแถบได้เลย ไม่ต้องเล็งลูกศรเล็ก ๆ

import React, { useCallback, useState } from 'react';
import { ChevronDown } from 'lucide-react';

const isNarrow = () => typeof window !== 'undefined' && window.innerWidth <= 768;

/**
 * จำสถานะพับ/กางไว้ในเครื่อง
 *
 * @param {string} storageKey คีย์ใน localStorage
 * @param {boolean} openByDefault กางไว้ไหมถ้ายังไม่เคยตั้ง (จอแคบพับเสมอ)
 */
function useOpen(storageKey, openByDefault) {
  const [open, setOpen] = useState(() => {
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (saved === '1') return true;
      if (saved === '0') return false;
    } catch (e) { /* โหมดส่วนตัวอ่านไม่ได้ ใช้ค่าปริยาย */ }
    return isNarrow() ? false : openByDefault;
  });

  const toggle = useCallback(() => {
    setOpen((prev) => {
      const next = !prev;
      try { window.localStorage.setItem(storageKey, next ? '1' : '0'); } catch (e) { /* ไม่จำก็ได้ */ }
      return next;
    });
  }, [storageKey]);

  return [open, toggle];
}

/**
 * แผงหนึ่งบล็อกที่พับเก็บได้
 *
 * @param {string} id          คีย์ที่ใช้จำสถานะพับ/กาง (ต้องไม่ซ้ำกับแผงอื่น)
 * @param {string} title       ชื่อแผง
 * @param {React.ReactNode} icon ไอคอนนำหน้าชื่อ
 * @param {React.ReactNode} summary แถบสรุปที่โชว์ตอนพับ
 * @param {React.ReactNode} badge  ป้ายเล็กด้านขวา โชว์ทั้งตอนพับและกาง (เช่นคำเตือน)
 * @param {boolean} defaultOpen กางไว้ไหมตอนยังไม่เคยตั้ง
 * @param {string} accent      สีเน้นของแผง
 */
export function CollapsibleSection({
  id, title, icon, summary, badge, defaultOpen = false, accent, children,
}) {
  const [open, toggle] = useOpen(`panel.${id}`, defaultOpen);

  return (
    <div className={`fold${open ? ' is-open' : ''}`} style={accent ? { '--fold-accent': accent } : undefined}>
      <button
        type="button"
        className="fold-head"
        onClick={toggle}
        aria-expanded={open}
        title={open ? `พับ${title}` : `กาง${title}`}
      >
        {icon && <span className="fold-icon">{icon}</span>}
        <span className="fold-title">{title}</span>
        {!open && summary != null && <span className="fold-summary">{summary}</span>}
        {badge != null && <span className="fold-badge">{badge}</span>}
        <ChevronDown size={16} className="fold-chevron" />
      </button>
      {/* ถอดออกจาก DOM ตอนพับ เพราะบางแผงคำนวณหนักและมีหมุดบนแผนที่เป็นร้อย */}
      {open && <div className="fold-body">{children}</div>}
    </div>
  );
}

export default CollapsibleSection;
