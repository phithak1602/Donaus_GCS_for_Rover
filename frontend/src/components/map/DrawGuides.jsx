// ==========================================
// ไกด์ระหว่างวาด — บอกระยะและมุมเลี้ยวสด ๆ ขณะกำลังคลิกกำหนดจุด
// ==========================================
//
// ทำไมต้องมี
// ----------
// เดิมตอนวาดเห็นแค่เส้นประ ไม่รู้ว่าช่วงที่ลากไปแล้วยาวเท่าไร และมุมที่กำลังจะหัก
// ชันแค่ไหน  ต้องวาดเสร็จ กดคำนวณ แล้วค่อยไปดูผล ซึ่งช้าและเดาไม่ถูก
//
// โดยเฉพาะโหมดพ่วงท้ายที่ "มุมชันเกินไป = พ่วงพับ" การรู้องศาตั้งแต่ตอนคลิก
// ทำให้วาดทางกลับรถเองได้ถูกตั้งแต่ครั้งแรก
//
// สิ่งที่แสดง
//   * ป้ายกลางแต่ละช่วง : ความยาวช่วงนั้น (ม.)
//   * ป้ายที่จุดหักมุม   : มุมเลี้ยว (°) พร้อมลูกศรบอกซ้าย/ขวา
//   * ช่วงที่กำลังลาก    : ความยาว + ทิศ + มุมที่จะหัก (เส้นประสีเหลือง)
//
// ถ้าส่งค่า turnLimitDeg มาด้วย มุมที่เกินขีดจะเป็นสีแดง มุมที่ใกล้ขีดเป็นสีเหลือง
// (โหมดพ่วงส่งมุมพับสูงสุดของพ่วงเข้ามา)

import React from 'react';
import L from 'leaflet';
import { Marker, Polyline } from 'react-leaflet';

import { applyOffset, bearingDeg, distanceM } from '../../lib/geo';
import { compassName, midpoint, parallelGap, turnAt } from '../../lib/drawGuide';

export { draftSummary } from '../../lib/drawGuide';

/** จำนวนป้ายสูงสุดที่ยอมให้วาด กันหน่วงเมื่อจุดเยอะ */
const MAX_LABELS = 60;

// ป้ายเล็กและจาง เพื่อไม่ให้บังแผนที่
// (เวอร์ชันแรกใช้ 11px ทึบ ๆ ซึ่งบังจนดูเส้นทางไม่ออกเวลาจุดเยอะ)
const chip = (text, bg, fg = '#fff', big = false) =>
  L.divIcon({
    className: 'draw-guide-chip',
    html: `<div style="background:${bg};color:${fg};font-size:${big ? 10 : 9}px;font-weight:600;`
      + `padding:${big ? '2px 5px' : '1px 4px'};border-radius:3px;white-space:nowrap;`
      + `opacity:${big ? 1 : 0.82};letter-spacing:-0.2px;">${text}</div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],   // ป้ายไม่หมุน จุดยึดจึงอยู่มุมได้ (ต่างจากไอคอนที่หมุน)
  });

/** ช่วงสั้นกว่านี้ไม่ต้องติดป้ายความยาว ไม่งั้นป้ายทับกันจนอ่านไม่ออก */
const MIN_LABEL_LEN = 4;

/**
 * @param {Array<[number,number]>} points        จุดที่คลิกไว้แล้ว
 * @param {[number,number]|null}   preview       จุดที่เมาส์ชี้อยู่ตอนนี้
 * @param {object} currentOffset                 map offset (ฟีเจอร์ Warp)
 * @param {number|null} turnLimitDeg             มุมที่ถือว่าอันตราย (null = ไม่เตือน)
 */
export function DrawGuides({ points = [], preview = null, currentOffset, turnLimitDeg = null }) {
  if (!points || points.length === 0) return null;

  const all = preview ? [...points, preview] : points;
  const step = Math.max(1, Math.ceil((all.length - 1) / MAX_LABELS));

  const turnColor = (deg) => {
    const a = Math.abs(deg);
    if (!turnLimitDeg) return { bg: 'rgba(255,209,0,0.85)', fg: '#000' };
    if (a >= turnLimitDeg) return { bg: 'rgba(255,51,51,0.95)', fg: '#fff' };
    if (a >= turnLimitDeg * 0.6) return { bg: 'rgba(255,184,0,0.9)', fg: '#000' };
    return { bg: 'rgba(0,214,95,0.85)', fg: '#000' };
  };

  const items = [];

  // ---- ป้ายความยาวของแต่ละช่วง ----
  for (let i = 0; i < all.length - 1; i++) {
    const isPreview = preview && i === all.length - 2;
    if (!isPreview && i % step !== 0) continue;
    const d = distanceM(all[i], all[i + 1]);
    // ช่วงสั้น ๆ ไม่ติดป้าย (ยกเว้นช่วงที่กำลังลาก ซึ่งต้องเห็นเสมอ)
    if (!isPreview && d < MIN_LABEL_LEN) continue;
    if (!(d > 0.05)) continue;
    items.push(
      <Marker
        key={`len-${i}`}
        position={applyOffset(midpoint(all[i], all[i + 1]), currentOffset)}
        icon={chip(`${d.toFixed(1)} ม.`, isPreview ? 'rgba(255,255,255,0.95)' : 'rgba(15,23,42,0.72)',
          isPreview ? '#000' : '#fff', isPreview)}
        interactive={false}
        zIndexOffset={8000}
      />
    );
  }

  // ---- ป้ายมุมเลี้ยวที่จุดหักแต่ละจุด ----
  for (let i = 1; i < all.length - 1; i++) {
    const isPreview = preview && i === all.length - 2;
    if (!isPreview && i % step !== 0) continue;
    const t = turnAt(all[i - 1], all[i], all[i + 1]);
    // มุมเล็ก ๆ ไม่ต้องติดป้าย
    if (!Number.isFinite(t) || Math.abs(t) < 15) continue;
    const c = turnColor(t);
    const arrow = t > 0 ? '↱' : '↰';
    items.push(
      <Marker
        key={`turn-${i}`}
        position={applyOffset(all[i], currentOffset)}
        icon={chip(`${arrow} ${Math.abs(t).toFixed(0)}°`, c.bg, c.fg)}
        interactive={false}
        zIndexOffset={8500}
      />
    );
  }

  // ---- ช่วงที่กำลังลาก: บอกทิศด้วย ----
  if (preview && points.length > 0) {
    const last = points[points.length - 1];
    const d = distanceM(last, preview);
    if (d > 0.05) {
      const brg = bearingDeg(last, preview);
      // ป้ายที่ปลายเมาส์: ทิศ + ระยะห่างจากแนวก่อนหน้าที่ขนานกัน
      const gap = parallelGap(points, preview);
      const txt = gap === null
        ? `${brg.toFixed(0)}° ${compassName(brg)}`
        : `${brg.toFixed(0)}° ${compassName(brg)} · ห่างแนวก่อน ${gap.toFixed(2)} ม.`;
      items.push(
        <Marker
          key="live-bearing"
          position={applyOffset(preview, currentOffset)}
          icon={chip(txt, 'rgba(56,173,255,0.95)', '#000', true)}
          interactive={false}
          zIndexOffset={8800}
        />
      );
      items.push(
        <Polyline
          key="live-seg"
          positions={applyOffset([last, preview], currentOffset)}
          color="#ffd100"
          weight={2}
          dashArray="4, 6"
          interactive={false}
        />
      );
    }
  }

  return <>{items}</>;
}

export default DrawGuides;
