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
import { Activity, ChevronDown, Map as MapIcon, Radio, SlidersHorizontal, Truck } from 'lucide-react';

import './index.css';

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
import DialogHost from './components/common/DialogHost';

import PlannerPage from './pages/PlannerPage';
import TrailerPlannerPage from './pages/TrailerPlannerPage';
import StatusPage from './pages/StatusPage';
import RtkPage from './pages/RtkPage';
import SettingsPage from './pages/SettingsPage';
import logoImg from './assets/logo.png';

/**
 * เมนูหลัก 5 หน้า — id ต้องคงเดิม (เป็นปลายทางของทุกปุ่มและของ ?wifi=setup)
 *
 *   label  ชื่อบนแถบบน (จอ ≥ 768px)
 *   short  ชื่อบนแถบแท็บล่าง (มือถือ)
 *   title  ชื่อเต็มของหน้า ใช้เป็นป้ายให้โปรแกรมอ่านหน้าจอ
 */
const PAGES = [
  { id: 'status', label: 'สถานะรถ', short: 'สถานะรถ', icon: Activity, title: 'สถานะรถตัดหญ้า (Rover Status)' },
  { id: 'planner', label: 'วางแผนภารกิจ', short: 'วางแผน', icon: MapIcon, title: 'ระบบวางแผนภารกิจ (Mission Planner)' },
  { id: 'trailer', label: 'แบบมีพ่วง', short: 'แบบมีพ่วง', icon: Truck, title: 'วางแผนภารกิจแบบมีพ่วงท้าย (Trailer Mode)' },
  { id: 'rtk', label: 'RTK', short: 'RTK', icon: Radio, title: 'ตั้งค่าการเชื่อมต่อ RTK (RTK Settings)' },
  { id: 'settings', label: 'ตั้งค่า', short: 'ตั้งค่า', icon: SlidersHorizontal, title: 'ตั้งค่าระบบ (Settings)' },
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
  // เหตุผลที่เชื่อมต่อ/ตัดการเชื่อมต่อไม่สำเร็จ — โชว์ในหน้าต่างเชื่อมต่อ
  // (เดิมทิ้งคำตอบของเซิร์ฟเวอร์ไป ผู้ใช้เห็นแค่ "ออฟไลน์" โดยไม่รู้ว่าเพราะอะไร)
  const [connectError, setConnectError] = useState('');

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
    setConnectError('');
    if (tel.pixhawkConnected) {
      setConnecting({ mode: 'disconnect' });
      let res;
      try { res = await api.disconnectPixhawk(); } catch (e) { res = { status: 'error', message: `ติดต่อเซิร์ฟเวอร์ไม่ได้: ${e.message}` }; }
      setConnecting(null);
      if (res?.status === 'success') setShowConnectionModal(false);
      else setConnectError(res?.message || 'ตัดการเชื่อมต่อไม่สำเร็จ');
      return;
    }
    if (!comPort) {
      setConnectError('ยังไม่ได้เลือกพอร์ต — เสียบวิทยุหรือสาย USB ของบอร์ดแล้วกดปุ่มค้นหาพอร์ต');
      return;
    }
    setConnecting({ mode: 'connect', port: comPort, baud: baudRate });
    let res;
    try { res = await api.connectPixhawk(comPort, baudRate); } catch (e) { res = { status: 'error', message: `ติดต่อเซิร์ฟเวอร์ไม่ได้: ${e.message}` }; }
    setConnecting(null);
    // สำเร็จค่อยปิดหน้าต่าง ไม่สำเร็จให้ค้างไว้พร้อมเหตุผล จะได้เปลี่ยนพอร์ต/baud แล้วลองใหม่ได้ทันที
    if (res?.status === 'success') setShowConnectionModal(false);
    else setConnectError(res?.message || 'เชื่อมต่อไม่สำเร็จ (ไม่ทราบสาเหตุ)');
  }, [tel.pixhawkConnected, comPort, baudRate]);

  const activePage = PAGES.find((p) => p.id === currentPage) || PAGES[0];
  const openConnection = useCallback(() => { setConnectError(''); setShowConnectionModal(true); }, []);

  return (
    <div className="donaus-app">
      {/* แถบบน — จอ ≥ 768px: โลโก้ · เมนู 5 หน้าแบบ segmented · ปุ่มสถานะการเชื่อมต่อ */}
      <header className="app-bar">
        <div className="app-logo">
          <img className="app-logo-img" src={logoImg} alt="donaus" />
        </div>
        <nav className="app-nav" aria-label="เมนูหลัก">
          <div className="app-nav-seg">
            {PAGES.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                className={`app-nav-item${currentPage === id ? ' is-on' : ''}`}
                aria-current={currentPage === id ? 'page' : undefined}
                onClick={() => setCurrentPage(id)}
              >
                <Icon size={18} aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </nav>
        <div className="app-bar-end">
          <button
            type="button"
            className={`conn-btn ${tel.pixhawkConnected ? 'is-online' : 'is-offline'}`}
            onClick={openConnection}
            aria-haspopup="dialog"
          >
            <span className="conn-dot" aria-hidden="true" />
            <span>{tel.pixhawkConnected ? 'ออนไลน์' : 'ออฟไลน์'}</span>
            <ChevronDown size={14} className="sw-2" aria-hidden="true" />
          </button>
        </div>
      </header>

      <main className={`donaus-main page-${currentPage}`} aria-label={activePage.title}>
        {currentPage === 'planner' && (
          <PlannerPage
            plan={plan}
            telemetry={tel.telemetry}
            pixhawkConnected={tel.pixhawkConnected}
            mapOffset={mapOffset}
            setMapOffset={setMapOffset}
            board={board}
            onOpenConnection={openConnection}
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
            onOpenConnection={openConnection}
          />
        )}

        {currentPage === 'status' && (
          <StatusPage
            telemetry={tel.telemetry}
            pathHistory={tel.pathHistory}
            mapOffset={mapOffset}
            board={board}
            pixhawkConnected={tel.pixhawkConnected}
            onOpenConnection={openConnection}
          />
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
            pixhawkConnected={tel.pixhawkConnected}
            onOpenConnection={openConnection}
          />
        )}

        {currentPage === 'settings' && (
          <SettingsPage systemMessages={tel.systemMessages} pixhawkConnected={tel.pixhawkConnected} telemetry={tel.telemetry} />
        )}
      </main>

      {/* แถบแท็บล่าง — มือถือ (< 768px) */}
      <nav className="app-tabbar" aria-label="เมนูหลัก">
        {PAGES.map(({ id, short, icon: Icon }) => (
          <button
            key={id}
            type="button"
            className={`app-tab${currentPage === id ? ' is-on' : ''}`}
            aria-current={currentPage === id ? 'page' : undefined}
            onClick={() => setCurrentPage(id)}
          >
            <Icon size={24} aria-hidden="true" />
            <span>{short}</span>
          </button>
        ))}
      </nav>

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
        error={connectError}
        onClearError={() => setConnectError('')}
      />

      <ConnectingModal info={connecting} />

      <Toasts toasts={tel.toasts} onDismiss={tel.dismissToast} />

      <MissionProgressModal progress={tel.telemetry?.missionProgress} onCancel={() => api.cancelMission()} />

      {/* กล่องข้อความของเว็บ (appAlert / appConfirm) — ต้องอยู่บนสุดของทุกอย่าง */}
      <DialogHost />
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
