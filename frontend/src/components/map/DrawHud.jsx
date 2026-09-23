// ==========================================
// กล่องเล็กระหว่างวาด — อยู่ข้างแถบเครื่องมือ
// ==========================================
//
// ทำไมไม่อยู่ในแผงข้าง
// -------------------
// ตอนวาด สายตาอยู่ที่แผนที่ตลอด แต่ตัวเลขกับปุ่ม "ยืนยัน/ยกเลิก" เคยอยู่ใน
// แผงข้างคนละมุมจอ ต้องละสายตาไปหาแล้วลากเมาส์ข้ามจอทุกครั้งที่จะจบการวาด
//
// ทำไมไม่เกาะอยู่ที่ปลายเมาส์
// -------------------------
// เคยลองให้เกาะกับจุดที่เพิ่งคลิก ซึ่งกดง่ายจริง แต่กล่องไปบังพื้นที่ที่กำลัง
// ลากเส้นอยู่พอดี ทำให้มองไม่เห็นแนวที่วาด
//
// ตอนนี้จึงไปอยู่ข้างแถบเครื่องมือมุมบนซ้าย ซึ่งเป็นที่ที่สายตาคุ้นอยู่แล้ว
// (กล่องรูปแบบการวาดก็โผล่ตรงนั้น) และไม่มีวันทับพื้นที่วาด
//
// กล่องนี้อยู่นอก MapContainer จึงไม่ต้องกันคลิกไม่ให้ตกไปที่แผนที่
// (ตัวแถบเครื่องมือเป็นคนละ DOM subtree กับแผนที่อยู่แล้ว)

import React, { useEffect } from 'react';
import { CheckCircle, Trash2 } from 'lucide-react';

import { draftSummary } from '../../lib/drawGuide';

const Line = ({ label, value, color }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
    <span style={{ color: 'var(--text-secondary)' }}>{label}</span>
    <span style={{ fontWeight: 700, color: color || 'var(--text-primary)' }}>{value}</span>
  </div>
);

export function DrawHud({
  points = [], preview = null, turnLimitDeg = null,
  hint = '', onFinish, onCancel, canFinish = true,
}) {
  /** Enter = จบการวาด · Esc = ยกเลิก — มือไม่ต้องละจากคีย์บอร์ด */
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Enter') {
        // ยังวาดไม่ครบจุดขั้นต่ำ กด Enter แล้วจะกลายเป็นล้างงานทิ้ง
        if (!canFinish) return;
        e.preventDefault();
        onFinish?.();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onCancel?.();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onFinish, onCancel, canFinish]);

  const sum = draftSummary(points, preview, turnLimitDeg);
  const bad = turnLimitDeg && sum.sharpest !== null && sum.sharpest >= turnLimitDeg;

  return (
    <div className="draw-hud">
      <div className="draw-hud-title">
        กำลังวาด · {points.length} จุด
      </div>

      {sum.count >= 2 ? (
        <div className="draw-hud-stats">
          <Line label="ระยะรวม" value={`${sum.total.toFixed(1)} ม.`} />
          <Line label="ช่วงล่าสุด" value={`${sum.lastLeg.toFixed(1)} ม.`} />
          {sum.gap !== null && sum.gap !== undefined && (
            <Line label="ห่างแนวก่อน" value={`${sum.gap.toFixed(2)} ม.`} color="var(--accent-blue)" />
          )}
          {sum.sharpest !== null && (
            <Line
              label="มุมชันสุด"
              value={`${sum.sharpest.toFixed(0)}°`}
              color={bad ? 'var(--accent-red)' : 'var(--accent-green)'}
            />
          )}
          {bad && (
            <div className="draw-hud-warn">
              {sum.overLimit} มุมชันเกิน {turnLimitDeg.toFixed(0)}° — พ่วงจะพับ
            </div>
          )}
        </div>
      ) : (
        <div className="draw-hud-hint">{hint}</div>
      )}

      <div className="draw-hud-row">
        <button
          type="button"
          className="draw-hud-btn is-ok"
          onClick={onFinish}
          disabled={!canFinish}
          title="ยืนยัน (Enter)"
        >
          <CheckCircle size={13} /> ยืนยัน
        </button>
        <button
          type="button"
          className="draw-hud-btn is-cancel"
          onClick={onCancel}
          title="ยกเลิก (Esc)"
        >
          <Trash2 size={13} />
        </button>
      </div>
    </div>
  );
}

export default DrawHud;
