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
import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

/** จอมือถือ — ตรงกับ @media ของ bottom sheet ใน index.css */
const PHONE_QUERY = '(max-width: 767px)';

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

  const setTo = useCallback((next) => {
    setCollapsed(next);
    try { window.localStorage.setItem(storageKey, next ? '1' : '0'); } catch (e) { /* ไม่ต้องจำก็ได้ */ }
  }, [storageKey]);

  const toggle = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      try { window.localStorage.setItem(storageKey, next ? '1' : '0'); } catch (e) { /* ไม่ต้องจำก็ได้ */ }
      return next;
    });
  }, [storageKey]);

  return [collapsed, toggle, setTo];
}

/*
 * มือถือ: ลาก bottom sheet ขึ้นลงได้ — การแสดงผลอย่างเดียว
 * ขอบบนของแผงเก็บเป็นตัวแปร CSS --sheet-top บนหน้า (parent ของแผง)
 * แผนที่สูงตามขอบแผงเอง (กฎอยู่ใน index.css) จึงไม่ต้อง re-render ระหว่างลาก
 * จุดพัก 3 ระดับ: ขยายสุด / กลาง / ย่อ (เหลือหัวแผง + แถบสรุป = สถานะ "ย่อ" เดิม)
 */
const SUMMARY_H_GUESS = 40; // ความสูงแถบสรุปโดยประมาณ ใช้ตอนที่ยังไม่เคยวัดได้

function useSheetDrag(sectionRef, collapsed, setCollapsedTo) {
  const dragRef = useRef(null);
  const justDraggedRef = useRef(false);
  const summaryHRef = useRef(SUMMARY_H_GUESS);
  const animTimerRef = useRef(0);

  const pageOf = () => sectionRef.current?.parentElement || null;
  const isPhone = () => window.matchMedia(PHONE_QUERY).matches;
  const setTop = (page, top) => page.style.setProperty('--sheet-top', `${Math.round(top)}px`);
  // ให้แผงกับแผนที่เลื่อนแบบนุ่มเฉพาะตอนดีดเข้าจุดพัก (ไม่ใช่ตอนลากหรือตอนเปิดหน้า)
  const animate = (page) => {
    page.classList.add('is-sheet-anim');
    clearTimeout(animTimerRef.current);
    animTimerRef.current = setTimeout(() => page.classList.remove('is-sheet-anim'), 320);
  };

  const collapsedTopOf = (page, sec) => {
    const head = sec.querySelector('.status-panel-head');
    const sum = sec.querySelector('.status-panel-summary');
    if (sum) summaryHRef.current = sum.offsetHeight;
    const h = (head ? head.offsetTop + head.offsetHeight : 60) + (sum ? sum.offsetHeight : summaryHRef.current);
    return Math.max(0, page.clientHeight - h);
  };
  const stopsOf = (page, sec) => {
    const vh = window.innerHeight || page.clientHeight;
    const low = collapsedTopOf(page, sec);
    // ขยายสุดได้แค่ใต้โลโก้/ปุ่มเชื่อมต่อ + ที่ของปุ่มตำแหน่งรถ/ซูม (ลอยเหนือขอบแผง 56px)
    const top = page.querySelector('.status-phone-top');
    const topBottom = top ? top.getBoundingClientRect().bottom - page.getBoundingClientRect().top : 48;
    const high = Math.min(low, Math.round(Math.max(120, topBottom + 64)));
    const mid = Math.min(low, Math.max(high, Math.round(Math.min(360, Math.max(220, vh * 0.4)) - 22)));
    return [high, mid, low];
  };

  // ตอนย่อ: ให้ขอบแผง (และแผนที่) อยู่พอดีหัวแผง + แถบสรุป แม้แถบสรุปจะสูงขึ้นลงตามข้อมูล
  useLayoutEffect(() => {
    const sec = sectionRef.current;
    const page = sec?.parentElement;
    if (!sec || !page || !collapsed) return undefined;
    const sync = () => { if (isPhone() && !dragRef.current) setTop(page, collapsedTopOf(page, sec)); };
    sync();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(sync);
    ro.observe(sec);
    ro.observe(page);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collapsed]);

  const onPointerDown = (e) => {
    const page = pageOf();
    const sec = sectionRef.current;
    if (!page || !sec || !isPhone()) return;
    if (e.button !== undefined && e.button !== 0) return;
    if (e.target.closest('.status-panel-head button')) return;
    dragRef.current = {
      id: e.pointerId, startY: e.clientY, startTop: sec.offsetTop,
      lastY: e.clientY, lastT: e.timeStamp, v: 0, moved: false, stops: stopsOf(page, sec),
    };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ไม่รองรับก็ลากต่อได้ */ }
  };
  const onPointerMove = (e) => {
    const d = dragRef.current;
    const page = pageOf();
    if (!d || d.id !== e.pointerId || !page) return;
    const dy = e.clientY - d.startY;
    if (!d.moved && Math.abs(dy) < 6) return;
    if (!d.moved) {
      d.moved = true;
      page.classList.add('is-sheet-dragging');
      // เริ่มลากจากสถานะย่อ: กางเนื้อหาออกมาแล้วให้แผงตามนิ้วจากตำแหน่งเดิม
      if (collapsed) setCollapsedTo(false);
    }
    const dt = Math.max(1, e.timeStamp - d.lastT);
    d.v = (e.clientY - d.lastY) / dt;
    d.lastY = e.clientY;
    d.lastT = e.timeStamp;
    const [high, , low] = d.stops;
    setTop(page, Math.min(low, Math.max(high, d.startTop + dy)));
  };
  const onPointerEnd = (e) => {
    const d = dragRef.current;
    const page = pageOf();
    if (!d || d.id !== e.pointerId || !page) return;
    dragRef.current = null;
    if (!d.moved) return;
    page.classList.remove('is-sheet-dragging');
    // กันไม่ให้ click ที่ตามมาหลังลากไปย่อ/กางซ้ำ
    justDraggedRef.current = true;
    setTimeout(() => { justDraggedRef.current = false; }, 0);
    const stops = d.stops;
    const [high, , low] = stops;
    const cur = d.startTop + (e.clientY - d.startY);
    // คาดว่าแผงจะไหลต่อไปถึงไหนจากความเร็วตอนปล่อย แล้วเลือกจุดพักที่ใกล้ที่สุด
    const aim = cur + Math.max(-3, Math.min(3, d.v)) * 200;
    let target = stops.reduce((a, b) => (Math.abs(b - aim) < Math.abs(a - aim) ? b : a));
    // ปัดเร็ว ๆ ให้ไปจุดพักถัดไปตามทิศที่ปัด
    if (Math.abs(d.v) > 1) {
      target = d.v > 0 ? (stops.find((s) => s > cur + 1) ?? low) : ([...stops].reverse().find((s) => s < cur - 1) ?? high);
    }
    animate(page);
    setTop(page, target);
    setCollapsedTo(target === low);
  };

  // แตะขีดจับ (หรือกด Enter): ย่อ <-> กาง เหมือนเดิม — กางแล้วกลับมาที่ระดับกลาง
  const onGrabberClick = (toggle) => {
    if (justDraggedRef.current) return;
    const page = pageOf();
    const sec = sectionRef.current;
    if (page && sec && isPhone()) {
      animate(page);
      if (collapsed) setTop(page, stopsOf(page, sec)[1]);
    }
    toggle();
  };

  const dragProps = {
    onPointerDown, onPointerMove, onPointerUp: onPointerEnd, onPointerCancel: onPointerEnd,
  };
  return { dragProps, onGrabberClick };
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
  const [collapsed, toggle, setCollapsedTo] = useCollapsed(storageKey);
  const sectionRef = useRef(null);
  const { dragProps, onGrabberClick } = useSheetDrag(sectionRef, collapsed, setCollapsedTo);

  return (
    <section ref={sectionRef} className={`status-panel glass${collapsed ? ' is-collapsed' : ''}`} aria-label={label}>
      {/* แถบจับของ bottom sheet (มือถือ) — ลากขึ้นลง หรือแตะเพื่อย่อ/กาง */}
      <button
        type="button"
        className="status-grabber"
        onClick={() => onGrabberClick(toggle)}
        aria-label={collapsed ? `กาง${title}` : `ย่อ${title}`}
        title="ลากขึ้นลงเพื่อปรับความสูงแผง"
        {...dragProps}
      >
        <span />
      </button>
      <div className="status-panel-head" {...dragProps}>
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
