// ==========================================
// ลากปรับเส้นทางไป-กลับจุดจอดด้วยมือ
// ==========================================
//
// ทำไมต้องมีตัวแก้ไขแยก ทั้งที่จุดพวกนี้เป็น waypoint ปกติแล้ว
// ---------------------------------------------------------
// MissionPath ซ่อนหมุดตรงกลางทิ้งเมื่อเส้นทางเกิน 150 จุด (ไม่งั้นเบราว์เซอร์ค้าง)
// ซึ่งภารกิจจริงเกินแทบทุกครั้ง จุดบนขาเชื่อมจึงไม่มีหมุดให้จับเลย
// ตัวนี้วาดหมุดเฉพาะช่วงหัวกับท้ายที่เป็นขาเชื่อม จำนวนจึงคงที่ไม่กี่สิบจุด
// ไม่ว่าภารกิจจะใหญ่แค่ไหน
//
// ใช้ React.memo เทียบเองเหมือน ShapeEditor เพราะ telemetry เด้ง 5 ครั้ง/วินาที
// ถ้า re-render ตามทุกครั้ง การลากจะสะดุดจนลากไม่ได้

import React from 'react';
import { Marker, Polyline } from 'react-leaflet';

import { dotIcon } from './icons';
import { applyOffset, removeOffset } from '../../lib/geo';

const LEG_COLOR = '#38adff';

/** จุดกึ่งกลางระหว่างสองจุด — ใช้วางปุ่มแทรกจุดใหม่ */
const midOf = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

function StationLegEditorInner({
  waypoints, head, tail, currentOffset, editable, handlersRef,
}) {
  if (!waypoints || head < 1 || tail < 1 || waypoints.length < head + tail + 2) return null;

  const approach = waypoints.slice(0, head + 1);
  const ret = waypoints.slice(waypoints.length - tail - 1);
  const retBase = waypoints.length - tail - 1;

  /**
   * จุดที่ลากได้คือจุดของขาเชื่อมเท่านั้น
   *
   * จุดรอยต่อ (จุดแรกและจุดสุดท้ายของภารกิจ) ไม่รวมอยู่ด้วย เพราะมันเป็นของ
   * เส้นทางหลัก ถ้าลากได้จากตรงนี้ผู้ใช้จะเผลอแก้รูปงานจริงโดยไม่ตั้งใจ
   */
  const dragIdx = [
    ...Array.from({ length: head }, (_, i) => i),
    ...Array.from({ length: tail }, (_, i) => retBase + 1 + i),
  ];

  /**
   * ช่วงที่แทรกจุดใหม่ได้ — ทุกช่วงที่อยู่ในขาเชื่อม
   *
   * รวมช่วงสุดท้ายที่ไปบรรจบกับเส้นทางหลักด้วย เพราะช่วงนั้นมักเป็นเส้นตรงยาว
   * ที่พาดผ่านอะไรสักอย่างพอดี และเป็นที่ที่ต้องแทรกจุดบ่อยที่สุด
   */
  const gapIdx = [
    ...Array.from({ length: head }, (_, i) => i),
    ...Array.from({ length: tail }, (_, i) => retBase + i),
  ];

  // แปลงพิกัดที่ลากได้ (ซึ่งรวม offset ไว้แล้ว) กลับเป็นพิกัดจริง
  const realLatLng = (e) => {
    const p = removeOffset(e.target.getLatLng(), currentOffset);
    return [p.lat, p.lng];
  };

  return (
    <>
      {/*
        เส้นทึบ ไม่ใช่เส้นประ
        --------------------
        เดิมวาดเป็นเส้นประทับบนเส้นเขียวของเส้นทางหลัก จึงเห็นเป็นเขียวคาดฟ้า
        ตอนนี้เส้นเขียววาดเฉพาะงานในแปลงแล้ว ช่วงนี้จึงเหลือสีฟ้าล้วน
        ถ้ายังเป็นเส้นประจะดูขาด ๆ หาย ๆ บนภาพถ่ายดาวเทียม
      */}
      <Polyline
        positions={applyOffset(approach, currentOffset)}
        color={LEG_COLOR}
        weight={4}
        interactive={false}
      />
      <Polyline
        positions={applyOffset(ret, currentOffset)}
        color={LEG_COLOR}
        weight={4}
        interactive={false}
      />

      {editable && dragIdx.map((idx) => (
        <Marker
          key={`leg-pt-${idx}`}
          position={applyOffset(waypoints[idx], currentOffset)}
          draggable
          zIndexOffset={2200}
          eventHandlers={{
            dragend: (e) => handlersRef.current.onLegDrag(idx, realLatLng(e)),
            contextmenu: () => handlersRef.current.onLegDelete(idx),
          }}
          // จุดจอดเองเป็นหมุดคนละความหมายกับจุดทางอ้อม จึงย้ำด้วยสีขอบ
          icon={dotIcon('white', idx === 0 || idx === waypoints.length - 1 ? 14 : 11, LEG_COLOR)}
        />
      ))}

      {/*
        ปุ่มแทรกจุดใหม่ตรงกลางระหว่างสองจุด
        --------------------------------
        เป็นวิธีที่ผู้ใช้ต้องการจริง ๆ เวลาจะดันเส้นทางให้พ้นก้อน — ลากจุดที่มีอยู่
        อย่างเดียวมักไม่พอ เพราะเส้นทางตรงยาว ๆ ไม่มีจุดให้จับตรงกลางเลย
      */}
      {editable && gapIdx.map((idx) => (
        <Marker
          key={`leg-add-${idx}`}
          position={applyOffset(midOf(waypoints[idx], waypoints[idx + 1]), currentOffset)}
          zIndexOffset={2100}
          eventHandlers={{
            click: () => handlersRef.current.onLegInsert(
              idx + 1, midOf(waypoints[idx], waypoints[idx + 1])
            ),
          }}
          icon={dotIcon('rgba(56,173,255,0.45)', 8, 'rgba(255,255,255,0.7)')}
        />
      ))}
    </>
  );
}

export const StationLegEditor = React.memo(
  StationLegEditorInner,
  (prev, next) => prev.waypoints === next.waypoints
    && prev.head === next.head
    && prev.tail === next.tail
    && prev.editable === next.editable
    && prev.currentOffset === next.currentOffset
);

export default StationLegEditor;
