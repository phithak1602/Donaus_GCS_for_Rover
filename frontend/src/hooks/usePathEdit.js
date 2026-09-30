// ==========================================
// แก้ไขเส้นทางเองหลังคำนวณเสร็จ
// ==========================================
//
// ปัญหาที่หน้างานเจอ
// ----------------
// คำนวณเส้นทางแล้วส่วนใหญ่ใช้ได้ แต่มีบางมุมที่หักเกินจนรถต้องหยุดหมุน
// (และถ้ามีพ่วงก็พับชนตัวรถ) ซึ่งผู้ใช้อยากขยับเองนิดเดียว ไม่ใช่คำนวณใหม่ทั้งเส้น
//
// เดิมทำไม่ได้จริง เพราะ MissionPath ซ่อนหมุดทิ้งเมื่อเส้นทางเกิน 150 จุด
// (ภารกิจจริง 500-1,400 จุด) จึงไม่มีหมุดให้จับเลยสักจุด
//
// ตัวนี้ดูแลสามอย่าง
//   1. หาว่ามุมไหน "เกิน" — วัดจากจุดที่ส่งขึ้นรถจริงด้วยตัวจำลอง ไม่ใช่มุมบนเส้นที่วาด
//   2. ซ่อมทีละจุดด้วยคำสั่งสำเร็จรูป (ปัดมุม · ตีวง · ลบจุด) พร้อมดูผลก่อนใช้
//   3. ย้อนกลับได้ทุกขั้น และกลับไปเส้นทางตอนเริ่มแก้ได้ในคลิกเดียว
//
// การลาก/แทรก/ลบจุดด้วยมือ ยังใช้ตัวจัดการเดิมของหน้าวางแผน (ซึ่งดูแลเรื่อง
// ขาเชื่อมจุดจอดไว้แล้ว) ตัวนี้แค่เก็บประวัติให้ก่อนที่การแก้จะเกิดขึ้น

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  findPathProblems, fixRoundCorner, fixLoopTurn, fixDeletePoint,
  movePoint, insertPointAt, nudgePoint, midpointOf, legsAround, turnDegAt,
} from '../lib/pathEdit';

const EMPTY = {
  problems: [], pivotCount: 0, jackknifeCount: 0, maxHitchDeg: 0, simOk: true, ok: true,
};

/** เก็บประวัติไว้เท่านี้ก็เกินพอสำหรับการแก้มือ และไม่กินหน่วยความจำ */
const MAX_HISTORY = 50;

/**
 * @param {object} plan ผลจาก useMissionPlan
 * @param {object} opts
 * @param {object} [opts.nav]   ค่านำทางของบอร์ด (simParamsFromBoard)
 * @param {object} [opts.geo]   รูปทรงขบวนพ่วง (null = ไม่มีพ่วง)
 * @param {boolean} [opts.checkJackknife] ตรวจมุมพับพ่วงด้วย (หน้าโหมดพ่วง)
 * @param {number} [opts.pivotAngleDeg] WP_PIVOT_ANGLE จากบอร์ด
 * @param {number} [opts.radius] รัศมีวงเลี้ยวที่ใช้ตอนซ่อม
 * @param {object} [opts.range] ช่วงจุดที่แก้ได้ {from, to} (กันไม่ให้ไปยุ่งขาเชื่อมจุดจอด)
 */
export function usePathEdit(plan, opts = {}) {
  const [enabled, setEnabled] = useState(false);
  const [past, setPast] = useState([]);
  const [future, setFuture] = useState([]);
  const [cursor, setCursor] = useState(0);
  const [message, setMessage] = useState('');
  const [flyTarget, setFlyTarget] = useState(null);
  const [preview, setPreview] = useState(null);
  const [analysis, setAnalysis] = useState(EMPTY);
  /** จุดที่ผู้ใช้เลือกอยู่ (เลขจุดของเส้นทาง) — ปุ่มทุกปุ่มทำงานกับจุดนี้ */
  const [picked, setPicked] = useState(null);
  /** ระยะที่ปุ่มลูกศรขยับต่อหนึ่งคลิก (เมตร) */
  const [stepM, setStepM] = useState(0.25);
  const [busy, setBusy] = useState(false);
  const baseline = useRef(null);

  const points = plan.rawWaypoints;
  const upload = plan.uploadPlan?.points;

  // ---- ประวัติย้อนกลับ ----
  const snapshot = useCallback(() => {
    setPast((p) => [...p.slice(-(MAX_HISTORY - 1)), points]);
    setFuture([]);
  }, [points]);

  const commit = useCallback((next) => {
    snapshot();
    plan.setRawWaypoints(next);
    setPreview(null);
  }, [snapshot, plan]);

  const undo = useCallback(() => {
    setPast((p) => {
      if (!p.length) return p;
      setFuture((f) => [points, ...f].slice(0, MAX_HISTORY));
      plan.setRawWaypoints(p[p.length - 1]);
      return p.slice(0, -1);
    });
    setPreview(null);
  }, [points, plan]);

  const redo = useCallback(() => {
    setFuture((f) => {
      if (!f.length) return f;
      setPast((p) => [...p.slice(-(MAX_HISTORY - 1)), points]);
      plan.setRawWaypoints(f[0]);
      return f.slice(1);
    });
    setPreview(null);
  }, [points, plan]);

  /** กลับไปเส้นทางตอนที่เพิ่งเปิดโหมดแก้ไข */
  const reset = useCallback(() => {
    if (baseline.current && baseline.current !== points) commit(baseline.current);
  }, [commit, points]);

  // เปิดโหมดแก้ไขครั้งใด จำเส้นทางตั้งต้นไว้เสมอ
  useEffect(() => {
    if (enabled) {
      baseline.current = points;
      setPast([]);
      setFuture([]);
      setMessage('');
    } else {
      setPreview(null);
    }
    // ตั้งใจดูแค่ตอนสวิตช์เปลี่ยน ไม่ใช่ทุกครั้งที่เส้นทางเปลี่ยน
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  // ---- หาจุดที่เกินเกณฑ์ ----
  //
  // หน่วงไว้ก่อนคำนวณ เพราะระหว่างลากจุดเส้นทางเปลี่ยนรัวมาก
  // และการวิ่งตัวจำลองทั้งเส้นใช้เวลาราว 0.2-0.4 วินาทีบนภารกิจจริง
  useEffect(() => {
    if (!enabled || !points || points.length < 3 || !upload || upload.length < 2) {
      setAnalysis(EMPTY);
      return undefined;
    }
    setBusy(true);
    const id = setTimeout(() => {
      try {
        setAnalysis(findPathProblems(points, upload, {
          nav: opts.nav,
          geo: opts.geo,
          checkJackknife: opts.checkJackknife,
        }));
      } catch (e) {
        console.error('findPathProblems failed', e);
        setAnalysis(EMPTY);
      } finally {
        setBusy(false);
      }
    }, 350);
    return () => clearTimeout(id);
  }, [enabled, points, upload, opts.nav, opts.geo, opts.checkJackknife]);

  /**
   * เฉพาะจุดที่แก้ได้จริง
   *
   * จุดบนขาเชื่อมไป-กลับจุดจอดมีตัวแก้ของตัวเองอยู่แล้ว (ลากได้ในแผงจุดจอด)
   * ถ้าปล่อยให้ซ่อมจากตรงนี้ด้วย จำนวนจุดหัว-ท้ายจะเพี้ยนแล้วขาเชื่อมหลุด
   */
  const problems = useMemo(() => {
    const r = opts.range;
    if (!r) return analysis.problems;
    return analysis.problems.filter((p) => p.index >= r.from && p.index <= r.to);
  }, [analysis.problems, opts.range]);

  useEffect(() => {
    setCursor((c) => (problems.length ? Math.min(c, problems.length - 1) : 0));
  }, [problems.length]);

  const current = problems[cursor] || null;

  const fixCtx = useMemo(() => ({
    polygon: plan.savedPolygon,
    obstacles: plan.obstacles,
    clearance: plan.clearanceM,
    radius: opts.radius,
    minRadius: opts.minRadius,
    pivotAngleDeg: opts.pivotAngleDeg,
    wpRadius: plan.effectiveWpRadius,
    nav: opts.nav,
    geo: opts.geo || null,
  }), [plan.savedPolygon, plan.obstacles, plan.clearanceM, plan.effectiveWpRadius,
    opts.radius, opts.minRadius, opts.pivotAngleDeg, opts.nav, opts.geo]);

  /**
   * ปุ่มซ่อมทุกปุ่มทำงานกับ "จุดที่เลือก" เสมอ
   *
   * เดิมผูกกับจุดปัญหาที่กำลังเปิดอยู่ ซึ่งคนละจุดกับที่ผู้ใช้เพิ่งคลิกเลือกบนแผนที่
   * กดปัดมุมแล้วจุดอื่นขยับ — งงแน่นอน
   * กดข้ามจุดปัญหา (ปุ่ม ‹ ›) จะเลือกจุดนั้นให้อัตโนมัติอยู่แล้ว สองทางจึงตรงกันเสมอ
   */
  const runFix = useCallback((kind, at) => {
    const idx = at != null ? at : (picked != null ? picked : current?.index);
    if (idx == null) return { ok: false, reason: 'ยังไม่ได้เลือกจุด' };
    if (kind === 'round') return fixRoundCorner(points, idx, fixCtx);
    if (kind === 'loop') return fixLoopTurn(points, idx, fixCtx);
    return fixDeletePoint(points, idx, fixCtx);
  }, [current, picked, points, fixCtx]);

  /**
   * ลองซ่อมดูว่าทำได้ไหม เพื่อเปิด/ปิดปุ่มและบอกเหตุผลล่วงหน้า
   *
   * คำนวณเฉพาะจุดที่เลือกอยู่ (ไม่ใช่ทุกจุด) และหน่วงไว้เล็กน้อย
   * เพราะกดข้ามจุดรัว ๆ แล้วคำนวณทุกครั้งจะหน่วง
   */
  const [feasible, setFeasible] = useState({});
  useEffect(() => {
    if (!enabled || !current) { setFeasible({}); return undefined; }
    const id = setTimeout(() => {
      const out = {};
      ['round', 'loop', 'delete'].forEach((k) => {
        try {
          const r = runFix(k);
          out[k] = { ok: r.ok, reason: r.reason || '' };
        } catch (e) {
          out[k] = { ok: false, reason: 'คำนวณไม่สำเร็จ' };
        }
      });
      setFeasible(out);
    }, 120);
    return () => clearTimeout(id);
  }, [enabled, current, runFix]);

  const apply = useCallback((kind) => {
    const r = runFix(kind);
    if (!r.ok) { setMessage(r.reason || 'ซ่อมจุดนี้ไม่ได้'); return false; }
    commit(r.points);
    setMessage('');
    return true;
  }, [runFix, commit]);

  const showPreview = useCallback((kind) => {
    if (!kind) { setPreview(null); return; }
    const r = runFix(kind);
    setPreview(r.ok ? { kind, points: r.points } : null);
    if (!r.ok) setMessage(r.reason || '');
  }, [runFix]);

  /** เลื่อนแผนที่ไปที่จุดที่เลือก */
  const goTo = useCallback((i) => {
    if (!problems.length) return;
    const k = ((i % problems.length) + problems.length) % problems.length;
    setCursor(k);
    setPreview(null);
    const p = problems[k];
    if (p) {
      setFlyTarget({ lat: p.latlng[0], lng: p.latlng[1] });
      // กดข้ามจุดปัญหา = เลือกจุดนั้นให้เลย ปุ่มแก้จุดจะได้ทำงานกับจุดเดียวกัน
      setPicked(p.index);
    }
  }, [problems]);

  const next = useCallback(() => goTo(cursor + 1), [goTo, cursor]);
  const prev = useCallback(() => goTo(cursor - 1), [goTo, cursor]);

  /** เลือกจุดจากการคลิกบนแผนที่ (ใช้เลขจุดของเส้นทาง ไม่ใช่ลำดับในรายการ) */
  const selectByIndex = useCallback((rawIdx) => {
    const k = problems.findIndex((p) => p.index === rawIdx);
    if (k >= 0) { setCursor(k); setPreview(null); }
  }, [problems]);

  // ---- แก้จุดทีละจุดด้วยปุ่ม ----
  //
  // ท่ามือบนแผนที่ (ลากหมุด · คลิกขวาลบ · คลิกจุดจางแทรก) ใช้ได้เหมือนเดิม
  // แต่ต้องมีปุ่มที่เห็นชัดด้วย เพราะท่ามือพวกนี้ไม่มีทางเดาได้ถ้าไม่มีใครบอก

  const inRange = useCallback((i) => {
    if (i == null || i < 0 || !points || i >= points.length) return false;
    const r = opts.range;
    return !r || (i >= r.from && i <= r.to);
  }, [points, opts.range]);

  /** เลือกจุด (จากการคลิกบนแผนที่ หรือปุ่มเลื่อนจุด) */
  const pickPoint = useCallback((i) => {
    if (!inRange(i)) return;
    setPicked(i);
    setPreview(null);
    setMessage('');
    // ถ้าจุดนั้นเป็นจุดที่เกินเกณฑ์ด้วย ให้แผงชี้ไปที่รายการเดียวกัน
    const k = problems.findIndex((p) => p.index === i);
    if (k >= 0) setCursor(k);
  }, [inRange, problems]);

  /** เลื่อนจุดที่เลือกไปตามลำดับเส้นทาง */
  const pickStep = useCallback((delta) => {
    const r = opts.range || { from: 0, to: points.length - 1 };
    const cur = picked == null ? r.from : picked;
    let next = cur + delta;
    if (next < r.from) next = r.from;
    if (next > r.to) next = r.to;
    setPicked(next);
    setPreview(null);
    const p = points[next];
    if (p) setFlyTarget({ lat: p[0], lng: p[1] });
  }, [opts.range, picked, points]);

  const flyToPicked = useCallback(() => {
    const p = picked != null ? points[picked] : null;
    if (p) setFlyTarget({ lat: p[0], lng: p[1] });
  }, [picked, points]);

  /**
   * ลบจุดที่เลือก — ตรวจก่อนว่าลบแล้วเส้นตรงที่เกิดใหม่ไม่ไปตัดผ่านสิ่งกีดขวาง
   *
   * ใช้ตัวตรวจเดียวกับปุ่มซ่อมอื่น ๆ จะได้ไม่มีปุ่มลบสองแบบที่ให้ผลต่างกัน
   */
  const deletePicked = useCallback(() => {
    if (!inRange(picked)) { setMessage('ยังไม่ได้เลือกจุด'); return; }
    if (points.length <= 3) { setMessage('เหลือ 3 จุดแล้ว ลบอีกไม่ได้'); return; }
    const r = fixDeletePoint(points, picked, fixCtx);
    if (!r.ok) { setMessage(r.reason || 'ลบจุดนี้ไม่ได้'); return; }
    commit(r.points);
    setMessage('');
    setPicked((i) => (i != null && i >= points.length - 1 ? points.length - 2 : i));
  }, [inRange, picked, points, commit, fixCtx]);

  /** แทรกจุดใหม่กึ่งกลางระหว่างจุดที่เลือกกับจุดข้าง ๆ */
  const insertNear = useCallback((side) => {
    if (!inRange(picked)) { setMessage('ยังไม่ได้เลือกจุด'); return; }
    const j = side === 'before' ? picked - 1 : picked + 1;
    if (j < 0 || j >= points.length) { setMessage('ด้านนี้ไม่มีจุดให้แทรกระหว่างกลาง'); return; }
    const mid = midpointOf(points, picked, j);
    if (!mid) return;
    const at = side === 'before' ? picked : picked + 1;
    commit(insertPointAt(points, at, mid));
    setPicked(at);
  }, [inRange, picked, points, commit]);

  /** ขยับจุดที่เลือกทีละน้อยด้วยปุ่มลูกศร (เมตร) */
  const nudgePicked = useCallback((eastM, northM) => {
    if (!inRange(picked)) { setMessage('ยังไม่ได้เลือกจุด'); return; }
    commit(nudgePoint(points, picked, eastM * stepM, northM * stepM));
  }, [inRange, picked, points, stepM, commit]);

  /** ย้ายจุดที่เลือกไปพิกัดที่พิมพ์เอง */
  const movePicked = useCallback((latlng) => {
    if (!inRange(picked) || !latlng) return;
    commit(movePoint(points, picked, latlng));
  }, [inRange, picked, points, commit]);

  /** ข้อมูลของจุดที่เลือก ไว้โชว์บนแผง */
  const pickedInfo = useMemo(() => {
    if (!inRange(picked)) return null;
    const legs = legsAround(points, picked);
    return {
      index: picked,
      latlng: points[picked],
      turnDeg: turnDegAt(points, picked),
      legBefore: legs.before,
      legAfter: legs.after,
      problem: problems.find((p) => p.index === picked) || null,
    };
  }, [inRange, picked, points, problems]);

  return {
    enabled, setEnabled,
    busy,
    analysis,
    problems,
    cursor,
    current,
    feasible,
    message, setMessage,
    apply,
    preview, showPreview,
    next, prev, goTo, selectByIndex,
    // แก้จุดทีละจุดด้วยปุ่ม
    picked, pickPoint, pickStep, pickedInfo, flyToPicked,
    deletePicked, insertNear, nudgePicked, movePicked,
    stepM, setStepM,
    flyTarget, setFlyTarget,
    snapshot, commit,
    undo, redo, reset,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    canReset: !!baseline.current && baseline.current !== points,
  };
}

export default usePathEdit;
