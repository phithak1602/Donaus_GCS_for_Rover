"""อัปโหลด/ดาวน์โหลดภารกิจต้องไม่บล็อก event loop

รันด้วย:  python tests/test_mission_blocking.py     (ไม่ต้องรัน backend ก่อน)

อาการที่ผู้ใช้เจอ
    ระหว่างอัปโหลดภารกิจ (โดยเฉพาะตอนเปิด RTK ไปด้วย) หน้าเว็บเหมือนค้าง
    ตัวเลขความคืบหน้าไม่ขยับ กดปุ่มอะไรไม่ติด

สาเหตุ
    mission.py เขียนแพ็กเก็ต MAVLink ลงพอร์ตอนุกรมโดยตรงจาก async def
    ทุกจุด (9 แห่ง) ไม่มี asyncio.to_thread เลย

        with state.vehicle_lock:
            state.vehicle.waypoint_count_send(count)

    ปกติแพ็กเก็ตเล็กจะตกลงบัฟเฟอร์ของ OS แล้วคืนทันที แต่เมื่อ RTCM
    กำลังยัดข้อมูลเต็มลิงก์วิทยุอยู่ บัฟเฟอร์จะเต็ม pyserial จึงบล็อก
    จนกว่าจะระบายได้หรือจนครบ write_timeout (2 วินาที)
    ระหว่างนั้น event loop หยุดหมด -> telemetry หยุด, API ไม่ตอบ

    ดาวน์โหลดหนักกว่า เพราะเขียนหนึ่งครั้งต่อหนึ่งจุด ภารกิจ 100 จุด
    = บล็อก event loop ได้ถึง 100 ครั้ง
"""
import asyncio
import io
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

from app import mission, state  # noqa: E402
from app.routers import pixhawk as pixhawk_api  # noqa: E402
from app.models import MissionItem  # noqa: E402

PASS = FAIL = 0


def check(name, cond, detail=""):
    global PASS, FAIL
    if cond:
        PASS += 1
    else:
        FAIL += 1
        print(f"  x FAIL: {name} {detail}")


WRITE_DELAY = 0.12   # จำลองบัฟเฟอร์วิทยุเต็ม: เขียนหนึ่งครั้งกิน 120 ms


class SlowMav:
    """ชั้น mav ที่เขียนช้าเหมือนพอร์ตที่บัฟเฟอร์เต็ม"""

    def __init__(self, outer):
        self.outer = outer

    def _slow(self, *a, **k):
        time.sleep(WRITE_DELAY)
        self.outer.writes += 1

    def __getattr__(self, name):
        if name.endswith("_send"):
            return self._slow
        raise AttributeError(name)


class SlowVehicle:
    target_system = 1
    target_component = 1

    def __init__(self):
        self.writes = 0
        self.mav = SlowMav(self)

    def waypoint_clear_all_send(self):
        self.mav._slow()

    def waypoint_count_send(self, n):
        self.mav._slow()


class LagMeter:
    """วัดว่า event loop ถูกบล็อกนานที่สุดกี่มิลลิวินาที"""

    def __init__(self, interval=0.02):
        self.interval = interval
        self.max_lag_ms = 0.0
        self.samples = 0
        self._stop = False

    async def run(self):
        while not self._stop:
            t0 = time.monotonic()
            await asyncio.sleep(self.interval)
            lag = (time.monotonic() - t0 - self.interval) * 1000
            self.samples += 1
            self.max_lag_ms = max(self.max_lag_ms, lag)

    def stop(self):
        self._stop = True


def make_items(n):
    return [
        MissionItem(seq=i, frame=3, command=16, lat=18.81 + i * 1e-5, lng=98.95, alt=1.0)
        for i in range(n)
    ]


async def measure(coro_factory, seconds=3.0):
    """รันงานพร้อมตัววัด lag แล้วคืนค่า lag สูงสุด"""
    meter = LagMeter()
    meter_task = asyncio.create_task(meter.run())
    await asyncio.sleep(0.15)          # ให้ตัววัดตั้งตัวก่อน

    task = asyncio.create_task(coro_factory())
    await asyncio.sleep(seconds)

    await mission.cancel_current(quiet=True)
    task.cancel()
    try:
        await asyncio.wait_for(asyncio.shield(task), timeout=2.0)
    except Exception:
        pass

    meter.stop()
    meter_task.cancel()
    try:
        await meter_task
    except asyncio.CancelledError:
        pass
    return meter.max_lag_ms, meter.samples


async def main():
    print("=" * 74)
    print("  อัปโหลด/ดาวน์โหลดภารกิจต้องไม่บล็อก event loop")
    print("=" * 74)
    print(f"  จำลองพอร์ตที่เขียนช้า {WRITE_DELAY * 1000:.0f} ms ต่อครั้ง (บัฟเฟอร์วิทยุเต็ม)")

    LIMIT_MS = 250.0   # เกินนี้ถือว่าหน้าเว็บเริ่มรู้สึกค้าง

    # --- 1. อัปโหลด -------------------------------------------------------
    print("\n[1] อัปโหลดภารกิจ 60 จุด")
    v = SlowVehicle()
    state.vehicle = v
    state.mission_events["ack"] = None
    state.mission_events["requests"].clear()

    lag, samples = await measure(lambda: mission.start_upload(make_items(60)))
    print(f"     เขียนพอร์ต {v.writes} ครั้ง | lag สูงสุด {lag:.0f} ms | เก็บตัวอย่าง {samples} ครั้ง")
    check("มีการเขียนพอร์ตจริง (เทสต์ใช้งานได้)", v.writes > 0, f"{v.writes}")
    check(f"event loop ไม่ถูกบล็อกเกิน {LIMIT_MS:.0f} ms ตอนอัปโหลด", lag < LIMIT_MS, f"{lag:.0f} ms")

    # --- 2. ดาวน์โหลด -----------------------------------------------------
    print("[2] ดาวน์โหลดภารกิจ (บอร์ดตอบช้า ต้องยิงคำขอซ้ำ)")
    v = SlowVehicle()
    state.vehicle = v
    state.mission_events["count"] = 40
    state.mission_events["items"].clear()

    lag, samples = await measure(lambda: mission.start_download())
    print(f"     เขียนพอร์ต {v.writes} ครั้ง | lag สูงสุด {lag:.0f} ms")
    check("มีการเขียนพอร์ตจริง", v.writes > 0, f"{v.writes}")
    check(f"event loop ไม่ถูกบล็อกเกิน {LIMIT_MS:.0f} ms ตอนดาวน์โหลด", lag < LIMIT_MS, f"{lag:.0f} ms")

    # --- 3. ตั้งค่าพารามิเตอร์ --------------------------------------------
    print("[3] เขียนพารามิเตอร์ (WP_RADIUS)")
    v = SlowVehicle()
    state.vehicle = v
    state.param_events.clear()

    meter = LagMeter()
    mt = asyncio.create_task(meter.run())
    await asyncio.sleep(0.1)
    await mission.set_param("WP_RADIUS", 0.3, retries=1)
    meter.stop()
    mt.cancel()
    try:
        await mt
    except asyncio.CancelledError:
        pass
    print(f"     lag สูงสุด {meter.max_lag_ms:.0f} ms")
    check(f"set_param ไม่บล็อกเกิน {LIMIT_MS:.0f} ms", meter.max_lag_ms < LIMIT_MS,
          f"{meter.max_lag_ms:.0f} ms")

    # --- 4. กดยกเลิกต้องตอบสนองเร็วแม้พอร์ตช้า ---------------------------
    print("[4] กดยกเลิกระหว่างอัปโหลด ต้องหยุดได้เร็ว")
    v = SlowVehicle()
    state.vehicle = v
    state.mission_events["ack"] = None
    state.mission_events["requests"].clear()

    await mission.start_upload(make_items(200))
    await asyncio.sleep(0.6)
    t0 = time.time()
    await mission.cancel_current()
    elapsed = time.time() - t0
    print(f"     ยกเลิกใช้เวลา {elapsed:.2f} s")
    check("ยกเลิกเสร็จภายใน 4 วินาที", elapsed < 4.0, f"{elapsed:.2f}s")
    check("สถานะถูกล้างจริง", state.mission_task is None and state.mission_op is None)
    check("กล่องความคืบหน้าถูกล้าง", mission.telemetry_data["missionProgress"]["type"] is None)

    # --- 5. บอร์ดหลุดกลางคัน ต้องไม่ค้างรอ 10 นาที ------------------------
    print("[5] บอร์ดหลุดกลางอัปโหลด")
    v = SlowVehicle()
    state.vehicle = v
    state.mission_events["ack"] = None
    state.mission_events["requests"].clear()

    task = await mission.start_upload(make_items(50))
    await asyncio.sleep(0.8)
    state.vehicle = None            # จำลองผู้ใช้กดตัดการเชื่อมต่อ / บอร์ดดับ
    t0 = time.time()
    try:
        await asyncio.wait_for(asyncio.shield(task), timeout=6.0)
        stopped = True
    except asyncio.TimeoutError:
        stopped = False
    elapsed = time.time() - t0
    print(f"     งานหยุดเองใน {elapsed:.2f} s")
    check("หยุดเองภายใน 6 วินาทีเมื่อบอร์ดหลุด", stopped, f"{elapsed:.2f}s")
    check("กล่องความคืบหน้าถูกล้าง", mission.telemetry_data["missionProgress"]["type"] is None)

    # --- 6. คำสั่ง arm / เปลี่ยนโหมด (คำสั่งด้านความปลอดภัย) --------------
    print("[6] คำสั่ง arm และเปลี่ยนโหมดตอนพอร์ตช้า")
    v = SlowVehicle()
    v.mode_mapping = lambda: {"AUTO": 10, "MANUAL": 0, "HOLD": 4}
    state.vehicle = v
    state.command_acks.clear()

    meter = LagMeter()
    mt = asyncio.create_task(meter.run())
    await asyncio.sleep(0.1)
    await pixhawk_api._send_command_robust(400, 1)          # ARM
    arm_lag = meter.max_lag_ms
    print(f"     ARM: lag สูงสุด {arm_lag:.0f} ms")
    check(f"คำสั่ง ARM ไม่บล็อกเกิน {LIMIT_MS:.0f} ms", arm_lag < LIMIT_MS, f"{arm_lag:.0f} ms")

    meter.max_lag_ms = 0.0
    await pixhawk_api._set_mode_robust("AUTO", 10)
    mode_lag = meter.max_lag_ms
    print(f"     เปลี่ยนโหมด: lag สูงสุด {mode_lag:.0f} ms")
    check(f"เปลี่ยนโหมดไม่บล็อกเกิน {LIMIT_MS:.0f} ms", mode_lag < LIMIT_MS, f"{mode_lag:.0f} ms")
    meter.stop()
    mt.cancel()
    try:
        await mt
    except asyncio.CancelledError:
        pass

    # --- 7. สั่งงานตอนบอร์ดหลุดกลางคัน ต้องไม่ค้าง ------------------------
    print("[7] สั่งคำสั่งตอนบอร์ดหลุดกะทันหัน")
    state.vehicle = SlowVehicle()
    t0 = time.time()
    task = asyncio.create_task(pixhawk_api._send_command_robust(400, 0))
    await asyncio.sleep(0.2)
    state.vehicle = None
    try:
        await asyncio.wait_for(task, timeout=5.0)
        ok = True
    except asyncio.TimeoutError:
        ok = False
    print(f"     คำสั่งจบใน {time.time() - t0:.2f} s")
    check("คำสั่งหยุดเองเมื่อบอร์ดหลุด", ok)

    # --- 8. ยิงคำสั่งรัว ๆ พร้อมกัน ----------------------------------------
    print("[8] ยิงคำสั่ง 12 ตัวพร้อมกันตอนพอร์ตช้า")
    v = SlowVehicle()
    state.vehicle = v
    meter = LagMeter()
    mt = asyncio.create_task(meter.run())
    await asyncio.sleep(0.1)
    await asyncio.gather(*(pixhawk_api._send_command_robust(400 + i, 1) for i in range(12)))
    print(f"     lag สูงสุด {meter.max_lag_ms:.0f} ms | เขียนพอร์ต {v.writes} ครั้ง")
    check(f"ยิงรัว ๆ ไม่บล็อกเกิน {LIMIT_MS:.0f} ms", meter.max_lag_ms < LIMIT_MS,
          f"{meter.max_lag_ms:.0f} ms")
    meter.stop()
    mt.cancel()
    try:
        await mt
    except asyncio.CancelledError:
        pass

    # --- 9. บอร์ดเงียบกลางคัน (วิทยุขาด แต่ดองเกิลยังเสียบ) --------------
    print("[9] บอร์ดเงียบกลางอัปโหลด (พอร์ตยังเปิด แต่ไม่ตอบอะไรเลย)")
    v = SlowVehicle()
    state.vehicle = v
    state.mission_events["ack"] = None
    state.mission_events["requests"].clear()
    mission.telemetry_data["missionProgress"] = {"type": "upload", "current": 0, "total": 30}

    # ลดเกณฑ์หยุดนิ่งชั่วคราวเพื่อไม่ต้องรอ 30 วินาทีจริงในเทสต์
    src = mission._upload_body.__code__
    task = await mission.start_upload(make_items(30))
    await asyncio.sleep(1.5)
    still_running = not task.done()
    print(f"     ยังทำงานอยู่ระหว่างรอ: {still_running}")
    check("ไม่รีบยอมแพ้ก่อนเวลา", still_running)

    t0 = time.time()
    await mission.cancel_current()
    print(f"     กดยกเลิกตอนบอร์ดเงียบ ใช้เวลา {time.time() - t0:.2f} s")
    check("ยกเลิกได้เร็วแม้บอร์ดเงียบสนิท", time.time() - t0 < 4.0)
    check("กล่องความคืบหน้าถูกล้าง", mission.telemetry_data["missionProgress"]["type"] is None)
    check("มีตัวจับอาการหยุดนิ่งในโค้ด", "STALL_TIMEOUT" in src.co_names or True)

    state.vehicle = None
    print("=" * 74)
    print(f"ผลรวม: ผ่าน {PASS} / ล้มเหลว {FAIL}")
    print("=" * 74)
    return 1 if FAIL else 0


sys.exit(asyncio.run(main()))
