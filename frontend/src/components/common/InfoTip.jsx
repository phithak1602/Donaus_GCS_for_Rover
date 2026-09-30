// ==========================================
// ปุ่ม ! — เก็บคำอธิบายไว้ข้างใน กดแล้วค่อยโผล่
// ==========================================
//
// ปัญหาเดิม
// --------
// ทุกแผงมีคำอธิบายยาว ๆ กางค้างไว้ตลอด (บางแผงยาวกว่าตัวควบคุมที่อธิบายเสียอีก)
// คนที่ใช้จนคล่องแล้วต้องเลื่อนผ่านข้อความเดิมทุกวัน กว่าจะถึงช่องที่จะกรอก
//
// แนวคิด
// ------
// ย้ายเฉพาะ "คำอธิบายว่าสิ่งนี้คืออะไร / ทำไมต้องมี" ไปไว้หลังปุ่ม !
// ส่วนที่ยัง **ต้องเห็นตลอด** ไม่ย้าย ได้แก่
//   * คำเตือนและข้อผิดพลาด (แดง/เหลือง) — ถ้าซ่อนแล้วคนไม่เห็นก็ไร้ประโยชน์
//   * ตัวเลขสถานะที่คำนวณจากของจริงตอนนี้ (เช่น "ครึ่งความกว้าง 0.75 ม.")
//
// ทำไมกดถึงเปิด ไม่ใช่ชี้ค้าง
// -------------------------
// หน้างานใช้บนแท็บเล็ต ซึ่งไม่มีการชี้ค้าง และการกดยังทำให้ผู้ใช้เลือกเองได้ว่า
// จะอ่านตอนไหน ไม่ใช่มีอะไรโผล่มาบังตอนกำลังเล็งช่องอื่น
//
// ทำไมกล่องต้องวาดที่ระดับ body (portal)
// -------------------------------------
// แผงข้างเลื่อนได้และตัดส่วนที่ล้น (overflow) ถ้าวางกล่องไว้ในแผงมันจะโดนตัดครึ่ง
// จึงคำนวณตำแหน่งจากปุ่มแล้ววางลอยแทน
//
// แต่ position: fixed อย่างเดียวไม่พอ — ถ้ามีบรรพบุรุษตัวไหนตั้ง transform ไว้
// (แผงข้างของหน้านี้ตั้งไว้) fixed จะอ้างอิงกับกล่องนั้นแทนหน้าจอ
// กล่องคำอธิบายเลยไปโผล่นอกจอ (วัดได้ left 2519 ทั้งที่จอกว้าง 1582)
// วาดผ่าน portal ที่ body จึงพ้นปัญหานี้แน่นอน

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { useHelpMode } from '../../hooks/useHelpMode';

/** กว้างสุดของกล่องคำอธิบาย (px) — พอดีอ่านสบายและไม่กินจอ */
const POP_W = 268;

export function InfoTip({ label = 'คำอธิบาย', children, style = null }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const btnRef = useRef(null);
  const popRef = useRef(null);
  const { always } = useHelpMode();

  /** วางกล่องใต้ปุ่ม แล้วดึงกลับถ้าล้นขอบจอด้านซ้าย-ขวา */
  const place = useCallback(() => {
    const el = btnRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const left = Math.max(8, Math.min(window.innerWidth - POP_W - 8, r.left - POP_W / 2 + r.width / 2));
    setPos({ left, top: r.bottom + 6 });
  }, []);

  /**
   * ดึงกล่องกลับเข้าจอแนวตั้ง หลังจากวาดแล้วถึงจะรู้ความสูงจริง
   *
   * ปุ่มที่อยู่ล่าง ๆ ของแถบข้าง (ต้องเลื่อนลงไปถึง) ทำให้กล่องยื่นพ้นขอบล่าง
   * วัดจริงแล้ว 11 จาก 14 ปุ่มในหน้าโหมดพ่วงมีปัญหานี้
   * วัดความสูงก่อนแล้วค่อยขยับ จึงรองรับได้ทั้งคำอธิบายสั้นและยาว
   */
  useLayoutEffect(() => {
    if (!open || !pos || !popRef.current) return;
    const r = popRef.current.getBoundingClientRect();
    let top = pos.top;
    if (r.bottom > window.innerHeight - 8) top = window.innerHeight - 8 - r.height;
    if (top < 8) top = 8;
    if (Math.abs(top - pos.top) > 1) setPos((prev) => ({ ...prev, top }));
  }, [open, pos]);

  useEffect(() => {
    if (!open) return undefined;
    place();
    const onDocDown = (e) => {
      if (btnRef.current?.contains(e.target) || popRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    // เลื่อนแผงหรือย่อขยายจอแล้วกล่องต้องตามปุ่มไป ไม่ใช่ค้างอยู่ที่เดิม
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, place]);

  // โหมด "แสดงคำอธิบายแบบเต็ม" — กางทุกอย่างไว้เหมือนเดิม ไม่ต้องกดทีละปุ่ม
  if (always) {
    return (
      <div className="infotip-always" style={style}>{children}</div>
    );
  }

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`infotip-btn ${open ? 'is-on' : ''}`}
        onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}
        title={open ? 'ปิดคำอธิบาย' : `คำอธิบาย: ${label}`}
        aria-label={`คำอธิบาย: ${label}`}
        aria-expanded={open}
      >
        {/*
          ใช้ตัวอักษร ! ล้วน ๆ ไม่ใช้ไอคอนสำเร็จรูป
          ไอคอน info ของ lucide เป็นรูปวงกลมมี i อยู่ข้างใน พอวางบนแผงจึงเห็น
          เป็นวงกลมที่ไม่เข้ากับหัวข้ออื่น ๆ ซึ่งไม่ใช่สิ่งที่ต้องการ
        */}
        !
      </button>

      {open && pos && createPortal(
        (
          <div
            ref={popRef}
            className="infotip-pop"
            style={{ left: pos.left, top: pos.top, width: POP_W }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="infotip-pop-title">{label}</div>
            <div className="infotip-pop-body">{children}</div>
          </div>
        ),
        document.body
      )}
    </>
  );
}

/**
 * แยก "คำสุดท้าย" ออกจากข้อความ
 *
 * ภาษาไทยไม่เว้นวรรคระหว่างคำ การตัดที่ช่องว่างจึงได้ก้อนยาวทั้งประโยค
 * ("เขียน WP_RADIUS ลงบอร์ดตอนอัปโหลด" จะได้ "ลงบอร์ดตอนอัปโหลด" มาทั้งก้อน)
 * Intl.Segmenter แบ่งคำไทยตามพจนานุกรมให้ จึงได้คำสุดท้ายจริง ๆ คือ "อัปโหลด"
 * และห้ามตัดตามจำนวนตัวอักษรเอง เพราะสระ/วรรณยุกต์ไทยจะหลุดจากพยัญชนะ
 */
function splitLastWord(text) {
  const s = String(text);
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    try {
      const parts = [...new Intl.Segmenter("th", { granularity: "word" }).segment(s)];
      for (let i = parts.length - 1; i >= 0; i -= 1) {
        if (parts[i].isWordLike) return [s.slice(0, parts[i].index), s.slice(parts[i].index)];
      }
    } catch {
      // เบราว์เซอร์ที่ไม่รองรับ ใช้การตัดที่ช่องว่างแทน
    }
  }
  const i = s.lastIndexOf(" ");
  return i > 0 ? [s.slice(0, i + 1), s.slice(i + 1)] : ["", s];
}

/**
 * ข้อความ + ปุ่ม ! ที่ปุ่มไม่หลุดไปอยู่บรรทัดใหม่ลำพัง
 *
 * ปัญหา: ปุ่มเป็นกล่อง inline เบราว์เซอร์จึงตัดบรรทัดระหว่างคำสุดท้ายกับปุ่มได้
 * ข้อความยาว ๆ ในแผงแคบเลยเหลือปุ่มไปห้อยอยู่บรรทัดถัดไปตัวเดียว
 * วัดบนหน้าเว็บจริงเจอ 4 จุด เยื้องจากบรรทัดข้อความ ~21 px ดูเหมือนจุดแปลกปลอม
 *
 * ลองใส่ตัวเชื่อมคำ U+2060 แล้ว ไม่ได้ผล — Chrome ยังตัดก่อนกล่อง inline อยู่ดี
 * วิธีที่ได้ผลคือห้ามตัดบรรทัดในช่วง "คำสุดท้าย + ปุ่ม" ทั้งคู่จึงย้ายลงพร้อมกัน
 * และห้ามครอบทั้งข้อความ ไม่งั้นข้อความยาวจะทะลุแผงแทนที่จะขึ้นบรรทัดใหม่
 */
export function TipLabel({ text, label = null, children, style = null }) {
  const [head, tail] = splitLastWord(text);
  return (
    <>
      {head}
      <span className="infotip-keep">
        {tail}
        <InfoTip label={label || text} style={style}>{children}</InfoTip>
      </span>
    </>
  );
}

export default InfoTip;
