// ==========================================
// องค์ประกอบแจ้งสถานะ: spinner, toast, error boundary
// ==========================================
import React from 'react';
import { Activity, Radio, ShieldAlert, X } from 'lucide-react';

export function LoadingOverlay({ show, title, detail }) {
  if (!show) return null;
  return (
    <div className="loading-overlay" role="status" aria-live="polite">
      <div className="loading-card">
        <div className="spinner"></div>
        <h2 className="loading-title">{title}</h2>
        <p className="loading-detail">{detail}</p>
      </div>
    </div>
  );
}

const TOAST_MS = 6000;
/** ข้อความวิกฤติ (เช่น สั่ง HOLD ไม่สำเร็จ) ค้างนานกว่า จะได้ไม่พลาด */
const TOAST_CRITICAL_MS = 12000;
const toastMs = (m) => ((m.severity ?? 6) <= 2 ? TOAST_CRITICAL_MS : TOAST_MS);
/** โชว์พร้อมกันไม่เกินนี้ (ใหม่สุดอยู่ล่าง) */
const TOAST_MAX = 4;
const pageVisible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';

/**
 * แถบข้อความลอยมุมล่างขวา แสดง 6 วินาที (วิกฤติ 12 วินาที) แล้วหาย
 *
 * เริ่มนับเวลาเมื่อ "ผู้ใช้มองเห็นได้" เท่านั้น
 * --------------------------------------------
 * ตอนสลับไปหน้าต่างอื่น (เช่น Mission Planner) เบราว์เซอร์ชะลอตัวจับเวลาของแท็บนี้
 * ของเดิมจึงมี toast ค้างไม่ยอมปิดตอนกลับมา และ toast ที่มาระหว่างไม่อยู่ก็หมดเวลาไปก่อน
 * ผู้ใช้ไม่เคยเห็น  ตอนนี้: ข้อความที่มาตอนหน้าเว็บถูกซ่อนจะรอจนกลับมาแล้วค่อยนับ
 * และกลับมาเมื่อไรอันที่หมดเวลาแล้วปิดทันที  มีปุ่มปิดเองได้ด้วย
 */
export function Toasts({ toasts = [], onDismiss = () => {} }) {
  const [, setTick] = React.useState(0);
  const [visibleDoc, setVisibleDoc] = React.useState(pageVisible);
  // `${key}#${rev}` -> เวลาที่เริ่มให้ผู้ใช้เห็น
  const shownAt = React.useRef(new Map());

  React.useEffect(() => {
    const onVis = () => {
      setVisibleDoc(pageVisible());
      setTick((t) => t + 1);
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('focus', onVis);
    };
  }, []);

  React.useEffect(() => {
    if (toasts.length === 0) return undefined;
    const timer = setInterval(() => setTick((t) => t + 1), 500);
    return () => clearInterval(timer);
  }, [toasts.length]);

  // จดเวลาเริ่มเห็น + ปิดอันที่หมดเวลา (ทำหลังวาดเสร็จทุกครั้ง)
  React.useEffect(() => {
    const now = Date.now();
    const live = new Set();
    toasts.slice(-TOAST_MAX).forEach((t) => {
      const id = `${t.key}#${t.rev}`;
      live.add(id);
      if (!shownAt.current.has(id) && visibleDoc) shownAt.current.set(id, now);
      const at = shownAt.current.get(id);
      if (at != null && now - at >= toastMs(t)) onDismiss(t.key, t.rev);
    });
    [...shownAt.current.keys()].forEach((id) => {
      if (!live.has(id)) shownAt.current.delete(id);
    });
  });

  const shown = toasts.slice(-TOAST_MAX);
  return (
    <div className="toast-stack" aria-live="polite">
      {shown.map((t) => {
        const isError = t.severity <= 4;
        return (
          <div
            key={t.key}
            className={`toast glass${isError ? ' is-error' : ''}`}
            role={isError ? 'alert' : 'status'}
            data-key={t.key}
            data-rev={t.rev}
          >
            <div className="toast-head">
              {isError ? <ShieldAlert size={16} /> : <Radio size={16} />}
              <span className="toast-title">
                {t.severity <= 2 ? 'แจ้งเตือนสำคัญ' : isError ? 'แจ้งเตือนจากระบบ' : 'ข้อความจากระบบ'}
              </span>
              {t.count > 1 && <span className="toast-count tnum">×{t.count}</span>}
              <button type="button" className="toast-close" onClick={() => onDismiss(t.key)} aria-label="ปิดการแจ้งเตือน">
                <X size={14} className="sw-2" />
              </button>
            </div>
            <div className="toast-text">{t.text}</div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * กล่องแสดงความคืบหน้าตอนอัปโหลด/ดาวน์โหลดภารกิจ
 *
 * กล่องนี้บังทั้งหน้าจอ (pointerEvents: auto) ถ้าสถานะฝั่ง backend ค้าง
 * ผู้ใช้จะกดอะไรไม่ได้เลยทั้งหน้า จึงต้องมีทางออกเสมอ:
 *   - ปุ่ม "ยกเลิกการทำงาน" ที่รอผลจริงและบอกสถานะ
 *   - ตัวจับเวลาเฝ้าดู ถ้าตัวเลขไม่ขยับเกิน 20 วินาที จะมีปุ่ม "ปิดหน้าต่างนี้" ให้กด
 */
export function MissionProgressModal({ progress, onCancel }) {
  const [cancelling, setCancelling] = React.useState(false);
  const [dismissed, setDismissed] = React.useState(false);
  const [stalledSec, setStalledSec] = React.useState(0);

  const type = progress?.type || null;
  const current = progress?.current ?? 0;
  const total = progress?.total ?? 0;
  // งานล้มเหลว: ค้างกล่องไว้พร้อมเหตุผล ไม่ใช่หายไปเฉย ๆ
  const failed = !!progress?.failed;
  const failMessage = progress?.message || '';

  // รีเซ็ตสถานะภายในเมื่อเริ่มงานใหม่ / งานจบ
  React.useEffect(() => {
    if (!type) {
      setCancelling(false);
      setDismissed(false);
      setStalledSec(0);
    }
  }, [type]);

  // เริ่มงานใหม่ = ต้องเปิดกล่องอีกครั้งเสมอ
  React.useEffect(() => {
    if (type && !failed) setDismissed(false);
  }, [type, failed, total]);

  // นับเวลาที่ตัวเลขไม่ขยับ
  React.useEffect(() => setStalledSec(0), [type, current, total]);

  React.useEffect(() => {
    if (!type || dismissed || failed) return undefined;
    const timer = setInterval(() => setStalledSec((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [type, dismissed, failed, current]);

  if (!type || dismissed) return null;

  const pct = Math.round((current / Math.max(1, total)) * 100);
  const stalled = !failed && stalledSec >= 20;

  const handleCancel = async () => {
    setCancelling(true);
    try {
      await onCancel();
    } catch (e) {
      /* ปุ่มปิดฉุกเฉินยังใช้ได้อยู่ */
    }
  };

  const label = type === 'upload' ? 'อัปโหลดภารกิจขึ้นรถ' : 'ดึงภารกิจจากรถ';

  // ---- สถานะล้มเหลว ----
  if (failed) {
    return (
      <div className="connection-modal-overlay" style={{ zIndex: 9999 }}>
        <div className="connection-modal" role="alertdialog" aria-modal="true" aria-labelledby="mission-fail-title">
          <div className="dialog-icon t-red">
            <ShieldAlert size={40} />
          </div>
          <h3 id="mission-fail-title" className="dialog-title t-red">
            {label}ไม่สำเร็จ
          </h3>
          <p className="dialog-text">
            {failMessage || 'ไม่ทราบสาเหตุ'}
          </p>
          {total > 0 && (
            <p className="dialog-sub tnum">
              ส่งไปได้ {current} / {total} จุด
            </p>
          )}
          <button
            className="btn btn-lg btn-block"
            onClick={async () => {
              setDismissed(true);
              // ล้างสถานะฝั่งเซิร์ฟเวอร์ด้วย ไม่งั้นรีเฟรชหน้าแล้วกล่องจะกลับมา
              try {
                await onCancel();
              } catch (e) {
                /* ปิดกล่องได้อยู่แล้ว */
              }
            }}
          >
            ปิดหน้าต่างนี้
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="connection-modal-overlay" style={{ zIndex: 9999 }}>
      <div className="connection-modal" role="dialog" aria-modal="true" aria-labelledby="mission-progress-title">
        <div className="dialog-icon t-tint">
          <Activity size={44} className="spin-slow" />
        </div>
        <h3 id="mission-progress-title" className="dialog-title">
          {cancelling ? 'กำลังหยุดการทำงาน...' : `กำลัง${label}...`}
        </h3>
        <p className="dialog-sub">
          {cancelling ? 'กำลังสั่งให้บอร์ดหยุดรับข้อมูล' : 'โปรดรอสักครู่ ห้ามปิดบอร์ดหรือตัดการเชื่อมต่อ'}
        </p>
        <p className="dialog-count tnum">
          {current} / {total} จุด
        </p>

        <div className="progress dialog-progress">
          <span
            style={{
              width: `${pct}%`,
              background: cancelling ? 'var(--orange)' : 'var(--tint-fill)',
              transition: 'width 0.2s ease-out',
            }}
          />
        </div>
        <p className="dialog-sub tnum">{pct}%</p>

        {stalled && (
          <p className="dialog-warn">
            ตัวเลขไม่ขยับมา {stalledSec} วินาที — สัญญาณอาจขาดหาย
          </p>
        )}

        <button
          className="btn btn-red btn-lg btn-block dialog-action"
          onClick={handleCancel}
          disabled={cancelling}
        >
          {cancelling ? 'กำลังยกเลิก...' : 'ยกเลิกการทำงาน'}
        </button>

        {(stalled || cancelling) && (
          <button
            className="btn btn-tint btn-lg btn-block"
            onClick={() => setDismissed(true)}
            style={{ marginTop: 8 }}
          >
            ปิดหน้าต่างนี้ (ใช้งานหน้าจอต่อ)
          </button>
        )}
      </div>
    </div>
  );
}


export function ConnectingModal({ info }) {
  const [elapsed, setElapsed] = React.useState(0);

  React.useEffect(() => {
    if (!info) {
      setElapsed(0);
      return undefined;
    }
    const t0 = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - t0) / 1000)), 250);
    return () => clearInterval(timer);
  }, [info]);

  if (!info) return null;

  const isConnect = info.mode === 'connect';
  // ขั้นตอนคร่าว ๆ ตามเวลาที่ผ่านไป ให้ผู้ใช้เห็นว่าระบบยังเดินอยู่
  const steps = isConnect
    ? [
        { at: 0, text: `เปิดพอร์ต ${info.port} ที่ ${info.baud} baud` },
        { at: 2, text: 'รอสัญญาณ heartbeat จากบอร์ด...' },
        { at: 8, text: 'ยังรออยู่ — ตรวจสอบว่าเปิดบอร์ดและวิทยุเชื่อมกันแล้ว' },
        { at: 16, text: 'ใกล้หมดเวลารอ (สูงสุด 40 วินาที)' },
      ]
    : [{ at: 0, text: 'กำลังปิดพอร์ตและหยุดงานที่ค้างอยู่' }];

  const current = [...steps].reverse().find((s) => elapsed >= s.at) || steps[0];
  const pct = isConnect ? Math.min(95, (elapsed / 20) * 100) : Math.min(95, (elapsed / 4) * 100);

  return (
    <div className="connection-modal-overlay" style={{ zIndex: 10050 }}>
      <div className="connection-modal" role="dialog" aria-modal="true" aria-labelledby="connecting-title">
        <div className="dialog-icon t-tint">
          <Radio size={40} className="spin-slow" />
        </div>
        <h3 id="connecting-title" className="dialog-title">
          {isConnect ? 'กำลังเชื่อมต่อบอร์ด...' : 'กำลังตัดการเชื่อมต่อ...'}
        </h3>
        <p className="dialog-sub" style={{ minHeight: '2.8em' }}>
          {current.text}
        </p>

        <div className="progress dialog-progress">
          <span
            style={{
              width: `${pct}%`,
              background: 'var(--tint-fill)',
              transition: 'width 0.3s linear',
            }}
          />
        </div>
        <p className="dialog-sub tnum">
          ผ่านไป {elapsed} วินาที
        </p>
      </div>
    </div>
  );
}


export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null, info: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, info) {
    console.error('ErrorBoundary caught an error', error, info);
    this.setState({ info });
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="crash-screen">
          <h2>Application Crashed</h2>
          <pre>{this.state.error?.toString()}</pre>
          <pre>{this.state.info?.componentStack}</pre>
        </div>
      );
    }
    return this.props.children;
  }
}
