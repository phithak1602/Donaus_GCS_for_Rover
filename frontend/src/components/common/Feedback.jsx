// ==========================================
// องค์ประกอบแจ้งสถานะ: spinner, toast, error boundary
// ==========================================
import React from 'react';
import { Activity, Radio, ShieldAlert } from 'lucide-react';

export function LoadingOverlay({ show, title, detail }) {
  if (!show) return null;
  return (
    <div className="loading-overlay">
      <div className="spinner"></div>
      <h2 style={{ color: 'var(--accent-green)', marginBottom: '8px' }}>{title}</h2>
      <p style={{ color: 'var(--text-secondary)' }}>{detail}</p>
    </div>
  );
}

const TOAST_MS = 6000;

/**
 * แถบข้อความลอยมุมล่างขวา แสดง 6 วินาทีแล้วหาย
 *
 * แก้บั๊กเดิม 2 จุด
 *  1. เดิมกรองด้วย `Date.now() - msg.id < 5000` แต่ `id` เป็นเลขลำดับ (1, 2, 3...)
 *     ไม่ใช่เวลา ทำให้ผลลัพธ์เป็นค่ามหาศาลเสมอ -> ไม่เคยมี toast ขึ้นเลย
 *     ตอนนี้ใช้ `timestamp` (epoch วินาที) ที่ backend ส่งมาจริง
 *  2. เดิมไม่มีตัวจับเวลา ทำให้ toast ค้างจนกว่าจะมี re-render อื่นมาเตะ
 */
export function Toasts({ messages }) {
  const [, setTick] = React.useState(0);

  const toasts = messages.filter((m) => m.isToast);
  const newest = toasts.length > 0 ? Math.max(...toasts.map((m) => m.timestamp || 0)) : 0;

  React.useEffect(() => {
    if (toasts.length === 0) return undefined;
    const timer = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(timer);
  }, [toasts.length, newest]);

  const now = Date.now();
  const visible = toasts.filter((m) => now - (m.timestamp || 0) * 1000 < TOAST_MS);

  return (
    <div
      style={{
        position: 'fixed',
        bottom: '80px',
        left: '16px',
        right: '16px',
        zIndex: 9999,
        display: 'flex',
        flexDirection: 'column-reverse',
        gap: '8px',
        pointerEvents: 'none',
        alignItems: 'flex-end',
      }}
    >
      {visible.map((msg) => {
        const isError = msg.severity <= 4;
        const accent = isError ? 'var(--accent-red)' : 'var(--accent-blue)';
        return (
          <div
            key={msg.id}
            style={{
              background: 'rgba(20, 25, 30, 0.95)',
              borderLeft: `4px solid ${accent}`,
              padding: '12px 16px',
              borderRadius: '8px',
              color: 'white',
              fontSize: '0.9rem',
              boxShadow: '0 4px 12px rgba(0,0,0,0.5)',
              maxWidth: '350px',
              width: '100%',
              backdropFilter: 'blur(10px)',
              pointerEvents: 'auto',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
              {isError ? <ShieldAlert size={16} color={accent} /> : <Radio size={16} color={accent} />}
              <span style={{ fontWeight: 600, color: accent }}>
                {isError ? 'System Alert' : 'System Message'}
              </span>
            </div>
            <div style={{ color: 'white' }}>{msg.text}</div>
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
      <div className="connection-modal-overlay" style={{ zIndex: 9999, pointerEvents: 'auto' }}>
        <div className="connection-modal" style={{ textAlign: 'center', maxWidth: '460px', width: '90%' }}>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '14px', color: 'var(--accent-red)' }}>
            <ShieldAlert size={46} />
          </div>
          <h3 style={{ fontSize: '1.15rem', marginBottom: '10px', color: 'var(--accent-red)' }}>
            {label}ไม่สำเร็จ
          </h3>
          <p style={{ color: 'var(--text-primary)', fontSize: '0.9rem', lineHeight: 1.7, marginBottom: '14px' }}>
            {failMessage || 'ไม่ทราบสาเหตุ'}
          </p>
          {total > 0 && (
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginBottom: '14px' }}>
              ส่งไปได้ {current} / {total} จุด
            </p>
          )}
          <button
            className="donaus-btn"
            onClick={async () => {
              setDismissed(true);
              // ล้างสถานะฝั่งเซิร์ฟเวอร์ด้วย ไม่งั้นรีเฟรชหน้าแล้วกล่องจะกลับมา
              try {
                await onCancel();
              } catch (e) {
                /* ปิดกล่องได้อยู่แล้ว */
              }
            }}
            style={{ width: '100%', padding: '10px' }}
          >
            ปิดหน้าต่างนี้
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="connection-modal-overlay" style={{ zIndex: 9999, pointerEvents: 'auto' }}>
      <div className="connection-modal" style={{ textAlign: 'center', maxWidth: '420px', width: '90%' }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '15px', color: 'var(--accent-blue)' }}>
          <Activity size={48} className="spin-slow" />
        </div>
        <h3 style={{ fontSize: '1.2rem', marginBottom: '10px' }}>
          {cancelling ? 'กำลังหยุดการทำงาน...' : `กำลัง${label}...`}
        </h3>
        <p style={{ color: 'var(--text-secondary)', marginBottom: '15px' }}>
          {cancelling ? 'กำลังสั่งให้บอร์ดหยุดรับข้อมูล' : 'โปรดรอสักครู่ ห้ามปิดบอร์ดหรือตัดการเชื่อมต่อ'}
          <br />
          <strong style={{ fontSize: '1.2rem', color: 'var(--text-primary)', marginTop: '5px', display: 'inline-block' }}>
            {current} / {total} จุด
          </strong>
        </p>

        <div style={{ width: '100%', height: '12px', background: 'var(--bg-lighter)', borderRadius: '6px', overflow: 'hidden' }}>
          <div
            style={{
              width: `${pct}%`,
              height: '100%',
              background: cancelling
                ? 'var(--accent-yellow)'
                : 'linear-gradient(90deg, var(--accent-blue), var(--accent-green))',
              transition: 'width 0.2s ease-out',
            }}
          />
        </div>
        <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '10px' }}>{pct}%</p>

        {stalled && (
          <p style={{ fontSize: '0.75rem', color: 'var(--accent-yellow)', marginTop: '4px' }}>
            ตัวเลขไม่ขยับมา {stalledSec} วินาที — สัญญาณอาจขาดหาย
          </p>
        )}

        <button
          className="donaus-btn danger"
          onClick={handleCancel}
          disabled={cancelling}
          style={{ marginTop: '16px', width: '100%', padding: '10px' }}
        >
          {cancelling ? 'กำลังยกเลิก...' : 'ยกเลิกการทำงาน'}
        </button>

        {(stalled || cancelling) && (
          <button
            className="donaus-btn outline"
            onClick={() => setDismissed(true)}
            style={{ marginTop: '8px', width: '100%', padding: '10px' }}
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
    <div className="connection-modal-overlay" style={{ zIndex: 10050, pointerEvents: 'auto' }}>
      <div className="connection-modal" style={{ textAlign: 'center', maxWidth: '420px', width: '90%' }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '14px', color: 'var(--accent-green)' }}>
          <Radio size={44} className="spin-slow" />
        </div>
        <h3 style={{ fontSize: '1.15rem', marginBottom: '8px' }}>
          {isConnect ? 'กำลังเชื่อมต่อบอร์ด...' : 'กำลังตัดการเชื่อมต่อ...'}
        </h3>
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginBottom: '14px', minHeight: '2.6em' }}>
          {current.text}
        </p>

        <div style={{ width: '100%', height: '8px', background: 'var(--bg-lighter)', borderRadius: '4px', overflow: 'hidden' }}>
          <div
            style={{
              width: `${pct}%`, height: '100%',
              background: 'linear-gradient(90deg, var(--accent-blue), var(--accent-green))',
              transition: 'width 0.3s linear',
            }}
          />
        </div>
        <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '10px' }}>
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
        <div style={{ color: 'white', background: '#7f1d1d', padding: '20px', height: '100vh', overflow: 'auto' }}>
          <h2>Application Crashed</h2>
          <pre>{this.state.error?.toString()}</pre>
          <pre>{this.state.info?.componentStack}</pre>
        </div>
      );
    }
    return this.props.children;
  }
}
