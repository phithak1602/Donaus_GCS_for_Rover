// ==========================================
// แผงเพิ่มของ "โหมดพ่วงท้าย"
// ==========================================
//
// หน้าโหมดพ่วงใช้หน้าวางแผนภารกิจตัวเดิมทั้งดุ้น (PlannerPage) แล้วเสียบสามแผงนี้เพิ่ม
//   1. ขนาดพ่วงท้าย   — ค่าหลักคือ "ความกว้าง" ที่เหลือพับเก็บไว้
//   2. ตรวจขบวน       — เอาเส้นทางที่ได้ไปเดินขบวนจริงแล้วดูว่าชนอะไรไหม
//   3. จำลองการวิ่ง    — ดูรถลากพ่วงวิ่งบนแผนที่ พร้อมมุมพับสด ๆ

import React, { useState } from 'react';

import InfoTip from '../common/InfoTip';
import {
  AlertTriangle, CheckCircle, ChevronDown, ChevronRight, Pause, Play,
  RotateCcw, ShieldAlert, Truck,
} from 'lucide-react';

import { EDITABLE } from '../../hooks/useTrailerConfig';
import CollapsibleSection from '../common/CollapsibleSection';

const f0 = (n) => (Number.isFinite(n) ? Math.round(n).toString() : '—');
const f1 = (n) => (Number.isFinite(n) ? n.toFixed(1) : '—');
const f2 = (n) => (Number.isFinite(n) ? n.toFixed(2) : '—');

const Row = ({ label, value, color }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4, fontSize: '0.76rem' }}>
    <span style={{ color: 'var(--text-secondary)' }}>{label}</span>
    <span style={{ fontWeight: 600, color: color || 'var(--text-primary)' }}>{value}</span>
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
    <CollapsibleSection
      id="trailer"
      title="พ่วงท้าย"
      icon={<Truck size={15} />}
      accent="var(--accent-yellow)"
      summary={enabled
        ? `กว้าง ${f2(config.trailerW)} ม. · รัศมี ${f2(geo.recommendedRadius)} ม.`
        : 'ปิดอยู่'}
      /* สวิตช์เปิด/ปิดโหมดพ่วงอยู่ในนี้ ซึ่งเป็นตัวหลักของหน้านี้ ต้องเห็นทันที */
      defaultOpen
    >

      <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginBottom: 12, fontSize: '0.8rem' }}>
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        <span>
          เปิดโหมดพ่วงท้าย
          {/* คำอธิบายว่าสวิตช์นี้ทำอะไรย้ายเข้าปุ่ม ! — อ่านรอบเดียวก็รู้ ไม่ต้องกางค้างไว้ทุกวัน */}
          <InfoTip label="เปิดโหมดพ่วงท้าย">
            แสดงขบวนบนแผนที่ + จำลองการวิ่งเพื่อดูว่าพ่วงตามได้ไหม
            <br /><br />ขนาดที่ตั้งตรงนี้ใช้กับการจำลองอย่างเดียว
            ไม่ได้เปลี่ยนวิธีคำนวณเส้นทาง
          </InfoTip>
        </span>
      </label>

      {/* ค่าหลัก: ความกว้างพ่วง */}
      <span className="form-label" style={{ fontSize: '0.72rem' }}>{main.label} (ม.)</span>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}>
        <input
          type="number" step={main.step} min="0.1" className="donaus-input" style={{ flex: 1 }}
          value={config.trailerW} onChange={(e) => num('trailerW')(e.target.value)}
        />
        <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>ม.</span>
      </div>

      <button
        className={`donaus-btn ${spacingMatches ? '' : 'primary'}`}
        style={{ width: '100%', padding: 8, fontSize: '0.75rem', marginBottom: 10 }}
        onClick={() => onUseWidthAsSpacing(width)}
        disabled={spacingMatches || !(width > 0)}
      >
        {spacingMatches
          ? `ระยะห่างเส้นตรงกับพ่วงแล้ว (${f2(width)} ม.)`
          : `ตั้งระยะห่างเส้น = ${f2(width)} ม. ตามความกว้างพ่วง`}
      </button>

      {enabled && (
        <div style={{ background: 'rgba(0,0,0,0.25)', borderRadius: 8, padding: 10, marginBottom: 8 }}>
          <Row label="ยาวรวม หน้ารถ → ท้ายพ่วง" value={`${f2(geo.totalLength)} ม.`} />
          <Row label="พ่วงตามหลังบอร์ด RTK" value={`${f2(geo.trainLength)} ม.`} />
          <Row label="มุมพับสูงสุดก่อนชนตัวรถ" value={`${f1(geo.jackknifeDeg)}°`} />
          <Row label="รัศมีวงเลี้ยวที่ปลอดภัย" value={`${f2(geo.recommendedRadius)} ม.`} />
        </div>
      )}

      <button
        onClick={() => setOpen(!open)}
        style={{
          width: '100%', background: 'none', border: 'none', padding: '4px 0', cursor: 'pointer',
          display: 'flex', alignItems: 'center', gap: 4, color: 'var(--text-secondary)', fontSize: '0.72rem',
        }}
      >
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />} ขนาดอื่น ๆ ของขบวน
      </button>

      {open && (
        <div style={{ marginTop: 8 }}>
          {rest.map((f) => (
            <div key={f.key} style={{ marginBottom: 8 }}>
              <span className="form-label" style={{ fontSize: '0.7rem' }}>
                {f.label} ({f.unit || 'ม.'})
              </span>
              <input
                type="number" step={f.step} className="donaus-input" style={{ width: '100%' }}
                value={config[f.key]} onChange={(e) => num(f.key)(e.target.value)}
              />
              {f.hint && <div style={{ fontSize: '0.62rem', color: 'var(--text-secondary)' }}>{f.hint}</div>}
            </div>
          ))}
          <button className="donaus-btn outline" style={{ width: '100%', padding: 6, fontSize: '0.72rem' }} onClick={reset}>
            คืนค่าที่วัดไว้เดิม
          </button>
        </div>
      )}
    </CollapsibleSection>
  );
}

// ---------------------------------------------------------------------------
// 2. ผลตรวจขบวน
// ---------------------------------------------------------------------------
export function TrailerCheckSection({ check, geo, pointCount }) {
  if (!check || !pointCount) return null;

  const bad = check.obstacleLegs + check.boundaryLegs + check.jackknifeLegs;
  const near = check.maxHitchDeg >= geo.jackknifeDeg * 0.8;

  return (
    <CollapsibleSection
      id="check"
      title={bad ? 'เส้นทางนี้พ่วงมีปัญหา' : near ? 'พ่วงพับเกือบถึงขีด' : 'เส้นทางนี้พ่วงวิ่งได้'}
      icon={bad ? <ShieldAlert size={15} /> : near ? <AlertTriangle size={15} /> : <CheckCircle size={15} />}
      accent={bad ? 'var(--accent-red)' : near ? 'var(--accent-yellow)' : 'var(--accent-green)'}
      summary={`มุมพับสูงสุด ${f1(check.maxHitchDeg)}°`}
      badge={bad > 0 ? `${bad} ช่วง` : null}
      /* มีปัญหาก็กางไว้เลย ไม่งั้นผู้ใช้ไม่เห็นแล้วอัปโหลดไปทั้งอย่างนั้น */
      defaultOpen={bad > 0}
    >

      {bad > 0 && (
        <>
          <Row
            label="พ่วงพับเกินขีดจำกัด" value={`${check.jackknifeLegs} ช่วง`}
            color={check.jackknifeLegs ? 'var(--accent-red)' : undefined}
          />
          <Row
            label="ขบวนชนสิ่งกีดขวาง" value={`${check.obstacleLegs} ช่วง`}
            color={check.obstacleLegs ? 'var(--accent-red)' : undefined}
          />
          <Row
            label="ขบวนออกนอกขอบเขต" value={`${check.boundaryLegs} ช่วง`}
            color={check.boundaryLegs ? 'var(--accent-red)' : undefined}
          />
        </>
      )}

      <Row
        label="มุมพับสูงสุด"
        value={`${f1(check.maxHitchDeg)}° / ชนที่ ${f1(geo.jackknifeDeg)}°`}
        color={check.maxHitchDeg >= geo.jackknifeDeg ? 'var(--accent-red)' : undefined}
      />

      {/*
        คำอธิบายว่าพ่วงพับเพราะอะไรและแก้ยังไง ย้ายเข้าปุ่ม ! — เป็นความรู้ที่อ่านรอบเดียวก็พอ
        เหลือไว้บนหน้าแค่บรรทัดที่บอกว่าจุดที่มีปัญหาอยู่ตรงไหน เพราะต้องใช้ทุกครั้งที่ตรวจ
        ส่วนตัวเลขจำนวนช่วงที่มีปัญหาข้างบนไม่ย้าย — เป็นผลตรวจของเส้นทางเส้นนี้
      */}
      {bad > 0 && (
        <div style={{ fontSize: '0.68rem', color: 'var(--text-secondary)', marginTop: 8, lineHeight: 1.5 }}>
          จุดที่มีปัญหาแสดงเป็นวงแดงบนแผนที่
          <InfoTip label="พ่วงพับแล้วแก้ยังไง">
            จุดที่พ่วงพับคือมุมที่หักชันเกินไป — ส่วนใหญ่คือการกลับหัวแถว
            <br /><br />ลองเพิ่ม <b>ระยะห่างเส้น</b> หรือใช้เครื่องมือ <b>เส้นตรง</b> วาดทางกลับรถเอง
            แล้วกดคำนวณใหม่
          </InfoTip>
        </div>
      )}
    </CollapsibleSection>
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

const TONE = { ok: 'var(--accent-green)', warn: 'var(--accent-yellow)', bad: 'var(--accent-red)' };

/** ตัวเลขสรุปหนึ่งช่อง */
const SimStat = ({ label, value, tone }) => (
  <div style={{ background: 'rgba(0,0,0,0.25)', borderRadius: 8, padding: '6px 8px' }}>
    <div style={{ fontSize: '0.62rem', color: 'var(--text-secondary)' }}>{label}</div>
    <div style={{ fontSize: '0.9rem', fontWeight: 700, color: tone ? TONE[tone] : 'var(--text-primary)' }}>{value}</div>
  </div>
);

export function TrailerSimSection({ sim, jackknifeDeg, trailerW, obstacleClearance }) {
  if (!sim.available) return null;

  const now = Math.abs(sim.frameNow?.hitchDeg || 0);
  const warn = now >= jackknifeDeg * 0.75;
  const bad = now >= jackknifeDeg;

  return (
    <CollapsibleSection
      id="trailersim"
      title="จำลองรถลากพ่วง"
      icon={<Play size={15} />}
      accent="#38adff"
      summary={`${(sim.totalM / 1000).toFixed(2)} กม.`}
      badge={sim.pivotsOverLimit > 0
        ? `พ่วงชนตัวรถ ${sim.pivotsOverLimit} ครั้ง`
        : sim.wheelHitM > 0 ? `ล้อทับก้อน ${f0(sim.wheelHitM)} ม.` : null}
    >
      {/*
        สรุปทั้งเส้นทางก่อน ไม่ต้องกดเล่นจนจบก็รู้
        ตัวเลขมาจากตัวจำลองที่วิ่งตาม "จุดที่ส่งขึ้นรถจริง" ด้วยค่าของบอร์ด
      */}
      <div style={{
        display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginBottom: 10,
      }}>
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
        <div style={{
          display: 'flex', gap: 6, marginBottom: 10, padding: 8, borderRadius: 8,
          background: 'rgba(255,51,51,0.12)', border: '1px solid rgba(255,51,51,0.4)',
          fontSize: '0.7rem', lineHeight: 1.5,
        }}>
          <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: 2, color: 'var(--accent-red)' }} />
          <span>ตัวจำลองวิ่งไม่ถึงจุดสุดท้าย — มีช่วงที่รถวนหาจุดไม่เจอ ตรวจเส้นทางช่วงที่รถหยุดอยู่</span>
        </div>
      )}

      <div style={{ background: 'rgba(0,0,0,0.3)', borderRadius: 8, padding: 10, marginBottom: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 4 }}>
          <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>มุมพับตอนนี้</span>
          <span style={{
            fontSize: '1.3rem', fontWeight: 700,
            color: bad ? 'var(--accent-red)' : warn ? 'var(--accent-yellow)' : 'var(--accent-green)',
          }}>
            {f1(now)}°
          </span>
        </div>
        <div style={{ height: 6, background: 'rgba(255,255,255,0.1)', borderRadius: 3, overflow: 'hidden' }}>
          <div style={{
            height: '100%', width: `${Math.min(100, (now / jackknifeDeg) * 100)}%`,
            background: bad ? 'var(--accent-red)' : warn ? 'var(--accent-yellow)' : 'var(--accent-green)',
            transition: 'width 0.1s linear',
          }} />
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.65rem', color: 'var(--text-secondary)', marginTop: 4 }}>
          <span>สูงสุดที่ผ่านมา {f1(sim.maxHitchSoFar)}°</span>
          <span>ชนที่ {f1(jackknifeDeg)}°</span>
        </div>
      </div>

      {sim.frameNow?.pivoting && (
        <div style={{
          marginBottom: 8, padding: '6px 8px', borderRadius: 8, fontSize: '0.72rem', fontWeight: 700,
          background: bad ? 'rgba(255,51,51,0.15)' : 'rgba(255,196,0,0.15)',
          color: bad ? 'var(--accent-red)' : 'var(--accent-yellow)',
        }}>
          รถกำลังหยุดหมุนอยู่กับที่ — พ่วงไม่ได้หมุนตาม
        </div>
      )}
      <Row label="วิ่งไปแล้ว" value={`${(sim.distanceM / 1000).toFixed(2)} / ${(sim.totalM / 1000).toFixed(2)} กม.`} />
      <Row label="เวลา" value={`${fmtTime(sim.timeS)} / ${fmtTime(sim.totalTimeS)} · หมุนไปแล้ว ${sim.pivotsSoFar} ครั้ง`} />
      <input
        type="range" min="0" max={Math.max(0, sim.total - 1)} value={sim.index}
        onChange={(e) => sim.seek(Number(e.target.value))}
        style={{ width: '100%', margin: '4px 0 10px' }}
      />

      <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
        <button className="donaus-btn primary" style={{ flex: 1, padding: 8 }} onClick={() => sim.setPlaying(!sim.playing)}>
          {sim.playing ? <><Pause size={16} /> หยุด</> : <><Play size={16} /> เล่น</>}
        </button>
        <button className="donaus-btn outline" style={{ flex: 1, padding: 8 }} onClick={sim.reset}>
          <RotateCcw size={16} /> เริ่มใหม่
        </button>
      </div>

      <span className="form-label" style={{ fontSize: '0.7rem' }}>ความเร็วเล่น {sim.speed}×</span>
      <input
        type="range" min="1" max="60" value={sim.speed}
        onChange={(e) => sim.setSpeed(Number(e.target.value))}
        style={{ width: '100%' }}
      />
      {/*
        กล่องนี้ไม่ย้ายเข้าปุ่ม ! — เป็นคำเตือนพร้อมระยะที่ล้อทับจริงกับค่าที่ตั้งไว้ตอนนี้
        ถ้าซ่อนไว้หลังปุ่มก็เท่ากับไม่มี เพราะคนไม่รู้ว่ามีอะไรให้กดดู
      */}
      {sim.wheelHitM > 0 && (
        <div style={{
          display: 'flex', gap: 6, marginTop: 10, padding: 8, borderRadius: 8,
          background: 'rgba(255,51,51,0.12)', border: '1px solid rgba(255,51,51,0.4)',
          fontSize: '0.7rem', lineHeight: 1.5,
        }}>
          <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: 2, color: 'var(--accent-red)' }} />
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
              <div style={{ marginTop: 6, paddingTop: 6, borderTop: '1px solid rgba(255,255,255,0.15)' }}>
                ระยะเผื่อรอบสิ่งกีดขวางตอนนี้ <b>{f2(obstacleClearance)} ม.</b>
                {' '}ซึ่งน้อยกว่าครึ่งความกว้างพ่วง (<b>{f2(trailerW / 2)} ม.</b>)
                {' '}เส้นทางเลี่ยงก้อนพ้นก็จริง แต่มันคุมแค่จุด GPS ไม่ได้คุมตัวพ่วง
                <br />ลองตั้งระยะเผื่อเป็น <b>{f2(trailerW / 2 + 0.75)} ม.</b> ขึ้นไป
                {' '}(เผื่อตอนพ่วงเหวี่ยงเข้าโค้งด้วย) แล้วกดคำนวณใหม่
              </div>
            )}
          </span>
        </div>
      )}

      {/*
        คำอธิบายสีบนแผนที่กับค่าที่ตัวจำลองใช้ ย้ายเข้าปุ่ม ! ทั้งก้อน
        เพราะเป็นคำอธิบายว่าสิ่งที่เห็นคืออะไร จำได้แล้วก็ไม่ต้องอ่านซ้ำ
        ตัวเลขสด ๆ ตอนเล่นจำลอง (มุมพับตอนนี้ · ระยะที่ล้อทับก้อน) ยังอยู่ข้างบนตามเดิม
      */}
      <div style={{ fontSize: '0.65rem', color: 'var(--text-secondary)', marginTop: 10, lineHeight: 1.7 }}>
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
    </CollapsibleSection>
  );
}
