// ==========================================
// จุดจอด — เส้นทางไป-กลับระหว่างที่จอดกับเส้นทางภารกิจ
// ==========================================
//
// มีทั้งหน้าวางแผนภารกิจปกติและหน้าโหมดพ่วง เพราะทั้งสองหน้ามีปัญหาเดียวกัน
// คือเส้นทางที่วางไว้เริ่มที่หัวแถว แต่รถอยู่ที่อื่น ช่วงที่วิ่งเข้า-ออกแปลง
// จึงไม่มีใครวางให้ แล้วบอร์ดก็ลากเส้นตรงพาดผ่านสิ่งกีดขวางที่วาดไว้
//
// ตัวคำนวณอยู่ใน lib/stationRoute.js ทั้งหมด แผงนี้ทำแค่รับค่าและแสดงผล
// ผลลัพธ์ต่อหัวและต่อท้าย rawWaypoints โดยไม่แตะเส้นทางหลักเลยแม้แต่จุดเดียว

import React, { useCallback, useMemo, useState } from 'react';
import { Hand, MapPin, Navigation, Plus, Undo2 } from 'lucide-react';

import InfoTip from '../common/InfoTip';
import CollapsibleSection from '../common/CollapsibleSection';
import {
  attachStationLegs, buildStationLegs, detachStationLegs, legsAttached,
} from '../../lib/stationRoute';

const Row = ({ children }) => (
  <div className="fold-btn-row">{children}</div>
);

export function StationSection({
  plan, telemetry, board,
  /** ให้หน้าหลักสลับไปโหมด "ตั้งจุดจอด" บนแผนที่ */
  onPickOnMap,
  /** รัศมีวงเลี้ยวที่รถ (หรือขบวน) ทำได้จริง — ใช้ปัดหัวมุมของทางอ้อม */
  turnRadiusM = 1.0,
  /** โหมดลากปรับเส้นทางด้วยมือ */
  editing = false,
  setEditing = null,
  canEdit = false,
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /**
   * เลาะนอกเขตแปลงไหม
   *
   * เปิดไว้เป็นค่าเริ่มต้น เพราะเส้นที่ลากตรงทะลุกลางแปลงจะไปตัดขวางรอยงาน
   * ที่เส้นทางหลักวางไว้ และลากแก้เองยากเพราะเส้นพันกันอยู่กลางกองเส้นทาง
   */
  const [avoidField, setAvoidField] = useState(true);

  const rover = telemetry && telemetry.lat && telemetry.lng
    ? [telemetry.lat, telemetry.lng] : null;

  /**
   * จุดจอดที่ใช้จริง
   *
   * ยังไม่ได้ตั้ง = ใช้ตำแหน่งรถตอนนี้ ตามที่ผู้ใช้ขอ
   * ถ้าไม่มีทั้งสองอย่าง (ยังไม่เชื่อมต่อรถ) ก็ต่อเส้นทางไม่ได้
   */
  const station = plan.station || rover;
  const fromRover = !plan.station && !!rover;

  const legs = plan.stationLegs;
  const attached = useMemo(
    () => legsAttached(plan.rawWaypoints, legs),
    [plan.rawWaypoints, legs]
  );

  /**
   * WP_PIVOT_ANGLE = 0 คือ "ปิดการหมุนอยู่กับที่" ไม่ใช่ "หยุดหมุนทุกมุม"
   *
   * ถ้าส่งศูนย์ต่อไปให้ตัวปัดมุม มันจะพยายามปัดทุกมุมแม้แต่มุมที่ตรงอยู่แล้ว
   * จึงต้องถอยไปใช้เกณฑ์ 60° เหมือนที่ useMissionPlan ทำ (เคยพลาดตรงนี้มาแล้ว)
   */
  const boardPivot = Number(board?.params?.WP_PIVOT_ANGLE);
  const pivotDeg = Number.isFinite(boardPivot) && boardPivot > 0 ? boardPivot : 60;

  const attach = useCallback(() => {
    setError('');
    if (!station) {
      setError('ยังไม่รู้ตำแหน่งรถ และยังไม่ได้ตั้งจุดจอด — ตั้งจุดจอดบนแผนที่ก่อน');
      return;
    }
    setBusy(true);
    // ปล่อยให้หน้าจอวาดปุ่ม "กำลังคำนวณ" ก่อน แล้วค่อยลงมือ
    setTimeout(() => {
      try {
        /**
         * ต้องถอดของเก่าออกก่อนเสมอ
         *
         * ไม่งั้นกดสองครั้งจะได้ขาเชื่อมซ้อนกันสองชั้น แล้วรถจะวิ่งออกไป
         * ที่จอดแล้ววิ่งกลับเข้ามาใหม่ก่อนเริ่มงาน
         */
        const base = detachStationLegs(plan.rawWaypoints, legs);
        const next = buildStationLegs({
          station,
          waypoints: base,
          obstacles: plan.obstacles,
          polygon: plan.savedPolygon,
          avoidField,
          clearanceM: plan.clearanceM,
          cornerRadiusM: turnRadiusM,
          cornerMinRadiusM: Math.min(turnRadiusM, plan.cornerMinRadiusM || 0.5),
          pivotAngleDeg: pivotDeg,
          wpRadiusM: plan.effectiveWpRadius,
        });
        plan.setStationLegs(next);
        if (!next.ok) {
          setError(next.warnings[0] || 'ต่อเส้นทางไม่สำเร็จ');
          return;
        }
        plan.setRawWaypoints(attachStationLegs(base, next));
      } catch (e) {
        setError(`ต่อเส้นทางไม่สำเร็จ: ${e.message}`);
      } finally {
        setBusy(false);
      }
    }, 30);
  }, [station, plan, legs, turnRadiusM, pivotDeg, avoidField]);

  const detach = useCallback(() => {
    setError('');
    plan.setRawWaypoints(detachStationLegs(plan.rawWaypoints, legs));
  }, [plan, legs]);

  const s = legs && legs.ok ? legs.stats : null;
  const summary = plan.station ? 'ตั้งจุดจอดแล้ว' : rover ? 'ใช้ตำแหน่งรถ' : 'ยังไม่ได้ตั้งจุดจอด';

  return (
    <CollapsibleSection
      id="station"
      title="จุดจอด (ไป-กลับ)"
      summary={attached ? `ต่อแล้ว · ${summary}` : summary}
      summaryTone={!station ? 'orange' : null}
    >
      {/*
        เหลือไว้บนหน้าแค่บรรทัดเดียวว่าต่อเส้นทางจากไหนถึงไหน
        ส่วนรายละเอียดว่าอ้อมสิ่งกีดขวางด้วยระยะเท่าไร ย้ายไปอยู่หลังปุ่ม !
      */}
      <p className="fold-note">
        ต่อเส้นทางจากที่จอดเข้าหาจุดแรกของภารกิจ และจากจุดสุดท้ายกลับที่จอด
        <InfoTip label="จุดจอด (ไป-กลับ)">
          โดยเดินอ้อมสิ่งกีดขวางด้วยระยะเผื่อเดียวกับเส้นทางหลัก
        </InfoTip>
      </p>

      {/* ---- ตำแหน่งจุดจอด ---- */}
      <span className="ios-label">ตำแหน่งจุดจอด</span>
      <div className={`fold-box${plan.station ? ' is-tint' : ''}`}>
        {station ? (
          <>
            <div className="mono">
              {station[0].toFixed(7)}, {station[1].toFixed(7)}
            </div>
            <div className="fold-box-sub">
              {fromRover
                ? 'ยังไม่ได้ตั้งเอง — ใช้ตำแหน่งรถตอนนี้ (ขยับตามรถทุกครั้งที่กดต่อเส้นทาง)'
                : 'ตั้งไว้เอง — บันทึกไปกับแปลงด้วย'}
            </div>
          </>
        ) : (
          <div className="t-orange">
            ยังไม่ได้ตั้งจุดจอด และยังอ่านตำแหน่งรถไม่ได้
          </div>
        )}
      </div>

      <Row>
        <button type="button" className="btn" onClick={onPickOnMap}>
          <MapPin size={16} /> ตั้งบนแผนที่
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => rover && plan.setStation(rover)}
          disabled={!rover}
        >
          <Navigation size={16} /> ใช้ตำแหน่งรถ
        </button>
      </Row>
      {plan.station && (
        <Row>
          <button type="button" className="btn btn-tint" onClick={() => plan.setStation(null)}>
            กลับไปใช้ตำแหน่งรถ
          </button>
        </Row>
      )}

      {/* ---- เลาะนอกเขตแปลงไหม ---- */}
      {/*
        คำอธิบายว่าสองแบบนี้ต่างกันยังไง ย้ายมาอยู่หลังปุ่ม ! ที่หัวข้อ
        เพราะเป็นเรื่องที่อ่านครั้งเดียวก็รู้ ไม่ต้องกางค้างเหนือปุ่มทุกครั้ง
      */}
      <span className="ios-label" style={{ marginTop: 12 }}>
        แนวเส้นทาง
        <InfoTip label="แนวเส้นทาง">
          แบบเลาะนอกแปลงจะอ้อมขอบแปลงมาก่อน แล้วค่อยเลี้ยวเข้าที่จุดใกล้ที่สุด
          เส้นจึงไม่ทับรอยงานและลากปรับเองง่ายกว่า แลกกับระยะที่ไกลขึ้นเล็กน้อย
          <br /><br />(ถ้าอ้อมแล้วไกลเกินสามเท่าของทางตรง ระบบจะถอยไปใช้ทางตรงให้เองพร้อมแจ้งเตือน)
        </InfoTip>
      </span>
      <div className="seg" role="group" aria-label="แนวเส้นทางไปจุดจอด">
        <button type="button" className={avoidField ? 'is-on' : ''} aria-pressed={avoidField} onClick={() => setAvoidField(true)}>
          เลาะนอกแปลง
        </button>
        <button type="button" className={avoidField ? '' : 'is-on'} aria-pressed={!avoidField} onClick={() => setAvoidField(false)}>
          ลากตรง
        </button>
      </div>

      {/* ---- ต่อ / ถอด ---- */}
      <button
        type="button"
        className="btn btn-soft btn-block"
        style={{ marginTop: 12 }}
        onClick={attach}
        disabled={busy || plan.rawWaypoints.length < 2 || !station}
      >
        {busy ? 'กำลังคำนวณ…' : <><Plus size={16} /> {attached ? 'คำนวณใหม่' : 'ต่อเส้นทางไป-กลับจุดจอด'}</>}
      </button>
      {attached && setEditing && (
        <>
          <button
            type="button"
            className={`btn btn-block ${editing ? 'btn-primary' : ''}`}
            style={{ marginTop: 8 }}
            onClick={() => setEditing(!editing)}
            disabled={!canEdit}
          >
            <Hand size={16} /> {editing ? 'เลิกลากปรับเอง' : 'ลากปรับเส้นทางเอง'}
          </button>
          {editing && (
            <div className="callout is-tint" style={{ marginTop: 8 }}>
              {/*
                กล่องนี้โผล่เฉพาะตอนเปิดโหมดลาก จึงเหลือไว้แต่บรรทัดที่ต้องใช้ขณะลากจริง
                ส่วนที่บอกขอบเขตของโหมด (หมุดหัว-ท้ายคือจุดจอด · ไม่แตะเส้นทางงาน)
                ย้ายไปอยู่หลังปุ่ม !
              */}
              ลากจุดขาวเพื่อดัดเส้นทาง · กดจุดฟ้าจาง ๆ ตรงกลางช่วงเพื่อแทรกจุดใหม่
              · คลิกขวาที่จุดเพื่อลบ
              <InfoTip label="ลากปรับเส้นทางเอง">
                ลากหมุดหัว-ท้ายคือการย้ายจุดจอด (ขยับพร้อมกันทั้งสองข้าง)
                <br /><br />แก้เฉพาะช่วงไป-กลับเท่านั้น เส้นทางงานจริงตรงกลางไม่ถูกแตะ
              </InfoTip>
            </div>
          )}
        </>
      )}
      {attached && (
        <button
          type="button"
          className="btn btn-block"
          style={{ marginTop: 8 }}
          onClick={detach}
        >
          <Undo2 size={16} /> ถอดเส้นทางไป-กลับออก
        </button>
      )}

      {plan.rawWaypoints.length < 2 && (
        <p className="ios-hint">
          ต้องมีเส้นทางภารกิจก่อน แล้วปุ่มนี้จะกดได้
        </p>
      )}

      {/* ---- ผลลัพธ์ ---- */}
      {s && (
        <div className="fold-box" style={{ marginTop: 12 }}>
          <div>
            ขาเข้า <b>{s.approachM.toFixed(0)}</b> ม. · ขากลับ <b>{s.returnM.toFixed(0)}</b> ม.
            {' · '}รวม <b>{(s.approachM + s.returnM).toFixed(0)}</b> ม.
          </div>
          <div>
            จุดที่เพิ่ม <b>{s.approachPoints + s.returnPoints - 2}</b>
            {s.approachM + s.returnM > s.straightM + 1
              && ` · อ้อมสิ่งกีดขวางไกลกว่าทางตรง ${((s.approachM + s.returnM) - s.straightM).toFixed(0)} ม.`}
          </div>
          {/*
            ตัวเลขสองตัวนี้อัปเดตสด ๆ ทุกครั้งที่ลากจุด
            เป็นตัวบอกว่าที่ลากไปนั้นดีขึ้นหรือแย่ลง ไม่ต้องเดาเอง
          */}
          <div className={s.crossings > 0 ? 't-red' : 't-green'}>
            {s.crossings > 0
              ? `ยังตัดผ่านสิ่งกีดขวาง ${s.crossings} ช่วง`
              : 'ไม่ตัดผ่านสิ่งกีดขวางเลย'}
            {s.pivotStops > 0 && (
              <span className="t-orange">
                {` · รถหยุดหมุน ${s.pivotStops} จุด`}
              </span>
            )}
          </div>
          <div className={attached ? 't-green' : 't-orange'}>
            {attached
              ? 'ต่อเข้ากับเส้นทางแล้ว — จะถูกส่งขึ้นรถไปด้วย'
              : 'ยังไม่ได้ต่อ (เส้นทางถูกคำนวณใหม่ไปแล้ว) — กดต่ออีกครั้ง'}
          </div>
        </div>
      )}

      {error && (
        <p className="ios-hint t-red">
          {error}
        </p>
      )}

      {legs && legs.warnings.length > 0 && (
        <ul className="fold-list">
          {legs.warnings.map((w, i) => (
            <li key={i}>{w}</li>
          ))}
        </ul>
      )}
    </CollapsibleSection>
  );
}

export default StationSection;
