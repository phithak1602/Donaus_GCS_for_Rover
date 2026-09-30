// ==========================================
// หน้า "ตั้งค่าระบบ" — ข้อความระบบ / คำสั่งควบคุม / พารามิเตอร์ / WiFi
// ==========================================
import React, { useState } from 'react';
import { Activity, HelpCircle, Navigation, Play, RefreshCw, Settings, Sliders, Wifi } from 'lucide-react';
import * as api from '../lib/api';
import WifiManager from '../components/settings/WifiManager';
import { useHelpMode } from '../hooks/useHelpMode';

const TABS = [
  { id: 'display', label: 'การแสดงผล (Display)', icon: Sliders },
  { id: 'messages', label: 'ข้อความระบบ (Messages)', icon: Activity },
  { id: 'actions', label: 'คำสั่งควบคุม (Actions)', icon: Play },
  { id: 'params', label: 'พารามิเตอร์นำทาง (Nav Params)', icon: Navigation },
  { id: 'wifi', label: 'ตั้งค่า WiFi (WiFi Manager)', icon: Wifi },
];

export function SettingsPage({ systemMessages, pixhawkConnected }) {
  // มาจาก captive portal ของฮอตสปอต -> เปิดแท็บตั้งค่า WiFi ให้เลย
  const fromCaptivePortal =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('wifi') === 'setup';
  const [tab, setTab] = useState(fromCaptivePortal ? 'wifi' : 'messages');

  return (
    <div className="main-content" style={{ display: 'flex', flexDirection: 'column', padding: '20px', overflowY: 'auto', flex: 1, height: '100%' }}>
      <div
        className="settings-container"
        style={{
          width: '100%', maxWidth: '1200px', margin: '0 auto', flex: 1,
          background: 'rgba(30,40,50,0.4)', border: '1px solid var(--panel-border)',
          borderRadius: '16px', boxShadow: '0 10px 40px rgba(0,0,0,0.5)', overflow: 'hidden',
        }}
      >
        <div className="settings-sidebar">
          <div
            className="sidebar-title"
            style={{ padding: '0 16px', marginBottom: '16px', color: 'var(--text-secondary)', fontSize: '0.8rem', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '1px' }}
          >
            Pixhawk Config
          </div>
          {TABS.map(({ id, label, icon: Icon }) => (
            <button key={id} className={`settings-tab-btn ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>
              <Icon size={16} /> <span>{label}</span>
            </button>
          ))}
        </div>

        <div className="settings-content">
          {tab === 'display' && <DisplayTab />}
          {tab === 'messages' && <MessagesTab systemMessages={systemMessages} />}
          {tab === 'actions' && <ActionsTab pixhawkConnected={pixhawkConnected} />}
          {tab === 'params' && <NavParamsTab pixhawkConnected={pixhawkConnected} />}
          {tab === 'wifi' && <WifiManager />}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
/**
 * แท็บการแสดงผล — ตอนนี้มีเรื่องเดียวคือคำอธิบายในแต่ละแผง
 *
 * ค่าปริยายคือเก็บคำอธิบายไว้หลังปุ่ม ! เพราะคนที่ใช้ประจำรู้อยู่แล้วว่าแต่ละช่องคืออะไร
 * ส่วนคนใหม่หรือคนที่กลับมาใช้หลังหายไปนาน เปิดโหมดกางทั้งหมดได้ที่นี่
 */
function DisplayTab() {
  const { always, setAlways } = useHelpMode();

  return (
    <div style={{ maxWidth: '800px' }}>
      <h2 style={{ marginBottom: '24px', display: 'flex', alignItems: 'center', gap: '8px' }}>
        <Sliders size={24} color="#38adff" /> การแสดงผล (Display)
      </h2>

      <div
        style={{
          background: 'rgba(255,255,255,0.03)', border: '1px solid var(--panel-border)',
          borderRadius: '10px', padding: '16px',
        }}
      >
        <label style={{ display: 'flex', gap: 12, alignItems: 'flex-start', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={always}
            onChange={(e) => setAlways(e.target.checked)}
            style={{ marginTop: 4, width: 18, height: 18 }}
          />
          <span>
            <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
              <HelpCircle size={16} color="#38adff" /> แสดงคำอธิบายแบบเต็มทุกแผง
            </div>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.7, marginTop: 6 }}>
              ปกติคำอธิบายของแต่ละช่องจะถูกเก็บไว้หลังปุ่ม
              {' '}<b>!</b>{' '}เพื่อให้แผงสั้นและหาช่องที่จะกรอกได้เร็ว
              <br />เปิดตัวเลือกนี้แล้วคำอธิบายทั้งหมดจะกางออกให้เห็นตลอดเหมือนก่อน
              {' '}เหมาะกับคนที่เพิ่งเริ่มใช้ หรือกลับมาใช้หลังจากหายไปนาน
              <br />คำเตือนและตัวเลขสถานะไม่เคยถูกซ่อน ไม่ว่าจะตั้งค่านี้ไว้แบบไหน
            </div>
          </span>
        </label>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
function MessagesTab({ systemMessages }) {
  const severityColor = (s) => {
    if (s <= 3) return 'var(--accent-red)';
    if (s === 4) return 'var(--accent-yellow)';
    if (s === 5) return 'var(--accent-blue)';
    if (s === 6) return '#58a6ff';
    return '#8b949e';
  };

  return (
    <div style={{ maxWidth: '800px', height: '100%', display: 'flex', flexDirection: 'column' }}>
      <h2 style={{ marginBottom: '24px', display: 'flex', alignItems: 'center', gap: '8px' }}>
        <Activity size={24} color="#38adff" /> ข้อความระบบ (MAVLink Messages)
      </h2>
      <div
        style={{
          flex: 1, background: '#0d1117', border: '1px solid var(--panel-border)', borderRadius: '8px',
          padding: '16px', fontFamily: 'monospace', fontSize: '0.85rem', color: '#8b949e', overflowY: 'auto',
        }}
      >
        {systemMessages.length === 0 ? (
          <div style={{ textAlign: 'center', opacity: 0.5, marginTop: '20px' }}>
            ยังไม่มีข้อความระบบ (รอเชื่อมต่อหรือรอเหตุการณ์ใหม่)...
          </div>
        ) : (
          systemMessages.map((msg) => (
            <div key={`msg-${msg.id}`} style={{ color: severityColor(msg.severity), marginBottom: '4px' }}>
              [{new Date(msg.timestamp * 1000).toLocaleTimeString([], { hour12: false })}] {msg.text}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
const RELAYS = [
  { num: 1, label: 'เปิดเครื่องพ่นยา' },
  { num: 2, label: 'ว่าง' },
  { num: 3, label: 'เปิดไฟหน้ารถ' },
  { num: 4, label: 'ว่าง' },
];

function ActionsTab({ pixhawkConnected }) {
  /**
   * คำสั่งที่ทำให้รถขยับได้ ต้องถามก่อนเสมอ
   *
   * ปุ่ม ARM กับปุ่มโหมด AUTO อยู่ติดกันในหน้าเดียว และเป็นปุ่มกดครั้งเดียวจบ
   * ถ้าเผลอชนโดนตอนรถอยู่ในสนาม รถจะพร้อมขับทันที (ARM) หรือออกวิ่งตาม
   * ภารกิจทันที (AUTO) โดยไม่มีจังหวะให้ยั้ง
   *
   * DISARM / HOLD ไม่ต้องถาม เพราะเป็นการหยุด ซึ่งยิ่งกดง่ายยิ่งดี
   */
  const guard = (fn, confirmMsg = null) => async () => {
    if (!pixhawkConnected) return alert('กรุณาเชื่อมต่อบอร์ดก่อน!');
    if (confirmMsg && !window.confirm(confirmMsg)) return;
    const data = await fn();
    if (data.status !== 'success') alert('คำสั่งล้มเหลว: ' + data.message);
  };

  /** ข้อความยืนยันของแต่ละโหมด (null = ไม่ต้องถาม) */
  const MODE_CONFIRM = {
    AUTO: 'เปลี่ยนเป็นโหมด AUTO?\n\nรถจะเริ่มวิ่งตามภารกิจที่อยู่ในบอร์ดทันทีถ้า ARM อยู่\nตรวจว่าไม่มีคนหรือสิ่งของอยู่ในเส้นทางก่อน',
    RTL: 'เปลี่ยนเป็นโหมด RTL?\n\nรถจะวิ่งกลับจุดเริ่มต้นเองทันทีถ้า ARM อยู่',
    MANUAL: 'เปลี่ยนเป็นโหมด MANUAL?\n\nรถจะรับคำสั่งจากรีโมทโดยตรง',
    HOLD: null,
  };

  const box = { background: 'rgba(255,255,255,0.02)', border: '1px solid var(--panel-border)', borderRadius: '12px', padding: '24px' };

  return (
    <div style={{ width: '100%', maxWidth: '800px' }}>
      <h2 style={{ marginBottom: '24px', display: 'flex', alignItems: 'center', gap: '8px' }}>
        <Play size={24} color="var(--accent-yellow)" /> คำสั่งควบคุมรถ (Flight Data Actions)
      </h2>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
        <div style={box}>
          <h4 style={{ marginBottom: '16px', color: 'var(--text-secondary)' }}>สถานะการขับเคลื่อน (Arming)</h4>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
            <button
              className="donaus-btn"
              onClick={guard(() => api.sendArm(true), 'สั่ง ARM?\n\nหลังจากนี้รถพร้อมขับเคลื่อนทันทีที่ได้รับคำสั่งเดินหน้า\nตรวจว่ารถอยู่ในที่โล่งและไม่มีใครอยู่ใกล้ก่อน')}
              style={{ flex: 1, minWidth: '120px', background: 'rgba(0,214,95,0.15)', color: 'var(--accent-green)', borderColor: 'var(--accent-green)', padding: '12px' }}
            >
              ARM
            </button>
            <button
              className="donaus-btn"
              onClick={guard(() => api.sendArm(false))}
              style={{ flex: 1, minWidth: '120px', background: 'rgba(255,71,87,0.15)', color: 'var(--accent-red)', borderColor: 'var(--accent-red)', padding: '12px' }}
            >
              DISARM
            </button>
          </div>
        </div>

        <div style={box}>
          <h4 style={{ marginBottom: '16px', color: 'var(--text-secondary)' }}>โหมดการทำงาน (Mode)</h4>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
            {['MANUAL', 'HOLD', 'AUTO', 'RTL'].map((m) => (
              <button key={m} className="donaus-btn" onClick={guard(() => api.sendMode(m), MODE_CONFIRM[m])} style={{ flex: 1, minWidth: '100px', padding: '12px' }}>
                {m}
              </button>
            ))}
          </div>
        </div>

        <div style={box}>
          <h4 style={{ marginBottom: '16px', color: 'var(--text-secondary)' }}>สวิตช์ Relay (Relay Switch)</h4>
          {RELAYS.map((relay) => (
            <div
              key={relay.num}
              style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                background: 'rgba(0,0,0,0.2)', padding: '12px 16px', borderRadius: '8px', marginBottom: '12px',
              }}
            >
              <span>
                Relay {relay.num} <span style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>({relay.label})</span>
              </span>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  className="donaus-btn"
                  onClick={guard(() => api.sendRelay(relay.num - 1, 1))}
                  style={{ padding: '6px 12px', background: 'var(--accent-green-dim)', color: 'var(--accent-green)' }}
                >
                  High
                </button>
                <button
                  className="donaus-btn"
                  onClick={guard(() => api.sendRelay(relay.num - 1, 0))}
                  style={{ padding: '6px 12px', background: 'rgba(255,71,87,0.15)', color: 'var(--accent-red)' }}
                >
                  Low
                </button>
              </div>
            </div>
          ))}
        </div>

        <div style={box}>
          <h4 style={{ marginBottom: '16px', color: 'var(--text-secondary)' }}>คำสั่งระบบ (System Commands)</h4>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
            <button className="donaus-btn" onClick={guard(() => api.sendSystem('restart_mission'))} style={{ flex: 1, minWidth: '150px', padding: '12px' }}>
              <Play size={16} /> เริ่มภารกิจใหม่
            </button>
            <button className="donaus-btn" onClick={guard(() => api.sendSystem('reboot'))} style={{ flex: 1, minWidth: '150px', padding: '12px' }}>
              <Settings size={16} /> Reboot Pixhawk
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// พารามิเตอร์นำทางของ Rover — ตัวที่มีผลกับอาการ "วิ่งเลื้อย" โดยตรง
const NAV_PARAMS = [
  { name: 'WP_RADIUS', label: 'รัศมีถึงจุด (ม.)', hint: 'ระยะที่ถือว่าถึง waypoint แล้ว จุดในภารกิจไม่ควรถี่กว่าค่านี้' },
  { name: 'WP_SPEED', label: 'ความเร็วในโหมด AUTO (m/s)', hint: '0 = ใช้ CRUISE_SPEED' },
  { name: 'WP_PIVOT_ANGLE', label: 'มุมที่เริ่มหมุนอยู่กับที่ (°)', hint: 'มุมหักที่มากกว่านี้รถจะหยุดหมุนตัวก่อน' },
  { name: 'WP_OVERSHOOT', label: 'ระยะเบี่ยงที่ยอมรับได้ (ม.)', hint: 'ยิ่งน้อยยิ่งเกาะเส้น แต่ต้องเลี้ยวแรงขึ้น (มีเฉพาะบางเฟิร์มแวร์)' },
  { name: 'PSC_POS_P', label: 'PSC_POS_P', hint: 'ค่าสูงเกินไปทำให้รถแกว่งซ้าย-ขวา (ค่าแนะนำ 0.2)' },
  { name: 'TURN_RADIUS', label: 'รัศมีวงเลี้ยว (ม.)', hint: 'รัศมีวงเลี้ยวจริงของตัวรถ' },
  { name: 'ATC_STR_RAT_FF', label: 'ATC_STR_RAT_FF', hint: 'Feed-forward ของพวงมาลัย' },
  // NAVL1_* มีเฉพาะเฟิร์มแวร์ที่ใช้ตัวนำทางแบบ L1
  // Rover รุ่นใหม่ใช้ S-Curve (WP_ACCEL / WP_JERK) จะไม่มีตัวนี้ ระบบจะขึ้นว่าไม่มี
  { name: 'NAVL1_PERIOD', label: 'NAVL1_PERIOD', hint: 'ค่าน้อย = ไวและแกว่งง่าย, ค่ามาก = นิ่งแต่เข้าเส้นช้า (มีเฉพาะเฟิร์มแวร์แบบ L1)' },
];

function NavParamsTab({ pixhawkConnected }) {
  const [values, setValues] = useState({});
  const [edits, setEdits] = useState({});
  const [busy, setBusy] = useState(false);
  // พารามิเตอร์ที่บอร์ดไม่รู้จัก (ไม่มีในเฟิร์มแวร์รุ่นนี้)
  const [missing, setMissing] = useState([]);
  const [readAt, setReadAt] = useState(null);

  const read = async () => {
    if (!pixhawkConnected) return alert('กรุณาเชื่อมต่อบอร์ดก่อน!');
    setBusy(true);
    try {
      const data = await api.getParams(NAV_PARAMS.map((p) => p.name));
      if (data.status === 'success') {
        setValues(data.values);
        setMissing(data.missing || []);
        setEdits({});
        setReadAt(new Date());
      } else alert(data.message);
    } finally {
      setBusy(false);
    }
  };

  const write = async () => {
    if (!pixhawkConnected) return alert('กรุณาเชื่อมต่อบอร์ดก่อน!');
    const payload = {};
    Object.entries(edits).forEach(([k, v]) => {
      if (v !== '' && !Number.isNaN(Number(v))) payload[k] = Number(v);
    });
    if (Object.keys(payload).length === 0) return alert('ยังไม่มีค่าที่แก้ไข');
    if (!window.confirm(`ยืนยันเขียนค่าลงบอร์ด?\n\n${Object.entries(payload).map(([k, v]) => `${k} = ${v}`).join('\n')}`)) return;

    setBusy(true);
    try {
      const data = await api.setParams(payload);
      if (data.status === 'success') {
        alert('เขียนค่าเรียบร้อย');
        await read();
      } else alert(data.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ width: '100%', maxWidth: '800px' }}>
      <h2 style={{ marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '8px' }}>
        <Navigation size={24} color="var(--accent-green)" /> พารามิเตอร์นำทาง (Rover Navigation)
      </h2>
      <p style={{ color: 'var(--text-secondary)', marginBottom: '20px', fontSize: '0.9rem' }}>
        พารามิเตอร์ชุดนี้มีผลกับการเกาะเส้นทางโดยตรง หากรถวิ่งส่าย/เลื้อย ให้ตรวจว่า{' '}
        <b>ระยะห่างระหว่าง waypoint มากกว่า WP_RADIUS อย่างน้อย 3 เท่า</b> และ PSC_POS_P ไม่สูงเกินไป
      </p>

      {readAt && (
        <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '10px' }}>
          อ่านล่าสุด {readAt.toLocaleTimeString('th-TH')}
          {missing.length > 0 && (
            <span style={{ color: 'var(--accent-yellow)' }}>
              {' '}· {missing.length} ตัวไม่มีในเฟิร์มแวร์รุ่นนี้ ({missing.join(', ')})
            </span>
          )}
        </div>
      )}

      <div style={{ display: 'flex', gap: '12px', marginBottom: '20px' }}>
        <button className="donaus-btn" style={{ flex: 1, padding: '12px' }} onClick={read} disabled={busy}>
          <RefreshCw size={16} className={busy ? 'spin' : ''} />
          {busy ? ' กำลังอ่าน...' : ' อ่านค่าจากบอร์ด'}
        </button>
        <button className="donaus-btn primary" style={{ flex: 1, padding: '12px' }} onClick={write} disabled={busy}>
          เขียนค่าที่แก้ไขลงบอร์ด
        </button>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        {NAV_PARAMS.map((p) => (
          <div
            key={p.name}
            style={{
              display: 'flex', alignItems: 'center', gap: '12px', background: 'rgba(0,0,0,0.2)',
              padding: '12px 16px', borderRadius: '8px',
            }}
          >
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>
                {p.name} <span style={{ color: 'var(--text-secondary)', fontWeight: 400 }}>— {p.label}</span>
              </div>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>{p.hint}</div>
            </div>
            <div style={{ width: '110px', textAlign: 'right', fontFamily: 'monospace', fontSize: '0.8rem' }}>
              {missing.includes(p.name) ? (
                <span style={{ color: 'var(--text-secondary)' }}>ไม่มีในบอร์ด</span>
              ) : values[p.name] === undefined || values[p.name] === null ? (
                <span style={{ color: 'var(--text-secondary)' }}>—</span>
              ) : (
                <span style={{ color: 'var(--accent-blue)', fontSize: '0.95rem' }}>
                  {Number(values[p.name]).toFixed(3)}
                </span>
              )}
            </div>
            <input
              type="number"
              step="any"
              className="donaus-input"
              style={{ width: '110px' }}
              placeholder="ค่าใหม่"
              value={edits[p.name] ?? ''}
              onChange={(e) => setEdits({ ...edits, [p.name]: e.target.value })}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

export default SettingsPage;
