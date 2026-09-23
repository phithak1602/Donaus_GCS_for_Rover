"""ตัวอ่าน UBX และการหา Survey-In

รันด้วย:  python tests/test_survey_in.py     (ไม่ต้องรัน backend ก่อน)

อาการที่ผู้ใช้เจอ
    "เป้าหมายความแม่นยำ ขยับขึ้นเรื่อย ๆ ไม่ลดลง ค่าสวิง หา Survey-In ไม่ได้สักที"

ข้อบกพร่องที่พบในตัวอ่านเดิม
    idx = ubx_buffer.find(b"...NAV-SVIN header...")
    if idx != -1 and len(ubx_buffer) >= idx + 48:
        _handle_svin(ubx_buffer[idx + 6 : idx + 46], ser)

    1. ไม่ตรวจ checksum เลย  สตรีมจากเสาฐานมีทั้ง UBX และ RTCM ปนกัน
       ถ้าลำดับไบต์นี้บังเอิญโผล่กลาง RTCM จะอ่านขยะมาเป็นค่าความแม่นยำ
       -> ตัวเลขบนหน้าจอกระโดดไปมาแบบไม่มีเหตุผล
    2. หยิบได้ครั้งละหนึ่งข้อความต่อการอ่านหนึ่งรอบ ที่เหลือตกค้างในบัฟเฟอร์
    3. ตัดบัฟเฟอร์ทิ้งด้วย buffer[-1024:] เมื่อยาวเกิน 2048
       ถ้าข้อความอยู่ต้นบัฟเฟอร์จะถูกตัดหายทั้งอัน -> ค่าไม่อัปเดต

เกณฑ์ผ่าน: เฟรมที่ checksum ถูกเท่านั้นที่ถูกอ่าน และต้องไม่มีข้อความหาย
"""
import io
import os
import random
import struct
import sys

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


def ubx(cls, mid, payload):
    """ประกอบเฟรม UBX พร้อม checksum ที่ถูกต้อง"""
    body = bytes([cls, mid, len(payload) & 0xFF, (len(payload) >> 8) & 0xFF]) + payload
    a = b = 0
    for x in body:
        a = (a + x) & 0xFF
        b = (b + a) & 0xFF
    return bytes([0xB5, 0x62]) + body + bytes([a, b])


def svin_payload(dur=100, acc_mm=15000, obs=500, valid=0, active=1,
                 x=-1140000000, y=590000000, z=2040000000):
    """สร้าง payload ของ UBX-NAV-SVIN (40 ไบต์ ตามสเปก u-blox)"""
    p = bytearray(40)
    struct.pack_into("<I", p, 4, 123456)     # iTOW
    struct.pack_into("<I", p, 8, dur)
    struct.pack_into("<i", p, 12, x)
    struct.pack_into("<i", p, 16, y)
    struct.pack_into("<i", p, 20, z)
    struct.pack_into("<I", p, 28, acc_mm)    # meanAcc หน่วย 0.1 มม.
    struct.pack_into("<I", p, 32, obs)
    p[36] = valid
    p[37] = active
    return bytes(p)


def rtcm(mtype=1074, n=200):
    p = bytearray(n)
    p[0] = (mtype >> 4) & 0xFF
    p[1] = (mtype & 0x0F) << 4
    body = bytes([0xD3, (n >> 8) & 3, n & 0xFF]) + bytes(p)
    c = rtk.crc24q(body)
    return body + bytes([(c >> 16) & 0xFF, (c >> 8) & 0xFF, c & 0xFF])


print("=" * 74)
print("  ตัวอ่าน UBX และการหา Survey-In")
print("=" * 74)

# --- 1. อ่านเฟรมปกติ ------------------------------------------------------
print("\n[1] อ่านเฟรม NAV-SVIN ปกติ")
frame = ubx(0x01, 0x3B, svin_payload())
frames, rest = rtk.ubx_frames(bytearray(frame))
check("เจอเฟรมเดียว", len(frames) == 1, str(len(frames)))
check("class/id ถูกต้อง", frames and frames[0][0] == 0x01 and frames[0][1] == 0x3B)
check("payload ยาว 40 ไบต์", frames and len(frames[0][2]) == 40)
check("ไม่เหลือเศษ", len(rest) == 0, f"{len(rest)} ไบต์")

# --- 2. checksum ผิดต้องถูกทิ้ง -------------------------------------------
print("[2] เฟรมที่ checksum ผิดต้องไม่ถูกอ่าน")
bad = bytearray(frame)
bad[-1] ^= 0xFF
frames, _ = rtk.ubx_frames(bad)
check("ทิ้งเฟรมที่ checksum ผิด", len(frames) == 0, str(len(frames)))

bad2 = bytearray(frame)
bad2[10] ^= 0x55           # แก้ payload -> checksum ไม่ตรง
frames, _ = rtk.ubx_frames(bad2)
check("ทิ้งเฟรมที่ payload ถูกแก้", len(frames) == 0, str(len(frames)))

# --- 3. preamble ปลอมกลางข้อมูล RTCM --------------------------------------
print("[3] preamble ปลอมที่โผล่กลางข้อมูล RTCM")
fake = bytearray()
fake += bytes([0xB5, 0x62, 0x01, 0x3B, 0x28, 0x00]) + bytes(range(44))   # หัวถูก แต่ checksum มั่ว
fake += frame
frames, _ = rtk.ubx_frames(fake)
check("อ่านได้เฉพาะเฟรมจริง ไม่หลงกับของปลอม", len(frames) == 1, str(len(frames)))
if frames:
    dur = struct.unpack_from("<I", frames[0][2], 8)[0]
    check("ข้อมูลที่อ่านมาเป็นของเฟรมจริง", dur == 100, str(dur))

# --- 4. หลายเฟรมในรอบเดียว ------------------------------------------------
print("[4] หลายเฟรมมาในการอ่านรอบเดียว")
buf = bytearray()
for i in range(5):
    buf += rtcm(1074, 120)
    buf += ubx(0x01, 0x3B, svin_payload(dur=100 + i, acc_mm=15000 - i * 1000))
frames, rest = rtk.ubx_frames(buf)
check("อ่านครบทั้ง 5 เฟรม", len(frames) == 5, str(len(frames)))
durs = [struct.unpack_from("<I", f[2], 8)[0] for f in frames]
check("ลำดับข้อมูลถูกต้องไม่สลับ", durs == [100, 101, 102, 103, 104], str(durs))

# --- 5. เฟรมถูกแบ่งมาหลายรอบ ---------------------------------------------
print("[5] เฟรมถูกแบ่งมาทีละส่วน (ไม่ครบในรอบเดียว)")
whole = ubx(0x01, 0x3B, svin_payload(dur=777))
buf = bytearray()
got = []
for i in range(0, len(whole), 7):          # ป้อนทีละ 7 ไบต์
    buf.extend(whole[i:i + 7])
    fr, buf = rtk.ubx_frames(buf)
    got.extend(fr)
check("ประกอบกลับได้ครบ", len(got) == 1, str(len(got)))
if got:
    check("ข้อมูลถูกต้องหลังประกอบ",
          struct.unpack_from("<I", got[0][2], 8)[0] == 777)
check("บัฟเฟอร์ถูกล้างหมด", len(buf) == 0, f"{len(buf)} ไบต์")

# --- 6. ข้อมูลสุ่มต้องไม่ถูกอ่านเป็นเฟรม ----------------------------------
print("[6] ยิงข้อมูลสุ่ม 200 KB ต้องไม่มีเฟรมหลอกหลุดมา")
random.seed(4242)
noise = bytearray(random.getrandbits(8) for _ in range(200_000))
frames, _ = rtk.ubx_frames(noise)
check("ไม่มีเฟรมปลอมผ่าน checksum", len(frames) == 0, f"เจอ {len(frames)} เฟรม")

# --- 7. อ่านค่าจาก NAV-SVIN ถูกต้องตามสเปก --------------------------------
print("[7] แปลงค่าจาก NAV-SVIN ตรงตามสเปก u-blox")
state.base_station_serial = None
rtk.reset_svin_history()


class FakeSer:
    pass


ser = FakeSer()
rtk._handle_svin(svin_payload(dur=250, acc_mm=12345, obs=1500, active=1), ser)
sv = state.telemetry_data["survey_in"]
check("duration ถูกต้อง", sv["duration"] == 250, str(sv["duration"]))
# meanAcc หน่วย 0.1 มม. -> 12345 * 0.1 มม. = 1.2345 ม.
check("แปลง meanAcc เป็นเมตรถูกต้อง", abs(sv["accuracy"] - 1.23) < 0.01, str(sv["accuracy"]))
check("obs ถูกต้อง", sv["obs"] == 1500, str(sv["obs"]))
check("active ถูกต้อง", sv["active"] is True)

# --- 8. แนวโน้มความแม่นยำ -------------------------------------------------
print("[8] บอกได้ว่าความแม่นยำกำลังดีขึ้นหรือแย่ลง")
rtk.reset_svin_history()
for i in range(30):                        # 5.0 -> 2.1 ม. (ดีขึ้น)
    rtk._handle_svin(svin_payload(acc_mm=int((5.0 - i * 0.1) * 10000), active=1), ser)
check("ตรวจจับ 'ดีขึ้น' ได้", rtk.svin_trend() == "improving", str(rtk.svin_trend()))

rtk.reset_svin_history()
for i in range(30):                        # 2.0 -> 4.9 ม. (แย่ลง) = อาการที่ผู้ใช้เจอ
    rtk._handle_svin(svin_payload(acc_mm=int((2.0 + i * 0.1) * 10000), active=1), ser)
check("ตรวจจับ 'แย่ลง' ได้", rtk.svin_trend() == "worsening", str(rtk.svin_trend()))

rtk.reset_svin_history()
for i in range(30):                        # แกว่งรอบ 3 ม. ไม่ลู่เข้า
    rtk._handle_svin(svin_payload(acc_mm=int((3.0 + (0.2 if i % 2 else -0.2)) * 10000), active=1), ser)
check("ตรวจจับ 'นิ่ง ไม่ดีขึ้น' ได้", rtk.svin_trend() == "flat", str(rtk.svin_trend()))

print("[9] ไม่เก็บประวัติตอน Survey-In ไม่ได้ทำงาน")
rtk.reset_svin_history()
for _ in range(30):
    rtk._handle_svin(svin_payload(acc_mm=99999, active=0), ser)
check("active = 0 ไม่ถูกนับเป็นประวัติ", rtk.svin_trend() is None, str(rtk.svin_trend()))

print("[10] ค่าดีที่สุดที่เคยได้")
rtk.reset_svin_history()
for acc in (5.0, 3.0, 1.2, 2.5, 4.0):
    rtk._handle_svin(svin_payload(acc_mm=int(acc * 10000), active=1), ser)
sv = state.telemetry_data["survey_in"]
check("จำค่าดีที่สุดได้", abs(sv["best"] - 1.2) < 0.01, str(sv["best"]))

print("=" * 74)
print(f"ผลรวม: ผ่าน {PASS} / ล้มเหลว {FAIL}")
print("=" * 74)
sys.exit(1 if FAIL else 0)
