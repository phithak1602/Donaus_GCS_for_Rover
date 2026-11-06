// ==========================================
// แผงเพิ่มของ "โหมดพ่วงท้าย" (แท็บ "พ่วงท้าย")
// ==========================================
//
// หน้าโหมดพ่วงใช้หน้าวางแผนภารกิจตัวเดิมทั้งดุ้น (PlannerPage) แล้วเสียบสามแผงนี้เพิ่ม
//   1. ขนาดพ่วงท้าย   — ค่าหลักคือ "ความกว้าง" ที่เหลือพับเก็บไว้
//   2. ตรวจขบวน       — เอาเส้นทางที่ได้ไปเดินขบวนจริงแล้วดูว่าชนอะไรไหม
//   3. จำลองการวิ่ง    — ดูรถลากพ่วงวิ่งบนแผนที่ พร้อมมุมพับสด ๆ
//
// หน้าตาตามดีไซน์ iOS: กลุ่มรายการ · กล่องเตือนสีแดง · การ์ดจำลอง

import React, { useState } from 'react';

import InfoTip from '../common/InfoTip';
import {
  AlertTriangle, ChevronRight, Pause, Play, RotateCcw,
} from 'lucide-react';

import { EDITABLE } from '../../hooks/useTrailerConfig';

const f0 = (n) => (Number.isFinite(n) ? Math.round(n).toString() : '—');
const f1 = (n) => (Number.isFinite(n) ? n.toFixed(1) : '—');
const f2 = (n) => (Number.isFinite(n) ? n.toFixed(2) : '—');

/** แถวตัวเลขอ่านอย่างเดียว */
const Row = ({ label, value, tone }) => (
  <div className="ios-row tow-row">
    <span>{label}</span>
    <span className={`ios-row-value${tone ? ` t-${tone}` : ''}`}>{value}</span>
  </div>
);

/** ตัวอย่างเส้นสำหรับคำอธิบายสีบนแผนที่ */
const Dash = ({ color, solid }) => (
  <span style={{
    display: 'inline-block', width: 18, height: 0, verticalAlign: 'middle',
    marginRight: 6, borderTop: `2px ${solid ? 'solid' : 'dashed'} ${color}`,
  }} />
);

/** ตัวอย่างจุดสำหรับคำอธิบายสีบนแผนที่ */
const Dot = ({ color }) => (
  <span style={{
    display: 'inline-block', width: 8, height: 8, borderRadius: '50%',
    background: color, verticalAlign: 'middle', margin: '0 11px 1px 5px',
  }} />
);

// ---------------------------------------------------------------------------
// 1. ขนาดพ่วงท้าย
// ---------------------------------------------------------------------------
export function TrailerSizeSection({ trailer, sweepSpacing, onUseWidthAsSpacing }) {
  const {
    config, setConfig, reset, geo, enabled, setEnabled,
  } = trailer;
  const [open, setOpen] = useState(false);
  const main = EDITABLE[0];
  const rest = EDITABLE.slice(1);

  const width = Number(config.trailerW) || 0;
  const spacingMatches = Math.abs(Number(sweepSpacing) - width) < 0.005;

  const num = (k) => (v) => setConfig({ [k]: Number(v) });

  return (
    <section className="tow-size" aria-label="พ่วงท้าย">
      <div className="ios-group">
        {/* สวิตช์เปิด/ปิดโหมดพ่วงเป็นตัวหลักของหน้านี้ ต้องเห็นทันที */}
        <div className="ios-row is-tall">
          <label className="ios-row-main" htmlFor="tow-enabled">
            เปิดโหมดพ่วงท้าย
            {/* คำอธิบายว่าสวิตช์นี้ทำอะไรย้ายเข้าปุ่ม ! — อ่านรอบเดียวก็รู้ ไม่ต้องกางค้างไว้ทุกวัน */}
            <InfoTip label="เปิดโหมดพ่วงท้าย">
              แสดงขบวนบนแผนที่ + จำลองการวิ่งเพื่อดูว่าพ่วงตามได้ไหม
              <br /><br />ขนาดที่ตั้งตรงนี้ใช้กับการจำลองอย่างเดียว
              ไม่ได้เปลี่ยนวิธีคำนวณเส้นทาง
            </InfoTip>
          </label>
          <input
            id="tow-enabled"
            type="checkbox"
            role="switch"
            className="ios-switch"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
          />
        </div>

        {/* ค่าหลัก: ความกว้างพ่วง */}
        <div className="ios-row is-tall">
          <label htmlFor="tow-width">{main.label}</label>
          <span className="ios-row-end">
            <input
              id="tow-width"
              type="number" step={main.step} min="0.1" className="ios-inline-input"
              value={config.trailerW} onChange={(e) => num('trailerW')(e.target.value)}
            />
            <span className="ios-unit">ม.</span>
          </span>
        </div>

        <button
          type="button"
          className="ios-row-btn"
          onClick={() => onUseWidthAsSpacing(width)}
          disabled={spacingMatches || !(width > 0)}
        >
          {spacingMatches
            ? `ระยะห่างเส้นตรงกับพ่วงแล้ว (${f2(width)} ม.)`
            : `ตั้งระยะห่างเส้น = ${f2(width)} ม. ตามความกว้างพ่วง`}
        </button>
      </div>

      <span className="ios-caption">ขนาดขบวน</span>
      <div className="ios-group">
        {enabled && (
          <>
            <Row label="ยาวรวม หน้ารถ → ท้ายพ่วง" value={`${f2(geo.totalLength)} ม.`} />
            <Row label="พ่วงตามหลังบอร์ด RTK" value={`${f2(geo.trainLength)} ม.`} />
            <Row label="มุมพับสูงสุดก่อนชนตัวรถ" value={`${f1(geo.jackknifeDeg)}°`} />
            <Row label="รัศมีวงเลี้ยวที่ปลอดภัย" value={`${f2(geo.recommendedRadius)} ม.`} />
          </>
        )}

        <button
          type="button"
          className="ios-row-btn tow-more"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
        >
          <span style={{ flex: 1 }}>ขนาดอื่น ๆ ของขบวน</span>
          <ChevronRight size={16} className={`tow-more-chevron${open ? ' is-open' : ''}`} />
        </button>

        {open && (
          <div className="tow-more-body">
            {rest.map((f) => (
              <div key={f.key} className="tow-field">
                <label className="ios-label" htmlFor={`tow-${f.key}`}>
                  {f.label} ({f.unit || 'ม.'})
                </label>
                <input
                  id={`tow-${f.key}`}
                  type="number" step={f.step} className="ios-input is-compact"
                  value={config[f.key]} onChange={(e) => num(f.key)(e.target.value)}
                />
                {f.hint && <p className="ios-hint">{f.hint}</p>}
              </div>
            ))}
            <button type="button" className="btn btn-tint btn-block" onClick={reset}>
              คืนค่าที่วัดไว้เดิม
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// 2. ผลตรวจขบวน
// ---------------------------------------------------------------------------
export function TrailerCheckSection({ check, geo, pointCount }) {
  if (!check || !pointCount) return null;

  const bad = check.obstacleLegs + check.boundaryLegs + check.jackknifeLegs;
  const near = check.maxHitchDeg >= geo.jackknifeDeg * 0.8;
  const tone = bad ? 'red' : near ? 'orange' : 'green';

  return (
    <section className={`callout is-${tone} tow-check`} aria-label="ผลตรวจขบวน" role={bad ? 'alert' : undefined}>
      <div className="callout-row tow-check-head">
        <span className="callout-title">
          {bad ? 'เส้นทางนี้พ่วงมีปัญหา' : near ? 'พ่วงพับเกือบถึงขีด' : 'เส้นทางนี้พ่วงวิ่งได้'}
        </span>
        {bad > 0 && <span className="badge">{bad} ช่วง</span>}
      </div>

      {bad > 0 && (
        <>
          <div className="tow-check-row">
            <span>พ่วงพับเกินขีดจำกัด</span>
            <b className={check.jackknifeLegs ? 't-red' : ''}>{check.jackknifeLegs} ช่วง</b>
          </div>
          <div className="tow-check-row">
            <span>ขบวนชนสิ่งกีดขวาง</span>
            <b className={check.obstacleLegs ? 't-red' : ''}>{check.obstacleLegs} ช่วง</b>
          </div>
          <div className="tow-check-row">
            <span>ขบวนออกนอกขอบเขต</span>
            <b className={check.boundaryLegs ? 't-red' : ''}>{check.boundaryLegs} ช่วง</b>
          </div>
        </>
      )}

      <div className="tow-check-row">
        <span>มุมพับสูงสุด</span>
        <b className={check.maxHitchDeg >= geo.jackknifeDeg ? 't-red' : ''}>
          {f1(check.maxHitchDeg)}° / ชนที่ {f1(geo.jackknifeDeg)}°
        </b>
      </div>

      {/*
        คำอธิบายว่าพ่วงพับเพราะอะไรและแก้ยังไง ย้ายเข้าปุ่ม ! — เป็นความรู้ที่อ่านรอบเดียวก็พอ
        เหลือไว้บนหน้าแค่บรรทัดที่บอกว่าจุดที่มีปัญหาอยู่ตรงไหน เพราะต้องใช้ทุกครั้งที่ตรวจ
        ส่วนตัวเลขจำนวนช่วงที่มีปัญหาข้างบนไม่ย้าย — เป็นผลตรวจของเส้นทางเส้นนี้
      */}
      {bad > 0 && (
        <p className="tow-check-note">
          จุดที่มีปัญหาแสดงเป็นวงแดงบนแผนที่
          <InfoTip label="พ่วงพับแล้วแก้ยังไง">
            จุดที่พ่วงพับคือมุมที่หักชันเกินไป — ส่วนใหญ่คือการกลับหัวแถว
            <br /><br />ลองเพิ่ม <b>ระยะห่างเส้น</b> หรือใช้เครื่องมือ <b>เส้นตรง</b> วาดทางกลับรถเอง
            แล้วกดคำนวณใหม่
          </InfoTip>
        </p>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// 3. จำลองการวิ่ง
// ---------------------------------------------------------------------------
/** เวลาแบบ ชม.:นาที หรือ นาที:วินาที */
const fmtTime = (s) => {
  const v = Math.max(0, Math.round(Number(s) || 0));
  const h = Math.floor(v / 3600);
  const m = Math.floor((v % 3600) / 60);
  const sec = v % 60;
  return h > 0 ? `${h} ชม. ${m} นาที` : `${m}:${String(sec).padStart(2, '0')} นาที`;
};

const TONE = { ok: 'green', warn: 'orange', bad: 'red' };

/** ตัวเลขสรุปหนึ่งช่อง */
const SimStat = ({ label, value, tone }) => (
  <div className="tow-sim-stat">
    <div className="tow-sim-stat-label">{label}</div>
    <div className={`tow-sim-stat-value${tone ? ` t-${TONE[tone]}` : ''}`}>{value}</div>
  </div>
);

export function TrailerSimSection({ sim, jackknifeDeg, trailerW, obstacleClearance }) {
  if (!sim.available) return null;

  const now = Math.abs(sim.frameNow?.hitchDeg || 0);
  const warn = now >= jackknifeDeg * 0.75;
  const bad = now >= jackknifeDeg;
  const nowTone = bad ? 'red' : warn ? 'orange' : 'green';

  return (
    <section className="tow-sim" aria-label="จำลองรถลากพ่วง">
      <div className="ios-caption-row">
        <span className="ios-caption">จำลองรถลากพ่วง</span>
        {sim.pivotsOverLimit > 0 ? (
          <span className="tow-sim-badge t-red">พ่วงชนตัวรถ {sim.pivotsOverLimit} ครั้ง</span>
        ) : sim.wheelHitM > 0 ? (
          <span className="tow-sim-badge t-red">ล้อทับก้อน {f0(sim.wheelHitM)} ม.</span>
        ) : (
          <span className="tow-sim-badge t-label2">{(sim.totalM / 1000).toFixed(2)} กม.</span>
        )}
      </div>

      <div className="tow-sim-card">
        {/*
          สรุปทั้งเส้นทางก่อน ไม่ต้องกดเล่นจนจบก็รู้
          ตัวเลขมาจากตัวจำลองที่วิ่งตาม "จุดที่ส่งขึ้นรถจริง" ด้วยค่าของบอร์ด
        */}
        <div className="tow-sim-stats">
          <SimStat
            label="หยุดหมุนอยู่กับที่"
            value={`${sim.pivots.length} ครั้ง`}
            tone={sim.pivotsOverLimit > 0 ? 'bad' : sim.pivots.length > 0 ? 'warn' : 'ok'}
          />
          <SimStat
            label="หมุนแล้วพ่วงชนตัวรถ"
            value={`${sim.pivotsOverLimit} ครั้ง`}
            tone={sim.pivotsOverLimit > 0 ? 'bad' : 'ok'}
          />
          <SimStat
            label="มุมพับสูงสุดทั้งเส้นทาง"
            value={`${f0(sim.maxHitchDeg)}°`}
            tone={sim.maxHitchDeg >= jackknifeDeg ? 'bad' : sim.maxHitchDeg >= jackknifeDeg * 0.75 ? 'warn' : 'ok'}
          />
          <SimStat label="เวลาวิ่งจริง" value={fmtTime(sim.totalTimeS)} />
        </div>

        {sim.stuck && (
          <div className="callout is-red tow-sim-alert">
            <AlertTriangle size={14} className="t-red" />
            <span>ตัวจำลองวิ่งไม่ถึงจุดสุดท้าย — มีช่วงที่รถวนหาจุดไม่เจอ ตรวจเส้นทางช่วงที่รถหยุดอยู่</span>
          </div>
        )}

        <div className="tow-sim-now">
          <span>มุมพับตอนนี้</span>
          <span className={`tow-sim-now-value t-${nowTone}`}>{f1(now)}°</span>
        </div>
        <div className="progress">
          <span
            style={{
              width: `${Math.min(100, (now / jackknifeDeg) * 100)}%`,
              background: `var(--${nowTone})`,
              transition: 'width 0.1s linear',
            }}
          />
        </div>
        <div className="tow-sim-scale">
          <span>สูงสุดที่ผ่านมา {f1(sim.maxHitchSoFar)}°</span>
          <span>ชนที่ {f1(jackknifeDeg)}°</span>
        </div>

        {sim.frameNow?.pivoting && (
          <div className={`callout ${bad ? 'is-red' : 'is-orange'} tow-sim-pivot`}>
            รถกำลังหยุดหมุนอยู่กับที่ — พ่วงไม่ได้หมุนตาม
          </div>
        )}

        <div className="tow-sim-line">
          <span>วิ่งไปแล้ว</span>
          <span>{(sim.distanceM / 1000).toFixed(2)} / {(sim.totalM / 1000).toFixed(2)} กม.</span>
        </div>
        <div className="tow-sim-line">
          <span>เวลา</span>
          <span>{fmtTime(sim.timeS)} / {fmtTime(sim.totalTimeS)} · หมุนไปแล้ว {sim.pivotsSoFar} ครั้ง</span>
        </div>
        <input
          type="range" className="ios-range tow-sim-seek" min="0" max={Math.max(0, sim.total - 1)} value={sim.index}
          aria-label="ตำแหน่งการจำลอง"
          onChange={(e) => sim.seek(Number(e.target.value))}
        />

        <div className="fold-btn-row">
          <button type="button" className="btn btn-primary" onClick={() => sim.setPlaying(!sim.playing)}>
            {sim.playing ? <><Pause size={16} /> หยุด</> : <><Play size={16} /> เล่น</>}
          </button>
          <button type="button" className="btn" onClick={sim.reset}>
            <RotateCcw size={16} /> เริ่มใหม่
          </button>
        </div>

        <div className="tow-sim-speed">
          <label htmlFor="tow-sim-speed">ความเร็วเล่น {sim.speed}×</label>
          <input
            id="tow-sim-speed"
            type="range" className="ios-range" min="1" max="60" value={sim.speed}
            onChange={(e) => sim.setSpeed(Number(e.target.value))}
          />
        </div>

        {/*
          กล่องนี้ไม่ย้ายเข้าปุ่ม ! — เป็นคำเตือนพร้อมระยะที่ล้อทับจริงกับค่าที่ตั้งไว้ตอนนี้
          ถ้าซ่อนไว้หลังปุ่มก็เท่ากับไม่มี เพราะคนไม่รู้ว่ามีอะไรให้กดดู
        */}
        {sim.wheelHitM > 0 && (
          <div className="callout is-red tow-sim-alert">
            <AlertTriangle size={14} className="t-red" />
            <span>
              ล้อพ่วงทับสิ่งกีดขวาง <b>{f1(sim.wheelHitM)} ม.</b> ตลอดเส้นทาง
              {sim.wheelHitSoFarM > 0 && <> (ผ่านมาแล้ว {f1(sim.wheelHitSoFarM)} ม.)</>}
              <br />เล่นจนถึงจุดแดงบนแผนที่เพื่อดูว่าเป็นตรงไหน
              {/*
                สาเหตุที่พบบ่อยที่สุด: ระยะเผื่อรอบสิ่งกีดขวางเล็กกว่าครึ่งความกว้างพ่วง
                เส้นทางเลี่ยงก้อนพ้นก็จริง แต่เส้นทางคุมแค่ "จุด GPS" ไม่ได้คุมตัวพ่วง
                วัดกับก้อนกลมรัศมี 10 ม.: เผื่อ 0.3 ม. -> ล้อทับ 487 ม. · เผื่อ 1.5 ม. -> 0 ม.
              */}
              {trailerW > 0 && obstacleClearance < trailerW / 2 && (
                <span className="tow-sim-alert-extra">
                  ระยะเผื่อรอบสิ่งกีดขวางตอนนี้ <b>{f2(obstacleClearance)} ม.</b>
                  {' '}ซึ่งน้อยกว่าครึ่งความกว้างพ่วง (<b>{f2(trailerW / 2)} ม.</b>)
                  {' '}เส้นทางเลี่ยงก้อนพ้นก็จริง แต่มันคุมแค่จุด GPS ไม่ได้คุมตัวพ่วง
                  <br />ลองตั้งระยะเผื่อเป็น <b>{f2(trailerW / 2 + 0.75)} ม.</b> ขึ้นไป
                  {' '}(เผื่อตอนพ่วงเหวี่ยงเข้าโค้งด้วย) แล้วกดคำนวณใหม่
                </span>
              )}
            </span>
          </div>
        )}

        {/*
          คำอธิบายสีบนแผนที่กับค่าที่ตัวจำลองใช้ ย้ายเข้าปุ่ม ! ทั้งก้อน
          เพราะเป็นคำอธิบายว่าสิ่งที่เห็นคืออะไร จำได้แล้วก็ไม่ต้องอ่านซ้ำ
          ตัวเลขสด ๆ ตอนเล่นจำลอง (มุมพับตอนนี้ · ระยะที่ล้อทับก้อน) ยังอยู่ข้างบนตามเดิม
        */}
        <div className="tow-sim-legend">
          สีบนแผนที่
          <InfoTip label="สีบนแผนที่กับค่าที่ตัวจำลองใช้">
            <div><Dash color="#ff8a00" solid /> แนวกลางเพลาพ่วง</div>
            <div><Dash color="#7cf5ff" /> ร่องรอยล้อพ่วงซ้าย-ขวา — ระยะห่างสองเส้นคือที่ที่พ่วงกินจริง</div>
            <div><Dot color="#ff3333" /> จุดที่ล้อทับสิ่งกีดขวาง</div>
            <div><Dot color="#ffc400" /> วงเหลือง = รถหยุดหมุนอยู่กับที่ · วงแดง = หมุนแล้วพ่วงพับชนตัวรถ</div>
            <div style={{ marginTop: 4 }}>
              รถวิ่งตามจุดที่ส่งขึ้นบอร์ดจริง ด้วยค่าจากบอร์ด: ถึงจุดที่ระยะ {sim.nav.wpRadius} ม. ·
              {' '}หักเกิน {sim.nav.pivotAngleDeg}° หยุดหมุน {sim.nav.pivotRateDeg}°/วิ ·
              {' '}ความเร็ว {sim.nav.speed} ม./วิ
            </div>
            <div style={{ marginTop: 4 }}>
              ลากแถบเลื่อนไปที่หัวแถวจะเห็นว่าล้อด้านในตัดเข้าโค้งลึกแค่ไหน
            </div>
          </InfoTip>
        </div>
      </div>
    </section>
  );
}
