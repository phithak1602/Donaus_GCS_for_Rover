/**
 * เส้นทางรูปตัวอักษร — ให้รถวิ่งเป็นข้อความที่พิมพ์ไว้
 *
 * ภาพรวม
 * -----
 * รับข้อความกับกรอบพื้นที่ แล้วคืนเส้นทางที่รถวิ่งตามแล้วได้ตัวหนังสือจริง
 * ใช้ฟอนต์เส้นเดี่ยวใน strokeFont.js เป็นโครงตัวอักษร
 *
 *      พิมพ์ "RMUTL"  ->  จัดวางเป็นบรรทัด  ->  ย่อขยายให้พอดีแปลง
 *                     ->  หมุนตามแนวแปลง    ->  เลือกวิธีลงรอย
 *
 * ปัญหาที่ต้องแก้ก่อนอย่างอื่น: รถยกใบมีดไม่ได้
 * ------------------------------------------
 * เครื่องพล็อตเตอร์ยกปากกาข้ามไปตัวถัดไปได้ แต่รถตัดหญ้ายกใบมีดไม่ได้
 * ระยะที่วิ่งข้ามระหว่างเส้นจึงกลายเป็นรอยตัดพาดกลางตัวหนังสือ
 * (วัดกับ "RMUTL": วิ่งเปล่า 143 ม. จากทั้งหมด 730 ม. = 20%)
 *
 * จึงมีให้เลือกสามวิธี แต่ละวิธีแก้ปัญหานี้คนละแบบ
 *
 *   1. เส้นเดี่ยว (stroke)
 *      วิ่งตามโครงตัวอักษรตรง ๆ สั้นที่สุด เร็วที่สุด
 *      แต่มีรอยวิ่งเปล่าพาดให้เห็น
 *
 *   2. ถมตัวอักษร (fill)
 *      ขยายโครงเป็นแถบหนา แล้วถมข้างในด้วยแถวขนาน ตัวหนังสือหนาชัด
 *      รอยวิ่งเปล่ายังมี แต่กลืนไปกับตัวอักษรมากกว่าแบบแรก
 *
 *   3. ถมพื้นหลัง (negative)  ★ ได้ผลสวยที่สุด
 *      ตัดทั้งแปลง "ยกเว้น" ตัวอักษร ตัวหนังสือจึงเป็นหญ้าสูงที่ยังไม่ถูกตัด
 *      ไม่มีรอยวิ่งเปล่าเลยสักเส้น เพราะทุกที่ที่วิ่งคือที่ที่ต้องตัดอยู่แล้ว
 *      วิธีนี้คือวิธีที่คนทำลวดลายบนสนามหญ้าจริง ๆ ใช้กัน
 *
 * วิธีที่ 3 ส่งตัวอักษรเป็น "สิ่งกีดขวาง" ให้ตัววางเส้นทางเดิมของระบบ
 * จึงได้การเดินอ้อม การไม่หยุดหมุน และทุกอย่างที่ทำไว้แล้วมาฟรี ๆ
 *
 * ทุกอย่างในไฟล์นี้เป็นฟังก์ชันบริสุทธิ์ ไม่แตะ React และไม่แก้เส้นทางเดิม
 * ของระบบเลย ผลลัพธ์เอาไปใส่ผ่าน setRawWaypoints ได้ตรง ๆ
 */

import * as turf from '@turf/turf';

import { makeLocalFrame } from './geo.js';
import { inRing, distToRing } from './loopJoin.js';
import { roundPivotCorners } from './pivotTurns.js';
import {
  CAP_HEIGHT, glyphStrokes, glyphWidth, normalizeText, unsupportedChars,
} from './strokeFont.js';

const D2R = Math.PI / 180;

/** วิธีลงรอยที่เลือกได้ */
export const TEXT_MODES = [
  {
    id: 'stroke',
    name: 'เส้นเดี่ยว',
    blurb: 'วิ่งตามโครงตัวอักษรตรง ๆ — สั้นและเร็วที่สุด แต่มีรอยวิ่งข้ามให้เห็น',
  },
  {
    id: 'fill',
    name: 'ถมตัวอักษร',
    blurb: 'ตัดเป็นตัวหนังสือหนา ๆ — ชัดกว่าแบบเส้นเดี่ยว ใช้เวลามากกว่า',
  },
  {
    id: 'negative',
    name: 'ถมพื้นหลัง (เว้นตัวอักษร)',
    blurb: 'ตัดทั้งแปลงยกเว้นตัวอักษร — สวยที่สุด ไม่มีรอยวิ่งข้ามเลย',
  },
];

/** ค่าตั้งต้นของทุกตัวเลือก — ที่เดียวจบ จะได้ไม่กระจัดกระจาย */
export const TEXT_DEFAULTS = {
  mode: 'stroke',
  heightM: 0,             // 0 = ขยายให้พอดีพื้นที่เอง
  angleDeg: null,         // null = หมุนตามด้านที่ยาวที่สุดของแปลง
  marginM: 3,             // ระยะกันชนจากขอบแปลง
  letterSpacing: 0.16,    // เท่าของความสูงตัวอักษร (โครงเส้นบาง)
  letterGapM: 0,          // ช่องไฟที่อยากเห็นจริงในโหมดตัวหนา (0 = คิดให้เอง)
  lineSpacing: 1.55,      // เท่าของความสูงตัวอักษร
  align: 'center',        // left · center · right
  offsetM: [0, 0],        // เลื่อนจากจุดที่ระบบเลือกให้ (แนวข้อความ, ตั้งฉาก)
  pointSpacingM: 1.0,     // ความละเอียดของเส้นโค้ง
  cornerRadiusM: 0,       // 0 = ไม่ปัดมุม (ค่าเริ่มต้น — ตัวอักษรคมกว่า)
  pivotAngleDeg: 60,
  wpRadiusM: 0.3,
  strokeWidthM: 0,        // ความหนาเส้นตัวอักษร (0 = คิดให้จากความสูง)
  swathM: 1.0,            // หน้าตัดที่รถตัดได้ต่อรอบ
  avoidObstacles: true,   // ย่อขนาดลงถ้าตัวอักษรทับสิ่งกีดขวาง
  baselineJoin: true,     // เชื่อมตัวอักษรด้วยแถบที่เส้นฐาน
};

// ---------------------------------------------------------------------------
// 1. จัดวางข้อความในหน่วยของฟอนต์
// ---------------------------------------------------------------------------

/**
 * วางตัวอักษรทีละตัวเป็นบรรทัด แล้วคืนเส้นทั้งหมดในพิกัดของฟอนต์
 *
 * บรรทัดแรกอยู่ที่ y = 0 บรรทัดถัดไปลงล่างทีละ lineSpacing
 * ตัวที่ฟอนต์ไม่รู้จักจะถูกข้าม แล้วรายงานกลับไปให้ผู้ใช้เห็น
 */
function layoutText(text, opts, step) {
  const lines = normalizeText(text).split('\n');
  const gapX = opts.letterSpacing * CAP_HEIGHT;
  const gapY = opts.lineSpacing * CAP_HEIGHT;

  // รอบแรก: วัดความกว้างของแต่ละบรรทัดก่อน เพื่อจัดชิดซ้าย/กลาง/ขวา
  const widths = lines.map((ln) => {
    let x = 0;
    let n = 0;
    ln.split('').forEach((ch) => {
      const w = glyphWidth(ch);
      if (w == null) return;
      x += w + gapX;
      n += 1;
    });
    return n > 0 ? x - gapX : 0;
  });
  const maxW = Math.max(0, ...widths);

  const out = [];
  lines.forEach((ln, li) => {
    let x = 0;
    if (opts.align === 'center') x = (maxW - widths[li]) / 2;
    else if (opts.align === 'right') x = maxW - widths[li];
    const y = -li * gapY;
    const from = x;

    /**
     * แถบเชื่อมที่เส้นฐาน — วาดก่อนตัวอักษรทั้งบรรทัด
     *
     * รถยกใบมีดไม่ได้ รอยที่วิ่งข้ามระหว่างตัวอักษรจึงเห็นเสมอ  แทนที่จะ
     * ปล่อยให้เป็นเส้นทแยงพาดกลางตัวหนังสือ ให้ไปเดินบนเส้นฐานแล้วรอยนั้น
     * กลายเป็นแถบเดียวใต้ข้อความ ดูเหมือนตัวอักษรวางอยู่บนเส้น
     *
     * วาดแถบก่อนแล้วค่อยลงตัวอักษร รอยข้ามที่เกิดทีหลังจะทับแถบที่มีอยู่แล้ว
     * จึงไม่เพิ่มรอยใหม่ให้เห็น
     */
    /**
     * โหมดถมพื้นหลังไม่ต้องมีแถบนี้
     *
     * แถบเชื่อมมีไว้กลบรอยที่รถวิ่งข้ามระหว่างตัวอักษร แต่โหมดถมพื้นหลัง
     * ตัดทั้งแปลงอยู่แล้วจึงไม่มีรอยข้ามให้กลบ  ที่แย่กว่านั้นคือแถบนี้จะถูก
     * นับเป็น "ตัวอักษร" ไปด้วย แล้วเหลือหญ้าเป็นแถบยาวพาดใต้ข้อความทั้งแนว
     * กลบตัวหนังสือจนอ่านไม่ออก
     */
    const glyphs = ln.split('').filter((c) => glyphWidth(c) != null);
    if (opts.baselineJoin && opts.mode !== 'negative' && glyphs.length >= 2) {
      const to = x + glyphs.reduce((sum, c) => sum + glyphWidth(c) + gapX, 0) - gapX;
      out.push({ line: li, index: -1, ch: '─', pts: [[from, y], [to, y]] });
    }

    ln.split('').forEach((ch, ci) => {
      const g = glyphStrokes(ch, step);
      if (!g) return;
      const move = (pp) => pp.map(([px, py]) => [px + x, py + y]);
      g.strokes.forEach((pts, k) => {
        out.push({
          line: li,
          index: ci,
          ch,
          pts: move(pts),
          // "รอยที่เห็น" ของตัวอักษรตัวนี้ ตัดช่วงย้อนรอยออกแล้ว
          ink: k === 0 ? g.ink.map(move) : [],
        });
      });
      x += g.w + gapX;
    });
  });

  return { strokes: out, lineCount: lines.length };
}

// ---------------------------------------------------------------------------
// 2. หาแนวและตำแหน่งที่ควรวางข้อความ
// ---------------------------------------------------------------------------

/** ทิศของด้านที่ยาวที่สุดของแปลง (องศา ทวนเข็มจากทิศตะวันออก) */
function longestEdgeAngle(xy) {
  let best = 0;
  let bestLen = -1;
  for (let i = 0; i < xy.length; i += 1) {
    const a = xy[i];
    const b = xy[(i + 1) % xy.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L <= bestLen) continue;
    bestLen = L;
    let deg = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
    // ให้อ่านจากซ้ายไปขวาเสมอ ไม่ใช่กลับหัว
    if (deg > 90) deg -= 180;
    if (deg < -90) deg += 180;
    best = deg;
  }
  return best;
}

/** หมุนจุดรอบจุดกำเนิด */
const rot = (p, c, s) => [p[0] * c - p[1] * s, p[0] * s + p[1] * c];

/**
 * จุดที่จะลองวางข้อความ
 *
 * แปลงรูปเว้าอาจมีจุดศูนย์ถ่วงอยู่นอกแปลงเลยด้วยซ้ำ จึงไม่ยึดจุดเดียว
 * แล้วเลือกจุดที่ขยายตัวอักษรได้ใหญ่ที่สุด
 */
function centreCandidates(xy) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let sx = 0;
  let sy = 0;
  xy.forEach(([x, y]) => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    sx += x;
    sy += y;
  });
  return [
    [(minX + maxX) / 2, (minY + maxY) / 2],
    [sx / xy.length, sy / xy.length],
  ];
}

// ---------------------------------------------------------------------------
// 3. ตัวตรวจว่าจุดอยู่ในที่ที่วางตัวอักษรได้ไหม
// ---------------------------------------------------------------------------

/**
 * สร้างตัวตรวจ "อยู่ในแปลงโดยเว้นระยะขอบ และไม่ทับสิ่งกีดขวาง"
 *
 * ต่างจากตัวตรวจของรูปแบบเส้นทางอื่นตรงที่อันนี้ต้องการ "ระยะกันชน" เข้ามา
 * ด้านใน ไม่ใช่แค่ห้ามหลุดออกนอก เพราะตัวหนังสือที่ชิดขอบเกินไปดูไม่ดี
 */
function makeFitGuard(frame, polyLatLng, obstacles, clearanceM) {
  const fieldXY = polyLatLng.map((q) => frame.toXY(q));
  const blocks = [];
  (obstacles || []).forEach((o) => {
    const pts = o && o.points ? o.points : o;
    if (!pts || pts.length < 3) return;
    let ring = pts;
    try {
      const rg = pts.map((q) => [q[1], q[0]]);
      rg.push(rg[0]);
      const b = turf.buffer(turf.polygon([rg]), Math.max(0.01, clearanceM), { units: 'meters' });
      const g = b && (b.geometry || b);
      if (g && g.type === 'Polygon') ring = g.coordinates[0].map((c) => [c[1], c[0]]);
      else if (g && g.type === 'MultiPolygon') ring = g.coordinates[0][0].map((c) => [c[1], c[0]]);
    } catch (e) { /* ใช้รูปเดิมถ้าขยายไม่ได้ */ }
    blocks.push(ring.map((q) => frame.toXY(q)));
  });

  return {
    fieldXY,
    blocks,
    insideField: ([x, y], marginM) =>
      inRing(x, y, fieldXY) && distToRing(x, y, fieldXY) >= marginM,
    hitsObstacle: ([x, y]) => blocks.some((b) => inRing(x, y, b)),
  };
}

// ---------------------------------------------------------------------------
// 4. เรียงลำดับเส้นให้วิ่งเปล่าน้อยที่สุด
// ---------------------------------------------------------------------------

/**
 * เรียงลำดับเส้นภายในตัวอักษรเดียวกัน แล้วไล่ตัวอักษรตามลำดับที่อ่าน
 *
 * ทำไมไม่จัดใหม่ทั้งข้อความ
 * ----------------------
 * ถ้าปล่อยให้จัดอิสระทั้งข้อความ มันจะกระโดดข้ามไปมาระหว่างตัวอักษรคนละฝั่ง
 * ระยะรวมสั้นลงนิดหน่อย แต่ได้รอยวิ่งเปล่าพาดยาวกลางข้อความ ซึ่งแย่กว่ามาก
 * ไล่ตามลำดับที่อ่านจึงได้รอยวิ่งเปล่าสั้น ๆ อยู่ใกล้ ๆ กัน
 *
 * ภายในตัวอักษรเดียวกันเลือกได้อิสระ รวมถึงวิ่งกลับทางก็ได้
 */
function orderStrokes(strokes, gapY) {
  const groups = [];
  let cur = null;
  strokes.forEach((st) => {
    if (!cur || cur.line !== st.line || cur.index !== st.index) {
      cur = { line: st.line, index: st.index, items: [] };
      groups.push(cur);
    }
    cur.items.push(st);
  });

  /**
   * บรรทัดคู่ไล่ซ้ายไปขวา บรรทัดคี่ไล่ขวามาซ้าย
   *
   * ถ้าไล่ซ้ายไปขวาทุกบรรทัด พอจบบรรทัดหนึ่งต้องวิ่งทแยงยาวกลับไปเริ่ม
   * ที่ต้นบรรทัดถัดไป กลายเป็นรอยพาดยาวกลางข้อความ
   * ไล่สลับทางเหมือนการกวาดหญ้า รอยข้ามบรรทัดจึงสั้นลงเหลือแค่ระยะบรรทัด
   */
  groups.sort((a, b) => (a.line !== b.line
    ? a.line - b.line
    : (a.line % 2 === 0 ? a.index - b.index : b.index - a.index)));

  /**
   * ราคาของการย้ายข้ามตัวอักษร — คิดแบบเดินผ่านเส้นฐาน
   *
   * รถลงมาที่เส้นฐาน วิ่งตามเส้นฐาน แล้วไต่ขึ้นที่ตัวถัดไป จึงต้องคิดราคาแบบนี้
   * ไม่ใช่ระยะตรง ไม่งั้นจะเลือกจบตัวอักษรไว้ที่ยอดตัวแล้วต้องไต่ลงมายาว ๆ
   */
  const baseOf = (st) => -st.line * gapY;
  const viaBase = (from, fromBase, to, toBase) =>
    Math.abs(from[1] - fromBase) + Math.abs(from[0] - to[0]) + Math.abs(to[1] - toBase);

  /**
   * หาลำดับเส้นในตัวอักษรหนึ่งตัวที่ดีที่สุด โดยไล่ครบทุกความเป็นไปได้
   *
   * ตัวอักษรมีไม่เกินสี่เส้น จึงมีลำดับที่เป็นไปได้ไม่เกิน 4! x 2^4 = 384 แบบ
   * ไล่ให้ครบเร็วกว่าคิดสูตรฉลาด ๆ และได้คำตอบที่ดีที่สุดจริง
   *
   * ราคาที่คิด = ราคาเข้าตัวอักษร (ผ่านเส้นฐาน)
   *            + ระยะย้ายระหว่างเส้นในตัวเดียวกัน (ตรง ๆ เพราะสั้นอยู่แล้ว)
   *            + ความสูงของจุดจบเหนือเส้นฐาน (เพราะเดี๋ยวต้องไต่ลงมา)
   */
  const bestOrder = (items, from, fromBase, base) => {
    const n = items.length;
    const idx = items.map((_, i) => i);
    let best = null;
    const walk = (left, seq) => {
      if (!left.length) {
        let cost = 0;
        let here2 = from;
        let hereBase2 = fromBase;
        seq.forEach((e, k) => {
          const f = e.rev ? [...items[e.i].f].reverse() : items[e.i].f;
          cost += k === 0
            ? viaBase(here2, hereBase2, f[0], base)
            : Math.hypot(f[0][0] - here2[0], f[0][1] - here2[1]);
          here2 = f[f.length - 1];
          hereBase2 = base;
        });
        cost += Math.abs(here2[1] - base);
        if (!best || cost < best.cost) best = { cost, seq: seq.slice(), end: here2 };
        return;
      }
      left.forEach((i, k) => {
        const rest = left.slice(0, k).concat(left.slice(k + 1));
        [false, true].forEach((rev) => walk(rest, [...seq, { i, rev }]));
      });
    };
    if (n <= 4) walk(idx, []);
    if (!best) {
      // ตัวอักษรที่เส้นเยอะผิดปกติ ใช้วิธีเลือกใกล้สุดไปทีละเส้น
      const seq = [];
      const left = idx.slice();
      let here2 = from;
      let firstOne = true;
      while (left.length) {
        let bi = 0;
        let brev = false;
        let bd = Infinity;
        left.forEach((i, k) => {
          const f = items[i].f;
          [[f[0], false], [f[f.length - 1], true]].forEach(([p, rev]) => {
            const c = firstOne ? viaBase(here2, fromBase, p, base)
              : Math.hypot(p[0] - here2[0], p[1] - here2[1]);
            if (c < bd) { bd = c; bi = k; brev = rev; }
          });
        });
        const i = left.splice(bi, 1)[0];
        const f = brev ? [...items[i].f].reverse() : items[i].f;
        seq.push({ i, rev: brev });
        here2 = f[f.length - 1];
        firstOne = false;
      }
      best = { cost: 0, seq, end: here2 };
    }
    return best;
  };

  const out = [];
  let here = null;
  let hereBase = 0;
  groups.forEach((g) => {
    const base = baseOf(g.items[0]);
    const chosen = bestOrder(g.items, here || g.items[0].f[0], hereBase, base);
    chosen.seq.forEach(({ i, rev }) => {
      const st = g.items[i];
      out.push({
        ...st,
        pts: rev ? [...st.pts].reverse() : st.pts,
        f: rev ? [...st.f].reverse() : st.f,
      });
    });
    here = chosen.end;
    hereBase = base;
  });
  return out;
}

// ---------------------------------------------------------------------------
// 5. เปลี่ยนเส้นโครงเป็นแถบหนา
// ---------------------------------------------------------------------------

/**
 * ขยายเส้นโครงหนึ่งเส้นเป็นแถบหนา แล้วคืนเป็นรูปปิดที่ "ไม่มีรู"
 *
 * ทำไมต้องไม่มีรู
 * -------------
 * ตัว O เป็นเส้นปิดหนึ่งเส้น พอขยายเป็นแถบจะได้รูปวงแหวนซึ่งมีรูตรงกลาง
 * ตัววางเส้นทางของระบบรับสิ่งกีดขวางเป็นรูปตันเท่านั้น ถ้าส่งแค่ขอบนอกไป
 * ช่องว่างกลางตัว O จะไม่ถูกตัด แล้วตัว O จะกลายเป็นวงกลมตัน อ่านไม่ออก
 *
 * แก้ด้วยการผ่าเส้นออกเป็นท่อน ๆ จนแต่ละท่อนขยายแล้วไม่เหลือรู
 * (ตัว O ผ่าครึ่งได้เป็นแถบโค้งสองแถบ ซึ่งไม่มีรูแล้ว และช่องกลางยังเปิดอยู่)
 */
function thickenStroke(ptsXY, frame, widthM, depth = 0) {
  if (ptsXY.length < 2) return [];
  let feat;
  try {
    feat = turf.buffer(
      turf.lineString(ptsXY.map((p) => {
        const ll = frame.toLatLng(p);
        return [ll[1], ll[0]];
      })),
      widthM / 2,
      { units: 'meters' }
    );
  } catch (e) {
    return [];
  }
  const g = feat && (feat.geometry || feat);
  if (!g) return [];

  const hasHole = g.type === 'MultiPolygon'
    ? g.coordinates.some((poly) => poly.length > 1)
    : g.coordinates.length > 1;

  if (hasHole && depth < 3 && ptsXY.length >= 4) {
    const mid = Math.floor(ptsXY.length / 2);
    return [
      ...thickenStroke(ptsXY.slice(0, mid + 1), frame, widthM, depth + 1),
      ...thickenStroke(ptsXY.slice(mid), frame, widthM, depth + 1),
    ];
  }
  // ยังมีรูอยู่ก็เอาเฉพาะขอบนอก ดีกว่าคืนของที่ใช้ไม่ได้
  const co = g.type === 'MultiPolygon' ? g.coordinates : [g.coordinates];
  return co.map((poly) => poly[0].map((c) => frame.toXY([c[1], c[0]])));
}

/**
 * ผ่าเส้นออกเป็นท่อนที่เกือบตรง
 *
 * ใช้ตอนถมตัวอักษร — ถ้าถมทั้งตัวอักษรด้วยแถวแนวเดียว เส้นกวาดจะตัดผ่าน
 * ช่องว่างกลางตัวอักษร (เช่นช่องกลางตัว M) แล้วรถต้องวิ่งข้ามช่องนั้นทุกแถว
 *      (วัดครั้งแรก: วิ่งเปล่า 3140 ม. จากระยะลาก 4843 ม.)
 *
 * ผ่าเป็นท่อนตรงก่อนแล้วถมแต่ละท่อนด้วยแถวที่ "ขนานกับท่อนนั้น" แถวหนึ่งแถว
 * จะพาดยาวไปตามท่อนพอดี ไม่มีช่องให้ข้าม
 */
function splitRuns(pts, maxTurnDeg = 25) {
  const runs = [];
  let cur = [pts[0]];
  let acc = 0;
  for (let i = 1; i < pts.length; i += 1) {
    cur.push(pts[i]);
    if (i + 1 >= pts.length) break;
    const a = Math.atan2(pts[i][1] - pts[i - 1][1], pts[i][0] - pts[i - 1][0]);
    const b = Math.atan2(pts[i + 1][1] - pts[i][1], pts[i + 1][0] - pts[i][0]);
    let d = ((b - a) * 180) / Math.PI;
    d = ((d + 540) % 360) - 180;
    acc += Math.abs(d);
    if (acc >= maxTurnDeg) {
      runs.push(cur);
      cur = [pts[i]];
      acc = 0;
    }
  }
  if (cur.length >= 2) runs.push(cur);
  return runs.length ? runs : [pts];
}

/** ทิศเฉลี่ยของท่อน (เรเดียน) */
function runAngle(pts) {
  const a = pts[0];
  const b = pts[pts.length - 1];
  return Math.atan2(b[1] - a[1], b[0] - a[0]);
}

/**
 * ถมข้างในรูปด้วยแถวขนาน
 *
 * ใช้วิธีกวาดเส้นตัด (scanline) แบบคู่คี่ ซึ่งจัดการรูในรูปได้ถูกต้องเอง
 * แถวเรียงขนานกับแนวข้อความ รอยตัดทั้งข้อความจึงไปทางเดียวกันหมด ดูเป็นระเบียบ
 */
function fillRings(rings, spacingM, angleRad) {
  const c = Math.cos(-angleRad);
  const s = Math.sin(-angleRad);
  const rot0 = rings.map((r) => r.map((p) => rot(p, c, s)));
  let minY = Infinity;
  let maxY = -Infinity;
  rot0.forEach((r) => r.forEach(([, y]) => {
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }));
  if (!Number.isFinite(minY)) return [];

  /**
   * ต้องสลับทิศ "ทีละเส้นกวาด" ไม่ใช่ทีละท่อน
   *
   * เส้นกวาดหนึ่งเส้นอาจตัดรูปได้หลายท่อน (เช่นกลางตัว R ที่มีทั้งขาและวง)
   * ถ้าสลับทิศทีละท่อนแบบเรียงรวด ทิศจะเพี้ยนแล้วต้องวิ่งข้ามไปมาทั้งตัวอักษร
   *      (วัดครั้งแรก: วิ่งเปล่า 7062 ม. จากระยะลากแค่ 4843 ม.)
   */
  const rows = [];
  const step = Math.max(0.2, spacingM);
  let dir = 1;
  for (let y = minY + step / 2; y < maxY; y += step) {
    const xs = [];
    rot0.forEach((r) => {
      for (let i = 0, j = r.length - 1; i < r.length; j = i, i += 1) {
        const [x1, y1] = r[j];
        const [x2, y2] = r[i];
        if ((y1 > y) === (y2 > y)) continue;
        xs.push(x1 + ((x2 - x1) * (y - y1)) / (y2 - y1));
      }
    });
    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    const segs = [];
    for (let k = 0; k + 1 < xs.length; k += 2) {
      if (xs[k + 1] - xs[k] < 0.05) continue;
      segs.push([xs[k], xs[k + 1]]);
    }
    if (!segs.length) continue;
    if (dir < 0) segs.reverse();
    segs.forEach(([x0, x1]) => rows.push(dir > 0 ? [[x0, y], [x1, y]] : [[x1, y], [x0, y]]));
    dir = -dir;
  }
  const backTo = (p) => rot(p, Math.cos(angleRad), Math.sin(angleRad));
  return rows.map((r) => r.map(backTo));
}

/**
 * ตัดพื้นหลังโดยเว้นตัวอักษรไว้
 *
 * ทำไมต้องเขียนเอง ไม่ใช้ตัววางเส้นทางของระบบ
 * ------------------------------------------
 * ตัววางเส้นทางเดิมออกแบบมาสำหรับก้อนไม่กี่ก้อนที่รูปทรงเรียบ ๆ พอเจอ
 * ตัวอักษรแปดก้อนที่ขอบหยักและอยู่ชิดกัน ผลออกมาไม่ดีพอ
 *      แบ่งเซลล์  ตัวอักษรโดนตัดไป 12.3% · พื้นหลังเหลือหญ้า 14.7%
 *      แถวยาว     ตัวอักษรโดนตัดไป  3.1% · พื้นหลังเหลือหญ้า 12.0%
 * ตัวหนังสือจึงแหว่งและมีหญ้าเป็นหย่อม ๆ จนอ่านไม่ออก
 *
 * ตรงนี้ปัญหาง่ายกว่าที่ตัวเดิมต้องรับมือมาก เพราะแถวทุกแถวขนานกับแนวข้อความ
 * และตัวอักษรเป็นรูปปิดที่รู้ขอบชัดเจน จึงกวาดเส้นตัดเอาเองแบบคู่คี่
 * ได้ช่วงที่ต้องตัดแบบเป๊ะ ๆ ไม่มีทางล้ำตัวอักษร
 *
 * ลำดับการทำงาน (วิธีมาตรฐานชื่อ boustrophedon decomposition)
 *   1. เดินรอบขอบแปลงหนึ่งรอบ ให้ขอบแปลงถูกตัดจนสุด
 *   2. กวาดเส้นตัดทีละแถว ได้ช่วงที่ต้องตัดของแต่ละแถว
 *   3. ต่อช่วงที่อยู่แถวติดกันและมีช่วง x ทับกันเข้าเป็นกราฟ
 *   4. ไล่เก็บทีละช่วง โดยเดินอ้อมไปตามกราฟเสมอ ไม่ลากตรงข้ามตัวอักษร
 *   5. ช่องกลางตัว D O A ที่ถูกล้อมรอบ แวะเก็บตอนวิ่งผ่านปากทาง
 *
 * ผลที่วัดได้กับ "DONAUS" ในแปลง 230x85 ม. หน้าตัด 2.5 ม.
 *      ตัวอักษรโดนตัด 1.9% (เฉพาะทางเข้าช่องกลางตัวอักษรสี่ทาง)
 *      พื้นหลังเหลือหญ้า 6.4% ซึ่งเกาะอยู่ชิดขอบตัวอักษร ทำให้ตัวดูหนาขึ้น
 *      นิดเดียว ไม่ใช่หย่อมลอย ๆ กลางแปลง (หย่อมลอยเหลือแค่ 0.02%)
 *      จุดที่รถหยุดหมุนอยู่กับที่ 165 จุด (ก่อนแก้ 1057 จุด)
 * หน้าตัด 1 ม. ซึ่งเป็นกรณีที่ยากที่สุด เหลือ 419 จุด (ก่อนแก้ 1460 จุด)
 */
function mowAroundLetters(frame, polygon, letterRingsXY, obstacles, opts, angleRad) {
  const swath = Math.max(0.2, opts.swathM);
  const half = swath / 2;
  const c = Math.cos(-angleRad);
  const s = Math.sin(-angleRad);
  const toRot = (p) => rot(p, c, s);
  const back = (p) => rot(p, Math.cos(angleRad), Math.sin(angleRad));

  /** ย่อ/ขยายวงรอบเป็นเมตร */
  const grow = (ringXY, byM) => {
    try {
      const ll = ringXY.map((p) => {
        const q = frame.toLatLng(p);
        return [q[1], q[0]];
      });
      ll.push(ll[0]);
      const b = turf.buffer(turf.polygon([ll]), byM, { units: 'meters' });
      const g = b && (b.geometry || b);
      if (g && g.type === 'Polygon') return g.coordinates[0].map((q) => frame.toXY([q[1], q[0]]));
      if (g && g.type === 'MultiPolygon') {
        return g.coordinates[0][0].map((q) => frame.toXY([q[1], q[0]]));
      }
    } catch (e) { /* ทำไม่ได้ก็ใช้รูปเดิม */ }
    return ringXY;
  };

  // ขอบแปลงหดเข้ามาครึ่งหน้าตัด — ใบมีดจะได้ไม่ล้ำออกนอกแปลง
  const fieldRing = grow(polygon.map((q) => frame.toXY(q)), -half);
  /**
   * ตัวอักษรขยายออกครึ่งหน้าตัด
   *
   * เส้นทางที่ได้คือแนวกลางของรถ ขอบใบมีดอยู่ห่างออกไปครึ่งหน้าตัด
   * ถ้าไม่เผื่อไว้ ใบมีดจะกินขอบตัวอักษรเข้าไปทุกแถว
   */
  const keepOut = letterRingsXY.map((r) => grow(r, half));
  (obstacles || []).forEach((o) => {
    const pts = o && o.points ? o.points : o;
    if (!pts || pts.length < 3) return;
    keepOut.push(grow(pts.map((q) => frame.toXY(q)), half + (opts.clearanceM || 0)));
  });

  const fieldRot = fieldRing.map(toRot);
  const blockRot = keepOut.map((r) => r.map(toRot));

  let minY = Infinity;
  let maxY = -Infinity;
  fieldRot.forEach(([, y]) => {
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  });

  /** ช่วงที่เส้นกวาดพาดผ่านรูปหนึ่งรูป — กฎคู่คี่ */
  const spanAt = (ring, y) => {
    const xs = [];
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
      const [x1, y1] = ring[j];
      const [x2, y2] = ring[i];
      if ((y1 > y) === (y2 > y)) continue;
      xs.push(x1 + ((x2 - x1) * (y - y1)) / (y2 - y1));
    }
    xs.sort((a, b) => a - b);
    const out = [];
    for (let k = 0; k + 1 < xs.length; k += 2) out.push([xs[k], xs[k + 1]]);
    return out;
  };

  /**
   * ช่วงที่ต้องตัดของเส้นกวาดหนึ่งเส้น = ช่วงในแปลง ลบ ช่วงของตัวอักษรทีละวง
   *
   * ตรงนี้ห้ามใช้กฎคู่คี่รวมทุกวงรวดเดียว เพราะวงตัวอักษรมาจากการอ้วน
   * เส้นทีละท่อน วงของท่อนที่ต่อกันจึงซ้อนทับกันเอง กฎคู่คี่จะนับตรงที่
   * ซ้อนกันกลับเป็นพื้นหลัง แล้วรถจะวิ่งเข้าไปกลางตัวอักษร
   *      (วัดครั้งแรก: ตัวอักษรโดนตัดไป 22.4%)
   * ส่วนช่องว่างกลางตัว D O A ไม่ใช่วงของมันเอง แต่เป็นที่ที่ไม่มีวงไหนคลุม
   * การลบทีละวงจึงเหลือช่องว่างพวกนั้นไว้เป็นพื้นหลังให้ตัดโดยอัตโนมัติ
   */
  const segsAt = (y) => {
    let ivs = spanAt(fieldRot, y);
    blockRot.forEach((b) => {
      const cuts = spanAt(b, y);
      if (!cuts.length || !ivs.length) return;
      const next = [];
      ivs.forEach(([a0, a1]) => {
        let lo = a0;
        cuts.forEach(([c0, c1]) => {
          if (c1 <= lo || c0 >= a1) return;
          if (c0 > lo) next.push([lo, Math.min(c0, a1)]);
          lo = Math.max(lo, c1);
        });
        if (lo < a1) next.push([lo, a1]);
      });
      ivs = next;
    });
    return ivs
      .filter(([a, b]) => b - a >= swath * 0.3)   // แคบเกินกว่าจะวิ่งเข้าไป
      .map(([a, b]) => [a, b, y]);
  };

  const blocked = ([x, y]) => blockRot.some((b) => inRing(x, y, b));
  /** ลากตรงจาก a ไป b แล้วจะทับตัวอักษรกี่เมตร */
  const crossCost = (a, b) => {
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(2, Math.ceil(d / (swath * 0.4)));
    let hit = 0;
    for (let k = 0; k <= n; k += 1) {
      const p = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
      if (blocked(p)) hit += 1;
    }
    return (hit / (n + 1)) * d;
  };
  const clearLine = (a, b) => crossCost(a, b) === 0;

  const rows = [];
  for (let y = minY + half; y <= maxY - half + 1e-9; y += swath) {
    const sg = segsAt(y);
    if (sg.length) rows.push(sg);
  }
  // เส้นสุดท้ายให้ชิดขอบบน จะได้ไม่เหลือแถบหญ้าติดขอบ
  const lastY = maxY - half;
  if (rows.length && lastY - rows[rows.length - 1][0][2] > swath * 0.35) {
    const sg = segsAt(lastY);
    if (sg.length) rows.push(sg);
  }
  if (!rows.length) return { points: [], rowCount: 0, crossed: 0 };

  /**
   * ต่อช่วงที่อยู่แถวติดกันและมีช่วง x ทับกัน
   *
   * ทางเชื่อมที่เดินอยู่ในช่วงที่ทับกันนี้ไม่มีทางผ่านตัวอักษร เพราะทั้งสองช่วง
   * เป็นพื้นที่ที่ต้องตัดอยู่แล้ว และห่างกันแค่หนึ่งระยะแถว
   */
  const nodes = [];
  rows.forEach((sg, ri) => sg.forEach((seg) => {
    nodes.push({ id: nodes.length, ri, x0: seg[0], x1: seg[1], y: seg[2], adj: [] });
  }));
  const byRow = rows.map(() => []);
  nodes.forEach((n) => byRow[n.ri].push(n));
  /**
   * ต่อทั้งแถวติดกัน และแถวที่เว้นไปหนึ่งแถว
   *
   * ทำไมต้องมีทางข้ามแบบเว้นแถว
   * ------------------------
   * กลับตัวที่ปลายแถวคือหักศอกสองมุมติดกัน ห่างกันแค่หนึ่งหน้าตัดรถ
   * ส่วนโค้งที่ปัดมุมได้จึงเล็กมาก และถ้าหน้าตัดแคบ (1 ม.) จะเล็กจนวางจุด
   * ให้ห่างเกิน WP_RADIUS ไม่ได้เลย ปัดไม่ได้ รถก็หยุดหมุนทุกปลายแถว
   *      (วัดกับ "DONAUS" หน้าตัด 1 ม. : หยุดหมุน 1460 จุดจาก 1777 จุด)
   * ถ้าเว้นไปตัดแถวเว้นแถว ระยะกลับตัวเป็นสองเท่า ส่วนโค้งใหญ่ขึ้นเท่าตัว
   * ปัดมุมได้จริง แล้วค่อยวนกลับมาเก็บแถวที่เว้นไว้ขากลับ
   * เป็นวิธีเดียวกับรูปแบบ "ข้ามแถวสลับ" ในฟังก์ชันลดจุดหยุดหมุน
   *
   * แต่การเว้นแถวก็ต้องวิ่งเพิ่มราว 9% จึงทำเฉพาะตอนที่จำเป็นจริง ๆ
   * เกณฑ์: ส่วนโค้งที่ปลายแถวยาว (pi/2)(หน้าตัด/2) ซอยเป็นสองช่วงแล้วแต่ละช่วง
   * ต้องยาวเกิน WP_RADIUS x 1.5 ไม่งั้นบอร์ดถือว่าถึงพร้อมกันแล้วข้ามจุด
   *      หน้าตัดต่ำกว่า WP_RADIUS x 4 (0.3 -> 1.2 ม.) = ปัดมุมไม่ได้ ต้องเว้นแถว
   */
  const wpR = opts.wpRadiusM > 0 ? opts.wpRadiusM : 0.3;
  const skipRows = swath < wpR * 4;
  const link = (a, b, skip) => {
    const lo = Math.max(a.x0, b.x0);
    const hi = Math.min(a.x1, b.x1);
    if (hi - lo < swath * 0.25) return;
    const mid = (lo + hi) / 2;
    if (!clearLine([mid, a.y], [mid, b.y])) return;
    a.adj.push({ to: b.id, lo, hi, mid, skip });
    b.adj.push({ to: a.id, lo, hi, mid, skip });
  };
  for (let ri = 0; ri + 1 < rows.length; ri += 1) {
    byRow[ri].forEach((a) => byRow[ri + 1].forEach((b) => link(a, b, false)));
  }
  if (skipRows) {
    for (let ri = 0; ri + 2 < rows.length; ri += 1) {
      byRow[ri].forEach((a) => byRow[ri + 2].forEach((b) => link(a, b, true)));
    }
  }

  /**
   * ข้ามไปแถวถัดไปตรงไหนดี — ตรงที่ใกล้จุดที่ยืนอยู่ที่สุด
   *
   * ตอนแรกตรึงไว้ที่กึ่งกลางช่วงที่สองแถวทับกัน ซึ่งพังมากในแถวที่พาดยาว
   * ทั้งแปลง เพราะพอวิ่งจบแถวที่ปลายด้านหนึ่ง ต้องย้อนกลับมากลางแปลงเพื่อ
   * ขึ้นแถวถัดไป แล้วย้อนไปสุดปลายอีกที เสียเที่ยวเปล่าเกือบเท่าตัว
   *      (วัดกับ "DONAUS": วิ่งรวม 13194 ม. ทั้งที่รอยจริงราว 6500 ม.)
   */
  const edgeX = (e, fromX, ay, by) => {
    const x = Math.min(e.hi, Math.max(e.lo, fromX));
    if (Math.abs(x - e.mid) < 1e-9) return e.mid;
    return clearLine([x, ay], [x, by]) ? x : e.mid;   // ตรงกลางตรวจไว้แล้วตอนสร้างกราฟ
  };

  /**
   * ระยะวิ่งที่สั้นที่สุดจากช่วงที่ยืนอยู่ ไปยังทุกช่วงที่เหลือ
   *
   * ตอนแรกใช้การค้นตามความกว้าง ซึ่งได้ทางที่ "ข้ามแถวน้อยที่สุด" แต่ไม่สนว่า
   * ต้องเลื่อนไปตามแถวไกลแค่ไหน เลยได้ทางอ้อมที่วิ่งเปล่ายาวมาก
   *      (วัดกับ "DONAUS": วิ่งรวม 15353 ม. ทั้งที่รอยจริงแค่ราว 6500 ม.)
   * จึงเปลี่ยนมาคิดค่าวิ่งจริง คือระยะเลื่อนตามแถว บวกระยะข้ามไปแถวถัดไป
   */
  const dijkstraFrom = (fromId, fromX) => {
    const dist = new Array(nodes.length).fill(Infinity);
    const arrX = new Array(nodes.length).fill(0);
    const prev = new Array(nodes.length).fill(null);
    const seen = new Array(nodes.length).fill(false);
    dist[fromId] = 0;
    arrX[fromId] = fromX;
    for (;;) {
      let u = -1;
      let bd = Infinity;
      for (let i = 0; i < nodes.length; i += 1) {
        if (!seen[i] && dist[i] < bd) { bd = dist[i]; u = i; }
      }
      if (u < 0) break;
      seen[u] = true;
      nodes[u].adj.forEach((e) => {
        const x = Math.min(e.hi, Math.max(e.lo, arrX[u]));
        const d = dist[u] + Math.abs(x - arrX[u]) + swath;
        if (d < dist[e.to]) {
          dist[e.to] = d;
          arrX[e.to] = x;
          prev[e.to] = { from: u, e };
        }
      });
    }
    return { dist, prev };
  };

  // ---- เดินรอบขอบแปลงหนึ่งรอบก่อน ----
  const path = [];
  let lastRot = null;                    // จุดล่าสุดในพิกัดที่หมุนแล้ว
  const pushRot = (p) => {
    const q = back(p);
    const last = path[path.length - 1];
    lastRot = [p[0], p[1]];
    if (last && Math.hypot(last[0] - q[0], last[1] - q[1]) < 1e-6) return;
    path.push(q);
  };
  /**
   * ย้ายปลายแถวมาที่จุดข้ามเลย แทนที่จะวิ่งเลยไปแล้วถอยกลับนิดเดียว
   *
   * จุดข้ามบางทีต้องร่นเข้ามาจากปลายแถวเล็กน้อย เพราะปลายแถวติดขอบตัวอักษร
   * พอดีจนลากขึ้นตรงนั้นไม่ได้  ถ้าปล่อยไว้รถจะวิ่งไปสุดปลาย ถอยกลับครึ่งเมตร
   * แล้วค่อยขึ้นแถวถัดไป กลายเป็นมุมกลับหลังหันที่ปลายทุกแถว
   *      (วัดกับ "DONAUS": 50 จุดจากทั้งหมด 292 จุดเป็นแบบนี้)
   * ครึ่งเมตรที่หายไปใบมีดกินถึงอยู่แล้ว เพราะใบมีดกว้างกว่านั้นมาก
   */
  const trimTo = (x, y) => {
    if (lastRot && Math.abs(lastRot[1] - y) < 1e-6 && path.length) {
      path[path.length - 1] = back([x, y]);
      lastRot = [x, y];
      return;
    }
    pushRot([x, y]);
  };
  fieldRot.forEach(pushRot);
  pushRot(fieldRot[0]);

  /**
   * แบ่งกลุ่มพื้นที่ที่เดินถึงกันได้
   *
   * พื้นหลังส่วนใหญ่เป็นกลุ่มเดียวกันหมด แต่ช่องกลางตัว D O A ถูกเส้นตัวอักษร
   * ล้อมรอบสนิท จึงแยกเป็นกลุ่มของตัวเองที่เดินเข้าไปไม่ได้ถ้าไม่ข้ามตัวอักษร
   */
  const compOf = new Array(nodes.length).fill(-1);
  const comps = [];
  nodes.forEach((n) => {
    if (compOf[n.id] >= 0) return;
    const id = comps.length;
    const q = [n.id];
    compOf[n.id] = id;
    for (let k = 0; k < q.length; k += 1) {
      nodes[q[k]].adj.forEach((e) => {
        if (compOf[e.to] < 0) { compOf[e.to] = id; q.push(e.to); }
      });
    }
    comps.push(q);
  });
  let mainId = 0;
  comps.forEach((list, i) => { if (list.length > comps[mainId].length) mainId = i; });

  // ---- ไล่เก็บทีละช่วง ----
  /**
   * ส่วนที่ยังไม่ได้ตัดของแต่ละช่วง
   *
   * เก็บเป็นช่วง x ไม่ใช่แค่ "ตัดแล้ว/ยังไม่ตัด" เพราะรถอาจโผล่เข้ากลางแถว
   * ถ้าบังคับให้ตัดทั้งแถวในทีเดียว รถต้องวิ่งไปสุดปลายหนึ่งแล้วถอยกลับ
   * เกิดมุม 180° ที่ ArduPilot สั่งหยุดหมุนอยู่กับที่ และปัดมุมไม่ได้ด้วย
   *      (วัดกับ "DONAUS": 300 จุดจาก 355 จุดที่เหลือ เป็นมุมกลับหลังหันแบบนี้)
   * ให้วิ่งไปทางที่ยาวกว่าแล้วเหลืออีกฝั่งไว้เก็บทีหลังแทน มุมจึงเหลือแค่ 90°
   */
  const rest = new Map();
  nodes.forEach((n) => rest.set(n.id, [n.x0, n.x1]));
  let crossed = 0;
  let cur = null;
  let hereX = 0;

  /** วิ่งเก็บช่วงหนึ่งช่วง เข้าทางปลายที่ใกล้กว่า (หรือปลายที่บังคับไว้) */
  const runSeg = (n, fromX) => {
    const span = rest.get(n.id) || [n.x0, n.x1];
    const from = Math.min(span[1], Math.max(span[0], fromX));
    // เข้ากลางท่อน — วิ่งไปทางที่ยาวกว่า เหลืออีกฝั่งไว้เก็บรอบหน้า
    const to = from - span[0] >= span[1] - from ? span[0] : span[1];
    pushRot([from, n.y]);
    pushRot([to, n.y]);
    const lo = Math.min(from, to);
    const hi = Math.max(from, to);
    if (lo - span[0] > swath * 0.5) rest.set(n.id, [span[0], lo]);
    else if (span[1] - hi > swath * 0.5) rest.set(n.id, [hi, span[1]]);
    else rest.delete(n.id);
    cur = n;
    hereX = to;
  };

  /** เดินตามทางที่ dijkstraFrom หาไว้ (วิ่งทับพื้นที่ที่ตัดแล้ว ไม่เกิดรอยใหม่) */
  const driveChain = (prev, toId) => {
    const chain = [];
    let u = toId;
    while (prev[u]) { chain.push({ node: u, e: prev[u].e }); u = prev[u].from; }
    chain.reverse();
    let node = cur;
    chain.forEach((st) => {
      const nx = nodes[st.node];
      const x = edgeX(st.e, hereX, node.y, nx.y);
      pushRot([x, node.y]);
      pushRot([x, nx.y]);
      node = nx;
      hereX = x;
    });
    cur = node;
  };

  /** ย้ายไปยืนที่ช่วงอื่นในกลุ่มเดียวกัน */
  const glideTo = (target, targetX) => {
    const { prev } = dijkstraFrom(cur.id, hereX);
    driveChain(prev, target.id);
    pushRot([targetX, target.y]);
    cur = target;
    hereX = targetX;
  };

  /**
   * ปากทางเข้าช่องที่ถูกล้อมรอบ
   *
   * ช่องกลางตัว D O A เป็นพื้นหลังที่ต้องตัด ไม่งั้นตัวอักษรจะกลายเป็นก้อนทึบ
   * อ่านไม่ออก แต่จะเข้าไปได้ก็ต้องข้ามเส้นตัวอักษร เลี่ยงไม่ได้จริง ๆ
   * จึงทำให้เสียหายน้อยที่สุดสองชั้น
   *   · เลือกทางข้ามที่ทับตัวอักษรสั้นที่สุด คือตั้งฉากตรงที่เส้นบางที่สุด
   *   · ขากลับวิ่งทับรอยขาเข้า จึงเสียแค่ทางเดียวต่อหนึ่งช่อง ไม่ใช่สองทาง
   *      (ก่อนแก้: เลือกช่วงที่ใกล้ที่สุด ได้ทางข้ามยาว 84 ม. ทับตัวอักษร 27 ม.)
   */
  const doorOf = new Map();       // id ของช่วงในกลุ่มหลัก -> ปากทางเข้าช่อง
  comps.forEach((list, ci) => {
    if (ci === mainId) return;
    let best = null;
    list.forEach((id) => {
      const n = nodes[id];
      [n.ri - 1, n.ri, n.ri + 1].forEach((ri) => {
        (byRow[ri] || []).forEach((a) => {
          if (compOf[a.id] !== mainId) return;
          [[a.x1, n.x0], [a.x0, n.x1]].forEach(([ax, bx]) => {
            const cost = crossCost([ax, a.y], [bx, n.y]);
            if (!best || cost < best.cost) best = { cost, a, ax, n, bx };
          });
        });
      });
    });
    if (best) doorOf.set(best.a.id, best);
  });

  /**
   * ข้ามขึ้นแถวถัดไปตรงปลายท่อนไว้ก่อน
   *
   * ถ้าโผล่เข้ากลางท่อน รถต้องวิ่งไปสุดปลายหนึ่งแล้วถอยกลับ เกิดมุม 180°
   * ที่ ArduPilot สั่งหยุดหมุนอยู่กับที่ แล้วปัดมุมก็ไม่ได้เพราะมันหักกลับสนิท
   * เข้าทางปลายท่อนแทน ระยะรวมเท่ากันเป๊ะ (ที่วิ่งเพิ่มบนแถวเดิม เท่ากับที่
   * ไม่ต้องย้อนบนแถวใหม่) แต่ได้มุม 90° สองมุมแทนมุมกลับหลังหันหนึ่งมุม
   *      (วัดกับ "DONAUS": มุมกลับหลังหัน 300 -> 12 จุด)
   */
  const crossX = (e, lo, hi, ay, by) => {
    const span = rest.get(e.to) || [lo, hi];
    /**
     * ต้องร่นเข้ามาจากปลายท่อนนิดหนึ่ง
     *
     * ปลายท่อนคือขอบตัวอักษรพอดี เส้นที่ลากขึ้นตรงนั้นเลยนับว่า "ทับตัวอักษร"
     * แล้วตกไปใช้ทางสำรองที่กลางท่อน ซึ่งพารถกลับไปเข้ากลางแถวเหมือนเดิม
     */
    const inset = Math.min(swath * 0.2, (span[1] - span[0]) / 4);
    const near = Math.abs(span[0] - hereX) <= Math.abs(span[1] - hereX) ? 0 : 1;
    const far = 1 - near;
    const at = (i) => span[i];
    const inAt = (i) => (i === 0 ? span[0] + inset : span[1] - inset);
    const cands = [at(near), inAt(near), at(far), inAt(far)]
      .filter((x) => x >= lo - 1e-6 && x <= hi + 1e-6);
    for (const x of cands) {
      if (clearLine([x, ay], [x, by])) return x;
    }
    return edgeX(e, hereX, ay, by);
  };

  /** เก็บทุกช่วงในกลุ่มเดียวแบบงูเลื้อย */
  const mowComponent = (start, startX) => {
    runSeg(start, startX);
    for (;;) {
      /**
       * วิ่งผ่านปากทางเข้าช่องพอดี — แวะเก็บเลย
       *
       * ตอนแรกเก็บช่องพวกนี้ทีหลังตอนวิ่งจบทั้งแปลง ต้องย้อนกลับมาไกลมาก
       * แค่สี่ช่องกินระยะไป 1658 ม. ทั้งที่เนื้อที่จริงรวมกันไม่ถึง 200 ม.
       */
      const door = doorOf.get(cur.id);
      if (door && rest.has(door.n.id)) {
        pushRot([door.ax, door.a.y]);
        pushRot([door.bx, door.n.y]);
        crossed += 1;
        mowComponent(door.n, door.bx);
        glideTo(door.n, door.bx);        // กลับมายืนที่ปากทาง
        pushRot([door.ax, door.a.y]);    // ออกทางเดิม ไม่เกิดรอยใหม่
        cur = door.a;
        hereX = door.ax;
        continue;
      }
      // เพื่อนบ้านแถวติดกันที่ยังไม่เก็บ — เลี้ยวไปได้เลย
      let next = null;
      let via = 0;
      let bd = Infinity;
      let bs = false;
      cur.adj.forEach((e) => {
        const span = rest.get(e.to);
        if (!span) return;
        // จุดข้ามต้องอยู่ทั้งในช่วงที่สองแถวทับกัน และในส่วนที่แถวนั้นยังไม่ถูกตัด
        const lo = Math.max(e.lo, span[0]);
        const hi = Math.min(e.hi, span[1]);
        if (hi - lo < swath * 0.2) return;
        const x = crossX(e, lo, hi, cur.y, nodes[e.to].y);
        const d = Math.abs(x - hereX);
        // เว้นแถวมาก่อนเสมอ ต่อให้ต้องเลื่อนไปตามแถวไกลกว่า เพราะได้มุมกลับตัวที่กว้างกว่า
        if (e.skip !== bs ? e.skip : d < bd) { bd = d; bs = !!e.skip; next = nodes[e.to]; via = x; }
      });
      if (next) {
        if (Math.abs(via - hereX) < swath * 0.5) trimTo(via, cur.y);
        else pushRot([via, cur.y]);
        pushRot([via, next.y]);
        runSeg(next, via);
        continue;
      }
      // หมดเพื่อนบ้าน — หาช่วงที่ "วิ่งไปถึงสั้นที่สุด" ในกลุ่มเดียวกัน
      const { dist, prev } = dijkstraFrom(cur.id, hereX);
      let target = -1;
      let bestD = Infinity;
      comps[compOf[cur.id]].forEach((id) => {
        if (!rest.has(id) || dist[id] >= bestD) return;
        bestD = dist[id];
        target = id;
      });
      if (target < 0) return;
      driveChain(prev, target);
      runSeg(nodes[target], hereX);
    }
  };

  // เริ่มจากช่วงที่ใกล้จุดจบของรอบขอบแปลงที่สุด
  const endOfLap = fieldRot[0];
  let first = nodes[comps[mainId][0]];
  let firstD = Infinity;
  comps[mainId].forEach((id) => {
    const n = nodes[id];
    const d = Math.min(
      Math.hypot(n.x0 - endOfLap[0], n.y - endOfLap[1]),
      Math.hypot(n.x1 - endOfLap[0], n.y - endOfLap[1]),
    );
    if (d < firstD) { firstD = d; first = n; }
  });
  mowComponent(first, Math.abs(first.x0 - endOfLap[0]) <= Math.abs(first.x1 - endOfLap[0])
    ? first.x0 : first.x1);

  // เก็บตก เผื่อบางช่องเดินไม่ผ่านปากทางระหว่างทาง
  doorOf.forEach((door) => {
    if (!rest.has(door.n.id)) return;
    glideTo(door.a, door.ax);
    pushRot([door.bx, door.n.y]);
    crossed += 1;
    mowComponent(door.n, door.bx);
    glideTo(door.n, door.bx);
    pushRot([door.ax, door.a.y]);
    cur = door.a;
    hereX = door.ax;
  });

  return { points: path, rowCount: nodes.length, crossed };
}


// 6. ตัวหลัก
// ---------------------------------------------------------------------------

/** ความยาวของแนวหลายจุดในพิกัด XY */
const lenXY = (pts) => {
  let L = 0;
  for (let i = 1; i < pts.length; i += 1) {
    L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  }
  return L;
};

/**
 * สร้างเส้นทางรูปตัวอักษร
 *
 * คืน { waypoints, warnings, stats, letterRings }
 *   waypoints   : [[lat, lng], ...] เอาไปใส่ setRawWaypoints ได้ตรง ๆ
 *   letterRings : รูปตัวอักษรเป็น lat/lng — เอาไปวาดพรีวิวบนแผนที่ได้
 *   stats       : ตัวเลขที่ผู้ใช้ต้องรู้ก่อนกดส่งขึ้นรถ
 */
export function buildTextRoute(input = {}) {
  const opts = { ...TEXT_DEFAULTS, ...input };
  const warnings = [];
  const polygon = opts.polygon || [];
  const text = String(opts.text == null ? '' : opts.text);
  const mode = TEXT_MODES.some((m) => m.id === opts.mode) ? opts.mode : 'stroke';

  if (!text.trim()) return { waypoints: [], warnings: ['ยังไม่ได้พิมพ์ข้อความ'], stats: null };
  if (polygon.length < 3) return { waypoints: [], warnings: ['ต้องวาดกรอบพื้นที่ก่อน'], stats: null };

  const missing = unsupportedChars(text);
  if (missing.length) {
    warnings.push(`ข้ามตัวอักษรที่ยังไม่รองรับ ${missing.length} ตัว: ${missing.join(' ')} `
      + '— ฟอนต์นี้มี A-Z 0-9 และเครื่องหมายพื้นฐาน (ตัวพิมพ์เล็กจะกลายเป็นพิมพ์ใหญ่)');
  }

  const frame = makeLocalFrame(polygon[0]);
  const polyXY = polygon.map((q) => frame.toXY(q));
  const angleDeg = opts.angleDeg == null ? longestEdgeAngle(polyXY) : Number(opts.angleDeg);
  const ang = angleDeg * D2R;
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);

  /**
   * จัดวางหยาบ ๆ ก่อน เพื่อรู้ขนาดกล่องข้อความ
   *
   * โหมดตัวหนาต้องจัดวางซ้ำได้ เพราะช่องไฟที่ต้องเว้นขึ้นกับความหนาเส้น
   * ซึ่งขึ้นกับความสูง ซึ่งขึ้นกับว่ากล่องข้อความกว้างแค่ไหน — วนกันอยู่
   */
  let layoutOpts = opts;
  let rough = layoutText(text, layoutOpts, 0.5);
  if (!rough.strokes.length) {
    return { waypoints: [], warnings: [...warnings, 'ไม่มีตัวอักษรที่วาดได้เลย'], stats: null };
  }
  let boxCx = 0;
  let boxCy = 0;
  let boxW = 1;
  let boxH = 1;
  const measure = () => {
    let bx0 = Infinity;
    let by0 = Infinity;
    let bx1 = -Infinity;
    let by1 = -Infinity;
    rough.strokes.forEach((st) => st.pts.forEach(([x, y]) => {
      if (x < bx0) bx0 = x;
      if (x > bx1) bx1 = x;
      if (y < by0) by0 = y;
      if (y > by1) by1 = y;
    }));
    boxCx = (bx0 + bx1) / 2;
    boxCy = (by0 + by1) / 2;
    boxW = Math.max(1e-6, bx1 - bx0);
    boxH = Math.max(1e-6, by1 - by0);
  };
  measure();
  /** จัดวางใหม่ด้วยช่องไฟใหม่ (หน่วย: เท่าของความสูงตัวอักษร) */
  const relayout = (spacing) => {
    layoutOpts = { ...opts, letterSpacing: spacing };
    rough = layoutText(text, layoutOpts, 0.5);
    measure();
  };

  const guard = makeFitGuard(frame, polygon, opts.obstacles, opts.clearanceM || 0);

  /** ตัวแปลงพิกัดจากหน่วยฟอนต์ไปเป็นพิกัด XY บนแผนที่ */
  const xform = (scale, centre) => (fx, fy) => {
    const dx = (fx - boxCx) * scale;
    const dy = (fy - boxCy) * scale;
    return [
      centre[0] + dx * ca - dy * sa + opts.offsetM[0] * ca - opts.offsetM[1] * sa,
      centre[1] + dx * sa + dy * ca + opts.offsetM[0] * sa + opts.offsetM[1] * ca,
    ];
  };

  /** วางข้อความที่สเกลและจุดกึ่งกลางที่กำหนด — เก็บพิกัดหน่วยฟอนต์ไว้ด้วย */
  const place = (scale, centre, strokes) => {
    const m = xform(scale, centre);
    return strokes.map((st) => ({
      ...st,
      f: st.pts,
      pts: st.pts.map(([fx, fy]) => m(fx, fy)),
      ink: (st.ink || []).map((pp) => pp.map(([fx, fy]) => m(fx, fy))),
    }));
  };

  const fits = (placed, withObstacles, margin) => placed.every((st) => st.pts.every((p) =>
    guard.insideField(p, margin) && (!withObstacles || !guard.hitsObstacle(p))));

  /** สเกลที่ใหญ่ที่สุดที่ยังพอดี — ค้นแบบแบ่งครึ่ง */
  const scaleFor = (centre, withObstacles, margin) => {
    let hi = 0;
    const upper = 400 / Math.max(boxW, boxH);
    for (let s = upper; s > 1e-4; s /= 1.6) {
      if (fits(place(s, centre, rough.strokes), withObstacles, margin)) { hi = s; break; }
    }
    if (!hi) return 0;
    let lo = hi;
    hi *= 1.6;
    for (let i = 0; i < 22; i += 1) {
      const mid = (lo + hi) / 2;
      if (fits(place(mid, centre, rough.strokes), withObstacles, margin)) lo = mid;
      else hi = mid;
    }
    return lo;
  };

  const wantAvoid = opts.avoidObstacles && guard.blocks.length > 0;
  const centres = centreCandidates(polyXY);
  try {
    const ring = polygon.map((q) => [q[1], q[0]]);
    ring.push(ring[0]);
    const p = turf.pointOnFeature(turf.polygon([ring]));
    if (p) centres.push(frame.toXY([p.geometry.coordinates[1], p.geometry.coordinates[0]]));
  } catch (e) { /* ไม่มีก็ไม่เป็นไร */ }

  let avoided = wantAvoid;
  const solveFit = (margin) => {
    let b = { scale: 0, centre: centres[0] };
    centres.forEach((c) => {
      const s = scaleFor(c, wantAvoid, margin);
      if (s > b.scale) b = { scale: s, centre: c };
    });
    if (wantAvoid && b.scale * CAP_HEIGHT < 3) {
      let alt = { scale: 0, centre: centres[0] };
      centres.forEach((c) => {
        const s = scaleFor(c, false, margin);
        if (s > alt.scale) alt = { scale: s, centre: c };
      });
      if (alt.scale > b.scale) {
        b = alt;
        avoided = false;
      }
    }
    return b;
  };
  /**
   * โหมดที่ตัวอักษรหนา ต้องเผื่อครึ่งความหนาไว้ด้วย
   *
   * ที่คำนวณให้พอดีคือ "โครงกระดูก" ของตัวอักษร พอเอาไปขยายเป็นแถบหนา
   * ขอบตัวอักษรจะยื่นออกไปอีกครึ่งความหนา  ตัวอักษรสูง 82 ม. หนา 11.7 ม.
   * จึงยื่นเลยขอบแปลงไป 1.9 ม. แล้วเส้นทางตามออกไปด้วย
   *      (วัดครั้งแรก: 114 จุดหลุดกรอบ ไกลสุด 4.8 ม.)
   *
   * แต่ความหนาคิดจากความสูง ซึ่งคิดจากที่ว่างที่เหลือ จึงต้องวนหาไม่กี่รอบ
   * ให้ลงตัว
   */
  let best = solveFit(opts.marginM);
  let extraMargin = 0;
  let spacing = opts.letterSpacing;
  let gapM = 0;
  for (let it = 0; it < 6 && mode !== 'stroke'; it += 1) {
    const h = opts.heightM > 0 ? opts.heightM : best.scale * CAP_HEIGHT;
    const w = opts.strokeWidthM > 0 ? opts.strokeWidthM : Math.max(opts.swathM, h / 7);
    const need = w / 2 + (mode === 'negative' ? Math.max(0.4, opts.swathM / 2) : 0);
    /**
     * ช่องไฟของโหมดถมพื้นหลัง ต้องเผื่อความหนาเส้นเข้าไปด้วย
     *
     * ค่า letterSpacing เว้นช่องระหว่าง "โครงเส้นบาง" ของตัวอักษร พอเอาไป
     * ขยายเป็นแถบหนา ขอบตัวอักษรยื่นออกข้างละครึ่งความหนา ช่องที่เหลือจึงหด
     * ลงเท่ากับความหนาทั้งเส้น
     *      ตัวสูง 37 ม. หนา 7.8 ม. · ช่องไฟตั้งไว้ 5.9 ม. · เหลือจริง -1.9 ม.
     * ตัวหนังสือเลยติดกันเป็นพืด อ่านแยกตัวไม่ออก จึงต้องบวกความหนากลับเข้าไป
     */
    let want = opts.letterSpacing;
    if (mode === 'negative') {
      gapM = opts.letterGapM > 0 ? opts.letterGapM : Math.max(opts.swathM * 1.5, w * 0.6);
      want = Math.max(opts.letterSpacing, (gapM + w) / Math.max(1e-6, h));
    }
    if (Math.abs(need - extraMargin) < 0.2 && Math.abs(want - spacing) < 0.01) break;
    extraMargin = need;
    if (Math.abs(want - spacing) >= 0.01) { spacing = want; relayout(spacing); }
    best = solveFit(opts.marginM + extraMargin);
    if (best.scale <= 0) break;
  }
  if (wantAvoid && !avoided) {
    warnings.push('ตัวอักษรจะเล็กมากถ้าต้องหลบสิ่งกีดขวางด้วย จึงวางทับสิ่งกีดขวางแทน '
      + '— ถ้ารับไม่ได้ให้ย้ายข้อความหรือลดจำนวนตัวอักษรลง');
  }
  if (best.scale <= 0) {
    return {
      waypoints: [],
      warnings: [...warnings, 'แปลงเล็กเกินกว่าจะวางข้อความนี้ได้ '
        + '— ลองลดจำนวนตัวอักษร ขึ้นบรรทัดใหม่ หรือลดระยะกันชนขอบ'],
      stats: null,
    };
  }

  const fitHeightM = best.scale * CAP_HEIGHT;
  let scale = best.scale;
  let heightM = fitHeightM;
  if (opts.heightM > 0) {
    scale = opts.heightM / CAP_HEIGHT;
    heightM = opts.heightM;
    if (scale > best.scale * 1.001) {
      warnings.push(`ความสูง ${opts.heightM.toFixed(1)} ม. ใหญ่เกินพื้นที่ `
        + `— ที่ใส่ได้จริงคือ ${fitHeightM.toFixed(1)} ม.`);
    }
  }

  const stepFont = Math.min(2, Math.max(0.15, opts.pointSpacingM / Math.max(1e-6, scale)));
  const gapY = opts.lineSpacing * CAP_HEIGHT;
  const toMap = xform(scale, best.centre);
  const placed = orderStrokes(
    place(scale, best.centre, layoutText(text, layoutOpts, stepFont).strokes),
    gapY
  );

  /**
   * ความหนาเส้นตัวอักษร
   *
   * ตั้งให้เองถ้าผู้ใช้ไม่ระบุ — 1 ใน 7 ของความสูง เป็นสัดส่วนของตัวอักษร
   * งานเขียนแบบที่อ่านง่ายจากมุมสูง และอย่างน้อยต้องกว้างกว่าหน้าตัดรถหนึ่งรอบ
   */
  const strokeW = opts.strokeWidthM > 0
    ? opts.strokeWidthM
    : Math.max(opts.swathM, heightM / 7);

  /**
   * โหมดถมพื้นหลังต้องเว้นระยะจากตัวอักษร
   *
   * ถ้าให้รถวิ่งชิดขอบตัวอักษรพอดี ๆ จุดปลายแถวจะไปนั่งอยู่บนขอบตัวอักษรเลย
   * แล้วรอยตัดกินขอบตัวหนังสือ (วัดแล้ว: 25 จุดอยู่ในตัวอักษร)
   * เว้นครึ่งหน้าตัดไว้แล้วหักความหนาออกเท่ากัน ตัวหนังสือที่เห็นจึงหนาตามที่สั่ง
   */
  const negGap = Math.max(0.4, opts.swathM / 2);

  // ---- รูปตัวอักษรแบบหนา ใช้ทั้งโหมดถมตัวอักษรและโหมดถมพื้นหลัง ----
  let letterRings = [];
  if (mode !== 'stroke') {
    /**
     * ใช้ "รอยที่เห็น" ไม่ใช่เส้นทางเต็ม
     *
     * เส้นทางเต็มมีช่วงย้อนรอยอยู่ ถ้าเอาไปทำเป็นแถบหนาจะได้แถบซ้อนกันสองชั้น
     * ตรงช่วงนั้น แล้วตอนถมจะถมทับที่เดิมสองรอบ
     */
    placed.forEach((st) => {
      (st.ink && st.ink.length ? st.ink : [st.pts]).forEach((pp) => {
        thickenStroke(pp, frame, strokeW).forEach((r) => letterRings.push(r));
      });
    });
    /**
     * ลดจุดขอบตัวอักษรก่อนส่งต่อ
     *
     * turf.buffer คืนขอบมาเป็นร้อยจุดต่อหนึ่งตัวอักษร ตัววางเส้นทางต้องเดิน
     * ตามขอบทีละจุด ยิ่งละเอียดยิ่งช้ามาก โดยที่ผลลัพธ์แทบไม่ต่างกันเลย
     *      639 จุด -> 44 วินาที · 87 จุด -> 4 วินาที · เส้นทางยาวต่างกัน 0.6%
     */
    if (mode === 'negative') {
      /**
       * ตาข่ายกันพลาด: ตัดรูปตัวอักษรให้อยู่ในกรอบแปลงเสมอ
       * ถึงจะเผื่อระยะไว้แล้ว แต่ถ้าผู้ใช้กำหนดความสูงกับความหนาเองจนล้น
       * ก็ยังต้องไม่ส่งรูปที่ยื่นออกนอกแปลงไปให้ตัววางเส้นทาง
       */
      const fieldF = turf.polygon([[...polygon, polygon[0]].map((q) => [q[1], q[0]])]);
      letterRings = letterRings.map((r) => {
        try {
          const cut = turf.intersect(turf.featureCollection([
            turf.polygon([[...r, r[0]].map((q) => {
              const ll = frame.toLatLng(q);
              return [ll[1], ll[0]];
            })]),
            fieldF,
          ]));
          const g = cut && (cut.geometry || cut);
          if (!g) return r;
          const co = g.type === 'MultiPolygon' ? g.coordinates[0][0] : g.coordinates[0];
          return co.length >= 4 ? co.map((c) => frame.toXY([c[1], c[0]])) : r;
        } catch (e) { return r; }
      });
      const tol = Math.min(0.8, Math.max(0.3, opts.swathM / 3));
      letterRings = letterRings.map((r) => {
        try {
          const g = turf.simplify(
            turf.polygon([[...r, r[0]].map((q) => {
              const ll = frame.toLatLng(q);
              return [ll[1], ll[0]];
            })]),
            { tolerance: tol / 111320, highQuality: true }
          );
          const co = g.geometry.coordinates[0].map((c) => frame.toXY([c[1], c[0]]));
          return co.length >= 4 ? co : r;
        } catch (e) { return r; }
      });
    }
    if (!letterRings.length) {
      warnings.push('ทำตัวอักษรแบบหนาไม่สำเร็จ จึงใช้แบบเส้นเดี่ยวแทน');
    }
  }

  // ---- ประกอบเส้นทางตามโหมดที่เลือก ----
  let pathXY = [];
  let drawM = 0;
  let travelM = 0;
  let hiddenM = 0;
  let coveredM2 = 0;

  // ระยะกระโดดที่ถือว่ายังอยู่ในรอยที่ตัดไปแล้ว (ใช้เฉพาะโหมดถม)
  const hideShort = mode === 'fill' ? strokeW : 0;

  const pushPts = (pts) => {
    pts.forEach((p) => {
      const last = pathXY[pathXY.length - 1];
      if (last && Math.hypot(last[0] - p[0], last[1] - p[1]) < 1e-6) return;
      pathXY.push(p);
    });
  };
  /**
   * ต่อเส้นที่ต้องลากจริงเข้าไปในเส้นทาง
   *
   * skipLead ใช้ตอนที่เพิ่งต่อจุดคั่นมาแล้ว — ระยะจากจุดสุดท้ายมาถึงหัวเส้นนี้
   * ถูกนับเป็นรอยข้ามไปแล้ว ถ้าไม่ข้ามจะนับซ้ำ (เคยพลาด: 510 -> 854 ม.)
   */
  const addRun = (pts, skipLead) => {
    if (pts.length < 2) return;
    const prev = pathXY[pathXY.length - 1];
    if (prev && !skipLead) {
      const d = Math.hypot(pts[0][0] - prev[0], pts[0][1] - prev[1]);
      travelM += d;
      /**
       * กระโดดสั้นกว่าความหนาของตัวอักษร = ยังอยู่ในตัวอักษรที่ถมไปแล้ว
       *
       * โหมดถมผ่าตัวอักษรเป็นท่อน ๆ แล้วถมทีละท่อน ระยะที่ข้ามระหว่างแถว
       * กับระหว่างท่อนในตัวเดียวกันสั้นกว่าความหนาของเส้น จึงวิ่งอยู่บนพื้นที่
       * ที่ตัดไปแล้ว ไม่ได้เพิ่มรอยใหม่
       */
      if (hideShort > 0 && d <= hideShort) hiddenM += d;
    }
    pushPts(pts);
    drawM += lenXY(pts);
  };

  /**
   * รอยวิ่งข้ามระหว่างตัวอักษร ให้ไปเดินบนเส้นฐานของข้อความ
   *
   * ปัญหาเดิม
   * --------
   * รถยกใบมีดไม่ได้ ตอนย้ายจากตัวอักษรหนึ่งไปอีกตัว มันลากเส้นตรงทแยงข้ามไป
   * ซึ่งพาดกลางตัว O ตัว A ตัว S เละหมด (วัดกับ "DONAUS": รอยข้าม 235 ม.
   * ทุกเส้นพาดกลางตัวหนังสือ)
   *
   * วิธีแก้
   * ------
   * บังคับให้รอยข้ามเดินลงมาที่เส้นฐานก่อน วิ่งตามเส้นฐาน แล้วค่อยไต่ขึ้น
   * ที่ตัวถัดไป  รอยที่ได้จึงกลายเป็นแถบเดียวใต้ข้อความ ดูเหมือนเส้นใต้ที่
   * ตั้งใจทำ ไม่ใช่รอยพาดมั่ว ๆ
   *
   *      เดิม   D ╲──────╱ O      ใหม่   D          O
   *              ╲    ╱                  └──────────┘
   *
   * และเพราะตัวอักษรส่วนใหญ่มีขาแตะเส้นฐานอยู่แล้ว แถบนี้จึงต่อเนื่องกับ
   * ตัวหนังสือพอดี กลายเป็นตัวอักษรที่เชื่อมกันที่ฐาน
   *
   * ใช้เฉพาะรอยข้าม "ระหว่างตัวอักษร" เท่านั้น  รอยข้ามภายในตัวเดียวกัน
   * (เช่นจากขาตัว A ไปคานขวาง) สั้นอยู่แล้วและถ้าดันลงเส้นฐานจะยาวกว่าเดิม
   */
  const NEAR_BASE = 0.15;                  // หน่วยฟอนต์ ถือว่าอยู่บนเส้นฐานแล้ว
  const linkAtBaseline = (from, to) => {
    const a = from.f[from.f.length - 1];
    const b = to.f[0];
    const ya = -from.line * gapY;
    const yb = -to.line * gapY;
    const seq = [[a, ya]];
    if (Math.abs(a[1] - ya) > NEAR_BASE) seq.push([[a[0], ya], ya]);
    if (Math.abs(b[1] - yb) > NEAR_BASE || ya !== yb) seq.push([[b[0], yb], yb]);
    seq.push([b, yb]);
    return seq;
  };

  /**
   * ต่อจุดคั่นระหว่างตัวอักษร แล้วแยกนับว่าเป็นรอยที่ "เห็น" หรือไม่
   *
   * ช่วงที่วิ่งอยู่บนเส้นฐาน จะทับแถบฐานที่ตัดไปแล้ว ไม่ได้เพิ่มรอยใหม่
   * ถ้านับรวมเป็นรอยข้ามทั้งหมดตัวเลขจะดูน่ากลัวเกินจริง
   * (วัดกับ "DONAUS": รอยข้ามรวม 510 ม. แต่เป็นรอยใหม่จริงแค่ไม่กี่สิบเมตร)
   */
  const addLink = (seq) => {
    for (let i = 1; i < seq.length; i += 1) {
      const [fa, ya] = seq[i - 1];
      const [fb, yb] = seq[i];
      const p = toMap(fb[0], fb[1]);
      const prev = pathXY[pathXY.length - 1];
      const d = prev ? Math.hypot(p[0] - prev[0], p[1] - prev[1]) : 0;
      travelM += d;
      const onBase = Math.abs(fa[1] - ya) <= NEAR_BASE && Math.abs(fb[1] - yb) <= NEAR_BASE;
      if (onBase) hiddenM += d;
      if (i < seq.length - 1) pushPts([p]);
    }
  };

  if (mode === 'negative' && letterRings.length) {
    /**
     * ถมพื้นหลัง — ตัดทุกตารางเมตรที่ไม่ใช่ตัวอักษร
     *
     * ทุกเมตรที่วิ่งคือเมตรที่ต้องตัดอยู่แล้ว จึงไม่มีรอยวิ่งเปล่าเลย
     */
    try {
      const mow = mowAroundLetters(frame, polygon, letterRings, opts.obstacles, opts, ang);
      pathXY = mow.points;
      drawM = lenXY(pathXY);
      if (mow.crossed > 0) {
        warnings.push(`ช่องกลางตัวอักษร ${mow.crossed} ช่อง (เช่นกลางตัว D O A) ถูกเส้นล้อมรอบสนิท `
          + 'ต้องตัดผ่านเส้นเข้าไปช่องละหนึ่งทาง กว้างเท่าหน้าตัดใบมีด ขากลับวิ่งทับทางเดิม');
      }
    } catch (e) {
      warnings.push(`วางเส้นทางถมพื้นหลังไม่สำเร็จ: ${e.message}`);
    }
  } else if (mode === 'fill' && letterRings.length) {
    /**
     * ถมตัวอักษร — เดินขอบก่อนให้ขอบคม แล้วค่อยถมข้างในด้วยแถวขนาน
     * (วิธีเดียวกับที่เครื่อง CNC ใช้กัดพื้นที่)
     */
    let ri = 0;
    let prevFill = null;
    placed.forEach((st) => {
      if (prevFill && (prevFill.line !== st.line || prevFill.index !== st.index)) {
        addLink(linkAtBaseline(prevFill, st));
      }
      prevFill = st;
      // โหมดถมนับระยะเข้าเส้นแรกของท่อนเองอยู่แล้ว จึงไม่ต้องกันซ้ำตรงนี้
      /**
       * ถมเรียงตามลำดับที่เขียนตัวอักษร
       *
       * เคยลองเรียงแบบ "เลือกท่อนที่ใกล้ที่สุดก่อน" แล้ววัดได้แย่กว่า
       * (รอยข้าม 712 -> 768 ม.) เพราะลำดับที่เขียนไล่ไปตามตัวอักษรอยู่แล้ว
       */
      const inkParts = st.ink && st.ink.length ? st.ink : [st.pts];
      inkParts.flatMap((pp) => splitRuns(pp)).forEach((run) => {
        const rings = thickenStroke(run, frame, strokeW);
        if (!rings.length) { addRun(run); return; }
        ri += 1;
        // แถวขนานกับท่อนนั้น ๆ แถวหนึ่งแถวจึงพาดยาวไปตามท่อนพอดี
        fillRings(rings, opts.swathM, runAngle(run)).forEach(addRun);
      });
    });
    if (!ri) warnings.push('ถมตัวอักษรไม่สำเร็จ');
  } else {
    let prev = null;
    placed.forEach((st) => {
      const jump = prev && (prev.line !== st.line || prev.index !== st.index);
      if (jump) addLink(linkAtBaseline(prev, st));
      addRun(st.pts, jump);
      prev = st;
    });
  }

  if (!pathXY.length) {
    return { waypoints: [], warnings: [...warnings, 'สร้างเส้นทางไม่สำเร็จ'], stats: null };
  }

  let waypoints = pathXY.map((p) => frame.toLatLng(p));

  /**
   * ปัดมุมที่ทำให้รถหยุดหมุนอยู่กับที่
   *
   * โหมดเส้นเดี่ยวกับโหมดถมตัวอักษรปัดต่อเมื่อผู้ใช้สั่ง เพราะเส้นทางคือ
   * ตัวหนังสือเอง ปัดแล้วยอดตัวที่มีปลายแหลมจะเตี้ยลง
   *
   * แต่โหมดถมพื้นหลังตรงข้ามเลย — ตัวหนังสือเกิดจากหญ้าที่ "ไม่ได้ตัด"
   * เส้นทางเป็นแค่แนวไถกลับไปกลับมา ปัดมุมได้เต็มที่โดยตัวอักษรไม่เสียรูป
   * จึงปัดให้เองเหมือนตอนกดปุ่มคำนวณเส้นทางในหน้าหลัก และส่งรูปตัวอักษร
   * เข้าไปเป็นพื้นที่ห้ามเข้าด้วย ส่วนโค้งจะได้ไม่กินขอบตัวหนังสือ
   *      (วัดกับ "DONAUS": จุดหยุดหมุน 1057 -> 0 จุด)
   */
  let rounded = 0;
  const cornerR = mode === 'negative' && !(opts.cornerRadiusM > 0)
    ? Math.max(0.6, opts.swathM / 2)
    : opts.cornerRadiusM;
  if (cornerR > 0 && waypoints.length >= 3) {
    try {
      const rr = roundPivotCorners(waypoints, {
        radius: cornerR,
        minRadius: cornerR / 2,
        pivotAngleDeg: opts.pivotAngleDeg,
        wpRadius: opts.wpRadiusM,
        /**
         * โหมดถมพื้นหลังยอมให้ "ตัดมุม" ด้วยเส้นตรงได้
         *
         * แถวชิดกันแค่หนึ่งหน้าตัดรถ ถ้าหน้าตัดแคบ (1 ม.) ส่วนโค้งที่ปลายแถว
         * จะสั้นจนวางจุดห่างเกิน WP_RADIUS ไม่ได้ แล้วมุมฉากทุกมุมจะโดนปล่อยผ่าน
         *      (วัดกับ "DONAUS" หน้าตัด 1 ม. : หยุดหมุน 1460 จุดจาก 1777 จุด)
         * ตัดมุมแทนได้เพราะเส้นทางไม่ใช่ตัวหนังสือ เฉือนมุมไปนิดไม่มีใครเห็น
         */
        chamfer: mode === 'negative',
        boundary: [polygon],
        keepOut: (opts.obstacles || [])
          .map((o) => (o && o.points ? o.points : o))
          .filter((o) => o && o.length >= 3)
          .concat(mode === 'negative' ? letterRings : []),
      });
      if (rr.points && rr.points.length >= waypoints.length * 0.7) {
        waypoints = rr.points;
        rounded = rr.rounded || 0;
      }
    } catch (e) { /* ปัดไม่ได้ก็ใช้ของเดิม */ }
  }

  // ---- ตัวเลขที่ผู้ใช้ต้องรู้ ----
  const finalXY = waypoints.map((q) => frame.toXY(q));
  let sharp = 0;
  for (let i = 1; i < finalXY.length - 1; i += 1) {
    const a = finalXY[i - 1];
    const b = finalXY[i];
    const c2 = finalXY[i + 1];
    let t = ((Math.atan2(c2[1] - b[1], c2[0] - b[0])
      - Math.atan2(b[1] - a[1], b[0] - a[0])) * 180) / Math.PI;
    t = ((t + 540) % 360) - 180;
    if (Math.abs(t) > opts.pivotAngleDeg) sharp += 1;
  }
  /**
   * จุดที่อยู่บนขอบพอดีไม่นับว่าหลุด
   *
   * ตัวกวาดสแนปปลายแถวให้อยู่บนขอบแปลงเป๊ะ ๆ ตัวเช็คแบบยิงรังสีตัดสินจุดบน
   * เส้นว่าอยู่นอกบ้างในบ้างแล้วแต่ทิศ ถ้าไม่เผื่อไว้จะรายงานผิดว่าหลุดกรอบ
   * (วัดแล้ว: โหมดถมพื้นหลังรายงาน 24 จุดหลุด ทั้งที่ทุกจุดอยู่บนขอบพอดี)
   * 0.6 ม. เป็นเกณฑ์เดียวกับที่ชุดตรวจขอบเขตของระบบใช้อยู่
   */
  const outsideN = finalXY.filter((p) => !inRing(p[0], p[1], guard.fieldXY)
    && distToRing(p[0], p[1], guard.fieldXY) > 0.6).length;
  const hitN = finalXY.filter((p) => guard.hitsObstacle(p)).length;
  if (mode !== 'stroke') {
    letterRings.forEach((r) => { coveredM2 += Math.abs(turf.area(turf.polygon([
      [...r, r[0]].map((p) => {
        const ll = frame.toLatLng(p);
        return [ll[1], ll[0]];
      }),
    ]))); });
  }

  if (outsideN > 0) {
    warnings.push(`มี ${outsideN} จุดหลุดออกนอกกรอบพื้นที่ — ลดความสูงตัวอักษรหรือเพิ่มระยะกันชน`);
  }
  if (hitN > 0) {
    warnings.push(`ตัวอักษรพาดทับสิ่งกีดขวาง ${hitN} จุด `
      + '— ย้ายข้อความ ลดขนาด หรือเปิดตัวเลือกให้หลบสิ่งกีดขวาง');
  }
  const shownM = Math.max(0, travelM - hiddenM);
  warnings.push(`ตัวอักษรสูง ${heightM.toFixed(1)} ม. · หมุน ${angleDeg.toFixed(0)}° `
    + `· ระยะวิ่งรวม ${(drawM + travelM).toFixed(0)} ม.`
    + (mode === 'stroke' || mode === 'fill'
      ? ` · รอยวิ่งข้าม ${travelM.toFixed(0)} ม. `
        + (hiddenM > 1
          ? `(ในนั้น ${hiddenM.toFixed(0)} ม. วิ่งทับแถบฐานที่ตัดไปแล้ว `
            + `เหลือรอยที่เห็นจริง ${shownM.toFixed(0)} ม.)`
          : '')
      : ' · ไม่มีรอยวิ่งข้ามเลย'));
  if (mode !== 'negative' && shownM > drawM * 0.25) {
    warnings.push('ยังมีรอยวิ่งข้ามที่เห็นได้อยู่ เพราะรถยกใบมีดไม่ได้ '
      + '— ถ้าอยากได้ตัวหนังสือคม ๆ โดยไม่มีรอยพาดเลย ให้เลือกแบบ "ถมพื้นหลัง"');
  }
  if (sharp > 0 && !(opts.cornerRadiusM > 0)) {
    warnings.push(`มีมุมหักที่รถจะหยุดหมุนอยู่กับที่ ${sharp} จุด `
      + '— เป็นเรื่องปกติของการวาดตัวอักษร มุมของตัวอักษรต้องคมถึงจะอ่านออก');
  }
  /**
   * ปัดมุมแล้วตัวที่มีปลายแหลมจะเตี้ยลง ต้องบอกให้รู้
   *
   * ส่วนโค้งที่ปัดมุมอยู่ "เข้ามาข้างใน" จากจุดหักเสมอ มุมยิ่งแหลมยิ่งกินลึก
   *      มุมฉาก 90° กินเข้ามา 0.41 เท่าของรัศมี
   *      ยอดตัว M   กินเข้ามา 2.6 เท่าของรัศมี
   * ผลคือตัว M A V W เตี้ยกว่าตัว H E T L ที่มีมุมฉาก
   * (วัดกับตัวสูง 36 ม. ปัดมุม 2 ม.: H ได้ 36.0 ม. แต่ M เหลือ 29.5 ม.)
   */
  if (opts.cornerRadiusM > 0) {
    warnings.push(`ปัดมุม ${opts.cornerRadiusM.toFixed(1)} ม. ทำให้ตัวที่มีปลายแหลม `
      + '(M A V W N) เตี้ยกว่าตัวที่มีมุมฉาก (H E T L) เพราะส่วนโค้งกินยอดเข้าไป '
      + '— ถ้าอยากให้ทุกตัวสูงเท่ากันเป๊ะ ให้ตั้งรัศมีปัดมุมเป็น 0');
  }

  return {
    waypoints,
    letterRings: letterRings.map((r) => r.map((p) => frame.toLatLng(p))),
    warnings,
    stats: {
      mode,
      heightM,
      fitHeightM,
      angleDeg,
      // โหมดถมพื้นหลังเว้นระยะรอบตัวอักษรอีกข้างละ negGap ตัวที่เห็นจึงหนากว่านี้
      strokeWidthM: mode === 'negative' ? strokeW + 2 * negGap : strokeW,
      drawM,
      travelM,
      hiddenTravelM: hiddenM,
      shownTravelM: shownM,
      totalM: drawM + travelM,
      letterAreaM2: coveredM2,
      strokeCount: placed.length,
      pointCount: waypoints.length,
      pivotStops: sharp,
      rounded,
      outsideCount: outsideN,
      obstacleCount: hitN,
      missingChars: missing,
      avoidedObstacles: avoided,
      lineCount: rough.lineCount,
    },
  };
}

export default { buildTextRoute, TEXT_DEFAULTS, TEXT_MODES };
