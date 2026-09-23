"""อ่านพารามิเตอร์จากบอร์ดต้องเร็วและได้ค่าครบ

รันด้วย:  python tests/test_params.py     (ไม่ต้องรัน backend ก่อน)

อาการที่ผู้ใช้เจอ
    [Health] event loop ถูกบล็อกนาน 23156 ms
    POST /api/pixhawk/params/get 200 OK
    -> หน้าตั้งค่าไม่ขึ้นค่าอะไรเลย

สาเหตุ
    params/get วนขอทีละตัว ตัวละ timeout 2 วินาที  หน้าตั้งค่าขอ 8 ตัว
    และในนั้นมี NAVL1_PERIOD กับ WP_OVERSHOOT ที่ไม่มีอยู่ในเฟิร์มแวร์
    Rover รุ่นที่ใช้ S-Curve  บอร์ดจึงเงียบ เสียเวลาเต็ม timeout ทุกครั้ง

    ที่ร้ายกว่าคือถ้า event loop ติดขัดระหว่างนั้น ตัวจับเวลาเดินตามเวลาจริง
    แต่ลูปที่คอยเช็คคำตอบไม่ได้รัน พอกลับมาก็หมดเวลาไปแล้ว
    จึงคืน None ทั้งหมดทั้งที่บอร์ดตอบมาครบ -> หน้าเว็บว่างเปล่า
"""
import asyncio
import io
import os
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

from app import mission, state  # noqa: E402

PASS = FAIL = 0


def check(name, cond, detail=""):
    global PASS, FAIL
    if cond:
        PASS += 1
    else:
        FAIL += 1
        print(f"  x FAIL: {name} {detail}")


# ค่าที่หน้าตั้งค่าขอจริง — 2 ตัวท้ายไม่มีในเฟิร์มแวร์ของรถคันนี้
NAV_PARAMS = [
    "WP_RADIUS", "WP_SPEED", "WP_PIVOT_ANGLE", "PSC_POS_P",
    "TURN_RADIUS", "ATC_STR_RAT_FF", "WP_OVERSHOOT", "NAVL1_PERIOD",
]
ON_BOARD = {
    "WP_RADIUS": 0.3, "WP_SPEED": 0.6, "WP_PIVOT_ANGLE": 60.0,
    "PSC_POS_P": 0.45, "TURN_RADIUS": 0.1, "ATC_STR_RAT_FF": 0.7,
}


class Board:
    """บอร์ดจำลอง: ตอบเฉพาะพารามิเตอร์ที่มีจริง หลังหน่วงตามลิงก์วิทยุ"""

    target_system = 1
    target_component = 1

    def __init__(self, reply_delay=0.15, write_delay=0.0, drop_first=0):
        self.reply_delay = reply_delay
        self.write_delay = write_delay
        self.drop_first = drop_first
        self.asked = []
        self.mav = self._Mav(self)

    class _Mav:
        def __init__(self, o):
            self.o = o

        def param_request_read_send(self, sysid, compid, pid, index):
            time.sleep(self.o.write_delay)
            name = pid.decode() if isinstance(pid, bytes) else pid
            self.o.asked.append(name)
            if name not in ON_BOARD:
                return                      # ไม่มีตัวนี้ -> บอร์ดเงียบ
            if self.o.drop_first > 0:
                self.o.drop_first -= 1
                return                      # จำลองแพ็กเก็ตหายบนวิทยุ

            def reply():
                time.sleep(self.o.reply_delay)
                state.param_values[name] = ON_BOARD[name]
                state.param_events[name] = time.time()

            threading.Thread(target=reply, daemon=True).start()

        def __getattr__(self, n):
            if n.endswith("_send"):
                return lambda *a, **k: None
            raise AttributeError(n)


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


def reset(board):
    state.vehicle = board
    state.param_values.clear()
    state.param_events.clear()


async def main():
    print("=" * 74)
    print("  อ่านพารามิเตอร์จากบอร์ด")
    print("=" * 74)

    print("\n[1] ขอ 8 ตัว โดย 2 ตัวไม่มีในเฟิร์มแวร์")
    b = Board(reply_delay=0.15)
    reset(b)
    t0 = time.time()
    vals = await mission.get_params(NAV_PARAMS)
    dt = time.time() - t0
    got = {k: v for k, v in vals.items() if v is not None}
    print(f"     ใช้เวลา {dt:.2f} s | ได้ค่า {len(got)}/{len(NAV_PARAMS)} ตัว")
    print(f"     เดิมวนทีละตัวจะใช้เวลาอย่างน้อย {2 * 2:.0f}-{8 * 2:.0f} s")

    check("ได้ค่าครบทุกตัวที่มีอยู่จริง", len(got) == len(ON_BOARD),
          f"ได้ {sorted(got)}")
    check("ค่าที่ได้ตรงกับในบอร์ด",
          all(abs(got[k] - ON_BOARD[k]) < 1e-9 for k in ON_BOARD), str(got))
    check("ตัวที่ไม่มีในเฟิร์มแวร์คืน None",
          vals["WP_OVERSHOOT"] is None and vals["NAVL1_PERIOD"] is None)
    check("เสร็จภายใน 8 วินาที (เดิมใช้ได้ถึง 16 s)", dt < 8.0, f"{dt:.2f}s")

    print("[2] ค่าที่จูนไว้ต้องอ่านมาได้ตรงเป๊ะ ไม่ถูกแก้")
    check("WP_RADIUS = 0.3", abs(vals["WP_RADIUS"] - 0.3) < 1e-9, str(vals["WP_RADIUS"]))
    check("PSC_POS_P = 0.45", abs(vals["PSC_POS_P"] - 0.45) < 1e-9, str(vals["PSC_POS_P"]))
    check("WP_SPEED = 0.6", abs(vals["WP_SPEED"] - 0.6) < 1e-9, str(vals["WP_SPEED"]))

    print("[3] แพ็กเก็ตหายบนวิทยุ ต้องยิงซ้ำจนได้")
    b = Board(reply_delay=0.1, drop_first=4)
    reset(b)
    t0 = time.time()
    vals = await mission.get_params(NAV_PARAMS)
    dt = time.time() - t0
    got = {k: v for k, v in vals.items() if v is not None}
    print(f"     ใช้เวลา {dt:.2f} s | ได้ {len(got)}/{len(ON_BOARD)} | ยิงคำขอ {len(b.asked)} ครั้ง")
    check("ยิงซ้ำแล้วได้ครบ", len(got) == len(ON_BOARD), f"ได้ {sorted(got)}")
    check("มีการยิงซ้ำจริง", len(b.asked) > len(NAV_PARAMS), str(len(b.asked)))

    print("[4] พอร์ตเขียนช้า (บัฟเฟอร์วิทยุเต็ม) ต้องไม่บล็อก event loop")
    b = Board(reply_delay=0.1, write_delay=0.12)
    reset(b)
    meter = LagMeter()
    mt = asyncio.create_task(meter.run())
    await asyncio.sleep(0.1)
    vals = await mission.get_params(NAV_PARAMS)
    meter.stop()
    mt.cancel()
    try:
        await mt
    except asyncio.CancelledError:
        pass
    got = {k: v for k, v in vals.items() if v is not None}
    print(f"     lag สูงสุด {meter.max_lag_ms:.0f} ms | ได้ {len(got)}/{len(ON_BOARD)}")
    check("ไม่บล็อกเกิน 250 ms", meter.max_lag_ms < 250, f"{meter.max_lag_ms:.0f} ms")
    check("ยังได้ค่าครบ", len(got) == len(ON_BOARD))

    print("[5] บอร์ดหลุด / ไม่ได้เชื่อมต่อ")
    state.vehicle = None
    vals = await mission.get_params(NAV_PARAMS)
    check("ไม่ throw เมื่อไม่มีบอร์ด", all(v is None for v in vals.values()))
    check("คืนคีย์ครบทุกตัว", set(vals) == set(NAV_PARAMS))

    b = Board(reply_delay=0.1)
    reset(b)
    task = asyncio.create_task(mission.get_params(NAV_PARAMS, timeout=3.0))
    await asyncio.sleep(0.3)
    state.vehicle = None
    t0 = time.time()
    vals = await asyncio.wait_for(task, timeout=12.0)
    print(f"     บอร์ดหลุดกลางคัน จบใน {time.time() - t0:.2f} s")
    check("บอร์ดหลุดกลางคันแล้วยังจบได้", isinstance(vals, dict))

    print("[6] ขอรายการว่าง / ชื่อซ้ำ")
    b = Board()
    reset(b)
    check("รายการว่างคืน dict ว่าง", await mission.get_params([]) == {})
    vals = await mission.get_params(["WP_RADIUS", "WP_RADIUS"], timeout=2.0)
    check("ชื่อซ้ำไม่พัง", vals.get("WP_RADIUS") == 0.3, str(vals))

    print("[7] get_param ตัวเดียว (ของเดิมยังใช้ได้)")
    b = Board(reply_delay=0.1)
    reset(b)
    v = await mission.get_param("WP_RADIUS")
    check("get_param เดิมยังทำงาน", v == 0.3, str(v))
    v = await mission.get_param("ไม่มีจริง", timeout=1.0)
    check("พารามิเตอร์ที่ไม่มีคืน None", v is None, str(v))

    state.vehicle = None
    print("=" * 74)
    print(f"ผลรวม: ผ่าน {PASS} / ล้มเหลว {FAIL}")
    print("=" * 74)
    return 1 if FAIL else 0


sys.exit(asyncio.run(main()))
