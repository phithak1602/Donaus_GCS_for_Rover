// ==========================================
// ข้อมูลรถในหน้า "สถานะรถ" — แผงลอยซ้าย (แท็บเล็ต) / bottom sheet (มือถือ)
// ==========================================
//
// หน้าตาตามดีไซน์ iOS (docs/design-reference/Main.dc.html, PStatus.dc.html)
//   · กล่อง 2×2: การขับเคลื่อน · โหมด · ทิศหน้ารถ · ความเร็ว
//   · แท็บ ภารกิจ / GPS / ดูแลรักษา
//   · แถบ Waypoint / ระยะที่เหลือ / ETA ลอยล่างแผนที่
import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

import { estimateMissionTime, formatApprox, formatDuration } from '../../lib/missionTime';

const MAINTENANCE_TARGET_M = 50000; // รอบบำรุงรักษาทุก 50 กม.

const pad2 = (n) => n.toString().padStart(2, '0');

/** ชื่อทิศทางแบบ 8 ทิศ จากองศา */
const COMPASS = ['เหนือ', 'ตอน.เฉียงเหนือ', 'ตะวันออก', 'ตอน.เฉียงใต้', 'ใต้', 'ตต.เฉียงใต้', 'ตะวันตก', 'ตต.เฉียงเหนือ'];
const headingName = (deg) => COMPASS[Math.round(((deg || 0) % 360) / 45) % 8];

/** คำอธิบายสั้น ๆ ของโหมด — โชว์ใต้ชื่อโหมดในกล่อง */
const MODE_HINT = {
  AUTO: 'วิ่งตามภารกิจ',
  MANUAL: 'ควบคุมด้วยรีโมท',
  HOLD: 'หยุดรอคำสั่ง',
  RTL: 'กลับจุดเริ่มต้น',
  GUIDED: 'รับคำสั่งจากภาคพื้น',
};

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
  if (telemetry.portReadDead) {
    // รู้สาเหตุแล้วว่าพอร์ตฝั่งเราตาย — ไม่ต้องเดาว่าวิทยุขาด/เขียนไม่ลงอีก
    items.push('พอร์ตของบอร์ดใช้งานไม่ได้ (สายหลุดหรือเครื่องพัก) — ตัดการเชื่อมต่อแล้วเชื่อมต่อใหม่');
  } else {
    if (telemetry.linkAlive === false) {
      items.push(age == null
        ? 'ยังไม่ได้รับสัญญาณจากรถเลย'
        : `ไม่ได้ยินเสียงรถมา ${Number(age).toFixed(0)} วินาที — วิทยุอาจขาดหรือรถดับ`);
    }
    if (telemetry.portWriteDead) {
      items.push('เขียนข้อมูลลงพอร์ตไม่ได้ — คำสั่งที่ส่งไปกำลังถูกทิ้ง');
    }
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
    <div className="callout is-red status-link-alert" role="alert">
      <AlertTriangle size={16} className="t-red" style={{ flexShrink: 0, marginTop: 1 }} />
      <div>
        {items.map((t) => <div key={t}>{t}</div>)}
      </div>
    </div>
  );
}

/**
 * จุดเตือนเล็ก ๆ ตอนแผงพับอยู่ — ให้เห็นว่ามีปัญหาโดยไม่ต้องกางแผง
 */
export function LinkHealthDot({ telemetry }) {
  if (!telemetry || !telemetry.connected) return null;
  const bad = telemetry.linkAlive === false
    || telemetry.portReadDead
    || telemetry.portWriteDead
    || Number(telemetry.posAge) > 5
    || (telemetry.rtkRetry && telemetry.rtkRetry.attempt > 0);
  if (!bad) return null;
  return (
    <AlertTriangle
      size={14}
      className="t-red"
      title="ลิงก์มีปัญหา — กางแผงเพื่อดูรายละเอียด"
      style={{ flexShrink: 0 }}
    />
  );
}

/**
 * สถานะการขับเคลื่อนที่แสดงได้อย่างซื่อตรง
 *
 * ไม่ได้เชื่อมต่อ / ยังไม่ได้ HEARTBEAT (armed = null) ต้องขึ้น "—"
 * ห้ามขึ้น ARMED ค้างจากรอบก่อน และห้ามขึ้น DISARM เพราะถ้าสายหลุดตอนรถ ARM อยู่
 * รถก็ยัง ARM อยู่จริง การบอกว่า DISARM จะทำให้คนเดินเข้าไปใกล้รถโดยไม่ระวัง
 * ต่ออยู่แต่ไม่ได้ยินเสียงรถ = โชว์ค่าล่าสุด พร้อมบอกว่าเป็นค่าเก่า
 */
function driveState(telemetry) {
  if (!telemetry.connected) return { text: '—', cls: '', sub: 'ไม่ได้เชื่อมต่อ' };
  if (telemetry.armed == null) return { text: '—', cls: '', sub: 'ยังไม่ได้รับข้อมูล' };
  const stale = telemetry.linkAlive === false;
  if (telemetry.armed) {
    return { text: 'ARMED', cls: ' t-red', sub: stale ? 'ค่าล่าสุดก่อนสัญญาณขาด' : 'พร้อมขับเคลื่อน' };
  }
  return { text: 'DISARM', cls: stale ? ' t-orange' : '', sub: stale ? 'ค่าล่าสุดก่อนสัญญาณขาด' : 'มอเตอร์ไม่ทำงาน' };
}

/**
 * แถบสรุปตอนพับ — สี่อย่างที่ต้องรู้ตลอดเวลาขณะรถวิ่ง
 * ติดอาวุธหรือยัง · โหมดอะไร · หันไปทางไหน · เร็วเท่าไร
 */
export function ArmModeSummary({ telemetry }) {
  const drive = driveState(telemetry);
  const live = !!telemetry.connected;
  const mode = live ? (telemetry.mode || '—') : '—';
  const unknown = live && (!telemetry.mode || telemetry.mode === 'UNKNOWN');
  return (
    <>
      <span className={`status-chip${drive.cls}`}>{drive.text}</span>
      <span className={`status-chip${unknown ? ' t-orange' : ''}`}>{mode}</span>
      <span className="status-chip tnum">{live ? `${Math.round(telemetry.heading || 0)}°` : '—°'}</span>
      <span className="status-chip tnum">{live ? Number(telemetry.speed || 0).toFixed(1) : '—'} m/s</span>
    </>
  );
}

/** สีตามคุณภาพ fix — RTK Fix เขียว, RTK Float/3D/DGPS ส้ม, ไม่มี fix แดง */
const fixClass = (status) => {
  if (status === 'RTK Fix') return 't-green';
  if (status === 'RTK Float' || status === '3D Fix' || status === 'DGPS') return 't-orange';
  return 't-red';
};

/**
 * แถบสรุปตอนพับ — คุณภาพสัญญาณ
 *
 * ถ้าสัญญาณตก ตำแหน่งรถบนแผนที่จะเชื่อไม่ได้ทันที
 */
export function GpsSummary({ telemetry }) {
  const best = telemetry.gps2Status || telemetry.gpsStatus;
  const sats = telemetry.gps2Status ? telemetry.sats2 : telemetry.sats;
  return (
    <>
      <span className={`status-chip ${fixClass(best)}`}>{best || 'No Fix'}</span>
      <span className="status-chip tnum">{sats || 0} ดวง</span>
    </>
  );
}

/** กล่อง 2×2 — การขับเคลื่อน · โหมด · ทิศหน้ารถ · ความเร็ว */
export function ArmModeCards({ telemetry }) {
  const heading = Math.round(telemetry.heading || 0);
  const drive = driveState(telemetry);
  // ตัดการเชื่อมต่อแล้ว ค่าทิศ/ความเร็ว/โหมดเป็นของเก่า ห้ามโชว์เหมือนค่าจริง
  const live = !!telemetry.connected;
  const unknown = !telemetry.mode || telemetry.mode === 'UNKNOWN';

  return (
    <div className="status-tiles">
      <div className="status-tile">
        <div className="status-tile-label">การขับเคลื่อน</div>
        <div className={`status-tile-value${drive.cls}`}>{drive.text}</div>
        <div className="status-tile-sub">{drive.sub}</div>
      </div>
      <div className="status-tile">
        <div className="status-tile-label">โหมด</div>
        {live ? (
          <>
            <div className={`status-tile-value${unknown ? ' t-orange' : ''}`}>{telemetry.mode || 'UNKNOWN'}</div>
            <div className="status-tile-sub">{unknown ? 'ยังไม่ได้รับข้อมูล' : (MODE_HINT[telemetry.mode] || 'โหมดปัจจุบัน')}</div>
          </>
        ) : (
          <>
            <div className="status-tile-value">—</div>
            <div className="status-tile-sub">ไม่ได้เชื่อมต่อ</div>
          </>
        )}
      </div>
      <div className="status-tile">
        <div className="status-tile-label">ทิศหน้ารถ</div>
        <div className="status-tile-line">
          <span className="status-tile-value tnum">{live ? `${heading}°` : '—'}</span>
          {live && <span className="status-tile-unit">{headingName(heading)}</span>}
        </div>
      </div>
      <div className="status-tile">
        <div className="status-tile-label">ความเร็ว</div>
        <div className="status-tile-line">
          <span className="status-tile-value tnum">{live ? Number(telemetry.speed || 0).toFixed(1) : '—'}</span>
          <span className="status-tile-unit">m/s</span>
        </div>
      </div>
    </div>
  );
}

export function RefuelTimerCard({ refuelTimer, setRefuelTimer, isTimerRunning, setIsTimerRunning, telemetry }) {
  return (
    <div className="status-timer">
      <div className="status-timer-head">
        <span className="status-timer-title">จับเวลาเติมน้ำมัน</span>
        <span className={`status-timer-time tnum ${refuelTimer === 0 ? 't-red' : 't-orange'}`}>
          {pad2(Math.floor(refuelTimer / 60))}:{pad2(refuelTimer % 60)}
        </span>
      </div>
      <div className="status-timer-btns">
        <button
          type="button"
          className="btn btn-primary"
          disabled={isTimerRunning}
          onClick={() => setIsTimerRunning(true)}
        >
          เริ่ม
        </button>
        <button
          type="button"
          className="btn"
          disabled={!isTimerRunning}
          onClick={() => setIsTimerRunning(false)}
        >
          หยุด
        </button>
        <button
          type="button"
          className="btn btn-red"
          onClick={() => setRefuelTimer(2400)}
        >
          รีเซ็ต
        </button>
      </div>
      {telemetry.mode === 'AUTO' && telemetry.armed && (
        <div className="status-timer-note t-green">
          ระบบนับเวลาอัตโนมัติทำงาน (AUTO &amp; ARMED)
        </div>
      )}
    </div>
  );
}

export function MaintenanceCard({ telemetry, onReset }) {
  const distance = telemetry.usage_stats?.distance_m || 0;
  const hours = (telemetry.usage_stats?.time_s || 0) / 3600;
  const progress = Math.min(100, (distance / MAINTENANCE_TARGET_M) * 100);
  const barColor = progress >= 100 ? 'var(--red)' : progress > 90 ? 'var(--orange)' : 'var(--green)';

  return (
    <div id="maintenance-card">
      <div className="ios-caption">บำรุงรักษา</div>
      <div className="ios-group">
        <div className="ios-row">
          <span>ระยะทางสะสม</span>
          <span className="ios-row-value">{(distance / 1000).toFixed(2)} กม.</span>
        </div>
        <div className="ios-row">
          <span>เวลาทำงานสะสม</span>
          <span className="ios-row-value">{hours.toFixed(1)} ชม.</span>
        </div>
        <div className="status-care-progress">
          <div className="status-care-progress-head">
            <span>รอบบำรุงรักษา (ทุก 50 กม.)</span>
            <span className="ios-row-value" style={{ color: barColor }}>{progress.toFixed(1)}%</span>
          </div>
          <div className="progress">
            <span style={{ width: `${progress}%`, background: barColor }} />
          </div>
          {progress >= 100 && (
            <div className="status-care-due t-red">
              <AlertTriangle size={14} /> ถึงกำหนดตรวจสอบใบมีด/อัดจารบี!
            </div>
          )}
        </div>
        <button type="button" className="ios-row-btn" onClick={onReset}>
          <RefreshCw size={16} /> รีเซ็ตรอบบำรุงรักษา
        </button>
      </div>
    </div>
  );
}

export function GpsCards({ telemetry }) {
  const gpsRow = (title, sub, status, sats) => (
    <div className="ios-row is-xtall">
      <div className="ios-row-main">
        <div className="ios-row-title">{title}</div>
        <div className="ios-row-sub">{sub}</div>
      </div>
      <div className="ios-row-value">
        <span className={fixClass(status)}>{status || 'No Fix'}</span>
        <small>{sats || 0} ดวง</small>
      </div>
    </div>
  );

  // ตำแหน่งที่ใช้วาดบนแผนที่มาจากไหน
  // 'ekf'  = ค่าที่บอร์ดรวม GPS ทุกตัว (รวม RTK) เข้ากับ IMU แล้ว — ถูกต้องที่สุด
  // 'gps1' = ค่าดิบจาก GPS ตัวที่ 1 เท่านั้น (ใช้เมื่อบอร์ดไม่ส่งค่ารวมมา)
  const src = telemetry.posSource;
  const srcInfo =
    src === 'ekf'
      ? { label: 'ค่ารวมจากบอร์ด (EKF)', cls: 't-green', hint: 'รวม RTK แล้ว' }
      : src === 'gps1'
      ? { label: 'GPS 1 ดิบ (สำรอง)', cls: 't-orange', hint: 'ยังไม่ได้ค่ารวมจากบอร์ด' }
      : { label: 'ยังไม่มีข้อมูล', cls: 't-orange', hint: '' };

  return (
    <>
      <div className="ios-caption">ตัวรับสัญญาณ</div>
      <div className="ios-group">
        {gpsRow('GPS 1', 'M10', telemetry.gpsStatus, telemetry.sats)}
        {gpsRow('GPS 2', 'RTK', telemetry.gps2Status, telemetry.sats2)}
      </div>

      {/* แหล่งที่มาของตำแหน่ง + พิกัดที่ใช้จริง */}
      <div className="ios-caption">ตำแหน่งที่ใช้</div>
      <div className="ios-group">
        <div className="ios-row">
          <span>พิกัด</span>
          <span className="mono status-coord">
            {Number(telemetry.lat || 0).toFixed(7)}, {Number(telemetry.lng || 0).toFixed(7)}
          </span>
        </div>
        <div className="ios-row">
          <span>ความสูง</span>
          <span className="ios-row-value">{Number(telemetry.alt || 0).toFixed(2)} ม.</span>
        </div>
        {telemetry.gpsHdop != null && (
          <div className="ios-row">
            <span>HDOP</span>
            <span className="ios-row-value">{Number(telemetry.gpsHdop).toFixed(2)}</span>
          </div>
        )}
        <div className="ios-row is-xtall">
          <span>สถานะ</span>
          <span className="ios-row-value" style={{ fontWeight: 400 }}>
            <span className={srcInfo.cls}>{srcInfo.label}</span>
            {srcInfo.hint && <small>{srcInfo.hint}</small>}
          </span>
        </div>
      </div>
    </>
  );
}

/** สวิตช์ "แสดงเส้นทางบนแผนที่" (แท็บภารกิจ) */
export function ShowPathSwitch({ showWaypoints, setShowWaypoints, id = 'show-path' }) {
  return (
    <div className="ios-row is-tall">
      <label htmlFor={id} style={{ cursor: 'pointer' }}>แสดงเส้นทางบนแผนที่</label>
      <input
        id={id}
        type="checkbox"
        role="switch"
        className="ios-switch"
        checked={showWaypoints}
        onChange={(e) => setShowWaypoints(e.target.checked)}
      />
    </div>
  );
}

/** ค่าที่ยังไม่มีข้อมูล (ยังไม่ได้เชื่อมต่อบอร์ด หรือยังไม่มีภารกิจในรถ) */
const NO_DATA = '-';

export function ActiveMissionCard({ waypointCount, missionStats, points = [], board = null, empty = false }) {
  // ยังไม่ได้เชื่อมต่อบอร์ด หรือไม่มีภารกิจ: แสดงแถวเดิมครบแต่ใส่ "-" แทนตัวเลข
  if (empty || waypointCount === 0) {
    return (
      <>
        <div className="ios-group">
          <div className="ios-row">
            <span>จุด Waypoint</span>
            <span className="ios-row-value">{NO_DATA}</span>
          </div>
          <div className="ios-row">
            <span>ระยะทางรวม</span>
            <span className="ios-row-value">{NO_DATA}</span>
          </div>
          <div className="ios-row">
            <span>ขนาดพื้นที่</span>
            <span className="ios-row-value">{NO_DATA}</span>
          </div>
          <div className="ios-row">
            <span>เวลาเดินหน้า</span>
            <span className="ios-row-value">{NO_DATA}</span>
          </div>
          <div className="ios-row">
            <span>หมุนกลับหัวแถว</span>
            <span className="ios-row-value">{NO_DATA}</span>
          </div>
        </div>
        <p className="ios-note">คำนวณจากความเร็วอ้างอิง {NO_DATA}</p>
        <div className="status-eta-card is-empty">
          <span>เวลาทำงานโดยประมาณ</span>
          <span className="status-eta-value">{NO_DATA}</span>
        </div>
      </>
    );
  }
  const est = estimateMissionTime(points, board?.params);

  return (
    <>
      <div className="ios-group">
        <div className="ios-row">
          <span>จุด Waypoint</span>
          <span className="ios-row-value">{waypointCount} จุด</span>
        </div>
        <div className="ios-row">
          <span>ระยะทางรวม</span>
          <span className="ios-row-value">
            {missionStats.distance > 1000 ? `${(missionStats.distance / 1000).toFixed(2)} กม.` : `${missionStats.distance.toFixed(0)} เมตร`}
          </span>
        </div>
        {/* area = null เมื่อไม่รู้ว่าภารกิจในรถมาจากแปลงไหน (เช่น ส่งมาจาก Mission Planner) */}
        {missionStats.area == null ? (
          <div className="ios-row">
            <span>ขนาดพื้นที่</span>
            <span className="ios-row-value">{NO_DATA}</span>
          </div>
        ) : (
          <div className="ios-row is-xtall">
            <span>ขนาดพื้นที่</span>
            <span className="ios-row-value">
              {Math.round(missionStats.area).toLocaleString('en-US')} ตร.ม.
              <small>{(missionStats.area / 1600).toFixed(2)} ไร่</small>
            </span>
          </div>
        )}
        <div className="ios-row">
          <span>เวลาเดินหน้า</span>
          <span className="ios-row-value">{formatDuration(est.driveSeconds)}</span>
        </div>
        {est.pivotCount > 0 && (
          <div className="ios-row">
            <span>หมุนกลับหัวแถว {est.pivotCount} ครั้ง</span>
            <span className="ios-row-value">{formatDuration(est.pivotSeconds)}</span>
          </div>
        )}
      </div>
      <p className="ios-note">คำนวณจากความเร็วอ้างอิง {est.speedKmh} km/h</p>
      <div className="status-eta-card">
        <span>เวลาทำงานโดยประมาณ</span>
        <span className="status-eta-value">{formatApprox(est.seconds)}</span>
      </div>
    </>
  );
}

/**
 * Waypoint / ระยะที่เหลือ / ถึงปลายทาง (ETA) — อยู่ในแผงสถานะรถใต้กล่อง 2×2
 * ยังไม่ได้เชื่อมต่อบอร์ด (empty) แสดง "-" แทนตัวเลข
 */
export function MissionProgressBar({ telemetry, empty = false }) {
  return (
    <div className="status-progress" role="group" aria-label="ความคืบหน้าภารกิจ">
      <div className="status-progress-item">
        <div className="status-progress-label">Waypoint</div>
        <div className="status-progress-value tnum">
          {empty ? NO_DATA : (
            <>{telemetry.currentWaypoint ?? 0} <small>/ {telemetry.totalWaypoints ?? 0}</small></>
          )}
        </div>
      </div>
      <div className="status-progress-item">
        {/* ค่าคือระยะจากตัวรถถึง waypoint ถัดไป ไม่ใช่ระยะที่เหลือของทั้งงาน */}
        <div className="status-progress-label" title="ระยะจากตัวรถถึงจุดถัดไป">ระยะถึงจุดถัดไป</div>
        <div className="status-progress-value tnum">
          {empty ? NO_DATA : (
            <>{telemetry.distanceToNext ?? 0} <small>ม.</small></>
          )}
        </div>
      </div>
      <div className="status-progress-item">
        <div className="status-progress-label" title="ถึงปลายทาง (ETA)">ถึงปลายทาง (ETA)</div>
        <div className="status-progress-value tnum">{empty ? NO_DATA : (telemetry.estimatedTime || NO_DATA)}</div>
      </div>
    </div>
  );
}
