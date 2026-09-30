// ==========================================
// สรุปข้อมูลภารกิจ + แผงจำลองการทำงาน
// ==========================================
import React from 'react';
import { Activity, Play, Pause, Square, Trash2 } from 'lucide-react';

import InfoTip from '../common/InfoTip';
import { estimateMissionTime, formatApprox, formatDuration } from '../../lib/missionTime';
import CollapsibleSection from '../common/CollapsibleSection';

export function MissionInfoSection({
  waypointCount, missionStats, hasPolygon, hasDownloaded, onClearDownloaded,
  points = [], board = null, warnings = [],
}) {
  // คำนวณจากค่าจริงในบอร์ด ไม่ใช่ความเร็วสมมติ
  // (รวมเวลาที่รถหยุดหมุนอยู่กับที่ตอนกลับหัวแถวด้วย ซึ่งสูตรระยะ/ความเร็วมองไม่เห็น)
  const est = estimateMissionTime(points, board?.params);

  return (
    <CollapsibleSection
      id="info"
      title="ข้อมูลภารกิจ"
      icon={<Activity size={15} />}
      accent="var(--accent-green)"
      summary={`${waypointCount} จุด · ${(missionStats.distance / 1000).toFixed(2)} กม.`}
      badge={warnings.length > 0 ? `เตือน ${warnings.length}` : null}
      defaultOpen
    >
      <div className="mission-details" style={{ border: 'none', background: 'transparent' }}>
        {warnings.length > 0 && (
          <div
            style={{
              background: 'rgba(255,184,0,0.1)', border: '1px solid var(--accent-yellow)',
              borderRadius: '6px', padding: '10px 12px', marginBottom: '10px',
              fontSize: '0.72rem', color: 'var(--text-primary)', lineHeight: 1.7,
            }}
          >
            {warnings.map((w, i) => (
              <div key={i}>⚠ {w}</div>
            ))}
          </div>
        )}
        <div className="mission-row" style={{ alignItems: 'flex-start', padding: '8px 0' }}>
          {/*
            วิธีแก้หมุดด้วยมือ เดิมเป็นหมายเหตุค้างอยู่ท้ายแผง ย้ายมาอยู่หลังปุ่ม !
            ตรงหัวข้อที่มันพูดถึง ส่วนตัวเลขกับคำเตือนยังเห็นบนหน้าเหมือนเดิม
          */}
          <span className="lbl">
            จุดบนแผนที่
            <InfoTip label="จุดบนแผนที่">
              ลากหมุดบนแผนที่เพื่อแก้ หรือคลิกขวาเพื่อลบ
            </InfoTip>
          </span>
          <span className="val" style={{ textAlign: 'right' }}>
            {waypointCount} จุด
            {waypointCount > 150 && (
              <div style={{ color: 'var(--accent-red)', fontSize: '0.7rem', marginTop: '2px' }}>(ซ่อนหมุดกลางทาง)</div>
            )}
          </span>
        </div>

        {hasPolygon && (
          <div className="mission-row" style={{ marginTop: '4px', alignItems: 'flex-start', padding: '8px 0' }}>
            <span className="lbl">ขนาดพื้นที่</span>
            <span className="val" style={{ textAlign: 'right' }}>
              {missionStats.area.toLocaleString(undefined, { maximumFractionDigits: 0 })} ตร.ม.
              <br />
              <span style={{ color: 'var(--accent-yellow)', fontSize: '0.8rem' }}>
                ({(missionStats.area / 1600).toFixed(2)} ไร่)
              </span>
            </span>
          </div>
        )}

        <div className="mission-row" style={{ marginTop: '4px', alignItems: 'flex-start', padding: '8px 0' }}>
          <span className="lbl">ระยะทางรวม</span>
          <span className="val" style={{ textAlign: 'right' }}>
            {missionStats.distance > 1000
              ? `${(missionStats.distance / 1000).toFixed(2)} กม.`
              : `${missionStats.distance.toFixed(0)} เมตร`}
          </span>
        </div>

        <div style={{ marginTop: '8px', paddingTop: '10px', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginBottom: '8px' }}>
            อ้างอิงความเร็วรถที่ <b style={{ color: 'var(--text-primary)' }}>{est.speedKmh} km/h</b>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', marginBottom: '5px' }}>
            <span style={{ color: 'var(--text-secondary)' }}>เดินหน้า</span>
            <span>{formatDuration(est.driveSeconds)}</span>
          </div>

          {est.pivotCount > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', marginBottom: '5px' }}>
              <span style={{ color: 'var(--text-secondary)' }}>หมุนกลับหัวแถว {est.pivotCount} ครั้ง</span>
              <span>{formatDuration(est.pivotSeconds)}</span>
            </div>
          )}

          <div
            style={{
              display: 'flex', justifyContent: 'space-between', alignItems: 'baseline',
              marginTop: '8px', paddingTop: '8px', borderTop: '1px solid rgba(255,255,255,0.08)',
            }}
          >
            <span style={{ fontSize: '0.8rem' }}>รวมระยะเวลาทำงานประมาณ</span>
            <span style={{ fontSize: '1.05rem', fontWeight: 700, color: 'var(--accent-green)' }}>
              {formatApprox(est.seconds)}
            </span>
          </div>
        </div>

        {hasDownloaded && (
          <button
            className="donaus-btn outline"
            style={{ width: '100%', padding: '10px', marginTop: '12px', borderColor: 'var(--accent-red)', color: 'var(--accent-red)' }}
            onClick={onClearDownloaded}
          >
            <Trash2 size={18} /> ล้างเส้นทางที่ดึงมา
          </button>
        )}
      </div>
    </CollapsibleSection>
  );
}

export function SimulationSection({ sim, waypointCount }) {
  const { isSimulating, setIsSimulating, simSpeed, setSimSpeed, simIndex, simPosition, reset } = sim;

  return (
    <CollapsibleSection
      id="sim"
      title="จำลองการทำงาน"
      icon={<Play size={15} />}
      accent="#38adff"
      summary={isSimulating ? 'กำลังเล่น' : `${waypointCount} จุด`}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
        <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>ความเร็ว (m/s)</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <button className="donaus-btn" style={{ padding: '2px 8px', minWidth: '28px' }} onClick={() => setSimSpeed(Math.max(1, simSpeed - 1))}>
            -
          </button>
          <span style={{ width: '30px', textAlign: 'center', fontWeight: 'bold' }}>{simSpeed}</span>
          <button className="donaus-btn" style={{ padding: '2px 8px', minWidth: '28px' }} onClick={() => setSimSpeed(Math.min(20, simSpeed + 1))}>
            +
          </button>
        </div>
      </div>
      <div style={{ display: 'flex', gap: '8px' }}>
        {!isSimulating ? (
          <button
            className="donaus-btn"
            style={{ flex: 1, background: 'rgba(0,214,95,0.1)', color: 'var(--accent-green)', borderColor: 'var(--accent-green)' }}
            onClick={() => setIsSimulating(true)}
          >
            <Play size={18} /> เริ่ม
          </button>
        ) : (
          <button
            className="donaus-btn"
            style={{ flex: 1, background: 'rgba(255,184,0,0.1)', color: 'var(--accent-yellow)', borderColor: 'var(--accent-yellow)' }}
            onClick={() => setIsSimulating(false)}
          >
            <Pause size={18} /> พัก
          </button>
        )}
        <button
          className="donaus-btn"
          style={{ flex: 1, background: 'rgba(255,51,51,0.1)', color: 'var(--accent-red)', borderColor: 'var(--accent-red)' }}
          onClick={reset}
        >
          <Square size={18} /> หยุด
        </button>
      </div>
      {simPosition && (
        <div style={{ marginTop: '8px', textAlign: 'center', fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
          จุดที่กำลังทำงาน: Waypoint {simIndex + 1} / {waypointCount}
        </div>
      )}
    </CollapsibleSection>
  );
}
