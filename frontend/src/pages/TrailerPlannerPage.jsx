// ==========================================
// หน้า "วางแผนภารกิจแบบมีพ่วงท้าย"
// ==========================================
//
// หน้านี้ = หน้าวางแผนภารกิจตัวเดิม + ของเพิ่มสามอย่าง
// -----------------------------------------------------
// จงใจ **ไม่ก๊อปโค้ดหน้าเดิมมาแก้** แต่เรียก PlannerPage ตัวเดิมมาใช้ทั้งดุ้น
// แล้วเสียบของเพิ่มผ่านช่อง extraPanels / extraLayers / beforeUpload
//
// ผลคือเครื่องมือวาด · การกวาดพื้นที่ · โหมด Mission Planner · บันทึกแปลง ·
// นำเข้า-ส่งออกไฟล์ · อัปโหลด-ดาวน์โหลด · จำลองแบบเดิม ทำงานเหมือนหน้าเดิม 100%
// และถ้าหน้าเดิมถูกแก้ทีหลัง หน้านี้ได้ตามอัตโนมัติ ไม่เพี้ยนออกจากกัน
//
// ของเพิ่มสี่อย่าง
//   1. กำหนดความกว้างพ่วงท้าย (+ ปุ่มตั้งระยะห่างเส้นให้ตรงกับพ่วงในคลิกเดียว)
//   2. จำลองรถลากพ่วงวิ่งบนเส้นทางจริง เห็นมุมพับสด ๆ
//   3. ตรวจว่าขบวนทั้งขบวนชนอะไรไหม แล้วเตือนก่อนอัปโหลด
//   4. เครื่องมือสร้างเส้นทางแบบแถวขนาน (โค้งกลับหัวแถวที่พ่วงตามได้)
//
// ปุ่ม "สร้างเส้นทาง" เดิมยังใช้ pathPlanner ตัวเดิมทุกประการ ไม่ได้ถูกแตะ
// เครื่องมือแถวขนานเป็นอีกทางเลือกหนึ่งที่เขียนผลลงเส้นทางเดียวกัน จึงย้อนกลับได้

import React, { useMemo } from 'react';
import { CircleMarker, Marker, Polygon, Polyline, Tooltip } from 'react-leaflet';
import { Route } from 'lucide-react';

import { applyOffset } from '../lib/geo';
import { simParamsFromBoard } from '../lib/roverSim';
import { getSimRoverIcon } from '../components/map/icons';
import { getTrailerIcon } from '../components/trailer/trailerIcons';
import {
  TrailerCheckSection, TrailerSimSection, TrailerSizeSection,
} from '../components/trailer/TrailerPanels';
import RowToolsSection from '../components/trailer/RowToolsSection';
import CollapsibleSection from '../components/common/CollapsibleSection';

import { useTrailerConfig } from '../hooks/useTrailerConfig';
import { useTrailerSimulation } from '../hooks/useTrailerSimulation';
import { useRowTools } from '../hooks/useRowTools';
import PlannerPage from './PlannerPage';
import { appConfirm } from '../lib/dialog';

export function TrailerPlannerPage({
  plan, trailerSize = null, telemetry, pixhawkConnected, mapOffset, setMapOffset, board,
  onOpenConnection = null,
}) {
  // เส้นทางที่จะส่งให้รถจริง (หลังลดจุดแล้ว) คือตัวที่ต้องตรวจและจำลอง
  const points = plan.uploadPlan?.points || [];

  // ค่านำทางของบอร์ดจริง — ตัวตรวจและตัวจำลองต้องใช้ชุดเดียวกัน
  const boardNav = useMemo(() => simParamsFromBoard(board?.params), [board?.params]);
  const trailer = useTrailerConfig(
    points, plan.obstacles, plan.savedPolygon, trailerSize, boardNav
  );
  // วิ่งตามจุดด้วยค่านำทางของบอร์ดที่ต่ออยู่ (WP_RADIUS · WP_PIVOT_ANGLE · อัตราเลี้ยว)
  const sim = useTrailerSimulation(
    trailer.enabled ? points : null, trailer.geo, plan.obstacles, board?.params || null
  );
  const rowTools = useRowTools(plan, trailer);

  const offset = mapOffset;
  // ต้อง useMemo ไม่งั้นเลเยอร์แผนที่ถูกสร้างใหม่ทุก render
  // (วาดหมุดจุดที่มีปัญหาได้ถึง 300 จุด)
  const hits = useMemo(() => trailer.check?.hitPoints || [], [trailer.check]);

  const extraPanels = (
    <>
      {/* คำเตือนจากตัวคำนวณเส้นทาง
          หน้าโหมดพ่วงใช้ระยะเผื่อกว้างที่สุด (เท่ารัศมีวงล้อมทั้งขบวน)
          จึงเป็นหน้าที่เจอกรณี "ระยะเผื่อตัดพื้นที่ขาด" บ่อยที่สุด
          ถ้าไม่แสดง ผู้ใช้จะเห็นแค่ว่าเส้นทางไม่เก็บมุมนั้น แล้วไม่รู้สาเหตุ */}
      {(plan.generateWarnings || []).length > 0 && (
        <div className="callout is-orange plan-warn" role="alert">
          {plan.generateWarnings.map((w, i) => (
            <div key={i}>{w}</div>
          ))}
        </div>
      )}
      <TrailerSizeSection
        trailer={trailer}
        sweepSpacing={plan.sweepSpacing}
        onUseWidthAsSpacing={(w) => plan.setSweepSpacing(w)}
      />
      {trailer.enabled && (
        <TrailerCheckSection check={trailer.check} geo={trailer.geo} pointCount={points.length} />
      )}
      {trailer.enabled && (
        <TrailerSimSection
          sim={sim}
          jackknifeDeg={trailer.geo.jackknifeDeg}
          trailerW={trailer.geo.cfg.trailerW}
          obstacleClearance={plan.clearanceM}
        />
      )}
    </>
  );

  const extraLayers = useMemo(() => {
    if (!trailer.enabled) return null;
    return (
      <>
        {/*
          จุดที่ตรวจพบว่าขบวนมีปัญหา "ตอนวิ่งจริง"
          -----------------------------------
          เดิมตรวจด้วยแบบจำลองกรณีเลวร้ายสุดที่หมุนอยู่กับที่ทุก waypoint
          จุดแดงจึงขึ้นเต็มไปหมดในที่ที่รถวิ่งผ่านได้สบาย ๆ
          ตอนนี้ตรวจจากการวิ่งแบบบอร์ดจริง และแยกสีตามเรื่อง
            แดง  = ขบวนชนสิ่งกีดขวาง หรือพ่วงพับจนชนตัวรถ
            ส้ม  = ขบวนล้ำออกนอกขอบเขตที่วาดไว้ (ยังวิ่งได้ แต่ไม่ควร)
        */}
        {hits.slice(0, 300).map((pt, i) => (
          <CircleMarker
            key={`t-hit-${i}`}
            center={applyOffset(pt.latlng || pt, offset)}
            radius={5}
            pathOptions={{
              color: pt.kind === 'boundary' ? '#ff8a00' : '#ff3333',
              fillColor: pt.kind === 'boundary' ? '#ff8a00' : '#ff3333',
              fillOpacity: 0.6,
              weight: 1,
            }}
          >
            {pt.detail && (
              <Tooltip direction="top" offset={[0, -4]}>{pt.detail}</Tooltip>
            )}
          </CircleMarker>
        ))}

        {/* จุดที่รถจะหยุดหมุนอยู่กับที่ — เห็นได้ทันทีโดยไม่ต้องกดเล่น
            แดง = หมุนแล้วพ่วงพับเกินขีด (ชนตัวรถ) · เหลือง = หมุนแต่ยังไม่ถึงขีด */}
        {sim.pivots.slice(0, 300).map((p, i) => (
          <CircleMarker
            key={`t-piv-${i}`}
            center={applyOffset(p.latlng, offset)}
            radius={7}
            pathOptions={{
              color: p.overLimit ? '#ff3333' : '#ffc400',
              fillColor: p.overLimit ? '#ff3333' : '#ffc400',
              fillOpacity: 0.35, weight: 2,
            }}
          >
            <Tooltip direction="top" offset={[0, -6]}>
              {`หยุดหมุนอยู่กับที่ ${p.turnDeg.toFixed(0)}° · พ่วงพับ ${p.maxHitchDeg.toFixed(0)}°`}
              {p.overLimit ? ' — ชนตัวรถ' : ''}
            </Tooltip>
          </CircleMarker>
        ))}

        {/* ขบวนจำลอง ณ ตำแหน่งปัจจุบัน
            ไอคอนเป็นขนาดคงที่ (ไม่ย่อ-ขยายตามซูม) เหมือนไอคอนรถของหน้าอื่น
            จึงวาดกรอบตามขนาดจริงทับไว้ด้วย เพื่อให้เห็นว่าขบวนกินที่เท่าไรจริง ๆ */}
        {sim.frameNow && (
          <>
            {/* ร่องรอยล้อพ่วงสองข้าง — วาดใต้เส้นเพลา จะได้เห็นเป็น "แถบ" ที่พ่วงกิน
                ล้อด้านในตัดเข้าโค้งลึกกว่าเพลา และเป็นตัวที่ไปโดนก้อนก่อนเสมอ */}
            {sim.wheelTrail.left.length > 1 && (
              <Polyline
                positions={applyOffset(sim.wheelTrail.left, offset)}
                color="#7cf5ff" weight={2} opacity={0.85} dashArray="5 4" interactive={false}
              />
            )}
            {sim.wheelTrail.right.length > 1 && (
              <Polyline
                positions={applyOffset(sim.wheelTrail.right, offset)}
                color="#7cf5ff" weight={2} opacity={0.85} dashArray="5 4" interactive={false}
              />
            )}
            {/* จุดที่ล้อทับสิ่งกีดขวางจริง ๆ */}
            {sim.wheelHits.map((pt, i) => (
              <CircleMarker
                key={`w-hit-${i}`}
                center={applyOffset(pt, offset)}
                radius={4}
                pathOptions={{ color: '#ff3333', fillColor: '#ff3333', fillOpacity: 0.9, weight: 0 }}
              />
            ))}
            {sim.trail.length > 1 && (
              <Polyline
                positions={applyOffset(sim.trail, offset)}
                color="#ff8a00" weight={3} opacity={0.9} interactive={false}
              />
            )}
            <Polygon
              positions={applyOffset(sim.frameNow.rover, offset)}
              color="var(--accent-green)" fill={false} weight={1.5} opacity={0.9} interactive={false}
            />
            <Polygon
              positions={applyOffset(sim.frameNow.trailer, offset)}
              color={sim.frameNow.overLimit ? 'var(--accent-red)' : '#38adff'}
              fill={false} weight={1.5} opacity={0.9} interactive={false}
            />
            <Polyline
              positions={applyOffset(sim.frameNow.drawbar, offset)}
              color="#ffffff" weight={2} opacity={0.85} interactive={false}
            />
            <Marker
              position={applyOffset(sim.frameNow.axle, offset)}
              icon={getTrailerIcon(sim.frameNow.trailerHeading, sim.frameNow.overLimit)}
              zIndexOffset={9000} interactive={false}
            />
            <Marker
              position={applyOffset(sim.frameNow.rtk, offset)}
              icon={getSimRoverIcon(sim.frameNow.heading)}
              zIndexOffset={9999} interactive={false}
            />
          </>
        )}
      </>
    );
  }, [trailer.enabled, hits, sim.frameNow, sim.trail, sim.wheelTrail, sim.wheelHits, sim.pivots, offset]);

  /** ด่านตรวจก่อนอัปโหลด — เตือนเรื่องพ่วงเพิ่มจากด่านเดิมของหน้าวางแผน */
  const beforeUpload = async () => {
    const c = trailer.check;
    if (!trailer.enabled || !c) return true;
    /**
     * นับจากตัวจำลองที่วิ่งตามจุดจริงแบบบอร์ด — จุดที่รถจะหมุนอยู่กับที่
     *
     * ทุกครั้งที่หมุนอยู่กับที่ จุดต่อพ่วงถูกเหวี่ยงไปด้านข้าง แต่พ่วงไม่ขยับตาม
     * ถ้าหมุนเกินราว 70° พ่วงพับเกินขีดแล้วชนตัวรถ ซึ่งทำให้รถเสียหายได้
     */
    const pivots = sim.pivots.length;
    const pivotsBad = sim.pivotsOverLimit;
    const bad = c.obstacleLegs + c.boundaryLegs + c.jackknifeLegs + pivots + (sim.stuck ? 1 : 0);
    if (bad === 0) return true;
    // คืน Promise<boolean> — หน้าวางแผน await ผลของด่านนี้อยู่แล้ว
    return appConfirm(
      'คำเตือนเรื่องพ่วงท้าย\n\n'
      + (pivots > 0
        ? `• รถหยุดหมุนอยู่กับที่ ${pivots} ครั้ง (มุมเกิน WP_PIVOT_ANGLE)\n`
          + (pivotsBad > 0 ? `   ในนั้น ${pivotsBad} ครั้งพ่วงพับเกินขีดแล้วชนตัวรถ (วงแดงบนแผนที่)\n` : '')
        : '')
      + (sim.stuck ? '• ตัวจำลองวิ่งไม่ถึงจุดสุดท้าย — มีช่วงที่รถวนหาจุดไม่เจอ\n' : '')
      + `• พ่วงพับเกินขีดจำกัด: ${c.jackknifeLegs} ช่วง\n`
      + `• ขบวนชนสิ่งกีดขวาง: ${c.obstacleLegs} ช่วง\n`
      + `• ขบวนออกนอกขอบเขต: ${c.boundaryLegs} ช่วง\n`
      + `• มุมพับสูงสุดตอนวิ่งจริง ${sim.maxHitchDeg.toFixed(1)}° (ชนที่ ${trailer.geo.jackknifeDeg.toFixed(0)}°)\n\n`
      + 'เส้นทางนี้อาจทำให้พ่วงพับหรือชน ยืนยันส่งต่อไปหรือไม่?',
      { danger: true, okLabel: 'ส่งต่อ' },
    );
  };

  return (
    <PlannerPage
      plan={plan}
      trainHalfWidthM={Math.max(trailer.geo.cfg.trailerW, trailer.geo.cfg.roverW) / 2}
      trainGeo={trailer.geo}
      showCornerFields={false}
      telemetry={telemetry}
      pixhawkConnected={pixhawkConnected}
      mapOffset={mapOffset}
      setMapOffset={setMapOffset}
      board={board}
      extraPanels={extraPanels}
      // แถวขนานจากเส้นที่วาด — อยู่ใน "เครื่องมือเพิ่มเติม" ของแท็บเส้นทาง
      extraToolPanels={trailer.enabled ? <RowToolsSection tools={rowTools} enabled={trailer.enabled} /> : null}
      onOpenConnection={onOpenConnection}
      extraLayers={extraLayers}
      beforeUpload={beforeUpload}
      // ไกด์ระหว่างวาดจะเตือนเป็นสีแดงเมื่อมุมชันเกินกว่าที่พ่วงรับได้
      turnLimitDeg={trailer.enabled ? trailer.geo.jackknifeDeg : null}
    />
  );
}

export default TrailerPlannerPage;
