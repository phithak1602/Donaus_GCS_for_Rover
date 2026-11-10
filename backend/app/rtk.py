"""RTK: NTRIP client, Local Base Station (u-blox), RTCM3 parser, UBX helpers

ย้ายมาจาก main.py เดิมโดยไม่เปลี่ยนตรรกะ เพียงจัดกลุ่มให้อยู่ไฟล์เดียว
"""
import asyncio
import base64
import math
import queue
import struct
import threading
import time

import serial

from . import state
from .state import add_alert, telemetry_data

MAX_RTCM_PAYLOAD = 180


# ---------------------------------------------------------------------------
# RTCM3
# ---------------------------------------------------------------------------
def crc24q(payload: bytes) -> int:
    crc = 0
    for byte in payload:
        crc ^= byte << 16
        for _ in range(8):
            crc <<= 1
            if crc & 0x1000000:
                crc ^= 0x1864CFB
    return crc & 0xFFFFFF


class RTCM3Parser:
    """แยกแพ็กเก็ต RTCM3 ออกจากสตรีม พร้อมตรวจ CRC แบบเดียวกับ Mission Planner"""

    def __init__(self):
        self.buffer = bytearray()

    def feed(self, data: bytes):
        self.buffer.extend(data)
        packets = []
        while len(self.buffer) >= 3:
            idx = self.buffer.find(0xD3)
            if idx == -1:
                self.buffer = self.buffer[-2:]
                break
            if idx > 0:
                self.buffer = self.buffer[idx:]
            if len(self.buffer) < 3:
                break
            length = ((self.buffer[1] & 0x03) << 8) | self.buffer[2]
            packet_len = length + 6
            if len(self.buffer) < packet_len:
                break

            packet = self.buffer[:packet_len]
            calc_crc = crc24q(packet[:-3])
            msg_crc = (packet[-3] << 16) | (packet[-2] << 8) | packet[-1]
            if calc_crc == msg_crc:
                packets.append(packet)
                self.buffer = self.buffer[packet_len:]
            else:
                # preamble ปลอม (มาจากสตรีม UBX/NMEA) ข้ามไป 1 ไบต์
                self.buffer.pop(0)
        return packets


# ---------------------------------------------------------------------------
# คิวส่ง RTCM เข้า Pixhawk
#
# ทำไมต้องมีคิวและเธรดแยก
# ------------------------
# การส่ง RTCM เข้าบอร์ดคือการ "เขียนพอร์ตอนุกรม" ซึ่งบล็อกได้
# บนวิทยุ 57600 baud ความจุจริงราว 4 KB/s แต่สตรีม RTCM จาก NTRIP
# ส่งมาราว 1-2 KB/s ซึ่งเมื่อแตกเป็น MAVLink (สูงสุด 4 ก้อน x ~200 ไบต์
# ต่อข้อความ RTCM หนึ่งอัน) จะกลายเป็น 4-8 KB/s = **เกินที่วิทยุรับไหว**
#
# เวอร์ชันเดิมเรียกฟังก์ชันนี้ตรง ๆ จาก NTRIP task ที่อยู่บน event loop
# บัฟเฟอร์พอร์ตจึงเต็มแล้วการเขียนค้าง ลาก event loop ค้างตามไปด้วย
# (log จริงจับได้ว่าค้างนานถึง 54 วินาที) พอไม่ได้อ่าน socket ของ NTRIP
# เซิร์ฟเวอร์ก็ตัดการเชื่อมต่อทิ้ง -> "เชื่อม RTK ไม่ได้"
#
# ตอนนี้ผู้เรียกแค่หย่อนลงคิวแล้วไปต่อทันที มีเธรดเดียวคอยส่ง
# และถ้าวิทยุส่งไม่ทันจะ **ทิ้งแพ็กเก็ตเก่า** เพราะค่าปรับแก้ที่ค้างคิว
# นานเกินไปไม่มีประโยชน์ ดีกว่าปล่อยให้คิวบวมไม่รู้จบ
# ---------------------------------------------------------------------------
# ---------------------------------------------------------------------------
# ตัวกรอง RTCM เพื่อลดปริมาณข้อมูลบนลิงก์วิทยุที่แคบ
#
# ประเภทข้อความ RTCM3 อยู่ใน 12 บิตแรกของ payload
#   1005/1006  พิกัดเสาฐาน       ~25 ไบต์  ส่งทุกวินาที แต่ค่าไม่เปลี่ยน -> ส่งทุก 10 วิพอ
#   1230       ค่าชดเชย GLONASS  ~10 ไบต์  ก็เช่นกัน
#   1033/1013  ข้อมูลรุ่นอุปกรณ์  ไม่จำเป็นต่อการคำนวณ -> ทิ้งได้
#   1074-1077  MSM ของ GPS       ใหญ่ที่สุด จำเป็น
#   1084-1087  MSM ของ GLONASS
#   1094-1097  MSM ของ Galileo
#   1124-1127  MSM ของ BeiDou
#
# ตัว MSM คือส่วนที่กินแบนด์วิดท์จริง ๆ ถ้าวิทยุยังส่งไม่ทัน
# ต้องเลือกตัดกลุ่มดาวเทียมบางกลุ่มออก (แลกกับความแม่นยำที่ลดลงเล็กน้อย)
# ---------------------------------------------------------------------------
RTCM_STATIONARY = {1005, 1006, 1007, 1008, 1013, 1032, 1033, 1230}   # ส่งซ้ำ ๆ แต่ค่าแทบไม่เปลี่ยน
STATIONARY_INTERVAL = 10.0                                      # ส่งซ้ำทุกกี่วินาที

CONSTELLATION_RANGES = {
    "gps": range(1071, 1078),
    "glonass": range(1081, 1088),
    "galileo": range(1091, 1098),
    "sbas": range(1101, 1108),
    "qzss": range(1111, 1118),
    "beidou": range(1121, 1128),
}

# กลุ่มดาวเทียมที่จะส่งต่อให้บอร์ด (ปรับได้จากหน้าเว็บ)
enabled_constellations = {"gps", "glonass", "galileo", "beidou", "sbas", "qzss"}

_last_stationary = {}
rtcm_by_type = {}          # {ประเภท: {"count": n, "bytes": n, "dropped": n}}


def rtcm_message_type(packet: bytes):
    """อ่านประเภทข้อความ RTCM3 (12 บิตแรกของ payload)"""
    if len(packet) < 5:
        return None
    return (packet[3] << 4) | (packet[4] >> 4)


def _should_forward(packet: bytes):
    """ตัดสินว่าจะส่งข้อความนี้ต่อให้บอร์ดไหม"""
    mtype = rtcm_message_type(packet)
    if mtype is None:
        return True, None

    rec = rtcm_by_type.setdefault(mtype, {"count": 0, "bytes": 0, "dropped": 0})

    # ข้อความที่ค่าแทบไม่เปลี่ยน ส่งซ้ำถี่ ๆ ไม่มีประโยชน์
    if mtype in RTCM_STATIONARY:
        now = time.time()
        if now - _last_stationary.get(mtype, 0) < STATIONARY_INTERVAL:
            rec["dropped"] += 1
            return False, mtype
        _last_stationary[mtype] = now
        return True, mtype

    # กลุ่มดาวเทียมที่ผู้ใช้ปิดไว้
    for name, rng in CONSTELLATION_RANGES.items():
        if mtype in rng and name not in enabled_constellations:
            rec["dropped"] += 1
            return False, mtype

    return True, mtype


def set_constellations(names):
    """เลือกกลุ่มดาวเทียมที่จะส่งต่อ"""
    global enabled_constellations
    valid = {n for n in names if n in CONSTELLATION_RANGES}
    if not valid:
        return False
    enabled_constellations = valid
    return True


RTCM_QUEUE_SIZE = 24
_rtcm_queue = queue.Queue(maxsize=RTCM_QUEUE_SIZE)
_rtcm_thread = None
_rtcm_stop = threading.Event()

# arrived = จำนวนแพ็กเก็ตที่ผ่านตัวกรองเข้ามาจริง (ตัวหารที่ถูกต้องของอัตราการทิ้ง)
#
# ห้ามใช้ queued เป็นตัวหาร: ตอนคิวเต็ม โค้ดจะ "ทิ้งอันเก่า แล้วใส่อันใหม่"
# ซึ่งเพิ่มทั้ง dropped และ queued พร้อมกัน ตัวหารจึงนับซ้ำ
# ทำให้เปอร์เซ็นต์ที่รายงานต่ำกว่าความจริงเกือบครึ่ง (45% ทั้งที่จริง ~82%)
rtcm_stats = {"arrived": 0, "queued": 0, "sent": 0, "dropped": 0, "errors": 0,
              "filtered": 0, "deferred": 0, "paused": 0}

# เพดานงานค้างในบัฟเฟอร์ขาออกของพอร์ต (ไบต์)
#
# นี่คือหัวใจของการทำให้ระบบใช้งานได้จริง
# วิทยุ 57600 ส่งได้ราว 5.7 KB/s แต่ RTCM ต้องการมากกว่านั้น บัฟเฟอร์จึงเต็มตลอด
# ผลคือแพ็กเก็ตภารกิจ/คำสั่งที่เขียนตามมาต้องรอคิว จนชน write_timeout (2 วิ)
# แล้ว pymavlink จะพิมพ์ "Device COMx is dead" พร้อม **ทิ้งแพ็กเก็ตนั้นเงียบ ๆ**
# (คืน -1 ไม่โยน exception) -> อัปโหลดล้มเหลว, อ่านพารามิเตอร์ไม่ได้, สั่งอะไรไม่ติด
#
# ทางแก้: RTCM จะเขียนก็ต่อเมื่อพอร์ตตามทันเท่านั้น ถ้ายังค้างเกินเพดานให้ทิ้งไป
# ค่าแก้ที่มาช้าไม่มีประโยชน์อยู่แล้ว แต่แพ็กเก็ตควบคุมที่ส่งไม่ได้คือระบบใช้ไม่ได้
RTCM_BACKLOG_LIMIT = 1024
_rtcm_paused = False
_rtcm_t0 = 0.0             # เวลาที่เริ่มส่ง ใช้คำนวณอัตราเป็น KB/s
_rtcm_accepted_bytes = 0   # ไบต์ที่ผ่านตัวกรอง (ปริมาณที่ "ต้องการ" ส่ง)


def _drain_queue():
    """ล้างคิวที่ค้างอยู่"""
    while True:
        try:
            _rtcm_queue.get_nowait()
        except queue.Empty:
            break


def pause_rtcm():
    """หยุดป้อน RTCM ชั่วคราว — ใช้ตอนอัปโหลด/ดาวน์โหลดภารกิจ

    ระหว่างโอนภารกิจ ลิงก์วิทยุต้องว่างพอให้แพ็กเก็ตภารกิจผ่าน
    เดิมหยุดแต่ telemetry แต่ปล่อย RTCM ยิงต่อที่ 5 Hz
    MISSION_COUNT จึงเขียนไม่ลงและล้มเหลวทุกครั้งที่ลองใหม่
    """
    global _rtcm_paused
    _rtcm_paused = True
    _drain_queue()


def resume_rtcm():
    global _rtcm_paused
    _rtcm_paused = False


def rtcm_paused():
    return _rtcm_paused


def port_backlog():
    """ไบต์ที่ยังค้างในบัฟเฟอร์ขาออกของพอร์ต (0 ถ้าดูไม่ได้)

    ทุกอย่างที่แตะ out_waiting ต้องอยู่ใน try รวมถึงการเช็คว่ามีหรือไม่
    ----------------------------------------------------------------
    out_waiting เป็น property ที่ไปถามระบบปฏิบัติการจริง ถ้าพอร์ตตาย
    (สาย USB หลุด หรือ Windows ปิดพอร์ตตอนเครื่องพัก) จะโยน
    SerialException("ClearCommError failed ...") ซึ่ง hasattr ไม่ได้กันให้
    (hasattr กันแค่ AttributeError) เดิมเช็ค hasattr ไว้นอก try ผลคือ

      * ข้อผิดพลาดของพอร์ตบอร์ดหลุดเข้าไปพังลูป NTRIP
        ขึ้นว่า "การเชื่อมต่อ NTRIP ขาด" แล้ววนต่อใหม่ไม่จบ ทั้งที่ NTRIP ปกติดี
      * รอบส่ง telemetry ใน main.py พังทั้งรอบ หน้าเว็บค้างค่าเดิม
    """
    v = state.vehicle
    port = getattr(v, "port", None) if v is not None else None
    if port is None:
        return 0
    try:
        return int(getattr(port, "out_waiting", 0) or 0)
    except Exception:
        return 0


def rtcm_rates():
    """อัตราข้อมูลจริง: ที่ต้องการส่ง vs ที่ส่งเข้าบอร์ดได้จริง (KB/s)

    เปอร์เซ็นต์อย่างเดียวบอกไม่ได้ว่าต้องลดข้อมูลลงเท่าไร ตัวเลข KB/s สองตัวนี้
    บอกตรง ๆ ว่าลิงก์วิทยุรับได้แค่ไหน และต้องตัดอะไรออกอีกกี่เปอร์เซ็นต์
    """
    elapsed = time.time() - _rtcm_t0 if _rtcm_t0 else 0.0
    if elapsed < 1.0:
        return {"seconds": 0, "neededKBs": 0.0, "deliveredKBs": 0.0}
    injected = state.telemetry_data.get("rtk_injected_bytes", 0)
    return {
        "seconds": round(elapsed),
        "neededKBs": round(_rtcm_accepted_bytes / 1024 / elapsed, 2),
        "deliveredKBs": round(injected / 1024 / elapsed, 2),
    }


_inject_err = {"count": 0, "loggedAt": 0.0}


def _log_inject_error(where, e):
    """พิมพ์ข้อผิดพลาดฝั่งส่ง RTCM เข้าบอร์ด — ครั้งแรกและทุก 5 วินาทีพอ

    พอร์ตตายแล้วจะพังทุกแพ็กเก็ต (หลายสิบครั้งต่อวินาที)
    การพิมพ์ลง console ของ Windows ทุกครั้งช้ามากและถือ GIL ทั้งโปรแกรมจะหน่วงตาม
    """
    _inject_err["count"] += 1
    now = time.time()
    if now - _inject_err["loggedAt"] > 5.0:
        _inject_err["loggedAt"] = now
        print(f"[RTK] {where} ({_inject_err['count']} ครั้ง): {e}")


def _rtcm_sender_worker():
    """เธรดเดียวที่ทำหน้าที่เขียน RTCM ลงพอร์ต"""
    print("[RTK] เริ่มเธรดส่ง RTCM")
    while not _rtcm_stop.is_set():
        try:
            packet = _rtcm_queue.get(timeout=0.5)
        except queue.Empty:
            continue
        # เช็คซ้ำก่อนเขียนจริง — แพ็กเก็ตนี้อาจถูกหยิบออกจากคิวไปแล้ว
        # ก่อนที่ pause_rtcm() จะถูกเรียก ถ้าปล่อยผ่านจะไปแย่งพอร์ตกับภารกิจ
        if _rtcm_paused:
            rtcm_stats["paused"] += 1
            continue
        try:
            _write_rtcm(packet)
            rtcm_stats["sent"] += 1
        except Exception as e:
            rtcm_stats["errors"] += 1
            if rtcm_stats["errors"] % 20 == 1:
                print(f"[RTK] ส่ง RTCM ไม่สำเร็จ: {e}")
    print("[RTK] หยุดเธรดส่ง RTCM")


def start_rtcm_sender():
    global _rtcm_thread
    if _rtcm_thread and _rtcm_thread.is_alive():
        return
    _rtcm_stop.clear()
    global _rtcm_t0, _rtcm_accepted_bytes
    for k in rtcm_stats:
        rtcm_stats[k] = 0
    rtcm_by_type.clear()
    _rtcm_t0 = time.time()
    _rtcm_accepted_bytes = 0
    _last_stationary.clear()
    _rtcm_thread = threading.Thread(target=_rtcm_sender_worker, daemon=True, name="rtcm-sender")
    _rtcm_thread.start()


def stop_rtcm_sender(timeout=2.0):
    global _rtcm_thread
    _rtcm_stop.set()
    t = _rtcm_thread
    if t and t.is_alive():
        t.join(timeout)
    _rtcm_thread = None
    while not _rtcm_queue.empty():
        try:
            _rtcm_queue.get_nowait()
        except queue.Empty:
            break


def inject_rtcm_to_pixhawk(packet: bytes):
    """หย่อน RTCM ลงคิว — ไม่บล็อกผู้เรียกเด็ดขาด"""
    if state.vehicle is None:
        return

    # ระหว่างโอนภารกิจ ลิงก์ต้องว่างให้แพ็กเก็ตภารกิจผ่าน
    if _rtcm_paused:
        rtcm_stats["paused"] += 1
        return

    # พอร์ตยังระบายไม่ทัน อย่าเติมงานเข้าไปอีก
    # ไม่งั้นแพ็กเก็ตควบคุมที่เขียนตามมาจะชน write_timeout แล้วถูกทิ้ง
    if port_backlog() > RTCM_BACKLOG_LIMIT:
        rtcm_stats["deferred"] += 1
        return

    forward, mtype = _should_forward(packet)
    if not forward:
        rtcm_stats["filtered"] += 1
        return
    global _rtcm_accepted_bytes
    rtcm_stats["arrived"] += 1
    _rtcm_accepted_bytes += len(packet)
    if mtype is not None:
        rec = rtcm_by_type.setdefault(mtype, {"count": 0, "bytes": 0, "dropped": 0})
        rec["count"] += 1
        rec["bytes"] += len(packet)

    try:
        _rtcm_queue.put_nowait(packet)
        rtcm_stats["queued"] += 1
    except queue.Full:
        # วิทยุส่งไม่ทัน ทิ้งอันเก่าสุดแล้วเอาอันใหม่แทน
        try:
            _rtcm_queue.get_nowait()
            rtcm_stats["dropped"] += 1
        except queue.Empty:
            pass
        try:
            _rtcm_queue.put_nowait(packet)
            rtcm_stats["queued"] += 1
        except queue.Full:
            rtcm_stats["dropped"] += 1


def _write_rtcm(packet: bytes):
    """เขียน RTCM ลงพอร์ตจริง — เรียกจากเธรดส่งเท่านั้น

    หมายเหตุ: ต้องอ่าน state.vehicle มาเก็บไว้ในตัวแปรก่อนใช้
    เพราะผู้ใช้อาจกดตัดการเชื่อมต่อระหว่างที่แพ็กเก็ตยังค้างอยู่ในคิว

    แบ่ง fragment แบบเดียวกับ Mission Planner
    อ้างอิง mp_src/ExtLibs/ArduPilot/Mavlink/MAVLinkInterface.cs -> InjectGpsData()
        nopackets = length / 180 + 1   (จำกัดไม่เกิน 4)
        flags     = isfrag(bit0) | frag(bit1-2) | seq(bit3-7)
        แพ็กเก็ตที่ยาวเกิน 180*4 = 720 ไบต์ Mission Planner จะ "ทิ้ง" ไม่ส่ง
    """
    if state.vehicle is None:
        return

    total_len = len(packet)

    # ข้อความ RTCM3 ยาวได้ถึง ~1029 ไบต์ (เช่น MSM7 หลายดาวเทียม)
    # ถ้าส่งไปแค่ 720 ไบต์แรก ตัวรับจะได้ข้อมูลที่ CRC ไม่ผ่านและทิ้งทั้งก้อนอยู่ดี
    # แต่ยังกิน bandwidth วิทยุฟรี ๆ จึงทิ้งตั้งแต่ต้นทางเหมือน Mission Planner
    if total_len > MAX_RTCM_PAYLOAD * 4:
        print(f"[RTK] RTCM message too large ({total_len} bytes) - dropped")
        return

    fragments = min(4, (total_len // MAX_RTCM_PAYLOAD) + 1)

    seq = state.rtcm_seq_id & 0x1F
    state.rtcm_seq_id = (state.rtcm_seq_id + 1) % 32

    for i in range(fragments):
        start = i * MAX_RTCM_PAYLOAD
        copy_len = max(0, min(total_len - start, MAX_RTCM_PAYLOAD))
        frag_data = packet[start : start + copy_len]
        frag_len = len(frag_data)

        # flags: bit0 = is_fragmented, bit1-2 = frag id, bit3-7 = seq id
        flags = (seq << 3) | ((i & 0x03) << 1)
        if fragments > 1:
            flags |= 1

        padded = bytearray(frag_data) + bytearray(MAX_RTCM_PAYLOAD - frag_len)

        try:
            with state.vehicle_lock:
                state.vehicle.mav.gps_rtcm_data_send(flags, frag_len, list(padded))
        except Exception as e:
            _log_inject_error("MAVLink inject error", e)

    telemetry_data["rtk_injected_bytes"] = telemetry_data.get("rtk_injected_bytes", 0) + total_len


# ---------------------------------------------------------------------------
# UBX
# ---------------------------------------------------------------------------
def ubx_checksum(payload: bytes) -> bytes:
    ck_a = ck_b = 0
    for b in payload:
        ck_a = (ck_a + b) & 0xFF
        ck_b = (ck_b + ck_a) & 0xFF
    return bytes([ck_a, ck_b])


def build_ubx_tmode3(svin_min_dur: int, svin_acc_limit_mm: int, mode: int = 1) -> bytes:
    """UBX-CFG-TMODE3  mode: 0=Disabled 1=Survey-In 2=Fixed"""
    payload = bytearray(40)
    struct.pack_into("<H", payload, 2, mode)
    struct.pack_into("<I", payload, 24, svin_min_dur)
    struct.pack_into("<I", payload, 28, svin_acc_limit_mm)
    msg = b"\xB5\x62\x06\x71\x28\x00" + payload
    msg += ubx_checksum(msg[2:])
    print(f"[Base] UBX-CFG-TMODE3: mode={mode}, dur={svin_min_dur}s, acc={svin_acc_limit_mm/10000.0}m")
    return msg


def build_ubx_tmode3_fixed_ecef(x, y, z, hx, hy, hz, acc_mm) -> bytes:
    payload = bytearray(40)
    struct.pack_into("<H", payload, 2, 0x0002)  # mode = 2 (Fixed), ECEF
    struct.pack_into("<i", payload, 4, x)
    struct.pack_into("<i", payload, 8, y)
    struct.pack_into("<i", payload, 12, z)
    struct.pack_into("<b", payload, 16, hx)
    struct.pack_into("<b", payload, 17, hy)
    struct.pack_into("<b", payload, 18, hz)
    struct.pack_into("<I", payload, 20, acc_mm)
    msg = b"\xB5\x62\x06\x71\x28\x00" + payload
    msg += ubx_checksum(msg[2:])
    print(f"[Base] UBX-CFG-TMODE3: Fixed Mode ECEF X={x}")
    return msg


def build_ubx_tmode3_fixed_lla(lat_deg: float, lon_deg: float, alt_m: float, acc_mm: int = 10000) -> bytes:
    """ตั้ง Base เป็น Fixed Mode ด้วยพิกัด lat/lon/alt ที่ผู้ใช้กรอกเอง

    UBX-CFG-TMODE3 flags: bit0-7 = mode (2 = Fixed), bit8 = lla (1 = ใช้ LLA แทน ECEF)
    ค่า lat/lon เก็บเป็น 1e-7 องศา, alt เป็นเซนติเมตร, และมีส่วน high-precision
    อีกชุดหน่วย 1e-9 องศา / 0.1 มม.
    """
    payload = bytearray(40)
    struct.pack_into("<H", payload, 2, 0x0102)  # mode = 2 (Fixed), lla = 1

    lat_1e7 = int(round(lat_deg * 1e7))
    lon_1e7 = int(round(lon_deg * 1e7))
    alt_cm = int(round(alt_m * 100))

    # ส่วนเศษความละเอียดสูง: ต้องอยู่ในช่วง -99..99
    lat_hp = int(round((lat_deg * 1e9 - lat_1e7 * 100)))
    lon_hp = int(round((lon_deg * 1e9 - lon_1e7 * 100)))
    alt_hp = int(round((alt_m * 10000 - alt_cm * 100)))
    clamp = lambda v: max(-99, min(99, v))

    struct.pack_into("<i", payload, 4, lat_1e7)
    struct.pack_into("<i", payload, 8, lon_1e7)
    struct.pack_into("<i", payload, 12, alt_cm)
    struct.pack_into("<b", payload, 16, clamp(lat_hp))
    struct.pack_into("<b", payload, 17, clamp(lon_hp))
    struct.pack_into("<b", payload, 18, clamp(alt_hp))
    struct.pack_into("<I", payload, 20, int(acc_mm))

    msg = b"\xB5\x62\x06\x71\x28\x00" + payload
    msg += ubx_checksum(msg[2:])
    print(f"[Base] UBX-CFG-TMODE3: Fixed Mode LLA {lat_deg}, {lon_deg}, {alt_m}m")
    return msg


def build_ubx_cfg_msg(msg_class: int, msg_id: int, rate: int = 1) -> bytes:
    payload = struct.pack("<BBBBBBBB", msg_class, msg_id, rate, rate, rate, rate, rate, rate)
    msg = b"\xB5\x62\x06\x01\x08\x00" + payload
    return msg + ubx_checksum(msg[2:])


def build_ubx_cfg_rate(meas_ms: int = 1000) -> bytes:
    """CFG-RATE — ตั้งอัตราการวัดของโมดูล

    ต้องสั่งให้ชัดเจนทุกครั้ง ห้ามพึ่งค่าเริ่มต้น
    ถ้าโมดูลตัวนี้เคยถูกใช้เป็นตัวรับบนรถที่ 5-10 Hz แล้วบันทึกค่าไว้
    (GPS_SAVE_CFG) พอเอามาทำเสาฐานมันจะพ่น RTCM ที่ 5-10 Hz ตามเดิม
    กินแบนด์วิดท์วิทยุมากกว่าที่จำเป็น 5-10 เท่าโดยไม่มีอะไรบอก

    รถวิ่ง 0.6 ม./วิ ใช้ค่าแก้ 1 Hz พอ (เป็นมาตรฐานของ RTK อยู่แล้ว)
    """
    payload = struct.pack("<HHH", meas_ms, 1, 1)   # measRate, navRate, timeRef=GPS
    msg = bytes([0xB5, 0x62, 0x06, 0x08, 0x06, 0x00]) + payload
    return msg + ubx_checksum(msg[2:])


def build_ubx_cfg_prt_usb() -> bytes:
    payload = bytearray(20)
    payload[0] = 3  # portID = USB
    struct.pack_into("<H", payload, 12, 0x0023)  # in : UBX + NMEA + RTCM3
    struct.pack_into("<H", payload, 14, 0x0023)  # out: UBX + NMEA + RTCM3
    msg = b"\xB5\x62\x06\x00\x14\x00" + payload
    return msg + ubx_checksum(msg[2:])


def configure_base_station_usb(ser):
    if not ser or not ser.is_open:
        return
    print("[Base] Unlocking USB port for RTCM3 output...")
    ser.write(build_ubx_cfg_prt_usb())
    time.sleep(0.1)

    ser.write(build_ubx_cfg_rate(1000))   # 1 Hz — พอสำหรับรถพื้นดิน และประหยัดวิทยุ
    time.sleep(0.05)

    rtcm_msgs = [
        (0xF5, 0x05),  # 1005
        (0xF5, 0x4A),  # 1074 GPS MSM4
        (0xF5, 0x54),  # 1084 GLONASS MSM4
        (0xF5, 0x5E),  # 1094 Galileo MSM4
        (0xF5, 0x7C),  # 1124 BeiDou MSM4
        (0xF5, 0xE6),  # 1230 GLONASS biases
        (0x01, 0x3B),  # NAV-SVIN
    ]
    print("[Base] Autoconfiguring U-Blox RTCM3 outputs...")
    for cls, mid in rtcm_msgs:
        ser.write(build_ubx_cfg_msg(cls, mid, 1))
    time.sleep(0.05)


def ecef_to_lla(x_cm, y_cm, z_cm, xhp, yhp, zhp):
    x = (x_cm / 100.0) + (xhp / 10000.0)
    y = (y_cm / 100.0) + (yhp / 10000.0)
    z = (z_cm / 100.0) + (zhp / 10000.0)
    a = 6378137.0
    e2 = 0.00669437999014
    b = math.sqrt(a**2 * (1 - e2))
    ep2 = (a**2 - b**2) / b**2
    p = math.sqrt(x**2 + y**2)
    if p == 0:
        return 0, 0, 0
    th = math.atan2(a * z, b * p)
    lon = math.atan2(y, x)
    lat = math.atan2(z + ep2 * b * math.sin(th) ** 3, p - e2 * a * math.cos(th) ** 3)
    n = a / math.sqrt(1 - e2 * math.sin(lat) ** 2)
    alt = p / math.cos(lat) - n
    return math.degrees(lat), math.degrees(lon), alt


# ---------------------------------------------------------------------------
# NTRIP client
# ---------------------------------------------------------------------------
def _nmea_gga(lat, lon):
    lat_deg = int(abs(lat))
    lat_min = (abs(lat) - lat_deg) * 60
    lon_deg = int(abs(lon))
    lon_min = (abs(lon) - lon_deg) * 60
    body = (
        f"GPGGA,000000.00,{lat_deg:02d}{lat_min:07.4f},{'N' if lat >= 0 else 'S'},"
        f"{lon_deg:03d}{lon_min:07.4f},{'E' if lon >= 0 else 'W'},1,08,1.0,0.0,M,0.0,M,,"
    )
    chk = 0
    for c in body:
        chk ^= ord(c)
    return f"${body}*{chk:02X}\r\n"


def _current_latlon(default=(13.7, 100.5)):
    lat = telemetry_data.get("lat") or 0
    lon = telemetry_data.get("lng") or 0
    if lat == 0 or lon == 0:
        return default
    return lat, lon


_retry = {"attempt": 0, "nextInSec": 0, "lastError": None}


def retry_state():
    """สถานะการต่อใหม่ของ NTRIP — ให้หน้าเว็บรู้ว่ากำลังต่อใหม่อยู่"""
    return dict(_retry)


async def ntrip_client_task(host, port, mountpoint, username, password):
    """ต่อ NTRIP พร้อมต่อใหม่เองเมื่อหลุด

    ทำไมต้องต่อใหม่เอง
    -----------------
    เดิมพอเซิร์ฟเวอร์ปิดการเชื่อมต่อ (เกิดบ่อยมากกับ VRS และเน็ตมือถือ)
    งานจะจบลงเงียบ ๆ  RTCM หยุดไหล แล้วรถจะตกจาก RTK Fixed เป็น Float
    ความแม่นยำหล่นจากระดับเซนติเมตรเป็นเมตรโดยไม่มีอะไรเตือน
    ผู้ใช้ต้องมานั่งกดต่อใหม่เองซึ่งกลางแปลงทำไม่ได้

    ถอยจังหวะแบบทวีคูณ 2 -> 4 -> 8 -> 16 -> 30 วินาที (สูงสุด 30)
    เพื่อไม่ให้ยิงถี่จนโดนเซิร์ฟเวอร์แบน แต่ก็กลับมาเร็วพอสำหรับงานจริง
    """
    state.rtk_running = True
    _retry.update({"attempt": 0, "nextInSec": 0, "lastError": None})
    try:
        while state.rtk_running:
            ok = await _ntrip_once(host, port, mountpoint, username, password)
            if not state.rtk_running:
                break
            # ต่อครั้งแรกไม่ผ่านเพราะรหัสผิด/ไม่มี mountpoint = ต่อใหม่ก็ไม่ช่วย
            if ok is False and _retry["attempt"] == 0 and _fatal(state.rtk_error):
                break
            _retry["attempt"] += 1
            wait = min(30, 2 ** min(_retry["attempt"], 4))
            _retry["nextInSec"] = wait
            _retry["lastError"] = state.rtk_error
            add_alert(f"NTRIP หลุด — จะต่อใหม่ใน {wait} วินาที (ครั้งที่ {_retry['attempt']})", 3)
            for _ in range(int(wait * 10)):
                if not state.rtk_running:
                    break
                await asyncio.sleep(0.1)
                _retry["nextInSec"] = max(0, _retry["nextInSec"] - 0.1)
    finally:
        state.rtk_running = False
        _retry.update({"attempt": 0, "nextInSec": 0})
        stop_rtcm_sender()
        print("NTRIP Disconnected")


def _fatal(err):
    """ข้อผิดพลาดที่ต่อใหม่ไปก็ไม่หาย"""
    if not err:
        return False
    return any(k in err for k in ("401", "404", "ชื่อผู้ใช้", "ไม่พบ mountpoint"))


async def _ntrip_once(host, port, mountpoint, username, password):
    state.rtk_error = None
    writer = None
    start_rtcm_sender()
    try:
        # ห้ามรอไม่จำกัด — โฮสต์ที่ปลายทางเงียบจะค้างได้เป็นนาที
        reader, writer = await asyncio.wait_for(
            asyncio.open_connection(host, port), timeout=10.0
        )

        request = (
            f"GET /{mountpoint} HTTP/1.0\r\n"
            f"User-Agent: NTRIP MissionPlanner/1.3.77\r\n"
            f"Accept: */*\r\n"
            f"Connection: close\r\n"
        )
        if username and password:
            auth = base64.b64encode(f"{username}:{password}".encode()).decode()
            request += f"Authorization: Basic {auth}\r\n"
        request += "\r\n"
        writer.write(request.encode())
        await writer.drain()

        # บาง VRS ต้องได้ GGA ก่อนจึงจะตอบ
        writer.write(_nmea_gga(*_current_latlon()).encode())
        await writer.drain()

        headers = []
        while True:
            try:
                line = await asyncio.wait_for(reader.readline(), timeout=5.0)
                if not line or line in (b"\r\n", b"\n"):
                    break
                headers.append(line.decode("utf-8", errors="ignore").strip())
            except asyncio.TimeoutError:
                print("NTRIP Header Read Timeout.")
                break

        if not any("200 OK" in h for h in headers):
            print(f"NTRIP connection failed. Headers received: {headers}")
            first = headers[0] if headers else "ไม่ได้รับคำตอบจากเซิร์ฟเวอร์"
            if "401" in first:
                reason = "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง (401 Unauthorized)"
            elif "404" in first:
                reason = f"ไม่พบ mountpoint '{mountpoint}' (404)"
            elif not headers:
                reason = "เซิร์ฟเวอร์ไม่ตอบกลับ (ตรวจสอบ host/port)"
            else:
                reason = first
            state.rtk_error = reason
            add_alert(f"เชื่อมต่อ NTRIP ไม่สำเร็จ: {reason}", 2)
            return False

        print("NTRIP Connected! Receiving RTCM3 data...")
        parser = RTCM3Parser()
        last_gga = time.time()

        while state.rtk_running:
            try:
                chunk = await asyncio.wait_for(reader.read(1024), timeout=5.0)
                if not chunk:
                    print("NTRIP Connection closed by server")
                    break
                if state.vehicle:
                    for pkt in parser.feed(chunk):
                        # ส่งเข้าบอร์ดไม่ได้ = ปัญหาฝั่งบอร์ด ไม่ใช่ NTRIP
                        # ห้ามปล่อยให้หลุดไปถึง except ด้านล่าง ไม่งั้นจะถูกรายงานว่า
                        # "NTRIP ขาด" แล้วตัดสาย caster ทิ้งวนต่อใหม่ไม่จบ
                        # (พอร์ตบอร์ดตายมีแจ้งเตือนของมันเองจากเธรดอ่าน MAVLink)
                        try:
                            inject_rtcm_to_pixhawk(pkt)
                        except Exception as e:
                            _log_inject_error("ส่ง RTCM เข้าบอร์ดไม่ได้", e)
            except asyncio.TimeoutError:
                pass

            if time.time() - last_gga > 10:
                last_gga = time.time()
                try:
                    writer.write(_nmea_gga(*_current_latlon()).encode())
                    await writer.drain()
                except Exception as e:
                    print(f"Failed to send periodic GGA: {e}")

        return True

    except asyncio.CancelledError:
        raise
    except asyncio.TimeoutError:
        msg = f"ต่อ {host}:{port} ไม่ได้ใน 10 วินาที"
        print(f"NTRIP Error: {msg}")
        state.rtk_error = msg
        return False
    except Exception as e:
        print(f"NTRIP Error: {e}")
        state.rtk_error = str(e)
        add_alert(f"การเชื่อมต่อ NTRIP ขาด: {e}", 3)
        return False
    finally:
        if writer:
            try:
                writer.close()
                await writer.wait_closed()
            except Exception:
                pass


# ---------------------------------------------------------------------------
# Local Base Station
#
# ต้องรันในเธรดจริง ไม่ใช่ asyncio task
# --------------------------------------
# pyserial เป็น API แบบบล็อก  ser.read() จะหยุดรอจนกว่าจะมีข้อมูลหรือหมด timeout
# เวอร์ชันเดิมรันลูปนี้เป็น asyncio task ทำให้ทุกครั้งที่ ser.read() รอ
# event loop ทั้งตัวหยุดนิ่งตามไปด้วย ผลคือ
#
#     * เว็บทั้งหน้าค้าง กดปุ่มอะไรไม่ได้เลย
#     * WebSocket telemetry หยุดส่ง
#     * กดตัดการเชื่อมต่อไม่ได้ เพราะคำขอ HTTP ไม่ถูกประมวลผล
#
# และถ้าอุปกรณ์ USB มีปัญหา (เช่นหยุด Survey-In กระทันหันแล้ว u-blox ค้าง)
# ser.read() บน Windows อาจบล็อกนานกว่า timeout มาก -> ค้างถาวร
#
# ย้ายมารันในเธรดแล้ว event loop จึงว่างเสมอ และเรามีทางบังคับหยุดได้จริง
# (ปิดพอร์ตจากอีกเธรดเพื่อปลดล็อก ser.read() ที่ค้างอยู่)
# ---------------------------------------------------------------------------
_base_thread = None
_base_stop = threading.Event()


def _base_station_worker(port, baudrate):
    ser = None
    try:
        ser = serial.Serial(port, baudrate, timeout=0.1)
        state.base_station_serial = ser
        start_rtcm_sender()
        print(f"Base Station Connected on {port} at {baudrate} baud")

        ubx_buffer = bytearray()
        rtcm_parser = RTCM3Parser()

        while not _base_stop.is_set() and state.rtk_running:
            try:
                chunk = ser.read(1024)
            except Exception as e:
                # พอร์ตถูกปิดจากอีกเธรด (ตอนสั่งหยุด) หรือ USB หลุด
                print(f"[Base] อ่านพอร์ตไม่ได้: {e}")
                break

            if chunk:
                ubx_buffer.extend(chunk)
                if len(ubx_buffer) > 2048:
                    ubx_buffer = ubx_buffer[-1024:]

                idx = ubx_buffer.find(b"\xB5\x62\x01\x3B\x28\x00")
                if idx != -1 and len(ubx_buffer) >= idx + 48:
                    _handle_svin(ubx_buffer[idx + 6 : idx + 46], ser)
                    ubx_buffer = ubx_buffer[idx + 48 :]

                if state.vehicle is not None:
                    packets = rtcm_parser.feed(chunk)
                    if packets:
                        now = time.time()
                        if now - getattr(ser, "last_rtcm_print", 0) > 2.0:
                            ser.last_rtcm_print = now
                            print(f"[Base] Sending {len(packets)} RTCM packets. Sizes: {[len(p) for p in packets]}")
                        for pkt in packets:
                            inject_rtcm_to_pixhawk(pkt)

            now = time.time()
            if now - getattr(ser, "last_poll_time", 0) > 1.0:
                ser.last_poll_time = now
                try:
                    ser.write(b"\xB5\x62\x01\x3B\x00\x00\x3C\xB5")  # poll UBX-NAV-SVIN
                except Exception:
                    pass

    except Exception as e:
        print(f"Base Station Error: {e}")
    finally:
        state.rtk_running = False
        stop_rtcm_sender()
        state.base_station_serial = None
        try:
            if ser and ser.is_open:
                ser.close()
        except Exception:
            pass
        print("Base Station Disconnected")


def start_base_station(port, baudrate):
    """เริ่มเธรด base station (หยุดตัวเก่าให้ก่อนถ้ามี)"""
    global _base_thread
    stop_base_station()
    _base_stop.clear()
    state.rtk_running = True
    _base_thread = threading.Thread(
        target=_base_station_worker, args=(port, baudrate), daemon=True, name="base-station"
    )
    _base_thread.start()
    return True


def stop_base_station(timeout=3.0):
    """หยุดเธรด base station และปิดพอร์ตให้เรียบร้อยจริง ๆ

    เวอร์ชันเดิมแค่ตั้ง rtk_running = False แล้วจบ ถ้าเธรดค้างอยู่ใน ser.read()
    มันจะไม่มีวันเห็นธง พอร์ตก็ไม่ถูกปิด กดเชื่อมต่อใหม่ก็ไม่ได้เพราะพอร์ตถูกจอง
    """
    global _base_thread
    _base_stop.set()
    state.rtk_running = False

    t = _base_thread
    if t and t.is_alive():
        t.join(timeout)
        if t.is_alive():
            # ทางออกสุดท้าย: ปิดพอร์ตจากเธรดนี้เพื่อปลดล็อก read() ที่ค้างอยู่
            print("[Base] เธรดไม่ยอมจบ บังคับปิดพอร์ต")
            try:
                if state.base_station_serial:
                    state.base_station_serial.close()
            except Exception:
                pass
            t.join(1.5)
            if t.is_alive():
                print("[Base] เธรดยังค้าง แต่ปล่อยต่อได้เพราะเป็น daemon")

    _base_thread = None
    state.base_station_serial = None
    return True


def base_station_alive():
    return _base_thread is not None and _base_thread.is_alive()


def ubx_frames(buf: bytearray):
    """แยกเฟรม UBX ที่ checksum ถูกต้องออกจากบัฟเฟอร์

    คืน (รายการเฟรม, ส่วนที่เหลือ) โดยเฟรมเป็น (class, id, payload)

    ทำไมต้องเขียนตัวแยกจริงจัง
    -------------------------
    เวอร์ชันเดิมใช้ ตัวหา preamble ของ NAV-SVIN แบบตายตัว แล้วอ่าน 40 ไบต์
    ถัดไปเป็น NAV-SVIN เลย ซึ่งมีปัญหา 3 อย่าง

      1. ไม่ตรวจ checksum — ถ้าลำดับไบต์นี้บังเอิญโผล่กลางข้อมูล RTCM
         (สตรีมเดียวกันมีทั้ง UBX และ RTCM ปนกัน) จะอ่านขยะมาเป็นค่าความแม่นยำ
         หน้าจอจึงเห็นตัวเลขกระโดดไปมาแบบไม่มีเหตุผล
      2. หยิบได้ครั้งละหนึ่งข้อความต่อการอ่านหนึ่งรอบ ที่เหลือตกค้าง
      3. ตัดบัฟเฟอร์ทิ้งด้วย `buffer[-1024:]` เมื่อยาวเกิน 2048
         ถ้าข้อความ SVIN อยู่ต้นบัฟเฟอร์จะถูกตัดหายไปทั้งอัน
    """
    frames = []
    i = 0
    n = len(buf)
    while True:
        idx = buf.find(bytes([0xB5, 0x62]), i)
        if idx == -1:
            i = max(i, n - 1)          # เก็บไบต์ท้ายไว้เผื่อ preamble คาบเกี่ยว
            break
        if n - idx < 8:
            i = idx
            break
        cls = buf[idx + 2]
        mid = buf[idx + 3]
        length = buf[idx + 4] | (buf[idx + 5] << 8)
        if length > 1024:              # ยาวเกินจริง = preamble ปลอม
            i = idx + 2
            continue
        end = idx + 6 + length + 2
        if n < end:
            i = idx
            break
        ck_a = ck_b = 0
        for b in buf[idx + 2: idx + 6 + length]:
            ck_a = (ck_a + b) & 0xFF
            ck_b = (ck_b + ck_a) & 0xFF
        if ck_a == buf[end - 2] and ck_b == buf[end - 1]:
            frames.append((cls, mid, bytes(buf[idx + 6: idx + 6 + length])))
            i = end
        else:
            i = idx + 2                # checksum ไม่ตรง = preamble ปลอม
    return frames, bytearray(buf[i:])


# ประวัติความแม่นยำของ Survey-In ใช้บอกว่ากำลังดีขึ้นหรือแย่ลง
_svin_history = []
SVIN_HISTORY_MAX = 90


def svin_trend():
    """ความแม่นยำกำลังดีขึ้นหรือแย่ลง

    u-blox ควรทำให้ meanAcc ลดลงเรื่อย ๆ ถ้ามันนิ่งหรือเพิ่มขึ้น แปลว่า
    เสาฐานขยับ / เห็นฟ้าไม่พอ / มีสัญญาณสะท้อน  ต้องบอกผู้ใช้ ไม่ใช่ปล่อยให้รอเก้อ
    """
    if len(_svin_history) < 20:
        return None
    third = len(_svin_history) // 3
    first = sum(a for _, a in _svin_history[:third]) / third
    last = sum(a for _, a in _svin_history[-third:]) / third
    if last < first * 0.9:
        return "improving"
    if last > first * 1.05:
        return "worsening"
    return "flat"


def reset_svin_history():
    _svin_history.clear()


def _handle_svin(payload, ser):
    dur = struct.unpack_from("<I", payload, 8)[0]
    mean_x = struct.unpack_from("<i", payload, 12)[0]
    mean_y = struct.unpack_from("<i", payload, 16)[0]
    mean_z = struct.unpack_from("<i", payload, 20)[0]
    hp_x = struct.unpack_from("<b", payload, 24)[0]
    hp_y = struct.unpack_from("<b", payload, 25)[0]
    hp_z = struct.unpack_from("<b", payload, 26)[0]
    mean_acc = struct.unpack_from("<I", payload, 28)[0]
    obs = struct.unpack_from("<I", payload, 32)[0]
    valid = payload[36]
    active = payload[37]

    state.last_svin_ecef = {
        "x": mean_x, "y": mean_y, "z": mean_z,
        "xhp": hp_x, "yhp": hp_y, "zhp": hp_z,
        "acc": mean_acc,
    }

    acc_m = round(mean_acc / 10000.0, 2)
    now = time.time()

    # เก็บประวัติเฉพาะตอนที่กำลังหาพิกัดอยู่จริง
    # ถ้า active = 0 ค่า meanAcc เป็นค่าค้างจากรอบก่อน ไม่ได้สื่ออะไร
    if active and acc_m > 0:
        _svin_history.append((now, acc_m))
        if len(_svin_history) > SVIN_HISTORY_MAX:
            del _svin_history[0]
    if now - getattr(ser, "last_print_time", 0) > 5.0:
        ser.last_print_time = now
        print(f"[Base] SVIN -> active:{active}, valid:{valid}, dur:{dur}s, acc:{acc_m}m, obs:{obs}")

    lat, lng, alt = ecef_to_lla(mean_x, mean_y, mean_z, hp_x, hp_y, hp_z)
    telemetry_data["survey_in"] = {
        "duration": dur,
        "accuracy": acc_m,
        "valid": bool(valid),
        "active": bool(active),
        "obs": obs,
        "lat": round(lat, 7),
        "lng": round(lng, 7),
        "alt": round(alt, 3),
        "trend": svin_trend(),
        "best": round(min((a for _, a in _svin_history), default=acc_m), 2),
    }


def apply_fixed_from_svin():
    """ตั้ง Base เป็น Fixed Mode ด้วยพิกัดจาก Survey-In ล่าสุด"""
    ser = state.base_station_serial
    svin = state.last_svin_ecef
    if not ser or not ser.is_open:
        return None, "Base Station not connected."
    if not svin:
        return None, "No Survey-In ECEF data available."

    configure_base_station_usb(ser)
    ser.write(
        build_ubx_tmode3_fixed_ecef(
            svin["x"], svin["y"], svin["z"], svin["xhp"], svin["yhp"], svin["zhp"], svin["acc"]
        )
    )

    lat, lng, alt = ecef_to_lla(svin["x"], svin["y"], svin["z"], svin["xhp"], svin["yhp"], svin["zhp"])
    pos = {
        "lat": round(lat, 7),
        "lng": round(lng, 7),
        "alt": round(alt, 3),
        "acc": round(svin["acc"] / 10000.0, 2),
    }
    state.current_base_position = pos
    telemetry_data["base_station"] = pos
    return pos, None


def apply_fixed_lla(lat, lon, alt, acc_m=1.0):
    """ตั้ง Base เป็น Fixed Mode ด้วยพิกัดที่ผู้ใช้กรอก"""
    ser = state.base_station_serial
    if not ser or not ser.is_open:
        return None, "Base Station not connected."
    try:
        lat = float(lat)
        lon = float(lon)
        alt = float(alt)
    except (TypeError, ValueError):
        return None, "พิกัดไม่ถูกต้อง"

    configure_base_station_usb(ser)
    ser.write(build_ubx_tmode3_fixed_lla(lat, lon, alt, int(acc_m * 10000)))

    pos = {"lat": round(lat, 7), "lng": round(lon, 7), "alt": round(alt, 3), "acc": acc_m}
    state.current_base_position = pos
    telemetry_data["base_station"] = pos
    return pos, None
