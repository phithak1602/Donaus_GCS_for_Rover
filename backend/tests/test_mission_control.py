"""ทดสอบการควบคุมงานภารกิจ: ยกเลิก / งานทับกัน / ข้อผิดพลาดกลางทาง

รันด้วย:  python tests/test_mission_control.py

ครอบคลุมบั๊กที่พบจากการใช้งานจริง
  * กดยกเลิกการอัปโหลดแล้ว "ไม่หยุดจริง" — บอร์ดยังรับ waypoint ต่อจนจบ
  * กดดาวน์โหลดภารกิจไม่ได้ เพราะกล่องความคืบหน้าค้างบังหน้าจอ
  * กดงานใหม่ทับงานเก่า แล้วงานเก่า "ฟื้น" ขึ้นมาทำงานต่อ
"""
import asyncio
import io
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
# คอนโซล Windows ใช้ cp1252 พิมพ์ภาษาไทยแล้วตายตั้งแต่บรรทัดแรก
# เทสต์นี้จึงไม่เคยได้รันบนเครื่อง Windows เลย ทั้งที่เป็นตัวตรวจโปรโตคอลภารกิจ
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

from app import mavlink_link, mission, state  # noqa: E402
from app.models import MissionItem  # noqa: E402

PASS = 0
FAIL = 0


def check(name, cond, detail=""):
    global PASS, FAIL
    if cond:
        PASS += 1
    else:
        FAIL += 1
        print(f"  x FAIL: {name} {detail}")


class FakeMav:
    def __init__(self, log):
        self.log = log

    def __getattr__(self, name):
        def sender(*args, **kwargs):
            self.log.append((name, args, kwargs))
        return sender


class FakeVehicle:
    def __init__(self):
        self.sent = []
        self.mav = FakeMav(self.sent)
        self.target_system = 1
        self.target_component = 1

    def waypoint_clear_all_send(self):
        self.sent.append(("waypoint_clear_all_send", (), {}))

    def waypoint_count_send(self, count):
        self.sent.append(("waypoint_count_send", (count,), {}))

    def recv_match(self, **kwargs):
        return None

    def close(self):
        pass

    def calls(self, name):
        return [c for c in self.sent if c[0] == name]


def reset():
    state.vehicle = FakeVehicle()
    state.upload_items = []
    state.downloaded_items = []
    state.active_mission_items = []
    state.cancel_mission_flag = False
    state.mission_events = {"ack": None, "requests": {}, "items": {}, "count": None}
    state.mission_task = None
    state.mission_op = None
    state.mission_epoch = 0
    state.param_values = {}
    state.param_events = {}
    state.telemetry_data["alerts"] = []
    state.telemetry_data["missionProgress"] = {"type": None, "current": 0, "total": 0}
    state.telemetry_data["totalWaypoints"] = 0
    return state.vehicle


def big_mission(n=400):
    items = [MissionItem(seq=0, frame=0, command=16, current=1, lat=18.8, lng=98.9)]
    for i in range(1, n):
        items.append(MissionItem(seq=i, frame=3, command=16, lat=18.8 + i * 1e-5, lng=98.9))
    return items


print("=" * 74)
print("  ทดสอบการควบคุมงานภารกิจ (ยกเลิก / งานทับกัน / ข้อผิดพลาด)")
print("=" * 74)


# ---------------------------------------------------------------------------
print("\n[1] กดยกเลิกระหว่างอัปโหลด")


async def t_cancel_upload():
    v = reset()
    await mission.start_upload(big_mission(), None)
    await asyncio.sleep(0.3)

    check("เริ่มงานแล้วอยู่สถานะ busy", mission.is_busy())
    check("mission_op = upload", state.mission_op == "upload", str(state.mission_op))
    check("missionProgress ทำงาน", state.telemetry_data["missionProgress"]["type"] == "upload")

    # จำลองบอร์ดตอบ ack ของ clear แล้วขอ waypoint
    state.mission_events["ack"] = 0
    await asyncio.sleep(0.9)
    state.mission_events["requests"][0] = time.time()
    mavlink_link._send_mission_item(0)
    sent_during = len(v.calls("mission_item_int_send"))
    check("ระหว่างอัปโหลดตอบ MISSION_REQUEST ปกติ", sent_during > 0)

    t0 = time.time()
    await mission.cancel_current()
    elapsed = time.time() - t0

    check("ยกเลิกแล้วหยุดภายใน 3.5 วินาที", elapsed < 3.5, f"ใช้เวลา {elapsed:.2f}s")
    check("งานหยุดจริง", not mission.is_busy())
    check("ล้าง missionProgress (กล่องบนจอปิด)", state.telemetry_data["missionProgress"]["type"] is None)
    check("ล้าง mission_op", state.mission_op is None)
    check("ส่ง cancel ack ให้บอร์ด", len(v.calls("mission_ack_send")) >= 1)
    check("ล้างรายการที่ค้าง", len(state.upload_items) == 0)

    # จุดสำคัญ: หลังยกเลิกต้องไม่ป้อน waypoint ให้บอร์ดอีกเด็ดขาด
    before = len(v.calls("mission_item_int_send"))
    for seq in range(10):
        mavlink_link._send_mission_item(seq)
    after = len(v.calls("mission_item_int_send"))
    check("หลังยกเลิก ไม่ตอบ MISSION_REQUEST อีก", before == after, f"ส่งเพิ่ม {after - before} รายการ")


# ---------------------------------------------------------------------------
print("[2] เริ่มงานใหม่ทับงานเก่า")


async def t_supersede():
    reset()
    await mission.start_upload(big_mission(300), None)
    await asyncio.sleep(0.2)
    first_task = state.mission_task
    first_epoch = state.mission_epoch

    await mission.start_download()
    await asyncio.sleep(0.3)

    check("งานอัปโหลดเดิมถูกหยุด", first_task.done(), "งานเก่ายังวิ่งอยู่")
    check("epoch เดินหน้า", state.mission_epoch > first_epoch)
    check("งานปัจจุบันคือดาวน์โหลด", state.mission_op == "download", str(state.mission_op))
    check("ไม่มี Task เก่าค้าง", state.mission_task is not first_task)

    await mission.cancel_current()
    check("ยกเลิกงานดาวน์โหลดได้", not mission.is_busy())


# ---------------------------------------------------------------------------
print("[3] อัปโหลดซ้อนอัปโหลด")


async def t_double_upload():
    reset()
    await mission.start_upload(big_mission(200), None)
    await asyncio.sleep(0.15)
    first = state.mission_task

    await mission.start_upload(big_mission(50), None)
    await asyncio.sleep(0.25)

    check("งานอัปโหลดแรกถูกหยุด", first.done())
    check("มีงานเดียวที่วิ่งอยู่", state.mission_task is not first and mission.is_busy())
    await mission.cancel_current()


# ---------------------------------------------------------------------------
print("[4] ข้อผิดพลาดกลางทางต้องไม่ทำให้หน้าจอค้าง")


async def t_exception():
    reset()

    async def boom(epoch):
        state.telemetry_data["missionProgress"] = {"type": "upload", "current": 5, "total": 10}
        raise RuntimeError("จำลองข้อผิดพลาด")

    await mission._run_guarded("upload", boom)

    check(
        "ผิดพลาดแล้วยังล้าง missionProgress",
        state.telemetry_data["missionProgress"]["type"] is None,
        "ถ้าไม่ล้าง กล่องความคืบหน้าจะบังทั้งหน้าจอถาวร",
    )
    check("ล้าง mission_op", state.mission_op is None)
    check("ไม่ค้างสถานะ busy", not mission.is_busy())
    check("แจ้งเตือนผู้ใช้", any("ผิดพลาด" in a["text"] for a in state.telemetry_data["alerts"]))


# ---------------------------------------------------------------------------
print("[5] ดาวน์โหลดเมื่อรถไม่มีภารกิจ / ไม่ตอบสนอง")


async def t_download_paths():
    v = reset()
    await mission.start_download()
    await asyncio.sleep(0.15)
    check("ส่ง MISSION_REQUEST_LIST", len(v.calls("mission_request_list_send")) >= 1)
    state.mission_events["count"] = 0
    await asyncio.sleep(0.4)
    check("รถไม่มีภารกิจ -> จบงานเรียบร้อย", not mission.is_busy())
    check("ล้าง missionProgress", state.telemetry_data["missionProgress"]["type"] is None)
    check("totalWaypoints = 0", state.telemetry_data["totalWaypoints"] == 0)

    # กรณีบอร์ดเงียบ ต้อง timeout แล้วปล่อยหน้าจอ
    #
    # รอ 14 วินาที ไม่ใช่ 5.6 — ตอนนี้ขอรายการซ้ำได้สองครั้ง (5 + 7 วินาที)
    # เพราะบนวิทยุจริง คำขอครั้งแรกไม่ได้คำตอบบ่อยมาก ยิงครั้งเดียวแล้วยอมแพ้
    # ทำให้ดึงภารกิจไม่ได้เลยทั้งที่ลิงก์ยังใช้ได้
    # สิ่งที่ข้อนี้ต้องรับประกันคือ "ปล่อยหน้าจอในที่สุด" ไม่ใช่ "ปล่อยใน 5 วินาที"
    reset()
    await mission.start_download()
    await asyncio.sleep(14.0)
    check("บอร์ดเงียบ -> timeout แล้วปล่อย", not mission.is_busy())
    # เจตนาของข้อนี้คือ "ต้องไม่มีกล่องหมุนค้างบังหน้าจอตลอดไป"
    # ตอนนี้กล่องจะค้างไว้ในสถานะล้มเหลวพร้อมเหตุผลและปุ่มปิด ซึ่งดีกว่าหายไปเฉย ๆ
    # (ผู้ใช้เคยเจอ "popup หายไปเลย ไม่มีตัวเลขขึ้น" แล้วไม่รู้ว่าเกิดอะไรขึ้น)
    prog = state.telemetry_data["missionProgress"]
    check("ไม่มีกล่องหมุนค้างบังหน้าจอ",
          prog["type"] is None or prog.get("failed") is True, str(prog))
    if prog.get("failed"):
        check("กล่องล้มเหลวต้องบอกเหตุผล", bool(prog.get("message")), str(prog))
        await mission.cancel_current(quiet=True)
        check("กดปิดแล้วล้างได้",
              state.telemetry_data["missionProgress"]["type"] is None)
    check(
        "แจ้งเตือน timeout",
        any("Timeout" in a["text"] or "ไม่ได้รับ" in a["text"] for a in state.telemetry_data["alerts"]),
    )


# ---------------------------------------------------------------------------
print("[6] ยกเลิกซ้ำ ๆ / ยกเลิกตอนไม่มีงาน")


async def t_cancel_idle():
    reset()
    await mission.cancel_current()
    check("ยกเลิกตอนไม่มีงานไม่พัง", not mission.is_busy())

    await mission.start_upload(big_mission(100), None)
    await asyncio.sleep(0.15)
    await mission.cancel_current()
    await mission.cancel_current()
    await mission.cancel_current()
    check("กดยกเลิกรัว ๆ ไม่พัง", not mission.is_busy())
    check("สถานะสะอาด", state.mission_op is None and state.mission_task is None)

    # ต้องเริ่มงานใหม่ได้ทันทีหลังยกเลิก
    await mission.start_download()
    await asyncio.sleep(0.15)
    check("เริ่มงานใหม่ได้หลังยกเลิก", mission.is_busy())
    await mission.cancel_current()


# ---------------------------------------------------------------------------
print("[7] ทำซ้ำ 10 รอบ (หาสภาวะแข่งกัน)")


async def t_stress():
    ok = True
    for i in range(10):
        reset()
        await mission.start_upload(big_mission(150), None)
        await asyncio.sleep(0.05 + (i % 5) * 0.03)   # ยกเลิกที่จังหวะต่าง ๆ กัน
        await mission.cancel_current()
        if mission.is_busy():
            ok = False
            print(f"     รอบ {i}: ยังไม่หยุด")
        if state.telemetry_data["missionProgress"]["type"] is not None:
            ok = False
            print(f"     รอบ {i}: missionProgress ค้าง")
        if state.mission_op is not None:
            ok = False
            print(f"     รอบ {i}: mission_op ค้าง")
    check("ยกเลิก 10 รอบที่จังหวะต่างกัน สะอาดทุกรอบ", ok)


async def main():
    await t_cancel_upload()
    await t_supersede()
    await t_double_upload()
    await t_exception()
    await t_download_paths()
    await t_cancel_idle()
    await t_stress()


asyncio.run(main())

print("\n" + "=" * 74)
print(f"ผลรวม: ผ่าน {PASS} / ล้มเหลว {FAIL}")
print("=" * 74)
sys.exit(1 if FAIL else 0)
