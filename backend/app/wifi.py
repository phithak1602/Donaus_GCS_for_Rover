"""WiFi Manager — จัดการเครือข่ายของตัวรถผ่าน NetworkManager

หลักการ
-------
รถมีการ์ด WiFi ตัวเดียว จึงเป็นได้ทีละโหมด

    station  = ต่อเข้าเครือข่ายบ้าน/มือถือตามปกติ
    hotspot  = ปล่อยสัญญาณเอง (AP) ให้คนเข้ามาตั้งค่า

ตัวเฝ้าระวัง (watchdog) จะคอยดูว่าการ์ด WiFi ต่อเครือข่ายได้จริงไหม
ถ้าต่อไม่ได้ติดต่อกันเกินเวลาที่กำหนด จะเปิดฮอตสปอตให้อัตโนมัติ
ผู้ใช้จึงเข้าถึงหน้าเว็บตั้งค่าได้เสมอแม้ตอนที่รถหาเครือข่ายไม่เจอ

เมื่อผู้ใช้สั่งต่อเครือข่ายใหม่ ระบบจะ
    1. ปิดฮอตสปอต
    2. ลองต่อเครือข่ายที่เลือก
    3. ตรวจว่าได้ IP จริงภายในเวลาที่กำหนด
    4. ถ้าไม่สำเร็จ -> ลบโปรไฟล์ที่เพิ่งสร้าง แล้วเปิดฮอตสปอตคืน
       (สำคัญมาก ไม่งั้นใส่รหัสผิดครั้งเดียวก็เข้าถึงรถไม่ได้อีกเลย)

ต้องใช้บน Linux ที่มี NetworkManager (Raspberry Pi OS Bookworm ขึ้นไป)
วิธีติดตั้งดูที่ backend/setup/install_wifi_manager.sh
"""
import asyncio
import os
import subprocess
import time

# ---------------------------------------------------------------------------
# ค่าตั้งต้น
# ---------------------------------------------------------------------------
# ชื่อและรหัสผ่านฮอตสปอตมาจากสคริปต์ติดตั้ง (เก็บใน /etc/rover-gcs.env
# ที่ systemd โหลดให้) ห้ามเขียนรหัสผ่านไว้ในโค้ด เพราะ API ไม่มีการล็อกอิน
# ใครรู้รหัสฮอตสปอตและอยู่ใกล้รถ ก็สั่งรถได้ทันที
# สคริปต์ติดตั้งตั้งชื่อ connection profile เท่ากับชื่อ WiFi จึงใช้ค่าเดียวกัน
HOTSPOT_SSID = os.environ.get("GCS_HOTSPOT_SSID") or "Rover_Setup"   # ชื่อ WiFi ที่ปล่อยออกมา
HOTSPOT_CON = HOTSPOT_SSID                                           # ชื่อ connection profile
HOTSPOT_PASSWORD = os.environ.get("GCS_HOTSPOT_PASSWORD", "")        # ว่าง = ยังไม่ได้ตั้ง
HOSTNAME = "pi-rover"                # เข้าผ่าน http://pi-rover.local:8000

CHECK_INTERVAL = 10.0                # ตรวจสถานะทุกกี่วินาที
FAIL_BEFORE_HOTSPOT = 3              # ตรวจไม่เจอกี่ครั้งติดจึงเปิดฮอตสปอต
CONNECT_VERIFY_TIMEOUT = 35.0        # รอยืนยันว่าต่อสำเร็จกี่วินาที
MANUAL_HOLD = 45.0                   # หยุด watchdog ชั่วคราวหลังผู้ใช้สั่งงาน

NMCLI_MISSING = (
    "ไม่พบคำสั่ง nmcli — WiFi Manager ใช้ได้เฉพาะเมื่อ backend รันบน Linux "
    "ที่ติดตั้ง NetworkManager (เช่น Raspberry Pi OS) ไม่รองรับบน Windows"
)

# ---------------------------------------------------------------------------
# สถานะภายใน
# ---------------------------------------------------------------------------
_state = {
    "available": None,        # nmcli ใช้ได้ไหม (None = ยังไม่เคยตรวจ)
    "iface": None,            # ชื่อการ์ด WiFi เช่น wlan0
    "mode": "unknown",        # 'station' | 'hotspot' | 'disconnected' | 'unavailable'
    "ssid": None,
    "ip": None,
    "fail_count": 0,
    "hold_until": 0.0,        # หยุด watchdog จนถึงเวลานี้
    "last_action": None,      # ข้อความบอกสิ่งที่ระบบทำล่าสุด
    "busy": False,            # กำลังสลับโหมดอยู่
    "watchdog": True,         # เปิด/ปิด watchdog อัตโนมัติ
}


def snapshot():
    """คืนสำเนาสถานะสำหรับส่งให้ frontend"""
    return {
        "available": _state["available"],
        "iface": _state["iface"],
        "mode": _state["mode"],
        "ssid": _state["ssid"],
        "ip": _state["ip"],
        "busy": _state["busy"],
        "watchdog": _state["watchdog"],
        "lastAction": _state["last_action"],
        "hotspotSsid": HOTSPOT_SSID,
        "hostname": HOSTNAME,
    }


# ---------------------------------------------------------------------------
# ตัวช่วยเรียก nmcli
# ---------------------------------------------------------------------------
def run_nmcli(args, timeout=15):
    """เรียก nmcli แล้วคืน (ok, stdout, error)"""
    try:
        result = subprocess.run(["nmcli"] + args, capture_output=True, text=True, timeout=timeout)
    except FileNotFoundError:
        _state["available"] = False
        return False, "", NMCLI_MISSING
    except subprocess.TimeoutExpired:
        return False, "", "คำสั่ง nmcli ใช้เวลานานเกินไป (timeout)"
    except Exception as e:
        return False, "", str(e)

    _state["available"] = True
    if result.returncode != 0:
        return False, result.stdout, (result.stderr or result.stdout).strip()
    return True, result.stdout, ""


def split_terse(line):
    """แยกฟิลด์จากผลลัพธ์ nmcli -t

    nmcli escape ':' และ '\\' ที่อยู่ในค่าจริงด้วย backslash
    การใช้ line.split(':') ตรง ๆ จะพังทันทีถ้าชื่อ WiFi มี ':' อยู่ในชื่อ
    """
    fields, current, i = [], [], 0
    while i < len(line):
        c = line[i]
        if c == "\\" and i + 1 < len(line):
            current.append(line[i + 1])
            i += 2
            continue
        if c == ":":
            fields.append("".join(current))
            current = []
            i += 1
            continue
        current.append(c)
        i += 1
    fields.append("".join(current))
    return fields


def detect_interface():
    """หาชื่อการ์ด WiFi ตัวแรกที่มี"""
    if _state["iface"]:
        return _state["iface"]
    ok, out, _ = run_nmcli(["-t", "-f", "DEVICE,TYPE", "device", "status"])
    if not ok:
        return None
    for line in out.strip().splitlines():
        f = split_terse(line)
        if len(f) >= 2 and f[1] == "wifi":
            _state["iface"] = f[0]
            return f[0]
    return None


# ---------------------------------------------------------------------------
# อ่านสถานะ
# ---------------------------------------------------------------------------
def refresh_status():
    """อ่านสถานะปัจจุบันของการ์ด WiFi แล้วอัปเดต _state"""
    iface = detect_interface()
    if _state["available"] is False:
        _state.update(mode="unavailable", ssid=None, ip=None)
        return snapshot()
    if not iface:
        _state.update(mode="unavailable", ssid=None, ip=None)
        return snapshot()

    ok, out, _ = run_nmcli(
        ["-t", "-f", "GENERAL.STATE,GENERAL.CONNECTION,IP4.ADDRESS", "device", "show", iface]
    )
    if not ok:
        _state.update(mode="unknown", ssid=None, ip=None)
        return snapshot()

    connection = None
    ip = None
    connected = False
    for line in out.strip().splitlines():
        f = split_terse(line)
        if len(f) < 2:
            continue
        key, value = f[0], f[1]
        if key.startswith("GENERAL.STATE"):
            connected = "connected" in value and "disconnected" not in value
        elif key.startswith("GENERAL.CONNECTION"):
            connection = value if value and value != "--" else None
        elif key.startswith("IP4.ADDRESS") and value and not ip:
            ip = value.split("/")[0]

    if connection == HOTSPOT_CON:
        _state.update(mode="hotspot", ssid=HOTSPOT_SSID, ip=ip)
    elif connected and connection:
        _state.update(mode="station", ssid=connection, ip=ip)
    else:
        _state.update(mode="disconnected", ssid=None, ip=None)

    return snapshot()


def is_online():
    """ต่อเครือข่ายปกติได้และมี IP แล้วหรือยัง"""
    return _state["mode"] == "station" and bool(_state["ip"])


def hold_watchdog(seconds=MANUAL_HOLD):
    """หยุด watchdog ชั่วคราว ใช้ตอนผู้ใช้กำลังสั่งงานเอง จะได้ไม่สั่งทับกัน"""
    _state["hold_until"] = time.time() + seconds


# ---------------------------------------------------------------------------
# สแกน / รายชื่อที่บันทึกไว้
# ---------------------------------------------------------------------------
def scan(rescan=True):
    args = ["-t", "-f", "IN-USE,SSID,SIGNAL,SECURITY", "device", "wifi", "list"]
    # ตอนอยู่โหมดฮอตสปอต การสั่ง rescan จะทำให้ AP สะดุด จึงใช้ผลที่ cache ไว้แทน
    if rescan and _state["mode"] != "hotspot":
        args += ["--rescan", "yes"]
    ok, out, err = run_nmcli(args, timeout=30)
    if not ok:
        return None, err

    saved = {s["ssid"] for s in list_saved()[0] or []}
    networks, seen = [], set()
    for line in out.strip().splitlines():
        if not line:
            continue
        f = split_terse(line)
        if len(f) < 4:
            continue
        in_use, ssid, signal, security = f[0], f[1], f[2], f[3]
        if not ssid or ssid in seen or ssid == HOTSPOT_SSID:
            continue
        seen.add(ssid)
        networks.append(
            {
                "ssid": ssid,
                "signal": int(signal) if signal.isdigit() else 0,
                "security": security,
                "open": security in ("", "--"),
                "inUse": in_use.strip() == "*",
                "saved": ssid in saved,
            }
        )
    networks.sort(key=lambda x: x["signal"], reverse=True)
    return networks, ""


def list_saved():
    """รายชื่อเครือข่าย WiFi ที่เคยบันทึกไว้ (ไม่รวมโปรไฟล์ฮอตสปอต)"""
    ok, out, err = run_nmcli(["-t", "-f", "NAME,TYPE", "connection", "show"])
    if not ok:
        return None, err
    saved = []
    for line in out.strip().splitlines():
        f = split_terse(line)
        if len(f) >= 2 and f[1] in ("802-11-wireless", "wifi") and f[0] != HOTSPOT_CON:
            saved.append({"ssid": f[0]})
    return saved, ""


def forget(ssid):
    if ssid == HOTSPOT_CON:
        return False, "ลบโปรไฟล์ฮอตสปอตไม่ได้"
    ok, _, err = run_nmcli(["connection", "delete", ssid])
    return ok, err


# ---------------------------------------------------------------------------
# ฮอตสปอต
# ---------------------------------------------------------------------------
def hotspot_profile_exists():
    ok, out, _ = run_nmcli(["-t", "-f", "NAME", "connection", "show"])
    if not ok:
        return False
    return any(split_terse(l)[0] == HOTSPOT_CON for l in out.strip().splitlines() if l)


def create_hotspot_profile():
    """สร้างโปรไฟล์ฮอตสปอตถ้ายังไม่มี (ปกติสคริปต์ติดตั้งทำให้แล้ว)"""
    if len(HOTSPOT_PASSWORD) < 8:
        # ไม่มีรหัสผ่านที่ตั้งไว้ ห้ามสร้างฮอตสปอตด้วยรหัสที่เดาได้
        return False, (
            "ยังไม่ได้ตั้งรหัสผ่านฮอตสปอต — รัน backend/setup/install_wifi_manager.sh "
            "พร้อม --hotspot-password ใหม่"
        )
    iface = detect_interface()
    if not iface:
        return False, "ไม่พบการ์ด WiFi"

    ok, _, err = run_nmcli(
        [
            "connection", "add", "type", "wifi", "ifname", iface,
            "con-name", HOTSPOT_CON, "autoconnect", "no", "ssid", HOTSPOT_SSID,
        ]
    )
    if not ok:
        return False, err

    ok, _, err = run_nmcli(
        [
            "connection", "modify", HOTSPOT_CON,
            "802-11-wireless.mode", "ap",
            "802-11-wireless.band", "bg",
            "ipv4.method", "shared",
            "wifi-sec.key-mgmt", "wpa-psk",
            "wifi-sec.psk", HOTSPOT_PASSWORD,
        ]
    )
    return ok, err


def start_hotspot():
    """เปิดฮอตสปอต"""
    if _state["mode"] == "hotspot":
        return True, ""
    if not hotspot_profile_exists():
        ok, err = create_hotspot_profile()
        if not ok:
            return False, f"สร้างโปรไฟล์ฮอตสปอตไม่สำเร็จ: {err}"

    ok, _, err = run_nmcli(["connection", "up", HOTSPOT_CON], timeout=30)
    if ok:
        _state["last_action"] = f"เปิดฮอตสปอต {HOTSPOT_SSID}"
        print(f"[WiFi] เปิดฮอตสปอต {HOTSPOT_SSID}")
    refresh_status()
    return ok, err


def stop_hotspot():
    if _state["mode"] != "hotspot":
        return True, ""
    ok, _, err = run_nmcli(["connection", "down", HOTSPOT_CON], timeout=20)
    refresh_status()
    return ok, err


# ---------------------------------------------------------------------------
# เชื่อมต่อเครือข่าย พร้อมกู้คืนอัตโนมัติ
# ---------------------------------------------------------------------------
async def connect(ssid, password="", fallback=True):
    """ต่อเครือข่ายใหม่ ถ้าไม่สำเร็จให้กลับไปเปิดฮอตสปอตคืน

    คืน (ok, message)
    """
    ssid = (ssid or "").strip()
    if not ssid:
        return False, "กรุณาระบุชื่อเครือข่าย (SSID)"

    iface = detect_interface()
    if not iface:
        return False, NMCLI_MISSING if _state["available"] is False else "ไม่พบการ์ด WiFi"

    _state["busy"] = True
    _state["hold_until"] = time.time() + MANUAL_HOLD
    was_hotspot = _state["mode"] == "hotspot"
    existed_before = any(s["ssid"] == ssid for s in (list_saved()[0] or []))

    try:
        if was_hotspot:
            _state["last_action"] = "ปิดฮอตสปอตเพื่อลองต่อเครือข่ายใหม่"
            stop_hotspot()
            await asyncio.sleep(1.5)

        # เครือข่ายเปิดต้องไม่ส่งอาร์กิวเมนต์ password เลย
        args = ["device", "wifi", "connect", ssid, "ifname", iface]
        if password:
            args += ["password", password]

        _state["last_action"] = f"กำลังต่อ {ssid}"
        ok, _, err = await asyncio.to_thread(run_nmcli, args, 45)

        # ยืนยันว่าได้ IP จริง ไม่ใช่แค่ nmcli บอกว่าสำเร็จ
        if ok:
            deadline = time.time() + CONNECT_VERIFY_TIMEOUT
            while time.time() < deadline:
                await asyncio.to_thread(refresh_status)
                if is_online() and _state["ssid"] == ssid:
                    _state["fail_count"] = 0
                    _state["last_action"] = f"ต่อ {ssid} สำเร็จ (IP {_state['ip']})"
                    print(f"[WiFi] ต่อ {ssid} สำเร็จ IP={_state['ip']}")
                    return True, f"เชื่อมต่อ {ssid} สำเร็จ — IP ของรถคือ {_state['ip']}"
                await asyncio.sleep(1.0)
            err = "ต่อได้แต่ไม่ได้รับ IP ภายในเวลาที่กำหนด"

        # ---- ไม่สำเร็จ: เก็บกวาดแล้วกู้คืน ----
        print(f"[WiFi] ต่อ {ssid} ไม่สำเร็จ: {err}")
        if not existed_before:
            # ลบโปรไฟล์เสีย ๆ ที่ nmcli เพิ่งสร้าง ไม่งั้นจะไปแย่งต่อเรื่อย ๆ
            await asyncio.to_thread(run_nmcli, ["connection", "delete", ssid], 15)

        hint = _explain(err)
        if fallback:
            _state["last_action"] = f"ต่อ {ssid} ไม่สำเร็จ กำลังเปิดฮอตสปอตคืน"
            await asyncio.to_thread(start_hotspot)
            return False, f"{hint} — เปิดฮอตสปอต {HOTSPOT_SSID} คืนให้แล้ว"
        return False, hint

    finally:
        _state["busy"] = False
        _state["hold_until"] = time.time() + MANUAL_HOLD
        await asyncio.to_thread(refresh_status)


def _explain(err):
    low = (err or "").lower()
    if "secrets were required" in low or "no secrets" in low or "not provided" in low:
        return "รหัสผ่านไม่ถูกต้อง"
    if "no network with ssid" in low or "not found" in low:
        return "ไม่พบเครือข่ายนี้ ลองกดสแกนใหม่"
    if "not authorized" in low or "permission" in low:
        return "ผู้ใช้ที่รัน backend ไม่มีสิทธิ์สั่ง NetworkManager"
    if "timeout" in low:
        return "หมดเวลารอเชื่อมต่อ"
    return err or "เชื่อมต่อไม่สำเร็จ"


# ---------------------------------------------------------------------------
# Watchdog — ไม่เจอเครือข่าย ให้เปิดฮอตสปอตเอง
# ---------------------------------------------------------------------------
async def watchdog_loop():
    """ตรวจสถานะเป็นระยะ ถ้าออฟไลน์นานพอให้เปิดฮอตสปอตอัตโนมัติ"""
    print("[WiFi] เริ่ม watchdog")
    # รอให้ NetworkManager ตั้งตัวหลังบูตก่อน
    await asyncio.sleep(15)

    while True:
        try:
            await asyncio.sleep(CHECK_INTERVAL)

            if not _state["watchdog"] or _state["busy"]:
                continue
            if time.time() < _state["hold_until"]:
                continue

            await asyncio.to_thread(refresh_status)

            if _state["available"] is False:
                continue                       # ไม่ใช่ Linux/ไม่มี NetworkManager
            if _state["mode"] == "hotspot":
                _state["fail_count"] = 0       # อยู่ในโหมดตั้งค่าอยู่แล้ว
                continue
            if is_online():
                if _state["fail_count"]:
                    print(f"[WiFi] กลับมาออนไลน์: {_state['ssid']} ({_state['ip']})")
                _state["fail_count"] = 0
                continue

            _state["fail_count"] += 1
            print(f"[WiFi] ออฟไลน์ ({_state['fail_count']}/{FAIL_BEFORE_HOTSPOT})")

            if _state["fail_count"] >= FAIL_BEFORE_HOTSPOT:
                _state["fail_count"] = 0
                _state["last_action"] = "ตรวจไม่พบเครือข่าย จึงเปิดฮอตสปอตอัตโนมัติ"
                await asyncio.to_thread(start_hotspot)

        except asyncio.CancelledError:
            raise
        except Exception as e:
            print(f"[WiFi] watchdog error: {e}")


def start_watchdog():
    return asyncio.create_task(watchdog_loop())
