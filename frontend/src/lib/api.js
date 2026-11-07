// ==========================================
// รวมการเรียก Backend API ไว้ที่เดียว
// ==========================================
import { API_BASE } from '../config.js';

async function req(path, options) {
  const res = await fetch(API_BASE + path, options);
  return res.json();
}

const postJson = (path, body) =>
  req(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });

// ---- Pixhawk ----
export const getPorts = () => req('/api/pixhawk/ports');
export const getPixhawkStatus = () => req('/api/pixhawk/status');
export const connectPixhawk = (port, baudrate) => postJson('/api/pixhawk/connect', { port, baudrate });
export const disconnectPixhawk = () => postJson('/api/pixhawk/disconnect');

export const sendArm = (arm) => postJson('/api/pixhawk/command/arm', { arm });
export const sendMode = (mode) => postJson('/api/pixhawk/command/mode', { mode });
export const sendRelay = (pin, state) => postJson('/api/pixhawk/command/relay', { pin, state });
export const sendSystem = (command) => postJson('/api/pixhawk/command/system', { command });

// ---- พารามิเตอร์ (Mission Planner เซ็ต WP_RADIUS ทุกครั้งหลังอัปโหลด) ----
export const setParams = (params) => postJson('/api/pixhawk/params/set', { params });
export const getParams = (names) => postJson('/api/pixhawk/params/get', { names });

// ---- ภารกิจ ----
/** อัปโหลดรายการ MissionItem แบบเต็ม (index 0 = HOME) */
export const uploadMission = (items, opts = {}) =>
  postJson('/api/pixhawk/mission/upload', { items, ...opts });
export const downloadMission = () => req('/api/pixhawk/mission/download');
export const getDownloadedMission = () => req('/api/pixhawk/mission/waypoints');
export const cancelMission = () => postJson('/api/pixhawk/mission/cancel');
// ภารกิจที่อยู่บนบอร์ดจริง (เซิร์ฟเวอร์อ่านเองหลังเชื่อมต่อ / จำจากการอัปโหลดที่สำเร็จ)
export const getBoardMission = () => req('/api/pixhawk/mission/board');
export const syncBoardMission = () => postJson('/api/pixhawk/mission/sync');
/**
 * เพดานจำนวนรายการของบอร์ดที่ต่ออยู่
 *
 * ถามบอร์ดเอา ไม่เดาจากค่าคงที่ เพราะขึ้นกับว่าเปิด BRD_SD_MISSION ไว้เท่าไร
 */
export const getMissionCapacity = () => req('/api/pixhawk/mission/capacity');

// ---- แปลงงาน (บันทึกฝั่งเซิร์ฟเวอร์) ----
export const listMissions = () => req('/api/missions');
export const getMission = (name) => req(`/api/missions/${encodeURIComponent(name)}`);
export const saveMission = (payload) => postJson('/api/missions/save', payload);
export const deleteMission = (name) =>
  req(`/api/missions/${encodeURIComponent(name)}`, { method: 'DELETE' });

export const getActiveWaypoint = () => req('/api/waypoint/active');
export const saveActiveWaypoint = (payload) => postJson('/api/waypoint/active', payload);

// ---- RTK ----
export const connectRtk = (payload) => postJson('/api/pixhawk/rtk/connect', payload);
export const disconnectRtk = () => postJson('/api/pixhawk/rtk/disconnect');
export const getRtkStatus = () => req('/api/pixhawk/rtk/status');
export const startSurveyIn = (cfg) => postJson('/api/pixhawk/rtk/survey-in', cfg);
export const cancelSurveyIn = () => postJson('/api/pixhawk/rtk/cancel-survey-in');
export const setFixedEcef = () => postJson('/api/pixhawk/rtk/set-fixed-ecef');
export const setFixedLla = (pos) => postJson('/api/pixhawk/rtk/set-fixed-lla', pos);
export const revertBase = () => postJson('/api/pixhawk/rtk/revert-base');

// ---- ระบบ ----
// ---- WiFi Manager ----
export const getWifiStatus = () => req('/api/wifi/status');
export const scanWifi = () => req('/api/wifi/scan');
export const getSavedWifi = () => req('/api/wifi/saved');
export const connectWifi = (ssid, password) => postJson('/api/wifi/connect', { ssid, password });
export const forgetWifi = (ssid) => postJson('/api/wifi/forget', { ssid });
export const startHotspot = () => postJson('/api/wifi/hotspot/start');
export const stopHotspot = () => postJson('/api/wifi/hotspot/stop');
export const resetStats = () => postJson('/api/stats/reset');
