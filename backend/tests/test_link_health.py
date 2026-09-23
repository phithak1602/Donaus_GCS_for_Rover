"""ความเสถียรของลิงก์: heartbeat · NTRIP ต่อใหม่เอง · คอนโซลไม่ท่วม

รันด้วย:  python tests/test_link_health.py     (ไม่ต้องรัน backend ก่อน)

สามเรื่องที่ตรวจ
  ก) รู้ได้ไหมว่าลิงก์ตายทั้งที่ดองเกิลยังเสียบอยู่
     เดิมหน้าเว็บดูแค่ state.vehicle is not None ซึ่งบอกแค่ว่า "เปิดพอร์ตไว้"
     วิทยุขาดหรือรถดับ หน้าเว็บก็ยังขึ้น Online ต่อไปเรื่อย ๆ

  ข) NTRIP หลุดแล้วต่อใหม่เองไหม
     เซิร์ฟเวอร์ VRS ปิดการเชื่อมต่อเป็นเรื่องปกติมาก เดิมงานจะจบเงียบ ๆ
     RTCM หยุดไหล รถตกจาก RTK Fixed เป็น Float โดยไม่มีอะไรเตือน

  ค) อุปกรณ์ถูกถอดแล้วคอนโซลถูกยิงวินาทีละร้อยบรรทัดไหม
     การพิมพ์บน Windows ช้าและถือ GIL ทั้งโปรแกรมจะหน่วงตาม
"""
import asyncio
import io
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

from app import mavlink_link, rtk, state  # noqa: E402

PASS = 0
FAIL = 0


def check(name, cond, detail=""):
    global PASS, FAIL
    if cond:
        PASS += 1
        print(f"  ผ่าน  {name}")
    else:
        FAIL += 1
        print(f"  ล้มเหลว  {name} {detail}")


def head(s):
    print(f"\n[{s}]")


print("=" * 74)
print("  ความเสถียรของลิงก์")
print("=" * 74)

# ---------------------------------------------------------------------------
head("1. รู้ได้ว่าลิงก์ตายทั้งที่ยังเปิดพอร์ตอยู่")
# ---------------------------------------------------------------------------
state.vehicle = None
mavlink_link._last_heartbeat = 0.0
check("ยังไม่เชื่อมต่อ -> อายุ heartbeat เป็น None", mavlink_link.heartbeat_age() is None)
check("ยังไม่เชื่อมต่อ -> ถือว่าลิงก์ไม่พร้อม", mavlink_link.link_alive() is False)


class _FakeVehicle:
    target_system = 1
    target_component = 1


state.vehicle = _FakeVehicle()
mavlink_link._last_heartbeat = 0.0
check("เปิดพอร์ตแล้วแต่ยังไม่เคยได้ heartbeat -> ยังไม่ถือว่าพร้อม",
      mavlink_link.heartbeat_age() is None and mavlink_link.link_alive() is False)

mavlink_link._last_heartbeat = time.time()
check("เพิ่งได้ heartbeat -> ลิงก์พร้อม", mavlink_link.link_alive() is True)
# ระวัง: heartbeat_age() คืน 0.0 ได้ ซึ่งเป็นค่าเท็จ ห้ามใช้ (x or default)
_age = mavlink_link.heartbeat_age()
check("อายุ heartbeat ใกล้ศูนย์", _age is not None and _age < 0.5, str(_age))

# วิทยุขาด: ดองเกิลยังเสียบอยู่ (state.vehicle ไม่เป็น None) แต่ heartbeat หยุด
mavlink_link._last_heartbeat = time.time() - 10
check("heartbeat เงียบ 10 วินาที -> ลิงก์ตาย (ทั้งที่พอร์ตยังเปิด)",
      mavlink_link.link_alive() is False and state.vehicle is not None)
check("อายุ heartbeat รายงานเป็นวินาทีจริง",
      9 < (mavlink_link.heartbeat_age() or 0) < 12, str(mavlink_link.heartbeat_age()))

# เกณฑ์ 3 วินาที: ArduPilot ส่ง HEARTBEAT ทุก 1 วินาที
mavlink_link._last_heartbeat = time.time() - 2
check("เงียบ 2 วินาที -> ยังถือว่าพร้อม (เผื่อแพ็กเก็ตหายบ้าง)",
      mavlink_link.link_alive() is True)
mavlink_link._last_heartbeat = time.time() - 4
check("เงียบ 4 วินาที -> ถือว่าตาย", mavlink_link.link_alive() is False)
state.vehicle = None

# ---------------------------------------------------------------------------
head("2. NTRIP ต่อใหม่เองเมื่อหลุด")
# ---------------------------------------------------------------------------
check("มีฟังก์ชันรายงานสถานะการต่อใหม่", callable(getattr(rtk, "retry_state", None)))
rs = rtk.retry_state()
check("สถานะเริ่มต้นมีครบทุกช่อง",
      all(k in rs for k in ("attempt", "nextInSec", "lastError")), str(rs))

# ข้อผิดพลาดที่ต่อใหม่ไปก็ไม่หาย ต้องไม่วนต่อไม่รู้จบ
check("รหัสผ่านผิด (401) ถือเป็นข้อผิดพลาดที่ต่อใหม่ไม่ช่วย",
      rtk._fatal("ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง (401 Unauthorized)") is True)
check("ไม่พบ mountpoint (404) ถือเป็นข้อผิดพลาดที่ต่อใหม่ไม่ช่วย",
      rtk._fatal("ไม่พบ mountpoint 'RTCM32' (404)") is True)
check("เน็ตหลุดกลางทาง ต้องต่อใหม่", rtk._fatal("Connection reset by peer") is False)
check("ไม่มีข้อความผิดพลาด ต้องต่อใหม่", rtk._fatal(None) is False)


async def _reconnect_cases():
    """ต่อไปยังพอร์ตที่ไม่มีใครฟัง — ต้องพยายามใหม่แล้วหยุดได้จริง"""
    # 1) พยายามใหม่จริงไหม
    task = asyncio.create_task(
        rtk.ntrip_client_task("127.0.0.1", 1, "MP", "u", "p")
    )
    await asyncio.sleep(3.0)
    tried = rtk.retry_state()["attempt"]
    check("ต่อไม่ติด -> นับรอบการต่อใหม่ (ไม่ยอมแพ้ตั้งแต่ครั้งแรก)", tried >= 1,
          f"พยายาม {tried} ครั้ง")
    check("ระหว่างรอต่อใหม่ ยังถือว่า RTK ทำงานอยู่", state.rtk_running is True)

    # 2) สั่งหยุดต้องหยุดได้จริงภายในเวลาสั้น ๆ
    state.rtk_running = False
    t0 = time.time()
    try:
        await asyncio.wait_for(asyncio.shield(task), timeout=5.0)
    except asyncio.TimeoutError:
        pass
    took = time.time() - t0
    check("สั่งหยุดแล้วหยุดจริงภายใน 5 วินาที", task.done(), f"ใช้เวลา {took:.1f} วินาที")
    check("หยุดแล้วล้างสถานะการต่อใหม่", rtk.retry_state()["attempt"] == 0,
          str(rtk.retry_state()))
    check("หยุดแล้ว rtk_running เป็น False", state.rtk_running is False)

    # 3) ยกเลิกแบบบังคับก็ต้องไม่ค้าง
    state.rtk_running = True
    task2 = asyncio.create_task(rtk.ntrip_client_task("127.0.0.1", 1, "MP", "", ""))
    await asyncio.sleep(0.5)
    task2.cancel()
    try:
        await asyncio.wait_for(asyncio.shield(task2), timeout=3.0)
    except (asyncio.CancelledError, asyncio.TimeoutError):
        pass
    check("ยกเลิกแบบบังคับแล้วงานจบจริง", task2.done())
    state.rtk_running = False


asyncio.run(_reconnect_cases())

# ---------------------------------------------------------------------------
head("3. เธรดอ่าน MAVLink ไม่ยิงคอนโซลจนหน่วงทั้งโปรแกรม")
# ---------------------------------------------------------------------------
check("มีตัวนับข้อผิดพลาดติดกัน", hasattr(mavlink_link, "_rx_error_count"))
check("มีตัวจับเวลาการพิมพ์ครั้งล่าสุด", hasattr(mavlink_link, "_rx_error_logged_at"))

src = io.open(
    os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                 "app", "mavlink_link.py"),
    encoding="utf-8",
).read()
check("จำกัดการพิมพ์ด้วยช่วงเวลา ไม่ใช่พิมพ์ทุกครั้ง",
      "_rx_error_logged_at > 5.0" in src)
check("พังติดกันมาก ๆ แล้วถอยจังหวะให้ยาวขึ้น",
      "_rx_error_count > 50" in src)
check("สำเร็จแล้วรีเซ็ตตัวนับ", "_rx_error_count = 0" in src.split("def mavlink_thread")[1])

# ---------------------------------------------------------------------------
head("4. คิว RTCM ต้องมีเพดานเสมอ (กันหน่วยความจำบวม)")
# ---------------------------------------------------------------------------
check("คิว RTCM มีเพดาน", rtk._rtcm_queue.maxsize > 0, str(rtk._rtcm_queue.maxsize))
check("มีเพดานคิวงานค้างของพอร์ต", rtk.RTCM_BACKLOG_LIMIT > 0)

# คิวเต็มแล้วต้องทิ้งอันเก่า ไม่ใช่บล็อกผู้เรียก
state.vehicle = _FakeVehicle()
rtk._drain_queue()
rtk.resume_rtcm()
before = dict(rtk.rtcm_stats)
t0 = time.time()
for _ in range(rtk._rtcm_queue.maxsize + 200):
    rtk.inject_rtcm_to_pixhawk(b"\xd3\x00\x13\x3e\xd7\xd3\x02\x02\x98\x0e\xde\xef\x34\xb4\xbd\x62"
                               b"\xac\x09\x41\x98\x6f\x33\x36\x0b\x98")
elapsed = time.time() - t0
check("ยัดข้อมูลเกินเพดานแล้วไม่บล็อกผู้เรียก", elapsed < 2.0, f"{elapsed:.2f} วินาที")
check("คิวไม่โตเกินเพดาน", rtk._rtcm_queue.qsize() <= rtk._rtcm_queue.maxsize,
      f"{rtk._rtcm_queue.qsize()}/{rtk._rtcm_queue.maxsize}")
rtk._drain_queue()
state.vehicle = None

print("\n" + "=" * 74)
print(f"ผลรวม: ผ่าน {PASS} / ล้มเหลว {FAIL}")
print("=" * 74)
sys.exit(1 if FAIL else 0)
