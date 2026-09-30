// ==========================================
// แผงสร้างเส้นทางหลายรูปแบบ แล้วเทียบให้เลือก
// ==========================================
//
// แนวคิดของหน้าตา
// --------------
// ปุ่มเดียว "ลองทุกแบบให้ดู" แล้วโชว์ผลเป็นการ์ดเทียบกัน ไม่ให้ผู้ใช้ต้อง
// เดาว่าแบบไหนดี  แต่ละการ์ดบอกตัวเลขที่ตัดสินใจได้จริง (มุมที่รถต้องหยุดหมุน ·
// ระยะที่พ่วงพับ · ระยะที่ชน · ความยาว) พร้อมป้ายว่าแบบไหนเด่นด้านไหน
//
// ตัวเลขตัวแรกคือ "จุดหยุดหมุน" เพราะเป็นสิ่งที่ผู้ใช้เจอหน้างานตรงที่สุด
// (บอร์ดหยุดแล้วหมุนตัวอยู่กับที่ทุกมุมที่เกิน WP_PIVOT_ANGLE)
// ส่วนคอลัมน์เรื่องพ่วงจะโชว์เฉพาะตอนที่มีพ่วงให้วัดจริง ๆ

import React from 'react';

import InfoTip from '../common/InfoTip';
import {
  AlertTriangle, CornerUpLeft, RefreshCw, Route, Sparkles, Zap, ShieldCheck, Check,
} from 'lucide-react';

const f0 = (n) => (Number.isFinite(n) ? Math.round(n).toLocaleString('th-TH') : '—');
const f1 = (n) => (Number.isFinite(n) ? n.toFixed(1) : '—');

/** ตัวเลขหนึ่งช่องบนการ์ด — สีบอกทันทีว่าค่านี้โอเคไหม */
const Stat = ({ label, value, unit, bad, warn }) => (
  <div style={{ flex: 1, minWidth: 0 }}>
    <div style={{ fontSize: '0.6rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>{label}</div>
    <div style={{
      fontSize: '0.86rem', fontWeight: 700, whiteSpace: 'nowrap',
      color: bad ? 'var(--accent-red)' : warn ? 'var(--accent-yellow)' : 'var(--accent-green)',
    }}>
      {value}<span style={{ fontSize: '0.62rem', fontWeight: 400, marginLeft: 2 }}>{unit}</span>
    </div>
  </div>
);

const Tag = ({ icon, text, color }) => (
  <span style={{
    display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: '0.6rem', fontWeight: 700,
    padding: '2px 6px', borderRadius: 999, color, background: `${color}22`, border: `1px solid ${color}55`,
  }}>
    {icon}{text}
  </span>
);

export function RoutePatternSection({ routes }) {
  const {
    patterns, radius, setRadius, ready, busy, results, best, applied,
    compute, computeOne, busyId, progress, apply, undo, canUndo, pivotAngleDeg, hasTrain,
    cornerRadius, setCornerRadius, cornerMinRadius, setCornerMinRadius,
    repairOn, setRepairOn,
  } = routes;

  const byId = (id) => (results || []).find((r) => r.id === id);

  return (
    <>
      {/*
        คำอธิบายยาว ๆ ย้ายไปอยู่หลังปุ่ม ! บนหัวแผง
        เหลือไว้บนหน้าแค่บรรทัดเดียวที่บอกว่าแผงนี้ทำอะไร
      */}
      <div style={{ fontSize: '0.68rem', color: 'var(--text-secondary)', lineHeight: 1.7, marginBottom: 10 }}>
        เทียบเส้นทางหลายแบบที่<b>เผื่อที่ไว้ตีวงตั้งแต่แรก</b> แล้วเลือกแบบที่เหมาะกับแปลงนี้
        <InfoTip label="ทำไมต้องลดจุดหยุดหมุน">
          มุมที่หักเกิน <b>{pivotAngleDeg}°</b> (WP_PIVOT_ANGLE) บอร์ดจะสั่ง
          <b>หยุดแล้วหมุนตัวอยู่กับที่</b>ก่อนไปต่อ ซึ่งเกิดที่จุดกลับหัวแถวทุกจุด
          {' '}เสียเวลาและ{hasTrain ? 'ทำให้พ่วงพับ' : 'ทำให้รถสะบัด'}
          <br /><br />ปุ่ม <b>คำนวณเส้นทาง</b> ด้านบนวางแถวจนชนขอบ จึงเลี่ยงมุมพวกนี้ไม่ได้
          {' '}ตรงนี้เผื่อที่ไว้ตีวงตั้งแต่แรก
          <br /><br />ตัวเลข <b>หยุดหมุน</b> นับจากตัวจำลองที่วิ่งตาม<b>จุดที่ส่งขึ้นรถจริง</b>
          {' '}ถ้ายังไม่เป็น 0 แปลว่ารถ<b>ยังหมุนอยู่กับที่</b>ตามจำนวนนั้น
          {' '}(มักเป็นแถวที่ไปจ่อสิ่งกีดขวางซึ่งไม่มีที่ให้ตีวง)
        </InfoTip>
      </div>

      {/*
        สวิตช์ซ่อมจุดหยุดหมุน — เปิดเป็นค่าเริ่มต้น
        ปิดได้เพื่อกลับไปใช้เส้นทางแบบเดิมทุกประการ (ใช้เทียบ หรือถ้าหน้างานไม่ชอบผล)
      */}
      {setRepairOn && (
        <label style={{
          display: 'flex', gap: 8, alignItems: 'flex-start', marginBottom: 10, cursor: 'pointer',
          fontSize: '0.7rem', lineHeight: 1.5,
        }}>
          <input
            type="checkbox" checked={!!repairOn} style={{ marginTop: 3 }}
            onChange={(e) => setRepairOn(e.target.checked)}
          />
          <span>
            <b>ซ่อมจุดหยุดหมุนอัตโนมัติ</b>
            <InfoTip label="ซ่อมจุดหยุดหมุนอัตโนมัติ">
              ตรงที่รถต้องพับกลับ (ซอกระหว่างก้อนกับขอบแปลง · หัว/ท้ายเส้นทาง) ตัดช่วงสั้น ๆ ทิ้ง
              แล้วต่อด้วยวงเลี้ยวที่ขบวนตามได้
              <br /><br />รับเฉพาะวงที่อยู่ในแปลง ไม่เข้าเขตก้อน และจำลองแล้วหยุดหมุนน้อยลงจริง
              {' '}ปิดสวิตช์นี้เพื่อใช้เส้นทางแบบเดิม
            </InfoTip>
          </span>
        </label>
      )}

      <div style={{ marginBottom: 10 }}>
        <span className="form-label" style={{ fontSize: '0.7rem' }}>
          รัศมีวงเลี้ยวที่รถทำได้ (ม.)
        </span>
        <input
          type="number" min="0.5" step="0.1" className="donaus-input"
          value={radius} onChange={(e) => setRadius(e.target.value)}
        />
      </div>

      <button
        className="donaus-btn primary"
        style={{ width: '100%', padding: 10, marginBottom: 10 }}
        onClick={compute}
        disabled={!ready || busy}
      >
        <Sparkles size={15} style={{ verticalAlign: -2 }} />
        {' '}{busy
          ? `กำลังสร้าง… ${progress ? `${progress.done}/${progress.total}` : ''}`
          : 'ลองทุกแบบให้ดู'}
      </button>
      {/*
        บอกให้รู้ว่ากดทีละใบก็ได้
        ------------------------
        แบบ "เลือกองศาอัตโนมัติ" ใช้เวลา 14-28 วินาที มากกว่าที่เหลือรวมกัน
        คนที่อยากดูแค่แบบเดียวไม่ควรต้องรอมันด้วย
      */}
      <div style={{ fontSize: '0.62rem', color: 'var(--text-secondary)', marginBottom: 10, lineHeight: 1.5 }}>
        หรือกดคำนวณเฉพาะแบบที่สนใจได้ที่การ์ดข้างล่าง เร็วกว่ามาก
      </div>

      {!ready && (
        <div style={{ fontSize: '0.68rem', color: 'var(--accent-yellow)', marginBottom: 8 }}>
          ต้องวาดขอบเขตพื้นที่ก่อน
        </div>
      )}

      {/*
        โชว์การ์ดทุกแบบตั้งแต่ยังไม่ได้กดคำนวณ
        ------------------------------------
        เดิมการ์ดขึ้นหลังกดปุ่มเท่านั้น ก่อนหน้านั้นเห็นแค่ปุ่มกับตัวเลข
        "5 รูปแบบ" ที่หัวแถบ ผู้ใช้จึงไม่รู้ว่ามีแบบอะไรบ้างและหาไม่เจอ
        ตอนนี้เห็นชื่อกับคำอธิบายก่อน แล้วตัวเลขค่อยมาเติมหลังกดคำนวณ
      */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {patterns.map((p) => {
            const r = byId(p.id);
            const isApplied = applied === p.id;
            const tags = [];
            if (best.smooth === p.id) tags.push(<Tag key="s" color="#00d65f" icon={<ShieldCheck size={9} />} text="หยุดหมุนน้อยสุด" />);
            if (best.short === p.id) tags.push(<Tag key="l" color="#38adff" icon={<Zap size={9} />} text="สั้นที่สุด" />);
            if (hasTrain && best.safe === p.id && best.smooth !== p.id) {
              tags.push(<Tag key="o" color="#ffb020" icon={<ShieldCheck size={9} />} text="เลี่ยงก้อนดีสุด" />);
            }

            return (
              <div
                key={p.id}
                style={{
                  border: `1px solid ${isApplied ? 'var(--accent-green)' : 'rgba(255,255,255,0.1)'}`,
                  background: isApplied ? 'rgba(0,214,95,0.08)' : 'rgba(0,0,0,0.25)',
                  borderRadius: 10, padding: 10,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 4 }}>
                  <b style={{ fontSize: '0.78rem' }}>{p.name}</b>
                  {tags}
                </div>
                <div style={{ fontSize: '0.63rem', color: 'var(--text-secondary)', lineHeight: 1.5, marginBottom: 8 }}>
                  {p.blurb}
                  <br /><span style={{ color: 'var(--accent-green)' }}>เหมาะกับ:</span> {p.good}
                </div>

                {/*
                  แบบ "ปัดแค่หัวมุม" มีช่องตั้งค่าของตัวเอง
                  ------------------------------------------
                  มันไม่ได้วางเส้นทางใหม่ แต่เรียกตัวคำนวณเดียวกับหน้าวางแผนปกติ
                  จะได้เส้นทางเหมือนหน้านั้น 100% ก็ต่อเมื่อตั้งสามค่าตรงกัน
                  (ระยะเผื่อรอบสิ่งกีดขวางอยู่ในแผงตั้งค่าเส้นทางตามเดิม)
                */}
                {p.id === 'corners' && setCornerRadius && (
                  <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                    <div style={{ flex: 1 }}>
                      <span className="form-label" style={{ fontSize: '0.64rem' }}>
                        รัศมีที่ใช้ปัดมุม (ม.)
                      </span>
                      <input
                        type="number" min="0.3" step="0.1" className="donaus-input"
                        value={cornerRadius}
                        onChange={(e) => setCornerRadius(e.target.value)}
                      />
                    </div>
                    <div style={{ flex: 1 }}>
                      <span className="form-label" style={{ fontSize: '0.64rem' }}>
                        รัศมีต่ำสุดที่ยอมปัด (ม.)
                      </span>
                      <input
                        type="number" min="0.1" step="0.1" className="donaus-input"
                        value={cornerMinRadius}
                        onChange={(e) => setCornerMinRadius(e.target.value)}
                      />
                    </div>
                  </div>
                )}

                {r && r.ok ? (
                  <>
                    <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
                      <Stat label={`หยุดหมุน (>${pivotAngleDeg}°)`} value={f0(r.sharp)} unit="จุด"
                        bad={r.sharp > 10} warn={r.sharp > 0} />
                      {r.hasTrain && (
                        <>
                          <Stat label="มุมพับสูงสุด" value={f0(r.maxHitchDeg)} unit="°"
                            bad={r.jackOver} />
                          <Stat label="ชนก้อน" value={f0(r.hitM)} unit="ม." bad={r.hitM > 0} />
                        </>
                      )}
                      {/*
                        ตัดผ่านก้อนกี่ช่วง — ตัวเลขตรงที่สุดว่าเส้นทางนี้วิ่งทับอะไรไหม

                        เดิมมีแต่ "ชนก้อน (ม.)" ซึ่งวัดว่ารูปขบวนกินเข้าไปในเขตระยะเผื่อกี่เมตร
                        ไม่ได้บอกว่าเส้นกึ่งกลางลากทะลุตัวก้อนหรือเปล่า ซึ่งเป็นคนละเรื่องกัน
                        วัดกับแปลงจริง: "แบบรถไถ" ตัด 878 ช่วง · "ไถวนซ้าย" 427 ช่วง
                        (สองแบบนี้ออกแบบมาสำหรับพื้นที่โล่งจริง ๆ)
                      */}
                      {r.crossCount > 0 && (
                        <Stat label="ตัดผ่านก้อน" value={f0(r.crossCount)} unit="ช่วง" bad />
                      )}
                      <Stat label="ระยะทาง" value={f1(r.lenM / 1000)} unit="กม." />
                    </div>
                    {/*
                      พ่วงพับ = ใช้จริงไม่ได้ ต้องบอกให้ชัดกว่าตัวเลขเฉย ๆ
                      เพราะพับแล้วแก้ด้วยการขับไม่ได้ ต้องหยุดตั้งลำใหม่
                    */}
                    {/*
                      ตัดผ่านก้อน = อันตรายจริง ต้องบอกชัดกว่าตัวเลขเฉย ๆ
                      เพราะบอร์ดไม่รู้จักสิ่งกีดขวางเลย ไม่มีอะไรหยุดรถได้
                    */}
                    {r.crossCount > 0 && (
                      <div style={{
                        display: 'flex', gap: 5, fontSize: '0.64rem', marginBottom: 8,
                        color: 'var(--accent-red)', lineHeight: 1.5,
                      }}>
                        <AlertTriangle size={11} style={{ flexShrink: 0, marginTop: 2 }} />
                        <span>
                          <b>แบบนี้วิ่งทับสิ่งกีดขวาง</b> — เส้นกึ่งกลางตัดผ่าน
                          {' '}<b>{f0(r.crossCount)}</b> ช่วง  บอร์ดไม่รู้จักสิ่งกีดขวาง
                          จึงไม่มีอะไรหยุดรถได้ — ใช้แบบที่เลี่ยงก้อนได้แทน
                        </span>
                      </div>
                    )}
                    {/*
                      หลุดออกนอกแปลง — เกิดเมื่อก้อนคร่อมขอบจนไม่เหลือทางในแปลง
                      ตัวสร้างเลือกความปลอดภัยของรถก่อนกรอบที่วาด ซึ่งถูกแล้ว
                      แต่ต้องบอก เพราะนอกแปลงอาจเป็นถนน
                    */}
                    {r.outCount > 0 && r.outMaxM >= 0.5 && (
                      <div style={{
                        display: 'flex', gap: 5, fontSize: '0.64rem', marginBottom: 8,
                        color: 'var(--accent-orange, #ffa940)', lineHeight: 1.5,
                      }}>
                        <AlertTriangle size={11} style={{ flexShrink: 0, marginTop: 2 }} />
                        <span>
                          <b>มีช่วงที่ออกนอกแปลง</b> — ไกลสุด {r.outMaxM.toFixed(1)} ม.
                          {' '}({f0(r.outCount)} จุด) มักเกิดเมื่อก้อนคร่อมขอบแปลง
                          จนช่องที่เหลือแคบกว่าระยะเผื่อ  ตรวจว่านอกแปลงตรงนั้นวิ่งได้จริง
                        </span>
                      </div>
                    )}
                    {r.jackOver && (
                      <div style={{
                        display: 'flex', gap: 5, fontSize: '0.64rem', marginBottom: 8,
                        color: 'var(--accent-red)', lineHeight: 1.5,
                      }}>
                        <AlertTriangle size={11} style={{ flexShrink: 0, marginTop: 2 }} />
                        <span>
                          <b>แบบนี้พ่วงพับ</b> — มุมพับแตะ {f0(r.maxHitchDeg)}° เกินขีด
                          {r.sharpOver > 0 && (
                            <>
                              {' '}· รถหยุดหมุนอยู่กับที่แล้วพ่วงพับชนตัวรถ <b>{r.sharpOver}</b> ครั้ง
                            </>
                          )}
                          {' '}ลองแบบอื่น หรือเพิ่มระยะห่างเส้นให้กว้างขึ้น
                        </span>
                      </div>
                    )}
                    {r.repair && r.repair.repaired > 0 && (
                      <div style={{
                        fontSize: '0.62rem', color: 'var(--text-secondary)', marginBottom: 8, lineHeight: 1.5,
                      }}>
                        ซ่อมจุดหยุดหมุน {r.repair.repaired} จุด
                        {' '}(ก่อนซ่อม {r.repair.before} ครั้ง) · ตัดช่วงเดิมทิ้ง {f0(r.repair.skippedM)} ม.
                        {' '}· เพิ่มวงเลี้ยว {f0(r.repair.addedM)} ม.
                      </div>
                    )}
                    {r.warnings.length > 0 && (
                      <div style={{
                        display: 'flex', gap: 5, fontSize: '0.62rem', color: 'var(--accent-yellow)',
                        marginBottom: 8, lineHeight: 1.5,
                      }}>
                        <AlertTriangle size={11} style={{ flexShrink: 0, marginTop: 2 }} />
                        <span>{r.warnings.join(' · ')}</span>
                      </div>
                    )}
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        className={`donaus-btn ${isApplied ? '' : 'primary'}`}
                        style={{ flex: 1, padding: 7, fontSize: '0.74rem' }}
                        onClick={() => apply(p.id)}
                        disabled={isApplied}
                      >
                        {isApplied
                          ? <><Check size={13} style={{ verticalAlign: -2 }} /> ใช้แบบนี้อยู่</>
                          : <><Route size={13} style={{ verticalAlign: -2 }} /> ใช้แบบนี้ ({f0(r.points)} จุด)</>}
                      </button>
                      {/* ตั้งค่าใหม่แล้วอยากคำนวณเฉพาะใบนี้ซ้ำ ไม่ต้องรอทุกแบบ */}
                      <button
                        className="donaus-btn"
                        style={{ padding: '7px 10px', fontSize: '0.74rem' }}
                        onClick={() => computeOne(p.id)}
                        disabled={!ready || busy || busyId === p.id}
                        title="คำนวณแบบนี้ใหม่"
                      >
                        {busyId === p.id ? '…' : <RefreshCw size={13} style={{ verticalAlign: -2 }} />}
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    {r && (
                      <div style={{
                        fontSize: '0.66rem', color: 'var(--accent-yellow)', marginBottom: 8, lineHeight: 1.5,
                      }}>
                        {(r.warnings || []).join(' · ')}
                      </div>
                    )}
                    <button
                      className="donaus-btn"
                      style={{ width: '100%', padding: 7, fontSize: '0.74rem' }}
                      onClick={() => computeOne(p.id)}
                      disabled={!ready || busy || busyId === p.id}
                    >
                      {busyId === p.id
                        ? 'กำลังคำนวณ…'
                        : <><Sparkles size={13} style={{ verticalAlign: -2 }} /> คำนวณแบบนี้</>}
                    </button>
                  </>
                )}
              </div>
            );
          })}
      </div>

      {canUndo && (
        <button
          className="donaus-btn"
          style={{ width: '100%', padding: 8, fontSize: '0.74rem', marginTop: 10 }}
          onClick={undo}
        >
          <CornerUpLeft size={13} style={{ verticalAlign: -2 }} /> ย้อนกลับเส้นทางเดิม
        </button>
      )}

      {results && (
        <div style={{ fontSize: '0.62rem', color: 'var(--text-secondary)', lineHeight: 1.6, marginTop: 10 }}>
          ตัวเลขวัดจากเส้นทางหลังลดจุดแล้ว (เส้นเดียวกับที่จะส่งให้บอร์ด)
          {' '}โดยจำลองขบวนวิ่งจริงทีละ 0.5 ม. ตลอดเส้นทาง
        </div>
      )}
    </>
  );
}

export default RoutePatternSection;
