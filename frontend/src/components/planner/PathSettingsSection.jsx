// ==========================================
// ตั้งค่าการกวาดพื้นที่ (ทิศทาง / ระยะห่างเส้น / องศา)
// ==========================================
// หมายเหตุ: ตัวเลือก "ซอยจุด (interpolation)" ของเวอร์ชันเดิมถูกถอดออก
// เพราะเป็นต้นเหตุที่ทำให้เกิด waypoint ถี่ 0.1-1.4 เมตร แล้วรถวิ่งเลื้อย
// ความละเอียดของหมุดที่จะส่งให้รถ ตั้งได้ที่ส่วน "โหมด Mission Planner" แทน
import React from 'react';

import InfoTip from '../common/InfoTip';
import { Settings, Trash2, Map as MapIcon } from 'lucide-react';
import CollapsibleSection from '../common/CollapsibleSection';

export function PathSettingsSection({
  showSweepOptions,
  sweepDirection, setSweepDirection,
  sweepStartH, setSweepStartH,
  sweepStartV, setSweepStartV,
  sweepSpacing, setSweepSpacing,
  obstacleClearance, setObstacleClearance, trainHalfWidthM,
  smoothPivots, setSmoothPivots, cornerRadius, setCornerRadius, cornerTurns,
  cornerMinRadius, setCornerMinRadius, pivotStops, showCornerFields = true,
  sweepAngle, setSweepAngle,
  onGenerate,
  onClear,
  onOpenMissionManager,
}) {
  return (
    <CollapsibleSection
      id="path"
      title="ตั้งค่าเส้นทาง"
      icon={<Settings size={15} />}
      summary={`ห่าง ${sweepSpacing} ม. · เอียง ${sweepAngle}° · เผื่อ ${obstacleClearance} ม.`}
      defaultOpen
    >

      {showSweepOptions && (
        <div style={{ marginBottom: '16px' }}>
          <span className="form-label" style={{ fontSize: '0.75rem' }}>
            ทิศทางการวิ่งกวาด (Lawnmower)
          </span>
          <div className="tool-group" style={{ marginBottom: '8px' }}>
            <button
              className={`donaus-btn ${sweepDirection === 'horizontal' ? 'active' : ''}`}
              onClick={() => setSweepDirection('horizontal')}
            >
              แนวนอน
            </button>
            <button
              className={`donaus-btn ${sweepDirection === 'vertical' ? 'active' : ''}`}
              onClick={() => setSweepDirection('vertical')}
            >
              แนวตั้ง
            </button>
          </div>

          <span className="form-label" style={{ fontSize: '0.75rem' }}>
            จุดเริ่มต้นการวิ่ง
          </span>
          <div className="tool-group">
            {sweepDirection === 'horizontal' ? (
              <>
                <button className={`donaus-btn ${sweepStartH === 'top' ? 'active' : ''}`} onClick={() => setSweepStartH('top')}>
                  บนลงล่าง
                </button>
                <button className={`donaus-btn ${sweepStartH === 'bottom' ? 'active' : ''}`} onClick={() => setSweepStartH('bottom')}>
                  ล่างขึ้นบน
                </button>
              </>
            ) : (
              <>
                <button className={`donaus-btn ${sweepStartV === 'left' ? 'active' : ''}`} onClick={() => setSweepStartV('left')}>
                  ซ้ายไปขวา
                </button>
                <button className={`donaus-btn ${sweepStartV === 'right' ? 'active' : ''}`} onClick={() => setSweepStartV('right')}>
                  ขวาไปซ้าย
                </button>
              </>
            )}
          </div>
        </div>
      )}

      <div style={{ marginBottom: '16px' }}>
        <span className="form-label" style={{ fontSize: '0.75rem' }}>
          ระยะห่างเส้น (ม.) — ความกว้างหน้าตัดหญ้า
        </span>
        <input
          type="number"
          min="0.1"
          step="any"
          className="donaus-input"
          value={sweepSpacing}
          onChange={(e) => setSweepSpacing(e.target.value)}
        />
      </div>

      {setSmoothPivots && (
        <div style={{ marginBottom: '16px', display: showCornerFields ? undefined : 'none' }}>
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer', fontSize: '0.78rem' }}>
            <input
              type="checkbox" checked={smoothPivots} style={{ marginTop: 3 }}
              onChange={(e) => setSmoothPivots(e.target.checked)}
            />
            <span>
              ปัดหัวมุมไม่ให้รถหยุดหมุนอยู่กับที่
              <InfoTip label="ปัดหัวมุม">
                ที่ปลายแถวมีมุมฉากสองมุมติดกัน บอร์ดจึงสั่ง<b>หยุดหมุนสองครั้ง</b>
                {' '}หน้างานเห็นเป็นรถกลับทาง 180° อยู่กับที่
                <br />ตัวเลือกนี้ปัดหัวมุมให้มน <b>แนวแถวกับลำดับการเดินเหมือนเดิมทุกอย่าง</b>
                {' '}ส่วนโค้งกินเข้าด้านในเท่านั้น ไม่ล้ำออกนอกขอบเขต
              </InfoTip>
            </span>
          </label>
          {smoothPivots && (
            <>
              {/*
                สองค่านี้ต้องอยู่คู่กันเสมอ เพราะผลลัพธ์ขึ้นกับทั้งคู่พอ ๆ กัน
                เดิมโชว์แต่รัศมีเต็ม ส่วนรัศมีต่ำสุดซ่อนอยู่ในโค้ด (หน้าปกติ 0.5
                หน้าโหมดพ่วงเท่ารัศมีเต็ม) ตั้งสองหน้าให้ได้เส้นทางเดียวกันจึง
                เป็นไปไม่ได้ และไม่มีอะไรบอกว่าทำไม
              */}
              <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                <div style={{ flex: 1 }}>
                  <span className="form-label" style={{ fontSize: '0.68rem' }}>
                    รัศมีที่ใช้ปัดมุม (ม.)
                  </span>
                  <input
                    type="number" min="0.3" step="0.1" className="donaus-input"
                    value={cornerRadius}
                    onChange={(e) => setCornerRadius(e.target.value)}
                  />
                </div>
                <div style={{ flex: 1 }}>
                  <span className="form-label" style={{ fontSize: '0.68rem' }}>
                    รัศมีต่ำสุดที่ยอมปัด (ม.)
                    <InfoTip label="รัศมีต่ำสุดที่ยอมปัด">
                      หัวมุมที่แคบเกินจะถูกปัดด้วยรัศมีที่เล็กลงเท่าที่ที่ว่างมีให้
                      {' '}แต่ไม่ต่ำกว่าค่านี้ ต่ำกว่านั้นข้ามมุมนั้นไปเลย
                      {trainHalfWidthM > 0
                        ? ' — มีพ่วงอย่าตั้งต่ำกว่ารัศมีที่พ่วงเลี้ยวไหว ไม่งั้นพ่วงพับ'
                        : ' — ตั้งต่ำลงจะปัดได้หลายมุมขึ้น'}
                    </InfoTip>
                  </span>
                  <input
                    type="number" min="0.1" step="0.1" className="donaus-input"
                    value={cornerMinRadius}
                    onChange={(e) => setCornerMinRadius(e.target.value)}
                  />
                </div>
              </div>
              {cornerTurns && (
                <div style={{ fontSize: '0.66rem', marginTop: 6, lineHeight: 1.6 }}>
                  <span style={{ color: 'var(--accent-green)' }}>
                    ปัดให้แล้ว {cornerTurns.rounded} มุม
                  </span>
                  {cornerTurns.skipped > 0 && (
                    <span style={{ color: 'var(--accent-yellow)' }}>
                      {' · '}เหลือ {cornerTurns.skipped} มุมที่ปัดไม่ได้
                    </span>
                  )}
                  <div style={{ color: 'var(--text-secondary)' }}>
                    มุมที่ชันที่สุดหลังปัด {cornerTurns.maxTurnDeg.toFixed(0)}°
                  </div>
                  {/*
                    ตัวเลขข้างบนนับตอนสร้างเส้นทาง ก่อนผ่านตัวลดจุด
                    ส่วนตัวเลขนี้นับบนเส้นทางที่จะส่งขึ้นรถจริง ซึ่งคือตัวที่ต้องเชื่อ
                    เคยต่างกันมาก: ตอนสร้างปัดได้ 68 มุม แต่ถ้า WP_RADIUS ของบอร์ด
                    กว้าง จุดบนโค้งถูกกวาดทิ้งหมด เหลือหยุดหมุน 68 จุดเท่าเดิม
                  */}
                  {pivotStops != null && (
                    <div style={{ color: pivotStops > 0 ? 'var(--accent-yellow)' : 'var(--accent-green)' }}>
                      {pivotStops > 0
                        ? `บนเส้นทางที่จะส่งขึ้นรถจริง ยังเหลือจุดหยุดหมุน ${pivotStops} จุด`
                        : 'บนเส้นทางที่จะส่งขึ้นรถจริง ไม่เหลือจุดหยุดหมุนเลย'}
                    </div>
                  )}
                  {/*
                    ปัดไม่ได้เพราะที่ตรงหัวมุมแคบกว่ารัศมีที่ตั้งไว้
                    ทางออกต่างกันคนละหน้า จึงต้องแนะนำคนละอย่าง

                      รถเปล่า  ลดรัศมีลงได้ เพราะเลี้ยวแคบ ๆ ไหว
                      มีพ่วง   ลดไม่ได้ (พ่วงจะพับ) ต้องวางเส้นทางใหม่
                               โดยกันที่ไว้ตีวงตั้งแต่แรก
                  */}
                  {cornerTurns.rounded === 0 && cornerTurns.skipped > 0 && (
                    <div style={{ color: 'var(--accent-yellow)', marginTop: 4, lineHeight: 1.6 }}>
                      ที่หัวแถวแคบกว่ารัศมี {Number(cornerRadius).toFixed(2)} ม. ที่ตั้งไว้
                      {' '}จึงปัดไม่ได้สักมุม —{' '}
                      {trainHalfWidthM > 0 ? (
                        <>
                          ลดรัศมีลงไม่ได้เพราะพ่วงจะพับ
                          {' '}ให้ใช้แผง <b>ลดจุดหยุดหมุน</b> ซึ่งวางเส้นทางใหม่โดย
                          กันที่ไว้ตีวงตั้งแต่แรก
                        </>
                      ) : (
                        <>
                          ลอง<b>ลดรัศมีที่ใช้ปัดมุม</b>ลง
                          {' '}หรือ<b>เพิ่มระยะห่างเส้น</b>ให้มากกว่าสองเท่าของรัศมี
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {setObstacleClearance && (
        <div style={{ marginBottom: '16px' }}>
          <span className="form-label" style={{ fontSize: '0.75rem' }}>
            ระยะเผื่อรอบสิ่งกีดขวาง (ม.)
            <InfoTip label="ระยะเผื่อรอบสิ่งกีดขวาง">
              เส้นทางคุมได้แค่<b>จุด GPS</b> ไม่ได้คุมตัวถังหรือพ่วง
              {' '}ระยะเผื่อจึงต้องกว้างกว่าครึ่งหนึ่งของส่วนที่กว้างที่สุดในขบวน
            </InfoTip>
          </span>
          <input
            type="number"
            min="0"
            step="0.1"
            className="donaus-input"
            value={obstacleClearance}
            onChange={(e) => setObstacleClearance(e.target.value)}
          />
          {/*
            ตัวเลขสถานะกับคำเตือนไม่ย้ายเข้าปุ่ม ! — ต้องเห็นตลอด
            เพราะเป็นค่าที่เปลี่ยนตามขนาดขบวนจริงและบอกว่าค่าที่ตั้งไว้ใช้ไม่ได้
          */}
          {trainHalfWidthM > 0 && (
            <div style={{ fontSize: '0.66rem', color: 'var(--text-secondary)', lineHeight: 1.6, marginTop: 6 }}>
              ครึ่งความกว้างขบวนตอนนี้ <b>{trainHalfWidthM.toFixed(2)} ม.</b>
              {Number(obstacleClearance) < trainHalfWidthM && (
                <span style={{ color: 'var(--accent-yellow)' }}>
                  {' '}— ค่าที่ตั้งไว้น้อยกว่านั้น ล้อจะทับก้อน
                </span>
              )}
            </div>
          )}
        </div>
      )}

      <div style={{ background: 'rgba(255,255,255,0.02)', padding: '10px', borderRadius: '8px', marginBottom: '16px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
          <span className="form-label" style={{ fontSize: '0.75rem', margin: 0 }}>
            เอียงองศาเส้นทาง
          </span>
          <span style={{ color: 'var(--accent-yellow)', fontSize: '0.85rem', fontWeight: 'bold' }}>{sweepAngle}°</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <button
            className="donaus-btn"
            style={{ padding: '2px 8px', minWidth: '28px', fontSize: '1rem' }}
            onClick={() => setSweepAngle(Math.max(0, sweepAngle - 1))}
          >
            -
          </button>
          <input
            type="range"
            min="0"
            max="180"
            step="1"
            value={sweepAngle}
            onChange={(e) => setSweepAngle(Number(e.target.value))}
            style={{ width: '100%', cursor: 'pointer' }}
          />
          <button
            className="donaus-btn"
            style={{ padding: '2px 8px', minWidth: '28px', fontSize: '1rem' }}
            onClick={() => setSweepAngle(Math.min(180, sweepAngle + 1))}
          >
            +
          </button>
        </div>
      </div>

      <div style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
        <button className="donaus-btn" style={{ flex: 1, padding: '10px 8px' }} onClick={onClear}>
          <Trash2 size={18} /> ล้าง
        </button>
        <button className="donaus-btn primary" style={{ flex: 2, padding: '10px 8px' }} onClick={onGenerate}>
          <MapIcon size={18} /> คำนวณเส้นทาง
        </button>
      </div>

      <button
        className="donaus-btn"
        style={{ width: '100%', padding: '10px 8px', background: 'rgba(255,255,255,0.1)' }}
        onClick={onOpenMissionManager}
      >
        💾 จัดการแปลง (Missions)
      </button>
    </CollapsibleSection>
  );
}

export default PathSettingsSection;
