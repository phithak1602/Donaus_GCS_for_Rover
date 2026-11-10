"""สถานะร่วมของทั้งระบบ (telemetry, การเชื่อมต่อ, สถานะภารกิจ)

เก็บไว้ที่เดียวเพื่อไม่ให้มี global กระจายอยู่ทั่วไฟล์เหมือนเวอร์ชันเดิม
"""
import json
import math
import os
import threading
import time

from .config import STATS_FILE

# --- การเชื่อมต่อ MAVLink ---
vehicle = None
vehicle_lock = threading.Lock()

# --- ผู้ใช้ที่ต่อ WebSocket อยู่ ---
connected_clients = set()

# --- ข้อมูล telemetry ที่ broadcast ออกไปทุก 200 ms ---
telemetry_data = {
    "mode": "UNKNOWN",
    "armed": None,   # None = ยังไม่รู้ (ยังไม่ต่อบอร์ด / ยังไม่ได้ HEARTBEAT)
    "battery": 0,
    "speed": 0.0,
    "heading": 0,
    "gpsStatus": "No Fix",
    "gps2Status": "No Fix",
    "sats": 0,
    "sats2": 0,
    "lat": 0,
    "lng": 0,
    # ตำแหน่งมาจากไหน: 'ekf' = ค่าที่ EKF รวม GPS ทุกตัวแล้ว (ถูกต้องที่สุด)
    #                  'gps1' = ค่าดิบจาก GPS ตัวที่ 1 (ใช้เมื่อไม่มี EKF)
    "posSource": None,
    "alt": 0.0,        # ความสูงจากจุดปล่อย (เมตร)
    "altAmsl": 0.0,    # ความสูงจากระดับน้ำทะเล (เมตร)
    "gpsHdop": None,      # HDOP ของ GPS1
    "gpsAccuracy": None,  # ความแม่นยำแนวราบ GPS1 (เมตร) — RTK Fix ควรได้ ~0.02
    "gps2Accuracy": None, # ความแม่นยำแนวราบ GPS2 (เมตร)
    "posAge": None,       # ตำแหน่งล่าสุดเก่าไปกี่วินาที
    "home": None,           # ตำแหน่ง HOME จริงจากบอร์ด ใช้เป็น seq 0 เหมือน Mission Planner
    "currentWaypoint": 0,
    "totalWaypoints": 0,
    "distanceToNext": 0,
    "estimatedTime": "0 นาที",
    "alerts": [],
    "missionProgress": {"type": None, "current": 0, "total": 0},
    # ภารกิจที่อยู่บนบอร์ดจริง (ไม่ใช่แผนที่หน้าเว็บบันทึกไว้) — หน้าสถานะแสดงชุดนี้
    #   known   รู้แน่ว่าบนบอร์ดมีอะไร (อ่านจากบอร์ด หรือเพิ่งอัปโหลดสำเร็จ)
    #   syncing กำลังอ่านจากบอร์ดอยู่ (ทำเองหลังเชื่อมต่อ)
    #   seq     เพิ่มทุกครั้งที่เปลี่ยน — หน้าเว็บใช้รู้ว่าต้องโหลดรายการจุดใหม่
    "boardMission": {"known": False, "syncing": False, "count": 0, "seq": 0, "source": None, "error": None},
    "rtk_injected_bytes": 0,
    "usage_stats": {"distance_m": 0.0, "time_s": 0.0},
}

# --- สถานะโปรโตคอลภารกิจ ---
upload_items = []           # รายการ MissionItem ที่กำลังอัปโหลด (index = seq)
downloaded_items = []       # รายการที่ดาวน์โหลดมาจากรถล่าสุด
# ภารกิจที่เชื่อว่าอยู่ในรถตอนนี้ (index = seq) ใช้คำนวณระยะถึงจุดถัดไป/ETA
# เก็บเป็น dict ธรรมดา {"lat","lng"} เพื่อให้เธรด MAVLink อ่านได้เร็ว
active_mission_items = []
cancel_mission_flag = False
mission_events = {
    "ack": None,
    "requests": {},
    "items": {},
    "count": None,
}

# --- ตัวจัดการงานภารกิจ (อัปโหลด/ดาวน์โหลด) ---
#
# ต้องมีเพราะเดิมทั้งสองงานเป็น background task ลอย ๆ ที่ไม่มีใครถือไว้
# ทำให้ยกเลิกไม่ได้จริง และถ้ากดงานใหม่ทับ งานเก่าจะยังวิ่งอยู่เบื้องหลัง
mission_task = None         # asyncio.Task ของงานที่กำลังทำอยู่
mission_op = None           # 'upload' | 'download' | None

# เพดานจำนวนรายการที่ "บอร์ดบอกเอง" (None = ยังไม่เคยบอก)
#
# บอร์ดจะบอกก็ต่อเมื่อเราส่งเกิน โดยตอบ MISSION_ACK 4 พร้อมข้อความ
# "Only N items are supported"  ค่านี้เชื่อได้มากกว่าสูตรคำนวณจาก BRD_SD_MISSION
board_mission_limit = None
mission_epoch = 0           # เพิ่มทุกครั้งที่เริ่มงานใหม่/ยกเลิก งานเก่าที่ epoch ไม่ตรงต้องหยุดเอง

# --- ACK ของคำสั่ง / พารามิเตอร์ ---
command_acks = {}       # cmd -> เวลาที่ได้ ACK ล่าสุด (0 = ยังไม่ได้)
command_results = {}    # cmd -> MAV_RESULT ของ ACK ล่าสุด
command_labels = {}     # cmd -> ชื่อคำสั่งที่ผู้ใช้กด (มีเฉพาะตอนรอผล) ใช้แจ้งผลครั้งเดียวต่อการกด
command_seq = {}        # cmd -> เลขครั้งที่สั่ง คำสั่งใหม่ชนิดเดียวกันมาแทน งานเก่าเลิกเอง
mode_request_seq = 0    # เหมือน command_seq แต่สำหรับการเปลี่ยนโหมด
param_values = {}
param_events = {}

# --- RTK ---
rtk_task = None

# เวลาที่อัปโหลดภารกิจจบล่าสุด — ใช้เว้นจังหวะก่อนดึงภารกิจกลับ
# (บอร์ดยังเขียนลงที่เก็บไม่เสร็จ ขอรายการตอนนั้นมันจะเงียบ)
last_upload_done_at = 0.0
rtk_running = False
rtcm_seq_id = 0
rtk_error = None          # สาเหตุที่เชื่อม RTK ไม่สำเร็จ ให้หน้าเว็บแสดง
base_station_serial = None
last_svin_ecef = None
current_base_position = None

alert_counter = 0

# ---------------------------------------------------------------------------
# สถิติการใช้งาน
# ---------------------------------------------------------------------------
usage_stats = {
    "distance_m": 0.0,
    "time_s": 0.0,
    "last_lat": None,
    "last_lng": None,
    "last_time": None,
}

if os.path.exists(STATS_FILE):
    try:
        with open(STATS_FILE, "r", encoding="utf-8") as f:
            _saved = json.load(f)
            usage_stats["distance_m"] = _saved.get("distance_m", 0.0)
            usage_stats["time_s"] = _saved.get("time_s", 0.0)
    except Exception as e:  # pragma: no cover
        print(f"Error loading stats.json: {e}")


def save_stats():
    try:
        with open(STATS_FILE, "w", encoding="utf-8") as f:
            json.dump(
                {"distance_m": usage_stats["distance_m"], "time_s": usage_stats["time_s"]}, f
            )
    except Exception as e:  # pragma: no cover
        print(f"Error saving stats.json: {e}")


def haversine(lat1, lon1, lat2, lon2):
    """ระยะทางหน่วยเมตรระหว่างพิกัดสองจุด"""
    R = 6371000
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = (
        math.sin(dlat / 2) ** 2
        + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(dlon / 2) ** 2
    )
    return R * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


# ---------------------------------------------------------------------------
# ภารกิจที่อยู่บนบอร์ดจริง
# ---------------------------------------------------------------------------
board_mission_items = []    # MissionItem ทั้งชุด (seq 0 = HOME) ของภารกิจที่รู้ว่าอยู่บนบอร์ด


def board_points(items=None):
    """จุดที่มีพิกัดของภารกิจ (ไม่นับ HOME seq 0 และคำสั่งที่ไม่มีพิกัด เช่น RTL)"""
    items = board_mission_items if items is None else items
    out = []
    for it in list(items)[1:]:
        lat = getattr(it, "lat", None) if not isinstance(it, dict) else it.get("lat")
        lng = getattr(it, "lng", None) if not isinstance(it, dict) else it.get("lng")
        if lat or lng:
            out.append({"lat": lat, "lng": lng})
    return out


def _board_state(**kw):
    prev = telemetry_data.get("boardMission") or {}
    nxt = {"known": False, "syncing": False, "count": 0, "seq": prev.get("seq", 0) + 1,
           "source": None, "error": None}
    nxt.update(kw)
    telemetry_data["boardMission"] = nxt


def set_board_mission(items, source):
    """รู้แน่แล้วว่าบนบอร์ดมีภารกิจชุดนี้ (ดึงมาเอง หรืออัปโหลดสำเร็จ)"""
    global board_mission_items
    board_mission_items = list(items or [])
    _board_state(known=True, count=len(board_points()), source=source)


def forget_board_mission(error=None):
    """ไม่รู้แล้วว่าบนบอร์ดมีอะไร (กำลังเขียนทับ / อัปโหลดไม่จบ / ตัดการเชื่อมต่อ / อ่านไม่สำเร็จ)"""
    global board_mission_items
    board_mission_items = []
    _board_state(error=error)


def mark_board_syncing(on):
    bm = dict(telemetry_data.get("boardMission") or {})
    bm["syncing"] = bool(on)
    if on:
        bm["error"] = None
    telemetry_data["boardMission"] = bm


def add_alert(text, severity=4, cmd=None):
    """เพิ่มข้อความแจ้งเตือนเข้าคิวที่ frontend อ่านผ่าน WebSocket

    cmd  ชื่อคำสั่งที่ข้อความนี้เป็น "ผล" ของมัน (ค่าเดียวกับที่ API ตอบกลับตอนกด)
         หน้าเว็บใช้จับคู่ผลกับปุ่มที่กด โดยไม่ต้องเทียบเวลา (นาฬิกา Pi กับมือถือ
         อาจไม่ตรงกัน โดยเฉพาะตอนเป็นฮอตสปอตที่ไม่มีอินเทอร์เน็ตให้ตั้งเวลา)
    """
    global alert_counter
    alert_counter += 1
    alerts = telemetry_data.setdefault("alerts", [])
    item = {
        "id": alert_counter,
        "timestamp": time.time(),
        "severity": severity,
        "text": text,
    }
    if cmd:
        item["cmd"] = cmd
    alerts.append(item)
    if len(alerts) > 50:
        alerts.pop(0)
