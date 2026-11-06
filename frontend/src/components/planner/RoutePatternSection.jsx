// ==========================================
// แผงสร้างเส้นทางหลายรูปแบบ แล้วเทียบให้เลือก (แท็บ "ลดจุดหมุน")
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
//
// ปุ่ม "ลองทุกแบบให้ดู" กับ "ย้อนกลับเส้นทางเดิม" ไปอยู่ท้ายแผงตลอด (actionsTarget)

import React from 'react';
import { createPortal } from 'react-dom';

import InfoTip from '../common/InfoTip';
import {
  AlertTriangle, CornerUpLeft, Route, Sparkles, Zap, ShieldCheck, Check,
} from 'lucide-react';

const f0 = (n) => (Number.isFinite(n) ? Math.round(n).toLocaleString('th-TH') : '—');
const f1 = (n) => (Number.isFinite(n) ? n.toFixed(1) : '—');

/** ตัวเลขหนึ่งช่องบนการ์ด — สีบอกทันทีว่าค่านี้โอเคไหม */
const Stat = ({ label, value, unit, bad, warn }) => (
  <div className="rp-stat">
    <div className="rp-stat-label">{label}</div>
    <div className={`rp-stat-value ${bad ? 't-red' : warn ? 't-orange' : 't-green'}`}>
      {value}<small>{unit}</small>
    </div>
  </div>
);

const Tag = ({ icon, text, tone }) => (
  <span className={`rp-tag is-${tone}`}>
    {icon}{text}
  </span>
);

export function RoutePatternSection({ routes, actionsTarget = null }) {
  const {
    patterns, radius, setRadius, ready, busy, results, best, applied,
    compute, computeOne, busyId, progress, apply, undo, canUndo, pivotAngleDeg, hasTrain,
    cornerRadius, setCornerRadius, cornerMinRadius, setCornerMinRadius,
    repairOn, setRepairOn,
  } = routes;

  const byId = (id) => (results || []).find((r) => r.id === id);

  const actions = (
    <>
      {canUndo && (
        <button
          type="button"
          className="btn btn-lg plan-foot-secondary"
          onClick={undo}
        >
          <CornerUpLeft size={18} /> ย้อนกลับเส้นทางเดิม
        </button>
      )}
      <button
        type="button"
        className="btn btn-lg btn-primary plan-foot-primary"
        onClick={compute}
        disabled={!ready || busy}
      >
        <Sparkles size={18} />
        {' '}{busy
          ? `กำลังสร้าง… ${progress ? `${progress.done}/${progress.total}` : ''}`
          : 'ลองทุกแบบให้ดู'}
      </button>
    </>
  );

  return (
    <div className="rp-section">
      {/*
        คำอธิบายยาว ๆ ย้ายไปอยู่หลังปุ่ม ! บนหัวแผง
        เหลือไว้บนหน้าแค่บรรทัดเดียวที่บอกว่าแผงนี้ทำอะไร
      */}
      <p className="fold-note rp-intro">
        เทียบเส้นทางหลายแบบที่<b>เผื่อที่ไว้ตีวงตั้งแต่แรก</b> แล้วเลือกแบบที่เหมาะกับแปลงนี้
        <InfoTip label="ทำไมต้องลดจุดหยุดหมุน">
          มุมที่หักเกิน <b>{pivotAngleDeg}°</b> (WP_PIVOT_ANGLE) บอร์ดจะสั่ง
          <b>หยุดแล้วหมุนตัวอยู่กับที่</b>ก่อนไปต่อ ซึ่งเกิดที่จุดกลับหัวแถวทุกจุด
          {' '}เสียเวลาและ{hasTrain ? 'ทำให้พ่วงพับ' : 'ทำให้รถสะบัด'}
          <br /><br />ปุ่ม <b>คำนวณเส้นทาง</b> ในแท็บเส้นทางวางแถวจนชนขอบ จึงเลี่ยงมุมพวกนี้ไม่ได้
          {' '}ตรงนี้เผื่อที่ไว้ตีวงตั้งแต่แรก
          <br /><br />ตัวเลข <b>หยุดหมุน</b> นับจากตัวจำลองที่วิ่งตาม<b>จุดที่ส่งขึ้นรถจริง</b>
          {' '}ถ้ายังไม่เป็น 0 แปลว่ารถ<b>ยังหมุนอยู่กับที่</b>ตามจำนวนนั้น
          {' '}(มักเป็นแถวที่ไปจ่อสิ่งกีดขวางซึ่งไม่มีที่ให้ตีวง)
        </InfoTip>
      </p>

      <div className="ios-group">
        {/*
          สวิตช์ซ่อมจุดหยุดหมุน — เปิดเป็นค่าเริ่มต้น
          ปิดได้เพื่อกลับไปใช้เส้นทางแบบเดิมทุกประการ (ใช้เทียบ หรือถ้าหน้างานไม่ชอบผล)
        */}
        {setRepairOn && (
          <div className="ios-row is-tall">
            <label className="ios-row-main" htmlFor="rp-repair">
              ซ่อมจุดหยุดหมุนอัตโนมัติ
              <InfoTip label="ซ่อมจุดหยุดหมุนอัตโนมัติ">
                ตรงที่รถต้องพับกลับ (ซอกระหว่างก้อนกับขอบแปลง · หัว/ท้ายเส้นทาง) ตัดช่วงสั้น ๆ ทิ้ง
                แล้วต่อด้วยวงเลี้ยวที่ขบวนตามได้
                <br /><br />รับเฉพาะวงที่อยู่ในแปลง ไม่เข้าเขตก้อน และจำลองแล้วหยุดหมุนน้อยลงจริง
                {' '}ปิดสวิตช์นี้เพื่อใช้เส้นทางแบบเดิม
              </InfoTip>
            </label>
            <input
              id="rp-repair"
              type="checkbox"
              role="switch"
              className="ios-switch"
              checked={!!repairOn}
              onChange={(e) => setRepairOn(e.target.checked)}
            />
          </div>
        )}

        <div className="ios-row is-tall">
          <label htmlFor="rp-radius">รัศมีวงเลี้ยวที่รถทำได้</label>
          <span className="ios-row-end">
            <input
              id="rp-radius"
              type="number" min="0.5" step="0.1" className="ios-inline-input"
              value={radius} onChange={(e) => setRadius(e.target.value)}
            />
            <span className="ios-unit">ม.</span>
          </span>
        </div>
      </div>

      {/*
        บอกให้รู้ว่ากดทีละใบก็ได้
        ------------------------
        แบบ "เลือกองศาอัตโนมัติ" ใช้เวลา 14-28 วินาที มากกว่าที่เหลือรวมกัน
        คนที่อยากดูแค่แบบเดียวไม่ควรต้องรอมันด้วย
      */}
      <span className="ios-caption">รูปแบบเส้นทาง · คำนวณทีละแบบได้เร็วกว่า</span>

      {!ready && (
        <p className="ios-hint t-orange" style={{ margin: '0 4px 8px' }}>
          ต้องวาดขอบเขตพื้นที่ก่อน
        </p>
      )}

      {/*
        โชว์การ์ดทุกแบบตั้งแต่ยังไม่ได้กดคำนวณ
        ------------------------------------
        เดิมการ์ดขึ้นหลังกดปุ่มเท่านั้น ก่อนหน้านั้นเห็นแค่ปุ่มกับตัวเลข
        "5 รูปแบบ" ที่หัวแถบ ผู้ใช้จึงไม่รู้ว่ามีแบบอะไรบ้างและหาไม่เจอ
        ตอนนี้เห็นชื่อกับคำอธิบายก่อน แล้วตัวเลขค่อยมาเติมหลังกดคำนวณ
      */}
      <div className="rp-cards">
          {patterns.map((p) => {
            const r = byId(p.id);
            const isApplied = applied === p.id;
            const tags = [];
            if (best.smooth === p.id) tags.push(<Tag key="s" tone="green" icon={<ShieldCheck size={11} />} text="หยุดหมุนน้อยสุด" />);
            if (best.short === p.id) tags.push(<Tag key="l" tone="tint" icon={<Zap size={11} />} text="สั้นที่สุด" />);
            if (hasTrain && best.safe === p.id && best.smooth !== p.id) {
              tags.push(<Tag key="o" tone="orange" icon={<ShieldCheck size={11} />} text="เลี่ยงก้อนดีสุด" />);
            }

            return (
              <div key={p.id} className={`rp-card${isApplied ? ' is-applied' : ''}`}>
                <div className="rp-card-head">
                  <div className="rp-card-text">
                    <div className="rp-card-title">{p.name}</div>
                    {tags.length > 0 && <div className="rp-tags">{tags}</div>}
                    <div className="rp-card-desc">{p.blurb}</div>
                    <div className="rp-card-fit">
                      <span className="t-green">เหมาะกับ</span> {p.good}
                    </div>
                  </div>
                  {/* ตั้งค่าใหม่แล้วอยากคำนวณเฉพาะใบนี้ซ้ำ ไม่ต้องรอทุกแบบ */}
                  <button
                    type="button"
                    className="pill"
                    onClick={() => computeOne(p.id)}
                    disabled={!ready || busy || busyId === p.id}
                    title={r ? 'คำนวณแบบนี้ใหม่' : 'คำนวณแบบนี้'}
                    aria-label={r ? `คำนวณแบบนี้ใหม่: ${p.name}` : `คำนวณแบบนี้: ${p.name}`}
                  >
                    {busyId === p.id ? '…' : r ? 'คำนวณใหม่' : 'คำนวณ'}
                  </button>
                </div>

                {/*
                  แบบ "ปัดแค่หัวมุม" มีช่องตั้งค่าของตัวเอง
                  ------------------------------------------
                  มันไม่ได้วางเส้นทางใหม่ แต่เรียกตัวคำนวณเดียวกับหน้าวางแผนปกติ
                  จะได้เส้นทางเหมือนหน้านั้น 100% ก็ต่อเมื่อตั้งสามค่าตรงกัน
                  (ระยะเผื่อรอบสิ่งกีดขวางอยู่ในแผงตั้งค่าเส้นทางตามเดิม)
                */}
                {p.id === 'corners' && setCornerRadius && (
                  <div className="fold-grid2">
                    <div className="fold-field">
                      <label className="ios-label" htmlFor="rp-corner-r">
                        รัศมีที่ใช้ปัดมุม (ม.)
                      </label>
                      <input
                        id="rp-corner-r"
                        type="number" min="0.3" step="0.1" className="ios-input is-compact"
                        value={cornerRadius}
                        onChange={(e) => setCornerRadius(e.target.value)}
                      />
                    </div>
                    <div className="fold-field">
                      <label className="ios-label" htmlFor="rp-corner-min">
                        รัศมีต่ำสุดที่ยอมปัด (ม.)
                      </label>
                      <input
                        id="rp-corner-min"
                        type="number" min="0.1" step="0.1" className="ios-input is-compact"
                        value={cornerMinRadius}
                        onChange={(e) => setCornerMinRadius(e.target.value)}
                      />
                    </div>
                  </div>
                )}

                {r && r.ok ? (
                  <>
                    <div className="rp-stats">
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
                      <div className="rp-warn t-red">
                        <AlertTriangle size={13} />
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
                      <div className="rp-warn t-orange">
                        <AlertTriangle size={13} />
                        <span>
                          <b>มีช่วงที่ออกนอกแปลง</b> — ไกลสุด {r.outMaxM.toFixed(1)} ม.
                          {' '}({f0(r.outCount)} จุด) มักเกิดเมื่อก้อนคร่อมขอบแปลง
                          จนช่องที่เหลือแคบกว่าระยะเผื่อ  ตรวจว่านอกแปลงตรงนั้นวิ่งได้จริง
                        </span>
                      </div>
                    )}
                    {r.jackOver && (
                      <div className="rp-warn t-red">
                        <AlertTriangle size={13} />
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
                      <p className="ios-hint">
                        ซ่อมจุดหยุดหมุน {r.repair.repaired} จุด
                        {' '}(ก่อนซ่อม {r.repair.before} ครั้ง) · ตัดช่วงเดิมทิ้ง {f0(r.repair.skippedM)} ม.
                        {' '}· เพิ่มวงเลี้ยว {f0(r.repair.addedM)} ม.
                      </p>
                    )}
                    {r.warnings.length > 0 && (
                      <div className="rp-warn t-orange">
                        <AlertTriangle size={13} />
                        <span>{r.warnings.join(' · ')}</span>
                      </div>
                    )}
                    <button
                      type="button"
                      className={`btn btn-block ${isApplied ? '' : 'btn-primary'}`}
                      style={{ marginTop: 10 }}
                      onClick={() => apply(p.id)}
                      disabled={isApplied}
                    >
                      {isApplied
                        ? <><Check size={16} /> ใช้แบบนี้อยู่</>
                        : <><Route size={16} /> ใช้แบบนี้ ({f0(r.points)} จุด)</>}
                    </button>
                  </>
                ) : (
                  r && (
                    <p className="ios-hint t-orange">
                      {(r.warnings || []).join(' · ')}
                    </p>
                  )
                )}
              </div>
            );
          })}
      </div>

      {results && (
        <p className="ios-note">
          ตัวเลขวัดจากเส้นทางหลังลดจุดแล้ว (เส้นเดียวกับที่จะส่งให้บอร์ด)
          {' '}โดยจำลองขบวนวิ่งจริงทีละ 0.5 ม. ตลอดเส้นทาง
        </p>
      )}

      {/* ปุ่มหลัก — อยู่ท้ายแผงตลอด ถ้ามีช่องท้ายแผง */}
      {actionsTarget ? createPortal(actions, actionsTarget) : (
        <div className="plan-actions-inline">{actions}</div>
      )}
    </div>
  );
}

export default RoutePatternSection;
