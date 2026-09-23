"""ทดสอบโปรโตคอล MAVLink ด้วยรถจำลอง (ไม่ต้องต่อบอร์ดจริง)

รันด้วย:  python tests/test_protocol.py

ตรวจว่า
  1. รายการภารกิจที่ส่งออกไปตรงกับที่ Mission Planner ส่ง (frame/cmd/params/alt/seq)
  2. การอัปโหลดจบด้วย MISSION_ACK และไม่แตะพารามิเตอร์ถ้าไม่ได้สั่ง
  3. การดาวน์โหลดคืนค่าครบทุกฟิลด์
  4. การแบ่ง fragment ของ RTCM ตรงกับ InjectGpsData() ของ Mission Planner
  5. ตัวแยกแพ็กเก็ต RTCM3 ทำงานถูกต้องแม้มีขยะปน
"""
import asyncio
import io
import os
import sys

import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
# คอนโซล Windows ใช้ cp1252 พิมพ์ภาษาไทยแล้วตายตั้งแต่บรรทัดแรก
# เทสต์นี้จึงไม่เคยได้รันบนเครื่อง Windows เลย ทั้งที่เป็นตัวตรวจโปรโตคอลภารกิจ
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

from pymavlink import mavutil  # noqa: E402

from app import mavlink_link, mission, rtk, state  # noqa: E402
from app.models import MissionItem  # noqa: E402

PASS = 0
FAIL = 0


def check(name, cond, detail=""):
    global PASS, FAIL
    if cond:
        PASS += 1
    else:
        FAIL += 1
        print(f"  x FAIL: {name} {detail}")


# ---------------------------------------------------------------------------
# รถจำลอง: บันทึกทุกข้อความที่ถูกส่งออกไป
# ---------------------------------------------------------------------------
class FakeMav:
    def __init__(self, log):
        self.log = log

    def __getattr__(self, name):
        def sender(*args, **kwargs):
            self.log.append((name, args, kwargs))
        return sender


class FakeVehicle:
    def __init__(self):
        self.sent = []
        self.mav = FakeMav(self.sent)
        self.target_system = 1
        self.target_component = 1

    def waypoint_clear_all_send(self):
        self.sent.append(("waypoint_clear_all_send", (), {}))

    def waypoint_count_send(self, count):
        self.sent.append(("waypoint_count_send", (count,), {}))

    def recv_match(self, **kwargs):
        return None

    def close(self):
        pass

    def calls(self, name):
        return [c for c in self.sent if c[0] == name]


def reset_state():
    state.vehicle = FakeVehicle()
    state.upload_items = []
    state.downloaded_items = []
    state.active_mission_items = []
    state.cancel_mission_flag = False
    state.mission_events = {"ack": None, "requests": {}, "items": {}, "count": None}
    state.param_values = {}
    state.param_events = {}
    state.rtcm_seq_id = 0
    state.mission_task = None
    state.mission_op = None
    state.mission_epoch = 0
    state.telemetry_data["alerts"] = []
    state.telemetry_data["missionProgress"] = {"type": None, "current": 0, "total": 0}
    return state.vehicle


# ---------------------------------------------------------------------------
print("=" * 74)
print("  ทดสอบโปรโตคอล MAVLink ด้วยรถจำลอง")
print("=" * 74)

# --- 1. รายการภารกิจที่ส่งออกไป -------------------------------------------
print("\n[1] รายการภารกิจที่ส่งให้บอร์ด")
v = reset_state()

items = [
    MissionItem(seq=0, frame=0, command=16, current=1, lat=18.8372903, lng=98.9656484, alt=327.92),
    MissionItem(seq=1, frame=3, command=16, lat=18.8112297, lng=98.9551238, alt=1.0),
    MissionItem(seq=2, frame=3, command=16, lat=18.8121286, lng=98.9552809, alt=1.0),
    MissionItem(seq=3, frame=3, command=20, lat=0.0, lng=0.0, alt=0.0),
]
state.upload_items = items
state.mission_op = "upload"   # เธรด MAVLink จะตอบเฉพาะตอนมีงานอัปโหลดจริงเท่านั้น

for seq in range(len(items)):
    mavlink_link._send_mission_item(seq)

sends = v.calls("mission_item_int_send")
check("ส่งครบทุกรายการ", len(sends) == 4, f"got {len(sends)}")

# signature: (tgt_sys, tgt_comp, seq, frame, command, current, autocontinue,
#             p1, p2, p3, p4, x, y, z)
home = sends[0][1]
check("HOME ใช้ frame 0 (GLOBAL)", home[3] == 0, f"frame={home[3]}")
check("HOME ใช้ cmd 16 (NAV_WAYPOINT)", home[4] == 16)
check("HOME current = 1", home[5] == 1)
check("HOME lat scale 1e7", home[11] == int(round(18.8372903 * 1e7)), f"x={home[11]}")
check("HOME lng scale 1e7", home[12] == int(round(98.9656484 * 1e7)))
check("HOME alt = 327.92", abs(home[13] - 327.92) < 1e-6)

wp = sends[1][1]
check("waypoint ใช้ frame 3 (GLOBAL_RELATIVE_ALT)", wp[3] == 3, f"frame={wp[3]}")
check("waypoint cmd 16", wp[4] == 16)
check("waypoint current = 0", wp[5] == 0)
check("waypoint autocontinue = 1", wp[6] == 1)
check("waypoint alt ส่งค่าจริง (ไม่ใช่ 0)", abs(wp[13] - 1.0) < 1e-6, f"z={wp[13]}")
check("seq ตรงตำแหน่ง", [s[1][2] for s in sends] == [0, 1, 2, 3])

rtl = sends[3][1]
check("RTL cmd 20", rtl[4] == 20)

# ตำแหน่งไม่เพี้ยนเกิน 1 ซม. (1e-7 องศา ~ 1.1 ซม.)
check("lat/lng แม่นระดับ 1e-7", abs(sends[1][1][11] / 1e7 - 18.8112297) < 1e-7)

# --- 2. อัปโหลดครบวงจร ----------------------------------------------------
print("\n[2] การอัปโหลดภารกิจครบวงจร")
v = reset_state()


async def run_upload(wp_radius=None):
    task = asyncio.ensure_future(mission.upload_mission(items, wp_radius))

    # จำลองบอร์ดตอบกลับ: ack ของ clear -> ขอทีละจุด -> ack ปิดท้าย
    async def responder():
        await asyncio.sleep(0.05)
        state.mission_events["ack"] = 0                       # ack ของ MISSION_CLEAR_ALL
        while not state.mission_events["requests"]:
            await asyncio.sleep(0.05)
            if state.vehicle.calls("waypoint_count_send"):
                for s in range(len(items)):
                    state.mission_events["requests"][s] = time.time()
                    mavlink_link._send_mission_item(s)
                break
        await asyncio.sleep(0.1)
        state.mission_events["ack"] = mavutil.mavlink.MAV_MISSION_ACCEPTED

    await asyncio.gather(task, responder())


asyncio.get_event_loop().run_until_complete(run_upload(None))

check("ส่ง MISSION_CLEAR_ALL", len(v.calls("waypoint_clear_all_send")) >= 1)
check("ส่ง MISSION_COUNT ถูกจำนวน", v.calls("waypoint_count_send")[0][1][0] == 4)
check("อัปโหลดสำเร็จ", state.mission_events["ack"] == mavutil.mavlink.MAV_MISSION_ACCEPTED)
check("ไม่เขียนพารามิเตอร์เมื่อไม่ได้สั่ง", len(v.calls("param_set_send")) == 0,
      f"param_set ถูกเรียก {len(v.calls('param_set_send'))} ครั้ง")
check("จำภารกิจที่อยู่ในรถไว้", len(state.active_mission_items) == 4)
check("totalWaypoints = จำนวนจุดไม่รวม HOME", state.telemetry_data["totalWaypoints"] == 3)
check("หยุด/เปิด telemetry stream ครบ", len(v.calls("request_data_stream_send")) >= 10)
check("ล้างสถานะ missionProgress", state.telemetry_data["missionProgress"]["type"] is None)

# --- 3. เขียนพารามิเตอร์เฉพาะเมื่อสั่ง ------------------------------------
print("\n[3] นโยบายการเขียนพารามิเตอร์")
v = reset_state()


async def run_with_param():
    async def feed_param():
        # ตอบ PARAM_VALUE ให้ set_param เห็นว่าสำเร็จ
        for _ in range(60):
            await asyncio.sleep(0.05)
            for c in v.calls("param_set_send"):
                name = c[1][2]
                if isinstance(name, bytes):
                    name = name.decode()
                state.param_events[name] = time.time()
                state.param_values[name] = c[1][3]

    task = asyncio.ensure_future(run_upload(1.5))
    feeder = asyncio.ensure_future(feed_param())
    await task
    feeder.cancel()


asyncio.get_event_loop().run_until_complete(run_with_param())
param_calls = v.calls("param_set_send")
names = {(c[1][2].decode() if isinstance(c[1][2], bytes) else c[1][2]) for c in param_calls}
check("เขียน WP_RADIUS เมื่อสั่ง", "WP_RADIUS" in names, str(names))
check("เขียน WP_RADIUS_M ด้วย (เหมือน MP)", "WP_RADIUS_M" in names, str(names))
check("ค่าที่เขียนถูกต้อง", all(abs(c[1][3] - 1.5) < 1e-6 for c in param_calls))

# --- 4. ดาวน์โหลด ---------------------------------------------------------
print("\n[4] การดาวน์โหลดภารกิจ")
v = reset_state()


class FakeItem:
    def __init__(self, seq, frame, command, x, y, z, p1=0.0):
        self.seq, self.frame, self.command = seq, frame, command
        self.x, self.y, self.z = x, y, z
        self.param1, self.param2, self.param3, self.param4 = p1, 0.0, 0.0, 0.0
        self.current, self.autocontinue = 0, 1

    def get_type(self):
        return "MISSION_ITEM_INT"


async def run_download():
    task = asyncio.ensure_future(mission.download_mission())

    async def responder():
        await asyncio.sleep(0.05)
        state.mission_events["count"] = 3
        await asyncio.sleep(0.05)
        for s, (lat, lng, cmd, fr) in enumerate(
            [(18.8372903, 98.9656484, 16, 0), (18.8112297, 98.9551238, 16, 3), (0.0, 0.0, 20, 3)]
        ):
            state.mission_events["items"][s] = FakeItem(s, fr, cmd, int(lat * 1e7), int(lng * 1e7), 1.0)
            await asyncio.sleep(0.02)

    await asyncio.gather(task, responder())


asyncio.get_event_loop().run_until_complete(run_download())
di = state.downloaded_items
check("ดาวน์โหลดครบทุกรายการ", len(di) == 3, f"got {len(di)}")
check("แปลง degE7 กลับเป็นองศาถูกต้อง", abs(di[1].lat - 18.8112297) < 1e-7, f"lat={di[1].lat}")
check("เก็บ frame ไว้ครบ", di[0].frame == 0 and di[1].frame == 3)
check("เก็บ command ไว้ครบ", di[2].command == 20)
check("ส่ง MISSION_ACK ปิดท้าย", len(v.calls("mission_ack_send")) >= 1)
check("totalWaypoints อัปเดตจากการดาวน์โหลด", state.telemetry_data["totalWaypoints"] == 2)

# --- 5. RTCM fragmentation ------------------------------------------------
print("\n[5] การแบ่ง fragment ของ RTCM (เทียบ InjectGpsData ของ MP)")
v = reset_state()


# หมายเหตุ: inject_rtcm_to_pixhawk() ตอนนี้แค่หย่อนลงคิวให้เธรดส่ง
# การแบ่ง fragment เกิดใน _write_rtcm() จึงทดสอบตัวนั้นโดยตรง
def frag_test(length, expected_frags, label):
    v.sent.clear()
    state.rtcm_seq_id = 0
    rtk._write_rtcm(bytes([0xD3] * length))
    calls = v.calls("gps_rtcm_data_send")
    check(f"{label}: จำนวน fragment = {expected_frags}", len(calls) == expected_frags,
          f"got {len(calls)}")
    return calls


# MP: nopackets = length/180 + 1  (จำกัด 4)
frag_test(100, 1, "แพ็กเก็ต 100 ไบต์")
c = frag_test(180, 2, "แพ็กเก็ต 180 ไบต์ (ต้องมี terminator)")
if len(c) == 2:
    check("terminator มี len = 0", c[1][1][1] == 0, f"len={c[1][1][1]}")
    check("fragment แรกยาว 180", c[0][1][1] == 180)
    check("bit0 (is_fragmented) ถูกตั้ง", c[0][1][0] & 1 == 1)
    check("frag id ของก้อนที่สอง = 1", (c[1][1][0] >> 1) & 0x3 == 1)
c = frag_test(200, 2, "แพ็กเก็ต 200 ไบต์")
if len(c) == 2:
    check("ก้อนที่สองยาว 20", c[1][1][1] == 20)
c = frag_test(100, 1, "แพ็กเก็ตเดี่ยว")
if c:
    check("แพ็กเก็ตเดี่ยวไม่ตั้ง bit0", c[0][1][0] & 1 == 0, f"flags={c[0][1][0]}")

v.sent.clear()
rtk._write_rtcm(bytes([0xD3] * 900))
check("แพ็กเก็ตใหญ่เกิน 720 ไบต์ ต้องทิ้ง (เหมือน MP)", len(v.calls("gps_rtcm_data_send")) == 0)

v.sent.clear()
state.rtcm_seq_id = 0
rtk._write_rtcm(bytes([0xD3] * 50))
rtk._write_rtcm(bytes([0xD3] * 50))
calls = v.calls("gps_rtcm_data_send")
check("seq เพิ่มทีละ 1 ต่อข้อความ", (calls[1][1][0] >> 3) - (calls[0][1][0] >> 3) == 1)

check("payload ถูก pad เป็น 180 เสมอ", all(len(c[1][2]) == 180 for c in calls))

# --- 6. ตัวแยกแพ็กเก็ต RTCM3 ----------------------------------------------
print("\n[6] ตัวแยกแพ็กเก็ต RTCM3")


def make_rtcm(payload: bytes) -> bytes:
    n = len(payload)
    head = bytes([0xD3, (n >> 8) & 0x03, n & 0xFF])
    body = head + payload
    crc = rtk.crc24q(body)
    return body + bytes([(crc >> 16) & 0xFF, (crc >> 8) & 0xFF, crc & 0xFF])


p = rtk.RTCM3Parser()
pkt1 = make_rtcm(bytes(range(50)))
pkt2 = make_rtcm(bytes(range(30)))
check("แยกแพ็กเก็ตเดียวได้", len(p.feed(pkt1)) == 1)
check("แยกสองแพ็กเก็ตติดกันได้", len(p.feed(pkt2 + pkt1)) == 2)

p = rtk.RTCM3Parser()
check("รับข้อมูลทีละครึ่งได้", len(p.feed(pkt1[:20])) == 0 and len(p.feed(pkt1[20:])) == 1)

p = rtk.RTCM3Parser()
check("ข้าม preamble ปลอมได้", len(p.feed(b"\xD3\x00\x05junk" + pkt1)) == 1)

p = rtk.RTCM3Parser()
bad = bytearray(make_rtcm(bytes(range(40))))
bad[-1] ^= 0xFF
check("ทิ้งแพ็กเก็ต CRC ผิด", len(p.feed(bytes(bad))) == 0)


def crc24q_reference(data: bytes) -> int:
    """CRC-24Q แบบตาราง (RTCM 10403 / Qualcomm) สร้างจากนิยาม polynomial ตรง ๆ

    ใช้เป็นตัวเทียบอิสระกับ rtk.crc24q ที่เป็นแบบ bitwise
    """
    poly = 0x1864CFB
    table = []
    for i in range(256):
        crc = i << 16
        for _ in range(8):
            crc <<= 1
            if crc & 0x1000000:
                crc ^= poly
        table.append(crc & 0xFFFFFF)

    crc = 0
    for b in data:
        crc = ((crc << 8) & 0xFFFFFF) ^ table[((crc >> 16) ^ b) & 0xFF]
    return crc


import random  # noqa: E402

random.seed(20260803)
mismatch = 0
for _ in range(500):
    blob = bytes(random.getrandbits(8) for _ in range(random.randint(1, 300)))
    if rtk.crc24q(blob) != crc24q_reference(blob):
        mismatch += 1
check("crc24q ตรงกับตัวเทียบอิสระ 500 ชุด", mismatch == 0, f"ต่างกัน {mismatch} ชุด")
check("crc24q อยู่ในช่วง 24 บิตเสมอ", all(0 <= rtk.crc24q(bytes([i])) <= 0xFFFFFF for i in range(256)))

# --- 7. UBX ---------------------------------------------------------------
print("\n[7] ข้อความ UBX")
msg = rtk.build_ubx_tmode3(60, 20000, mode=1)
check("TMODE3 ยาว 48 ไบต์", len(msg) == 48, f"len={len(msg)}")
check("TMODE3 header ถูกต้อง", msg[:6] == b"\xB5\x62\x06\x71\x28\x00")
check("TMODE3 checksum ถูกต้อง", msg[-2:] == rtk.ubx_checksum(msg[2:-2]))
check("TMODE3 mode = 1", msg[6 + 2] == 1)

lla = rtk.build_ubx_tmode3_fixed_lla(18.8105000, 98.9567000, 300.0)
check("TMODE3-LLA ยาว 48 ไบต์", len(lla) == 48)
check("TMODE3-LLA checksum ถูกต้อง", lla[-2:] == rtk.ubx_checksum(lla[2:-2]))
import struct  # noqa: E402
flags = struct.unpack_from("<H", lla, 6 + 2)[0]
check("TMODE3-LLA flags = mode2 + lla", flags == 0x0102, hex(flags))
lat_e7 = struct.unpack_from("<i", lla, 6 + 4)[0]
check("TMODE3-LLA lat ถูกต้อง", lat_e7 == 188105000, str(lat_e7))

# --- 8. แปลง waypoint แบบเดิม --------------------------------------------
print("\n[8] ความเข้ากันได้ย้อนหลัง (payload แบบพิกัดล้วน)")
from app.models import Waypoint  # noqa: E402

conv = mission.waypoints_to_items(
    [Waypoint(lat=18.81, lng=98.95), Waypoint(lat=18.82, lng=98.96)],
    default_alt=1.0,
    home={"lat": 18.83, "lng": 98.97, "alt": 300.0},
)
check("แทรก HOME ให้อัตโนมัติ", len(conv) == 3)
check("HOME ใช้ค่าจากบอร์ด", abs(conv[0].lat - 18.83) < 1e-9 and conv[0].frame == 0)
check("waypoint ใช้ frame 3", conv[1].frame == 3 and conv[2].frame == 3)
check("alt ถูกใส่ให้", abs(conv[1].alt - 1.0) < 1e-9)

conv2 = mission.waypoints_to_items([Waypoint(lat=18.81, lng=98.95)], 0.0, None)
check("ไม่มี HOME -> ใช้จุดแรก", abs(conv2[0].lat - 18.81) < 1e-9)

print("\n" + "=" * 74)
print(f"ผลรวม: ผ่าน {PASS} / ล้มเหลว {FAIL}")
print("=" * 74)
sys.exit(1 if FAIL else 0)
