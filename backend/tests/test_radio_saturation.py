"""จำลองลิงก์วิทยุที่อิ่มตัว — สถานการณ์จริงจากล็อกของผู้ใช้

รันด้วย:  python tests/test_radio_saturation.py     (ไม่ต้องรัน backend ก่อน)

ล็อกจริงที่เจอ
    Heartbeat received! Locked onto System 1, Component 1.
    Device COM4 is dead                       <-- เขียนพอร์ตไม่ลงตั้งแต่แรก
    ...
    NTRIP Connected! Receiving RTCM3 data...
    [Health] event loop ถูกบล็อกนาน 3031 / 5015 / 9047 / 18078 ms
    Sending MISSION_COUNT: 338 (Attempt 1..4)  <-- ล้มทั้ง 4 ครั้ง
    [Mission] upload ถูกยกเลิก

สาเหตุที่ไล่ได้
    1. วิทยุ 57600 ส่งได้ราว 5.7 KB/s แต่ RTCM ต้องการ 1.61 KB/s ที่ 5 Hz
       เมื่อแตกเป็น MAVLink fragment แล้วเกินความจุจริง บัฟเฟอร์พอร์ตจึงเต็มตลอด
    2. แพ็กเก็ตภารกิจที่เขียนตามมาต้องรอคิว จนชน write_timeout (2 วินาที)
    3. pymavlink จับ exception แล้วพิมพ์ "Device COMx is dead"
       พร้อม **คืน -1 เฉย ๆ ไม่โยนต่อ** แพ็กเก็ตนั้นหายไปโดยไม่มีใครรู้
    4. ระหว่างอัปโหลด โค้ดหยุดแต่ telemetry แต่ปล่อย RTCM ยิงต่อ
       ลิงก์จึงไม่เคยว่างพอให้ MISSION_COUNT ผ่าน
"""
import asyncio
import io
import os
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

from app import mission, rtk, state  # noqa: E402
from app.models import MissionItem  # noqa: E402

PASS = FAIL = 0


def check(name, cond, detail=""):
    global PASS, FAIL
    if cond:
        PASS += 1
    else:
        FAIL += 1
        print(f"  x FAIL: {name} {detail}")


BAUD = 57600
# ความจุ "จริง" ของวิทยุ SiK ไม่เท่ากับ baud ของพอร์ต
#
# 57600 baud บนสาย = 5760 ไบต์/วินาที ในทางทฤษฎี แต่ SiK ที่ air rate 64 kbps
# มีทั้ง ECC, การสลับช่อง, duty cycle และต้องแบ่งช่องให้ข้อมูลขาลงด้วย
# ปริมาณที่ส่งขึ้นได้จริงจึงเหลือราว 1/3  ตรงกับที่วัดจากเครื่องผู้ใช้:
# ต้องการ 1.61 KB/s แต่ส่งเข้าบอร์ดได้จริง 0.64 KB/s
BYTES_PER_SEC = 1800.0
BUFFER_LIMIT = 4096                  # บัฟเฟอร์ขาออกของไดรเวอร์
WRITE_TIMEOUT = 2.0


class FakePort:
    """บัฟเฟอร์ขาออกที่ระบายตามความเร็ว baud จริง"""

    def __init__(self):
        self.out_waiting = 0
        self.lock = threading.Lock()
        self._stop = threading.Event()
        self.t = threading.Thread(target=self._drain, daemon=True, name="port-drain")
        self.t.start()

    def _drain(self):
        last = time.time()
        while not self._stop.is_set():
            time.sleep(0.02)
            now = time.time()
            drained = (now - last) * BYTES_PER_SEC
            last = now
            with self.lock:
                self.out_waiting = max(0, self.out_waiting - drained)

    def push(self, n):
        """คืน True ถ้าใส่ลงบัฟเฟอร์ได้ภายใน write_timeout"""
        end = time.time() + WRITE_TIMEOUT
        while time.time() < end:
            with self.lock:
                if self.out_waiting + n <= BUFFER_LIMIT:
                    self.out_waiting += n
                    return True
            time.sleep(0.01)
        return False

    def stop(self):
        self._stop.set()


class SatVehicle:
    """บอร์ดบนลิงก์ที่อิ่มตัว — เลียนแบบพฤติกรรม pymavlink ตอนเขียนไม่ลง"""

    target_system = 1
    target_component = 1

    def __init__(self, port):
        self.port = port
        self.portdead = False
        self.mission_sent = 0
        self.mission_lost = 0
        self.rtcm_sent = 0
        self.counts = []
        self.cleared = 0
        self.mav = self._Mav(self)

    def _write(self, nbytes, kind):
        ok = self.port.push(nbytes)
        if not ok:
            # นี่คือจุดที่ pymavlink พิมพ์ "Device COMx is dead" แล้วคืน -1
            if not self.portdead:
                self.portdead = True
            if kind == "mission":
                self.mission_lost += 1
            return False
        if kind == "mission":
            self.mission_sent += 1
        else:
            self.rtcm_sent += 1
        return True

    class _Mav:
        def __init__(self, o):
            self.o = o

        def gps_rtcm_data_send(self, flags, length, data):
            self.o._write(190, "rtcm")       # 180 ไบต์ + หัว MAVLink

        def _mission(self, *a, **k):
            self.o._write(50, "mission")

        def __getattr__(self, n):
            if n.endswith("_send"):
                return self._mission
            raise AttributeError(n)

    def waypoint_clear_all_send(self):
        self.cleared += 1
        self._write(20, "mission")

    def waypoint_count_send(self, n):
        self.counts.append(n)
        self._write(20, "mission")


class LagMeter:
    def __init__(self, interval=0.02):
        self.interval = interval
        self.max_lag_ms = 0.0
        self._stop = False

    async def run(self):
        while not self._stop:
            t0 = time.monotonic()
            await asyncio.sleep(self.interval)
            self.max_lag_ms = max(
                self.max_lag_ms, (time.monotonic() - t0 - self.interval) * 1000
            )

    def stop(self):
        self._stop = True


def rtcm_packet(mtype=1075, n=210):
    p = bytearray(n)
    p[0] = (mtype >> 4) & 0xFF
    p[1] = (mtype & 0x0F) << 4
    body = bytes([0xD3, (n >> 8) & 3, n & 0xFF]) + bytes(p)
    c = rtk.crc24q(body)
    return body + bytes([(c >> 16) & 0xFF, (c >> 8) & 0xFF, c & 0xFF])


def items(n):
    return [
        MissionItem(seq=i, frame=3, command=16, lat=18.81 + i * 1e-5, lng=98.95, alt=1.0)
        for i in range(n)
    ]


def start_flood(hz=5):
    """RTCM ไหลเข้าเหมือน caster จริงที่ 5 Hz (GPS MSM5 + GLONASS MSM5)"""
    stop = threading.Event()

    def run():
        while not stop.is_set():
            for t, size in ((1075, 219), (1085, 98)):
                rtk.inject_rtcm_to_pixhawk(rtcm_packet(t, size))
            time.sleep(1.0 / hz)

    th = threading.Thread(target=run, daemon=True, name="ntrip-flood")
    th.start()
    return stop, th


async def main():
    print("=" * 74)
    print("  ลิงก์วิทยุอิ่มตัว: RTCM 5 Hz + อัปโหลดภารกิจ 338 จุด")
    print("=" * 74)
    print(f"  วิทยุ {BAUD} baud = {BYTES_PER_SEC:.0f} ไบต์/วินาที | บัฟเฟอร์ {BUFFER_LIMIT} ไบต์")

    port = FakePort()
    v = SatVehicle(port)
    state.vehicle = v
    state.cancel_mission_flag = False
    state.mission_op = None
    state.mission_task = None
    state.mission_events["ack"] = None
    state.mission_events["requests"].clear()

    rtk.resume_rtcm()
    rtk.start_rtcm_sender()
    stop_flood, flooder = start_flood(hz=5)

    meter = LagMeter()
    mt = asyncio.create_task(meter.run())
    await asyncio.sleep(2.0)          # ให้ RTCM อัดลิงก์จนอิ่มก่อน

    print(f"\n[1] ก่อนอัปโหลด: RTCM กำลังอัดลิงก์อยู่")
    backlog = rtk.port_backlog()
    print(f"     งานค้างในบัฟเฟอร์ {backlog:.0f} ไบต์ | เพดานที่ตั้งไว้ {rtk.RTCM_BACKLOG_LIMIT}")
    print(f"     RTCM ส่งออก {v.rtcm_sent} | เลื่อนไว้ {rtk.rtcm_stats['deferred']}")
    check("ตัวกันงานค้างทำงาน (ไม่ปล่อยให้บัฟเฟอร์เต็ม)",
          backlog <= BUFFER_LIMIT * 0.9, f"{backlog:.0f} ไบต์")
    check("มีการเลื่อน RTCM ออกไปจริง", rtk.rtcm_stats["deferred"] > 0,
          str(rtk.rtcm_stats["deferred"]))

    print("[2] อัปโหลดภารกิจ 338 จุด ขณะ RTCM ยังไหลเข้าอยู่")
    lost_before = v.mission_lost
    v.portdead = False
    task = await mission.start_upload(items(338))

    for _ in range(120):
        if v.counts:
            break
        await asyncio.sleep(0.05)

    print(f"     RTCM ถูกหยุดระหว่างโอน: {rtk.rtcm_paused()}")
    print(f"     MISSION_COUNT ส่งได้: {len(v.counts)} ครั้ง | แพ็กเก็ตภารกิจที่หาย {v.mission_lost - lost_before}")
    check("RTCM ถูกหยุดระหว่างโอนภารกิจ", rtk.rtcm_paused())
    check("MISSION_COUNT ส่งออกไปได้", len(v.counts) > 0, str(v.counts))
    check("MISSION_COUNT ไม่ต้องลองซ้ำหลายครั้ง", len(v.counts) <= 2,
          f"ลองไป {len(v.counts)} ครั้ง")
    check("ไม่มีแพ็กเก็ตภารกิจหาย", v.mission_lost == lost_before,
          f"หายไป {v.mission_lost - lost_before}")
    check("พอร์ตไม่เข้าสถานะเขียนไม่ลง", not v.portdead)

    print("[3] ป้อนรายการครบ 338 จุด")
    # ต้องป้อนจากเธรดแยก เพราะของจริง _send_mission_item ถูกเรียกจากเธรด MAVLink
    # ไม่ใช่จาก event loop (ถ้าเรียกตรงจากลูปนี้ ตัววัด lag จะจับตัวเทสต์เอง)
    from app import mavlink_link
    from pymavlink import mavutil

    done = threading.Event()
    elapsed = {}

    def feeder():
        t0 = time.time()
        for seq in range(338):
            state.mission_events["requests"][seq] = time.time()
            mission.telemetry_data["missionProgress"]["current"] = seq
            with state.vehicle_lock:
                mavlink_link._send_mission_item(seq)
        elapsed["dt"] = time.time() - t0
        state.mission_events["ack"] = mavutil.mavlink.MAV_MISSION_ACCEPTED
        done.set()

    meter.max_lag_ms = 0.0
    threading.Thread(target=feeder, daemon=True, name="mavlink-feeder").start()
    await asyncio.wait_for(asyncio.shield(task), timeout=60.0)
    dt = elapsed.get("dt", 0.0)

    print(f"     ส่ง 338 รายการใน {dt:.2f} s | หายไป {v.mission_lost - lost_before} รายการ")
    print(f"     lag ของ event loop ระหว่างโอน {meter.max_lag_ms:.0f} ms")
    check("ส่งรายการครบโดยไม่มีตัวไหนหาย", v.mission_lost == lost_before,
          f"หาย {v.mission_lost - lost_before}")
    check("event loop ไม่ถูกบล็อกเกิน 250 ms", meter.max_lag_ms < 250,
          f"{meter.max_lag_ms:.0f} ms")

    print("[4] RTCM ต้องกลับมาไหลเองหลังโอนเสร็จ")
    await asyncio.sleep(1.0)
    check("RTCM กลับมาทำงาน", not rtk.rtcm_paused())
    before = v.rtcm_sent
    await asyncio.sleep(1.5)
    print(f"     RTCM ส่งเพิ่ม {v.rtcm_sent - before} แพ็กเก็ตใน 1.5 วินาที")
    check("RTCM ไหลต่อจริง", v.rtcm_sent > before)

    print("[5] รายงานเมื่อพอร์ตเขียนไม่ลง (ห้ามล้มเหลวเงียบ ๆ)")
    from app import mavlink_link as ml
    v.portdead = True
    check("ตรวจพบสถานะพอร์ตเขียนไม่ลง", ml.port_write_dead())
    ml.clear_port_write_dead()
    check("ล้างสถานะได้", not ml.port_write_dead())

    # เก็บกวาด
    stop_flood.set()
    flooder.join(timeout=2.0)
    rtk.stop_rtcm_sender(timeout=2.0)
    rtk.resume_rtcm()
    meter.stop()
    mt.cancel()
    try:
        await mt
    except asyncio.CancelledError:
        pass
    port.stop()
    state.vehicle = None

    print("=" * 74)
    print(f"ผลรวม: ผ่าน {PASS} / ล้มเหลว {FAIL}")
    print("=" * 74)
    return 1 if FAIL else 0


sys.exit(asyncio.run(main()))
