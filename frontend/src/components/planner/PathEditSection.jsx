// ==========================================
// แผง "แก้ไขเส้นทางเอง"
// ==========================================
//
// แนวคิดของหน้าตา
// --------------
// ผู้ใช้ไม่ควรต้องไล่ซูมหามุมที่เกินเองในเส้นทางพันจุด แผงนี้จึงบอกก่อนว่า
// มีกี่จุด แล้วให้กดข้ามไปทีละจุด (แผนที่เลื่อนไปให้เอง) พอถึงจุดแล้วมีปุ่ม
// ซ่อมสำเร็จรูปให้กดเลย โดยกด "ดูก่อน" เพื่อเห็นเส้นใหม่เป็นเส้นประก่อนตัดสินใจ
//
// ปุ่มที่ซ่อมไม่ได้จะเป็นสีเทาพร้อมบอกเหตุผล ไม่ปล่อยให้กดแล้วเงียบ

import React from 'react';

import InfoTip from '../common/InfoTip';
import {
  AlertTriangle, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronLeft, ChevronRight,
  CornerUpLeft, Crosshair, Eye, Pencil, Plus, RotateCcw, Trash2, Undo2, Redo2,
} from 'lucide-react';

const f0 = (n) => (Number.isFinite(n) ? Math.round(n).toString() : '—');
const f2 = (n) => (Number.isFinite(n) ? n.toFixed(2) : '—');

/** ระยะที่ปุ่มลูกศรขยับต่อหนึ่งคลิก */
const STEPS = [0.1, 0.25, 0.5, 1];

const Btn = ({ onClick, disabled, title, children, tone = '', style = {} }) => (
  <button
    type="button"
    className={`btn pe-btn ${tone}`}
    onClick={onClick}
    disabled={disabled}
    title={title}
    style={style}
  >
    {children}
  </button>
);

export function PathEditSection({ edit, pivotAngleDeg = 60, jackknifeDeg = null }) {
  const {
    enabled, setEnabled, busy, problems, cursor, current, feasible, message,
    apply, showPreview, preview, next, prev, undo, redo, reset,
    canUndo, canRedo, canReset, analysis,
    pickedInfo, pickStep, flyToPicked, deletePicked, insertNear, nudgePicked,
    stepM, setStepM,
  } = edit;

  const fix = (kind) => { apply(kind); };

  return (
    <>
      {/* แถวสวิตช์เปิดโหมด — แบบแถวรายการของ iOS */}
      <div className="ios-row pe-switch-row">
        <label className="ios-row-main" htmlFor="pathedit-enabled" style={{ cursor: 'pointer' }}>
          <span className="ios-row-title">
            แก้ไขเส้นทางเอง
            <InfoTip label="แก้ไขเส้นทางเอง">
              คลิกหมุดเขียวบนแผนที่เพื่อ<b>เลือกจุด</b> แล้วใช้ปุ่มด้านล่างจัดการจุดนั้น
              <br /><br />ลากหมุดเอาก็ได้ · คลิกขวาที่หมุดเพื่อลบ · คลิกจุดจาง ๆ กลางช่วงเพื่อแทรกจุดใหม่
              <br /><br />หมุดจะขึ้นเฉพาะจุดที่อยู่ในจอ ซูมเข้าไปตรงไหนก็แก้ตรงนั้นได้
            </InfoTip>
          </span>
          <span className="ios-row-sub" style={{ display: 'block' }}>
            ชี้ทุกจุดที่รถต้องหยุดหมุน
            {jackknifeDeg ? ' และทุกจุดที่พ่วงพับเกินขีด' : ''}
            {' '}พร้อมปุ่มซ่อมทีละจุด
          </span>
        </label>
        <input
          id="pathedit-enabled"
          type="checkbox"
          role="switch"
          className="ios-switch"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
        />
      </div>

      {enabled && (
        <div className="pe-body">
          {/* ---- สรุปทั้งเส้นทาง ---- */}
          <div className="pe-summary">
            <span className="t-label2">จุดที่เกินเกณฑ์</span>
            <span className={`pe-count ${problems.length ? 't-orange' : 't-green'}`}>
              {busy ? '…' : `${problems.length} จุด`}
            </span>
          </div>

          <p className="ios-hint" style={{ marginBottom: 10 }}>
            เกณฑ์ <b>{pivotAngleDeg}°</b>
            {jackknifeDeg ? <> · พ่วงพับ <b>{f0(jackknifeDeg)}°</b></> : null}
            {analysis && analysis.maxHitchDeg > 0 && (
              <> · มุมพับสูงสุด <b>{f0(analysis.maxHitchDeg)}°</b></>
            )}
            <InfoTip label="เกณฑ์ที่ใช้นับ">
              มุมที่หักเกิน <b>{pivotAngleDeg}°</b> บอร์ดจะสั่งหยุดแล้วหมุนตัวอยู่กับที่
              {jackknifeDeg ? <><br /><br />มุมพับพ่วงเกิน <b>{f0(jackknifeDeg)}°</b> คือพ่วงชนตัวรถ</> : null}
              <br /><br />ทั้งสองค่านับจาก<b>จุดที่ส่งขึ้นรถจริง</b> ไม่ใช่มุมบนเส้นที่วาด
              {' '}เพราะตัวลดจุดกับ WP_RADIUS ทำให้สองอย่างนี้ไม่เท่ากัน
            </InfoTip>
          </p>

          {/* ---- เดินดูทีละจุด ---- */}
          {problems.length > 0 ? (
            <>
              <div className="pe-nav">
                <Btn onClick={prev} title="จุดก่อนหน้า"><ChevronLeft size={16} /></Btn>
                <div className="pe-nav-label">
                  จุดที่ <b>{cursor + 1}</b> จาก {problems.length}
                </div>
                <Btn onClick={next} title="จุดถัดไป"><ChevronRight size={16} /></Btn>
              </div>

              {current && (
                <div className={`callout ${current.kind === 'jackknife' ? 'is-red' : 'is-orange'}`} style={{ marginBottom: 8 }}>
                  <b>
                    {current.kind === 'jackknife'
                      ? `พ่วงพับ ${f0(current.deg)}° — ชนตัวรถ`
                      : `รถหยุดหมุนอยู่กับที่ ${f0(current.deg)}°`}
                  </b>
                  {current.kind === 'pivot' && current.hitchDeg > 0 && (
                    <><br />ตอนหมุน พ่วงพับ {f0(current.hitchDeg)}°</>
                  )}
                  <br />
                  <span className="t-label2">
                    อยู่ที่จุดที่ {current.index + 1} ของเส้นทาง
                  </span>
                </div>
              )}

              {/* ---- ปุ่มซ่อม ---- */}
              <div className="pe-grid2">
                <Btn
                  tone="btn-soft"
                  onClick={() => fix('round')}
                  disabled={feasible.round && !feasible.round.ok}
                  title={feasible.round && !feasible.round.ok ? feasible.round.reason : 'ใส่ส่วนโค้งแทนหัวมุม'}
                >
                  <CornerUpLeft size={16} /> ปัดมุมให้มน
                </Btn>
                <Btn
                  tone="btn-soft"
                  onClick={() => fix('loop')}
                  disabled={feasible.loop && !feasible.loop.ok}
                  title={feasible.loop && !feasible.loop.ok ? feasible.loop.reason : 'ตัดช่วงสั้น ๆ แล้วต่อด้วยวงเลี้ยว'}
                >
                  <RotateCcw size={16} /> ตีวงกลับ
                </Btn>
                {/*
                  ไม่มีปุ่มลบตรงนี้แล้ว — ย้ายไปอยู่กับ "จุดที่เลือก" ข้างล่างที่เดียว
                  เดิมมีปุ่มลบสองที่ที่ทำงานคนละแบบ ซึ่งสับสนโดยไม่จำเป็น
                */}
                <Btn
                  onClick={() => showPreview(preview ? null : 'round')}
                  title="วาดเส้นที่จะได้เป็นเส้นประให้ดูก่อน"
                  style={{ gridColumn: '1 / -1' }}
                >
                  <Eye size={16} /> {preview ? 'ปิดตัวอย่าง' : 'ดูก่อนใช้'}
                </Btn>
              </div>

              {/*
                ปุ่ม "ดูก่อนใช้" เริ่มจากแบบปัดมุม กดสลับดูแบบอื่นได้จากตรงนี้
                เพราะผู้ใช้อยากเทียบว่าสองแบบต่างกันยังไงก่อนตัดสินใจ
              */}
              {preview && (
                <div className="seg" role="group" aria-label="ตัวอย่างการซ่อม" style={{ marginTop: 8 }}>
                  <button type="button" className={preview && preview.kind === 'round' ? 'is-on' : ''} onClick={() => showPreview('round')}
                    disabled={feasible.round && !feasible.round.ok}>ตัวอย่าง: ปัดมุม</button>
                  <button type="button" className={preview && preview.kind === 'loop' ? 'is-on' : ''} onClick={() => showPreview('loop')}
                    disabled={feasible.loop && !feasible.loop.ok}>ตัวอย่าง: ตีวง</button>
                </div>
              )}
            </>
          ) : (
            <p className="ios-hint t-green" style={{ fontSize: 13 }}>
              {busy ? 'กำลังตรวจเส้นทาง…' : 'ไม่มีจุดที่เกินเกณฑ์แล้ว'}
            </p>
          )}

          {message && (
            <div className="pe-message t-orange">
              <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{message}</span>
            </div>
          )}

          {/* ---- จุดที่เลือก: ปุ่มจัดการแบบชัดเจน ---- */}
          <div className="pe-picked">
            <div className="pe-picked-head">
              <b>จุดที่เลือก</b>
              <span className="t-label2">
                {pickedInfo ? `จุดที่ ${pickedInfo.index + 1}` : 'ยังไม่ได้เลือก'}
              </span>
            </div>

            {!pickedInfo && (
              <p className="ios-hint" style={{ marginBottom: 8 }}>
                คลิกหมุดเขียวบนแผนที่ หรือกดปุ่ม ◀ ▶ ข้างล่างเพื่อไล่ทีละจุด
              </p>
            )}

            {pickedInfo && (
              <div className="fold-box" style={{ marginBottom: 8 }}>
                มุมที่จุดนี้ <b className={pickedInfo.turnDeg > pivotAngleDeg ? 't-orange' : 't-green'}>{f0(pickedInfo.turnDeg)}°</b>
                {' · '}ขาก่อนหน้า {f2(pickedInfo.legBefore)} ม. · ขาถัดไป {f2(pickedInfo.legAfter)} ม.
              </div>
            )}

            {/* เลื่อนทีละจุดตามลำดับเส้นทาง */}
            <div className="pe-nav">
              <Btn onClick={() => pickStep(-1)} title="จุดก่อนหน้าบนเส้นทาง" style={{ flex: 1 }}>
                <ChevronLeft size={16} /> จุดก่อน
              </Btn>
              <Btn onClick={flyToPicked} disabled={!pickedInfo} title="เลื่อนแผนที่ไปที่จุดนี้">
                <Crosshair size={16} />
              </Btn>
              <Btn onClick={() => pickStep(1)} title="จุดถัดไปบนเส้นทาง" style={{ flex: 1 }}>
                จุดถัดไป <ChevronRight size={16} />
              </Btn>
            </div>

            {/* ปุ่มจัดการจุด */}
            <div className="pe-grid2">
              <Btn onClick={() => insertNear('before')} disabled={!pickedInfo}
                title="แทรกจุดใหม่กึ่งกลางระหว่างจุดนี้กับจุดก่อนหน้า">
                <Plus size={16} /> แทรกก่อนจุดนี้
              </Btn>
              <Btn onClick={() => insertNear('after')} disabled={!pickedInfo}
                title="แทรกจุดใหม่กึ่งกลางระหว่างจุดนี้กับจุดถัดไป">
                <Plus size={16} /> แทรกหลังจุดนี้
              </Btn>
            </div>
            <Btn onClick={deletePicked} disabled={!pickedInfo} tone="btn-red"
              title="ลบจุดที่เลือก แล้วลากเส้นตรงเชื่อมจุดข้าง ๆ"
              style={{ width: '100%', marginTop: 8 }}>
              <Trash2 size={16} /> ลบจุดที่เลือก
            </Btn>

            {/* ---- ขยับแบบละเอียด ---- */}
            <div className="pe-sub">ขยับจุดแบบละเอียด</div>
            <div className="seg" role="group" aria-label="ระยะขยับต่อครั้ง">
              {STEPS.map((v) => (
                <button
                  key={v}
                  type="button"
                  className={stepM === v ? 'is-on' : ''}
                  aria-pressed={stepM === v}
                  onClick={() => setStepM(v)}
                >
                  {v} ม.
                </button>
              ))}
            </div>
            {/*
              ปุ่มลูกศรจำเป็นจริง ๆ ไม่ใช่ของเล่น
              ที่ซูมสูงสุด 1 พิกเซล = ราว 3 ซม. การลากด้วยเมาส์จึงคุมระดับ 10 ซม. ไม่ไหว
              แต่หน้างานต้องการความละเอียดขนาดนั้น (เลี่ยงต้นไม้ที่ยังไม่ได้วาด)
            */}
            <div className="pe-pad">
              <span />
              <Btn onClick={() => nudgePicked(0, 1)} disabled={!pickedInfo} title="ขยับขึ้นเหนือ"><ArrowUp size={16} /></Btn>
              <span />
              <Btn onClick={() => nudgePicked(-1, 0)} disabled={!pickedInfo} title="ขยับไปตะวันตก"><ArrowLeft size={16} /></Btn>
              <span className="pe-pad-step t-label2">
                {stepM} ม.
              </span>
              <Btn onClick={() => nudgePicked(1, 0)} disabled={!pickedInfo} title="ขยับไปตะวันออก"><ArrowRight size={16} /></Btn>
              <span />
              <Btn onClick={() => nudgePicked(0, -1)} disabled={!pickedInfo} title="ขยับลงใต้"><ArrowDown size={16} /></Btn>
              <span />
            </div>
          </div>

          {/* ---- ย้อนกลับ ---- */}
          <div className="pe-grid3">
            <Btn onClick={undo} disabled={!canUndo} title="ย้อนการแก้ล่าสุด">
              <Undo2 size={16} /> ย้อน
            </Btn>
            <Btn onClick={redo} disabled={!canRedo} title="ทำซ้ำ">
              <Redo2 size={16} /> ทำซ้ำ
            </Btn>
            <Btn onClick={reset} disabled={!canReset} title="กลับไปเส้นทางตอนเปิดโหมดแก้ไข">
              <Pencil size={16} /> เริ่มใหม่
            </Btn>
          </div>
        </div>
      )}
    </>
  );
}

export default PathEditSection;
