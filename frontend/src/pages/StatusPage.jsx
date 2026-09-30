// ==========================================
// หน้า "สถานะรถตัดหญ้า" — แผนที่สด + การ์ดข้อมูล
// ==========================================
import React, { useEffect, useState } from 'react';
import { MapContainer, Polygon, Polyline } from 'react-leaflet';
import { Navigation, Satellite } from 'lucide-react';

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
  MaintenanceCard, MissionProgressBar, RefuelTimerCard,
} from '../components/status/StatusOverlays';
import StatusColumn from '../components/status/StatusColumn';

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

export function StatusPage({ telemetry, pathHistory, mapOffset, board }) {
  const [showWaypoints, setShowWaypoints] = useState(true);
  const [refuelTimer, setRefuelTimer] = useState(2400); // 40 นาที
  const [isTimerRunning, setIsTimerRunning] = useState(false);

  // ภารกิจที่กำลังใช้งานอยู่จริง (แยกจากแผนที่กำลังวางในหน้า "วางแผนภารกิจ")
  //
  // เวอร์ชันเดิมโหลดทับ state ของหน้าวางแผนโดยตรง ทำให้ถ้าผู้ใช้กำลังวาดแปลงอยู่
  // แล้วสลับมาดูหน้าสถานะ งานที่วาดไว้จะถูกแทนที่ด้วยภารกิจที่อัปโหลดล่าสุดทันที
  const [active, setActive] = useState({
    savedPolygon: [], obstacles: [], waypoints: [], stats: { distance: 0, area: 0 },
  });

  const currentOffset = mapOffset;

  // โหลดแผนที่ใช้งานอยู่จากเซิร์ฟเวอร์เมื่อเข้าหน้านี้
  useEffect(() => {
    let cancelled = false;
    api
      .getActiveWaypoint()
      .then((data) => {
        if (cancelled || data.status !== 'success') return;
        const d = data.data || {};
        const wps = d.generatedWaypoints || [];
        const poly = d.savedPolygon || [];
        setActive({
          savedPolygon: poly,
          obstacles: d.obstacles || [],
          waypoints: wps,
          stats: { distance: pathLengthM(wps), area: polygonArea(poly) },
        });
      })
      .catch((e) => console.error(e));
    return () => {
      cancelled = true;
    };
  }, []);

  // จับเวลาอัตโนมัติเมื่อรถอยู่ในโหมด AUTO และ ARMED
  useEffect(() => {
    setIsTimerRunning(telemetry.mode === 'AUTO' && telemetry.armed);
  }, [telemetry.mode, telemetry.armed]);

  useEffect(() => {
    if (!isTimerRunning) return undefined;
    if (refuelTimer === 0) {
      alert('แจ้งเตือน: ถึงเวลาเติมน้ำมันแล้ว! (ครบ 40 นาที)');
      setRefuelTimer(2400);
      return undefined;
    }
    const interval = setInterval(() => setRefuelTimer((prev) => prev - 1), 1000);
    return () => clearInterval(interval);
  }, [isTimerRunning, refuelTimer]);

  const handleResetStats = async () => {
    if (!window.confirm('คุณต้องการรีเซ็ตรอบการบำรุงรักษา (ระยะทางและเวลาทำงาน) กลับเป็น 0 ใช่หรือไม่?')) return;
    try {
      await api.resetStats();
      alert('รีเซ็ตข้อมูลการบำรุงรักษาเรียบร้อยแล้ว!');
    } catch (e) {
      alert('ไม่สามารถรีเซ็ตได้: ' + e.message);
    }
  };

  return (
    <div className="donaus-content" style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden' }}>
      <div style={{ position: 'absolute', inset: 0, zIndex: 0 }}>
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
              <MissionPath waypoints={active.waypoints} currentOffset={currentOffset} color="var(--accent-green)" markerLimit={200} />
              {active.savedPolygon.length > 0 && (
                <Polygon positions={applyOffset(active.savedPolygon, currentOffset)} color="var(--accent-green)" fillOpacity={0.1} weight={3} interactive={false} />
              )}
              {active.obstacles.map((obs, idx) => (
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
            <Polyline positions={applyOffset(pathHistory, currentOffset)} color="var(--accent-yellow)" weight={4} opacity={0.8} interactive={false} />
          )}

          {/* ตัวรถ + เส้นชี้ทิศทางหน้ารถ
              (เวอร์ชันก่อนหน้าใช้ <Marker> เปล่า ๆ ทำให้เส้นหน้ารถหายไปจากหน้านี้) */}
          <RoverMarker telemetry={telemetry} currentOffset={currentOffset} />
        </MapContainer>
      </div>

      <div className="status-overlay-left">
        <StatusColumn
          title="สถานะรถ"
          icon={<Navigation size={14} />}
          side="left"
          storageKey="statusPanelLeft"
          summary={(
            <>
              <LinkHealthDot telemetry={telemetry} />
              <ArmModeSummary telemetry={telemetry} />
            </>
          )}
        >
          {/* ต้องอยู่บนสุด — เป็นเรื่องที่ต้องรู้ก่อนดูอย่างอื่นทั้งหมด */}
          <LinkHealthBar telemetry={telemetry} />
          <ArmModeCards telemetry={telemetry} />
          <RefuelTimerCard
            refuelTimer={refuelTimer}
            setRefuelTimer={setRefuelTimer}
            isTimerRunning={isTimerRunning}
            setIsTimerRunning={setIsTimerRunning}
            telemetry={telemetry}
          />
          <MaintenanceCard telemetry={telemetry} onReset={handleResetStats} />
        </StatusColumn>
      </div>

      <div className="status-overlay-right">
        <StatusColumn
          title="ตำแหน่งและภารกิจ"
          icon={<Satellite size={14} />}
          side="right"
          storageKey="statusPanelRight"
          summary={<GpsSummary telemetry={telemetry} />}
        >
          <GpsCards telemetry={telemetry} showWaypoints={showWaypoints} setShowWaypoints={setShowWaypoints} />
          <ActiveMissionCard
            waypointCount={active.waypoints.length}
            missionStats={active.stats}
            points={active.waypoints}
            board={board}
          />
        </StatusColumn>
      </div>

      <MissionProgressBar telemetry={telemetry} />
    </div>
  );
}

export default StatusPage;
