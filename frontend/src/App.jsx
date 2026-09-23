// ==========================================
// โครงหลักของแอป: แถบเมนูซ้าย + แถบหัว + สลับหน้า
// ==========================================
//
// โครงสร้างโปรเจกต์ (frontend/src)
// --------------------------------
//   config.js            ค่าคงที่: API base, ค่าเริ่มต้นแบบ Mission Planner
//   lib/geo.js           ฟังก์ชันพิกัด/เรขาคณิต
//   lib/simplify.js      ลดจำนวน waypoint ให้เหมือน Mission Planner  ← ตัวแก้อาการรถเลื้อย
//   lib/missionFormat.js อ่าน/เขียนไฟล์ .waypoints และ .mission ตรงกับ Mission Planner 100%
//   lib/pathPlanner.js   สร้างเส้นทางกวาดพื้นที่ + หลบสิ่งกีดขวาง
//   lib/api.js           รวมการเรียก backend
//   hooks/               useTelemetry, useMissionPlan, useShapeDrawing, useSimulation
//   components/map/      ไอคอน, ตัวควบคุมแผนที่, เลเยอร์, ตัวแก้ไขรูปทรง
//   components/common/   Modal, Toast, Spinner, ErrorBoundary
//   components/modals/   ConnectionModal, MissionManagerModal
//   components/planner/  แผงเครื่องมือหน้าวางแผน (แยกเป็นส่วน ๆ)
//   components/status/   การ์ดข้อมูลหน้าสถานะ
//   pages/               PlannerPage, StatusPage, RtkPage, SettingsPage

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, ChevronDown, Map as MapIcon, Radio, Settings, Truck } from 'lucide-react';

import './index.css';
import logoImg from './assets/logo.png';

import * as api from './lib/api';
import { useTelemetry } from './hooks/useTelemetry';
import { useMissionPlan } from './hooks/useMissionPlan';
import { useTrailerSize } from './hooks/useTrailerConfig';
import { roverFootprint } from './lib/trailer';
import { useBoardParams } from './hooks/useBoardParams';

import {
  ConnectingModal, ErrorBoundary, MissionProgressModal, Toasts,
} from './components/common/Feedback';
import ConnectionModal from './components/modals/ConnectionModal';

import PlannerPage from './pages/PlannerPage';
import TrailerPlannerPage from './pages/TrailerPlannerPage';
import StatusPage from './pages/StatusPage';
import RtkPage from './pages/RtkPage';
import SettingsPage from './pages/SettingsPage';

const PAGES = [
  { id: 'status', label: 'สถานะรถตัดหญ้า', icon: Activity, title: 'สถานะรถตัดหญ้า (Rover Status)' },
  { id: 'planner', label: 'วางแผนภารกิจ', icon: MapIcon, title: 'ระบบวางแผนภารกิจ (Mission Planner)' },
  { id: 'trailer', label: 'วางแผนแบบมีพ่วง', icon: Truck, title: 'วางแผนภารกิจแบบมีพ่วงท้าย (Trailer Mode)' },
  { id: 'rtk', label: 'การเชื่อมต่อ RTK', icon: Radio, title: 'ตั้งค่าการเชื่อมต่อ RTK (RTK Settings)' },
  { id: 'settings', label: 'ตั้งค่าระบบ', icon: Settings, title: 'ตั้งค่าระบบ (Settings)' },
];

/**
 * เปิดหน้าไหนก่อน
 *
 * ถ้ามาจาก captive portal ของฮอตสปอต (backend redirect มาที่ /?wifi=setup)
 * ให้เด้งเข้าหน้าตั้งค่า WiFi ทันที เพราะผู้ใช้ต่อฮอตสปอตเข้ามาก็เพื่อตั้งค่านี้
 */
function initialPage() {
  if (typeof window === 'undefined') return 'status';
  return new URLSearchParams(window.location.search).get('wifi') === 'setup' ? 'settings' : 'status';
}

function App() {
  const [currentPage, setCurrentPage] = useState(initialPage);
  const [mapOffset, setMapOffset] = useState({ dLat: 0, dLng: 0 });

  const tel = useTelemetry();
  // หน้าโหมดพ่วงใช้แผนงานของตัวเอง จะได้วาดคนละแปลงกับหน้าวางแผนปกติได้
  const trailerSize = useTrailerSize();

  /**
   * ขนาดตัวรถ ใช้ตรวจว่าระยะเผื่อรอบสิ่งกีดขวางพอให้ "ตัวรถ" ผ่านไหม
   *
   * เส้นทางที่วางคือเส้นทางของบอร์ด RTK จุดเดียว แต่ของที่ชนก้อนคือตัวรถ
   * ซึ่งกว้าง 1 เมตร และตอนหยุดหมุนอยู่กับที่จะกวาดเป็นวงรัศมี 0.86 ม.
   * รอบบอร์ด  ต้องส่งเข้าไปให้ทั้งสองหน้า ไม่ใช่เฉพาะหน้าโหมดพ่วง
   */
  const roverFoot = useMemo(
    () => roverFootprint(trailerSize.geo.cfg),
    [trailerSize.geo.cfg]
  );

  /**
   * ค่าจากบอร์ดจริงที่การวางเส้นทางต้องใช้
   *
   * เดิม useMissionPlan ไม่เคยได้รับค่าพวกนี้เลย จึงใช้ 60° ตายตัวเสมอ
   * ทั้งที่หน้าวางแผนอ่านค่าจริงมาแสดงอยู่แล้ว  ผลคือถ้าใครไปตั้ง
   * WP_PIVOT_ANGLE = 0 ในบอร์ด (ปิดการหมุน) ระบบจะไม่รู้เลย
   * แล้วก็ไม่เตือนว่ารถจะกวาดออกนอกเส้นทางที่มุมชัน
   */
  const board = useBoardParams(tel.pixhawkConnected);
  const boardPivotDeg = Number(board?.params?.WP_PIVOT_ANGLE);
  const boardTurnRadius = Number(board?.params?.TURN_RADIUS);

  const planOpts = useMemo(() => ({
    roverFootprint: roverFoot,
    pivotAngleDeg: Number.isFinite(boardPivotDeg) ? boardPivotDeg : 60,
    turnRadius: Number.isFinite(boardTurnRadius) && boardTurnRadius > 0 ? boardTurnRadius : 1.0,
  }), [roverFoot, boardPivotDeg, boardTurnRadius]);

  const plan = useMissionPlan(planOpts);

  /**
   * หน้าโหมดพ่วงคำนวณเส้นทางด้วยลอจิกเดียวกับหน้าวางแผนภารกิจทุกประการ
   *
   * ปุ่ม "คำนวณเส้นทาง" จึงได้ผลเหมือนกันเป๊ะทั้งสองหน้า
   * ส่วนเส้นทางที่เผื่อที่ให้ตีวงกลับ อยู่ในแผง "สร้างเส้นทางสำหรับพ่วงท้าย"
   * ซึ่งมีให้เลือกหลายรูปแบบและเทียบตัวเลขให้ดูก่อนตัดสินใจ
   *
   * ที่ต่างจากหน้าปกติมีอย่างเดียวคือระยะเผื่อรอบสิ่งกีดขวาง เพราะเส้นทาง
   * คุมได้แค่จุด GPS ไม่ได้คุมตัวพ่วง ถ้าเผื่อน้อยกว่าครึ่งความกว้างขบวน
   * ล้อจะทับก้อนแน่นอน (วัดแล้ว: เผื่อ 0.3 ม. -> ล้อทับ 487 ม. · 1.5 ม. -> 0 ม.)
   */
  const trailerPlan = useMissionPlan({
    /**
     * ปุ่มคำนวณของหน้านี้ไม่ปัดหัวมุม
     *
     * ขบวนพ่วงเลี้ยวด้วยรัศมี 3.13 ม. ซึ่งกว้างกว่าหัวแถวที่มีให้ (เท่าระยะห่างเส้น)
     * การปัดมุมจึงทำไม่ได้อยู่แล้ว เคยลองแล้วปัดได้ 6 จาก 131 มุมบนแปลงจริง
     * มีแต่ทำให้ผู้ใช้สับสนว่าทำไมตั้งค่าแล้วไม่มีอะไรเกิดขึ้น
     *
     * ปุ่มนี้จึงคิดจาก "ระยะห่างเส้น" กับ "ระยะเผื่อรอบสิ่งกีดขวาง" เท่านั้น
     * ส่วนเรื่องตีวงให้ขบวนไปอยู่ในแผง "ลดจุดหยุดหมุน" ซึ่งวางเส้นทางใหม่
     * โดยกันที่ไว้ตีวงตั้งแต่แรก และมีช่องตั้งรัศมีของตัวเอง
     */
    smoothPivots: false,
    /**
     * แต่ตัวลดจุดต้องไม่ทำลายโค้งที่แผง "ลดจุดหยุดหมุน" วางไว้
     *
     * ปิดปัดมุมแล้วตัวลดจุดจะไม่รู้ว่าต้องกันโค้ง มันดูแค่ระยะเบี่ยง 0.15 ม.
     * จุดบนโค้งรัศมี 3 ม. จึงถูกตัดจนเหลือเป็นมุมหักที่บอร์ดสั่งหยุดหมุน
     * วัดด้วยตัวจำลองที่วิ่งตามจุดจริง (พื้นที่เต็มลานดอยสะเก็ด แบบปัดหัวมุม):
     * ไม่กัน 28 ครั้ง -> กันไว้ 12 ครั้ง · a.json แบบตีวงกว้าง 12 -> 4 ครั้ง
     * มีพ่วงแล้วทุกครั้งที่หยุดหมุนคือพ่วงพับเข้าหาตัวรถ
     */
    maxWaypointTurnDeg: planOpts.pivotAngleDeg > 0 ? planOpts.pivotAngleDeg : 60,
    curveKeepDeg: 12,
    cornerRadius: Number(trailerSize.geo.recommendedRadius.toFixed(2)),
    cornerMinRadius: Number(trailerSize.geo.recommendedRadius.toFixed(2)),
    obstacleClearance: Number(
      (Math.max(trailerSize.geo.cfg.trailerW, trailerSize.geo.cfg.roverW) / 2 + 0.75).toFixed(2)
    ),
    roverFootprint: roverFoot,
    pivotAngleDeg: planOpts.pivotAngleDeg,
    turnRadius: planOpts.turnRadius,
  });

  // ---- การเชื่อมต่อบอร์ด ----
  const [showConnectionModal, setShowConnectionModal] = useState(false);
  const [comPort, setComPort] = useState('');
  const [baudRate, setBaudRate] = useState(57600);
  const [availablePorts, setAvailablePorts] = useState([]);
  // ระหว่างเชื่อมต่อ/ตัดการเชื่อมต่อ เก็บข้อมูลไว้โชว์หน้าต่างความคืบหน้า
  const [connecting, setConnecting] = useState(null);

  const fetchPorts = useCallback(async () => {
    try {
      const data = await api.getPorts();
      const ports = data?.ports || [];
      setAvailablePorts(ports);
      // ยังไม่ได้เลือกพอร์ต ก็เลือกตัวแรกให้เลย จะได้กดเชื่อมต่อได้ทันที
      setComPort((prev) => prev || (ports[0] ? ports[0].device : ''));
    } catch (e) {
      console.error('Failed to fetch ports', e);
    }
  }, []);

  // โหลดรายชื่อพอร์ตครั้งแรก และทุกครั้งที่เปิดหน้าต่างเชื่อมต่อ
  useEffect(() => { fetchPorts(); }, [fetchPorts]);
  useEffect(() => { if (showConnectionModal) fetchPorts(); }, [showConnectionModal, fetchPorts]);

  const togglePixhawkConnection = useCallback(async () => {
    if (tel.pixhawkConnected) {
      setConnecting({ mode: 'disconnect' });
      try { await api.disconnectPixhawk(); } catch (e) { console.error(e); }
      setConnecting(null);
      return;
    }
    if (!comPort) return;
    setConnecting({ mode: 'connect', port: comPort, baud: baudRate });
    try { await api.connectPixhawk(comPort, baudRate); } catch (e) { console.error(e); }
    setConnecting(null);
    setShowConnectionModal(false);
  }, [tel.pixhawkConnected, comPort, baudRate]);

  const activePage = PAGES.find((p) => p.id === currentPage) || PAGES[0];
  const PageIcon = activePage.icon;

  return (
    <div className="donaus-app">
      <aside className="donaus-sidebar">
        <div className="donaus-logo">
          <img src={logoImg} alt="Logo" className="logo-image" />
        </div>
        <nav className="nav-menu">
          {PAGES.map(({ id, label, icon: Icon }) => (
            <button key={id} className={`nav-item ${currentPage === id ? 'active' : ''}`} onClick={() => setCurrentPage(id)}>
              <Icon size={18} /> <span>{label}</span>
            </button>
          ))}
        </nav>
      </aside>

      <main className="donaus-main">
        <header className="donaus-topbar">
          <div className="topbar-title">
            <PageIcon size={20} color="var(--accent-green)" />
            <h2>{activePage.title}</h2>
          </div>
          <div
            className="topbar-user"
            onClick={() => setShowConnectionModal(true)}
            style={{
              cursor: 'pointer', padding: '6px 12px', borderRadius: '8px', background: 'rgba(255,255,255,0.05)',
              display: 'flex', alignItems: 'center', gap: '8px', border: '1px solid var(--panel-border)',
            }}
          >
            <span
              className="status-dot"
              style={{
                background: tel.pixhawkConnected ? 'var(--accent-green)' : 'var(--accent-red)',
                boxShadow: `0 0 8px ${tel.pixhawkConnected ? 'var(--accent-green)' : 'var(--accent-red)'}`,
              }}
            />
            <span
              className="status-text"
              style={{ color: tel.pixhawkConnected ? 'var(--text-primary)' : 'var(--text-secondary)', fontWeight: 600 }}
            >
              {tel.pixhawkConnected ? 'Online' : 'Offline'}
            </span>
            <ChevronDown size={14} color="var(--text-secondary)" />
          </div>
        </header>

        {currentPage === 'planner' && (
          <PlannerPage
            plan={plan}
            telemetry={tel.telemetry}
            pixhawkConnected={tel.pixhawkConnected}
            mapOffset={mapOffset}
            setMapOffset={setMapOffset}
            board={board}
          />
        )}

        {currentPage === 'trailer' && (
          <TrailerPlannerPage
            plan={trailerPlan}
            trailerSize={trailerSize}
            telemetry={tel.telemetry}
            pixhawkConnected={tel.pixhawkConnected}
            mapOffset={mapOffset}
            setMapOffset={setMapOffset}
            board={board}
          />
        )}

        {currentPage === 'status' && (
          <StatusPage telemetry={tel.telemetry} pathHistory={tel.pathHistory} mapOffset={mapOffset} board={board} />
        )}

        {currentPage === 'rtk' && (
          <RtkPage
            telemetry={tel.telemetry}
            rtkStatus={tel.rtkStatus}
            setRtkStatus={tel.setRtkStatus}
            surveyStatus={tel.surveyStatus}
            setSurveyStatus={tel.setSurveyStatus}
            surveyProgress={tel.surveyProgress}
            availablePorts={availablePorts}
            onRefreshPorts={fetchPorts}
          />
        )}

        {currentPage === 'settings' && (
          <SettingsPage systemMessages={tel.systemMessages} pixhawkConnected={tel.pixhawkConnected} />
        )}
      </main>

      <ConnectionModal
        open={showConnectionModal}
        onClose={() => setShowConnectionModal(false)}
        pixhawkConnected={tel.pixhawkConnected}
        onToggleConnection={togglePixhawkConnection}
        comPort={comPort}
        setComPort={setComPort}
        baudRate={baudRate}
        setBaudRate={setBaudRate}
        availablePorts={availablePorts}
        onRefreshPorts={fetchPorts}
      />

      <ConnectingModal info={connecting} />

      <Toasts messages={tel.systemMessages} />

      <MissionProgressModal progress={tel.telemetry?.missionProgress} onCancel={() => api.cancelMission()} />
    </div>
  );
}

export default function AppWithErrorBoundary(props) {
  return (
    <ErrorBoundary>
      <App {...props} />
    </ErrorBoundary>
  );
}
