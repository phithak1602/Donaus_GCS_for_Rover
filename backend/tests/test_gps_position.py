"""ทดสอบว่าตำแหน่งรถถูกดึงมาจากแหล่งที่ถูกต้อง

รันด้วย:  python tests/test_gps_position.py

ปัญหาที่แก้
-----------
เวอร์ชันเดิมอ่านตำแหน่งจาก GPS_RAW_INT ซึ่งเป็นค่าดิบของ "เครื่องรับ GPS ตัวที่ 1"
เท่านั้น ในชุดนี้ GPS1 คือ M10 (ไม่ใช่ RTK) ส่วน GPS2 คือตัว RTK
แผนที่จึงแสดงตำแหน่งจากตัวที่ไม่ใช่ RTK ทั้งที่ต่อ RTK แล้ว

ที่ถูกคือใช้ GLOBAL_POSITION_INT (ผลลัพธ์จาก EKF ที่รวม GPS ทุกตัว + IMU)
แล้วใช้ GPS_RAW_INT เป็นตัวสำรองเท่านั้น — เหมือนที่ Mission Planner ทำ
"""
import io
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

from app import mavlink_link, state  # noqa: E402
from app.state import telemetry_data, usage_stats  # noqa: E402

PASS = FAIL = 0


def check(name, cond, detail=""):
    global PASS, FAIL
    if cond:
        PASS += 1
    else:
        FAIL += 1
        print(f"  x FAIL: {name} {detail}")


class Msg:
    def __init__(self, **kw):
        self.__dict__.update(kw)


def gps_raw(lat, lon, fix=3, sats=12, eph=150, h_acc=25):
    """h_acc หน่วยมิลลิเมตร (25 มม. = 2.5 ซม. แบบ RTK Fix)"""
    return Msg(lat=round(lat * 1e7), lon=round(lon * 1e7), fix_type=fix,
               satellites_visible=sats, eph=eph, h_acc=h_acc)


def global_pos(lat, lon, rel_alt_mm=1500, alt_mm=320000, hdg=9000):
    return Msg(lat=round(lat * 1e7), lon=round(lon * 1e7),
               relative_alt=rel_alt_mm, alt=alt_mm, hdg=hdg)


def reset():
    mavlink_link._last_global_pos = 0.0
    mavlink_link._ekf_seen = False
    telemetry_data.update(lat=0, lng=0, posSource=None, armed=False, mode="HOLD",
                          speed=0.0, heading=0, gpsHdop=None, alt=0.0, altAmsl=0.0,
                          gpsAccuracy=None, gps2Accuracy=None, posAge=None)
    usage_stats.update(distance_m=0.0, time_s=0.0, last_lat=None, last_lng=None, last_time=None)


# พิกัดสมมติ: EKF/RTK กับ GPS1 ห่างกัน ~5 เมตร (แบบที่เจอจริงเมื่อ GPS1 ไม่ใช่ RTK)
RTK_LAT, RTK_LNG = 18.8112297, 98.9551238
GPS1_LAT, GPS1_LNG = 18.8112750, 98.9551238   # ห่างไปทางเหนือ ~5 เมตร

print("=" * 74)
print("  ทดสอบแหล่งที่มาของตำแหน่งรถ")
print("=" * 74)

# --- 1. มี GLOBAL_POSITION_INT ต้องใช้ตัวนั้น -----------------------------
print("\n[1] เมื่อมี GLOBAL_POSITION_INT ต้องใช้ค่าจาก EKF")
reset()
mavlink_link._handle_global_position(global_pos(RTK_LAT, RTK_LNG))
check("ใช้ตำแหน่งจาก EKF", abs(telemetry_data["lat"] - RTK_LAT) < 1e-9, str(telemetry_data["lat"]))
check("ระบุแหล่งที่มาเป็น ekf", telemetry_data["posSource"] == "ekf")
check("อ่านความสูงจากจุดปล่อย", abs(telemetry_data["alt"] - 1.5) < 1e-6, str(telemetry_data["alt"]))
check("อ่านความสูงเหนือน้ำทะเล", abs(telemetry_data["altAmsl"] - 320.0) < 1e-6, str(telemetry_data["altAmsl"]))
check("อ่านทิศทางจาก hdg (0.01 องศา)", abs(telemetry_data["heading"] - 90.0) < 1e-6, str(telemetry_data["heading"]))

# --- 2. GPS_RAW_INT ต้องไม่เขียนทับ ---------------------------------------
print("[2] GPS_RAW_INT (ตัวที่ไม่ใช่ RTK) ต้องไม่เขียนทับตำแหน่ง")
mavlink_link._handle_gps_raw(gps_raw(GPS1_LAT, GPS1_LNG, fix=3, sats=9))
check("ตำแหน่งยังเป็นของ EKF", abs(telemetry_data["lat"] - RTK_LAT) < 1e-9,
      f"กลายเป็น {telemetry_data['lat']} (ควรเป็น {RTK_LAT})")
check("แหล่งที่มายังเป็น ekf", telemetry_data["posSource"] == "ekf")
check("แต่ยังอ่านสถานะ fix ของ GPS1", telemetry_data["gpsStatus"] == "3D Fix")
check("ยังอ่านจำนวนดาวเทียม GPS1", telemetry_data["sats"] == 9)
check("อ่าน HDOP ได้", abs(telemetry_data["gpsHdop"] - 1.5) < 1e-6, str(telemetry_data["gpsHdop"]))
check("อ่านความแม่นยำแนวราบ (h_acc)", abs(telemetry_data["gpsAccuracy"] - 0.025) < 1e-6,
      str(telemetry_data["gpsAccuracy"]))

# --- 3. ไม่มี GLOBAL_POSITION_INT -> ใช้ GPS_RAW_INT สำรอง ----------------
print("[3] ไม่มี GLOBAL_POSITION_INT ต้องถอยไปใช้ GPS_RAW_INT")
reset()
mavlink_link._handle_gps_raw(gps_raw(GPS1_LAT, GPS1_LNG))
check("ใช้ตำแหน่งสำรองจาก GPS1", abs(telemetry_data["lat"] - GPS1_LAT) < 1e-9, str(telemetry_data["lat"]))
check("ระบุแหล่งที่มาเป็น gps1", telemetry_data["posSource"] == "gps1")

# --- 4. EKF เงียบไป ห้ามสลับกลับไปใช้ GPS1 --------------------------------
print("[4] EKF เงียบไปชั่วคราว ห้ามสลับกลับไปใช้ GPS1 (กันหมุดกระโดด)")
reset()
mavlink_link._handle_global_position(global_pos(RTK_LAT, RTK_LNG))
mavlink_link._last_global_pos = time.time() - 30.0    # จำลองว่าเงียบไป 30 วินาที
mavlink_link._handle_gps_raw(gps_raw(GPS1_LAT, GPS1_LNG))
check("ตำแหน่งไม่กระโดดไป GPS1", abs(telemetry_data["lat"] - RTK_LAT) < 1e-9,
      f"กระโดดไป {telemetry_data['lat']} (ห่าง 5 เมตร)")
check("แหล่งที่มายังเป็น ekf", telemetry_data["posSource"] == "ekf")
check("แต่รายงานว่าข้อมูลเก่า", mavlink_link.position_age() > 25,
      str(mavlink_link.position_age()))

# วิทยุติดขัดสลับไปมา 20 รอบ ตำแหน่งต้องนิ่งสนิท
positions = set()
for _ in range(20):
    mavlink_link._handle_gps_raw(gps_raw(GPS1_LAT, GPS1_LNG))
    positions.add(round(telemetry_data["lat"], 9))
check("ยิง GPS1 ซ้ำ 20 ครั้ง ตำแหน่งไม่ขยับเลย", len(positions) == 1, str(positions))

# --- 5. ค่าพิกัดไม่ถูกต้องต้องถูกทิ้ง -------------------------------------
print("[5] ค่าพิกัดที่ใช้ไม่ได้ต้องถูกทิ้ง")
reset()
mavlink_link._handle_global_position(global_pos(RTK_LAT, RTK_LNG))
before = telemetry_data["lat"]

mavlink_link._handle_global_position(Msg(lat=0, lon=0, relative_alt=0, alt=0, hdg=0))
check("พิกัด 0,0 ถูกทิ้ง", telemetry_data["lat"] == before, str(telemetry_data["lat"]))

INT32_MAX = 2147483647
mavlink_link._handle_global_position(Msg(lat=INT32_MAX, lon=INT32_MAX, relative_alt=0, alt=0, hdg=0))
check("พิกัด INT32_MAX ถูกทิ้ง", telemetry_data["lat"] == before, str(telemetry_data["lat"]))

mavlink_link._handle_gps_raw(Msg(lat=0, lon=0, fix_type=0, satellites_visible=0, eph=65535, h_acc=0))
check("GPS_RAW พิกัด 0,0 ถูกทิ้ง", telemetry_data["lat"] == before)
check("fix_type 0 แสดงเป็น No Fix", telemetry_data["gpsStatus"] == "No Fix")

reset()
mavlink_link._handle_gps_raw(Msg(lat=0, lon=0, fix_type=1, satellites_visible=3, eph=65535, h_acc=0))
check("eph = 65535 ไม่ถูกนำมาใช้", telemetry_data["gpsHdop"] is None, str(telemetry_data["gpsHdop"]))
check("h_acc = 0 ไม่ถูกนำมาใช้", telemetry_data["gpsAccuracy"] is None, str(telemetry_data["gpsAccuracy"]))

# --- 6. hdg ไม่ถูกต้องต้องไม่ทับ heading ----------------------------------
print("[6] hdg = 65535 (ไม่มีข้อมูล) ต้องไม่ทับทิศทางเดิม")
reset()
telemetry_data["heading"] = 123
mavlink_link._handle_global_position(global_pos(RTK_LAT, RTK_LNG, hdg=65535))
check("ทิศทางเดิมยังอยู่", telemetry_data["heading"] == 123, str(telemetry_data["heading"]))

# --- 7. สถานะ RTK ของ GPS แต่ละตัว ---------------------------------------
print("[7] อ่านสถานะ RTK ได้ถูกต้อง")
reset()
for fix, name in [(0, "No Fix"), (2, "2D Fix"), (3, "3D Fix"), (4, "DGPS"), (5, "RTK Float"), (6, "RTK Fix")]:
    mavlink_link._handle_gps_raw(gps_raw(GPS1_LAT, GPS1_LNG, fix=fix))
    check(f"fix_type {fix} -> {name}", telemetry_data["gpsStatus"] == name, telemetry_data["gpsStatus"])

# --- 8. สะสมระยะทางต้องใช้ตำแหน่งเดียวกัน --------------------------------
print("[8] การสะสมระยะทางต้องใช้ตำแหน่งจากแหล่งเดียวกัน")
reset()
telemetry_data.update(armed=True, mode="AUTO", speed=1.0)
mavlink_link._handle_global_position(global_pos(18.8112297, 98.9551238))
usage_stats["last_time"] = time.time() - 1.0
mavlink_link._handle_global_position(global_pos(18.8112297 + 9e-5, 98.9551238))  # ~10 เมตร
dist = usage_stats["distance_m"]
check("สะสมระยะทางจากตำแหน่ง EKF", 8 < dist < 12, f"{dist:.2f} ม.")

# GPS1 ที่ห่างออกไปต้องไม่ทำให้ระยะทางกระโดด
mavlink_link._handle_gps_raw(gps_raw(18.8200000, 98.9551238))
check("GPS1 ไม่ทำให้ระยะทางกระโดด", abs(usage_stats["distance_m"] - dist) < 1e-9,
      f"{usage_stats['distance_m']:.2f} ม.")

# --- 9. ต่อบอร์ดใหม่ต้องรีเซ็ตสถานะ ---------------------------------------
print("[9] ตัดการเชื่อมต่อแล้วต้องรีเซ็ตสถานะตำแหน่ง")
reset()
mavlink_link._handle_global_position(global_pos(RTK_LAT, RTK_LNG))
state.vehicle = None
mavlink_link.disconnect()
check("ล้าง posSource", telemetry_data["posSource"] is None)
check("ล้าง gpsHdop", telemetry_data["gpsHdop"] is None)
check("ล้าง gpsAccuracy", telemetry_data["gpsAccuracy"] is None)
check("ปลดล็อก _ekf_seen", mavlink_link._ekf_seen is False)
check("รีเซ็ตตัวจับเวลา EKF", mavlink_link._last_global_pos == 0.0)
# หลังต่อใหม่ GPS_RAW_INT ต้องใช้ได้ทันที ไม่ถูกกันไว้
mavlink_link._handle_gps_raw(gps_raw(GPS1_LAT, GPS1_LNG))
check("GPS_RAW ใช้ได้ทันทีหลังต่อใหม่", telemetry_data["posSource"] == "gps1")

print("\n" + "=" * 74)
print(f"ผลรวม: ผ่าน {PASS} / ล้มเหลว {FAIL}")
print("=" * 74)
sys.exit(1 if FAIL else 0)
