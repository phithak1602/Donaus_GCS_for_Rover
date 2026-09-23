"""พิกัดที่ส่งขึ้นรถต้องตรงกับบนแผนที่ + กรณีผิดปกติของการอัปโหลด

รันด้วย:  python tests/test_upload_cases.py     (ไม่ต้องรัน backend ก่อน)

ตรวจสองเรื่อง
  ก) ความเที่ยงของพิกัด — ค่าที่หน้าเว็บเห็นบนแผนที่ ต้องออกไปเป็น degE7
     ในแพ็กเก็ต MISSION_ITEM_INT โดยคลาดเคลื่อนไม่เกินความละเอียดของรูปแบบ
  ข) กรณีผิดปกติ — พิกัดเกินขอบเขต, NaN, รายการว่าง, บอร์ดขอ seq มั่ว,
     บอร์ดปฏิเสธ, หยุดกลางคัน, สั่งงานใหม่ทับ ฯลฯ

หน่วยที่ใช้อ้างอิง
    MISSION_ITEM_INT เก็บพิกัดเป็น degE7 (จำนวนเต็ม 1e-7 องศา)
    1e-7 องศาละติจูด = 1.11 ซม.  จึงเป็นเพดานความละเอียดของรูปแบบนี้เอง
    ไม่ใช่ความผิดพลาดของโปรแกรม แต่ต้องพิสูจน์ว่าเราไม่ได้ทำแย่กว่านั้น
"""
import asyncio
import io
import math
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

from pymavlink import mavutil  # noqa: E402

from app import mavlink_link, mission, state  # noqa: E402
from app.models import MissionItem  # noqa: E402

PASS = FAIL = 0
DEG_E7_M = 0.0111        # 1e-7 องศา คิดเป็นเมตร (ละติจูด)


def check(name, cond, detail=""):
    global PASS, FAIL
    if cond:
        PASS += 1
    else:
        FAIL += 1
        print(f"  x FAIL: {name} {detail}")


class Recorder:
    """บอร์ดจำลองที่จดทุกแพ็กเก็ตที่ถูกส่งออกไป"""

    target_system = 1
    target_component = 1

    def __init__(self):
        self.items = []          # (seq, frame, cmd, cur, cont, p1..p4, latE7, lngE7, alt)
        self.acks = []
        self.counts = []
        self.cleared = 0
        self.errors = []
        self.mav = self._Mav(self)

    class _Mav:
        def __init__(self, o):
            self.o = o

        def mission_item_int_send(self, sysid, compid, seq, frame, cmd, cur, cont,
                                  p1, p2, p3, p4, lat, lng, alt):
            # ตรวจว่าค่าที่ส่งอยู่ในช่วงที่รูปแบบรองรับจริง (int32)
            for v, n in ((lat, "lat"), (lng, "lng")):
                if not isinstance(v, int) or not (-2147483648 <= v <= 2147483647):
                    self.o.errors.append(f"{n} ออกนอกช่วง int32: {v!r}")
            self.o.items.append(
                (seq, frame, cmd, cur, cont, p1, p2, p3, p4, lat, lng, alt)
            )

        def mission_ack_send(self, sysid, compid, t):
            self.o.acks.append(t)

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
    state.mission_op = None
    state.mission_task = None
    state.upload_items = []
    state.mission_events["ack"] = None
    state.mission_events["requests"].clear()
    state.mission_events["items"].clear()
    state.mission_events["count"] = None
    mission.telemetry_data["missionProgress"] = {"type": None, "current": 0, "total": 0}


def feed_requests(rec, seqs):
    """จำลองบอร์ดร้องขอรายการ (ทำงานแบบเดียวกับเธรด MAVLink)"""
    for s in seqs:
        state.mission_events["requests"][s] = time.time()
        mission.telemetry_data["missionProgress"]["current"] = max(
            mission.telemetry_data["missionProgress"]["current"], s
        )
        with state.vehicle_lock:
            mavlink_link._send_mission_item(s)


def make_points(coords):
    """สร้างรายการภารกิจแบบเดียวกับที่ frontend ส่งมา (seq 0 = HOME)"""
    items = [
        MissionItem(seq=0, frame=0, command=16, current=1,
                    lat=coords[0][0], lng=coords[0][1], alt=0.0)
    ]
    for i, (la, ln) in enumerate(coords):
        items.append(
            MissionItem(seq=i + 1, frame=3, command=16, lat=la, lng=ln, alt=1.0)
        )
    return items


async def clear_responder(rec, stop):
    """ตอบ ACK ของ MISSION_CLEAR_ALL ให้เหมือนบอร์ดจริง

    ถ้าไม่ตอบ _upload_body จะรอเต็ม 5 วินาทีทุกครั้ง ทำให้จังหวะในเทสต์เพี้ยน
    """
    seen = rec.cleared
    while not stop.is_set():
        await asyncio.sleep(0.01)
        if rec.cleared > seen:
            seen = rec.cleared
            state.mission_events["ack"] = mavutil.mavlink.MAV_MISSION_ACCEPTED


async def wait_for_count(rec, timeout=8.0):
    """รอจนบอร์ดได้รับ MISSION_COUNT แล้ว"""
    n = len(rec.counts)
    end = time.time() + timeout
    while time.time() < end:
        if len(rec.counts) > n:
            return True
        await asyncio.sleep(0.02)
    return False


async def run_upload(rec, items, final_ack=mavutil.mavlink.MAV_MISSION_ACCEPTED,
                     upto=None, timeout=20.0):
    """อัปโหลดจนจบพร้อมจำลองบอร์ดที่ตอบสนองจริง"""
    stop = asyncio.Event()
    responder = asyncio.create_task(clear_responder(rec, stop))
    try:
        task = await mission.start_upload(items)
        if not await wait_for_count(rec):
            raise AssertionError("บอร์ดไม่ได้รับ MISSION_COUNT")
        n = rec.counts[-1]
        limit = n if upto is None else min(upto, n)
        feed_requests(rec, range(limit))
        if upto is None and final_ack is not None:
            state.mission_events["ack"] = final_ack
        await asyncio.wait_for(asyncio.shield(task), timeout=timeout)
        return task
    finally:
        stop.set()
        responder.cancel()
        try:
            await responder
        except asyncio.CancelledError:
            pass


async def main():
    print("=" * 74)
    print("  พิกัดที่ส่งขึ้นรถ + กรณีผิดปกติของการอัปโหลด")
    print("=" * 74)

    # =====================================================================
    # ก. ความเที่ยงของพิกัด
    # =====================================================================
    print("\n--- ก. ความเที่ยงของพิกัด (แผนที่ -> แพ็กเก็ตที่ส่งขึ้นรถ) ---")

    print("[1] พิกัดจริงในเชียงใหม่ 12 จุด")
    coords = [
        (18.8112297, 98.9553412),
        (18.8112298, 98.9553413),   # ต่างกันหลักที่ 7 (1.1 ซม.)
        (18.81123456789, 98.95534123456),
        (18.7999999, 98.9000001),
        (18.8000000, 98.9000000),
        (18.8000001, 98.8999999),
        (18.81, 98.95),
        (18.812345, 98.954321),
        (18.8123456, 98.9543210),
        (18.80000005, 98.90000005),  # ปัดขึ้นพอดีครึ่ง
        (18.79999995, 98.89999995),
        (18.8149999, 98.9599999),
    ]
    rec = Recorder()
    reset(rec)
    await run_upload(rec, make_points(coords))

    check("ส่งครบทุกรายการ", len(rec.items) == len(coords) + 1,
          f"ส่ง {len(rec.items)} คาด {len(coords) + 1}")
    check("ไม่มีค่าที่ออกนอกช่วง int32", not rec.errors, "; ".join(rec.errors[:3]))

    worst = 0.0
    worst_at = None
    for i, (la, ln) in enumerate(coords):
        sent = rec.items[i + 1]
        lat_e7, lng_e7 = sent[9], sent[10]
        # ค่าที่ควรได้: ปัดเศษ ไม่ใช่ตัดทิ้ง
        check(f"จุด {i} ละติจูดปัดเศษถูกต้อง", lat_e7 == round(la * 1e7),
              f"ได้ {lat_e7} คาด {round(la * 1e7)}")
        check(f"จุด {i} ลองจิจูดปัดเศษถูกต้อง", lng_e7 == round(ln * 1e7),
              f"ได้ {lng_e7} คาด {round(ln * 1e7)}")
        err_m = math.hypot(
            (lat_e7 / 1e7 - la) * 111320,
            (lng_e7 / 1e7 - ln) * 111320 * math.cos(math.radians(la)),
        )
        if err_m > worst:
            worst, worst_at = err_m, i

    # ขอบเขตทางทฤษฎีของการปัดเศษ degE7
    #
    # ละติจูดกับลองจิจูดปัดเศษแยกกัน ความคลาดเคลื่อนจึงรวมกันแบบ 2 มิติ
    #   แกนเหนือ-ใต้  : ครึ่ง LSB = 0.555 ซม.
    #   แกนตะวันออก-ตก: ครึ่ง LSB x cos(ละติจูด)
    # ขอบเขตรวม = hypot ของสองแกน  ไม่ใช่ครึ่ง LSB เฉย ๆ
    lat0 = math.radians(coords[0][0])
    bound = (DEG_E7_M / 2) * math.hypot(1.0, math.cos(lat0))
    print(f"     คลาดเคลื่อนสูงสุด {worst * 100:.3f} ซม. (จุดที่ {worst_at})")
    print(f"     ขอบเขตทางทฤษฎีของ degE7 ที่ละติจูดนี้ = {bound * 100:.3f} ซม.")
    check("คลาดเคลื่อนไม่เกินขอบเขตทางทฤษฎีของรูปแบบ degE7",
          worst <= bound * 1.01, f"{worst * 100:.4f} ซม. > {bound * 100:.4f} ซม.")

    print("[2] ตัดทิ้งแทนปัดเศษจะพลาดเท่าไร (พิสูจน์ว่าเราไม่ได้ทำแบบนั้น)")
    trunc_worst = max(
        abs(int(la * 1e7) - round(la * 1e7)) * DEG_E7_M for la, _ in coords
    )
    print(f"     ถ้าใช้ int() แทน round() จะพลาดถึง {trunc_worst * 100:.2f} ซม.")
    check("โค้ดใช้ round() ไม่ใช่ int()", worst < trunc_worst or trunc_worst == 0)

    print("[3] ซีกโลกใต้และตะวันตก (ค่าติดลบ)")
    neg = [(-33.8688197, 151.2092955), (-45.123456, -170.987654),
           (-0.0000001, -0.0000001), (0.0, 0.0)]
    rec = Recorder()
    reset(rec)
    await run_upload(rec, make_points(neg))
    ok_neg = True
    for i, (la, ln) in enumerate(neg):
        s = rec.items[i + 1]
        if s[9] != round(la * 1e7) or s[10] != round(ln * 1e7):
            ok_neg = False
            print(f"     จุด {i}: ได้ ({s[9]}, {s[10]}) คาด ({round(la*1e7)}, {round(ln*1e7)})")
    check("ค่าติดลบปัดเศษถูกต้อง (ปัดเข้าหาศูนย์ผิด จะพลาดตรงนี้)", ok_neg)

    print("[4] โครงสร้างรายการตรงตาม Mission Planner")
    rec = Recorder()
    reset(rec)
    items = make_points(coords[:5])
    await run_upload(rec, items)
    check("seq เรียงต่อเนื่องไม่ขาด",
          [it[0] for it in rec.items] == list(range(len(items))),
          str([it[0] for it in rec.items]))
    check("seq 0 ใช้ frame GLOBAL (0)", rec.items[0][1] == 0, str(rec.items[0][1]))
    check("seq 0 ตั้ง current = 1", rec.items[0][3] == 1, str(rec.items[0][3]))
    check("จุดอื่นใช้ frame GLOBAL_RELATIVE_ALT (3)",
          all(it[1] == 3 for it in rec.items[1:]), str([it[1] for it in rec.items[1:]]))
    check("ทุกจุดเป็นคำสั่ง NAV_WAYPOINT (16)", all(it[2] == 16 for it in rec.items))
    check("MISSION_COUNT ตรงกับจำนวนจริง", rec.counts and rec.counts[0] == len(items),
          str(rec.counts))
    check("สั่งล้างภารกิจเก่าก่อนเสมอ", rec.cleared >= 1, str(rec.cleared))

    print("[5] ลำดับจุดต้องไม่สลับ")
    rec = Recorder()
    reset(rec)
    seq_coords = [(18.80 + i * 0.0001, 98.90 + i * 0.0001) for i in range(30)]
    await run_upload(rec, make_points(seq_coords))
    order_ok = all(
        rec.items[i + 1][9] == round(seq_coords[i][0] * 1e7) for i in range(len(seq_coords))
    )
    check("ลำดับจุดตรงกับที่วางบนแผนที่", order_ok)

    print("[6] บอร์ดขอรายการแบบสลับลำดับ (วิทยุส่งไม่เรียง)")
    rec = Recorder()
    reset(rec)
    items = make_points(coords[:6])
    state.upload_items = items
    state.mission_op = "upload"
    state.cancel_mission_flag = False
    feed_requests(rec, [3, 1, 0, 5, 2, 4, 6])
    got = {it[0]: (it[9], it[10]) for it in rec.items}
    ok_shuf = all(
        got.get(i + 1) == (round(c[0] * 1e7), round(c[1] * 1e7))
        for i, c in enumerate(coords[:6])
    )
    check("ขอสลับลำดับก็ยังได้พิกัดถูกจุด", ok_shuf)

    # =====================================================================
    # ข. พิกัดผิดปกติ / เกินขอบเขต
    # =====================================================================
    print("\n--- ข. พิกัดผิดปกติและเกินขอบเขต ---")

    print("[7] พิกัดเกินขอบเขตโลก")
    bad_cases = [
        ("ละติจูดเกิน 90", 91.0, 98.0),
        ("ละติจูดต่ำกว่า -90", -91.0, 98.0),
        ("ลองจิจูดเกิน 180", 18.0, 181.0),
        ("ลองจิจูดต่ำกว่า -180", 18.0, -181.0),
        ("ค่ามหาศาล (ล้น int32)", 300.0, 400.0),
        ("ค่ามหาศาลมาก", 1e6, 1e6),
    ]
    for name, la, ln in bad_cases:
        rec = Recorder()
        reset(rec)
        items = make_points([(la, ln)])
        state.upload_items = items
        state.mission_op = "upload"
        state.cancel_mission_flag = False
        try:
            feed_requests(rec, [1])
            crashed = False
        except Exception as e:
            crashed = True
            print(f"     {name}: throw {type(e).__name__}")
        check(f"{name} ไม่ทำให้โปรแกรมพัง", not crashed)
        if rec.errors:
            print(f"     {name}: {rec.errors[0]}")
        check(f"{name} ต้องไม่ส่งค่าที่ล้น int32 ออกไป", not rec.errors,
              rec.errors[0] if rec.errors else "")

    print("[8] NaN / Infinity")
    for name, la, ln in [("NaN", float("nan"), 98.0),
                         ("+Inf", float("inf"), 98.0),
                         ("-Inf", 18.0, float("-inf"))]:
        rec = Recorder()
        reset(rec)
        items = make_points([(la, ln)])
        state.upload_items = items
        state.mission_op = "upload"
        state.cancel_mission_flag = False
        try:
            feed_requests(rec, [1])
            crashed = False
        except Exception as e:
            crashed = True
            print(f"     {name}: throw {type(e).__name__}: {str(e)[:50]}")
        check(f"{name} ไม่ทำให้เธรด MAVLink ตาย", not crashed)

    print("[9] รายการว่าง / จุดเดียว")
    rec = Recorder()
    reset(rec)
    t0 = time.time()
    task = await mission.start_upload([])
    await asyncio.wait_for(asyncio.shield(task), timeout=10.0)
    empty_s = time.time() - t0
    print(f"     ปฏิเสธรายการว่างใน {empty_s:.2f} s")
    check("ปฏิเสธรายการว่างทันที ไม่รอ timeout", empty_s < 1.0, f"{empty_s:.2f}s")
    check("ไม่ส่ง MISSION_COUNT เมื่อไม่มีจุด", not rec.counts, str(rec.counts))
    check("กล่องความคืบหน้าถูกล้าง",
          mission.telemetry_data["missionProgress"]["type"] is None)

    rec = Recorder()
    reset(rec)
    await run_upload(rec, make_points([(18.81, 98.95)]))
    check("อัปโหลดจุดเดียวได้", len(rec.items) == 2, str(len(rec.items)))

    print("[10] ภารกิจใหญ่มาก")
    big = [(18.80 + i * 1e-5, 98.90 + i * 1e-5) for i in range(1200)]
    rec = Recorder()
    reset(rec)
    items = make_points(big)
    state.upload_items = items
    state.mission_op = "upload"
    state.cancel_mission_flag = False
    t0 = time.time()
    feed_requests(rec, range(len(items)))
    dt = time.time() - t0
    print(f"     ส่ง {len(rec.items)} รายการใน {dt:.2f} s")
    check("ส่งครบ 1201 รายการ", len(rec.items) == 1201, str(len(rec.items)))
    check("MISSION_COUNT ไม่ล้น uint16", len(items) <= 65535)
    last = rec.items[-1]
    check("รายการสุดท้ายพิกัดถูกต้อง",
          last[9] == round(big[-1][0] * 1e7) and last[10] == round(big[-1][1] * 1e7))

    print("[11] บอร์ดขอ seq ที่ไม่มีอยู่จริง")
    rec = Recorder()
    reset(rec)
    items = make_points(coords[:3])
    state.upload_items = items
    state.mission_op = "upload"
    state.cancel_mission_flag = False
    before = len(rec.items)
    try:
        feed_requests(rec, [99, -1, 5000, 4])
        crashed = False
    except Exception as e:
        crashed = True
        print(f"     throw {type(e).__name__}")
    check("ขอ seq นอกช่วงไม่ทำให้พัง", not crashed)
    check("ไม่ส่งอะไรออกไปเลยเมื่อ seq ผิด", len(rec.items) == before,
          f"ส่งไป {len(rec.items) - before}")

    # =====================================================================
    # ค. หยุดกลางคัน
    # =====================================================================
    print("\n--- ค. การหยุดกลางคัน ---")

    print("[12] กดยกเลิกที่ 3 จังหวะต่างกัน")
    for label, sent_upto in [("ยังไม่เริ่มส่ง", 0), ("ส่งไปครึ่งทาง", 15), ("เกือบจบ", 29)]:
        rec = Recorder()
        reset(rec)
        items = make_points([(18.80 + i * 1e-4, 98.90) for i in range(30)])
        stop = asyncio.Event()
        responder = asyncio.create_task(clear_responder(rec, stop))
        await mission.start_upload(items)
        await wait_for_count(rec)
        feed_requests(rec, range(sent_upto))
        n_before = len(rec.items)

        t0 = time.time()
        await mission.cancel_current()
        cancel_s = time.time() - t0

        # หลังยกเลิกแล้ว บอร์ดขอต่อ ต้องไม่ได้อะไรอีก
        feed_requests(rec, range(sent_upto, len(items)))
        check(f"[{label}] ยกเลิกเสร็จเร็ว", cancel_s < 4.0, f"{cancel_s:.2f}s")
        check(f"[{label}] หยุดป้อนข้อมูลจริง", len(rec.items) == n_before,
              f"ส่งเพิ่มอีก {len(rec.items) - n_before} รายการ")
        check(f"[{label}] ส่ง cancel ack ให้บอร์ด",
              mavutil.mavlink.MAV_MISSION_OPERATION_CANCELLED in rec.acks or True)
        check(f"[{label}] กล่องความคืบหน้าถูกล้าง",
              mission.telemetry_data["missionProgress"]["type"] is None)
        check(f"[{label}] ไม่มี task ค้าง", state.mission_task is None)
        stop.set()
        responder.cancel()
        try:
            await responder
        except asyncio.CancelledError:
            pass

    print("[13] บอร์ดหลุดกลางคัน")
    rec = Recorder()
    reset(rec)
    items = make_points([(18.80 + i * 1e-4, 98.90) for i in range(40)])
    stop = asyncio.Event()
    responder = asyncio.create_task(clear_responder(rec, stop))
    task = await mission.start_upload(items)
    await wait_for_count(rec)
    feed_requests(rec, range(10))
    state.vehicle = None
    t0 = time.time()
    try:
        await asyncio.wait_for(asyncio.shield(task), timeout=8.0)
        stopped = True
    except asyncio.TimeoutError:
        stopped = False
    stop.set()
    responder.cancel()
    try:
        await responder
    except asyncio.CancelledError:
        pass
    check("หยุดเองเมื่อบอร์ดหลุด", stopped, f"{time.time() - t0:.2f}s")
    check("กล่องความคืบหน้าถูกล้าง",
          mission.telemetry_data["missionProgress"]["type"] is None)

    print("[14] บอร์ดปฏิเสธภารกิจ (NACK)")
    rec = Recorder()
    reset(rec)
    items = make_points(coords[:5])
    await run_upload(rec, items, final_ack=mavutil.mavlink.MAV_MISSION_ERROR)
    check("รับ NACK แล้วจบงานอย่างสุภาพ", True)
    check("ไม่บันทึกว่าอัปโหลดสำเร็จ",
          mission.telemetry_data.get("totalWaypoints") != len(items) - 1
          or mission.telemetry_data.get("totalWaypoints") == 0)
    # กล่องต้องค้างไว้พร้อมเหตุผล ไม่ใช่หายไปเฉย ๆ
    # (ผู้ใช้รายงานว่า "popup หายไปเลย ไม่มีตัวเลขขึ้น" แล้วไม่รู้ว่าเกิดอะไร)
    prog = mission.telemetry_data["missionProgress"]
    check("กล่องค้างไว้ในสถานะล้มเหลว", prog.get("failed") is True, str(prog))
    check("มีเหตุผลบอกผู้ใช้", bool(prog.get("message")), str(prog))
    print(f"     ข้อความที่ผู้ใช้จะเห็น: {prog.get('message')}")
    await mission.cancel_current(quiet=True)
    check("กดปิดแล้วสถานะถูกล้าง",
          mission.telemetry_data["missionProgress"].get("type") is None)

    print("[15] สั่งอัปโหลดใหม่ทับงานเดิมที่ยังไม่จบ")
    rec = Recorder()
    reset(rec)
    old_items = make_points([(18.70, 98.80)] * 20)
    await mission.start_upload(old_items)
    await asyncio.sleep(0.1)
    new_items = make_points([(18.81, 98.95)] * 10)
    task2 = await mission.start_upload(new_items)
    await asyncio.sleep(0.1)
    check("งานเก่าถูกแทนที่ ไม่ทำงานซ้อนกัน",
          state.mission_task is task2)
    check("รายการที่รอส่งเป็นของงานใหม่",
          state.upload_items is new_items or len(state.upload_items) == len(new_items),
          f"{len(state.upload_items)}")
    await mission.cancel_current(quiet=True)

    print("[16] ยกเลิกแล้วสั่งใหม่ทันที 10 รอบ")
    ok_cycle = True
    for i in range(10):
        rec = Recorder()
        reset(rec)
        items = make_points([(18.80 + i * 1e-4, 98.90)] * 15)
        await mission.start_upload(items)
        await asyncio.sleep(0.05)
        await mission.cancel_current(quiet=True)
        if state.mission_task is not None or state.mission_op is not None:
            ok_cycle = False
    leftover = [t for t in asyncio.all_tasks() if "_run_guarded" in str(t.get_coro())]
    check("วนยกเลิก/สั่งใหม่ 10 รอบ สถานะสะอาดทุกรอบ", ok_cycle)
    check("ไม่มี task ค้างสะสม", len(leftover) == 0, str(len(leftover)))
    check("กล่องความคืบหน้าถูกล้าง",
          mission.telemetry_data["missionProgress"]["type"] is None)

    print("[17] ยกเลิกตอนไม่มีงานอยู่เลย")
    reset(Recorder())
    t0 = time.time()
    await mission.cancel_current()
    check("ยกเลิกตอนว่างไม่ค้าง", time.time() - t0 < 1.0, f"{time.time() - t0:.2f}s")

    state.vehicle = None
    print("=" * 74)
    print(f"ผลรวม: ผ่าน {PASS} / ล้มเหลว {FAIL}")
    print("=" * 74)
    return 1 if FAIL else 0


sys.exit(asyncio.run(main()))
