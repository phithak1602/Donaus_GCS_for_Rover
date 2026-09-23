// ==========================================
// การ์ดข้อมูลลอยเหนือแผนที่ในหน้า "สถานะรถ"
// ==========================================
import React from 'react';
import {
  Activity, AlertTriangle, CheckCircle, Clock, Map as MapIcon, Radio, RefreshCw, Settings,
} from 'lucide-react';

import { estimateMissionTime, formatApprox, formatDuration } from '../../lib/missionTime';

const MAINTENANCE_TARGET_M = 50000; // รอบบำรุงรักษาทุก 50 กม.

const pad2 = (n) => n.toString().padStart(2, '0');

/** ชื่อทิศทางแบบ 8 ทิศ จากองศา */
const COMPASS = ['เหนือ', 'ตอน.เฉียงเหนือ', 'ตะวันออก', 'ตอน.เฉียงใต้', 'ใต้', 'ตต.เฉียงใต้', 'ตะวันตก', 'ตต.เฉียงเหนือ'];
const headingName = (deg) => COMPASS[Math.round(((deg || 0) % 360) / 45) % 8];

/**
 * เตือนเมื่อลิงก์มีปัญหา — ต้องเห็นตลอดเวลา ไม่ใช่ซ่อนในแผงที่พับอยู่
 *
 * ทำไมต้องมี
 * ---------
 * ฝั่งเซิร์ฟเวอร์คำนวณสัญญาณเตือนพวกนี้ส่งมาให้อยู่แล้วตั้งแต่แรก
 * แต่หน้าเว็บไม่เคยเอาไปแสดงเลยสักตัว ผู้ใช้จึงไม่มีทางรู้ว่า
 *
 *   linkAlive=false    ดองเกิลยังเสียบอยู่ แต่ไม่ได้ยินเสียงรถแล้ว
 *                      (วิทยุขาด/รถดับ) — หน้าเว็บเดิมยังขึ้น Online
 *   portWriteDead      เขียนพอร์ตไม่ลง แพ็กเก็ตกำลังถูกทิ้งเงียบ ๆ
 *                      สั่งอะไรไปก็ไม่ถึงรถ แต่ไม่มีข้อความบอก
 *   posAge สูง         ตำแหน่งบนแผนที่ค้าง ไม่ใช่รถจอดนิ่ง
 *   rtkRetry.attempt   NTRIP หลุดและกำลังต่อใหม่ ความแม่นยำตกชั่วคราว
 */
export function LinkHealthBar({ telemetry }) {
  if (!telemetry || !telemetry.connected) return null;

  const items = [];
  const age = telemetry.heartbeatAge;
  if (telemetry.linkAlive === false) {
    items.push(age == null
      ? 'ยังไม่ได้รับสัญญาณจากรถเลย'
      : `ไม่ได้ยินเสียงรถมา ${Number(age).toFixed(0)} วินาที — วิทยุอาจขาดหรือรถดับ`);
  }
  if (telemetry.portWriteDead) {
    items.push('เขียนข้อมูลลงพอร์ตไม่ได้ — คำสั่งที่ส่งไปกำลังถูกทิ้ง');
  }
  if (Number(telemetry.posAge) > 5) {
    items.push(`ตำแหน่งบนแผนที่ค้างมา ${Number(telemetry.posAge).toFixed(0)} วินาที`);
  }
  const retry = telemetry.rtkRetry;
  if (retry && retry.attempt > 0) {
    items.push(`NTRIP หลุด — กำลังต่อใหม่ (ครั้งที่ ${retry.attempt})`);
  }
  if (!items.length) return null;

  return (
    <div
      style={{
        display: 'flex', alignItems: 'flex-start', gap: 8,
        background: 'rgba(255,64,64,0.14)', border: '1px solid var(--accent-red)',
        borderRadius: 10, padding: '8px 10px', marginBottom: 10,
        fontSize: '0.7rem', lineHeight: 1.6, color: 'var(--text-primary)',
      }}
    >
      <AlertTriangle size={14} color="var(--accent-red)" style={{ flexShrink: 0, marginTop: 2 }} />
      <div>
        {items.map((t) => <div key={t}>{t}</div>)}
      </div>
    </div>
  );
}

/**
 * จุดแดงเล็ก ๆ ตอนแผงพับอยู่ — ให้เห็นว่ามีปัญหาโดยไม่ต้องกางแผง
 */
export function LinkHealthDot({ telemetry }) {
  if (!telemetry || !telemetry.connected) return null;
  const bad = telemetry.linkAlive === false
    || telemetry.portWriteDead
    || Number(telemetry.posAge) > 5
    || (telemetry.rtkRetry && telemetry.rtkRetry.attempt > 0);
  if (!bad) return null;
  return (
    <AlertTriangle
      size={12}
      color="var(--accent-red)"
      title="ลิงก์มีปัญหา — กางแผงเพื่อดูรายละเอียด"
      style={{ flexShrink: 0 }}
    />
  );
}

/**
 * แถบสรุปตอนพับ — ฝั่งซ้าย (สถานะรถ)
 *
 * เหลือเฉพาะสี่อย่างที่ต้องรู้ตลอดเวลาขณะรถวิ่ง
 * ติดอาวุธหรือยัง · โหมดอะไร · หันไปทางไหน · เร็วเท่าไร
 */
export function ArmModeSummary({ telemetry }) {
  const armed = !!telemetry.armed;
  const auto = telemetry.mode === 'AUTO';
  return (
    <>
      <span className="status-chip" style={{ color: armed ? 'var(--accent-red)' : '#38adff' }}>
        {armed ? 'ARMED' : 'DISARM'}
      </span>
      <span className="status-chip" style={{ color: auto ? '#38adff' : 'var(--accent-yellow)' }}>
        {telemetry.mode || '—'}
      </span>
      <span className="status-chip">{Math.round(telemetry.heading || 0)}°</span>
      <span className="status-chip">{Number(telemetry.speed || 0).toFixed(1)} m/s</span>
    </>
  );
}

/**
 * แถบสรุปตอนพับ — ฝั่งขวา (ตำแหน่ง)
 *
 * คุณภาพสัญญาณคือสิ่งเดียวที่ต้องเห็นตลอด เพราะถ้าสัญญาณตก
 * ตำแหน่งรถบนแผนที่จะเชื่อไม่ได้ทันที
 */
export function GpsSummary({ telemetry }) {
  const best = telemetry.gps2Status || telemetry.gpsStatus;
  const sats = telemetry.gps2Status ? telemetry.sats2 : telemetry.sats;
  return (
    <>
      <span className="status-chip" style={{ color: fixColor(best) }}>{best || 'No Fix'}</span>
      <span className="status-chip">{sats || 0} ดวง</span>
    </>
  );
}

export function ArmModeCards({ telemetry }) {
  const heading = Math.round(telemetry.heading || 0);

  return (
    <>
      <div style={{ display: 'flex', gap: '8px' }}>
        <div className="glass-card" style={cardStyle}>
          {telemetry.armed ? <Activity size={24} color="var(--accent-red)" /> : <CheckCircle size={24} color="#38adff" />}
          <span style={{ color: telemetry.armed ? 'var(--accent-red)' : '#38adff', fontSize: '0.75rem', fontWeight: 700 }}>
            {telemetry.armed ? 'ARMED' : 'DISARM'}
          </span>
        </div>
        <div className="glass-card" style={cardStyle}>
          <CheckCircle size={24} color={telemetry.mode === 'AUTO' ? '#38adff' : 'var(--accent-yellow)'} />
          <span style={{ color: telemetry.mode === 'AUTO' ? '#38adff' : 'var(--accent-yellow)', fontSize: '0.75rem', fontWeight: 700 }}>
            {telemetry.mode}
          </span>
        </div>
      </div>

      {/* ทิศหน้ารถ — เข็มทิศเล็ก ๆ ให้ดูคู่กับเส้นแดงบนแผนที่ */}
      <div className="glass-card" style={{ marginTop: '12px', padding: '10px 12px', display: 'flex', alignItems: 'center', gap: '12px' }}>
        <div
          style={{
            width: '38px', height: '38px', borderRadius: '50%', flexShrink: 0,
            border: '2px solid rgba(255,255,255,0.25)', position: 'relative',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
        >
          <span style={{ position: 'absolute', top: '-2px', fontSize: '0.5rem', color: 'var(--text-secondary)' }}>N</span>
          <div style={{ transform: `rotate(${heading}deg)`, transition: 'transform 0.2s ease', fontSize: '1.1rem', lineHeight: 1, color: 'var(--accent-red)' }}>
            ➤
          </div>
        </div>
        <div style={{ minWidth: 0 }}>
          <div className="mobile-text-small" style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>
            ทิศหน้ารถ
          </div>
          <div style={{ fontWeight: 700, fontSize: '1rem', color: 'var(--accent-red)' }}>
            {heading}° <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', fontWeight: 400 }}>{headingName(heading)}</span>
          </div>
        </div>
        <div style={{ marginLeft: 'auto', textAlign: 'right' }}>
          <div className="mobile-text-small" style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>
            ความเร็ว
          </div>
          <div style={{ fontWeight: 700, fontSize: '1rem' }}>
            {Number(telemetry.speed || 0).toFixed(1)}{' '}
            <span style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', fontWeight: 400 }}>m/s</span>
          </div>
        </div>
      </div>
    </>
  );
}

const cardStyle = {
  flex: 1,
  padding: '12px 8px',
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '6px',
};

export function RefuelTimerCard({ refuelTimer, setRefuelTimer, isTimerRunning, setIsTimerRunning, telemetry }) {
  return (
    <div className="glass-card" style={{ marginTop: '12px', padding: '12px' }}>
      <div
        className="mobile-text-small"
        style={{
          fontSize: '0.8rem',
          color: refuelTimer === 0 ? 'var(--accent-red)' : 'var(--accent-yellow)',
          textTransform: 'uppercase',
          marginBottom: '8px',
          fontWeight: 600,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <Activity size={14} /> จับเวลาเติมน้ำมัน
        </span>
        <span style={{ fontSize: '1.1rem' }}>
          {pad2(Math.floor(refuelTimer / 60))}:{pad2(refuelTimer % 60)}
        </span>
      </div>
      <div style={{ display: 'flex', gap: '8px' }}>
        <button
          className="donaus-btn"
          style={{ flex: 1, padding: '6px', fontSize: '0.8rem', opacity: isTimerRunning ? 0.5 : 1 }}
          disabled={isTimerRunning}
          onClick={() => setIsTimerRunning(true)}
        >
          เริ่ม
        </button>
        <button
          className="donaus-btn"
          style={{ flex: 1, padding: '6px', fontSize: '0.8rem', opacity: !isTimerRunning ? 0.5 : 1 }}
          disabled={!isTimerRunning}
          onClick={() => setIsTimerRunning(false)}
        >
          หยุด
        </button>
        <button
          className="donaus-btn outline"
          style={{ flex: 1, padding: '6px', fontSize: '0.8rem', borderColor: 'var(--accent-red)', color: 'var(--accent-red)' }}
          onClick={() => setRefuelTimer(2400)}
        >
          รีเซ็ต
        </button>
      </div>
      {telemetry.mode === 'AUTO' && telemetry.armed && (
        <div style={{ fontSize: '0.7rem', color: 'var(--accent-green)', marginTop: '6px', textAlign: 'center' }}>
          ระบบนับเวลาอัตโนมัติทำงาน (AUTO & ARMED)
        </div>
      )}
    </div>
  );
}

export function MaintenanceCard({ telemetry, onReset }) {
  const distance = telemetry.usage_stats?.distance_m || 0;
  const hours = (telemetry.usage_stats?.time_s || 0) / 3600;
  const progress = Math.min(100, (distance / MAINTENANCE_TARGET_M) * 100);
  const barColor = progress >= 100 ? 'var(--accent-red)' : progress > 90 ? 'var(--accent-yellow)' : 'var(--accent-green)';

  return (
    <div id="maintenance-card" className="glass-card" style={{ marginTop: '12px', padding: '12px' }}>
      <div
        className="mobile-text-small"
        style={{
          fontSize: '0.8rem',
          color: 'var(--accent-green)',
          textTransform: 'uppercase',
          marginBottom: '8px',
          fontWeight: 600,
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
        }}
      >
        <Settings size={14} /> บำรุงรักษา (Maintenance)
      </div>

      <StatRow label="ระยะทางสะสม" value={`${(distance / 1000).toFixed(2)} กม.`} />
      <StatRow label="เวลาทำงานสะสม" value={`${hours.toFixed(1)} ชม.`} />

      <div style={{ margin: '8px 0' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px', fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
          <span>รอบบำรุงรักษา (50 กม.)</span>
          <span style={{ color: barColor, fontWeight: 600 }}>{progress.toFixed(1)}%</span>
        </div>
        <div style={{ height: '6px', background: 'rgba(255,255,255,0.1)', borderRadius: '3px', overflow: 'hidden' }}>
          <div style={{ height: '100%', width: `${progress}%`, background: barColor, transition: 'width 0.5s ease-in-out' }} />
        </div>
        {progress >= 100 && (
          <div style={{ fontSize: '0.7rem', color: 'var(--accent-red)', marginTop: '4px', textAlign: 'center', fontWeight: 'bold' }}>
            ⚠️ ถึงกำหนดตรวจสอบใบมีด/อัดจารบี!
          </div>
        )}
      </div>

      <button
        className="donaus-btn outline"
        style={{ width: '100%', padding: '6px', fontSize: '0.75rem', borderColor: 'rgba(255,255,255,0.2)' }}
        onClick={onReset}
      >
        <RefreshCw size={12} style={{ display: 'inline', marginRight: '4px' }} /> รีเซ็ตรอบบำรุงรักษา
      </button>
    </div>
  );
}

/** สีตามคุณภาพ fix — RTK Fix เขียวเข้ม, RTK Float ฟ้า, ที่เหลือเหลือง */
const fixColor = (status) => {
  if (status === 'RTK Fix') return 'var(--accent-green)';
  if (status === 'RTK Float') return '#38adff';
  if (status === '3D Fix' || status === 'DGPS') return 'var(--accent-yellow)';
  return 'var(--accent-red)';
};

export function GpsCards({ telemetry, showWaypoints, setShowWaypoints }) {
  const gpsCard = (title, status, sats) => {
    const color = fixColor(status);
    return (
      <div className="glass-card" style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '4px', padding: '10px 8px' }}>
        <Radio size={22} color={color} />
        <div style={{ fontSize: '0.65rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>{title}</div>
        <div style={{ color, fontSize: '0.85rem', fontWeight: 700, textAlign: 'center', lineHeight: '1.2' }}>
          {status || 'No Fix'}
          <br />({sats} Sats)
        </div>
      </div>
    );
  };

  // ตำแหน่งที่ใช้วาดบนแผนที่มาจากไหน
  // 'ekf'  = ค่าที่บอร์ดรวม GPS ทุกตัว (รวม RTK) เข้ากับ IMU แล้ว — ถูกต้องที่สุด
  // 'gps1' = ค่าดิบจาก GPS ตัวที่ 1 เท่านั้น (ใช้เมื่อบอร์ดไม่ส่งค่ารวมมา)
  const src = telemetry.posSource;
  const srcInfo =
    src === 'ekf'
      ? { label: 'ค่ารวมจากบอร์ด (EKF)', color: 'var(--accent-green)', hint: 'รวม RTK แล้ว' }
      : src === 'gps1'
      ? { label: 'GPS 1 ดิบ (สำรอง)', color: 'var(--accent-yellow)', hint: 'ยังไม่ได้ค่ารวมจากบอร์ด' }
      : { label: 'ยังไม่มีข้อมูล', color: 'var(--text-secondary)', hint: '' };

  return (
    <>
      <div style={{ display: 'flex', gap: '8px' }}>
        {gpsCard('GPS 1 (M10)', telemetry.gpsStatus, telemetry.sats)}
        {gpsCard('GPS 2 (RTK)', telemetry.gps2Status, telemetry.sats2)}
      </div>

      {/* แหล่งที่มาของตำแหน่ง + พิกัดที่ใช้จริง */}
      <div className="glass-card" style={{ marginTop: '12px', padding: '12px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '6px' }}>
          <span className="mobile-text-small" style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>
            ตำแหน่งที่ใช้
          </span>
          <span style={{ fontSize: '0.8rem', fontWeight: 700, color: srcInfo.color }}>{srcInfo.label}</span>
        </div>
        {srcInfo.hint && (
          <div style={{ fontSize: '0.68rem', color: 'var(--text-secondary)', marginBottom: '6px', textAlign: 'right' }}>
            {srcInfo.hint}
          </div>
        )}
        <div style={{ fontFamily: 'monospace', fontSize: '0.78rem', color: 'var(--text-primary)', lineHeight: 1.6 }}>
          {Number(telemetry.lat || 0).toFixed(7)}, {Number(telemetry.lng || 0).toFixed(7)}
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
          <span>สูง {Number(telemetry.alt || 0).toFixed(2)} ม.</span>
          {telemetry.gpsHdop != null && <span>HDOP {Number(telemetry.gpsHdop).toFixed(2)}</span>}
        </div>
      </div>
      <div className="glass-card glass-card-flex" style={{ padding: '12px', justifyContent: 'space-between', marginTop: '12px', alignItems: 'center' }}>
        <span className="mobile-text-small" style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>
          แสดงเส้นทางบนแผนที่
        </span>
        <input
          type="checkbox"
          checked={showWaypoints}
          onChange={(e) => setShowWaypoints(e.target.checked)}
          style={{ cursor: 'pointer', transform: 'scale(1.2)' }}
        />
      </div>
    </>
  );
}

export function ActiveMissionCard({ waypointCount, missionStats, points = [], board = null }) {
  if (waypointCount === 0) return null;
  const est = estimateMissionTime(points, board?.params);

  return (
    <div className="glass-card" style={{ marginTop: '12px', padding: '12px' }}>
      <div
        className="mobile-text-small"
        style={{ fontSize: '0.8rem', color: 'var(--accent-blue)', textTransform: 'uppercase', marginBottom: '8px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px' }}
      >
        <MapIcon size={14} /> ข้อมูลภารกิจ (Active)
      </div>
      <StatRow label="จุด Waypoint" value={`${waypointCount} จุด`} />
      <StatRow
        label="ระยะทางรวม"
        value={missionStats.distance > 1000 ? `${(missionStats.distance / 1000).toFixed(2)} กม.` : `${missionStats.distance.toFixed(0)} เมตร`}
      />
      <StatRow
        label="ขนาดพื้นที่"
        value={
          <>
            {missionStats.area.toFixed(0)} ตร.ม.
            <br />
            <span style={{ fontSize: '0.7rem', color: 'var(--accent-green)' }}>({(missionStats.area / 1600).toFixed(2)} ไร่)</span>
          </>
        }
      />
      <div style={{ borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: '8px' }}>
        <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginBottom: '6px' }}>
          อ้างอิงความเร็วรถที่ <b style={{ color: 'var(--text-primary)' }}>{est.speedKmh} km/h</b>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', marginBottom: '4px' }}>
          <span style={{ color: 'var(--text-secondary)' }}>เดินหน้า</span>
          <span>{formatDuration(est.driveSeconds)}</span>
        </div>
        {est.pivotCount > 0 && (
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', marginBottom: '4px' }}>
            <span style={{ color: 'var(--text-secondary)' }}>หมุนกลับหัวแถว {est.pivotCount} ครั้ง</span>
            <span>{formatDuration(est.pivotSeconds)}</span>
          </div>
        )}
        <div
          style={{
            display: 'flex', justifyContent: 'space-between', alignItems: 'baseline',
            marginTop: '6px', paddingTop: '6px', borderTop: '1px solid rgba(255,255,255,0.08)',
          }}
        >
          <span style={{ fontSize: '0.78rem' }}>รวมระยะเวลาทำงานประมาณ</span>
          <span style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--accent-green)' }}>
            {formatApprox(est.seconds)}
          </span>
        </div>
      </div>
    </div>
  );
}

export function MissionProgressBar({ telemetry }) {
  const item = (label, value, unit, color = 'var(--text-primary)', align = 'left', icon = null) => (
    <div style={{ textAlign: align }}>
      <div className="mobile-text-small" style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase', marginBottom: '4px' }}>
        {label}
      </div>
      <div
        className="mobile-text-value"
        style={{ color, fontSize: '1.2rem', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px', justifyContent: align === 'right' ? 'flex-end' : align === 'center' ? 'center' : 'flex-start' }}
      >
        {icon}
        {value}
        {unit && <span className="mobile-text-small" style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>{unit}</span>}
      </div>
    </div>
  );

  return (
    <div className="status-overlay-bottom">
      <div className="glass-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        {item('Waypoint', telemetry.currentWaypoint, `/ ${telemetry.totalWaypoints}`)}
        {item('Distance', telemetry.distanceToNext, 'm', 'var(--text-primary)', 'center')}
        {item('ETA', telemetry.estimatedTime, '', 'var(--accent-yellow)', 'right', <Clock size={16} />)}
      </div>
    </div>
  );
}

const StatRow = ({ label, value }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
    <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{label}</span>
    <span style={{ fontSize: '0.8rem', fontWeight: 600, textAlign: 'right' }}>{value}</span>
  </div>
);
