// ==========================================
// กล่องเชื่อมต่อบอร์ด Pixhawk
// ==========================================
import React from 'react';
import { Radio, RefreshCw } from 'lucide-react';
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
      title="การเชื่อมต่อ Pixhawk"
      icon={<Radio size={20} color="var(--accent-green)" />}
    >
      <Field label="พอร์ตเชื่อมต่อ (COM Port)">
        <div style={{ display: 'flex', gap: '8px' }}>
          <select
            className="donaus-input"
            style={{ flex: 1, padding: '10px', appearance: 'auto' }}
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
          <button className="donaus-btn" style={{ padding: '0 12px' }} onClick={onRefreshPorts} title="ค้นหาพอร์ต">
            <RefreshCw size={16} />
          </button>
        </div>
      </Field>

      <Field label="Baud Rate" style={{ marginBottom: '24px' }}>
        <select
          className="donaus-input"
          style={{ width: '100%', padding: '10px', appearance: 'auto' }}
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
        className={`donaus-btn ${pixhawkConnected ? 'danger' : 'primary'}`}
        onClick={() => {
          onToggleConnection();
          onClose();
        }}
        style={{ width: '100%', padding: '12px', fontSize: '1rem' }}
      >
        {pixhawkConnected ? 'ตัดการเชื่อมต่อ (Disconnect)' : 'เชื่อมต่อบอร์ด (Connect)'}
      </button>
    </Modal>
  );
}

export default ConnectionModal;
