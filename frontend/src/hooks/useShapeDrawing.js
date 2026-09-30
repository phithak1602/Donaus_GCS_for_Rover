// ==========================================
// ตรรกะการวาด / เลือก / ลาก รูปทรงบนแผนที่
// ==========================================
import { useCallback, useEffect, useRef, useState } from 'react';
import * as turf from '@turf/turf';

import { appendPart, partsOf, removePart } from '../lib/lineParts';

export function useShapeDrawing(plan) {
  const {
    savedLine, setSavedLine, savedPolygon, setSavedPolygon, obstacles, setObstacles, setStation,
    lineBreaks = [], setLineBreaks,
  } = plan;

  const [toolMode, setToolMode] = useState('pan');
  const [polygonType, setPolygonType] = useState('polygon');
  const [obstacleType, setObstacleType] = useState('polygon');
  /**
   * เครื่องมือเส้นตรงทำงานสองแบบ
   *   'continue' = วาดต่อจากปลายเส้นเดิม (ค่าเริ่มต้น — เป็นสิ่งที่ต้องการบ่อยที่สุด)
   *   'new'      = เริ่มเส้นใหม่ ทิ้งของเดิม
   */
  const [lineMode, setLineMode] = useState('continue');
  const [isMapLocked, setIsMapLocked] = useState(false);

  const [isDrawing, setIsDrawing] = useState(false);
  const [draftPoints, setDraftPoints] = useState([]);
  const [previewPoint, setPreviewPoint] = useState(null);

  const [selectedShape, setSelectedShape] = useState(null);
  const selectedShapeRef = useRef(null);
  const handlersRef = useRef({});

  // ---- การวาด ----
  const handleMapMove = useCallback(
    (latlng) => {
      if (draftPoints.length > 0) setPreviewPoint([latlng.lat, latlng.lng]);
    },
    [draftPoints.length]
  );

  const buildTwoClickShape = (p1, p2, type) => {
    if (type === 'rectangle') {
      return [
        [p1[0], p1[1]],
        [p1[0], p2[1]],
        [p2[0], p2[1]],
        [p2[0], p1[1]],
      ];
    }
    const center = turf.point([p1[1], p1[0]]);
    const radius = turf.distance(center, turf.point([p2[1], p2[0]]), { units: 'meters' });
    return turf.circle(center, radius, { steps: 32, units: 'meters' }).geometry.coordinates[0].map((c) => [c[1], c[0]]);
  };

  const handleMapClick = useCallback(
    (latlng) => {
      /**
       * ตั้งจุดจอดด้วยคลิกเดียว แล้วกลับไปโหมดเลื่อนทันที
       *
       * ต้องอยู่ก่อนบรรทัดคัดโหมดข้างล่าง ไม่งั้นคลิกจะถูกทิ้งไปเฉย ๆ
       * ที่ต้องสลับกลับเป็น 'pan' เอง เพราะจุดจอดมีจุดเดียว ถ้าค้างอยู่โหมดนี้
       * คลิกถัดไปที่ตั้งใจจะเลื่อนแผนที่จะกลายเป็นการย้ายจุดจอดโดยไม่รู้ตัว
       */
      if (toolMode === 'station') {
        setStation?.([latlng.lat, latlng.lng]);
        setToolMode('pan');
        return;
      }
      if (toolMode === 'edit' || toolMode === 'pan' || toolMode === 'warp') return;
      if (!isDrawing) setIsDrawing(true);

      const activeType = toolMode === 'obstacle' ? obstacleType : polygonType;
      const isTwoClick =
        (toolMode === 'obstacle' || toolMode === 'polygon') && (activeType === 'rectangle' || activeType === 'circle');

      if (isTwoClick) {
        if (draftPoints.length === 0) {
          setDraftPoints([[latlng.lat, latlng.lng]]);
          return;
        }
        const shape = buildTwoClickShape(draftPoints[0], [latlng.lat, latlng.lng], activeType);
        if (toolMode === 'obstacle') setObstacles([...obstacles, shape]);
        else setSavedPolygon(shape);
        setDraftPoints([]);
        setPreviewPoint(null);
        setIsDrawing(false);
        return;
      }

      setDraftPoints([...draftPoints, [latlng.lat, latlng.lng]]);
    },
    [toolMode, isDrawing, obstacleType, polygonType, draftPoints, obstacles, setObstacles,
      setSavedPolygon, setStation]
  );

  /** ต่อจากเส้นเดิมอยู่ไหม — มีเส้นเดิมและไม่ได้สั่งเริ่มใหม่ */
  const continuingLine = toolMode === 'line' && lineMode === 'continue' && savedLine.length >= 1;

  const finishDrawing = useCallback(() => {
    if (toolMode === 'line') {
      /**
       * ต่อเส้น: จุดเดียวก็พอ
       *
       * เพราะปลายเส้นเดิมกับจุดใหม่ก็เป็นช่วงหนึ่งช่วงแล้ว
       * ถ้าบังคับสองจุดเหมือนตอนเริ่มเส้นใหม่ ผู้ใช้จะต่อทีละช่วงไม่ได้
       */
      const enough = continuingLine ? draftPoints.length >= 1 : draftPoints.length >= 2;
      if (enough) {
        if (continuingLine) {
          const r = appendPart(savedLine, lineBreaks, draftPoints);
          setSavedLine(r.line);
          setLineBreaks?.(r.breaks);
        } else {
          setSavedLine(draftPoints);
          setLineBreaks?.([]);
        }
      }
    } else if (toolMode === 'polygon' && polygonType === 'polygon' && draftPoints.length >= 3) setSavedPolygon(draftPoints);
    else if (toolMode === 'obstacle' && obstacleType === 'polygon' && draftPoints.length >= 3)
      setObstacles([...obstacles, draftPoints]);

    setDraftPoints([]);
    setPreviewPoint(null);
    setIsDrawing(false);
  }, [toolMode, draftPoints, polygonType, obstacleType, obstacles, setSavedLine, setSavedPolygon,
    setObstacles, continuingLine, savedLine, lineBreaks, setLineBreaks]);

  const cancelDraft = useCallback(() => {
    setDraftPoints([]);
    setPreviewPoint(null);
    setIsDrawing(false);
  }, []);

  // ---- การแก้ไข ----
  /**
   * ลบรูปที่เลือก — เส้นตรงลบได้ทีละท่อน
   *
   * ท่อนที่เลือกคือ selectedShape.index (มาจากการคลิกท่อนนั้นบนแผนที่)
   * ลบท่อนกลางแล้วเส้นที่เหลือจะต่อกันตรง ๆ ข้ามช่วงที่หายไป
   */
  const deleteSelectedShape = useCallback(() => {
    if (!selectedShape) return;
    if (selectedShape.type === 'polygon') setSavedPolygon([]);
    else if (selectedShape.type === 'line') {
      const parts = partsOf(savedLine, lineBreaks);
      const at = selectedShape.index;
      if (parts.length > 1 && at >= 0 && at < parts.length) {
        const r = removePart(savedLine, lineBreaks, at);
        setSavedLine(r.line);
        setLineBreaks?.(r.breaks);
        setSelectedShape(null);
        return;
      }
      setSavedLine([]);
      setLineBreaks?.([]);
    } else setObstacles(obstacles.filter((_, i) => i !== selectedShape.index));
    setSelectedShape(null);
  }, [selectedShape, obstacles, savedLine, lineBreaks, setSavedPolygon, setSavedLine,
    setLineBreaks, setObstacles]);

  /** ลบเส้นตรงทั้งเส้น (ทุกท่อน) */
  const deleteWholeLine = useCallback(() => {
    setSavedLine([]);
    setLineBreaks?.([]);
    setSelectedShape(null);
  }, [setSavedLine, setLineBreaks]);

  const onVertexDrag = useCallback((idx, e) => {
    // อัปเดตภาพผ่าน Leaflet ตรง ๆ ระหว่างลาก เพื่อไม่ให้ React state แย่งกัน
    const poly = selectedShapeRef.current;
    if (!poly) return;
    const latlngs = poly.getLatLngs();
    if (!latlngs?.[0]) return;
    const ring = Array.isArray(latlngs[0]) && Array.isArray(latlngs[0][0]) ? latlngs[0][0] : latlngs[0];
    ring[idx] = e.target.getLatLng();
    poly.setLatLngs(latlngs);
  }, []);

  const onVertexDragEnd = useCallback(
    (idx, e) => {
      const { lat, lng } = e.target.getLatLng();
      if (selectedShape.type === 'polygon') {
        const next = [...savedPolygon];
        next[idx] = [lat, lng];
        setSavedPolygon(next);
      } else if (selectedShape.type === 'line') {
        const next = [...savedLine];
        next[idx] = [lat, lng];
        setSavedLine(next);
      } else {
        const next = obstacles.map((o, i) => (i === selectedShape.index ? [...o] : o));
        next[selectedShape.index][idx] = [lat, lng];
        setObstacles(next);
      }
    },
    [selectedShape, savedPolygon, savedLine, obstacles, setSavedPolygon, setSavedLine, setObstacles]
  );

  const onShapeMove = useCallback(
    (e) => {
      const { lat, lng } = e.target.getLatLng();
      const coords =
        selectedShape.type === 'polygon' ? savedPolygon : selectedShape.type === 'line' ? savedLine : obstacles[selectedShape.index];

      const isLine = selectedShape.type === 'line';
      const feature = isLine
        ? turf.lineString(coords.map((p) => [p[1], p[0]]))
        : turf.polygon([[...coords, coords[0]].map((p) => [p[1], p[0]])]);
      const oldCenter = isLine ? turf.center(feature) : turf.centerOfMass(feature);

      const target = turf.point([lng, lat]);
      const moved = turf.transformTranslate(feature, turf.distance(oldCenter, target), turf.bearing(oldCenter, target), {
        units: 'kilometers',
      });

      if (isLine) {
        setSavedLine(moved.geometry.coordinates.map((p) => [p[1], p[0]]));
      } else {
        const next = moved.geometry.coordinates[0].slice(0, -1).map((p) => [p[1], p[0]]);
        if (selectedShape.type === 'polygon') setSavedPolygon(next);
        else setObstacles(obstacles.map((o, i) => (i === selectedShape.index ? next : o)));
      }
    },
    [selectedShape, savedPolygon, savedLine, obstacles, setSavedPolygon, setSavedLine, setObstacles]
  );

  useEffect(() => {
    handlersRef.current = { onVertexDrag, onVertexDragEnd, onShapeMove };
  }, [onVertexDrag, onVertexDragEnd, onShapeMove]);

  // ---- ตัวอย่างรูปทรงระหว่างวาด 2 คลิก ----
  let previewShapeCoords = null;
  if (isDrawing && previewPoint && draftPoints.length === 1) {
    const activeType = toolMode === 'obstacle' ? obstacleType : polygonType;
    if ((toolMode === 'obstacle' || toolMode === 'polygon') && (activeType === 'rectangle' || activeType === 'circle')) {
      previewShapeCoords = buildTwoClickShape(draftPoints[0], previewPoint, activeType);
    }
  }

  return {
    toolMode, setToolMode,
    polygonType, setPolygonType,
    obstacleType, setObstacleType,
    isMapLocked, setIsMapLocked,
    isDrawing, draftPoints, previewPoint, previewShapeCoords,
    lineMode, setLineMode, continuingLine,
    lineParts: partsOf(savedLine, lineBreaks),
    handleMapMove, handleMapClick, finishDrawing, cancelDraft,
    selectedShape, setSelectedShape, selectedShapeRef, handlersRef,
    deleteSelectedShape,
    deleteWholeLine,
  };
}
