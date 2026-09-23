"""เชื่อมต่อบอร์ด, สั่งการ, และอ่าน/เขียนพารามิเตอร์"""
import asyncio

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


async def _send_command_robust(cmd_id, *params):
    state.command_acks[cmd_id] = 0
    args = list(params) + [0] * (7 - len(params))
    for _ in range(4):
        ok = await _mav_send(
            lambda v: v.mav.command_long_send(
                v.target_system, v.target_component, cmd_id, 0, *args
            )
        )
        if not ok:
            return
        await asyncio.sleep(0.4)
        if state.command_acks.get(cmd_id, 0) > 0:
            break


async def _set_mode_robust(mode_name, mode_id):
    for _ in range(4):
        ok = await _mav_send(
            lambda v: v.mav.set_mode_send(
                v.target_system,
                mavutil.mavlink.MAV_MODE_FLAG_CUSTOM_MODE_ENABLED,
                mode_id,
            )
        )
        if not ok:
            return
        await asyncio.sleep(0.4)
        if telemetry_data.get("mode") == mode_name:
            break


@router.post("/command/arm")
async def arm(req: ArmRequest):
    if state.vehicle is None:
        return {"status": "error", "message": "Not connected"}
    asyncio.create_task(
        _send_command_robust(mavutil.mavlink.MAV_CMD_COMPONENT_ARM_DISARM, 1 if req.arm else 0)
    )
    return {"status": "success", "message": f"Sent {'ARM' if req.arm else 'DISARM'} command"}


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
    return {"status": "success", "message": f"Sent Mode {req.mode} command"}


@router.post("/command/relay")
async def set_relay(req: RelayRequest):
    if state.vehicle is None:
        return {"status": "error", "message": "Not connected"}
    asyncio.create_task(_send_command_robust(mavutil.mavlink.MAV_CMD_DO_SET_RELAY, req.pin, req.state))
    return {
        "status": "success",
        "message": f"Sent Relay {req.pin} to {'High' if req.state == 1 else 'Low'}",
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
    asyncio.create_task(_send_command_robust(cmd_id, *params))

    if req.command == "reboot":
        async def delayed_disconnect():
            await asyncio.sleep(0.5)
            await mission.cancel_current(quiet=True)
            mavlink_link.disconnect()

        asyncio.create_task(delayed_disconnect())

    return {"status": "success", "message": f"Sent System Command: {req.command}"}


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
