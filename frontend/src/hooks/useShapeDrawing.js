// ==========================================
// ตรรกะการวาด / เลือก / ลาก รูปทรงบนแผนที่
// ==========================================
import { useCallback, useEffect, useRef, useState } from 'react';
import * as turf from '@turf/turf';

export function useShapeDrawing(plan) {
  const {
    savedLine, setSavedLine, savedPolygon, setSavedPolygon, obstacles, setObstacles, setStation,
  } = plan;

  const [toolMode, setToolMode] = useState('pan');
  const [polygonType, setPolygonType] = useState('polygon');
  const [obstacleType, setObstacleType] = useState('polygon');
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

  const finishDrawing = useCallback(() => {
    if (toolMode === 'line' && draftPoints.length >= 2) setSavedLine(draftPoints);
    else if (toolMode === 'polygon' && polygonType === 'polygon' && draftPoints.length >= 3) setSavedPolygon(draftPoints);
    else if (toolMode === 'obstacle' && obstacleType === 'polygon' && draftPoints.length >= 3)
      setObstacles([...obstacles, draftPoints]);

    setDraftPoints([]);
    setPreviewPoint(null);
    setIsDrawing(false);
  }, [toolMode, draftPoints, polygonType, obstacleType, obstacles, setSavedLine, setSavedPolygon, setObstacles]);

  const cancelDraft = useCallback(() => {
    setDraftPoints([]);
    setPreviewPoint(null);
    setIsDrawing(false);
  }, []);

  // ---- การแก้ไข ----
  const deleteSelectedShape = useCallback(() => {
    if (!selectedShape) return;
    if (selectedShape.type === 'polygon') setSavedPolygon([]);
    else if (selectedShape.type === 'line') setSavedLine([]);
    else setObstacles(obstacles.filter((_, i) => i !== selectedShape.index));
    setSelectedShape(null);
  }, [selectedShape, obstacles, setSavedPolygon, setSavedLine, setObstacles]);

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
    handleMapMove, handleMapClick, finishDrawing, cancelDraft,
    selectedShape, setSelectedShape, selectedShapeRef, handlersRef,
    deleteSelectedShape,
  };
}
