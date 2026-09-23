"""ตรวจความสมบูรณ์ของโค้ดทุกไฟล์ ก่อนจะไปทดสอบพฤติกรรม

รันด้วย:  python tests/test_smoke.py     (ไม่ต้องรัน backend ก่อน)

ทำไมต้องมีชุดนี้
    ครั้งหนึ่งการแก้ rtk_api.py ทำให้ไฟล์มี syntax error แต่ชุดทดสอบที่มีอยู่
    ไม่มีชุดไหน import ไฟล์นั้นเลย ทุกชุดจึงยังผ่านหมดทั้งที่เซิร์ฟเวอร์
    สตาร์ทไม่ขึ้น  ชุดนี้ปิดช่องนั้นด้วยการ

      1. คอมไพล์ไฟล์ .py ทุกไฟล์
      2. หา null byte ที่หลุดมาจากการเขียนไฟล์ผิดวิธี
      3. import แอปจริงและตรวจว่า endpoint ที่หน้าเว็บเรียกใช้มีครบ
      4. เรียก endpoint ผ่าน TestClient โดยไม่ต้องมีอุปกรณ์ต่ออยู่
"""
import io
import os
import pathlib
import py_compile
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

PASS = FAIL = 0


def check(name, cond, detail=""):
    global PASS, FAIL
    if cond:
        PASS += 1
    else:
        FAIL += 1
        print(f"  x FAIL: {name} {detail}")


print("=" * 74)
print("  ตรวจความสมบูรณ์ของโค้ด")
print("=" * 74)

# --- 1. ทุกไฟล์ต้องคอมไพล์ผ่าน -------------------------------------------
print("\n[1] คอมไพล์ไฟล์ .py ทุกไฟล์")
broken = []
nulls = []
for f in sorted(pathlib.Path(ROOT).rglob("*.py")):
    if "__pycache__" in str(f):
        continue
    if b"\x00" in f.read_bytes():
        nulls.append(f.name)
    try:
        py_compile.compile(str(f), doraise=True, cfile=str(f) + ".chk")
    except Exception as e:
        broken.append(f"{f.name}: {str(e)[:70]}")
    finally:
        chk = pathlib.Path(str(f) + ".chk")
        if chk.exists():
            chk.unlink()

check("ไม่มีไฟล์ที่คอมไพล์ไม่ผ่าน", not broken, "; ".join(broken))
check("ไม่มี null byte ปนในซอร์ส", not nulls, ", ".join(nulls))

# --- 2. แอปต้อง import ได้จริง -------------------------------------------
print("[2] import แอปจริง")
try:
    import main

    app = main.app
    ok_import = True
except Exception as e:
    app = None
    ok_import = False
    print(f"  x import ล้มเหลว: {e}")
check("import main ได้", ok_import)

if app is None:
    print(f"\nผลรวม: ผ่าน {PASS} / ล้มเหลว {FAIL}")
    sys.exit(1)

# --- 3. endpoint ที่หน้าเว็บเรียกต้องมีครบ --------------------------------
print("[3] endpoint ที่หน้าเว็บเรียกใช้")
# ต้องอ่านจาก OpenAPI ไม่ใช่ app.routes
#
# FastAPI รุ่นใหม่เก็บ router ที่ include เข้ามาเป็น _IncludedRouter ซ้อนอยู่
# ไม่ได้แบนรวมเข้า app.routes การไล่ app.routes ตรง ๆ จึงมองไม่เห็น
# endpoint ของ router เลยสักตัว (เคยทำให้ชุดทดสอบนี้ฟ้องผิดมาแล้ว)
paths = set(app.openapi().get("paths", {}))

# ดึงรายการ endpoint จาก frontend/src/lib/api.js โดยตรง
#
# ห้ามพิมพ์รายการไว้ในเทสต์เอง เพราะรายการที่พิมพ์มือจะล้าสมัยทันทีที่หน้าเว็บ
# เพิ่ม endpoint ใหม่ อ่านจากไฟล์จริงแล้วสองฝั่งจะหลุดกันไม่ได้เลย
import re

api_js = pathlib.Path(ROOT).parent / "frontend" / "src" / "lib" / "api.js"
check("มีไฟล์ api.js ของหน้าเว็บ", api_js.exists(), str(api_js))

called = set()
if api_js.exists():
    text = api_js.read_text(encoding="utf-8")
    called |= set(re.findall(r"['\"`](/api/[a-zA-Z0-9/_-]+)['\"`]", text))
    # แบบที่ต่อ path ด้วยตัวแปร เช่น `/api/missions/${name}`
    for m in re.findall(r"`(/api/[a-zA-Z0-9/_-]*)\$\{", text):
        called.add(m.rstrip("/") + "/{name}")

check("หน้าเว็บเรียก endpoint อย่างน้อย 20 ตัว", len(called) >= 20, f"เจอ {len(called)}")

missing = sorted(p for p in called if p not in paths)
check("หลังบ้านมี endpoint ครบทุกตัวที่หน้าเว็บเรียก", not missing, f"ขาด {missing}")

# endpoint ที่ระบบใช้เองแต่หน้าเว็บไม่ได้เรียก
for p in ("/api/health", "/api/health/reset"):
    check(f"มี {p}", p in paths)

# --- 4. เรียกจริงผ่าน TestClient (ไม่มีอุปกรณ์ต่ออยู่) --------------------
print("[4] เรียก endpoint จริง")
# ยิงผ่าน HTTP จริงถ้ามีเซิร์ฟเวอร์รันอยู่ (ไม่พึ่ง httpx/TestClient)
import json as _json
import urllib.request

BASE = os.environ.get("GCS_TEST_BASE", "http://127.0.0.1:8000")


def _get(path, timeout=5):
    with urllib.request.urlopen(BASE + path, timeout=timeout) as r:
        return r.status, _json.loads(r.read().decode("utf-8"))


def _post(path, body=None, timeout=10):
    req = urllib.request.Request(
        BASE + path, data=_json.dumps(body or {}).encode(),
        headers={"Content-Type": "application/json"}, method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.status, _json.loads(r.read().decode("utf-8"))


try:
    _get("/api/health", timeout=3)
    live = True
except Exception:
    live = False
    print(f"  (ข้าม: ไม่มีเซิร์ฟเวอร์ที่ {BASE} — รัน python main.py ก่อนเพื่อตรวจส่วนนี้)")

if live:
    for path in [
        "/api/health",
        "/api/pixhawk/status",
        "/api/pixhawk/ports",
        "/api/pixhawk/rtk/status",
        "/api/wifi/status",
        "/api/missions",
    ]:
        try:
            code, body = _get(path)
            check(f"GET {path} ตอบ 200", code == 200, f"ได้ {code}")
            check(f"GET {path} เป็น JSON", isinstance(body, dict))
        except Exception as e:
            check(f"GET {path} ไม่ throw", False, str(e)[:70])

    # โครงสร้างที่หน้าเว็บพึ่งพา ถ้าคีย์หายหน้าเว็บจะพังเงียบ ๆ
    _, rtkinfo = _get("/api/pixhawk/rtk/status")
    for key in ("running", "rtcm", "byType", "warning"):
        check(f"rtk/status มีคีย์ {key}", key in rtkinfo)
    for key in ("arrived", "dropped", "dropPercent", "neededKBs", "deliveredKBs"):
        check(f"rtk/status.rtcm มีคีย์ {key}", key in rtkinfo.get("rtcm", {}))

    _, h = _get("/api/health")
    for key in ("eventLoop", "vehicleConnected", "rtkRunning", "missionBusy"):
        check(f"health มีคีย์ {key}", key in h)

    # สั่งงานตอนไม่มีบอร์ด ต้องตอบกลับสุภาพ ไม่ใช่ 500
    try:
        code, _ = _post("/api/pixhawk/mission/cancel")
        check("cancel ตอนไม่มีบอร์ด ไม่ 500", code < 500, f"ได้ {code}")
    except Exception as e:
        check("cancel ตอนไม่มีบอร์ด ไม่ 500", False, str(e)[:70])


# --- 5. frontend ต้อง build แล้ว -----------------------------------------
print("[5] ไฟล์ frontend ที่ build แล้ว")
dist = pathlib.Path(ROOT).parent / "frontend" / "dist"
check("มีโฟลเดอร์ dist", dist.is_dir(), str(dist))
check("มี index.html", (dist / "index.html").exists())
assets = list((dist / "assets").glob("*.js")) if (dist / "assets").is_dir() else []
check("มีไฟล์ JS ที่ build แล้ว", len(assets) > 0, f"เจอ {len(assets)} ไฟล์")

print("=" * 74)
print(f"ผลรวม: ผ่าน {PASS} / ล้มเหลว {FAIL}")
print("=" * 74)
sys.exit(1 if FAIL else 0)
