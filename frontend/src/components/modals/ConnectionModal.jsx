// ==========================================
// กล่องเชื่อมต่อบอร์ด Pixhawk
// ==========================================
import React from 'react';
import { RefreshCw } from 'lucide-react';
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
}) {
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
            onChange={(e) => setComPort(e.target.value)}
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
          onChange={(e) => setBaudRate(e.target.value)}
        >
          <option value="57600">57600 (Telemetry)</option>
          <option value="115200">115200 (USB)</option>
          <option value="230400">230400</option>
          <option value="921600">921600</option>
        </select>
      </Field>

      <button
        type="button"
        className={`btn btn-lg btn-block ${pixhawkConnected ? 'btn-red' : 'btn-primary'}`}
        onClick={() => {
          onToggleConnection();
          onClose();
        }}
        style={{ marginTop: 22, fontSize: 17 }}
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
