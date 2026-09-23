// ==========================================
// จำลองการวิ่งของ "ขบวนรถ + พ่วง" ไปตามเส้นทางที่วางไว้
// ==========================================
//
// จำลองแบบที่รถจริงวิ่ง ไม่ใช่แค่ลากตามเส้น
// ------------------------------------------
// ป้อน "จุดที่ส่งขึ้นบอร์ดจริง" ให้ตัวจำลองที่ทำตัวเหมือน ArduPilot (roverSim.js)
//
//   * ถึงจุดเมื่อเข้ารัศมี WP_RADIUS · มุมไม่เกิน WP_PIVOT_ANGLE วิ่งผ่านไม่หยุด
//   * มุมเกิน -> เบรกหยุดแล้วหมุนตัวอยู่กับที่ด้วย WP_PIVOT_RATE
//   * อัตราเลี้ยวถูกจำกัดด้วย ATC_STR_RAT_MAX / ATC_TURN_MAX_G / TURN_RADIUS
//
// ค่าทั้งหมดอ่านจากบอร์ดที่ต่ออยู่ (ไม่ได้ต่อ = ใช้ค่าในไฟล์ param ของรถคันนี้)
// พ่วงใช้จลนศาสตร์ล้อไม่ไถลข้างตัวเดียวกับตัวตรวจความปลอดภัย จึงเห็นได้จริงว่า
//
//   * รถหยุดหมุนอยู่กับที่ตรงไหน กี่ครั้ง และพ่วงพับไปกี่องศาตอนนั้น
//   * ตอนวิ่งผ่านโค้ง พ่วงเหวี่ยงไปทางไหน ล้อด้านในตัดเข้าโค้งแค่ไหน
//   * เวลาเล่นเป็นเวลาจริง — ตอนหมุนอยู่กับที่ก็กินเวลาจริงเหมือนหน้างาน
//
// คำนวณทั้งเส้นทางครั้งเดียวตอนเส้นทางเปลี่ยน แล้วเล่นย้อน-เดินหน้าได้ทันที

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { makeLocalFrame } from '../lib/geo';
import { followWaypoints, simParamsFromBoard } from '../lib/roverSim';
import { bboxOf, bodyRect, pointInPoly, trailerWheels } from '../lib/trailer';

const STEP_M = 0.25;         // บันทึกสถานะทุกระยะเท่านี้ (หรือทุก 3° ที่รถหัน)
const TICK_MS = 80;          // ความถี่ในการวาดใหม่

/**
 * หนีบตำแหน่งให้อยู่ในช่วงที่อ่านอาร์เรย์ได้จริง
 *
 * แยกออกมาเป็นฟังก์ชันเพื่อให้ทดสอบได้ เพราะนี่คือจุดที่เคยพังจริง
 */
export function clampIndex(index, total) {
  if (!(total > 0)) return 0;
  if (!Number.isFinite(index)) return 0;
  return Math.max(0, Math.min(Math.floor(index), total - 1));
}

/**
 * แปลงสิ่งกีดขวางเป็นพิกัดท้องถิ่นพร้อมกรอบล้อม
 *
 * ต้องมีกรอบล้อมไว้กรองก่อน ไม่งั้นแปลงที่มีก้อน 33 ก้อนกับเส้นทาง 44,000 สถานะ
 * จะต้องทดสอบจุดในรูปหลายเหลี่ยม 1.4 ล้านครั้งทุกครั้งที่เส้นทางเปลี่ยน
 */
function prepObstacles(obstacles, frame) {
  const out = [];
  for (const ring of obstacles || []) {
    const pts = ring && ring.points ? ring.points : ring;
    if (!pts || pts.length < 3) continue;
    const poly = pts.map((q) => frame.toXY(q));
    out.push({ poly, bbox: bboxOf(poly) });
  }
  return out;
}

/** จุดนี้อยู่ในสิ่งกีดขวางก้อนไหนไหม */
function insideAny(p, obs) {
  for (const o of obs) {
    if (p[0] < o.bbox[0] || p[0] > o.bbox[2] || p[1] < o.bbox[1] || p[1] > o.bbox[3]) continue;
    if (pointInPoly(p, o.poly)) return true;
  }
  return false;
}

/** ดัชนีสถานะสุดท้ายที่เวลาไม่เกิน t (ค้นแบบแบ่งครึ่ง) */
export function indexAtTime(states, t) {
  if (!states || !states.length) return 0;
  let lo = 0;
  let hi = states.length - 1;
  if (t <= states[0].t) return 0;
  if (t >= states[hi].t) return hi;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (states[mid].t <= t) lo = mid; else hi = mid;
  }
  return lo;
}

export function useTrailerSimulation(points, geo, obstacles, boardParams = null) {
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(8);   // เท่าของความเร็วจริง
  const [index, setIndex] = useState(0);
  const idxRef = useRef(0);

  const nav = useMemo(() => simParamsFromBoard(boardParams), [boardParams]);

  // ---- คำนวณสถานะทั้งเส้นทางครั้งเดียว ----
  const sim = useMemo(() => {
    if (!points || points.length < 2 || !geo) return null;
    try {
      const frame = makeLocalFrame(points[0]);
      const xy = points.map((p) => frame.toXY(p));
      const obs = prepObstacles(obstacles, frame);
      const wheelSpanM = geo.cfg.trailerW || 0;
      const states = [];
      let hitsTotal = 0;
      let lastOdo = 0;
      const summary = followWaypoints(xy, {
        nav,
        geo,
        recordStepM: STEP_M,
        onState: (st) => {
          const { left: wl, right: wr } = trailerWheels(st.axle, st.psi, wheelSpanM);
          const hitL = insideAny(wl, obs);
          const hitR = insideAny(wr, obs);
          // นับเป็นระยะที่พ่วงวิ่งทับจริง ไม่ใช่นับจำนวนสถานะ (ตอนหมุนสถานะถี่กว่า)
          if (hitL || hitR) hitsTotal += Math.max(0, st.odo - lastOdo);
          lastOdo = st.odo;
          states.push({
            t: st.t, odo: st.odo, mode: st.mode,
            pos: st.pos, u: st.u, psi: st.psi,
            axle: st.axle, hitch: st.hitch, hitchDeg: st.hitchDeg,
            wl, wr, hitL, hitR,
          });
        },
      });
      if (!states.length) return null;
      // เหตุการณ์หมุนอยู่กับที่ พร้อมพิกัดสำหรับวาดบนแผนที่
      const pivots = summary.pivots.map((p) => ({
        ...p, latlng: frame.toLatLng(p.pos),
      }));
      return { frame, states, hitsTotal, summary, pivots };
    } catch (e) {
      console.error('useTrailerSimulation failed', e);
      return null;
    }
  }, [points, geo, obstacles, nav]);

  const total = sim ? sim.states.length : 0;

  /**
   * ตำแหน่งที่ปลอดภัยจริง ๆ ที่จะเอาไปอ่านอาร์เรย์
   *
   * เวลาเส้นทางถูกแทนที่ด้วยเส้นที่สั้นกว่า (กดสร้างเส้นทางใหม่ · ใช้เครื่องมือ
   * แถวขนาน · ลบหมุด · โหลดไฟล์) sim จะคำนวณใหม่ทันทีตอน render
   * แต่ useEffect ที่รีเซ็ต index กลับเป็น 0 ทำงาน "หลัง" render
   * จึงมี render หนึ่งรอบที่ index ชี้เลยขอบอาร์เรย์ใหม่ แล้วพัง
   * (TypeError: Cannot read properties of undefined (reading 'axle'))
   *
   * หนีบค่าไว้ตรงนี้ที่เดียว ทุกตัวที่อ่าน states จะปลอดภัยตามไปหมด
   */
  const at = clampIndex(index, total);

  // เส้นทางเปลี่ยน = เริ่มใหม่
  useEffect(() => {
    idxRef.current = 0;
    setIndex(0);
    setPlaying(false);
  }, [sim]);

  useEffect(() => {
    if (!playing || !total || !sim) return undefined;
    /**
     * เดินตามเวลาจริงของรถ ไม่ใช่ตามระยะทาง
     *
     * ตอนหมุนอยู่กับที่รถไม่ขยับไปไหนแต่กินเวลาหลายวินาที
     * ถ้าเล่นตามระยะทาง จังหวะหมุนจะวูบผ่านไปจนมองไม่ทัน ทั้งที่เป็นจังหวะที่อันตรายที่สุด
     */
    const states = sim.states;
    let simT = states[Math.min(idxRef.current, total - 1)].t;
    const timer = setInterval(() => {
      simT += speed * (TICK_MS / 1000);
      const i = indexAtTime(states, simT);
      idxRef.current = i;
      if (i >= total - 1) {
        setIndex(total - 1);
        setPlaying(false);
        return;
      }
      setIndex(i);
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [playing, speed, total, sim]);

  const seek = useCallback((i) => {
    const v = Math.max(0, Math.min(total - 1, Math.round(i)));
    idxRef.current = v;
    setIndex(v);
  }, [total]);

  const reset = useCallback(() => { setPlaying(false); seek(0); }, [seek]);

  /** รูปขบวน ณ ตำแหน่งปัจจุบัน — เป็น [lat,lng] พร้อมวาดบนแผนที่ */
  const frameNow = useMemo(() => {
    if (!sim || !sim.states[at]) return null;
    const st = sim.states[at];
    const c = geo.cfg;
    const toLL = sim.frame.toLatLng;
    // ทิศแบบเข็มทิศ (0 = เหนือ) สำหรับหมุนไอคอน
    // ระนาบท้องถิ่นคือ x = ตะวันออก, y = เหนือ จึงเป็น atan2(x, y)
    const compass = (x, y) => ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360;
    return {
      heading: compass(st.u[0], st.u[1]),
      trailerHeading: compass(Math.cos(st.psi), Math.sin(st.psi)),
      hitch: toLL(st.hitch),
      // ต้องวางไอคอนพ่วงที่ "เพลาพ่วง" เพราะไอคอนวาดให้เพลาอยู่กึ่งกลางรูป
      // ซึ่งเป็นจุดเดียวกับจุดที่ CSS transform ใช้หมุน
      axle: toLL(st.axle),
      rover: bodyRect(st.pos, st.u, c.rtkFromFront, geo.rtkToRear, c.roverW / 2).map(toLL),
      trailer: bodyRect(st.axle, [Math.cos(st.psi), Math.sin(st.psi)], geo.axleToFront, c.axleToRear, c.trailerW / 2).map(toLL),
      drawbar: [toLL(st.hitch), toLL(st.axle)],
      rtk: toLL(st.pos),
      hitchDeg: st.hitchDeg,
      overLimit: Math.abs(st.hitchDeg) >= geo.jackknifeDeg,
      // กำลังหมุนอยู่กับที่ไหม — แผงจะได้บอกให้ชัดว่าจังหวะนี้คืออะไร
      pivoting: st.mode === 'pivot',
      timeS: st.t,
    };
  }, [sim, at, geo]);

  // ร่องรอยที่ "เพลาพ่วง" วิ่งผ่านมาแล้ว — เห็นชัดว่าพ่วงกินเข้าในโค้งแค่ไหน
  const trail = useMemo(() => {
    if (!sim) return [];
    const out = [];
    const every = Math.max(1, Math.ceil(at / 1500));
    for (let i = 0; i <= at; i += every) out.push(sim.frame.toLatLng(sim.states[i].axle));
    return out;
  }, [sim, at]);

  /**
   * ร่องรอยของ "ล้อสองข้าง" ของพ่วง
   *
   * เพลาบอกแค่แนวกลาง ซึ่งไม่พอจะรู้ว่าพ่วงกินที่กว้างแค่ไหนตอนเลี้ยว
   * ล้อด้านในจะตัดเข้าโค้งลึกกว่าเพลาเสมอ และเป็นตัวที่ไปโดนสิ่งกีดขวางก่อน
   */
  const wheelTrail = useMemo(() => {
    if (!sim) return { left: [], right: [] };
    const left = [];
    const right = [];
    const every = Math.max(1, Math.ceil(at / 1500));
    for (let i = 0; i <= at; i += every) {
      left.push(sim.frame.toLatLng(sim.states[i].wl));
      right.push(sim.frame.toLatLng(sim.states[i].wr));
    }
    return { left, right };
  }, [sim, at]);

  /** จุดที่ล้อพ่วงทับสิ่งกีดขวาง (เฉพาะช่วงที่วิ่งผ่านมาแล้ว) */
  const wheelHits = useMemo(() => {
    if (!sim) return [];
    const out = [];
    for (let i = 0; i <= at; i += 1) {
      const st = sim.states[i];
      if (st.hitL) out.push(sim.frame.toLatLng(st.wl));
      if (st.hitR) out.push(sim.frame.toLatLng(st.wr));
      if (out.length >= 400) break;   // พอให้เห็นว่าตรงไหน ไม่ต้องวาดทุกจุด
    }
    return out;
  }, [sim, at]);

  const wheelHitsSoFar = useMemo(() => {
    if (!sim) return 0;
    let m = 0;
    for (let i = 1; i <= at; i += 1) {
      const st = sim.states[i];
      if (st.hitL || st.hitR) m += st.odo - sim.states[i - 1].odo;
    }
    return m;
  }, [sim, at]);

  /** จำนวนครั้งที่หมุนอยู่กับที่ไปแล้ว ณ ตำแหน่งที่เล่นถึง */
  const pivotsSoFar = useMemo(() => {
    if (!sim || !sim.states[at]) return 0;
    const t = sim.states[at].t;
    return sim.pivots.filter((p) => p.t <= t).length;
  }, [sim, at]);

  const maxHitchSoFar = useMemo(() => {
    if (!sim) return 0;
    let m = 0;
    for (let i = 0; i <= at; i++) m = Math.max(m, Math.abs(sim.states[i].hitchDeg));
    return m;
  }, [sim, at]);

  return {
    available: !!sim,
    total,
    index: at,
    playing, setPlaying,
    speed, setSpeed,
    seek, reset,
    frameNow,
    trail,
    wheelTrail,
    wheelHits,
    // ระยะทางที่ล้อพ่วงทับสิ่งกีดขวาง (เมตร) — นับทั้งเส้นทาง ไม่ต้องเล่นจนจบก็รู้
    wheelHitM: sim ? sim.hitsTotal : 0,
    wheelHitSoFarM: wheelHitsSoFar,
    maxHitchSoFar,
    distanceM: sim && sim.states[at] ? sim.states[at].odo : 0,
    totalM: sim ? sim.states[total - 1].odo : 0,
    // เวลาจริงที่รถใช้ (รวมเวลาหยุดหมุน)
    timeS: sim && sim.states[at] ? sim.states[at].t : 0,
    totalTimeS: sim ? sim.summary.timeS : 0,
    // ทุกจุดที่รถหยุดหมุนอยู่กับที่ — ใช้วาดบนแผนที่และเตือนก่อนอัปโหลด
    pivots: sim ? sim.pivots : [],
    pivotsSoFar,
    pivotsOverLimit: sim ? sim.summary.pivotsOverLimit : 0,
    maxHitchDeg: sim ? sim.summary.maxHitchDeg : 0,
    maxCrossTrackM: sim ? sim.summary.maxCrossTrackM : 0,
    // ตัวจำลองวิ่งไม่ถึงจุดสุดท้าย (เช่นจุดวนจนเกินเวลา) — ต้องบอกผู้ใช้ ไม่ใช่เงียบ
    stuck: sim ? sim.summary.stuck : false,
    nav,
  };
}

export default useTrailerSimulation;
