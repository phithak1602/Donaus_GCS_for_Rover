"""จำลอง "พอร์ตอนุกรมค้างตอนเขียน" ตอนกำลังเชื่อมต่อบอร์ด

รันด้วย:  python tests/test_connect_deadlock.py

อาการที่ผู้ใช้เจอ
    log หยุดที่ "Heartbeat received!" แล้วเงียบ
    กดตัดการเชื่อมต่อไม่ได้ ทุกอย่างเหมือนค้าง

สาเหตุ
    connect() เดิมครอบทั้งฟังก์ชันด้วย `with state.vehicle_lock:` รวมถึงตอน
    เขียนพอร์ตอนุกรมเพื่อขอ data stream  ถ้าการเขียนค้าง lock จะไม่ถูกปล่อย
    -> เธรดอ่าน MAVLink ค้าง, telemetry หยุด, และ disconnect() ที่ใช้ lock
       ตัวเดียวกันก็ค้างตาม = กดปุ่มตัดการเชื่อมต่อไม่ได้
"""
import io
import os
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

from app import mavlink_link, state  # noqa: E402

PASS = FAIL = 0


def check(name, cond, detail=""):
    global PASS, FAIL
    if cond:
        PASS += 1
    else:
        FAIL += 1
        print(f"  x FAIL: {name} {detail}")


class HangingPort:
    """พอร์ตอนุกรมที่เขียนแล้วค้าง (จำลองวิทยุที่ไม่รับข้อมูล)"""

    def __init__(self):
        self.write_timeout = None
        self.closed = threading.Event()
        self.writes = 0

    def write(self, data):
        self.writes += 1
        # ค้างจนกว่าจะมีคนปิดพอร์ต
        if self.closed.wait(60):
            raise OSError("port closed while writing")
        return len(data)

    def close(self):
        self.closed.set()


class FakeMav:
    def __init__(self, port):
        self._port = port

    def __getattr__(self, name):
        def sender(*a, **k):
            self._port.write(b"x" * 20)
        return sender


class FakeConn:
    """การเชื่อมต่อจำลอง: heartbeat มาปกติ แต่เขียนกลับแล้วค้าง"""

    def __init__(self, hang_on_write=True):
        self.port = HangingPort() if hang_on_write else NormalPort()
        self.mav = FakeMav(self.port)
        self.target_system = 1
        self.target_component = 1
        self.closed = False

    def recv_match(self, **kw):
        time.sleep(0.05)
        return Heartbeat()

    def close(self):
        self.closed = True
        self.port.close()


class NormalPort:
    def __init__(self):
        self.write_timeout = None
        self.writes = 0

    def write(self, data):
        self.writes += 1
        return len(data)

    def close(self):
        pass


class Heartbeat:
    def get_srcComponent(self):
        return 1

    def get_srcSystem(self):
        return 1

    def get_type(self):
        return "HEARTBEAT"


print("=" * 74)
print("  จำลองพอร์ตค้างตอนเชื่อมต่อบอร์ด")
print("=" * 74)

original = mavlink_link.mavutil.mavlink_connection

# --- 1. พอร์ตปกติ ---------------------------------------------------------
print("\n[1] พอร์ตปกติ ต้องเชื่อมต่อสำเร็จ")
normal = FakeConn(hang_on_write=False)
mavlink_link.mavutil.mavlink_connection = lambda *a, **k: normal
try:
    ok, msg = mavlink_link.connect("COM_FAKE", 57600)
    check("เชื่อมต่อสำเร็จ", ok, msg)
    check("เผยแพร่ให้ระบบใช้แล้ว", state.vehicle is normal)
    # ต้องตั้งค่าไว้ (ห้ามเป็น None = รอไม่มีวันหมดเวลา) และต้องนานพอให้เขียนสำเร็จ
    # ค่าเดิม 2.0 สั้นเกินไป ทำให้แพ็กเก็ตควบคุมถูก pymavlink ทิ้งเงียบ ๆ
    # ตอนวิทยุแค่ช้าชั่วคราว (ดูบันทึกใน mavlink_link.WRITE_TIMEOUT)
    check("ตั้ง write_timeout ให้พอร์ต", normal.port.write_timeout == mavlink_link.WRITE_TIMEOUT,
          str(normal.port.write_timeout))
    check("write_timeout ไม่เป็น None (ห้ามรอไม่จำกัด)", normal.port.write_timeout is not None)
    check("write_timeout นานพอ (>= 5 วินาที)", normal.port.write_timeout >= 5.0,
          str(normal.port.write_timeout))
    check("ห่อ port.write เพื่อบันทึกสาเหตุจริง", getattr(normal.port, "_gcs_wrapped", False))
    check("ส่งคำสั่งขอ stream แล้ว", normal.port.writes >= 5, f"เขียน {normal.port.writes} ครั้ง")
    mavlink_link.disconnect()
    check("ตัดการเชื่อมต่อได้", state.vehicle is None)

    # --- 2. พอร์ตค้างตอนเขียน --------------------------------------------
    print("[2] พอร์ตค้างตอนเขียน (จุดที่เดิมทำให้ระบบตาย)")
    hanging = FakeConn(hang_on_write=True)
    mavlink_link.mavutil.mavlink_connection = lambda *a, **k: hanging

    result = {}
    done = threading.Event()

    def do_connect():
        try:
            result["r"] = mavlink_link.connect("COM_FAKE", 57600)
        except Exception as e:
            result["e"] = e
        done.set()

    th = threading.Thread(target=do_connect, daemon=True)
    th.start()
    time.sleep(1.5)

    check("connect ยังค้างอยู่จริง (ตามที่จำลอง)", not done.is_set())
    check("ยังไม่เผยแพร่การเชื่อมต่อที่ใช้ไม่ได้", state.vehicle is None,
          "ปล่อยของเสียให้ระบบใช้")

    # จุดชี้ขาด: lock ต้องว่าง ไม่ถูกถือค้างไว้ระหว่างเขียนพอร์ต
    got = state.vehicle_lock.acquire(timeout=1.0)
    check("vehicle_lock ยังว่าง (ไม่ถูกถือคร่อม I/O)", got,
          "lock ถูกถือค้าง -> ทุกอย่างที่แตะบอร์ดจะ deadlock")
    if got:
        state.vehicle_lock.release()

    # ต้องกดตัดการเชื่อมต่อได้แม้ connect ยังค้าง
    t0 = time.time()
    mavlink_link.disconnect()
    dt = time.time() - t0
    check("กดตัดการเชื่อมต่อได้ภายใน 3 วินาที", dt < 3.0, f"{dt:.2f}s")

    # ปิดพอร์ตของตัวที่ค้างเพื่อปลดล็อกเธรด
    hanging.close()
    done.wait(5)
    check("connect จบด้วยข้อความผิดพลาด", done.is_set())
    if done.is_set() and "r" in result:
        ok2, msg2 = result["r"]
        check("รายงานว่าเชื่อมต่อไม่สำเร็จ", not ok2, str(msg2))
        check("ข้อความบอกสาเหตุให้ผู้ใช้เข้าใจ",
              "ส่งคำสั่งกลับไม่สำเร็จ" in str(msg2) or "อ่านข้อมูล" in str(msg2), str(msg2))
    check("ไม่มีการเชื่อมต่อค้างอยู่", state.vehicle is None)

    # --- 3. ต่อใหม่ได้ทันที ------------------------------------------------
    print("[3] ต่อใหม่ได้ทันทีหลังเจอพอร์ตเสีย")
    normal2 = FakeConn(hang_on_write=False)
    mavlink_link.mavutil.mavlink_connection = lambda *a, **k: normal2
    ok, msg = mavlink_link.connect("COM_FAKE", 57600)
    check("ต่อใหม่สำเร็จ", ok, msg)
    check("ใช้การเชื่อมต่อตัวใหม่", state.vehicle is normal2)
    mavlink_link.disconnect()

    # --- 4. เธรดอ่านต้องไม่ถูกกักไว้ --------------------------------------
    print("[4] เธรดอ่าน MAVLink ต้องทำงานต่อได้ระหว่างเชื่อมต่อ")
    hanging2 = FakeConn(hang_on_write=True)
    mavlink_link.mavutil.mavlink_connection = lambda *a, **k: hanging2
    th2 = threading.Thread(target=lambda: mavlink_link.connect("COM_FAKE", 57600), daemon=True)
    th2.start()
    time.sleep(1.0)

    # จำลองสิ่งที่เธรดอ่านทำทุกลูป
    acquired = 0
    t0 = time.time()
    for _ in range(20):
        g = state.vehicle_lock.acquire(timeout=0.2)
        if g:
            acquired += 1
            state.vehicle_lock.release()
        time.sleep(0.01)
    check("เธรดอ่านเข้า lock ได้ตลอด", acquired == 20, f"เข้าได้ {acquired}/20 ครั้ง")
    check("ไม่ต้องรอนาน", time.time() - t0 < 2.0)

    hanging2.close()
    time.sleep(0.5)
    mavlink_link.disconnect()

    # --- 5. กดตัดการเชื่อมต่อรัว ๆ ----------------------------------------
    print("[5] กดตัดการเชื่อมต่อรัว ๆ ตอนไม่มีอะไรต่ออยู่")
    t0 = time.time()
    for _ in range(10):
        mavlink_link.disconnect()
    check("ไม่ค้างและไม่ error", time.time() - t0 < 3.0, f"{time.time()-t0:.2f}s")
    check("สถานะสะอาด", state.vehicle is None)

finally:
    mavlink_link.mavutil.mavlink_connection = original
    state.vehicle = None

print("\n" + "=" * 74)
print(f"ผลรวม: ผ่าน {PASS} / ล้มเหลว {FAIL}")
print("=" * 74)
sys.exit(1 if FAIL else 0)
