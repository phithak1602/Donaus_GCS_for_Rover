// ==========================================
// จัดการ "แปลงงาน" — โหลด/บันทึก ทั้งบนเซิร์ฟเวอร์และในเครื่อง
// ==========================================
import React, { useState } from 'react';
import { Trash2, Upload } from 'lucide-react';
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
    <Modal open={open} onClose={onClose} title="จัดการแปลง" maxWidth={460} zIndex={99999}>
      <div className="seg" role="tablist" aria-label="โหลดหรือบันทึก">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'load'}
          className={tab === 'load' ? 'is-on' : ''}
          onClick={() => setTab('load')}
        >
          โหลดแปลง
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'save'}
          className={tab === 'save' ? 'is-on' : ''}
          onClick={() => setTab('save')}
        >
          บันทึกแปลง
        </button>
      </div>

      {tab === 'save' && (
        <div className="missions-save">
          <label className="modal-label" htmlFor="mission-name" style={{ marginTop: 18 }}>ชื่อแปลง</label>
          <input
            id="mission-name"
            type="text"
            className="ios-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="เช่น Plot A, แปลงหน้าบ้าน"
          />
          <button type="button" className="btn btn-primary btn-lg btn-block" style={{ marginTop: 18 }} onClick={() => onSaveServer(name)}>
            บันทึกลงเซิร์ฟเวอร์ (Pi)
          </button>
          <button type="button" className="btn btn-tint btn-lg btn-block" style={{ marginTop: 8 }} onClick={() => onSaveLocal(name)}>
            บันทึกลงเครื่องนี้ (Local)
          </button>
        </div>
      )}

      {tab === 'load' && (
        <div className="missions-load">
          <span className="ios-caption">บนเซิร์ฟเวอร์ (Pi)</span>
          {serverMissions.length === 0 ? (
            <div className="ios-group is-modal">
              <div className="ios-row t-label2" style={{ justifyContent: 'center' }}>
                ไม่มีแปลงที่บันทึกไว้
              </div>
            </div>
          ) : (
            <div className="ios-group is-modal missions-list">
              {serverMissions.map((m) => (
                <div key={m} className="ios-row is-tall missions-row">
                  <span className="missions-name">{m}</span>
                  <span className="ios-row-end">
                    <button type="button" className="pill" onClick={() => onLoadServer(m)}>
                      โหลด
                    </button>
                    <button
                      type="button"
                      className="missions-del"
                      onClick={() => onDeleteServer(m)}
                      aria-label={`ลบ ${m}`}
                      title={`ลบ ${m}`}
                    >
                      <Trash2 size={18} />
                    </button>
                  </span>
                </div>
              ))}
            </div>
          )}

          <span className="ios-caption">ในเครื่องนี้ (Local)</span>
          <button
            type="button"
            className="btn btn-lg btn-block missions-open"
            onClick={() => document.getElementById('mission-file-upload').click()}
          >
            <Upload size={18} /> เปิดไฟล์ (.json)
          </button>
          <input type="file" id="mission-file-upload" accept=".json" style={{ display: 'none' }} onChange={onLoadLocal} />
        </div>
      )}
    </Modal>
  );
}

export default MissionManagerModal;
