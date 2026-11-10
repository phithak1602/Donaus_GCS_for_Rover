"""การเชื่อมต่อ MAVLink และเธรดรับข้อความ

แยกออกมาจาก main.py เดิมเพื่อให้ตรรกะภารกิจ (mission.py) อ่านง่ายขึ้น
"""
import math
import os
import sys
import threading
import re
import time

from pymavlink import mavutil

from . import state
from .state import telemetry_data, usage_stats, save_stats, haversine, add_alert

# เปิด log ข้อความ MAVLink ที่เข้ามา (ทำให้ช้าบน Windows console จึงปิดไว้)
DEBUG_RX = os.environ.get("GCS_DEBUG_RX", "").strip() not in ("", "0", "false", "False")

_QUIET_TYPES = {
    "HEARTBEAT",
    "SYS_STATUS",
    "GPS_RAW_INT",
    "GLOBAL_POSITION_INT",
    "VFR_HUD",
    "ATTITUDE",
    "BATTERY_STATUS",
    "PARAM_VALUE",
}

# อัตราการส่ง telemetry ตามความเร็วลิงก์ (stream, hz)
_SLOW_STREAMS = (
    (mavutil.mavlink.MAV_DATA_STREAM_EXTENDED_STATUS, 1),
    (mavutil.mavlink.MAV_DATA_STREAM_EXTRA1, 3),
    (mavutil.mavlink.MAV_DATA_STREAM_EXTRA2, 2),
    (mavutil.mavlink.MAV_DATA_STREAM_POSITION, 2),
    (mavutil.mavlink.MAV_DATA_STREAM_RC_CHANNELS, 1),
)


def request_streams(rate_scale=1):
    """ขอ/หยุด data stream  rate_scale=0 คือหยุดทั้งหมด"""
    v = state.vehicle
    if v is None:
        return
    for stream, hz in _SLOW_STREAMS:
        v.mav.request_data_stream_send(
            v.target_system, v.target_component, stream, int(hz * rate_scale), 1 if rate_scale else 0
        )


def pause_streams():
    """หยุด telemetry ชั่วคราว ป้องกันชนกับแพ็กเก็ตภารกิจบนวิทยุ 57600 baud"""
    v = state.vehicle
    if v is None:
        return
    v.mav.request_data_stream_send(
        v.target_system, v.target_component, mavutil.mavlink.MAV_DATA_STREAM_ALL, 0, 0
    )
    request_streams(0)


def resume_streams():
    request_streams(1)


# ความหมายของ MAV_RESULT ที่ผู้ใช้อ่านเข้าใจ
_RESULT_TEXT = {
    1: "บอร์ดยังทำไม่ได้ตอนนี้",
    2: "บอร์ดไม่อนุญาต",
    3: "บอร์ดไม่รองรับคำสั่งนี้",
    4: "บอร์ดทำไม่สำเร็จ",
    6: "ถูกยกเลิก",
}


def _report_command_ack(cmd, result):
    """แจ้งผลคำสั่งที่ผู้ใช้กด — ครั้งเดียวต่อการกด

    เดิมแจ้งทุก ACK ที่เข้ามา ผลคือ
      * "ACK: Command 410 Accepted" ขึ้นทุกครั้งที่เชื่อมต่อ (เป็นคำสั่งขอตำแหน่ง HOME
        ที่ระบบส่งเอง ผู้ใช้ไม่ได้กด)
      * กด ARM ครั้งเดียวขึ้น Accepted สองบรรทัด เพราะเราส่งซ้ำเผื่อแพ็กเก็ตหาย
        แล้วบอร์ดตอบทุกครั้ง
    ตอนนี้แจ้งเฉพาะคำสั่งที่มีป้ายชื่อ (ผู้ใช้กดเอง) และลบป้ายทิ้งทันทีที่แจ้งแล้ว
    """
    if result == mavutil.mavlink.MAV_RESULT_IN_PROGRESS:
        return  # ยังไม่จบ รอคำตอบสุดท้าย
    label = state.command_labels.pop(cmd, None)
    if not label:
        return
    if result == mavutil.mavlink.MAV_RESULT_ACCEPTED:
        add_alert(f"บอร์ดรับคำสั่ง {label} แล้ว", 6, cmd=label)
        return
    reason = _RESULT_TEXT.get(result, f"รหัส {result}")
    extra = ""
    if cmd == mavutil.mavlink.MAV_CMD_COMPONENT_ARM_DISARM and label == "ARM":
        extra = " — ดูสาเหตุจากข้อความ PreArm ในหน้าตั้งค่า › ข้อความระบบ"
    # คำสั่งหยุด (DISARM / HOLD) ถูกปฏิเสธ = วิกฤติ
    stop = label in ("DISARM", "เปลี่ยนโหมดเป็น HOLD")
    add_alert(f"บอร์ดปฏิเสธคำสั่ง {label}: {reason} (รหัส {result}){extra}", 2 if stop else 3, cmd=label)


def _update_mission_progress():
    """คำนวณระยะถึงจุดถัดไปและเวลาที่เหลือ

    เวอร์ชันเดิมประกาศ distanceToNext / estimatedTime ไว้ใน telemetry_data
    แต่ไม่เคยอัปเดตเลย หน้าสถานะจึงแสดง 0 m / 0 นาที ตลอดเวลา
    """
    items = state.active_mission_items
    seq = telemetry_data.get("currentWaypoint") or 0
    lat = telemetry_data.get("lat") or 0
    lng = telemetry_data.get("lng") or 0

    if not items or lat == 0 or lng == 0 or not (0 <= seq < len(items)):
        telemetry_data["distanceToNext"] = 0
        telemetry_data["estimatedTime"] = "0 นาที"
        return

    target = items[seq]
    if not target.get("lat") and not target.get("lng"):
        telemetry_data["distanceToNext"] = 0
        return

    dist_next = haversine(lat, lng, target["lat"], target["lng"])
    telemetry_data["distanceToNext"] = round(dist_next, 1)

    # ระยะที่เหลือ = ระยะถึงจุดถัดไป + ผลรวมของขาที่ยังไม่ได้วิ่ง
    remaining = dist_next
    for i in range(seq, len(items) - 1):
        a, b = items[i], items[i + 1]
        if (a.get("lat") or a.get("lng")) and (b.get("lat") or b.get("lng")):
            remaining += haversine(a["lat"], a["lng"], b["lat"], b["lng"])

    # ใช้ความเร็วจริงถ้ากำลังวิ่งอยู่ ไม่งั้นใช้ WP_SPEED / ค่าประมาณ
    speed = telemetry_data.get("speed") or 0
    if speed < 0.15:
        speed = state.param_values.get("WP_SPEED") or state.param_values.get("CRUISE_SPEED") or 1.0
    if speed <= 0:
        speed = 1.0

    eta_s = remaining / speed
    if eta_s >= 3600:
        telemetry_data["estimatedTime"] = f"{int(eta_s // 3600)} ชม. {int((eta_s % 3600) // 60)} นาที"
    else:
        telemetry_data["estimatedTime"] = f"{int(eta_s // 60)} นาที {int(eta_s % 60)} วิ."


FIX_TYPE_NAMES = {2: "2D Fix", 3: "3D Fix", 4: "DGPS", 5: "RTK Float", 6: "RTK Fix"}
INT32_MAX = 2147483647

# เวลาที่ได้รับ GLOBAL_POSITION_INT ล่าสุด ใช้ตัดสินว่าจะยอมให้ GPS_RAW_INT
# มาเขียนทับตำแหน่งไหม (เหมือนตัวแปร useLocation ของ Mission Planner)
_last_global_pos = 0.0
# เคยได้ตำแหน่งจาก EKF ในการเชื่อมต่อครั้งนี้แล้วหรือยัง
#
# ต้อง "ล็อก" ไว้ ไม่ใช่ใช้ timeout
# --------------------------------
# ถ้าใช้ timeout แล้ววิทยุติดขัดจน GLOBAL_POSITION_INT มาช้ากว่าเกณฑ์
# ระบบจะสลับไปใช้ตำแหน่งดิบของ GPS1 ทันที ทำให้หมุดบนแผนที่ "กระโดด"
# หลายเมตรไปมา = ดูเหมือน GPS ไม่เสถียรทั้งที่ RTK ยัง fix อยู่
# Mission Planner ก็ล็อกแบบนี้ (ตัวแปร useLocation ไม่ถูกรีเซ็ตเมื่อข้อความขาดหาย)
_ekf_seen = False


def _valid_coord(lat_raw, lon_raw):
    """พิกัดดิบใช้ได้ไหม (0,0 = ยังไม่ fix, INT32_MAX = ค่าว่างของ MAVLink)"""
    if lat_raw in (0, INT32_MAX) and lon_raw in (0, INT32_MAX):
        return False
    return lat_raw != INT32_MAX and lon_raw != INT32_MAX


def _track_position(lat, lng):
    """บันทึกตำแหน่ง + สะสมระยะทาง/เวลาใช้งาน"""
    telemetry_data["lat"] = lat
    telemetry_data["lng"] = lng

    now = time.time()
    moving = telemetry_data["armed"] and telemetry_data["mode"] == "AUTO" and telemetry_data["speed"] > 0.1
    if moving:
        if usage_stats["last_time"] is not None:
            dt = now - usage_stats["last_time"]
            if 0 < dt < 10:
                usage_stats["time_s"] += dt
        if usage_stats["last_lat"] is not None:
            dist = haversine(usage_stats["last_lat"], usage_stats["last_lng"], lat, lng)
            if 0.1 < dist < 50:
                usage_stats["distance_m"] += dist

    usage_stats["last_lat"] = lat
    usage_stats["last_lng"] = lng
    usage_stats["last_time"] = now
    telemetry_data["usage_stats"]["distance_m"] = usage_stats["distance_m"]
    telemetry_data["usage_stats"]["time_s"] = usage_stats["time_s"]


def position_age():
    """ตำแหน่งล่าสุดเก่าไปกี่วินาทีแล้ว"""
    if _last_global_pos <= 0:
        return None
    return round(time.time() - _last_global_pos, 1)


def _handle_global_position(msg):
    """ตำแหน่งหลักของรถ — ค่าที่ EKF รวมมาแล้ว

    ทำไมต้องใช้ตัวนี้ ไม่ใช่ GPS_RAW_INT
    ------------------------------------
    GPS_RAW_INT คือค่าดิบจาก "เครื่องรับ GPS ตัวที่ 1" เท่านั้น
    ส่วน GLOBAL_POSITION_INT คือผลลัพธ์ที่ EKF รวมข้อมูลจาก GPS ทุกตัว
    (รวมตัวที่เป็น RTK) เข้ากับ IMU แล้ว ซึ่งเป็นตำแหน่งที่ตัวรถใช้นำทางจริง

    ในชุดนี้ GPS1 คือ M10 (ไม่ใช่ RTK) และ GPS2 คือตัว RTK
    เวอร์ชันเดิมอ่านตำแหน่งจาก GPS_RAW_INT จึงแสดง "ตำแหน่งจากตัวที่ไม่ใช่ RTK"
    ทั้งที่ต่อ RTK แล้ว -> ตำแหน่งบนแผนที่คลาดเคลื่อนหลายเมตร

    Mission Planner ทำแบบเดียวกันนี้
    (ExtLibs/ArduPilot/CurrentState.cs: ใช้ GLOBAL_POSITION_INT ก่อน
     แล้วค่อย fallback ไป GPS_RAW_INT เมื่อ useLocation เป็น false)
    """
    global _last_global_pos, _ekf_seen

    if not _valid_coord(msg.lat, msg.lon):
        return

    _last_global_pos = time.time()
    _ekf_seen = True
    telemetry_data["posSource"] = "ekf"
    telemetry_data["posAge"] = 0.0
    telemetry_data["alt"] = round(msg.relative_alt / 1000.0, 2)   # สูงจากจุดปล่อย
    telemetry_data["altAmsl"] = round(msg.alt / 1000.0, 2)        # สูงจากระดับน้ำทะเล

    # hdg เป็นหน่วย 0.01 องศา (65535 = ไม่มีข้อมูล) ละเอียดกว่า VFR_HUD ที่เป็นองศาเต็ม
    if msg.hdg != 65535:
        telemetry_data["heading"] = round(msg.hdg / 100.0, 1)

    _track_position(msg.lat / 1e7, msg.lon / 1e7)


def _handle_gps_raw(msg):
    """ข้อมูลของเครื่องรับ GPS ตัวที่ 1

    ใช้เป็นแหล่งตำแหน่ง "สำรอง" เท่านั้น เมื่อไม่มี GLOBAL_POSITION_INT
    ส่วนสถานะ fix / จำนวนดาวเทียม / HDOP ใช้จากตัวนี้เสมอ
    """
    telemetry_data["sats"] = msg.satellites_visible
    telemetry_data["gpsStatus"] = FIX_TYPE_NAMES.get(msg.fix_type, "No Fix")

    # eph หน่วย cm -> HDOP (65535 = ไม่มีข้อมูล)
    if getattr(msg, "eph", 65535) != 65535:
        telemetry_data["gpsHdop"] = round(msg.eph / 100.0, 2)

    # h_acc = ความแม่นยำแนวราบหน่วยมิลลิเมตร — ตัวชี้วัดคุณภาพ RTK ที่ตรงที่สุด
    # RTK Fix ควรได้ราว 20 มม. / RTK Float ราว 200-500 มม. / 3D Fix เกิน 1500 มม.
    h_acc = getattr(msg, "h_acc", 0)
    telemetry_data["gpsAccuracy"] = round(h_acc / 1000.0, 3) if 0 < h_acc < 4294967295 else None

    if not _valid_coord(msg.lat, msg.lon):
        return

    # เคยได้ตำแหน่งจาก EKF แล้ว ห้ามใช้ค่าดิบของ GPS1 เขียนทับเด็ดขาด
    # ไม่งั้นหมุดจะกระโดดไปมาเวลาวิทยุติดขัด
    if _ekf_seen:
        return

    telemetry_data["posSource"] = "gps1"
    _track_position(msg.lat / 1e7, msg.lon / 1e7)


def to_deg_e7(deg, limit):
    """แปลงองศาเป็น degE7 อย่างปลอดภัย คืน None ถ้าใช้ไม่ได้

    MISSION_ITEM_INT เก็บพิกัดเป็น int32 ถ้าปล่อยให้ NaN / Infinity /
    ค่าเกินขอบเขตโลกหลุดไปถึง struct.pack จะได้ ValueError หรือ OverflowError
    เธรด MAVLink มี except ครอบไว้จึงไม่ตาย แต่ผลคือเราตอบ MISSION_REQUEST
    ไม่ได้เลยสักครั้ง บอร์ดขอซ้ำไปเรื่อย ๆ แล้วการอัปโหลดค้างเงียบ ๆ
    โดยผู้ใช้ไม่รู้สาเหตุ
    """
    try:
        v = float(deg)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(v) or abs(v) > limit:
        return None
    return int(round(v * 1e7))


"""ตัวเลขเดียวที่เชื่อได้จริงเรื่องเพดานภารกิจ คือเลขที่บอร์ดบอกเอง

สูตร BRD_SD_MISSION x 1024 / 15 เป็นแค่ค่าประมาณ ของจริงน้อยกว่าได้
    วัดกับบอร์ดคันนี้: ตั้ง BRD_SD_MISSION = 64 (ควรได้ 4369 รายการ)
    แต่พอส่ง 4369 จริง บอร์ดตอบ "Only 2184 items are supported" (= 32 kB)
    แปลว่าจองหน่วยความจำได้แค่ครึ่งเดียวของที่สั่ง

บอร์ดบอกเลขนี้ตอนที่เราส่งเกินเท่านั้น จึงต้องคว้าเก็บไว้ทันทีที่เห็น
แล้วใช้เป็นเพดานจริงต่อจากนั้น จะได้ไม่ต้องให้ผู้ใช้ไปชนกำแพงซ้ำอีก
"""
_MISSION_LIMIT_RE = re.compile(r"Only\s+(\d+)\s+items? are supported", re.I)


def _catch_mission_limit(text):
    m = _MISSION_LIMIT_RE.search(text or "")
    if not m:
        return
    try:
        state.board_mission_limit = int(m.group(1))
    except ValueError:
        return
    print(f"[Mission] บอร์ดแจ้งเพดานจริง {state.board_mission_limit} รายการ")


def _send_mission_item(seq):
    """ตอบกลับ MISSION_REQUEST ด้วยรายการที่เก็บไว้ทั้งดุ้น

    เวอร์ชันเดิม hardcode frame=GLOBAL_INT, command=WAYPOINT, params=0, alt=0
    ทำให้ภารกิจที่บอร์ดได้รับไม่เหมือนที่ Mission Planner ส่ง  ตอนนี้ส่งค่าจริง
    ทุกฟิลด์ (frame / command / p1..p4 / alt) ตามที่ frontend สร้างไว้
    """
    # หยุดป้อนข้อมูลทันทีเมื่อถูกยกเลิก ไม่งั้นบอร์ดจะรับภารกิจต่อจนจบ
    # ทั้งที่ผู้ใช้กดยกเลิกไปแล้ว (นี่คือสาเหตุที่ "กดยกเลิกแล้วไม่หยุดจริง")
    if state.cancel_mission_flag or state.mission_op != "upload":
        return

    items = state.upload_items
    if not items or not (0 <= seq < len(items)):
        return
    it = items[seq]
    v = state.vehicle
    if v is None:
        return

    lat_e7 = to_deg_e7(it.lat, 90.0)
    lng_e7 = to_deg_e7(it.lng, 180.0)
    if lat_e7 is None or lng_e7 is None:
        # ไม่ควรมาถึงตรงนี้ เพราะตรวจตั้งแต่ก่อนเริ่มอัปโหลดแล้ว
        # แต่กันไว้อีกชั้น ไม่ให้ค่าพังหลุดลงพอร์ต
        print(f"[Mission] ข้ามจุด {seq}: พิกัดไม่ถูกต้อง ({it.lat!r}, {it.lng!r})")
        return

    def _f(x):
        try:
            x = float(x)
        except (TypeError, ValueError):
            return 0.0
        return x if math.isfinite(x) else 0.0

    v.mav.mission_item_int_send(
        v.target_system,
        v.target_component,
        seq,
        int(it.frame),
        int(it.command),
        int(it.current),
        int(it.autocontinue),
        _f(it.p1),
        _f(it.p2),
        _f(it.p3),
        _f(it.p4),
        lat_e7,
        lng_e7,
        _f(it.alt),
    )


# นับข้อผิดพลาดติดกันในเธรดอ่าน — ใช้จำกัดการพิมพ์และถอยจังหวะ
_rx_error_count = 0
_rx_error_logged_at = 0.0

# อ่านพอร์ตพังติดกันกี่ครั้งถึงถือว่า "พอร์ตตายแล้ว" (~0.3 วินาที)
# ข้อผิดพลาดครั้งเดียวที่สลับกับการอ่านสำเร็จจะถูกนับใหม่ทุกครั้ง จึงไม่เตือนพร่ำเพรื่อ
PORT_DEAD_ERRORS = 20
_port_read_dead = False


def port_read_dead():
    """พอร์ตของบอร์ดอ่านไม่ได้แล้วหรือเปล่า (สาย USB หลุด / เครื่องพักแล้วพอร์ตหาย)

    ต่างจาก linkAlive=false ที่แปลว่า "พอร์ตยังดี แต่ไม่ได้ยินเสียงรถ" (วิทยุขาด/รถดับ)
    อันนี้คือพอร์ตฝั่งเราเองใช้ไม่ได้ ต้องตัดการเชื่อมต่อแล้วต่อใหม่เท่านั้น
    """
    return _port_read_dead and state.vehicle is not None


def _reset_port_health():
    global _rx_error_count, _port_read_dead
    _rx_error_count = 0
    _port_read_dead = False


def mavlink_thread():
    """เธรดหลักที่อ่านข้อความ MAVLink ตลอดเวลา"""
    global _rx_error_count, _rx_error_logged_at, _last_heartbeat, _port_read_dead
    last_stats_save = time.time()
    print("Starting MAVLink listener thread...")

    while True:
        with state.vehicle_lock:
            v = state.vehicle

        if v is None:
            time.sleep(0.5)
            continue

        try:
            with state.vehicle_lock:
                msg = v.recv_match(blocking=False)

            if not msg:
                time.sleep(0.005)
                continue

            mtype = msg.get_type()
            # การพิมพ์ลง console ของ Windows ช้ามากและถือ GIL ระหว่างเขียน
            # ถ้าพิมพ์ทุกข้อความที่เข้ามาจะหน่วงทั้งโปรแกรม จึงปิดไว้เป็นค่าเริ่มต้น
            # เปิดดูได้ด้วย  set GCS_DEBUG_RX=1  ก่อนรัน
            if DEBUG_RX and mtype not in _QUIET_TYPES:
                print(f"RX: {mtype}")
                sys.stdout.flush()

            if mtype == "STATUSTEXT":
                print(f"[{time.strftime('%H:%M:%S')}] STATUSTEXT: {msg.text}")
                add_alert(msg.text, msg.severity)
                _catch_mission_limit(msg.text)

            elif mtype == "COMMAND_ACK":
                print(f"[{time.strftime('%H:%M:%S')}] COMMAND_ACK: cmd={msg.command} result={msg.result}")
                state.command_acks[msg.command] = time.time()
                state.command_results[msg.command] = msg.result
                _report_command_ack(msg.command, msg.result)

            elif mtype == "HEARTBEAT":
                if state.vehicle is not v:
                    # ถูกตัดการเชื่อมต่อระหว่างที่ข้อความนี้กำลังถูกประมวลผล
                    # ห้ามเขียนสถานะ ARM/โหมดทับค่าที่ disconnect() เพิ่งล้างไว้
                    continue
                # ใช้ดูว่าลิงก์ยังมีชีวิตอยู่จริงไหม ไม่ใช่แค่ดองเกิลยังเสียบอยู่
                _last_heartbeat = time.time()
                telemetry_data["mode"] = mavutil.mode_string_v10(msg)
                telemetry_data["armed"] = (
                    msg.base_mode & mavutil.mavlink.MAV_MODE_FLAG_SAFETY_ARMED
                ) != 0

            elif mtype == "SYS_STATUS":
                telemetry_data["battery"] = msg.battery_remaining if msg.battery_remaining != -1 else 0

            elif mtype == "VFR_HUD":
                telemetry_data["speed"] = round(msg.groundspeed, 2)
                telemetry_data["heading"] = msg.heading

            elif mtype == "SYSTEM_TIME":
                pass  # ไม่ใช้ แต่กันไม่ให้ไปเข้า log

            elif mtype == "GLOBAL_POSITION_INT":
                # ตำแหน่งหลักที่ใช้แสดงบนแผนที่ (EKF รวม GPS ทุกตัว + IMU)
                _handle_global_position(msg)
                _update_mission_progress()

            elif mtype == "GPS_RAW_INT":
                _handle_gps_raw(msg)
                _update_mission_progress()
                if time.time() - last_stats_save > 10:
                    save_stats()
                    last_stats_save = time.time()

            elif mtype == "GPS2_RAW":
                telemetry_data["sats2"] = msg.satellites_visible
                telemetry_data["gps2Status"] = FIX_TYPE_NAMES.get(msg.fix_type, "No Fix")
                h2 = getattr(msg, "h_acc", 0)
                telemetry_data["gps2Accuracy"] = (
                    round(h2 / 1000.0, 3) if 0 < h2 < 4294967295 else None
                )

            elif mtype == "HOME_POSITION":
                # ใช้เป็น seq 0 ตอนสร้างภารกิจ เหมือนที่ Mission Planner ใช้ TXT_homelat/lng/alt
                telemetry_data["home"] = {
                    "lat": msg.latitude / 1e7,
                    "lng": msg.longitude / 1e7,
                    "alt": msg.altitude / 1000.0,
                }

            elif mtype in ("MISSION_REQUEST", "MISSION_REQUEST_INT"):
                """
                รับเฉพาะคำขอของงานอัปโหลดที่กำลังทำอยู่จริง

                บอร์ดที่ถูกยกเลิกกลางคันยังส่งคำขอค้างตามมาอีกพักใหญ่
                ถ้าเก็บมันเข้าไปด้วย ตัวนับความคืบหน้าจะกระโดดไปที่ seq เก่า
                แล้วงานใหม่จะดันมันขึ้นไม่ได้เลย (ใช้ max) ตัวเฝ้าดูจึงคิดว่า
                "หยุดนิ่ง" แล้วล้มงานที่กำลังไปได้ดีทิ้ง

                วัดกับบอร์ดจริง 346 จุด: อัปโหลดรอบสองเด้งไป 270/346 ตั้งแต่
                วินาทีที่ 1.3 แล้วล้มเหลวที่ 37.9 วินาทีทั้งที่ลิงก์ปกติดี
                """
                if (
                    state.mission_op == "upload"
                    and not state.cancel_mission_flag
                    and state.upload_items
                    and 0 <= msg.seq < len(state.upload_items)
                ):
                    state.mission_events["requests"][msg.seq] = time.time()
                    prog = telemetry_data["missionProgress"]
                    if prog.get("type") == "upload":
                        prog["current"] = max(prog.get("current", 0), msg.seq)
                    with state.vehicle_lock:
                        _send_mission_item(msg.seq)

            elif mtype == "RADIO_STATUS":
                """
                คุณภาพลิงก์วิทยุจริง ๆ — heartbeat บอกไม่หมด

                heartbeat เป็นแพ็กเก็ตเล็กวินาทีละครั้ง ผ่านได้แม้ลิงก์จะแย่
                แต่การโอนภารกิจยิงต่อเนื่องเป็นร้อยแพ็กเก็ต ต้องดูค่าพวกนี้

                    rssi/remrssi  ความแรงที่ฝั่งเรา/ฝั่งรถได้ยิน (ยิ่งมากยิ่งดี)
                    noise         สัญญาณรบกวน  ต่างกับ rssi ยิ่งมากยิ่งดี
                    txbuf         บัฟเฟอร์ส่งที่ยังว่าง เป็น % (ต่ำ = วิทยุตามไม่ทัน)
                    rxerrors      แพ็กเก็ตที่รับมาแล้วเสีย
                """
                telemetry_data["radio"] = {
                    "rssi": msg.rssi,
                    "remrssi": msg.remrssi,
                    "noise": msg.noise,
                    "remnoise": msg.remnoise,
                    "txbuf": msg.txbuf,
                    "rxerrors": msg.rxerrors,
                    "fixed": msg.fixed,
                }

            elif mtype == "MISSION_ACK":
                print(f"Got MISSION_ACK: {msg.type}")
                state.mission_events["ack"] = msg.type

            elif mtype == "MISSION_COUNT":
                print(f"Got MISSION_COUNT: {msg.count}")
                state.mission_events["count"] = msg.count
                # นับเฉพาะ waypoint จริง ไม่รวม HOME (seq 0)
                telemetry_data["totalWaypoints"] = max(0, msg.count - 1)

            elif mtype in ("MISSION_ITEM_INT", "MISSION_ITEM"):
                state.mission_events["items"][msg.seq] = msg

            elif mtype == "MISSION_CURRENT":
                telemetry_data["currentWaypoint"] = msg.seq

            elif mtype == "PARAM_VALUE":
                name = msg.param_id
                if isinstance(name, bytes):
                    name = name.decode("utf-8", errors="ignore")
                name = name.strip("\x00")
                state.param_values[name] = msg.param_value
                state.param_events[name] = time.time()

        except Exception as e:  # pragma: no cover
            """
            อุปกรณ์ถูกถอด = ข้อผิดพลาดเดิมซ้ำ ๆ ที่ความเร็วเต็มลูป

            เดิมพิมพ์ทุกครั้งแล้วนอน 10 ms ผลคือคอนโซล Windows ถูกยิงวินาทีละ
            ร้อยบรรทัด ซึ่งช้ามากและถือ GIL ระหว่างเขียน ทั้งโปรแกรมจึงหน่วงตาม
            (เป็นเหตุผลเดียวกับที่ปิด DEBUG_RX ไว้เป็นค่าเริ่มต้น)

            พิมพ์ครั้งแรกและทุก 5 วินาทีก็พอ แล้วถอยจังหวะให้ยาวขึ้นเมื่อพังต่อเนื่อง
            """
            _rx_error_count += 1
            now = time.time()
            if now - _rx_error_logged_at > 5.0:
                _rx_error_logged_at = now
                print(f"Exception in MAVLink thread ({_rx_error_count} ครั้ง): {e}")
            # อ่านพอร์ตพังติดกัน = พอร์ตตายแล้ว ต้องบอกผู้ใช้ตรง ๆ ครั้งเดียว
            # เดิมเงียบ ผู้ใช้เห็นแต่ "NTRIP ขาด" วนไปมา ซึ่งชี้ผิดที่
            # (SerialException ของ pyserial เป็นลูกของ OSError)
            if (_rx_error_count >= PORT_DEAD_ERRORS and not _port_read_dead
                    and isinstance(e, OSError) and state.vehicle is v):
                _port_read_dead = True
                print(f"[MAVLink] พอร์ตของบอร์ดอ่านไม่ได้แล้ว: {e}")
                add_alert(
                    "อ่านข้อมูลจากพอร์ตของบอร์ดไม่ได้แล้ว (สาย USB/วิทยุหลุด หรือคอมพิวเตอร์เข้าโหมดพัก)"
                    " — กดตัดการเชื่อมต่อ แล้วเชื่อมต่อใหม่",
                    2,
                )
            # พังติดกันเกิน 50 ครั้ง = อุปกรณ์น่าจะหลุดจริง ถอยให้ยาวขึ้น
            time.sleep(0.2 if _rx_error_count > 50 else 0.01)
        else:
            _rx_error_count = 0
            if _port_read_dead:
                # พอร์ตกลับมาอ่านได้เอง (เช่นสายหลวมแล้วแน่นกลับ)
                _port_read_dead = False
                add_alert("พอร์ตของบอร์ดกลับมาอ่านได้แล้ว", 5)


def heartbeat_age():
    """วินาทีนับจาก HEARTBEAT ล่าสุด (None = ยังไม่เคยได้รับเลย)

    ทำไมต้องมี
    ---------
    เดิมหน้าเว็บดูแค่ ``state.vehicle is not None`` ซึ่งบอกแค่ว่า "เปิดพอร์ตไว้"
    ถ้าวิทยุขาดหรือรถดับ แต่ดองเกิล USB ฝั่งเรายังเสียบอยู่ หน้าเว็บจะขึ้น
    Online ต่อไปเรื่อย ๆ ทั้งที่สั่งอะไรไม่ได้เลย

    ArduPilot ส่ง HEARTBEAT ทุก 1 วินาที ถ้าเงียบเกิน 3 วินาทีแปลว่าลิงก์มีปัญหา
    """
    if state.vehicle is None or _last_heartbeat == 0.0:
        return None
    return round(time.time() - _last_heartbeat, 1)


def link_alive(max_age=3.0):
    """ลิงก์ยังใช้งานได้จริงไหม"""
    age = heartbeat_age()
    return age is not None and age <= max_age


def port_write_dead():
    """พอร์ตอยู่ในสถานะ 'เขียนไม่ได้' หรือเปล่า

    pymavlink ตั้ง portdead = True เมื่อ port.write() โยน exception
    (เช่น SerialTimeoutException เพราะบัฟเฟอร์เต็มจนชน write_timeout)
    แล้ว **คืน -1 เฉย ๆ ไม่โยนต่อ** แพ็กเก็ตนั้นจึงหายไปโดยไม่มีใครรู้
    เป็นที่มาของอาการ "อัปโหลดล้มเหลว / สั่งอะไรไม่ติด" ทั้งที่ดูเหมือนต่ออยู่

    ต้องเปิดเผยค่านี้ออกไป ไม่ให้ระบบล้มเหลวแบบเงียบ ๆ
    """
    v = state.vehicle
    return bool(getattr(v, "portdead", False)) if v is not None else False


def clear_port_write_dead():
    v = state.vehicle
    if v is not None and hasattr(v, "portdead"):
        try:
            v.portdead = False
        except Exception:
            pass


# เวลาที่ได้รับ HEARTBEAT ล่าสุด — ตัวชี้วัดว่าลิงก์ยังมีชีวิตอยู่จริง
_last_heartbeat = 0.0

# สถิติการเขียนพอร์ต — ต้องเปิดเผยออกไป ไม่ให้ล้มเหลวเงียบ ๆ
write_stats = {"ok": 0, "retried": 0, "failed": 0, "lastError": None, "lastErrorAt": 0.0}


def reset_write_stats():
    write_stats.update({"ok": 0, "retried": 0, "failed": 0,
                        "lastError": None, "lastErrorAt": 0.0})


def _instrument_port(conn, retries=3, gap=0.05):
    """ห่อ port.write เพื่อบันทึกสาเหตุจริง และลองซ้ำก่อนยอมแพ้

    ทำไมต้องทำ
    ----------
    pymavlink จับ exception ของ write ทั้งหมดไว้ในที่เดียว

        def write(self, buf):
            try:
                return self.port.write(bytes(buf))
            except Exception:
                if not self.portdead:
                    print("Device %s is dead" % self.device)
                self.portdead = True
                return -1            # <-- ทิ้งแพ็กเก็ตเงียบ ๆ ไม่โยนต่อ

    ผลคือแพ็กเก็ตหายโดยไม่มีใครรู้ ผู้เรียกนึกว่าส่งไปแล้วจึงนั่งรอคำตอบ
    ที่ไม่มีวันมา (log จริง: MISSION_COUNT ลองซ้ำ 5 ครั้งแล้วเงียบ)
    และ "Device X is dead" ก็ไม่บอกด้วยว่าเกิดจากอะไร

    ตัวห่อนี้จึงบันทึกชนิดและข้อความของ exception จริง แล้วลองซ้ำสั้น ๆ
    ก่อนปล่อยให้ pymavlink จัดการต่อ
    """
    port = getattr(conn, "port", None)
    if port is None or not callable(getattr(port, "write", None)):
        return
    if getattr(port, "_gcs_wrapped", False):
        return

    original = port.write

    def write(data):
        last = None
        for attempt in range(retries):
            try:
                n = original(data)
                write_stats["ok"] += 1
                return n
            except Exception as e:
                last = e
                write_stats["lastError"] = f"{type(e).__name__}: {e}"
                write_stats["lastErrorAt"] = time.time()
                if attempt == 0:
                    print(f"[MAVLink] เขียนพอร์ตไม่สำเร็จ: {write_stats['lastError']} — ลองใหม่")
                    sys.stdout.flush()
                write_stats["retried"] += 1
                time.sleep(gap)
        write_stats["failed"] += 1
        raise last

    port.write = write
    try:
        port._gcs_wrapped = True
    except Exception:
        pass


# เวลารอสูงสุดของการเขียนพอร์ต (วินาที)
#
# ประวัติของค่านี้ — สำคัญ อย่าลดลงโดยไม่อ่านให้จบ
# ---------------------------------------------------------------
# เดิม pyserial ใช้ None = รอไม่มีวันหมดเวลา ซึ่งอันตรายตอนที่ยังเขียนพอร์ต
# จาก event loop เพราะทั้งเซิร์ฟเวอร์จะค้างตาม จึงเคยตั้งไว้ที่ 2.0
#
# แต่ 2.0 กลับสร้างปัญหาที่แย่กว่า: เมื่อวิทยุรับข้อมูลช้า (ขาลงกำลังอัดเต็ม
# ช่อง ทำให้ขาขึ้นแทบไม่ได้เวลาออกอากาศ) การเขียนจะชน timeout แล้ว
# pymavlink จะ **ทิ้งแพ็กเก็ตนั้นเงียบ ๆ** (พิมพ์ "Device X is dead" แล้วคืน -1)
# ผลคือ MISSION_COUNT / คำขอพารามิเตอร์ / คำสั่ง arm หายไปโดยไม่มีใครรู้
# ผู้เรียกนั่งรอคำตอบที่ไม่มีวันมา -> "อัปโหลดไม่ขึ้นเลข popup หายไปเฉย ๆ"
#
# ตอนนี้การเขียนทุกจุดย้ายไปเธรดแล้ว (ดู mission._mav_send / pixhawk._mav_send)
# การรอนานจึงไม่ลาก event loop อีกต่อไป  ค่าที่เหมาะคือ "นานพอให้สำเร็จ"
# เพราะแพ็กเก็ตควบคุมที่ช้าย่อมดีกว่าแพ็กเก็ตที่หายไป
WRITE_TIMEOUT = float(os.environ.get("GCS_WRITE_TIMEOUT", "8.0"))


def _set_serial_timeouts(conn, write_timeout=None):
    """ตั้งเวลารอสูงสุดของการเขียนพอร์ตอนุกรม

    ห้ามปล่อยเป็น None (รอไม่มีวันหมดเวลา) เพราะถ้าสายหลุดจริงจะค้างถาวร
    แต่ก็ห้ามสั้นเกินไป ไม่งั้นแพ็กเก็ตควบคุมจะถูกทิ้งตอนวิทยุแค่ช้าชั่วคราว
    """
    if write_timeout is None:
        write_timeout = WRITE_TIMEOUT
    port_obj = getattr(conn, "port", None)
    # เชื่อมต่อผ่าน UDP/TCP จะได้ socket ซึ่งไม่มี write_timeout — ข้ามไป
    if port_obj is None or not hasattr(port_obj, "write_timeout"):
        return
    try:
        port_obj.write_timeout = write_timeout
        print(f"[MAVLink] ตั้ง write_timeout = {port_obj.write_timeout} วินาที")
    except Exception as e:
        print(f"[MAVLink] ตั้ง write_timeout ไม่สำเร็จ: {e}")


def _setup_streams(conn, baudrate):
    """ขอ data stream ตามความเร็วลิงก์ (ทำก่อนเผยแพร่ให้ระบบใช้)"""
    if baudrate <= 57600:
        # ปิด stream ที่อาจถูกบันทึกค้างไว้ในบอร์ดก่อน แล้วค่อยขอเฉพาะที่จำเป็น
        conn.mav.request_data_stream_send(
            conn.target_system, conn.target_component, mavutil.mavlink.MAV_DATA_STREAM_ALL, 0, 0
        )
        time.sleep(0.1)
        for stream, hz in _SLOW_STREAMS:
            conn.mav.request_data_stream_send(
                conn.target_system, conn.target_component, stream, hz, 1
            )
            # เว้นจังหวะ ไม่ยิงรวด 6 แพ็กเก็ตใส่วิทยุที่ยังตั้งตัวไม่ทัน
            time.sleep(0.05)
        print("Requested optimized data streams for Telemetry (57600 baud).")
    else:
        conn.mav.request_data_stream_send(
            conn.target_system, conn.target_component, mavutil.mavlink.MAV_DATA_STREAM_ALL, 5, 1
        )
        print("Requested ALL data streams at 5Hz.")

    # ขอ HOME_POSITION เพื่อใช้เป็น seq 0 ของภารกิจ
    try:
        conn.mav.command_long_send(
            conn.target_system, conn.target_component,
            mavutil.mavlink.MAV_CMD_GET_HOME_POSITION,
            0, 0, 0, 0, 0, 0, 0, 0,
        )
    except Exception:
        pass


def connect(port, baudrate):
    """เชื่อมต่อบอร์ดและล็อกไปที่ Autopilot (component 1) ไม่ใช่วิทยุ SiK

    สำคัญ: ห้ามถือ vehicle_lock คร่อมงาน I/O
    ----------------------------------------
    เวอร์ชันเดิมครอบทั้งฟังก์ชันด้วย `with state.vehicle_lock:` รวมถึงช่วงที่
    รอ heartbeat 15 วินาทีและช่วงเขียนพอร์ตอนุกรม  ถ้าการเขียนพอร์ตค้าง
    (วิทยุไม่รับข้อมูล / สายหลวม) lock จะไม่ถูกปล่อยเลย ทำให้

        * เธรดอ่าน MAVLink ค้างรอ lock -> telemetry หยุด หน้าจอเหมือนแข็ง
        * /api/pixhawk/disconnect ก็ต้องใช้ lock เดียวกัน -> กดตัดการเชื่อมต่อไม่ได้

    ตอนนี้ทำ handshake ทั้งหมดบน object ท้องถิ่นก่อน แล้วค่อยถือ lock
    เพียงเสี้ยววินาทีตอนเผยแพร่ให้ระบบใช้
    """
    global _last_global_pos, _ekf_seen

    # เคลียร์การเชื่อมต่อเดิมให้เรียบร้อยก่อน
    disconnect()

    print(f"Connecting to {port} at {baudrate} baud...")
    conn = mavutil.mavlink_connection(port, baud=baudrate, source_system=255)
    _set_serial_timeouts(conn)
    _instrument_port(conn)
    reset_write_stats()

    # วิทยุ SiK ส่ง heartbeat ของตัวเอง (component 68) ถ้าล็อกผิดตัว
    # คำสั่งภารกิจทั้งหมดจะถูกส่งไปที่วิทยุแล้วโดนทิ้ง
    found = False
    start_t = time.time()
    print("Waiting for Autopilot Heartbeat...")
    try:
        while time.time() - start_t < 15:
            msg = conn.recv_match(type="HEARTBEAT", blocking=True, timeout=1.0)
            if msg and msg.get_srcComponent() == 1:
                conn.target_system = msg.get_srcSystem()
                conn.target_component = 1
                found = True
                break
    except Exception as e:
        try:
            conn.close()
        except Exception:
            pass
        return False, f"อ่านข้อมูลจากพอร์ตไม่สำเร็จ: {e}"

    if not found:
        try:
            conn.close()
        except Exception:
            pass
        return False, "Connection Timeout: ไม่ได้รับ heartbeat จาก Autopilot กรุณาตรวจสอบลิงก์วิทยุ"

    print(f"Heartbeat received! Locked onto System {conn.target_system}, Component {conn.target_component}.")

    # ตั้งค่า stream ก่อนเผยแพร่ ถ้าเขียนพอร์ตไม่ได้จะได้เลิกตั้งแต่ตรงนี้
    try:
        _setup_streams(conn, baudrate)
    except Exception as e:
        try:
            conn.close()
        except Exception:
            pass
        return False, (
            f"เชื่อมต่อได้แต่ส่งคำสั่งกลับไม่สำเร็จ: {e} "
            "(ตรวจสอบสายวิทยุ/USB หรือลองถอดเสียบใหม่)"
        )

    _last_global_pos = 0.0
    _ekf_seen = False
    """
    ล้างเพดานภารกิจที่จำไว้จากบอร์ดตัวก่อน

    ค่านี้ผูกกับบอร์ดและค่า BRD_SD_MISSION ของรอบบูตนั้น ๆ ถ้าผู้ใช้แก้
    พารามิเตอร์แล้วรีบูตบอร์ด ค่าเก่าจะกลายเป็นเพดานปลอมที่ต่ำเกินจริง
    แล้วแอปจะบล็อกภารกิจที่บอร์ดรับไหวโดยไม่มีใครรู้สาเหตุ
    """
    state.board_mission_limit = None
    # บอร์ดใหม่ = ยังไม่รู้สถานะ ARM จนกว่า HEARTBEAT ถัดไปจะมาบอก (ไม่เกิน 1 วินาที)
    telemetry_data["armed"] = None
    _reset_port_health()
    # ถือ lock แค่ตอนสลับตัวแปรเท่านั้น
    with state.vehicle_lock:
        state.vehicle = conn

    return True, "Connected to Pixhawk"


def disconnect():
    """ตัดการเชื่อมต่อ — ต้องทำได้เสมอแม้พอร์ตกำลังค้าง

    ปิดพอร์ตนอก lock เพื่อให้ปลดล็อกการเขียน/อ่านที่ค้างอยู่ได้จริง
    และใช้ acquire แบบมี timeout เพื่อไม่ให้ตัวเองไปค้างซ้ำอีก
    """
    global _last_global_pos, _ekf_seen

    conn = state.vehicle
    got = state.vehicle_lock.acquire(timeout=2.0)
    try:
        state.vehicle = None
    finally:
        if got:
            state.vehicle_lock.release()
        else:
            print("[MAVLink] lock ไม่ว่างใน 2 วินาที — ปิดพอร์ตเพื่อปลดล็อก")

    if conn is not None:
        try:
            conn.close()
        except Exception as e:
            print(f"[MAVLink] ปิดพอร์ตไม่สำเร็จ: {e}")

    telemetry_data["mode"] = "UNKNOWN"
    # ตัดการเชื่อมต่อแล้ว = ไม่รู้ว่ารถ ARM อยู่หรือไม่ (None) ห้ามค้าง True ไว้
    # และห้ามตั้งเป็น False เพราะถ้าสายหลุดตอนรถ ARM อยู่ รถก็ยัง ARM อยู่จริง
    telemetry_data["armed"] = None
    _reset_port_health()
    telemetry_data["gpsStatus"] = "No Fix"
    telemetry_data["gps2Status"] = "No Fix"
    telemetry_data["posSource"] = None
    telemetry_data["gpsHdop"] = None
    telemetry_data["gpsAccuracy"] = None
    telemetry_data["gps2Accuracy"] = None
    telemetry_data["posAge"] = None
    # ตัดการเชื่อมต่อแล้วไม่รู้ว่าบนบอร์ดมีภารกิจอะไร (อาจถูกส่งจากที่อื่นระหว่างนั้น)
    state.forget_board_mission()
    # ต้องรีเซ็ต ไม่งั้นพอต่อบอร์ดใหม่ GPS_RAW_INT จะถูกกันไว้ตลอด
    _last_global_pos = 0.0
    _ekf_seen = False


def start():
    threading.Thread(target=mavlink_thread, daemon=True).start()
