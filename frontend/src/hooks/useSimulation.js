// ==========================================
// จำลองการวิ่งของรถตามเส้นทางที่วางไว้
// ==========================================
import { useEffect, useRef, useState } from 'react';
import * as turf from '@turf/turf';

export function useSimulation(waypoints) {
  const [isSimulating, setIsSimulating] = useState(false);
  const [simSpeed, setSimSpeed] = useState(2);
  const [simIndex, setSimIndex] = useState(0);
  const [simPosition, setSimPosition] = useState(null);
  const [simHeading, setSimHeading] = useState(0);
  const stateRef = useRef({ index: 0, pos: null, heading: 0 });

  useEffect(() => {
    if (!isSimulating || waypoints.length === 0) return undefined;

    if (!stateRef.current.pos) {
      stateRef.current = { index: 1, pos: waypoints[0], heading: 0 };
      setSimPosition(waypoints[0]);
    }

    const timer = setInterval(() => {
      const { index, pos } = stateRef.current;
      if (index >= waypoints.length) {
        setIsSimulating(false);
        return;
      }

      const target = waypoints[index];
      const from = turf.point([pos[1], pos[0]]);
      const to = turf.point([target[1], target[0]]);
      const distM = turf.distance(from, to) * 1000;
      const moveM = simSpeed * 0.1;

      const bearing = distM > 0.001 ? turf.bearing(from, to) : stateRef.current.heading;

      if (distM <= moveM) {
        stateRef.current = { index: index + 1, pos: target, heading: bearing };
        setSimPosition(target);
        setSimIndex(index + 1);
      } else {
        const dest = turf.destination(from, moveM / 1000, bearing, { units: 'kilometers' });
        const newPos = [dest.geometry.coordinates[1], dest.geometry.coordinates[0]];
        stateRef.current = { index, pos: newPos, heading: bearing };
        setSimPosition(newPos);
      }
      setSimHeading(bearing);
    }, 100);

    return () => clearInterval(timer);
  }, [isSimulating, simSpeed, waypoints]);

  const reset = () => {
    setIsSimulating(false);
    setSimPosition(null);
    setSimIndex(0);
    stateRef.current = { index: 0, pos: null, heading: 0 };
  };

  return { isSimulating, setIsSimulating, simSpeed, setSimSpeed, simIndex, simPosition, simHeading, reset };
}
