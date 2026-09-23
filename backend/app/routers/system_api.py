"""สถิติการใช้งาน

หมายเหตุ: endpoint เกี่ยวกับ WiFi ย้ายไปอยู่ที่ routers/wifi_api.py แล้ว
(ดูตรรกะจริงที่ app/wifi.py — WiFi Manager พร้อมฮอตสปอตอัตโนมัติ)
"""
from fastapi import APIRouter

from ..state import save_stats, telemetry_data, usage_stats

router = APIRouter(tags=["system"])


@router.post("/api/stats/reset")
def reset_usage_stats():
    usage_stats["distance_m"] = 0.0
    usage_stats["time_s"] = 0.0
    telemetry_data["usage_stats"]["distance_m"] = 0.0
    telemetry_data["usage_stats"]["time_s"] = 0.0
    save_stats()
    return {"status": "success", "message": "Stats reset successfully"}
