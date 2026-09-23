"""ทดสอบว่า event loop ไม่ถูกบล็อก แม้อุปกรณ์อนุกรมค้าง

รันด้วย:  python tests/test_event_loop.py   (ต้องรัน backend ไว้ก่อน)

จำลองอาการที่ผู้ใช้เจอจริง
  * Base Station ที่ "ค้าง" (อ่านพอร์ตแล้วไม่คืนค่าเลย)
  * กดยกเลิก Survey-In ตอนอุปกรณ์ไม่ตอบสนอง
  * กดตัดการเชื่อมต่อขณะอุปกรณ์ค้าง
  * รีเฟรชหน้าเว็บทิ้ง WebSocket ค้างไว้

เกณฑ์ผ่าน: ทุกกรณีเซิร์ฟเวอร์ต้องยังตอบ HTTP ได้ภายใน 2 วินาที
"""
import io
import json
import os
import sys
import threading
import time
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

BASE = os.environ.get("GCS_TEST_BASE", "http://127.0.0.1:8000")
# แยก host/port ไว้ใช้กับ raw socket ของ WebSocket
# (ห้าม hardcode 8000 ไม่งั้นเวลาทดสอบที่พอร์ตอื่นจะไปต่อเซิร์ฟเวอร์ผิดตัว)
_hp = BASE.split("//", 1)[1].split("/")[0]
WS_HOST = _hp.split(":")[0]
WS_PORT = int(_hp.split(":")[1]) if ":" in _hp else 80
PASS = FAIL = 0


def check(name, cond, detail=""):
    global PASS, FAIL
    if cond:
        PASS += 1
    else:
        FAIL += 1
        print(f"  x FAIL: {name} {detail}")


def get(path, timeout=5):
    return json.load(urllib.request.urlopen(BASE + path, timeout=timeout))


def post(path, body=None, timeout=15):
    req = urllib.request.Request(
        BASE + path, data=json.dumps(body or {}).encode(),
        headers={"Content-Type": "application/json"}, method="POST"
    )
    return json.load(urllib.request.urlopen(req, timeout=timeout))


def responsive(tries=3, limit=2.0):
    """เซิร์ฟเวอร์ยังตอบเร็วอยู่ไหม คืน (ok, เวลาที่ช้าสุด)"""
    worst = 0.0
    for _ in range(tries):
        t0 = time.time()
        try:
            get("/api/health", timeout=limit + 1)
        except Exception:
            return False, limit + 1
        worst = max(worst, time.time() - t0)
        time.sleep(0.1)
    return worst <= limit, worst


print("=" * 74)
print("  ทดสอบว่า event loop ไม่ถูกบล็อก")
print("=" * 74)

try:
    get("/api/health")
except Exception as e:
    print(f"\nติดต่อ backend ไม่ได้ ({e})\nกรุณารัน  python main.py  ก่อน")
    sys.exit(2)

# --- 1. สภาวะปกติ ---------------------------------------------------------
print("\n[1] สภาวะปกติ")
ok, worst = responsive(5)
check("เซิร์ฟเวอร์ตอบเร็ว", ok, f"ช้าสุด {worst:.2f}s")
h = get("/api/health")
check("มี endpoint /api/health", h["status"] == "success")
check("รายงาน lag ของ event loop", "eventLoop" in h and "maxLagMs" in h["eventLoop"], str(h.get("eventLoop")))
base_stalls = h["eventLoop"]["stalls"]
print(f"     lag ล่าสุด {h['eventLoop']['lastLagMs']} ms | สูงสุด {h['eventLoop']['maxLagMs']} ms | stall {base_stalls} ครั้ง")

# --- 2. สั่ง RTK ตอนไม่มีอุปกรณ์ ------------------------------------------
print("[2] สั่ง RTK ตอนไม่มีอุปกรณ์จริง")
t0 = time.time()
r = post("/api/pixhawk/rtk/connect", {"mode": "base", "port": "COM_NOT_EXIST", "baudrate": 115200})
elapsed = time.time() - t0
check("ตอบกลับพร้อมข้อความผิดพลาด", r["status"] == "error", str(r))
check("ไม่ค้างนาน (<8s)", elapsed < 8, f"{elapsed:.2f}s")
ok, worst = responsive()
check("เซิร์ฟเวอร์ยังตอบได้", ok, f"ช้าสุด {worst:.2f}s")

# --- 3. Survey-In ตอนไม่มี base -------------------------------------------
print("[3] Survey-In / cancel ตอนไม่มี Base Station")
for path, body in [
    ("/api/pixhawk/rtk/survey-in", {"targetAccuracy": 2.0, "targetDuration": 60}),
    ("/api/pixhawk/rtk/cancel-survey-in", None),
    ("/api/pixhawk/rtk/set-fixed-ecef", None),
    ("/api/pixhawk/rtk/revert-base", None),
]:
    t0 = time.time()
    r = post(path, body)
    dt = time.time() - t0
    check(f"{path} ตอบเร็ว", dt < 3, f"{dt:.2f}s")
    check(f"{path} ตอบเป็น error ไม่ crash", r["status"] == "error", str(r))
ok, worst = responsive()
check("เซิร์ฟเวอร์ยังตอบได้", ok, f"ช้าสุด {worst:.2f}s")

# --- 4. ตัดการเชื่อมต่อ RTK ซ้ำ ๆ -----------------------------------------
print("[4] กดตัดการเชื่อมต่อ RTK รัว ๆ")
t0 = time.time()
for _ in range(8):
    post("/api/pixhawk/rtk/disconnect")
elapsed = time.time() - t0
check("กด 8 ครั้งเสร็จใน 10 วินาที", elapsed < 10, f"{elapsed:.2f}s")
ok, worst = responsive()
check("เซิร์ฟเวอร์ยังตอบได้", ok, f"ช้าสุด {worst:.2f}s")
st = get("/api/pixhawk/rtk/status")
check("สถานะสะอาด", st["running"] is False and st["baseAlive"] is False, str(st))

# --- 5. เชื่อมต่อบอร์ดที่ไม่มีอยู่จริง ------------------------------------
print("[5] เชื่อมต่อบอร์ดที่พอร์ตไม่มีอยู่จริง (เดิมบล็อก 15 วินาที)")
done = threading.Event()
result = {}


def do_connect():
    try:
        result["r"] = post("/api/pixhawk/connect", {"port": "COM_NOPE", "baudrate": 57600}, timeout=30)
    except Exception as e:
        result["e"] = str(e)
    done.set()


th = threading.Thread(target=do_connect, daemon=True)
th.start()
time.sleep(0.5)
# ระหว่างที่คำสั่ง connect ยังทำงานอยู่ เซิร์ฟเวอร์ต้องยังรับคำขออื่นได้
ok, worst = responsive(3, limit=2.0)
check("ระหว่าง connect เซิร์ฟเวอร์ยังตอบคำขออื่นได้", ok, f"ช้าสุด {worst:.2f}s")
done.wait(30)
check("คำสั่ง connect จบเรียบร้อย", done.is_set())

# --- 6. WebSocket ค้าง (จำลองการรีเฟรชหน้าเว็บ) ---------------------------
print("[6] WebSocket ที่หลุดแบบไม่สะอาด (จำลองรีเฟรชหน้าเว็บ)")
try:
    import socket

    # นับ client ที่มีอยู่ก่อน (อาจมีเบราว์เซอร์ของผู้ใช้เปิดหน้าเว็บค้างอยู่)
    baseline_clients = get("/api/health")["wsClients"]
    print(f"     client ที่มีอยู่ก่อนทดสอบ: {baseline_clients}")

    sockets = []
    for i in range(4):
        # เปิด WebSocket handshake แล้วทิ้งไว้เฉย ๆ ไม่อ่านข้อมูลเลย
        s = socket.create_connection((WS_HOST, WS_PORT), timeout=5)
        s.sendall(
            b"GET /ws/telemetry HTTP/1.1\r\n"
            + f"Host: {WS_HOST}:{WS_PORT}\r\n".encode()
            + b"Upgrade: websocket\r\nConnection: Upgrade\r\n"
            b"Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n"
            b"Sec-WebSocket-Version: 13\r\n\r\n"
        )
        sockets.append(s)
    time.sleep(1.0)
    h = get("/api/health")
    print(f"     client ที่เซิร์ฟเวอร์เห็นตอนนี้: {h['wsClients']}")
    check("รับ client ใหม่ครบ", h["wsClients"] >= baseline_clients + 4, str(h["wsClients"]))

    # ตัดสายดิบ ๆ โดยไม่ปิด WebSocket ให้ถูกวิธี (เหมือนรีเฟรชหน้าเว็บ)
    for s in sockets:
        s.close()
    time.sleep(2.0)

    ok, worst = responsive(5, limit=2.0)
    check("รีเฟรช/ตัดสายดิบ ๆ แล้วเซิร์ฟเวอร์ยังตอบได้", ok, f"ช้าสุด {worst:.2f}s")

    # รอให้ broadcaster ตรวจเจอและเก็บกวาด (ส่งทุก 200 ms, timeout 2 วินาที)
    deadline = time.time() + 12
    remaining = None
    while time.time() < deadline:
        remaining = get("/api/health")["wsClients"]
        if remaining <= baseline_clients:
            break
        time.sleep(0.5)
    check(
        "เก็บกวาด client ที่ตายแล้ว",
        remaining <= baseline_clients,
        f"เหลือ {remaining} (เริ่มต้น {baseline_clients})",
    )
except Exception as e:
    check("ทดสอบ WebSocket", False, str(e))

# --- 7. ยิงคำขอพร้อมกันเยอะ ๆ ---------------------------------------------
print("[7] ยิงคำขอพร้อมกัน 30 รายการ")
errors = []


def hammer(path):
    try:
        get(path, timeout=10)
    except Exception as e:
        errors.append(str(e))


t0 = time.time()
threads = []
for i in range(30):
    p = ["/api/health", "/api/pixhawk/status", "/api/missions", "/api/pixhawk/rtk/status"][i % 4]
    th = threading.Thread(target=hammer, args=(p,), daemon=True)
    threads.append(th)
    th.start()
for th in threads:
    th.join(15)
elapsed = time.time() - t0
check("ทุกคำขอสำเร็จ", not errors, f"{len(errors)} ผิดพลาด: {errors[:2]}")
check("เสร็จภายใน 10 วินาที", elapsed < 10, f"{elapsed:.2f}s")

# --- 8. สรุปสุขภาพ event loop ---------------------------------------------
print("[8] สรุปสุขภาพ event loop")
h = get("/api/health")
el = h["eventLoop"]
new_stalls = el["stalls"] - base_stalls
print(f"     lag สูงสุดตลอดการทดสอบ {el['maxLagMs']} ms | stall เพิ่ม {new_stalls} ครั้ง")
check("ไม่มีการค้างเกิน 500 ms ระหว่างทดสอบ", new_stalls == 0, f"ค้าง {new_stalls} ครั้ง")
check("lag สูงสุดต่ำกว่า 1 วินาที", el["maxLagMs"] < 1000, f"{el['maxLagMs']} ms")

print("\n" + "=" * 74)
print(f"ผลรวม: ผ่าน {PASS} / ล้มเหลว {FAIL}")
print("=" * 74)
sys.exit(1 if FAIL else 0)
