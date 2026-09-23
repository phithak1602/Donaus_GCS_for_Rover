"""WiFi Manager endpoints"""
import asyncio

from fastapi import APIRouter
from pydantic import BaseModel

from .. import wifi

router = APIRouter(prefix="/api/wifi", tags=["wifi"])


class ConnectRequest(BaseModel):
    ssid: str
    password: str = ""


class ForgetRequest(BaseModel):
    ssid: str


@router.get("/status")
async def status():
    data = await asyncio.to_thread(wifi.refresh_status)
    return {"status": "success", **data}


@router.get("/scan")
async def scan():
    networks, err = await asyncio.to_thread(wifi.scan)
    if networks is None:
        return {"status": "error", "message": err}
    return {"status": "success", "networks": networks}


@router.get("/saved")
async def saved():
    items, err = await asyncio.to_thread(wifi.list_saved)
    if items is None:
        return {"status": "error", "message": err}
    return {"status": "success", "saved": items}


@router.post("/connect")
async def connect(req: ConnectRequest):
    """สั่งต่อเครือข่ายใหม่

    ตอบกลับทันทีโดยไม่รอผล เพราะการสลับโหมดจะตัดการเชื่อมต่อของผู้ที่กำลังใช้
    ฮอตสปอตอยู่ ถ้ารอจนเสร็จ คำขอนี้จะขาดกลางคันและผู้ใช้จะไม่เห็นข้อความอะไรเลย
    ให้ frontend ตามดูผลผ่าน /api/wifi/status แทน
    """
    ssid = (req.ssid or "").strip()
    if not ssid:
        return {"status": "error", "message": "กรุณาระบุชื่อเครือข่าย (SSID)"}

    asyncio.create_task(wifi.connect(ssid, req.password))
    return {
        "status": "success",
        "message": f"กำลังลองเชื่อมต่อ {ssid} — หากไม่สำเร็จระบบจะเปิดฮอตสปอตคืนให้อัตโนมัติ",
    }


@router.post("/hotspot/start")
async def hotspot_start():
    wifi.hold_watchdog()   # กันไม่ให้ watchdog มาสั่งทับระหว่างผู้ใช้กำลังจัดการเอง
    ok, err = await asyncio.to_thread(wifi.start_hotspot)
    if not ok:
        return {"status": "error", "message": err}
    return {"status": "success", "message": f"เปิดฮอตสปอต {wifi.HOTSPOT_SSID} แล้ว"}


@router.post("/hotspot/stop")
async def hotspot_stop():
    wifi.hold_watchdog()
    ok, err = await asyncio.to_thread(wifi.stop_hotspot)
    if not ok:
        return {"status": "error", "message": err}
    return {"status": "success", "message": "ปิดฮอตสปอตแล้ว"}


@router.post("/forget")
async def forget(req: ForgetRequest):
    ok, err = await asyncio.to_thread(wifi.forget, req.ssid)
    if not ok:
        return {"status": "error", "message": err}
    return {"status": "success", "message": f"ลบเครือข่าย {req.ssid} แล้ว"}


@router.post("/watchdog")
async def set_watchdog(enabled: bool = True):
    wifi._state["watchdog"] = enabled
    return {"status": "success", "watchdog": enabled}
