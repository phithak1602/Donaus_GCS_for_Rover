// ==========================================
// โหมดเข้ากันได้กับ Mission Planner — ส่วนที่แก้ปัญหา "รถวิ่งเลื้อย"
// ==========================================
//
// เปิดโหมดนี้แล้วระบบจะ:
//   1. ลดหมุดที่ส่งให้รถให้เหลือเฉพาะจุดหักเลี้ยวจริง (เหมือน Survey/Grid ของ MP)
//   2. บังคับระยะขาขั้นต่ำไม่ให้จุดถี่กว่า WP_RADIUS
//   3. สร้างภารกิจด้วย frame/command ชุดเดียวกับ Mission Planner
//   4. ตั้งค่า WP_RADIUS ให้บอร์ดหลังอัปโหลด เหมือนที่ MP ทำใน saveWPs()
import React from 'react';

import InfoTip, { TipLabel } from '../common/InfoTip';
import { Navigation, FileDown, FileUp, Send, Download, ShieldAlert } from 'lucide-react';
import CollapsibleSection from '../common/CollapsibleSection';
import { capacitySource } from '../../lib/missionCapacity';

const NumField = ({ label, hint, value, onChange, step = 'any', min = 0 }) => (
  <div style={{ flex: 1 }}>
    <span className="form-label" style={{ fontSize: '0.72rem', marginBottom: 2 }}>
      {label}
    </span>
    <input type="number" min={min} step={step} className="donaus-input" value={value} onChange={(e) => onChange(e.target.value)} />
    {hint && <div style={{ fontSize: '0.65rem', color: 'var(--text-secondary)', marginTop: 2 }}>{hint}</div>}
  </div>
);

export function MissionPlannerSection({
  plan,
  rawCount,
  /** เพดานของบอร์ด { maxItems, sdMissionKb, known } — ไม่ส่งมาก็ไม่โชว์แถวนี้ */
  capacity = null,
  onUpload,
  onDownload,
  onUseDownloaded,
  onExportWaypoints,
  onExportMission,
  onImportFile,
  isUploading,
  isDownloading,
  pixhawkConnected,
  downloadedCount = 0,
}) {
  const {
    mpCompat, setMpCompat,
    simplifyTolerance, setSimplifyTolerance,
    minLegLength, setMinLegLength,
    defaultAlt, setDefaultAlt,
    rtlAtEnd, setRtlAtEnd,
    uploadPlan,
    vehicleWpRadius, effectiveWpRadius,
    writeWpRadius, setWriteWpRadius,
    wpRadiusOverride, setWpRadiusOverride,
  } = plan;

  const sent = uploadPlan.points.length;

  return (
    <CollapsibleSection
      id="mp"
      title="โหมด Mission Planner"
      icon={<Navigation size={15} />}
      accent="#38adff"
      summary={mpCompat ? `ลดจุดแล้ว → ${sent} จุด` : 'ส่งทุกจุด'}
    >

      <label
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          cursor: 'pointer',
          marginBottom: '12px',
          fontSize: '0.85rem',
        }}
      >
        <input type="checkbox" checked={mpCompat} onChange={(e) => setMpCompat(e.target.checked)} />
        <span>
          <TipLabel text="ส่งภารกิจแบบเดียวกับ Mission Planner">
            ลดหมุดให้เหลือเฉพาะจุดเลี้ยว — แก้อาการรถวิ่งส่าย/เลื้อย
          </TipLabel>
        </span>
      </label>

      {mpCompat && (
        <>
          <div style={{ display: 'flex', gap: '10px', marginBottom: '10px' }}>
            <NumField
              label="ระยะขาสั้นสุด (ม.)"
              hint="ควร ≥ 3 เท่าของ WP_RADIUS"
              value={minLegLength}
              onChange={setMinLegLength}
            />
            <NumField
              label="ค่าคลาดเคลื่อนสูงสุด (ม.)"
              hint="ยิ่งน้อยยิ่งเกาะเส้นเดิม"
              value={simplifyTolerance}
              onChange={setSimplifyTolerance}
              step="0.05"
            />
          </div>

          <div style={{ display: 'flex', gap: '10px', marginBottom: '12px' }}>
            <NumField label="ความสูง WP (ม.)" hint="Rover ไม่ใช้ แต่ MP เขียนลงไฟล์" value={defaultAlt} onChange={setDefaultAlt} step="0.5" />
            <div style={{ flex: 1 }}>
              <span className="form-label" style={{ fontSize: '0.72rem', marginBottom: 2 }}>
                WP_RADIUS ในบอร์ด
              </span>
              <div
                style={{
                  padding: '8px 10px', borderRadius: '6px', background: 'rgba(0,0,0,0.25)',
                  fontFamily: 'monospace', color: 'var(--accent-blue)', fontSize: '0.9rem',
                }}
              >
                {vehicleWpRadius != null ? `${vehicleWpRadius.toFixed(2)} ม.` : '— (ยังไม่ได้อ่าน)'}
              </div>
              {/*
                บรรทัดนี้ไม่ย้ายเข้าปุ่ม ! — ต้องเห็นตลอด เพราะเป็นตัวบอกว่าเลขข้างบน
                อ่านมาจากบอร์ดจริง หรือยังเป็นค่าอ้างอิงที่ตั้งไว้ก่อน
              */}
              <div style={{ fontSize: '0.65rem', color: 'var(--text-secondary)', marginTop: 2 }}>
                {vehicleWpRadius != null ? 'อ่านจากบอร์ดแล้ว' : `ใช้ค่าอ้างอิง ${effectiveWpRadius} ม.`}
              </div>
            </div>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', marginBottom: '8px', fontSize: '0.8rem' }}>
            <input type="checkbox" checked={rtlAtEnd} onChange={(e) => setRtlAtEnd(e.target.checked)} />
            เพิ่มคำสั่ง RETURN_TO_LAUNCH ท้ายภารกิจ
          </label>

          <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', cursor: 'pointer', marginBottom: '8px', fontSize: '0.8rem' }}>
            <input type="checkbox" checked={writeWpRadius} onChange={(e) => setWriteWpRadius(e.target.checked)} />
            <span>
              <TipLabel text="เขียน WP_RADIUS ลงบอร์ดตอนอัปโหลด">
                ปิดไว้ = ไม่แตะค่าที่จูนไว้ (เหมือน Mission Planner ที่เขียนค่าเดิมกลับไป)
              </TipLabel>
            </span>
          </label>

          {writeWpRadius && (
            <input
              type="number"
              step="0.05"
              min="0"
              className="donaus-input"
              style={{ width: '100%', marginBottom: '12px' }}
              placeholder={`ค่าใหม่ (ว่าง = ${effectiveWpRadius} ม.)`}
              value={wpRadiusOverride}
              onChange={(e) => setWpRadiusOverride(e.target.value)}
            />
          )}
        </>
      )}

      {/* สรุปผลการลดจุด */}
      <div style={{ background: 'rgba(0,0,0,0.25)', borderRadius: '8px', padding: '10px', marginBottom: '12px', fontSize: '0.78rem' }}>
        <Row label="จุดบนแผนที่" value={`${rawCount} จุด`} />
        <Row label="จุดที่ส่งให้รถ" value={`${sent} จุด`} highlight={mpCompat && sent < rawCount} />
        {/*
          เหลือที่ในบอร์ดเท่าไร
          --------------------
          ต้องเห็นตั้งแต่ตอนวางแผน ไม่ใช่ไปรู้ตอนกดส่งแล้วขึ้นกล่องแดง
          เพดานมาจากค่า BRD_SD_MISSION ที่อ่านจากบอร์ดจริง ไม่ใช่เลขตายตัว
        */}
        {capacity && sent > 0 && (
          <Row
            label="ที่เก็บในบอร์ด"
            value={`${sent + 1} / ${capacity.maxItems} รายการ`}
            highlight={sent + 1 > capacity.maxItems * 0.8}
            hint={capacity.known
              ? `จาก${capacitySource(capacity.sdMissionKb)}`
              : 'ยังไม่ได้ต่อบอร์ด — ใช้ค่าของหน่วยความจำในบอร์ดไว้ก่อน'}
          />
        )}
        {mpCompat && sent > 1 && (
          <>
            <Row label="ระยะขาสั้นสุด" value={`${uploadPlan.minLeg.toFixed(2)} ม.`} />
            <Row label="เส้นทางเบี่ยงสูงสุด" value={`${uploadPlan.maxError.toFixed(2)} ม.`} />
            {uploadPlan.restored > 0 && (
              <Row label="ใส่จุดคืนเพื่อเลี่ยงสิ่งกีดขวาง" value={`${uploadPlan.restored} จุด`} highlight />
            )}
          </>
        )}
      </div>

      {uploadPlan.warnings.length > 0 && (
        <div
          style={{
            background: uploadPlan.crossings > 0 ? 'rgba(255,51,51,0.10)' : 'rgba(255,184,0,0.08)',
            border: `1px solid ${uploadPlan.crossings > 0 ? 'var(--accent-red)' : 'rgba(255,184,0,0.4)'}`,
            borderRadius: '8px',
            padding: '10px',
            marginBottom: '12px',
          }}
        >
          <div
            style={{
              display: 'flex', alignItems: 'center', gap: 6,
              color: uploadPlan.crossings > 0 ? 'var(--accent-red)' : 'var(--accent-yellow)',
              fontSize: '0.78rem', marginBottom: 6, fontWeight: 600,
            }}
          >
            <ShieldAlert size={14} /> {uploadPlan.crossings > 0 ? 'อันตราย' : 'คำเตือน'}
          </div>
          {uploadPlan.warnings.map((w, i) => (
            <div
              key={i}
              style={{
                fontSize: '0.72rem',
                color: i === 0 && uploadPlan.crossings > 0 ? 'var(--accent-red)' : 'var(--text-secondary)',
                marginBottom: 4,
              }}
            >
              • {w}
            </div>
          ))}
        </div>
      )}

      {!pixhawkConnected && (
        <div
          style={{
            fontSize: '0.72rem', color: 'var(--accent-yellow)', textAlign: 'center',
            padding: '8px', background: 'rgba(255,184,0,0.08)', borderRadius: '6px', marginBottom: '8px',
          }}
        >
          ยังไม่ได้เชื่อมต่อบอร์ด — กดที่แถบสถานะมุมขวาบนเพื่อเชื่อมต่อ
        </div>
      )}

      <button
        className="donaus-btn primary"
        style={{ width: '100%', padding: '12px', marginBottom: '8px' }}
        onClick={onUpload}
        disabled={isUploading || !pixhawkConnected || sent === 0}
        title={sent === 0 ? 'ยังไม่มีเส้นทาง กรุณาคำนวณเส้นทางก่อน' : undefined}
      >
        <Send size={18} /> {isUploading ? 'กำลังส่งข้อมูล...' : 'ส่งภารกิจไปที่รถ (Upload)'}
      </button>

      <button
        className="donaus-btn outline"
        style={{ width: '100%', padding: '12px', marginBottom: '8px' }}
        onClick={onDownload}
        disabled={isDownloading || !pixhawkConnected}
      >
        <Download size={18} /> {isDownloading ? 'กำลังดึงข้อมูล...' : 'ดึงภารกิจจากรถ (Download)'}
      </button>

      {downloadedCount > 0 && (
        <button
          className="donaus-btn"
          style={{
            width: '100%', padding: '10px', marginBottom: '12px',
            background: 'rgba(255,51,51,0.12)', borderColor: 'var(--accent-red)', color: 'var(--accent-red)',
          }}
          onClick={onUseDownloaded}
        >
          นำเส้นทางจากรถ ({downloadedCount} จุด) มาแก้ไขต่อ
        </button>
      )}

      <div style={{ borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: '12px' }}>
        <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginBottom: '8px' }}>
          ไฟล์ที่ใช้ร่วมกับ Mission Planner ได้ 100%
        </div>
        <div style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
          <button className="donaus-btn" style={{ flex: 1, padding: '8px', fontSize: '0.78rem' }} onClick={onExportWaypoints}>
            <FileDown size={14} /> .waypoints
          </button>
          <button className="donaus-btn" style={{ flex: 1, padding: '8px', fontSize: '0.78rem' }} onClick={onExportMission}>
            <FileDown size={14} /> .mission
          </button>
        </div>
        <button
          className="donaus-btn outline"
          style={{ width: '100%', padding: '8px', fontSize: '0.78rem' }}
          onClick={() => document.getElementById('mp-file-import').click()}
        >
          <FileUp size={14} /> นำเข้าไฟล์ (.waypoints / .mission)
        </button>
        <input
          type="file"
          id="mp-file-import"
          accept=".waypoints,.txt,.mission"
          style={{ display: 'none' }}
          onChange={onImportFile}
        />
      </div>
    </CollapsibleSection>
  );
}

/**
 * แถวตัวเลขสรุปหนึ่งบรรทัด
 *
 * hint เคยถูกส่งเข้ามาแต่ไม่เคยถูกวาดออกไป (ตัวคอมโพเนนต์รับแค่ label/value/highlight)
 * ข้อความ "เพดานของบอร์ดมาจากไหน" จึงหายไปเงียบ ๆ ตั้งแต่ต้น
 * ตอนนี้ให้โผล่ในปุ่ม ! ซึ่งได้ข้อมูลคืนมาโดยไม่เพิ่มข้อความรกบนหน้า
 */
const Row = ({ label, value, highlight, hint = null }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
    <span style={{ color: 'var(--text-secondary)' }}>
      {label}
      {hint && <InfoTip label={label}>{hint}</InfoTip>}
    </span>
    <span style={{ fontWeight: 600, color: highlight ? 'var(--accent-green)' : 'var(--text-primary)' }}>{value}</span>
  </div>
);

export default MissionPlannerSection;
