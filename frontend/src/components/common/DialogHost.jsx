// ==========================================
// ตัวแสดงกล่องข้อความของเว็บ (appAlert / appConfirm) — วางครั้งเดียวใน App
// ==========================================
//
// หน้าตาแบบกล่องแจ้งเตือนของ iOS ใช้สีจากธีม (สว่าง/มืด) ชุดเดียวกับทั้งเว็บ
//   * ไอคอนตามประเภท (สำเร็จ / ผิดพลาด / ระวัง / ข้อมูล)
//   * หัวเรื่อง + รายละเอียด (ขึ้นบรรทัดใหม่ตามข้อความเดิม)
//   * Esc = ยกเลิก · Enter = กดปุ่มที่โฟกัสอยู่ · Tab วนอยู่ในกล่อง
//   * มีหลายกล่องพร้อมกัน แสดงทีละกล่องตามลำดับ
import React from 'react';
import { AlertTriangle, CheckCircle2, Info, ShieldAlert } from 'lucide-react';
import { bindDialogHost } from '../../lib/dialog';

const ICONS = {
  success: { Icon: CheckCircle2, cls: 't-green' },
  error: { Icon: ShieldAlert, cls: 't-red' },
  warning: { Icon: AlertTriangle, cls: 't-orange' },
  info: { Icon: Info, cls: 't-tint' },
};

/** "หัวเรื่อง\n\nรายละเอียด" -> { title, body } (ถ้าไม่ได้ส่ง title มาเอง) */
function splitMessage(message, title) {
  if (title) return { title, body: message };
  const i = message.indexOf('\n\n');
  if (i > 0 && i <= 90) return { title: message.slice(0, i), body: message.slice(i + 2) };
  if (!message.includes('\n') && message.length <= 70) return { title: message, body: '' };
  return { title: '', body: message };
}

/** เดาประเภทจากข้อความ เมื่อผู้เรียกไม่ได้บอก (เพื่อเลือกไอคอน) */
function guessTone(req) {
  if (req.tone) return req.tone;
  if (req.danger) return 'warning';
  const t = req.message;
  if (/ล้มเหลว|ไม่สำเร็จ|ผิดพลาด|ไม่ถูกต้อง|ไม่สามารถ|Error|ไม่พบ/.test(t)) return 'error';
  if (/เรียบร้อย|สำเร็จ/.test(t)) return 'success';
  if (req.kind === 'confirm' || /คำเตือน|กรุณา|ยังไม่/.test(t)) return 'warning';
  return 'info';
}

export default function DialogHost() {
  const [queue, setQueue] = React.useState([]);
  const boxRef = React.useRef(null);
  const current = queue[0] || null;

  React.useEffect(() => bindDialogHost((req) => setQueue((q) => [...q, req])), []);

  const close = React.useCallback((value) => {
    setQueue((q) => {
      if (q.length === 0) return q;
      q[0].resolve(value);
      return q.slice(1);
    });
  }, []);

  // โฟกัสปุ่มเริ่มต้นทุกครั้งที่ขึ้นกล่องใหม่ และคืนโฟกัสเดิมตอนปิด
  React.useEffect(() => {
    if (!current) return undefined;
    const prev = document.activeElement;
    const box = boxRef.current;
    const first = box?.querySelector('[data-autofocus]') || box?.querySelector('button');
    first?.focus();
    return () => {
      if (prev && typeof prev.focus === 'function' && document.contains(prev)) prev.focus();
    };
  }, [current]);

  if (!current) return null;

  const isConfirm = current.kind === 'confirm';
  const tone = guessTone(current);
  const look = ICONS[tone] || ICONS.info;
  const Icon = look.Icon;
  const cls = look.cls;
  const { title, body } = splitMessage(current.message, current.title);
  const long = body.length > 140 || (body.match(/\n/g) || []).length >= 3;
  const cancel = () => close(isConfirm ? false : undefined);

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      cancel();
    } else if (e.key === 'Tab') {
      // วนโฟกัสอยู่ในกล่อง
      const btns = [...boxRef.current.querySelectorAll('button')];
      const i = btns.indexOf(document.activeElement);
      const next = e.shiftKey ? (i <= 0 ? btns.length - 1 : i - 1) : (i + 1) % btns.length;
      e.preventDefault();
      btns[next]?.focus();
    }
  };

  return (
    <div className="app-dialog-overlay" onKeyDown={onKeyDown}>
      <div
        ref={boxRef}
        className="app-dialog"
        role={isConfirm || tone === 'error' || tone === 'warning' ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-labelledby={title ? 'app-dialog-title' : undefined}
        aria-describedby={body ? 'app-dialog-body' : undefined}
      >
        <div className={`app-dialog-icon ${cls}`} aria-hidden="true">
          <Icon size={30} className="sw-2" />
        </div>
        {title && <h3 id="app-dialog-title" className="app-dialog-title">{title}</h3>}
        {body && (
          <div id="app-dialog-body" className={`app-dialog-body${long ? ' is-long' : ''}`}>
            {body}
          </div>
        )}
        <div className={`app-dialog-actions${isConfirm ? ' is-two' : ''}`}>
          {isConfirm && (
            <button
              type="button"
              className="btn btn-soft btn-lg"
              onClick={() => close(false)}
              {...(current.danger ? { 'data-autofocus': true } : {})}
            >
              {current.cancelLabel || 'ยกเลิก'}
            </button>
          )}
          <button
            type="button"
            className={`btn btn-lg ${current.danger ? 'btn-red' : 'btn-primary'}`}
            onClick={() => close(isConfirm ? true : undefined)}
            {...(!current.danger ? { 'data-autofocus': true } : {})}
          >
            {current.okLabel || 'ตกลง'}
          </button>
        </div>
        {queue.length > 1 && <div className="app-dialog-more">ยังมีอีก {queue.length - 1} ข้อความ</div>}
      </div>
    </div>
  );
}
