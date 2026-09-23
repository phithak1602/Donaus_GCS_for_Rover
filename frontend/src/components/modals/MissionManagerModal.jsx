// ==========================================
// จัดการ "แปลงงาน" — โหลด/บันทึก ทั้งบนเซิร์ฟเวอร์และในเครื่อง
// ==========================================
import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { Modal } from '../common/Modal';

export function MissionManagerModal({
  open,
  onClose,
  serverMissions,
  onLoadServer,
  onDeleteServer,
  onSaveServer,
  onSaveLocal,
  onLoadLocal,
}) {
  const [tab, setTab] = useState('load');
  const [name, setName] = useState('');

  return (
    <Modal open={open} onClose={onClose} title="💾 จัดการแปลง (Missions)" zIndex={99999}>
      <div style={{ display: 'flex', gap: '8px', marginBottom: '20px' }}>
        <button className={`donaus-btn ${tab === 'load' ? 'active' : ''}`} style={{ flex: 1 }} onClick={() => setTab('load')}>
          โหลดแปลง
        </button>
        <button className={`donaus-btn ${tab === 'save' ? 'active' : ''}`} style={{ flex: 1 }} onClick={() => setTab('save')}>
          บันทึกแปลง
        </button>
      </div>

      {tab === 'save' && (
        <div>
          <div className="form-group" style={{ marginBottom: '20px' }}>
            <label className="form-label">ชื่อแปลง</label>
            <input
              type="text"
              className="donaus-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="เช่น Plot A, แปลงหน้าบ้าน"
            />
          </div>
          <div style={{ display: 'flex', gap: '10px' }}>
            <button className="donaus-btn primary" style={{ flex: 1 }} onClick={() => onSaveServer(name)}>
              บันทึกลงเซิร์ฟเวอร์ (Pi)
            </button>
            <button className="donaus-btn outline" style={{ flex: 1 }} onClick={() => onSaveLocal(name)}>
              บันทึกลงเครื่องนี้ (Local)
            </button>
          </div>
        </div>
      )}

      {tab === 'load' && (
        <div>
          <div style={{ marginBottom: '16px' }}>
            <h4 style={{ color: 'var(--text-secondary)', marginBottom: '8px' }}>ไฟล์บนเซิร์ฟเวอร์ (Pi)</h4>
            {serverMissions.length === 0 ? (
              <div
                style={{
                  padding: '12px',
                  background: 'rgba(255,255,255,0.05)',
                  borderRadius: '8px',
                  textAlign: 'center',
                  color: 'var(--text-secondary)',
                }}
              >
                ไม่มีแปลงที่บันทึกไว้
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '200px', overflowY: 'auto' }}>
                {serverMissions.map((m) => (
                  <div
                    key={m}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      background: 'rgba(255,255,255,0.05)',
                      padding: '8px 12px',
                      borderRadius: '8px',
                    }}
                  >
                    <span>{m}</span>
                    <div style={{ display: 'flex', gap: '4px' }}>
                      <button className="donaus-btn primary" style={{ padding: '4px 8px', fontSize: '0.8rem' }} onClick={() => onLoadServer(m)}>
                        โหลด
                      </button>
                      <button className="donaus-btn danger" style={{ padding: '4px 8px', fontSize: '0.8rem' }} onClick={() => onDeleteServer(m)}>
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div style={{ borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: '16px' }}>
            <h4 style={{ color: 'var(--text-secondary)', marginBottom: '8px' }}>ไฟล์ในเครื่องนี้ (Local)</h4>
            <button
              className="donaus-btn outline"
              style={{ width: '100%' }}
              onClick={() => document.getElementById('mission-file-upload').click()}
            >
              อัปโหลดไฟล์ (.json)
            </button>
            <input type="file" id="mission-file-upload" accept=".json" style={{ display: 'none' }} onChange={onLoadLocal} />
          </div>
        </div>
      )}
    </Modal>
  );
}

export default MissionManagerModal;
