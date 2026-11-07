"""โปรโตคอลอัปโหลด/ดาวน์โหลดภารกิจ

ทำตามลำดับเดียวกับ Mission Planner
(mp_src/ExtLibs/ArduPilot/mav_mission.cs -> upload()/download())

    upload   : MISSION_CLEAR_ALL -> MISSION_COUNT(n) -> ตอบ MISSION_REQUEST ทีละรายการ -> MISSION_ACK
    download : MISSION_REQUEST_LIST -> MISSION_COUNT -> MISSION_REQUEST_INT ทีละรายการ -> MISSION_ACK

จุดที่ต่างจากเวอร์ชันเดิมของโปรเจกต์นี้
--------------------------------------
1. ส่ง frame / command / p1..p4 / alt ตามที่ frontend กำหนด ไม่ hardcode
2. seq 0 เป็น HOME จริงจากบอร์ด ไม่ใช่การก๊อป waypoint แรกมาซ้ำ
3. ไม่แตะพารามิเตอร์ในบอร์ด เว้นแต่ผู้ใช้สั่งชัดเจน
4. ดาวน์โหลดคืนค่าทุกฟิลด์

การจัดการงานและการยกเลิก (แก้บั๊ก "กดยกเลิกแล้วไม่หยุดจริง")
------------------------------------------------------------
เดิมทั้งอัปโหลดและดาวน์โหลดถูกโยนเข้า BackgroundTasks แบบไม่มีใครถือ Task ไว้
ทำให้เกิดปัญหา 3 อย่าง

  ก) กดยกเลิก -> ตั้งแค่ธง แล้วงานเดิมยังวิ่งต่อได้ถ้าอยู่ระหว่าง await ยาว ๆ
  ข) กดงานใหม่ทับ -> router ตั้ง cancel_mission_flag = False งานเก่าที่ยังไม่ตาย
     จึงเห็นธงเป็น False แล้ว "ฟื้น" ขึ้นมาทำงานต่อ ชนกับงานใหม่
  ค) ถ้างานโยน exception ระหว่างทาง telemetry_data["missionProgress"] จะค้าง
     ทำให้กล่องความคืบหน้าบังทั้งหน้าจอถาวร กดปุ่มอะไรไม่ได้เลย

ตอนนี้จึงมี
  * state.mission_task  ถือ Task ไว้ ยกเลิกได้จริง
  * state.mission_epoch งานที่ epoch ไม่ตรงกับปัจจุบันต้องหยุดตัวเองทันที
  * try/finally ครอบทั้งงาน รับประกันว่า missionProgress ถูกล้างและ stream ถูกเปิดคืนเสมอ
"""
import asyncio
import threading
import time
import traceback

from pymavlink import mavutil

from . import mavlink_link, rtk, state
from .config import (
    MAV_CMD_NAV_WAYPOINT,
    MAV_FRAME_GLOBAL,
    MAV_FRAME_GLOBAL_RELATIVE_ALT,
)
from .models import MissionItem
from .state import add_alert, telemetry_data


_ACK_NAMES = {
    0: "รับแล้ว",
    1: "ผิดพลาดทั่วไป",
    2: "ไม่รองรับ frame นี้",
    3: "ไม่รองรับคำสั่งนี้",
    4: "หน่วยความจำไม่พอ",
    5: "ข้อมูลไม่ถูกต้อง",
    13: "ลำดับ seq ไม่ถูกต้อง",
    14: "ถูกปฏิเสธ",
    15: "การโอนถูกยกเลิก",
}


def _ack_name(code):
    """แปลรหัส MISSION_ACK เป็นภาษาคน — เลขเปล่า ๆ ผู้ใช้เอาไปทำอะไรไม่ได้"""
    if code is None:
        return "ไม่มีคำตอบ"
    if 6 <= code <= 12:
        return f"พารามิเตอร์ที่ {code - 5} ไม่ถูกต้อง"
    return _ACK_NAMES.get(code, f"รหัสไม่รู้จัก {code}")


class MissionCancelled(Exception):
    """งานภารกิจถูกยกเลิกโดยผู้ใช้ หรือถูกงานใหม่แทนที่"""


# ---------------------------------------------------------------------------
# ตัวช่วยเรื่องการยกเลิก
# ---------------------------------------------------------------------------
class MissionDisconnected(Exception):
    """บอร์ดหลุดระหว่างทำงาน"""


def _check(epoch):
    """หยุดงานทันทีถ้าถูกยกเลิก ถูกงานใหม่แทนที่ หรือบอร์ดหลุด

    เช็ค state.vehicle ด้วย เพราะถ้าผู้ใช้กดตัดการเชื่อมต่อ (หรือสั่ง reboot บอร์ด)
    ระหว่างอัปโหลด งานจะวนรอ ACK ที่ไม่มีวันมาจนครบ 600 วินาที
    ทำให้กล่องความคืบหน้าค้างบังหน้าจอตลอดเวลานั้น
    """
    if state.vehicle is None:
        raise MissionDisconnected()
    if state.cancel_mission_flag or epoch != state.mission_epoch:
        raise MissionCancelled()


async def _sleep(seconds, epoch, step=0.05):
    """นอนแบบแบ่งช่วงสั้น ๆ เพื่อให้ตอบสนองการยกเลิกได้ภายใน 50 ms"""
    end = time.time() + seconds
    while True:
        _check(epoch)
        remaining = end - time.time()
        if remaining <= 0:
            return
        await asyncio.sleep(min(step, remaining))


async def _wait_until(predicate, timeout, epoch, step=0.05):
    """รอจนเงื่อนไขเป็นจริงหรือหมดเวลา คืน True ถ้าเงื่อนไขเป็นจริง"""
    end = time.time() + timeout
    while time.time() < end:
        _check(epoch)
        if predicate():
            return True
        await asyncio.sleep(step)
    _check(epoch)
    return predicate()


async def _mav_send(action, timeout=None):
    """เขียนแพ็กเก็ต MAVLink จากเธรดอื่น — ห้ามเขียนพอร์ตตรงจาก async def

    แพ็กเก็ตภารกิจตัวเล็กก็จริง ปกติจะตกลงบัฟเฟอร์ของ OS แล้วคืนทันที
    แต่ถ้า RTCM กำลังยัดข้อมูลเต็มลิงก์วิทยุอยู่ บัฟเฟอร์จะเต็ม pyserial
    จึงบล็อกจนกว่าจะระบายได้หรือจนครบ write_timeout (2 วินาที)
    ระหว่างนั้น event loop หยุดทั้งเซิร์ฟเวอร์ — telemetry ดับ กดปุ่มอะไรไม่ติด
    นี่คืออาการ "ค้างระหว่างอัปโหลด" ที่ผู้ใช้เจอ

    ดาวน์โหลดหนักกว่า เพราะเขียนหนึ่งครั้งต่อหนึ่งจุด
    ภารกิจ 100 จุดจึงบล็อก event loop ได้ถึง 100 ครั้ง

    คืน True เมื่อเขียนสำเร็จ
    """

    # ต้องรอให้ครอบ write_timeout ของพอร์ต + เวลารอ lock
    # ถ้าสั้นกว่านั้น เราจะยกเลิกทิ้งทั้งที่การเขียนกำลังจะสำเร็จ
    if timeout is None:
        timeout = mavlink_link.WRITE_TIMEOUT + 4.0

    def _do():
        v = state.vehicle
        if v is None:
            return False
        if not state.vehicle_lock.acquire(timeout=3.0):
            return False
        try:
            action(v)
            return True
        except Exception as e:
            print(f"[Mission] ส่งแพ็กเก็ตไม่สำเร็จ: {e}")
            return False
        finally:
            state.vehicle_lock.release()

    try:
        return await asyncio.wait_for(asyncio.to_thread(_do), timeout=timeout)
    except asyncio.TimeoutError:
        print("[Mission] เขียนพอร์ตนานเกินกำหนด")
        return False


def _fire_and_forget(action, name):
    """ยิงคำสั่งทิ้งไว้ในเธรดแยก ไม่รอผล

    ใช้ในงานเก็บกวาด (finally / ตอนถูก cancel) ซึ่งรอไม่ได้
    เพราะถ้า task ถูก cancel แล้ว การ await ใด ๆ จะโดน CancelledError
    ซ้ำทันที ทำให้คำสั่งเก็บกวาดไม่ได้ถูกส่งออกไปเลย
    """

    def _do():
        v = state.vehicle
        if v is None:
            return
        if not state.vehicle_lock.acquire(timeout=2.0):
            return
        try:
            action(v)
        except Exception as e:
            print(f"[Mission] {name} ไม่สำเร็จ: {e}")
        finally:
            state.vehicle_lock.release()

    threading.Thread(target=_do, daemon=True, name=name).start()


def _send_cancel_ack():
    """บอกบอร์ดว่าเลิกโอนภารกิจแล้ว ไม่ต้องรอต่อ"""
    _fire_and_forget(
        lambda v: v.mav.mission_ack_send(
            v.target_system,
            v.target_component,
            mavutil.mavlink.MAV_MISSION_OPERATION_CANCELLED,
        ),
        "mission-cancel-ack",
    )


def _resume_streams():
    rtk.resume_rtcm()
    _fire_and_forget(lambda v: mavlink_link.resume_streams(), "mission-resume-streams")


def _clear_progress():
    telemetry_data["missionProgress"] = {"type": None, "current": 0, "total": 0}


def _fail_progress(message):
    """ค้างกล่องความคืบหน้าไว้ในสถานะ 'ล้มเหลว' พร้อมเหตุผล

    เดิมพองานล้มเหลว กล่องจะถูกล้างแล้วหายไปเฉย ๆ ผู้ใช้เห็นแค่ popup
    วูบหายโดยไม่มีตัวเลขขึ้นเลย และไม่รู้ว่าเกิดอะไรขึ้น
    (ข้อความเตือนเป็น toast 6 วินาที พลาดได้ง่ายมาก)
    """
    p = telemetry_data.get("missionProgress") or {}
    telemetry_data["missionProgress"] = {
        "type": p.get("type"),
        "current": p.get("current", 0),
        "total": p.get("total", 0),
        "failed": True,
        "message": message,
    }


# ---------------------------------------------------------------------------
# ตัวครอบงานภารกิจ
# ---------------------------------------------------------------------------
async def _run_guarded(op, body):
    """รันงานภารกิจพร้อมรับประกันว่าสถานะถูกล้างเสมอไม่ว่าจบแบบไหน"""
    state.mission_epoch += 1
    epoch = state.mission_epoch
    state.cancel_mission_flag = False
    state.mission_op = op
    # ล้างสถานะล้มเหลวของงานก่อนหน้าเสมอ
    # ไม่งั้นธง failed ที่ค้างอยู่จะทำให้ finally ไม่ยอมล้างสถานะของงานใหม่
    _clear_progress()

    try:
        await body(epoch)

    except MissionCancelled:
        print(f"[Mission] {op} ถูกยกเลิก")
        _send_cancel_ack()
        # sync = อ่านภารกิจเงียบ ๆ หลังเชื่อมต่อ ถูกงานที่ผู้ใช้สั่งแซงได้ ไม่ต้องแจ้ง
        if op != "sync":
            add_alert(
                "ยกเลิกการอัปโหลดภารกิจแล้ว" if op == "upload" else "ยกเลิกการดาวน์โหลดภารกิจแล้ว", 3
            )
        if op == "upload":
            add_alert("คำเตือน: ภารกิจในรถอาจไม่สมบูรณ์ กรุณาอัปโหลดใหม่หรือดึงมาตรวจสอบ", 3)

    except MissionDisconnected:
        print(f"[Mission] {op} หยุดเพราะบอร์ดหลุด")
        if op != "sync":
            add_alert(
                f"{'อัปโหลด' if op == 'upload' else 'ดาวน์โหลด'}หยุดกลางคัน: บอร์ดหลุดการเชื่อมต่อ", 2
            )

    except asyncio.CancelledError:
        print(f"[Mission] {op} ถูกยกเลิกแบบบังคับ")
        _send_cancel_ack()
        raise

    except Exception as e:
        print(f"[Mission] {op} ผิดพลาด: {e}")
        traceback.print_exc()
        if op == "sync":
            state.forget_board_mission(error=str(e))
            add_alert(f"อ่านภารกิจจากรถไม่สำเร็จ: {e}", 4)
        else:
            add_alert(f"{'อัปโหลด' if op == 'upload' else 'ดาวน์โหลด'}ผิดพลาด: {e}", 2)

    finally:
        # ล้างสถานะเสมอ ไม่งั้นกล่องความคืบหน้าจะค้างบังหน้าจอ
        # ยกเว้นกรณีที่ตั้งใจค้างไว้เพื่อบอกสาเหตุที่ล้มเหลว
        if not (telemetry_data.get("missionProgress") or {}).get("failed"):
            _clear_progress()
        state.upload_items = []
        if op == "sync" and (telemetry_data.get("boardMission") or {}).get("syncing"):
            state.mark_board_syncing(False)
        _resume_streams()
        # ปล่อยช่องงานเฉพาะเมื่อยังเป็นงานล่าสุดจริง ๆ
        if epoch == state.mission_epoch:
            state.mission_op = None
            state.mission_task = None


async def _start(op, body):
    """เริ่มงานภารกิจใหม่ หยุดงานเดิมก่อนถ้ามี"""
    await cancel_current(quiet=True)
    task = asyncio.create_task(_run_guarded(op, body))
    state.mission_task = task
    return task


async def cancel_current(quiet=False, timeout=3.0):
    """ยกเลิกงานภารกิจที่กำลังทำอยู่ และรอจนหยุดจริง

    ตั้งธง + เลื่อน epoch ก่อน เพื่อให้งานเดิมเห็นและออกเองอย่างสุภาพ
    (ปลอดภัยกว่าการ cancel กลางคันซึ่งอาจตัดจังหวะการส่งแพ็กเก็ต MAVLink)
    ถ้าเกินเวลาแล้วยังไม่ยอมหยุด ค่อยบังคับ cancel
    """
    task = state.mission_task
    state.cancel_mission_flag = True
    state.mission_epoch += 1

    if task is None or task.done():
        state.mission_task = None
        state.mission_op = None
        _clear_progress()
        return True

    end = time.time() + timeout
    while time.time() < end and not task.done():
        await asyncio.sleep(0.05)

    if not task.done():
        print("[Mission] งานไม่ยอมหยุดใน 3 วินาที บังคับยกเลิก")
        task.cancel()
        try:
            await asyncio.wait_for(asyncio.shield(task), timeout=1.0)
        except (asyncio.CancelledError, asyncio.TimeoutError, Exception):
            pass

    state.mission_task = None
    state.mission_op = None
    _clear_progress()
    _resume_streams()
    if not quiet:
        print("[Mission] ยกเลิกเรียบร้อย")
    return True


def is_busy():
    return state.mission_task is not None and not state.mission_task.done()


# ---------------------------------------------------------------------------
# พารามิเตอร์
# ---------------------------------------------------------------------------
async def set_param(name, value, retries=3):
    """เซ็ตพารามิเตอร์แล้วรอ PARAM_VALUE ยืนยัน"""
    if state.vehicle is None:
        return False
    state.param_events.pop(name, None)
    for _ in range(retries):
        await _mav_send(
            lambda v: v.mav.param_set_send(
                v.target_system,
                v.target_component,
                name.encode("utf-8"),
                float(value),
                mavutil.mavlink.MAV_PARAM_TYPE_REAL32,
            )
        )
        deadline = time.time() + 1.5
        while time.time() < deadline:
            if name in state.param_events:
                return True
            await asyncio.sleep(0.05)
    return False


async def get_param(name, timeout=2.0):
    values = await get_params([name], timeout=timeout, rounds=1)
    return values.get(name)


async def get_params(names, timeout=4.0, rounds=3, total_timeout=8.0, quiet=1.2):
    """ขอค่าพารามิเตอร์หลายตัว — ยิงคำขอทุกตัวก่อน แล้วค่อยรอเก็บพร้อมกัน

    เดิมวนขอทีละตัว ตัวละ timeout 2 วินาที ปัญหาคือ

      1. พารามิเตอร์บางตัวไม่มีอยู่ในเฟิร์มแวร์ (เช่น NAVL1_PERIOD และ
         WP_OVERSHOOT ไม่มีใน Rover รุ่นที่ใช้ S-Curve) บอร์ดจะเงียบ
         ทำให้เสียเวลาเต็ม timeout ทุกครั้งโดยไม่มีวันได้คำตอบ
      2. รวมกัน 8 ตัวใช้เวลาได้ถึง 16 วินาที ระหว่างนั้นหน้าเว็บค้างรอ
      3. ถ้า event loop ติดขัดระหว่างนั้น ตัวจับเวลาเดินต่อตามเวลาจริง
         แต่ลูปที่คอยเช็คคำตอบไม่ได้รัน พอกลับมาก็หมดเวลาไปแล้ว
         จึงคืน None ทั้งหมดทั้งที่บอร์ดตอบมาครบ -> หน้าเว็บว่างเปล่า

    ตอนนี้ยิงคำขอทุกตัวรวดเดียว แล้วรอเก็บพร้อมกันในหน้าต่างเดียว
    (แบบเดียวกับที่ Mission Planner ทำ) แล้วยิงซ้ำเฉพาะตัวที่ยังไม่มา

    การรู้ว่า "พอแล้ว"
        เราไม่มีทางรู้ล่วงหน้าว่าตัวไหนไม่มีในเฟิร์มแวร์ จึงใช้ช่วงเงียบเป็นตัวตัดสิน
        ถ้าไม่มีคำตอบใหม่เข้ามาเลยนานเกิน `quiet` วินาที ถือว่าที่เหลือไม่มีจริง
        แล้วเลิกรอ ไม่ต้องนั่งรอจนครบ timeout ทุกรอบ
    """
    result = {n: None for n in names}
    if state.vehicle is None or not names:
        return result

    for n in names:
        state.param_events.pop(n, None)

    missing = list(dict.fromkeys(names))     # ตัดชื่อซ้ำออก
    overall_deadline = time.time() + total_timeout

    for _ in range(max(1, rounds)):
        if not missing or time.time() >= overall_deadline:
            break

        for n in missing:
            if state.vehicle is None:
                break
            # nm=n ผูกค่าไว้กับ lambda ไม่งั้นทุกคำขอจะใช้ชื่อตัวสุดท้ายหมด
            await _mav_send(
                lambda v, nm=n: v.mav.param_request_read_send(
                    v.target_system, v.target_component, nm.encode("utf-8"), -1
                )
            )
            await asyncio.sleep(0.02)   # เว้นจังหวะ ไม่ให้แพ็กเก็ตกระแทกวิทยุพร้อมกัน

        deadline = min(time.time() + timeout, overall_deadline)
        arrived = sum(1 for n in missing if n in state.param_events)
        last_arrival = time.time()

        while time.time() < deadline:
            if state.vehicle is None:
                break                        # บอร์ดหลุด เลิกรอทันที
            now_count = sum(1 for n in missing if n in state.param_events)
            if now_count > arrived:
                arrived = now_count
                last_arrival = time.time()
            if arrived >= len(missing):
                break
            if time.time() - last_arrival > quiet:
                break                        # เงียบแล้ว ที่เหลือคงไม่มีในเฟิร์มแวร์
            await asyncio.sleep(0.05)

        missing = [n for n in missing if n not in state.param_events]
        if state.vehicle is None:
            break

    for n in names:
        if n in state.param_events:
            result[n] = state.param_values.get(n)
    return result


# ---------------------------------------------------------------------------
# แปลง payload แบบเดิม
# ---------------------------------------------------------------------------
def waypoints_to_items(waypoints, default_alt=0.0, home=None):
    """แปลงพิกัดล้วน ๆ ให้เป็นรายการภารกิจแบบ Mission Planner (รองรับ payload เดิม)"""
    items = []
    if home and home.get("lat"):
        home_lat, home_lng, home_alt = home["lat"], home["lng"], home.get("alt", 0.0)
    elif waypoints:
        home_lat, home_lng, home_alt = waypoints[0].lat, waypoints[0].lng, 0.0
    else:
        home_lat = home_lng = home_alt = 0.0

    items.append(
        MissionItem(
            seq=0,
            frame=MAV_FRAME_GLOBAL,
            command=MAV_CMD_NAV_WAYPOINT,
            current=1,
            lat=home_lat,
            lng=home_lng,
            alt=home_alt,
        )
    )
    for i, wp in enumerate(waypoints):
        items.append(
            MissionItem(
                seq=i + 1,
                frame=MAV_FRAME_GLOBAL_RELATIVE_ALT,
                command=MAV_CMD_NAV_WAYPOINT,
                lat=wp.lat,
                lng=wp.lng,
                alt=default_alt,
            )
        )
    return items


# ---------------------------------------------------------------------------
# อัปโหลด
# ---------------------------------------------------------------------------
async def start_upload(items, wp_radius=None):
    async def body(epoch):
        await _upload_body(items, wp_radius, epoch)

    return await _start("upload", body)


def validate_items(items):
    """ตรวจพิกัดก่อนเริ่มอัปโหลด คืนรายการปัญหาที่พบ

    ต้องตรวจตั้งแต่ก่อนเริ่ม ไม่ใช่ปล่อยให้ไปพังตอนตอบ MISSION_REQUEST
    เพราะตอนนั้นบอร์ดจะขอซ้ำไปเรื่อย ๆ แล้วอัปโหลดค้างโดยไม่มีใครบอกสาเหตุ
    """
    problems = []
    for it in items:
        if mavlink_link.to_deg_e7(it.lat, 90.0) is None:
            problems.append(f"จุดที่ {it.seq}: ละติจูดใช้ไม่ได้ ({it.lat!r})")
        if mavlink_link.to_deg_e7(it.lng, 180.0) is None:
            problems.append(f"จุดที่ {it.seq}: ลองจิจูดใช้ไม่ได้ ({it.lng!r})")
        if len(problems) >= 5:
            problems.append("...")
            break
    return problems


async def _upload_body(items, wp_radius, epoch):
    """คืนข้อความเหตุผลถ้าล้มเหลว (None = สำเร็จ)"""
    if state.vehicle is None:
        add_alert("อัปโหลดไม่ได้: ยังไม่ได้เชื่อมต่อบอร์ด", 2)
        return

    if not items:
        add_alert("อัปโหลดไม่ได้: ไม่มีจุดในภารกิจ", 2)
        return

    problems = validate_items(items)
    if problems:
        add_alert("อัปโหลดไม่ได้: พิกัดไม่ถูกต้อง — " + " | ".join(problems), 2)
        return

    state.upload_items = items
    count = len(items)
    # ตั้งแต่นี้ภารกิจเดิมบนบอร์ดถูกล้าง/เขียนทับ — ถ้าไม่จบด้วยความสำเร็จ จะไม่รู้ว่าบนบอร์ดเหลืออะไร
    state.forget_board_mission()

    state.mission_events["ack"] = None
    state.mission_events["requests"].clear()
    telemetry_data["missionProgress"] = {"type": "upload", "current": 0, "total": count}

    # หยุด telemetry ชั่วคราวไม่ให้ชนกับแพ็กเก็ตภารกิจบนวิทยุ
    # หยุดทั้ง telemetry และ RTCM
    #
    # เดิมหยุดแต่ telemetry ปล่อย RTCM ยิงต่อที่ 5 Hz บัฟเฟอร์พอร์ตจึงเต็มตลอด
    # MISSION_COUNT เขียนไม่ลง ชน write_timeout แล้วถูก pymavlink ทิ้งเงียบ ๆ
    # (log จริงเห็น "Sending MISSION_COUNT: 338" ล้มติดกัน 4 ครั้ง)
    rtk.pause_rtcm()
    await _mav_send(lambda v: mavlink_link.pause_streams())
    await _sleep(1.0, epoch)

    # ---- MISSION_CLEAR_ALL ----
    state.mission_events["ack"] = None
    await _mav_send(lambda v: v.waypoint_clear_all_send())
    await _wait_until(lambda: state.mission_events["ack"] is not None, 5.0, epoch)

    state.mission_events["ack"] = None
    state.mission_events["requests"].clear()
    # ค่าที่โชว์ต้องเริ่มจากศูนย์เสมอ ไม่ให้ของงานก่อนหน้าค้าง
    telemetry_data["missionProgress"] = {"type": "upload", "current": 0, "total": count}

    # ---- MISSION_COUNT (ลองซ้ำได้ 5 ครั้ง) ----
    #
    # สัญญาณว่า "เริ่มแล้ว" คือบอร์ดขอรายการ (MISSION_REQUEST) เท่านั้น
    # ---------------------------------------------------------------
    # เดิมนับ MISSION_ACK เป็นสัญญาณเริ่มด้วย ซึ่งผิดสองทาง
    #
    #   1. ACK ของ MISSION_CLEAR_ALL ที่มาช้า (ลิงก์วิทยุหน่วง) จะถูกนับว่า
    #      "เริ่มแล้ว" แล้วลูปถัดไปเห็นว่าเป็น ACCEPTED ก็รายงานว่าอัปโหลดสำเร็จ
    #      ทั้งที่ยังไม่ได้ส่งจุดไปสักจุดเดียว
    #
    #   2. ACK 15 (OPERATION_CANCELLED) ที่บอร์ดส่งมาเพราะเราย้ำ MISSION_COUNT
    #      ซ้ำระหว่างที่มันกำลังจะเริ่ม ก็ถูกนับว่า "เริ่มแล้ว" แล้วรายงานว่า
    #      บอร์ดปฏิเสธภารกิจ ทั้งที่ความจริงแค่ต้องรอให้นานขึ้นแล้วลองใหม่
    #      (log จริงจากหน้างาน: COUNT 3 ครั้งติด แล้วได้ ACK 15)
    #
    # ย้ำ MISSION_COUNT ยิ่งถี่ ยิ่งไม่มีวันสำเร็จ
    # ------------------------------------------
    # ทุกครั้งที่บอร์ดได้ MISSION_COUNT ใหม่ มันจะทิ้งรอบเดิมแล้ว "เริ่มนับใหม่"
    # ถ้าเราย้ำเร็วกว่าที่ลิงก์จะตอบกลับได้ รอบใหม่ก็จะถูกทิ้งอีก วนแบบนี้ไม่จบ
    #
    # จำลองลิงก์หน่วง 4 วินาที (รอบละ 2 วินาที)
    #     ยิงที่ 0 วิ -> บอร์ดจะขอรายการตอน 4 วิ
    #     ยิงที่ 2 วิ -> ยกเลิกรอบแรก จะขอรายการตอน 6 วิ
    #     ยิงที่ 5 วิ -> ยกเลิกอีก จะขอรายการตอน 9 วิ ...
    # ผลคือได้จุดไปแค่ 1 จาก 9 จุดแล้วล้มเหลว
    #
    # การย้ำมีประโยชน์เฉพาะตอน "แพ็กเก็ตแรกหายไปกับวิทยุ" เท่านั้น
    # ซึ่งเราแยกไม่ออกจากกรณีลิงก์ช้า จึงต้องรอให้นานพอก่อนย้ำ
    # ภารกิจใหญ่ต้องรอนานกว่า
    # -----------------------
    # ArduPilot ต้องเคลียร์และจองที่เก็บภารกิจก่อนถึงจะเริ่มขอรายการ
    # ยิ่งจำนวนจุดเยอะยิ่งใช้เวลา  วัดกับบอร์ดจริงผ่านวิทยุ 57600
    #      9 / 60 / 150 จุด  ->  ขอรายการแรกภายในไม่กี่วินาที (ย้ำครั้งเดียวพอ)
    #      346 จุด           ->  ย้ำไปถึง 3 ครั้งยังไม่เริ่ม
    # แถมการย้ำยังทำให้บอร์ดเริ่มเตรียมที่เก็บใหม่ทุกครั้ง ยิ่งย้ำยิ่งช้า
    #
    # 5 · 6 · 7 วินาที (รวม 18 วินาที) — ครั้งแรกยาวพอสำหรับลิงก์ที่ช้ามาก
    #
    # ย้ำแค่ 3 ครั้งพอ ถ้าสองหน้าต่างแรกที่ยาวขนาดนี้ยังเงียบ แปลว่าลิงก์ตาย
    # ย้ำต่อไปก็ไม่ช่วย มีแต่ทำให้ผู้ใช้นั่งรอกล่องความคืบหน้านานขึ้นเปล่า ๆ
    # (รวมกับช่วงรอ MISSION_CLEAR_ALL แล้วต้องแจ้งผลได้ภายใน 30 วินาที)
    # ---- คำตอบที่ "ย้ำไปก็ไม่มีวันเปลี่ยน" ----
    #
    # บอร์ดเข้าใจคำขอแล้วและปฏิเสธด้วยเหตุผลถาวร การย้ำ MISSION_COUNT อีก
    # จึงได้คำตอบเดิมทุกครั้ง มีแต่ทำให้ผู้ใช้นั่งรอเปล่า ๆ
    #
    # วัดกับบอร์ดจริง: ส่ง 4369 รายการ บอร์ดตอบ ACK 4 ภายในวินาทีแรก
    # พร้อมข้อความ "Only 2184 items are supported" แต่โค้ดเดิมยังวนย้ำต่อ
    # ตามสูตรเวลารอ 5 + count/30 = 150 วินาทีต่อครั้ง สามครั้งรวม 7.5 นาที
    # กว่าจะยอมบอกผู้ใช้ว่าไม่สำเร็จ ทั้งที่รู้คำตอบตั้งแต่วินาทีแรก
    FINAL_ACKS = {
        mavutil.mavlink.MAV_MISSION_NO_SPACE,           # 4 หน่วยความจำไม่พอ
        mavutil.mavlink.MAV_MISSION_UNSUPPORTED,        # 3 ไม่รองรับคำสั่งนี้
        mavutil.mavlink.MAV_MISSION_UNSUPPORTED_FRAME,  # 2 ไม่รองรับ frame นี้
    }

    started = False
    last_ack = None
    for attempt in range(3):
        _check(epoch)
        # ล้าง ACK ค้างก่อนยิงทุกครั้ง ไม่ให้ของรอบก่อนมาหลอก
        state.mission_events["ack"] = None
        print(f"Sending MISSION_COUNT: {count} (Attempt {attempt + 1})")
        await _mav_send(lambda v: v.waypoint_count_send(count))

        started = await _wait_until(
            # เลิกรอทันทีถ้าบอร์ดปฏิเสธแบบถาวร ไม่ต้องรอจนครบหน้าต่าง
            lambda: bool(state.mission_events["requests"])
            or state.mission_events["ack"] in FINAL_ACKS,
            # 5 · 6 · 7 วินาที + เผื่อตามขนาดภารกิจ (346 จุด = +11.5 วินาที)
            # วัดกับบอร์ดจริง: 346 จุดเคยต้องย้ำถึงครั้งที่ 2 ที่ตัวหาร 50
            5.0 + attempt + count / 30.0,
            epoch,
            step=0.1,
        )
        if state.mission_events["ack"] in FINAL_ACKS:
            last_ack = state.mission_events["ack"]
            started = False
            print(f"[Mission] บอร์ดปฏิเสธถาวร MISSION_ACK {last_ack} "
                  f"({_ack_name(last_ack)}) — ไม่ย้ำต่อ")
            break
        # ตัวรอคืน True ได้จากเงื่อนไข ACK ด้วย จึงต้องยืนยันว่าเริ่มโอนจริง
        started = bool(state.mission_events["requests"])
        if started:
            """
            ทิ้งเฉพาะ ACK "ยกเลิก" ที่ค้างจากรอบที่ถูกแทนที่ไปแล้ว

            ตอนย้ำ MISSION_COUNT บอร์ดจะยกเลิกรอบเดิมแล้วตอบ CANCELLED
            ก่อนเริ่มรอบใหม่  ACK ตัวนั้นเป็นของรอบที่ตายไปแล้ว ไม่ใช่ของ
            รอบที่กำลังจะโอน ถ้าปล่อยค้างไว้ ลูปรอ ACK ข้างล่างจะเห็นแล้ว
            สรุปว่า "บอร์ดปฏิเสธภารกิจ" ทั้งที่บอร์ดกำลังขอรายการอยู่ดี ๆ

            แต่ห้ามล้างทุกชนิด — ภารกิจสั้น ๆ บนลิงก์เร็ว บอร์ดตอบ ACCEPTED
            ตามมาติด ๆ ได้เลย ถ้าล้างทิ้งไปด้วยจะกลายเป็นรอ ACK ที่ไม่มีวันมา
            แล้วค้างจนครบ 30 วินาที (เทสต์จับได้ตอนภารกิจ 12 จุด)
            """
            if state.mission_events["ack"] == mavutil.mavlink.MAV_MISSION_OPERATION_CANCELLED:
                state.mission_events["ack"] = None
            break
        if state.mission_events["ack"] is not None:
            last_ack = state.mission_events["ack"]
            print(f"[Mission] บอร์ดตอบ MISSION_ACK {last_ack} "
                  f"({_ack_name(last_ack)}) แทนที่จะขอรายการ — ลองใหม่")

    if not started:
        # แยกให้ชัดว่าเป็น "ส่งออกไม่ได้" หรือ "ส่งออกแล้วแต่บอร์ดไม่ตอบ"
        # เดิมบอกแค่ว่าล้มเหลว ผู้ใช้จึงไม่รู้ว่าต้องไปแก้ที่ไหน
        ws = mavlink_link.write_stats
        if mavlink_link.port_write_dead() or ws["failed"] > 0:
            msg = (
                "เขียนข้อมูลลงพอร์ตไม่ได้ "
                f"({ws['lastError'] or 'พอร์ตไม่รับข้อมูล'}) — "
                "ตรวจว่าวิทยุเปิดอยู่ ไฟ link ติด และตั้ง baud ตรงกันทั้งสองฝั่ง"
            )
        elif last_ack == mavutil.mavlink.MAV_MISSION_OPERATION_CANCELLED:
            msg = (
                "บอร์ดยกเลิกการโอนทุกครั้ง (MISSION_ACK 15) — "
                "มักเกิดจากลิงก์หน่วงจนบอร์ดรอรายการไม่ไหว "
                "ลองปิด RTK ชั่วคราว ขยับเสาอากาศให้ใกล้ขึ้น "
                "หรือเพิ่ม baud ของวิทยุทั้งสองฝั่ง แล้วอัปโหลดใหม่"
            )
        elif last_ack == mavutil.mavlink.MAV_MISSION_NO_SPACE:
            # บอร์ดบอกเพดานจริงมากับ STATUSTEXT ด้วย เอามาบอกผู้ใช้ตรง ๆ เลย
            limit = state.board_mission_limit
            msg = (
                f"หน่วยความจำภารกิจของบอร์ดไม่พอสำหรับ {count} รายการ"
                + (f" — บอร์ดรับได้สูงสุด {limit} รายการ" if limit else "")
                + "  แก้ด้วยการลดจำนวนจุด (เพิ่มระยะห่างเส้น) "
                "หรือเพิ่ม BRD_SD_MISSION แล้วรีบูตบอร์ด"
            )
        elif last_ack is not None:
            msg = (
                f"บอร์ดตอบ MISSION_ACK {last_ack} ({_ack_name(last_ack)}) "
                "แทนที่จะขอรายการ — ภารกิจนี้บอร์ดไม่รับ"
            )
        else:
            msg = (
                "ส่ง MISSION_COUNT ออกไปแล้วแต่บอร์ดไม่ตอบกลับ — "
                "สัญญาณขาลงมาถึง แต่ขาขึ้นไม่ถึงตัวรถ ตรวจวิทยุฝั่งรถ"
            )
        add_alert(f"อัปโหลดล้มเหลว: {msg}", 2)
        _fail_progress(msg)
        return

    # ---- รอจนบอร์ดร้องขอครบทุกรายการแล้วตอบ MISSION_ACK ----
    #
    # ตัวรายการถูกส่งจากเธรด MAVLink ทันทีที่ได้รับ MISSION_REQUEST
    #
    # เดิมรอยาว 600 วินาทีโดยไม่ดูเลยว่าบอร์ดยังขอรายการอยู่หรือเงียบไปแล้ว
    # ถ้าวิทยุขาดหรือรถดับกลางคัน แต่ดองเกิล USB ฝั่งเรายังเสียบอยู่
    # (state.vehicle จึงไม่เป็น None และไม่เข้าเงื่อนไข MissionDisconnected)
    # ผู้ใช้จะเห็นกล่องความคืบหน้าค้างบนจอนานถึง 10 นาทีโดยไม่รู้สาเหตุ
    #
    # ตอนนี้เฝ้าดูความคืบหน้าด้วย ถ้าบอร์ดไม่ขอรายการใหม่เลยเกิน STALL_TIMEOUT
    # จะเลิกทันทีพร้อมบอกว่าค้างอยู่ที่จุดไหน
    """
    ห้ามส่งรายการซ้ำเองเด็ดขาด

    เคยลองใส่กลไก "ปลุก" — เงียบเกิน 8-12 วินาทีก็ส่งรายการล่าสุดซ้ำให้
    ด้วยเหตุผลว่าคำตอบของเราอาจหายไปกับวิทยุ  วัดกับบอร์ดจริงแล้วแย่ลงชัดเจน

        ไม่มีกลไกปลุก   150 จุด สำเร็จ 3 จาก 4
        มีกลไกปลุก      150 จุด สำเร็จ 0 จาก 6
                        และทุกครั้งที่บอร์ดตอบ MISSION_ACK 1 (ผิดพลาดทั่วไป)
                        จะมี "ปลุก" นำหน้าเสมอ (จุด 22/149 · จุด 29/149)

    เพราะ ArduPilot มีกลไกขอซ้ำของตัวเองอยู่แล้ว การที่เรายัด MISSION_ITEM_INT
    ของ seq เก่าเข้าไประหว่างที่มันขยับไป seq ถัดไปแล้ว ทำให้ลำดับเพี้ยน
    แล้วมันทิ้งงานทั้งหมด  หน้าที่ของเราคือ "ตอบเมื่อถูกขอ" เท่านั้น
    """
    STALL_TIMEOUT = 45.0
    max_wait = max(120.0, count * 0.8)
    deadline = time.time() + max_wait
    # นับจาก "จำนวนคำขอที่ได้รับในงานนี้" ไม่ใช่ค่าความคืบหน้าที่โชว์
    #
    # ค่าที่โชว์ใช้ max() จึงลดไม่ได้ ถ้ามีคำขอค้างจากงานก่อนหน้าปนเข้ามา
    # มันจะติดเพดานอยู่อย่างนั้น แล้วตัวเฝ้าดูจะคิดว่าหยุดนิ่งทั้งที่กำลังไปได้ดี
    last_seen = len(state.mission_events["requests"])
    last_move = time.time()
    got_ack = False

    # ยอมให้เจอ CANCELLED ระหว่างทางได้ ถ้าบอร์ดยังขอรายการต่อ
    # (ACK ของรอบที่ถูกแทนที่อาจมาช้ากว่ารายการแรกของรอบใหม่)
    stale_cancels = 0
    while time.time() < deadline:
        _check(epoch)
        ack = state.mission_events["ack"]
        if ack is not None:
            if (ack == mavutil.mavlink.MAV_MISSION_OPERATION_CANCELLED
                    and stale_cancels < 3
                    and telemetry_data["missionProgress"]["current"] > 0):
                # บอร์ดขอรายการไปแล้ว = รอบใหม่กำลังเดินอยู่ ACK นี้มาจากรอบเก่า
                stale_cancels += 1
                print(f"[Mission] ข้าม MISSION_ACK 15 ที่ค้างจากรอบก่อน "
                      f"(ครั้งที่ {stale_cancels}) — บอร์ดยังขอรายการอยู่")
                state.mission_events["ack"] = None
                await asyncio.sleep(0.2)
                continue
            got_ack = True
            break
        cur = len(state.mission_events["requests"])
        if cur != last_seen:
            last_seen = cur
            last_move = time.time()
        elif time.time() - last_move > STALL_TIMEOUT:
            """
            ส่งครบแล้วแต่ ACK ตัวสุดท้ายหาย = สำเร็จ ไม่ใช่ล้มเหลว

            MISSION_ACK เป็นแพ็กเก็ตเดียวโดด ๆ ที่ปลายทาง จึงเป็นตัวที่หาย
            ง่ายที่สุดบนลิงก์ที่แย่  ถ้าบอร์ดขอรายการครบทุกจุดแล้ว แปลว่ามัน
            รับไปครบแล้วจริง ๆ การรายงานว่าล้มเหลวทำให้ผู้ใช้อัปโหลดซ้ำ
            ทั้งที่ในรถมีภารกิจครบอยู่แล้ว
            (วัดกับบอร์ดจริง: ส่งครบ 9/9 แล้วค้าง 45 วินาที เพราะ ACK หาย)

            ทางล่างมีตรรกะนี้อยู่แล้วแต่ใช้ได้เฉพาะตอนหมดเวลารวม
            ตอนหยุดนิ่งกลับ return ทิ้งไปเลย
            """
            if len(state.mission_events["requests"]) >= count:
                break
            msg = (f"หยุดนิ่งที่จุด {cur}/{count} นานเกิน {STALL_TIMEOUT:.0f} วินาที "
                   "— ตรวจสอบวิทยุและแบตเตอรี่ของรถ แล้วลองใหม่")
            add_alert(f"อัปโหลด{msg}", 2)
            _fail_progress(msg)
            return
        await asyncio.sleep(0.2)

    if not got_ack:
        # ถ้าบอร์ดขอรายการสุดท้ายไปแล้ว แสดงว่ารับครบ เพียงแต่ ACK หายไปกับวิทยุ
        # ต้องขอครบทุก seq จริง ๆ (0 ถึง count-1) ถึงจะถือว่าบอร์ดรับครบ
        if len(state.mission_events["requests"]) >= count:
            state.active_mission_items = [{"lat": it.lat, "lng": it.lng} for it in items]
            telemetry_data["totalWaypoints"] = max(0, count - 1)
            state.set_board_mission(items, "upload")
            add_alert("อัปโหลดภารกิจสำเร็จ! (แม้ว่า ACK ตัวสุดท้ายจะหายไป)", 4)
        else:
            msg = f"ค้างอยู่ที่จุด {len(state.mission_events['requests'])}/{count}"
            add_alert(f"อัปโหลดล้มเหลว: {msg}", 2)
            _fail_progress(msg)
        return

    if state.mission_events["ack"] != mavutil.mavlink.MAV_MISSION_ACCEPTED:
        code = state.mission_events["ack"]
        # บอกด้วยว่าพังตอนไหน ไม่งั้นได้แค่รหัสเปล่า ๆ แล้วตามต่อไม่ได้
        reqs = state.mission_events["requests"]
        ws = mavlink_link.write_stats
        print(f"[Mission] บอร์ดปฏิเสธที่จุด {max(reqs) if reqs else -1}/{count - 1} "
              f"· ได้รับคำขอ {len(reqs)} ครั้ง · ส่งซ้ำที่พอร์ต {ws['retried']} "
              f"· เขียนพลาด {ws['failed']}")
        msg = (f"บอร์ดปฏิเสธภารกิจ: {_ack_name(code)} (รหัส {code}) "
               f"ที่จุด {max(reqs) if reqs else 0}/{count - 1}")
        if code == mavutil.mavlink.MAV_MISSION_OPERATION_CANCELLED:
            msg += " — บอร์ดยกเลิกกลางคัน มักเกิดจากลิงก์หน่วงจนตอบรายการไม่ทัน"
        add_alert(f"อัปโหลดล้มเหลว: {msg}", 2)
        _fail_progress(msg)
        return

    telemetry_data["totalWaypoints"] = max(0, count - 1)
    # จำไว้ว่าตอนนี้ในรถมีภารกิจอะไร ใช้คำนวณระยะถึงจุดถัดไปและ ETA
    state.active_mission_items = [{"lat": it.lat, "lng": it.lng} for it in items]
    state.set_board_mission(items, "upload")

    # ---- เซ็ต WP_RADIUS เฉพาะเมื่อผู้ใช้สั่ง (Mission Planner เขียนค่าเดิมกลับ) ----
    if wp_radius is not None:
        ok = False
        for name in ("WP_RADIUS", "WP_RADIUS_M"):
            _check(epoch)
            if await set_param(name, wp_radius):
                ok = True
        if ok:
            add_alert(f"ตั้งค่า WP_RADIUS = {wp_radius} เมตร", 6)

    state.last_upload_done_at = time.time()
    add_alert(f"อัปโหลดภารกิจสำเร็จ! ({count} รายการ)", 4)


# ---------------------------------------------------------------------------
# ดาวน์โหลด
# ---------------------------------------------------------------------------
async def start_download():
    async def body(epoch):
        await _download_body(epoch)

    return await _start("download", body)


SYNC_DELAY_S = 1.5   # รอให้ลิงก์ตั้งตัวหลังเชื่อมต่อก่อน (ช่วงนั้นหน้าเว็บขอพารามิเตอร์อยู่)


async def start_sync(delay=SYNC_DELAY_S):
    """อ่านภารกิจที่อยู่บนบอร์ดเงียบ ๆ หลังเชื่อมต่อ (เหมือน Mission Planner)

    หน้าสถานะต้องแสดงภารกิจที่อยู่ในรถจริง ไม่ใช่แผนล่าสุดที่หน้าเว็บบันทึกไว้
    (ซึ่งอาจเก่า หรือรถถูกส่งภารกิจจาก Mission Planner มาแล้ว)

    ต่างจากการกด "ดึงจากรถ" ตรงที่
      * ไม่หยุด telemetry — ตำแหน่งรถบนแผนที่ต้องขยับต่อทันทีหลังเชื่อมต่อ
      * ไม่ขึ้นหน้าต่างความคืบหน้าบังจอ และไม่แจ้งเตือนรก ๆ
      * ไม่แย่งงานที่ผู้ใช้สั่ง: ถ้ามีงานภารกิจอยู่แล้วก็ไม่ทำ และงานที่ผู้ใช้สั่งทีหลังแซงได้
    """
    # ขึ้น "กำลังอ่าน" ตั้งแต่ตอนนี้ ไม่งั้นช่วงรอหน้าเว็บจะโชว์ "ยังไม่ทราบ" พร้อมปุ่มวูบหนึ่ง
    state.mark_board_syncing(True)
    if delay:
        await asyncio.sleep(delay)
    if state.vehicle is None or is_busy():
        # มีงานที่ผู้ใช้สั่งอยู่แล้ว (หรือหลุดไปแล้ว) — งานนั้นจะบอกเองว่าบนบอร์ดมีอะไร
        if (telemetry_data.get("boardMission") or {}).get("syncing"):
            state.mark_board_syncing(False)
        return None

    async def body(epoch):
        await _download_body(epoch, quiet=True)

    return await _start("sync", body)


async def _download_body(epoch, quiet=False):
    if state.vehicle is None:
        if not quiet:
            add_alert("ดาวน์โหลดไม่ได้: ยังไม่ได้เชื่อมต่อบอร์ด", 2)
        return

    state.mission_events["count"] = None
    state.mission_events["items"].clear()
    if quiet:
        state.mark_board_syncing(True)
    else:
        telemetry_data["missionProgress"] = {"type": "download", "current": 0, "total": 0}

    """
    ต้องเคลียร์ลิงก์แบบเดียวกับตอนอัปโหลด

    เดิมหยุดแค่ RTCM แต่ปล่อย telemetry ไหลต่อ ทั้งที่ดาวน์โหลดหนักกว่า
    อัปโหลดเสียอีก เพราะต้องขอทีละจุดแล้วรอคำตอบ (อัปโหลดบอร์ดเป็นฝ่ายขอ
    จึงไหลต่อเนื่องได้)  ผลคือดาวน์โหลดช้าและล้มบ่อยกว่ามาก
    """
    if not quiet:
        rtk.pause_rtcm()
        await _mav_send(lambda v: mavlink_link.pause_streams())

    """
    เผื่อเวลาเฉพาะตอนที่เพิ่งอัปโหลดจบ

    บอร์ดยังเขียนภารกิจลงที่เก็บไม่เสร็จ ขอรายการตอนนั้นมันจะเงียบ
    (วัดกับบอร์ดจริง: ดึงทันทีหลังอัปโหลด ล้มเหลว 2 จาก 3
     เว้นสักครู่ก่อนดึง สำเร็จ 3 จาก 3)

    แต่ห้ามหน่วงทุกครั้ง ไม่งั้นการดึงธรรมดาก็ช้าตามไปด้วยโดยไม่จำเป็น
    """
    since_upload = time.time() - state.last_upload_done_at
    if since_upload < 5.0:
        await _sleep(5.0 - since_upload, epoch)

    # ขอรายการต้องลองซ้ำได้เหมือน MISSION_COUNT ตอนอัปโหลด
    # เดิมยิงครั้งเดียวรอ 5 วินาที ถ้าแพ็กเก็ตหายกับวิทยุก็จบเลย
    got_count = False
    for attempt in range(2):
        _check(epoch)
        await _mav_send(
            lambda v: v.mav.mission_request_list_send(v.target_system, v.target_component)
        )
        got_count = await _wait_until(
            lambda: state.mission_events["count"] is not None,
            5.0 + attempt * 2,      # 5 · 7 วินาที
            epoch,
        )
        if got_count:
            break
        print(f"[Mission] ขอรายการภารกิจไม่มีคำตอบ (ครั้งที่ {attempt + 1})")

    if not got_count:
        msg = "ไม่ได้รับการตอบรับจากบอร์ด — สัญญาณขาขึ้นอาจไม่ถึงตัวรถ"
        if quiet:
            state.forget_board_mission(error=msg)
            add_alert(f"อ่านภารกิจจากรถไม่สำเร็จ: {msg}", 4)
        else:
            add_alert(f"ดาวน์โหลดล้มเหลว: {msg}", 2)
            _fail_progress(msg)
        return

    count = state.mission_events["count"]
    if count == 0:
        state.downloaded_items = []
        state.active_mission_items = []
        telemetry_data["totalWaypoints"] = 0
        state.set_board_mission([], "sync" if quiet else "download")
        add_alert("ในรถยังไม่มีภารกิจ" if quiet else "ไม่มีภารกิจในตัวรถ", 6 if quiet else 4)
        return

    if not quiet:
        telemetry_data["missionProgress"] = {"type": "download", "current": 0, "total": max(0, count - 1)}

    items = []
    for seq in range(count):
        _check(epoch)
        """
        รอต่อจุดให้นานพอสำหรับวิทยุจริง

        ดาวน์โหลดขอทีละจุดแล้วรอคำตอบ ไม่ได้ไหลต่อเนื่องแบบอัปโหลด
        (อัปโหลดบอร์ดเป็นฝ่ายขอ จึงยิงตามจังหวะตัวเองได้)
        เวลาไป-กลับบนวิทยุ 57600 จริงวัดได้ 2-8 วินาทีต่อจุด
        รอแค่ 2 วินาที 5 ครั้งจึงไม่พอ — วัดกับบอร์ดจริง 346 จุด
        ล้มเหลวที่จุดที่ 41 ทั้งที่ลิงก์ปกติดี
        """
        received = False
        for tries in range(6):
            await _mav_send(
                lambda v: v.mav.mission_request_int_send(
                    v.target_system, v.target_component, seq
                )
            )
            # 3 · 4 · 5 · 6 · 7 · 8 วินาที
            received = await _wait_until(
                lambda: seq in state.mission_events["items"], 3.0 + tries, epoch
            )
            if received:
                break

        if not received:
            msg = f"ไม่ได้รับข้อมูลจุดที่ {seq} หลังลองซ้ำ 6 ครั้ง"
            if quiet:
                state.forget_board_mission(error=msg)
                add_alert(f"อ่านภารกิจจากรถไม่สำเร็จ: {msg}", 4)
            else:
                add_alert(f"ดาวน์โหลดล้มเหลว: {msg}", 2)
                _fail_progress(msg)
            return

        m = state.mission_events["items"][seq]
        if not quiet:
            telemetry_data["missionProgress"]["current"] = seq

        # MISSION_ITEM_INT เก็บพิกัดเป็น degE7, MISSION_ITEM เก็บเป็น float องศา
        scale = 1e-7 if m.get_type() == "MISSION_ITEM_INT" else 1.0
        items.append(
            MissionItem(
                seq=seq,
                frame=m.frame,
                command=m.command,
                current=m.current,
                autocontinue=m.autocontinue,
                p1=m.param1,
                p2=m.param2,
                p3=m.param3,
                p4=m.param4,
                lat=m.x * scale,
                lng=m.y * scale,
                alt=m.z,
            )
        )

    await _mav_send(
        lambda v: v.mav.mission_ack_send(
            v.target_system, v.target_component, mavutil.mavlink.MAV_MISSION_ACCEPTED
        )
    )

    state.downloaded_items = items
    state.active_mission_items = [{"lat": it.lat, "lng": it.lng} for it in items]
    telemetry_data["totalWaypoints"] = max(0, len(items) - 1)
    state.set_board_mission(items, "sync" if quiet else "download")
    if quiet:
        add_alert(f"อ่านภารกิจจากรถแล้ว ({max(0, len(items) - 1)} จุด)", 6)
    else:
        add_alert(f"ดาวน์โหลดสำเร็จ! ({max(0, len(items) - 1)} จุด)", 4)


# ---------------------------------------------------------------------------
# ชื่อเดิม เก็บไว้ให้เทสต์ที่มีอยู่เรียกได้
# ---------------------------------------------------------------------------
async def upload_mission(items, wp_radius=None):
    await _run_guarded("upload", lambda epoch: _upload_body(items, wp_radius, epoch))


async def download_mission():
    await _run_guarded("download", _download_body)
