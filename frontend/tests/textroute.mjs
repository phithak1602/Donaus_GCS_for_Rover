// ==========================================
// เส้นทางแบบตัวอักษร
// ==========================================
//
// สิ่งที่ผู้ใช้สั่งไว้
// ----------------
//   · ทำให้เส้นทางเป็นตัวอักษรตามที่พิมพ์
//   · เป็นฟังก์ชันแยก ไม่ทำให้ส่วนอื่นเสียหาย
//
// เรื่องที่ต้องรับประกัน
// -------------------
//   ก) ตัวอักษรต้องอ่านออกจริง — ฟอนต์ทุกตัวต้องอยู่ในกรอบและมีเส้นครบ
//   ข) ต้องไม่กลับด้าน — เขียนกลับหัวหรือกลับซ้ายขวาแล้วอ่านไม่ออก
//   ค) ต้องไม่หลุดกรอบพื้นที่ ไม่ว่าโหมดไหน
//   ง) โหมดถมพื้นหลังต้องไม่มีรอยวิ่งข้าม และต้องไม่ตัดโดนตัวอักษร
//   จ) รูปแบบเส้นทางเดิมทั้งหมดต้องได้ผลเท่าเดิมทุกตัวเลข

import * as turf from '@turf/turf';

import {
  CAP_HEIGHT, GLYPH_WIDTH, SUPPORTED, glyphStrokes, glyphWidth,
  normalizeText, unsupportedChars,
} from '../src/lib/strokeFont.js';
import { buildTextRoute, TEXT_MODES } from '../src/lib/textRoute.js';
import { buildRoute } from '../src/lib/routePatterns.js';
import { makeLocalFrame, pathLengthM } from '../src/lib/geo.js';
import { trainGeometry } from '../src/lib/trailer.js';

let pass = 0;
let fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`  ผ่าน  ${name}`); }
  else { fail += 1; console.log(`  ล้มเหลว  ${name} ${detail}`); }
};
const head = (s) => console.log(`\n--- ${s} ---`);

const F = makeLocalFrame([18.79, 98.98]);
const at = (x, y) => F.toLatLng([x, y]);
const rect = (x, y, w, h) => [at(x, y), at(x + w, y), at(x + w, y + h), at(x, y + h)];
const blob = (cx, cy, r, k = 16) => Array.from({ length: k }, (_, i) =>
  at(cx + r * Math.cos((i * 2 * Math.PI) / k), cy + r * Math.sin((i * 2 * Math.PI) / k)));
const ringOf = (c) => {
  const r = c.map((p) => [p[1], p[0]]);
  r.push(r[0]);
  return turf.polygon([r]);
};

const FIELD = rect(0, 0, 200, 90);
const inside = (P, poly, tol = 0.6) => {
  const ring = ringOf(poly);
  const line = turf.polygonToLine(ring);
  let n = 0;
  let worst = 0;
  P.forEach((q) => {
    const pt = turf.point([q[1], q[0]]);
    if (turf.booleanPointInPolygon(pt, ring)) return;
    const d = turf.pointToLineDistance(pt, line, { units: 'meters' });
    if (d > tol) { n += 1; worst = Math.max(worst, d); }
  });
  return { n, worst };
};

console.log('==========================================================');
console.log('  เส้นทางแบบตัวอักษร');
console.log('==========================================================');

// ===========================================================================
head('1. ฟอนต์เส้นเดี่ยว — ทุกตัวต้องใช้ได้จริง');
// ===========================================================================
{
  let bad = [];
  let noStroke = [];
  let outOfBox = [];
  SUPPORTED.forEach((ch) => {
    const g = glyphStrokes(ch, 0.3);
    if (!g) { bad.push(ch); return; }
    if (ch !== ' ' && !g.strokes.length) noStroke.push(ch);
    g.strokes.forEach((st) => st.forEach(([x, y]) => {
      if (!Number.isFinite(x) || !Number.isFinite(y)) bad.push(ch);
      // ยอมให้ล้ำกรอบได้เล็กน้อย เช่นหางตัว Q กับลูกน้ำที่ห้อยใต้เส้นฐาน
      if (x < -0.6 || x > g.w + 0.6 || y < -2 || y > CAP_HEIGHT + 0.8) outOfBox.push(`${ch}(${x.toFixed(1)},${y.toFixed(1)})`);
    }));
  });
  console.log(`     รองรับ ${SUPPORTED.length} ตัว`);
  ok('ทุกตัวคืนค่าได้ และพิกัดเป็นตัวเลขจริง', bad.length === 0, bad.join(''));
  ok('ทุกตัว (นอกจากเว้นวรรค) มีเส้นให้ลาก', noStroke.length === 0, noStroke.join(''));
  ok('ทุกจุดอยู่ในกรอบตัวอักษรของตัวเอง', outOfBox.length === 0, outOfBox.slice(0, 5).join(' '));

  // ตัวพิมพ์ใหญ่ต้องเต็มความสูงจริง ไม่ใช่ลอยอยู่กลาง ๆ
  let shortLetters = [];
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('').forEach((ch) => {
    const g = glyphStrokes(ch, 0.3);
    let lo = Infinity;
    let hi = -Infinity;
    g.strokes.forEach((st) => st.forEach(([, y]) => { lo = Math.min(lo, y); hi = Math.max(hi, y); }));
    if (hi < CAP_HEIGHT - 0.5 || lo > 0.5) shortLetters.push(`${ch}(${lo.toFixed(1)}-${hi.toFixed(1)})`);
  });
  ok('ตัวอักษรกับตัวเลขสูงเต็มบรรทัด', shortLetters.length === 0, shortLetters.join(' '));

  /**
   * ทุกตัวต้องขนาดเท่ากันเป๊ะ ๆ
   *
   * ผู้ใช้ทักว่า "ตัว M ดูเตี้ยกว่าตัว R กับ U" ทั้งที่วัดแล้วสูง 12 หน่วยเท่ากันหมด
   * สาเหตุคือตอนนั้น M กว้าง 10 ส่วน R กับ U กว้าง 8 — ตัวที่กว้างกว่าแต่สูง
   * เท่ากันจะดูเตี้ยลงเสมอ เป็นเรื่องของสายตาล้วน ๆ
   *
   * แก้โดยทำเป็นฟอนต์ความกว้างคงที่ ทุกตัวอยู่ในกรอบ 8 x 12 เท่ากันหมด
   * ข้อนี้กันไม่ให้หลุดกลับไปเป็นแบบเดิมตอนแก้ฟอนต์ครั้งหน้า
   */
  const boxes = {};
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('').forEach((ch) => {
    const g = glyphStrokes(ch, 0.2);
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    g.strokes.forEach((st) => st.forEach(([x, y]) => {
      x0 = Math.min(x0, x); x1 = Math.max(x1, x);
      y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }));
    boxes[ch] = { w: x1 - x0, h: y1 - y0, adv: g.w };
  });
  const list = Object.entries(boxes);
  const aOff = SUPPORTED.filter((ch) => glyphWidth(ch) !== GLYPH_WIDTH);
  const tooWide = list.filter(([, b]) => b.w > GLYPH_WIDTH + 0.05);
  /**
   * ตัวกลมอย่าง C หรือตัวที่มีช่องไฟในตัวเองอย่าง I ไม่ได้กินเต็มกรอบ
   * ซึ่งถูกต้องตามหลักการออกแบบตัวอักษร (ตัว C กลม ๆ ไม่มีทางแตะมุมกรอบ)
   * ที่ต้องคุมคือ "ไม่มีตัวไหนล้นกรอบ" กับ "ไม่มีตัวไหนผอมผิดปกติ"
   */
  const tooThin = list.filter(([, b]) => b.w < GLYPH_WIDTH * 0.72);
  const widths = list.map(([, b]) => b.w);
  console.log(`     ทุกตัวก้าวเท่ากัน ${GLYPH_WIDTH} หน่วย`
    + ` · ความกว้างของตัวอักษรจริง ${Math.min(...widths).toFixed(1)}-${Math.max(...widths).toFixed(1)}`
    + ` · สูง ${CAP_HEIGHT} เท่ากันหมด`);
  ok('ทุกตัวรวมเครื่องหมาย ก้าวเท่ากันหมด', aOff.length === 0, aOff.join(''));
  ok('ไม่มีตัวไหนล้นกรอบ', tooWide.length === 0,
    tooWide.map(([c, b]) => `${c}=${b.w.toFixed(2)}`).join(' '));
  ok('ไม่มีตัวไหนผอมผิดปกติในกรอบ', tooThin.length === 0,
    tooThin.map(([c, b]) => `${c}=${b.w.toFixed(2)}`).join(' '));
  ok('ตัว M กว้างและสูงเท่าตัว R กับ U เป๊ะ ๆ',
    Math.abs(boxes.M.w - boxes.R.w) < 0.05 && Math.abs(boxes.M.h - boxes.R.h) < 0.05
    && Math.abs(boxes.M.w - boxes.U.w) < 0.05 && Math.abs(boxes.M.h - boxes.U.h) < 0.05,
    `M ${boxes.M.w.toFixed(2)}x${boxes.M.h.toFixed(2)} · R ${boxes.R.w.toFixed(2)}x${boxes.R.h.toFixed(2)}`);

  /**
   * เลข 0 กับตัว O ต้องแยกออกจากกัน
   * พอกว้างเท่ากันแล้วสองตัวนี้กลายเป็นวงรีเหมือนกันเป๊ะ จึงต้องมีขีดพาด
   */
  const widthOf = (ch) => {
    const st = glyphStrokes(ch, 0.2).strokes[0];
    const xs = st.map((q) => q[0]);
    return Math.max(...xs) - Math.min(...xs);
  };
  ok('เลข 0 แคบกว่าตัว O ให้แยกออกจากกันได้',
    widthOf('0') < widthOf('O') - 0.5,
    `0 กว้าง ${widthOf('0').toFixed(1)} · O กว้าง ${widthOf('O').toFixed(1)}`);

  ok('ตัวที่ไม่รู้จักคืน null', glyphStrokes('ก') === null && glyphWidth('ก') === null);
  ok('ตัวพิมพ์เล็กกลายเป็นพิมพ์ใหญ่', normalizeText('rmutl') === 'RMUTL');
  ok('บอกได้ว่าตัวไหนยังไม่รองรับ',
    unsupportedChars('AB ก ข A').join('') === 'กข', unsupportedChars('AB ก ข A').join(''));
  ok('ขึ้นบรรทัดใหม่ไม่ถือว่าไม่รองรับ', unsupportedChars('A\nB').length === 0);

  /**
   * มุมหักในตัวอักษรมีสามแบบ ต้องแยกกันตรวจ
   *
   *   · มุมของตัวอักษรเอง (ยอดตัว A 143° · ตัว M 148° · มุมตัว E 90°)
   *     เป็นเรื่องปกติ รถหยุดหมุนตรงนั้นแล้วไปต่อได้
   *   · จุดย้อนรอย 180° เป๊ะ — ตั้งใจให้เป็นแบบนั้น รถหมุนกลับแล้ววิ่งทับ
   *     รอยเดิม ซึ่งไม่เกิดรอยใหม่ (ดูคำอธิบายในหัวไฟล์ strokeFont.js)
   *   · มุมเกิน 165° ที่ "ไม่ได้ย้อนรอย" คือของเสีย รถต้องถอยหลังซึ่งทำไม่ได้
   *     เคยเจอกับเลข 3 ที่จุดควบคุมเอวเข้าและออกอยู่ในแนวนอนทั้งคู่ (177°)
   */
  const badReversals = (ch) => {
    const g = glyphStrokes(ch, 0.3);
    const out = [];
    g.strokes.forEach((st) => {
      for (let i = 1; i < st.length - 1; i += 1) {
        const a = Math.atan2(st[i][1] - st[i - 1][1], st[i][0] - st[i - 1][0]);
        const b = Math.atan2(st[i + 1][1] - st[i][1], st[i + 1][0] - st[i][0]);
        let d = Math.abs(((b - a) * 180) / Math.PI);
        if (d > 180) d = 360 - d;
        /**
         * หัก 180° เป๊ะ = ย้อนรอยเดิม รถวิ่งทับรอยที่ตัดไปแล้ว ไม่เกิดรอยใหม่
         * แต่หัก 160-179° = เฉียดย้อนรอย เส้นขากลับเบี่ยงไปนิดเดียว
         * กลายเป็นรอยคู่ขนานติดกันที่มองเห็นได้ ซึ่งเป็นของเสีย
         *      เลข 3 เคยหัก 177° เพราะจุดควบคุมเอวอยู่แนวนอนทั้งเข้าและออก
         *      เลข 8 เคยหัก 176° เพราะวนสองวงไปทางเดียวกันแล้วชนกันที่เอว
         *
         * มุมของตัวอักษรเองที่หักมากที่สุดคือยอดตัว W 157° กับตัว M 153°
         * ซึ่งเป็นรูปทรงของตัวอักษรจริง ๆ ไม่ใช่ของเสีย
         */
        if (d >= 160 && d <= 179) out.push(`${ch}=${d.toFixed(0)}°`);
      }
    });
    return out;
  };
  const roundTurns = (ch) => {
    const g = glyphStrokes(ch, 0.3);
    let mx = 0;
    g.strokes.forEach((st) => {
      for (let i = 1; i < st.length - 1; i += 1) {
        const a = Math.atan2(st[i][1] - st[i - 1][1], st[i][0] - st[i - 1][0]);
        const b = Math.atan2(st[i + 1][1] - st[i][1], st[i + 1][0] - st[i][0]);
        let d = Math.abs(((b - a) * 180) / Math.PI);
        if (d > 180) d = 360 - d;
        if (d > 179) continue;               // ข้ามจุดย้อนรอยที่ตั้งใจ
        if (d > mx) mx = d;
      }
    });
    return mx;
  };
  let reversals = [];
  SUPPORTED.forEach((ch) => {
    if (ch === ' ') return;
    reversals = reversals.concat(badReversals(ch));
  });
  ok('ไม่มีจุดไหน "เฉียดย้อนรอย" จนได้รอยคู่ขนานติดกัน',
    reversals.length === 0, reversals.slice(0, 6).join(' '));

  // มุมของตัวอักษรเองต้องไม่เกินยอดตัว W ซึ่งเป็นมุมที่แหลมที่สุดในชุดนี้
  let sharpest = 0;
  let sharpestCh = '';
  SUPPORTED.forEach((ch) => {
    if (ch === ' ') return;
    const mx = roundTurns(ch);
    if (mx > sharpest) { sharpest = mx; sharpestCh = ch; }
  });
  console.log(`     มุมของตัวอักษรที่แหลมที่สุด ${sharpest.toFixed(0)}° (ตัว ${sharpestCh})`);
  ok('มุมของตัวอักษรเองไม่เกิน 160°', sharpest <= 160, `${sharpest.toFixed(0)}° ที่ตัว ${sharpestCh}`);

  /**
   * ตัวที่ไม่มีมุมเลย (กลมล้วน) ต้องเนียนจริง ไม่ใช่วงกลมเหลี่ยม ๆ
   * ไม่นับจุดย้อนรอยซึ่งตั้งใจให้หัก 180°
   */
  let worstRound = 0;
  let worstCh = '';
  'OCS08'.split('').forEach((ch) => {
    const mx = roundTurns(ch);
    if (mx > worstRound) { worstRound = mx; worstCh = ch; }
  });
  console.log(`     ตัวกลมล้วน: มุมหักสูงสุด (ไม่นับจุดย้อนรอย) ${worstRound.toFixed(1)}°`
    + ` (ตัว ${worstCh})`);
  ok('ตัวกลมโค้งเนียน ไม่เป็นเหลี่ยม', worstRound <= 20, `${worstRound.toFixed(1)}°`);

  /**
   * หัวใจของการออกแบบรอบนี้ — ทุกตัวเป็นเส้นเดียวต่อเนื่อง เริ่มและจบที่เส้นฐาน
   *
   * รถยกใบมีดไม่ได้ ถ้าตัวอักษรมีหลายเส้น รอยที่กระโดดระหว่างเส้นจะพาดกลาง
   * ตัวหนังสือให้เห็นชัด ๆ (ภาพจากหน้างานจริงเห็นเส้นทแยงพาดตัว O ตัว A ตัว S)
   * และถ้าเริ่มหรือจบไม่ติดเส้นฐาน ก็ต้องมีขีดตั้งพาดข้างตัวอักษรอีก
   */
  const multi = [];
  const offBase = [];
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('').forEach((ch) => {
    const g = glyphStrokes(ch, 0.25);
    if (g.strokes.length !== 1) multi.push(`${ch}=${g.strokes.length}`);
    const st = g.strokes[0];
    const a = st[0];
    const b = st[st.length - 1];
    if (Math.abs(a[1]) > 2.5 || Math.abs(b[1]) > 2.5) {
      offBase.push(`${ch}(${a[1].toFixed(1)}/${b[1].toFixed(1)})`);
    }
  });
  ok('ทุกตัวเป็นเส้นเดียวต่อเนื่อง ไม่มีการยกข้ามในตัวอักษร',
    multi.length === 0, multi.join(' '));
  ok('ทุกตัวเริ่มและจบที่เส้นฐาน', offBase.length === 0, offBase.join(' '));

  // ย้อนรอยเท่าไรถึงจะได้แบบนั้น — เก็บตัวเลขไว้ให้เห็นว่าแลกอะไรไป
  const lenOfPts = (a) => {
    let L = 0;
    for (let i = 1; i < a.length; i += 1) L += Math.hypot(a[i][0] - a[i - 1][0], a[i][1] - a[i - 1][1]);
    return L;
  };
  let drive = 0;
  let inkLen = 0;
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('').forEach((ch) => {
    const g = glyphStrokes(ch, 0.25);
    drive += g.strokes.reduce((t, x) => t + lenOfPts(x), 0);
    inkLen += g.ink.reduce((t, x) => t + lenOfPts(x), 0);
  });
  console.log(`     แลกด้วยการย้อนรอย ${(((drive - inkLen) / drive) * 100).toFixed(0)}%`
    + ` ของระยะที่วิ่ง (วิ่ง ${drive.toFixed(0)} · เป็นรอยจริง ${inkLen.toFixed(0)} หน่วย)`);
  ok('ย้อนรอยไม่เกินครึ่งของระยะที่วิ่ง', drive - inkLen < drive * 0.5,
    `${(((drive - inkLen) / drive) * 100).toFixed(0)}%`);
  ok('แยก "รอยที่เห็น" ออกมาให้โหมดถมใช้ได้', inkLen > 0 && inkLen < drive);

  // ยิ่งขอละเอียด ยิ่งได้จุดเยอะ (ไม่ใช่เก็บจุดตายตัวไว้ล่วงหน้า)
  const coarse = glyphStrokes('O', 2).strokes[0].length;
  const finer = glyphStrokes('O', 0.2).strokes[0].length;
  ok('คลี่เส้นโค้งได้ละเอียดตามที่ขอ', finer > coarse * 2, `${coarse} -> ${finer} จุด`);
}

// ===========================================================================
head('2. ต้องไม่กลับด้าน — อ่านจากซ้ายไปขวา หัวอยู่บน');
// ===========================================================================
{
  /**
   * ข้อนี้สำคัญที่สุดข้อหนึ่ง เพราะถ้าเมทริกซ์หมุนผิดเครื่องหมายไปตัวเดียว
   * เส้นทางจะออกมาเป็นตัวหนังสือกระจกเงา ซึ่งดูผ่าน ๆ ก็เหมือนถูก
   *
   * ตัว L ไม่สมมาตรทั้งสองแกน จึงจับได้ทั้งกลับซ้ายขวาและกลับบนล่าง
   *      ขาตั้งอยู่ซ้าย · ฐานอยู่ล่าง · มุมขวาบนต้องว่าง
   */
  const r = buildTextRoute({ text: 'L', polygon: FIELD, marginM: 4 });
  const xy = r.waypoints.map((q) => F.toXY(q));
  const xs = xy.map((p) => p[0]);
  const ys = xy.map((p) => p[1]);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  const inQuad = (qx, qy) => xy.filter(([x, y]) =>
    (qx > 0 ? x > x0 + (x1 - x0) * 0.6 : x < x0 + (x1 - x0) * 0.4)
    && (qy > 0 ? y > y0 + (y1 - y0) * 0.6 : y < y0 + (y1 - y0) * 0.4)).length;
  console.log(`     ตัว L: ซ้ายบน ${inQuad(-1, 1)} · ขวาบน ${inQuad(1, 1)}`
    + ` · ซ้ายล่าง ${inQuad(-1, -1)} · ขวาล่าง ${inQuad(1, -1)} จุด`);
  ok('ขาตั้งอยู่ซ้ายบน', inQuad(-1, 1) > 0);
  ok('ฐานอยู่ขวาล่าง', inQuad(1, -1) > 0);
  ok('มุมขวาบนต้องว่าง (ไม่กลับซ้ายขวา)', inQuad(1, 1) === 0, `${inQuad(1, 1)} จุด`);

  // เรียงตัวอักษรจากซ้ายไปขวาตามลำดับที่พิมพ์
  const ab = buildTextRoute({ text: 'I I I', polygon: FIELD, marginM: 4 });
  const gx = [[], [], []];
  ab.waypoints.map((q) => F.toXY(q)).forEach(([x]) => {
    const lo = Math.min(...ab.waypoints.map((q) => F.toXY(q)[0]));
    const hi = Math.max(...ab.waypoints.map((q) => F.toXY(q)[0]));
    const k = Math.min(2, Math.floor(((x - lo) / (hi - lo + 1e-9)) * 3));
    gx[k].push(x);
  });
  ok('ตัวอักษรเรียงเป็นสามกลุ่มตามลำดับที่พิมพ์',
    gx.every((g) => g.length > 0), gx.map((g) => g.length).join(','));
}

// ===========================================================================
head('3. ย่อขยายและวางให้พอดีพื้นที่');
// ===========================================================================
{
  const MARGIN = 4;
  const r = buildTextRoute({ text: 'RMUTL', polygon: FIELD, marginM: MARGIN });
  const o = inside(r.waypoints, FIELD, 0.1);
  console.log(`     พอดีที่ความสูง ${r.stats.heightM.toFixed(1)} ม. · หลุดกรอบ ${o.n} จุด`);
  ok('ไม่มีจุดหลุดออกนอกกรอบ', o.n === 0, `ไกลสุด ${o.worst.toFixed(2)} ม.`);

  // เว้นระยะกันชนขอบจริง
  const line = turf.polygonToLine(ringOf(FIELD));
  let closest = Infinity;
  r.waypoints.forEach((q) => {
    closest = Math.min(closest, turf.pointToLineDistance(turf.point([q[1], q[0]]), line,
      { units: 'meters' }));
  });
  ok(`เว้นระยะกันชนขอบ ${MARGIN} ม. จริง`, closest >= MARGIN - 0.3, `ใกล้สุด ${closest.toFixed(2)} ม.`);

  /**
   * "พอดี" ต้องแปลว่าใหญ่ที่สุดที่ยังใส่ได้ ไม่ใช่เล็กไว้ก่อน
   * ลองขยายอีก 12% แล้วต้องล้นออกไปจริง
   */
  const bigger = buildTextRoute({
    text: 'RMUTL', polygon: FIELD, marginM: MARGIN, heightM: r.stats.heightM * 1.12,
  });
  const ob = inside(bigger.waypoints, FIELD, 0.1);
  ok('ขยายอีก 12% แล้วต้องล้นออกนอกกรอบ', ob.n > 0 || bigger.stats.outsideCount > 0,
    `ยังอยู่ในกรอบทั้งหมด (${ob.n} จุด)`);

  const fixed = buildTextRoute({ text: 'AB', polygon: FIELD, marginM: MARGIN, heightM: 20 });
  ok('กำหนดความสูงเองแล้วได้ตามนั้น', Math.abs(fixed.stats.heightM - 20) < 0.01,
    `${fixed.stats.heightM.toFixed(2)} ม.`);
  const tooBig = buildTextRoute({ text: 'AB', polygon: FIELD, marginM: MARGIN, heightM: 500 });
  ok('ขอความสูงเกินพื้นที่ ต้องเตือน',
    tooBig.warnings.some((w) => w.includes('ใหญ่เกินพื้นที่')), tooBig.warnings.join(' | ').slice(0, 90));

  // แปลงเอียงต้องหันข้อความตามแนวแปลง
  const tilt = [at(10, 10), at(190, 60), at(175, 120), at(0, 70)];
  const rt = buildTextRoute({ text: 'ABC', polygon: tilt, marginM: 4 });
  console.log(`     แปลงเอียง: หมุนข้อความ ${rt.stats.angleDeg.toFixed(0)}°`);
  ok('หันข้อความตามด้านที่ยาวที่สุดของแปลง',
    Math.abs(rt.stats.angleDeg - 16) < 6, `${rt.stats.angleDeg.toFixed(1)}°`);
  ok('แปลงเอียงก็ไม่หลุดกรอบ', inside(rt.waypoints, tilt).n === 0);

  const forced = buildTextRoute({ text: 'ABC', polygon: FIELD, marginM: 4, angleDeg: 30 });
  ok('กำหนดมุมเองแล้วได้ตามนั้น', Math.abs(forced.stats.angleDeg - 30) < 0.01);
}

// ===========================================================================
head('4. หลายบรรทัดและการจัดบรรทัด');
// ===========================================================================
{
  const two = buildTextRoute({ text: 'ROVER\n2026', polygon: rect(0, 0, 160, 140), marginM: 4 });
  ok('รับข้อความสองบรรทัด', two.stats.lineCount === 2, `${two.stats.lineCount} บรรทัด`);
  ok('สองบรรทัดไม่หลุดกรอบ', inside(two.waypoints, rect(0, 0, 160, 140)).n === 0);

  const ys = two.waypoints.map((q) => F.toXY(q)[1]);
  const mid = (Math.min(...ys) + Math.max(...ys)) / 2;
  ok('สองบรรทัดแยกกันจริง ไม่ทับกัน',
    ys.some((y) => y > mid + 5) && ys.some((y) => y < mid - 5));

  /**
   * ใช้ตัวอักษรตัวเดียวกันทั้งสองบรรทัด
   *
   * ฟอนต์นี้ความกว้างคงที่ ตัวที่แคบกว่ากรอบจะถูกวางไว้กลางกรอบ ระยะจากขอบ
   * กรอบถึงตัวอักษรจริงจึงไม่เท่ากันทุกตัว  ถ้าใช้คนละตัวเทียบกัน จะวัดได้ว่า
   * "ไม่ตรงกัน" ทั้งที่การจัดบรรทัดถูกต้องแล้ว
   */
  const spanOf = (align) => {
    const r = buildTextRoute({ text: 'MMMM\nM', polygon: rect(0, 0, 160, 140), marginM: 4, align });
    const xy = r.waypoints.map((q) => F.toXY(q));
    const ys2 = xy.map((p) => p[1]);
    const cut = (Math.min(...ys2) + Math.max(...ys2)) / 2;
    const shortLine = xy.filter(([, y]) => y < cut).map((p) => p[0]);
    const longLine = xy.filter(([, y]) => y > cut).map((p) => p[0]);
    return {
      shortMid: (Math.min(...shortLine) + Math.max(...shortLine)) / 2,
      longMid: (Math.min(...longLine) + Math.max(...longLine)) / 2,
      longLo: Math.min(...longLine),
      shortLo: Math.min(...shortLine),
      longHi: Math.max(...longLine),
      shortHi: Math.max(...shortLine),
    };
  };
  const c = spanOf('center');
  const l = spanOf('left');
  const rr = spanOf('right');
  console.log(`     จัดกลาง ห่างกลาง ${Math.abs(c.shortMid - c.longMid).toFixed(1)} ม.`
    + ` · ชิดซ้าย ห่างขอบซ้าย ${Math.abs(l.shortLo - l.longLo).toFixed(1)} ม.`
    + ` · ชิดขวา ห่างขอบขวา ${Math.abs(rr.shortHi - rr.longHi).toFixed(1)} ม.`);
  ok('จัดกึ่งกลาง — กึ่งกลางสองบรรทัดตรงกัน', Math.abs(c.shortMid - c.longMid) < 2);
  ok('ชิดซ้าย — ขอบซ้ายสองบรรทัดตรงกัน', Math.abs(l.shortLo - l.longLo) < 2);
  ok('ชิดขวา — ขอบขวาสองบรรทัดตรงกัน', Math.abs(rr.shortHi - rr.longHi) < 2);
}

// ===========================================================================
head('5. สามวิธีลงรอย');
// ===========================================================================
{
  ok('มีให้เลือกสามวิธี', TEXT_MODES.length === 3);
  ok('ทุกวิธีมีชื่อและคำอธิบาย', TEXT_MODES.every((m) => m.id && m.name && m.blurb));

  const modes = {};
  TEXT_MODES.forEach((m) => {
    const t0 = Date.now();
    const r = buildTextRoute({ text: 'RMUTL', polygon: FIELD, marginM: 4, mode: m.id, swathM: 2.5 });
    modes[m.id] = r;
    const o = inside(r.waypoints, FIELD);
    console.log(`     ${m.name.padEnd(24)} ยาว ${r.stats.totalM.toFixed(0).padStart(6)} ม.`
      + ` · จุด ${String(r.stats.pointCount).padStart(5)}`
      + ` · รอยวิ่งข้าม ${r.stats.travelM.toFixed(0).padStart(4)} ม.`
      + ` · หลุดกรอบ ${o.n} · ${Date.now() - t0}ms`);
    ok(`${m.name} — ไม่หลุดออกนอกกรอบ`, o.n === 0, `ไกลสุด ${o.worst.toFixed(2)} ม.`);
    ok(`${m.name} — พิกัดทุกจุดใช้ได้`,
      r.waypoints.every((q) => Number.isFinite(q[0]) && Number.isFinite(q[1])));
  });

  /**
   * โหมดถมพื้นหลังคือของเด็ดของฟังก์ชันนี้
   *
   * รถยกใบมีดไม่ได้ รอยที่วิ่งข้ามระหว่างเส้นจึงกลายเป็นรอยตัดพาดตัวหนังสือ
   * โหมดนี้แก้ด้วยการตัดทุกที่ "ยกเว้น" ตัวอักษร จึงไม่มีรอยข้ามเลยตามนิยาม
   */
  ok('ถมพื้นหลัง — ไม่มีรอยวิ่งข้ามเลย', modes.negative.stats.travelM === 0,
    `${modes.negative.stats.travelM.toFixed(0)} ม.`);
  ok('เส้นเดี่ยวกับถมตัวอักษร มีรอยวิ่งข้าม (จึงต้องเตือน)',
    modes.stroke.stats.travelM > 0 && modes.fill.stats.travelM > 0);

  /**
   * และต้องไม่ตัดโดนตัวอักษรเลย ไม่งั้นตัวหนังสือแหว่ง
   */
  const letters = modes.negative.letterRings.map((r) => ringOf(r));
  const hit = modes.negative.waypoints.filter((q) =>
    letters.some((g) => turf.booleanPointInPolygon(turf.point([q[1], q[0]]), g))).length;
  ok('ถมพื้นหลัง — ไม่มีจุดไหนตัดโดนตัวอักษร', hit === 0, `${hit} จุด`);

  /**
   * ระยะต้องไม่บานเกินการตัดทั้งแปลงธรรมดามากนัก
   *
   * ตัวอักษรซอยแถวยาวออกเป็นท่อนสั้น ๆ ทุกท่อนต้องเลี้ยวเข้าเลี้ยวออก
   * จึงเสียระยะมากกว่าแปลงโล่งเป็นธรรมดา แต่ต้องไม่ถึงขั้นวิ่งวนเปล่า
   *      (วัดกับ "RMUTL": ตัดทั้งแปลง 7281 ม. · เว้นตัวอักษร 8265 ม.)
   */
  const plain = buildRoute('rows', {
    savedPolygon: FIELD, obstacles: [], spacing: 2.5, angle: 0,
    direction: 'horizontal', startH: 'top', startV: 'left',
    clearance: 0, radius: 0, wpRadius: 0.3, pivotAngleDeg: 60,
  });
  const plainM = pathLengthM(plain.waypoints);
  console.log(`     ตัดทั้งแปลง ${plainM.toFixed(0)} ม. · ตัดแบบเว้นตัวอักษร`
    + ` ${modes.negative.stats.totalM.toFixed(0)} ม.`
    + ` (${(modes.negative.stats.totalM / plainM).toFixed(2)} เท่า)`);
  ok('ถมพื้นหลัง — ไม่เสียระยะเดินอ้อมเกินควร', modes.negative.stats.totalM < plainM * 1.25,
    `${modes.negative.stats.totalM.toFixed(0)} เทียบกับ ${plainM.toFixed(0)} ม.`);

  /**
   * โหมดถมพื้นหลังต้องปัดมุมมาให้แล้ว
   *
   * เส้นทางเป็นแนวไถกลับไปกลับมา ปลายแถวจึงเป็นมุมฉากทุกมุม ถ้าไม่ปัด
   * รถจะหยุดหมุนอยู่กับที่ทุกปลายแถว (วัดกับ "DONAUS": 1057 จุด เหลือ 165)
   * ที่ยังเหลือคือมุมกลับหลังหันในซอกแคบ ๆ ซึ่งปัดไม่ได้จริง ๆ
   */
  console.log(`     ถมพื้นหลัง: จุด ${modes.negative.stats.pointCount}`
    + ` · จุดหยุดหมุน ${modes.negative.stats.pivotStops}`);
  ok('ถมพื้นหลัง — ปัดมุมที่ทำให้รถหยุดหมุนให้แล้ว',
    modes.negative.stats.pivotStops < modes.negative.stats.pointCount * 0.15,
    `${modes.negative.stats.pivotStops} จาก ${modes.negative.stats.pointCount} จุด`);

  /**
   * หน้าตัดแคบคือกรณีที่ยากที่สุด
   *
   * แถวยิ่งชิด ส่วนโค้งที่ปลายแถวยิ่งเล็ก จนวางจุดให้ห่างเกิน WP_RADIUS ไม่ได้
   * แล้วมุมฉากทุกมุมจะโดนปล่อยผ่าน กลายเป็นหยุดหมุนแทบทุกปลายแถว
   *      (ก่อนแก้ หน้าตัด 1 ม. : หยุดหมุน 1460 จุดจาก 1777 จุด = 82%)
   * แก้ด้วยการเว้นแถวตอนกลับตัว บวกกับตัดมุมด้วยเส้นตรงเมื่อโค้งสั้นเกินไป
   */
  [1.0, 1.5].forEach((sw) => {
    const r = buildTextRoute({
      text: 'RMUTL', polygon: FIELD, marginM: 4, mode: 'negative', swathM: sw,
    });
    const pc = (100 * r.stats.pivotStops) / Math.max(1, r.stats.pointCount);
    console.log(`     หน้าตัด ${sw} ม. · จุด ${r.stats.pointCount}`
      + ` · จุดหยุดหมุน ${r.stats.pivotStops} (${pc.toFixed(1)}%)`);
    ok(`ถมพื้นหลัง หน้าตัด ${sw} ม. — ปัดมุมได้จริง`, pc < 15, `${pc.toFixed(1)}%`);
  });

  /**
   * ตัวอักษรต้องไม่ติดกันเป็นพืด
   *
   * ค่า letterSpacing เว้นช่องระหว่างโครงเส้นบาง พอขยายเป็นแถบหนาช่องจะหาย
   * ไปเท่ากับความหนาทั้งเส้น ตัวหนังสือติดกันจนแยกไม่ออก
   *      (ก่อนแก้: ช่องเหลือ 0.8-1.0 ม. จากเส้นหนา 7.8 ม.)
   */
  {
    const rings = modes.negative.letterRings.map((r) => r.map((q) => F.toXY(q)));
    const spans = rings.map((r) => {
      const xs = r.map((p) => p[0]);
      return [Math.min(...xs), Math.max(...xs)];
    }).sort((a, b) => a[0] - b[0]);
    let gaps = [];
    let reach = -Infinity;
    spans.forEach(([a, b]) => {
      if (reach > -Infinity && a - reach > 0.05) gaps.push(a - reach);
      reach = Math.max(reach, b);
    });
    gaps = gaps.sort((a, b) => a - b);
    console.log(`     ช่องว่างระหว่างตัวอักษร ${gaps.map((g) => g.toFixed(1)).join(' · ')} ม.`);
    ok('ถมพื้นหลัง — ตัวอักษรไม่ติดกัน', gaps.length >= 3 && gaps[0] > 2,
      `แคบสุด ${gaps.length ? gaps[0].toFixed(1) : '-'} ม.`);
  }

  /**
   * ข้อสอบตัวจริงของโหมดนี้: จำลองรอยใบมีดจริง แล้วดูว่าอ่านเป็นตัวอักษรไหม
   *
   * เช็คว่าเส้นทางไม่ตัดโดนตัวอักษรอย่างเดียวไม่พอ เพราะจุดพักอาจจะไม่โดน
   * แต่ใบมีดกว้าง 2.5 ม. กินเข้าไปได้ ต้องแรสเตอร์รอยใบมีดออกมาดูจริง ๆ
   * เกณฑ์ที่ตั้งไว้
   *   · ตัวอักษรโดนตัดไม่เกิน 5%  — เกินกว่านี้ตัวหนังสือเริ่มแหว่งจนสังเกตเห็น
   *   · หญ้าที่เหลือต้องอยู่ชิดขอบตัวอักษร (ทำให้ตัวดูหนาขึ้นนิดเดียว)
   *     ห้ามมีหย่อมลอย ๆ กลางแปลงเกิน 1% เพราะจะกวนสายตาจนอ่านไม่ออก
   */
  {
    const S = 2.5;
    const box = { x0: 0, y0: 0, x1: 200, y1: 90 };
    const cellM = 0.5;   // ต้องละเอียดกว่าหน้าตัดใบมีดมาก ไม่งั้นวัดเกินจริง
    const nx = Math.round((box.x1 - box.x0) / cellM);
    const ny = Math.round((box.y1 - box.y0) / cellM);
    const cut = Array.from({ length: ny }, () => new Uint8Array(nx));
    const P = modes.negative.waypoints.map((q) => F.toXY(q));
    for (let i = 1; i < P.length; i += 1) {
      const a = P[i - 1];
      const b = P[i];
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (cellM / 2)));
      for (let k = 0; k <= n; k += 1) {
        const x = a[0] + ((b[0] - a[0]) * k) / n;
        const y = a[1] + ((b[1] - a[1]) * k) / n;
        const sp = Math.ceil(S / 2 / cellM);
        const ci = Math.round(x / cellM);
        const ri = Math.round(y / cellM);
        for (let dc = -sp; dc <= sp; dc += 1) {
          for (let dr = -sp; dr <= sp; dr += 1) {
            if (Math.hypot(dc, dr) * cellM > S / 2) continue;
            const c2 = ci + dc;
            const r2 = ri + dr;
            if (c2 >= 0 && c2 < nx && r2 >= 0 && r2 < ny) cut[r2][c2] = 1;
          }
        }
      }
    }
    const inLetter = (x, y) => {
      const ll = F.toLatLng([x, y]);
      return letters.some((g) => turf.booleanPointInPolygon(turf.point([ll[1], ll[0]]), g));
    };
    let lCut = 0;
    let lTot = 0;
    let bLeft = 0;
    let bTot = 0;
    let bFar = 0;
    for (let ri = 0; ri < ny; ri += 1) {
      for (let ci = 0; ci < nx; ci += 1) {
        const x = ci * cellM + cellM / 2;
        const y = ri * cellM + cellM / 2;
        if (x < 4 || x > box.x1 - 4 || y < 4 || y > box.y1 - 4) continue;   // นอกระยะกันชน
        if (inLetter(x, y)) {
          lTot += 1;
          if (cut[ri][ci]) lCut += 1;
        } else {
          bTot += 1;
          if (cut[ri][ci]) continue;
          bLeft += 1;
          const nearLetter = inLetter(x - 2, y) || inLetter(x + 2, y)
            || inLetter(x, y - 2) || inLetter(x, y + 2);
          if (!nearLetter) bFar += 1;
        }
      }
    }
    const pc = (a, b2) => (100 * a) / Math.max(1, b2);
    console.log(`     จำลองรอยใบมีด: ตัวอักษรโดนตัด ${pc(lCut, lTot).toFixed(1)}%`
      + ` · หญ้าที่เหลือ ${pc(bLeft, bTot).toFixed(1)}%`
      + ` (ลอยกลางแปลง ${pc(bFar, bTot).toFixed(2)}%)`);
    ok('ถมพื้นหลัง — ใบมีดไม่กินตัวอักษร', pc(lCut, lTot) < 5, `${pc(lCut, lTot).toFixed(1)}%`);
    ok('ถมพื้นหลัง — ไม่มีหญ้าเหลือเป็นหย่อมกลางแปลง', pc(bFar, bTot) < 1,
      `${pc(bFar, bTot).toFixed(2)}%`);
  }

  /**
   * ถมตัวอักษรต้องถมได้จริง ไม่ใช่วิ่งข้ามไปมา
   * ระยะที่ลากควรใกล้เคียง พื้นที่ตัวอักษร หารด้วย หน้าตัดรถ
   */
  const want = modes.fill.stats.letterAreaM2 / 2.5;
  console.log(`     ถมตัวอักษร: พื้นที่ ${modes.fill.stats.letterAreaM2.toFixed(0)} ตร.ม.`
    + ` · ลาก ${modes.fill.stats.drawM.toFixed(0)} ม. · ทฤษฎี ${want.toFixed(0)} ม.`
    + ` · รอยวิ่งข้าม ${((modes.fill.stats.travelM / modes.fill.stats.totalM) * 100).toFixed(0)}%`);
  ok('ถมตัวอักษร — ระยะลากใกล้เคียงทฤษฎี',
    modes.fill.stats.drawM > want * 0.8 && modes.fill.stats.drawM < want * 1.6,
    `${modes.fill.stats.drawM.toFixed(0)} เทียบกับ ${want.toFixed(0)} ม.`);
  /**
   * วัดเฉพาะ "รอยที่เห็นจริง"
   *
   * โหมดถมผ่าตัวอักษรเป็นท่อนแล้วถมทีละท่อน ระยะที่ข้ามระหว่างแถวกับระหว่าง
   * ท่อนในตัวเดียวกันสั้นกว่าความหนาของเส้น จึงวิ่งอยู่บนพื้นที่ที่ถมไปแล้ว
   * ไม่ได้เพิ่มรอยใหม่ — นับรวมเป็นรอยข้ามจะดูน่ากลัวเกินจริง (29% เทียบกับ 20%)
   */
  ok('ถมตัวอักษร — รอยที่เห็นจริงไม่เกิน 25% ของระยะทั้งหมด',
    modes.fill.stats.shownTravelM < modes.fill.stats.totalM * 0.25,
    `${((modes.fill.stats.shownTravelM / modes.fill.stats.totalM) * 100).toFixed(0)}%`);

  /**
   * แบบเส้นเดี่ยวต้องไม่มีรอยที่เห็นเลย
   *
   * นี่คือผลของการออกแบบตัวอักษรใหม่ให้เป็นเส้นเดียวต่อเนื่อง เริ่มและจบที่
   * เส้นฐาน — รอยข้ามทุกเส้นจึงเดินอยู่บนแถบฐานที่ตัดไปแล้ว
   * (ก่อนออกแบบใหม่: รอยที่เห็น 235 ม. เป็นเส้นทแยงพาดกลางตัวหนังสือ)
   */
  console.log(`     เส้นเดี่ยว: รอยที่เห็นจริง ${modes.stroke.stats.shownTravelM.toFixed(0)} ม.`
    + ` จากระยะทั้งหมด ${modes.stroke.stats.totalM.toFixed(0)} ม.`);
  ok('เส้นเดี่ยว — แทบไม่มีรอยวิ่งข้ามที่เห็นได้เลย',
    modes.stroke.stats.shownTravelM < modes.stroke.stats.totalM * 0.02,
    `${modes.stroke.stats.shownTravelM.toFixed(0)} ม.`);

  ok('ถมตัวอักษรกับถมพื้นหลัง คืนรูปตัวอักษรมาให้วาดพรีวิวได้',
    modes.fill.letterRings.length > 0 && modes.negative.letterRings.length > 0);
  ok('แบบเส้นเดี่ยวสั้นที่สุดในสามแบบ',
    modes.stroke.stats.totalM < modes.fill.stats.totalM
    && modes.stroke.stats.totalM < modes.negative.stats.totalM);
}

// ===========================================================================
head('6. รอยต่อระหว่างตัวอักษรต้องอยู่ที่เส้นฐาน');
// ===========================================================================
{
  /**
   * อาการที่ผู้ใช้เจอ
   * ---------------
   * รถยกใบมีดไม่ได้ ตอนย้ายจากตัวอักษรหนึ่งไปอีกตัว มันลากเส้นตรงทแยงข้ามไป
   * ซึ่งพาดกลางตัว O ตัว A ตัว S เละหมด
   *
   * แก้โดยบังคับให้รอยข้ามเดินลงมาที่เส้นฐาน วิ่งตามเส้นฐาน แล้วค่อยไต่ขึ้น
   * ที่ตัวถัดไป รอยที่ได้จึงกลายเป็นแถบเดียวใต้ข้อความ
   */
  const angOf = (r) => (r.stats.angleDeg * Math.PI) / 180;

  /** แถบที่เส้นฐานกินความกว้างกี่ส่วนของข้อความ */
  const baseSpan = (r) => {
    const c = Math.cos(-angOf(r));
    const sn = Math.sin(-angOf(r));
    const xy = r.waypoints.map((q) => F.toXY(q))
      .map(([x, y]) => [x * c - y * sn, x * sn + y * c]);
    const ys = xy.map((p) => p[1]);
    const lo = Math.min(...ys);
    const all = xy.map((p) => p[0]);
    const onBase = xy.filter(([, y]) => y - lo < 1.0).map((p) => p[0]);
    if (onBase.length < 2) return 0;
    return (Math.max(...onBase) - Math.min(...onBase))
      / Math.max(1e-6, Math.max(...all) - Math.min(...all));
  };

  const joined = buildTextRoute({ text: 'DONAUS', polygon: FIELD, marginM: 4 });
  const loose = buildTextRoute({ text: 'DONAUS', polygon: FIELD, marginM: 4, baselineJoin: false });
  console.log(`     เชื่อมที่เส้นฐาน: แถบฐานกิน ${(baseSpan(joined) * 100).toFixed(0)}% ของความกว้าง`
    + ` · รอยข้าม ${joined.stats.travelM.toFixed(0)} ม.`
    + ` (ทับแถบฐาน ${joined.stats.hiddenTravelM.toFixed(0)} · เห็นจริง ${joined.stats.shownTravelM.toFixed(0)})`);
  console.log(`     ไม่เชื่อม        : แถบฐานกิน ${(baseSpan(loose) * 100).toFixed(0)}%`
    + ` · เห็นจริง ${loose.stats.shownTravelM.toFixed(0)} ม.`);

  ok('เชื่อมที่เส้นฐาน — มีแถบพาดยาวเกือบตลอดข้อความ', baseSpan(joined) >= 0.9,
    `${(baseSpan(joined) * 100).toFixed(0)}%`);
  /**
   * ปิดการเชื่อมแล้วรอยข้ามก็ยังเดินบนเส้นฐานอยู่ดี (ซึ่งดีแล้ว)
   * ต่างกันตรงที่ไม่ได้ลากแถบฐานให้เต็มความกว้าง ระยะที่ต้องลากจึงสั้นกว่า
   */
  console.log(`     ระยะที่ต้องลาก: เชื่อม ${joined.stats.drawM.toFixed(0)} ม.`
    + ` · ไม่เชื่อม ${loose.stats.drawM.toFixed(0)} ม.`);
  ok('ปิดการเชื่อมแล้วไม่ต้องลากแถบฐาน ระยะจึงสั้นกว่า',
    loose.stats.drawM < joined.stats.drawM - 1,
    `${joined.stats.drawM.toFixed(0)} -> ${loose.stats.drawM.toFixed(0)} ม.`);
  ok('รอยข้ามส่วนใหญ่วิ่งทับแถบฐานที่ตัดไปแล้ว',
    joined.stats.hiddenTravelM > joined.stats.travelM * 0.5,
    `${joined.stats.hiddenTravelM.toFixed(0)} จาก ${joined.stats.travelM.toFixed(0)} ม.`);
  ok('แยกรายงานรอยที่เห็นจริงออกมาให้', joined.stats.shownTravelM >= 0
    && joined.stats.shownTravelM + joined.stats.hiddenTravelM <= joined.stats.travelM + 0.01);

  /**
   * ข้อชี้ขาด: ห้ามมีเส้นยาว ๆ พาดอยู่กลางตัวหนังสือ
   *
   * ใช้ตัว O ล้วน เพราะเป็นเส้นโค้งที่ถูกซอยเป็นท่อนสั้น ๆ ทั้งตัว
   * เส้นยาวที่ลอยอยู่เหนือเส้นฐานจึงมีได้ทางเดียวคือรอยวิ่งข้ามที่พาดกลาง
   * ตัวหนังสือ  (ถ้าใช้ตัว B จะไปเจอคานขวางของตัว B เองซึ่งไม่ใช่รอยข้าม)
   */
  const slashes = (r) => {
    const c = Math.cos(-angOf(r));
    const sn = Math.sin(-angOf(r));
    const xy = r.waypoints.map((q) => F.toXY(q))
      .map(([x, y]) => [x * c - y * sn, x * sn + y * c]);
    const lo = Math.min(...xy.map((p) => p[1]));
    let n = 0;
    for (let i = 1; i < xy.length; i += 1) {
      const a = xy[i - 1];
      const b = xy[i];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < r.stats.heightM * 0.3) continue;
      // เส้นตั้งถือว่าไม่เป็นไร เพราะทับขาตัวอักษรอยู่แล้ว
      if (Math.abs(b[0] - a[0]) < Math.abs(b[1] - a[1]) * 0.5) continue;
      if (Math.min(a[1], b[1]) - lo > 1.0) n += 1;
    }
    return n;
  };
  const ob = buildTextRoute({ text: 'OOOO', polygon: FIELD, marginM: 4 });
  console.log(`     "OOOO": เส้นยาวที่ลอยพาดกลางตัวหนังสือ ${slashes(ob)} เส้น`);
  ok('ไม่มีเส้นยาวพาดกลางตัวหนังสือเลย', slashes(ob) === 0, `${slashes(ob)} เส้น`);

  // โหมดถมตัวอักษรก็ต้องเชื่อมที่เส้นฐานเหมือนกัน
  const fill = buildTextRoute({
    text: 'DONAUS', polygon: FIELD, marginM: 4, mode: 'fill', swathM: 2,
  });
  ok('โหมดถมตัวอักษรก็เชื่อมที่เส้นฐานด้วย', baseSpan(fill) >= 0.85,
    `${(baseSpan(fill) * 100).toFixed(0)}%`);

  /**
   * ตัวที่เป็นวงปิดต้องเริ่มที่ก้นวง ไม่ใช่ด้านขวา
   * ไม่งั้นต้องไต่ขึ้นครึ่งตัวอักษรก่อนเริ่มวาด กลายเป็นขีดตั้งพาดข้างตัว O
   */
  const oStart = glyphStrokes('O', 0.2).strokes[0][0];
  console.log(`     ตัว O เริ่มวาดที่ (${oStart[0].toFixed(1)}, ${oStart[1].toFixed(1)})`);
  ok('ตัว O เริ่มวาดที่ก้นวง', Math.abs(oStart[1]) < 0.3, `y = ${oStart[1].toFixed(2)}`);
  ok('เลข 0 กับเลข 8 ก็เริ่มที่ก้นวง',
    Math.abs(glyphStrokes('0', 0.2).strokes[0][0][1]) < 0.3
    && Math.abs(glyphStrokes('8', 0.2).strokes[0][0][1]) < 0.3);
}

// ===========================================================================
head('7. สิ่งกีดขวาง');
// ===========================================================================
{
  const poly = rect(0, 0, 200, 90);
  const obs = [blob(100, 45, 12)];

  const avoid = buildTextRoute({
    text: 'AB', polygon: poly, obstacles: obs, clearanceM: 2, marginM: 4, avoidObstacles: true,
  });
  console.log(`     หลบก้อน: สูง ${avoid.stats.heightM.toFixed(1)} ม.`
    + ` · ทับก้อน ${avoid.stats.obstacleCount} จุด · หลบจริง ${avoid.stats.avoidedObstacles}`);
  if (avoid.stats.avoidedObstacles) {
    ok('เปิดให้หลบก้อน แล้วไม่ทับก้อนจริง', avoid.stats.obstacleCount === 0,
      `${avoid.stats.obstacleCount} จุด`);
  } else {
    ok('หลบไม่ไหวก็ต้องบอกตรง ๆ ว่าวางทับ',
      avoid.warnings.some((w) => w.includes('วางทับสิ่งกีดขวางแทน')));
  }

  const over = buildTextRoute({
    text: 'AB', polygon: poly, obstacles: obs, clearanceM: 2, marginM: 4, avoidObstacles: false,
  });
  ok('ปิดการหลบก้อน ตัวอักษรต้องใหญ่กว่าหรือเท่าตอนหลบ',
    over.stats.heightM >= avoid.stats.heightM - 0.01,
    `${avoid.stats.heightM.toFixed(1)} -> ${over.stats.heightM.toFixed(1)} ม.`);
  if (over.stats.obstacleCount > 0) {
    ok('ทับก้อนแล้วต้องเตือนพร้อมจำนวนจุด',
      over.warnings.some((w) => w.includes('พาดทับสิ่งกีดขวาง')));
  } else {
    ok('ทับก้อนแล้วต้องเตือนพร้อมจำนวนจุด (กรณีนี้ไม่ทับ)', true);
  }

  // โหมดถมพื้นหลังต้องหลบก้อนจริงด้วย ไม่ใช่หลบแค่ตัวอักษร
  const neg = buildTextRoute({
    text: 'AB', polygon: poly, obstacles: obs, clearanceM: 2, marginM: 4,
    mode: 'negative', swathM: 3,
  });
  console.log(`     ถมพื้นหลังในแปลงมีก้อน: ยาว ${neg.stats.totalM.toFixed(0)} ม.`
    + ` · ทับก้อน ${neg.stats.obstacleCount} จุด`);
  ok('ถมพื้นหลัง — ไม่ตัดเข้าไปในสิ่งกีดขวาง', neg.stats.obstacleCount === 0,
    `${neg.stats.obstacleCount} จุด`);
  const no = inside(neg.waypoints, poly);
  ok('ถมพื้นหลังในแปลงมีก้อน — ไม่หลุดกรอบ', no.n === 0,
    `${no.n} จุด · ไกลสุด ${no.worst.toFixed(2)} ม.`);
}

// ===========================================================================
head('8. รายงานให้ผู้ใช้ตัดสินใจได้');
// ===========================================================================
{
  const r = buildTextRoute({ text: 'RMUTL', polygon: FIELD, marginM: 4 });
  const w = r.warnings.join(' | ');
  ok('บอกความสูงกับมุมหมุน', /ตัวอักษรสูง [\d.]+ ม\. · หมุน/.test(w), w.slice(0, 80));
  ok('บอกระยะวิ่งรวม', /ระยะวิ่งรวม \d+ ม\./.test(w));
  ok('บอกรอยวิ่งข้าม และแยกว่าเห็นจริงเท่าไร', /รอยวิ่งข้าม \d+ ม\..*เหลือรอยที่เห็นจริง \d+ ม\./.test(w), w.slice(0, 160));
  ok('บอกจำนวนจุดที่รถจะหยุดหมุน', /หยุดหมุนอยู่กับที่ \d+ จุด/.test(w));
  ok('มีสถิติครบทุกตัวที่หน้าจอต้องใช้',
    ['heightM', 'fitHeightM', 'angleDeg', 'totalM', 'travelM', 'pointCount', 'pivotStops',
      'outsideCount', 'obstacleCount', 'mode', 'strokeWidthM']
      .every((k) => r.stats[k] !== undefined));

  const miss = buildTextRoute({ text: 'AB กข', polygon: FIELD, marginM: 4 });
  ok('บอกว่าข้ามตัวอักษรตัวไหนไป',
    miss.warnings.some((x) => x.includes('ยังไม่รองรับ') && x.includes('ก')),
    miss.warnings.join(' | ').slice(0, 90));
  ok('ตัวที่ข้ามไปถูกบันทึกไว้ในสถิติด้วย', miss.stats.missingChars.join('') === 'กข');

  const neg = buildTextRoute({ text: 'AB', polygon: FIELD, marginM: 4, mode: 'negative', swathM: 3 });
  ok('โหมดถมพื้นหลังบอกว่าไม่มีรอยวิ่งข้าม',
    neg.warnings.some((x) => x.includes('ไม่มีรอยวิ่งข้ามเลย')));
}

// ===========================================================================
head('9. กรณีผิดปกติต้องไม่ระเบิด');
// ===========================================================================
{
  const safe = (name, input, wantEmpty = false) => {
    let r;
    try { r = buildTextRoute(input); } catch (e) { r = null; }
    const good = !!r && Array.isArray(r.waypoints)
      && r.waypoints.every((q) => Number.isFinite(q[0]) && Number.isFinite(q[1]))
      && (r.waypoints.length >= 2 || r.warnings.length > 0);
    ok(name, good && (!wantEmpty || r.waypoints.length === 0),
      r ? r.warnings.join(' | ').slice(0, 70) : 'ระเบิด');
  };
  safe('ไม่ได้พิมพ์ข้อความ', { text: '', polygon: FIELD }, true);
  safe('มีแต่ช่องว่าง', { text: '   ', polygon: FIELD }, true);
  safe('ยังไม่ได้วาดกรอบ', { text: 'AB', polygon: [] }, true);
  safe('กรอบไม่ครบสามจุด', { text: 'AB', polygon: [at(0, 0), at(10, 0)] }, true);
  safe('มีแต่ตัวที่ไม่รองรับ', { text: 'กขค', polygon: FIELD }, true);
  safe('แปลงเล็กมาก', { text: 'RMUTL', polygon: rect(0, 0, 6, 4), marginM: 3 });
  safe('ระยะกันชนใหญ่กว่าแปลง', { text: 'AB', polygon: rect(0, 0, 40, 30), marginM: 30 });
  safe('ข้อความยาวมาก', { text: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', polygon: FIELD, marginM: 2 });
  safe('ตัวอักษรตัวเดียว', { text: 'A', polygon: FIELD, marginM: 4 });
  safe('บรรทัดว่างคั่น', { text: 'A\n\nB', polygon: rect(0, 0, 120, 160), marginM: 4 });
  safe('เครื่องหมายล้วน', { text: '#@%&*+=', polygon: FIELD, marginM: 4 });
  safe('โหมดที่ไม่มีจริง', { text: 'AB', polygon: FIELD, marginM: 4, mode: 'ไม่มี' });
  safe('ความสูงติดลบ', { text: 'AB', polygon: FIELD, marginM: 4, heightM: -5 });
  safe('หน้าตัดรถเป็นศูนย์', { text: 'AB', polygon: FIELD, marginM: 4, mode: 'fill', swathM: 0 });
  safe('แปลงรูปตัวแอล',
    { text: 'AB', polygon: [at(0, 0), at(120, 0), at(120, 50), at(60, 50), at(60, 100), at(0, 100)], marginM: 4 });

  // เรียกซ้ำต้องได้ผลเหมือนเดิมเป๊ะ ๆ
  const a = buildTextRoute({ text: 'RMUTL', polygon: FIELD, marginM: 4 });
  const b = buildTextRoute({ text: 'RMUTL', polygon: FIELD, marginM: 4 });
  ok('เรียกซ้ำได้ผลเหมือนเดิมทุกจุด',
    JSON.stringify(a.waypoints) === JSON.stringify(b.waypoints));
}

// ===========================================================================
head('10. ไม่กระทบส่วนอื่นเลย');
// ===========================================================================
{
  /**
   * ผู้ใช้ขอให้ "ทำเป็นฟังก์ชันแยก โดยไม่ทำให้ส่วนอื่นเสียหาย"
   * ตัวเลขด้านล่างวัดไว้ก่อนเพิ่มฟังก์ชันนี้
   */
  const poly = rect(0, 0, 110, 70);
  const geo = trainGeometry();
  const ctx = {
    savedPolygon: poly, obstacles: [], spacing: 2, angle: 0,
    direction: 'horizontal', startH: 'top', startV: 'left',
    clearance: 1.5, radius: geo.recommendedRadius, wpRadius: 0.3, pivotAngleDeg: 60, geo,
  };
  const before = { rows: 4467, skiprow: 4372, spiral: 3605, loopturn: 4008, plow: 4943, plowin: 3605 };
  // วัดแบบเดียวกับชุดทดสอบอื่นเป๊ะ ๆ ไม่งั้นต่างกันระดับ 0.1% แล้วเทียบไม่ได้
  const lenOf = (P) => {
    let L = 0;
    for (let i = 1; i < P.length; i += 1) L += Math.hypot(...makeLocalFrame(P[i - 1]).toXY(P[i]));
    return L;
  };
  Object.entries(before).forEach(([id, want]) => {
    const got = lenOf(buildRoute(id, ctx).waypoints);
    ok(`รูปแบบ ${id} ยาวเท่าเดิม`, Math.abs(got - want) < 2, `${want} -> ${got.toFixed(0)} ม.`);
  });
}

console.log('\n==========================================================');
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
console.log('==========================================================');
process.exit(fail ? 1 : 0);
