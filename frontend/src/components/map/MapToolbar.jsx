// ==========================================
// แถบเครื่องมือแผนที่ — ลอยอยู่มุมบนซ้ายของแผนที่
// ==========================================
//
// ทำไมย้ายออกมาจากแผงข้าง
// ----------------------
// เครื่องมือวาดเป็นสิ่งที่ต้องใช้ "ขณะมองแผนที่" ตลอดเวลา การให้มันอยู่ในแผงข้าง
// ที่ต้องเลื่อนหาทำให้ต้องสลับสายตาไปมา และบนมือถือแผงข้างบังแผนที่จนวาดไม่ได้
//
// การออกแบบ
// --------
//   · แถบเดียวเรียงไอคอน กดแล้วเปลี่ยนเครื่องมือทันที
//   · เครื่องมือที่มีตัวเลือกเพิ่ม (วาร์ป · แก้ไข · รูปแบบการวาด) จะกางแผงเล็ก
//     ออกมาใต้แถบ เฉพาะตอนที่เลือกเครื่องมือนั้นอยู่
//   · จอกว้าง: ไอคอน + ชื่อ  ·  จอแคบ: ไอคอนล้วน (ชื่ออยู่ใน title ให้กดค้างดู)
//     ทำให้แถบกว้างราว 240 px บนมือถือ ซึ่งไม่บังพื้นที่วาด
//   · พับเก็บได้ เหลือปุ่มเดียว สำหรับตอนที่อยากดูแผนที่โล่ง ๆ

import React, { useState } from 'react';
import {
  CheckCircle, ChevronDown, Circle, Crosshair, Hand, Home, Map as MapIcon, MousePointer2,
  Navigation, PenTool, Route, ShieldAlert, Square as SquareIcon, Trash2, X,
} from 'lucide-react';

/** เครื่องมือทั้งหมด — lock = ล็อกแผนที่ไม่ให้ลากตอนวาด */
const TOOLS = [
  { id: 'pan', label: 'เลื่อน', icon: Hand, lock: false },
  { id: 'edit', label: 'แก้ไข', icon: MousePointer2, lock: false },
  { id: 'line', label: 'เส้นตรง', icon: Route, lock: true },
  { id: 'polygon', label: 'พื้นที่', icon: SquareIcon, lock: true },
  { id: 'obstacle', label: 'สิ่งกีดขวาง', icon: ShieldAlert, lock: true },
  /**
   * จุดจอดคลิกครั้งเดียวจบ จึงไม่ต้องล็อกแผนที่เหมือนเครื่องมือวาด
   * (ล็อกไว้จะเลื่อนไปหาที่จอดที่อยู่นอกจอไม่ได้ ซึ่งเป็นกรณีปกติ)
   */
  { id: 'station', label: 'จุดจอด', icon: Home, lock: false },
  { id: 'warp', label: 'ปรับแผนที่', icon: Crosshair, lock: false },
];

/**
 * รหัสต้องตรงกับที่ useShapeDrawing รอไว้เป๊ะ ๆ
 *
 * เคยตั้งเป็น 'free' เพราะอ่านแล้วเข้าใจง่ายกว่า แต่ตัววาดเช็ค
 * `polygonType === 'polygon'` ตอนปิดรูป  พอผู้ใช้กดเลือก "วาดอิสระ"
 * ค่าจะกลายเป็น 'free' แล้วการปิดรูปก็เงียบไปเลย — คลิกเก็บจุดได้
 * แต่กดจบแล้วไม่มีอะไรเกิดขึ้น กลายเป็น "วาดพื้นที่ไม่ได้"
 */
const SHAPES = [
  { id: 'polygon', label: 'วาดอิสระ', icon: PenTool },
  { id: 'rectangle', label: 'สี่เหลี่ยม', icon: SquareIcon },
  { id: 'circle', label: 'วงกลม', icon: Circle },
];

/** ตัวเลือกรูปแบบการวาด — ใช้ทั้งพื้นที่หลักและสิ่งกีดขวาง */
function ShapePicker({ label, color, value, onChange }) {
  return (
    <div className="maptool-pop">
      <div className="maptool-pop-title" style={{ color }}>{label}</div>
      <div className="maptool-pop-row">
        {SHAPES.map(({ id, label: t, icon: Icon }) => (
          <button
            key={id}
            type="button"
            className={`maptool-chip${value === id ? ' is-on' : ''}`}
            onClick={() => onChange(id)}
          >
            <Icon size={16} /> {t}
          </button>
        ))}
      </div>
    </div>
  );
}

export function MapToolbar({
  toolMode, setToolMode,
  polygonType, setPolygonType,
  obstacleType, setObstacleType,
  setIsMapLocked,
  selectedShape, setSelectedShape,
  onDeleteShape,
  onDeleteWholeLine = null,
  // เครื่องมือเส้นตรง — ต่อจากเส้นเดิม หรือเริ่มเส้นใหม่
  lineMode = 'continue',
  setLineMode = null,
  lineParts = 0,
  hasLine = false,
  onResetOffset,
  // จุดจอด — ไม่ส่งมาก็ยังใช้งานได้ แค่ไม่มีปุ่มลัดในแผงย่อย
  station = null,
  onUseRoverAsStation = null,
  onClearStation = null,
  /**
   * กล่องเสริมที่วางข้าง ๆ แผงตัวเลือกย่อย (ตอนนี้คือกล่อง "กำลังวาด")
   *
   * อยู่ตรงนี้เพราะเป็นมุมที่สายตาคุ้นอยู่แล้วตอนใช้เครื่องมือวาด
   * และไม่มีวันไปบังพื้นที่ที่กำลังลากเส้นอยู่
   */
  extra = null,
}) {
  const [open, setOpen] = useState(true);

  const pick = (mode, lock) => {
    setToolMode(mode);
    if (mode !== 'edit') setSelectedShape(null);
    setIsMapLocked(lock);
  };

  const active = TOOLS.find((t) => t.id === toolMode) || TOOLS[0];
  const ActiveIcon = active.icon;

  return (
    <div className="maptool">
      <div className="maptool-bar glass" role="toolbar" aria-label="เครื่องมือแผนที่">
        <button
          type="button"
          className="maptool-toggle"
          onClick={() => setOpen((v) => !v)}
          title={open ? 'พับเครื่องมือ' : 'กางเครื่องมือ'}
          aria-label={open ? 'พับเครื่องมือ' : 'กางเครื่องมือ'}
          aria-expanded={open}
        >
          {open ? <MapIcon size={20} /> : <ActiveIcon size={20} />}
          <ChevronDown size={12} className={`sw-2 maptool-chevron${open ? ' is-open' : ''}`} />
        </button>

        {open && <span className="maptool-divider" aria-hidden="true" />}

        {open && TOOLS.map(({ id, label, icon: Icon, lock }) => (
          <button
            key={id}
            type="button"
            className={`maptool-btn${toolMode === id ? ' is-on' : ''}`}
            onClick={() => pick(id, lock)}
            title={label}
            aria-label={label}
            aria-pressed={toolMode === id}
          >
            <Icon size={20} />
            <span className="maptool-label">{label}</span>
          </button>
        ))}
      </div>

      {/* มือถือซ่อนชื่อเครื่องมือ — บอกชื่อเครื่องมือที่ใช้อยู่ใต้แถบแทน */}
      {open && <div className="maptool-hint glass" aria-hidden="true">{active.label}</div>}

      <div className="maptool-row">
        {open && toolMode === 'polygon' && (
          <ShapePicker
            label="รูปแบบการวาดพื้นที่" color="var(--accent-green)"
            value={polygonType} onChange={setPolygonType}
          />
        )}
        {open && toolMode === 'obstacle' && (
          <ShapePicker
            label="รูปแบบการวาดสิ่งกีดขวาง" color="var(--accent-red)"
            value={obstacleType} onChange={setObstacleType}
          />
        )}

        {open && toolMode === 'station' && (
          <div className="maptool-pop">
            <div className="maptool-pop-title" style={{ color: 'var(--accent-blue)' }}>
              คลิกบนแผนที่เพื่อวางจุดจอด
            </div>
            <div className="maptool-pop-hint">
              {station
                ? `ตอนนี้อยู่ที่ ${station[0].toFixed(6)}, ${station[1].toFixed(6)}`
                : 'ยังไม่ได้ตั้ง — ระบบจะใช้ตำแหน่งรถตอนนี้แทน'}
            </div>
            <div className="maptool-pop-row">
              {onUseRoverAsStation && (
                <button
                  type="button"
                  className="maptool-chip"
                  onClick={() => { onUseRoverAsStation(); setToolMode('pan'); }}
                >
                  <Navigation size={16} /> ใช้ตำแหน่งรถ
                </button>
              )}
              {station && onClearStation && (
                <button type="button" className="maptool-chip is-danger" onClick={onClearStation}>
                  <X size={16} /> ล้างจุดจอด
                </button>
              )}
            </div>
          </div>
        )}

        {open && toolMode === 'line' && setLineMode && (
          <div className="maptool-pop">
            <div className="maptool-pop-title" style={{ color: 'var(--accent-yellow)' }}>
              เส้นตรง {hasLine ? `· มี ${lineParts} ท่อนแล้ว` : ''}
            </div>
            {/*
              ค่าเริ่มต้นคือ "ต่อจากเส้นเดิม" เพราะเป็นสิ่งที่ทำบ่อยที่สุด
              (วาดทีละช่วงจนครบเส้นทาง) ส่วน "เริ่มเส้นใหม่" คือการทิ้งของเดิม
              ซึ่งเป็นการกระทำที่ย้อนไม่ได้ จึงไม่ควรเป็นค่าเริ่มต้น
            */}
            <div className="maptool-pop-row">
              <button
                type="button"
                className={`maptool-chip ${lineMode === 'continue' ? 'is-on' : ''}`}
                onClick={() => setLineMode('continue')}
              >
                <Route size={16} /> ต่อจากเส้นเดิม
              </button>
              <button
                type="button"
                className={`maptool-chip ${lineMode === 'new' ? 'is-on' : ''}`}
                onClick={() => setLineMode('new')}
              >
                <PenTool size={16} /> เริ่มเส้นใหม่
              </button>
            </div>
            <div className="maptool-pop-hint">
              {hasLine && lineMode === 'continue'
                ? 'คลิกต่อจากปลายเส้นเดิมได้เลย · กดยืนยันเพื่อเก็บเป็นท่อนใหม่'
                : 'คลิกวางจุดไปเรื่อย ๆ · กดยืนยันเพื่อเก็บเส้น'}
            </div>
          </div>
        )}

        {open && toolMode === 'warp' && (
          <div className="maptool-pop">
            <div className="maptool-pop-title" style={{ color: 'var(--accent-red)' }}>
              ลากเป้าสีแดงให้ตรงกับความจริง
            </div>
            <div className="maptool-pop-row">
              <button type="button" className="maptool-chip is-on" onClick={() => setToolMode('pan')}>
                <CheckCircle size={16} /> ยืนยัน
              </button>
              <button
                type="button"
                className="maptool-chip"
                onClick={() => { onResetOffset(); setToolMode('pan'); }}
              >
                <X size={16} /> รีเซ็ต
              </button>
            </div>
          </div>
        )}

        {open && toolMode === 'edit' && (
          <div className="maptool-pop">
            {selectedShape ? (
              <>
                <div className="maptool-pop-title" style={{ color: 'var(--accent-yellow)' }}>
                  {selectedShape.type === 'polygon' ? 'พื้นที่หลัก'
                    : selectedShape.type === 'line'
                      ? `เส้นตรง · ท่อนที่ ${selectedShape.index + 1}${lineParts > 1 ? ` จาก ${lineParts}` : ''}`
                      : `สิ่งกีดขวาง #${selectedShape.index + 1}`}
                </div>
                <div className="maptool-pop-hint">
                  ลากจุดขาวเพื่อดัดรูป · ลากจุดเหลืองเพื่อขยับทั้งรูป
                </div>
                <div className="maptool-pop-row">
                  <button type="button" className="maptool-chip is-danger" onClick={onDeleteShape}>
                    <Trash2 size={16} />
                    {selectedShape.type === 'line' && lineParts > 1 ? ' ลบท่อนนี้' : ' ลบรูปนี้'}
                  </button>
                  {/* ลบทั้งเส้นรวดเดียว — มีเฉพาะตอนเส้นมีหลายท่อน ไม่งั้นซ้ำกับปุ่มบน */}
                  {selectedShape.type === 'line' && lineParts > 1 && onDeleteWholeLine && (
                    <button type="button" className="maptool-chip is-danger" onClick={onDeleteWholeLine}>
                      <Trash2 size={16} /> ลบทั้งเส้น
                    </button>
                  )}
                </div>
              </>
            ) : (
              <div className="maptool-pop-hint">คลิกรูปทรงบนแผนที่เพื่อแก้ไข</div>
            )}
          </div>
        )}

        {extra}
      </div>
    </div>
  );
}

export default MapToolbar;
