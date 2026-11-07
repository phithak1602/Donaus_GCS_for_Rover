// ==========================================
// WiFi Manager — ตั้งค่าเครือข่ายของตัวรถ
// ==========================================
//
// หน้านี้ถูกออกแบบให้ใช้บนมือถือได้ เพราะตอนรถหาเครือข่ายไม่เจอ
// รถจะปล่อยฮอตสปอตออกมา แล้วผู้ใช้ต้องต่อด้วยมือถือเข้ามาตั้งค่าที่นี่
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, Wifi, WifiOff, Radio, Lock, Trash2, ShieldAlert, CheckCircle } from 'lucide-react';
import * as api from '../../lib/api';
import { appConfirm } from '../../lib/dialog';

const MODE_INFO = {
  station: { label: 'ต่อเครือข่ายอยู่', color: 'var(--green)', Icon: Wifi },
  hotspot: { label: 'กำลังปล่อยฮอตสปอต', color: 'var(--orange)', Icon: Radio },
  disconnected: { label: 'ไม่ได้ต่อเครือข่าย', color: 'var(--red)', Icon: WifiOff },
  unavailable: { label: 'ใช้งานไม่ได้บนเครื่องนี้', color: 'var(--text-secondary)', Icon: ShieldAlert },
  unknown: { label: 'กำลังตรวจสอบ...', color: 'var(--text-secondary)', Icon: RefreshCw },
};

const signalBars = (pct) => (pct >= 75 ? '▂▄▆█' : pct >= 50 ? '▂▄▆' : pct >= 25 ? '▂▄' : '▂');

export function WifiManager() {
  const [status, setStatus] = useState(null);
  const [networks, setNetworks] = useState([]);
  const [saved, setSaved] = useState([]);
  const [scanning, setScanning] = useState(false);
  const [ssid, setSsid] = useState('');
  const [password, setPassword] = useState('');
  const [busyMsg, setBusyMsg] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const pollRef = useRef(null);

  const selected = networks.find((n) => n.ssid === ssid);
  const isOpen = selected?.open === true;
  const unavailable = status?.mode === 'unavailable';

  const loadStatus = useCallback(async () => {
    try {
      const data = await api.getWifiStatus();
      if (data.status === 'success') {
        setStatus(data);
        if (data.mode === 'unavailable') setError(data.lastAction || '');
        else setError('');
      } else {
        setError(data.message || '');
        setStatus({ mode: 'unavailable' });
      }
    } catch (e) {
      // ตอนรถสลับโหมด การเชื่อมต่อจะขาดชั่วคราว ถือเป็นเรื่องปกติ
      setStatus((prev) => prev || { mode: 'unknown' });
    }
  }, []);

  const loadSaved = useCallback(async () => {
    try {
      const data = await api.getSavedWifi();
      if (data.status === 'success') setSaved(data.saved);
    } catch (e) {
      /* ไม่สำคัญพอที่จะแจ้งผู้ใช้ */
    }
  }, []);

  useEffect(() => {
    loadStatus();
    loadSaved();
    pollRef.current = setInterval(loadStatus, 4000);
    return () => clearInterval(pollRef.current);
  }, [loadStatus, loadSaved]);

  const scan = async () => {
    setScanning(true);
    setError('');
    try {
      const data = await api.scanWifi();
      if (data.status === 'success') {
        setNetworks(data.networks);
        if (data.networks.length === 0) setNotice('ไม่พบเครือข่ายใด ๆ ลองกดสแกนอีกครั้ง');
      } else setError(data.message);
    } catch (e) {
      setError('ติดต่อรถไม่ได้: ' + e.message);
    } finally {
      setScanning(false);
    }
  };

  const connect = async () => {
    if (!ssid) return;
    const inHotspot = status?.mode === 'hotspot';
    const warn = inHotspot
      ? `ตอนนี้คุณกำลังต่อผ่านฮอตสปอตของรถอยู่ เมื่อรถย้ายไปเครือข่าย "${ssid}" ฮอตสปอตจะดับ และมือถือของคุณจะหลุดทันที\n\nถ้าต่อสำเร็จ: เข้าเว็บใหม่ที่ http://${status?.hostname || 'pi-rover'}.local:8000\nถ้าต่อไม่สำเร็จ: รถจะเปิดฮอตสปอต "${status?.hotspotSsid || 'Rover_Setup'}" คืนให้เองภายในไม่กี่สิบวินาที`
      : 'IP ของรถจะเปลี่ยน หน้าเว็บนี้จะหลุด\nถ้าต่อไม่สำเร็จ รถจะเปิดฮอตสปอตคืนให้อัตโนมัติ';

    const ok = await appConfirm(warn, { title: `ย้ายรถไปเครือข่าย "${ssid}"?`, okLabel: 'เชื่อมต่อ' });
    if (!ok) return;

    setBusyMsg(`กำลังลองเชื่อมต่อ ${ssid}...`);
    setError('');
    setNotice('');
    try {
      const data = await api.connectWifi(ssid, isOpen ? '' : password);
      if (data.status === 'success') {
        setNotice(data.message);
        setPassword('');
      } else {
        setError(data.message);
        setBusyMsg('');
      }
    } catch (e) {
      setNotice('รถกำลังสลับเครือข่าย การเชื่อมต่อจึงขาดชั่วคราว — รอสักครู่แล้วเข้าใหม่');
    }
  };

  // เลิกแสดง "กำลังเชื่อมต่อ" เมื่อสถานะฝั่งรถนิ่งแล้ว
  useEffect(() => {
    if (!busyMsg || !status) return;
    if (status.busy === false && (status.mode === 'station' || status.mode === 'hotspot')) {
      const t = setTimeout(() => setBusyMsg(''), 2000);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [status, busyMsg]);

  const startHotspot = async () => {
    if (!(await appConfirm('เปิดฮอตสปอตของรถตอนนี้?\n\nรถจะหลุดจากเครือข่ายปัจจุบัน', { okLabel: 'เปิดฮอตสปอต' }))) return;
    setBusyMsg('กำลังเปิดฮอตสปอต...');
    try {
      const data = await api.startHotspot();
      if (data.status === 'success') setNotice(data.message);
      else setError(data.message);
    } catch (e) {
      setNotice('รถกำลังสลับโหมด — รอสักครู่');
    } finally {
      setTimeout(() => setBusyMsg(''), 2000);
    }
  };

  const forgetNetwork = async (name) => {
    const ok = await appConfirm('รถจะไม่ต่อเครือข่ายนี้เองอีก จนกว่าจะตั้งค่าใหม่', {
      title: `ลบเครือข่าย "${name}"?`,
      okLabel: 'ลบ',
      danger: true,
    });
    if (!ok) return;
    const data = await api.forgetWifi(name);
    if (data.status === 'success') {
      setNotice(data.message);
      loadSaved();
    } else setError(data.message);
  };

  const mode = MODE_INFO[status?.mode] || MODE_INFO.unknown;
  const ModeIcon = mode.Icon;

  return (
    <div className="wifi">
      <h2 className="settings-h2">WiFi ของรถ</h2>
      <p className="settings-sub settings-sub-sm">
        เปลี่ยนเครือข่ายที่ <b>ตัวรถ (Raspberry Pi)</b> เชื่อมต่ออยู่ — ไม่ใช่เครือข่ายของเครื่องที่เปิดหน้านี้
      </p>

      {/* สถานะปัจจุบัน */}
      <div className="donaus-panel wifi-status">
        <div className="wifi-status-main">
          <span className="wifi-status-icon" style={{ color: mode.color }} aria-hidden="true">
            <ModeIcon size={24} className={status?.mode === 'unknown' ? 'spin' : ''} />
          </span>
          <div className="wifi-status-text">
            <div className="wifi-status-label">สถานะของรถ</div>
            <div className="wifi-status-value" style={{ color: mode.color }}>{mode.label}</div>
            {status?.ssid && (
              <div className="wifi-status-ssid">{status.ssid}</div>
            )}
            {status?.ip && (
              <div className="wifi-status-ip mono">
                IP {status.ip} {status.iface ? `· ${status.iface}` : ''}
              </div>
            )}
          </div>
          <button type="button" className="icon-btn wifi-refresh" onClick={loadStatus} title="อ่านสถานะใหม่" aria-label="ตรวจสถานะใหม่">
            <RefreshCw size={18} className="sw-2" />
          </button>
        </div>

        {status?.lastAction && !unavailable && (
          <div className="wifi-status-extra t-label2">
            ล่าสุด: {status.lastAction}
          </div>
        )}

        {status?.mode === 'station' && (
          <div className="wifi-status-extra t-green">
            เข้าเว็บได้ที่ <b>http://{status.hostname || 'pi-rover'}.local:8000</b>
          </div>
        )}
        {status?.mode === 'hotspot' && (
          <div className="wifi-status-extra t-orange">
            ฮอตสปอต <b>{status.hotspotSsid}</b> กำลังทำงาน — เลือกเครือข่ายด้านล่างเพื่อให้รถกลับไปต่ออินเทอร์เน็ต
          </div>
        )}
      </div>

      {unavailable && (
        <div className="callout is-orange wifi-callout">
          <div className="callout-title">ต้องรันบน Raspberry Pi</div>
          <div className="wifi-callout-text">
            ใช้งานไม่ได้บนเครื่องนี้ — WiFi Manager ทำงานผ่าน NetworkManager (<code>nmcli</code>) ซึ่งมีเฉพาะบน Linux
            {' '}ให้รัน backend บน Raspberry Pi แล้วติดตั้งด้วยคำสั่งนี้
          </div>
          <code className="wifi-code">
            sudo bash backend/setup/install_wifi_manager.sh
          </code>
        </div>
      )}

      {busyMsg && (
        <div className="callout is-tint wifi-callout wifi-busy">
          <RefreshCw size={16} className="spin" /> {busyMsg}
        </div>
      )}
      {notice && (
        <div className="callout is-green wifi-callout t-green">
          <CheckCircle size={14} style={{ display: 'inline', marginRight: 6, verticalAlign: -2 }} />
          {notice}
        </div>
      )}
      {error && (
        <div className="callout is-red wifi-callout t-red" role="alert">
          {error}
        </div>
      )}

      {/* เลือกเครือข่าย */}
      <div className="ios-caption-row">
        <span className="ios-caption">เครือข่ายที่พบ</span>
        <button type="button" className="pill wifi-scan" onClick={scan} disabled={scanning || unavailable}>
          <RefreshCw size={14} className={scanning ? 'spin' : ''} /> {scanning ? 'กำลังค้นหา...' : 'สแกน'}
        </button>
      </div>

      {networks.length > 0 && (
        <div className="ios-group is-card wifi-networks">
          {networks.map((net) => {
            const active = net.ssid === ssid;
            return (
              <button
                type="button"
                key={net.ssid}
                className={`wifi-net${active ? ' is-on' : ''}`}
                aria-pressed={active}
                onClick={() => {
                  setSsid(net.ssid);
                  setPassword('');
                }}
              >
                <span className="wifi-net-bars mono t-green">
                  {signalBars(net.signal)}
                </span>
                <span className="wifi-net-name">
                  {net.ssid}
                  {net.inUse && <span className="t-green" style={{ marginLeft: 6 }}>● ใช้อยู่</span>}
                  {net.saved && !net.inUse && (
                    <span className="t-label2" style={{ marginLeft: 6, fontSize: 12 }}>จำไว้แล้ว</span>
                  )}
                </span>
                <span className="wifi-net-signal t-label2">{net.signal}%</span>
                {!net.open && <Lock size={14} className="t-label2" />}
              </button>
            );
          })}
        </div>
      )}

      <div className="ios-group is-card wifi-form">
        <div className="ios-row wifi-field">
          <label htmlFor="wifi-ssid" className="wifi-field-label">ชื่อเครือข่าย</label>
          <input
            id="wifi-ssid"
            type="text"
            className="wifi-input"
            value={ssid}
            onChange={(e) => setSsid(e.target.value)}
            placeholder="เลือกหรือพิมพ์ชื่อเครือข่ายซ่อน"
            disabled={unavailable}
          />
        </div>
        <div className="ios-row wifi-field">
          <label htmlFor="wifi-pass" className="wifi-field-label">รหัสผ่าน</label>
          <input
            id="wifi-pass"
            type="password"
            className="wifi-input"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={isOpen ? 'เครือข่ายนี้ไม่มีรหัสผ่าน' : 'รหัสผ่าน WiFi'}
            disabled={isOpen || unavailable}
          />
        </div>
      </div>

      <button
        type="button"
        className="btn btn-primary btn-lg btn-block"
        style={{ marginTop: 16 }}
        onClick={connect}
        disabled={!ssid || unavailable || !!busyMsg}
      >
        ให้รถเชื่อมต่อเครือข่ายนี้
      </button>

      <p className="ios-note">
        ถ้าเชื่อมต่อไม่สำเร็จ รถจะเปิดฮอตสปอต <b>{status?.hotspotSsid || 'Rover_Setup'}</b> คืนให้อัตโนมัติ
        {' '}จึงไม่มีทางเข้าถึงรถไม่ได้
      </p>

      {/* เครือข่ายที่จำไว้ */}
      {saved.length > 0 && (
        <>
          <span className="ios-caption">เครือข่ายที่รถจำไว้</span>
          <div className="ios-group is-card">
            {saved.map((s) => (
              <div key={s.ssid} className="ios-row is-tall">
                <span>{s.ssid}</span>
                <button
                  type="button"
                  className="btn btn-red btn-sm"
                  onClick={() => forgetNetwork(s.ssid)}
                >
                  <Trash2 size={14} /> ลืม
                </button>
              </div>
            ))}
          </div>
          <p className="ios-note">
            รถจะต่อเครือข่ายที่จำไว้ให้เองอัตโนมัติเมื่อเจอสัญญาณ
          </p>
        </>
      )}

      {/* เปิดฮอตสปอตเอง */}
      <span className="ios-caption">ฮอตสปอตสำรอง</span>
      <div className="ios-group is-card">
        <p className="wifi-hotspot-text">
          เมื่อรถหาเครือข่ายไม่เจอเกิน 30 วินาที จะเปิดฮอตสปอต{' '}
          <b>{status?.hotspotSsid || 'Rover_Setup'}</b> ให้เองอัตโนมัติ
          {' '}ต่อฮอตสปอตแล้วเข้าเว็บที่ <span className="mono">http://{status?.hostname || 'pi-rover'}.local:8000</span> หรือ{' '}
          <span className="mono">http://10.42.0.1:8000</span>
        </p>
        <button
          type="button"
          className="ios-row-btn"
          onClick={startHotspot}
          disabled={unavailable || status?.mode === 'hotspot' || !!busyMsg}
        >
          <Radio size={18} /> {status?.mode === 'hotspot' ? 'ฮอตสปอตกำลังทำงาน' : 'เปิดฮอตสปอตเดี๋ยวนี้'}
        </button>
      </div>
    </div>
  );
}

export default WifiManager;
