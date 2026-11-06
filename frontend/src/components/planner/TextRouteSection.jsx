// ==========================================
// เส้นทางแบบตัวอักษร — ให้รถวิ่งเป็นข้อความที่พิมพ์ไว้
// ==========================================
//
// แผงนี้มีเฉพาะหน้าวางแผนภารกิจปกติ ไม่มีในหน้าโหมดพ่วง
// เพราะขบวนพ่วงเลี้ยวด้วยรัศมี 3.13 ม. ซึ่งใหญ่เกินกว่าจะเขียนตัวอักษรได้คม
//
// ตัวคำนวณอยู่ใน lib/textRoute.js ทั้งหมด แผงนี้ทำแค่รับค่าและแสดงผล
// ผลลัพธ์ใส่กลับเข้าเส้นทางหลักผ่าน setRawWaypoints เหมือนการนำเข้าไฟล์
// จึงไม่กระทบขั้นตอนลดจุด · ส่งขึ้นรถ · หรืออะไรของเดิมเลย
import React, { useCallback, useState } from 'react';

import InfoTip from '../common/InfoTip';

import CollapsibleSection from '../common/CollapsibleSection';
import { buildTextRoute, TEXT_MODES } from '../../lib/textRoute';

const NumField = ({ label, hint, value, onChange, step = 'any', min = 0 }) => (
  <div className="fold-field">
    <span className="ios-label">{label}</span>
    <input
      type="number"
      min={min}
      step={step}
      className="ios-input is-compact"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
    {hint && <p className="ios-hint">{hint}</p>}
  </div>
);

export function TextRouteSection({ plan, board }) {
  const [text, setText] = useState('RMUTL');
  const [mode, setMode] = useState('stroke');
  const [heightM, setHeightM] = useState('0');
  const [angle, setAngle] = useState('');
  const [margin, setMargin] = useState('3');
  const [strokeWidth, setStrokeWidth] = useState('0');
  const [letterGap, setLetterGap] = useState('0');
  const [swath, setSwath] = useState(String(plan.sweepSpacing || 1));
  const [baselineJoin, setBaselineJoin] = useState(true);
  // ตัวอักษรต้องมีมุมคมถึงจะอ่านออก จึงไม่รับค่าปัดมุมจากหน้าหลักมา
  const [corner, setCorner] = useState('0');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  const hasField = plan.savedPolygon.length >= 3;

  const run = useCallback(() => {
    if (!hasField || busy) return;
    setBusy(true);
    // ปล่อยให้หน้าจอวาดปุ่ม "กำลังคำนวณ" ก่อน แล้วค่อยลงมือ
    setTimeout(() => {
      try {
        const res = buildTextRoute({
          text,
          mode,
          polygon: plan.savedPolygon,
          obstacles: plan.obstacles,
          clearanceM: plan.clearanceM,
          heightM: Number(heightM) || 0,
          angleDeg: angle === '' ? null : Number(angle),
          marginM: Number(margin) || 0,
          strokeWidthM: Number(strokeWidth) || 0,
          letterGapM: Number(letterGap) || 0,
          swathM: Math.max(0.2, Number(swath) || 1),
          // ทุกบรรทัดจัดกึ่งกลางเสมอ — ข้อความอยู่กลางแปลงอยู่แล้ว
          // ชิดซ้าย/ชิดขวาเลยไม่ได้ช่วยอะไร มีแต่ทำให้ข้อความเบี้ยวไปข้างเดียว
          align: 'center',
          baselineJoin,
          cornerRadiusM: Math.max(0, Number(corner) || 0),
          pivotAngleDeg: board?.pivotAngleDeg || 60,
          wpRadiusM: plan.effectiveWpRadius,
        });
        setResult(res);
        if (res.waypoints.length >= 2) plan.setRawWaypoints(res.waypoints);
      } catch (e) {
        setResult({ waypoints: [], warnings: [`คำนวณไม่สำเร็จ: ${e.message}`], stats: null });
      } finally {
        setBusy(false);
      }
    }, 30);
  }, [text, mode, heightM, angle, margin, strokeWidth, letterGap, swath, baselineJoin,
    corner, busy, hasField, plan, board]);

  const s = result && result.stats;

  return (
    <CollapsibleSection
      id="textroute"
      title="เส้นทางแบบตัวอักษร"
      summary={s ? `"${text.split('\n')[0].slice(0, 10)}" สูง ${s.heightM.toFixed(0)} ม.` : 'ตัดหญ้าเป็นข้อความบนแปลง'}
      defaultOpen
    >
      <label className="ios-label" htmlFor="textroute-text">
        ข้อความ (ขึ้นบรรทัดใหม่ได้)
      </label>
      <textarea
        id="textroute-text"
        className="ios-input textroute-text"
        rows={2}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <p className="ios-hint">
        รองรับ A-Z 0-9 และเครื่องหมายพื้นฐาน · ตัวพิมพ์เล็กจะกลายเป็นพิมพ์ใหญ่
      </p>

      {/*
        การ์ดเลือกวิธีลงรอย — radio card แบบ iOS
        กรอบสีฟ้าและวงกลมทึบบอกชัดว่ากำลังเลือกแบบไหนอยู่
      */}
      <span className="ios-label" style={{ marginTop: 12 }}>วิธีลงรอย</span>
      <div role="radiogroup" aria-label="วิธีลงรอย" className="radio-cards">
        {TEXT_MODES.map((m) => {
          const on = mode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={on}
              className={`radio-card${on ? ' is-on' : ''}`}
              onClick={() => setMode(m.id)}
            >
              <span className="radio-dot" aria-hidden="true" />
              <span className="radio-card-text">
                <span className="radio-card-title">{m.name}</span>
                <span className="radio-card-sub">{m.blurb}</span>
              </span>
            </button>
          );
        })}
      </div>

      <div className="fold-grid2">
        <NumField
          label="ความสูงตัวอักษร (ม.)"
          hint="0 = ขยายให้พอดีพื้นที่"
          value={heightM}
          onChange={setHeightM}
          step="1"
        />
        <NumField
          label="ระยะกันชนขอบ (ม.)"
          value={margin}
          onChange={setMargin}
          step="0.5"
        />
        <NumField
          label={(
            <>
              รัศมีปัดมุม (ม.)
              {/*
                โหมดถมพื้นหลังปัดมุมให้เองเสมอ
                ----------------------------
                อีกสองโหมดเส้นทางคือตัวหนังสือเอง ปัดแล้วยอดตัวที่ปลายแหลมจะเตี้ยลง
                จึงปัดต่อเมื่อผู้ใช้สั่ง  แต่โหมดถมพื้นหลังตัวหนังสือเกิดจากหญ้าที่
                ไม่ได้ตัด เส้นทางเป็นแค่แนวไถ ปัดได้เต็มที่โดยตัวอักษรไม่เสียรูป
              */}
              {/* คำอธิบายย้ายเข้าปุ่ม ! — ยาวกว่าช่องที่มันอธิบายเสียอีก */}
              <InfoTip label="รัศมีปัดมุมของตัวอักษร">
                {mode === 'negative'
                  ? 'โหมดนี้ปัดมุมให้เองเหมือนตอนกดคำนวณเส้นทาง รถจะได้ไม่หยุดหมุนที่ปลายแถว '
                    + 'ตัวหนังสือไม่เสียรูปเพราะเกิดจากหญ้าที่ไม่ได้ตัด'
                  : 'ใส่รัศมีแล้วรถเลี้ยวนุ่มขึ้น แต่ส่วนโค้งจะกินยอดตัวที่มีปลายแหลม '
                    + '(M A V W N) ทำให้เตี้ยกว่าตัวที่มีมุมฉาก'}
              </InfoTip>
            </>
          )}
          hint={mode === 'negative' ? '0 = คิดให้จากหน้าตัดรถ' : '0 = มุมคม ทุกตัวสูงเท่ากัน'}
          value={corner}
          onChange={setCorner}
          step="0.5"
        />
        <NumField
          label="หน้าตัดรถ (ม.)"
          hint="ความกว้างที่ตัดได้ต่อรอบ"
          value={swath}
          onChange={setSwath}
          step="0.1"
          min={0.2}
        />
        <div className="fold-field is-wide">
          <label className="ios-label" htmlFor="textroute-angle">
            มุมหมุน (องศา)
          </label>
          <input
            id="textroute-angle"
            type="number"
            step="5"
            className="ios-input is-compact"
            placeholder="ตามแนวแปลง"
            value={angle}
            onChange={(e) => setAngle(e.target.value)}
          />
          <p className="ios-hint">
            เว้นว่าง = หันตามด้านที่ยาวที่สุด
          </p>
        </div>
        {mode !== 'stroke' && (
          <NumField
            label="ความหนาเส้นตัวอักษร (ม.)"
            hint="0 = คิดให้จากความสูง (1 ใน 7)"
            value={strokeWidth}
            onChange={setStrokeWidth}
            step="0.5"
          />
        )}
        {/*
          ช่องไฟมีเฉพาะโหมดถมพื้นหลัง
          --------------------------
          อีกสองโหมดมีแถบเชื่อมที่เส้นฐานคอยบอกอยู่แล้วว่าตัวไหนต่อตัวไหน
          แต่โหมดถมพื้นหลังไม่มีอะไรคั่นเลย ถ้าตัวติดกันจะกลายเป็นก้อนเดียว
        */}
        {mode === 'negative' && (
          <NumField
            label="ช่องว่างระหว่างตัวอักษร (ม.)"
            hint="0 = คิดให้จากความหนาเส้น"
            value={letterGap}
            onChange={setLetterGap}
            step="0.5"
          />
        )}
      </div>

      {mode !== 'negative' && (
        <>
          <span className="ios-label" style={{ marginTop: 12 }}>
            รอยต่อระหว่างตัวอักษร
            <InfoTip label="รอยต่อระหว่างตัวอักษร">
              รถยกใบมีดไม่ได้ รอยที่วิ่งข้ามระหว่างตัวอักษรจึงเห็นเสมอ
              {' '}แบบ &quot;เชื่อมที่เส้นฐาน&quot; จะรวบรอยพวกนี้ไปไว้เป็นแถบเดียวใต้ข้อความ
              {' '}แทนที่จะเป็นเส้นทแยงพาดกลางตัวหนังสือ
            </InfoTip>
          </span>
          <div className="seg" role="group" aria-label="รอยต่อระหว่างตัวอักษร">
            <button type="button" className={baselineJoin ? 'is-on' : ''} aria-pressed={baselineJoin} onClick={() => setBaselineJoin(true)}>
              เชื่อมที่เส้นฐาน
            </button>
            <button type="button" className={baselineJoin ? '' : 'is-on'} aria-pressed={!baselineJoin} onClick={() => setBaselineJoin(false)}>
              ไม่เชื่อม
            </button>
          </div>
        </>
      )}

      <button
        type="button"
        className="btn btn-primary btn-block"
        style={{ marginTop: 14 }}
        onClick={run}
        disabled={!hasField || busy}
      >
        {busy ? 'กำลังคำนวณ…' : 'สร้างเส้นทางตัวอักษร'}
      </button>
      {!hasField && (
        <p className="ios-hint">
          ต้องวาดกรอบพื้นที่ก่อน แล้วปุ่มนี้จะกดได้
        </p>
      )}

      {s && (
        <div className="fold-box" style={{ marginTop: 12 }}>
          <div>
            ตัวอักษรสูง <b>{s.heightM.toFixed(1)}</b> ม.
            {s.heightM < s.fitHeightM - 0.5 && ` (พอดีพื้นที่ได้ถึง ${s.fitHeightM.toFixed(1)} ม.)`}
            {' · '}หมุน <b>{s.angleDeg.toFixed(0)}°</b>
          </div>
          <div>
            ระยะวิ่งรวม <b>{s.totalM.toFixed(0)}</b> ม. · จุด <b>{s.pointCount}</b>
          </div>
          {s.mode !== 'negative' && (
            <div>
              รอยวิ่งข้าม {s.travelM.toFixed(0)} ม.
              {s.hiddenTravelM > 1
                && ` — ทับแถบฐานที่ตัดไปแล้ว ${s.hiddenTravelM.toFixed(0)} ม.`}
              {' · '}เห็นจริง <b>{s.shownTravelM.toFixed(0)}</b> ม.
            </div>
          )}
          <div>
            จุดที่รถหยุดหมุน <b>{s.pivotStops}</b>
            {s.mode !== 'stroke' && ` · เส้นหนา ${s.strokeWidthM.toFixed(1)} ม.`}
          </div>
          {(s.outsideCount > 0 || s.obstacleCount > 0) && (
            <div className="t-red">
              {s.outsideCount > 0 && `หลุดกรอบ ${s.outsideCount} จุด `}
              {s.obstacleCount > 0 && `· ทับสิ่งกีดขวาง ${s.obstacleCount} จุด`}
            </div>
          )}
        </div>
      )}

      {result && result.warnings.length > 0 && (
        <ul className="fold-list">
          {result.warnings.map((w, i) => (
            <li key={i}>{w}</li>
          ))}
        </ul>
      )}
    </CollapsibleSection>
  );
}

export default TextRouteSection;
