// ==========================================
// หมุดสำหรับแก้ไขรูปทรง (ลากจุดยอด / ลากทั้งรูป)
// ==========================================
// ใช้ React.memo แบบเทียบเองเพื่อไม่ให้ telemetry ที่อัปเดต 5 ครั้ง/วินาที
// ไป re-render แล้วทำให้การลากหมุดสะดุด
import React from 'react';
import { Marker } from 'react-leaflet';
import * as turf from '@turf/turf';
import { dotIcon, squareIcon } from './icons';
import { applyOffset, removeOffset } from '../../lib/geo';

function ShapeEditorInner({ selectedShape, savedPolygon, savedLine, obstacles, handlersRef, currentOffset }) {
  if (!selectedShape) return null;

  const coords =
    selectedShape.type === 'polygon'
      ? savedPolygon
      : selectedShape.type === 'line'
      ? savedLine
      : obstacles[selectedShape.index];

  const minPoints = selectedShape.type === 'line' ? 2 : 3;
  if (!coords || coords.length < minPoints) return null;

  let centerPos;
  try {
    if (selectedShape.type === 'line') {
      const center = turf.center(turf.lineString(coords.map((p) => [p[1], p[0]])));
      centerPos = [center.geometry.coordinates[1], center.geometry.coordinates[0]];
    } else {
      const center = turf.centerOfMass(turf.polygon([[...coords, coords[0]].map((p) => [p[1], p[0]])]));
      centerPos = [center.geometry.coordinates[1], center.geometry.coordinates[0]];
    }
  } catch (e) {
    return null;
  }

  // แปลงพิกัดที่ลากได้ (ซึ่งรวม offset ไว้แล้ว) กลับเป็นพิกัดจริง
  const unwrap = (e) => ({
    ...e,
    target: { ...e.target, getLatLng: () => removeOffset(e.target.getLatLng(), currentOffset) },
  });

  return (
    <>
      {coords.map((pt, idx) => (
        <Marker
          key={`edit-pt-${idx}`}
          position={applyOffset(pt, currentOffset)}
          draggable
          zIndexOffset={2000}
          eventHandlers={{
            drag: (e) => handlersRef.current.onVertexDrag(idx, unwrap(e)),
            dragend: (e) => handlersRef.current.onVertexDragEnd(idx, unwrap(e)),
          }}
          icon={dotIcon('white', 12, 'var(--accent-yellow)')}
        />
      ))}
      <Marker
        position={applyOffset(centerPos, currentOffset)}
        draggable
        zIndexOffset={2100}
        eventHandlers={{ dragend: (e) => handlersRef.current.onShapeMove(unwrap(e)) }}
        icon={squareIcon('var(--accent-yellow)')}
      />
    </>
  );
}

export const ShapeEditor = React.memo(
  ShapeEditorInner,
  (prev, next) =>
    prev.selectedShape === next.selectedShape &&
    prev.savedPolygon === next.savedPolygon &&
    prev.savedLine === next.savedLine &&
    prev.obstacles === next.obstacles &&
    prev.currentOffset === next.currentOffset
);

export default ShapeEditor;
