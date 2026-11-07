// ==========================================
// หน้า "วางแผนภารกิจ" — แผนที่ + แผงเครื่องมือด้านขวา
// ==========================================
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, Marker, Polygon, Polyline } from 'react-leaflet';
import * as turf from '@turf/turf';
import {
  ArrowRight, Folder, MapPin, PanelRightOpen, Search, X,
} from 'lucide-react';

import { DEFAULT_CENTER } from '../config';
import { INTERNAL_MISSION_ITEMS, capacitySource, suggestSdMissionKb } from '../lib/missionCapacity';
import * as api from '../lib/api';
import { applyOffset, removeOffset, pathLengthM } from '../lib/geo';
import {
  buildMissionItems, downloadTextFile, itemsToPoints, parseMissionText,
  writeMissionFile, writeWaypointsFile,
} from '../lib/missionFormat';

import { dotIcon, getSimRoverIcon, stationIcon } from '../components/map/icons';
import StationLegEditor from '../components/map/StationLegEditor';
import PathEditor from '../components/map/PathEditor';
import { legRangeOf, legsAttached, resyncStationLegs } from '../lib/stationRoute';
import { partPolyline } from '../lib/lineParts';
import { ZOOM_MAX, ZOOM_SNAP } from '../lib/mapZoom';
import {
  MapEvents, MapInvalidator, MapMouseTracker, MapWarper, CenterMapButton, MapZoomControl, WarpMarker,
} from '../components/map/MapControls';
import { MissionPath, RoverMarker, SatelliteTiles, UploadPoints } from '../components/map/layers';
import { ShapeEditor } from '../components/map/ShapeEditor';
import { DrawGuides } from '../components/map/DrawGuides';
import DrawHud from '../components/map/DrawHud';

import MapToolbar from '../components/map/MapToolbar';
import PathSettingsSection from '../components/planner/PathSettingsSection';
import MissionPlannerSection from '../components/planner/MissionPlannerSection';
import { MissionInfoSection, SimulationSection } from '../components/planner/MissionInfoSection';
import RoutePatternSection from '../components/planner/RoutePatternSection';
import TextRouteSection from '../components/planner/TextRouteSection';
import StationSection from '../components/planner/StationSection';
import PathEditSection from '../components/planner/PathEditSection';
import CollapsibleSection from '../components/common/CollapsibleSection';
import { LoadingOverlay } from '../components/common/Feedback';
import { useRoutePatterns } from '../hooks/useRoutePatterns';
import { usePathEdit } from '../hooks/usePathEdit';
import { simParamsFromBoard } from '../lib/roverSim';
import MissionManagerModal from '../components/modals/MissionManagerModal';

import { useSimulation } from '../hooks/useSimulation';
import { useShapeDrawing } from '../hooks/useShapeDrawing';
import { appAlert, appConfirm } from '../lib/dialog';

/**
 * @param {object} props
 * @param {React.ReactNode} [props.extraLayers]  เลเยอร์เพิ่มบนแผนที่ (โหมดพ่วงใช้วาดขบวน)
 * @param {React.ReactNode} [props.extraPanels]  แผงเพิ่มในแถบเครื่องมือ
 * @param {function} [props.beforeUpload]        ด่านตรวจก่อนอัปโหลด คืน false = ยกเลิก
 * @param {number}   [props.turnLimitDeg]        มุมเลี้ยวที่ถือว่าอันตราย (โหมดพ่วงส่งมาให้)
 *
 * สามตัวนี้เป็นตัวเลือกล้วน ๆ ไม่ส่งมาก็ทำงานเหมือนเดิมทุกประการ
 * มีไว้ให้หน้า "โหมดพ่วงท้าย" ใช้ตัวหน้านี้ซ้ำได้ทั้งดุ้น แทนที่จะก๊อปโค้ด 700 บรรทัด
 * ไปแก้เอง ซึ่งจะทำให้สองหน้าเพี้ยนออกจากกันเมื่อแก้อะไรทีหลัง
 */
export function PlannerPage({
  plan, telemetry, pixhawkConnected, mapOffset, setMapOffset, board,
  extraLayers = null, extraPanels = null, beforeUpload = null, turnLimitDeg = null,
  // แผงเครื่องมือเสริมที่ไปอยู่ในแท็บ "เส้นทาง" (โหมดพ่วงใช้วางแผงแถวขนาน)
  extraToolPanels = null,
  // เปิดหน้าต่างเชื่อมต่อบอร์ด (ปุ่ม "เชื่อมต่อ" ในแท็บส่งไปรถ)
  onOpenConnection = null,
  // ครึ่งความกว้างของส่วนที่กว้างที่สุดในขบวน — ใช้เตือนว่าระยะเผื่อพอไหม
  // หน้าวางแผนปกติไม่มีพ่วง จึงไม่ส่งมา แล้วคำเตือนก็ไม่ขึ้น
  trainHalfWidthM = 0,
  // รูปทรงขบวนพ่วง (ถ้ามี) — ใช้วัดว่าเส้นทางแต่ละแบบทำให้พ่วงพับแค่ไหน
  trainGeo = null,
  /**
   * โชว์ช่องตั้งค่าปัดหัวมุมในแผง "ตั้งค่าเส้นทาง" ไหม
   *
   * หน้าวางแผนปกติโชว์ เพราะปุ่มคำนวณใช้ค่าพวกนี้ตรง ๆ
   * หน้าโหมดพ่วงไม่โชว์ เพราะปุ่มคำนวณของหน้านั้นคิดจากระยะห่างเส้นกับ
   * ระยะเผื่อเท่านั้น ส่วนการปัดมุมย้ายไปอยู่ในการ์ด "ใช้เส้นทางเดิม ปัดแค่หัวมุม"
   * ของแผงลดจุดหยุดหมุน ซึ่งมีช่องกรอกของตัวเอง
   */
  showCornerFields = true,
}) {
  const draw = useShapeDrawing(plan);
  const sim = useSimulation(plan.rawWaypoints);

  /**
   * เส้นทางหลายรูปแบบที่ "เผื่อที่ไว้ตีวง"
   *
   * มีทั้งสองหน้า เพราะจุดหยุดหมุนที่ปลายแถวเป็นปัญหาของรถทุกคัน ไม่ใช่แค่รถพ่วง
   * ใช้ WP_PIVOT_ANGLE ที่อ่านจากบอร์ดจริงเป็นเกณฑ์ ไม่ใช่ค่าสมมติ
   */
  // ค่านำทางของบอร์ดจริง — ตัวจำลองใช้วิ่งตามจุดแบบเดียวกับที่รถทำ
  const boardNav = useMemo(() => simParamsFromBoard(board?.params), [board?.params]);
  const routes = useRoutePatterns(plan, trainGeo, {
    nav: boardNav,
    pivotAngleDeg: Number(board?.params?.WP_PIVOT_ANGLE) || 60,
    /**
     * ไม่มีพ่วง = ใช้รัศมีวงเลี้ยวของตัวรถเองที่อ่านจากบอร์ด
     *
     * เดิมถอยไปใช้ 2.5 ม. ตายตัวซึ่งเป็นค่าสมมติ ทำให้ต้องกันหัวแปลงกว้าง
     * เกินจำเป็นและปัดมุมได้น้อยลง ทั้งที่รถคันนี้เลี้ยวแคบกว่านั้นมาก
     */
    defaultRadius: Number(board?.params?.TURN_RADIUS) > 0
      ? Number(board.params.TURN_RADIUS)
      : 1.5,
  });

  /**
   * รัศมีวงเลี้ยวที่ใช้ปัดหัวมุมของเส้นทางไป-กลับจุดจอด
   *
   * ต้องเป็นค่าเดียวกับที่แผงลดจุดหยุดหมุนใช้ ไม่งั้นสองส่วนของเส้นทางเดียวกัน
   * จะเลี้ยวด้วยรัศมีคนละค่า  ขบวนพ่วงมาก่อนเพราะมันเลี้ยวแคบกว่านั้นแล้วพับ
   */
  const stationTurnRadius = trainGeo?.recommendedRadius
    || (Number(board?.params?.TURN_RADIUS) > 0 ? Number(board.params.TURN_RADIUS) : 1.5);

  /** เปิดโหมดลากปรับเส้นทางไป-กลับจุดจอดอยู่ไหม */
  const [editLegs, setEditLegs] = useState(false);

  /**
   * พิกัดใต้เมาส์เก็บเป็น ref ไม่ใช่ state
   *
   * mousemove ยิงนับร้อยครั้งต่อวินาทีตอนลากแผนที่ ถ้าเป็น state ทั้งหน้าจะ
   * re-render ตามทุกครั้ง รวมถึงหมุดบนแผนที่ทุกตัว — นี่คือสาเหตุหลักที่
   * "แปลงใหญ่แล้วลากแผนที่ไม่ไหว"  ตัวเลขนี้อ่านอย่างเดียว เขียนลง DOM ตรง ๆ ได้
   */
  const cursorRef = useRef(null);
  const [warpLat, setWarpLat] = useState('');
  const [warpLng, setWarpLng] = useState('');
  const [warpTarget, setWarpTarget] = useState(null);

  const [showPanel, setShowPanel] = useState(true);
  // แท็บของแผงวางแผน และช่องท้ายแผงที่ปุ่มหลักของแต่ละแท็บไปอยู่ (การแสดงผลอย่างเดียว)
  const [panelTab, setPanelTab] = useState('route');
  const [footRoute, setFootRoute] = useState(null);
  const [footTurns, setFootTurns] = useState(null);
  const [footSend, setFootSend] = useState(null);
  // สลับแท็บแล้วเริ่มดูจากบนสุดของแท็บนั้น (ทุกแท็บใช้ช่องเลื่อนเดียวกัน)
  const planBodyRef = useRef(null);
  useEffect(() => {
    if (planBodyRef.current) planBodyRef.current.scrollTop = 0;
  }, [panelTab]);

  /*
   * มือถือ: ลากแผงวางแผน (bottom sheet) ขึ้นลงได้ — การแสดงผลอย่างเดียว
   * ตำแหน่งขอบบนของแผงเก็บเป็นตัวแปร CSS --sheet-top บน .planner-page
   * แผนที่สูงตามขอบแผงเอง (กฎอยู่ใน index.css) จึงไม่ต้อง re-render ระหว่างลาก
   * ปล่อยนิ้วแล้วดีดไปจุดพักที่ใกล้ที่สุด: ขยายสุด / กลาง / ย่อเหลือหัวแผง
   */
  const pageRef = useRef(null);
  const sheetRef = useRef(null);
  const sheetDragRef = useRef(null);
  const sheetJustDraggedRef = useRef(false);
  const sheetStopsOf = (page, sheet) => {
    const h = page.clientHeight;
    const vh = window.innerHeight || h;
    const tabs = sheet.querySelector('.planner-tabs');
    const headH = tabs ? tabs.offsetTop + tabs.offsetHeight + 8 : 120;
    const collapsed = Math.max(0, h - headH);
    // ขยายสุดได้แค่ใต้แถบเครื่องมือ + ที่ของปุ่มตำแหน่งรถ/ซูม (ปุ่มลอยเหนือขอบแผง 56px)
    const bar = page.querySelector('.planner-topleft .maptool-bar');
    const barBottom = bar ? bar.getBoundingClientRect().bottom - page.getBoundingClientRect().top : 110;
    const expanded = Math.min(collapsed, Math.round(Math.max(120, h * 0.18, barBottom + 64)));
    const middle = Math.min(collapsed, Math.max(expanded, Math.round(Math.min(380, Math.max(240, vh * 0.43)) - 48)));
    return [expanded, middle, collapsed];
  };
  const setSheetTop = (page, top) => page.style.setProperty('--sheet-top', `${Math.round(top)}px`);
  const onSheetPointerDown = (e) => {
    const page = pageRef.current;
    const sheet = sheetRef.current;
    if (!page || !sheet || !window.matchMedia('(max-width: 767px)').matches) return;
    if (e.button !== undefined && e.button !== 0) return;
    // ปุ่มบนหัวแผง (แปลง / ปิด) ยังกดได้ตามปกติ
    if (e.target.closest('.planner-head button')) return;
    const stops = sheetStopsOf(page, sheet);
    sheetDragRef.current = {
      id: e.pointerId, startY: e.clientY, startTop: sheet.offsetTop,
      lastY: e.clientY, lastT: e.timeStamp, v: 0, moved: false, stops,
    };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ไม่รองรับก็ลากต่อได้ */ }
  };
  const onSheetPointerMove = (e) => {
    const d = sheetDragRef.current;
    const page = pageRef.current;
    if (!d || d.id !== e.pointerId || !page) return;
    const dy = e.clientY - d.startY;
    if (!d.moved && Math.abs(dy) < 6) return;
    if (!d.moved) { d.moved = true; page.classList.add('is-sheet-dragging'); }
    const dt = Math.max(1, e.timeStamp - d.lastT);
    d.v = (e.clientY - d.lastY) / dt;
    d.lastY = e.clientY;
    d.lastT = e.timeStamp;
    const [min, , max] = d.stops;
    setSheetTop(page, Math.min(max, Math.max(min, d.startTop + dy)));
  };
  const onSheetPointerEnd = (e) => {
    const d = sheetDragRef.current;
    const page = pageRef.current;
    const sheet = sheetRef.current;
    if (!d || d.id !== e.pointerId || !page || !sheet) return;
    sheetDragRef.current = null;
    if (!d.moved) return;
    page.classList.remove('is-sheet-dragging');
    // กันไม่ให้ click ที่ตามมาหลังลากไปสลับความสูงซ้ำ
    sheetJustDraggedRef.current = true;
    setTimeout(() => { sheetJustDraggedRef.current = false; }, 0);
    const [expanded, , collapsed] = d.stops;
    const stops = d.stops;
    const cur = d.startTop + (e.clientY - d.startY);
    // คาดว่าแผงจะไหลต่อไปถึงไหนจากความเร็วตอนปล่อย แล้วเลือกจุดพักที่ใกล้ที่สุด
    const aim = cur + Math.max(-3, Math.min(3, d.v)) * 200;
    let target = stops.reduce((a, b) => (Math.abs(b - aim) < Math.abs(a - aim) ? b : a));
    // ปัดเร็ว ๆ ให้ไปจุดพักถัดไปตามทิศที่ปัด
    if (Math.abs(d.v) > 1) {
      target = d.v > 0 ? (stops.find((s) => s > cur + 1) ?? collapsed) : ([...stops].reverse().find((s) => s < cur - 1) ?? expanded);
    }
    setSheetTop(page, target);
  };
  // แตะ (หรือกด Enter) ที่ขีดจับ: กลาง -> ขยายสุด, นอกนั้นกลับมากลาง
  const onGrabberClick = () => {
    const page = pageRef.current;
    const sheet = sheetRef.current;
    if (sheetJustDraggedRef.current || !page || !sheet) return;
    const [expanded, middle, collapsed] = sheetStopsOf(page, sheet);
    const cur = sheet.offsetTop;
    const near = [expanded, middle, collapsed].reduce((a, b) => (Math.abs(b - cur) < Math.abs(a - cur) ? b : a));
    setSheetTop(page, near === middle ? expanded : middle);
  };
  const sheetDragProps = {
    onPointerDown: onSheetPointerDown,
    onPointerMove: onSheetPointerMove,
    onPointerUp: onSheetPointerEnd,
    onPointerCancel: onSheetPointerEnd,
  };
  const [showMissionManager, setShowMissionManager] = useState(false);
  const [serverMissions, setServerMissions] = useState([]);
  const [guideData, setGuideData] = useState({});
  const [checkedGuides, setCheckedGuides] = useState([]);

  /**
   * เพดานจำนวนรายการของบอร์ด — ถามบอร์ดเอา ไม่ตรึงไว้ในโค้ด
   *
   * ขึ้นกับว่าเปิด BRD_SD_MISSION ไว้เท่าไร ต่างกันได้ตั้งแต่ 650 ถึง 4369 รายการ
   * ยังไม่ได้ต่อบอร์ด = ใช้ค่าของหน่วยความจำในบอร์ดไว้ก่อน ซึ่งเป็นค่าที่น้อยที่สุด
   */
  const [capacity, setCapacity] = useState({
    maxItems: INTERNAL_MISSION_ITEMS, sdMissionKb: null, known: false,
  });

  const [downloadedWaypoints, setDownloadedWaypoints] = useState([]);
  const [isUploading, setIsUploading] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);

  const currentOffset = mapOffset;

  // ---- โหลดรายชื่อแปลงจากเซิร์ฟเวอร์ ----
  const fetchServerMissions = async () => {
    try {
      const data = await api.listMissions();
      if (data.status === 'success') setServerMissions(data.missions);
    } catch (e) {
      console.error(e);
    }
  };
  useEffect(() => {
    fetchServerMissions();
  }, []);

  // ---- อ่าน WP_RADIUS จากบอร์ดเมื่อเชื่อมต่อ (เหมือนที่ Mission Planner ทำ) ----
  useEffect(() => {
    if (!pixhawkConnected) {
      plan.setVehicleWpRadius(null);
      return;
    }
    let cancelled = false;
    api
      .getParams(['WP_RADIUS', 'WP_RADIUS_M'])
      .then((data) => {
        if (cancelled || data.status !== 'success') return;
        const v = data.values?.WP_RADIUS_M ?? data.values?.WP_RADIUS;
        if (typeof v === 'number' && v > 0) plan.setVehicleWpRadius(v);
      })
      .catch(() => {});
    api
      .getMissionCapacity()
      .then((data) => {
        if (cancelled || data.status !== 'success') return;
        setCapacity({ maxItems: data.maxItems, sdMissionKb: data.sdMissionKb, known: true });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pixhawkConnected]);

  // ---- คำนวณเส้นทางใหม่อัตโนมัติเมื่อปรับองศา ----
  useEffect(() => {
    if (plan.rawWaypoints.length === 0 || plan.savedPolygon.length < 3) return undefined;
    const timer = setTimeout(plan.generate, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan.sweepAngle]);

  // ---- ดึงเส้นทางที่ดาวน์โหลดจากรถเมื่อเสร็จ ----
  const missionType = telemetry?.missionProgress?.type;
  const prevTypeRef = React.useRef(null);
  useEffect(() => {
    if (prevTypeRef.current === 'download' && !missionType) {
      api
        .getDownloadedMission()
        .then((data) => {
          if (data.waypoints?.length) setDownloadedWaypoints(data.waypoints.map((wp) => [wp.lat, wp.lng]));
        })
        .catch((e) => console.error('Failed to fetch downloaded waypoints:', e));
    }
    prevTypeRef.current = missionType;
  }, [missionType]);

  /**
   * ช่วงที่เป็นขาเชื่อมไป-กลับจุดจอด
   *
   * คิดจากเส้นทางจริงทุกครั้ง ไม่ใช่จำไว้ — ผู้ใช้กดคำนวณเส้นทางใหม่เมื่อไรก็ได้
   * ซึ่งจะล้างขาเชื่อมทิ้งเงียบ ๆ ถ้าจำตัวเลขไว้จะไปลากจุดของงานจริงแทน
   */
  const legRange = useMemo(
    () => (legsAttached(plan.rawWaypoints, plan.stationLegs)
      ? legRangeOf(plan.stationLegs) : null),
    [plan.rawWaypoints, plan.stationLegs]
  );

  /**
   * เส้นสีเขียววาดเฉพาะ "งานในแปลง"
   *
   * ขาไป-กลับจุดจอดมีเส้นสีฟ้าของตัวเองอยู่แล้ว (StationLegEditor) ถ้าปล่อยให้
   * เส้นเขียววาดทับทั้งเส้นทาง ช่วงไป-กลับจะกลายเป็นเขียวทับฟ้า แยกด้วยตาไม่ออก
   * ว่าช่วงไหนคืองานจริง  ตัดช่วงหัวท้ายออกจากเส้นเขียว สีจึงแบ่งกันชัด
   *
   * ต้อง useMemo ไม่งั้นได้อาร์เรย์ใหม่ทุก render แล้ว React.memo ของ MissionPath
   * จะพังทันที (กลับไปสร้างหมุดใหม่ทุกเฟรมเหมือนก่อนแก้เรื่องความเร็ว)
   */
  const missionOnly = useMemo(
    () => (legRange
      ? plan.rawWaypoints.slice(legRange.head, plan.rawWaypoints.length - legRange.tail)
      : plan.rawWaypoints),
    [plan.rawWaypoints, legRange]
  );

  /** จุดนี้เป็นของขาเชื่อมไหม (จุดรอยต่อถือเป็นของเส้นทางหลัก) */
  const isLegPoint = (idx) => !!legRange
    && (idx < legRange.head || idx > plan.rawWaypoints.length - 1 - legRange.tail);

  /**
   * แก้จุดบนขาเชื่อมแล้วต้องอัปเดตตัวขาเชื่อมเองด้วยเสมอ
   *
   * ถ้าอัปเดตแค่ rawWaypoints เส้นประสีฟ้ากับตัวเลขในแผงจะค้างเป็นรูปเดิม
   * แล้วระบบจะมองว่าขาเชื่อมหลุดไปแล้ว ปุ่มถอดออกหายไปทั้งที่ยังต่ออยู่
   */
  const applyLegEdit = (next, head, tail) => {
    plan.setRawWaypoints(next);
    plan.setStationLegs(
      resyncStationLegs(next, plan.stationLegs, head, tail, { obstacles: plan.obstacles })
    );
  };

  /**
   * หมุดของขาเชื่อมมีสองชั้นซ้อนกันตอนเส้นทางสั้น
   *
   * MissionPath วาดหมุดเขียวให้ทุกจุดเมื่อเส้นทางไม่เกิน 150 จุด ซึ่งทับกับ
   * หมุดฟ้าของตัวแก้ไขขาเชื่อมพอดี  ถ้าผู้ใช้ไปจับหมุดเขียวแทน ขาเชื่อมจะไม่ถูก
   * อัปเดตตาม แล้วหลุดออกจากกันเงียบ ๆ  จึงส่งทั้งสองทางมาจบที่ตัวเดียวกัน
   */
  const legEdit = {
    onLegDrag: (idx, latlng) => {
      if (!legRange) return;
      const wps = plan.rawWaypoints;
      const last = wps.length - 1;
      const next = [...wps];
      /**
       * ลากปลายทางข้างใดข้างหนึ่ง = ย้ายจุดจอด
       *
       * ที่จอดมีที่เดียว เส้นทางต้องเริ่มและจบที่เดิม ถ้าขยับแค่ข้างเดียว
       * รถจะไปจบงานคนละที่กับที่ออกตัว ซึ่งไม่ใช่สิ่งที่ผู้ใช้ตั้งใจแน่ ๆ
       */
      if (idx === 0 || idx === last) {
        next[0] = latlng;
        next[last] = latlng;
        plan.setStation(latlng);
      } else {
        next[idx] = latlng;
      }
      applyLegEdit(next, legRange.head, legRange.tail);
    },
    onLegDelete: (idx) => {
      if (!legRange) return;
      // จุดจอดลบไม่ได้ ต้องใช้ปุ่มถอดเส้นทางออกแทน
      if (idx === 0 || idx === plan.rawWaypoints.length - 1) return;
      const inHead = idx < legRange.head;
      const head = legRange.head - (inHead ? 1 : 0);
      const tail = legRange.tail - (inHead ? 0 : 1);
      // เหลือน้อยกว่านี้แล้วมันไม่ใช่ขาเชื่อมอีกต่อไป
      if (head < 1 || tail < 1) return;
      applyLegEdit(plan.rawWaypoints.filter((_, i) => i !== idx), head, tail);
    },
    onLegInsert: (idx, latlng) => {
      if (!legRange) return;
      const inHead = idx <= legRange.head;
      const next = [...plan.rawWaypoints];
      next.splice(idx, 0, latlng);
      applyLegEdit(next, legRange.head + (inHead ? 1 : 0), legRange.tail + (inHead ? 0 : 1));
    },
  };

  const legHandlersRef = useRef(legEdit);
  useEffect(() => { legHandlersRef.current = legEdit; });

  /**
   * ช่วงจุดที่แก้ได้ด้วยแผง "แก้ไขเส้นทางเอง"
   *
   * ตัดหัว-ท้ายที่เป็นขาเชื่อมจุดจอดออก เพราะขาเชื่อมมีตัวแก้ของตัวเองอยู่แล้ว
   * และการแทรก/ลบจุดตรงนั้นทำให้จำนวนจุดหัว-ท้ายเพี้ยนจนขาเชื่อมหลุด
   */
  const editRange = useMemo(() => {
    const last = Math.max(0, plan.rawWaypoints.length - 1);
    if (!legRange) return { from: 0, to: last };
    return { from: legRange.head, to: last - legRange.tail };
  }, [legRange, plan.rawWaypoints.length]);

  const pathEdit = usePathEdit(plan, {
    nav: boardNav,
    geo: trainGeo || null,
    // หน้าโหมดพ่วงเตือนทั้งมุมที่รถหยุดหมุน และมุมที่พ่วงพับจนชนตัวรถ
    checkJackknife: !!trainGeo,
    pivotAngleDeg: Number(board?.params?.WP_PIVOT_ANGLE) || 60,
    radius: trainGeo ? trainGeo.recommendedRadius : (plan.cornerRadiusM || 1.0),
    minRadius: trainGeo ? trainGeo.recommendedRadius * 0.6 : (plan.cornerMinRadiusM || 0.5),
    range: editRange,
  });

  /** ลาก/แทรก/ลบจุดจากแผนที่ — เก็บประวัติให้ก่อนทุกครั้ง */
  const pathEditOps = {
    onMove: (idx, latlng) => {
      const next = [...plan.rawWaypoints];
      next[idx] = latlng;
      pathEdit.commit(next);
    },
    onDelete: (idx) => {
      if (plan.rawWaypoints.length <= 3) return;
      pathEdit.commit(plan.rawWaypoints.filter((_, i) => i !== idx));
    },
    onInsert: (idx, latlng) => {
      const next = [...plan.rawWaypoints];
      next.splice(idx, 0, latlng);
      pathEdit.commit(next);
    },
    // คลิกหมุด = เลือกจุดนั้น ปุ่มในแผงจะทำงานกับจุดนี้
    onSelect: (idx) => pathEdit.pickPoint(idx),
  };
  const pathEditRef = useRef(pathEditOps);
  useEffect(() => { pathEditRef.current = pathEditOps; });

  // ---- หมุด waypoint ----
  const updateWaypoint = (idx, e) => {
    const real = removeOffset(e.target.getLatLng(), currentOffset);
    if (isLegPoint(idx)) { legEdit.onLegDrag(idx, [real.lat, real.lng]); return; }
    const next = [...plan.rawWaypoints];
    next[idx] = [real.lat, real.lng];
    plan.setRawWaypoints(next);
  };
  const deleteWaypoint = (idx) => {
    if (isLegPoint(idx)) { legEdit.onLegDelete(idx); return; }
    plan.setRawWaypoints(plan.rawWaypoints.filter((_, i) => i !== idx));
  };

  /**
   * ตำแหน่ง HOME ที่จะใช้เป็น seq 0
   * ลำดับความสำคัญ: HOME จริงจากบอร์ด -> ตำแหน่งรถปัจจุบัน -> จุดแรกของเส้นทาง
   * (Mission Planner ใช้ค่าในช่อง TXT_homelat ซึ่งมาจาก HOME ของบอร์ดเช่นกัน)
   */
  const resolveHome = () => {
    if (telemetry.home?.lat) return telemetry.home;
    if (telemetry.lat && telemetry.lng) return { lat: telemetry.lat, lng: telemetry.lng, alt: 0 };
    return null;
  };

  // ---- อัปโหลด / ดาวน์โหลดภารกิจ ----
  const handleUpload = async () => {
    if (!pixhawkConnected) return appAlert('กรุณาเชื่อมต่อบอร์ดก่อน', { tone: 'warning' });
    // ด่านตรวจเพิ่มของโหมดพ่วง (ถ้ามี)
    if (beforeUpload && (await beforeUpload()) === false) return;
    const points = plan.uploadPlan.points;
    if (points.length === 0) return appAlert('กรุณาสร้างเส้นทางก่อนอัปโหลด', { tone: 'warning' });

    // กล่องยืนยันของด่านความปลอดภัยด้านล่าง — ปุ่มยืนยันสีแดง โฟกัสเริ่มที่ "กลับไปแก้"
    const SAFETY = { danger: true, okLabel: 'อัปโหลดต่อ', cancelLabel: 'กลับไปแก้' };

    /**
     * ด่านแรก: ระยะเผื่อพอให้ "ตัวรถ" ผ่านไหม
     *
     * ด่านอื่นดูแต่เส้นทางของบอร์ด RTK ซึ่งเป็นจุดเดียว แต่ของที่ชนก้อนจริง
     * คือตัวรถซึ่งกว้าง 1 เมตร และตอนหยุดหมุนอยู่กับที่จะกวาดเป็นวงกลม
     * รอบบอร์ด  ด่านนี้จึงต้องมาก่อนด่านอื่นทั้งหมด
     */
    const veh = plan.uploadPlan.vehicle;
    if (veh && (veh.bodyHits > 0 || veh.pivotHits > 0)) {
      const lines = ['คำเตือนความปลอดภัย: ตัวรถจะชนสิ่งกีดขวาง', ''];
      if (veh.bodyHits > 0) {
        lines.push(`· ตัวรถทับสิ่งกีดขวาง ${veh.bodyHits} จุด ตั้งแต่วิ่งตรง ๆ`);
      }
      if (veh.pivotHits > 0) {
        lines.push(`· อีก ${veh.pivotHits} จุดที่รถหยุดหมุนอยู่กับที่ใกล้สิ่งกีดขวางเกินไป`);
        lines.push('  ตอนหมุน ตัวรถกวาดเป็นวงกลมรอบบอร์ด RTK จึงจะกวาดโดน');
      }
      lines.push('', `ระยะเผื่อรอบสิ่งกีดขวางตอนนี้ ${plan.obstacleClearance} ม.`);
      lines.push('เพิ่มค่านี้แล้วกดคำนวณเส้นทางใหม่ก่อนจะปลอดภัยกว่ามาก', '');
      lines.push('ยืนยันอัปโหลดต่อไปหรือไม่?');
      if (!(await appConfirm(lines.join('\n'), SAFETY))) return;
    }

    /**
     * ด่านสอง: บอร์ดจะข้ามจุดแล้ววิ่งชนก้อนไหม
     *
     * ต่างจากด่านล่างซึ่งดูเส้นทางที่เราวางไว้ ด่านนี้ดูเส้นทางที่บอร์ดวิ่งจริง
     * หลังข้ามจุดที่ชิดกันกว่า WP_RADIUS ซึ่งเป็นคนละเส้นกันได้
     */
    if (plan.uploadPlan.boardCrossings > plan.uploadPlan.crossings) {
      const ok = await appConfirm(
        'คำเตือนความปลอดภัย\n\n'
          + `บอร์ดตั้ง WP_RADIUS ไว้ ${plan.effectiveWpRadius} ม. ซึ่งกว้างกว่าระยะห่างของจุดที่วางไว้เพื่ออ้อมสิ่งกีดขวาง\n`
          + `บอร์ดจะข้ามจุดเหล่านั้นแล้ววิ่งตัดผ่านสิ่งกีดขวาง ${plan.uploadPlan.boardCrossings} ช่วง\n\n`
          + 'แนะนำให้ลด WP_RADIUS ในบอร์ด หรือเพิ่ม "ระยะเผื่อรอบสิ่งกีดขวาง" ก่อน\n\n'
          + 'ยืนยันอัปโหลดต่อไปหรือไม่?',
        SAFETY,
      );
      if (!ok) return;
    }

    // ด่านสุดท้าย: ถ้าเส้นทางยังตัดผ่านสิ่งกีดขวาง ต้องให้ผู้ใช้ยืนยันก่อนเสมอ
    if (plan.uploadPlan.crossings > 0) {
      const ok = await appConfirm(
        `คำเตือนความปลอดภัย\n\n` +
          `เส้นทางนี้ยังตัดผ่านสิ่งกีดขวาง ${plan.uploadPlan.crossings} ช่วง\n` +
          `(ช่วงแรกอยู่ที่จุดที่ ${plan.uploadPlan.crossingIndex + 1})\n\n` +
          `แนะนำให้ปรับรูปสิ่งกีดขวาง เพิ่ม "ระยะห่างเส้น" หรือเปลี่ยนองศาการกวาดก่อน\n\n` +
          `ยืนยันอัปโหลดต่อไปหรือไม่?`,
        SAFETY,
      );
      if (!ok) return;
    }

    const items = plan.buildItems(resolveHome());
    /**
     * เพดานต้องมาจากบอร์ดจริง ไม่ใช่ตัวเลขตายตัว
     *
     * ของเดิมตรึงไว้ 1312 ซึ่งสูงเกินจริงเท่าตัวถ้าไม่ได้เปิดการ์ด (แอปปล่อยผ่าน
     * แล้วไปเจอ "หน่วยความจำไม่พอ" ตอนอัปโหลดกลางสนาม) และต่ำเกินจริงถ้าเปิดแล้ว
     */
    if (items.length > capacity.maxItems) {
      const need = suggestSdMissionKb(items.length);
      return appAlert(
        `จำนวนรายการ ${items.length} เกินที่บอร์ดเก็บได้ `
          + `(${capacity.maxItems} รายการ จาก${capacitySource(capacity.sdMissionKb)})\n\n`
          + 'วิธีแก้ เลือกอย่างใดอย่างหนึ่ง\n'
          + `  1. ตั้ง BRD_SD_MISSION = ${need} ในบอร์ด แล้วรีบูต (ต้องมีการ์ด SD)\n`
          + '  2. เพิ่ม "ระยะห่างเส้น" หรือ "ระยะขาสั้นสุด" เพื่อลดจำนวนจุด',
        { title: 'ไม่สามารถอัปโหลดได้', tone: 'error' },
      );
    }

    // ส่ง wpRadius เฉพาะเมื่อผู้ใช้ติ๊กสั่งเขียนเท่านั้น
    // มิฉะนั้น backend จะไม่แตะพารามิเตอร์ที่จูนไว้ในบอร์ด
    let wpRadius = null;
    if (plan.writeWpRadius) {
      const override = Number(plan.wpRadiusOverride);
      wpRadius = plan.wpRadiusOverride !== '' && override > 0 ? override : plan.effectiveWpRadius;
    }

    setIsUploading(true);
    try {
      const data = await api.uploadMission(items, { wpRadius });
      if (data.status !== 'success') {
        appAlert(data.message, { title: 'อัปโหลดภารกิจไม่สำเร็จ', tone: 'error' });
        return;
      }
      // เก็บแผนที่ใช้งานอยู่ไว้ให้หน้าสถานะแสดง
      // uploadedWaypoints = จุดที่ส่งขึ้นบอร์ดจริง (ไม่นับ HOME / คำสั่งไม่มีพิกัด)
      // หน้าสถานะเทียบกับภารกิจที่อ่านจากบอร์ด ถ้าตรงกันจึงแสดงขอบเขตแปลงของแผนนี้
      await api
        .saveActiveWaypoint({
          name: 'active',
          savedPolygon: plan.savedPolygon,
          savedLine: plan.savedLine,
          lineBreaks: plan.lineBreaks,
          obstacles: plan.obstacles,
          generatedWaypoints: plan.rawWaypoints,
          uploadedWaypoints: items.slice(1).filter((it) => it.lat || it.lng).map((it) => [it.lat, it.lng]),
        })
        .catch((e) => console.error('Failed to save active waypoint', e));
    } catch (e) {
      appAlert(e.message, { title: 'ติดต่อเซิร์ฟเวอร์ไม่ได้', tone: 'error' });
    } finally {
      setIsUploading(false);
    }
  };

  const handleDownload = async () => {
    if (!pixhawkConnected) return appAlert('กรุณาเชื่อมต่อบอร์ดก่อน', { tone: 'warning' });
    setIsDownloading(true);
    try {
      const data = await api.downloadMission();
      if (data.status !== 'success') appAlert(data.message, { title: 'ดึงภารกิจจากรถไม่สำเร็จ', tone: 'error' });
    } catch (e) {
      appAlert(e.message, { title: 'ติดต่อเซิร์ฟเวอร์ไม่ได้', tone: 'error' });
    } finally {
      setIsDownloading(false);
    }
  };

  /** นำเส้นทางที่ดึงมาจากรถ มาเป็นเส้นทางที่แก้ไขได้ในหน้าวางแผน */
  const handleUseDownloaded = () => {
    if (downloadedWaypoints.length === 0) return;
    plan.setRawWaypoints(downloadedWaypoints);
    setDownloadedWaypoints([]);
    appAlert(`นำเข้าเส้นทางจากรถ ${downloadedWaypoints.length} จุด มาแก้ไขต่อได้แล้ว`, { tone: 'success' });
  };

  // ---- นำเข้า / ส่งออกไฟล์รูปแบบ Mission Planner ----
  const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '');

  const exportItems = () => {
    if (plan.uploadPlan.points.length === 0) {
      appAlert('ไม่มีจุด Waypoint ให้ Export', { tone: 'warning' });
      return null;
    }
    return plan.buildItems(resolveHome());
  };

  const handleExportWaypoints = () => {
    const items = exportItems();
    if (items) downloadTextFile(`mission_${stamp()}.waypoints`, writeWaypointsFile(items));
  };

  const handleExportMission = () => {
    const items = exportItems();
    if (items) downloadTextFile(`mission_${stamp()}.mission`, writeMissionFile(items));
  };

  const handleImportFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const items = parseMissionText(file.name, evt.target.result);
        const points = itemsToPoints(items);
        if (points.length === 0) {
          appAlert('ไม่พบคำสั่ง NAV_WAYPOINT ในไฟล์นี้', { tone: 'error' });
          return;
        }
        plan.setRawWaypoints(points);
        appAlert(`โหลดพิกัดสำเร็จ ${points.length} จุด`, { tone: 'success' });
      } catch (err) {
        appAlert(err.message, { title: 'อ่านไฟล์ไม่สำเร็จ', tone: 'error' });
      }
    };
    reader.readAsText(file);
    e.target.value = null;
  };

  // ---- แปลงงาน ----
  const planPayload = (name) => ({
    name,
    savedPolygon: plan.savedPolygon,
    savedLine: plan.savedLine,
    // รอยต่อของท่อนเส้นตรง — ไฟล์เก่าไม่มีคีย์นี้ ถือว่าทั้งเส้นเป็นท่อนเดียว
    lineBreaks: plan.lineBreaks,
    obstacles: plan.obstacles,
    generatedWaypoints: plan.rawWaypoints,
    // ไฟล์เก่าไม่มีคีย์นี้ ตัวโหลดจึงต้องรับ undefined ได้ (ดู loadPlan)
    station: plan.station,
  });

  const handleSaveServer = async (name) => {
    if (!name) return appAlert('กรุณาตั้งชื่อแปลง', { tone: 'warning' });
    const data = await api.saveMission(planPayload(name));
    if (data.status === 'success') {
      appAlert(`บันทึกแปลง "${name}" ลงเซิร์ฟเวอร์เรียบร้อย`, { tone: 'success' });
      fetchServerMissions();
    } else appAlert(data.message, { title: 'บันทึกไม่สำเร็จ', tone: 'error' });
  };

  const handleSaveLocal = (name) => {
    if (!name) return appAlert('กรุณาตั้งชื่อแปลง', { tone: 'warning' });
    downloadTextFile(`${name}.json`, JSON.stringify(planPayload(name), null, 2));
  };

  const handleLoadServer = async (name) => {
    const data = await api.getMission(name);
    if (data.status === 'success') {
      plan.loadPlan(data.data);
      setShowMissionManager(false);
      appAlert(`โหลดแปลง "${name}" เรียบร้อย`, { tone: 'success' });
    } else appAlert(data.message || 'ไม่ทราบสาเหตุ', { title: 'โหลดแปลงไม่สำเร็จ', tone: 'error' });
  };

  const handleDeleteServer = async (name) => {
    const ok = await appConfirm('ไฟล์แปลงบนเซิร์ฟเวอร์จะถูกลบถาวร', {
      title: `ลบแปลง "${name}"?`,
      okLabel: 'ลบ',
      danger: true,
    });
    if (!ok) return;
    const data = await api.deleteMission(name);
    if (data.status === 'success') fetchServerMissions();
  };

  const handleLoadLocal = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        plan.loadPlan(JSON.parse(evt.target.result));
        setShowMissionManager(false);
        appAlert('โหลดแปลงจากไฟล์เรียบร้อย', { tone: 'success' });
      } catch (err) {
        appAlert('ไฟล์นี้ไม่ใช่ไฟล์แปลงของระบบ (.json)', { title: 'รูปแบบไฟล์ไม่ถูกต้อง', tone: 'error' });
      }
    };
    reader.readAsText(file);
    e.target.value = null;
  };

  const toggleGuide = async (name) => {
    if (checkedGuides.includes(name)) {
      setCheckedGuides(checkedGuides.filter((m) => m !== name));
      return;
    }
    setCheckedGuides([...checkedGuides, name]);
    if (!guideData[name]) {
      const data = await api.getMission(name);
      if (data.status === 'success') setGuideData((prev) => ({ ...prev, [name]: data.data }));
    }
  };

  const draftPreview = useMemo(() => {
    if (!draw.isDrawing) return null;
    return draw.previewPoint ? [...draw.draftPoints, draw.previewPoint] : draw.draftPoints;
  }, [draw.isDrawing, draw.draftPoints, draw.previewPoint]);

  const selectShape = (shape) => (e) => {
    if (draw.toolMode !== 'edit') return;
    e.originalEvent?.stopPropagation();
    draw.setSelectedShape(shape);
  };

  // ---- แผงวางแผน (การแสดงผลอย่างเดียว) ----
  const panelTabs = trainGeo
    ? [
      { id: 'route', label: 'เส้นทาง' },
      { id: 'turns', label: 'ลดจุดหมุน' },
      { id: 'tow', label: 'พ่วงท้าย' },
      { id: 'send', label: 'ส่งไปรถ' },
    ]
    : [
      { id: 'route', label: 'เส้นทาง' },
      { id: 'tools', label: 'เครื่องมือ' },
      { id: 'send', label: 'ส่งไปรถ' },
    ];

  /** บรรทัดรองใต้หัวแผง — บอกว่าตอนนี้มีอะไรอยู่บนแผนที่แล้วบ้าง */
  const planSubtitle = plan.rawWaypoints.length > 0
    ? `เส้นทาง ${plan.rawWaypoints.length} จุด${plan.savedPolygon.length >= 3 ? ' · มีพื้นที่แล้ว' : ''}`
    : plan.savedPolygon.length >= 3
      ? 'มีพื้นที่แล้ว · กดคำนวณเส้นทาง'
      : 'ยังไม่มีแปลง · วาดพื้นที่หรือโหลดแปลง';

  /** แก้ไขเส้นทางเอง — หน้าปกติอยู่แท็บเครื่องมือ หน้าโหมดพ่วงอยู่แท็บลดจุดหมุน */
  const pathEditPanel = (
    <PathEditSection
      edit={pathEdit}
      pivotAngleDeg={Number(board?.params?.WP_PIVOT_ANGLE) || 60}
      jackknifeDeg={trainGeo ? trainGeo.jackknifeDeg : null}
    />
  );

  /**
   * กลุ่มเครื่องมือเสริม: จุดจอด · แปลงอ้างอิง · จำลองการทำงาน
   *
   * แผงจุดจอดมีทั้งสองหน้า — ปัญหา "เส้นทางเริ่มที่หัวแถว แต่รถอยู่ที่อื่น"
   * เป็นของรถทุกคัน ไม่ใช่แค่รถพ่วง  และหน้าโหมดพ่วงยิ่งต้องใช้ เพราะระยะเผื่อกว้าง
   * กว่า ทางเข้า-ออกที่ลากเองมั่ว ๆ จึงมีโอกาสชนมากกว่า
   */
  const extraGroup = (
    <div className="ios-group plan-gap">
      <StationSection
        plan={plan}
        telemetry={telemetry}
        board={board}
        turnRadiusM={stationTurnRadius}
        editing={editLegs}
        setEditing={setEditLegs}
        canEdit={!!legRange}
        onPickOnMap={() => {
          draw.setToolMode('station');
          draw.setSelectedShape(null);
          draw.setIsMapLocked(false);
        }}
      />

      {serverMissions.length > 0 && (
        <CollapsibleSection
          id="guides"
          title="แปลงอ้างอิง"
          summary={`แสดงแปลงอื่นบนแผนที่ · ${checkedGuides.length} จาก ${serverMissions.length}`}
        >
          <div className="guide-list">
            {serverMissions.map((name) => (
              <label key={`guide-plot-${name}`} className="guide-row">
                <input
                  type="checkbox"
                  className="ios-check"
                  checked={checkedGuides.includes(name)}
                  onChange={() => toggleGuide(name)}
                />
                <span>{name}</span>
              </label>
            ))}
          </div>
        </CollapsibleSection>
      )}

      {plan.rawWaypoints.length > 0 && (
        <SimulationSection sim={sim} waypointCount={plan.rawWaypoints.length} />
      )}
    </div>
  );

  return (
    <div ref={pageRef} className={`donaus-content planner-page${trainGeo ? ' is-trailer' : ''}${showPanel ? '' : ' is-panel-hidden'}`}>
      {/* มุมซ้ายบน: ค้นพิกัด (วาร์ปไปยังพิกัด) + แถบเครื่องมือแผนที่ */}
      <div className="planner-topleft">
        <div className="coord-search glass" role="search" aria-label="ไปยังพิกัด">
          <Search size={18} className="coord-search-icon" aria-hidden="true" />
          <label className="coord-search-label" htmlFor="warp-lat">Lat</label>
          <input
            id="warp-lat"
            type="number" placeholder="18.79" value={warpLat} onChange={(e) => setWarpLat(e.target.value)}
            aria-label="ละติจูด"
          />
          <label className="coord-search-label" htmlFor="warp-lng">Lng</label>
          <input
            id="warp-lng"
            type="number" placeholder="98.98" value={warpLng} onChange={(e) => setWarpLng(e.target.value)}
            aria-label="ลองจิจูด"
          />
          <button
            type="button"
            className="coord-search-go"
            onClick={() => {
              const lat = parseFloat(warpLat);
              const lng = parseFloat(warpLng);
              if (!isNaN(lat) && !isNaN(lng)) setWarpTarget({ lat, lng });
            }}
            title="Warp"
            aria-label="ไปที่พิกัด"
          >
            <ArrowRight size={18} className="sw-2" />
          </button>
        </div>

      {/* แถบเครื่องมือแผนที่ — ใต้ช่องค้นพิกัด */}
      <MapToolbar
        toolMode={draw.toolMode}
        setToolMode={draw.setToolMode}
        polygonType={draw.polygonType}
        setPolygonType={draw.setPolygonType}
        obstacleType={draw.obstacleType}
        setObstacleType={draw.setObstacleType}
        setIsMapLocked={draw.setIsMapLocked}
        selectedShape={draw.selectedShape}
        setSelectedShape={draw.setSelectedShape}
        onDeleteShape={draw.deleteSelectedShape}
        onDeleteWholeLine={draw.deleteWholeLine}
        lineMode={draw.lineMode}
        setLineMode={draw.setLineMode}
        lineParts={draw.lineParts.length}
        hasLine={plan.savedLine.length > 0}
        onResetOffset={() => setMapOffset({ dLat: 0, dLng: 0 })}
        station={plan.station}
        onUseRoverAsStation={() => {
          if (telemetry.lat && telemetry.lng) plan.setStation([telemetry.lat, telemetry.lng]);
        }}
        onClearStation={() => plan.setStation(null)}
        /*
          กล่อง "กำลังวาด" อยู่ข้างกล่องรูปแบบการวาด
          --------------------------------------
          เคยให้เกาะกับจุดที่เพิ่งคลิกบนแผนที่ ซึ่งกดง่ายจริงแต่ไปบังพื้นที่ที่
          กำลังลากเส้นอยู่พอดี  มุมบนซ้ายเป็นที่ที่สายตาคุ้นอยู่แล้วตอนใช้
          เครื่องมือวาด และไม่มีวันทับแนวที่วาด
        */
        extra={draw.isDrawing ? (
          <DrawHud
            points={draw.draftPoints}
            preview={draw.previewPoint}
            turnLimitDeg={turnLimitDeg}
            hint={draw.toolMode === 'obstacle'
              && (draw.obstacleType === 'circle' || draw.obstacleType === 'rectangle')
              ? 'คลิกจุดที่สองเพื่อปิดรูป'
              : draw.continuingLine
                ? 'คลิกต่อจากปลายเส้นเดิม · จุดเดียวก็ยืนยันได้'
                : 'คลิกบนแผนที่ไปเรื่อย ๆ เพื่อเก็บจุด'}
            canFinish={
              // ต่อเส้นเดิม: จุดเดียวก็เป็นช่วงใหม่แล้ว (นับจากปลายเส้นเดิม)
              (draw.toolMode === 'line'
                && draw.draftPoints.length >= (draw.continuingLine ? 1 : 2))
              || (draw.toolMode === 'polygon' && draw.polygonType === 'polygon'
                && draw.draftPoints.length >= 3)
              || (draw.toolMode === 'obstacle' && draw.obstacleType === 'polygon'
                && draw.draftPoints.length >= 3)
            }
            onFinish={draw.finishDrawing}
            onCancel={draw.cancelDraft}
          />
        ) : null}
      />
      </div>

      {/* พิกัดใต้เมาส์ — ตัวจับเมาส์เขียนลง DOM ตรง ๆ ไม่ผ่าน state (ดู MapMouseTracker) */}
      <div className="cursor-chip glass" aria-hidden="true">
        <MapPin size={12} />
        <span ref={cursorRef} className="mono">---, ---</span>
      </div>

      <div className="planner-map">
        {/*
          ซูมละเอียด
          --------
          zoomSnap = ระดับที่เล็กที่สุดที่แผนที่หยุดได้ (ค่าเริ่มต้นของ Leaflet คือ 1
          ซึ่ง 1 ระดับ = กำลังขยายเพิ่มเท่าตัว เลื่อนลูกกลิ้งทีเดียวภาพจึงกระโดด)
          wheelPxPerZoomLevel สูงขึ้น = ต้องหมุนลูกกลิ้งมากขึ้นต่อหนึ่งระดับ
          ทั้งสองค่านี้ทำให้หมุนลูกกลิ้งแล้วซูมค่อย ๆ ขยับทีละนิด
        */}
        <MapContainer
          key="planner-map"
          center={DEFAULT_CENTER}
          zoom={18}
          style={{ width: '100%', height: '100%' }}
          zoomControl={false}
          zoomSnap={ZOOM_SNAP}
          zoomDelta={0.25}
          wheelPxPerZoomLevel={140}
          maxZoom={ZOOM_MAX}
        >
          <SatelliteTiles />
          <MapInvalidator />
          <MapEvents
            toolMode={draw.toolMode}
            isMapLocked={draw.isMapLocked}
            onMapMove={draw.handleMapMove}
            onMapClick={draw.handleMapClick}
            currentOffset={currentOffset}
          />
          <MapMouseTracker targetRef={cursorRef} />
          <MapWarper target={warpTarget} setTarget={setWarpTarget} />
          {/* กดข้ามไปจุดที่เกินเกณฑ์ทีละจุด — ซูมใกล้กว่าปกติเพื่อให้เห็นหัวมุมชัด */}
          <MapWarper target={pathEdit.flyTarget} setTarget={pathEdit.setFlyTarget} zoom={20} />
          {draw.toolMode === 'warp' && (
            <WarpMarker
              initialPos={[telemetry.lat || DEFAULT_CENTER[0], telemetry.lng || DEFAULT_CENTER[1]]}
              currentOffset={currentOffset}
              onOffsetChange={setMapOffset}
            />
          )}
          <MapZoomControl />
          <CenterMapButton
            lat={applyOffset([telemetry.lat, telemetry.lng], currentOffset)[0]}
            lng={applyOffset([telemetry.lat, telemetry.lng], currentOffset)[1]}
          />

          <RoverMarker telemetry={telemetry} currentOffset={currentOffset} />

          {/* แปลงอ้างอิง */}
          {checkedGuides.map((name) => {
            const d = guideData[name];
            if (!d) return null;
            return (
              <React.Fragment key={`guide-${name}`}>
                {d.savedPolygon?.length > 2 && (
                  <Polygon positions={applyOffset(d.savedPolygon, currentOffset)} color="rgba(255,255,255,0.4)" fillColor="rgba(255,255,255,0.1)" weight={2} dashArray="5, 5" interactive={false} />
                )}
                {d.savedLine?.length > 1 && (
                  <Polyline positions={applyOffset(d.savedLine, currentOffset)} color="rgba(255,255,255,0.4)" weight={2} dashArray="5, 5" interactive={false} />
                )}
                {d.obstacles?.map((obs, i) => (
                  <Polygon key={`guide-obs-${name}-${i}`} positions={applyOffset(obs, currentOffset)} color="rgba(255,51,51,0.3)" fillColor="rgba(255,0,0,0.1)" weight={1} dashArray="5, 5" interactive={false} />
                ))}
                {d.generatedWaypoints?.length > 0 && (
                  <Polyline positions={applyOffset(d.generatedWaypoints, currentOffset)} color="rgba(0,214,95,0.3)" weight={2} dashArray="4, 6" interactive={false} />
                )}
              </React.Fragment>
            );
          })}

          {/*
            เส้นตรงที่บันทึกไว้ — วาดทีละ "ท่อน" เพื่อให้คลิกเลือกลบทีละท่อนได้
            ท่อนถัดไปวาดคร่อมจุดสุดท้ายของท่อนก่อนหน้า เส้นจึงต่อเนื่องสนิท
            ไม่ขาดเป็นช่วง ๆ ตรงรอยต่อ
          */}
          {draw.lineParts.map((part) => {
            const picked = draw.selectedShape?.type === 'line' && draw.selectedShape?.index === part.index;
            return (
              <Polyline
                key={`line-part-${part.index}`}
                ref={picked ? draw.selectedShapeRef : null}
                positions={applyOffset(partPolyline(plan.savedLine, part), currentOffset)}
                color={picked ? '#fff' : 'var(--map-yellow)'}
                weight={picked ? 6 : 4}
                eventHandlers={{ click: selectShape({ type: 'line', index: part.index }) }}
              />
            );
          })}

          {/*
            เส้นประจากปลายเส้นเดิมถึงจุดที่กำลังวาด
            ------------------------------------
            บอกให้เห็นตั้งแต่ก่อนกดยืนยันว่า "ท่อนใหม่จะต่อจากตรงนี้"
            ไม่งั้นผู้ใช้ไม่รู้ว่ากำลังต่อเส้นเดิมอยู่หรือกำลังวาดเส้นใหม่
          */}
          {draw.continuingLine && plan.savedLine.length > 0
            && (draw.draftPoints.length > 0 || draw.previewPoint) && (
            <Polyline
              positions={applyOffset(
                [plan.savedLine[plan.savedLine.length - 1],
                  draw.draftPoints[0] || draw.previewPoint],
                currentOffset
              )}
              color="var(--map-yellow)"
              weight={2}
              dashArray="6 6"
              opacity={0.8}
              interactive={false}
            />
          )}
          {plan.savedPolygon.length > 0 && (
            <Polygon
              ref={draw.selectedShape?.type === 'polygon' ? draw.selectedShapeRef : null}
              positions={applyOffset(plan.savedPolygon, currentOffset)}
              color="var(--map-green)"
              fillOpacity={draw.selectedShape?.type === 'polygon' ? 0.3 : 0.1}
              weight={3}
              eventHandlers={{ click: selectShape({ type: 'polygon', index: -1 }) }}
            />
          )}
          {plan.obstacles.map((obs, i) => (
            <Polygon
              key={`obs-${i}`}
              ref={draw.selectedShape?.type === 'obstacle' && draw.selectedShape?.index === i ? draw.selectedShapeRef : null}
              positions={applyOffset(obs, currentOffset)}
              color="#ff3333"
              fillColor="#ff0000"
              fillOpacity={draw.selectedShape?.type === 'obstacle' && draw.selectedShape?.index === i ? 0.8 : 0.6}
              weight={2}
              eventHandlers={{ click: selectShape({ type: 'obstacle', index: i }) }}
            />
          ))}

          {/* ภารกิจที่ดึงมาจากรถ */}
          {downloadedWaypoints.length > 0 && (
            <Polyline positions={applyOffset(downloadedWaypoints, currentOffset)} color="var(--map-red)" weight={3} dashArray="5, 10" />
          )}

          {draw.toolMode === 'edit' && (
            <ShapeEditor
              selectedShape={draw.selectedShape}
              savedPolygon={plan.savedPolygon}
              savedLine={plan.savedLine}
              obstacles={plan.obstacles}
              handlersRef={draw.handlersRef}
              currentOffset={currentOffset}
            />
          )}

          {/* ระหว่างวาด */}
          {draw.isDrawing && (
            <>
              {draw.draftPoints.map((pt, idx) => (
                <Marker key={`draft-pt-${idx}`} position={applyOffset(pt, currentOffset)} icon={dotIcon('white', 12, '#000')} />
              ))}
              <DrawGuides
                points={draw.draftPoints}
                preview={draw.previewPoint}
                currentOffset={currentOffset}
                turnLimitDeg={turnLimitDeg}
              />
              {draw.toolMode === 'line' && draftPreview?.length > 0 && (
                <Polyline positions={applyOffset(draftPreview, currentOffset)} color="white" dashArray="5, 10" weight={3} />
              )}
              {((draw.toolMode === 'polygon' && draw.polygonType === 'polygon') ||
                (draw.toolMode === 'obstacle' && draw.obstacleType === 'polygon')) &&
                draftPreview?.length > 0 && (
                  <Polygon
                    positions={applyOffset(draftPreview, currentOffset)}
                    color={draw.toolMode === 'obstacle' ? '#ff3333' : 'white'}
                    dashArray="5, 10"
                    fillOpacity={0.2}
                    weight={2}
                  />
                )}
              {draw.previewShapeCoords && (
                <Polygon
                  positions={applyOffset(draw.previewShapeCoords, currentOffset)}
                  color={draw.toolMode === 'obstacle' ? '#ff3333' : 'white'}
                  dashArray="5, 10"
                  fillColor={draw.toolMode === 'obstacle' ? '#ff0000' : 'white'}
                  fillOpacity={0.4}
                  weight={2}
                />
              )}

            </>
          )}

          {/* เส้นทางที่คำนวณได้ */}
          <MissionPath
            waypoints={missionOnly}
            indexOffset={legRange ? legRange.head : 0}
            currentOffset={currentOffset}
            // ระหว่างเปิดโหมดแก้ไข ให้ PathEditor เป็นเจ้าของหมุดคนเดียว
            // ไม่งั้นเส้นทางสั้น ๆ จะมีหมุดสองชั้นซ้อนกันแล้วจับผิดตัว
            draggable={!pathEdit.enabled}
            onDrag={updateWaypoint}
            onDelete={deleteWaypoint}
          />

          {/* หมุดแก้ไขเส้นทางเอง — วาดเฉพาะจุดที่อยู่ในจอ */}
          <PathEditor
            waypoints={plan.rawWaypoints}
            currentOffset={currentOffset}
            enabled={pathEdit.enabled}
            range={editRange}
            problems={pathEdit.problems}
            selectedIndex={pathEdit.current ? pathEdit.current.index : null}
            pickedIndex={pathEdit.picked}
            preview={pathEdit.preview}
            handlersRef={pathEditRef}
          />

          {/*
            เส้นทางไป-กลับจุดจอด
            ------------------
            วาดทับเส้นทางหลักด้วยสีฟ้าเส้นประ เพื่อให้แยกออกด้วยตาว่าช่วงไหน
            คือ "งานจริง" และช่วงไหนคือ "วิ่งเข้า-ออกแปลง"  ตอนต่อเข้ากับ
            เส้นทางแล้วมันจะถูกวาดเป็นสีเขียวอยู่ข้างใต้ด้วย ซึ่งตั้งใจให้ซ้อนกัน
          */}
          {legRange && (
            <StationLegEditor
              waypoints={plan.rawWaypoints}
              head={legRange.head}
              tail={legRange.tail}
              editable={editLegs}
              currentOffset={currentOffset}
              handlersRef={legHandlersRef}
            />
          )}

          {/* จุดจอดที่ผู้ใช้ตั้งไว้เอง (ถ้าไม่ได้ตั้ง ระบบใช้ตำแหน่งรถซึ่งมีหมุดอยู่แล้ว) */}
          {plan.station && (
            <Marker
              position={applyOffset(plan.station, currentOffset)}
              icon={stationIcon()}
              zIndexOffset={900}
              interactive={false}
            />
          )}

          {/*
            หมุดที่จะส่งให้รถจริง (เมื่อเปิดโหมด Mission Planner)
            ---------------------------------------------------
            เดิมวาดหมุดทุกจุดโดยไม่จำกัดจำนวน ภารกิจ 1407 จุดจึงได้หมุด 1407 ตัว
            ซึ่งเป็น DOM element ของ Leaflet ตัวละหนึ่งอัน  พอหน้า re-render
            (ทุก telemetry และทุกครั้งที่เมาส์ขยับ) Leaflet จะสร้าง DOM ใหม่ทั้งหมด
            เป็นสาเหตุใหญ่ที่สุดที่ทำให้แปลงใหญ่ลากแผนที่ไม่ไหว

            ตอนนี้จุดเยอะ ๆ จะวาดเป็นเส้นบางแทน แล้วโรยหมุดแค่บางส่วนพอให้เห็นว่า
            จุดถูกลดไปเยอะแค่ไหน — สื่อความหมายเท่าเดิมแต่ DOM น้อยลงสิบเท่า
          */}
          <UploadPoints
            points={plan.uploadPlan.points}
            rawCount={plan.rawWaypoints.length}
            enabled={plan.mpCompat}
            currentOffset={currentOffset}
          />

          {/* รถจำลอง */}
          {sim.simPosition && (
            <>
              <Marker position={applyOffset(sim.simPosition, currentOffset)} icon={getSimRoverIcon(sim.simHeading)} zIndexOffset={9999} />
              <Polyline
                positions={[
                  sim.simPosition,
                  (() => {
                    const dest = turf.destination(turf.point([sim.simPosition[1], sim.simPosition[0]]), 5, sim.simHeading || 0, {
                      units: 'kilometers',
                    });
                    return [dest.geometry.coordinates[1], dest.geometry.coordinates[0]];
                  })(),
                ]}
                color="red"
                dashArray="5, 10"
                weight={2}
              />
            </>
          )}

          {extraLayers}
        </MapContainer>
      </div>

      {/* ปุ่มเปิดแผงเมื่อปิดอยู่ */}
      {!showPanel && (
        <button
          type="button"
          className="map-fab glass planner-show"
          onClick={() => setShowPanel(true)}
          aria-label="แสดงแผงวางแผน"
          title="แสดงแผง"
        >
          <PanelRightOpen size={22} />
        </button>
      )}

      {/* แผงวางแผน — แท็บ เส้นทาง / เครื่องมือ (หรือ ลดจุดหมุน · พ่วงท้าย) / ส่งไปรถ */}
      {showPanel && (
        <aside ref={sheetRef} className="planner-panel glass" aria-label="แผงวางแผน">
          <button
            type="button"
            className="planner-grabber"
            aria-label="ปรับความสูงแผง (ลากขึ้นลงหรือแตะ)"
            title="ลากขึ้นลงเพื่อปรับความสูงแผง"
            onClick={onGrabberClick}
            {...sheetDragProps}
          >
            <span aria-hidden="true" />
          </button>
          <div className="planner-head" {...sheetDragProps}>
            <div className="planner-titles">
              <h1 className="planner-title">{trainGeo ? 'วางแผนแบบมีพ่วง' : 'วางแผนภารกิจ'}</h1>
              <p className="planner-sub">{planSubtitle}</p>
            </div>
            <button
              type="button"
              className="pill planner-fields"
              onClick={() => {
                fetchServerMissions();
                setShowMissionManager(true);
              }}
              title="จัดการแปลง (Missions)"
            >
              <Folder size={16} /> แปลง
            </button>
            <button
              type="button"
              className="icon-btn is-close planner-hide"
              onClick={() => setShowPanel(false)}
              aria-label="ซ่อนแผง"
              title="ซ่อนแผง"
            >
              <X size={14} className="sw-26" />
            </button>
          </div>

          <div className="seg planner-tabs" role="tablist" aria-label="ขั้นตอน">
            {panelTabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                id={`plan-tab-${t.id}`}
                aria-selected={panelTab === t.id}
                aria-controls={`plan-pane-${t.id}`}
                className={panelTab === t.id ? 'is-on' : ''}
                onClick={() => setPanelTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* ทุกแท็บวาดค้างไว้ ซ่อนเฉพาะที่ไม่ได้เลือก ค่าที่กรอกค้างไว้จึงไม่หาย */}
          <div className="planner-body" ref={planBodyRef}>
            {/* ---- แท็บ เส้นทาง ---- */}
            <div id="plan-pane-route" role="tabpanel" aria-labelledby="plan-tab-route" hidden={panelTab !== 'route'}>
              {!draw.isDrawing && plan.rawWaypoints.length > 0 && (
                <MissionInfoSection
                  waypointCount={plan.rawWaypoints.length}
                  missionStats={plan.missionStats}
                  hasPolygon={plan.savedPolygon.length >= 3}
                  hasDownloaded={downloadedWaypoints.length > 0}
                  onClearDownloaded={() => setDownloadedWaypoints([])}
                  points={plan.uploadPlan.points}
                  board={board}
                  warnings={plan.generateWarnings}
                />
              )}

              <PathSettingsSection
                showSweepOptions={draw.toolMode === 'polygon' || draw.toolMode === 'obstacle' || plan.savedPolygon.length > 0}
                sweepDirection={plan.sweepDirection}
                setSweepDirection={plan.setSweepDirection}
                sweepStartH={plan.sweepStartH}
                setSweepStartH={plan.setSweepStartH}
                sweepStartV={plan.sweepStartV}
                setSweepStartV={plan.setSweepStartV}
                sweepSpacing={plan.sweepSpacing}
                setSweepSpacing={plan.setSweepSpacing}
                obstacleClearance={plan.obstacleClearance}
                setObstacleClearance={plan.setObstacleClearance}
                trainHalfWidthM={trainHalfWidthM}
                smoothPivots={plan.smoothPivots}
                setSmoothPivots={plan.setSmoothPivots}
                cornerRadius={plan.cornerRadius}
                cornerMinRadius={plan.cornerMinRadius}
                setCornerMinRadius={plan.setCornerMinRadius}
                setCornerRadius={plan.setCornerRadius}
                cornerTurns={plan.cornerTurns}
                showCornerFields={showCornerFields}
                pivotStops={plan.uploadPlan.pivotStops}
                sweepAngle={plan.sweepAngle}
                setSweepAngle={plan.setSweepAngle}
                onGenerate={plan.generate}
                onClear={() => {
                  plan.clearAll();
                  draw.setSelectedShape(null);
                }}
                onOpenMissionManager={() => {
                  fetchServerMissions();
                  setShowMissionManager(true);
                }}
                actionsTarget={footRoute}
              />

              {/* โหมดพ่วง: เครื่องมือเสริมอยู่ในแท็บเส้นทาง (หน้าปกติอยู่ในแท็บเครื่องมือ) */}
              {!draw.isDrawing && trainGeo && (
                <>
                  <span className="ios-caption">เครื่องมือเพิ่มเติม</span>
                  {extraToolPanels && <div className="ios-group">{extraToolPanels}</div>}
                  {extraGroup}
                </>
              )}
            </div>

            {/* ---- แท็บ เครื่องมือ (หน้าวางแผนปกติ) ---- */}
            {!trainGeo && (
              <div id="plan-pane-tools" role="tabpanel" aria-labelledby="plan-tab-tools" hidden={panelTab !== 'tools'}>
                {!draw.isDrawing && (
                  <>
                    {/*
                      แก้ไขเส้นทางเอง — มีทั้งสองหน้า
                      ---------------------------
                      ปุ่มคำนวณกับแผงลดจุดหยุดหมุนจัดการได้เกือบหมด แต่หน้างานมีเงื่อนไข
                      ที่ระบบไม่รู้ (ดินอ่อนตรงนั้น · มีคนยืน · ต้นไม้ที่ยังไม่ได้วาด)
                      จึงต้องขยับเองได้ โดยยังเห็นว่ามุมไหนเกินเกณฑ์อยู่
                    */}
                    {plan.rawWaypoints.length >= 3 ? (
                      <div className="ios-group">{pathEditPanel}</div>
                    ) : (
                      <div className="ios-group">
                        <div className="ios-row is-xtall">
                          <div className="ios-row-main">
                            <span className="ios-row-title">แก้ไขเส้นทางเอง</span>
                            <span className="ios-row-sub" style={{ display: 'block' }}>
                              ต้องคำนวณเส้นทางก่อน แล้วเครื่องมือนี้จะใช้ได้
                            </span>
                          </div>
                          <input type="checkbox" role="switch" className="ios-switch" checked={false} disabled readOnly aria-label="แก้ไขเส้นทางเอง" />
                        </div>
                      </div>
                    )}

                    {/*
                      แผงนี้มีเฉพาะหน้าวางแผนภารกิจปกติ
                      ------------------------------
                      ขบวนพ่วงเลี้ยวด้วยรัศมี 3.13 ม. ซึ่งใหญ่กว่าเส้นตัวอักษรมาก
                      เขียนตัวหนังสือด้วยขบวนพ่วงจึงได้ของที่อ่านไม่ออก
                    */}
                    {plan.savedPolygon.length >= 3 && (
                      <div className="ios-group plan-gap">
                        <TextRouteSection plan={plan} board={board} />
                      </div>
                    )}

                    {extraGroup}
                  </>
                )}
              </div>
            )}

            {/* ---- แท็บ ลดจุดหมุน (โหมดพ่วง) ---- */}
            {/*
              ขบวนพ่วงเลี้ยวด้วยรัศมี 3.13 ม. ซึ่งกว้างกว่าหัวแถวที่มีให้
              การปัดมุมจึงไม่พอ ต้องวางเส้นทางใหม่โดยกันที่ไว้ตีวงตั้งแต่แรก
              แท็บนี้จึงมีไว้ให้เลือกรูปแบบที่เหมาะกับขบวน
            */}
            {trainGeo && (
              <div id="plan-pane-turns" role="tabpanel" aria-labelledby="plan-tab-turns" hidden={panelTab !== 'turns'}>
                {!draw.isDrawing && (
                  <>
                    <RoutePatternSection routes={routes} actionsTarget={footTurns} />
                    {plan.rawWaypoints.length >= 3 && (
                      <div className="ios-group plan-gap">{pathEditPanel}</div>
                    )}
                  </>
                )}
              </div>
            )}

            {/* ---- แท็บ พ่วงท้าย (โหมดพ่วง) ---- */}
            {trainGeo && (
              <div id="plan-pane-tow" role="tabpanel" aria-labelledby="plan-tab-tow" hidden={panelTab !== 'tow'}>
                {!draw.isDrawing && extraPanels}
              </div>
            )}

            {/* ---- แท็บ ส่งไปรถ ---- */}
            {/* แผงนี้ต้องแสดงเสมอ ไม่งั้นปุ่ม "ดึงภารกิจจากรถ" จะกดไม่ได้
                ตอนที่ยังไม่มีเส้นทางในเครื่อง ซึ่งเป็นตอนที่ต้องใช้ปุ่มนี้มากที่สุด */}
            <div id="plan-pane-send" role="tabpanel" aria-labelledby="plan-tab-send" hidden={panelTab !== 'send'}>
              {!draw.isDrawing && (
                <MissionPlannerSection
                  plan={plan}
                  rawCount={plan.rawWaypoints.length}
                  capacity={capacity}
                  onUpload={handleUpload}
                  onDownload={handleDownload}
                  onUseDownloaded={handleUseDownloaded}
                  onExportWaypoints={handleExportWaypoints}
                  onExportMission={handleExportMission}
                  onImportFile={handleImportFile}
                  isUploading={isUploading}
                  isDownloading={isDownloading}
                  pixhawkConnected={pixhawkConnected}
                  downloadedCount={downloadedWaypoints.length}
                  onOpenConnection={onOpenConnection}
                  actionsTarget={footSend}
                />
              )}
            </div>

            {draw.isDrawing && panelTab !== 'route' && (
              <p className="ios-note">
                กำลังวาดบนแผนที่ — กดยืนยันหรือยกเลิกที่กล่องข้างแถบเครื่องมือก่อน
              </p>
            )}
          </div>

          {/* ท้ายแผง — ปุ่มหลักของแต่ละแท็บติดอยู่ล่างแผงตลอด */}
          <div className="planner-footer" ref={setFootRoute} hidden={panelTab !== 'route'} />
          {trainGeo && <div className="planner-footer" ref={setFootTurns} hidden={panelTab !== 'turns'} />}
          <div className="planner-footer" ref={setFootSend} hidden={panelTab !== 'send' || draw.isDrawing} />
        </aside>
      )}

      <MissionManagerModal
        open={showMissionManager}
        onClose={() => setShowMissionManager(false)}
        serverMissions={serverMissions}
        onLoadServer={handleLoadServer}
        onDeleteServer={handleDeleteServer}
        onSaveServer={handleSaveServer}
        onSaveLocal={handleSaveLocal}
        onLoadLocal={handleLoadLocal}
      />
    {/*
      หน้ารอระหว่างคำนวณ — ใช้ร่วมกันทั้งหน้าวางแผนปกติและหน้าโหมดพ่วง
      (เดิมอยู่ใน App.jsx และผูกกับแผนงานของหน้าวางแผนปกติอย่างเดียว
       หน้าโหมดพ่วงจึงไม่มีหน้ารอเลย กดคำนวณแล้วเหมือนเว็บค้าง)
    */}
    <LoadingOverlay
      show={plan.isGenerating || routes.busy}
      title={routes.busy
        ? `กำลังลองทุกรูปแบบ… ${routes.progress ? `${routes.progress.done}/${routes.progress.total}` : ''}`
        : 'กำลังประมวลผลเส้นทาง...'}
      detail={routes.busy
        ? `สร้างทีละแบบแล้วจำลองขบวนวิ่งเพื่อเทียบผล — ${
          routes.progress && routes.progress.done < routes.progress.total
            ? `กำลังทำแบบที่ ${routes.progress.done + 1}`
            : 'ใกล้เสร็จแล้ว'}`
        : 'ระบบกำลังคำนวณระยะทางและการหลบหลีกสิ่งกีดขวาง โปรดรอสักครู่'}
    />

    </div>
  );
}

export default PlannerPage;
