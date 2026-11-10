"""GCS Backend — จุดเริ่มต้นของแอป

โครงสร้างโค้ด
-------------
    app/config.py         ค่าคงที่ / พาธ / ค่าที่ต้องตรงกับ Mission Planner
    app/state.py          สถานะร่วม (telemetry, การเชื่อมต่อ, สถานะภารกิจ, สถิติ)
    app/models.py         โครงสร้างข้อมูล request/response
    app/mavlink_link.py   การเชื่อมต่อและเธรดรับข้อความ MAVLink
    app/mission.py        โปรโตคอลอัปโหลด/ดาวน์โหลดภารกิจ (ตาม Mission Planner)
    app/rtk.py            NTRIP / Base Station / RTCM3 / UBX
    app/routers/          FastAPI endpoints แยกตามหมวด

รันด้วย:  python main.py    (หรือ uvicorn main:app)
"""
import asyncio
import contextlib
import json
import os
import sys
import threading
import time

import uvicorn
from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app import mavlink_link, rtk, state, wifi
from app.config import FRONTEND_DIST, TELEMETRY_INTERVAL
from app.routers import mission_api, missions_store, pixhawk, rtk_api, system_api, wifi_api
from app.state import telemetry_data


@contextlib.asynccontextmanager
async def lifespan(_app):
    """เริ่มงานเบื้องหลังตอนเปิด และเก็บกวาดตอนปิด

    ใช้ lifespan แทน @app.on_event ที่ FastAPI เลิกใช้แล้ว
    และที่สำคัญกว่าคือตอนปิดจะได้หยุดเธรด/พอร์ตอนุกรมให้เรียบร้อยจริง
    """
    mavlink_link.start()
    tasks = [
        asyncio.create_task(telemetry_broadcaster()),
        asyncio.create_task(loop_health_monitor()),
        wifi.start_watchdog(),
    ]
    try:
        yield
    finally:
        print("กำลังปิดระบบ...")
        for t in tasks:
            t.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        state.rtk_running = False
        with contextlib.suppress(Exception):
            await asyncio.to_thread(rtk.stop_base_station)
        with contextlib.suppress(Exception):
            await asyncio.to_thread(mavlink_link.disconnect)
        print("ปิดระบบเรียบร้อย")


app = FastAPI(title="GCS Backend API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(pixhawk.router)
app.include_router(mission_api.router)
app.include_router(missions_store.router)
app.include_router(rtk_api.router)
app.include_router(system_api.router)
app.include_router(wifi_api.router)


# ---------------------------------------------------------------------------
# WebSocket telemetry
# ---------------------------------------------------------------------------
async def _send_to_client(client, message):
    """ส่งให้ client หนึ่งราย พร้อม timeout

    ถ้าผู้ใช้รีเฟรชหน้าเว็บ WebSocket เดิมมักไม่ได้ปิดอย่างสะอาด ฝั่งเซิร์ฟเวอร์
    จะยังเห็นว่าต่ออยู่ แต่ send_text() จะค้างรอ TCP จนกว่าจะหมดเวลาของระบบ
    (นานเป็นนาที) เวอร์ชันเดิมส่งทีละรายแบบไม่มี timeout ในลูปเดียว
    client ค้างรายเดียวจึงหยุด telemetry ของทุกคนและบล็อกงานอื่นทั้งหมด
    """
    try:
        await asyncio.wait_for(client.send_text(message), timeout=2.0)
        return True
    except Exception:
        return False


async def telemetry_broadcaster():
    while True:
        try:
            if state.connected_clients:
                telemetry_data["connected"] = state.vehicle is not None
                telemetry_data["rtk_connected"] = state.rtk_running
                # เปิดพอร์ตไว้ ไม่ได้แปลว่าลิงก์ยังใช้งานได้
                # ถ้าวิทยุขาดหรือรถดับ แต่ดองเกิลยังเสียบอยู่ ต้องรู้ทันที
                telemetry_data["heartbeatAge"] = mavlink_link.heartbeat_age()
                telemetry_data["linkAlive"] = mavlink_link.link_alive()
                # NTRIP กำลังต่อใหม่อยู่หรือเปล่า
                telemetry_data["rtkRetry"] = rtk.retry_state()
                # อายุของตำแหน่งล่าสุด ให้หน้าเว็บรู้ว่าข้อมูลค้างหรือไม่
                telemetry_data["posAge"] = mavlink_link.position_age()
                # พอร์ตเขียนไม่ลง = แพ็กเก็ตกำลังถูกทิ้งเงียบ ๆ ต้องบอกผู้ใช้
                telemetry_data["portWriteDead"] = mavlink_link.port_write_dead()
                # พอร์ตฝั่งเราเองอ่านไม่ได้แล้ว (สายหลุด/เครื่องพัก) ต่างจากวิทยุขาด
                telemetry_data["portReadDead"] = mavlink_link.port_read_dead()
                telemetry_data["rtcmBacklog"] = rtk.port_backlog()
                message = json.dumps(telemetry_data)

                clients = list(state.connected_clients)
                # ส่งพร้อมกันทุกราย ไม่ให้รายที่ช้าถ่วงรายอื่น
                results = await asyncio.gather(
                    *(_send_to_client(c, message) for c in clients), return_exceptions=True
                )
                for client, ok in zip(clients, results):
                    if ok is not True:
                        state.connected_clients.discard(client)
                        try:
                            await client.close()
                        except Exception:
                            pass
        except Exception as e:
            print(f"[Telemetry] broadcaster error: {e}")

        await asyncio.sleep(TELEMETRY_INTERVAL)


# ---------------------------------------------------------------------------
# ตัวเฝ้าดูสุขภาพ event loop
#
# ถ้ามีใครเผลอเรียกงานบล็อก (pyserial, time.sleep, recv_match(blocking=True))
# จาก async โดยไม่ผ่าน to_thread ทั้งเซิร์ฟเวอร์จะค้าง ตัวนี้จะจับได้และบอกใน log
# พร้อมเปิดเผยผ่าน /api/health ให้ตรวจได้จากหน้าเว็บ
# ---------------------------------------------------------------------------
_health = {"maxLagMs": 0.0, "lastLagMs": 0.0, "stalls": 0, "lastCulprit": None}

# ชุดความสามารถของโค้ดที่กำลังรันอยู่จริง
#
# ใช้ยืนยันว่าเซิร์ฟเวอร์ที่รันอยู่เป็นเวอร์ชันที่แก้แล้วหรือยัง
# (เคยเสียเวลาไล่บั๊กที่แก้ไปแล้ว เพราะเครื่องยังรันโค้ดเก่าค้างอยู่)
BUILD_FEATURES = [
    "mission-writes-off-loop",     # mission.py เขียนพอร์ตผ่าน to_thread
    "pixhawk-cmds-off-loop",       # arm/mode/relay ผ่าน to_thread
    "batch-param-read",            # ขอพารามิเตอร์พร้อมกันทีเดียว
    "coord-validation",            # ตรวจพิกัดก่อนอัปโหลด
    "rtcm-filter",                 # กรอง RTCM ลดแบนด์วิดท์
    "ekf-position-latch",          # ล็อกแหล่งตำแหน่งกันหมุดกระโดด
        "stall-thread-dump",           # ดักหาว่าอะไรบล็อก event loop
    "rtcm-backlog-guard",          # RTCM ไม่เขียนเมื่อพอร์ตยังระบายไม่ทัน
    "rtcm-pause-on-mission",       # หยุด RTCM ระหว่างโอนภารกิจ
    "port-write-dead-report",      # รายงานเมื่อพอร์ตเขียนไม่ลง
    "port-write-diagnostics",      # บันทึก exception จริงของการเขียนพอร์ต
]


def _dump_stalled_threads(lag_ms):
    """พิมพ์ว่าเธรดไหนกำลังทำอะไรอยู่ตอน event loop ค้าง

    lag ที่วัดได้บอกแค่ว่า "ค้าง" แต่ไม่บอกว่าใครเป็นคนค้าง
    ตัวนี้ถ่ายภาพ stack ของทุกเธรดตอนที่จับได้ จะได้รู้ตัวการแน่ ๆ
    แทนการเดา
    """
    import traceback

    frames = sys._current_frames()
    names = {t.ident: t.name for t in threading.enumerate()}
    lines = []
    for tid, frame in frames.items():
        stack = traceback.extract_stack(frame)
        # เอาเฟรมที่เป็นโค้ดของโปรเจกต์เราเป็นหลัก
        ours = [f for f in stack if "GCS_for_Rover" in f.filename]
        tip = (ours[-1] if ours else stack[-1]) if stack else None
        if tip is None:
            continue
        where = f"{os.path.basename(tip.filename)}:{tip.lineno} {tip.name}()"
        lines.append(f"      [{names.get(tid, tid)}] {where}  |  {(tip.line or '').strip()[:60]}")

    _health["lastCulprit"] = lines[:8]
    print(f"[Health] event loop ถูกบล็อกนาน {lag_ms:.0f} ms — เธรดที่กำลังทำงานอยู่:")
    for ln in lines[:8]:
        print(ln)
    sys.stdout.flush()


async def loop_health_monitor(interval=1.0):
    while True:
        t0 = time.monotonic()
        await asyncio.sleep(interval)
        lag_ms = (time.monotonic() - t0 - interval) * 1000
        _health["lastLagMs"] = round(lag_ms, 1)
        if lag_ms > _health["maxLagMs"]:
            _health["maxLagMs"] = round(lag_ms, 1)
        if lag_ms > 500:
            _health["stalls"] += 1
            try:
                _dump_stalled_threads(lag_ms)
            except Exception as e:
                print(f"[Health] event loop ถูกบล็อกนาน {lag_ms:.0f} ms (ดู stack ไม่ได้: {e})")


@app.get("/api/health")
async def health():
    return {
        "status": "success",
        "build": BUILD_FEATURES,
        "eventLoop": _health,
        "wsClients": len(state.connected_clients),
        "vehicleConnected": state.vehicle is not None,
        "rtkRunning": state.rtk_running,
        "baseStationAlive": rtk.base_station_alive(),
        "missionBusy": state.mission_op is not None,
        "portWriteDead": mavlink_link.port_write_dead(),
        "portReadDead": mavlink_link.port_read_dead(),
        "portWrites": mavlink_link.write_stats,
        "portBacklog": rtk.port_backlog(),
        "rtcmPaused": rtk.rtcm_paused(),
    }


@app.post("/api/health/reset")
async def health_reset():
    """ล้างตัวนับ lag

    maxLagMs/stalls เป็นค่าสะสมตลอดอายุเซิร์ฟเวอร์ หลังแก้ปัญหาแล้ว
    ต้องล้างได้ ไม่งั้นค่าเก่าค้างอยู่จนดูเหมือนยังมีปัญหา
    """
    _health.update({"maxLagMs": 0.0, "lastLagMs": 0.0, "stalls": 0})
    return {"status": "success", "eventLoop": _health}


@app.websocket("/ws/telemetry")
async def websocket_telemetry(websocket: WebSocket):
    await websocket.accept()
    state.connected_clients.add(websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    except Exception as e:
        print(f"[Telemetry] websocket error: {e}")
    finally:
        # ต้องอยู่ใน finally เสมอ ไม่งั้น client ที่หลุดด้วยเหตุอื่น
        # (เช่นรีเฟรชหน้าเว็บแรง ๆ) จะค้างอยู่ในลิสต์ตลอดไป
        state.connected_clients.discard(websocket)


# ---------------------------------------------------------------------------
# Captive portal
#
# เมื่อมือถือ/โน้ตบุ๊กต่อเข้าฮอตสปอตของรถ ระบบปฏิบัติการจะยิงคำขอไปยัง URL
# เฉพาะของตัวเองเพื่อเช็คว่า "ต่อเน็ตได้จริงไหม" ถ้าเราตอบ redirect กลับมา
# ที่หน้าเว็บของรถ เครื่องจะเด้งหน้าตั้งค่า WiFi ขึ้นมาให้เองโดยไม่ต้องพิมพ์ URL
# ---------------------------------------------------------------------------
CAPTIVE_PATHS = [
    "/generate_204",              # Android
    "/gen_204",                   # Android (เก่า)
    "/hotspot-detect.html",       # iOS / macOS
    "/library/test/success.html",  # iOS (เก่า)
    "/ncsi.txt",                  # Windows
    "/connecttest.txt",           # Windows
    "/redirect",                  # Windows
    "/canonical.html",            # Firefox
    "/success.txt",               # Firefox
]


def _captive_redirect():
    from fastapi.responses import RedirectResponse

    return RedirectResponse(url="/?wifi=setup", status_code=302)


for _path in CAPTIVE_PATHS:
    app.add_api_route(_path, lambda: _captive_redirect(), methods=["GET"], include_in_schema=False)


# ---------------------------------------------------------------------------
# เสิร์ฟไฟล์ frontend ที่ build แล้ว
# ---------------------------------------------------------------------------
@app.exception_handler(404)
async def custom_404_handler(request: Request, exc):
    if request.url.path.startswith("/api/"):
        return JSONResponse({"detail": "Not Found"}, status_code=404)
    index_file = os.path.join(FRONTEND_DIST, "index.html")
    if os.path.exists(index_file):
        return FileResponse(index_file)
    return HTMLResponse(
        "<h1>Frontend not built. Run npm run build in frontend directory.</h1>", status_code=404
    )


if os.path.exists(FRONTEND_DIST):
    app.mount("/", StaticFiles(directory=FRONTEND_DIST, html=True), name="frontend")


if __name__ == "__main__":
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=False)
