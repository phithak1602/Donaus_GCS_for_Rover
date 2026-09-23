// ==========================================
// ไอคอนพ่วงท้ายบนแผนที่ (ตัวห่อ Leaflet)
// ==========================================
//
// รูปและตัวเลขทั้งหมดอยู่ใน trailerIconSpec.js ซึ่งไม่พึ่ง Leaflet
// จึงเอาไปทดสอบด้วย node ตรง ๆ ได้ (Leaflet ต้องมี DOM จึง import ใน node ไม่ได้)
// ไฟล์นี้ทำหน้าที่เดียวคือแปลงสเปกเป็น L.divIcon

import L from 'leaflet';

import { trailerIconSpec } from './trailerIconSpec.js';

/** ไอคอนพ่วงท้าย — ต้องวางที่พิกัด "เพลาพ่วง" เท่านั้น */
export const getTrailerIcon = (heading, over = false) => L.divIcon(trailerIconSpec(heading, over));

export default getTrailerIcon;
