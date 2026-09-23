// ==========================================
// อ่าน/เขียนไฟล์ภารกิจในรูปแบบเดียวกับ Mission Planner 100%
// ==========================================
//
// อ้างอิงจากซอร์สโค้ดจริงของ Mission Planner ใน mp_src/ :
//
//  1) .waypoints  (QGC WPL 110)
//     mp_src/GCSViews/FlightPlanner.cs  ->  savewaypoints()  บรรทัด ~6110
//     บรรทัด HOME :  "0\t1\t0\t16\t0\t0\t0\t0\t{lat:0.0000000}\t{lng:0.0000000}\t{alt:0.000000}\t1"
//     บรรทัดอื่น  :  "{seq}\t0\t{frame}\t{cmd}\t{p1..p4:0.00000000}\t{lat:0.00000000}\t{lng:0.00000000}\t{alt:0.000000}\t1"
//     สังเกต: HOME ใช้ทศนิยม 7 ตำแหน่งและ p1..p4 เขียนเป็นเลขจำนวนเต็ม "0"
//             ส่วนบรรทัดอื่นใช้ 8 ตำแหน่ง  (ตรงกับ ex_wayoint_v2.waypoints)
//
//  2) .mission  (Mission JSON)
//     mp_src/ExtLibs/Utilities/MissionFile.cs -> MissionFile.ConvertFromLocationwps()
//     mp_src/ExtLibs/Utilities/locationwp.cs  -> operator MissionFile.Item(Locationwp)
//     ลำดับ params = [p1, p2, p3, p4, lat, lng, alt]
//     plannedHomePosition = params.Skip(4) = [lat, lng, alt]
//     JSON ใช้ Newtonsoft Formatting.Indented = ย่อหน้า 2 ช่อง
//     ลำดับคีย์ต้องตรงตามลำดับ property ในคลาส C#
//
// อ่านไฟล์ได้ทั้งสองแบบ ทำให้ไฟล์ที่ export จากเว็บนี้เปิดใน Mission Planner ได้
// และไฟล์ที่ save จาก Mission Planner ก็เปิดในเว็บนี้ได้เช่นกัน

import { MAV_CMD, MAV_FRAME_GLOBAL, MAV_FRAME_GLOBAL_RELATIVE_ALT } from '../config.js';

// ------------------------------------------------------------------
// โครงสร้างกลาง (เทียบเท่า Locationwp ของ Mission Planner)
// ------------------------------------------------------------------

/**
 * @typedef {object} MissionItem
 * @property {number} seq
 * @property {number} frame
 * @property {number} command
 * @property {number} current
 * @property {number} autocontinue
 * @property {number} p1
 * @property {number} p2
 * @property {number} p3
 * @property {number} p4
 * @property {number} lat
 * @property {number} lng
 * @property {number} alt
 */

export function makeItem(over = {}) {
  return {
    seq: 0,
    frame: MAV_FRAME_GLOBAL_RELATIVE_ALT,
    command: MAV_CMD.NAV_WAYPOINT,
    current: 0,
    autocontinue: 1,
    p1: 0,
    p2: 0,
    p3: 0,
    p4: 0,
    lat: 0,
    lng: 0,
    alt: 0,
    ...over,
  };
}

/**
 * สร้างรายการภารกิจแบบเดียวกับ Mission Planner จากลิสต์พิกัด
 *
 * โครงสร้างที่ได้จะเป็น:
 *   seq 0        = HOME        (frame 0 / GLOBAL, cmd 16, current 1)
 *   seq 1..N     = NAV_WAYPOINT (frame 3 / GLOBAL_RELATIVE_ALT, cmd 16)
 *   seq N+1      = RETURN_TO_LAUNCH (ถ้าเปิดใช้)
 *
 * @param {Array<[number,number]>} points  พิกัด [lat,lng]
 * @param {object} opts
 * @param {[number,number]|null} opts.home   ตำแหน่ง HOME จริงของรถ (ถ้าไม่ส่งจะใช้จุดแรก)
 * @param {number} opts.homeAlt              ความสูง HOME (AMSL)
 * @param {number} opts.defaultAlt           ความสูง waypoint (relative)
 * @param {boolean} opts.rtlAtEnd            ใส่ RETURN_TO_LAUNCH ท้ายภารกิจ
 * @returns {MissionItem[]}
 */
export function buildMissionItems(points, opts = {}) {
  const { home = null, homeAlt = 0, defaultAlt = 0, rtlAtEnd = false } = opts;

  const items = [];
  const homePt = home && home[0] ? home : points[0] || [0, 0];

  // seq 0 = HOME  (Mission Planner: home.frame = MAV_FRAME.GLOBAL, home.id = WAYPOINT)
  items.push(
    makeItem({
      seq: 0,
      frame: MAV_FRAME_GLOBAL,
      command: MAV_CMD.NAV_WAYPOINT,
      current: 1,
      lat: homePt[0],
      lng: homePt[1],
      alt: homeAlt,
    })
  );

  points.forEach((pt, i) => {
    items.push(
      makeItem({
        seq: i + 1,
        frame: MAV_FRAME_GLOBAL_RELATIVE_ALT,
        command: MAV_CMD.NAV_WAYPOINT,
        lat: pt[0],
        lng: pt[1],
        alt: defaultAlt,
      })
    );
  });

  if (rtlAtEnd) {
    items.push(
      makeItem({
        seq: items.length,
        frame: MAV_FRAME_GLOBAL_RELATIVE_ALT,
        command: MAV_CMD.NAV_RETURN_TO_LAUNCH,
        lat: 0,
        lng: 0,
        alt: 0,
      })
    );
  }

  return items;
}

/** ดึงเฉพาะพิกัดของคำสั่งที่มีตำแหน่ง (ข้าม HOME) ออกมาเป็น [lat,lng][] */
export function itemsToPoints(items, { skipHome = true } = {}) {
  const out = [];
  items.forEach((it, i) => {
    if (skipHome && i === 0) return;
    if (it.command !== MAV_CMD.NAV_WAYPOINT) return;
    if (!it.lat && !it.lng) return;
    out.push([it.lat, it.lng]);
  });
  return out;
}

// ------------------------------------------------------------------
// 1) QGC WPL 110  (.waypoints / .txt)
// ------------------------------------------------------------------

const f7 = (v) => Number(v).toFixed(7);
const f8 = (v) => Number(v).toFixed(8);
const f6 = (v) => Number(v).toFixed(6);

/**
 * เขียนไฟล์ .waypoints ให้ตรงกับ Mission Planner ทุกตัวอักษร
 * @param {MissionItem[]} items  รายการที่ index 0 ต้องเป็น HOME
 * @returns {string}
 */
export function writeWaypointsFile(items) {
  if (!items || items.length === 0) return 'QGC WPL 110\n';

  const lines = ['QGC WPL 110'];

  // บรรทัด HOME - Mission Planner เขียน p1..p4 เป็นเลข "0" ตรง ๆ และ lat/lng 7 ตำแหน่ง
  const h = items[0];
  lines.push(['0', '1', '0', '16', '0', '0', '0', '0', f7(h.lat), f7(h.lng), f6(h.alt), '1'].join('\t'));

  for (let i = 1; i < items.length; i++) {
    const it = items[i];
    lines.push(
      [
        String(i),
        '0',
        String(it.frame),
        String(it.command),
        f8(it.p1),
        f8(it.p2),
        f8(it.p3),
        f8(it.p4),
        f8(it.lat),
        f8(it.lng),
        f6(it.alt),
        '1',
      ].join('\t')
    );
  }

  return lines.join('\n') + '\n';
}

/**
 * อ่านไฟล์ .waypoints (ตรรกะเดียวกับ WaypointFile.ReadWaypointFile ของ Mission Planner)
 * @returns {MissionItem[]}
 */
export function readWaypointsFile(text) {
  const lines = text.split(/\r?\n/);
  if (!lines[0] || !lines[0].includes('QGC WPL')) {
    throw new Error('ไฟล์ไม่ถูกต้อง: ไม่พบหัวไฟล์ "QGC WPL"');
  }

  const items = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;
    const c = line.split(/[\t ,]+/).filter((s) => s !== '');
    if (c.length <= 9) continue;

    // ถ้าไฟล์ไม่ได้เริ่มที่ seq 0 ให้แทรก HOME เปล่า (เหมือน Mission Planner)
    if (items.length === 0 && c[0] !== '0') items.push(makeItem({ seq: 0, frame: MAV_FRAME_GLOBAL }));

    items.push(
      makeItem({
        seq: items.length,
        current: parseInt(c[1], 10) || 0,
        frame: parseInt(c[2], 10) || 0,
        command: parseInt(c[3], 10) || 0,
        p1: parseFloat(c[4]) || 0,
        p2: parseFloat(c[5]) || 0,
        p3: parseFloat(c[6]) || 0,
        p4: parseFloat(c[7]) || 0,
        lat: parseFloat(c[8]) || 0,
        lng: parseFloat(c[9]) || 0,
        alt: parseFloat(c[10]) || 0,
        autocontinue: c.length > 11 ? parseInt(c[11], 10) || 0 : 1,
      })
    );
  }
  return items;
}

// ------------------------------------------------------------------
// 2) Mission JSON  (.mission)
// ------------------------------------------------------------------

/**
 * สร้าง object ตรงตามคลาส MissionFile.RootObject ของ Mission Planner
 * ลำดับคีย์และค่า null ทุกตัวถูกไล่ให้ตรงกับไฟล์ที่ Mission Planner เขียนออกมา
 * (เทียบกับ ex_wayoint.mission)
 */
export function buildMissionJson(items, { frame = MAV_FRAME_GLOBAL_RELATIVE_ALT } = {}) {
  const home = items[0] || makeItem();

  const toItem = (it) => ({
    autoContinue: false, // Mission Planner ไม่ได้เซ็ตค่านี้ -> default(bool) = false
    command: it.command,
    doJumpId: 0, // = Locationwp._seq ซึ่งเป็น 0 เมื่อสร้างจาก UI
    frame,
    params: [it.p1, it.p2, it.p3, it.p4, it.lat, it.lng, it.alt],
    type: null,
    TransectStyleComplexItem: null,
    angle: null,
    complexItemType: null,
    entryLocation: null,
    flyAlternateTransects: null,
    polygon: null,
    splitConcavePolygons: null,
    version: null,
  });

  return {
    fileType: null,
    geoFence: null,
    groundStation: 'MissionPlanner',
    mission: {
      cruiseSpeed: 0,
      firmwareType: 0,
      hoverSpeed: 0,
      items: items.slice(1).map(toItem), // ข้าม HOME (Mission Planner ทำแบบเดียวกัน)
      plannedHomePosition: [home.lat, home.lng, home.alt],
      vehicleType: 0,
      version: 0,
    },
    rallyPoints: null,
    version: 1,
  };
}

// C# (Newtonsoft) เขียน double ที่มีค่าเป็นจำนวนเต็มด้วย ".0" ต่อท้ายเสมอ เช่น 20.0 / 0.0
// ส่วน int เขียนเป็น 20 เฉย ๆ  ต้องแยกให้ถูกไม่งั้นไฟล์จะไม่ตรงกับของ Mission Planner
// นอกจากนี้ Newtonsoft ใช้ format "R" (round-trip) ของ .NET ซึ่งลองพิมพ์ 15 หลักนัยสำคัญก่อน
// ถ้าอ่านกลับแล้วไม่ได้ค่าเดิมจึงใช้ 17 หลัก  ต่างจาก JS ที่พิมพ์สั้นที่สุดเสมอ
// (เช่น float 0.462f -> double  .NET เขียน 0.46200001239776611 แต่ JS เขียน 0.4620000123977661)
const trimZeros = (s) => (s.includes('e') || s.includes('E') ? s : s.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, ''));

const csDouble = (v) => {
  const n = Number(v) || 0;
  if (Number.isInteger(n)) return n.toFixed(1);
  const s15 = trimZeros(n.toPrecision(15));
  if (Number(s15) === n) return s15;
  return trimZeros(n.toPrecision(17));
};

/**
 * เขียนไฟล์ .mission
 * ใช้ตัว serializer เองแทน JSON.stringify เพื่อให้ตัวเลขในฟิลด์ที่ C# ประกาศเป็น
 * double (params, plannedHomePosition) ออกมาเป็น "20.0" เหมือน Newtonsoft
 * ย่อหน้า 2 ช่อง = Formatting.Indented
 */
export function writeMissionFile(items, opts) {
  const root = buildMissionJson(items, opts);
  const pad = (n) => '  '.repeat(n);

  const doubleArray = (arr, d) =>
    '[\n' + arr.map((v) => pad(d + 1) + csDouble(v)).join(',\n') + '\n' + pad(d) + ']';

  const scalar = (v) => (v === null || v === undefined ? 'null' : JSON.stringify(v));

  const itemBlock = (it, d) => {
    const keys = Object.keys(it);
    const body = keys
      .map((k) => {
        const val = k === 'params' ? doubleArray(it[k], d + 1) : scalar(it[k]);
        return `${pad(d + 1)}${JSON.stringify(k)}: ${val}`;
      })
      .join(',\n');
    return '{\n' + body + '\n' + pad(d) + '}';
  };

  const m = root.mission;
  const itemsBlock =
    m.items.length === 0
      ? '[]'
      : '[\n' + m.items.map((it) => pad(3) + itemBlock(it, 3)).join(',\n') + '\n' + pad(2) + ']';

  return (
    '{\n' +
    `${pad(1)}"fileType": ${scalar(root.fileType)},\n` +
    `${pad(1)}"geoFence": ${scalar(root.geoFence)},\n` +
    `${pad(1)}"groundStation": ${scalar(root.groundStation)},\n` +
    `${pad(1)}"mission": {\n` +
    `${pad(2)}"cruiseSpeed": ${m.cruiseSpeed},\n` +
    `${pad(2)}"firmwareType": ${m.firmwareType},\n` +
    `${pad(2)}"hoverSpeed": ${m.hoverSpeed},\n` +
    `${pad(2)}"items": ${itemsBlock},\n` +
    `${pad(2)}"plannedHomePosition": ${doubleArray(m.plannedHomePosition, 2)},\n` +
    `${pad(2)}"vehicleType": ${m.vehicleType},\n` +
    `${pad(2)}"version": ${m.version}\n` +
    `${pad(1)}},\n` +
    `${pad(1)}"rallyPoints": ${scalar(root.rallyPoints)},\n` +
    `${pad(1)}"version": ${root.version}\n` +
    '}'
  );
}

/** อ่านไฟล์ .mission -> MissionItem[] (index 0 = HOME) */
export function readMissionFile(text) {
  const root = JSON.parse(text);
  if (!root || !root.mission) throw new Error('ไฟล์ .mission ไม่ถูกต้อง');

  const items = [];
  const hp = root.mission.plannedHomePosition || [0, 0, 0];
  items.push(
    makeItem({
      seq: 0,
      frame: MAV_FRAME_GLOBAL,
      command: MAV_CMD.NAV_WAYPOINT,
      current: 1,
      lat: hp[0] || 0,
      lng: hp[1] || 0,
      alt: hp[2] || 0,
    })
  );

  const pushSimple = (mi) => {
    const p = mi.params || [];
    items.push(
      makeItem({
        seq: items.length,
        frame: mi.frame ?? MAV_FRAME_GLOBAL_RELATIVE_ALT,
        command: mi.command ?? MAV_CMD.NAV_WAYPOINT,
        p1: p[0] || 0,
        p2: p[1] || 0,
        p3: p[2] || 0,
        p4: p[3] || 0,
        lat: p[4] || 0,
        lng: p[5] || 0,
        alt: p[6] || 0,
      })
    );
  };

  (root.mission.items || []).forEach((mi) => {
    // ComplexItem (Survey ของ QGroundControl) เก็บ waypoint จริงไว้ข้างใน
    if (mi.type === 'ComplexItem' && mi.TransectStyleComplexItem?.Items) {
      mi.TransectStyleComplexItem.Items.forEach(pushSimple);
      return;
    }
    pushSimple(mi);
  });

  return items;
}

// ------------------------------------------------------------------
// ตัวช่วยเลือกฟอร์แมตอัตโนมัติจากชื่อไฟล์
// ------------------------------------------------------------------

export function parseMissionText(filename, text) {
  const name = (filename || '').toLowerCase();
  if (name.endsWith('.mission') || text.trimStart().startsWith('{')) return readMissionFile(text);
  return readWaypointsFile(text);
}

export function downloadTextFile(filename, content) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
