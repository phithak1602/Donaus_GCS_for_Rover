"""ค่าคงที่และพาธของระบบ"""
import os

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

MISSIONS_DIR = os.path.join(BASE_DIR, "missions")
WAYPOINT_DIR = os.path.join(BASE_DIR, "waypoint")
STATS_FILE = os.path.join(BASE_DIR, "stats.json")
FRONTEND_DIST = os.path.join(BASE_DIR, "..", "frontend", "dist")

for _d in (MISSIONS_DIR, WAYPOINT_DIR):
    os.makedirs(_d, exist_ok=True)

# ---------------------------------------------------------------------------
# ค่าที่ต้องตรงกับ Mission Planner
# ---------------------------------------------------------------------------
# MissionPlanner/GCSViews/FlightPlanner.cs -> saveWPs()
#   home.frame = MAV_FRAME.GLOBAL (0)  , home.id = MAV_CMD.WAYPOINT (16)
#   waypoint อื่น ๆ ใช้ frame จาก CMB_altmode ซึ่ง default = GLOBAL_RELATIVE_ALT (3)
MAV_FRAME_GLOBAL = 0
MAV_FRAME_GLOBAL_RELATIVE_ALT = 3
MAV_CMD_NAV_WAYPOINT = 16

# Mission Planner เซ็ตพารามิเตอร์เหล่านี้ทุกครั้งหลังอัปโหลดภารกิจ (saveWPs บรรทัด ~6300)
# เราทำตามเพื่อให้พฤติกรรมการวิ่งเหมือนกัน 100%
WP_RADIUS_PARAM_NAMES = ("WP_RADIUS", "WP_RADIUS_M")

# ---------------------------------------------------------------------------
# ภารกิจเก็บได้กี่รายการ
# ---------------------------------------------------------------------------
#
# ArduPilot เก็บภารกิจได้สองที่ และจำนวนที่เก็บได้ต่างกันมาก
#
#   ในบอร์ด   BRD_SD_MISSION = 0  -> เอกสาร ArduPilot ระบุว่าราว 650 รายการ
#                                    (ขึ้นกับขนาดหน่วยความจำของบอร์ดรุ่นนั้น)
#   บนการ์ด   BRD_SD_MISSION = n  -> n กิโลไบต์ในไฟล์ mission.stg
#                                    หนึ่งรายการใช้ 15 ไบต์ตายตัว
#
# เดิมตรึงไว้ที่ 1312 ซึ่งผิดทั้งสองทาง
#   · ถ้าไม่เปิดการ์ด ค่านี้สูงเกินจริงเท่าตัว -> แอปปล่อยผ่าน แล้วไปเจอ
#     MISSION_ACK 4 (หน่วยความจำไม่พอ) ตอนอัปโหลดจริงกลางสนาม
#   · ถ้าเปิดการ์ดแล้ว ค่านี้กลับต่ำเกินจริง -> แอปบล็อกภารกิจที่บอร์ดรับไหว
#     (วัดจริงกับบอร์ดคันนี้: ตั้ง 64 kB แล้วอัปโหลดได้เกิน 1312 รายการสบาย)
MISSION_ITEM_BYTES = 15
# เอกสาร ArduPilot: "limited to approximately 650 waypoints"
INTERNAL_MISSION_ITEMS = 650
# BRD_SD_MISSION ตั้งได้สูงสุด 64 kB
MAX_MISSION_ITEMS = (64 * 1024) // MISSION_ITEM_BYTES


def mission_capacity(sd_mission_kb):
    """เก็บได้กี่รายการ เมื่อ BRD_SD_MISSION เป็นค่านี้ (None = ยังไม่รู้)"""
    try:
        kb = float(sd_mission_kb)
    except (TypeError, ValueError):
        return INTERNAL_MISSION_ITEMS
    if kb > 0:
        return min(MAX_MISSION_ITEMS, int(kb * 1024) // MISSION_ITEM_BYTES)
    return INTERNAL_MISSION_ITEMS

# ความเร็วในการ broadcast telemetry (วินาที)
TELEMETRY_INTERVAL = 0.2
