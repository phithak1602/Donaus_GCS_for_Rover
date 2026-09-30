"""บันทึกแปลงงานแล้วโหลดกลับ ต้องได้ของครบทุกคีย์

รันด้วย:  python tests/test_mission_store.py

ทำไมต้องมี
---------
หน้าเว็บส่งคีย์อะไรมา ไฟล์ที่เขียนต้องมีคีย์นั้นครบ  ถ้าโครงสร้างรับข้อมูล
(pydantic) ไม่รู้จักคีย์ไหน มันจะตัดทิ้งเงียบ ๆ ไม่มี error ไม่มี log
ผู้ใช้จะรู้ตัวก็ต่อเมื่อโหลดแปลงกลับมาแล้วของหาย

เคยเกิดจริงกับสองคีย์
    lineBreaks  รอยต่อของเส้นตรงที่วาดต่อกันมา — หายแล้วลบเฉพาะท่อนไม่ได้อีก
    station     จุดจอด — หายทั้งจุด ต้องไปตั้งใหม่ทุกครั้งที่โหลดแปลง
ที่เจอยากเพราะการบันทึกเป็นไฟล์ในเครื่อง (ดาวน์โหลด .json) ไม่เคยหาย
มันเขียน payload ตรง ๆ ไม่ผ่านโครงสร้างรับข้อมูลของ backend
"""
import io
import json
import os
import shutil
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

from app.models import MissionFileRequest  # noqa: E402
from app.routers import missions_store  # noqa: E402

PASS = FAIL = 0


def check(name, cond, detail=""):
    global PASS, FAIL
    if cond:
        PASS += 1
        print(f"  ผ่าน   {name}")
    else:
        FAIL += 1
        print(f"  ล้มเหลว {name} {detail}")


print("=" * 74)
print("  บันทึกแปลงงาน -> โหลดกลับ ต้องครบทุกคีย์")
print("=" * 74)

FULL = {
    "name": "แปลงทดสอบ",
    "savedPolygon": [[18.80, 98.90], [18.81, 98.90], [18.81, 98.91]],
    "savedLine": [[18.800, 98.900], [18.801, 98.901], [18.802, 98.902], [18.803, 98.903]],
    "lineBreaks": [2],
    "obstacles": [[[18.8025, 98.9025], [18.8026, 98.9025], [18.8026, 98.9026]]],
    "generatedWaypoints": [[18.800, 98.900], [18.8005, 98.9005]],
    "station": [18.7999, 98.8999],
}

req = MissionFileRequest(**FULL)
payload = missions_store._payload(req)

for key in ("savedPolygon", "savedLine", "lineBreaks", "obstacles", "generatedWaypoints", "station"):
    check(f"มีคีย์ {key}", key in payload, f"คีย์ที่ได้: {sorted(payload)}")

check("รอยต่อเส้นตรงตรงกับที่ส่งมา", payload.get("lineBreaks") == FULL["lineBreaks"],
      str(payload.get("lineBreaks")))
check("จุดจอดตรงกับที่ส่งมา", payload.get("station") == FULL["station"],
      str(payload.get("station")))
check("เส้นทางที่คำนวณไว้ตรงทุกจุด",
      payload.get("generatedWaypoints") == FULL["generatedWaypoints"])

# ---- เขียนลงไฟล์จริงแล้วอ่านกลับ ----
tmp = tempfile.mkdtemp(prefix="missions_test_")
try:
    path = os.path.join(tmp, "แปลงทดสอบ.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    with open(path, encoding="utf-8") as f:
        back = json.load(f)
    check("อ่านไฟล์กลับได้ครบทุกคีย์", sorted(back) == sorted(payload))
    check("ค่าหลังอ่านกลับเท่าเดิมทุกตัว", back == payload)
finally:
    shutil.rmtree(tmp, ignore_errors=True)

# ---- ไฟล์เก่าที่ยังไม่มีสองคีย์นี้ ต้องโหลดได้ ----
old = MissionFileRequest(name="เก่า", savedPolygon=[], savedLine=[], obstacles=[],
                         generatedWaypoints=[])
old_payload = missions_store._payload(old)
check("ไฟล์เก่าไม่มีรอยต่อเส้น -> ได้ค่าว่าง", old_payload["lineBreaks"] == [])
check("ไฟล์เก่าไม่มีจุดจอด -> ได้ None", old_payload["station"] is None)

# ---- คีย์แปลกปลอมต้องไม่ทำให้ล่ม ----
weird = MissionFileRequest(name="แปลก", savedPolygon=[], savedLine=[], obstacles=[],
                           generatedWaypoints=[], lineBreaks=[1, 2, 3], station=[1.0, 2.0])
check("คีย์ครบแม้ข้อมูลผิดปกติ", set(missions_store._payload(weird)) == set(payload))

print("")
print("=" * 74)
print(f"ผลรวม: ผ่าน {PASS} / ล้มเหลว {FAIL}")
print("=" * 74)
sys.exit(1 if FAIL else 0)
