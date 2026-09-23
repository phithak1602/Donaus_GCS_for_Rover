// ประมาณเวลาทำงาน
//
// เดิมใช้ ระยะทาง / 1.5 m/s ตายตัว ซึ่งผิดสองชั้นสำหรับรถคันนี้
//   1. ความเร็วจริงที่วัดได้ในสนามคือ 1.8 กม./ชม. (0.5 m/s) ไม่ใช่ 1.5 m/s
//      และไม่ใช่ WP_SPEED = 0.6 m/s ในบอร์ดด้วย เพราะนั่นเป็นความเร็ว
//      "เป้าหมาย" ที่ตัวควบคุมพยายามไปให้ถึง แต่บนหญ้าจริงทำไม่ได้
//   2. ที่หัวแถวรถหยุดแล้วหมุนอยู่กับที่ ซึ่งกินเวลาแต่ไม่ได้เดินหน้าเลย
//      สูตรระยะ/ความเร็วจึงมองไม่เห็นเวลาส่วนนี้
import {
  estimateMissionTime, cruiseSpeed, driveSpeed, formatApprox, formatDuration,
  DEFAULT_PARAMS,
} from '../src/lib/missionTime.js';
import { MEASURED_SPEED_KMH } from '../src/config.js';

const V = MEASURED_SPEED_KMH / 3.6;      // ความเร็วที่ใช้คำนวณจริง

let pass = 0, fail = 0;
const check = (name, cond, detail = '') => {
  if (cond) pass++;
  else { fail++; console.log(`  x FAIL: ${name} ${detail}`); }
};
const near = (a, b, tol) => Math.abs(a - b) <= tol;

// ค่าจริงจาก v1_full.param ของผู้ใช้
const REAL = {
  WP_SPEED: 0.6, CRUISE_SPEED: 2, SPEED_MAX: 0,
  WP_PIVOT_ANGLE: 60, WP_PIVOT_RATE: 60, WP_PIVOT_DELAY: 0,
  ATC_ACCEL_MAX: 1, ATC_DECEL_MAX: 0,
};

const D_LAT = 1 / 110946;          // 1 เมตรในหน่วยองศาละติจูด
const D_LNG = 1 / 105000;          // ที่ละติจูด ~18.8
const BASE = [18.81, 98.95];
const at = (x, y) => [BASE[0] + y * D_LAT, BASE[1] + x * D_LNG];

console.log('='.repeat(74));
console.log('  ประมาณเวลาทำงาน');
console.log('='.repeat(74));

// --- 0. ความเร็วที่ใช้คำนวณ ---
console.log('\n[0] ใช้ความเร็วที่วัดได้จริง ไม่ใช่ค่าเป้าหมายในบอร์ด');
console.log(`     ที่ใช้คำนวณ ${MEASURED_SPEED_KMH} km/h = ${V.toFixed(3)} m/s`);
console.log(`     ค่าเป้าหมายในบอร์ด ${cruiseSpeed(REAL)} m/s = ${(cruiseSpeed(REAL) * 3.6).toFixed(1)} km/h (ไม่ได้ใช้)`);
check('ค่าที่ตั้งไว้คือ 1.8 km/h', MEASURED_SPEED_KMH === 1.8, `${MEASURED_SPEED_KMH}`);
check('แปลงเป็น m/s ได้ 0.5 พอดี', Math.abs(driveSpeed() - 0.5) < 1e-12, `${driveSpeed()}`);

// --- 1. ความเร็วเป้าหมายในบอร์ด (ใช้เทียบเท่านั้น ไม่เอามาคำนวณ) ---
console.log('[1] อ่านความเร็วเป้าหมายในบอร์ดตามกฎ ArduPilot (ใช้เทียบเท่านั้น)');
check('WP_SPEED > 0 ชนะ CRUISE_SPEED', cruiseSpeed(REAL) === 0.6, `${cruiseSpeed(REAL)}`);
check('WP_SPEED = 0 ให้ใช้ CRUISE_SPEED',
  cruiseSpeed({ WP_SPEED: 0, CRUISE_SPEED: 2 }) === 2);
check('SPEED_MAX จำกัดเพดานได้',
  cruiseSpeed({ WP_SPEED: 5, CRUISE_SPEED: 2, SPEED_MAX: 1.2 }) === 1.2);
check('SPEED_MAX = 0 คือไม่จำกัด',
  cruiseSpeed({ WP_SPEED: 5, CRUISE_SPEED: 2, SPEED_MAX: 0 }) === 5);
check('ไม่มีค่าอะไรเลยก็ยังไม่พัง', cruiseSpeed({}) > 0);
check('ค่าเริ่มต้นตรงกับ ArduPilot (CRUISE_SPEED 2)', cruiseSpeed(DEFAULT_PARAMS) === 2);

// --- 2. เส้นตรงล้วน เทียบสูตรมือ ---
console.log('[2] เส้นตรง 60 เมตร ไม่มีการเลี้ยว');
const straight = [at(0, 0), at(60, 0)];
const r2 = estimateMissionTime(straight, REAL);
// v=0.5, a=1 : เร่ง 0.5s (กินระยะ 0.125 ม.) + หน่วง 0.5s + ช่วงกลางที่ 0.5 m/s
//
// ต้องอ้างอิง r2.distance ไม่ใช่เลข 60 ที่ตั้งใจไว้ เพราะตัวแปลงองศาเป็นเมตร
// ในเทสต์เป็นค่าประมาณ ระยะจริงจึงคลาดไปเล็กน้อย (~60.2 ม.)
// ถ้าใช้ 60 ตายตัว เทสต์จะฟ้องผิดทั้งที่สูตรถูก
const dRamp = (V * V) / 2;
const expect2 = V + V + (r2.distance - 2 * dRamp) / V;
console.log(`     คำนวณได้ ${r2.seconds.toFixed(2)}s | คำนวณมือ ${expect2.toFixed(2)}s`);
check('ตรงกับสูตรที่คำนวณมือ', near(r2.seconds, expect2, 0.05),
  `${r2.seconds.toFixed(2)} vs ${expect2.toFixed(2)}`);
check('ระยะทางใกล้เคียง 60 ม.', near(r2.distance, 60, 0.5), `${r2.distance.toFixed(1)}`);
check('ไม่มีการหมุนอยู่กับที่', r2.pivotCount === 0);
check('รายงานความเร็วเป็น km/h ให้หน้าจอใช้', r2.speedKmh === MEASURED_SPEED_KMH);
check('ยังรายงานค่าเป้าหมายในบอร์ดไว้เทียบได้', r2.boardSpeed === 0.6, `${r2.boardSpeed}`);
check('เปลี่ยน WP_SPEED ในบอร์ดแล้วเวลาต้องไม่เปลี่ยน',
  Math.abs(estimateMissionTime(straight, { ...REAL, WP_SPEED: 3 }).seconds - r2.seconds) < 1e-9);

// --- 3. หักกลับ 180 องศา ต้อง pivot ---
console.log('[3] กลับหัวแถว 180 องศา');
const uturn = [at(0, 0), at(30, 0), at(30, 1.5), at(0, 1.5)];
const r3 = estimateMissionTime(uturn, REAL);
console.log(`     หมุน ${r3.pivotCount} ครั้ง รวม ${r3.pivotSeconds.toFixed(1)}s`);
check('ตรวจจับการหมุนได้ 2 จุด', r3.pivotCount === 2, `${r3.pivotCount}`);
// มุมหัก 90 องศาสองครั้ง ที่ 60 องศา/วินาที = 1.5s ต่อครั้ง
check('เวลาหมุนตรงกับ WP_PIVOT_RATE', near(r3.pivotSeconds, 3.0, 0.3),
  `${r3.pivotSeconds.toFixed(2)}`);
check('เวลารวม = เดินหน้า + หมุน',
  near(r3.seconds, r3.driveSeconds + r3.pivotSeconds, 1e-6));

// --- 4. WP_PIVOT_ANGLE ควบคุมว่าเมื่อไหร่ถึงหมุน ---
console.log('[4] WP_PIVOT_ANGLE เป็นตัวกำหนดว่าจะหมุนหรือไม่');
const gentle = [at(0, 0), at(30, 0), at(60, 10)];   // หักราว 18 องศา
check('มุมน้อยกว่าเกณฑ์ ไม่หมุน',
  estimateMissionTime(gentle, REAL).pivotCount === 0);
check('ลดเกณฑ์ลงแล้วหมุน',
  estimateMissionTime(gentle, { ...REAL, WP_PIVOT_ANGLE: 10 }).pivotCount === 1);
check('WP_PIVOT_ANGLE = 0 คือปิดการหมุน',
  estimateMissionTime(uturn, { ...REAL, WP_PIVOT_ANGLE: 0 }).pivotCount === 0);
check('WP_PIVOT_DELAY ถูกบวกเข้าไปด้วย',
  near(estimateMissionTime(uturn, { ...REAL, WP_PIVOT_DELAY: 2 }).pivotSeconds,
    r3.pivotSeconds + 4, 0.01));

// --- 5. ขาสั้นเกินกว่าจะเร่งถึงความเร็วเดินทาง ---
console.log('[5] ขาสั้นมาก เร่งไม่ทันถึงความเร็วเดินทาง');
const shortLeg = [at(0, 0), at(0.2, 0)];
const r5 = estimateMissionTime(shortLeg, REAL);
// สามเหลี่ยม: t = 2*sqrt(d/a) = 2*sqrt(0.2) = 0.894s  (ไม่ใช่ 0.2/0.5 = 0.4s)
check('ใช้โปรไฟล์สามเหลี่ยม ไม่ใช่ระยะ/ความเร็ว', near(r5.seconds, 0.894, 0.05),
  `${r5.seconds.toFixed(3)}`);
check('ช้ากว่าการคิดแบบระยะ/ความเร็ว', r5.seconds > 0.2 / V);

// --- 6. กวาดพื้นที่จริง 40x30 ม. ---
console.log('[6] กวาดพื้นที่ 40x30 ม. ระยะห่างแนว 1.5 ม.');
const sweep = [];
for (let row = 0; row < 20; row++) {
  const y = row * 1.5;
  const xs = row % 2 ? [40, 0] : [0, 40];
  sweep.push(at(xs[0], y), at(xs[1], y));
}
const r6 = estimateMissionTime(sweep, REAL);
const old = r6.distance / 1.5;
console.log(`     ระยะทาง ${r6.distance.toFixed(0)} ม. | หมุน ${r6.pivotCount} ครั้ง`);
console.log('     --- อย่างที่จะแสดงบนหน้าจอ ---');
console.log(`     อ้างอิงความเร็วรถที่ ${r6.speedKmh} km/h`);
console.log(`     เดินหน้า                    ${formatDuration(r6.driveSeconds)}`);
console.log(`     หมุนกลับหัวแถว ${r6.pivotCount} ครั้ง       ${formatDuration(r6.pivotSeconds)}`);
console.log(`     รวมระยะเวลาทำงานประมาณ ${formatApprox(r6.seconds)}`);
console.log(`     (แบบเดิม /1.5 จะได้ ${formatDuration(old)} — ต่ำกว่าจริง ${(r6.seconds / old).toFixed(1)} เท่า)`);
check('เวลารวม = เดินหน้า + หมุน (ไม่มีอะไรตกหล่น)',
  near(r6.seconds, r6.driveSeconds + r6.pivotSeconds, 1e-6));
check('ค่าใหม่มากกว่าค่าเดิมอย่างมีนัยสำคัญ', r6.seconds > old * 2, `${(r6.seconds / old).toFixed(2)}x`);
check('นับการหมุนกลับหัวแถวครบ', r6.pivotCount === 38, `${r6.pivotCount}`);
check('เวลาหมุนไม่ถูกมองข้าม', r6.pivotSeconds > 30, `${r6.pivotSeconds.toFixed(1)}`);

// --- 7. กรณีขอบ ---
console.log('[7] กรณีขอบ');
check('ไม่มีจุดเลย', estimateMissionTime([], REAL).seconds === 0);
check('จุดเดียว', estimateMissionTime([at(0, 0)], REAL).seconds === 0);
check('จุดเดียวถือว่าใช้ไม่ได้', estimateMissionTime([at(0, 0)], REAL).usable === false);
check('จุดซ้ำที่เดิมไม่ทำให้พัง',
  Number.isFinite(estimateMissionTime([at(0, 0), at(0, 0), at(5, 0)], REAL).seconds));
check('params ว่างก็ยังคำนวณได้',
  estimateMissionTime(straight, {}).seconds > 0);
check('params เป็น null ก็ยังคำนวณได้',
  estimateMissionTime(straight, undefined).seconds > 0);
check('ATC_ACCEL_MAX = 0 ไม่ทำให้หารด้วยศูนย์',
  Number.isFinite(estimateMissionTime(uturn, { ...REAL, ATC_ACCEL_MAX: 0 }).seconds));
check('ค่าที่ไม่ใช่ตัวเลขถูกแทนด้วยค่าเริ่มต้น',
  Number.isFinite(estimateMissionTime(straight, { WP_SPEED: 'x', ATC_ACCEL_MAX: null }).seconds));

const big = [];
for (let i = 0; i < 3000; i++) big.push(at(i % 2 ? 40 : 0, i * 0.5));
const t0 = Date.now();
const rBig = estimateMissionTime(big, REAL);
check('3000 จุดคำนวณเสร็จเร็ว', Date.now() - t0 < 500, `${Date.now() - t0}ms`);
check('3000 จุดได้ค่าที่ใช้ได้', rBig.seconds > 0 && Number.isFinite(rBig.seconds));

// --- 8. จัดรูปเวลา ---
console.log('[8] จัดรูปเวลา');
check('วินาที', formatDuration(45) === '45 วิ.', formatDuration(45));
check('นาที', formatDuration(125) === '2 น. 5 วิ.', formatDuration(125));
check('ชั่วโมง', formatDuration(3725) === '1 ชม. 2 น.', formatDuration(3725));
check('ศูนย์', formatDuration(0) === '0 วิ.');
check('ค่าไม่ถูกต้อง', formatDuration(NaN) === '0 วิ.');

console.log('[9] สรุปเวลารวมแบบคร่าว ๆ (ปัดขึ้นเสมอ)');
check('ปัดขึ้นเป็นนาที', formatApprox(1466) === '25 นาที', formatApprox(1466));
check('เศษวินาทีก็ปัดขึ้น', formatApprox(61) === '2 นาที', formatApprox(61));
check('เกินชั่วโมง', formatApprox(3900) === '1 ชม. 5 นาที', formatApprox(3900));
check('ลงตัวพอดีไม่ต้องมีเศษ', formatApprox(7200) === '2 ชม.', formatApprox(7200));
check('ศูนย์', formatApprox(0) === '0 นาที');
check('ไม่ประมาณต่ำกว่าจริง', formatApprox(1466) >= '25 นาที');

console.log('='.repeat(74));
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
console.log('='.repeat(74));
process.exit(fail ? 1 : 0);
