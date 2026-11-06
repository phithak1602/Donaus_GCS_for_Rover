// ==========================================
// ตั้งค่าการกวาดพื้นที่ (ทิศทาง / ระยะห่างเส้น / องศา)
// ==========================================
// หมายเหตุ: ตัวเลือก "ซอยจุด (interpolation)" ของเวอร์ชันเดิมถูกถอดออก
// เพราะเป็นต้นเหตุที่ทำให้เกิด waypoint ถี่ 0.1-1.4 เมตร แล้วรถวิ่งเลื้อย
// ความละเอียดของหมุดที่จะส่งให้รถ ตั้งได้ที่ส่วน "โหมด Mission Planner" แทน
//
// หน้าตา: กลุ่มรายการแบบ iOS (รูปแบบการวิ่ง · ระยะ · ปัดหัวมุม)
// ปุ่ม "ล้าง" กับ "คำนวณเส้นทาง" ไปอยู่ท้ายแผงตลอด (actionsTarget = ช่องท้ายแผง)
// ถ้าไม่ได้ส่งช่องท้ายแผงมา ปุ่มจะอยู่ท้ายส่วนนี้เหมือนเดิม
import React from 'react';
import { createPortal } from 'react-dom';

import InfoTip from '../common/InfoTip';
import { Folder, Trash2, Map as MapIcon } from 'lucide-react';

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
  /** ช่องท้ายแผง (DOM node) — ปุ่มหลักจะถูกวาดไว้ที่นั่นให้เห็นตลอด */
  actionsTarget = null,
}) {
  const actions = (
    <>
      <button type="button" className="btn btn-lg plan-foot-secondary is-red" onClick={onClear}>
        <Trash2 size={18} /> ล้าง
      </button>
      <button type="button" className="btn btn-lg btn-primary plan-foot-primary" onClick={onGenerate}>
        <MapIcon size={18} /> คำนวณเส้นทาง
      </button>
    </>
  );

  return (
    <div className="path-settings">
      {/* ---- รูปแบบการวิ่ง ---- */}
      <span className="ios-caption">รูปแบบการวิ่ง (Lawnmower)</span>
      <div className="ios-group">
        {showSweepOptions && (
          <>
            <div className="ios-row is-tall">
              <span>ทิศทาง</span>
              <div className="seg is-inline" role="group" aria-label="ทิศทางการวิ่ง">
                <button
                  type="button"
                  className={sweepDirection === 'horizontal' ? 'is-on' : ''}
                  aria-pressed={sweepDirection === 'horizontal'}
                  onClick={() => setSweepDirection('horizontal')}
                >
                  แนวนอน
                </button>
                <button
                  type="button"
                  className={sweepDirection === 'vertical' ? 'is-on' : ''}
                  aria-pressed={sweepDirection === 'vertical'}
                  onClick={() => setSweepDirection('vertical')}
                >
                  แนวตั้ง
                </button>
              </div>
            </div>

            <div className="ios-row is-tall">
              <span>จุดเริ่มต้น</span>
              <div className="seg is-inline" role="group" aria-label="จุดเริ่มต้นการวิ่ง">
                {sweepDirection === 'horizontal' ? (
                  <>
                    <button type="button" className={sweepStartH === 'top' ? 'is-on' : ''} aria-pressed={sweepStartH === 'top'} onClick={() => setSweepStartH('top')}>
                      บนลงล่าง
                    </button>
                    <button type="button" className={sweepStartH === 'bottom' ? 'is-on' : ''} aria-pressed={sweepStartH === 'bottom'} onClick={() => setSweepStartH('bottom')}>
                      ล่างขึ้นบน
                    </button>
                  </>
                ) : (
                  <>
                    <button type="button" className={sweepStartV === 'left' ? 'is-on' : ''} aria-pressed={sweepStartV === 'left'} onClick={() => setSweepStartV('left')}>
                      ซ้ายไปขวา
                    </button>
                    <button type="button" className={sweepStartV === 'right' ? 'is-on' : ''} aria-pressed={sweepStartV === 'right'} onClick={() => setSweepStartV('right')}>
                      ขวาไปซ้าย
                    </button>
                  </>
                )}
              </div>
            </div>
          </>
        )}

        <div className="angle-row">
          <div className="angle-row-head">
            <span>เอียงองศาเส้นทาง</span>
            <span className="angle-row-value tnum">{sweepAngle}°</span>
            <div className="stepper" role="group" aria-label="ปรับองศา">
              <button
                type="button"
                aria-label="ลดองศา"
                onClick={() => setSweepAngle(Math.max(0, sweepAngle - 1))}
              >
                −
              </button>
              <span className="stepper-sep" aria-hidden="true" />
              <button
                type="button"
                aria-label="เพิ่มองศา"
                onClick={() => setSweepAngle(Math.min(180, sweepAngle + 1))}
              >
                +
              </button>
            </div>
          </div>
          <input
            type="range"
            className="ios-range"
            aria-label="เอียงองศาเส้นทาง"
            min="0"
            max="180"
            step="1"
            value={sweepAngle}
            onChange={(e) => setSweepAngle(Number(e.target.value))}
          />
        </div>
      </div>

      {/* ---- ระยะ ---- */}
      <span className="ios-caption">ระยะ</span>
      <div className="ios-group">
        <div className="ios-row is-xtall">
          <label className="ios-row-main" htmlFor="path-spacing">
            <span className="ios-row-title">ระยะห่างเส้น</span>
            <span className="ios-row-sub" style={{ display: 'block' }}>ความกว้างหน้าตัดหญ้า</span>
          </label>
          <span className="ios-row-end">
            <input
              id="path-spacing"
              type="number"
              min="0.1"
              step="any"
              className="ios-inline-input"
              value={sweepSpacing}
              onChange={(e) => setSweepSpacing(e.target.value)}
            />
            <span className="ios-unit">ม.</span>
          </span>
        </div>

        {setObstacleClearance && (
          <div className="ios-row is-xtall wrap-row">
            <label className="ios-row-main" htmlFor="path-clearance">
              <span className="ios-row-title">
                ระยะเผื่อรอบสิ่งกีดขวาง
                <InfoTip label="ระยะเผื่อรอบสิ่งกีดขวาง">
                  เส้นทางคุมได้แค่<b>จุด GPS</b> ไม่ได้คุมตัวถังหรือพ่วง
                  {' '}ระยะเผื่อจึงต้องกว้างกว่าครึ่งหนึ่งของส่วนที่กว้างที่สุดในขบวน
                </InfoTip>
              </span>
            </label>
            <span className="ios-row-end">
              <input
                id="path-clearance"
                type="number"
                min="0"
                step="0.1"
                className="ios-inline-input"
                value={obstacleClearance}
                onChange={(e) => setObstacleClearance(e.target.value)}
              />
              <span className="ios-unit">ม.</span>
            </span>
            {/*
              ตัวเลขสถานะกับคำเตือนไม่ย้ายเข้าปุ่ม ! — ต้องเห็นตลอด
              เพราะเป็นค่าที่เปลี่ยนตามขนาดขบวนจริงและบอกว่าค่าที่ตั้งไว้ใช้ไม่ได้
            */}
            {trainHalfWidthM > 0 && (
              <div className="ios-row-sub row-full">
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
      </div>

      {/* ---- ปัดหัวมุม ---- */}
      {setSmoothPivots && (
        <div style={{ display: showCornerFields ? undefined : 'none' }}>
          <span className="ios-caption">ปัดหัวมุม</span>
          <div className="ios-group">
            <div className="ios-row is-xtall">
              <label className="ios-row-main" htmlFor="path-smooth">
                <span className="ios-row-title">
                  ปัดหัวมุมไม่ให้รถหยุดหมุนอยู่กับที่
                  <InfoTip label="ปัดหัวมุม">
                    ที่ปลายแถวมีมุมฉากสองมุมติดกัน บอร์ดจึงสั่ง<b>หยุดหมุนสองครั้ง</b>
                    {' '}หน้างานเห็นเป็นรถกลับทาง 180° อยู่กับที่
                    <br />ตัวเลือกนี้ปัดหัวมุมให้มน <b>แนวแถวกับลำดับการเดินเหมือนเดิมทุกอย่าง</b>
                    {' '}ส่วนโค้งกินเข้าด้านในเท่านั้น ไม่ล้ำออกนอกขอบเขต
                  </InfoTip>
                </span>
              </label>
              <input
                id="path-smooth"
                type="checkbox"
                role="switch"
                className="ios-switch"
                checked={smoothPivots}
                onChange={(e) => setSmoothPivots(e.target.checked)}
              />
            </div>
            {smoothPivots && (
              <>
                {/*
                  สองค่านี้ต้องอยู่คู่กันเสมอ เพราะผลลัพธ์ขึ้นกับทั้งคู่พอ ๆ กัน
                  เดิมโชว์แต่รัศมีเต็ม ส่วนรัศมีต่ำสุดซ่อนอยู่ในโค้ด (หน้าปกติ 0.5
                  หน้าโหมดพ่วงเท่ารัศมีเต็ม) ตั้งสองหน้าให้ได้เส้นทางเดียวกันจึง
                  เป็นไปไม่ได้ และไม่มีอะไรบอกว่าทำไม
                */}
                <div className="ios-row is-tall">
                  <label htmlFor="path-corner-r">รัศมีที่ใช้ปัดมุม</label>
                  <span className="ios-row-end">
                    <input
                      id="path-corner-r"
                      type="number" min="0.3" step="0.1" className="ios-inline-input"
                      value={cornerRadius}
                      onChange={(e) => setCornerRadius(e.target.value)}
                    />
                    <span className="ios-unit">ม.</span>
                  </span>
                </div>
                <div className="ios-row is-tall">
                  <label htmlFor="path-corner-min">
                    รัศมีต่ำสุดที่ยอมปัด
                    <InfoTip label="รัศมีต่ำสุดที่ยอมปัด">
                      หัวมุมที่แคบเกินจะถูกปัดด้วยรัศมีที่เล็กลงเท่าที่ที่ว่างมีให้
                      {' '}แต่ไม่ต่ำกว่าค่านี้ ต่ำกว่านั้นข้ามมุมนั้นไปเลย
                      {trainHalfWidthM > 0
                        ? ' — มีพ่วงอย่าตั้งต่ำกว่ารัศมีที่พ่วงเลี้ยวไหว ไม่งั้นพ่วงพับ'
                        : ' — ตั้งต่ำลงจะปัดได้หลายมุมขึ้น'}
                    </InfoTip>
                  </label>
                  <span className="ios-row-end">
                    <input
                      id="path-corner-min"
                      type="number" min="0.1" step="0.1" className="ios-inline-input"
                      value={cornerMinRadius}
                      onChange={(e) => setCornerMinRadius(e.target.value)}
                    />
                    <span className="ios-unit">ม.</span>
                  </span>
                </div>
              </>
            )}
          </div>
          {smoothPivots && cornerTurns && (
            <div className="corner-result">
              <div className="t-green">
                ปัดให้แล้ว {cornerTurns.rounded} มุม
              </div>
              <div className="t-orange">
                {cornerTurns.skipped > 0 && `เหลือ ${cornerTurns.skipped} มุมที่ปัดไม่ได้ · `}
                <span className="t-label2">มุมที่ชันที่สุดหลังปัด {cornerTurns.maxTurnDeg.toFixed(0)}°</span>
              </div>
              {/*
                ตัวเลขข้างบนนับตอนสร้างเส้นทาง ก่อนผ่านตัวลดจุด
                ส่วนตัวเลขนี้นับบนเส้นทางที่จะส่งขึ้นรถจริง ซึ่งคือตัวที่ต้องเชื่อ
                เคยต่างกันมาก: ตอนสร้างปัดได้ 68 มุม แต่ถ้า WP_RADIUS ของบอร์ด
                กว้าง จุดบนโค้งถูกกวาดทิ้งหมด เหลือหยุดหมุน 68 จุดเท่าเดิม
              */}
              {pivotStops != null && (
                <div className={pivotStops > 0 ? 't-orange' : 't-green'}>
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
                <div className="t-orange" style={{ marginTop: 4 }}>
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
        </div>
      )}

      {/* ปุ่มหลัก — อยู่ท้ายแผงตลอด ถ้ามีช่องท้ายแผง */}
      {actionsTarget ? createPortal(actions, actionsTarget) : (
        <>
          <div className="plan-actions-inline">{actions}</div>
          <button
            type="button"
            className="btn btn-tint btn-block"
            style={{ marginTop: 8 }}
            onClick={onOpenMissionManager}
          >
            <Folder size={16} /> จัดการแปลง (Missions)
          </button>
        </>
      )}
    </div>
  );
}

export default PathSettingsSection;
