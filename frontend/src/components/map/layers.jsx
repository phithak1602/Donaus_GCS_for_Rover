// ==========================================
// เลเยอร์ที่ใช้ซ้ำบนแผนที่ทั้งหน้าวางแผนและหน้าสถานะ
// ==========================================
import React, { useState } from 'react';
import { Marker, Polyline, Popup, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import * as turf from '@turf/turf';
import { arrowIcon, dotIcon, getRoverIcon, waypointIcon, startLabel, endLabel } from './icons';
import { applyOffset } from '../../lib/geo';
import {
  MAX_ARROWS, MAX_PATH_MARKERS, MAX_UPLOAD_DOTS, arrowStep, sampleAlongPath,
} from '../../lib/mapSampling';
import { GOOGLE_MAPS_API_KEY } from '../../config';

/** แผนที่ดาวเทียม + ป้ายชื่อ ของ Google */
export const SatelliteTiles = () => (
  <TileLayer
    url={`https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}&key=${GOOGLE_MAPS_API_KEY}`}
    maxZoom={22}
    maxNativeZoom={20}
    attribution="&copy; Google Maps"
  />
);

/**
 * ตำแหน่งรถ + เส้นชี้ทิศทางหน้ารถ
 *
 * วาดสองเส้นซ้อนกันเพื่อให้ดูออกง่ายทุกระดับการซูม
 *   - เส้นทึบสั้น 15 เมตร = "จมูกรถ" บอกทิศหน้ารถชัด ๆ ตอนซูมเข้า
 *   - เส้นประยาว 5 กิโลเมตร = แนวเล็งไกล ๆ ตอนซูมออก
 */
export function RoverMarker({ telemetry, currentOffset, showHeading = true }) {
  const { lat, lng, heading } = telemetry;

  const lines = React.useMemo(() => {
    if (!lat || !lng || heading === undefined || heading === null) return null;
    const origin = turf.point([lng, lat]);
    const project = (km) => {
      const p = turf.destination(origin, km, heading, { units: 'kilometers' });
      return [p.geometry.coordinates[1], p.geometry.coordinates[0]];
    };
    return { here: [lat, lng], nose: project(0.015), far: project(5.0) };
  }, [lat, lng, heading]);

  return (
    <>
      {showHeading && lines && (
        <>
          <Polyline
            positions={applyOffset([lines.here, lines.far], currentOffset)}
            color="#ef4444"
            weight={2}
            dashArray="6, 8"
            opacity={0.55}
            interactive={false}
          />
          <Polyline
            positions={applyOffset([lines.here, lines.nose], currentOffset)}
            color="#ef4444"
            weight={5}
            opacity={0.95}
            interactive={false}
          />
        </>
      )}
      <Marker
        position={applyOffset([lat, lng], currentOffset)}
        icon={getRoverIcon(heading)}
        interactive={false}
      >
        <Popup>
          <div>
            <strong>DR-01 Rover</strong>
            <br />
            Lat: {Number(lat || 0).toFixed(7)}
            <br />
            Lng: {Number(lng || 0).toFixed(7)}
            <br />
            ทิศหน้ารถ: {Math.round(heading || 0)}°
          </div>
        </Popup>
      </Marker>
    </>
  );
}

/**
 * เส้นทางภารกิจ + หมุด
 *
 * ทำไมต้องห่อ React.memo
 * ---------------------
 * หน้าวางแผน re-render ทุกครั้งที่ telemetry เด้ง (5 ครั้ง/วินาที) ถ้าเลเยอร์นี้
 * re-render ตามด้วย Leaflet จะสร้าง DOM ของหมุดใหม่หมดทุกรอบ ซึ่งกับภารกิจ
 * ระดับพันจุดคือค้างไปเลย  ตัวเทียบข้างล่างดูเฉพาะ "ข้อมูล" ไม่ดู callback
 * เพราะ callback ถูกสร้างใหม่ทุก render อยู่แล้วแต่พฤติกรรมเหมือนเดิม
 * (วิธีเดียวกับ ShapeEditor)
 */
function MissionPathInner({
  waypoints,
  currentOffset,
  color = '#00d65f',
  draggable = false,
  onDrag,
  onDelete,
  showArrows = true,
  markerLimit = MAX_PATH_MARKERS,
  /**
   * จุดแรกของชุดนี้ เป็นจุดที่เท่าไรของเส้นทางเต็ม
   *
   * ใช้ตอนวาดเฉพาะช่วงกลาง (เส้นทางในแปลง) โดยตัดขาไป-กลับจุดจอดออก
   * เลขที่ส่งกลับไปตอนลาก/ลบ ต้องเป็นเลขของเส้นทางเต็ม ไม่ใช่ของชุดที่ตัดมา
   */
  indexOffset = 0,
}) {
  if (!waypoints || waypoints.length === 0) return null;

  const tooMany = waypoints.length > markerLimit;

  /**
   * สร้างเฉพาะหมุดที่จะวาดจริง
   *
   * เดิมวน waypoints ทั้งชุดแล้ว return null ทิ้งเกือบหมด ซึ่งกับภารกิจพันจุด
   * คือวนเปล่าพันรอบต่อการ re-render หนึ่งครั้ง ทั้งที่ได้หมุดมาแค่สองตัว
   */
  const shown = tooMany
    ? [0, waypoints.length - 1]
    : waypoints.map((_, i) => i);

  /**
   * ลูกศรบอกทิศ — จำกัดไว้ราว 40 ตัวไม่ว่าเส้นทางจะยาวแค่ไหน
   *
   * คิดมุมเองแทน turf.bearing เพราะของเดิมสร้าง GeoJSON สามก้อนต่อลูกศรหนึ่งตัว
   * ทุกครั้งที่ re-render  ระยะระหว่างจุดสั้นมาก (ไม่กี่เมตร) สูตรระนาบแบนจึง
   * ให้ค่าเท่ากันในทางปฏิบัติ ขอแค่ชดเชยว่าองศาลองจิจูดสั้นกว่าละติจูดตาม cos(lat)
   */
  const arrows = [];
  if (showArrows && waypoints.length > 1) {
    const cosLat = Math.cos((waypoints[0][0] * Math.PI) / 180);
    const step = arrowStep(waypoints.length, MAX_ARROWS);
    for (let i = 0; i + 1 < waypoints.length; i += step) {
      const a = waypoints[i];
      const b = waypoints[i + 1];
      arrows.push({
        i,
        mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
        // atan2(ตะวันออก, เหนือ) = มุมจากทิศเหนือตามเข็ม ซึ่งคือ bearing พอดี
        deg: (Math.atan2((b[1] - a[1]) * cosLat, b[0] - a[0]) * 180) / Math.PI,
      });
    }
  }

  return (
    <>
      <Polyline positions={applyOffset(waypoints, currentOffset)} color={color} weight={3} />

      {shown.map((idx) => {
        const wp = waypoints[idx];
        const isStart = idx === 0;
        const isEnd = idx === waypoints.length - 1;
        const bg = isStart ? '#ffd100' : isEnd ? '#ff3333' : color;
        const label = isStart ? startLabel : isEnd ? endLabel : '';
        return (
          <Marker
            key={`wp-${idx}`}
            position={applyOffset(wp, currentOffset)}
            draggable={draggable}
            zIndexOffset={isStart || isEnd ? 1000 : 0}
            eventHandlers={
              draggable
                ? {
                  dragend: (e) => onDrag?.(idx + indexOffset, e),
                  contextmenu: () => onDelete?.(idx + indexOffset),
                }
                : undefined
            }
            icon={waypointIcon(bg, label)}
          >
            <Popup>
              Waypoint {idx + 1 + indexOffset}
              {draggable && (
                <>
                  <br />
                  <small>คลิกขวาเพื่อลบ</small>
                </>
              )}
            </Popup>
          </Marker>
        );
      })}

      {arrows.map((a) => (
        <Marker
          key={`arrow-${a.i}`}
          position={applyOffset(a.mid, currentOffset)}
          icon={arrowIcon(a.deg)}
          interactive={false}
        />
      ))}
    </>
  );
}

export const MissionPath = React.memo(
  MissionPathInner,
  (prev, next) => prev.waypoints === next.waypoints
    && prev.currentOffset === next.currentOffset
    && prev.color === next.color
    && prev.draggable === next.draggable
    && prev.showArrows === next.showArrows
    && prev.markerLimit === next.markerLimit
    && prev.indexOffset === next.indexOffset
);

/**
 * หมุดสีฟ้าของจุดที่จะถูกส่งขึ้นรถจริง
 *
 * มีไว้ให้เห็นว่าโหมด Mission Planner ลดจุดไปเท่าไร จึงโชว์เฉพาะตอนที่จำนวน
 * ไม่เท่ากับเส้นทางบนแผนที่
 *
 * ของเดิมวาดหมุดทุกจุดแบบไม่จำกัด — ภารกิจ 1407 จุดได้หมุด 1407 ตัว ซึ่งเป็น
 * DOM element ตัวละอัน พอ re-render ทีก็สร้างใหม่หมด  จุดเยอะขนาดนั้นทับกัน
 * เป็นก้อนเดียวอยู่แล้ว มองไม่ออกว่าจุดไหนเป็นจุดไหน จึงโรยหมุดบาง ๆ แทน
 *
 * เคยวาดเส้นสีฟ้าบาง ๆ ทับไว้ด้วยเพื่อให้เห็นแนวตอนหมุดถูกโรย แต่เส้นนั้น
 * พาดทับทั้งเส้นทางรวมถึงช่วงงานในแปลง ทำให้เส้นทางในแปลงดูเป็นสีฟ้าไปด้วย
 * ทั้งที่สีฟ้าควรหมายถึง "ช่วงวิ่งเข้า-ออกจุดจอด" เท่านั้น จึงเอาออก
 * แนวเส้นมีเส้นเขียวกับเส้นฟ้าของแต่ละช่วงบอกอยู่แล้ว
 */
function UploadPointsInner({ points, rawCount, enabled, currentOffset }) {
  /**
   * วาดเฉพาะจุดที่อยู่ในจอ แล้วค่อยจำกัดจำนวน
   *
   * เดิมเลือก 150 จุดจากทั้งภารกิจตามลำดับเลข หมุดจึงไปกองที่โค้ง (ซึ่งจุดถี่)
   * แล้วหายไปกลางแถว  ซูมเข้าไปดูเท่าไรก็ไม่เห็นจุดจริงครบ ดูเหมือนจุดที่ส่งผิด
   *
   * ตอนนี้: ในจอมีไม่เกิน MAX_UPLOAD_DOTS จุด = เห็นทุกจุดที่ส่งขึ้นรถจริง
   * ถ้าเกิน (ซูมออกกว้าง) ค่อยเลือกให้ห่างกันเท่า ๆ กันตามระยะทาง
   */
  const map = useMap();
  const [view, setView] = useState(() => map.getBounds());
  useMapEvents({ moveend: () => setView(map.getBounds()) });

  if (!enabled || !points || points.length === 0 || points.length === rawCount) return null;

  const box = view.pad(0.15);
  const shown = [];
  for (let i = 0; i < points.length; i += 1) {
    const p = applyOffset(points[i], currentOffset);
    if (box.contains(p)) shown.push(i);
  }
  const dots = sampleAlongPath(points, shown, MAX_UPLOAD_DOTS);

  return (
    <>
      {dots.map((i) => (
        <Marker
          key={`upload-wp-${i}`}
          position={applyOffset(points[i], currentOffset)}
          icon={dotIcon('#38adff', 10, '#fff')}
          interactive={false}
        />
      ))}
    </>
  );
}

export const UploadPoints = React.memo(
  UploadPointsInner,
  (prev, next) => prev.points === next.points
    && prev.rawCount === next.rawCount
    && prev.enabled === next.enabled
    && prev.currentOffset === next.currentOffset
);