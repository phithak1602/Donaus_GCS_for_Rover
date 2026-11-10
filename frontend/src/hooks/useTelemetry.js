// ==========================================
// เชื่อม WebSocket telemetry + รวบรวมข้อความแจ้งเตือน + เส้นทางที่รถวิ่งผ่าน
// ==========================================
import { useCallback, useEffect, useRef, useState } from 'react';
import { WS_BASE } from '../config';
import { DEFAULT_CENTER } from '../config';

const INITIAL = {
  mode: 'HOLD',
  battery: 0,
  speed: 0,
  gpsStatus: 'No Fix',
  gps2Status: 'No Fix',
  sats: 0,
  sats2: 0,
  lat: DEFAULT_CENTER[0],
  lng: DEFAULT_CENTER[1],
  heading: 0,
  armed: null,   // null = ยังไม่รู้ (ยังไม่ต่อบอร์ด)
  home: null,
  currentWaypoint: 0,
  totalWaypoints: 0,
  missionProgress: { type: null, current: 0, total: 0 },
  usage_stats: { distance_m: 0, time_s: 0 },
};

export function useTelemetry() {
  const [telemetry, setTelemetry] = useState(INITIAL);
  const [pixhawkConnected, setPixhawkConnected] = useState(false);
  const [rtkStatus, setRtkStatus] = useState('disconnected');
  const [systemMessages, setSystemMessages] = useState([]);
  const [pathHistory, setPathHistory] = useState([]);
  const [surveyProgress, setSurveyProgress] = useState({ duration: 0, accuracy: 10.0, sats: 0 });
  const [surveyStatus, setSurveyStatus] = useState('idle');

  /*
   * แถบแจ้งเตือนมุมล่างขวา (toast) — แยกจากรายการข้อความระบบ
   * ----------------------------------------------------------
   * เดิมดึง toast มาจาก systemMessages แล้วมีบั๊ก 3 จุด (วัดจากการทดสอบจริงกับ NTRIP ที่ต่อไม่ติด)
   *   1. ข้อความชุดแรกหลังเปิดหน้าไม่เด้งเลย — ถ้าตอนเปิดหน้าเซิร์ฟเวอร์ยังไม่มีข้อความ
   *      ข้อความแรกที่เข้ามาภายหลัง (เช่น "หลุดการเชื่อมต่อ") ถูกนับเป็น "ประวัติเก่า"
   *   2. ข้อความเดิมซ้ำภายใน 30 วินาทีถูกทิ้งเงียบ ๆ แม้ toast อันก่อนปิดไปแล้ว
   *      (NTRIP หลุดซ้ำทุก ~19 วินาที -> เด้งครั้งเว้นครั้ง)
   *   3. นับว่าเห็นข้อความแล้วด้วยเวลาของเซิร์ฟเวอร์ ถ้านาฬิกา Pi ถูกตั้งย้อนหลัง
   *      (ได้เน็ตแล้ว NTP แก้เวลา) ข้อความใหม่ทั้งหมดจะถูกมองว่าเก่า ไม่ขึ้นอีกเลย
   *
   * ตอนนี้
   *   * จำข้อความที่เห็นแล้วด้วย "id@timestamp" (ไม่สนลำดับเวลา) — ข้อความใน WebSocket
   *     ข้อความแรกหลังเปิดหน้าเท่านั้นที่ถือเป็นประวัติ นอกนั้นเด้งทุกอัน
   *   * ข้อความเดิมซ้ำ = รวมเป็น toast เดียวพร้อมตัวนับ (×N) และเริ่มนับเวลาใหม่
   *   * จับเวลาปิดอยู่ที่ <Toasts> ซึ่งเริ่มนับเมื่อหน้าเว็บมองเห็นได้จริงเท่านั้น
   */
  const seenRef = useRef(new Set());
  const primedRef = useRef(false);
  const [toasts, setToasts] = useState([]);
  const toastSeqRef = useRef(0);

  const pushToast = useCallback((alert) => {
    setToasts((list) => {
      const same = list.find((t) => t.text === alert.text);
      if (same) {
        // ซ้ำกับอันที่ยังค้างอยู่ — รวมเป็นอันเดียว เลื่อนขึ้นมาใหม่สุด แล้วเริ่มนับเวลาใหม่ (rev)
        const merged = {
          ...same,
          severity: Math.min(same.severity, alert.severity),
          count: same.count + 1,
          rev: same.rev + 1,
        };
        return [...list.filter((t) => t !== same), merged];
      }
      toastSeqRef.current += 1;
      const item = { key: `t${toastSeqRef.current}`, text: alert.text, severity: alert.severity, count: 1, rev: 1 };
      // เก็บไว้ไม่เกิน 6 อัน (แสดงจริง 4) กันกองท่วมจอตอนกลับมาจากหน้าต่างอื่น
      return [...list, item].slice(-6);
    });
  }, []);

  /** ปิด toast (หมดเวลา หรือผู้ใช้กดปิด) — rev ต้องตรง ไม่งั้นแปลว่าเพิ่งมีข้อความซ้ำเข้ามา */
  const dismissToast = useCallback((key, rev) => {
    setToasts((list) => list.filter((t) => !(t.key === key && (rev == null || t.rev === rev))));
  }, []);

  useEffect(() => {
    let ws;
    let reconnectTimer;
    /**
     * ปิดแล้วต้องไม่ต่อกลับ
     *
     * onclose ทำงานหลัง cleanup เสมอ ถ้าไม่มีธงนี้ ตัวที่เพิ่งถูกปิดจะตั้งเวลา
     * ต่อใหม่อีก 2 วินาที ทั้งที่ถูกถอดไปแล้ว  กลายเป็นซ็อกเก็ตผีที่ต่อกลับ
     * ไปเรื่อย ๆ คู่ขนานกับตัวจริง (React StrictMode ตอน dev ถอด-ใส่ effect
     * หนึ่งรอบเสมอ จึงเกิดทุกครั้งที่เปิดหน้า) ผลคือ telemetry มาซ้ำสองทาง
     * และการแจ้งเตือนเด้งซ้ำ
     */
    let closed = false;

    /** key ของข้อความ — id เริ่มนับใหม่เมื่อเซิร์ฟเวอร์รีสตาร์ท จึงต้องพ่วงเวลาไว้ด้วย */
    const alertKey = (a) => `${a.id}@${a.timestamp}`;

    const handleAlerts = (alerts) => {
      // ข้อความใน WebSocket ข้อความแรกหลังเปิดหน้า = ประวัติ (ไม่เด้ง) แต่ยังโชว์ในข้อความระบบ
      const isHistory = !primedRef.current;
      const fresh = [];
      (alerts || []).forEach((alert) => {
        const k = alertKey(alert);
        if (seenRef.current.has(k)) return;
        seenRef.current.add(k);
        fresh.push({ ...alert, key: k });
        if (!isHistory && alert.severity <= 4) pushToast(alert);
      });
      primedRef.current = true;
      // ไม่ต้องจำทุกอันตลอดไป — เซิร์ฟเวอร์ส่งมาแค่ 50 อันล่าสุดอยู่แล้ว
      if (seenRef.current.size > 400) seenRef.current = new Set([...seenRef.current].slice(-200));

      if (fresh.length === 0) return;
      setSystemMessages((msgs) => {
        const combined = [...fresh.reverse(), ...msgs];
        return combined.filter((v, i, a) => a.findIndex((t) => (t.key || t.id) === (v.key || v.id)) === i).slice(0, 50);
      });
    };

    const connect = () => {
      ws = new WebSocket(WS_BASE + '/ws/telemetry');

      ws.onmessage = (event) => {
        let data;
        try {
          data = JSON.parse(event.data);
        } catch (e) {
          return;
        }

        if (data.rtk_connected === false) {
          setRtkStatus((prev) => (prev === 'connected' || prev === 'connecting' ? 'disconnected' : prev));
        } else if (data.rtk_connected === true) {
          setRtkStatus((prev) => (prev !== 'connected' ? 'connected' : prev));
        }

        handleAlerts(data.alerts);
        if (data.connected !== undefined) setPixhawkConnected(data.connected);

        if (data.lat && data.lng) {
          setPathHistory((prev) => {
            const last = prev[prev.length - 1];
            if (last && last[0] === data.lat && last[1] === data.lng) return prev;
            const next = [...prev, [data.lat, data.lng]];
            if (next.length > 1000) next.shift();
            return next;
          });
        }

        // สถานะ Survey-In
        //
        // เดิมมีแต่การ "ตั้ง" เป็น running/valid ไม่เคยตั้งกลับเป็น idle เลย
        // พอกดยกเลิก backend ส่ง active=0 valid=0 มา แต่ทั้งสอง if ไม่เข้าเงื่อนไข
        // หน้าจอจึงค้างอยู่ที่ "กำลังค้นหาพิกัด..." ตลอดไป ทั้งที่หยุดไปแล้ว
        if (data.survey_in) {
          setSurveyProgress({
            duration: data.survey_in.duration,
            accuracy: data.survey_in.accuracy,
            sats: data.survey_in.obs || 0,
            lat: data.survey_in.lat || 0,
            lng: data.survey_in.lng || 0,
            alt: data.survey_in.alt || 0,
            trend: data.survey_in.trend || null,
            best: data.survey_in.best ?? null,
          });
          if (data.survey_in.valid) setSurveyStatus('valid');
          else if (data.survey_in.active) setSurveyStatus('running');
          else setSurveyStatus('idle');
        } else if (data.survey_in === null) {
          // ตัดการเชื่อมต่อ Base Station แล้ว — ล้างสถานะให้หมด
          setSurveyStatus('idle');
          setSurveyProgress({ duration: 0, accuracy: 10.0, sats: 0 });
        }

        setTelemetry((prev) => ({ ...prev, ...data }));
      };

      ws.onclose = () => {
        if (closed) return;
        // ขาดการติดต่อกับเซิร์ฟเวอร์ (เซิร์ฟเวอร์ดับ / WiFi ระหว่างแท็บเล็ตกับ Pi หลุด)
        // = มองไม่เห็นรถแล้ว ห้ามค้างหน้าจอไว้ที่ค่าสุดท้าย (เช่น ARMED / ออนไลน์)
        // ข้อความแรกหลังต่อกลับได้จะเติมค่าจริงกลับมาเอง
        setPixhawkConnected(false);
        setTelemetry((prev) => ({ ...prev, connected: false, armed: null }));
        reconnectTimer = setTimeout(connect, 2000);
      };
    };

    connect();
    return () => {
      closed = true;
      clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
    // pushToast คงที่ตลอดอายุ (useCallback ไม่มี dependency) ใส่ไว้ก็ไม่ทำให้ต่อ WebSocket ใหม่
  }, [pushToast]);

  return {
    telemetry,
    pixhawkConnected,
    setPixhawkConnected,
    rtkStatus,
    setRtkStatus,
    systemMessages,
    setSystemMessages,
    toasts,
    dismissToast,
    pathHistory,
    surveyProgress,
    surveyStatus,
    setSurveyStatus,
  };
}
