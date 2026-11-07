// ==========================================
// หน้า "ตั้งค่าระบบ" — การแสดงผล / ข้อความระบบ / คำสั่งควบคุม / พารามิเตอร์ / WiFi
// ==========================================
//
// หน้าตาแบบแอป Settings ของ iPad: รายการหมวดอยู่ซ้าย เนื้อหาอยู่ขวา
// มือถือ: เห็นรายการหมวดก่อน แตะแล้วเข้าไปดูทีละหมวด มีปุ่มย้อนกลับ "ตั้งค่า"
import React, { useEffect, useState } from 'react';
import {
  Activity, AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Loader2, Navigation, Play, RefreshCw,
  SlidersHorizontal, Wifi,
} from 'lucide-react';
import * as api from '../lib/api';
import { appAlert, appConfirm } from '../lib/dialog';
import WifiManager from '../components/settings/WifiManager';
import { useHelpMode } from '../hooks/useHelpMode';
import { useTheme } from '../hooks/useTheme';

/** หมวดการตั้งค่า — สีของกล่องไอคอนตามดีไซน์ */
const TABS = [
  { id: 'display', label: 'การแสดงผล', icon: SlidersHorizontal, color: '#0A84FF' },
  { id: 'messages', label: 'ข้อความระบบ', icon: Activity, color: '#8E8E93' },
  { id: 'actions', label: 'คำสั่งควบคุม', icon: Play, color: '#30A14E' },
  { id: 'params', label: 'พารามิเตอร์นำทาง', icon: Navigation, color: '#F28C00' },
  { id: 'wifi', label: 'WiFi ของรถ', icon: Wifi, color: '#0071E3' },
];

export function SettingsPage({ systemMessages, pixhawkConnected }) {
  // มาจาก captive portal ของฮอตสปอต -> เปิดแท็บตั้งค่า WiFi ให้เลย
  const fromCaptivePortal =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('wifi') === 'setup';
  const [tab, setTab] = useState(fromCaptivePortal ? 'wifi' : 'messages');
  // มือถือ: กำลังดูรายละเอียดของหมวดอยู่ไหม (แท็บเล็ตเห็นทั้งสองฝั่งพร้อมกัน)
  const [mobileDetail, setMobileDetail] = useState(fromCaptivePortal);

  const active = TABS.find((t) => t.id === tab) || TABS[0];

  return (
    <div className={`main-content settings-page${mobileDetail ? ' is-detail' : ''}`}>
      <nav className="settings-nav" aria-label="หมวดการตั้งค่า">
        <h1 className="page-title settings-nav-title">ตั้งค่า</h1>
        <span className="ios-caption settings-nav-caption">PIXHAWK CONFIG</span>
        <div className="ios-group is-card settings-nav-group">
          {TABS.map(({ id, label, icon: Icon, color }) => (
            <button
              key={id}
              type="button"
              className={`settings-tab-btn${tab === id ? ' active' : ''}`}
              aria-current={tab === id ? 'page' : undefined}
              onClick={() => {
                setTab(id);
                setMobileDetail(true);
              }}
            >
              <span className="settings-tab-icon" style={{ background: color }} aria-hidden="true">
                <Icon size={18} className="sw-2" />
              </span>
              <span className="settings-tab-label">{label}</span>
              <ChevronRight size={16} className="settings-tab-chevron" aria-hidden="true" />
            </button>
          ))}
        </div>
      </nav>

      <div className="settings-content">
        {/* มือถือ: ปุ่มย้อนกลับไปรายการหมวด */}
        <div className="settings-back-bar">
          <button type="button" className="settings-back" onClick={() => setMobileDetail(false)}>
            <ChevronLeft size={22} className="sw-24" /> ตั้งค่า
          </button>
        </div>

        <div className="settings-inner" aria-label={active.label}>
          {tab === 'display' && <DisplayTab />}
          {tab === 'messages' && <MessagesTab systemMessages={systemMessages} />}
          {tab === 'actions' && <ActionsTab pixhawkConnected={pixhawkConnected} systemMessages={systemMessages} />}
          {tab === 'params' && <NavParamsTab pixhawkConnected={pixhawkConnected} />}
          {tab === 'wifi' && <WifiManager />}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
/**
 * แท็บการแสดงผล — ธีม และคำอธิบายในแต่ละแผง
 *
 * ค่าปริยายของคำอธิบายคือเก็บไว้หลังปุ่ม ! เพราะคนที่ใช้ประจำรู้อยู่แล้วว่าแต่ละช่องคืออะไร
 * ส่วนคนใหม่หรือคนที่กลับมาใช้หลังหายไปนาน เปิดโหมดกางทั้งหมดได้ที่นี่
 */
function DisplayTab() {
  const { always, setAlways } = useHelpMode();
  const { theme, setTheme } = useTheme();

  const option = (id, label) => (
    <label className={`theme-opt${theme === id ? ' is-on' : ''}`}>
      <input
        type="radio"
        name="app-theme"
        className="theme-radio-input"
        value={id}
        checked={theme === id}
        onChange={() => setTheme(id)}
      />
      <span className={`theme-preview is-${id}`} aria-hidden="true">
        <span className="tp-bar" />
        <span className="tp-card">
          <span className="tp-line" />
          <span className="tp-line is-short" />
          <span className="tp-btn" />
        </span>
      </span>
      <span className="theme-opt-label">{label}</span>
      <span className="theme-radio" aria-hidden="true" />
    </label>
  );

  return (
    <>
      <h2 className="settings-h2">การแสดงผล</h2>

      <span className="ios-caption">ธีม</span>
      <div className="theme-picker" role="radiogroup" aria-label="ธีม">
        {option('light', 'สว่าง')}
        {option('dark', 'มืด')}
      </div>
      <p className="ios-note">ธีมที่เลือกจะใช้กับทุกหน้า และจำไว้สำหรับครั้งถัดไป</p>

      <span className="ios-caption">คำอธิบาย</span>
      <div className="ios-group is-card">
        <label className="ios-row is-tall settings-switch-row" htmlFor="help-always">
          <span>แสดงคำอธิบายแบบเต็มทุกแผง</span>
          <input
            id="help-always"
            type="checkbox"
            role="switch"
            className="ios-switch"
            checked={always}
            onChange={(e) => setAlways(e.target.checked)}
          />
        </label>
      </div>
      <p className="ios-note">
        ปกติคำอธิบายของแต่ละช่องจะถูกเก็บไว้หลังปุ่ม
        {' '}<b>!</b>{' '}เพื่อให้แผงสั้นและหาช่องที่จะกรอกได้เร็ว
        {' '}เปิดตัวเลือกนี้แล้วคำอธิบายทั้งหมดจะกางออกให้เห็นตลอดเหมือนก่อน
        {' '}เหมาะกับคนที่เพิ่งเริ่มใช้ หรือกลับมาใช้หลังจากหายไปนาน
        <br />คำเตือนและตัวเลขสถานะไม่เคยถูกซ่อน ไม่ว่าจะตั้งค่านี้ไว้แบบไหน
      </p>
    </>
  );
}

// ---------------------------------------------------------------------------
function MessagesTab({ systemMessages }) {
  const severityClass = (s) => {
    if (s <= 3) return 't-red';
    if (s === 4) return 't-orange';
    if (s === 5 || s === 6) return 't-tint';
    return 't-label2';
  };

  return (
    <>
      <h2 className="settings-h2">ข้อความระบบ</h2>
      <p className="settings-sub">MAVLink Messages จากบอร์ด</p>
      {systemMessages.length === 0 ? (
        <div className="settings-empty">
          <Activity size={40} className="t-label2" />
          <div className="settings-empty-title">ยังไม่มีข้อความระบบ</div>
          <div className="settings-empty-sub">รอการเชื่อมต่อหรือเหตุการณ์ใหม่จากบอร์ด</div>
        </div>
      ) : (
        <div className="settings-messages mono">
          {systemMessages.map((msg) => (
            <div key={`msg-${msg.id}`} className={`settings-msg ${severityClass(msg.severity)}`}>
              <span className="settings-msg-time">
                [{new Date(msg.timestamp * 1000).toLocaleTimeString([], { hour12: false })}]
              </span>{' '}
              {msg.text}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
const RELAYS = [
  { num: 1, label: 'เปิดเครื่องพ่นยา' },
  { num: 2, label: 'ว่าง' },
  { num: 3, label: 'เปิดไฟหน้ารถ' },
  { num: 4, label: 'ว่าง' },
];

/** backend รอคำยืนยันนานสุด 4 วินาที — เผื่อเวลาส่งข้อความกลับมาอีกนิด */
const CMD_RESULT_WAIT_MS = 7000;

/** id ของข้อความล่าสุดที่หน้าเว็บมีอยู่ (เลขลำดับจาก backend — ไม่ขึ้นกับนาฬิกาเครื่องไหน) */
const lastMessageId = (msgs) => (msgs || []).reduce((mx, m) => Math.max(mx, Number(m.id) || 0), 0);

/**
 * แถบผลคำสั่งล่าสุดใต้ปุ่ม — ผู้ใช้รู้ทันทีว่ารถทำตามแล้วหรือยัง
 * (เดิมกดแล้วเงียบ ถ้าวิทยุขาดคำสั่งก็หายไปโดยไม่มีอะไรบอก)
 *
 * จับคู่ผลกับปุ่มด้วย "ชื่อคำสั่ง" (cmd) ที่ backend ติดมากับทั้งคำตอบตอนกดและข้อความผล
 * และนับเฉพาะข้อความที่ id ใหม่กว่าตอนกด — ไม่เทียบเวลา เพราะนาฬิกาของ Pi กับมือถือ
 * อาจไม่ตรงกัน (ตอนเป็นฮอตสปอต Pi ไม่มีอินเทอร์เน็ตให้ตั้งเวลา)
 */
function CommandStatus({ pending, systemMessages }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!pending) return undefined;
    const t = setInterval(() => setTick((n) => n + 1), 500);
    const stop = setTimeout(() => clearInterval(t), CMD_RESULT_WAIT_MS + 15000);
    return () => { clearInterval(t); clearTimeout(stop); };
  }, [pending]);
  if (!pending) return null;

  // ข้อความใหม่สุดอยู่หน้า — กลับลำดับแล้วหาผลแรกของคำสั่งนี้หลังจากกด
  const result = pending.cmd
    ? [...(systemMessages || [])].reverse().find((m) => (Number(m.id) || 0) > pending.baseId && m.cmd === pending.cmd)
    : null;
  const waited = Date.now() - pending.at;
  if (!result && waited > CMD_RESULT_WAIT_MS + 15000) return null;

  let tone = 'is-tint';
  let Icon = Loader2;
  let text = 'ส่งคำสั่งแล้ว — กำลังรอบอร์ดยืนยัน...';
  if (result) {
    const bad = result.severity <= 4;
    tone = bad ? 'is-red' : 'is-green';
    Icon = bad ? AlertTriangle : CheckCircle2;
    text = result.text;
  } else if (waited > CMD_RESULT_WAIT_MS) {
    tone = 'is-orange';
    Icon = AlertTriangle;
    text = 'ยังไม่ได้รับผลจากเซิร์ฟเวอร์ — ตรวจสถานะรถบนหน้าสถานะ หรือกดสั่งอีกครั้ง';
  }
  return (
    <div className={`callout ${tone} settings-cmd-status`} role="status" aria-live="polite">
      <Icon size={18} className={`sw-2${Icon === Loader2 ? ' spin' : ''}`} aria-hidden="true" />
      <span>{text}</span>
    </div>
  );
}

function ActionsTab({ pixhawkConnected, systemMessages }) {
  // คำสั่งล่าสุดที่รอผล: { baseId, cmd, at } (at ใช้นับเวลารอฝั่งหน้าเว็บอย่างเดียว)
  const [pending, setPending] = useState(null);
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
    if (!pixhawkConnected) return appAlert('กรุณาเชื่อมต่อบอร์ดก่อน', { tone: 'warning' });
    // ถามด้วยกล่องของเว็บเอง ปุ่มยืนยันสีแดงและโฟกัสเริ่มที่ "ยกเลิก" กันกด Enter พลาด
    if (confirmMsg && !(await appConfirm(confirmMsg, { danger: true, okLabel: 'ยืนยัน' }))) return;
    const mine = { baseId: lastMessageId(systemMessages), cmd: null, at: Date.now() };
    setPending(mine);
    let data;
    try {
      data = await fn();
    } catch (e) {
      data = { status: 'error', message: `ติดต่อเซิร์ฟเวอร์ไม่ได้: ${e.message}` };
    }
    if (data?.status !== 'success') {
      setPending(null);
      appAlert(data?.message || 'ไม่ทราบสาเหตุ', { title: 'ส่งคำสั่งไม่สำเร็จ', tone: 'error' });
      return;
    }
    // รู้ชื่อคำสั่งแล้ว (ถ้ามีการกดปุ่มอื่นตามมาระหว่างรอ ไม่ทับของใหม่)
    setPending((p) => (p === mine ? { ...mine, cmd: data.cmd || null } : p));
  };

  /** ข้อความยืนยันของแต่ละโหมด (null = ไม่ต้องถาม) */
  const MODE_CONFIRM = {
    AUTO: 'เปลี่ยนเป็นโหมด AUTO?\n\nรถจะเริ่มวิ่งตามภารกิจที่อยู่ในบอร์ดทันทีถ้า ARM อยู่\nตรวจว่าไม่มีคนหรือสิ่งของอยู่ในเส้นทางก่อน',
    RTL: 'เปลี่ยนเป็นโหมด RTL?\n\nรถจะวิ่งกลับจุดเริ่มต้นเองทันทีถ้า ARM อยู่',
    MANUAL: 'เปลี่ยนเป็นโหมด MANUAL?\n\nรถจะรับคำสั่งจากรีโมทโดยตรง',
    HOLD: null,
  };

  return (
    <>
      <h2 className="settings-h2">คำสั่งควบคุมรถ</h2>
      <p className="settings-sub">Flight Data Actions</p>

      <span className="ios-caption">การขับเคลื่อน (Arming)</span>
      <div className="settings-arm">
        <button
          type="button"
          className="btn btn-green settings-arm-btn"
          onClick={guard(() => api.sendArm(true), 'สั่ง ARM?\n\nหลังจากนี้รถพร้อมขับเคลื่อนทันทีที่ได้รับคำสั่งเดินหน้า\nตรวจว่ารถอยู่ในที่โล่งและไม่มีใครอยู่ใกล้ก่อน')}
        >
          ARM
        </button>
        <button
          type="button"
          className="btn btn-red settings-arm-btn"
          onClick={guard(() => api.sendArm(false))}
        >
          DISARM
        </button>
      </div>

      <span className="ios-caption">โหมดการทำงาน</span>
      <div className="settings-modes">
        {['MANUAL', 'HOLD', 'AUTO', 'RTL'].map((m) => (
          <button key={m} type="button" className="settings-mode-btn" onClick={guard(() => api.sendMode(m), MODE_CONFIRM[m])}>
            {m}
          </button>
        ))}
      </div>

      <CommandStatus pending={pending} systemMessages={systemMessages} />

      <span className="ios-caption">สวิตช์ Relay</span>
      <div className="ios-group is-card">
        {RELAYS.map((relay) => (
          <div key={relay.num} className="ios-row settings-relay">
            <div className="ios-row-main">
              <div className="settings-relay-name">Relay {relay.num}</div>
              <div className="ios-row-sub">{relay.label}</div>
            </div>
            {/* บอร์ดไม่ส่งสถานะ relay กลับมา จึงเป็นปุ่มสั่งคู่กัน ไม่มีตัวเลือกค้าง */}
            <div className="seg is-inline settings-relay-seg" role="group" aria-label={`Relay ${relay.num}`}>
              <button
                type="button"
                className="t-green"
                onClick={guard(() => api.sendRelay(relay.num - 1, 1))}
              >
                High
              </button>
              <button
                type="button"
                onClick={guard(() => api.sendRelay(relay.num - 1, 0))}
              >
                Low
              </button>
            </div>
          </div>
        ))}
      </div>

      <span className="ios-caption">คำสั่งระบบ</span>
      <div className="ios-group is-card">
        <button type="button" className="ios-row-btn settings-cmd" onClick={guard(() => api.sendSystem('restart_mission'))}>
          <Play size={18} /> เริ่มภารกิจใหม่
        </button>
        <button type="button" className="ios-row-btn settings-cmd is-red" onClick={guard(() => api.sendSystem('reboot'))}>
          <RefreshCw size={18} /> รีบูต Pixhawk (Reboot)
        </button>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// พารามิเตอร์นำทางของ Rover — ตัวที่มีผลกับอาการ "วิ่งเลื้อย" โดยตรง
const NAV_PARAMS = [
  { name: 'WP_RADIUS', label: 'รัศมีถึงจุด (ม.)', hint: 'ระยะที่ถือว่าถึง waypoint แล้ว จุดในภารกิจไม่ควรถี่กว่าค่านี้' },
  { name: 'WP_SPEED', label: 'ความเร็วในโหมด AUTO (m/s)', hint: '0 = ใช้ CRUISE_SPEED' },
  { name: 'WP_PIVOT_ANGLE', label: 'มุมที่เริ่มหมุนอยู่กับที่ (°)', hint: 'มุมหักที่มากกว่านี้รถจะหยุดหมุนตัวก่อน' },
  { name: 'WP_OVERSHOOT', label: 'ระยะเบี่ยงที่ยอมรับได้ (ม.)', hint: 'ยิ่งน้อยยิ่งเกาะเส้น แต่ต้องเลี้ยวแรงขึ้น (มีเฉพาะบางเฟิร์มแวร์)' },
  { name: 'PSC_POS_P', label: 'ค่า P ตำแหน่ง', hint: 'ค่าสูงเกินไปทำให้รถแกว่งซ้าย-ขวา (ค่าแนะนำ 0.2)' },
  { name: 'TURN_RADIUS', label: 'รัศมีวงเลี้ยว (ม.)', hint: 'รัศมีวงเลี้ยวจริงของตัวรถ' },
  { name: 'ATC_STR_RAT_FF', label: 'Feed-forward พวงมาลัย', hint: 'Feed-forward ของพวงมาลัย' },
  // NAVL1_* มีเฉพาะเฟิร์มแวร์ที่ใช้ตัวนำทางแบบ L1
  // Rover รุ่นใหม่ใช้ S-Curve (WP_ACCEL / WP_JERK) จะไม่มีตัวนี้ ระบบจะขึ้นว่าไม่มี
  { name: 'NAVL1_PERIOD', label: 'คาบ L1', hint: 'ค่าน้อย = ไวและแกว่งง่าย, ค่ามาก = นิ่งแต่เข้าเส้นช้า (มีเฉพาะเฟิร์มแวร์แบบ L1)' },
];

function NavParamsTab({ pixhawkConnected }) {
  const [values, setValues] = useState({});
  const [edits, setEdits] = useState({});
  const [busy, setBusy] = useState(false);
  // พารามิเตอร์ที่บอร์ดไม่รู้จัก (ไม่มีในเฟิร์มแวร์รุ่นนี้)
  const [missing, setMissing] = useState([]);
  const [readAt, setReadAt] = useState(null);

  const read = async () => {
    if (!pixhawkConnected) return appAlert('กรุณาเชื่อมต่อบอร์ดก่อน', { tone: 'warning' });
    setBusy(true);
    try {
      const data = await api.getParams(NAV_PARAMS.map((p) => p.name));
      if (data.status === 'success') {
        setValues(data.values);
        setMissing(data.missing || []);
        setEdits({});
        setReadAt(new Date());
      } else appAlert(data.message, { title: 'อ่านค่าจากบอร์ดไม่สำเร็จ', tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const write = async () => {
    if (!pixhawkConnected) return appAlert('กรุณาเชื่อมต่อบอร์ดก่อน', { tone: 'warning' });
    const payload = {};
    Object.entries(edits).forEach(([k, v]) => {
      if (v !== '' && !Number.isNaN(Number(v))) payload[k] = Number(v);
    });
    if (Object.keys(payload).length === 0) return appAlert('ยังไม่มีค่าที่แก้ไข', { tone: 'info' });
    const ok = await appConfirm(
      `ยืนยันเขียนค่าลงบอร์ด?\n\n${Object.entries(payload).map(([k, v]) => `${k} = ${v}`).join('\n')}`,
      { okLabel: 'เขียนลงบอร์ด', danger: true },
    );
    if (!ok) return;

    setBusy(true);
    try {
      const data = await api.setParams(payload);
      if (data.status === 'success') {
        appAlert('เขียนค่าเรียบร้อย', { tone: 'success' });
        await read();
      } else appAlert(data.message, { title: 'เขียนค่าไม่สำเร็จ', tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h2 className="settings-h2">พารามิเตอร์นำทาง</h2>
      <p className="settings-sub settings-sub-sm">
        พารามิเตอร์ชุดนี้มีผลกับการเกาะเส้นทางโดยตรง หากรถวิ่งส่าย/เลื้อย ให้ตรวจว่า{' '}
        <b>ระยะห่างระหว่าง waypoint มากกว่า WP_RADIUS อย่างน้อย 3 เท่า</b> และ PSC_POS_P ไม่สูงเกินไป
      </p>

      <div className="settings-param-btns">
        <button type="button" className="btn btn-tint" onClick={read} disabled={busy}>
          <RefreshCw size={16} className={busy ? 'spin' : ''} />
          {busy ? ' กำลังอ่าน...' : ' อ่านค่าจากบอร์ด'}
        </button>
        <button type="button" className="btn btn-primary" onClick={write} disabled={busy}>
          เขียนค่าที่แก้ไขลงบอร์ด
        </button>
      </div>

      {readAt && (
        <p className="ios-note" style={{ marginBottom: 8 }}>
          อ่านล่าสุด {readAt.toLocaleTimeString('th-TH')}
          {missing.length > 0 && (
            <span className="t-orange">
              {' '}· {missing.length} ตัวไม่มีในเฟิร์มแวร์รุ่นนี้ ({missing.join(', ')})
            </span>
          )}
        </p>
      )}

      <div className="ios-group is-card settings-params">
        {NAV_PARAMS.map((p) => (
          <div key={p.name} className="ios-row settings-param">
            <div className="ios-row-main">
              <div className="settings-param-title">
                <span className="mono settings-param-id">{p.name}</span>
                <span className="settings-param-label"> · {p.label}</span>
              </div>
              <div className="ios-row-sub">{p.hint}</div>
            </div>
            <div className="settings-param-value mono" aria-label="ค่าปัจจุบัน">
              {missing.includes(p.name) ? (
                <span className="t-label2">ไม่มีในบอร์ด</span>
              ) : values[p.name] === undefined || values[p.name] === null ? (
                <span className="t-label2">—</span>
              ) : (
                <span className="t-tint">
                  {Number(values[p.name]).toFixed(3)}
                </span>
              )}
            </div>
            <input
              type="number"
              step="any"
              className="ios-inline-input settings-param-input"
              aria-label={`ค่าใหม่ของ ${p.name}`}
              placeholder="ค่าใหม่"
              value={edits[p.name] ?? ''}
              onChange={(e) => setEdits({ ...edits, [p.name]: e.target.value })}
            />
          </div>
        ))}
      </div>
    </>
  );
}

export default SettingsPage;
