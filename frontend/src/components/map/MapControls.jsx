// ==========================================
// คอมโพเนนต์เล็ก ๆ ที่ทำงานกับ instance ของแผนที่โดยตรง
// ==========================================
import React, { useEffect, useState } from 'react';
import { useMap, useMapEvents } from 'react-leaflet';

import {
  ZOOM_MIN, ZOOM_MAX, ZOOM_SNAP, ZOOM_STEPS,
  snapZoom, nextZoom, formatZoom, metersAcross, formatAcross,
} from '../../lib/mapZoom';
import { LocateFixed, Minus, Plus, X } from 'lucide-react';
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
/**
 * ปุ่มซูมแบบละเอียด
 *
 * ทำไมไม่ใช้ปุ่มซูมมาตรฐานของ Leaflet
 * ---------------------------------
 * ของมาตรฐานซูมทีละ 1 ระดับตายตัว ซึ่ง 1 ระดับ = กำลังขยายเพิ่มเท่าตัว
 * หน้างานที่ต้องเล็งจุดให้ตรง ระยะที่อยากได้มักอยู่ระหว่างสองระดับนั้นพอดี
 *
 * ตัวนี้ให้เลือก "ก้าวต่อหนึ่งคลิก" ได้เอง (0.1 / 0.25 / 0.5 / 1 ระดับ)
 * และมีแถบเลื่อนให้กระโดดไประดับที่ต้องการตรง ๆ พร้อมบอกว่าระดับนั้น
 * เห็นพื้นที่กว้างจริงกี่เมตร ซึ่งเข้าใจง่ายกว่าเลขระดับ
 *
 * ใช้ได้ตอนกำลังวาดรูปด้วย เพราะตอนนั้นลูกกลิ้งถูกปิดไว้ (กันลากแล้วได้จุดเต็มไปหมด)
 * แต่ปุ่มพวกนี้ยังกดได้ จึงซูมเข้าไปวางจุดให้แม่นขึ้นได้โดยไม่ต้องยกเลิกที่วาดค้างไว้
 */
/** จำไว้ว่าผู้ใช้กางหรือเก็บกล่องซูมไว้ — ครั้งต่อไปจะได้เหมือนเดิม */
const ZOOM_OPEN_KEY = 'gcs.zoomCtrlOpen';
const loadOpen = () => {
  try { return localStorage.getItem(ZOOM_OPEN_KEY) === '1'; } catch (e) { return false; }
};
const saveOpen = (v) => {
  try { localStorage.setItem(ZOOM_OPEN_KEY, v ? '1' : '0'); } catch (e) { /* โหมดส่วนตัวเขียนไม่ได้ */ }
};

export function MapZoomControl() {
  const map = useMap();
  const [zoom, setZoom] = useState(() => map.getZoom());
  const [step, setStep] = useState(0.25);
  /**
   * ค่าเริ่มต้นคือ "เก็บ" ไม่ใช่ "กาง"
   *
   * กล่องนี้ไม่ใช่ของที่ต้องใช้ตลอดเวลา ส่วนใหญ่หมุนลูกกลิ้งก็พอแล้ว
   * (ซึ่งตอนนี้ละเอียดขึ้น 3 เท่าแล้วด้วย) จะกางมาใช้เฉพาะตอนต้องการระดับเป๊ะ ๆ
   * ปล่อยให้กางค้างไว้ก็มีแต่บังแผนที่เปล่า ๆ
   */
  const [open, setOpen] = useState(loadOpen);

  useMapEvents({
    zoom: () => setZoom(map.getZoom()),
    zoomend: () => setZoom(map.getZoom()),
  });

  const toggle = () => setOpen((v) => { saveOpen(!v); return !v; });
  const go = (dir) => map.setZoom(nextZoom(map.getZoom(), step, dir));
  const across = formatAcross(metersAcross(zoom, map.getSize().x, map.getCenter().lat));

  /**
   * ปุ่ม + − ที่เห็นตลอด (ตามดีไซน์หน้าสถานะรถ)
   * ใช้ก้าวเดียวกับกล่องละเอียด — CSS เป็นตัวเลือกว่าจะโชว์ในหน้าไหน
   */
  const quick = (
    <div className="zoom-quick glass" onClick={(e) => e.stopPropagation()}>
      <button type="button" aria-label="ซูมเข้า" title={`เข้าใกล้ ${step} ระดับ`} onClick={() => go(1)} disabled={zoom >= ZOOM_MAX}>
        <Plus size={18} className="sw-2" />
      </button>
      <span className="zoom-quick-sep" aria-hidden="true" />
      <button type="button" aria-label="ซูมออก" title={`ถอยออก ${step} ระดับ`} onClick={() => go(-1)} disabled={zoom <= ZOOM_MIN}>
        <Minus size={18} className="sw-2" />
      </button>
    </div>
  );

  if (!open) {
    return (
      <>
        {quick}
        <button
          type="button"
          className="zoom-pill"
          onClick={(e) => { e.stopPropagation(); toggle(); }}
          title="ตั้งระดับซูมแบบละเอียด"
        >
          <span>ซูม {formatZoom(zoom)}</span>
        </button>
      </>
    );
  }

  return (
    <>
    {quick}
    <div className="zoom-ctrl" onClick={(e) => e.stopPropagation()}>
      <div className="zoom-ctrl-head">
        <span className="zoom-ctrl-level">ซูม {formatZoom(zoom)}</span>
        {across && <span className="zoom-ctrl-across">~{across}</span>}
        <button type="button" className="zoom-ctrl-close" onClick={toggle} title="เก็บกล่อง" aria-label="เก็บกล่องซูม">
          <X size={14} className="sw-2" />
        </button>
      </div>

      <div className="zoom-ctrl-row">
        <button
          type="button" className="zoom-ctrl-btn" title={`ถอยออก ${step} ระดับ`} aria-label="ซูมออก"
          onClick={() => go(-1)} disabled={zoom <= ZOOM_MIN}
        >
          <Minus size={16} className="sw-2" />
        </button>
        <input
          type="range"
          className="zoom-ctrl-slider"
          min={ZOOM_MIN}
          max={ZOOM_MAX}
          step={ZOOM_SNAP}
          value={zoom}
          onChange={(e) => map.setZoom(snapZoom(Number(e.target.value)))}
          title="เลื่อนเพื่อเลือกระดับซูม"
        />
        <button
          type="button" className="zoom-ctrl-btn" title={`เข้าใกล้ ${step} ระดับ`} aria-label="ซูมเข้า"
          onClick={() => go(1)} disabled={zoom >= ZOOM_MAX}
        >
          <Plus size={16} className="sw-2" />
        </button>
      </div>

      <div className="zoom-ctrl-steps">
        <span className="zoom-ctrl-label">ก้าว</span>
        {ZOOM_STEPS.map((v) => (
          <button
            key={v}
            type="button"
            className={`zoom-ctrl-step ${step === v ? 'is-on' : ''}`}
            onClick={() => setStep(v)}
            title={`กดปุ่ม + − ทีละ ${v} ระดับ`}
          >
            {v}
          </button>
        ))}
      </div>
    </div>
    </>
  );
}

export function CenterMapButton({ lat, lng }) {
  const map = useMap();
  const targetLat = lat && lat !== 0 ? lat : DEFAULT_CENTER[0];
  const targetLng = lng && lng !== 0 ? lng : DEFAULT_CENTER[1];

  return (
    <div className="locate-btn-wrapper">
      <button
        type="button"
        className="locate-btn"
        onClick={(e) => {
          e.stopPropagation();
          map.flyTo([targetLat, targetLng], 18, { animate: true, duration: 1.5 });
        }}
        title="ไปยังตำแหน่งรถ"
        aria-label="ไปที่ตำแหน่งรถ"
      >
        <LocateFixed className="locate-icon" size={22} />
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

/**
 * บินไปยังพิกัดที่ผู้ใช้พิมพ์ หรือจุดที่ระบบชี้ให้ดู
 *
 * ตั้งระดับซูมได้ เพราะการไปดู "หัวมุมที่เกินองศา" ต้องซูมใกล้กว่าการค้นหาที่ตั้ง
 * ไม่งั้นเห็นแค่เส้นเขียวเส้นเดียว แยกไม่ออกว่ามุมอยู่ตรงไหน
 */
export function MapWarper({ target, setTarget, zoom = 18 }) {
  const map = useMap();
  useEffect(() => {
    if (target) {
      map.flyTo([target.lat, target.lng], zoom, { duration: 1.5 });
      setTarget(null);
    }
  }, [target, map, setTarget, zoom]);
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
