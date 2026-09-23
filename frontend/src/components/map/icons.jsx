// ==========================================
// ไอคอนทั้งหมดที่ใช้บนแผนที่ Leaflet
// ==========================================
import L from 'leaflet';

// แก้ path ของไอคอน marker มาตรฐานของ Leaflet
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png',
  iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png',
  shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
});

/**
 * แคชไอคอน — ห้ามสร้างใหม่ทุกครั้งที่ถูกเรียก
 *
 * react-leaflet เทียบ prop `icon` ด้วย identity ถ้าเป็นคนละ object มันจะเรียก
 * marker.setIcon() ซึ่ง Leaflet จะ "สร้าง DOM ของหมุดใหม่ทั้งตัว"
 *
 * เดิมทุกฟังก์ชันในไฟล์นี้คืน object ใหม่เสมอ ผลคือทุกครั้งที่หน้าวางแผน
 * re-render หมุดทุกตัวบนแผนที่จะถูกสร้าง DOM ใหม่หมด
 *      ภารกิจ 1407 จุด x re-render 5 ครั้ง/วินาที = สร้าง DOM 7000 ครั้ง/วินาที
 * และหน้านี้ re-render ทุกครั้งที่เมาส์ขยับด้วย จึงค้างสนิทตอนลากแผนที่
 *
 * ไอคอนเป็นของไม่มีสถานะ (สร้างจากพารามิเตอร์ล้วน ๆ) จึงใช้ตัวเดิมซ้ำได้เลย
 */
const iconCache = new Map();
const cached = (key, make) => {
  let icon = iconCache.get(key);
  if (!icon) {
    icon = make();
    iconCache.set(key, icon);
  }
  return icon;
};

const roverSvg = (fill, stroke, glass, light) => `
  <svg viewBox="0 0 24 24" fill="${fill}" stroke="${stroke}" stroke-width="1.5" style="width:100%;height:100%;">
    <rect x="3" y="4" width="4" height="6" rx="1" fill="${stroke}"/>
    <rect x="17" y="4" width="4" height="6" rx="1" fill="${stroke}"/>
    <rect x="3" y="14" width="4" height="6" rx="1" fill="${stroke}"/>
    <rect x="17" y="14" width="4" height="6" rx="1" fill="${stroke}"/>
    <rect x="6" y="2" width="12" height="20" rx="3" fill="${fill}" />
    <path d="M7 8h10l-1-3H8z" fill="${glass}" stroke="none" />
    <path d="M7 16h10l-1 3H8z" fill="${glass}" stroke="none" />
    <circle cx="8" cy="3" r="1" fill="${light}" stroke="none" />
    <circle cx="16" cy="3" r="1" fill="${light}" stroke="none" />
  </svg>`;

/**
 * ไอคอนรถจริง หมุนตามทิศทาง (heading)
 *
 * ปัดองศาเป็นจำนวนเต็มก่อนแคช ไม่งั้นค่าทศนิยมจาก telemetry จะทำให้แคชโตไม่จบ
 * ตาเปล่าแยกความต่างต่ำกว่า 1 องศาไม่ออกอยู่แล้ว
 */
export const getRoverIcon = (heading) => cached(`rover:${Math.round(heading || 0)}`, () =>
  L.divIcon({
    className: 'rover-marker-icon',
    html: `<div style="transform: rotate(${heading || 0}deg); width:40px; height:40px; display:flex; align-items:center; justify-content:center; filter: drop-shadow(0px 4px 6px rgba(0,0,0,0.5)); transition: transform 0.2s ease;">
      ${roverSvg('#ffffff', '#1e293b', '#0f172a', '#fef08a')}
    </div>`,
    iconSize: [40, 40],
    iconAnchor: [20, 20],
    popupAnchor: [0, -20],
  }));

/** ไอคอนรถจำลอง (Simulation) */
export const getSimRoverIcon = (heading) => cached(`sim:${Math.round(heading || 0)}`, () =>
  L.divIcon({
    className: 'rover-marker-icon sim-rover',
    html: `<div style="transform: rotate(${heading || 0}deg); width:40px; height:40px; display:flex; align-items:center; justify-content:center; filter: drop-shadow(0px 4px 6px rgba(0,214,95,0.8)); opacity:0.9; transition: transform 0.1s linear;">
      ${roverSvg('#a7f3d0', '#047857', '#064e3b', '#10b981')}
      <div style="position:absolute; top:-20px; left:-5px; font-size:10px; font-weight:bold; color:#00d65f; background:#000; padding:2px 4px; border-radius:4px; white-space:nowrap;">SIM</div>
    </div>`,
    iconSize: [40, 40],
    iconAnchor: [20, 20],
    popupAnchor: [0, -20],
  }));

export const dotIcon = (color, size = 12, border = '#000') =>
  cached(`dot:${color}:${size}:${border}`, () => L.divIcon({
    className: 'custom-wp-icon',
    html: `<div style="background:${color};width:${size}px;height:${size}px;border-radius:50%;border:2px solid ${border};box-shadow:0 0 5px rgba(0,0,0,0.5);"></div>`,
  }));

export const squareIcon = (color) =>
  cached(`square:${color}`, () => L.divIcon({
    className: 'custom-wp-icon',
    html: `<div style="background:${color};width:16px;height:16px;border-radius:2px;border:2px solid #000;box-shadow:0 0 5px rgba(0,0,0,0.5);"></div>`,
  }));

/**
 * คีย์ต้องเป็นตัวป้ายเต็ม ๆ ไม่ใช่ความยาวของป้าย
 *
 * เคยเขียนเป็น label.length ซึ่งบังเอิญใช้ได้เพราะ START กับ END ยาวไม่เท่ากัน
 * (226 กับ 224) และสีพื้นก็ต่างกันอยู่แล้ว  แต่ถ้าวันหนึ่งมีคนไปแก้ข้อความ
 * จนยาวเท่ากัน หมุดจบจะไปหยิบไอคอนของหมุดเริ่มมาใช้แบบเงียบ ๆ
 * ป้ายมีอยู่ไม่กี่แบบ คีย์ยาวหน่อยไม่ได้แพงอะไร
 */
export const waypointIcon = (bgColor, label = '') =>
  cached(`wp:${bgColor}:${label}`, () => L.divIcon({
    className: 'custom-wp-icon',
    html: `<div style="position:relative;"><div style="background:${bgColor};width:12px;height:12px;border-radius:50%;border:2px solid #000;box-shadow:0 0 5px rgba(0,0,0,0.5); transform: translate(-2px,-2px);"></div>${label}</div>`,
  }));

/** ปัดทิศเป็นช่วงละ 5 องศา — ตาแยกไม่ออก แต่แคชเหลือแค่ 72 ตัวแทนที่จะไม่จำกัด */
export const arrowIcon = (bearing) => {
  const deg = Math.round(((bearing % 360) + 360) % 360 / 5) * 5;
  return cached(`arrow:${deg}`, () => L.divIcon({
    className: 'arrow-icon',
    html: `<div style="transform: rotate(${deg}deg); font-size:16px; color:#00d65f; text-shadow:0 0 2px black;">▲</div>`,
  }));
};

/**
 * จุดจอด (station)
 *
 * ต้องแยกออกจากหมุดเส้นทางให้ชัด เพราะมันไม่ใช่จุดของภารกิจ แต่เป็นที่ที่
 * รถออกตัวและกลับไปจอด  ใช้บ้านสีฟ้าพร้อมป้ายกำกับ จะได้ไม่สับสนกับ
 * หมุด START สีเหลืองที่อยู่ใกล้ ๆ กันบ่อย ๆ
 */
export const stationIcon = () =>
  cached('station', () => L.divIcon({
    className: 'custom-wp-icon',
    html: `<div style="position:relative;width:22px;height:22px;">
      <div style="background:#38adff;width:22px;height:22px;border-radius:50%;border:2px solid #fff;box-sizing:border-box;box-shadow:0 0 8px rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center;">
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="#04223a" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/></svg>
      </div>
      <div style="position:absolute; top:-24px; left:50%; transform:translateX(-50%); background:#38adff; color:#04223a; font-size:10px; font-weight:bold; padding:2px 6px; border-radius:4px; white-space:nowrap; box-shadow:0 2px 4px rgba(0,0,0,0.4);">จุดจอด</div>
    </div>`,
    // จุดยึดต้องอยู่กึ่งกลางวงกลม ไม่งั้นหมุดจะเยื้องจากพิกัดจริงไปครึ่งหนึ่งของกล่อง
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  }));

export const warpIcon = () =>
  L.divIcon({
    className: 'custom-wp-icon',
    html: `<div style="background:var(--accent-red);width:24px;height:24px;border-radius:50%;border:2px solid white;box-shadow:0 0 10px rgba(0,0,0,0.8);display:flex;align-items:center;justify-content:center;cursor:pointer;"><span style="color:white;font-size:14px;">🎯</span></div>`,
  });

export const startLabel =
  '<div style="position:absolute; top:-22px; left:-15px; background:#ffd100; color:#000; font-size:10px; font-weight:bold; padding:2px 6px; border-radius:4px; white-space:nowrap; box-shadow:0 2px 4px rgba(0,0,0,0.4);">START</div>';

export const endLabel =
  '<div style="position:absolute; top:-22px; left:-10px; background:#ff3333; color:#fff; font-size:10px; font-weight:bold; padding:2px 6px; border-radius:4px; white-space:nowrap; box-shadow:0 2px 4px rgba(0,0,0,0.4);">END</div>';

export default L;
