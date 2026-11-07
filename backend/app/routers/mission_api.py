"""อัปโหลด / ดาวน์โหลดภารกิจ"""
from fastapi import APIRouter

from .. import mission, state
from ..config import mission_capacity
from ..models import MissionUploadRequest

router = APIRouter(prefix="/api/pixhawk/mission", tags=["mission"])


def _dump(item):
    return item.model_dump() if hasattr(item, "model_dump") else item.dict()


async def _capacity():
    """เพดานจำนวนรายการของบอร์ดที่ต่ออยู่ตอนนี้

    อ่าน BRD_SD_MISSION จากบอร์ดจริง ไม่เดาเอง  ถ้ายังไม่เคยอ่านก็ขอสักครั้ง
    (ค่าถูกแคชไว้ใน state.param_values อยู่แล้ว รอบถัดไปจึงไม่เสียเวลา)
    """
    kb = state.param_values.get("BRD_SD_MISSION")
    if kb is None and state.vehicle is not None:
        got = await mission.get_params(["BRD_SD_MISSION"])
        kb = got.get("BRD_SD_MISSION")
    limit = mission_capacity(kb)
    """
    เลขที่บอร์ดบอกเองสำคัญกว่าสูตร

    สูตร BRD_SD_MISSION x 1024 / 15 เป็นแค่ขอบบน ของจริงน้อยกว่าได้
    วัดกับบอร์ดจริง: ตั้ง 64 kB สูตรได้ 4369 แต่บอร์ดรับจริงแค่ 2184 (= 32 kB)
    ถ้ายึดสูตรอย่างเดียว แอปจะปล่อยให้ผู้ใช้วางแผนจนเกินแล้วไปล้มตอนอัปโหลด
    """
    reported = state.board_mission_limit
    if reported:
        limit = min(limit, reported)
    return limit, kb


@router.get("/capacity")
async def capacity():
    """ให้หน้าเว็บรู้เพดานจริงก่อนจะปล่อยให้ผู้ใช้วางแผนจนเกิน"""
    limit, kb = await _capacity()
    return {
        "status": "success",
        "maxItems": limit,
        "sdMissionKb": kb,
        "onSdCard": bool(kb and kb > 0),
        # บอร์ดเคยบอกเพดานจริงมาหรือยัง (บอกก็ต่อเมื่อเราเคยส่งเกิน)
        "reportedByBoard": state.board_mission_limit,
    }


@router.get("/status")
async def mission_status():
    """สถานะงานภารกิจปัจจุบัน ใช้ให้ frontend รู้ว่าปุ่มไหนกดได้"""
    return {
        "status": "success",
        "busy": mission.is_busy(),
        "operation": state.mission_op,
        "progress": state.telemetry_data["missionProgress"],
    }


@router.post("/upload")
async def upload(req: MissionUploadRequest):
    if state.vehicle is None:
        return {"status": "error", "message": "Not connected"}

    items = req.items
    if not items:
        if not req.waypoints:
            return {"status": "error", "message": "No mission items provided"}
        # รูปแบบเดิม: พิกัดล้วน -> แปลงเป็นรายการแบบ Mission Planner ให้อัตโนมัติ
        items = mission.waypoints_to_items(
            req.waypoints, req.defaultAlt, state.telemetry_data.get("home")
        )

    limit, kb = await _capacity()
    if len(items) > limit:
        where = f"การ์ด SD {kb:.0f} kB" if kb and kb > 0 else "หน่วยความจำในบอร์ด"
        # ตั้ง 64 คือสูงสุดแล้ว บอกให้ไปเพิ่มอีกจะกลายเป็นคำแนะนำที่ทำตามไม่ได้
        how = ("ต้องลดจำนวนจุดลง (เพิ่มระยะห่างเส้น) หรือแบ่งภารกิจเป็นหลายล็อต"
               if kb and kb >= 64 else "ตั้ง BRD_SD_MISSION ให้สูงขึ้นแล้วรีบูต หรือลดจำนวนจุดลง")
        return {
            "status": "error",
            "message": (f"จำนวนรายการ {len(items)} เกินขีดจำกัดของบอร์ด ({limit} รายการ "
                        f"จาก{where}) — {how}"),
        }

    # start_upload จะหยุดงานเดิมให้เองก่อนเริ่มงานใหม่
    await mission.start_upload(items, req.wpRadius)
    return {"status": "success", "message": "Mission upload started"}


@router.get("/download")
async def download():
    if state.vehicle is None:
        return {"status": "error", "message": "Not connected"}

    await mission.start_download()
    return {"status": "success", "message": "Mission download started"}


@router.get("/board")
async def board_mission():
    """ภารกิจที่อยู่บนบอร์ดจริงตอนนี้ (เท่าที่เซิร์ฟเวอร์รู้) — ใช้แสดงบนหน้าสถานะ

    known = False หมายถึงยังไม่รู้ (ยังไม่ได้อ่าน / กำลังอ่าน / อัปโหลดไม่จบ / ไม่ได้ต่อบอร์ด)
    """
    bm = dict(state.telemetry_data.get("boardMission") or {})
    return {"status": "success", **bm, "waypoints": state.board_points() if bm.get("known") else []}


@router.post("/sync")
async def sync_board_mission():
    """สั่งอ่านภารกิจจากบอร์ดใหม่แบบเงียบ (ปุ่ม "อ่านภารกิจจากรถ" บนหน้าสถานะ)"""
    if state.vehicle is None:
        return {"status": "error", "message": "ยังไม่ได้เชื่อมต่อบอร์ด"}
    if mission.is_busy():
        return {"status": "error", "message": "กำลังรับ-ส่งภารกิจอยู่ รอให้เสร็จก่อน"}
    await mission.start_sync(delay=0)
    return {"status": "success", "message": "กำลังอ่านภารกิจจากรถ"}


@router.get("/waypoints")
async def get_downloaded():
    """คืนทั้งรายการเต็ม (items) และพิกัดล้วน (waypoints) เพื่อความเข้ากันได้"""
    items = state.downloaded_items
    return {
        "status": "success",
        "items": [_dump(it) for it in items],
        "waypoints": [{"lat": it.lat, "lng": it.lng} for it in items[1:] if it.lat or it.lng],
    }


@router.post("/cancel")
async def cancel():
    """ยกเลิกงานภารกิจที่กำลังทำอยู่ และรอจนหยุดจริงก่อนตอบกลับ"""
    await mission.cancel_current()
    return {"status": "success", "message": "หยุดการทำงานเรียบร้อย"}
