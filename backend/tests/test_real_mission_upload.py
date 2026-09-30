"""พิกัดจากแปลงจริงของผู้ใช้ ต้องไปถึงบอร์ดโดยไม่เพี้ยน

รันด้วย:  python tests/test_real_mission_upload.py     (ไม่ต้องรัน backend ก่อน)

ต่างจาก test_upload_cases.py อย่างไร
------------------------------------
ชุดนั้นใช้พิกัดที่แต่งขึ้น (18.811 + i*2e-5) ซึ่งเรียงเป็นเส้นตรงสวย ๆ
ชุดนี้ใช้ไฟล์ภารกิจจริงที่ผู้ใช้บันทึกไว้จากหน้างาน (backend/missions/*.json)
ซึ่งมีทั้งแปลงใหญ่ 1,945 จุด แปลงที่มีสิ่งกีดขวาง 33 ก้อน และเส้นเดินซ้อนกัน

ตรวจอะไรบ้าง
-----------
  1. บอร์ดได้รับครบทุก seq ไม่ขาด ไม่ซ้ำ ไม่สลับลำดับ
  2. พิกัดที่ออกไปเป็น degE7 ตรงกับที่แผนที่แสดง คลาดไม่เกินความละเอียดของรูปแบบ
  3. รูปร่างเส้นทางไม่เพี้ยน — ระยะและทิศของทุกขาต้องเท่าเดิม
     (ข้อ 2 ผ่านได้แม้พิกัดถูกเลื่อนยกแปลง ข้อนี้จับการบิดรูป)
  4. lat/lng ไม่สลับกัน ซึ่งเป็นบั๊กที่เงียบที่สุดของงานแผนที่
  5. frame / command / current / autocontinue ตรงแบบ Mission Planner
  6. ดาวน์โหลดกลับมาแล้วได้พิกัดเดิม (ผ่าน MAVLink จริงกับรถจำลอง)
"""
import asyncio
import io
import json
import math
import os
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

from pymavlink import mavutil  # noqa: E402

from app import mavlink_link, mission, state  # noqa: E402
from app.models import MissionItem  # noqa: E402

PASS = FAIL = 0
MISSIONS = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "missions")
FIXTURES = os.path.join(
    os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
    "frontend", "tests", "fixtures", "missions",
)
# 1e-7 องศา = 1.11 ซม. ที่เส้นศูนย์สูตร  เป็นเพดานของรูปแบบ ไม่ใช่ความผิดของโปรแกรม
DEG_E7_M = 0.0111
M_PER_DEG_LAT = 111320.0


def check(name, cond, detail=""):
    global PASS, FAIL
    if cond:
        PASS += 1
    else:
        FAIL += 1
        print(f"  x ล้มเหลว: {name} {detail}")


def head(t):
    print("")
    print("-" * 74)
    print(t)
    print("-" * 74)


# ---------------------------------------------------------------------------
# บอร์ดจำลองแบบจดบันทึก (ใช้ตรวจแพ็กเก็ตที่ออกจาก _send_mission_item)
# ---------------------------------------------------------------------------
class Recorder:
    target_system = 1
    target_component = 1

    def __init__(self):
        self.items = []
        self.errors = []
        self.counts = []
        self.cleared = 0
        self.mav = self._Mav(self)

    class _Mav:
        def __init__(self, o):
            self.o = o

        def mission_item_int_send(self, sysid, compid, seq, frame, cmd, cur, cont,
                                  p1, p2, p3, p4, lat, lng, alt):
            for v, n in ((lat, "lat"), (lng, "lng")):
                if not isinstance(v, int) or not (-2147483648 <= v <= 2147483647):
                    self.o.errors.append(f"seq {seq}: {n} ออกนอกช่วง int32 ({v!r})")
            self.o.items.append(dict(seq=seq, frame=frame, cmd=cmd, cur=cur, cont=cont,
                                     p1=p1, p2=p2, p3=p3, p4=p4, lat=lat, lng=lng, alt=alt))

        def __getattr__(self, name):
            if name.endswith("_send"):
                return lambda *a, **k: None
            raise AttributeError(name)

    def waypoint_clear_all_send(self):
        self.cleared += 1

    def waypoint_count_send(self, n):
        self.counts.append(n)

    def mode_mapping(self):
        return {"AUTO": 10, "MANUAL": 0}


def reset(rec):
    state.vehicle = rec
    state.cancel_mission_flag = False
    state.mission_op = "upload"
    state.mission_task = None
    state.upload_items = []
    state.mission_events["ack"] = None
    state.mission_events["requests"].clear()
    state.mission_events["items"].clear()
    state.mission_events["count"] = None


def build_items(points, home=None, alt=1.0, rtl=False):
    """สร้างรายการแบบเดียวกับ frontend (buildMissionItems ใน missionFormat.js)"""
    h = home or (points[0] if points else (0.0, 0.0))
    items = [MissionItem(seq=0, frame=0, command=16, current=1, lat=h[0], lng=h[1], alt=0.0)]
    for i, (la, ln) in enumerate(points):
        items.append(MissionItem(seq=i + 1, frame=3, command=16, lat=la, lng=ln, alt=alt))
    if rtl:
        items.append(MissionItem(seq=len(items), frame=3, command=20, lat=0.0, lng=0.0, alt=0.0))
    return items


def load_fields():
    """แปลงจริงของผู้ใช้ก่อน ถ้าไม่มีค่อยใช้ชุดที่เก็บไว้ในโปรเจกต์"""
    out = []
    for d in (MISSIONS, FIXTURES):
        if not os.path.isdir(d):
            continue
        for fn in sorted(os.listdir(d)):
            if not fn.endswith(".json"):
                continue
            try:
                with open(os.path.join(d, fn), encoding="utf-8") as f:
                    data = json.load(f)
            except Exception as e:
                print(f"  (ข้าม {fn}: อ่านไม่ได้ {e})")
                continue
            wps = [tuple(p) for p in (data.get("generatedWaypoints") or []) if len(p) == 2]
            if len(wps) >= 4:
                out.append((fn[:-5], wps))
        if out:
            break
    return out


def local_xy(points):
    """แปลงเป็นเมตรรอบจุดแรก เพื่อวัดรูปร่างโดยไม่ติดหน่วยองศา"""
    lat0, lng0 = points[0]
    k = math.cos(math.radians(lat0))
    return [((ln - lng0) * M_PER_DEG_LAT * k, (la - lat0) * M_PER_DEG_LAT) for la, ln in points]


def send_all(rec, items):
    """จำลองบอร์ดขอรายการครบทุก seq แล้วเก็บแพ็กเก็ตที่ตอบกลับ"""
    state.upload_items = items
    for seq in range(len(items)):
        state.mission_events["requests"][seq] = time.time()
        mavlink_link._send_mission_item(seq)


def start_reader(conn, stop):
    """ตัวอ่าน MAVLink แบบย่อ — เทสต์นี้ไม่ได้เปิดทั้ง backend จึงต้องปั๊มข้อความเอง"""

    def loop():
        while not stop.is_set():
            msg = conn.recv_match(blocking=True, timeout=0.2)
            if msg is None:
                continue
            t = msg.get_type()
            if t == "MISSION_COUNT":
                state.mission_events["count"] = msg.count
            elif t in ("MISSION_ITEM_INT", "MISSION_ITEM"):
                state.mission_events["items"][msg.seq] = msg
            elif t == "MISSION_ACK":
                state.mission_events["ack"] = msg.type

    th = threading.Thread(target=loop, daemon=True)
    th.start()
    return th


async def main():
    fields = load_fields()
    print("=" * 74)
    print("  พิกัดจากแปลงจริง -> แพ็กเก็ต MAVLink ที่ออกไปถึงบอร์ด")
    print("=" * 74)
    print(f"แปลงที่นำมาทดสอบ {len(fields)} แปลง "
          f"(รวม {sum(len(w) for _, w in fields):,} จุด)")
    check("มีแปลงจริงให้ทดสอบ", len(fields) > 0, "ไม่พบไฟล์ภารกิจเลย")
    if not fields:
        print(f"ผลรวม: ผ่าน {PASS} / ล้มเหลว {FAIL}")
        return 1

    head("1. ครบทุกจุด ลำดับถูก และค่าที่ส่งอยู่ในช่วงที่รูปแบบรองรับ")
    per_field = []
    for name, wps in fields:
        rec = Recorder()
        reset(rec)
        items = build_items(wps, home=(wps[0][0] + 1e-4, wps[0][1] + 1e-4), rtl=True)
        send_all(rec, items)
        got = rec.items
        per_field.append((name, wps, items, got))
        check(f"{name[:26]} — ส่งครบทุกรายการ", len(got) == len(items),
              f"{len(got)}/{len(items)}")
        check(f"{name[:26]} — seq เรียงถูกไม่ขาดไม่ซ้ำ",
              [g["seq"] for g in got] == list(range(len(items))))
        check(f"{name[:26]} — ไม่มีค่าหลุดช่วง int32", not rec.errors,
              "; ".join(rec.errors[:2]))

    head("2. พิกัดที่บอร์ดได้รับ ตรงกับที่แผนที่แสดง")
    worst_all = 0.0
    for name, wps, items, got in per_field:
        worst = 0.0
        for g, it in zip(got, items):
            if g["cmd"] == 20:      # RTL ไม่มีพิกัด
                continue
            dlat = g["lat"] / 1e7 - it.lat
            dlng = g["lng"] / 1e7 - it.lng
            k = math.cos(math.radians(it.lat))
            d = math.hypot(dlat * M_PER_DEG_LAT, dlng * M_PER_DEG_LAT * k)
            worst = max(worst, d)
        worst_all = max(worst_all, worst)
        check(f"{name[:26]} — คลาดไม่เกินความละเอียดของรูปแบบ", worst <= DEG_E7_M,
              f"{worst * 100:.3f} ซม.")
    print(f"  คลาดสูงสุดทุกแปลงรวมกัน {worst_all * 100:.3f} ซม. "
          f"(เพดานของ degE7 = {DEG_E7_M * 100:.2f} ซม.)")

    head("3. รูปร่างเส้นทางไม่ถูกบิด — ระยะและทิศทุกขาเท่าเดิม")
    for name, wps, items, got in per_field:
        src = local_xy(wps)
        board = local_xy([(g["lat"] / 1e7, g["lng"] / 1e7) for g in got[1:len(wps) + 1]])
        worst_leg = 0.0
        worst_bear = 0.0
        for i in range(1, len(src)):
            a = math.hypot(src[i][0] - src[i - 1][0], src[i][1] - src[i - 1][1])
            b = math.hypot(board[i][0] - board[i - 1][0], board[i][1] - board[i - 1][1])
            worst_leg = max(worst_leg, abs(a - b))
            if a > 0.5:     # ขาสั้นมากมุมไวต่อการปัด จึงวัดทิศเฉพาะขาที่ยาวพอ
                ba = math.atan2(src[i][0] - src[i - 1][0], src[i][1] - src[i - 1][1])
                bb = math.atan2(board[i][0] - board[i - 1][0], board[i][1] - board[i - 1][1])
                d = abs(math.degrees(ba - bb))
                worst_bear = max(worst_bear, min(d, 360 - d))
        check(f"{name[:26]} — ความยาวทุกขาเท่าเดิม", worst_leg <= 2 * DEG_E7_M,
              f"ต่างสูงสุด {worst_leg * 100:.3f} ซม.")
        check(f"{name[:26]} — ทิศทุกขาเท่าเดิม", worst_bear <= 2.0,
              f"ต่างสูงสุด {worst_bear:.3f} องศา")

    head("4. lat/lng ไม่สลับกัน และอยู่ในพื้นที่จริง")
    for name, wps, items, got in per_field:
        lats = [g["lat"] / 1e7 for g in got if g["cmd"] == 16]
        lngs = [g["lng"] / 1e7 for g in got if g["cmd"] == 16]
        src_lat = [p[0] for p in wps]
        src_lng = [p[1] for p in wps]
        check(f"{name[:26]} — ละติจูดอยู่ในกรอบแปลงเดิม",
              min(lats) >= min(src_lat) - 1e-3 and max(lats) <= max(src_lat) + 1e-3)
        check(f"{name[:26]} — ลองจิจูดอยู่ในกรอบแปลงเดิม",
              min(lngs) >= min(src_lng) - 1e-3 and max(lngs) <= max(src_lng) + 1e-3)

    head("5. ฟิลด์อื่นตรงแบบ Mission Planner")
    for name, wps, items, got in per_field:
        home = got[0]
        check(f"{name[:26]} — HOME: frame 0 · cmd 16 · current 1",
              home["frame"] == 0 and home["cmd"] == 16 and home["cur"] == 1,
              f"frame={home['frame']} cmd={home['cmd']} cur={home['cur']}")
        body = got[1:len(wps) + 1]
        check(f"{name[:26]} — waypoint: frame 3 · cmd 16 · autocontinue 1",
              all(g["frame"] == 3 and g["cmd"] == 16 and g["cont"] == 1 for g in body))
        check(f"{name[:26]} — p1..p4 เป็นศูนย์ทั้งหมด",
              all(g["p1"] == g["p2"] == g["p3"] == g["p4"] == 0.0 for g in got))
        check(f"{name[:26]} — ความสูงตรงตามที่ตั้ง (1.0 ม.)",
              all(abs(g["alt"] - 1.0) < 1e-9 for g in body))
        check(f"{name[:26]} — รายการสุดท้ายเป็น RTL", got[-1]["cmd"] == 20)

    head("6. กดยกเลิกแล้วต้องไม่มีจุดหลุดออกไปอีก")
    name, wps = fields[0]
    rec = Recorder()
    reset(rec)
    items = build_items(wps[:50])
    state.upload_items = items
    for seq in range(10):
        mavlink_link._send_mission_item(seq)
    sent_before = len(rec.items)
    state.cancel_mission_flag = True
    for seq in range(10, 20):
        mavlink_link._send_mission_item(seq)
    check("กดยกเลิกแล้วไม่มีจุดหลุดออกไปอีก", len(rec.items) == sent_before,
          f"{len(rec.items) - sent_before} จุดหลุดออกไป")

    head("7. ดาวน์โหลดกลับ ต้องได้พิกัดเดิมผ่าน MAVLink จริง")
    try:
        from tests.fake_rover import FakeRover
    except Exception as e:      # pragma: no cover
        print(f"  (ข้าม: โหลดรถจำลองไม่ได้ {e})")
        FakeRover = None

    if FakeRover is not None:
        name, wps = max(fields, key=lambda f: len(f[1]))
        sample = wps[:80]
        # เก็บพิกัดที่ผ่านการปัดเป็น degE7 แล้ว เพราะบอร์ดจริงเก็บเป็น int32
        # ถ้าเทียบกับทศนิยมเต็มจะได้ความคลาดของ "รูปแบบข้อมูล" ปนมาด้วย
        # ซึ่งไม่ใช่สิ่งที่เทสต์นี้ต้องการวัด (ตัวนั้นวัดไปแล้วในข้อ 2)
        stored = [dict(seq=i, frame=3 if i else 0, command=16, current=1 if i == 0 else 0,
                       autocontinue=1, p1=0.0, p2=0.0, p3=0.0, p4=0.0,
                       lat=round(la * 1e7) / 1e7, lng=round(ln * 1e7) / 1e7, alt=1.0)
                  for i, (la, ln) in enumerate(sample)]
        rover = FakeRover(endpoint="udpout:127.0.0.1:14599", stored_mission=stored)
        rover.start()
        conn = None
        stop = threading.Event()
        try:
            await asyncio.sleep(0.6)
            conn = mavutil.mavlink_connection("udpin:127.0.0.1:14599")
            state.vehicle = conn
            state.mission_op = None
            state.cancel_mission_flag = False
            state.last_upload_done_at = 0.0
            check("รถจำลองตอบ heartbeat", conn.wait_heartbeat(timeout=8) is not None)

            reader = start_reader(conn, stop)
            await mission.download_mission()
            stop.set()
            reader.join(timeout=3)

            got = state.downloaded_items
            check("ดาวน์โหลดได้ครบทุกจุด", len(got) == len(stored),
                  f"{len(got)}/{len(stored)}")
            if len(got) == len(stored):
                worst = 0.0
                for it, src in zip(got, stored):
                    k = math.cos(math.radians(src["lat"]))
                    d = math.hypot((it.lat - src["lat"]) * M_PER_DEG_LAT,
                                   (it.lng - src["lng"]) * M_PER_DEG_LAT * k)
                    worst = max(worst, d)
                # ต้องตรงเป๊ะ ไม่ใช่แค่ใกล้ — ทั้งสองฝั่งเป็น degE7 ตัวเดียวกัน
                check("พิกัดที่ดาวน์โหลดกลับตรงกับของเดิมทุกหลัก", worst < 1e-6,
                      f"{worst * 100:.4f} ซม.")
        finally:
            stop.set()
            rover.running = False
            if conn is not None:
                try:
                    conn.close()
                except Exception:
                    pass
            state.vehicle = None

    print("")
    print("=" * 74)
    print(f"ผลรวม: ผ่าน {PASS} / ล้มเหลว {FAIL}")
    print("=" * 74)
    return 1 if FAIL else 0


sys.exit(asyncio.run(main()))
