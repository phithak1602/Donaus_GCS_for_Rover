// ==========================================
// สรุปข้อมูลภารกิจ + แผงจำลองการทำงาน
// ==========================================
import React from 'react';
import { AlertTriangle, Pause, Play, Square, Trash2 } from 'lucide-react';

import InfoTip from '../common/InfoTip';
import { estimateMissionTime, formatApprox, formatDuration } from '../../lib/missionTime';
import CollapsibleSection from '../common/CollapsibleSection';

/**
 * ตัวเลขสรุปของเส้นทาง — กล่อง 2×2 บนสุดของแท็บ "เส้นทาง"
 */
export function MissionInfoSection({
  waypointCount, missionStats, hasPolygon, hasDownloaded, onClearDownloaded,
  points = [], board = null, warnings = [],
}) {
  // คำนวณจากค่าจริงในบอร์ด ไม่ใช่ความเร็วสมมติ
  // (รวมเวลาที่รถหยุดหมุนอยู่กับที่ตอนกลับหัวแถวด้วย ซึ่งสูตรระยะ/ความเร็วมองไม่เห็น)
  const est = estimateMissionTime(points, board?.params);
  const km = missionStats.distance > 1000;

  return (
    <section className="plan-summary" aria-label="ข้อมูลภารกิจ">
      {warnings.length > 0 && (
        <div className="callout is-orange plan-warn" role="alert">
          {warnings.map((w, i) => (
            <div key={i} className="warn-line">
              <AlertTriangle size={14} className="t-orange" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      <div className="stat-grid">
        <div className="stat-tile">
          {/*
            วิธีแก้หมุดด้วยมือ เดิมเป็นหมายเหตุค้างอยู่ท้ายแผง ย้ายมาอยู่หลังปุ่ม !
            ตรงหัวข้อที่มันพูดถึง ส่วนตัวเลขกับคำเตือนยังเห็นบนหน้าเหมือนเดิม
          */}
          <div className="stat-tile-label">
            จุดบนแผนที่
            <InfoTip label="จุดบนแผนที่">
              ลากหมุดบนแผนที่เพื่อแก้ หรือคลิกขวาเพื่อลบ
            </InfoTip>
          </div>
          <div className="stat-tile-value">{waypointCount} <small>จุด</small></div>
          {waypointCount > 150 && <div className="stat-tile-sub">ซ่อนจุดกลางทาง</div>}
        </div>

        {hasPolygon && (
          <div className="stat-tile">
            <div className="stat-tile-label">ขนาดพื้นที่</div>
            <div className="stat-tile-value">
              {missionStats.area.toLocaleString(undefined, { maximumFractionDigits: 0 })} <small>ตร.ม.</small>
            </div>
            <div className="stat-tile-sub">{(missionStats.area / 1600).toFixed(2)} ไร่</div>
          </div>
        )}

        <div className="stat-tile">
          <div className="stat-tile-label">ระยะทางรวม</div>
          <div className="stat-tile-value">
            {km ? (missionStats.distance / 1000).toFixed(2) : missionStats.distance.toFixed(0)}
            {' '}<small>{km ? 'กม.' : 'เมตร'}</small>
          </div>
        </div>

        <div className="stat-tile is-green">
          <div className="stat-tile-label">เวลาโดยประมาณ</div>
          <div className="stat-tile-value">{formatApprox(est.seconds)}</div>
        </div>
      </div>

      <p className="ios-note plan-breakdown">
        เดินหน้า {formatDuration(est.driveSeconds)}
        {est.pivotCount > 0 && ` · หมุนกลับหัวแถว ${est.pivotCount} ครั้ง ${formatDuration(est.pivotSeconds)}`}
        {' · '}ที่ {est.speedKmh} km/h
      </p>

      {hasDownloaded && (
        <button
          type="button"
          className="btn btn-red btn-block"
          style={{ marginTop: 10 }}
          onClick={onClearDownloaded}
        >
          <Trash2 size={16} /> ล้างเส้นทางที่ดึงมา
        </button>
      )}
    </section>
  );
}

export function SimulationSection({ sim, waypointCount }) {
  const { isSimulating, setIsSimulating, simSpeed, setSimSpeed, simIndex, simPosition, reset } = sim;

  return (
    <CollapsibleSection
      id="sim"
      title="จำลองการทำงาน"
      summary={isSimulating ? `กำลังเล่น · ${simSpeed} m/s` : `ดูรถวิ่งตามเส้นทางบนแผนที่ · ${simSpeed} m/s`}
    >
      <div className="fold-inline-row">
        <span>ความเร็ว (m/s)</span>
        <div className="stepper" role="group" aria-label="ความเร็วจำลอง">
          <button type="button" aria-label="ลดความเร็ว" onClick={() => setSimSpeed(Math.max(1, simSpeed - 1))}>
            −
          </button>
          <span className="stepper-val">{simSpeed}</span>
          <button type="button" aria-label="เพิ่มความเร็ว" onClick={() => setSimSpeed(Math.min(20, simSpeed + 1))}>
            +
          </button>
        </div>
      </div>
      <div className="fold-btn-row">
        {!isSimulating ? (
          <button type="button" className="btn btn-green" onClick={() => setIsSimulating(true)}>
            <Play size={16} /> เริ่ม
          </button>
        ) : (
          <button type="button" className="btn btn-soft" onClick={() => setIsSimulating(false)}>
            <Pause size={16} /> พัก
          </button>
        )}
        <button type="button" className="btn btn-red" onClick={reset}>
          <Square size={16} /> หยุด
        </button>
      </div>
      {simPosition && (
        <p className="ios-hint" style={{ textAlign: 'center' }}>
          จุดที่กำลังทำงาน: Waypoint {simIndex + 1} / {waypointCount}
        </p>
      )}
    </CollapsibleSection>
  );
}
