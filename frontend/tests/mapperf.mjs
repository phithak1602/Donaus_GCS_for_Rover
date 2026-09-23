// ทดสอบว่าแผนที่ไม่วาดหมุดเกินเพดาน (mapSampling.js + เลเยอร์ที่เกี่ยวข้อง)
//
// อาการที่หน้างานเจอ
// ----------------
// วาดแปลงใหญ่ จุดเยอะ แล้วหน้าเว็บค้าง ลากแผนที่ไม่ไหว
//
// สาเหตุที่วัดได้
//   1. เลเยอร์ "จุดที่จะส่งให้รถ" วาดหมุดทุกจุดแบบไม่จำกัด
//      ภารกิจจริงของผู้ใช้ 1407 จุด = หมุด 1407 ตัว (DOM element ตัวละอัน)
//   2. ไอคอนถูกสร้างใหม่ทุกครั้งที่ re-render  react-leaflet เทียบ prop icon
//      ด้วย identity จึงสั่ง setIcon ทุกตัว = Leaflet สร้าง DOM ใหม่ทั้งหมด
//   3. พิกัดใต้เมาส์เก็บเป็น state ทำให้ทั้งหน้า re-render ทุก mousemove
//      (นับร้อยครั้งต่อวินาทีตอนลากแผนที่)
//
// ชุดนี้คุมข้อ 1 ด้วยตัวเลขจริง และคุมข้อ 2-3 ด้วยการตรวจโครงโค้ด
import fs from 'node:fs';
import path from 'node:path';

import {
  MAX_ARROWS, MAX_PATH_MARKERS, MAX_UPLOAD_DOTS, arrowStep, sampleAlongPath, sampleIndexes,
} from '../src/lib/mapSampling.js';
import { allFields } from './fields.mjs';
import { simplifyPath, buildKeepOut } from '../src/lib/simplify.js';
import { MP_DEFAULTS } from '../src/config.js';

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  ผ่าน  ${name}`); }
  else { fail += 1; console.log(`  ล้มเหลว  ${name}${extra ? ` ${extra}` : ''}`); }
};
const head = (t) => { console.log(''); console.log(`--- ${t} ---`); };
const read = (p) => fs.readFileSync(path.join('src', p), 'utf8');
/**
 * ตัดคอมเมนต์ทิ้งก่อนตรวจ
 *
 * ไม่งั้นคอมเมนต์ที่อธิบายว่า "เลิกใช้ turf.bearing แล้ว" จะถูกนับว่ายังใช้อยู่
 */
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*/g, '');

console.log('==========================================================');
console.log('ทดสอบภาระของแผนที่เมื่อจุดเยอะ');
console.log('==========================================================');

// ---------------------------------------------------------------------------
head('1. ตัวเลือกดัชนีต้องไม่เกินเพดาน และต้องเก็บจุดสุดท้ายไว้');

[0, 1, 5, 149, 150, 151, 1407, 1945, 4369, 30000].forEach((n) => {
  const idx = sampleIndexes(n, MAX_UPLOAD_DOTS);
  const capped = idx.length <= MAX_UPLOAD_DOTS + 1;      // +1 เผื่อจุดสุดท้ายที่เติมเข้ามา
  const sorted = idx.every((v, i) => i === 0 || v > idx[i - 1]);
  const inRange = idx.every((v) => v >= 0 && v < n);
  const hasLast = n === 0 || idx[idx.length - 1] === n - 1;
  ok(`${n} จุด -> วาด ${idx.length} หมุด`, capped && sorted && inRange && hasLast,
    `${idx.length} ตัว`);
});

ok('จุดน้อยกว่าเพดานต้องวาดครบทุกจุด',
  sampleIndexes(20, MAX_UPLOAD_DOTS).length === 20);
ok('ค่าเพี้ยนไม่ทำให้พัง',
  sampleIndexes(NaN, 10).length === 0 && sampleIndexes(10, 0).length === 0
  && sampleIndexes(-5, 10).length === 0);

/** กระจายทั่วเส้นทาง ไม่ใช่กระจุกอยู่ต้นทาง */
{
  const idx = sampleIndexes(1407, MAX_UPLOAD_DOTS);
  const firstHalf = idx.filter((v) => v < 1407 / 2).length;
  ok('หมุดกระจายทั่วเส้นทาง ไม่กระจุกครึ่งเดียว',
    Math.abs(firstHalf - idx.length / 2) <= 2, `ครึ่งแรก ${firstHalf} จาก ${idx.length}`);
}

// ---------------------------------------------------------------------------
head('2. ลูกศรบอกทิศต้องไม่ล้น');

[100, 1407, 1945, 4369].forEach((n) => {
  const step = arrowStep(n, MAX_ARROWS);
  const count = Math.ceil((n - 1) / step);
  ok(`${n} จุด -> ลูกศร ${count} ตัว`, count <= MAX_ARROWS + 1, `${count} ตัว`);
});

// ---------------------------------------------------------------------------
head('3. แปลงจริงของผู้ใช้ — นับ element ที่จะวาดจริง');

/**
 * ตัวเลขที่สำคัญคือ "จำนวน DOM element ที่ Leaflet ต้องดูแล"
 * ของเดิมโตตามจำนวนจุด ของใหม่ต้องคงที่ไม่ว่าแปลงจะใหญ่แค่ไหน
 */
let worstAfter = 0;
allFields().forEach(({ name, data }) => {
  const wp = data.generatedWaypoints || [];
  if (wp.length < 100) return;
  const keepOut = buildKeepOut(data.obstacles || [], MP_DEFAULTS.obstacleClearance);
  const up = simplifyPath(wp, {
    tolerance: MP_DEFAULTS.simplifyTolerance,
    minLegLength: MP_DEFAULTS.minLegLength,
    keepOut,
    roundCorners: false,
    maxTurnDeg: 0,
    minWaypointGap: MP_DEFAULTS.fallbackWpRadius,
    curveKeepDeg: 0,
  }).points;

  // ก่อนแก้: หมุดเส้นทางทุกจุด + ลูกศร + หมุดจุดที่จะส่งทุกจุด
  const before = (wp.length > MAX_PATH_MARKERS ? 2 : wp.length)
    + Math.ceil((wp.length - 1) / arrowStep(wp.length, MAX_ARROWS))
    + (up.length !== wp.length ? up.length : 0);
  // หลังแก้: หมุดจุดที่จะส่งถูกจำกัดเพดาน
  const after = (wp.length > MAX_PATH_MARKERS ? 2 : wp.length)
    + Math.ceil((wp.length - 1) / arrowStep(wp.length, MAX_ARROWS))
    + (up.length !== wp.length
      ? sampleAlongPath(up, up.map((_, i) => i), MAX_UPLOAD_DOTS).length : 0);
  worstAfter = Math.max(worstAfter, after);
  console.log(`     ${name.slice(0, 28).padEnd(30)} จุด ${String(wp.length).padStart(5)}`
    + ` · หมุดเดิม ${String(before).padStart(5)} -> ตอนนี้ ${String(after).padStart(4)}`);
  ok(`${name.slice(0, 22)} — หมุดไม่เกิน 300 ตัว`, after <= 300, `${after} ตัว`);
});
ok('แปลงที่หนักที่สุดก็ยังไม่เกิน 300 หมุด', worstAfter <= 300, `${worstAfter} ตัว`);

// ---------------------------------------------------------------------------
head('3b. หมุดจุดที่ส่งขึ้นรถต้องกระจายตามระยะทาง ไม่กองที่โค้ง');
/**
 * อาการที่ผู้ใช้เห็น: "จุดบนแผนที่ดูแปลก ๆ"
 * เลือกตามลำดับเลข หมุดไปกองที่โค้ง (จุดถี่) แล้วหายกลางแถว
 * วัดด้วย "ช่องว่างที่ยาวที่สุดระหว่างหมุดสองตัวติดกัน" เทียบกับค่าเฉลี่ย
 */
{
  const fld = allFields().find((f) => f.name === 'a.json');
  const wp = fld.data.generatedWaypoints || [];
  const up = simplifyPath(wp, {
    tolerance: MP_DEFAULTS.simplifyTolerance, minLegLength: MP_DEFAULTS.minLegLength,
    keepOut: buildKeepOut(fld.data.obstacles || [], MP_DEFAULTS.obstacleClearance),
    maxTurnDeg: 60, curveKeepDeg: 12, minWaypointGap: 0.3,
  }).points;
  const k = Math.cos((up[0][0] * Math.PI) / 180);
  const along = (idx) => {
    const gaps = [];
    for (let j = 1; j < idx.length; j += 1) {
      let d = 0;
      for (let i = idx[j - 1] + 1; i <= idx[j]; i += 1) {
        d += Math.hypot(up[i][0] - up[i - 1][0], (up[i][1] - up[i - 1][1]) * k) * 111320;
      }
      gaps.push(d);
    }
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    return Math.max(...gaps) / mean;
  };
  const all = up.map((_, i) => i);
  const byIndex = sampleIndexes(up.length, 60);
  const byDist = sampleAlongPath(up, all, 60);
  const rIdx = along(byIndex);
  const rDist = along(byDist);
  console.log(`     ${up.length} จุด -> 60 หมุด · ช่องว่างยาวสุด/เฉลี่ย: ตามเลข ${rIdx.toFixed(1)} เท่า · ตามระยะ ${rDist.toFixed(1)} เท่า`);
  ok('เลือกตามระยะ กระจายสม่ำเสมอกว่าเลือกตามเลขชัดเจน', rDist < rIdx * 0.6, `${rIdx.toFixed(1)} -> ${rDist.toFixed(1)}`);
  ok('ไม่เกินเพดาน และเก็บหัว-ท้ายไว้', byDist.length <= 61 && byDist[0] === 0
    && byDist[byDist.length - 1] === up.length - 1);
  ok('จุดน้อยกว่าเพดาน = วาดครบทุกจุด', sampleAlongPath(up, all.slice(0, 40), 60).length === 40);
  ok('ค่าเพี้ยนไม่พัง', sampleAlongPath(up, [], 10).length === 0 && sampleAlongPath(null, all, 10).length === 0);
}

// ---------------------------------------------------------------------------
head('4. โครงโค้ดที่กันไม่ให้ปัญหากลับมา');

{
  const icons = read('components/map/icons.jsx');
  /**
   * react-leaflet เทียบ prop icon ด้วย identity ถ้าคืน object ใหม่ทุกครั้ง
   * มันจะสั่ง setIcon ซึ่ง Leaflet สร้าง DOM ของหมุดใหม่ทั้งตัว
   */
  ok('ไอคอนถูกแคชไว้ ไม่สร้างใหม่ทุกครั้ง', /const iconCache = new Map\(\)/.test(icons));
  ['dotIcon', 'squareIcon', 'waypointIcon', 'arrowIcon', 'getRoverIcon'].forEach((fn) => {
    const body = (icons.match(new RegExp(`${fn} = [\\s\\S]{0,200}`)) || [''])[0];
    ok(`${fn} ใช้แคช`, /cached\(/.test(body), body.slice(0, 60));
  });

  /**
   * คีย์แคชต้องแยกไอคอนที่หน้าตาต่างกันออกจากกันได้จริง
   *
   * เคยเขียนคีย์ของ waypointIcon เป็น label.length ซึ่งบังเอิญใช้ได้เพราะ
   * START กับ END ยาวไม่เท่ากัน  ถ้ามีคนไปแก้ข้อความจนยาวเท่ากันเมื่อไร
   * หมุดจบจะไปหยิบไอคอนของหมุดเริ่มมาใช้แบบเงียบ ๆ
   */
  ok('คีย์แคชไม่ได้ใช้แค่ความยาวข้อความ', !/\$\{label\.length\}/.test(icons));
  ok('stationIcon ก็ใช้แคชเหมือนกัน', /cached\('station'/.test(icons));

  const layers = read('components/map/layers.jsx');
  const planner = read('pages/PlannerPage.jsx');
  ok('MissionPath ห่อ React.memo', /MissionPath = React\.memo/.test(layers));
  ok('UploadPoints ห่อ React.memo', /UploadPoints = React\.memo/.test(layers));
  ok('เลเยอร์จุดที่จะส่งมีเพดาน', /sampleAlongPath\(points, shown, MAX_UPLOAD_DOTS\)/.test(layers));
  ok('วาดเฉพาะจุดที่อยู่ในจอ (ซูมเข้าแล้วเห็นทุกจุดจริง)', /box\.contains\(/.test(layers) && /moveend/.test(layers));
  ok('ไม่เรียก turf ต่อลูกศรหนึ่งตัวแล้ว', !/turf\.bearing/.test(code(layers)));

  /**
   * สีต้องแบ่งกันชัด — เขียว = งานในแปลง · ฟ้า = ไป-กลับจุดจอด
   *
   * เคยวาดเส้นสีฟ้าบาง ๆ ของ "จุดที่จะส่งให้รถ" ทับทั้งเส้นทาง ทำให้ช่วงงาน
   * ในแปลงดูเป็นสีฟ้าไปด้วย  และเส้นเขียวก็เคยวาดทับช่วงไป-กลับ ทำให้ช่วงนั้น
   * เป็นเขียวคาดฟ้า แยกด้วยตาไม่ออกว่าตรงไหนคืองานจริง
   */
  ok('เลเยอร์จุดที่จะส่งไม่วาดเส้นทับทั้งเส้นทางแล้ว',
    !/<Polyline[\s\S]{0,200}#38adff/.test(code(layers)));
  ok('เส้นเขียววาดเฉพาะช่วงงานในแปลง', /waypoints=\{missionOnly\}/.test(planner));
  ok('ส่งเลขจุดตั้งต้นให้เส้นเขียวด้วย (ลาก/ลบจะได้ไม่เพี้ยน)',
    /indexOffset=\{/.test(planner) && /indexOffset/.test(code(layers)));

  const legEditor = read('components/map/StationLegEditor.jsx');
  ok('ขาไป-กลับใช้สีฟ้า', /LEG_COLOR = '#38adff'/.test(legEditor));

  const controls = read('components/map/MapControls.jsx');
  /**
   * mousemove ยิงนับร้อยครั้งต่อวินาทีตอนลากแผนที่
   * ถ้าเก็บเป็น state ของหน้าวางแผน ทั้งหน้าจะ re-render ตามทุกครั้ง
   */
  ok('ตัวจับเมาส์เขียนลง DOM ผ่าน ref', /targetRef/.test(controls));
  ok('หน้าวางแผนไม่เก็บพิกัดเมาส์เป็น state',
    !/const \[cursorPos, setCursorPos\] = useState/.test(planner));
  ok('หน้าวางแผนส่ง ref ให้ตัวจับเมาส์', /<MapMouseTracker targetRef=/.test(planner));
}

console.log('');
console.log('==========================================================');
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
console.log('==========================================================');
process.exit(fail > 0 ? 1 : 0);
