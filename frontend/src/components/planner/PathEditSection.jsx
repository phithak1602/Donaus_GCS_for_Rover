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

const Btn = ({ onClick, disabled, title, children, tone = 'outline', style = {} }) => (
  <button
    type="button"
    className={`donaus-btn ${tone}`}
    onClick={onClick}
    disabled={disabled}
    title={title}
    style={{ padding: '7px 8px', fontSize: '0.72rem', ...style }}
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
      <label style={{
        display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer',
        fontSize: '0.72rem', lineHeight: 1.5, marginBottom: 10,
      }}>
        <input
          type="checkbox" checked={enabled} style={{ marginTop: 3 }}
          onChange={(e) => setEnabled(e.target.checked)}
        />
        <span>
          <b>เปิดโหมดแก้ไขเส้นทาง</b>
          <InfoTip label="แก้ไขเส้นทางเอง">
            คลิกหมุดเขียวบนแผนที่เพื่อ<b>เลือกจุด</b> แล้วใช้ปุ่มด้านล่างจัดการจุดนั้น
            <br /><br />ลากหมุดเอาก็ได้ · คลิกขวาที่หมุดเพื่อลบ · คลิกจุดจาง ๆ กลางช่วงเพื่อแทรกจุดใหม่
            <br /><br />หมุดจะขึ้นเฉพาะจุดที่อยู่ในจอ ซูมเข้าไปตรงไหนก็แก้ตรงนั้นได้
          </InfoTip>
        </span>
      </label>

      {!enabled && (
        <div style={{ fontSize: '0.66rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          เปิดแล้วระบบจะชี้ให้เห็นทุกมุมที่รถต้องหยุดหมุน
          {jackknifeDeg ? ' และทุกจุดที่พ่วงพับเกินขีด' : ''}
          {' '}พร้อมปุ่มซ่อมทีละจุด
        </div>
      )}

      {enabled && (
        <>
          {/* ---- สรุปทั้งเส้นทาง ---- */}
          <div style={{
            display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between',
            background: 'rgba(0,0,0,0.25)', borderRadius: 8, padding: '8px 10px', marginBottom: 8,
          }}>
            <span style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>
              จุดที่เกินเกณฑ์
            </span>
            <span style={{
              fontSize: '1.1rem', fontWeight: 700,
              color: problems.length ? 'var(--accent-yellow)' : 'var(--accent-green)',
            }}>
              {busy ? '…' : `${problems.length} จุด`}
            </span>
          </div>

          <div style={{ fontSize: '0.64rem', color: 'var(--text-secondary)', lineHeight: 1.6, marginBottom: 10 }}>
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
          </div>

          {/* ---- เดินดูทีละจุด ---- */}
          {problems.length > 0 ? (
            <>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 8 }}>
                <Btn onClick={prev} title="จุดก่อนหน้า"><ChevronLeft size={14} /></Btn>
                <div style={{ flex: 1, textAlign: 'center', fontSize: '0.72rem' }}>
                  จุดที่ <b>{cursor + 1}</b> จาก {problems.length}
                </div>
                <Btn onClick={next} title="จุดถัดไป"><ChevronRight size={14} /></Btn>
              </div>

              {current && (
                <div style={{
                  border: `1px solid ${current.kind === 'jackknife' ? 'rgba(255,51,51,0.5)' : 'rgba(255,196,0,0.5)'}`,
                  background: current.kind === 'jackknife' ? 'rgba(255,51,51,0.1)' : 'rgba(255,196,0,0.08)',
                  borderRadius: 8, padding: 8, marginBottom: 8, fontSize: '0.72rem', lineHeight: 1.6,
                }}>
                  <b>
                    {current.kind === 'jackknife'
                      ? `พ่วงพับ ${f0(current.deg)}° — ชนตัวรถ`
                      : `รถหยุดหมุนอยู่กับที่ ${f0(current.deg)}°`}
                  </b>
                  {current.kind === 'pivot' && current.hitchDeg > 0 && (
                    <><br />ตอนหมุน พ่วงพับ {f0(current.hitchDeg)}°</>
                  )}
                  <br />
                  <span style={{ color: 'var(--text-secondary)' }}>
                    อยู่ที่จุดที่ {current.index + 1} ของเส้นทาง
                  </span>
                </div>
              )}

              {/* ---- ปุ่มซ่อม ---- */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginBottom: 6 }}>
                <Btn
                  tone="primary"
                  onClick={() => fix('round')}
                  disabled={feasible.round && !feasible.round.ok}
                  title={feasible.round && !feasible.round.ok ? feasible.round.reason : 'ใส่ส่วนโค้งแทนหัวมุม'}
                >
                  <CornerUpLeft size={13} /> ปัดมุมให้มน
                </Btn>
                <Btn
                  tone="primary"
                  onClick={() => fix('loop')}
                  disabled={feasible.loop && !feasible.loop.ok}
                  title={feasible.loop && !feasible.loop.ok ? feasible.loop.reason : 'ตัดช่วงสั้น ๆ แล้วต่อด้วยวงเลี้ยว'}
                >
                  <RotateCcw size={13} /> ตีวงกลับ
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
                  <Eye size={13} /> {preview ? 'ปิดตัวอย่าง' : 'ดูก่อนใช้'}
                </Btn>
              </div>

              {/*
                ปุ่ม "ดูก่อนใช้" เริ่มจากแบบปัดมุม กดสลับดูแบบอื่นได้จากตรงนี้
                เพราะผู้ใช้อยากเทียบว่าสองแบบต่างกันยังไงก่อนตัดสินใจ
              */}
              {preview && (
                <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
                  <Btn onClick={() => showPreview('round')} style={{ flex: 1 }}
                    disabled={feasible.round && !feasible.round.ok}>ตัวอย่าง: ปัดมุม</Btn>
                  <Btn onClick={() => showPreview('loop')} style={{ flex: 1 }}
                    disabled={feasible.loop && !feasible.loop.ok}>ตัวอย่าง: ตีวง</Btn>
                </div>
              )}
            </>
          ) : (
            <div style={{
              fontSize: '0.72rem', color: 'var(--accent-green)', marginBottom: 8, lineHeight: 1.6,
            }}>
              {busy ? 'กำลังตรวจเส้นทาง…' : 'ไม่มีจุดที่เกินเกณฑ์แล้ว'}
            </div>
          )}

          {message && (
            <div style={{
              display: 'flex', gap: 6, fontSize: '0.66rem', color: 'var(--accent-yellow)',
              marginBottom: 8, lineHeight: 1.5,
            }}>
              <AlertTriangle size={12} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{message}</span>
            </div>
          )}

          {/* ---- จุดที่เลือก: ปุ่มจัดการแบบชัดเจน ---- */}
          <div style={{
            borderTop: '1px solid rgba(255,255,255,0.12)', marginTop: 10, paddingTop: 10,
          }}>
            <div style={{
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
              fontSize: '0.72rem', marginBottom: 6,
            }}>
              <b>จุดที่เลือก</b>
              <span style={{ color: 'var(--text-secondary)', fontSize: '0.66rem' }}>
                {pickedInfo ? `จุดที่ ${pickedInfo.index + 1}` : 'ยังไม่ได้เลือก'}
              </span>
            </div>

            {!pickedInfo && (
              <div style={{ fontSize: '0.66rem', color: 'var(--text-secondary)', marginBottom: 6, lineHeight: 1.6 }}>
                คลิกหมุดเขียวบนแผนที่ หรือกดปุ่ม ◀ ▶ ข้างล่างเพื่อไล่ทีละจุด
              </div>
            )}

            {pickedInfo && (
              <div style={{
                background: 'rgba(0,0,0,0.25)', borderRadius: 8, padding: '6px 8px',
                fontSize: '0.66rem', lineHeight: 1.7, marginBottom: 6,
              }}>
                มุมที่จุดนี้ <b style={{
                  color: pickedInfo.turnDeg > pivotAngleDeg ? 'var(--accent-yellow)' : 'var(--accent-green)',
                }}>{f0(pickedInfo.turnDeg)}°</b>
                {' · '}ขาก่อนหน้า {f2(pickedInfo.legBefore)} ม. · ขาถัดไป {f2(pickedInfo.legAfter)} ม.
              </div>
            )}

            {/* เลื่อนทีละจุดตามลำดับเส้นทาง */}
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 6 }}>
              <Btn onClick={() => pickStep(-1)} title="จุดก่อนหน้าบนเส้นทาง" style={{ flex: 1 }}>
                <ChevronLeft size={13} /> จุดก่อน
              </Btn>
              <Btn onClick={flyToPicked} disabled={!pickedInfo} title="เลื่อนแผนที่ไปที่จุดนี้">
                <Crosshair size={13} />
              </Btn>
              <Btn onClick={() => pickStep(1)} title="จุดถัดไปบนเส้นทาง" style={{ flex: 1 }}>
                จุดถัดไป <ChevronRight size={13} />
              </Btn>
            </div>

            {/* ปุ่มจัดการจุด */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginBottom: 6 }}>
              <Btn onClick={() => insertNear('before')} disabled={!pickedInfo}
                title="แทรกจุดใหม่กึ่งกลางระหว่างจุดนี้กับจุดก่อนหน้า">
                <Plus size={13} /> แทรกก่อนจุดนี้
              </Btn>
              <Btn onClick={() => insertNear('after')} disabled={!pickedInfo}
                title="แทรกจุดใหม่กึ่งกลางระหว่างจุดนี้กับจุดถัดไป">
                <Plus size={13} /> แทรกหลังจุดนี้
              </Btn>
            </div>
            <Btn onClick={deletePicked} disabled={!pickedInfo} tone="danger"
              title="ลบจุดที่เลือก แล้วลากเส้นตรงเชื่อมจุดข้าง ๆ"
              style={{ width: '100%', marginBottom: 8 }}>
              <Trash2 size={13} /> ลบจุดที่เลือก
            </Btn>

            {/* ---- ขยับแบบละเอียด ---- */}
            <div style={{ fontSize: '0.68rem', marginBottom: 4 }}>
              <b>ขยับจุดแบบละเอียด</b>
            </div>
            <div style={{ display: 'flex', gap: 4, marginBottom: 6 }}>
              {STEPS.map((v) => (
                <button
                  key={v}
                  type="button"
                  className={`donaus-btn ${stepM === v ? 'primary' : 'outline'}`}
                  style={{ flex: 1, padding: '4px 0', fontSize: '0.66rem' }}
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
            <div style={{
              display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 4,
              justifyItems: 'center', marginBottom: 4,
            }}>
              <span />
              <Btn onClick={() => nudgePicked(0, 1)} disabled={!pickedInfo} title="ขยับขึ้นเหนือ"
                style={{ width: '100%' }}><ArrowUp size={14} /></Btn>
              <span />
              <Btn onClick={() => nudgePicked(-1, 0)} disabled={!pickedInfo} title="ขยับไปตะวันตก"
                style={{ width: '100%' }}><ArrowLeft size={14} /></Btn>
              <span style={{ fontSize: '0.6rem', color: 'var(--text-secondary)', alignSelf: 'center' }}>
                {stepM} ม.
              </span>
              <Btn onClick={() => nudgePicked(1, 0)} disabled={!pickedInfo} title="ขยับไปตะวันออก"
                style={{ width: '100%' }}><ArrowRight size={14} /></Btn>
              <span />
              <Btn onClick={() => nudgePicked(0, -1)} disabled={!pickedInfo} title="ขยับลงใต้"
                style={{ width: '100%' }}><ArrowDown size={14} /></Btn>
              <span />
            </div>
          </div>

          {/* ---- ย้อนกลับ ---- */}
          <div style={{ display: 'flex', gap: 6 }}>
            <Btn onClick={undo} disabled={!canUndo} title="ย้อนการแก้ล่าสุด" style={{ flex: 1 }}>
              <Undo2 size={13} /> ย้อน
            </Btn>
            <Btn onClick={redo} disabled={!canRedo} title="ทำซ้ำ" style={{ flex: 1 }}>
              <Redo2 size={13} /> ทำซ้ำ
            </Btn>
            <Btn onClick={reset} disabled={!canReset} title="กลับไปเส้นทางตอนเปิดโหมดแก้ไข" style={{ flex: 1 }}>
              <Pencil size={13} /> เริ่มใหม่
            </Btn>
          </div>
        </>
      )}
    </>
  );
}

export default PathEditSection;
