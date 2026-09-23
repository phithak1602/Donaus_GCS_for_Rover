"""จำลอง RTCM ไหลเข้ามาเร็วกว่าที่วิทยุส่งไหว

รันด้วย:  python tests/test_rtcm_flood.py

อาการที่ผู้ใช้เจอ
    [Health] event loop ถูกบล็อกนาน 54125 ms   <-- ทันทีหลัง NTRIP เริ่มรับข้อมูล
    NTRIP Error: [WinError 10053] An established connection was aborted
    -> "เชื่อม RTK ไม่ได้"

สาเหตุ
    วิทยุ 57600 baud ส่งได้จริงราว 4 KB/s แต่ RTCM จาก NTRIP เมื่อแตกเป็น
    MAVLink แล้วต้องการ 4-8 KB/s  บัฟเฟอร์พอร์ตจึงเต็มและการเขียนค้าง
    เวอร์ชันเดิมเขียนจาก event loop โดยตรง ทั้งเซิร์ฟเวอร์จึงค้างตาม
    พอไม่ได้อ่าน socket ของ NTRIP เซิร์ฟเวอร์ปลายทางก็ตัดการเชื่อมต่อทิ้ง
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


class SlowRadio:
    """บอร์ดจำลองที่ 'เขียนช้า' เหมือนวิทยุ 57600 baud ที่คิวเต็ม"""

    def __init__(self, delay=0.05):
        self.delay = delay
        self.sent = 0
        self.lock_holds = 0

    class _Mav:
        def __init__(self, outer):
            self.outer = outer

        def gps_rtcm_data_send(self, flags, length, data):
            time.sleep(self.outer.delay)      # จำลองการเขียนพอร์ตที่ช้า
            self.outer.sent += 1

    @property
    def mav(self):
        return SlowRadio._Mav(self)


def make_rtcm(payload_len=200, msg_type=1074):
    """สร้างเฟรม RTCM3 ที่มีประเภทข้อความตามต้องการ"""
    n = payload_len
    payload = bytearray(n)
    payload[0] = (msg_type >> 4) & 0xFF
    payload[1] = (msg_type & 0x0F) << 4
    head = bytes([0xD3, (n >> 8) & 0x03, n & 0xFF])
    body = head + bytes(payload)
    crc = rtk.crc24q(body)
    return body + bytes([(crc >> 16) & 0xFF, (crc >> 8) & 0xFF, crc & 0xFF])


print("=" * 74)
print("  จำลอง RTCM ไหลเข้าเร็วกว่าที่วิทยุส่งไหว")
print("=" * 74)

radio = SlowRadio(delay=0.05)   # 50 ms ต่อหนึ่ง fragment = ช้ามาก
state.vehicle = radio

try:
    # --- 1. หย่อนคิวต้องไม่บล็อกผู้เรียก --------------------------------
    print("\n[1] การหย่อน RTCM ลงคิวต้องไม่บล็อกผู้เรียก")
    rtk.start_rtcm_sender()
    pkt = make_rtcm(200)

    t0 = time.time()
    for _ in range(100):
        rtk.inject_rtcm_to_pixhawk(pkt)
    elapsed = time.time() - t0

    check("หย่อน 100 แพ็กเก็ตเสร็จเร็วมาก (<0.5s)", elapsed < 0.5, f"{elapsed:.3f}s")
    print(f"     ใช้เวลา {elapsed*1000:.1f} ms (เดิมจะบล็อกหลายสิบวินาที)")

    # --- 2. ต้องทิ้งของเก่าเมื่อส่งไม่ทัน --------------------------------
    print("[2] เมื่อส่งไม่ทันต้องทิ้งแพ็กเก็ตเก่า ไม่ใช่ปล่อยคิวบวม")
    time.sleep(0.5)
    st = dict(rtk.rtcm_stats)
    check("มีการทิ้งแพ็กเก็ตจริง", st["dropped"] > 0, str(st))
    check("คิวไม่บวมเกินขนาดที่ตั้งไว้", rtk._rtcm_queue.qsize() <= rtk.RTCM_QUEUE_SIZE,
          f"คิว {rtk._rtcm_queue.qsize()}")
    print(f"     queued={st['queued']} sent={st['sent']} dropped={st['dropped']}")

    # --- 3. เธรดหลักต้องทำงานต่อได้ปกติ ---------------------------------
    print("[3] โค้ดฝั่งอื่นต้องทำงานต่อได้ระหว่างที่วิทยุกำลังส่ง")
    t0 = time.time()
    for _ in range(3000):
        rtk.crc24q(b"\xD3\x00\x10")
    elapsed = time.time() - t0
    check("งานอื่นไม่ถูกถ่วง", elapsed < 1.5, f"{elapsed:.2f}s")

    # --- 4. หยุดได้จริง ---------------------------------------------------
    print("[4] สั่งหยุดต้องหยุดได้จริงและล้างคิว")
    t0 = time.time()
    rtk.stop_rtcm_sender(timeout=3.0)
    elapsed = time.time() - t0
    check("หยุดภายใน 4 วินาที", elapsed < 4.0, f"{elapsed:.2f}s")
    check("คิวถูกล้าง", rtk._rtcm_queue.empty(), f"เหลือ {rtk._rtcm_queue.qsize()}")
    check("เธรดจบแล้ว", rtk._rtcm_thread is None)

    # --- 5. วิทยุเร็ว ต้องส่งครบไม่ทิ้ง ----------------------------------
    print("[5] วิทยุเร็วพอ ต้องส่งครบไม่ทิ้งเลย")
    fast = SlowRadio(delay=0.0)
    state.vehicle = fast
    rtk.start_rtcm_sender()
    for _ in range(30):
        rtk.inject_rtcm_to_pixhawk(pkt)
        time.sleep(0.005)
    time.sleep(1.0)
    st = dict(rtk.rtcm_stats)
    check("ไม่ทิ้งแพ็กเก็ตเลย", st["dropped"] == 0, str(st))
    check("ส่งครบ 30 แพ็กเก็ต", st["sent"] == 30, str(st))
    # แพ็กเก็ต 206 ไบต์ -> 2 fragment
    check("แตก fragment ถูกต้อง", fast.sent == 60, f"ส่ง {fast.sent} fragment")
    rtk.stop_rtcm_sender()

    # --- 6. ไม่มีบอร์ดต่ออยู่ ---------------------------------------------
    print("[6] ไม่มีบอร์ดต่ออยู่ ต้องไม่เข้าคิวและไม่ error")
    state.vehicle = None
    rtk.start_rtcm_sender()
    for _ in range(10):
        rtk.inject_rtcm_to_pixhawk(pkt)
    time.sleep(0.3)
    check("ไม่เข้าคิว", rtk._rtcm_queue.empty())
    check("ไม่มี error", rtk.rtcm_stats["errors"] == 0, str(rtk.rtcm_stats))
    rtk.stop_rtcm_sender()

    # --- 7. แพ็กเก็ตใหญ่เกินต้องถูกทิ้ง ----------------------------------
    print("[7] แพ็กเก็ตยาวเกิน 720 ไบต์ต้องถูกทิ้ง (เหมือน Mission Planner)")
    big = SlowRadio(delay=0.0)
    state.vehicle = big
    rtk._write_rtcm(bytes(900))
    check("ไม่ส่งแพ็กเก็ตที่ใหญ่เกิน", big.sent == 0, f"ส่งไป {big.sent}")

    # --- 8. เริ่มซ้ำต้องไม่ได้เธรดซ้อน -----------------------------------
    print("[8] เรียก start ซ้ำต้องไม่เกิดเธรดซ้อนกัน")
    rtk.start_rtcm_sender()
    first = rtk._rtcm_thread
    rtk.start_rtcm_sender()
    rtk.start_rtcm_sender()
    check("ยังเป็นเธรดเดิม", rtk._rtcm_thread is first)
    threads = [t for t in threading.enumerate() if t.name == "rtcm-sender"]
    check("มีเธรดส่งเดียว", len(threads) == 1, f"เจอ {len(threads)} เธรด")
    rtk.stop_rtcm_sender()
    time.sleep(0.3)
    threads = [t for t in threading.enumerate() if t.name == "rtcm-sender"]
    check("ไม่มีเธรดค้าง", len(threads) == 0, f"เหลือ {len(threads)}")

    # --- 9. ตัวกรองลดปริมาณข้อมูล ---------------------------------------
    print("[9] ตัวกรอง RTCM ลดปริมาณข้อมูลบนวิทยุ")
    state.vehicle = SlowRadio(delay=0.0)
    rtk.start_rtcm_sender()
    rtk.set_constellations(["gps", "glonass", "galileo", "beidou", "sbas", "qzss"])

    # พิกัดเสาฐาน (1005) ส่งมาทุกวินาที ต้องถูกจำกัดให้เหลือครั้งเดียว
    for _ in range(10):
        rtk.inject_rtcm_to_pixhawk(make_rtcm(25, 1005))
    rec = rtk.rtcm_by_type.get(1005, {})
    check("1005 ส่งผ่านครั้งเดียว", rec.get("count") == 1, str(rec))
    check("ที่เหลือถูกกรองทิ้ง", rec.get("dropped") == 9, str(rec))

    # ข้อความ MSM ต้องผ่านหมด
    before = rtk.rtcm_stats["filtered"]
    for _ in range(5):
        rtk.inject_rtcm_to_pixhawk(make_rtcm(200, 1074))
    check("MSM ของ GPS ผ่านทั้งหมด", rtk.rtcm_stats["filtered"] == before,
          f"ถูกกรอง {rtk.rtcm_stats['filtered'] - before}")

    # ปิดกลุ่มดาวเทียม -> ต้องถูกกรองทิ้ง
    print("[10] ปิดกลุ่มดาวเทียมเพื่อลดข้อมูล")
    rtk.set_constellations(["gps"])
    before = rtk.rtcm_stats["filtered"]
    for _ in range(6):
        rtk.inject_rtcm_to_pixhawk(make_rtcm(200, 1124))   # BeiDou
    check("BeiDou ถูกกรองทิ้งทั้งหมด", rtk.rtcm_stats["filtered"] - before == 6,
          f"กรองไป {rtk.rtcm_stats['filtered'] - before}")

    before = rtk.rtcm_stats["filtered"]
    for _ in range(6):
        rtk.inject_rtcm_to_pixhawk(make_rtcm(200, 1074))   # GPS ยังเปิดอยู่
    check("GPS ยังผ่านปกติ", rtk.rtcm_stats["filtered"] == before)

    check("ปฏิเสธการปิดทุกกลุ่ม", rtk.set_constellations([]) is False)
    rtk.set_constellations(["gps", "glonass", "galileo", "beidou", "sbas", "qzss"])

    # วัดผลการลดปริมาณจริง
    print("[11] วัดผลการลดปริมาณข้อมูล")
    rtk.stop_rtcm_sender()
    rtk.start_rtcm_sender()
    state.vehicle = SlowRadio(delay=0.0)
    total_in = 0
    # จำลองสตรีมจริง 1 วินาที: MSM 4 กลุ่ม + 1005 + 1230
    for _ in range(10):
        for t, size in [(1074, 250), (1084, 200), (1094, 180), (1124, 220), (1005, 25), (1230, 10)]:
            pkt = make_rtcm(size, t)
            total_in += len(pkt)
            rtk.inject_rtcm_to_pixhawk(pkt)
    time.sleep(0.5)
    passed = sum(v["bytes"] for v in rtk.rtcm_by_type.values())
    saving = 100 * (1 - passed / total_in) if total_in else 0
    print(f"     ทุกกลุ่มเปิด: รับเข้า {total_in} ไบต์ -> ส่งต่อ {passed} ไบต์ (ลด {saving:.1f}%)")
    check("กรองข้อความซ้ำซ้อนออกได้บ้าง", saving > 0, f"{saving:.1f}%")

    rtk.stop_rtcm_sender()
    rtk.start_rtcm_sender()
    rtk.set_constellations(["gps", "glonass"])
    total_in = 0
    for _ in range(10):
        for t, size in [(1074, 250), (1084, 200), (1094, 180), (1124, 220), (1005, 25), (1230, 10)]:
            pkt = make_rtcm(size, t)
            total_in += len(pkt)
            rtk.inject_rtcm_to_pixhawk(pkt)
    time.sleep(0.5)
    passed = sum(v["bytes"] for v in rtk.rtcm_by_type.values())
    saving = 100 * (1 - passed / total_in) if total_in else 0
    print(f"     เหลือ GPS+GLONASS: รับเข้า {total_in} ไบต์ -> ส่งต่อ {passed} ไบต์ (ลด {saving:.1f}%)")
    check("ลดข้อมูลได้เกิน 40%", saving > 40, f"ลดได้ {saving:.1f}%")
    rtk.set_constellations(["gps", "glonass", "galileo", "beidou", "sbas", "qzss"])

finally:
    rtk.stop_rtcm_sender(timeout=1.0)
    state.vehicle = None

print("\n" + "=" * 74)
print(f"ผลรวม: ผ่าน {PASS} / ล้มเหลว {FAIL}")
print("=" * 74)
sys.exit(1 if FAIL else 0)
