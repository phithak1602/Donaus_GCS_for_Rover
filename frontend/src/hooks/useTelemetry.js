// ==========================================
// เชื่อม WebSocket telemetry + รวบรวมข้อความแจ้งเตือน + เส้นทางที่รถวิ่งผ่าน
// ==========================================
import { useEffect, useRef, useState } from 'react';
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
  armed: false,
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

  const lastAlertRef = useRef(0);
  const toastAntiSpamRef = useRef({});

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

    const handleAlerts = (alerts) => {
      const now = Date.now();
      const isInitialLoad = lastAlertRef.current === 0;
      const fresh = [];

      alerts.forEach((alert) => {
        if (alert.timestamp <= lastAlertRef.current) return;
        const lastSeen = toastAntiSpamRef.current[alert.text] || 0;
        let isToast = false;
        if (!isInitialLoad && alert.severity <= 4 && now - lastSeen > 30000) {
          toastAntiSpamRef.current[alert.text] = now;
          isToast = true;
        }
        // receivedAt = เวลาของเครื่องนี้ตอนได้รับ ใช้จับเวลาซ่อน toast
        // (timestamp เป็นเวลาของ Pi ซึ่งอาจไม่ตรงกับมือถือ — Pi 3 ไม่มีถ่านเลี้ยงนาฬิกา
        //  ตอนเป็นฮอตสปอตไม่มีเน็ตให้ตั้งเวลา ถ้าเทียบตรง ๆ toast จะไม่ขึ้นเลย)
        fresh.push({ ...alert, isToast, receivedAt: now });
      });

      if (fresh.length === 0) return;
      lastAlertRef.current = Math.max(...fresh.map((a) => a.timestamp));
      setSystemMessages((msgs) => {
        const combined = [...fresh.reverse(), ...msgs];
        return combined.filter((v, i, a) => a.findIndex((t) => t.id === v.id) === i).slice(0, 50);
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

        if (data.alerts?.length) handleAlerts(data.alerts);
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
        reconnectTimer = setTimeout(connect, 2000);
      };
    };

    connect();
    return () => {
      closed = true;
      clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, []);

  return {
    telemetry,
    pixhawkConnected,
    setPixhawkConnected,
    rtkStatus,
    setRtkStatus,
    systemMessages,
    setSystemMessages,
    pathHistory,
    surveyProgress,
    surveyStatus,
    setSurveyStatus,
  };
}
