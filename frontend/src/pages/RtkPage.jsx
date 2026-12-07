// ==========================================
// หน้า "การเชื่อมต่อ RTK" — NTRIP / Base Station / Survey-In
// ==========================================
import React, { useEffect, useState } from 'react';
import { Activity, Check, MapPin, Radio, RefreshCw } from 'lucide-react';
import * as api from '../lib/api';
import { appAlert } from '../lib/dialog';
import { BASE_FIXED_DEFAULTS, NTRIP_DEFAULTS } from '../config';

/**
 * คำวินิจฉัยระหว่างหา Survey-In
 *
 * u-blox ควรทำให้ meanAcc ลดลงเรื่อย ๆ จนต่ำกว่าเป้าหมาย
 * ถ้าค่าไม่ลดหรือเพิ่มขึ้น รอไปก็ไม่มีวันสำเร็จ ต้องบอกสาเหตุที่เป็นไปได้
 * ไม่ใช่ปล่อยให้ผู้ใช้นั่งดูตัวเลขสวิงไปมาโดยไม่รู้ว่าต้องทำอะไร
 */
function SurveyDiagnosis({ progress, target }) {
  const { trend, best, accuracy, duration, sats } = progress || {};
  if (!trend) {
    return (
      <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginTop: '6px' }}>
        กำลังเก็บข้อมูลเพื่อประเมินแนวโน้ม (ราว 20 วินาที)
      </div>
    );
  }

  const good = trend === 'improving';
  const bad = trend === 'worsening';
  const color = good ? 'var(--accent-green)' : bad ? 'var(--accent-red)' : 'var(--accent-yellow)';
  const label = good ? 'ค่ากำลังดีขึ้น' : bad ? 'ค่ากำลังแย่ลง' : 'ค่านิ่ง ไม่ดีขึ้น';

  return (
    <div style={{ marginTop: '8px', paddingTop: '8px', borderTop: '1px solid rgba(255,255,255,0.06)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem' }}>
        <span style={{ color: 'var(--text-secondary)' }}>แนวโน้ม</span>
        <span style={{ color, fontWeight: 600 }}>{label}</span>
      </div>
      {best != null && (
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', marginTop: '2px' }}>
          <span style={{ color: 'var(--text-secondary)' }}>ค่าดีที่สุดที่เคยได้</span>
          <span style={{ fontFamily: 'monospace' }}>{Number(best).toFixed(2)} ม.</span>
        </div>
      )}

      {!good && (
        <div
          style={{
            marginTop: '8px', padding: '10px 12px', borderRadius: '6px',
            background: 'rgba(255,193,7,0.08)', border: '1px solid rgba(255,193,7,0.3)',
            fontSize: '0.72rem', color: 'var(--text-secondary)', lineHeight: 1.75,
          }}
        >
          <b style={{ color: 'var(--accent-yellow)' }}>ค่าไม่ลดลง — รอต่อไปก็ไม่สำเร็จ</b>
          <br />
          สาเหตุที่พบบ่อย เรียงตามความน่าจะเป็น
          <br />
          1. เสาฐาน<b>ขยับ</b> — ต้องยึดแน่นสนิท ลมโยกเล็กน้อยก็ทำให้ค่าไม่ลู่เข้า
          <br />
          2. <b>เห็นฟ้าไม่พอ</b> — ต้องโล่งรอบตัว ห่างจากอาคาร ต้นไม้ กำแพง
          <br />
          3. <b>สัญญาณสะท้อน</b> จากหลังคาสังกะสี รถยนต์ ผนังกระจก
          {sats != null && sats < 200 && (
            <>
              <br />
              4. ข้อมูลที่เก็บได้ยังน้อย ({sats}) — ปกติควรเพิ่มขึ้นเร็ว ถ้าเพิ่มช้าแปลว่ารับดาวเทียมได้ไม่ดี
            </>
          )}
          <br />
          <span style={{ color: 'var(--text-secondary)' }}>
            ผ่านไปแล้ว {duration}s ที่ {Number(accuracy).toFixed(2)} ม. (เป้าหมาย {target} ม.)
            — ถ้าเกิน 5 นาทีแล้วยังไม่ลด ให้ย้ายจุดตั้งเสาแล้วเริ่มใหม่
          </span>
        </div>
      )}
    </div>
  );
}


/**
 * ปุ่มเชื่อมต่อประจำแต่ละวิธี
 *
 * เดิมมีปุ่ม "เชื่อมต่อ" ปุ่มเดียวอยู่บนสุด ใช้ร่วมกันทั้ง NTRIP และ Base Station
 * ผู้ใช้จึงกดผิดวิธีได้ง่ายมาก (กรอก NTRIP ไว้ แต่ระบบไปเปิด Base Station)
 * ตอนนี้แต่ละวิธีมีปุ่มของตัวเองอยู่ท้ายหัวข้อ พร้อมบอกชัดว่ากำลังจะเชื่อมแบบไหน
 */
function ConnectSection({ title, detail, connected, busy, onClick }) {
  return (
    <div className="rtk-connect">
      <p className="ios-note rtk-note">
        {detail}
      </p>
      <button
        type="button"
        className={`btn btn-block rtk-connect-btn ${connected ? 'btn-red' : 'btn-primary'}`}
        onClick={onClick}
        disabled={busy}
      >
        {busy ? 'กำลังดำเนินการ...' : connected ? 'ตัดการเชื่อมต่อ' : title}
      </button>
    </div>
  );
}


export function RtkPage({
  telemetry, rtkStatus, setRtkStatus, surveyStatus, setSurveyStatus, surveyProgress, availablePorts, onRefreshPorts,
  pixhawkConnected = false, onOpenConnection = null,
}) {
  const [rtkMode, setRtkMode] = useState('ntrip');
  const [busy, setBusy] = useState(false);
  // ค่าเริ่มต้นมาจาก frontend/.env (ไม่ขึ้น git) — ดู config.js
  const [ntrip, setNtrip] = useState(NTRIP_DEFAULTS);
  const [baseCfg, setBaseCfg] = useState({ port: 'COM4', baudrate: '115200' });
  const [basePosMode, setBasePosMode] = useState('survey');
  const [surveyConfig, setSurveyConfig] = useState({ targetAccuracy: 2.0, targetDuration: 60 });
  const [fixedPos, setFixedPos] = useState(BASE_FIXED_DEFAULTS);
  const [rtkInfo, setRtkInfo] = useState(null);

  // ถามสถานะจริงจาก backend เป็นระยะ เพื่อให้เห็นสาเหตุที่เชื่อมไม่ได้
  // (เดิม /rtk/connect ตอบ success ทันทีเสมอ ผู้ใช้จึงไม่รู้ว่า NTRIP ปฏิเสธ 401)
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try {
        const d = await api.getRtkStatus();
        if (!stop && d.status === 'success') setRtkInfo(d);
      } catch (e) {
        /* backend ยังไม่ตอบ ไม่ต้องรบกวนผู้ใช้ */
      }
    };
    tick();
    const timer = setInterval(tick, 3000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, []);

  const toggleConnection = async () => {
    if (busy) return;

    if (rtkStatus === 'connected' || rtkStatus === 'connecting') {
      // การตัดการเชื่อมต่อต้องรอปิดพอร์ตและ join เธรดให้เรียบร้อย ใช้เวลาได้ถึง ~5 วินาที
      // จึงต้องล็อกปุ่มไว้ ไม่งั้นผู้ใช้กดรัวแล้วสั่งซ้อนกัน
      setBusy(true);
      try {
        await api.disconnectRtk();
        setRtkStatus('disconnected');
      } catch (e) {
        console.error('RTK Disconnect error', e);
        setRtkStatus('disconnected');
      } finally {
        setBusy(false);
      }
      return;
    }

    if (rtkMode === 'ntrip' && (!String(ntrip.host).trim() || !String(ntrip.mountpoint).trim())) {
      return appAlert('กรุณากรอก Host และ Mountpoint ของ NTRIP ก่อน', { tone: 'warning' });
    }

    setBusy(true);
    setRtkStatus('connecting');
    try {
      const payload =
        rtkMode === 'ntrip'
          ? { mode: 'ntrip', ...ntrip, port: String(parseInt(ntrip.port, 10) || 2101) }
          : { mode: 'base', port: String(baseCfg.port), baudrate: parseInt(baseCfg.baudrate, 10) || 115200 };

      const data = await api.connectRtk(payload);
      if (data.status === 'success') {
        setRtkStatus('connected');
      } else {
        setRtkStatus('disconnected');
        appAlert(data.message || JSON.stringify(data.detail || {}), { title: 'เชื่อมต่อ RTK ไม่สำเร็จ', tone: 'error' });
      }
    } catch (e) {
      setRtkStatus('disconnected');
      appAlert(e.message, { title: 'ติดต่อเซิร์ฟเวอร์ไม่ได้', tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const startSurveyIn = async () => {
    try {
      const data = await api.startSurveyIn(surveyConfig);
      if (data.status === 'success') {
        appAlert('กรุณารอเสา Base ตอบกลับ', { title: 'ส่งคำสั่ง Survey-In แล้ว', tone: 'success' });
        setSurveyStatus('running');
      } else appAlert(data.message, { title: 'เริ่ม Survey-In ไม่สำเร็จ', tone: 'error' });
    } catch (e) {
      appAlert(e.message, { title: 'ติดต่อเซิร์ฟเวอร์ไม่ได้', tone: 'error' });
    }
  };

  const cancelSurveyIn = async () => {
    const data = await api.cancelSurveyIn();
    if (data.status === 'success') setSurveyStatus('idle');
    else appAlert(data.message, { title: 'ยกเลิก Survey-In ไม่สำเร็จ', tone: 'error' });
  };

  const forceUsePosition = async () => {
    const data = await api.setFixedEcef();
    if (data.status === 'success') {
      appAlert('บังคับใช้พิกัดปัจจุบัน (Fixed Mode) สำเร็จแล้ว', { tone: 'success' });
      setSurveyStatus('idle');
    } else appAlert(data.message, { title: 'ตั้ง Fixed Mode ไม่สำเร็จ', tone: 'error' });
  };

  const revertBase = async () => {
    await api.revertBase();
    setSurveyStatus('idle');
  };

  /** ตั้งพิกัดคงที่จากค่าที่ผู้ใช้กรอกเอง (เดิมปุ่มนี้ใช้พิกัด Survey ล่าสุดแทน) */
  const applyFixedPos = async () => {
    const lat = parseFloat(fixedPos.lat);
    const lng = parseFloat(fixedPos.lng);
    const alt = parseFloat(fixedPos.alt);
    if ([lat, lng, alt].some(Number.isNaN)) return appAlert('กรุณากรอกพิกัดให้ครบและถูกต้อง', { tone: 'warning' });

    const data = await api.setFixedLla({ lat, lng, alt, accuracy: 1.0 });
    if (data.status === 'success') {
      appAlert(`${lat}, ${lng}, ${alt} ม.`, { title: 'ตั้งพิกัดคงที่เรียบร้อย', tone: 'success' });
      setSurveyStatus('idle');
    } else appAlert(data.message, { title: 'ตั้งพิกัดคงที่ไม่สำเร็จ', tone: 'error' });
  };

  const connected = rtkStatus === 'connected';

  return (
    <div className="main-content rtk-page">
      <div className="rtk-wrap">
        {/* มือถือ: หัวหน้าแบบสั้น + ปุ่มสถานะบอร์ด (แถบบนซ่อนอยู่) */}
        <div className="rtk-phone-head">
          <h1 className="rtk-phone-title">RTK</h1>
          {onOpenConnection && (
            <button
              type="button"
              className={`conn-btn rtk-phone-conn ${pixhawkConnected ? 'is-online' : 'is-offline'}`}
              onClick={onOpenConnection}
              aria-haspopup="dialog"
            >
              <span className="conn-dot" aria-hidden="true" />
              <span>{pixhawkConnected ? 'ออนไลน์' : 'ออฟไลน์'}</span>
            </button>
          )}
        </div>
        <h1 className="page-title rtk-title">การเชื่อมต่อ RTK</h1>
        <p className="page-sub">รับค่าปรับแก้ตำแหน่งเพื่อความแม่นยำระดับเซนติเมตร</p>

        <div className={`rtk-status${connected ? ' is-on' : ''}`}>
          <div className="rtk-status-icon" aria-hidden="true">
            <Radio size={24} />
          </div>
          <div className="rtk-status-text">
            <div className="rtk-status-label">สถานะการเชื่อมต่อ</div>
            <div className={`rtk-status-value${connected ? ' t-green' : ''}`}>
              {connected ? 'เชื่อมต่อสำเร็จ' : rtkStatus === 'connecting' ? 'กำลังเชื่อมต่อ...' : 'ไม่ได้เชื่อมต่อ'}
            </div>
          </div>
          {/* ตอนเชื่อมต่ออยู่ ปุ่มตัดการเชื่อมต่อวางไว้ตรงนี้เพราะใช้ร่วมกันทั้งสองแบบ
              ส่วนปุ่ม "เชื่อมต่อ" ย้ายไปอยู่ท้ายแต่ละแบบ จะได้ไม่กดผิดข้าม */}
          {connected ? (
            <button
              type="button"
              className="btn btn-red"
              onClick={toggleConnection}
              disabled={busy}
            >
              {busy ? 'กำลังดำเนินการ...' : 'ตัดการเชื่อมต่อ'}
            </button>
          ) : (
            <div className="rtk-status-hint">
              เลือกวิธีด้านล่าง แล้วกดปุ่มเชื่อมต่อที่ท้ายหัวข้อนั้น
            </div>
          )}
        </div>

        {rtkInfo?.error && (
          <div className="callout is-red rtk-msg" role="alert">
            <b>เชื่อมต่อไม่สำเร็จ:</b> {rtkInfo.error}
          </div>
        )}

        {rtkInfo?.warning && (
          <div className="callout is-orange rtk-msg">
            {rtkInfo.warning}
          </div>
        )}

        {connected && (
          <>
            <span className="ios-caption">การส่ง RTCM เข้าบอร์ด</span>
            <div className="ios-group is-card">
              {rtkInfo?.rtcm && (
                <div className="ios-row rtk-row">
                  <span className="t-green">ส่งแล้ว {rtkInfo.rtcm.sent}</span>
                  <span className={rtkInfo.rtcm.dropped > 0 ? 't-orange' : 't-label2'}>
                    ทิ้ง {rtkInfo.rtcm.dropped} ({rtkInfo.rtcm.dropPercent}%)
                  </span>
                  {rtkInfo.rtcm.errors > 0 && <span className="t-red">ผิดพลาด {rtkInfo.rtcm.errors}</span>}
                </div>
              )}
              <div className="ios-row rtk-row">
                <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Activity size={18} className="t-tint" /> ข้อมูลที่ส่งเข้าบอร์ด (Injected)
                </span>
                <span className="ios-row-value mono t-tint">
                  {(telemetry?.rtk_injected_bytes || 0).toLocaleString()} <small style={{ display: 'inline' }}>Bytes</small>
                </span>
              </div>
            </div>
          </>
        )}

        {/* เลือกวิธีเชื่อมต่อ — เลือกได้อย่างเดียวเท่านั้น */}
        <span className="ios-caption">วิธีรับค่าปรับแก้ · ใช้ได้ครั้งละหนึ่งวิธี</span>
        <div className="seg is-tall" role="tablist" aria-label="วิธีรับค่าปรับแก้">
          <button
            type="button"
            role="tab"
            aria-selected={rtkMode === 'ntrip'}
            className={rtkMode === 'ntrip' ? 'is-on' : ''}
            onClick={() => setRtkMode('ntrip')}
            disabled={connected}
          >
            ระบบกรมที่ดิน (NTRIP)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={rtkMode === 'base'}
            className={rtkMode === 'base' ? 'is-on' : ''}
            onClick={() => setRtkMode('base')}
            disabled={connected}
          >
            Base Station (Local)
          </button>
        </div>

        {rtkMode === 'ntrip' ? (
          <div className="rtk-section">
            <p className="ios-note rtk-note">
              กรอกข้อมูลบัญชี NTRIP จากกรมที่ดิน (CORS Network) เพื่อรับค่าปรับแก้ความแม่นยำระดับเซนติเมตร
            </p>
            <div className="ios-group is-card rtk-form">
              <TextField id="ntrip-host" label="Host / IP" value={ntrip.host} onChange={(v) => setNtrip({ ...ntrip, host: v })} placeholder="เช่น caster.example.com" />
              <TextField id="ntrip-port" label="Port" value={ntrip.port} onChange={(v) => setNtrip({ ...ntrip, port: v })} placeholder="เช่น 2106" inputMode="numeric" />
              <TextField id="ntrip-mount" label="Mountpoint" value={ntrip.mountpoint} onChange={(v) => setNtrip({ ...ntrip, mountpoint: v })} placeholder="ชื่อ mountpoint จากผู้ให้บริการ" />
              <TextField id="ntrip-user" label="Username" value={ntrip.username} onChange={(v) => setNtrip({ ...ntrip, username: v })} placeholder="ชื่อผู้ใช้งาน" />
              <TextField id="ntrip-pass" label="Password" type="password" value={ntrip.password} onChange={(v) => setNtrip({ ...ntrip, password: v })} placeholder="รหัสผ่าน" />
            </div>

            <ConnectSection
              title="เชื่อมต่อผ่าน NTRIP"
              detail="ต้องมีอินเทอร์เน็ต และรับค่าปรับแก้จากเซิร์ฟเวอร์ CORS"
              connected={connected}
              busy={busy}
              onClick={toggleConnection}
            />
          </div>
        ) : (
          <div className="rtk-section">
            <p className="ios-note rtk-note">
              รับค่าปรับแก้จากเสาสัญญาณ Base Station ของคุณเอง (Local)
            </p>

            <div className="ios-group is-card rtk-form">
              <div className="ios-row rtk-field">
                <label htmlFor="base-port" className="rtk-field-label">COM Port</label>
                <div className="rtk-field-ctrl">
                  <select
                    id="base-port"
                    className="ios-input rtk-select"
                    value={baseCfg.port}
                    onChange={(e) => setBaseCfg({ ...baseCfg, port: e.target.value })}
                  >
                    {availablePorts.length > 0 ? (
                      availablePorts.map((p) => (
                        <option key={`rtk-${p.device}`} value={p.device}>
                          {p.device} ({p.description})
                        </option>
                      ))
                    ) : (
                      <option value="">ค้นหาพอร์ต...</option>
                    )}
                  </select>
                  <button type="button" className="icon-btn" onClick={onRefreshPorts} title="ค้นหาพอร์ต" aria-label="ค้นหาพอร์ตใหม่">
                    <RefreshCw size={18} className="sw-2" />
                  </button>
                </div>
              </div>
              <div className="ios-row rtk-field">
                <label htmlFor="base-baud" className="rtk-field-label">Baud Rate</label>
                <div className="rtk-field-ctrl">
                  <select
                    id="base-baud"
                    className="ios-input rtk-select"
                    value={baseCfg.baudrate}
                    onChange={(e) => setBaseCfg({ ...baseCfg, baudrate: e.target.value })}
                  >
                    {['9600', '38400', '57600', '115200', '230400'].map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <span className="ios-caption">การกำหนดพิกัดเสา Base Station</span>
            <div className="seg" role="group" aria-label="วิธีกำหนดพิกัดเสา">
              <button type="button" className={basePosMode === 'survey' ? 'is-on' : ''} aria-pressed={basePosMode === 'survey'} onClick={() => setBasePosMode('survey')}>
                Survey-In
              </button>
              <button type="button" className={basePosMode === 'fixed' ? 'is-on' : ''} aria-pressed={basePosMode === 'fixed'} onClick={() => setBasePosMode('fixed')}>
                Fixed Position
              </button>
            </div>

            {basePosMode === 'survey' ? (
              <div className="rtk-sub">
                <div className="rtk-current">
                  <div className="rtk-current-title">
                    <MapPin size={14} /> พิกัด Base Station ที่ใช้งานอยู่ปัจจุบัน
                  </div>
                  {telemetry.base_station ? (
                    <div className="rtk-current-coords mono">
                      <span><strong>Lat:</strong> {telemetry.base_station.lat}</span>
                      <span><strong>Lng:</strong> {telemetry.base_station.lng}</span>
                      <span><strong>Alt:</strong> {telemetry.base_station.alt}m</span>
                    </div>
                  ) : (
                    <div className="t-red">ยังไม่มีพิกัด / ปิดการทำงาน (โหมด Idle)</div>
                  )}
                </div>

                <div className="ios-group is-card rtk-form">
                  <div className="ios-row rtk-field">
                    <label htmlFor="survey-acc" className="rtk-field-label">เป้าหมายความแม่นยำ (ม.)</label>
                    <input
                      id="survey-acc"
                      type="number" className="rtk-input" step="0.1" disabled={surveyStatus !== 'idle'}
                      value={surveyConfig.targetAccuracy}
                      onChange={(e) => setSurveyConfig({ ...surveyConfig, targetAccuracy: parseFloat(e.target.value) })}
                    />
                  </div>
                  <div className="ios-row rtk-field">
                    <label htmlFor="survey-dur" className="rtk-field-label">เวลารอขั้นต่ำ (วินาที)</label>
                    <input
                      id="survey-dur"
                      type="number" className="rtk-input" disabled={surveyStatus !== 'idle'}
                      value={surveyConfig.targetDuration}
                      onChange={(e) => setSurveyConfig({ ...surveyConfig, targetDuration: parseInt(e.target.value, 10) })}
                    />
                  </div>
                </div>

                {(surveyStatus !== 'idle' || telemetry.base_station) && (
                  <div className="rtk-survey">
                    <div className="rtk-survey-row">
                      <span className="t-label2">สถานะการค้นหา:</span>
                      <span className={surveyStatus === 'valid' ? 't-green' : 't-orange'} style={{ fontWeight: 600 }}>
                        {surveyStatus === 'valid' ? (
                          <><Check size={14} style={{ verticalAlign: -2 }} /> ค้นหาเสร็จสิ้น</>
                        ) : surveyStatus === 'running' ? 'กำลังค้นหาพิกัด...' : 'ไม่ได้ค้นหา'}
                      </span>
                    </div>

                    {surveyStatus !== 'idle' && (
                      <>
                        <div className="rtk-survey-row">
                          <span className="t-label2">
                            ข้อมูล (Obs): <b className="t-tint">{surveyProgress.sats}</b>
                          </span>
                          <span className="t-label2">
                            ความแม่นยำ:{' '}
                            <b className={surveyProgress.accuracy <= surveyConfig.targetAccuracy ? 't-green' : 't-orange'}>
                              {surveyProgress.accuracy.toFixed(2)}m
                            </b>
                          </span>
                          <span className="t-label2">
                            เวลา:{' '}
                            <b className={surveyProgress.duration >= surveyConfig.targetDuration ? 't-green' : ''}>
                              {surveyProgress.duration}s
                            </b>
                          </span>
                        </div>

                        <div className="rtk-survey-coords mono">
                          <span>Lat: {surveyProgress.lat}</span>
                          <span>Lng: {surveyProgress.lng}</span>
                          <span>Alt: {surveyProgress.alt}m</span>
                        </div>

                        <div className="progress">
                          <span
                            style={{
                              background: surveyStatus === 'valid' ? 'var(--green)' : 'var(--tint-fill)',
                              width: `${Math.min(100, (surveyProgress.duration / surveyConfig.targetDuration) * 100)}%`,
                              transition: 'width 1s linear',
                            }}
                          />
                        </div>
                      </>
                    )}
                  </div>
                )}

                <div className="rtk-btns">
                  {surveyStatus === 'idle' ? (
                    <>
                      <button type="button" className="btn btn-primary" onClick={startSurveyIn}>
                        เริ่ม Survey-In ใหม่
                      </button>
                      {telemetry.base_station && (
                        <button type="button" className="btn btn-red" onClick={cancelSurveyIn}>
                          ล้างข้อมูลบอร์ด (Reset)
                        </button>
                      )}
                    </>
                  ) : surveyStatus === 'running' ? (
                    <>
                      <button type="button" className="btn btn-red" onClick={cancelSurveyIn}>
                        หยุดและล้างบอร์ด
                      </button>
                      {telemetry.base_station && (
                        <button type="button" className="btn" onClick={revertBase}>
                          หยุดและใช้พิกัดเดิม
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      <button type="button" className="btn" onClick={startSurveyIn}>
                        เริ่ม Survey ใหม่
                      </button>
                      <button type="button" className="btn btn-primary" onClick={forceUsePosition}>
                        บังคับใช้พิกัดนี้ / Use Position
                      </button>
                    </>
                  )}
                </div>
              </div>
            ) : (
              <div className="rtk-sub">
                <div className="ios-group is-card rtk-form">
                  <TextField id="fixed-lat" label="ละติจูด (Lat)" value={fixedPos.lat} onChange={(v) => setFixedPos({ ...fixedPos, lat: v })} />
                  <TextField id="fixed-lng" label="ลองจิจูด (Lng)" value={fixedPos.lng} onChange={(v) => setFixedPos({ ...fixedPos, lng: v })} />
                  <TextField id="fixed-alt" label="ความสูง (Alt / เมตร)" value={fixedPos.alt} onChange={(v) => setFixedPos({ ...fixedPos, alt: v })} />
                </div>
                <button type="button" className="btn btn-primary btn-block" style={{ marginTop: 12 }} onClick={applyFixedPos}>
                  ใช้พิกัดที่กรอกด้านบน
                </button>
                <button type="button" className="btn btn-tint btn-block" style={{ marginTop: 8 }} onClick={forceUsePosition}>
                  ใช้พิกัดจาก Survey ล่าสุดแทน
                </button>
              </div>
            )}

            <ConnectSection
              title="เชื่อมต่อผ่าน Base Station"
              detail="ใช้เสาฐานที่เสียบกับเครื่องนี้ ไม่ต้องมีอินเทอร์เน็ต — ต้อง Survey-In หรือใส่พิกัดคงที่ก่อน"
              connected={connected}
              busy={busy}
              onClick={toggleConnection}
            />
          </div>
        )}
      </div>
    </div>
  );
}

/** แถวกรอกแบบ iOS: ชื่อช่องซ้าย · ช่องกรอกชิดขวา (มือถือเรียงบน-ล่าง) */
const TextField = ({ id, label, value, onChange, placeholder, type = 'text', inputMode }) => (
  <div className="ios-row rtk-field">
    <label htmlFor={id} className="rtk-field-label">{label}</label>
    <input
      id={id}
      type={type}
      className="rtk-input"
      placeholder={placeholder}
      value={value}
      inputMode={inputMode}
      onChange={(e) => onChange(e.target.value)}
    />
  </div>
);

export default RtkPage;
