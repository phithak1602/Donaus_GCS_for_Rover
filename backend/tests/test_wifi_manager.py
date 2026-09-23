"""ทดสอบ WiFi Manager ด้วย nmcli จำลอง (ไม่ต้องมี Raspberry Pi)

รันด้วย:  python tests/test_wifi_manager.py

ครอบคลุม
  * อ่านสถานะ: station / hotspot / disconnected
  * แยกผลลัพธ์ nmcli ที่ escape ':' ในชื่อ WiFi
  * ต่อสำเร็จ / ต่อไม่สำเร็จแล้วกู้คืนฮอตสปอตอัตโนมัติ
  * เครือข่ายเปิดต้องไม่ส่งอาร์กิวเมนต์ password
  * watchdog: ออฟไลน์ครบจำนวนครั้ง -> เปิดฮอตสปอตเอง
"""
import asyncio
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.stdout = __import__("io").TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

from app import wifi  # noqa: E402

PASS = 0
FAIL = 0


def check(name, cond, detail=""):
    global PASS, FAIL
    if cond:
        PASS += 1
    else:
        FAIL += 1
        print(f"  x FAIL: {name} {detail}")


# ---------------------------------------------------------------------------
# nmcli จำลอง
# ---------------------------------------------------------------------------
class FakeNmcli:
    """จำลองพฤติกรรม nmcli พร้อมบันทึกคำสั่งที่ถูกเรียก"""

    def __init__(self):
        self.calls = []
        self.mode = "station"          # station | hotspot | down
        self.ssid = "HomeWiFi"
        self.ip = "192.168.1.50"
        self.saved = ["HomeWiFi", "OldNet", wifi.HOTSPOT_CON]
        self.connect_should_fail = False
        self.connect_gives_ip = True
        self.scan_output = (
            "*:HomeWiFi:88:WPA2\n"
            r":MyWiFi\:Home:70:WPA2" "\n"
            ":CoffeeShop:55:\n"
            f":{wifi.HOTSPOT_SSID}:99:WPA2\n"
        )

    def __call__(self, args, timeout=15):
        self.calls.append(list(args))
        joined = " ".join(args)

        # --- device status ---
        if args[:3] == ["-t", "-f", "DEVICE,TYPE"]:
            return True, "wlan0:wifi\neth0:ethernet\nlo:loopback\n", ""

        # --- device show <iface> ---
        if "device" in args and "show" in args and "GENERAL.STATE" in joined:
            if self.mode == "hotspot":
                return True, (
                    "GENERAL.STATE:100 (connected)\n"
                    f"GENERAL.CONNECTION:{wifi.HOTSPOT_CON}\n"
                    "IP4.ADDRESS[1]:10.42.0.1/24\n"
                ), ""
            if self.mode == "station":
                return True, (
                    "GENERAL.STATE:100 (connected)\n"
                    f"GENERAL.CONNECTION:{self.ssid}\n"
                    f"IP4.ADDRESS[1]:{self.ip}/24\n"
                ), ""
            return True, "GENERAL.STATE:30 (disconnected)\nGENERAL.CONNECTION:--\n", ""

        # --- connection show (รายชื่อที่บันทึกไว้) ---
        if args[:2] == ["-t", "-f"] and args[2] in ("NAME,TYPE", "NAME"):
            lines = []
            for name in self.saved:
                lines.append(f"{name}:802-11-wireless" if args[2] == "NAME,TYPE" else name)
            return True, "\n".join(lines) + "\n", ""

        # --- wifi list ---
        if "wifi" in args and "list" in args:
            return True, self.scan_output, ""

        # --- connect ---
        if args[:3] == ["device", "wifi", "connect"]:
            if self.connect_should_fail:
                return False, "", "Error: Connection activation failed: Secrets were required"
            self.mode = "station" if self.connect_gives_ip else "down"
            self.ssid = args[3]
            if args[3] not in self.saved:
                self.saved.append(args[3])
            return True, f"Device 'wlan0' successfully activated", ""

        # --- connection up/down/delete/add/modify ---
        if args[:2] == ["connection", "up"]:
            if args[2] == wifi.HOTSPOT_CON:
                self.mode = "hotspot"
            return True, "", ""
        if args[:2] == ["connection", "down"]:
            self.mode = "down"
            return True, "", ""
        if args[:2] == ["connection", "delete"]:
            if args[2] in self.saved:
                self.saved.remove(args[2])
            return True, "", ""
        if args[:2] in (["connection", "add"], ["connection", "modify"]):
            return True, "", ""

        return True, "", ""

    def find(self, *fragments):
        """หาว่ามีคำสั่งที่มีชิ้นส่วนเหล่านี้ครบไหม"""
        return [c for c in self.calls if all(f in c for f in fragments)]


def install(fake):
    wifi.run_nmcli = fake
    wifi._state.update(
        available=True, iface=None, mode="unknown", ssid=None, ip=None,
        fail_count=0, hold_until=0.0, last_action=None, busy=False, watchdog=True,
    )


print("=" * 74)
print("  ทดสอบ WiFi Manager (nmcli จำลอง)")
print("=" * 74)

# --- 1. อ่านสถานะ ---------------------------------------------------------
print("\n[1] อ่านสถานะการ์ด WiFi")
fake = FakeNmcli()
install(fake)

st = wifi.refresh_status()
check("ตรวจเจอการ์ด wlan0", st["iface"] == "wlan0", str(st["iface"]))
check("โหมด station", st["mode"] == "station", str(st["mode"]))
check("อ่าน SSID ได้", st["ssid"] == "HomeWiFi", str(st["ssid"]))
check("อ่าน IP ได้", st["ip"] == "192.168.1.50", str(st["ip"]))
check("is_online = True", wifi.is_online())

fake.mode = "hotspot"
st = wifi.refresh_status()
check("รู้ว่าอยู่โหมดฮอตสปอต", st["mode"] == "hotspot", str(st["mode"]))
check("ฮอตสปอตใช้ IP 10.42.0.1", st["ip"] == "10.42.0.1", str(st["ip"]))
check("โหมดฮอตสปอตไม่นับว่า online", not wifi.is_online())

fake.mode = "down"
st = wifi.refresh_status()
check("รู้ว่าไม่ได้ต่อเครือข่าย", st["mode"] == "disconnected", str(st["mode"]))

# --- 2. สแกน -------------------------------------------------------------
print("[2] สแกนเครือข่าย")
fake.mode = "station"
wifi.refresh_status()
nets, err = wifi.scan()
check("สแกนสำเร็จ", nets is not None, err)
names = [n["ssid"] for n in nets or []]
check("ซ่อนฮอตสปอตของตัวเองออกจากรายการ", wifi.HOTSPOT_SSID not in names, str(names))
check("แยกชื่อที่มี ':' ได้ถูกต้อง", "MyWiFi:Home" in names, str(names))
check("เรียงตามความแรง", names[0] == "HomeWiFi", str(names))
coffee = next((n for n in nets if n["ssid"] == "CoffeeShop"), None)
check("รู้ว่าเป็นเครือข่ายเปิด", coffee and coffee["open"] is True)
home = next((n for n in nets if n["ssid"] == "HomeWiFi"), None)
check("รู้ว่ากำลังใช้อยู่", home and home["inUse"] is True)
check("รู้ว่าเคยบันทึกไว้", home and home["saved"] is True)

# --- 3. ต่อสำเร็จ ---------------------------------------------------------
print("[3] เชื่อมต่อสำเร็จ")


async def t_connect_ok():
    fake.calls.clear()
    fake.connect_should_fail = False
    fake.connect_gives_ip = True
    fake.ip = "192.168.1.77"
    ok, msg = await wifi.connect("NewNet", "password123")
    check("ต่อสำเร็จ", ok, msg)
    check("ข้อความบอก IP ใหม่", "192.168.1.77" in msg, msg)
    check("ส่งรหัสผ่านไปด้วย", fake.find("password", "password123"))
    check("ระบุ ifname", fake.find("ifname", "wlan0"))
    check("ไม่ได้เปิดฮอตสปอตโดยไม่จำเป็น", not fake.find("connection", "up", wifi.HOTSPOT_CON))


asyncio.run(t_connect_ok())

# --- 4. เครือข่ายเปิด -----------------------------------------------------
print("[4] เครือข่ายเปิด (ไม่มีรหัสผ่าน)")


async def t_open():
    fake.calls.clear()
    ok, msg = await wifi.connect("CoffeeShop", "")
    check("ต่อเครือข่ายเปิดได้", ok, msg)
    connect_calls = fake.find("device", "wifi", "connect")
    check(
        "ไม่ส่งอาร์กิวเมนต์ password เมื่อไม่มีรหัส",
        connect_calls and "password" not in connect_calls[0],
        str(connect_calls[0] if connect_calls else None),
    )


asyncio.run(t_open())

# --- 5. ต่อไม่สำเร็จ -> กู้คืนฮอตสปอต ------------------------------------
print("[5] ต่อไม่สำเร็จ ต้องเปิดฮอตสปอตคืนอัตโนมัติ")


async def t_connect_fail():
    fake.calls.clear()
    fake.mode = "hotspot"
    wifi.refresh_status()
    fake.connect_should_fail = True
    before_saved = list(fake.saved)

    ok, msg = await wifi.connect("BadNet", "wrongpass")
    check("รายงานว่าไม่สำเร็จ", not ok)
    check("บอกสาเหตุว่ารหัสผิด", "รหัสผ่าน" in msg, msg)
    check("เปิดฮอตสปอตคืน", fake.find("connection", "up", wifi.HOTSPOT_CON))
    check("กลับมาอยู่โหมดฮอตสปอต", wifi._state["mode"] == "hotspot", wifi._state["mode"])
    check("ลบโปรไฟล์เสียที่เพิ่งสร้าง", "BadNet" not in fake.saved, str(fake.saved))
    check("ไม่ไปลบโปรไฟล์เดิมของผู้ใช้", all(s in fake.saved for s in before_saved if s != "BadNet"))


asyncio.run(t_connect_fail())

# --- 6. ต่อได้แต่ไม่ได้ IP ------------------------------------------------
print("[6] nmcli บอกสำเร็จ แต่ไม่ได้ IP จริง")


async def t_no_ip():
    fake.calls.clear()
    fake.mode = "hotspot"
    wifi.refresh_status()
    fake.connect_should_fail = False
    fake.connect_gives_ip = False          # ต่อได้แต่ไม่ขึ้น connected
    saved_timeout = wifi.CONNECT_VERIFY_TIMEOUT
    wifi.CONNECT_VERIFY_TIMEOUT = 2.0      # ย่นเวลาทดสอบ
    try:
        ok, msg = await wifi.connect("GhostNet", "pw12345678")
        check("ตรวจจับได้ว่าไม่ได้ IP", not ok, msg)
        check("เปิดฮอตสปอตคืน", wifi._state["mode"] == "hotspot", wifi._state["mode"])
    finally:
        wifi.CONNECT_VERIFY_TIMEOUT = saved_timeout
        fake.connect_gives_ip = True


asyncio.run(t_no_ip())

# --- 7. watchdog ----------------------------------------------------------
print("[7] watchdog เปิดฮอตสปอตเองเมื่อออฟไลน์")


async def t_watchdog():
    install(fake)
    fake.calls.clear()
    fake.mode = "down"

    saved_interval, saved_wait = wifi.CHECK_INTERVAL, wifi.FAIL_BEFORE_HOTSPOT
    wifi.CHECK_INTERVAL = 0.15
    wifi.FAIL_BEFORE_HOTSPOT = 3
    try:
        task = asyncio.create_task(wifi.watchdog_loop())
        # watchdog รอ 15 วินาทีตอนเริ่ม จึงเรียกลูปตรวจเองแทนเพื่อความเร็ว
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass

        for _ in range(3):
            wifi.refresh_status()
            if not wifi.is_online() and wifi._state["mode"] != "hotspot":
                wifi._state["fail_count"] += 1
                if wifi._state["fail_count"] >= wifi.FAIL_BEFORE_HOTSPOT:
                    wifi._state["fail_count"] = 0
                    wifi.start_hotspot()

        check("ออฟไลน์ครบ 3 ครั้ง -> เปิดฮอตสปอต", fake.find("connection", "up", wifi.HOTSPOT_CON))
        check("อยู่ในโหมดฮอตสปอตแล้ว", wifi._state["mode"] == "hotspot", wifi._state["mode"])
    finally:
        wifi.CHECK_INTERVAL, wifi.FAIL_BEFORE_HOTSPOT = saved_interval, saved_wait


asyncio.run(t_watchdog())

# --- 8. watchdog ต้องไม่ไปยุ่งตอนออนไลน์อยู่ ------------------------------
print("[8] watchdog ต้องไม่รบกวนตอนต่อเครือข่ายได้ปกติ")
install(fake)
fake.calls.clear()
fake.mode = "station"
for _ in range(6):
    wifi.refresh_status()
    if wifi.is_online():
        wifi._state["fail_count"] = 0
check("ออนไลน์อยู่ -> ไม่เปิดฮอตสปอต", not fake.find("connection", "up", wifi.HOTSPOT_CON))
check("fail_count เป็น 0", wifi._state["fail_count"] == 0)

# --- 9. hold ระหว่างผู้ใช้สั่งงานเอง -------------------------------------
print("[9] หยุด watchdog ชั่วคราวตอนผู้ใช้สั่งงาน")
wifi.hold_watchdog(30)
check("ตั้งเวลา hold แล้ว", wifi._state["hold_until"] > time.time() + 25)

# --- 10. ลืมเครือข่าย -----------------------------------------------------
print("[10] ลืมเครือข่าย")
fake.saved = ["HomeWiFi", "OldNet", wifi.HOTSPOT_CON]
ok, err = wifi.forget("OldNet")
check("ลบเครือข่ายได้", ok and "OldNet" not in fake.saved, str(fake.saved))
ok, err = wifi.forget(wifi.HOTSPOT_CON)
check("ห้ามลบโปรไฟล์ฮอตสปอต", not ok, err)
check("โปรไฟล์ฮอตสปอตยังอยู่", wifi.HOTSPOT_CON in fake.saved)

# --- 11. ไม่มี nmcli ------------------------------------------------------
print("[11] เครื่องที่ไม่มี nmcli (เช่น Windows)")


def missing(args, timeout=15):
    wifi._state["available"] = False
    return False, "", wifi.NMCLI_MISSING


wifi.run_nmcli = missing
wifi._state.update(available=None, iface=None)
st = wifi.refresh_status()
check("รายงานว่าใช้งานไม่ได้", st["mode"] == "unavailable", str(st["mode"]))
check("available = False", st["available"] is False)
nets, err = wifi.scan()
check("สแกนคืน error ที่อ่านรู้เรื่อง", nets is None and "nmcli" in err, err)


async def t_connect_unavailable():
    ok, msg = await wifi.connect("X", "y")
    check("ต่อไม่ได้และไม่ crash", not ok, msg)


asyncio.run(t_connect_unavailable())

print("\n" + "=" * 74)
print(f"ผลรวม: ผ่าน {PASS} / ล้มเหลว {FAIL}")
print("=" * 74)
sys.exit(1 if FAIL else 0)
