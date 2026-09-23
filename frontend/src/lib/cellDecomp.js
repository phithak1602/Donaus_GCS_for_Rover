// ==========================================
// แบ่งแปลงเป็นเซลล์ย่อยที่ไม่มีสิ่งกีดขวางขวางแถว (Boustrophedon Cellular Decomposition)
// ==========================================
//
// ปัญหาที่แก้
// ----------
// เส้นทางกวาดปกติวางแถวยาวพาดทั้งแปลง แล้วให้ก้อนตัดแถวเป็นท่อน ๆ
// ท่อนที่ถูกตัดขาดต้องกลับมาเก็บทีหลัง ซึ่งบังคับให้รถ "ย้อนกลับทางเดิม"
//
// วัดกับแปลงจริง a.json (33 ก้อน): เส้นทางดิบมีมุมกลับหัวเกิน 150° ถึง 17 จุด
// มุมพวกนี้ใส่ส่วนโค้งเท่าไรก็ไม่หาย เพราะไม่ได้เกิดจากหัวมุมที่ปัดได้
// แต่เกิดจาก "ลำดับการเดิน" ที่ต้องวกกลับ
//
// วิธีที่โปรแกรมวางเส้นทางจริงจังใช้กัน (Fields2Cover · AgOpenGPS · Choset 2000)
// คือ ตัดแปลงเป็นเซลล์ย่อยก่อน โดยตัดตรงที่ "จำนวนท่อนของแถวเปลี่ยน" พอดี
// ภายในเซลล์หนึ่ง ๆ แถวทุกแถวจึงเป็นเส้นเดียวไม่ขาด กวาดจนจบแล้วค่อยย้ายเซลล์
//
// จุดตัด (critical point) อยู่ที่ไหน
// --------------------------------
// แถววิ่งไปตามแกนหนึ่ง (horizontal = ละติจูดคงที่) และกวาดไล่ไปตามอีกแกน
// จำนวนท่อนของแถวจะเปลี่ยนก็ต่อเมื่อเส้นกวาดเริ่มแตะก้อน หรือเพิ่งพ้นก้อน
// นั่นคือที่ค่า "ต่ำสุด" และ "สูงสุด" ของก้อนแต่ละก้อนบนแกนกวาด
//
//        ────────────────────  <- ขอบบนแปลง
//         เซลล์ 1  (แถวเต็ม)
//        ─────────────────────  <- ก้อนเริ่ม  (critical)
//         เซลล์ 2 │ ก้อน │ เซลล์ 3
//        ─────────────────────  <- ก้อนจบ    (critical)
//         เซลล์ 4  (แถวเต็ม)
//        ────────────────────
//
// ทำไมถึงเชื่อมเซลล์ที่ติดกันแบบหนึ่งต่อหนึ่งเข้าด้วยกัน
// --------------------------------------------------
// ถ้าตัดตามจุด critical ทุกจุดโดยไม่รวมกลับ จะได้เซลล์เยอะเกินจำเป็น
// (แปลง a.json ได้ 60 กว่าเซลล์) การย้ายเซลล์แต่ละครั้งคือทางเชื่อมหนึ่งเส้น
// จึงรวมเซลล์ที่ต่อกันแบบหนึ่งต่อหนึ่งกลับเข้าด้วยกัน เพราะแถวยังไม่ขาดอยู่ดี

import * as turf from '@turf/turf';

/** [lat,lng][] -> วงปิดของ turf ([lng,lat]) */
function ringOf(latlng) {
  const ring = latlng.map((p) => [p[1], p[0]]);
  const a = ring[0];
  const b = ring[ring.length - 1];
  if (Math.abs(a[0] - b[0]) > 1e-12 || Math.abs(a[1] - b[1]) > 1e-12) ring.push(a);
  return ring;
}

/** turf polygon -> [lat,lng][] (เอาเฉพาะวงนอก และตัดจุดปิดซ้ำออก) */
function outerLatLng(poly) {
  const g = poly.geometry || poly;
  const ring = g.type === 'MultiPolygon' ? g.coordinates[0][0] : g.coordinates[0];
  const out = ring.map((c) => [c[1], c[0]]);
  const a = out[0];
  const b = out[out.length - 1];
  if (Math.abs(a[0] - b[0]) < 1e-12 && Math.abs(a[1] - b[1]) < 1e-12) out.pop();
  return out;
}

/** แยก MultiPolygon ออกเป็น Polygon ทีละก้อน */
function explode(feature) {
  if (!feature) return [];
  const g = feature.geometry || feature;
  if (g.type === 'Polygon') return [turf.polygon(g.coordinates)];
  if (g.type === 'MultiPolygon') return g.coordinates.map((c) => turf.polygon(c));
  return [];
}

/**
 * แบ่งแปลงเป็นเซลล์ย่อยที่แถวไม่ขาด
 *
 * @param {Array<[number,number]>} polygon ขอบเขตแปลง [lat,lng]
 * @param {Array<Array<[number,number]>>} obstacles สิ่งกีดขวาง [lat,lng]
 * @param {object} opts
 * @param {number} opts.clearance    ระยะเผื่อรอบสิ่งกีดขวาง (เมตร)
 * @param {number} opts.angleDeg     องศาเอียงของแนวแถว (เหมือน sweepAngle)
 * @param {string} opts.direction    'horizontal' (แถวคงที่ตามละติจูด) หรือ 'vertical'
 * @param {number} opts.minAreaM2    เซลล์ที่เล็กกว่านี้ทิ้ง (เก็บไม่คุ้มค่าเดินทาง)
 * @returns {{cells: Array<Array<[number,number]>>, warnings: string[], droppedM2: number}}
 */
export function decomposeCells(polygon, obstacles, opts = {}) {
  const {
    clearance = 0.5,
    angleDeg = 0,
    direction = 'horizontal',
    minAreaM2 = 6,
  } = opts;

  const warnings = [];
  if (!polygon || polygon.length < 3) return { cells: [], warnings: ['ขอบเขตแปลงไม่ครบ'], droppedM2: 0 };

  let field;
  try {
    field = turf.polygon([ringOf(polygon)]);
  } catch (e) {
    return { cells: [], warnings: ['ขอบเขตแปลงใช้ไม่ได้'], droppedM2: 0 };
  }

  const pivot = turf.centroid(field);
  const rot = (f) => (angleDeg === 0 ? f : turf.transformRotate(f, -angleDeg, { pivot }));
  const unrot = (f) => (angleDeg === 0 ? f : turf.transformRotate(f, angleDeg, { pivot }));

  const rotField = rot(field);

  // แถววิ่งตามละติจูดคงที่ (horizontal) -> กวาดไล่ไปตามแกนละติจูด = index 1
  const axis = direction === 'horizontal' ? 1 : 0;

  // ---- ก้อนที่ขยายระยะเผื่อแล้ว ----
  const blocked = [];
  (obstacles || []).forEach((obs) => {
    const pts = obs && obs.points ? obs.points : obs;
    if (!pts || pts.length < 3) return;
    try {
      let poly = turf.polygon([ringOf(pts)]);
      if (clearance > 0) {
        const b = turf.buffer(poly, clearance, { units: 'meters' });
        if (b) poly = b;
      }
      blocked.push(rot(poly));
    } catch (e) { /* ข้ามก้อนที่คำนวณไม่ได้ */ }
  });

  // ---- พื้นที่ว่างจริง = แปลง - ก้อน ----
  let free = rotField;
  if (blocked.length) {
    try {
      const merged = blocked.length === 1
        ? blocked[0]
        : turf.union(turf.featureCollection(blocked));
      const diff = turf.difference(turf.featureCollection([rotField, merged]));
      if (diff) free = diff;
      else return { cells: [], warnings: ['สิ่งกีดขวางกินพื้นที่ทั้งแปลง'], droppedM2: 0 };
    } catch (e) {
      warnings.push('หักลบสิ่งกีดขวางไม่สำเร็จ — ใช้ทั้งแปลงเป็นเซลล์เดียว');
    }
  }

  /**
   * หาจุดตัด = จุดยอดที่เป็น "สูงสุด/ต่ำสุดเฉพาะที่" บนแกนกวาด
   *
   * ตอนแรกใช้ขอบกล่อง (bbox) ของก้อนแต่ละก้อน ซึ่งผิดเมื่อก้อนหลายก้อน
   * ขยายระยะเผื่อแล้วมาเชื่อมติดกันเป็นก้อนใหญ่รูปร่างเว้า จุดคอดของก้อนใหญ่
   * ก็เป็นจุดที่จำนวนท่อนของแถวเปลี่ยนเหมือนกัน แต่ไม่ได้อยู่บนขอบกล่อง
   *
   * ผลตอนนั้นคือได้เซลล์ที่แถวยังขาดอยู่ข้างใน แล้วมีมุมย้อนกลับ 175° โผล่มา
   * ในเซลล์ที่ควรจะไม่มีก้อนเลย
   *
   * ต้องดูจุดยอดของ "รูปที่รวมกันแล้ว" และของขอบแปลงเองด้วย เพราะแปลงที่
   * ไม่นูนก็ทำให้แถวขาดได้เช่นกัน
   */
  const collectRings = (feature) => {
    const g = feature && (feature.geometry || feature);
    if (!g) return [];
    if (g.type === 'Polygon') return g.coordinates;
    if (g.type === 'MultiPolygon') return g.coordinates.flat();
    return [];
  };

  const bb = turf.bbox(rotField);
  const lo = bb[axis];
  const hi = bb[axis + 2];
  const cuts = new Set([lo, hi]);

  const addCritical = (rings) => {
    rings.forEach((ring) => {
      const n = ring.length - 1;          // จุดสุดท้ายซ้ำกับจุดแรก
      if (n < 3) return;
      for (let i = 0; i < n; i += 1) {
        const prev = ring[(i - 1 + n) % n][axis];
        const cur = ring[i][axis];
        const next = ring[(i + 1) % n][axis];
        // จุดสูงสุดหรือต่ำสุดเฉพาะที่ = ตรงนี้แถวเปลี่ยนจำนวนท่อน
        const isMax = cur >= prev && cur >= next;
        const isMin = cur <= prev && cur <= next;
        if ((isMax || isMin) && cur > lo && cur < hi) cuts.add(cur);
      }
    });
  };

  if (blocked.length) {
    try {
      const mergedBlocked = blocked.length === 1
        ? blocked[0]
        : turf.union(turf.featureCollection(blocked));
      addCritical(collectRings(mergedBlocked));
    } catch (e) {
      blocked.forEach((b) => addCritical(collectRings(b)));
    }
  }
  addCritical(collectRings(rotField));

  /**
   * จุดตัดที่ชิดกันเกินไปทิ้งได้
   *
   * ขอบที่ขยายระยะเผื่อแล้วเป็นส่วนโค้ง จุดยอดบนโค้งจึงเป็นจุดสูงสุดเฉพาะที่
   * เกือบทุกจุด ถ้าเก็บหมดจะได้แถบบางเฉียบเป็นร้อย ๆ แถบ ซึ่งช้าและไร้ประโยชน์
   * เพราะแถบที่บางกว่าระยะห่างแถวก็วางแถวไม่ได้อยู่ดี
   */
  const minGapDeg = (Number(opts.spacing) || 2) / 111320 * 0.5;
  const marks = [];
  [...cuts].sort((a, b) => a - b).forEach((v) => {
    if (!marks.length || v - marks[marks.length - 1] >= minGapDeg) marks.push(v);
  });
  if (marks[marks.length - 1] !== hi) marks[marks.length - 1] = hi;
  if (marks.length < 2) return { cells: [outerLatLng(field)], warnings, droppedM2: 0 };

  // ---- ตัดพื้นที่ว่างเป็นแถบตามจุดตัด แล้วแยกเป็นก้อนที่ต่อกัน ----
  const other = axis === 1 ? 0 : 1;
  const pad = (bb[other + 2] - bb[other]) * 0.05 + 1e-6;
  const oLo = bb[other] - pad;
  const oHi = bb[other + 2] + pad;

  const bands = [];
  for (let i = 0; i < marks.length - 1; i += 1) {
    const a = marks[i];
    const b = marks[i + 1];
    // แถบบางเกินกว่าจะวางแถวได้ ข้ามไปเลย (กันเศษที่เกิดจากก้อนซ้อนกัน)
    if (b - a < 1e-9) continue;
    const corners = axis === 1
      ? [[oLo, a], [oHi, a], [oHi, b], [oLo, b], [oLo, a]]
      : [[a, oLo], [a, oHi], [b, oHi], [b, oLo], [a, oLo]];
    let slab;
    try {
      slab = turf.polygon([corners]);
    } catch (e) { continue; }

    let piece = null;
    try {
      piece = turf.intersect(turf.featureCollection([free, slab]));
    } catch (e) { piece = null; }
    if (!piece) { bands.push([]); continue; }
    bands.push(explode(piece).filter((p) => {
      try { return turf.area(p) > 0.5; } catch (e) { return false; }
    }));
  }

  /**
   * รวมเซลล์ที่ต่อกันแบบ "หนึ่งต่อหนึ่ง" กลับเข้าด้วยกัน
   *
   * ถ้าแถบบนมีเซลล์ A ที่ติดกับเซลล์ B ของแถบล่างเพียงอันเดียว และ B ก็ติดกับ
   * A เพียงอันเดียวเช่นกัน แปลว่าตรงรอยต่อนั้นจำนวนท่อนของแถวไม่ได้เปลี่ยน
   * จึงไม่จำเป็นต้องตัด  รวมกลับแล้วเดินยาวทีเดียวได้เลย ไม่ต้องเสียทางเชื่อม
   */
  const touches = (p, q) => {
    try {
      const inter = turf.intersect(turf.featureCollection([
        turf.buffer(p, 0.05, { units: 'meters' }) || p,
        turf.buffer(q, 0.05, { units: 'meters' }) || q,
      ]));
      return !!inter && turf.area(inter) > 0.02;
    } catch (e) { return false; }
  };

  let merged = bands[0] ? bands[0].slice() : [];
  for (let i = 1; i < bands.length; i += 1) {
    const next = bands[i].slice();
    const linksUp = merged.map((c) => next.filter((n) => touches(c, n)));
    const linksDown = next.map((n) => merged.filter((c) => touches(c, n)));
    const out = [];
    const usedNext = new Set();
    merged.forEach((c, ci) => {
      const up = linksUp[ci];
      if (up.length === 1) {
        const ni = next.indexOf(up[0]);
        if (linksDown[ni].length === 1) {
          try {
            const u = turf.union(turf.featureCollection([c, up[0]]));
            const parts = explode(u);
            // รวมแล้วต้องยังเป็นก้อนเดียว ไม่งั้นแปลว่าแตะกันแค่มุมเดียว
            if (parts.length === 1) {
              out.push(parts[0]);
              usedNext.add(ni);
              return;
            }
          } catch (e) { /* รวมไม่ได้ก็ปล่อยแยกกัน */ }
        }
      }
      out.push(c);   // ปิดท้ายเซลล์นี้ ไม่มีอะไรต่อ
    });
    next.forEach((n, ni) => { if (!usedNext.has(ni)) out.push(n); });
    merged = out;
  }

  // ---- หมุนกลับ + ทิ้งเศษที่เล็กเกินกว่าจะคุ้มค่าเดินทางไปเก็บ ----
  const cells = [];
  let droppedM2 = 0;
  merged.forEach((c) => {
    let a = 0;
    try { a = turf.area(c); } catch (e) { a = 0; }
    if (a < minAreaM2) { droppedM2 += a; return; }
    try { cells.push(outerLatLng(unrot(c))); } catch (e) { droppedM2 += a; }
  });

  if (droppedM2 > 0) {
    warnings.push(`ข้ามเศษพื้นที่เล็ก ๆ รวม ${droppedM2.toFixed(0)} ตร.ม. `
      + '(เล็กกว่าที่จะวางแถวได้ ไปเก็บก็ไม่คุ้มระยะทาง)');
  }
  return { cells, warnings, droppedM2 };
}

/**
 * จัดลำดับการเดินเซลล์ — เดินเซลล์ที่ติดกันต่อเนื่องกันไว้ก่อน
 *
 * ถ้าเลือกเซลล์ถัดไปด้วย "ใกล้ที่สุด" อย่างเดียว จะเกิดการกระโดดข้ามแปลง
 * ไปมา เพราะเซลล์ที่ใกล้ในแนวเส้นตรงอาจมีก้อนคั่นอยู่  จึงให้เซลล์ที่มีขอบ
 * ติดกันได้สิทธิ์ก่อนเสมอ แล้วค่อยถอยไปใช้ระยะทางเมื่อไม่มีเซลล์ติดกันเหลือ
 *
 * @param {Array<Array<[number,number]>>} cells
 * @param {[number,number]|null} startAt จุดเริ่ม (ไม่ส่งมาก็เริ่มที่เซลล์แรก)
 * @returns {number[]} ลำดับ index ของเซลล์
 */
export function orderCells(cells, startAt = null) {
  if (!cells || cells.length === 0) return [];
  if (cells.length === 1) return [0];

  const polys = cells.map((c) => {
    try { return turf.polygon([ringOf(c)]); } catch (e) { return null; }
  });
  const centers = polys.map((p, i) => {
    try { return turf.centroid(p).geometry.coordinates; } catch (e) {
      const c = cells[i];
      return [c[0][1], c[0][0]];
    }
  });

  const near = (a, b) => {
    try {
      return turf.distance(turf.point(a), turf.point(b), { units: 'meters' });
    } catch (e) { return Infinity; }
  };

  // ตารางเซลล์ที่ขอบติดกัน
  const adj = cells.map(() => []);
  for (let i = 0; i < polys.length; i += 1) {
    for (let j = i + 1; j < polys.length; j += 1) {
      if (!polys[i] || !polys[j]) continue;
      try {
        const inter = turf.intersect(turf.featureCollection([
          turf.buffer(polys[i], 0.2, { units: 'meters' }) || polys[i],
          turf.buffer(polys[j], 0.2, { units: 'meters' }) || polys[j],
        ]));
        if (inter && turf.area(inter) > 0.1) { adj[i].push(j); adj[j].push(i); }
      } catch (e) { /* ไม่ติดกัน */ }
    }
  }

  const start = startAt ? [startAt[1], startAt[0]] : centers[0];
  let cur = 0;
  let bestD = Infinity;
  centers.forEach((c, i) => {
    const d = near(start, c);
    if (d < bestD) { bestD = d; cur = i; }
  });

  const order = [cur];
  const seen = new Set([cur]);
  while (order.length < cells.length) {
    // เซลล์ที่ติดกับเซลล์ปัจจุบันก่อน แล้วค่อยดูทั้งแปลง
    const pool = adj[cur].filter((i) => !seen.has(i));
    const from = pool.length
      ? pool
      : cells.map((_, i) => i).filter((i) => !seen.has(i));
    let pick = from[0];
    let pd = Infinity;
    from.forEach((i) => {
      const d = near(centers[cur], centers[i]);
      if (d < pd) { pd = d; pick = i; }
    });
    order.push(pick);
    seen.add(pick);
    cur = pick;
  }
  return order;
}

export default { decomposeCells, orderCells };
