// ==========================================
// หมุดสำหรับแก้ไขเส้นทางเองบนแผนที่
// ==========================================
//
// ทำไมไม่ใช้หมุดของ MissionPath
// ----------------------------
// MissionPath ซ่อนหมุดทั้งหมดเมื่อเส้นทางเกิน 150 จุด ซึ่งภารกิจจริงเกินทุกครั้ง
// (500-1,400 จุด) ถ้าปลดเพดานทิ้ง Leaflet ต้องดูแล element เป็นพันตัว แล้วลาก
// แผนที่ไม่ไหว
//
// ตัวนี้แก้ด้วยการวาด "เฉพาะจุดที่อยู่ในจอ" ซึ่งไม่ว่าภารกิจจะใหญ่แค่ไหน
// จำนวนหมุดก็ขึ้นกับระดับการซูมเท่านั้น  ซูมเข้าไปที่มุมไหนก็แก้มุมนั้นได้เลย
//
// ใช้ handlersRef เหมือน StationLegEditor เพราะ telemetry เด้ง 5 ครั้ง/วินาที
// ถ้าผูก callback ตรง ๆ หมุดจะถูกสร้างใหม่ระหว่างลากจนลากไม่ติด

import React, { useState } from 'react';
import { CircleMarker, Marker, Polyline, Tooltip, useMap, useMapEvents } from 'react-leaflet';

import { dotIcon } from './icons';
import { applyOffset, removeOffset } from '../../lib/geo';

/** เกินเท่านี้ในจอเดียวถือว่าซูมออกไปมาก ไม่ต้องวาดหมุดให้จับ */
export const MAX_EDIT_HANDLES = 400;
/** จุดแทรกกลางช่วงจะรกตา จึงโชว์เฉพาะตอนซูมเข้ามาจนเหลือไม่กี่จุด */
export const MAX_INSERT_DOTS = 60;

const COLOR = {
  pivot: '#ffc400',
  jackknife: '#ff3333',
  selected: '#ffffff',
};

/** จุดกึ่งกลางระหว่างสองจุด */
const midOf = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

function PathEditorInner({
  waypoints, currentOffset, enabled, range, problems = [], selectedIndex = null,
  pickedIndex = null, preview = null, handlersRef,
}) {
  const map = useMap();
  const [view, setView] = useState(() => map.getBounds());
  useMapEvents({ moveend: () => setView(map.getBounds()) });

  if (!enabled || !waypoints || waypoints.length < 2) return null;

  const from = range ? range.from : 0;
  const to = range ? range.to : waypoints.length - 1;
  const box = view.pad(0.1);

  const inView = [];
  for (let i = from; i <= to && i < waypoints.length; i += 1) {
    if (box.contains(applyOffset(waypoints[i], currentOffset))) inView.push(i);
    if (inView.length > MAX_EDIT_HANDLES) break;
  }
  const tooMany = inView.length > MAX_EDIT_HANDLES;
  const handles = tooMany ? [] : inView;
  const inserts = handles.length <= MAX_INSERT_DOTS
    ? handles.filter((i) => i < to)
    : [];

  const realLatLng = (e) => {
    const p = removeOffset(e.target.getLatLng(), currentOffset);
    return [p.lat, p.lng];
  };

  return (
    <>
      {/* เส้นที่จะได้ถ้ากดใช้คำสั่งซ่อม — เส้นประส้มทับเส้นเดิม */}
      {preview && preview.points && preview.points.length > 1 && (
        <Polyline
          positions={applyOffset(preview.points, currentOffset)}
          color="#ff8a00" weight={4} dashArray="8 6" opacity={0.95} interactive={false}
        />
      )}

      {/*
        วงบอกจุดที่เกินเกณฑ์ — เห็นได้ทั้งที่ยังไม่ต้องกดอะไร
        เหลือง = รถหยุดหมุนอยู่กับที่ · แดง = พ่วงพับเกินขีดจนชนตัวรถ
      */}
      {problems.map((p) => {
        const isSel = p.index === selectedIndex;
        return (
          <CircleMarker
            key={`pe-prob-${p.index}-${p.kind}`}
            center={applyOffset(p.latlng, currentOffset)}
            radius={isSel ? 13 : 9}
            pathOptions={{
              color: isSel ? COLOR.selected : COLOR[p.kind],
              fillColor: COLOR[p.kind],
              fillOpacity: isSel ? 0.45 : 0.25,
              weight: isSel ? 3 : 2,
            }}
            eventHandlers={{ click: () => handlersRef.current.onSelect(p.index) }}
          >
            {/*
              key เปลี่ยนตามสถานะที่เลือก เพื่อบังคับให้สร้างป้ายใหม่
              react-leaflet ผูกป้ายครั้งเดียวตอนสร้าง การเปลี่ยน permanent ทีหลัง
              จึงไม่มีผล ป้ายของจุดที่เลือกก่อนหน้าเลยค้างอยู่บนแผนที่
            */}
            <Tooltip key={isSel ? 'sel' : 'idle'} direction="top" offset={[0, -8]} permanent={isSel}>
              {p.kind === 'jackknife'
                ? `พ่วงพับ ${p.deg.toFixed(0)}° — ชนตัวรถ`
                : `หยุดหมุน ${p.deg.toFixed(0)}°`}
            </Tooltip>
          </CircleMarker>
        );
      })}

      {/*
        วงขาวรอบจุดที่ผู้ใช้เลือกไว้ — ปุ่มทุกปุ่มในแผงทำงานกับจุดนี้
        ต้องเห็นชัดว่า "ตอนนี้กำลังแก้จุดไหนอยู่" ไม่งั้นกดปุ่มแล้วไม่รู้ว่าอะไรขยับ
      */}
      {pickedIndex != null && waypoints[pickedIndex] && (
        <CircleMarker
          center={applyOffset(waypoints[pickedIndex], currentOffset)}
          radius={12}
          pathOptions={{ color: '#fff', fillColor: '#00d65f', fillOpacity: 0.35, weight: 3 }}
          interactive={false}
        />
      )}

      {/* หมุดลากได้ — เฉพาะจุดที่อยู่ในจอ */}
      {handles.map((i) => (
        <Marker
          key={`pe-pt-${i}`}
          position={applyOffset(waypoints[i], currentOffset)}
          draggable
          zIndexOffset={i === pickedIndex ? 2400 : 2300}
          eventHandlers={{
            dragend: (e) => handlersRef.current.onMove(i, realLatLng(e)),
            contextmenu: () => handlersRef.current.onDelete(i),
            click: () => handlersRef.current.onSelect(i),
          }}
          icon={dotIcon(i === pickedIndex ? '#ffffff' : '#00d65f', i === pickedIndex ? 13 : 11, '#00d65f')}
        />
      ))}

      {/* กดเพื่อแทรกจุดใหม่ตรงกลางช่วง */}
      {inserts.map((i) => (
        <Marker
          key={`pe-add-${i}`}
          position={applyOffset(midOf(waypoints[i], waypoints[i + 1]), currentOffset)}
          zIndexOffset={2200}
          eventHandlers={{
            click: () => handlersRef.current.onInsert(i + 1, midOf(waypoints[i], waypoints[i + 1])),
          }}
          icon={dotIcon('rgba(0,214,95,0.45)', 8, 'rgba(255,255,255,0.7)')}
        />
      ))}
    </>
  );
}

export const PathEditor = React.memo(
  PathEditorInner,
  (prev, next) => prev.waypoints === next.waypoints
    && prev.enabled === next.enabled
    && prev.range === next.range
    && prev.problems === next.problems
    && prev.selectedIndex === next.selectedIndex
    && prev.pickedIndex === next.pickedIndex
    && prev.preview === next.preview
    && prev.currentOffset === next.currentOffset
);

export default PathEditor;
