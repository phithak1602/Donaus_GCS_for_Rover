// ==========================================
// แผง "สร้างเส้นทางแบบแถวขนาน" ของโหมดพ่วงท้าย
// ==========================================
//
// เครื่องมือทั้งสามใช้ "เส้นตรง" ที่วาดด้วยเครื่องมือเดิมเป็นข้อมูลเข้า
// จึงใช้ไกด์ระหว่างวาด (ระยะ · องศา · ห่างแนวก่อน) ได้ทันทีทุกอัน
//
// ที่ต้องมีเครื่องมือพวกนี้ เพราะการกวาดพื้นที่แบบเดิมสร้างเส้นทางที่กลับตัว
// ด้วยการหมุนตัวรถ ซึ่งรถที่ลากพ่วงทำไม่ได้  ทั้งสามอันนี้จะสร้างโค้งกลับหัวแถว
// เป็นส่วนโค้งความโค้งคงที่ให้เสมอ พ่วงจึงไม่พับ (ทดสอบ 60 แปลงสุ่ม: พับ 0)

import React from 'react';

import InfoTip from '../common/InfoTip';
import { AlertTriangle, CornerUpLeft } from 'lucide-react';
import CollapsibleSection from '../common/CollapsibleSection';

const f0 = (n) => (Number.isFinite(n) ? n.toFixed(0) : '—');
const f1 = (n) => (Number.isFinite(n) ? n.toFixed(1) : '—');
const f2 = (n) => (Number.isFinite(n) ? n.toFixed(2) : '—');

const Hint = ({ children }) => (
  <p className="ios-hint" style={{ marginBottom: 8 }}>
    {children}
  </p>
);

/** ก่อน -> หลัง ของตัวเลขหนึ่งตัว */
const Delta = ({ label, before, after, unit, better = 'less' }) => {
  const has = Number.isFinite(before) && Number.isFinite(after);
  const good = !has ? null : (better === 'less' ? after <= before : after >= before);
  return (
    <div className="rows-delta">
      <span className="t-label2">{label}</span>
      <span style={{ fontWeight: 600 }}>
        {has && (
          <span className="t-label2">{f0(before)}{unit} → </span>
        )}
        <span className={good === null ? '' : (good ? 't-green' : 't-red')}>
          {f0(after)}{unit}
        </span>
      </span>
    </div>
  );
};

export function RowToolsSection({ tools, enabled }) {
  if (!enabled) return null;

  const {
    spacing, setSpacing, count, setCount, side, setSide,
    snapParallel, setSnapParallel,
    avoidObstacles, setAvoidObstacles,
    busy, report, canUndo, lineCount, templateLen, minSpacing, skipPreview,
    parallel, fromPairs, undo,
  } = tools;

  const pairs = Math.floor(lineCount / 2);

  return (
    <CollapsibleSection
      id="rows"
      title="แถวขนานจากเส้นที่วาด"
      summary={lineCount > 0 ? `เส้นที่วาดไว้ ${lineCount} จุด` : 'ยังไม่ได้วาดเส้น'}
      summaryTone={lineCount > 0 ? null : 'orange'}
    >

      {/*
        คำอธิบายว่าแผงนี้กินอะไรเป็นข้อมูลเข้า ย้ายเข้าปุ่ม !
        เหลือไว้บนหน้าแค่สถานะสด ๆ ว่าวาดเส้นไว้แล้วหรือยังและได้กี่จุด
        เพราะเป็นตัวบอกว่ากดปุ่มสร้างได้หรือยัง ซ่อนไม่ได้
      */}
      <p className="fold-note">
        {lineCount === 0 && <>เลือกเครื่องมือ <b>“เส้นตรง”</b> แล้วคลิกบนแผนที่ก่อน</>}
        {lineCount > 0 && <>ตอนนี้มีจุดที่วาดไว้ {lineCount} จุด</>}
        <InfoTip label="แผงนี้ใช้อะไรเป็นข้อมูลเข้า">
          ทั้งสองเครื่องมือใช้ <b>เส้นตรง</b> ที่วาดไว้เป็นข้อมูลเข้า
          แล้วต่อเป็นเส้นทางเดียวพร้อมโค้งกลับหัวแถว
        </InfoTip>
      </p>

      {/* ตัวเลือกร่วมของทั้งสองเครื่องมือ */}
      <div className="fold-inline-row">
        <label htmlFor="rows-avoid" style={{ cursor: 'pointer' }}>
          หลบสิ่งกีดขวาง
          {/*
            คำอธิบายของสวิตช์นี้ยาวกว่าตัวสวิตช์เอง จึงย้ายเข้าปุ่ม !
            ข้อความยังสลับตามสถานะติ๊ก/ไม่ติ๊กเหมือนเดิม
          */}
          <InfoTip label="หลบสิ่งกีดขวาง">
            {avoidObstacles
              ? 'ช่วงที่ติดสิ่งกีดขวางจะเดินอ้อมเป็นวงที่พ่วงตามได้ ช่วงที่ไม่ติดคงไว้เหมือนเดิมทุกจุด '
                + 'ตรงที่อ้อมจำเป็นต้องออกนอกแนวที่วาดเล็กน้อย (เลี่ยงไม่ได้) '
                + 'ระบบจะบอกว่าออกไปไกลสุดกี่เมตร '
                + 'ถ้าวาดกรอบพื้นที่ไว้ ทางอ้อมจะเลือกด้านที่ยังอยู่ในกรอบให้เอง'
              : 'เส้นทางจะลากผ่านสิ่งกีดขวางตามที่วาด — ใช้ตอนอยากเห็นแนวจริง ๆ ก่อนตัดสินใจ '
                + 'แล้วค่อยติ๊กกลับ'}
          </InfoTip>
        </label>
        <input
          id="rows-avoid"
          type="checkbox"
          role="switch"
          className="ios-switch"
          checked={avoidObstacles}
          onChange={(e) => setAvoidObstacles(e.target.checked)}
        />
      </div>

      {/* ------------------------------------------------ 1 */}
      <div className="fold-sub">
        จากเส้นเดียว
        {/*
          วิธีใช้เครื่องมือย้ายเข้าปุ่ม ! ข้างชื่อเครื่องมือ
          เหลือไว้บนหน้าแค่ความยาวแถวต้นแบบ เพราะวัดจากเส้นที่วาดไว้จริงตอนนี้
        */}
        <InfoTip label="แถวขนานจากเส้นเดียว">
          วาดแค่ <b>แถวแรกแถวเดียว</b> (คลิกหัวแถวกับท้ายแถว) แล้วบอกว่าห่างกันเท่าไร กี่แถว
          ไม่ต้องวาดกรอบพื้นที่
        </InfoTip>
      </div>
      {templateLen > 0 && (
        <Hint>แถวต้นแบบยาว {f0(templateLen)} ม.</Hint>
      )}
      <div className="fold-grid2" style={{ marginTop: 0 }}>
        <div className="fold-field">
          <label className="ios-label" htmlFor="rows-spacing">ระยะห่างแถว (ม.)</label>
          <input
            id="rows-spacing"
            type="number" step="0.05" min="0.2" className="ios-input is-compact"
            value={spacing} onChange={(e) => setSpacing(e.target.value)}
          />
        </div>
        <div className="fold-field">
          <label className="ios-label" htmlFor="rows-count">จำนวนแถว</label>
          <input
            id="rows-count"
            type="number" step="1" min="2" inputMode="numeric" className="ios-input is-compact"
            value={count} onChange={(e) => setCount(e.target.value)}
          />
        </div>
      </div>
      <div className="seg" role="group" aria-label="ทิศที่ขยายแถว" style={{ marginTop: 10 }}>
        {[[1, 'ขยายไปทางซ้าย'], [-1, 'ขยายไปทางขวา']].map(([v, label]) => (
          <button
            key={v}
            type="button"
            className={side === v ? 'is-on' : ''}
            aria-pressed={side === v}
            onClick={() => setSide(v)}
          >
            {label}
          </button>
        ))}
      </div>
      {/*
        บรรทัดนี้ไม่ย้ายเข้าปุ่ม ! — บอกว่าค่าที่ตั้งไว้ตอนนี้จะเดินแบบไหน
        พร้อมระยะห่างต่ำสุดที่คำนวณจากขนาดขบวนจริง เป็นสถานะ ไม่ใช่คำอธิบาย
      */}
      <p className="ios-hint">
        {skipPreview <= 1
          ? `แถวห่างพอให้กลับตัวได้เลย (ต้องการอย่างน้อย ${f2(minSpacing)} ม.) จะเดินเรียงทีละแถว`
          : `แถวชิดกว่า ${f2(minSpacing)} ม. จะเดินแบบ "เว้น ${skipPreview} แถว" แล้ววนกลับมาเก็บแถวที่เว้นไว้ `
            + '— เก็บครบเท่าเดิม แค่สลับลำดับ'}
      </p>
      <button
        type="button"
        className="btn btn-soft btn-block"
        style={{ marginTop: 10 }}
        onClick={parallel} disabled={busy || lineCount < 2 || !(Number(spacing) > 0) || !(Number(count) >= 2)}
      >
        {busy ? 'กำลังคำนวณ…' : `สร้าง ${count} แถว ห่างกัน ${f2(Number(spacing))} ม.`}
      </button>

      {/* ------------------------------------------------ 2 */}
      <div className="fold-sub">
        วาดเองทีละแถว (2 คลิกต่อแถว)
        {/*
          วิธีใช้กับที่ว่าเหมาะกับแปลงแบบไหน ย้ายเข้าปุ่ม ! ข้างชื่อเครื่องมือ
          เหลือไว้บนหน้าแค่จำนวนแถวที่จับคู่ได้ตอนนี้ กับจุดที่ยังค้างอยู่ 1 จุด
        */}
        <InfoTip label="วาดแถวเอง 2 คลิกต่อแถว">
          คลิกหัวแถวกับท้ายแถวสลับไปเรื่อย ๆ ทีละแถว ระบบจะจับเป็นคู่แล้วต่อโค้งให้เอง
          <br /><br />เหมาะกับแปลงรูปทรงแปลก ๆ ที่แต่ละแถวยาวไม่เท่ากัน
        </InfoTip>
      </div>
      {pairs > 0 && (
        <Hint>ตอนนี้ได้ {pairs} แถว{lineCount % 2 === 1 && ' (มีจุดค้างอยู่ 1 จุด)'}</Hint>
      )}
      <div className="fold-inline-row">
        <label htmlFor="rows-snap" style={{ cursor: 'pointer' }}>
          บังคับให้ทุกแถวขนานกับแถวแรก
          {/* เหตุผลว่าทำไมต้องมีสวิตช์นี้ ย้ายเข้าปุ่ม ! — เป็นที่มาของตัวเลือก ไม่ใช่สถานะที่ต้องคอยดู */}
          <InfoTip label="บังคับให้ทุกแถวขนานกับแถวแรก">
            คลิกด้วยมือให้ขนานเป๊ะไม่ได้ ถ้าไม่ขนานโค้งกลับหัวแถวจะเพี้ยน
          </InfoTip>
        </label>
        <input
          id="rows-snap"
          type="checkbox"
          role="switch"
          className="ios-switch"
          checked={snapParallel}
          onChange={(e) => setSnapParallel(e.target.checked)}
        />
      </div>
      <button
        type="button"
        className="btn btn-soft btn-block"
        style={{ marginTop: 8 }}
        onClick={fromPairs} disabled={busy || pairs < 2}
      >
        {busy ? 'กำลังคำนวณ…' : `ต่อ ${pairs} แถวเป็นเส้นทาง`}
      </button>

      {/* ------------------------------------------------ ผลลัพธ์ */}
      {report && (
        <div className={`fold-box rows-report${report.after ? '' : ' is-bad'}`} style={{ marginTop: 12 }}>
          <div className={`rows-report-title${report.after ? '' : ' t-red'}`}>
            {report.after
              ? `${report.label}${report.rows ? ` — ${report.rows} แถว` : ''}${report.skip > 1 ? ` · เว้น ${report.skip} แถว` : ''}`
              : `${report.label} — ทำไม่ได้ (เส้นทางเดิมไม่ถูกแก้)`}
          </div>
          {report.after && (
            <>
              <Delta label="ระยะที่พ่วงพับเกินขีด" before={report.before?.jackM} after={report.after.jackM} unit=" ม." />
              <Delta label="ระยะที่ขบวนชนสิ่งกีดขวาง" before={report.before?.hitM} after={report.after.hitM} unit=" ม." />
              <Delta label="มุมพับสูงสุด" before={report.before?.maxHitchDeg} after={report.after.maxHitchDeg} unit="°" />
              <Delta label="ความยาวเส้นทาง" before={report.before?.lenM} after={report.after.lenM} unit=" ม." better="more" />
              <div className="fold-box-sub" style={{ marginTop: 4 }}>
                จุดทั้งหมด {report.after.points} จุด
                {report.skipUsed > 1 && ` · เว้นแถว ${report.skipUsed}`}
                {report.detoured > 0 && ` · อ้อมสิ่งกีดขวาง ${report.detoured} จุด`}
                {report.outwardM > 0.05 && ` · ออกนอกแนวที่วาดไกลสุด ${f1(report.outwardM)} ม.`}
                {report.trimmed > 0 && ` · หดปลายแถว ${report.trimmed} แถว`}
                {report.droppedRows > 0 && ` · ตัดทิ้ง ${report.droppedRows} แถว`}
              </div>
            </>
          )}
          {report.warnings.map((w, i) => (
            <div key={i} className="rows-warn t-orange">
              <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{w}</span>
            </div>
          ))}
          {canUndo && (
            <button
              type="button"
              className="btn btn-tint btn-block" style={{ marginTop: 8 }}
              onClick={undo} disabled={busy}
            >
              <CornerUpLeft size={16} /> ย้อนกลับเส้นทางเดิม
            </button>
          )}
        </div>
      )}
    </CollapsibleSection>
  );
}

export default RowToolsSection;
