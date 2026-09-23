"""ทดสอบครบวงจรผ่าน HTTP + MAVLink จริง โดยใช้รถจำลอง

รันด้วย:  python tests/test_e2e_mission.py
(ต้องรัน backend ไว้ก่อน: python main.py)

จำลองสิ่งที่ผู้ใช้ทำจริงบนหน้าเว็บ
  1. เชื่อมต่อบอร์ด
  2. อัปโหลดภารกิจใหญ่ แล้วกด "ยกเลิกการทำงาน" กลางคัน
     -> ต้องหยุดจริง บอร์ดต้องไม่ได้รับ waypoint เพิ่มอีก
  3. กด "ดึงภารกิจจากรถ" ทันทีหลังยกเลิก -> ต้องทำงานได้
  4. อัปโหลดจนจบ -> ต้องสำเร็จและไม่แตะพารามิเตอร์
  5. ทำซ้ำหลายรอบเพื่อหาสภาวะแข่งกัน
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.stdout = __import__("io").TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

from tests.fake_rover import FakeRover  # noqa: E402

BASE = "http://127.0.0.1:8000"
UDP_PORT = 14561

PASS = 0
FAIL = 0


def check(name, cond, detail=""):
    global PASS, FAIL
    if cond:
        PASS += 1
    else:
        FAIL += 1
        print(f"  x FAIL: {name} {detail}")


def post(path, body=None):
    data = json.dumps(body or {}).encode()
    req = urllib.request.Request(
        BASE + path, data=data, headers={"Content-Type": "application/json"}, method="POST"
    )
    return json.load(urllib.request.urlopen(req, timeout=20))


def get(path):
    return json.load(urllib.request.urlopen(BASE + path, timeout=20))


def make_items(n):
    items = [{"seq": 0, "frame": 0, "command": 16, "current": 1, "lat": 18.8372903, "lng": 98.9656484, "alt": 320.0}]
    for i in range(1, n):
        items.append(
            {"seq": i, "frame": 3, "command": 16, "lat": 18.811 + i * 2e-5, "lng": 98.955 + i * 1e-5, "alt": 1.0}
        )
    return items


def wait_progress_clear(timeout=15):
    end = time.time() + timeout
    while time.time() < end:
        st = get("/api/pixhawk/mission/status")
        if not st["busy"] and st["progress"]["type"] is None:
            return True
        time.sleep(0.2)
    return False


# ---------------------------------------------------------------------------
print("=" * 74)
print("  ทดสอบครบวงจร: backend + MAVLink จริง + รถจำลอง")
print("=" * 74)

try:
    get("/api/pixhawk/status")
except Exception as e:
    print(f"\nติดต่อ backend ไม่ได้ ({e})\nกรุณารัน  python main.py  ก่อน")
    sys.exit(2)

STORED = [
    {"lat": 18.8372903, "lng": 98.9656484, "frame": 0, "command": 16, "alt": 320.0},
    {"lat": 18.8112297, "lng": 98.9551238, "frame": 3, "command": 16, "alt": 1.0},
    {"lat": 18.8121286, "lng": 98.9552809, "frame": 3, "command": 16, "alt": 1.0},
    {"lat": 18.8121279, "lng": 98.9552855, "frame": 3, "command": 16, "alt": 1.0},
]

rover = FakeRover(endpoint=f"udpout:127.0.0.1:{UDP_PORT}", item_delay=0.03, stored_mission=list(STORED))
rover.start()
time.sleep(1.0)

# --- 1. เชื่อมต่อ ---------------------------------------------------------
print("\n[1] เชื่อมต่อบอร์ด")
res = post("/api/pixhawk/connect", {"port": f"udpin:127.0.0.1:{UDP_PORT}", "baudrate": 115200})
check("เชื่อมต่อสำเร็จ", res["status"] == "success", res.get("message", ""))
time.sleep(1.5)
check("สถานะรายงานว่าเชื่อมต่อแล้ว", get("/api/pixhawk/status")["connected"] is True)

# --- 2. อ่านพารามิเตอร์ ---------------------------------------------------
print("[2] อ่านพารามิเตอร์จากบอร์ด")
res = post("/api/pixhawk/params/get", {"names": ["WP_RADIUS", "WP_SPEED"]})
check("อ่าน WP_RADIUS ได้", res["status"] == "success" and res["values"].get("WP_RADIUS") is not None, str(res))
if res.get("values", {}).get("WP_RADIUS") is not None:
    check("ค่าตรงกับที่จูนไว้ (0.3)", abs(res["values"]["WP_RADIUS"] - 0.3) < 1e-4, str(res["values"]))

# --- 3. อัปโหลดแล้วกดยกเลิกกลางคัน ---------------------------------------
print("[3] อัปโหลดภารกิจใหญ่แล้วกดยกเลิกกลางคัน")
rover.received_items.clear()
res = post("/api/pixhawk/mission/upload", {"items": make_items(400)})
check("สั่งอัปโหลดสำเร็จ", res["status"] == "success", str(res))

time.sleep(3.0)
mid = len(rover.received_items)
check("บอร์ดกำลังรับข้อมูลอยู่จริง", mid > 5, f"รับไปแล้ว {mid} รายการ")
check("สถานะเป็น busy", get("/api/pixhawk/mission/status")["busy"] is True)

t0 = time.time()
res = post("/api/pixhawk/mission/cancel")
cancel_time = time.time() - t0
check("cancel ตอบกลับเร็ว (<5s)", cancel_time < 5.0, f"{cancel_time:.2f}s")
check("cancel ตอบ success", res["status"] == "success")

at_cancel = len(rover.received_items)
time.sleep(2.5)
after = len(rover.received_items)
check(
    "หลังยกเลิก บอร์ดไม่ได้รับ waypoint เพิ่มอีก",
    after - at_cancel <= 2,
    f"รับเพิ่มอีก {after - at_cancel} รายการ (ตอนกด {at_cancel} -> ตอนนี้ {after})",
)
check("อัปโหลดไม่จบสมบูรณ์ (ถูกหยุดจริง)", not rover.upload_finished)
check("บอร์ดได้รับสัญญาณยกเลิก", rover.upload_cancelled)

st = get("/api/pixhawk/mission/status")
check("ไม่ busy แล้ว", st["busy"] is False, str(st))
check("missionProgress ถูกล้าง (หน้าจอไม่ค้าง)", st["progress"]["type"] is None, str(st["progress"]))

# --- 4. ดึงภารกิจจากรถทันทีหลังยกเลิก -------------------------------------
print("[4] ดึงภารกิจจากรถทันทีหลังยกเลิก")
rover.stored_mission = list(STORED)
res = get("/api/pixhawk/mission/download")
check("สั่งดาวน์โหลดได้ (ไม่ถูกบล็อก)", res["status"] == "success", str(res))
check("ดาวน์โหลดจบใน 15 วินาที", wait_progress_clear(15))

wps = get("/api/pixhawk/mission/waypoints")
check("ได้ข้อมูลกลับมา", len(wps["items"]) == len(STORED), f"ได้ {len(wps['items'])} รายการ")
if len(wps["items"]) == len(STORED):
    check("HOME frame = 0", wps["items"][0]["frame"] == 0)
    check("waypoint frame = 3", wps["items"][1]["frame"] == 3)
    check("พิกัดถูกต้อง", abs(wps["items"][1]["lat"] - 18.8112297) < 1e-6, str(wps["items"][1]["lat"]))
    check("waypoints ตัด HOME ออกให้", len(wps["waypoints"]) == len(STORED) - 1)

# --- 5. อัปโหลดจนจบ -------------------------------------------------------
print("[5] อัปโหลดขนาดปกติจนจบ")
rover.received_items.clear()
rover.upload_finished = False
before_params = dict(rover.params)

res = post("/api/pixhawk/mission/upload", {"items": make_items(40)})
check("สั่งอัปโหลดสำเร็จ", res["status"] == "success")
check("อัปโหลดจบใน 25 วินาที", wait_progress_clear(25))
check("บอร์ดได้รับครบ 40 รายการ", len(rover.received_items) == 40, f"ได้ {len(rover.received_items)}")
check("บอร์ดยืนยันรับครบ", rover.upload_finished)
check(
    "ไม่แตะพารามิเตอร์ที่จูนไว้",
    rover.params == before_params,
    f"เปลี่ยนไป: { {k: v for k, v in rover.params.items() if before_params.get(k) != v} }",
)

if rover.received_items:
    it0 = rover.received_items.get(0)
    it1 = rover.received_items.get(1)
    check("HOME ส่ง frame 0", it0 is not None and it0.frame == 0)
    check("waypoint ส่ง frame 3", it1 is not None and it1.frame == 3)
    check("waypoint alt ไม่ถูกบังคับเป็น 0", it1 is not None and abs(it1.z - 1.0) < 1e-4, str(it1.z if it1 else None))

# --- 6. เขียนพารามิเตอร์เมื่อสั่งเท่านั้น ---------------------------------
print("[6] เขียน WP_RADIUS เมื่อสั่งเท่านั้น")
rover.received_items.clear()
res = post("/api/pixhawk/mission/upload", {"items": make_items(20), "wpRadius": 1.25})
check("สั่งอัปโหลดสำเร็จ", res["status"] == "success")
check("อัปโหลดจบ", wait_progress_clear(25))
time.sleep(1.0)
check("เขียน WP_RADIUS ตามที่สั่ง", abs(rover.params.get("WP_RADIUS", 0) - 1.25) < 1e-3, str(rover.params.get("WP_RADIUS")))

# คืนค่าเดิมให้รถจำลอง
rover.params["WP_RADIUS"] = 0.3
rover.params["WP_RADIUS_M"] = 0.3

# --- 7. ทำซ้ำหลายรอบ ------------------------------------------------------
print("[7] ทำซ้ำ 6 รอบ: อัปโหลด -> ยกเลิก -> ดาวน์โหลด")
ok = True
for i in range(6):
    rover.received_items.clear()
    rover.upload_cancelled = False
    rover.upload_finished = False

    post("/api/pixhawk/mission/upload", {"items": make_items(300)})
    time.sleep(0.6 + (i % 4) * 0.35)     # ยกเลิกที่จังหวะต่างกันในแต่ละรอบ
    post("/api/pixhawk/mission/cancel")

    at_cancel = len(rover.received_items)
    time.sleep(1.2)
    grew = len(rover.received_items) - at_cancel
    if grew > 2:
        ok = False
        print(f"     รอบ {i + 1}: หลังยกเลิกยังรับเพิ่มอีก {grew} รายการ")

    st = get("/api/pixhawk/mission/status")
    if st["busy"] or st["progress"]["type"] is not None:
        ok = False
        print(f"     รอบ {i + 1}: สถานะค้าง {st}")

    rover.stored_mission = list(STORED)
    d = get("/api/pixhawk/mission/download")
    if d["status"] != "success":
        ok = False
        print(f"     รอบ {i + 1}: ดาวน์โหลดสั่งไม่ได้ {d}")
    if not wait_progress_clear(15):
        ok = False
        print(f"     รอบ {i + 1}: ดาวน์โหลดค้าง")

check("ทำซ้ำ 6 รอบ ยกเลิกได้จริงและดาวน์โหลดต่อได้ทุกรอบ", ok)

# --- 8. กดยกเลิกรัว ๆ -----------------------------------------------------
print("[8] กดปุ่มรัว ๆ (หาสภาวะแข่งกัน)")
post("/api/pixhawk/mission/upload", {"items": make_items(300)})
for _ in range(8):
    post("/api/pixhawk/mission/cancel")
    time.sleep(0.05)
check("กดยกเลิกรัว ๆ แล้วสถานะสะอาด", wait_progress_clear(10))

post("/api/pixhawk/mission/upload", {"items": make_items(100)})
post("/api/pixhawk/mission/upload", {"items": make_items(100)})
get("/api/pixhawk/mission/download")
post("/api/pixhawk/mission/cancel")
check("สั่งงานทับกันแล้วยังสะอาด", wait_progress_clear(10))
check("backend ยังตอบสนองปกติ", get("/api/pixhawk/status")["status"] == "success")

# --- จบ -------------------------------------------------------------------
post("/api/pixhawk/disconnect")
rover.stop()
time.sleep(0.5)

print("\n" + "=" * 74)
print(f"ผลรวม: ผ่าน {PASS} / ล้มเหลว {FAIL}")
print("=" * 74)
sys.exit(1 if FAIL else 0)
