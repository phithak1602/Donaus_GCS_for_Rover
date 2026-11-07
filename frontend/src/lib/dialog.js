// ==========================================
// กล่องข้อความของเว็บเอง แทน alert() / confirm() ของเบราว์เซอร์
// ==========================================
//
// ทำไมไม่ใช้ของเบราว์เซอร์
// ----------------------
// alert/confirm ของเบราว์เซอร์หน้าตาไม่เข้าธีม (ไม่มีโหมดมืด ฟอนต์ไม่ตรง
// บนมือถือมีชื่อโดเมนโผล่หัวกล่อง) และบางเบราว์เซอร์ยอมให้ผู้ใช้ติ๊ก
// "ไม่ต้องแสดงอีก" ซึ่งทำให้คำถามยืนยันก่อน ARM หายไปเงียบ ๆ
//
// ใช้งาน (เรียกจากที่ไหนก็ได้ ไม่ต้องส่ง props)
//   await appAlert('บันทึกเรียบร้อย', { tone: 'success' });
//   if (!(await appConfirm('สั่ง ARM?\n\nรายละเอียด...', { danger: true }))) return;
//
// ข้อความแบบ "หัวเรื่อง\n\nรายละเอียด" จะถูกแยกเป็นหัวกับเนื้อให้เอง
// ต่างจากของเบราว์เซอร์ตรงที่ "ไม่หยุดโค้ด" ต้อง await ผลเสมอ
//
// ตัวแสดงผลจริงคือ <DialogHost /> ที่วางไว้ครั้งเดียวใน App
// ถ้าเรียกก่อน DialogHost พร้อม คำขอจะรอคิวไว้ ไม่หาย

let host = null;
const waiting = [];

/** DialogHost เรียกตอน mount — คืนฟังก์ชันสำหรับถอดออก */
export function bindDialogHost(fn) {
  host = fn;
  while (waiting.length) fn(waiting.shift());
  return () => {
    if (host === fn) host = null;
  };
}

function open(req) {
  return new Promise((resolve) => {
    const r = { ...req, resolve };
    if (host) host(r);
    else waiting.push(r);
  });
}

/**
 * แจ้งข้อความ มีปุ่มเดียว
 * @param {string} message
 * @param {{ title?: string, tone?: 'info'|'success'|'error'|'warning', okLabel?: string }} [opts]
 */
export function appAlert(message, opts = {}) {
  return open({ kind: 'alert', message: String(message ?? ''), ...opts }).then(() => undefined);
}

/**
 * ถามยืนยัน คืน true เมื่อกดยืนยัน
 * @param {string} message
 * @param {{ title?: string, tone?: string, okLabel?: string, cancelLabel?: string, danger?: boolean }} [opts]
 *   danger = ปุ่มยืนยันสีแดง และโฟกัสเริ่มที่ "ยกเลิก" กันกด Enter พลาด
 */
export function appConfirm(message, opts = {}) {
  return open({ kind: 'confirm', message: String(message ?? ''), ...opts }).then(Boolean);
}
