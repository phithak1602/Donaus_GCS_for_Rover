// ==========================================
// ฟังก์ชันช่วยด้านพิกัด / เรขาคณิต
// ทุกจุดในระบบใช้รูปแบบ [lat, lng] (เหมือน Leaflet)
// turf ใช้ [lng, lat] จึงต้องสลับทุกครั้งที่เรียกใช้
// ==========================================

export const toTurf = (pt) => [pt[1], pt[0]];
export const fromTurf = (c) => [c[1], c[0]];

const EARTH_R = 6378137.0;
const D2R = Math.PI / 180;

/** ระยะทางแบบ haversine หน่วยเมตร ระหว่างจุด [lat,lng] สองจุด */
export function distanceM(a, b) {
  const dLat = (b[0] - a[0]) * D2R;
  const dLng = (b[1] - a[1]) * D2R;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a[0] * D2R) * Math.cos(b[0] * D2R) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

/** ความยาวรวมของเส้นทาง (เมตร) */
export function pathLengthM(points) {
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) total += distanceM(points[i], points[i + 1]);
  return total;
}

/** ทิศทาง (bearing) จาก a ไป b หน่วยองศา 0..360 */
export function bearingDeg(a, b) {
  const lat1 = a[0] * D2R;
  const lat2 = b[0] * D2R;
  const dLng = (b[1] - a[1]) * D2R;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (Math.atan2(y, x) / D2R + 360) % 360;
}

/** ผลต่างมุมแบบสั้นสุด -180..180 */
export function angleDiff(a, b) {
  let d = ((b - a + 540) % 360) - 180;
  return d;
}

// ---- ระนาบท้องถิ่น (local ENU) สำหรับคำนวณเรขาคณิตแบบเมตร ----
// ใช้ equirectangular projection รอบจุดอ้างอิง แม่นยำพอในระยะไม่กี่กิโลเมตร

export function makeLocalFrame(origin) {
  const lat0 = origin[0] * D2R;
  const mPerDegLat = 111132.92 - 559.82 * Math.cos(2 * lat0) + 1.175 * Math.cos(4 * lat0);
  const mPerDegLng = 111412.84 * Math.cos(lat0) - 93.5 * Math.cos(3 * lat0);
  return {
    toXY: (pt) => [(pt[1] - origin[1]) * mPerDegLng, (pt[0] - origin[0]) * mPerDegLat],
    toLatLng: (xy) => [origin[0] + xy[1] / mPerDegLat, origin[1] + xy[0] / mPerDegLng],
  };
}

/** ระยะจากจุด p ถึงส่วนของเส้นตรง ab (ทุกค่าเป็น XY เมตร) */
export function pointToSegmentDist(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

// ---- offset ของแผนที่ (ฟีเจอร์ Warp) ----

export const applyOffset = (pt, offset) => {
  if (!pt || !offset || (offset.dLat === 0 && offset.dLng === 0)) return pt;
  if (Array.isArray(pt)) {
    if (typeof pt[0] === 'number') return [pt[0] + offset.dLat, pt[1] + offset.dLng];
    return pt.map((p) => applyOffset(p, offset));
  }
  if (pt.lat !== undefined) return { lat: pt.lat + offset.dLat, lng: pt.lng + offset.dLng };
  return pt;
};

export const removeOffset = (pt, offset) => {
  if (!pt || !offset || (offset.dLat === 0 && offset.dLng === 0)) return pt;
  if (Array.isArray(pt)) {
    if (typeof pt[0] === 'number') return [pt[0] - offset.dLat, pt[1] - offset.dLng];
    return pt.map((p) => removeOffset(p, offset));
  }
  if (pt.lat !== undefined) return { lat: pt.lat - offset.dLat, lng: pt.lng - offset.dLng };
  return pt;
};
