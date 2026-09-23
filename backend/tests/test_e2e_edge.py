"""ทดสอบกรณีขอบของงานภารกิจผ่าน HTTP + MAVLink จริง

  * ยกเลิกทันทีหลังกดอัปโหลด (0.2 วินาที)
  * ยกเลิกตอนงานใกล้จบ
  * ตัดการเชื่อมต่อกลางอัปโหลด  <-- เคยทำให้กล่องความคืบหน้าค้างบังหน้าจอ
  * บอร์ดเงียบไม่ตอบสนอง
"""
import io, json, os, sys, time, urllib.request
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')
from tests.fake_rover import FakeRover

B = 'http://127.0.0.1:8000'
PASS = FAIL = 0
def ck(n, c, d=''):
    global PASS, FAIL
    if c: PASS += 1
    else: FAIL += 1; print('  x FAIL:', n, d)
def post(p, b=None):
    r = urllib.request.Request(B+p, data=json.dumps(b or {}).encode(),
                               headers={'Content-Type':'application/json'}, method='POST')
    return json.load(urllib.request.urlopen(r, timeout=25))
def get(p): return json.load(urllib.request.urlopen(B+p, timeout=25))
def items(n):
    o = [{"seq":0,"frame":0,"command":16,"current":1,"lat":18.83,"lng":98.96,"alt":320.0}]
    o += [{"seq":i,"frame":3,"command":16,"lat":18.81+i*2e-5,"lng":98.955,"alt":1.0} for i in range(1,n)]
    return o
def clear(timeout=20):
    """งานจบแล้วและหน้าจอไม่ถูกกล่องหมุนบังค้างไว้

    "จบ" มีสองแบบ
      - สำเร็จ/ยกเลิก -> progress ถูกล้าง (type = None)
      - ล้มเหลว       -> progress ค้างไว้พร้อม failed + เหตุผล และมีปุ่มปิด
    ทั้งสองแบบถือว่าปล่อยหน้าจอแล้ว ต่างจากของเดิมที่หายไปเฉย ๆ
    โดยผู้ใช้ไม่รู้ว่าเกิดอะไรขึ้น
    """
    end = time.time()+timeout
    while time.time() < end:
        st = get('/api/pixhawk/mission/status')
        p = st['progress'] or {}
        if not st['busy'] and (p.get('type') is None or p.get('failed')): return True
        time.sleep(0.2)
    return False

print('='*74); print('  ทดสอบกรณีขอบของงานภารกิจ'); print('='*74)

STORED = [{"lat":18.83,"lng":98.96,"frame":0,"command":16,"alt":320.0},
          {"lat":18.811,"lng":98.955,"frame":3,"command":16,"alt":1.0}]
rover = FakeRover(endpoint="udpout:127.0.0.1:14564", item_delay=0.12, stored_mission=list(STORED))
rover.start(); time.sleep(1.0)
r = post('/api/pixhawk/connect', {"port":"udpin:127.0.0.1:14564","baudrate":57600})
ck('เชื่อมต่อลิงก์ช้า (57600)', r['status']=='success', str(r)); time.sleep(1.5)

print('\n[1] ยกเลิกทันทีหลังกดอัปโหลด (0.2 วินาที)')
rover.received_items.clear()
post('/api/pixhawk/mission/upload', {"items": items(500)})
time.sleep(0.2)
post('/api/pixhawk/mission/cancel')
n1 = len(rover.received_items); time.sleep(2.0)
ck('ยกเลิกเร็วมากก็หยุดได้', len(rover.received_items)-n1 <= 2, f'เพิ่ม {len(rover.received_items)-n1}')
ck('สถานะสะอาด', clear())

print('[2] ยกเลิกตอนงานใกล้จบ')
rover.received_items.clear(); rover.upload_finished = False
post('/api/pixhawk/mission/upload', {"items": items(30)})
time.sleep(2.2)
post('/api/pixhawk/mission/cancel')
ck('ยกเลิกตอนใกล้จบก็สะอาด', clear())

print('[3] ตัดการเชื่อมต่อกลางอัปโหลด')
rover.received_items.clear()
post('/api/pixhawk/mission/upload', {"items": items(400)})
time.sleep(1.5)
t0 = time.time()
post('/api/pixhawk/disconnect')
ck('disconnect ตอบกลับเร็ว', time.time()-t0 < 6, f'{time.time()-t0:.2f}s')
time.sleep(1.0)
st = get('/api/pixhawk/mission/status')
ck('ตัดสายกลางคันแล้วไม่ค้าง', st['busy'] is False and st['progress']['type'] is None, str(st))
ck('backend ยังตอบสนอง', get('/api/pixhawk/status')['status']=='success')

print('[4] เชื่อมต่อใหม่แล้วใช้งานต่อได้')
r = post('/api/pixhawk/connect', {"port":"udpin:127.0.0.1:14564","baudrate":57600})
ck('เชื่อมต่อใหม่สำเร็จ', r['status']=='success', str(r)); time.sleep(1.5)
rover.stored_mission = list(STORED)
ck('ดาวน์โหลดได้หลังเชื่อมใหม่', get('/api/pixhawk/mission/download')['status']=='success')
ck('ดาวน์โหลดจบ', clear())
ck('ได้ข้อมูลครบ', len(get('/api/pixhawk/mission/waypoints')['items'])==len(STORED))

print('[5] บอร์ดเงียบ (ไม่ตอบสนอง)')
rover.stop(); time.sleep(0.5)
post('/api/pixhawk/mission/upload', {"items": items(50)})
ck('บอร์ดเงียบ -> timeout แล้วปล่อยหน้าจอ', clear(30))

post('/api/pixhawk/disconnect')
print(f'\n{"="*74}\nผลรวม: ผ่าน {PASS} / ล้มเหลว {FAIL}\n{"="*74}')
sys.exit(1 if FAIL else 0)
