"""รถจำลองที่พูด MAVLink จริงผ่าน UDP — ใช้ทดสอบ backend แบบครบวงจรโดยไม่ต้องมีบอร์ด

รันเองได้:  python tests/fake_rover.py
หรือให้ tests/test_e2e_mission.py เรียกใช้

พฤติกรรมที่จำลอง (ตาม ArduPilot)
  * ส่ง HEARTBEAT (component 1) + GPS/VFR_HUD ตลอด
  * รับ MISSION_COUNT -> ทยอยส่ง MISSION_REQUEST_INT ทีละ seq -> ปิดท้ายด้วย MISSION_ACK
  * รับ MISSION_REQUEST_LIST -> ส่ง MISSION_COUNT แล้วตอบ MISSION_ITEM_INT ตามที่ขอ
  * รับ MISSION_ACK(CANCELLED) -> หยุดขอ waypoint ทันที
  * รับ PARAM_REQUEST_READ / PARAM_SET -> ตอบ PARAM_VALUE
"""
import threading
import time

from pymavlink import mavutil

DEFAULT_PARAMS = {
    "WP_RADIUS": 0.3,
    "WP_RADIUS_M": 0.3,
    "WP_SPEED": 0.6,
    "WP_PIVOT_ANGLE": 60.0,
    "PSC_POS_P": 0.45,
    "TURN_RADIUS": 0.1,
    "CRUISE_SPEED": 2.0,
}


class FakeRover(threading.Thread):
    def __init__(self, endpoint="udpout:127.0.0.1:14561", item_delay=0.02, stored_mission=None,
                 first_request_delay=0.0, cancel_on_recount=False):
        """
        first_request_delay  หน่วงก่อนขอรายการแรกหลังได้ MISSION_COUNT (วินาที)
                             จำลองลิงก์วิทยุที่หน่วง — GCS ต้องรอให้เป็น
                             ไม่ใช่ย้ำ MISSION_COUNT ซ้ำจนบอร์ดยกเลิก

        cancel_on_recount    ได้ MISSION_COUNT ซ้ำระหว่างที่รอบเดิมยังไม่จบ
                             ให้ตอบ MISSION_ACK(15 = CANCELLED) แบบ ArduPilot จริง
                             ใช้จำลอง log จากหน้างาน:
                                 COUNT (1) -> COUNT (2) -> COUNT (3) -> ACK 15
        """
        super().__init__(daemon=True)
        self.endpoint = endpoint
        self.item_delay = item_delay
        self.first_request_delay = first_request_delay
        self.cancel_on_recount = cancel_on_recount
        self.cancels_sent = 0
        self.running = True

        self.params = dict(DEFAULT_PARAMS)
        self.received_items = {}        # ภารกิจที่รับมาจาก GCS
        self.stored_mission = stored_mission or []   # ภารกิจที่ "เก็บไว้ในรถ" ให้ GCS ดาวน์โหลด
        self.upload_cancelled = False
        self.upload_finished = False
        self.requests_sent = []
        self.log = []

        self._expect_count = None
        self._next_req = None
        self._last_req_time = 0
        self.mav = None
        self._boot = time.time()

    # -- helpers -----------------------------------------------------------
    def _send_heartbeat(self):
        self.mav.mav.heartbeat_send(
            mavutil.mavlink.MAV_TYPE_GROUND_ROVER,
            mavutil.mavlink.MAV_AUTOPILOT_ARDUPILOTMEGA,
            mavutil.mavlink.MAV_MODE_FLAG_CUSTOM_MODE_ENABLED,
            4,  # custom_mode = HOLD
            mavutil.mavlink.MAV_STATE_STANDBY,
        )

    # ตำแหน่งจาก GPS1 (ไม่ใช่ RTK) กับตำแหน่งรวมจาก EKF ห่างกัน ~5 เมตร
    # จำลองสถานการณ์จริงที่ GPS1 = M10 และ GPS2 = RTK
    GPS1_LAT, GPS1_LNG = 18.8100450, 98.9550000
    EKF_LAT, EKF_LNG = 18.8100000, 98.9550000

    def _send_telemetry(self):
        # GPS1 ดิบ (ตัวที่ไม่ใช่ RTK)
        self.mav.mav.gps_raw_int_send(
            int(time.time() * 1e6), 3, int(self.GPS1_LAT * 1e7), int(self.GPS1_LNG * 1e7),
            int(320 * 1000), 150, 150, 60, 90, 11,
        )
        # GPS2 สถานะ RTK Fix
        self.mav.mav.gps2_raw_send(
            int(time.time() * 1e6), 6, int(self.EKF_LAT * 1e7), int(self.EKF_LNG * 1e7),
            int(320 * 1000), 30, 30, 60, 90, 22, 0, 0,
        )
        # ตำแหน่งรวมจาก EKF (ตัวที่ควรใช้แสดงบนแผนที่)
        # time_boot_ms เป็น uint32 ต้องนับจากเวลาบูต ไม่ใช่ epoch (ไม่งั้นล้น)
        self.mav.mav.global_position_int_send(
            int((time.time() - self._boot) * 1000) & 0xFFFFFFFF,
            int(self.EKF_LAT * 1e7), int(self.EKF_LNG * 1e7),
            int(320 * 1000), 1500, 0, 0, 0, 4500,
        )
        self.mav.mav.vfr_hud_send(0.6, 0.6, 45, 30, 320.0, 0.0)

    def _send_param(self, name, value):
        names = list(self.params.keys())
        self.mav.mav.param_value_send(
            name.encode("utf-8"), float(value), mavutil.mavlink.MAV_PARAM_TYPE_REAL32,
            len(names), names.index(name) if name in names else 0,
        )

    # -- main loop ---------------------------------------------------------
    def run(self):
        self.mav = mavutil.mavlink_connection(self.endpoint, source_system=1, source_component=1)
        last_hb = 0
        last_tlm = 0

        while self.running:
            now = time.time()

            # บน Windows การส่ง UDP ไปยังพอร์ตที่ยังไม่มีใครฟัง จะทำให้ recv ครั้งถัดไป
            # โยน ConnectionResetError (WinError 10054) ต้องกลืนไว้แล้วส่งต่อ
            # ไม่งั้นรถจำลองจะตายก่อน backend จะทันมาเชื่อมต่อ
            try:
                if now - last_hb > 0.5:
                    last_hb = now
                    self._send_heartbeat()
                if now - last_tlm > 0.25:
                    last_tlm = now
                    self._send_telemetry()

                # ทยอยขอ waypoint ทีละตัวจาก GCS
                if (
                    self._next_req is not None
                    and not self.upload_cancelled
                    and now - self._last_req_time >= self.item_delay
                ):
                    if self._next_req < self._expect_count:
                        self.mav.mav.mission_request_int_send(255, 190, self._next_req)
                        self.requests_sent.append(self._next_req)
                        self._last_req_time = now
                    else:
                        self.mav.mav.mission_ack_send(255, 190, mavutil.mavlink.MAV_MISSION_ACCEPTED)
                        self.upload_finished = True
                        self._next_req = None
                        self._expect_count = None

                msg = self.mav.recv_match(blocking=False)
            except (ConnectionResetError, OSError):
                time.sleep(0.05)
                continue
            except Exception as e:
                print(f"[FakeRover] {e}")
                time.sleep(0.05)
                continue

            if msg is None:
                time.sleep(0.005)
                continue
            try:
                self._handle(msg)
            except (ConnectionResetError, OSError):
                pass

        try:
            self.mav.close()
        except Exception:
            pass

    def _handle(self, msg):
        t = msg.get_type()

        if t == "MISSION_COUNT":
            self.log.append(f"MISSION_COUNT {msg.count}")
            # ได้ COUNT ซ้ำทั้งที่รอบเดิมยังไม่จบ = GCS ย้ำเร็วเกินไป
            # ArduPilot จะทิ้งรอบเดิมแล้วตอบ CANCELLED
            if self.cancel_on_recount and self._expect_count is not None:
                self.cancels_sent += 1
                self.mav.mav.mission_ack_send(
                    255, 190, mavutil.mavlink.MAV_MISSION_OPERATION_CANCELLED
                )
                self.log.append("MISSION_ACK 15 (ยกเลิกเพราะได้ COUNT ซ้ำ)")
                self._expect_count = None
                self._next_req = None
                return
            self.received_items.clear()
            self.upload_cancelled = False
            self.upload_finished = False
            self.requests_sent.clear()
            self._expect_count = msg.count
            self._next_req = 0
            # หน่วงก่อนขอรายการแรก จำลองลิงก์ที่ช้า
            self._last_req_time = time.time() + self.first_request_delay - self.item_delay

        elif t == "MISSION_ITEM_INT":
            self.received_items[msg.seq] = msg
            if self._next_req is not None and msg.seq == self._next_req:
                self._next_req += 1

        elif t == "MISSION_CLEAR_ALL":
            self.log.append("MISSION_CLEAR_ALL")
            self.stored_mission = []
            self.mav.mav.mission_ack_send(255, 190, mavutil.mavlink.MAV_MISSION_ACCEPTED)

        elif t == "MISSION_ACK":
            self.log.append(f"MISSION_ACK {msg.type}")
            if msg.type == mavutil.mavlink.MAV_MISSION_OPERATION_CANCELLED:
                self.upload_cancelled = True
                self._next_req = None
                self._expect_count = None

        elif t == "MISSION_REQUEST_LIST":
            self.log.append("MISSION_REQUEST_LIST")
            self.mav.mav.mission_count_send(255, 190, len(self.stored_mission))

        elif t == "MISSION_REQUEST_INT" or t == "MISSION_REQUEST":
            seq = msg.seq
            if 0 <= seq < len(self.stored_mission):
                it = self.stored_mission[seq]
                self.mav.mav.mission_item_int_send(
                    255, 190, seq, it.get("frame", 3), it.get("command", 16),
                    0, 1, 0.0, 0.0, 0.0, 0.0,
                    # ปัดแบบเดียวกับที่เราส่งขึ้นไป (round ไม่ใช่ตัดทิ้ง)
                    # บอร์ดจริงคืน int32 ตัวเดิมที่รับไป การตัดทิ้งจะสร้าง
                    # ความคลาดเทียมสูงสุด 1.1 ซม. ซึ่งไม่มีทางเกิดกับบอร์ดจริง
                    round(it["lat"] * 1e7), round(it["lng"] * 1e7), float(it.get("alt", 0.0)),
                )

        elif t == "PARAM_REQUEST_READ":
            name = msg.param_id
            if isinstance(name, bytes):
                name = name.decode("utf-8", errors="ignore")
            name = name.strip("\x00")
            if name in self.params:
                self._send_param(name, self.params[name])

        elif t == "PARAM_SET":
            name = msg.param_id
            if isinstance(name, bytes):
                name = name.decode("utf-8", errors="ignore")
            name = name.strip("\x00")
            self.params[name] = msg.param_value
            self.log.append(f"PARAM_SET {name}={msg.param_value}")
            self._send_param(name, msg.param_value)

        elif t == "COMMAND_LONG":
            self.mav.mav.command_ack_send(msg.command, mavutil.mavlink.MAV_RESULT_ACCEPTED)

    def stop(self):
        self.running = False


if __name__ == "__main__":
    rover = FakeRover()
    rover.start()
    print("รถจำลองทำงานอยู่ที่ udpout:127.0.0.1:14561 (Ctrl+C เพื่อหยุด)")
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        rover.stop()
