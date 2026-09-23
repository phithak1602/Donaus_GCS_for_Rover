"""RTK: NTRIP / Local Base Station / Survey-In

หมายเหตุสำคัญเรื่องการบล็อก event loop
--------------------------------------
ทุก endpoint ในไฟล์นี้แตะพอร์ตอนุกรม (pyserial) ซึ่งเป็น API แบบบล็อก
ถ้าเรียกตรง ๆ จาก async def จะทำให้ event loop หยุดนิ่งทั้งตัว
= เว็บค้างทั้งหน้า กดปุ่มอะไรไม่ได้ WebSocket ก็หยุดส่ง

จึงต้องห่อด้วย asyncio.to_thread() ทุกครั้ง
"""
import asyncio
import time

from fastapi import APIRouter

from .. import rtk, state
from ..models import FixedPositionRequest, RtkConnectRequest, SurveyInRequest
from ..state import telemetry_data

router = APIRouter(prefix="/api/pixhawk/rtk", tags=["rtk"])


def _require_base():
    ser = state.base_station_serial
    if not ser or not ser.is_open:
        return None, "Base Station ยังไม่ได้เชื่อมต่อ"
    return ser, None


async def _stop_everything():
    """หยุดทั้ง NTRIP และ Base Station ให้เรียบร้อยจริง"""
    state.rtk_running = False

    task = state.rtk_task
    if task and not task.done():
        task.cancel()
        try:
            await asyncio.wait_for(asyncio.shield(task), timeout=2.0)
        except (asyncio.CancelledError, asyncio.TimeoutError, Exception):
            pass
    state.rtk_task = None

    # เธรด base station ต้อง join และปิดพอร์ตให้จริง
    await asyncio.to_thread(rtk.stop_base_station)
    await asyncio.to_thread(rtk.stop_rtcm_sender)
    state.rtk_error = None


@router.post("/connect")
async def connect(req: RtkConnectRequest):
    # กันกดซ้ำ/กดทับ: เคลียร์ของเดิมให้หมดก่อนเสมอ
    if state.rtk_running or rtk.base_station_alive():
        await _stop_everything()
        await asyncio.sleep(0.3)

    if req.mode == "ntrip":
        state.rtk_running = True
        state.rtk_task = asyncio.create_task(
            rtk.ntrip_client_task(req.host, req.port, req.mountpoint, req.username, req.password)
        )
        return {"status": "success", "message": "NTRIP Connection Started"}

    if req.mode == "base":
        try:
            await asyncio.to_thread(rtk.start_base_station, req.port, req.baudrate)
        except Exception as e:
            state.rtk_running = False
            return {"status": "error", "message": f"เปิดพอร์ต {req.port} ไม่สำเร็จ: {e}"}

        # รอสั้น ๆ ให้เธรดเปิดพอร์ตเสร็จ จะได้รู้ผลจริงตั้งแต่ตอนนี้
        await asyncio.sleep(1.0)
        if not rtk.base_station_alive() or not state.base_station_serial:
            state.rtk_running = False
            return {"status": "error", "message": f"เปิดพอร์ต {req.port} ไม่สำเร็จ (ตรวจสอบว่าพอร์ตถูกใช้งานอยู่หรือไม่)"}

        return {"status": "success", "message": f"Local Base Station Started on {req.port}"}

    return {"status": "error", "message": "Unknown mode"}


@router.post("/disconnect")
async def disconnect():
    """ตัดการเชื่อมต่อ RTK และปิดพอร์ตให้เรียบร้อย

    เวอร์ชันเดิมแค่ตั้ง rtk_running = False แล้วจบทันที ถ้าเธรด/งานค้างอยู่
    พอร์ตจะไม่ถูกปิดและกดเชื่อมต่อใหม่ไม่ได้อีกเลย
    """
    await _stop_everything()
    telemetry_data["survey_in"] = None
    return {"status": "success", "message": "RTK Disconnected"}


@router.get("/status")
async def status():
    """สถานะ RTK ใช้ให้หน้าเว็บรู้ว่าเชื่อมต่ออยู่จริงไหม"""
    ser = state.base_station_serial
    st = dict(rtk.rtcm_stats)

    # เตือนเมื่อวิทยุส่ง RTCM ไม่ทัน
    #
    # ตัวหารต้องเป็น arrived (แพ็กเก็ตที่ผ่านตัวกรองเข้ามาจริง) ไม่ใช่ queued+dropped
    # เพราะตอนคิวเต็มโค้ดเพิ่มทั้งสองตัวพร้อมกัน ตัวเลขที่ได้จึงต่ำกว่าความจริงเกือบครึ่ง
    arrived = st.get("arrived", 0)
    drop_pct = round(100.0 * st["dropped"] / arrived, 1) if arrived else 0.0
    rates = rtk.rtcm_rates()
    warn = None
    if drop_pct > 20:
        need = rates["neededKBs"]
        got = rates["deliveredKBs"]
        ratio = f" (ต้องการ {need} KB/s แต่ส่งได้จริง {got} KB/s)" if need else ""
        types = sorted(rtk.rtcm_by_type)
        msm5 = [t for t in types if t % 10 == 5 and 1070 <= t <= 1130]
        tips = []
        if msm5:
            tips.append(
                f"สตรีมนี้เป็น MSM5 ({', '.join(str(t) for t in msm5)}) "
                "ลองเปลี่ยนไป mountpoint แบบ MSM4 (1074/1084) ลดได้ราว 30%"
            )
        tips.append("ลดอัตราส่งของ caster เหลือ 1 Hz — รถวิ่ง 0.6 ม./วิ ไม่ต้องใช้ถี่กว่านี้")
        tips.append("หรือเพิ่ม air rate ของวิทยุ / แยกลิงก์ RTCM ออกจากลิงก์ telemetry")
        warn = f"วิทยุส่ง RTCM ไม่ทัน ทิ้งไป {drop_pct}%{ratio} — " + " | ".join(tips)

    # แยกตามประเภทข้อความ เรียงจากที่กินแบนด์วิดท์มากสุด
    by_type = [
        {
            "type": t,
            "name": _rtcm_name(t),
            "count": rec["count"],
            "bytes": rec["bytes"],
            "dropped": rec["dropped"],
        }
        for t, rec in sorted(rtk.rtcm_by_type.items(), key=lambda kv: -kv[1]["bytes"])
    ]

    return {
        "status": "success",
        "running": state.rtk_running,
        "baseAlive": rtk.base_station_alive(),
        "portOpen": bool(ser and ser.is_open),
        "injectedBytes": telemetry_data.get("rtk_injected_bytes", 0),
        "error": state.rtk_error,
        "rtcm": {**st, "dropPercent": drop_pct, **rates},
        "byType": by_type,
        "warning": warn,
    }


def _rtcm_name(t):
    if t in (1005, 1006):
        return "พิกัดเสาฐาน"
    if t == 1230:
        return "ชดเชย GLONASS"
    if t in (1033, 1013, 1007, 1008):
        return "ข้อมูลอุปกรณ์"
    for name, rng in rtk.CONSTELLATION_RANGES.items():
        if t in rng:
            return f"ดาวเทียม {name.upper()}"
    return f"ประเภท {t}"


# ---------------------------------------------------------------------------
# Survey-In
# ---------------------------------------------------------------------------
def _do_survey_in(acc_mm, dur):
    """งานฝั่ง serial ทั้งหมด รันในเธรด"""
    ser = state.base_station_serial
    if not ser or not ser.is_open:
        raise RuntimeError("Base Station ยังไม่ได้เชื่อมต่อ")
    rtk.configure_base_station_usb(ser)
    ser.write(rtk.build_ubx_tmode3(dur, acc_mm, mode=0))   # reset state machine
    time.sleep(0.1)
    ser.write(rtk.build_ubx_tmode3(dur, acc_mm, mode=1))   # survey-in


@router.post("/survey-in")
async def survey_in(req: SurveyInRequest):
    _, err = _require_base()
    if err:
        return {"status": "error", "message": err}
    try:
        acc_mm = int(req.targetAccuracy * 10000)  # เมตร -> 0.1 มม.
        await asyncio.to_thread(_do_survey_in, acc_mm, int(req.targetDuration))
        return {
            "status": "success",
            "message": f"Survey-In Started: Acc < {req.targetAccuracy}m, Dur > {req.targetDuration}s",
        }
    except Exception as e:
        return {"status": "error", "message": str(e)}


def _do_cancel_survey():
    ser = state.base_station_serial
    if not ser or not ser.is_open:
        raise RuntimeError("Base Station ยังไม่ได้เชื่อมต่อ")
    ser.write(rtk.build_ubx_tmode3(0, 0, mode=0))


@router.post("/cancel-survey-in")
async def cancel_survey_in():
    """หยุดการหาพิกัด (Survey-In)

    เดิมเป็น async def ที่เรียก ser.write() ตรง ๆ ถ้าอุปกรณ์ไม่ตอบสนอง
    (เช่นกดหยุดกลางคันตอน u-blox กำลังยุ่ง) การเขียนพอร์ตจะค้างและ
    ลาก event loop ค้างตามไปทั้งเซิร์ฟเวอร์
    """
    _, err = _require_base()
    if err:
        return {"status": "error", "message": err}
    try:
        # ตั้ง timeout ไว้ด้วย ถ้าอุปกรณ์ไม่ตอบก็ต้องไม่ลากทั้งระบบค้าง
        await asyncio.wait_for(asyncio.to_thread(_do_cancel_survey), timeout=5.0)
    except asyncio.TimeoutError:
        return {"status": "error", "message": "อุปกรณ์ไม่ตอบสนองภายใน 5 วินาที — ลองตัดการเชื่อมต่อแล้วต่อใหม่"}
    except Exception as e:
        return {"status": "error", "message": str(e)}

    state.current_base_position = None
    telemetry_data["base_station"] = None
    if telemetry_data.get("survey_in"):
        telemetry_data["survey_in"]["active"] = 0
        telemetry_data["survey_in"]["valid"] = 0
    return {"status": "success", "message": "Survey-In Cancelled and Reset"}


# ---------------------------------------------------------------------------
# Fixed position
# ---------------------------------------------------------------------------
@router.post("/set-fixed-ecef")
async def set_fixed_ecef():
    """ใช้พิกัดจาก Survey-In ล่าสุด (ECEF ความละเอียดสูง)"""
    try:
        pos, err = await asyncio.wait_for(asyncio.to_thread(rtk.apply_fixed_from_svin), timeout=8.0)
    except asyncio.TimeoutError:
        return {"status": "error", "message": "อุปกรณ์ไม่ตอบสนอง"}
    if err:
        return {"status": "error", "message": err}
    return {"status": "success", "message": "Fixed Position Applied!", "position": pos}


@router.post("/set-fixed-lla")
async def set_fixed_lla(req: FixedPositionRequest):
    """ใช้พิกัด lat/lng/alt ที่ผู้ใช้กรอกเอง"""
    try:
        pos, err = await asyncio.wait_for(
            asyncio.to_thread(rtk.apply_fixed_lla, req.lat, req.lng, req.alt, req.accuracy),
            timeout=8.0,
        )
    except asyncio.TimeoutError:
        return {"status": "error", "message": "อุปกรณ์ไม่ตอบสนอง"}
    if err:
        return {"status": "error", "message": err}
    return {"status": "success", "message": "ตั้งพิกัดคงที่เรียบร้อย", "position": pos}


@router.post("/revert-base")
async def revert_base():
    try:
        pos, err = await asyncio.wait_for(asyncio.to_thread(rtk.apply_fixed_from_svin), timeout=8.0)
    except asyncio.TimeoutError:
        return {"status": "error", "message": "อุปกรณ์ไม่ตอบสนอง"}
    if err:
        return {"status": "error", "message": err}
    if telemetry_data.get("survey_in"):
        telemetry_data["survey_in"]["active"] = 0
        telemetry_data["survey_in"]["valid"] = 0
    return {"status": "success", "message": "Reverted to previous position.", "position": pos}
