// ==========================================
// แปลงเส้นทางที่ "หักมุม" ให้เป็นเส้นทางที่ทุกมุมเป็น "ส่วนโค้ง"
// ==========================================
//
// ทำไมต้องมี
// ----------
// เส้นทางที่ระบบเดิมสร้างเป็น polyline ที่หักมุมทันที = รัศมีวงเลี้ยว 0
// รถต้องหยุดหมุนอยู่กับที่ทุกมุมที่เกิน WP_PIVOT_ANGLE ซึ่งพ่วงท้ายทำไม่ได้
// ไฟล์นี้ใส่ส่วนโค้งรัศมี R ที่สัมผัสขาทั้งสองข้างของทุกมุม
//
//        เดิม                        ใหม่
//    ──────────●                 ──────────╮
//              │                            ╰──╮
//              │  หัก 90°                       │   R ≥ 3.5 ม.
//              │                                │
//
// สามข้อจำกัดที่ต้องพอใจพร้อมกัน
// ------------------------------
//   1. ส่วนโค้งต้อง "พอดี" กับความยาวขา
//      ระยะสัมผัส T = R·tan(θ/2) ต้องไม่กินเกินครึ่งขาที่สั้นกว่า
//      และมุมสองมุมที่อยู่คนละปลายของขาเดียวกันต้องแบ่งขากันให้ลงตัว
//      -> ต้องแก้ทั้งเส้นพร้อมกัน ไม่ใช่ทีละมุม
//
//   2. จุดบนส่วนโค้งต้องไม่ถี่เกินไป
//      นี่คือบทเรียนที่โปรเจกต์นี้จ่ายราคาไปแล้ว: จุดที่ถี่กว่า WP_RADIUS
//      ทำให้รถวิ่งเลื้อย  จุดบนส่วนโค้งจึงต้องห่างอย่างน้อย ~3 เท่าของ WP_RADIUS
//
//   3. จุดบนส่วนโค้งต้องไม่ห่างเกินไป
//      เส้นตรงที่ลากแทนส่วนโค้งจะเบี่ยงจากโค้งจริงเท่ากับ sagitta
//          s = R − √(R² − (c/2)²)      (c = ความยาวคอร์ด)
//      ต้องคุมไม่ให้เกินค่าที่ยอมรับได้
//
// ข้อ 2 กับ 3 ตีกันเอง ถ้าช่องว่างระหว่างสองข้อแคบเกินไปจะเลือกไม่ได้
// ฟังก์ชันนี้จึงยึดข้อ 2 เป็นหลัก (ห้ามถี่) แล้วรายงานค่าเบี่ยงจริงออกมา
//
// ไฟล์นี้เป็นฟังก์ชันบริสุทธิ์ ไม่พึ่ง React และไม่พึ่ง turf

import { makeLocalFrame } from './geo.js';

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

export const ARC_DEFAULTS = {
  /** รัศมีวงเลี้ยวเป้าหมาย (เมตร) */
  radius: 3.5,
  /** ยอมให้เส้นตรงเบี่ยงจากส่วนโค้งจริงได้กี่เมตร */
  tolerance: 0.12,
  /** ระยะห่างจุดบนส่วนโค้งสูงสุด (เมตร) — ตัวคุมจำนวนจุด */
  maxSpacing: 2.0,
  /** ระยะห่างจุดบนส่วนโค้งต่ำสุด (เมตร) — ตัวกันอาการรถเลื้อย */
  minSpacing: 1.0,
  /**
   * องศาที่ทิศทางเปลี่ยนได้สูงสุดต่อหนึ่งจุด
   *
   * ทำไมต้องคุมแยกจาก sagitta
   * -------------------------
   * ส่วนโค้งที่ซอยเป็นจุดคือ "รูปหลายเหลี่ยม" ไม่ใช่วงกลม ถ้าแต่ละจุดหักทีละ
   * 30° เส้นทางที่ได้คือ 12 เหลี่ยม ไม่ใช่โค้ง  ค่า sagitta อาจดูเล็ก
   * แต่ตัวรถต้องเปลี่ยนทิศ 30° ที่จุดนั้นอยู่ดี
   *
   * วัดจากการจำลองแล้วได้ขอบเขตที่ใช้ได้จริง (ยืนยันในเทสต์ว่าค่าเกิน
   * ลดลงเข้าหาศูนย์เมื่อซอยละเอียดขึ้น)
   *
   *      มุมพับสูงสุด ≤ มุมพับของโค้งเรียบ + (องศาต่อจุด)
   *
   * ยิ่งองศาต่อจุดน้อย เส้นทางยิ่งใกล้โค้งจริง และรถยิ่งเกาะเส้นได้ดี
   */
  maxTurnPerPointDeg: 20,
  /** มุมหักที่เกินกว่านี้ถือว่าใส่ส่วนโค้งไม่ได้ (ต้องออกแบบการกลับตัวใหม่) */
  maxTurnDeg: 150,
  /** มุมหักที่น้อยกว่านี้ถือว่าตรง ไม่ต้องใส่ส่วนโค้ง */
  minTurnDeg: 0.5,
  /** ถ้าลดรัศมีลงต่ำกว่านี้แล้วยังไม่พอ ถือว่ามุมนั้นทำไม่ได้ */
  minRadius: 1.0,
  /**
   * จุดที่อยู่ใกล้กันกว่านี้ให้ยุบรวมเป็นจุดเดียว (เมตร)
   *
   * จำเป็นเพราะจุดสัมผัสของส่วนโค้งอาจไปตกใกล้จุดเดิมที่อยู่ติดกันมาก
   * เมื่อขาสั้น ๆ  จุดที่ห่างกันไม่กี่มิลลิเมตรไม่ได้ให้ข้อมูลอะไรกับรถ
   * มีแต่จะกินโควตา waypoint และทำให้ตัวควบคุมสับสน
   */
  mergeEps: 0.05,
};

// ---------------------------------------------------------------------------
// ตัวช่วย
// ---------------------------------------------------------------------------

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** ตัดจุดที่ซ้ำกันติด ๆ ออก (ขายาวศูนย์ทำให้ทิศทางคำนวณไม่ได้) */
function dedupe(xy, eps = 1e-6) {
  const out = [];
  for (const p of xy) {
    const last = out[out.length - 1];
    if (last && Math.abs(last[0] - p[0]) < eps && Math.abs(last[1] - p[1]) < eps) continue;
    out.push(p);
  }
  return out;
}

/** ระยะเบี่ยงจากส่วนโค้งจริง เมื่อลากคอร์ดยาว c บนวงรัศมี R */
export function sagitta(radius, chord) {
  const h = chord / 2;
  if (!(radius > h)) return Infinity;
  return radius - Math.sqrt(radius * radius - h * h);
}

/**
 * รัศมีของวงกลมที่ลากผ่านสามจุด (circumradius)
 *
 * ใช้ตรวจย้อนว่าเส้นทางที่ได้ "โค้ง" จริงตามรัศมีที่ตั้งไว้ไหม
 * จุดสามจุดที่อยู่บนวงเดียวกันจะให้ค่าเท่ากับรัศมีวงนั้นพอดี
 * ส่วนจุดที่เรียงตรงกันจะได้ Infinity
 */
export function circumradius(a, b, c) {
  const ab = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const bc = Math.hypot(c[0] - b[0], c[1] - b[1]);
  const ca = Math.hypot(a[0] - c[0], a[1] - c[1]);
  const area2 = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  if (area2 < 1e-12) return Infinity;
  return (ab * bc * ca) / (2 * area2);
}

/**
 * ซอยส่วนโค้งเป็นจุด
 *
 * เลือกจำนวนคอร์ดให้พอใจทั้งสามเงื่อนไข โดยให้ "ห้ามถี่" มาก่อนเสมอ
 * เพราะจุดถี่ = รถวิ่งเลื้อย ซึ่งแย่กว่าเส้นทางที่เบี่ยงไปสองสามเซนติเมตร
 *
 * @returns {{points: Array<[number,number]>, chord: number, sagitta: number, n: number}}
 */
export function sampleArc(center, startAngle, sweep, radius, opts = {}) {
  const {
    tolerance = ARC_DEFAULTS.tolerance,
    maxSpacing = ARC_DEFAULTS.maxSpacing,
    minSpacing = ARC_DEFAULTS.minSpacing,
    maxTurnPerPointDeg = ARC_DEFAULTS.maxTurnPerPointDeg,
  } = opts;

  const span = Math.abs(sweep);
  const arcLen = radius * span;

  // จำนวนคอร์ดที่ต้องใช้เพื่อให้ค่าเบี่ยงไม่เกินที่ยอมรับ
  const dTol = tolerance >= radius ? Math.PI : 2 * Math.acos(clamp(1 - tolerance / radius, -1, 1));
  // จำนวนคอร์ดที่ต้องใช้เพื่อให้แต่ละคอร์ดไม่ยาวเกิน maxSpacing
  const dMax = 2 * Math.asin(clamp(maxSpacing / (2 * radius), 0, 1));
  // จำนวนคอร์ดที่ต้องใช้เพื่อให้ทิศทางเปลี่ยนไม่เกินกี่องศาต่อจุด
  const dTurn = Math.max(maxTurnPerPointDeg, 0.01) * D2R;

  let n = Math.max(
    1,
    Math.ceil(span / Math.max(dTol, 1e-9)),
    Math.ceil(span / Math.max(dMax, 1e-9)),
    Math.ceil(span / dTurn)
  );

  // แล้วค่อยบังคับ "ห้ามถี่" ทับลงไป — ข้อนี้ชนะเสมอ
  const dMin = 2 * Math.asin(clamp(minSpacing / (2 * radius), 0, 1));
  if (dMin > 0) {
    const nMaxAllowed = Math.max(1, Math.floor(span / dMin));
    n = Math.min(n, nMaxAllowed);
  }

  const points = [];
  for (let i = 0; i <= n; i++) {
    const a = startAngle + (sweep * i) / n;
    points.push([center[0] + radius * Math.cos(a), center[1] + radius * Math.sin(a)]);
  }

  const chord = 2 * radius * Math.sin(span / (2 * n));
  return { points, chord, sagitta: sagitta(radius, chord), n, arcLen };
}

// ---------------------------------------------------------------------------
// ตัวหลัก
// ---------------------------------------------------------------------------

/**
 * ใส่ส่วนโค้งให้ทุกมุมของเส้นทาง
 *
 * @param {Array<[number,number]>} points  เส้นทาง [lat, lng]
 * @param {object} opts  ดู ARC_DEFAULTS
 * @returns {{
 *   points: Array<[number,number]>,
 *   corners: Array<object>,
 *   impossible: Array<object>,
 *   reducedCount: number,
 *   minRadius: number,
 *   maxSagitta: number,
 *   maxTurnPerPointDeg: number,
 *   added: number,
 * }}
 */
/**
 * สัดส่วนที่ยอมย่อรัศมีลง เพื่อหลบเขตที่ควรเลี่ยง
 *
 * ถี่ตอนต้นเพราะการย่อนิดเดียวมักพอ  ห่างตอนท้ายเพราะถ้าย่อขนาดนั้นแล้ว
 * ยังไม่พ้น ก็แทบไม่มีทางพ้นแล้ว
 */
const ARC_SHRINK = [1, 0.85, 0.7, 0.55, 0.42, 0.3];

export function filletPath(points, opts = {}) {
  const o = { ...ARC_DEFAULTS, ...opts };
  const empty = {
    points: points || [], corners: [], impossible: [], reducedCount: 0,
    minRadius: Infinity, maxSagitta: 0, maxTurnPerPointDeg: 0, added: 0,
  };
  if (!points || points.length < 3) return empty;

  const frame = makeLocalFrame(points[0]);
  const xy = dedupe(
    points
      .filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
      .map((p) => frame.toXY(p))
  );
  if (xy.length < 3) return empty;

  const n = xy.length;

  // ---- 1. วัดมุมและระยะสัมผัสที่ต้องการของทุกมุม ----
  const turn = new Array(n).fill(0);      // มุมหัก (เรเดียน, บวกเสมอ)
  const left = new Array(n).fill(false);  // เลี้ยวซ้ายไหม
  const want = new Array(n).fill(0);      // ระยะสัมผัสที่ต้องการ
  const legs = new Array(n - 1).fill(0);

  for (let i = 0; i < n - 1; i++) {
    legs[i] = Math.hypot(xy[i + 1][0] - xy[i][0], xy[i + 1][1] - xy[i][1]);
  }

  for (let i = 1; i < n - 1; i++) {
    const ux = (xy[i][0] - xy[i - 1][0]) / legs[i - 1];
    const uy = (xy[i][1] - xy[i - 1][1]) / legs[i - 1];
    const vx = (xy[i + 1][0] - xy[i][0]) / legs[i];
    const vy = (xy[i + 1][1] - xy[i][1]) / legs[i];
    const crossZ = ux * vy - uy * vx;
    const dot = clamp(ux * vx + uy * vy, -1, 1);
    const t = Math.atan2(Math.abs(crossZ), dot);
    turn[i] = t;
    left[i] = crossZ > 0;
    // มุมเกือบตรง = ไม่ต้องใส่โค้ง / มุมเกือบกลับตัว = ใส่ไม่ได้
    if (t * R2D < o.minTurnDeg || t * R2D > o.maxTurnDeg) want[i] = 0;
    else want[i] = o.radius * Math.tan(t / 2);
  }

  // ---- 2. แบ่งความยาวขาให้มุมสองข้างลงตัว ----
  //
  // มุมที่อยู่คนละปลายของขาเดียวกันแย่งความยาวขาเดียวกัน ถ้าต่างคนต่างเอา
  // R เต็มที่ ส่วนโค้งจะทับกันแล้วเส้นทางพัง  จึงต้องหดพร้อมกันตามสัดส่วน
  // และต้องวนซ้ำ เพราะการหดมุมหนึ่งไปกระทบขาอีกข้างของมุมนั้นด้วย
  const T = want.slice();
  const SAFE = 0.98;   // เว้นไว้นิดหน่อย ไม่ให้ส่วนโค้งสองอันมาชนกันพอดีเป๊ะ

  /**
   * เส้นตรงที่ต้องเหลือไว้บนขาแต่ละเส้น หลังหักระยะสัมผัสของมุมสองข้างแล้ว
   *
   * ทำไมต้องมี
   * ---------
   * ถ้าส่วนโค้งกินขาไปเกือบหมด จุดสัมผัสจะไปตกห่างจากจุดข้างเคียงแค่ไม่กี่
   * เซนติเมตร  บอร์ดถือว่า "ถึงจุด" เมื่อเข้าใกล้ไม่เกิน WP_RADIUS จุดที่ชิดกัน
   * กว่านั้นจึงถูกข้าม แล้วรถเลี้ยวด้วยมุมรวมของสองจุดแทน
   *
   * วัดที่ปลายแถวสามเหลี่ยม: มุม 51° (ไม่ถูกลบเพราะต่ำกว่า 60°) ตามด้วย
   * จุดสัมผัสที่ห่างแค่ 0.10 ม.  บอร์ดข้ามจุดสัมผัสแล้วเลี้ยว 64° = หยุดหมุน
   * ทั้งที่ตัวตรวจรายงานว่าไม่มีมุมไหนเกิน 60° สักมุม (0 -> 16 จุดที่บอร์ดเห็น)
   *
   * ค่าปริยาย 0 เพื่อไม่เปลี่ยนพฤติกรรมของผู้เรียกเดิม
   */
  const keepStraight = Math.max(0, Number(o.keepStraightM) || 0);

  for (let pass = 0; pass < 20; pass++) {
    let changed = false;
    for (let i = 0; i < n - 1; i++) {
      const need = T[i] + T[i + 1];
      // เหลือเส้นตรงไว้เท่าที่สั่ง แต่ไม่ยอมให้เหลือน้อยกว่าครึ่งขา
      const room = Math.max(legs[i] * 0.5, legs[i] - keepStraight) * SAFE;
      if (need > room && need > 1e-9) {
        const s = room / need;
        T[i] *= s;
        T[i + 1] *= s;
        changed = true;
      }
    }
    if (!changed) break;
  }

  // ---- 3. สร้างเส้นทางใหม่ ----
  const out = [xy[0]];
  const corners = [];
  const impossible = [];
  let reducedCount = 0;
  let minRadius = Infinity;
  let maxSag = 0;
  // จำนวนมุมที่ต้องยอมล้ำเขตที่ควรเลี่ยง เพราะย่อรัศมีจนสุดแล้วยังไม่พ้น
  let softHits = 0;

  for (let i = 1; i < n - 1; i++) {
    const tDeg = turn[i] * R2D;

    // มุมเกือบตรง — ปล่อยผ่าน ไม่ต้องใส่อะไร
    if (tDeg < o.minTurnDeg) {
      out.push(xy[i]);
      continue;
    }

    // มุมกลับตัว (เกือบ 180°) — ส่วนโค้งกินระยะไม่จำกัด ใส่ไม่ได้จริง ๆ
    if (tDeg > o.maxTurnDeg) {
      impossible.push({
        index: i, latlng: frame.toLatLng(xy[i]), turnDeg: Math.round(tDeg * 10) / 10,
        reason: `มุมหัก ${tDeg.toFixed(0)}° ชันเกินกว่าจะใส่ส่วนโค้งได้ — ต้องออกแบบการกลับตัวใหม่`,
      });
      out.push(xy[i]);
      continue;
    }

    const half = turn[i] / 2;
    const tan = Math.tan(half);
    const R = tan > 1e-9 ? T[i] / tan : Infinity;

    // ขาสั้นเกินกว่าจะใส่ส่วนโค้งที่ใช้ได้
    if (!(R >= o.minRadius)) {
      impossible.push({
        index: i, latlng: frame.toLatLng(xy[i]), turnDeg: Math.round(tDeg * 10) / 10,
        radius: Math.round(R * 100) / 100,
        legM: Math.round(Math.min(legs[i - 1], legs[i]) * 100) / 100,
        needM: Math.round(o.radius * tan * 200) / 100,
        reason:
          `ขาสั้นเกิน — ต้องการขายาวข้างละ ${(o.radius * tan).toFixed(2)} ม. ` +
          `แต่มีแค่ ${Math.min(legs[i - 1], legs[i]).toFixed(2)} ม.`,
      });
      out.push(xy[i]);
      continue;
    }

    // จุดสัมผัสสองข้าง
    const uin = [(xy[i][0] - xy[i - 1][0]) / legs[i - 1], (xy[i][1] - xy[i - 1][1]) / legs[i - 1]];
    const uout = [(xy[i + 1][0] - xy[i][0]) / legs[i], (xy[i + 1][1] - xy[i][1]) / legs[i]];
    const sign = left[i] ? 1 : -1;
    const nIn = [-uin[1] * sign, uin[0] * sign];
    const sweep = turn[i] * sign;

    /** ปั้นส่วนโค้งจากความยาวจุดสัมผัสที่กำหนด */
    const arcFor = (Ti) => {
      const Rk = Ti / tan;
      const pStart = [xy[i][0] - Ti * uin[0], xy[i][1] - Ti * uin[1]];
      const center = [pStart[0] + Rk * nIn[0], pStart[1] + Rk * nIn[1]];
      const startAngle = Math.atan2(pStart[1] - center[1], pStart[0] - center[0]);
      return { R: Rk, T: Ti, arc: sampleArc(center, startAngle, sweep, Rk, o) };
    };

    /**
     * เลือกส่วนโค้งที่ใหญ่สุดที่ยัง "ไม่ล้ำเข้าเขตที่ควรเลี่ยง"
     *
     * ส่วนโค้งกินเข้า "ด้านในของมุม" เสมอ ซึ่งปกติปลอดภัยเพราะอยู่ในเส้นเดิม
     * แต่บางมุมด้านในของมุมคือฝั่งที่มีของอยู่
     *      มุมเว้าของแปลง (เช่นรูปตัวแอล) -> ด้านในคือนอกแปลง
     *      มุมที่หันหลังให้สิ่งกีดขวาง    -> ด้านในคือเขตระยะเผื่อรอบก้อน
     *
     * ระยะที่ส่วนโค้งกินเข้าไปจากจุดหักคือ R·(1/cos(มุมครึ่ง) - 1)
     * ซึ่งลดลงตามรัศมี  ย่อรัศมีลงจึงกินเข้าไปน้อยลงตามสัดส่วน
     *
     *      มุม 90° · R 2.27 ม. -> กินเข้าไป 0.94 ม.
     *      มุม 90° · R 1.60 ม. -> กินเข้าไป 0.66 ม.
     *
     * จึงไล่จากรัศมีเต็มลงมา เอาอันแรกที่ไม่ล้ำ  ถ้าย่อจนถึงขีดต่ำสุดแล้ว
     * ยังล้ำอยู่ ก็ยอมล้ำดีกว่าปล่อยเป็นมุมแหลม เพราะมุมแหลมทำให้บอร์ด
     * สั่งหยุดหมุนอยู่กับที่ ซึ่งพ่วงพับหนักกว่าการเบียดเข้าเขตเผื่อมาก
     *
     * ด่านแข็ง (arcOk) ต่างกัน — อันนั้นห้ามเด็ดขาด ผ่านไม่ได้ก็ปล่อยเป็นมุมแหลม
     */
    let chosen = null;
    let relaxed = null;
    for (const scale of ARC_SHRINK) {
      const cand = arcFor(T[i] * scale);
      if (!(cand.R >= o.minRadius)) break;
      const ll = cand.arc.points.map(frame.toLatLng);
      if (o.arcOk && !o.arcOk(ll)) continue;
      /**
       * เลี่ยงเขตที่ควรหลบไม่ได้ ก็ยอมเฉือนได้ "นิดหน่อย" เท่านั้น
       *
       * เดิมพอเลี่ยงไม่ได้ก็ยอมรับส่วนโค้งนั้นเลย ไม่ว่าจะกินลึกแค่ไหน
       * วัดกับไฟล์จริง แปลง 33 ก้อน แถวห่าง 2 ม.: ส่วนโค้งกินเขตระยะเผื่อ
       * ไป 1.55 ม. จาก 2.43 ม. คือวิ่งห่างก้อนแค่ 0.88 ม.
       *
       * ถ้ากินลึกเกินที่ยอมได้ ปล่อยมุมนั้นแหลมไว้ดีกว่า — เสียเป็นจุดหยุดหมุน
       * หนึ่งจุดเฉพาะมุมที่มีปัญหา ไม่ใช่ทั้งเส้นทาง
       */
      if (!relaxed && (!o.arcTolerable || o.arcTolerable(ll, tDeg))) relaxed = cand;
      if (!o.arcPreferred || o.arcPreferred(ll)) { chosen = cand; break; }
    }

    const picked = chosen || relaxed;
    if (!picked) {
      impossible.push({
        index: i, latlng: frame.toLatLng(xy[i]), turnDeg: Math.round(tDeg * 10) / 10,
        radius: Math.round(R * 100) / 100,
        reason: 'ส่วนโค้งตรงนี้จะล้ำออกนอกกรอบพื้นที่ — ต้องขยายกรอบ หรือขยับแนวเส้นทาง',
      });
      out.push(xy[i]);
      continue;
    }
    if (!chosen) softHits += 1;

    const arc = picked.arc;
    const Rf = picked.R;
    const Tf = picked.T;
    if (arc.sagitta > maxSag) maxSag = arc.sagitta;
    if (Rf < o.radius * 0.999) reducedCount += 1;
    if (Rf < minRadius) minRadius = Rf;

    // จุดแรกของส่วนโค้งคือจุดสัมผัส ต่อจากขาขาเข้าได้พอดี
    for (const p of arc.points) out.push(p);

    corners.push({
      index: i,
      latlng: frame.toLatLng(xy[i]),
      turnDeg: Math.round(tDeg * 10) / 10,
      radius: Math.round(Rf * 1000) / 1000,
      tangentM: Math.round(Tf * 1000) / 1000,
      chordM: Math.round(arc.chord * 1000) / 1000,
      sagittaM: Math.round(arc.sagitta * 1000) / 1000,
      points: arc.n + 1,
      reduced: Rf < o.radius * 0.999,
    });

    // เผื่อกรณีจุดสัมผัสปลายส่วนโค้งไม่ตรงกับที่คำนวณจากขาขาออกเป๊ะ
    // (ปัดเศษทศนิยม) — ไม่ต้องทำอะไร จุดถัดไปคือจุดสัมผัสของมุมถัดไปอยู่แล้ว
    void uout;
  }

  out.push(xy[n - 1]);

  // ยุบจุดที่ชิดกันเกินไปทิ้ง
  //
  // จุดสัมผัสของส่วนโค้งอาจไปตกห่างจากจุดเดิมที่อยู่ติดกันแค่ไม่กี่มิลลิเมตร
  // เมื่อขาสั้น ปล่อยไว้จะกินโควตา waypoint ฟรี ๆ และทำให้ตัวควบคุมสับสน
  const cleaned = dedupe(out, o.mergeEps);
  // จุดปลายทางต้องเป๊ะเสมอ ห้ามเพี้ยนไปเพราะการยุบจุด
  cleaned[cleaned.length - 1] = xy[n - 1];

  let minSpacingM = Infinity;
  for (let i = 0; i < cleaned.length - 1; i++) {
    const d = Math.hypot(cleaned[i + 1][0] - cleaned[i][0], cleaned[i + 1][1] - cleaned[i][1]);
    if (d < minSpacingM) minSpacingM = d;
  }

  const latlng = cleaned.map(frame.toLatLng);

  // มุมหักสูงสุดต่อจุดของเส้นทางที่ได้ — ต้องต่ำกว่า WP_PIVOT_ANGLE
  let maxTurnPerPoint = 0;
  for (let i = 1; i < cleaned.length - 1; i++) {
    const a = cleaned[i - 1];
    const b = cleaned[i];
    const c = cleaned[i + 1];
    const t = Math.abs(
      ((Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0])) * R2D + 540) % 360 - 180
    );
    if (t > maxTurnPerPoint) maxTurnPerPoint = t;
  }

  return {
    points: latlng,
    corners,
    impossible,
    softHits,
    reducedCount,
    minRadius: corners.length ? minRadius : Infinity,
    maxSagitta: maxSag,
    maxTurnPerPointDeg: maxTurnPerPoint,
    /**
     * ระยะห่างจุดที่ชิดที่สุดในเส้นทางผลลัพธ์
     *
     * หมายเหตุ: ตัวนี้รับประกันเฉพาะจุดที่ "ส่วนโค้งสร้างขึ้น" เท่านั้น
     * ถ้าเส้นทางที่ป้อนเข้ามามีจุดชิดกันอยู่แล้ว (เช่นเส้นทางเก่าที่ซอยจุดถี่)
     * จุดเหล่านั้นจะยังชิดเหมือนเดิม — ต้องลดจุดก่อนด้วย simplifyPath()
     */
    minSpacingM,
    added: latlng.length - points.length,
  };
}

/**
 * ตรวจย้อนว่าเส้นทางที่ได้ "โค้ง" ตามรัศมีที่ตั้งไว้จริงไหม
 *
 * ตรวจจากผลลัพธ์ล้วน ๆ ไม่ดูว่าใครสร้างมา — ถ้า filletPath มีบั๊ก
 * ตัวนี้ต้องจับได้ ไม่ใช่เชื่อรายงานของตัวมันเอง
 *
 * @param {Array<[number,number]>} points
 * @param {object} opts
 * @param {number} opts.radius        รัศมีที่คาดหวัง
 * @param {number} opts.pivotAngleDeg ค่า WP_PIVOT_ANGLE ในบอร์ด
 * @param {number} opts.minSpacing    ระยะห่างจุดต่ำสุดที่ยอมรับ
 */
export function verifyArcPath(points, opts = {}) {
  const {
    radius = ARC_DEFAULTS.radius,
    pivotAngleDeg = 60,
    minSpacing = 0,
    tolerance = 0.02,
  } = opts;

  const out = {
    ok: true, minRadius: Infinity, minRadiusAt: null,
    maxTurnDeg: 0, maxTurnAt: null,
    pivotCorners: 0, tooTight: 0, tooClose: 0, minSpacingM: Infinity,
    worst: [],
  };
  if (!points || points.length < 3) return out;

  const frame = makeLocalFrame(points[0]);
  const xy = points.map((p) => frame.toXY(p));

  for (let i = 0; i < xy.length - 1; i++) {
    const d = Math.hypot(xy[i + 1][0] - xy[i][0], xy[i + 1][1] - xy[i][1]);
    if (d < out.minSpacingM) out.minSpacingM = d;
    if (minSpacing > 0 && d < minSpacing - 1e-6) out.tooClose += 1;
  }

  for (let i = 1; i < xy.length - 1; i++) {
    const a = xy[i - 1];
    const b = xy[i];
    const c = xy[i + 1];

    const t = Math.abs(
      ((Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0])) * R2D + 540) % 360 - 180
    );
    if (t > out.maxTurnDeg) {
      out.maxTurnDeg = t;
      out.maxTurnAt = points[i];
    }
    if (t >= pivotAngleDeg) out.pivotCorners += 1;

    // จุดที่เรียงตรงกันให้ Infinity — ไม่นับเป็นปัญหา
    const R = circumradius(a, b, c);
    if (R < out.minRadius) {
      out.minRadius = R;
      out.minRadiusAt = points[i];
    }
    if (R < radius - tolerance) {
      out.tooTight += 1;
      if (out.worst.length < 20) {
        out.worst.push({
          index: i, latlng: points[i],
          radius: Math.round(R * 1000) / 1000,
          turnDeg: Math.round(t * 10) / 10,
        });
      }
    }
  }

  if (!Number.isFinite(out.minSpacingM)) out.minSpacingM = 0;
  out.ok = out.tooTight === 0 && out.pivotCorners === 0 && out.tooClose === 0;
  return out;
}
