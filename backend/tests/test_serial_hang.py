"""จำลอง "อุปกรณ์อนุกรมค้าง" แล้วตรวจว่าเซิร์ฟเวอร์ยังใช้งานได้

รันด้วย:  python tests/test_serial_hang.py

นี่คือการจำลองอาการที่ผู้ใช้เจอโดยตรง
    เปิด Base Station -> สั่ง Survey-In -> อุปกรณ์ค้างไม่ตอบ
    -> กดยกเลิก -> กดตัดการเชื่อมต่อ -> รีเฟรชหน้าเว็บ

เดิม: ser.read() ที่ค้างจะลาก event loop ค้างทั้งเซิร์ฟเวอร์
ตอนนี้: base station อยู่ในเธรดแยก event loop จึงว่างเสมอ
"""
import io
import os
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

from app import rtk, state  # noqa: E402

PASS = FAIL = 0


def check(name, cond, detail=""):
    global PASS, FAIL
    if cond:
        PASS += 1
    else:
        FAIL += 1
        print(f"  x FAIL: {name} {detail}")


class HangingSerial:
    """พอร์ตอนุกรมที่ 'ค้าง' — read() ไม่คืนค่าจนกว่าจะถูกปิด"""

    def __init__(self, hang_seconds=999):
        self.is_open = True
        self.hang_seconds = hang_seconds
        self.closed_event = threading.Event()
        self.reads = 0
        self.writes = []

    def read(self, n=1):
        self.reads += 1
        # ค้างจนกว่าจะมีคนปิดพอร์ต (พฤติกรรมของอุปกรณ์ USB ที่แฮงก์)
        if self.closed_event.wait(self.hang_seconds):
            raise OSError("port closed while reading")
        return b""

    def write(self, data):
        if not self.is_open:
            raise OSError("port is closed")
        self.writes.append(data)
        return len(data)

    def close(self):
        self.is_open = False
        self.closed_event.set()


print("=" * 74)
print("  จำลองอุปกรณ์อนุกรมค้าง")
print("=" * 74)

# --- 1. เธรดค้างต้องไม่กระทบใคร -------------------------------------------
print("\n[1] เธรด base station ค้างอยู่ใน read()")

hanging = HangingSerial()
original_serial = rtk.serial.Serial
rtk.serial.Serial = lambda *a, **k: hanging

try:
    rtk.start_base_station("COM_FAKE", 115200)
    time.sleep(1.0)

    check("เธรดทำงานอยู่", rtk.base_station_alive())
    check("พอร์ตถูกเปิดและบันทึกไว้", state.base_station_serial is hanging)
    check("เธรดกำลังค้างใน read()", hanging.reads >= 1, f"อ่านไป {hanging.reads} ครั้ง")

    # โค้ดฝั่งอื่นต้องยังทำงานได้ทันที ไม่ถูกเธรดที่ค้างถ่วง
    t0 = time.time()
    for _ in range(2000):
        _ = rtk.crc24q(b"\xD3\x00\x10")
    elapsed = time.time() - t0
    check("โค้ดอื่นยังทำงานได้ปกติ", elapsed < 1.0, f"{elapsed:.2f}s")

    # --- 2. หยุดต้องได้จริงแม้เธรดค้าง ------------------------------------
    print("[2] สั่งหยุดขณะเธรดค้าง (จุดที่เดิมทำให้กดตัดการเชื่อมต่อไม่ได้)")
    t0 = time.time()
    rtk.stop_base_station(timeout=2.0)
    elapsed = time.time() - t0

    check("หยุดได้ภายใน 5 วินาที", elapsed < 5.0, f"{elapsed:.2f}s")
    check("พอร์ตถูกปิดจริง", not hanging.is_open)
    check("ล้างตัวแปรพอร์ตแล้ว", state.base_station_serial is None)
    check("rtk_running = False", state.rtk_running is False)
    time.sleep(0.5)
    check("เธรดจบแล้ว", not rtk.base_station_alive())

    # --- 3. เปิดใหม่ได้ทันที ----------------------------------------------
    print("[3] เปิดใหม่ทันทีหลังหยุด (เดิมพอร์ตค้างจนเปิดไม่ได้)")
    hanging2 = HangingSerial()
    rtk.serial.Serial = lambda *a, **k: hanging2
    rtk.start_base_station("COM_FAKE", 115200)
    time.sleep(0.8)
    check("เปิดใหม่สำเร็จ", rtk.base_station_alive())
    check("ใช้พอร์ตตัวใหม่", state.base_station_serial is hanging2)
    rtk.stop_base_station(timeout=2.0)
    time.sleep(0.3)
    check("หยุดตัวใหม่ได้", not rtk.base_station_alive())

    # --- 4. เปิดซ้อนกันต้องเหลือตัวเดียว ----------------------------------
    print("[4] กดเชื่อมต่อซ้ำ ๆ ต้องไม่มีเธรดค้างซ้อนกัน")
    ports = []
    for _ in range(4):
        h = HangingSerial()
        ports.append(h)
        rtk.serial.Serial = lambda *a, **k: h
        rtk.start_base_station("COM_FAKE", 115200)
        time.sleep(0.4)

    check("เหลือเธรดเดียว", rtk.base_station_alive())
    check("พอร์ตเก่าถูกปิดหมด", all(not p.is_open for p in ports[:-1]),
          f"ยังเปิดอยู่ {sum(1 for p in ports[:-1] if p.is_open)} พอร์ต")
    check("พอร์ตล่าสุดยังเปิดอยู่", ports[-1].is_open)

    rtk.stop_base_station(timeout=2.0)
    time.sleep(0.3)
    check("ปิดทั้งหมดเรียบร้อย", all(not p.is_open for p in ports))

    # --- 5. ตัวนับเธรดต้องไม่รั่ว -----------------------------------------
    print("[5] ตรวจว่าไม่มีเธรดรั่ว")
    active = [t for t in threading.enumerate() if t.name == "base-station"]
    check("ไม่มีเธรด base-station ค้าง", len(active) == 0, f"เหลือ {len(active)} เธรด")

finally:
    rtk.serial.Serial = original_serial
    rtk.stop_base_station(timeout=1.0)

print("\n" + "=" * 74)
print(f"ผลรวม: ผ่าน {PASS} / ล้มเหลว {FAIL}")
print("=" * 74)
sys.exit(1 if FAIL else 0)
