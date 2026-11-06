// ==========================================
// โหมดเข้ากันได้กับ Mission Planner — ส่วนที่แก้ปัญหา "รถวิ่งเลื้อย"
// ==========================================
//
// เปิดโหมดนี้แล้วระบบจะ:
//   1. ลดหมุดที่ส่งให้รถให้เหลือเฉพาะจุดหักเลี้ยวจริง (เหมือน Survey/Grid ของ MP)
//   2. บังคับระยะขาขั้นต่ำไม่ให้จุดถี่กว่า WP_RADIUS
//   3. สร้างภารกิจด้วย frame/command ชุดเดียวกับ Mission Planner
//   4. ตั้งค่า WP_RADIUS ให้บอร์ดหลังอัปโหลด เหมือนที่ MP ทำใน saveWPs()
//
// หน้าตา (แท็บ "ส่งไปรถ"): กลุ่มรายการแบบ iOS
// ปุ่ม "ดึงจากรถ" / "ส่งภารกิจไปที่รถ" ไปอยู่ท้ายแผงตลอด (actionsTarget)
import React from 'react';
import { createPortal } from 'react-dom';

import InfoTip, { TipLabel } from '../common/InfoTip';
import { Download, FileDown, FileUp, Send, ShieldAlert } from 'lucide-react';
import { capacitySource } from '../../lib/missionCapacity';

/** แถวช่องตัวเลข: ชื่อ + คำอธิบายสั้น ซ้าย · ช่องกรอก + หน่วย ขวา */
const NumField = ({ id, label, hint, value, onChange, step = 'any', min = 0 }) => (
  <div className="ios-row is-xtall">
    <label className="ios-row-main" htmlFor={id}>
      <span className="ios-row-title">{label}</span>
      {hint && <span className="ios-row-sub" style={{ display: 'block' }}>{hint}</span>}
    </label>
    <span className="ios-row-end">
      <input id={id} type="number" min={min} step={step} className="ios-inline-input" value={value} onChange={(e) => onChange(e.target.value)} />
      <span className="ios-unit">ม.</span>
    </span>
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
  /** เปิดหน้าต่างเชื่อมต่อบอร์ด (ปุ่ม "เชื่อมต่อ" ในกล่องเตือน) */
  onOpenConnection = null,
  /** ช่องท้ายแผง (DOM node) — ปุ่มส่ง/ดึงภารกิจจะถูกวาดไว้ที่นั่น */
  actionsTarget = null,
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

  const actions = (
    <>
      <button
        type="button"
        className="btn btn-lg plan-foot-secondary"
        onClick={onDownload}
        disabled={isDownloading || !pixhawkConnected}
      >
        <Download size={18} /> {isDownloading ? 'กำลังดึงข้อมูล...' : 'ดึงจากรถ'}
      </button>
      <button
        type="button"
        className="btn btn-lg btn-primary plan-foot-primary"
        onClick={onUpload}
        disabled={isUploading || !pixhawkConnected || sent === 0}
        title={sent === 0 ? 'ยังไม่มีเส้นทาง กรุณาคำนวณเส้นทางก่อน' : undefined}
      >
        <Send size={18} /> {isUploading ? 'กำลังส่งข้อมูล...' : 'ส่งภารกิจไปที่รถ'}
      </button>
    </>
  );

  return (
    <div className="mp-section">
      {!pixhawkConnected && (
        <div className="callout is-orange callout-row mp-connect" role="status">
          <span className="t-orange" style={{ fontSize: 14 }}>ยังไม่ได้เชื่อมต่อบอร์ด</span>
          {onOpenConnection && (
            <button type="button" className="pill is-fill" onClick={onOpenConnection}>
              เชื่อมต่อ
            </button>
          )}
        </div>
      )}

      <span className="ios-caption">โหมด Mission Planner</span>
      <div className="ios-group">
        <div className="ios-row is-xtall">
          <label className="ios-row-main" htmlFor="mp-compat">
            <span className="ios-row-title">
              <TipLabel text="ส่งภารกิจแบบเดียวกับ Mission Planner">
                ลดหมุดให้เหลือเฉพาะจุดเลี้ยว — แก้อาการรถวิ่งส่าย/เลื้อย
              </TipLabel>
            </span>
          </label>
          <input
            id="mp-compat"
            type="checkbox"
            role="switch"
            className="ios-switch"
            checked={mpCompat}
            onChange={(e) => setMpCompat(e.target.checked)}
          />
        </div>

        {mpCompat && (
          <>
            <NumField
              id="mp-min-leg"
              label="ระยะขาสั้นสุด"
              hint="ควร ≥ 3 เท่าของ WP_RADIUS"
              value={minLegLength}
              onChange={setMinLegLength}
            />
            <NumField
              id="mp-tolerance"
              label="ค่าคลาดเคลื่อนสูงสุด"
              hint="ยิ่งน้อยยิ่งเกาะเส้นเดิม"
              value={simplifyTolerance}
              onChange={setSimplifyTolerance}
              step="0.05"
            />
            <NumField
              id="mp-alt"
              label="ความสูง WP"
              hint="Rover ไม่ใช้ แต่ MP เขียนลงไฟล์"
              value={defaultAlt}
              onChange={setDefaultAlt}
              step="0.5"
            />

            <div className="ios-row is-xtall">
              <div className="ios-row-main">
                <span className="ios-row-title">WP_RADIUS บนบอร์ด</span>
                {/*
                  บรรทัดนี้ไม่ย้ายเข้าปุ่ม ! — ต้องเห็นตลอด เพราะเป็นตัวบอกว่าเลขข้างบน
                  อ่านมาจากบอร์ดจริง หรือยังเป็นค่าอ้างอิงที่ตั้งไว้ก่อน
                */}
                <span className="ios-row-sub" style={{ display: 'block' }}>
                  {vehicleWpRadius != null ? 'อ่านจากบอร์ดแล้ว' : `ยังไม่ได้อ่าน · ใช้ค่าอ้างอิง ${effectiveWpRadius} ม.`}
                </span>
              </div>
              <span className="ios-row-value mono t-tint">
                {vehicleWpRadius != null ? `${vehicleWpRadius.toFixed(2)} ม.` : '—'}
              </span>
            </div>

            <div className="ios-row is-tall">
              <label className="ios-row-main" htmlFor="mp-rtl">เพิ่มคำสั่ง RETURN_TO_LAUNCH ท้ายภารกิจ</label>
              <input
                id="mp-rtl"
                type="checkbox"
                role="switch"
                className="ios-switch"
                checked={rtlAtEnd}
                onChange={(e) => setRtlAtEnd(e.target.checked)}
              />
            </div>

            <div className="ios-row is-tall">
              <label className="ios-row-main" htmlFor="mp-write-radius">
                <TipLabel text="เขียน WP_RADIUS ลงบอร์ดตอนอัปโหลด">
                  ปิดไว้ = ไม่แตะค่าที่จูนไว้ (เหมือน Mission Planner ที่เขียนค่าเดิมกลับไป)
                </TipLabel>
              </label>
              <input
                id="mp-write-radius"
                type="checkbox"
                role="switch"
                className="ios-switch"
                checked={writeWpRadius}
                onChange={(e) => setWriteWpRadius(e.target.checked)}
              />
            </div>

            {writeWpRadius && (
              <div className="ios-row is-tall">
                <label htmlFor="mp-radius-override">ค่า WP_RADIUS ที่จะเขียน</label>
                <span className="ios-row-end">
                  <input
                    id="mp-radius-override"
                    type="number"
                    step="0.05"
                    min="0"
                    className="ios-inline-input is-wide"
                    placeholder={`ค่าใหม่ (ว่าง = ${effectiveWpRadius} ม.)`}
                    value={wpRadiusOverride}
                    onChange={(e) => setWpRadiusOverride(e.target.value)}
                  />
                  <span className="ios-unit">ม.</span>
                </span>
              </div>
            )}
          </>
        )}
      </div>

      {/* สรุปผลการลดจุด */}
      <span className="ios-caption">สรุปก่อนส่ง</span>
      <div className="ios-group">
        <Row label="จุดบนแผนที่" value={`${rawCount} จุด`} />
        <Row label="จุดที่ส่งให้รถ" value={`${sent} จุด`} tone={mpCompat && sent < rawCount ? 'green' : null} />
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
            tone={sent + 1 > capacity.maxItems * 0.8 ? 'orange' : null}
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
              <Row label="ใส่จุดคืนเพื่อเลี่ยงสิ่งกีดขวาง" value={`${uploadPlan.restored} จุด`} tone="green" />
            )}
          </>
        )}
      </div>

      {uploadPlan.warnings.length > 0 && (
        <div className={`callout ${uploadPlan.crossings > 0 ? 'is-red' : 'is-orange'} mp-warn`} role="alert">
          <div className="callout-title mp-warn-title">
            <ShieldAlert size={16} /> {uploadPlan.crossings > 0 ? 'อันตราย' : 'คำเตือน'} {uploadPlan.warnings.length} ข้อ
          </div>
          {uploadPlan.warnings.map((w, i) => {
            // ข้อความที่ขึ้นต้นด้วยระดับ (อันตราย: …) ให้ระดับเป็นตัวหนาสีตามความรุนแรง
            const m = /^(อันตราย|คำเตือน|ข้อควรรู้)\s*[:：]\s*/.exec(w);
            const level = m ? m[1] : 'ข้อควรรู้';
            const text = m ? w.slice(m[0].length) : w;
            return (
              <div
                key={i}
                className={`mp-warn-item${i === 0 && uploadPlan.crossings > 0 ? ' t-red' : ''}`}
              >
                <b className={level === 'อันตราย' ? 't-red' : 't-orange'}>{level}</b>{' '}{text}
              </div>
            );
          })}
        </div>
      )}

      {downloadedCount > 0 && (
        <button
          type="button"
          className="btn btn-red btn-block"
          style={{ marginTop: 12 }}
          onClick={onUseDownloaded}
        >
          นำเส้นทางจากรถ ({downloadedCount} จุด) มาแก้ไขต่อ
        </button>
      )}

      <span className="ios-caption">ไฟล์ · ใช้ร่วมกับ Mission Planner ได้ 100%</span>
      <div className="ios-group">
        <button type="button" className="ios-row-btn" onClick={onExportWaypoints}>
          <FileDown size={18} /> ส่งออก .waypoints
        </button>
        <button type="button" className="ios-row-btn" onClick={onExportMission}>
          <FileDown size={18} /> ส่งออก .mission
        </button>
        <button
          type="button"
          className="ios-row-btn"
          onClick={() => document.getElementById('mp-file-import').click()}
        >
          <FileUp size={18} /> นำเข้าไฟล์ (.waypoints / .mission)
        </button>
      </div>
      <input
        type="file"
        id="mp-file-import"
        accept=".waypoints,.txt,.mission"
        style={{ display: 'none' }}
        onChange={onImportFile}
      />

      {/* ปุ่มหลัก — อยู่ท้ายแผงตลอด ถ้ามีช่องท้ายแผง */}
      {actionsTarget ? createPortal(actions, actionsTarget) : (
        <div className="plan-actions-inline">{actions}</div>
      )}
    </div>
  );
}

/**
 * แถวตัวเลขสรุปหนึ่งบรรทัด
 *
 * hint เคยถูกส่งเข้ามาแต่ไม่เคยถูกวาดออกไป (ตัวคอมโพเนนต์รับแค่ label/value/highlight)
 * ข้อความ "เพดานของบอร์ดมาจากไหน" จึงหายไปเงียบ ๆ ตั้งแต่ต้น
 * ตอนนี้ให้โผล่ในปุ่ม ! ซึ่งได้ข้อมูลคืนมาโดยไม่เพิ่มข้อความรกบนหน้า
 */
const Row = ({ label, value, tone = null, hint = null }) => (
  <div className="ios-row mp-stat-row">
    <span>
      {label}
      {hint && <InfoTip label={label}>{hint}</InfoTip>}
    </span>
    <span className={`ios-row-value${tone ? ` t-${tone}` : ''}`}>{value}</span>
  </div>
);

export default MissionPlannerSection;
