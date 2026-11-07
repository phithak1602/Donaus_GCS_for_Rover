"""โครงสร้างข้อมูลที่รับ/ส่งกับ frontend"""
from typing import List, Optional

from pydantic import BaseModel

from .config import MAV_CMD_NAV_WAYPOINT, MAV_FRAME_GLOBAL_RELATIVE_ALT


class ConnectRequest(BaseModel):
    port: str
    baudrate: int


class ArmRequest(BaseModel):
    arm: bool


class ModeRequest(BaseModel):
    mode: str


class RelayRequest(BaseModel):
    pin: int
    state: int


class SystemRequest(BaseModel):
    command: str


class RtkConnectRequest(BaseModel):
    mode: str
    host: str = ""
    port: str = "2101"
    mountpoint: str = ""
    username: str = ""
    password: str = ""
    baudrate: int = 115200


class SurveyInRequest(BaseModel):
    targetAccuracy: float
    targetDuration: int


class FixedPositionRequest(BaseModel):
    """พิกัดคงที่ของเสา Base Station ที่ผู้ใช้กรอกเอง"""

    lat: float
    lng: float
    alt: float
    accuracy: float = 1.0  # ความแม่นยำที่ประกาศ (เมตร)


class WifiConnectRequest(BaseModel):
    ssid: str
    password: str


class MissionFileRequest(BaseModel):
    """แปลงงานหนึ่งแปลงที่ผู้ใช้บันทึกไว้

    ทุกคีย์ที่หน้าเว็บส่งมาต้องมีที่อยู่ตรงนี้ ไม่งั้น pydantic จะตัดทิ้งเงียบ ๆ
    แล้วผู้ใช้เสียงานโดยไม่มีใครบอก  เคยเกิดกับสองคีย์ล่างนี้มาแล้ว:
    บันทึกลงเซิร์ฟเวอร์แล้วโหลดกลับ ได้เส้นที่วาดต่อกันมารวมเป็นท่อนเดียว
    (ลบเฉพาะท่อนที่วาดผิดไม่ได้อีก) และจุดจอดหายไปทั้งจุด
    ส่วนการบันทึกเป็นไฟล์ในเครื่องไม่เคยหาย เพราะเขียน payload ตรง ๆ
    """

    name: str
    savedPolygon: list = []
    savedLine: list = []
    # รอยต่อของ "ท่อน" บนเส้นตรงที่วาดต่อกันมา (ดัชนีจุดที่แต่ละท่อนเริ่ม)
    lineBreaks: list = []
    obstacles: list = []
    generatedWaypoints: list = []
    # จุดจอด [lat, lng] — None คือยังไม่ได้ตั้ง (ใช้ตำแหน่งรถตอนนั้นแทน)
    station: Optional[list] = None
    # จุดที่ส่งขึ้นบอร์ดจริง [[lat, lng], ...] (หลังลดจุด ไม่นับ HOME) — มีเฉพาะแผนที่เพิ่งอัปโหลด
    # หน้าสถานะใช้เทียบกับภารกิจที่อ่านจากบอร์ด ถ้าตรงกันจึงแสดงขอบเขตแปลง/สิ่งกีดขวางของแผนนี้
    uploadedWaypoints: list = []


class Waypoint(BaseModel):
    """รูปแบบเดิม (พิกัดล้วน) — เก็บไว้เพื่อความเข้ากันได้ย้อนหลัง"""

    lat: float
    lng: float


class MissionItem(BaseModel):
    """หนึ่งรายการภารกิจ เทียบเท่า Locationwp ของ Mission Planner

    ฟิลด์และความหมายตรงกับ mavlink_mission_item_int_t ทุกตัว
    """

    seq: int = 0
    frame: int = MAV_FRAME_GLOBAL_RELATIVE_ALT
    command: int = MAV_CMD_NAV_WAYPOINT
    current: int = 0
    autocontinue: int = 1
    p1: float = 0.0
    p2: float = 0.0
    p3: float = 0.0
    p4: float = 0.0
    lat: float = 0.0
    lng: float = 0.0
    alt: float = 0.0


class MissionUploadRequest(BaseModel):
    """อัปโหลดภารกิจ

    ส่ง ``items`` (แนะนำ) เพื่อคุม frame / command / params เองได้ครบเหมือน
    Mission Planner  หรือส่ง ``waypoints`` แบบเดิมก็ได้ ระบบจะแปลงให้อัตโนมัติ
    """

    items: Optional[List[MissionItem]] = None
    waypoints: Optional[List[Waypoint]] = None

    # Mission Planner เซ็ตค่านี้ให้บอร์ดทุกครั้งหลังอัปโหลด (saveWPs)
    wpRadius: Optional[float] = None
    # ความสูงเริ่มต้นเมื่อแปลงจาก waypoints แบบเดิม
    defaultAlt: float = 0.0


class ParamSetRequest(BaseModel):
    params: dict  # {"WP_RADIUS": 2.0, ...}


class ParamGetRequest(BaseModel):
    names: List[str]
