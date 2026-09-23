"""ทดสอบสถานการณ์จริงที่หนักที่สุด: อัปโหลดภารกิจขณะ RTK ยิงเต็มลิงก์

รันด้วย:  python tests/test_stress_combined.py     (ไม่ต้องรัน backend ก่อน)

ทำไมต้องรวมกันทดสอบ
    แต่ละชุดที่มีอยู่ทดสอบทีละเรื่อง (ภารกิจอย่างเดียว / RTCM อย่างเดียว)
    แต่อาการค้างที่ผู้ใช้เจอเกิดตอน "ทำพร้อมกัน" คือ RTCM ยัดข้อมูลจนบัฟเฟอร์
    พอร์ตเต็ม แล้วแพ็กเก็ตภารกิจที่ตามมาเขียนไม่ลง ต้องรอจนครบ write_timeout
    ชุดนี้จำลองการแย่งพอร์ตกันจริงและวัดว่า event loop ยังเดินอยู่ไหม
"""
import asyncio
import io
import os
import random
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

from app import mission, rtk, state  # noqa: E402
from app.models import MissionItem  # noqa: E402
from app.routers import pixhawk as pixhawk_api  # noqa: E402

PASS = FAIL = 0


def check(name, cond, detail=""):
    global PASS, FAIL
    if cond:
        PASS += 1
    else:
        FAIL += 1
        print(f"  x FAIL: {name} {detail}")


class ContendedPort:
    """พอร์ตเดียวที่ทุกฝ่ายต้องแย่งกันเขียน

    เขียนได้ทีละรายเท่านั้น (เหมือนพอร์ตอนุกรมจริง) และยิ่งมีคิวค้างมาก
    ยิ่งเขียนช้าลง เลียนแบบบัฟเฟอร์วิทยุที่เต็ม
    """

    target_system = 1
    target_component = 1

    def __init__(self, base_delay=0.05):
        self.base_delay = base_delay
        self.lock = threading.Lock()
        self.rtcm_writes = 0
        self.mission_writes = 0
        self.max_hold_ms = 0.0
        self.mav = self._Mav(self)

    def _write(self, kind):
        with self.lock:
            t0 = time.monotonic()
            time.sleep(self.base_delay)
            self.max_hold_ms = max(self.max_hold_ms, (time.monotonic() - t0) * 1000)
            if kind == "rtcm":
                self.rtcm_writes += 1
            else:
                self.mission_writes += 1

    class _Mav:
        def __init__(self, outer):
            self.outer = outer

        def gps_rtcm_data_send(self, *a, **k):
            self.outer._write("rtcm")

        def _mission(self, *a, **k):
            self.outer._write("mission")

        def __getattr__(self, name):
            if name.endswith("_send"):
                return self._mission
            raise AttributeError(name)

    def waypoint_clear_all_send(self):
        self._write("mission")

    def waypoint_count_send(self, n):
        self._write("mission")

    def mode_mapping(self):
        return {"AUTO": 10, "MANUAL": 0, "HOLD": 4}


class LagMeter:
    def __init__(self, interval=0.02):
        self.interval = interval
        self.max_lag_ms = 0.0
        self.over_250 = 0
        self.samples = 0
        self._stop = False

    async def run(self):
        while not self._stop:
            t0 = time.monotonic()
            await asyncio.sleep(self.interval)
            lag = (time.monotonic() - t0 - self.interval) * 1000
            self.samples += 1
            self.max_lag_ms = max(self.max_lag_ms, lag)
            if lag > 250:
                self.over_250 += 1

    def stop(self):
        self._stop = True


def rtcm_packet(mtype=1074, n=200):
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


async def main():
    print("=" * 74)
    print("  อัปโหลดภารกิจขณะ RTK ยิงเต็มลิงก์ (สถานการณ์ที่ผู้ใช้เจอค้าง)")
    print("=" * 74)

    LIMIT = 250.0

    port = ContendedPort(base_delay=0.05)
    state.vehicle = port
    state.mission_events["ack"] = None
    state.mission_events["requests"].clear()

    meter = LagMeter()
    mt = asyncio.create_task(meter.run())
    await asyncio.sleep(0.15)

    # RTCM ยิงเข้ามา 20 Hz ตลอดการทดสอบ (มากกว่าที่ลิงก์รับไหวมาก)
    rtk.start_rtcm_sender()
    stop_flood = threading.Event()

    def flood():
        while not stop_flood.is_set():
            rtk.inject_rtcm_to_pixhawk(rtcm_packet(random.choice([1074, 1084, 1094])))
            time.sleep(0.05)

    flooder = threading.Thread(target=flood, daemon=True, name="rtcm-flood")
    flooder.start()

    print("\n[1] อัปโหลดภารกิจ 80 จุดขณะ RTCM ยิงเต็มลิงก์")
    await mission.start_upload(items(80))
    await asyncio.sleep(2.5)
    print(f"     lag สูงสุด {meter.max_lag_ms:.0f} ms | เกิน 250 ms {meter.over_250} ครั้ง")
    print(f"     เขียนพอร์ต: RTCM {port.rtcm_writes} / ภารกิจ {port.mission_writes}")
    # RTCM ต้องถูกหยุดระหว่างโอนภารกิจ ลิงก์จะได้ว่างพอให้แพ็กเก็ตภารกิจผ่าน
    # (เดิมปล่อยให้ยิงต่อ MISSION_COUNT จึงเขียนไม่ลงและล้มทุกครั้ง)
    check("RTCM ถูกหยุดระหว่างโอนภารกิจ", rtk.rtcm_paused())
    # อนุญาตให้แพ็กเก็ตที่ "กำลังเขียนอยู่" ตอนสั่งหยุดหลุดผ่านได้
    # หนึ่งแพ็กเก็ต RTCM = 2 fragment การกันให้เหลือศูนย์เป๊ะต้องบล็อกผู้เรียก
    # ให้รอเธรดเขียนจบ ซึ่งไม่คุ้ม — 380 ไบต์ไม่ทำให้ MISSION_COUNT ล้ม
    check("RTCM แทบไม่แย่งพอร์ตเลย (เหลือได้แค่แพ็กเก็ตที่ค้างอยู่)",
          port.rtcm_writes <= 2, f"{port.rtcm_writes} ครั้ง")
    check("แพ็กเก็ตภารกิจถูกส่งได้", port.mission_writes > 0, str(port.mission_writes))
    check(f"event loop ไม่ถูกบล็อกเกิน {LIMIT:.0f} ms", meter.max_lag_ms < LIMIT,
          f"{meter.max_lag_ms:.0f} ms")

    print("[1b] RTCM ต้องกลับมาไหลเองหลังโอนเสร็จ")
    await mission.cancel_current(quiet=True)
    await asyncio.sleep(0.5)
    check("RTCM กลับมาทำงานหลังโอนจบ", not rtk.rtcm_paused())
    before_rtcm = port.rtcm_writes
    await asyncio.sleep(1.0)
    check("RTCM ไหลต่อจริง", port.rtcm_writes > before_rtcm,
          f"{port.rtcm_writes} vs {before_rtcm}")

    print("[2] กดยกเลิกกลางคันขณะลิงก์ยังเต็ม")
    t0 = time.time()
    await mission.cancel_current()
    cancel_s = time.time() - t0
    print(f"     ยกเลิกใช้เวลา {cancel_s:.2f} s")
    check("ยกเลิกเสร็จภายใน 4 วินาที", cancel_s < 4.0, f"{cancel_s:.2f}s")
    check("สถานะถูกล้าง", state.mission_task is None and state.mission_op is None)

    print("[3] สั่ง arm / เปลี่ยนโหมดขณะลิงก์เต็ม (คำสั่งด้านความปลอดภัย)")
    meter.max_lag_ms = 0.0
    t0 = time.time()
    await pixhawk_api._send_command_robust(400, 0)     # DISARM
    disarm_s = time.time() - t0
    print(f"     DISARM ใช้เวลา {disarm_s:.2f} s | lag สูงสุด {meter.max_lag_ms:.0f} ms")
    check("สั่ง DISARM ได้ภายใน 5 วินาที", disarm_s < 5.0, f"{disarm_s:.2f}s")
    check(f"ไม่บล็อกเกิน {LIMIT:.0f} ms", meter.max_lag_ms < LIMIT, f"{meter.max_lag_ms:.0f} ms")

    print("[4] ดาวน์โหลดภารกิจขณะลิงก์เต็ม")
    meter.max_lag_ms = 0.0
    state.mission_events["count"] = 50
    state.mission_events["items"].clear()
    await mission.start_download()
    await asyncio.sleep(2.0)
    print(f"     lag สูงสุด {meter.max_lag_ms:.0f} ms")
    check(f"ดาวน์โหลดไม่บล็อกเกิน {LIMIT:.0f} ms", meter.max_lag_ms < LIMIT,
          f"{meter.max_lag_ms:.0f} ms")
    await mission.cancel_current(quiet=True)

    print("[5] สลับอัปโหลด/ยกเลิกรัว ๆ 8 รอบ")
    meter.max_lag_ms = 0.0
    for i in range(8):
        state.mission_events["ack"] = None
        state.mission_events["requests"].clear()
        await mission.start_upload(items(40))
        await asyncio.sleep(0.15)
        await mission.cancel_current(quiet=True)
    leftover = [t for t in asyncio.all_tasks() if "run_guarded" in str(t.get_coro())]
    print(f"     lag สูงสุด {meter.max_lag_ms:.0f} ms | task ค้าง {len(leftover)}")
    check("ไม่มี task ภารกิจค้าง", len(leftover) == 0, str(len(leftover)))
    check(f"สลับรัว ๆ ไม่บล็อกเกิน {LIMIT:.0f} ms", meter.max_lag_ms < LIMIT,
          f"{meter.max_lag_ms:.0f} ms")
    check("กล่องความคืบหน้าถูกล้าง", mission.telemetry_data["missionProgress"]["type"] is None)

    print("[6] บอร์ดหลุดขณะลิงก์เต็มและมีงานค้าง")
    state.mission_events["ack"] = None
    state.mission_events["requests"].clear()
    task = await mission.start_upload(items(60))
    await asyncio.sleep(0.4)
    state.vehicle = None
    t0 = time.time()
    try:
        await asyncio.wait_for(asyncio.shield(task), timeout=8.0)
        stopped = True
    except asyncio.TimeoutError:
        stopped = False
    print(f"     งานหยุดเองใน {time.time() - t0:.2f} s")
    check("งานหยุดเองเมื่อบอร์ดหลุด", stopped)
    check("กล่องความคืบหน้าถูกล้าง", mission.telemetry_data["missionProgress"]["type"] is None)

    # เก็บกวาด
    stop_flood.set()
    flooder.join(timeout=2.0)
    rtk.stop_rtcm_sender(timeout=2.0)
    meter.stop()
    mt.cancel()
    try:
        await mt
    except asyncio.CancelledError:
        pass
    state.vehicle = None

    print(f"\n     ตัวอย่าง lag ที่เก็บได้ {meter.samples} ครั้ง")
    print("=" * 74)
    print(f"ผลรวม: ผ่าน {PASS} / ล้มเหลว {FAIL}")
    print("=" * 74)
    return 1 if FAIL else 0


sys.exit(asyncio.run(main()))
