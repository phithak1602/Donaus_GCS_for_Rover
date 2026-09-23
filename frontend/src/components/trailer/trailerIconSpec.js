// ==========================================
// รูปและตัวเลขของไอคอนพ่วงท้าย (ตรรกะล้วน ไม่พึ่ง Leaflet จึงทดสอบได้ตรง ๆ)
// ==========================================
//
// ทำไมต้องมีไฟล์แยก
// -----------------
// components/map/icons.jsx เป็นของเดิมที่ทุกหน้าใช้ร่วมกัน  ไอคอนพ่วงใช้แค่
// หน้านี้หน้าเดียว จึงแยกออกมาเพื่อไม่ต้องแตะไฟล์เดิม
// รูปทรงจงใจล้อกับ roverSvg ของเดิม (ตัวถังมุมมน + ล้อยื่นข้าง) เพื่อให้ดูเป็น
// ชุดเดียวกัน ต่างกันแค่ไม่มีกระจกหน้า และมีคานลากยื่นออกไปข้างหน้า
//
// ★ กฎเหล็ก: จุดยึด (iconAnchor) ต้องอยู่ "กึ่งกลางไอคอน" เสมอ
// ---------------------------------------------------------
// เพราะการหมุนทำด้วย CSS transform: rotate() ซึ่งหมุนรอบ *จุดกึ่งกลาง* ของกล่อง
// ถ้าตั้งจุดยึดไว้ที่อื่น (เช่นที่หัวพ่วง) พอหมุนแล้วจุดยึดจะเคลื่อนออกไปเอง
//
//   เคยตั้งจุดยึดที่หัวพ่วง (17, 2) บนไอคอน 34×42 ซึ่งห่างจากกึ่งกลาง 19 px
//   พอรถหันไปทางตะวันออก (หมุน 90°) ระยะ 19 px ที่เคยชี้ขึ้นกลายเป็นชี้ออกข้าง
//   -> พ่วงไปโผล่ "ข้างรถ" แทนที่จะอยู่หลังรถ
//
// ตอนนี้จึงวาดให้ "เพลาพ่วง" อยู่ตรงกึ่งกลางไอคอนพอดี แล้ววางไอคอนที่พิกัด
// เพลาพ่วง จุดยึดกับจุดหมุนจึงเป็นจุดเดียวกัน หมุนไปทางไหนก็ไม่เคลื่อน
// (ไอคอนรถของเดิมก็ทำแบบนี้ — 40×40 จุดยึด [20,20] = กึ่งกลางพอดี)


export const TRAILER_ICON_SIZE = 44;

// viewBox 40×40 โดยให้ (20, 20) = เพลาพ่วง = กึ่งกลางไอคอน
// ทิศ "ขึ้น" ของรูป = ทิศหน้าของพ่วง (ตรงกับ roverSvg ของเดิม)
const trailerSvg = (fill, stroke, deck) => `
  <svg viewBox="0 0 40 40" style="width:100%;height:100%;">
    <line x1="20" y1="20" x2="20" y2="5" stroke="${stroke}" stroke-width="2.5" stroke-linecap="round"/>
    <rect x="2.5" y="15" width="6" height="10" rx="1.5" fill="${stroke}"/>
    <rect x="31.5" y="15" width="6" height="10" rx="1.5" fill="${stroke}"/>
    <rect x="7" y="7" width="26" height="20" rx="3.5" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>
    <rect x="11" y="11" width="18" height="12" rx="2" fill="${deck}" stroke="none"/>
    <circle cx="20" cy="4" r="2.4" fill="${stroke}"/>
  </svg>`;

/**
 * ค่าทั้งหมดของไอคอนพ่วง — ยังไม่ผูกกับ Leaflet
 *
 * ต้องวางไอคอนนี้ที่พิกัด **เพลาพ่วง** (sim.frameNow.axle) เท่านั้น
 * ไม่ใช่ที่จุดต่อพ่วง ไม่งั้นตำแหน่งจะเพี้ยน
 *
 * @param {number} heading  ทิศที่พ่วงหันไป (องศาเข็มทิศ 0 = เหนือ)
 * @param {boolean} over    มุมพับเกินขีดจำกัดหรือยัง (แดง = อันตราย)
 */
export function trailerIconSpec(heading, over = false) {
  const s = TRAILER_ICON_SIZE;
  return {
    className: 'trailer-marker-icon',
    html: `<div style="transform: rotate(${heading || 0}deg); width:${s}px; height:${s}px; display:flex; align-items:center; justify-content:center; filter: drop-shadow(0px 3px 5px rgba(0,0,0,0.55)); transition: transform 0.1s linear;">
      ${over ? trailerSvg('#fca5a5', '#b91c1c', '#7f1d1d') : trailerSvg('#bae6fd', '#0369a1', '#075985')}
    </div>`,
    iconSize: [s, s],
    iconAnchor: [s / 2, s / 2],   // ★ ต้องเป็นกึ่งกลางเสมอ (= จุดหมุนของ CSS transform)
  };
}

export default trailerIconSpec;
