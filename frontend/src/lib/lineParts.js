// ==========================================
// เส้นตรงที่วาดต่อกันได้เรื่อย ๆ — จัดการเป็น "ท่อน"
// ==========================================
//
// ปัญหาเดิม
// --------
// เครื่องมือเส้นตรงวาดได้ครั้งละหนึ่งเส้น และการวาดครั้งใหม่ "ทับ" ของเดิมทิ้ง
// เส้นทางยาว ๆ ที่มีหลายช่วงจึงต้องวาดรวดเดียวให้จบ พลาดตรงไหนต้องเริ่มใหม่หมด
//
// แนวคิดของตัวนี้
// --------------
// เก็บเส้นเป็น "จุดเรียงกันชุดเดียว" เหมือนเดิมทุกประการ (ตัวคำนวณเส้นทาง
// ตัวบันทึกไฟล์ และเครื่องมือแถวขนาน จึงไม่ต้องแก้อะไรเลย) แต่จำเพิ่มว่า
// "ท่อนใหม่เริ่มที่จุดที่เท่าไร" ไว้ในอาร์เรย์ breaks
//
//      savedLine = [p0 p1 p2 p3 p4 p5 p6]
//      breaks    = [3, 5]
//      -> ท่อน 1 = p0..p2 · ท่อน 2 = p3..p4 · ท่อน 3 = p5..p6
//
// ท่อนต่อกันด้วยจุดที่อยู่ติดกันในอาร์เรย์ (ปลายท่อนก่อน -> หัวท่อนถัดไป)
// ไม่ต้องมีจุดซ้ำคั่น เส้นจึงต่อเนื่องจริงทั้งเส้น

/** ทำให้รายการรอยต่อสะอาด: เรียง ไม่ซ้ำ และอยู่ในช่วงที่มีจริง */
export function normalizeBreaks(breaks, lineLength) {
  if (!Array.isArray(breaks) || lineLength <= 0) return [];
  const seen = new Set();
  const out = [];
  breaks
    .map((b) => Math.floor(Number(b)))
    .filter((b) => Number.isFinite(b) && b > 0 && b < lineLength)
    .sort((a, b) => a - b)
    .forEach((b) => { if (!seen.has(b)) { seen.add(b); out.push(b); } });
  return out;
}

/**
 * แบ่งเส้นออกเป็นท่อน
 *
 * @returns {Array<{index:number, from:number, to:number, points:Array}>}
 *          from/to = ดัชนีจุดแรก/จุดสุดท้ายของท่อนนั้นในเส้นเต็ม (รวมปลายทั้งสอง)
 */
export function partsOf(line, breaks) {
  if (!line || line.length === 0) return [];
  const bs = normalizeBreaks(breaks, line.length);
  const starts = [0, ...bs];
  return starts.map((from, i) => {
    const to = i + 1 < starts.length ? starts[i + 1] - 1 : line.length - 1;
    return { index: i, from, to, points: line.slice(from, to + 1) };
  });
}

/**
 * จุดที่ใช้วาดท่อนนั้นบนแผนที่
 *
 * ต้องดึงจุดสุดท้ายของท่อนก่อนหน้ามาด้วยหนึ่งจุด ไม่งั้นเส้นจะดูขาดเป็นช่วง ๆ
 * ตรงรอยต่อ ทั้งที่ของจริงต่อกันสนิท
 */
export function partPolyline(line, part) {
  if (!line || !part) return [];
  const from = Math.max(0, part.from - (part.index > 0 ? 1 : 0));
  return line.slice(from, part.to + 1);
}

/** ท่อนนี้คือท่อนที่เท่าไร เมื่อรู้ว่าเป็นจุดที่ idx ของเส้นเต็ม */
export function partOfIndex(breaks, lineLength, idx) {
  const bs = normalizeBreaks(breaks, lineLength);
  let n = 0;
  for (const b of bs) { if (idx >= b) n += 1; else break; }
  return n;
}

/**
 * ต่อท่อนใหม่ท้ายเส้นเดิม
 *
 * @param {Array} line   เส้นเดิม (ว่างได้)
 * @param {Array} breaks รอยต่อเดิม
 * @param {Array} draft  จุดที่เพิ่งวาด
 * @returns {{line:Array, breaks:Array}}
 */
export function appendPart(line, breaks, draft) {
  const base = Array.isArray(line) ? line : [];
  const add = (draft || []).filter((p) => Array.isArray(p) && p.length >= 2);
  if (!add.length) return { line: base, breaks: normalizeBreaks(breaks, base.length) };
  if (!base.length) return { line: add.slice(), breaks: [] };
  return {
    line: [...base, ...add],
    breaks: normalizeBreaks([...(breaks || []), base.length], base.length + add.length),
  };
}

/**
 * ลบท่อนหนึ่งท่อนทิ้ง
 *
 * ลบท่อนกลาง เส้นที่เหลือจะต่อกันตรง ๆ ข้ามช่วงที่หายไป ซึ่งเป็นสิ่งที่
 * คาดเดาได้ที่สุด (รถวิ่งจากปลายท่อนก่อนไปหัวท่อนถัดไปโดยตรง)
 * เหลือท่อนเดียวแล้วลบ = เส้นหายทั้งเส้น
 */
export function removePart(line, breaks, partIndex) {
  const parts = partsOf(line, breaks);
  if (!parts.length || partIndex < 0 || partIndex >= parts.length) {
    return { line: line || [], breaks: normalizeBreaks(breaks, (line || []).length) };
  }
  if (parts.length === 1) return { line: [], breaks: [] };

  const cut = parts[partIndex];
  const removed = cut.to - cut.from + 1;
  const nextLine = [...line.slice(0, cut.from), ...line.slice(cut.to + 1)];

  // รอยต่อที่อยู่หลังช่วงที่ลบต้องเลื่อนขึ้นตามจำนวนจุดที่หายไป
  const nextBreaks = [];
  parts.forEach((p, i) => {
    if (i === 0 || i === partIndex) return;
    nextBreaks.push(p.from > cut.to ? p.from - removed : p.from);
  });
  return { line: nextLine, breaks: normalizeBreaks(nextBreaks, nextLine.length) };
}

/** ลบจุดเดียวออกจากเส้น แล้วขยับรอยต่อให้ถูก (ใช้ตอนแก้ไขทีละจุด) */
export function removeVertex(line, breaks, idx) {
  if (!line || idx < 0 || idx >= line.length) {
    return { line: line || [], breaks: normalizeBreaks(breaks, (line || []).length) };
  }
  const nextLine = line.filter((_, i) => i !== idx);
  const nextBreaks = normalizeBreaks(breaks, line.length)
    .map((b) => (b > idx ? b - 1 : b))
    .filter((b) => b > 0 && b < nextLine.length);
  return { line: nextLine, breaks: normalizeBreaks(nextBreaks, nextLine.length) };
}

export default {
  normalizeBreaks, partsOf, partPolyline, partOfIndex, appendPart, removePart, removeVertex,
};
