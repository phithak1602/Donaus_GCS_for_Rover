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
import { Hand, Home, MapPin, Navigation, Plus, Undo2 } from 'lucide-react';

import InfoTip from '../common/InfoTip';
import CollapsibleSection from '../common/CollapsibleSection';
import {
  attachStationLegs, buildStationLegs, detachStationLegs, legsAttached,
} from '../../lib/stationRoute';

const Row = ({ children, gap = 6 }) => (
  <div style={{ display: 'flex', gap, marginBottom: 8 }}>{children}</div>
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
  const summary = plan.station ? 'ตั้งเอง' : rover ? 'ตามตำแหน่งรถ' : 'ยังไม่มี';

  return (
    <CollapsibleSection
      id="station"
      title="จุดจอด (ไป-กลับ)"
      icon={<Home size={15} />}
      accent="var(--accent-blue)"
      summary={attached ? `ต่อแล้ว · ${summary}` : summary}
    >
      {/*
        เหลือไว้บนหน้าแค่บรรทัดเดียวว่าต่อเส้นทางจากไหนถึงไหน
        ส่วนรายละเอียดว่าอ้อมสิ่งกีดขวางด้วยระยะเท่าไร ย้ายไปอยู่หลังปุ่ม !
      */}
      <div style={{ fontSize: '0.66rem', color: 'var(--text-secondary)', marginBottom: 10, lineHeight: 1.6 }}>
        ต่อเส้นทางจากที่จอดเข้าหาจุดแรกของภารกิจ และจากจุดสุดท้ายกลับที่จอด
        <InfoTip label="จุดจอด (ไป-กลับ)">
          โดยเดินอ้อมสิ่งกีดขวางด้วยระยะเผื่อเดียวกับเส้นทางหลัก
        </InfoTip>
      </div>

      {/* ---- ตำแหน่งจุดจอด ---- */}
      <span className="form-label" style={{ fontSize: '0.68rem' }}>ตำแหน่งจุดจอด</span>
      <div
        style={{
          border: `1px solid ${plan.station ? 'var(--accent-blue)' : 'rgba(255,255,255,0.1)'}`,
          background: 'rgba(0,0,0,0.25)', borderRadius: 8, padding: '8px 10px',
          fontSize: '0.7rem', lineHeight: 1.6, marginBottom: 8,
        }}
      >
        {station ? (
          <>
            <div style={{ fontFamily: 'monospace' }}>
              {station[0].toFixed(7)}, {station[1].toFixed(7)}
            </div>
            <div style={{ color: 'var(--text-secondary)', fontSize: '0.63rem' }}>
              {fromRover
                ? 'ยังไม่ได้ตั้งเอง — ใช้ตำแหน่งรถตอนนี้ (ขยับตามรถทุกครั้งที่กดต่อเส้นทาง)'
                : 'ตั้งไว้เอง — บันทึกไปกับแปลงด้วย'}
            </div>
          </>
        ) : (
          <div style={{ color: 'var(--accent-yellow)' }}>
            ยังไม่ได้ตั้งจุดจอด และยังอ่านตำแหน่งรถไม่ได้
          </div>
        )}
      </div>

      <Row>
        <button
          className="donaus-btn"
          style={{ flex: 1, padding: '8px 6px', fontSize: '0.72rem' }}
          onClick={onPickOnMap}
        >
          <MapPin size={13} /> ตั้งบนแผนที่
        </button>
        <button
          className="donaus-btn"
          style={{ flex: 1, padding: '8px 6px', fontSize: '0.72rem' }}
          onClick={() => rover && plan.setStation(rover)}
          disabled={!rover}
        >
          <Navigation size={13} /> ใช้ตำแหน่งรถ
        </button>
      </Row>
      {plan.station && (
        <Row>
          <button
            className="donaus-btn"
            style={{ flex: 1, padding: '6px', fontSize: '0.68rem' }}
            onClick={() => plan.setStation(null)}
          >
            กลับไปใช้ตำแหน่งรถ
          </button>
        </Row>
      )}

      {/* ---- เลาะนอกเขตแปลงไหม ---- */}
      {/*
        คำอธิบายว่าสองแบบนี้ต่างกันยังไง ย้ายมาอยู่หลังปุ่ม ! ที่หัวข้อ
        เพราะเป็นเรื่องที่อ่านครั้งเดียวก็รู้ ไม่ต้องกางค้างเหนือปุ่มทุกครั้ง
      */}
      <span className="form-label" style={{ fontSize: '0.68rem' }}>
        แนวเส้นทาง
        <InfoTip label="แนวเส้นทาง">
          แบบเลาะนอกแปลงจะอ้อมขอบแปลงมาก่อน แล้วค่อยเลี้ยวเข้าที่จุดใกล้ที่สุด
          เส้นจึงไม่ทับรอยงานและลากปรับเองง่ายกว่า แลกกับระยะที่ไกลขึ้นเล็กน้อย
          <br /><br />(ถ้าอ้อมแล้วไกลเกินสามเท่าของทางตรง ระบบจะถอยไปใช้ทางตรงให้เองพร้อมแจ้งเตือน)
        </InfoTip>
      </span>
      <div className="tool-group" style={{ marginBottom: 6 }}>
        <button
          className={`donaus-btn ${avoidField ? 'active' : ''}`}
          onClick={() => setAvoidField(true)}
        >
          เลาะนอกแปลง
        </button>
        <button
          className={`donaus-btn ${avoidField ? '' : 'active'}`}
          onClick={() => setAvoidField(false)}
        >
          ลากตรง
        </button>
      </div>

      {/* ---- ต่อ / ถอด ---- */}
      <button
        className="donaus-btn primary"
        style={{ width: '100%', padding: '10px 8px', marginTop: 4 }}
        onClick={attach}
        disabled={busy || plan.rawWaypoints.length < 2 || !station}
      >
        {busy ? 'กำลังคำนวณ…' : <><Plus size={14} /> {attached ? 'คำนวณใหม่' : 'ต่อเส้นทางไป-กลับจุดจอด'}</>}
      </button>
      {attached && setEditing && (
        <>
          <button
            className={`donaus-btn ${editing ? 'primary' : ''}`}
            style={{ width: '100%', padding: '8px', marginTop: 6, fontSize: '0.74rem' }}
            onClick={() => setEditing(!editing)}
            disabled={!canEdit}
          >
            <Hand size={13} /> {editing ? 'เลิกลากปรับเอง' : 'ลากปรับเส้นทางเอง'}
          </button>
          {editing && (
            <div
              style={{
                fontSize: '0.64rem', color: 'var(--text-secondary)', marginTop: 6,
                lineHeight: 1.6, padding: '6px 8px', borderRadius: 6,
                border: '1px solid rgba(56,173,255,0.35)', background: 'rgba(56,173,255,0.08)',
              }}
            >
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
          className="donaus-btn"
          style={{ width: '100%', padding: '8px', marginTop: 6, fontSize: '0.74rem' }}
          onClick={detach}
        >
          <Undo2 size={13} /> ถอดเส้นทางไป-กลับออก
        </button>
      )}

      {plan.rawWaypoints.length < 2 && (
        <div style={{ fontSize: '0.66rem', color: 'var(--text-secondary)', marginTop: 6 }}>
          ต้องมีเส้นทางภารกิจก่อน แล้วปุ่มนี้จะกดได้
        </div>
      )}

      {/* ---- ผลลัพธ์ ---- */}
      {s && (
        <div
          style={{
            marginTop: 12, padding: '8px 10px', borderRadius: 6,
            background: 'var(--bg-secondary, rgba(255,255,255,0.04))', fontSize: '0.7rem',
            lineHeight: 1.6,
          }}
        >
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
          <div style={{ color: s.crossings > 0 ? 'var(--accent-red, #e05252)' : 'var(--accent-green)' }}>
            {s.crossings > 0
              ? `ยังตัดผ่านสิ่งกีดขวาง ${s.crossings} ช่วง`
              : 'ไม่ตัดผ่านสิ่งกีดขวางเลย'}
            {s.pivotStops > 0 && (
              <span style={{ color: 'var(--accent-yellow)' }}>
                {` · รถหยุดหมุน ${s.pivotStops} จุด`}
              </span>
            )}
          </div>
          <div style={{ color: attached ? 'var(--accent-green)' : 'var(--accent-yellow)' }}>
            {attached
              ? 'ต่อเข้ากับเส้นทางแล้ว — จะถูกส่งขึ้นรถไปด้วย'
              : 'ยังไม่ได้ต่อ (เส้นทางถูกคำนวณใหม่ไปแล้ว) — กดต่ออีกครั้ง'}
          </div>
        </div>
      )}

      {error && (
        <div style={{ marginTop: 8, fontSize: '0.68rem', color: 'var(--accent-red, #e05252)' }}>
          {error}
        </div>
      )}

      {legs && legs.warnings.length > 0 && (
        <ul
          style={{
            margin: '8px 0 0', paddingLeft: 16, fontSize: '0.66rem',
            color: 'var(--text-secondary)', lineHeight: 1.5,
          }}
        >
          {legs.warnings.map((w, i) => (
            <li key={i} style={{ marginBottom: 3 }}>{w}</li>
          ))}
        </ul>
      )}
    </CollapsibleSection>
  );
}

export default StationSection;
