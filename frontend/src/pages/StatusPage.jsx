// ==========================================
// หน้า "สถานะรถตัดหญ้า" — แผนที่สด + การ์ดข้อมูล
// ==========================================
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, Polygon, Polyline } from 'react-leaflet';
import { ChevronDown } from 'lucide-react';

import * as turf from '@turf/turf';

import { DEFAULT_CENTER } from '../config';
import * as api from '../lib/api';
import { applyOffset, pathLengthM } from '../lib/geo';
import { CenterMapButton, MapInvalidator, MapZoomControl } from '../components/map/MapControls';
import { ZOOM_MAX, ZOOM_SNAP } from '../lib/mapZoom';
import { MissionPath, RoverMarker, SatelliteTiles } from '../components/map/layers';
import {
  ActiveMissionCard, ArmModeCards, ArmModeSummary, GpsCards, GpsSummary,
  LinkHealthBar, LinkHealthDot,
  MaintenanceCard, MissionProgressBar, RefuelTimerCard, ShowPathSwitch,
} from '../components/status/StatusOverlays';
import StatusColumn from '../components/status/StatusColumn';
import logoImg from '../assets/logo.png';
import { appAlert, appConfirm } from '../lib/dialog';

/** แท็บข้อมูลในแผงซ้าย */
const STATUS_TABS = [
  { id: 'mission', label: 'ภารกิจ' },
  { id: 'gps', label: 'GPS' },
  { id: 'care', label: 'ดูแลรักษา' },
];

/** คำนวณพื้นที่ของ polygon (ตร.ม.) */
function polygonArea(poly) {
  if (!poly || poly.length < 3) return 0;
  try {
    const ring = [...poly];
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (Math.abs(first[0] - last[0]) > 1e-9 || Math.abs(first[1] - last[1]) > 1e-9) ring.push(first);
    return turf.area(turf.polygon([ring.map((p) => [p[1], p[0]])]));
  } catch (e) {
    return 0;
  }
}

/** จุดชุดเดียวกันไหม (บอร์ดเก็บพิกัดเป็น degE7 จึงเผื่อเศษปัดไว้นิดหน่อย) */
function samePoints(a, b) {
  if (!a?.length || a.length !== b?.length) return false;
  const TOL = 2e-7;
  return a.every((p, i) => Math.abs(p[0] - b[i][0]) <= TOL && Math.abs(p[1] - b[i][1]) <= TOL);
}

export function StatusPage({ telemetry, pathHistory, mapOffset, board, pixhawkConnected = false, onOpenConnection = null }) {
  const [showWaypoints, setShowWaypoints] = useState(true);
  // แท็บที่เปิดอยู่ในแผงข้อมูล (การแสดงผลอย่างเดียว)
  const [statusTab, setStatusTab] = useState('mission');
  // สลับแท็บแล้วเริ่มดูจากบนสุดของแท็บนั้น (แท็บเล็ต — ทุกแท็บใช้ช่องเลื่อนเดียวกัน)
  const tabScrollRef = useRef(null);
  useEffect(() => {
    if (tabScrollRef.current) tabScrollRef.current.scrollTop = 0;
  }, [statusTab]);
  const [refuelTimer, setRefuelTimer] = useState(2400); // 40 นาที
  const [isTimerRunning, setIsTimerRunning] = useState(false);

  /*
   * ภารกิจที่แสดงบนหน้านี้ = ภารกิจที่อยู่บนบอร์ดจริง
   * ------------------------------------------------
   * เดิมแสดง "แผนล่าสุดที่หน้าเว็บบันทึกไว้" ตลอด ถ้าแผนนั้นเก่า หรือรถถูกส่งภารกิจจาก
   * Mission Planner มาแล้ว หน้านี้จะโชว์เส้นทางที่ไม่ใช่ของที่รถจะวิ่งจริง
   * (วัดกับรถจริง: หน้าสถานะโชว์ 656 จุด 1.09 กม. แต่บนบอร์ดคือ 80 จุด 366 ม. ห่างกัน 1.6 กม.)
   *
   *   board  จุดของภารกิจบนบอร์ด — เซิร์ฟเวอร์อ่านเองหลังเชื่อมต่อ และจำจากการอัปโหลดที่สำเร็จ
   *          telemetry.boardMission.seq เปลี่ยนเมื่อไร ค่อยโหลดรายการจุดใหม่
   *   plan   แผนล่าสุดที่หน้าเว็บส่งขึ้นรถ (มีขอบเขตแปลง/สิ่งกีดขวาง) — ใช้แสดงขอบเขตแปลง
   *          เฉพาะเมื่อจุดที่ส่งขึ้นไปตรงกับของบนบอร์ดทุกจุด
   *
   * แยกจาก state ของหน้าวางแผนเสมอ (เวอร์ชันแรกโหลดทับแผนที่ผู้ใช้กำลังวาดอยู่)
   */
  const bm = telemetry.boardMission || {};
  const [boardPts, setBoardPts] = useState([]);
  const [plan, setPlan] = useState({ savedPolygon: [], obstacles: [], uploaded: [] });
  const [syncAsked, setSyncAsked] = useState(false);

  const currentOffset = mapOffset;

  useEffect(() => {
    if (!bm.known) {
      setBoardPts([]);
      return undefined;
    }
    let cancelled = false;
    api
      .getBoardMission()
      .then((d) => {
        if (cancelled || d.status !== 'success') return;
        setBoardPts((d.waypoints || []).map((w) => [w.lat, w.lng]));
      })
      .catch((e) => console.error(e));
    return () => {
      cancelled = true;
    };
  }, [bm.known, bm.seq]);

  // โหลดแผนใหม่ทุกครั้งที่ภารกิจบนบอร์ดเปลี่ยน (หน้าเว็บบันทึกแผนทันทีหลังสั่งอัปโหลด)
  useEffect(() => {
    let cancelled = false;
    api
      .getActiveWaypoint()
      .then((data) => {
        if (cancelled || data.status !== 'success') return;
        const d = data.data || {};
        setPlan({ savedPolygon: d.savedPolygon || [], obstacles: d.obstacles || [], uploaded: d.uploadedWaypoints || [] });
      })
      .catch((e) => console.error(e));
    return () => {
      cancelled = true;
    };
  }, [bm.seq]);

  useEffect(() => {
    if (bm.syncing || bm.known) setSyncAsked(false);
  }, [bm.syncing, bm.known]);

  const planMatches = useMemo(() => samePoints(plan.uploaded, boardPts), [plan.uploaded, boardPts]);
  const missionStats = useMemo(() => ({
    distance: pathLengthM(boardPts),
    // ขนาดพื้นที่มีเฉพาะเมื่อรู้ว่าภารกิจบนบอร์ดมาจากแปลงไหน
    area: planMatches ? polygonArea(plan.savedPolygon) : null,
  }), [boardPts, planMatches, plan.savedPolygon]);

  const askSync = async () => {
    setSyncAsked(true);
    try {
      const d = await api.syncBoardMission();
      if (d.status !== 'success') {
        setSyncAsked(false);
        appAlert(d.message, { title: 'อ่านภารกิจจากรถไม่ได้', tone: 'error' });
      }
    } catch (e) {
      setSyncAsked(false);
      appAlert(e.message, { title: 'ติดต่อเซิร์ฟเวอร์ไม่ได้', tone: 'error' });
    }
  };

  // จับเวลาอัตโนมัติเมื่อรถอยู่ในโหมด AUTO และ ARMED
  useEffect(() => {
    setIsTimerRunning(telemetry.mode === 'AUTO' && telemetry.armed);
  }, [telemetry.mode, telemetry.armed]);

  useEffect(() => {
    if (!isTimerRunning) return undefined;
    if (refuelTimer === 0) {
      // กล่องของเว็บไม่หยุดหน้าจอ (alert ของเบราว์เซอร์เดิมแช่ทั้งหน้า telemetry หยุดอัปเดตด้วย)
      appAlert('ครบ 40 นาทีแล้ว หยุดรถเติมน้ำมันก่อนทำงานต่อ', { title: 'ถึงเวลาเติมน้ำมัน', tone: 'warning' });
      setRefuelTimer(2400);
      return undefined;
    }
    const interval = setInterval(() => setRefuelTimer((prev) => prev - 1), 1000);
    return () => clearInterval(interval);
  }, [isTimerRunning, refuelTimer]);

  const handleResetStats = async () => {
    const ok = await appConfirm('ระยะทางและเวลาทำงานสะสมจะกลับเป็น 0', {
      title: 'รีเซ็ตรอบการบำรุงรักษา?',
      okLabel: 'รีเซ็ต',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.resetStats();
      appAlert('รีเซ็ตข้อมูลการบำรุงรักษาเรียบร้อยแล้ว', { tone: 'success' });
    } catch (e) {
      appAlert(e.message, { title: 'รีเซ็ตไม่สำเร็จ', tone: 'error' });
    }
  };

  // บรรทัดรองใต้หัวแผง — สถานะการเชื่อมต่อและความสดของข้อมูล
  const age = Number(telemetry.heartbeatAge);
  const subtitle = pixhawkConnected
    ? `เชื่อมต่อแล้ว · อัปเดตล่าสุด ${Number.isFinite(age) ? (age < 2 ? 'เมื่อสักครู่' : `${age.toFixed(0)} วิ.ที่แล้ว`) : '—'}`
    : 'ยังไม่ได้เชื่อมต่อบอร์ด · อัปเดตล่าสุด —';
  // ข้อมูลภารกิจแสดงเฉพาะตอนต่อบอร์ดอยู่และรู้แน่ว่าบนบอร์ดมีภารกิจ นอกนั้นแสดง "-"
  const hasMission = pixhawkConnected && !!bm.known && boardPts.length > 0;
  const showPlanShapes = hasMission && planMatches;

  /** บรรทัดบอกที่มาของข้อมูลภารกิจ ใต้กล่องข้อมูล */
  let missionNote = null;
  if (!pixhawkConnected) missionNote = 'ต่อบอร์ดแล้วระบบจะอ่านภารกิจในรถให้เอง';
  else if (bm.syncing || syncAsked) missionNote = 'กำลังอ่านภารกิจจากรถ...';
  else if (!bm.known) missionNote = `ยังไม่ทราบภารกิจในรถ${bm.error ? ` — ${bm.error}` : ''}`;
  else if (boardPts.length === 0) missionNote = 'ยังไม่มีภารกิจที่ใช้งานอยู่ในรถ';
  else if (!planMatches) missionNote = 'ภารกิจในรถไม่ได้มาจากแผนล่าสุดบนเว็บนี้ จึงไม่มีขอบเขตแปลงให้แสดง';

  return (
    <div className="donaus-content status-page">
      <div className="status-map">
        {/* ซูมละเอียดเหมือนหน้าวางแผน — ดูตำแหน่งรถใกล้ ๆ ได้โดยภาพไม่กระโดด */}
        <MapContainer
          key="status-map"
          center={[telemetry.lat || DEFAULT_CENTER[0], telemetry.lng || DEFAULT_CENTER[1]]}
          zoom={18}
          style={{ width: '100%', height: '100%' }}
          zoomControl={false}
          zoomSnap={ZOOM_SNAP}
          zoomDelta={0.25}
          wheelPxPerZoomLevel={140}
          maxZoom={ZOOM_MAX}
        >
          <MapInvalidator />
          <SatelliteTiles />
          <MapZoomControl />
          <CenterMapButton
            lat={applyOffset([telemetry.lat, telemetry.lng], currentOffset)[0]}
            lng={applyOffset([telemetry.lat, telemetry.lng], currentOffset)[1]}
          />

          {showWaypoints && (
            <>
              {/* เส้นทาง = ภารกิจบนบอร์ดจริง · ขอบเขตแปลง/สิ่งกีดขวางเฉพาะเมื่อเป็นแผนเดียวกัน */}
              <MissionPath waypoints={hasMission ? boardPts : []} currentOffset={currentOffset} color="var(--map-green)" markerLimit={200} />
              {showPlanShapes && plan.savedPolygon.length > 0 && (
                <Polygon positions={applyOffset(plan.savedPolygon, currentOffset)} color="var(--map-green)" fillOpacity={0.1} weight={3} interactive={false} />
              )}
              {showPlanShapes && plan.obstacles.map((obs, idx) => (
                <Polygon
                  key={`status-obs-${idx}`}
                  positions={applyOffset(obs, currentOffset)}
                  color="rgba(255,51,51,0.8)"
                  fillColor="rgba(255,0,0,0.3)"
                  fillOpacity={1}
                  weight={2}
                  interactive={false}
                />
              ))}
            </>
          )}

          {/* ร่องรอยที่รถวิ่งผ่านจริง */}
          {pathHistory.length > 1 && (
            <Polyline positions={applyOffset(pathHistory, currentOffset)} color="var(--map-yellow)" weight={4} opacity={0.8} interactive={false} />
          )}

          {/* ตัวรถ + เส้นชี้ทิศทางหน้ารถ
              (เวอร์ชันก่อนหน้าใช้ <Marker> เปล่า ๆ ทำให้เส้นหน้ารถหายไปจากหน้านี้) */}
          <RoverMarker telemetry={telemetry} currentOffset={currentOffset} />
        </MapContainer>
      </div>

      {/* มือถือ: โลโก้กับปุ่มสถานะการเชื่อมต่อลอยบนแผนที่ (แถบบนซ่อนอยู่) */}
      <div className="status-phone-top">
        <div className="logo-pill glass">
          <img className="logo-pill-img" src={logoImg} alt="donaus" />
        </div>
        {onOpenConnection && (
          <button
            type="button"
            className={`conn-btn is-glass ${pixhawkConnected ? 'is-online' : 'is-offline'}`}
            onClick={onOpenConnection}
            aria-haspopup="dialog"
          >
            <span className="conn-dot" aria-hidden="true" />
            <span>{pixhawkConnected ? 'ออนไลน์' : 'ออฟไลน์'}</span>
            <ChevronDown size={14} className="sw-2" aria-hidden="true" />
          </button>
        )}
      </div>

      <StatusColumn
        title="สถานะรถตัดหญ้า"
        label="ข้อมูลรถ"
        subtitle={subtitle}
        storageKey="statusPanelLeft"
        summary={(
          <>
            <LinkHealthDot telemetry={telemetry} />
            <ArmModeSummary telemetry={telemetry} />
            <GpsSummary telemetry={telemetry} />
          </>
        )}
      >
        <div className="status-fixed">
          {/* ต้องอยู่บนสุด — เป็นเรื่องที่ต้องรู้ก่อนดูอย่างอื่นทั้งหมด */}
          <LinkHealthBar telemetry={telemetry} />
          <ArmModeCards telemetry={telemetry} />
          <MissionProgressBar telemetry={telemetry} empty={!pixhawkConnected} />

          <div className="seg status-tabs" role="tablist" aria-label="หมวดข้อมูล">
            {STATUS_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                id={`status-tab-${t.id}`}
                aria-selected={statusTab === t.id}
                aria-controls={`status-pane-${t.id}`}
                className={statusTab === t.id ? 'is-on' : ''}
                onClick={() => setStatusTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* ทุกแท็บวาดค้างไว้ ซ่อนเฉพาะที่ไม่ได้เลือก */}
        <div className="status-scroll" ref={tabScrollRef}>
          <div id="status-pane-mission" role="tabpanel" aria-labelledby="status-tab-mission" hidden={statusTab !== 'mission'}>
            <ActiveMissionCard
              waypointCount={boardPts.length}
              missionStats={missionStats}
              points={boardPts}
              board={board}
              empty={!hasMission}
            />
            {missionNote && <p className="ios-note status-mission-note">{missionNote}</p>}
            {pixhawkConnected && !bm.known && !bm.syncing && !syncAsked && (
              <button type="button" className="btn btn-tint btn-block status-sync-btn" onClick={askSync}>
                อ่านภารกิจจากรถ
              </button>
            )}
            <div className="ios-group status-path-switch">
              <ShowPathSwitch showWaypoints={showWaypoints} setShowWaypoints={setShowWaypoints} />
            </div>
          </div>

          <div id="status-pane-gps" role="tabpanel" aria-labelledby="status-tab-gps" hidden={statusTab !== 'gps'}>
            <GpsCards telemetry={telemetry} />
          </div>

          <div id="status-pane-care" role="tabpanel" aria-labelledby="status-tab-care" hidden={statusTab !== 'care'}>
            <RefuelTimerCard
              refuelTimer={refuelTimer}
              setRefuelTimer={setRefuelTimer}
              isTimerRunning={isTimerRunning}
              setIsTimerRunning={setIsTimerRunning}
              telemetry={telemetry}
            />
            <MaintenanceCard telemetry={telemetry} onReset={handleResetStats} />
          </div>
        </div>
      </StatusColumn>
    </div>
  );
}

export default StatusPage;
