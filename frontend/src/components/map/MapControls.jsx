// ==========================================
// คอมโพเนนต์เล็ก ๆ ที่ทำงานกับ instance ของแผนที่โดยตรง
// ==========================================
import React, { useEffect } from 'react';
import { useMap, useMapEvents } from 'react-leaflet';
import { LocateFixed } from 'lucide-react';
import L, { warpIcon } from './icons';
import { applyOffset, removeOffset } from '../../lib/geo';
import { DEFAULT_CENTER } from '../../config';

/** เปิด/ปิดการโต้ตอบของแผนที่ตามเครื่องมือที่เลือก + ส่งต่อ event คลิก/เลื่อนเมาส์ */
export function MapEvents({ toolMode, isMapLocked, onMapMove, onMapClick, currentOffset }) {
  const map = useMap();

  useEffect(() => {
    const handles = [
      map.dragging, map.touchZoom, map.doubleClickZoom,
      map.scrollWheelZoom, map.boxZoom, map.keyboard, map.tap,
    ].filter(Boolean);
    /**
     * ล็อกแผนที่เฉพาะตอนใช้เครื่องมือวาดเท่านั้น
     *
     * เดิมล็อกทุกโหมดที่ไม่ใช่ 'pan' ผลคือโหมดแก้ไขกับโหมดปรับแผนที่
     * เลื่อน/ซูมแผนที่ไม่ได้เลย ทั้งที่สองโหมดนั้นต้องเลื่อนไปดูจุดอื่นตลอด
     * (แถบเครื่องมือส่งค่า lock=false มาให้แล้ว แต่เงื่อนไขนี้ไม่สนใจ)
     *
     * เครื่องมือวาดยังต้องล็อกอยู่ ไม่งั้นลากแผนที่ทีเดียวได้จุดเต็มไปหมด
     */
    const DRAW_TOOLS = ['line', 'polygon', 'obstacle'];
    const enable = !isMapLocked && !DRAW_TOOLS.includes(toolMode);
    handles.forEach((h) => (enable ? h.enable() : h.disable()));
  }, [toolMode, isMapLocked, map]);

  useEffect(() => {
    const onMove = (e) => {
      if (toolMode !== 'pan') onMapMove(removeOffset(e.latlng, currentOffset));
    };
    const onClick = (e) => {
      if (toolMode !== 'pan') onMapClick(removeOffset(e.latlng, currentOffset));
    };
    map.on('mousemove', onMove);
    map.on('click', onClick);
    return () => {
      map.off('mousemove', onMove);
      map.off('click', onClick);
    };
  }, [map, toolMode, currentOffset, onMapMove, onMapClick]);

  return null;
}

/** บังคับให้แผนที่คำนวณขนาดใหม่เมื่อ container เปลี่ยนขนาด */
export function MapInvalidator() {
  const map = useMap();
  useEffect(() => {
    const t1 = setTimeout(() => map.invalidateSize(), 100);
    const t2 = setTimeout(() => map.invalidateSize(), 500);

    const observer = new ResizeObserver(() => map.invalidateSize());
    const container = map.getContainer();
    if (container) observer.observe(container);

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      observer.disconnect();
    };
  }, [map]);
  return null;
}

/** ปุ่มลอยสำหรับบินไปที่ตำแหน่งรถ */
export function CenterMapButton({ lat, lng }) {
  const map = useMap();
  const targetLat = lat && lat !== 0 ? lat : DEFAULT_CENTER[0];
  const targetLng = lng && lng !== 0 ? lng : DEFAULT_CENTER[1];

  return (
    <div className="locate-btn-wrapper">
      <button
        className="donaus-btn primary locate-btn"
        onClick={(e) => {
          e.stopPropagation();
          map.flyTo([targetLat, targetLng], 18, { animate: true, duration: 1.5 });
        }}
        title="ไปยังตำแหน่งรถ"
      >
        <LocateFixed className="locate-icon" size={24} />
      </button>
    </div>
  );
}

/**
 * พิกัดใต้เมาส์ — เขียนลง DOM ตรง ๆ ไม่ผ่าน state
 *
 * ทำไมไม่ใช้ setState
 * ------------------
 * mousemove ยิงถี่มาก (นับร้อยครั้งต่อวินาทีตอนลากแผนที่) ถ้าเก็บเป็น state
 * ของหน้าวางแผน ทั้งหน้าจะ re-render ตามทุกครั้ง รวมถึงหมุดบนแผนที่ทุกตัว
 *      ภารกิจ 1407 จุด = สร้าง DOM ของหมุดใหม่นับพันครั้งต่อวินาที
 * อาการที่เจอคือ "ลากแผนที่แล้วค้างไปเลย" ซึ่งยิ่งจุดเยอะยิ่งหนัก
 *
 * ตัวเลขพิกัดเป็นข้อความอ่านอย่างเดียว ไม่มีอะไรอื่นในหน้าขึ้นกับมัน
 * จึงเขียนลง textContent ของ span ตรง ๆ ได้ เร็วกว่ากันคนละโลกและไม่กระทบใคร
 */
export function MapMouseTracker({ targetRef, setCursorPos = null }) {
  useMapEvents({
    mousemove(e) {
      const { lat, lng } = e.latlng;
      if (targetRef?.current) {
        targetRef.current.textContent = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
      }
      // ยังรองรับแบบเดิมไว้ เผื่อมีที่อื่นอยากได้ค่าเป็น state จริง ๆ
      setCursorPos?.({ lat, lng });
    },
  });
  return null;
}

/** บินไปยังพิกัดที่ผู้ใช้พิมพ์ */
export function MapWarper({ target, setTarget }) {
  const map = useMap();
  useEffect(() => {
    if (target) {
      map.flyTo([target.lat, target.lng], 18, { duration: 1.5 });
      setTarget(null);
    }
  }, [target, map, setTarget]);
  return null;
}

/**
 * หมุดสำหรับปรับชดเชยตำแหน่งแผนที่ (Warp)
 * ใช้ Leaflet API ตรง ๆ เพื่อไม่ให้การ re-render ของ React ไปขัดจังหวะการลาก
 */
export function WarpMarker({ initialPos, currentOffset, onOffsetChange }) {
  const map = useMap();

  useEffect(() => {
    const marker = L.marker(applyOffset(initialPos, currentOffset), {
      draggable: true,
      autoPan: false,
      zIndexOffset: 9999,
      icon: warpIcon(),
    });
    marker.addTo(map);
    marker.on('dragend', (e) => {
      const latlng = e.target.getLatLng();
      onOffsetChange({ dLat: latlng.lat - initialPos[0], dLng: latlng.lng - initialPos[1] });
    });
    return () => marker.remove();
    // ตั้งใจให้ทำงานแค่ตอน mount/unmount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map]);

  return null;
}
