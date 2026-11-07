// ==========================================
// กล่องเชื่อมต่อบอร์ด Pixhawk
// ==========================================
import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Modal, Field } from '../common/Modal';

export function ConnectionModal({
  open,
  onClose,
  pixhawkConnected,
  onToggleConnection,
  comPort,
  setComPort,
  baudRate,
  setBaudRate,
  availablePorts,
  onRefreshPorts,
  error = '',
  onClearError = () => {},
}) {
  // เปลี่ยนพอร์ต/baud แล้วข้อความเดิมไม่ตรงกับสิ่งที่จะลองแล้ว ล้างทิ้ง
  const pick = (setter) => (e) => {
    setter(e.target.value);
    onClearError();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="เชื่อมต่อ Pixhawk"
      maxWidth={440}
    >
      <Field label="พอร์ตเชื่อมต่อ (COM Port)" htmlFor="conn-port">
        <div className="modal-row">
          <select
            id="conn-port"
            className="ios-input"
            value={comPort}
            onChange={pick(setComPort)}
          >
            {availablePorts.length > 0 ? (
              availablePorts.map((p) => (
                <option key={p.device} value={p.device}>
                  {p.device} ({p.description})
                </option>
              ))
            ) : (
              <option value="">กำลังค้นหาพอร์ต...</option>
            )}
          </select>
          <button
            type="button"
            className="icon-btn"
            onClick={onRefreshPorts}
            title="ค้นหาพอร์ต"
            aria-label="ค้นหาพอร์ตใหม่"
          >
            <RefreshCw size={18} className="sw-2" />
          </button>
        </div>
      </Field>

      <Field label="Baud Rate" htmlFor="conn-baud" style={{ marginTop: 16 }}>
        <select
          id="conn-baud"
          className="ios-input"
          value={baudRate}
          onChange={pick(setBaudRate)}
        >
          <option value="57600">57600 (Telemetry)</option>
          <option value="115200">115200 (USB)</option>
          <option value="230400">230400</option>
          <option value="921600">921600</option>
        </select>
      </Field>

      {error && (
        <div className="callout is-red conn-error" role="alert">
          <div className="callout-title conn-error-title">
            <AlertTriangle size={16} className="sw-2" aria-hidden="true" />
            {pixhawkConnected ? 'ตัดการเชื่อมต่อไม่สำเร็จ' : 'เชื่อมต่อไม่สำเร็จ'}
          </div>
          <div className="conn-error-text">{error}</div>
          {!pixhawkConnected && (
            <ul className="conn-error-hints">
              <li>ตรวจว่าเลือกพอร์ตถูกตัว และ baud ตรงกับอุปกรณ์ (วิทยุ 57600 · สาย USB 115200)</li>
              <li>ตรวจว่าเปิดบอร์ดแล้ว และวิทยุสองฝั่งจับคู่กันอยู่ (ไฟเขียวติดค้าง)</li>
              <li>ถ้า Mission Planner เปิดพอร์ตเดียวกันอยู่ ให้ตัดการเชื่อมต่อฝั่งนั้นก่อน</li>
            </ul>
          )}
        </div>
      )}

      {/* ปิดหน้าต่างเมื่อสำเร็จเท่านั้น (App เป็นคนสั่ง) ไม่สำเร็จจะค้างไว้พร้อมเหตุผลด้านบน */}
      <button
        type="button"
        className={`btn btn-lg btn-block ${pixhawkConnected ? 'btn-red' : 'btn-primary'}`}
        onClick={onToggleConnection}
        style={{ marginTop: error ? 14 : 22, fontSize: 17 }}
      >
        {pixhawkConnected ? 'ตัดการเชื่อมต่อ (Disconnect)' : 'เชื่อมต่อบอร์ด'}
      </button>
      <p className="modal-note">
        {pixhawkConnected
          ? 'บอร์ดเชื่อมต่ออยู่ กดปุ่มด้านบนเพื่อตัดการเชื่อมต่อ'
          : 'เลือกพอร์ตที่บอร์ดต่ออยู่ แล้วกดเชื่อมต่อ'}
      </p>
    </Modal>
  );
}

export default ConnectionModal;
