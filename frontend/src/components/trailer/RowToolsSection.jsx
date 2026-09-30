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
import { AlertTriangle, CornerUpLeft, Rows3, ShieldCheck, Sparkles, Wand2 } from 'lucide-react';
import CollapsibleSection from '../common/CollapsibleSection';

const f0 = (n) => (Number.isFinite(n) ? n.toFixed(0) : '—');
const f1 = (n) => (Number.isFinite(n) ? n.toFixed(1) : '—');
const f2 = (n) => (Number.isFinite(n) ? n.toFixed(2) : '—');

const Hint = ({ children }) => (
  <div style={{ fontSize: '0.66rem', color: 'var(--text-secondary)', lineHeight: 1.5, marginBottom: 8 }}>
    {children}
  </div>
);

const Tool = ({ children }) => (
  <div style={{
    background: 'rgba(0,0,0,0.22)', borderRadius: 8, padding: 10, marginBottom: 8,
  }}>
    {children}
  </div>
);

/** ก่อน -> หลัง ของตัวเลขหนึ่งตัว */
const Delta = ({ label, before, after, unit, better = 'less' }) => {
  const has = Number.isFinite(before) && Number.isFinite(after);
  const good = !has ? null : (better === 'less' ? after <= before : after >= before);
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', marginBottom: 3 }}>
      <span style={{ color: 'var(--text-secondary)' }}>{label}</span>
      <span style={{ fontWeight: 600 }}>
        {has && (
          <span style={{ color: 'var(--text-secondary)' }}>{f0(before)}{unit} → </span>
        )}
        <span style={{ color: good === null ? 'inherit' : (good ? 'var(--accent-green)' : 'var(--accent-red)') }}>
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

  const btn = { width: '100%', padding: 8, fontSize: '0.75rem' };
  const pairs = Math.floor(lineCount / 2);

  return (
    <CollapsibleSection
      id="rows"
      title="แถวขนานจากเส้นที่วาด"
      icon={<Rows3 size={15} />}
      accent="#38adff"
      summary={lineCount > 0 ? `เส้นที่วาดไว้ ${lineCount} จุด` : 'ยังไม่ได้วาดเส้น'}
    >

      {/*
        คำอธิบายว่าแผงนี้กินอะไรเป็นข้อมูลเข้า ย้ายเข้าปุ่ม !
        เหลือไว้บนหน้าแค่สถานะสด ๆ ว่าวาดเส้นไว้แล้วหรือยังและได้กี่จุด
        เพราะเป็นตัวบอกว่ากดปุ่มสร้างได้หรือยัง ซ่อนไม่ได้
      */}
      <Hint>
        {lineCount === 0 && <><b>ยังไม่ได้วาดเส้น</b> — เลือกเครื่องมือเส้นตรงแล้วคลิกบนแผนที่ก่อน</>}
        {lineCount > 0 && <>ตอนนี้มีจุดที่วาดไว้ {lineCount} จุด</>}
        <InfoTip label="แผงนี้ใช้อะไรเป็นข้อมูลเข้า">
          ทั้งสองเครื่องมือใช้ <b>เส้นตรง</b> ที่วาดไว้เป็นข้อมูลเข้า
          แล้วต่อเป็นเส้นทางเดียวพร้อมโค้งกลับหัวแถว
        </InfoTip>
      </Hint>

      {/* ตัวเลือกร่วมของทั้งสองเครื่องมือ */}
      <label style={{
        display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer', marginBottom: 10,
        fontSize: '0.74rem', background: 'rgba(0,214,95,0.08)', border: '1px solid rgba(0,214,95,0.3)',
        borderRadius: 8, padding: 10,
      }}>
        <input
          type="checkbox" checked={avoidObstacles} style={{ marginTop: 2 }}
          onChange={(e) => setAvoidObstacles(e.target.checked)}
        />
        <span>
          <ShieldCheck size={13} style={{ verticalAlign: -2 }} /> หลบสิ่งกีดขวาง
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
        </span>
      </label>

      {/* ------------------------------------------------ 1 */}
      <Tool>
        <div style={{ fontSize: '0.76rem', fontWeight: 600, marginBottom: 4 }}>
          <Sparkles size={13} style={{ verticalAlign: -2 }} /> แถวขนานจากเส้นเดียว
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
        <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
          <div style={{ flex: 1 }}>
            <span className="form-label" style={{ fontSize: '0.68rem' }}>ระยะห่างแถว (ม.)</span>
            <input
              type="number" step="0.05" min="0.2" className="donaus-input"
              value={spacing} onChange={(e) => setSpacing(e.target.value)}
            />
          </div>
          <div style={{ flex: 1 }}>
            <span className="form-label" style={{ fontSize: '0.68rem' }}>จำนวนแถว</span>
            <input
              type="number" step="1" min="2" className="donaus-input"
              value={count} onChange={(e) => setCount(e.target.value)}
            />
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
          {[[1, 'ขยายไปทางซ้ายของเส้น'], [-1, 'ขยายไปทางขวาของเส้น']].map(([v, label]) => (
            <button
              key={v}
              className={`donaus-btn ${side === v ? 'primary' : ''}`}
              style={{ flex: 1, padding: 6, fontSize: '0.68rem' }}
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
        <Hint>
          {skipPreview <= 1
            ? `แถวห่างพอให้กลับตัวได้เลย (ต้องการอย่างน้อย ${f2(minSpacing)} ม.) จะเดินเรียงทีละแถว`
            : `แถวชิดกว่า ${f2(minSpacing)} ม. จะเดินแบบ "เว้น ${skipPreview} แถว" แล้ววนกลับมาเก็บแถวที่เว้นไว้ `
              + '— เก็บครบเท่าเดิม แค่สลับลำดับ'}
        </Hint>
        <button
          className="donaus-btn primary" style={btn}
          onClick={parallel} disabled={busy || lineCount < 2 || !(Number(spacing) > 0) || !(Number(count) >= 2)}
        >
          {busy ? 'กำลังคำนวณ…' : `สร้าง ${count} แถว ห่างกัน ${f2(Number(spacing))} ม.`}
        </button>
      </Tool>

      {/* ------------------------------------------------ 2 */}
      <Tool>
        <div style={{ fontSize: '0.76rem', fontWeight: 600, marginBottom: 4 }}>
          <Rows3 size={13} style={{ verticalAlign: -2 }} /> วาดแถวเอง 2 คลิกต่อแถว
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
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginBottom: 8, fontSize: '0.72rem' }}>
          <input type="checkbox" checked={snapParallel} onChange={(e) => setSnapParallel(e.target.checked)} />
          <span>
            บังคับให้ทุกแถวขนานกับแถวแรก
            {/* เหตุผลว่าทำไมต้องมีสวิตช์นี้ ย้ายเข้าปุ่ม ! — เป็นที่มาของตัวเลือก ไม่ใช่สถานะที่ต้องคอยดู */}
            <InfoTip label="บังคับให้ทุกแถวขนานกับแถวแรก">
              คลิกด้วยมือให้ขนานเป๊ะไม่ได้ ถ้าไม่ขนานโค้งกลับหัวแถวจะเพี้ยน
            </InfoTip>
          </span>
        </label>
        <button
          className="donaus-btn primary" style={btn}
          onClick={fromPairs} disabled={busy || pairs < 2}
        >
          {busy ? 'กำลังคำนวณ…' : `ต่อ ${pairs} แถวเป็นเส้นทาง`}
        </button>
      </Tool>

      {/* ------------------------------------------------ ผลลัพธ์ */}
      {report && (
        <div style={{
          background: 'rgba(0,0,0,0.3)', borderRadius: 8, padding: 10, marginTop: 4,
          border: `1px solid ${report.after ? 'rgba(56,173,255,0.25)' : 'rgba(255,51,51,0.4)'}`,
        }}>
          <div style={{
            fontSize: '0.74rem', fontWeight: 600, marginBottom: 6,
            color: report.after ? 'inherit' : 'var(--accent-red)',
          }}>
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
              <div style={{ fontSize: '0.68rem', color: 'var(--text-secondary)', marginTop: 4 }}>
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
            <div key={i} style={{
              display: 'flex', gap: 6, marginTop: 6, fontSize: '0.68rem',
              color: 'var(--accent-yellow)', lineHeight: 1.45,
            }}>
              <AlertTriangle size={12} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{w}</span>
            </div>
          ))}
          {canUndo && (
            <button
              className="donaus-btn" style={{ ...btn, marginTop: 8 }}
              onClick={undo} disabled={busy}
            >
              <CornerUpLeft size={13} style={{ verticalAlign: -2 }} /> ย้อนกลับเส้นทางเดิม
            </button>
          )}
        </div>
      )}
    </CollapsibleSection>
  );
}

export default RowToolsSection;
