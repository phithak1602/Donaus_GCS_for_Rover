"""เชื่อมต่อบอร์ด, สั่งการ, และอ่าน/เขียนพารามิเตอร์"""
import asyncio
import time

import serial.tools.list_ports
from fastapi import APIRouter
from pymavlink import mavutil

from .. import mavlink_link, mission, state
from ..models import (
    ArmRequest,
    ConnectRequest,
    ModeRequest,
    ParamGetRequest,
    ParamSetRequest,
    RelayRequest,
    SystemRequest,
)
from ..state import telemetry_data

router = APIRouter(prefix="/api/pixhawk", tags=["pixhawk"])


@router.get("/ports")
async def get_ports():
    ports = serial.tools.list_ports.comports()
    return {"ports": [{"device": p.device, "description": p.description} for p in ports]}


@router.get("/status")
async def get_status():
    return {"status": "success", "connected": state.vehicle is not None}


@router.post("/connect")
async def connect(req: ConnectRequest):
    """เชื่อมต่อบอร์ด

    mavlink_link.connect() รอ heartbeat ด้วย recv_match(blocking=True) ได้นานถึง
    15 วินาที และถือ vehicle_lock ไว้ตลอด ถ้าเรียกตรง ๆ จาก async def
    event loop จะค้างทั้งเซิร์ฟเวอร์ตลอดช่วงนั้น จึงต้องโยนไปเธรด
    """
    try:
        # กันไว้อีกชั้น: ถ้าพอร์ตค้างจนเกิน 40 วินาที ต้องคืนค่าให้ผู้ใช้ไม่ให้รอเก้อ
        ok, message = await asyncio.wait_for(
            asyncio.to_thread(mavlink_link.connect, req.port, req.baudrate), timeout=40.0
        )
        if ok:
            # อ่านภารกิจที่อยู่บนบอร์ดเงียบ ๆ ให้หน้าสถานะแสดงของจริง (ไม่หยุด telemetry)
            asyncio.create_task(mission.start_sync())
        return {"status": "success" if ok else "error", "message": message}
    except asyncio.TimeoutError:
        await asyncio.to_thread(mavlink_link.disconnect)
        return {"status": "error", "message": "เชื่อมต่อไม่สำเร็จ: พอร์ตไม่ตอบสนองภายใน 40 วินาที"}
    except Exception as e:
        print(f"Connection failed: {e}")
        state.vehicle = None
        return {"status": "error", "message": str(e)}


@router.post("/disconnect")
async def disconnect():
    # ต้องหยุดงานภารกิจก่อนตัดสาย ไม่งั้นงานจะค้างรอ ACK ที่ไม่มีวันมา
    # และกล่องความคืบหน้าจะบังหน้าจอไว้จนหมด timeout
    await mission.cancel_current(quiet=True)
    # vehicle.close() แตะพอร์ตอนุกรม จึงต้องอยู่ในเธรดเช่นกัน
    await asyncio.to_thread(mavlink_link.disconnect)
    return {"status": "success", "message": "Disconnected"}


# ---------------------------------------------------------------------------
# คำสั่ง
# ---------------------------------------------------------------------------
async def _mav_send(action, timeout=None):
    """เขียนแพ็กเก็ต MAVLink จากเธรดอื่น

    คำสั่ง arm / เปลี่ยนโหมด / relay เป็นคำสั่งด้านความปลอดภัย ห้ามเขียนพอร์ต
    ตรงจาก async def ถ้า RTCM กำลังยัดข้อมูลเต็มลิงก์วิทยุ บัฟเฟอร์จะเต็ม
    แล้ว pyserial จะบล็อกจนครบ write_timeout (2 วินาที) — event loop หยุดทั้ง
    เซิร์ฟเวอร์พอดีจังหวะที่ผู้ใช้กำลังพยายามสั่งหยุดรถ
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
            print(f"[Pixhawk] ส่งคำสั่งไม่สำเร็จ: {e}")
            return False
        finally:
            state.vehicle_lock.release()

    try:
        return await asyncio.wait_for(asyncio.to_thread(_do), timeout=timeout)
    except asyncio.TimeoutError:
        print("[Pixhawk] เขียนพอร์ตนานเกินกำหนด")
        return False


"""
คำสั่งที่ผู้ใช้กด ต้องรู้ผลเสมอ
-----------------------------
เดิมส่งซ้ำ 4 ครั้ง (1.6 วินาที) แล้วเลิกเงียบ ๆ ถ้าวิทยุขาดช่วงสั้น ๆ ผู้ใช้กด HOLD
แล้วรถไม่หยุดก็ไม่มีอะไรบอกเลย  ตอนนี้รอคำยืนยันจากบอร์ดให้นานพอสำหรับวิทยุ
57600 ที่มี RTCM ปน แล้วถ้ายังไม่ได้ ให้แจ้งเตือนผู้ใช้ทุกครั้ง

  * ส่งซ้ำ 4 ครั้งเหมือนเดิม แล้วรอคำตอบที่มาช้าต่อจนครบเวลา
  * คำสั่งใหม่ของชนิดเดียวกันมาแทน (เช่น กด ARM แล้วกด DISARM) งานเก่าเลิกเงียบ ๆ
  * บอร์ดหลุดระหว่างรอ ก็เลิกเงียบ ๆ (มีแถบสถานะลิงก์บอกอยู่แล้ว)
  * ป้ายชื่อคำสั่ง (command_labels) ใช้บอกเธรด MAVLink ว่า ACK ตัวไหนมาจากปุ่มที่
    ผู้ใช้กด — แจ้งผลครั้งเดียวต่อการกด ACK ซ้ำจากการส่งซ้ำไม่แจ้งซ้ำ และ ACK ของ
    คำสั่งภายใน (เช่น ขอตำแหน่ง HOME) ไม่ต้องแจ้งผู้ใช้
"""
CMD_CONFIRM_S = 3.0     # รอ ACK ของ COMMAND_LONG รวมทั้งหมด
MODE_CONFIRM_S = 4.0    # รอ heartbeat รายงานโหมดใหม่ (heartbeat มาทุก ~1 วินาที)
MSG_SET_MODE = 11       # ArduPilot ตอบ SET_MODE ด้วย COMMAND_ACK ที่ command = 11


def _is_final_reject(cmd_id):
    """บอร์ดตอบกลับแล้วว่าไม่ทำ (ไม่ต้องรอต่อ — เธรด MAVLink แจ้งผู้ใช้ไปแล้ว)"""
    r = state.command_results.get(cmd_id)
    return r is not None and r not in (
        mavutil.mavlink.MAV_RESULT_ACCEPTED, mavutil.mavlink.MAV_RESULT_IN_PROGRESS)


def _confirmed(cmd_id, label, text=None):
    """บอร์ดทำตามแล้ว แต่ ACK ไม่มา (หาย หรือบอร์ดรุ่นนั้นไม่ตอบ) — แจ้งผลเองให้ครบหนึ่งครั้ง

    ถ้า ACK มาถึงก่อน เธรด MAVLink แจ้งไปแล้วและลบป้ายทิ้งแล้ว ตรงนี้จะไม่ทำอะไร
    """
    if label and state.command_labels.get(cmd_id) == label:
        state.command_labels.pop(cmd_id, None)
        state.add_alert(text or f"บอร์ดรับคำสั่ง {label} แล้ว", 6, cmd=label)


def _no_reply_alert(label, stop, waited):
    hint = " หรือใช้รีโมทสั่งหยุดรถ" if stop else ""
    state.add_alert(
        f"ไม่ได้รับคำยืนยันคำสั่ง {label} จากบอร์ดภายใน {waited:.0f} วินาที — ตรวจสัญญาณวิทยุ{hint}",
        2 if stop else 3,
        cmd=label,
    )


async def _send_command_robust(cmd_id, *params, label=None, stop=False, verify=None):
    """ส่ง COMMAND_LONG ซ้ำจนได้ ACK คืน True ถ้าบอร์ดยืนยัน

    label   ชื่อคำสั่งที่ผู้ใช้เห็น (None = คำสั่งภายใน ไม่ต้องแจ้งผล)
    stop    เป็นคำสั่งหยุดรถ (แจ้งเตือนระดับวิกฤติถ้าไม่สำเร็จ)
    verify  ฟังก์ชันตรวจผลจาก telemetry เผื่อ ACK หายแต่บอร์ดทำแล้ว
    """
    state.command_acks[cmd_id] = 0
    state.command_results.pop(cmd_id, None)
    my = state.command_seq.get(cmd_id, 0) + 1
    state.command_seq[cmd_id] = my
    if label:
        state.command_labels[cmd_id] = label
    superseded = lambda: state.command_seq.get(cmd_id) != my  # noqa: E731
    acked = lambda: state.command_acks.get(cmd_id, 0) > 0 or (verify is not None and verify())  # noqa: E731

    args = list(params) + [0] * (7 - len(params))
    t0 = time.time()
    try:
        for _ in range(4):
            if superseded():
                return False
            ok = await _mav_send(
                lambda v: v.mav.command_long_send(
                    v.target_system, v.target_component, cmd_id, 0, *args
                )
            )
            if not ok:
                if label and state.vehicle is not None and not superseded():
                    state.add_alert(f"ส่งคำสั่ง {label} ไม่สำเร็จ: เขียนพอร์ตไม่ได้", 2 if stop else 3, cmd=label)
                return False
            await asyncio.sleep(0.4)
            if acked():
                break
        else:
            # วิทยุหน่วง: รอ ACK ที่มาช้าต่ออีกจนครบเวลา ไม่ส่งซ้ำเพิ่ม
            while time.time() - t0 < CMD_CONFIRM_S:
                if superseded() or state.vehicle is None:
                    return False
                if acked():
                    break
                await asyncio.sleep(0.1)

        if acked():
            if _is_final_reject(cmd_id):
                return False
            _confirmed(cmd_id, label)
            return True

        if label and state.vehicle is not None and not superseded():
            _no_reply_alert(label, stop, CMD_CONFIRM_S)
        return False
    finally:
        # คำสั่งนี้จบแล้ว ACK ที่หลงมาทีหลังไม่ต้องแจ้งอีก
        if not superseded() and state.command_labels.get(cmd_id) == label:
            state.command_labels.pop(cmd_id, None)


def mode_label(mode_name):
    return f"เปลี่ยนโหมดเป็น {mode_name}"


async def _set_mode_robust(mode_name, mode_id):
    """เปลี่ยนโหมดแล้วรอให้ heartbeat ยืนยัน คืน True ถ้ารถอยู่ในโหมดใหม่จริง"""
    state.mode_request_seq += 1
    my = state.mode_request_seq
    label = mode_label(mode_name)
    stop = mode_name == "HOLD"
    state.command_acks[MSG_SET_MODE] = 0
    state.command_results.pop(MSG_SET_MODE, None)
    state.command_labels[MSG_SET_MODE] = label
    superseded = lambda: state.mode_request_seq != my  # noqa: E731
    reached = lambda: telemetry_data.get("mode") == mode_name  # noqa: E731

    t0 = time.time()
    try:
        for _ in range(4):
            if superseded():
                return False
            ok = await _mav_send(
                lambda v: v.mav.set_mode_send(
                    v.target_system,
                    mavutil.mavlink.MAV_MODE_FLAG_CUSTOM_MODE_ENABLED,
                    mode_id,
                )
            )
            if not ok:
                if state.vehicle is not None and not superseded():
                    state.add_alert(f"ส่งคำสั่ง {label} ไม่สำเร็จ: เขียนพอร์ตไม่ได้", 2 if stop else 3, cmd=label)
                return False
            await asyncio.sleep(0.4)
            if reached():
                _confirmed(MSG_SET_MODE, label, f"รถเปลี่ยนเป็นโหมด {mode_name} แล้ว")
                return True
            if _is_final_reject(MSG_SET_MODE):
                return False

        # heartbeat มาทุก ~1 วินาที บนวิทยุช้ากว่านั้น — รอให้ครบก่อนตัดสินว่าไม่สำเร็จ
        while time.time() - t0 < MODE_CONFIRM_S:
            if superseded() or state.vehicle is None:
                return False
            if reached():
                _confirmed(MSG_SET_MODE, label, f"รถเปลี่ยนเป็นโหมด {mode_name} แล้ว")
                return True
            if _is_final_reject(MSG_SET_MODE):
                return False
            await asyncio.sleep(0.1)

        if state.vehicle is not None and not superseded():
            now = telemetry_data.get("mode") or "ไม่ทราบ"
            hint = " หรือใช้รีโมทสั่งหยุดรถ" if stop else ""
            state.add_alert(
                f"เปลี่ยนเป็นโหมด {mode_name} ไม่สำเร็จ — บอร์ดยังรายงานโหมด {now} "
                f"หลังรอ {MODE_CONFIRM_S:.0f} วินาที ตรวจสัญญาณวิทยุ{hint}",
                2 if stop else 3,
                cmd=label,
            )
        return False
    finally:
        if not superseded() and state.command_labels.get(MSG_SET_MODE) == label:
            state.command_labels.pop(MSG_SET_MODE, None)


@router.post("/command/arm")
async def arm(req: ArmRequest):
    if state.vehicle is None:
        return {"status": "error", "message": "Not connected"}
    want = bool(req.arm)
    label = "ARM" if want else "DISARM"
    asyncio.create_task(
        _send_command_robust(
            mavutil.mavlink.MAV_CMD_COMPONENT_ARM_DISARM, 1 if want else 0,
            label=label,
            stop=not want,
            # ACK หายระหว่างทางแต่ heartbeat บอกว่าบอร์ดทำแล้ว ก็ถือว่าสำเร็จ
            verify=lambda: telemetry_data.get("armed") is want,
        )
    )
    # cmd = ชื่อเดียวกับที่ติดไว้ในข้อความผล ใช้จับคู่ผลกับปุ่มที่กดบนหน้าเว็บ
    return {"status": "success", "message": f"Sent {'ARM' if req.arm else 'DISARM'} command", "cmd": label}


@router.post("/command/mode")
async def set_mode(req: ModeRequest):
    # ห้ามรอ vehicle_lock บน event loop — เธรดอื่นอาจถืออยู่ระหว่างเขียนพอร์ตที่ช้า
    def _lookup():
        v = state.vehicle
        if v is None:
            return None
        if not state.vehicle_lock.acquire(timeout=2.0):
            return None
        try:
            return v.mode_mapping()
        finally:
            state.vehicle_lock.release()

    try:
        mapping = await asyncio.wait_for(asyncio.to_thread(_lookup), timeout=3.0)
    except asyncio.TimeoutError:
        mapping = None
    if mapping is None:
        return {"status": "error", "message": "Not connected"}
    if req.mode not in mapping:
        return {"status": "error", "message": f"Unknown mode: {req.mode}"}
    mode_id = mapping[req.mode]

    asyncio.create_task(_set_mode_robust(req.mode, mode_id))
    return {"status": "success", "message": f"Sent Mode {req.mode} command", "cmd": mode_label(req.mode)}


@router.post("/command/relay")
async def set_relay(req: RelayRequest):
    if state.vehicle is None:
        return {"status": "error", "message": "Not connected"}
    # หน้าเว็บนับรีเลย์จาก 1 แต่ส่งเลขช่องจริง (เริ่ม 0) มา
    label = f"รีเลย์ {req.pin + 1} {'High' if req.state == 1 else 'Low'}"
    asyncio.create_task(_send_command_robust(
        mavutil.mavlink.MAV_CMD_DO_SET_RELAY, req.pin, req.state, label=label,
    ))
    return {
        "status": "success",
        "message": f"Sent Relay {req.pin} to {'High' if req.state == 1 else 'Low'}",
        "cmd": label,
    }


@router.post("/command/system")
async def system_command(req: SystemRequest):
    if state.vehicle is None:
        return {"status": "error", "message": "Not connected"}

    table = {
        "save_waypoints": (mavutil.mavlink.MAV_CMD_PREFLIGHT_STORAGE, (1,)),
        "restart_mission": (mavutil.mavlink.MAV_CMD_MISSION_START, (0, 0)),
        "reboot": (mavutil.mavlink.MAV_CMD_PREFLIGHT_REBOOT_SHUTDOWN, (1,)),
    }
    if req.command not in table:
        return {"status": "error", "message": f"Unknown command: {req.command}"}

    cmd_id, params = table[req.command]
    labels = {
        "save_waypoints": "บันทึกภารกิจลงหน่วยความจำ",
        "restart_mission": "เริ่มภารกิจใหม่",
        "reboot": "รีบูตบอร์ด",
    }
    asyncio.create_task(_send_command_robust(cmd_id, *params, label=labels[req.command]))
    label = labels[req.command]

    if req.command == "reboot":
        async def delayed_disconnect():
            await asyncio.sleep(0.5)
            await mission.cancel_current(quiet=True)
            mavlink_link.disconnect()

        asyncio.create_task(delayed_disconnect())

    return {"status": "success", "message": f"Sent System Command: {req.command}", "cmd": label}


# ---------------------------------------------------------------------------
# พารามิเตอร์ (ใช้ตั้ง WP_RADIUS / WP_SPEED เหมือน Mission Planner)
# ---------------------------------------------------------------------------
@router.post("/params/set")
async def params_set(req: ParamSetRequest):
    if state.vehicle is None:
        return {"status": "error", "message": "Not connected"}

    results = {}
    for name, value in req.params.items():
        results[name] = await mission.set_param(name, value)
    return {"status": "success", "results": results}


@router.post("/params/get")
async def params_get(req: ParamGetRequest):
    if state.vehicle is None:
        return {"status": "error", "message": "Not connected"}

    # ขอทุกตัวพร้อมกัน ไม่ใช่วนทีละตัว (เดิมช้าได้ถึง 16 วินาที)
    values = await mission.get_params(req.names)
    missing = [n for n, v in values.items() if v is None]
    return {
        "status": "success",
        "values": values,
        # บอกหน้าเว็บด้วยว่าตัวไหนไม่มีในเฟิร์มแวร์ จะได้ไม่แสดงช่องว่างเปล่า ๆ
        "missing": missing,
    }
